// Kontrolrum "ny" · home.js – AREA: Overblik ("Hjem"), SPEC D14 (Apple Home style). Owner: the home engineer (Claude AI, 2026-11-11).
// Markup: #homeView in /ny/index.html (engine ids kept). Styles: css/home.css (layout only – the materials are base.css's D14 components).
// The page, top to bottom, every fact ONCE:
//   header (date, house name | time + weather now) · status chips (#heroSummary.cg-stats: Lys, Sikkerhed, Klima, Musik, Energi, Hjemme)
//   · Kræver opmærksomhed (#alerts, .cg-banner rows, max two + "N flere") · Kameraer (engine hero = live, the rest as slow stills)
//   · Scener · Sikkerhed · Strømpris | Rum | Varme | Forbrug (one switching section, the price first) · I dag (agenda | Vejr | Bil – engine markup in plates) · Server (admins, compact tiles) · Favoritter (app icons).
// Hooks set here (CONTRACT §3): X.hero (header + chips) · X.alerts · X.kpis (Server tiles) · X.family (nothing of its own – the family
// sees the same sections) · X.hcClick + X.pgUpdate (scenes, rooms and locks use the engine's Styring data and hc* actions on Overblik).
// Everything is redrawn with setHtml (writes only when the string changed); no state lives on rendered nodes – except the camera
// stills, patched in place per camera so their pictures and live videos survive the redraws (drawCams, patchStills).
import {
  S, PG, esc, setHtml, ent, st, num, unit, urId, agId, serverName, houseName as localHouse, nf, kr2, haOk, panel, isFamily, isAdminUser, canControl, toolShown, homeShown, setView,
  containerSwitches, totalClients, collectAlerts, isProblem, ALARM_DA, pgLoad, hcEnt, sceneState, activeCams, openCams, allPrices, cheapestRun, priceCardReady, hydratePriceCard, heatStateOf, heatTarget, HVAC_DA,
  favIds, svcById, statusOf, canEmbed, openApp, openHref, openDrawer, toast, wxIcon, MONO, hhmm, TI, I, MI, STATUS_ICON,
} from '/app.js';
import * as engine from '/app.js';     // optional parts of the engine (engine.heroCamLists – 1.71.0+)
import { homeCard } from './weather.js';
import { openPeople } from './people.js';

const $ = (s) => document.querySelector(s);
const HOUSE = '#cgQuick,#cgSecu,#cgRooms,#cgSwP-heat';
const WORDS = ['ingen', 'én', 'to', 'tre', 'fire', 'fem', 'seks', 'syv', 'otte', 'ni', 'ti', 'elleve', 'tolv'];
const word = (n) => (n <= 12 ? WORDS[n] : String(n));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const deg = (t) => `${nf(t, 1)}°`;
// "a · b · c" that may wrap (home.css .dots): each part whole, no dot left hanging at a line end or opening the next line
const dots = (parts) => { const p = parts.filter(Boolean); return p.length ? `<span class="dots">${p.map((x) => `<span>${x}</span>`).join('')}</span>` : ''; };
const IC = {
  power: '<svg viewBox="0 0 24 24"><path d="M12 3.5v8"/><path d="M6.7 6.6a7.6 7.6 0 1 0 10.6 0"/></svg>',
  unlock: '<svg viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V7.6a3.5 3.5 0 0 1 6.9-.9"/></svg>',
  leave: '<svg viewBox="0 0 24 24"><path d="M13.5 4h4.8A1.7 1.7 0 0 1 20 5.7v12.6a1.7 1.7 0 0 1-1.7 1.7h-4.8"/><path d="M9.5 8 5.5 12l4 4M5.5 12H15"/></svg>',
  chev: '<svg viewBox="0 0 24 24"><path d="m9.5 6 6 6-6 6"/></svg>',
  thermo: '<svg viewBox="0 0 24 24"><path d="M10 4.5a2 2 0 0 1 4 0v9.3a4 4 0 1 1-4 0Z"/></svg>',
  people: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19.5a5.5 5.5 0 0 1 11 0"/><circle cx="16.8" cy="9.6" r="2.5"/><path d="M15.6 14.4a4.6 4.6 0 0 1 5 5.1"/></svg>',
  update: '<svg viewBox="0 0 24 24"><path d="M12 4v10.5M7.5 10 12 14.5 16.5 10"/><path d="M5 19.5h14"/></svg>',
  alert: '<svg viewBox="0 0 24 24"><path d="M12 7v6.2"/><path d="M12 16.6v.4"/></svg>',
  warn: '<svg viewBox="0 0 24 24"><path d="M12 9.5v4"/><path d="M12 16.6v.4"/><path d="M10.3 4.6 3.4 17a2 2 0 0 0 1.7 3h13.8a2 2 0 0 0 1.7-3L13.7 4.6a2 2 0 0 0-3.4 0Z"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3.5 5 6.3v5.2c0 4.3 3 7.6 7 9 4-1.4 7-4.7 7-9V6.3Z"/><path d="m9 12 2.2 2.2L15.2 10"/></svg>',
};
let kit = null;                  // the kit (init) – kit.lights() is THE light count of /ny/ (CONTRACT §2, QA1)
const homeVisible = () => homeShown() && !S.query && !$('#homeView')?.hidden;
const houseName = () => S.settings?.house || localHouse() || 'Kontrolrum';
const hidden = () => {
  const h = S.settings?.home?.hideAreas;
  return new Set((Array.isArray(h) ? h : ['Lys grupper']).map((x) => String(x).toLowerCase()));
};

// ---------- people ----------
function people() {
  return Object.keys(S.ha?.states || {}).filter((k) => k.startsWith('person.')).map((id) => {
    const e = ent(id); const name = e?.a?.friendly_name || id.slice(7);
    return { id, name, first: name.split(' ')[0], home: e?.s === 'home', where: e?.s === 'home' ? 'hjemme' : e?.s === 'not_home' ? 'ude' : (e?.s || '') };
  });
}
function homeText(ps) {
  const home = ps.filter((p) => p.home);
  if (!home.length) return 'Ingen';
  if (home.length === ps.length) return ps.length === 1 ? home[0].first : ps.length === 2 ? 'Begge' : `Alle ${word(ps.length)}`;
  if (home.length <= 2) return home.map((p) => p.first).join(' og ');
  return `${cap(word(home.length))} af ${word(ps.length)}`;
}

// ---------- shared data ----------
let holding = false; let pendingDraw = false; let pendingRoom = null;
const tries = {};
function load(view, path, maxAge) {             // pgLoad, but never more than once per 10 s while it fails
  const p = PG[view];
  if (p?.loading || (p?.data && Date.now() - p.at < maxAge)) return;
  if (Date.now() - (tries[view] || 0) < 10_000) return;
  tries[view] = Date.now();
  pgLoad(view, path, maxAge);
}
function areasOf() {
  const hide = hidden();
  return PG.styring?.data ? PG.styring.data.floors.flatMap((g) => g.areas).filter((a) => !hide.has(String(a.name).toLowerCase())) : [];
}
function allEnts() { return PG.styring?.data ? PG.styring.data.floors.flatMap((g) => g.areas).flatMap((a) => a.entities.map((e) => ({ ...hcEnt(e), area: a.name }))) : []; }
// lights on: THE shared count (cg.lights(): lamps in real rooms, groups replace their bulbs, "Lys grupper" left out) – the same
// figure as Styring, Forlad huset, the Huset menu and the palette. Before the Styring data: nothing (never a second rule).
function lit() { try { return kit?.lights?.() || null; } catch { return null; } }
function litCount() { return lit()?.on ?? null; }
// Klima: THE house average and rooms heating (cg.climate() – the same rule as Varme's head "N rum varmer · gennemsnit X°")
function climate() { try { const c = kit?.climate?.(); return c ? { avg: c.avg, heat: c.heating } : { avg: null, heat: 0 }; } catch { return { avg: null, heat: 0 }; } }
function temps() {
  const m = new Map(); const hs = PG.heat?.data?.states || {};
  for (const [id, e] of Object.entries(hs)) {
    if (!e?.area) continue;
    let t = null;
    if (id.startsWith('climate.') && e.cur != null) t = Number(e.cur);
    else if (id.startsWith('sensor.') && /°C/.test(e.unit || '')) t = Number(e.s);
    if (!Number.isFinite(t)) continue;
    const cur = m.get(e.area) || {};
    if (cur.t == null || id.startsWith('climate.')) cur.t = t;
    if (e.action === 'heating') cur.heat = true;
    m.set(e.area, cur);
  }
  return m;
}
const LOCK_DA = { locked: 'Låst', unlocked: 'Ulåst', locking: 'Låser …', unlocking: 'Låser op …', jammed: 'Sidder fast', open: 'Åben' };
const isBad = (s) => s === 'unlocked' || s === 'open' || s === 'jammed';
function locks() { return allEnts().filter((e) => e.id.startsWith('lock.')); }

// ---------- 1 + 2: header (time + weather now) and the status chips (X.hero) ----------
function chip(cls, attrs, icon, label, val, aria = '') {
  return `<button type="button" class="cg-stat ${cls}" ${attrs}${aria ? ` aria-label="${esc(aria)}"` : ''}><span class="cg-disc">${icon}</span><span class="cg-stat-t"><b>${label}</b><small>${val}</small></span></button>`;
}
function chips() {
  if (!haOk() || !panel('home')) return '';
  const o = S.settings?.overview || {};
  const out = [];
  // Lys → Styring
  if (toolShown('styring')) {
    const n = litCount();
    out.push(chip(`c-light ${n ? 'on' : ''}`, 'data-view="styring"', TI.light, 'Lys', n == null ? 'Henter …' : n ? `${nf(n)} tændt` : 'Alt slukket'));
  }
  // Sikkerhed → the section below
  const ls = locks(); const alarm = ent(o.alarm) ? st(o.alarm) : '';
  if (alarm || ls.length) {
    const bad = ls.filter((e) => isBad(e.s));
    let v = 'Alt låst'; let warn = false;
    if (alarm === 'triggered') { v = 'Alarmen er udløst'; warn = true; }
    else if (bad.length === 1) { v = `${bad[0].name} ${(LOCK_DA[bad[0].s] || bad[0].s).toLowerCase()}`; warn = true; }
    else if (bad.length) { v = `${bad.length} ulåst`; warn = true; }
    else if (!ls.length) v = ALARM_DA[alarm] || alarm;
    else if (/^armed/.test(alarm)) v = 'Låst · tilkoblet';
    out.push(chip(`${warn ? 'c-alert warn' : 'c-safe'}`, 'data-home-go="cgSecu"', warn ? IC.unlock : IC.shield, 'Sikkerhed', esc(v)));
  }
  // Klima → Varme
  if (toolShown('heat')) {
    const { avg, heat } = climate();
    if (avg != null || !PG.heat?.data) {
      out.push(chip(`c-heat ${heat ? 'on' : ''}`, 'data-view="heat"', IC.thermo, 'Klima', avg == null ? 'Henter …' : `gns. ${deg(avg)}${heat ? ` · ${heat} varmer` : ''}`,
        avg == null ? '' : `Klima: gennemsnit ${deg(avg)}${heat ? `, ${heat} rum varmer` : ''}`));
    }
  }
  // Musik → Musik (Music Assistant only)
  if ((S.ha.ma || []).length) {
    const n = (S.ha.ma || []).filter((id) => st(id) === 'playing').length;
    out.push(chip(`c-music ${n ? 'on' : ''}`, 'data-music=""', MI.music, 'Musik', n ? `${n} afspiller` : 'Stille'));
  }
  // Energi → Energi (not for the family)
  // (the price only when there is no Strømpris page – there it is that page's fact)
  if (!isFamily() && panel('energy') && toolShown('energy')) {
    const v = [ent(o.power) ? `${nf(num(o.power))} ${esc(unit(o.power) || 'W')}` : '', ent(o.price) && !priceOk() ? `${kr2(num(o.price))} kr/kWh` : ''].filter(Boolean).join(' · ');
    if (v) out.push(chip('c-energy', 'data-view="energy"', I.bolt, 'Energi', v));
  }
  // Hjemme (a tap says who is where)
  const ps = people();
  if (ps.length) out.push(chip(`c-people ${ps.some((p) => p.home) ? 'on' : ''}`, 'data-home-who', IC.people, 'Hjemme', esc(homeText(ps)),
    `Hjemme: ${homeText(ps)}`));
  return out.join('');
}
function header() {
  const h = $('#cgHouse'); if (h && h.textContent !== houseName()) h.textContent = houseName();
  const w = S.weather; const box = $('#cgWx');
  if (!box) return;
  if (!w?.entity) { setHtml(box, ''); return; }
  const t = Number.isFinite(w.outdoor) ? w.outdoor : w.temperature;
  setHtml(box, `${wxIcon(w.condition, 'h-wx-ic')}<b>${nf(t, 1)}°</b>`);
}
function drawTop() { header(); setHtml($('#heroSummary'), chips()); askBar(); }

// ---------- 2b: Spørg huset – one slim line under the chips: type or talk, the answer opens on the ask page ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const MIC = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
let askRec = null;
function askBar() {
  const f = $('#cgAsk'); if (!f) return;
  const on = toolShown('ask');
  f.hidden = !on;
  if (!on || f.dataset.ready) return;
  f.dataset.ready = '1';
  f.innerHTML = `<span class="h-ask-ic" aria-hidden="true">${TI.chat || ''}</span>
    <input name="q" type="text" enterkeyhint="send" autocomplete="off" placeholder="Spørg huset…" aria-label="Spørg huset">
    ${SR && window.isSecureContext ? `<button type="button" class="h-ask-btn h-ask-mic" data-ask-mic aria-label="Tal til huset" title="Tal til huset">${MIC}</button>` : ''}
    <button type="submit" class="h-ask-btn h-ask-go" aria-label="Send" title="Send">${TI.send || '→'}</button>`;
  f.addEventListener('submit', (e) => { e.preventDefault(); e.stopPropagation(); askGo(f.q.value); });
  f.querySelector('[data-ask-mic]')?.addEventListener('click', () => askListen(f));
}
function askGo(q) {
  q = String(q || '').trim(); if (!q) return;
  const f = $('#cgAsk'); if (f) f.q.value = '';
  setView('ask');
  // the ask page renders on setView; hand it the question through its own form (the engine's submit handler sends it)
  let tries = 0;
  const hand = () => {
    const ta = document.querySelector('[data-pg-ask] textarea');
    if (ta && !ta.disabled) { ta.value = q; ta.closest('form').requestSubmit(); return; }
    if (++tries < 40) setTimeout(hand, 50); else toast('Spørg huset svarer ikke lige nu');
  };
  hand();
}
function askListen(f) {
  const b = f.querySelector('[data-ask-mic]');
  if (askRec) { askRec.stop(); return; }
  const r = new SR(); askRec = r;
  r.lang = 'da-DK'; r.interimResults = true; r.maxAlternatives = 1;
  let text = '';
  b.classList.add('on'); f.q.placeholder = 'Lytter…';
  r.onresult = (e) => { text = Array.from(e.results).map((x) => x[0].transcript).join(''); f.q.value = text; };
  r.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('Mikrofonen er ikke tilladt i browseren'); };
  r.onend = () => { askRec = null; b.classList.remove('on'); f.q.placeholder = 'Spørg huset…'; if (text.trim()) askGo(text); };
  try { r.start(); } catch { askRec = null; b.classList.remove('on'); }
}

// ---------- 3: Kræver opmærksomhed (X.alerts): what / why / one action, max two + "N flere" ----------
let alertList = []; let alertsOpen = false;
function splitAlert(a) {
  const down = /^(.*) er nede$/.exec(a.text);
  if (down) return { what: down[1], why: a.sub ? `Nede · ${a.sub}` : 'Svarer ikke' };
  const i = a.text.indexOf(': ');
  if (!a.sub && i > 0) return { what: a.text.slice(0, i), why: cap(a.text.slice(i + 2)) };
  return { what: a.text, why: a.sub || '' };
}
// THE list: every service the Drift badge and Problemer count (isProblem – one row each, the same 5 as there), then what is wrong
// that is not one service (Unraid array, a printer error, Uptime Kuma monitors, certificates). A service's own adapter notes
// ("Zigbee2MQTT: 1 enhed offline") are not counted here when the service itself is fine – the badge does not count them either.
function problemRows() {
  const out = [];
  for (const s of S.services.filter(isProblem)) {
    const x = statusOf(s); const down = x.state === 'down';
    const err = s.adapterResult && !s.adapterResult.ok ? String(s.adapterResult.error || '') : '';
    const why = down ? (x.detail ? `Nede · ${x.detail}` : 'Nede · svarer ikke') : x.state === 'warn' ? (x.detail || 'Advarsel') : `Tallene kan ikke hentes${err ? ` · ${err}` : ''}`;
    out.push({ level: down ? 'critical' : 'warning', text: s.name, sub: why, open: s.id, svc: true });
  }
  const own = (a) => { const sv = a.open && svcById(a.open); return !!sv && (a.text === `${sv.name} er nede` || (a.text.startsWith(`${sv.name}: `) && sv.special !== 'bambu')); };
  for (const a of alertList) if (!own(a) && !(a.view === 'updates' && isAdminUser())) out.push(a);   // updates: the Server row has them
  return out;
}
function drawAlerts() {
  const box = $('#alerts'); if (!box) return;
  const list = (isFamily() ? [] : problemRows())   // the family: only a lost house connection
    .map((a, i) => ({ a, i })).sort((x, y) => (x.a.level === 'critical' ? 0 : 1) - (y.a.level === 'critical' ? 0 : 1) || x.i - y.i).map((x) => x.a);
  const hs = S.ha?.status || {};
  if (hs.configured !== false && !hs.connected) {
    list.unshift({ level: haOk() ? 'warning' : 'critical', text: 'Home Assistant', sub: haOk() ? 'Genforbinder – tallene er fra før' : 'Forbindelsen er afbrudt', ha: true });
  } else if (hs.configured === false && isAdminUser()) {
    list.unshift({ level: 'warning', text: 'Home Assistant', sub: 'Ikke forbundet', ha: true, action: 'ha-settings' });
  }
  if (!list.length) { alertsOpen = false; setHtml(box, ''); box.hidden = true; return; }
  box.hidden = false;
  const shown = alertsOpen ? list : list.slice(0, 2);
  const row = (a) => {
    const { what, why: w0 } = a.ha || a.svc ? { what: a.text, why: a.sub } : splitAlert(a);
    const why = String(w0 || '').replace(/\b(HTTP|kl\.) (\d)/g, '$1\u00a0$2');   // "HTTP 404" never splits over two lines
    const act = a.settings ? `<button class="btn sm" data-settings="${esc(a.settings)}">Åbn</button>`
      : a.action ? `<button class="btn sm" data-action="${esc(a.action)}">Forbind</button>`
      : a.ha ? '<button class="btn sm" data-hachip>Vis</button>'
        : a.view ? `<button class="btn sm" data-view="${esc(a.view)}">Vis</button>`
          : a.open ? `<button class="btn sm" data-open="${esc(a.open)}">Detaljer</button>` : '';
    const crit = a.level === 'critical';
    return `<div class="cg-banner ${crit ? 'crit' : 'warn'}"><span class="cg-disc">${crit ? IC.alert : IC.warn}</span>
      <span class="cg-banner-t"><b>${esc(what)}</b>${why ? `<small>${esc(why)}</small>` : ''}</span>${act}</div>`;
  };
  const more = list.length > 2 ? `<button class="h-more-al ${alertsOpen ? 'open' : ''}" type="button" data-home-alerts aria-expanded="${alertsOpen}">${alertsOpen ? 'Vis færre' : `${list.length - 2} ${list.length === 3 ? 'mere' : 'flere'}`}${IC.chev}</button>` : '';
  // a quiet heading (the count is the banners themselves) · the banners two across where there is room; an odd count: the first takes the row
  setHtml(box, `<div class="h-al-h"><span>Kræver opmærksomhed</span>${more}</div><div class="h-al-g ${shown.length % 2 ? 'h-odd' : ''}">${shown.map(row).join('')}</div>`);
}

// ---------- 4: Kameraer – the engine's live hero first, the others as stills refreshed slowly ----------
const STILL_MS = 60_000; const STILLS = 5;
const stillUrl = {}; let stillAt = 0;
const stillImg = {};      // base -> the probe's own loaded and decoded <img> of stillUrl[base]: a new tile shows it at once
// A camera without a picture (black, a flat "offline" frame, an error) is left out of the home grid (SPEC D15.4) – it stays in
// the cameras window. Every still is loaded first and measured on a 32×18 canvas (same origin): a flat frame has almost no contrast.
const pic = {};           // base -> { ok, at }
function measure(img) {
  try {
    const cv = document.createElement('canvas'); cv.width = 32; cv.height = 18;
    const x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 32, 18);
    const d = x.getImageData(0, 0, 32, 18).data; let s = 0; let s2 = 0; let lit = 0; const n = d.length / 4;
    for (let k = 0; k < d.length; k += 4) { const l = 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2]; s += l; s2 += l * l; if (l > 60) lit++; }
    const m = s / n; const sd = Math.sqrt(Math.max(0, s2 / n - m * m));
    // a picture has contrast AND some lit area: the dark printer chamber (mean 36, sd 6, 1 % lit) is not one; real views are ~100/30/80 %
    return m >= 12 && sd >= 12 && lit / n >= 0.1;
  } catch { return true; }
}
// A hiccup does not take a camera off the grid (that moved every tile and restarted their streams): a failed load keeps the
// camera and its last still, and a camera that had a picture needs two flat frames in a row before it is left out.
function probe(base, url, done) {
  const pre = new Image();
  const keep = (p) => ({ ...p, busy: false, at: Date.now() });
  pre.onload = () => {
    const ok = measure(pre); const p = pic[base];
    if (!ok && p?.ok && !p.flat) { pic[base] = { ...keep(p), flat: true }; done(); return; }
    const show = () => { pic[base] = { ok, at: Date.now() }; if (ok) { stillUrl[base] = url; stillImg[base] = pre; } done(); };
    if (ok && pre.decode) pre.decode().then(show, show); else show();          // decoded before it is shown: no empty frame
  };
  pre.onerror = () => { const p = pic[base]; pic[base] = p?.ok ? keep(p) : { ok: false, at: Date.now() }; done(); };
  pre.src = url;
}
// a camera with conditions in overview.camWhen (the 3D printer, the laser) is on the front page only while its machine works –
// any condition true: the entity's state is one of `states`, or its number is above `above` (user 2026-11-11: "3D printer skal kun
// være en del af dem hvis den er aktiv og printer, det samme gælder for Laser kamera"). Unknown entity = not working.
function camWorking(base) {
  const w = S.settings?.overview?.camWhen?.[base]; if (!Array.isArray(w) || !w.length) return true;
  return w.some((c) => {
    const e = ent(c?.entity); if (!e) return false;
    if (Array.isArray(c.states)) return c.states.includes(e.s);
    return c.above != null && Number.isFinite(Number(e.s)) && Number(e.s) > c.above;
  });
}
const camUrl = (base) => `/api/cam/${encodeURIComponent(base)}?b=${Date.now()}`;
// The stills are fetched two at a time, not all at once: a burst of a dozen frames every minute (each 2–5 s at go2rtc) went
// through the same connection as the live streams – through the Cloudflare tunnel it was the moment the streams faltered.
const probeQ = []; let probing = 0;
function probeRun() {
  while (probing < 2 && probeQ.length) {
    const base = probeQ.shift(); probing++;
    probe(base, camUrl(base), () => { probing--; drawCams(); });
  }
}
// The cameras the top slot(s) show for good – left out of the stills. Only a slot that stays on ONE camera counts: while the top
// camera rotates between several with activity (Autoskift, every 6 s), those stay among the stills too. Leaving out the one shown
// right now made a still and its live stream swap places every 6 s (user 2026-11-18: "De står og blinker en gang imellem").
function heroSkip() {
  const l = engine.heroCamLists?.();
  if (!l) return new Set([heroBase('#heroCamImg'), $('#heroCam2')?.hidden ? null : heroBase('#heroCam2Img')].filter(Boolean));   // an older engine
  if (l.top.length !== 1) return new Set();
  return new Set([...l.top, ...(l.top2.length === 1 ? l.top2 : [])]);
}
function heroBase(sel) {
  const m = /\/api\/cam\/([^?]+)/.exec($(sel)?.getAttribute('src') || '');
  return m ? decodeURIComponent(m[1]) : null;
}
// A new still is shown only once it is loaded and decoded (the old frame stays until then, and stays on an error): no blank tile.
function swapImg(img, url) {
  if (!img || !url || img.getAttribute('src') === url || img._want === url) return;
  img._want = url;
  if (url.startsWith('data:')) { img.src = url; return; }
  const pre = new Image(); pre.src = url;
  const go = () => { if (img._want === url) img.src = url; };
  (pre.decode ? pre.decode() : new Promise((ok, no) => { pre.onload = ok; pre.onerror = no; }))
    .then(go, () => { if (pre.complete && pre.naturalWidth) go(); });
}
// The stills are patched in place, keyed by camera: a tile, its picture and its live video live as long as the camera is
// among the stills. (They were rebuilt with innerHTML – every minute and on every bit of activity – and each rebuild stopped and
// restarted the live streams and showed empty pictures for a moment: the blinking.)
function patchStills(box, list, act) {
  const want = new Set(list.map((c) => c.base));
  for (const t of [...box.children]) if (!want.has(t.dataset.homeCam)) t.remove();
  let prev = null;
  for (const c of list) {
    const a = act.get(c.base);
    let t = box.querySelector(`:scope>[data-home-cam="${CSS.escape(c.base)}"]`);
    if (!t) {
      t = document.createElement('button'); t.type = 'button'; t.dataset.homeCam = c.base;
      const own = stillImg[c.base];
      const img = own && !own.isConnected && own.getAttribute('src') === stillUrl[c.base] ? own : new Image();
      img.alt = ''; img.decoding = 'async'; img.dataset.still = c.base; if (img.getAttribute('src') !== stillUrl[c.base]) img.src = stillUrl[c.base];
      t.append(img);
    }
    const cls = `cg-cam h-still${a ? ' active' : ''}${t.classList.contains('recovering') ? ' recovering' : ''}`;   // (+ live's note)
    if (t.className !== cls) t.className = cls;
    const lbl = `${c.name} – åbn kameraer`; if (t.getAttribute('aria-label') !== lbl) t.setAttribute('aria-label', lbl);
    const lab = `${a ? `<span class="cg-cam-b">${esc(a.reason)}</span>` : ''}<span class="cg-cam-n">${esc(c.name)}</span>`;
    if (t._lab !== lab) { t._lab = lab; for (const e of t.querySelectorAll(':scope>.cg-cam-b,:scope>.cg-cam-n')) e.remove(); t.insertAdjacentHTML('beforeend', lab); }
    swapImg(t.querySelector(':scope>img'), stillUrl[c.base]);
    const at = prev ? prev.nextElementSibling : box.firstElementChild;
    if (at !== t) box.insertBefore(t, at);                       // moved only when out of place (the live video goes along)
    prev = t;
  }
}
function drawCams() {
  const sec = $('#cgCamSec'); const box = $('#cgStills'); if (!sec || !box) return;
  const cams = S.ha?.cams || [];
  if (!haOk() || !cams.length || !panel('home')) { sec.hidden = true; box.replaceChildren(); mountLive(box); return; }
  sec.hidden = false;
  const skip = heroSkip();
  if (!skip.size && !engine.heroCamLists && cams[0]) skip.add(cams[0].base);
  const act = new Map(activeCams().map((c) => [c.base, c]));
  const fresh = Date.now() - stillAt > STILL_MS && !document.hidden;
  if (fresh) stillAt = Date.now();
  for (const c of cams) {
    if (!camWorking(c.base)) continue;
    const p = pic[c.base];
    // a camera that plays live in its tile needs no new still every minute (its picture is the video; when the stream
    // goes, its own last frame becomes the still): every 5 minutes is enough
    const playing = lives.get(c.base)?.cur && lives.get(c.base)?.ws && !lives.get(c.base)?.lostAt;
    if (!p || (fresh && !(playing && Date.now() - (p.at || 0) < 5 * 60_000))) {
      if (p?.busy || probeQ.includes(c.base)) continue;
      pic[c.base] = { ...(p || {}), busy: true }; probeQ.push(c.base);
    }
  }
  probeRun();
  // the stills: cameras with a picture, activity first; at most five. The CSS picks the block from data-n (home.css §4):
  // the live one 2×2 + 2 beside it (+ 3 under it on a portrait canvas, + 2×2 on a landscape one) – the block is always full.
  const list = cams.filter((c) => !skip.has(c.base) && camWorking(c.base) && pic[c.base]?.ok && stillUrl[c.base]).map((c, i) => ({ c, i }))
    .sort((x, y) => (act.has(y.c.base) ? 1 : 0) - (act.has(x.c.base) ? 1 : 0) || x.i - y.i)
    .slice(0, STILLS).map((x) => x.c);
  const grid = box.parentElement; if (grid && grid.dataset.n !== String(list.length)) grid.dataset.n = String(list.length);
  const all = $('#cgCamAll'); if (all) all.firstChild.textContent = `Alle ${cams.length}`;
  patchStills(box, list, act);
  setHtml($('#cgCamMeta'), act.size ? `<span class="h-live">${act.size === 1 ? 'Aktivitet' : `Aktivitet på ${act.size}`}</span>` : '');
  mountLive(box);
}

// ---------- the small cameras live (user 2026-11-11: "De små kamera billeder skal også være live") ----------
// Each still gets its camera's live substream (the engine's /api/live/<base>: go2rtc through the server, MSE – the hero's
// path, without ?hd) while the tile is on screen, Overblik is shown and the browser tab is visible; otherwise it rests on its
// still and no stream (no data, no decoding on the wall Kiosk) runs. One video element per camera, as long as its tile lives.
// Never a blink (user 2026-11-18): when a stream stops (tab hidden, go2rtc lost the camera, Overblik left) its last picture
// becomes the tile's still first, so the tile shows the same frame until the new stream has its first frame and fades in;
// a lost stream is tried again in the background with a growing pause (3 s … 30 s).
const LIVE_CODECS = ['avc1.640029', 'avc1.64002A', 'avc1.640033', 'avc1.4D401F', 'avc1.42E01E', 'hvc1.1.6.L153.B0'];
const LIVE_MS = window.ManagedMediaSource || window.MediaSource;
// no MSE or no H.264/H.265 decoder (WebKitGTK without gst-libav, …): the stills only – never a connect/close loop
const LIVE_CAN = (() => { try { return LIVE_MS ? LIVE_CODECS.filter((c) => LIVE_MS.isTypeSupported(`video/mp4; codecs="${c}"`)).join() : ''; } catch { return ''; } })();
const lives = new Map();          // base -> { base, tile, cur (the shown video), next (connecting), ws, w (watchdog), seen, retry, fails, lostAt }
let liveIO = null;
let liveBlocked = false;          // autoplay refused (a webview that wants a gesture first): a tap anywhere starts them again
// Never a blink (owner 2026-11-18, also after 1.75.0: "mister forbindelsen helt, og så blinker de lige og kommer igen"): every
// connection gets its own video element. The one on screen is never emptied while a new stream connects – it keeps its last
// frame (frozen) on top, the new one plays UNDER it (rendered, not seen) until it has DECODED and painted a frame; then the old
// one fades out over it (a cross-fade, instant with prefers-reduced-motion) and is let go. Only a
// stream that stays away (LIVE_GIVEUP_MS) fades back to the still (refreshed every minute); "Genopretter" shows quietly
// from LIVE_NOTE_MS. The tile never empties, never shows a placeholder and never changes size.
const LIVE_NOTE_MS = 8000; const LIVE_GIVEUP_MS = 45_000; const LIVE_FADE_MS = 400;
function liveVideo() {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.autoplay = true; v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('aria-hidden', 'true');
  v.disablePictureInPicture = true; v.className = 'h-live-v';
  return v;
}
function liveFree(v) {
  if (!v) return;
  try { v.removeAttribute('src'); v.srcObject = null; v.load(); } catch { /* fine */ }
  v.remove();
}
function liveOf(base) {
  let L = lives.get(base);
  if (!L) { L = { base, cur: null, next: null, ws: null, w: null, seen: false, retry: 0, fails: 0, tile: null, lostAt: 0 }; lives.set(base, L); }
  return L;
}
// the tile's quiet "Genopretter" note: on while a lost stream is away for a while, off as soon as a picture is live again
function liveNote(L, on) {
  const t = L.tile; if (!t) return;
  if (on && !t.querySelector(':scope>.h-recov')) t.insertAdjacentHTML('beforeend', '<span class="h-recov" aria-hidden="true">Genopretter</span>');
  t.classList.toggle('recovering', !!on);
}
// first decoded frame of a new connection: fade it in over the old picture, then let the old one go
function liveShow(L, nv) {
  if (L.next !== nv) return;
  L.next = null; L.fails = 0; L.lostAt = 0; liveNote(L, false);
  const old = L.cur; L.cur = nv;
  if (old) { old.classList.remove('on'); setTimeout(() => liveFree(old), LIVE_FADE_MS); }
}
// the stream is away for good (or the tile rests): the frozen picture fades to the still – the still is its own last frame
function liveFadeOut(L) {
  const v = L.cur; if (!v) return;
  const f = engine.grabFrame?.(v); const img = L.tile?.querySelector(':scope>img');
  const go = () => { if (L.cur !== v) return; L.cur = null; v.classList.remove('on'); setTimeout(() => liveFree(v), LIVE_FADE_MS); };
  if (f && img) { stillUrl[L.base] = f; img._want = f; img.src = f; (img.decode ? img.decode() : Promise.resolve()).then(go, go); } else go();
}
function liveStop(L) {
  clearTimeout(L.retry); L.retry = 0; L.w?.stop(); L.w = null;
  if (L.ws) { L.ws.onclose = null; try { L.ws.close(); } catch { /* closed */ } }
  L.ws = null; liveFree(L.next); L.next = null; liveNote(L, false);
  // the picture stays as it is (frozen on its last frame): coming back, the new stream fades in over it
}
function liveStart(L) {
  if (!LIVE_CAN || L.ws || !L.tile) return;
  const MS = LIVE_MS;
  const v = liveVideo(); L.next = v; v.classList.add('on');        // under the picture on screen: no frame = transparent
  const img = L.tile.querySelector(':scope>img');
  if (L.cur) L.cur.before(v); else if (img) img.after(v); else L.tile.prepend(v);
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live/${encodeURIComponent(L.base)}`);
  ws.binaryType = 'arraybuffer'; L.ws = ws;
  const ms = new MS(); let sb = null; const q = [];
  const pump = () => {
    if (!sb || sb.updating) return;
    if (q.length) { try { sb.appendBuffer(q.shift()); } catch { /* full or closed */ } return; }
    try {                                                           // stay at the live edge, keep ~8 s
      const b = sb.buffered;
      if (b.length) { const end = b.end(b.length - 1); if (end - v.currentTime > 2.5) v.currentTime = end - 0.4; if (end - b.start(0) > 20) sb.remove(b.start(0), end - 8); }
    } catch { /* ignore */ }
  };
  const send = () => ws.send(JSON.stringify({ type: 'mse', value: LIVE_CAN }));
  ms.addEventListener('sourceopen', () => {
    if (!window.ManagedMediaSource) URL.revokeObjectURL(v.src);
    if (ws.readyState === 1) send(); else ws.addEventListener('open', send, { once: true });
  }, { once: true });
  if (window.ManagedMediaSource) { v.disableRemotePlayback = true; v.srcObject = ms; } else v.src = URL.createObjectURL(ms);
  // shown only once a frame is decoded and painted (requestVideoFrameCallback; else 'playing' with a current frame)
  const shown = () => { if (L.ws === ws) liveShow(L, v); };
  engine.onFirstFrame(v, shown);
  ws.onmessage = (e) => {
    w?.data?.();
    if (typeof e.data === 'string') {
      let m = null; try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'mse' && !sb) { try { sb = ms.addSourceBuffer(m.value); sb.mode = 'segments'; sb.addEventListener('updateend', () => { w?.feed(); pump(); }); } catch { ws.close(); } }
      return;
    }
    q.push(e.data); if (q.length > 120) q.splice(0, q.length - 120);
    pump();
  };
  // lost (closed, or silent – the engine's watchdog): the picture on screen stays (frozen), a new stream connects in the
  // background; the first retry is quick, repeats back off
  const lost = (why = 'closed') => {
    if (L.ws !== ws) return;
    w?.stop(); if (L.w === w) L.w = null; engine.liveReport?.(L.tile || v, why);
    L.ws = null; if (L.next === v) { L.next = null; liveFree(v); }
    L.fails++; if (!L.lostAt) L.lostAt = Date.now();
    const pause = L.fails === 1 ? 1000 : Math.min(30_000, 3000 * 2 ** Math.min(L.fails - 2, 4));
    L.retry = setTimeout(() => { L.retry = 0; syncLive(); }, pause);
  };
  const nudge = () => { try { const b = sb?.buffered; if (b?.length) v.currentTime = b.end(b.length - 1) - 0.3; } catch { /* fine */ } v.play().catch(() => {}); };
  const w = L.w = engine.liveWatch?.(v, (why) => { if (L.ws !== ws) return; ws.onclose = null; try { ws.close(); } catch { /* closed */ } lost(why); }, nudge) || null;
  ws.onclose = (e) => lost(`closed${e?.code ? e.code : ''}`);
  v.play().catch((e) => { if (e?.name === 'NotAllowedError') liveBlocked = true; });
}
function syncLive() {
  const on = homeVisible() && !document.hidden && haOk();
  const now = Date.now();
  for (const L of lives.values()) {
    const want = on && L.seen && !!L.tile?.isConnected;
    if (want && !L.ws && !L.retry) liveStart(L);
    else if (!want && (L.ws || L.retry)) liveStop(L);
    if (want && L.lostAt) {                                           // a lost stream that stays away
      liveNote(L, now - L.lostAt > LIVE_NOTE_MS);
      if (now - L.lostAt > LIVE_GIVEUP_MS && L.cur) liveFadeOut(L);
    }
  }
}
setInterval(() => { try { if (lives.size) syncLive(); } catch (e) { console.warn('[ny] home:', e); } }, 2000);
const inView = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
function mountLive(box) {
  if (!liveIO && typeof IntersectionObserver !== 'undefined') {
    liveIO = new IntersectionObserver((es) => {
      for (const en of es) { const L = lives.get(en.target.dataset.homeCam); if (L && L.tile === en.target) L.seen = en.isIntersecting; }
      syncLive();
    }, { threshold: 0.15 });
  }
  const here = new Set();
  for (const t of box.querySelectorAll('.h-still[data-home-cam]')) {
    const L = liveOf(t.dataset.homeCam); here.add(L.base);
    if (L.tile !== t) {
      if (L.tile) liveIO?.unobserve(L.tile);
      L.tile = t; L.seen = !liveIO || inView(t);                     // the observer keeps it up to date from here
      let ref = t.querySelector(':scope>img');                        // img, then the connecting video, the shown one on top
      for (const v of [L.next, L.cur]) if (v) { if (ref) ref.after(v); else t.prepend(v); ref = v; }
      liveIO?.observe(t);
    }
  }
  for (const [b, L] of lives) if (!here.has(b)) { liveStop(L); if (L.tile) liveIO?.unobserve(L.tile); liveFree(L.cur); lives.delete(b); }
  syncLive();
}
document.addEventListener('visibilitychange', () => { try { syncLive(); } catch (e) { console.warn('[ny] home:', e); } });
document.addEventListener('pointerdown', () => {
  if (!liveBlocked) return; liveBlocked = false;
  for (const L of lives.values()) for (const v of [L.cur, L.next]) v?.play().catch(() => {});
}, { capture: true, passive: true });

// ---------- 5–7: Scener | Sikkerhed · Rum (compact tiles in .cg-tiles; Styring data) ----------
function tile({ attrs = '', cls = '', icon, name, sub = '', disc = '', disabled = false }) {
  const tag = attrs ? 'button' : 'div';
  return `<${tag} class="cg-tile h-tile ${cls}" ${attrs}${tag === 'button' && disabled ? ' disabled' : ''}><span class="cg-disc ${disc}">${icon}</span><span class="cg-tile-t"><b>${esc(name)}</b>${sub ? `<small>${sub}</small>` : ''}</span></${tag}>`;
}
const head = (title, more = '') => `<div class="cg-sec-h"><h2>${title}</h2>${more}</div>`;
const moreBtn = (attrs, label) => `<button class="cg-more" type="button" ${attrs}>${label}${IC.chev}</button>`;
// a scene's name without its room ("Indgang Indgang lav belysning" in Indgang/fordør -> "Lav belysning")
function sceneName(name, area) {
  const words = String(area || '').toLowerCase().split(/[\s/]+/).filter(Boolean);
  const full = String(name || '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();   // "Mellemgang_50" -> "Mellemgang 50" (a word break, never mid-word)
  let n = full;
  for (let k = 0; k < 3; k++) {
    const w = n.split(/\s+/)[0]?.toLowerCase();
    if (w && n.includes(' ') && words.some((a) => a === w || (a.length > 3 && w.startsWith(a.slice(0, -1))))) n = n.slice(n.indexOf(' ') + 1).trim(); else break;
  }
  return n.length < 3 || /^\d+$/.test(n) ? full : cap(n);
}
// a scene's state line: its room (unless the name says it) and the time it was used today – the time is the first thing a
// narrow tile drops (home.css .h-at), the second part of a combined room ("Indgang/fordør") the next (.h-a2)
function sceneSub(name, area, at) {
  const a = String(area || ''); const has = a && name.toLowerCase().includes(a.split('/')[0].trim().toLowerCase());
  const k = a.indexOf('/');
  const room = !a || has ? '' : k > 0 ? `${esc(a.slice(0, k))}<span class="h-a2">/<wbr>${esc(a.slice(k + 1))}</span>` : esc(a);
  if (!at) return room;
  return room ? `${room}<span class="h-at"> · ${hhmm(at)}</span>` : `Kl. ${hhmm(at)}`;   // alone, the time stays (it is all there is)
}
function renderHouse() {
  const quick = $('#cgQuick'); const secu = $('#cgSecu'); const rooms = $('#cgRooms'); const duo = $('#cgDuo');
  if (!quick || !secu || !rooms) return;
  if (holding) { pendingDraw = true; return; }
  const o = S.settings?.overview || {};
  const styring = haOk() && toolShown('styring');
  const ctl = canControl();
  const p = PG.styring; const areas = areasOf();
  const ents = allEnts();
  const L = lit(); const lightsOn = L?.on ?? 0;              // THE count (the Lys chip, Styring, the palette say the same)
  const wait = p?.err && !p.data ? `<p class="cg-quiet">Kunne ikke hente huset: ${esc(p.err)}</p>` : '<p class="cg-quiet">Henter huset …</p>';

  // 7 · Sikkerhed first (its size decides how many scenes sit beside it): the alarm + every lock
  // (green when safe, red when not; the engine asks before it acts: data-confirm)
  const alarmOk = haOk() && panel('home') && ent(o.alarm);
  const ls = styring ? locks().sort((x, y) => (isBad(x.s) ? 0 : 1) - (isBad(y.s) ? 0 : 1)) : [];
  const sec = [];
  if (alarmOk) {
    const a = st(o.alarm);
    sec.push(tile({ attrs: toolShown('leave') ? 'data-view="leave"' : '', icon: IC.shield, name: 'Alarm', sub: esc(ALARM_DA[a] || a),
      cls: a === 'triggered' ? 'warn c-alert' : 'c-safe', disc: a === 'triggered' || /^armed/.test(a) ? 'on' : '' }));
  }
  for (const e of ls) {
    const dead = e.s === 'unavailable' || e.s === 'unknown';
    const bad = isBad(e.s);
    const op = e.s === 'locked' ? 'unlock' : 'lock';
    sec.push(tile({ attrs: `data-hc-op="${op}" data-id="${esc(e.id)}" data-name="${esc(e.name)}" data-confirm aria-label="${esc(`${e.name}: ${LOCK_DA[e.s] || e.s}. ${op === 'lock' ? 'Lås' : 'Lås op'}`)}"`,
      cls: dead ? 'dead' : bad ? 'warn c-alert' : 'c-safe', disc: dead ? '' : 'on', icon: bad ? IC.unlock : TI.lock, name: e.name,
      sub: dots([esc(dead ? 'Ikke tilgængelig' : LOCK_DA[e.s] || e.s), e.area && e.name.length <= 6 && !e.name.includes(e.area) ? esc(e.area) : '']), disabled: !ctl || dead }));   // the room only for a short, generic name ("Dør · Bryggers") – a two-line state, not three
  }

  // 5 · Scener: Sluk alt lys, Forlad huset, the scenes used most recently (a scene's state is the time it was last activated).
  // Beside Sikkerhed the two sets hold the SAME number of tiles (equal rows, equal height – D15.5); alone: one full set of six.
  const q = [];
  const fixed = (styring ? 1 : 0) + (haOk() && toolShown('leave') ? 1 : 0);
  const want = Math.min(6, Math.max(sec.length ? sec.length - fixed : 4, sec.length ? 0 : 4));
  if (styring) {
    q.push(tile({ attrs: 'data-hc-alloff="" aria-label="Sluk alt lys i huset"', cls: 'c-light', icon: IC.power, name: 'Sluk alt lys',
      disc: lightsOn ? 'on' : '', sub: lightsOn ? `${nf(lightsOn)} lys tændt` : 'Alt er slukket', disabled: !ctl || !lightsOn }));
  }
  if (haOk() && toolShown('leave')) q.push(tile({ attrs: 'data-view="leave"', cls: 'c-safe', icon: IC.leave, name: 'Forlad huset', sub: 'Tjek før I går', disc: 'on' }));
  if (styring) {
    const scenes = ents.filter((e) => e.id.startsWith('scene.')).map((e) => ({ ...e, at: Date.parse(e.s) })).filter((e) => Number.isFinite(e.at))
      .sort((x, y) => y.at - x.at).slice(0, want);
    for (const sc of scenes) {
      const today = new Date(sc.at).toDateString() === new Date().toDateString();
      const nm = sceneName(sc.name, sc.area);
      q.push(tile({ attrs: `data-hc-op="activate" data-id="${esc(sc.id)}" data-name="${esc(sc.name)}"`, cls: 'c-media h-scene', icon: TI.scene, name: nm,
        sub: sceneSub(nm, sc.area, today ? sc.at : 0), disc: 'on', disabled: !ctl }));
    }
  } else if (haOk()) {                    // the family without Styring: the engine's scene list ([data-pg-scene] runs through the engine's click chain)
    for (const s of (sceneState.list || []).slice(0, Math.max(want, 2))) {
      q.push(tile({ attrs: `data-pg-scene="${esc(s.id)}" data-name="${esc(s.name)}"`, cls: 'c-media', icon: TI.scene, name: s.name, sub: esc(s.area || ''), disc: 'on', disabled: !canControl() }));
    }
  }
  if (q.length) { setHtml(quick, `${head('Scener')}<div class="cg-tiles">${q.join('')}</div>`); quick.hidden = false; } else { quick.hidden = true; setHtml(quick, ''); }
  if (sec.length) { setHtml(secu, `${head('Sikkerhed')}<div class="cg-tiles">${sec.join('')}</div>`); secu.hidden = false; } else { secu.hidden = true; setHtml(secu, ''); }
  // a pair only when both sides have the same number of rows two across (the narrowest a side gets); otherwise one under the other
  const pair = q.length && sec.length && Math.ceil(q.length / 2) === Math.ceil(sec.length / 2);
  if (duo) { duo.classList.toggle('cg-pair', !!pair); duo.classList.toggle('h-stack', !pair); }

  // 6 · Rum: compact tiles – lamp disc (a button that turns the room's light off when it is on) · name · "3 lys · 22,3°";
  // the tile opens the room in Styring. The tile rows pick the count per row that leaves no hole (base.css .cg-tiles).
  if (styring) {
    const tm = temps(); const lr = new Map((L?.rooms || []).map((r) => [r.id, r]));
    const list = areas.map((a, i) => {
      const r = lr.get(a.id) || { on: 0, total: 0 };
      const t = tm.get(a.name) || {};
      return { id: a.id, name: a.name, i, lights: r.total, on: r.on, t: t.t };
    }).filter((r) => r.lights || r.t != null);
    const room = (r) => {
      const sub = [r.on ? `${r.on} lys` : r.lights ? 'Slukket' : '', r.t != null ? deg(r.t) : ''].filter(Boolean).join(' · ');
      const lamp = r.on && ctl
        ? `<button type="button" class="cg-disc on h-room-l" data-hc-alloff="${esc(r.id)}" aria-label="Sluk lyset i ${esc(r.name)}">${TI.light}</button>`
        : `<span class="cg-disc" aria-hidden="true">${r.lights ? TI.light : IC.thermo}</span>`;
      return `<div class="cg-tile h-room ${r.lights ? 'c-light' : 'c-heat'} ${r.on ? 'on' : ''}"><button type="button" class="cg-tile-hit" data-view="styring" data-home-room="${esc(r.id)}" data-home-room-name="${esc(r.name)}" aria-label="${esc(`${r.name}: ${sub}`)}"></button>${lamp}<span class="cg-tile-t"><b>${esc(r.name).replace(/\//g, '/<wbr>')}</b>${sub ? `<small>${dots(sub.split(' · '))}</small>` : ''}</span></div>`;
    };
    setHtml(rooms, p?.data ? (list.length ? `<div class="cg-tiles h-even">${list.map(room).join('')}</div>` : '') : wait);
    roomsOk = !p?.data || !!list.length;
  } else { roomsOk = false; setHtml(rooms, ''); }
  drawSwitch();
}

// ---------- 6 · Strømpris | Rum | Forbrug – one section, one page at a time (user 2026-11-11: "RUM området … en skifte del hvor den
// viser Strømpris på første siden også rum og evt andet"). The iOS segmented control in the head, a sideways swipe on touch; the
// price is the first page, and the section goes back to it when nobody has touched the screen for 3 minutes (the wall Kiosk).
// Each fact lives on one page: the price here (the Energi chip keeps the power), the room tiles here, today's kWh here.
// The five views as buttons with a coloured icon (owner 2026-11-18 on the phone: the text row ran into itself – "Det skal nok
// bare være knapper med ikoner"). short = the word on the button, label = the full name for screen readers.
const swIc = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const SW = [
  { key: 'price', label: 'Strømpris', short: 'Strømpris', color: '#f2a007', ic: swIc('<path d="M13.2 3.4 5.6 13.6h5.6l-1 7 7.8-10.4h-5.6Z"/>'), more: ['data-price', 'Alle timer'] },
  { key: 'rooms', label: 'Rum', short: 'Rum', color: '#6366f1', ic: swIc('<path d="M5.5 11V8.4a2.9 2.9 0 0 1 2.9-2.9h7.2a2.9 2.9 0 0 1 2.9 2.9V11"/><path d="M3.6 13.2a2 2 0 1 1 4 0v2h8.8v-2a2 2 0 1 1 4 0v4.6H3.6Z"/><path d="M6.4 17.8v1.7M17.6 17.8v1.7"/>'), more: ['data-view="styring"', 'Styring'] },
  { key: 'heat', label: 'Varme', short: 'Varme', color: '#ef4f3a', ic: swIc('<path d="M14.4 13.9V5.8a2.4 2.4 0 0 0-4.8 0v8.1a4.4 4.4 0 1 0 4.8 0Z"/><path d="M12 15.5V9"/><circle class="f" cx="12" cy="17.4" r="1.8"/>'), more: ['data-view="heat"', 'Varme'] },
  { key: 'use', label: 'Elforbrug', short: 'Elforbrug', color: '#16a974', ic: swIc('<path d="M5.5 20v-6M12 20V5M18.5 20v-10"/>'), more: ['data-view="energy"', 'Energi'] },
  { key: 'heatuse', label: 'Varmeforbrug', short: 'Fjernvarme', color: '#0f9fc2', ic: swIc('<path d="M12 3.4c.6 3.2 5.6 5.6 5.6 10.6a5.6 5.6 0 0 1-11.2 0c0-2.1 1-3.6 2.3-4.8.2 1.6 1 2.6 2 3 .1-3 0-5.9 1.3-8.8Z"/>'), more: ['data-view="heat"', 'Varme'] },
];
const SW_IDLE = 180_000;
let swCur = 'price'; let swDir = 0; let lastAct = Date.now(); let roomsOk = false;
const hh2 = (t) => String(new Date(t).getHours()).padStart(2, '0');
const paneId = (k) => (k === 'rooms' ? 'cgRooms' : `cgSwP-${k}`);
const HIC = {
  flame: '<svg viewBox="0 0 24 24"><path d="M12 21a6 6 0 0 0 6-6c0-4-3-6-4-9-2 2-2 4-2 5-1-1-2-2-2-4-2 2-4 5-4 8a6 6 0 0 0 6 6Z"/></svg>',
  floor: '<svg viewBox="0 0 24 24"><path d="M4 19h16M7 15c0-2 2-2 2-4s-2-2-2-4M12 15c0-2 2-2 2-4s-2-2-2-4M17 15c0-2 2-2 2-4s-2-2-2-4"/></svg>',
  ac: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="9" rx="2"/><path d="M6.5 10.5h11M8 17.5l-1 2M12 17.5v2M16 17.5l1 2"/></svg>',
};
// THE price now = the price sensor's own state: the current quarter, the figure Home Assistant's price card shows on Overblik.
// allPrices() averages the quarters per hour (the bars), which is not "now" – Energi, the Elpris sheet and Overblik say the same.
function priceNow() {
  const id = S.settings?.overview?.price; const e = ent(id); const v = e ? num(id) : null;
  if (v == null) return null;
  const n = Date.now();
  const q = (e.a?.prices || []).map((p) => ({ t: Date.parse(p.start), end: Date.parse(p.end) })).find((p) => n >= p.t && n < p.end);
  return { price: v, t: q ? q.t : null, end: q ? q.end : null };
}
function nowSlot(ps) { const n = Date.now(); return ps.findIndex((p) => n >= p.t && n < p.end); }
function priceOk() { return !isFamily() && panel('energy') && nowSlot(allPrices()) >= 0; }
function useOk() {
  if (isFamily() || !panel('energy') || !toolShown('energy')) return false;
  const c = PG.energy?.data?.curve; return !PG.energy?.data || !!(c && !c.error);
}
function heatOk() {
  if (!haOk() || !toolShown('heat')) return false;
  const g = heatGroups(); return !g || g.therm.length + g.ac.length > 0;
}
function heatUseOk() {
  if (isFamily() || !haOk() || !toolShown('heat')) return false;
  const d = PG.heat?.data; return !d || !!(d.cfg?.usage?.district?.today && d.hours?.rows);
}
const SW_OK = { price: () => priceOk(), rooms: () => roomsOk, heat: () => heatOk(), use: () => useOk(), heatuse: () => heatUseOk() };
function swKeys() { return SW.filter((p) => SW_OK[p.key]()).map((p) => p.key); }
const facts = (rows) => `<dl class="h-facts">${rows.filter(Boolean).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
const legend = (rows) => `<div class="h-leg" aria-hidden="true">${rows.map(([c, t]) => `<span><i class="${c}"></i>${t}</span>`).join('')}</div>`;

// Strømpris: the price now (the Elpris sheet's figure and level word), what comes, and the hours ahead as bars
// (white = now, tint = the cheapest 3 hours, muted red = the dearest – the sheet's colours). The plate opens the sheet.
function priceHtml() {
  const ps = allPrices(); const i0 = nowSlot(ps); const cur = ps[i0]; if (!cur) return '';
  const now = Date.now(); const today = new Date(now).toDateString();
  const pn = priceNow(); const nowP = pn ? pn.price : cur.price;               // this quarter (the bars are hours)
  const nowW = pn?.t != null ? `${hhmm(pn.t)}–${hhmm(pn.end)}` : `${hh2(cur.t)}–${hh2(cur.end)}`;
  const avg = ps.reduce((a, p) => a + p.price, 0) / ps.length;                 // the sheet's rule (engine openPrice level())
  const lvl = nowP <= avg * 0.8 ? 'Billig' : nowP >= avg * 1.25 ? 'Dyr' : 'Normal';
  const next = ps[i0 + 1]?.t === cur.end ? ps[i0 + 1] : null;
  const ahead = ps.slice(i0 + 1);
  const dear = ahead.length ? ahead.reduce((a, p) => (p.price > a.price ? p : a)) : null;
  const run = cheapestRun(ps, 3);
  const tmw = new Date(now + 86400e3).toDateString();
  const tom = ps.filter((p) => new Date(p.t).toDateString() === tmw);
  const when = (t, e) => `${new Date(t).toDateString() === today ? '' : 'i morgen '}kl. ${hh2(t)}–${hh2(e)}`;
  const rows = [
    next ? ['Næste time', `${kr2(next.price)} kr ${next.price < cur.price ? '↓' : next.price > cur.price ? '↑' : '→'}`] : null,
    run ? ['Billigste 3 timer', `${when(run.t, run.end)} · ${kr2(run.avg)} kr`] : null,
    dear && dear.price > cur.price ? ['Dyreste time', `${when(dear.t, dear.end)} · ${kr2(dear.price)} kr`] : null,
    ['I morgen', tom.length ? `gns. ${kr2(tom.reduce((a, p) => a + p.price, 0) / tom.length)} kr` : new Date().getHours() < 13 ? 'Kommer ca. kl. 13' : 'Ikke kommet endnu'],
  ];
  // the bars: two hours back, then every known hour ahead – at least 24 when the data reaches that far back
  let s0 = Math.max(0, i0 - 2); if (ps.length - s0 < 24) s0 = Math.max(0, ps.length - 24);
  const win = ps.slice(s0);
  const max = Math.max(0.01, ...win.map((p) => p.price));
  const cols = win.map((p, k) => {
    const past = p.end <= now; const isCur = p === cur; const h = new Date(p.t).getHours();
    const cheap = !!run && p.t >= run.t && p.end <= run.end;
    const exp = !cheap && !isCur && !past && p.price >= max * 0.84;
    const day = k > 0 && h === 0;
    const tip = `${new Date(p.t).toDateString() === today ? 'I dag' : 'I morgen'} kl. ${hh2(p.t)}–${hh2(p.end)}: ${kr2(p.price)} kr/kWh${cheap ? ' · billigste 3 timer' : ''}`;
    const cls = [isCur && 'cur', past && 'past', cheap && 'cheap', exp && 'exp'].filter(Boolean).join(' ');
    return `<div class="h-col${day ? ' day' : ''}" data-tip="${esc(tip)}"><i class="${cls}" style="height:${Math.max(3, (Math.max(0, p.price) / max) * 100).toFixed(1)}%"></i>${h % 3 === 0 ? `<u class="${h % 6 ? 'h3' : ''}">${hh2(p.t)}</u>` : ''}${day ? '<em>I morgen</em>' : ''}</div>`;
  }).join('');
  return `<div class="cg-plate h-pane" data-price aria-label="${esc(`Elpris lige nu ${kr2(nowP)} kr/kWh, ${lvl.toLowerCase()}`)}">
    <div class="h-pane-l"><small class="h-k">Lige nu · kl. ${nowW}</small>
      <div class="h-fig-row"><b class="h-fig">${kr2(nowP)}<i>kr/kWh</i></b><span class="h-lvl ${lvl.toLowerCase()}">${lvl}</span></div>${facts(rows)}</div>
    <div class="h-pane-c"><div class="h-cols">${cols}</div>${legend([['cur', 'Nu'], ['cheap', 'Billigste 3 timer'], ['exp', 'Dyreste timer']])}</div>
  </div>`;
}

// Forbrug: the house's kWh today against yesterday at the same time, and hour by hour (the Energi page's data, /api/x/energy).
function useHtml() {
  const p = PG.energy; const d = p?.data;
  if (!d) return `<p class="cg-quiet">${p?.err ? `Kunne ikke hente forbruget: ${esc(p.err)}` : 'Henter forbruget …'}</p>`;
  const c = d.curve; if (!c || c.error) return '';
  const nowH = new Date().getHours();
  const diff = c.todaySoFar - c.yesterdaySame;
  const peak = c.today.reduce((b, v, h) => (v != null && h <= nowH && (b < 0 || v > c.today[b]) ? h : b), -1);
  const max = Math.max(0.1, ...c.today.map((v) => v || 0), ...c.yesterday.map((v) => v || 0));
  const pc = (v) => `${Math.max(v > 0 ? 2 : 0, (v / max) * 100).toFixed(1)}%`;
  const rows = [
    Number.isFinite(c.yesterdaySame) ? ['I går til samme tid', `${nf(c.yesterdaySame, 1)} kWh`] : null,
    Number.isFinite(c.yesterdayTotal) ? ['Hele i går', `${nf(c.yesterdayTotal, 1)} kWh`] : null,
    peak >= 0 ? ['Mest i dag', `kl. ${String(peak).padStart(2, '0')} · ${nf(c.today[peak], 1)} kWh`] : null,
    d.houseMonth != null ? ['Denne måned', `${nf(d.houseMonth, 0)} kWh`] : null,
  ];
  const cols = Array.from({ length: 24 }, (_, h) => {
    const t = c.today[h]; const y = c.yesterday[h];
    const tip = `kl. ${String(h).padStart(2, '0')}: i dag ${t == null || h > nowH ? '–' : `${nf(t, 2)} kWh`} · i går ${y == null ? '–' : `${nf(y, 2)} kWh`}`;
    return `<div class="h-col${h === nowH ? ' now' : ''}" data-tip="${esc(tip)}">${y != null ? `<i class="y" style="height:${pc(y)}"></i>` : ''}${t != null && h <= nowH ? `<i class="t${h === nowH ? ' cur' : ''}" style="height:${pc(t)}"></i>` : ''}${h % 3 === 0 ? `<u class="${h % 6 ? 'h3' : ''}">${String(h).padStart(2, '0')}</u>` : ''}</div>`;
  }).join('');
  const sub = Number.isFinite(diff) ? `<span class="h-lvl plain ${Math.abs(diff) < 0.05 ? '' : diff > 0 ? 'up' : 'down'}">${Math.abs(diff) < 0.05 ? 'Som i går' : `${nf(Math.abs(diff), 1)} kWh ${diff > 0 ? 'mere' : 'mindre'} end i går`}</span>` : '';
  return `<div class="cg-plate h-pane" data-view="energy" aria-label="${esc(`Forbrug i dag ${nf(c.todaySoFar, 1)} kWh`)}">
    <div class="h-pane-l"><small class="h-k">I dag indtil nu</small>
      <div class="h-fig-row"><b class="h-fig">${nf(c.todaySoFar, 1)}<i>kWh</i></b>${sub}</div>${facts(rows)}</div>
    <div class="h-pane-c h-use"><div class="h-cols">${cols}</div>${legend([['t', 'I dag'], ['y', 'I går']])}</div>
  </div>`;
}

// Varmeforbrug (user 2026-11-17 "varmeforbrug på forsiden på en måde som energi"): the district heating's kWh today against
// yesterday at the same time, the facts, and hour by hour today vs yesterday – the Elforbrug pane's form, the Varme page's data
// (/api/x/heat: heat.usage.district + the hourly statistics). The hour running now = today's meter minus the finished hours.
function heatUseHtml() {
  const p = PG.heat; const d = p?.data;
  if (!d) return `<p class="cg-quiet">${p?.err ? `Kunne ikke hente varmeforbruget: ${esc(p.err)}` : 'Henter varmeforbruget …'}</p>`;
  const D = d.cfg?.usage?.district || {}; const H = d.hours || {};
  const v = (id) => { const e = id && d.states?.[id]; const x = e ? Number(e.s) : NaN; return Number.isFinite(x) ? x : null; };
  const today = v(D.today); if (today == null) return '';
  const nowH = new Date().getHours(); const frac = (new Date().getMinutes() + new Date().getSeconds() / 60) / 60;
  const hourOf = (r) => new Date(r.t).getHours();
  const T = Array(24).fill(null); const Y = Array(24).fill(null);
  for (const r of H.rows || []) { const h = hourOf(r); if (h < nowH) T[h] = (r.rad || 0) + (r.water || 0); }
  T[nowH] = Math.max(0, today - T.reduce((a, x) => a + (x || 0), 0));
  for (const r of H.yRows || []) Y[hourOf(r)] = (r.rad || 0) + (r.water || 0);
  const haveY = Y.some((x) => x != null);
  const ySame = haveY ? Y.slice(0, nowH).reduce((a, x) => a + (x || 0), 0) + (Y[nowH] || 0) * frac : null;
  const yTotal = haveY ? Y.reduce((a, x) => a + (x || 0), 0) : null;
  const diff = ySame != null ? today - ySame : null;
  const peak = T.reduce((b, x, h) => (x != null && h < nowH && (b < 0 || x > T[b]) ? h : b), -1);
  const kw = v(D.power); const mo = v(D.month); const cm = v(D.costMonth); const pr = v(D.price); const fl = v(D.flow); const rt = v(D.ret);
  const rows = [
    ySame != null ? ['I går til samme tid', `${nf(ySame, 1)} kWh`] : null,
    yTotal != null ? ['Hele i går', `${nf(yTotal, 0)} kWh`] : null,
    peak >= 0 ? ['Mest i dag', `kl. ${String(peak).padStart(2, '0')} · ${nf(T[peak], 1)} kWh`] : null,
    mo != null ? ['Denne måned', `${nf(mo, 0)} kWh${cm != null ? ` · ${nf(cm, 0)} kr` : ''}`] : null,
    kw != null ? ['Lige nu', `${nf(kw, 1)} kW${fl != null && rt != null ? ` · Δ ${nf(fl - rt, 0)}°` : ''}`] : null,
  ];
  const max = Math.max(0.1, ...T.map((x) => x || 0), ...Y.map((x) => x || 0));
  const pc = (x) => `${Math.max(x > 0 ? 2 : 0, (x / max) * 100).toFixed(1)}%`;
  const cols = Array.from({ length: 24 }, (_, h) => {
    const t = T[h]; const y = Y[h];
    const tip = `kl. ${String(h).padStart(2, '0')}: i dag ${t == null || h > nowH ? '–' : `${nf(t, 1)} kWh${h === nowH ? ' (i gang)' : ''}`} · i går ${y == null ? '–' : `${nf(y, 1)} kWh`}`;
    return `<div class="h-col${h === nowH ? ' now' : ''}" data-tip="${esc(tip)}">${y != null ? `<i class="y" style="height:${pc(y)}"></i>` : ''}${t != null && h <= nowH ? `<i class="t${h === nowH ? ' cur' : ''}" style="height:${pc(t)}"></i>` : ''}${h % 3 === 0 ? `<u class="${h % 6 ? 'h3' : ''}">${String(h).padStart(2, '0')}</u>` : ''}</div>`;
  }).join('');
  const sub = diff != null ? `<span class="h-lvl plain ${Math.abs(diff) < 0.5 ? '' : diff > 0 ? 'up' : 'down'}">${Math.abs(diff) < 0.5 ? 'Som i går' : `${nf(Math.abs(diff), 1)} kWh ${diff > 0 ? 'mere' : 'mindre'} end i går`}</span>` : '';
  return `<div class="cg-plate h-pane h-heatuse" data-view="heat" aria-label="${esc(`Varmeforbrug i dag ${nf(today, 1)} kWh`)}">
    <div class="h-pane-l"><small class="h-k">Fjernvarme i dag${pr != null ? ` · ca. ${nf(today * pr, 0)} kr` : ''}</small>
      <div class="h-fig-row"><b class="h-fig">${nf(today, 1)}<i>kWh</i></b>${sub}</div>${facts(rows)}</div>
    <div class="h-pane-c h-use"><div class="h-cols">${cols}</div>${legend([['t', 'I dag'], ['y', 'I går']])}</div>
  </div>`;
}

// Varme: the thermostats (room thermostats + floor circuits) and the AC units (the Qlima heat pumps) as compact tiles (user
// 2026-11-11: "Varme kan også komme der i … tilpasse kortene så de kan være der … Termostater og AC"). The Varme page's data
// (/api/x/heat) and words; a tile = the state disc (flame while heating, white tile), the name, "Varmer til 22°" / "Hviler · mål
// 22°" / "Slukket", the temperature now at the right. A tap opens Varme – the controls live there, never a stray tap here.
const ACT_DA = { heating: 'Varmer', cooling: 'Køler', idle: 'Hviler', drying: 'Affugter', fan: 'Blæser' };
const tg = (t) => `${nf(t, Number.isInteger(t) ? 0 : 1)}°`;
function heatGroups() {
  const d = PG.heat?.data; if (!d) return null;
  const cfg = d.cfg || {};
  const now = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) || Number(v) === 0 ? '' : `<span class="cg-tile-v">${nf(Number(v), 1)}<i>°</i></span>`);
  // narrow (home.css): the temperature moves into the disc, as Apple Home's climate tiles – the name and its state keep the width
  const inDisc = (v) => (now(v) ? `<b class="h-dt">${nf(Number(v), 1)}</b>` : '');
  // a tile opens its control sheet (heatPop); an AC unit's disc is its power switch (the engine's data-ht-opt: off ↔ heat)
  const ctl = canControl();
  const tile = ({ id, name, sub, icon, on, off, cur, pw = null }) => {
    const label = `${name}: ${now(cur) ? `${nf(Number(cur), 1)}°, ` : ''}${sub}`;
    const disc = pw && ctl
      ? `<button type="button" class="cg-disc ${on ? 'on' : ''} h-clim-pw" data-ht-opt="${esc(id)}" data-v="${pw}" aria-label="${esc(`${pw === 'off' ? 'Sluk' : 'Tænd'} ${name}`)}">${icon}</button>`
      : `<span class="cg-disc ${on ? 'on' : ''}" aria-hidden="true">${icon}${pw ? '' : inDisc(cur)}</span>`;
    // narrow (home.css): an AC unit's disc is its switch, so its temperature joins the state line (.h-st) – a figure at the
    // right squeezed "Garagen" into "Garage" + "n"
    const st2 = pw && now(cur) ? `<span class="h-st">${nf(Number(cur), 1)}°</span>` : '';
    return `<div class="cg-tile h-tile h-clim c-heat ${pw ? 'h-ac' : ''} ${on ? 'on' : ''} ${off ? 'is-off' : ''}"><button type="button" class="cg-tile-hit" data-home-heat="${esc(id)}" aria-haspopup="dialog" aria-label="${esc(label)}"></button>${disc}<span class="cg-tile-t"><b>${esc(name)}</b><small>${dots(esc(sub).split(' · ')).replace(/<\/span>$/, `${st2}</span>`)}</small></span>${now(cur)}</div>`;
  };
  const say = (e, id, mode = '') => {
    const t = heatTarget(id); const a = e.action;
    if (e.s === 'off') return 'Slukket';
    if ((a === 'heating' || a === 'cooling') && t != null) return `${ACT_DA[a]} til ${tg(t)}`;
    return [mode || ACT_DA[a] || '', t != null ? `mål ${tg(t)}` : ''].filter(Boolean).join(' · ') || 'Til';
  };
  const therm = [
    ...(cfg.rooms || []).filter((id) => heatStateOf(id)).map((id) => {
      const e = heatStateOf(id); const heating = e.s !== 'off' && e.action === 'heating';
      return tile({ id, name: e.area || e.name || id, sub: say(e, id), icon: e.s === 'off' ? IC.power : heating ? HIC.flame : IC.thermo, on: heating, off: e.s === 'off', cur: e.cur });
    }),
    ...(cfg.floors || []).filter((f) => heatStateOf(f.entity)).map((f) => {
      const t = heatTarget(f.entity);
      return tile({ id: f.entity, name: f.name, sub: `Gulv${t != null ? ` · mål ${tg(t)}` : 'varme'}`, icon: HIC.floor, cur: heatStateOf(f.temp)?.s });
    }),
  ];
  const ac = (cfg.pumps || []).filter((x) => heatStateOf(x.entity)).map((x) => {
    const e = heatStateOf(x.entity); const off = e.s === 'off'; const busy = !off && (e.action === 'heating' || e.action === 'cooling');
    const name = String(e.area || e.name || x.entity).replace(/^Varmepumpe\s*/i, '');
    const canPw = (e.modes || []).includes('off') && (e.modes || []).includes('heat');
    return tile({ id: x.entity, name, sub: say(e, x.entity, HVAC_DA[e.s] || ''), icon: canPw ? IC.power : off ? IC.power : HIC.ac, on: !off, off, cur: e.cur, pw: canPw ? (off ? 'heat' : 'off') : null });
  });
  return { therm, ac };
}
// ---------- the control sheet of one thermostat / AC unit / floor circuit (user 2026-11-11: "Varme knapperne åbner en lille
// popup med styring af hver"): the temperature now, the target with − / +, the mode (Varme · Fra; the AC: Fra · Varme · Køl ·
// Auto), the AC's "Billigste varmekilde". The engine's own controls (data-ht-step / -opt / -tog, as on the Varme page: its
// pending target, its "Sendt" toast) in the engine's #modal; redrawn while open when the heat data or a target changes.
let heatPop = null;
function heatPopHtml(id) {
  const cfg = PG.heat?.data?.cfg || {}; const e = heatStateOf(id); const ctl = canControl();
  const pump = (cfg.pumps || []).find((x) => x.entity === id); const floor = (cfg.floors || []).find((f) => f.entity === id);
  if (!e) return '<div class="h-hpop"><p class="cg-quiet">Ingen data lige nu</p></div>';
  const name = floor ? floor.name : String(e.area || e.name || id).replace(/^Varmepumpe\s*/i, '');
  const kind = floor ? 'Gulvvarme' : pump ? 'AC' : 'Termostat';
  const off = !floor && e.s === 'off'; const t = heatTarget(id);
  const curV = floor ? heatStateOf(floor.temp)?.s : e.cur;
  const cur = curV != null && curV !== '' && Number.isFinite(Number(curV)) && Number(curV) !== 0 ? Number(curV) : null;
  const act = { heating: 'Varmer', cooling: 'Køler', idle: 'Hviler', drying: 'Affugter', fan: 'Blæser' }[e.action];
  const state = off ? 'Slukket' : floor ? 'Gulvvarme' : [HVAC_DA[e.s] && pump ? HVAC_DA[e.s] : '', act || ''].filter(Boolean).join(' · ');
  const modes = floor ? [] : (pump ? ['off', 'heat', 'cool', 'heat_cool'] : ['heat', 'off']).filter((m) => (e.modes || []).includes(m));
  const step = !off && t != null ? `<div class="h-hp-step"><button type="button" ${ctl ? `data-ht-step="${esc(id)}" data-d="-1"` : 'disabled'} aria-label="${esc(name)}: lavere">−</button>
    <b><span>${nf(t, Number.isInteger(t) ? 0 : 1)}<i>°</i></span><small>mål</small></b><button type="button" ${ctl ? `data-ht-step="${esc(id)}" data-d="1"` : 'disabled'} aria-label="${esc(name)}: højere">+</button></div>` : '';
  const seg = modes.length > 1 ? `<div class="cg-seg h-hp-modes" role="group" aria-label="Tilstand">${modes.map((m) => `<button type="button" class="${e.s === m ? 'on' : ''}" ${ctl && e.s !== m ? `data-ht-opt="${esc(id)}" data-v="${m}"` : 'disabled'} aria-pressed="${e.s === m}">${HVAC_DA[m] || m}</button>`).join('')}</div>` : '';
  const use = pump?.use && heatStateOf(pump.use) ? (() => { const on = heatStateOf(pump.use).s === 'on'; return `<button type="button" class="h-hp-tog ${on ? 'on' : ''}" ${ctl ? `data-ht-tog="${esc(pump.use)}" data-v="${on ? 0 : 1}"` : 'disabled'} role="switch" aria-checked="${on}"><span>Med i billigste varmekilde</span><i></i></button>`; })() : '';
  return `<div class="h-hpop" data-hp="${esc(id)}"><div class="h-hp-head"><span><small>${kind}</small><b>${esc(name)}</b></span><button type="button" class="icon-btn close-x" data-close aria-label="Luk">×</button></div>
    <div class="h-hp-now"><span class="h-hp-t">${cur != null ? `${nf(cur, 1)}°` : '–'}</span><span>${esc(state || 'Til')}${!off && t != null && !step ? ` · mål ${tg(t)}` : ''}</span></div>
    ${step}${seg}${use}${ctl ? '' : '<p class="cg-quiet">Du kan se, men ikke styre varmen</p>'}
    <button type="button" class="h-hp-more" data-view="heat">Åbn Varme${IC.chev}</button></div>`;
}
function openHeatPop(id) {
  const m = $('#modal'); const b = $('#modalBody'); if (!m || !b) return;
  heatPop = id; b._hp = heatPopHtml(id); b.innerHTML = b._hp; m.hidden = false;
  b.querySelector('.h-hp-step button, .h-hp-modes button, .h-hp-more')?.focus({ preventScroll: true });
}
function drawHeatPop() {
  if (!heatPop) return;
  const m = $('#modal'); const b = $('#modalBody');
  if (!m || m.hidden || !b?.querySelector(`.h-hpop[data-hp="${CSS.escape(heatPop)}"]`)) { heatPop = null; return; }
  const html = heatPopHtml(heatPop); if (b._hp === html) return;
  const f = document.activeElement; const key = f && b.contains(f) ? [...b.querySelectorAll('button')].indexOf(f) : -1;
  b._hp = html; b.innerHTML = html;
  if (key >= 0) b.querySelectorAll('button')[key]?.focus({ preventScroll: true });
}

function heatHtml() {
  const g = heatGroups(); const p = PG.heat;
  if (!g) return `<p class="cg-quiet">${p?.err ? `Kunne ikke hente varmen: ${esc(p.err)}` : 'Henter varmen …'}</p>`;
  const grp = (title, tiles) => (tiles.length ? `<div class="h-grp"><h3 class="h-grp-h">${title}</h3><div class="cg-tiles h-even">${tiles.join('')}</div></div>` : '');
  return grp('Termostater', g.therm) + grp('AC', g.ac);
}

// The views differ in height and fill in late (the price card, the charts), so the page under them jumped on every switch
// (owner 2026-11-18: "den hopper meget inden den loader det"). The box keeps its height until the new view has settled, and
// each view's last height is remembered per screen width, so it opens at the right size the next time too.
const SW_SETTLE = 600; const SW_LOADING = 6000;
const swHKey = (k) => `kr.swh.${k}.${Math.round(window.innerWidth / 40)}`;
const swHRead = (k) => { try { return Number(localStorage.getItem(swHKey(k))) || 0; } catch { return 0; } };
const swHSave = (k, h) => { try { localStorage.setItem(swHKey(k), String(Math.round(h))); } catch { /* private mode */ } };
let swObs = null; let swTimer = 0; let swShown = '';  let swSince = 0;
function swHold(k) {
  const pages = $('#cgSwPages'); if (!pages || k === swShown) return;
  pages.style.minHeight = `${Math.max(pages.offsetHeight, swHRead(k))}px`;
  swShown = k; swSince = Date.now();
}
function swSettled() {
  const pages = $('#cgSwPages'); const el = document.getElementById(paneId(swCur)); if (!pages || !el || el.hidden) return;
  const h = el.offsetHeight; const known = swHRead(swCur);
  // far shorter than last time: most likely still loading – wait for it before letting the page close up
  if (h < known * 0.6 && Date.now() - swSince < SW_LOADING) { clearTimeout(swTimer); swTimer = setTimeout(swSettled, SW_SETTLE); return; }
  if (h <= 0) return;
  swHSave(swCur, h);
  // scrolled so far down that closing up would drag the page (and the buttons under the finger) along: wait until the reader
  // has scrolled up to where it no longer shows
  const sc = document.scrollingElement; const less = pages.offsetHeight - h;
  if (sc && less > 0 && sc.scrollTop + sc.clientHeight > sc.scrollHeight - less) {
    window.addEventListener('scroll', () => { clearTimeout(swTimer); swTimer = setTimeout(swSettled, SW_SETTLE); }, { once: true, passive: true });
    return;
  }
  pages.style.minHeight = `${h}px`;
}
function swWatch() {
  const el = document.getElementById(paneId(swCur)); if (!el || typeof ResizeObserver === 'undefined') return;
  swObs ||= new ResizeObserver(() => { clearTimeout(swTimer); swTimer = setTimeout(swSettled, SW_SETTLE); });
  swObs.disconnect(); swObs.observe(el);
}
function drawSwitch() {
  const sec = $('#cgSwitch'); const headEl = $('#cgSwHead'); if (!sec || !headEl) return;
  const keys = swKeys();
  sec.hidden = !keys.length; if (!keys.length) return;
  if (!keys.includes(swCur) || (swCur !== keys[0] && Date.now() - lastAct > SW_IDLE)) { swCur = keys[0]; swDir = 0; }
  const cur = SW.find((p) => p.key === swCur);
  const tabs = keys.length > 1
    ? `<div class="h-sw-tabs" role="tablist" aria-label="Vis på forsiden" data-keys="${keys.join()}" style="--n:${keys.length}">${keys.map((k) => {
      const on = k === swCur; const t = SW.find((x) => x.key === k);
      return `<button type="button" role="tab" id="cgSwT-${k}" aria-controls="${paneId(k)}" aria-selected="${on}" aria-label="${t.label}" tabindex="${on ? 0 : -1}" class="h-sw-t${on ? ' on' : ''}" style="--ti:${t.color}" data-home-sw="${k}"><span class="h-sw-ic">${t.ic}</span><span class="h-sw-l">${t.short}</span></button>`;
    }).join('')}</div>`
    : `<h2 id="cgSwT-${swCur}">${cur.label}</h2>`;
  // the same buttons as before: only their state changes, so the row does not redraw under the finger
  const row = headEl.querySelector('.h-sw-tabs');
  if (row && row.dataset.keys === keys.join()) {
    for (const b of row.querySelectorAll('[data-home-sw]')) {
      const on = b.dataset.homeSw === swCur;
      b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    }
    const more = headEl.querySelector('.cg-more'); const html = moreBtn(cur.more[0], cur.more[1]);
    if (more && more.outerHTML !== html) more.outerHTML = html;
  } else setHtml(headEl, tabs + moreBtn(cur.more[0], cur.more[1]));
  swHold(swCur);
  for (const p of SW) {
    const el = document.getElementById(paneId(p.key)); if (!el) continue;
    const on = p.key === swCur;
    // the price: the house's own price card from Home Assistant (th-electricity-price-card – the one the classic page and HA's
    // front page show; user 2026-11-11: "den Graf jeg har i HA som også bruges i den gamle Kontrolrum"); the engine loads it once
    // and hydrates every [data-pricecard] box after render. Until it is defined (or when it can't be fetched) the page's own bars.
    if (on && p.key === 'price') {
      const card = priceCardReady();
      setHtml(el, card ? '<div class="cg-plate h-pane h-pane-pc"><div class="et-pc h-pc" data-pricecard></div></div>' : priceHtml());
      if (card) hydratePriceCard();
    }
    if (on && p.key === 'heat') { setHtml(el, heatHtml()); load('heat', '/api/x/heat', 30_000); }
    if (on && p.key === 'use') { setHtml(el, useHtml()); load('energy', '/api/x/energy', 120_000); }
    if (on && p.key === 'heatuse') { setHtml(el, heatUseHtml()); load('heat', '/api/x/heat', 60_000); }
    if (el.hidden !== on) continue;
    el.hidden = !on;
    if (on && swDir) { el.style.setProperty('--dir', String(swDir)); el.classList.remove('h-sw-in'); void el.offsetWidth; el.classList.add('h-sw-in'); }
  }
  swDir = 0;
  even();
  swWatch();
}
function swTo(k, dir) {
  if (k === swCur) return;
  const keys = swKeys(); if (!keys.includes(k)) return;
  swDir = dir ?? Math.sign(keys.indexOf(k) - keys.indexOf(swCur)); swCur = k; drawSwitch();
}
function swStep(d) { const keys = swKeys(); const j = keys.indexOf(swCur) + d; if (j >= 0 && j < keys.length) swTo(keys[j], d); return keys[j]; }

// ---------- one column count for a whole tile set (Rum, Server – SPEC D15.2, QA1 #8/#12) ----------
// base.css .cg-tiles gives the first rows fewer, wider tiles when the count does not divide (15 rooms at 1920: 4 + 5 + 6) – three
// tile widths and two tile layouts on one grid. Here every row has the same count: the most columns that fit (base.css's
// steps: 2 from 300 px, 3 from 600, 4 from 800, 5 from 1040, 6 from 1300 – one more when the tiles stay ≥ 190 px – smaller breaks "Badeværelse" mid-word) AND divide the
// count (15 → 5 × 3). When nothing between that and two fewer divides, the base rows are kept (no hole either way).
const STEPS = [[1300, 6], [1040, 5], [800, 4], [600, 3], [300, 2]];
function perFor(w, n) {
  const fit = (STEPS.find(([min]) => w >= min) || [0, 1])[1];
  const gap = 12; const most = Math.max(fit, Math.floor((w + gap) / (190 + gap)));
  for (let k = Math.min(most, fit + 1, n); k >= Math.max(2, fit - 2); k--) if (n % k === 0) return k;
  return 0;
}
function even() {
  for (const g of document.querySelectorAll('#homeView .cg-tiles.h-even')) {
    const n = g.children.length; const w = g.clientWidth;
    const k = w && n > 1 ? perFor(w, n) : 0;
    const v = k ? String(k) : '';
    const host = g.parentElement;           // the section (stable across setHtml) carries it: home.css [data-per] sets --per
    if (host && (host.dataset.per || '') !== v) { if (v) host.dataset.per = v; else delete host.dataset.per; }
  }
}
let evenObs = null;
function watchEven() {
  if (evenObs || typeof ResizeObserver === 'undefined') return;
  evenObs = new ResizeObserver(() => { try { even(); favPer(); } catch (e) { console.warn('[ny] home:', e); } });
  for (const id of ['cgRooms', 'cgSwP-heat', 'kpis', 'favorites']) { const el = document.getElementById(id); if (el) evenObs.observe(el); }
}

// ---------- 9: Server (X.kpis) – one row of compact tiles, each opens its page ----------
function server() {
  const sec = $('#cgServer'); const box = $('#kpis'); if (!sec || !box) return;
  if (!isAdminUser() || isFamily()) { sec.hidden = true; setHtml(box, ''); return; }
  const t = [];
  // the monitored services in words that add up ("44 oppe · 3 nede"); which ones are down is the attention list's (every one is there)
  // THE services count (cg.services(): oppe · advarer · nede · måles ikke – the parts add up to the total, as in the Tjenester menu)
  // the order pairs them on a phone (two across): Tjenester + Opdateringer (the state of it all), the two hosts (the server) + Home
  // Assistant (the tiles with the longest lines – one taller row, not two), Netværk + DNS
  const c = kit.services();
  t.push(tile({ attrs: c.down ? 'data-view="problems"' : 'data-nav="tjenester"', cls: 'c-server', disc: 'on', icon: I.grid, name: 'Tjenester',
    sub: dots((c.down || c.warn ? c.text.replace(/ · \d+ måles ikke$/, '') : `${c.up} oppe · ingen nede`).split(' · ')) }));   // the unmeasured: in the menu
  const upd = kit.updates().n;                                // THE count: the Opdateringer page's, the Drift menu's
  t.push(tile({ attrs: 'data-view="updates"', cls: `c-energy ${upd ? '' : 'h-quiet'}`, disc: upd ? 'on' : '', icon: IC.update, name: 'Opdateringer', sub: upd ? `${upd} klar` : 'Alt er nyt' }));
  if (haOk() && panel('server')) {
    const cpu = num(urId('cpu_usage')); const ram = num(urId('ram_usage'));
    t.push(tile({ attrs: 'data-open="unraid"', cls: 'c-server', disc: 'on', icon: I.server, name: serverName(),
      sub: dots([cpu != null ? `CPU ${nf(cpu, 0)} %` : '', ram != null ? `RAM ${nf(ram, 0)} %` : '']) || 'Unraid' }));
    t.push(tile({ attrs: 'data-open="home-assistant"', cls: 'c-water', disc: 'on', icon: I.ha, name: 'Home Assistant',
      sub: esc(S.ha.status?.version || 'Forbundet') }));
    t.push(tile({ attrs: 'data-open="unifi"', cls: 'c-people', disc: 'on', icon: I.wifi, name: 'Netværk', sub: `${nf(totalClients())} klienter` }));
    const prot = st(agId('protection', 'switch'));
    t.push(tile({ attrs: 'data-open="adguard"', cls: `c-safe ${prot === 'off' ? 'warn c-alert' : ''}`, disc: 'on', icon: I.shield, name: 'DNS',
      sub: prot === 'off' ? 'Beskyttelse fra' : num(agId('dns_queries_blocked_ratio')) != null ? `${nf(num(agId('dns_queries_blocked_ratio')), 1)} % blokeret` : 'AdGuard' }));
  } else if (S.ha?.status?.configured === false) {
    t.push(tile({ attrs: 'data-action="ha-settings"', cls: 'c-water', icon: I.ha, name: 'Home Assistant', sub: 'Ikke forbundet' }));
  }
  setHtml(box, `<div class="cg-tiles h-even">${t.join('')}</div>`);
  sec.hidden = false; even();
}

// ---------- 10: Favoritter – app icons as on a phone's home screen ----------
function apps() {
  const sec = $('#cgFavs'); const box = $('#cgApps'); if (!sec || !box) return;
  const ids = favIds();
  const empty = $('#favEmpty');
  // no favourites: no section (SPEC D15.4 – a heading over a tip pill is an empty section; how to add one is said under Tjenester)
  if (!ids.length) { setHtml(box, ''); sec.hidden = true; if (empty) empty.hidden = true; return; }
  sec.hidden = false; if (empty) empty.hidden = true;
  // the services' own cards with their figures and pictures (the engine patches them into #favorites with X.card); the family
  // has no service figures (base.css) and keeps the app icons below
  const cards = !isFamily();
  sec.classList.toggle('h-favcards', cards);
  const favs = $('#favorites'); if (favs) favs.hidden = !cards;
  if (cards) { setHtml(box, ''); favPer(); return; }
  setHtml(box, ids.map((id) => {
    const s = svcById(id); if (!s) return '';
    const state = statusOf(s).state;
    let ic;
    if (s.icon) ic = `<img src="${esc(/^(https?:)?\//.test(s.icon) ? s.icon : `/icons/${s.icon}`)}" alt="">`;
    else {
      const h = [...(s.name || '?')].reduce((a, ch) => a + ch.charCodeAt(0), 0);
      ic = `<span class="mono" style="background:${MONO[h % MONO.length]}">${esc((s.name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase())}</span>`;
    }
    return `<button type="button" class="cg-app" data-home-app="${esc(id)}" title="${esc(`${s.name} · ${statusOf(s).label || ''}`)}"><span class="cg-app-ic">${ic}</span>
      <span class="cg-app-n">${esc(s.name)}</span>${state === 'down' || state === 'warn' ? `<span class="cg-app-dot ${state}" aria-label="${state === 'down' ? 'nede' : 'advarsel'}"></span>` : ''}</button>`;
  }).join(''));
}

// cards per row: as many as fit at ≥ 330 px, then evened out over the rows (5 at three across = 3 + 2, never 3 + 1 + 1)
function favPer() {
  const box = $('#favorites'); if (!box || box.hidden) return;
  const n = box.querySelectorAll(':scope > .card').length; const w = box.clientWidth;
  if (!n || !w) return;
  const gap = parseFloat(getComputedStyle(box).columnGap) || 12;
  const fit = Math.max(1, Math.floor((w + gap) / (330 + gap)));
  const rows = Math.ceil(n / Math.min(n, fit)); const k = Math.ceil(n / rows); const per = String(k);
  // a short row goes FIRST (as .cg-tiles): 3 cards two across = the first card on the full width, then two – a lone LAST card
  // was the printer's picture as a wide, mostly empty box; the first (a poster shelf) uses the width to show more posters
  const first = n - (rows - 1) * k; const f = first < k ? String(first) : '';
  if ((box.dataset.first || '') !== f) { if (f) box.dataset.first = f; else delete box.dataset.first; }
  // the posters follow the card's width: about 3½ across a card, 88–124 px (one wide card gets the big ones, a phone the small)
  const pos = `${Math.round(Math.max(88, Math.min(124, (w - (k - 1) * gap) / k / 3.7)))}px`;
  if (box.dataset.per !== per) { box.dataset.per = per; box.style.setProperty('--per', per); }
  if (box.style.getPropertyValue('--fav-pos') !== pos) box.style.setProperty('--fav-pos', pos);
  favShelves(box);
}

// ---------- the favourites' poster shelves (user 2026-11-14 on Overseerr/Ombi: "så de roterer filmbillederne eller man kan
// swipe … så man ser dem, eller at det bare er de 3 nyeste") ----------
// A shelf shows whole posters only: as many as fit at ≥ 92 px, sized to fill the card exactly (no poster cut at the edge –
// the newest three in a card three across). It turns a page every 7 s (gently, only while it is on screen and nobody has
// touched it for 20 s), swipes and drags page by page (scroll snap), and its dots say where you are. Idempotent: the engine
// re-patches the cards when their data change, so the size, the dots and the listeners are put back on every call.
const SHELF_MIN = 92; const SHELF_GAP = 12; const SHELF_TURN = 7000; const SHELF_REST = 20000;
function favShelves(box) {
  for (const sh of box.querySelectorAll('.card .sv-shelf')) {
    const wrap = sh.parentElement; const w = wrap?.clientWidth || 0; if (!w) continue;
    const k = Math.max(1, Math.floor((w + SHELF_GAP) / (SHELF_MIN + SHELF_GAP)));
    const pos = `${Math.floor((w - (k - 1) * SHELF_GAP) / k)}px`;
    if (sh.style.getPropertyValue('--pos') !== pos) sh.style.setProperty('--pos', pos);
    sh.dataset.k = String(k);
    const n = sh.children.length; const pages = Math.ceil(n / k);
    let dots = wrap.nextElementSibling?.classList?.contains('h-shelf-dots') ? wrap.nextElementSibling : null;
    if (pages > 1) {
      if (!dots) { dots = document.createElement('div'); dots.className = 'h-shelf-dots'; dots.setAttribute('aria-hidden', 'true'); wrap.after(dots); }
      if (dots.children.length !== pages) dots.innerHTML = '<i></i>'.repeat(pages);
    } else if (dots) { dots.remove(); dots = null; }
    if (!sh._fav) {
      sh._fav = true;
      const rest = () => { sh._touched = Date.now(); };
      for (const ev of ['pointerdown', 'wheel', 'touchstart', 'pointerenter']) sh.addEventListener(ev, rest, { passive: true });
      sh.addEventListener('scroll', () => shelfDots(sh), { passive: true });
    }
    shelfDots(sh);
  }
}
const shelfStep = (sh) => (Number(sh.dataset.k) || 1) * ((parseFloat(sh.style.getPropertyValue('--pos')) || SHELF_MIN) + SHELF_GAP);
function shelfDots(sh) {
  const dots = sh.parentElement?.nextElementSibling; if (!dots?.classList?.contains('h-shelf-dots')) return;
  const page = Math.round(sh.scrollLeft / Math.max(1, shelfStep(sh)));
  [...dots.children].forEach((d, i) => d.classList.toggle('on', i === Math.min(page, dots.children.length - 1)));
}
setInterval(() => {
  try {
    if (document.hidden || !homeVisible()) return;
    for (const sh of document.querySelectorAll('#favorites .card .sv-shelf')) {
      if (sh.scrollWidth - sh.clientWidth < 4 || Date.now() - (sh._touched || 0) < SHELF_REST || sh.matches(':hover')) continue;
      const r = sh.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) continue;
      const end = sh.scrollLeft + sh.clientWidth >= sh.scrollWidth - 4;
      const reduce = matchMedia('(prefers-reduced-motion:reduce)').matches;
      sh.scrollTo({ left: end ? 0 : Math.min(sh.scrollWidth, Math.round(sh.scrollLeft / shelfStep(sh) + 1) * shelfStep(sh)), behavior: reduce ? 'auto' : 'smooth' });
    }
  } catch (e) { console.warn('[ny] home:', e); }
}, SHELF_TURN);

// ---------- 8: I dag – agenda | Vejr, and the car as ONE compact line (SPEC D14.8) ----------
// The agenda: an event in two calendars (Carl's and Dina's "Spejder" at 17.00) is one row with both names ("Carl, Dina") – the
// engine draws one row per calendar. Idempotent: the original name is kept on the row (the engine rewrites the rows when they change).
function mergeAgenda(ag) {
  const seen = new Map(); let n = 0;
  for (const r of ag.querySelectorAll('.ag-row')) {
    const who = r.querySelector('.ag-who');
    if (who && r.dataset.who == null) r.dataset.who = who.textContent.trim();
    const key = ['.ag-day-l', '.ag-time', '.ag-title'].map((q) => r.querySelector(q)?.textContent.trim() || '').join('|');
    const first = seen.get(key);
    if (first) { r.hidden = true; first.names.push(r.dataset.who || ''); } else { r.hidden = false; seen.set(key, { r, names: [r.dataset.who || ''] }); n++; }
  }
  for (const { r, names } of seen.values()) {
    const who = r.querySelector('.ag-who'); const ns = [...new Set(names.filter(Boolean))];
    // a shared first word is said once: "Skole Carl, Skole Dina" -> "Skole Carl, Dina"
    const pre = ns.length > 1 && ns.every((x) => x.includes(' ')) ? ns[0].split(' ')[0] : '';
    const txt = pre && ns.every((x) => x.split(' ')[0] === pre) ? `${pre} ${ns.map((x) => x.slice(pre.length + 1)).join(', ')}` : ns.join(', ');
    const node = who && [...who.childNodes].find((x) => x.nodeType === 3);
    if (node && node.textContent !== txt) node.textContent = txt;
  }
  return n;
}
// The car: name · state · battery · ONE finish time (the plan's end, in the app's dot format). A tap opens the engine's full
// car card under it (figures, the plan's timeline and its Smart / Nu / Fra control) – the same control, one tap further.
let carOpen = false;
function carLine(car) {
  const c = S.settings?.car || {};
  const bat = num(c.battery);
  const state = car.querySelector('.car-badge')?.textContent.trim() || 'Tilsluttet';
  const charging = !!car.querySelector('.car-line.charging');
  const m = /færdig ca\. (.+)$/.exec(car.querySelector('.cl-bat>span')?.textContent.trim() || '');
  const end = m && !/^færdig/i.test(state) ? m[1].replace(/(\d{1,2}):(\d{2})/, '$1.$2') : '';
  const aimM = /→ (\d+) %/.exec(car.querySelector('.cl-bat>span')?.textContent || '');
  const sub = dots([esc(state), end ? `færdig ca. ${esc(end)}` : '']);
  const bar = bat != null ? `<span class="h-car-bar" aria-hidden="true" style="--b:${Math.max(0, Math.min(100, bat))}%${aimM ? `;--a:${Math.min(100, Number(aimM[1]))}%` : ''}"><i></i></span>` : '';
  return `<div class="cg-tiles"><div class="cg-tile wide h-carline c-energy ${charging ? 'on' : ''}">
    <button type="button" class="cg-tile-hit" data-home-car aria-expanded="${carOpen}" aria-controls="carStrip" aria-label="${esc(`${c.name || 'Bil'}: ${bat != null ? `${nf(bat)} %, ` : ''}${state}${end ? `, færdig ca. ${end}` : ''}. ${carOpen ? 'Skjul' : 'Vis'} ladeplan`)}"></button>
    <span class="cg-disc ${charging ? 'on' : ''}">${I.bolt}</span>
    <span class="cg-tile-t"><b>${esc(c.name || 'Bil')}</b><small>${sub}</small></span>
    ${bar}${bat != null ? `<span class="cg-tile-v">${nf(bat)}<i>%</i></span>` : ''}<span class="h-car-chev ${carOpen ? 'open' : ''}" aria-hidden="true">${IC.chev}</span></div></div>`;
}
// The open car card is the engine's (shared with the classic page): in /ny/ its times get the app's ONE format (HH.MM), and
// the plan's deadline ("klar 06:45" – when the car must be ready, EV Ledger's target) is named as what it is: "senest klar
// 06.45", so it never reads as a second finish time next to "færdig ca. 05.15" (the end of the plan's last charge period –
// the same moment as the end of "Bilens ladeplan 04.54–05.15" in the Elpris sheet). Text and tooltips; idempotent.
const CAR_T = /(\d{1,2}):(\d{2})(?!\d)/g;
const CAR_DL = /(^|[^\wæøå])(?<!senest )klar (?=(?:i dag |i morgen |i overmorgen |[a-zæøå]+dag )?\d)/gi;
function carTimes(car) {
  const fix = (t, tick) => t.replace(CAR_T, '$1.$2').replace(CAR_DL, tick ? '$1senest ' : '$1senest klar ');
  const w = document.createTreeWalker(car, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const tick = !!n.parentElement?.closest('.ctl-t');
    const v = fix(n.nodeValue, tick); if (v !== n.nodeValue && !(tick && /senest/.test(n.nodeValue))) n.nodeValue = v;
  }
  for (const el of car.querySelectorAll('[data-tip],[aria-label],[title]')) {
    for (const a of ['data-tip', 'aria-label', 'title']) { const v = el.getAttribute(a); if (v) { const x = fix(v, false); if (x !== v) el.setAttribute(a, x); } }
  }
}
function today() {
  const sec = $('#cgToday'); if (!sec) return;
  const ag = $('#agenda'); const wx = $('#weather'); const car = $('#carStrip');
  const vis = (el) => el && !el.hidden;
  // the agenda only with events; with none it is ONE quiet line ("Ingen aftaler de næste dage")
  const rows = vis(ag) ? mergeAgenda(ag) : 0;
  const hasAg = rows > 0; const hasWx = vis(wx); const hasCar = vis(car);
  const noAg = $('#cgNoAgenda'); if (noAg) noAg.hidden = !vis(ag) || hasAg;
  $('.h-ag').hidden = !hasAg; $('.h-wx').hidden = !hasWx; $('.h-car').hidden = !hasCar;
  sec.hidden = !vis(ag) && !hasWx && !hasCar;
  // agenda | Vejr side by side, the forecast as many day rows as the agenda has rows (equal height, D15.5); the car is a
  // compact line under them (a row of its own – never a short car beside a tall list); a lone Vejr shows its five days across
  const g = $('.h-today-g');
  g.classList.toggle('cg-pair', hasAg && hasWx);
  sec.classList.toggle('h-car-row', hasCar);
  sec.classList.toggle('h-wx-across', hasWx && !hasAg);
  const days = hasAg && hasWx ? String(Math.min(5, Math.max(1, rows))) : '5';
  if (sec.dataset.days !== days) sec.dataset.days = days;
  // the weather: weather.js's card (as many day rows as the agenda beside it has rows)
  const wc = $('#cgWxCard'); if (wc) setHtml(wc, hasWx ? homeCard(Number(days) || 5) : '');
  const line = $('#cgCarLine'); const box = $('.h-car');
  if (hasCar) {
    if (line) setHtml(line, carLine(car));
    carTimes(car);
    box.classList.toggle('open', carOpen);
    // the open card: the price is the Energi chip's fact – not repeated in the car's figures
    for (const c of car.querySelectorAll('.cl-stat')) { const k = c.querySelector('span')?.textContent.trim(); if (k === 'Elpris' && !c.hidden) c.hidden = true; }
  } else if (line) { setHtml(line, ''); carOpen = false; }
}

// ---------- Styring: open the room that was tapped on Overblik ----------
function scrollToRoom() {
  if (!pendingRoom || Date.now() - pendingRoom.at > 6000) { pendingRoom = null; return; }
  const box = $('#toolView'); if (!box) return;
  let el = box.querySelector(`[id="th-room-${CSS.escape(pendingRoom.id)}"],[id="hc-${CSS.escape(pendingRoom.id)}"]`);
  if (!el) el = [...box.querySelectorAll('.hc-room')].find((s) => s.querySelector('h3')?.textContent.trim() === pendingRoom.name);
  if (!el) return;
  pendingRoom = null;
  requestAnimationFrame(() => el.scrollIntoView({ block: 'start', behavior: 'auto' }));
}

function drawAll() { drawTop(); renderHouse(); drawCams(); server(); apps(); today(); }

export function init(cg) {
  kit = cg; watchEven();
  cg.X.hero = () => drawTop();
  cg.X.camOk = (c) => camWorking(c.base);           // the engine's activity list (the top camera, "Aktivitet") skips them too
  cg.X.alerts = (list) => { alertList = list || []; drawAlerts(); server(); };
  cg.X.kpis = () => server();
  cg.X.family = (box) => { box.hidden = true; setHtml(box, ''); };
  cg.X.hcClick = (t) => !!t.closest(HOUSE) && !!t.closest('[data-hc-op],[data-hc-alloff]');
  cg.X.pgUpdate = (view) => {
    if (!homeVisible()) return;
    if (view === 'styring' || view === 'heat') { renderHouse(); drawTop(); drawHeatPop(); } else if (view === 'energy') drawSwitch();
  };
  cg.afterRender(() => {
    if (!homeVisible()) { syncLive(); return; }                    // away from Overblik: the small live cameras rest
    if (haOk() && toolShown('styring')) load('styring', '/api/x/home', 20_000);
    if (haOk() && toolShown('heat')) load('heat', '/api/x/heat', 120_000);
    drawAlerts(); drawAll();
  });
  cg.toolDone((view) => { if (view === 'styring' && pendingRoom) scrollToRoom(); });
  // agenda and weather are drawn by their own loaders (not in render()): keep "I dag" and the header in step
  // (and the switcher: the price's "now" moves on the hour, an idle section goes back to its first page)
  setInterval(() => { try { if (homeVisible()) { today(); header(); drawCams(); drawSwitch(); } } catch (e) { console.warn('[ny] home:', e); } }, 5000);

  // the switcher: any touch, key or wheel counts as someone using the screen; the arrow keys move between the tabs;
  // a sideways swipe (touch and pen – the mouse selects text) turns the page. touch-action (home.css) keeps the vertical scroll.
  for (const ev of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(ev, () => { lastAct = Date.now(); }, { capture: true, passive: true });
  document.addEventListener('keydown', (e) => {
    if (!e.target.closest?.('#cgSwHead [data-home-sw]')) return;
    const keys = swKeys(); const i = keys.indexOf(swCur);
    const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: keys.length - 1 }[e.key];
    if (j == null || j < 0 || j >= keys.length) return;
    e.preventDefault(); swTo(keys[j]); document.getElementById(`cgSwT-${keys[j]}`)?.focus();
  });
  const pages = $('#cgSwPages'); let sx = null;
  // (not from inside the price card: a sideways drag there scrubs its hours)
  pages?.addEventListener('pointerdown', (e) => { sx = e.pointerType === 'mouse' || e.target.closest?.('[data-pricecard]') ? null : { x: e.clientX, y: e.clientY, id: e.pointerId }; }, { passive: true });
  pages?.addEventListener('pointercancel', () => { sx = null; });
  pages?.addEventListener('pointerup', (e) => {
    if (!sx || e.pointerId !== sx.id) return;
    const dx = e.clientX - sx.x; const dy = e.clientY - sx.y; sx = null;
    if (Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.6) swStep(dx < 0 ? 1 : -1);
  });

  // A redraw must not interrupt a press: hold the house tiles while a finger or the mouse is down in them.
  const release = () => { if (!holding) return; holding = false; if (pendingDraw) { pendingDraw = false; setTimeout(() => { try { renderHouse(); } catch (e) { console.warn('[ny] home:', e); } }, 160); } };
  document.addEventListener('pointerdown', (e) => { if (e.target.closest?.(HOUSE)) holding = true; }, true);
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);
  // the heat sheet lives in the engine's #modal (outside #homeView): after the engine has handled a control there, draw the
  // sheet again (a − / + is a pending target at once); "Åbn Varme" closes it on the way
  document.addEventListener('click', (e) => {
    const pop = e.target.closest?.('#modalBody .h-hpop'); if (!pop) return;
    if (e.target.closest('[data-view]')) { const m = $('#modal'); if (m) m.hidden = true; heatPop = null; return; }
    setTimeout(() => { try { drawHeatPop(); } catch (err) { console.warn('[ny] home:', err); } }, 0);
  });
  document.addEventListener('click', (e) => {
    try {
      const t = e.target;
      if (!t.closest?.('#homeView')) return;
      if (t.closest('[data-home-car]')) { carOpen = !carOpen; today(); return; }
      const hp = t.closest('[data-home-heat]');
      if (hp) { openHeatPop(hp.dataset.homeHeat); return; }
      const sw = t.closest('[data-home-sw]');
      if (sw) { swTo(sw.dataset.homeSw); return; }
      const m = t.closest('[data-home-alerts]');
      if (m) { alertsOpen = !alertsOpen; drawAlerts(); return; }
      const r = t.closest('[data-home-room]');
      if (r) { pendingRoom = { id: r.dataset.homeRoom, name: r.dataset.homeRoomName, at: Date.now() }; return; }
      const go = t.closest('[data-home-go]');
      if (go) { const el = document.getElementById(go.dataset.homeGo); if (el && !el.hidden) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
      const cam = t.closest('[data-home-cam]');
      if (cam) { openCams(cam.dataset.homeCam); return; }
      if (t.closest('[data-home-who]')) {
        openPeople(t.closest('[data-home-who]'));
        return;
      }
      const ap = t.closest('[data-home-app]');
      if (ap) {
        const s = svcById(ap.dataset.homeApp); if (!s) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey) { if (s.url) window.open(openHref(s), '_blank', 'noopener'); return; }
        if (canEmbed(s)) openApp(s.id); else if (s.url) window.open(openHref(s), '_blank', 'noopener'); else openDrawer(s.id);
      }
    } catch (err) { console.warn('[ny] home:', err); }
  }, true);
}
