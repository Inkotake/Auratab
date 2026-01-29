export const state = {
  tabs: new Map(),
  groups: new Map(),
  activeTabByWindow: new Map(),
  globalAudible: new Set(),
  isApplyingMoves: false,
  suspendUntil: 0,
  lastSortAt: 0,
  lastSlowRun: 0,
  lastDwellTick: new Map(),
  manualReanalysisInFlight: new Set(),
  approvalQueue: new Map(),
  slowStrategyIndex: 0,
};

export function setTabState(tabId, tabState) {
  state.tabs.set(tabId, tabState);
}

export function deleteTabState(tabId) {
  state.tabs.delete(tabId);
}

export function setGroupMeta(groupId, meta) {
  state.groups.set(groupId, meta);
}

export function deleteGroupMeta(groupId) {
  state.groups.delete(groupId);
}

export function setActiveTab(windowId, tabId) {
  state.activeTabByWindow.set(windowId, tabId);
}

export function isAnyAudible() {
  return state.globalAudible.size > 0;
}
