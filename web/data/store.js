export const state = {
  owner: null,
  fields: [],
  activeZoneId: localStorage.getItem('ks_active_zone') || null,
  activeTab: 'today',
  summary: null,
  plan: null,
  nutrition: null,
  history: null,
  compare: null,
  readingsHistory: [],
  unsyncedCount: 0,
  lastServerSyncAt: null,
  online: navigator.onLine,
  abortController: null,
  banner: null,
  isOfflineSnapshot: false,
};

export function setActiveZone(zoneId) {
  if (state.abortController) {
    state.abortController.abort();
    state.abortController = null;
  }
  state.activeZoneId = zoneId;
  if (zoneId) localStorage.setItem('ks_active_zone', zoneId);
  else localStorage.removeItem('ks_active_zone');
  state.summary = null;
  state.plan = null;
  state.nutrition = null;
  state.history = null;
  state.compare = null;
  state.readingsHistory = [];
  state.isOfflineSnapshot = false;
}

export function setBanner(type, text) {
  state.banner = text ? { type, text } : null;
}

export function clearBanner() {
  state.banner = null;
}
