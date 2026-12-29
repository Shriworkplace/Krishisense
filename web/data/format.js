import { getLangTag, t } from '../locales/index.js';

export function escapeHtml(val) {
  if (val === null || val === undefined) return '';
  return String(val)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function todayLocalIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function generateMutationId(prefix = 'mut') {
  if (crypto && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

export function fmtDateTime(iso) {
  if (!iso) return t('common.unknown');
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return String(iso);
    return new Intl.DateTimeFormat(getLangTag(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(dt);
  } catch {
    return String(iso);
  }
}

export function fmtDate(dateStr) {
  if (!dateStr) return t('common.unknown');
  try {
    const parts = String(dateStr).split('-');
    if (parts.length !== 3) return String(dateStr);
    const dt = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return new Intl.DateTimeFormat(getLangTag(), { dateStyle: 'medium' }).format(dt);
  } catch {
    return String(dateStr);
  }
}

export function fmtNumber(val, digits = 1) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return null;
  return new Intl.NumberFormat(getLangTag(), {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  }).format(Number(val));
}

export function fmtWithUnit(val, unitKey, digits = 1) {
  const n = fmtNumber(val, digits);
  if (n === null) return t('common.notAvailable');
  return `${n} ${t(`units.${unitKey}`)}`;
}

export function decisionBadgeLabel(code) {
  return t(`decisions.${code || 'check_the_field'}`);
}

export function reasonText(code) {
  return t(`reasons.${code}`);
}
