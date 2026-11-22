// Kontrolrum "ny" · rum.js – AREA: Styring as the house's own room control (Claude AI, 2026-11-18; owner: "se på hvordan det er bygget i HA").
// The rooms, their light profiles, lamps, buttons, info and media come straight from Home Assistant's "Alle Rum" and Varme Center
// (server/rooms.js, /api/x/rooms). A room with a thermostat gets the Varme Center's big tile (gauge, figures, 24 h graph, light bar and
// quick buttons), the others a compact comfort tile. A tap opens the room as one scrolling sheet – no tabs. The page is one fixed frame;
// only the parts whose content changed are redrawn, so a slider, a drag or the scroll never jumps.
// If Home Assistant's page can't be read, the former Styring (styring.js) stands in.
import { S, esc, api, toast, renderTool, canControl, nf, wxIcon } from '/app.js';
import { MDI } from './rum-icons.js';
import { oldStyring, flags } from './styring.js';

let cg = null; let D = null; let mode = 'new'; let busy = false; let openId = null; let drag = 0; let lb = null; let skipClick = 0; let WX = null; let wxAt = 0;
const pend = {};                                   // id → { s, until, … }: what a press should lead to, until HA has caught up
const arm = {};                                    // id → when a second press confirms (turning off something that matters)
const stepT = {};                                  // climate id → the waiting temperature change

const icon = (n, fb = 'toggle-switch-outline') => { const p = MDI[String(n || '').replace(/^mdi:/, '')] || MDI[fb]; return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${p}"/></svg>`; };
const st = (id) => { const e = D?.states?.[id]; const p = pend[id]; if (p && Date.now() < p.until) return { ...(e || {}), ...p }; if (p) delete pend[id]; return e; };
const on = (id) => ['on', 'open', 'playing', 'heat', 'cleaning'].includes(st(id)?.s);
const num = (id) => { const x = Number(st(id)?.s); return id && st(id) && st(id).s !== '' && Number.isFinite(x) ? x : null; };
const fin = (x) => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const dead = (e) => !e || e.s === 'unavailable' || e.s === 'unknown';
const live = (id) => { const e = st(id); return !!e && !dead(e) && !['off', 'standby'].includes(e.s); };
const roomOf = (id) => D?.rooms?.find((r) => r.id === id);
// a lamp's name without the room in front of it ("Garage PC" in Garagen → "PC") – whole words only
const nameOf = (x, r) => { let n = x.name || st(x.id)?.n || x.id.split('.')[1].replace(/_/g, ' '); const a = String(r?.name || '').replace(/(et|en)$/i, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const t = a ? n.replace(new RegExp(`^${a}(en|et|e|n|t)?[\\s\\-–:·_]+`, 'i'), '') : n; if (t && !/^\d+$/.test(t)) n = t; return n[0].toUpperCase() + n.slice(1); };
const deg = (x) => (x == null ? '–' : `${nf(x, 1)}°`);
const clock = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const span = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} t${m % 60 ? ` ${m % 60} min` : ''}`; };
const short = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m < 60 ? `${m} min` : `${Math.round(m / 60)} t`; };

// ---------- the words for a state ----------
const OPENING = new Set(['door', 'window', 'opening', 'garage_door', 'garage']);
const PRESENT = new Set(['occupancy', 'presence', 'motion', 'moving']);
function word(id) {
  const e = st(id); if (dead(e)) return 'Ikke tilgængelig'; const d = id.split('.')[0];
  if (d === 'binary_sensor') { if (e.dc === 'lock') return e.s === 'on' ? 'Ulåst' : 'Låst'; if (OPENING.has(e.dc)) return e.s === 'on' ? 'Åben' : 'Lukket'; if (PRESENT.has(e.dc)) return e.s === 'on' ? 'Registreret' : 'Ingen'; return e.s === 'on' ? 'Til' : 'Fra'; }
  if (d === 'automation') return e.s === 'on' ? 'Aktiv' : 'Slået fra';
  if (d === 'sensor') { const x = Number(e.s); return `${Number.isFinite(x) ? nf(x, Math.abs(x) >= 100 ? 0 : 1) : e.s}${e.u ? ` ${e.u}` : ''}`; }
  if (d === 'valve') return e.s === 'open' ? 'Åben' : 'Lukket';
  return e.s === 'on' ? 'Til' : 'Fra';
}
const VAC = { cleaning: 'Støvsuger', docked: 'I dock', returning: 'På vej hjem', paused: 'På pause', idle: 'Klar', error: 'Fejl' };
const MEDIA = { playing: 'Spiller', paused: 'På pause', idle: 'Klar', standby: 'Standby', off: 'Slukket', on: 'Tændt' };
const COL = { heat: '#ff8a3d', cold: '#58aaf8', ok: '#5bc99a', warm: '#f2c14e', open: '#a78bfa', idle: '#a9b2c2' };

// what the room is doing, in a few words (the same priorities as the room tiles in Home Assistant)
function statusOf(r) {
  const a = r.alert; if (a?.entity) { const e = st(a.entity); const x = Number(e?.s); if (e && (a.above != null ? x > a.above : on(a.entity))) return { t: a.active, hot: true }; }
  for (const x of r.status) { const e = st(x.entity); if (!e) continue; if (x.kind === 'media' && e.s === 'playing') return { t: `${x.name} spiller`, hot: true }; if (x.kind === 'vacuum' && e.s === 'cleaning') return { t: `${x.name} støvsuger`, hot: true }; if (x.text && on(x.entity)) return { t: x.text, hot: true }; }
  if (r.opening && on(r.opening)) return { t: 'Noget står åbent', warn: true };
  const n = r.lights.filter((l) => on(l.id)).length;
  return { t: n ? `${n === 1 ? 'Ét lys' : `${n} lys`} tændt` : 'Slukket' };
}
const lit = (r) => (r.light && st(r.light) ? on(r.light) : r.lights.some((l) => on(l.id)));
const tempOf = (r) => num(r.temp) ?? fin(st(r.climate)?.cur);
const humOf = (r) => num(r.hum) ?? fin(st(r.climate)?.hum);
const manual = (r) => !!(r.override && on(r.override)) || st(r.timer)?.s === 'active';
const isOpen = (r) => !!(r.opening && on(r.opening));

// the thermostat's state in a word and a colour – the Varme Center's order
function heatOf(r) {
  const c = st(r.climate); const t = tempOf(r); const tgt = fin(c?.tgt); const open = isOpen(r); const valve = fin(c?.valve);
  const heating = c?.act === 'heating' && !open && (valve == null || valve > 0); const d = t != null && tgt != null ? t - tgt : null; let w; let k;
  if (dead(c)) { w = 'Termostat offline'; k = 'idle'; } else if (open) { w = 'Vindue/dør åben'; k = 'open'; } else if (c.s === 'off') { w = 'Slukket'; k = 'idle'; } else if (heating) { w = 'Varmer nu'; k = 'heat'; }
  else if (d != null && d < -0.4) { w = `Under mål −${nf(-d, 1)}°`; k = 'cold'; } else if (d != null && d > 0.7) { w = `Over mål +${nf(d, 1)}°`; k = 'warm'; } else if (t == null) { w = 'Ingen data'; k = 'idle'; } else { w = 'På mål'; k = 'ok'; }
  return { w, k, col: COL[k], heating, t, tgt, valve, open };
}

// rooms without a thermostat: how comfortable is it? The worst thing wins.
const BAND = { sovevaerelse: { t: [16, 19], h: [40, 60], sleep: true }, lille_wc: { t: [19, 23], h: [40, 60] }, badevaerelse: { t: [22, 26], h: [40, 70] }, bryggers: { t: [17, 24], h: [35, 65] } };
function comfortOf(r) {
  const b = BAND[r.key] || { t: [20, 23], h: [40, 60] }; const t = tempOf(r); const h = humOf(r); const c = num(r.co2); const out = [];
  if (t != null) { if (t > b.t[1] + 1.5) out.push([3, b.sleep ? 'Over sovetemp.' : 'For varmt', COL.heat]); else if (t > b.t[1] + 0.25) out.push([1, 'Lidt varmt', COL.warm]); if (t < b.t[0] - 1.5) out.push([3, b.sleep ? 'Under sovetemp.' : 'For koldt', COL.cold]); else if (t < b.t[0] - 0.25) out.push([1, 'Lidt køligt', COL.cold]); }
  if (h != null) { if (h < b.h[0] - 10) out.push([3, 'Meget tør luft', COL.warm]); else if (h < b.h[0]) out.push([1, 'Tør luft', COL.warm]); if (h > b.h[1] + 10) out.push([3, 'Meget fugtigt', COL.cold]); else if (h > b.h[1]) out.push([1, 'Fugtigt', COL.cold]); }
  if (c != null) { if (c >= 1400) out.push([3, 'Luft ud nu', COL.heat]); else if (c >= 1000) out.push([2, 'Luft ud', COL.warm]); }
  const top = out.reduce((a, x) => (x[0] > (a?.[0] ?? 0) ? x : a), null);
  return { band: b, t: top ? top[1] : (b.sleep ? 'God sovetemp.' : 'Behageligt'), col: top ? top[2] : COL.ok, range: `${b.t[0]}–${b.t[1]}°${b.sleep ? ' søvn' : ''}` };
}

// ---------- the pieces of a tile ----------
function gauge(h) {
  const lo = h.tgt != null ? h.tgt - 4 : 14; const hi = h.tgt != null ? h.tgt + 4 : 28; const a = h.t == null ? 0 : clamp((h.t - lo) / (hi - lo), 0, 1) * 270;
  return `<div class="rm-g" style="--a:${a.toFixed(1)}deg"><i class="rm-gr"></i>${h.tgt != null ? '<i class="rm-gt"></i>' : ''}${h.t != null ? '<i class="rm-gk"></i>' : ''}<div class="rm-gc"><b>${deg(h.t)}</b>${h.tgt != null ? `<small>Mål ${deg(h.tgt)}</small>` : ''}</div></div>`;
}
function metrics(r, h) {
  const c = st(r.climate); const rows = []; const add = (l, v, p, col) => rows.push(`<div class="rm-m"><span>${l}</span><i><u style="width:${clamp(p, 0, 100).toFixed(0)}%;background:${col}"></u></i><b>${v}</b></div>`);
  const hum = humOf(r); if (hum != null) add('Fugt', `${nf(hum, 0)} %`, hum, '#60a5fa');
  const co2 = num(r.co2); if (co2 != null) add('CO₂', nf(co2, 0), ((co2 - 400) / 1200) * 100, co2 < 800 ? COL.ok : co2 < 1000 ? '#a3d65c' : co2 < 1400 ? '#ff9a4d' : '#ff5d73');
  if (h.valve != null) add('Ventil', `${nf(h.valve, 0)} %`, h.valve, COL.heat);
  const feel = num(r.comfort); if (feel != null) add('Føles', deg(feel), ((feel - 14) / 14) * 100, h.col);
  const bat = fin(c?.bat); if (bat != null) add('Batteri', `${nf(bat, 0)} %`, bat, bat <= 20 ? '#ff5d73' : bat <= 40 ? COL.warm : COL.ok);
  return rows.join('');
}
// a soft line through the points that never swings past them (monotone cubic)
function curve(p) {
  const n = p.length; const d = p.slice(0, -1).map((a, i) => (p[i + 1][1] - a[1]) / (p[i + 1][0] - a[0]));
  const m = p.map((_, i) => (!i ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]))); const f = (x) => x.toFixed(1);
  let s = `M${f(p[0][0])} ${f(p[0][1])}`;
  for (let i = 0; i < n - 1; i += 1) { const h = (p[i + 1][0] - p[i][0]) / 3; s += `C${f(p[i][0] + h)} ${f(p[i][1] + m[i] * h)} ${f(p[i + 1][0] - h)} ${f(p[i + 1][1] - m[i + 1] * h)} ${f(p[i + 1][0])} ${f(p[i + 1][1])}`; }
  return s;
}
function spark(r, tgt, now, bare) {
  const v = [...(D.hist?.[r.id] || [])]; if (now != null) v.push(now); if (v.length < 2) return '';
  const lo = Math.min(...v); const hi = Math.max(...v); const a = Math.min(lo, tgt ?? lo) - 0.2; const b = Math.max(hi, tgt ?? hi) + 0.2; const y = (x) => (36 - ((x - a) / (b - a)) * 32).toFixed(1);
  const soft = v.map((x, i) => (i && i < v.length - 1 ? (v[i - 1] + 2 * x + v[i + 1]) / 4 : x));   // hour-to-hour jitter out, the course stays
  const line = curve(soft.map((x, i) => [(i / (v.length - 1)) * 200, Number(y(x))]));
  return `<div class="rm-sp${bare ? ' bare' : ''}"><svg viewBox="0 0 200 40" preserveAspectRatio="none" aria-hidden="true"><path class="a" d="${line}L200 40L0 40Z"/>${tgt != null ? `<path class="t" d="M0 ${y(tgt)}L200 ${y(tgt)}"/>` : ''}<path class="l" d="${line}"/></svg>${bare ? '' : `<span>24 t</span><span>${nf(lo, 1)}° – ${nf(hi, 1)}°</span>`}</div>`;
}
const chip = (t, cls = '') => `<span class="rm-chip ${cls}">${esc(t)}</span>`;
function chips(r) {
  const out = [];
  if (r.presence && st(r.presence)) { const e = st(r.presence); out.push(on(r.presence) ? chip('Tilstede', 'ok') : chip(e.lc ? `Tomt ${short(Date.now() - e.lc)}` : 'Tomt')); }
  for (const x of r.status) { const e = st(x.entity); if (!e) continue; if (x.kind === 'media') { if (e.s === 'playing') out.push(chip(e.t || e.app ? `${x.name} · ${e.t || e.app}` : `${x.name} spiller`, 'hot')); } else if (x.kind === 'vacuum') { if (e.s === 'cleaning') out.push(chip(`${x.name} støvsuger`, 'hot')); } else if (on(x.entity)) out.push(chip(x.text || `${x.name} tændt`, 'hot')); }
  const a = r.alert; if (a?.entity && st(a.entity)) { const x = Number(st(a.entity).s); if (a.above != null ? x > a.above : on(a.entity)) out.push(chip(a.active, 'hot')); }
  if (isOpen(r)) out.push(chip('Åbent', 'open'));
  if (r.profile && !dead(st(r.profile.id))) { const v = st(r.profile.id).s; out.push(chip(r.profile.options.find((o) => o.value === v)?.label || v)); }
  if (manual(r)) out.push(chip('Manuel', 'warm'));
  return out.join('');
}
function lightBar(r) {
  const id = r.light || (r.lights.length === 1 ? r.lights[0].id : ''); const e = id && st(id); if (!e || dead(e)) return '';
  const is = on(id); const dim = id.startsWith('light.') && (e.cm || []).some((m) => m !== 'onoff'); const pct = e.b ? clamp(Math.round((e.b / 255) * 100), 1, 100) : 100; const col = is && e.rgb ? `rgb(${e.rgb.join(',')})` : '#ffc861';
  return `<button type="button" class="rm-lb${is ? ' on' : ''}" data-rm-lb="${esc(id)}" data-room="${esc(r.id)}" data-dim="${dim ? 1 : 0}" data-p="${pct}" style="--p:${is ? (dim ? pct : 100) : 0}%;--lc:${col}" aria-pressed="${is}" aria-label="${esc(`${r.name}: lys`)}">${icon('lightbulb')}<span>Lys</span><b>${is ? (dim ? `${pct} %` : 'Tændt') : 'Fra'}</b></button>`;
}
function dock(r) {
  if (!canControl()) return `<div class="rm-dock"><button type="button" class="rm-go wide" data-rm-open="${esc(r.id)}">Se rummet</button></div>`;
  const q = (r.quick || []).filter((x) => st(x.id)).map((x) => { const is = x.id.startsWith('media_player.') ? live(x.id) : on(x.id); const sure = arm[x.id] > Date.now(); const name = nameOf(x, r);
    return `<button type="button" class="rm-q${is ? ' on' : ''}${sure ? ' sure' : ''}" data-rm-t="${esc(x.id)}" aria-pressed="${is}" title="${esc(sure ? 'Tryk igen for at slukke' : name)}" aria-label="${esc(sure ? `${name}: tryk igen for at slukke` : name)}" ${dead(st(x.id)) ? 'disabled' : ''}>${icon(x.icon, x.id.startsWith('media_player.') ? 'television' : 'toggle-switch-outline')}</button>`; }).join('');
  return `<div class="rm-dock">${lightBar(r)}${q}<button type="button" class="rm-go" data-rm-open="${esc(r.id)}">Styring</button></div>`;
}
const nameBtn = (r, sub, col) => `<span class="rm-ic">${icon(r.icon, 'home-automation')}</span><button type="button" class="rm-name" data-rm-open="${esc(r.id)}" aria-haspopup="dialog"><b>${esc(r.name)}</b><small${col ? ` style="color:${col}"` : ''}>${esc(sub)}</small></button>`;

// ---------- outside: the weather through the day, as the Varme Center's Udendørs ----------
const COMPASS = ['N', 'NNØ', 'NØ', 'ØNØ', 'Ø', 'ØSØ', 'SØ', 'SSØ', 'S', 'SSV', 'SV', 'VSV', 'V', 'VNV', 'NV', 'NNV'];
const hm = (t) => clock(t).replace(':', '.');
const toMs = (v, u) => { const n = fin(v); return n == null ? null : u === 'm/s' ? n : u === 'mph' ? n * 0.44704 : u === 'kn' ? n * 0.51444 : n / 3.6; };
const wxChip = (ic, t, title = '', rot = null) => `<span class="rm-chip wx"${title ? ` title="${esc(title)}"` : ''}><span${rot != null ? ` style="display:inline-flex;transform:rotate(${Math.round(rot)}deg)"` : ''}>${icon(ic)}</span>${esc(t)}</span>`;
function wxChips(r) {
  const w = st(r.weather); const out = []; const wind = toMs(w?.wind, w?.wu); const gust = toMs(w?.gust, w?.wu); const dir = fin(w?.dir);
  if (wind != null) out.push(wxChip('arrow-up', `Vind ${nf(wind, 1)} m/s${dir != null ? ` ${COMPASS[Math.round(dir / 22.5) % 16]}` : ''}`, gust != null ? `Stød ${nf(gust, 0)} m/s` : '', dir != null ? dir + 180 : null));
  const rain = num(r.rainToday); if (rain != null) out.push(wxChip('weather-rainy', `Regn ${nf(rain, 1)} mm`));
  const dd = num(r.degreeDays); if (dd != null) out.push(wxChip('home-thermometer-outline', `Graddage ${nf(dd, 1)}`));
  const uv = fin(w?.uv); if (uv != null && uv >= 3) out.push(wxChip('sun-wireless-outline', `UV ${nf(uv, 0)}`));
  return out.join('');
}
function hours(n) {
  const list = (WX?.hourly || []).filter((x) => Date.parse(x.t) > Date.now() - 3600e3).slice(0, n); if (!list.length) return '';
  return `<div class="rm-hrs" style="--n:${list.length}">${list.map((x, i) => { const p = clamp(fin(x.rainP) ?? 0, 0, 100); const mm = fin(x.rain) ?? 0; return `<div class="rm-hr${i ? '' : ' now'}" title="${esc(`${hm(Date.parse(x.t))} · ${nf(x.temp, 1)}° · ${nf(p, 0)} % regn${mm >= 0.1 ? ` · ${nf(mm, 1)} mm` : ''}`)}"><span>${i ? String(new Date(x.t).getHours()).padStart(2, '0') : 'Nu'}</span>${wxIcon(x.c)}<b>${nf(x.temp, 0)}°</b><i><u style="width:${p}%"></u></i></div>`; }).join('')}</div>`;
}
function daylight() {
  const s = st('sun.sun'); const nr = Date.parse(s?.rise); const ns = Date.parse(s?.set); if (!Number.isFinite(nr) || !Number.isFinite(ns)) return ''; const now = Date.now(); const D24 = 864e5;
  const up = s.s === 'above_horizon'; const before = !up && new Date(nr).toDateString() === new Date(now).toDateString();   // Home Assistant only knows the next sunrise and sunset
  const rise = up || !before ? nr - D24 : nr; const set = up || before ? ns : ns - D24; const t = (now - rise) / (set - rise); const dark = t < 0 || t > 1; const u = clamp(t, 0, 1);
  const L = (a, b, k) => a + (b - a) * k; const qx = L(4, 100, u); const qy = L(38, -34, u); const bx = L(qx, L(100, 196, u), u); const by = L(qy, L(-34, 38, u), u);
  return `<div class="rm-day${dark ? ' dark' : ''}"><small>${hm(rise)}</small><svg viewBox="0 0 200 42" preserveAspectRatio="none" aria-hidden="true"><path class="b" d="M4 38Q100 -34 196 38"/>${dark ? '' : `<path class="d" d="M4 38Q${qx.toFixed(1)} ${qy.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}"/>`}</svg>${dark ? '' : `<i style="left:calc(44px + (100% - 88px) * ${(bx / 200).toFixed(3)});top:${((by / 42) * 28).toFixed(1)}px"></i>`}<small>${hm(set)}</small><em>${esc(dark ? `Mørkt · solopgang ${hm(t < 0 ? rise : nr)}` : `Dagslys ${span(set - rise)} · ${span(set - now)} tilbage`)}</em></div>`;
}
function outTile(r) {
  const t = tempOf(r); const hum = humOf(r); const feel = num(r.comfort); const obs = st(r.observed)?.s; const v = [...(D.hist?.[r.id] || []), ...(t != null ? [t] : [])]; const d0 = WX?.daily?.[0];
  const cell = (l, x) => `<div><span>${l}</span><b>${x}</b></div>`;
  return `<header class="rm-th">${nameBtn(r, [dead(st(r.observed)) ? '' : obs, hum != null ? `fugt ${nf(hum, 0)} %` : ''].filter(Boolean).join(' · ') || 'Ude nu', '#8fd3f4')}</header>
    <div class="rm-wxm"><b class="rm-bt">${deg(t)}</b><div class="rm-wxf">${feel != null ? cell('Føles', deg(feel)) : ''}${d0 ? cell('I dag', `${nf(d0.lo, 0)}°–${nf(d0.hi, 0)}°`) : v.length > 1 ? cell('Døgnet', `${nf(Math.min(...v), 0)}°–${nf(Math.max(...v), 0)}°`) : ''}</div></div>
    <div class="rm-chips">${wxChips(r)}</div>${hours(8)}${daylight()}${spark(r, null, t)}${dock(r)}`;
}

// ---------- the tiles ----------
function fullTile(r) {
  const h = heatOf(r);
  return `<header class="rm-th">${nameBtn(r, h.w, h.col)}${h.heating ? `<span class="rm-rad" title="Varmer nu">${icon('radiator')}</span>` : ''}</header>
    <div class="rm-mid">${gauge(h)}<div class="rm-ms">${metrics(r, h)}</div></div>${spark(r, h.tgt, h.t)}<div class="rm-chips">${chips(r)}</div>${dock(r)}`;
}
function miniTile(r) {
  const t = tempOf(r); const c = r.outdoor ? null : comfortOf(r); const s = statusOf(r); const hum = humOf(r); const co2 = num(r.co2); const feel = num(r.comfort); const P = (x) => clamp(((x - 14) / 14) * 100, 0, 100);
  const pw = lightBar(r) && canControl() ? (() => { const id = r.light || r.lights[0].id; const is = on(id); return `<button type="button" class="rm-q${is ? ' on' : ''}" data-rm-t="${esc(id)}" aria-pressed="${is}" aria-label="${esc(`${r.name}: lys ${is ? 'fra' : 'til'}`)}">${icon('lightbulb')}</button>`; })() : '';
  return `<header class="rm-th">${nameBtn(r, s.t, s.hot ? '#ffc27f' : s.warn ? COL.warm : '')}${pw}</header>
    <div class="rm-mini"><b class="rm-bt">${deg(t)}</b>${c && t != null ? `<span class="rm-pill" style="--pc:${c.col}">${esc(c.t)}</span>` : ''}${spark(r, null, t, true)}</div>
    ${c && t != null ? `<div class="rm-band"><i style="left:${P(c.band.t[0])}%;width:${P(c.band.t[1]) - P(c.band.t[0])}%"></i><u style="left:${P(t)}%;background:${c.col}"></u><span>${esc(c.range)}</span></div>` : ''}
    <div class="rm-chips">${hum != null ? chip(`${nf(hum, 0)} % fugt`) : ''}${co2 != null ? chip(`${nf(co2, 0)} ppm`) : ''}${feel != null ? chip(`Føles ${deg(feel)}`) : ''}</div>`;
}
const summary = () => { const R = D.rooms.filter(lit); const n = D.rooms.reduce((a, r) => a + r.lights.filter((l) => on(l.id)).length, 0); return n ? `<b>${n === 1 ? 'Ét lys' : `${n} lys`}</b> tændt i ${R.length === 1 ? 'ét rum' : `${R.length} rum`}` : 'Alt lys er slukket'; };

// ---------- one room: the sheet's parts ----------
const sw = (id, is, label) => `<button type="button" class="rm-sw${is ? ' on' : ''}" data-rm-t="${esc(id)}" role="switch" aria-checked="${is}" aria-label="${esc(label)}" ${canControl() ? '' : 'disabled'}><i></i></button>`;
const sec = (title, body, cls = '', side = '') => (body ? `<section class="rm-sec ${cls}"><div class="rm-sh"><h3>${title}</h3>${side}</div>${body}</section>` : '');
function pHead(r) {
  const h = r.climate ? heatOf(r) : null; const c = st(r.climate); const t = tempOf(r); const com = !h && !r.outdoor && t != null ? comfortOf(r) : null; const obs = r.outdoor && !dead(st(r.observed)) ? st(r.observed).s : ''; const w = h ? h.w : com ? com.t : obs || statusOf(r).t; const col = h ? h.col : com ? com.col : COL.idle; const can = h && !dead(c) && h.tgt != null && canControl();
  const hum = humOf(r); const co2 = num(r.co2); const feel = num(r.comfort); const bat = fin(c?.bat); const mould = num(r.mould);
  const list = [hum != null && chip(`${nf(hum, 0)} % fugt`), co2 != null && chip(`${nf(co2, 0)} ppm CO₂`, co2 >= 1400 ? 'bad' : co2 >= 1000 ? 'warm' : ''), feel != null && chip(`Føles ${deg(feel)}`), h?.valve != null && chip(`Ventil ${nf(h.valve, 0)} %`, h.valve > 0 ? 'hot' : ''), bat != null && chip(`Batteri ${nf(bat, 0)} %`, bat <= 20 ? 'bad' : bat <= 40 ? 'warm' : ''), mould != null && chip(`Skimmelrisiko ${nf(mould, 0)} %`, mould >= 80 ? 'bad' : mould >= 70 ? 'warm' : ''), r.sun && on(r.sun) && chip('Sol – sænket 1°', 'warm'), isOpen(r) && chip('Vindue/dør åben', 'open')].filter(Boolean).join('');
  return `<div class="rm-h1"><span class="rm-ic big">${icon(r.icon, 'home-automation')}</span><div class="rm-hd"><small style="color:${col}">${esc(w)}</small><h2 id="rmTitle">${esc(r.name)}</h2></div><button type="button" class="rm-x" data-rm-close aria-label="Luk">${icon('close')}</button></div>
    <div class="rm-h2"><b class="rm-big">${deg(t)}</b>${can ? `<div class="rm-step" role="group" aria-label="Måltemperatur"><button type="button" data-rm-step="-1" data-id="${esc(r.climate)}" aria-label="Sænk målet">${icon('minus')}</button><span><small>Mål</small><b>${deg(h.tgt)}</b></span><button type="button" data-rm-step="1" data-id="${esc(r.climate)}" aria-label="Hæv målet">${icon('plus')}</button></div>` : ''}</div>
    ${list ? `<div class="rm-chips wrap">${list}</div>` : ''}`;
}
const pWx = (r) => (r.outdoor ? sec('Vejret', `<div class="rm-chips wrap">${wxChips(r)}</div>${hours(12)}${daylight()}`) : '');
function pStatus(r) {
  if (!r.key) return ''; const n = r.lights.filter((l) => on(l.id)).length; const P = st(r.presence); const here = r.presence && on(r.presence); const lux = num(r.lux); const lim = fin(r.luxLimit) ?? num(r.luxLimit); const T = st(r.timer); const auto = st(r.automation);
  const b = isOpen(r) ? ['ÅBEN', 'open'] : auto && auto.s === 'off' ? ['AUTO FRA', 'warm'] : manual(r) ? ['MANUEL', 'warm'] : here ? ['AKTIV', 'ok'] : r.ambient && on(r.ambient) ? ['AMBIENT', 'hot'] : ['OK', ''];
  const facts = [P && (here ? chip('Tilstede', 'ok') : chip(P.lc ? `Tomt i ${span(Date.now() - P.lc)}` : 'Tomt')), r.lights.length && (n ? chip(`${n} af ${r.lights.length} lys tændt`, 'hot') : chip('Alt lys slukket')), lux != null && chip(`${nf(lux, 0)} lx${lim != null ? ` · ${lux < lim ? 'mørkt' : 'lyst'}` : ''}`), T?.s === 'active' && T.fin && chip(`Manuel i ${span(Date.parse(T.fin) - Date.now())}`, 'warm'), isOpen(r) && chip('Åben dør/vindue', 'open')].filter(Boolean).join('');
  const can = canControl() ? '' : 'disabled'; const act = (op, ic, t, d) => `<button type="button" class="rm-act" data-rm-op="${op}" data-room="${esc(r.id)}" ${can}>${icon(ic)}<span><b>${t}</b><small>${d}</small></span></button>`;
  return sec('Rumstatus', `<div class="rm-chips wrap">${facts}</div><div class="rm-acts">${act('off', 'power', 'Sluk rummet', 'Slukker lys og automatik midlertidigt')}${act('reset', 'restore', 'Nulstil automatik', 'Lyset følger automatikken igen')}${r.lights.length ? (n ? act('lightsoff', 'lightbulb-outline', 'Sluk alt lys', 'Kun lyset i rummet') : act('lightson', 'lightbulb-on', 'Tænd alt lys', 'Kun lyset i rummet')) : ''}</div>`, '', `<span class="rm-badge ${b[1]}">${b[0]}</span>`);
}
function pProfile(r) {
  if (!r.profile && !r.modes.length) return ''; const cur = st(r.profile?.id)?.s; const L = r.lock && st(r.lock); const held = L?.s === 'active'; const dis = canControl() ? '' : 'disabled';
  const bar = L ? `<button type="button" class="rm-lockbar${held ? ' on' : ''}" data-rm-op="${held ? 'unlock' : 'lock'}" data-room="${esc(r.id)}" aria-pressed="${held}" ${dis}>${icon(held ? 'lock' : 'lock-open-variant')}<span><b>${held ? `Scenen er låst · ${L.fin ? span(Date.parse(L.fin) - Date.now()) : '3 t'} tilbage` : 'Lås scenen i 3 timer'}</b><small>${held ? 'Tryk for at låse op igen' : 'Den valgte scene bliver – bevægelse ændrer ikke lyset. Du kan stadig skifte scene.'}</small></span></button>` : '';
  const opts = (r.profile?.options || []).map((o) => `<button type="button" class="rm-pf${o.value === cur ? ' on' : ''}" data-rm-opt="${esc(r.profile.id)}" data-v="${esc(o.value)}" aria-pressed="${o.value === cur}" ${dis}>${icon(o.icon, 'lightbulb-outline')}<b>${esc(o.label)}</b></button>`).join('');
  const modes = r.modes.map((x) => `<button type="button" class="rm-pf mode${on(x.id) ? ' on' : ''}" data-rm-t="${esc(x.id)}" aria-pressed="${on(x.id)}" ${dead(st(x.id)) ? 'disabled' : dis}>${icon(x.icon, 'movie-open-play')}<b>${esc(nameOf(x, r))}</b></button>`).join('');
  return sec('Lysprofil', `${bar}<div class="rm-prof" role="group" aria-label="Lysprofil">${opts}${modes}</div>`);
}
function lamp(x, r) {
  const e = st(x.id); const is = on(x.id); const off = dead(e); const dim = is && !(e?.cm || []).every((m) => m === 'onoff') && (e?.cm || []).length; const pct = e?.b ? Math.max(1, Math.round((e.b / 255) * 100)) : 100; const col = is && e?.rgb ? `rgb(${e.rgb.join(',')})` : '#ffc861';
  return `<div class="rm-lamp${is ? ' on' : ''}${off ? ' dead' : ''}" style="--lc:${col};--p:${pct}%"><div class="rm-l1"><span class="rm-li">${icon(x.icon, 'lightbulb')}</span><span class="rm-ln"><b>${esc(nameOf(x, r))}</b><small>${off ? 'Ikke tilgængelig' : is ? (dim ? `<em>${pct} %</em>` : 'Tændt') : 'Slukket'}</small></span>${off ? '' : sw(x.id, is, nameOf(x, r))}</div>${dim ? `<input class="rm-sl" type="range" min="1" max="100" value="${pct}" data-rm-b="${esc(x.id)}" aria-label="${esc(`${nameOf(x, r)}: lysstyrke`)}" ${canControl() ? '' : 'disabled'}>` : ''}</div>`;
}
const pLights = (r) => { const n = r.lights.filter((l) => on(l.id)).length; return sec('Lys', r.lights.length ? `<div class="rm-lamps">${r.lights.map((x) => lamp(x, r)).join('')}</div>` : '', '', `<span class="rm-cnt${n ? ' on' : ''}">${n}/${r.lights.length}</span>`); };
function pAuto(r) {
  if (!r.controls.length) return '';
  return sec('Automatik &amp; enheder', `<div class="rm-rows">${r.controls.map((x) => { const e = st(x.id); const is = on(x.id); const off = dead(e); const sure = arm[x.id] > Date.now(); let d = x.desc || 'Slår til og fra';
    if (x.role === 'presence' && !off) { const L = st(r.lock); const end = L?.s === 'active' ? Date.parse(L.fin) : NaN; d = is ? `${d} · tryk for at slå fra i 3 timer` : `Slået fra · slår selv til igen kl. ${clock(Number.isFinite(end) ? end : (e.lc || Date.now()) + 3 * 3600e3)}`; }
    return `<button type="button" class="rm-row${is ? ' on' : ''}${sure ? ' sure' : ''}" data-rm-t="${esc(x.id)}" aria-pressed="${is}" ${off || !canControl() ? 'disabled' : ''}><span class="rm-li">${icon(x.icon, x.id.startsWith('automation.') ? 'motion-sensor' : 'toggle-switch-outline')}</span><span class="rm-ln"><b>${esc(nameOf(x, r))}</b><small>${esc(sure ? 'Tryk igen for at slukke' : off ? 'Ikke tilgængelig' : d)}</small></span><em>${off ? '–' : is ? 'TIL' : 'FRA'}</em></button>`; }).join('')}</div>`);
}
function pInfo(r) {
  return sec('Info', r.info.length ? `<div class="rm-info">${r.info.map((x) => { const w = word(x.id); const warn = w === 'Åben' || w === 'Ulåst'; const hot = w === 'Registreret' || w === 'Til';
    return `<div class="rm-fact${warn ? ' warn' : hot ? ' hot' : ''}"><i class="rm-fi">${icon(x.icon, 'information-outline')}</i><span>${esc(nameOf(x, r))}</span><b>${esc(w)}</b></div>`; }).join('')}</div>` : '');
}
function pMedia(r) {
  const rows = r.media.map((x) => { const e = st(x.id); const name = nameOf(x, r); const line = dead(e) ? 'Ikke tilgængelig' : [e.t, e.ar].filter(Boolean).join(' · ') || e.app || MEDIA[e.s] || e.s; const play = e?.s === 'playing'; const up = live(x.id);
    return `<div class="rm-med${play ? ' on' : ''}"><div class="rm-l1"><span class="rm-li">${play ? '<span class="rm-eq"><i></i><i></i><i></i></span>' : icon(/tv/.test(x.id) ? 'television' : 'music')}</span><span class="rm-ln"><b>${esc(name)}</b><small>${esc(line)}</small></span>${up && canControl() ? `<span class="rm-tr"><button type="button" data-rm-m="${esc(x.id)}" data-op="prev" aria-label="Forrige">${icon('skip-previous')}</button><button type="button" class="pp" data-rm-m="${esc(x.id)}" data-op="playpause" aria-label="${play ? 'Pause' : 'Afspil'}">${icon(play ? 'pause' : 'play')}</button><button type="button" data-rm-m="${esc(x.id)}" data-op="next" aria-label="Næste">${icon('skip-next')}</button></span>` : ''}</div>${up && e.v != null ? `<input class="rm-sl" type="range" min="0" max="100" value="${Math.round(e.v * 100)}" style="--p:${Math.round(e.v * 100)}%" data-rm-v="${esc(x.id)}" aria-label="${esc(`${name}: lydstyrke`)}" ${canControl() ? '' : 'disabled'}>` : ''}</div>`; });
  const vac = r.vacuums.map((x) => { const e = st(x.id); const run = e?.s === 'cleaning';
    return `<div class="rm-med${run ? ' on' : ''}"><div class="rm-l1"><span class="rm-li">${icon('robot-vacuum')}</span><span class="rm-ln"><b>${esc(nameOf(x, r))}</b><small>${esc(dead(e) ? 'Ikke tilgængelig' : VAC[e.s] || e.s)}</small></span>${e && !dead(e) && canControl() ? `<span class="rm-tr"><button type="button" class="pp" data-rm-m="${esc(x.id)}" data-op="${run ? 'pause' : 'start'}" aria-label="${run ? 'Pause' : 'Start'}">${icon(run ? 'pause' : 'play')}</button><button type="button" data-rm-m="${esc(x.id)}" data-op="home" aria-label="Send hjem">${icon('home-import-outline')}</button></span>` : ''}</div></div>`; });
  const all = [...rows, ...vac].join(''); return sec('Medier', all ? `<div class="rm-meds">${all}</div>` : '');
}
const PARTS = { head: pHead, wx: pWx, status: pStatus, profile: pProfile, lights: pLights, media: pMedia, auto: pAuto, info: pInfo };

// ---------- drawing: only what changed ----------
const put = (el, html) => { if (el && el._rm !== html) { el.innerHTML = html; el._rm = html; } };
function draw() {
  const root = document.getElementById('rmRoot'); if (!root || !D) return;
  if (!root.firstChild) root.innerHTML = '<p class="rm-sum" id="rmSum"></p><div class="rm-grid" id="rmGrid"></div>';
  put(document.getElementById('rmSum'), summary());
  const g = document.getElementById('rmGrid'); const big = (r) => r.climate || r.outdoor; const key = D.rooms.map((r) => `${r.id}:${big(r) ? 1 : 0}`).join();
  if (g.dataset.k !== key) { g.dataset.k = key; g.innerHTML = D.rooms.map((r) => `<article class="rm-tile ${big(r) ? 'full' : 'mini'}${r.outdoor ? ' out' : ''}" data-rm-room="${esc(r.id)}" data-rm-open="${esc(r.id)}" style="--c:${esc(r.accent || '#64b5ff')}"></article>`).join(''); }
  for (const r of D.rooms) { if (lb?.room === r.id) continue; const el = g.querySelector(`[data-rm-room="${r.id}"]`); el.classList.toggle('on', !!lit(r)); if (r.climate) el.style.setProperty('--rc', heatOf(r).col); put(el, r.climate ? fullTile(r) : r.outdoor ? outTile(r) : miniTile(r)); }
  drawSheet();
}
function drawSheet() {
  const box = document.getElementById('rmSheet'); const r = roomOf(openId); if (!box || !r) return;
  if (Date.now() < drag) return;                   // a finger on a slider: nothing moves under it
  for (const [k, fn] of Object.entries(PARTS)) put(box.querySelector(`[data-part="${k}"]`), fn(r));
}

// ---------- the sheet ----------
function openRoom(id) {
  const r = roomOf(id); if (!r) return; closeRoom(false); openId = id;
  const el = document.createElement('div'); el.className = 'rm-back'; el.id = 'rmBack';
  el.innerHTML = `<section class="rm-sheet" id="rmSheet" role="dialog" aria-modal="true" aria-labelledby="rmTitle" tabindex="-1" style="--c:${esc(r.accent || '#64b5ff')}"><header class="rm-top" data-part="head"></header><div class="rm-body">${Object.keys(PARTS).filter((k) => k !== 'head').map((k) => `<div data-part="${k}"></div>`).join('')}</div></section>`;
  document.body.appendChild(el); document.documentElement.classList.add('rm-lock'); drawSheet(); el.querySelector('#rmSheet').focus({ preventScroll: true });
}
function closeRoom(back = true) { const el = document.getElementById('rmBack'); if (!el) return; el.remove(); const id = openId; openId = null; document.documentElement.classList.remove('rm-lock'); if (back) document.querySelector(`[data-rm-room="${id}"] .rm-name`)?.focus({ preventScroll: true }); }

// ---------- the presses ----------
async function send(id, op, value) { if (!canControl()) return; try { await api('/api/x/rooms/act', { method: 'POST', body: { id, op, value } }); setTimeout(load, 700); setTimeout(load, 2500); } catch (e) { delete pend[id]; toast(e.message); draw(); } }
const WARN_OFF = /playstation|fryser|koleskab|køleskab|printer/;
function toggle(id) {
  const media = id.startsWith('media_player.'); const is = media ? live(id) : on(id);
  if (is && WARN_OFF.test(id) && !(arm[id] > Date.now())) { arm[id] = Date.now() + 3500; draw(); setTimeout(draw, 3600); return; }
  delete arm[id]; const open = id.startsWith('valve.') || id.startsWith('cover.'); pend[id] = { s: is ? (open ? 'closed' : 'off') : (open ? 'open' : 'on'), until: Date.now() + 6000 }; draw(); send(id, 'toggle');
}
function step(id, dir) {
  const c = st(id); const tgt = fin(c?.tgt); if (tgt == null) return; const by = fin(c.step) || 0.5; const v = clamp(Math.round((tgt + dir * by) / by) * by, fin(c.min) ?? 5, fin(c.max) ?? 35);
  pend[id] = { s: c.s, tgt: v, until: Date.now() + 8000 }; draw(); clearTimeout(stepT[id]); stepT[id] = setTimeout(() => send(id, 'temp', v), 700);
}
function setBar(el, pct) { el.style.setProperty('--p', `${pct}%`); const b = el.querySelector('b'); if (b) b.textContent = `${pct} %`; }
function bright(id, pct) { pend[id] = { s: 'on', b: Math.round(pct * 2.55), until: Date.now() + 6000 }; send(id, 'brightness', pct); }
function bind() {
  document.addEventListener('click', (e) => {
    if (Date.now() < skipClick) { skipClick = 0; return; }   // the click that ends a drag on the light bar
    if (e.target.id === 'rmBack') { closeRoom(); return; }
    const t = e.target.closest?.('[data-rm-t],[data-rm-lb],[data-rm-opt],[data-rm-m],[data-rm-close],[data-rm-step],[data-rm-op],[data-rm-open]'); if (!t) return;
    if (t.matches('[data-rm-lb]')) { toggle(t.dataset.rmLb); }
    else if (t.matches('[data-rm-t]')) toggle(t.dataset.rmT);
    else if (t.matches('[data-rm-close]')) closeRoom();
    else if (t.matches('[data-rm-step]')) step(t.dataset.id, Number(t.dataset.rmStep));
    else if (t.matches('[data-rm-op]')) { send(`room:${t.dataset.room}`, t.dataset.rmOp); t.classList.add('sent'); }
    else if (t.matches('[data-rm-opt]')) { pend[t.dataset.rmOpt] = { s: t.dataset.v, until: Date.now() + 6000 }; draw(); send(t.dataset.rmOpt, 'option', t.dataset.v); }
    else if (t.matches('[data-rm-m]')) send(t.dataset.rmM, t.dataset.op);
    else if (t.matches('[data-rm-open]')) openRoom(t.dataset.rmOpen);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openId) { e.preventDefault(); e.stopPropagation(); closeRoom(); return; }
    const b = e.target.closest?.('[data-rm-lb][data-dim="1"]'); if (!b || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault(); const p = clamp(Number(b.dataset.p) + (e.key === 'ArrowRight' ? 10 : -10), 1, 100); b.dataset.p = p; setBar(b, p); clearTimeout(stepT[b.dataset.rmLb]); stepT[b.dataset.rmLb] = setTimeout(() => bright(b.dataset.rmLb, p), 400);
  }, true);
  // the light bar: a tap toggles, a sideways drag sets the brightness
  document.addEventListener('pointerdown', (e) => { if (e.target.matches?.('.rm-sl')) drag = Date.now() + 60000; const b = e.target.closest?.('[data-rm-lb][data-dim="1"]'); if (b) lb = { el: b, id: b.dataset.rmLb, room: b.dataset.room, x: e.clientX, pid: e.pointerId, moved: false, pct: Number(b.dataset.p) }; }, true);
  document.addEventListener('pointermove', (e) => { if (!lb || lb.done || e.pointerId !== lb.pid) return; if (!lb.moved) { if (Math.abs(e.clientX - lb.x) < 8) return; lb.moved = true; lb.el.setPointerCapture?.(e.pointerId); } const R = lb.el.getBoundingClientRect(); lb.pct = clamp(Math.round(((e.clientX - R.left) / R.width) * 100), 1, 100); setBar(lb.el, lb.pct); });
  document.addEventListener('pointerup', (e) => { if (!lb || lb.done || e.pointerId !== lb.pid) return; const l = lb; if (!l.moved) { lb = null; return; } l.done = true; skipClick = Date.now() + 400; bright(l.id, l.pct); setTimeout(() => { if (lb === l) lb = null; draw(); }, 350); });   // the tile stays put until the browser's click has passed
  document.addEventListener('pointercancel', () => { if (lb) { lb = null; draw(); } });
  document.addEventListener('input', (e) => { const el = e.target; if (el.matches?.('.rm-sl')) el.closest('.rm-lamp')?.style.setProperty('--p', `${el.value}%`); if (el.matches?.('[data-rm-v]')) el.style.setProperty('--p', `${el.value}%`); if (el.matches?.('[data-rm-b]')) { const m = el.closest('.rm-lamp')?.querySelector('em'); if (m) m.textContent = `${el.value} %`; } });
  document.addEventListener('change', (e) => { const el = e.target; if (!el.matches?.('.rm-sl')) return; drag = Date.now() + 1500;
    if (el.matches('[data-rm-b]')) send(el.dataset.rmB, 'brightness', Number(el.value)); else if (el.matches('[data-rm-v]')) send(el.dataset.rmV, 'volume', Number(el.value) / 100); });
}

// ---------- data ----------
async function load() {
  if (busy || S.view !== 'styring' || document.hidden || mode !== 'new') return; busy = true;
  try { const d = await api('/api/x/rooms');
    if (!d.rooms?.length) { if (!D) { mode = 'old'; flags.rooms = false; renderTool(); } return; }
    D = d; flags.rooms = true; draw();
    if (d.rooms.some((r) => r.outdoor) && Date.now() - wxAt > 600_000) { wxAt = Date.now(); api('/api/weather').then((w) => { WX = w; draw(); }).catch(() => { wxAt = 0; }); }
  } catch { if (!D) { mode = 'old'; flags.rooms = false; renderTool(); } } finally { busy = false; }
}

export function init(kit) {
  cg = kit; flags.rooms = true; bind();
  cg.tool('styring', (classic, box) => {
    if (S.view !== 'styring') return classic();
    if (mode === 'old') return oldStyring(classic, box);
    return `${cg.pageHead({ view: 'styring', title: 'Styring', meta: '' })}<div class="rm-root" id="rmRoot"></div>`;
  });
  cg.toolDone((view) => { if (view === 'styring' && mode === 'new') { draw(); load(); } else if (view !== 'styring') closeRoom(false); });
  setInterval(load, 3000);
}
