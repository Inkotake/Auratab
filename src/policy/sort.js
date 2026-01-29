import { CONSTANTS } from "../common/constants.js";
import { computeTabScore, computeGroupScore } from "./scoring.js";
import { tagSet } from "./tags.js";

export function buildAtomicMoves(currentOrder, targetOrder) {
  const pos = new Map();
  currentOrder.forEach((id, idx) => pos.set(id, idx));

  let maxDisp = 0;
  let totalDisp = 0;
  targetOrder.forEach((id, targetIdx) => {
    const cur = pos.get(id);
    if (cur === undefined) return;
    const d = Math.abs(cur - targetIdx);
    maxDisp = Math.max(maxDisp, d);
    totalDisp += d;
  });

  if (maxDisp < CONSTANTS.maxDispGate || totalDisp < CONSTANTS.totalDispGate) return [];

  const ops = [];
  const working = currentOrder.slice();
  for (let i = 0; i < targetOrder.length; i++) {
    const id = targetOrder[i];
    if (working[i] === id) continue;
    const j = working.indexOf(id);
    if (j < 0) continue;
    ops.push({ id, index: i });
    working.splice(j, 1);
    working.splice(i, 0, id);
  }
  return ops;
}

function isAnchorGroup(groupMeta) {
  if (!groupMeta) return false;
  if (groupMeta.isAnchor) return true;
  const title = groupMeta.title || "";
  return title.startsWith("^") || title.includes("[PIN]");
}

export function buildSortPlan(windowId, tabStates, groupMetaMap, now, tagWeights) {
  const actions = [];
  const groupToTabs = new Map();
  tabStates.forEach((t) => {
    const key = t.groupId ?? -1;
    if (!groupToTabs.has(key)) groupToTabs.set(key, []);
    groupToTabs.get(key).push(t);
  });

  const groupScores = [];
  groupToTabs.forEach((tabs, groupId) => {
    if (groupId === -1) return;
    const score = computeGroupScore(tabs, now, tagWeights);
    const meta = groupMetaMap.get(groupId);
    groupScores.push({ groupId, score, meta });
  });

  const anchorGroups = groupScores.filter((g) => isAnchorGroup(g.meta));
  const normalGroups = groupScores.filter((g) => !isAnchorGroup(g.meta));
  const currentOrderIndex = new Map(
    groupScores
      .slice()
      .sort((a, b) => (a.meta?.index ?? 0) - (b.meta?.index ?? 0))
      .map((g, idx) => [g.groupId, idx])
  );
  normalGroups.sort((a, b) => {
    const diff = b.score - a.score;
    if (Math.abs(diff) < CONSTANTS.stabilityThreshold) {
      return (currentOrderIndex.get(a.groupId) ?? 0) - (currentOrderIndex.get(b.groupId) ?? 0);
    }
    return diff;
  });

  const targetGroupOrder = anchorGroups
    .sort((a, b) => (a.meta?.title || "").localeCompare(b.meta?.title || ""))
    .map((g) => g.groupId)
    .concat(normalGroups.map((g) => g.groupId));

  const currentGroupOrder = groupScores
    .slice()
    .sort((a, b) => (a.meta?.index ?? 0) - (b.meta?.index ?? 0))
    .map((g) => g.groupId);

  const groupMoves = buildAtomicMoves(currentGroupOrder, targetGroupOrder);
  groupMoves.forEach((move) => {
    actions.push({
      severity: "S0",
      type: "MOVE_GROUP",
      windowId,
      groupId: move.id,
      targetIndex: move.index,
      impact: "Low",
      reason: { brief: "group sort" },
    });
  });

  groupToTabs.forEach((tabs, groupId) => {
    if (groupId === -1) return;
    const sorted = tabs.slice().sort((a, b) => {
      const aTags = tagSet(a.tagsMerged || a.tagsFast || []);
      const bTags = tagSet(b.tagsMerged || b.tagsFast || []);
      const aPriority = aTags.has("state.audible") || aTags.has("state.input_focus") || aTags.has("state.form_dirty") || aTags.has("state.editing") || aTags.has("state.ai_active");
      const bPriority = bTags.has("state.audible") || bTags.has("state.input_focus") || bTags.has("state.form_dirty") || bTags.has("state.editing") || bTags.has("state.ai_active");
      if (aPriority && !bPriority) return -1;
      if (!aPriority && bPriority) return 1;
      return computeTabScore(b, now, tagWeights) - computeTabScore(a, now, tagWeights);
    });

    const currentOrder = tabs.slice().sort((a, b) => a.index - b.index).map((t) => t.tabId);
    const targetOrder = sorted.map((t) => t.tabId);
    const moves = buildAtomicMoves(currentOrder, targetOrder);
    moves.forEach((move) => {
      actions.push({
        severity: "S0",
        type: "MOVE_TAB",
        windowId,
        groupId,
        tabId: move.id,
        targetIndex: move.index,
        impact: "Low",
        reason: { brief: "tab sort" },
      });
    });
  });

  return actions;
}
