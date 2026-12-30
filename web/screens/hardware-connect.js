import { apiRequest } from '../data/api.js';
import { escapeHtml } from '../data/format.js';
import { t } from '../locales/index.js';

export function renderHardwareConnectScreen(container, { fields, onConnected, onSkipManual, onPlotCreated }) {
  let pollTimer = null;
  let generatedCode = null;
  let errorMsg = '';
  let activeZoneId = fields.length ? fields[0].zone_id : null;

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(async () => {
      if (!navigator.onLine) return;
      try {
        const resp = await apiRequest('/devices');
        const live = (resp.devices || []).find((d) => d.status === 'active' && d.last_seen_at);
        if (live) {
          stopPolling();
          await onConnected(live);
        }
      } catch {
        // Keep polling gently during transient errors
      }
    }, 4000);
  }

  function draw() {
    const waiting = Boolean(generatedCode);
    const pillClass = waiting ? 'status-pill--warn' : 'status-pill--plum';
    const pillText = waiting ? t('hardwareSetup.waitingSync') : t('hardwareSetup.notPaired');

    container.innerHTML = `
      <div class="auth-shell" style="max-width:560px;">
        <section class="card">
          <div style="display:flex; align-items:center; gap:12px;">
            <img src="/assets/logo-icon.png" alt="KrishiSense logo" style="width:52px; height:52px; border-radius:12px; background:#FFFFFF; border:1px solid var(--border-subtle); padding:3px; object-fit:contain;">
            <div>
              <span class="kicker">${escapeHtml(t('hardwareSetup.kicker'))}</span>
              <div class="meta-text"><span class="status-pill ${pillClass}">${escapeHtml(pillText)}</span></div>
            </div>
          </div>
          <h1 class="heading-xl">${escapeHtml(t('hardwareSetup.title'))}</h1>
          <p class="body-muted">${escapeHtml(t('hardwareSetup.subtitle'))}</p>

          ${errorMsg ? `<div class="banner banner--error" role="alert">${escapeHtml(errorMsg)}</div>` : ''}

          ${!activeZoneId ? `
            <div class="card-subtle">
              <p class="body-text">${escapeHtml(t('hardwareSetup.needPlotFirst'))}</p>
              <form id="hw-plot-form" class="form-stack">
                <div class="field-group">
                  <label class="field-label" for="hw-pname">Plot or field name</label>
                  <input id="hw-pname" name="name" class="input" type="text" required>
                </div>
                <div class="form-grid">
                  <div class="field-group">
                    <label class="field-label" for="hw-parea">Measured area</label>
                    <input id="hw-parea" name="area_value" class="input tabular" type="number" step="0.01" min="0.01" inputmode="decimal" required>
                  </div>
                  <div class="field-group">
                    <label class="field-label" for="hw-punit">Unit</label>
                    <select id="hw-punit" name="area_unit" class="select">
                      <option value="acre">${escapeHtml(t('units.acre'))}</option>
                      <option value="hectare">${escapeHtml(t('units.hectare'))}</option>
                      <option value="guntha">${escapeHtml(t('units.guntha'))}</option>
                      <option value="sqm">${escapeHtml(t('units.sqm'))}</option>
                    </select>
                  </div>
                </div>
                <button type="submit" class="btn btn-primary">${escapeHtml(t('common.save'))}</button>
              </form>
            </div>
          ` : `
            ${generatedCode ? `
              <div class="card-subtle">
                <div class="kicker">One-time pairing code</div>
                <div class="heading-2xl tabular">${escapeHtml(generatedCode.claim_code)}</div>
                <p class="meta-text">Hardware ID: ${escapeHtml(generatedCode.device_uid)} · Expires ${escapeHtml(generatedCode.expires_at)}</p>
                <p class="body-muted">${escapeHtml(t('hardwareSetup.waitingHint'))}</p>
              </div>
              <div class="action-row">
                <button type="button" class="btn btn-outline" id="hw-check-now">Check connection now</button>
                <button type="button" class="btn btn-outline" id="hw-new-code">Generate new code</button>
              </div>
            ` : `
              <form id="hw-pair-form" class="form-stack">
                <div class="field-group">
                  <label class="field-label" for="hw-uid">${escapeHtml(t('hardwareSetup.hardwareIdLabel'))}</label>
                  <input id="hw-uid" name="device_uid" class="input" type="text" placeholder="KS-UNIT-01" required>
                </div>
                <div class="form-grid">
                  <div class="field-group">
                    <label class="field-label" for="hw-sample">Sample interval (minutes)</label>
                    <input id="hw-sample" name="sample_interval_minutes" class="input tabular" type="number" min="1" max="360" value="15" required>
                  </div>
                  <div class="field-group">
                    <label class="field-label" for="hw-sync">Sync interval (minutes)</label>
                    <input id="hw-sync" name="sync_interval_minutes" class="input tabular" type="number" min="1" max="120" value="5" required>
                  </div>
                </div>
                <button type="submit" class="btn btn-primary btn-block">${escapeHtml(t('hardwareSetup.generateCode'))}</button>
              </form>
            `}
          `}

          <div style="padding-top:12px; border-top:1px solid var(--divider-soft); text-align:center;">
            <button type="button" class="btn-link" id="hw-skip-btn">${escapeHtml(t('hardwareSetup.skipManual'))}</button>
          </div>
        </section>
      </div>
    `;

    const plotForm = container.querySelector('#hw-plot-form');
    if (plotForm) {
      plotForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        errorMsg = '';
        const fd = new FormData(e.target);
        try {
          const res = await apiRequest('/fields', {
            method: 'POST',
            body: {
              name: String(fd.get('name')).trim(),
              area_value: Number(fd.get('area_value')),
              area_unit: String(fd.get('area_unit')),
            },
          });
          activeZoneId = res.zone_id;
          if (onPlotCreated) await onPlotCreated(res.zone_id);
          draw();
        } catch (err) {
          errorMsg = err.message;
          draw();
        }
      });
    }

    const pairForm = container.querySelector('#hw-pair-form');
    if (pairForm) {
      pairForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        errorMsg = '';
        const fd = new FormData(e.target);
        try {
          generatedCode = await apiRequest('/devices/claim-code', {
            method: 'POST',
            body: {
              zone_id: activeZoneId,
              device_uid: String(fd.get('device_uid')).trim(),
              sample_interval_minutes: Number(fd.get('sample_interval_minutes') || 15),
              sync_interval_minutes: Number(fd.get('sync_interval_minutes') || 5),
            },
          });
          startPolling();
          draw();
        } catch (err) {
          errorMsg = err.message;
          draw();
        }
      });
    }

    const checkBtn = container.querySelector('#hw-check-now');
    if (checkBtn) {
      checkBtn.addEventListener('click', async () => {
        errorMsg = '';
        try {
          const resp = await apiRequest('/devices');
          const live = (resp.devices || []).find((d) => d.status === 'active' && d.last_seen_at);
          if (live) {
            stopPolling();
            await onConnected(live);
          } else {
            errorMsg = 'KrishiSense hardware has not checked in yet.';
            draw();
          }
        } catch (err) {
          errorMsg = err.message;
          draw();
        }
      });
    }

    const newCodeBtn = container.querySelector('#hw-new-code');
    if (newCodeBtn) {
      newCodeBtn.addEventListener('click', () => {
        stopPolling();
        generatedCode = null;
        errorMsg = '';
        draw();
      });
    }

    container.querySelector('#hw-skip-btn').addEventListener('click', () => {
      stopPolling();
      onSkipManual();
    });
  }

  draw();
  return stopPolling;
}
