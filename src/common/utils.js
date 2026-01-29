export function normalizeDomain(domain) {
  return (domain || "").toLowerCase().replace(/^www\./, "");
}

export function domainMatchesList(domain, list) {
  const d = normalizeDomain(domain);
  for (const item of list) {
    const v = normalizeDomain(item);
    if (!v) continue;
    if (d === v) return true;
    if (d.endsWith(`.${v}`)) return true;
  }
  return false;
}

export function hashString(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

export function isNearDuplicateTitle(a, b) {
  const ta = (a || "").toLowerCase().slice(0, 120);
  const tb = (b || "").toLowerCase().slice(0, 120);
  if (!ta || !tb) return false;
  const dist = levenshtein(ta, tb);
  const maxLen = Math.max(ta.length, tb.length);
  return maxLen > 0 && dist / maxLen < 0.15;
}

export function validateLlmResult(result) {
  if (!result || typeof result !== "object") return null;
  const out = { ...result };
  if (typeof out.confidence !== "number") out.confidence = 0;
  if (!Array.isArray(out.tags_add)) out.tags_add = [];
  if (!Array.isArray(out.tags_remove)) out.tags_remove = [];
  out.tags_add = out.tags_add
    .filter((t) => t && typeof t.name === "string")
    .map((t) => ({ name: t.name, conf: typeof t.conf === "number" ? t.conf : 0.5 }));
  out.tags_remove = out.tags_remove
    .filter((t) => t && typeof t.name === "string")
    .map((t) => ({ name: t.name, conf: typeof t.conf === "number" ? t.conf : 0.5 }));
  return out;
}
