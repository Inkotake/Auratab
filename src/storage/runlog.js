import { putValue, getAll, getByKey } from "./db.js";

export async function addRunLog(entry) {
  return putValue("runLog", entry);
}

export async function listRunLogs(limit = 200) {
  const all = await getAll("runLog");
  all.sort((a, b) => b.timestamp - a.timestamp);
  return all.slice(0, limit);
}

export async function getRunLog(runId) {
  return getByKey("runLog", runId);
}

export async function addRunBatch(batch) {
  return putValue("runLog", batch);
}
