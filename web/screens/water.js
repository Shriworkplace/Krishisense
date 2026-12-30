import {
  renderFieldDiagramSvg,
  renderIrrigationHistoryChartSvg,
  renderRainBarChartSvg,
  renderSeasonCompareChartSvg,
} from '../data/diagrams.js';
import { escapeHtml, fmtDate, fmtWithUnit } from '../data/format.js';
import { t } from '../locales/index.js';

export function renderWaterScreen(container, { summary, plan, history, compare, actions }) {
  if (!summary) {
    container.innerHTML = `<div class="card"><p class="body-muted">${escapeHtml(t('common.loading'))}</p></div>`;
    return;
  }
  const ws = summary.water_summary || {};
  const pct = ws.water_remaining_pct !== null && ws.water_remaining_pct !== undefined
    ? Math.max(0, Math.min(100, Number(ws.water_remaining_pct)))
    : null;

  const planRows = (plan?.days || []).length
    ? plan.days
        .map((d) => {
          const tempText = d.forecast_available && d.temp_min_c !== null
            ? `${d.temp_min_c} to ${d.temp_max_c} ${t('units.c')}`
            : 'Forecast unavailable';
          const rainText = d.forecast_available && d.precip_sum_mm !== null
            ? `${d.precip_sum_mm} ${t('units.mm')} (${d.precip_probability_max_pct ?? '?'} ${t('units.pct')} highest hourly chance)`
            : 'Forecast unavailable';
          const tasksText = (d.proposed_tasks || []).length
            ? d.proposed_tasks.join(', ').replaceAll('_', ' ')
            : 'No task proposed';
          return `
            <div class="data-row">
              <div class="data-row-head">
                <span class="heading-md">${escapeHtml(fmtDate(d.date))}</span>
                <span class="status-pill ${d.forecast_available ? 'status-pill--water' : 'status-pill--warn'}">Provisional</span>
              </div>
              <div class="data-row-details">
                <span>Temperature: ${escapeHtml(tempText)}</span>
                <span>Rain: ${escapeHtml(rainText)}</span>
                <span>Task: ${escapeHtml(tasksText)}</span>
              </div>
            </div>
          `;
        })
        .join('')
    : `<div class="empty-state"><p>${escapeHtml(t('today.noForecast'))}</p></div>`;

  const compareRows = (compare?.seasons || []).length
    ? compare.seasons
        .map((s) => `
          <div class="data-row">
            <div class="data-row-head">
              <span class="heading-md">${escapeHtml(s.crop_name)} (${escapeHtml(s.sowing_date)})</span>
              <span class="status-pill">${escapeHtml(s.status)}</span>
            </div>
            <div class="data-row-details">
              <span>Irrigations: ${escapeHtml(s.irrigation_count)}</span>
              <span>Total volume: ${escapeHtml(fmtWithUnit(s.total_litres, 'l', 0))}</span>
              <span>Pump time: ${escapeHtml(fmtWithUnit(s.total_pump_hours, 'hr', 2))}</span>
              <span>Observed rain: ${escapeHtml(s.total_observed_rain_mm !== null ? fmtWithUnit(s.total_observed_rain_mm, 'mm', 1) : 'Not recorded')}</span>
            </div>
          </div>
        `)
        .join('')
    : `<div class="empty-state"><p>${escapeHtml(t('common.none'))}</p></div>`;

  container.innerHTML = `
    <section class="vis-grid">
      <div class="card">
        <div class="card-header">
          <h1 class="heading-xl">Water in your soil</h1>
          <span class="status-pill status-pill--water">${escapeHtml(summary.field_name)}</span>
        </div>
        <div class="diagram-box">${renderFieldDiagramSvg(summary)}</div>
      </div>

      <div class="card">
        <h2 class="heading-lg">Water balance summary</h2>
        ${pct !== null ? `
          <div>
            <div class="balance-bar-track" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Available root zone water">
              <div class="balance-bar-fill" style="width:${pct}%"></div>
            </div>
            <p class="body-muted">${escapeHtml(fmtWithUnit(ws.water_remaining_mm, 'mm', 1))} remaining (${pct.toFixed(0)} ${escapeHtml(t('units.pct'))})</p>
          </div>
        ` : `<div class="empty-state"><p>Root zone balance awaits approved soil limits, crop profile, and starting shortage.</p></div>`}

        <div class="metric-grid">
          <div class="metric-tile">
            <span class="metric-label">Current shortage</span>
            <span class="metric-value">${escapeHtml(ws.shortage_mm !== null && ws.shortage_mm !== undefined ? fmtWithUnit(ws.shortage_mm, 'mm', 1) : t('common.notAvailable'))}</span>
          </div>
          <div class="metric-tile">
            <span class="metric-label">Net refill depth</span>
            <span class="metric-value">${escapeHtml(ws.net_refill_mm !== null && ws.net_refill_mm !== undefined ? fmtWithUnit(ws.net_refill_mm, 'mm', 1) : t('common.notAvailable'))}</span>
          </div>
          <div class="metric-tile">
            <span class="metric-label">Gross applied depth</span>
            <span class="metric-value">${escapeHtml(ws.gross_applied_mm !== null && ws.gross_applied_mm !== undefined ? fmtWithUnit(ws.gross_applied_mm, 'mm', 1) : t('common.notAvailable'))}</span>
          </div>
          <div class="metric-tile">
            <span class="metric-label">Volume per acre</span>
            <span class="metric-value">${escapeHtml(ws.cubic_metres_per_acre !== null && ws.cubic_metres_per_acre !== undefined ? fmtWithUnit(ws.cubic_metres_per_acre, 'm3PerAcre', 1) : t('common.notAvailable'))}</span>
          </div>
        </div>

        <div class="action-row">
          <button type="button" class="btn btn-water" id="wt-irr">${escapeHtml(t('actions.recordIrrigation'))}</button>
          <button type="button" class="btn btn-outline" id="wt-rain">${escapeHtml(t('actions.recordRain'))}</button>
          <button type="button" class="btn btn-outline" id="wt-pump">${escapeHtml(t('actions.configurePump'))}</button>
        </div>
      </div>
    </section>

    <section class="vis-grid">
      <div class="card">
        <h2 class="heading-lg">Water you gave (litres)</h2>
        <div class="chart-box-sm">${renderIrrigationHistoryChartSvg(history?.irrigations)}</div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="heading-lg">Season comparison</h2>
          <div class="chart-legend">
            <span class="legend-item"><span class="legend-dot" style="background:var(--water-700);"></span>Irrigation (kL)</span>
            <span class="legend-item"><span class="legend-dot" style="background:var(--brand-600);"></span>Rain (mm)</span>
          </div>
        </div>
        <div class="chart-box-sm">${renderSeasonCompareChartSvg(compare?.seasons)}</div>
        <div class="row-list">${compareRows}</div>
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <h2 class="heading-lg">Rain coming next 7 days</h2>
        <button type="button" class="btn btn-outline" id="wt-refresh-wx">${escapeHtml(t('actions.refreshWeather'))}</button>
      </div>
      <div class="chart-box-sm">${renderRainBarChartSvg(plan?.days)}</div>
      <div class="row-list">${planRows}</div>
    </section>
  `;

  container.querySelector('#wt-irr').addEventListener('click', () => actions.recordIrrigation());
  container.querySelector('#wt-rain').addEventListener('click', () => actions.recordRain());
  container.querySelector('#wt-pump').addEventListener('click', () => actions.configurePump());
  container.querySelector('#wt-refresh-wx').addEventListener('click', () => actions.refreshWeather());
}
