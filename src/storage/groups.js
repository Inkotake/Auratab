import { getByKey, putValue, deleteByKey, getAllByIndex } from "./db.js";

export async function upsertGroupMeta(meta) {
  return putValue("groupMeta", meta);
}

export async function getGroupMeta(groupId) {
  return getByKey("groupMeta", groupId);
}

export async function deleteGroupMeta(groupId) {
  return deleteByKey("groupMeta", groupId);
}

export async function getGroupMetaByWindow(windowId) {
  return getAllByIndex("groupMeta", "windowId", windowId);
}
