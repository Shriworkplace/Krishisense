import { escapeHtml, fmtDateTime } from '../data/format.js';
import { t } from '../locales/index.js';

export function renderSensorsScreen(container, { summary, actions }) {
  if (!summary) {
    container.innerHTML = `<div class="card"><p class="body-muted">${escapeHtml(t('common.loading'))}</p></div>`;
    return;
  }

  const device = summary.device;
  const readings = summary.readings || [];
  const contacts = summary.contact_tests || [];

  container.innerHTML = `
    <div class="screen-grid screen-grid--two">
      <div class="screen-col">
        <section class="card">
          <div class="card-header">
            <h1 class="heading-xl">Field sensors</h1>
            <button type="button" class="btn btn-primary" id="sn-pair">${escapeHtml(t('actions.pairDevice'))}</button>
          </div>

          ${device ? `
            <div class="metric-grid">
              <div class="metric-tile">
                <span class="metric-label">Device identifier</span>
                <span class="metric-value">${escapeHtml(device.device_uid)}</span>
              </div>
              <div class="metric-tile">
                <span class="metric-label">Health status</span>
                <span class="metric-value">${escapeHtml(summary.evidence?.device_stale ? 'Overdue' : 'Reporting')}</span>
              </div>
              <div class="metric-tile">
                <span class="metric-label">Last upload</span>
                <span class="metric-value">${escapeHtml(fmtDateTime(device.last_seen_at))}</span>
              </div>
              <div class="metric-tile">
                <span class="metric-label">Clock status</span>
                <span class="metric-value">${escapeHtml(device.last_clock_status || 'Unknown')}</span>
              </div>
              <div class="metric-tile">
                <span class="metric-label">Firmware</span>
                <span class="metric-value">${escapeHtml(device.firmware_version || 'Unknown')}</span>
              </div>
              <div class="metric-tile">
                <span class="metric-label">Upload backlog</span>
                <span class="metric-value">${escapeHtml(device.queue_depth !== null && device.queue_depth !== undefined ? String(device.queue_depth) : 'Unavailable')}</span>
              </div>
            </div>
          ` : `
            <div class="empty-state">
              <p>${escapeHtml(t('today.noDevice'))}</p>
              <p class="meta-text">Pair an ESP32 controller using a one-time registration code to stream calibrated moisture probes and contact diagnostics.</p>
            </div>
          `}
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="heading-lg">Latest channel values</h2>
            <button type="button" class="btn btn-outline" id="sn-manual">${escapeHtml(t('actions.recordObservation'))}</button>
          </div>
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
                    <span>Source: ${escapeHtml(r.source)}</span>
                    <span>Time: ${escapeHtml(fmtDateTime(r.observed_at))}</span>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : `<div class="empty-state"><p>No sensor readings recorded yet. Raw ADC counts are never shown as percentages.</p></div>`}
        </section>
      </div>

      <div class="screen-col">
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
                  ${c.verdict !== 'good_contact' ? `<p class="meta-text">Inspect soil contact around this probe and run a fresh contact check. Acknowledging an alert does not restore probe trust.</p>` : ''}
                </div>
              `).join('')}
            </div>
          ` : `<div class="empty-state"><p>No probe contact checks reported yet. Untested probes cannot run automatic moisture correction.</p></div>`}
        </section>
      </div>
    </div>
  `;

  container.querySelector('#sn-pair').addEventListener('click', () => actions.pairDevice());
  container.querySelector('#sn-manual').addEventListener('click', () => actions.recordObservation());
}
