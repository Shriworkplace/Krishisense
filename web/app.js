import { apiRequest, ApiError } from './data/api.js';
import { escapeHtml, fmtDateTime } from './data/format.js';
import { clearUserData, listPendingMutations, loadSnapshot, saveSnapshot } from './data/idb.js';
import { clearBanner, setActiveZone, setBanner, state } from './data/store.js';
import { flushPendingQueue, hasUnsyncedIrrigationForZone } from './data/sync.js';
import { getLang, setLang, t } from './locales/index.js';
import { renderAuthScreen } from './screens/auth.js';
import { renderCropScreen } from './screens/crop.js';
import { openFieldsModal } from './screens/fields-modal.js';
import { renderHardwareConnectScreen } from './screens/hardware-connect.js';
import {
  openAddFieldForm,
  openApplicationForm,
  openCannotIrrigateForm,
  openFarmSettingsForm,
  openManualObservationForm,
  openPairDeviceForm,
  openPumpConfigForm,
  openRecordIrrigationForm,
  openRecordRainForm,
  openRecordStageForm,
  openSoilTestForm,
  openStartSeasonForm,
  openStartingBalanceForm,
} from './screens/forms.js';
import { renderRecordsScreen } from './screens/records.js';
import { renderSensorsScreen } from './screens/sensors.js';
import { renderTodayScreen } from './screens/today.js';
import { renderWaterScreen } from './screens/water.js';

const OWNER_CACHE_SCOPE = 'private_owner';
const headerEl = document.getElementById('app-header');
const themeToggleBtn = document.getElementById('btn-theme-toggle');

function applyTheme(theme) {
  const mode = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = mode;
  localStorage.setItem('ks_theme', mode);
  if (themeToggleBtn) {
    themeToggleBtn.textContent = mode === 'dark' ? 'Light theme' : 'Dark theme';
  }
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', mode === 'dark' ? '#1B2A23' : '#1B4332');
  }
}

applyTheme(localStorage.getItem('ks_theme') || 'light');
if (themeToggleBtn) {
  themeToggleBtn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    if (state.summary && (state.activeTab === 'today' || state.activeTab === 'sensors')) {
      renderActiveTab();
    }
  });
}
const sideNavEl = document.getElementById('side-nav');
const bottomNavEl = document.getElementById('bottom-nav');
const viewRoot = document.getElementById('view-root');
const bannerRegion = document.getElementById('banner-region');
const farmLabelEl = document.getElementById('header-farm-label');
const fieldsBtnEl = document.getElementById('btn-open-fields');
const fieldSelectTextEl = document.getElementById('field-select-text');
const langSelectEl = document.getElementById('lang-select');
const connectionStatusEl = document.getElementById('connection-status');
const lastUpdatedEl = document.getElementById('last-updated-text');
const syncNowBtn = document.getElementById('btn-sync-now');

const modalRoot = document.getElementById('modal-root');
const modalTitle = document.getElementById('modal-title');
const modalBody = document.getElementById('modal-body');

const modal = {
  body: modalBody,
  open(title, html) {
    modalTitle.textContent = title;
    modalBody.innerHTML = html;
    modalRoot.hidden = false;
  },
  close() {
    modalRoot.hidden = true;
    modalBody.innerHTML = '';
  },
};

function maybeShowWateringPopup(summary) {
  if (!summary || summary.decision_code !== 'water_needed_today') return;
  if (!modalRoot.hidden) return;
  const popupKey = `ks_water_popup_${summary.zone_id}_${summary.local_date}`;
  if (sessionStorage.getItem(popupKey) === '1') return;
  sessionStorage.setItem(popupKey, '1');
  const ws = summary.water_summary || {};
  const qtyHtml = ws.litres_required != null
    ? `<p class="body-text"><strong>Required water:</strong> ${escapeHtml(Math.round(ws.litres_required).toLocaleString())} litres${ws.pump_hours != null ? ` (about ${escapeHtml(Number(ws.pump_hours).toFixed(2))} hours)` : ''}.</p>`
    : '';
  modal.open(
    'Water needed today',
    `
      <div class="alert-item alert-item--info">
        <div class="heading-lg">${escapeHtml(summary.field_name)} needs irrigation today</div>
        <p class="body-text">Your root-zone balance reached the watering trigger and no rain deferral applies.</p>
        ${qtyHtml}
      </div>
      <div class="action-row">
        <button type="button" class="btn btn-water" id="wp-record-now">Record irrigation</button>
        <button type="button" class="btn btn-outline" id="wp-later">Remind me later</button>
      </div>
    `
  );
  modal.body.querySelector('#wp-record-now').addEventListener('click', () => {
    modal.close();
    buildActions().recordIrrigation();
  });
  modal.body.querySelector('#wp-later').addEventListener('click', () => modal.close());
}

document.getElementById('modal-close').addEventListener('click', () => modal.close());
modalRoot.addEventListener('click', (e) => {
  if (e.target === modalRoot) modal.close();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !modalRoot.hidden) modal.close();
});

function updateLocalizedChrome() {
  langSelectEl.value = getLang();
  document.getElementById('btn-refresh').textContent = t('common.refresh');
  document.getElementById('btn-sign-out').textContent = t('common.signOut');
  syncNowBtn.textContent = t('common.syncNow');
  // Option C Section 4: Hide field selection button when there is only one plot
  fieldsBtnEl.hidden = state.fields.length <= 1;
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    const key = btn.getAttribute('data-tab');
    btn.textContent = t(`nav.${key}`);
    const isActive = key === state.activeTab;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-current', isActive ? 'page' : 'false');
  });
}

function updateStatusStrip() {
  const parts = [t('common.remoteMode'), state.online ? t('common.online') : t('common.offline')];
  const linkStatus = state.summary?.sync_status?.farm_link_status;
  if (linkStatus) parts.push(t(`linkStatus.${linkStatus}`));
  if (state.unsyncedCount > 0) parts.push(t('common.unsyncedCount', { count: state.unsyncedCount }));
  connectionStatusEl.textContent = parts.join(' · ');
  syncNowBtn.hidden = !(state.unsyncedCount > 0 && state.online);
  const measured = state.summary?.sync_status?.last_measurement_at;
  const synced = state.summary?.sync_status?.last_controller_sync_at || state.lastServerSyncAt;
  const timeParts = [];
  if (measured) timeParts.push(t('common.lastMeasured', { time: fmtDateTime(measured) }));
  if (synced) timeParts.push(t('common.lastUpdated', { time: fmtDateTime(synced) }));
  lastUpdatedEl.textContent = timeParts.join(' · ');
}

function renderBanner() {
  bannerRegion.innerHTML = state.banner
    ? `<div class="banner banner--${escapeHtml(state.banner.type)}" role="status">${escapeHtml(state.banner.text)}</div>`
    : '';
}

function showChrome(visible) {
  headerEl.hidden = !visible;
  sideNavEl.hidden = !visible;
  bottomNavEl.hidden = !visible;
}

async function refreshPendingCount() {
  try {
    const pending = await listPendingMutations(OWNER_CACHE_SCOPE);
    state.unsyncedCount = pending.length;
  } catch {
    state.unsyncedCount = 0;
  }
  updateStatusStrip();
}

function buildActions() {
  return {
    addPlot: () =>
      openAddFieldForm({
        modal,
        onDone: async (newZoneId) => {
          setBanner('success', 'Plot added.');
          await loadFieldsAndSelect(newZoneId);
        },
      }),
    farmSettings: () =>
      openFarmSettingsForm({
        modal,
        owner: state.owner,
        onDone: async (msg, updatedOwner) => {
          if (updatedOwner) state.owner = updatedOwner;
          setBanner('success', msg);
          if (state.activeZoneId) await loadZoneData(state.activeZoneId);
          else renderBanner();
        },
      }),
    recordIrrigation: () =>
      openRecordIrrigationForm({
        modal,
        userId: OWNER_CACHE_SCOPE,
        summary: state.summary,
        onDone: async (msg) => {
          setBanner('success', msg);
          await refreshPendingCount();
          await loadZoneData(state.activeZoneId);
        },
      }),
    recordRain: () =>
      openRecordRainForm({
        modal,
        userId: OWNER_CACHE_SCOPE,
        summary: state.summary,
        onDone: async (msg) => {
          setBanner('success', msg);
          await refreshPendingCount();
          await loadZoneData(state.activeZoneId);
        },
      }),
    recordStage: () =>
      openRecordStageForm({
        modal,
        userId: OWNER_CACHE_SCOPE,
        summary: state.summary,
        onDone: async (msg) => {
          setBanner('success', msg);
          await refreshPendingCount();
          await loadZoneData(state.activeZoneId);
        },
      }),
    recordObservation: () =>
      openManualObservationForm({
        modal,
        userId: OWNER_CACHE_SCOPE,
        summary: state.summary,
        onDone: async (msg) => {
          setBanner('success', msg);
          await refreshPendingCount();
          await loadZoneData(state.activeZoneId);
        },
      }),
    recordSoilTest: () =>
      openSoilTestForm({
        modal,
        userId: OWNER_CACHE_SCOPE,
        summary: state.summary,
        onDone: async (msg) => {
          setBanner('success', msg);
          await refreshPendingCount();
          await loadZoneData(state.activeZoneId);
        },
      }),
    recordApplication: () =>
      openApplicationForm({
        modal,
        userId: OWNER_CACHE_SCOPE,
        summary: state.summary,
        onDone: async (msg) => {
          setBanner('success', msg);
          await refreshPendingCount();
          await loadZoneData(state.activeZoneId);
        },
      }),
    configurePump: () =>
      openPumpConfigForm({
        modal,
        summary: state.summary,
        onDone: async (msg) => {
          setBanner('success', msg);
          await loadZoneData(state.activeZoneId);
        },
      }),
    setStartingBalance: () =>
      openStartingBalanceForm({
        modal,
        summary: state.summary,
        onDone: async (msg) => {
          setBanner('success', msg);
          await loadZoneData(state.activeZoneId);
        },
      }),
    pairDevice: () =>
      openPairDeviceForm({
        modal,
        summary: state.summary,
        onDone: async (msg) => {
          setBanner('success', msg);
          await loadZoneData(state.activeZoneId);
        },
      }),
    startSeason: () =>
      openStartSeasonForm({
        modal,
        zoneId: state.activeZoneId,
        fieldName: state.summary?.field_name || '',
        onDone: async (msg) => {
          setBanner('success', msg);
          await loadFieldsAndSelect(state.activeZoneId);
        },
      }),
    useMyLocation: () => {
      if (!('geolocation' in navigator)) {
        setBanner('error', 'Location access is not supported on this browser. Enter coordinates in Farm settings.');
        renderBanner();
        return;
      }
      setBanner('warn', 'Detecting your location for real-time weather...');
      renderBanner();
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          try {
            const lat = Number(pos.coords.latitude.toFixed(4));
            const lon = Number(pos.coords.longitude.toFixed(4));
            const updated = await apiRequest('/owner/settings', {
              method: 'PATCH',
              body: { latitude: lat, longitude: lon },
            });
            state.owner = updated.owner;
            await apiRequest(`/zones/${state.activeZoneId}/forecast/refresh`, { method: 'POST' });
            setBanner('success', `Real-time weather loaded for ${lat}, ${lon}.`);
            await loadZoneData(state.activeZoneId);
          } catch (err) {
            setBanner('error', err.message || 'Could not load weather for your location.');
            renderBanner();
          }
        },
        () => {
          setBanner('error', 'Location permission denied. Enter latitude and longitude in Farm settings.');
          renderBanner();
        },
        { enableHighAccuracy: false, timeout: 10000 }
      );
    },
    refreshWeather: async () => {
      try {
        await apiRequest(`/zones/${state.activeZoneId}/forecast/refresh`, { method: 'POST' });
        setBanner('success', 'Weather forecast updated.');
        await loadZoneData(state.activeZoneId);
      } catch (err) {
        setBanner('error', err.message);
        renderBanner();
      }
    },
    cannotIrrigate: (alertId) =>
      openCannotIrrigateForm({
        modal,
        alertId,
        onDone: async (msg) => {
          setBanner('success', msg);
          await loadZoneData(state.activeZoneId);
        },
      }),
    showWhyDialog: (title, html) => modal.open(title, html),
  };
}

function renderActiveTab() {
  updateLocalizedChrome();
  updateStatusStrip();
  renderBanner();
  const actions = buildActions();
  const onNotify = (type, msg) => {
    setBanner(type, msg);
    renderBanner();
  };
  const onAlertUpdated = async (msg) => {
    setBanner('success', msg);
    await loadZoneData(state.activeZoneId);
  };

  if (state.activeTab === 'today') {
    renderTodayScreen(viewRoot, { summary: state.summary, readingsHistory: state.readingsHistory, isOfflineSnapshot: state.isOfflineSnapshot, actions, onAlertUpdated, onNotify });
  } else if (state.activeTab === 'water') {
    renderWaterScreen(viewRoot, { summary: state.summary, plan: state.plan, history: state.history, compare: state.compare, actions });
  } else if (state.activeTab === 'crop') {
    renderCropScreen(viewRoot, { summary: state.summary, nutrition: state.nutrition, actions });
  } else if (state.activeTab === 'sensors') {
    renderSensorsScreen(viewRoot, { summary: state.summary, readingsHistory: state.readingsHistory, actions });
  } else if (state.activeTab === 'records') {
    renderRecordsScreen(viewRoot, {
      summary: state.summary,
      history: state.history,
      actions,
      onRefresh: async (msg) => {
        setBanner('success', msg);
        await loadZoneData(state.activeZoneId);
      },
      onNotify,
    });
  }
}

async function loadZoneData(zoneId) {
  if (!zoneId) return;
  if (state.abortController) state.abortController.abort();
  const controller = new AbortController();
  state.abortController = controller;
  const reqZoneId = zoneId;

  const selected = state.fields.find((f) => f.zone_id === reqZoneId);
  fieldSelectTextEl.textContent = selected ? selected.name : t('common.myFields');
  farmLabelEl.textContent = state.owner?.farm_name || selected?.name || '';

  try {
    const [summary, plan, nutrition, history, compare, readingsResp] = await Promise.all([
      apiRequest(`/zones/${reqZoneId}/today`, { signal: controller.signal }),
      apiRequest(`/zones/${reqZoneId}/plan`, { signal: controller.signal }),
      apiRequest(`/zones/${reqZoneId}/nutrition`, { signal: controller.signal }),
      apiRequest(`/zones/${reqZoneId}/history`, { signal: controller.signal }),
      apiRequest(`/zones/${reqZoneId}/compare`, { signal: controller.signal }),
      apiRequest(`/zones/${reqZoneId}/readings?limit=72`, { signal: controller.signal }).catch(() => ({ readings: [] })),
    ]);
    if (state.activeZoneId !== reqZoneId) return;

    const unsyncedIrr = await hasUnsyncedIrrigationForZone(OWNER_CACHE_SCOPE, reqZoneId);
    if (unsyncedIrr) {
      summary.decision_code = 'irrigation_recorded';
      summary.reason_codes = ['unsynced_irrigation_pending'];
    }
    state.summary = summary;
    state.plan = plan;
    state.nutrition = nutrition;
    state.history = history;
    state.compare = compare;
    state.readingsHistory = readingsResp?.readings || [];
    state.isOfflineSnapshot = false;
    state.lastServerSyncAt = summary.generated_at;
    await saveSnapshot(OWNER_CACHE_SCOPE, `zone:${reqZoneId}`, { summary, plan, nutrition, history, compare, readingsHistory: state.readingsHistory }).catch(() => {});
    renderActiveTab();
    maybeShowWateringPopup(summary);
  } catch (err) {
    if (err.name === 'AbortError') return;
    const cached = await loadSnapshot(OWNER_CACHE_SCOPE, `zone:${reqZoneId}`).catch(() => null);
    if (cached && cached.data && state.activeZoneId === reqZoneId) {
      state.summary = cached.data.summary;
      state.plan = cached.data.plan;
      state.nutrition = cached.data.nutrition;
      state.history = cached.data.history;
      state.compare = cached.data.compare;
      state.readingsHistory = cached.data.readingsHistory || [];
      state.isOfflineSnapshot = true;
      state.lastServerSyncAt = cached.saved_at;
      renderActiveTab();
    } else {
      setBanner('error', err.message || 'Could not load plot data.');
      renderBanner();
    }
  }
}

function renderFirstPlotEmptyState() {
  showChrome(true);
  sideNavEl.hidden = true;
  bottomNavEl.hidden = true;
  fieldsBtnEl.hidden = true;
  farmLabelEl.textContent = state.owner?.farm_name || state.owner?.owner_name || '';
  viewRoot.innerHTML = `
    <div class="card">
      <div class="kicker">Setup</div>
      <h1 class="heading-xl">Create your first field or plot</h1>
      <p class="body-muted">No sample readings or demo plots are preloaded. Add your real field measurements to begin.</p>
      <div class="action-row">
        <button type="button" class="btn btn-primary" id="first-add-plot">${escapeHtml(t('common.addField'))}</button>
        <button type="button" class="btn btn-outline" id="first-farm-settings">${escapeHtml(t('actions.farmSettings'))}</button>
      </div>
    </div>
  `;
  viewRoot.querySelector('#first-add-plot').addEventListener('click', () =>
    openAddFieldForm({
      modal,
      onDone: async (newZoneId) => {
        setBanner('success', 'Plot created.');
        await loadFieldsAndSelect(newZoneId);
      },
    })
  );
  viewRoot.querySelector('#first-farm-settings').addEventListener('click', () =>
    openFarmSettingsForm({
      modal,
      owner: state.owner,
      onDone: async (msg, updatedOwner) => {
        if (updatedOwner) state.owner = updatedOwner;
        setBanner('success', msg);
        renderFirstPlotEmptyState();
        renderBanner();
      },
    })
  );
}

async function loadFieldsAndSelect(preferredZoneId = null) {
  const fieldsResp = await apiRequest('/fields');
  state.fields = fieldsResp.fields || [];
  updateLocalizedChrome();
  if (!state.fields.length) {
    renderFirstPlotEmptyState();
    return;
  }
  showChrome(true);
  sideNavEl.hidden = false;
  bottomNavEl.hidden = false;
  const target =
    preferredZoneId && state.fields.some((f) => f.zone_id === preferredZoneId)
      ? preferredZoneId
      : state.activeZoneId && state.fields.some((f) => f.zone_id === state.activeZoneId)
      ? state.activeZoneId
      : state.fields[0].zone_id;
  setActiveZone(target);
  await loadZoneData(target);
}

async function bootstrapSession() {
  clearBanner();
  try {
    const authStatus = await apiRequest('/auth/status');
    const signOutBtn = document.getElementById('btn-sign-out');
    if (signOutBtn) {
      signOutBtn.hidden = Boolean(authStatus.demo_open_access);
    }
    try {
      const settingsResp = await apiRequest('/owner/settings');
      state.owner = settingsResp.owner;
      if (state.owner.language) setLang(state.owner.language);
      updateLocalizedChrome();
      await refreshPendingCount();

      // Hardware-first onboarding (recommended): prompt KrishiSense hardware connection
      // unless a unit has already synced or the owner chose "Continue in manual mode".
      const manualSkip = localStorage.getItem('ks_manual_skip') === '1';
      let hasLiveHardware = false;
      try {
        const devResp = await apiRequest('/devices');
        hasLiveHardware = (devResp.devices || []).some((d) => d.status === 'active' && d.last_seen_at);
      } catch {
        hasLiveHardware = false;
      }

      if (!hasLiveHardware && !manualSkip) {
        const fieldsResp = await apiRequest('/fields');
        state.fields = fieldsResp.fields || [];
        showChrome(true);
        sideNavEl.hidden = true;
        bottomNavEl.hidden = true;
        fieldsBtnEl.hidden = true;
        farmLabelEl.textContent = state.owner?.farm_name || state.owner?.owner_name || '';
        renderHardwareConnectScreen(viewRoot, {
          fields: state.fields,
          onPlotCreated: async (zoneId) => {
            setActiveZone(zoneId);
            const updated = await apiRequest('/fields');
            state.fields = updated.fields || [];
          },
          onConnected: async () => {
            localStorage.removeItem('ks_manual_skip');
            setBanner('success', t('hardwareSetup.connected'));
            await loadFieldsAndSelect();
          },
          onSkipManual: async () => {
            localStorage.setItem('ks_manual_skip', '1');
            await loadFieldsAndSelect();
          },
        });
        return;
      }

      await loadFieldsAndSelect();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        showChrome(false);
        renderAuthScreen(viewRoot, {
          ownerConfigured: authStatus.owner_configured,
          onAuthenticated: async () => await bootstrapSession(),
          onLangChange: () => updateLocalizedChrome(),
        });
        return;
      }
      throw err;
    }
  } catch {
    showChrome(false);
    renderAuthScreen(viewRoot, {
      ownerConfigured: true,
      onAuthenticated: async () => await bootstrapSession(),
      onLangChange: () => updateLocalizedChrome(),
    });
  }
}

async function runSync() {
  if (!state.owner || !navigator.onLine) return;
  const res = await flushPendingQueue(OWNER_CACHE_SCOPE);
  await refreshPendingCount();
  if (res.synced > 0) {
    setBanner('success', `Synced ${res.synced} pending entries to server.`);
    await loadZoneData(state.activeZoneId);
  } else if (res.errors.length > 0) {
    setBanner('error', res.errors[0].message);
    renderBanner();
  }
}

document.querySelectorAll('[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.activeTab = btn.getAttribute('data-tab');
    clearBanner();
    renderActiveTab();
  });
});

fieldsBtnEl.addEventListener('click', () => {
  openFieldsModal({
    modal,
    fields: state.fields,
    activeZoneId: state.activeZoneId,
    onSelectZone: async (zoneId) => {
      setActiveZone(zoneId);
      renderActiveTab();
      await loadZoneData(zoneId);
    },
    onAddField: () =>
      openAddFieldForm({
        modal,
        onDone: async (newZoneId) => {
          setBanner('success', 'Plot added.');
          await loadFieldsAndSelect(newZoneId);
        },
      }),
    onStartSeason: () =>
      openStartSeasonForm({
        modal,
        zoneId: state.activeZoneId,
        fieldName: state.summary?.field_name || '',
        onDone: async (msg) => {
          setBanner('success', msg);
          await loadFieldsAndSelect(state.activeZoneId);
        },
      }),
  });
});

langSelectEl.addEventListener('change', async (e) => {
  const newLang = e.target.value;
  setLang(newLang);
  updateLocalizedChrome();
  if (state.owner && navigator.onLine) {
    apiRequest('/owner/settings', { method: 'PATCH', body: { language: newLang } }).catch(() => {});
  }
  renderActiveTab();
});

document.getElementById('btn-refresh').addEventListener('click', async () => {
  clearBanner();
  if (state.activeZoneId) {
    await runSync();
    await loadZoneData(state.activeZoneId);
  } else {
    await bootstrapSession();
  }
});

syncNowBtn.addEventListener('click', () => runSync());

document.getElementById('btn-sign-out').addEventListener('click', async () => {
  await refreshPendingCount();
  if (state.unsyncedCount > 0) {
    const ok = window.confirm(t('auth.unsyncedSignOutWarning', { count: state.unsyncedCount }));
    if (!ok) return;
  }
  await clearUserData(OWNER_CACHE_SCOPE).catch(() => {});
  await apiRequest('/auth/logout', { method: 'POST' }).catch(() => {});
  localStorage.removeItem('ks_manual_skip');
  state.owner = null;
  state.fields = [];
  setActiveZone(null);
  await bootstrapSession();
});

window.addEventListener('online', async () => {
  state.online = true;
  updateStatusStrip();
  await runSync();
});
window.addEventListener('offline', () => {
  state.online = false;
  updateStatusStrip();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.owner && state.activeZoneId && navigator.onLine) {
    runSync();
    loadZoneData(state.activeZoneId);
  }
});
setInterval(() => {
  if (!document.hidden && state.owner && state.activeTab === 'today' && state.activeZoneId && navigator.onLine) {
    loadZoneData(state.activeZoneId);
  }
}, 60000);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

bootstrapSession();
