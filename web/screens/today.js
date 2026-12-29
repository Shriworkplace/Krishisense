import { apiRequest } from '../data/api.js';
import { decisionBadgeLabel, escapeHtml, fmtDate, fmtDateTime, fmtWithUnit, reasonText } from '../data/format.js';
import { readAloudText } from '../data/speech.js';
import { t } from '../locales/index.js';

export function renderTodayScreen(container, { summary, isOfflineSnapshot, actions, onAlertUpdated, onNotify }) {
  if (!summary) {
    container.innerHTML = `<div class="card"><p class="body-muted">${escapeHtml(t('common.loading'))}</p></div>`;
    return;
  }

  const code = summary.decision_code || 'check_the_field';
  const headline = decisionBadgeLabel(code);
  const primaryReasonCode = (summary.reason_codes && summary.reason_codes[0]) || 'controller_not_paired';
  const primaryReason = reasonText(primaryReasonCode);
  const ws = summary.water_summary || {};
  const sync = summary.sync_status || {};
  const cropLabel = summary.season ? `${summary.season.crop_name}${summary.season.variety ? ` (${summary.season.variety})` : ''}` : t('common.none');
  const sourceLabel = summary.decision_source === 'esp32_controller' ? t('today.controllerSource') : t('today.serverStatusSource');
  const linkLabel = t(`linkStatus.${sync.farm_link_status || 'no_controller'}`);
  const linkClass =
    sync.farm_link_status === 'synced'
      ? 'status-pill--ok'
      : sync.farm_link_status === 'farm_connection_lost'
      ? 'status-pill--alert'
      : 'status-pill--warn';

  const alertsHtml = (summary.alerts || []).length
    ? summary.alerts
        .map((a) => {
          const cls = a.priority >= 85 ? 'alert-item' : a.priority >= 65 ? 'alert-item alert-item--warn' : 'alert-item alert-item--info';
          return `
            <div class="${cls}">
              <div class="data-row-head">
                <span class="heading-md">${escapeHtml(a.condition_text)}</span>
                <span class="status-pill">${escapeHtml(a.status)}</span>
              </div>
              <div class="meta-text">${escapeHtml(fmtDateTime(a.first_seen_at))}</div>
              <div class="action-row">
                <button type="button" class="btn btn-surface" data-alert-ack="${escapeHtml(a.id)}">${escapeHtml(t('actions.acknowledge'))}</button>
                <button type="button" class="btn btn-outline" data-alert-remind="${escapeHtml(a.id)}">${escapeHtml(t('actions.remindLater'))}</button>
                <button type="button" class="btn btn-outline" data-alert-cannot="${escapeHtml(a.id)}">${escapeHtml(t('actions.cannotIrrigate'))}</button>
              </div>
            </div>
          `;
        })
        .join('')
    : `<p class="body-muted">${escapeHtml(t('today.noAlerts'))}</p>`;

  const showQuantities = ws.litres_required !== null && ws.litres_required !== undefined;
  const forecast = summary.forecast || { status: 'unavailable', days: [] };
  const todayFx = forecast.days && forecast.days.length ? forecast.days[0] : null;

  const readinessEntries = Object.entries(summary.readiness || {}).map(([key, val]) => {
    const labelMap = {
      monitoring: 'Monitoring',
      water_advice: 'Water advice',
      pump_duration: 'Pump duration',
      fertilizer_planning: 'Fertilizer planning',
    };
    const missingText = (val.missing || []).map((m) => m.replaceAll('_', ' ')).join(', ');
    return `
      <div class="readiness-item">
        <div>
          <div class="heading-md">${escapeHtml(labelMap[key] || key)}</div>
          <div class="meta-text">${val.ready ? 'All required inputs recorded' : `Missing: ${escapeHtml(missingText || 'details')}`}</div>
        </div>
        <span class="status-pill ${val.ready ? 'status-pill--ok' : 'status-pill--warn'}">${val.ready ? 'Ready' : 'Needs setup'}</span>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="screen-grid screen-grid--two">
      <div class="screen-col">
        <section class="decision-card decision-card--${escapeHtml(code)}" aria-label="Today decision">
          <div class="card-header">
            <div class="decision-badge">${escapeHtml(summary.field_name)} — ${escapeHtml(cropLabel)}</div>
            <span class="status-pill ${linkClass}">${escapeHtml(linkLabel)}</span>
          </div>
          <h1 class="heading-2xl">${escapeHtml(headline)}</h1>
          <p class="body-text">${escapeHtml(primaryReason)}</p>
          <p class="meta-text">${summary.decision_source === 'esp32_controller' ? `<span class="status-pill status-pill--plum">${escapeHtml(sourceLabel)}</span>` : escapeHtml(sourceLabel)}</p>

          ${isOfflineSnapshot ? `<div class="banner banner--warn">${escapeHtml(t('common.offline'))}</div>` : ''}
          ${sync.pending_controller_changes > 0 && summary.device ? `<div class="banner banner--warn">${escapeHtml(t('today.waitingForControllerBanner', { count: sync.pending_controller_changes }))}</div>` : ''}

          ${showQuantities ? `
            <div class="metric-grid">
              <div class="metric-tile">
                <span class="metric-label">Gross water needed</span>
                <span class="metric-value">${escapeHtml(fmtWithUnit(ws.litres_required, 'l', 0))}</span>
              </div>
              <div class="metric-tile">
                <span class="metric-label">Pump duration</span>
                <span class="metric-value">${escapeHtml(ws.pump_hours !== null ? fmtWithUnit(ws.pump_hours, 'hr', 2) : t('common.notAvailable'))}</span>
              </div>
            </div>
          ` : ''}

          <div class="decision-meta-row">
            <span>${escapeHtml(t('today.evidenceTime'))}: ${escapeHtml(fmtDateTime(sync.last_measurement_at || summary.generated_at))}</span>
            <span>${escapeHtml(t('common.lastUpdated', { time: fmtDateTime(sync.last_controller_sync_at) }))}</span>
            <span>${escapeHtml(t('today.ruleVersion'))}: ${escapeHtml(summary.rule_version)}</span>
          </div>

          <div class="action-row">
            <button type="button" class="btn btn-water" id="td-record-irr">${escapeHtml(t('actions.recordIrrigation'))}</button>
            <button type="button" class="btn btn-surface" id="td-why">${escapeHtml(t('actions.whyAdvice'))}</button>
            <button type="button" class="btn btn-outline" id="td-read">${escapeHtml(t('actions.readAloud'))}</button>
          </div>
          <p class="meta-text">${escapeHtml(t('today.manualPumpNote'))}</p>
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="heading-lg">${escapeHtml(t('today.alertsHeading'))}</h2>
            <span class="status-pill ${(summary.alerts || []).length ? 'status-pill--alert' : 'status-pill--ok'}">${(summary.alerts || []).length} open</span>
          </div>
          <div class="row-list">${alertsHtml}</div>
        </section>
      </div>

      <div class="screen-col">
        <section class="card">
          <div class="card-header">
            <h2 class="heading-lg">${escapeHtml(t('today.waterSnapshotHeading'))}</h2>
            <button type="button" class="btn btn-outline" id="td-log-rain">${escapeHtml(t('actions.recordRain'))}</button>
          </div>
          <div class="metric-grid">
            <div class="metric-tile">
              <span class="metric-label">Water remaining</span>
              <span class="metric-value">${escapeHtml(ws.water_remaining_mm !== null && ws.water_remaining_mm !== undefined ? fmtWithUnit(ws.water_remaining_mm, 'mm', 1) : t('common.notAvailable'))}</span>
            </div>
            <div class="metric-tile">
              <span class="metric-label">Current shortage</span>
              <span class="metric-value">${escapeHtml(ws.shortage_mm !== null && ws.shortage_mm !== undefined ? fmtWithUnit(ws.shortage_mm, 'mm', 1) : t('common.notAvailable'))}</span>
            </div>
            <div class="metric-tile">
              <span class="metric-label">Crop age</span>
              <span class="metric-value">${escapeHtml(summary.stage && summary.stage.crop_day !== null ? `Day ${summary.stage.crop_day}` : t('common.notAvailable'))}</span>
            </div>
            <div class="metric-tile">
              <span class="metric-label">Field controller</span>
              <span class="metric-value">${escapeHtml(linkLabel)}</span>
            </div>
          </div>
          ${sync.local_access_url ? `<p class="meta-text">At farm local address: <a href="${escapeHtml(sync.local_access_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(sync.local_access_url)}</a></p>` : ''}
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="heading-lg">${escapeHtml(t('today.forecastHeading'))}</h2>
            <button type="button" class="btn btn-outline" id="td-refresh-wx">${escapeHtml(t('actions.refreshWeather'))}</button>
          </div>
          ${todayFx ? `
            <div class="data-row">
              <div class="data-row-head">
                <span class="heading-md">${escapeHtml(fmtDate(todayFx.valid_date))}</span>
                <span class="status-pill ${forecast.status === 'fresh' ? 'status-pill--ok' : 'status-pill--warn'}">${escapeHtml(forecast.status)}</span>
              </div>
              <div class="data-row-details">
                <span>Temperature: ${escapeHtml(todayFx.temp_min_c)} to ${escapeHtml(todayFx.temp_max_c)} ${escapeHtml(t('units.c'))}</span>
                <span>Highest hourly rain chance: ${escapeHtml(todayFx.precip_probability_max_pct)} ${escapeHtml(t('units.pct'))}</span>
                <span>Expected rain: ${escapeHtml(todayFx.precip_sum_mm)} ${escapeHtml(t('units.mm'))}</span>
              </div>
              <div class="meta-text">${escapeHtml(forecast.attribution || '')}</div>
            </div>
            ${forecast.status === 'expired' ? `<div class="banner banner--warn">${escapeHtml(t('today.forecastExpired'))}</div>` : ''}
          ` : `<div class="empty-state"><p>${escapeHtml(t('today.noForecast'))}</p></div>`}
        </section>

        <section class="card">
          <h2 class="heading-lg">${escapeHtml(t('today.readinessHeading'))}</h2>
          <div class="row-list">${readinessEntries}</div>
          <div class="action-row">
            ${!summary.season ? `<button type="button" class="btn btn-primary" id="td-start-season">${escapeHtml(t('common.startSeason'))}</button>` : ''}
            <button type="button" class="btn btn-outline" id="td-pump">${escapeHtml(t('actions.configurePump'))}</button>
            <button type="button" class="btn btn-outline" id="td-balance">${escapeHtml(t('actions.setStartingBalance'))}</button>
            <button type="button" class="btn btn-outline" id="td-settings">${escapeHtml(t('actions.farmSettings'))}</button>
          </div>
        </section>
      </div>
    </div>
  `;

  container.querySelector('#td-record-irr').addEventListener('click', () => actions.recordIrrigation());
  container.querySelector('#td-log-rain').addEventListener('click', () => actions.recordRain());
  container.querySelector('#td-pump').addEventListener('click', () => actions.configurePump());
  container.querySelector('#td-balance').addEventListener('click', () => actions.setStartingBalance());
  container.querySelector('#td-settings').addEventListener('click', () => actions.farmSettings());
  container.querySelector('#td-refresh-wx').addEventListener('click', () => actions.refreshWeather());
  const ssBtn = container.querySelector('#td-start-season');
  if (ssBtn) ssBtn.addEventListener('click', () => actions.startSeason());

  container.querySelector('#td-why').addEventListener('click', () => {
    const details = (summary.reason_codes || []).map((r) => `<li>${escapeHtml(reasonText(r))}</li>`).join('');
    actions.showWhyDialog(headline, `<ul>${details}</ul><p class="meta-text">Source: ${escapeHtml(sourceLabel)}. Rule version: ${escapeHtml(summary.rule_version)}.</p>`);
  });

  container.querySelector('#td-read').addEventListener('click', () => {
    const res = readAloudText(`${summary.field_name}. ${headline}. ${primaryReason}`);
    if (!res.ok) onNotify('warn', res.message);
  });

  container.querySelectorAll('[data-alert-ack]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiRequest(`/alerts/${btn.getAttribute('data-alert-ack')}/responses`, { method: 'POST', body: { response_type: 'acknowledge' } });
        await onAlertUpdated('Alert acknowledged.');
      } catch (err) {
        onNotify('error', err.message);
      }
    });
  });

  container.querySelectorAll('[data-alert-remind]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiRequest(`/alerts/${btn.getAttribute('data-alert-remind')}/responses`, { method: 'POST', body: { response_type: 'remind_later' } });
        await onAlertUpdated('Reminder deferred.');
      } catch (err) {
        onNotify('error', err.message);
      }
    });
  });

  container.querySelectorAll('[data-alert-cannot]').forEach((btn) => {
    btn.addEventListener('click', () => actions.cannotIrrigate(btn.getAttribute('data-alert-cannot')));
  });
}
