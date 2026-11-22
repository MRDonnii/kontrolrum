// Kontrolrum "ny" · styring.js – AREA: Styring (1.74.0, owner 2026-11-18: "det er for rodet og ikke til at overskue når der
// er så meget der ligger oven i hinanden" → docs/styring-analyse.md; "Lav alle tre løsninger og lad mig have mulighed for at
// skifte imellem dem"). Three views of the same model (js/styring-model.js), chosen per person (Visning: Rum · Scener · Central,
// saved on the server in the user's prefs, localStorage as the fallback; also under Indstillinger → Min konto):
//   A  Rum og grupper   the rooms as an accordion in one column, one row per thing, details and scenes in ONE sheet
//                       (beside the list on a desktop, a bottom sheet on touch)
//   B  Scener først     quick actions on top, one grid of equal tiles (one action each; ⋯ opens the one panel)
//   C  Kommandocentral  a list (Nu · Typer · Rum) and one focused panel; a drill-down on the phone
// Rules for all three (the analysis): nothing sticky but the app bar (and the dock), never a slider on a switch, one layer at a
// time (one sheet, modal with a focus trap and Esc, or the side panel on a desktop), each thing once (light groups are the
// room's "Alle lys"), the confirm steps as an in-page dialog (window.confirm does not work in every app shell).
// DRAWING: the page is a pure function of state, but it is only replaced as a whole when its STRUCTURE changes (the view, the
// open rooms, a filter, the sheet, the things in it). A change in Home Assistant (every few seconds) patches the parts whose
// markup changed – one row, a count – in place (model part/split markers), like the cameras since 1.71: no flicker, the
// scroll, the focus and a finger on a slider stay where they are.
import {
  S, PG, esc, api, toast, pgLoad, renderTool, canControl, hcState, hcEnt, heatSend, heatStateOf, heatTarget, toolShown, nf, agoLong, I, hashFor,
} from '/app.js';
import * as M from './styring-model.js';

let cg = null; let H = null;                       // the kit; helpers from tools-house.js (hiddenAreas, roomTemps, topGroups)
const LS = { view: 'kr-ny-sty-view', open: 'kr-ny-sty-open', use: 'kr-ny-sty-scenes' };
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } };
export const VIEWS = { A: 'Rum', B: 'Scener', C: 'Central' };
export const VIEW_LONG = { A: 'Rum og grupper', B: 'Scener først', C: 'Kommandocentral' };

const st = {
  sheet: null, opener: null, enter: false,        // the one sheet: 'e:<id>' | 'room:<room>' | 'apps:<room>' | 'kind:<k>' | 'groups' | 'klima' | 'leave'
  open: lsGet(LS.open, {}), auto: null,           // A: rooms opened/closed by the person · the rooms open by themselves (first data)
  filter: 'all', q: '', scq: '',                  // A: Alle · Kun tændte · Apparater · the search · the scene search in a sheet
  bFilter: 'all', bRoom: '', bApps: false,        // B: filter, one room, the appliances unfolded
  cSel: null, cDrill: false,                      // C: the chosen item, the phone shows the panel
  skel: null, parts: new Map(), gen: 0,           // what is on the screen (skeleton + parts) – see commit()
  holdEl: null, holdT: 0, focus: null, fail: {}, lastFocusSheet: null,
};

// ---------------------------------------------------------------------------------------------------------------- icons
const IC = {
  lys: '<svg viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3Z"/></svg>',
  apparat: '<svg viewBox="0 0 24 24"><path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0V8ZM12 16v5"/></svg>',
  klima: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="1.6"/><path d="M12 10.4C11 6.5 12 3.5 14.6 4c2.4.5 1.6 4.4-1.3 6.6M13.6 12c3.9-1 6.9 0 6.4 2.6-.5 2.4-4.4 1.6-6.6-1.3M12 13.6c1 3.9 0 6.9-2.6 6.4-2.4-.5-1.6-4.4 1.3-6.6M10.4 12c-3.9 1-6.9 0-6.4-2.6.5-2.4 4.4-1.6 6.6 1.3"/></svg>',
  laas: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  laasOpen: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7"/></svg>',
  gardin: '<svg viewBox="0 0 24 24"><path d="M4 4h16M5 4v10h14V4M5 8h14M5 11h14M12 14v4M10 20h4"/></svg>',
  robot: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3"/><path d="M8 6.5h8"/></svg>',
  scene: '<svg viewBox="0 0 24 24"><path d="M12 3.5 13.8 9l5.7.2-4.5 3.5 1.6 5.5L12 15l-4.6 3.2L9 12.7 4.5 9.2l5.7-.2Z"/></svg>',
  group: '<svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/></svg>',
  power: '<svg viewBox="0 0 24 24"><path d="M12 3v8M6.6 6.6a8 8 0 1 0 10.8 0"/></svg>',
  chev: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>',
  warn: '<svg viewBox="0 0 24 24"><path d="M12 4 21 19.5H3Z"/><path d="M12 10v4M12 17v.5"/></svg>',
  door: '<svg viewBox="0 0 24 24"><path d="M6 21V4h12v17M3 21h18M14.5 12.5v1"/></svg>',
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>',
  dots: '<svg viewBox="0 0 24 24"><circle cx="6" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="18" cy="12" r="1.5"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10-6.5-10-6.5Z"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M4 11 12 4l8 7M6 9.5V20h12V9.5"/></svg>',
  thermo: '<svg viewBox="0 0 24 24"><path d="M10 13.5V5a2 2 0 1 1 4 0v8.5a4 4 0 1 1-4 0Z"/><path d="M12 9v7"/></svg>',
  flame: '<svg viewBox="0 0 24 24"><path d="M12 21a6 6 0 0 0 6-6c0-4-3-6-4-9-2 2-2 4-2 5-1-1-2-2-2-4-2 2-4 5-4 8a6 6 0 0 0 6 6Z"/></svg>',
  vent: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 12c0-3 1-5 3-5M12 12c3 0 5 1 5 3M12 12c0 3-1 5-3 5M12 12c-3 0-5-1-5-3"/></svg>',
  ring: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7" stroke-dasharray="3 3"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  leave: '<svg viewBox="0 0 24 24"><path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/></svg>',
};
const SPIN = '<span class="st-spin" aria-hidden="true"></span>';
const dom = (e) => e.id.split('.')[0];
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const deg = (v) => (v == null || !Number.isFinite(Number(v)) ? '' : `${nf(Number(v), 1)}°`);
const dots = (parts) => parts.filter(Boolean).join(' · ');
const attr = (o) => Object.entries(o).filter(([, v]) => v != null && v !== false).map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${esc(String(v))}"`)).join('');
const desktop = () => matchMedia('(min-width:1280px)').matches;
const phone = () => matchMedia('(max-width:599px)').matches;
const reduced = () => matchMedia('(prefers-reduced-motion:reduce)').matches;

// ------------------------------------------------------------------------------------------------------- the person's view
export function viewOf() {
  const v = S.me?.prefs?.styringView || lsGet(LS.view, null);
  return VIEWS[v] ? v : 'A';
}
export async function setView(v) {
  if (!VIEWS[v] || v === viewOf()) return;
  lsSet(LS.view, v);
  if (S.me) S.me.prefs = { ...(S.me.prefs || {}), styringView: v };
  st.sheet = null; st.cDrill = false;
  if (S.view === 'styring') renderTool();
  try { const r = await api('/api/me/prefs', { method: 'PUT', body: { styringView: v } }); if (S.me && r?.prefs) S.me.prefs = r.prefs; } catch { /* kept in this browser */ }
}

// ------------------------------------------------------------------------------------------------------------ the model
const pend = (id) => { const p = hcState.pending[id]; return p && Date.now() < p.until ? p : null; };
const busyOf = (e) => pend(e.id)?.label || (M.moving(e) ? M.stateText(e) : '');
const failOf = (id) => { const f = st.fail[id]; return f && Date.now() < f.until ? f.msg : ''; };
function model() {
  const p = PG.styring;
  const placed = M.placeRooms(p.data.floors, H.hiddenAreas());
  return M.build({ placed, ent: hcEnt, top: H.topGroups(), lit: cg.lights?.() || null, temps: H.roomTemps() });
}
// what may be pressed: the right to control, and data that is not stale (a failed refresh = buttons off until it works again)
const ctlNow = () => canControl() && !PG.styring?.err;
const sceneUse = () => lsGet(LS.use, {});
const detailOf = (e) => (dom(e) === 'light' && (e.dim || e.ct || e.col)) || (dom(e) === 'cover' && (e.pos != null || (e.sf & 4))) || dom(e) === 'vacuum';
const iconOf = (e) => (e.group ? IC.group : dom(e) === 'lock' ? (M.unsafe(e) ? IC.laasOpen : IC.laas) : IC[e.kind || M.kindOf(e)] || IC.lys);

// ---------------------------------------------------------------------------------------------- shared pieces of markup
const disc = (e) => {
  const dd = M.dead(e); const busy = busyOf(e);
  const on = !dd && (M.isOn(e) || (dom(e) === 'lock' && e.s === 'locked'));
  return `<span class="cg-disc${on ? ' on' : ''}${M.unsafe(e) ? ' crit' : ''}" aria-hidden="true">${busy ? SPIN : dd ? IC.ring : iconOf(e)}</span>`;
};
// the switch: a 44 px button with the iOS switch drawn inside it (never laid over anything else)
const sw = (on, a, label, dis) => `<button type="button" class="st-sw${on ? ' on' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(label)}"${a}${dis ? ' disabled' : ''}></button>`;
// the control of one thing at the right of its row/panel: a switch, a lock button, a blind's ▲ ■ ▼, a robot's Start / Hjem
function control(e, ctl, ctx) {
  const d = dom(e); const id = esc(e.id); const dis = !ctl || M.dead(e);
  const f = (k) => ` data-st-f="${ctx}${id}:${k}"`;
  if (d === 'lock') {
    const op = e.s === 'locked' ? 'unlock' : 'lock';
    return `<button type="button" class="btn sm st-lockbtn${M.unsafe(e) ? ' st-crit' : ''}" data-st-act="lock" data-id="${id}" data-op="${op}"${f('lock')}${dis ? ' disabled' : ''}>${op === 'lock' ? 'Lås' : 'Lås op'}</button>`;
  }
  if (d === 'cover') {
    return `<span class="st-acts">${[['open', IC.up, 'Åbn'], ['stop', IC.stop, 'Stop'], ['close', IC.down, 'Luk']].map(([op, ic, l]) => `<button type="button" class="st-ic" data-st-act="cover" data-id="${id}" data-op="${op}"${f(op)} aria-label="${l} ${esc(e.name)}"${dis ? ' disabled' : ''}>${ic}</button>`).join('')}</span>`;
  }
  if (d === 'vacuum') {
    return `<span class="st-acts"><button type="button" class="btn sm" data-st-act="vac" data-id="${id}" data-op="start"${f('start')}${dis ? ' disabled' : ''}>${IC.play}<span>Start</span></button><button type="button" class="btn sm" data-st-act="vac" data-id="${id}" data-op="home"${f('home')}${dis ? ' disabled' : ''}>${IC.home}<span>Hjem</span></button></span>`;
  }
  return sw(M.isOn(e), ` data-st-act="tog" data-id="${id}"${f('tog')}`, `${e.name}${e.group ? ' (gruppe)' : ''}`, dis);
}
const pct = (e) => Math.max(1, Math.min(100, Number(e.b) || 100));
const dimInput = (e, ctl, ctx, cls = '') => `<input type="range" class="cg-range st-dim ${cls}" min="1" max="100" value="${M.isOn(e) ? pct(e) : 1}" style="--dim:${M.isOn(e) ? pct(e) : 1}" data-st-dim="${esc(e.id)}" data-st-f="${ctx}${esc(e.id)}:dim" aria-label="Lysstyrke ${esc(e.name)}"${!ctl || M.dead(e) ? ' disabled' : ''}>`;

// ONE row per thing (A's rooms, C's panel, every list in a sheet). slider: C – the brightness as its own field beside the
// switch (two separate controls, never one on top of the other). ctx keeps keys unique when a thing is on screen twice.
function row(e, ctl, { ctx = '', slider = false, sub = '', q = '' } = {}) {
  const key = `r:${ctx}${e.id}`; const dd = M.dead(e); const on = M.isOn(e); const busy = busyOf(e); const fail = failOf(e.id);
  const state = fail ? `Kunne ikke: ${fail}` : M.stateText(e, busy);
  const k = e.kind || M.kindOf(e);
  const more = detailOf(e);
  const small = `<small>${esc(state)}${sub ? ` · ${esc(sub)}` : ''}</small>`;
  const text = more
    ? `<button type="button" class="st-row-t" data-st-act="sheet" data-t="e:${esc(e.id)}" data-st-f="${ctx}${esc(e.id)}:more" aria-label="${esc(`${e.name}: ${state}. Flere valg`)}"><b>${esc(e.name)}</b>${small}<i class="st-chev" aria-hidden="true">${IC.chev}</i></button>`
    : `<span class="st-row-t"><b>${esc(e.name)}</b>${small}</span>`;
  const dim = slider && dom(e) === 'light' && e.dim
    ? `<span class="st-slide">${dimInput(e, ctl, ctx)}<b class="st-pct">${on ? `${pct(e)} %` : '–'}</b></span>` : '';
  const cls = ['st-row', M.KINDS[k]?.c || 'c-neutral', on ? 'is-on' : '', dd ? 'is-dead' : '', M.unsafe(e) ? 'is-warn' : '', busy ? 'is-busy' : '', fail ? 'is-fail' : '', e.group ? 'is-group' : '', dim ? 'has-slide' : ''].filter(Boolean).join(' ');
  const hide = q && !M.matches(q, e.name) ? ' hidden' : '';
  return M.part(key, `<div class="${cls}" data-st-p="${key}" data-q="${esc(e.name)}"${hide}>${disc(e)}${text}${dim}<span class="st-ctl">${control(e, ctl, ctx)}</span></div>`);
}

// a room's "Alle lys": its lamps on/off as ONE switch (the HA groups over them are this control, never extra rows)
function allLights(r, ctl, ctx = '') {
  const ids = M.lampIds(r); if (!ids.length && !r.groups.length) return '';
  const on = r.lit > 0 || (!r.lamps.length && r.groups.some(M.isOn));
  const busy = r.lamps.some((e) => pend(e.id));
  return `<span class="st-all${busy ? ' is-busy' : ''}"><span class="st-all-l" aria-hidden="true">Alle lys</span>${sw(on, ` data-st-act="all" data-room="${esc(r.id)}" data-st-f="${ctx}all:${esc(r.id)}"`, `Alle lys i ${r.name}`, !ctl)}</span>`;
}
const roomFacts = (r) => dots([
  r.lamps.length ? (r.lit ? `<b class="st-lit">${r.lit} af ${plural(r.lamps.length, 'lys', 'lys')} tændt</b>` : `${plural(r.lamps.length, 'lys', 'lys')} · slukket`) : '',
  r.apps.length ? plural(r.apps.length, 'apparat', 'apparater') : '',
  r.locksOpen ? `<b class="st-crit-t">${plural(r.locksOpen, 'lås', 'låse')} ulåst</b>` : r.things.some((e) => dom(e) === 'lock') ? 'dør låst' : '',
  r.temp != null ? deg(r.temp) : '',
]);
const sceneChip = (s, ctl, ctx = '', q = st.scq) => `<button type="button" class="chip st-sc" data-st-act="scene" data-id="${esc(s.id)}" data-name="${esc(s.name)}" data-q="${esc(s.name)}" data-st-f="${ctx}sc:${esc(s.id)}"${q && !M.matches(q, s.name) ? ' hidden' : ''}${ctl ? '' : ' disabled'}>${IC.scene}<span>${esc(s.name)}</span></button>`;
function scenesBlock(scenes, ctl, { title = 'Scener', ctx = '', search = 8 } = {}) {
  if (!scenes.length) return '';
  const { top, all } = M.sceneOrder(scenes, sceneUse());
  const find = all.length > search ? `<label class="st-find st-find-sm">${IC.search}<input type="search" class="cg-input" data-st-scq placeholder="Søg i ${all.length} scener …" value="${esc(st.scq)}" data-st-f="${ctx}scq" aria-label="Søg i scener" autocomplete="off"></label>` : '';
  const used = top.length && all.length > 8 ? `<p class="st-lbl">Mest brugt</p><div class="st-chips">${top.map((s) => sceneChip(s, ctl, `${ctx}u:`)).join('')}</div><p class="st-lbl">Alle</p>` : '';
  return `<section class="st-blk st-scenes"><h3 class="st-h3">${esc(title)} <small>${all.length}</small></h3>${find}${used}<div class="st-chips">${all.map((s) => sceneChip(s, ctl, ctx)).join('')}</div><p class="st-none" hidden>Ingen scener passer.</p></section>`;
}
const blk = (title, n, rows, extra = '') => (rows.length ? `<section class="st-blk"><h3 class="st-h3">${esc(title)}${n != null ? ` <small>${n}</small>` : ''}${extra}</h3><div class="st-list cg-plate rows">${rows.join('')}</div></section>` : '');
// a list of things across rooms, under each room's name (a kind, "Tændt nu", "Ikke tilgængelige")
function byRoom(m, pick, ctl, ctx, opts = {}) {
  return m.rooms.map((r) => { const l = r.things.filter(pick); return blk(r.name, null, l.map((e) => row(e, ctl, { ctx, ...opts }))); }).join('');
}

// ---- Klima og luft: the Varme rooms (target −/+ and off through the engine's data-ht-* hooks), the ventilation's level and
// its Pejs / Bål (they ask first: the in-page dialog), the fans and climate plugs of Styring
function climate(m, ctl, ctx) {
  const d = PG.heat?.data;
  if (!d && !PG.heat?.loading && toolShown('heat')) pgLoad('heat', '/api/x/heat', 120_000).then(() => renderTool());
  const out = [];
  if (d) {
    const rows = (d.cfg?.rooms || []).filter(heatStateOf).map((id) => {
      const e = heatStateOf(id); const off = e.s === 'off'; const heating = !off && e.action === 'heating'; const t = heatTarget(id);
      const name = e.area || e.name || id; const key = `k:${ctx}${id}`;
      const step = t == null ? '' : ctl
        ? `<span class="st-step"><button type="button" class="st-ic" data-ht-step="${esc(id)}" data-d="-1" data-st-f="${ctx}${esc(id)}:-" aria-label="${esc(name)}: lavere">−</button><b>${deg(t)}</b><button type="button" class="st-ic" data-ht-step="${esc(id)}" data-d="1" data-st-f="${ctx}${esc(id)}:+" aria-label="${esc(name)}: højere">+</button></span>`
        : `<span class="st-step"><b>${deg(t)}</b></span>`;
      const pw = ctl && (e.modes || []).includes('off') ? `<button type="button" class="st-ic" data-ht-opt="${esc(id)}" data-v="${off ? 'heat' : 'off'}" data-st-f="${ctx}${esc(id)}:pw" aria-label="${off ? 'Tænd' : 'Sluk'} varmen i ${esc(name)}">${IC.power}</button>` : '';
      const sub = dots([e.cur != null ? `${deg(e.cur)} nu` : '', off ? 'Slukket' : heating ? 'Varmer' : e.action === 'idle' ? 'Hviler' : '']);
      return M.part(key, `<div class="st-row c-heat${heating ? ' is-on' : ''}${off ? ' is-dead' : ''}" data-st-p="${key}"><span class="cg-disc${heating ? ' on' : ''}" aria-hidden="true">${heating ? IC.flame : IC.thermo}</span><span class="st-row-t"><b>${esc(name)}</b><small>${esc(sub)}</small></span><span class="st-ctl">${off ? '' : step}${pw}</span></div>`);
    });
    out.push(blk('Rum', rows.length || null, rows));
    const v = d.cfg?.vent || {};
    const sel = (label, id, ask, short = (o) => o) => {
      const e = heatStateOf(id); if (!e || !(e.options || []).length || e.s === 'unavailable') return '';
      const key = `v:${ctx}${id}`;
      const btns = e.options.map((o) => {
        const isOff = /^(off|fra|slukket|0)$/i.test(o); const on = o === e.s;
        const a = !ctl || on ? ' disabled' : ask && !isOff ? ` data-st-act="ht" data-id="${esc(id)}" data-v="${esc(o)}" data-ask="${esc(ask(o))}"` : ` data-ht-opt="${esc(id)}" data-v="${esc(o)}"`;
        return `<button type="button" class="${on ? 'on' : ''}" aria-pressed="${on}"${a} data-st-f="${ctx}${esc(id)}:${esc(o)}">${esc(short(o))}</button>`;
      }).join('');
      return M.part(key, `<div class="st-row st-vrow c-water" data-st-p="${key}"><span class="cg-disc" aria-hidden="true">${IC.vent}</span><span class="st-row-t"><b>${esc(label)}</b><small>${esc(e.s === 'OFF' ? 'Fra' : e.s)}</small></span><div class="cg-seg st-seg" role="group" aria-label="${esc(label)}">${btns}</div></div>`);
    };
    const vShort = (o) => String(o).replace(/^OFF$/, 'Fra').replace(/^Slukket$/i, 'Fra').replace(/\s*minutter?$/i, ' min').replace(/\s*timer?$/i, ' t');
    const vrows = [
      sel('Niveau', v.level, null, vShort),
      sel('Pejs', v.fireplace, (o) => `Pejs i ${o}? Udsugningen stopper, så der bliver overtryk i huset.`, vShort),
      sel('Bål i haven', v.bonfire, (o) => `Bål i haven i ${o}? Anlægget slukkes.`, vShort),
    ].filter(Boolean);
    out.push(blk('Ventilation', null, vrows));
  } else if (toolShown('heat')) out.push(`<p class="st-quiet">${PG.heat?.err ? `Varme kunne ikke hentes: ${esc(PG.heat.err)}` : 'Henter Varme …'}</p>`);
  out.push(byRoom(m, (e) => e.kind === 'klima', ctl, ctx));
  if (toolShown('heat')) out.push(`<p class="st-more-l"><a class="btn sm" href="${hashFor('heat')}">Åbn Varme${IC.chev}</a></p>`);
  return out.join('');
}
// ---- Forlad huset: what is not in order, with the same fixes as its page (data-pg-leave, the engine's own hook)
function leaveBlock(ctx) {
  if (!toolShown('leave')) return '<p class="st-quiet">Du har ikke adgang til Forlad huset.</p>';
  const p = PG.leave;
  if (!p?.loading && (!p?.data || Date.now() - p.at > 20_000)) pgLoad('leave', '/api/x/leave', 20_000).then(() => renderTool());
  if (!p?.data) return `<p class="st-quiet">${p?.err ? `Kunne ikke hente: ${esc(p.err)}` : 'Tjekker huset …'}</p>`;
  const d = p.data; const ctl = ctlNow();
  const item = (key, x, mark, right) => M.part(`l:${ctx}${key}`, `<div class="st-row ${mark}" data-st-p="l:${ctx}${key}"><span class="cg-disc${mark === 'c-alert' ? ' crit' : ''}" aria-hidden="true">${mark === 'c-alert' ? IC.laasOpen : mark === 'c-light' ? IC.lys : IC.door}</span><span class="st-row-t"><b>${esc(x.name)}</b>${x.area ? `<small>${esc(x.area)}</small>` : ''}</span><span class="st-ctl">${right}</span></div>`);
  const fix = (act, id, l) => (ctl ? `<button type="button" class="btn sm" data-pg-leave="${act}" data-id="${esc(id || '')}" data-st-f="${ctx}lv:${act}:${esc(id || '')}">${l}</button>` : '');
  const lights = d.lights?.length || 0;
  const out = [
    blk('Ulåste låse', d.locks.length, d.locks.map((x) => item(`k${x.id}`, x, 'c-alert', fix('lock', x.id, 'Lås')))),
    blk('Åbne døre og vinduer', d.open.length, d.open.map((x) => item(`o${x.id}`, x, 'c-water', '<small class="st-quiet">åben</small>'))),
    blk('Garageporte', d.covers.length, d.covers.map((x) => item(`c${x.id}`, x, 'c-server', fix('cover-close', x.id, 'Luk')))),
    blk('Tændte TV', d.tvs.length, d.tvs.map((x) => item(`t${x.id}`, x, 'c-media', fix('tv-off', x.id, 'Sluk')))),
    lights ? M.part(`l:${ctx}lights`, `<section class="st-blk" data-st-p="l:${ctx}lights"><div class="st-row c-light is-on"><span class="cg-disc on" aria-hidden="true">${IC.lys}</span><span class="st-row-t"><b>Tændte lys</b><small>${plural(lights, 'pære', 'pærer')} tændt</small></span><span class="st-ctl">${fix('lights-off', '', 'Sluk alle')}</span></div></section>`) : '',
  ].filter(Boolean);
  const alarm = d.alarm ? `<p class="st-quiet">Alarmen: ${esc({ armed_away: 'tilkoblet (ude)', armed_home: 'tilkoblet (hjemme)', armed_night: 'tilkoblet (nat)', disarmed: 'frakoblet', triggered: 'UDLØST' }[d.alarm] || d.alarm)}.</p>` : '';
  const clear = out.length ? '' : `<div class="st-clear"><span class="cg-disc c-safe on" aria-hidden="true">${IC.check}</span><span><b>Klar til at gå</b><small>Låst, lukket og slukket.</small></span></div>`;
  return `${clear}${out.join('')}${alarm}<p class="st-more-l"><a class="btn sm" href="${hashFor('leave')}">Åbn Forlad huset${IC.chev}</a></p>`;
}

// ---------------------------------------------------------------------------------------------- the house's quick tiles
// one row of "whole house" tiles (A on top; B's Hurtigt adds scenes): Lys · Udelys · Døre · Apparater · Klima · Forlad huset
function quickTiles(m, ctl, { scenes = false } = {}) {
  const t = [];
  const qt = (key, cls, icon, title, sub, right = '', a = '', on = false) => M.part(`q:${key}`, `<div class="st-qt ${cls}${on ? ' is-on cg-on' : ''}" data-st-p="q:${key}">${a ? `<button type="button" class="st-qt-hit"${a} aria-label="${esc(`${title}: ${sub.replace(/<[^>]+>/g, '')}`)}"></button>` : ''}<span class="cg-disc${on ? ' on' : ''}" aria-hidden="true">${icon}</span><span class="st-qt-t"><b>${esc(title)}</b><small>${sub}</small></span>${right}</div>`);
  t.push(qt('lys', 'c-light', IC.lys, scenes ? 'Sluk alt lys' : 'Lys', m.lightsOn ? `${m.lightsOn} tændt i ${plural(m.roomsLit, 'rum', 'rum')}` : 'Alt er slukket',
    !scenes && m.lightsOn && ctl ? '<button type="button" class="btn sm" data-st-act="alloff" data-room="" data-st-f="q:alloff">Sluk alt</button>' : '',
    scenes && m.lightsOn && ctl ? ' data-st-act="alloff" data-room="" data-st-f="q:alloff"' : '', m.lightsOn > 0));
  if (scenes) {
    const use = sceneUse(); const pref = /^(godnat|film|middag|hygge|aften|morgen)$/i;
    const pick = [...m.scenes].sort((a, b) => (use[b.id] || 0) - (use[a.id] || 0) || (pref.test(b.name) ? 1 : 0) - (pref.test(a.name) ? 1 : 0)).filter((s, i, l) => l.findIndex((x) => x.name.toLowerCase() === s.name.toLowerCase()) === i).slice(0, 3);
    for (const s of pick) t.push(qt(`s${s.id}`, 'c-heat', IC.scene, s.name, esc(s.room), '', ctl ? ` data-st-act="scene" data-id="${esc(s.id)}" data-name="${esc(s.name)}" data-st-f="q:s${esc(s.id)}"` : ''));
  }
  const ude = m.houseGroups.filter((e) => /ude/i.test(e.name));
  for (const e of ude) t.push(qt(`g${e.id}`, 'c-light', IC.sun, e.name.replace(/^alt\s+/i, '').replace(/^./, (c) => c.toUpperCase()), esc(M.stateText(e, busyOf(e))), `<span class="st-ctl">${control(e, ctl, 'q:')}</span>`, '', M.isOn(e)));
  const rest = m.houseGroups.filter((e) => !ude.includes(e));
  if (rest.length) { const n = rest.filter(M.isOn).length; t.push(qt('groups', 'c-light', IC.group, 'Lysgrupper', `${rest.length} i hele huset${n ? ` · ${n} tændt` : ''}`, `<i class="st-chev" aria-hidden="true">${IC.chev}</i>`, ' data-st-act="sheet" data-t="groups" data-st-f="q:groups"', n > 0)); }
  if (m.locks.length) t.push(qt('laas', m.locksOpen ? 'c-alert st-warn' : 'c-safe', m.locksOpen ? IC.laasOpen : IC.laas, 'Døre', m.locksOpen ? `<b class="st-crit-t">${plural(m.locksOpen, 'lås', 'låse')} ulåst</b>` : `Alle ${m.locks.length} er låst`, `<i class="st-chev" aria-hidden="true">${IC.chev}</i>`, ' data-st-act="sheet" data-t="kind:laas" data-st-f="q:laas"', true));
  if (m.kinds.apparat.length) { const on = m.kinds.apparat.filter(M.isOn).length; const dd = m.kinds.apparat.filter(M.dead).length; t.push(qt('apparat', 'c-people', IC.apparat, 'Apparater', dots([`${on} tændt`, dd ? `${dd} ikke tilgængelig${dd === 1 ? '' : 'e'}` : '']), `<i class="st-chev" aria-hidden="true">${IC.chev}</i>`, ' data-st-act="sheet" data-t="kind:apparat" data-st-f="q:apparat"')); }
  const C = cg.climate?.();
  if (toolShown('heat') || m.kinds.klima.length) t.push(qt('klima', 'c-heat', IC.thermo, 'Klima', C ? dots([C.avg != null ? `${nf(C.avg, 1)}° i snit` : '', C.heating ? `${C.heating} rum varmer` : 'ingen varmer']) : 'Varme og ventilation', `<i class="st-chev" aria-hidden="true">${IC.chev}</i>`, ' data-st-act="sheet" data-t="klima" data-st-f="q:klima"', !!C?.heating));
  if (toolShown('leave')) t.push(qt('leave', 'c-server', IC.leave, 'Forlad huset', 'Tjek før I går', `<i class="st-chev" aria-hidden="true">${IC.chev}</i>`, ' data-st-act="sheet" data-t="leave" data-st-f="q:leave"'));
  return t.join('');
}

// ------------------------------------------------------------------------------------------------------- the one sheet
const isModal = () => viewOf() !== 'A' || !desktop();
function sheetBody(m, ctl) {
  const [type, ...rest] = st.sheet.split(':'); const arg = rest.join(':');
  const ctx = 's:';
  if (type === 'e') {
    const hit = m.byId.get(arg); if (!hit) return null;
    const { e, room: r } = hit; const d = dom(e); const id = esc(e.id);
    const head = M.part(`sh:${e.id}`, `<div class="st-sh-id" data-st-p="sh:${e.id}">${disc(e)}<span><h2 id="st-sheet-h">${esc(e.name)}</h2><small>${esc(dots([r?.name, M.stateText(e, busyOf(e))]))}</small></span></div>`);
    const parts = [];
    parts.push(M.part(`sm:${e.id}`, `<div class="st-row st-main ${M.KINDS[e.kind]?.c || ''}${M.isOn(e) ? ' is-on' : ''}" data-st-p="sm:${e.id}"><span class="st-row-t"><b>${d === 'lock' ? 'Lås' : d === 'cover' ? 'Gardin' : d === 'vacuum' ? 'Robot' : 'Tænd / sluk'}</b><small>${esc(M.stateText(e, busyOf(e)))}</small></span><span class="st-ctl">${control(e, ctl, ctx)}</span></div>`));
    if (d === 'light' && e.dim) {
      parts.push(M.part(`sb:${e.id}`, `<div class="st-field" data-st-p="sb:${e.id}"><div class="st-field-h"><b>Lysstyrke</b><b class="st-pct">${M.isOn(e) ? `${pct(e)} %` : 'Slukket'}</b></div>${dimInput(e, ctl, ctx, 'st-big')}<div class="st-presets">${[25, 50, 75, 100].map((v) => `<button type="button" class="chip${M.isOn(e) && pct(e) === v ? ' on' : ''}" data-st-act="bri" data-id="${id}" data-v="${v}" data-st-f="${ctx}${id}:b${v}"${ctl && !M.dead(e) ? '' : ' disabled'}>${v} %</button>`).join('')}</div></div>`));
    }
    if (d === 'light' && e.ct) {
      const [lo, hi] = e.ct; const k = Math.min(hi, Math.max(lo, Number(e.k) || Math.round((lo + hi) / 2)));
      const pre = [['Varm', 2700], ['Neutral', 4000], ['Kold', 6000]].map(([l, v]) => [l, Math.min(hi, Math.max(lo, v))]);
      parts.push(M.part(`sk:${e.id}`, `<div class="st-field" data-st-p="sk:${e.id}"><div class="st-field-h"><b>Farvetemperatur</b><b class="st-pct">${e.k ? `${nf(k, 0)} K` : '–'}</b></div><input type="range" class="cg-range st-ct" min="${lo}" max="${hi}" step="50" value="${k}" data-st-ctk="${id}" data-st-f="${ctx}${id}:ct" aria-label="Farvetemperatur ${esc(e.name)}" style="--dim:${Math.round(((k - lo) / (hi - lo)) * 99) + 1}"${ctl && !M.dead(e) ? '' : ' disabled'}><div class="st-presets">${pre.map(([l, v]) => `<button type="button" class="chip" data-st-act="ctk" data-id="${id}" data-v="${v}" data-st-f="${ctx}${id}:k${v}"${ctl && !M.dead(e) ? '' : ' disabled'}>${l}</button>`).join('')}</div></div>`));
    }
    if (d === 'light' && e.col) {
      const HS = [[30, 80, 'Varm orange'], [0, 85, 'Rød'], [330, 70, 'Pink'], [280, 70, 'Lilla'], [230, 80, 'Blå'], [190, 70, 'Turkis'], [120, 70, 'Grøn'], [55, 85, 'Gul']];
      parts.push(`<div class="st-field"><div class="st-field-h"><b>Farve</b></div><div class="st-swatches">${HS.map(([h, s, l]) => `<button type="button" class="st-swatch" style="--h:${h};--s:${s}%" data-st-act="hs" data-id="${id}" data-h="${h}" data-s="${s}" data-st-f="${ctx}${id}:hs${h}" aria-label="${l}"${ctl && !M.dead(e) ? '' : ' disabled'}></button>`).join('')}</div></div>`);
    }
    if (d === 'cover' && (e.pos != null || (e.sf & 4))) {
      parts.push(M.part(`sp:${e.id}`, `<div class="st-field" data-st-p="sp:${e.id}"><div class="st-field-h"><b>Position</b><b class="st-pct">${e.pos != null ? `${e.pos} % åben` : '–'}</b></div><input type="range" class="cg-range" min="0" max="100" step="5" value="${e.pos ?? 0}" style="--dim:${Math.max(1, e.pos ?? 1)}" data-st-pos="${id}" data-st-f="${ctx}${id}:pos" aria-label="Position ${esc(e.name)}"${ctl && !M.dead(e) ? '' : ' disabled'}></div>`));
    }
    if (r && !r.virt && r.scenes.length) parts.push(scenesBlock(r.scenes, ctl, { title: `Scener i ${r.name}`, ctx }));
    if (r && !r.virt) parts.push(M.part(`so:${r.id}`, `<p class="st-more-l" data-st-p="so:${r.id}"${r.lit && ctl ? '' : ' hidden'}><button type="button" class="btn sm" data-st-act="alloff" data-room="${esc(r.id)}" data-st-f="${ctx}off:${esc(r.id)}">${IC.power}<span>Sluk hele ${esc(r.name.toLowerCase())}</span></button></p>`));
    return { head, body: parts.join('') };
  }
  if (type === 'room') {
    const r = m.rooms.find((x) => x.id === arg); if (!r) return null;
    const head = M.part(`sh:r${r.id}`, `<div class="st-sh-id" data-st-p="sh:r${r.id}"><span class="cg-disc c-light${r.lit ? ' on' : ''}" aria-hidden="true">${IC.lys}</span><span><h2 id="st-sheet-h">${esc(r.name)}</h2><small>${roomFacts(r)}</small></span></div>`);
    const body = [];
    if (M.lampIds(r).length || r.groups.length) {
      const dimmable = r.lamps.filter((e) => e.dim && !M.dead(e));
      const lit = r.lamps.filter((e) => e.dim && M.isOn(e)); const avg = lit.length ? Math.round(lit.reduce((a, e) => a + pct(e), 0) / lit.length) : 0;
      body.push(M.part(`sa:${r.id}`, `<section class="st-blk" data-st-p="sa:${r.id}"><h3 class="st-h3">Alle lys i ${esc(r.name)}</h3><div class="st-list cg-plate rows"><div class="st-row c-light${r.lit ? ' is-on' : ''}"><span class="cg-disc${r.lit ? ' on' : ''}" aria-hidden="true">${IC.lys}</span><span class="st-row-t"><b>Hele rummet</b><small>${r.lit ? `${r.lit} af ${r.lamps.length} tændt` : 'Slukket'}</small></span><span class="st-ctl">${allLights(r, ctl, ctx)}</span></div>${dimmable.length ? `<div class="st-field st-field-in"><div class="st-field-h"><b>Lysstyrke for hele rummet</b><b class="st-pct">${avg ? `${avg} %` : 'Slukket'}</b></div><input type="range" class="cg-range st-big" min="1" max="100" value="${avg || 1}" style="--dim:${avg || 1}" data-st-dimroom="${esc(r.id)}" data-st-f="${ctx}dimroom:${esc(r.id)}" aria-label="Lysstyrke for hele ${esc(r.name)}"${ctl ? '' : ' disabled'}></div>` : ''}</div></section>`));
    }
    if (r.groups.length) body.push(blk('Lysgrupper i rummet', r.groups.length, r.groups.map((e) => row(e, ctl, { ctx }))));
    body.push(scenesBlock(r.scenes, ctl, { title: 'Scener', ctx }));
    return { head, body: body.join('') };
  }
  if (type === 'apps') {
    const r = m.rooms.find((x) => x.id === arg); if (!r) return null;
    return { head: `<div class="st-sh-id"><span class="cg-disc c-people" aria-hidden="true">${IC.apparat}</span><span><h2 id="st-sheet-h">Apparater og stik</h2><small>${esc(r.name)}</small></span></div>`, body: blk(r.name, r.apps.length, r.apps.map((e) => row(e, ctl, { ctx }))) };
  }
  if (type === 'kind') {
    const K = M.KINDS[arg]; if (!K) return null;
    const n = m.kinds[arg].length;
    return { head: `<div class="st-sh-id"><span class="cg-disc ${K.c}" aria-hidden="true">${IC[arg]}</span><span><h2 id="st-sheet-h">${esc(K.label)}</h2><small>${plural(n, 'ting', 'ting')}</small></span></div>`, body: byRoom(m, (e) => e.kind === arg, ctl, ctx) || '<p class="st-quiet">Ingen.</p>' };
  }
  if (type === 'groups') {
    const l = m.houseGroups.filter((e) => !/ude/i.test(e.name));
    return { head: `<div class="st-sh-id"><span class="cg-disc c-light" aria-hidden="true">${IC.group}</span><span><h2 id="st-sheet-h">Lysgrupper</h2><small>Grupper i Home Assistant, der ikke hører til ét rum</small></span></div>`, body: blk('Hele huset', l.length, l.map((e) => row(e, ctl, { ctx }))) };
  }
  if (type === 'klima') return { head: `<div class="st-sh-id"><span class="cg-disc c-heat" aria-hidden="true">${IC.thermo}</span><span><h2 id="st-sheet-h">Klima og luft</h2><small>Varme, ventilation og blæsere</small></span></div>`, body: climate(m, ctl, ctx) };
  if (type === 'leave') return { head: `<div class="st-sh-id"><span class="cg-disc c-server" aria-hidden="true">${IC.leave}</span><span><h2 id="st-sheet-h">Forlad huset</h2><small>Det, der ikke er i orden</small></span></div>`, body: leaveBlock(ctx) };
  return null;
}
function sheet(m, ctl) {
  if (!st.sheet) return '';
  const s = sheetBody(m, ctl);
  if (!s) { st.sheet = null; return ''; }
  const modal = isModal();
  return `${modal ? '<div class="st-scrim" data-st-act="close" aria-hidden="true"></div>' : ''}<aside class="st-sheet${st.enter && !reduced() ? ' st-enter' : ''}" role="dialog" aria-modal="${modal}" aria-labelledby="st-sheet-h" tabindex="-1">
    <div class="st-sh-top"><span class="st-grab" aria-hidden="true"></span>${s.head}<button type="button" class="icon-btn st-close" data-st-act="close" data-st-f="sheet:close" aria-label="Luk">${IC.close}</button></div>
    <div class="st-sh-body">${s.body}</div></aside>`;
}

// ------------------------------------------------------------------------------------------------------- A · Rum og grupper
function viewA(m, ctl) {
  if (!st.auto) st.auto = Object.fromEntries(m.rooms.map((r) => [r.id, r.lit > 0 || r.locksOpen > 0]));   // the first look: lit rooms open
  const isOpen = (r) => (st.open[r.id] ?? st.auto[r.id] ?? false);
  const f = st.filter;
  const rooms = m.rooms.map((r) => {
    let things = r.things;
    if (f === 'on') things = things.filter((e) => M.isOn(e) || M.unsafe(e));
    if (f === 'apps') things = r.apps;
    if (f !== 'all' && !things.length) return '';
    const lamps = f === 'all' ? things.filter((e) => e.kind !== 'apparat') : things;
    const apps = f === 'all' ? r.apps : [];
    const open = f !== 'all' || isOpen(r);
    // the search (filterRooms does the same in place while typing): a room whose name matches shows all of it, otherwise only
    // the rows and scenes that match; a room with no match at all is hidden
    const roomHit = !!st.q && M.matches(st.q, r.name); const rq = st.q && !roomHit ? st.q : '';
    const qScenes = st.q ? r.scenes.filter((s) => M.matches(st.q, s.name)) : [];
    const q = st.q && !roomHit && !qScenes.length && !r.things.some((e) => M.matches(st.q, e.name)) ? ' hidden' : '';
    const head = M.part(`h:${r.id}`, `<div class="st-rh${r.lit ? ' has-on' : ''}${r.locksOpen ? ' has-warn' : ''}" data-st-p="h:${r.id}"><button type="button" class="st-rh-t" data-st-act="room" data-room="${esc(r.id)}" aria-expanded="${open}" aria-controls="st-rows-${esc(r.id)}" data-st-f="room:${esc(r.id)}"${f !== 'all' ? ' disabled' : ''}><i class="st-fold" aria-hidden="true">${IC.chev}</i><span><b>${esc(r.name)}</b><small>${roomFacts(r)}</small></span></button><span class="st-rh-acts">${r.scenesN && !r.virt ? `<button type="button" class="btn sm st-scbtn" data-st-act="sheet" data-t="room:${esc(r.id)}" data-st-f="scenes:${esc(r.id)}" aria-label="Scener og alle lys i ${esc(r.name)}">${IC.scene}<span>Scener</span><small>${r.scenesN}</small></button>` : !r.virt && r.groups.length ? `<button type="button" class="btn sm st-scbtn" data-st-act="sheet" data-t="room:${esc(r.id)}" data-st-f="scenes:${esc(r.id)}">${IC.group}<span>Grupper</span></button>` : ''}${r.virt ? '' : allLights(r, ctl)}</span></div>`);
    const appQ = r.apps.map((e) => e.name).join(' ');
    const appRow = apps.length ? M.part(`a:${r.id}`, `<div class="st-row st-appsrow c-people${r.appsOn ? ' is-on' : ''}" data-st-p="a:${r.id}" data-q="${esc(appQ)}"${rq && !M.matches(rq, appQ) ? ' hidden' : ''}><span class="cg-disc${r.appsOn ? ' on' : ''}" aria-hidden="true">${IC.apparat}</span><button type="button" class="st-row-t" data-st-act="sheet" data-t="apps:${esc(r.id)}" data-st-f="apps:${esc(r.id)}"><b>Apparater og stik</b><small>${esc(dots([plural(r.apps.length, 'stk', 'stk'), `${r.appsOn} tændt`, r.apps.filter(M.dead).length ? `${r.apps.filter(M.dead).length} ikke tilgængelig` : '']))}</small><i class="st-chev" aria-hidden="true">${IC.chev}</i></button></div>`) : '';
    const sc = r.scenes.length ? `<div class="st-chips st-qsc"${qScenes.length ? '' : ' hidden'}>${r.scenes.map((s) => sceneChip(s, ctl, 'q:', st.q)).join('')}</div>` : '';
    return `<section class="st-room cg-plate${open ? ' is-open' : ''}" id="st-room-${esc(r.id)}"${q}>${head}<div class="st-rows" id="st-rows-${esc(r.id)}"${open ? '' : ' hidden'}>${sc}${lamps.map((e) => row(e, ctl, { q: rq })).join('')}${appRow}</div></section>`;
  }).join('');
  const empty = rooms ? '' : `<div class="st-empty cg-plate"><span class="cg-disc c-light" aria-hidden="true">${IC.lys}</span><b>${f === 'on' ? 'Intet er tændt lige nu' : 'Ingen apparater'}</b><button type="button" class="btn sm" data-st-act="filter" data-v="all" data-st-f="filter:all">Vis alt</button></div>`;
  const nOn = m.all.filter((e) => M.isOn(e) || M.unsafe(e)).length;
  const tools = `<div class="st-tools"><label class="st-find">${IC.search}<input type="search" class="cg-input" data-st-q placeholder="Find en lampe, et rum eller en scene …" value="${esc(st.q)}" data-st-f="q" aria-label="Søg i Styring" autocomplete="off"></label>
    ${M.part('af', `<div class="cg-seg st-seg" role="group" aria-label="Filter" data-st-p="af">${[['all', 'Alle'], ['on', `Kun tændte · ${nOn}`], ['apps', `Apparater · ${m.kinds.apparat.length}`]].map(([k, l]) => `<button type="button" class="${f === k ? 'on' : ''}" aria-pressed="${f === k}" data-st-act="filter" data-v="${k}" data-st-f="filter:${k}">${esc(l)}</button>`).join('')}</div>`)}
    ${f === 'all' ? `<button type="button" class="btn sm st-foldall" data-st-act="fold" data-st-f="fold">${IC.list}<span>${m.rooms.some(isOpen) ? 'Fold alle sammen' : 'Fold alle ud'}</span></button>` : ''}</div>`;
  return `<div class="st-a"><div class="st-main"><div class="st-quick st-house">${quickTiles(m, ctl)}</div>${tools}<div class="st-rooms${st.q ? ' is-q' : ''}">${rooms}${empty}<p class="st-none st-qnone" hidden>Intet passer til søgningen.</p></div></div><div class="st-slot">${sheet(m, ctl)}</div></div>`;
}

// ------------------------------------------------------------------------------------------------------- B · Scener først
function tileB(e, ctl, sub = '') {
  const key = `t:${e.id}`; const d = dom(e); const dd = M.dead(e); const on = M.isOn(e); const busy = busyOf(e); const fail = failOf(e.id);
  const state = fail ? `Kunne ikke: ${fail}` : M.stateText(e, busy);
  const k = e.kind || M.kindOf(e); const id = esc(e.id);
  // ONE action per tile: a switch toggles, a lock locks/unlocks (it asks), a blind or a robot opens its panel
  const act = d === 'lock' ? ` data-st-act="lock" data-op="${e.s === 'locked' ? 'unlock' : 'lock'}"` : d === 'cover' || d === 'vacuum' ? ` data-st-act="sheet" data-t="e:${id}"` : ' data-st-act="tog"';
  const verb = d === 'lock' ? (e.s === 'locked' ? 'Lås op' : 'Lås') : d === 'cover' || d === 'vacuum' ? 'Åbn' : on ? 'Sluk' : 'Tænd';
  const more = d !== 'cover' && d !== 'vacuum' && detailOf(e) ? `<button type="button" class="st-more" data-st-act="sheet" data-t="e:${id}" data-st-f="t:${id}:more" aria-label="Flere valg for ${esc(e.name)}">${IC.dots}</button>` : '';
  const bar = d === 'light' && e.dim && on ? `<span class="st-tbar" style="--dim:${pct(e)}" aria-hidden="true"></span>` : '';
  const cls = ['st-tile', M.KINDS[k]?.c || 'c-neutral', on ? 'is-on' : '', on || M.unsafe(e) ? 'cg-on' : '', dd ? 'is-dead' : '', M.unsafe(e) ? 'is-warn' : '', busy ? 'is-busy' : '', fail ? 'is-fail' : ''].filter(Boolean).join(' ');
  return M.part(key, `<div class="${cls}" data-st-p="${key}"><button type="button" class="st-tile-hit"${act} data-id="${id}" data-st-f="t:${id}" aria-label="${esc(`${e.name}: ${state}. ${verb}`)}"${!ctl || dd ? ' disabled' : ''}></button>${disc(e)}<span class="st-tile-t"><b>${esc(e.name)}</b><small>${esc(state)}${sub ? ` · ${esc(sub)}` : ''}</small></span>${d === 'lock' ? `<i class="st-lockmark" aria-hidden="true">${IC.laas}</i>` : ''}${more}${bar}</div>`);
}
function viewB(m, ctl) {
  const f = st.bFilter; const pick = (e) => (f === 'all' ? e.kind !== 'apparat' : f === 'on' ? M.isOn(e) || M.unsafe(e) : e.kind === f);
  const rooms = m.rooms.filter((r) => !st.bRoom || r.id === st.bRoom);
  const blocks = rooms.map((r) => {
    const l = r.things.filter(pick); if (!l.length) return '';
    const n = Math.min(l.length, 6);
    const head = M.part(`bh:${r.id}`, `<div class="st-broom-h" data-st-p="bh:${r.id}"><h3>${esc(r.name)}</h3><small>${dots([r.lit ? `<b class="st-lit">${r.lit} tændt</b>` : '', r.temp != null ? deg(r.temp) : ''])}</small>${!r.virt && (r.scenesN || r.groups.length) ? `<button type="button" class="st-ic st-scic" data-st-act="sheet" data-t="room:${esc(r.id)}" data-st-f="bsc:${esc(r.id)}" aria-label="Scener og alle lys i ${esc(r.name)}">${IC.scene}${r.scenesN ? `<small>${r.scenesN}</small>` : ''}</button>` : ''}</div>`);
    return `<section class="st-broom n${n}">${head}${l.map((e) => tileB(e, ctl)).join('')}</section>`;
  }).join('');
  const apps = f === 'all' ? rooms.flatMap((r) => r.apps.map((e) => [e, r])) : [];
  const appsOn = apps.filter(([e]) => M.isOn(e)).length;
  const appSec = apps.length ? `<section class="st-bapps">${M.part('bapps', `<button type="button" class="st-foldbtn cg-plate" data-st-p="bapps" data-st-act="bapps" aria-expanded="${st.bApps}" data-st-f="bapps"><span class="cg-disc c-people${appsOn ? ' on' : ''}" aria-hidden="true">${IC.apparat}</span><span class="st-row-t"><b>Apparater og stik</b><small>${esc(dots([plural(apps.length, 'stk', 'stk'), `${appsOn} tændt`]))}</small></span><i class="st-fold" aria-hidden="true">${IC.chev}</i></button>`)}${st.bApps ? `<div class="st-bwrap"><div class="st-bgrid st-bgrid-apps">${apps.map(([e, r]) => tileB(e, ctl, r.name)).join('')}</div></div>` : ''}</section>` : '';
  const nOn = m.all.filter((e) => M.isOn(e) || M.unsafe(e)).length;
  const F = [['all', 'Alt'], ['on', `Tændt · ${nOn}`], ['lys', 'Lys'], ['klima', 'Klima'], ['laas', 'Låse'], ['apparat', 'Apparater']].filter(([k]) => ['all', 'on'].includes(k) || m.kinds[k]?.length);
  const tools = `<div class="st-tools"><label class="st-selwrap"><span class="st-vh">Rum</span><select class="cg-input st-select" data-st-broom data-st-f="broom" aria-label="Vælg rum"><option value="">Alle rum</option>${m.rooms.map((r) => `<option value="${esc(r.id)}"${st.bRoom === r.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>
    ${M.part('bf', `<div class="cg-seg st-seg" role="group" aria-label="Filter" data-st-p="bf">${F.map(([k, l]) => `<button type="button" class="${f === k ? 'on' : ''}" aria-pressed="${f === k}" data-st-act="bfilter" data-v="${k}" data-st-f="bf:${k}">${esc(l)}</button>`).join('')}</div>`)}</div>`;
  const empty = blocks || appSec ? '' : `<div class="st-empty cg-plate"><span class="cg-disc c-light" aria-hidden="true">${IC.lys}</span><b>${f === 'on' ? 'Intet er tændt lige nu' : 'Intet at vise her'}</b><button type="button" class="btn sm" data-st-act="bfilter" data-v="all" data-st-f="bf:empty">Vis alt</button></div>`;
  return `<div class="st-b"><section class="st-sec"><h2 class="st-h2">Hurtigt</h2><div class="st-quick st-bquick">${quickTiles(m, ctl, { scenes: true })}</div></section>${tools}<div class="st-bwrap"><div class="st-bgrid">${blocks}</div></div>${appSec}${empty}<div class="st-slot">${sheet(m, ctl)}</div></div>`;
}

// ------------------------------------------------------------------------------------------------------- C · Kommandocentral
function cItems(m) {
  const now = [
    ['on', 'Tændt nu', IC.power, 'c-light', m.on.length],
    ['dead', 'Ikke tilgængelige', IC.warn, 'c-alert', m.dead.length],
    ['scenes', 'Scener', IC.scene, 'c-heat', m.scenes.length],
  ];
  if (toolShown('leave')) now.push(['leave', 'Forlad huset', IC.leave, 'c-server', null]);
  const types = Object.entries(M.KINDS).filter(([k]) => m.kinds[k].length || (k === 'klima' && toolShown('heat')))
    .map(([k, K]) => [`k:${k}`, K.label, IC[k], K.c, k === 'laas' ? m.kinds[k].filter(M.unsafe).length || m.kinds[k].length : m.kinds[k].filter(M.isOn).length, k === 'laas' && m.locksOpen ? 'crit' : '']);
  const rooms = m.rooms.map((r) => [`r:${r.id}`, r.name, IC.home, 'c-neutral', r.lit || null, r.locksOpen ? 'crit' : '']);
  return { now, types, rooms };
}
function cPanel(m, ctl, sel) {
  const [type, ...rest] = sel.split(':'); const arg = rest.join(':'); const ctx = 'c:';
  const head = (title, sub, acts = '') => M.part(`ch:${sel}`, `<div class="st-chead cg-plate" data-st-p="ch:${sel}"><span><h2 tabindex="-1" id="st-cpanel-h">${esc(title)}</h2><small>${sub}</small></span><span class="st-chead-acts">${acts}</span></div>`);
  const kindsOf = (things) => Object.entries(M.KINDS).map(([k, K]) => { const l = things.filter((e) => e.kind === k); return blk(K.label, l.length, l.map((e) => row(e, ctl, { ctx, slider: true }))); }).join('');
  if (type === 'r') {
    const r = m.rooms.find((x) => x.id === arg); if (!r) return null;
    const acts = `${r.virt ? '' : allLights(r, ctl, ctx)}${!r.virt && r.lit && ctl ? `<button type="button" class="btn sm" data-st-act="alloff" data-room="${esc(r.id)}" data-st-f="${ctx}off:${esc(r.id)}">${IC.power}<span>Sluk rummet</span></button>` : ''}`;
    return `${head(r.name, roomFacts(r), acts)}${scenesBlock(r.scenes, ctl, { ctx, search: 12 })}${r.groups.length ? blk('Lysgrupper', r.groups.length, r.groups.map((e) => row(e, ctl, { ctx }))) : ''}${kindsOf(r.things)}${r.groups.length ? `<p class="st-quiet">Grupperne fra Home Assistant (${esc(r.groups.map((e) => e.name).join(', '))}) er rummets "Alle lys" – de tælles ikke som ekstra lamper.</p>` : ''}`;
  }
  if (type === 'k') {
    const K = M.KINDS[arg]; if (!K) return null;
    const l = m.kinds[arg];
    const sub = arg === 'laas' ? (m.locksOpen ? `<b class="st-crit-t">${plural(m.locksOpen, 'lås', 'låse')} ulåst</b>` : `Alle ${l.length} er låst`) : `${l.filter(M.isOn).length} af ${l.length} tændt`;
    return `${head(K.label, sub)}${arg === 'klima' ? climate(m, ctl, ctx) : byRoom(m, (e) => e.kind === arg, ctl, ctx, { slider: true })}`;
  }
  if (type === 'on') {
    const acts = m.lightsOn && ctl ? `<button type="button" class="btn sm" data-st-act="alloff" data-room="" data-st-f="${ctx}alloff">${IC.power}<span>Sluk alt lys</span></button>` : '';
    const body = byRoom(m, (e) => M.isOn(e) || M.unsafe(e), ctl, ctx, { slider: true });
    return `${head('Tændt nu', m.on.length ? `${plural(m.on.length, 'ting', 'ting')} tændt · ${plural(m.lightsOn, 'lys', 'lys')} i ${plural(m.roomsLit, 'rum', 'rum')}` : 'Alt er slukket', acts)}${body || '<div class="st-empty cg-plate"><span class="cg-disc c-safe on" aria-hidden="true">' + IC.check + '</span><b>Intet er tændt lige nu</b></div>'}`;
  }
  if (type === 'dead') return `${head('Ikke tilgængelige', m.dead.length ? `${plural(m.dead.length, 'ting', 'ting')} svarer ikke i Home Assistant` : 'Alt svarer')}${byRoom(m, M.dead, ctl, ctx) || '<p class="st-quiet">Alt svarer.</p>'}`;
  if (type === 'scenes') return `${head('Scener', `${m.scenes.length} i ${plural(m.rooms.filter((r) => r.scenes.length).length, 'rum', 'rum')}`)}${m.rooms.filter((r) => r.scenes.length).map((r) => scenesBlock(r.scenes, ctl, { title: r.name, ctx: `${ctx}${r.id}:`, search: 12 })).join('')}`;
  if (type === 'leave') return `${head('Forlad huset', 'Det, der ikke er i orden')}${leaveBlock(ctx)}`;
  return null;
}
function viewC(m, ctl) {
  const items = cItems(m); const flat = [...items.now, ...items.types, ...items.rooms].map((x) => x[0]);
  if (!st.cSel || !flat.includes(st.cSel)) st.cSel = m.on.length ? 'on' : flat.find((k) => k.startsWith('r:')) || 'scenes';
  const item = ([k, label, icon, c, n, warn]) => M.part(`ci:${k}`, `<button type="button" class="st-ci ${c}${k === st.cSel ? ' on' : ''}" data-st-p="ci:${k}" data-st-act="csel" data-v="${esc(k)}" data-st-f="ci:${esc(k)}"${k === st.cSel ? ' aria-current="true"' : ''}><span class="cg-disc${k.startsWith('r:') ? '' : ' on'}" aria-hidden="true">${icon}</span><span class="st-ci-l">${esc(label)}</span>${n ? `<span class="cg-badge${warn ? ' crit' : ''}">${n}</span>` : ''}<i class="st-chev" aria-hidden="true">${IC.chev}</i></button>`);
  const grp = (t, l) => (l.length ? `<h3 class="st-lbl">${t}</h3><div class="st-cgrp">${l.map(item).join('')}</div>` : '');
  const panel = cPanel(m, ctl, st.cSel) || '';
  return `<div class="st-c${st.cDrill ? ' is-drill' : ''}"><nav class="st-cnav cg-plate" aria-label="Vælg i Styring">${grp('Nu', items.now)}${grp('Typer', items.types)}${grp('Rum', items.rooms)}</nav>
    <section class="st-cpanel" aria-labelledby="st-cpanel-h"><button type="button" class="st-cback" data-st-act="cback" data-st-f="cback">${IC.back}<span>Styring</span></button>${panel}</section><div class="st-slot">${sheet(m, ctl)}</div></div>`;
}

// ------------------------------------------------------------------------------------------------------- the page
function head(m) {
  const v = viewOf();
  const meta = m ? M.part('head', `<p class="cg-lede st-lede" data-st-p="head">${m.lightsOn ? `<b>${plural(m.lightsOn, 'lys', 'lys')} tændt</b> i ${plural(m.roomsLit, 'rum', 'rum')}` : 'Alt lys er slukket'}${m.locks.length ? ` · ${m.locksOpen ? `<span class="st-crit-t">${m.locksOpen === 1 ? 'én lås er ulåst' : `${m.locksOpen} låse er ulåste`}</span>` : 'alle døre låst'}` : ''}</p>`) : '<p class="cg-lede st-lede">Henter huset …</p>';
  // the choice of view lives in Indstillinger › Udseende › Tema og visning (1.103.0); the page only says which it is
  const seg = `<button type="button" class="linkish st-viewlink" data-settings="udseende/tema/styring" data-st-f="view" title="Vælg visning i Indstillinger">Visning: ${esc(VIEW_LONG[v] || VIEWS[v] || '')} ›</button>`;
  return `<div class="cg-head" data-head="styring"><div class="cg-eyebrow"></div><h1>Styring</h1></div><div class="st-bar">${meta}<div class="st-bar-acts">${seg}<button type="button" class="icon-btn" data-pg-reload="styring" aria-label="Opdater" title="Opdater">${I.refresh}</button></div></div>`;
}
function banner() {
  const p = PG.styring;
  return M.part('err', p?.err ? `<div class="st-banner" role="alert" data-st-p="err">${IC.warn}<span><b>Kunne ikke opdatere</b> ${esc(p.err)}.${p.at ? ` Viser data fra ${esc(agoLong(p.at))} – knapperne er slået fra, til det virker igen.` : ''}</span><button type="button" class="btn sm" data-st-act="retry" data-st-f="retry">Prøv igen</button></div>` : '<div data-st-p="err" hidden></div>');
}
// the first load: the page's shape (head, a row of tiles, the rooms) in quiet placeholders – no jump when the data comes
const skeletonPage = () => `<div class="st-root st-v${viewOf()} is-loading" aria-busy="true">${head(null)}<div class="st-skel" aria-hidden="true"><div class="st-skel-row">${'<i></i>'.repeat(4)}</div>${'<b></b>'.repeat(5)}</div><p class="st-vh" role="status">Henter Styring …</p></div>`;

export function render() {
  const p = PG.styring;
  if (!p?.data) {
    if (!p?.loading) pgLoad('styring', '/api/x/home', 0);
    if (p?.err) return `<div class="st-root st-v${viewOf()}">${head(null)}${banner()}<div class="st-empty cg-plate"><span class="cg-disc c-alert on" aria-hidden="true">${IC.warn}</span><b>Styring kunne ikke hentes</b><small>${esc(p.err)}</small><button type="button" class="btn sm" data-st-act="retry" data-st-f="retry">Prøv igen</button></div></div>`;
    return skeletonPage();
  }
  if (!PG.heat?.data && !PG.heat?.loading && toolShown('heat')) pgLoad('heat', '/api/x/heat', 120_000);    // room temperatures
  const m = model(); const ctl = ctlNow(); const v = viewOf();
  const body = !m.rooms.length
    ? `<div class="st-empty cg-plate"><span class="cg-disc c-light" aria-hidden="true">${IC.lys}</span><b>Ingen rum med lys eller kontakter</b><small>Giv lamper og stik et område i Home Assistant, så kommer de her.</small><button type="button" class="btn sm" data-pg-reload="styring">Hent igen</button></div>`
    : v === 'B' ? viewB(m, ctl) : v === 'C' ? viewC(m, ctl) : viewA(m, ctl);
  return `<div class="st-root st-v${v}${st.sheet ? ' has-sheet' : ''}${st.sheet && isModal() ? ' is-modal' : ''}">${head(m)}${banner()}${body}</div>`;
}

// ---- commit: the whole page when its structure changed, otherwise only the parts whose markup changed (in place)
function commit(box, html) {
  const { skel, map } = M.split(html);
  const root = box.querySelector(':scope > .st-root');
  if (!root || skel !== st.skel || !box.isConnected) {
    st.skel = skel; st.parts = map; st.gen++;
    captureFocus();
    box._h = null;                                       // the engine's own cache (setHtml) must not skip this string
    return html;
  }
  for (const [k, h] of map) {
    if (st.parts.get(k) === h) continue;
    const el = root.querySelector(`[data-st-p="${CSS.escape(k)}"]`);
    if (!el) { st.skel = null; return commit(box, html); }
    if (st.holdEl && el.contains(st.holdEl)) continue;  // a finger on its slider: this part waits (retried after release)
    const a = document.activeElement; const fk = a && el.contains(a) ? a.dataset.stF : null;
    const t = document.createElement('template'); t.innerHTML = h;
    el.replaceWith(t.content);
    st.parts.set(k, h);
    if (fk) focusKey(fk);
  }
  box._h = null;
  return null;
}
function captureFocus() {
  const a = document.activeElement; const k = a?.closest?.('#toolView [data-st-f]')?.dataset.stF;
  st.focus = k ? { k, s: a.selectionStart ?? null, e: a.selectionEnd ?? null } : st.focus;
}
function focusKey(k, sel) {
  const el = document.querySelector(`#toolView [data-st-f="${CSS.escape(k)}"]`); if (!el) return false;
  if (document.activeElement !== el) el.focus({ preventScroll: true });
  if (sel && sel.s != null && typeof el.setSelectionRange === 'function') { try { el.setSelectionRange(sel.s, sel.e); } catch { /* not a text field */ } }
  return true;
}
// after the engine put a whole page in: the focus back, into a sheet that just opened, the scroll lock for a modal sheet
function afterFull() {
  const modal = !!st.sheet && isModal();
  document.documentElement.classList.toggle('st-lock', modal);
  if (st.enter) {
    st.enter = false;
    const sh = document.querySelector('#toolView .st-sheet');
    if (sh) (sh.querySelector('h2') ? sh : sh).focus({ preventScroll: true });
    if (sh && !modal) sh.scrollIntoView({ block: 'nearest' });
    st.focus = null; return;
  }
  if (st.focus) { const f = st.focus; st.focus = null; focusKey(f.k, f); }
}
// a page drawn from st without touching the DOM: the cache follows a change the handlers already made by hand
function sync() { const box = document.getElementById('toolView'); if (!box || S.view !== 'styring' || !PG.styring?.data) return; const { skel, map } = M.split(render()); st.skel = skel; st.parts = map; }

// ------------------------------------------------------------------------------------------------------- actions
let askDlg = null;
// the in-page confirmation (a <dialog>: modal, focus inside, Esc = no). Works where window.confirm does not (app shells).
export function ask(text, ok = 'OK', danger = false) {
  if (typeof HTMLDialogElement !== 'function' || !HTMLDialogElement.prototype.showModal) return Promise.resolve(window.confirm(text));
  if (!askDlg) {
    askDlg = document.createElement('dialog'); askDlg.className = 'st-ask'; askDlg.setAttribute('aria-labelledby', 'stAskT');
    askDlg.innerHTML = '<form method="dialog"><p id="stAskT" class="st-ask-t"></p><div class="st-ask-b"><button type="submit" value="no" class="btn">Annuller</button><button type="submit" value="yes" class="btn primary"></button></div></form>';
    document.body.append(askDlg);
  }
  askDlg.querySelector('.st-ask-t').textContent = text;
  const yes = askDlg.querySelector('[value=yes]'); yes.textContent = ok; yes.classList.toggle('st-danger', danger);
  askDlg.returnValue = '';
  return new Promise((resolve) => {
    askDlg.addEventListener('close', () => resolve(askDlg.returnValue === 'yes'), { once: true });
    askDlg.showModal();
    askDlg.querySelector('[value=no]').focus();
  });
}
const rawOf = (id) => PG.styring?.data?.floors.flatMap((g) => g.areas).flatMap((a) => a.entities).find((e) => e.id === id);
// send a command: the rows show the target state with "Tænder…" at once; it is kept until Home Assistant reports it (or 8 s)
async function send(targets, op, value, patch, label, want) {
  const ids = [].concat(targets); const until = Date.now() + 8000;
  if (patch) for (const id of ids) hcState.pending[id] = { patch, until, label, want: want ?? patch.s };
  renderTool();
  try { await api('/api/x/home/set', { method: 'POST', body: { id: ids.join(','), op, value } }); }
  catch (err) {
    for (const id of ids) { delete hcState.pending[id]; st.fail[id] = { msg: err.message, until: Date.now() + 6000 }; }
    toast(err.message); renderTool(); setTimeout(renderTool, 6100); return false;
  }
  const settle = () => pgLoad('styring', '/api/x/home', 0, true).then(() => {
    for (const id of ids) { const p = hcState.pending[id]; const r = rawOf(id); if (p && (!p.want || !r || [].concat(p.want).includes(r.s) || Date.now() > p.until)) delete hcState.pending[id]; }
    renderTool();
  });
  setTimeout(settle, 1200); setTimeout(settle, 3500);
  return true;
}
const find = (id) => { const p = PG.styring; if (!p?.data) return null; return model().byId.get(id) || null; };
async function act(b) {
  const a = b.dataset.stAct; const id = b.dataset.id;
  const remember = () => { st.opener = b.dataset.stF || null; };
  switch (a) {
    case 'view': return setView(b.dataset.v);
    case 'retry': return pgLoad('styring', '/api/x/home?fresh', 0, true);
    case 'room': { const m = model(); const r = m.rooms.find((x) => x.id === b.dataset.room); if (!r) return; const was = st.open[r.id] ?? st.auto?.[r.id] ?? false; st.open[r.id] = !was; lsSet(LS.open, st.open); return renderTool(); }
    case 'fold': { const m = model(); const any = m.rooms.some((r) => st.open[r.id] ?? st.auto?.[r.id] ?? false); for (const r of m.rooms) st.open[r.id] = !any; lsSet(LS.open, st.open); return renderTool(); }
    case 'filter': st.filter = b.dataset.v; return renderTool();
    case 'bfilter': st.bFilter = b.dataset.v; return renderTool();
    case 'bapps': st.bApps = !st.bApps; return renderTool();
    case 'csel': st.cSel = b.dataset.v; st.cDrill = true; st.scq = ''; renderTool(); if (phone()) { window.scrollTo(0, 0); focusKey('cback'); } return;
    case 'cback': { const k = st.cSel; st.cDrill = false; renderTool(); focusKey(`ci:${k}`); return; }
    case 'sheet': remember(); st.sheet = b.dataset.t; st.enter = true; st.scq = ''; return renderTool();
    case 'close': return closeSheet();
    case 'scene': {
      const use = sceneUse(); use[id] = (use[id] || 0) + 1; lsSet(LS.use, use);
      b.disabled = true; b.classList.add('is-busy'); setTimeout(() => { b.disabled = false; b.classList.remove('is-busy'); }, 1500);
      if (await send(id, 'activate')) toast(`${b.dataset.name} er sat i gang`);
      return;
    }
    case 'alloff': {
      const area = b.dataset.room || '';
      if (!area && !(await ask('Sluk alt lys i huset?', 'Sluk alt', true))) return;
      b.disabled = true;
      const m = model(); const lamps = (area ? m.rooms.filter((r) => r.id === area) : m.rooms).flatMap((r) => r.lamps).filter(M.isOn);
      for (const e of lamps) hcState.pending[e.id] = { patch: { s: 'off' }, until: Date.now() + 8000, label: 'Slukker…', want: 'off' };
      renderTool();
      try { const r = await api('/api/x/home/set', { method: 'POST', body: { alloff: true, area: area || undefined } }); toast(`${r.n} lys slukket`); } catch (err) { for (const e of lamps) delete hcState.pending[e.id]; toast(err.message); }
      setTimeout(() => pgLoad('styring', '/api/x/home', 0, true).then(() => { for (const e of lamps) delete hcState.pending[e.id]; renderTool(); }), 1200);
      return;
    }
    case 'all': {
      const m = model(); const r = m.rooms.find((x) => x.id === b.dataset.room); if (!r) return;
      const ids = M.lampIds(r).length ? M.lampIds(r) : r.groups.map((e) => e.id);
      const on = r.lit > 0 || (!r.lamps.length && r.groups.some(M.isOn));
      return send(ids, on ? 'off' : 'on', undefined, { s: on ? 'off' : 'on' }, on ? 'Slukker…' : 'Tænder…');
    }
    case 'tog': {
      const hit = find(id); if (!hit) return; const e = hit.e; const on = M.isOn(e);
      if (on && e.confirm && !(await ask(`Sluk ${e.name}?`, 'Sluk', true))) return;
      return send(id, 'toggle', undefined, { s: on ? 'off' : 'on' }, on ? 'Slukker…' : 'Tænder…');
    }
    case 'lock': {
      const hit = find(id); if (!hit) return; const op = b.dataset.op;
      if (!(await ask(op === 'unlock' ? `Lås ${hit.e.name} op?` : `Lås ${hit.e.name}?`, op === 'unlock' ? 'Lås op' : 'Lås', op === 'unlock'))) return;
      return send(id, op, undefined, { s: op === 'unlock' ? 'unlocking' : 'locking' }, op === 'unlock' ? 'Låser op…' : 'Låser…', op === 'unlock' ? ['unlocked', 'open'] : 'locked');
    }
    case 'cover': { const op = b.dataset.op;
      const g = op === 'open' ? find(id)?.e : null; if (g?.confirm && !(await ask(`Åbn ${g.name}?`, 'Åbn'))) return;   // a gate (server isGate) – 1.77
      return send(id, op, undefined, op === 'stop' ? null : { s: op === 'open' ? 'opening' : 'closing' }, op === 'open' ? 'Åbner…' : 'Lukker…', op === 'open' ? ['open', 'opening'] : ['closed', 'closing']); }
    case 'vac': { const op = b.dataset.op; return send(id, op, undefined, { s: op === 'start' ? 'cleaning' : 'returning' }, op === 'start' ? 'Starter…' : 'Kører hjem…', op === 'start' ? 'cleaning' : ['returning', 'docked']); }
    case 'bri': { const v = Number(b.dataset.v); return send(id, 'brightness', v, { s: 'on', b: v }, 'Indstiller…', 'on'); }
    case 'ctk': { const v = Number(b.dataset.v); return send(id, 'color_temp', v, { s: 'on', k: v }, 'Indstiller…', 'on'); }
    case 'hs': { const hs = [Number(b.dataset.h), Number(b.dataset.s)]; return send(id, 'color', hs, { s: 'on', hs }, 'Indstiller…', 'on'); }
    case 'ht': {   // a ventilation choice that asks first (Pejs, Bål)
      if (!(await ask(b.dataset.ask, 'Ja, start'))) return;
      b.disabled = true;
      try { await heatSend(id, id.startsWith('climate.') ? 'mode' : 'option', b.dataset.v); toast('Sendt'); } catch (err) { toast(err.message); b.disabled = false; }
      return;
    }
    default:
  }
}
function closeSheet() {
  if (!st.sheet) return;
  const back = st.opener; st.sheet = null; st.opener = null; st.scq = '';
  document.documentElement.classList.remove('st-lock');
  renderTool();
  if (back) focusKey(back);
}

// the search fields filter in place (no redraw while typing: the keyboard on a phone stays up)
function filterRooms(root) {
  const q = st.q; let any = false;
  for (const sec of root.querySelectorAll('.st-room')) {
    const name = sec.querySelector('.st-rh b')?.textContent || '';
    const roomHit = !!q && M.matches(q, name);
    let hit = 0;
    for (const r of sec.querySelectorAll('.st-rows > .st-row[data-q]')) { const ok = !q || roomHit || M.matches(q, r.dataset.q); r.hidden = !ok; if (ok && q) hit++; }
    let sc = 0; const chips = sec.querySelector('.st-qsc');
    for (const c of chips ? chips.querySelectorAll('.st-sc') : []) { const ok = !!q && M.matches(q, c.dataset.q); c.hidden = !ok; if (ok) sc++; }
    if (chips) chips.hidden = !sc;
    const show = !q || roomHit || hit > 0 || sc > 0;
    sec.hidden = !show; if (show) any = true;
  }
  root.querySelector('.st-rooms')?.classList.toggle('is-q', !!q);
  const none = root.querySelector('.st-qnone'); if (none) none.hidden = !q || any;
}
function filterScenes(input) {
  const box = input.closest('.st-scenes'); if (!box) return;
  let any = false;
  for (const c of box.querySelectorAll('.st-sc')) { const ok = M.matches(st.scq, c.dataset.q); c.hidden = !ok; if (ok) any = true; }
  for (const l of box.querySelectorAll('.st-lbl')) l.hidden = !!st.scq;
  const top = box.querySelector('.st-lbl + .st-chips'); if (top) top.hidden = !!st.scq;
  const none = box.querySelector('.st-none'); if (none) none.hidden = any;
}

function bind() {
  document.addEventListener('click', (ev) => {
    if (S.view !== 'styring') return;
    const b = ev.target.closest?.('#toolView [data-st-act]'); if (!b || b.disabled) return;
    if (b.tagName === 'SELECT' || b.tagName === 'INPUT') return;
    ev.preventDefault();
    act(b);
  });
  document.addEventListener('input', (ev) => {
    const t = ev.target; if (S.view !== 'styring' || !t?.closest?.('#toolView')) return;
    if (t.matches('[data-st-q]')) { st.q = t.value; filterRooms(t.closest('.st-root')); sync(); return; }
    if (t.matches('[data-st-scq]')) { st.scq = t.value; filterScenes(t); sync(); return; }
    if (t.matches('[data-st-dim],[data-st-dimroom]')) { const f = t.closest('[data-st-p], .st-field')?.querySelector('.st-pct'); if (f) f.textContent = `${t.value} %`; }
    if (t.matches('[data-st-ctk]')) { const lo = Number(t.min); const hi = Number(t.max); t.style.setProperty('--dim', String(Math.round(((t.value - lo) / (hi - lo)) * 99) + 1)); const f = t.closest('.st-field')?.querySelector('.st-pct'); if (f) f.textContent = `${t.value} K`; }
    if (t.matches('[data-st-pos]')) { const f = t.closest('.st-field')?.querySelector('.st-pct'); if (f) f.textContent = `${t.value} % åben`; }
  });
  document.addEventListener('change', (ev) => {
    const t = ev.target; if (S.view !== 'styring' || !t?.closest?.('#toolView')) return;
    const v = Number(t.value);
    if (t.matches('[data-st-dim]')) send(t.dataset.stDim, 'brightness', v, { s: 'on', b: v }, 'Indstiller…', 'on');
    else if (t.matches('[data-st-dimroom]')) { const r = model().rooms.find((x) => x.id === t.dataset.stDimroom); if (r) send(r.lamps.filter((e) => e.dim && !M.dead(e)).map((e) => e.id), 'brightness', v, { s: 'on', b: v }, 'Indstiller…', 'on'); }
    else if (t.matches('[data-st-ctk]')) send(t.dataset.stCtk, 'color_temp', v, { s: 'on', k: v }, 'Indstiller…', 'on');
    else if (t.matches('[data-st-pos]')) send(t.dataset.stPos, 'position', v, { pos: v }, 'Flytter…', null);
    else if (t.matches('[data-st-broom]')) { st.bRoom = t.value; renderTool(); }
  });
  // finger guard: while a slider is held, its part is not replaced (the rest of the page still follows Home Assistant)
  document.addEventListener('pointerdown', (ev) => { const r = ev.target.closest?.('#toolView input[type=range]'); if (r) { clearTimeout(st.holdT); st.holdEl = r; } }, true);
  const release = () => { if (!st.holdEl) return; clearTimeout(st.holdT); st.holdT = setTimeout(() => { st.holdEl = null; if (S.view === 'styring') renderTool(); }, 350); };
  for (const t of ['pointerup', 'pointercancel', 'change']) document.addEventListener(t, release, true);
  // a modal sheet keeps the focus inside it (Tab and Shift+Tab go round)
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Tab' || S.view !== 'styring' || !st.sheet || !isModal() || askDlg?.open) return;
    const sh = document.querySelector('#toolView .st-sheet'); if (!sh) return;
    const f = [...sh.querySelectorAll('button:not([disabled]),input:not([disabled]),select,a[href],[tabindex]:not([tabindex="-1"])')].filter((x) => !x.hidden && x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0]; const last = f[f.length - 1];
    if (!sh.contains(document.activeElement)) { ev.preventDefault(); first.focus(); }
    else if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
    else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
  }, true);
  // the desktop and touch regimes differ (side sheet vs modal; drill-down): one redraw when the window crosses a line
  let wasD = desktop(); let wasP = phone();
  addEventListener('resize', () => { const d = desktop(); const p = phone(); if (d !== wasD || p !== wasP) { wasD = d; wasP = p; if (S.view === 'styring') renderTool(); } });
}

// Indstillinger › Udseende › Tema og visning: the choice of view (X.modal runs after the engine drew the section; overlays.js tidies it)
function settingsField() {
  if (flags.rooms) return;                         // Styring follows Home Assistant's rooms: there are no views to choose between
  const mb = document.getElementById('modalBody'); if (!mb || mb.querySelector('.st-pref') || !toolShown('styring')) return;
  const host = mb.querySelector('.m-body'); if (!host) return;
  const v = viewOf();
  const box = document.createElement('div'); box.className = 'field st-pref';
  box.dataset.setF = 'styring';
  box.innerHTML = `<label id="st-pref-l">Styring – visning</label><div class="cg-seg" role="group" aria-labelledby="st-pref-l">${Object.entries(VIEW_LONG).map(([k, l]) => `<button type="button" class="${k === v ? 'on' : ''}" aria-pressed="${k === v}" data-st-pref="${k}">${esc(l)}</button>`).join('')}</div><span class="hint">Rum og grupper er standard. Valget gemmes på din bruger og følger dig på alle enheder.</span>`;
  host.append(box);
  box.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-st-pref]'); if (!b) return;
    for (const x of box.querySelectorAll('[data-st-pref]')) { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); }
    await setView(b.dataset.stPref); toast(`Styring: ${VIEW_LONG[b.dataset.stPref]}`);
  });
}

// rum.js (Styring from Home Assistant's own rooms) takes the page; this view stands in when that dashboard can't be read
export const flags = { rooms: false };
export const oldStyring = (classic, box) => (S.view === 'styring' ? commit(box, render()) : classic());

export function initStyring(kit, helpers) {
  cg = kit; H = helpers;
  cg.tool('styring', (classic, box) => {
    if (S.view !== 'styring') return classic();
    return commit(box, render());
  });
  cg.toolDone((view, box) => {
    if (view !== 'styring') { document.documentElement.classList.remove('st-lock'); return; }
    if (box.querySelector(':scope > .st-root') && st.gen !== st.doneGen) { st.doneGen = st.gen; afterFull(); }
  });
  cg.onKey((e) => {
    if (e.key !== 'Escape' || S.view !== 'styring' || askDlg?.open) return false;
    if (st.sheet) { e.preventDefault(); closeSheet(); return true; }
    if (st.cDrill && viewOf() === 'C' && phone()) { e.preventDefault(); act({ dataset: { stAct: 'cback' } }); return true; }
    return false;
  });
  // the engine calls X.modal after each Indstillinger tab; overlays.js owns it – chain, never replace
  // (palette.js sets the overlays' X.modal after this module's init – so chain once every module is in)
  setTimeout(() => { const prev = cg.X.modal; cg.X.modal = (tab) => { if (typeof prev === 'function') prev(tab); if (tab === 'udseende/tema') settingsField(); }; }, 0);
  bind();
}
// for kr-shot / the browser checks: kr.styring.state()
export const debug = { st, viewOf, render };
