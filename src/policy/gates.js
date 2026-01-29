import { TAGS } from "../common/constants.js";

export function hasHardProtect(tagSet, globalAudible) {
  if (globalAudible) return true;
  return tagSet.has(TAGS.audible) || tagSet.has(TAGS.aiActive) || tagSet.has(TAGS.pinned) || tagSet.has("risk.sensitive");
}

export function hasSoftProtect(tagSet, now, shieldUntil) {
  const shielded = shieldUntil && now < shieldUntil;
  return tagSet.has(TAGS.inputFocus) || tagSet.has(TAGS.formDirty) || tagSet.has(TAGS.editing) || shielded;
}

export function isBusy(activationTimes, now) {
  const recent = activationTimes.filter((t) => now - t < 2000);
  return recent.length >= 3;
}
