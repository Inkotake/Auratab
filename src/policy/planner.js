import { MODE_DEFAULTS } from "../common/constants.js";
import { buildSortPlan } from "./sort.js";
import { buildLifecyclePlan } from "./lifecycle.js";

export function buildPlan(windowId, tabStates, groupMetaMap, prefs, now, globalAudible, busy, lastSortAt) {
  const actions = [];
  const modeDefaults = MODE_DEFAULTS[prefs.mode] || MODE_DEFAULTS.normal;

  const canSort = now - (lastSortAt || 0) >= modeDefaults.sortThrottleMs;

  if (prefs.enabled && !busy) {
    if (canSort) actions.push(...buildSortPlan(windowId, tabStates, groupMetaMap, now, prefs.tagWeights || {}));
    actions.push(...buildLifecyclePlan(windowId, tabStates, groupMetaMap, prefs, now, globalAudible));
  } else if (prefs.enabled && busy) {
    if (canSort) actions.push(...buildSortPlan(windowId, tabStates, groupMetaMap, now, prefs.tagWeights || {}));
  }

  // Apply simple budgets
  const budget = { ...modeDefaults.budgets };
  return actions.filter((a) => {
    if (a.type === "MOVE_GROUP" || a.type === "MOVE_TAB") {
      if (budget.move <= 0) return false;
      budget.move--;
      return true;
    }
    if (a.type === "EVICT_OUTLIER") {
      if (budget.evict <= 0) return false;
      budget.evict--;
      return true;
    }
    if (a.type === "DISCARD_TAB") {
      if (budget.discard <= 0) return false;
      budget.discard--;
      return true;
    }
    if (a.type === "ARCHIVE_TABS") {
      if (budget.archive <= 0) return false;
      budget.archive--;
      return true;
    }
    if (a.type === "CLOSE_TAB") {
      if (budget.close <= 0) return false;
      budget.close--;
      return true;
    }
    if (a.type === "COLLAPSE_GROUP") {
      if (budget.collapse <= 0) return false;
      budget.collapse--;
      return true;
    }
    return true;
  });
}
