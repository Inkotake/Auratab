import { CONSTANTS } from "../common/constants.js";

function expDecay(minutes, halfLifeMinutes) {
  const tau = halfLifeMinutes / Math.log(2);
  return Math.exp(-minutes / tau);
}

export function computeTabScore(tabState, now, tagWeights = {}) {
  const idleMinutes = Math.max(0, (now - Math.max(tabState.lastActivatedAt, tabState.lastInteractionAt)) / 60000);
  const recency = expDecay(idleMinutes, CONSTANTS.recencyHalfLifeMinutes);
  const heat = Math.max(0, Math.min(1, 0.6 * tabState.activateEMA + 0.4 * tabState.interactEMA));
  const dwell = Math.max(0, Math.min(1, tabState.activeDwellMs / (10 * 60 * 1000)));
  const ret = 0.10 * Math.max(0, Math.min(1, tabState.returnCount / 3));

  let tagBonus = 0;
  const allTags = (tabState.tagsFast || []).concat(tabState.tagsSlow || []);
  const names = new Set(allTags.map((t) => t.name));
  allTags.forEach((t) => {
    const w = tagWeights[t.name];
    if (typeof w === "number") tagBonus += w * (t.conf || 0.5);
  });
  if (names.has("value.high")) tagBonus += 0.2;
  if (names.has("value.mid")) tagBonus += 0.1;
  if (names.has("value.low")) tagBonus -= 0.1;
  if (names.has("state.audible")) tagBonus += 0.3;
  if (names.has("state.ai_active")) tagBonus += 0.2;

  const noisePenalty = names.has("noise.short_dwell") ? 0.1 : 0;

  return 0.28 * heat + 0.22 * recency + 0.20 * dwell + ret + tagBonus - noisePenalty;
}

export function computeGroupScore(tabStates, now, tagWeights = {}) {
  const scores = tabStates.map((t) => computeTabScore(t, now, tagWeights)).sort((a, b) => b - a);
  const k = Math.min(3, scores.length);
  const topK = k === 0 ? 0 : scores.slice(0, k).reduce((a, b) => a + b, 0) / k;
  return 0.35 * topK;
}
