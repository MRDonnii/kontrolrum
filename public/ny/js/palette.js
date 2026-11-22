// Kontrolrum "ny" (Concierge) · palette.js – AREA: the palette = search AND the whole map. Owner: the palette engineer.
// Container #cgPal in /ny/index.html (input #palInput, list #palBody, [data-navclose]); the glass frame, scrim and placement
// are the shell's (shell.css), everything inside it is css/palette.css. The shell opens/closes it (nav.js: button[data-nav=
// "palette"], Ctrl/⌘+K and "/" from cg.js, Escape + scrim from the engine).
//
// Idle: Problemer and Opdateringer as counted targets, a quick-action row, then the map in three columns (Huset, Tjenester,
// Drift) with live sub-lines from nav.model(). Typed: results over actions, pages + categories, rooms and services, ranked,
// one list. ↑↓ (and ←→ on the idle map) move, Enter opens, Ctrl/⌘+Enter opens in a new tab where that applies, Esc closes.
//
// Rules this module keeps:
//  · it never writes S.query – own input, own result list, own matcher (the engine's matches() reads S.query);
//  · it does nothing while the page is locked or before data is loaded (nav.openMenu refuses; draw() guards too);
//  · live data never rewrites it under a finger: same structure → texts/attributes are patched in place; changed structure →
//    left alone while the user is active, redrawn (selection kept by key) when they have been idle.
import { S, PG, $, $$, esc, statusOf, canEmbed, appHash, openHref, groupOf, hashFor, setView, hcClick, hcEnt, refreshView,
  pgLoad, TOOL_PATH, toolShown, isFamily, canControl, canMusic, hcSend, ent, num, nf, st, I, TI, MI, MONO } from '/app.js';

const IC = {
  power: '<svg viewBox="0 0 24 24"><path d="M12 3.5v8M7 6.6a7.2 7.2 0 1 0 10 0"/></svg>',
  moon: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z"/></svg>',
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/></svg>',
  out: '<svg viewBox="0 0 24 24"><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 8l-4 4 4 4M6 12h10"/></svg>',
  user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c.9-3.6 3.8-5.6 7.5-5.6s6.6 2 7.5 5.6"/></svg>',
  room: '<svg viewBox="0 0 24 24"><path d="M4 20V9l8-5 8 5v11M4 20h16M9 20v-6h6v6"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.2 4.2L19 7"/></svg>',
  warn: '<svg viewBox="0 0 24 24"><path d="M12 4 3 19.5h18L12 4Z"/><path d="M12 10v4.5M12 17.4v.1"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/></svg>',
  swap: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M9.5 5v14"/></svg>',
};
const DEFAULT_HINT = () => {
  const rooms = roomList().length;
  return `Skriv for at søge i ${S.services.length} tjenester${rooms ? `, ${rooms} rum` : ''} og alle sider og handlinger`;
};

// ---------- text matching ----------
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const words = (s) => norm(s).split(/[\s\-·/.,]+/).filter(Boolean);
function score(e, toks) {
  const L = norm(e.label); const lw = words(e.label);
  const hay = norm([e.label, e.kw, ...(e.fields || [])].join('\n'));
  let s = 0;
  for (const t of toks) {
    if (lw.includes(t)) s += 110;
    else if (L.startsWith(t)) s += 100;
    else if (lw.some((w) => w.startsWith(t))) s += 85;
    else if (L.includes(t)) s += 60;
    else if (hay.includes(t)) s += 30;
    else return 0;
  }
  return s + (e.boost || 0);
}

// ---------- what the house knows (read from what the engine already holds) ----------
const KW = {
  w_styring: 'lys lampe lamper kontakter låse rum stikkontakt', w_musik: 'afspil sonos spotify højttaler musik medie',
  heat: 'temperatur termostat radiator gulvvarme varmepumpe klima', energy: 'strøm forbrug elpris el kwh', leave: 'afgang tjek alarm lås gå hjemmefra',
  cameras: 'kamera overvågning person bil dyr', watch: 'film serier tv plex', ask: 'spørgsmål ai chat',
  events: 'log hændelse advarsel', containers: 'docker container', backup: 'sikkerhedskopi kopia', health: 'sundhed tjek status',
  familyha: 'familien home assistant huse', settings: 'opsætning brugere advarsler konto', problems: 'fejl nede advarsel alarm', updates: 'opdatering opdater version',
};
// ONE definition of the light count: nav.lights() (QA1 #1) – the palette only adds the per-lamp list from the same Styring data.
let NAV = null;
const roomList = () => NAV?.lights?.()?.rooms || [];
const lightsOn = () => NAV?.lights?.()?.on ?? null;
function lampList() {
  const d = PG.styring?.data; if (!d?.floors) return [];
  const names = new Set(roomList().map((r) => r.id));
  return d.floors.flatMap((g) => g.areas.filter((a) => names.has(a.id)).flatMap((a) => a.entities.map(hcEnt).filter((e) => e.id.startsWith('light.')).map((e) => ({ id: e.id, name: e.name || e.id, area: a.name, on: e.s === 'on', dead: e.s === 'unavailable' || e.s === 'unknown' }))));
}
const pl = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// A sub-line short enough for the right-hand column; the full text goes to the footer hint of the highlighted row.
function shortSub(sub) {
  if (!sub) return '';
  if (sub.length <= 20) return sub;
  const first = sub.split(' · ')[0];
  return first !== sub && first.length <= 20 ? first : '';
}

// Colour by kind (SPEC D14) – the same kinds as the shell's menus, so a destination has one colour everywhere.
const KIND = { home: 'c-water', styring: 'c-light', musik: 'c-music', heat: 'c-heat', energy: 'c-energy', leave: 'c-safe', cameras: 'c-people', watch: 'c-media',
  ask: 'c-server', events: 'c-heat', containers: 'c-server', backup: 'c-water', health: 'c-music', familyha: 'c-people', settings: 'c-neutral', problems: 'c-alert', updates: 'c-safe' };
const GROUP_KINDS = ['c-server', 'c-media', 'c-people', 'c-water', 'c-heat', 'c-music', 'c-energy', 'c-safe'];

// The whole index. cols = the idle map; everything is also searchable.
function build(nav) {
  const m = nav.model(); const fam = isFamily();
  const E = []; const extra = []; const cols = { huset: [], tjenester: [], drift: [] };
  const page = (col, o) => { const e = { kind: 'page', c: KIND[o.view] || KIND[String(o.key).replace(/^w:/, '')] || 'c-neutral', ...o }; E.push(e); if (col) cols[col].push(e); return e; };
  const on = lightsOn(); const playing = (S.ha.ma || []).filter((id) => st(id) === 'playing').length;
  for (const w of m.words.filter((x) => !x.menu)) {
    const sub = w.id === 'styring' ? (on == null ? '' : on ? `${on} lys tændt` : 'alt lys slukket') : w.id === 'musik' ? (playing ? `${playing} spiller` : '') : '';
    page('huset', { key: `w:${w.id}`, label: w.label, icon: w.icon, attrs: w.music ? 'data-music=""' : `data-view="${w.view}"`, view: w.view, current: w.current, sub, kw: KW[`w_${w.id}`] });
  }
  const pick = (mm, key) => mm?.items.find((it) => it.key === key);
  for (const it of m.huset?.items || []) page('huset', { key: `p:${it.key}`, label: it.label, icon: it.icon, attrs: it.attrs, view: it.key, current: it.current, sub: it.sub, tone: it.tone, kw: KW[it.key] });
  for (const l of m.huset?.links || []) {
    if (/data-view="styring"|data-price/.test(l.attrs)) continue;        // Styring is a bar word, Elpris is the quick action
    const kind = /cams/.test(l.attrs) ? 'action' : 'page';
    const e = { kind, key: `l:${l.attrs}`, label: l.label, icon: l.icon, attrs: l.attrs, c: /cams/.test(l.attrs) ? 'c-people' : 'c-heat', kw: /cams/.test(l.attrs) ? 'kamera kameraer live' : 'kalender dagen aftaler' };
    E.push(e); extra.push(e);
  }
  for (const [gi, it] of (m.tjenester?.items || []).entries()) page('tjenester', { c: GROUP_KINDS[gi % GROUP_KINDS.length], key: `g:${it.key}`, label: it.label, icon: it.icon, attrs: it.attrs, view: it.key, current: it.current, sub: it.sub, tone: it.tone, kind: 'category', kw: 'kategori tjenester' });
  for (const l of m.tjenester?.links || []) if (/add-service/.test(l.attrs)) { const e = { kind: 'action', key: 'l:add', label: l.label, icon: l.icon, attrs: l.attrs, c: 'c-neutral', kw: 'ny tilføj opret' }; E.push(e); extra.push(e); }
  for (const it of m.drift?.items || []) {
    if (it.key === 'problems' || it.key === 'updates') continue;                  // the counted targets at the top
    page('drift', { key: `p:${it.key || 'settings'}`, label: it.label, icon: it.icon, attrs: it.attrs, view: it.key, current: it.current, sub: it.sub, tone: it.tone, kw: KW[it.key] });
  }
  const acct = { kind: 'action', key: 'a:account', label: 'Min konto', icon: IC.user, attrs: 'data-cg="account"', c: 'c-people', kw: 'profil kodeord bruger' };
  E.push(acct); (fam ? cols.huset : cols.drift).push(acct);
  const targets = [pick(m.drift, 'problems'), pick(m.drift, 'updates')].filter(Boolean).map((it) => ({ kind: 'page', ...it, key: `t:${it.key}`, view: it.key, kw: KW[it.key] }));
  for (const t of targets) E.push(t);

  // actions
  const o = S.settings?.overview || {};
  const A = {};
  const act = (id, e) => { A[id] = { kind: 'action', key: `a:${id}`, ...e }; E.push(A[id]); return A[id]; };
  if (canControl() && toolShown('styring')) act('alloff', { c: 'c-light', label: 'Sluk alt lys', icon: IC.power, attrs: 'data-pal="alloff"', kw: 'sluk lys lamper alle slukke', sub: on ? pl(on, 'lys tændt', 'lys tændt') : '', hint: 'Slukker alle lys i huset (spørger først)' });
  if (ent(o.price)) act('price', { c: 'c-energy', label: 'Elpris', icon: I.bolt, attrs: 'data-price', kw: 'strøm kwh pris time billigste', sub: `${nf(num(o.price), 2)} kr/kWh`, hint: 'Elpris og graf for i dag og i morgen' });
  const light = document.documentElement.dataset.theme === 'light';
  act('theme', { c: 'c-neutral', label: light ? 'Mørkt tema' : 'Lyst tema', icon: light ? IC.moon : IC.sun, attrs: `data-set-theme="${light ? 'dark' : 'light'}"`, kw: 'tema farver mørk lys nat dag udseende', stay: true });
  act('refresh', { c: 'c-neutral', label: 'Opdater data', icon: I.refresh, attrs: 'data-pal="refresh"', kw: 'genindlæs reload frisk', hint: 'Henter tal og status frisk fra serveren' });
  act('logout', { c: 'c-alert', label: 'Log ud', icon: IC.out, attrs: 'data-action="logout"', kw: 'afslut skift bruger' });

  // Quick row = only what the map does not list (a thing stands once): the actions and the shortcuts.
  const quick = [A.alloff, extra.find((e) => /cams/.test(e.attrs)), extra.find((e) => /calendar/.test(e.attrs)), A.price, extra.find((e) => /add-service/.test(e.attrs)), A.theme].filter(Boolean);
  // The three columns should end together (SPEC D15.5): Drift is the short one, so account actions fill it up to the tallest column.
  const tall = Math.max(cols.huset.length, cols.tjenester.length);
  for (const a of [A.refresh, A.design, A.logout]) if (a && !fam && cols.drift.length < tall) cols.drift.push(a);
  return { m, E, cols, targets, quick, A };
}

// ---------- services and rooms as search targets ----------
const svcIcon = (svc) => (svc.icon ? `<img src="${esc(/^(https?:)?\//.test(svc.icon) ? svc.icon : `/icons/${svc.icon}`)}" alt="">`
  : `<span class="mono" style="background:${MONO[[...(svc.name || '?')].reduce((a, c) => a + c.charCodeAt(0), 0) % MONO.length]}">${esc((svc.name || '?')[0].toUpperCase())}</span>`);
function serviceRow(s, state) {
  const g = groupOf(s)?.name || '';
  const word = state === 'down' ? 'Nede' : state === 'warn' ? 'Advarsel' : '';
  const base = { key: `s:${s.id}`, label: s.name, icon: svcIcon(s), svc: true, sub: g, state, word, tone: state === 'down' ? 'crit' : state === 'warn' ? 'warn' : '' };
  if (canEmbed(s)) return { ...base, href: appHash(s.id), attrs: `data-app="${esc(s.id)}"` };
  if (s.url) return { ...base, href: openHref(s), attrs: 'target="_blank" rel="noopener"', ext: true };
  return { ...base, attrs: `data-open="${esc(s.id)}"` };
}

// ---------- html ----------
const arrow = '<svg class="pal-go" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
function rowHtml(e, mode = 'map') {
  const tag = e.href ? 'a' : 'button';
  const cur = e.current ? ' aria-current="page"' : '';
  const hint = e.hint || e.sub || '';
  const right = e.svc ? (e.word ? `<small class="${e.tone}">${e.word}</small>` : e.ext ? `<small class="pal-ext">${I.ext}</small>` : '')
    : (!/\d/.test(e.sub || '') && !e.tone ? '' : e.label.length > 13 && !e.tone ? '' : shortSub(e.sub)) ? `<small class="${e.tone || ''}">${esc(shortSub(e.sub))}</small>` : '';
  return `<${tag} class="pal-i${e.svc ? ' is-svc' : ` ${e.c || 'c-neutral'}`}${e.kind === 'lamp' ? ` is-lamp${e.lampOn ? '' : ' off'}` : ''}" ${e.href ? `href="${esc(e.href)}"` : 'type="button"'} ${e.attrs || ''} data-pi="${esc(e.key)}" data-hint="${esc(hint)}" role="option" tabindex="-1" aria-selected="false"${cur}>
    <span class="pal-ic">${e.icon || ''}</span><span class="pal-t"><b>${esc(e.label)}</b>${(e.svc || e.kind === 'lamp') && e.sub ? `<i>${esc(e.sub)}</i>` : ''}</span>${right}</${tag}>`;
}
function targetHtml(t) {
  const n = t.badge?.n || 0; const prob = t.key === 't:problems';
  const tone = n ? (prob ? (t.tone === 'crit' ? 'crit' : 'warn') : 'warn') : 'ok';
  // the tile's own sub (nav.js .short) reads on from its figure and fits one line on a phone: "4 Problemer · 2 nede · 2 advarer"
  const sub = n ? t.short || t.sub : prob ? 'Alt kører' : 'Alt er opdateret';
  return `<button class="pal-tg ${tone}" type="button" ${t.attrs} data-pi="${esc(t.key)}" data-hint="${esc(t.sub || '')}" role="option" tabindex="-1" aria-selected="false" ${t.current ? 'aria-current="page"' : ''}>
    <span class="pal-tg-n">${n ? n : IC.check}</span><span class="pal-t"><b>${esc(t.label)}</b><i>${esc(sub)}</i></span>${arrow}</button>`;
}
function quickHtml(q) {
  return `<div class="pal-q" role="group" aria-label="Hurtigt"><div class="pal-q-in" data-n="${q.length}">${q.map((e) => {
    const tag = 'button';
    const val = e.key === 'a:price' ? `<i>${esc(e.sub.replace('/kWh', ''))}</i>` : e.key === 'a:alloff' && e.sub ? `<i>${esc(e.sub.replace('lys tændt', 'tændt'))}</i>` : '';
    return `<${tag} class="pal-qc ${e.c || 'c-neutral'}" type="button" ${e.attrs || ''} data-pi="q:${esc(e.key)}" data-hint="${esc(e.hint || '')}" role="option" tabindex="-1" aria-selected="false"><span class="pal-ic">${e.icon || ''}</span><span class="pal-t"><b>${esc(e.label)}</b>${val}</span></${tag}>`;
  }).join('')}</div></div>`;
}
const colHtml = (title, meta, rows) => (rows.length ? `<section class="pal-col" role="group" aria-label="${esc(title)}"><h4><span>${title}</span>${meta}</h4>${rows.map((e) => rowHtml(e)).join('')}</section>` : '');

import { initOverlays } from './overlays.js'; // dialogs + app strip (overlays engineer: one line, keep it)

export function init(cg) {
  try { initOverlays(cg); } catch (e) { console.error('[ny] overlays: init failed –', e); }
  const { nav } = cg; NAV = nav;
  const input = $('#palInput'); const body = $('#palBody'); const box = $('#cgPal .cg-pal-box'); const root = $('#cgPal');
  if (!input || !body || !box) throw new Error('palette container missing');
  const foot = document.createElement('div');
  foot.className = 'pal-foot'; foot.id = 'palFoot';
  foot.innerHTML = '<span class="pal-keys"><kbd>↑</kbd><kbd>↓</kbd> vælg <kbd>↵</kbd> åbn <kbd>Ctrl</kbd><kbd>↵</kbd> ny fane <kbd>Esc</kbd> luk</span><span class="pal-hint" id="palHint"></span>';
  box.append(foot);
  const hintEl = $('#palHint');
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-controls', 'palBody'); input.setAttribute('aria-expanded', 'true'); input.setAttribute('aria-autocomplete', 'list');
  body.setAttribute('role', 'listbox'); body.setAttribute('aria-label', 'Resultater');

  const st0 = { q: '', sel: null, act: 0 };
  const isOpen = () => nav.menuOpen() === 'palette';
  const ready = () => !!(S.settings && S.me) && !document.body.classList.contains('locked');
  const coarse = () => matchMedia('(hover:none)').matches;

  // ----- draw -----
  const tpl = document.createElement('template');
  function mapHtml(ix) {
    const sv = NAV.services(); const down = sv.down;          // THE services count (nav.services – the Tjenester menu's)
    const tm = `<small class="${down ? 'crit' : ''}">${sv.total} tjenester${down ? ` · ${down} nede` : ''}</small>`;
    const cnt = (n, w) => `<small>${n} ${w}</small>`;
    return `${ix.targets.length ? `<div class="pal-tgs">${ix.targets.map(targetHtml).join('')}</div>` : ''}
      ${quickHtml(ix.quick)}
      <div class="pal-cols${[ix.cols.huset, ix.cols.tjenester, ix.cols.drift].filter((c) => c.length).length === 1 ? ' solo' : ''}">${colHtml('Sider', '', ix.cols.huset)}${colHtml('Tjenester', tm, ix.cols.tjenester)}${colHtml('Drift', cnt(ix.cols.drift.length, 'sider'), ix.cols.drift)}</div>`;
  }
  function resultsHtml(ix, q) {
    const toks = norm(q).split(/\s+/).filter(Boolean);
    const rank = (list, cap) => list.map((e) => [e, score(e, toks)]).filter((x) => x[1]).sort((a, b) => b[1] - a[1]).slice(0, cap);
    const actions = rank(ix.E.filter((e) => e.kind === 'action'), 4);
    const pages = rank(ix.E.filter((e) => e.kind === 'page' || e.kind === 'category').map((e) => ({ ...e, boost: 4 })), 7);
    const rooms = rank(roomList().map((r) => ({ kind: 'room', c: 'c-light', key: `r:${r.id}`, label: r.name, icon: TI.light, attrs: `data-pal="room" data-room="${esc(r.id)}"`, sub: r.on ? `${r.on} lys tændt` : r.total ? 'Lys slukket' : 'Styring', tone: '', boost: 2, fields: [r.floor, 'styring rum'], hint: `Åbn ${r.name} i Styring` })), 5);
    const ctl = canControl();
    const lamps = rank(lampList().filter((l) => !l.dead).map((l) => ({ kind: 'lamp', c: 'c-light', key: `l:${l.id}`, label: ctl ? `${l.on ? 'Sluk' : 'Tænd'} ${l.name}` : l.name, icon: TI.light, attrs: ctl ? `data-pal="lamp" data-id="${esc(l.id)}" data-on="${l.on ? 1 : 0}"` : 'data-view="styring"', lampOn: l.on, sub: l.area, tone: '', boost: 1, fields: [l.name, l.area, 'lys lampe lamper tænd sluk'], hint: `${l.name} i ${l.area}` })), 8);
    const offs = ctl ? rank(roomList().filter((r) => r.on).map((r) => ({ kind: 'action', c: 'c-light', key: `ro:${r.id}`, label: `Sluk lyset i ${r.name}`, icon: IC.power, attrs: `data-pal="roomoff" data-room="${esc(r.id)}"`, sub: `${r.on} tændt`, boost: 3, fields: [r.floor, 'sluk slukke lys lamper'], hint: `Slukker de ${r.on} tændte lys i ${r.name}` })), 4) : [];
    const sAll = S.services.map((s) => ({ s, sc: score({ label: s.name, fields: [s.url, s.note, s.group, groupOf(s)?.name, s.container, s.adapter] }, toks) })).filter((x) => x.sc);
    sAll.sort((a, b) => b.sc - a.sc || String(a.s.name).localeCompare(b.s.name, 'da'));
    const svcs = sAll.slice(0, 12).map((x) => ({ e: serviceRow(x.s, statusOf(x.s).state), sc: x.sc }));
    const groups = [
      { t: 'Handlinger', rows: [...actions, ...offs].slice(0, 6), n: actions.length + offs.length },
      { t: 'Lys', rows: lamps, n: lamps.length },
      { t: 'Sider', rows: pages, n: pages.length },
      { t: 'Rum', rows: rooms, n: rooms.length },
      { t: 'Tjenester', rows: svcs.map((x) => [x.e, x.sc]), n: sAll.length },
    ].filter((g) => g.rows.length).sort((a, b) => b.rows[0][1] - a.rows[0][1]);
    if (!groups.length) return `<p class="pal-empty"><b>Intet matcher “${esc(q.trim())}”.</b><span>Prøv navnet på en tjeneste, en side, et rum eller en handling.</span></p>`;
    return groups.map((g) => `<section class="pal-res" role="group" aria-label="${g.t}"><h4><span>${g.t}</span>${g.n > g.rows.length ? `<small>${g.rows.length} af ${g.n}</small>` : g.t === 'Tjenester' ? `<small>${g.n}</small>` : ''}</h4>${g.rows.map(([e]) => rowHtml(e, 'res')).join('')}</section>`).join('');
  }

  // Live data: patch texts/attributes in place when the structure is the same (the user's hover, selection and a tap in
  // progress survive); a changed structure waits until the user has been idle. Selection and ids are the palette's own.
  const SKIP = new Set(['id', 'aria-selected']);
  function sameShape(a, b) {
    if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName || a.childNodes.length !== b.childNodes.length) return false;
    for (let i = 0; i < a.childNodes.length; i++) if (!sameShape(a.childNodes[i], b.childNodes[i])) return false;
    return true;
  }
  function patch(a, b) {
    if (a.nodeType === 3) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
    if (a.nodeType === 1) {
      for (const at of [...a.attributes]) if (!SKIP.has(at.name) && !b.hasAttribute(at.name)) a.removeAttribute(at.name);
      for (const at of [...b.attributes]) if (!SKIP.has(at.name) && a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
    }
    for (let i = 0; i < a.childNodes.length; i++) patch(a.childNodes[i], b.childNodes[i]);
  }
  const items = () => [...body.querySelectorAll('.pal-i, .pal-tg, .pal-qc')];
  const selEl = () => body.querySelector('[aria-selected="true"]');
  function select(el, scroll = true) {
    const cur = selEl();
    if (cur && cur !== el) cur.setAttribute('aria-selected', 'false');
    if (el) {
      el.setAttribute('aria-selected', 'true'); st0.sel = el.dataset.pi;
      input.setAttribute('aria-activedescendant', el.id || '');
      if (scroll) el.scrollIntoView({ block: 'nearest' });
      hintEl.textContent = el.dataset.hint || (st0.q.trim() ? '' : DEFAULT_HINT());
    } else { st0.sel = null; input.removeAttribute('aria-activedescendant'); hintEl.textContent = DEFAULT_HINT(); }
  }
  function reindex() {
    items().forEach((el, i) => { el.id = `pal-o-${i}`; });
    const want = st0.q.trim() ? (items().find((el) => el.dataset.pi === st0.sel) || items()[0]) : items().find((el) => el.dataset.pi === st0.sel);
    select(want || null, false);
  }
  function draw(force) {
    if (!isOpen() || !ready()) return;
    const q = st0.q.trim();
    const ix = build(nav);
    const html = q ? resultsHtml(ix, q) : mapHtml(ix);
    if (body._h === html) { hintEl.textContent = selEl()?.dataset.hint || (st0.q.trim() ? '' : DEFAULT_HINT()); return; }
    if (!force && body._h != null && body.firstChild) {
      tpl.innerHTML = html;
      const now = { nodeType: 1, nodeName: 'X', childNodes: body.childNodes }; const next = { nodeType: 1, nodeName: 'X', childNodes: tpl.content.childNodes };
      if (sameShape(now, next)) { for (let i = 0; i < body.childNodes.length; i++) patch(body.childNodes[i], tpl.content.childNodes[i]); body._h = html; reindexKeep(); return; }
      if (Date.now() - st0.act < 5000) return;                    // the user is busy here: leave the structure alone
    }
    const top = body.scrollTop;
    body._h = html; body.innerHTML = html;
    if (!force) body.scrollTop = top;
    reindex();
  }
  const reindexKeep = () => { hintEl.textContent = selEl()?.dataset.hint || (st0.q.trim() ? '' : DEFAULT_HINT()); };
  const touched = () => { st0.act = Date.now(); };

  // rooms are known once Styring has loaded; fetch (cached, read-only) the first time someone types
  let roomsAsked = false;
  function wantRooms() {
    if (roomsAsked || PG.styring?.data || !toolShown('styring')) return;
    roomsAsked = true;
    Promise.resolve(pgLoad('styring', TOOL_PATH.styring, 120_000)).then(() => { roomsAsked = false; if (isOpen()) draw(false); }, () => { roomsAsked = false; });
  }

  // ----- keys -----
  function spatial(dir) {
    const all = items().filter((el) => el.offsetParent);
    if (!all.length) return;
    const cur = selEl();
    if (!cur) { select(dir === 'up' || dir === 'left' ? all[all.length - 1] : all[0]); return; }
    const r = cur.getBoundingClientRect(); const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
    let best = null; let bs = Infinity;
    for (const el of all) {
      if (el === cur) continue;
      const q = el.getBoundingClientRect(); const x = q.left + q.width / 2; const y = q.top + q.height / 2;
      const dx = x - cx; const dy = y - cy; let s;
      if (dir === 'down') { if (dy <= 6) continue; s = dy + Math.abs(dx) * 3; }
      else if (dir === 'up') { if (dy >= -6) continue; s = -dy + Math.abs(dx) * 3; }
      else if (dir === 'right') { if (dx <= 8) continue; s = dx + Math.abs(dy) * 6; }
      else { if (dx >= -8) continue; s = -dx + Math.abs(dy) * 6; }
      if (s < bs) { bs = s; best = el; }
    }
    if (best) select(best);
  }
  function linear(step) {
    const all = items(); if (!all.length) return;
    const i = all.indexOf(selEl());
    select(all[i < 0 ? (step > 0 ? 0 : all.length - 1) : (i + step + all.length) % all.length]);
  }
  function activate(newTab) {
    const el = selEl() || (st0.q.trim() ? items()[0] : null);
    if (!el) return;
    if (newTab) {
      const v = el.dataset.view;
      if (v) { window.open(new URL(hashFor(v), location.href).href, '_blank', 'noopener'); return; }
      if (el.tagName === 'A' && el.getAttribute('href')) { window.open(el.href, '_blank', 'noopener'); return; }
    }
    el.click();
  }
  input.addEventListener('keydown', (e) => {
    if (!isOpen() || e.isComposing) return;
    touched();
    const typed = !!st0.q.trim();
    if (e.key === 'ArrowDown') { e.preventDefault(); typed ? linear(1) : spatial('down'); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); typed ? linear(-1) : spatial('up'); }
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !typed) { e.preventDefault(); spatial(e.key === 'ArrowRight' ? 'right' : 'left'); }
    else if (e.key === 'Enter') { e.preventDefault(); activate(e.ctrlKey || e.metaKey); }
    else if (e.key === 'Tab') { e.preventDefault(); typed ? linear(e.shiftKey ? -1 : 1) : spatial(e.shiftKey ? 'up' : 'down'); }
  });
  input.addEventListener('input', () => { touched(); st0.q = input.value; st0.sel = null; if (st0.q.trim()) wantRooms(); draw(true); body.scrollTop = 0; });

  // ----- clicks (own actions only; the engine's chain handles data-view / data-app / data-open / data-price …) -----
  body.addEventListener('mousedown', (e) => { if (e.target.closest('.pal-i, .pal-tg, .pal-qc')) e.preventDefault(); });   // keep focus in the field
  // only a real movement of the mouse selects (a list redrawn under a resting pointer must not steal the keyboard's choice)
  let mx = -1; let my = -1;
  body.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || (Math.abs(e.clientX - mx) < 2 && Math.abs(e.clientY - my) < 2)) return;
    mx = e.clientX; my = e.clientY;
    const r = e.target.closest?.('.pal-i, .pal-tg, .pal-qc'); if (r && r !== selEl()) select(r, false);
  });
  body.addEventListener('pointerdown', touched, { passive: true });
  body.addEventListener('scroll', touched, { passive: true });
  body.addEventListener('click', (e) => {
    const r = e.target.closest?.('[data-pal]'); touched();
    if (r) {
      const a = r.dataset.pal;
      if (a === 'alloff') { nav.closeMenu(); const b = document.createElement('button'); b.dataset.hcAlloff = ''; hcClick(b); }
      else if (a === 'refresh') { nav.closeMenu(); refreshView(); }
      else if (a === 'room') gotoRoom(r.dataset.room);
      else if (a === 'lamp') { const on = r.dataset.on === '1'; hcSend(r.dataset.id, on ? 'off' : 'on', undefined, { s: on ? 'off' : 'on' }); nav.closeMenu(); }
      else if (a === 'roomoff') { nav.closeMenu(); const b = document.createElement('button'); b.dataset.hcAlloff = r.dataset.room; hcClick(b); }
      return;
    }
    if (e.target.closest?.('[data-set-theme]')) setTimeout(() => draw(true), 0);   // the theme chip flips its own label; the palette stays open
  });
  function gotoRoom(id) {
    nav.closeMenu(); setView('styring');
    let n = 0;
    const t = setInterval(() => {
      const b = document.querySelector(`#toolView [data-th-room="${CSS.escape(id)}"]`); const sec = document.getElementById(`th-room-${id}`);
      if (b || sec || ++n > 30) { clearInterval(t); if (b) b.click(); else if (sec) sec.scrollIntoView({ block: 'start' }); }
    }, 100);
  }

  // ----- open / close, live data, the soft keyboard -----
  const vv = window.visualViewport;
  function vvSync() {
    if (!vv) return;
    const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    box.style.setProperty('--kb', `${kb}px`); box.style.setProperty('--vv-top', `${Math.round(vv.offsetTop)}px`);
    box.classList.toggle('has-kb', kb > 80);
  }
  vv?.addEventListener('resize', vvSync); vv?.addEventListener('scroll', vvSync);
  cg.onMenu((name) => {
    if (name === 'palette') {
      st0.q = ''; st0.sel = null; st0.act = Date.now(); input.value = ''; body._h = null; roomsAsked = false;
      input.placeholder = matchMedia('(max-width:599px)').matches ? 'Søg eller gå til…' : 'Søg efter en tjeneste, en side, et rum eller en handling…';
      vvSync(); draw(true); body.scrollTop = 0;
      // a touch screen shows its keyboard as soon as the field is focused – on a wall Kiosk that hides the map: tap the field to type
      if (coarse()) setTimeout(() => { if (isOpen() && !st0.q) input.blur(); }, 90);
    } else if (name === null) { st0.q = ''; }
  });
  cg.afterRender(() => { if (isOpen()) draw(false); });
  // a count that changes while the palette is open is patched even when no engine render happens (SSE-driven pages call render()
  // anyway, so afterRender covers it); the clock-free 30 s tick is enough.
}
