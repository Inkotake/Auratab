import { TAGS } from "../common/constants.js";
import { normalizeDomain, isNearDuplicateTitle } from "../common/utils.js";

function makeTag(name, conf = 0.9, source = "fast") {
  return { name, conf, source };
}

function hasDomain(domain, parts) {
  return parts.some((p) => domain.includes(p));
}

export function buildFastTags(tabState) {
  const tags = [];
  const url = tabState.url || "";
  const domain = normalizeDomain(tabState.domain || "");
  const signals = tabState.signals || {};

  if (signals.inputFocus) tags.push(makeTag(TAGS.inputFocus));
  if (signals.formDirty) tags.push(makeTag(TAGS.formDirty));
  if (signals.editing) tags.push(makeTag(TAGS.editing));
  if (signals.aiActive) tags.push(makeTag(TAGS.aiActive));
  if (signals.videoPlaying) tags.push(makeTag("state.playing_video"));

  if (tabState.audible) tags.push(makeTag(TAGS.audible));
  if (tabState.pinned) tags.push(makeTag(TAGS.pinned));
  if (tabState.isDiscarded) tags.push(makeTag(TAGS.discarded));
  if (tabState.shieldUntil && Date.now() < tabState.shieldUntil) {
    tags.push(makeTag(TAGS.reactivationShield, 0.9));
  }

  if (url.includes("/search") || url.includes("q=")) {
    tags.push(makeTag("content.search_results", 0.7));
  }
  if (hasDomain(domain, ["youtube.com", "vimeo.com", "bilibili.com"]) || signals.videoFound) {
    tags.push(makeTag("content.video", 0.8));
  }
  if (hasDomain(domain, ["twitter.com", "x.com", "facebook.com", "instagram.com", "tiktok.com", "reddit.com"])) {
    tags.push(makeTag("content.social", 0.8));
  }
  if (hasDomain(domain, ["docs", "notion", "confluence", "wiki", "readthedocs"])) {
    tags.push(makeTag("content.doc", 0.7));
  }
  if (hasDomain(domain, ["chat.openai.com", "claude.ai", "gemini.google.com", "copilot.microsoft.com"])) {
    tags.push(makeTag("content.ai_chat", 0.8));
  }

  if (tags.some((t) => t.name === "content.doc")) tags.push(makeTag("intent.work", 0.6));
  if (tags.some((t) => t.name === "content.ai_chat")) tags.push(makeTag("intent.research", 0.6));
  if (tags.some((t) => t.name === "content.social" || t.name === "content.video")) {
    tags.push(makeTag("intent.entertain", 0.6));
  }

  if (tags.some((t) => t.name === "content.social")) tags.push(makeTag("value.low", 0.6));
  if (tags.some((t) => t.name === "content.doc")) tags.push(makeTag("value.high", 0.6));

  if ((tabState.activeDwellMs || 0) < 20000 && (tabState.returnCount || 0) <= 1) {
    tags.push(makeTag("noise.short_dwell", 0.5));
  }

  return tags;
}

export function mergeTags(fastTags, slowTags) {
  const merged = new Map();
  const add = (tag) => {
    const existing = merged.get(tag.name);
    if (!existing || existing.conf < tag.conf) merged.set(tag.name, tag);
  };
  (fastTags || []).forEach(add);
  (slowTags || []).forEach(add);
  return Array.from(merged.values());
}

export function tagSet(tags) {
  return new Set((tags || []).map((t) => t.name));
}

export function detectDuplicates(tabStates) {
  const byUrl = new Map();
  const byDomain = new Map();
  const dupTags = new Map();
  tabStates.forEach((t) => {
    const key = t.url || "";
    if (!key) return;
    if (!byUrl.has(key)) byUrl.set(key, []);
    byUrl.get(key).push(t);
    const domain = normalizeDomain(t.domain || "");
    if (!domain) return;
    if (!byDomain.has(domain)) byDomain.set(domain, []);
    byDomain.get(domain).push(t);
  });
  byUrl.forEach((tabs) => {
    if (tabs.length <= 1) return;
    tabs.forEach((t) => {
      dupTags.set(t.tabId, [makeTag("noise.duplicate_url", 0.7)]);
    });
  });

  byDomain.forEach((tabs) => {
    const n = Math.min(tabs.length, 200);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = tabs[i];
        const b = tabs[j];
        if (isNearDuplicateTitle(a.title, b.title)) {
          dupTags.set(a.tabId, [makeTag("noise.near_duplicate", 0.6)]);
          dupTags.set(b.tabId, [makeTag("noise.near_duplicate", 0.6)]);
        }
      }
    }
  });

  return dupTags;
}
