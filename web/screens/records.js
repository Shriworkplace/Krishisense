import { apiRequest } from '../data/api.js';
import { renderRecordsActivityChartSvg } from '../data/diagrams.js';
import { escapeHtml, fmtDate, fmtWithUnit } from '../data/format.js';
import { t } from '../locales/index.js';

export function renderRecordsScreen(container, { summary, history, actions, onRefresh, onNotify }) {
  if (!summary) {
    container.innerHTML = `<div class="card"><p class="body-muted">${escapeHtml(t('common.loading'))}</p></div>`;
    return;
  }

  const syncLabel = (status) => {
    if (status === 'applied_by_controller') return 'Applied by hardware';
    if (status === 'waiting_for_controller') return 'Waiting for hardware';
    if (status === 'conflict') return 'Needs review';
    return status || '';
  };

  const irrs = history?.irrigations || [];
  const rains = history?.rain_observations || [];
  const apps = history?.applications || [];
  const stages = history?.stage_observations || [];

  const mergedEvents = [
    ...irrs.map((x) => ({
      date: x.local_date,
      kind: 'Irrigation',
      summary: `${x.volume_l !== null ? fmtWithUnit(x.volume_l, 'l', 0) : 'Duration only'} (${x.measurement_method.replaceAll('_', ' ')})`,
      badge: syncLabel(x.controller_sync_status),
      note: x.notes || '',
    })),
    ...rains.map((x) => ({
      date: x.local_date,
      kind: 'Rain',
      summary: `${fmtWithUnit(x.amount_mm, 'mm', 1)}${x.is_confirmed_zero ? ' (confirmed zero)' : ''}`,
      badge: syncLabel(x.controller_sync_status),
      note: x.notes || '',
    })),
    ...apps.map((x) => ({
      date: x.applied_date,
      kind: 'Fertilizer',
      summary: `${x.product_name}: ${fmtWithUnit(x.amount_kg, 'kg', 2)}`,
      badge: syncLabel(x.controller_sync_status),
      note: x.notes || '',
    })),
    ...stages.map((x) => ({
      date: x.observed_date,
      kind: 'Crop stage',
      summary: x.observed_stage,
      badge: syncLabel(x.controller_sync_status),
      note: x.notes || '',
    })),
  ].sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  container.innerHTML = `
    <section class="card">
      <div class="card-header">
        <h1 class="heading-xl">Your farm diary</h1>
        <span class="status-pill">${mergedEvents.length} total entries</span>
      </div>
      <div class="chart-box-sm">${renderRecordsActivityChartSvg(history)}</div>
    </section>

    <div class="screen-grid screen-grid--two">
      <section class="card">
        <h2 class="heading-lg">Past notes</h2>
        ${mergedEvents.length ? `
          <div class="row-list">
            ${mergedEvents.map((ev) => `
              <div class="data-row">
                <div class="data-row-head">
                  <span class="heading-md">${escapeHtml(ev.kind)} — ${escapeHtml(fmtDate(ev.date))}</span>
                  <span class="status-pill ${ev.badge === 'Applied by hardware' ? 'status-pill--ok' : 'status-pill--warn'}">${escapeHtml(ev.badge)}</span>
                </div>
                <div class="body-text">${escapeHtml(ev.summary)}</div>
                ${ev.note ? `<div class="meta-text">${escapeHtml(ev.note)}</div>` : ''}
              </div>
            `).join('')}
          </div>
        ` : `<div class="empty-state"><p>${escapeHtml(t('common.none'))}</p></div>`}
      </section>

      <div class="screen-col">
        <section class="card">
          <h2 class="heading-lg">Plot and farm controls</h2>
          <div class="action-row">
            <button type="button" class="btn btn-primary" id="rc-add-plot">${escapeHtml(t('common.addField'))}</button>
            <button type="button" class="btn btn-outline" id="rc-settings">${escapeHtml(t('actions.farmSettings'))}</button>
          </div>
        </section>

        <section class="card">
          <h2 class="heading-lg">Import daily CSV</h2>
          <p class="meta-text">Required header order: <code>date,minimum_air_temperature_c,maximum_air_temperature_c,rain_mm,irrigation_mm,soil_moisture_m3_per_m3</code></p>
          <div id="csv-feedback"></div>
          <form id="csv-import-form" class="form-stack">
            <div class="field-group">
              <label class="field-label" for="csv-text">Paste CSV content</label>
              <textarea id="csv-text" name="csv_text" class="textarea" required></textarea>
            </div>
            <div class="form-grid">
              <div class="field-group">
                <label class="field-label" for="csv-depth">Probe depth (${escapeHtml(t('units.cm'))}, ${escapeHtml(t('common.optional'))})</label>
                <input id="csv-depth" name="probe_depth_cm" class="input tabular" type="number" step="1" min="1" inputmode="decimal">
              </div>
              <div class="field-group">
                <label class="field-label" for="csv-basis">Irrigation depth basis</label>
                <select id="csv-basis" name="irrigation_basis" class="select">
                  <option value="unknown">Unknown (save as history)</option>
                  <option value="gross">Gross applied depth</option>
                  <option value="net">Net root-zone depth</option>
                </select>
              </div>
            </div>
            <button type="submit" class="btn btn-primary">${escapeHtml(t('actions.validateCsv'))}</button>
          </form>
          <div id="csv-preview"></div>
        </section>

        <section class="card">
          <h2 class="heading-lg">Export CSV</h2>
          <div class="action-row">
            <a class="btn btn-outline" href="/api/v1/zones/${escapeHtml(summary.zone_id)}/export?dataset=irrigations" download>Irrigations CSV</a>
            <a class="btn btn-outline" href="/api/v1/zones/${escapeHtml(summary.zone_id)}/export?dataset=rain" download>Rain CSV</a>
            <a class="btn btn-outline" href="/api/v1/zones/${escapeHtml(summary.zone_id)}/export?dataset=applications" download>Fertilizer CSV</a>
            <a class="btn btn-outline" href="/api/v1/zones/${escapeHtml(summary.zone_id)}/export?dataset=readings" download>Readings CSV</a>
            <a class="btn btn-outline" href="/api/v1/zones/${escapeHtml(summary.zone_id)}/export?dataset=decisions" download>Decisions CSV</a>
          </div>
        </section>
      </div>
    </div>
  `;

  container.querySelector('#rc-add-plot').addEventListener('click', () => actions.addPlot());
  container.querySelector('#rc-settings').addEventListener('click', () => actions.farmSettings());

  let lastValidated = null;
  container.querySelector('#csv-import-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fb = container.querySelector('#csv-feedback');
    const prev = container.querySelector('#csv-preview');
    fb.innerHTML = '';
    prev.innerHTML = '';
    if (!summary.season) {
      fb.innerHTML = `<div class="banner banner--error">${escapeHtml(t('reasons.no_active_season'))}</div>`;
      return;
    }
    const fd = new FormData(e.target);
    const depthRaw = String(fd.get('probe_depth_cm') || '').trim();
    try {
      const res = await apiRequest('/imports/validate', {
        method: 'POST',
        body: {
          zone_id: summary.zone_id,
          season_id: summary.season.id,
          filename: 'pasted-daily-import.csv',
          csv_text: String(fd.get('csv_text') || ''),
          has_header: true,
          probe_depth_cm: depthRaw !== '' ? Number(depthRaw) : null,
          irrigation_basis: String(fd.get('irrigation_basis') || 'unknown'),
        },
      });
      lastValidated = res;
      if (res.status === 'validated') {
        fb.innerHTML = `<div class="banner banner--success">Validated ${res.row_count} rows. Review and commit below.</div>`;
        prev.innerHTML = `<button type="button" class="btn btn-water" id="btn-commit-csv">${escapeHtml(t('actions.commitCsv'))}</button>`;
        prev.querySelector('#btn-commit-csv').addEventListener('click', async () => {
          try {
            await apiRequest(`/imports/${lastValidated.import_id}/commit`, {
              method: 'POST',
              body: { content_hash: lastValidated.content_hash },
            });
            await onRefresh('CSV import committed (waiting for hardware sync).');
          } catch (err) {
            onNotify('error', err.message);
          }
        });
      } else {
        const errs = (res.errors || []).map((x) => `<li>Row ${escapeHtml(x.row_number)}: ${escapeHtml(x.message)}</li>`).join('');
        fb.innerHTML = `<div class="banner banner--error">${res.duplicate_import_id ? 'Duplicate import already committed.' : 'Validation errors found:'}<ul>${errs}</ul></div>`;
      }
    } catch (err) {
      fb.innerHTML = `<div class="banner banner--error">${escapeHtml(err.message)}</div>`;
    }
  });
}
