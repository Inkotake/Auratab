export function applyNegativeSignal(prefs, tags) {
  const weights = { ...(prefs.tagWeights || {}) };
  tags.forEach((t) => {
    const cur = weights[t] || 0;
    weights[t] = cur - 0.05;
  });
  return { ...prefs, tagWeights: weights };
}

export function applyPositiveSignal(prefs, tags) {
  const weights = { ...(prefs.tagWeights || {}) };
  tags.forEach((t) => {
    const cur = weights[t] || 0;
    weights[t] = cur + 0.03;
  });
  return { ...prefs, tagWeights: weights };
}

function pruneOlderThan(entries, cutoffMs) {
  return entries.filter((t) => t >= cutoffMs);
}

export function recordActionStats(prefs) {
  const stats = prefs.learnStats || { actions: [], undos: [] };
  const now = Date.now();
  const cutoff = now - 7 * 24 * 60 * 60 * 1000;
  stats.actions = pruneOlderThan(stats.actions || [], cutoff);
  stats.undos = pruneOlderThan(stats.undos || [], cutoff);
  stats.actions.push(now);
  return { ...prefs, learnStats: stats };
}

export function recordUndoStats(prefs) {
  const stats = prefs.learnStats || { actions: [], undos: [] };
  const now = Date.now();
  const cutoff = now - 7 * 24 * 60 * 60 * 1000;
  stats.actions = pruneOlderThan(stats.actions || [], cutoff);
  stats.undos = pruneOlderThan(stats.undos || [], cutoff);
  stats.undos.push(now);
  const undoRate = stats.actions.length ? stats.undos.length / stats.actions.length : 0;
  if (undoRate > 0.2) {
    return { ...prefs, tagWeights: {}, learnStats: stats, modelVersion: (prefs.modelVersion || 0) + 1 };
  }
  return { ...prefs, learnStats: stats };
}
