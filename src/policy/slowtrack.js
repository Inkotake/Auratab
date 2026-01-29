export function selectSlowCandidates(tabStates, limit = 5) {
  const now = Date.now();
  return tabStates
    .filter((t) => !t.lastSlowAt || now - t.lastSlowAt > 30 * 60 * 1000)
    .slice(0, limit);
}

export function selectHotUnseen(tabStates, limit = 5) {
  const now = Date.now();
  return tabStates
    .filter((t) => !t.lastSlowAt || now - t.lastSlowAt > 60 * 60 * 1000)
    .sort((a, b) => {
      const aLast = Math.max(a.lastActivatedAt || 0, a.lastInteractionAt || 0);
      const bLast = Math.max(b.lastActivatedAt || 0, b.lastInteractionAt || 0);
      return bLast - aLast;
    })
    .slice(0, limit);
}

export function selectDrift(tabStates, limit = 5) {
  return tabStates
    .filter((t) => t.contentHash && t.lastSlowHash && t.contentHash !== t.lastSlowHash)
    .slice(0, limit);
}

export function applySlowResult(tabState, result) {
  if (!result || !Array.isArray(result.tags_add)) return tabState;
  const slowTags = result.tags_add.map((t) => ({ name: t.name, conf: t.conf, source: "slow" }));
  if (result.intent) slowTags.push({ name: `intent.${result.intent}`, conf: 0.7, source: "slow" });
  if (result.value_tier) slowTags.push({ name: `value.${result.value_tier}`, conf: 0.7, source: "slow" });
  tabState.tagsSlow = slowTags;
  if (Array.isArray(result.tags_remove) && result.tags_remove.length) {
    tabState.tagsSlow = tabState.tagsSlow.filter(
      (t) => !result.tags_remove.some((r) => r.name === t.name)
    );
  }
  tabState.lastSlowAt = Date.now();
  tabState.lastSlowHash = tabState.contentHash;
  return tabState;
}

export function buildSlowInput(tabState, prefs) {
  return {
    task: "tab_tagging",
    schema: {
      tags_add: [{ name: "string", conf: "0..1" }],
      tags_remove: [{ name: "string", conf: "0..1" }],
      intent: "work|research|learn|entertain|communicate|manage|purchase|debug|plan|other",
      value_tier: "high|mid|low",
      importance: "0..1",
      outlier_in_group: "0..1",
      dup_hint: "none|duplicate_url|near_duplicate",
      suggest_action: "keep|archive|discard|close|evict|split|merge",
      group_name: "string",
      merge_with_group: "string",
      confidence: "0..1",
      reason_brief: "string<=160",
    },
    example_output: {
      tags_add: [{ name: "content.doc", conf: 0.8 }],
      tags_remove: [],
      intent: "work",
      value_tier: "high",
      importance: 0.6,
      outlier_in_group: 0.2,
      dup_hint: "none",
      suggest_action: "keep",
      group_name: "学习资料",
      merge_with_group: "工作",
      confidence: 0.82,
      reason_brief: "work doc page with sustained interaction",
    },
    input: {
      meta: {
        url: tabState.url,
        domain: tabState.domain,
        title: tabState.title,
      },
      content_l1: tabState.signals?.snippet || "",
      behavior: {
        idle_minutes: Math.round((Date.now() - Math.max(tabState.lastActivatedAt, tabState.lastInteractionAt)) / 60000),
        dwell_minutes: Math.round(tabState.activeDwellMs / 60000),
        activate_ema: tabState.activateEMA,
        interact_ema: tabState.interactEMA,
        return_count: tabState.returnCount,
      },
      state: {
        audible: tabState.audible,
        editing: !!tabState.signals?.editing,
        input_focus: !!tabState.signals?.inputFocus,
        ai_active: !!tabState.signals?.aiActive,
        sensitive: false,
      },
    },
    prefs: { mode: prefs.mode },
  };
}

export function buildSlowInputCompact(tabState, prefs) {
  const snippet = (tabState.signals?.snippet || "").slice(0, 400);
  return {
    task: "tab_tagging_compact",
    schema: {
      tags_add: [{ name: "string", conf: "0..1" }],
      tags_remove: [{ name: "string", conf: "0..1" }],
      intent: "work|research|learn|entertain|communicate|manage|purchase|debug|plan|other",
      value_tier: "high|mid|low",
      suggest_action: "keep|archive|discard|close|evict|split|merge",
      confidence: "0..1",
      reason_brief: "string<=120",
    },
    input: {
      meta: {
        url: tabState.url,
        domain: tabState.domain,
        title: tabState.title,
      },
      content_l1: snippet,
      behavior: {
        idle_minutes: Math.round((Date.now() - Math.max(tabState.lastActivatedAt, tabState.lastInteractionAt)) / 60000),
        dwell_minutes: Math.round(tabState.activeDwellMs / 60000),
      },
      state: {
        audible: tabState.audible,
        editing: !!tabState.signals?.editing,
        input_focus: !!tabState.signals?.inputFocus,
      },
    },
    prefs: { mode: prefs.mode },
  };
}

export function buildGroupInput(groupId, tabs, prefs) {
  const now = Date.now();
  const top = tabs
    .slice()
    .sort((a, b) => {
      const aLast = Math.max(a.lastActivatedAt || 0, a.lastInteractionAt || 0);
      const bLast = Math.max(b.lastActivatedAt || 0, b.lastInteractionAt || 0);
      return bLast - aLast;
    })
    .slice(0, 5)
    .map((t) => ({
      title: t.title,
      domain: t.domain,
      url: t.url,
      idle_minutes: Math.round((now - Math.max(t.lastActivatedAt, t.lastInteractionAt)) / 60000),
    }));
  return {
    task: "group_summary",
    schema: {
      group_name: "string",
      group_summary: "string<=160",
      suggest_action: "keep|merge|split|evict",
      merge_with_group: "string",
      confidence: "0..1",
      reason_brief: "string<=120",
    },
    input: {
      group_id: groupId,
      sample_tabs: top,
    },
    prefs: { mode: prefs.mode },
  };
}
