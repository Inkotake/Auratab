import { executeAction } from "./actions.js";
import { addRunLog } from "../storage/runlog.js";
import { state } from "../background/state.js";

function makeId() {
  return (self.crypto && self.crypto.randomUUID) ? self.crypto.randomUUID() : `run-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export async function applyPlan(actions, context) {
  const hasMoves = actions.some((a) => a.type === "MOVE_GROUP" || a.type === "MOVE_TAB");
  const batchId = makeId();
  if (hasMoves) {
    state.isApplyingMoves = true;
    state.suspendUntil = Date.now() + 800;
  }
  const results = [];
  for (const action of actions) {
    try {
      await executeAction({ ...action, batchId });
      results.push({ actionType: action.type, ok: true });
    } catch (err) {
      console.warn("Action failed", action, err);
      results.push({ actionType: action.type, ok: false, error: String(err?.message || err) });
    }
  }
  if (hasMoves) {
    state.isApplyingMoves = false;
  }
  if (context) {
    await addRunLog({
      runId: batchId,
      batchId,
      timestamp: Date.now(),
      windowId: context.windowId,
      severity: "S0",
      impact: "Low",
      actionType: "BATCH",
      affected: { windowId: context.windowId, tabCount: context.tabCount, groupCount: context.groupCount },
      why: { brief: context.brief || "batch run", summary: context.summary, results },
      undoData: null,
    });
  }
  return { hasMoves, batchId };
}
