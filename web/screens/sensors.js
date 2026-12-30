import { renderHardwareStackSvg, renderMoistureChartSvg, renderSparklineSvg } from '../data/diagrams.js';
import { escapeHtml, fmtDateTime } from '../data/format.js';
import { t } from '../locales/index.js';

export function renderSensorsScreen(container, { summary, readingsHistory, actions }) {
  if (!summary) {
    container.innerHTML = `<div class="card"><p class="body-muted">${escapeHtml(t('common.loading'))}</p></div>`;
    return;
  }

  const device = summary.device;
  const readings = summary.readings || [];
  const contacts = summary.contact_tests || [];

  // Group history by channel for sparkline tiles
  const byChannel = {};
  (readingsHistory || []).slice().sort((a, b) => String(a.observed_at).localeCompare(String(b.observed_at))).forEach((r) => {
    if (r.value == null) return;
    if (!byChannel[r.channel]) byChannel[r.channel] = [];
    byChannel[r.channel].push(r);
  });

  const sparkTiles = Object.entries(byChannel).map(([ch, arr]) => {
    const vals = arr.map((x) => Number(x.value)).filter(Number.isFinite);
    const last = arr[arr.length - 1];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const col = ch.includes('45') ? 'var(--brand-600)' : ch.includes('temp') ? 'var(--amber-700)' : 'var(--water-700)';
    return `
      <div class="metric-tile">
        <span class="metric-label">${escapeHtml(ch)}${last.depth_cm ? ` (${escapeHtml(last.depth_cm)} cm)` : ''}</span>
        <span class="metric-value">${escapeHtml(last.value)} ${escapeHtml(last.unit)}</span>
        ${renderSparklineSvg(vals, col)}
        <span class="meta-text">Low ${min.toFixed(2)} · High ${max.toFixed(2)}</span>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <section class="vis-grid">
      <div class="card">
        <div class="card-header">
          <h1 class="heading-xl">Your field box (KrishiSense hardware)</h1>
          <button type="button" class="btn btn-primary" id="sn-pair">${escapeHtml(t('actions.pairDevice'))}</button>
        </div>
        <div class="diagram-box">${renderHardwareStackSvg(summary)}</div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="heading-lg">Soil moisture trend</h2>
          <div class="chart-legend">
            <span class="legend-item"><span class="legend-dot" style="background:var(--water-700);"></span>15 cm</span>
            <span class="legend-item"><span class="legend-dot" style="background:var(--brand-600);"></span>45 cm</span>
          </div>
        </div>
        <div class="chart-box">${renderMoistureChartSvg(readingsHistory)}</div>
        ${device ? `
          <div class="metric-grid">
            <div class="metric-tile">
              <span class="metric-label">Hardware ID</span>
              <span class="metric-value">${escapeHtml(device.device_uid)}</span>
            </div>
            <div class="metric-tile">
              <span class="metric-label">Health status</span>
              <span class="metric-value">${escapeHtml(summary.sync_status?.farm_link_lost ? 'Overdue' : 'Reporting')}</span>
            </div>
            <div class="metric-tile">
              <span class="metric-label">Last upload</span>
              <span class="metric-value">${escapeHtml(fmtDateTime(device.last_seen_at))}</span>
            </div>
            <div class="metric-tile">
              <span class="metric-label">Clock status</span>
              <span class="metric-value">${escapeHtml(device.last_clock_status || 'Unknown')}</span>
            </div>
          </div>
        ` : `
          <div class="empty-state">
            <p>${escapeHtml(t('today.noDevice'))}</p>
            <p class="meta-text">Pair your KrishiSense hardware using a one-time code to stream live calibrated moisture probes and contact checks.</p>
          </div>
        `}
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <h2 class="heading-lg">Soil water readings</h2>
        <button type="button" class="btn btn-outline" id="sn-manual">${escapeHtml(t('actions.recordObservation'))}</button>
      </div>
      ${sparkTiles ? `<div class="metric-grid">${sparkTiles}</div>` : `<div class="empty-state"><p>No sensor readings recorded yet. Sparklines appear automatically once readings sync.</p></div>`}
    </section>

    <div class="screen-grid screen-grid--two">
      <section class="card">
        <h2 class="heading-lg">Latest channel values</h2>
        ${readings.length ? `
          <div class="row-list">
            ${readings.map((r) => `
              <div class="data-row">
                <div class="data-row-head">
                  <span class="heading-md">${escapeHtml(r.channel)}${r.depth_cm ? ` (${escapeHtml(r.depth_cm)} ${escapeHtml(t('units.cm'))})` : ''}</span>
                  <span class="status-pill ${r.quality === 'valid' ? 'status-pill--ok' : 'status-pill--warn'}">${escapeHtml(r.quality)}</span>
                </div>
                <div class="data-row-details">
                  <span>Value: ${escapeHtml(r.value !== null && r.value !== undefined ? `${r.value} ${r.unit}` : 'Unavailable')}</span>
                  <span>Time: ${escapeHtml(fmtDateTime(r.observed_at))}</span>
                </div>
              </div>
            `).join('')}
          </div>
        ` : `<div class="empty-state"><p>No readings yet.</p></div>`}
      </section>

      <section class="card">
        <h2 class="heading-lg">Probe contact checks</h2>
        ${contacts.length ? `
          <div class="row-list">
            ${contacts.map((c) => `
              <div class="data-row">
                <div class="data-row-head">
                  <span class="heading-md">${escapeHtml(c.channel)}</span>
                  <span class="status-pill ${c.verdict === 'good_contact' ? 'status-pill--ok' : c.verdict === 'untested' ? 'status-pill--warn' : 'status-pill--alert'}">${escapeHtml(c.verdict.replaceAll('_', ' '))}</span>
                </div>
                <div class="data-row-details">
                  <span>Tested: ${escapeHtml(fmtDateTime(c.tested_at))}</span>
                  <span>Heat rise: ${escapeHtml(c.heat_rise_c !== null ? `${c.heat_rise_c} ${t('units.c')}` : 'Unavailable')}</span>
                </div>
              </div>
            `).join('')}
          </div>
        ` : `<div class="empty-state"><p>No probe contact checks reported yet.</p></div>`}
      </section>
    </div>
  `;

  container.querySelector('#sn-pair').addEventListener('click', () => actions.pairDevice());
  container.querySelector('#sn-manual').addEventListener('click', () => actions.recordObservation());
}
