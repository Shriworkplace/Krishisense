/* KrishiSense SVG Visuals: Field Cross-Section, Hardware Stack, and Moisture Trend Chart
 * Driven strictly by real field records, live Open-Meteo weather, and synced hardware readings.
 * Zero fake/simulated values. Uses Golden Ratio palette tokens.
 */

import { escapeHtml } from './format.js';

function tx(x, y, text, attrs = '') {
  return `<text x="${x}" y="${y}" font-size="12" font-family="inherit" ${attrs}>${escapeHtml(text)}</text>`;
}
function box(x, y, w, h, fill, attrs = '') {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${fill}" ${attrs}/>`;
}
function pathEl(d, stroke, w = 2, attrs = '') {
  return `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" ${attrs}/>`;
}
function dot(cx, cy, r, fill, attrs = '') {
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" ${attrs}/>`;
}

function findReading(summary, matchFn) {
  const rows = summary?.readings || [];
  return rows.find(matchFn) || null;
}

function normalizeMoistureFrac(r) {
  if (!r || r.value === null || r.value === undefined) return null;
  const v = Number(r.value);
  if (!Number.isFinite(v)) return null;
  if (r.unit === '%' || r.unit === 'pct') return Math.max(0, Math.min(1, v / 100));
  if (v >= 0 && v <= 1) return v;
  return null;
}

function drawPlant(x, cropCode, growth) {
  const G = 168;
  const type = cropCode === 'chickpea' ? 'gram' : cropCode === 'cotton_irrigated' ? 'cotton' : 'wheat';
  const H = 16 + (type === 'gram' ? 46 : type === 'cotton' ? 84 : 74) * growth;
  const top = G - H;
  let s = pathEl(`M${x} ${G}V${top}`, '#487B65', 3);
  if (type === 'wheat') {
    for (let i = 1; i < 4; i++) {
      const y = G - (H * i) / 4;
      s += pathEl(`M${x} ${y}q-6 -14 -18 -14M${x} ${y - 5}q6 -14 18 -13`, '#487B65', 2);
    }
    if (growth > 0.72) {
      for (let i = 0; i < 5; i++) {
        s += dot(x - 3, top - i * 5, 2.7, '#D9A036') + dot(x + 3, top - i * 5 - 2, 2.7, '#D9A036');
      }
    }
  } else {
    const n = Math.round(3 + 4 * growth);
    for (let i = 0; i < n; i++) {
      const y = G - (H * (i + 1)) / (n + 1);
      const d = (type === 'gram' ? 14 : 21) * (0.6 + 0.4 * growth);
      for (const k of [-1, 1]) {
        s += pathEl(`M${x} ${y}l${k * d} -8`, '#487B65', 2);
        s += `<ellipse cx="${x + k * d}" cy="${y - 9}" rx="${type === 'gram' ? 5 : 8.5}" ry="${type === 'gram' ? 3 : 5.5}" fill="#5E9A7D"/>`;
      }
    }
    if (growth > 0.72) {
      for (const [dx, f] of [[-13, 0.3], [12, 0.55], [-7, 0.8]]) {
        s += type === 'cotton'
          ? dot(x + dx, G - H * f, 5.5, '#F6F5F1', 'stroke="#B9B4A2" stroke-width="1"')
          : `<ellipse cx="${x + dx}" cy="${G - H * f}" rx="4" ry="5.5" fill="#C9A858"/>`;
      }
    }
  }
  return s;
}

function drawRoots(x, len) {
  let d = `M${x} 168q4 ${len * 0.3} -2 ${len * 0.55}t2 ${len * 0.45}`;
  for (let i = 1; i < 6; i++) {
    const y = 168 + (len * i) / 6.5;
    const w = 24 * (1 - i / 8);
    const k = i % 2 ? 1 : -1;
    d += `M${x} ${y}q${k * w * 0.5} 3 ${k * w} ${11 + len * 0.04}M${x} ${y + 7}q${-k * w * 0.4} 4 ${-k * w * 0.7} ${9 + len * 0.03}`;
  }
  return pathEl(d, '#EFE3CB', 1.7);
}

export function renderFieldDiagramSvg(summary) {
  const season = summary?.season;
  const stage = summary?.stage;
  const ws = summary?.water_summary || {};
  const fx = summary?.forecast || {};
  const curWx = fx.current || null;

  const r15 = findReading(summary, (r) => r.depth_cm === 15 || String(r.channel).includes('15'));
  const r45 = findReading(summary, (r) => r.depth_cm === 45 || String(r.channel).includes('45'));
  const rSoilT = findReading(summary, (r) => String(r.channel).toLowerCase().includes('soiltemp') || String(r.channel).toLowerCase().includes('soil_temp'));
  const rAirT = findReading(summary, (r) => String(r.channel).toLowerCase().includes('airtemp'));
  const rRh = findReading(summary, (r) => String(r.channel).toLowerCase() === 'rh');

  const m15 = normalizeMoistureFrac(r15);
  const m45 = normalizeMoistureFrac(r45);

  const contacts = summary?.contact_tests || [];
  const gap15 = contacts.some((c) => (String(c.channel).includes('15') || c.channel === r15?.channel) && (c.verdict === 'suspected_gap' || c.verdict === 'fault'));

  const cropCode = season?.crop_code || 'wheat_timely';
  const cropDay = stage?.crop_day;
  const sown = Boolean(season && cropDay !== null && cropDay !== undefined && cropDay >= 0);
  const growth = sown ? Math.max(0.18, Math.min(1, cropDay / 90)) : 0;
  const rootDepthM = stage?.root_depth_m ? Number(stage.root_depth_m) : (sown ? Math.min(1.0, 0.3 + growth * 0.65) : 0.45);

  const D = (m) => 168 + Math.min(1.25, m) * 200;
  const bottom = Math.min(420, D(rootDepthM));

  // Real water availability ratio (never faked!)
  let availPct = null;
  let waterSourceNote = 'No water level data yet';
  if (ws.water_remaining_pct !== null && ws.water_remaining_pct !== undefined) {
    availPct = Math.max(0, Math.min(100, Number(ws.water_remaining_pct)));
    waterSourceNote = `Available water ${Math.round(availPct)}%`;
  } else if (m15 !== null || m45 !== null) {
    const vals = [m15, m45].filter((v) => v !== null);
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    availPct = Math.max(0, Math.min(100, (avg / 0.42) * 100));
    waterSourceNote = `Probe reading avg ${(avg * 100).toFixed(1)}%`;
  }

  const levelY = availPct !== null ? bottom - ((bottom - 168) * availPct) / 100 : null;
  const stressY = availPct !== null ? bottom - (bottom - 168) * 0.45 : null;
  const isRaining = Boolean(curWx && Number(curWx.precip_mm) > 0);
  const airDisplay = rAirT?.value != null
    ? `${Number(rAirT.value).toFixed(1)}°C`
    : curWx?.temp_c != null
    ? `${Number(curWx.temp_c).toFixed(1)}°C`
    : '—';
  const rhDisplay = rRh?.value != null
    ? `${Math.round(Number(rRh.value))}%`
    : curWx?.rh_pct != null
    ? `${Math.round(Number(curWx.rh_pct))}%`
    : '—';

  const isDark = document.documentElement.dataset.theme === 'dark';
  const skyFill = isDark ? '#1A2D33' : '#DCEBF3';
  const sunFill = isDark ? '#E47F57' : '#D99B30';
  const soilDeep = isDark ? '#2B221D' : '#5D4436';
  const soilRoot = isDark ? '#3B2E26' : '#735443';
  const grassLine = isDark ? '#70CBA4' : '#487B65';
  const waterFill = isDark ? '#5DB6CF' : '#196E85';
  const labelSky = isDark ? '#F0EFEA' : '#18231E';
  const labelLight = '#F6F5F1';
  const mastColor = isDark ? '#9CB0A8' : '#4F5954';
  const boxFill = isDark ? '#1B2A23' : '#1B4332';

  let v = '';
  // Sky + Sun or Cloud + Rain
  v += `<rect x="0" y="0" width="400" height="168" fill="${skyFill}"/>`;
  if (isRaining) {
    v += `<ellipse cx="348" cy="36" rx="28" ry="14" fill="${isDark ? '#4F636B' : '#9EB4BF'}"/>`;
    v += `<ellipse cx="328" cy="40" rx="18" ry="11" fill="${isDark ? '#4F636B' : '#9EB4BF'}"/>`;
    for (let i = 0; i < 12; i++) {
      v += pathEl(`M${305 + (i * 8)} ${56 + (i % 3) * 14}l-3 11`, waterFill, 1.8);
    }
  } else {
    v += dot(358, 34, 17, sunFill);
  }

  // Soil strata
  v += `<rect x="0" y="168" width="400" height="292" fill="${soilDeep}"/>`;
  v += `<rect x="0" y="168" width="322" height="${Math.max(40, bottom - 168)}" fill="${soilRoot}"/>`;

  // Water level fill when real reading or balance exists
  if (levelY !== null) {
    v += `<rect x="0" y="${levelY.toFixed(1)}" width="322" height="${Math.max(0, bottom - levelY).toFixed(1)}" fill="${waterFill}" opacity="0.48"/>`;
    if (stressY !== null) {
      v += pathEl(`M0 ${stressY.toFixed(1)}H322`, '#E47F57', 2, 'stroke-dasharray="7 5"');
      v += tx(10, stressY - 6, 'Reference stress threshold', 'fill="#F6D1AE" font-weight="600"');
    }
  } else {
    v += tx(12, Math.min(265, (168 + bottom) / 2), 'Water level awaits hardware or starting balance', 'fill="#E8DDD3" opacity="0.9"');
  }

  // Ground line
  v += `<rect x="0" y="165" width="400" height="6" fill="${grassLine}"/>`;

  // Plants & roots
  if (sown) {
    for (const px of [44, 110, 176]) {
      v += drawRoots(px, Math.max(24, (bottom - 168) * 0.85));
      v += drawPlant(px, cropCode, growth);
    }
  } else {
    v += tx(14, 152, 'Plot ready — start a crop season', `fill="${labelSky}" opacity="0.75"`);
  }

  // Hardware mast + radiation shield + KrishiSense enclosure
  v += pathEl('M262 168V52', mastColor, 5);
  for (let i = 0; i < 4; i++) {
    v += box(244, 28 + i * 7, 36, 5, '#F6F5F1', 'stroke="#6B7A72" stroke-width="1"');
  }
  v += box(232, 66, 60, 36, boxFill, 'stroke="#70CBA4" stroke-width="1.2"');
  v += tx(262, 82, 'Krishi', 'text-anchor="middle" fill="#FFFFFF" font-weight="800" style="font-size:10px"');
  v += tx(262, 94, 'Sense', 'text-anchor="middle" fill="#70CBA4" font-weight="700" style="font-size:10px"');

  v += tx(288, 42, 'Air / Weather', `fill="${labelSky}" font-weight="700" style="font-size:11px"`);
  v += tx(288, 56, `${airDisplay} · ${rhDisplay}`, `fill="${labelSky}" style="font-size:11px"`);

  // Probe cables & bodies
  const y15 = D(0.15);
  const y30 = D(0.30);
  const y45 = D(0.45);
  v += pathEl(`M255 102V${y15 - 12}M269 102V${y45 - 12}M262 102V${y30 - 10}`, '#1A1F1C', 1.6);

  for (const [px, depthLabel, frac, bad] of [
    [255, '15 cm', m15, gap15],
    [269, '45 cm', m45, false],
  ]) {
    const py = depthLabel === '15 cm' ? y15 : y45;
    v += box(px - 5, py - 14, 10, 28, bad ? '#A4441E' : '#EFECE5', 'stroke="#18231E" stroke-width="1.2"');
    v += pathEl(`M${px + 7} ${py}H324`, labelLight, 1);
    v += tx(328, py - 2, depthLabel, `fill="${labelLight}" style="font-size:11px"`);
    v += tx(328, py + 12, frac !== null ? `${(frac * 100).toFixed(1)}%` : 'No data', `fill="${bad ? '#F2A586' : labelLight}" font-weight="700" style="font-size:12px"`);
  }

  // Soil temp probe
  v += box(258, y30 - 11, 8, 22, '#B8C5BE', 'stroke="#18231E" stroke-width="1.1"');
  v += tx(248, y30 + 4, rSoilT?.value != null ? `Soil ${Number(rSoilT.value).toFixed(1)}°C` : 'Soil temp', `text-anchor="end" fill="${labelLight}" style="font-size:11px"`);

  // Air-gap crack warning ONLY when a real contact test reported a gap
  if (gap15) {
    v += pathEl('M248 168l-5 14 6 10 -7 12 4 14', '#160F0B', 4);
    v += tx(240, y15 + 4, 'Air gap!', 'text-anchor="end" fill="#F2A586" font-weight="800"');
  }

  // Footer strip inside SVG
  v += `<rect x="0" y="426" width="400" height="34" fill="rgba(15,23,20,0.72)"/>`;
  v += tx(12, 448, `${sown ? `Root depth ${rootDepthM.toFixed(2)} m · ` : ''}${waterSourceNote}`, 'fill="#F6F5F1" font-weight="600" style="font-size:12px"');

  return `<svg viewBox="0 0 400 460" role="img" aria-label="Field cross-section diagram showing crop, roots, water level, and sensor probes">${v}</svg>`;
}

export function renderHardwareStackSvg(summary) {
  const device = summary?.device;
  const r15 = findReading(summary, (r) => r.depth_cm === 15 || String(r.channel).includes('15'));
  const r45 = findReading(summary, (r) => r.depth_cm === 45 || String(r.channel).includes('45'));
  const rSoilT = findReading(summary, (r) => String(r.channel).toLowerCase().includes('soiltemp') || String(r.channel).toLowerCase().includes('soil_temp'));
  const contacts = summary?.contact_tests || [];
  const gap = contacts.some((c) => c.verdict === 'suspected_gap' || c.verdict === 'fault');
  const m15 = normalizeMoistureFrac(r15);
  const m45 = normalizeMoistureFrac(r45);
  const curWx = summary?.forecast?.current || null;

  const isPaired = Boolean(device);
  const isStale = Boolean(summary?.evidence?.device_stale || summary?.sync_status?.farm_link_lost);
  const isDark = document.documentElement.dataset.theme === 'dark';

  const cardBg = isDark ? '#23312B' : '#EEECE5';
  const titleInk = isDark ? '#F0EFEA' : '#18231E';
  const subInk = isDark ? '#C2D0CA' : '#3F5049';
  const mutedInk = isDark ? '#9CB0A8' : '#586B63';
  const okCol = isDark ? '#70CBA4' : '#1B4332';
  const waterCol = isDark ? '#5DB6CF' : '#196E85';
  const warnCol = isDark ? '#E47F57' : '#A4441E';
  const idleCol = isDark ? '#465B52' : '#B9B4A2';
  const hubBg = isDark ? '#1B2A23' : '#1B4332';

  const L = [
    ['Moisture 15 cm', m15 !== null ? `${(m15 * 100).toFixed(1)}%` : 'Awaiting reading', 'Shallow probe', gap ? warnCol : (m15 !== null ? waterCol : idleCol)],
    ['Moisture 45 cm', m45 !== null ? `${(m45 * 100).toFixed(1)}%` : 'Awaiting reading', 'Deep probe', m45 !== null ? waterCol : idleCol],
    ['Soil temperature', rSoilT?.value != null ? `${Number(rSoilT.value).toFixed(1)} °C` : 'Awaiting reading', 'In-soil sensor', rSoilT?.value != null ? waterCol : idleCol],
    ['Contact check', gap ? 'Air gap found' : (contacts.length ? 'Good contact' : 'Not tested yet'), 'Probe seal test', gap ? warnCol : (contacts.length ? okCol : idleCol)],
  ];
  const R = [
    ['Air / weather', curWx?.temp_c != null ? `${Number(curWx.temp_c).toFixed(1)}°C · ${Math.round(curWx.rh_pct ?? 0)}%` : 'No feed yet', curWx ? 'Open-Meteo live' : 'Add location', curWx ? waterCol : idleCol],
    ['Sync status', isPaired ? (isStale ? 'Overdue' : 'Synced') : 'Not paired', isPaired ? (device.device_uid || 'Active') : 'Manual mode', isPaired ? (isStale ? warnCol : okCol) : idleCol],
    ['Pump records', 'Manual log only', 'No remote relay', idleCol],
    ['Phone dashboard', 'KrishiSense web', 'Local + remote', okCol],
  ];

  let v = '';
  for (let i = 0; i < 4; i++) {
    const y = 44 + i * 104;
    v += pathEl(`M146 ${y}C166 ${y} 162 224 176 224`, L[i][3], 2.8);
    v += pathEl(`M224 224C238 224 234 ${y} 254 ${y}`, R[i][3], 2.8);
  }

  const node = (X, Y, title, val, sub, stroke) =>
    box(X, Y, 146, 68, cardBg, `stroke="${stroke}" stroke-width="2"`) +
    tx(X + 10, Y + 21, title, `fill="${titleInk}" font-weight="700" style="font-size:12px"`) +
    tx(X + 10, Y + 40, val, `fill="${subInk}" style="font-size:12px"`) +
    tx(X + 10, Y + 57, sub, `fill="${mutedInk}" style="font-size:11px"`);

  for (let i = 0; i < 4; i++) {
    v += node(0, 10 + i * 104, ...L[i]);
    v += node(254, 10 + i * 104, ...R[i]);
  }

  v += box(166, 174, 68, 100, hubBg, `stroke="${okCol}" stroke-width="1.6"`);
  v += tx(200, 212, 'Krishi', 'text-anchor="middle" fill="#FFFFFF" font-weight="800" style="font-size:12px"');
  v += tx(200, 228, 'Sense', 'text-anchor="middle" fill="#70CBA4" font-weight="800" style="font-size:12px"');
  v += tx(200, 248, 'hardware', 'text-anchor="middle" fill="#E5EFE9" style="font-size:10px"');

  return `<svg viewBox="0 0 400 440" role="img" aria-label="KrishiSense hardware sensor stack and sync diagram">${v}</svg>`;
}

export function renderMoistureChartSvg(readingsHistory) {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const gridCol = isDark ? '#2F4039' : '#DBD7CD';
  const axisInk = isDark ? '#9CB0A8' : '#586B63';
  const col15 = isDark ? '#5DB6CF' : '#196E85';
  const col45 = isDark ? '#70CBA4' : '#487B65';

  const rows = (readingsHistory || []).slice().sort((a, b) => String(a.observed_at).localeCompare(String(b.observed_at)));
  const s15 = rows.filter((r) => (r.depth_cm === 15 || String(r.channel).includes('15')) && normalizeMoistureFrac(r) !== null);
  const s45 = rows.filter((r) => (r.depth_cm === 45 || String(r.channel).includes('45')) && normalizeMoistureFrac(r) !== null);

  const y = (frac) => 206 - ((Math.max(0.05, Math.min(0.45, frac)) - 0.05) / 0.40) * 190;
  let v = [0.1, 0.2, 0.3, 0.4]
    .map((lv) => `<line x1="42" x2="592" y1="${y(lv)}" y2="${y(lv)}" stroke="${gridCol}" stroke-width="1"/>` + tx(2, y(lv) + 4, `${Math.round(lv * 100)}%`, `fill="${axisInk}" style="font-size:11px"`))
    .join('');

  if (!s15.length && !s45.length) {
    v += tx(316, 114, 'No sensor moisture readings recorded yet', `text-anchor="middle" fill="${axisInk}" font-weight="600" style="font-size:13px"`);
    v += tx(316, 134, 'This graph fills automatically once KrishiSense hardware syncs.', `text-anchor="middle" fill="${axisInk}" style="font-size:12px"`);
    return `<svg viewBox="0 0 600 220" role="img" aria-label="Soil moisture trend graph (no readings yet)">${v}</svg>`;
  }

  const allTimes = [...s15, ...s45].map((r) => new Date(r.observed_at).getTime()).filter(Number.isFinite);
  const minT = Math.min(...allTimes);
  const maxT = Math.max(...allTimes);
  const spanT = Math.max(1, maxT - minT);
  const xOf = (iso) => (allTimes.length === 1 ? 316 : 42 + ((new Date(iso).getTime() - minT) / spanT) * 548);

  const drawSeries = (arr, color) => {
    if (!arr.length) return '';
    if (arr.length === 1) {
      return dot(xOf(arr[0].observed_at), y(normalizeMoistureFrac(arr[0])), 4.5, color);
    }
    const pts = arr.map((r) => `${xOf(r.observed_at).toFixed(1)},${y(normalizeMoistureFrac(r)).toFixed(1)}`).join(' ');
    return `<polyline fill="none" stroke="${color}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" points="${pts}"/>` +
      arr.map((r) => dot(xOf(r.observed_at), y(normalizeMoistureFrac(r)), 3, color)).join('');
  };

  v += drawSeries(s15, col15);
  v += drawSeries(s45, col45);
  return `<svg viewBox="0 0 600 220" role="img" aria-label="Soil moisture trend chart for 15 cm and 45 cm depths">${v}</svg>`;
}

export function renderRingGauge({ label, valueText, pct, colorVar = 'var(--water-700)', subText = '' }) {
  const safePct = pct !== null && pct !== undefined && Number.isFinite(Number(pct))
    ? Math.max(0, Math.min(100, Number(pct)))
    : 0;
  const hasVal = pct !== null && pct !== undefined && Number.isFinite(Number(pct));
  return `
    <div class="ring-item">
      <div class="ring-gauge" style="--ring-pct:${hasVal ? safePct : 0}; --ring-color:${colorVar};" role="img" aria-label="${escapeHtml(label)}: ${escapeHtml(valueText)}">
        <div class="ring-inner tabular">${escapeHtml(valueText)}</div>
      </div>
      <div class="ring-label">${escapeHtml(label)}</div>
      ${subText ? `<div class="meta-text">${escapeHtml(subText)}</div>` : ''}
    </div>
  `;
}

export function renderRainBarChartSvg(days) {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const gridCol = isDark ? '#2F4039' : '#DBD7CD';
  const ink = isDark ? '#F0EFEA' : '#18231E';
  const muted = isDark ? '#9CB0A8' : '#586B63';
  const rainCol = isDark ? '#5DB6CF' : '#196E85';
  const etCol = isDark ? '#E47F57' : '#A4441E';

  if (!days || !days.length) {
    return `<svg viewBox="0 0 560 140" role="img" aria-label="7-day rain and ET0 chart (unavailable)">
      <line x1="20" x2="540" y1="108" y2="108" stroke="${gridCol}" stroke-width="1.2"/>
      ${tx(280, 68, 'No 7-day forecast loaded yet — tap Use my location above', `text-anchor="middle" fill="${muted}" style="font-size:13px"`)}
    </svg>`;
  }

  const maxVal = Math.max(10, ...days.map((d) => Math.max(Number(d.precip_sum_mm || 0), Number(d.et0_mm || 0))));
  const slot = 520 / days.length;
  let v = `<line x1="20" x2="540" y1="112" y2="112" stroke="${gridCol}" stroke-width="1.2"/>`;
  days.forEach((d, i) => {
    const cx = 20 + i * slot + slot / 2;
    const rMm = Number(d.precip_sum_mm || 0);
    const eMm = Number(d.et0_mm || 0);
    const rh = Math.max(2, (rMm / maxVal) * 86);
    const eh = Math.max(2, (eMm / maxVal) * 86);
    v += `<rect x="${cx - 17}" y="${112 - rh}" width="15" height="${rh}" rx="3" fill="${rainCol}"/>`;
    v += `<rect x="${cx + 2}" y="${112 - eh}" width="15" height="${eh}" rx="3" fill="${etCol}" opacity="0.88"/>`;
    v += tx(cx - 9, Math.max(16, 108 - rh), rMm > 0 ? rMm.toFixed(0) : '0', `text-anchor="middle" fill="${ink}" style="font-size:10px"`);
    v += tx(cx + 9, Math.max(16, 108 - eh), eMm.toFixed(1), `text-anchor="middle" fill="${muted}" style="font-size:10px"`);
    const label = String(d.valid_date || d.date || `+${i}`).slice(-5);
    v += tx(cx, 130, label, `text-anchor="middle" fill="${muted}" style="font-size:10px"`);
  });
  return `<svg viewBox="0 0 560 142" role="img" aria-label="7-day rainfall and crop water demand bar chart">${v}</svg>`;
}

export function renderIrrigationHistoryChartSvg(irrigations) {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const gridCol = isDark ? '#2F4039' : '#DBD7CD';
  const ink = isDark ? '#F0EFEA' : '#18231E';
  const muted = isDark ? '#9CB0A8' : '#586B63';
  const barCol = isDark ? '#5DB6CF' : '#196E85';

  const valid = (irrigations || []).filter((x) => x.volume_l != null && Number(x.volume_l) > 0).slice(0, 10).reverse();
  if (!valid.length) {
    return `<svg viewBox="0 0 560 140" role="img" aria-label="Irrigation volume chart (no runs recorded)">
      <line x1="20" x2="540" y1="108" y2="108" stroke="${gridCol}" stroke-width="1.2"/>
      ${tx(280, 68, 'No irrigation volumes recorded yet', `text-anchor="middle" fill="${muted}" style="font-size:13px"`)}
    </svg>`;
  }

  const maxV = Math.max(...valid.map((x) => Number(x.volume_l)));
  const slot = 520 / valid.length;
  let v = `<line x1="20" x2="540" y1="112" y2="112" stroke="${gridCol}" stroke-width="1.2"/>`;
  valid.forEach((ir, i) => {
    const cx = 20 + i * slot + slot / 2;
    const val = Number(ir.volume_l);
    const h = Math.max(4, (val / maxV) * 86);
    const bw = Math.min(34, slot * 0.62);
    v += `<rect x="${cx - bw / 2}" y="${112 - h}" width="${bw}" height="${h}" rx="4" fill="${barCol}"/>`;
    const disp = val >= 1000 ? `${(val / 1000).toFixed(1)}k` : `${Math.round(val)}`;
    v += tx(cx, Math.max(16, 106 - h), disp, `text-anchor="middle" fill="${ink}" font-weight="700" style="font-size:10px"`);
    v += tx(cx, 130, String(ir.local_date || '').slice(-5), `text-anchor="middle" fill="${muted}" style="font-size:10px"`);
  });
  return `<svg viewBox="0 0 560 142" role="img" aria-label="Recorded irrigation volumes bar chart">${v}</svg>`;
}

export function renderSeasonCompareChartSvg(seasons) {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const gridCol = isDark ? '#2F4039' : '#DBD7CD';
  const muted = isDark ? '#9CB0A8' : '#586B63';
  const ink = isDark ? '#F0EFEA' : '#18231E';
  const waterCol = isDark ? '#5DB6CF' : '#196E85';
  const rainCol = isDark ? '#70CBA4' : '#487B65';

  const items = (seasons || []).slice(0, 5);
  if (!items.length) {
    return `<svg viewBox="0 0 560 130" role="img" aria-label="Season comparison chart (no seasons)">
      <line x1="20" x2="540" y1="98" y2="98" stroke="${gridCol}" stroke-width="1.2"/>
      ${tx(280, 62, 'Start a season to compare total irrigation and rain', `text-anchor="middle" fill="${muted}" style="font-size:13px"`)}
    </svg>`;
  }

  const maxH = Math.max(10, ...items.map((s) => Math.max(Number(s.total_litres || 0) / 1000, Number(s.total_observed_rain_mm || 0))));
  const slot = 520 / items.length;
  let v = `<line x1="20" x2="540" y1="102" y2="102" stroke="${gridCol}" stroke-width="1.2"/>`;
  items.forEach((s, i) => {
    const cx = 20 + i * slot + slot / 2;
    const kL = Number(s.total_litres || 0) / 1000;
    const rMm = Number(s.total_observed_rain_mm || 0);
    const h1 = Math.max(2, (kL / maxH) * 76);
    const h2 = Math.max(2, (rMm / maxH) * 76);
    v += `<rect x="${cx - 18}" y="${102 - h1}" width="16" height="${h1}" rx="3" fill="${waterCol}"/>`;
    v += `<rect x="${cx + 2}" y="${102 - h2}" width="16" height="${h2}" rx="3" fill="${rainCol}"/>`;
    v += tx(cx, 120, String(s.crop_name || '').slice(0, 14), `text-anchor="middle" fill="${ink}" style="font-size:10px"`);
  });
  return `<svg viewBox="0 0 560 132" role="img" aria-label="Season comparison chart showing irrigation kilolitres and rain mm">${v}</svg>`;
}

export function renderCropStageTimelineSvg(stage, season) {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const track = isDark ? '#2F4039' : '#DBD7CD';
  const ink = isDark ? '#F0EFEA' : '#18231E';
  const muted = isDark ? '#9CB0A8' : '#586B63';
  const activeCol = isDark ? '#70CBA4' : '#1B4332';
  const doneCol = isDark ? '#5DB6CF' : '#196E85';
  const plumCol = isDark ? '#CE9AD6' : '#74487B';

  const lengths = {
    wheat_timely: [15, 25, 50, 30],
    wheat_late: [15, 25, 50, 30],
    chickpea: [20, 30, 40, 20],
    cotton_irrigated: [30, 50, 55, 45],
  };
  const segs = lengths[season?.crop_code] || [20, 30, 45, 25];
  const labels = ['Initial', 'Development', 'Mid season', 'Late season'];
  const total = segs.reduce((a, b) => a + b, 0);
  const cropDay = stage?.crop_day != null ? Math.max(0, Number(stage.crop_day)) : null;

  let x = 20;
  let v = '';
  segs.forEach((len, i) => {
    const w = (len / total) * 520;
    const end = segs.slice(0, i + 1).reduce((a, b) => a + b, 0);
    const start = end - len;
    const col = cropDay == null ? track : cropDay >= end ? doneCol : cropDay >= start ? activeCol : track;
    v += `<rect x="${x + 1}" y="38" width="${Math.max(4, w - 2)}" height="28" rx="6" fill="${col}"/>`;
    v += tx(x + w / 2, 26, labels[i], `text-anchor="middle" fill="${ink}" font-weight="700" style="font-size:11px"`);
    v += tx(x + w / 2, 84, `${start}–${end} d`, `text-anchor="middle" fill="${muted}" style="font-size:10px"`);
    x += w;
  });

  if (cropDay !== null) {
    const markerX = 20 + Math.min(1, cropDay / total) * 520;
    v += `<line x1="${markerX}" x2="${markerX}" y1="30" y2="72" stroke="${plumCol}" stroke-width="3"/>`;
    v += tx(Math.min(510, Math.max(50, markerX)), 108, `Today: Day ${cropDay}`, `text-anchor="middle" fill="${plumCol}" font-weight="800" style="font-size:12px"`);
  } else {
    v += tx(280, 108, 'Start a season to track growth progress', `text-anchor="middle" fill="${muted}" style="font-size:12px"`);
  }
  return `<svg viewBox="0 0 560 120" role="img" aria-label="Crop growth stage timeline">${v}</svg>`;
}

export function renderNutrientTotalsChartSvg(totals) {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const track = isDark ? '#2F4039' : '#DBD7CD';
  const ink = isDark ? '#F0EFEA' : '#18231E';
  const n = Number(totals?.n_kg_applied || 0);
  const p = Number(totals?.p2o5_kg_applied || 0);
  const k = Number(totals?.k2o_kg_applied || 0);
  const maxVal = Math.max(10, n, p, k);
  const rows = [
    ['Nitrogen (N)', n, isDark ? '#70CBA4' : '#1B4332'],
    ['Phosphate (P₂O₅)', p, isDark ? '#CE9AD6' : '#74487B'],
    ['Potash (K₂O)', k, isDark ? '#E47F57' : '#A4441E'],
  ];
  let v = '';
  rows.forEach(([label, val, col], i) => {
    const y = 16 + i * 36;
    const w = Math.max(val > 0 ? 4 : 0, (val / maxVal) * 340);
    v += tx(8, y + 15, label, `fill="${ink}" font-weight="700" style="font-size:12px"`);
    v += `<rect x="135" y="${y}" width="340" height="22" rx="6" fill="${track}"/>`;
    if (w > 0) v += `<rect x="135" y="${y}" width="${w}" height="22" rx="6" fill="${col}"/>`;
    v += tx(484, y + 16, `${val.toFixed(1)} kg`, `fill="${ink}" font-weight="700" style="font-size:12px"`);
  });
  return `<svg viewBox="0 0 560 124" role="img" aria-label="Applied nutrients bar chart">${v}</svg>`;
}

export function renderRecordsActivityChartSvg(history) {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const track = isDark ? '#2F4039' : '#DBD7CD';
  const ink = isDark ? '#F0EFEA' : '#18231E';
  const counts = [
    ['Irrigations', (history?.irrigations || []).length, isDark ? '#5DB6CF' : '#196E85'],
    ['Rain logs', (history?.rain_observations || []).length, isDark ? '#70CBA4' : '#487B65'],
    ['Fertilizer', (history?.applications || []).length, isDark ? '#CE9AD6' : '#74487B'],
    ['Crop stages', (history?.stage_observations || []).length, isDark ? '#E47F57' : '#A4441E'],
  ];
  const maxC = Math.max(1, ...counts.map((c) => c[1]));
  let v = '';
  counts.forEach(([label, c, col], i) => {
    const y = 12 + i * 31;
    const w = Math.max(c > 0 ? 6 : 0, (c / maxC) * 340);
    v += tx(8, y + 14, label, `fill="${ink}" font-weight="700" style="font-size:12px"`);
    v += `<rect x="125" y="${y}" width="340" height="20" rx="5" fill="${track}"/>`;
    if (w > 0) v += `<rect x="125" y="${y}" width="${w}" height="20" rx="5" fill="${col}"/>`;
    v += tx(476, y + 15, `${c}`, `fill="${ink}" font-weight="800" style="font-size:12px"`);
  });
  return `<svg viewBox="0 0 560 136" role="img" aria-label="Field activity counts bar chart">${v}</svg>`;
}

export function renderSparklineSvg(values, colorVar = 'var(--water-700)') {
  const nums = (values || []).map(Number).filter(Number.isFinite);
  if (nums.length < 2) {
    return `<svg viewBox="0 0 120 32" class="spark-svg" aria-hidden="true"><line x1="2" x2="118" y1="16" y2="16" stroke="var(--border-subtle)" stroke-dasharray="4 3" stroke-width="1.5"/></svg>`;
  }
  const lo = Math.min(...nums);
  const hi = Math.max(...nums);
  const span = Math.max(0.001, hi - lo);
  const pts = nums
    .map((n, i) => `${((i / (nums.length - 1)) * 116 + 2).toFixed(1)},${(28 - ((n - lo) / span) * 24).toFixed(1)}`)
    .join(' ');
  return `<svg viewBox="0 0 120 32" class="spark-svg" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="${colorVar}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="${pts}"/></svg>`;
}
