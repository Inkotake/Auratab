import { addRunLog } from "../storage/runlog.js";
import { applyNegativeSignal, recordUndoStats } from "../policy/learning.js";
import { setPrefs } from "../storage/prefs.js";
import { upsertGroupMeta } from "../storage/groups.js";
import { state } from "../background/state.js";

function makeId() {
  return (self.crypto && self.crypto.randomUUID) ? self.crypto.randomUUID() : `run-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export async function undoRunLog(entry) {
  if (!entry || entry.actionType !== "CLOSE_TAB" || !entry.undoData) return false;
  const data = entry.undoData;
  const created = await chrome.tabs.create({ url: data.url, active: false, windowId: data.windowId });
  await chrome.tabs.move(created.id, { index: data.index });
  if (data.groupId && data.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) {
    try {
      await chrome.tabs.group({ tabIds: [created.id], groupId: data.groupId });
      if (data.group) {
        await chrome.tabGroups.update(data.groupId, {
          title: data.group.title,
          color: data.group.color,
          collapsed: data.group.collapsed,
        });
      }
    } catch (err) {
      const newGroupId = await chrome.tabs.group({ tabIds: [created.id] });
      if (data.group) {
        await chrome.tabGroups.update(newGroupId, {
          title: data.group.title,
          color: data.group.color,
          collapsed: data.group.collapsed,
        });
      }
    }
  }

  if (data.groupId) {
    const meta = state.groups.get(data.groupId);
    if (meta) {
      meta.frozenUntil = Date.now() + 10 * 60 * 1000;
      await upsertGroupMeta(meta);
    }
  }

  await addRunLog({
    runId: makeId(),
    batchId: entry.batchId,
    timestamp: Date.now(),
    windowId: data.windowId,
    severity: "S0",
    impact: "Low",
    actionType: "UNDO_CLOSE",
    affected: { tabId: created.id, groupId: data.groupId },
    why: { brief: "undo close" },
    undoData: null,
  });

  const tags = entry.why?.tags || [];
  if (tags.length) {
    const stored = await chrome.storage.local.get(["prefs"]);
    const prefs = stored.prefs || {};
    const next = recordUndoStats(applyNegativeSignal(prefs, tags));
    await chrome.storage.local.set({ prefs: next });
    await setPrefs(next);
  }
  return true;
}
