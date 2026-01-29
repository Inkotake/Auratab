export const DB_NAME = "auratab";
export const DB_VERSION = 1;

export const DEFAULT_PREFS = {
  mode: "normal",
  enabled: true,
  manualOnly: false,
  llmLevel: "medium",
  overrides: {},
  allowlist: [],
  blocklist: [],
  tagWeights: {},
  modelVersion: 1,
  learnStats: { actions: [], undos: [] },
  llmBudget: { hourly: 8000, daily: 30000 },
  llmUsage: { hourStart: 0, dayStart: 0, usedHour: 0, usedDay: 0 },
  llmSettings: {
    provider: "none",
    apiKey: "",
    endpoint: "",
    frequency: 15,
    batchSize: 5,
    cacheTtlMinutes: 60,
    timeoutMs: 10000,
  },
};

export const MODES = ["peace", "conservative", "normal", "aggressive"];

export const MODE_DEFAULTS = {
  peace: {
    sortThrottleMs: 1800,
    foldAfterMinutes: 60,
    archiveAfterMinutes: 12 * 60,
    discardAfterMinutes: 0,
    closeAfterDiscardMinutes: 0,
    evictionIntervalMinutes: 10,
    tempGroupDecayMinutes: 30,
    budgets: { move: 1, discard: 0, close: 0, collapse: 1, evict: 0, archive: 0 },
  },
  conservative: {
    sortThrottleMs: 1500,
    foldAfterMinutes: 45,
    archiveAfterMinutes: 8 * 60,
    discardAfterMinutes: 60,
    closeAfterDiscardMinutes: 60,
    evictionIntervalMinutes: 8,
    tempGroupDecayMinutes: 30,
    budgets: { move: 1, discard: 2, close: 2, collapse: 1, evict: 1, archive: 1 },
  },
  normal: {
    sortThrottleMs: 1200,
    foldAfterMinutes: 30,
    archiveAfterMinutes: 6 * 60,
    discardAfterMinutes: 30,
    closeAfterDiscardMinutes: 60,
    evictionIntervalMinutes: 5,
    tempGroupDecayMinutes: 30,
    budgets: { move: 1, discard: 5, close: 5, collapse: 1, evict: 2, archive: 2 },
  },
  aggressive: {
    sortThrottleMs: 800,
    foldAfterMinutes: 15,
    archiveAfterMinutes: 2 * 60,
    discardAfterMinutes: 10,
    closeAfterDiscardMinutes: 60,
    evictionIntervalMinutes: 3,
    tempGroupDecayMinutes: 30,
    budgets: { move: 1, discard: 8, close: 8, collapse: 1, evict: 3, archive: 3 },
  },
};

export const CONSTANTS = {
  stabilityThreshold: 0.05,
  recencyHalfLifeMinutes: 45,
  emaAlpha: 0.15,
  inputFocusTtlMs: 90 * 1000,
  formDirtyTtlMs: 90 * 1000,
  reactivationGraceMs: 5 * 60 * 1000,
  shieldNoDiscardMs: 60 * 1000,
  closeUpperBoundMs: 36 * 60 * 60 * 1000,
  maxDispGate: 3,
  totalDispGate: 8,
};

export const TAGS = {
  audible: "state.audible",
  aiActive: "state.ai_active",
  inputFocus: "state.input_focus",
  formDirty: "state.form_dirty",
  editing: "state.editing",
  pinned: "state.pinned",
  discarded: "state.discarded",
  reactivationShield: "state.reactivation_shield",
};
