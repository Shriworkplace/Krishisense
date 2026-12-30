import { apiRequest } from '../data/api.js';
import {
  renderFieldDiagramSvg,
  renderHardwareStackSvg,
  renderMoistureChartSvg,
  renderRainBarChartSvg,
  renderRingGauge,
} from '../data/diagrams.js';
import { decisionBadgeLabel, escapeHtml, fmtDate, fmtDateTime, fmtWithUnit, reasonText } from '../data/format.js';
import { readAloudText } from '../data/speech.js';
import { getLang, t } from '../locales/index.js';

function questionHeading() {
  const lang = getLang();
  if (lang === 'hi') return 'क्या आज फ़सल को पानी देना है?';
  if (lang === 'mr') return 'आज पिकाला पाणी द्यायचे का?';
  return 'Should I water my crop today?';
}

function yesNoWord(code) {
  const lang = getLang();
  const map = {
    en: { water_needed_today: 'YES — ', water_not_needed_today: 'NO — ', wait_for_rain: 'WAIT — ', check_the_field: 'CHECK — ', irrigation_recorded: 'DONE — ' },
    hi: { water_needed_today: 'हाँ — ', water_not_needed_today: 'नहीं — ', wait_for_rain: 'रुकें — ', check_the_field: 'देखें — ', irrigation_recorded: 'हो गया — ' },
    mr: { water_needed_today: 'होय — ', water_not_needed_today: 'नाही — ', wait_for_rain: 'थांबा — ', check_the_field: 'पहा — ', irrigation_recorded: 'झाले — ' },
  };
  return (map[lang] || map.en)[code] || '';
}

function waterWord(pct) {
  if (pct === null) return t('common.notAvailable');
  if (pct >= 55) return 'Good';
  if (pct >= 30) return 'Getting low';
  return 'Low';
}
function tempWord(c) {
  if (c === null) return 'Tap weather button';
  if (c >= 35) return 'Hot';
  if (c >= 22) return 'Warm';
  return 'Cool';
}
function humWord(rh) {
  if (rh === null) return 'Tap weather button';
  if (rh >= 80) return 'Very wet';
  if (rh >= 40) return 'Normal';
  return 'Dry';
}

export function renderTodayScreen(container, { summary, readingsHistory, isOfflineSnapshot, actions, onAlertUpdated, onNotify }) {
  if (!summary) {
    container.innerHTML = `<div class="card"><p class="body-muted">${escapeHtml(t('common.loading'))}</p></div>`;
    return;
  }

  const code = summary.decision_code || 'check_the_field';
  const headline = `${yesNoWord(code)}${decisionBadgeLabel(code)}`;
  const primaryReasonCode = (summary.reason_codes && summary.reason_codes[0]) || 'controller_not_paired';
  const primaryReason = reasonText(primaryReasonCode);
  const ws = summary.water_summary || {};
  const sync = summary.sync_status || {};
  const cropLabel = summary.season ? summary.season.crop_name : t('common.none');
  const linkLabel = t(`linkStatus.${sync.farm_link_status || 'no_controller'}`);
  const linkClass =
    sync.farm_link_status === 'synced'
      ? 'status-pill--ok'
      : sync.farm_link_status === 'farm_connection_lost'
      ? 'status-pill--alert'
      : 'status-pill--warn';

  const forecast = summary.forecast || { status: 'unavailable', days: [], current: null };
  const curWx = forecast.current;
  const wxBadgeClass = forecast.status === 'fresh' ? 'status-pill--ok' : forecast.status === 'expired' ? 'status-pill--warn' : '';
  const wxBadgeLabel = forecast.status === 'fresh' ? 'LIVE' : forecast.status === 'expired' ? 'OLD' : 'NOT SET';

  const waterPct = ws.water_remaining_pct !== null && ws.water_remaining_pct !== undefined ? Number(ws.water_remaining_pct) : null;
  const tempVal = curWx?.temp_c !== null && curWx?.temp_c !== undefined ? Number(curWx.temp_c) : null;
  const rhVal = curWx?.rh_pct !== null && curWx?.rh_pct !== undefined ? Number(curWx.rh_pct) : null;

  const showQuantities = ws.litres_required !== null && ws.litres_required !== undefined;
  const wxTableRows = (forecast.days || [])
    .map(
      (d) => `
      <tr>
        <td>${escapeHtml(fmtDate(d.valid_date))}</td>
        <td>${d.temp_max_c != null ? `${Math.round(Number(d.temp_max_c))}°` : '—'}</td>
        <td>${d.temp_min_c != null ? `${Math.round(Number(d.temp_min_c))}°` : '—'}</td>
        <td>${d.precip_sum_mm != null ? `${Number(d.precip_sum_mm).toFixed(0)} mm` : '—'}</td>
      </tr>`
    )
    .join('');

  const alertsHtml = (summary.alerts || []).length
    ? summary.alerts
        .map((a) => `
          <div class="alert-item ${a.priority >= 85 ? '' : 'alert-item--warn'}">
            <div class="heading-md">${escapeHtml(a.condition_text)}</div>
            <div class="action-row">
              <button type="button" class="btn btn-surface" data-alert-ack="${escapeHtml(a.id)}">${escapeHtml(t('actions.acknowledge'))}</button>
              <button type="button" class="btn btn-outline" data-alert-remind="${escapeHtml(a.id)}">${escapeHtml(t('actions.remindLater'))}</button>
              <button type="button" class="btn btn-outline" data-alert-cannot="${escapeHtml(a.id)}">${escapeHtml(t('actions.cannotIrrigate'))}</button>
            </div>
          </div>
        `)
        .join('')
    : `<p class="body-muted">${escapeHtml(t('today.noAlerts'))}</p>`;

  const readinessEntries = Object.entries(summary.readiness || {}).map(([key, val]) => {
    const labelMap = {
      monitoring: 'Field diary',
      water_advice: 'Daily water advice',
      pump_duration: 'Pump hours',
      fertilizer_planning: 'Fertilizer plan',
    };
    return `
      <div class="readiness-item">
        <div class="heading-md">${escapeHtml(labelMap[key] || key)}</div>
        <span class="status-pill ${val.ready ? 'status-pill--ok' : 'status-pill--warn'}">${val.ready ? 'Ready' : 'To do'}</span>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <section class="decision-card decision-card--${escapeHtml(code)}" aria-label="${escapeHtml(questionHeading())}">
      <div class="card-header">
        <div class="decision-badge">${escapeHtml(summary.field_name)} · ${escapeHtml(cropLabel)}</div>
        <span class="status-pill ${linkClass}">${escapeHtml(linkLabel)}</span>
      </div>
      <div class="should-water-q">${escapeHtml(questionHeading())}</div>
      <h1 class="heading-2xl">${escapeHtml(headline)}</h1>
      <p class="body-text">${escapeHtml(primaryReason)}</p>

      ${isOfflineSnapshot ? `<div class="banner banner--warn">${escapeHtml(t('common.offline'))}</div>` : ''}
      ${sync.pending_controller_changes > 0 && summary.device ? `<div class="banner banner--warn">${escapeHtml(t('today.waitingForControllerBanner', { count: sync.pending_controller_changes }))}</div>` : ''}

      ${showQuantities ? `
        <div class="metric-grid">
          <div class="metric-tile">
            <span class="metric-label">Water to give</span>
            <span class="metric-value">${escapeHtml(fmtWithUnit(ws.litres_required, 'l', 0))}</span>
          </div>
          <div class="metric-tile">
            <span class="metric-label">Pump time</span>
            <span class="metric-value">${escapeHtml(ws.pump_hours !== null ? fmtWithUnit(ws.pump_hours, 'hr', 1) : t('common.notAvailable'))}</span>
          </div>
        </div>
      ` : ''}

      <div class="action-row">
        <button type="button" class="btn btn-water" id="td-record-irr">${escapeHtml(t('actions.recordIrrigation'))}</button>
        <button type="button" class="btn btn-primary" id="td-read">${escapeHtml(t('actions.readAloud'))}</button>
      </div>
      <div class="action-row">
        <button type="button" class="btn btn-surface" id="td-log-rain">${escapeHtml(t('actions.recordRain'))}</button>
        <button type="button" class="btn btn-outline" id="td-why">${escapeHtml(t('actions.whyAdvice'))}</button>
      </div>
      <p class="meta-text">${escapeHtml(t('today.manualPumpNote'))}</p>
    </section>

    <section class="card">
      <div class="ring-grid">
        ${renderRingGauge({
          label: 'Water in soil',
          valueText: waterPct !== null ? `${Math.round(waterPct)}%` : '—',
          pct: waterPct,
          colorVar: 'var(--water-700)',
          subText: waterWord(waterPct),
        })}
        ${renderRingGauge({
          label: 'Heat today',
          valueText: tempVal !== null ? `${Math.round(tempVal)}°` : '—',
          pct: tempVal !== null ? Math.min(100, (tempVal / 50) * 100) : null,
          colorVar: 'var(--amber-700)',
          subText: tempWord(tempVal),
        })}
        ${renderRingGauge({
          label: 'Air wet',
          valueText: rhVal !== null ? `${Math.round(rhVal)}%` : '—',
          pct: rhVal,
          colorVar: 'var(--brand-600)',
          subText: humWord(rhVal),
        })}
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <h2 class="heading-lg">${escapeHtml(t('today.forecastHeading'))}</h2>
        <span class="status-pill ${wxBadgeClass}">${escapeHtml(wxBadgeLabel)}</span>
      </div>

      ${curWx ? `
        <div class="metric-grid">
          <div class="metric-tile">
            <span class="metric-label">Heat now</span>
            <span class="metric-value">${escapeHtml(curWx.temp_c != null ? `${Math.round(Number(curWx.temp_c))}°C` : '—')}</span>
          </div>
          <div class="metric-tile">
            <span class="metric-label">Rain now</span>
            <span class="metric-value">${escapeHtml(curWx.precip_mm != null ? `${Number(curWx.precip_mm).toFixed(0)} mm` : '—')}</span>
          </div>
          <div class="metric-tile">
            <span class="metric-label">Wind</span>
            <span class="metric-value">${escapeHtml(curWx.wind_kmh != null ? `${Math.round(Number(curWx.wind_kmh))} km/h` : '—')}</span>
          </div>
        </div>
      ` : `<div class="empty-state"><p>${escapeHtml(t('today.noForecast'))}</p></div>`}

      <div class="action-row">
        <button type="button" class="btn btn-water" id="td-use-loc">Find my village weather</button>
        <button type="button" class="btn btn-outline" id="td-refresh-wx">${escapeHtml(t('actions.refreshWeather'))}</button>
      </div>

      <div class="chart-legend">
        <span class="legend-item"><span class="legend-dot" style="background:var(--water-700);"></span>Rain coming (mm)</span>
        <span class="legend-item"><span class="legend-dot" style="background:var(--amber-700);"></span>Sun heat water loss</span>
      </div>
      <div class="chart-box-sm">${renderRainBarChartSvg(forecast.days)}</div>

      ${wxTableRows ? `
        <div class="table-scroll">
          <table class="wx-table">
            <thead><tr><th>Day</th><th>High</th><th>Low</th><th>Rain</th></tr></thead>
            <tbody>${wxTableRows}</tbody>
          </table>
        </div>
      ` : ''}
    </section>

    <section class="vis-grid">
      <div class="card">
        <div class="card-header">
          <h2 class="heading-lg">Your field picture</h2>
          <span class="status-pill">${escapeHtml(summary.stage?.crop_day != null ? `Day ${summary.stage.crop_day}` : 'New field')}</span>
        </div>
        <div class="diagram-box">${renderFieldDiagramSvg(summary)}</div>
        <p class="meta-text">Shows your crop, roots, water level in soil, and field sticks.</p>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="heading-lg">Soil water graph</h2>
          <div class="chart-legend">
            <span class="legend-item"><span class="legend-dot" style="background:var(--water-700);"></span>Top soil</span>
            <span class="legend-item"><span class="legend-dot" style="background:var(--brand-600);"></span>Deep soil</span>
          </div>
        </div>
        <div class="chart-box">${renderMoistureChartSvg(readingsHistory)}</div>
        <p class="meta-text">Blue line is near the top soil. Green line is deep near the roots.</p>
      </div>
    </section>

    <details class="details-card">
      <summary>More details &amp; setup (${(summary.alerts || []).length} alerts)</summary>
      <div class="details-inner">
        <div>
          <h3 class="heading-md">${escapeHtml(t('today.alertsHeading'))}</h3>
          <div class="row-list" style="margin-top:8px;">${alertsHtml}</div>
        </div>

        <div>
          <h3 class="heading-md">Your KrishiSense hardware diagram</h3>
          <div class="diagram-box" style="margin-top:8px;">${renderHardwareStackSvg(summary)}</div>
        </div>

        <div>
          <h3 class="heading-md">${escapeHtml(t('today.readinessHeading'))}</h3>
          <div class="row-list" style="margin-top:8px;">${readinessEntries}</div>
        </div>

        <div class="action-row">
          ${!summary.season ? `<button type="button" class="btn btn-primary" id="td-start-season">${escapeHtml(t('common.startSeason'))}</button>` : ''}
          <button type="button" class="btn btn-outline" id="td-pump">${escapeHtml(t('actions.configurePump'))}</button>
          <button type="button" class="btn btn-outline" id="td-balance">${escapeHtml(t('actions.setStartingBalance'))}</button>
          <button type="button" class="btn btn-outline" id="td-settings-wx">${escapeHtml(t('actions.farmSettings'))}</button>
        </div>

        <p class="meta-text">${escapeHtml(t('today.evidenceTime'))}: ${escapeHtml(fmtDateTime(sync.last_measurement_at || summary.generated_at))} · ${escapeHtml(t('today.ruleVersion'))}: ${escapeHtml(summary.rule_version)}</p>
      </div>
    </details>
  `;

  container.querySelector('#td-record-irr').addEventListener('click', () => actions.recordIrrigation());
  container.querySelector('#td-log-rain').addEventListener('click', () => actions.recordRain());
  container.querySelector('#td-pump').addEventListener('click', () => actions.configurePump());
  container.querySelector('#td-balance').addEventListener('click', () => actions.setStartingBalance());
  container.querySelector('#td-settings-wx').addEventListener('click', () => actions.farmSettings());
  container.querySelector('#td-refresh-wx').addEventListener('click', () => actions.refreshWeather());
  container.querySelector('#td-use-loc').addEventListener('click', () => actions.useMyLocation());
  const ssBtn = container.querySelector('#td-start-season');
  if (ssBtn) ssBtn.addEventListener('click', () => actions.startSeason());

  container.querySelector('#td-why').addEventListener('click', () => {
    const details = (summary.reason_codes || []).map((r) => `<li>${escapeHtml(reasonText(r))}</li>`).join('');
    actions.showWhyDialog(headline, `<ul>${details}</ul>`);
  });

  container.querySelector('#td-read').addEventListener('click', () => {
    const res = readAloudText(`${summary.field_name}. ${questionHeading()} ${headline}. ${primaryReason}`);
    if (!res.ok) onNotify('warn', res.message);
  });

  container.querySelectorAll('[data-alert-ack]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiRequest(`/alerts/${btn.getAttribute('data-alert-ack')}/responses`, { method: 'POST', body: { response_type: 'acknowledge' } });
        await onAlertUpdated('Saved.');
      } catch (err) {
        onNotify('error', err.message);
      }
    });
  });

  container.querySelectorAll('[data-alert-remind]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiRequest(`/alerts/${btn.getAttribute('data-alert-remind')}/responses`, { method: 'POST', body: { response_type: 'remind_later' } });
        await onAlertUpdated('Will remind you later.');
      } catch (err) {
        onNotify('error', err.message);
      }
    });
  });

  container.querySelectorAll('[data-alert-cannot]').forEach((btn) => {
    btn.addEventListener('click', () => actions.cannotIrrigate(btn.getAttribute('data-alert-cannot')));
  });
}
