// Kontrolrum "ny" · cg.js – FOUNDATION, the entry of the page at /ny/.
// Imports the engine (/app.js – the same module the classic page runs), registers the foundation's hooks of the design
// registry X, then loads the five AREA modules one by one and hands each its own kit ("cg"):
//   home.js · services.js · tools-house.js · tools-ops.js · palette.js   →   export function init(cg) { … }
// ISOLATION: an area module is loaded with import() inside try/catch, its init(cg) runs inside try/catch, and every
// callback or X hook it registers through its kit is wrapped – a syntax error or an exception in one module is logged
// as "[ny] <module>: …" in the console and never takes the page or the other modules down. A hook that throws is put
// back to what it was before (the foundation default or the engine's classic markup) and the page is drawn again.
// The engine boots by itself when it is imported (bind → /api/me → first render). The area modules may arrive after
// that first render; when they are all in, cg.js renders once more, so every hook must cope with being late.
import * as app from '/app.js';
import { X, S, $, $$, esc, isAdminUser, I } from '/app.js';
import * as nav from './nav.js';

const AREAS = ['home', 'services', 'tools-house', 'rum', 'bil', 'tools-ops', 'palette', 'weather', 'guard'];
const root = document.documentElement;
const toolPages = {};      // view -> (classic, box) => html | null
const afterRender = [];    // () => void, after every engine render()
const toolDone = [];       // (view, box) => void, after every tool page render
const keyHandlers = [];    // (event) => true when handled

// ---------- the page head (SPEC D6/D14): the way back to its menu (only when it lives in one), a large bold title, then ONE
// line with the status sentence and the actions ----------
// o = { view, title, meta (status sentence, HTML), actions (HTML: .btn …), eyebrow? (HTML, replaces the default) }
// Returns two sibling elements: .cg-head (scrolls away) + .cg-headbar (sticks under the bar; html.cg-stuck while it does).
function pageHead(o) {
  const word = nav.wordOf(o.view);
  // Opdateringer: the one count of updates ready (nav.updates – the same figure as the Drift menu, the badge and Overblik)
  if (o.view === 'updates' && /^\d+ klar$/.test(o.meta || '')) { const u = nav.updates(); o = { ...o, meta: `${u.n} klar${u.fam ? ` · ${u.fam} af dem i familiens huse` : ''}` }; }
  const eyebrow = o.eyebrow != null ? o.eyebrow
    : word === 'home' || word === 'styring' || word === 'bil' || word === 'musik' ? ''
    : `<button type="button" data-nav="${word}" aria-haspopup="dialog"><svg viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg>${nav.WORD_LABEL[word]}</button>`;
  return `<div class="cg-head" data-head="${esc(o.view || '')}"><div class="cg-eyebrow">${eyebrow}</div><h1>${esc(o.title)}</h1></div>
    <div class="cg-headbar"><b class="cg-headbar-t" aria-hidden="true">${esc(o.title)}</b><p class="cg-lede">${o.meta || ''}</p><div class="cg-head-acts">${o.actions || ''}</div></div>`;
}
// ---------- the masonry (SPEC D15.3; base.css .cg-masonry) ----------
// blocks = [{ html, w, all }] in reading order. html = ONE root element WITHOUT a style attribute (a section, a group);
// w = about how tall it is – any unit, the same for all (e.g. its number of tile or list rows + 1 for the heading);
// all:true = it spans both columns (a big section, a floor heading). Returns '<div class="cg-masonry cls">…</div>' ('' when
// there is nothing). Each run of blocks is split into two columns of about the same weight: the first blocks go left, the
// rest right (order kept, down the first column, then the second); when moving ONE block to the lighter column makes them
// clearly more even, it moves (each column keeps its own order). CSS then stretches the shorter column the last few px so
// both end on the same line. A run of one block spans both columns.
function masonry(blocks, cls = '') {
  const out = []; let run = [];
  const wt = (b) => Math.max(0.1, Number(b.w) || 1);
  const sum = (ix) => ix.reduce((a, i) => a + wt(run[i]), 0);
  const grown = (i) => run[i].html.replace(/^(\s*<[a-zA-Z][\w-]*)/, `$1 style="--grow:${Math.round(wt(run[i]) * 10) / 10}"`);
  const flush = () => {
    if (run.length === 1) out.push(run[0].html);
    else if (run.length) {
      const all = run.map((_, i) => i); const tot = sum(all);
      let k = 1; let best = Infinity; let acc = 0;
      for (let i = 0; i < run.length - 1; i++) { acc += wt(run[i]); const d = Math.abs(tot - 2 * acc); if (d < best) { best = d; k = i + 1; } }
      let left = all.slice(0, k); let right = all.slice(k);
      const d = Math.abs(sum(left) - sum(right)); const heavy = sum(left) > sum(right) ? left : right;
      if (heavy.length > 1) {
        let pick = -1; let nd = d * 0.6;                                   // only when it removes 40 % or more of the difference
        for (const i of heavy) { const x = Math.abs(d - 2 * wt(run[i])); if (x < nd) { nd = x; pick = i; } }
        if (pick >= 0) {
          const heavyIsLeft = heavy === left;
          const rest = heavy.filter((i) => i !== pick);
          const more = [...(heavyIsLeft ? right : left), pick].sort((x, y) => x - y);
          left = heavyIsLeft ? rest : more; right = heavyIsLeft ? more : rest;
        }
      }
      out.push(`<div class="cg-col">${left.map(grown).join('')}</div><div class="cg-col">${right.map(grown).join('')}</div>`);
    }
    run = [];
  };
  for (const b of blocks) { if (!b?.html) continue; if (b.all) { flush(); out.push(b.html); } else run.push(b); }
  flush();
  return out.length ? `<div class="cg-masonry${cls ? ` ${cls}` : ''}">${out.join('')}</div>` : '';
}
// The head of a category, of Problemer and of search results (the services engineer may replace X.listHead).
function listHead({ count, group }) {
  const n = `${count} tjeneste${count === 1 ? '' : 'r'}`;
  if (S.query) return pageHead({ view: 'search', title: 'Søgning', eyebrow: '<span>Tjenester</span><i>/</i><span>Søgning</span>', meta: `${count} resultat${count === 1 ? '' : 'er'} for “${esc(S.query)}”` });
  if (S.view === 'problems') return pageHead({ view: 'problems', title: 'Problemer', meta: count ? `${n} kræver opmærksomhed.` : 'Ingen problemer lige nu.' });
  return pageHead({ view: S.view, title: group?.name || '', meta: `${n} i kategorien.`,
    actions: isAdminUser() ? `<button class="btn" data-action="add-service">${I.plus}Tilføj</button>` : '' });
}
// html.cg-stuck while the visible .cg-headbar sits under the bar (base.css shows the page title in it then).
function markStuck() {
  const hb = $$('.cg-headbar').find((el) => el.offsetParent);
  const edge = $('#cgBar').getBoundingClientRect().bottom;
  root.classList.toggle('cg-stuck', !!hb && window.scrollY > 8 && hb.getBoundingClientRect().top <= edge + 1);
}

// ---------- isolation ----------
const fail = (mod, what, err) => console.error(`[ny] ${mod}: ${what} failed –`, err);
let redraw = 0;
const renderSoon = () => { if (!redraw) redraw = setTimeout(() => { redraw = 0; try { if (S.settings) app.render(); } catch (e) { fail('engine', 'render', e); } }, 0); };
// What a broken hook with nothing before it answers (the engine uses the value): no attributes, not handled.
const FALLBACK = { hcRoom: '', hcDim: '', hcClick: false, keydown: false };
// X seen through a module's kit: a function assigned to it is wrapped; when it throws, the previous value comes back.
function guardedX(mod) {
  return new Proxy(X, {
    set(t, k, fn) {
      if (typeof fn !== 'function') { t[k] = fn; return true; }
      const prev = t[k];
      const wrap = function (...a) {
        try { return fn.apply(this, a); } catch (e) {
          fail(mod, `X.${String(k)}`, e);
          if (t[k] === wrap) { if (prev === undefined) delete t[k]; else t[k] = prev; }
          renderSoon();
          return typeof prev === 'function' ? prev.apply(this, a) : FALLBACK[k];
        }
      };
      t[k] = wrap; return true;
    },
    deleteProperty(t, k) { delete t[k]; return true; },
  });
}
const safe = (mod, what, fn, dflt) => (...a) => { try { return fn(...a); } catch (e) { fail(mod, what, e); return typeof dflt === 'function' ? dflt(...a) : dflt; } };

// ---------- the kit each module gets (its own copy, so errors are reported with the module's name) ----------
function kit(mod) {
  return {
    app, nav, name: mod,
    X: guardedX(mod),
    pageHead,
    masonry,
    kpiKey,
    // THE shared facts (facts pass): each is ONE definition in nav.js, and every page that shows it reads it from here
    lights: nav.lights,   // lights on: { on, total, roomsLit, rooms[] } | null – real rooms, no groups on top of their lamps
    lightsText: nav.lightsText,   // "3 lys tændt" / "Alt lys er slukket" (short: "3 tændt" / "Alt slukket")
    climate: nav.climate,         // { avg, heating, rooms, byArea } | null – the Klima chip and Varme's head
    services: nav.services,       // { total, up, warn, down, unknown, problems, text: "38 oppe · 3 nede · 9 måles ikke" }
    containers: nav.containers,   // { on, total } – the server's containers
    updates: nav.updates,         // { n, own, fam } – updates ready, as the Opdateringer page counts them
    // A tool page with its own markup: fn(classic, box) returns the page HTML, or null to leave the DOM alone (e.g. while
    // a finger is dragging a dimmer). classic() is the engine's renderer for that page; its head already comes from
    // pageHead. When fn throws, the engine's page is shown instead.
    tool(view, fn) { toolPages[view] = safe(mod, `tool(${view})`, fn, (classic) => classic()); },
    afterRender(fn) { afterRender.push(safe(mod, 'afterRender', fn)); },
    toolDone(fn) { toolDone.push(safe(mod, 'toolDone', fn)); },
    // Keyboard, before the engine's own handling (Escape chain, "/" …): return true when the key is yours.
    onKey(fn) { keyHandlers.push(safe(mod, 'onKey', fn, false)); },
    // fn(name | null) when a menu, the account popover or the palette opens or closes.
    onMenu(fn) { nav.onMenu(safe(mod, 'onMenu', fn)); },
  };
}
// The key of a classic KPI tile (X.kpis gets the engine's tile HTML strings): 'services' | 'server' | 'network' | 'dns' |
// 'home' | 'energy' | 'ha' | 'ha-wait' | 'ha-setup'.
function kpiKey(html) {
  const m = /data-open="([\w-]+)"/.exec(html);
  if (m) return { unraid: 'server', unifi: 'network', adguard: 'dns', 'home-assistant': 'ha' }[m[1]] || m[1];
  if (html.includes('data-action="filter-problems"')) return 'services';
  if (/data-price|energy-tile/.test(html)) return 'energy';
  if (html.includes('class="people"')) return 'home';
  if (html.includes('Venter på forbindelse')) return 'ha-wait';
  return 'ha-setup';
}
const cg = kit('foundation');

// ---------- hooks (each is one `if (X.name)` in app.js; CONTRACT.md lists them) ----------
X.chrome = () => $('#themeColor')?.setAttribute('content', nav.THEME_COLOR[root.dataset.theme === 'light' ? 'light' : 'dark']);
X.nav = () => nav.renderNav();
X.setNavOpen = (on) => (on ? nav.openMenu(nav.menuOpen() || 'huset') : nav.closeMenu());
X.resize = () => { nav.renderNav(); markStuck(); };
X.pageHead = pageHead;
X.listHead = listHead;
// Keep the reader's place across a page redraw (user 2026-11-15: "i Varme-delen springer den til top af sig selv når jeg er
// nede ved ventilation"). The engine replaces a whole tool page with innerHTML every few seconds; WebKit (Safari, the iPhone
// app) has no scroll anchoring and jumps – to the top when the focused control goes. The place before the redraw is put back
// right after it and in the next frames, unless the person has scrolled since (wheel, finger, keys) or the page changed.
// A page still moving when it redraws (a finger on it, or the glide after a swipe on iOS – that glide sends scroll events but
// no touchmove) is never pulled back: only a jump that comes out of the redraw itself is undone.
let keep = null; let lastInput = 0; let lastScroll = 0; let touching = false;
for (const ev of ['wheel', 'touchmove', 'keydown']) window.addEventListener(ev, () => { lastInput = performance.now(); }, { capture: true, passive: true });
window.addEventListener('touchstart', () => { touching = true; lastInput = performance.now(); }, { capture: true, passive: true });
window.addEventListener('touchend', () => { touching = false; lastInput = performance.now(); }, { capture: true, passive: true });
window.addEventListener('scroll', () => { lastScroll = performance.now(); }, { passive: true });
X.tool = (view, classic, box) => {
  const t = performance.now();
  keep = touching || t - lastScroll < 700 ? null : { view, x: window.scrollX, y: window.scrollY, at: t };
  return toolPages[view] ? toolPages[view](classic, box) : classic();
};
X.toolDone = (view, box) => {
  for (const fn of toolDone) fn(view, box); markStuck();
  const k = keep; keep = null;
  if (!k || k.view !== view) return;
  const back = () => { if (lastInput <= k.at && S.view === k.view && Math.abs(window.scrollY - k.y) > 2) window.scrollTo(k.x, k.y); };
  back(); requestAnimationFrame(back); setTimeout(back, 150);
};
X.afterRender = () => { for (const fn of afterRender) fn(); markStuck(); };
// The shell only works with data and without the login page or the Face ID lock in front of it.
const shellReady = () => !!(S.settings && S.me) && !document.body.classList.contains('locked') && !root.classList.contains('app-locked');
X.keydown = (e) => {
  const pal = (e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey);
  if (!shellReady()) return pal || e.key === '/';                // login, lock, before data: these keys do nothing at all
  for (const fn of keyHandlers) if (fn(e)) return true;
  const el = document.activeElement;
  const typing = /INPUT|TEXTAREA|SELECT/.test(el?.tagName) || el?.isContentEditable;
  if (pal) { e.preventDefault(); nav.toggleMenu('palette'); return true; }
  if (!typing && e.key === '/') { e.preventDefault(); nav.openMenu('palette'); return true; }
  if (!typing && e.key === '[') return true;                     // the classic sidebar's shortcut: nothing to collapse here
  return false;
};
// Styring's dimmer (material, base.css ".cg-range / .hc-dim"): the slider track's fill follows --dim (1–100) on the input.
// A foundation default – tools-house may replace X.hcDim, but must keep --dim on the input.
X.hcDim = (e) => ` style="--dim:${Number(e.b) || 100}"`;
document.addEventListener('input', (ev) => { const r = ev.target; if (r?.matches?.('input.hc-dim, input.cg-range')) r.style.setProperty('--dim', r.value); });
// X.card, X.hero, X.alerts are free for services.js / home.js (see CONTRACT.md).

window.addEventListener('scroll', () => { if (!markStuck.q) { markStuck.q = true; requestAnimationFrame(() => { markStuck.q = false; markStuck(); }); } }, { passive: true });

nav.init(cg);
// Close an open menu / sheet / palette when the page changes by any route (a word in the bar or dock, the brand,
// a link in the page, back/forward) – the menu always belongs to the page it was opened on.
let lastPage = null;
// A view fades in when the page changes (SPEC D11.7) – only then, never on the periodic re-render: .cg-enter on the
// canvas restarts the cg-view animation of base.css and is taken off again when it has run.
const pageEl = $('#page');
let enterT = 0;
function enterView() {
  if (!pageEl || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  pageEl.classList.remove('cg-enter'); void pageEl.offsetWidth; pageEl.classList.add('cg-enter');
  clearTimeout(enterT); enterT = setTimeout(() => pageEl.classList.remove('cg-enter'), 400);
}
// The footer (facts pass): one quiet line, the version only – the services count, the HA version and its connection are
// facts the pages already show (Server row, Tjenester menu, the attention banner). The engine writes #foot first.
afterRender.push(() => {
  const f = $('#foot'); if (!f || !S.version) return;
  const html = `<span>Kontrolrum ${esc(S.version)}</span>`;
  if (f.dataset.cgFoot !== html || f.childElementCount !== 1) { f.innerHTML = html; f.dataset.cgFoot = html; }
});
afterRender.unshift(() => {
  const page = `${S.view}|${S.app || ''}|${S.query || ''}`;
  if (lastPage !== null && page !== lastPage && nav.menuOpen() && nav.menuOpen() !== 'palette') nav.closeMenu();
  if (page !== lastPage && !S.app) enterView();
  lastPage = page;
});

// For debugging from the console and from kr-shot "eval:" steps: kr.S, kr.X, kr.PG, kr.cg, kr.areas (module → 'ok' | error)
const areas = {};
window.kr = { S, X, PG: app.PG, cg, areas };
// Loaded in parallel, initialised in a fixed order (home, services, tools-house, tools-ops, palette).
const loaded = await Promise.allSettled(AREAS.map((mod) => import(`./${mod}.js`)));
loaded.forEach((r, i) => {
  const mod = AREAS[i];
  try {
    if (r.status === 'rejected') throw r.reason;
    r.value.init(kit(mod));
    areas[mod] = 'ok';
  } catch (e) { areas[mod] = String(e?.message || e); fail(mod, 'load/init', e); }
});
if (S.settings) renderSoon();                                    // the hooks of late modules apply from here on
