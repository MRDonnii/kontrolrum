// Kontrolrum frontend. Plain ES modules, no build step.
import { CTL_CSS, ctlBattery, ctlLine, ctlParts, ctlStatus, ctlSummary, ctlTips, ctlTrack } from './vendor/charge-timeline.js';
import { canEmbed, embedSrc, appHash, appFromHash, viaPublicName, appOpenPath } from './embed.js';
import { ACTIVE_KEY, DesktopPlayer } from './desktop-player.js';
import { writeCollapsed, isToggleShortcut, isTypingTarget, collapseScope, toggleLabel, railLabel, railCount, SETTINGS_MIN } from './nav-collapse.js';
import { menuFor as settingsMenu, resolve as settingsResolve, defaultPath as settingsDefault, sectionOf as settingsSection, hashOf as settingsHash, search as settingsSearch, SERVICE_SEGMENTS, typedFields } from './settings-menu.js';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
// The design registry. The classic page leaves it empty, so every `if (X.name)` below is skipped there. The new page
// (public/ny/, js/cg.js) registers its renderers here; the hooks are described in CONTRACT.md of that build.
export const X = {};

const S = {
  settings: null,
  services: [],
  adapters: [],
  icons: [],
  ha: { status: {}, states: {}, counts: null, links: {} },
  me: null,
  users: [],
  version: '',
  view: 'home', // 'home' | group id | 'problems' | 'updates'
  updates: null, // administrators: { ready, connected, items, job } (server/updates.js)
  query: '',
  openId: null,
  app: null, // id of the app shown inside Kontrolrum ("embed"), or null
  bp: loadBrowserProbes(),
};

const isAdminUser = () => S.me?.role === 'admin';
// The overview is on screen (not another view, and no app shown inside Kontrolrum on top of it).
const homeShown = () => S.view === 'home' && !S.app;
function applyChrome() {
  if (X.chrome) return X.chrome();
  document.getElementById('themeColor')?.setAttribute('content', document.documentElement.dataset.theme === 'light' ? '#eef1f6' : '#0a0c11');
}
const canControl = () => isAdminUser() || !!S.me?.rights?.control;
const panel = (k) => isAdminUser() || !!S.me?.panels?.[k];

// ---------- formatting ----------
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (n, d = 0) => (n == null || isNaN(n) ? '–' : Number(n).toLocaleString('da-DK', { maximumFractionDigits: d, minimumFractionDigits: 0 }));
const ent = (id) => (id ? S.ha.states[id] : undefined);
const num = (id) => { const e = ent(id); if (!e) return null; const n = parseFloat(e.s); return isNaN(n) ? null : n; };
const st = (id) => ent(id)?.s;
// This home's own entity names, server name and house name come from the local setup (Indstillinger → Installation) –
// nothing of a particular home is built into the page. A blank prefix gives an id that never exists ("-" is not allowed).
const urId = (x, dom = 'sensor') => `${dom}.${S.settings?.ha?.unraid || '-'}_${x}`;
const agId = (x, dom = 'sensor') => `${dom}.${S.settings?.ha?.adguard || '-'}_${x}`;
const serverName = () => S.settings?.serverName || 'Server';
const houseName = () => S.settings?.home?.name || S.settings?.fallbacks?.houseName || '';
const NET = () => S.settings?.network || {};
const reOf = (p) => { try { return p ? new RegExp(p) : null; } catch { return null; } };
const containerSwitchRe = () => reOf(String(S.settings?.ha?.containerPattern || '').replace(/\{slug\}\$?$/, ''));
const netDevices = () => { const re = reOf(NET().devices); return re ? Object.keys(S.ha.states).filter((k) => re.test(k)) : []; };
const publicHost = () => (S.settings?.passkeyHosts || [])[0] || '';
const unit = (id) => ent(id)?.a?.unit_of_measurement || '';
// HA data is usable while connected or while reconnecting with last known states.
const haOk = () => !!S.ha.status.connected || Object.keys(S.ha.states || {}).length > 0;

function ago(ts) {
  if (!ts) return '–';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return `${s} s siden`;
  if (s < 3600) return `${Math.round(s / 60)} min siden`;
  return `${Math.round(s / 3600)} t siden`;
}
function since(iso) {
  if (!iso) return '–';
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (isNaN(d)) return '–';
  const days = Math.floor(d / 86400); const h = Math.floor((d % 86400) / 3600);
  return days ? `${days} d ${h} t` : `${h} t ${Math.floor((d % 3600) / 60)} min`;
}
function hostOf(url) {
  try { const u = new URL(url); return (u.host + (u.pathname !== '/' ? u.pathname : '')).replace(/\/$/, ''); } catch { return url || ''; }
}

// ---------- icons ----------
const STATUS_ICON = {
  up: '<svg viewBox="0 0 12 12"><circle cx="6" cy="6" r="5"/></svg>',
  warn: '<svg viewBox="0 0 12 12"><path d="M6 .8 11.4 10.6H.6Z"/></svg>',
  down: '<svg viewBox="0 0 12 12"><rect x="1.2" y="1.2" width="9.6" height="9.6" rx="2"/></svg>',
  unknown: '<svg viewBox="0 0 12 12"><circle cx="6" cy="6" r="4.2"/></svg>',
};
const I = {
  ext: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4Z"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  server: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/></svg>',
  wifi: '<svg viewBox="0 0 24 24"><path d="M2 8.8a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M3 11 12 4l9 7M5 10v10h14V10"/></svg>',
  bolt: '<svg viewBox="0 0 24 24"><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/></svg>',
  ha: '<svg viewBox="0 0 24 24"><path d="M12 3 3 10.5V21h18V10.5L12 3Z"/><circle cx="12" cy="14" r="2.5"/><path d="M12 16.5V21M9.5 12.5 7 10M14.5 12.5 17 10"/></svg>',
  play: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="14" rx="3"/><path d="M10 8.5v5l4.5-2.5z"/><path d="M8 21h8"/></svg>',
  cloud: '<svg viewBox="0 0 24 24"><path d="M7 18h10.5a4 4 0 0 0 0-8h-.6A5.5 5.5 0 0 0 6.3 11.5 3.3 3.3 0 0 0 7 18Z"/><path d="M12 11v5M9.5 13.5 12 16l2.5-2.5"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  cube: '<svg viewBox="0 0 24 24"><path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L3.5 9.7l5.9-.9L12 3.5Z"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5h.01"/></svg>',
  cal: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  go: '<svg class="go" viewBox="0 0 24 24"><path d="M7 17 17 7M9 7h8v8"/></svg>',
  fan: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="2"/><path d="M12 10c0-4 1-7 4-7s3 4-2 7M14 12c4 0 7 1 7 4s-4 3-7-2M12 14c0 4-1 7-4 7s-3-4 2-7M10 12c-4 0-7-1-7-4s4-3 7 2"/></svg>',
  code: '<svg viewBox="0 0 24 24"><path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/></svg>',
  grid: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>',
};
const WX = {
  sunny: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  'clear-night': '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>',
  partlycloudy: '<path d="M8 4.5V3M3.5 9H2M4.6 5.6l-1-1M12.4 5.6l1-1"/><path d="M5.5 11.5a3.5 3.5 0 0 1 6.3-2.6"/><path d="M8 20h9.5a3.5 3.5 0 0 0 0-7h-.4A5 5 0 0 0 7.5 14 3 3 0 0 0 8 20Z"/>',
  cloudy: '<path d="M7 19h10.5a4 4 0 0 0 0-8h-.6A5.5 5.5 0 0 0 6.3 12.5 3.3 3.3 0 0 0 7 19Z"/>',
  rainy: '<path d="M7 15h10.5a4 4 0 0 0 0-8h-.6A5.5 5.5 0 0 0 6.3 8.5 3.3 3.3 0 0 0 7 15Z"/><path d="M8 18l-1 2.5M12 18l-1 2.5M16 18l-1 2.5"/>',
  pouring: '<path d="M7 14h10.5a4 4 0 0 0 0-8h-.6A5.5 5.5 0 0 0 6.3 7.5 3.3 3.3 0 0 0 7 14Z"/><path d="M8 17l-1.5 4M12 17l-1.5 4M16 17l-1.5 4"/>',
  snowy: '<path d="M7 14h10.5a4 4 0 0 0 0-8h-.6A5.5 5.5 0 0 0 6.3 7.5 3.3 3.3 0 0 0 7 14Z"/><path d="M8 18h.01M12 20h.01M16 18h.01M10 21.5h.01M14 21.5h.01"/>',
  fog: '<path d="M4 9h16M3 13h18M5 17h14"/>',
  lightning: '<path d="M7 14h10.5a4 4 0 0 0 0-8h-.6A5.5 5.5 0 0 0 6.3 7.5 3.3 3.3 0 0 0 7 14Z"/><path d="m12.5 15-2 3.5h3l-2 3.5"/>',
  windy: '<path d="M3 9h11a3 3 0 1 0-3-3M3 15h15a3 3 0 1 1-3 3M3 12h8"/>',
};
WX['lightning-rainy'] = WX.lightning; WX['snowy-rainy'] = WX.snowy; WX.hail = WX.pouring; WX['windy-variant'] = WX.windy; WX.exceptional = WX.cloudy;
const WX_DA = { sunny: 'Sol', 'clear-night': 'Klart', partlycloudy: 'Delvist skyet', cloudy: 'Skyet', rainy: 'Regn', pouring: 'Skybrud', snowy: 'Sne', 'snowy-rainy': 'Slud', fog: 'Tåge', lightning: 'Torden', 'lightning-rainy': 'Torden og regn', windy: 'Blæst', 'windy-variant': 'Blæst', hail: 'Hagl', exceptional: 'Usædvanligt' };
const wxIcon = (s, cls = 'wx') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${WX[s] || WX.cloudy}</svg>`;

// A service's own colour (Indstillinger → Tjenester, 1.101.0): the icon's background. The server takes only these keys.
const SVC_COLORS = [['grey', 'Grå', '#8e8e93'], ['orange', 'Orange', '#ff9f0a'], ['yellow', 'Gul', '#ffd60a'], ['green', 'Grøn', '#30d158'], ['teal', 'Turkis', '#40c8e0'], ['blue', 'Blå', '#0a84ff'], ['purple', 'Lilla', '#bf5af2'], ['red', 'Rød', '#ff453a']];
const svcColor = (svc) => SVC_COLORS.find(([k]) => k === svc?.color)?.[2] || '';
const rgba = (hex, a) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;
const svcColorStyle = (svc) => { const c = svcColor(svc); return c ? ` style="background:${rgba(c, 0.3)};box-shadow:inset 0 0 0 1.5px ${rgba(c, 0.6)}"` : ''; };
const MONO = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'];
function iconHtml(svc, size = '') {
  if (svc.icon) {
    const src = /^(https?:)?\//.test(svc.icon) ? svc.icon : `/icons/${svc.icon}`;
    return `<div class="app-icon ${size}"${svcColorStyle(svc)}><img src="${esc(src)}" alt=""></div>`;
  }
  const h = [...(svc.name || '?')].reduce((a, c) => a + c.charCodeAt(0), 0);
  const letters = (svc.name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return `<div class="app-icon ${size}"><div class="mono" style="background:${svcColor(svc) || MONO[h % MONO.length]}">${esc(letters)}</div></div>`;
}

// ---------- API ----------
async function api(path, opts = {}) {
  const headers = { 'content-type': 'application/json' };
  const r = await fetch(path, { ...opts, headers: { ...headers, ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.startsWith('/api/auth/')) { showAuth(data.setupRequired ? 'setup' : 'login'); throw new Error('Log ind igen'); }
  if (r.status === 423 && data.locked) { showLock(); throw new Error('Kontrolrum er låst'); }
  if (!r.ok) throw Object.assign(new Error(data.error || `HTTP ${r.status}`), { status: r.status, data });
  return data;
}

// A new address on another host (1.103.1): the server keeps a stored login, key or token away from it until the admin
// chooses here – "Behold login" sends it to the new host, "Slet login" clears it, "Annuller" saves nothing.
let keepDlg = null;
function askKeepLogin({ name, hosts }) {
  const text = `${name} har fået en ny adresse: ${hosts.join(', ')}. Det gemte login (nøgle, adgangskode eller token) sendes ikke dertil, før du vælger.`;
  // no <dialog> (Safari before 15.4, older WebViews): two plain questions, so Annuller never deletes anything by itself
  if (typeof HTMLDialogElement !== 'function' || !HTMLDialogElement.prototype.showModal) {
    if (confirm(`${text}\n\nOK = behold login til den nye adresse`)) return Promise.resolve('keep');
    return Promise.resolve(confirm('Slet det gemte login og gem den nye adresse?\n\nAnnuller = gem intet') ? 'clear' : null);
  }
  if (!keepDlg) {
    keepDlg = document.createElement('dialog'); keepDlg.className = 'st-ask kr-ask'; keepDlg.setAttribute('aria-labelledby', 'krAskH');
    keepDlg.innerHTML = `<form method="dialog"><h3 id="krAskH" class="kr-ask-h">Skal login følge med til den nye adresse?</h3><p class="st-ask-t kr-ask-t"></p>
      <div class="st-ask-b kr-ask-b"><button type="submit" value="" class="btn">Annuller</button><span class="sp"></span><button type="submit" value="clear" class="btn danger">Slet login</button><button type="submit" value="keep" class="btn primary">Behold login</button></div></form>`;
    document.body.append(keepDlg);
  }
  keepDlg.querySelector('.kr-ask-t').textContent = text;
  keepDlg.returnValue = '';
  return new Promise((resolve) => {
    keepDlg.addEventListener('close', () => resolve(keepDlg.returnValue || null), { once: true });
    keepDlg.showModal(); keepDlg.querySelector('[value=""]').focus();
  });
}
// api() for a change that may move an address: on the server's question (409 keepLogin) ask, then send again with the answer.
async function apiKeep(path, opts) {
  try { return await api(path, opts); } catch (err) {
    if (err.status !== 409 || !err.data?.keepLogin) throw err;
    const pick = await askKeepLogin(err.data.keepLogin);
    if (!pick) throw new Error('Ikke gemt – intet er ændret');
    const r = await api(path, { ...opts, body: { ...opts.body, keepLogin: pick === 'keep' } });
    apiKeep.note = pick === 'keep' ? 'login følger med til den nye adresse' : 'det gemte login er slettet';
    return r;
  }
}
// what the last apiKeep() chose, once, for the caller's "Gemt …" toast
const keepNote = () => { const n = apiKeep.note; apiKeep.note = ''; return n ? ` – ${n}` : ''; };

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 3200);
}

// ---------- browser-side probes (for hosts the server cannot reach, e.g. macvlan IPs) ----------
function loadBrowserProbes() { try { return JSON.parse(localStorage.getItem('kr-bp') || '{}'); } catch { return {}; } }
async function browserProbe(svc) {
  const ctl = new AbortController();
  const t0 = performance.now();
  const timer = setTimeout(() => ctl.abort(), 5000);
  let res;
  try {
    await fetch(svc.url, { mode: 'no-cors', cache: 'no-store', signal: ctl.signal });
    res = { state: 'up', ms: Math.round(performance.now() - t0), at: Date.now() };
  } catch {
    res = { state: 'down', ms: null, error: ctl.signal.aborted ? 'Timeout' : 'Kan ikke nås fra browseren', at: Date.now() };
  } finally { clearTimeout(timer); }
  const rec = (S.bp[svc.id] ||= { history: [] });
  rec.last = res;
  rec.history.push({ t: res.at, ms: res.ms, s: res.state });
  if (rec.history.length > 60) rec.history.splice(0, rec.history.length - 60);
}
async function runBrowserProbes() {
  await Promise.all(S.services.filter((s) => s.probe === 'browser' && !s.disabled && s.url).map((s) => browserProbe(s).then(render)));
  localStorage.setItem('kr-bp', JSON.stringify(S.bp));
  render();
}

// ---------- derived status ----------
function linkOf(svc) { return S.ha.links?.[svc.id] || {}; }
function kumaState(prefix) {
  if (!prefix) return null;
  const id = Object.keys(S.ha.states).find((k) => new RegExp(`^sensor\\.${prefix}_status(_\\d+)?$`).test(k));
  return id ? st(id) : null;
}

function statusOf(svc) {
  if (svc.disabled) return { state: 'unknown', label: 'Deaktiveret' };
  if (svc.monitor === false) return { state: 'unknown', label: 'Ikke overvåget', src: 'off' };
  let p = null; let src = null;
  if (svc.probe === 'browser') { p = S.bp[svc.id]?.last; src = 'browser'; }
  else if (svc.probe !== 'none') { p = svc.probeResult; src = 'server'; }
  if (p && typeof p === 'object') {
    if (p.state === 'up') return { state: 'up', label: p.ms != null ? `${p.ms} ms` : 'Online', p, src };
    if (p.state === 'warn') return { state: 'warn', label: `HTTP ${p.code}`, p, src };
    return { state: 'down', label: 'Nede', detail: p.error || (p.code ? `HTTP ${p.code}` : ''), p, src };
  }
  if (svc.statusEntity && ent(svc.statusEntity)) {
    const on = st(svc.statusEntity) === 'on';
    const lbl = specials[svc.special]?.statusLabel?.(svc);
    return on ? { state: 'up', label: lbl || 'Online', src: 'ha' } : { state: 'down', label: 'Offline', src: 'ha' };
  }
  if (svc.probe === 'none' && svc.adapter && svc.adapterResult) {
    const r = svc.adapterResult;
    if (r.ok && r.waiting && !r.data?.version && r.data?.note) return { state: 'unknown', label: 'Venter', detail: r.data.note, src: 'api' };   // HA right after a restart (hainfo.js)
    if (r.ok) return { state: 'up', label: r.data?.version || 'OK', src: 'api' };
    if (/^(Privat repo|GitHub-grænse|Mangler|Udfyld)/.test(r.error || '')) return { state: 'unknown', label: 'Ingen data', detail: r.error, src: 'api' };
    return { state: 'warn', label: 'API-fejl', detail: r.error, src: 'api' };
  }
  if (svc.probe === 'none' && svc.haMetrics?.length && haOk()) {
    const e = ent(svc.haMetrics[0].entity);
    return e && !['unavailable', 'unknown'].includes(e.s) ? { state: 'up', label: 'Live', src: 'ha' } : { state: 'down', label: 'Utilgængelig', src: 'ha' };
  }
  const k = kumaState(linkOf(svc).kuma || svc.kuma);
  if (k === 'up') return { state: 'up', label: 'Online', src: 'kuma' };
  if (k === 'down') return { state: 'down', label: 'Nede', src: 'kuma' };
  const c = linkOf(svc).container;
  if (c && ent(c)) return st(c) === 'on' ? { state: 'up', label: 'Kører', src: 'container' } : { state: 'down', label: 'Stoppet', src: 'container' };
  return { state: 'unknown', label: svc.probe === 'browser' ? 'Måler…' : 'Link', src: null };
}

function statusBadge(s, compact = false) {
  // On cards an "up" state that only says the response time becomes a dot; the ms moves to the card foot.
  if (compact && s.state === 'up' && /^\d+\s?ms$/.test(s.label)) return `<span class="status up dot" data-tip="${esc(s.detail || `Oppe · svarer på ${s.label}`)}" aria-label="Oppe">${STATUS_ICON.up}</span>`;
  return `<span class="status ${s.state}" ${s.detail ? `data-tip="${esc(s.detail)}"` : ''}>${STATUS_ICON[s.state]}${esc(s.label)}</span>`;
}

function historyOf(svc) {
  return svc.probe === 'browser' ? (S.bp[svc.id]?.history || []) : (svc.history || []);
}

// One configured HA metric: { label, entity, unit?, digits?, on?, off?, format? }.
function haMetric(m) {
  const e = ent(m.entity);
  if (!e) return { label: m.label, value: '–' };
  const domain = m.entity.split('.')[0];
  if (domain === 'update') {
    const pending = e.s === 'on';
    // show: 'latest' – for update entities whose "latest version" is a text such as "40 opdateringer" (Kiosk Warden's OS updates).
    if (m.show === 'latest') return { label: m.label, value: pending ? e.a.latest_version : 'opdateret', state: pending ? 'warning' : undefined, tip: e.a.release_summary || e.a.installed_version || '' };
    return { label: m.label, value: e.a.installed_version || e.s, state: pending ? 'warning' : undefined, tip: pending ? `Ny version: ${e.a.latest_version}` : 'Opdateret' };
  }
  if (['binary_sensor', 'switch', 'light', 'input_boolean'].includes(domain) && (e.s === 'on' || e.s === 'off')) {
    const on = e.s === 'on';
    return { label: m.label, value: on ? (m.on || 'til') : (m.off || 'fra'), state: m.bad === e.s ? 'critical' : m.warn === e.s ? 'warning' : undefined };
  }
  if (e.s === 'unavailable' || e.s === 'unknown') return { label: m.label, value: '–' };
  if (m.format === 'duration') {
    const v = parseFloat(e.s); const u = e.a.unit_of_measurement;
    const min = u === 's' ? v / 60 : u === 'h' ? v * 60 : u === 'd' ? v * 1440 : v;
    const d = Math.floor(min / 1440); const hh = Math.floor((min % 1440) / 60);
    return { label: m.label, value: d ? `${d} d ${hh} t` : `${hh} t ${Math.round(min % 60)} m` };
  }
  if (m.format === 'date' || /^\d{4}-\d{2}-\d{2}T/.test(e.s)) {
    const d = new Date(e.s);
    if (!isNaN(d)) return { label: m.label, value: d.toLocaleDateString('da-DK', { day: 'numeric', month: 'short' }) };
  }
  const n = parseFloat(e.s);
  if (!isNaN(n) && /^-?[\d.]+$/.test(e.s)) {
    const digits = m.digits ?? (Math.abs(n) < 10 && n % 1 ? 1 : 0);
    return { label: m.label, value: nf(n, digits), unit: m.unit ?? e.a.unit_of_measurement ?? '' };
  }
  return { label: m.label, value: e.s };
}

// Bars for machine data: configured HA meters + gauge metrics from adapters/specials.
function metersOf(svc) {
  const ha = haOk() ? (svc.haMeters || []).map((m) => {
    const v = num(m.entity);
    return { label: m.label, value: v, max: m.max || 100, unit: m.unit ?? (unit(m.entity) === '%' ? '%' : unit(m.entity) || '%') };
  }) : [];
  const g = metricsOf(svc).filter((m) => m.gauge != null).map((m) => ({ label: m.label, value: m.gauge * 100, max: 100, unit: m.unit || '%', raw: m.value }));
  return [...ha, ...g].slice(0, 4);
}

// Card/drawer metrics: configured HA metrics, then adapter data (or an HA-backed special).
function metricsOf(svc) {
  const ha = haOk() ? (svc.haMetrics || []).map(haMetric) : [];
  const r = svc.adapterResult;
  const sp = specials[svc.special];
  return [...ha, ...(sp ? sp.metrics(svc) : []), ...(r?.ok ? (r.data?.metrics || []) : [])];
}

function pctMetric(label, id, max = 100, u = '%') {
  const v = num(id);
  return { label, value: nf(v, 0), unit: v == null ? '' : u, state: v / max > 0.9 ? 'critical' : v / max > 0.75 ? 'warning' : undefined, gauge: v == null ? undefined : v / max };
}

function containerSwitches() {
  return Object.keys(S.ha.states).filter((k) => containerSwitchRe()?.test(k)).sort();
}

const specials = {
  ma: {
    metrics: () => {
      const players = (S.ha.ma || []).map(ent).filter(Boolean);
      if (!players.length) return [];
      return [
        { label: 'Spiller nu', value: players.filter((e) => e.s === 'playing').length },
        { label: 'Afspillere', value: players.length },
        { label: 'Tilgængelige', value: players.filter((e) => e.s !== 'unavailable').length },
      ];
    },
  },
  ha: {
    metrics: () => {
      if (!haOk()) return [];
      const c = S.ha.counts || {};
      return [
        { label: 'Version', value: S.ha.status.version || '–' },
        { label: 'Lys tændt', value: c.lights_on ?? '–' },
        { label: 'Utilgængelige', value: c.unavailable ?? '–', state: c.unavailable > 50 ? 'warning' : undefined },
        { label: 'Opdateringer', value: c.updates ? c.updates.length : '–', state: c.updates?.length ? 'warning' : undefined },
        { label: 'Automationer', value: c.automations_on ?? '–' },
        { label: 'Oppe', value: ent('sensor.system_monitor_last_boot') ? since(st('sensor.system_monitor_last_boot')).replace(/ min$/, ' m') : (st('sensor.home_assistant_uptime') || '–') },
        { label: 'Seneste backup', value: st('sensor.backup_last_successful_automatic_backup') ? ago(new Date(st('sensor.backup_last_successful_automatic_backup')).getTime()).replace(' siden', '') : '–', state: st('binary_sensor.backups_stale') === 'on' ? 'critical' : undefined },
        { label: 'Entiteter', value: c.entities ? nf(c.entities) : '–' },
        pctMetric('CPU', 'sensor.system_monitor_processor_use'),
        pctMetric('RAM', 'sensor.system_monitor_memory_use_percent'),
        pctMetric('Disk', 'sensor.system_monitor_disk_use_percent_config'),
      ];
    },
  },
  unraid: {
    metrics: () => {
      if (!haOk()) return [];
      return [
        pctMetric('CPU', urId('cpu_usage')),
        pctMetric('RAM', urId('ram_usage')),
        pctMetric('Temp', urId('cpu_temperature'), 100, '°'),
        pctMetric('Array', urId('array_usage')),
        { label: 'Docker', value: `${containerSwitches().filter((k) => st(k) === 'on').length}/${containerSwitches().length}` },
        { label: 'Effekt', value: nf(num(urId('cpu_power'))), unit: 'W' },
        { label: 'Oppe', value: since(st(urId('up_since'))) },
        { label: 'Notifikationer', value: nf(num(urId('active_notifications'))) },
      ];
    },
  },
  unifi: {
    metrics: () => {
      if (!haOk()) return [];
      return [
        { label: 'Klienter', value: nf(totalClients()) },
        { label: 'IoT', value: nf(sumOf(NET().iot)) },
        pctMetric('Gateway CPU', NET().cpu),
      ];
    },
  },
  'adguard-ha': {
    metrics: () => {
      if (!haOk()) return [];
      const prot = st(agId('protection', 'switch'));
      return [
        { label: 'Beskyttelse', value: prot === 'on' ? 'til' : prot === 'off' ? 'fra' : '–', state: prot === 'off' ? 'critical' : undefined },
        { label: 'Forespørgsler', value: nf(num(agId('dns_queries'))) },
        { label: 'Blokeret', value: nf(num(agId('dns_queries_blocked_ratio')), 1), unit: '%' },
      ];
    },
  },
};

const BAMBU_DA = { running: 'Printer', prepare: 'Forbereder', pause: 'Pause', finish: 'Færdig', failed: 'Fejlet', idle: 'Klar', slicing: 'Slicer', offline: 'Offline', unknown: '–' };
function hours(h) {
  if (h == null) return '–';
  const m = Math.round(h * 60);
  return m >= 60 ? `${Math.floor(m / 60)} t ${m % 60} min` : `${m} min`;
}
const bp = (svc, key) => `sensor.${svc.haPrefix}_${key}`;
const bambuPrinting = (svc) => ['running', 'prepare', 'pause'].includes(st(bp(svc, 'print_status')));
specials.bambu = {
  statusLabel: (svc) => (bambuPrinting(svc) ? `${BAMBU_DA[st(bp(svc, 'print_status'))]} ${nf(num(bp(svc, 'print_progress')))}%` : 'Online'),
  metrics: (svc) => {
    if (!haOk() || !ent(bp(svc, 'print_status'))) return [];
    const s = st(bp(svc, 'print_status'));
    const err = st(`binary_sensor.${svc.haPrefix}_print_error`) === 'on' || st(`binary_sensor.${svc.haPrefix}_hms_errors`) === 'on';
    const out = [{ label: 'Status', value: err ? 'Fejl' : (BAMBU_DA[s] || s), state: err || s === 'failed' ? 'critical' : undefined }];
    if (bambuPrinting(svc)) {
      out.push({ label: 'Fremdrift', value: nf(num(bp(svc, 'print_progress'))), unit: '%' });
      out.push({ label: 'Tilbage', value: hours(num(bp(svc, 'remaining_time'))) });
    }
    out.push({ label: 'Dyse', value: nf(num(bp(svc, 'nozzle_temperature'))), unit: '°C' });
    out.push({ label: 'Bed', value: nf(num(bp(svc, 'bed_temperature'))), unit: '°C' });
    if (!bambuPrinting(svc)) out.push({ label: 'AMS fugt', value: nf(num(bp(svc, 'ams_humidity'))), unit: '%' });
    return out;
  },
};

function bambuDetail(svc) {
  const p = svc.haPrefix;
  const cam = `image.${p}_camera_image`;
  const printing = bambuPrinting(svc);
  const trays = [1, 2, 3, 4].map((i) => bp(svc, `ams_tray_${i}`)).filter((id) => ent(id));
  const light = `light.${p}_chamber_light`;
  const kv = (label, v) => (v && v !== 'unknown' && v !== 'unavailable' ? `<span class="k">${label}</span><span class="v">${esc(v)}</span>` : '');
  return `${ent(cam) ? `<div class="d-section"><h4>Kamera</h4><img class="cam" src="/api/ha/image?entity=${encodeURIComponent(cam)}&v=${encodeURIComponent(st(cam))}" alt="Kamerabillede fra printeren"></div>` : ''}
    <div class="d-section"><h4>${printing ? 'Printer nu' : 'Seneste job'}</h4>
      ${printing ? `<div class="meter" style="margin-bottom:10px"><i style="width:${nf(num(bp(svc, 'print_progress')))}%"></i></div>` : ''}
      <div class="kv">
        ${kv('Job', st(bp(svc, 'task_name')))}
        ${kv('Status', BAMBU_DA[st(bp(svc, 'print_status'))] || st(bp(svc, 'print_status')))}
        ${kv('Lag', ent(bp(svc, 'total_layers')) ? `${st(bp(svc, 'current_layer'))} af ${st(bp(svc, 'total_layers'))}` : '')}
        ${printing ? kv('Tilbage', hours(num(bp(svc, 'remaining_time')))) : ''}
        ${kv('Færdig kl.', st(bp(svc, 'end_time')) && !isNaN(new Date(st(bp(svc, 'end_time')))) ? new Date(st(bp(svc, 'end_time'))).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' }) : '')}
        ${kv('Filament', ent(bp(svc, 'print_weight')) ? `${nf(num(bp(svc, 'print_weight')), 1)} g · ${nf(num(bp(svc, 'print_length')), 1)} m` : '')}
        ${kv('Plade', st(bp(svc, 'print_bed_type'))?.replace(/_/g, ' '))}
        ${kv('Hastighed', st(bp(svc, 'speed_profile')))}
      </div></div>
    <div class="d-section"><h4>Temperaturer</h4><div class="d-metrics">
      <div class="d-metric"><div class="k">Dyse</div><div class="v">${nf(num(bp(svc, 'nozzle_temperature')))}<small> / ${nf(num(bp(svc, 'nozzle_target_temperature')))} °C</small></div></div>
      <div class="d-metric"><div class="k">Bed</div><div class="v">${nf(num(bp(svc, 'bed_temperature')))}<small> / ${nf(num(bp(svc, 'bed_target_temperature')))} °C</small></div></div>
      <div class="d-metric"><div class="k">AMS</div><div class="v">${nf(num(bp(svc, 'ams_temperature')), 1)}<small> °C · ${nf(num(bp(svc, 'ams_humidity')))} %</small></div></div>
    </div></div>
    ${trays.length ? `<div class="d-section"><h4>AMS-spoler</h4><div class="list">${trays.map((id, i) => `<div class="list-item"><span class="t">Spole ${i + 1}</span><span class="m">${esc(st(id))}</span></div>`).join('')}
      ${ent(bp(svc, 'external_spool_external_spool')) ? `<div class="list-item"><span class="t">Ekstern spole</span><span class="m">${esc(st(bp(svc, 'external_spool_external_spool')))}</span></div>` : ''}</div></div>` : ''}
    <div class="d-section"><h4>Printer</h4>
      ${ent(light) ? toggleRow(light, 'Kammerlys', '', ['Tændt', 'Slukket', 'Sluk', 'Tænd']) : ''}
      <div class="kv" style="margin-top:6px">
        ${kv('Navn', st(bp(svc, 'printer_name')))}
        ${kv('IP', st(bp(svc, 'ip_address')))}
        ${kv('Dyse', ent(bp(svc, 'nozzle_diameter')) ? `${st(bp(svc, 'nozzle_diameter'))} mm · ${st(bp(svc, 'nozzle_type'))?.replace(/_/g, ' ')}` : '')}
        ${kv('Driftstimer', ent(bp(svc, 'total_usage_hours')) ? `${nf(num(bp(svc, 'total_usage_hours')))} t` : '')}
        ${kv('WiFi', ent(bp(svc, 'wifi_signal')) ? `${st(bp(svc, 'wifi_signal'))} dBm` : '')}
        ${kv('Firmware', st(`binary_sensor.${p}_firmware_update`) === 'on' ? 'opdatering klar' : 'opdateret')}
      </div></div>`;
}

function totalClients() {
  const n = NET();
  return sumOf([n.clients, ...(n.iot || []), n.guest, ...(n.other || [])]);
}
function sumOf(ids) {
  return [].concat(ids || []).filter(Boolean).reduce((s, id) => s + (num(id) || 0), 0);
}

// ---------- sparkline ----------
function sparkSvg(svc, w = 160, h = 28) {
  const hist = historyOf(svc);
  if (hist.length < 2) return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"></svg>`;
  const vals = hist.map((x) => x.ms).filter((x) => x != null);
  const max = Math.max(20, ...vals) * 1.15;
  const step = w / (hist.length - 1);
  const pts = []; const downs = [];
  hist.forEach((x, i) => {
    const X = (i * step).toFixed(1);
    if (x.s === 'down' || x.ms == null) downs.push(X);
    else pts.push(`${X},${(h - 3 - (x.ms / max) * (h - 6)).toFixed(1)}`);
  });
  const last = hist[hist.length - 1];
  const lastPt = last.ms != null && last.s !== 'down' ? pts[pts.length - 1].split(',') : null;
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" data-spark="${esc(svc.id)}">
    ${pts.length > 1 ? `<polygon class="area" points="0,${h} ${pts.join(' ')} ${pts[pts.length - 1].split(',')[0]},${h}"/><polyline points="${pts.join(' ')}" vector-effect="non-scaling-stroke"/>` : ''}
    ${downs.map((X) => `<rect class="down" x="${X - 1}" y="${h - 4}" width="2.5" height="4" rx="1"/>`).join('')}
    ${lastPt ? `<circle class="last" cx="${lastPt[0]}" cy="${lastPt[1]}" r="3" vector-effect="non-scaling-stroke"/>` : ''}
  </svg>`;
}

// ---------- calendar next to the clock ----------
async function loadCalendar(force = false) {
  if (!force && S.cal && Date.now() - S.cal.at < 4 * 60_000) return renderAgenda();
  try { S.cal = { ...(await api('/api/calendar?days=7')), at: Date.now() }; } catch { /* keep last */ }
  renderAgenda();
}

const calColor = (cals, id) => MONO[Math.max(0, cals.findIndex((c) => c.entity === id)) % MONO.length];
const calName = (cals, id) => cals.find((c) => c.entity === id)?.name || id;
function calEvents(cal) {
  const cals = cal?.calendars || [];
  const allDayOnly = new Set(cals.filter((c) => c.allDay).map((c) => c.entity));
  const parse = (v, allDay) => (allDay ? new Date(`${v}T00:00:00`) : new Date(v));
  return (cal?.events || [])
    .filter((e) => e.allDay || !allDayOnly.has(e.calendar))
    .map((e) => ({ ...e, s: parse(e.start, e.allDay), e: parse(e.end, e.allDay) }))
    .sort((x, y) => (x.s - y.s) || (y.allDay - x.allDay));
}
function dayLabel(d) {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - t) / 86400e3);
  if (diff <= 0) return 'I dag';
  if (diff === 1) return 'I morgen';
  const w = new Date(d).toLocaleDateString('da-DK', { weekday: 'short' }).replace('.', '');
  return `${w.charAt(0).toUpperCase() + w.slice(1)} ${new Date(d).getDate()}.`;
}

// Compact "next appointments" list next to the clock; tap opens the full calendar.
function renderAgenda() {
  const box = $('#agenda');
  const cals = S.cal?.calendars || [];
  if (!cals.length) { box.hidden = true; return; }
  box.hidden = false;
  const now = new Date();
  const list = calEvents(S.cal).filter((e) => (e.allDay ? e.e > now : e.e > now));
  const rows = list.slice(0, 5).map((e) => {
    const time = e.allDay ? 'Heldag' : (e.s < now ? 'Nu' : e.s.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' }));
    const day = e.s < now ? 'I dag' : dayLabel(e.s);
    return `<div class="ag-row" style="--c:${calColor(cals, e.calendar)}"><span class="ag-day-l">${esc(day)}</span><span class="ag-time">${esc(time)}</span>
      <span class="ag-title">${esc(e.summary || '(uden titel)')}</span><span class="ag-who"><i></i>${esc(calName(cals, e.calendar))}</span></div>`;
  }).join('');
  setHtml(box, `<div class="card-head"><span>${I.cal}Næste aftaler</span><span class="more">${list.length > 5 ? `+${list.length - 5} · ` : ''}Se alle ›</span></div>
    <div class="ag-rows">${rows || '<div class="ag-empty">Ingen aftaler de næste dage</div>'}</div>`);
}

async function openCalendar() {
  const m = $('#modal'); m.hidden = false;
  $('#modalBody').innerHTML = `<div class="m-head"><h2>Kalender</h2><button class="icon-btn close-x" data-close aria-label="Luk">${I.x}</button></div><div class="m-body"><p>Henter…</p></div>`;
  let cal;
  try { cal = await api('/api/calendar?days=14'); } catch (e) { $('#modalBody .m-body').innerHTML = `<p>${esc(e.message)}</p>`; return; }
  S.calHidden ||= new Set(JSON.parse(localStorage.getItem('kr-cal-hidden') || '[]'));
  const draw = () => {
    const cals = cal.calendars || [];
    const evs = calEvents(cal).filter((e) => !S.calHidden.has(e.calendar));
    const days = [];
    for (let n = 0; n < 14; n++) {
      const a = new Date(); a.setHours(0, 0, 0, 0); a.setDate(a.getDate() + n);
      const b = new Date(a); b.setDate(b.getDate() + 1);
      const list = evs.filter((e) => e.s < b && e.e > a);
      if (!list.length && n > 1) continue;
      days.push(`<div class="cal-day ${n === 0 ? 'today' : ''}"><div class="cal-date"><b>${esc(dayLabel(a))}</b><span>${a.toLocaleDateString('da-DK', { day: 'numeric', month: 'long' })}</span></div>
        <div class="cal-evs">${list.length ? list.map((e) => `<div class="cal-ev" style="--c:${calColor(cals, e.calendar)}">
          <span class="cal-t">${e.allDay ? 'Hele dagen' : `${e.s < a ? '…' : e.s.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}–${e.e.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}`}</span>
          <span class="cal-s">${esc(e.summary || '(uden titel)')}${e.location ? `<small>${esc(e.location)}</small>` : ''}</span><span class="cal-who"><i></i>${esc(calName(cals, e.calendar))}</span></div>`).join('') : '<div class="ag-empty">Intet planlagt</div>'}</div></div>`);
    }
    $('#modalBody .m-body').innerHTML = `<div class="cal-filter">${cals.map((c) => `<button class="cal-chip ${S.calHidden.has(c.entity) ? 'off' : ''}" data-calf="${esc(c.entity)}" style="--c:${calColor(cals, c.entity)}"><i></i>${esc(c.name)}</button>`).join('')}</div>
      <div class="cal-list">${days.join('') || '<p>Ingen aftaler de næste 14 dage.</p>'}</div>`;
  };
  draw();
  $('#modalBody').onclick = (e) => {
    const c = e.target.closest('[data-calf]'); if (!c) return;
    const id = c.dataset.calf; S.calHidden.has(id) ? S.calHidden.delete(id) : S.calHidden.add(id);
    localStorage.setItem('kr-cal-hidden', JSON.stringify([...S.calHidden])); draw();
  };
}

// ---------- Protect camera in the top bar: rotate active cameras, else a fixed fallback ----------
const CAM_REASON = { person_detected: 'Person', vehicle_detected: 'Køretøj', animal_detected: 'Dyr', motion: 'Bevægelse' };
const CAM_PRIO = { person_detected: 3, vehicle_detected: 2, animal_detected: 1, motion: 0 };
function activeCams() {
  const now = Date.now();
  const vehicleCams = S.settings.overview.vehicleCams || [];
  const list = (S.ha.cams || []).map((c) => {
    const hits = {};
    for (const sid of c.sensors) {
      const e = ent(sid); if (!e) continue;
      const kind = sid.slice(`binary_sensor.${c.base}_`.length);
      const on = e.s === 'on';
      if (on || (e.lc && now - e.lc * 1000 < 60_000)) hits[kind] = on;
    }
    // A vehicle on any other camera (and nothing more interesting) is ignored, including the motion it triggers.
    if ('vehicle_detected' in hits && !vehicleCams.includes(c.base)) {
      if (!('person_detected' in hits) && !('animal_detected' in hits)) return null;
      delete hits.vehicle_detected;
    }
    const kinds = Object.keys(hits).sort((a, b) => CAM_PRIO[b] - CAM_PRIO[a]);
    return kinds.length ? { ...c, reason: CAM_REASON[kinds[0]], live: hits[kinds[0]] } : null;
  }).filter(Boolean);
  if (X.camOk) return list.filter((c) => X.camOk(c));
  return list;
}
const fallbackBase = () => localStorage.getItem('kr-cam-fallback') || S.settings.overview.camFallback;
const fallbackCam = () => (S.ha.cams || []).find((c) => c.base === fallbackBase()) || (S.ha.cams || [])[0];
const heroCam = { tick: 0, entity: null, loadedAt: 0, base: null };
const heroCam2 = { entity: null, loadedAt: 0, base: null };
// Autoskift on: rotate between cameras with activity (else the fixed one). Off: stay on the pinned camera (per browser).
const camAuto = () => localStorage.getItem('kr-cam-auto') !== 'off';
const pinnedCam = () => (S.ha.cams || []).find((c) => c.base === localStorage.getItem('kr-cam-pin')) || fallbackCam();
// Big screens get a second camera next to the first.
const WIDE_CAMS = window.matchMedia('(min-width: 2200px)');
const fallback2Base = () => localStorage.getItem('kr-cam-fallback2') || S.settings.overview.camFallback2 || S.settings.fallbacks?.camFallback2 || '';

// ---------- live video from go2rtc over our own WebSocket (MSE / fMP4), same protocol as go2rtc's video-rtc.js ----------
const LIVE_CODECS = ['avc1.640029', 'avc1.64002A', 'avc1.640033', 'hvc1.1.6.L153.B0'];
// The video's picture right now as a JPEG (same-origin MSE: the canvas is not tainted), at most 1280 wide; null without one.
function grabFrame(v) {
  try {
    if (!v || v.readyState < 2 || !v.videoWidth) return null;
    const k = Math.min(1, 1280 / v.videoWidth); const cv = document.createElement('canvas');
    cv.width = Math.round(v.videoWidth * k); cv.height = Math.round(v.videoHeight * k);
    cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.85);
  } catch { return null; }
}
// Watchdog against a silent live stream (QA 2026-11-18): after sleep/wake or a network change the WebSocket can stay open and
// deliver nothing – the video froze on its last frame and never reconnected (onclose never came).
// Tuned to the real streams (1.80.1, 20 min against the house's go2rtc: Protect substreams 15–30 fps, a keyframe every 2–4 s,
// data every 33–66 ms, never a pause – also in a still scene; only the first keyframe takes up to 4 s): a stream counts as
// stalled only when NO DATA arrives – 10 s without a message (20 s before the first), or nothing within 4 s of a resume
// (visible again, online, pageshow, focus, the machine slept, a native shell's "kr-resume"). Data that flows while the
// picture stands still (no new decoded frame for 10 s – a decoder that lost its place) is first nudged back to the live edge
// (nudge); only if it is still frozen 10 s later is it dropped. Then onStall(why): the caller drops it like a lost stream – the
// picture on screen stays, a new stream connects in the background and takes over on its first frame. Nothing is checked
// while the page is hidden (the streams are stopped then).
const LIVE_STALL_MS = 10_000, LIVE_FIRST_MS = 20_000, LIVE_RESUME_MS = 4000;
const liveWatched = new Set();
let liveTick = Date.now();
const liveFrames = (v) => { try { const q = v.getVideoPlaybackQuality?.(); if (q) return q.totalVideoFrames; } catch { /* none */ } return v.currentTime; };
function liveWatch(v, onStall, nudge = null) {
  const now = Date.now();
  const w = { v, onStall, nudge, at: now, got: 0, fed: 0, f: undefined, fAt: now, armed: false, nudged: 0, due: 0, dueFrom: 0 };
  w.data = () => { w.got = Date.now(); };                 // a WebSocket message arrived
  w.feed = () => { w.fed = Date.now(); };                 // MSE appended it (kept for callers of 1.75.0)
  w.stop = () => { liveWatched.delete(w); };
  liveWatched.add(w);
  return w;
}
function liveResume() {
  const now = Date.now();
  for (const w of liveWatched) if (w.at < now && !w.due) { w.dueFrom = now; w.due = now + LIVE_RESUME_MS; w.fAt = now; }
}
function liveCheck() {
  const now = Date.now();
  if (now - liveTick > 15_000) liveResume();            // the timers stood still: the machine slept
  liveTick = now;
  if (document.hidden) return;
  for (const w of [...liveWatched]) {
    const f = liveFrames(w.v);
    const got = Math.max(w.got, w.fed);                  // (a caller without data() still counts its appends)
    if (w.f === undefined) { w.f = f; w.fAt = now; } else if (f !== w.f) { w.armed = true; w.f = f; w.fAt = now; w.nudged = 0; }
    let why = null;
    if (w.due) {
      if (now < w.due) continue;
      if (got < w.dueFrom) why = 'resume'; else w.due = w.dueFrom = 0;
    }
    if (!why && (got ? now - got > LIVE_STALL_MS : now - w.at > LIVE_FIRST_MS)) why = 'silent';
    if (!why && w.armed && now - w.fAt > LIVE_STALL_MS) {
      if (w.nudge && !w.nudged) { w.nudged = now; w.fAt = now; try { w.nudge(); } catch { /* fine */ } liveReport(w.v, 'nudge'); }
      else why = 'frozen';
    }
    if (why) { w.stop(); try { w.onStall(why); } catch (e) { console.warn('[live] stall:', e); } }
  }
}
// What happens to the streams in the browser goes to the server log ([klient] … live), at most one line a minute per page with
// the counts since the last one – so a misbehaving browser (a webview, the tunnel) can be seen without a recording.
const liveStats = { at: Date.now(), n: {} };
function liveReport(v, what) {
  const at = (sel) => !!v?.closest?.(sel);
  const k = `${v?.closest?.('[data-home-cam]')?.dataset.homeCam || (at('#heroCam2') && 'top2') || (at('#heroCam') && 'top') || (at('.cam-big') && 'big') || '?'}:${what}`;
  liveStats.n[k] = (liveStats.n[k] || 0) + 1;
  if (Date.now() - liveStats.at < 60_000) return;
  const ua = window.__krDesktop ? 'app' : /Chrome\/(\d+)/.exec(navigator.userAgent)?.[0] || /Version\/([\d.]+).*Safari/.exec(navigator.userAgent)?.[0] || navigator.userAgent.slice(-30);
  reportError('live', `${ua} ${location.protocol.slice(0, -1)} ${Object.entries(liveStats.n).map(([x, c]) => `${x}×${c}`).join(' ')}`);
  liveStats.at = Date.now(); liveStats.n = {};
}
setInterval(liveCheck, 2000);
for (const ev of ['online', 'pageshow', 'focus', 'kr-resume']) window.addEventListener(ev, liveResume);
document.addEventListener('visibilitychange', () => { if (!document.hidden) liveResume(); });
// No blink (owner 2026-11-18, also after 1.75.0): a new connection plays in a twin video UNDER the one on screen (rendered, not
// seen); only when it has decoded and painted a frame does the old one fade out over it (a cross-fade) and go – the picture on
// screen is never emptied while a stream reconnects (lost, silent, back from hidden). The element on screen carries the id.
// A new camera in the slot fades the old picture out to the new camera's still (paintCamSlot loads it first). Retries back off
// (1 s, 5 s … 30 s). No MSE, or no H.264/H.265 decoder (WebKitGTK without gst-libav): no stream – the still only.
const LIVE_FADE = 400;
function liveFreeV(v) { if (!v) return; try { v.removeAttribute('src'); v.srcObject = null; v.load(); } catch { /* fine */ } }
// first painted frame of a video (requestVideoFrameCallback; else 'playing'/'timeupdate')
// – and only while it can really show one: not during its first seek to the live edge (measured on the real streams: the old
// picture was let go 1 frame too early when the callback came with readyState 1)
function onFirstFrame(v, cb) {
  const ready = () => v.readyState >= 2 && !v.seeking && v.videoWidth > 0 && (v.getVideoPlaybackQuality?.().totalVideoFrames ?? 1) > 0;
  if (v.requestVideoFrameCallback) { const tick = () => { if (ready()) cb(); else v.requestVideoFrameCallback(tick); }; v.requestVideoFrameCallback(tick); return; }
  const t = () => { if (!ready()) return; v.removeEventListener('timeupdate', t); v.removeEventListener('playing', t); cb(); };
  v.addEventListener('playing', t); v.addEventListener('timeupdate', t);
}
// How this browser can play live: MSE/ManagedMediaSource over our WebSocket, else the native HLS of iPhones and iPads (go2rtc's
// HLS through /api/hls, inline and muted), else not at all (the page then says it shows stills). A browser that has MSE but never
// gets a stream going on it (no data at all) moves to HLS for the rest of the visit.
const liveCodecs = (MS) => LIVE_CODECS.filter((c) => { try { return MS.isTypeSupported(`video/mp4; codecs="${c}"`); } catch { return false; } }).join();
const canHls = () => { try { return !!document.createElement('video').canPlayType('application/vnd.apple.mpegurl'); } catch { return false; } };
let liveForceHls = false;
function liveMode() {
  const MS = window.ManagedMediaSource || window.MediaSource;
  if (MS && !liveForceHls && liveCodecs(MS)) return 'mse';
  return canHls() ? 'hls' : null;
}
// opts.hd: 'auto' (the main stream on screens from 1000 px), 'always' (a camera opened large), 'never' (the grid: substreams)
function makeLive(videoSel, onRetry = () => renderHeroCam(true), opts = {}) {
  const L = { ws: null, base: null, shown: null, playing: false, retry: null, fails: 0, next: null, lostAt: 0 };
  // a stream that stays away (45 s): the frozen picture fades to the still underneath (refreshed meanwhile)
  L.fadeOut = () => {
    const v = $(videoSel); if (!v || !v.classList.contains('on') || L.next) return;
    L.shown = null; v.classList.remove('on'); setTimeout(() => { if (!v.classList.contains('on')) liveFreeV(v); }, LIVE_FADE);
  };
  // keep = the picture stays (frozen on its last frame) until a new stream of the same camera replaces it
  L.stop = (keep = true) => {
    clearTimeout(L.retry); L.retry = null; L.w?.stop(); L.w = null;
    if (L.ws) { L.ws.onclose = null; L.ws.close(); }
    L.ws = null; L.base = null; L.playing = false;
    if (L.next) { liveFreeV(L.next); L.next.remove(); L.next = null; }
    const v = $(videoSel);
    if (!v || keep || !v.classList.contains('on')) return;
    L.shown = null; v.classList.remove('on');
    setTimeout(() => { if (!v.classList.contains('on')) liveFreeV(v); }, LIVE_FADE);
  };
  L.start = (base) => {
    const MS = window.ManagedMediaSource || window.MediaSource;
    const v0 = $(videoSel);
    const mode = liveMode();
    if (!v0 || !mode) return false;
    const codecs = mode === 'mse' ? liveCodecs(MS) : '';
    if (L.base === base && (L.ws || L.retry)) return true;
    if (L.cam !== base) { L.cam = base; L.fails = 0; L.lostAt = 0; }  // (L.base is cleared between retries)
    L.stop(L.shown === base);                                       // another camera: its picture fades to this one's still
    L.base = base;
    // the element on screen holds a picture (or is fading out): the new stream gets a twin under it
    let v = v0;
    if (v0.classList.contains('on') || v0.getAttribute('src') || v0.srcObject) {
      v = v0.cloneNode(false); v.removeAttribute('id'); v.removeAttribute('data-camlive'); v.removeAttribute('src'); v.classList.remove('on');
      v.muted = true; v.playsInline = true; v0.before(v); L.next = v;
    }
    v.classList.add('on');                                          // transparent until it has a frame
    // Full resolution (the camera's main stream) on real screens; phones keep the light substream.
    const hd = opts.hd === 'always' || (opts.hd !== 'never' && window.matchMedia('(min-width: 1000px)').matches) ? '?hd=1' : '';
    let sb = null; const queue = []; let gotData = false;
    const hlsConn = { readyState: 1, onclose: null, close() { try { v.pause(); } catch { /* fine */ } } };
    const ws = mode === 'hls' ? hlsConn : new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live/${encodeURIComponent(base)}${hd}`);
    L.ws = ws;
    if (mode === 'hls') {
      v.src = `/api/hls/${encodeURIComponent(base)}/stream.m3u8${hd}`;
      for (const ev of ['timeupdate', 'progress']) v.addEventListener(ev, () => { if (L.ws === ws) w.data(); });
      v.addEventListener('error', () => lost('hlserror'));
    } else {
    ws.binaryType = 'arraybuffer';
    const ms = new MS();
    const pump = () => {
      if (!sb || sb.updating) return;
      if (queue.length) { try { sb.appendBuffer(queue.shift()); } catch { /* full or closed */ } return; }
      // Keep ~10 s in the buffer and stay at the live edge.
      try {
        const b = sb.buffered;
        if (b.length) {
          const endT = b.end(b.length - 1);
          if (endT - v.currentTime > 2.5) v.currentTime = endT - 0.4;
          if (endT - b.start(0) > 20) sb.remove(b.start(0), endT - 10);
        }
      } catch { /* ignore */ }
    };
    const send = () => ws.send(JSON.stringify({ type: 'mse', value: codecs }));
    ms.addEventListener('sourceopen', () => {
      if (!window.ManagedMediaSource) URL.revokeObjectURL(v.src);
      if (ws.readyState === 1) send(); else ws.addEventListener('open', send, { once: true });
    }, { once: true });
    if (window.ManagedMediaSource) { v.disableRemotePlayback = true; v.srcObject = ms; } else { v.src = URL.createObjectURL(ms); }
    ws.onmessage = (e) => {
      w.data(); gotData = true;
      if (typeof e.data === 'string') {
        let msg = null; try { msg = JSON.parse(e.data); } catch { return; }
        if (msg.type === 'mse' && !sb) { try { sb = ms.addSourceBuffer(msg.value); sb.mode = 'segments'; sb.addEventListener('updateend', () => { w.feed(); pump(); }); } catch { ws.close(); } }
        return;
      }
      queue.push(e.data); if (queue.length > 120) queue.splice(0, queue.length - 120);
      pump();
    };
    }
    // the first painted frame: this video goes on screen, the old picture fades out over it
    onFirstFrame(v, () => {
      if (L.ws !== ws) return;
      L.playing = true; L.fails = 0; L.lostAt = 0; L.shown = base;
      if (v === L.next) {
        L.next = null; const old = $(videoSel);
        if (old && old !== v) { if (old.id) v.id = old.id; if (old.dataset.camlive) v.dataset.camlive = old.dataset.camlive; old.removeAttribute('id'); old.removeAttribute('data-camlive'); old.classList.remove('on'); setTimeout(() => { liveFreeV(old); old.remove(); }, LIVE_FADE); }
      }
      v.dispatchEvent(new Event('kr-live'));
    });
    // lost (closed, or silent: the watchdog) – the picture on screen stays; the first retry is quick, repeats back off
    const lost = (why = 'closed') => {
      if (L.ws !== ws) return;
      w.stop(); if (L.w === w) L.w = null; liveReport(v, why);
      if (mode === 'mse' && why === 'silent' && !gotData && canHls()) liveForceHls = true;
      L.ws = null; L.playing = false; L.fails++; if (!L.lostAt) L.lostAt = Date.now();
      if (v === L.next) { liveFreeV(v); v.remove(); L.next = null; }
      const pause = L.fails === 1 ? 1000 : Math.min(30_000, 5000 * 2 ** Math.min(L.fails - 2, 3));
      L.retry = setTimeout(() => { L.retry = null; if (L.base === base) { L.base = null; onRetry(base); } }, pause);
    };
    const nudge = () => { try { const b = sb?.buffered; if (b?.length) v.currentTime = b.end(b.length - 1) - 0.3; } catch { /* fine */ } v.play().catch(() => {}); };
    const w = L.w = liveWatch(v, (why) => { if (L.ws !== ws) return; ws.onclose = null; try { ws.close(); } catch { /* closed */ } lost(why); }, nudge);
    if (mode === 'mse') ws.onclose = (e) => lost(`closed${e?.code ? e.code : ''}`);
    v.play().catch(() => {});
    return true;
  };
  return L;
}
const live = makeLive('#heroCamVideo');
const live2 = makeLive('#heroCam2Video');
// The camera picked in the cameras window: live in full resolution too.
const liveBig = makeLive('#camBigVideo', (base) => { if (!$('#modal').hidden && $('#camBigVideo')) liveBig.start(base); }, { hd: 'always' });
const liveStop = () => { live.stop(); live2.stop(); };
document.addEventListener('visibilitychange', () => { if (document.hidden) liveStop(); else renderHeroCam(true); });
WIDE_CAMS.addEventListener('change', () => renderHeroCam(true));
const camSnap = (base) => `/api/cam/${encodeURIComponent(base)}?b=${Date.now()}`;
const snap = (entity) => `/api/ha/image?entity=${encodeURIComponent(entity)}&b=${Date.now()}`;

// One camera slot: label, live video and the snapshot underneath (shown while live starts, and as fallback).
// A new camera in the slot (Autoskift, activity) is shown only once its still is loaded and decoded: until then the slot keeps
// what it shows (the old stream goes on for those few hundred ms) – never an empty slot or an old still of the other camera.
function loadStill(state, cur, img, then) {
  const pre = new Image();
  const put = () => { if (state.entity !== cur.camera) return; if (pre.naturalWidth) $(img).src = pre.src; then?.(); };
  pre.onload = () => { if (pre.decode) pre.decode().then(put, put); else put(); };
  pre.onerror = () => { if (state.entity === cur.camera) then?.(); };   // keep the old frame
  pre.src = camSnap(cur.base);
}
function paintCamSlot(slot, cur, { list, idx, here, fixedBadge }, force) {
  const { L, st: state, img, label } = slot;
  setHtml($(label), `<span class="hc-name">${esc(cur.name)}</span>
    ${L.playing && L.base === cur.base ? '<span class="hc-badge live-dot">Live</span>' : ''}
    ${here ? `<span class="hc-badge ${here.live ? 'live' : ''}">${STATUS_ICON[here.live ? 'down' : 'warn']}${esc(here.reason)}</span>` : fixedBadge ? '<span class="hc-badge fixed">Fast kamera</span>' : ''}
    ${list.length > 1 ? `<span class="cam-dots">${list.map((_, i) => `<i class="${i === idx ? 'on' : ''}"></i>`).join('')}</span>` : ''}`);
  // While the cameras window is open it has the focus; the top cameras pause their streams.
  const camsOpen = !$('#modal').hidden && !!$('#modalBody .cam-grid');
  if (camsOpen) L.stop();
  if (state.shown !== cur.camera) {
    if (state.entity !== cur.camera) {
      state.entity = cur.camera; state.loadedAt = Date.now();
      loadStill(state, cur, img, () => { state.shown = cur.camera; renderHeroCam(); });
    }
    return;
  }
  const isLive = !document.hidden && homeShown() && !camsOpen && L.start(cur.base);
  if (isLive && !L.playing && L.lostAt && Date.now() - L.lostAt > 45_000) L.fadeOut();
  const maxAge = isLive ? (L.playing ? 60_000 : 4000) : here ? 4000 : 15000;
  if (force || Date.now() - state.loadedAt > maxAge) { state.loadedAt = Date.now(); loadStill(state, cur, img); }
}

function renderHeroCam(force = false) {
  const box = $('#heroCam'); const box2 = $('#heroCam2');
  const cams = S.ha.cams || [];
  if (!cams.length || !haOk()) { box.hidden = true; box2.hidden = true; heroCam.list = []; heroCam2.list = []; liveStop(); return; }
  box.hidden = false;
  const auto = camAuto();
  const allAct = activeCams();
  const act = auto ? allAct : [];
  const list = act.length ? act : [auto ? fallbackCam() : pinnedCam()].filter(Boolean);
  const idx = heroCam.tick % list.length;
  const cur = list[idx];
  if (!cur) return;
  heroCam.base = cur.base; heroCam.list = list.map((c) => c.base);
  box.classList.toggle('active', act.length > 0);
  paintCamSlot({ L: live, st: heroCam, img: '#heroCamImg', label: '#heroCamLabel' }, cur, { list, idx, here: allAct.find((c) => c.base === cur.base), fixedBadge: auto }, force);

  // Second camera (big screens): other cameras with activity, else the second fixed camera.
  if (!WIDE_CAMS.matches || cams.length < 2) { box2.hidden = true; heroCam2.list = []; live2.stop(); return; }
  box2.hidden = false;
  const others = auto ? allAct.filter((c) => c.base !== cur.base) : [];
  const fb2 = cams.find((c) => c.base === fallback2Base() && c.base !== cur.base) || cams.find((c) => c.base !== cur.base);
  const list2 = others.length ? others : [fb2].filter(Boolean);
  const idx2 = heroCam.tick % list2.length;
  const cur2 = list2[idx2];
  heroCam2.base = cur2.base; heroCam2.list = list2.map((c) => c.base);
  box2.classList.toggle('active', others.length > 0);
  paintCamSlot({ L: live2, st: heroCam2, img: '#heroCam2Img', label: '#heroCam2Label' }, cur2, { list: list2, idx: idx2, here: allAct.find((c) => c.base === cur2.base), fixedBadge: true }, force);
}
setInterval(() => { heroCam.tick++; if (homeShown()) renderHeroCam(); }, 6000);
setInterval(() => { if (homeShown() && !document.hidden) renderHeroCam(); }, 4000);
// The cameras each top slot shows or rotates through (Overblik /ny/ leaves a slot's camera out of its small ones only while the
// slot stays on that one camera – a rotating slot would otherwise swap a small camera in and out every 6 s).
const heroCamLists = () => ({ top: [...(heroCam.list || [])], top2: [...(heroCam2.list || [])] });

async function openCams(initial = null) {
  const m = $('#modal'); m.hidden = false;
  liveStop();
  let selected = typeof initial === 'string' && (S.ha.cams || []).some((c) => c.base === initial) ? initial : null;
  const badge = (a) => (a ? `<span class="hc-badge ${a.live ? 'live' : ''}">${STATUS_ICON[a.live ? 'down' : 'warn']}${esc(a.reason)}</span>` : '');
  // Every camera shown here is live (owner 2026-11-18: "kamera inde i kamera siden er live og ikke opdatere hver anet sekund"): the
  // grid plays the substreams, a camera opened large the main stream. Only tiles on screen play (at most CAM_LIVE_MAX at a time);
  // the page hidden or the window closed stops them. A tile that cannot play says "Stillbillede" – it never pretends to be live.
  // The grid is built once: picking a camera only changes the big view, so the live pictures are not rebuilt.
  const CAM_LIVE_MAX = () => (window.matchMedia('(max-width: 700px)').matches ? 6 : 16);
  const grid = new Map();                                  // base -> makeLive()
  const seen = new Set();
  const liveOf = (base) => { if (!grid.has(base)) grid.set(base, makeLive(`[data-camlive="${CSS.escape(base)}"]`, () => sync(), { hd: 'never' })); return grid.get(base); };
  const open = () => !$('#modal').hidden && !!$('#modalBody [data-tile]');
  const sync = () => {
    const on = open() && !document.hidden;
    const tiles = $$('#modalBody [data-tile]');
    const want = new Set(on ? tiles.filter((t) => seen.has(t.dataset.tile) && !t.classList.contains('nopic')).slice(0, CAM_LIVE_MAX()).map((t) => t.dataset.tile) : []);
    let can = true;
    for (const t of tiles) {
      const base = t.dataset.tile;
      if (want.has(base)) { if (!liveOf(base).start(base)) can = false; } else if (grid.get(base)?.base) grid.get(base).stop();
      const L = grid.get(base);
      const mode = L?.playing ? 'live' : want.has(base) && can ? 'wait' : seen.has(base) ? 'still' : '';
      const chip = t.querySelector('.ct-mode');
      if (chip && chip.dataset.m !== mode) { chip.dataset.m = mode; chip.textContent = { live: 'Live', wait: 'Forbinder', still: 'Stillbillede' }[mode] || ''; }
    }
    const note = $('#modalBody .cam-livenote');
    if (note) {
      const capped = [...seen].filter((b) => !want.has(b) && !$(`#modalBody [data-tile="${CSS.escape(b)}"]`)?.classList.contains('nopic')).length;
      const txt = !liveMode() ? 'Live virker ikke i denne browser. Kameraerne vises som stillbilleder, der opdateres hvert 5. sekund.'
        : on && capped ? `Højst ${CAM_LIVE_MAX()} kameraer kan være live ad gangen her. Resten vises som stillbilleder.` : '';
      if (note.textContent !== txt) { note.textContent = txt; note.hidden = !txt; }
    }
  };
  openCams.sync = sync;
  const stopAll = () => { for (const L of grid.values()) L.stop(); liveBig.stop(); };
  openCams.stopAll = stopAll;
  // The big view: only this part changes when a camera is picked.
  const setBig = () => {
    const box = $('#modalBody .m-body'); const cg = $('#modalBody .cam-grid'); if (!box || !cg) return;
    liveBig.stop(false);
    box.querySelector(':scope>.cam-big')?.remove();
    for (const t of $$('#modalBody [data-tile]')) t.classList.toggle('sel', t.dataset.tile === selected);
    const big = selected && (S.ha.cams || []).find((c) => c.base === selected);
    if (!big) return;
    cg.insertAdjacentHTML('beforebegin', `<div class="cam-big"><img data-big="${esc(big.camera)}" src="${camSnap(big.base)}" alt=""><video id="camBigVideo" muted playsinline autoplay disablepictureinpicture></video><span class="hc-name">${esc(big.name)}<span class="hc-badge live-dot" hidden>Live</span></span></div>`);
    liveBig.start(big.base);
  };
  const draw = () => {
    const act = new Map(activeCams().map((c) => [c.base, c]));
    const fb = fallbackBase();
    $('#modalBody').innerHTML = `<div class="m-head"><h2>Kameraer</h2><span class="tile-note cam-count" style="margin-left:6px"></span>
      <button class="icon-btn close-x" data-close aria-label="Luk">${I.x}</button></div>
      <div class="m-body">
      <p class="tile-note cam-livenote" role="status" hidden></p>
      <div class="cam-grid">${(S.ha.cams || []).map((c) => `<div class="cam-tile ${act.has(c.base) ? 'active' : ''}" data-tile="${esc(c.base)}">
        <button class="ct-img" data-camsel="${esc(c.base)}"><img data-camimg="${esc(c.base)}" src="${camSnap(c.base)}" alt=""><video data-camlive="${esc(c.base)}" muted playsinline autoplay disablepictureinpicture></video><span class="ct-badge">${badge(act.get(c.base))}</span><span class="ct-mode" data-m=""></span></button>
        <div class="ct-foot"><b>${esc(c.name)}</b>${fb === c.base ? '<span class="ct-fixed" title="Fast kamera i toppen på denne skærm">Fast</span>' : ''}</div></div>`).join('')}</div>
      <p class="tile-note cam-setlink" style="margin-top:12px">Kameraet i toppen af Overblik og Autoskift vælges under <button class="linkish" type="button" data-settings="konto/skaerm/camPin">Indstillinger › Denne skærm ›</button></p></div>`;
    status();
    setBig();
    openCams.io?.disconnect();
    if (typeof IntersectionObserver !== 'undefined') {
      openCams.io = new IntersectionObserver((es) => { for (const e of es) { if (e.isIntersecting) seen.add(e.target.dataset.tile); else seen.delete(e.target.dataset.tile); } sync(); }, { threshold: 0.1 });
      for (const t of $$('#modalBody [data-tile]')) openCams.io.observe(t);
    } else for (const t of $$('#modalBody [data-tile]')) seen.add(t.dataset.tile);
    sync();
  };
  // In-place refresh: activity markers, and new stills only under tiles that are not playing live.
  const status = () => {
    const act = new Map(activeCams().map((c) => [c.base, c]));
    const cnt = $('#modalBody .cam-count'); if (cnt) cnt.textContent = act.size ? `${act.size} aktive lige nu` : 'Ingen aktivitet lige nu';
    for (const t of $$('#modalBody [data-tile]')) {
      const a = act.get(t.dataset.tile);
      t.classList.toggle('active', !!a);
      const holder = t.querySelector('.ct-badge'); const html = badge(a);
      if (holder && holder.innerHTML !== html) holder.innerHTML = html;
    }
    const dot = $('#modalBody .cam-big .live-dot'); if (dot) dot.hidden = !liveBig.playing;
  };
  const refresh = () => {
    for (const img of $$('#modalBody img[data-camimg]')) { if (grid.get(img.dataset.camimg)?.playing) continue; const pre = new Image(); pre.onload = () => { img.src = pre.src; }; pre.src = camSnap(img.dataset.camimg); }
    const big = $('#modalBody img[data-big]'); if (big && !liveBig.playing) { const pre = new Image(); pre.onload = () => { big.src = pre.src; }; pre.src = snap(big.dataset.big); }
  };
  draw();
  $('#modalBody').onclick = (e) => {
    const sel = e.target.closest('[data-camsel]');
    if (sel) { selected = selected === sel.dataset.camsel ? null : sel.dataset.camsel; setBig(); return; }
  };
  clearInterval(openCams.timer);
  let ticks = 0;
  openCams.timer = setInterval(() => {
    if (!open()) { clearInterval(openCams.timer); openCams.io?.disconnect(); stopAll(); return; }
    status(); sync();
    if (++ticks % 5 === 0) refresh();
  }, 1000);
}
document.addEventListener('visibilitychange', () => openCams.sync?.());

// ---------- weather ----------
async function loadWeather() {
  try { S.weather = await api('/api/weather'); } catch { /* keep */ }
  renderWeather();
}
function renderWeather() {
  const w = S.weather; const box = $('#weather');
  if (!w?.entity) { box.hidden = true; return; }
  box.hidden = false;
  const t = Number.isFinite(w.outdoor) ? w.outdoor : w.temperature;
  const today = w.daily?.[0];
  const days = (w.daily || []).slice(1, 6).map((d) => `<div class="wx-day" data-tip="${esc(WX_DA[d.c] || d.c)}${d.rain ? ` · ${nf(d.rain, 1)} mm` : ''}"><span>${esc(new Date(d.t).toLocaleDateString('da-DK', { weekday: 'short' }).replace('.', ''))}</span>${wxIcon(d.c, 'wx-sm')}<b>${nf(d.hi)}°</b><small>${nf(d.lo)}°</small></div>`).join('');
  setHtml(box, `<div class="wx-now">${wxIcon(w.condition, 'wx-big')}<div><div class="wx-temp">${nf(t, 1)}°</div><div class="wx-cond">${esc(WX_DA[w.condition] || w.condition)}</div></div></div>
    <div class="wx-meta">${today ? `<span>↑ ${nf(today.hi)}° ↓ ${nf(today.lo)}°</span>` : ''}${w.wind != null ? `<span>Vind ${nf(w.wind, 0)} m/s</span>` : ''}${w.humidity != null ? `<span>${nf(w.humidity)} % fugt</span>` : ''}${today?.rain ? `<span>${nf(today.rain, 1)} mm</span>` : ''}</div>
    <div class="wx-days">${days}</div>`);
}

// ---------- now playing (HA media players + Plex/Jellyfin/Tautulli sessions) ----------
const imgUrl = (svc, ref) => `/api/img/${encodeURIComponent(svc.id)}?r=${encodeURIComponent(ref)}`;
function nowItems() {
  const out = []; const seen = new Set();
  for (const svc of S.services) {
    for (const n of svc.adapterResult?.ok ? (svc.adapterResult.data.now || []) : []) {
      if (!['plex', 'jellyfin', 'tautulli'].includes(svc.adapter)) continue;
      const key = `${n.title}|${n.sub}`.toLowerCase(); if (seen.has(key)) continue; seen.add(key);
      out.push({ title: n.title, sub: n.sub, img: n.img ? imgUrl(svc, n.img) : null, progress: n.progress, paused: n.paused, src: svc.name, open: svc.id });
    }
  }
  // Music Assistant players first (they can be controlled from here), then other playing media players.
  const ma = new Set(S.ha.ma || []);
  const ents = Object.entries(S.ha.states).sort(([a], [b]) => (ma.has(b) ? 1 : 0) - (ma.has(a) ? 1 : 0));
  for (const [id, e] of ents) {
    if (!id.startsWith('media_player.') || e.s !== 'playing' || !e.a.media_title) continue;
    const key = `${e.a.media_title}|${e.a.media_artist || e.a.media_series_title || ''}`.toLowerCase(); if (seen.has(key)) continue; seen.add(key);
    out.push({ title: e.a.media_title, sub: [e.a.media_artist || e.a.media_series_title, e.a.app_name].filter(Boolean).join(' · '),
      img: e.a.entity_picture ? `/api/ha/image?entity=${encodeURIComponent(id)}&v=${encodeURIComponent(e.a.media_title)}` : null, src: maName(id), ma: ma.has(id) ? id : null });
  }
  return out;
}
function renderNow() {
  const items = nowItems(); const box = $('#nowStrip');
  // Hidden while nothing plays (the front page must fit the screen); the top bar's "Musik" chip opens the panel then.
  const music = (S.ha.ma || []).length && panel('home');
  box.hidden = !items.length;
  if (!items.length) return;
  setHtml(box, `<div class="np-head"><b>Afspiller nu</b><span class="meta">${items.length}</span>${music ? `<button class="btn np-music" data-music="">${MI.music}Musik</button>` : ''}</div>
    <div class="now-row">${items.map((n) => `<div class="now-tile${n.ma ? ' ma' : ''}" ${n.ma ? `data-music="${esc(n.ma)}"` : n.open ? `data-info="${esc(n.open)}"` : ''}>
      <div class="now-art">${n.img ? `<img src="${esc(n.img)}" alt="" loading="lazy">` : I.play}</div>
      <div class="now-body"><b>${esc(n.title)}</b><span>${esc(n.sub || '')}</span><small>${n.paused ? 'Pause · ' : ''}${esc(n.src)}</small>
      ${n.progress != null ? `<div class="meter"><i style="width:${(n.progress * 100).toFixed(1)}%"></i></div>` : ''}</div>
      ${n.ma && canControl() ? `<div class="now-ctl"><button class="mu-btn" data-mucmd="play_pause" data-muplayer-now="${esc(n.ma)}" aria-label="Pause" data-tip="Pause">${MI.pause}</button><button class="mu-btn" data-mucmd="next" data-muplayer-now="${esc(n.ma)}" aria-label="Næste" data-tip="Næste">${MI.next}</button></div>` : ''}</div>`).join('')}</div>`);
}

// ---------- Music Assistant (Claude AI, 2026-10-17; user: "styring ind af min music assistant") ----------
// "Musik" opens the music player page (#k=music, public/music.js): the same ha-music-card as in Home Assistant. The
// now strip on the front page keeps its pause/next buttons (/api/music/control).
const MI = {
  pause: '<svg viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" style="fill:currentColor;stroke:none"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M6 6v12l8.5-6zM16 6h2.2v12H16z" style="fill:currentColor;stroke:none"/></svg>',
};
const maName = (id) => (ent(id)?.a?.friendly_name || id.replace('media_player.', '')).replace(/ \((MA|Music Assistant)\)$/i, '');

const canMusic = () => !!(S.ha.ma || []).length && panel('home');
let musicPage = null; let musicLoading = null;
// Inside the desktop app its own speaker is the chosen one at every start of the app (public/desktop-player.js).
const desktopPlayer = new DesktopPlayer({ storage: (() => { try { return localStorage; } catch { return null; } })() });
const desktopReady = desktopPlayer.load(window.krDesktopPlayer, location.origin).then(() => chooseDesktopSpeaker());
// Does the desktop app decide the speaker? Then "Musik" in the navigation keeps it instead of following what plays elsewhere.
const desktopOwnSpeaker = () => desktopPlayer.active;
function chooseDesktopSpeaker() {
  const id = desktopPlayer.pick(S.ha.states, S.ha.ma);
  if (!id) return;
  try { localStorage.setItem(ACTIVE_KEY, JSON.stringify(id)); } catch { /* private mode */ }
  musicPage?.choose(id);
}
// The desktop app's tray menu: open a place in Kontrolrum, or make this machine the chosen speaker.
function desktopOpen(target) {
  if (target === 'music') return openMusicView(null);
  if (target === 'player') return openMusicView(desktopPlayer.speaker(S.ha.states, S.ha.ma));
  const svc = S.services.find((x) => (target === 'home-assistant' ? x.id === 'home-assistant' || /home ?assistant/i.test(x.name || '') : target === 'fleetdeck' && /fleet ?deck|winstyring/i.test(`${x.id} ${x.name}`)));
  if (!svc) return undefined;
  if (canEmbed(svc)) return openApp(svc.id);
  return window.open(openHref(svc), '_blank', 'noopener');
}
if (window.__krDesktop) window.__krDesktopOpen = desktopOpen;
// "Musik" in the navigation, the top chip or a now-playing tile (that speaker is chosen).
function openMusicView(player) {
  if (player) { try { localStorage.setItem('ha-music-card:active-player', JSON.stringify(player)); } catch { /* private mode */ } musicPage?.choose(player); }
  setNavOpen(false);
  setView('music');
}
// Room the card leaves at the bottom: the phone's tab bar.
function musicBottom() {
  const tb = $('#tabBar');
  const h = tb && getComputedStyle(tb).display !== 'none' ? tb.getBoundingClientRect().height : 0;
  return Math.round(h + (h ? 10 : 16));
}
function renderMusicView() {
  const box = $('#musicView');
  if (!box || box.hidden) return;
  if (musicPage?.card) { musicPage.setBottom(musicBottom()); musicPage.update(); return; }
  if (musicLoading) return;
  if (!box.firstChild) box.innerHTML = '<p class="empty">Henter musikken…</p>';
  musicLoading = import('/music.js').then(async ({ MusicPage }) => {
    await desktopReady;
    musicPage = musicPage || new MusicPage({ api, getStates: () => S.ha.states, userName: S.me?.name, ownSpeaker: desktopOwnSpeaker() });
    await musicPage.mount(box, musicBottom());
  }).catch((err) => { box.innerHTML = `<p class="empty">Kunne ikke hente musikken: ${esc(err.message)}</p>`; })
    .finally(() => { musicLoading = null; });
}
window.addEventListener('resize', () => { if (musicPage?.card) musicPage.setBottom(musicBottom()); });

async function maControl(player, cmd, value) {
  try { await api('/api/music/control', { method: 'POST', body: { player, cmd, value } }); }
  catch (err) { toast(err.message); }
}

// ---------- car + charging + electricity price ----------
const CAR_FIELDS = { name: 'Navn', battery: 'Batteri %', range: 'Rækkevidde', limit: 'Ladegrænse', charging: 'Lader (binary_sensor)', plugged: 'Kabel i (binary_sensor)', location: 'Position', chargerMode: 'Laderens tilstand', chargerPower: 'Ladeeffekt', session: 'Ladet denne gang (kWh)', plan: 'EV Ledger: næste ladestart (planen)', mode: 'EV Ledger: ladeplan (select)', status: 'EV Ledger: ladestatus', waitSwitch: 'EV Ledger: vent over prisgrænsen (switch)', planTarget: 'EV Ledger: planens mål-%', planCost: 'EV Ledger: planlagt pris', planEnergy: 'EV Ledger: planlagt energi', costToday: 'Pris i dag', energyToday: 'kWh i dag', energyMonth: 'kWh denne måned', costYear: 'Pris i år (med måneder)', priceTomorrow: 'Elpriser i morgen' };
const CHARGER_DA = { connected_charging: 'Lader', connected_requesting: 'Tilsluttet · lader ikke', connected_finished: 'Færdig', disconnected: 'Ikke tilsluttet' };
// EV Ledger's plans and states in Danish, as on the Tesla cards.
const MODE_DA = { smart: 'Billigst', fixed: 'Fast tid', now: 'Lad nu', price_cap: 'Prisloft', off: 'Pause', manual: 'Manuel' };
const PLAN_DA = { waiting: 'Venter på planen', starting: 'Starter', awaiting_confirmation: 'Venter på bekræftelse', paused: 'På pause', done: 'Færdig – mål nået', other_car: 'En anden bil er på laderen', plan_only: 'Venter på planen' };
const hhmm = (t) => new Date(t).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
const kr2 = (n) => (n == null || isNaN(n) ? '–' : Number(n).toLocaleString('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
// All known hourly prices (today + tomorrow when published). Quarter prices become whole hours with the hour's
// mean, as the tile and the price window count in hours.
function allPrices() {
  const c = S.settings.car || {};
  const today = ent(S.settings.overview.price)?.a?.prices || [];
  const tomorrow = ent(c.priceTomorrow)?.a?.prices || [];
  const raw = [...today, ...tomorrow].map((p) => ({ t: Date.parse(p.start), end: Date.parse(p.end), price: Number(p.price) }))
    .filter((p) => Number.isFinite(p.price) && Number.isFinite(p.t)).sort((a, b) => a.t - b.t);
  raw.forEach((p) => { if (!Number.isFinite(p.end) || p.end <= p.t) p.end = p.t + 3600e3; });
  if (raw.every((p) => p.end - p.t >= 3600e3)) return raw;
  const hours = new Map();
  raw.forEach((p) => {
    const h = new Date(p.t); h.setMinutes(0, 0, 0);
    const b = hours.get(+h) || { t: +h, end: +h + 3600e3, sum: 0, ms: 0 };
    b.sum += p.price * (p.end - p.t); b.ms += p.end - p.t; hours.set(+h, b);
  });
  return [...hours.values()].map((b) => ({ t: b.t, end: b.end, price: b.sum / b.ms }));
}
// ---------- the front page's price card (th-electricity-price-card from Home Assistant) ----------
// Loaded once through the server (/api/ha/pricecard.js); until it is defined the old energy tile shows. It gets a small
// hass of its own entities only, built from Kontrolrum's states (s/a/lc).
const PC_TAG = 'th-electricity-price-card';
function priceCardIds() {
  const pc = S.settings.priceCard; if (!pc?.url) return [];
  const out = new Set(pc.entities || []);
  const walk = (v) => { if (typeof v === 'string') { if (/^[a-z_]+\.[a-z0-9_]+$/.test(v)) out.add(v); } else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(pc.config); return [...out];
}
function priceCardReady() {
  if (!S.settings.priceCard?.url) return false;
  if (customElements.get(PC_TAG)) return true;
  if (!priceCardReady.loading) {
    priceCardReady.loading = import('/api/ha/pricecard.js').then(() => customElements.whenDefined(PC_TAG)).then(() => render())
      .catch((e) => { console.warn('Elpriskortet kunne ikke hentes', e); setTimeout(() => { priceCardReady.loading = null; }, 5 * 60_000); });
  }
  return false;
}
function priceCardHass() {
  const states = {};
  for (const id of priceCardIds()) {
    const e = ent(id); if (!e) continue;
    const t = e.lc ? new Date(e.lc * 1000).toISOString() : new Date().toISOString();
    states[id] = { entity_id: id, state: e.s, attributes: e.a || {}, last_updated: t, last_changed: t };
  }
  return { states };
}
function hydratePriceCard() {
  const box = $('[data-pricecard]'); if (!box || !customElements.get(PC_TAG)) return;
  if (!S.pcEl) { S.pcEl = document.createElement(PC_TAG); S.pcEl.setConfig({ ...S.settings.priceCard.config, fill_height: true }); }
  if (S.pcEl.parentNode !== box) box.replaceChildren(S.pcEl);
  S.pcEl.hass = priceCardHass();
}

// Cheapest run of n consecutive future hours (the current hour counts).
function cheapestRun(ps, n) {
  const fut = ps.filter((p) => p.end > Date.now());
  let best = null;
  for (let i = 0; i + n <= fut.length; i++) {
    const run = fut.slice(i, i + n);
    if (run.some((p, k) => k && p.t !== run[k - 1].end)) continue;
    const avg = run.reduce((a, p) => a + p.price, 0) / n;
    if (!best || avg < best.avg) best = { t: run[0].t, end: run[n - 1].end, avg };
  }
  return best;
}
// Small sparkline of the next 24 hours for the overview tile.
function miniPrice() {
  const ps = allPrices().filter((p) => p.end > Date.now()).slice(0, 24);
  if (ps.length < 4) return '';
  const max = Math.max(...ps.map((p) => p.price));
  const run3 = cheapestRun(ps, 3);
  return `<div class="mini-price">${ps.map((p, i) => `<i class="${i === 0 ? 'cur' : ''} ${run3 && p.t >= run3.t && p.end <= run3.end ? 'cheap' : ''}" style="height:${Math.max(6, (p.price / max) * 100).toFixed(0)}%"></i>`).join('')}</div>
    <div class="mini-axis">${ps.map((p, i) => `<span>${i % 6 === 0 ? hhmm(p.t).slice(0, 2) : ''}</span>`).join('')}</div>`;
}
const dayName = (t) => { const d = new Date(t).toDateString(); return d === new Date().toDateString() ? 'I dag' : d === new Date(Date.now() + 86400e3).toDateString() ? 'I morgen' : PRICE_DAY(t); };
const PRICE_DAY = (t) => new Date(t).toLocaleDateString('da-DK', { weekday: 'long', day: 'numeric', month: 'short' });
function openPrice() {
  const m = $('#modal'); m.hidden = false;
  const draw = () => {
    const o = S.settings.overview; const c = S.settings.car || {};
    const ps = allPrices();
    const now = Date.now();
    const curP = ps.find((p) => now >= p.t && now < p.end);
    const next = ps.find((p) => curP && p.t === curP.end);
    const days = [...new Set(ps.map((p) => new Date(p.t).toDateString()))].map((d) => ps.filter((p) => new Date(p.t).toDateString() === d));
    const stats = (arr) => { const lo = arr.reduce((a, b) => (b.price < a.price ? b : a)); const hi = arr.reduce((a, b) => (b.price > a.price ? b : a)); return { avg: arr.reduce((a, p) => a + p.price, 0) / arr.length, lo, hi }; };
    const all = ps.length ? stats(ps) : null;
    const level = (v) => (!all ? '' : v <= all.avg * 0.8 ? 'Billig' : v >= all.avg * 1.25 ? 'Dyr' : 'Normal');
    const run3 = cheapestRun(ps, 3);
    const blocks = carBlocks(c);
    const bs = blocks.length ? blocks[0].t : NaN, be = blocks.length ? blocks[blocks.length - 1].e : NaN;
    const planCost = blocks.reduce((x, b) => x + b.cost, 0), planKwh = blocks.reduce((x, b) => x + b.kwh, 0);
    const max = ps.length ? Math.max(...ps.map((p) => p.price)) : 1;
    const step = max > 4 ? 1 : max > 2 ? 0.5 : 0.25;
    const top = Math.ceil(max / step) * step || 1;
    const grid = []; for (let v = 0; v <= top + 1e-9; v += step) grid.push(v);
    const kw = num(o.power) != null ? num(o.power) / (unit(o.power) === 'kW' ? 1 : 1000) : null;
    const kpi = (k, v, sub = '') => `<div class="pz-kpi"><div class="k">${k}</div><div class="v">${v}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
    $('#modalBody').innerHTML = `<div class="m-head"><h2>Elpris</h2><span class="tile-note" style="margin-left:6px">kr/kWh inkl. moms, nettarif og afgifter</span>
      <button class="icon-btn close-x" data-close aria-label="Luk">${I.x}</button></div>
      <div class="m-body pz">
      ${!ps.length ? '<p>Ingen prisdata fra Home Assistant.</p>' : `
      <div class="pz-kpis">
        ${kpi('Lige nu', `${kr2(curP?.price ?? num(o.price))}<small>kr</small>`, curP ? `<span class="pz-lvl ${level(curP.price).toLowerCase()}">${level(curP.price)}</span> ${hhmm(curP.t)}–${hhmm(curP.end)}` : '')}
        ${next ? kpi('Næste time', `${kr2(next.price)}<small>kr</small>`, `${next.price < curP.price ? '↓' : next.price > curP.price ? '↑' : '→'} ${hhmm(next.t)}–${hhmm(next.end)}`) : ''}
        ${days.map((d, i) => { const x = stats(d); return kpi(dayName(d[0].t), `${kr2(x.avg)}<small>kr gns.</small>`, `${kr2(x.lo.price)} kl. ${hhmm(x.lo.t)} · ${kr2(x.hi.price)} kl. ${hhmm(x.hi.t)}`); }).join('')}
        ${days.length < 2 ? kpi('I morgen', '–', 'Priserne kommer ca. kl. 13') : ''}
      </div>
      <div class="pz-chart" role="img" aria-label="Elpris pr. time i dag${days.length > 1 ? ' og i morgen' : ''}">
        <div class="pz-grid">${grid.map((v) => `<div style="bottom:${(v / top) * 100}%"><span>${nf(v, 2)}</span></div>`).join('')}</div>
        <div class="pz-bars">${ps.map((p, i) => {
          const cur = p === curP, past = p.end <= now;
          const cheap = run3 && p.t >= run3.t && p.end <= run3.end;
          const car = blocks.some((b) => p.t < b.e && p.end > b.t);
          const newDay = i > 0 && new Date(p.t).getHours() === 0;
          return `<div class="pz-col ${newDay ? 'day' : ''}" data-tip="${esc(`${PRICE_DAY(p.t)} kl. ${hhmm(p.t)}–${hhmm(p.end)}: ${kr2(p.price)} kr/kWh${cheap ? ' · billigste 3 timer' : ''}${car ? ' · bilens ladetid' : ''}`)}">
            <i class="${cur ? 'cur' : ''} ${past ? 'past' : ''} ${cheap ? 'cheap' : ''}" style="height:${((p.price / top) * 100).toFixed(1)}%"></i>${car ? '<b class="car"></b>' : ''}
            ${newDay ? `<em>${esc(new Date(p.t).toLocaleDateString('da-DK', { weekday: 'short' }))}</em>` : new Date(p.t).getHours() % 3 === 0 ? `<u${new Date(p.t).getHours() % 6 === 0 ? ' class="h6"' : ''}>${new Date(p.t).getHours()}</u>` : ''}</div>`;
        }).join('')}</div>
      </div>
      <div class="pz-legend"><span><i class="cur"></i>Nu</span><span><i class="cheap"></i>Billigste 3 timer i træk</span>${blocks.length ? '<span><i class="car"></i>Bilens planlagte ladetid</span>' : ''}<span><i class="past"></i>Forbi</span></div>
      <div class="pz-cards">
        ${run3 ? kpi('Billigste 3 timer i træk', `${hhmm(run3.t)}–${hhmm(run3.end)}`, `${kr2(run3.avg)} kr/kWh i gns. · ${PRICE_DAY(run3.t)}`) : ''}
        ${blocks.length ? kpi('Bilens ladeplan', `${hhmm(bs)}–${hhmm(be)}`, `${blocks.length > 1 ? `${blocks.length} perioder · ` : ''}ca. ${kr2(planCost)} kr for ${nf(planKwh, 1)} kWh${num(c.planTarget) != null ? ` til ${nf(num(c.planTarget))} %` : ''}`) : ''}
        ${kw != null && curP ? kpi('Huset bruger nu', `${nf(kw, 2)}<small>kW</small>`, `≈ ${kr2(kw * curP.price)} kr i timen`) : ''}
        ${monthCost(c) != null ? kpi('Bilopladning denne måned', `${nf(monthCost(c), 0)}<small>kr</small>`, num(c.energyMonth) != null ? `${nf(num(c.energyMonth), 0)} kWh` : '') : ''}
      </div>
      <details class="pz-table"><summary>Alle timer som tabel</summary>
        <table><thead><tr><th>Dag</th><th>Tid</th><th style="text-align:right">kr/kWh</th></tr></thead><tbody>${ps.map((p) => `<tr class="${p === curP ? 'cur' : ''}"><td>${esc(new Date(p.t).toLocaleDateString('da-DK', { weekday: 'short', day: 'numeric' }))}</td><td>${hhmm(p.t)}–${hhmm(p.end)}</td><td style="text-align:right">${kr2(p.price)}</td></tr>`).join('')}</tbody></table></details>`}
      </div>`;
  };
  draw();
  clearInterval(openPrice.timer);
  openPrice.timer = setInterval(() => { if ($('#modal').hidden || !$('#modalBody .pz')) { clearInterval(openPrice.timer); return; } if (!$('#modalBody details[open]')) draw(); }, 60_000);
}

// The planned charging periods from EV Ledger (ms).
function carBlocks(c) {
  const a = ent(c.plan)?.a || {};
  return (Array.isArray(a.blocks) ? a.blocks : []).map((b) => ({ t: Date.parse(b.start), e: Date.parse(b.end), kwh: Number(b.kwh) || 0, cost: Number(b.cost) || 0 }))
    .filter((b) => Number.isFinite(b.t) && Number.isFinite(b.e) && b.e > Date.now()).sort((x, y) => x.t - y.t);
}
// This month's charging cost from EV Ledger's cost this year (its months, oldest first).
function monthCost(c) {
  const months = ent(c.costYear)?.a?.months;
  if (!Array.isArray(months)) return null;
  const key = new Date().toLocaleDateString('sv-SE').slice(0, 7);
  const m = months.find((x) => x?.month === key);
  return m && Number.isFinite(Number(m.cost)) ? Number(m.cost) : null;
}
// Times in the plan with a colon, like the shared timeline ("23:15").
const hmc = (t) => new Date(t).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' }).replace('.', ':');
const dayWordDa = (t) => {
  const a = new Date(); a.setHours(0, 0, 0, 0);
  const b = new Date(t); b.setHours(0, 0, 0, 0);
  const d = Math.round((b - a) / 86400e3);
  return d <= 0 ? '' : d === 1 ? 'i morgen ' : `${new Date(t).toLocaleDateString('da-DK', { weekday: 'short' }).replace('.', '')} `;
};
// EV Ledger's plan for the car strip: the timeline with its pauses, the plan in words, the answers ("Lad kun til" / "Lad
// til") and the overrides – the same as the Tesla cards (Claude AI, 2026-10-17; shared timeline in vendor/).
function carPlan(c, soc, charging) {
  const modeE = ent(c.mode); const mode = modeE?.s;
  if (!mode || ['unavailable', 'unknown'].includes(mode)) return null;
  const a = ent(c.plan)?.a || {};
  const now = Date.now();
  const blocks = (Array.isArray(a.blocks) ? a.blocks : []).map((b) => ({ t: Date.parse(b.start), e: Date.parse(b.end), kwh: Number(b.kwh) || 0, cost: Number(b.cost) || 0 }));
  const deadline = mode === 'now' ? NaN : Date.parse(a.deadline);
  const prices = (Array.isArray(a.prices) ? a.prices : []).map((x) => ({ t: Date.parse(x?.t), p: Number(x?.p) })).filter((x) => Number.isFinite(x.t) && Number.isFinite(x.p));
  const parts = mode === 'manual' ? [] : ctlParts({ now, blocks, deadline, prices, minutes: Number(a.slot_minutes) || 15 });
  const waitE = ent(c.waitSwitch);
  const above = Number(a.above_limit_kwh) || 0;
  const waiting = waitE?.s === 'on' && above >= 0.5;
  const goal = a.deadline_target != null && Number.isFinite(Number(a.deadline_target)) ? Number(a.deadline_target) : num(c.planTarget);
  const reach = a.limit_soc != null && Number.isFinite(Number(a.limit_soc)) ? Number(a.limit_soc) : null;
  const def = modeE.a?.default_mode;
  const later = (Array.isArray(a.limit_cheaper) ? a.limit_cheaper : []).reduce((m, w) => (!m || Number(w.saving) > Number(m.saving) ? w : m), null);
  const laterAt = later ? Date.parse(later.start) : NaN;
  const dayTime = (t) => `${dayWordDa(t)}${hmc(t)}`;
  const charge = parts.some((p) => p.kind === 'charge');
  const limitPrice = Number(a.price_limit);
  const track = charge ? ctlTrack(parts, {
    now, deadline, unit: 'kr',
    held: waiting && reach != null ? { reach, later: Number.isFinite(laterAt) ? dayTime(laterAt) : '' } : null,
    dear: (p) => !waiting && a.limit_ask === true && Number.isFinite(limitPrice) && p.price > limitPrice + 1e-6,
  }) : '';
  // The answer EV Ledger asks for when part of the charge is dear and waiting saves enough (once per plug-in).
  let choice = null;
  if (!waiting && a.limit_ask === true && above >= 0.5 && waitE && waitE.s !== 'unavailable') {
    const overCost = Number(a.above_limit_cost);
    choice = {
      title: `${nf(above, 1)} kWh kan lades billigere senere`,
      detail: [Number.isFinite(overCost) && overCost > 0 ? `ca. ${kr2(overCost)} kr i nat` : '', Number.isFinite(laterAt) ? `billigere ${dayTime(laterAt)}` : ''].filter(Boolean).join(' · '),
      wait: reach == null ? 'Vent med resten' : soc != null && reach <= soc + 0.5 ? 'Lad ikke i nat' : `Lad kun til ${nf(reach)} %`,
      full: goal != null ? `Lad til ${nf(goal)} %` : 'Lad til målet',
    };
  }
  const acts = [];
  if (waiting && waitE.s !== 'unavailable') acts.push({ key: 'full', label: goal != null ? `Lad til ${nf(goal)} %` : 'Lad til målet', go: true });
  if (def && mode !== def && ['now', 'off'].includes(mode)) acts.push({ key: 'back', label: `Følg planen (${MODE_DA[def] || def})` });
  // The plans the strip can switch to (the current one stays shown when it is another).
  const modes = ['smart', 'now', 'off'];
  if (!modes.includes(mode)) modes.unshift(mode);
  const opts = modeE.a?.options || [];
  const status = charge ? ctlStatus(parts, { now, charging }) : mode === 'off' ? 'På pause – planen er stoppet' : PLAN_DA[st(c.status)] || '';
  const wait = waiting ? ` · venter med ${nf(above, 1)} kWh${Number.isFinite(laterAt) ? ` til ${dayTime(laterAt)}` : ''}` : '';
  return {
    mode, def, waiting, choice, acts, modes: modes.filter((m) => opts.includes(m)),
    title: `Ladeplan · ${MODE_DA[mode] || mode}`, status, track, line: charge ? `${ctlLine(parts, now)}${wait}` : '',
    end: charge ? ctlSummary(parts).end : NaN, goal,
    aim: waiting && reach != null && reach > (soc ?? 0) ? reach : null,
  };
}
// A second tap confirms a change of the charging (as on the Tesla cards); the first arms the button for 4 s.
function carArmed(key) { return S.carArm && S.carArm.key === key && Date.now() - S.carArm.at < 4000; }

function renderCar() {
  const box = $('#carStrip');
  const c = S.settings.car || {};
  if (!panel('energy') || !haOk() || !ent(c.battery)) { box.hidden = true; return; }
  if (!document.getElementById('ctl-css')) { const el = document.createElement('style'); el.id = 'ctl-css'; el.textContent = CTL_CSS; document.head.appendChild(el); ctlTips(box, () => box); }
  const bat = num(c.battery), limit = num(c.limit), range = num(c.range);
  const mode = st(c.chargerMode);
  // The charger reports in real time; the car's own sensors can lag up to its polling interval (~11 min), so they only count without a charger.
  const hasCharger = !!mode && !['unavailable', 'unknown'].includes(mode);
  const charging = hasCharger ? mode === 'connected_charging' : st(c.charging) === 'on';
  const plugged = hasCharger ? /^connected/.test(mode) : st(c.plugged) === 'on';
  // Only shown while the charging cable is in (no charging time or plan for a car that is away or unplugged).
  box.hidden = !plugged;
  if (!plugged) return;
  const pend = S.carPending && Date.now() - S.carPending.at < 90_000 ? S.carPending : (S.carPending = null);
  const kw = num(c.chargerPower) != null ? num(c.chargerPower) / (unit(c.chargerPower) === 'W' ? 1000 : 1) : null;
  const plan = carPlan(c, bat, charging);
  const status = pend ? pend.text : charging ? `Lader · ${nf(kw, 1)} kW` : (plan && PLAN_DA[st(c.status)]) || CHARGER_DA[mode] || 'Tilsluttet';
  const aim = plan?.aim ?? plan?.goal ?? (limit != null ? limit : 100);
  const priceNow = num(S.settings.overview.price);
  const canCtl = canControl();
  const today = num(c.costToday);
  const month = monthCost(c);
  const blocks = carBlocks(c);
  const planCost = num(c.planCost), planKwh = num(c.planEnergy);
  const cstat = (k, v, tip = '') => `<div class="cl-stat" ${tip ? `data-tip="${esc(tip)}"` : ''}><span>${k}</span><b>${v}</b></div>`;
  const btn = (key, label, cls = '') => {
    const armed = carArmed(key);
    return `<button class="btn ${cls}${armed ? ' armed' : ''}" data-carset="${esc(key)}" ${pend ? 'disabled' : ''}>${esc(armed ? `Bekræft: ${label.toLowerCase()}` : label)}</button>`;
  };
  const endTxt = plan && Number.isFinite(plan.end) ? ` · færdig ca. ${dayWordDa(plan.end)}${hmc(plan.end)}` : '';
  setHtml(box, `<div class="car-card car-line ${charging ? 'charging' : ''}">
      <div class="cl-id"><b class="car-name">${esc(c.name || 'Bil')}</b><span class="car-badge ${charging ? 'on' : 'plug'}">${charging ? I.bolt : ''}${esc(status)}</span></div>
      <div class="cl-bat" data-tip="${esc(`${limit != null ? `Bilens ladegrænse ${nf(limit)} %` : ''}${plan?.aim != null ? ` · i nat ca. ${nf(plan.aim)} %, mål ${nf(plan.goal)} %` : ''}`)}">
        <b>${ctlBattery(bat, aim, charging)}${nf(bat)}<small>%</small></b>
        <span>${aim > (bat ?? 0) + 0.5 ? `→ ${nf(aim)} %${plan?.aim != null && plan.goal != null ? ` · mål ${nf(plan.goal)} %` : ''}` : ''}${range != null ? `${aim > (bat ?? 0) + 0.5 ? ' · ' : ''}${nf(range)} km` : ''}${endTxt}</span>
      </div>
      <div class="cl-stats">${charging ? cstat('Ladet nu', `${nf(num(c.session), 1)}<small>kWh</small>`, kw != null && priceNow != null ? `≈ ${kr2(kw * priceNow)} kr i timen lige nu` : '') : ''}
      ${cstat('Elpris', `${kr2(priceNow)}<small>kr</small>`)}
      ${blocks.length && planCost != null ? cstat('I planen', `${kr2(planCost)}<small>kr</small>`, planKwh != null ? `${nf(planKwh, 1)} kWh` : '') : ''}
      ${cstat('I dag', `${kr2(today)}<small>kr</small>`, num(c.energyToday) != null ? `${nf(num(c.energyToday), 1)} kWh` : '')}
      ${month != null ? cstat('Måned', `${nf(month, 0)}<small>kr</small>`, num(c.energyMonth) != null ? `${nf(num(c.energyMonth), 0)} kWh` : '') : ''}</div>
      <div class="cl-act"><button class="icon-btn" data-price data-tip="Elpris og graf" aria-label="Elpris og graf">${I.bolt}</button></div>
      ${plan ? `<div class="cl-plan">
        <div class="clp-head"><b>${esc(plan.title)}</b>${plan.status ? `<span>${esc(plan.status)}</span>` : ''}
          ${canCtl && plan.modes.length ? `<div class="clp-modes" role="group" aria-label="Ladeplan">${plan.modes.map((m) => {
            const key = `mode:${m}`, on = m === plan.mode, armed = carArmed(key);
            return `<button class="seg-btn${on ? ' on' : ''}${armed ? ' armed' : ''}" data-carset="${key}" aria-pressed="${on}" ${on || pend ? 'disabled' : ''}>${esc(armed ? 'Bekræft' : MODE_DA[m] || m)}</button>`;
          }).join('')}</div>` : ''}</div>
        ${plan.track ? `<div class="ctl-tl">${plan.track}</div>` : ''}
        ${plan.line ? `<div class="clp-line">${esc(plan.line)}</div>` : ''}
        ${plan.choice ? `<div class="clp-choice"><div><b>${esc(plan.choice.title)}</b>${plan.choice.detail ? `<span>${esc(plan.choice.detail)}</span>` : ''}</div>
          ${canCtl ? `<div class="clp-acts">${btn('wait:on', plan.choice.wait)}${btn('wait:off', plan.choice.full, 'primary')}</div>` : ''}</div>` : ''}
        ${canCtl && plan.acts.length ? `<div class="clp-acts">${plan.acts.map((x) => btn(`act:${x.key}`, x.label, x.go ? 'primary' : '')).join('')}</div>` : ''}
      </div>` : ''}
    </div>`);
  // On a narrow screen an hour tick can run into "klar i morgen 04:45": such ticks give way.
  const end = box.querySelector('.ctl-t.end');
  if (end) { const e = end.getBoundingClientRect(); for (const t of box.querySelectorAll('.ctl-t:not(.end)')) { const r = t.getBoundingClientRect(); t.style.visibility = r.right > e.left - 4 && r.left < e.right + 4 ? 'hidden' : ''; } }
}

// A charging change from the car strip: first tap arms, the second sends it to EV Ledger (plan, answer or override).
async function carSet(key) {
  const c = S.settings.car || {};
  if (!carArmed(key)) {
    S.carArm = { key, at: Date.now() };
    clearTimeout(carSet.timer); carSet.timer = setTimeout(() => { S.carArm = null; renderCar(); }, 4100);
    return renderCar();
  }
  S.carArm = null;
  const def = ent(c.mode)?.a?.default_mode;
  let body = null, text = '';
  if (key.startsWith('mode:')) { const m = key.slice(5); body = { entity_id: c.mode, service: 'select_option', option: m }; text = m === 'now' ? 'Starter…' : m === 'off' ? 'Stopper…' : `${MODE_DA[m] || m}…`; }
  else if (key === 'wait:on') { body = { entity_id: c.waitSwitch, service: 'turn_on' }; text = 'Venter med resten…'; }
  else if (key === 'wait:off' || key === 'act:full') { body = { entity_id: c.waitSwitch, service: 'turn_off' }; text = 'Lader til målet…'; }
  else if (key === 'act:back' && def) { body = { entity_id: c.mode, service: 'select_option', option: def }; text = `Følger planen (${MODE_DA[def] || def})…`; }
  if (!body) return renderCar();
  S.carPending = { text, at: Date.now() }; renderCar();
  try { await api('/api/action', { method: 'POST', body }); toast(`${c.name || 'Bilen'}: ${text.replace('…', '')}`); }
  catch (err) { toast(err.message); }
  finally { setTimeout(() => { S.carPending = null; renderCar(); }, 3000); }
}

// ---------- rendering: header, hero, KPIs ----------
function greeting(h) {
  if (h < 5) return 'God nat';
  if (h < 10) return 'God morgen';
  if (h < 12) return 'God formiddag';
  if (h < 18) return 'God eftermiddag';
  if (h < 23) return 'God aften';
  return 'God nat';
}
let lastDay = new Date().getDate();
function tickClock() {
  const d = new Date();
  if (d.getDate() !== lastDay) { lastDay = d.getDate(); if (S.cal) loadCalendar(true); }
  $('#clock').textContent = d.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
  const ds = d.toLocaleDateString('da-DK', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  $('#date').textContent = ds.charAt(0).toUpperCase() + ds.slice(1);
  $('#greeting').textContent = greeting(d.getHours());
}

const ALARM_DA = { disarmed: 'Frakoblet', armed_home: 'Tilkoblet hjemme', armed_away: 'Tilkoblet ude', armed_night: 'Nat', armed_vacation: 'Ferie', armed_custom_bypass: 'Tilkoblet', triggered: 'UDLØST', arming: 'Tilkobler', pending: 'Venter', disarming: 'Frakobler' };

function renderTop() {
  const o = S.settings.overview;
  const chips = [];
  if (ent(o.price)) chips.push(`<button class="chip opt" data-price><small>Elpris</small>${nf(num(o.price), 2)} <small>kr/kWh</small></button>`);
  if ((S.ha.ma || []).length && panel('home')) { const n = (S.ha.ma || []).filter((id) => st(id) === 'playing').length; chips.push(`<button class="chip keep mu-chip" data-music="" data-tip="Musik (Music Assistant)" aria-label="Musik">${MI.music}<small>Musik</small>${n ? `<b>${n}</b>` : ''}</button>`); }
  const hs = S.ha.status;
  const haState = hs.connected ? 'up' : hs.configured === false ? 'down' : 'warn';
  chips.push(`<button class="chip keep ha-chip" data-hachip data-tip="${esc(hs.connected ? `Home Assistant ${hs.version || ''} · forbundet` : hs.configured === false ? 'Ikke forbundet' : `Genforbinder… (${hs.error || ''})`)}">
    <span class="status ${haState}" style="padding:0;background:none">${STATUS_ICON[haState]}</span>${hs.connected || hs.configured === false ? 'HA' : 'HA genforbinder…'}</button>`);
  setHtml($('#topChips'), chips.join(''));
  setHtml($('#barChips'), chips.join('')); // the same chips in the top bar on phones and tablets
  $('#brandName').textContent = S.settings.title || 'Kontrolrum';
  $('#mbarTitle').textContent = S.settings.title || 'Kontrolrum';
  // The page's name first ("Fleetdeck – Kontrolrum"), so the browser tab and the desktop app's window say where you are.
  const base = S.settings.title || 'Kontrolrum', here = pageName();
  document.title = here ? `${here} – ${base}` : base;
}
function pageName() {
  if (S.app) return svcById(S.app)?.name || '';
  if (S.query) return 'Søgning';
  const v = S.view;
  if (!v || v === 'home') return '';
  return toolMeta(v)?.[1] || { problems: 'Problemer', updates: 'Opdateringer', music: 'Musik', favorites: 'Favoritter', all: 'Alle tjenester' }[v]
    || groupsList().find((x) => x.id === v)?.name || '';
}

function serviceCounts() {
  const c = { up: 0, warn: 0, down: 0, unknown: 0 };
  for (const s of S.services) c[statusOf(s).state]++;
  return c;
}

function renderHero() {
  if (X.hero) return X.hero();
  const c = serviceCounts();
  const known = c.up + c.warn + c.down;
  const o = S.settings.overview;
  const pills = [`<span class="pill">${STATUS_ICON[c.down ? 'down' : 'up'].replace('<svg', `<svg style="fill:var(--${c.down ? 'critical' : 'good'})"`)}<b>${c.up}/${known}</b> tjenester online</span>`];
  if (haOk()) {
    const home = Object.keys(S.ha.states).filter((k) => k.startsWith('person.') && st(k) === 'home').length;
    if (panel('home')) pills.push(`<span class="pill"><b>${home}</b> hjemme</span>`);
    if (panel('home') && ent(o.alarm)) pills.push(`<span class="pill">Alarm <b>${esc(ALARM_DA[st(o.alarm)] || st(o.alarm))}</b></span>`);
    if (panel('home') && ent(o.power)) pills.push(`<span class="pill">Forbrug <b>${nf(num(o.power))} ${esc(unit(o.power) || 'W')}</b></span>`);
    if (ent(o.outdoorTemp)) pills.push(`<span class="pill">Ude <b>${nf(num(o.outdoorTemp), 1)}°</b></span>`);
  }
  setHtml($('#heroSummary'), pills.join(''));
}

function meterRow(label, value, max = 100, suffix = '%') {
  const pct = value == null ? 0 : Math.max(0, Math.min(1, value / max));
  const sev = pct > 0.9 ? 'critical' : pct > 0.75 ? 'warning' : '';
  return `<div class="meter-row"><span class="k">${esc(label)}</span><div class="meter"><i class="${sev}" style="width:${(pct * 100).toFixed(1)}%"></i></div><span class="v">${value == null ? '–' : nf(value, 0) + suffix}</span></div>`;
}

function haCta(title, icon) {
  return `<button class="tile" data-action="ha-settings"><div class="tile-head">${icon}${esc(title)}</div>
    <div class="tile-note" style="margin-top:auto">Forbind Home Assistant for at se live-data her.</div>
    <span class="open-btn" style="align-self:flex-start">Forbind</span></button>`;
}

function renderKpis() {
  const o = S.settings.overview;
  const c = serviceCounts();
  const known = c.up + c.warn + c.down;
  const frac = known ? c.up / known : 0;
  const R = 31; const C = 2 * Math.PI * R;
  const tiles = [];
  tiles.push(`<button class="tile" data-action="filter-problems">
    <div class="tile-head">${I.grid}Tjenester<span class="sub">${S.services.length} i alt</span></div>
    <div class="ring-wrap">
      <svg class="ring" viewBox="0 0 74 74" role="img" aria-label="${c.up} af ${known} online">
        <circle class="track" cx="37" cy="37" r="${R}"/>
        <circle class="fill" cx="37" cy="37" r="${R}" stroke-dasharray="${(frac * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 37 37)"/>
        <text x="37" y="42" text-anchor="middle" font-size="16" font-weight="650" fill="currentColor">${Math.round(frac * 100)}%</text>
      </svg>
      <div class="ring-legend">
        <span><b>${c.up}</b> online</span>
        <span class="status ${c.down ? 'down' : 'unknown'}" style="padding:2px 8px 2px 6px">${STATUS_ICON[c.down ? 'down' : 'unknown']}${c.down} nede</span>
        ${c.warn ? `<span class="status warn" style="padding:2px 8px 2px 6px">${STATUS_ICON.warn}${c.warn} advarsel</span>` : ''}
      </div>
    </div></button>`);

  if (!haOk()) {
    if (isAdminUser() && S.ha.status.configured === false) tiles.push(haCta(serverName(), I.server), haCta('Netværk', I.wifi), haCta('Hjem', I.home));
    else tiles.push(`<div class="tile"><div class="tile-head">${I.ha}Home Assistant</div><div class="tile-note" style="margin-top:auto">Venter på forbindelse til Home Assistant…</div></div>`);
  } else {
    const sw = containerSwitches();
    if (panel('server')) {
    const running = sw.filter((k) => st(k) === 'on').length;
    tiles.push(`<button class="tile" data-open="unraid">
      <div class="tile-head">${I.server}${esc(serverName())}<span class="sub">Docker ${running}/${sw.length}</span></div>
      <div class="tile-rows">
        ${meterRow('CPU', num(urId('cpu_usage')))}
        ${meterRow('RAM', num(urId('ram_usage')))}
        ${meterRow('Temp', num(urId('cpu_temperature')), 100, '°')}
        ${meterRow('Array', num(urId('array_usage')))}
      </div></button>`);

    const devs = netDevices();
    const connected = devs.filter((k) => st(k) === 'connected').length;
    tiles.push(`<button class="tile" data-open="unifi">
      <div class="tile-head">${I.wifi}Netværk<span class="sub">${devs.length ? `${connected}/${devs.length} enheder` : ''}</span></div>
      <div class="tile-value">${nf(totalClients())}<small>klienter</small></div>
      <div class="tile-split">
        <div><div class="k">${esc(NET().name || 'Net')}</div><div class="v">${nf(num(NET().clients))}</div></div>
        <div><div class="k">IoT</div><div class="v">${nf(sumOf(NET().iot))}</div></div>
        <div><div class="k">Gæst</div><div class="v">${nf(num(NET().guest))}</div></div>
      </div></button>`);

    const prot = st(agId('protection', 'switch'));
    tiles.push(`<button class="tile" data-open="adguard">
      <div class="tile-head">${I.shield}DNS · AdGuard<span class="sub">${prot === 'on' ? 'beskyttet' : prot === 'off' ? 'BESKYTTELSE FRA' : ''}</span></div>
      <div class="tile-value">${nf(num(agId('dns_queries_blocked_ratio')), 1)}<small>% blokeret</small></div>
      <div class="tile-split">
        <div><div class="k">Forespørgsler</div><div class="v">${compact(num(agId('dns_queries')))}</div></div>
        <div><div class="k">Blokeret</div><div class="v">${compact(num(agId('dns_queries_blocked')))}</div></div>
        <div><div class="k">Svartid</div><div class="v">${nf(num(agId('average_processing_speed')), 1)}<small>ms</small></div></div>
      </div></button>`);

    }
    const people = Object.keys(S.ha.states).filter((k) => k.startsWith('person.'));
    const cnt = S.ha.counts || {};
    if (panel('home')) tiles.push(`<div class="tile">
      <div class="tile-head">${I.home}Hjem<span class="sub">${people.filter((p) => st(p) === 'home').length} af ${people.length} hjemme</span></div>
      <div class="people">${people.map((p) => {
        const name = ent(p).a.friendly_name || p.slice(7);
        const first = name.split(' ')[0];
        const home = st(p) === 'home';
        return `<span class="person ${home ? 'home' : 'away'}" data-tip="${esc(name)} · ${home ? 'hjemme' : esc(st(p) === 'not_home' ? 'ude' : st(p))}"><span class="av">${esc(first[0] || '?')}</span>${esc(first)}</span>`;
      }).join('')}</div>
      <div class="tile-split">
        <div><div class="k">Alarm</div><div class="v">${esc(ALARM_DA[st(o.alarm)] || st(o.alarm) || '–').replace('Tilkoblet ', '')}</div></div>
        <div><div class="k">Lys tændt</div><div class="v">${cnt.lights_on ?? '–'}</div></div>
        <div><div class="k">Forbrug</div><div class="v">${nf(num(o.power))}<small>${esc(unit(o.power) || 'W')}</small></div></div>
      </div></div>`);

    if (panel('energy') && priceCardReady()) {
      // The front page's price card (Claude AI, 2026-10-12), hydrated into the tile after render (hydratePriceCard).
      tiles.push(`<div class="tile wide energy-tile has-pc">
      <div class="tile-head">${I.bolt}Elpris<button class="sub pc-more" data-price data-tip="Alle timer, billigste tider og bilens ladetid">Forbrug ${nf(num(o.power))} ${esc(unit(o.power) || 'W')} · Detaljer</button></div>
      <div class="et-pc" data-pricecard></div></div>`);
    } else if (panel('energy')) {
      const ps = allPrices();
      const todayPs = ps.filter((p) => new Date(p.t).toDateString() === new Date().toDateString());
      const avg = todayPs.length ? todayPs.reduce((a, p) => a + p.price, 0) / todayPs.length : null;
      const run3 = cheapestRun(ps, 3);
      tiles.push(`<button class="tile wide energy-tile" data-price data-tip="Åbn elpris med graf">
      <div class="tile-head">${I.bolt}Energi & bil<span class="sub">Tryk for graf</span></div>
      <div class="et-grid">
        <div class="et-left">
          <div class="tile-value">${kr2(num(o.price))}<small>kr/kWh</small></div>
          <div class="tile-split">
            <div><div class="k">I dag gns.</div><div class="v">${kr2(avg)}<small>kr</small></div></div>
            <div><div class="k">Billigste 3 t</div><div class="v">${run3 ? hhmm(run3.t) : '–'}</div></div>
            <div><div class="k">Forbrug</div><div class="v">${nf(num(o.power))}<small>${esc(unit(o.power) || 'W')}</small></div></div>
          </div>
        </div>
        <div class="et-right">
          ${miniPrice()}
          <div class="tile-rows">${meterRow(o.carName || 'Bil', num(o.carBattery))}</div>
          <div class="tile-note">Rækkevidde ${nf(num(o.carRange))} km${ent(o.outdoorTemp) ? ` · ude ${nf(num(o.outdoorTemp), 1)}°` : ''}</div>
        </div>
      </div></button>`);
    }

    if (panel('server')) tiles.push(`<button class="tile" data-open="home-assistant">
      <div class="tile-head">${I.ha}Home Assistant<span class="sub">${esc(S.ha.status.version || '')}</span></div>
      <div class="tile-rows">
        ${meterRow('CPU', num('sensor.system_monitor_processor_use'))}
        ${meterRow('RAM', num('sensor.system_monitor_memory_use_percent'))}
        ${meterRow('Disk', num('sensor.system_monitor_disk_use_percent_config'))}
      </div>
      <div class="tile-split">
        <div><div class="k">Utilgængelige</div><div class="v">${cnt.unavailable ?? '–'}</div></div>
        <div><div class="k">Opdateringer</div><div class="v">${cnt.updates ? cnt.updates.length : '–'}</div></div>
        <div><div class="k">Automationer</div><div class="v">${cnt.automations_on ?? '–'}</div></div>
      </div></button>`);
  }
  if (X.kpis) return X.kpis(tiles);
  setHtml($('#kpis'), tiles.join(''));
}

function compact(n) {
  if (n == null) return '–';
  if (n >= 1e6) return `${nf(n / 1e6, 1)} mio`;
  if (n >= 1e4) return `${nf(n / 1e3, 0)}k`;
  return nf(n);
}

// ---------- alerts ----------
function collectAlerts() {
  const out = [];
  // the local setup (site.json) is missing or broken: administrators are told, Kontrolrum runs on regardless
  if (isAdminUser() && S.localSetup) out.push({ level: S.localSetup.kind === 'first-run' ? 'warning' : 'critical', text: S.localSetup.kind === 'first-run' ? 'Første opsætning mangler' : 'Lokal opsætning mangler', sub: S.localSetup.text, settings: 'system/installation' });
  for (const s of S.services) {
    const stt = statusOf(s);
    if (stt.state === 'down') out.push({ level: 'critical', text: `${s.name} er nede`, sub: stt.detail || '', open: s.id });
    const a = s.adapterResult?.data?.alerts || [];
    for (const x of a.slice(0, 2)) out.push({ level: x.level === 'critical' ? 'critical' : 'warning', text: `${s.name}: ${x.text}`, open: s.id });
  }
  // Home Assistant asks for a restart (its repairs: HACS after an update, an integration, core) – admins only, never done from here
  if (isAdminUser() && S.ha.status?.restart?.length) out.unshift({ level: 'warning', text: 'Home Assistant skal genstartes', sub: S.ha.status.restart.slice(0, 4).join(', '), open: 'home-assistant' });
  if (haOk()) {
    if (st(urId('array_started', 'binary_sensor')) === 'off') out.unshift({ level: 'critical', text: 'Unraid-array er ikke startet', open: 'unraid' });
    for (const s of S.services.filter((x) => x.special === 'bambu' && x.haPrefix)) {
      if (st(`binary_sensor.${s.haPrefix}_print_error`) === 'on' || st(`binary_sensor.${s.haPrefix}_hms_errors`) === 'on') out.unshift({ level: 'critical', text: `${s.name} melder fejl`, open: s.id });
      else if (st(bp(s, 'print_status')) === 'failed') out.push({ level: 'warning', text: `${s.name}: print fejlede`, open: s.id });
    }
    if (isAdminUser() && S.updates?.ready) {
      // One entry for everything that can be updated (HA, apps, HACS, containers), straight to the update page.
      const u = S.updates; const j = u.job; const run = j && !j.finishedAt ? j.steps.find((x) => x.status === 'running') : null;
      const n = updCount();
      if (run) out.push({ level: 'warning', text: `Opdaterer ${j.steps.filter((x) => ['done', 'failed'].includes(x.status)).length + 1} af ${j.steps.filter((x) => x.status !== 'cancelled').length}: ${run.name}`, view: 'updates' });
      else if (n) out.push({ level: 'warning', text: `${n} opdatering${n > 1 ? 'er' : ''} klar`, sub: u.items.filter((x) => x.counts).slice(0, 4).map((x) => x.name).join(', '), view: 'updates' });
    } else {
      const upd = num(urId('container_updates_available'));
      if (upd > 0) out.push({ level: 'warning', text: `${upd} container-opdateringer klar`, open: 'unraid' });
      const haUpd = S.ha.counts?.updates || [];
      if (haUpd.length) out.push({ level: 'warning', text: `${haUpd.length} HA-opdatering${haUpd.length > 1 ? 'er' : ''}`, sub: haUpd.slice(0, 3).join(', '), open: 'home-assistant' });
    }
    const linked = new Set(S.services.map((s) => linkOf(s).kuma || s.kuma).filter(Boolean));
    const kumaDown = Object.keys(S.ha.states).filter((k) => /_status(_\d+)?$/.test(k) && st(k) === 'down')
      .map((k) => k.slice(7).replace(/_status(_\d+)?$/, '')).filter((p) => !linked.has(p));
    if (kumaDown.length) out.push({ level: 'warning', text: `${kumaDown.length} Uptime Kuma-monitor${kumaDown.length > 1 ? 'er' : ''} nede`, sub: kumaDown.join(', '), open: 'uptime-kuma' });
    for (const k of Object.keys(S.ha.states).filter((x) => x.endsWith('_certificate_expiry'))) {
      const d = num(k);
      if (d != null && d < 21) out.push({ level: d < 7 ? 'critical' : 'warning', text: `Certifikat for ${k.slice(7, -19)} udløber om ${d} dage`, open: 'uptime-kuma' });
    }
  }
  return out;
}

function renderAlerts() {
  const al = collectAlerts();
  if (X.alerts) return X.alerts(al);
  setHtml($('#alerts'), al.map((a) => `<button class="alert ${a.level}" ${a.settings ? `data-settings="${esc(a.settings)}"` : ''} ${a.open ? `data-open="${esc(a.open)}"` : ''} ${a.view ? `data-view="${esc(a.view)}"` : ''} ${a.sub ? `data-tip="${esc(a.sub)}"` : ''}>
    ${a.level === 'critical' ? STATUS_ICON.down : STATUS_ICON.warn}<span>${esc(a.text)}</span></button>`).join(''));
}

// ---------- updates (administrators): what Home Assistant can update, incl. the Unraid containers ----------
// The server installs them one at a time through HA (server/updates.js); this page shows the list, the queue and buttons.
const UPD_IC = '<svg viewBox="0 0 24 24"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5"/><path d="M5 19.5h14"/></svg>';
// Install order, the same as the server's queue: what restarts Home Assistant last, HA OS at the very end.
const UPD_RANK = { hacs: 0, app: 1, unraid: 2, device: 3, supervisor: 4, core: 5, os: 6 };
const updRank = (x) => UPD_RANK[x.kind] ?? 3;
const UPD_GROUPS = [['Home Assistant', ['core', 'supervisor', 'os']], ['Apps i Home Assistant', ['app']], ['HACS', ['hacs']], ['Unraid-containere', ['unraid']], ['Enheder og andet', ['device']]];
const STEP_TXT = { waiting: 'Venter', running: 'Opdaterer…', done: 'Færdig', failed: 'Fejlede', cancelled: 'Stoppet' };
const STEP_IC = { waiting: 'unknown', running: 'warn', done: 'up', failed: 'down', cancelled: 'unknown' };
const updItems = () => S.updates?.items || [];
const updCount = () => updItems().filter((x) => x.counts).length;
const updRunning = () => !!S.updates?.job && !S.updates.job.finishedAt;
// Pending updates on family HAs that can be updated from here (e.g. a parent's house); the menu's Familie-HA poll keeps PG.familyha fresh.
const famUpdCount = () => ((famUpd.data || PG.familyha?.data)?.items || []).filter((h) => h.canUpdate).reduce((n, h) => n + (h.updates || []).filter((x) => (Number(x.sf) & 1) === 1).length, 0);
const updShown = () => isAdminUser() && ((!!S.updates && (updCount() > 0 || !!S.updates.job || updItems().some((x) => x.ma))) || famUpdCount() > 0);
const updVersion = (x) => (x.kind === 'unraid' && !(x.ma && x.from && x.to) ? 'nyt image klar' : x.from && x.to ? `${x.from} → ${x.to}` : x.to || '');
// Queued or running steps of the current run, by entity.
const updQueued = () => new Map((S.updates?.job?.steps || []).filter((x) => x.status === 'waiting' || x.status === 'running').map((x) => [x.id, x]));

// Music Assistant's direct check: the dev rule and when it last had an answer.
function updMaLines(x) {
  if (!x.ma) return '';
  const at = x.ma.checkedAt ? new Date(x.ma.checkedAt).toLocaleString('da-DK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null;
  const lines = [x.ma.rule, at ? `Sidst tjekket ${at}` : '', x.ma.error ? 'Seneste tjek mislykkedes – viser det sidst kendte' : ''].filter(Boolean);
  return `<span class="upd-ma">${lines.map((t) => `<span>${esc(t)}</span>`).join('')}</span>`;
}

// Ticked rows on the Opdateringer page ("Opdater valgte").
const updSel = new Set();
function updRow(x, queued = updQueued(), pick = false) {
  const q = queued.get(x.id);
  const box = pick && x.canInstall && !q ? `<label class="upd-pick" data-tip="Vælg til &quot;Opdater valgte&quot;"><input type="checkbox" data-upd-pick="${esc(x.id)}" ${updSel.has(x.id) ? 'checked' : ''}></label>` : pick ? '<span class="upd-pick"></span>' : '';
  const tags = [x.backup ? 'med backup' : '', x.restarts ? 'genstarter Home Assistant' : ''].filter(Boolean);
  const act = q ? `<span class="status ${q.status === 'running' ? 'warn' : 'unknown'}">${STATUS_ICON[q.status === 'running' ? 'warn' : 'unknown']}${q.status === 'running' ? (q.pct != null ? `${nf(q.pct)} %` : 'Opdaterer…') : 'I kø'}</span>`
    : x.canInstall ? `<button class="btn" data-upd="${esc(x.id)}">${UPD_IC}Opdater</button>`
    : `<span class="upd-note-chip">${esc(x.note || 'Kan ikke opdateres herfra')}</span>`;
  return `<div class="upd-row ${q ? 'is-queued' : ''} ${pick ? 'has-pick' : ''}">${box}<div class="upd-main"><span class="t">${esc(x.name)}</span>
      <span class="v">${esc(updVersion(x))}</span>${updMaLines(x)}${tags.length ? `<span class="upd-tags">${tags.map((t) => `<span>${esc(t)}</span>`).join('')}</span>` : ''}
      ${q?.status === 'running' && q.pct != null ? `<div class="meter"><i style="width:${Math.max(0, Math.min(100, q.pct))}%"></i></div>` : ''}</div>
    <div class="upd-acts">${x.url ? `<a class="btn ghost" href="${esc(x.url)}" target="_blank" rel="noopener" data-tip="Hvad er nyt">Nyheder ${I.ext}</a>` : ''}${act}</div></div>`;
}

function updJobHtml(j) {
  const steps = j.steps.filter((x) => x.status !== 'cancelled' || j.finishedAt);
  const n = j.steps.filter((x) => x.status !== 'cancelled').length;
  const finished = j.steps.filter((x) => x.status === 'done' || x.status === 'failed').length;
  const failed = j.steps.filter((x) => x.status === 'failed').length;
  const ok = j.steps.filter((x) => x.status === 'done').length;
  const run = j.steps.find((x) => x.status === 'running');
  const when = new Date(j.startedAt).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
  const title = j.finishedAt ? (failed ? `${ok} opdateret, ${failed} fejlede` : `Færdig – ${ok} opdateret`) : `Opdaterer ${finished + 1} af ${n}`;
  const pct = n ? ((finished + (run?.pct != null ? run.pct / 100 : 0)) / n) * 100 : 0;
  return `<section class="upd-job ${j.finishedAt ? (failed ? 'has-failed' : 'is-done') : 'is-running'}">
    <div class="upd-job-head"><div class="grow"><b>${esc(title)}</b><span class="s">Startet ${esc(when)}${j.by ? ` af ${esc(j.by)}` : ''}</span></div>
      ${j.finishedAt ? '<button class="btn" data-upd-dismiss>Luk</button>' : j.steps.some((x) => x.status === 'waiting') ? '<button class="btn" data-upd-stop data-tip="Den der kører nu, gøres færdig">Stop efter denne</button>' : ''}</div>
    ${j.finishedAt ? '' : `<div class="meter"><i style="width:${pct.toFixed(1)}%"></i></div>`}
    ${run && ['core', 'supervisor', 'os'].includes(run.kind) ? '<p class="upd-hint">Home Assistant genstarter nu – Kontrolrum mister forbindelsen et øjeblik og fortsætter selv bagefter.</p>' : ''}
    <div class="upd-steps">${steps.map((x) => `<div class="upd-step ${x.status}"><span class="status ${STEP_IC[x.status]}">${STATUS_ICON[STEP_IC[x.status]]}${esc(x.status === 'running' && x.pct != null ? `${nf(x.pct)} %` : STEP_TXT[x.status])}</span>
      <span class="t">${esc(x.name)}</span>${x.error ? `<span class="e">${esc(x.error)}</span>` : ''}</div>`).join('')}</div>
    ${j.finishedAt && j.restartSuggested ? `<div class="upd-restart"><span>Opdaterede HACS-integrationer virker først, når Home Assistant er genstartet.</span>
      <button class="btn primary" data-upd-restart>Genstart Home Assistant</button></div>` : ''}
  </section>`;
}

function renderUpdates() {
  const box = $('#updatesView');
  if (!box || box.hidden) return;
  const u = S.updates || { ready: false, items: [], job: null };
  const queued = updQueued();
  const all = u.items.filter((x) => x.canInstall && !queued.has(x.id));
  for (const id of [...updSel]) if (!all.some((x) => x.id === id)) updSel.delete(id); // installed or queued meanwhile
  const allPicked = all.length > 0 && all.every((x) => updSel.has(x.id));
  const headMeta = !u.connected && !u.ready ? 'Ikke forbundet til Home Assistant' : !u.ready ? 'Henter…' : `${updCount()} klar`;
  const headActs = `${all.length ? `<button class="btn ghost" data-upd-pickall>${allPicked ? 'Fravælg alle' : 'Vælg alle'}</button>` : ''}
    ${updSel.size ? `<button class="btn" data-upd-sel>${UPD_IC}Opdater valgte (${updSel.size})</button>` : ''}
    ${all.length ? `<button class="btn primary" data-upd-all>${UPD_IC}Opdater alle (${all.length})</button>` : ''}`;
  let head = `<div class="list-head"><h2><span class="cat-ic" style="--g-accent:var(--accent)">${UPD_IC}</span>Opdateringer</h2>
    <span class="meta">${headMeta}</span><span class="spacer"></span>
    ${headActs}</div>`;
  if (X.pageHead) head = X.pageHead({ view: 'updates', title: 'Opdateringer', icon: UPD_IC, accent: 'var(--accent)', meta: headMeta, actions: headActs });
  const groups = UPD_GROUPS.map(([title, kinds]) => {
    const list = u.items.filter((x) => kinds.includes(x.kind));
    return list.length ? `<section class="upd-group"><h3>${esc(title)}</h3><div class="upd-list">${list.map((x) => updRow(x, queued, true)).join('')}</div></section>` : '';
  }).join('');
  const empty = u.ready && !u.items.length ? `<p class="empty">Vores eget Home Assistant er opdateret.</p>` : '';
  setHtml(box, `${head}${u.job ? updJobHtml(u.job) : ''}${groups}${empty}${famUpdHtml()}
    <p class="upd-foot">Alt installeres én ad gangen: HACS, apps, Unraid-containere og enheder først, så Supervisor, Home Assistant Core (med backup) og til sidst Home Assistant OS.
    Sæt flueben for kun at opdatere nogle af dem. Spamfilter og Kontrolrum har deres egen opdatering.</p>`);
}

// ---- Family HAs with `updates: true`: their pending updates, installed over Familie-HA's connection ----
const famSel = new Set(); // `${ha}|${entity}`
let famUpd = { at: 0, data: null, loading: false };
async function famUpdLoad(force = false) {
  if (!isAdminUser() || famUpd.loading) return;
  const running = (famUpd.data?.items || []).some((h) => h.job && !h.job.finishedAt);
  if (!force && famUpd.data && Date.now() - famUpd.at < (running ? 5000 : 60_000)) return;
  famUpd.loading = true;
  try { famUpd.data = await api('/api/x/familyha'); famUpd.at = Date.now(); } catch { /* shown as nothing */ } finally { famUpd.loading = false; }
  renderUpdates();
}
function famUpdHtml() {
  if (!isAdminUser()) return '';
  famUpdLoad();
  return (famUpd.data?.items || []).filter((h) => h.canUpdate).map((h) => {
    const running = h.job && !h.job.finishedAt;
    const can = (h.updates || []).filter((x) => (Number(x.sf) & 1) === 1);
    for (const k of [...famSel]) if (k.startsWith(`${h.id}|`) && !can.some((x) => `${h.id}|${x.id}` === k)) famSel.delete(k);
    const picked = can.filter((x) => famSel.has(`${h.id}|${x.id}`));
    const rows = (h.updates || []).map((x) => { const ok = (Number(x.sf) & 1) === 1; const k = `${h.id}|${x.id}`;
      const restarts = /home_assistant_(core|operating_system|supervisor)_update$/.test(x.id);
      return `<div class="upd-row has-pick">${ok && !running ? `<label class="upd-pick"><input type="checkbox" data-fupd-pick="${esc(k)}" ${famSel.has(k) ? 'checked' : ''}></label>` : '<span class="upd-pick"></span>'}
        <div class="upd-main"><span class="t">${esc(x.title || x.name)}</span><span class="v">${esc(x.cur && x.new ? `${x.cur} → ${x.new}` : x.new || '')}</span>${restarts ? '<span class="upd-tags"><span>genstarter HA</span></span>' : ''}</div>
        <div class="upd-acts">${running ? '' : ok ? `<button class="btn" data-fupd="${esc(k)}">${UPD_IC}Opdater</button>` : '<span class="upd-note-chip">Kan ikke opdateres herfra</span>'}</div></div>`; }).join('');
    const steps = h.job ? `<div class="upd-steps">${h.job.steps.map((x) => `<div class="upd-step ${x.status}"><span class="status ${STEP_IC[x.status]}">${STATUS_ICON[STEP_IC[x.status]]}${esc(STEP_TXT[x.status])}</span><span class="t">${esc(x.name)}</span>${x.error ? `<span class="e">${esc(x.error)}</span>` : ''}</div>`).join('')}</div>` : '';
    const btns = running ? '<span class="meta">Opdaterer…</span>' : `${picked.length ? `<button class="btn" data-fupd-sel="${esc(h.id)}">${UPD_IC}Opdater valgte (${picked.length})</button>` : ''}${can.length ? `<button class="btn primary" data-fupd-all="${esc(h.id)}">${UPD_IC}Opdater alle (${can.length})</button>` : ''}`;
    return `<section class="upd-group fam-upd"><h3 class="fam-upd-h"><span>${esc(h.name)}${h.place ? ` · ${esc(h.place)}` : ''}</span><span class="spacer"></span>${h.online === false ? '<span class="meta">kan ikke nås</span>' : btns}</h3>
      ${steps}${rows ? `<div class="upd-list">${rows}</div>` : `<p class="empty">${h.online === false ? 'Home Assistant svarer ikke.' : 'Alt er opdateret.'}</p>`}</section>`;
  }).join('');
}
async function famUpdAction(t) {
  const pk = t.closest('[data-fupd-pick]');
  if (pk) { if (pk.checked) famSel.add(pk.dataset.fupdPick); else famSel.delete(pk.dataset.fupdPick); renderUpdates(); return true; }
  const one = t.closest('[data-fupd]'); const all = t.closest('[data-fupd-all]'); const sel = t.closest('[data-fupd-sel]');
  const el = one || all || sel; if (!el) return false;
  const haId = one ? one.dataset.fupd.split('|')[0] : (all || sel).dataset[all ? 'fupdAll' : 'fupdSel'];
  const h = (famUpd.data?.items || []).find((x) => x.id === haId); if (!h) return true;
  const can = (h.updates || []).filter((x) => (Number(x.sf) & 1) === 1);
  const list = one ? can.filter((x) => `${haId}|${x.id}` === one.dataset.fupd) : all ? can : can.filter((x) => famSel.has(`${haId}|${x.id}`));
  if (!list.length) return true;
  const restart = list.some((x) => /home_assistant_(core|operating_system|supervisor)_update$/.test(x.id));
  if (!confirm(`Opdater ${list.length} ting på ${h.name}s Home Assistant?\n\n${list.map((x) => `• ${x.title || x.name}${x.cur && x.new ? ` (${x.cur} → ${x.new})` : ''}`).join('\n')}\n\nDe installeres én ad gangen.${restart ? ' Hans Home Assistant genstarter til sidst.' : ''}`)) return true;
  el.disabled = true;
  try {
    famUpd.data = await api('/api/x/familyha/update', { method: 'POST', body: all ? { id: haId, everything: true } : { id: haId, ids: list.map((x) => x.id) } });
    famUpd.at = Date.now(); for (const x of list) famSel.delete(`${haId}|${x.id}`);
    toast('Opdateringerne er startet'); renderUpdates();
  } catch (err) { el.disabled = false; toast(err.message); }
  return true;
}

// A short list with buttons in the Home Assistant and Unraid panels.
function updSection(kinds, title) {
  if (!isAdminUser() || !S.updates?.ready) return '';
  const list = updItems().filter((x) => kinds.includes(x.kind));
  if (!list.length) return '';
  const queued = updQueued();
  return `<div class="d-section"><h4>${esc(title)} (${list.length})</h4><div class="upd-list">${list.map((x) => updRow(x, queued)).join('')}</div>
    <div style="margin-top:10px"><button class="btn" data-view="updates">${UPD_IC}Alle opdateringer</button></div></div>`;
}

async function updAction(el) {
  const items = updItems();
  try {
    if ('updAll' in el.dataset || 'updSel' in el.dataset) {
      const queued = updQueued();
      const every = 'updAll' in el.dataset;
      const list = items.filter((x) => x.canInstall && !queued.has(x.id) && (every || updSel.has(x.id))).sort((a, b) => updRank(a) - updRank(b));
      if (!list.length) return;
      const lines = list.map((x) => `• ${x.name}${x.kind === 'unraid' ? '' : ` (${updVersion(x)})`}`).join('\n');
      const notes = [list.some((x) => x.kind === 'device') ? 'Enheder kan være utilgængelige, mens de opdateres.' : '',
        list.some((x) => x.restarts) ? 'Home Assistant genstarter til sidst (Core med backup).' : ''].filter(Boolean).join(' ');
      if (!confirm(`Opdater ${list.length} ting?\n\n${lines}\n\nDe installeres én ad gangen.${notes ? ` ${notes}` : ''}`)) return;
      el.disabled = true;
      S.updates = await api('/api/updates/install', { method: 'POST', body: every ? { everything: true } : { ids: list.map((x) => x.id) } });
      updSel.clear();
      toast(list.length > 1 ? 'Opdateringerne er startet' : 'Opdateringen er startet');
    } else if (el.dataset.upd) {
      const x = items.find((i) => i.id === el.dataset.upd); if (!x) return;
      const extra = x.restarts ? '\n\nHome Assistant genstarter bagefter.' : x.kind === 'device' ? '\n\nEnheden kan være utilgængelig, mens den opdateres.' : x.kind === 'unraid' ? '\n\nContaineren genstartes med det nye image.' : '';
      if (!confirm(`Opdater ${x.name}${x.kind === 'unraid' ? '' : ` (${updVersion(x)})`}?${extra}`)) return;
      el.disabled = true;
      S.updates = await api('/api/updates/install', { method: 'POST', body: { ids: [x.id] } });
      toast(updRunning() && S.updates.job.steps.length > 1 ? 'Sat i kø' : 'Opdateringen er startet');
    } else if ('updStop' in el.dataset) {
      S.updates = await api('/api/updates/stop', { method: 'POST' });
      toast('Stopper efter den, der kører nu');
    } else if ('updDismiss' in el.dataset) {
      S.updates = await api('/api/updates/dismiss', { method: 'POST' });
    } else if ('updRestart' in el.dataset) {
      if (!confirm('Genstart Home Assistant nu?\n\nHuset er utilgængeligt i Kontrolrum i et minuts tid.')) return;
      el.disabled = true;
      await api('/api/updates/restart-ha', { method: 'POST' });
      toast('Home Assistant genstarter');
    }
    render();
  } catch (e) { el.disabled = false; toast(e.message); }
}

// ---------- groups & cards ----------
function groupsList() {
  const gs = [...(S.settings.groups || [])];
  for (const s of S.services) if (!gs.some((g) => g.id === s.group)) gs.push({ id: s.group, name: s.group, accent: '#7e8494' });
  return gs;
}

const GROUP_ICON = { hjem: 'home', server: 'server', netvaerk: 'wifi', medier: 'play', seedhost: 'cloud', fjern: 'pin', maskiner: 'cube', huset: 'fan', projekter: 'code' };
const groupIcon = (g) => I[g?.icon] || I[GROUP_ICON[g?.id]] || I.grid;
const groupOf = (svc) => groupsList().find((g) => g.id === svc.group);
// Problems = down/warn or a real API failure; a key that simply hasn't been entered yet is not a problem.
const isProblem = (svc) => {
  if (svc.monitor === false) return false;
  const x = statusOf(svc).state;
  if (x === 'down' || x === 'warn') return !(x === 'warn' && /^(Mangler|Udfyld)/.test(statusOf(svc).detail || ''));
  const r = svc.adapterResult;
  if (r?.ok && r.data?.problem) return true;                       // an adapter that reports open warnings as problems (FleetDeck)
  return !!(svc.adapter && r && !r.ok && !/^(Mangler|Udfyld|Privat repo|GitHub-grænse)/.test(r.error || ''));
};

function matches(svc) {
  if (S.query) {
    const q = S.query.toLowerCase();
    return [svc.name, svc.url, svc.note, svc.group, groupOf(svc)?.name, svc.container, svc.adapter].some((x) => String(x || '').toLowerCase().includes(q));
  }
  if (S.view === 'problems') return isProblem(svc);
  return svc.group === S.view;
}

// ---------- navigation (hash: #k=<view>&s=<service>, or #app/<service> for an app shown inside Kontrolrum) ----------
function readHash() {
  const app = appFromHash(location.hash);
  if (app) return { k: null, s: null, app };
  const raw = location.hash.slice(1);
  if (raw && !raw.includes('=')) return { k: null, s: decodeURIComponent(raw) }; // old "#<id>" links
  const p = new URLSearchParams(raw);
  return { k: p.get('k'), s: p.get('s') };
}
function hashFor(view, svcId) {
  const p = new URLSearchParams();
  if (view && view !== 'home') p.set('k', view);
  if (svcId) p.set('s', svcId);
  const h = p.toString();
  return h ? `#${h}` : location.pathname;
}
function setView(view) {
  if (S.query) setQuery('');
  document.documentElement.classList.remove('msearch');
  if (S.app) { closeApp(true); history.pushState(null, '', hashFor(view, null)); S.view = view; render(); window.scrollTo({ top: 0 }); return; }
  if (view === S.view) { render(); return; }
  S.view = view;
  history.pushState(null, '', hashFor(view, null));
  if (S.openId) closeDrawer(true);
  render();
  window.scrollTo({ top: 0 });
}
function applyHash() {
  // #indstillinger/<group>/<section>[/…]: the page underneath stays where it is
  if (location.hash.startsWith('#indstillinger')) { if (!S.set.prevHash) S.set.prevHash = hashFor(S.view, S.openId); render(); openModal(decodeURIComponent(location.hash.slice('#indstillinger'.length))); return; }
  if (!$('#modal').hidden && $('#modalBody .set')) closeModal();
  const h = readHash();
  if (h.app) { openApp(h.app, true); return; }
  if (S.app) closeApp(true);
  const valid = h.k === 'problems' || (h.k === 'music' && canMusic()) || (h.k === 'updates' && isAdminUser()) || (isTool(h.k) && toolShown(h.k)) || groupsList().some((g) => g.id === h.k);
  S.view = valid ? h.k : 'home';
  if (h.s && svcById(h.s)) openDrawer(h.s, true); else if (S.openId) closeDrawer(true);
  render();
}

// Keyed card list: rebuild when the set changes, otherwise patch only cards whose HTML changed.
function patchCards(box, items) {
  const key = items.map((x) => x.svc.id).join(',');
  if (box._key !== key) {
    box._key = key; box._cache = new Map();
    box.innerHTML = items.map((x) => { const h = cardHtml(x.svc, x.g); box._cache.set(x.svc.id, h); return h; }).join('');
    return;
  }
  for (const x of items) {
    const h = cardHtml(x.svc, x.g);
    if (box._cache.get(x.svc.id) === h) continue;
    const el = box.querySelector(`.card[data-id="${CSS.escape(x.svc.id)}"]`);
    const focused = document.activeElement === el;
    if (el) el.outerHTML = h;
    box._cache.set(x.svc.id, h);
    if (focused) box.querySelector(`.card[data-id="${CSS.escape(x.svc.id)}"]`)?.focus();
  }
}

// ---------- favorites ----------
const favIds = () => (S.me?.favorites || []).filter((id) => svcById(id));
const isFav = (id) => (S.me?.favorites || []).includes(id);
async function toggleFav(id) {
  const cur = S.me.favorites || [];
  const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
  S.me.favorites = next; render();
  if (S.openId === id) renderDrawerLive(true);
  try { S.me.favorites = (await api('/api/me/favorites', { method: 'PUT', body: { favorites: next } })).favorites; }
  catch (e) { toast(e.message); }
}
function renderFavorites() {
  const ids = favIds();
  $('#favEmpty').hidden = ids.length > 0;
  $('#favMeta').textContent = ids.length ? `${ids.length} valgt · tryk ★ for at fjerne` : '';
  patchCards($('#favorites'), ids.map((id) => { const svc = svcById(id); return { svc, g: groupOf(svc) }; }));
}

// ---------- categories ----------
function miniIcon(svc) {
  if (svc.icon) return `<span><img src="${esc(/^(https?:)?\//.test(svc.icon) ? svc.icon : `/icons/${svc.icon}`)}" alt=""></span>`;
  const h = [...(svc.name || '?')].reduce((a, c) => a + c.charCodeAt(0), 0);
  return `<span><span class="mono" style="background:${MONO[h % MONO.length]}">${esc((svc.name || '?')[0])}</span></span>`;
}
function renderCategories() {
  const gs = groupsList().filter((g) => S.services.some((s) => s.group === g.id));
  setHtml($('#categories'), gs.map((g) => {
    const list = S.services.filter((s) => s.group === g.id).sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
    const c = { up: 0, warn: 0, down: 0, unknown: 0 };
    list.forEach((s) => c[statusOf(s).state]++);
    const stat = c.down ? `<span class="status down">${STATUS_ICON.down}${c.down} nede</span>`
      : c.warn ? `<span class="status warn">${STATUS_ICON.warn}${c.warn} advarsel</span>`
      : c.up ? `<span class="status up">${STATUS_ICON.up}${c.up} online</span>` : `<span class="status unknown">${STATUS_ICON.unknown}links</span>`;
    const icons = list.slice(0, 5).map(miniIcon).join('') + (list.length > 5 ? `<span><span class="more">+${list.length - 5}</span></span>` : '');
    return `<button class="cat" data-view="${esc(g.id)}" style="--g-accent:${esc(g.accent)}">
      <span class="cat-ic">${groupIcon(g)}</span>
      <span class="cat-body"><span class="cat-name">${esc(g.name)}</span><span class="cat-meta">${list.length} tjeneste${list.length === 1 ? '' : 'r'}</span></span>
      <span class="cat-foot">${stat}<span class="cat-icons">${icons}</span></span></button>`;
  }).join(''));
}

// ---------- category / search view ----------
function renderListHead(count) {
  const g = groupsList().find((x) => x.id === S.view);
  if (X.listHead) return setHtml($('#listHead'), X.listHead({ count, group: g }));
  const title = S.query ? `<h2>Søgning</h2><span class="meta">${count} resultat${count === 1 ? '' : 'er'} for "${esc(S.query)}"</span>`
    : S.view === 'problems' ? `<h2><span class="cat-ic" style="--g-accent:var(--critical)">${STATUS_ICON.warn}</span>Problemer</h2><span class="meta">${count} tjeneste${count === 1 ? '' : 'r'}</span>`
    : `<h2><span class="cat-ic" style="--g-accent:${esc(g?.accent || 'var(--accent)')}">${groupIcon(g)}</span>${esc(g?.name || '')}</h2><span class="meta">${count} tjeneste${count === 1 ? '' : 'r'}</span>`;
  setHtml($('#listHead'), `${title}<span class="spacer"></span>
    ${isAdminUser() && !S.query ? `<button class="btn" data-action="add-service">${I.plus}Tilføj</button>` : ''}`);
}

// Services that asked for a navigation entry; the server only marks those this user may open with auto-login (and, for an
// admin, those still waiting for their login to be stored).
const navLinks = () => S.services.filter((s) => s.navLink && (s.autoLogin || isAdminUser()) && s.url).sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || a.name.localeCompare(b.name, 'da'));
const navIcon = (svc) => (svc.icon ? `<img src="${esc(/^(https?:)?\//.test(svc.icon) ? svc.icon : `/icons/${svc.icon}`)}" alt="">` : esc((svc.name || '?')[0].toUpperCase()));

// Sidebar (desktop) / category row (mobile): every place is one click away.
function renderNav() {
  if (!S.settings) return; // a resize can come before the settings are loaded (seen on a phone)
  if (X.nav) return X.nav();
  const gs = groupsList().filter((g) => S.services.some((s) => s.group === g.id));
  const probs = S.services.filter(isProblem).length;
  const cur = S.query || S.app ? null : S.view;
  // The icon-only rail with hover labels is desktop only (>= 1280 px); the tablet rail shows its labels.
  const collapsed = document.documentElement.classList.contains('side-collapsed') && !narrow();
  const item = (view, label, icon, accent, count, alert) => `<button class="nav-item" data-view="${esc(view)}" ${cur === view ? 'aria-current="page"' : ''} ${accent ? `style="--g-accent:${esc(accent)}"` : ''} ${collapsed ? `data-tip="${esc(label)}${count != null ? ` (${count})` : ''}"` : ''}>
      <span class="nav-ic">${icon}</span><span class="nav-label">${esc(label)}</span>
      ${alert ? `<span class="nav-alert ${alert.warn ? 'warn' : ''}">${alert.n}</span>` : count != null ? `<span class="nav-count">${count}</span>` : ''}</button>`;
  const html = [
    item('home', 'Overblik', I.grid, 'var(--accent)', null),
    // Music Assistant opens its panel (not a view), so it is reachable on the phone and in the collapsed rail too.
    (S.ha.ma || []).length && panel('home') ? (() => { const n = (S.ha.ma || []).filter((id) => st(id) === 'playing').length;
      return `<button class="nav-item nav-music" data-music="" style="--g-accent:var(--good)" ${cur === 'music' ? 'aria-current="page"' : ''} ${collapsed ? `data-tip="Musik${n ? ` (${n} spiller)` : ''}"` : ''}><span class="nav-ic">${MI.music}</span><span class="nav-label">Musik</span>${n ? `<span class="nav-count">${n} ▶</span>` : ''}</button>`; })() : '',
    // Services with "Vis i navigationen": the whole app, already logged in – inside Kontrolrum ("Vis inde i Kontrolrum",
    // #app/<id>), else in a new tab (same as "Åbn med login").
    ...navLinks().map((svc) => (canEmbed(svc)
      ? `<a class="nav-item nav-app" href="${esc(appHash(svc.id))}" data-app="${esc(svc.id)}" ${S.app === svc.id ? 'aria-current="page"' : ''} ${collapsed ? `data-tip="${esc(svc.name)}"` : `title="Vis ${esc(svc.name)} her i Kontrolrum"`}>
      <span class="nav-ic">${navIcon(svc)}</span><span class="nav-label">${esc(svc.name)}</span></a>`
      : `<a class="nav-item nav-app" href="${esc(openHref(svc))}" target="_blank" rel="noopener" ${collapsed ? `data-tip="${esc(svc.name)} (åbner i ny fane)"` : `title="Åbn ${esc(svc.name)} logget ind i en ny fane"`}>
      <span class="nav-ic">${navIcon(svc)}</span><span class="nav-label">${esc(svc.name)}</span><span class="nav-ext">${I.ext}</span></a>`)),
    TOOL_PAGES.some(([k]) => toolShown(k)) ? '<div class="nav-sep">Værktøjer</div>' : '',
    ...TOOL_PAGES.filter(([k]) => toolShown(k)).map(([k, l, ic, ac]) => item(k, l, ic, ac, null, k === 'events' && evUnread() ? { n: evUnread(), warn: true } : toolBadge(k))),
    isFamily() ? '' : '<div class="nav-sep">Kategorier</div>',
    ...(isFamily() ? [] : gs).map((g) => {
      const list = S.services.filter((s) => s.group === g.id);
      const probs = list.filter(isProblem);
      const down = probs.some((s) => statusOf(s).state === 'down');
      return item(g.id, g.name, groupIcon(g), g.accent, list.length, probs.length ? { n: probs.length, warn: !down } : null);
    }),
    !isFamily() && (probs || updShown()) ? '<div class="nav-sep">Opmærksomhed</div>' : '',
    probs && !isFamily() ? item('problems', 'Problemer', STATUS_ICON.warn, 'var(--critical)', null, { n: probs }) : '',
    updShown() ? item('updates', 'Opdate\u00adringer', UPD_IC, 'var(--accent)', null, updCount() + famUpdCount() ? { n: updCount() + famUpdCount(), warn: true } : null) : '',
  ].join('');
  const nav = $('#sideNav');
  if (nav._h !== html) {
    nav._h = html; nav.innerHTML = html;
    nav.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  renderTabBar(cur, probs);
  const b = $('#collapseBtn');
  if (narrow()) { const open = navOpen(); b.title = open ? 'Luk menuen' : 'Vis hele menuen'; b.setAttribute('aria-label', b.title); b.setAttribute('aria-expanded', String(open)); }
  else if (b.hasAttribute('aria-expanded')) { b.title = document.documentElement.classList.contains('side-collapsed') ? 'Vis menu' : 'Skjul menu'; b.setAttribute('aria-label', b.title); b.removeAttribute('aria-expanded'); }
}

// ---------- phones and tablets (< 1280 px) ----------
const narrow = () => window.innerWidth < 1280;
const navOpen = () => document.documentElement.classList.contains('nav-open');
// The full navigation (the sidebar) as a panel over the page: the tablet rail's menu button and the phone's "Menu" tab.
function setNavOpen(on) {
  if (X.setNavOpen) return X.setNavOpen(on);
  if (on && !narrow()) on = false;
  if (navOpen() === !!on) return;
  document.documentElement.classList.toggle('nav-open', !!on);
  $('#sideNav')._h = null; renderNav();
  if (on) setTimeout(() => ($('#sideNav [aria-current="page"]') || $('#sideNav .nav-item'))?.focus({ preventScroll: true }), 60);
}
const TAB_IC = {
  menu: '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  warn: '<svg viewBox="0 0 24 24"><path d="M12 3.5 22 20H2Z"/><path d="M12 10v4.5M12 17.5v.01"/></svg>',
};
// Phones: Overblik, Musik, Styring, the apps from the navigation (at most two, one with Styring), Problemer when there is room, and "Menu" with the rest.
function renderTabBar(cur, probs) {
  const box = $('#tabBar'); if (!box) return;
  const tab = (attrs, label, icon, on, accent, badge) => `<button class="tab-item" type="button" ${attrs} ${on ? 'aria-current="page"' : ''} ${accent ? `style="--g-accent:${esc(accent)}"` : ''}>
    <span class="tab-ic">${icon}</span><span class="tab-label">${esc(label)}</span>${badge ? `<span class="tab-badge ${badge.warn ? 'warn' : ''}">${badge.n}</span>` : ''}</button>`;
  const items = [tab('data-view="home"', 'Overblik', I.grid, cur === 'home', 'var(--accent)')];
  if ((S.ha.ma || []).length && panel('home')) items.push(tab('data-music=""', 'Musik', MI.music, cur === 'music', 'var(--good)'));
  // Styring (lights, plugs …) is used every day: its own tab, one app fewer.
  const ctlTab = toolShown('styring');
  if (ctlTab) items.push(tab('data-view="styring"', 'Styring', TI.light, cur === 'styring', '#eab308'));
  for (const svc of navLinks().slice(0, ctlTab ? 1 : 2)) {
    items.push(canEmbed(svc)
      ? `<a class="tab-item" href="${esc(appHash(svc.id))}" data-app="${esc(svc.id)}" ${S.app === svc.id ? 'aria-current="page"' : ''}><span class="tab-ic">${navIcon(svc)}</span><span class="tab-label">${esc(svc.name)}</span></a>`
      : `<a class="tab-item" href="${esc(openHref(svc))}" target="_blank" rel="noopener"><span class="tab-ic">${navIcon(svc)}</span><span class="tab-label">${esc(svc.name)}</span></a>`);
  }
  if (isFamily()) probs = 0;
  const probTab = probs && items.length < 4;
  if (probTab) items.push(tab('data-view="problems"', 'Problemer', TAB_IC.warn, cur === 'problems', 'var(--critical)', { n: probs }));
  const updN = updShown() ? updCount() : 0;
  const updTab = updShown() && items.length < 4;
  if (updTab) items.push(tab('data-view="updates"', 'Opdater', UPD_IC, cur === 'updates', 'var(--accent)', updN ? { n: updN, warn: true } : null));
  const inMenu = !!cur && cur !== 'home' && !(ctlTab && cur === 'styring') && !(probTab && cur === 'problems') && !(updTab && cur === 'updates');
  const menuN = (!probTab ? probs : 0) + (!updTab ? updN : 0);
  items.push(tab('data-navopen aria-haspopup="dialog"', 'Menu', TAB_IC.menu, inMenu || navOpen(), null, menuN ? { n: menuN, warn: !(!probTab && probs) } : null));
  setHtml(box, items.join(''));
}
// The search field in the top bar and the one in the sidebar are the same search.
function setQuery(v) {
  for (const el of [$('#search'), $('#msearch')]) if (el && el.value !== v) el.value = v;
  S.query = v.trim();
}
function toggleMobileSearch(on) {
  document.documentElement.classList.toggle('msearch', on);
  if (on) setTimeout(() => $('#msearch').focus(), 30);
  else if (S.query) { setQuery(''); render(); }
}
// Tooltips on touch screens: a tap shows the [data-tip] text for a moment (they were hover-only).
let lastPointer = 'mouse';
function tapTip(el, x) {
  const tip = $('#tooltip');
  const box = el.closest('[data-tip], svg.spark[data-spark]');
  if (!box) return false;
  let text = null;
  if (box.matches('svg.spark')) {
    const svc = svcById(box.dataset.spark); const hist = svc ? historyOf(svc) : [];
    if (hist.length) { const r = box.getBoundingClientRect(); const i = Math.max(0, Math.min(hist.length - 1, Math.round(((x - r.left) / r.width) * (hist.length - 1)))); const h = hist[i]; text = `<b>${h.s === 'down' ? 'Nede' : `${h.ms} ms`}</b> · ${new Date(h.t).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}`; }
  } else if (box.dataset.tip) text = esc(box.dataset.tip);
  if (!text) return false;
  tip.innerHTML = text; tip.hidden = false; tip.style.whiteSpace = 'normal'; tip.style.maxWidth = `${Math.min(320, window.innerWidth - 16)}px`;
  const r = box.getBoundingClientRect();
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = `${Math.min(window.innerWidth - w - 8, Math.max(8, (x ?? r.left + r.width / 2) - w / 2))}px`;
  tip.style.top = `${r.top - h - 8 >= 8 ? r.top - h - 8 : r.bottom + 8}px`;
  clearTimeout(tapTip.t); tapTip.t = setTimeout(() => { tip.hidden = true; tip.style.whiteSpace = ''; tip.style.maxWidth = ''; }, 2600);
  return true;
}

function renderGroups() {
  const visible = groupsList().map((g) => ({ g, list: S.services.filter((s) => s.group === g.id && matches(s)).sort((a, b) => (a.order ?? 999) - (b.order ?? 999)) })).filter((x) => x.list.length);
  const total = visible.reduce((n, x) => n + x.list.length, 0);
  renderListHead(total);
  $('#emptyState').hidden = total > 0;
  $('#emptyState').textContent = S.query ? 'Ingen tjenester matcher søgningen.' : S.view === 'problems' ? 'Ingen problemer lige nu.' : 'Ingen tjenester her.';
  const single = !S.query && S.view !== 'problems';
  const structure = JSON.stringify([single, visible.map((x) => [x.g.id, x.g.name, x.g.accent])]);
  const root = $('#groups');
  if (root._structure !== structure) {
    root._structure = structure;
    root.innerHTML = visible.map((x) => `<section class="group" data-group="${esc(x.g.id)}">
      ${single ? '' : `<div class="group-head"><h2><span class="dot" style="background:${esc(x.g.accent)}"></span>${esc(x.g.name)}</h2><span class="meta"></span></div>`}
      <div class="cards"></div></section>`).join('');
  }
  for (const x of visible) {
    const sec = root.querySelector(`[data-group="${CSS.escape(x.g.id)}"]`);
    const meta = sec.querySelector('.meta');
    if (meta) meta.textContent = `${x.list.length} tjenester · ${x.list.filter((s) => statusOf(s).state === 'up').length} online`;
    patchCards(sec.querySelector('.cards'), x.list.map((svc) => ({ svc, g: x.g })));
  }
}

function renderViews() {
  // The app shown inside Kontrolrum went away (rights changed, auto-login removed): back to the page underneath.
  if (S.app && !canEmbed(svcById(S.app))) { closeApp(true); history.replaceState(null, '', hashFor(S.view, null)); }
  document.documentElement.classList.toggle('app-open', !!S.app);
  $('#appView').hidden = !S.app;
  if (APP_MODE) autoRail();
  if (S.view === 'updates' && !isAdminUser()) S.view = 'home';
  if (isTool(S.view) && S.pages && !toolShown(S.view)) S.view = 'home';
  if (S.view === 'music' && S.me && !canMusic()) S.view = 'home';
  if (isFamily() && !isTool(S.view) && S.view !== 'music') S.view = 'home';
  const home = S.view === 'home' && !S.query;
  const upd = S.view === 'updates' && !S.query;
  const tool = isTool(S.view) && !S.query;
  const music = S.view === 'music' && !S.query;
  document.documentElement.classList.toggle('music-open', music);
  $('#homeView').hidden = !home;
  $('#listView').hidden = home || upd || tool || music;
  $('#musicView').hidden = !music;
  $('#updatesView').hidden = !upd;
  $('#toolView').hidden = !tool;
  renderNav();
  renderFamily();
  if (home) renderFavorites(); else if (upd) renderUpdates(); else if (tool) renderTool(); else renderGroups();
}

function metricHtml(m) {
  const sev = m.state === 'critical' || m.state === 'warning' ? `<span class="badge-ic">${STATUS_ICON[m.state === 'critical' ? 'down' : 'warn'].replace('<svg', `<svg style="fill:var(--${m.state})"`)}</span>` : '';
  return `<div class="metric" ${m.tip ? `data-tip="${esc(m.tip)}"` : ''}><div class="k">${esc(m.label)}</div><div class="v" title="${esc(m.value)}${esc(m.unit || '')}">${sev}${esc(m.value)}${m.unit ? `<small>${esc(m.unit)}</small>` : ''}</div></div>`;
}

// Through the tunnel: an app with its own public address and no auto-login opens that (Jellyfin, HA); every other app
// on the home network opens on its own Kontrolrum name, logged in; internet apps with auto-login under /open/<id>/.
const openHref = (svc) => (viaPublicName()
  ? (svc.publicUrl && !svc.autoLogin ? svc.publicUrl : svc.hostOpen ? appOpenPath(svc) : svc.proxyPath || svc.publicUrl || svc.url)
  : svc.openPort ? embedSrc(svc, location) : (svc.openUrl || svc.url));

// ---------- apps shown inside Kontrolrum ("Vis inde i Kontrolrum") ----------
// A full-height iframe of the app's own Kontrolrum port on this page's host (or its own name through the tunnel), under
// a slim toolbar. The port checks the Kontrolrum login and rights on every request, so the iframe adds no access.
function openApp(id, fromHash = false) {
  const svc = svcById(id);
  if (!canEmbed(svc)) {
    // A deep link to something this user can't see here: just the page underneath. A click without a port: new tab.
    if (fromHash) { if (S.app) closeApp(true); history.replaceState(null, '', hashFor(S.view, null)); render(); }
    else if (svc?.url) window.open(openHref(svc), '_blank', 'noopener');
    return;
  }
  if (S.openId) closeDrawer(true);
  if (!$('#modal').hidden) closeModal();
  if (S.query) setQuery('');
  setNavOpen(false);
  if (!fromHash && S.app !== id) history.pushState({ krApp: id }, '', appHash(id));
  if (S.app !== id || !$('#appFrame')) {
    buildApp(svc);
    // Opened by a link, a reload or back/forward: the app's pages from before may still be in the history right
    // behind this entry, so "Luk" doesn't step back – it just sets the address to the page underneath.
    if (fromHash) S.appSure = false;
  }
  S.app = id;
  render();
  window.scrollTo({ top: 0 });
}

// "Login-metode" in the auto-login panel: how Kontrolrum logs in ('' = from the adapter). Admins only.
const LOGIN_METHODS = [['basic', 'Browserens login-boks (HTTP Basic)'], ['servarr', 'Sonarr/Radarr/Lidarr/Prowlarr'], ['tautulli', 'Tautulli'],
  ['seerr', 'Overseerr/Jellyseerr (lokalt login)'], ['spamfilter', 'Spamfilter'], ['fleetdeck', 'FleetDeck'], ['dantherm', 'Dantherm HCH5-styring'],
  ['warden', 'Kiosk Warden'], ['none', 'Appen husker selv sit login (ingen automatisk login)']];
function loginMethodField(svc) {
  const cur = svc.loginTypeSet || '';
  const auto = LOGIN_METHODS.find(([k]) => k === svc.loginType)?.[1] || svc.loginType;
  return `<div class="field"><label>Login-metode</label><select name="loginType">
      <option value=""${cur ? '' : ' selected'}>Automatisk (${esc(auto)})</option>
      ${LOGIN_METHODS.map(([k, label]) => `<option value="${k}"${cur === k ? ' selected' : ''}>${esc(label)}</option>`).join('')}
    </select></div>`;
}
async function saveLoginMethod(svc, value) {
  if ((value || '') === (svc.loginTypeSet || '')) return false;
  await api(`/api/services/${svc.id}`, { method: 'PUT', body: { loginType: value || '' } });
  return true;
}

// A small note in the app bar when Kontrolrum can't log in for you, instead of a silent login page (1.66.0).
function appLoginHint(svc) {
  const st = svc.ownLoginStatus || svc.loginStatus; // admins only; with SSO the admin's own session first
  if ((svc.autoLogin || st?.missing) && st && !st.ok && st.error) {
    return `<span class="app-hint warn" data-tip="${esc(`Automatisk login fejlede: ${st.error}`)}">Automatisk login fejler</span>`;
  }
  if (svc.loginHint === 'once') {
    return `<span class="app-hint" data-tip="${esc(`${svc.name} har sit eget login, som Kontrolrum ikke kan udfylde. Log ind én gang her – appen husker det på denne adresse.`)}">Log ind én gang – huskes herefter</span>`;
  }
  if (svc.loginHint === 'manual') {
    const tip = isAdminUser() ? `Gem ${svc.name}s login under "Automatisk login" i detaljerne, så logger Kontrolrum ind for alle med retten.` : 'Kontrolrum har intet login til denne app for dig. Log ind i appen – den husker det normalt.';
    return `<span class="app-hint" data-tip="${esc(tip)}">Log ind én gang – huskes herefter</span>`;
  }
  return '';
}

// App mode (index.html: the desktop app, or ?kr_app=1): edge to edge, a compact app bar, the window title follows the page.
const APP_MODE = document.documentElement.classList.contains('kr-app');

function buildApp(svc) {
  const box = $('#appView');
  box.setAttribute('aria-label', svc.name);
  box.innerHTML = `<div class="app-bar">
      <button class="app-back" data-app-act="close" aria-label="Tilbage">${I.back}<span>Tilbage</span></button>
      <span class="app-ic">${navIcon(svc)}</span><b class="app-name">${esc(svc.name)}</b>${appLoginHint(svc)}
      <span class="app-acts">
        <button class="btn" data-app-act="reload" data-tip="Indlæs ${esc(svc.name)} forfra">${I.refresh}<span class="app-lbl">Genindlæs</span></button>
        ${APP_MODE
          // The desktop app opens Kontrolrum's own app ports in a window of their own (not a browser tab).
          ? `<a class="btn" href="${esc(openHref(svc))}" target="_blank" rel="noopener" data-tip="Åbn ${esc(svc.name)} i et eget vindue">${I.ext}<span class="app-lbl">Eget vindue</span></a>`
          : `<a class="btn" href="${esc(openHref(svc))}" target="_blank" rel="noopener" data-tip="Åbn ${esc(svc.name)} logget ind i en ny fane">${I.ext}<span class="app-lbl">Åbn i ny fane</span></a>`}
        <button class="icon-btn app-close" data-app-act="close" aria-label="Luk" data-tip="Luk">${I.x}</button>
      </span></div>
    <div class="app-frame-wrap"><div class="app-loading" role="status">Henter ${esc(svc.name)}…</div>
      <iframe id="appFrame" class="app-frame" title="${esc(svc.name)}" src="${esc(embedSrc(svc, location))}" allow="clipboard-write; fullscreen"></iframe></div>`;
  if (X.appBar) X.appBar(box, svc);
  const frame = $('#appFrame');
  // Where the browser's history stands, so "Luk" can step back past the app's own pages: every page opened inside
  // the iframe adds an entry (history.length grows). A load that doesn't grow it is a reload, a replace or the
  // browser's back/forward inside the app – then the position is no longer known and "Luk" doesn't step back.
  S.appLoads = 0; S.appLen = history.length; S.appLenSeen = S.appLen; S.appSure = true; S.appReplacing = false;
  frame.addEventListener('load', () => {
    S.appLoads++;
    const len = history.length;
    if (S.appLoads > 1 && len <= S.appLenSeen && !S.appReplacing) S.appSure = false;
    S.appLenSeen = len; S.appReplacing = false;
    box.classList.add('loaded');
  });
  box.classList.remove('loaded');
}

// fromHash: the address already says where to go (back/forward, a link), so it isn't changed here.
function closeApp(fromHash = false) {
  if (!S.app) return;
  const id = S.app;
  if (!fromHash && S.appClosing?.id === id) return; // already stepping back (a second click, or typing on in the search field)
  if (!fromHash && history.state?.krApp === id) {
    // Opened from here: step back past the app's own pages to exactly where we came from (the browser's back button
    // then works as before). popstate → applyHash → closeApp(true) takes the panel down.
    const steps = history.length - S.appLen + 1;
    if (S.appSure && steps >= 1 && history.length < 50) {
      const closing = S.appClosing = { id };
      history.go(-steps);
      // Fallback if the browser didn't move (only this close attempt; a newer open/close has its own).
      setTimeout(() => { if (S.appClosing === closing && S.app === id) { teardownApp(); if (appFromHash(location.hash) === id) history.replaceState(null, '', hashFor(S.view, null)); render(); } }, 1000);
      return;
    }
  }
  teardownApp();
  // Not opened from here, or the history position is unknown: the address is just set to the page underneath.
  if (!fromHash) history.replaceState(null, '', hashFor(S.view, null));
  render();
}
function teardownApp() {
  S.app = null; S.appClosing = null;
  const box = $('#appView');
  box.innerHTML = ''; box.hidden = true; box.classList.remove('loaded');
  document.documentElement.classList.remove('app-open');
}

function appAction(act) {
  const svc = svcById(S.app);
  if (act === 'close') return closeApp();
  if (act === 'reload' && svc) {
    const frame = $('#appFrame'); if (!frame) return;
    $('#appView').classList.remove('loaded');
    // Replace (not a new history entry), so "Genindlæs" doesn't leave an extra step for the back button.
    S.appReplacing = true;
    try { frame.contentWindow.location.replace(embedSrc(svc, location)); } catch { S.appSure = false; frame.src = embedSrc(svc, location); }
  }
}
const hasLogin = (svc) => !!svc.autoLogin;
// A login is stored: user + password, or (FleetDeck) user + its SSO key, which replaces the password.
// The apps whose SSO key is saved with the login, and where the key is made.
// `help` is HTML (fixed text, shown under the field).
const ssoHelp = (made, where) => `Nøglen laves i <b>${made}</b>. Brugeren skal have <b>"Må logges ind fra Kontrolrum"</b>, og Kontrolrums IP skal stå i ${where}.`;
const SSO_KEY_APPS = {
  // FleetDeck (fd-release web/src/pages/Admin.tsx, panel "Log ind fra Kontrolrum"; docs/kontrolrum-sso.md): the key is shown
  // once; the users are ticked in the same panel. FleetDeck has no IP list for it (only a rate limit per IP).
  fleetdeck: { from: 'Fra FleetDeck → Indstillinger → Kontrolrum', where: 'FleetDeck',
    help: 'Nøglen laves i <b>FleetDeck → Indstillinger → fanen Kontrolrum → "Log ind fra Kontrolrum" → Lav SSO-nøgle</b> og vises kun den ene gang. Brugeren skal have fluebenet <b>"Må logges ind fra Kontrolrum"</b> i samme panel. Brugernavnet er FleetDeck-brugerens.' },
  spamfilter: { from: 'Fra Spamfilter → Indstillinger → Kontrolrum', where: 'Spamfilteret', help: ssoHelp('Spamfilter → Indstillinger → Kontrolrum', 'Spamfilteret') },
  dantherm: { from: 'Fra Dantherm → siden /kontrolrum-sso', where: 'Dantherm', help: ssoHelp('Dantherm → siden /kontrolrum-sso', 'Dantherm') },
  warden: { from: 'Fra Kiosk Warden → System → Login fra Kontrolrum', where: 'Kiosk Warden', help: ssoHelp('Kiosk Warden → System → Login fra Kontrolrum', 'Kiosk Warden') },
};
const loginStored = (svc) => svc.secretsSet?.includes('loginUser') && (svc.secretsSet?.includes('loginPass') || svc.secretsSet?.includes('ssoSecret'));

// ---------- card cameras: rotate between the service's cameras ----------
function camList(svc) {
  const list = (svc.cameras || []).map((c) => (typeof c === 'string' ? { entity: c } : c)).filter((c) => ent(c.entity));
  if (!list.length && svc.special === 'bambu' && ent(`image.${svc.haPrefix}_camera_image`)) list.push({ entity: `image.${svc.haPrefix}_camera_image`, name: 'Printer' });
  return list;
}
function camBlock(svc, metrics = []) {
  if (!haOk() || svc.monitor === false) return '';
  const cams = camList(svc);
  if (!cams.length) return '';
  // The card's metrics sit on the picture, so a camera doesn't make the card taller than its neighbours.
  const badge = metrics.length ? `<div class="cam-metrics" style="grid-template-columns:repeat(${Math.min(metrics.length, 5)}, minmax(0, 1fr))">${metrics.slice(0, 5).map((m) => `<span><small>${esc(m.label)}</small><b>${esc(String(m.value ?? '–'))}${m.unit ? `<i>${esc(m.unit)}</i>` : ''}</b></span>`).join('')}</div>`
    : svc.special === 'bambu' && bambuPrinting(svc) ? `<span class="cam-badge">${nf(num(bp(svc, 'print_progress')))} % · ${hours(num(bp(svc, 'remaining_time')))} tilbage</span>` : '';
  return `<div class="card-cam" data-cams="${esc(cams.map((c) => c.entity).join(','))}" data-names="${esc(cams.map((c) => c.name || ent(c.entity)?.a?.friendly_name || '').join('|'))}">${badge}</div>`;
}
const camState = { tick: Math.floor(Date.now() / 8000), bust: Math.floor(Date.now() / 30000) };
const camSrc = (id) => `/api/ha/image?entity=${encodeURIComponent(id)}&b=${camState.bust}`;
function hydrateCams() {
  for (const box of $$('.card-cam[data-cams]')) {
    if (box.querySelector('img')) continue;
    const ids = box.dataset.cams.split(','); const names = (box.dataset.names || '').split('|');
    const on = camState.tick % ids.length;
    box.insertAdjacentHTML('afterbegin', ids.map((id, i) => `<img src="${camSrc(id)}" alt="${esc(names[i] || '')}" class="${i === on ? 'on' : ''}" data-cam="${esc(id)}">`).join('')
      + (ids.length > 1 ? `<span class="cam-name">${esc(names[on] || '')}</span><span class="cam-dots">${ids.map((_, i) => `<i class="${i === on ? 'on' : ''}"></i>`).join('')}</span>` : ''));
  }
}
setInterval(() => {
  camState.tick++;
  for (const box of $$('.card-cam[data-cams]')) {
    const imgs = box.querySelectorAll('img'); if (imgs.length < 2) continue;
    const on = camState.tick % imgs.length;
    imgs.forEach((im, i) => im.classList.toggle('on', i === on));
    box.querySelectorAll('.cam-dots i').forEach((d, i) => d.classList.toggle('on', i === on));
    const n = box.querySelector('.cam-name'); if (n) n.textContent = (box.dataset.names || '').split('|')[on] || '';
  }
}, 8000);
setInterval(() => {
  camState.bust = Math.floor(Date.now() / 30000);
  for (const im of $$('.card-cam img[data-cam]')) { const pre = new Image(); pre.onload = () => { im.src = pre.src; }; pre.src = camSrc(im.dataset.cam); }
}, 30000);

// Poster strip (or camera thumbnails) on a card, from the adapter's gallery.
function cardMedia(svc) {
  const g = svc.adapterResult?.ok ? svc.adapterResult.data.gallery : null;
  const items = (g?.items || []).filter((it) => it.img);
  if (!items.length || svc.monitor === false) return '';
  if (g.wide) {
    const bust = `&t=${Math.floor(Date.now() / 30000)}`;
    return `<div class="card-cams">${items.slice(0, 4).map((it) => `<img src="${esc(imgUrl(svc, it.img))}${bust}" alt="${esc(it.title)}" data-tip="${esc(it.title)}" loading="lazy">`).join('')}</div>`;
  }
  return `<div class="card-posters ${g.square ? 'square' : ''}" data-tip="${esc(g.title)}">${items.slice(0, 6).map((it) => `<span class="${it.done ? 'done' : ''}"><img src="${esc(imgUrl(svc, it.img))}" alt="" loading="lazy" data-tip="${esc(it.title)}${it.sub ? ` · ${esc(it.sub)}` : ''}"></span>`).join('')}</div>`;
}

// Music Assistant players (from HA) that are playing or paused.
function maNow() {
  return (S.ha.ma || []).map((id) => [id, ent(id)]).filter(([, e]) => e && ['playing', 'paused'].includes(e.s) && e.a.media_title)
    .sort((a, b) => (a[1].s === 'playing' ? -1 : 1) - (b[1].s === 'playing' ? -1 : 1))
    .map(([id, e]) => ({ title: e.a.media_title, sub: [e.a.media_artist || e.a.media_album_name, (e.a.friendly_name || id).replace(/ \(MA\)$/i, '')].filter(Boolean).join(' · '),
      art: e.a.entity_picture ? `/api/ha/image?entity=${encodeURIComponent(id)}&v=${encodeURIComponent(e.a.media_title)}` : null, paused: e.s === 'paused' }));
}
const svcNow = (svc) => (svc.special === 'ma' ? maNow() : (svc.adapterResult?.ok ? (svc.adapterResult.data.now || []) : []).map((n) => ({ ...n, art: n.img ? imgUrl(svc, n.img) : null })));

// Compact "playing now" row on a card (first session + count).
function nowRow(svc) {
  const now = svcNow(svc);
  if (!now.length || svc.monitor === false) return '';
  const n = now[0];
  return `<div class="card-now ${svc.special === 'ma' ? 'square' : ''}">${n.art ? `<img src="${esc(n.art)}" alt="" loading="lazy">` : ''}<div class="cn-body"><b>${esc(n.title)}</b><span>${esc(n.sub || '')}</span>
    ${n.progress != null ? `<div class="meter"><i style="width:${(n.progress * 100).toFixed(1)}%"></i></div>` : ''}</div>${now.length > 1 ? `<span class="cn-more">+${now.length - 1}</span>` : ''}</div>`;
}

function cardHtml(svc, g) {
  if (X.card) return X.card(svc, g);
  const s = statusOf(svc);
  const meters = metersOf(svc);
  const ms = metricsOf(svc).filter((m) => m.gauge == null || !meters.length).slice(0, 6);
  const r = svc.adapterResult;
  const c = linkOf(svc).container;
  const tags = [];
  if (hasLogin(svc)) tags.push(`<span class="tag" data-tip="Åbn logger automatisk ind via Kontrolrum">${STATUS_ICON.up.replace('<svg', '<svg style="fill:var(--accent)"')}Auto-login</span>`);
  // A running container is already covered by the status dot; only a stopped one is worth a line.
  if (c && ent(c) && svc.monitor !== false && st(c) !== 'on') tags.push(`<span class="tag off">${STATUS_ICON.down}Docker stoppet</span>`);
  const hist = historyOf(svc);
  const up = hist.length ? Math.round((hist.filter((x) => x.s === 'up').length / hist.length) * 100) : null;
  const cam = camBlock(svc, ms);
  const msTxt = s.state === 'up' && /^\d+\s?ms$/.test(s.label) ? s.label : '';
  return `<article class="card ${s.state === 'down' ? 'is-down' : ''} ${svc.url ? '' : 'no-link'} ${S.openId === svc.id ? 'is-selected' : ''}" tabindex="0" data-id="${esc(svc.id)}" style="--g-accent:${esc(g?.accent || 'var(--accent)')}">
    <div class="card-top">
      ${iconHtml(svc)}
      <div class="card-title"><h3>${esc(svc.name)}${svc.url ? I.go : ''}</h3><div class="host">${esc(hostOf(svc.url))}</div></div>
      ${statusBadge(s, true)}
      <button class="fav-btn ${isFav(svc.id) ? 'on' : ''}" data-fav="${esc(svc.id)}" aria-pressed="${isFav(svc.id)}" aria-label="${isFav(svc.id) ? 'Fjern fra favoritter' : 'Tilføj til favoritter'}">${I.star}</button>
    </div>
    ${cam ? '' : ms.length ? `<div class="metrics">${ms.map(metricHtml).join('')}</div>` : meters.length ? '' : `<div class="card-note">${esc(svc.note || '')}</div>`}
    ${meters.length ? `<div class="card-meters">${meters.map((m) => meterRow(m.label, m.value, m.max, m.unit)).join('')}</div>` : ''}
    ${cam}
    ${svc.special === 'bambu' && haOk() && bambuPrinting(svc) ? `<div class="meter"><i style="width:${nf(num(bp(svc, 'print_progress')))}%"></i></div>` : ''}
    ${nowRow(svc)}
    ${nowRow(svc) ? '' : cardMedia(svc)}
    ${r && !r.ok ? `<div class="card-api-err">${STATUS_ICON.warn}API: ${esc(r.error)}</div>` : ''}
    ${tags.length ? `<div class="tagline">${tags.join('')}</div>` : ''}
    <div class="card-foot">
      ${hist.length > 1 ? sparkSvg(svc) : '<span style="flex:1"></span>'}
      ${msTxt ? `<span class="uptime ms" data-tip="Svartid ved seneste måling">${esc(msTxt)}</span>` : ''}
      ${up != null ? `<span class="uptime" data-tip="Andel svar af de sidste ${hist.length} målinger">${up}%</span>` : ''}
      <button class="info-btn" data-info="${esc(svc.id)}" aria-label="Detaljer om ${esc(svc.name)}">${I.info}<span class="ib-l">Detaljer</span></button>
    </div>
  </article>`;
}

function renderFoot() {
  const hs = S.ha.status;
  setHtml($('#foot'), `<span>Kontrolrum ${esc(S.version)}</span><span>${S.services.length} tjenester · måles hvert ${S.settings.probeIntervalSec}. sekund</span>
    <span>Home Assistant: ${hs.connected ? `forbundet (${esc(hs.version || '')})` : esc(hs.error || 'ikke forbundet')}</span>`);
}

function setHtml(el, html) { if (el && el._h !== html) { el._h = html; el.innerHTML = html; } }

let renderQueued = false;
function render() {
  chooseDesktopSpeaker();
  // the brand line under "Kontrolrum": the house's name from the local setup
  const bs = $('#brandSub'); if (bs && S.settings && bs.textContent !== houseName()) bs.textContent = houseName();
  if (!homeShown() && (live.base || live2.base)) liveStop();
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    renderTop(); renderHero(); renderKpis(); renderAlerts(); renderViews(); renderFoot();
    if (homeShown() && !S.query) { renderNow(); renderCar(); renderHeroCam(); }
    hydrateCams(); hydratePriceCard();
    if (S.openId) renderDrawerLive();
    renderMusicView();
    if (X.afterRender) X.afterRender();
  });
}

// ---------- drawer ----------
function svcById(id) { return S.services.find((s) => s.id === id); }

function openDrawer(id, fromHash = false) {
  const svc = svcById(id);
  if (!svc) return;
  S.openId = id;
  const d = $('#drawer');
  $('#drawerBody').innerHTML = `<div id="dLive"></div><div id="dForms"></div>`;
  renderDrawerLive(true);
  renderDrawerForms();
  d.classList.add('open'); d.setAttribute('aria-hidden', 'false');
  document.body.classList.add('drawer-open');
  render();
  if (!fromHash) history.replaceState(null, '', hashFor(S.view, id));
  setTimeout(() => $('.drawer-panel').focus?.(), 50);
}
function closeDrawer(fromHash = false) {
  S.openId = null;
  const d = $('#drawer');
  d.classList.remove('open'); d.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('drawer-open');
  render();
  if (!fromHash) history.replaceState(null, '', hashFor(S.view, null));
}

function chartBars(svc) {
  const hist = historyOf(svc);
  if (!hist.length) return '<div class="list-empty">Ingen målinger endnu.</div>';
  const max = Math.max(20, ...hist.map((x) => x.ms || 0));
  const bars = hist.map((x) => {
    const t = new Date(x.t).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
    const tip = x.s === 'down' ? `${t} · nede` : `${t} · ${x.ms} ms`;
    const hgt = x.s === 'down' ? 100 : Math.max(6, ((x.ms || 0) / max) * 100);
    return `<span class="${x.s}" style="height:${hgt.toFixed(0)}%" data-tip="${esc(tip)}"></span>`;
  }).join('');
  const first = new Date(hist[0].t).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
  return `<div class="chart-bars" role="img" aria-label="Svartid for de sidste ${hist.length} målinger">${bars}</div>
    <div class="chart-axis"><span>${first}</span><span>maks ${nf(max)} ms</span><span>nu</span></div>`;
}

function listHtml(l) {
  if (!l.items?.length) return '';
  return `<div class="d-section"><h4>${esc(l.title)}</h4><div class="list">${l.items.map((it) => `
    <div class="list-item"><span class="t">${it.done ? '✓ ' : ''}${esc(it.title)}</span><span class="m">${esc(it.meta || '')}</span>
    ${it.sub ? `<span class="s">${esc(it.sub)}</span>` : ''}
    ${it.progress != null ? `<div class="meter"><i style="width:${(Math.max(0, Math.min(1, it.progress)) * 100).toFixed(1)}%"></i></div>` : ''}</div>`).join('')}</div></div>`;
}

function toggleRow(id, title, sub, labels = ['Kører', 'Stoppet', 'Stop', 'Start']) {
  const on = st(id) === 'on';
  const [onL, offL, offAct, onAct] = labels;
  const isLight = id.startsWith('light.');
  return `<div class="toggle-row"><div class="grow"><div class="t">${esc(title)}</div><div class="s">${esc(sub || id)}</div></div>
    <span class="status ${on ? 'up' : isLight ? 'unknown' : 'down'}">${STATUS_ICON[on ? 'up' : isLight ? 'unknown' : 'down']}${on ? onL : offL}</span>
    ${canControl() ? `<button class="btn ${on && !isLight ? 'danger' : ''}" data-switch="${esc(id)}" data-to="${on ? 'turn_off' : 'turn_on'}" data-name="${esc(title)}" ${isLight ? 'data-noconfirm' : ''}>${on ? offAct : onAct}</button>` : ''}</div>`;
}

function renderDrawerLive(first = false) {
  const svc = svcById(S.openId);
  const box = $('#dLive');
  if (!svc || !box) return;
  const s = statusOf(svc);
  const r = svc.adapterResult;
  const data = r?.ok ? r.data : null;
  const metrics = metricsOf(svc);
  const link = linkOf(svc);
  const hist = historyOf(svc);
  const up = hist.length ? Math.round((hist.filter((x) => x.s === 'up').length / hist.length) * 1000) / 10 : null;
  const parts = [];

  parts.push(`<div class="d-head"><div class="d-head-row">${iconHtml(svc)}<div style="min-width:0;flex:1"><h2 id="drawerTitle">${esc(svc.name)}</h2>
    <div class="host">${esc(svc.url || '')}</div></div><button class="icon-btn close-x" data-close aria-label="Luk">${I.x}</button></div>
    <div class="d-actions">
      ${canEmbed(svc) ? `<button class="btn primary" data-app="${esc(svc.id)}">Åbn her</button><a class="btn" href="${esc(openHref(svc))}" target="_blank" rel="noopener" data-tip="Logget ind, i en ny fane">Ny fane ${I.ext}</a>`
        : svc.url ? `<a class="btn primary" href="${esc(openHref(svc))}" target="_blank" rel="noopener">${hasLogin(svc) ? 'Åbn med login' : 'Åbn'} ${I.ext}</a>` : ''}
      ${hasLogin(svc) ? `<a class="btn" href="${esc(svc.url)}" target="_blank" rel="noopener" data-tip="Uden automatisk login">Direkte ${I.ext}</a>` : ''}
      ${(svc.links || []).map((l) => `<a class="btn" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)} ${I.ext}</a>`).join('')}
      <button class="btn" data-action="refresh">${I.refresh}Opdater</button>
      ${statusBadge(s)}
    </div></div>`);

  const srcLabel = { server: 'Kontrolrum-serveren', browser: 'din browser', kuma: 'Uptime Kuma (HA)', container: 'Docker-status (HA)', ha: 'Home Assistant', api: 'tjenestens API', off: 'ingen (overvåges ikke)' }[s.src] || '–';
  parts.push(`<div class="d-section"><h4>Status</h4>
    <div class="kv">
      <span class="k">Status</span><span class="v">${esc(s.label)}${s.detail ? ` – ${esc(s.detail)}` : ''}</span>
      ${s.p?.code ? `<span class="k">HTTP</span><span class="v">${s.p.code}</span>` : ''}
      ${up != null ? `<span class="k">Oppetid</span><span class="v">${nf(up, 1)} % af de sidste ${hist.length} målinger</span>` : ''}
      <span class="k">Måles af</span><span class="v">${esc(srcLabel)}</span>
      ${s.p?.at ? `<span class="k">Sidst tjekket</span><span class="v">${ago(s.p.at)}</span>` : ''}
      ${data?.version ? `<span class="k">Version</span><span class="v">${esc(data.version)}</span>` : ''}
      ${(data?.info || []).map((x) => `<span class="k">${esc(x.label)}</span><span class="v">${esc(x.value)}</span>`).join('')}
      ${svc.note ? `<span class="k">Note</span><span class="v">${esc(svc.note)}</span>` : ''}
      ${svc.source ? `<span class="k">Kilde</span><span class="v">${esc({ fenrus: 'Importeret', unraid: 'Unraid', ha: 'Home Assistant', manual: 'Tilføjet her' }[svc.source] || svc.source)}</span>` : ''}
    </div>
    ${hist.length ? `<div style="margin-top:14px">${chartBars(svc)}</div>` : ''}</div>`);

  if (metrics.length) parts.push(`<div class="d-section"><h4>Nøgletal</h4><div class="d-metrics">${metrics.map((m) => `<div class="d-metric"><div class="k">${esc(m.label)}</div><div class="v">${esc(m.value)}${m.unit ? `<small> ${esc(m.unit)}</small>` : ''}</div></div>`).join('')}</div></div>`);
  if (r && !r.ok) parts.push(`<div class="d-section"><h4>API</h4><div class="card-api-err" style="font-size:13px">${STATUS_ICON.warn}${esc(r.error)} <span style="color:var(--text-3)">(${ago(r.at)})</span></div></div>`);
  if (data?.alerts?.length) parts.push(`<div class="d-section"><h4>Advarsler</h4><div class="list">${data.alerts.map((a) => `<div class="list-item"><span class="t"><span class="status ${a.level === 'critical' ? 'down' : 'warn'}" style="padding:2px 8px 2px 6px">${STATUS_ICON[a.level === 'critical' ? 'down' : 'warn']}${a.level === 'critical' ? 'Fejl' : 'Advarsel'}</span></span><span class="s">${esc(a.text)}</span></div>`).join('')}</div></div>`);
  const nowList = svcNow(svc);
  if (nowList.length) parts.push(`<div class="d-section"><h4>${['sonarr', 'radarr'].includes(svc.adapter) ? 'Downloader nu' : 'Afspilles nu'}</h4><div class="now-col">${nowList.map((n) => `<div class="now-tile big ${svc.special === 'ma' ? 'square' : ''}">
      <div class="now-art">${n.art ? `<img src="${esc(n.art)}" alt="">` : I.play}</div>
      <div class="now-body"><b>${esc(n.title)}</b><span>${esc(n.sub || '')}</span>${n.paused ? '<small>Pause</small>' : ''}
      ${n.progress != null ? `<div class="meter"><i style="width:${(n.progress * 100).toFixed(1)}%"></i></div>` : ''}</div></div>`).join('')}</div></div>`);
  if (svc.special === 'ma' && (S.ha.ma || []).length) {
    parts.push(`<div class="d-section"><h4>Afspillere</h4><div class="list">${(S.ha.ma || []).map((id) => [id, ent(id)]).filter(([, e]) => e).sort((a, b) => (a[1].a.friendly_name || a[0]).localeCompare(b[1].a.friendly_name || b[0], 'da')).map(([id, e]) => {
      const name = (e.a.friendly_name || id).replace(/ \(MA\)$/i, '');
      const label = { playing: 'spiller', paused: 'pause', idle: 'klar', off: 'slukket', unavailable: 'utilgængelig', on: 'tændt' }[e.s] || e.s;
      return `<div class="list-item"><span class="t">${esc(name)}</span><span class="status ${e.s === 'playing' ? 'up' : e.s === 'unavailable' ? 'down' : 'unknown'}" style="padding:2px 8px 2px 6px">${STATUS_ICON[e.s === 'playing' ? 'up' : e.s === 'unavailable' ? 'down' : 'unknown']}${esc(label)}</span>
        ${e.a.media_title && ['playing', 'paused'].includes(e.s) ? `<span class="s">${esc(e.a.media_title)}${e.a.media_artist ? ` · ${esc(e.a.media_artist)}` : ''}</span>` : ''}</div>`;
    }).join('')}</div></div>`);
  }
  for (const g of (data?.galleries?.length ? data.galleries : data?.gallery ? [data.gallery] : []).filter((x) => x.items?.length)) {
    const bust = g.live ? `&t=${Math.floor(Date.now() / 15000)}` : '';
    parts.push(`<div class="d-section"><h4>${esc(g.title)}${g.live ? ' · opdateres løbende' : ''}</h4><div class="gallery ${g.wide ? 'wide' : ''} ${g.square ? 'square' : ''}">${g.items.map((it) => `<figure>
      <div class="g-img">${it.img ? `<img src="${esc(imgUrl(svc, it.img))}${bust}" alt="" loading="lazy">` : ''}${it.done ? '<span class="g-done">✓</span>' : ''}</div>
      <figcaption><b>${esc(it.title)}</b>${it.sub ? `<span>${esc(it.sub)}</span>` : ''}</figcaption></figure>`).join('')}</div></div>`);
  }
  for (const l of (data?.lists || []).filter((l) => !(data.now?.length && /Afspilles|Downloader/.test(l.title)) && !(data.gallery && l.title === 'Kommende'))) parts.push(listHtml(l));

  // Configured HA buttons/toggles
  const btns = (svc.haButtons || []).filter((b) => ent(b.entity));
  if (btns.length && canControl()) {
    parts.push(`<div class="d-section"><h4>Handlinger</h4><div style="display:flex;gap:8px;flex-wrap:wrap">${btns.map((b) => {
      const domain = b.entity.split('.')[0];
      if (domain === 'button' || domain === 'input_button') return `<button class="btn" data-press="${esc(b.entity)}" data-name="${esc(b.label)}" ${b.confirm ? 'data-confirm="1"' : ''}>${esc(b.label)}</button>`;
      const on = st(b.entity) === 'on';
      return `<button class="btn ${on ? 'primary' : ''}" data-switch="${esc(b.entity)}" data-to="${on ? 'turn_off' : 'turn_on'}" data-name="${esc(b.label)}" ${b.confirm ? '' : 'data-noconfirm'}>${esc(b.label)}: ${on ? 'til' : 'fra'}</button>`;
    }).join('')}</div></div>`);
  }

  // Pending packages of update metrics that list them (Kiosk Warden's OS updates: attributes packages + snaps).
  for (const m of svc.haMetrics || []) {
    const e = m.entity?.startsWith('update.') && ent(m.entity);
    if (!e || e.s !== 'on' || !Array.isArray(e.a.packages)) continue;
    const items = [...e.a.packages, ...(e.a.snaps || []).map((x) => String(x).replace(' → ', ' snap → '))].map((x) => {
      const [name, ...rest] = String(x).split(' ');
      return { title: name, meta: rest.join(' ') };
    });
    // The same row as on the Opdateringer page: Install button, queue state and progress (admins only).
    const upd = isAdminUser() && updItems().find((x) => x.id === m.entity);
    if (upd) parts.push(`<div class="d-section">${updRow(upd)}</div>`);
    parts.push(listHtml({ title: `${m.label}: ${e.a.latest_version}${e.a.new_kernel || e.a.reboot_required ? ' · kræver genstart bagefter' : ''}`, items }));
  }

  // Home Assistant links
  const haRows = [];
  if (link.container && ent(link.container)) haRows.push(toggleRow(link.container, `Docker: ${svc.container}`, 'Unraid-container via Home Assistant'));
  const kp = link.kuma || svc.kuma;
  if (kp && haOk()) {
    const ks = kumaState(kp);
    haRows.push(`<div class="kv" style="margin-top:6px">
      <span class="k">Uptime Kuma</span><span class="v">${esc(kp)} · ${ks === 'up' ? 'oppe' : ks === 'down' ? 'nede' : esc(ks || '–')}</span>
      ${ent(`sensor.${kp}_uptime_30_days`) ? `<span class="k">Oppetid 30 d</span><span class="v">${nf(num(`sensor.${kp}_uptime_30_days`), 2)} %</span>` : ''}
      ${ent(`sensor.${kp}_response_time`) ? `<span class="k">Svartid</span><span class="v">${nf(num(`sensor.${kp}_response_time`))} ms</span>` : ''}
      ${ent(`sensor.${kp}_certificate_expiry`) ? `<span class="k">Certifikat</span><span class="v">udløber om ${nf(num(`sensor.${kp}_certificate_expiry`))} dage</span>` : ''}
    </div>`);
  }
  for (const e of svc.haEntities || []) if (ent(e)) haRows.push(`<div class="kv"><span class="k">${esc(ent(e).a.friendly_name || e)}</span><span class="v">${esc(st(e))} ${esc(unit(e))}</span></div>`);
  if (haRows.length) parts.push(`<div class="d-section"><h4>Home Assistant</h4>${haRows.join('')}</div>`);

  if (svc.special === 'bambu' && haOk()) parts.push(bambuDetail(svc));
  if (svc.special === 'unraid' && haOk()) parts.push(unraidDetail());
  if (svc.special === 'unifi' && haOk()) parts.push(unifiDetail());
  if (svc.special === 'ha' && haOk()) parts.push(haDetail());
  if (svc.id === 'uptime-kuma' && haOk()) parts.push(kumaDetail());

  if (X.drawerLive) X.drawerLive(parts, svc);
  const html = parts.join('');
  if (first || box._h !== html) {
    const panel = $('.drawer-panel'); const top = panel.scrollTop;
    box._h = html; box.innerHTML = html; panel.scrollTop = top;
  }
}

function unraidDetail() {
  const sw = containerSwitches();
  const vms = Object.keys(S.ha.states).filter((k) => k.startsWith(urId('vm_', 'switch')));
  const disks = Object.keys(S.ha.states).filter((k) => !!S.settings.ha?.unraid && k.includes(`${S.settings.ha.unraid}_disk_`) && k.endsWith('_usage'));
  const strip = new RegExp(`^(?:\\S+ )?${serverName().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} `, 'i');
  const nice = (k) => ent(k)?.a?.friendly_name?.replace(strip, '') || k;
  return `<div class="d-section"><h4>Server</h4><div class="kv">
      <span class="k">Unraid</span><span class="v">${esc(st(urId('unraid_version_2')) || '–')}</span>
      <span class="k">Oppe i</span><span class="v">${since(st(urId('up_since')))}</span>
      <span class="k">CPU-effekt</span><span class="v">${nf(num(urId('cpu_power')), 0)} W</span>
      <span class="k">Docker</span><span class="v">CPU ${nf(num(urId('docker_total_cpu')), 0)} % · RAM ${nf(num(urId('docker_total_memory_used')), 1)} GiB</span>
      <span class="k">Notifikationer</span><span class="v">${nf(num(urId('active_notifications')))}</span>
    </div></div>
    <div class="d-section"><h4>Diske</h4><div class="tile-rows">${disks.map((k) => meterRow(nice(k).replace(/ usage$/i, '').replace(/^Disk /i, ''), num(k))).join('')}</div></div>
    ${updSection(['unraid'], 'Container-opdateringer')}
    <div class="d-section"><h4>Containere (${sw.filter((k) => st(k) === 'on').length}/${sw.length} kører)</h4>${sw.map((k) => toggleRow(k, nice(k).replace(/^Container /i, ''), '')).join('')}</div>
    ${vms.length ? `<div class="d-section"><h4>Virtuelle maskiner</h4>${vms.map((k) => toggleRow(k, nice(k).replace(/^VM /i, ''), '')).join('')}</div>` : ''}`;
}

function unifiDetail() {
  const devs = netDevices().sort();
  const nice = (k) => (ent(k)?.a?.friendly_name || k).replace(/ (State|Tilstand)$/i, '');
  return `<div class="d-section"><h4>Gateway</h4>${meterRow('CPU', num(NET().cpu))}${meterRow('RAM', num(NET().memory))}</div>
    <div class="d-section"><h4>Enheder</h4><div class="list">${devs.map((k) => {
      const ok = st(k) === 'connected';
      return `<div class="list-item"><span class="t">${esc(nice(k))}</span><span class="status ${ok ? 'up' : 'warn'}" style="padding:2px 8px 2px 6px">${STATUS_ICON[ok ? 'up' : 'warn']}${esc(st(k))}</span></div>`;
    }).join('')}</div></div>`;
}

function haDetail() {
  const c = S.ha.counts || {};
  return `<div class="d-section"><h4>Huset</h4><div class="kv">
    <span class="k">Lys</span><span class="v">${c.lights_on ?? '–'} af ${c.lights ?? '–'} tændt</span>
    <span class="k">Automationer</span><span class="v">${c.automations_on ?? '–'} aktive</span>
    <span class="k">Utilgængelige</span><span class="v">${c.unavailable ?? '–'} entiteter</span>
    <span class="k">Notifikationer</span><span class="v">${c.notifications ?? '–'}</span>
    </div></div>
    ${isAdminUser() && S.updates?.ready ? updSection(['core', 'supervisor', 'os', 'app', 'hacs', 'device'], 'Opdateringer') : c.updates?.length ? `<div class="d-section"><h4>Opdateringer klar</h4><div class="list">${c.updates.map((u) => `<div class="list-item"><span class="t">${esc(u)}</span></div>`).join('')}</div></div>` : ''}
    <div class="d-section"><h4>HA-vært</h4>${meterRow('CPU', num('sensor.system_monitor_processor_use'))}${meterRow('RAM', num('sensor.system_monitor_memory_use_percent'))}${meterRow('Disk', num('sensor.system_monitor_disk_use_percent_config'))}</div>`;
}

function kumaDetail() {
  const ids = Object.keys(S.ha.states).filter((k) => /_status(_\d+)?$/.test(k) && ['up', 'down', 'pending', 'maintenance'].includes(st(k))).sort();
  return `<div class="d-section"><h4>Monitorer</h4><div class="list">${ids.map((k) => {
    const p = k.slice(7).replace(/_status(_\d+)?$/, '');
    const ok = st(k) === 'up';
    const target = st(`sensor.${p}_monitored_url`) || [st(`sensor.${p}_monitored_hostname`), st(`sensor.${p}_monitored_port`)].filter(Boolean).join(':');
    return `<div class="list-item"><span class="t">${esc(p)}</span><span class="status ${ok ? 'up' : 'down'}" style="padding:2px 8px 2px 6px">${STATUS_ICON[ok ? 'up' : 'down']}${ok ? 'oppe' : esc(st(k))}</span>
      <span class="s">${esc(target)}${ent(`sensor.${p}_uptime_30_days`) ? ` · 30 d: ${nf(num(`sensor.${p}_uptime_30_days`), 2)} %` : ''}</span></div>`;
  }).join('')}</div></div>`;
}

function iconOptions(cur) {
  const list = [...new Set([...(S.icons || []), ...(cur && !S.icons.includes(cur) ? [cur] : [])])];
  return `<option value="">(bogstaver)</option>` + list.map((i) => `<option value="${esc(i)}" ${i === cur ? 'selected' : ''}>${esc(i)}</option>`).join('');
}

function serviceForm(svc = {}, isNew = false) {
  const gs = groupsList();
  const adapterOpts = `<option value="">Ingen (kun link + status)</option>` + S.adapters.map((a) => `<option value="${a.id}" ${svc.adapter === a.id ? 'selected' : ''}>${esc(a.label)}</option>`).join('');
  return `<form class="form" data-form="${isNew ? 'new' : 'edit'}">
    <div class="field-row">
      <div class="field"><label>Navn</label><input name="name" required value="${esc(svc.name || '')}"></div>
      <div class="field"><label>Gruppe</label><select name="group">${gs.map((g) => `<option value="${esc(g.id)}" ${svc.group === g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div>
    </div>
    <div class="field"><label>URL (det der åbnes)</label><input name="url" type="url" placeholder="http://192.168.1.10:8080/" value="${esc(svc.url || '')}"></div>
    <div class="field"><label>API-URL</label><input name="apiUrl" type="url" placeholder="Tom = samme som URL" value="${esc(svc.apiUrl || '')}"><span class="hint">Bruges af adapteren, fx når web-adressen er en underside.</span></div>
    <div class="field-row">
      <div class="field"><label>Adapter (API)</label><select name="adapter">${adapterOpts}</select></div>
      <div class="field"><label>Statusmåling</label><select name="probe">
        <option value="server" ${(svc.probe || 'server') === 'server' ? 'selected' : ''}>Fra serveren</option>
        <option value="browser" ${svc.probe === 'browser' ? 'selected' : ''}>Fra browseren</option>
        <option value="none" ${svc.probe === 'none' ? 'selected' : ''}>Ingen</option></select></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Ikon</label><select name="icon">${iconOptions(svc.icon)}</select></div>
      <div class="field"><label>Unraid-container</label><input name="container" placeholder="fx jellyfin" value="${esc(svc.container || '')}"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Uptime Kuma-monitor</label><input name="kuma" placeholder="fx mols" value="${esc(svc.kuma || '')}"></div>
      <div class="field"><label>HA-entiteter</label><input name="haEntities" placeholder="sensor.x, switch.y" value="${esc((svc.haEntities || []).join(', '))}"></div>
    </div>
    <div class="field"><label>Note</label><input name="note" value="${esc(svc.note || '')}"></div>
    <label class="check"><input type="checkbox" name="monitor" value="1" ${svc.monitor === false ? '' : 'checked'}>Overvåg (status, historik og advarsler)</label>
    <label class="check"><input type="checkbox" name="navLink" value="1" ${svc.navLinkSet ?? svc.navLink ? 'checked' : ''}>Vis i navigationen</label>
    <span class="hint" style="margin-top:-6px">Åbner hele siden logget ind – i en ny fane, eller her i Kontrolrum hvis "Vis inde i Kontrolrum" er slået til. Virker kun med automatisk login, og kun for brugere der må bruge det.</span>
    <label class="check"><input type="checkbox" name="embed" value="1" ${svc.embedSet ?? svc.embed ? 'checked' : ''}>Vis inde i Kontrolrum</label>
    <span class="hint" style="margin-top:-6px">Navigationen og kortet viser siden logget ind her i Kontrolrum i stedet for en ny fane (giver også en linje i navigationen). Kræver automatisk login på en egen port.</span>
    <div class="field"><label>HA-kort (JSON)</label><textarea name="hacard" placeholder='{"haMetrics":[{"label":"CO₂","entity":"sensor.x","unit":"ppm"}],"haButtons":[{"label":"Genstart","entity":"button.y","confirm":true}],"statusEntity":"binary_sensor.z"}'>${esc(svc.haMetrics || svc.haButtons || svc.statusEntity ? JSON.stringify({ haMetrics: svc.haMetrics, haButtons: svc.haButtons, statusEntity: svc.statusEntity }, null, 2) : '')}</textarea>
      <span class="hint">Nøgletal og knapper fra Home Assistant på kortet. Knapper (button.*) trykkes; lys/kontakter skiftes.</span></div>
    <div class="field"><label>Ekstra links</label><textarea name="links" placeholder="Navn | https://…">${esc((svc.links || []).map((l) => `${l.label} | ${l.url}`).join('\n'))}</textarea></div>
    ${svc.adapter === 'json' || isNew ? `<div class="field"><label>Adapter-indstillinger (JSON)</label><textarea name="options" placeholder='{"path":"api/stats","header":"X-Api-Key","metrics":[{"label":"Brugere","path":"data.users"}]}'>${esc(svc.options ? JSON.stringify(svc.options, null, 2) : '')}</textarea><span class="hint">Kun til den generiske JSON-adapter.</span></div>` : ''}
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn primary" type="submit">${isNew ? 'Tilføj tjeneste' : 'Gem ændringer'}</button>
      ${!isNew ? `<button class="btn danger" type="button" data-action="delete">Slet</button>` : ''}
    </div></form>`;
}

function readServiceForm(form) {
  const f = Object.fromEntries(new FormData(form));
  let options;
  if (f.options && f.options.trim()) { options = JSON.parse(f.options); }
  let hacard = {};
  if (f.hacard && f.hacard.trim()) { try { hacard = JSON.parse(f.hacard); } catch { throw new Error('HA-kort: ugyldig JSON'); } }
  return {
    name: f.name.trim(), group: f.group, url: f.url.trim(), apiUrl: f.apiUrl.trim() || undefined,
    adapter: f.adapter || undefined, probe: f.probe, icon: f.icon, container: f.container.trim() || undefined,
    kuma: f.kuma.trim() || undefined, note: f.note.trim(), monitor: f.monitor === '1', navLink: f.navLink === '1', embed: f.embed === '1',
    haEntities: f.haEntities.split(',').map((x) => x.trim()).filter(Boolean),
    links: (f.links || '').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x.length >= 2 && x[1]).map(([label, url]) => ({ label, url })),
    ...(options !== undefined ? { options } : {}),
    haMetrics: hacard.haMetrics || [], haButtons: hacard.haButtons || [], ...(hacard.statusEntity ? { statusEntity: hacard.statusEntity } : {}),
  };
}

// 1.103.0: everything that is set up for a service lives in Indstillinger › Tjenester. The side panel keeps the status and
// one row "Indstillinger for <tjeneste> ›" (administrators only) that says how it stands: keys, login, own tab, monitored.
function drawerSetSummary(svc) {
  const L = saLogin(svc);
  return [
    saMissingKey(svc) ? 'API-nøgle mangler' : svc.secretsSet?.some((k) => S.adapters.find((a) => a.id === svc.adapter)?.fields.some((f) => f.key === k)) ? 'API-nøgle gemt' : '',
    L.k === 'ok' ? `login ${L.label === 'Virker' ? 'virker' : 'gemt'}` : L.k === 'err' ? 'login fejler' : L.k === 'basic' ? 'browserens login' : '',
    (svc.embedSet ?? svc.embed) && svc.url ? 'eget faneblad' : '',
    svc.monitor === false ? 'overvåges ikke' : 'overvåges',
  ].filter(Boolean).join(' · ');
}
function renderDrawerForms() {
  const svc = svcById(S.openId);
  const box = $('#dForms');
  if (!svc || !box) return;
  const parts = [];
  if (isAdminUser()) {
    parts.push(`<button type="button" class="d-setrow" data-action="sa-from-drawer" data-id="${esc(svc.id)}"${saMissingKey(svc) ? ' data-seg="api"' : ''}>
      <span class="d-setic" aria-hidden="true">${SVG2('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>')}</span>
      <span class="d-settx"><b>Indstillinger for ${esc(svc.name)}</b><small>${esc(drawerSetSummary(svc))}</small></span><span class="d-setchev" aria-hidden="true">›</span></button>`);
  }
  if (X.drawerForms) X.drawerForms(parts, svc);
  box.innerHTML = parts.join('');
}

// ---------- Indstillinger → Tjenester (1.101.0, the owner's choice "forslag A", AI-Workspace Kontrolrum/afventer/tjenester-admin) ----------
// One admin place for every service: filter chips, a top-menu strip to drag (or move with the arrow buttons), a table with
// the automatic login's state and the top-menu place, and an edit panel at the right (on phones: a page with the segments
// Generelt / Login / Visning / API). Only "gemt" marks ever come from the server – never a password, a key or a user name.
// It replaces the tab "Tilføj tjeneste": "+ Tilføj tjeneste" opens the same form in the panel. By Claude AI.
S.sa = { filter: 'all', group: '', q: '', sel: null, seg: 'general', armed: false, focus: null };
const TOPMENU_MAX = 6; const TOPMENU_DOCK = 2; // as public/ny/js/nav.js (PINNED_MAX / DOCK_APPS)
const byNavOrder = (a, b) => (a.order ?? 999) - (b.order ?? 999) || a.name.localeCompare(b.name, 'da');
// The top menu as nav.js builds it: switched on, with an address, not deactivated – in `order` alone.
const saTop = () => S.services.filter((s) => (s.navLinkSet ?? s.navLink) && s.url && !s.disabled).sort(byNavOrder);
function saLogin(svc) {
  const how = SSO_KEY_APPS[svc.loginType] && svc.secretsSet?.includes('ssoSecret') ? 'SSO-nøgle' : 'Bruger + adgangskode';
  if (!svc.url) return { k: 'na', label: 'Intet link', sub: 'Ingen adresse' };
  if (svc.loginType === 'none') return { k: 'na', label: 'Ikke muligt', sub: 'Appen husker selv sit login' };
  const stored = loginStored(svc) || svc.autoLogin;
  if (svc.loginType === 'basic') return stored ? { k: 'basic', label: 'Browserens login-boks', sub: 'Login gemt' } : { k: 'none', label: 'Ikke sat', sub: 'Intet login gemt' };
  const ls = svc.loginStatus;
  if (ls?.missing || (!stored && !ls)) return { k: 'none', label: 'Ikke sat', sub: 'Intet login gemt' };
  if (ls && !ls.ok && ls.error) return { k: 'err', label: 'Fejler', sub: ls.error };
  if (ls?.ok) return { k: 'ok', label: 'Virker', sub: how };
  return { k: 'ok', label: 'Gemt', sub: `${how} · ikke testet endnu` };
}
const saPill = (L) => `<span class="sa-pill ${L.k}">${esc(L.label)}</span>`;
// "Mangler nøgle": the adapter wants a key and none is stored (keys marked "valgfri" do not count), or the API says so.
function saMissingKey(svc) {
  if (svc.disabled) return false;
  const ad = S.adapters.find((a) => a.id === svc.adapter);
  if (!ad?.fields.length) return false;
  if (svc.adapterResult && !svc.adapterResult.ok && /^Mangler/.test(svc.adapterResult.error || '')) return true;
  if (ad.fields.some((f) => svc.secretsSet?.includes(f.key))) return false;
  return !ad.fields.every((f) => /valgfri/i.test(`${f.label} ${f.hint || ''}`)) && !(svc.adapter === 'jellyfin' && loginStored(svc));
}
// "Overvåges ikke" replaces the tab Overvågning (1.103.0): the switch is in the panel's Visning.
const SA_FILTERS = [['all', 'Alle', 'Alle'], ['err', 'Login fejler', 'Fejler'], ['key', 'Mangler nøgle', 'Nøgle'], ['none', 'Login ikke sat', 'Ikke sat'], ['top', 'I topmenu', 'Topmenu'], ['unmon', 'Overvåges ikke', 'Ikke overvåget'], ['off', 'Deaktiveret', 'Deaktiveret']];
function saMatch(svc, f) {
  if (f === 'err') return saLogin(svc).k === 'err';
  if (f === 'key') return saMissingKey(svc);
  if (f === 'unmon') return svc.monitor === false;
  if (f === 'none') return saLogin(svc).k === 'none';
  if (f === 'top') return !!(svc.navLinkSet ?? svc.navLink);
  if (f === 'off') return !!svc.disabled;
  return true;
}
function saList() {
  const q = S.sa.q.trim().toLowerCase();
  return S.services.filter((s) => saMatch(s, S.sa.filter) && (!S.sa.group || s.group === S.sa.group)
    && (!q || [s.name, s.url, s.navLabel, groupOf(s)?.name].some((x) => String(x || '').toLowerCase().includes(q))))
    .sort((a, b) => groupsList().findIndex((g) => g.id === a.group) - groupsList().findIndex((g) => g.id === b.group) || a.name.localeCompare(b.name, 'da'));
}
const saWhere = (svc) => [groupOf(svc)?.name || svc.group, svc.url ? hostOf(svc.url) : ''].filter(Boolean).join(' · ');
function saChips() {
  return SA_FILTERS.map(([f, long, short]) => `<button type="button" class="sa-chip${f === 'off' ? ' sa-wide' : ''}" data-action="sa-filter" data-f="${f}" aria-pressed="${S.sa.filter === f}"><span class="l-long">${long}</span><span class="l-short">${short}</span> <b>${S.services.filter((s) => saMatch(s, f)).length}</b></button>`).join('');
}
function saStrip() {
  const top = saTop();
  const it = (s, i) => `<li class="sa-tmi${i >= TOPMENU_MAX ? ' over' : ''}${S.sa.sel === s.id ? ' sel' : ''}" data-id="${esc(s.id)}" title="${i < TOPMENU_DOCK ? 'Kommer også i mobilens dock' : i >= TOPMENU_MAX ? 'Ud over de 6 pladser – står under Mere' : ''}">
      <span class="grip" aria-hidden="true">⋮</span>${iconHtml(s, 'sm')}<span class="nm">${esc(s.navLabel || s.name)}</span><span class="n">#${i + 1}</span>
      <button type="button" class="sa-mv" data-action="sa-move" data-id="${esc(s.id)}" data-dir="-1" aria-label="Flyt ${esc(s.name)} til venstre"${i ? '' : ' disabled'}>‹</button><button type="button" class="sa-mv" data-action="sa-move" data-id="${esc(s.id)}" data-dir="1" aria-label="Flyt ${esc(s.name)} til højre"${i < top.length - 1 ? '' : ' disabled'}>›</button></li>`;
  const free = TOPMENU_MAX - top.length;
  return `<span class="sa-strip-l">Topmenu</span><ol class="sa-tm" aria-label="Topmenuens rækkefølge">${top.map(it).join('')}${free > 0 ? `<li class="sa-tmi sa-slot" aria-hidden="true">+ ${free} ${free === 1 ? 'ledig' : 'ledige'}</li>` : ''}</ol>
    <span class="sa-strip-h"><span class="l-long">Træk for rækkefølge · de ${TOPMENU_DOCK} første kommer i mobilens dock</span><span class="l-short">hold og træk</span></span>`;
}
function saRows() {
  const list = saList(), top = saTop();
  if (!list.length) return '<p class="empty sa-none">Ingen tjenester passer til filteret.</p>';
  return list.map((s) => {
    const L = saLogin(s), pos = top.findIndex((x) => x.id === s.id) + 1;
    const tm = pos ? `#${pos}${s.navLabel ? ` · ${esc(s.navLabel)}` : ''}` : '';
    return `<button type="button" class="sa-row${S.sa.sel === s.id ? ' on' : ''}${s.disabled ? ' off' : ''}" data-action="sa-pick" data-id="${esc(s.id)}" aria-current="${S.sa.sel === s.id}">
      <span class="sa-nm">${iconHtml(s, 'sm')}<span><b>${esc(s.name)}${s.disabled ? ' <i class="sa-off">deaktiveret</i>' : ''}${saMissingKey(s) ? ' <i class="sa-off sa-miss">mangler nøgle</i>' : ''}${s.monitor === false && !s.disabled ? ' <i class="sa-off">overvåges ikke</i>' : ''}</b><small><span class="l-long">${esc(saWhere(s))}</span><span class="l-short">${esc(groupOf(s)?.name || s.group)}${pos ? ` · topmenu #${pos}` : ''}</span></small></span></span>
      <span class="sa-lg">${saPill(L)}<small>${esc(L.sub)}</small></span>
      <span class="sa-tmc">${tm ? `<span class="sa-tag">${tm}</span>` : '–'}</span>
      <span class="sa-chev" aria-hidden="true">›</span></button>`;
  }).join('');
}
function saColorField(cur) {
  return `<div class="field sa-colors sa-full"><label id="saColL">Farve</label><div class="sa-sw" role="radiogroup" aria-labelledby="saColL">
    <label title="Ingen (fra ikonet)"><input type="radio" name="color" value=""${cur ? '' : ' checked'}><i class="none"></i><span class="sr-only">Ingen</span></label>
    ${SVC_COLORS.map(([k, label, hex]) => `<label title="${label}"><input type="radio" name="color" value="${k}"${cur === k ? ' checked' : ''}><i style="background:${hex}"></i><span class="sr-only">${label}</span></label>`).join('')}</div></div>`;
}
const saSet = (svc, k) => (svc.secretsSet?.includes(k) ? `<span class="secret-set">${STATUS_ICON.up}gemt</span>` : '');
// 1.104.0: who each Kontrolrum user is in the app (the SSO assertion's user). Empty = the user under "Automatisk login".
// Each Kontrolrum user gets a session of their own in the app either way. Only the admin sees the names (svc.ssoUsers).
function saSsoUsers(svc, sso) {
  if (!S.users) {
    api('/api/users').then((u) => { S.users = u; if (S.sa.sel === svc.id) saRefresh(['panel']); }).catch(() => {});
    return '<p class="tile-note">Henter Kontrolrum-brugere …</p>';
  }
  const map = svc.ssoUsers || {};
  return `<div class="sa-ssou"><h5 class="sa-h">Brugere i ${esc(sso.where)}</h5>
    <p class="tile-note">Med SSO-nøglen logger Kontrolrum hver person ind som deres egen bruger i ${esc(sso.where)}. Skriv brugernavnet i appen ud for personen; tomt = brugeren under "Automatisk login". Brugeren skal også have fluebenet i ${esc(sso.where)}. Kun personer med retten til automatisk login bliver logget ind.</p>
    <div class="sa-grid">${S.users.map((u) => `<div class="field"><label>${esc(u.name || u.username)} <small>(${esc(u.username)})</small></label><input name="ssou.${esc(u.id)}" autocomplete="off" spellcheck="false" maxlength="128" value="${esc(map[u.id] || '')}" placeholder="Som Automatisk login"></div>`).join('')}</div></div>`;
}
function saLoginPart(svc) {
  if (!svc.url) return '<p class="tile-note">Tjenesten har ingen adresse, så der er intet at logge ind på.</p>';
  const L = saLogin(svc), sso = SSO_KEY_APPS[svc.loginType], set = loginStored(svc);
  const banner = L.k === 'err' ? `<div class="sa-banner err">${esc(L.sub)}</div>`
    : L.k === 'ok' && svc.loginStatus?.ok ? `<div class="sa-banner ok">Automatisk login virker${svc.loginStatus.at ? ` – tjekket ${esc(ago(svc.loginStatus.at))}` : ''}.</div>` : '';
  // 1.104.0: the admin's own session in an SSO app (as their linked app user, or as the stored user) is shown on its own line
  const own = sso ? svc.ownLoginStatus : null;
  const ownAs = svc.ownSsoUser ? `som ${esc(svc.ownSsoUser)}` : 'som brugeren under "Automatisk login"';
  const ownLine = own && !own.ok && own.error ? `<div class="sa-banner err">Dit eget login (${ownAs}) fejler: ${esc(own.error)}</div>`
    : own?.ok ? `<p class="tile-note">Dit eget login (${ownAs}) virker${own.at ? ` – tjekket ${esc(ago(own.at))}` : ''}.</p>` : '';
  if (svc.loginType === 'none') {
    return `${banner}<div class="sa-grid">${loginMethodField(svc)}</div><p class="tile-note">${esc(svc.name)} gemmer sit login i browseren, så Kontrolrum kan ikke logge ind for dig. "Åbn" går direkte, og browseren husker dit login.${svc.adapter === 'jellyfin' && set ? ' Det gemte login bruges kun til at hente data (plakater, afspilning) via Jellyfins API.' : ''}</p>
      ${set ? '<div><button class="linkish sa-danger" type="button" data-action="sa-clear-login">Fjern gemt login</button></div>' : ''}`;
  }
  return `${banner}${ownLine}<div class="sa-grid">
      ${loginMethodField(svc)}
      <div class="field"><label>${svc.loginType === 'seerr' ? 'E-mail' : 'Brugernavn'} ${set ? `<span class="secret-set">${STATUS_ICON.up}gemt</span>` : ''}</label><input name="loginUser" autocomplete="off" placeholder="${set ? '(uændret)' : ''}"></div>
      <div class="field"><label>Adgangskode ${saSet(svc, 'loginPass')}</label><input name="loginPass" type="password" autocomplete="new-password" placeholder="${svc.secretsSet?.includes('loginPass') ? '•••••••• (uændret)' : sso ? 'Ikke nødvendig med SSO-nøgle' : ''}"></div>
      <div class="field sa-sso"${sso ? '' : ' hidden'}><label>SSO-nøgle ${saSet(svc, 'ssoSecret')}</label><input name="ssoSecret" type="password" autocomplete="off" spellcheck="false" placeholder="${svc.secretsSet?.includes('ssoSecret') ? '•••••••• (uændret)' : esc(sso?.from || '')}"></div>
    </div>
    ${Object.entries(SSO_KEY_APPS).map(([k, a]) => `<p class="sa-help" data-sso="${k}"${svc.loginType === k ? '' : ' hidden'}>${a.help}</p>`).join('')}
    ${sso ? saSsoUsers(svc, sso) : ''}
    ${svc.loginType === 'basic' ? '<p class="tile-note">Siden spørger i browserens egen login-boks; Kontrolrum svarer for dig. Det kan ikke testes på forhånd.</p>' : ''}
    ${set ? '<div><button class="linkish sa-danger" type="button" data-action="sa-clear-login">Fjern login</button></div>' : ''}`;
}
function saPanel() {
  if (S.sa.sel === 'new') {
    return `<div class="sa-ph"><div class="sa-pt"><h3>Ny tjeneste</h3><small>Login, API-nøgler, topmenu og farve sættes bagefter her.</small></div><button class="icon-btn sa-x" type="button" data-action="sa-close" aria-label="Luk">${I.x}</button></div>
      ${serviceForm({ group: S.sa.group || groupsList()[0]?.id || 'hjem', probe: 'server' }, true)}`;
  }
  const svc = svcById(S.sa.sel);
  if (!svc) return '<div class="sa-empty"><p>Vælg en tjeneste i listen for at rette navn, gruppe, ikon, farve, adresse, API-nøgler, automatisk login, visning og måling.</p><p class="tile-note">Træk i topmenu-striben for at ændre rækkefølgen.</p></div>';
  const L = saLogin(svc), pos = saTop().findIndex((x) => x.id === svc.id) + 1;
  const nav = !!(svc.navLinkSet ?? svc.navLink), emb = !!(svc.embedSet ?? svc.embed), fav = isFav(svc.id), mon = svc.monitor !== false;
  const ad = S.adapters.find((a) => a.id === svc.adapter);
  const miss = saMissingKey(svc);
  const tg = (k, on, label, extra = '', dis = false, sub = '') => `<button type="button" class="sa-tg" role="switch" aria-checked="${on}" data-action="sa-toggle" data-k="${k}"${dis ? ' disabled' : ''} data-set-f="${k}"><i aria-hidden="true"></i><span>${label}${extra}${sub ? `<small>${sub}</small>` : ''}</span></button>`;
  const loginable = svc.url && !['none', 'basic'].includes(svc.loginType);
  const seg = (id, l) => `<button type="button" role="tab" data-action="sa-seg" data-seg="${id}" aria-selected="${S.sa.seg === id}">${l}${id === 'api' && miss ? '<i class="sa-dot" aria-label="mangler"></i>' : ''}</button>`;
  const segs = SERVICE_SEGMENTS.map(([id, l]) => seg(id, l)).join('');
  // API-nøgler: the adapter's fields (keys, tokens) – only "gemt" marks come from the server
  const apiPart = !ad ? `<p class="tile-note">Tjenesten har ingen adapter, så der er ingen API-nøgler. En adapter vælges under <button class="linkish" type="button" data-action="sa-seg" data-seg="measure">Måling ›</button></p>`
    : !ad.fields.length ? `<p class="tile-note">${esc(ad.label)} behøver ingen nøgle.</p>`
    : `<p class="tile-note">Nøgler gemmes kun på Kontrolrum-serveren og sendes aldrig tilbage til browseren.</p>
      ${svc.massStatus ? `<p class="tile-note" data-mass-status="${esc(svc.massStatus.state)}"><b>Direkte forbindelse:</b> ${esc(svc.massStatus.text)}</p>` : ''}
      <div class="sa-grid">${ad.fields.map((f) => `<div class="field sa-full"><label>${esc(f.label)} ${saSet(svc, f.key)}</label>
        <input name="key.${esc(f.key)}" type="${f.secret ? 'password' : 'text'}" autocomplete="off" spellcheck="false" placeholder="${svc.secretsSet?.includes(f.key) ? '•••••••• (uændret)' : 'Indsæt nøglen'}">
        ${f.hint ? `<span class="hint">${esc(f.hint)}</span>` : ''}</div>`).join('')}</div>
      ${svc.adapterResult && !svc.adapterResult.ok ? `<div class="sa-banner err">${esc(svc.adapterResult.error || 'API-fejl')}</div>` : svc.adapterResult?.ok && svc.secretsSet?.some((k) => ad.fields.some((f) => f.key === k)) ? '<div class="sa-banner ok">API svarer.</div>' : ''}
      ${ad.fields.some((f) => svc.secretsSet?.includes(f.key)) ? '<div><button class="linkish sa-danger" type="button" data-action="sa-clear-keys">Fjern nøgler</button></div>' : ''}`;
  const gs = groupsList();
  const adapterOpts = `<option value="">Ingen (kun link + status)</option>${S.adapters.map((a) => `<option value="${a.id}"${svc.adapter === a.id ? ' selected' : ''}>${esc(a.label)}</option>`).join('')}`;
  const hacard = svc.haMetrics?.length || svc.haButtons?.length || svc.statusEntity ? JSON.stringify({ haMetrics: svc.haMetrics, haButtons: svc.haButtons, statusEntity: svc.statusEntity }, null, 2) : '';
  const pills = `${miss ? '<span class="sa-pill none">API-nøgle mangler</span>' : ''}${saPill(L)}${mon ? '' : '<span class="sa-pill na">Overvåges ikke</span>'}`;
  return `<div class="sa-ph">${iconHtml(svc, 'lg')}<div class="sa-pt"><h3>${esc(svc.name)}</h3><small>${esc(saWhere(svc))}</small></div>
      <div class="sa-pr">${pills}</div>
      <button class="icon-btn sa-x" type="button" data-action="sa-close" aria-label="Tilbage til listen">${I.x}</button></div>
    <div class="sa-segs" role="tablist" aria-label="Afsnit">${segs}</div>
    <section class="sa-sec sa-vis" data-seg="view"><h4 class="sa-h">Visning</h4><div class="sa-tgs">
      ${tg('nav', nav, 'Topmenu', pos ? ` <b>#${pos}</b>` : '', !svc.url)}${tg('embed', emb, 'Eget faneblad', '', !svc.url)}${tg('fav', fav, 'På min forside')}${tg('monitor', mon, 'Overvåges', '', false)}</div>
      <p class="tile-note">Topmenu og eget faneblad åbner siden logget ind – kun for brugere, der må bruge automatisk login. "På min forside" gælder kun dig. Uden "Overvåges" bliver tjenesten stående som link, men den måles ikke og giver ingen advarsler.</p></section>
    <form class="sa-form" data-form="sa-edit" data-id="${esc(svc.id)}" autocomplete="off">
      <section class="sa-sec" data-seg="general"><h4 class="sa-h">Generelt</h4><div class="sa-grid">
        <div class="field"><label>Navn</label><input name="name" required value="${esc(svc.name)}"></div>
        <div class="field"><label>Gruppe</label><select name="group">${gs.map((g) => `<option value="${esc(g.id)}"${svc.group === g.id ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div>
        <div class="field"><label>Ikon</label><select name="icon">${iconOptions(svc.icon)}</select></div>
        <div class="field"><label>Kort navn i topmenuen</label><input name="navLabel" maxlength="20" placeholder="Tom = ${esc(svc.name)}" value="${esc(svc.navLabel || '')}"></div>
        ${saColorField(svc.color || '')}
        <div class="field sa-full"><label>Adresse (det der åbnes)</label><input name="url" type="url" placeholder="http://192.168.1.10:8080/" value="${esc(svc.url || '')}"></div>
        <div class="field sa-full"><label>Note</label><input name="note" value="${esc(svc.note || '')}"></div>
      </div></section>
      <section class="sa-sec" data-seg="api"><h4 class="sa-h">API-nøgler${ad ? ` · ${esc(ad.label)}` : ''} ${miss ? '<span class="sa-pill none">mangler</span>' : ''}</h4>${apiPart}</section>
      <section class="sa-sec" data-seg="login"><h4 class="sa-h">Automatisk login ${L.k === 'err' ? saPill(L) : ''}</h4>${saLoginPart(svc)}</section>
      <section class="sa-sec" data-seg="measure"><h4 class="sa-h">Måling</h4><div class="sa-grid">
        <div class="field"><label>Adapter (API)</label><select name="adapter">${adapterOpts}</select></div>
        <div class="field"><label>Statusmåling</label><select name="probe">
          <option value="server"${(svc.probe || 'server') === 'server' ? ' selected' : ''}>Fra serveren</option>
          <option value="browser"${svc.probe === 'browser' ? ' selected' : ''}>Fra browseren</option>
          <option value="none"${svc.probe === 'none' ? ' selected' : ''}>Ingen</option></select></div>
        <div class="field sa-full"><label>API-URL</label><input name="apiUrl" type="url" placeholder="Tom = samme som adressen" value="${esc(svc.apiUrl || '')}"><span class="hint">Bruges af adapteren, fx når web-adressen er en underside.</span></div>
        <div class="field"><label>Unraid-container</label><input name="container" placeholder="fx jellyfin" value="${esc(svc.container || '')}"></div>
        <div class="field"><label>Uptime Kuma-monitor</label><input name="kuma" placeholder="fx mols" value="${esc(svc.kuma || '')}"></div>
        <div class="field sa-full"><label>HA-entiteter</label><input name="haEntities" placeholder="sensor.x, switch.y" value="${esc((svc.haEntities || []).join(', '))}"></div>
      </div><p class="tile-note">${mon ? 'Tjenesten overvåges: status, historik og advarsler.' : 'Tjenesten overvåges ikke – slå det til under Visning.'}</p></section>
      <section class="sa-sec" data-seg="adv"><h4 class="sa-h">Avanceret</h4><div class="sa-grid">
        <div class="field sa-full"><label>HA-kort (JSON)</label><textarea name="hacard" spellcheck="false" placeholder='{"haMetrics":[{"label":"CO₂","entity":"sensor.x","unit":"ppm"}],"haButtons":[{"label":"Genstart","entity":"button.y","confirm":true}],"statusEntity":"binary_sensor.z"}'>${esc(hacard)}</textarea>
          <span class="hint">Nøgletal og knapper fra Home Assistant på kortet. Knapper (button.*) trykkes; lys/kontakter skiftes.</span></div>
        <div class="field sa-full"><label>Ekstra links</label><textarea name="links" placeholder="Navn | https://…">${esc((svc.links || []).map((l) => `${l.label} | ${l.url}`).join('\n'))}</textarea></div>
        ${svc.adapter === 'json' ? `<div class="field sa-full"><label>Adapter-indstillinger (JSON)</label><textarea name="options" spellcheck="false" placeholder='{"path":"api/stats","header":"X-Api-Key","metrics":[{"label":"Brugere","path":"data.users"}]}'>${esc(svc.options ? JSON.stringify(svc.options, null, 2) : '')}</textarea><span class="hint">Kun til den generiske JSON-adapter.</span></div>` : ''}
      </div></section>
      <div class="sa-foot"><button class="btn primary" type="submit">${loginable || ad?.fields.length ? 'Gem og test' : 'Gem'}</button>
        <button class="btn" type="button" data-action="sa-disable">${svc.disabled ? 'Aktivér' : 'Deaktivér'}</button><span class="sp"></span>
        <button class="btn ${S.sa.armed ? 'sa-armed' : 'danger'}" type="button" data-action="sa-delete">${S.sa.armed ? `Bekræft: Slet ${esc(svc.name)}` : 'Slet…'}</button></div>
    </form>`;
}
function saHtml() {
  const add = `<button class="btn primary sa-add" type="button" data-action="sa-new">${I.plus}Tilføj tjeneste</button>`;
  return `<div class="sa${S.sa.sel ? ' sa-open' : ''}" id="saBox">
    <div class="sa-top"><div class="sa-chips" role="group" aria-label="Filter">${saChips()}</div><span class="sp"></span>
      <label class="sa-gsel"><span class="sr-only">Gruppe</span><select class="cg-input" data-sa="group"><option value="">Alle grupper</option>${groupsList().map((g) => `<option value="${esc(g.id)}"${S.sa.group === g.id ? ' selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>
      <label class="sa-q"><span class="sr-only">Søg</span><input class="cg-input" type="search" data-sa="q" placeholder="Søg tjeneste…" value="${esc(S.sa.q)}"></label>${add}</div>
    <div class="sa-strip" id="saStrip">${saStrip()}</div>
    <div class="sa-split">
      <div class="sa-tbl" role="region" aria-label="Tjenester"><div class="sa-th" aria-hidden="true"><span>Tjeneste</span><span>Automatisk login</span><span class="sa-tmc">Topmenu</span><span></span></div><div id="saRows">${saRows()}</div></div>
      <aside class="sa-panel" id="saPanel" data-seg="${S.sa.seg}" aria-label="Redigér tjeneste">${saPanel()}</aside>
    </div>
    <button class="btn primary sa-fab" type="button" data-action="sa-new">${I.plus}Tilføj tjeneste</button>
  </div>`;
}
// Partial updates keep the search field's focus and what is typed in the panel.
function saRefresh(parts = ['chips', 'strip', 'rows', 'panel']) {
  const box = $('#saBox'); if (!box) return;
  // the arrow button or row that has focus keeps it when the strip or list is rebuilt (also by the live stream)
  const a = document.activeElement;
  if (!S.sa.focus && a && box.contains(a) && a.dataset.id) {
    const id = CSS.escape(a.dataset.id);
    if (a.matches('.sa-mv') && parts.includes('strip')) S.sa.focus = `.sa-mv[data-id="${id}"][data-dir="${a.dataset.dir}"]:not([disabled]), .sa-tmi[data-id="${id}"] .sa-mv:not([disabled])`;
    else if (a.matches('.sa-row') && parts.includes('rows')) S.sa.focus = `.sa-row[data-id="${id}"]`;
  }
  if (!box.classList.contains('sa-tmonly')) box.classList.toggle('sa-open', !!S.sa.sel);
  const chips = $('.sa-chips', box), strip = $('#saStrip'), rows = $('#saRows'), p = $('#saPanel');
  if (parts.includes('chips') && chips) chips.innerHTML = saChips();
  if (parts.includes('strip') && strip) strip.innerHTML = saStrip();
  if (parts.includes('rows') && rows) rows.innerHTML = saRows();
  if (parts.includes('panel') && p) { const kept = saTyped(p); p.dataset.seg = S.sa.seg; p.innerHTML = saPanel(); saRestore(p, kept); if (X.tidy) { if (S.sa.sel === 'new') X.tidy(p); } }
  const tms = $('#modalBody .set-tms'); if (tms) tms.outerHTML = tmTogglesHtml();
  if (S.sa.focus) { $(S.sa.focus)?.focus(); S.sa.focus = null; }
}
// What is typed in the panel survives its redraw (settings-menu.js typedFields): only for the same service, and not what a
// "Gem og test" has just saved (S.sa.saved) – that comes back from the server.
function saTyped(p) {
  const form = p.querySelector('form'); if (!form) return null;
  const fields = [...form.elements].filter((el) => el.name && !el.disabled).map((el) => ({
    name: el.name, kind: el.type === 'checkbox' ? 'check' : el.type === 'radio' ? 'radio' : el.tagName === 'SELECT' ? 'select' : 'text',
    value: el.value, initial: el.tagName === 'SELECT' ? ([...el.options].find((o) => o.defaultSelected) || el.options[0])?.value ?? '' : el.defaultValue,
    checked: el.checked, initialChecked: el.defaultChecked,
  }));
  return { id: form.dataset.id || 'new', vals: typedFields(fields, S.sa.saved) };
}
function saRestore(p, kept) {
  const form = p.querySelector('form');
  if (!form || !kept || (form.dataset.id || 'new') !== kept.id) return;
  for (const [name, v] of Object.entries(kept.vals)) {
    const el = form.elements[name]; if (!el) continue;
    if (el instanceof RadioNodeList) { for (const r of el) if (r.type === 'radio') r.checked = r.value === v; } else if (el.type === 'checkbox') el.checked = v; else el.value = v;
  }
}
const saOpen = () => !$('#modal').hidden && !!$('#saBox');
// The live stream brought new services: the list and the strip follow; the panel only when nothing is being typed in it.
function saLive() { if (saOpen()) saRefresh(['chips', 'strip', 'rows', ...($('#saPanel')?.contains(document.activeElement) ? [] : ['panel'])]); }
async function saSaveOrder(ids) {
  const r = await api('/api/services/nav-order', { method: 'PUT', body: { ids } });
  for (const o of r.order) { const s = svcById(o.id); if (s) s.order = o.order; }
  saRefresh(['strip', 'rows', 'panel']); render();
  toast('Topmenuens rækkefølge er gemt');
}
// One "Gem og test" for the whole panel: only what changed is sent. Keys and logins go to /secrets (never back), the rest to
// the service; a stored login is tested again at once, and new API keys make the adapter run before the answer.
const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
function saChanges(svc, f) {
  const name = String(f.name || '').trim(), url = String(f.url || '').trim(), navLabel = String(f.navLabel || '').trim();
  if (!name) throw new Error('Navn skal udfyldes');
  const body = {};
  if (name !== svc.name) body.name = name;
  if (f.group !== undefined && f.group !== svc.group) body.group = f.group;
  if ((f.icon || '') !== (svc.icon || '')) body.icon = f.icon || '';
  if ((f.color || '') !== (svc.color || '')) body.color = f.color || '';
  if (url !== (svc.url || '')) body.url = url;
  if (navLabel !== (svc.navLabel || '')) body.navLabel = navLabel;
  if (f.note !== undefined && String(f.note).trim() !== (svc.note || '')) body.note = String(f.note).trim();
  if (f.loginType !== undefined && (f.loginType || '') !== (svc.loginTypeSet || '')) body.loginType = f.loginType || '';
  // Måling
  if (f.adapter !== undefined && (f.adapter || '') !== (svc.adapter || '')) body.adapter = f.adapter || null;
  if (f.probe !== undefined && f.probe !== (svc.probe || 'server')) body.probe = f.probe;
  for (const k of ['apiUrl', 'container', 'kuma']) if (f[k] !== undefined && String(f[k]).trim() !== (svc[k] || '')) body[k] = String(f[k]).trim() || null;
  if (f.haEntities !== undefined) { const v = String(f.haEntities).split(',').map((x) => x.trim()).filter(Boolean); if (!sameJson(v, svc.haEntities || [])) body.haEntities = v; }
  // Avanceret
  if (f.links !== undefined) {
    const v = String(f.links).split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x.length >= 2 && x[1]).map(([label, u]) => ({ label, url: u }));
    if (!sameJson(v, svc.links || [])) body.links = v;
  }
  if (f.hacard !== undefined) {
    let h = {};
    if (String(f.hacard).trim()) { try { h = JSON.parse(f.hacard); } catch { throw new Error('HA-kort: ugyldig JSON'); } }
    if (!sameJson(h.haMetrics || [], svc.haMetrics || [])) body.haMetrics = h.haMetrics || [];
    if (!sameJson(h.haButtons || [], svc.haButtons || [])) body.haButtons = h.haButtons || [];
    if ((h.statusEntity || '') !== (svc.statusEntity || '')) body.statusEntity = h.statusEntity || null;
  }
  if (f.options !== undefined) {
    let o;
    if (String(f.options).trim()) { try { o = JSON.parse(f.options); } catch { throw new Error('Adapter-indstillinger: ugyldig JSON'); } }
    if (!sameJson(o, svc.options)) body.options = o ?? null;
  }
  if (Object.keys(f).some((k) => k.startsWith('ssou.'))) {
    const map = {};
    for (const [k, v] of Object.entries(f)) if (k.startsWith('ssou.') && String(v).trim()) map[k.slice(5)] = String(v).trim();
    const cur = svc.ssoUsers || {};
    const same = Object.keys(map).length === Object.keys(cur).length && Object.entries(map).every(([k, v]) => cur[k] === v);
    if (!same) body.ssoUsers = Object.keys(map).length ? map : null;
  }
  const login = {}, keys = {};
  if (f.loginUser) login.loginUser = String(f.loginUser).trim();
  if (f.loginPass) login.loginPass = f.loginPass;
  if (f.ssoSecret) login.ssoSecret = String(f.ssoSecret).trim();
  for (const [k, v] of Object.entries(f)) if (k.startsWith('key.') && String(v).trim()) keys[k.slice(4)] = String(v).trim();
  return { body, login, keys };
}
async function saSave(form) {
  const svc = svcById(form.dataset.id); if (!svc) return;
  const sent = Object.fromEntries(new FormData(form));
  const { body, login, keys } = saChanges(svc, sent);
  const type = body.loginType !== undefined ? body.loginType || svc.loginType : svc.loginType;
  if (Object.keys(login).length && !loginStored(svc) && (!login.loginUser || (!login.loginPass && !login.ssoSecret && !svc.secretsSet?.includes('ssoSecret') && !keys.ssoSecret))) {
    throw new Error(SSO_KEY_APPS[type] ? 'Udfyld brugernavn og adgangskode eller SSO-nøgle' : 'Udfyld både brugernavn og adgangskode');
  }
  if (Object.keys(body).length) await apiKeep(`/api/services/${svc.id}`, { method: 'PUT', body });
  // "Gem og test": storing the login (or nothing new, with one stored) makes the server log in again at once and
  // answer with loginStatus. HTTP Basic and "none" have nothing to test.
  let res = null;
  const sec = { ...keys, ...login };
  if (Object.keys(sec).length || ((body.url ?? svc.url) && loginStored(svc) && !['none', 'basic'].includes(type))) {
    res = await api(`/api/services/${svc.id}/secrets`, { method: 'PUT', body: sec });
  }
  if (Object.keys(keys).length) await api(`/api/services/${svc.id}/refresh`, { method: 'POST' }).catch(() => {});
  // the form is not reset: what was typed in another segment while the server measured stays (saTyped); what was sent is
  // drawn again from the server's answer, and saved keys and passwords are emptied
  S.sa.saved = sent;
  try { await reload(); } catch (err) { S.sa.saved = null; throw err; }
  S.sa.armed = false;
  const ls = res?.loginStatus; const now = svcById(svc.id);
  const parts = [];
  if (ls) parts.push(ls.ok ? 'login virker' : `login fejler: ${ls.error || 'ukendt fejl'}`);
  if (Object.keys(keys).length) parts.push(now?.adapterResult?.ok ? 'API svarer' : `API: ${now?.adapterResult?.error || 'intet svar endnu'}`);
  const note = keepNote();
  toast(parts.length ? `Gemt${note} – ${parts.join(' · ')}` : Object.keys(body).length ? `Gemt${note}` : 'Intet nyt at gemme');
  try { saRefresh(); } finally { S.sa.saved = null; }
}
async function saAction(action, el) {
  const svc = svcById(S.sa.sel);
  if (action === 'sa-pick') { S.sa.sel = el.dataset.id; S.sa.armed = false; saRefresh(['strip', 'rows', 'panel']); setSyncHash(); if (narrow()) $('#modal .modal-panel').scrollTop = 0; return; }
  if (action === 'sa-close') { const was = S.sa.sel; S.sa.sel = null; S.sa.armed = false; if (was && was !== 'new') S.sa.focus = `.sa-row[data-id="${CSS.escape(was)}"]`; saRefresh(['strip', 'rows', 'panel']); setSyncHash(); return; }
  if (action === 'sa-new') { S.sa.sel = 'new'; S.sa.armed = false; saRefresh(['rows', 'panel']); $('#saPanel input[name=name]')?.focus(); return; }
  if (action === 'sa-filter') { S.sa.filter = el.dataset.f; saRefresh(['chips', 'rows']); return; }
  if (action === 'sa-seg') {
    S.sa.seg = el.dataset.seg; $('#saPanel').dataset.seg = S.sa.seg; for (const b of $$('#saPanel .sa-segs [role=tab]')) b.setAttribute('aria-selected', b.dataset.seg === S.sa.seg);
    setSyncHash();
    return;
  }
  if (action === 'sa-move') {
    const ids = saTop().map((s) => s.id), i = ids.indexOf(el.dataset.id), j = i + Number(el.dataset.dir);
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    S.sa.focus = `.sa-mv[data-id="${CSS.escape(el.dataset.id)}"][data-dir="${el.dataset.dir}"]:not([disabled]), .sa-tmi[data-id="${CSS.escape(el.dataset.id)}"] .sa-mv:not([disabled])`;
    await saSaveOrder(ids); return;
  }
  if (!svc) return;
  if (action === 'sa-toggle') {
    const k = el.dataset.k;
    el.disabled = true;
    if (k === 'fav') { await toggleFav(svc.id); saRefresh(['panel']); return; }
    if (k === 'embed') await api(`/api/services/${svc.id}`, { method: 'PUT', body: { embed: !(svc.embedSet ?? svc.embed) } });
    if (k === 'monitor') { await api(`/api/services/${svc.id}`, { method: 'PUT', body: { monitor: svc.monitor === false } }); await reload(); saRefresh(); toast(svc.monitor === false ? `${svc.name} overvåges igen` : `${svc.name} overvåges ikke længere`); return; }
    if (k === 'nav') {
      const on = !(svc.navLinkSet ?? svc.navLink);
      await api(`/api/services/${svc.id}`, { method: 'PUT', body: { navLink: on } });
      // switched on: it goes last in the top menu
      if (on) await api('/api/services/nav-order', { method: 'PUT', body: { ids: [...saTop().map((s) => s.id).filter((x) => x !== svc.id), svc.id] } });
    }
    await reload(); saRefresh(); toast('Gemt'); return;
  }
  if (action === 'sa-disable') { el.disabled = true; await api(`/api/services/${svc.id}`, { method: 'PUT', body: { disabled: !svc.disabled } }); await reload(); saRefresh(); toast(svc.disabled ? `${svc.name} er slået til igen` : `${svc.name} er deaktiveret`); return; }
  if (action === 'sa-delete') {
    if (!S.sa.armed) { S.sa.armed = true; S.sa.focus = '#saPanel [data-action=sa-delete]'; saRefresh(['panel']); clearTimeout(S.sa.armT); S.sa.armT = setTimeout(() => { if (S.sa.armed) { S.sa.armed = false; if (saOpen()) saRefresh(['panel']); } }, 6000); return; }
    S.sa.armed = false;
    await api(`/api/services/${svc.id}`, { method: 'DELETE' });
    S.sa.sel = null; await reload(); saRefresh(); toast(`${svc.name} er slettet`); return;
  }
  if (action === 'sa-clear-keys') {
    const ad = S.adapters.find((a) => a.id === svc.adapter); if (!ad) return;
    if (!confirm(`Fjern API-nøglerne for ${svc.name}?`)) return;
    await api(`/api/services/${svc.id}/secrets`, { method: 'PUT', body: Object.fromEntries(ad.fields.map((f) => [f.key, ''])) });
    await reload(); saRefresh(); toast('Nøgler fjernet'); return;
  }
  if (action === 'sa-clear-login') {
    if (!confirm(`Fjern det gemte login for ${svc.name}?`)) return;
    await api(`/api/services/${svc.id}/secrets`, { method: 'PUT', body: { loginUser: '', loginPass: '', ...(SSO_KEY_APPS[svc.loginType] ? { ssoSecret: '' } : {}) } });
    await reload(); saRefresh(); toast('Login fjernet');
  }
}
// The top-menu strip: drag a chip (mouse anywhere on it; touch on its grip, so the strip still scrolls sideways).
function saDragInit() {
  let drag = null;
  document.addEventListener('pointerdown', (e) => {
    const it = e.target.closest?.('#saStrip .sa-tmi[data-id]');
    if (!it || e.button > 0 || e.target.closest('button')) return;
    if (e.pointerType !== 'mouse' && !e.target.closest('.grip')) return;
    e.preventDefault();
    const list = it.parentElement;
    drag = { it, list, x: e.clientX, y: e.clientY, moved: false, before: [...list.querySelectorAll('.sa-tmi[data-id]')].map((x) => x.dataset.id).join() };
    try { it.setPointerCapture(e.pointerId); } catch { /* old browsers */ }
  });
  document.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
    drag.moved = true; drag.it.classList.add('drag');
    const others = [...drag.list.querySelectorAll('.sa-tmi[data-id]')].filter((x) => x !== drag.it);
    const next = others.find((x) => { const r = x.getBoundingClientRect(); return e.clientY < r.top || (e.clientY <= r.bottom && e.clientX < r.left + r.width / 2); });
    drag.list.insertBefore(drag.it, next || drag.list.querySelector('.sa-slot'));
  });
  const end = async () => {
    if (!drag) return;
    const d = drag; drag = null;
    d.it.classList.remove('drag');
    if (!d.moved) { S.sa.sel = d.it.dataset.id; S.sa.armed = false; saRefresh(['strip', 'rows', 'panel']); return; }
    const ids = [...d.list.querySelectorAll('.sa-tmi[data-id]')].map((x) => x.dataset.id);
    if (ids.join() === d.before) return;
    try { await saSaveOrder(ids); } catch (err) { toast(err.message); await reload(); saRefresh(); }
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
  document.addEventListener('input', (e) => { if (e.target.matches?.('#saBox [data-sa=q]')) { S.sa.q = e.target.value; saRefresh(['rows']); } });
  document.addEventListener('change', (e) => {
    if (e.target.matches?.('#saBox [data-sa=group]')) { S.sa.group = e.target.value; saRefresh(['rows']); }
    // another login method: the SSO key's field and help follow the choice before it is saved
    if (e.target.matches?.('#saPanel select[name=loginType]')) {
      const svc = svcById(S.sa.sel); const t = e.target.value || (svc?.loginTypeSet ? '' : svc?.loginType) || '';
      const f = $('#saPanel .sa-sso'); if (f) f.hidden = !SSO_KEY_APPS[t];
      for (const p of $$('#saPanel [data-sso]')) p.hidden = p.dataset.sso !== t;
    }
  });
}

// ---------- settings modal ----------
// openModal() = Indstillinger as the list on phones (the first section on wide screens); openModal('<group>/<section>') there.
function openModal(tab = '') {
  setNavOpen(false);
  const m = $('#modal');
  if (m.hidden && !location.hash.startsWith('#indstillinger')) S.set.prevHash = location.hash;
  m.hidden = false;
  renderModal(tab);
}
function closeModal() {
  $('#modal').hidden = true; openCams.stopAll?.(); liveBig.stop(); renderHeroCam(true);
  // the dialog's address goes with it: back to where the page was
  if (location.hash.startsWith('#indstillinger')) history.replaceState(history.state, '', S.set.prevHash || hashFor(S.view, S.openId));
  S.set.prevHash = null;
}

// ---- Indstillinger → Opdateringer: Kontrolrum itself (server/selfupdate.js + the host helper unraid/update-runner.sh), the
// desktop app's builds on the server (server/desktopsync.js). One line each: version, channel, "ny version klar" and a
// button. Nothing here ever installs an older version. The music card is part of Kontrolrum since 1.101.0 (public/vendor,
// tools/sync-music-card.sh) and has no line of its own: it is updated with Kontrolrum. Skitse A (2026-11-19), sketches in AI-Workspace Kontrolrum/skitser/opdateringer. By Claude AI.
const BOX_IC = {
  kontrolrum: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  desktop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="2" y="5" width="20" height="12" rx="2"/><path d="M2 14h20M9 20h6"/></svg>',
  music: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>',
};
const updWhen = (t) => (t ? new Date(t).toLocaleString('da-DK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–');
const vNewer = (a, b) => { const x = String(a || '').split('.').map(Number), y = String(b || '').split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
function updChannel(key, ch) {
  return `<label class="kru-chsel"><span class="sr-only">Kanal</span><select data-upd-channel="${key}" aria-label="Kanal">
    <option value="stable"${ch !== 'beta' ? ' selected' : ''}>Stabil</option><option value="beta"${ch === 'beta' ? ' selected' : ''}>Beta</option></select></label>`;
}
function kruRow({ id, name, version, channelKey, channel, ready, note, buttons, sub }) {
  return `<div class="kru-row" data-updrow="${id}"><span class="kru-ic">${BOX_IC[id]}</span>
    <div class="kru-main"><div class="kru-name">${esc(name)}</div>
      <div class="kru-meta"><span class="kru-ver">${esc(version || '–')}</span>${updChannel(channelKey, channel)}${ready ? `<span class="kru-new">${esc(ready)} klar</span>` : note ? `<span class="kru-ok">${esc(note)}</span>` : ''}</div></div>
    <div class="kru-acts">${buttons}</div>${sub ? `<div class="kru-sub">${sub}</div>` : ''}</div>`;
}
function updKontrolrum(k) {
  if (!k) return '';
  const job = k.job, run = job?.state === 'koerer', ready = k.available?.version;
  let sub = '';
  if (k.pending) sub = `Anmodning om ${esc(k.pending.tag)} sendt – værtshjælperen henter den inden for et minut. <button class="linkish" data-action="upd-kr-cancel">Fortryd</button>`;
  else if (job && (run || (job.finishedAt && Date.now() - job.finishedAt < 24 * 3600_000))) sub = `${run ? '' : job.state === 'faerdig' ? '✓ ' : ''}${esc(job.message)}${job.log?.length ? ` <details class="kru-log"><summary>Log</summary><pre>${esc(job.log.slice(-15).join('\n'))}</pre></details>` : ''}`;
  if (!k.runner?.alive) sub += `${sub ? '<br>' : ''}${k.runner?.installed ? `Værtshjælperen på ${esc(serverName())} er ikke set siden ${esc(updWhen(k.runner.seenAt))}.` : `Værtshjælperen er ikke installeret på ${esc(serverName())} endnu (unraid/install-update-runner.sh).`}`;
  if (k.error) sub += `${sub ? '<br>' : ''}<span class="kru-err">${esc(k.error)}</span>`;
  const can = ready && k.runner?.alive && !k.pending && !run;
  return kruRow({ id: 'kontrolrum', name: 'Kontrolrum', version: k.current, channelKey: 'kontrolrumChannel', channel: k.channel, ready, note: run ? 'opdaterer…' : k.message && !ready ? 'Nyeste' : '',
    buttons: ready ? `<button class="btn primary" data-action="upd-kr-update" data-tag="${esc(k.available.tag)}"${can ? '' : ' disabled'}>Opdatér</button>` : '', sub });
}
function updDesktop(d) {
  if (!d) return '';
  const inst = d.installed?.version, rel = d.release?.version, ready = rel && (!inst || vNewer(rel, inst)) ? rel : null;
  let sub = d.progress ? `${esc(d.progress)}…` : d.error ? `<span class="kru-err">${esc(d.error)}</span>` : '';
  sub += `${sub ? ' ' : ''}<details class="kru-more"><summary>Repo</summary><form class="form" data-form="desktop"><div class="field"><label>Skrivebordsappens repo</label><input name="desktopRepo" value="${esc(S.settings.desktopRepo || 'MRDonnii/kontrolrum-desktop')}" placeholder="ejer/navn"></div><div><button class="btn" type="submit">Gem</button></div></form></details>`;
  return kruRow({ id: 'desktop', name: 'Skrivebordsappen', version: inst, channelKey: 'desktopChannel', channel: d.channel, ready, note: !inst ? 'ingen på serveren endnu' : d.lastCheck && !d.error ? 'Nyeste' : '',
    buttons: `<button class="btn${ready ? ' primary' : ''}" data-action="desktop-sync-now"${d.checking ? ' disabled' : ''}>${d.checking ? 'Henter…' : ready ? 'Opdatér' : 'Søg nu'}</button>`, sub });
}
function updBoxInner() {
  const b = S.updBox;
  if (!b) return '<p class="hint">Henter status…</p>';
  const last = Math.max(b.kontrolrum?.lastCheck || 0, b.desktop?.lastCheck || 0);
  const checking = b.kontrolrum?.checking;
  return `<div class="kru-head"><h3>Opdateringer</h3><span class="kru-when">${checking ? 'Søger…' : last ? `Tjekket ${esc(ago(last))}` : 'Ikke tjekket endnu'} · <button class="linkish" data-action="upd-check"${checking ? ' disabled' : ''}>Søg nu</button></span></div>
    <div class="kru-list">${updKontrolrum(b.kontrolrum)}${updDesktop({ ...b.desktop, ...(S.desktopSync || {}) })}</div>
    <section id="krDesktopUpdate" hidden></section>`;
}
function updBoxHtml() { return `<section class="kru" id="updBox">${updBoxInner()}</section>`; }
let updPoll = null;
function renderUpdBox() {
  const box = $('#updBox');
  if (!box || $('#modal').hidden) { clearTimeout(updPoll); updPoll = null; return; }
  // the desktop app's own panel lives inside the box: keep it as it is
  const app = $('#krDesktopUpdate');
  box.innerHTML = updBoxInner();
  if (app?.dataset.ready) $('#krDesktopUpdate').replaceWith(app);
  else window.__krMountUpdater?.($('#krDesktopUpdate'));
  // The host helper writes its progress to files: look again while a request waits or runs.
  const k = S.updBox?.kontrolrum;
  clearTimeout(updPoll); updPoll = null;
  if (k && (k.pending || k.job?.state === 'koerer')) updPoll = setTimeout(loadUpdBox, 5000);
}
async function loadUpdBox() {
  try { S.updBox = await api('/api/opdateringer'); renderUpdBox(); } catch { /* shown on the next try */ }
}
function renderDesktopSync() { renderUpdBox(); }

// ---- Indstillinger → Musik: the persons with their own Music Assistant user (server/masspeople.js; Claude AI, 2026-11-20) ----
const MP_STATE = { connected: 'Forbundet', connecting: 'Forbinder …', refused: 'Tokenet blev afvist', unreachable: 'Kan ikke nå Music Assistant', off: 'Ikke i brug lige nu' };
async function loadMusicPeople() {
  try { S.musicPeople = await api('/api/music-people'); } catch (e) { S.musicPeople = { error: e.message }; }
  renderMusicPeople();
}
function renderMusicPeople() {
  const box = $('#mpBox');
  if (!box) return;
  const d = S.musicPeople || {};
  if (d.error) { box.innerHTML = `<p class="empty">${esc(d.error)}</p>`; return; }
  const userOpts = (sel) => `<option value="">Ingen</option>${(d.users || []).map((u) => `<option value="${esc(u.id)}" ${u.id === sel ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}`;
  const tokenLabel = (set) => `Music Assistant-token ${set ? `<span class="secret-set">${STATUS_ICON.up}gemt</span>` : '<span class="secret-set" style="color:var(--warn,#d98b00)">mangler</span>'}`;
  const warn = !d.configured ? '<p class="hint" style="color:var(--warning)">Music Assistant er ikke sat op endnu – tilføj tjenesten Music Assistant med et token først.</p>'
    : !d.direct ? '<p class="hint" style="color:var(--warning)">Der er ikke direkte forbindelse til Music Assistant lige nu, så Musik-siden viser kun Fælles.</p>' : '';
  box.innerHTML = `${warn}<div class="mp-list">
    <div class="mp-person"><div class="mp-head"><span class="mp-av">${'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/></svg>'}</span><b>Fælles</b>
      <span class="mp-meta">Music Assistant-tjenestens eget token · ${esc(d.shared?.text || '')}</span></div></div>
    ${(d.people || []).map((p) => `<div class="mp-person"><div class="mp-head"><span class="mp-av">${esc(p.name.slice(0, 1).toUpperCase())}</span><b>${esc(p.name)}</b>
      <span class="mp-meta">${p.tokenSet ? esc(MP_STATE[p.state] || p.state) : 'Intet token – vises ikke på Musik-siden'}${p.maUser ? ` · Music Assistant-bruger: ${esc(p.maUser)}` : ''}</span>
      <button class="btn sm danger" type="button" data-action="mp-delete" data-id="${esc(p.id)}" data-name="${esc(p.name)}">Slet</button></div>
      <form class="form mp-row" data-form="mp-person" data-id="${esc(p.id)}"><div class="field"><label>Navn</label><input name="name" value="${esc(p.name)}" maxlength="40" required></div>
        <div class="field"><label>Starter som denne person for</label><select name="user">${userOpts(p.user)}</select></div>
        <div><button class="btn" type="submit">Gem</button></div></form>
      <form class="form mp-row" data-form="mp-token" data-id="${esc(p.id)}"><div class="field"><label>${tokenLabel(p.tokenSet)}</label>
        <input name="token" type="password" autocomplete="off" placeholder="${p.tokenSet ? '•••••••• (uændret) – tom + Gem fjerner' : 'eyJ…'}"></div>
        <div><button class="btn primary" type="submit">Gem token</button></div></form></div>`).join('')}
  </div>
  <form class="form mp-row mp-add" data-form="mp-add"><div class="field"><label>Ny person</label><input name="name" maxlength="40" placeholder="Navn" required></div>
    <div class="field"><label>Music Assistant-token</label><input name="token" type="password" autocomplete="off" placeholder="eyJ…"></div>
    <div><button class="btn primary" type="submit">Tilføj</button></div></form>`;
}

// ---------- Indstillinger (1.103.0): six groups with a search and deep links (public/settings-menu.js) ----------
// Wide screens: the groups at the left (the open one unfolded), the section at the right. Phones: a grouped list to tap
// into, with "‹ Indstillinger" back. Every section has an address: #indstillinger/<group>/<section>[/…]; a small
// "Indstil ›" link anywhere is [data-settings="<path>"]. Rights are the ones of 1.102: only Min konto, Udseende and Om
// for a user who is not an administrator. Proposal and mockups: AI-Workspace Kontrolrum/afventer/samlede-indstillinger.
S.set = { path: '', q: '', field: null, prevHash: null };
const SVG2 = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const SET_IC = { search: SVG2('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>'), right: SVG2('<path d="M9 6l6 6-6 6"/>'), down: SVG2('<path d="M6 9l6 6 6-6"/>'), back: SVG2('<path d="M15 6l-6 6 6 6"/>') };
// a small value at the right of a row on the phone list (as iOS Settings: "Auto", "6", a dot)
function setMeta(path) {
  if (path === 'udseende/tema') { let t = null; try { t = localStorage.getItem('kr-theme'); } catch { /* private mode */ } return `<span class="set-v">${t === 'light' ? 'Lyst' : t === 'dark' ? 'Mørkt' : 'Auto'}</span>`; }
  if (path === 'udseende/forside') { const n = favIds().length; return n ? `<span class="set-v">${n}</span>` : ''; }
  if (path === 'hjemmet/ha') return `<span class="set-dot ${S.ha?.status?.connected ? 'ok' : 'bad'}" title="${S.ha?.status?.connected ? 'Forbundet' : 'Ikke forbundet'}"></span>`;
  if (path === 'tjenester/tjenester') { const n = setWarnCount(); return n ? `<span class="set-v warn">${n}</span>` : ''; }
  return '';
}
const setWarnCount = () => S.services.filter((s) => saLogin(s).k === 'err' || saMissingKey(s)).length;

// The list folds to a rail (wide screens; the owner's rule for all his apps, AI-Workspace Faelles-design/
// sammenklappelig-menu.md, helpers in public/nav-collapse.js). It is Kontrolrum's only side menu – the shell is a top bar,
// and an app shown inside Kontrolrum already has the full width under it. The toggle sits at the bottom of the list
// ("Klap menuen sammen" / "Fold menuen ud"), Ctrl+B / ⌘B does the same; the choice is html.kr-nav-collapsed, saved per
// browser (kontrolrum.nav.collapsed) and set before the first paint by public/ny/index.html. Folded: the group icons with
// title + aria-label, the open group marked, its counters as a small number or a dot on the icon, the search as a button
// that unfolds the list, and the open group's sections as a row of tabs under the title (.set-subs), so every section is
// still one click away. Phones keep their list unchanged (css: public/ny/css/overlays.css, "folds to a rail").
const setRail = () => document.documentElement.classList.contains('kr-nav-collapsed') && window.innerWidth >= SETTINGS_MIN;
function setGroupBadge(g) {
  let count = 0, dot = false;
  for (const sec of g.sections) {
    const p = `${g.id}/${sec.id}`;
    if (p === 'tjenester/tjenester') count += setWarnCount();
    if (p === 'hjemmet/ha' && !S.ha?.status?.connected) dot = true;
  }
  return { count, dot: dot && !count };
}
function toggleNavCollapsed() {
  const root = document.documentElement;
  const on = !root.classList.contains('kr-nav-collapsed');
  root.classList.add('nav-anim'); clearTimeout(toggleNavCollapsed.t); toggleNavCollapsed.t = setTimeout(() => root.classList.remove('nav-anim'), 320);
  root.classList.toggle('kr-nav-collapsed', on);
  writeCollapsed(globalThis.localStorage, on);
  if ($('#modalBody .set')) setRefreshNav();
  for (const b of $$('[data-navcollapse]')) {
    const l = toggleLabel(on);
    b.title = l; b.setAttribute('aria-label', l); b.setAttribute('aria-expanded', String(!on));
    const t = b.querySelector('.nav-collapse-l'); if (t) t.textContent = l;
  }
}
// Ctrl+B / ⌘B: only while the list is on screen, and not in a text field (an app in the frame keeps its own keys – they
// never reach this page). Elsewhere the key is left to the browser.
function navCollapseKey(e) {
  if (!isToggleShortcut(e) || isTypingTarget(document.activeElement)) return false;
  if (!collapseScope({ width: window.innerWidth, settingsOpen: !$('#modal').hidden && !!$('#modalBody .set'),
    locked: document.body.classList.contains('locked') || document.documentElement.classList.contains('app-locked') })) return false;
  e.preventDefault();
  toggleNavCollapsed();
  return true;
}
// The search: unfolds a folded list first (the rail has no search field), then the field gets the focus.
function setSearchFocus() {
  if (setRail()) toggleNavCollapsed();
  $('#modalBody [data-set-q]')?.focus();
}
function setGroupsHtml(menu, cur) {
  const rail = setRail();
  return menu.map((g) => {
    const open = g.id === cur.group;
    const b = rail ? setGroupBadge(g) : null;
    const name = b ? esc(railLabel(g.label, b)) : '';
    const badge = b && (b.count || b.dot) ? `<span class="set-gb${b.count ? '' : ' dot'}" aria-hidden="true">${railCount(b.count)}</span>` : '';
    return `<div class="set-grp${open ? ' open' : ''}" style="--gc:${g.color}">
      <button type="button" class="set-gh" data-settings="${g.id}/${g.sections[0].id}" aria-expanded="${open}"${rail ? ` title="${name}" aria-label="${name}"${open ? ' aria-current="true"' : ''}` : ''}><span class="set-gi">${g.icon}${badge}</span>
        <span class="set-gt"><b>${esc(g.label)}</b><small>${g.sections.map((s) => esc(s.label)).join(' · ')}</small></span>${g.admin ? '<span class="set-adm">kun admin</span>' : ''}<span class="set-chev">${open ? SET_IC.down : SET_IC.right}</span></button>
      <div class="set-secs">${g.sections.map((s) => {
        const p = `${g.id}/${s.id}`;
        return `<button type="button" class="set-tab" data-settings="${p}"${p === cur.path ? ' aria-current="page"' : ''}><span class="set-tl">${esc(s.label)}</span>${setMeta(p)}<span class="set-chev">${SET_IC.right}</span></button>`;
      }).join('')}</div></div>`;
  }).join('');
}
function setResultsHtml(q, cur) {
  const hits = settingsSearch(q, { admin: isAdminUser(), services: S.services, users: S.users || [] });
  if (!hits.length) return `<p class="set-none">Intet fundet for “${esc(q)}”.</p>`;
  // one heading per group, in the menu's order (sections before fields inside it)
  const order = settingsMenu(isAdminUser()).map((g) => g.id);
  hits.sort((a, b) => order.indexOf(a.groupId) - order.indexOf(b.groupId));
  const out = []; let last = null; let i = 0;
  for (const h of hits) {
    if (h.groupId !== last) { if (last) out.push('</div>'); out.push(`<div class="set-rg"><h5>${esc(h.group)}</h5>`); last = h.groupId; }
    const here = h.path === `${cur.path}${cur.field ? `/${cur.field}` : ''}` || (h.service && h.service === S.sa.sel && cur.tab === 'services');
    out.push(`<button type="button" class="set-hit" data-settings="${esc(h.path)}" data-hit="${i++}"${here ? ' aria-current="true"' : ''}><b>${esc(h.label)}</b><small>${h.kind === 'section' ? esc(h.group) : esc(`${h.section}${h.kind === 'service' ? ' · tjeneste' : h.kind === 'user' ? ' · bruger' : ''}`)}</small></button>`);
  }
  out.push('</div>');
  return out.join('');
}
// folded, the rail shows the groups (not search hits – its search field is hidden)
const setListHtml = (menu, cur) => (S.set.q.trim() && !setRail() ? setResultsHtml(S.set.q, cur) : setGroupsHtml(menu, cur));
function setNavHtml(menu, cur) {
  const folded = document.documentElement.classList.contains('kr-nav-collapsed');
  return `<nav class="set-nav" id="setNav" aria-label="Indstillinger">
    <label class="set-q">${SET_IC.search}<span class="sr-only">Søg i indstillinger</span><input type="search" data-set-q placeholder="Søg i indstillinger" value="${esc(S.set.q)}" autocomplete="off" spellcheck="false" enterkeyhint="search"><kbd>/</kbd></label>
    <button type="button" class="set-qbtn" data-set-qopen title="Søg i indstillinger" aria-label="Søg i indstillinger">${SET_IC.search}</button>
    <div class="set-list" id="setList">${setListHtml(menu, cur)}</div>
    <p class="set-ver">Kontrolrum ${esc(S.version || '')}</p>
    <button type="button" class="set-collapse" data-navcollapse aria-controls="setNav" aria-expanded="${!folded}" title="${toggleLabel(folded)}" aria-label="${toggleLabel(folded)}">${SET_IC.back}<span class="nav-collapse-l">${toggleLabel(folded)}</span></button></nav>`;
}
// the open group's sections as tabs under the title – shown only while the list is folded (css)
function setSubsHtml(group, cur) {
  return `<div class="set-subs" role="group" aria-label="${esc(group.label)}">${group.sections.map((s) => {
    const p = `${group.id}/${s.id}`;
    return `<button type="button" class="set-sub" data-settings="${p}"${p === cur.path ? ' aria-current="page"' : ''}>${esc(s.label)}</button>`;
  }).join('')}</div>`;
}
function setRefreshNav() {
  const box = $('#setList'); if (!box) return;
  const cur = settingsResolve($('#modalBody .set')?.dataset.set || '', isAdminUser()) || settingsResolve(settingsDefault(isAdminUser()), isAdminUser());
  cur.field = S.set.field;
  box.innerHTML = setListHtml(settingsMenu(isAdminUser()), cur);
}
// a field found by the search (or a deep link with a field): scrolled to and lit up for a moment
function setHighlight(field, tries = 0) {
  if (!field) return;
  const mb = $('#modalBody .m-body'); if (!mb) return;
  const f = CSS.escape(field);
  const el = mb.querySelector(`[data-set-f="${f}"]`) || mb.querySelector(`[name="${f}"]`) || mb.querySelector(`[name$=".${f}"]`);
  if (!el) { if (tries < 4) setTimeout(() => setHighlight(field, tries + 1), 250 * (tries + 1)); return; }
  const det = el.closest('details'); if (det) det.open = true;
  const box = el.closest('.ov-row, .ov-stack, .field, .check, [data-set-f]') || el;
  box.classList.add('set-lit'); setTimeout(() => box.classList.remove('set-lit'), 2600);
  box.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  const inp = /INPUT|SELECT|TEXTAREA/.test(el.tagName) ? el : el.querySelector('input:not([type=hidden]),select,textarea');
  if (inp && lastPointer !== 'touch') inp.focus({ preventScroll: true });
}
// any [data-settings] link: inside the dialog a step, outside it opens the dialog there
function goSettings(path) {
  const r = settingsResolve(path, isAdminUser());
  if (r?.tab === 'services' && r.service && S.openId) closeDrawer(true);
  if ($('#modal').hidden || !$('#modalBody .set')) openModal(path); else renderModal(path);
}

// the address follows the dialog: the section, and in Tjenester also the chosen service and its segment, so a reload or a
// copied link lands on the same place (#indstillinger/tjenester/tjenester/<id>/<segment>)
function setSyncHash() {
  if ($('#modal').hidden || !$('#modalBody .set')) return;
  const svc = S.set.path === 'tjenester/tjenester' && S.sa.sel && S.sa.sel !== 'new' && svcById(S.sa.sel);
  const h = settingsHash(svc ? `${S.set.path}/${svc.id}/${S.sa.seg || 'general'}` : S.set.path);
  if (location.hash !== h) history.replaceState(history.state, '', h);
}

// ---- the sections ----
const camName = (base) => (S.ha.cams || []).find((c) => c.base === base)?.name || base || '–';
function screenHtml() {
  const cams = S.ha.cams || [];
  let pin = '', pin2 = '', hidden = 0;
  try { pin = localStorage.getItem('kr-cam-fallback') || ''; pin2 = localStorage.getItem('kr-cam-fallback2') || ''; hidden = JSON.parse(localStorage.getItem('kr-cal-hidden') || '[]').length; } catch { /* private mode */ }
  const opts = (sel, def) => `<option value="">Som for alle (${esc(camName(def))})</option>${cams.map((c) => `<option value="${esc(c.base)}"${sel === c.base ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}`;
  const app = window.__krPlatform === 'ios' ? 'ios' : window.__krDesktop || /KontrolrumDesktop/i.test(navigator.userAgent) ? 'desktop' : '';
  return `${cams.length ? `<form class="form" data-form="screen" autocomplete="off">
      <label class="check" data-set-f="camAuto"><input type="checkbox" name="camAuto"${camAuto() ? ' checked' : ''}>Autoskift til kameraer med aktivitet</label>
      <span class="hint" style="margin-top:-6px">Slået fra bliver kameraet i toppen af Overblik på det faste kamera.</span>
      <div class="field" data-set-f="camPin"><label>Fast kamera i toppen</label><select name="camPin">${opts(pin, S.settings.overview.camFallback)}</select></div>
      <div class="field" data-set-f="camPin2"><label>Andet kamera (store skærme)</label><select name="camPin2">${opts(pin2, S.settings.overview.camFallback2 || S.settings.fallbacks?.camFallback2 || '')}</select><span class="hint">Kun på skærme over 2200 px.</span></div>
    </form>${isAdminUser() ? '<p class="tile-note">Standard for alle vælges under <button class="linkish" type="button" data-settings="hjemmet/kameraer">Hjemmet › Kameraer ›</button></p>' : ''}` : '<p class="tile-note">Der er ingen kameraer fra Home Assistant endnu.</p>'}
    <div class="set-card" data-set-f="calHidden"><b>Kalendere</b><span>${hidden ? `${hidden} ${hidden === 1 ? 'kalender er' : 'kalendere er'} skjult i denne browser. <button class="linkish" type="button" data-action="cal-showall">Vis alle</button>` : 'Alle kalendere vises. En kalender skjules med et tryk på dens navn i Kalender-vinduet.'}</span></div>
    <div class="set-card"><b>Skrivebordsappen</b><span>${app === 'desktop' ? 'Du bruger skrivebordsappen. ' : ''}"Start med computeren", lydudgang og adressen hjemme og udefra indstilles i appens eget panel (ikonet ved uret) – de gemmes på computeren og ikke i Kontrolrum.</span></div>
    <div class="set-card"><b>iPhone- og iPad-appen</b><span>Appens egne valg findes under "Appen …" i kontomenuen.${app === 'ios' ? ' <button class="linkish" type="button" data-cg="app-menu">Appens egne indstillinger ›</button>' : ''}</span></div>`;
}
function themeHtml() {
  // The classic page has no Auto/Lyst/Mørkt (that lives in /ny/'s nav.js, which handles [data-set-theme]): there the
  // segment would do nothing, so it gets the one button that does work – lyst/mørkt.
  let ny = false;
  if (X.chrome) ny = true;
  if (!ny) {
    return `<form class="form" data-form="theme" onsubmit="return false">
      <div class="field" data-set-f="theme"><label>Tema</label><div><button class="btn" type="button" data-action="toggle-theme">Skift lyst/mørkt tema</button></div></div>
      <span class="hint">Valget gælder denne browser.</span></form>`;
  }
  return `<form class="form" data-form="theme" onsubmit="return false">
      <div class="field" data-set-f="theme"><label>Tema</label><span class="cg-seg" role="group" aria-label="Tema"><button type="button" data-set-theme="auto">Auto</button><button type="button" data-set-theme="light">Lyst</button><button type="button" data-set-theme="dark">Mørkt</button></span></div>
      <span class="hint">Auto følger computerens eller telefonens lyse og mørke tilstand. Valget gælder denne browser.</span></form>`;
}
function favHtml() {
  const ids = favIds();
  const rest = S.services.filter((s) => !ids.includes(s.id) && !s.disabled).sort((a, b) => a.name.localeCompare(b.name, 'da'));
  const row = (id, i) => { const s = svcById(id); return `<div class="set-fav" data-id="${esc(id)}">${iconHtml(s, 'sm')}<b>${esc(s.name)}</b><span class="sp"></span>
      <button type="button" class="icon-btn sm" data-action="fav-move" data-id="${esc(id)}" data-dir="-1" aria-label="Flyt ${esc(s.name)} op"${i ? '' : ' disabled'}>↑</button><button type="button" class="icon-btn sm" data-action="fav-move" data-id="${esc(id)}" data-dir="1" aria-label="Flyt ${esc(s.name)} ned"${i < ids.length - 1 ? '' : ' disabled'}>↓</button>
      <button type="button" class="btn sm" data-action="fav-remove" data-id="${esc(id)}">Fjern</button></div>`; };
  return `<p>Dine favoritter står øverst på forsiden i denne rækkefølge. Stjernen på et tjenestekort er en genvej til det samme.</p>
    <div class="set-favs" data-set-f="fav">${ids.length ? ids.map(row).join('') : '<p class="tile-note">Ingen favoritter endnu.</p>'}</div>
    ${rest.length ? `<form class="form" data-form="fav-add"><div class="field"><label>Tilføj en favorit</label><select name="id">${rest.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select></div><div><button class="btn primary" type="submit">Tilføj</button></div></form>` : ''}`;
}
const setField = (name, label, value, hint = '', attrs = '') => `<div class="field"><label>${label}</label><input name="${name}" value="${esc(value ?? '')}"${attrs}>${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
// A list written one per line (groups, calendars) keeps what the lines cannot show: the other fields of the saved item with
// the same key go back unchanged (1.103.1 – the server accepts an unknown field only when it is sent back as it was).
function keepExtra(list, key, val, shown) {
  const old = (list || []).find((x) => x && x[key] === val); if (!old) return {};
  return Object.fromEntries(Object.entries(old).filter(([k]) => k !== key && !shown.includes(k)));
}
const setSave = () => (isAdminUser() ? '<div><button class="btn primary" type="submit">Gem</button></div>' : '');
// 1.103.0 trin 3: the settings that only lived in settings.json. Lists are one per line, structures are JSON (checked in the
// browser and again, field by field, by the server – server/settingsvalidate.js), and each block can go back to its default.
const setNum = (name, label, value, min, max, hint = '', step = '1') => setField(name, label, value, hint, ` type="number" min="${min}" max="${max}" step="${step}" inputmode="decimal"`);
const setLines = (name, label, arr, hint = '', rows = 4) => `<div class="field"><label>${label}</label><textarea name="${name}" data-t="lines" spellcheck="false" autocomplete="off" rows="${rows}">${esc((arr || []).join('\n'))}</textarea><span class="hint">${hint ? `${hint} ` : ''}Én pr. linje.</span></div>`;
const setJson = (name, label, value, hint = '') => `<div class="field"><label>${label}</label><textarea class="set-json" name="${name}" data-t="json" data-label="${esc(label)}" spellcheck="false" autocomplete="off" autocapitalize="off">${esc(JSON.stringify(value ?? {}, null, 2))}</textarea>${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
// a folded block with its own form: "Gem" and (optional) "Nulstil til standard" for the keys in `reset` ("a", "a.b", comma-separated)
const setAdv = (id, title, sub, inner, reset = '', open = false) => `<details class="set-adv" data-set-f="${id}"${open ? ' open' : ''}><summary><span><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span></summary>
    <form class="form" data-form="settings" autocomplete="off">${inner}<div><button class="btn primary" type="submit">Gem</button>${reset ? `<button class="btn" type="button" data-action="set-reset" data-key="${esc(reset)}" data-label="${esc(title)}">Nulstil til standard</button>` : ''}</div></form></details>`;
function overviewHtml() {
  const o = S.settings.overview;
  return `<form class="form" data-form="settings">
      <div class="field-row">${setField('title', 'Titel', S.settings.title)}${setField('home.name', 'Husets navn', S.settings.home?.name, 'Vist på Overblik og i Styring. Tom = standard.')}</div>
      <div class="field-row">${setField('overview.weather', 'Vejr', o.weather, 'weather.*')}${setField('overview.outdoorTemp', 'Udetemperatur', o.outdoorTemp)}</div>
      <div class="field-row">${setField('overview.alarm', 'Alarm', o.alarm)}${setField('overview.haCore', 'HA core-opdatering', o.haCore)}</div>
      ${setField('overview.weatherPrefix', 'Vejr-siden: sensorernes navn i HA', o.weatherPrefix, 'Fx <code>mitvejr</code> → sensor.mitvejr_*, binary_sensor.mitvejr_* og image.mitvejr_* vises på siden Vejr. Tom = kun vejr-entiteten ovenfor.', ` spellcheck="false" placeholder="${esc(S.settings.fallbacks?.weatherPrefix || 'fx mitvejr')}"`)}
      <div class="field"><label>Kalendere i I dag</label><textarea name="calendars" style="min-height:150px">${esc((S.settings.calendars || []).map((c) => `${c.entity} | ${c.name || ''}${c.allDay ? ' | heldag' : ''}`).join('\n'))}</textarea>
        <span class="hint">Én pr. linje: <code>calendar.x | Navn</code>, tilføj <code>| heldag</code> for kun at vise heldagsbegivenheder (fx skoleskemaer). Farverne følger rækkefølgen.</span></div>
      <div class="field"><label>Dage frem</label><input name="calendarDays" type="number" min="1" max="7" value="${esc(S.settings.calendarDays || 4)}"></div>
      ${setSave()}</form>
    <p class="tile-note">Kameraer, elpris og bilen har fået deres egne afsnit: <button class="linkish" type="button" data-settings="hjemmet/kameraer">Kameraer ›</button> <button class="linkish" type="button" data-settings="hjemmet/energi">Energi og elpris ›</button> <button class="linkish" type="button" data-settings="hjemmet/bil">Bil og opladning ›</button></p>`;
}
function camsHtml() {
  const o = S.settings.overview; const cams = S.ha.cams || [];
  const when = setAdv('camWhen', 'Kameraer der kun er med, mens maskinen kører', 'Fx en 3D-printer eller en laser. Et kamera er med i skiftet i toppen, når én af dets betingelser gælder.',
    setJson('overview.camWhen', 'Betingelser pr. kamera (JSON)', o.camWhen, 'Kameraets navn → en liste af <code>{ "entity": "sensor.x", "states": ["running"] }</code> eller <code>{ "entity": "sensor.x", "above": 0.05 }</code>.'), 'overview.camWhen');
  const extra = '<section id="camExtra" data-set-f="extraCams"><h4 class="set-h">Kameraer fra Home Assistant</h4><p class="tile-note">Henter kameraer…</p></section>';
  if (!cams.length) return `<p class="tile-note">Der er ingen kameraer endnu. UniFi Protect-kameraer findes af sig selv; andre kameraer i Home Assistant vælges herunder.</p>${extra}${when}`;
  const sel = (name, cur) => `<select name="${name}">${cams.map((c) => `<option value="${esc(c.base)}"${cur === c.base ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`;
  return `<form class="form" data-form="settings">
      <div class="field"><label>Fast kamera i toppen (når intet er aktivt)</label>${sel('overview.camFallback', o.camFallback)}<span class="hint">Standard for alle.</span></div>
      <div class="field"><label>Andet kamera i toppen (store skærme)</label>${sel('overview.camFallback2', o.camFallback2 || S.settings.fallbacks?.camFallback2 || '')}
        <span class="hint">På skærme over 2200 px vises to kameraer. Det andet viser andre kameraer med aktivitet, ellers dette.</span></div>
      <div class="field"><label>Køretøjer vises kun fra</label><div class="perm-grid">${cams.map((c) => `<label class="check"><input type="checkbox" name="overview.vehicleCams" value="${esc(c.base)}"${(o.vehicleCams || []).includes(c.base) ? ' checked' : ''}>${esc(c.name)}</label>`).join('')}</div>
        <span class="hint">Registrerer andre kameraer kun et køretøj, kommer de ikke med i skiftet i toppen.</span></div>
      ${setSave()}</form>
    ${extra}
    ${when}
    <p class="tile-note">Den enkelte skærm kan vælge sit eget kamera og slå Autoskift fra under <button class="linkish" type="button" data-settings="konto/skaerm">Min konto › Denne skærm ›</button></p>`;
}
// Hjemmet › Kameraer: every camera.* in HA that is not a UniFi Protect channel can be added to Kontrolrum (overview.extraCams)
async function loadCamExtra() {
  const box = $('#camExtra'); if (!box) return;
  let d; try { d = await api('/api/x/cams/entities'); } catch (err) { box.innerHTML = `<h4 class="set-h">Kameraer fra Home Assistant</h4><p class="tile-note">${esc(err.message)}</p>`; return; }
  if (!$('#camExtra')) return;
  const others = d.cameras.filter((c) => !c.protect);
  const chosen = new Set(d.chosen);
  const gone = d.chosen.filter((id) => !d.cameras.some((c) => c.id === id));
  box.innerHTML = `<h4 class="set-h">Kameraer fra Home Assistant</h4>
    <p class="hint">UniFi Protect-kameraer kommer med af sig selv. Andre kameraer i Home Assistant (fx Reolink, Frigate eller et generisk kamera) vælges her. Billedet hentes gennem Home Assistant; med go2rtc som tjeneste (samme navn som kameraet) bliver det levende video.</p>
    ${!S.ha.status.connected ? '<p class="tile-note">Home Assistant er ikke forbundet – forbind under Hjemmet › Home Assistant først.</p>' : ''}
    <form class="form" data-form="settings" autocomplete="off">
      ${others.length || gone.length ? `<div class="field"><div class="perm-grid">${[...others.map((c) => [c.id, c.name]), ...gone.map((id) => [id, `${id} (findes ikke i HA nu)`])].map(([id, name]) => `<label class="check"><input type="checkbox" name="overview.extraCams" value="${esc(id)}"${chosen.has(id) ? ' checked' : ''}><span>${esc(name)} <small style="color:var(--muted)">${esc(id)}</small></span></label>`).join('')}</div></div>
      <input type="checkbox" name="overview.extraCams" value="" hidden disabled>
      ${setSave()}` : '<p class="tile-note">Home Assistant har ingen andre kameraer.</p>'}
    </form>`;
}
function energyHtml() {
  const o = S.settings.overview; const en = S.settings.energy || {}; const pc = S.settings.priceCard || {};
  const groups = Array.isArray(en.groups) ? en.groups : [];
  return `<form class="form" data-form="settings">
      <div class="field-row">${setField('overview.price', 'Elpris-sensor', o.price, 'Prisen nu og kurven på Overblik')}${setField('overview.power', 'Forbrug nu', o.power, 'Watt – tallet i toppen af Overblik')}</div>
      <div class="field-row">${setField('energy.house', 'Husets forbrug i dag', en.house, 'Uden bilen · Energi-siden')}${setField('energy.houseMonth', 'Forbrug denne måned', en.houseMonth, 'Energi-siden')}</div>
      ${setSave()}</form>
    <div class="set-advs">
    ${setAdv('energy', 'Energi-siden · grupper', groups.length ? groups.map((g) => `${esc(g.title || '')} (${g.auto ? 'automatisk' : (g.items || []).length})`).join(' · ') : 'Ingen grupper.',
      setJson('energy.groups', 'Grupperne (JSON)', groups, 'En gruppe: <code>{ "title": "Husstanden", "items": [{ "name": "Strøm", "icon": "bolt", "today": "sensor.x", "month": "sensor.y" }] }</code>. <code>"kind": "per"</code> = pris pr. kørsel (<code>per</code>), <code>"auto"</code> = et mønster, der finder sensorerne selv.'), 'energy.groups')}
    ${setAdv('priceCard', 'Elpriskortet på Overblik', pc.url ? `${esc(pc.url.split('/').pop())} · ${(pc.entities || []).length} sensorer` : 'Slået fra – den gamle elpris-flise vises',
      `${setField('priceCard.url', 'Kortets fil i Home Assistant', pc.url, 'Fx /local/mappe/kort.js. Tom = den gamle elpris-flise.', ' spellcheck="false"')}
      ${setLines('priceCard.entities', 'Sensorer kortet læser', pc.entities, 'Entiteterne sendes med til kortet.', 6)}
      ${setJson('priceCard.config', 'Kortets opsætning (JSON)', pc.config, 'Sendes som kortets config, fx <code>{ "type": "custom:…", "days": false }</code>.')}`, 'priceCard')}
    </div>`;
}
function carHtml() {
  const o = S.settings.overview;
  return `<form class="form" data-form="settings">
      ${setField('overview.carName', 'Bilens navn', o.carName)}
      <div class="field-row">${setField('car.prefix', 'Bilens navn i HA', (S.settings.car || {}).prefix, 'Fx minbil → sensor.minbil_battery. Tom = ingen Bil-side.', ' spellcheck="false"')}${setField('car.chargerPrefix', 'Laderens navn i HA', (S.settings.car || {}).chargerPrefix, 'Fx lader → sensor.lader_charger_mode', ' spellcheck="false"')}</div>
      <div class="field-row">${setField('overview.carBattery', 'Bil batteri', o.carBattery)}${setField('overview.carRange', 'Bil rækkevidde', o.carRange)}</div>
      <h4 class="set-h">Bil og opladning på forsiden</h4>
      <div class="field-row" style="flex-wrap:wrap">${Object.entries(CAR_FIELDS).map(([k, label]) => `<div class="field" style="min-width:240px"><label>${label}</label><input name="car.${k}" value="${esc((S.settings.car || {})[k] || '')}"></div>`).join('')}</div>
      <span class="hint">Tomme felter skjules. Kortet vises for brugere med adgang til "Energi".</span>
      ${setSave()}</form>`;
}
function roomsHtml() {
  const hide = Array.isArray(S.settings.home?.hideAreas) ? S.settings.home.hideAreas : ['Lys grupper'];
  const h = S.settings.heat || {};
  return `<p>Styring følger rummene i Home Assistant. Her samles det, der hører til rum og styring. Scener laves i Home Assistant og vises af sig selv.</p>
    <form class="form" data-form="settings">
      ${setLines('home.hideAreas', 'Skjulte rum', hide, 'Områder i Home Assistant, som ikke er rigtige rum (fx "Lys grupper"). De vises ikke i Styring og på Overblik.')}
      ${setField('leave.exclude', 'Gå hjemmefra – slukkes ikke', S.settings.leave?.exclude, 'Et mønster (regulært udtryk) for de enheder, "Gå hjemmefra" lader være tændt.', ' spellcheck="false"')}
      ${setSave()}</form>
    ${setAdv('heat', 'Varme', `${(h.rooms || []).length} rum · ${(h.pumps || []).length} varmepumper · ${(h.floors || []).length} gulvvarme${h.vent ? ' · ventilation' : ''}`,
      `${setField('heat.mode', 'Husets varmetilstand', h.mode, 'input_select.*', ' spellcheck="false"')}
      ${setField('heat.sourceAuto', 'Automatisk valg af varmekilde', h.sourceAuto, 'input_boolean.*', ' spellcheck="false"')}
      ${setLines('heat.rooms', 'Rum (termostater)', h.rooms, 'climate.* i den rækkefølge, Varme-siden viser dem.', 6)}
      ${setJson('heat.floors', 'Gulvvarme (JSON)', h.floors || [], '<code>[{ "name": "Bad", "entity": "input_number.x", "temp": "sensor.y" }]</code>')}
      ${setJson('heat.pumps', 'Varmepumper (JSON)', h.pumps || [], '<code>[{ "entity": "climate.x", "use": "input_boolean.y" }]</code>')}
      ${setJson('heat.roomUse', 'Radiatorernes forbrug pr. rum (JSON)', h.roomUse || {}, 'Termostat → <code>{ "power": "sensor.x", "costMonth": "sensor.y", "valve": "sensor.z" }</code>')}
      ${setJson('heat.usage', 'Forbrug i dag (JSON)', h.usage || {})}
      ${setJson('heat.vent', 'Ventilation (JSON)', h.vent || {})}`, 'heat')}`;
}
function musicHtml() {
  const cur = S.settings.music?.defaultPlayer || '';
  return `<form class="form" data-form="settings">
      <div class="field" data-set-f="music.defaultPlayer"><label>Standardhøjttaler</label><select name="music.defaultPlayer" id="setPlayer"><option value="">Som Home Assistant-kortet</option>${cur ? `<option value="${esc(cur)}" selected>${esc(cur.replace(/^media_player\./, ''))}</option>` : ''}</select>
        <span class="hint">Den højttaler, Musik-siden starter på. Hver person kan stadig vælge en anden.</span></div>
      ${setSave()}</form>
    <h4 class="set-h">Personer</h4>
    <p>Hver person i familien kan have sin egen bruger i Music Assistant. På Musik-siden vælger man person øverst, og så vises og afspilles netop den persons bibliotek, playlister, favoritter og historik. Højttalerne er fælles.</p>
    <p class="hint" style="margin-bottom:14px">Opret brugeren i Music Assistant (Indstillinger → Brugere), log ind som den og lav et langtids-token under profilen. Tokenet gemmes kun på serveren og vises aldrig igen.</p>
    <section id="mpBox" data-set-f="mp"><p class="empty">Henter personerne…</p></section>`;
}
// the speakers to choose among: Music Assistant's players (ids only)
async function loadSetPlayers() {
  const sel = $('#setPlayer'); if (!sel) return;
  let players = [];
  try { players = (await api('/api/music/hass')).players || []; } catch { return; }
  const cur = S.settings.music?.defaultPlayer || '';
  const ids = [...new Set([...(cur ? [cur] : []), ...players])];
  if (!$('#setPlayer')) return;
  sel.innerHTML = `<option value="">Som Home Assistant-kortet</option>${ids.map((id) => `<option value="${esc(id)}"${id === cur ? ' selected' : ''}>${esc(id.replace(/^media_player\./, '').replace(/_/g, ' '))}</option>`).join('')}`;
}
function tmTogglesHtml() {
  const list = S.services.filter((s) => s.url && !s.disabled).sort((a, b) => a.name.localeCompare(b.name, 'da'));
  return `<div class="set-tms">${list.map((s) => { const on = !!(s.navLinkSet ?? s.navLink); return `<button type="button" class="sa-tg" role="switch" aria-checked="${on}" data-action="tm-toggle" data-id="${esc(s.id)}"><i aria-hidden="true"></i>${iconHtml(s, 'sm')}${esc(s.navLabel || s.name)}</button>`; }).join('')}</div>`;
}
function topmenuHtml() {
  return `<div class="sa sa-tmonly" id="saBox"><div class="sa-strip" id="saStrip">${saStrip()}</div></div>
    ${tmTogglesHtml()}
    <p class="tile-note">Topmenuen og et eget faneblad åbner siden logget ind – kun for brugere, der må bruge automatisk login.</p>`;
}
// Indstillinger › System › Installation: what is particular to this home, stored only in the data folder (site.json for
// the first values, settings.json for later changes). On a fresh install – or one whose site.json is missing – the same
// screen is the first-run setup (POST /api/setup, written once).
function installHtml() {
  const st = S.settings; const ha = st.ha || {}; const n = st.network || {}; const ls = S.localSetup;
  const setup = !!ls && ls.kind !== 'broken';
  const basics = `<div class="field-row">${setField('home.name', 'Husets navn', st.home?.name, 'Vises under "Kontrolrum" og øverst på Overblik.')}${setField('serverName', 'Serverens navn', st.serverName, 'Fx Tower – bruges i "Unraid (navn)" og på server-flisen.')}</div>
      <div class="field-row">${setField('ha.url', 'HA-adresse (som serveren bruger)', ha.url, 'Fx http://192.168.1.5:8123', ' type="url" spellcheck="false"')}${setField('ha.openUrl', 'Åbn Home Assistant (link)', ha.openUrl, 'Fx https://ha.example.com. Tom = samme som HA-adressen.', ' type="url" spellcheck="false"')}</div>
      ${setLines('passkeyHosts', 'Offentlig adresse (HTTPS-navn)', st.passkeyHosts, 'Fx kontrolrum.example.com. Det første navn er Kontrolrums adresse udefra; Face ID virker kun her.', 2)}
      ${setField('appDomain', 'Domæne til apps på eget navn', st.appDomain, 'Apps åbnes som kr-&lt;id&gt;.domæne. Tom = slået fra.', ' spellcheck="false"')}
      ${setLines('embed.frameOrigins', 'Kontrolrums egne adresser på hjemmenettet', st.embed?.frameOrigins, 'Fx http://kontrolrum.local og http://192.168.1.20 – de sider, der må vise en app inde i Kontrolrum.', 3)}`;
  if (setup) {
    return `<div class="set-notice ${ls.kind === 'first-run' ? 'warn' : 'crit'}" role="status"><b>${ls.kind === 'first-run' ? 'Første opsætning' : 'Lokal opsætning mangler'}</b><p>${esc(ls.text)}</p></div>
      <form class="form" data-form="local-setup">${basics}
      <span class="hint">Gemmes én gang i datamappen (site.json). Bagefter kan alt rettes her og under de andre punkter i Indstillinger.</span>
      <div><button class="btn primary" type="submit">Gem opsætningen</button></div></form>`;
  }
  const fb = st.fallbacks && Object.keys(st.fallbacks).length ? st.fallbacks : null;
  return `${ls?.kind === 'broken' ? `<div class="set-notice crit" role="status"><b>Den lokale opsætning kan ikke læses</b><p>${esc(ls.text)}</p></div>` : ''}
    <p class="tile-note">Alt her gemmes kun lokalt i Kontrolrums datamappe og bliver aldrig overskrevet af en opdatering.</p>
    <form class="form" data-form="settings">${basics}${setSave()}</form>
    <div class="set-advs">
    ${setAdv('haNames', 'Navne i Home Assistant', `${esc(ha.unraid || '–')} · ${esc(ha.adguard || '–')}`,
      `<div class="field-row">${setField('ha.unraid', 'Unraid-serverens navn i HA', ha.unraid, 'Fx tower → sensor.tower_cpu_usage', ' spellcheck="false"')}${setField('ha.adguard', 'AdGuard i HA', ha.adguard, 'Fx adguard_home → sensor.adguard_home_dns_queries', ' spellcheck="false"')}</div>
      ${setField('ha.containerPattern', 'Containernes kontakt (mønster)', ha.containerPattern, '{slug} = containerens navn, fx ^switch\\.tower_container_{slug}$', ' spellcheck="false"')}
      ${setLines('ha.panels.unraid', 'Server-flisen: entiteter (mønstre)', ha.panels?.unraid, 'Hvad brugere med adgang til serveren ser.', 3)}
      ${setLines('ha.panels.unifi', 'Netværk-flisen: entiteter (mønstre)', ha.panels?.unifi, '', 3)}
      ${setLines('ha.patterns', 'Entiteter der sendes live (mønstre)', ha.patterns, '', 6)}
      ${setLines('ha.actionPatterns', 'Entiteter der må styres herfra (mønstre)', ha.actionPatterns, '', 4)}
      ${setField('home.skipPower', 'Strømkontakter der ikke hører til et rum (mønster)', st.home?.skipPower, 'Fx tower|kiosk', ' spellcheck="false"')}`)}
    ${setAdv('network', 'Netværk (UniFi)', n.clients ? esc(n.name || n.clients) : 'Ikke sat op',
      `<div class="field-row">${setField('network.name', 'Hovednettets navn', n.name, 'Fx Hjemme')}${setField('network.clients', 'Klienter på hovednettet', n.clients, 'sensor.*', ' spellcheck="false"')}</div>
      <div class="field-row">${setLines('network.iot', 'IoT-klienter', n.iot, 'sensor.*', 2)}${setField('network.guest', 'Gæste-klienter', n.guest, 'sensor.*', ' spellcheck="false"')}</div>
      ${setLines('network.other', 'Andre klient-tællere', n.other, 'Tælles med i det samlede antal.', 2)}
      <div class="field-row">${setField('network.cpu', 'Gateway CPU', n.cpu, 'sensor.*', ' spellcheck="false"')}${setField('network.memory', 'Gateway RAM', n.memory, 'sensor.*', ' spellcheck="false"')}</div>
      ${setField('network.devices', 'Netværksenheder (mønster)', n.devices, 'Fx (_ap|_switch)_state$', ' spellcheck="false"')}`, 'network')}
    ${fb ? setAdv('fallbacks', 'Reserveværdier fra installationen', `${Object.keys(fb).length} værdier`,
      `<p class="hint">Bruges kun, mens det tilsvarende felt er tomt. De står i site.json i datamappen og rettes dér.</p><pre class="set-json">${esc(JSON.stringify(fb, null, 2))}</pre>`) : ''}
    </div>`;
}
function advancedHtml() {
  const st = S.settings; const h = st.health || {}; const b = st.backups || {}; const cf = st.cloudflare || {}; const er = cf.errorRate || {}; const w = st.widget || {};
  return `<p class="tile-note">Hver blok gemmes for sig og kan sættes tilbage til standard.</p>
    <div class="set-advs">
    ${setAdv('intervals', 'Målinger', `Status hvert ${esc(st.probeIntervalSec)} s · API-data hvert ${esc(st.adapterIntervalSec)} s`,
      `<div class="field-row">${setNum('probeIntervalSec', 'Statusmåling hvert (sekunder)', st.probeIntervalSec, 15, 3600)}${setNum('adapterIntervalSec', 'API-data hvert (sekunder)', st.adapterIntervalSec, 15, 3600)}</div>`, 'probeIntervalSec,adapterIntervalSec', true)}
    ${setAdv('health', 'Sundhed', 'Adresserne på Sundhed-siden, scrub og hvilke backups der tæller med',
      `<div class="field-row">${setField('health.unraidUrl', 'Unraid', h.unraidUrl, '', ' type="url" spellcheck="false"')}${setField('health.hch5Url', 'Ventilationens Pi', h.hch5Url, '', ' type="url" spellcheck="false"')}</div>
      <div class="field-row">${setField('health.kioskUrl', 'Kiosk Warden', h.kioskUrl, '', ' type="url" spellcheck="false"')}${setNum('health.scrubDays', 'Advar når scrub er ældre end (dage)', h.scrubDays ?? 40, 1, 365)}</div>
      ${setLines('health.backups', 'Backups der tæller med', h.backups, 'Id\'erne fra Backup-reglerne nedenfor.', 5)}
      <div class="field-row">${setField('health.backupTitle', 'Backup-gruppens navn', h.backupTitle, 'Fx Kopia → ekstern disk', '')}${setField('health.diskPattern', 'Diskenes sundhed (mønster)', h.diskPattern, 'Fx ^binary_sensor\\.tower_disk_.+_health$', ' spellcheck="false"')}</div>
      ${setJson('health.watch', 'Vagternes entiteter (JSON)', h.watch || {}, 'Rolle → entitet, fx <code>{ "arr": "sensor.tower_array_state" }</code>. En rolle uden entitet vises ikke.')}`, 'health')}
    ${setAdv('backups', 'Backup', `${(b.items || []).length} regler · ${esc(b.dir || '/backup')}`,
      `<div class="field-row">${setField('backups.dir', 'Backup-mappe (i containeren)', b.dir, 'Fx /backup', ' spellcheck="false"')}${setField('backups.usage', 'Pladsforbrug (sensor)', b.usage, 'sensor.*', ' spellcheck="false"')}</div>
      ${setField('backups.note', 'Tekst under Backup-siden', b.note, 'Fx hvornår og hvortil der tages backup.')}
      ${setJson('backups.items', 'Reglerne (JSON)', b.items || [], 'En regel: <code>{ "id": "x", "name": "Navn", "status": ".fil.json" | "entity": "sensor.x" | "glob": "mønster", "warnH": 30, "critH": 72 }</code>. Timer før gul og rød.')}`, 'backups')}
    ${setAdv('cloudflare', 'Cloudflare', `Hvert ${esc(cf.pollMin ?? 5)}. min · gul ved ${esc(er.warnPct ?? 5)} % fejl, rød ved ${esc(er.critPct ?? 25)} %`,
      `<div class="field-row">${setNum('cloudflare.pollMin', 'Tjek hvert (minutter)', cf.pollMin, 1, 60)}${setNum('cloudflare.minConnections', 'Mindst antal forbindelser pr. tunnel', cf.minConnections, 0, 16)}</div>
      <div class="field-row">${setNum('cloudflare.holdMin', 'En fejl skal vare (minutter)', cf.holdMin, 0, 120)}${setNum('cloudflare.holdPolls', '…og ses i (tjek)', cf.holdPolls, 1, 20)}</div>
      <div class="field-row">${setNum('cloudflare.errorRate.warnPct', 'Gul ved 5xx-andel (%)', er.warnPct, 0, 100, '', 'any')}${setNum('cloudflare.errorRate.critPct', 'Rød ved 5xx-andel (%)', er.critPct, 0, 100, '', 'any')}${setNum('cloudflare.errorRate.minErrors', 'Mindst antal fejl', er.minErrors, 0, 1000000)}</div>
      ${setLines('cloudflare.ignore', 'Tunneler der ses bort fra', cf.ignore, 'Navn eller id.', 3)}
      ${setLines('cloudflare.ignoreHosts', 'Værtsnavne der ses bort fra i 5xx-andelen', cf.ignoreHosts, '', 3)}`, 'cloudflare')}
    ${setAdv('widget', 'Widget-adresser', 'Den adresse iPhone- og iPad-widgets bruger hjemme og ude',
      `<div class="field-row">${setField('widget.homeUrl', 'Hjemme', w.homeUrl, 'Tom = den adresse, Indstillinger er åbnet på.', ' type="url" spellcheck="false" placeholder="http://kontrolrum.lokal"')}${setField('widget.outsideUrl', 'Ude', w.outsideUrl, 'Tom = https:// + det første navn til Face ID.', ' type="url" spellcheck="false"')}</div>`, 'widget')}
    ${setAdv('passkeys', 'Face ID og app-adresser', 'Hvor Face ID virker, og domænet til apps på eget navn',
      `${setLines('passkeyHosts', 'Navne hvor Face ID virker', st.passkeyHosts, 'HTTPS-navne gennem tunnelen. Det første er Kontrolrums adresse udefra. Ændres de, skal Face ID sættes op igen dér.', 3)}
      ${setField('appDomain', 'Domæne til apps på eget navn', st.appDomain, 'Apps åbnes som kr-&lt;id&gt;.domæne. Tom = slået fra.', ' spellcheck="false"')}`, 'passkeyHosts,appDomain')}
    </div>`;
}
function setBody(r) {
  const hs = S.ha.status;
  switch (r.tab) {
    case 'ha':
      return `<p>Kontrolrum henter live-data fra Home Assistant over en websocket: Unraid, UniFi, AdGuard, Uptime Kuma, personer, energi med mere.</p>
      <div class="kv" style="margin-bottom:16px"><span class="k">Status</span><span class="v">${statusBadge({ state: hs.connected ? 'up' : 'down', label: hs.connected ? `Forbundet · ${hs.version || ''}` : (hs.error || 'Ikke forbundet') })}</span>
      <span class="k">Login</span><span class="v">${hs.mode === 'oauth' ? 'Home Assistant-bruger (fornyes automatisk)' : hs.mode === 'token' ? 'Long-lived token' : '–'}</span></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:18px">
        <a class="btn primary" href="/api/ha/login">Log ind med Home Assistant</a>
        ${hs.configured ? '<button class="btn danger" data-action="ha-disconnect">Afbryd</button>' : ''}</div>
      <form class="form" data-form="ha-token"><div class="field"><label>…eller indsæt et long-lived token</label><input name="token" type="password" autocomplete="off" placeholder="eyJ…"></div>
        <div><button class="btn" type="submit">Gem token</button></div></form>
      <form class="form" data-form="ha-urls" style="margin-top:18px">
        <div class="field"><label>HA-adresse (som serveren bruger)</label><input name="url" value="${esc(S.settings.ha.url)}"></div>
        <div class="field"><label>Login-adresse (som browseren sendes til)</label><input name="browserUrl" placeholder="Tom = samme som ovenfor" value="${esc(S.settings.ha.browserUrl || '')}"></div>
        <div><button class="btn" type="submit">Gem adresser</button></div></form>
      <section id="fhSet" class="set-fhs" data-set-f="familyHa"><h4 class="set-h">Familiens Home Assistant</h4><p class="empty">Henter husene…</p></section>
      ${setAdv('familyHaItems', 'Familiens huse', `${(S.settings.familyHa?.items || []).map((x) => esc(x.name)).join(' · ') || 'Ingen'}`,
        setJson('familyHa.items', 'Husene (JSON)', S.settings.familyHa?.items || [], 'Et hus: <code>{ "id": "x", "name": "Navn", "place": "Sted", "url": "https://…", "updates": true }</code>. Vores eget har <code>"own": true</code>. Tokens står aldrig her – de gemmes ovenfor.'), 'familyHa')}`;
    case 'warnings': setTimeout(renderWarningsTab, 0); return '<p>Henter advarsler…</p>';
    case 'ask':
      return `<form class="form" data-form="ask"><div class="field"><label>Model til "Spørg huset" (Ollama)</label><input name="model" value="${esc(S.settings.ask?.model || 'qwen2.5:7b')}" placeholder="qwen2.5:7b"><span class="hint">Fx qwen2.5:7b (hurtig) eller qwen3:8b.</span></div><div><button class="btn primary" type="submit">Gem model</button></div></form>`;
    case 'users': loadUsers(r.user); return '<p>Henter brugere…</p>';
    case 'devices': loadDevices(false); return '<p>Henter enheder…</p>';
    case 'mydevices': loadDevices(true); return '<p>Henter enheder…</p>';
    case 'apikeys': loadApiKeys(); return '<p>Henter API-nøgler…</p>';
    case 'account': {
      const me = S.me;
      setTimeout(renderPasskeys, 0);
      return `<div class="user-row" style="border:0;padding-top:0"><span class="av ${me.role === 'admin' ? 'admin' : ''}">${esc(initials(me.name))}</span>
        <div class="grow"><div class="t">${esc(me.name)}</div><div class="s">@${esc(me.username)} · ${me.role === 'admin' ? 'Administrator' : 'Bruger'}</div></div>
        <button class="btn" data-action="logout">Log ud</button></div>
      <form class="form" data-form="password" style="margin-top:8px">
        <div class="field"><label>Nuværende adgangskode</label><input name="current" type="password" autocomplete="current-password" required></div>
        <div class="field-row">
          <div class="field"><label>Ny adgangskode</label><input name="next" type="password" autocomplete="new-password" minlength="6" required></div>
          <div class="field"><label>Gentag</label><input name="again" type="password" autocomplete="new-password" minlength="6" required></div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" type="submit">Skift adgangskode</button>
        <button class="btn" type="button" data-action="logout-all" data-set-f="logout-all">Log ud på alle enheder</button></div>
      </form>
      <div class="pk-sec" data-set-f="pk"><h4>Face ID / adgangsnøgler</h4><p class="s">Log ind med Face ID i stedet for adgangskode. Nøglen bliver på telefonen (iCloud-nøglering); Kontrolrum gemmer kun den offentlige del.</p><div id="pkList"></div></div>`;
    }
    case 'screen': return screenHtml();
    case 'theme': return themeHtml();
    case 'home': return favHtml();
    case 'overview': return overviewHtml();
    case 'cams': return camsHtml();
    case 'energy': return energyHtml();
    case 'car': return carHtml();
    case 'rooms': return roomsHtml();
    case 'services': return saHtml();
    case 'topmenu': return topmenuHtml();
    case 'advanced': return advancedHtml();
    case 'install': return installHtml();
    case 'groups':
      return `<p>Én gruppe pr. linje: <code>id | navn | farve | ikon</code>. Ikon: home, server, wifi, play, cloud, pin, cube, shield, bolt, grid. Rækkefølgen her er rækkefølgen på siden.</p>
      <form class="form" data-form="groups"><div class="field"><textarea name="groups" style="min-height:180px">${esc(S.settings.groups.map((g) => `${g.id} | ${g.name} | ${g.accent}${g.icon ? ` | ${g.icon}` : ''}`).join('\n'))}</textarea></div>
      <div><button class="btn primary" type="submit">Gem grupper</button></div></form>`;
    case 'music': return musicHtml();
    case 'updates':
      return `${updBoxHtml()}
      ${isAdminUser() ? setAdv('updManual', 'Opdateringer fra Home Assistant', `${(S.settings.updates?.manual || []).length} undtaget · Unraid tjekker kl. ${esc(S.settings.updates?.unraidCheck || '00:10')}`,
        `${setLines('updates.manual', 'Installeres aldrig herfra (mønstre)', S.settings.updates?.manual, 'Én pr. linje, et regulært udtryk for update.*-entiteter, der har deres egen opdatering (fx et image, du bygger selv). De vises, men knappen Installér er væk.', 3)}
        ${setField('updates.unraidCheck', 'Unraid søger efter nye images kl.', S.settings.updates?.unraidCheck, 'Samme tid som Unraids egen plan for container-opdateringer – bruges til "næste tjek".', ' type="time"')}`, 'updates') : ''}
      <form class="form" data-form="github" style="margin-top:16px"><div class="field"><label>GitHub-token ${S.githubToken ? `<span class="secret-set">${STATUS_ICON.up}gemt</span>` : '<span class="secret-set miss">ikke sat · valgfri</span>'}</label>
        <input name="token" type="password" autocomplete="off" placeholder="${S.githubToken ? '•••••••• (uændret) – tom + Gem fjerner' : 'github_pat_…'}">
        <span class="hint">Valgfri. Offentlige udgaver af Kontrolrum og skrivebordsappen hentes uden token. En token skal kun bruges, hvis de hentes fra et privat repo, eller til private repos under "Mine projekter" – en fine-grained token med kun læseadgang (Contents: Read-only) er nok. Et privat repo, den ikke dækker, kan få sin egen token under Tjenester › API-nøgler. Tokenen vises aldrig igen efter Gem.</span></div>
        <div><button class="btn primary" type="submit">Gem token</button></div></form>`;
    default:
      return `${isAdminUser() ? '' : '<section id="krDesktopUpdate" hidden></section>'}<div class="kv"><span class="k">Serverversion</span><span class="v">${esc(S.version)}</span>
      <span class="k">Tjenester</span><span class="v">${S.services.length}</span>
      <span class="k">Adaptere</span><span class="v">${S.adapters.map((a) => esc(a.label)).join(', ')}</span>
      <span class="k">Data</span><span class="v">/data i containeren (services.json, settings.json, secrets.json)</span></div>
      <p>Genveje: <kbd>/</kbd> søg (i Indstillinger: søg i indstillinger) · <kbd>Esc</kbd> luk · <kbd>Enter</kbd> i søgning åbner første resultat.</p>
      <p>Nye tjenestetyper laves som en adapter i <code>server/adapters/</code>. Se README i projektet.</p>`;
  }
}

// Hjemmet › Home Assistant: the family's other houses – only whether a token is stored ("gemt"), never the token
async function loadFamilySettings() {
  const box = $('#fhSet'); if (!box) return;
  let items;
  try { items = (await api('/api/x/familyha/settings')).items; } catch (err) { box.innerHTML = `<h4 class="set-h">Familiens Home Assistant</h4><p class="tile-note">${esc(err.message)}</p>`; return; }
  if (!$('#fhSet')) return;
  const others = items.filter((h) => !h.own);
  const date = (t) => new Date(t).toLocaleDateString('da-DK', { day: 'numeric', month: 'short', year: 'numeric' });
  box.innerHTML = `<h4 class="set-h">Familiens Home Assistant</h4>
    <p class="hint">Et langtids-token fra hvert hus (i husets HA: Profil → Sikkerhed). Det gemmes kun på serveren og vises aldrig igen. Status ses på siden Familiens HA.</p>
    ${others.some((h) => h.tokenCleared) ? `<div class="sa-banner warn fh-moved">Tokenet til ${esc(others.filter((h) => h.tokenCleared).map((h) => h.name).join(' og '))} er slettet, fordi adressen er ændret. Et token sendes aldrig til en ny adresse – indsæt et nyt fra husets Home Assistant.</div>` : ''}
    <div class="set-rows">${others.length ? others.map((h) => `<form class="set-r set-fh" data-form="fh-token" data-id="${esc(h.id)}" data-set-f="fh-${esc(h.id)}" autocomplete="off">
      <span class="set-r-t"><b>${esc(h.name)}</b><small>${esc(h.place)}</small></span>
      ${h.hasToken ? `<span class="secret-set">${STATUS_ICON.up}gemt${h.tokenAt ? ` ${esc(date(h.tokenAt))}` : ''}</span>` : h.tokenCleared ? `<span class="secret-set miss fh-cleared" title="Tokenet blev slettet ${esc(date(h.tokenCleared))}, fordi husets adresse blev ændret til en anden server. Det sendes aldrig til en ny adresse.">${STATUS_ICON.warn}slettet – ny adresse</span>` : '<span class="secret-set miss">mangler</span>'}
      <input class="cg-input" name="token" type="password" autocomplete="off" placeholder="${h.hasToken ? 'Nyt token' : h.tokenCleared ? 'Indsæt et nyt token fra den nye adresse' : 'Indsæt token'}" aria-label="Token til ${esc(h.name)}">
      <span class="set-r-b"><button class="btn primary sm" type="submit">Gem</button>${h.hasToken || h.tokenCleared ? `<button class="btn sm" type="button" data-action="fh-token-clear" data-id="${esc(h.id)}" data-name="${esc(h.name)}"${h.hasToken ? '' : ' data-note="1"'}>Fjern</button>` : ''}</span>
    </form>`).join('') : '<p class="tile-note">Der er ingen andre huse endnu – de tilføjes under Familiens huse nedenfor.</p>'}</div>`;
  if (S.set.field?.startsWith('fh-')) setHighlight(S.set.field);
  return items;
}
// System › Advarsler: what has been silenced on purpose, with "Fortryd"
const IGN_TYPE = { log: 'Fejl i loggen', dev: 'Enhed offline', rep: 'Reparation' };
async function loadWarnLists() {
  const box = $('#setWarn'); if (!box) return;
  const [fh, ct] = await Promise.all([api('/api/x/familyha/settings').catch(() => ({ items: [] })), api('/api/x/containers/forgotten').catch(() => ({ forgotten: [] }))]);
  if (!$('#setWarn')) return;
  const ign = fh.items.flatMap((h) => h.ignored.map((x) => ({ ...x, id: h.id, house: h.name })));
  const CT = { missing: 'manglede på Unraid', stopped: 'var stoppet' };
  box.innerHTML = `<h4 class="set-h" data-set-f="ignored">Ignorerede advarsler · Familiens HA</h4>
    <div class="set-rows">${ign.length ? ign.map((x) => `<div class="set-r"><span class="set-r-t"><b>${esc(x.label || x.key)}</b><small>${esc(x.house)} · ${esc(IGN_TYPE[x.type] || x.type)}${x.at ? ` · ignoreret ${esc(agoLong(x.at))}` : ''}</small></span>
      <span class="set-r-b"><button class="btn sm" type="button" data-action="fh-unignore" data-id="${esc(x.id)}" data-t="${esc(x.type)}" data-k="${esc(x.key)}" data-l="${esc(x.label || '')}">Fortryd</button></span></div>`).join('') : '<p class="tile-note">Ingen. "Ignorér" ved en advarsel på siden Familiens HA lægger den her.</p>'}</div>
    <h4 class="set-h" data-set-f="forgotten">Glemte containere</h4>
    <div class="set-rows">${ct.forgotten.length ? ct.forgotten.map((c) => `<div class="set-r"><span class="set-r-t"><b>${esc(c.name)}</b><small>${c.state ? `${esc(CT[c.state])} · ` : ''}glemt ${esc(agoLong(c.at))}</small></span>
      <span class="set-r-b"><button class="btn sm" type="button" data-action="ct-unforget" data-name="${esc(c.name)}">Fortryd</button></span></div>`).join('') : '<p class="tile-note">Ingen. "Glem" ved en stoppet eller slettet container på siden Containere lægger den her.</p>'}</div>`;
  if (['ignored', 'forgotten'].includes(S.set.field)) setHighlight(S.set.field);
}

function setInit() {
  document.addEventListener('input', (e) => {
    if (!e.target.matches?.('#modalBody [data-set-q]')) return;
    S.set.q = e.target.value; setRefreshNav();
  });
  document.addEventListener('keydown', (e) => {
    if (!e.target.matches?.('#modalBody [data-set-q]')) return;
    if (e.key === 'Enter') { e.preventDefault(); $('#setList .set-hit')?.click(); }
    else if (e.key === 'Escape' && e.target.value) { e.preventDefault(); e.stopPropagation(); e.target.value = ''; S.set.q = ''; setRefreshNav(); }
    else if (e.key === 'ArrowDown') { const f = $('#setList .set-hit, #setList .set-tab'); if (f) { e.preventDefault(); f.focus(); } }
  }, true);
  // Min konto › Denne skærm: saved in this browser at once
  document.addEventListener('change', (e) => {
    const f = e.target.closest?.('#modalBody [data-form=screen]'); if (!f) return;
    const n = e.target.name; const v = e.target.value;
    try {
      if (n === 'camAuto') localStorage.setItem('kr-cam-auto', e.target.checked ? 'on' : 'off');
      if (n === 'camPin') { if (v) { localStorage.setItem('kr-cam-fallback', v); localStorage.setItem('kr-cam-pin', v); } else { localStorage.setItem('kr-cam-fallback', ''); localStorage.setItem('kr-cam-pin', ''); } }
      if (n === 'camPin2') localStorage.setItem('kr-cam-fallback2', v);
    } catch { /* private mode */ }
    heroCam.tick = 0; renderHeroCam(true);
    toast('Gemt for denne skærm');
  });
}

function renderModal(tab) {
  const admin = isAdminUser();
  // from the Kameraer window (its link to Denne skærm): its live views stop
  if (!$('#modalBody .set')) { openCams.stopAll?.(); clearInterval(openCams.timer); openCams.io?.disconnect(); $('#modalBody').onclick = null; }
  const menu = settingsMenu(admin);
  const want = settingsResolve(tab, admin);            // null = the list (phones); wide screens show the first section
  const root = !want;
  const r = want || settingsResolve(settingsDefault(admin), admin);
  if (r.tab === 'services') {
    if (r.service && (svcById(r.service) || r.service === 'new')) { S.sa.sel = r.service; S.sa.armed = false; }
    if (r.seg) S.sa.seg = r.seg;
    if (tab === 'monitor') S.sa.filter = 'unmon';
  }
  if (admin && !S.users) api('/api/users').then((u) => { S.users = u; if (S.set.q.trim()) setRefreshNav(); }).catch(() => {});
  S.set.path = root ? '' : r.path; S.set.field = r.field || null;
  const { group, section } = settingsSection(r.path, admin);
  const body = setBody(r);
  $('#modalBody').innerHTML = `<div class="m-head"><h2>Indstillinger</h2><button class="icon-btn close-x" data-close aria-label="Luk">${I.x}</button></div>
    <div class="set${root ? ' set-root' : ''}" data-set="${esc(r.path)}" data-set-tab="${esc(r.tab)}">${setNavHtml(menu, r)}
      <section class="set-main" aria-label="${esc(section.label)}">
        <div class="set-head"><button type="button" class="set-back" data-settings="">${SET_IC.back}Indstillinger</button>
          <p class="set-crumb">${esc(group.label)} › <b>${esc(section.label)}</b></p>${setSubsHtml(group, r)}${r.tab === 'services' ? '' : `<h3 class="set-title">${esc(section.label)}</h3>`}${section.lede ? `<p class="set-lede">${esc(section.lede)}</p>` : ''}</div>
        <div class="m-body">${body}</div></section></div>`;
  setSyncHash();
  if (X.modal) X.modal(r.path);
  if (r.tab === 'music') { loadMusicPeople(); loadSetPlayers(); }
  if (r.tab === 'ha' && admin) loadFamilySettings();
  if (r.tab === 'cams' && admin) loadCamExtra();
  if (r.tab === 'about' || r.tab === 'updates') { window.__krMountUpdater?.($('#krDesktopUpdate')); if (r.tab === 'updates') loadUpdBox(); }
  if (r.field) setHighlight(r.field);
  if (r.tab === 'services' && r.service) { if (narrow()) $('#modal .modal-panel').scrollTop = 0; else setTimeout(() => $('#saRows .sa-row.on')?.scrollIntoView({ block: 'nearest' }), 380); }
}

// ---------- users (admin) ----------
const initials = (name) => String(name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
const PANELS = [['server', 'Server & netværk', 'Serveren, netværk, DNS, Home Assistant-vært, Uptime Kuma'], ['home', 'Hjem', 'Hvem er hjemme, alarm, lys, strømforbrug, afspillere'], ['energy', 'Energi & bil', 'Elpris, bilens batteri og rækkevidde'], ['cameras', 'Kameraer', 'Protect-kameraer i toppen og kameraoversigten']];
const RIGHTS = [['control', 'Styre ting', 'Starte/stoppe containere og VM\'er, tænde lys'], ['autologin', 'Åbn med automatisk login', 'Bruge gemte logins (fx ruTorrent) uden adgangskode']];

function uaShort(ua) {
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Ukendt';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : /Home Assistant/.test(ua) ? 'HA-app' : '';
  return `${br ? br + ' · ' : ''}${os}`;
}

async function loadUsers(editId) {
  const box = () => $('#modalBody .m-body');
  try {
    S.users = await api('/api/users');
    if (!box()) return;
    if (editId !== undefined) return renderUserForm(editId);
    box().innerHTML = `<p>Brugere logger ind med brugernavn og adgangskode. Med "Husk mig" forbliver enheden logget ind. Administratorer ser og styrer alt; almindelige brugere ser kun det, du vælger.</p>
      <div style="margin-bottom:10px"><button class="btn primary" data-action="user-new">${I.plus}Ny bruger</button></div>
      <div>${S.users.map((u) => `<div class="user-row"><span class="av ${u.role === 'admin' ? 'admin' : ''}">${esc(initials(u.name))}</span>
        <div class="grow"><div class="t">${esc(u.name)} <span class="role-badge ${u.role === 'admin' ? 'admin' : ''}">${u.role === 'admin' ? 'Administrator' : 'Bruger'}</span></div>
        <div class="s">@${esc(u.username)} · ${u.sessions.length ? `logget ind på ${u.sessions.length} enhed${u.sessions.length > 1 ? 'er' : ''}, sidst ${ago(u.sessions[0].lastSeen)}` : 'ikke logget ind'}</div></div>
        <button class="btn" data-action="user-edit" data-id="${esc(u.id)}">Rediger</button></div>`).join('')}</div>`;
  } catch (e) { if (box()) box().innerHTML = `<p>${esc(e.message)}</p>`; }
}

function renderUserForm(id) {
  const u = S.users.find((x) => x.id === id) || { name: '', username: '', role: 'user', groups: [], services: [], panels: { server: false, home: true, energy: true }, rights: { control: false, autologin: false }, sessions: [] };
  const isNew = !u.id;
  const all = u.groups.includes('*');
  const chk = (name, val, checked, label, hint, attrs = '') => `<label class="check" ${hint ? `data-tip="${esc(hint)}"` : ''}><input type="checkbox" name="${name}" value="${esc(val)}" ${checked ? 'checked' : ''} ${attrs}>${esc(label)}</label>`;
  const tree = groupsList().map((g) => {
    const whole = all || u.groups.includes(g.id);
    const svcs = S.services.filter((s) => s.group === g.id);
    return `<div class="vis-group ${whole ? 'all' : ''}" data-g="${esc(g.id)}">${chk('groups', g.id, whole, `${g.name} – hele gruppen`, 'Også tjenester der tilføjes senere')}
      <div class="vis-services">${svcs.map((s) => chk('services', s.id, whole || u.services.includes(s.id), s.name)).join('')}</div></div>`;
  }).join('');
  $('#modalBody .m-body').innerHTML = `<form class="form" data-form="user" data-id="${esc(u.id || '')}">
    <div style="display:flex;align-items:center;gap:8px"><button class="btn" type="button" data-action="users-back">← Brugere</button><b style="font-size:15px">${isNew ? 'Ny bruger' : esc(u.name)}</b></div>
    <div class="field-row">
      <div class="field"><label>Navn</label><input name="name" required value="${esc(u.name)}"></div>
      <div class="field"><label>Brugernavn</label><input name="username" required autocomplete="off" value="${esc(u.username)}"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>${isNew ? 'Adgangskode' : 'Ny adgangskode'}</label><input name="password" type="password" autocomplete="new-password" ${isNew ? 'required' : ''} minlength="6" placeholder="${isNew ? '' : '(uændret)'}"></div>
      <div class="field"><label>Rolle</label><select name="role"><option value="user" ${u.role !== 'admin' ? 'selected' : ''}>Bruger</option><option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Administrator</option></select></div>
    </div>
    <div class="user-perms" ${u.role === 'admin' ? 'hidden' : ''}>
      <div class="field"><label>Visning</label><select name="mode"><option value="full" ${u.mode !== 'family' ? 'selected' : ''}>Fuld – alt brugeren har adgang til</option><option value="family" ${u.mode === 'family' ? 'selected' : ''}>Familie – kalender, vejr, hvem er hjemme, kameraer, scener og musik</option></select></div>
      <div class="field" style="margin-top:12px"><label>Overblik</label><div class="perm-grid">${PANELS.map(([k, l, h]) => chk('panels', k, u.panels[k], l, h)).join('')}</div></div>
      <div class="field" style="margin-top:12px"><label>Rettigheder</label><div class="perm-grid">${RIGHTS.map(([k, l, h]) => chk('rights', k, u.rights[k], l, h)).join('')}</div></div>
      <div class="field" style="margin-top:12px"><label>Kan se</label>
        ${chk('all', '1', all, 'Alt – også grupper der oprettes senere')}
        <div class="vis-tree" style="margin-top:8px" ${all ? 'hidden' : ''}>${tree}</div></div>
    </div>
    ${!isNew ? `<div class="field"><label>Enheder</label>${u.sessions.length ? `<div class="list">${u.sessions.map((x) => `<div class="list-item"><span class="t">${esc(uaShort(x.ua))}</span><span class="m">${ago(x.lastSeen)}</span><span class="s">${esc(x.ip)} · ${x.remember ? 'husket' : 'kun denne session'} · logget ind ${new Date(x.created).toLocaleDateString('da-DK')}</span></div>`).join('')}</div>` : '<span class="tile-note">Ikke logget ind nogen steder.</span>'}</div>` : ''}
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn primary" type="submit">${isNew ? 'Opret bruger' : 'Gem'}</button>
      ${!isNew && u.sessions.length ? `<button class="btn" type="button" data-action="user-logout" data-id="${esc(u.id)}">Log ud på alle enheder</button>` : ''}
      ${!isNew && u.id !== S.me.id ? `<button class="btn danger" type="button" data-action="user-delete" data-id="${esc(u.id)}">Slet</button>` : ''}
    </div></form>`;
}

// ---------- Indstillinger → Enheder: device keys for the iOS app's widgets (server/widget.js, docs/widget-api.md) ----------
const DEV_KINDS = [['lock', 'Låse'], ['cover', 'Porte og døre'], ['light', 'Lys'], ['scene', 'Scener'], ['script', 'Scripts (fx Forlad huset)'], ['vent', 'Ventilation'], ['alloff', 'Hele huset']];
const DEV_OPS = { lock: 'Lås', unlock: 'Lås op', toggle: 'Tænd/sluk', on: 'Tænd', off: 'Sluk', open: 'Åbn', close: 'Luk', stop: 'Stop', activate: 'Aktivér', run: 'Kør', cycle: 'Skift tilstand', set: 'Vælg tilstand' };
const devScopes = (d) => [d.scopes.includes('status') ? 'kun tjenestestatus' : '', d.scopes.includes('read') ? 'status og forbrug' : '', d.cameras.length ? `${d.cameras.length} kamera${d.cameras.length > 1 ? 'er' : ''}` : '', d.actions.length ? `${d.actions.length} handling${d.actions.length > 1 ? 'er' : ''}${d.actions.some((a) => /:(unlock|open)$/.test(a)) ? ' (også lås op/åbn)' : ''}` : ''].filter(Boolean).join(' · ');
const CF_HELP = `<details class="dev-cf" style="margin-top:16px"><summary><b>Adgang udefra med Cloudflare Access</b></summary>
  <p class="tile-note">Widgetten kan ikke logge ind med GitHub. Udefra bruger den en Cloudflare-servicenøgle (kun til <code>/api/widget/*</code>) og enhedsnøglen her. Kontrolrum kalder ikke Cloudflare – det gøres i Cloudflare Zero Trust:</p>
  <ol class="tile-note" style="padding-left:18px;display:grid;gap:4px">
    <li><b>Access controls → Service credentials → Service Tokens → Create Service Token.</b> Én pr. enhed, fx "Kontrolrum widget – Johns iPhone". Kopiér Client ID og Client Secret (vises kun én gang).</li>
    <li><b>Access controls → Applications → Add an application → Self-hosted.</b> Kontrolrums offentlige navn med stien <code>api/widget/*</code>. Den præcise sti vinder over den almindelige Kontrolrum-applikation, som beholder GitHub-login.</li>
    <li>Politik på den nye applikation: <b>Action: Service Auth</b>, <b>Include → Service Token</b> → nøglen fra trin 1.</li>
    <li>Skriv Client ID og Client Secret i appen. Den sender dem som <code>CF-Access-Client-Id</code> og <code>CF-Access-Client-Secret</code>.</li>
    <li>Mistes telefonen: tilbagekald enheden her <b>og</b> slet servicenøglen i Cloudflare.</li>
  </ol>
  <p class="tile-note">Lås op og åbn port virker aldrig udefra – kun hjemme eller over Tailscale.</p></details>`;

// mine: Min konto › Mine enheder (an administrator's list holds everybody's; Personer og adgang › Alle enheder shows them all)
async function loadDevices(mine = !isAdminUser()) {
  const box = () => $('#modalBody .m-body');
  S.devMine = mine;
  try {
    const [{ devices: all }, opts] = await Promise.all([api('/api/devices'), api('/api/devices/options')]);
    const devices = mine ? all.filter((d) => !d.userId || d.userId === S.me.id) : all;
    S.devOpts = opts;
    if (!box()) return;
    const row = (d) => `<div class="list-item${d.revoked ? ' dev-revoked' : ''}"${d.revoked ? ' style="opacity:.55"' : ''}>
      <span class="t">${esc(d.name)}${isAdminUser() && d.owner ? ` <span class="role-badge">${esc(d.owner)}</span>` : ''}</span>
      ${d.revoked ? `<span class="m">Tilbagekaldt ${esc(new Date(d.revoked).toLocaleDateString('da-DK'))}</span>` : `<button class="btn danger" data-action="device-revoke" data-id="${esc(d.id)}" data-name="${esc(d.name)}">Tilbagekald</button>`}
      <span class="s">${esc(devScopes(d))} · ${d.lastUsed ? `sidst brugt ${ago(d.lastUsed)} fra ${esc(d.lastIp || '?')} (${d.lastOutside ? 'udefra' : 'hjemme'})` : 'aldrig brugt'} · oprettet ${esc(new Date(d.created).toLocaleDateString('da-DK'))}</span></div>`;
    box().innerHTML = `<p>En enhed er fx en iPhone eller iPad med Kontrolrum-appens widgets. Den får sin egen nøgle med et omfang, du vælger: læse status og forbrug, bestemte kameraer og bestemte handlinger. Nøglen kan aldrig mere end ejeren og kan tilbagekaldes når som helst.</p>
      <div style="margin-bottom:10px"><button class="btn primary" data-action="device-new">${I.plus}Tilføj enhed</button></div>
      ${devices.length ? `<div class="list">${devices.map(row).join('')}</div>` : '<p class="tile-note">Ingen enheder endnu.</p>'}
      ${CF_HELP}`;
  } catch (e) { if (box()) box().innerHTML = `<p>${esc(e.message)}</p>`; }
}

function renderDeviceForm() {
  const o = S.devOpts || { cameras: [], controls: [], users: null, urls: {} };
  const chk = (name, val, label, hint = '', checked = false) => `<label class="check"${hint ? ` data-tip="${esc(hint)}"` : ''}><input type="checkbox" name="${name}" value="${esc(val)}"${checked ? ' checked' : ''}>${esc(label)}</label>`;
  const groups = DEV_KINDS.map(([k, title]) => {
    const list = o.controls.filter((c) => c.kind === k);
    if (!list.length) return '';
    return `<details class="dev-grp" style="margin-top:6px"${['lock', 'scene', 'alloff'].includes(k) ? ' open' : ''}><summary>${esc(title)} <span class="tile-note">(${list.length})</span></summary>
      ${list.map((c) => `<div class="dev-ctl" style="margin:8px 0 4px"><div class="tile-note"><b>${esc(c.name)}</b>${c.area ? ` · ${esc(c.area)}` : ''}</div><div class="perm-grid">${c.ops.map((op) => {
        const sens = (c.sensitive || []).includes(op);
        return chk('actions', `${c.id}:${op}`, `${DEV_OPS[op] || op}${sens ? ' (følsom)' : ''}`, sens ? 'Kræver to tryk og Face ID i appen, og virker aldrig udefra' : '');
      }).join('')}</div></div>`).join('')}</details>`;
  }).join('');
  const users = o.users ? `<div class="field"><label>Ejer</label><select name="userId">${o.users.map((u) => `<option value="${esc(u.id)}"${u.id === S.me.id ? ' selected' : ''}>${esc(u.name)}${u.control ? '' : ' (må ikke styre)'}${u.cameras ? '' : ' (ingen kameraer)'}</option>`).join('')}</select><span class="hint">Nøglen kan aldrig mere end ejeren.</span></div>` : '';
  $('#modalBody .m-body').innerHTML = `<form class="form" data-form="device">
    <div style="display:flex;align-items:center;gap:8px"><button class="btn" type="button" data-action="devices-back">← Enheder</button><b style="font-size:15px">Tilføj enhed</b></div>
    <div class="field-row"><div class="field"><label>Navn</label><input name="name" required maxlength="60" placeholder="fx Johns iPhone"></div>${users}</div>
    <div class="field"><label>Læse</label><div class="perm-grid">${chk('read', '1', 'Status, forbrug og tilstand', 'Nede-tjenester, døre og låse, bil, vejr, næste aftale, el og varme', true)}</div></div>
    <div class="field"><label>Kameraer</label>${o.cameras.length ? `<div class="perm-grid">${o.cameras.map((c) => chk('cameras', c.id, c.name)).join('')}</div>` : '<span class="tile-note">Ingen kameraer at vælge.</span>'}</div>
    <div class="field"><label>Handlinger</label><span class="hint">Kun det, der krydses af, kan bruges fra widgets og Kontrolcenter. Lås op og åbn port kræver to tryk og Face ID og virker aldrig udefra.</span>${groups || '<span class="tile-note">Ingen styringer at vælge (Home Assistant er ikke forbundet, eller du må ikke styre ting).</span>'}</div>
    <div class="field-row"><div class="field"><label>Adresse hjemme</label><input name="home" value="${esc(o.urls?.home || '')}" placeholder="http://192.168.1.10:8470"></div>
      <div class="field"><label>Adresse udefra</label><input name="out" value="${esc(o.urls?.outside || '')}" placeholder="https://kontrolrum.example.com"></div></div>
    <div><button class="btn primary" type="submit">Opret nøgle</button></div></form>`;
}

function readDeviceForm(form) {
  const f = new FormData(form);
  const cameras = f.getAll('cameras'); const actions = f.getAll('actions');
  const scopes = [f.get('read') ? 'read' : '', cameras.length ? 'cameras' : '', actions.length ? 'actions' : ''].filter(Boolean);
  return { name: f.get('name'), userId: f.get('userId') || undefined, scopes, cameras, actions, home: f.get('home'), out: f.get('out') };
}

// The key once, as text and as a QR code (kontrolrum://pair?…) for the app to scan.
function renderDeviceCreated(r) {
  $('#modalBody .m-body').innerHTML = `<div class="dev-new">
    <p><b>${esc(r.device.name)}</b> er oprettet. Skan QR-koden med Kontrolrum-appen, eller kopiér nøglen. <b>Den vises kun denne ene gang.</b></p>
    <div class="dev-qr" style="width:min(280px,100%);margin:12px 0;background:#fff;padding:8px;border-radius:12px"><img alt="QR-kode til parring" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(r.qrSvg)}" style="display:block;width:100%;height:auto"></div>
    <div class="field"><label>Enhedsnøgle</label><input readonly value="${esc(r.token)}" spellcheck="false" style="font-family:ui-monospace,monospace"></div>
    <div class="field"><label>Parringslink</label><input readonly value="${esc(r.pairUrl)}" spellcheck="false" style="font-family:ui-monospace,monospace"></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-action="device-copy" data-v="${esc(r.token)}">Kopiér nøglen</button><button class="btn primary" data-action="devices-back">Færdig</button></div></div>`;
}

// ---------- Indstillinger → Adgang for programmer (admins): named API keys for programs (server/index.js apiKeysRoute) ----------
// The shared design (AI-Workspace Faelles-design/api-noegler): one list, a "Ny API-nøgle" form and the key shown once. The
// browser only ever sees a key in the answer to the POST that made it; the list has the name, the last 4 characters and dates.
const AK_IC = {
  key: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 8.7-8.7M17 6l2.5 2.5M14.5 8.5 16.5 10.5"/></svg>',
  person: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 22 20H2Z"/><path d="M12 10v4.5M12 17.5v.01"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>',
};
const AK_LEVELS = [
  ['read', 'Kun læse', 'Se status, forbrug og tjenester (det samme som widgets). Kan ikke ændre noget.'],
  ['control', 'Læse og styre', 'Også tænde og slukke lys, køre scener og scripts og skifte ventilation. Aldrig låse op eller åbne porte.'],
  ['admin', 'Administrator', 'Alt hvad API\'et kan, også kameraerne. Brug den kun, hvis programmet virkelig skal.'],
];
const AK_LEVEL = Object.fromEntries(AK_LEVELS.map(([k, l]) => [k, l]));
const AK_REFUSED = { unauthorized: 'ukendt nøgle', revoked: 'slettet nøgle', expired: 'udløbet nøgle', outside_key: 'udefra, men kun hjemmenetværket', scope: 'mangler rettighed' };
const akDate = (t) => new Date(t).toLocaleDateString('da-DK', { day: 'numeric', month: 'short', year: 'numeric' });
const akWhen = (t) => {
  const d = new Date(t); const today = new Date().toDateString() === d.toDateString();
  return `${today ? 'i dag' : akDate(t)} ${d.toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' }).replace('.', ':')}`;
};

async function loadApiKeys() {
  const box = () => $('#modalBody .m-body');
  try {
    const r = await api('/api/apikeys');
    if (!box()) return;
    const P = r.prefix || 'kr_';
    const row = (k) => {
      // "kun hjemmenetværket" is the default: only the exceptions are written
      const meta = [`<code>${esc(P)}…${esc(k.hint || '')}</code>`, k.lanOnly ? '' : 'også udefra', k.expires ? `udløber ${esc(akDate(k.expires))}` : ''].filter(Boolean).join(' · ');
      const old = k.unused ? '<span class="ak-badge old">Ubrugt i 90 dage</span>' : '';
      const used = k.lastUsed
        ? `<span class="ak-used"><i class="ak-dot${k.unused ? ' old' : ''}"></i><span>${esc(agoLong(k.lastUsed) === 'lige nu' ? 'lige nu' : `for ${agoLong(k.lastUsed)}`)}</span></span>${old}<small><code>${esc(k.lastIp || '?')}</code>${k.lastOutside ? ' · udefra' : ''}</small>`
        : `<span class="ak-used never">Aldrig brugt endnu</span>${old}`;
      return `<div class="ak-row" role="row">
        <div class="ak-c ak-name" role="cell"><b>${esc(k.name)}</b><small>${meta}</small></div>
        <div class="ak-c" role="cell"><span class="ak-badge lv-${esc(k.level)}">${esc(AK_LEVEL[k.level] || k.level)}</span></div>
        <div class="ak-c" role="cell"><span>${esc(akDate(k.created))}</span><small>${esc(k.createdByName || '–')}</small></div>
        <div class="ak-c" role="cell">${used}</div>
        <div class="ak-c ak-del" role="cell"><button class="icon-btn${k.unused ? ' danger' : ''}" data-action="apikey-del" data-id="${esc(k.id)}" data-name="${esc(k.name)}" aria-label="Slet ${esc(k.name)}" title="Slet nøglen">${AK_IC.trash}</button></div></div>`;
    };
    const rej = r.rejected;
    box().innerHTML = `<div class="ak">
      <div class="ak-intro">
        <div class="ak-card"><span class="ak-ic person">${AK_IC.person}</span><div><b>Til personer: login og enheder</b>
          <p>Familien logger ind med adgangskode eller Face ID. iPhone-widgets og skrivebordsappen parres under <button class="linkish" data-tab="devices">Enheder</button>. Kontrolrum er selv den, der logger jer ind i de andre apps.</p></div></div>
        <div class="ak-card"><span class="ak-ic">${AK_IC.key}</span><div><b>Til programmer: API-nøgler</b>
          <p>Home Assistant, scripts og andre programmer. Én nøgle pr. program, så du kan slette én, uden at de andre holder op.</p></div></div>
      </div>
      <section class="ak-plate" aria-label="API-nøgler">
        <div class="ak-head"><span class="ak-ic">${AK_IC.key}</span><h3>API-nøgler</h3><span class="ak-count">${r.keys.length}</span>
          <button class="btn primary ak-new" data-action="apikey-new">${I.plus}Ny API-nøgle</button></div>
        <p class="ak-lead">Til programmer. Hver nøgle har sit eget navn og sin egen rettighed og kan slettes alene. En nøgle kan aldrig mere end den administrator, der lavede den.</p>
        ${r.keys.length ? `<div class="ak-table" role="table" aria-label="API-nøgler">
          <div class="ak-row ak-th" role="row"><div role="columnheader">Navn</div><div role="columnheader">Rettighed</div><div role="columnheader">Oprettet</div><div role="columnheader">Sidst brugt</div><div role="columnheader"><span class="sr-only">Slet</span></div></div>
          ${r.keys.map(row).join('')}</div>` : '<p class="ak-empty">Ingen API-nøgler endnu. Lav én til hvert program, der skal tale med Kontrolrum.</p>'}
        ${rej ? `<div class="ak-foot ak-rej">${AK_IC.warn}<span>Sidst afvist: ${esc(akWhen(rej.at))} fra <code>${esc(rej.ip || '?')}</code> (${esc(AK_REFUSED[rej.code] || rej.code)}${rej.name ? `: ${esc(rej.name)}` : ''})</span></div>` : ''}
        <div class="ak-foot">${AK_IC.lock}<span>Nøglerne gemmes kun som SHA-256 og kan ikke vises igen. Send dem som <code>Authorization: Bearer ${esc(P)}…</code> til <code>/api/widget/…</code>, aldrig i adressen. Mistet nøgle: slet den og lav en ny.</span></div>
      </section></div>`;
  } catch (e) { if (box()) box().innerHTML = `<p>${esc(e.message)}</p>`; }
}

function renderApiKeyForm() {
  $('#modalBody .m-body').innerHTML = `<form class="ak-dlg" data-form="apikey" autocomplete="off">
    <div class="ak-dlg-h"><span class="ak-ic">${AK_IC.key}</span><h3>Ny API-nøgle</h3><button class="icon-btn close-x" type="button" data-action="apikeys-back" aria-label="Annullér">${I.x}</button></div>
    <div class="field"><label for="akName">Navn</label><input id="akName" name="name" required maxlength="60" placeholder="fx Home Assistant">
      <span class="hint">Navnet på programmet, der skal bruge nøglen. Det står i listen og i loggen.</span></div>
    <fieldset class="ak-levels"><legend>Rettighed</legend>
      ${AK_LEVELS.map(([k, l, d], i) => `<label class="ak-level"><input type="radio" name="level" value="${k}"${i === 0 ? ' checked' : ''}><span><b>${l}</b><small>${d}</small></span></label>`).join('')}</fieldset>
    <div class="ak-opts">
      <label class="ak-switch"><input type="checkbox" name="lanOnly" checked><span><b>Kun fra hjemmenetværket</b><small>Afvis kald udefra, også gennem tunnellen.</small></span></label>
      <div class="field"><label for="akExp">Udløber</label><select id="akExp" name="expiresDays"><option value="0">Aldrig</option><option value="30">Om 30 dage</option><option value="90">Om 90 dage</option><option value="365">Om et år</option></select></div>
    </div>
    <div class="ak-dlg-f"><button class="btn" type="button" data-action="apikeys-back">Annullér</button><button class="btn primary" type="submit">${I.plus}Lav nøglen</button></div></form>`;
  setTimeout(() => $('#akName')?.focus(), 0);
}

// The key once: a warning, the key, Kopiér, the header to send and "Jeg har gemt nøglen" before Færdig.
function renderApiKeyCreated(r) {
  const k = r.key;
  const what = [AK_LEVEL[k.level], k.lanOnly ? 'kun fra hjemmenetværket' : 'også udefra', k.expires ? `udløber ${akDate(k.expires)}` : 'udløber aldrig'].join(' · ');
  $('#modalBody .m-body').innerHTML = `<div class="ak-dlg ak-shown">
    <div class="ak-dlg-h"><span class="ak-ic ok">${AK_IC.ok}</span><h3>Nøglen “${esc(k.name)}” er lavet</h3></div>
    <div class="ak-once">${AK_IC.warn}<div><b>Kopiér nøglen nu – den vises kun én gang</b><p>Bagefter kan hverken du eller Kontrolrum se den igen. Mister du den, sletter du den og laver en ny.</p></div></div>
    <div class="field"><label for="akToken">API-nøgle</label><span class="hint">${esc(what)}</span>
      <div class="ak-keyrow"><textarea id="akToken" class="ak-key" readonly rows="2" spellcheck="false">${esc(r.token)}</textarea>
      <button class="btn primary" type="button" data-action="apikey-copy">${AK_IC.copy}Kopiér</button></div></div>
    <div class="field"><label>Sådan bruges den</label><pre class="ak-use">Authorization: Bearer ${esc(r.token.slice(0, 11))}…${esc(k.hint)}
GET /api/widget/summary</pre></div>
    <label class="ak-saved"><input type="checkbox" data-ak-saved> Jeg har gemt nøglen i programmet eller et sikkert sted</label>
    <div class="ak-dlg-f"><button class="btn primary" type="button" data-action="apikeys-back" data-ak-done disabled>Færdig</button></div></div>`;
}

function readUserForm(form) {
  const fd = new FormData(form);
  const all = fd.get('all') === '1';
  const groups = all ? ['*'] : fd.getAll('groups');
  const services = all ? [] : fd.getAll('services').filter((id) => !groups.includes(S.services.find((s) => s.id === id)?.group));
  const panels = Object.fromEntries(PANELS.map(([k]) => [k, fd.getAll('panels').includes(k)]));
  const rights = Object.fromEntries(RIGHTS.map(([k]) => [k, fd.getAll('rights').includes(k)]));
  const out = { name: fd.get('name'), username: fd.get('username'), role: fd.get('role'), groups, services, panels, rights, mode: fd.get('mode') || 'full' };
  if (fd.get('password')) out.password = fd.get('password');
  return out;
}

// ---------- sidebar collapse (desktop) ----------
// App mode: while an app is open the menu shrinks to its icon rail (wide windows), so the app gets the room – the user's
// own choice (kr-side) is untouched and comes back when the app closes. "Vis menu" keeps it open for this app.
function autoRail() {
  if (location.pathname.startsWith('/ny/')) return; // the new design has a top bar, no side menu to shrink
  const root = document.documentElement;
  if (!S.app) S.railSkip = null;
  const want = !!S.app && S.railSkip !== S.app && !narrow();
  const on = want && !S.autoRail && !root.classList.contains('side-collapsed');
  if (!on && !(S.autoRail && !want)) return;
  S.autoRail = on;
  root.classList.add('side-anim'); clearTimeout(setCollapsed.t); setCollapsed.t = setTimeout(() => root.classList.remove('side-anim'), 320);
  root.classList.toggle('side-collapsed', on);
  const b = $('#collapseBtn'); b.title = on ? 'Vis menu' : 'Skjul menu'; b.setAttribute('aria-label', b.title);
  $('#sideNav')._h = null; renderNav();
}

function setCollapsed(on) {
  const root = document.documentElement;
  if (S.autoRail) { S.autoRail = false; S.railSkip = S.app; if (!on) { root.classList.remove('side-collapsed'); const b = $('#collapseBtn'); b.title = 'Skjul menu'; b.setAttribute('aria-label', b.title); $('#sideNav')._h = null; renderNav(); return; } }
  root.classList.add('side-anim'); clearTimeout(setCollapsed.t); setCollapsed.t = setTimeout(() => root.classList.remove('side-anim'), 320);
  document.documentElement.classList.toggle('side-collapsed', on);
  try { localStorage.setItem('kr-side', on ? 'collapsed' : 'open'); } catch { /* private mode */ }
  const b = $('#collapseBtn'); b.title = on ? 'Vis menu' : 'Skjul menu'; b.setAttribute('aria-label', b.title);
  $('#sideNav')._h = null; renderNav();
}

// ---------- login / setup screen ----------
function showAuth(mode, msg = '') {
  document.body.classList.add('locked');
  closeModal(); if (S.openId) closeDrawer();
  if (S.app) closeApp(true); // the hash (#app/<id>) stays, so it opens again after logging in
  const el = $('#auth');
  el.hidden = false;
  const brand = `<div class="brand"><img src="/favicon.svg?v=2" alt="" width="40" height="40"><div><div class="brand-name" style="font-size:17px">Kontrolrum</div></div></div>`;
  el.innerHTML = mode === 'setup'
    ? `<form class="auth-card form" data-form="setup">${brand}<h1>Velkommen</h1><p>Opret den første bruger. Den bliver administrator og kan oprette resten af familien bagefter.</p>
        <div class="field"><label>Navn</label><input name="name" required autocomplete="name"></div>
        <div class="field"><label>Brugernavn</label><input name="username" required autocomplete="username" autocapitalize="none"></div>
        <div class="field-row"><div class="field"><label>Adgangskode</label><input name="password" type="password" minlength="6" required autocomplete="new-password"></div>
        <div class="field"><label>Gentag</label><input name="again" type="password" minlength="6" required autocomplete="new-password"></div></div>
        <div class="auth-err">${msg ? STATUS_ICON.down + esc(msg) : ''}</div>
        <button class="btn primary" type="submit">Opret og log ind</button></form>`
    : `<form class="auth-card form" data-form="login">${brand}<h1>Log ind</h1><p>Brug din Kontrolrum-bruger.</p>
        <div class="field"><label>Brugernavn</label><input name="username" required autocomplete="username" autocapitalize="none" autofocus></div>
        <div class="field"><label>Adgangskode</label><input name="password" type="password" required autocomplete="current-password"></div>
        <label class="check"><input type="checkbox" name="remember" value="1" checked>Husk mig på denne enhed</label>
        <div class="auth-err">${msg ? STATUS_ICON.down + esc(msg) : ''}</div>
        <button class="btn primary" type="submit">Log ind</button>
        ${pkOk() ? '<button class="btn pk-login" type="button" data-pk-login>Log ind med Face ID</button>' : ''}</form>`;
  if (pkOk() && mode !== 'setup') pkPrefetch('login');
  el.querySelector('[data-pk-login]')?.addEventListener('click', async (ev) => {
    const b = ev.currentTarget; b.disabled = true;
    const card = el.querySelector('.auth-card');
    card?.classList.add('fid-busy'); fidState(card, 'busy', 'Logger ind med Face ID…');
    try { await passkeyLogin(); fidState(card, 'ok', 'Velkommen'); await new Promise((r) => setTimeout(r, 650)); await startApp(); } catch (e) {
      card?.classList.remove('fid-busy'); fidState(card, '');
      b.disabled = false;
      const er = el.querySelector('.auth-err');
      if (er) er.innerHTML = STATUS_ICON.down + esc(e.name === 'NotAllowedError' ? 'Face ID blev afbrudt – eller der er ingen nøgle på denne telefon endnu (opret den under Min konto)' : e.message);
    }
  });
  setTimeout(() => el.querySelector('input')?.focus(), 30);
}

// ---------- Home-screen app: the service worker (fast start, offline page) and pull down to refresh ----------
if ('serviceWorker' in navigator && window.isSecureContext && !/^[\d.]+$|^localhost$/.test(location.hostname)) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
const TOOL_PATH = { events: '/api/x/events?limit=1500', containers: '/api/x/containers', cameras: '/api/x/events?kind=camera&limit=500', energy: '/api/x/energy',
  leave: '/api/x/leave', heat: '/api/x/heat', styring: '/api/x/home', watch: '/api/x/watch', backup: '/api/x/backups', health: '/api/x/health', familyha: '/api/x/familyha' };
async function refreshView() {
  await reload().catch(() => {});
  if (TOOL_PATH[S.view]) await pgLoad(S.view, TOOL_PATH[S.view], 0, true);
  if (S.view === 'updates') await famUpdLoad(true);
  render();
}
// Safari's own pull-to-refresh isn't there in the home-screen app; this one refreshes the data without a reload.
(() => {
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (!standalone || !('ontouchstart' in window)) return;
  document.documentElement.classList.add('standalone'); // no iOS rubber band: only this pull moves
  const ind = document.createElement('div'); ind.className = 'ptr'; ind.innerHTML = '<i></i>'; ind.setAttribute('aria-hidden', 'true');
  document.body.appendChild(ind);
  let y0 = null; let busy = false;
  const blocked = (t) => document.documentElement.classList.contains('nav-open') || !!t.closest?.('#modal:not([hidden]), .drawer.open, .hero-cards, input, textarea, select, video, [data-no-ptr]');
  const reset = () => { ind.className = 'ptr'; ind.style.transform = ''; ind.style.opacity = ''; };
  addEventListener('touchstart', (e) => { y0 = !busy && window.scrollY <= 0 && e.touches.length === 1 && !blocked(e.target) ? e.touches[0].clientY : null; }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    const d = Math.min(110, (e.touches[0].clientY - y0) * 0.55);
    if (d <= 0 || window.scrollY > 0) { reset(); return; }
    ind.style.transform = `translate(-50%, ${d}px) rotate(${d * 3}deg)`; ind.style.opacity = String(Math.min(1, d / 50));
    ind.classList.toggle('ready', d >= 60);
  }, { passive: true });
  addEventListener('touchend', async () => {
    if (y0 == null) return;
    y0 = null;
    if (!ind.classList.contains('ready')) { reset(); return; }
    busy = true; ind.classList.add('spin'); ind.style.transform = 'translate(-50%, 64px)'; ind.style.opacity = '1';
    const t0 = Date.now();
    try { await refreshView(); } finally { setTimeout(() => { busy = false; reset(); }, Math.max(0, 500 - (Date.now() - t0))); }
  });
})();

// ---------- Face ID (passkeys): only on HTTPS (https://kontrolrum.example.com); plain http has no WebAuthn ----------
// Not in the iOS app (1.77, kontrolrum-ios docs/kontrolrum-aendringer.md #6): a free developer account has no Associated
// Domains, so WebAuthn fails inside the app – the app has its own Face ID lock instead.
const inIosApp = () => window.__krPlatform === 'ios';
const pkOk = () => !inIosApp() && window.isSecureContext && !!window.PublicKeyCredential && !/^[\d.]+$/.test(location.hostname);
const pkB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pkBuf = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
// Safari only shows Face ID when WebAuthn is called right in the tap, so the server's challenge is fetched beforehand.
const pkPre = { login: null, reg: null, unlock: null };
async function pkPrefetch(kind) {
  try {
    const o = kind === 'login' ? await (await fetch('/api/auth/passkey/options', { method: 'POST' })).json()
      : kind === 'unlock' ? await (await fetch('/api/me/unlock/options', { method: 'POST' })).json()
      : await api('/api/me/passkeys/options', { method: 'POST' });
    if (o?.error) throw new Error(o.error);
    pkPre[kind] = { o, at: Date.now() };
  } catch (e) { pkPre[kind] = { err: e.message || 'Face ID kunne ikke startes', at: Date.now() }; }
}
const pkTake = (kind) => {
  const p = pkPre[kind]; pkPre[kind] = null; setTimeout(() => pkPrefetch(kind), 300);
  if (p?.err) throw new Error(p.err);
  return p && Date.now() - p.at < 4 * 60_000 ? p.o : null;
};
// The Face ID lock: a calm full-screen card over a blurred app; Face ID first, the password as a fallback.
const FID_IC = '<svg viewBox="0 0 64 64" class="fid-ic" aria-hidden="true"><path d="M6 20V12a6 6 0 0 1 6-6h8M44 6h8a6 6 0 0 1 6 6v8M58 44v8a6 6 0 0 1-6 6h-8M20 58h-8a6 6 0 0 1-6-6v-8"/><path d="M22 24v5M42 24v5M32 24v13h-3M24 44c4.5 4 11.5 4 16 0"/></svg>';
function fidState(box, state, text = '') {
  if (!box) return;
  let o = box.querySelector('.fid-progress');
  box.classList.toggle('fid-on', !!state);
  if (!state) { o?.remove(); return; }
  if (!o) { o = document.createElement('div'); o.className = 'fid-progress'; box.appendChild(o); }
  o.className = `fid-progress ${state}`;
  o.innerHTML = `<div class="fid-orb">${state === 'ok' ? '<svg viewBox="0 0 24 24" class="fid-check"><path d="M5 12.5 10 17 19 7"/></svg>' : FID_IC}<span class="fid-ring"></span></div><b>${esc(text)}</b>`;
}
let lockShown = false; let lockBoot = false;
function showLock(opts = {}) {
  lockBoot = lockBoot || !!opts.boot;
  // A lock screen still fading out from the last unlock is dropped, so a late 423 can't leave the app locked with no
  // screen to unlock it.
  document.querySelectorAll('#lockScreen[data-closing]').forEach((x) => x.remove());
  let el = $('#lockScreen');
  if (lockShown && el) { el.classList.add('show'); document.documentElement.classList.add('app-locked'); return; }
  lockShown = true;
  document.documentElement.classList.add('app-locked');
  if (!el) { el = document.createElement('div'); el.id = 'lockScreen'; document.body.appendChild(el); }
  const me = S.me || {};
  el.innerHTML = `<div class="lock-card">
      <img class="lock-logo" src="/favicon.svg?v=2" alt="">
      <div class="lock-title">Kontrolrum er låst</div>
      ${me.name ? `<div class="lock-user"><span class="av">${esc(initials(me.name))}</span>${esc(me.name)}</div>` : ''}
      <button class="lock-fid" type="button" data-lock-fid>${FID_IC}<span class="fid-ring"></span></button>
      <div class="lock-hint">Tryk for at låse op med Face ID</div>
      <div class="lock-err" role="alert"></div>
      <form class="lock-pw" hidden><input type="password" name="password" placeholder="Adgangskode" autocomplete="current-password" required><button class="btn primary" type="submit">Lås op</button></form>
      <div class="lock-links"><button type="button" class="linkish" data-lock-pw>Brug adgangskode</button><button type="button" class="linkish" data-lock-out>Log ud</button></div>
    </div>`;
  // Not via requestAnimationFrame: it doesn't run while the app is in the background, so the screen stayed invisible.
  void el.offsetWidth; el.classList.add('show');
  if (!inIosApp()) pkPrefetch('unlock');
  const card = el.querySelector('.lock-card');
  const err = (m) => { const e = el.querySelector('.lock-err'); e.textContent = m; card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake'); };
  el.querySelector('[data-lock-fid]').addEventListener('click', async () => {
    try {
      const o = pkTake('unlock'); if (!o) throw new Error('Et øjeblik – prøv igen');
      const cred = await navigator.credentials.get({ publicKey: { challenge: pkBuf(o.challenge), rpId: o.rpId, userVerification: 'required', timeout: o.timeout, allowCredentials: [] } });
      fidState(card, 'busy', 'Låser op…');
      const r = await fetch('/api/me/unlock', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        id: cred.id, clientDataJSON: pkB64(cred.response.clientDataJSON), authenticatorData: pkB64(cred.response.authenticatorData), signature: pkB64(cred.response.signature) }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Face ID fejlede');
      unlocked(card);
    } catch (e) { fidState(card, ''); err(e.name === 'NotAllowedError' ? 'Face ID blev afbrudt' : e.message); }
  });
  el.querySelector('[data-lock-pw]').addEventListener('click', () => { const f = el.querySelector('.lock-pw'); f.hidden = false; f.querySelector('input').focus(); });
  // in the iOS app no passkey (pkOk): the password straight away
  if (inIosApp()) { for (const q of ['[data-lock-fid]', '.lock-hint', '[data-lock-pw]']) el.querySelector(q).style.display = 'none'; el.querySelector('.lock-pw').hidden = false; }
  el.querySelector('.lock-pw').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    fidState(card, 'busy', 'Låser op…');
    let r;
    try { r = await fetch('/api/me/unlock/password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ev.target.password.value }) }); }
    catch { fidState(card, ''); err('Ingen forbindelse – prøv igen'); return; }   // fx lige efter dvale
    const d = await r.json().catch(() => ({}));
    if (r.ok) unlocked(card); else { fidState(card, ''); err(d.error || 'Forkert adgangskode'); }
  });
  el.querySelector('[data-lock-out]').addEventListener('click', async () => { await fetch('/api/auth/logout', { method: 'POST' }); location.reload(); });
}
async function unlocked(card) {
  fidState(card, 'ok', 'Låst op');
  await new Promise((r) => setTimeout(r, 650));
  const el = $('#lockScreen');
  if (el) { el.dataset.closing = '1'; el.classList.remove('show'); setTimeout(() => el.remove(), 300); }
  document.documentElement.classList.remove('app-locked');
  lockShown = false;
  if (lockBoot) { lockBoot = false; await startApp(); } else { ensureStream(); reload().then(render).catch(() => {}); }
}
// Hidden with "Hver gang": lock at once; back in view: ask the server (it decides); while open: keep the session active.
document.addEventListener('visibilitychange', () => {
  if (!S.me?.passkeys || S.me.lockMinutes === 0 || location.protocol !== 'https:') return;
  if (document.hidden) { if (S.me.lockMinutes === -1) navigator.sendBeacon('/api/me/lock'); return; }
  fetch('/api/me').then((r) => r.json()).then((m) => { if (m.locked) showLock(); }).catch(() => {});
});
setInterval(() => { if (!document.hidden && !lockShown && S.me?.passkeys && S.me.lockMinutes !== 0 && location.protocol === 'https:') api('/api/me/alive', { method: 'POST' }).catch(() => {}); }, 60_000);

async function passkeyLogin() {
  const o = pkTake('login');
  if (!o) throw new Error('Et øjeblik – prøv igen');
  const cred = await navigator.credentials.get({ publicKey: { challenge: pkBuf(o.challenge), rpId: o.rpId, userVerification: o.userVerification, timeout: o.timeout, allowCredentials: [] } });
  const r = await fetch('/api/auth/passkey', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    id: cred.id, clientDataJSON: pkB64(cred.response.clientDataJSON), authenticatorData: pkB64(cred.response.authenticatorData), signature: pkB64(cred.response.signature) }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Face ID fejlede');
}
async function passkeyRegister() {
  const o = pkTake('reg');
  if (!o) throw new Error('Et øjeblik – prøv igen');
  const cred = await navigator.credentials.create({ publicKey: { ...o, challenge: pkBuf(o.challenge), user: { ...o.user, id: pkBuf(o.user.id) },
    excludeCredentials: o.excludeCredentials.map((c) => ({ ...c, id: pkBuf(c.id) })) } });
  return api('/api/me/passkeys', { method: 'POST', body: { clientDataJSON: pkB64(cred.response.clientDataJSON), attestationObject: pkB64(cred.response.attestationObject) } });
}
async function renderPasskeys() {
  const box = $('#pkList'); if (!box) return;
  if (inIosApp()) { box.innerHTML = '<p class="s">I iPhone-appen bruger du appens egen Face ID-lås (appens menu → Indstillinger). Adgangsnøgler oprettes i Safari.</p>'; return; }
  if (!pkOk()) { box.innerHTML = (publicHost() ? `<p class="s">Face ID kan bruges, når du åbner Kontrolrum på <b>https://${esc(publicHost())}</b>.</p>` : '<p class="s">Face ID kræver, at Kontrolrum har en offentlig HTTPS-adresse. Skriv den under Indstillinger › System › Installation.</p>'); return; }
  const { passkeys = [] } = await api('/api/me/passkeys').catch(() => ({}));
  box.innerHTML = `${passkeys.map((p) => `<div class="pk-row"><span><b>${esc(p.name)}</b><small>oprettet ${esc(new Date(p.created).toLocaleDateString('da-DK'))}${p.lastUsed ? ` · brugt ${esc(new Date(p.lastUsed).toLocaleDateString('da-DK'))}` : ''}</small></span><button class="btn ghost" type="button" data-action="pk-del" data-id="${esc(p.id)}">Fjern</button></div>`).join('') || '<p class="s">Ingen endnu.</p>'}
    <button class="btn primary" type="button" data-action="pk-add">Brug Face ID på denne enhed</button>`;
  pkPrefetch('reg');
}

function hideAuth() {
  document.body.classList.remove('locked');
  $('#auth').hidden = true;
  $('#auth').innerHTML = '';
}

// ---------- events ----------
function bind() {
  document.addEventListener('pointerdown', (e) => { lastPointer = e.pointerType || 'mouse'; }, true);
  document.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-stop]')) return;
    if (t.closest('[data-navclose]')) return setNavOpen(false);
    if (t.closest('[data-navopen]')) return setNavOpen(!navOpen());
    if (t.closest('[data-navcollapse]')) { e.preventDefault(); return toggleNavCollapsed(); }
    if (t.closest('[data-set-qopen]')) return setSearchFocus();
    // A choice in the navigation panel closes it (the click itself goes on below).
    if (navOpen() && t.closest('#sidebar .nav-item, #sidebar [data-hachip], #sidebar [data-price], #sidebar [data-music]')) setNavOpen(false);
    const touch = lastPointer === 'touch' || lastPointer === 'pen';
    // Touch: a tap on something with an explanation (car stats, price bars, battery …) shows it, unless it is a button,
    // a link or part of a service card (a card tap opens the service as before).
    if (touch && !t.closest('button, a, input, select, label, [role=button], .card, .ctl-p, .tooltip') && tapTip(t, e.clientX)) return;
    // Touch: the bottom line of a card (status history, "Detaljer") opens the details, so a tap that just misses
    // "Detaljer" doesn't leave Kontrolrum.
    if (touch && !t.closest('button, a') && t.closest('.card .card-foot')) return openDrawer(t.closest('.card').dataset.id);
    if (t.closest('[data-close]')) { if (t.closest('#modal')) closeModal(); else closeDrawer(); return; }
    // An app shown inside Kontrolrum. Ctrl/⌘/Shift-click keeps the browser's own "open in new tab/window" (#app/<id>).
    const ap = t.closest('[data-app]');
    if (ap) { if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); return openApp(ap.dataset.app); }
    const aa = t.closest('[data-app-act]');
    if (aa) { e.preventDefault(); return appAction(aa.dataset.appAct); }
    const tabBtn = t.closest('[data-tab]'); if (tabBtn) return renderModal(tabBtn.dataset.tab);
    const setBtn = t.closest('[data-settings]'); if (setBtn) { e.preventDefault(); return goSettings(setBtn.dataset.settings); }
    const fav = t.closest('[data-fav]');
    if (fav) { e.preventDefault(); return toggleFav(fav.dataset.fav); }
    if (t.closest('[data-price]')) return openPrice();
    if (t.closest('[data-fupd-pick],[data-fupd],[data-fupd-all],[data-fupd-sel]')) { famUpdAction(t); return; }
    const pk = t.closest('[data-upd-pick]');
    if (pk) { if (pk.checked) updSel.add(pk.dataset.updPick); else updSel.delete(pk.dataset.updPick); renderUpdates(); return; }
    if (t.closest('[data-upd-pickall]')) { const q = updQueued(); const can = updItems().filter((x) => x.canInstall && !q.has(x.id)); const on = !can.every((x) => updSel.has(x.id)); updSel.clear(); if (on) can.forEach((x) => updSel.add(x.id)); renderUpdates(); return; }
    const ub = t.closest('[data-upd],[data-upd-all],[data-upd-sel],[data-upd-stop],[data-upd-dismiss],[data-upd-restart]');
    if (ub) return updAction(ub);
    const v = t.closest('[data-view]');
    if (v) return setView(v.dataset.view);
    const mc = t.closest('[data-mucmd]');
    if (mc) {
      const player = mc.dataset.muplayerNow; if (!player) return;
      const e = ent(player); const cmd = mc.dataset.mucmd;
      const value = cmd === 'mute' ? !e?.a?.is_volume_muted : cmd === 'shuffle' ? !e?.a?.shuffle : cmd === 'repeat' ? ({ off: 'all', all: 'one', one: 'off' }[e?.a?.repeat] || 'all') : undefined;
      return maControl(player, cmd, value);
    }
    const mo = t.closest('[data-music]');
    if (mo) return openMusicView(mo.dataset.music || null);
    const cs = t.closest('[data-carset]');
    if (cs) return carSet(cs.dataset.carset);
    const sw = t.closest('[data-switch]');
    if (sw) {
      const verb = sw.dataset.to === 'turn_off' ? 'stoppe' : 'starte';
      if (!('noconfirm' in sw.dataset) && !confirm(`Vil du ${verb} ${sw.dataset.name}?`)) return;
      sw.disabled = true;
      try {
        await api('/api/action', { method: 'POST', body: { entity_id: sw.dataset.switch, service: sw.dataset.to } });
        if (!('noconfirm' in sw.dataset)) toast(`${sw.dataset.name}: ${verb === 'stoppe' ? 'stopper' : 'starter'}…`);
      }
      catch (err) { toast(err.message); sw.disabled = false; }
      return;
    }
    const pr = t.closest('[data-press]');
    if (pr) {
      if (pr.dataset.confirm && !confirm(`${pr.dataset.name}?`)) return;
      pr.disabled = true;
      try { await api('/api/action', { method: 'POST', body: { entity_id: pr.dataset.press, service: 'press' } }); toast(`${pr.dataset.name}: sendt`); }
      catch (err) { toast(err.message); }
      setTimeout(() => { pr.disabled = false; }, 1500);
      return;
    }
    const act = t.closest('[data-action]');
    if (act) return onAction(act.dataset.action, act);
    const open = t.closest('[data-open]');
    if (open) return openDrawer(open.dataset.open);
    if (t.closest('[data-hachip]')) return openModal('ha');
    const info = t.closest('[data-info]');
    if (info) return S.openId === info.dataset.info ? closeDrawer() : openDrawer(info.dataset.info);
    const card = t.closest('.card');
    if (card) {
      const svc = svcById(card.dataset.id);
      if (canEmbed(svc)) openApp(svc.id);
      else if (svc?.url) window.open(openHref(svc), '_blank', 'noopener');
      else openDrawer(card.dataset.id);
      return;
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.target.closest?.('#musicView')) return; // the music player (its own search field, menus and Escape)
    // Indstillinger: "/" searches the settings (outside the dialog it is still the page's search)
    if (e.key === '/' && !$('#modal').hidden && $('#modalBody [data-set-q]') && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) { e.preventDefault(); setSearchFocus(); return; }
    if (navCollapseKey(e)) return;
    if (X.keydown && X.keydown(e)) return;
    if (e.key === 'Escape' && navOpen()) { setNavOpen(false); return; }
    if (e.key === 'Escape' && document.documentElement.classList.contains('msearch') && document.activeElement?.id === 'msearch') { toggleMobileSearch(false); return; }
    if (e.key === 'Escape') { if (!$('#modal').hidden) closeModal(); else if (S.openId) closeDrawer(); else if (S.app) closeApp(); else if (S.query) { setQuery(''); render(); } else if (S.view !== 'home') setView('home'); }
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
    if (!typing && (e.key === '/' || (e.key === 'k' && (e.metaKey || e.ctrlKey)))) {
      e.preventDefault();
      if (narrow()) { if (window.innerWidth < 600) toggleMobileSearch(true); else $('#msearch').focus(); return; }
      if (document.documentElement.classList.contains('side-collapsed')) setCollapsed(false); setTimeout(() => $('#search').focus(), 30);
    }
    if (!typing && e.key === '[' && !narrow()) setCollapsed(!document.documentElement.classList.contains('side-collapsed'));
    const fc = document.activeElement?.classList.contains('card') ? document.activeElement : null;
    if (fc && e.key === 'Enter') { const svc = svcById(fc.dataset.id); if (canEmbed(svc)) openApp(svc.id); else if (svc?.url) window.open(openHref(svc), '_blank', 'noopener'); else openDrawer(fc.dataset.id); }
    if (fc && e.key === 'i') openDrawer(fc.dataset.id);
  });

  for (const el of [$('#search'), $('#msearch')]) {
    el.addEventListener('input', (e) => {
      setQuery(e.target.value);
      if (S.app && S.query) closeApp(); // searching leaves the app shown inside Kontrolrum, so the results are seen
      if (S.query && e.target.id === 'msearch') window.scrollTo({ top: 0 });
      render();
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.id === 'msearch') { e.target.blur(); return; } // phones/tablets: Enter closes the keyboard, results stay
      if (e.key === 'Enter') { const first = S.services.find(matches); if (first?.url) window.open(first.url, '_blank', 'noopener'); }
    });
  }
  $('#msearchBtn').addEventListener('click', () => toggleMobileSearch(!document.documentElement.classList.contains('msearch')));
  $('#msearchClear').addEventListener('click', (e) => {
    e.preventDefault();
    if (window.innerWidth < 600) toggleMobileSearch(false); else { setQuery(''); render(); $('#msearch').focus(); }
  });
  $('#mSettingsBtn').addEventListener('click', () => openModal());
  $('#mUserBtn').addEventListener('click', () => openModal('account'));
  $('#settingsBtn').addEventListener('click', () => openModal());
  $('#collapseBtn').addEventListener('click', () => (narrow() ? setNavOpen(!navOpen()) : setCollapsed(!document.documentElement.classList.contains('side-collapsed'))));
  $('#searchBtn').addEventListener('click', () => { setCollapsed(false); setTimeout(() => $('#search').focus(), 230); });
  window.addEventListener('resize', () => { if (X.resize) return X.resize(); if (!narrow()) document.documentElement.classList.remove('nav-open'); if (APP_MODE) autoRail(); $('#sideNav')._h = null; renderNav(); });
  window.addEventListener('scroll', () => { if (lastPointer !== 'mouse') $('#tooltip').hidden = true; }, { passive: true });
  $('#userBtn').addEventListener('click', () => openModal('account'));
  // Indstillinger → Opdateringer: the channel of each line is saved at once (and looked up on GitHub by the server).
  document.addEventListener('change', async (e) => {
    const key = e.target.dataset?.updChannel;
    if (!key || !['kontrolrumChannel', 'desktopChannel'].includes(key)) return;
    try {
      S.settings = await api('/api/settings', { method: 'PUT', body: { [key]: e.target.value } });
      toast(`Kanal: ${e.target.value === 'beta' ? 'Beta' : 'Stabil'}`);
      setTimeout(loadUpdBox, 1500);
    } catch (err) { toast(err.message); loadUpdBox(); }
  });
  document.addEventListener('change', (e) => {
    const form = e.target.closest('[data-form="user"]');
    if (!form) return;
    if (e.target.name === 'role') form.querySelector('.user-perms').hidden = e.target.value === 'admin';
    if (e.target.name === 'all') form.querySelector('.vis-tree').hidden = e.target.checked;
    if (e.target.name === 'groups') {
      const g = e.target.closest('.vis-group');
      g.classList.toggle('all', e.target.checked);
      if (e.target.checked) g.querySelectorAll('[name="services"]').forEach((c) => { c.checked = true; });
    }
  });
  $('#themeBtn').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('kr-theme', next);
    applyChrome();
  });

  saDragInit(); // Indstillinger → Tjenester: the top-menu strip, search and group filter
  setInit();    // Indstillinger: the search field and Denne skærm
  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-form]');
    if (!form) return;
    e.preventDefault();
    const kind = form.dataset.form;
    const btn = form.querySelector('[type=submit]'); if (btn) btn.disabled = true;
    try {
      if (kind === 'setup') {
        const f = Object.fromEntries(new FormData(form));
        if (f.password !== f.again) throw new Error('Adgangskoderne er ikke ens');
        const r = await fetch('/api/auth/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(f) }).then((x) => x.json());
        if (r.error) throw new Error(r.error);
        await startApp();
        return;
      }
      if (kind === 'login' && form.closest('#auth')) {
        const f = Object.fromEntries(new FormData(form));
        const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...f, remember: f.remember === '1' }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'Login fejlede');
        await startApp();
        return;
      }
      if (kind === 'monitoring') {
        const on = new Set(new FormData(form).getAll('on'));
        await api('/api/monitoring', { method: 'PUT', body: { off: S.services.filter((s) => !on.has(s.id)).map((s) => s.id) } });
        toast('Overvågning gemt'); await reload(); renderModal('monitor');
        return;
      }
      if (kind === 'desktop') {
        const f = new FormData(form);
        S.settings = await api('/api/settings', { method: 'PUT', body: { desktopRepo: f.get('desktopRepo') } });
        toast('Gemt'); renderModal('updates');
        return;
      }
      if (kind === 'mp-add' || kind === 'mp-person' || kind === 'mp-token') {
        const f = Object.fromEntries(new FormData(form));
        const id = encodeURIComponent(form.dataset.id || '');
        if (kind === 'mp-add') S.musicPeople = { ...S.musicPeople, ...(await api('/api/music-people', { method: 'POST', body: { name: f.name, token: f.token } })) };
        else if (kind === 'mp-person') S.musicPeople = { ...S.musicPeople, ...(await api(`/api/music-people/${id}`, { method: 'PUT', body: { name: f.name, user: f.user } })) };
        else S.musicPeople = { ...S.musicPeople, ...(await api(`/api/music-people/${id}/token`, { method: 'POST', body: { token: f.token } })) };
        toast(kind === 'mp-add' ? 'Personen er tilføjet' : kind === 'mp-person' ? 'Gemt' : f.token ? 'Tokenet er gemt' : 'Tokenet er fjernet');
        renderMusicPeople();
        return;
      }
      if (kind === 'github') {
        const r = await api('/api/github/token', { method: 'POST', body: { token: new FormData(form).get('token') } });
        S.githubToken = r.set; toast(r.set ? 'GitHub-token gemt' : 'GitHub-token fjernet'); renderModal('updates');
        return;
      }
      if (kind === 'password') {
        const f = Object.fromEntries(new FormData(form));
        if (f.next !== f.again) throw new Error('De nye adgangskoder er ikke ens');
        await api('/api/me/password', { method: 'PUT', body: { current: f.current, next: f.next } });
        form.reset(); toast('Adgangskoden er skiftet');
        return;
      }
      if (kind === 'apikey') {
        const f = new FormData(form);
        const r = await api('/api/apikeys', { method: 'POST', body: { name: f.get('name'), level: f.get('level'), lanOnly: f.get('lanOnly') === 'on', expiresDays: Number(f.get('expiresDays') || 0) } });
        renderApiKeyCreated(r);
        return;
      }
      if (kind === 'device') {
        const r = await api('/api/devices', { method: 'POST', body: readDeviceForm(form) });
        renderDeviceCreated(r);
        return;
      }
      if (kind === 'user') {
        const id = form.dataset.id;
        const body = readUserForm(form);
        if (id) await api(`/api/users/${id}`, { method: 'PUT', body }); else await api('/api/users', { method: 'POST', body });
        toast(id ? 'Bruger gemt' : `${body.name} oprettet`);
        if (id === S.me.id) await reload();
        await loadUsers();
        return;
      }
      if (kind === 'login') {
        const f = Object.fromEntries(new FormData(form));
        const svc = svcById(S.openId);
        const changed = await saveLoginMethod(svc, f.loginType);
        const body = {}; if (f.loginUser) body.loginUser = f.loginUser; if (f.loginPass) body.loginPass = f.loginPass; if (f.ssoSecret) body.ssoSecret = f.ssoSecret.trim();
        if (changed && !Object.keys(body).length) { toast('Login-metode gemt'); await reload(); renderDrawerForms(); return; }
        if (!loginStored(svc) && (!f.loginUser || (!f.loginPass && !body.ssoSecret && !svc.secretsSet?.includes('ssoSecret')))) throw new Error(SSO_KEY_APPS[svc.loginType] ? 'Udfyld brugernavn og adgangskode eller SSO-nøgle' : 'Udfyld både brugernavn og adgangskode');
        if (!Object.keys(body).length) throw new Error('Intet at gemme');
        await api(`/api/services/${S.openId}/secrets`, { method: 'PUT', body });
        await api(`/api/services/${S.openId}/refresh`, { method: 'POST' });
        toast('Login gemt – Åbn logger nu ind automatisk'); await reload(); renderDrawerForms();
      } else if (kind === 'logintype') {
        const f = Object.fromEntries(new FormData(form));
        if (!(await saveLoginMethod(svcById(S.openId), f.loginType))) throw new Error('Intet at gemme');
        toast('Login-metode gemt'); await reload(); renderDrawerForms();
      } else if (kind === 'secrets') {
        const vals = Object.fromEntries([...new FormData(form)].filter(([, v]) => v !== ''));
        if (!Object.keys(vals).length) throw new Error('Intet at gemme');
        await api(`/api/services/${S.openId}/secrets`, { method: 'PUT', body: vals });
        toast('Nøgler gemt – henter data…'); await reload(); renderDrawerForms();
      } else if (kind === 'edit') {
        await apiKeep(`/api/services/${S.openId}`, { method: 'PUT', body: readServiceForm(form) });
        toast(`Gemt${keepNote()}`); await reload(); renderDrawerForms();
      } else if (kind === 'sa-edit') {
        await saSave(form);
      } else if (kind === 'new') {
        const svc = await api('/api/services', { method: 'POST', body: readServiceForm(form) });
        // from Indstillinger → Tjenester: it stays there, chosen, so login and top menu can be set next
        if (form.closest('#saPanel')) { S.sa.sel = svc.id; S.sa.seg = 'login'; await reload(); saRefresh(); toast(`${svc.name} tilføjet – sæt login og visning`); return; }
        toast(`${svc.name} tilføjet`); closeModal(); await reload(); openDrawer(svc.id);
      } else if (kind === 'ha-token') {
        await api('/api/ha/token', { method: 'POST', body: { token: new FormData(form).get('token') } });
        toast('Token gemt – forbinder…'); setTimeout(() => renderModal('ha'), 1500);
      } else if (kind === 'ha-urls') {
        const f = Object.fromEntries(new FormData(form));
        S.settings = await apiKeep('/api/settings', { method: 'PUT', body: { ha: { url: f.url.trim(), browserUrl: f.browserUrl.trim() } } });
        const n = keepNote(); toast(`Gemt${n}`); if (n) setTimeout(() => renderModal(S.set.path), 800);
      } else if (kind === 'settings' || kind === 'local-setup') {
        // Indstillinger's sections: only the fields in this form. "a.b.c" goes in settings.a.b.c (merged on the server, which
        // checks every field – server/settingsvalidate.js); checkboxes with one name are a list; data-t: lines = one per
        // line, json = parsed here first, bool = a single switch.
        const fd = new FormData(form); const body = {};
        const names = [...new Set([...form.elements].map((el) => el.name).filter(Boolean))];
        for (const name of names) {
          const el = form.elements[name]; const one = el instanceof RadioNodeList ? el[0] : el; const t = one.dataset?.t || '';
          const multi = t !== 'bool' && (el instanceof RadioNodeList ? [...el].some((x) => x.type === 'checkbox') : el.type === 'checkbox');
          let v;
          if (t === 'bool') v = one.checked;
          else if (multi) v = fd.getAll(name);
          else {
            v = String(fd.get(name) ?? '').trim();
            if (t === 'lines') v = v.split('\n').map((x) => x.trim()).filter(Boolean);
            else if (t === 'json') {
              if (!v) continue;
              try { v = JSON.parse(v); } catch (e) { one.setAttribute('aria-invalid', 'true'); one.focus(); throw new Error(`${one.dataset.label || name}: ikke gyldig JSON (${e.message})`); }
            } else if (one.type === 'number') { if (v === '') continue; v = Number(v); }
          }
          if (name === 'calendars') v = String(v).split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => /^calendar\./.test(x[0])).map(([entity, cname, flag]) => ({ ...keepExtra(S.settings.calendars, 'entity', entity, ['name', 'allDay']), entity, name: cname || entity.slice(9), ...(/heldag/i.test(flag || '') ? { allDay: true } : {}) }));
          if (name === 'calendarDays') v = Math.min(7, Math.max(1, Number(v) || 4));
          const parts = name.split('.'); let o = body;
          for (const k of parts.slice(0, -1)) o = (o[k] ||= {});
          o[parts.at(-1)] = v;
        }
        form.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
        let famCleared = [];
        try {
          if (kind === 'local-setup') {
            // the first-run setup: written once into the data folder's site.json (never over an existing one)
            const r = await api('/api/setup', { method: 'POST', body }); S.settings = r.settings; S.localSetup = r.localSetup;
          } else ({ famCleared = [], ...S.settings } = await apiKeep('/api/settings', { method: 'PUT', body }));
        } catch (err) {
          // the server names the field ("cloudflare.errorRate.warnPct: …", "heat.floors[2].name: …"): it is marked
          let n = /^([\w.]+)/.exec(err.message)?.[1] || '';
          while (n && !form.elements[n]) n = n.includes('.') ? n.slice(0, n.lastIndexOf('.')) : '';
          const bad = n && form.elements[n]; const one = bad instanceof RadioNodeList ? bad[0] : bad;
          if (one?.setAttribute) {
            one.setAttribute('aria-invalid', 'true'); one.focus();
            // the message in the words of the screen: "Gul ved 5xx-andel (%): skal være mellem 0 og 100"
            const label = one.dataset.label || one.closest('.field')?.querySelector('label')?.textContent.trim();
            if (label) throw new Error(`${label}: ${err.message.slice(err.message.indexOf(': ') + 2)}`);
          }
          throw err;
        }
        if (body.calendars || body.calendarDays) loadCalendar(true);
        toast(`Gemt${keepNote()}`); render();
        // a house that moved to another host has lost its token (the server deletes it): say so, and show it in the list
        if (body.familyHa) {
          loadFamilySettings();
          if (famCleared.length) toast(`Gemt – tokenet til ${famCleared.join(' og ')} er slettet, fordi adressen er ændret. Indsæt et nyt.`);
        }
      } else if (kind === 'fh-token') {
        const token = String(new FormData(form).get('token') || '').trim();
        if (!token) throw new Error('Indsæt et token først');
        await api('/api/x/familyha/token', { method: 'POST', body: { id: form.dataset.id, token } });
        toast('Token gemt – huset tjekkes'); loadFamilySettings();
      } else if (kind === 'fav-add') {
        const id = new FormData(form).get('id');
        if (id && !isFav(id)) { S.me.favorites = (await api('/api/me/favorites', { method: 'PUT', body: { favorites: [...favIds(), id] } })).favorites; render(); renderModal('udseende/forside'); toast('Tilføjet til din forside'); }
      } else if (kind === 'groups') {
        const groups = new FormData(form).get('groups').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x[0])
          .map(([id, name, accent, icon]) => ({ ...keepExtra(S.settings.groups, 'id', id, ['name', 'accent', 'icon']), id, name: name || id, accent: accent || '#7e8494', ...(icon ? { icon } : {}) }));
        S.settings = await api('/api/settings', { method: 'PUT', body: { groups } });
        toast('Grupper gemt'); render();
      }
    } catch (err) {
      const box = form.querySelector('.auth-err');
      if (box) box.innerHTML = STATUS_ICON.down + esc(err.message); else toast(err.message);
    }
    finally { if (btn) btn.disabled = false; }
  });

  // Tooltips for [data-tip] and sparklines.
  const tip = $('#tooltip');
  document.addEventListener('pointermove', (e) => {
    const sp = e.target.closest?.('svg.spark[data-spark]');
    let text = null;
    if (sp) {
      const svc = svcById(sp.dataset.spark);
      const hist = svc ? historyOf(svc) : [];
      if (hist.length) {
        const rect = sp.getBoundingClientRect();
        const i = Math.max(0, Math.min(hist.length - 1, Math.round(((e.clientX - rect.left) / rect.width) * (hist.length - 1))));
        const x = hist[i];
        text = `<b>${x.s === 'down' ? 'Nede' : `${x.ms} ms`}</b> · ${new Date(x.t).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}`;
      }
    } else {
      const el = e.target.closest?.('[data-tip]');
      if (el && !el.classList.contains('ctl-p')) text = esc(el.dataset.tip);
    }
    if (!text) { tip.hidden = true; return; }
    tip.innerHTML = text; tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.min(window.innerWidth - w - 8, Math.max(8, e.clientX - w / 2))}px`;
    tip.style.top = `${e.clientY - 40}px`;
  });
  document.addEventListener('pointerleave', () => { tip.hidden = true; });
}

async function onAction(action, el) {
  try {
    if (action === 'refresh') { el.disabled = true; await api(`/api/services/${S.openId}/refresh`, { method: 'POST' }); const svc = svcById(S.openId); if (svc?.probe === 'browser') await browserProbe(svc); await reload(); toast('Opdateret'); }
    else if (action === 'delete') { const svc = svcById(S.openId); if (!confirm(`Slet ${svc.name}?`)) return; await api(`/api/services/${S.openId}`, { method: 'DELETE' }); closeDrawer(); await reload(); toast('Slettet'); }
    else if (action === 'clear-secrets') {
      const ad = S.adapters.find((a) => a.id === svcById(S.openId).adapter);
      await api(`/api/services/${S.openId}/secrets`, { method: 'PUT', body: Object.fromEntries(ad.fields.map((f) => [f.key, ''])) });
      await reload(); renderDrawerForms(); toast('Nøgler fjernet');
    }
    else if (action === 'toggle-monitor') {
      const svc = svcById(S.openId);
      await api(`/api/services/${svc.id}`, { method: 'PUT', body: { monitor: svc.monitor === false } });
      await reload(); toast(svc.monitor === false ? `${svc.name} overvåges igen` : `${svc.name} overvåges ikke længere`);
    }
    else if (action === 'clear-login') {
      // The SSO key of these apps belongs to their login (FleetDeck's lives under API-nøgler and stays).
      await api(`/api/services/${S.openId}/secrets`, { method: 'PUT', body: { loginUser: '', loginPass: '', ...(SSO_KEY_APPS[svcById(S.openId)?.loginType] ? { ssoSecret: '' } : {}) } });
      await reload(); renderDrawerForms(); toast('Login fjernet');
    }
    else if (action === 'mp-delete') {
      if (!confirm(`Slet ${el.dataset.name}? Tokenet slettes også.`)) return;
      S.musicPeople = { ...S.musicPeople, ...(await api(`/api/music-people/${encodeURIComponent(el.dataset.id)}`, { method: 'DELETE' })) };
      toast('Slettet'); renderMusicPeople();
    }
    else if (action === 'set-reset') {
      if (!confirm(`Sæt "${el.dataset.label}" tilbage til standard?`)) return;
      const body = {};
      for (const key of el.dataset.key.split(',')) { const [a, b] = key.split('.'); if (b) (body[a] ||= {})[b] = null; else body[a] = null; }
      S.settings = await apiKeep('/api/settings', { method: 'PUT', body });
      toast(`Sat tilbage til standard${keepNote()}`); render(); renderModal(S.set.path);
    }
    else if (action === 'fh-token-clear') {
      // with only the "slettet – ny adresse" note left there is nothing to lose: it just goes
      if (!el.dataset.note && !confirm(`Fjern tokenet til ${el.dataset.name}? Huset kan så ikke tjekkes, før der er et nyt.`)) return;
      await api('/api/x/familyha/token', { method: 'POST', body: { id: el.dataset.id, token: '' } });
      toast(el.dataset.note ? 'Markeringen er fjernet' : 'Token fjernet'); loadFamilySettings();
    }
    else if (action === 'fh-unignore') {
      await api('/api/x/familyha/ignore', { method: 'POST', body: { id: el.dataset.id, type: el.dataset.t, key: el.dataset.k, label: el.dataset.l, on: false } });
      toast('Vises igen'); loadWarnLists();
    }
    else if (action === 'ct-unforget') {
      await api('/api/x/containers/unforget', { method: 'POST', body: { name: el.dataset.name } });
      toast(`Der holdes øje med ${el.dataset.name} igen`); loadWarnLists();
    }
    else if (action === 'ha-disconnect') { if (!confirm('Afbryd forbindelsen til Home Assistant?')) return; await api('/api/ha', { method: 'DELETE' }); await reload(); renderModal('ha'); }
    else if (action === 'ha-settings') openModal('ha');
    else if (action === 'upd-check') {
      const b = S.updBox || {};
      S.updBox = { ...b, kontrolrum: b.kontrolrum && { ...b.kontrolrum, checking: true } }; renderUpdBox();
      api('/api/desktop/sync', { method: 'POST' }).then((d) => { S.desktopSync = d; renderUpdBox(); }).catch(() => {});
      S.updBox = await api('/api/opdateringer/kontrolrum/check', { method: 'POST' }).catch((e) => { loadUpdBox(); throw e; });
      renderUpdBox();
    }
    else if (action === 'upd-kr-update') {
      const tag = el.dataset.tag;
      if (!confirm(`Opdatér Kontrolrum til ${tag}?\n\nVærtshjælperen på ${serverName()} henter ${tag}, bygger et nyt image og skifter containeren. Kontrolrum er væk et halvt minuts tid. Går noget galt, kører den hidtidige version videre.`)) return;
      S.updBox = await api('/api/opdateringer/kontrolrum/update', { method: 'POST', body: { tag } }); renderUpdBox(); toast(`Anmodning om ${tag} sendt`);
    }
    else if (action === 'upd-kr-cancel') { S.updBox = await api('/api/opdateringer/kontrolrum/cancel', { method: 'POST' }); renderUpdBox(); }
    else if (action === 'desktop-sync-now') {
      S.desktopSync = { ...(S.desktopSync || {}), checking: true }; renderDesktopSync();
      S.desktopSync = await api('/api/desktop/sync', { method: 'POST' }).catch((e) => { S.desktopSync.checking = false; throw e; });
      renderDesktopSync();
      toast(S.desktopSync.error ? 'GitHub-tjek fejlede' : S.desktopSync.checking ? 'Henter fra GitHub…' : S.desktopSync.message || 'Tjekket');
    }
    else if (action === 'logout') { await fetch('/api/auth/logout', { method: 'POST' }); location.reload(); }
    else if (action === 'pk-add') {
      try { await passkeyRegister(); toast('Face ID er klar – næste gang kan du logge ind med det'); }
      catch (e) { toast(e.name === 'NotAllowedError' ? 'Face ID blev afbrudt' : e.name === 'InvalidStateError' ? 'Denne telefon har allerede en nøgle' : e.message); }
      renderPasskeys();
    }
    else if (action === 'pk-del') { if (!confirm('Fjern Face ID-nøglen?')) return; await api('/api/me/passkeys', { method: 'DELETE', body: { id: el.dataset.id } }); renderPasskeys(); }
    else if (action === 'logout-all') { if (!confirm('Log ud på alle dine enheder, også denne?')) return; await api('/api/me/logout-all', { method: 'POST' }); location.reload(); }
    else if (action === 'device-new') renderDeviceForm();
    else if (action === 'apikey-new') renderApiKeyForm();
    else if (action === 'apikeys-back') loadApiKeys();
    else if (action === 'apikey-del') { if (!confirm(`Slet nøglen "${el.dataset.name}"?\n\nProgrammet, der bruger den, mister adgangen med det samme. De andre nøgler virker som før.`)) return; await api(`/api/apikeys/${el.dataset.id}`, { method: 'DELETE' }); toast('Nøglen er slettet'); loadApiKeys(); }
    else if (action === 'apikey-copy') { const v = $('#akToken')?.value || ''; await navigator.clipboard.writeText(v).then(() => toast('Nøglen er kopieret'), () => { $('#akToken')?.select(); toast('Markér og kopiér nøglen i feltet'); }); }
    else if (action === 'devices-back') loadDevices(S.devMine);
    else if (action === 'device-revoke') { if (!confirm(`Tilbagekald ${el.dataset.name}? Enheden kan ikke bruge nøglen igen.`)) return; await api(`/api/devices/${el.dataset.id}`, { method: 'DELETE' }); toast('Enheden er tilbagekaldt'); loadDevices(S.devMine); }
    else if (action === 'device-copy') { await navigator.clipboard.writeText(el.dataset.v).then(() => toast('Nøglen er kopieret'), () => toast('Markér og kopiér nøglen i feltet')); }
    else if (action === 'user-new') renderUserForm(null);
    else if (action === 'user-edit') renderUserForm(el.dataset.id);
    else if (action === 'users-back') loadUsers();
    else if (action === 'user-logout') { await api(`/api/users/${el.dataset.id}/logout`, { method: 'POST' }); toast('Logget ud på alle enheder'); loadUsers(el.dataset.id); }
    else if (action === 'user-delete') { const u = S.users.find((x) => x.id === el.dataset.id); if (!confirm(`Slet ${u.name}?`)) return; await api(`/api/users/${u.id}`, { method: 'DELETE' }); toast('Bruger slettet'); loadUsers(); }
    else if (action === 'toggle-theme') $('#themeBtn').click();
    else if (action === 'add-service') { S.sa.sel = 'new'; if (S.view !== 'home' && S.view !== 'problems' && groupsList().some((g) => g.id === S.view)) S.sa.group = S.view; openModal('services'); }
    else if (action === 'sa-from-drawer') { S.sa.armed = false; closeDrawer(); openModal(`tjenester/tjenester/${el.dataset.id}${el.dataset.seg ? `/${el.dataset.seg}` : ''}`); }
    else if (action === 'tm-toggle') {
      const svc = svcById(el.dataset.id); if (!svc) return;
      el.disabled = true;
      const on = !(svc.navLinkSet ?? svc.navLink);
      await api(`/api/services/${svc.id}`, { method: 'PUT', body: { navLink: on } });
      if (on) await api('/api/services/nav-order', { method: 'PUT', body: { ids: [...saTop().map((s) => s.id).filter((x) => x !== svc.id), svc.id] } });
      await reload(); saRefresh(['strip']); toast(on ? `${svc.name} er i topmenuen` : `${svc.name} er taget ud af topmenuen`);
    }
    else if (action === 'fav-remove' || action === 'fav-move') {
      const ids = favIds(); const i = ids.indexOf(el.dataset.id); if (i < 0) return;
      if (action === 'fav-remove') ids.splice(i, 1);
      else { const j = i + Number(el.dataset.dir); if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; }
      S.me.favorites = (await api('/api/me/favorites', { method: 'PUT', body: { favorites: ids } })).favorites;
      render(); renderModal('udseende/forside');
      if (action === 'fav-move') $(`#modalBody [data-action=fav-move][data-id="${CSS.escape(el.dataset.id)}"][data-dir="${el.dataset.dir}"]:not([disabled])`)?.focus();
    }
    else if (action === 'cal-showall') { S.calHidden = new Set(); try { localStorage.setItem('kr-cal-hidden', '[]'); } catch { /* private mode */ } loadCalendar(true); toast('Alle kalendere vises igen'); renderModal('konto/skaerm'); }
    else if (action.startsWith('sa-')) await saAction(action, el);
    else if (action === 'filter-problems') setView('problems');
  } catch (err) { toast(err.message); if (el) el.disabled = false; }
}

// ---------- data flow ----------
// A new Kontrolrum version on the server is loaded by itself: at once when the app is in the background, otherwise
// after a minute without touches (not while a dialog, an input or an app inside Kontrolrum is in use).
const verState = { loaded: null, fresh: false, touched: Date.now() };
function noteVersion(v) {
  if (!v) return;
  if (!verState.loaded) verState.loaded = v;
  else if (v !== verState.loaded) verState.fresh = true;
}
function maybeLoadNew() {
  if (!verState.fresh) return;
  const busy = !$('#modal')?.hidden || S.app || document.activeElement?.matches?.('input, textarea, select');
  if (document.hidden || (!busy && Date.now() - verState.touched > 60_000)) location.reload();
}
['pointerdown', 'keydown'].forEach((t) => document.addEventListener(t, () => { verState.touched = Date.now(); }, { passive: true }));
document.addEventListener('visibilitychange', maybeLoadNew);
setInterval(async () => {
  try { noteVersion((await (await fetch('/healthz', { cache: 'no-store' })).json()).version); } catch { /* offline */ }
  maybeLoadNew();
}, 120_000);
setInterval(maybeLoadNew, 15_000);

async function reload() {
  const b = await api('/api/bootstrap');
  Object.assign(S, { settings: b.settings, services: b.services, adapters: b.adapters, me: b.me, version: b.version, githubToken: b.githubToken });
  noteVersion(b.version);
  const ub = $('#userBtn'); ub.hidden = false; ub.title = `${b.me.name} – Min konto`;
  ub.innerHTML = `<span class="av">${esc(initials(b.me.name))}</span><span class="nm">${esc(b.me.name)}</span>`;
  const mub = $('#mUserBtn'); mub.hidden = false; mub.title = ub.title; mub.innerHTML = ub.innerHTML;
  S.ha = { status: b.ha.status, states: b.ha.states, counts: b.ha.counts, links: b.ha.links, cams: b.ha.cams || [], ma: b.ha.ma || [] };
  S.updates = b.updates || null;
  S.desktopSync = b.desktopSync || null;
  S.pages = b.pages || {};
  S.localSetup = b.localSetup || null;
  render();
  // a fresh install opens the first-run setup at once (administrators)
  if (S.localSetup?.kind === 'first-run' && isAdminUser() && !sessionStorage.getItem('kr-setup-shown')) { sessionStorage.setItem('kr-setup-shown', '1'); setTimeout(() => goSettings('system/installation'), 0); }
  preloadEvents();
  preloadStatus();
}

// The live stream. EventSource reconnects by itself only after a clean drop: a reconnect answered with anything but 200
// (session expired, locked, Cloudflare 502/530) closes it for good, and after sleep or a network change (home ↔ away)
// the connection can stay half-open and silent while the window is still visible. The server sends "ping" every 25 s;
// the watchdog below reconnects (and onopen re-syncs) when the stream is closed, silent for 70 s, or the machine slept.
let stream = null, streamBeat = 0, streamTick = Date.now(), streamOff = false;
function ensureStream() { if (started && (!stream || streamOff || stream.readyState === 2)) connectStream(); }
setInterval(() => {
  const now = Date.now(), slept = now - streamTick > 30_000;
  streamTick = now;
  if (!stream || streamOff || document.hidden) return;
  if (stream.readyState === 2 || slept || now - streamBeat > 70_000) connectStream();
}, 10_000);
window.addEventListener('online', () => { if (stream && !streamOff) connectStream(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { streamTick = Date.now(); if (stream && !streamOff && stream.readyState === 2) connectStream(); } });

function connectStream() {
  if (stream) try { stream.close(); } catch { /* already closed */ }
  streamOff = false;
  streamBeat = Date.now();
  const es = stream = new EventSource('/api/stream');
  const beat = () => { streamBeat = Date.now(); };
  const add = es.addEventListener.bind(es);
  es.addEventListener = (name, fn) => add(name, (e) => { beat(); fn(e); });
  es.addEventListener('ping', () => {});
  es.addEventListener('services', (e) => { S.services = JSON.parse(e.data); render(); saLive(); });
  es.addEventListener('settings', (e) => { S.settings = JSON.parse(e.data); render(); });
  es.addEventListener('ha-status', (e) => { S.ha.status = JSON.parse(e.data); render(); });
  es.addEventListener('ha-full', (e) => { const d = JSON.parse(e.data); S.ha.states = d.states; S.ha.links = d.links; S.ha.cams = d.cams || []; S.ha.ma = d.ma || []; musicPage?.refresh(); render(); });
  es.addEventListener('ha-counts', (e) => { S.ha.counts = JSON.parse(e.data); render(); });
  es.addEventListener('updates', (e) => { S.updates = JSON.parse(e.data); render(); });
  es.addEventListener('desktop-sync', (e) => { S.desktopSync = JSON.parse(e.data); renderDesktopSync(); });
  es.addEventListener('opdateringer', (e) => { S.updBox = JSON.parse(e.data); S.desktopSync = S.updBox.desktop; renderUpdBox(); });
  es.addEventListener('kr-event', (e) => toolEvent(JSON.parse(e.data)));
  es.addEventListener('doorbell', (e) => doorbell(JSON.parse(e.data)));
  es.addEventListener('ha-delta', (e) => {
    const d = JSON.parse(e.data);
    for (const [k, v] of Object.entries(d)) { if (v) S.ha.states[k] = v; else delete S.ha.states[k]; }
    render();
  });
  es.addEventListener('reload', () => reload().catch(() => {}));
  es.addEventListener('logout', () => { streamOff = true; es.close(); showAuth('login', 'Du er blevet logget ud'); });
  es.onerror = () => { /* EventSource reconnects by itself */ };
  // Re-sync after the stream drops (server restart, sleep).
  es.onopen = () => { beat(); if (connectStream.opened) reload().catch(() => {}); connectStream.opened = true; };
}

let started = false;
async function startApp() {
  hideAuth();
  await reload();
  if (started) { ensureStream(); if (readHash().app) applyHash(); else render(); return; }
  started = true;
  afterStart();
}

async function boot() {
  bind();
  tickClock(); setInterval(tickClock, 1000);
  const me = await fetch('/api/me').then((r) => r.json());
  if (me.setupRequired) return showAuth('setup');
  if (!me.user) return showAuth('login');
  if (me.locked) { S.me = me.user; return showLock({ boot: true }); }
  await startApp();
}

async function afterStart() {
  S.icons = await fetch('/api/icons').then((r) => r.json()).catch(() => []);
  connectStream();
  runBrowserProbes(); setInterval(runBrowserProbes, 60_000);
  setInterval(render, 30_000); // keep "x min siden" fresh
  loadCalendar(true); setInterval(() => loadCalendar(), 5 * 60_000);
  loadWeather(); setInterval(loadWeather, 10 * 60_000);
  $('#agenda').addEventListener('click', openCalendar);
  $('#heroCam').addEventListener('click', (e) => {
    openCams();
  });
  $('#heroCam2').addEventListener('click', openCams);
  $('#heroCam2').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCams(); } });
  $('#heroCam').addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.id === 'heroCam') { e.preventDefault(); openCams(); } });
  const params = new URLSearchParams(location.search);
  if (params.get('ha') === 'ok') { toast('Forbundet til Home Assistant'); history.replaceState(null, '', '/'); }
  if (params.get('ha') === 'fejl') { toast(params.get('msg') || 'Login fejlede'); history.replaceState(null, '', '/'); }
  applyHash();
  window.addEventListener('popstate', applyHash);
}

// ====================================================================================================================
// Tool pages (server/extras.js): Hændelser, Containere, Kamera-hændelser, Energi, Forlad huset, Hvad skal vi se,
// Backup, Spørg huset. One container (#toolView), one state object per page, refreshed while the page is open.
// ====================================================================================================================
const TI = {
  events: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h7"/><circle cx="18" cy="16.5" r="3.5"/><path d="M18 15v1.6l1 .9"/></svg>',
  box: '<svg viewBox="0 0 24 24"><path d="M12 3 3.5 7.5v9L12 21l8.5-4.5v-9L12 3Z"/><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9"/></svg>',
  cam: '<svg viewBox="0 0 24 24"><rect x="2.5" y="6" width="14" height="12" rx="2.5"/><path d="m16.5 10.5 5-3v9l-5-3"/></svg>',
  flame: '<svg viewBox="0 0 24 24"><path d="M12 22c4 0 7-2.8 7-7 0-3.5-2.3-6-4.2-8.2-.6 2.3-1.8 3.6-3.3 4.2.4-3.2-.8-6.3-3.5-9-.3 4-4 6.6-4 11.4C4 18.6 7.4 22 12 22Z"/></svg>',
  door: '<svg viewBox="0 0 24 24"><path d="M13 3H6v18h7M13 3l6 2v14l-6 2V3Z"/><path d="M10 12h.01"/></svg>',
  backup: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4V5Z"/><path d="M8 9.5h8M8 12.5h5"/></svg>',
  scene: '<svg viewBox="0 0 24 24"><path d="M12 3v2M5.6 5.6 7 7M3 12h2M19 12h2M17 7l1.4-1.4"/><path d="M8 15a4 4 0 1 1 8 0v2H8v-2ZM9 20h6"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>',
  light: '<svg viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3Z"/></svg>',
  tv: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8"/></svg>',
  garage: '<svg viewBox="0 0 24 24"><path d="M3 10 12 4l9 6v10H3V10Z"/><path d="M7 20v-7h10v7M7 16h10"/></svg>',
  window: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M12 3v18M4 12h16"/></svg>',
  send: '<svg viewBox="0 0 24 24"><path d="M4 12 20 4l-5 16-3-7-8-1Z"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  homes: '<svg viewBox="0 0 24 24"><path d="M2.5 11 8 6.5l5.5 4.5V20h-11v-9Z"/><path d="M13.5 9.5 17 6.5l4.5 3.8V20h-8M6 20v-4h4v4"/></svg>',
  pulse: '<svg viewBox="0 0 24 24"><path d="M3 12h4l2.5-6 4 12 2.5-6h5"/></svg>',
};
const TOOL_PAGES = [
  ['events', 'Hændelser', TI.events, '#8b5cf6'],
  ['containers', 'Containere', TI.box, '#0ea5e9'],
  ['cameras', 'Kamera-hændelser', TI.cam, '#ef4444'],
  ['energy', 'Energi', I.bolt, '#f59e0b'],
  ['leave', 'Forlad huset', TI.door, '#10b981'],
  ['styring', 'Styring', TI.light, '#eab308'],
  ['heat', 'Varme', TI.flame, '#f97316'],
  ['watch', 'Hvad skal vi se', I.play, '#ec4899'],
  ['backup', 'Backup', TI.backup, '#64748b'],
  ['health', 'Sundhed', TI.pulse, '#22c55e'],
  ['familyha', 'Familie-HA', TI.homes, '#0d9488'],
  ['ask', 'Spørg huset', TI.chat, '#6366f1'],
];
const FAMILY_TOOLS = ['cameras', 'leave', 'watch', 'energy', 'heat', 'styring'];
const isFamily = () => S.me?.mode === 'family' && !isAdminUser();
const toolShown = (k) => !!S.pages?.[k] && (!isFamily() || FAMILY_TOOLS.includes(k));
const isTool = (v) => TOOL_PAGES.some(([k]) => k === v);
const toolMeta = (v) => TOOL_PAGES.find(([k]) => k === v);
const PG = {}; // view -> { data, at, err, loading }
const LEVEL_IC = (lvl) => STATUS_ICON[lvl === 'critical' ? 'down' : lvl === 'warning' ? 'warn' : lvl === 'good' ? 'up' : 'unknown'];
const krf = (n, d = 2) => (n == null || isNaN(n) ? '–' : Number(n).toLocaleString('da-DK', { minimumFractionDigits: d, maximumFractionDigits: d }));
const tm = (t) => new Date(t).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
const pgDayLabel = (t) => {
  const d = new Date(t); const today = new Date(); const y = new Date(Date.now() - 86400e3);
  if (d.toDateString() === today.toDateString()) return 'I dag';
  if (d.toDateString() === y.toDateString()) return 'I går';
  return d.toLocaleDateString('da-DK', { weekday: 'long', day: 'numeric', month: 'long' });
};
const agoLong = (t) => {
  if (!t) return 'ukendt';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'lige nu'; if (m < 60) return `${m} min siden`;
  const h = Math.round(m / 60); if (h < 48) return `${h} t siden`;
  return `${Math.round(h / 24)} dage siden`;
};

async function pgLoad(view, path, maxAge = 30_000, force = false) {
  const p = (PG[view] ||= {});
  if (p.loading || (!force && p.data && Date.now() - p.at < maxAge)) return;
  // After an error, wait before trying again: every render calls pgLoad while there is no data, which otherwise
  // became a request storm (~200/s) when the backend failed or the network was gone after sleep.
  if (!force && p.err && Date.now() - p.errAt < 15_000) return;
  p.loading = true;
  try { p.data = await api(path); p.err = null; p.at = Date.now(); }
  catch (e) {
    p.err = e.message; p.errAt = Date.now();
    setTimeout(() => { if (S.view === view && !p.data) renderTool(); }, 15_500);
  } finally { p.loading = false; }
  if (X.pgUpdate) X.pgUpdate(view);
  if (S.view === view) renderTool();
}
function toolHead(view, meta = '', actions = '') {
  const [, label, icon, accent] = toolMeta(view);
  if (X.pageHead) return X.pageHead({ view, title: label, icon, accent, meta, actions });
  return `<div class="list-head"><h2><span class="cat-ic" style="--g-accent:${accent}">${icon}</span>${esc(label)}</h2><span class="meta">${meta}</span><span class="spacer"></span>${actions}</div>`;
}
const pgWait = (view) => (PG[view]?.err ? `<p class="empty">Kunne ikke hente: ${esc(PG[view].err)}</p>` : '<p class="empty">Henter…</p>');

function renderTool() {
  const box = $('#toolView');
  if (!box || box.hidden || !isTool(S.view)) return;
  const fn = { events: pgEvents, containers: pgContainers, cameras: pgCameras, energy: pgEnergy, leave: pgLeave, heat: pgHeat, styring: pgHome, watch: pgWatch, backup: pgBackup, ask: pgAsk, health: pgHealth, familyha: pgFamilyHa }[S.view];
  let html;
  if (X.tool) { box.dataset.page = S.view; html = X.tool(S.view, fn, box); } else html = fn();
  if (html != null) setHtml(box, html);
  if (S.view === 'ask') askAfterRender();
  if (X.toolDone) X.toolDone(S.view, box);
}
// Refresh the open page now and then.
setInterval(() => {
  if (!isTool(S.view) || document.hidden) return;
  ({ containers: () => pgLoad('containers', '/api/x/containers', 14_000), leave: () => pgLoad('leave', '/api/x/leave', 20_000),
    heat: () => pgLoad('heat', '/api/x/heat', 10_000), styring: () => pgLoad('styring', '/api/x/home', 8_000),
    energy: () => pgLoad('energy', '/api/x/energy', 60_000), backup: () => pgLoad('backup', '/api/x/backups', 120_000),
    watch: () => pgLoad('watch', '/api/x/watch', 120_000), health: () => pgLoad('health', '/api/x/health', 60_000),
    familyha: () => pgLoad('familyha', '/api/x/familyha', 60_000) }[S.view] || (() => {}))();
}, 5000);
// Sundhed and Familie-HA keep their red/yellow count in the menu, also while another page is open (both are cached on
// the server, so this costs the remote HAs nothing).
async function preloadStatus() {
  for (const [k, path] of [['health', '/api/x/health'], ['familyha', '/api/x/familyha']]) if (toolShown(k)) await pgLoad(k, path, 4 * 60_000);
  renderNav();
}
setInterval(() => { if (!document.hidden) preloadStatus(); }, 5 * 60_000);

// ---------- Hændelser ----------
const EV_KINDS = [['', 'Alle'], ['service', 'Tjenester'], ['container', 'Containere'], ['ha', 'Home Assistant'], ['health', 'Sundhed'], ['familyha', 'Familie-HA'], ['update', 'Opdateringer'], ['car', 'Bil'], ['alarm', 'Alarm'], ['backup', 'Backup'], ['camera', 'Kamera'], ['scene', 'Scener'], ['media', 'Medier'], ['device', 'Enheder']];
const evState = { kind: '', q: '' };
function eventsLoaded() { return PG.events?.data?.events; }
function pgEvents() {
  if (!eventsLoaded()) { pgLoad('events', '/api/x/events?limit=1500', 0); return toolHead('events') + pgWait('events'); }
  const q = evState.q.toLowerCase();
  const all = PG.events.data.events;
  // "Alle" leaves the camera detections out (they have their own page); the Kamera chip shows them.
  const list = all.filter((e) => (evState.kind ? e.kind === evState.kind : e.kind !== 'camera') && (!q || `${e.text} ${typeof e.detail === 'string' ? e.detail : ''}`.toLowerCase().includes(q))).slice(-500).reverse();
  const day0 = new Date(); day0.setHours(0, 0, 0, 0);
  const today = all.filter((e) => e.t >= day0.getTime() && e.kind !== 'camera');
  const downs = today.filter((e) => e.kind === 'service' && e.level === 'critical').length;
  let lastDay = '';
  const rows = list.map((e) => {
    const d = pgDayLabel(e.t); const head = d !== lastDay ? `<div class="ev-day">${esc(d)}</div>` : ''; lastDay = d;
    const svc = e.svc && svcById(e.svc);
    return `${head}<div class="ev-row lvl-${esc(e.level)}" ${svc ? `data-info="${esc(e.svc)}"` : e.kind === 'camera' && e.cam ? `data-pg-cam="${esc(e.cam)}"` : ''}>
      <span class="ev-t">${tm(e.t)}</span><span class="ev-ic">${LEVEL_IC(e.level)}</span>
      <span class="ev-txt"><b>${esc(e.text)}</b>${e.detail && typeof e.detail === 'string' ? `<small>${esc(e.detail)}</small>` : ''}</span>
      <span class="ev-kind">${esc((EV_KINDS.find(([k]) => k === e.kind) || [, e.kind])[1])}</span></div>`;
  }).join('');
  evSeen(); // looking at the page = seen
  if (!evState.digest || Date.now() - evState.digestAt > 120_000) { evState.digestAt = Date.now(); api('/api/x/digest').then((r) => { evState.digest = r.text; if (S.view === 'events') renderTool(); }).catch(() => {}); }
  return `${toolHead('events', `${today.length} i dag${downs ? ` · ${downs} udfald` : ''}`)}
    ${evState.digest ? `<div class="ev-digest"><b>Status lige nu</b>${evState.digest.split('\n').map((l) => `<span>${esc(l)}</span>`).join('')}</div>` : ''}
    <div class="pg-filters">${EV_KINDS.map(([k, l]) => `<button class="chip ${evState.kind === k ? 'on' : ''}" data-pg-evkind="${k}">${l}</button>`).join('')}
      <input class="pg-search" type="search" placeholder="Søg i hændelser…" value="${esc(evState.q)}" data-pg-evq></div>
    <div class="ev-list">${rows || '<p class="empty">Ingen hændelser endnu. De kommer, når noget sker: en tjeneste går ned, en container stopper, en opdatering installeres …</p>'}</div>`;
}

// ---------- Containere ----------
function pgContainers() {
  const p = PG.containers;
  if (!p?.data) { pgLoad('containers', '/api/x/containers', 0); return toolHead('containers') + pgWait('containers'); }
  const list = p.data.containers;
  const known = Object.entries(p.data.known || {});
  const missing = known.filter(([, k]) => k.missing).map(([n, k]) => ({ name: n, since: k.missing }));
  const stopped = known.filter(([, k]) => k.stopped).map(([n, k]) => ({ name: n, since: k.stopped }));
  // One line per container: when it stopped/went, Start (stopped ones) and Glem (stop warning about it).
  const ctLine = (m, start) => `<div class="pg-alert-line"><span>${esc(m.name)} · ${agoLong(m.since)}</span>${isAdminUser() ? `${start ? `<button class="btn primary" data-pg-ct="start" data-name="${esc(m.name)}">Start</button>` : ''}<button class="btn ghost" data-pg-ctforget="${esc(m.name)}" data-tip="Stop advarslen – den er stoppet eller fjernet med vilje">Glem</button>` : ''}</div>`;
  // Glances shows a container with a health check as healthy/unhealthy/starting instead of running.
  const isOn = (c) => /^(running|healthy|unhealthy|starting)$/i.test(c.status || '');
  const running = list.filter(isOn).length;
  const maxMem = Math.max(1, ...list.map((c) => c.mem || 0));
  const gb = (b) => (b == null ? '–' : (b / 1e9).toLocaleString('da-DK', { maximumFractionDigits: b > 1e10 ? 0 : 2 }));
  const totalCpu = list.reduce((a, c) => a + (c.cpu || 0), 0); const totalMem = list.reduce((a, c) => a + (c.mem || 0), 0);
  const rows = list.map((c) => {
    const on = isOn(c);
    const cpuPct = Math.min(100, c.cpu || 0);
    return `<div class="ct-row ${on ? '' : 'off'}">
      <div class="ct-name"><b>${esc(c.name)}</b><small>${esc(String(c.image || '').replace(/^.*\//, ''))}</small></div>
      <span class="chip ${on && !/unhealthy/i.test(c.status) ? 'good' : 'warn'}">${on ? `${/unhealthy/i.test(c.status) ? 'Usund' : 'Kører'}${c.uptime ? ` · ${esc(c.uptime)}` : ''}` : esc(c.status)}</span>
      <div class="ct-meter" data-tip="CPU ${nf(c.cpu, 1)} % (af én kerne)"><span>CPU</span><div class="meter"><i style="width:${cpuPct}%"></i></div><b>${nf(c.cpu, 1)} %</b></div>
      <div class="ct-meter" data-tip="RAM ${gb(c.mem)} GB (bjælken er i forhold til den største container)"><span>RAM</span><div class="meter"><i style="width:${Math.min(100, ((c.mem || 0) / maxMem) * 100)}%"></i></div><b>${gb(c.mem)} GB</b></div>
      <div class="ct-act">${c.svc ? `<button class="btn ghost" data-info="${esc(c.svc)}">Kort</button>` : ''}
        ${isAdminUser() && c.switch && !/^kontrolrum$/i.test(c.name) ? (on
    ? `<button class="btn" data-pg-ct="restart" data-name="${esc(c.name)}">Genstart</button><button class="btn danger" data-pg-ct="stop" data-name="${esc(c.name)}">Stop</button>`
    : `<button class="btn primary" data-pg-ct="start" data-name="${esc(c.name)}">Start</button>`) : ''}</div></div>`;
  }).join('');
  return `${toolHead('containers', `${running} af ${list.length} kører · CPU ${nf(totalCpu, 0)} % · RAM ${gb(totalMem)} GB`, `<button class="btn" data-pg-reload="containers">${I.refresh}Opdater</button>`)}
    ${missing.length ? `<div class="pg-alert crit">${STATUS_ICON.down}<div><b>Findes ikke længere på Unraid</b><small>Slettet i Docker-fanen eller ikke genoprettet efter en opdatering. Den kan oprettes igen fra Unraids skabelon.</small>${missing.map((m) => ctLine(m, false)).join('')}</div></div>` : ''}
    ${stopped.length ? `<div class="pg-alert warn">${STATUS_ICON.warn}<div><b>Stoppet</b><small>Findes stadig på Unraid, men kører ikke.</small>${stopped.map((m) => ctLine(m, true)).join('')}</div></div>` : ''}
    <div class="ct-list">${rows}</div>
    <p class="upd-foot">Data fra Glances på ${esc(serverName())}. Start, stop og genstart går gennem Unraid-integrationen i Home Assistant. Kontrolrum kan ikke stoppe sig selv herfra.</p>`;
}

// ---------- Kamera-hændelser ----------
const camFilter = { cam: '', det: '' };
const DET_LABEL = { person_detected: 'Person', vehicle_detected: 'Køretøj', animal_detected: 'Dyr', package_detected: 'Pakke', doorbell: 'Ringeklokke' };
function pgCameras() {
  if (!PG.cameras?.data) { pgLoad('cameras', '/api/x/events?kind=camera&limit=500', 0); return toolHead('cameras') + pgWait('cameras'); }
  const all = PG.cameras.data.events.slice().reverse();
  const list = all.filter((e) => (!camFilter.cam || e.cam === camFilter.cam) && (!camFilter.det || e.det === camFilter.det));
  const cams = [...new Set(all.map((e) => e.cam))];
  const camName = (b) => (S.ha.cams || []).find((c) => c.base === b)?.name || b;
  const day0 = new Date(); day0.setHours(0, 0, 0, 0);
  const todayN = all.filter((e) => e.t >= day0.getTime()).length;
  let lastDay = '';
  const tiles = list.slice(0, 240).map((e) => {
    const d = pgDayLabel(e.t); const head = d !== lastDay ? `<div class="ce-day">${esc(d)}</div>` : ''; lastDay = d;
    return `${head}<button class="ce-tile det-${esc(e.det)}" data-pg-cam="${esc(e.cam)}">
      <span class="ce-img">${e.img ? `<img src="/api/x/camimg/${esc(e.img)}" alt="" loading="lazy">` : TI.cam}</span>
      <span class="ce-cap"><b>${esc(DET_LABEL[e.det] || e.det)}</b> · ${esc(camName(e.cam))}<small>${tm(e.t)}</small></span></button>`;
  }).join('');
  return `${toolHead('cameras', `${todayN} i dag`, `<button class="btn" data-pg-reload="cameras">${I.refresh}Opdater</button>`)}
    <div class="pg-filters">
      <button class="chip ${!camFilter.det ? 'on' : ''}" data-pg-det="">Alle</button>${Object.entries(DET_LABEL).map(([k, l]) => `<button class="chip ${camFilter.det === k ? 'on' : ''}" data-pg-det="${k}">${l}</button>`).join('')}
      <select class="pg-select" data-pg-camsel><option value="">Alle kameraer</option>${cams.map((c) => `<option value="${esc(c)}" ${camFilter.cam === c ? 'selected' : ''}>${esc(camName(c))}</option>`).join('')}</select></div>
    <div class="ce-grid">${tiles || '<p class="empty">Ingen registreringer endnu. Personer, dyr, pakker og ringeklokken logges med et billede (køretøjer kun fra de valgte kameraer).</p>'}</div>`;
}

// ---------- Energi ----------
const EN_IC = { bolt: I.bolt, car: '<svg viewBox="0 0 24 24"><path d="M5 16h14M6 16l1.5-5h9L18 16M7 16v2M17 16v2"/><circle cx="8" cy="13.5" r=".5"/><circle cx="16" cy="13.5" r=".5"/></svg>', fan: I.fan || TI.box, water: '<svg viewBox="0 0 24 24"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z"/></svg>', fire: '<svg viewBox="0 0 24 24"><path d="M12 21a6 6 0 0 0 6-6c0-4-3-6-4-9-2 2-2 4-2 5-1-1-2-2-2-4-2 2-4 5-4 8a6 6 0 0 0 6 6Z"/></svg>' };
function energyChart(c) {
  if (X.energyChart) return X.energyChart(c);
  const H = 150; const max = Math.max(0.05, ...c.today.map((v) => v || 0), ...c.yesterday.map((v) => v || 0)) * 1.1;
  const nowH = new Date().getHours();
  const cols = Array.from({ length: 24 }, (_, h) => {
    const y = c.yesterday[h]; const t = h <= nowH ? c.today[h] : null;
    const bar = (v, cls) => `<i class="${cls}" style="height:${v == null ? 0 : Math.max(1.5, (v / max) * H)}px"></i>`;
    return `<div class="en-col" data-tip="kl. ${String(h).padStart(2, '0')}: i dag ${t == null ? '–' : nf(t, 2) + ' kWh'} · i går ${y == null ? '–' : nf(y, 2) + ' kWh'}">
      <div class="en-bars">${bar(y, 'y')}${bar(t, 't')}</div><span>${h % 3 === 0 ? String(h).padStart(2, '0') : ''}</span></div>`;
  }).join('');
  return `<div class="en-chart"><div class="en-legend"><span><i class="t"></i>I dag</span><span><i class="y"></i>I går</span></div><div class="en-cols" style="--h:${H}px">${cols}</div></div>`;
}
function pgEnergy() {
  const p = PG.energy;
  if (!p?.data) { pgLoad('energy', '/api/x/energy', 0); return toolHead('energy') + pgWait('energy'); }
  const d = p.data; const c = d.curve;
  const kpi = (k, v, s = '') => `<div class="pz-kpi"><div class="k">${k}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;
  const diff = c && !c.error ? c.todaySoFar - c.yesterdaySame : null;
  const groups = d.groups.map((g) => {
    const per = g.kind === 'per';
    const hasToday = g.rows.some((r) => r.today != null); const hasMonth = g.rows.some((r) => r.month != null); const hasTotal = g.rows.some((r) => r.total != null);
    const sumMonth = g.rows.reduce((a, r) => a + (r.month || 0), 0);
    return `<section class="en-group"><h3>${esc(g.title)}${hasMonth && g.rows.length > 1 ? `<span>${krf(sumMonth, 0)} kr denne måned</span>` : ''}</h3>
      <table class="en-table"><thead><tr><th></th>${per ? '<th>Pr. kørsel</th>' : `${hasToday ? '<th>I dag</th>' : ''}${hasMonth ? '<th>Denne måned</th>' : ''}${hasTotal ? '<th>I alt</th>' : ''}`}</tr></thead>
      <tbody>${g.rows.map((r) => `<tr><td><span class="en-ic">${EN_IC[r.icon] || ''}</span>${esc(r.name)}</td>${per ? `<td>${krf(r.per)} kr</td>` : `${hasToday ? `<td>${r.today == null ? '–' : `${krf(r.today)} kr`}</td>` : ''}${hasMonth ? `<td>${r.month == null ? '–' : `${krf(r.month, r.month > 100 ? 0 : 2)} kr`}</td>` : ''}${hasTotal ? `<td>${r.total == null ? '–' : `${krf(r.total, 0)} kr`}</td>` : ''}`}</tr>`).join('')}</tbody></table></section>`;
  }).join('');
  return `${toolHead('energy', 'kr og kWh fra Home Assistant', `<button class="btn" data-price>${I.bolt}Elpris</button>`)}
    <div class="pz-kpis">
      ${c && !c.error ? kpi('Husets strøm i dag', `${nf(c.todaySoFar, 1)}<small>kWh</small>`, `${diff >= 0 ? '↑' : '↓'} ${nf(Math.abs(diff), 1)} kWh mod i går til samme tid`) : ''}
      ${c && !c.error ? kpi('Hele i går', `${nf(c.yesterdayTotal, 1)}<small>kWh</small>`) : ''}
      ${d.houseMonth != null ? kpi('Strøm denne måned', `${nf(d.houseMonth, 0)}<small>kWh</small>`) : ''}
      ${ent(S.settings.overview.price) ? kpi('Elpris nu', `${krf(num(S.settings.overview.price))}<small>kr/kWh</small>`) : ''}
    </div>
    ${c && !c.error ? energyChart(c) : c?.error ? `<p class="tile-note">Kurven kunne ikke hentes: ${esc(c.error)}</p>` : ''}
    <div class="en-groups">${groups}</div>
    <p class="upd-foot">Sensorerne vælges under <button class="linkish" type="button" data-settings="hjemmet/energi">Indstillinger › Energi og elpris ›</button></p>`;
}

// ---------- Forlad huset ----------
function pgLeave() {
  const p = PG.leave;
  if (!p?.data) { pgLoad('leave', '/api/x/leave', 0); return toolHead('leave') + pgWait('leave'); }
  return pgLeaveBody(p);
}

// Phones: dots under the swipeable weather/agenda/camera row, so it is clear there is more and where you are.
(() => {
  const row = document.querySelector('.hero-cards'); const dots = document.getElementById('heroDots');
  if (!row || !dots) return;
  const cards = () => [...row.children].filter((c) => !c.hidden && c.offsetParent !== null);
  const update = () => {
    const list = cards(); const scrollable = row.scrollWidth > row.clientWidth + 4;
    if (!scrollable || list.length < 2) { if (dots.childElementCount) dots.innerHTML = ''; return; }
    const step = list[1].offsetLeft - list[0].offsetLeft || 1;
    const at = Math.min(list.length - 1, Math.round(row.scrollLeft / step));
    if (dots.childElementCount !== list.length) dots.innerHTML = list.map(() => '<i></i>').join('');
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i === at));
  };
  row.addEventListener('scroll', update, { passive: true });
  new MutationObserver(update).observe(row, { attributes: true, attributeFilter: ['hidden'], subtree: true, childList: true });
  addEventListener('resize', update);
  setTimeout(update, 1500);
})();

// ---------- Varme: rooms, floor heating, heat pumps, cheapest heat source, ventilation – all through Home Assistant ----------
const HVAC_DA = { heat: 'Varme', cool: 'Køl', heat_cool: 'Auto', auto: 'Auto', off: 'Fra', dry: 'Affugt', fan_only: 'Blæser' };
const ACT_DA = { heating: 'varmer', cooling: 'køler', idle: 'hviler', off: 'slukket', drying: 'affugter', fan: 'blæser' };
const heatPending = {}; // entity -> { value, timer, until } while a −/+ change is on its way
function heatStateOf(id) { return PG.heat?.data?.states?.[id]; }
function heatTarget(id) {
  const e = heatStateOf(id); if (!e) return null;
  const pend = heatPending[id];
  if (pend && Date.now() < pend.until) return pend.value;
  const v = Number(id.startsWith('climate.') ? e.target : e.s);
  return Number.isFinite(v) ? v : null;
}
function pgHeat() {
  const p = PG.heat;
  if (!p?.data) { pgLoad('heat', '/api/x/heat', 0); return toolHead('heat') + pgWait('heat'); }
  const { cfg } = p.data; const st = heatStateOf; const ctl = canControl();
  const deg = (v, d = 1) => (v == null || v === '' || !Number.isFinite(Number(v)) ? '–' : `${nf(Number(v), d)}°`);
  const nameOf = (id, fallback) => fallback || st(id)?.area || st(id)?.name || id;
  const stepper = (id) => { const t = heatTarget(id); return ctl && t != null
    ? `<div class="ht-step"><button class="btn ghost" data-ht-step="${esc(id)}" data-d="-1" aria-label="Lavere">−</button><b>${deg(t)}</b><button class="btn ghost" data-ht-step="${esc(id)}" data-d="1" aria-label="Højere">+</button></div>`
    : `<div class="ht-step"><b>${deg(t)}</b></div>`; };
  const seg = (id, opts, cur, labels = {}, sel = cur) => `<div class="clp-modes">${opts.map((o) => `<button class="seg-btn ${o === cur ? 'on' : ''}" ${ctl && !(o === cur && o === sel) ? `data-ht-opt="${esc(id)}" data-v="${esc(o)}"` : 'disabled'}>${esc(labels[o] || o)}</button>`).join('')}</div>`;
  const tog = (id, label) => { const e = st(id); if (!e) return ''; const on = e.s === 'on';
    return `<button class="btn ${on ? 'primary' : ''}" ${ctl ? `data-ht-tog="${esc(id)}" data-v="${on ? 0 : 1}"` : 'disabled'}>${esc(label)}: ${on ? 'til' : 'fra'}</button>`; };
  const sec = (title, icon, body, meta = '', action = '') => `<section class="lv-sec"><h3><span class="lv-ic">${icon}</span>${title}${meta ? ` <span class="meta">${meta}</span>` : ''}${action}</h3>${body}</section>`;
  const card = (title, cur, extra, controls, cls = '') => `<div class="ht-card ${cls}"><div class="ht-top"><span><b>${esc(title)}</b>${extra ? `<small>${extra}</small>` : ''}</span><span class="ht-cur">${cur}</span></div>${controls}</div>`;

  const rooms = (cfg.rooms || []).filter(st).map((id) => { const e = st(id); const off = e.s === 'off';
    return card(nameOf(id), deg(e.cur), off ? 'slukket' : esc(ACT_DA[e.action] || e.action || ''),
      `<div class="ht-ctl">${off ? '<span class="ht-off">Fra</span>' : stepper(id)}${seg(id, ['heat', 'off'].filter((m) => (e.modes || []).includes(m)), e.s, HVAC_DA)}</div>`, `${e.action === 'heating' ? 'is-heating' : ''} ${off ? 'is-off' : ''}`); });
  const floors = (cfg.floors || []).filter((f) => st(f.entity)).map((f) => card(f.name, deg(st(f.temp)?.s), 'gulvvarme', `<div class="ht-ctl">${stepper(f.entity)}</div>`));
  const pumps = (cfg.pumps || []).filter((x) => st(x.entity)).map((x) => { const e = st(x.entity);
    const modes = ['off', 'heat', 'cool', 'heat_cool'].filter((m) => (e.modes || []).includes(m));
    return card(nameOf(x.entity, e.name?.replace(/^Varmepumpe\s*/i, 'Varmepumpe ')), deg(e.cur), esc(ACT_DA[e.action] || e.action || ''),
      `<div class="ht-ctl">${e.s === 'off' ? '<span class="ht-off">Fra</span>' : stepper(x.entity)}${seg(x.entity, modes, e.s, HVAC_DA)}</div>${x.use ? `<div class="ht-row">${tog(x.use, 'Med i billigste varmekilde')}</div>` : ''}`, `${e.action === 'heating' ? 'is-heating' : ''} ${e.s === 'off' ? 'is-off' : ''}`); });
  const v = cfg.vent || {};
  const level = st(v.level); const vmode = st(v.mode); const byp = st(v.bypass); const ah = st(v.afterheat);
  const prettyOpt = (o) => ({ smart_auto: 'Smart auto', local_auto: 'Lokal auto', auto: 'Auto', manual: 'Manuel', manuel: 'Manuel', off: 'Fra', on: 'Til', OFF: 'Fra' }[o] || o);
  // The select holds the manually chosen level; the unit's running level (auto, boost, cooling) is what gets marked.
  const eff = st(v.effective);
  const effN = eff && String(eff.s).trim() !== '' ? Number(eff.s) : NaN;
  const effOpt = Number.isFinite(effN) ? (effN === 0 ? 'OFF' : String(Math.round(effN))) : '';
  const vRun = level && level.s !== 'OFF' && (level.options || []).includes(effOpt) ? effOpt : ''; // switched off: the select wins
  const vAuto = vmode && /auto/.test(vmode.s);
  const vNote = !vRun ? '' : vAuto ? ' · auto' : vRun !== level.s && (level.options || []).includes(level.s) ? ` · valgt ${esc(level.s)}` : '';
  const vSel = vRun ? (vAuto ? null : level.s) : level?.s; // a press sets the chosen level (and manual mode)
  const ventBody = `<div class="ht-vent">
    ${vmode ? `<div class="ht-line"><span>Driftstilstand</span>${seg(v.mode, vmode.options || [], vmode.s, Object.fromEntries((vmode.options || []).map((o) => [o, prettyOpt(o)])))}</div>` : ''}
    ${level ? `<div class="ht-line"><span>Niveau${vNote}</span>${seg(v.level, level.options || [], vRun || level.s, { OFF: 'Fra' }, vSel)}</div>` : ''}
    ${byp ? `<div class="ht-line"><span>Bypass</span>${seg(v.bypass, byp.options || [], byp.s, Object.fromEntries((byp.options || []).map((o) => [o, prettyOpt(o)])))}</div>` : ''}
    ${ah ? `<div class="ht-line"><span>Eftervarme <small>${deg(ah.cur)} nu</small></span>${ah.s === 'off' ? '<span class="ht-off">Fra</span>' : stepper(v.afterheat)}</div>` : ''}
    ${(v.cool || []).some(st) && ctl ? `<div class="ht-line"><span>Køl (bypass + top)</span><div class="ht-btns">${(v.cool || []).filter(st).map((b) => `<button class="btn ghost" data-ht-press="${esc(b)}" data-name="${esc(st(b).name || b)}">${esc((st(b).name || b).replace(/^.*K[øo]l\s*/i, ''))}</button>`).join('')}</div></div>` : ''}
  </div>`;
  const mode = st(cfg.mode);
  const heating = (cfg.rooms || []).filter((id) => st(id)?.action === 'heating').length;
  return `${toolHead('heat', `${heating} af ${(cfg.rooms || []).length} rum varmer`, `<button class="btn" data-pg-reload="heat">${I.refresh}Opdater</button>`)}
    <div class="ht-page">
    ${mode ? `<div class="lv-summary ok ht-mode"><b>Huset</b>${seg(cfg.mode, mode.options || [], mode.s)}</div>` : ''}
    ${rooms.length ? sec('Rum', TI.flame, `<div class="ht-grid">${rooms.join('')}</div>`, `${rooms.length}`) : ''}
    ${floors.length ? sec('Gulvvarme', TI.flame, `<div class="ht-grid">${floors.join('')}</div>`) : ''}
    ${pumps.length ? sec('Varmepumper', TI.flame, `<div class="ht-grid">${pumps.join('')}</div>`, '', cfg.sourceAuto ? tog(cfg.sourceAuto, 'Billigste varmekilde') : '') : ''}
    ${vmode || level ? sec('Ventilation · HCH5', TI.flame, ventBody) : ''}
    <p class="upd-foot">Styres gennem Home Assistant – samme termostater som Varme Center. Rummene er Better Thermostat, varmepumperne Qlima Control.</p>
    </div>`;
}
// ---------- Styring: lights, plugs, fans, locks, robots and scenes by room (server/home.js) ----------
const hcState = { scenes: {}, onlyOn: false, pending: {} }; // pending: id -> state shown until HA has caught up
const HC_ON = new Set(['on', 'open', 'opening', 'unlocked', 'cleaning']);
function hcEnt(e) {
  const p = hcState.pending[e.id];
  return p && Date.now() < p.until ? { ...e, ...p.patch } : e;
}
function hcTile(raw, ctl) {
  const e = hcEnt(raw); const d = e.id.split('.')[0];
  const dead = e.s === 'unavailable' || e.s === 'unknown';
  const on = HC_ON.has(e.s);
  const icon = { light: TI.light, lock: TI.lock, fan: I.fan, cover: TI.window, vacuum: I.home, switch: I.bolt }[d] || I.bolt;
  let state = dead ? 'Ikke tilgængelig' : on ? 'Tændt' : 'Slukket';
  if (d === 'light' && on && e.b != null) state = `${e.b} %`;
  if (d === 'lock') state = dead ? state : { locked: 'Låst', unlocked: 'Ulåst', locking: 'Låser…', unlocking: 'Låser op…', jammed: 'Sidder fast', open: 'Åben' }[e.s] || e.s;
  if (d === 'vacuum') state = { cleaning: 'Støvsuger', docked: 'I dock', returning: 'Kører hjem', idle: 'Venter', paused: 'Pause', error: 'Fejl' }[e.s] || e.s;
  if (d === 'cover') state = e.pos != null ? `${e.pos} % åben` : { open: 'Åben', closed: 'Lukket', opening: 'Åbner…', closing: 'Lukker…' }[e.s] || e.s;
  const warn = d === 'lock' && e.s === 'unlocked';
  const dis = !ctl || dead ? 'disabled' : '';
  const data = `data-id="${esc(e.id)}" data-name="${esc(e.name)}" ${e.confirm ? 'data-confirm' : ''}`;
  let extra = ''; let dimAttr = '';
  if (X.hcDim) dimAttr = X.hcDim(e);
  if (d === 'light' && e.dim && on && ctl) extra = `<input class="hc-dim" type="range" min="1" max="100" value="${e.b ?? 100}" data-hc-dim="${esc(e.id)}" aria-label="Lysstyrke ${esc(e.name)}"${dimAttr}>`;
  if (d === 'cover' && ctl) extra = `<div class="hc-btns"><button data-hc-op="open" ${data} ${dis}>▲</button><button data-hc-op="stop" ${data} ${dis}>■</button><button data-hc-op="close" ${data} ${dis}>▼</button></div>`;
  if (d === 'vacuum' && ctl) extra = `<div class="hc-btns"><button data-hc-op="start" ${data} ${dis}>Start</button><button data-hc-op="home" ${data} ${dis}>Hjem</button></div>`;
  const op = d === 'lock' ? (e.s === 'locked' ? 'unlock' : 'lock') : d === 'cover' || d === 'vacuum' ? '' : 'toggle';
  const main = op ? `<button class="hc-main" data-hc-op="${op}" ${data} ${dis}>` : '<div class="hc-main">';
  return `<div class="hc-tile hc-${d} ${on ? 'is-on' : ''} ${warn ? 'is-warn' : ''} ${dead ? 'is-dead' : ''}">${main}<span class="hc-ic">${icon}</span><span class="hc-txt"><b>${esc(e.name)}</b><small>${esc(state)}</small></span>${op ? '</button>' : '</div>'}${extra}</div>`;
}
function pgHome() {
  const p = PG.styring;
  if (!p?.data) { pgLoad('styring', '/api/x/home', 0); return toolHead('styring') + pgWait('styring'); }
  const ctl = canControl();
  const all = p.data.floors.flatMap((g) => g.areas);
  const lightsOn = all.flatMap((a) => a.entities).map(hcEnt).filter((e) => e.id.startsWith('light.') && e.s === 'on').length;
  const room = (a) => {
    const ents = a.entities.filter((e) => !e.id.startsWith('scene.')).map(hcEnt);
    const shown = hcState.onlyOn ? ents.filter((e) => HC_ON.has(e.s) || (e.id.startsWith('lock.') && e.s !== 'locked')) : ents;
    const scenes = a.entities.filter((e) => e.id.startsWith('scene.'));
    if (hcState.onlyOn && !shown.length) return '';
    const on = ents.filter((e) => e.id.startsWith('light.') && e.s === 'on').length;
    const openSc = hcState.scenes[a.id];
    let roomAttr = ''; if (X.hcRoom) roomAttr = X.hcRoom(a);
    return `<section class="hc-room ${on ? 'has-on' : ''}"${roomAttr}><div class="hc-head"><h3>${esc(a.name)}</h3><small>${on ? `${on} lys tændt` : 'alt lys slukket'}</small><span class="spacer"></span>
        ${scenes.length && !hcState.onlyOn ? `<button class="btn sm ghost" data-hc-scenes="${esc(a.id)}">Scener ${openSc ? '▴' : '▾'}</button>` : ''}
        ${on && ctl ? `<button class="btn sm" data-hc-alloff="${esc(a.id)}">Sluk lys</button>` : ''}</div>
      ${openSc ? `<div class="hc-scenes">${scenes.map((sc) => `<button class="chip" data-hc-op="activate" data-id="${esc(sc.id)}" data-name="${esc(sc.name)}" ${ctl ? '' : 'disabled'}>${esc(sc.name)}</button>`).join('')}</div>` : ''}
      <div class="hc-grid">${shown.map((e) => hcTile(e, ctl)).join('')}</div></section>`;
  };
  const body = p.data.floors.map((g) => `${g.floor && p.data.floors.length > 1 ? `<div class="section-head"><h2>${esc(g.floor)}</h2></div>` : ''}${g.areas.map(room).join('')}`).join('');
  return `${toolHead('styring', lightsOn ? `${lightsOn} lys tændt` : 'Alt lys er slukket', `<button class="btn ${hcState.onlyOn ? 'primary' : ''}" data-hc-onlyon>Kun tændte</button>${lightsOn && ctl ? `<button class="btn" data-hc-alloff="">Sluk alt lys</button>` : ''}<button class="btn" data-pg-reload="styring">${I.refresh}Opdater</button>`)}
    <div class="hc-page">${body || '<p class="empty">Ingen rum med lys eller kontakter i Home Assistant.</p>'}</div>`;
}
const HC_AFTER = { toggle: (e) => ({ s: HC_ON.has(e.s) ? 'off' : 'on' }), lock: () => ({ s: 'locking' }), unlock: () => ({ s: 'unlocking' }), start: () => ({ s: 'cleaning' }), home: () => ({ s: 'returning' }) };
async function hcSend(id, op, value, patch) {
  if (patch) { hcState.pending[id] = { patch, until: Date.now() + 6000 }; renderTool(); }
  if (X.pgUpdate) X.pgUpdate('styring');
  try { await api('/api/x/home/set', { method: 'POST', body: { id, op, value } }); } catch (e) { delete hcState.pending[id]; toast(e.message); renderTool(); if (X.pgUpdate) X.pgUpdate('styring'); return; }
  setTimeout(() => pgLoad('styring', '/api/x/home', 0, true).then(() => { delete hcState.pending[id]; renderTool(); }), 1200);
}
function hcFind(id) { return PG.styring?.data?.floors.flatMap((g) => g.areas).flatMap((a) => a.entities).find((e) => e.id === id); }
async function hcClick(t) {
  const sc = t.closest('[data-hc-scenes]'); if (sc) { hcState.scenes[sc.dataset.hcScenes] = !hcState.scenes[sc.dataset.hcScenes]; renderTool(); return true; }
  if (t.closest('[data-hc-onlyon]')) { hcState.onlyOn = !hcState.onlyOn; renderTool(); return true; }
  const ao = t.closest('[data-hc-alloff]');
  if (ao) {
    const area = ao.dataset.hcAlloff;
    if (!area && !confirm('Sluk alt lys i huset?')) return true;
    ao.disabled = true;
    try { const r = await api('/api/x/home/set', { method: 'POST', body: { alloff: true, area: area || undefined } }); toast(`${r.n} lys slukket`); } catch (e) { toast(e.message); }
    setTimeout(() => pgLoad('styring', '/api/x/home', 0, true), 1200);
    return true;
  }
  const b = t.closest('[data-hc-op]'); if (!b) return false;
  const { id, name } = b.dataset; const op = b.dataset.hcOp; const e = hcFind(id) || {};
  if ('confirm' in b.dataset) {
    // a gate/garage door (server: isGate) asks before it opens – "Åbn <navn>?", which the iOS app recognises and guards with
    // Face ID; stopping or closing it never asks
    const cover = String(id).startsWith('cover.');
    const q = op === 'unlock' ? `Lås ${name} op?` : op === 'lock' ? `Lås ${name}?` : cover ? (op === 'open' ? `Åbn ${name}?` : null) : HC_ON.has(e.s) ? `Sluk ${name}?` : null;
    if (q && !confirm(q)) return true;
  }
  if (op === 'activate') { b.disabled = true; setTimeout(() => { b.disabled = false; }, 1500); }
  hcSend(id, op, undefined, HC_AFTER[op]?.(e));
  return true;
}
document.addEventListener('change', (ev) => {
  const r = ev.target.closest?.('[data-hc-dim]'); if (!r) return;
  const v = Number(r.value);
  hcSend(r.dataset.hcDim, 'brightness', v, { s: 'on', b: v });
});

async function heatSend(id, op, value) {
  await api('/api/x/heat/set', { method: 'POST', body: { id, op, value } });
  setTimeout(() => pgLoad('heat', '/api/x/heat', 0, true), 1500);
}

function pgLeaveBody(p) {
  const d = p.data; const ctl = canControl();
  const ALARM = { armed_away: 'Tilkoblet (ude)', armed_home: 'Tilkoblet (hjemme)', armed_night: 'Tilkoblet (nat)', disarmed: 'Frakoblet', triggered: 'UDLØST', arming: 'Tilkobler…', pending: 'Venter…' };
  const n = d.open.length + d.locks.length + d.lights.length + d.covers.length + d.tvs.length;
  const sec = (title, icon, items, render, action = '') => (items.length ? `<section class="lv-sec"><h3><span class="lv-ic">${icon}</span>${title} <span class="meta">${items.length}</span><span class="spacer"></span>${action}</h3>
    <div class="lv-items">${items.map(render).join('')}</div></section>` : '');
  const where = (x) => (x.area ? `<small>${esc(x.area)}</small>` : '');
  return `${toolHead('leave', n ? `${n} ting at se på` : 'Alt er klar', `<button class="btn" data-pg-reload="leave">${I.refresh}Tjek igen</button>`)}
    <div class="lv-summary ${n ? 'warn' : 'ok'}">${n ? STATUS_ICON.warn : STATUS_ICON.up}<b>${n ? 'Tjek dette, før I går' : 'Alt er lukket og slukket'}</b>
      ${d.alarm ? `<span class="chip ${d.alarm === 'disarmed' ? 'warn' : 'good'}">Alarm: ${esc(ALARM[d.alarm] || d.alarm)}</span>` : ''}</div>
    ${sec('Åbne døre og vinduer', TI.window, d.open, (x) => `<div class="lv-item"><span><b>${esc(x.name)}</b>${where(x)}</span><span class="m">åben ${agoLong(x.since * 1000)}</span></div>`)}
    ${sec('Ulåste låse', TI.lock, d.locks, (x) => `<div class="lv-item"><span><b>${esc(x.name)}</b>${where(x)}</span>${ctl ? `<button class="btn" data-pg-leave="lock" data-id="${esc(x.id)}">Lås</button>` : `<span class="m">${esc(x.state)}</span>`}</div>`)}
    ${sec('Garageporte', TI.garage, d.covers, (x) => `<div class="lv-item"><span><b>${esc(x.name)}</b>${where(x)}</span>${ctl ? `<button class="btn" data-pg-leave="cover-close" data-id="${esc(x.id)}">Luk</button>` : ''}</div>`)}
    ${sec('Tændte lys', TI.light, d.lights, (x) => `<div class="lv-item"><span><b>${esc(x.name)}</b>${where(x)}</span>${ctl ? `<button class="btn ghost" data-pg-leave="light-off" data-id="${esc(x.id)}">Sluk</button>` : ''}</div>`, ctl ? '<button class="btn primary" data-pg-leave="lights-off">Sluk alle</button>' : '')}
    ${sec('Tændte TV', TI.tv, d.tvs, (x) => `<div class="lv-item"><span><b>${esc(x.name)}</b>${where(x)}</span>${ctl ? `<button class="btn ghost" data-pg-leave="tv-off" data-id="${esc(x.id)}">Sluk</button>` : ''}</div>`)}
    <p class="upd-foot">Bilernes egne døre og låse er ikke med. Opdateret ${agoLong(p.at)}.</p>`;
}

// ---------- Hvad skal vi se ----------
const watchState = { q: '', results: null, searching: false };
function wRow(title, items, svc) {
  if (!items?.length) return '';
  return `<div class="w-sec"><h4>${esc(title)}</h4><div class="w-row">${items.map((x) => `<div class="w-item" data-tip="${esc(`${x.title}${x.sub ? ` · ${x.sub}` : ''}`)}">
    <span class="w-poster">${x.img ? `<img src="/api/img/${esc(svc)}?r=${encodeURIComponent(x.img)}" alt="" loading="lazy">` : I.play}${x.progress ? `<i class="w-prog" style="width:${Math.round(x.progress * 100)}%"></i>` : ''}</span>
    <b>${esc(x.title)}</b><small>${esc(x.sub || '')}</small></div>`).join('')}</div></div>`;
}
function pgWatch() {
  const p = PG.watch;
  if (!p?.data) { pgLoad('watch', '/api/x/watch', 0); return toolHead('watch') + pgWait('watch'); }
  const d = p.data;
  const sources = d.sources.map((s) => `<section class="w-src"><h3>${esc(s.name)}</h3>${s.error ? `<p class="tile-note">${esc(s.error)}</p>` : ''}
    ${wRow('Fortsæt', s.continue, s.svc)}${wRow('Næste afsnit', s.next, s.svc)}${wRow('Nyt', s.fresh, s.svc)}</section>`).join('');
  const results = watchState.results;
  const search = d.request ? `<form class="w-search" data-pg-wsearch><span class="w-sic">${TI.search}</span><input name="q" type="search" placeholder="Søg film og serier – bestil i Overseerr" value="${esc(watchState.q)}"><button class="btn primary" type="submit">Søg</button></form>
    ${watchState.searching ? '<p class="empty">Søger…</p>' : results ? `<div class="w-results">${results.length ? results.map((r) => `<div class="w-res">
      <span class="w-poster">${r.poster ? `<img src="${esc(r.poster)}" alt="" loading="lazy">` : I.play}</span>
      <div><b>${esc(r.title)}</b> <small>${esc(r.year)} · ${r.type === 'tv' ? 'Serie' : 'Film'}</small><p>${esc(r.overview)}</p>
      ${r.status ? `<span class="chip good">${esc(r.status)}</span>` : canControl() ? `<button class="btn primary" data-pg-request="${esc(r.type)}:${esc(r.id)}" data-title="${esc(r.title)}">Bestil</button>` : ''}</div></div>`).join('') : '<p class="empty">Ingen resultater.</p>'}</div>` : ''}` : '';
  return `${toolHead('watch', '', `<button class="btn" data-pg-reload="watch">${I.refresh}Opdater</button>`)}${search}${sources || '<p class="empty">Ingen Plex/Jellyfin med login.</p>'}`;
}

// ---------- Backup ----------
function pgBackup() {
  const p = PG.backup;
  if (!p?.data) { pgLoad('backup', '/api/x/backups', 0); return toolHead('backup') + pgWait('backup'); }
  const d = p.data;
  const bad = d.items.filter((b) => b.level === 'critical').length; const warn = d.items.filter((b) => b.level === 'warning').length;
  const LBL = { good: 'OK', warning: 'Lidt gammel', critical: 'For gammel', unknown: 'Ukendt' };
  return `${toolHead('backup', bad ? `${bad} for gamle` : warn ? `${warn} lidt gamle` : 'Alle friske', `<button class="btn" data-pg-reload="backup">${I.refresh}Tjek igen</button>`)}
    <div class="bk-list">${d.items.map((b) => `<div class="bk-row lvl-${esc(b.level)}"><span class="ev-ic">${LEVEL_IC(b.level === 'unknown' ? '' : b.level)}</span>
      <div class="bk-name"><b>${esc(b.name)}</b><small>${esc(b.extra || '')}</small></div>
      <div class="bk-when"><b>${b.at ? agoLong(b.at) : '–'}</b><small>${b.at ? new Date(b.at).toLocaleString('da-DK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}</small></div>
      <span class="chip ${b.level === 'good' ? 'good' : b.level === 'critical' ? 'crit' : 'warn'}">${LBL[b.level]}</span></div>`).join('')}</div>
    ${d.usage != null ? `<div class="bk-usage"><span>Backup-share på Unraid</span><div class="meter"><i style="width:${Math.min(100, d.usage)}%"></i></div><b>${nf(d.usage, 0)} %</b></div>` : ''}
    <p class="upd-foot">${S.settings.backups?.note ? `${esc(S.settings.backups.note)} ` : ''}Grøn under 30 timer, rød over 3 døgn. En fejlet kørsel kommer i Hændelser.</p>`;
}

// ---------- Spørg huset ----------
const askState = { msgs: [], busy: false, ctrl: null };
const ASK_TIPS = ['Er der noget nede lige nu?', 'Hvad er sket i nat?', 'Hvad har strøm kostet i denne måned?', 'Hvilke backups er gamle?', 'Hvilke containere bruger mest RAM?', 'Er der opdateringer klar?'];
function pgAsk() {
  const msgs = askState.msgs.map((m) => `<div class="ask-msg ${m.role}">${m.role === 'assistant' ? `<span class="ask-av">${TI.chat}</span>` : ''}<div class="ask-b">${esc(m.content || (askState.busy ? '…' : '')).replace(/\n/g, '<br>')}</div></div>`).join('');
  return `${toolHead('ask', 'lokal AI på Ollama – data bliver i huset', askState.msgs.length ? '<button class="btn" data-pg-askclear>Ny samtale</button>' : '')}
    <div class="ask-box"><div class="ask-msgs" id="askMsgs">${msgs || `<div class="ask-empty"><p>Spørg om tjenester, hændelser, energi, backups og containere. Svaret bygger på Kontrolrums data lige nu.</p>
      <div class="pg-filters">${ASK_TIPS.map((t) => `<button class="chip" data-pg-asktip="${esc(t)}">${esc(t)}</button>`).join('')}</div></div>`}</div>
    <form class="ask-form" data-pg-ask><textarea name="q" rows="1" placeholder="Skriv et spørgsmål…" ${askState.busy ? 'disabled' : ''}></textarea>
      <button class="btn primary" type="submit" ${askState.busy ? 'disabled' : ''}>${TI.send}</button></form></div>`;
}
function askAfterRender() { const m = $('#askMsgs'); if (m) m.scrollTop = m.scrollHeight; }
async function askSend(q) {
  q = q.trim(); if (!q || askState.busy) return;
  const history = askState.msgs.filter((m) => m.content).map(({ role, content }) => ({ role, content }));
  askState.msgs.push({ role: 'user', content: q }, { role: 'assistant', content: '' });
  askState.busy = true; renderTool();
  const out = askState.msgs[askState.msgs.length - 1];
  try {
    const r = await fetch('/api/x/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ q, history }) });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || `HTTP ${r.status}`); }
    const rd = r.body.getReader(); const dec = new TextDecoder();
    for (;;) {
      const { value, done } = await rd.read(); if (done) break;
      out.content += dec.decode(value, { stream: true });
      const b = $('#askMsgs .ask-msg.assistant:last-child .ask-b'); if (b) { b.innerHTML = esc(out.content).replace(/\n/g, '<br>'); askAfterRender(); }
    }
  } catch (e) { out.content = `Det gik ikke: ${e.message}`; }
  askState.busy = false; renderTool();
  setTimeout(() => $('.ask-form textarea')?.focus(), 30);
}

// ---------- Sundhed + Familie-HA (administrators only; server/health.js, server/familyha.js) ----------
const LVL_CHIP = { good: ['good', 'OK'], warning: ['warn', 'Gul'], critical: ['crit', 'Rød'], unknown: ['', 'Ukendt'] };
const lvlChip = (l, text) => { const [c, t] = LVL_CHIP[l] || LVL_CHIP.unknown; return `<span class="chip ${c}">${esc(text || t)}</span>`; };
function toolBadge(k) {
  let c = 0; let w = 0;
  if (k === 'health' && PG.health?.data) { c = PG.health.data.counts.critical; w = PG.health.data.counts.warning; }
  else if (k === 'familyha' && PG.familyha?.data) { const l = PG.familyha.data.items; c = l.filter((x) => x.level === 'critical').length; w = l.filter((x) => x.level === 'warning').length; }
  else return null;
  return c ? { n: c } : w ? { n: w, warn: true } : null;
}
const linkBtns = (links = []) => links.map((l) => (l.view
  ? `<button class="btn sm" data-view="${esc(l.view)}">${esc(l.label)}</button>`
  : `<a class="btn sm" href="${esc(l.href)}" target="_blank" rel="noopener">${esc(l.label)}${I.ext}</a>`)).join('');

function pgHealth() {
  const p = PG.health;
  if (!p?.data) { pgLoad('health', '/api/x/health', 0); return toolHead('health') + pgWait('health'); }
  const d = p.data; const c = d.counts;
  const meta = c.critical ? `${c.critical} rød${c.critical > 1 ? 'e' : ''}${c.warning ? ` · ${c.warning} gul${c.warning > 1 ? 'e' : ''}` : ''}` : c.warning ? `${c.warning} gul${c.warning > 1 ? 'e' : ''}` : 'Alt er grønt';
  const sum = `<div class="hl-sum">${[['critical', 'Rød', c.critical], ['warning', 'Gul', c.warning], ['good', 'Grøn', c.good], ['unknown', 'Ukendt', c.unknown]].filter(([k, , n]) => n || k !== 'unknown').map(([k, l, n]) => `<div class="hl-n lvl-${k}"><b>${n}</b><span>${l}</span></div>`).join('')}<small>tjekket ${esc(agoLong(d.at))}</small></div>`;
  const groups = d.groups.map((g) => `<div class="section-head"><h2>${esc(g.title)}</h2></div>
    <div class="bk-list">${g.rows.sort((a, b) => ({ critical: 0, warning: 1, unknown: 2, good: 3 }[a.level] - { critical: 0, warning: 1, unknown: 2, good: 3 }[b.level])).map((r) => `<div class="bk-row hl-row lvl-${esc(r.level)}"><span class="ev-ic">${LEVEL_IC(r.level === 'unknown' ? '' : r.level)}</span>
      <div class="bk-name"><b>${esc(r.name)}</b><small class="hl-text">${esc(r.text || '')}</small>${r.detail ? `<small>${esc(r.detail)}</small>` : ''}</div>
      <div class="hl-links">${linkBtns(r.links)}</div>${lvlChip(r.level)}</div>`).join('') || '<p class="empty">Intet at vise.</p>'}</div>`).join('');
  return `${toolHead('health', meta, `<button class="btn" data-pg-hrefresh>${I.refresh}Tjek nu</button>`)}${sum}${groups}
    <p class="upd-foot">Samlet status fra vagterne i Home Assistant, backup-jobbenes statusfiler og Unraid. Tjekkes hvert 2. minut. Rødt og nyt gult kommer i Hændelser – der sendes ingen beskeder til telefonen.</p>`;
}

const fhState = { open: {} };
const verLine = (label, v) => (v?.version ? `<div class="fh-ver"><span>${label}</span><b>${esc(v.version)}</b>${v.latest && v.latest !== v.version ? `<em>→ ${esc(v.latest)}</em>` : ''}</div>` : '');
function fhCard(h) {
  const open = (k) => fhState.open[`${h.id}:${k}`];
  const tog = (k, label, n, cls = '') => `<button class="fh-tog ${cls}" data-fh-tog="${esc(h.id)}:${k}" ${n ? '' : 'disabled'}>${label}${n ? `<i>${open(k) ? '▴' : '▾'}</i>` : ''}</button>`;
  const base = (h.open || '').replace(/\/+$/, '');
  const ha = (path, label) => (base ? `<a class="btn sm" href="${esc(base + path)}" target="_blank" rel="noopener">${esc(label)}${I.ext}</a>` : '');
  const d = h.online ? h : h.last; // offline: last known values, greyed
  const head = `<div class="fh-head"><span class="ev-ic">${LEVEL_IC(h.level === 'unknown' ? '' : h.level)}</span><div><h3>${esc(h.name)}</h3><small>${esc(h.place)}</small></div>
    <span class="spacer"></span>${h.online ? `<span class="fh-ms">${nf(h.ms)} ms</span>` : ''}${lvlChip(h.level, h.online ? null : h.at ? 'Offline' : 'Ukendt')}</div>`;
  const reasons = h.online && h.reasons?.length && h.level !== 'good' ? `<div class="fh-why">${h.reasons.map((r) => esc(r)).join(' · ')}</div>` : '';
  // the token itself is set in Indstillinger › Hjemmet › Home Assistant (1.103.0); here only where to set it
  const tokenForm = !h.own && !h.hasToken ? `<p class="fh-why fh-how">Token mangler · <button class="linkish" type="button" data-settings="hjemmet/ha/fh-${esc(h.id)}">Indstil ›</button></p>` : '';
  if (!d) return `<div class="fh-card lvl-${esc(h.level)}">${head}${reasons}${h.error ? `<p class="fh-err">${esc(h.error)}</p>` : ''}${tokenForm}<div class="fh-actions">${h.hasToken && !h.own ? `<button class="btn sm" type="button" data-settings="hjemmet/ha/fh-${esc(h.id)}">Token ›</button>` : ''}${ha('', 'Åbn')}</div></div>`;
  const upd = d.updates || []; const sys = upd.filter((u) => u.system);
  const b = d.backup || {}; const bn = b.newest;
  const bAge = bn?.at ? Date.now() - bn.at : null;
  const bl = b.error ? 'unknown' : !bn ? 'critical' : bAge > 72 * 3600e3 ? 'critical' : bAge > 30 * 3600e3 ? 'warning' : 'good';
  const off = d.offline || []; const rep = d.repairs?.list || []; const log = d.log || {};
  const list = (k, rows) => (open(k) ? `<div class="fh-list">${rows}</div>` : '');
  // A row with "Ignorér": it then leaves the counts and the colour (and shows under "Ignoreret", where it can be undone).
  const ign = (type, key, label) => `<button class="fh-ign" data-fh-ign="${esc(h.id)}" data-t="${type}" data-k="${esc(key)}" data-l="${esc(label)}">Ignorér</button>`;
  const row = (inner, type, key, label) => `<div class="fh-row"><span>${inner}</span>${key ? ign(type, key, label) : ''}</div>`;
  const ignList = d.ignoredList || [];
  const IGN_T = { log: 'Fejl', dev: 'Enhed', rep: 'Reparation' };
  const ignRows = ignList.map((x) => `<div class="fh-row"><span><b>${esc(x.label)}</b><small>${IGN_T[x.type] || x.type} · ignoreret ${esc(agoLong(x.at))}</small></span><button class="fh-ign" data-fh-ign="${esc(h.id)}" data-t="${x.type}" data-k="${esc(x.key)}" data-off="1">Fortryd</button></div>`).join('');
  const ignNote = (n) => (n ? ` · ${n} ignoreret` : '');
  const offRows = off.map((o) => row(`<b>${esc(o.name)}</b><small>${esc([o.area, o.model, o.via].filter(Boolean).join(' · '))}${o.firstSeen ? ` · ny ${esc(agoLong(o.firstSeen))}` : o.since ? ` · siden ${esc(new Date(o.since * 1000).toLocaleString('da-DK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}` : ''}</small>`, 'dev', o.key, o.name)).join('')
    + ((d.orphans || []).length ? `<div class="fh-sub">Entities uden enhed (${d.orphans.length}${d.orphans.length >= 40 ? '+' : ''})</div>${d.orphans.slice(0, 40).map((o) => `<div><b>${esc(o.name)}</b><small>${esc(o.id)}</small></div>`).join('')}` : '');
  const updRows = upd.map((u) => `<div><b>${esc(u.name)}</b><small>${esc(u.cur || '?')} → ${esc(u.new || '?')}</small></div>`).join('');
  const repRows = rep.map((r) => row(`<b>${esc(r.title)}</b><small>${esc(r.domain)} · ${esc({ critical: 'kritisk', error: 'fejl', warning: 'advarsel' }[r.severity] || r.severity)}</small>`, 'rep', r.key, r.title)).join('');
  const logRows = (log.top || []).map((e) => row(`<b>${esc(e.msg)}</b><small>${nf(e.n)}× · ${esc(e.source || e.name)}${e.last ? ` · senest ${esc(tm(e.last))}` : ''}</small>`, 'log', e.key, `${e.msg.slice(0, 120)} (${e.source || e.name})`)).join('');
  return `<div class="fh-card lvl-${esc(h.level)} ${h.online ? '' : 'stale'}">${head}${reasons}
    ${h.online ? '' : `<p class="fh-err">${esc(h.error || 'Kan ikke nås')}${h.since ? ` · siden ${esc(agoLong(h.since))}` : ''} – sidst kendte værdier:</p>`}
    <div class="fh-vers">${verLine('Core', d.core)}${verLine('OS', d.os)}${verLine('Supervisor', d.supervisor)}</div>
    <div class="fh-grid">
      <div class="fh-cell lvl-${bl}"><span>Seneste backup</span><b>${bn ? esc(agoLong(bn.at)) : b.error ? 'kunne ikke læses' : 'ingen'}</b><small>${bn ? esc(`${new Date(bn.at).toLocaleString('da-DK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${b.count} i alt${bn.failedAgents ? ' · fejlede et sted' : ''}`) : esc(b.error || '')}${b.next ? ` · næste ${esc(new Date(b.next).toLocaleString('da-DK', { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}` : ''}</small></div>
      <div class="fh-cell ${sys.length ? 'lvl-warning' : ''}"><span>Opdateringer</span>${tog('upd', `<b>${upd.length}</b>`, upd.length)}<small>${sys.length ? `${sys.length} system` : 'ingen system'}</small></div>
      <div class="fh-cell ${off.some((o) => o.firstSeen && Date.now() - o.firstSeen < 86400e3) ? 'lvl-warning' : ''}"><span>Offline enheder</span>${tog('off', `<b>${off.length}</b>`, off.length || (d.orphans || []).length)}<small>${nf(d.unavailable)} entities utilgængelige${d.mediaOff ? ` · ${d.mediaOff} slukkede afspillere` : ''}${ignNote(d.offIgnored)}</small></div>
      <div class="fh-cell ${rep.some((r) => ['error', 'critical'].includes(r.severity)) ? 'lvl-critical' : rep.length ? 'lvl-warning' : ''}"><span>Reparationer</span>${tog('rep', `<b>${rep.length}</b>`, rep.length)}<small>${d.repairs?.error ? esc(d.repairs.error) : rep.length ? '' : 'ingen'}${ignNote(d.repairs?.ignoredN)}</small></div>
      ${d.net ? (() => { const n = d.net; const okN = n.devices.filter((x) => x.ok).length; const cl = n.ssids.reduce((a, x) => a + x.n, 0);
        return `<div class="fh-cell ${okN < n.devices.length ? 'lvl-warning' : ''}"><span>Netværk (UniFi)</span>${tog('net', `<b>${okN}/${n.devices.length}</b>`, n.devices.length)}<small>${nf(cl)} på WiFi${n.ssids.length ? ` · ${n.ssids.map((x) => `${esc(x.name)} ${nf(x.n)}`).join(' · ')}` : ''}</small></div>`; })() : ''}
      <div class="fh-cell fh-wide ${log.newCount ? 'lvl-warning' : ''}"><span>Nye fejl i loggen siden ${log.since ? esc(new Date(log.since).toLocaleString('da-DK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) : '–'}</span>${tog('log', `<b>${nf(log.newCount ?? 0)}</b>${log.newKinds ? ` <small>(${log.newKinds} slags)</small>` : ''}`, (log.top || []).length)}<small>${log.error ? esc(log.error) : `${nf(log.kinds ?? 0)} slags fejl siden HA startede${ignNote(log.ignoredN)} · læst ${esc(agoLong(log.at))}`}</small></div>
    </div>
    ${list('net', (d.net?.devices || []).map((x) => `<div><b>${x.ok ? '' : '⚠ '}${esc(x.name)}</b><small>${esc([x.model, x.ok ? (x.up ? `oppe ${agoLong(x.up * 1000).replace(/ siden$/, '')}` : 'forbundet') : x.state, x.cpu >= 0 ? `CPU ${nf(x.cpu, 0)} %` : ''].filter(Boolean).join(' · '))}</small></div>`).join(''))}
    ${list('upd', updRows)}${list('off', offRows)}${list('rep', repRows)}${list('log', logRows)}${list('ign', ignRows)}
    ${tokenForm}
    <div class="fh-actions"><button class="btn sm" data-fh-refresh="${esc(h.id)}" ${h.checking ? 'disabled' : ''}>${I.refresh}Tjek nu</button>${log.newCount ? `<button class="btn sm" data-fh-logseen="${esc(h.id)}">Markér fejl som set</button>` : ''}${ignList.length ? `<button class="btn sm ghost" data-fh-tog="${esc(h.id)}:ign">Ignoreret (${ignList.length}) ${open('ign') ? '▴' : '▾'}</button>` : ''}
      ${ha('/config/updates', 'Opdateringer')}${ha('/config/backup/overview', 'Backup')}${ha('/config/repairs', 'Reparationer')}${ha('/config/logs', 'Log')}${!h.own && h.hasToken ? `<button class="btn sm ghost" type="button" data-settings="hjemmet/ha/fh-${esc(h.id)}">Token ›</button>` : ''}</div>
    <small class="fh-at">tjekket ${esc(agoLong(h.at))}</small></div>`;
}
function pgFamilyHa() {
  const p = PG.familyha;
  if (!p?.data) { pgLoad('familyha', '/api/x/familyha', 0); return toolHead('familyha') + pgWait('familyha'); }
  const l = p.data.items;
  const c = l.filter((x) => x.level === 'critical').length; const w = l.filter((x) => x.level === 'warning').length;
  return `${toolHead('familyha', c ? `${c} røde${w ? ` · ${w} gule` : ''}` : w ? `${w} gule` : 'Alle i orden', `<button class="btn" data-fh-refresh="">${I.refresh}Tjek alle</button>`)}
    <div class="fh-cards">${l.map(fhCard).join('')}</div>
    <p class="upd-foot">Kun læsning. Tjekkes hvert ${Math.round(p.data.poll / 60000)}. minut (loggen hvert ${Math.round(p.data.logPoll / 60000)}.); tokens bliver på serveren og sendes aldrig til browseren. "Nye fejl" tæller fejl i HA's log siden sidst du markerede dem som set. Enheder der lige er faldet ud farver kortet gult; dem der har været væk længe står kun på listen.</p>`;
}
async function statusClick(t) {
  if (t.closest('[data-pg-hrefresh]')) { const b = t.closest('button'); b.disabled = true; try { PG.health.data = await api('/api/x/health/refresh', { method: 'POST' }); PG.health.at = Date.now(); } catch (e) { toast(e.message); } renderTool(); renderNav(); return true; }
  const tg = t.closest('[data-fh-tog]'); if (tg) { const k = tg.dataset.fhTog; fhState.open[k] = !fhState.open[k]; renderTool(); return true; }
  const rf = t.closest('[data-fh-refresh]');
  if (rf) {
    rf.disabled = true;
    try { PG.familyha.data = await api('/api/x/familyha/refresh', { method: 'POST', body: rf.dataset.fhRefresh ? { id: rf.dataset.fhRefresh } : {} }); PG.familyha.at = Date.now(); } catch (e) { toast(e.message); }
    renderTool(); renderNav(); return true;
  }
  const ig = t.closest('[data-fh-ign]');
  if (ig) {
    ig.disabled = true;
    try { PG.familyha.data = await api('/api/x/familyha/ignore', { method: 'POST', body: { id: ig.dataset.fhIgn, type: ig.dataset.t, key: ig.dataset.k, label: ig.dataset.l, on: !ig.dataset.off } }); toast(ig.dataset.off ? 'Vises igen' : 'Ignoreret – tæller ikke med længere'); } catch (e) { toast(e.message); }
    renderTool(); renderNav(); return true;
  }
  const ls = t.closest('[data-fh-logseen]');
  if (ls) { ls.disabled = true; try { PG.familyha.data = await api('/api/x/familyha/logseen', { method: 'POST', body: { id: ls.dataset.fhLogseen } }); } catch (e) { toast(e.message); } renderTool(); renderNav(); return true; }
  return false;
}
// Adgang for programmer: "Færdig" only once "Jeg har gemt nøglen" is ticked.
document.addEventListener('change', (e) => { if (e.target.matches?.('[data-ak-saved]')) { const b = $('[data-ak-done]'); if (b) b.disabled = !e.target.checked; } });

// ---------- scenes strip (family view) ----------
const sceneState = { list: null, at: 0 };
async function loadScenes() {
  if (Date.now() - sceneState.at < 5 * 60_000) return;
  sceneState.at = Date.now();
  try { sceneState.list = (await api('/api/x/scenes')).scenes; } catch { sceneState.list = []; }
  renderFamily();
}
function renderFamily() {
  const box = $('#familyStrip'); if (!box) return;
  const fam = isFamily();
  document.documentElement.classList.toggle('family', fam);
  box.hidden = !fam;
  if (!fam) return;
  loadScenes();
  if (X.family) return X.family(box);
  const people = Object.keys(S.ha.states).filter((k) => k.startsWith('person.'));
  const sc = (sceneState.list || []).slice(0, 18);
  setHtml(box, `<div class="fam-people">${people.map((p) => { const e = ent(p); const n = (e?.a?.friendly_name || p.slice(7)).split(' ')[0]; const home = e?.s === 'home';
    return `<span class="person ${home ? 'home' : 'away'}"><span class="av">${esc(n[0] || '?')}</span>${esc(n)}<small>${home ? 'hjemme' : e?.s === 'not_home' ? 'ude' : esc(e?.s || '')}</small></span>`; }).join('')}</div>
    ${sc.length ? `<div class="section-head"><h2>Scener</h2></div><div class="fam-scenes">${sc.map((s) => `<button class="fam-scene" data-pg-scene="${esc(s.id)}" data-name="${esc(s.name)}" ${canControl() ? '' : 'disabled'}><span>${TI.scene}</span><b>${esc(s.name)}</b>${s.area ? `<small>${esc(s.area)}</small>` : ''}</button>`).join('')}</div>` : ''}
    <div class="fam-tools">${TOOL_PAGES.filter(([k]) => toolShown(k)).map(([k, l, ic, ac]) => `<button class="fam-tool" data-view="${k}" style="--g-accent:${ac}"><span>${ic}</span>${esc(l)}</button>`).join('')}</div>`);
}

// ---------- Indstillinger → Advarsler ----------
// Kontrolrum never sends notifications to phones: warnings are only shown here, in Hændelser and on the screen.
function renderWarningsTab() {
  const box = $('#modalBody .m-body'); if (!box) return;
  box.innerHTML = `<p>Advarsler vises i Kontrolrum: et tal ved <b>Hændelser</b> i menuen, en kort besked på skærmen ved noget kritisk og en status øverst på Hændelser-siden.
    Kontrolrum sender ingen beskeder til telefoner.</p>
    <section id="setWarn" class="set-warn"><p class="empty">Henter ignorerede advarsler…</p></section>
    <p class="tile-note">Modellen til Spørg huset ligger nu under <button class="linkish" type="button" data-settings="system/spoerg">System › Spørg huset ›</button></p>`;
  loadWarnLists();
  if (S.set.field) setHighlight(S.set.field);
}

// ---------- clicks, forms and live events for the tool pages ----------
document.addEventListener('click', async (e) => {
  const t = e.target;
  const k = t.closest('[data-pg-evkind]'); if (k) { evState.kind = k.dataset.pgEvkind; if (evState.kind === 'camera' && !PG.events.data.events.some((x) => x.kind === 'camera')) { const c = await api('/api/x/events?kind=camera&limit=500').catch(() => ({ events: [] })); PG.events.data.events = [...PG.events.data.events, ...c.events].sort((a, b) => a.t - b.t); } renderTool(); return; }
  const det = t.closest('[data-pg-det]'); if (det) { camFilter.det = det.dataset.pgDet; renderTool(); return; }
  const cam = t.closest('[data-pg-cam]'); if (cam) { openCams(cam.dataset.pgCam); return; }
  const rl = t.closest('[data-pg-reload]'); if (rl) { const v = rl.dataset.pgReload; pgLoad(v, { containers: '/api/x/containers', leave: '/api/x/leave', heat: '/api/x/heat', styring: '/api/x/home?fresh', backup: '/api/x/backups', watch: '/api/x/watch', cameras: '/api/x/events?kind=camera&limit=500' }[v], 0, true); return; }
  if (X.hcClick && X.hcClick(t)) { if (await hcClick(t)) return; }
  if (S.view === 'styring' && await hcClick(t)) return;
  if (await statusClick(t)) return;
  const cf = t.closest('[data-pg-ctforget]');
  if (cf) {
    if (!confirm(`Glem ${cf.dataset.pgCtforget}?\n\nKontrolrum holder op med at advare om den. Kører den igen senere, bliver den fulgt igen.`)) return;
    try { await api('/api/x/containers/forget', { method: 'POST', body: { name: cf.dataset.pgCtforget } }); pgLoad('containers', '/api/x/containers', 0, true); } catch (err) { toast(err.message); }
    return;
  }
  const ct = t.closest('[data-pg-ct]');
  if (ct) {
    const verb = { start: 'starte', stop: 'stoppe', restart: 'genstarte' }[ct.dataset.pgCt];
    if (!confirm(`Vil du ${verb} ${ct.dataset.name}?`)) return;
    ct.disabled = true;
    try { await api('/api/x/containers/action', { method: 'POST', body: { name: ct.dataset.name, action: ct.dataset.pgCt } }); toast(`${ct.dataset.name}: ${verb}…`); setTimeout(() => pgLoad('containers', '/api/x/containers', 0, true), 3000); } catch (err) { toast(err.message); ct.disabled = false; }
    return;
  }
  const hs = t.closest('[data-ht-step]');
  if (hs) {
    const id = hs.dataset.htStep; const e = heatStateOf(id); const cur = heatTarget(id); if (!e || cur == null) return;
    const step = Number(e.step) || 0.5; const min = Number(e.min ?? 5); const max = Number(e.max ?? 35);
    const value = Math.min(max, Math.max(min, Math.round((cur + Number(hs.dataset.d) * step) / step) * step));
    const pend = heatPending[id] || (heatPending[id] = {});
    clearTimeout(pend.timer); pend.value = value; pend.until = Date.now() + 8000;
    pend.timer = setTimeout(() => heatSend(id, id.startsWith('climate.') ? 'temp' : 'value', value).catch((err) => { delete heatPending[id]; toast(err.message); renderTool(); }), 700);
    renderTool(); return;
  }
  const ho = t.closest('[data-ht-opt]');
  if (ho) { ho.disabled = true; const id = ho.dataset.htOpt; try { await heatSend(id, id.startsWith('climate.') ? 'mode' : 'option', ho.dataset.v); toast('Sendt'); } catch (err) { toast(err.message); ho.disabled = false; } return; }
  const ht = t.closest('[data-ht-tog]');
  if (ht) { ht.disabled = true; try { await heatSend(ht.dataset.htTog, 'toggle', ht.dataset.v === '1'); toast('Sendt'); } catch (err) { toast(err.message); ht.disabled = false; } return; }
  const hp = t.closest('[data-ht-press]');
  if (hp) { if (!confirm(`${hp.dataset.name}?`)) return; hp.disabled = true; try { await heatSend(hp.dataset.htPress, 'press'); toast('Startet'); } catch (err) { toast(err.message); hp.disabled = false; } return; }
  const lv = t.closest('[data-pg-leave]');
  if (lv) {
    lv.disabled = true;
    try { const r = await api('/api/x/leave/action', { method: 'POST', body: { action: lv.dataset.pgLeave, id: lv.dataset.id } }); toast(lv.dataset.pgLeave === 'lights-off' ? `Slukker ${r.n} lys` : 'Sendt'); setTimeout(() => pgLoad('leave', '/api/x/leave', 0, true), 2500); } catch (err) { toast(err.message); lv.disabled = false; }
    return;
  }
  const rq = t.closest('[data-pg-request]');
  if (rq) {
    const [type, id] = rq.dataset.pgRequest.split(':');
    if (!confirm(`Bestil "${rq.dataset.title}" i Overseerr?`)) return;
    rq.disabled = true;
    try { await api('/api/x/watch/request', { method: 'POST', body: { type, id } }); toast(`${rq.dataset.title} er bestilt`); rq.outerHTML = '<span class="chip good">Bestilt</span>'; } catch (err) { toast(err.message); rq.disabled = false; }
    return;
  }
  const tip = t.closest('[data-pg-asktip]'); if (tip) { askSend(tip.dataset.pgAsktip); return; }
  if (t.closest('[data-pg-askclear]')) { askState.msgs = []; renderTool(); return; }
  const scn = t.closest('[data-pg-scene]');
  if (scn) {
    scn.classList.add('busy');
    try { await api('/api/x/scenes/activate', { method: 'POST', body: { id: scn.dataset.pgScene, name: scn.dataset.name } }); toast(`${scn.dataset.name} er sat`); } catch (err) { toast(err.message); }
    setTimeout(() => scn.classList.remove('busy'), 800);
    return;
  }
}, true);
document.addEventListener('input', (e) => {
  if (e.target.matches('[data-pg-evq]')) { evState.q = e.target.value; clearTimeout(evState.t); evState.t = setTimeout(() => { const pos = e.target.selectionStart; renderTool(); const i = $('[data-pg-evq]'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }, 250); }
});
document.addEventListener('change', (e) => { if (e.target.matches('[data-pg-camsel]')) { camFilter.cam = e.target.value; renderTool(); } });
document.addEventListener('keydown', (e) => { if (e.target.matches('.ask-form textarea') && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); askSend(e.target.value); } });
document.addEventListener('submit', async (e) => {
  const f = e.target;
  if (f.matches('[data-pg-ask]')) { e.preventDefault(); e.stopImmediatePropagation(); askSend(new FormData(f).get('q') || ''); return; }
  if (f.matches('[data-pg-wsearch]')) {
    e.preventDefault(); e.stopImmediatePropagation();
    watchState.q = String(new FormData(f).get('q') || '').trim(); if (!watchState.q) return;
    watchState.searching = true; renderTool();
    try { watchState.results = (await api(`/api/x/watch/search?q=${encodeURIComponent(watchState.q)}`)).results; } catch (err) { toast(err.message); watchState.results = []; }
    watchState.searching = false; renderTool();
    return;
  }
  if (f.matches('[data-form="ask"]')) {
    e.preventDefault(); e.stopImmediatePropagation();
    try { S.settings = await api('/api/settings', { method: 'PUT', body: { ask: { model: String(new FormData(f).get('model') || '').trim() || 'qwen2.5:7b' } } }); toast('Model gemt'); } catch (err) { toast(err.message); }
  }
}, true);

// Live: new events go into the open pages; the doorbell opens the camera.
// "Ulæste" advarsler (critical/warning, not camera) since the events page was last opened in this browser.
const evSeenAt = () => Number(localStorage.getItem('kr-ev-seen') || 0) || Date.now() - 86400e3;
function evSeen() { const last = PG.events?.data?.events?.at(-1)?.t; if (last && last > evSeenAt()) { localStorage.setItem('kr-ev-seen', String(last)); renderNav(); } }
function evUnread() {
  const l = PG.events?.data?.events; if (!l) return 0;
  const since = evSeenAt();
  return l.filter((e) => e.t > since && (e.level === 'critical' || e.level === 'warning') && e.kind !== 'camera').length;
}
async function preloadEvents() { if (toolShown('events') && !PG.events?.data) { await pgLoad('events', '/api/x/events?limit=1500', 0); renderNav(); } }
function toolEvent(ev) {
  if (ev.level === 'critical' && ev.kind !== 'camera' && S.view !== 'events') toast(ev.text);
  const add = (view) => { const d = PG[view]?.data; if (d?.events && !d.events.some((x) => x.t === ev.t && x.text === ev.text)) d.events.push(ev); };
  add('events');
  if (ev.kind === 'camera') add('cameras');
  if (S.view === 'events') evSeen();
  renderNav();
  if (isTool(S.view)) renderTool();
}
function doorbell(d) {
  if (document.hidden) return;
  toast('Det ringer på døren');
  openCams(d.base);
}


// Errors in the browser go to the server log ([klient]), so problems on a phone can be seen there.
const reportError = (kind, msg) => {
  try { navigator.sendBeacon('/api/client-error', JSON.stringify({ kind, msg: String(msg || '').slice(0, 400), v: S.version || '', standalone: !!navigator.standalone, url: location.pathname })); } catch { /* best effort */ }
};
addEventListener('error', (e) => reportError('error', `${e.message} @ ${e.filename?.split('/').pop()}:${e.lineno}`));
addEventListener('unhandledrejection', (e) => reportError('promise', e.reason?.stack || e.reason?.message || e.reason));
boot().catch((e) => {
  reportError('boot', e.stack || e.message);
  if (lockShown || !$('#auth').hidden) return; // the lock screen or login is showing – that is the answer
  const el = document.createElement('div'); el.className = 'boot-fail';
  el.innerHTML = `<div><img src="/favicon.svg?v=2" alt=""><b>Kontrolrum kunne ikke starte</b><p>${esc(e.message || 'Ukendt fejl')}</p><button class="btn primary" type="button">Prøv igen</button></div>`;
  el.querySelector('button').addEventListener('click', () => location.reload());
  document.body.appendChild(el);
});

// ---------- the new design (public/ny/) builds on these; the classic page does not use the exports ----------
// Append names when a module of the new page needs one more (see CONTRACT.md); never export something twice.
export {
  // state and DOM
  S, $, $$, PG, render, setHtml, esc, api, toast, reload, refreshView,
  // who and what is allowed
  isAdminUser, isFamily, canControl, panel, canMusic, toolShown, isTool, toolMeta, TOOL_PAGES, FAMILY_TOOLS, haOk, homeShown,
  // navigation
  setView, hashFor, readHash, applyHash, setNavOpen, navOpen, narrow, setQuery, navLinks, navIcon, openMusicView, desktopOwnSpeaker, musicBottom, renderNav,
  // apps, drawer, dialogs
  openApp, closeApp, canEmbed, embedSrc, appHash, openHref, openDrawer, closeDrawer, renderDrawerLive, renderDrawerForms, openModal, closeModal, renderModal, openCalendar, openCams, openPrice, onAction,
  // services
  svcById, statusOf, statusBadge, isProblem, matches, groupsList, groupOf, groupIcon, serviceCounts, collectAlerts, cardHtml, patchCards, iconHtml, hostOf, linkOf, historyOf, sparkSvg, metricsOf, metersOf, metricHtml, meterRow, camBlock, camList, cardMedia, nowRow, svcNow, hasLogin, favIds, isFav, toggleFav, hydrateCams, containerSwitches, bambuPrinting, bp,
  // updates
  updItems, updCount, updShown, updRunning, updQueued, famUpdCount, renderUpdates, UPD_IC,
  // home
  ent, num, st, unit, urId, agId, serverName, houseName, tickClock, totalClients, priceCardReady, cheapestRun, kr2, haCta, greeting, renderHero, renderKpis, renderAlerts, renderFavorites, renderFamily, renderNow, renderCar, renderHeroCam, heroCamLists, grabFrame, liveWatch, liveReport, onFirstFrame, renderWeather, renderAgenda, nowItems, activeCams, miniPrice, allPrices, hydratePriceCard, loadScenes, sceneState, maControl, ALARM_DA,
  // tool pages
  renderTool, pgLoad, pgWait, toolHead, toolBadge, TOOL_PATH, evUnread, evSeen, hcState, hcEnt, hcTile, hcFind, hcSend, hcClick, HC_ON, heatSend, heatStateOf, heatTarget, heatPending, HVAC_DA, ACT_DA, lvlChip, LEVEL_IC, linkBtns,
  // icons
  I, TI, MI, TAB_IC, STATUS_ICON, WX, wxIcon, MONO,
  // numbers, time, text
  nf, krf, compact, hours, ago, agoLong, since, tm, hhmm, hmc, dayLabel, dayName, pgDayLabel, dayWordDa, initials,
};
