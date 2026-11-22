// Kontrolrum "ny" · weather.js – AREA: Vejr (a page of the new version only) and the weather card on Overblik. Owner: Claude AI,
// 2026-11-11 (user: "Du skal bygge en helt vejr side også, se på den i min HA og bruge inspirationen fra den, men i det her design
// … med de sensors" + "Samt et federe kort til forsiden").
// Data: /api/x/weather (server/index.js weatherPage: the full forecast of weather.dmi_vejr, every sensor.dmi_vejr_* with its
// unit, the sun, the last 48 h as hourly statistics). The forecast's wind is km/h, the DMI sensors' m/s – everything is shown in m/s.
// The page, top to bottom: the sky (now, the sun or the moon, the next 12 hours of rain) · warnings · Time for time (24/48 h) ·
// 7 dage | Radar · Lige nu (tiles) · Grafer (one at a time) · Alle målinger (grouped lists). Every fact once; a tile without
// data is not drawn. The classic page knows nothing of it: the page is added to the engine's lists here (TOOL_PAGES …).
import {
  S, PG, esc, setHtml, nf, hhmm, wxIcon, pgLoad, toolHead, ent, TOOL_PAGES, FAMILY_TOOLS, TOOL_PATH,
} from '/app.js';
import { startSky } from './wxsky.js';

const ICON = '<svg viewBox="0 0 24 24"><path d="M7 18.5h9.5a4 4 0 0 0 .6-7.96A5.5 5.5 0 0 0 6.6 9.6 4.5 4.5 0 0 0 7 18.5Z"/><path d="M15.5 4.5a4 4 0 0 1 4 4"/></svg>';
export const DA = { sunny: 'Sol', 'clear-night': 'Klart', partlycloudy: 'Delvist skyet', cloudy: 'Skyet', rainy: 'Regn', pouring: 'Kraftig regn', snowy: 'Sne', 'snowy-rainy': 'Slud', fog: 'Tåge', lightning: 'Torden', 'lightning-rainy': 'Torden og regn', windy: 'Blæst', 'windy-variant': 'Blæst', hail: 'Hagl', exceptional: 'Usædvanligt vejr' };
const KIND = { sunny: 'clear', 'clear-night': 'clear', partlycloudy: 'part', cloudy: 'grey', fog: 'fog', rainy: 'rain', pouring: 'pour', snowy: 'snow', 'snowy-rainy': 'snow', hail: 'snow', lightning: 'storm', 'lightning-rainy': 'storm', windy: 'part', 'windy-variant': 'grey', exceptional: 'grey' };
const DIRS = ['N', 'NØ', 'Ø', 'SØ', 'S', 'SV', 'V', 'NV'];
const DIRS_LONG = { N: 'nord', NØ: 'nordøst', Ø: 'øst', SØ: 'sydøst', S: 'syd', SV: 'sydvest', V: 'vest', NV: 'nordvest' };
const BFT = [[0.3, 'Stille'], [1.6, 'Næsten stille'], [3.4, 'Svag vind'], [5.5, 'Let vind'], [8, 'Jævn vind'], [10.8, 'Frisk vind'], [13.9, 'Hård vind'], [17.2, 'Stiv kuling'], [20.8, 'Hård kuling'], [24.5, 'Stormende kuling'], [28.5, 'Storm'], [32.7, 'Orkanagtig storm'], [Infinity, 'Orkan']];

const fin = (x) => x != null && x !== '' && Number.isFinite(Number(x));
const dg = (x, d = 0) => `${nf(Number(Number(x).toFixed(d)) || 0, d)}°`;      // rounded first: never "-0°"
const hh = (t) => String(new Date(t).getHours()).padStart(2, '0');
const dir8 = (b) => (fin(b) ? DIRS[Math.round(((Number(b) % 360) + 360) % 360 / 45) % 8] : '');
const bft = (ms) => BFT.find(([lim]) => ms < lim)[1];
const ms = (kmh) => (fin(kmh) ? Number(kmh) / 3.6 : null);
const dayName = (t, i) => (i === 0 ? 'I dag' : new Date(t).toLocaleDateString('da-DK', { weekday: 'short' }).replace('.', '').replace(/^./, (c) => c.toUpperCase()));
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
// a temperature as a colour (ice → mint → gold → coral → red): the curve, the day bars
function tColor(t) {
  const st = [[-10, [142, 209, 255]], [0, [170, 214, 255]], [6, [130, 222, 190]], [12, [232, 195, 126]], [20, [255, 160, 107]], [28, [255, 107, 107]]];
  if (t <= st[0][0]) return `rgb(${st[0][1]})`;
  for (let i = 1; i < st.length; i++) {
    if (t <= st[i][0]) { const [a, ca] = st[i - 1]; const [b, cb] = st[i]; const f = (t - a) / (b - a); return `rgb(${ca.map((c, k) => Math.round(c + (cb[k] - c) * f)).join(',')})`; }
  }
  return `rgb(${st.at(-1)[1]})`;
}

// ---------- the sky: phase from the sun's elevation, the weather's kind; calm CSS layers (base: weather.css) ----------
export function phaseOf(sun, t = Date.now()) {
  const e = Number(sun?.elev ?? sun?.elevation);
  if (Number.isFinite(e) && Math.abs(t - Date.now()) < 60_000) return e > 8 ? 'day' : e > -1 ? 'golden' : e > -8 ? 'dusk' : 'night';
  const h = new Date(t).getHours(); return h >= 8 && h < 16 ? 'day' : h >= 7 && h < 18 ? 'dusk' : 'night';
}
// Clouds: cumulus drawn as overlapping puffs (a lit top, a shaded flat base, soft edges) in the light of the hour – white by
// day, peach at golden hour, violet at dusk, moonlit slate at night, heavy grey when it rains. They sail slowly across in
// layers (far = small, faint, slow); an overcast sky gets a cloud deck at the top. Deterministic (no randomness): the same
// weather draws the same string, so a redraw never restarts them. uid keeps the gradient ids apart (page / card).
const SHAPES = [
  { c: [[34, 58, 20], [58, 44, 28], [86, 50, 23], [106, 60, 15]], b: [70, 66, 56, 12] },
  { c: [[26, 60, 16], [46, 48, 22], [72, 38, 27], [98, 48, 21], [118, 60, 13]], b: [74, 66, 58, 11] },
  { c: [[40, 56, 22], [66, 42, 26], [90, 56, 18]], b: [64, 66, 44, 11] },
  { c: [[30, 58, 18], [52, 46, 24], [76, 52, 20], [94, 44, 18], [112, 58, 14]], b: [72, 66, 56, 11] },
];
const TONES = {                     // [lit top, middle, shaded edge, base top, base bottom]
  day: ['#ffffff', '#f3f6fb', '#c8d4e6', '#dfe6f1', '#b4c3d8'],
  golden: ['#fff4e8', '#f7dccb', '#cfa4a2', '#e0bcb2', '#a88a99'],
  dusk: ['#d6cfee', '#9d95c2', '#5f5a8b', '#857fb0', '#4b4774'],
  night: ['#a9b4d2', '#56617f', '#2b3349', '#4a5470', '#232a3d'],
  greyDay: ['#f1f3f6', '#c9cfd8', '#8f99a7', '#a4adba', '#6c7686'],
  greyNight: ['#68718a', '#3d4559', '#222838', '#353d50', '#1a1f2c'],
  wet: ['#d5dae1', '#9fa8b5', '#646f7f', '#79838f', '#4b5462'],
};
export function skyHtml(cond, phase, small = false, uid = 'p') {
  const kind = KIND[cond] || 'grey';
  const heavy = ['grey', 'rain', 'pour', 'snow', 'storm', 'fog'].includes(kind);
  const nightish = phase === 'night' || phase === 'dusk';
  const tone = ['rain', 'pour', 'storm'].includes(kind) ? (nightish ? TONES.greyNight : TONES.wet)
    : heavy ? (nightish ? TONES.greyNight : TONES.greyDay) : TONES[phase] || TONES.day;
  const defs = `<svg class="ws-defs" width="0" height="0" aria-hidden="true"><defs>
    <radialGradient id="wsP${uid}" gradientUnits="userSpaceOnUse" cx="58" cy="18" r="70"><stop offset="0" stop-color="${tone[0]}"/><stop offset=".5" stop-color="${tone[1]}"/><stop offset="1" stop-color="${tone[2]}"/></radialGradient>
    <linearGradient id="wsB${uid}" gradientUnits="userSpaceOnUse" x1="0" y1="44" x2="0" y2="80"><stop offset="0" stop-color="${tone[1]}" stop-opacity="0"/><stop offset=".55" stop-color="${tone[3]}" stop-opacity=".75"/><stop offset="1" stop-color="${tone[4]}"/></linearGradient>
    <filter id="wsS${uid}" x="-20%" y="-30%" width="140%" height="160%"><feGaussianBlur stdDeviation="${small ? 1.3 : 1.7}"/></filter></defs></svg>`;
  const cloud = (k) => { const sh = SHAPES[k % SHAPES.length];
    const shape = `<ellipse cx="${sh.b[0]}" cy="${sh.b[1]}" rx="${sh.b[2]}" ry="${sh.b[3]}"/>${sh.c.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')}`;
    return `<svg viewBox="0 0 140 80" preserveAspectRatio="xMidYMid meet"><g filter="url(#wsS${uid})"><g fill="url(#wsP${uid})">${shape}</g><g fill="url(#wsB${uid})">${shape}</g></g></svg>`; };
  // the layers: [top %, width %, seconds per crossing, start offset 0–1, opacity]; far ones first
  const L = {
    clear: [],
    part: [[8, 20, 240, 0.15, 0.55], [30, 34, 170, 0.55, 0.85], [16, 26, 200, 0.88, 0.75]],
    grey: [[2, 30, 220, 0.1, 0.7], [14, 44, 160, 0.45, 0.9], [-4, 38, 190, 0.75, 0.85], [28, 40, 140, 0.25, 0.95], [22, 30, 175, 0.95, 0.8]],
    fog: [[6, 40, 260, 0.3, 0.55], [20, 46, 220, 0.8, 0.5]],
  };
  const lay = L[kind] || L.grey;
  const use = small ? lay.slice(0, 4) : lay;
  const cl = use.map(([y, w, d, o, a], i) => `<i class="ws-cl" style="--y:${y}%;--w:${w}%;--d:${d}s;--dl:-${(d * o).toFixed(1)}s;--o:${a}">${cloud(i + (kind === 'part' ? 1 : 0))}</i>`).join('');
  const deck = heavy && kind !== 'fog' ? '<i class="ws-deck"></i>' : '';
  return `<span class="wsky p-${phase} k-${kind}" aria-hidden="true">${defs}<i class="ws-glow"></i>${nightish && (kind === 'clear' || kind === 'part') ? '<i class="ws-stars"></i><i class="ws-stars s2"></i>' : ''}${deck}${cl}${
    kind === 'rain' || kind === 'pour' || kind === 'storm' ? `<i class="ws-rain"></i>${kind !== 'rain' ? '<i class="ws-rain r2"></i>' : ''}` : ''}${kind === 'snow' ? '<i class="ws-snow"></i><i class="ws-snow n2"></i>' : ''}${
    kind === 'fog' ? '<i class="ws-fog"></i><i class="ws-fog f2"></i>' : ''}${kind === 'storm' ? '<i class="ws-flash"></i>' : ''}</span>`;
}
// the icon for an hour: a clear sky at night is the moon
const iconAt = (c, night) => wxIcon(night && c === 'sunny' ? 'clear-night' : !night && c === 'clear-night' ? 'sunny' : c, 'wx');

// day or night for any hour: sunrise/sunset as minutes of the day (sun.sun's next_rising/next_setting – a few minutes off on
// other days, enough for a band)
function nightFn(sun) {
  const m = (t) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
  if (!sun?.rise || !sun?.set) return (t) => { const h = new Date(t).getHours(); return h < 7 || h >= 17; };
  const r = m(sun.rise); const s = m(sun.set);
  return (t) => { const x = m(t); return x < r || x >= s; };
}

// ---------- the moon (computed: the synodic month from the new moon of 6 Jan 2000) ----------
function moon(t = Date.now()) {
  const p = ((((t / 86400000 + 2440587.5) - 2451550.1) / 29.530588853) % 1 + 1) % 1;
  const names = ['Nymåne', 'Tiltagende segl', 'Første kvarter', 'Tiltagende måne', 'Fuldmåne', 'Aftagende måne', 'Sidste kvarter', 'Aftagende segl'];
  return { p, lit: (1 - Math.cos(2 * Math.PI * p)) / 2, name: names[Math.round(p * 8) % 8], toFull: Math.round(((0.5 - p + 1) % 1) * 29.53) };
}
function moonSvg(p) {
  const r = 30; const cx = 36; const cy = 36; const rx = Math.abs(Math.cos(2 * Math.PI * p)) * r;
  const wax = p < 0.5; const s1 = wax ? 1 : 0;
  const s2 = wax ? (p < 0.25 ? 0 : 1) : (p < 0.75 ? 0 : 1);
  const lit = p < 0.02 || p > 0.98 ? '' : `<path d="M${cx} ${cy - r}A${r} ${r} 0 0 ${s1} ${cx} ${cy + r}A${rx.toFixed(2)} ${r} 0 0 ${s2} ${cx} ${cy - r}Z" class="mn-lit"/>`;
  return `<svg class="wv-moon" viewBox="0 0 72 72" aria-hidden="true"><circle cx="${cx}" cy="${cy}" r="${r}" class="mn-dark"/>${lit}</svg>`;
}

// "a · b · c" that may wrap (home.css .dots): each part whole, no dot left hanging at a line end or opening the next line
const dots = (parts) => { const p = parts.filter(Boolean); return p.length ? `<span class="dots">${p.map((x) => `<span>${x}</span>`).join('')}</span>` : ''; };

// ---------- the nowcast: one sentence for the next 12 hours (+ the radar's "now") ----------
function nowcast(hours, { rainNow = null, raining = false, near = null } = {}) {
  const h = hours.slice(0, 12);
  const wet = (x) => fin(x.rain) && x.rain >= 0.1;
  if (raining || (fin(rainNow) && rainNow > 0)) {
    const dry = h.find((x, i) => i > 0 && !wet(x));
    return `Det regner nu${fin(rainNow) && rainNow > 0 ? ` · ${nf(rainNow, 1)} mm/t` : ''}${dry ? ` · ophold fra kl. ${hh(dry.t)}` : ''}`;
  }
  const first = h.find((x) => wet(x) || (fin(x.rainP) && x.rainP >= 60));
  const frost = h.find((x) => fin(x.temp) && x.temp <= 0);
  const fr = frost ? `, frost fra kl. ${hh(frost.t)}` : '';
  if (first) {
    const tot = h.reduce((a, x) => a + (fin(x.rain) ? Number(x.rain) : 0), 0);
    return `${first === h[0] ? 'Regn inden for en time' : `Regn fra ca. kl. ${hh(first.t)}`}${tot >= 0.1 ? ` · ${nf(tot, 1)} mm de næste 12 timer` : ''}${fr}`;
  }
  return `Tørvejr de næste 12 timer${fr}${fin(near) ? ` · nærmeste byge ${nf(near, 0)} km` : ''}`;
}

// ===================================================================================== the page
let D = null;                     // PG.weather.data
const sv = (k) => D?.sensors?.[k];
const val = (k) => { const e = sv(k); return e && fin(e.s) ? Number(e.s) : null; };
const ui = { hours: 24, map: 'radar', chart: 'temp', group: 'risk' };
try { Object.assign(ui, JSON.parse(localStorage.getItem('kr-ny-wx') || '{}')); } catch { /* defaults */ }
const save = () => { try { localStorage.setItem('kr-ny-wx', JSON.stringify(ui)); } catch { /* fine */ } };
// a segmented control in a section head; wide = on a phone it takes its own full row, and a label's short form [v, long, short]
// stands in there, so all the choices are seen without scrolling
const seg = (key, opts, wide = false) => `<div class="cg-seg wv-seg${wide ? ' wide' : ''}" role="group">${opts.map(([v, l, s]) => `<button type="button" class="${ui[key] === v ? 'on' : ''}" data-wv-ui="${key}" data-v="${v}" aria-pressed="${ui[key] === v}"${s ? ` aria-label="${l}"` : ''}>${s ? `<span class="l">${l}</span><span class="s">${s}</span>` : l}</button>`).join('')}</div>`;
const sec = (title, body, more = '', cls = '') => `<section class="cg-sec wv-s ${cls}"><div class="cg-sec-h"><h2>${title}</h2>${more}</div>${body}</section>`;

function nowT() { return val('temperatur') ?? (fin(D.attrs?.temperature) ? Number(D.attrs.temperature) : null); }
function windNow() {
  const w = val('vindhastighed') ?? ms(D.attrs?.wind_speed); const g = val('vindstod') ?? ms(D.attrs?.wind_gust_speed);
  const b = val('vindretning') ?? (fin(D.attrs?.wind_bearing) ? Number(D.attrs.wind_bearing) : null);
  return { w, g, b, d: dir8(b) };
}

// 1 · the sky
function hero() {
  const t = nowT(); const c = D.condition; const sun = D.sun; const phase = phaseOf(sun);
  const today = D.daily?.[0];
  const hi = fin(today?.hi) ? today.hi : val('hojeste_temperatur_i_dag'); const lo = fin(today?.lo) ? today.lo : val('laveste_temperatur_i_dag');
  const feels = fin(D.attrs?.apparent_temperature) ? Number(D.attrs.apparent_temperature) : null;
  // the house's own outdoor sensor (Overblik's card and the header show it) beside the station's figure
  const house = Number.isFinite(S.weather?.outdoor) ? S.weather.outdoor : null;
  const { w, g, d } = windNow();
  const ta = sv('temperatur')?.a || {};
  const at = ta['målt'] ? hhmm(ta['målt']) : '';
  const warn = val('varsler') || 0; const lyn = val('lyn_sidste_30_min') || 0;
  const raining = sv('binary_sensor:regner_nu')?.s === 'on';
  const chips = [
    warn ? `<span class="wv-chip warn">${warn === 1 ? 'Ét varsel' : `${warn} varsler`}</span>` : '',
    lyn ? `<span class="wv-chip warn">${nf(lyn)} lyn · 30 min</span>` : '',
    raining ? '<span class="wv-chip">Regner nu</span>' : '',
  ].join('');
  // the sun by day (its arc from sunrise to sunset), the moon by night
  let cel = '';
  const now = Date.now();
  if (sun?.rise && sun?.set) {
    const rise = Date.parse(sun.rise); const set = Date.parse(sun.set);
    if (sun.s === 'above_horizon') {
      const r0 = rise - 86400e3; const f = Math.max(0, Math.min(1, (now - r0) / (set - r0)));
      const a = Math.PI * (1 - f); const x = 100 + 86 * Math.cos(a); const y = 92 - 78 * Math.sin(a);
      const left = set - now;
      cel = `<div class="wv-cel"><svg class="wv-arc" viewBox="0 0 200 100" aria-hidden="true"><path d="M14 92A86 78 0 0 1 186 92" class="arc-bg"/><path d="M14 92A86 78 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)}" class="arc-fg"/><line x1="4" y1="92" x2="196" y2="92" class="arc-hz"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="7" class="arc-sun"/></svg>
        <div class="wv-cel-t"><b>Solnedgang ${hhmm(set)}</b><small>${Math.floor(left / 3600e3)} t ${Math.round((left % 3600e3) / 60e3)} min dagslys tilbage</small><small>Solopgang ${hhmm(rise)}</small></div></div>`;
    } else {
      const m = moon(); const toLight = rise - now;
      cel = `<div class="wv-cel">${moonSvg(m.p)}<div class="wv-cel-t"><b>${m.name} · ${nf(m.lit * 100)} % lys</b><small>Solopgang ${hhmm(rise)}${toLight > 0 ? ` om ${Math.floor(toLight / 3600e3)} t ${Math.round((toLight % 3600e3) / 60e3)} min` : ''}</small>${m.toFull > 1 && m.toFull < 29 ? `<small>Fuldmåne om ${m.toFull} dage</small>` : ''}</div></div>`;
    }
  }
  const hours = D.hourly || [];
  const night = nightFn(sun);
  const max = Math.max(1, ...hours.slice(0, 12).map((x) => (fin(x.rain) ? Number(x.rain) : 0)));
  const bars = hours.slice(0, 12).map((x, i) => {
    const r = fin(x.rain) ? Number(x.rain) : 0; const p = fin(x.rainP) ? Number(x.rainP) : null;
    return `<span class="wc-b${night(x.t) ? ' n' : ''}" data-tip="${esc(`kl. ${hh(x.t)}: ${nf(r, 1)} mm${p != null ? ` · ${nf(p)} % risiko` : ''}`)}"><i style="height:${Math.max(r > 0 ? 8 : 2, (r / max) * 100).toFixed(0)}%;--p:${p != null ? Math.max(0.35, p / 100) : 0.8}"></i>${i % 3 === 0 ? `<u>${i ? hh(x.t) : 'Nu'}</u>` : ''}</span>`;
  }).join('');
  const cast = nowcast(hours, { rainNow: val('nedbor_lige_nu'), raining, near: val('afstand_til_naermeste_regn') });
  return `<section class="cg-plate wv-hero">${skyHtml(c, phase)}
    <div class="wv-hero-in">
      <div class="wv-hero-top"><small>${['Vejret nu', at ? `målt ${at}` : ''].filter(Boolean).map(esc).join(' · ')}</small>${chips ? `<span class="wv-chips">${chips}</span>` : ''}</div>
      <div class="wv-hero-main">
        <div class="wv-now">
          <div class="wv-big">${t != null ? dg(t, 1) : '–'}</div>
          <div class="wv-cond">${iconAt(c, phase === 'night')}<b>${esc(DA[c] || c || '')}</b></div>
          <div class="wv-sub">${dots([feels != null ? `Føles som ${dg(feels)}` : '', hi != null && lo != null ? `H ${dg(hi)}` : '', hi != null && lo != null ? `L ${dg(lo)}` : '',
            house != null && t != null && Math.abs(house - t) >= 0.3 ? `ved huset ${dg(house, 1)}` : ''])}</div>
          ${w != null ? `<div class="wv-sub">${dots([`${bft(w)}${d ? ` fra ${DIRS_LONG[d]}` : ''}`, `${nf(w, 1)} m/s${g != null ? `, stød ${nf(g, 1)}` : ''}`])}</div>` : ''}
        </div>${cel}
      </div>
      ${hours.length ? `<div class="wv-cast"><b>${dots(esc(cast).split(' · '))}</b><div class="wc-bars" aria-hidden="true">${bars}</div></div>` : ''}
    </div></section>`;
}

// 2 · warnings (sensor.dmi_vejr_varsler's list: text, or objects with headline/description/level/expires)
function warnings() {
  const list = sv('varsler')?.a?.varsler;
  if (!Array.isArray(list) || !list.length) return '';
  const rows = list.slice(0, 4).map((x) => {
    const o = typeof x === 'string' ? { headline: x } : x || {};
    const lvl = Number(o.level ?? o.severity_level ?? o.niveau ?? 1);
    const end = o.expires || o.ends || o.slut;
    return `<div class="cg-banner wv-warn ${lvl >= 3 ? 'crit' : 'warn'}"><b>${esc(o.headline || o.title || o.event || 'Varsel')}</b>${o.description ? `<small>${esc(String(o.description).slice(0, 220))}</small>` : ''}${end ? `<small>Til ${esc(hhmm(end))}</small>` : ''}</div>`;
  }).join('');
  return `<div class="wv-warns">${rows}</div>`;
}

// 3 · Time for time: a column per hour – icon, the temperature on its curve, the rain as a bar; night hours on a darker band.
// The curve's band in px (mirrors .wh-curve in weather.css): the labels sit 20 px above their point, clear of the icon row.
const CURVE_TOP = 74; const CURVE_H = 70;
// a Catmull-Rom spline through the points as cubic Béziers: a soft curve that still passes every hour's temperature
const smooth = (p) => p.map(([x, y], i) => {
  if (!i) return `M${x} ${y.toFixed(2)}`;
  const a = p[i - 2] || p[i - 1]; const b = p[i - 1]; const c = p[i + 1] || p[i];
  return `C${(b[0] + (x - a[0]) / 6).toFixed(2)} ${(b[1] + (y - a[1]) / 6).toFixed(2)} ${(x - (c[0] - b[0]) / 6).toFixed(2)} ${(y - (c[1] - b[1]) / 6).toFixed(2)} ${x} ${y.toFixed(2)}`;
}).join('');
function hoursSec() {
  const hs = (D.hourly || []).slice(0, ui.hours);
  if (!hs.length) return '';
  const night = nightFn(D.sun);
  const ts = hs.map((x) => (fin(x.temp) ? Number(x.temp) : null)); const okT = ts.filter((x) => x != null);
  const lo = Math.min(...okT); const hi = Math.max(...okT); const span = Math.max(2, hi - lo);
  const y = (t) => 8 + (1 - (t - lo) / span) * 64;                 // % of the curve band (top 8 … 72)
  const pts = ts.map((t, i) => (t == null ? null : [i + 0.5, y(t)])).filter(Boolean);
  const rmax = Math.max(2, ...hs.map((x) => (fin(x.rain) ? Number(x.rain) : 0)));
  const grad = `<linearGradient id="wxTg" gradientUnits="userSpaceOnUse" x1="0" y1="${y(hi).toFixed(1)}" x2="0" y2="${(y(lo) + 0.01).toFixed(2)}"><stop offset="0" stop-color="${tColor(hi)}"/><stop offset="1" stop-color="${tColor(lo)}"/></linearGradient>`;
  const ns = hs.map((x) => night(x.t));
  const cols = hs.map((x, i) => {
    const n = ns[i]; const r = fin(x.rain) ? Number(x.rain) : 0; const p = fin(x.rainP) ? Number(x.rainP) : null;
    const mid = i > 0 && new Date(x.t).getHours() === 0;
    // one band per night: only its first and last hour are rounded
    const nc = n ? ` n${ns[i - 1] ? '' : ' ns'}${ns[i + 1] ? '' : ' ne'}` : '';
    const tip = `${sameDay(x.t, Date.now()) ? 'I dag' : dayName(x.t, 1)} kl. ${hh(x.t)}: ${DA[x.c] || x.c || ''}${fin(x.temp) ? ` · ${dg(x.temp, 1)}` : ''}${fin(x.feels) ? ` (føles ${dg(x.feels)})` : ''}${` · ${nf(r, 1)} mm`}${p != null ? ` · ${nf(p)} %` : ''}${fin(x.wind) ? ` · vind ${nf(ms(x.wind), 1)} m/s` : ''}`;
    return `<div class="wh-c${nc}${mid ? ' mid' : ''}" data-tip="${esc(tip)}"><small class="wh-h">${!i ? 'Nu' : mid ? esc(dayName(x.t, 1)) : hh(x.t)}</small>${iconAt(x.c, n)}${
      fin(x.temp) ? `<b class="wh-t" style="top:${(CURVE_TOP + (y(x.temp) * CURVE_H) / 100 - 20).toFixed(1)}px">${dg(x.temp)}</b>` : ''}<span class="wh-r"><i style="height:${r > 0 ? Math.max(6, (r / rmax) * 100).toFixed(0) : 0}%"></i></span>${
      r >= 0.1 ? `<small class="wh-mm">${nf(r, 1)}</small>` : p != null && p >= 30 ? `<small class="wh-mm p">${nf(p)} %</small>` : ''}</div>`;
  }).join('');
  const svg = `<svg class="wh-curve" viewBox="0 0 ${hs.length} 100" preserveAspectRatio="none" aria-hidden="true"><defs>${grad}</defs><path d="${smooth(pts)}" stroke="url(#wxTg)"/></svg>`;
  return sec('Time for time', `<div class="cg-plate wv-hours"><div class="wh-scroll"><div class="wh-track" style="--n:${hs.length}">${svg}${cols}</div></div></div>`,
    seg('hours', [[24, '24 t'], [48, '48 t']]));
}

// 4a · 7 dage: Apple's list – the day, its icon, the rain risk, low · the range on the week's scale · high
function daysSec() {
  const ds = D.daily || []; if (!ds.length) return '';
  const lo = Math.min(...ds.map((d) => Number(d.lo)).filter(Number.isFinite)); const hi = Math.max(...ds.map((d) => Number(d.hi)).filter(Number.isFinite));
  const span = Math.max(1, hi - lo); const t = nowT();
  const rows = ds.map((d, i) => {
    const a = ((d.lo - lo) / span) * 100; const b = ((d.hi - lo) / span) * 100;
    const dot = i === 0 && t != null && t >= d.lo - 3 && t <= d.hi + 3 ? `<i class="wd-now" style="left:${Math.max(0, Math.min(100, ((t - lo) / span) * 100)).toFixed(1)}%"></i>` : '';
    const tip = `${DA[d.c] || d.c}${fin(d.rain) ? ` · ${nf(d.rain, 1)} mm` : ''}${fin(d.wind) ? ` · vind ${nf(ms(d.wind), 1)} m/s` : ''}${fin(d.gust) ? `, stød ${nf(ms(d.gust), 0)}` : ''}`;
    return `<div class="wd-r" data-tip="${esc(tip)}"><b class="wd-d">${dayName(d.t, i)}</b><span class="wd-i">${wxIcon(d.c, 'wx')}${fin(d.rainP) && d.rainP >= 20 ? `<small>${nf(d.rainP)} %</small>` : ''}</span>
      <span class="wd-lo">${fin(d.lo) ? dg(d.lo) : ''}</span><span class="wd-bar"><i style="left:${a.toFixed(1)}%;right:${(100 - b).toFixed(1)}%;background:linear-gradient(90deg,${tColor(d.lo)},${tColor(d.hi)})"></i>${dot}</span><span class="wd-hi">${fin(d.hi) ? dg(d.hi) : ''}</span></div>`;
  }).join('');
  return sec(`${ds.length} dage`, `<div class="cg-plate wv-days">${rows}</div>`);
}

// 4b · Radar / Satellit (the integration's image entities, through /api/ha/image) with the radar's figures
function mapSec() {
  const r = sv('image:radarkort'); const s = sv('image:satellitkort');
  const have = [r?.pic && ['radar', 'Radar', r], s?.pic && ['sat', 'Satellit', s]].filter(Boolean);
  if (!have.length) return '';
  const cur = have.find(([k]) => k === ui.map) || have[0];
  const e = cur[2]; const when = cur[0] === 'radar' ? (sv('radartidspunkt')?.s || e.s) : (e.a?.seneste_billede || e.s);
  // what the radar sees around the house, as a short list (the hour's measured rain is Nedbør's and the lightning Lyn's, in Lige nu)
  const facts = [
    ['Nedbør lige nu', val('nedbor_lige_nu'), 'mm/t', 1], ['Maks inden for 5 km', val('nedbor_maks_inden_for_5_km'), 'mm/t', 1],
    ['Nærmeste regn', val('afstand_til_naermeste_regn'), 'km', 0],
  ].filter(([, v]) => v != null).map(([k, v, u, d]) => `<div><dt>${k}</dt><dd>${nf(v, d)}${u ? ` ${u}` : ''}</dd></div>`).join('');
  const img = `/api/ha/image?entity=${encodeURIComponent(e.id)}&v=${encodeURIComponent(e.s)}`;
  return sec(have.length > 1 ? 'Vejrkort' : cur[1], `<div class="cg-plate wv-map"><a class="wm-img" href="${esc(img)}" target="_blank" rel="noopener" aria-label="Åbn ${cur[1].toLowerCase()}billedet stort"><img src="${esc(img)}" alt="${cur[1]} – ${esc(e.a?.udsnit_km ? `${e.a.udsnit_km} km udsnit` : '')}" loading="lazy"><small>${cur[1]} ${fin(Date.parse(when)) ? `kl. ${hhmm(when)}` : ''}</small></a>${facts ? `<dl class="wm-facts">${facts}</dl>` : ''}</div>`,
    have.length > 1 ? seg('map', have.map(([k, l]) => [k, l])) : '');
}

// 5 · Lige nu: the tiles (only those with data), rows that fill (flex, like Favoritter)
// a drawing floats in the middle of the tile's free height; a list (top) hangs right under the figure
function tile(cls, icon, title, value, body = '', foot = '', top = false) {
  return `<div class="cg-plate wt ${cls}"><div class="wt-h">${icon}<span>${title}</span></div><div class="wt-v">${value}</div>${body ? `<div class="wt-b${top ? ' top' : ''}">${body}</div>` : ''}${foot ? `<small class="wt-f">${foot}</small>` : ''}</div>`;
}
const TI_ = {
  wind: '<svg viewBox="0 0 24 24"><path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8"/></svg>',
  drop: '<svg viewBox="0 0 24 24"><path d="M12 3.5s6 6.6 6 11a6 6 0 0 1-12 0c0-4.4 6-11 6-11Z"/></svg>',
  gauge: '<svg viewBox="0 0 24 24"><path d="M4.5 17a8 8 0 1 1 15 0"/><path d="m12 13 3.5-4"/></svg>',
  eye: '<svg viewBox="0 0 24 24"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></svg>',
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>',
  rain: '<svg viewBox="0 0 24 24"><path d="M7 14.5h9.5a4 4 0 0 0 .6-7.96A5.5 5.5 0 0 0 6.6 5.6 4.5 4.5 0 0 0 7 14.5Z"/><path d="M8 18l-1 2.5M12 18l-1 2.5M16 18l-1 2.5"/></svg>',
  cloud: '<svg viewBox="0 0 24 24"><path d="M7 18.5h9.5a4 4 0 0 0 .6-7.96A5.5 5.5 0 0 0 6.6 9.6 4.5 4.5 0 0 0 7 18.5Z"/></svg>',
  ground: '<svg viewBox="0 0 24 24"><path d="M3 16h18M6 16v-3M10 16v-5M14 16v-4M18 16v-2M5 20h14"/></svg>',
  wave: '<svg viewBox="0 0 24 24"><path d="M2.5 9c2 0 2-1.5 4-1.5s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 3-1.5M2.5 14c2 0 2-1.5 4-1.5s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 3-1.5M2.5 19c2 0 2-1.5 4-1.5s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 3-1.5"/></svg>',
  bolt: '<svg viewBox="0 0 24 24"><path d="M13 2.5 5 13.5h6l-1 8 8-11h-6l1-8Z"/></svg>',
  uv: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2"/></svg>',
};
function compass(b) {
  const to = fin(b) ? (Number(b) + 180) % 360 : 0;                 // the arrow points where the wind blows to
  return `<svg class="wt-comp" viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="34" class="c-ring"/>${[0, 90, 180, 270].map((a, i) => `<text x="${40 + 25 * Math.sin(a * Math.PI / 180)}" y="${40 - 25 * Math.cos(a * Math.PI / 180) + 3.5}" class="c-l">${['N', 'Ø', 'S', 'V'][i]}</text>`).join('')}
    ${fin(b) ? `<g transform="rotate(${to.toFixed(0)} 40 40)"><path d="M40 10 46 26H34Z" class="c-head"/><line x1="40" y1="24" x2="40" y2="66" class="c-tail"/></g>` : ''}</svg>`;
}
function ring(pct) {
  const c = 2 * Math.PI * 26; const f = Math.max(0, Math.min(100, pct)) / 100;
  return `<svg class="wt-ring" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="26" class="r-bg"/><circle cx="32" cy="32" r="26" class="r-fg" stroke-dasharray="${(c * f).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 32 32)"/></svg>`;
}
function gauge(v, lo, hi) {
  const f = Math.max(0, Math.min(1, (v - lo) / (hi - lo))); const a = Math.PI * (1 - f);
  return `<svg class="wt-gauge" viewBox="0 0 100 56" aria-hidden="true"><path d="M8 50A42 42 0 0 1 92 50" class="g-bg"/><path d="M8 50A42 42 0 0 1 ${(50 + 42 * Math.cos(a)).toFixed(1)} ${(50 - 42 * Math.sin(a)).toFixed(1)}" class="g-fg"/><circle cx="${(50 + 42 * Math.cos(a)).toFixed(1)}" cy="${(50 - 42 * Math.sin(a)).toFixed(1)}" r="4.5" class="g-dot"/></svg>`;
}
const meter = (f, cls = '') => `<span class="wt-meter ${cls}"><i style="width:${(Math.max(0, Math.min(1, f)) * 100).toFixed(0)}%"></i></span>`;
const kv = (rows) => { const r = rows.filter((x) => x && x[1] != null); return r.length ? `<dl class="wt-kv">${r.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : ''; };
function tiles() {
  const T = {}; const a = D.attrs || {};
  // the wind and its gusts are one tile (as Apple's): the figure, where it comes from, the compass, the gusts underneath
  const { w, g, b, d } = windNow(); const gMax = val('kraftigste_vindstod_i_dag');
  if (w != null || g != null) {
    T.wind = tile('wt-wind', TI_.wind, w != null ? 'Vind' : 'Vindstød', `${nf(w ?? g, 1)}<i>m/s${d ? ` fra ${d}` : ''}</i>`, compass(b),
      [w != null && g != null ? `Stød ${nf(g, 1)} m/s` : '', gMax != null ? `Maks i dag ${nf(gMax, 1)} m/s` : ''].filter(Boolean).join('<br>'));
  }
  const hum = val('luftfugtighed') ?? (fin(a.humidity) ? Number(a.humidity) : null); const dew = val('dugpunkt') ?? (fin(a.dew_point) ? Number(a.dew_point) : null);
  if (hum != null) {
    const t = nowT(); const spread = t != null && dew != null ? t - dew : null;
    T.hum = tile('wt-hum', TI_.drop, 'Fugtighed', `${nf(hum)}<i>%</i>`, ring(hum), dew != null ? dots([`Dugpunkt ${dg(dew, 1)}`, spread != null && spread < 1.5 ? 'tåge og dug sandsynlig' : '']) : '');
  }
  const p = val('lufttryk') ?? (fin(a.pressure) ? Number(a.pressure) : null);
  if (p != null) {
    const h = (D.history?.lufttryk || []).filter((x) => fin(x.mean)); let trend = '';
    if (h.length >= 4) { const dd = h.at(-1).mean - h.at(-4).mean; trend = Math.abs(dd) < 0.6 ? 'Stabilt de sidste 3 timer' : `${dd > 0 ? 'Stiger' : 'Falder'} ${nf(Math.abs(dd), 1)} hPa på 3 timer`; }
    T.pres = tile('wt-pres', TI_.gauge, 'Lufttryk', `${nf(p, 0)}<i>hPa</i>`, gauge(p, 970, 1045), trend);
  }
  const cc = val('skydaekke') ?? (fin(a.cloud_coverage) ? Number(a.cloud_coverage) : null);
  if (cc != null) {
    // the measured cover is the figure; the layers and the cloud base are the model's – the foot says so
    const lay = [['Høje', val('hoje_skyer_prognose')], ['Mellem', val('mellemhoje_skyer_prognose')], ['Lave', val('lave_skyer_prognose')]].filter(([, v]) => v != null);
    const base = val('skybase_prognose');
    T.cloud = tile('wt-cloud', TI_.cloud, 'Skyer', `${nf(cc)}<i>%</i>`, lay.length ? `<div class="wt-layers">${lay.map(([k, v]) => `<div><span>${k}</span>${meter(v / 100)}<b>${nf(v)} %</b></div>`).join('')}</div>` : '',
      dots([lay.length || base != null ? 'Prognose' : '', base != null ? `skybase ${nf(base, 0)} m` : '']), true);
  }
  const vis = val('sigtbarhed') ?? (fin(a.visibility) ? Number(a.visibility) : null);
  if (vis != null) T.vis = tile('wt-vis', TI_.eye, 'Sigtbarhed', `${nf(vis, vis < 10 ? 1 : 0)}<i>km</i>`, `<span class="wt-scale"><i style="width:${Math.min(100, (vis / 20) * 100).toFixed(0)}%"></i></span><span class="wt-ticks"><small>0</small><small>10</small><small>20+ km</small></span>`, vis >= 10 ? 'God sigt' : vis >= 4 ? 'Moderat sigt' : vis >= 1 ? 'Dårlig sigt' : 'Tåge');
  const uvH = (D.hourly || []).slice(0, 14).map((x) => Number(x.uv)).filter(Number.isFinite);
  const uv = fin(a.uv_index) ? Number(a.uv_index) : null;
  if (uv != null && (uv > 0 || uvH.some((x) => x > 0))) {             // a night of 0 says nothing
    const word = (u) => (u < 3 ? 'Lav' : u < 6 ? 'Moderat' : u < 8 ? 'Høj' : u < 11 ? 'Meget høj' : 'Ekstrem');
    const mx = uvH.length ? Math.max(...uvH) : null;
    T.uv = tile('wt-uv', TI_.uv, 'UV-indeks', `${nf(uv, 0)}<i>${word(uv)}</i>`, `<span class="wt-uvbar"><i style="--f:${Math.min(1, uv / 11).toFixed(3)}"></i></span>`, mx != null && mx > uv ? `Op til ${nf(mx, 0)} senere i dag` : '');
  }
  const sunH = val('solskinstimer_i_dag'); const rad = val('solindstraling'); const en = val('solenergi_naeste_dogn');
  if (sunH != null || rad != null) T.sun = tile('wt-sun', TI_.sun, 'Sol', sunH != null ? `${nf(sunH, 1)}<i>t i dag</i>` : `${nf(rad, 0)}<i>W/m²</i>`, kv([sunH != null && rad != null ? ['Indstråling', `${nf(rad, 0)} W/m²`] : null, en != null ? ['Næste døgn', `${nf(en, 2)} kWh/m²`] : null, val('solskinstimer_denne_maned') != null ? ['Denne måned', `${nf(val('solskinstimer_denne_maned'), 1)} t`] : null]), '', true);
  const rd = val('nedbor_i_dag');
  if (rd != null) {
    const next = val('nedbor_naeste_dogn_ensemble_median') ?? (D.hourly || []).slice(0, 24).reduce((s, x) => s + (fin(x.rain) ? Number(x.rain) : 0), 0);
    T.rain = tile('wt-rain', TI_.rain, 'Nedbør', `${nf(rd, 1)}<i>mm i dag</i>`, kv([['Sidste time', val('nedbor_malt_sidste_time') != null ? `${nf(val('nedbor_malt_sidste_time'), 1)} mm` : null], ['Næste døgn', next != null ? `${nf(next, 1)} mm` : null], ['Denne måned', val('nedbor_denne_maned') != null ? `${nf(val('nedbor_denne_maned'), 1)} mm` : null]]), '', true);
  }
  const gr = val('graestemperatur'); const jd = val('jordtemperatur_10_cm') ?? val('jordtemperatur'); const fr = val('frostrisiko_naeste_dogn');
  if (gr != null || jd != null) T.ground = tile('wt-ground', TI_.ground, 'Jord og græs', gr != null ? `${dg(gr, 1)}<i>græs</i>` : `${dg(jd, 1)}<i>jord</i>`, kv([gr != null && jd != null ? ['Jord 10 cm', dg(jd, 1)] : null, val('laveste_graestemperatur_i_dag') != null ? ['Laveste græs', dg(val('laveste_graestemperatur_i_dag'), 1)] : null, fr != null ? ['Frostrisiko', `${nf(fr)} %`] : null]), '', true);
  const wl = val('vandstand_havn');
  if (wl != null) {
    const st = sv('vandstand_prognose')?.a?.station;
    const hiW = sv('naeste_hojvande')?.s; const loW = sv('naeste_lavvande')?.s;
    T.sea = tile('wt-sea', TI_.wave, 'Vandstand', `${wl > 0 ? '+' : ''}${nf(wl, 0)}<i>cm${st ? ` i ${esc(String(st))}` : ''}</i>`, kv([val('vandtemperatur_havn') != null ? ['Vandet', dg(val('vandtemperatur_havn'), 1)] : null, fin(Date.parse(hiW)) ? ['Højvande', hhmm(hiW)] : null, fin(Date.parse(loW)) ? ['Lavvande', hhmm(loW)] : null]), '', true);
  }
  const ly = val('lyn_sidste_30_min'); const lyD = val('lyn_i_kommunen_i_dag');
  if ((ly || 0) > 0 || (lyD || 0) > 0) T.bolt = tile('wt-bolt', TI_.bolt, 'Lyn', `${nf(ly || 0)}<i>sidste 30 min</i>`, kv([val('lyn_naermeste_afstand') != null ? ['Nærmeste', `${nf(val('lyn_naermeste_afstand'), 0)} km`] : null, lyD != null ? ['I kommunen i dag', nf(lyD)] : null]), '', true);
  // drawings first, then the short ones, then the lists – so tiles of about the same height share a row (and a phone's pair)
  const out = ['wind', 'hum', 'pres', 'cloud', 'vis', 'uv', 'sun', 'rain', 'ground', 'sea', 'bolt'].map((k) => T[k]).filter(Boolean);
  if (!out.length) return '';
  return sec('Lige nu', `<div class="wv-tiles" data-n="${out.length}">${out.join('')}</div>`);
}

// 6 · Grafer: one chart at a time – the last 48 h measured (solid) and the next 48 h forecast (dashed, the ensemble's 10–90 % band)
const rowsOf = (k) => (Array.isArray(sv(k)?.a?.timer) ? sv(k).a.timer : []);
const rt = (r) => Date.parse(r.t ?? r.tid ?? r.time);
function chart({ lines = [], bands = [], bars = [], unit = '', axis = '', d = 0, zero = false }) {
  const now = Date.now(); let t0 = now - 48 * 3600e3; let t1 = now + 48 * 3600e3;
  const inR = (p) => p[0] >= t0 && p[0] <= t1;
  // only the series with points in the window: a forecast without this quantity draws (and keys) nothing
  [lines, bands, bars] = [lines, bands, bars].map((g) => g.map((s) => ({ ...s, pts: s.pts.filter(inR) })).filter((s) => s.pts.length));
  // one side empty (no forecast of it, no history yet): the other side takes the whole width instead of half a blank chart
  const ts = [...lines, ...bands, ...bars].flatMap((s) => s.pts.map((p) => p[0]));
  if (ts.length && !ts.some((t) => t > now + 3600e3)) t1 = now + 2 * 3600e3;
  if (ts.length && !ts.some((t) => t < now - 3600e3)) t0 = now - 2 * 3600e3;
  const all = [...lines.flatMap((l) => l.pts.map((p) => p[1])), ...bands.flatMap((b) => b.pts.flatMap((p) => [p[1], p[2]])), ...bars.flatMap((b) => b.pts.map((p) => p[1]))].filter(Number.isFinite);
  if (!all.length) return '<p class="cg-quiet">Ingen data til grafen endnu</p>';
  let lo = Math.min(...all); let hi = Math.max(...all);
  if (zero || bars.length) lo = Math.min(0, lo);
  const pad = (hi - lo) * 0.08 || 1; lo -= zero || bars.length ? 0 : pad; hi += pad;
  const X = (t) => ((t - t0) / (t1 - t0)) * 1000; const Y = (v) => 240 - ((v - lo) / (hi - lo)) * 230;
  const path = (pts) => pts.filter(inR).map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join('');
  const bandP = (pts) => { const q = pts.filter(inR); return q.length ? `M${q.map((p) => `${X(p[0]).toFixed(1)} ${Y(p[2]).toFixed(1)}`).join('L')}L${q.slice().reverse().map((p) => `${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join('L')}Z` : ''; };
  const bw = (1000 / ((t1 - t0) / 3600e3)) * 0.62;
  const svg = `<svg class="wg-svg" viewBox="0 0 1000 250" preserveAspectRatio="none" aria-hidden="true">
    ${[0.25, 0.5, 0.75].map((f) => `<line x1="0" x2="1000" y1="${(10 + 230 * f).toFixed(0)}" y2="${(10 + 230 * f).toFixed(0)}" class="wg-grid"/>`).join('')}
    ${bands.map((b) => `<path d="${bandP(b.pts)}" class="wg-band ${b.cls}"/>`).join('')}
    ${bars.map((b) => b.pts.filter(inR).filter((p) => p[1] > 0).map((p) => `<rect x="${(X(p[0]) - bw / 2).toFixed(1)}" y="${Y(p[1]).toFixed(1)}" width="${bw.toFixed(1)}" height="${(Y(lo) - Y(p[1])).toFixed(1)}" class="wg-bar ${b.cls}"/>`).join('')).join('')}
    ${lines.map((l) => `<path d="${path(l.pts)}" class="wg-line ${l.cls}"/>`).join('')}
    <line x1="${X(now).toFixed(1)}" x2="${X(now).toFixed(1)}" y1="0" y2="250" class="wg-now"/></svg>`;
  // the axis as HTML (text never stretches): days at midnight, the value scale at the left
  const ticks = []; const m = new Date(t0); m.setHours(24, 0, 0, 0);
  for (let t = +m; t < t1; t += 86400e3) if (X(t) > 30 && X(t) < 970) ticks.push(`<span class="wg-x" style="left:${(X(t) / 10).toFixed(2)}%">${new Date(t).toLocaleDateString('da-DK', { weekday: 'short' }).replace('.', '')}</span>`);
  const ys = [hi - pad, (hi + lo) / 2, lo + (zero || bars.length ? 0 : pad)].map((v) => `<span class="wg-y" style="top:${(Y(v) / 2.5).toFixed(2)}%">${nf(Number(v.toFixed(d)) || 0, d)}${unit}</span>`).join('');
  const leg = [...lines, ...bands, ...bars].filter((x) => x.label).map((x) => `<span><i class="${x.cls}"></i>${x.label}</span>`).join('');
  // "Nu" heads the now line (above the plot, clear of the day names); the unit of a bare scale heads the axis
  return `<div class="wg"><div class="wg-plot">${svg}${ys}${axis ? `<span class="wg-u">${axis}</span>` : ''}<span class="wg-now-l" style="left:${(X(now) / 10).toFixed(2)}%">Nu</span>${ticks.join('')}</div>${leg ? `<div class="wg-leg">${leg}</div>` : ''}</div>`;
}
function chartsSec() {
  const H = D.history || {}; const hr = D.hourly || [];
  const hist = (k, f = 'mean') => (H[k] || []).map((r) => [Number(r.t) + 1800e3, Number(r[f])]).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const fc = (f) => hr.map((x) => { const v = f(x); return [Date.parse(x.t), v == null || v === '' ? NaN : Number(v)]; }).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const ens = (k, a, b) => rowsOf(k).map((r) => [rt(r), Number(r[a]), Number(r[b])]).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]));
  const C = {
    temp: () => chart({ unit: '°', d: 0, lines: [{ pts: hist('temperatur'), cls: 'm', label: 'Målt' }, { pts: fc((x) => x.temp), cls: 'f', label: 'Prognose' }],
      bands: [{ pts: ens('laveste_temperatur_naeste_dogn_ensemble_10', 'p10', 'p90'), cls: 'b', label: '10–90 %' }] }),
    rain: () => chart({ axis: 'mm/t', d: 1, zero: true, bars: [{ pts: hist('nedbor_malt_sidste_time', 'max'), cls: 'bm', label: 'Målt' }, { pts: fc((x) => x.rain), cls: 'bf', label: 'Prognose' }] }),
    // each quantity keeps its colour (gusts orange, mean wind white); measured is solid, the forecast dashed – one key says so
    wind: () => chart({ axis: 'm/s', d: 0, zero: true, lines: [{ pts: hist('vindstod', 'max'), cls: 'g', label: 'Stød' }, { pts: hist('vindhastighed'), cls: 'm', label: 'Middelvind' }, { pts: fc((x) => ms(x.gust)), cls: 'gf' }, { pts: fc((x) => ms(x.wind)), cls: 'mf', label: 'Prognose' }] }),
    pres: () => chart({ axis: 'hPa', d: 0, lines: [{ pts: hist('lufttryk'), cls: 'm', label: 'Målt' }, { pts: fc((x) => x.p), cls: 'f', label: 'Prognose' }] }),
  };
  const opts = [['temp', 'Temperatur'], ['rain', 'Nedbør'], ['wind', 'Vind'], ['pres', 'Lufttryk']];
  if (!C[ui.chart]) ui.chart = 'temp';
  return sec('Grafer', `<div class="cg-plate wv-chart">${C[ui.chart]()}</div>`, seg('chart', opts, true));
}

// 7 · Alle målinger: the integration's sensors in the HA page's groups (iOS grouped lists); risks coloured, zeros said once
const SHORT = { next: 'Døgn', now: 'Nu', month: 'Måned', model: 'Model' };   // the groups' names on a phone
const GROUPS = [
  ['risk', 'Risiko', ['frostrisiko_naeste_dogn', 'tagerisiko_naeste_dogn', 'snerisiko_naeste_dogn', 'risiko_for_over_5_mm_sne_pa_6_timer_naeste_dogn', 'risiko_for_over_10_mm_sne_pa_6_timer_naeste_dogn', 'risiko_for_over_15_mm_sne_pa_6_timer_naeste_dogn', 'risiko_for_kraftig_regn_naeste_dogn', 'risiko_for_over_16_mm_regn_pa_3_timer_naeste_dogn', 'risiko_for_skybrud_naeste_dogn', 'risiko_for_over_24_mm_regn_pa_6_timer_naeste_dogn', 'risiko_for_over_35_mm_regn_pa_6_timer_naeste_dogn', 'risiko_for_over_30_mm_regn_pa_et_dogn', 'risiko_for_over_50_mm_regn_pa_et_dogn', 'risiko_for_stormstod_naeste_dogn', 'risiko_for_orkanstod_naeste_dogn', 'risiko_for_storm_naeste_dogn', 'risiko_for_orkan_naeste_dogn', 'lynrisiko_naeste_dogn', 'nedborstype_prognose']],
  ['next', 'Næste døgn', ['laveste_temperatur_naeste_dogn_ensemble_10', 'hojeste_temperatur_naeste_dogn_ensemble_90', 'nedbor_naeste_dogn_ensemble_median', 'sne_naeste_dogn_ensemble_median_vand', 'kraftigste_vindstod_naeste_dogn_ensemble_90', 'hojeste_middelvind_naeste_dogn_ensemble_median']],
  ['now', 'Målt nu', ['temperatur', 'luftfugtighed', 'dugpunkt', 'lufttryk', 'lufttryk_ved_stationen', 'vindhastighed', 'vindstod', 'kraftigste_vindstod_sidste_time', 'vindretning', 'sigtbarhed', 'skydaekke', 'observeret_vejr', 'solindstraling', 'solskin_sidste_time', 'graestemperatur', 'jordtemperatur', 'hojeste_temperatur_sidste_12_timer', 'laveste_temperatur_sidste_12_timer', 'middeltemperatur_sidste_time', 'hojeste_temperatur_sidste_time', 'laveste_temperatur_sidste_time', 'middelvind_sidste_time', 'laveste_vind', 'snedybde', 'snedaekke']],
  ['today', 'I dag', ['nedbor_i_dag', 'middeltemperatur_i_dag', 'hojeste_temperatur_i_dag', 'laveste_temperatur_i_dag', 'solskinstimer_i_dag', 'graddage_i_dag', 'middelvind_i_dag', 'kraftigste_vindstod_i_dag', 'middel_luftfugtighed_i_dag', 'torkeindeks', 'fordampning_i_dag', 'kraftigste_30_min_nedbor_i_dag', 'middel_lufttryk_i_dag', 'middel_solindstraling_i_dag', 'hojeste_middelvind_i_dag', 'laveste_graestemperatur_i_dag', 'jordtemperatur_10_cm', 'bladfugt_i_dag', 'lyn_i_kommunen_i_dag', 'snedybde_i_kommunen']],
  ['month', 'Måneden', ['middeltemperatur_denne_maned', 'nedbor_denne_maned', 'solskinstimer_denne_maned', 'graddage_denne_maned', 'dage_med_regn_1_mm_denne_maned', 'dage_med_meget_regn_10_mm_denne_maned', 'frostdage_denne_maned', 'isdage_denne_maned', 'sommerdage_denne_maned', 'tropenaetter_denne_maned']],
  ['model', 'Modellen', ['skybase_prognose', 'lave_skyer_prognose', 'mellemhoje_skyer_prognose', 'hoje_skyer_prognose', 'nulgradsgraense_hojde', 'tordenenergi_cape', 'sigtbarhed_prognose', 'solindstraling_prognose', 'solenergi_naeste_dogn', 'sne_pa_jorden_prognose_vand']],
];
const label = (k) => { const n = String(sv(k)?.n || k.replace(/_/g, ' ')).replace(/^DMI Vejr\s+/i, ''); return n.charAt(0).toUpperCase() + n.slice(1); };
function valueOf(k) {
  const e = sv(k); if (!e || e.s === 'unknown' || e.s === 'unavailable' || e.s === '') return null;
  if (fin(e.s)) { const n = Number(e.s); const d = Math.abs(n) >= 100 || Number.isInteger(n) ? 0 : 1; return `${nf(n, d)}${e.u ? ` ${e.u === '°C' ? '°' : e.u}` : ''}`.replace(' °', '°'); }
  if (fin(Date.parse(e.s)) && /\d{4}-\d\d-\d\dT/.test(e.s)) return `${sameDay(e.s, Date.now()) ? '' : `${dayName(e.s, 1)} `}${hhmm(e.s)}`;
  return esc(e.s);
}
function detailsSec() {
  const have = GROUPS.map(([id, t, keys]) => [id, t, keys.filter((k) => valueOf(k) != null)]).filter(([, , ks]) => ks.length);
  if (!have.length) return '';
  const g = have.find(([id]) => id === ui.group) || have[0];
  let rows; let foot = '';
  if (g[0] === 'risk') {
    const pct = (k) => (fin(sv(k)?.s) ? Number(sv(k).s) : null);
    const ks = g[2].slice().sort((a, b) => (pct(b) ?? -1) - (pct(a) ?? -1));
    const zero = ks.filter((k) => pct(k) === 0); const shown = ks.filter((k) => pct(k) !== 0);
    rows = shown.map((k) => { const p = pct(k); const tone = p == null ? '' : p < 10 ? 'lo' : p < 30 ? 'mid' : p < 60 ? 'hi' : 'crit'; return `<div class="wl-r"><span>${esc(label(k).replace(/ næste døgn$/i, ''))}</span><b class="wl-${tone}">${valueOf(k)}</b></div>`; }).join('');
    if (zero.length) foot = `<p class="wl-zero">Ingen risiko (0 %): ${esc(zero.map((k) => label(k).replace(/ næste døgn$/i, '').replace(/^Risiko for /i, '').toLowerCase()).join(', '))}</p>`;
  } else rows = g[2].map((k) => `<div class="wl-r"><span>${esc(label(k))}</span><b>${valueOf(k)}</b></div>`).join('');
  return sec('Alle målinger', `<div class="cg-plate wv-list"><div class="wl-in">${rows}</div></div>${foot}`, seg('group', have.map(([id, t]) => [id, t, SHORT[id]]), true));
}

function page() {
  const p = PG.weather;
  pgLoad('weather', TOOL_PATH.weather, 60_000);                 // no-op while fresh; the engine redraws the page when it lands
  const station = p?.data?.sensors?.temperatur?.a?.station;
  const head = toolHead('weather', station ? `DMI · ${esc(String(station))}` : 'DMI');
  if (!p?.data) return `${head}<p class="cg-quiet">${p?.err ? `Kunne ikke hente vejret: ${esc(p.err)}` : 'Henter vejret …'}</p>`;
  D = p.data;
  if (!D.entity) return `${head}<p class="cg-quiet">Home Assistant har ingen vejr-enhed</p>`;
  return `${head}<div class="wv-page">${hero()}${warnings()}${hoursSec()}<div class="wv-pair">${daysSec()}${mapSec()}</div>${tiles()}${chartsSec()}${detailsSec()}</div>`;
}

// ===================================================================================== the card on Overblik (home.js today())
// The engine's /api/weather (S.weather: now, 12 hours, 6 days; wind in m/s) and sun.sun: the sky, the temperature, its words,
// the next 8 hours, the rain sentence, as many days as the agenda beside it has rows. The whole card opens Vejr.
export function homeCard(days = 5) {
  const w = S.weather; if (!w?.entity) return '';
  const t = Number.isFinite(w.outdoor) ? w.outdoor : w.temperature;
  const sunE = ent('sun.sun'); const sun = sunE ? { elev: sunE.a?.elevation, s: sunE.s, rise: sunE.a?.next_rising, set: sunE.a?.next_setting } : null;
  const phase = phaseOf(sun); const night = nightFn(sun);
  const today = w.daily?.[0]; const c = w.condition;
  const hrs = (w.hourly || []).slice(0, 8).map((h, i) => `<span class="wxc-h"><small>${i ? hh(h.t) : 'Nu'}</small>${iconAt(h.c, night(h.t))}<b>${fin(h.temp) ? dg(h.temp) : ''}</b></span>`).join('');
  const lo = Math.min(...(w.daily || []).slice(1, 1 + days).map((d) => Number(d.lo)).filter(Number.isFinite));
  const hi = Math.max(...(w.daily || []).slice(1, 1 + days).map((d) => Number(d.hi)).filter(Number.isFinite));
  const span = Math.max(1, hi - lo);
  const ds = (w.daily || []).slice(1, 1 + days).map((d) => `<span class="wxc-d"><b>${dayName(d.t, 1)}</b>${wxIcon(d.c, 'wx')}<small>${fin(d.lo) ? dg(d.lo) : ''}</small><span class="wxc-bar"><i style="left:${(((d.lo - lo) / span) * 100).toFixed(0)}%;right:${(100 - ((d.hi - lo) / span) * 100).toFixed(0)}%;background:linear-gradient(90deg,${tColor(d.lo)},${tColor(d.hi)})"></i></span><small>${fin(d.hi) ? dg(d.hi) : ''}</small></span>`).join('');
  const cast = nowcast(w.hourly || []);
  const wind = fin(w.wind) ? `${nf(w.wind, 0)} m/s${dir8(w.windBearing) ? ` fra ${dir8(w.windBearing)}` : ''}` : '';
  return `<button type="button" class="cg-plate wxc" data-view="weather" aria-label="${esc(`Vejret: ${fin(t) ? dg(t, 1) : ''} ${DA[c] || c || ''}. ${cast}. Åbn vejret`)}">${skyHtml(c, phase, true, 'c')}
    <span class="wxc-in"><span class="wxc-top"><span class="wxc-t">${fin(t) ? dg(t, 1) : '–'}</span><span class="wxc-c">${iconAt(c, phase === 'night')}<b>${esc(DA[c] || c || '')}</b><small>${[today && fin(today.hi) ? `H ${dg(today.hi)} · L ${dg(today.lo)}` : '', wind].filter(Boolean).join(' · ')}</small></span></span>
      <span class="wxc-cast">${dots(esc(cast).split(' · '))}</span>
      ${hrs ? `<span class="wxc-hours">${hrs}</span>` : ''}
      ${ds ? `<span class="wxc-days">${ds}</span>` : ''}</span></button>`;
}

// the tiles per row: as many as fit at ≥ 190 px (150 on a phone), evened out over the rows (11 = 4 + 4 + 3, never 5 + 5 + 1)
function tilesPer(box) {
  const n = box.children.length; const w = box.clientWidth; if (!n || !w) return;
  const gap = parseFloat(getComputedStyle(box).columnGap) || 12;
  const fit = Math.min(n, Math.max(1, Math.floor((w + gap) / ((w < 600 ? 150 : 190) + gap))));   // a phone: two across
  let per = Math.ceil(n / Math.ceil(n / fit));
  // one tile alone on the last row: fewer columns when that evens the rows (10 at three across = 5 × 2, not 3 + 3 + 3 + 1)
  if (per > 2 && n % per === 1) for (let q = per - 1; q >= 2; q--) if (n % q === 0 || n % q >= q - 1) { per = q; break; }
  if (box.style.getPropertyValue('--per') !== String(per)) box.style.setProperty('--per', String(per));
}
// a redraw (new figures, the minute) replaces the page's markup and so restarts the clouds' CSS animation: every new sky
// takes their phase from one clock instead, so they sail on where they were
const T0 = Date.now();
function keepSky(root) {
  const s = (Date.now() - T0) / 1000;
  for (const c of root.querySelectorAll('.ws-cl')) {
    const d = parseFloat(c.style.getPropertyValue('--d')); const dl = parseFloat(c.style.getPropertyValue('--dl'));
    if (d > 0 && Number.isFinite(dl)) c.style.animationDelay = `${(-((s - dl) % d)).toFixed(2)}s`;
  }
}
// the hour strip keeps its scroll across redraws (and fades the edge it can still scroll to)
let hourX = 0;
function edges(el) {
  el.classList.toggle('fl', el.scrollLeft > 2);
  el.classList.toggle('fr', el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
}
const tileObs = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((es) => { for (const e of es) tilesPer(e.target); });

// ===================================================================================== wiring
// the living sky (wxsky.js): the weather right now, fetched every two minutes; the CSS sky above stays as its fallback
let skyNow = null;
async function readSky() { try { const r = await fetch('/api/weather/sky', { credentials: 'same-origin' }); if (r.ok) { const j = await r.json(); if (j?.condition) skyNow = j; } } catch { /* the last figures stand */ } }
function skyParams() {
  const w = skyNow || (S.weather?.entity ? { condition: S.weather.condition, temp: S.weather.temperature, wind: S.weather.wind, bearing: S.weather.windBearing } : null);
  if (!w) return null;
  const e = ent('sun.sun'); const el = Number(e?.a?.elevation); const az = Number(e?.a?.azimuth);
  return { sun: Number.isFinite(el) && Number.isFinite(az) ? { el, az } : null, weather: w };
}

export function init(cg) {
  readSky(); setInterval(() => { if (!document.hidden) readSky(); }, 120_000);
  setTimeout(() => startSky(skyParams), 400);
  // the page exists only here: the engine's lists learn it (the classic page never loads this file)
  if (!TOOL_PAGES.some(([k]) => k === 'weather')) TOOL_PAGES.push(['weather', 'Vejr', ICON, '#38bdf8']);
  if (!FAMILY_TOOLS.includes('weather')) FAMILY_TOOLS.push('weather');
  TOOL_PATH.weather = '/api/x/weather';
  cg.tool('weather', () => page());
  // after every drawing of the page (the engine's, or a segment's own below)
  const after = (box) => {
    const t = box.querySelector('.wv-tiles'); if (t) { tilesPer(t); tileObs?.observe(t); }
    const h = box.querySelector('.wh-scroll'); if (h) { h.scrollLeft = hourX; edges(h); }
    keepSky(box);
  };
  cg.toolDone((view, box) => { if (view === 'weather') after(box); else hourX = 0; });
  document.addEventListener('scroll', (e) => { const el = e.target; if (el?.classList?.contains('wh-scroll')) { hourX = el.scrollLeft; edges(el); } }, { capture: true, passive: true });
  const wc = document.getElementById('cgWxCard');
  if (wc && typeof MutationObserver !== 'undefined') new MutationObserver(() => keepSky(wc)).observe(wc, { childList: true });
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-wv-ui]'); if (!b) return;
    const k = b.dataset.wvUi; const v = /^\d+$/.test(b.dataset.v) ? Number(b.dataset.v) : b.dataset.v;
    if (ui[k] === v) return; ui[k] = v; save();
    const box = document.getElementById('toolView'); if (box && S.view === 'weather') { setHtml(box, page()); after(box); }
  });
  // the page refreshes itself while it is open (the forecast is cached 20 min on the server, the sensors are live)
  setInterval(() => { if (S.view === 'weather' && !document.hidden) pgLoad('weather', TOOL_PATH.weather, 60_000); else if (S.view !== 'weather') hourX = 0; }, 30_000);
  // a link straight to #k=weather that arrived before this module: read the address again
  if (/[#&]k=weather\b/.test(location.hash)) setTimeout(() => window.dispatchEvent(new PopStateEvent('popstate')), 0);
}
