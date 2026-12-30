import { apiRequest } from '../data/api.js';
import { escapeHtml, generateMutationId, todayLocalIso } from '../data/format.js';
import { submitOrQueue } from '../data/sync.js';
import { t } from '../locales/index.js';

function showFormError(modal, message) {
  const el = modal.body.querySelector('[data-form-error]');
  if (el) el.innerHTML = `<div class="banner banner--error" role="alert">${escapeHtml(message)}</div>`;
}

export function openAddFieldForm({ modal, onDone }) {
  modal.open(t('common.addField'), `
    <div data-form-error></div>
    <form class="form-stack" id="mf-new-field">
      <div class="field-group">
        <label class="field-label" for="nf-name">Plot or field name</label>
        <input id="nf-name" name="name" class="input" type="text" required>
      </div>
      <div class="form-grid">
        <div class="field-group">
          <label class="field-label" for="nf-area">Measured area</label>
          <input id="nf-area" name="area_value" class="input tabular" type="number" step="0.01" min="0.01" inputmode="decimal" required>
        </div>
        <div class="field-group">
          <label class="field-label" for="nf-unit">Unit</label>
          <select id="nf-unit" name="area_unit" class="select">
            <option value="acre">${escapeHtml(t('units.acre'))}</option>
            <option value="hectare">${escapeHtml(t('units.hectare'))}</option>
            <option value="guntha">${escapeHtml(t('units.guntha'))}</option>
            <option value="sqm">${escapeHtml(t('units.sqm'))}</option>
          </select>
        </div>
      </div>
      <div class="form-grid">
        <div class="field-group">
          <label class="field-label" for="nf-soil">Soil type (${escapeHtml(t('common.optional'))})</label>
          <input id="nf-soil" name="soil_type" class="input" type="text">
        </div>
        <div class="field-group">
          <label class="field-label" for="nf-depth">Soil depth in ${escapeHtml(t('units.m'))}</label>
          <input id="nf-depth" name="soil_depth_m" class="input tabular" type="number" step="0.05" min="0.1" inputmode="decimal">
        </div>
      </div>
      <button type="submit" class="btn btn-primary">${escapeHtml(t('common.save'))}</button>
    </form>
  `);
  modal.body.querySelector('#mf-new-field').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const depth = String(fd.get('soil_depth_m') || '').trim();
    try {
      const res = await apiRequest('/fields', {
        method: 'POST',
        body: {
          name: String(fd.get('name')).trim(),
          area_value: Number(fd.get('area_value')),
          area_unit: String(fd.get('area_unit')),
          soil_type: String(fd.get('soil_type') || '').trim() || null,
          soil_depth_m: depth !== '' ? Number(depth) : null,
        },
      });
      modal.close();
      await onDone(res.zone_id);
    } catch (err) {
      showFormError(modal, err.message);
    }
  });
}

export function openFarmSettingsForm({ modal, owner, onDone }) {
  modal.open(t('actions.farmSettings'), `
    <div data-form-error></div>
    <form class="form-stack" id="mf-farm-settings">
      <div class="form-grid">
        <div class="field-group">
          <label class="field-label" for="fs-farm">Farm name</label>
          <input id="fs-farm" name="farm_name" class="input" type="text" value="${escapeHtml(owner?.farm_name || '')}">
        </div>
        <div class="field-group">
          <label class="field-label" for="fs-tz">Time zone</label>
          <input id="fs-tz" name="timezone" class="input" type="text" value="${escapeHtml(owner?.timezone || 'Asia/Kolkata')}" required>
        </div>
        <div class="field-group">
          <label class="field-label" for="fs-lat">Latitude (for Open-Meteo weather)</label>
          <input id="fs-lat" name="latitude" class="input tabular" type="number" step="0.0001" min="-90" max="90" value="${escapeHtml(owner?.latitude ?? '')}" inputmode="decimal">
        </div>
        <div class="field-group">
          <label class="field-label" for="fs-lon">Longitude (for Open-Meteo weather)</label>
          <input id="fs-lon" name="longitude" class="input tabular" type="number" step="0.0001" min="-180" max="180" value="${escapeHtml(owner?.longitude ?? '')}" inputmode="decimal">
        </div>
      </div>
      <div class="field-group">
        <label class="field-label" for="fs-local-url">At farm KrishiSense hardware address (${escapeHtml(t('common.optional'))})</label>
        <input id="fs-local-url" name="local_access_url" class="input" type="url" value="${escapeHtml(owner?.local_access_url || '')}">
        <span class="field-help">Save a bookmark for when your phone is connected to the protected KrishiSense hardware Wi-Fi.</span>
      </div>
      <div class="action-row">
        <button type="submit" class="btn btn-primary">${escapeHtml(t('common.save'))}</button>
        <button type="button" class="btn btn-outline" id="btn-run-backup">Create SQLite backup</button>
      </div>
    </form>
  `);
  modal.body.querySelector('#mf-farm-settings').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const num = (k) => (String(fd.get(k) || '').trim() !== '' ? Number(fd.get(k)) : null);
    try {
      const res = await apiRequest('/owner/settings', {
        method: 'PATCH',
        body: {
          farm_name: String(fd.get('farm_name') || '').trim() || null,
          timezone: String(fd.get('timezone') || 'Asia/Kolkata').trim(),
          latitude: num('latitude'),
          longitude: num('longitude'),
          local_access_url: String(fd.get('local_access_url') || '').trim() || null,
        },
      });
      modal.close();
      await onDone('Farm settings saved.', res.owner);
    } catch (err) {
      showFormError(modal, err.message);
    }
  });
  modal.body.querySelector('#btn-run-backup').addEventListener('click', async () => {
    try {
      const res = await apiRequest('/owner/backup', { method: 'POST' });
      modal.close();
      await onDone(`Database backup created: ${res.path}`, null);
    } catch (err) {
      showFormError(modal, err.message);
    }
  });
}

export function openStartSeasonForm({ modal, zoneId, fieldName, onDone }) {
  modal.open(`${t('common.startSeason')} — ${fieldName}`, `
    <div data-form-error></div>
    <form class="form-stack" id="mf-season">
      <div class="field-group">
        <label class="field-label" for="ss-crop">Crop</label>
        <select id="ss-crop" name="crop_code" class="select" required>
          <option value="">Select crop</option>
          <option value="wheat_timely">Timely wheat</option>
          <option value="wheat_late">Late wheat</option>
          <option value="chickpea">Gram or chickpea</option>
          <option value="cotton_irrigated">Irrigated cotton</option>
          <option value="other">Other crop</option>
        </select>
      </div>
      <div class="field-group">
        <label class="field-label" for="ss-crop-name">Crop name</label>
        <input id="ss-crop-name" name="crop_name" class="input" type="text" required>
      </div>
      <div class="form-grid">
        <div class="field-group">
          <label class="field-label" for="ss-variety">Variety (${escapeHtml(t('common.optional'))})</label>
          <input id="ss-variety" name="variety" class="input" type="text">
        </div>
        <div class="field-group">
          <label class="field-label" for="ss-sow">Sowing date</label>
          <input id="ss-sow" name="sowing_date" class="input tabular" type="date" value="${todayLocalIso()}" required>
        </div>
        <div class="field-group">
          <label class="field-label" for="ss-status">Season status</label>
          <select id="ss-status" name="status" class="select">
            <option value="active">Active (already sown)</option>
            <option value="planned">Planned (upcoming sowing)</option>
          </select>
        </div>
      </div>
      <button type="submit" class="btn btn-primary">${escapeHtml(t('common.save'))}</button>
    </form>
  `);
  const sel = modal.body.querySelector('#ss-crop');
  const nameInp = modal.body.querySelector('#ss-crop-name');
  sel.addEventListener('change', () => {
    const map = { wheat_timely: 'Timely wheat', wheat_late: 'Late wheat', chickpea: 'Gram / Chickpea', cotton_irrigated: 'Irrigated cotton' };
    if (map[sel.value]) nameInp.value = map[sel.value];
  });
  modal.body.querySelector('#mf-season').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await apiRequest(`/zones/${zoneId}/seasons`, {
        method: 'POST',
        body: {
          crop_code: String(fd.get('crop_code')),
          crop_name: String(fd.get('crop_name')).trim(),
          variety: String(fd.get('variety') || '').trim() || null,
          sowing_date: String(fd.get('sowing_date')),
          status: String(fd.get('status')),
        },
      });
      modal.close();
      await onDone('Season saved.');
    } catch (err) {
      showFormError(modal, err.message);
    }
  });
}

export function openRecordIrrigationForm({ modal, userId, summary, onDone }) {
  if (!summary.season) {
    modal.open(t('actions.recordIrrigation'), `<p>${escapeHtml(t('reasons.no_active_season'))}</p>`);
    return;
  }
  modal.open(`${t('actions.recordIrrigation')} — ${summary.field_name}`, `
    <p class="body-muted">${escapeHtml(t('today.manualPumpNote'))}</p>
    <div data-form-error></div>
    <form class="form-stack" id="mf-irr">
      <div class="form-grid">
        <div class="field-group">
          <label class="field-label" for="ir-date">Irrigation date</label>
          <input id="ir-date" name="local_date" class="input tabular" type="date" value="${todayLocalIso()}" required>
        </div>
        <div class="field-group">
          <label class="field-label" for="ir-area">Area served (${escapeHtml(t('units.sqm'))})</label>
          <input id="ir-area" name="area_served_sqm" class="input tabular" type="number" step="0.1" min="1" value="${escapeHtml(summary.area_sqm)}" inputmode="decimal" required>
        </div>
      </div>
      <div class="field-group">
        <label class="field-label" for="ir-method">How water was measured</label>
        <select id="ir-method" name="measurement_method" class="select" required>
          <option value="volume">Measured volume (${escapeHtml(t('units.l'))})</option>
          <option value="depth">Applied depth (${escapeHtml(t('units.mm'))})</option>
          <option value="meter">Water meter totals (${escapeHtml(t('units.l'))})</option>
          <option value="duration_verified_flow">Duration with verified flow</option>
          <option value="duration_only">Duration only (incomplete record)</option>
        </select>
      </div>
      <div id="ir-dynamic-fields" class="form-grid"></div>
      <div class="field-group">
        <label class="field-label" for="ir-notes">Notes or interruption reason (${escapeHtml(t('common.optional'))})</label>
        <textarea id="ir-notes" name="notes" class="textarea"></textarea>
      </div>
      <button type="submit" class="btn btn-water">${escapeHtml(t('common.save'))}</button>
    </form>
  `);
  const dyn = modal.body.querySelector('#ir-dynamic-fields');
  const methodSel = modal.body.querySelector('#ir-method');
  function renderDynamic() {
    const m = methodSel.value;
    if (m === 'volume') {
      dyn.innerHTML = `<div class="field-group"><label class="field-label" for="ir-vol">Volume (${escapeHtml(t('units.l'))})</label><input id="ir-vol" name="volume_l" class="input tabular" type="number" step="1" min="0" inputmode="decimal" required></div>`;
    } else if (m === 'depth') {
      dyn.innerHTML = `<div class="field-group"><label class="field-label" for="ir-depth">Depth (${escapeHtml(t('units.mm'))})</label><input id="ir-depth" name="depth_mm" class="input tabular" type="number" step="0.1" min="0" inputmode="decimal" required></div><div class="field-group"><label class="field-label" for="ir-basis">Depth basis</label><select id="ir-basis" name="depth_basis" class="select"><option value="gross">Gross applied depth</option><option value="net">Net root-zone depth</option></select></div>`;
    } else if (m === 'meter') {
      dyn.innerHTML = `<div class="field-group"><label class="field-label" for="ir-mstart">Start meter total (${escapeHtml(t('units.l'))})</label><input id="ir-mstart" name="meter_start_l" class="input tabular" type="number" step="1" min="0" inputmode="decimal" required></div><div class="field-group"><label class="field-label" for="ir-mend">End meter total (${escapeHtml(t('units.l'))})</label><input id="ir-mend" name="meter_end_l" class="input tabular" type="number" step="1" min="0" inputmode="decimal" required></div>`;
    } else if (m === 'duration_verified_flow') {
      dyn.innerHTML = `<div class="field-group"><label class="field-label" for="ir-min">Duration (minutes)</label><input id="ir-min" name="duration_minutes" class="input tabular" type="number" step="1" min="1" inputmode="decimal" required></div><div class="field-group"><label class="field-label" for="ir-flow">Measured flow (${escapeHtml(t('units.lps'))})</label><input id="ir-flow" name="flow_lps" class="input tabular" type="number" step="0.01" min="0.01" value="${escapeHtml(summary.pump?.flow_lps ?? '')}" inputmode="decimal" required></div>`;
    } else {
      dyn.innerHTML = `<div class="field-group"><label class="field-label" for="ir-min">Duration (minutes)</label><input id="ir-min" name="duration_minutes" class="input tabular" type="number" step="1" min="1" inputmode="decimal" required></div>`;
    }
  }
  renderDynamic();
  methodSel.addEventListener('change', renderDynamic);
  modal.body.querySelector('#mf-irr').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const mins = fd.get('duration_minutes');
    const payload = {
      client_mutation_id: generateMutationId('irr'),
      season_id: summary.season.id,
      local_date: String(fd.get('local_date')),
      area_served_sqm: Number(fd.get('area_served_sqm')),
      measurement_method: String(fd.get('measurement_method')),
      depth_basis: fd.get('depth_basis') ? String(fd.get('depth_basis')) : null,
      volume_l: fd.get('volume_l') ? Number(fd.get('volume_l')) : null,
      depth_mm: fd.get('depth_mm') ? Number(fd.get('depth_mm')) : null,
      meter_start_l: fd.get('meter_start_l') ? Number(fd.get('meter_start_l')) : null,
      meter_end_l: fd.get('meter_end_l') ? Number(fd.get('meter_end_l')) : null,
      duration_seconds: mins ? Number(mins) * 60 : null,
      flow_lps: fd.get('flow_lps') ? Number(fd.get('flow_lps')) : null,
      notes: String(fd.get('notes') || '').trim() || null,
    };
    try {
      const res = await submitOrQueue({ userId, zoneId: summary.zone_id, path: `/zones/${summary.zone_id}/irrigations`, payload, label: `Irrigation ${payload.local_date}` });
      modal.close();
      await onDone(res.status === 'queued_offline' ? t('common.savedOnPhone') : 'Irrigation saved (waiting for controller sync).');
    } catch (err) {
      showFormError(modal, err.message);
    }
  });
}

export function openRecordRainForm({ modal, userId, summary, onDone }) {
  modal.open(`${t('actions.recordRain')} — ${summary.field_name}`, `
    <div data-form-error></div>
    <form class="form-stack" id="mf-rain">
      <div class="field-group"><label class="field-label" for="rn-date">Date</label><input id="rn-date" name="local_date" class="input tabular" type="date" value="${todayLocalIso()}" required></div>
      <div class="field-group"><label class="field-label" for="rn-mm">Observed rainfall (${escapeHtml(t('units.mm'))})</label><input id="rn-mm" name="value" class="input tabular" type="number" step="0.1" min="0" inputmode="decimal" required><span class="field-help">Enter 0 only if you confirmed zero rain fell.</span></div>
      <div class="field-group"><label class="field-label" for="rn-src">Source</label><select id="rn-src" name="source" class="select"><option value="rain_gauge">Field rain gauge</option><option value="farmer_observation">Direct observer confirmation</option></select></div>
      <button type="submit" class="btn btn-water">${escapeHtml(t('common.save'))}</button>
    </form>
  `);
  modal.body.querySelector('#mf-rain').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const val = Number(fd.get('value'));
    try {
      const res = await submitOrQueue({
        userId, zoneId: summary.zone_id, path: `/zones/${summary.zone_id}/observations`,
        payload: { client_mutation_id: generateMutationId('rain'), season_id: summary.season?.id || null, observation_type: 'rain', local_date: String(fd.get('local_date')), value: val, unit: 'mm', is_confirmed_zero: val === 0, source: String(fd.get('source')) },
        label: `Rain ${fd.get('local_date')}`,
      });
      modal.close();
      await onDone(res.status === 'queued_offline' ? t('common.savedOnPhone') : 'Rainfall saved (waiting for controller sync).');
    } catch (err) {
      showFormError(modal, err.message);
    }
  });
}

export function openRecordStageForm({ modal, userId, summary, onDone }) {
  if (!summary.season) {
    modal.open(t('actions.recordStage'), `<p>${escapeHtml(t('reasons.no_active_season'))}</p>`);
    return;
  }
  modal.open(t('actions.recordStage'), `
    <div data-form-error></div>
    <form class="form-stack" id="mf-stage">
      <div class="field-group"><label class="field-label" for="st-date">Date</label><input id="st-date" name="local_date" class="input tabular" type="date" value="${todayLocalIso()}" required></div>
      <div class="field-group"><label class="field-label" for="st-stage">Observed crop stage</label><input id="st-stage" name="observed_stage" class="input" type="text" required></div>
      <div class="field-group"><label class="field-label" for="st-notes">Notes</label><textarea id="st-notes" name="notes" class="textarea"></textarea></div>
      <button type="submit" class="btn btn-primary">${escapeHtml(t('common.save'))}</button>
    </form>
  `);
  modal.body.querySelector('#mf-stage').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await submitOrQueue({
        userId, zoneId: summary.zone_id, path: `/zones/${summary.zone_id}/observations`,
        payload: { client_mutation_id: generateMutationId('stg'), season_id: summary.season.id, observation_type: 'stage', local_date: String(fd.get('local_date')), observed_stage: String(fd.get('observed_stage')).trim(), source: 'farmer_remote', notes: String(fd.get('notes') || '').trim() || null },
        label: 'Stage observation',
      });
      modal.close();
      await onDone(res.status === 'queued_offline' ? t('common.savedOnPhone') : 'Crop stage saved.');
    } catch (err) {
      showFormError(modal, err.message);
    }
  });
}

export function openManualObservationForm({ modal, userId, summary, onDone }) {
  modal.open(t('actions.recordObservation'), `
    <div data-form-error></div>
    <form class="form-stack" id="mf-obs">
      <div class="field-group"><label class="field-label" for="ob-type">Type</label><select id="ob-type" name="observation_type" class="select"><option value="moisture">Soil moisture reading</option><option value="soil_temp">Soil temperature</option><option value="field_note">Field note</option></select></div>
      <div class="form-grid">
        <div class="field-group"><label class="field-label" for="ob-date">Date</label><input id="ob-date" name="local_date" class="input tabular" type="date" value="${todayLocalIso()}" required></div>
        <div class="field-group"><label class="field-label" for="ob-depth">Depth (${escapeHtml(t('units.cm'))})</label><input id="ob-depth" name="depth_cm" class="input tabular" type="number" step="1" min="1" inputmode="decimal"></div>
        <div class="field-group"><label class="field-label" for="ob-val">Value</label><input id="ob-val" name="value" class="input tabular" type="number" step="0.001" inputmode="decimal"></div>
        <div class="field-group"><label class="field-label" for="ob-unit">Unit</label><input id="ob-unit" name="unit" class="input" type="text" value="m3/m3"></div>
      </div>
      <div class="field-group"><label class="field-label" for="ob-notes">Notes</label><textarea id="ob-notes" name="notes" class="textarea"></textarea></div>
      <button type="submit" class="btn btn-primary">${escapeHtml(t('common.save'))}</button>
    </form>
  `);
  modal.body.querySelector('#mf-obs').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const valRaw = String(fd.get('value') || '').trim();
    const depthRaw = String(fd.get('depth_cm') || '').trim();
    try {
      const res = await submitOrQueue({
        userId, zoneId: summary.zone_id, path: `/zones/${summary.zone_id}/observations`,
        payload: { client_mutation_id: generateMutationId('obs'), season_id: summary.season?.id || null, observation_type: String(fd.get('observation_type')), local_date: String(fd.get('local_date')), depth_cm: depthRaw !== '' ? Number(depthRaw) : null, value: valRaw !== '' ? Number(valRaw) : null, unit: String(fd.get('unit') || 'note'), source: 'farmer_remote', notes: String(fd.get('notes') || '').trim() || null },
        label: 'Field reading',
      });
      modal.close();
      await onDone(res.status === 'queued_offline' ? t('common.savedOnPhone') : 'Manual observation saved.');
    } catch (err) {
      showFormError(modal, err.message);
    }
  });
}

export function openSoilTestForm({ modal, userId, summary, onDone }) {
  modal.open(t('actions.recordSoilTest'), `
    <div data-form-error></div>
    <form class="form-stack" id="mf-soil-test">
      <div class="form-grid">
        <div class="field-group"><label class="field-label" for="st-sdate">Sample date</label><input id="st-sdate" name="sample_date" class="input tabular" type="date" value="${todayLocalIso()}" required></div>
        <div class="field-group"><label class="field-label" for="st-src">Laboratory / Soil Health Card source</label><input id="st-src" name="source" class="input" type="text" required></div>
        <div class="field-group"><label class="field-label" for="st-n">Nitrogen</label><input id="st-n" name="n_val" class="input tabular" type="number" step="0.1" inputmode="decimal"></div>
        <div class="field-group"><label class="field-label" for="st-p">Phosphorus</label><input id="st-p" name="p_val" class="input tabular" type="number" step="0.1" inputmode="decimal"></div>
        <div class="field-group"><label class="field-label" for="st-k">Potassium</label><input id="st-k" name="k_val" class="input tabular" type="number" step="0.1" inputmode="decimal"></div>
        <div class="field-group"><label class="field-label" for="st-unit">Unit</label><input id="st-unit" name="nutrient_unit" class="input" type="text" value="kg/ha"></div>
      </div>
      <button type="submit" class="btn btn-primary">${escapeHtml(t('common.save'))}</button>
    </form>
  `);
  modal.body.querySelector('#mf-soil-test').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const unit = String(fd.get('nutrient_unit') || 'kg/ha').trim();
    const nutrients = [];
    for (const [k, label] of [['n_val', 'Available Nitrogen'], ['p_val', 'Phosphorus'], ['k_val', 'Potassium']]) {
      const r = String(fd.get(k) || '').trim();
      if (r !== '') nutrients.push({ name: label, value: Number(r), unit });
    }
    try {
      const res = await submitOrQueue({
        userId, zoneId: summary.zone_id, path: `/zones/${summary.zone_id}/soil-tests`,
        payload: { client_mutation_id: generateMutationId('st'), sample_date: String(fd.get('sample_date')), source: String(fd.get('source')).trim(), nutrients },
        label: 'Soil test report',
      });
      modal.close();
      await onDone(res.status === 'queued_offline' ? t('common.savedOnPhone') : 'Soil report saved.');
    } catch (err) {
      showFormError(modal, err.message);
    }
  });
}

export function openApplicationForm({ modal, userId, summary, onDone }) {
  if (!summary.season) {
    modal.open(t('actions.recordApplication'), `<p>${escapeHtml(t('reasons.no_active_season'))}</p>`);
    return;
  }
  modal.open(t('actions.recordApplication'), `
    <div data-form-error></div>
    <form class="form-stack" id="mf-app">
      <div class="form-grid">
        <div class="field-group"><label class="field-label" for="ap-date">Date</label><input id="ap-date" name="applied_date" class="input tabular" type="date" value="${todayLocalIso()}" required></div>
        <div class="field-group"><label class="field-label" for="ap-prod">Product name</label><input id="ap-prod" name="product_name" class="input" type="text" required></div>
        <div class="field-group"><label class="field-label" for="ap-n">Nitrogen (${escapeHtml(t('units.pct'))})</label><input id="ap-n" name="n_pct" class="input tabular" type="number" step="0.1" min="0" max="100" required></div>
        <div class="field-group"><label class="field-label" for="ap-p">Phosphate P2O5 (${escapeHtml(t('units.pct'))})</label><input id="ap-p" name="p2o5_pct" class="input tabular" type="number" step="0.1" min="0" max="100" required></div>
        <div class="field-group"><label class="field-label" for="ap-k">Potash K2O (${escapeHtml(t('units.pct'))})</label><input id="ap-k" name="k2o_pct" class="input tabular" type="number" step="0.1" min="0" max="100" required></div>
        <div class="field-group"><label class="field-label" for="ap-kg">Actual mass (${escapeHtml(t('units.kg'))})</label><input id="ap-kg" name="amount_kg" class="input tabular" type="number" step="0.1" min="0.1" required></div>
      </div>
      <div class="field-group"><label class="field-label" for="ap-area">Area (${escapeHtml(t('units.sqm'))})</label><input id="ap-area" name="area_sqm" class="input tabular" type="number" step="1" min="1" value="${escapeHtml(summary.area_sqm)}" required></div>
      <button type="submit" class="btn btn-primary">${escapeHtml(t('common.save'))}</button>
    </form>
  `);
  modal.body.querySelector('#mf-app').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await submitOrQueue({
        userId, zoneId: summary.zone_id, path: `/zones/${summary.zone_id}/applications`,
        payload: { client_mutation_id: generateMutationId('app'), season_id: summary.season.id, applied_date: String(fd.get('applied_date')), product_name: String(fd.get('product_name')).trim(), n_pct: Number(fd.get('n_pct')), p2o5_pct: Number(fd.get('p2o5_pct')), k2o_pct: Number(fd.get('k2o_pct')), amount_kg: Number(fd.get('amount_kg')), area_sqm: Number(fd.get('area_sqm')) },
        label: 'Fertilizer application',
      });
      modal.close();
      await onDone(res.status === 'queued_offline' ? t('common.savedOnPhone') : 'Fertilizer application saved.');
    } catch (err) {
      showFormError(modal, err.message);
    }
  });
}

export function openPumpConfigForm({ modal, summary, onDone }) {
  modal.open(t('actions.configurePump'), `
    <div data-form-error></div>
    <form class="form-stack" id="mf-pump">
      <div class="form-grid">
        <div class="field-group"><label class="field-label" for="pm-name">Pump name</label><input id="pm-name" name="name" class="input" type="text" value="${escapeHtml(summary.pump?.name || '')}" required></div>
        <div class="field-group"><label class="field-label" for="pm-method">Irrigation method</label><input id="pm-method" name="irrigation_method" class="input" type="text" value="${escapeHtml(summary.pump?.irrigation_method || '')}" required></div>
        <div class="field-group"><label class="field-label" for="pm-flow">Measured flow (${escapeHtml(t('units.lps'))})</label><input id="pm-flow" name="flow_lps" class="input tabular" type="number" step="0.01" min="0.01" value="${escapeHtml(summary.pump?.flow_lps ?? '')}" inputmode="decimal"></div>
        <div class="field-group"><label class="field-label" for="pm-eff">Efficiency (0 to 1)</label><input id="pm-eff" name="application_efficiency" class="input tabular" type="number" step="0.01" min="0.1" max="1" value="${escapeHtml(summary.pump?.application_efficiency ?? '')}" inputmode="decimal"></div>
      </div>
      <label class="checkbox-row"><input type="checkbox" name="efficiency_verified" ${summary.pump?.efficiency_verified ? 'checked' : ''}><span>Efficiency is verified for this plot</span></label>
      <button type="submit" class="btn btn-primary">${escapeHtml(t('common.save'))}</button>
    </form>
  `);
  modal.body.querySelector('#mf-pump').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const num = (k) => (String(fd.get(k) || '').trim() !== '' ? Number(fd.get(k)) : null);
    try {
      await apiRequest(`/zones/${summary.zone_id}/pump`, {
        method: 'POST',
        body: { name: String(fd.get('name')).trim(), irrigation_method: String(fd.get('irrigation_method')).trim(), flow_lps: num('flow_lps'), application_efficiency: num('application_efficiency'), efficiency_verified: fd.get('efficiency_verified') === 'on' },
      });
      modal.close();
      await onDone('Pump settings saved.');
    } catch (err) {
      showFormError(modal, err.message);
    }
  });
}

export function openStartingBalanceForm({ modal, summary, onDone }) {
  modal.open(t('actions.setStartingBalance'), `
    <div data-form-error></div>
    <form class="form-stack" id="mf-start-bal">
      <div class="field-group"><label class="field-label" for="sb-mm">Starting water shortage (${escapeHtml(t('units.mm'))})</label><input id="sb-mm" name="starting_deficit_mm" class="input tabular" type="number" step="0.1" min="0" inputmode="decimal" required></div>
      <div class="field-group"><label class="field-label" for="sb-date">Verified date</label><input id="sb-date" name="starting_deficit_date" class="input tabular" type="date" value="${todayLocalIso()}" required></div>
      <div class="field-group"><label class="field-label" for="sb-src">Verification source</label><input id="sb-src" name="source" class="input" type="text" required></div>
      <button type="submit" class="btn btn-primary">${escapeHtml(t('common.save'))}</button>
    </form>
  `);
  modal.body.querySelector('#mf-start-bal').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await apiRequest(`/zones/${summary.zone_id}/starting-balance`, {
        method: 'POST',
        body: { starting_deficit_mm: Number(fd.get('starting_deficit_mm')), starting_deficit_date: String(fd.get('starting_deficit_date')), source: String(fd.get('source')).trim() },
      });
      modal.close();
      await onDone('Starting water balance saved.');
    } catch (err) {
      showFormError(modal, err.message);
    }
  });
}

export function openPairDeviceForm({ modal, summary, onDone }) {
  modal.open(t('actions.pairDevice'), `
    <div data-form-error></div>
    <p class="body-muted">Generate a one-time pairing code (valid 30 minutes). Your KrishiSense hardware claims its credential once and then syncs automatically over HTTPS.</p>
    <form class="form-stack" id="mf-pair">
      <div class="field-group"><label class="field-label" for="dv-uid">KrishiSense hardware ID</label><input id="dv-uid" name="device_uid" class="input" type="text" required></div>
      <div class="field-group"><label class="field-label" for="dv-label">Label (${escapeHtml(t('common.optional'))})</label><input id="dv-label" name="label" class="input" type="text"></div>
      <div class="form-grid">
        <div class="field-group"><label class="field-label" for="dv-int">Sample interval (minutes)</label><input id="dv-int" name="sample_interval_minutes" class="input tabular" type="number" min="1" max="360" value="15" required></div>
        <div class="field-group"><label class="field-label" for="dv-sync">Sync interval (minutes)</label><input id="dv-sync" name="sync_interval_minutes" class="input tabular" type="number" min="1" max="120" value="5" required></div>
      </div>
      <button type="submit" class="btn btn-primary">Generate pairing code</button>
    </form>
    <div id="pair-result"></div>
  `);
  modal.body.querySelector('#mf-pair').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await apiRequest('/devices/claim-code', {
        method: 'POST',
        body: { zone_id: summary.zone_id, device_uid: String(fd.get('device_uid')).trim(), label: String(fd.get('label') || '').trim() || null, sample_interval_minutes: Number(fd.get('sample_interval_minutes') || 15), sync_interval_minutes: Number(fd.get('sync_interval_minutes') || 5) },
      });
      modal.body.querySelector('#pair-result').innerHTML = `
        <div class="card-subtle">
          <div class="kicker">One-time pairing code</div>
          <div class="heading-2xl tabular">${escapeHtml(res.claim_code)}</div>
          <p class="meta-text">Device UID: ${escapeHtml(res.device_uid)}. Expires at ${escapeHtml(res.expires_at)}.</p>
        </div>
      `;
      await onDone('Pairing code generated.');
    } catch (err) {
      showFormError(modal, err.message);
    }
  });
}

export function openCannotIrrigateForm({ modal, alertId, onDone }) {
  modal.open(t('actions.cannotIrrigate'), `
    <div data-form-error></div>
    <form class="form-stack" id="mf-cannot">
      <div class="field-group"><label class="field-label" for="ci-reason">Reason</label><input id="ci-reason" name="reason" class="input" type="text" required></div>
      <div class="field-group"><label class="field-label" for="ci-next">Next feasible window (${escapeHtml(t('common.optional'))})</label><input id="ci-next" name="next_window" class="input" type="text"></div>
      <button type="submit" class="btn btn-primary">${escapeHtml(t('common.save'))}</button>
    </form>
  `);
  modal.body.querySelector('#mf-cannot').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await apiRequest(`/alerts/${alertId}/responses`, {
        method: 'POST',
        body: { response_type: 'cannot_irrigate', reason: String(fd.get('reason')).trim(), next_window: String(fd.get('next_window') || '').trim() || null },
      });
      modal.close();
      await onDone('Recorded inability to irrigate.');
    } catch (err) {
      showFormError(modal, err.message);
    }
  });
}
