// Kontrolrum "ny" (Concierge) · nav.js – FOUNDATION. The five words (bar / dock / phone tabs), the three menus
// (panels on desktop and tablet landscape, sheets elsewhere – the difference is CSS only), the account popover and
// the open/close state of everything that floats from the shell (menus, account, palette).
//
// Open state lives on <html>: class "nav-open" (the engine's own flag: Escape, pull-to-refresh and openApp/openModal
// already respect it) + data-nav="huset|tjenester|drift|konto|palette". Triggers are <button data-nav="…">.
// Everything is rendered from engine data on every engine render (X.nav), cached per container by setHtml.
import {
  S, $, $$, esc, setHtml, PG, I, TI, MI, STATUS_ICON, UPD_IC, MONO,
  TOOL_PAGES, FAMILY_TOOLS, toolShown, isTool, isFamily, isAdminUser, canMusic, canControl, desktopOwnSpeaker,
  groupsList, groupIcon, isProblem, statusOf, statusBadge, svcById, favIds, navLinks, canEmbed, appHash, openHref,
  updCount, famUpdCount, evUnread, toolBadge, containerSwitches, hcEnt, hcState, heatStateOf, api, render, ent, num, st, nf, initials,
  openModal, openCams, openCalendar, serverName,
} from '/app.js';

const root = document.documentElement;
const IC = {
  home: '<svg viewBox="0 0 24 24"><path d="M3 18.5h18M6.5 18.5a5.5 5.5 0 0 1 11 0M12 6.5v2.6M4.9 10.9l1.9 1.9M19.1 10.9l-1.9 1.9"/></svg>',
  layers: '<svg viewBox="0 0 24 24"><path d="m12 3.5 9 4.7-9 4.7-9-4.7 9-4.7Z"/><path d="m3 12.6 9 4.7 9-4.7M3 16.9l9 4.6 9-4.6"/></svg>',
  chev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
  user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c.9-3.6 3.8-5.6 7.5-5.6s6.6 2 7.5 5.6"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>',
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/></svg>',
  swap: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/></svg>',
  out: '<svg viewBox="0 0 24 24"><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 8l-4 4 4 4M6 12h10"/></svg>',
  info: I.info,
  phone: '<svg viewBox="0 0 24 24"><rect x="6.5" y="2.8" width="11" height="18.4" rx="2.6"/><path d="M10.6 18h2.8"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M7.9 12h.01M12 12h.01M16.1 12h.01" style="stroke-width:2.6"/></svg>',
};
const WORD_IC = { home: IC.home, styring: TI.light, musik: MI.music, huset: I.home, tjenester: IC.layers, drift: TI.pulse, mere: IC.more };
// The dock's own icons (1.77, owner 2026-11-18 on the iPhone app: "Menuen i bunden skal altså designes helt om, gerne mere
// lækre farvede ikoner, og så skal den passe til skærmen"): one set on a 24 grid, 2 px strokes, drawn white on a tile in the
// section's colour (shell.css .cg-ti[data-ti], the kind colours of base.css) – the iOS home screen's look. Inline SVG, so
// they are sharp at 2x and 3x. Filled parts (dots, the gauge's hub) carry class "f".
const DOCK_IC = {
  home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.4 16.8a7.6 7.6 0 1 1 15.2 0"/><path d="m12 15.6 3.7-4.7"/><circle class="f" cx="12" cy="15.8" r="1.7"/></svg>',
  styring: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.3 17.4h5.4M10.1 20.4h3.8"/><path d="M12 3.4a5.8 5.8 0 0 0-3.4 10.5c.6.5.9 1.1.9 1.8v.3h5v-.3c0-.7.3-1.3.9-1.8A5.8 5.8 0 0 0 12 3.4Z"/></svg>',
  musik: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 17.4V6.3l10.2-2.1v11"/><circle cx="6.6" cy="17.5" r="2.5"/><circle cx="16.8" cy="15.3" r="2.5"/></svg>',
  huset: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.8 11 12 4.2l8.2 6.8"/><path d="M6.3 9.4v10.2h11.4V9.4"/><path d="M10.2 19.6v-4.8h3.6v4.8"/></svg>',
  tjenester: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.8 3.9 8 12 12.2 20.1 8Z"/><path d="m3.9 12 8.1 4.2 8.1-4.2"/><path d="m3.9 16 8.1 4.2 8.1-4.2"/></svg>',
  drift: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.4 12.6h3.9l2.4-5.8 4.6 11.2 2.4-5.4h3.9"/></svg>',
  bil: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 6.8 7.4A2 2 0 0 1 8.7 6h6.6a2 2 0 0 1 1.9 1.4l1.8 5.1"/><path d="M4 16.5v-2a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1Z"/><path d="M6.5 17.5v1.5M17.5 17.5v1.5"/></svg>',
  mere: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle class="f" cx="6" cy="12" r="2"/><circle class="f" cx="12" cy="12" r="2"/><circle class="f" cx="18" cy="12" r="2"/></svg>',
  apps: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4.4" y="4.4" width="6.2" height="6.2" rx="1.9"/><rect x="13.4" y="4.4" width="6.2" height="6.2" rx="1.9"/><rect x="4.4" y="13.4" width="6.2" height="6.2" rx="1.9"/><rect x="13.4" y="13.4" width="6.2" height="6.2" rx="1.9"/></svg>',
};
// Which tool pages live under which word. A tool page that is in neither list (a future one) still gets a place:
// with the family's pages under Huset, otherwise under Drift.
const HUSET = ['heat', 'energy', 'weather', 'leave', 'cameras', 'watch', 'ask'];
const DRIFT = ['events', 'containers', 'backup', 'health', 'familyha'];
const inHuset = (k) => k !== 'styring' && k !== 'car' && (HUSET.includes(k) || (!DRIFT.includes(k) && FAMILY_TOOLS.includes(k)));
const byList = (list) => (a, b) => ((list.indexOf(a[0]) + 1) || 99) - ((list.indexOf(b[0]) + 1) || 99);
const pl = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// The word a view belongs to: 'home' | 'styring' | 'musik' | 'huset' | 'tjenester' | 'drift'.
export function wordOf(view) {
  if (!view || view === 'home') return 'home';
  if (view === 'styring') return 'styring';
  if (view === 'car') return 'bil';                // the car is a word of its own (owner 2026-11-18: "en knap for sig selv i bunden")
  if (view === 'music') return 'musik'; // SPEC D12: Musik is a word of its own, one tap at every size
  if (view === 'problems' || view === 'updates') return 'drift';
  if (isTool(view)) return inHuset(view) ? 'huset' : 'drift';
  return 'tjenester';
}
const PINNED_MAX = 6; const DOCK_APPS = 2;   // pinned apps: the top bar's limit, and how many fit beside the dock's words
export const WORD_LABEL = { home: 'Overblik', styring: 'Styring', bil: 'Bil', musik: 'Musik', huset: 'Huset', tjenester: 'Tjenester', drift: 'Drift', mere: 'Mere' };
// PHONE (iOS: five tabs at most): Tjenester and Drift share ONE tab there, "Mere", whose sheet switches between the two with a
// segmented control at its top (.cg-menu-seg). The dock carries both forms; CSS shows the pair or "Mere", never both.
const MERE = ['tjenester', 'drift'];

// ---------- live sub-lines (only from data the engine already holds – nothing is fetched here) ----------
// THE light count of /ny/ (QA1 #1, facts pass): ONE definition for every page – the lamps that are on as the house sees
// them, in real rooms. A lamp = one Styring tile of light.* (bulbs sharing a name are one tile; a group whose bulbs sit in
// its own room already replaces them – server leavesOut). Left out: everything in a pseudo-area (settings.home.hideAreas,
// default "Lys grupper") and a light GROUP whose member lamps are tiles of their own elsewhere ("Udendørs lys" next to
// "Udelys ved carport") – it is a switch for lamps already counted, never a lamp on top of them. Which tiles are such groups
// is learnt from the server's list of single bulbs that are on (GET /api/x/leave: lights without members): an on tile none of
// whose ids is a single bulb is a group; it counts only when bulbs of its own room are on that no tile shows (it stands in
// for them). Learnt once a minute at most, kept per browser. null until the Styring data is loaded. Areas: cg.lights().
const GROUP_KEY = 'kr-ny-light-groups';
let groupOf = (() => { try { return JSON.parse(localStorage.getItem(GROUP_KEY) || '{}') || {}; } catch { return {}; } })();   // tile id → 'top' | 'own'
const learn = { at: 0, sty: 0, busy: false };
const hiddenSet = () => { const h = S.settings?.home?.hideAreas; return new Set((Array.isArray(h) ? h : ['Lys grupper']).map((x) => String(x).toLowerCase())); };
function learnGroups() {
  const p = PG.styring; const d = p?.data;
  if (!d?.floors || learn.busy || p.at === learn.sty || Date.now() - learn.at < 60_000 || Date.now() - p.at > 15_000) return;
  if (!toolShown('leave') || Object.values(hcState.pending || {}).some((x) => Date.now() < x.until + 30_000)) return;   // no permission / a lamp is being switched
  learn.busy = true; learn.at = Date.now(); const styAt = p.at;
  api('/api/x/leave').then((l) => {
    if (!Array.isArray(l?.lights) || PG.styring?.at !== styAt) return;            // the house moved on meanwhile: next time
    const single = new Set(l.lights.map((x) => x.id));
    const tiles = d.floors.flatMap((g) => g.areas.map((a) => ({ a, list: a.entities.filter((e) => e.id.startsWith('light.')) })));
    const shown = new Set(tiles.flatMap((t) => t.list.flatMap((e) => e.id.split(','))));
    const orphans = (area) => l.lights.some((x) => x.area === area && !shown.has(x.id));
    const next = { ...groupOf };
    for (const { a, list } of tiles) {
      for (const e of list) {
        if (e.s !== 'on') continue;
        if (e.id.split(',').some((id) => single.has(id))) delete next[e.id];
        else next[e.id] = orphans(a.name) ? 'own' : 'top';
      }
    }
    if (JSON.stringify(next) !== JSON.stringify(groupOf)) {
      groupOf = next; try { localStorage.setItem(GROUP_KEY, JSON.stringify(next)); } catch { /* private window */ }
      render();
    }
  }).catch(() => {}).finally(() => { learn.busy = false; learn.sty = styAt; });
}
export function lights() {
  const d = PG.styring?.data; if (!d?.floors) return null;
  try { learnGroups(); } catch { /* the count stands without it */ }
  const hide = hiddenSet();
  const rooms = d.floors.flatMap((g) => g.areas.filter((a) => !hide.has(String(a.name).toLowerCase())).map((a) => {
    const l = a.entities.map(hcEnt).filter((e) => e.id.startsWith('light.') && groupOf[e.id] !== 'top');
    return { id: a.id, name: a.name, floor: g.floor, on: l.filter((e) => e.s === 'on').length, total: l.length };
  }));
  const on = rooms.reduce((n, r) => n + r.on, 0);
  return { on, total: rooms.reduce((n, r) => n + r.total, 0), roomsLit: rooms.filter((r) => r.on).length, rooms };
}
// "3 lys tændt" / "Alt lys er slukket" – the one wording (short: "3 tændt")
export const lightsText = (L = lights(), short = false) => (!L ? '' : L.on ? `${L.on}${short ? '' : ' lys'} tændt` : short ? 'Alt slukket' : 'Alt lys er slukket');

// Klima (facts pass): the house's temperature and the rooms heating – ONE rule for the Klima chip and Varme's head.
// avg = the mean of one figure per room (its thermostat, else a °C sensor; pseudo-areas left out); heating = the Varme rooms
// (cfg.rooms) whose thermostat is heating right now. null before the Varme data.
export function climate() {
  const d = PG.heat?.data; if (!d) return null;
  const hide = hiddenSet(); const m = new Map();
  for (const [id, e] of Object.entries(d.states || {})) {
    if (!e?.area || hide.has(String(e.area).toLowerCase())) continue;
    let t = null;
    if (id.startsWith('climate.') && e.cur != null) t = Number(e.cur);
    else if (id.startsWith('sensor.') && /°C/.test(e.unit || '')) t = Number(e.s);
    if (!Number.isFinite(t)) continue;
    if (!m.has(e.area) || id.startsWith('climate.')) m.set(e.area, t);
  }
  const v = [...m.values()];
  const rooms = (d.cfg?.rooms || []).filter((id) => heatStateOf(id));
  const heating = rooms.filter((id) => { const e = heatStateOf(id); return e.s !== 'off' && e.action === 'heating'; }).length;
  return { avg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null, heating, rooms: rooms.length, byArea: m };
}

// Tjenester (facts pass): ONE count – every service is exactly one of oppe / advarer / nede / måles ikke, so the parts add up
// to the total; problems = what the Drift badge and Problemer count (isProblem). text = "38 oppe · 3 nede · 9 måles ikke".
export function services() {
  const c = { total: S.services.length, up: 0, warn: 0, down: 0, unknown: 0 };
  for (const s of S.services) { const k = statusOf(s).state; c[k] = (c[k] || 0) + 1; }
  c.problems = S.services.filter(isProblem).length;
  c.text = [`${c.up} oppe`, c.warn ? `${c.warn} advarer` : '', c.down ? `${c.down} nede` : '', c.unknown ? `${c.unknown} måles ikke` : ''].filter(Boolean).join(' · ');
  return c;
}
// Containere: the server's containers – every one Glances lists (running = its status) plus every container switch in HA that
// Glances does not see (running = the switch is on). Glances' status "running" / "healthy" / "unhealthy" = it runs. Before the Containere data: the switches alone (the same set on Unraid).
export function containers() {
  const sw = containerSwitches(); const list = PG.containers?.data?.containers;
  if (!Array.isArray(list)) return { on: sw.filter((id) => st(id) === 'on').length, total: sw.length };
  const seen = new Set(list.map((c) => c.switch).filter(Boolean)); const extra = sw.filter((id) => !seen.has(id));
  return { on: list.filter((c) => !/exit|stop|dead|creat|paus|restart/i.test(String(c.status || ''))).length + extra.filter((id) => st(id) === 'on').length, total: list.length + extra.length };
}
// Opdateringer klar: what the Opdateringer page installs – this house's (updCount) + the family houses' it can update.
export function updates() { if (!isAdminUser()) return { n: 0, own: 0, fam: 0 }; const own = updCount(); const fam = famUpdCount(); return { n: own + fam, own, fam }; }
function toolSub(k) {
  const o = S.settings.overview || {};
  if (k === 'heat') return { sub: 'Rum og varmepumper' };
  if (k === 'weather') { const w = S.weather; const t = Number.isFinite(w?.outdoor) ? w.outdoor : w?.temperature; return { sub: Number.isFinite(Number(t)) ? `${nf(Number(t), 1)}° nu · udsigt og radar` : 'Udsigt, radar og målinger' }; }
  if (k === 'energy') { const w = ent(o.power) ? `${nf(num(o.power))} W` : ''; const p = ent(o.price) ? `${nf(num(o.price), 2)} kr/kWh` : ''; return { sub: [w, p].filter(Boolean).join(' · ') || 'Forbrug og pris' }; }
  if (k === 'leave') return { sub: 'Tjek huset, før I går' };
  if (k === 'cameras') { const n = (S.ha.cams || []).length; return { sub: n ? pl(n, 'kamera', 'kameraer') : 'Personer, biler og dyr' }; }
  if (k === 'watch') return { sub: 'Film og serier' };
  if (k === 'ask') return { sub: 'Stil et spørgsmål om huset' };
  if (k === 'events') { const n = evUnread(); const day0 = new Date().setHours(0, 0, 0, 0); const today = (PG.events?.data?.events || []).filter((e) => e.t >= day0 && e.kind !== 'camera').length; /* the page lede's count (app.js pgEvents: today, camera detections left out) */ return n ? { sub: `${pl(n, 'ny advarsel', 'nye advarsler')}`, tone: 'warn', badge: { n } } : { sub: today ? `${today} i dag` : 'Hvad der er sket' }; }
  if (k === 'containers') { const c = containers(); return { sub: c.total ? `${c.on} af ${c.total} kører` : `Docker på ${serverName()}` }; }
  if (k === 'backup') return { sub: 'Sikkerhedskopier og deres alder' };
  if (k === 'health' || k === 'familyha') {
    const b = toolBadge(k); const d = PG[k]?.data;
    if (b) return { sub: b.warn ? `${b.n} ${b.n === 1 ? 'gul' : 'gule'}` : `${b.n} ${b.n === 1 ? 'rød' : 'røde'}`, tone: b.warn ? 'warn' : 'crit', badge: { n: b.n, crit: !b.warn } };
    if (k === 'familyha') return { sub: d ? `${pl(d.items.length, 'hus', 'huse')} · alle i orden` : 'Familiens Home Assistant' };
    return { sub: d ? 'Alt i orden' : 'Tjek af hele opsætningen' };
  }
  return { sub: '' };
}

// ---------- the model: everything the navigation offers this user ----------
// item = { label, icon, sub, tone: ''|'warn'|'crit', badge: {n, crit}?, attrs: 'data-view="…"' …, current, href?, ext? }
export function model() {
  const fam = isFamily(); const admin = isAdminUser();
  const cur = S.query ? null : S.app ? '@app' : S.view;
  const tools = TOOL_PAGES.filter(([k]) => toolShown(k));
  const tool = ([k, label, icon]) => ({ key: k, label, icon, attrs: `data-view="${k}"`, current: cur === k, ...toolSub(k) });
  const probs = S.services.filter(isProblem);
  const down = probs.filter((s) => statusOf(s).state === 'down').length;
  const upd = updates().n;
  const apps = navLinks();
  const appRow = (svc, fav) => ({ svc, fav, state: statusOf(svc).state });
  const direct = [...apps.map((s) => appRow(s, false)), ...(fam ? [] : favIds().map(svcById).filter((s) => s && !apps.includes(s)).map((s) => appRow(s, true)))];

  // Huset
  const husetItems = [];
  husetItems.push(...tools.filter(([k]) => inHuset(k)).sort(byList(HUSET)).map(tool));
  const husetLinks = [];
  { const o = S.settings.overview || {}; if (ent(o.price)) husetLinks.push({ label: 'Elpris', icon: I.bolt, attrs: 'data-price' }); }
  if ((S.ha.cams || []).length) husetLinks.push({ label: 'Live kameraer', icon: TI.cam, attrs: 'data-cg="cams"' });
  if (S.cal) husetLinks.push({ label: 'Kalender', icon: I.cal, attrs: 'data-cg="calendar"' });
  const huset = { id: 'huset', title: 'Huset', text: 'Det, I bruger hver dag – varme, strøm, kameraer og hvad I ser.', links: husetLinks, items: husetItems, side: fam && direct.length ? { title: 'Åbn direkte', rows: direct } : null };

  // Tjenester
  const gs = groupsList().filter((g) => S.services.some((s) => s.group === g.id));
  const tjenester = fam ? null : {
    id: 'tjenester', title: 'Tjenester',
    text: `${pl(S.services.length, 'tjeneste', 'tjenester')} i ${pl(gs.length, 'kategori', 'kategorier')}: ${services().text}.`,
    links: [
      probs.length ? { label: `Problemer · ${probs.length}`, icon: STATUS_ICON[down ? 'down' : 'warn'], tone: down ? 'crit' : 'warn', attrs: 'data-view="problems"' } : null,
      admin ? { label: 'Tilføj tjeneste', icon: I.plus, attrs: 'data-action="add-service"' } : null,
    ].filter(Boolean),
    items: gs.map((g) => {
      const list = S.services.filter((s) => s.group === g.id); const p = list.filter(isProblem); const d = p.filter((s) => statusOf(s).state === 'down').length;
      return { key: g.id, label: g.name, icon: groupIcon(g), attrs: `data-view="${esc(g.id)}"`, current: cur === g.id,
        sub: d ? `${list.length} · ${d} nede` : p.length ? `${list.length} · ${pl(p.length, 'advarsel', 'advarsler')}` : pl(list.length, 'tjeneste', 'tjenester'),
        tone: d ? 'crit' : p.length ? 'warn' : '', badge: p.length ? { n: p.length, crit: !!d } : null };
    }),
    side: direct.length ? { title: apps.length ? 'Åbn direkte' : 'Favoritter', rows: direct } : null,
  };

  // Drift
  const driftItems = [];
  if (!fam) {
    driftItems.push({ key: 'problems', label: 'Problemer', icon: STATUS_ICON.warn, attrs: 'data-view="problems"', current: cur === 'problems',
      sub: probs.length ? [down ? `${down} nede` : '', probs.length - down ? pl(probs.length - down, 'advarsel', 'advarsler') : ''].filter(Boolean).join(' · ') : 'Ingen problemer lige nu',
      short: down && probs.length > down ? `${down} nede · ${probs.length - down} advarer` : undefined,   // the palette's tile (its figure is the total)
      tone: down ? 'crit' : probs.length ? 'warn' : '', badge: probs.length ? { n: probs.length, crit: true } : null });
    if (admin) driftItems.push({ key: 'updates', label: 'Opdateringer', icon: UPD_IC, attrs: 'data-view="updates"', current: cur === 'updates',
      sub: upd ? `${upd} klar til installation` : S.updates?.job && !S.updates.job.finishedAt ? 'Opdaterer …' : 'Alt er opdateret', tone: upd ? 'warn' : '', badge: upd ? { n: upd } : null,
      short: upd ? 'klar til installation' : undefined });   // the palette's tile: its figure is the count
    driftItems.push(...tools.filter(([k]) => k !== 'styring' && k !== 'car' && !inHuset(k)).sort(byList(DRIFT)).map(tool));
    if (admin) driftItems.push({ key: 'settings', label: 'Indstillinger', icon: IC.gear, attrs: 'data-cg="settings"', sub: 'Home Assistant, brugere, advarsler' });
  }
  const drift = fam ? null : { id: 'drift', title: 'Drift', text: 'Serverrummet: hvad der er sket, hvad der kører, og hvad der skal opdateres.', links: [], items: driftItems, side: null };

  // pinned apps (a service with "navLink" – FleetDeck: user 2026-11-11 "så jeg har en fane til det, gerne med windows ikon"):
  // a word of their own after Drift, with the app's icon, opening it inside Kontrolrum. The top bar shows them all (owner
  // 2026-11-18: Kiosk Warden and Dantherm belong up there with FleetDeck and Spamfilter); the dock has room for two (renderNav).
  // in `order` alone (Indstillinger → Tjenester's top-menu strip sets it, 1.101.0); the first two also go in the phone's dock
  const pinnedAll = fam ? [] : S.services.filter((s) => s.navLink && s.url && !s.disabled).sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || a.name.localeCompare(b.name, 'da'));
  const pinned = pinnedAll.slice(0, PINNED_MAX);
  const curWord = cur === '@app' ? (pinned.some((s) => s.id === S.app) ? `app-${S.app}` : fam ? 'huset' : 'tjenester') : cur ? wordOf(cur) : null;
  const words = [
    { id: 'home', view: 'home' },
    toolShown('styring') ? { id: 'styring', view: 'styring' } : null,
    toolShown('car') ? { id: 'bil', view: 'car' } : null,
    canMusic() ? { id: 'musik', music: true } : null,
    husetItems.length || husetLinks.length ? { id: 'huset', menu: true } : null,
    tjenester ? { id: 'tjenester', menu: true } : null,
    drift ? { id: 'drift', menu: true, badge: probs.length ? { n: probs.length, crit: true } : upd ? { n: upd } : null } : null,
  ].filter(Boolean).map((w) => ({ ...w, label: WORD_LABEL[w.id], icon: WORD_IC[w.id], current: curWord === w.id }));
  if (tjenester && drift) {
    const d = words.find((w) => w.id === 'drift');
    words.splice(words.indexOf(d) + 1, 0, { id: 'mere', menu: true, phone: true, label: WORD_LABEL.mere, icon: WORD_IC.mere, badge: d.badge, current: MERE.includes(curWord) });
  }
  for (const svc of pinned) words.push({ id: `app-${svc.id}`, app: svc, label: esc(svc.navLabel || svc.name), icon: appGlyph(svc) || svcIcon(svc), current: curWord === `app-${svc.id}` });
  // the phone's Apps popup (user 2026-11-12: "lav en popup til ekstra apps"): every pinned app, opened from one round button
  const appsPop = pinnedAll.length ? { items: pinnedAll } : null;
  return { words, huset, tjenester, drift, apps: appsPop, cur, curWord };
}

// ---------- rendering ----------
// SPEC D14: colour by kind – a destination's icon disc is filled with its kind's colour (base.css .c-light … .c-neutral).
const KIND = { heat: 'c-heat', energy: 'c-energy', leave: 'c-safe', cameras: 'c-people', watch: 'c-media', ask: 'c-server', music: 'c-music',
  problems: 'c-alert', updates: 'c-safe', events: 'c-heat', containers: 'c-server', backup: 'c-water', health: 'c-music', familyha: 'c-people', settings: 'c-neutral' };
const GROUP_KINDS = ['c-server', 'c-media', 'c-people', 'c-water', 'c-heat', 'c-music', 'c-energy', 'c-safe'];
const kindOf = (it, i, menu) => KIND[it.key] || (menu === 'tjenester' ? GROUP_KINDS[i % GROUP_KINDS.length] : 'c-neutral');
const badge = (b) => (b ? `<span class="cg-badge ${b.crit ? 'crit' : ''}">${b.n}</span>` : '');
// the Apps popup: the apps as icons with their tab name and app name
function appsHtml(items) {
  const st = (svc) => { const s = statusOf(svc).state; return s === 'down' || s === 'warn' ? `<span class="cg-app-st ${s}" aria-label="${s === 'down' ? 'nede' : 'advarsel'}"></span>` : ''; };
  const at = (svc) => (canEmbed(svc) ? `href="${esc(appHash(svc.id))}" data-app="${esc(svc.id)}"` : `href="${esc(openHref(svc))}" target="_blank" rel="noopener"`);
  return `<div class="cg-apps-h"><h3>Apps</h3><small>Åbner inde i Kontrolrum</small></div>
    <div class="cg-apps-grid">${items.map((svc) => `<a class="cg-app-it" ${at(svc)} ${S.app === svc.id ? 'aria-current="page"' : ''}><span class="cg-app-ic">${svcIcon(svc)}${st(svc)}</span><b>${esc(svc.navLabel || svc.name)}</b>${svc.navLabel ? `<small>${esc(svc.name)}</small>` : ''}</a>`).join('')}</div>`;
}
// A pinned app in the bar and the dock is a word among words, so it is drawn like them: a monochrome line glyph in
// currentColor (tinted when current), not the app's full-colour image (owner 2026-11-12: "PC" stood out among the stroke icons).
// A pinned app may get a line glyph here (none now – FleetDeck wants its own colour logo); otherwise it keeps its own image.
const APP_GLYPH = [];   // FleetDeck shows its own logo (user 2026-11-16: "Der er lavet et logo til den") – a pinned app keeps its image
const appGlyph = (svc) => APP_GLYPH.find(([re]) => re.test(`${svc.icon || ''} ${svc.id || ''} ${svc.name || ''}`))?.[1] || '';
const svcIcon = (svc) => (svc.icon ? `<img src="${esc(/^(https?:)?\//.test(svc.icon) ? svc.icon : `/icons/${svc.icon}`)}" alt="">`
  : `<span class="mono" style="background:${MONO[[...(svc.name || '?')].reduce((a, c) => a + c.charCodeAt(0), 0) % MONO.length]}">${esc((svc.name || '?')[0].toUpperCase())}</span>`);
// A service you can go straight to: shown inside Kontrolrum when it can be, else a new tab, else its details.
function directRow({ svc, state }) {
  const inner = `${svcIcon(svc)}<span class="nm">${esc(svc.name)}</span>`;
  const mark = state === 'up' ? '' : `<span class="status ${state} dot">${STATUS_ICON[state]}</span>`;
  if (canEmbed(svc)) return `<a class="cg-fav" href="${esc(appHash(svc.id))}" data-app="${esc(svc.id)}" ${S.app === svc.id ? 'aria-current="page"' : ''}>${inner}${mark}</a>`;
  if (svc.url) return `<a class="cg-fav" href="${esc(openHref(svc))}" target="_blank" rel="noopener">${inner}${mark || I.ext}</a>`;
  return `<button class="cg-fav" type="button" data-open="${esc(svc.id)}">${inner}${mark}</button>`;
}
// Columns of a menu's grid in the bar regimes: no row with empty cells when an even split exists (8 -> 2 x 4, not 3+3+2).
// columns of a menu's grid: the count that leaves the fewest empty places in the last row (SPEC D15.2); three when it is a tie
const menuCols = (n) => (n <= 3 ? n : (3 - (n % 3)) % 3 <= n % 2 ? 3 : 2);
// seg = the Tjenester/Drift switch of the phone's "Mere" sheet (null when one of them is missing); CSS shows it on phones only
const mereApp = (svc) => {
  const at = canEmbed(svc) ? `href="${esc(appHash(svc.id))}" data-app="${esc(svc.id)}"` : `href="${esc(openHref(svc))}" target="_blank" rel="noopener"`;
  const st = statusOf(svc).state;
  return `<a class="cg-mere-app" ${at} ${S.app === svc.id ? 'aria-current="page"' : ''}><span class="cg-app-ic">${svcIcon(svc)}${st === 'down' || st === 'warn' ? `<span class="cg-app-st ${st}"></span>` : ''}</span><span class="nm">${esc(svc.navLabel || svc.name)}</span></a>`;
};
function menuHtml(m, seg) {
  const sw = seg && MERE.includes(m.id) ? `<div class="cg-seg cg-menu-seg" role="group" aria-label="Mere">${MERE.map((id) => `<button type="button" data-navseg="${id}" class="${id === m.id ? 'on' : ''}" aria-pressed="${id === m.id}">${WORD_LABEL[id]}${id === 'drift' ? badge(seg.badge) : ''}</button>`).join('')}</div>` : '';
  // 1.77: on a phone the pinned apps (FleetDeck "PC") sit at the top of Mere – the dock keeps to five tabs (iOS), and an
  // app is still two taps away as it was behind the round Apps button (shell.css shows .cg-mere-apps on phones only)
  // an app already in this sheet's own strip of direct apps (Tjenester) is not shown twice (owner 2026-11-18: "ikke så pænt")
  const inStrip = new Set((m.side?.rows || []).map((r) => r.svc.id));
  const rowApps = (seg?.apps || []).filter((s) => !inStrip.has(s.id));
  const appsRow = sw && rowApps.length ? `<div class="cg-mere-apps" role="group" aria-label="Apps">${rowApps.map(mereApp).join('')}</div>` : '';
  return `<div class="cg-menu-intro">${sw}${appsRow}<h3>${m.title}</h3><p>${esc(m.text)}</p>
      ${m.links.length ? `<div class="cg-menu-links">${m.links.map((l) => `<button type="button" class="${l.tone || ''}" ${l.attrs}>${l.icon}${esc(l.label)}</button>`).join('')}</div>` : ''}</div>
    <div class="cg-menu-grid" data-cols="${menuCols(m.items.length)}">${m.items.map((it, i) => `<button class="cg-mi ${kindOf(it, i, m.id)}" type="button" ${it.attrs} ${it.current ? 'aria-current="page"' : ''}>
      <span class="cg-mi-ic">${it.icon}</span><span><b>${esc(it.label)}</b><small class="${it.tone || ''}">${esc(it.sub || '')}</small></span>${badge(it.badge)}</button>`).join('')}</div>
    ${m.side ? `<div class="cg-menu-side"><h4>${esc(m.side.title)}</h4><div class="cg-favs2" data-cols="${menuCols(m.side.rows.length)}">${m.side.rows.map(directRow).join('')}</div></div>` : ''}`;
}
// In the iOS app 2.0 (window.__krPlatform 'ios', 1.77): the row "Appen …" opens the app's own menu (a real tap only, see the
// click handler). It carries the app's class kr-app-row, so the app (client.js) does not add a second one.
function acctHtml() {
  const me = S.me || {}; const admin = isAdminUser();
  const row = (attrs, icon, label, tail = IC.right) => `<button class="cg-acct-row" type="button" ${attrs}><span>${icon}${label}</span>${tail}</button>`;
  return `<div class="cg-acct-id"><span class="cg-avatar">${esc((initials(me.name) || '?')[0])}</span><span><b>${esc(me.name || '')}</b><small>${me.username ? `@${esc(me.username)} · ` : ''}${admin ? 'Administrator' : isFamily() ? 'Familie' : 'Bruger'}</small></span></div>
    ${row('data-cg="account"', IC.user, 'Min konto')}
    ${row('data-cg="settings"', IC.gear, 'Indstillinger')}
    ${window.__krPlatform === 'ios' ? row('data-cg="app-menu"', IC.phone, 'Appen …').replace('class="cg-acct-row"', 'class="cg-acct-row kr-app-row"') : ''}
    ${row('data-action="logout"', IC.out, 'Log ud', '')}`;
}

// Live data must not rebuild what someone is using: when the new HTML has the same structure as what is on screen,
// only texts and attributes are patched in place (focus, hover and a tap in progress survive). When the structure
// changed (an item or a badge came or went), an OPEN panel is left as it is until it closes; anything else is replaced.
const tpl = document.createElement('template');
function sameShape(a, b) {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName || a.childNodes.length !== b.childNodes.length) return false;
  for (let i = 0; i < a.childNodes.length; i++) if (!sameShape(a.childNodes[i], b.childNodes[i])) return false;
  return true;
}
function patch(a, b) {
  if (a.nodeType === 3) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
  if (a.nodeType === 1) {
    for (const at of [...a.attributes]) if (!b.hasAttribute(at.name)) a.removeAttribute(at.name);
    for (const at of [...b.attributes]) if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
  }
  for (let i = 0; i < a.childNodes.length; i++) patch(a.childNodes[i], b.childNodes[i]);
}
function morph(el, html, frozen = false) {
  if (!el || el._h === html) return;
  if (el._h != null && el.firstChild) {
    tpl.innerHTML = html;
    const now = { nodeType: 1, nodeName: 'X', childNodes: el.childNodes }; const next = { nodeType: 1, nodeName: 'X', childNodes: tpl.content.childNodes };
    if (sameShape(now, next)) { for (let i = 0; i < el.childNodes.length; i++) patch(el.childNodes[i], tpl.content.childNodes[i]); el._h = html; return; }
    if (frozen) return;                                          // re-rendered in full when it closes (closeMenu → renderNav)
  }
  el._h = html; el.innerHTML = html;
}

// The bar keeps every name while they fit. Otherwise it gives way one step at a time, measured on the real words (shell.css).
const FIT_STEPS = ['fit-search', 'fit-tight', 'fit-icons'];
export function fitBar() {
  const bar = $('.cg-bar'), nav = $('#cgNav'), right = $('.cg-bar-r');
  if (!bar || !nav || !right) return;
  bar.classList.remove(...FIT_STEPS);
  if (!nav.offsetWidth) return;
  const gap = () => parseFloat(getComputedStyle(bar).columnGap) || 0;
  const need = (compact) => [...right.children].reduce((sum, el) => {
    if (!el.offsetWidth) return sum;
    const w = el.id === 'cgSearch' ? (compact ? el.offsetHeight : 180) : el.id === 'cgNp' ? 140 : el.scrollWidth;
    return sum + w + 8;
  }, 0);
  const fits = (compact) => right.getBoundingClientRect().right - nav.getBoundingClientRect().right - gap() >= need(compact);
  if (fits(false)) return;
  for (const step of FIT_STEPS) { bar.classList.add(step); if (fits(true)) return; }
}
let barWatch = null;
function watchBar() {
  if (barWatch || typeof ResizeObserver === 'undefined') { fitBar(); return; }
  let queued = false;
  barWatch = new ResizeObserver(() => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; fitBar(); }); });
  for (const el of [$('.cg-bar'), $('#cgNav'), $('#topChips'), $('#cgNp')]) if (el) barWatch.observe(el);
  document.fonts?.ready.then(fitBar);
  fitBar();
}

let lastModel = null;
// X.nav: called by the engine instead of renderNav()/renderTabBar() – on every render, on resize and when a count changes.
const HA_APP = 'home-assistant'; let startChecked = false;
export function renderNav() {
  if (!S.settings || !S.me) return;
  const m = lastModel = model();
  // the owner's bar (2026-11-18): Styring, Bil and Huset are gone for the administrator; the pages are still found through the search
  if (isAdminUser()) m.words = m.words.filter((w) => !['styring', 'bil', 'huset'].includes(w.id));
  // Home Assistant comes first in the bar and is where the administrator starts (owner 2026-11-18); a link to a page still goes to that page
  const haWord = m.words.find((w) => w.app?.id === HA_APP);
  if (haWord) m.words = [haWord, ...m.words.filter((w) => w !== haWord)];
  if (!startChecked && S.services?.length) {
    startChecked = true;
    const ha = S.services.find((x) => x.id === HA_APP);
    if (isAdminUser() && ha && canEmbed(ha) && !location.hash.replace(/^#\/?/, '')) location.replace(appHash(HA_APP));
  }
  const open = root.dataset.nav || '';
  // QA1 #2: Musik in one tap lands on what plays (the same target as the now-playing control), else the default player
  // (inside the desktop app it opens on the speaker the app has chosen, not on what plays in another room)
  const mu = `data-music="${esc(desktopOwnSpeaker() ? '' : npPick()?.id || '')}"`;
  // a pinned app: inside Kontrolrum when it can be, else its own tab
  const appAttrs = (svc) => (canEmbed(svc) ? `href="${esc(appHash(svc.id))}" data-app="${esc(svc.id)}"` : `href="${esc(openHref(svc))}" target="_blank" rel="noopener"`);
  const appState = (svc) => { const st = statusOf(svc).state; return st === 'down' || st === 'warn' ? `<span class="cg-app-st ${st}" aria-label="${st === 'down' ? 'nede' : 'advarsel'}"></span>` : ''; };
  // every word in the bar has a coloured tile of the same size as the pinned apps' logos (owner 2026-11-18)
  const wordTile = (w) => (DOCK_IC[w.id] ? `<span class="cg-nav-tile cg-ti" data-ti="${w.id}">${DOCK_IC[w.id]}</span>` : '');
  const word = (w) => (w.app
    ? `<a class="cg-nav-i cg-nav-app" ${appAttrs(w.app)} title="${esc(w.app.name)}" aria-label="${esc(w.app.navLabel || w.app.name)}" ${w.current ? 'aria-current="page"' : ''}>${w.icon}<span class="cg-nav-l">${w.label}</span>${appState(w.app)}</a>`
    : w.menu
    ? `<button class="cg-nav-i" type="button" data-nav="${w.id}" aria-haspopup="dialog" aria-expanded="${open === w.id}" ${w.current ? 'aria-current="page"' : ''}>${wordTile(w)}<span class="cg-nav-l">${w.label}</span>${badge(w.badge)}${IC.chev}</button>`
    : `<button class="cg-nav-i" type="button" ${w.music ? mu : `data-view="${w.view}"`} ${w.current ? 'aria-current="page"' : ''}>${wordTile(w)}<span class="cg-nav-l">${w.label}</span></button>`);
  // the dock: the words in one capsule, a pinned app in a capsule of its own beside it (an app, not a word: its own icon)
  const mere = m.words.some((w) => w.id === 'mere');
  const expanded = (w) => (w.id === 'mere' ? MERE.includes(open) : open === w.id);
  const tabCls = (w) => (w.id === 'mere' ? ' cg-tab-mere' : mere && MERE.includes(w.id) ? ' cg-tab-pair' : '');
  const tab = (w) => (w.app ? `<a class="cg-tab cg-tab-app" ${appAttrs(w.app)} ${w.current ? 'aria-current="page"' : ''}><span class="cg-tab-ic">${w.icon}${appState(w.app)}</span><span class="cg-tab-l">${w.label}</span></a>`
    : `<button class="cg-tab${tabCls(w)}" type="button" ${w.menu ? `data-nav="${w.id}" aria-haspopup="dialog" aria-expanded="${expanded(w)}"` : w.music ? mu : `data-view="${w.view}"`} ${w.current ? 'aria-current="page"' : ''}><span class="cg-tab-ic cg-ti" data-ti="${w.id}">${DOCK_IC[w.id] || w.icon}${badge(w.badge)}</span><span class="cg-tab-l">${w.label}</span></button>`);
  const pinnedWords = m.words.filter((w) => w.app);
  const apps = pinnedWords.slice(0, DOCK_APPS);
  morph($('#cgNav'), m.words.filter((w) => !w.phone).map(word).join(''));
  $('#cgNav')?.classList.toggle('cg-nav-many', pinnedWords.length > DOCK_APPS);   // more than two apps: the narrowest bars keep two (shell.css)
  watchBar();
  // the phone (user 2026-11-12 on his iPhone: "Navbar er ikke god" – with two pinned apps the words were squeezed and
  // "Overblik" ran out of its pill): ONE capsule of six equal tabs – the four words, the first pinned app, Mere last (iOS).
  // A second pinned app is one tap away under Mere (Tjenester → Åbn direkte). CSS shows this capsule on phones only.
  // …and then (user: "Det er stadig ikke godt, så må du lave en popup til ekstra apps"): the four words and Mere in the capsule,
  // every pinned app behind ONE round Apps button beside it (iOS 26's detached button) that opens the Apps popup
  const plain = m.words.filter((w) => !w.app);
  const phone = plain.filter((w) => w.id === 'mere' || !(mere && MERE.includes(w.id)));
  const appCur = m.curWord?.startsWith('app-');
  const appsBtn = m.apps ? `<div class="cg-dock cg-dock-round"><button class="cg-tab cg-tab-apps" type="button" data-nav="apps" aria-haspopup="dialog" aria-expanded="${open === 'apps'}" aria-label="Apps" ${appCur ? 'aria-current="page"' : ''}><span class="cg-tab-ic cg-ti" data-ti="apps">${DOCK_IC.apps}${m.apps.items.some((s) => ['down', 'warn'].includes(statusOf(s).state)) ? '<span class="cg-app-st warn"></span>' : ''}</span></button></div>` : '';
  morph($('#tabBar'), `<i class="cg-dock-bar" aria-hidden="true"></i><div class="cg-dock cg-dock-main">${plain.map(tab).join('')}</div>${apps.length ? `<div class="cg-dock cg-dock-apps">${apps.map(tab).join('')}</div>` : ''}<div class="cg-dock cg-dock-phone">${phone.map(tab).join('')}</div>${appsBtn}`);
  morph($('.cg-menu[data-panel="apps"]'), m.apps ? appsHtml(m.apps.items) : '', open === 'apps');
  root.classList.toggle('cg-app-tab', !!S.app && pinnedWords.some((w) => w.app.id === S.app));   // a pinned app is a tab: the dock stays with it (shell.css)
  const seg = mere ? { badge: m.words.find((w) => w.id === 'mere').badge, apps: m.apps?.items || [] } : null;
  for (const id of ['huset', 'tjenester', 'drift']) {
    const box = $(`.cg-menu[data-panel="${id}"]`); const mm = m[id];
    if (open !== id) box.classList.toggle('with-side', !!mm?.side);
    morph(box, mm ? menuHtml(mm, seg) : '', open === id);
  }
  morph($('#cgAcct'), acctHtml(), open === 'konto');
  const av = $('#cgAvatar'); const ini = (initials(S.me.name) || '?')[0];
  if (av.textContent !== ini) { av.textContent = ini; av.title = `${S.me.name} – konto`; }
  renderNp();
  peekSync();
}

// ---------- the bar folds away over an app (1.108.0) ----------
// Owner 2026-12-03, with the Home Assistant front page cut off at the bottom: "menuen oppe i toppen skal være sådan en
// drop-down, man sådan hover over, og så kommer den ned for at få noget mere plads". An app shown inside Kontrolrum on a
// screen with the bar (the dock regimes already hide the bar for an app – shell.css) gets the whole height: the bar slides
// up and leaves the strip #cgPeek with a handle at the top edge. The strip is outside the iframe, so the mouse is seen
// there (an iframe swallows every mouse event over it). Down: the mouse rests on the strip, a tap or click on the handle,
// or keyboard focus in the bar. Up: the mouse leaves the bar (and its menus), a tap or click lands in the app (the window
// loses focus to the iframe), Escape, the handle again, or PEEK_TOUCH untouched after a finger opened it. An open menu,
// the account popover or keyboard focus in the bar keeps it down. Classes on <html>: cg-peek (folded mode), cg-peek-open.
const PEEK_DELAY = 120, PEEK_LEAVE = 450, PEEK_TOUCH = 8000;   // ms
let peekT = 0, overBar = false, peekByTouch = false;
const peekOn = () => root.classList.contains('cg-peek');
const peekOpen = () => root.classList.contains('cg-peek-open');
const inBar = (el) => !!el?.closest?.('#cgBar, #cgPeek, .cg-menu, #cgAcct');
// what keeps the bar down: a menu from the bar (not the palette – it has its own surface); for the keyboard also focus in it
const menuHeld = () => root.classList.contains('nav-open') && root.dataset.nav !== 'palette';
const peekHeld = () => menuHeld() || (byKey && inBar(document.activeElement));
function setPeek(open) {
  clearTimeout(peekT);
  open = open && peekOn();
  if (!open) peekByTouch = false;
  if (!open && peekOpen() && document.activeElement?.closest?.('#cgBar')) document.activeElement.blur();   // no focus left in a bar out of sight
  root.classList.toggle('cg-peek-open', open);
  const tab = $('#cgPeekTab');
  if (tab && tab.getAttribute('aria-expanded') !== String(open)) {
    tab.setAttribute('aria-expanded', String(open));
    tab.setAttribute('aria-label', open ? 'Skjul menulinjen' : 'Vis menulinjen');
  }
  if (open && peekByTouch) peekT = setTimeout(peekIdle, PEEK_TOUCH);
}
function peekIdle() { if (peekHeld() || overBar) peekT = setTimeout(peekIdle, PEEK_TOUCH); else setPeek(false); }
// the mouse's grace timer: a menu from the bar holds it, keyboard focus left behind in the bar does not
function peekLater(open, ms, held = menuHeld) { clearTimeout(peekT); peekT = setTimeout(() => (open ? setPeek(true) : !held() && !overBar && setPeek(false)), ms); }
// renderNav (every render, resize, rotation): folded mode exactly while an app is open and the bar is shown for it.
function peekSync() {
  const bar = $('#cgBar'), strip = $('#cgPeek');
  if (!bar || !strip) return;
  const on = !!S.app && root.classList.contains('app-open') && getComputedStyle(bar).display !== 'none';
  if (on === peekOn()) return;
  root.classList.toggle('cg-peek', on);
  strip.hidden = !on;
  overBar = false;
  setPeek(false);
}
function peekInit() {
  // the mouse: resting on the strip opens, leaving the bar and its menus closes (a short grace for a wobbly hand)
  document.addEventListener('pointerover', (e) => {
    if (!peekOn() || e.pointerType !== 'mouse') return;
    overBar = inBar(e.target);
    if (e.target.closest?.('#cgPeek')) { if (!peekOpen()) peekLater(true, PEEK_DELAY); else clearTimeout(peekT); }
    else if (overBar) { if (peekOpen()) clearTimeout(peekT); }
    else if (peekOpen()) peekLater(false, PEEK_LEAVE);
    else clearTimeout(peekT);
  });
  // into the iframe or out of the window: the page sees no pointerover there, only this
  document.addEventListener('pointerout', (e) => {
    if (!peekOn() || e.pointerType !== 'mouse' || inBar(e.relatedTarget)) return;
    overBar = false;
    if (peekOpen()) peekLater(false, PEEK_LEAVE); else clearTimeout(peekT);   // passing the strip on the way out of the window does not open it
  });
  document.addEventListener('pointerdown', (e) => {
    if (!peekOn() || e.pointerType === 'mouse') return;
    if (inBar(e.target)) { peekByTouch = true; if (peekOpen()) { clearTimeout(peekT); peekT = setTimeout(peekIdle, PEEK_TOUCH); } }
  }, true);
  // the handle: a finger or the keyboard toggles; the mouse only opens (resting on it has usually opened it already)
  $('#cgPeekTab')?.addEventListener('click', (e) => {
    const mouse = e.pointerType === 'mouse' || (e.detail > 0 && !peekByTouch && matchMedia('(hover:hover)').matches);
    if (mouse) setPeek(true); else setPeek(!peekOpen());
  });
  // keyboard: Tab into the bar shows it, Tab out of it folds it away
  document.addEventListener('focusin', (e) => { if (peekOn() && byKey && e.target.closest?.('#cgBar')) setPeek(true); });
  document.addEventListener('focusout', (e) => { if (peekOn() && peekOpen() && byKey && !inBar(e.relatedTarget)) peekLater(false, PEEK_LEAVE, peekHeld); });
  // a tap or click in the app: the iframe takes the focus from this window
  window.addEventListener('blur', () => { setTimeout(() => { if (peekOpen() && document.activeElement?.id === 'appFrame' && !peekHeld()) setPeek(false); }, 0); });
  // Escape folds the bar away first (the engine's Escape would close the app)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !peekOpen() || root.classList.contains('nav-open') || !$('#modal')?.hidden || document.querySelector('.drawer.open')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (inBar(document.activeElement)) document.activeElement.blur();
    setPeek(false);
  }, true);
  // a menu from the bar closed while the pointer is elsewhere: the bar goes up too
  onMenu((name) => { if (!name && peekOpen() && !overBar && !peekByTouch) peekLater(false, PEEK_LEAVE); });
}

// ---------- now playing (SPEC D12) ----------
// A compact control while Music Assistant plays: in the bar (#cgNp, BAR-NAV) and as a slim glass strip above the dock
// (#cgNpStrip, BOTTOM-NAV) – the same markup in both, CSS shows the right one. Data: S.ha.ma + S.ha.states (as the
// engine's now strip); commands: the engine's [data-mucmd][data-muplayer-now] (maControl) and [data-music] (opens Musik
// on that speaker). The markup has ONE shape for every state (cover = background image over the note, the count and the
// buttons are toggled with hidden), so morph() only patches texts and attributes: a live update never re-creates the
// button under a finger. Shown: the Music Assistant player that started playing most recently; a player shown here that
// is paused stays for NP_KEEP (so the pause button is not taken away under the finger), then the control goes.
// html.cg-playing = shown (not on the Musik page: its card has its own controls); base.css reserves --np-h above the dock then.
const NP_KEEP = 10 * 60;   // s
const NP_PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5.2v13.6L18.8 12z" style="fill:currentColor;stroke:none"/></svg>';
let npShown = null;
const npName = (id) => (ent(id)?.a?.friendly_name || id.replace('media_player.', '')).replace(/ \((MA|Music Assistant)\)$/i, '');
function npPick() {
  if (!canMusic()) return null;
  const ids = S.ha.ma || [];
  const playing = ids.map((id) => [id, ent(id)]).filter(([, e]) => e?.s === 'playing' && e.a?.media_title).sort(([, a], [, b]) => (b.lc || 0) - (a.lc || 0));
  // a group and its members play the same track: count tracks, not speakers
  const n = new Set(playing.map(([, e]) => `${e.a.media_title}|${e.a.media_artist || ''}`.toLowerCase())).size;
  if (playing.length) return { id: playing[0][0], e: playing[0][1], n };
  const e = npShown && ent(npShown);
  if (e?.s === 'paused' && e.a?.media_title && Date.now() / 1000 - (e.lc || 0) < NP_KEEP) return { id: npShown, e, n: 0 };
  return null;
}
function renderNp() {
  const bar = $('#cgNp'); const strip = $('#cgNpStrip');
  if (!bar || !strip) return;
  const p = npPick(); const on = !!p && !(S.view === 'music' && !S.query);
  npShown = p?.id || null;
  root.classList.toggle('cg-playing', on);
  bar.hidden = !on; strip.hidden = !on;
  if (!p) return;
  const a = p.e.a; const playing = p.e.s === 'playing'; const ctl = canControl();
  const pic = a.entity_picture ? `/api/ha/image?entity=${encodeURIComponent(p.id)}&v=${encodeURIComponent(a.media_title)}` : '';
  const sub = [a.media_artist || a.media_album_name, npName(p.id), p.n > 1 ? `${p.n} afspiller` : '', playing ? '' : 'pause'].filter(Boolean).join(' · ');
  const html = `<button class="cg-np-open" type="button" data-music="${esc(p.id)}" aria-label="Åbn Musik: ${esc(a.media_title)}${a.media_artist ? ` – ${esc(a.media_artist)}` : ''}" data-tip="${esc(a.media_title)}${a.media_artist ? ` – ${esc(a.media_artist)}` : ''} (${esc(npName(p.id))})">`
    + `<span class="cg-np-art${playing ? '' : ' paused'}" style="${pic ? `background-image:url('${esc(pic)}')` : ''}">${MI.music}</span>`
    + `<span class="cg-np-t"><b>${esc(a.media_title)}</b><small>${esc(sub)}</small></span>`
    + `<span class="cg-np-n" ${p.n > 1 ? '' : 'hidden'}>${p.n}</span></button>`
    + `<button class="cg-np-btn" type="button" data-mucmd="play_pause" data-muplayer-now="${esc(p.id)}" aria-label="${playing ? 'Pause' : 'Afspil'}" ${ctl ? '' : 'hidden'}>${playing ? MI.pause : NP_PLAY}</button>`
    + `<button class="cg-np-btn nx" type="button" data-mucmd="next" data-muplayer-now="${esc(p.id)}" aria-label="Næste" ${ctl ? '' : 'hidden'}>${MI.next}</button>`;
  morph(bar, html); morph(strip, html);
}

// ---------- open / close ----------
const listeners = [];
// fn(name | null) runs whenever a menu, the account popover or the palette opens or closes.
export function onMenu(fn) { listeners.push(fn); }
const emit = (name) => listeners.forEach((fn) => { try { fn(name); } catch (e) { console.error('[ny] onMenu listener failed –', e); } });
export const menuOpen = () => root.dataset.nav || null;
const panelOf = (name) => $(`[data-panel="${name}"]`);
function sync(name) {
  for (const p of $$('[data-panel]')) p.hidden = p.dataset.panel !== name;
  for (const b of $$('button[data-nav]')) b.setAttribute('aria-expanded', String(b.dataset.nav === name || (b.dataset.nav === 'mere' && MERE.includes(name))));
}
// The shell's floating parts exist only for a signed-in user with data, never behind the login page or the lock.
const ready = () => !!(S.settings && S.me) && !document.body.classList.contains('locked') && !root.classList.contains('app-locked');
// The Mere tab opens the half the page you are on belongs to, else the one chosen last.
let lastMere = 'tjenester';
const merePick = () => (MERE.includes(lastModel?.curWord) ? lastModel.curWord : lastMere);
// seg = switched with the sheet's segmented control: the other half takes its place without a second rise
export function openMenu(name, seg = false) {
  const p = panelOf(name);
  if (!ready()) return;
  if (!p || (name !== 'palette' && name !== 'konto' && !lastModel?.[name])) return;
  if (root.dataset.nav === name) return;
  root.classList.toggle('cg-seg-switch', seg && !!root.dataset.nav);
  if (MERE.includes(name)) lastMere = name;
  root.dataset.nav = name; root.classList.add('nav-open');
  $('#tooltip').hidden = true;
  renderNav(); sync(name);
  p.scrollTop = 0;
  // Focus goes into what opened: the field, or the current/first item when it was opened from the keyboard; on a pointer
  // open the panel itself takes focus (Tab continues inside it) - no focus ring on an item nobody pointed at (critique 13).
  setTimeout(() => {
    if (root.dataset.nav !== name) return;
    const field = p.querySelector('input');
    if (field) { field.focus({ preventScroll: true }); return; }
    if (byKey) { (p.querySelector('[aria-current="page"]') || p.querySelector('button, a'))?.focus({ preventScroll: true }); return; }
    if (!p.hasAttribute('tabindex')) p.tabIndex = -1;
    p.focus({ preventScroll: true });
  }, 60);
  emit(name);
}
export function closeMenu() {
  const was = root.dataset.nav;
  root.classList.remove('nav-open', 'cg-seg-switch');
  if (!was) return;
  const inside = panelOf(was)?.contains(document.activeElement);
  delete root.dataset.nav;
  renderNav(); sync(null);
  if (inside && byKey) [...$$(`button[data-nav="${was}"]`)].find((b) => b.offsetParent)?.focus({ preventScroll: true });
  else if (inside) document.activeElement?.blur();
  emit(null);
}
export const toggleMenu = (name) => (root.dataset.nav === name ? closeMenu() : openMenu(name));

// The window's colour (meta theme-color) = the top of the wallpaper (base.css --bg).
export const THEME_COLOR = { light: '#fbe6d6', dark: '#1f1d4b' };
const systemTheme = () => (window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
function applyTheme(t) {
  root.dataset.theme = t === 'light' ? 'light' : 'dark';
  $('#themeColor')?.setAttribute('content', THEME_COLOR[root.dataset.theme]);
}
// 'auto' = no stored choice: the system setting is followed (SPEC D14.1). data-theme-mode marks the chosen segment.
function markMode() {
  let stored = null; try { stored = localStorage.getItem('kr-theme'); } catch { /* private mode */ }
  root.dataset.themeMode = stored === 'light' || stored === 'dark' ? stored : 'auto';
}
export function setTheme(t) {
  if (t === 'auto') {
    try { localStorage.removeItem('kr-theme'); } catch { /* private mode */ }
    applyTheme(systemTheme());
  } else {
    applyTheme(t);
    try { localStorage.setItem('kr-theme', root.dataset.theme); } catch { /* private mode */ }
  }
  markMode();
}
// SPEC D14: with no stored choice /ny/ follows the system (the pre-paint script in index.html does the same before the first paint).
function followSystem() {
  let stored = null; try { stored = localStorage.getItem('kr-theme'); } catch { /* private mode */ }
  if (stored !== 'light' && stored !== 'dark') applyTheme(systemTheme());
}

// How the last interaction came: keyboard or pointer (decides where focus goes when a panel opens or closes).
let byKey = false;
export function init() {
  markMode();
  peekInit();
  try { window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', followSystem); } catch { /* old browser: the choice at load stands */ }
  document.addEventListener('keydown', () => { byKey = true; }, true);
  document.addEventListener('pointerdown', () => { byKey = false; }, true);
  // The engine's own click handler (app.js bind) runs first: it has already done data-view / data-app / data-music /
  // data-action / data-price / data-open. Here: the shell's own triggers, and closing after a choice.
  document.addEventListener('click', (e) => {
    const sg = e.target.closest?.('[data-navseg]');
    if (sg) { openMenu(sg.dataset.navseg, true); return; }
    const t = e.target.closest?.('button[data-nav]');
    if (t) {
      e.preventDefault();
      if (t.dataset.nav === 'mere') { if (MERE.includes(root.dataset.nav)) closeMenu(); else openMenu(merePick()); } else toggleMenu(t.dataset.nav);
      return;
    }
    const th = e.target.closest?.('[data-set-theme]');
    if (th) { setTheme(th.dataset.setTheme); return; }
    const cg = e.target.closest?.('[data-cg]');
    if (cg) {
      const a = cg.dataset.cg;
      closeMenu();
      if (a === 'settings') openModal();          // phones: the grouped list; wide screens: the first section (1.103.0: tema lives in Udseende)
      else if (a === 'account' || a === 'about') openModal(a);
      else if (a === 'cams') openCams();
      else if (a === 'calendar') openCalendar();
      else if (a === 'app-menu' && e.isTrusted) try { window.webkit.messageHandlers.kr.postMessage({ type: 'openAppMenu' }); } catch { /* not in the app */ }
      return;
    }
    // A choice closes what is open: anything that navigates or acts – inside the panel, in the bar, in the dock, on
    // the page (also when it is the page already shown, where nothing else would visibly happen).
    if (menuOpen() && e.target.closest?.('[data-view], [data-music], [data-app], [data-action], [data-price], [data-open], [data-hachip], [data-info], .card[data-id], a[href]')) closeMenu();
  });
}
