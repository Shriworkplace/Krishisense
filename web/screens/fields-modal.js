import { decisionBadgeLabel, escapeHtml, fmtDateTime } from '../data/format.js';
import { t } from '../locales/index.js';

export function openFieldsModal({ modal, fields, activeZoneId, onSelectZone, onAddField, onStartSeason }) {
  const rows = fields.length
    ? fields
        .map((f) => {
          const isCurrent = f.zone_id === activeZoneId;
          const decision = f.last_decision_code ? decisionBadgeLabel(f.last_decision_code) : t('decisions.setup_required');
          const cropText = f.active_crop_name || t('common.none');
          const updated = f.last_decision_at ? fmtDateTime(f.last_decision_at) : t('common.unknown');
          return `
            <div class="data-row">
              <div class="data-row-head">
                <span class="heading-md">${escapeHtml(f.name)}</span>
                <span class="status-pill ${isCurrent ? 'status-pill--ok' : ''}">${isCurrent ? 'Selected' : escapeHtml(decision)}</span>
              </div>
              <div class="data-row-details">
                <span>Crop: ${escapeHtml(cropText)}</span>
                <span>Updated: ${escapeHtml(updated)}</span>
              </div>
              <div class="action-row">
                <button type="button" class="btn ${isCurrent ? 'btn-surface' : 'btn-primary'}" data-select-zone="${escapeHtml(f.zone_id)}">
                  ${isCurrent ? 'Open field' : 'Switch to field'}
                </button>
              </div>
            </div>
          `;
        })
        .join('')
    : `<div class="empty-state"><p>${escapeHtml(t('common.none'))}</p></div>`;

  modal.open(t('common.myFields'), `
    <div class="row-list">${rows}</div>
    <div class="action-row">
      <button type="button" class="btn btn-primary" id="mf-add-field">${escapeHtml(t('common.addField'))}</button>
      ${activeZoneId ? `<button type="button" class="btn btn-outline" id="mf-start-season">${escapeHtml(t('common.startSeason'))}</button>` : ''}
    </div>
  `);

  modal.body.querySelectorAll('[data-select-zone]').forEach((btn) => {
    btn.addEventListener('click', () => {
      modal.close();
      onSelectZone(btn.getAttribute('data-select-zone'));
    });
  });
  modal.body.querySelector('#mf-add-field').addEventListener('click', () => {
    modal.close();
    onAddField();
  });
  const sBtn = modal.body.querySelector('#mf-start-season');
  if (sBtn) {
    sBtn.addEventListener('click', () => {
      modal.close();
      onStartSeason();
    });
  }
}
