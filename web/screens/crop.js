import { escapeHtml, fmtDate, fmtWithUnit } from '../data/format.js';
import { t } from '../locales/index.js';

export function renderCropScreen(container, { summary, nutrition, actions }) {
  if (!summary) {
    container.innerHTML = `<div class="card"><p class="body-muted">${escapeHtml(t('common.loading'))}</p></div>`;
    return;
  }

  const season = summary.season;
  const stage = summary.stage;
  const tests = nutrition?.soil_tests || [];
  const plans = nutrition?.plans || [];
  const apps = nutrition?.applications || [];
  const totals = nutrition?.totals_accounted_in_plan || {};

  container.innerHTML = `
    <div class="screen-grid screen-grid--two">
      <div class="screen-col">
        <section class="card">
          <div class="card-header">
            <h1 class="heading-xl">Crop season</h1>
            <span class="status-pill ${season?.status === 'active' ? 'status-pill--ok' : 'status-pill--warn'}">${escapeHtml(season ? season.status : 'Not started')}</span>
          </div>

          ${season ? `
            <div class="metric-grid">
              <div class="metric-tile">
                <span class="metric-label">Crop</span>
                <span class="metric-value">${escapeHtml(season.crop_name)}</span>
              </div>
              <div class="metric-tile">
                <span class="metric-label">Sowing date</span>
                <span class="metric-value">${escapeHtml(fmtDate(season.sowing_date))}</span>
              </div>
              <div class="metric-tile">
                <span class="metric-label">Crop day</span>
                <span class="metric-value">${escapeHtml(stage?.crop_day !== null && stage?.crop_day !== undefined ? `Day ${stage.crop_day}` : 'Upcoming')}</span>
              </div>
              <div class="metric-tile">
                <span class="metric-label">Stage</span>
                <span class="metric-value">${escapeHtml(stage?.stage_code || 'Unverified')}</span>
                <span class="metric-unit">${escapeHtml(stage?.stage_source || '')}</span>
              </div>
            </div>
            <div class="action-row">
              <button type="button" class="btn btn-primary" id="cr-stage">${escapeHtml(t('actions.recordStage'))}</button>
              <button type="button" class="btn btn-outline" id="cr-new-season">${escapeHtml(t('common.startSeason'))}</button>
            </div>
          ` : `
            <div class="empty-state">
              <p>No crop season has been started for ${escapeHtml(summary.field_name)}.</p>
              <button type="button" class="btn btn-primary" id="cr-new-season">${escapeHtml(t('common.startSeason'))}</button>
            </div>
          `}
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="heading-lg">Soil test reports</h2>
            <button type="button" class="btn btn-outline" id="cr-soil-test">${escapeHtml(t('actions.recordSoilTest'))}</button>
          </div>
          ${tests.length ? `
            <div class="row-list">
              ${tests.map((st) => `
                <div class="data-row">
                  <div class="data-row-head">
                    <span class="heading-md">${escapeHtml(st.source)}</span>
                    <span class="meta-text">${escapeHtml(fmtDate(st.sample_date))}</span>
                  </div>
                  <div class="data-row-details">
                    ${(st.nutrients || []).map((n) => `<span>${escapeHtml(n.name)}: ${escapeHtml(n.value)} ${escapeHtml(n.unit)}</span>`).join('')}
                  </div>
                </div>
              `).join('')}
            </div>
          ` : `<div class="empty-state"><p>No soil test report recorded yet. Missing soil data never generates an invented fertilizer dose.</p></div>`}
        </section>
      </div>

      <div class="screen-col">
        <section class="card">
          <div class="card-header">
            <h2 class="heading-lg">Fertilizer plan and applications</h2>
            <button type="button" class="btn btn-primary" id="cr-app">${escapeHtml(t('actions.recordApplication'))}</button>
          </div>
          <p class="meta-text">Values below show nutrients accounted for in recorded applications, not measured nitrogen remaining in soil.</p>
          <div class="metric-grid">
            <div class="metric-tile">
              <span class="metric-label">Nitrogen applied</span>
              <span class="metric-value">${escapeHtml(fmtWithUnit(totals.n_kg_applied || 0, 'kg', 2))}</span>
            </div>
            <div class="metric-tile">
              <span class="metric-label">Phosphate applied</span>
              <span class="metric-value">${escapeHtml(fmtWithUnit(totals.p2o5_kg_applied || 0, 'kg', 2))}</span>
            </div>
            <div class="metric-tile">
              <span class="metric-label">Potash applied</span>
              <span class="metric-value">${escapeHtml(fmtWithUnit(totals.k2o_kg_applied || 0, 'kg', 2))}</span>
            </div>
          </div>

          <h3 class="heading-md">Scheduled tasks</h3>
          ${plans.length ? `
            <div class="row-list">
              ${plans.map((p) => `
                <div class="data-row">
                  <div class="data-row-head">
                    <span class="heading-md">${escapeHtml(p.product_name)} — ${escapeHtml(p.stage_name)}</span>
                    <span class="status-pill ${p.status === 'applied' ? 'status-pill--ok' : p.status === 'overdue' ? 'status-pill--alert' : 'status-pill--warn'}">${escapeHtml(p.status.replaceAll('_', ' '))}</span>
                  </div>
                  <div class="data-row-details">
                    <span>Quantity: ${escapeHtml(fmtWithUnit(p.planned_mass_kg, 'kg', 2))}</span>
                    <span>Due: ${escapeHtml(p.due_date ? fmtDate(p.due_date) : 'Unscheduled')}</span>
                  </div>
                  ${p.reason ? `<div class="meta-text">${escapeHtml(p.reason)}</div>` : ''}
                </div>
              `).join('')}
            </div>
          ` : `<div class="empty-state"><p>No approved fertilizer schedule attached yet. Disease and spray recommendations remain disabled until locally reviewed.</p></div>`}

          <h3 class="heading-md">Application history</h3>
          ${apps.length ? `
            <div class="row-list">
              ${apps.map((a) => `
                <div class="data-row">
                  <div class="data-row-head">
                    <span class="heading-md">${escapeHtml(a.product_name)} (${escapeHtml(a.n_pct)}-${escapeHtml(a.p2o5_pct)}-${escapeHtml(a.k2o_pct)})</span>
                    <span class="meta-text">${escapeHtml(fmtDate(a.applied_date))}</span>
                  </div>
                  <div class="data-row-details">
                    <span>Applied: ${escapeHtml(fmtWithUnit(a.amount_kg, 'kg', 2))}</span>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : `<p class="body-muted">${escapeHtml(t('common.none'))}</p>`}
        </section>
      </div>
    </div>
  `;

  const stgBtn = container.querySelector('#cr-stage');
  if (stgBtn) stgBtn.addEventListener('click', () => actions.recordStage());
  container.querySelector('#cr-new-season').addEventListener('click', () => actions.startSeason());
  container.querySelector('#cr-soil-test').addEventListener('click', () => actions.recordSoilTest());
  container.querySelector('#cr-app').addEventListener('click', () => actions.recordApplication());
}
