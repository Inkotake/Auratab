import { getByKey, putValue, deleteByKey, getAllByIndex } from "./db.js";

export async function upsertTabState(state) {
  return putValue("tabStates", state);
}

export async function getTabState(tabId) {
  return getByKey("tabStates", tabId);
}

export async function deleteTabState(tabId) {
  return deleteByKey("tabStates", tabId);
}

export async function getTabStatesByWindow(windowId) {
  return getAllByIndex("tabStates", "windowId", windowId);
}
