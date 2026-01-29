import { getByKey, putValue } from "./db.js";

const PREF_ID = "prefs";

export async function getPrefs() {
  return getByKey("userPref", PREF_ID);
}

export async function setPrefs(prefs) {
  return putValue("userPref", { id: PREF_ID, ...prefs });
}
