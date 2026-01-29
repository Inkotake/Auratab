import { addRunLog } from "../storage/runlog.js";
import { upsertTabState } from "../storage/tabs.js";
import { upsertGroupMeta } from "../storage/groups.js";
import { state } from "../background/state.js";
import { recordActionStats } from "../policy/learning.js";
import { setPrefs } from "../storage/prefs.js";

function makeId() {
  return (self.crypto && self.crypto.randomUUID) ? self.crypto.randomUUID() : `run-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function getGroupFirstTabIndex(windowId, groupId) {
  const tabs = await chrome.tabs.query({ windowId });
  const groupTabs = tabs.filter((t) => t.groupId === groupId).sort((a, b) => a.index - b.index);
  if (!groupTabs.length) return null;
  return groupTabs[0].index;
}

async function getGroupIndexTarget(windowId, targetGroupOrderIndex) {
  const tabs = await chrome.tabs.query({ windowId });
  const groupOrder = [];
  const seen = new Set();
  tabs.forEach((t) => {
    if (t.groupId === chrome.tabGroups.TAB_GROUP_ID_NONE) return;
    if (seen.has(t.groupId)) return;
    seen.add(t.groupId);
    groupOrder.push({ groupId: t.groupId, index: t.index });
  });
  if (targetGroupOrderIndex >= groupOrder.length) {
    return tabs.length;
  }
  return groupOrder[targetGroupOrderIndex]?.index ?? tabs.length;
}

async function findGroupByTitle(windowId, title) {
  const groups = await chrome.tabGroups.query({ windowId });
  const lower = title.toLowerCase();
  const found = groups.find((g) => (g.title || "").toLowerCase() === lower);
  return found ? found.id : null;
}

export async function executeAction(action) {
  const runId = makeId();
  const batchId = action.batchId || runId;
  const timestamp = Date.now();

  if (action.type === "MOVE_GROUP") {
    const targetIndex = await getGroupIndexTarget(action.windowId, action.targetIndex || 0);
    await chrome.tabGroups.move(action.groupId, { index: targetIndex });
  }

  if (action.type === "MOVE_TAB") {
    const baseIndex = await getGroupFirstTabIndex(action.windowId, action.groupId);
    if (baseIndex !== null) {
      const targetIndex = baseIndex + (action.targetIndex || 0);
      await chrome.tabs.move(action.tabId, { index: targetIndex });
    }
  }

  if (action.type === "COLLAPSE_GROUP") {
    await chrome.tabGroups.update(action.groupId, { collapsed: true });
  }

  if (action.type === "DISCARD_TAB") {
    await chrome.tabs.discard(action.tabId);
    const tabState = state.tabs.get(action.tabId);
    if (tabState) {
      tabState.isDiscarded = true;
      tabState.lastDiscardAt = Date.now();
      tabState.discardCount = (tabState.discardCount || 0) + 1;
      await upsertTabState(tabState);
    }
  }

  if (action.type === "EVICT_OUTLIER") {
    const sourceMeta = state.groups.get(action.groupId);
    if (sourceMeta) {
      sourceMeta.lastEvictAt = Date.now();
      await upsertGroupMeta(sourceMeta);
    }
    let targetGroupId = action.targetGroupId;
    if (!targetGroupId && action.allowCreateTemp) {
      targetGroupId = await findGroupByTitle(action.windowId, "其他");
    }
    if (targetGroupId) {
      await chrome.tabs.group({ tabIds: [action.tabId], groupId: targetGroupId });
    } else if (action.allowCreateTemp) {
      const newGroupId = await chrome.tabs.group({ tabIds: [action.tabId] });
      await chrome.tabGroups.update(newGroupId, { title: "其他", color: "grey" });
      const meta = {
        groupId: newGroupId,
        windowId: action.windowId,
        title: "其他",
        color: "grey",
        owner: "auto",
        isAnchor: false,
        frozenUntil: 0,
        cohesion: 0,
        noiseRatio: 0,
        createdBy: "eviction",
        lastMemberAddedAt: Date.now(),
        globalProtected: false,
        index: 0,
        collapsed: false,
        lastEvictAt: Date.now(),
      };
      state.groups.set(newGroupId, meta);
      await upsertGroupMeta(meta);
    }
  }

  if (action.type === "ARCHIVE_TABS") {
    if (!action.tabIds || !action.tabIds.length) return;
    let targetGroupId = action.targetGroupId;
    if (!targetGroupId) {
      targetGroupId = await chrome.tabs.group({ tabIds: action.tabIds });
    } else {
      await chrome.tabs.group({ tabIds: action.tabIds, groupId: targetGroupId });
    }
    await chrome.tabGroups.update(targetGroupId, { collapsed: true, title: "Archived", color: "grey" });
  }

  let undoData = null;
  if (action.type === "CLOSE_TAB") {
    const tab = await chrome.tabs.get(action.tabId);
    const group = tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE ? state.groups.get(tab.groupId) : null;
    undoData = {
      url: tab.url,
      index: tab.index,
      windowId: tab.windowId,
      groupId: tab.groupId,
      group: group ? { title: group.title, color: group.color, collapsed: group.collapsed } : null,
    };
    await chrome.tabs.remove(action.tabId);
  }

  await addRunLog({
    runId,
    batchId,
    timestamp,
    windowId: action.windowId,
    severity: action.severity,
    impact: action.impact || "Low",
    actionType: action.type,
    affected: { tabId: action.tabId, groupId: action.groupId },
    why: action.reason || {},
    undoData,
  });

  const stored = await chrome.storage.local.get(["prefs"]);
  const prefs = stored.prefs || {};
  const next = recordActionStats(prefs);
  await chrome.storage.local.set({ prefs: next });
  await setPrefs(next);
}
