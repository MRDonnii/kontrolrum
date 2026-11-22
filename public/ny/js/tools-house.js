// Kontrolrum "ny" · tools-house.js – AREA: Styring, Varme, Forlad huset, Energi. Owner: the tools-house engineer (Claude AI).
// Styring itself is js/styring.js (1.74.0: three views, patched in place); it is registered from init() below.
// Each page is drawn by its own renderer (cg.tool) from the engine's data (PG.<view>.data) with the engine's helpers, so the
// engine's delegated click chain keeps working unchanged: data-hc-* (Styring), data-ht-* (Varme), data-pg-leave (Forlad huset),
// data-price / data-pg-reload. Everything here is a pure function of state – the engine replaces #toolView's innerHTML
// whenever the string changes (every few seconds) – except the finger guard on a dimmer (a redraw is skipped while a
// finger or the mouse holds a slider) and the current room of the rail/strip (re-applied after every render).
// Styles: css/tools-house.css. Hooks: CONTRACT.md §2–3.
import {
  S, PG, esc, pgLoad, pgWait, canControl, I, TI, nf, krf, agoLong,
  heatStateOf, heatTarget, HVAC_DA, ACT_DA, ent, num, allPrices, api, toast, hhmm,
} from '/app.js';
import * as M from './styring-model.js';
import { initStyring } from './styring.js';

const IC = {
  power: '<svg viewBox="0 0 24 24"><path d="M12 3v8M6.6 6.6a8 8 0 1 0 10.8 0"/></svg>',
  plug: '<svg viewBox="0 0 24 24"><path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0V8ZM12 16v5"/></svg>',
  fan: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="1.6"/><path d="M12 10.4C11 6.5 12 3.5 14.6 4c2.4.5 1.6 4.4-1.3 6.6M13.6 12c3.9-1 6.9 0 6.4 2.6-.5 2.4-4.4 1.6-6.6-1.3M12 13.6c1 3.9 0 6.9-2.6 6.4-2.4-.5-1.6-4.4 1.3-6.6M10.4 12c-3.9 1-6.9 0-6.4-2.6.5-2.4 4.4-1.6 6.6 1.3"/></svg>',
  robot: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3"/><path d="M8 6.5h8"/></svg>',
  blind: '<svg viewBox="0 0 24 24"><path d="M4 4h16M5 4v10h14V4M5 8h14M5 11h14M12 14v4M10 20h4"/></svg>',
  lockOpen: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10-6.5-10-6.5Z"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M4 11 12 4l8 7M6 9.5V20h12V9.5"/></svg>',
  filter: '<svg viewBox="0 0 24 24"><path d="M4 6h16M7 12h10M10 18h4"/></svg>',
  flame: '<svg viewBox="0 0 24 24"><path d="M12 21a6 6 0 0 0 6-6c0-4-3-6-4-9-2 2-2 4-2 5-1-1-2-2-2-4-2 2-4 5-4 8a6 6 0 0 0 6 6Z"/></svg>',
  snow: '<svg viewBox="0 0 24 24"><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/></svg>',
  car: '<svg viewBox="0 0 24 24"><path d="M5 16h14M6 16l1.5-5h9L18 16M7 16v2M17 16v2"/><circle cx="8" cy="13.5" r=".5"/><circle cx="16" cy="13.5" r=".5"/></svg>',
  water: '<svg viewBox="0 0 24 24"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z"/></svg>',
  dish: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 8h16"/><circle cx="12" cy="14.5" r="3.5"/></svg>',
  wash: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="12" cy="13.5" r="4.5"/><path d="M7 6.5h2"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  group: '<svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/></svg>',
};
const MARK = {   // status shapes (filled, 12×12): shape + colour + word (SPEC D10)
  ok: '<svg viewBox="0 0 12 12" class="th-mk ok"><circle cx="6" cy="6" r="4.5"/></svg>',
  warn: '<svg viewBox="0 0 12 12" class="th-mk warn"><path d="M6 1.2 11 10.4H1Z"/></svg>',
  crit: '<svg viewBox="0 0 12 12" class="th-mk crit"><rect x="1.5" y="1.5" width="9" height="9" rx="1.6"/></svg>',
  on: '<svg viewBox="0 0 12 12" class="th-mk on"><circle cx="6" cy="6" r="4.5"/></svg>',
  rest: '<svg viewBox="0 0 12 12" class="th-mk rest"><circle cx="6" cy="6" r="3.6"/></svg>',
};
const deg = (v, d = 1) => (v == null || v === '' || !Number.isFinite(Number(v)) ? '–' : `${nf(Number(v), d)}°`);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Columns that end on the same line (SPEC D15.5) for cg.masonry: it splits each run of blocks in order – the best prefix,
// then at most one block moved. With many small blocks that can leave the columns a row or two apart (Styring under "Kun
// tændte": five one-lamp rooms, 150 px; Energi: 2,4 rows, so the shorter column's list rows were stretched to 70 px beside
// 55 px ones). Then the run is reordered so the best split IS a prefix: the subset of blocks closest to half the weight
// (subset sum in tenths), the part holding the first block first – it stays top left – each part in the page's order.
// cg.masonry then cuts exactly there. Only when it gains more than half a row; otherwise the order is left alone.
function balance(blocks) {
  const out = []; let run = [];
  const flush = () => { out.push(...(run.length > 2 ? evenRun(run) : run)); run = []; };
  for (const b of blocks) { if (!b?.html) continue; if (b.all) { flush(); out.push(b); } else run.push(b); }
  flush();
  return out;
}
function evenRun(r) {
  const u = r.map((b) => Math.round(Math.max(0.1, Number(b.w) || 1) * 10)); const tot = u.reduce((a, x) => a + x, 0);
  const sum = (ix) => ix.reduce((a, i) => a + u[i], 0);
  // what cg.masonry reaches on its own (the same two steps)
  let k = 1; let best = Infinity; let acc = 0;
  for (let i = 0; i < r.length - 1; i++) { acc += u[i]; const d = Math.abs(tot - 2 * acc); if (d < best) { best = d; k = i + 1; } }
  const L = r.map((_, i) => i).slice(0, k); const R = r.map((_, i) => i).slice(k);
  let own = Math.abs(sum(L) - sum(R)); const heavy = sum(L) > sum(R) ? L : R;
  if (heavy.length > 1) for (const i of heavy) { const x = Math.abs(own - 2 * u[i]); if (x < own * 0.6 && x < own) own = x; }
  // the best split: 0/1 subset sum with a parent per reachable sum (each chain uses items in falling index order)
  const from = new Array(tot + 1); from[0] = [-1, -1];
  for (let i = 0; i < u.length; i++) for (let t = tot - u[i]; t >= 0; t--) if (from[t] && !from[t + u[i]]) from[t + u[i]] = [t, i];
  let goal = 0; for (let t = 0; t <= tot; t++) if (from[t] && Math.abs(tot - 2 * t) < Math.abs(tot - 2 * goal)) goal = t;
  if (own - Math.abs(tot - 2 * goal) < 6) return r;
  const pick = new Set(); for (let t = goal; t > 0; t = from[t][0]) pick.add(from[t][1]);
  const first = pick.has(0) ? pick : new Set(r.map((_, i) => i).filter((i) => !pick.has(i)));
  return [...r.filter((_, i) => first.has(i)), ...r.filter((_, i) => !first.has(i))];
}

// ======================================================================================================================
// STYRING – its own module since 1.74.0 (js/styring.js: three views A/B/C, patched in place; js/styring-model.js: the pure
// model). This file hands it the helpers it shares with Varme and Forlad huset.
// ======================================================================================================================
// room temperature from the Varme data (thermostats carry their area; floor heating has its own sensor)
function roomTemps() {
  const d = PG.heat?.data; const out = {};
  if (!d) return out;
  for (const id of d.cfg?.rooms || []) { const e = d.states?.[id]; if (e?.area && Number.isFinite(Number(e.cur))) out[e.area.toLowerCase()] = Number(e.cur); }
  for (const f of d.cfg?.floors || []) { const t = Number(d.states?.[f.temp]?.s); if (Number.isFinite(t) && !(f.name.toLowerCase() in out)) out[f.name.toLowerCase()] = t; }
  return out;
}

// the pure helpers live in styring-model.js (tested in node); kept under their old names for Varme and Forlad huset
const fold = M.fold;
export const roomFor = M.roomFor;
// THE price now = the price sensor's own state: the current quarter, the figure Home Assistant's price card shows on Overblik.
// allPrices() averages the quarters per hour (the bars), which is not "now" – Energi, the Elpris sheet and Overblik say the same.
function priceNow() {
  const id = S.settings?.overview?.price; const e = ent(id); const v = e ? num(id) : null;
  if (v == null) return null;
  const n = Date.now();
  const q = (e.a?.prices || []).map((p) => ({ t: Date.parse(p.start), end: Date.parse(p.end) })).find((p) => n >= p.t && n < p.end);
  return { price: v, t: q ? q.t : null, end: q ? q.end : null };
}
// "a · b · c" that may wrap (home.css .dots): each part whole, no dot left hanging at a line end or opening the next line
const dots = (parts) => { const p = parts.filter(Boolean); return p.length ? `<span class="dots">${p.map((x) => `<span>${x}</span>`).join('')}</span>` : ''; };

// the light groups nav.js learnt (a group over lamps that have rows of their own) – per browser, kr-ny-light-groups
function topGroups() { try { return JSON.parse(localStorage.getItem('kr-ny-light-groups') || '{}') || {}; } catch { return {}; } }

// ======================================================================================================================
// VARME (SPEC D14/D15): the house mode as a segmented control in the head; every room – thermostat or floor circuit – as a
// compact CLIMATE TILE in one tile set (disc, name, state, the temperature now bold at the right, − target + under it or
// beside it, a power button for a room that can be switched off); a room that heats now is the white ON tile with the
// orange disc and "Varmer" in orange. Then the heat pumps as a grouped list and the ventilation as its own card (ventCard).
// ======================================================================================================================
const TH_IC = {
  thermo: '<svg viewBox="0 0 24 24"><path d="M10 13.5V5a2 2 0 1 1 4 0v8.5a4 4 0 1 1-4 0Z"/><path d="M12 9v7"/></svg>',
  floor: '<svg viewBox="0 0 24 24"><path d="M4 19h16M7 15c0-2 2-2 2-4s-2-2-2-4M12 15c0-2 2-2 2-4s-2-2-2-4M17 15c0-2 2-2 2-4s-2-2-2-4"/></svg>',
  pump: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="10" rx="2"/><path d="M6 10h12M7 19l1-3M17 19l-1-3"/></svg>',
  rad: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5v14M10 5v14M14 5v14M18 5v14M4 17h16M4 8h16"/></svg>',
  vent: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 12c0-3 1-5 3-5M12 12c3 0 5 1 5 3M12 12c0 3-1 5-3 5M12 12c-3 0-5-1-5-3"/></svg>',
};
function hiddenAreas() {
  const h = S.settings?.home?.hideAreas;
  return new Set((Array.isArray(h) ? h : ['Lys grupper']).map((x) => String(x).toLowerCase()));
}
function heat(classic) {
  const p = PG.heat;
  if (!p?.data) return classic();
  const { cfg } = p.data; const st = heatStateOf; const ctl = canControl();
  // the iOS segmented control (base.css .cg-seg: the chosen option is the white capsule)
  // short = a shorter word for a narrow screen (the long one is the button's accessible name)
  const seg = (id, opts, cur, labels = {}, label = '', short = {}, sel = cur) => (opts.length ? `<div class="cg-seg th-seg" role="group"${label ? ` aria-label="${esc(label)}"` : ''}>${opts.map((o) => { const l = labels[o] || o; const sh = short[o];
    return `<button type="button" class="${o === cur ? 'on' : ''}" ${ctl && !(o === cur && o === sel) ? `data-ht-opt="${esc(id)}" data-v="${esc(o)}"` : 'disabled'} aria-pressed="${o === cur}"${sh ? ` aria-label="${esc(l)}"` : ''}>${sh ? `<span class="th-lg">${esc(l)}</span><span class="th-sh" aria-hidden="true">${esc(sh)}</span>` : esc(l)}</button>`; }).join('')}</div>` : '');
  const stepper = (id, name, fmt = deg) => {   // fmt: the ventilation card shows its temperatures with one fixed decimal
    const t = heatTarget(id); if (t == null) return '';
    return ctl ? `<span class="th-step"><button type="button" data-ht-step="${esc(id)}" data-d="-1" aria-label="${esc(name)}: lavere">−</button><b><small>Mål</small>${fmt(t)}</b><button type="button" data-ht-step="${esc(id)}" data-d="1" aria-label="${esc(name)}: højere">+</button></span>`
      : `<span class="th-step ro"><b><small>Mål</small>${fmt(t)}</b></span>`;
  };
  const sw = (id, label, full = '') => { const e = st(id); if (!e) return ''; const on = e.s === 'on';
    return `<button type="button" class="th-tog ${on ? 'on' : ''}" ${ctl ? `data-ht-tog="${esc(id)}" data-v="${on ? 0 : 1}"` : 'disabled'} role="switch" aria-checked="${on}"${full ? ` aria-label="${esc(full)}" title="${esc(full)}"` : ''}><span>${esc(label)}</span><i class="sw ${on ? 'on' : ''}"></i></button>`; };
  const word = (e, off) => (off ? 'Slukket' : ({ heating: 'Varmer', cooling: 'Køler', idle: 'Hviler', drying: 'Affugter', fan: 'Blæser' }[e.action] || ''));
  const cur = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? '' : `<span class="cg-tile-v th-cur">${nf(Number(v), 1)}<i>°</i></span>`);

  // one climate tile; ROOMS = thermostats (heat/off) + floor circuits (a target only)
  // the room's radiator (heat.roomUse, Room Energy Optimizer's estimate): W now · kWh today · kr this month – each only with data.
  // kWh today = the finished hours' means (server heatHours) + the running hour so far at the power now.
  const roomUse = (id) => {
    const R = cfg.roomUse?.[id]; if (!R) return '';
    const num1 = (x) => { const e = x && st(x); const v = e ? Number(e.s) : NaN; return Number.isFinite(v) ? v : null; };
    const w = num1(R.power); const kr = num1(R.costMonth); const vo = num1(R.valve);
    const done = p.data.hours?.rooms?.[id];
    const mins = new Date().getMinutes() + new Date().getSeconds() / 60;
    const today = done != null ? done + (w != null ? (w * mins) / 60 / 1000 : 0) : null;
    const parts = [w != null ? `<b>${w >= 1000 ? `${nf(w / 1000, 1)} kW` : `${nf(w, 0)} W`}</b>` : '', today != null ? `<b>${nf(today, today < 10 ? 1 : 0)} kWh</b> i dag` : '', kr != null ? `${nf(kr, 0)} kr/md` : ''].filter(Boolean);
    // the valve's opening as a slim bar (alive with a warm flow while the room heats)
    const bar = vo != null ? `<span class="th-vbar" title="Ventilen er ${nf(vo, 0)} % åben" aria-label="Ventil ${nf(vo, 0)} % åben"><i style="width:${Math.max(0, Math.min(100, vo))}%"></i></span><small class="th-vpct">${nf(vo, 0)} %</small>` : '';
    return parts.length || bar ? `<div class="th-ruse${w > 0 ? ' on' : ''}" title="Radiatorens varme (anslået af Room Energy Optimizer)">${TH_IC.rad}<span>${parts.join(' · ')}</span>${bar ? `<span class="th-vwrap">${bar}</span>` : ''}</div>` : '';
  };
  const climTile = ({ id, name, e, now, state, kind, power }) => {
    const off = e.s === 'off'; const heating = !off && e.action === 'heating';
    const icon = off ? IC.power : heating ? IC.flame : kind === 'floor' ? TH_IC.floor : TH_IC.thermo;
    const pw = power && ctl ? `<button type="button" class="th-pw" data-ht-opt="${esc(id)}" data-v="${off ? 'heat' : 'off'}" aria-label="${off ? 'Tænd' : 'Sluk'} varmen i ${esc(name)}" title="${off ? 'Tænd' : 'Sluk'}">${IC.power}</button>` : '';
    const ctlLine = off ? `<span class="th-offtx">Varmen er slukket</span>${pw}` : `${stepper(id, name)}${pw}`;
    return `<div class="cg-tile c-heat th-clim ${heating ? 'on' : ''} ${off ? 'is-off' : ''}"><span class="cg-disc${heating ? ' on' : ''}">${icon}</span><span class="cg-tile-t"><b>${esc(name)}</b>${state ? `<small class="${heating ? 'th-heating' : ''}">${esc(state)}</small>` : ''}</span>${cur(now)}<div class="th-cl">${ctlLine}</div>${roomUse(id)}</div>`;
  };
  const rooms = (cfg.rooms || []).filter(st);
  const tiles = [
    ...rooms.map((id) => { const e = st(id); return climTile({ id, name: e.area || e.name || id, e, now: e.cur, state: word(e, e.s === 'off'), power: (e.modes || []).includes('off') }); }),
    ...(cfg.floors || []).filter((f) => st(f.entity)).map((f) => { const e = st(f.entity); return climTile({ id: f.entity, name: f.name, e: { ...e, s: 'on', action: null }, now: st(f.temp)?.s, state: 'Gulvvarme', kind: 'floor' }); }),
  ];

  // heat pumps: a grouped list – each pump = name/state/temperature, then its mode and target, then "med i billigste varmekilde"
  // a Qlima unit that reports 0° (or nothing) has no reading – never shown as 0°: the room's own thermostat stands in (marked
  // "rum"), else a muted "ingen måling"
  const rt = roomTemps();
  const pumpTemp = (e, name) => {
    const v = Number(e.cur);
    if (e.cur != null && e.cur !== '' && Number.isFinite(v) && v !== 0) return `<span class="th-pcur">${nf(v, 1)}<i>°</i></span>`;
    const r = roomFor(Object.keys(rt), `${name} ${e.area || ''}`) ?? (fold(name).length >= 3 ? Object.keys(rt).find((k) => fold(k).length >= 3 && (fold(k).startsWith(fold(name)) || fold(name).startsWith(fold(k)))) : null);
    return r != null ? `<span class="th-pcur th-proom" title="Pumpen sender ingen måling – rummets termostat">${nf(rt[r], 1)}<i>°</i><small>rum</small></span>`
      : '<span class="th-pcur th-pnone">ingen måling</span>';
  };
  // each pump's electricity and heat (heat.usage.units linked by `climate`): W now · kWh today · kWh this month · heat out now
  const pumpUse = (climate) => {
    const u = (cfg.usage?.units || []).find((x) => x?.climate === climate); if (!u) return '';
    const v = (id) => { const e = id && st(id); const n = e ? Number(e.s) : NaN; return Number.isFinite(n) ? n : null; };
    const w = v(u.power); const t = v(u.today); const mo = v(u.month); const h = v(u.heat);
    const W = (x) => (x >= 1000 ? `${nf(x / 1000, 1)} kW` : `${nf(x, 0)} W`);
    const parts = [w != null ? `<b>${W(w)}</b> el` : '', t != null ? `<b>${nf(t, 2)} kWh</b> i dag` : '', mo != null ? `${nf(mo, 1)} kWh/md` : '', h != null && h > 0 ? `varme ${W(h)}` : ''].filter(Boolean);
    return parts.length ? `<div class="th-ruse th-puse${w != null && w > 50 ? ' on' : ''}">${TH_IC.pump}<span>${parts.join(' · ')}</span></div>` : '';
  };
  const pumps = (cfg.pumps || []).filter((x) => st(x.entity)).map((x) => {
    const e = st(x.entity); const off = e.s === 'off'; const heating = !off && e.action === 'heating';
    const modes = ['off', 'heat', 'cool', 'heat_cool'].filter((m) => (e.modes || []).includes(m));
    const name = (e.area || e.name || x.entity).replace(/^Varmepumpe\s*/i, '');
    const state = off ? '' : word(e, off);                           // off: the segment says "Fra"
    return `<div class="th-prow ${heating ? 'is-heating' : ''} ${off ? 'is-off' : ''}"><div class="th-pl"><span class="cg-disc c-heat${heating ? ' on' : ''}">${off ? IC.power : heating ? IC.flame : TH_IC.pump}</span><span class="th-pn"><b>${esc(name)}</b>${state ? `<small class="${heating ? 'th-heating' : ''}">${esc(state)}</small>` : ''}</span>${pumpTemp(e, name)}</div>
      <div class="th-pc">${seg(x.entity, modes, e.s, HVAC_DA, `Tilstand ${name}`)}${off ? '' : stepper(x.entity, name)}${x.use && st(x.use) ? sw(x.use, 'Billigste kilde', `${name}: med i billigste varmekilde`) : ''}</div>${pumpUse(x.entity)}</div>`;
  });
  if (pumps.length && cfg.sourceAuto && st(cfg.sourceAuto)) pumps.unshift(`<div class="th-prow th-auto">${sw(cfg.sourceAuto, 'Vælg billigste varmekilde automatisk')}</div>`);

  const group = (title, small, rows, cls) => (rows.length ? `<section class="cg-sec th-hg ${cls}"><div class="cg-sec-h"><h2>${title}</h2>${small ? `<small>${small}</small>` : ''}</div><div class="cg-plate rows">${rows.join('')}</div></section>` : '');
  const pumpN = (cfg.pumps || []).filter((x) => st(x.entity)).length;
  const pumpsOn = (cfg.pumps || []).filter((x) => st(x.entity) && st(x.entity).s !== 'off').length;
  const gPumps = group('Varmepumper', pumpN ? (pumpsOn ? `${pumpsOn} af ${pumpN} kører` : 'Alle slukket') : '', pumps, 'th-pumps');
  // ventilation: its own card (ventCard below) – the air-flow picture, the unit's figures and its controls
  const gVent = ventCard(cfg.vent || {}, st, ctl, { seg, stepper });

  // FORBRUG I DAG (read only, heat.usage): district heating today (radiators + hot water, power now, kr today and this
  // month), then each electric unit – kWh today, W now, this month. A figure without data is left out, a row without any too.
  const U = cfg.usage || {};
  const uNum = (id) => { const e = id && st(id); const x = e ? Number(e.s) : NaN; return Number.isFinite(x) ? x : null; };
  const kwh = (x) => (x == null ? '' : `${nf(x, x >= 100 ? 0 : x >= 10 ? 1 : 2)} kWh`);
  const watt = (x) => (x == null ? '' : x >= 1000 ? `${nf(x / 1000, 1)} kW` : `${nf(x, 0)} W`);
  const urow = (icon, cls, name, sub, big, small) => `<div class="th-urow"><span class="cg-disc ${cls}">${icon}</span><span class="th-un"><b>${esc(name)}</b>${sub ? `<small>${sub}</small>` : ''}</span><span class="th-uv"><b>${big}</b>${small ? `<small>${small}</small>` : ''}</span></div>`;
  const D = U.district || {};
  const uRows = [];
  const dToday = uNum(D.today);
  if (dToday != null) {
    const kw = uNum(D.power); const pr = uNum(D.price); const cm = uNum(D.costMonth); const mo = uNum(D.month);
    const parts = [uNum(D.radiator) != null ? `Radiatorer ${kwh(uNum(D.radiator))}` : '', uNum(D.water) != null ? `varmt vand ${kwh(uNum(D.water))}` : ''].filter(Boolean).join(' · ');
    const money = [pr != null ? `ca. ${nf(dToday * pr, 0)} kr i dag` : '', mo != null ? `måned ${kwh(mo)}${cm != null ? ` / ${nf(cm, 0)} kr` : ''}` : ''].filter(Boolean).join(' · ');
    const fl = uNum(D.flow); const rt = uNum(D.ret);
    const temps = fl != null && rt != null ? `Frem ${nf(fl, 1)}° · retur ${nf(rt, 1)}° · Δ ${nf(fl - rt, 1)}°` : '';
    uRows.push(urow(IC.flame, 'c-heat on', 'Fjernvarme', [parts, money ? money[0].toUpperCase() + money.slice(1) : '', temps].filter(Boolean).map((x) => `<span>${x}</span>`).join(''), kwh(dToday), kw != null ? `${nf(kw, 1)} kW nu` : ''));
  }
  for (const u of Array.isArray(U.units) ? U.units : []) {
    const t = uNum(u.today); const w = uNum(u.power); const mo = uNum(u.month);
    if (t == null && w == null) continue;
    uRows.push(urow(u.kind === 'vent' ? TH_IC.vent : TH_IC.pump, `c-heat${w != null && w > 50 ? ' on' : ''}`, u.name || '', mo != null ? `${kwh(mo)} denne måned` : '', t != null ? kwh(t) : watt(w), t != null && w != null ? `${watt(w)} nu` : ''));
  }
  // the graph: kWh per hour since midnight (server heatHours) – district heating stacked radiators + hot water, the
  // electric units in their own chart (a fraction of the district heat: on one axis they would vanish). The hour running
  // now is not in the statistics yet: what today's meter has counted beyond the finished hours is that hour, drawn lighter.
  const H = p.data.hours;
  const hourChart = (title, rows, series, total, unitNow) => {
    if (!rows?.length) return '';
    const sums = rows.map((r) => series.reduce((a, k) => a + (r[k.key] || 0), 0));
    const last = rows.length - 1;
    const extra = total != null ? Math.max(0, total - sums.reduce((a, x) => a + x, 0)) : 0;
    if (extra > 0) sums[last] += extra;
    const max = Math.max(...sums, 0.001);
    const bars = Array.from({ length: 24 }, (_, i) => {
      const r = rows[i];
      if (!r) return `<span class="th-hb is-empty" aria-hidden="true"></span>`;
      const hh = String(new Date(r.t).getHours()).padStart(2, '0');
      const segs = series.map((k) => (r[k.key] > 0 ? `<i class="${k.cls}" style="height:${(r[k.key] / max) * 100}%"></i>` : '')).join('') + (i === last && extra > 0 ? `<i class="is-now" style="height:${(extra / max) * 100}%"></i>` : '');
      const tip = `kl. ${hh}–${String((Number(hh) + 1) % 24).padStart(2, '0')}: ${series.map((k) => `${k.label} ${nf(r[k.key] || 0, 2)}`).join(' · ')}${i === last && extra > 0 ? ` · i gang ${nf(extra, 2)}` : ''} kWh`;
      return `<span class="th-hb" data-tip="${esc(tip)}" title="${esc(tip)}">${segs}</span>`;
    }).join('');
    const legend = series.length > 1 ? `<span class="th-hleg">${series.map((k) => `<span><i class="${k.cls}"></i>${k.label}</span>`).join('')}</span>` : '';
    return `<div class="th-hchart"><div class="th-hhead"><b>${title}</b><small>største time ${nf(max, max < 1 ? 2 : 1)} kWh${unitNow ? ` · ${unitNow}` : ''}</small>${legend}</div>
      <div class="th-hbars" role="img" aria-label="${esc(title)} pr. time i dag">${bars}</div>
      <div class="th-haxis" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div></div>`;
  };
  const elToday = (Array.isArray(U.units) ? U.units : []).reduce((a, u) => a + (uNum(u.today) || 0), 0);
  const charts = H?.rows?.length ? `<div class="th-hcharts">${hourChart('Fjernvarme pr. time', H.rows, [{ key: 'rad', cls: 'k-rad', label: 'radiatorer' }, { key: 'water', cls: 'k-water', label: 'varmt vand' }], dToday, '')}${hourChart('El til varmepumper og ventilation', H.rows, [{ key: 'el', cls: 'k-el', label: 'el' }], elToday || null, '')}</div>` : '';
  const gUse = uRows.length ? `<section class="cg-sec th-hg th-use"><div class="cg-sec-h"><h2>Forbrug i dag</h2><small>fjernvarme og el pr. enhed</small></div>${charts}<div class="cg-plate rows">${uRows.join('')}</div></section>` : '';

  const mode = st(cfg.mode);
  const C = cgRef.climate?.();                                       // THE Klima fact: the same figures as the chip on Overblik
  const heating = C ? C.heating : 0; const avg = C ? C.avg : null;
  const meta = `${heating ? `<b>${heating === 1 ? 'Ét rum varmer' : `${heating} rum varmer`}</b>` : 'Ingen rum varmer lige nu'}${avg != null ? ` · gennemsnit <b>${deg(avg)}</b>` : ''}.`;
  // the house mode: in the head on wide screens; below 1000 px its own full-width row under the head (four equal segments,
  // "Væk" for "Ingen hjemme" on a phone) – never squeezed beside the sentence or into the stuck bar
  const SHORT = { 'Ingen hjemme': 'Væk' };
  const modeSeg = mode ? seg(cfg.mode, mode.options || [], mode.s, {}, 'Husets tilstand', SHORT) : '';
  const modeRow = mode ? `<div class="th-moderow"><span class="th-mode-l">Huset</span>${modeSeg}</div>` : '';
  const actions = `${mode ? `<span class="th-mode"><span class="th-mode-l">Huset</span>${modeSeg}</span>` : ''}<button class="icon-btn" data-pg-reload="heat" aria-label="Opdater" title="Opdater">${I.refresh}</button>`;
  const err = p.err ? `<p class="cg-quiet th-err">${MARK.warn}<span>Kunne ikke opdatere: ${esc(p.err)}. Viser data fra ${agoLong(p.at)}.</span></p>` : '';
  return `${cgRef.pageHead({ view: 'heat', title: 'Varme', meta, actions })}${err}
    <div class="th-heat">${modeRow}${tiles.length ? `<section class="cg-sec th-hrooms"><div class="cg-sec-h"><h2>Rum</h2></div><div class="cg-tiles roomy th-cgrid">${tiles.join('')}</div></section>` : ''}${gUse}${gPumps}${gVent}
      <p class="th-foot">Rummene styres af Better Thermostat, varmepumperne af Qlima Control – de samme termostater som Varme Center.</p></div>`;
}

// ======================================================================================================================
// VENTILATION (the HCH5 card, SPEC D10/D14/D15): ONE plate that reads at a glance – the air-flow picture (outdoor air in →
// supply, extract → exhaust through the heat exchanger, the four temperatures at the ends, the heat recovery in the middle,
// the bypass arc while the damper is open, the afterheat coil lit while it heats), the figures the unit reports (fans, air
// flow, CO₂, humidity, filter, power, recovered heat) and its controls as a grouped list (mode, level – running vs chosen –,
// bypass, free cooling, afterheat, boost, cooling, fireplace, bonfire). Every fact once; whatever has no data is left out.
// The unit's alarms and warnings are lines at the top of the card, its overall state is the mark in the section header.
// Entities: settings heat.vent (controls) + heat.vent.info (read only) + heat.vent.alarms (server/defaults.js).
// ======================================================================================================================
const V_IC = { stop: IC.stop };
const V_ALARM = {
  extract_fan_not_running: 'Udsugningsventilatoren kører ikke', supply_fan_not_running: 'Indblæsningsventilatoren kører ikke',
  outdoor_temperature_sensor_fault: 'Fejl på udeluftføleren (T1)', supply_temperature_sensor_fault: 'Fejl på indblæsningsføleren (T2)',
  extract_temperature_sensor_fault: 'Fejl på udsugningsføleren (T3)', exhaust_temperature_sensor_fault: 'Fejl på afkastføleren (T4)',
  room_temperature_sensor_fault: 'Fejl på rumføleren', outdoor_temperature_below_13_degc: 'Udeluften er under −13°',
  supply_air_below_5_degc: 'Indblæsningsluften er under 5°', fire_temperature_above_70_degc: 'Brandtermostat: over 70°',
};
// the controller's free-cooling state (cooling_state in dantherm-hch5-control/gateway/controller_core.py: every value it
// sets), in words; a value it adds later reads "Ukendt tilstand", never the raw word
const V_COOL = {
  active: 'Køler med udeluften nu', disabled: '', outdoor_too_cold: 'Udeluften er for kold', not_cooler_outside: 'Ikke køligere ude end inde',
  room_below_start: 'Huset er under starttemperaturen', room_satisfied: 'Huset er kølet ned', qualifying: 'Tjekker forholdene',
  opening: 'Åbner bypass', minimum_on_hold: 'Holder bypass åben (minimumstid)', minimum_off_hold: 'Venter (minimumspause)', standby: 'Anlægget er slukket',
  sensor_missing: 'Mangler en føler', manual_mode: 'Kun i auto-drift', vacation: 'Ferie', bonfire: 'Bål i haven',
};
// frost in the exchanger (frost_state in gateway/diagnostics.py: ok, watch, risk, unknown = no T4)
const V_FROST = { watch: ['warn', 'Frost i veksleren: hold øje'], risk: ['crit', 'Frostrisiko i veksleren'] };
const V_MODE = { local_auto: 'Lokal auto', smart_auto: 'Smart auto', manual: 'Manuel' };
// the controller's reason for the running level, in Danish words and Danish numbers (it mixes in a few English words). A
// countdown's own facts (trin, time left, bypass open, unit off) are already in the row and in the timed function's row.
const V_REASON = [[/\bCO2\b/g, 'CO₂'], [/\s*\((auto|manual)\)/gi, ''], [/Downshift delay/gi, 'venter med at skrue ned'],
  [/Boost hold/gi, 'holder boost'], [/Hysteresis/gi, 'hysterese'], [/Controller starting/gi, 'Styringen starter'], [/HA demand:/gi, 'Behov fra HA:'],
  [/HA offline/gi, 'HA svarer ikke'], [/RH\/CO₂ normal/gi, 'Fugt og CO₂ er normale'], [/^Ferie mode\b/i, 'Ferie'], [/Quick Boost/gi, 'Boost'],
  [/Frikøling \([a-z_]+\)/g, 'Frikøling'], [/(\d)\s*°C/g, '$1°'], [/(\d)\.(\d)/g, '$1,$2'], [/(\d)%/g, '$1 %'],
  [/(CO₂[^·;,]*?)(\d{3,4})(?![\d,.]|\s*ppm)/g, '$1$2 ppm']];
const V_TIMED = /^(Boost|Køl|Ferie|Bål i haven)\b/i;
const vReason = (x) => String(x || '').split(/\s*;\s*/).map((part) => {
  const s = V_REASON.reduce((acc, [re, to]) => acc.replace(re, to), part.trim());
  return V_TIMED.test(s) ? s.replace(/\s*·\s*(trin \d+|ca\. \d+ min tilbage|bypass åben|anlæg slukket)/gi, '') : s;
}).filter(Boolean).join(' · ');
const V_AIRQ = { good: 'God luftkvalitet', moderate: 'Moderat luftkvalitet', poor: 'Dårlig luftkvalitet' };
const vCap = (x) => (x ? x[0].toUpperCase() + x.slice(1) : x);
const nf1 = (x) => Number(x).toLocaleString('da-DK', { minimumFractionDigits: 1, maximumFractionDigits: 1 });   // 22,9° / 23,0°
const deg1 = (x) => `${nf1(x)}°`;
// durations the same way everywhere on the card: "12 min", "1 t", "1 t 05 min"
const vDur = (sec) => { const m = Math.max(1, Math.round(sec / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} t${m % 60 ? ` ${String(m % 60).padStart(2, '0')} min` : ''}`; };
const vShort = (o) => (/^(slukket|off)$/i.test(o) ? 'Fra' : String(o).replace(/\s*(min|minutter)$/i, ' min').replace(/\s*timer?$/i, ' t'));
const V_OFF = /^(slukket|off|fra)$/i;

function ventCard(v, st, ctl, kit) {
  const { seg, stepper } = kit;
  const I = v.info || {};
  const ok = (e) => e && e.s != null && !['unknown', 'unavailable', ''].includes(String(e.s));
  const live = (e) => e && e.s != null && String(e.s) !== 'unavailable';   // a button: "unknown" = never pressed, still usable
  const cs = (id) => { const e = st(id); return ok(e) ? e : null; };        // a control with a state – offline = left out
  const sv = (k) => cs(I[k]);                                                 // a fact with data, or null
  const n = (k) => { const e = sv(k); const x = e ? Number(e.s) : NaN; return Number.isFinite(x) ? x : null; };
  const t = (k) => { const e = sv(k); return e ? String(e.s) : ''; };
  const on = (k) => t(k) === 'on';

  const level = cs(v.level); const vmode = cs(v.mode); const byp = cs(v.bypass); const ah = cs(v.afterheat);
  const T = { out: n('outdoor'), sup: n('supply'), ext: n('extract'), exh: n('exhaust') };
  // offline: the HCH5 controller (its level and mode) or the unit's PassiveLink (the four temperatures) has entities but no data
  const ctlKnown = !!(st(v.level) || st(v.mode)); const tKnown = ['outdoor', 'supply', 'extract', 'exhaust'].some((k) => st(I[k]));
  if (!ctlKnown && !tKnown) return '';
  const ctlDown = ctlKnown && !level && !vmode;
  const dataDown = tKnown && Object.values(T).every((x) => x == null);

  // ---- state: alarms and warnings (lines at the top), neutral notes, and the one mark in the section header ----
  const crit = []; const warn = []; const note = [];
  if (ctlDown) crit.push('Ingen forbindelse til HCH5-styringen');
  if (dataDown) crit.push('Ingen data fra anlægget');
  else if (sv('link') && !on('link')) crit.push('Ingen forbindelse til anlægget (HAC1)');
  for (const id of v.alarms || []) { const e = st(id); if (e && e.s === 'on') crit.push(V_ALARM[id.replace(/^.*_alarm_/, '')] || String(e.name || id).replace(/^Alarmer\s*/i, '')); }
  const ahFrost = n('ahFrost');
  if (ahFrost != null && ahFrost < 5) crit.push(`Eftervarmens frostføler viser ${deg1(ahFrost)}`);
  const frost = t('frost');
  if (frost && frost !== 'ok') {
    const [k, x] = V_FROST[frost] || ['warn', 'Frost i veksleren: ukendt tilstand'];
    (k === 'crit' ? crit : warn).push(T.exh != null ? `${x} (afkast ${deg1(T.exh)})` : x);
  }
  const dt = t('diagText');
  if (t('diagStatus') && t('diagStatus') !== 'ok' && dt && !/^ingen$/i.test(dt)) (t('diagStatus') === 'critical' ? crit : warn).push(dt);
  const panel = on('panel');                                                  // HCP4 in charge: normal, a note – not a warning
  if (panel && !vmode) note.push('Styres fra panelet (HCP4)');
  const fStat = t('filterStatus'); const fAlarm = on('filterAlarm') || fStat === 'overdue';
  const fSoon = !fAlarm && fStat === 'change_soon';
  const effE = cs(v.effective); const effN = effE ? Number(effE.s) : NaN;
  const standbyLeft = n('standbyLeft') || 0; const bonLeft = n('bonfireLeft') || 0;
  const standby = (t('standby') && t('standby') !== 'Tændt') || standbyLeft > 0 || level?.s === 'OFF' || bonLeft > 0 || effN === 0;
  const lowRec = t('recoveryStatus') === 'low';
  const state = ctlDown || dataDown ? ['crit', 'Ingen forbindelse']
    : crit.length || fAlarm ? ['crit', crit.length ? 'Alarm' : 'Filteret skal skiftes']
      : warn.length || fSoon || lowRec ? ['warn', warn.length ? 'Advarsel' : fSoon ? 'Filteret skal snart skiftes' : 'Lav varmegenvinding']
        : standby ? ['rest', bonLeft > 0 ? 'Slukket · bål i haven' : standbyLeft > 0 ? `Slukket · ${vDur(standbyLeft)} tilbage` : 'Slukket'] : ['ok', 'I drift'];
  const alerts = [...crit.map((x) => ['crit', x]), ...warn.map((x) => ['warn', x]), ...note.map((x) => ['note', x])];
  const alertHtml = alerts.length ? `<div class="th-valerts">${alerts.map(([k, x]) => `<p class="th-valert ${k}">${MARK[k === 'note' ? 'rest' : k]}<span>${esc(x)}</span></p>`).join('')}</div>` : '';

  // ---- the air-flow picture: outside at the left, the house at the right; the exchanger in the middle ----
  const eff = n('efficiency'); const bypassOpen = on('bypassOpen');
  const ahHeat = on('ahActive');
  const lbl = (cls, name, val) => (val == null ? '' : `<span class="th-ft ${cls}"><small>${name}</small><b>${nf1(val)}<i>°</i></b></span>`);
  const chev = (x, y, dir) => `<path class="th-fl-ch" d="M${x - 3 * dir} ${y - 4.5}l${4.5 * dir} 4.5l${-4.5 * dir} 4.5"/>`;
  // live: air dots move along each lane at the fans' speed (paused when the unit rests); the exchanger's plates carry the
  // heat from the extract air (bottom) up to the supply air – still and grey while the bypass leads the supply air around it.
  // The phase comes from the clock, so a redraw (every 10 s) continues the motion instead of restarting it.
  const moving = !standby;
  const fanPct = (k) => { const x = n(k); return x == null ? 50 : Math.max(12, Math.min(100, x)); };
  const supSpeed = fanPct('supplyPct'); const extSpeed = fanPct('extractPct');
  const anim = (pct) => { const dur = 16 / (0.6 * pct); return `animation-duration:${dur.toFixed(2)}s;animation-delay:-${((Date.now() / 1000) % dur).toFixed(2)}s`; };
  const recovering = moving && !bypassOpen;
  const plates = Array.from({ length: 10 }, (_, i) => `<path${recovering ? ` style="${anim(Math.min(supSpeed, extSpeed) * 0.5)}"` : ''} d="M${84 + i * 14} 136L${124 + i * 14} 34"/>`).join('');
  // bypass closed: the two air streams CROSS in the exchanger (outdoor air top left → supply bottom right, extract top right →
  // exhaust bottom left); bypass open: the supply air runs straight along the top and around the exchanger (as before)
  const cross = !bypassOpen;
  const supPath = cross ? 'M4 60H96C128 60 192 110 224 110H316' : 'M4 60H316';   // bypass open: two straight lines (user 2026-11-16)
  const extPath = cross ? 'M316 60H224C192 60 128 110 96 110H4' : 'M316 110H4';
  const cy = cross ? 110 : 60;                                     // the supply air leaves the unit here (the afterheat coil sits on it)
  const coil = ah ? `<g class="th-fl-coil${ahHeat ? ' on' : ''}"><title>Eftervarmeflade${ahHeat ? ' – varmer' : ''}</title><rect x="226" y="${cy - 11}" width="22" height="22" rx="5"/><path d="M230 ${cy + 6}l3-12 3 12 3-12 3 12 3-12"/></g>` : '';
  const pic = Object.values(T).some((x) => x != null) ? `<div class="th-flow${standby ? ' is-rest' : ''}${bypassOpen ? ' is-bypass' : ''}${recovering ? ' is-rec' : ''}" role="img" aria-label="Luftens vej gennem anlægget${T.out != null ? `: udeluft ${deg1(T.out)}` : ''}${T.sup != null ? `, indblæsning ${deg1(T.sup)}` : ''}${T.ext != null ? `, udsugning ${deg1(T.ext)}` : ''}${T.exh != null ? `, afkast ${deg1(T.exh)}` : ''}${eff != null ? `, varmegenvinding ${nf(eff, 0)} %` : ''}">
    <svg viewBox="0 0 320 170" aria-hidden="true" focusable="false"><defs><linearGradient id="th-vg" gradientUnits="userSpaceOnUse" x1="4" x2="316" y1="0" y2="0"><stop offset="0" class="th-fl-c"/><stop offset=".3" class="th-fl-c"/><stop offset=".7" class="th-fl-w"/><stop offset="1" class="th-fl-w"/></linearGradient>
      <clipPath id="th-vx"><rect x="108" y="34" width="104" height="102" rx="18"/></clipPath></defs>
      ${cross ? `<path class="th-fl-lane" d="${extPath}"/><path class="th-fl-lane th-fl-gap" clip-path="url(#th-vx)" d="${supPath}"/><path class="th-fl-lane" d="${supPath}"/>` : `<path class="th-fl-lane th-fl-cold" d="M4 60H316"/><path class="th-fl-lane th-fl-warm" d="M4 110H316"/>`}
      <rect class="th-fl-ex" x="108" y="34" width="104" height="102" rx="18"/>
      <g class="th-fl-plates" clip-path="url(#th-vx)">${plates}</g>
      ${moving ? `<path class="th-fl-air" style="${anim(supSpeed)}" d="${supPath}"/><path class="th-fl-air" style="${anim(extSpeed)}" d="${extPath}"/>` : ''}
      ${chev(52, 60, 1)}${chev(284, cy, 1)}${chev(52, 110, -1)}${chev(284, cross ? 60 : 110, -1)}${coil}
    </svg>
    ${lbl('tl', 'Udeluft', T.out)}${cross ? `${lbl('tr', 'Udsugning', T.ext)}${lbl('br', 'Indblæsning', T.sup)}` : `${lbl('tr', 'Indblæsning', T.sup)}${lbl('br', 'Udsugning', T.ext)}`}${lbl('bl', 'Afkast', T.exh)}
    <span class="th-fs l" aria-hidden="true">Ude</span><span class="th-fs r" aria-hidden="true">Huset</span>
    ${bypassOpen ? '<span class="th-fx is-off"><b>Bypass åben</b><small>ingen genvinding</small></span>' : eff != null ? `<span class="th-fx on-x${lowRec ? ' warn' : ''}"><b>${nf(eff, 0)}<i>%</i></b><small>genvinding</small></span>` : ''}
  </div>` : '';

  // ---- the figures (each only with data) ----
  const fig = (name, val, unit, sub = '', cls = '') => (val == null ? '' : `<div class="th-vf ${cls}"><small>${name}</small><b>${val}${unit ? `<i>${unit}</i>` : ''}</b>${sub ? `<span>${sub}</span>` : ''}</div>`);
  const join = (...a) => a.filter(Boolean).join(' · ');
  const W = n('recovered'); const rToday = n('recoveredToday'); const rf = n('recoveryFactor');
  const fLife = n('filterLife'); const fDays = n('filterDays'); const fPow = n('filterPower');
  // humidity: the headline is the unit's own sensor; Smart auto's most humid room only when it says something else
  const rh = n('humidity'); const rhMax = n('rhMax'); const rhRoom = t('rhMaxRoom');
  const rhMore = rhMax != null && rh != null && Math.abs(Math.round(rhMax) - Math.round(rh)) >= 2;
  const fan = (pct) => (pct == null ? null : nf(pct));
  const figs = [
    fig('Indblæsning', fan(n('supplyPct')), '%', join('ventilator', n('supplyRpm') != null ? `${nf(n('supplyRpm'))} rpm` : '')),
    fig('Udsugning', fan(n('extractPct')), '%', join('ventilator', n('extractRpm') != null ? `${nf(n('extractRpm'))} rpm` : '')),
    fig('Luftmængde', n('airflow') != null ? nf(n('airflow')) : null, 'm³/h', join('anslået', n('sfp') != null ? `SFP ${nf(n('sfp'))} J/m³` : '')),
    fig('CO₂', n('co2') != null ? nf(n('co2')) : null, 'ppm', V_AIRQ[t('airQuality')] || '', t('airQuality') === 'poor' ? 'warn' : ''),
    rh != null ? fig('Luftfugtighed', nf(rh), '%', rhMore ? `Rum: højest ${nf(rhMax)} %${rhRoom ? ` (${esc(rhRoom)})` : ''}` : '')
      : fig('Luftfugtighed', rhMax != null ? nf(rhMax) : null, '%', `højest i rummene${rhRoom ? ` (${esc(rhRoom)})` : ''}`),
    fig('Filter', fLife != null ? nf(fLife) : null, '%', join(fAlarm ? 'skal skiftes' : fSoon ? 'skift snart' : '', fDays != null ? `${plural(Math.round(fDays), 'dag', 'dage')} tilbage` : '', fPow != null ? `strøm ${nf(fPow, 2)}× rent` : ''), fAlarm ? 'crit' : fSoon ? 'warn' : ''),
    // the afterheat coil's water side: Δ big, frem → retur under it
    n('ahFlow') != null && n('ahReturn') != null ? fig('Eftervarme vand', nf1(n('ahFlow') - n('ahReturn')), '° Δ', `frem ${deg1(n('ahFlow'))} · retur ${deg1(n('ahReturn'))}`) : '',
    fig('Elforbrug', n('power') != null ? nf(n('power')) : null, 'W', n('energyToday') != null ? `${nf(n('energyToday'), 2)} kWh i dag` : ''),
    fig('Genvundet varme', W != null ? (W >= 1000 ? nf(W / 1000, 2) : nf(W)) : null, W != null && W >= 1000 ? 'kW' : 'W', join(rToday != null ? `${nf(rToday, 1)} kWh i dag` : '', rf != null ? `${nf(rf, 0)}× strømmen` : '')),
  ].filter(Boolean);
  const fc = figs.length; const wideCols = fc <= 4 ? fc : fc <= 6 ? 3 : 4;
  const figHtml = fc ? `<div class="th-vfig" style="--vf-cols:${wideCols}">${figs.join('')}</div>` : '';

  // ---- the controls: a grouped list, the label at the left, its control at the right (stacked when narrow) ----
  // a control without data (the controller offline) is left out – never a button that sends to a dead entity
  const row = (label, control, sub = '', cls = '') => `<div class="th-vrow ${cls}"><span class="th-vk"><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span><span class="th-vc">${control}</span></div>`;
  const labels = (e, map) => Object.fromEntries((e.options || []).map((o) => [o, map[o] || vCap(String(o).replace(/_/g, ' '))]));
  const rows = [];
  if (vmode) rows.push(row('Drift', seg(v.mode, vmode.options || [], vmode.s, labels(vmode, V_MODE), 'Driftstilstand'), join(on('vacation') ? 'Ferie' : '', panel ? 'Styres fra panelet (HCP4)' : ''), 'stack'));
  if (level) {
    // the select holds the chosen level; the unit may run another one (auto, boost, cooling, bonfire): that one is the filled
    // segment, the chosen one (in manual mode) a dashed ring
    const effOpt = Number.isFinite(effN) ? (effN === 0 ? 'OFF' : String(Math.round(effN))) : '';
    const opts = level.options || [];
    const vRun = level.s !== 'OFF' && opts.includes(effOpt) ? effOpt : level.s;
    const vAuto = vmode && /auto/.test(vmode.s);
    const pick = !vAuto && level.s !== vRun && opts.includes(level.s) ? level.s : '';
    const segHtml = opts.length ? `<div class="cg-seg th-seg th-lvl" role="group" aria-label="Ventilationsniveau">${opts.map((o) => {
      const lab = o === 'OFF' ? 'Fra' : o; const isRun = o === vRun; const press = ctl && !(isRun && !vAuto && o === level.s);
      return `<button type="button" class="${isRun ? 'on' : ''}${o === pick ? ' pick' : ''}" ${press ? `data-ht-opt="${esc(v.level)}" data-v="${esc(o)}"` : 'disabled'} aria-pressed="${isRun}"${o === pick ? ' title="Valgt niveau"' : ''}>${esc(lab)}</button>`; }).join('')}</div>` : '';
    const reason = vReason(t('reason'));
    const top = opts.filter((o) => o !== 'OFF').slice(-1)[0] || '';
    const sub = join(vRun === 'OFF' ? 'Anlægget er slukket' : vRun && opts.length ? `Kører på trin ${esc(vRun)} af ${esc(top)}` : '', pick ? `valgt ${esc(pick)}` : '', esc(reason));
    rows.push(row('Niveau', segHtml, sub, 'full th-vlvl'));
  }
  if (byp) rows.push(row('Bypass', seg(v.bypass, byp.options || [], byp.s, labels(byp, { off: 'Auto', on: 'Åben' }), 'Bypass'), sv('bypassOpen') ? (bypassOpen ? 'Spjældet er åbent' : 'Spjældet er lukket') : ''));
  const fcE = cs(v.freeCool);
  if (fcE) {
    const fOn = fcE.s === 'on'; const cst = t('coolState');
    const why = fOn ? (cst ? (V_COOL[cst] ?? 'Ukendt tilstand') : '') : 'Slået fra';
    rows.push(`<button type="button" class="th-vrow th-vsw" ${ctl ? `data-ht-tog="${esc(v.freeCool)}" data-v="${fOn ? 0 : 1}"` : 'disabled'} role="switch" aria-checked="${fOn}"><span class="th-vk"><b>Frikøling</b>${why ? `<small>${esc(why)}</small>` : ''}</span><i class="sw ${fOn ? 'on' : ''}"></i></button>`);
  }
  if (ah) {
    const ahOff = ah.s === 'off'; const b = n('ahBefore'); const a = n('ahAfter'); const p = n('ahPower');
    const stop = /^true$/i.test(t('ahSummerStop'));
    const sub = ahOff ? '' : stop ? 'Spærret om sommeren (varmt ude)' : join(ahHeat ? 'Varmer nu' : '', b != null && a != null ? `luft ${deg1(b)} → ${deg1(a)}` : '', p != null && p >= 20 ? `${nf(p)} W` : '');
    rows.push(row('Eftervarme', ahOff ? '<span class="th-offtx">Slukket</span>' : stepper(v.afterheat, 'Eftervarme', deg1), vCap(sub), ahOff ? '' : 'stack'));
  }
  // timed functions: three durations, or – while it runs – the time left and Stop
  const timed = (label, ids, stopId, leftKey, idle, run) => {
    const btns = (ids || []).filter((id) => live(st(id))); const left = n(leftKey) || 0;
    if (left > 0) return row(label, ctl && stopId && live(st(stopId)) ? `<span class="th-btnrow"><button type="button" class="btn sm" data-ht-press="${esc(stopId)}" data-name="Stop ${esc(label.toLowerCase())}">${V_IC.stop}Stop</button></span>` : '', `${run} · ${vDur(left)} tilbage`, 'is-run');
    if (!btns.length || !ctl) return '';
    return row(label, `<span class="th-btnrow">${btns.map((id) => { const w = String(st(id).name || id).replace(/^.*(boost|K[øo]l)\s*/i, '').trim();
      return `<button type="button" class="btn sm" data-ht-press="${esc(id)}" data-name="${esc(`${label} i ${w}`)}" aria-label="${esc(`${label} i ${w}`)}">${esc(vShort(w))}</button>`; }).join('')}</span>`, idle, 'stack');
  };
  rows.push(timed('Boost', v.boost, v.boostStop, 'boostLeft', 'Højeste trin i en periode', 'Kører'));
  rows.push(timed('Køl', v.cool, v.coolStop, 'coolLeft', 'Bypass, højeste trin og lav eftervarme', 'Køler'));
  // a duration select (Slukket, 15 min, 1 time …): "Fra", "15 min", "1 t" so six fit beside the label. Choosing a duration
  // asks first (data-confirm, see bindVentConfirm) – one tap must not stop the extract or the whole unit for hours; "Fra" does not ask
  const timedSel = (label, id, leftKey, idle, ask) => {
    const e = cs(id); if (!e || !(e.options || []).length) return '';
    const left = n(leftKey) || 0;
    const lab = Object.fromEntries(e.options.map((o) => [o, vShort(o)]));
    let html = seg(id, e.options, e.s, lab, label);
    for (const o of e.options) {
      if (V_OFF.test(o)) continue;
      const at = `data-ht-opt="${esc(id)}" data-v="${esc(o)}"`;
      html = html.replace(at, () => `${at} data-confirm="${esc(ask(o))}"`);
    }
    return row(label, html, left > 0 ? `${vDur(left)} tilbage` : idle, `stack${left > 0 ? ' is-run' : ''}`);
  };
  rows.push(timedSel('Pejs', v.fireplace, 'fireLeft', 'Overtryk, når der tændes op', (o) => `Pejs i ${o}? Udsugningen stopper, så der bliver overtryk i huset.`));
  rows.push(timedSel('Bål i haven', v.bonfire, 'bonfireLeft', 'Mindst mulig udeluft ind', (o) => `Bål i haven i ${o}? Anlægget slukkes.`));
  const ctlHtml = rows.filter(Boolean).join('');

  const head = `<div class="cg-sec-h"><h2>Ventilation</h2><small class="th-vst ${state[0]}">${MARK[state[0]]}${esc(state[1])}</small></div>`;
  return `<section class="cg-sec th-vsec">${head}<div class="cg-plate th-vcard${state[0] === 'crit' ? ' attn' : state[0] === 'warn' && alerts.some(([k]) => k === 'warn') ? ' attn warn' : ''}"><div class="th-vgrid">${alertHtml ? `<div class="th-va">${alertHtml}</div>` : ''}${pic || figHtml ? `<div class="th-vleft">${pic ? `<div class="th-vpic">${pic}</div>` : ''}${figHtml ? `<div class="th-vfigs">${figHtml}</div>` : ''}</div>` : ''}${ctlHtml ? `<div class="th-vctl">${ctlHtml}</div>` : ''}</div></div></section>`;
}
// Pejs / Bål i haven ask before they act. The engine's data-ht-opt handler listens on document in the capture phase, so this
// one listens on window (capture runs window → document): a cancelled question stops the click before the engine sees it
function bindVentConfirm() {
  window.addEventListener('click', (ev) => {
    const b = ev.target.closest?.('#toolView [data-ht-opt][data-confirm]'); if (!b || b.disabled) return;
    if (!confirm(b.dataset.confirm)) { ev.preventDefault(); ev.stopImmediatePropagation(); }
  }, true);
}

// ======================================================================================================================
// FORLAD HUSET (SPEC D14/D15): one summary line in the head, then the checklist – one grouped list per kind of thing that is
// not in order (sections without items are left out), each row with its fix capsule; what IS in order is one quiet line.
// Small sections pack side by side (cg.masonry); a long list (36 lamps) spans the canvas in two columns of rows.
// ======================================================================================================================
const ALARM = { armed_away: 'tilkoblet (ude)', armed_home: 'tilkoblet (hjemme)', armed_night: 'tilkoblet (nat)', armed_vacation: 'tilkoblet (ferie)', disarmed: 'frakoblet', triggered: 'UDLØST', arming: 'tilkobler…', pending: 'venter…' };
function leave(classic) {
  const p = PG.leave;
  if (!p?.data) return classic();
  const d = p.data; const ctl = canControl();
  // the lights the way Styring shows them: by room (pseudo-rooms placed in the room their name names, else "Hele huset"),
  // bulbs with the same name in a room = ONE lamp row ("Spejl · 4 pærer"), rooms in Styring's order
  const hide = hiddenAreas();
  const styRooms = (PG.styring?.data?.floors || []).flatMap((g) => g.areas.map((a) => a.name)).filter((x) => !hide.has(x.toLowerCase()));
  const roomNames = [...new Set([...styRooms, ...d.lights.map((x) => x.area).filter((x) => x && !hide.has(x.toLowerCase()))])];
  // the shared light count (cg.lights()) needs the Styring data: fetch it quietly when this page is opened first
  if (!PG.styring?.data && !PG.styring?.loading) pgLoad('styring', '/api/x/home', 120_000);
  const L = cgRef.lights?.() || null;
  // a bulb whose HA area is a pseudo-room ("Lys grupper") is what Styring draws as a GROUP switch and the count leaves out:
  // it is listed in its own section "Lysgrupper" – never as a lamp under a room – so the lamps here say what Styring says
  const grp = [];
  const lroom = new Map();
  for (const x of d.lights) {
    if (x.area && hide.has(x.area.toLowerCase())) { grp.push(x); continue; }
    const r = x.area && !hide.has(x.area.toLowerCase()) ? x.area : roomFor(roomNames, `${x.name} ${x.id.split('.')[1] || ''}`) || 'Hele huset';
    const list = lroom.get(r) || lroom.set(r, []).get(r);
    // numbered bulbs of one lamp ("Garage PC – Pære 01" … "– Pære 04") are that lamp too: one row "Garage PC · 4 pærer"
    const name = x.name.replace(/\s*[–—-]\s*p(?:æ|ae)re\s*\d+$/i, '') || x.name;
    const same = list.find((y) => y.name.toLowerCase() === name.toLowerCase());
    if (same) same.ids.push(x.id); else list.push({ name, ids: [x.id] });
  }
  const order = (r) => { const i = styRooms.indexOf(r); return i < 0 ? (r === 'Hele huset' ? 1e4 : 1e3) : i; };
  const lrooms = [...lroom.entries()].sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0], 'da'));
  const lamps = lrooms.reduce((a, [, l]) => a + l.length, 0);
  const bulbs = lrooms.reduce((a, [, l]) => a + l.reduce((b, x) => b + x.ids.length, 0), 0);
  const lampN = lamps ? (L?.on || lamps) : 0;                        // "N ting": the lamps as Styring and Overblik count them
  const n = d.open.length + d.locks.length + lampN + grp.length + d.covers.length + d.tvs.length;
  const alarm = d.alarm ? `${ALARM[d.alarm] || d.alarm}` : '';
  const armed = d.alarm && d.alarm.startsWith('armed');
  const openFor = (t) => { if (!t) return 'åben'; const a = agoLong(t * 1000); return a === 'lige nu' ? 'lige åbnet' : `åben i ${a.replace(/\s+siden$/, '')}`; };
  const fix = (act, id, label, cls = '') => (ctl ? `<button type="button" class="btn sm ${cls}" data-pg-leave="${act}" data-id="${esc(id)}">${label}</button>` : '');
  const row = (mark, x, right) => `<div class="th-lrow">${mark}<span class="th-lname"><b>${esc(x.name)}</b>${x.area ? `<small>${esc(x.area)}</small>` : ''}</span>${right}</div>`;
  // a section = heading on the wallpaper (disc, title, count, one action) + one grouped list; long lists run in two columns
  // two or three short sections side by side only when they balance: one that is far taller than the rest beside it (6 open
  // doors next to 2 locks) left a hole the height of four rows under the short one – then each runs the canvas's width,
  // a list of four or more in two columns of rows
  const kinds = [d.locks, d.open, d.covers, d.tvs, lamps ? [] : grp].map((l) => l.length).filter(Boolean);
  const big = Math.max(0, ...kinds); const others = kinds.reduce((a, k) => a + k + 1.2, 0) - (big + 1.2);
  const stack = kinds.length > 1 && big + 1.2 > 1.6 * others;
  const sec = (key, title, kind, icon, items, render, action = '') => {
    if (!items.length) return null;
    const long = items.length > 8 || (stack && items.length >= 4);
    return { w: (long ? Math.ceil(items.length / 2) : items.length) + 1.2, all: long || stack, html: `<section class="cg-sec th-lsec th-l-${key}"><div class="cg-sec-h"><span class="cg-disc ${kind} on">${icon}</span><h2>${title}</h2><small>${items.length}</small>${action}</div><div class="cg-plate rows th-lrows ${long ? 'th-two' : ''}">${items.map(render).join('')}</div></section>` };
  };
  const blocks = [
    sec('locks', 'Ulåste låse', 'c-alert', IC.lockOpen, d.locks, (x) => row(MARK.crit, x, ctl ? fix('lock', x.id, `${TI.lock}<span>Lås</span>`, 'th-fixcrit') : `<span class="th-lm">${esc(x.state || 'ulåst')}</span>`)),
    sec('open', 'Åbne døre og vinduer', 'c-water', TI.window, d.open, (x) => row(MARK.warn, x, `<span class="th-lm">${openFor(x.since)}</span>`)),
    sec('covers', 'Garageporte', 'c-server', TI.garage, d.covers, (x) => row(MARK.warn, x, fix('cover-close', x.id, `${IC.down}<span>Luk</span>`))),
    sec('tvs', 'Tændte TV', 'c-media', TI.tv, d.tvs, (x) => row(MARK.on, x, fix('tv-off', x.id, 'Sluk'))),
    lamps ? null : sec('groups', 'Tændte lysgrupper', 'c-light', IC.group, grp, (x) => row(MARK.on, { name: x.name }, fix('light-off', x.id, 'Sluk'))),
  ].filter(Boolean);
  if (lamps) {
    blocks.push({ all: true, w: 1, html: `<div class="cg-sec-h th-lhead"><span class="cg-disc c-light on">${TI.light}</span><h2>Tændte lys</h2><small>${dots([L?.on ? `${plural(L.on, 'lys', 'lys')} i ${plural(L.roomsLit, 'rum', 'rum')}` : plural(lrooms.length, 'rum', 'rum'), plural(bulbs, 'pære', 'pærer')])}</small>${ctl && lamps + grp.length > 1 ? `<button type="button" class="btn sm primary th-lall" data-pg-leave="lights-off">${IC.power}<span>Sluk alle</span></button>` : ''}</div>` });
    for (const [r, list] of lrooms) {
      const rows = list.map((l) => `<div class="th-lrow">${MARK.on}<span class="th-lname"><b>${esc(l.name)}</b>${l.ids.length > 1 ? `<small>${l.ids.length} pærer</small>` : ''}</span>${!ctl ? '' : l.ids.length > 1
        ? `<button type="button" class="btn sm" data-th-loff="${esc(l.ids.join(','))}" data-name="${esc(l.name)}">Sluk</button>` : fix('light-off', l.ids[0], 'Sluk')}</div>`).join('');
      blocks.push({ w: list.length + 0.9, html: `<section class="cg-sec th-lsec th-lroom"><div class="cg-sec-h"><h3>${esc(r)}</h3><small>${plural(list.reduce((b, x) => b + x.ids.length, 0), 'pære', 'pærer')}</small></div><div class="cg-plate rows th-lrows">${rows}</div></section>` });
    }
    // the lit group switches pack with the rooms, after them (Styring draws them as groups, the lamps above leave them out)
    if (grp.length) blocks.push({ w: grp.length + 0.9, html: `<section class="cg-sec th-lsec th-lroom th-lgrp"><div class="cg-sec-h"><h3>Lysgrupper</h3><small>${plural(grp.length, 'gruppe', 'grupper')} tændt</small></div><div class="cg-plate rows th-lrows">${grp.map((x) => row(MARK.on, { name: x.name }, fix('light-off', x.id, 'Sluk'))).join('')}</div></section>` });
  }
  // what is in order: one quiet line (only the kinds that are NOT listed above)
  const okKinds = [!d.locks.length && 'låsene er låst', !d.open.length && 'døre og vinduer er lukket', !d.covers.length && 'garageportene er lukket', !lamps && !grp.length && 'lyset er slukket', !d.tvs.length && 'TV er slukket'].filter(Boolean);
  const okLine = okKinds.length ? `${okKinds.length > 1 ? `${okKinds.slice(0, -1).join(', ')} og ${okKinds.at(-1)}` : okKinds[0]}` : '';
  const quiet = okLine && n ? `<p class="cg-quiet th-ok">${MARK.ok}<span>I orden: ${esc(okLine)}.</span></p>` : '';
  const clear = n ? '' : `<section class="cg-plate th-clear"><span class="cg-disc c-safe on">${IC.check}</span><div><b>Klar til at gå</b><small>${esc(okLine.charAt(0).toUpperCase() + okLine.slice(1))}.</small></div></section>`;
  const alarmTx = alarm ? ` Alarmen er <span class="${armed ? '' : 'warn'}">${esc(alarm)}</span>.` : '';
  const meta = n ? `<b>${n === 1 ? 'Én ting' : `${n} ting`}</b> at se på, før I går.${alarmTx}` : `Alt er lukket og slukket.${alarmTx}`;
  const err = p.err ? `<p class="cg-quiet th-err">${MARK.warn}<span>Kunne ikke opdatere: ${esc(p.err)}. Viser data fra ${agoLong(p.at)}.</span></p>` : '';
  return `${cgRef.pageHead({ view: 'leave', title: 'Forlad huset', meta, actions: `<button class="btn" data-pg-reload="leave">${I.refresh}<span>Tjek igen</span></button>` })}
    <div class="th-leave">${err}${clear}${cgRef.masonry(balance(blocks), 'th-lmas')}${quiet}<p class="th-foot">Bilernes egne døre og låse er ikke med. Opdateret ${agoLong(p.at)}.</p></div>`;
}

// ======================================================================================================================
// ENERGI (SPEC D14/D15): the key figures as compact stat tiles in one full row, the hour chart in a group (today in the tint,
// yesterday neutral outlines, the hour now marked), then the money as grouped lists packed in two columns of equal height
// (cg.masonry). A row shows only the figures it has – each with its word – never a dash for a missing one.
// ======================================================================================================================
const EN_IC = { bolt: I.bolt, car: IC.car, fan: IC.fan, water: IC.water, fire: IC.flame, dish: IC.dish, wash: IC.wash };
const hh = (h) => String(h).padStart(2, '0');
function chart(c) {
  const nowH = new Date().getHours();
  const today = c.today.map((v, h) => (h <= nowH && v != null ? Number(v) : null));
  const yest = c.yesterday.map((v) => (v == null ? null : Number(v)));
  const top = Math.max(0.1, ...today.filter((v) => v != null), ...yest.filter((v) => v != null));
  const scale = niceMax(top);
  let peak = -1; today.forEach((v, h) => { if (v != null && (peak < 0 || v > today[peak])) peak = h; });
  const pc = (v) => (v == null ? 0 : Math.max(0.8, (v / scale) * 100));
  const cols = Array.from({ length: 24 }, (_, h) => {
    const t = today[h]; const y = yest[h];
    const cls = ['th-col', h === nowH ? 'now' : '', h === peak ? 'peak' : '', h > nowH ? 'later' : ''].filter(Boolean).join(' ');
    const tip = `kl. ${hh(h)}: i dag ${t == null ? 'ingen måling' : `${nf(t, 2)} kWh`} · i går ${y == null ? 'ingen måling' : `${nf(y, 2)} kWh`}`;
    // the peak's figure is centred over its bar – at either end of the day it is anchored to the bar's outer edge instead,
    // so it never runs over the axis figures (a peak at 00 covered "1,3" on a phone) or out of the plot
    const edge = h < 3 ? ' l' : h > 20 ? ' r' : '';
    const label = h === peak ? `<em class="th-peak${edge}" style="bottom:${pc(t)}%">${nf(t, 1)} kWh</em>` : '';
    return `<div class="${cls}" data-tip="${esc(tip)}"><div class="th-bars">${y != null ? `<i class="y" style="height:${pc(y)}%"></i>` : ''}${t != null ? `<i class="t" style="height:${pc(t)}%"></i>` : ''}${label}</div>${h === nowH ? '<span class="th-nu">nu</span>' : ''}<span class="th-hr ${h % 6 === 0 ? 'h6' : ''}">${h % 3 === 0 ? hh(h) : ''}</span></div>`;
  }).join('');
  // an axis figure with the decimals it needs (half of 2,5 is "1,25", not a rounded "1,3" that no gridline means)
  const tick = (v) => nf(v, [0, 1, 2].find((n) => Math.abs(Math.round(v * 10 ** n) - v * 10 ** n) < 1e-6) ?? 2);
  const grid = [1, 0.5, 0].map((f) => `<span class="th-gl ${f ? '' : 'z'}" style="bottom:${f * 100}%"><i>${tick(scale * f)}</i></span>`).join('');
  return `<section class="cg-sec th-chart"><div class="cg-sec-h"><h2>Time for time</h2><small>kWh pr. time</small>
      <span class="th-legend"><span><i class="t"></i>I dag</span><span><i class="y"></i>I går</span>${peak >= 0 ? `<span><i class="pk"></i>Top kl. ${hh(peak)}</span>` : ''}</span></div>
    <div class="cg-plate"><div class="th-plot">${grid}<div class="th-cols">${cols}</div></div></div></section>`;
}
function niceMax(v) { const steps = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 40, 50]; return steps.find((s) => s >= v * 1.05) || Math.ceil(v * 1.1); }

function energy(classic) {
  const p = PG.energy;
  if (!p?.data) return classic();
  const d = p.data; const c = d.curve; const ok = c && !c.error;
  const diff = ok ? c.todaySoFar - c.yesterdaySame : null;
  const priceId = S.settings?.overview?.price; const nowT = Date.now();
  const slot = allPrices().find((x) => nowT >= x.t && nowT < x.end);
  const pn = priceNow();                                                       // the sensor's quarter = Overblik's and the sheet's "Lige nu"
  const price = pn ? pn.price : slot ? slot.price : ent(priceId) ? num(priceId) : null;
  const pWhen = pn?.t != null ? `${hhmm(pn.t)}–${hhmm(pn.end)} ›` : 'Se timepriser ›';
  // a stat tile: the coloured disc, the word, the figure bold, one line of context
  const stat = (k, icon, v, unit, sub = '', attrs = '') => `<${attrs ? 'button type="button"' : 'div'} class="cg-tile c-energy th-stat" ${attrs}><span class="cg-disc on">${icon}</span><span class="cg-tile-t"><small class="th-k">${k}</small><b class="th-fv">${v}<i>${unit}</i></b>${sub ? `<small>${sub}</small>` : ''}</span></${attrs ? 'button' : 'div'}>`;
  const day = new Date().getDate();
  const stats = [
    ok ? stat('I dag', I.bolt, nf(c.todaySoFar, 1), 'kWh', Number.isFinite(diff) ? `${nf(Math.abs(diff), 1)} kWh ${diff >= 0 ? 'mere' : 'mindre'} end i går` : '') : '',
    ok ? stat('Hele i går', I.bolt, nf(c.yesterdayTotal, 1), 'kWh', Number.isFinite(c.yesterdaySame) ? `${nf(c.yesterdaySame, 1)} kWh til samme tid` : '') : '',
    d.houseMonth != null ? stat('Denne måned', I.bolt, nf(d.houseMonth, 0), 'kWh', day > 1 ? `${nf(d.houseMonth / day, 1)} kWh pr. dag` : '') : '',
    price != null ? stat('Elpris nu', I.bolt, krf(price), 'kr/kWh', pWhen, 'data-price') : '',
  ].filter(Boolean);
  // money (SPEC D10/D15): one section per group with ONE column meaning for every row in it – "i dag" only when every row has
  // it, then the long figure (måned or i alt). A group whose rows mix "måned" and "i alt" (Apparater: the car counts since the
  // start, the pumps by month) becomes two lists with their own words; a row that is 0 kr in every column is left out.
  const blocks = [];
  // the head's sentence = the household's month (the first group whose every row has a month figure): a fact, not a label
  const hh0 = (d.groups || []).find((g) => g.kind !== 'per' && g.rows?.length > 1 && g.rows.every((r) => r.month != null));
  const hhSum = hh0 ? hh0.rows.reduce((a, r) => a + r.month, 0) : null;
  const hhNames = hh0 ? hh0.rows.map((r) => r.name.toLowerCase()) : [];
  const meta = hh0 ? `<b>${krf(hhSum, 0)} kr</b> til ${hhNames.length > 1 ? `${hhNames.slice(0, -1).join(', ')} og ${hhNames.at(-1)}` : hhNames[0]} denne måned.` : '';
  for (const g of d.groups || []) {
    if (!g.rows?.length) continue;
    const per = g.kind === 'per';
    const m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(g.title); const title = (m ? m[1] : g.title).replace(/\s+denne måned$/i, ''); const src = m ? m[2] : '';
    const parts = per ? [['per', g.rows]] : [['month', g.rows.filter((r) => r.month != null)], ['total', g.rows.filter((r) => r.month == null && r.total != null)], ['today', g.rows.filter((r) => r.month == null && r.total == null && r.today != null)]];
    const live = parts.filter(([, rows]) => rows.length);
    // a group split in two gets two names that say what each holds (QA: "Apparater" over "Apparater i alt" read as a repeat):
    // a part whose rows all start with the same word ("Varmepumpe stue/køkken/garage") is named by that word in plural
    // ("Varmepumper") and its rows by the rest ("Stue"); the other part keeps the group's name
    const kin = (rows) => { if (rows.length < 2) return null; const w = rows[0].name.split(' ')[0];
      return w.length >= 4 && rows.every((r) => r.name.split(' ').length > 1 && r.name.split(' ')[0].toLowerCase() === w.toLowerCase()) ? w : null; };
    const pl = (w) => (/e$/i.test(w) ? `${w}r` : /er$/i.test(w) ? w : `${w}e`);
    const named = live.length > 1 ? live.map(([, rows]) => kin(rows)) : [];
    for (const [ix, [long, rows0]] of live.entries()) {
      const rows1 = rows0.filter((r) => [r.today, r[long]].some((v) => v != null && Math.abs(Number(v)) >= 0.005));
      if (!rows1.length) continue;
      const keys = long === 'per' || long === 'today' ? [long] : rows1.every((r) => r.today != null) && rows1.some((r) => Number(r.today) >= 0.005) ? ['today', long] : [long];
      const one = keys.length === 1;
      const WORD = { per: 'pr. kørsel', today: 'i dag', month: 'måned', total: 'i alt' };
      const w = named[ix]; const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
      const head = w ? pl(cap(w)) : named.some(Boolean) || !(live.length > 1 && long === 'total') ? title : `${title} i alt`;
      const sum = rows1.length > 1 && long === 'month' && g !== hh0 ? `<b>${krf(rows1.reduce((a, r) => a + (r.month || 0), 0), 0)} kr</b> denne måned` : '';
      const unit0 = one && !sum ? { per: 'pr. kørsel', today: 'i dag', month: 'denne måned', total: '' }[long] : '';
      const unit = unit0 && !head.toLowerCase().includes(unit0) ? unit0 : '';
      const small = dots([esc(src), unit, sum]);
      const fig = (r, k) => `<span class="th-ef">${!one ? `<small>${WORD[k]}</small>` : ''}${r[k] == null ? '–' : krf(r[k], k === 'total' || (k === 'month' && r[k] > 100) ? 0 : 2)}<i> kr</i></span>`;
      const rows = rows1.map((r) => `<div class="cg-row th-erow"><span class="cg-k">${esc(w ? cap(r.name.split(' ').slice(1).join(' ')) : r.name)}</span><span class="cg-v th-efs">${keys.map((k) => fig(r, k)).join('')}</span></div>`);
      blocks.push({ w: rows.length + 1.4, html: `<section class="cg-sec th-eg"><div class="cg-sec-h"><h2>${esc(head)}</h2>${small ? `<small>${small}</small>` : ''}</div><div class="cg-plate rows">${rows.join('')}</div></section>` });
    }
  }
  const err = p.err ? `<p class="cg-quiet th-err">${MARK.warn}<span>Kunne ikke opdatere: ${esc(p.err)}. Viser data fra ${agoLong(p.at)}.</span></p>` : '';
  return `${cgRef.pageHead({ view: 'energy', title: 'Energi', meta, actions: '' })}${err}
    <div class="th-energy">
      ${stats.length ? `<div class="cg-tiles th-stats">${stats.join('')}</div>` : ''}
      ${ok ? chart(c) : c?.error ? `<p class="cg-quiet th-err">${MARK.warn}<span>Kurven kunne ikke hentes: ${esc(c.error)}</span></p>` : ''}
      ${cgRef.masonry(balance(blocks), 'th-egs')}
      <p class="th-foot">Fra Home Assistant, opdateret ${agoLong(p.at)}. Sensorerne vælges under <button class="linkish" type="button" data-settings="hjemmet/energi">Indstillinger › Energi og elpris ›</button></p>
    </div>`;
}

// ======================================================================================================================
let cgRef = null;
export function init(cg) {
  cgRef = cg;
  initStyring(cg, { hiddenAreas, roomTemps, topGroups });
  cg.tool('heat', heat);
  cg.tool('leave', leave);
  cg.tool('energy', energy);
  bindVentConfirm();
  // Forlad huset: a lamp of several bulbs switches all of them off (the engine's leave action takes one id at a time)
  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest?.('#toolView [data-th-loff]'); if (!b) return;
    b.disabled = true;
    try {
      await Promise.all(b.dataset.thLoff.split(',').map((id) => api('/api/x/leave/action', { method: 'POST', body: { action: 'light-off', id } })));
      toast(`Slukker ${b.dataset.name}`);
      setTimeout(() => pgLoad('leave', '/api/x/leave', 0, true), 2500);
    } catch (err) { toast(err.message); b.disabled = false; }
  });
}
