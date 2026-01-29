import { DEFAULT_PREFS, MODE_DEFAULTS, CONSTANTS } from "../common/constants.js";
import { openDb } from "../storage/db.js";
import { upsertTabState, deleteTabState } from "../storage/tabs.js";
import { upsertGroupMeta, deleteGroupMeta } from "../storage/groups.js";
import { setPrefs as setPrefsDb, getPrefs as getPrefsDb } from "../storage/prefs.js";
import { listRunLogs, getRunLog, addRunLog } from "../storage/runlog.js";
import { buildFastTags, mergeTags, detectDuplicates } from "../policy/tags.js";
import { buildPlan } from "../policy/planner.js";
import { isBusy } from "../policy/gates.js";
import { selectSlowCandidates, selectHotUnseen, selectDrift, applySlowResult, buildSlowInput, buildSlowInputCompact, buildGroupInput } from "../policy/slowtrack.js";
import { validateLlmResult } from "../common/utils.js";
import { callLlm, testLlmValidate } from "../policy/llm.js";
import { applyPlan } from "../executor/index.js";
import { undoRunLog } from "../executor/undo.js";
import { executeAction } from "../executor/actions.js";
import { state, setTabState, deleteTabState as deleteTabCache, setGroupMeta, deleteGroupMeta as deleteGroupCache } from "./state.js";

let prefs = { ...DEFAULT_PREFS };
const activationHistory = new Map();
const pendingPolicy = new Map();

function getDomain(url) {
  try {
    const u = new URL(url);
    return u.hostname || "";
  } catch {
    return "";
  }
}

function estimateTokens(payload) {
  const text = JSON.stringify(payload || "");
  return Math.ceil(text.length / 4);
}

function canUseLlm(costTokens) {
  const now = Date.now();
  const usage = prefs.llmUsage || { hourStart: 0, dayStart: 0, usedHour: 0, usedDay: 0 };
  if (!usage.hourStart || now - usage.hourStart >= 60 * 60 * 1000) {
    usage.hourStart = now;
    usage.usedHour = 0;
  }
  if (!usage.dayStart || now - usage.dayStart >= 24 * 60 * 60 * 1000) {
    usage.dayStart = now;
    usage.usedDay = 0;
  }
  const budget = prefs.llmBudget || { hourly: 8000, daily: 30000 };
  if (usage.usedHour + costTokens > budget.hourly) return { ok: false, reason: "超过小时预算" };
  if (usage.usedDay + costTokens > budget.daily) return { ok: false, reason: "超过每日预算" };
  usage.usedHour += costTokens;
  usage.usedDay += costTokens;
  prefs.llmUsage = usage;
  chrome.storage.local.set({ prefs }).catch(() => {});
  setPrefsDb(prefs).catch(() => {});
  return { ok: true };
}

function defaultTabState(tab) {
  return {
    tabId: tab.id,
    windowId: tab.windowId,
    groupId: tab.groupId === chrome.tabGroups.TAB_GROUP_ID_NONE ? null : tab.groupId,
    url: tab.url || "",
    title: tab.title || "",
    domain: getDomain(tab.url || ""),
    contentHash: "",
    tagsFast: [],
    tagsSlow: [],
    lastActivatedAt: Date.now(),
    lastInteractionAt: Date.now(),
    activeDwellMs: 0,
    activateEMA: 0,
    interactEMA: 0,
    returnCount: 0,
    pinned: !!tab.pinned,
    audible: !!tab.audible,
    isDiscarded: !!tab.discarded,
    lastDiscardAt: 0,
    discardCount: 0,
    reactivatedAt: 0,
    shieldUntil: 0,
    hasUnsavedChanges: false,
    lastDirtyAt: 0,
    lastSignalAt: 0,
    lastSlowAt: 0,
    lastSlowHash: "",
    signals: {},
    index: tab.index,
  };
}

async function refreshTags(tabState) {
  normalizeSignals(tabState);
  const fast = buildFastTags(tabState);
  tabState.tagsFast = fast;
  tabState.tagsMerged = mergeTags(tabState.tagsFast, tabState.tagsSlow);
}

function normalizeSignals(tabState) {
  const now = Date.now();
  const signals = tabState.signals || {};
  if (signals.inputFocusAt && now - signals.inputFocusAt > CONSTANTS.inputFocusTtlMs) {
    signals.inputFocus = false;
  }
  if (signals.formDirtyAt && now - signals.formDirtyAt > CONSTANTS.formDirtyTtlMs) {
    signals.formDirty = false;
  }
  if (signals.aiActiveAt && now - signals.aiActiveAt > 10 * 60 * 1000) {
    signals.aiActive = false;
  }
  tabState.signals = signals;
}

function updateActivationHistory(windowId) {
  const now = Date.now();
  const arr = activationHistory.get(windowId) || [];
  arr.push(now);
  activationHistory.set(windowId, arr.slice(-10));
}

async function handleActivated(activeInfo) {
  const now = Date.now();
  updateActivationHistory(activeInfo.windowId);
  const prevTabId = state.activeTabByWindow.get(activeInfo.windowId);
  if (prevTabId && prevTabId !== activeInfo.tabId) {
    const prev = state.tabs.get(prevTabId);
    if (prev) {
      prev.activeDwellMs += Math.max(0, now - prev.lastActivatedAt);
      await upsertTabState(prev);
    }
  }

  const tab = await chrome.tabs.get(activeInfo.tabId);
  let tabState = state.tabs.get(activeInfo.tabId) || defaultTabState(tab);
  tabState.lastActivatedAt = now;
  tabState.returnCount += 1;
  state.activeTabByWindow.set(activeInfo.windowId, activeInfo.tabId);
  if (tabState.isDiscarded) {
    tabState.reactivatedAt = now;
    tabState.shieldUntil = now + CONSTANTS.reactivationGraceMs;
  }
  tabState.index = tab.index;
  await refreshTags(tabState);
  setTabState(tabState.tabId, tabState);
  await upsertTabState(tabState);
  await addRunLog({
    runId: `user-${now}-${tabState.tabId}`,
    batchId: `user-${now}`,
    timestamp: now,
    windowId: activeInfo.windowId,
    severity: "S0",
    impact: "Low",
    actionType: "USER_ACTIVATE",
    affected: { tabId: tabState.tabId, title: tabState.title, url: tabState.url },
    why: { brief: "用户激活标签页" },
    undoData: null,
  });
  schedulePolicy(activeInfo.windowId, 200);
}

async function handleTabUpdated(tabId, changeInfo, tab) {
  let tabState = state.tabs.get(tabId) || defaultTabState(tab);
  const prevGroupId = tabState.groupId;
  if (changeInfo.url) {
    tabState.url = changeInfo.url;
    tabState.domain = getDomain(changeInfo.url);
  }
  if (changeInfo.title) tabState.title = changeInfo.title;
  if (typeof changeInfo.pinned === "boolean") tabState.pinned = changeInfo.pinned;
  if (typeof changeInfo.audible === "boolean") {
    tabState.audible = changeInfo.audible;
    if (changeInfo.audible) state.globalAudible.add(tabId);
    else state.globalAudible.delete(tabId);
  }
  if (typeof changeInfo.discarded === "boolean") tabState.isDiscarded = changeInfo.discarded;
  tabState.groupId = tab.groupId === chrome.tabGroups.TAB_GROUP_ID_NONE ? null : tab.groupId;
  tabState.index = tab.index;
  await refreshTags(tabState);
  setTabState(tabId, tabState);
  await upsertTabState(tabState);
  if (prevGroupId !== tabState.groupId && tabState.groupId) {
    const meta = state.groups.get(tabState.groupId);
    if (meta) {
      meta.lastMemberAddedAt = Date.now();
      await upsertGroupMeta(meta);
    }
    if (Date.now() >= state.suspendUntil) {
      runManualReanalysis(tabState.windowId).catch(console.warn);
    }
  }
  schedulePolicy(tab.windowId, 400);
}

async function handleTabCreated(tab) {
  const tabState = defaultTabState(tab);
  await refreshTags(tabState);
  setTabState(tab.id, tabState);
  if (tab.audible) state.globalAudible.add(tab.id);
  await upsertTabState(tabState);
  schedulePolicy(tab.windowId, 400);
}

async function handleTabRemoved(tabId) {
  state.globalAudible.delete(tabId);
  for (const [windowId, activeId] of state.activeTabByWindow.entries()) {
    if (activeId === tabId) state.activeTabByWindow.delete(windowId);
  }
  deleteTabCache(tabId);
  await deleteTabState(tabId);
}

async function handleTabMoved(tabId, moveInfo) {
  if (Date.now() < state.suspendUntil) return;
  const tabState = state.tabs.get(tabId);
  if (!tabState) return;
  tabState.index = moveInfo.toIndex;
  tabState.groupId = moveInfo.groupId === chrome.tabGroups.TAB_GROUP_ID_NONE ? null : moveInfo.groupId;
  await upsertTabState(tabState);
  await addRunLog({
    runId: `user-move-${Date.now()}-${tabId}`,
    batchId: `user-move-${Date.now()}`,
    timestamp: Date.now(),
    windowId: tabState.windowId,
    severity: "S0",
    impact: "Low",
    actionType: "USER_MOVE_TAB",
    affected: { tabId, toIndex: moveInfo.toIndex, groupId: tabState.groupId },
    why: { brief: "用户移动标签页" },
    undoData: null,
  });
  runManualReanalysis(tabState.windowId).catch(console.warn);
}

async function handleGroupEvent(group) {
  const isAnchor = (group.title || "").startsWith("^") || (group.title || "").includes("[PIN]");
  const meta = {
    groupId: group.id,
    windowId: group.windowId,
    title: group.title || "",
    color: group.color || "grey",
    owner: "mixed",
    isAnchor,
    frozenUntil: 0,
    cohesion: 0,
    noiseRatio: 0,
    createdBy: "auto",
    lastMemberAddedAt: Date.now(),
    globalProtected: false,
    lastEvictAt: 0,
    index: group.index,
    collapsed: group.collapsed,
  };
  setGroupMeta(group.id, meta);
  await upsertGroupMeta(meta);
}

async function handleGroupMoved(group) {
  if (Date.now() < state.suspendUntil) return;
  await handleGroupEvent(group);
  await addRunLog({
    runId: `user-gmove-${Date.now()}-${group.id}`,
    batchId: `user-gmove-${Date.now()}`,
    timestamp: Date.now(),
    windowId: group.windowId,
    severity: "S0",
    impact: "Low",
    actionType: "USER_MOVE_GROUP",
    affected: { groupId: group.id, title: group.title || "", index: group.index },
    why: { brief: "用户移动分组" },
    undoData: null,
  });
  runManualReanalysis(group.windowId).catch(console.warn);
}

function makeApprovalId(action) {
  return `approve-${Date.now()}-${action.tabId || action.groupId || Math.random().toString(16).slice(2)}`;
}

async function enqueueApproval(action, mode) {
  for (const [, item] of state.approvalQueue.entries()) {
    if (item.action.type === action.type && item.action.tabId === action.tabId) return;
  }
  const id = makeApprovalId(action);
  const remainingMs = 60000;
  state.approvalQueue.set(id, { action, mode, remainingMs, createdAt: Date.now() });
  await chrome.notifications.create(id, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: "需要确认",
    message: `高危操作：${action.type}（60秒内活跃则${mode === "normal" ? "自动执行" : "自动取消"}）`,
    buttons: [{ title: "确认执行" }, { title: "取消" }],
    priority: 2,
  });
  await addRunLog({
    runId: `approve-${Date.now()}-${action.tabId || ""}`,
    batchId: id,
    timestamp: Date.now(),
    windowId: action.windowId,
    severity: "S4",
    impact: "High",
    actionType: "APPROVAL_REQUEST",
    affected: { tabId: action.tabId, groupId: action.groupId },
    why: { brief: "高危操作等待确认", mode },
    undoData: null,
  });
}

async function processApprovals() {
  if (!state.approvalQueue.size) return;
  const idleState = await chrome.idle.queryState(60);
  const isActive = idleState === "active";
  for (const [id, item] of state.approvalQueue.entries()) {
    if (!isActive) continue;
    item.remainingMs -= 60000;
    await chrome.notifications.update(id, {
      message: `高危操作：${item.action.type}（剩余${Math.max(0, item.remainingMs / 1000)}秒）`,
    });
    if (item.remainingMs <= 0) {
      if (item.mode === "normal") {
        await executeAction(item.action);
        await addRunLog({
          runId: `approve-auto-${Date.now()}-${item.action.tabId || ""}`,
          batchId: id,
          timestamp: Date.now(),
          windowId: item.action.windowId,
          severity: "S4",
          impact: "High",
          actionType: "APPROVAL_AUTO_CONFIRM",
          affected: { tabId: item.action.tabId, groupId: item.action.groupId },
          why: { brief: "自动确认执行" },
          undoData: null,
        });
      } else {
        await addRunLog({
          runId: `approve-auto-cancel-${Date.now()}-${item.action.tabId || ""}`,
          batchId: id,
          timestamp: Date.now(),
          windowId: item.action.windowId,
          severity: "S4",
          impact: "High",
          actionType: "APPROVAL_AUTO_CANCEL",
          affected: { tabId: item.action.tabId, groupId: item.action.groupId },
          why: { brief: "自动取消执行" },
          undoData: null,
        });
      }
      state.approvalQueue.delete(id);
      await chrome.notifications.clear(id);
    }
  }
}

chrome.notifications.onButtonClicked.addListener(async (id, buttonIndex) => {
  const item = state.approvalQueue.get(id);
  if (!item) return;
  if (buttonIndex === 0) {
    await executeAction(item.action);
    await addRunLog({
      runId: `approve-confirm-${Date.now()}-${item.action.tabId || ""}`,
      batchId: id,
      timestamp: Date.now(),
      windowId: item.action.windowId,
      severity: "S4",
      impact: "High",
      actionType: "APPROVAL_CONFIRM",
      affected: { tabId: item.action.tabId, groupId: item.action.groupId },
      why: { brief: "用户确认执行" },
      undoData: null,
    });
  } else {
    await addRunLog({
      runId: `approve-cancel-${Date.now()}-${item.action.tabId || ""}`,
      batchId: id,
      timestamp: Date.now(),
      windowId: item.action.windowId,
      severity: "S4",
      impact: "High",
      actionType: "APPROVAL_CANCEL",
      affected: { tabId: item.action.tabId, groupId: item.action.groupId },
      why: { brief: "用户取消执行" },
      undoData: null,
    });
  }
  state.approvalQueue.delete(id);
  await chrome.notifications.clear(id);
});

async function snapshotWindow(windowId) {
  const tabs = await chrome.tabs.query({ windowId });
  const groups = await chrome.tabGroups.query({ windowId });
  const groupOrder = [];
  const groupMeta = new Map();
  groups.forEach((g) => {
    groupMeta.set(g.id, { title: g.title || "", collapsed: g.collapsed, color: g.color || "grey" });
  });
  const seen = new Set();
  tabs.forEach((t) => {
    if (t.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE && !seen.has(t.groupId)) {
      seen.add(t.groupId);
      groupOrder.push(t.groupId);
    }
  });
  const tabToGroup = {};
  const tabIndex = {};
  const groupMembers = {};
  tabs.forEach((t) => {
    tabToGroup[t.id] = t.groupId === chrome.tabGroups.TAB_GROUP_ID_NONE ? null : t.groupId;
    tabIndex[t.id] = t.index;
    const gid = tabToGroup[t.id];
    if (gid !== null) {
      if (!groupMembers[gid]) groupMembers[gid] = [];
      groupMembers[gid].push(t.id);
    }
  });
  return { groupOrder, groupMeta, tabToGroup, tabIndex, groupMembers };
}

function diffSnapshot(before, after) {
  const movedTabs = [];
  const regroupedTabs = [];
  const groupOrderChanged = JSON.stringify(before.groupOrder) !== JSON.stringify(after.groupOrder);
  const collapsedChanged = [];
  Object.keys(after.tabToGroup).forEach((tabId) => {
    const bGroup = before.tabToGroup[tabId];
    const aGroup = after.tabToGroup[tabId];
    if (bGroup !== aGroup) {
      regroupedTabs.push({ tabId: Number(tabId), from: bGroup, to: aGroup });
    }
    const bIndex = before.tabIndex[tabId];
    const aIndex = after.tabIndex[tabId];
    if (bIndex !== aIndex) {
      movedTabs.push({ tabId: Number(tabId), from: bIndex, to: aIndex });
    }
  });
  for (const [gid, meta] of after.groupMeta.entries()) {
    const beforeMeta = before.groupMeta.get(gid);
    if (beforeMeta && beforeMeta.collapsed !== meta.collapsed) {
      collapsedChanged.push({ groupId: gid, from: beforeMeta.collapsed, to: meta.collapsed });
    }
  }
  return {
    组顺序变化: groupOrderChanged ? { before: before.groupOrder, after: after.groupOrder } : "无",
    标签移动: movedTabs.length ? movedTabs : "无",
    组成员变化: regroupedTabs.length ? regroupedTabs : "无",
    折叠变化: collapsedChanged.length ? collapsedChanged : "无",
  };
}

function schedulePolicy(windowId, delayMs) {
  if (!prefs.enabled) return;
  if (prefs.manualOnly) return;
  if (Date.now() < state.suspendUntil) return;
  if (pendingPolicy.has(windowId)) clearTimeout(pendingPolicy.get(windowId));
  const timer = setTimeout(() => {
    pendingPolicy.delete(windowId);
    runPolicy(windowId).catch((err) => console.warn("runPolicy failed", err));
  }, delayMs);
  pendingPolicy.set(windowId, timer);
}

async function runPolicy(windowId) {
  const now = Date.now();
  const lastTick = state.lastDwellTick.get(windowId) || now;
  const activeId = state.activeTabByWindow.get(windowId);
  if (activeId) {
    const activeTab = state.tabs.get(activeId);
    if (activeTab) {
      activeTab.activeDwellMs += Math.max(0, now - lastTick);
      await upsertTabState(activeTab);
    }
  }
  state.lastDwellTick.set(windowId, now);
  const liveTabs = await chrome.tabs.query({ windowId });
  liveTabs.forEach((t) => {
    const tabState = state.tabs.get(t.id);
    if (tabState) tabState.index = t.index;
  });
  const tabs = Array.from(state.tabs.values()).filter((t) => t.windowId === windowId);
  const dupTags = detectDuplicates(tabs);
  tabs.forEach((t) => {
    const dup = dupTags.get(t.tabId);
    if (dup && dup.length) {
      t.tagsFast = mergeTags(t.tagsFast || [], dup);
      t.tagsMerged = mergeTags(t.tagsFast || [], t.tagsSlow || []);
    }
  });
  const groups = new Map(Array.from(state.groups.entries()).filter(([, g]) => g.windowId === windowId));
  if (state.globalAudible.size > 0) {
    const audibleGroups = new Set(tabs.filter((t) => t.audible && t.groupId).map((t) => t.groupId));
    audibleGroups.forEach((gid) => {
      const meta = groups.get(gid);
      if (meta && !meta.globalProtected) {
        meta.globalProtected = true;
        upsertGroupMeta(meta).catch(console.warn);
      }
    });
  }
  const recentInteraction = tabs.some((t) => t.signals?.interactionAt && now - t.signals.interactionAt < 2000);
  const busy = isBusy(activationHistory.get(windowId) || [], now) || recentInteraction;
  let actions = buildPlan(windowId, tabs, groups, prefs, now, state.globalAudible.size > 0, busy, state.lastSortAt);
  const before = await snapshotWindow(windowId);
  if (prefs.mode !== "aggressive") {
    const highRisk = actions.filter((a) => a.type === "CLOSE_TAB");
    actions = actions.filter((a) => a.type !== "CLOSE_TAB");
    highRisk.forEach((a) => enqueueApproval(a, prefs.mode));
  }
  const result = await applyPlan(actions, {
    windowId,
    tabCount: tabs.length,
    groupCount: groups.size,
    brief: "运行批次",
    summary: {
      模式: prefs.mode,
      忙碌: busy,
      全局音频: state.globalAudible.size > 0,
      动作数: actions.length,
    },
  });
  const after = await snapshotWindow(windowId);
  const diff = diffSnapshot(before, after);
  if (result?.batchId) {
    // Append diff as a separate batch summary entry
    await addRunLog({
      runId: `${result.batchId}-diff`,
      batchId: result.batchId,
      timestamp: Date.now(),
      windowId,
      severity: "S0",
      impact: "Low",
      actionType: "BATCH_DIFF",
      affected: { windowId },
      why: { brief: "运行变化", summary: diff, results: [] },
      undoData: null,
    });
  }
  if (result?.hasMoves) state.lastSortAt = now;
}

async function runPolicyAll() {
  const windows = new Set(Array.from(state.tabs.values()).map((t) => t.windowId));
  for (const windowId of windows) {
    await runPolicy(windowId);
  }
}

async function runSlowTrack() {
  if (!prefs.enabled) return;
  const freq = (prefs.llmSettings?.frequency || 10) * 60000;
  if (Date.now() - state.lastSlowRun < freq) return;
  state.lastSlowRun = Date.now();
  const batchSize = prefs.llmSettings?.batchSize || 5;
  const tabsAll = Array.from(state.tabs.values());
  const strategy = state.slowStrategyIndex % 4;
  state.slowStrategyIndex++;
  const level = prefs.llmLevel || "medium";

  if (strategy === 0) {
    const candidates = selectHotUnseen(tabsAll, batchSize);
    for (const tabState of candidates) {
      const payload = buildSlowInputCompact(tabState, prefs);
      const check = canUseLlm(estimateTokens(payload));
      if (!check.ok) {
        await addRunLog({
          runId: `llm-skip-${Date.now()}-${tabState.tabId}`,
          batchId: `llm-skip-${Date.now()}`,
          timestamp: Date.now(),
          windowId: tabState.windowId,
          severity: "S0",
          impact: "Low",
          actionType: "LLM_SKIP",
          affected: { tabId: tabState.tabId },
          why: { brief: "LLM 预算不足", reason: check.reason },
          undoData: null,
        });
        continue;
      }
      const check = canUseLlm(estimateTokens(payload));
      if (!check.ok) continue;
      const raw = await callLlm(prefs, payload);
      const result = validateLlmResult(raw);
      if (result?.confidence && result.confidence < 0.7) continue;
      applySlowResult(tabState, result);
      await upsertTabState(tabState);
      await handleLlmSuggestions(tabState, result);
      await addRunLog({
        runId: `llm-${Date.now()}-${tabState.tabId}`,
        batchId: `llm-${Date.now()}`,
        timestamp: Date.now(),
        windowId: tabState.windowId,
        severity: "S0",
        impact: "Low",
        actionType: "LLM_UPDATE",
        affected: { tabId: tabState.tabId, title: tabState.title, url: tabState.url },
        why: {
          brief: "LLM 轻量更新(高活跃未分析)",
          tags: (result.tags_add || []).map((t) => t.name),
          llm: { request: payload, response: result },
        },
        undoData: null,
      });
    }
  } else if (strategy === 1 && level !== "low") {
    const groupMap = new Map();
    tabsAll.forEach((t) => {
      if (!t.groupId) return;
      if (!groupMap.has(t.groupId)) groupMap.set(t.groupId, []);
      groupMap.get(t.groupId).push(t);
    });
    for (const [groupId, tabs] of groupMap.entries()) {
      const payload = buildGroupInput(groupId, tabs, prefs);
      const check = canUseLlm(estimateTokens(payload));
      if (!check.ok) continue;
      const raw = await callLlm(prefs, payload);
      const result = validateLlmResult(raw);
      if (!result || (result.confidence && result.confidence < 0.7)) continue;
      const name = result.group_name;
      if (name && typeof name === "string" && name.trim()) {
        const meta = state.groups.get(groupId);
        if (meta && !meta.isAnchor && meta.title !== name.trim()) {
          await chrome.tabGroups.update(groupId, { title: name.trim() });
          meta.title = name.trim();
          await upsertGroupMeta(meta);
        }
      }
      await addRunLog({
        runId: `llm-group-${Date.now()}-${groupId}`,
        batchId: `llm-group-${Date.now()}`,
        timestamp: Date.now(),
        windowId: tabs[0]?.windowId,
        severity: "S1",
        impact: "Low",
        actionType: "LLM_GROUP_SUMMARY",
        affected: { groupId, title: name || "" },
        why: { brief: "LLM 组级总结", llm: { request: payload, response: result } },
        undoData: null,
      });
    }
  } else if (strategy === 2 && level !== "low") {
    const candidates = selectDrift(tabsAll, batchSize);
    for (const tabState of candidates) {
      const payload = buildSlowInput(tabState, prefs);
      const check = canUseLlm(estimateTokens(payload));
      if (!check.ok) continue;
      const raw = await callLlm(prefs, payload);
      const result = validateLlmResult(raw);
      if (result?.confidence && result.confidence < 0.7) continue;
      applySlowResult(tabState, result);
      await upsertTabState(tabState);
      await handleLlmSuggestions(tabState, result);
      await addRunLog({
        runId: `llm-drift-${Date.now()}-${tabState.tabId}`,
        batchId: `llm-drift-${Date.now()}`,
        timestamp: Date.now(),
        windowId: tabState.windowId,
        severity: "S0",
        impact: "Low",
        actionType: "LLM_DRIFT_CHECK",
        affected: { tabId: tabState.tabId, title: tabState.title, url: tabState.url },
        why: { brief: "LLM 漂移复查", llm: { request: payload, response: result } },
        undoData: null,
      });
    }
  } else if (level === "high") {
    const candidates = selectSlowCandidates(tabsAll, batchSize);
    for (const tabState of candidates) {
      const payload = buildSlowInput(tabState, prefs);
      const check = canUseLlm(estimateTokens(payload));
      if (!check.ok) continue;
      const raw = await callLlm(prefs, payload);
      const result = validateLlmResult(raw);
      if (result?.confidence && result.confidence < 0.7) continue;
      applySlowResult(tabState, result);
      await upsertTabState(tabState);
      await handleLlmSuggestions(tabState, result);
      await addRunLog({
        runId: `llm-${Date.now()}-${tabState.tabId}`,
        batchId: `llm-${Date.now()}`,
        timestamp: Date.now(),
        windowId: tabState.windowId,
        severity: "S0",
        impact: "Low",
        actionType: "LLM_UPDATE",
        affected: { tabId: tabState.tabId, title: tabState.title, url: tabState.url },
        why: {
          brief: "LLM 常规更新",
          tags: (result.tags_add || []).map((t) => t.name),
          llm: { request: payload, response: result },
        },
        undoData: null,
      });
    }
  }
  } else {
    const candidates = selectHotUnseen(tabsAll, batchSize);
    for (const tabState of candidates) {
      const payload = buildSlowInputCompact(tabState, prefs);
      const raw = await callLlm(prefs, payload);
      const result = validateLlmResult(raw);
      if (result?.confidence && result.confidence < 0.7) continue;
      applySlowResult(tabState, result);
      await upsertTabState(tabState);
      await handleLlmSuggestions(tabState, result);
      await addRunLog({
        runId: `llm-${Date.now()}-${tabState.tabId}`,
        batchId: `llm-${Date.now()}`,
        timestamp: Date.now(),
        windowId: tabState.windowId,
        severity: "S0",
        impact: "Low",
        actionType: "LLM_UPDATE",
        affected: { tabId: tabState.tabId, title: tabState.title, url: tabState.url },
        why: {
          brief: "LLM 轻量更新",
          tags: (result.tags_add || []).map((t) => t.name),
          llm: { request: payload, response: result },
        },
        undoData: null,
      });
    }
  }
}

async function runManualReanalysis(windowId) {
  if (!prefs.enabled) return;
  if (state.manualReanalysisInFlight.has(windowId)) return;
  if (!prefs.llmSettings || prefs.llmSettings.provider === "none") return;
  state.manualReanalysisInFlight.add(windowId);
  try {
    const tabs = Array.from(state.tabs.values()).filter((t) => t.windowId === windowId);
    for (const tabState of tabs) {
      const payload = buildSlowInputCompact(tabState, prefs);
      const check = canUseLlm(estimateTokens(payload));
      if (!check.ok) {
        await addRunLog({
          runId: `llm-skip-${Date.now()}-${tabState.tabId}`,
          batchId: `llm-skip-${Date.now()}`,
          timestamp: Date.now(),
          windowId: tabState.windowId,
          severity: "S0",
          impact: "Low",
          actionType: "LLM_SKIP",
          affected: { tabId: tabState.tabId },
          why: { brief: "LLM 预算不足", reason: check.reason },
          undoData: null,
        });
        continue;
      }
      const raw = await callLlm(prefs, payload);
      const result = validateLlmResult(raw);
      if (!result) continue;
      if (typeof result.confidence === "number" && result.confidence < 0.7) continue;
      applySlowResult(tabState, result);
      await upsertTabState(tabState);
      await handleLlmSuggestions(tabState, result);
      await addRunLog({
        runId: `llm-manual-${Date.now()}-${tabState.tabId}`,
        batchId: `llm-manual-${Date.now()}`,
        timestamp: Date.now(),
        windowId: tabState.windowId,
        severity: "S0",
        impact: "Low",
        actionType: "LLM_MANUAL_REANALYSIS",
        affected: { tabId: tabState.tabId, title: tabState.title, url: tabState.url },
        why: {
          brief: "手动触发 LLM 全量重分析(轻量)",
          tags: (result.tags_add || []).map((t) => t.name),
          llm: { request: payload, response: result },
        },
        undoData: null,
      });
    }
    schedulePolicy(windowId, 200);
  } finally {
    state.manualReanalysisInFlight.delete(windowId);
  }
}

async function handleContentSignal(message, sender) {
  const tabId = sender.tab?.id;
  if (!tabId) return;
  const tabState = state.tabs.get(tabId) || defaultTabState(sender.tab);
  const now = Date.now();
  if (message.payload?.contentHash) tabState.contentHash = message.payload.contentHash;
  tabState.signals = {
    ...(tabState.signals || {}),
    ...message.payload,
  };
  tabState.lastSignalAt = now;
  if (message.payload?.interactionAt && message.payload.interactionAt >= (tabState.lastInteractionAt || 0)) {
    tabState.lastInteractionAt = message.payload.interactionAt;
    tabState.interactEMA = Math.min(1, tabState.interactEMA + 0.05);
  }
  await refreshTags(tabState);
  setTabState(tabId, tabState);
  await upsertTabState(tabState);
  schedulePolicy(tabState.windowId, 500);
}

async function handleLlmSuggestions(tabState, result) {
  const confidence = typeof result.confidence === "number" ? result.confidence : 0;
  if (confidence < 0.8) return;
  const groupId = tabState.groupId;
  const groupName = typeof result.group_name === "string" ? result.group_name.trim() : "";
  if (groupId && groupName && groupName !== "其他" && groupName !== "Archived") {
    const meta = state.groups.get(groupId);
    const currentTitle = meta?.title || "";
    const isAnchor = meta?.isAnchor;
    if (!isAnchor && currentTitle && currentTitle !== groupName) {
      await chrome.tabGroups.update(groupId, { title: groupName });
      meta.title = groupName;
      await upsertGroupMeta(meta);
      await addRunLog({
        runId: `llm-rename-${Date.now()}-${groupId}`,
        batchId: `llm-rename-${Date.now()}`,
        timestamp: Date.now(),
        windowId: tabState.windowId,
        severity: "S1",
        impact: "Low",
        actionType: "LLM_RENAME_GROUP",
        affected: { groupId, title: groupName },
        why: { brief: "LLM 建议分组命名", confidence },
        undoData: null,
      });
    }
  }
  if (result.suggest_action === "merge" && typeof result.merge_with_group === "string") {
    await addRunLog({
      runId: `llm-merge-${Date.now()}-${tabState.tabId}`,
      batchId: `llm-merge-${Date.now()}`,
      timestamp: Date.now(),
      windowId: tabState.windowId,
      severity: "S2",
      impact: "Medium",
      actionType: "LLM_SUGGEST_MERGE",
      affected: { tabId: tabState.tabId, fromGroupId: groupId, mergeWith: result.merge_with_group },
      why: { brief: "LLM 建议合并分组", confidence },
      undoData: null,
    });
  }
  if (result.suggest_action === "evict" && confidence >= 0.9) {
    await addRunLog({
      runId: `llm-evict-${Date.now()}-${tabState.tabId}`,
      batchId: `llm-evict-${Date.now()}`,
      timestamp: Date.now(),
      windowId: tabState.windowId,
      severity: "S2",
      impact: "Medium",
      actionType: "LLM_SUGGEST_EVICT",
      affected: { tabId: tabState.tabId, groupId },
      why: { brief: "LLM 建议剔离", confidence },
      undoData: null,
    });
  }
}

async function loadPrefs() {
  const stored = await chrome.storage.local.get(["prefs"]);
  prefs = { ...DEFAULT_PREFS, ...(stored.prefs || {}) };
  const dbPrefs = await getPrefsDb();
  if (!dbPrefs) await setPrefsDb(prefs);
}

async function savePrefs(next) {
  prefs = { ...prefs, ...next };
  await chrome.storage.local.set({ prefs });
  await setPrefsDb(prefs);
}

async function resetPrefs() {
  prefs = { ...DEFAULT_PREFS };
  await chrome.storage.local.set({ prefs });
  await setPrefsDb(prefs);
}

async function hydrate() {
  await openDb();
  await loadPrefs();
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    const tabState = defaultTabState(tab);
    await refreshTags(tabState);
    setTabState(tab.id, tabState);
    if (tab.audible) state.globalAudible.add(tab.id);
    await upsertTabState(tabState);
  }
  const groups = await chrome.tabGroups.query({});
  for (const group of groups) {
    await handleGroupEvent(group);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  hydrate().catch(console.warn);
});

chrome.runtime.onStartup.addListener(() => {
  hydrate().catch(console.warn);
});

chrome.alarms.create("fastTick", { periodInMinutes: 1 });
chrome.alarms.create("slowTick", { periodInMinutes: 5 });
chrome.alarms.create("approvalTick", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "fastTick" && !prefs.manualOnly) runPolicyAll().catch(console.warn);
  if (alarm.name === "slowTick") runSlowTrack().catch(console.warn);
  if (alarm.name === "approvalTick") processApprovals().catch(console.warn);
});

chrome.tabs.onActivated.addListener((info) => {
  handleActivated(info).catch(console.warn);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  handleTabUpdated(tabId, changeInfo, tab).catch(console.warn);
});

chrome.tabs.onCreated.addListener((tab) => {
  handleTabCreated(tab).catch(console.warn);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  handleTabRemoved(tabId).catch(console.warn);
});
chrome.tabs.onMoved.addListener((tabId, moveInfo) => {
  handleTabMoved(tabId, moveInfo).catch(console.warn);
});

chrome.tabGroups.onCreated.addListener((group) => handleGroupEvent(group).catch(console.warn));
chrome.tabGroups.onUpdated.addListener((group) => handleGroupEvent(group).catch(console.warn));
chrome.tabGroups.onMoved.addListener((group) => handleGroupMoved(group).catch(console.warn));
chrome.tabGroups.onRemoved.addListener((group) => {
  deleteGroupCache(group.id);
  deleteGroupMeta(group.id).catch(console.warn);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "CONTENT_SIGNAL") {
    handleContentSignal(message, sender).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (message?.type === "GET_PREFS") {
    sendResponse({ ok: true, prefs });
    return false;
  }
  if (message?.type === "SET_PREFS") {
    savePrefs(message.prefs).then(() => sendResponse({ ok: true, prefs }));
    return true;
  }
  if (message?.type === "GET_RUNLOGS") {
    listRunLogs().then((logs) => sendResponse({ ok: true, logs }));
    return true;
  }
  if (message?.type === "UNDO_RUNLOG") {
    getRunLog(message.runId).then(undoRunLog).then((ok) => sendResponse({ ok }));
    return true;
  }
  if (message?.type === "RESET_PREFS") {
    resetPrefs().then(() => sendResponse({ ok: true, prefs }));
    return true;
  }
  if (message?.type === "RUN_POLICY_NOW") {
    runPolicyAll()
      .then(async () => {
        const windows = new Set(Array.from(state.tabs.values()).map((t) => t.windowId));
        for (const windowId of windows) {
          await runManualReanalysis(windowId);
        }
        sendResponse({ ok: true });
      })
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  if (message?.type === "TEST_LLM") {
    const settings = message.settings || {};
    const samplePayload = {
      task: "tab_tagging",
      schema: {
        tags_add: [{ name: "string", conf: "0..1" }],
        tags_remove: [{ name: "string", conf: "0..1" }],
        intent: "work|research|learn|entertain|communicate|manage|purchase|debug|plan|other",
        value_tier: "high|mid|low",
        importance: "0..1",
        outlier_in_group: "0..1",
        dup_hint: "none|duplicate_url|near_duplicate",
        suggest_action: "keep|archive|discard|close|evict|split|merge",
        confidence: "0..1",
        reason_brief: "string<=160",
      },
      example_output: {
        tags_add: [{ name: "content.doc", conf: 0.8 }],
        tags_remove: [],
        intent: "work",
        value_tier: "high",
        importance: 0.6,
        outlier_in_group: 0.2,
        dup_hint: "none",
        suggest_action: "keep",
        confidence: 0.82,
        reason_brief: "work doc page with sustained interaction",
      },
      input: {
        meta: { url: "https://example.com", domain: "example.com", title: "Example" },
        content_l1: "This is a short test document about tabs and productivity.",
        behavior: { idle_minutes: 10, dwell_minutes: 3, activate_ema: 0.4, interact_ema: 0.2, return_count: 1 },
        state: { audible: false, editing: false, input_focus: false, ai_active: false, sensitive: false },
      },
    };
    const check = canUseLlm(estimateTokens(samplePayload));
    if (!check.ok) {
      sendResponse({ ok: false, error: check.reason });
      return true;
    }
    testLlmValidate(settings, samplePayload)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  return false;
});

hydrate().catch(console.warn);
