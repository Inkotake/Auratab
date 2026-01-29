function tagVector(tab) {
  const tags = tab.tagsMerged || tab.tagsFast || [];
  const vec = new Map();
  tags.forEach((t) => {
    const w = typeof t.conf === "number" ? t.conf : 0.5;
    vec.set(t.name, Math.max(vec.get(t.name) || 0, w));
  });
  return vec;
}

function cosineSim(a, b) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const keys = new Set([...a.keys(), ...b.keys()]);
  keys.forEach((k) => {
    const av = a.get(k) || 0;
    const bv = b.get(k) || 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  });
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function centroid(vectors) {
  const out = new Map();
  if (!vectors.length) return out;
  vectors.forEach((vec) => {
    for (const [k, v] of vec.entries()) {
      out.set(k, (out.get(k) || 0) + v);
    }
  });
  for (const [k, v] of out.entries()) {
    out.set(k, v / vectors.length);
  }
  return out;
}

export function findOutlier(tabs) {
  if (!tabs || tabs.length < 3) return null;
  const vectors = tabs.map((t) => tagVector(t));
  const center = centroid(vectors);
  let best = null;
  tabs.forEach((t, idx) => {
    const sim = cosineSim(vectors[idx], center);
    const distance = 1 - sim;
    if (!best || distance > best.distance) best = { tab: t, distance };
  });
  if (!best) return null;
  if (best.distance < 0.55) return null;
  return best;
}

export function mostSimilarGroup(tab, groupVectors, excludeGroupId = null) {
  const vec = tagVector(tab);
  let best = null;
  for (const g of groupVectors) {
    if (excludeGroupId && g.groupId === excludeGroupId) continue;
    const sim = cosineSim(vec, g.vector);
    if (!best || sim > best.sim) best = { groupId: g.groupId, sim };
  }
  if (!best || best.sim < 0.55) return null;
  return best.groupId;
}

export function buildGroupVectors(groups) {
  return groups.map((g) => {
    const vectors = g.tabs.map((t) => tagVector(t));
    return { groupId: g.groupId, vector: centroid(vectors) };
  });
}
