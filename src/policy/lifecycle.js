import { MODE_DEFAULTS, CONSTANTS } from "../common/constants.js";
import { hasHardProtect, hasSoftProtect } from "./gates.js";
import { tagSet } from "./tags.js";
import { findOutlier, buildGroupVectors, mostSimilarGroup } from "./outliers.js";
import { domainMatchesList } from "../common/utils.js";

function isKillCandidate(tags) {
  const hasNoise = Array.from(tags).some((t) => t.startsWith("noise."));
  const low = tags.has("value.low") || tags.has("content.social");
  return hasNoise || low;
}

function applyOverrides(tags, overrides, base) {
  const out = {
    discardAfterMinutes: base.discardAfterMinutes,
    closeAfterDiscardMinutes: base.closeAfterDiscardMinutes,
    archiveAfterMinutes: base.archiveAfterMinutes,
  };
  const entries = Object.entries(overrides || {});
  for (const [key, val] of entries) {
    const required = key.split("+").map((s) => s.trim()).filter(Boolean);
    if (!required.length) continue;
    if (required.every((t) => tags.has(t))) {
      if (typeof val.discardAfterMinutes === "number") out.discardAfterMinutes = val.discardAfterMinutes;
      if (typeof val.closeAfterDiscardMinutes === "number") out.closeAfterDiscardMinutes = val.closeAfterDiscardMinutes;
      if (typeof val.archiveAfterMinutes === "number") out.archiveAfterMinutes = val.archiveAfterMinutes;
    }
  }
  return out;
}

export function buildLifecyclePlan(windowId, tabStates, groupMetaMap, prefs, now, globalAudible) {
  const actions = [];
  const mode = prefs.mode;
  const modeDefaults = MODE_DEFAULTS[mode] || MODE_DEFAULTS.normal;
  const allowlist = prefs.allowlist || [];
  const blocklist = prefs.blocklist || [];

  // Outlier eviction (S2)
  if (modeDefaults.evictionIntervalMinutes > 0) {
    const groupToTabs = new Map();
    tabStates.forEach((t) => {
      const key = t.groupId ?? -1;
      if (key === -1) return;
      if (!groupToTabs.has(key)) groupToTabs.set(key, []);
      groupToTabs.get(key).push(t);
    });
    const groups = Array.from(groupToTabs.entries()).map(([groupId, tabs]) => ({ groupId, tabs }));
    const groupVectors = buildGroupVectors(groups);
    const existingTemp = Array.from(groupMetaMap.values()).find(
      (g) => g.windowId === windowId && (g.title || "").toLowerCase() === "其他"
    );

    groups.forEach(({ groupId, tabs }) => {
      const meta = groupMetaMap.get(groupId);
      if (!meta || meta.globalProtected) return;
      const lastEvictAt = meta.lastEvictAt || 0;
      if (now - lastEvictAt < modeDefaults.evictionIntervalMinutes * 60000) return;
      const outlier = findOutlier(tabs);
      if (!outlier) return;
      const outlierDomain = outlier.tab.domain || "";
      if (domainMatchesList(outlierDomain, allowlist)) return;
      const targetGroupId = mostSimilarGroup(outlier.tab, groupVectors, groupId);
      actions.push({
        severity: "S2",
        type: "EVICT_OUTLIER",
        windowId,
        groupId,
        tabId: outlier.tab.tabId,
        targetGroupId: targetGroupId || (existingTemp ? existingTemp.groupId : null),
        allowCreateTemp: !targetGroupId,
        impact: "Medium",
        reason: { brief: "outlier eviction", tags: Array.from(tagSet(outlier.tab.tagsMerged || outlier.tab.tagsFast || [])) },
      });
    });
  }

  // Collapse idle groups
  if (modeDefaults.foldAfterMinutes > 0) {
    const groupToTabs = new Map();
    tabStates.forEach((t) => {
      const key = t.groupId ?? -1;
      if (!groupToTabs.has(key)) groupToTabs.set(key, []);
      groupToTabs.get(key).push(t);
    });
    groupToTabs.forEach((tabs, groupId) => {
      if (groupId === -1) return;
      const meta = groupMetaMap.get(groupId);
      if (!meta || meta.collapsed) return;
      if (meta.globalProtected) return;
      if (meta.frozenUntil && now < meta.frozenUntil) return;
      const newest = Math.max(...tabs.map((t) => t.lastActivatedAt || 0));
      const idleMinutes = (now - newest) / 60000;
      if (idleMinutes >= modeDefaults.foldAfterMinutes) {
        actions.push({
          severity: "S1",
          type: "COLLAPSE_GROUP",
          windowId,
          groupId,
          impact: "Low",
          reason: { brief: "idle group -> collapse" },
        });
      }
    });
  }

  // Archive idle groups (S3)
  if (modeDefaults.archiveAfterMinutes > 0) {
    const groupToTabs = new Map();
    tabStates.forEach((t) => {
      const key = t.groupId ?? -1;
      if (key === -1) return;
      if (!groupToTabs.has(key)) groupToTabs.set(key, []);
      groupToTabs.get(key).push(t);
    });
    groupToTabs.forEach((tabs, groupId) => {
      const meta = groupMetaMap.get(groupId);
      if (!meta || meta.globalProtected) return;
      if (tabs.some((t) => domainMatchesList(t.domain || "", allowlist))) return;
      const newest = Math.max(...tabs.map((t) => t.lastActivatedAt || 0));
      const idleMinutes = (now - newest) / 60000;
      if (idleMinutes >= modeDefaults.archiveAfterMinutes) {
        actions.push({
          severity: "S3",
          type: "ARCHIVE_TABS",
          windowId,
          groupId,
          tabIds: tabs.map((t) => t.tabId),
          impact: "Medium",
          reason: { brief: "idle group -> archive", tags: tabs.flatMap((t) => Array.from(tagSet(t.tagsMerged || t.tagsFast || []))) },
        });
      }
    });
  }

  // Temp group decay -> archive or merge (S3)
  const tempDecayMs = modeDefaults.tempGroupDecayMinutes * 60000;
  if (tempDecayMs > 0) {
    const groupToTabs = new Map();
    tabStates.forEach((t) => {
      const key = t.groupId ?? -1;
      if (key === -1) return;
      if (!groupToTabs.has(key)) groupToTabs.set(key, []);
      groupToTabs.get(key).push(t);
    });
    const groups = Array.from(groupToTabs.entries()).map(([groupId, tabs]) => ({ groupId, tabs }));
    const groupVectors = buildGroupVectors(groups);
    groups.forEach(({ groupId, tabs }) => {
      const meta = groupMetaMap.get(groupId);
      if (!meta || meta.createdBy !== "eviction") return;
      if (tabs.length >= 2) return;
      if (now - (meta.lastMemberAddedAt || 0) < tempDecayMs) return;
      const targetGroupId = tabs.length === 1 ? mostSimilarGroup(tabs[0], groupVectors, groupId) : null;
      actions.push({
        severity: "S3",
        type: "ARCHIVE_TABS",
        windowId,
        groupId,
        tabIds: tabs.map((t) => t.tabId),
        targetGroupId: targetGroupId || null,
        impact: "Medium",
        reason: { brief: "temp group decay -> archive/merge", tags: tabs.flatMap((t) => Array.from(tagSet(t.tagsMerged || t.tagsFast || []))) },
      });
    });
  }

  // Discard / Close
  for (const tab of tabStates) {
    const tags = tagSet(tab.tagsMerged || tab.tagsFast || []);
    const idleMs = now - Math.max(tab.lastActivatedAt, tab.lastInteractionAt);
    const domain = tab.domain || "";
    if (domainMatchesList(domain, allowlist)) continue;
    if (hasHardProtect(tags, globalAudible) || hasSoftProtect(tags, now, tab.shieldUntil)) continue;

    const overrides = applyOverrides(tags, prefs.overrides, modeDefaults);
    const killCandidate = isKillCandidate(tags) || domainMatchesList(domain, blocklist);
    const signalStale = tab.lastSignalAt && now - tab.lastSignalAt > 30 * 60 * 1000;
    const discardThreshold = overrides.discardAfterMinutes * 60000 * (signalStale ? 2 : 1);
    const closeAfter = overrides.closeAfterDiscardMinutes * 60000 * (signalStale ? 2 : 1);

    if (!tab.isDiscarded && overrides.discardAfterMinutes > 0 && killCandidate) {
      if (idleMs >= discardThreshold) {
        actions.push({
          severity: "S3",
          type: "DISCARD_TAB",
          windowId,
          tabId: tab.tabId,
          impact: "Medium",
          reason: { brief: "idle low-value -> discard", tags: Array.from(tags) },
        });
      }
    }

    if (tab.isDiscarded && mode !== "peace" && overrides.closeAfterDiscardMinutes > 0) {
      const sinceDiscard = now - (tab.lastDiscardAt || 0);
      if (sinceDiscard >= closeAfter && sinceDiscard <= CONSTANTS.closeUpperBoundMs) {
        actions.push({
          severity: "S4",
          type: "CLOSE_TAB",
          windowId,
          tabId: tab.tabId,
          impact: "High",
          reason: { brief: "discarded and idle -> close", tags: Array.from(tags) },
        });
      }
    }
  }

  return actions;
}
