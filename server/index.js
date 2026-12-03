// Kontrolrum server: catalog + secrets in /data, probes and API adapters on a timer,
// Home Assistant over websocket, users with per-user visibility, and everything pushed to the browser over SSE.
import zlib from 'node:zlib';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as store from './store.js';
import { Passkeys } from './passkeys.js';
import { resolve4 } from 'node:dns/promises';
import { AppHosts, APP_COOKIE, appHostName, appSlugFromHost, isLanUrl, safeNext, slug as appSlug } from './apphost.js';
import { probe } from './probe.js';
import { request, joinUrl } from './http.js';
import { adapters, describeAdapters } from './adapters/index.js';
import { haWaitResult, HA_RETRY_MS } from './adapters/hainfo.js';
import { HomeAssistant } from './ha.js';
import { mergeSettings, baseSettings } from './defaults.js';
import { loadSite, createSite, siteNotice } from './site.js';
import { removeOldMusicCard } from './musiccard.js';
import { proxyHttp, proxyUpgrade, openPath, prefixAware } from './proxy.js';
import { guardToken, prepareRequest as haSsoRequest, sameOriginSocket, ssoHead } from './ha-sso.js';
import { Auth, canSee, isAdmin, parseCookies } from './auth.js';
import { loginType, sessionCookies, loginState, ownLoginState, forgetSession, keepCookies, heldCookieNames, keepsWarm, checkSession, sessionRefused, remembersLogin, sessionCsrf, recentlyRefused, needsStoredLogin, LOGIN_TYPES, jarKey, sessionUsers } from './formlogin.js';
import { addApps } from './appseed.js';
import { parseOrigins, frameAncestors, requestHostname } from './embed.js';
import { Updates } from './updates.js';
import { MaUpdate, MA_IMAGE_TEMPLATE } from './maupdate.js';
import { Extras } from './extras.js';
import { FamilyHa, loginMoves } from './familyha.js';
import { settingsPatch } from './settingsvalidate.js';
import { HomeControl } from './home.js';
import { RoomControl } from './rooms.js';
import { PeopleView } from './people.js';
import { CarView } from './car.js';
import { Health } from './health.js';
import { Cloudflare } from './cloudflare.js';
import { checkMusicMsg, isDesktopSpeaker, musicPlayers, sendspinUrl } from './music.js';
import { MassClient } from './mass.js';
import { MassBridge, DIRECT_ENTRY } from './massbridge.js';
import { MassPeople, checkToken, cleanPeople, newPersonId, SHARED } from './masspeople.js';
import { Desktop, desktopRoute } from './desktop.js';
import { DesktopSync } from './desktopsync.js';
import { Devices, RateLimit, WidgetError, checkAction, cleanGrant, cleanMachine, allowedOps, allowedCameras, LEVELS, KEY_PREFIX, kindOf, sensitiveOps, splitAction, bucketWidth, pairUrl, KIND_OPS, ACTION_LIMIT, READ_LIMIT } from './widget.js';
import { servicesSummary } from './servicestatus.js';
import { qrSvg } from './qr.js';
import { SelfUpdate } from './selfupdate.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 8470);
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const HISTORY_LEN = 120;
// Ports for auto-login apps (each app on its own port = no path rewriting). Must be published by Docker.
const PROXY_PORTS = (() => {
  const m = String(process.env.PROXY_PORTS || '').match(/^(\d+)-(\d+)$/);
  return m ? Array.from({ length: Number(m[2]) - Number(m[1]) + 1 }, (_, i) => Number(m[1]) + i) : [];
})();
// ---------- persistent state ----------
// The local setup (DATA_DIR/site.json, server/site.js) is read BEFORE anything is written, so a fresh data folder is told
// from an existing one. A missing or broken file never stops the start: neutral defaults + a notice for administrators.
let { site, state: siteState } = loadSite();
if (!siteState.present) console.warn(`[opsætning] ${siteNotice(siteState).text}`);
let settings = mergeSettings(store.load('settings.json', null), site);
// The installation's defaults (DEFAULT_SETTINGS + site.json): what "Nulstil" goes back to.
let baseDefaults = baseSettings(site);
// Kontrolrum's own addresses: the only pages that may show an "embed" app in an iframe (server/embed.js) – the ones in
// Indstillinger (embed.frameOrigins) and the env FRAME_ORIGINS.
const frameOrigins = () => parseOrigins([...(settings.embed?.frameOrigins || []), process.env.FRAME_ORIGINS || '']);
let services = store.exists('services.json')
  ? store.load('services.json', [])
  : JSON.parse(fs.readFileSync(path.join(ROOT, 'seed', 'services.json'), 'utf8'));
if (!store.exists('services.json')) store.save('services.json', services);
// "Vis inde i Kontrolrum" is the default for every app since 1.40.0 (embed: false = new tab). The old embed: true also
// gave the navigation entry; that is now navLink on its own.
if (services.some((s) => s.embed === true)) {
  for (const s of services) if (s.embed === true) { delete s.embed; s.navLink = true; }
  store.save('services.json', services);
}
// Seed updates for display config (HA metrics/meters/buttons). A field is updated only while it still equals what the seed
// put there last time (tracked by hash), so edits made in the UI are never overwritten.
{
  const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'seed', 'services.json'), 'utf8'));
  const h = (v) => crypto.createHash('sha1').update(JSON.stringify(v ?? null)).digest('hex').slice(0, 12);
  let changed = false;
  for (const svc of services) {
    const sd = seed.find((x) => x.id === svc.id);
    if (!sd) continue;
    svc._seed ||= {};
    for (const k of ['haMetrics', 'haMeters', 'haButtons', 'cameras', 'statusEntity', 'haPrefix', 'special', 'probeUrl']) {
      if (sd[k] === undefined) continue;
      const empty = svc[k] === undefined || (Array.isArray(svc[k]) && !svc[k].length);
      const untouched = svc._seed[k] !== undefined && svc._seed[k] === h(svc[k]);
      if ((empty || untouched) && h(svc[k]) !== h(sd[k])) { svc[k] = sd[k]; changed = true; }
      if (h(svc[k]) === h(sd[k]) && svc._seed[k] !== h(sd[k])) { svc._seed[k] = h(sd[k]); changed = true; }
    }
  }
  if (changed) store.save('services.json', services);
  // Kiosk Warden and Dantherm as programs (1.78.0), once: what is changed or removed afterwards stays that way.
  const migrations = store.load('migrations.json', {});
  if (!migrations.apps178) {
    if (addApps(services, seed)) store.save('services.json', services);
    store.save('migrations.json', { ...migrations, apps178: true });
  }
}
let secrets = store.load('secrets.json', {});
// The direct connection to Music Assistant (server/mass.js), with the token stored for its service.
const massClient = new MassClient();
const mass = new MassBridge({ client: massClient, load: store.load, save: store.save });
const massService = () => services.find((x) => x.adapter === 'musicassistant' && x.url && !x.disabled);
// Music Assistant per person (server/masspeople.js): the persons in settings.music.people, their tokens in secrets only.
const massPeople = new MassPeople({ getPeople: () => settings.music?.people, getToken: (id) => secrets._massPeople?.[id] || null,
  getUrl: () => { const s = massService(); return s ? serviceBase(s) : null; }, libOpts: mass.opts });
function syncMass() {
  const s = massService();
  massClient.configure(s && secrets[s.id]?.token ? { url: serviceBase(s), token: secrets[s.id].token } : { url: null, token: null });
  massPeople.sync();
}
const history = store.load('history.json', {}); // id -> [{t, ms, s}]
const runtime = {}; // id -> { probe, adapter }
const auth = new Auth();
// Builds of the desktop app for its self-update (server/desktop.js), from DATA_DIR/desktop/.
const desktop = new Desktop(path.join(store.DATA_DIR, 'desktop'));
// …which is filled from the GitHub releases of settings.desktopRepo (server/desktopsync.js), with the GitHub token above.
const desktopSync = new DesktopSync({ dir: path.join(store.DATA_DIR, 'desktop'), getSettings: () => settings, getToken: () => secrets._github?.token, api: process.env.KR_GITHUB_API || undefined });
// The music card for the Musik page is part of Kontrolrum (public/vendor/ha-music-card, tools/sync-music-card.sh) and is
// updated with it. 1.99.0–1.100.x fetched it from Smart Home Cards' releases into DATA_DIR/music-card; that folder is removed.
removeOldMusicCard(path.join(store.DATA_DIR, 'music-card'));
// Kontrolrum's own update: a signed request for the host helper (server/selfupdate.js, unraid/update-runner.sh).
const selfUpdate = new SelfUpdate({ dir: path.join(store.DATA_DIR, 'update'), version: VERSION, getSettings: () => settings, getToken: () => secrets._github?.token, api: process.env.KR_GITHUB_API || undefined });
const updatesBox = () => ({ kontrolrum: selfUpdate.status(), desktop: desktopSync.status() });
const passkeys = new Passkeys(auth, () => settings.passkeyHosts || []);
// Device keys for the iOS app's widgets (server/widget.js, docs/widget-api.md).
const devices = new Devices();

const saveServices = () => { store.save('services.json', services); accessCache.clear(); syncMass(); };
const saveSecrets = () => { store.save('secrets.json', secrets, 0o600); syncMass(); };
// fallbacks come from site.json only and are never written into settings.json
const saveSettings = () => { const { fallbacks, ...keep } = settings; store.save('settings.json', keep); accessCache.clear(); };
setInterval(() => store.save('history.json', history), 5 * 60_000);

// ---------- Home Assistant ----------
const ha = new HomeAssistant({
  getSettings: () => settings,
  getAuth: () => secrets._ha,
  setAuth: (a) => { if (a) secrets._ha = a; else delete secrets._ha; saveSecrets(); },
  wantedEntities: (ids, states) => wantedEntities(ids, states),
});
// Pending updates from HA (incl. the Unraid containers) and the install queue – administrators only.
// Music Assistant is also checked directly, because Unraid only looks for new images once a night.
const maUpdate = new MaUpdate({
  getBase: () => { const s = services.find((x) => x.adapter === 'musicassistant' && x.url && !x.disabled); return s ? serviceBase(s) : null; },
  getImage: async () => (ha.status.connected ? (await ha.templateJson(MA_IMAGE_TEMPLATE))?.[0] || null : null),
  getToken: () => secrets._github?.token,
  load: (name) => store.load(name, null),
  save: (name, data) => store.save(name, data),
});
const updates = new Updates({ ha, getSettings: () => settings, maUpdate });
// Event log, phone notifications and the tool pages (containers, cameras, energy, leaving home, watch, backup, ask).
const home = new HomeControl(ha, () => settings);
const roomCtl = new RoomControl(ha, () => settings.home?.rooms, () => ha.subscribe().catch(() => {}));
const peopleView = new PeopleView(ha, request);
const carView = new CarView(ha, () => settings.car);
ha.on('status', () => { if (ha.status.connected && !roomCtl.rooms) roomCtl.load().catch(() => {}); });
const extras = new Extras({
  ha, adapters, canSee, serviceBase: (svc) => serviceBase(svc),
  getSettings: () => settings, getServices: () => services, getRuntime: () => runtime, getSecrets: () => secrets,
  getUpdates: () => updates.state(), getCams: () => protectCams,
  camFrame: async (base) => {
    const cam = protectCams.find((c) => c.base === base);
    const g = cam ? await g2Source(cam).catch(() => null) : null;
    if (!g) return null;
    const r = await request(joinUrl(g.g2.url, `api/frame.jpeg?src=${encodeURIComponent(g.src)}`), { timeout: 8000, maxBytes: 3_000_000 });
    return r.ok ? r.raw : null;
  },
});
// Familie-HA and Sundhed (administrators only): read-only status of the family's HAs and of the house's own watchdogs.
const familyHa = new FamilyHa({ ha, getSettings: () => settings, getSecrets: () => secrets, saveSecrets: () => saveSecrets(), addEvent: (...a) => extras.add(...a) });
const cloudflare = new Cloudflare({ getSettings: () => settings, getSecrets: () => secrets, saveSecrets: () => saveSecrets() });
const health = new Health({ ha, getSettings: () => settings, backups: () => extras.backups(), addEvent: (...a) => extras.add(...a), cloudflare });
const ADMIN_KINDS = new Set(['familyha', 'health']);
let haLinks = {}; // service id -> { container, kuma }
let protectCams = []; // [{ base, name, camera, sensors }] discovered from UniFi Protect entities
let haCamEntities = []; // every camera.* in HA [{ id, name, protect }] – the choices under Indstillinger › Kameraer
const CAM_SENSORS = ['motion', 'person_detected', 'vehicle_detected', 'animal_detected'];
let kumaPrefixes = [];

function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''); }
const KUMA_SUFFIX = /_(status(_\d+)?|response_time|uptime_30_days|uptime_1_day|certificate_expiry|monitored_url|monitored_hostname|monitored_port)$/;

// Every entity id in the price card's config, plus the ones it reads by itself.
function priceCardIds() {
  const pc = settings.priceCard; if (!pc?.url) return [];
  const out = new Set(pc.entities || []);
  const walk = (v) => { if (typeof v === 'string') { if (/^[a-z_]+\.[a-z0-9_]+$/.test(v)) out.add(v); } else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(pc.config); return [...out];
}

// The entities that decide whether a camera belongs on the front page (overview.camWhen).
function camWhenIds() {
  const w = settings.overview?.camWhen; if (!w || typeof w !== 'object') return [];
  return Object.values(w).flat().map((c) => c?.entity).filter((id) => typeof id === 'string' && /^[a-z_]+\.[a-z0-9_]+$/.test(id));
}

// The weather integration's own entities (the weather page): sensor./binary_sensor./image.<prefix>_*
const wxPrefix = () => String(settings.overview?.weatherPrefix || settings.fallbacks?.weatherPrefix || '').replace(/[^a-z0-9_]/g, '');
const isWxEntity = (id) => !!wxPrefix() && new RegExp(`^(sensor|binary_sensor|image)\\.${wxPrefix()}_`).test(id);

function wantedEntities(ids, states) {
  const want = new Set([...priceCardIds(), ...camWhenIds()]);
  if (ids.includes('sun.sun')) want.add('sun.sun');
  for (const id of ids) if (isWxEntity(id)) want.add(id);
  const res = settings.ha.patterns.map((p) => new RegExp(p));
  for (const id of ids) if (res.some((r) => r.test(id))) want.add(id);
  for (const v of [...Object.values(settings.overview), ...Object.values(settings.car || {})]) if (typeof v === 'string' && v.includes('.')) want.add(v);
  for (const id of health.wanted(ids)) want.add(id);
  for (const id of roomCtl.wanted()) want.add(id);                // Styring: every lamp, button and sensor in the rooms
  { const has = new Set(ids); for (const id of widgetWanted()) if (has.has(id)) want.add(id); }
  // Uptime Kuma: every sensor.<x>_monitor_type marks a monitor.
  const kumaTypes = new Set(['http', 'port', 'ping', 'keyword', 'dns', 'docker', 'push', 'json-query']);
  kumaPrefixes = states.filter((s) => /^sensor\..+_monitor_type$/.test(s.entity_id) && kumaTypes.has(s.state)).map((s) => s.entity_id.slice(7, -13));
  for (const p of kumaPrefixes) for (const id of ids) if (id.startsWith(`sensor.${p}_`) && KUMA_SUFFIX.test(id)) want.add(id);
  const links = {};
  for (const svc of services) {
    for (const e of serviceHaIds(svc)) want.add(e);
    if (svc.haPrefix) { const re = new RegExp(`^[a-z_]+\\.${svc.haPrefix}_`); for (const id of ids) if (re.test(id)) want.add(id); }
    const l = {};
    if (svc.container && settings.ha.containerPattern) {
      const re = new RegExp(settings.ha.containerPattern.replace('{slug}', slug(svc.container)));
      l.container = ids.find((id) => re.test(id)) || null;
      if (l.container) want.add(l.container);
    }
    if (svc.kuma && kumaPrefixes.includes(svc.kuma)) l.kuma = svc.kuma;
    links[svc.id] = l;
  }
  haLinks = links;
  // UniFi Protect cameras: one snapshot entity per camera (medium channel if available) + its detection sensors.
  const byBase = new Map();
  for (const id of ids) {
    const m = id.match(/^camera\.(.+)_(medium|high)_resolution_channel$/);
    if (!m || !ids.includes(`binary_sensor.${m[1]}_motion`)) continue;
    const cur = byBase.get(m[1]);
    if (!cur || m[2] === 'medium') byBase.set(m[1], { base: m[1], camera: id });
  }
  const nameOf = (base) => {
    const hi = states.find((x) => x.entity_id === `camera.${base}_high_resolution_channel`)?.attributes?.friendly_name || '';
    return hi.split(' - ')[0] || base.replace(/_/g, ' ');
  };
  protectCams = [...byBase.values()].map((c) => ({ ...c, name: nameOf(c.base), sensors: CAM_SENSORS.map((k) => `binary_sensor.${c.base}_${k}`).filter((x) => ids.includes(x)) }));
  // Every other camera in HA (Reolink, Frigate, generic, …) that the admin picked under Indstillinger › Kameraer
  // (settings.overview.extraCams): its snapshot through HA, no detection sensors. Protect's own channels are found above.
  const camName = (id) => states.find((x) => x.entity_id === id)?.attributes?.friendly_name || id.slice(7).replace(/_/g, ' ');
  haCamEntities = ids.filter((id) => /^camera\.[a-z0-9_]+$/.test(id)).map((id) => ({ id, name: camName(id), protect: protectCams.some((c) => c.camera === id) || /_(medium|high|low)_resolution_channel$/.test(id) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'da'));
  for (const id of [].concat(settings.overview?.extraCams || [])) {
    if (typeof id !== 'string' || !/^camera\.[a-z0-9_]+$/.test(id) || !ids.includes(id)) continue;
    const base = id.slice(7);
    if (protectCams.some((c) => c.camera === id || c.base === base)) continue;
    protectCams.push({ base, camera: id, name: camName(id), sensors: [], extra: true });
  }
  protectCams.sort((a, b) => a.name.localeCompare(b.name, 'da'));
  for (const c of protectCams) { want.add(c.camera); c.sensors.forEach((x) => want.add(x)); }
  accessCache.clear();
  return want;
}

// Every HA entity a service shows or controls through its config.
function serviceHaIds(svc) {
  return [...(svc.haEntities || []), ...(svc.haMetrics || []).map((m) => m.entity), ...(svc.haMeters || []).map((m) => m.entity), ...(svc.haButtons || []).map((b) => b.entity), ...(svc.cameras || []).map((c) => c.entity || c), svc.statusEntity].filter(Boolean);
}

// ---------- per-user access to HA data ----------
// Panels on the overview each need a slice of HA; services bring their own linked entities.
// unraid / unifi: the host's and the network's entity names differ from home to home – Indstillinger (ha.panels).
const reList = (l) => [].concat(l || []).flatMap((x) => { try { return [new RegExp(x)]; } catch { return []; } });
let panelRe = { key: null, v: {} };
const SPECIAL_RE = {
  get unraid() { return panelRes().unraid; },
  get unifi() { return panelRes().unifi; },
  'adguard-ha': [/\.adguard_home_/],
  ma: [/^media_player\./],
  ha: [/^sensor\.system_monitor_/, /^sensor\.(home_assistant_uptime|backup_last_successful_automatic_backup|backup_next_scheduled_automatic_backup|ops_db_health_score)$/, /^binary_sensor\.backups_stale$/],
};
function panelRes() {
  const p = settings.ha?.panels || {}; const key = JSON.stringify(p);
  if (panelRe.key !== key) panelRe = { key, v: { unraid: reList(p.unraid), unifi: reList(p.unifi) } };
  return panelRe.v;
}
let priceCardJs = null; // { url, at, body }
const accessCache = new Map(); // user id -> Set of entity ids

function panelAllows(user, id) {
  const o = settings.overview;
  if (id === o.weather || id === o.outdoorTemp || id.startsWith('weather.') || id === 'sun.sun') return true;
  if (user.panels.home && (id.startsWith('person.') || id.startsWith('media_player.') || id === o.alarm || id === o.power)) return true;
  if (user.panels.energy && ([o.price, o.carBattery, o.carRange].includes(id) || Object.values(settings.car || {}).includes(id) || priceCardIds().includes(id))) return true;
  if (user.panels.cameras && (protectCams.some((c) => c.camera === id || c.sensors.includes(id)) || camWhenIds().includes(id))) return true;
  if (user.panels.server) {
    if (id.startsWith('person.')) return false;
    if (settings.ha.patterns.some((p) => !p.includes('person') && new RegExp(p).test(id))) return true;
    if (kumaPrefixes.some((p) => id.startsWith(`sensor.${p}_`) && KUMA_SUFFIX.test(id))) return true;
    if (id === o.haCore) return true;
  }
  return false;
}

function serviceAllows(svc, id) {
  const l = haLinks[svc.id] || {};
  if (l.container === id) return true;
  if (serviceHaIds(svc).includes(id)) return true;
  if (svc.haPrefix && new RegExp(`^[a-z_]+\\.${svc.haPrefix}_`).test(id)) return true;
  const k = l.kuma || svc.kuma;
  if (k && id.startsWith(`sensor.${k}_`) && KUMA_SUFFIX.test(id)) return true;
  return (SPECIAL_RE[svc.special] || []).some((r) => r.test(id));
}

function allowedEntities(user) {
  if (isAdmin(user)) return null; // everything
  if (accessCache.has(user.id)) return accessCache.get(user.id);
  const mine = services.filter((s) => canSee(user, s));
  const set = new Set();
  for (const id of [...ha.states.keys(), ...(mass.active ? mass.ids() : [])]) if (panelAllows(user, id) || mine.some((s) => serviceAllows(s, id))) set.add(id);
  accessCache.set(user.id, set);
  return set;
}

// The weather integration's ~130 entities (some with long hourly `timer` lists) reach the browser only through the weather
// page (/api/x/weather), never in the state push – except one the settings name (an outdoor temperature on the front page).
const wxPushed = (id) => !isWxEntity(id) || Object.values(settings.overview).includes(id);
function filterStates(user, states) {
  const allow = allowedEntities(user);
  return Object.fromEntries(Object.entries(states).filter(([id]) => (!allow || allow.has(id)) && wxPushed(id)));
}
const seesCounts = (u) => isAdmin(u) || u.panels.server || u.panels.home;
function linksFor(user) {
  return Object.fromEntries(Object.entries(haLinks).filter(([id]) => { const s = services.find((x) => x.id === id); return s && canSee(user, s); }));
}

ha.on('status', () => broadcastEach('ha-status', (u) => haPublic(u)));
// "Home Assistant skal genstartes" (user 2026-11-16): HA's own repairs that ask for a restart – HACS after an update
// ("restart_required"), core and integrations alike. Checked every 5 minutes; Kontrolrum only says so, it never restarts HA.
let haRestart = [];
async function checkHaRestart() {
  if (!ha.status.connected) return;
  const r = await ha.send({ type: 'repairs/list_issues' }).catch(() => null);
  if (!r) return;
  const list = (r.issues || []).filter((i) => !i.ignored && !i.dismissed_version && /restart/i.test(`${i.translation_key || ''} ${i.issue_id || ''}`))
    .map((i) => i.translation_placeholders?.name || i.translation_placeholders?.integration || i.domain).filter(Boolean);
  const names = [...new Set(list)].sort();
  if (names.join('|') !== haRestart.join('|')) {
    if (names.length && !haRestart.length) extras.add('ha', 'warning', `Home Assistant skal genstartes${names.length ? `: ${names.join(', ')}` : ''}`);
    console.log(`[HA] genstart påkrævet: ${names.length ? names.join(', ') : 'nej'}`);
    haRestart = names; broadcastEach('ha-status', (u) => haPublic(u));
  }
}
setInterval(() => checkHaRestart().catch(() => {}), 5 * 60_000);
setTimeout(() => checkHaRestart().catch(() => {}), 20_000);
ha.on('status', () => { if (ha.status.connected) setTimeout(() => checkHaRestart().catch(() => {}), 10_000); });
const camsFor = (u) => (isAdmin(u) || u.panels.cameras ? protectCams : []);
// Media types offered in the music panel's favourites (and allowed to be played).
const MA_TYPES = ['playlist', 'radio', 'album', 'artist', 'track', 'podcast', 'audiobook'];
const maFor = (u) => { const allow = allowedEntities(u); return ((mass.active ? mass.ids() : ha.maPlayers) || []).filter((id) => !allow || allow.has(id)); };
// The states the pages get: Home Assistant's, with the Music Assistant players from the direct connection while it works.
const liveStates = () => (mass.active ? { ...ha.snapshot(), ...mass.states() } : ha.snapshot());
const liveState = (id) => (mass.active && mass.state(id)) || ha.states.get(id);
const pushFull = () => broadcastEach('ha-full', (u) => ({ states: filterStates(u, liveStates()), links: linksFor(u), cams: camsFor(u), ma: maFor(u) }));
const pushDelta = (d) => broadcastEach('ha-delta', (u) => { const f = filterStates(u, d); return Object.keys(f).length ? f : null; });
ha.on('full', pushFull);
ha.on('delta', (d) => pushDelta(mass.active ? mass.strip(d) : d));
mass.on('delta', pushDelta);
mass.on('mode', () => { accessCache.clear(); pushFull(); });
// What HA knows about the players is remembered for the direct connection: which entity is which player, and the music
// card's speakers. A moment after "full", when the states (the players' names) have arrived.
function learnMass() {
  if (ha.maUnique?.size) mass.learn([...ha.maUnique].map(([entity_id, player_id]) => ({ entity_id, player_id, hidden: !!ha.maInfo?.players?.get(entity_id)?.hidden, name: ha.states.get(entity_id)?.a?.friendly_name || null })));
  if (ha.status.connected) ha.musicCardConfig().then((c) => mass.rememberCard(c)).catch(() => {});
}
ha.on('full', () => setTimeout(learnMass, 1500).unref?.());
ha.on('delta', (d) => extras.onDelta(d));
ha.on('full', () => extras.seed(ha.snapshot()));
ha.on('status', (st) => extras.onHaStatus(st));
const seesEvents = (u) => isAdmin(u) || u.panels.server;
const seesCameras = (u) => isAdmin(u) || u.panels.cameras;
extras.on('event', (ev) => broadcastEach('kr-event', (u) => (ev.kind === 'camera' || ev.kind === 'doorbell' ? (seesCameras(u) ? ev : null) : ADMIN_KINDS.has(ev.kind) ? (isAdmin(u) ? ev : null) : seesEvents(u) ? ev : null)));
extras.on('doorbell', (d) => broadcastEach('doorbell', (u) => (seesCameras(u) ? d : null)));
ha.on('counts', (c) => broadcastEach('ha-counts', (u) => (seesCounts(u) ? c : null)));
{
  // Progress comes in bursts (percentages, several entities): at most one push per half second.
  let t = null;
  updates.on('change', () => { if (!t) t = setTimeout(() => { t = null; const st = updates.state(); broadcastEach('updates', (u) => (isAdmin(u) ? st : null)); }, 500); });
  let dt = null;
  desktopSync.on('change', () => { if (!dt) dt = setTimeout(() => { dt = null; const st = desktopSync.status(); broadcastEach('desktop-sync', (u) => (isAdmin(u) ? st : null)); }, 300); });
  let ot = null;
  const pushBox = () => { if (!ot) ot = setTimeout(() => { ot = null; const st = updatesBox(); broadcastEach('opdateringer', (u) => (isAdmin(u) ? st : null)); }, 300); };
  selfUpdate.on('change', pushBox); desktopSync.on('change', pushBox);
  // Installed/failed updates go to the event log.
  const seen = {};
  updates.on('change', () => {
    for (const st of updates.job?.steps || []) {
      if (seen[st.id] === st.status) continue;
      seen[st.id] = st.status;
      if (st.status === 'done' || st.status === 'failed') extras.onUpdateDone(st.name || st.id, st.status === 'done', st.error);
    }
  });
}

function haPublic(user) {
  const a = secrets._ha;
  const base = { connected: ha.status.connected, version: ha.status.version, error: ha.status.error };
  return isAdmin(user) ? { ...ha.status, ...base, restart: haRestart, mode: a?.mode || (a?.token ? 'token' : null), configured: ha.hasAuth() } : base;
}

// ---------- probes & adapters ----------
function serviceBase(svc) { return svc.apiUrl || svc.url; }
// A stored login, key or SSO secret goes to the service's address and its API-URL – and only to the hosts it was saved for
// (1.103.1): a change that points one of them at another host, or from https down to http, must say whether the login follows
// (keepLogin) or is cleared.
const newHosts = (before, after) => loginMoves([before.url, before.apiUrl], [after.url, after.apiUrl]);
const keepLoginAsk = (name, hosts) => ({ error: `Adressen peger nu på ${hosts.join(', ')}. Vælg, om det gemte login til ${name} skal følge med.`, keepLogin: { name, hosts } });
const SSO_LOGIN_TYPES = new Set(['fleetdeck', 'spamfilter', 'dantherm', 'warden']);
function loginOf(svc) {
  const c = secrets[svc.id];
  // FleetDeck, Spamfilter, Dantherm and Kiosk Warden with an SSO key need only the user name (Kontrolrum signs a short assertion instead of a password).
  if (c?.loginUser && (c?.loginPass || (c?.ssoSecret && SSO_LOGIN_TYPES.has(loginType(svc))))) return c;
  // AdGuard Home: the status login (Brugernavn/Adgangskode under API-nøgler) is the same AdGuard user, and AdGuard takes
  // it as HTTP Basic on every page too – so it opens logged in without storing the password a second time.
  if (svc.adapter === 'adguard' && loginType(svc) === 'basic' && c?.username && c?.password) return { ...c, loginUser: c.username, loginPass: c.password };
  return null;
}
// The login a Kontrolrum user is let in with (1.104.0). With an SSO key (FleetDeck, Spamfilter, Dantherm, Kiosk Warden) the
// assertion names the user's own app user when the admin has linked one under Tjenester → <tjeneste> → Login (svc.ssoUsers:
// Kontrolrum user id → user name in the app, e.g. "anna"); without a link it is the stored "Automatisk login" user, as
// before. Either way the session is the Kontrolrum user's own (sessionFor), so two people never share one. A linked user is
// never logged in with the stored password: that belongs to the stored user, not to them.
function loginFor(user, svc) {
  const base = loginOf(svc);
  if (!base || !user?.id || !base.ssoSecret || !SSO_LOGIN_TYPES.has(loginType(svc))) return base;
  const linked = svc.ssoUsers?.[user.id];
  if (!linked) return { ...base, sessionFor: user.id };
  const { loginPass, ...rest } = base;
  return { ...rest, loginUser: linked, sessionFor: user.id };
}
// How the proxy logs in: null = HTTP Basic, else the app's own login page (cookie kept server-side).
function authFor(svc, login) {
  const type = loginType(svc);
  const key = jarKey(svc, login);
  return type === 'basic' || type === 'none' ? null
    : { type, getCookies: (force, sentWith) => sessionCookies(svc, login, force, sentWith), keep: (sentWith, setCookie) => keepCookies(svc, sentWith, setCookie, login), held: () => heldCookieNames(svc, login), refused: (sentWith) => sessionRefused(svc, sentWith, login), csrf: () => sessionCsrf(key), stuck: () => recentlyRefused(key) };
}
function loginHintFor(user, svc) {
  if (mayAutoLogin(user, svc)) return null;
  if (remembersLogin(svc)) return 'once';
  const type = loginType(svc);
  return type !== 'none' && type !== 'basic' ? 'manual' : null;
}
// SSO in use: an SSO key stored and a login method that signs with it (loginFor names the person's own app user).
const ssoActive = (svc) => !!secrets[svc.id]?.ssoSecret && SSO_LOGIN_TYPES.has(loginType(svc));
// A person linked to their own app user is only ever logged in as that user: without SSO (the key removed, another login
// method) they see the app's own login page – never the stored "Automatisk login" user's session or password.
const linkedWithoutSso = (user, svc) => !!user?.id && svc.ssoUsers?.[user.id] !== undefined && !ssoActive(svc);
const mayAutoLogin = (user, svc) => loginType(svc) !== 'none' && !!loginOf(svc) && canSee(user, svc) && (isAdmin(user) || user.rights.autologin) && !linkedWithoutSso(user, svc);

function publicService(svc, user) {
  const r = runtime[svc.id] || {};
  const h = history[svc.id] || [];
  const ups = h.filter((x) => x.s === 'up').length;
  const { _seed, ...plain } = svc;
  const out = {
    ...plain,
    autoLogin: mayAutoLogin(user, svc),
    // The app bar's hint when Kontrolrum can't log in for you: "once" = the app remembers its own login on this address
    // (Jellyfin, Plex, HA …), "manual" = Kontrolrum could, but has no login stored (or this user may not use it).
    loginHint: loginHintFor(user, svc),
    // A navigation entry that opens the app logged in: only for those who may use its auto-login – and for an admin, who
    // sees the app's own login page while Kontrolrum has no login for it yet.
    navLink: !!svc.navLink && !!svc.url && canSee(user, svc) && (isAdmin(user) || mayAutoLogin(user, svc)),
    // Shown inside Kontrolrum (iframe on the app's own Kontrolrum port, or its own name through the tunnel).
    embed: embedOn(svc),
    // Can be opened on its own name through the tunnel (kr-<id>.example.com). An app that builds its addresses from
    // X-Forwarded-Prefix (FleetDeck) needs no name of its own: through the tunnel it runs under /open/<id>/ on
    // Kontrolrum's own host (proxyPath), so no DNS record is needed for it (kr-fleetdeck had none – user 2026-11-16).
    hostOpen: hostable(svc) && (!prefixAware(svc) || hostDns.get(svc.id) === true),
    prefixOpen: prefixAware(svc),
    ...openInfo(svc, user),
    probeResult: svc.monitor === false ? null : (r.probe || null),
    adapterResult: svc.monitor === false ? null : (r.adapter || null),
    history: h.slice(-60),
    uptimePct: h.length ? Math.round((ups / h.length) * 1000) / 10 : null,
  };
  if (isAdmin(user)) {
    out.secretsSet = Object.keys(secrets[svc.id] || {}).filter((k) => secrets[svc.id][k]);
    if (svc.adapter === 'musicassistant') out.massStatus = massClient.publicStatus();
    out.loginType = loginType(svc);
    out.loginTypeSet = svc.loginType || ''; // the stored choice ('' = from the adapter)
    // Nothing stored yet for an app that is opened through its login recipe: said in the app bar and the login panel.
    // loginStatus is the stored "Automatisk login" user's (the shared session, kept warm for that); with SSO the admin's own
    // session (their own app user when linked) is told apart as ownLoginStatus.
    out.loginStatus = loginState(svc.id) || (needsStoredLogin(svc) && !loginOf(svc) ? { ok: false, missing: true, error: 'Intet login gemt – udfyld "Automatisk login" én gang' } : null);
    out.ownLoginStatus = ssoActive(svc) ? ownLoginState(svc.id, user.id) : null;
    if (svc.ssoUsers?.[user.id] !== undefined) out.ownSsoUser = svc.ssoUsers[user.id];
    out.navLinkSet = !!svc.navLink; // the stored choice (navLink above is only true while auto-login works)
    out.embedSet = embedOn(svc);
  }
  else { out.secretsSet = []; delete out.options; delete out.ssoUsers; }
  return out;
}
const servicesFor = (user) => services.filter((s) => canSee(user, s)).map((s) => publicService(s, user));

// ---------- apps on their own name through the tunnel (server/apphost.js) ----------
const appHosts = new AppHosts();
const appDomain = () => settings.appDomain || '';
// Kontrolrum's public address (the first Face ID name); '' until it is set up.
const kontrolrumOrigin = () => ((settings.passkeyHosts || [])[0] ? `https://${settings.passkeyHosts[0]}` : '');
const hostable = (svc) => !!appDomain() && !!svc.url && isLanUrl(svc.url);
// Does kr-<id>.<appDomain> exist in DNS? Checked for the prefix-aware apps (FleetDeck), which can also run under /open/<id>/:
// with a name they open like every other app (user 2026-11-16: "de skal begge komme som app"), without one under /open/.
const hostDns = new Map();
async function checkAppHosts() {
  let changed = false;
  for (const svc of services.filter((x) => hostable(x) && prefixAware(x))) {
    const ok = await resolve4(appHostName(svc.id, appDomain())).then((a) => a.length > 0, () => false);
    if (hostDns.get(svc.id) !== ok) { hostDns.set(svc.id, ok); changed = true; }
  }
  if (changed) pushServices();
}
setInterval(() => checkAppHosts().catch(() => {}), 5 * 60_000);
// The auto-login apps that can tell whether their session still holds (FleetDeck, Spamfilter): checked every 5 minutes
// and logged in again ahead of time, so an app opened from Kontrolrum is always logged in (formlogin.js checkSession).
// Every Kontrolrum user's own session (SSO) too – and one whose user is gone or has lost the right is dropped.
async function warmSessions() {
  for (const svc of services.filter((x) => x.url && !x.disabled && keepsWarm(x) && loginOf(x))) {
    const ok = await checkSession(svc, loginOf(svc)).catch(() => null);
    if (ok === false) console.log(`[login] ${svc.name}: kunne ikke logge ind – ${loginState(svc.id)?.error || 'ukendt fejl'}`);
    for (const id of sessionUsers(svc.id)) {
      const u = auth.byId(id);
      if (!u || !mayAutoLogin(u, svc)) { forgetSession(svc.id, id); continue; }
      const mine = await checkSession(svc, loginFor(u, svc)).catch(() => null);
      if (mine === false) console.log(`[login] ${svc.name} (${u.username}): kunne ikke logge ind – ${loginState(svc.id, id)?.error || 'ukendt fejl'}`);
    }
  }
}
setInterval(() => warmSessions().catch(() => {}), 5 * 60_000);
// "Vis inde i Kontrolrum": on unless switched off for the app (the browser still needs its port or its own name).
const embedOn = (svc) => svc.embed !== false && !!svc.url;
// undefined: not an app name (Kontrolrum itself); null: a name under the domain that isn't one of the apps.
function appSvc(req) {
  const host = requestHostname(req.headers.host);
  if (!appDomain() || !host || !host.endsWith(`.${appDomain()}`) || (settings.passkeyHosts || []).includes(host)) return undefined;
  const sl = appSlugFromHost(host, appDomain());
  return (sl && services.find((s) => appSlug(s.id) === sl && hostable(s))) || null;
}
function appUser(req, svc) {
  const key = appHosts.sessionKey(parseCookies(req.headers.cookie)[APP_COOKIE], svc.id);
  const user = auth.userFromSessionKey(key);
  return user && canSee(user, svc) ? user : null;
}
// The stored login only for those who may use it; everybody else gets the app's own login page.
const appLogin = (user, svc) => (mayAutoLogin(user, svc) ? loginFor(user, svc) : null);
// Home Assistant on its own port or name: an admin is already signed in through Kontrolrum's connection to that same HA (server/ha-sso.js).
function haSso(user, svc) {
  if (!user || !isAdmin(user) || svc?.special !== 'ha' || !ha.hasAuth()) return false;
  try { return new URL(svc.url).origin === new URL(ha.url).origin; } catch { return false; }
}
function proxyAppPage(req, res, user, svc, login, frame) {
  const pass = (rq, head = null) => proxyHttp(rq, res, svc, login, '/', true, true, login ? authFor(svc, login) : null, frame, head);
  if (!haSso(user, svc)) {
    if (svc?.special !== 'ha') return pass(req);
    return guardToken(req, res, svc.url).then((rq) => rq && pass(rq)).catch((e) => {
      console.error('[ha-sso]', e.message);
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Home Assistant svarede ikke');
    });
  }
  return haSsoRequest(req, res, () => ha.accessToken(), svc.url).then((rq) => rq && pass(rq, ssoHead())).catch((e) => {
    console.error('[ha-sso]', e.message);
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Kontrolrum kunne ikke logge ind i Home Assistant');
  });
}
async function proxyAppSocket(req, socket, head, user, svc, login) {
  const sso = haSso(user, svc) && req.url.split('?')[0] === '/api/websocket' && sameOriginSocket(req);
  const token = sso ? await ha.accessToken().catch(() => null) : null;
  return proxyUpgrade(req, socket, head, svc, login, '/', true, true, login ? authFor(svc, login) : null, token);
}
function appHostRequest(req, res, url, svc) {
  if (!svc) return send(res, 404, 'Ukendt app');
  if (url.pathname === '/__kr/enter') {
    const sid = appHosts.enter(url.searchParams.get('t'), svc.id);
    if (!sid) return loginWall(req, res, 403, 'Linket er udløbet – åbn appen fra Kontrolrum igen', kontrolrumOrigin());
    return send(res, 302, '', { location: safeNext(url.searchParams.get('next')), 'cache-control': 'no-store',
      'set-cookie': `${APP_COOKIE}=${sid}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 86400}` });
  }
  const user = appUser(req, svc);
  if (!user) {
    // A page: fetch a new ticket from Kontrolrum (logged in there = straight back; otherwise its login page).
    if (req.method === 'GET' && /text\/html/.test(req.headers.accept || '')) {
      return send(res, 302, '', { location: `${kontrolrumOrigin()}/api/open/${encodeURIComponent(svc.id)}?next=${encodeURIComponent(safeNext(req.url))}`, 'cache-control': 'no-store' });
    }
    return send(res, 401, 'Log ind i Kontrolrum først');
  }
  const login = appLogin(user, svc);
  return proxyAppPage(req, res, user, svc, login, embedOn(svc) ? [kontrolrumOrigin()].filter(Boolean) : null);
}

// ---------- auto-login ports ----------
const portMap = store.load('proxy-ports.json', {}); // service id -> port
const portServers = new Map(); // port -> http.Server

// Every app on the home network (and every auto-login app) has its own port. The stored login is only added for
// those who may use it; others see the app's own login page.
const wantsPort = (s) => !!s.url && (!!loginOf(s) || isLanUrl(s.url));
function portRequest(port, req) {
  const svc = services.find((s) => portMap[s.id] === port);
  const user = auth.userFromReq(req);
  if (!svc || !wantsPort(svc)) return { status: 404, msg: 'Ingen tjeneste på denne port' };
  if (!user) return { status: 401, msg: 'Log ind i Kontrolrum først' };
  if (!canSee(user, svc)) return { status: 403, msg: 'Du har ikke adgang til denne app' };
  return { svc, user, login: mayAutoLogin(user, svc) ? loginFor(user, svc) : null };
}

function syncProxyPorts() {
  // Auto-login apps first, so they keep their port when the range runs short.
  const want = [...services.filter((s) => loginOf(s) && s.url), ...services.filter((s) => !loginOf(s) && wantsPort(s))].map((s) => s.id);
  for (const id of Object.keys(portMap)) if (!want.includes(id) || !PROXY_PORTS.includes(portMap[id])) delete portMap[id];
  for (const id of want) {
    if (portMap[id]) continue;
    const free = PROXY_PORTS.find((p) => !Object.values(portMap).includes(p));
    if (free) portMap[id] = free;
  }
  store.save('proxy-ports.json', portMap);
  for (const port of Object.values(portMap)) {
    if (portServers.has(port)) continue;
    const srv = http.createServer((req, res) => {
      if (!isLocalNet(req.socket.remoteAddress)) return rejectRemote(res);
      const r = portRequest(port, req);
      if (!r.svc) return loginWall(req, res, r.status, r.msg);
      // "embed": Kontrolrum's page on this same host may show the app in an iframe (nothing changes for other apps).
      const frame = embedOn(r.svc) ? frameAncestors(req.headers.host, { origins: frameOrigins(), port: PORT }) : null;
      proxyAppPage(req, res, r.user, r.svc, r.login, frame);
    });
    srv.on('upgrade', (req, socket, head) => {
      if (!isLocalNet(req.socket.remoteAddress)) return socket.destroy();
      const r = portRequest(port, req);
      if (!r.svc) return socket.destroy();
      proxyAppSocket(req, socket, head, r.user, r.svc, r.login);
    });
    srv.on('error', (e) => console.error(`Port ${port}:`, e.message));
    srv.listen(port);
    portServers.set(port, srv);
  }
}

// A friendly page instead of a bare 401 when someone opens an auto-login link without being logged in.
function loginWall(req, res, status, msg, back = `http://${String(req.headers.host || '').replace(/:\d+$/, '')}:${PORT}/`) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Kontrolrum</title>
    <body style="font:15px system-ui;background:#0a0c11;color:#f4f5f7;display:grid;place-items:center;height:100vh;margin:0">
    <div style="text-align:center"><p>${msg}</p><p><a style="color:#5b9cf0" href="${back}" target="_top">Gå til Kontrolrum</a></p></div>`);
}

function openInfo(svc, user) {
  if (!svc.url) return { openUrl: svc.url };
  const auto = mayAutoLogin(user, svc);
  const port = portMap[svc.id];
  // proxyPath: the same app logged in under /open/<id>/ – used through the tunnel, where the port can't be reached.
  if (port) { const u = new URL(svc.url); return { openPort: port, openUrl: u.pathname + u.search, ...(auto ? { proxyPath: openPath(svc) } : {}) }; }
  return { openUrl: auto ? openPath(svc) : svc.url };
}

async function runProbe(svc) {
  if (svc.monitor === false) return;
  if (svc.disabled || svc.probe === 'none' || svc.probe === 'browser' || !svc.url) return;
  const login = loginOf(svc);
  const target = svc.probeUrl || svc.url;
  // Probe without login first: some apps (AdGuard) hash the password on every request, which adds ~100 ms.
  // Only a page that asks for Basic auth gets the stored login, to check that it still works.
  let headers = {};
  let p = await probe(target, headers);
  // Glances keeps one API version per release (4.x answers /api/4 only, 3.x /api/3 only): a probe address with the other
  // version is not an outage (the kiosk went 3 → 4, 2026-11-16) – ask the other version before calling it down
  if (p.code === 404 && /\/api\/[34]\//.test(target)) { const alt = target.replace(/\/api\/([34])\//, (m, v) => `/api/${v === '3' ? 4 : 3}/`); const q = await probe(alt, headers); if (q.code && q.code < 400) p = q; }
  const basicLogin = p.code === 401 && login && loginType(svc) === 'basic' && !svc.probeUrl;
  if (basicLogin) { headers = { Authorization: 'Basic ' + Buffer.from(`${login.loginUser}:${login.loginPass}`).toString('base64') }; p = await probe(target, headers); }
  // One slow or dropped answer is not an outage: try once more before calling it down.
  if (p.state === 'down') { await new Promise((r) => setTimeout(r, 2000)); p = await probe(target, headers); }
  if (basicLogin && p.code === 401) { p.state = 'warn'; p.error = 'Login afvist – tjek brugernavn/adgangskode'; }
  const prevState = runtime[svc.id]?.probe?.state;
  runtime[svc.id] = { ...(runtime[svc.id] || {}), probe: p };
  extras.onProbe(svc, prevState, p);
  const h = (history[svc.id] ||= []);
  h.push({ t: p.at, ms: p.ms, s: p.state });
  if (h.length > HISTORY_LEN) h.splice(0, h.length - HISTORY_LEN);
}

// Home Assistant away since (server start counts): the cards that read through HA wait a moment before they say "API-fejl".
let haDownSince = Date.now();
const haRetry = new Map(); // service id -> timer of the next try while HA comes back
ha.on('status', (st) => {
  if (ha.status.connected) {
    haDownSince = null;
    // the cards waiting for HA are fetched at once instead of at the next round
    const waiting = services.filter((s) => runtime[s.id]?.adapter?.waiting);
    for (const s of waiting) { clearTimeout(haRetry.get(s.id)); haRetry.delete(s.id); }
    if (waiting.length) pool(waiting, 4, runAdapter).then(pushServices).catch(() => {});
  } else if (haDownSince == null) haDownSince = Date.now();
});
async function runAdapter(svc) {
  const a = adapters[svc.adapter];
  if (svc.disabled || svc.monitor === false || !a) return;
  const started = Date.now();
  let result;
  try {
    const data = await a.fetch({ base: serviceBase(svc), secrets: secrets[svc.id] || {}, options: svc.options || {}, globals: { mass: massClient.publicStatus(), githubToken: secrets._github?.token, haTemplate: ha.status.connected ? (t) => ha.templateJson(t) : null } });
    result = { ok: true, data, at: Date.now(), ms: Date.now() - started };
  } catch (e) {
    result = (e.haWait && haWaitResult(runtime[svc.id]?.adapter, haDownSince)) || { ok: false, error: e.message, at: Date.now(), ms: Date.now() - started };
    if (result.waiting && !haRetry.has(svc.id)) {
      const t = setTimeout(() => { haRetry.delete(svc.id); runAdapter(svc).then(pushServices).catch(() => {}); }, HA_RETRY_MS);
      t.unref?.(); haRetry.set(svc.id, t);
    }
  }
  runtime[svc.id] = { ...(runtime[svc.id] || {}), adapter: result };
}

async function pool(items, n, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => { while (queue.length) await fn(queue.shift()); }));
}

const pushServices = () => broadcastEach('services', (u) => servicesFor(u));
// The settings show at once whether the Music Assistant token works.
massClient.on('state', (state) => {
  const s = services.find((x) => x.adapter === 'musicassistant');
  if (s && state !== 'connecting') runAdapter(s).then(pushServices).catch(() => {});
});
syncMass();
let probing = false;
async function probeAll() {
  if (probing) return; probing = true;
  try { await pool(services, 8, runProbe); } finally { probing = false; }
  pushServices();
}
let adapting = false;
async function adaptAll() {
  if (adapting) return; adapting = true;
  try { await pool(services.filter((s) => s.adapter), 6, runAdapter); } finally { adapting = false; }
  pushServices();
}

// ---------- SSE ----------
const clients = new Map(); // res -> user id
function broadcastEach(event, make) {
  for (const [res, uid] of clients) {
    const user = auth.byId(uid);
    if (!user) { res.write('event: logout\ndata: {}\n\n'); continue; }
    const data = make(user);
    if (data != null) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}
// After user/permission changes: tell that user's open pages to reload their data.
function refreshUser(uid) {
  accessCache.delete(uid);
  for (const [res, id] of clients) if (id === uid) res.write('event: reload\ndata: {}\n\n');
}
// A named event (not a comment) so the page can see the stream is alive and reconnect a dead one (sleep/wake, network change).
setInterval(() => { for (const res of clients.keys()) res.write('event: ping\ndata: {}\n\n'); }, 25_000);

// ---------- HTTP helpers ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};

function send(res, status, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, { 'content-type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1_000_000) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('Ugyldig JSON')); } });
    req.on('error', reject);
  });
}

// Kontrolrum is LAN/VPN-only: private IPv4, Tailscale/CGNAT (100.64/10), loopback and local IPv6.
function isLocalNet(addr = '') {
  const a = String(addr).replace(/^::ffff:/, '');
  if (a === '127.0.0.1' || a === '::1') return true;
  if (/^10\./.test(a) || /^192\.168\./.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a)) return true;
  const m = a.match(/^100\.(\d+)\./); if (m && +m[1] >= 64 && +m[1] <= 127) return true;
  return /^(f[cd]|fe[89ab])/i.test(a);
}
function rejectRemote(res) {
  res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Kontrolrum kan kun bruges fra hjemmenetværket eller VPN.');
}

// Through the Cloudflare tunnel (kontrolrum.example.com) the connection comes from cloudflared on the LAN; the visitor's
// real address is in cf-connecting-ip (only trusted from a local sender, so it can't be faked from outside).
// Face ID lock (only through the tunnel – Face ID needs https://kontrolrum.example.com): on for users with a passkey
// unless their lockMinutes is 0. Locked after that many minutes without activity, or at once when the app was hidden
// with "Hver gang" (-1, which also locks after 30 idle minutes).
const clientErrAt = new Map(); // ip -> last browser error logged
const LOCK_ALLOWED = new Set(['/api/me', '/api/me/unlock/options', '/api/me/unlock', '/api/me/unlock/password', '/api/me/lock', '/api/auth/logout']);
// Switched off 2026-11-09 at the user's request (it kept getting in the way); Face ID login stays. Set to true to bring
// the lock back – the settings menu then needs to come back in public/app.js too.
const FACE_ID_LOCK = false;
function lockState(req, user) {
  if (!FACE_ID_LOCK || !user || !viaTunnel(req) || !(user.passkeys || []).length) return { on: false };
  const min = user.lockMinutes ?? 5;
  const s = auth.sessionFromReq(req);
  if (min === 0 || !s) return { on: false };
  const idle = (min === -1 ? 30 : min) * 60_000;
  // Sessions from before the lock (no activeAt) start counting now instead of being locked at once.
  if (!s.activeAt) { s.activeAt = Date.now(); auth.dirty = true; }
  return { on: true, s, min, locked: !!s.lockedNow || !s.activeAt || Date.now() - s.activeAt > idle };
}
const viaTunnel = (req) => !!req.headers['cf-connecting-ip'] && isLocalNet(req.socket.remoteAddress);
const clientIp = (req) => (viaTunnel(req) ? String(req.headers['cf-connecting-ip']) : String(req.socket.remoteAddress || '').replace(/^::ffff:/, ''));

// Requests that belong to a proxied app but escaped the /open/<id>/ prefix (hard-coded absolute paths in JS).
function strayTarget(req, pathname, user) {
  if (!user || /^\/(api|open|auth)\//.test(pathname) || pathname === '/healthz') return null;
  // A proxied app's service worker must never take over Kontrolrum's own origin.
  if (req.headers['service-worker']) return null;
  const pick = (id) => { const svc = services.find((s) => s.id === id); return svc && mayAutoLogin(user, svc) ? { svc, login: loginFor(user, svc) } : null; };
  const ref = (req.headers.referer || '').match(/^https?:\/\/[^/]+\/open\/([^/]+)\//);
  if (ref && req.headers.referer.startsWith(`http://${req.headers.host}/`)) return pick(ref[1]);
  if (pathname === '/' || fs.existsSync(path.join(PUBLIC, path.normalize(decodeURIComponent(pathname))))) return null;
  const ck = (req.headers.cookie || '').match(/(?:^|;\s*)kr_open=([^;]+)/);
  return ck ? pick(decodeURIComponent(ck[1])) : null;
}

// Static files. Without validators every load fetched the whole app again (~1.6 MB for /ny/): now an unchanged file answers
// 304 to its ETag (size + modification time), and text is sent gzip-compressed – once per version of the file, kept in memory.
// "no-cache" stays, so a new version still shows on the next load.
const GZIP_TYPES = /\.(html|js|mjs|css|svg|json|webmanifest|txt)$/;
const gzCache = new Map(); // full path -> { etag, body }
function serveStatic(req, res, pathname) {
  let p = decodeURIComponent(pathname);
  if (p === '/ny' || p === '/ny/') p = '/ny/index.html';
  const full = path.join(PUBLIC, path.normalize(p));
  if (!full.startsWith(PUBLIC)) return send(res, 403, 'Forbudt');
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Ikke fundet');
    const etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    const headers = {
      'content-type': MIME[path.extname(full)] || 'application/octet-stream',
      'cache-control': /\.(svg|png|jpe?g|webp|woff2)$/.test(full) ? 'public, max-age=86400' : 'no-cache',
      etag, vary: 'accept-encoding',
    };
    const seen = String(req.headers['if-none-match'] || '').split(',').map((t) => t.trim());
    if (seen.includes(etag) || seen.includes('*')) { res.writeHead(304, headers); return res.end(); }
    const plain = () => { res.writeHead(200, headers); fs.createReadStream(full).on('error', () => res.destroy()).pipe(res); };
    if (!GZIP_TYPES.test(full) || st.size < 1024 || !/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) return plain();
    const zipped = (body) => { res.writeHead(200, { ...headers, 'content-encoding': 'gzip', 'content-length': body.length }); res.end(body); };
    const hit = gzCache.get(full);
    if (hit?.etag === etag) return zipped(hit.body);
    fs.readFile(full, (e, buf) => {
      if (e) return plain();
      zlib.gzip(buf, { level: 6 }, (e2, body) => {
        if (e2) return plain();
        gzCache.set(full, { etag, body });
        zipped(body);
      });
    });
  });
}

const SERVICE_FIELDS = ['name', 'group', 'url', 'apiUrl', 'icon', 'adapter', 'special', 'probe', 'container', 'kuma', 'haEntities', 'haPrefix', 'statusEntity', 'haMetrics', 'haMeters', 'haButtons', 'cameras', 'loginType', 'monitor', 'probeUrl', 'note', 'links', 'options', 'disabled', 'order', 'navLink', 'navLabel', 'embed', 'embedQuery', 'publicUrl', 'rememberLogin', 'color', 'ssoUsers'];
// Indstillinger → Tjenester: a service's colour (the icon's background) is one of a fixed palette (public/app.js SVC_COLORS).
const SERVICE_COLORS = ['grey', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'red'];
// Tjenester → <tjeneste> → Login: which user name each Kontrolrum user has in the app (SSO's "sub", see loginFor). Only
// existing Kontrolrum users; a name is one line (the signed assertion is lines of text), an empty one removes the link.
function cleanSsoUsers(v) {
  if (typeof v !== 'object' || Array.isArray(v)) throw new Error('Brugere i appen: ugyldigt format');
  const out = {};
  for (const [id, name] of Object.entries(v)) {
    if (!auth.byId(id)) throw new Error('Brugere i appen: ukendt Kontrolrum-bruger');
    const n = String(name ?? '').trim();
    if (!n) continue;
    if (n.length > 128 || /[\u0000-\u001f\u007f]/.test(n)) throw new Error('Brugere i appen: et brugernavn er én linje på højst 128 tegn');
    out[id] = n;
  }
  return out;
}
function cleanService(input, base = {}) {
  const out = { ...base };
  // null clears a field (Indstillinger → Tjenester sends only what changed; JSON has no undefined)
  for (const k of SERVICE_FIELDS) if (input[k] === null) delete out[k]; else if (input[k] !== undefined) out[k] = input[k];
  if (out.navLink) out.navLink = true; else delete out.navLink;
  if (out.embed === false) out.embed = false; else delete out.embed; // default: shown inside Kontrolrum
  if (typeof out.rememberLogin !== 'boolean') delete out.rememberLogin; // default: from the adapter (formlogin.js)
  if (out.color === '' || out.color === null) delete out.color;
  else if (out.color !== undefined && !SERVICE_COLORS.includes(out.color)) throw new Error('Ukendt farve');
  if (input.loginType && input.loginType !== base.loginType && !LOGIN_TYPES.includes(input.loginType)) throw new Error('Ukendt login-metode');
  if (!out.loginType) delete out.loginType; // '' = derived from the adapter
  if (input.ssoUsers !== undefined && input.ssoUsers !== null) out.ssoUsers = cleanSsoUsers(input.ssoUsers);
  if (out.ssoUsers && !Object.keys(out.ssoUsers).length) delete out.ssoUsers;
  if (!out.name || !out.group) throw new Error('Navn og gruppe skal udfyldes');
  if (out.url && !/^https?:\/\//.test(out.url)) throw new Error('URL skal starte med http:// eller https://');
  return out;
}

// What the first-run setup asks for (POST /api/setup): the values that differ for every home.
const SETUP_KEYS = ['home', 'serverName', 'ha', 'passkeyHosts', 'appDomain', 'embed'];

function meInfo(user) {
  return { user: auth.publicUser(user), setupRequired: auth.setupRequired() };
}

function usersList() {
  return auth.users.map((u) => ({ ...auth.publicUser(u), sessions: auth.sessionsOf(u.id) }));
}

const oauthStates = new Map();
const imgCache = new Map(); // "svc|ref" -> { at, type, body }
let g2Streams = { at: 0, names: [] }; // go2rtc stream names, refreshed every 10 min
// go2rtc stream for a Protect camera (names differ in case/underscores); the substream when there is one.
async function g2Source(cam, sub = true) {
  const g2 = services.find((x) => x.adapter === 'go2rtc' && x.url);
  if (!g2) return null;
  if (Date.now() - g2Streams.at > 10 * 60_000) {
    const r = await request(joinUrl(g2.url, 'api/streams'), { timeout: 5000 });
    g2Streams = { at: Date.now(), names: r.json ? Object.keys(r.json) : g2Streams.names };
  }
  const norm = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  const main = g2Streams.names.find((n) => !/_sub$/i.test(n) && norm(n) === norm(cam.base));
  if (!main) return null;
  return { g2, src: sub && g2Streams.names.includes(`${main}_sub`) ? `${main}_sub` : main };
}

// Live video: the browser's WebSocket is piped to go2rtc's /api/ws (MSE/fMP4), so go2rtc never has to be reachable directly.
// A pipe that carries no video for LIVE_IDLE_MS (go2rtc lost the camera but kept the socket, or the browser vanished and the
// pipe stopped draining) is closed, so the browser gets onclose and reconnects; TCP keep-alive finds a dead peer after sleep.
const LIVE_IDLE_MS = Number(process.env.LIVE_IDLE_MS) || 30_000;
async function liveUpgrade(req, socket, head, user, base, sub) {
  const cam = protectCams.find((c) => c.base === base);
  const g = cam && (isAdmin(user) || user.panels.cameras) ? await g2Source(cam, sub).catch(() => null) : null;
  if (!g) { socket.destroy(); return; }
  const u = new URL(joinUrl(g.g2.url, `api/ws?src=${encodeURIComponent(g.src)}`));
  const up = http.request({
    host: u.hostname, port: u.port || 80, path: u.pathname + u.search,
    headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': req.headers['sec-websocket-key'], 'Sec-WebSocket-Version': req.headers['sec-websocket-version'] || '13' },
  });
  up.on('upgrade', (ures, usock, uhead) => {
    const lines = ['HTTP/1.1 101 Switching Protocols'];
    for (let i = 0; i < ures.rawHeaders.length; i += 2) lines.push(`${ures.rawHeaders[i]}: ${ures.rawHeaders[i + 1]}`);
    socket.write(lines.join('\r\n') + '\r\n\r\n');
    if (uhead?.length) socket.write(uhead);
    if (head?.length) usock.write(head);
    usock.pipe(socket).pipe(usock);
    const end = () => { usock.destroy(); socket.destroy(); };
    usock.on('error', end); socket.on('error', end); usock.on('close', end); socket.on('close', end);
    for (const k of [usock, socket]) { k.setKeepAlive(true, 15_000); k.setNoDelay(true); }
    usock.setTimeout(LIVE_IDLE_MS, end);
  });
  up.on('response', (r) => { r.resume(); socket.destroy(); });
  up.on('error', () => socket.destroy());
  socket.on('error', () => up.destroy());
  up.end();
}

// ---------- the iOS widgets (docs/widget-api.md) ----------
// A device key (Bearer kr_dev_…) reads a compact summary, small camera stills and runs allow-listed actions. The key's owner's
// rights are checked on every call; sensitive actions (unlock, open a gate) never through the Cloudflare tunnel.
const wRead = new RateLimit(READ_LIMIT);
const wAct = new RateLimit(ACTION_LIMIT);
const wBad = new RateLimit(20, 10 * 60_000);
const wDesktopKey = new RateLimit(6, 60 * 60_000); // new tray keys per user per hour
const wSummaries = new Map(); // device|parts|controls -> { hash, at }: `at` stays while the content is the same
const wFrames = new Map(); // camera|width -> { at, body, type, etag }
const wFramePending = new Map();
let ctlCache = { at: 0, list: [] };
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Outside = through Cloudflare (the tunnel or any of its headers). A LAN client faking these only makes itself "outside".
const CF_HEADERS = ['cf-ray', 'cf-access-jwt-assertion', 'cf-access-client-id', 'cf-ipcountry', 'cf-visitor'];
const widgetOutside = (req) => viaTunnel(req) || CF_HEADERS.some((h) => req.headers[h]);

// The entities the widgets show: every active key's controls, the ventilation selects and the district heating meter.
function widgetWanted() {
  const ids = new Set();
  for (const d of devices.active()) for (const a of d.actions || []) { const [id] = splitAction(a); if (id.includes('.')) ids.add(id); }
  // An API key that may control (Adgang for programmer) has no list of its own: every control in the catalog.
  if (programControls()) for (const c of ctlCache.list) if (c.id.includes('.')) ids.add(c.id);
  const v = settings.heat?.vent || {}; const D = settings.heat?.usage?.district || {};
  for (const id of [v.mode, v.level, D.today, D.power]) if (id) ids.add(id);
  return ids;
}

const mayControl = (u, kind) => {
  if (isAdmin(u)) return true;
  if (!u?.rights?.control) return false;
  const pg = pagesFor(u);
  if (kind === 'vent') return !!pg.heat;
  if (kind === 'scene' || kind === 'script') return !!u.panels?.home;
  return !!pg.styring;
};

// Ventilation (settings.heat.vent): "auto" = the mode select on an auto option, else the level select's option.
function ventInfo() {
  const v = settings.heat?.vent || {};
  const mode = v.mode ? ha.states.get(v.mode) : null; const level = v.level ? ha.states.get(v.level) : null;
  if (!mode && !level) return null;
  const mOpts = mode?.a?.options || []; const lOpts = (level?.a?.options || []).filter((o) => o !== 'OFF');
  const autoOpt = ['smart_auto', 'local_auto'].find((o) => mOpts.includes(o)) || mOpts.find((o) => /auto/i.test(o)) || null;
  const manualOpt = mOpts.includes('manual') ? 'manual' : mOpts.find((o) => !/auto/i.test(o)) || null;
  const isAuto = !!mode && /auto/i.test(mode.s);
  const state = isAuto ? 'auto' : level?.s ?? 'unavailable';
  return { mode: v.mode, level: v.level, autoOpt, manualOpt, isAuto, state,
    values: [...(autoOpt ? ['auto'] : []), ...lOpts], cycle: [...(autoOpt ? ['auto'] : []), ...lOpts.slice(0, 3)] };
}
async function ventSet(vi, value) {
  const sel = (id, option) => ha.callRaw(id.split('.')[0], 'select_option', { option }, { entity_id: id });
  if (value === 'auto') { if (!vi.autoOpt) throw new WidgetError(400, 'bad_request', 'Ventilationen har ingen auto-tilstand'); return sel(vi.mode, vi.autoOpt); }
  if (!vi.level) throw new WidgetError(400, 'bad_request', 'Ventilationen har intet niveau');
  if (vi.isAuto && vi.manualOpt) await sel(vi.mode, vi.manualOpt);
  return sel(vi.level, value);
}
const ventNext = (vi) => vi.cycle[(vi.cycle.indexOf(vi.state) + 1) % vi.cycle.length] || vi.cycle[0];

// Everything a key could be allowed to switch: Styring's locks, lights and covers (one entity each), every scene and
// script, the ventilation and "Sluk alt lys". Cached 60 s; while HA is away the last list stays.
const programControls = () => devices.active().some((d) => d.kind === 'program' && d.scopes.includes('actions'));
// With such a key, a catalog with other controls than the ones streamed from HA asks for a new subscription (once per change).
let ctlStreamed = '';
function streamProgramControls() {
  if (!programControls()) return;
  const key = ctlCache.list.map((c) => c.id).filter((id) => id.includes('.')).sort().join(',');
  if (key && key !== ctlStreamed) { ctlStreamed = key; ha.subscribe().catch(() => {}); }
}
async function controlCatalog() {
  if (Date.now() - ctlCache.at < 60_000 || (!ha.status.connected && ctlCache.at)) return ctlCache.list;
  const list = [];
  if (ha.status.connected) {
    const v = await home.view().catch(() => null);
    for (const g of v?.floors || []) for (const a of g.areas) for (const e of a.entities) {
      const kind = kindOf(e.id);
      if (e.id.includes(',') || !['lock', 'light', 'cover'].includes(kind)) continue;
      list.push({ id: e.id, name: e.name, area: a.name, kind, ops: KIND_OPS[kind], sensitive: sensitiveOps(kind, e.dc) });
    }
    for (const s of await extras.scenes().catch(() => [])) list.push({ id: s.id, name: s.name, area: s.area || null, kind: 'scene', ops: KIND_OPS.scene, sensitive: [] });
    const scripts = await ha.templateJson("{% set ns = namespace(o=[]) %}{% for s in states.script %}{% set ns.o = ns.o + [{'id': s.entity_id, 'name': s.name}] %}{% endfor %}{{ ns.o | tojson }}").catch(() => []);
    for (const s of (Array.isArray(scripts) ? scripts : []).sort((x, y) => String(x.name).localeCompare(String(y.name), 'da'))) list.push({ id: s.id, name: s.name, area: null, kind: 'script', ops: KIND_OPS.script, sensitive: [] });
  }
  const vi = ventInfo();
  if (vi) list.push({ id: 'vent', name: 'Ventilation', area: null, kind: 'vent', ops: KIND_OPS.vent, sensitive: [], values: vi.values });
  list.push({ id: 'lights_off', name: 'Sluk alt lys', area: null, kind: 'alloff', ops: KIND_OPS.alloff, sensitive: [] });
  ctlCache = { at: ha.status.connected ? Date.now() : 0, list };
  streamProgramControls();
  return list;
}

// One control as the widget shows it; `on` = a lit (white) tile: light on, lock open, gate open, script running, vent not auto.
function controlView(c, ops) {
  const base = { id: c.id, name: c.name, area: c.area || null, kind: c.kind, ops, sensitive: (c.sensitive || []).filter((o) => ops.includes(o)) };
  if (c.kind === 'vent') {
    const s = ventInfo()?.state ?? 'unavailable';
    return { ...base, state: s, label: s === 'auto' ? 'Auto' : s === 'unavailable' ? 'Ukendt' : `Niveau ${s}`, on: s !== 'auto' && s !== 'unavailable', values: c.values };
  }
  if (c.kind === 'alloff') return { ...base, state: null, on: false };
  const s = ha.states.get(c.id)?.s ?? 'unavailable';
  const on = c.kind === 'light' || c.kind === 'script' ? s === 'on' : c.kind === 'lock' ? ['unlocked', 'open', 'opening', 'unlocking'].includes(s) : c.kind === 'cover' ? ['open', 'opening'].includes(s) : false;
  return { ...base, state: s, on };
}

async function widgetControls(dev, owner, want) {
  if (!dev.scopes.includes('actions')) return [];
  const cat = await controlCatalog();
  // A program key has no allow-list: every control its owner may use (the ones asked for with ?controls=, else the first 16).
  const ids = dev.kind === 'program' ? (want || cat.map((c) => c.id)) : [...new Set(dev.actions.map((a) => splitAction(a)[0]))].filter((id) => !want || want.includes(id));
  return ids.map((id) => cat.find((c) => c.id === id)).filter((c) => c && mayControl(owner, c.kind))
    .map((c) => controlView(c, allowedOps(dev, c.id, c).filter((o) => c.ops.includes(o)))).filter((c) => c.ops.length);
}

let leaveCache = { at: 0, data: null };
async function cachedLeave() {
  if (Date.now() - leaveCache.at < 30_000) return leaveCache.data;
  const data = await extras.leave().catch(() => null);
  leaveCache = { at: Date.now(), data };
  return data;
}
const wNum = (id) => { const e = id ? ha.states.get(id) : null; const n = e ? Number(e.s) : NaN; return Number.isFinite(n) ? n : null; };
const r2 = (x) => (x == null || !Number.isFinite(Number(x)) ? null : Math.round(Number(x) * 100) / 100);
const pctOf = (a, b) => (a != null && b ? Math.round(((a - b) / b) * 100) : null);

// Status tiles: services down, doors/locks/gates/alarm (Forlad huset's own list), the car, the weather, the next event.
async function widgetStatus(owner) {
  const adm = isAdmin(owner); const P = owner.panels || {};
  const o = settings.overview || {};
  const out = { ha: !!ha.status.connected, alerts: null, doors: null, car: null, weather: null, next: null };
  if (adm || P.server) {
    const list = services.filter((s) => s.monitor !== false && !s.disabled && canSee(owner, s))
      .map((s) => ({ name: s.name, state: runtime[s.id]?.probe?.state })).filter((x) => x.state === 'down' || x.state === 'warn')
      .sort((a, b) => (a.state === 'down' ? 0 : 1) - (b.state === 'down' ? 0 : 1) || a.name.localeCompare(b.name, 'da'));
    out.alerts = { down: list.filter((x) => x.state === 'down').length, warn: list.filter((x) => x.state === 'warn').length, items: list.slice(0, 5) };
  }
  if ((adm || P.home) && ha.status.connected) {
    const l = await cachedLeave();
    if (l) {
      const five = (a) => (Array.isArray(a) ? a.slice(0, 5) : []);
      out.doors = {
        open: five(l.open).map((x) => ({ id: x.id, name: x.name, kind: x.dc || null, since: x.since ? x.since * 1000 : null })),
        unlocked: five(l.locks).map((x) => ({ id: x.id, name: x.name, state: x.state })),
        covers: five(l.covers).map((x) => ({ id: x.id, name: x.name })),
        counts: { open: (l.open || []).length, unlocked: (l.locks || []).length, covers: (l.covers || []).length },
        alarm: l.alarm ?? null,
      };
    }
  }
  const c = settings.car || {};
  if ((adm || P.energy) && c.battery && ha.states.get(c.battery)) {
    const st = (id) => (id ? ha.states.get(id)?.s ?? null : null);
    const blocks = ha.states.get(c.plan)?.a?.blocks;
    const ends = (Array.isArray(blocks) ? blocks : []).map((b) => Date.parse(b?.end)).filter((t) => Number.isFinite(t) && t > Date.now());
    out.car = { name: c.name || o.carName || 'Bil', battery: wNum(c.battery), range: wNum(c.range), plugged: st(c.plugged) === 'on', charging: st(c.charging) === 'on',
      limit: wNum(c.limit), status: st(c.status), finish: ends.length ? Math.max(...ends) : null };
  }
  const w = o.weather ? ha.states.get(o.weather) : null;
  if (w || wNum(o.outdoorTemp) != null) out.weather = { condition: w?.s ?? null, temp: w && Number.isFinite(Number(w.a?.temperature)) ? Number(w.a.temperature) : null, outdoor: wNum(o.outdoorTemp) };
  const cals = (settings.calendars || []).filter((x) => x.entity);
  if ((adm || P.home) && cals.length && ha.status.connected && ha.hasAuth()) {
    const evs = await ha.calendarEvents(cals.map((x) => x.entity), settings.calendarDays || 4).catch(() => null);
    const now = Date.now();
    const list = (evs || []).map((e) => ({ e, start: e.start?.dateTime || e.start?.date, end: e.end?.dateTime || e.end?.date, allDay: !e.start?.dateTime }))
      .filter((x) => x.start && Date.parse(x.end || x.start) > now).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    const pick = list.find((x) => !x.allDay) || list[0];
    if (pick) out.next = { summary: String(pick.e.summary || '').slice(0, 80), start: pick.start, allDay: pick.allDay, calendar: cals.find((x) => x.entity === pick.e.calendar)?.name || null };
  }
  return out;
}

// Forbrug: Overblik's Elforbrug (/api/x/energy's curve) and Varmeforbrug (the district heating meter + hourly statistics).
async function widgetUsage(owner) {
  if (!(isAdmin(owner) || owner.panels?.energy)) return null;
  if (!ha.status.connected) return { el: null, heat: null };
  const o = settings.overview || {};
  const nowH = new Date().getHours();
  let el = null;
  const en = await extras.energy().catch(() => null);
  const c = en?.curve;
  if (c && !c.error && Array.isArray(c.today)) {
    const pw = o.power ? ha.states.get(o.power) : null;
    let powerW = pw ? Number(pw.s) : NaN; if (/^kW$/i.test(pw?.a?.unit_of_measurement || '')) powerW *= 1000;
    const pr = o.price ? ha.states.get(o.price) : null;
    el = { unit: en.unitHouse || 'kWh', today: r2(c.todaySoFar), yesterdaySame: r2(c.yesterdaySame), yesterdayTotal: r2(c.yesterdayTotal), diffPct: pctOf(c.todaySoFar, c.yesterdaySame),
      powerW: Number.isFinite(powerW) ? Math.round(powerW) : null, price: pr ? r2(pr.s) : null, priceUnit: pr?.a?.unit_of_measurement || 'kr/kWh',
      hours: { today: c.today.map((v, h) => (h > nowH ? null : r2(v))), yesterday: c.yesterday.map(r2) } };
  }
  let heat = null;
  const D = settings.heat?.usage?.district || {};
  const today = wNum(D.today);
  if (today != null) {
    const H = await extras.heatHours().catch(() => null);
    const d = new Date(); const frac = (d.getMinutes() + d.getSeconds() / 60) / 60;
    const T = Array(24).fill(null); const Y = Array(24).fill(null);
    for (const r of H?.rows || []) { const h = new Date(r.t).getHours(); if (h < nowH) T[h] = (r.rad || 0) + (r.water || 0); }
    T[nowH] = Math.max(0, today - T.reduce((a, x) => a + (x || 0), 0));
    for (const r of H?.yRows || []) Y[new Date(r.t).getHours()] = (r.rad || 0) + (r.water || 0);
    const haveY = Y.some((x) => x != null);
    const ySame = haveY ? Y.slice(0, nowH).reduce((a, x) => a + (x || 0), 0) + (Y[nowH] || 0) * frac : null;
    heat = { unit: 'kWh', today: r2(today), yesterdaySame: r2(ySame), yesterdayTotal: haveY ? r2(Y.reduce((a, x) => a + (x || 0), 0)) : null, diffPct: pctOf(today, ySame),
      powerKw: r2(wNum(D.power)), hours: { today: T.map(r2), yesterday: Y.map(r2) } };
  }
  return { el, heat };
}

function widgetCameras(dev, owner) {
  if (!dev.scopes.includes('cameras') || !seesCameras(owner)) return [];
  return allowedCameras(dev, protectCams.map((c) => c.base)).map((id) => protectCams.find((c) => c.base === id)).filter(Boolean).map((c) => {
    const ev = extras.events.findLast((e) => e.kind === 'camera' && e.cam === c.base);
    return { id: c.base, name: c.name, last: ev ? { t: ev.t, text: String(ev.text || '').slice(0, 80) } : null };
  });
}

// A camera still at one of the widget widths, at most 60 s old (one fetch at a time per camera and width).
async function widgetFrame(cam, w) {
  const key = `${cam.base}|${w}`;
  const hit = wFrames.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit;
  if (wFramePending.has(key)) return wFramePending.get(key);
  const job = (async () => {
    let body = null; let type = 'image/jpeg';
    const g = await g2Source(cam, w <= 640).catch(() => null);
    if (g) {
      const r = await request(joinUrl(g.g2.url, `api/frame.jpeg?src=${encodeURIComponent(g.src)}&width=${w}`), { timeout: 8000, maxBytes: 3_000_000 }).catch(() => null);
      if (r?.ok && /^image\//.test(r.headers['content-type'] || '')) { body = r.raw; type = r.headers['content-type']; }
    }
    const pic = !body && ha.states.get(cam.camera)?.a?.entity_picture;
    if (pic) {
      const r = await request(`${ha.url}${pic}${pic.includes('?') ? '&' : '?'}width=${w}`, { headers: { Authorization: `Bearer ${await ha.accessToken()}` }, timeout: 8000, maxBytes: 5_000_000 }).catch(() => null);
      if (r?.ok && /^image\//.test(r.headers['content-type'] || 'image/jpeg')) { body = r.raw; type = r.headers['content-type'] || 'image/jpeg'; }
    }
    if (!body) return null;
    const f = { at: Date.now(), body, type, etag: `"${sha1(body).slice(0, 20)}"` };
    wFrames.set(key, f);
    if (wFrames.size > 120) wFrames.delete(wFrames.keys().next().value);
    return f;
  })();
  wFramePending.set(key, job);
  try { return await job; } finally { wFramePending.delete(key); }
}

const VERB = {
  lock: { lock: 'låst', unlock: 'låst op' }, light: { on: 'tændt', off: 'slukket' }, cover: { open: 'åbnet', close: 'lukket', stop: 'stoppet' },
};
function actionText(c0, { op, value }, before) {
  // Styring's names are short within their room ("Loft" in Køkken): the log gets the room too
  const c = ['lock', 'light', 'cover'].includes(c0.kind) && c0.area && !c0.name.toLowerCase().includes(c0.area.toLowerCase()) ? { ...c0, name: `${c0.area} ${c0.name}` } : c0;
  if (c.kind === 'scene') return `Scene: ${c.name}`;
  if (c.kind === 'script') return `${c.name} startet`;
  if (c.kind === 'alloff') return 'Sluk alt lys';
  if (c.kind === 'vent') return `Ventilation: ${value === 'auto' ? 'Auto' : `niveau ${value}`}`;
  if (c.kind === 'light' && op === 'toggle') return `${c.name} ${before === 'on' ? 'slukket' : 'tændt'}`;
  return `${c.name} ${VERB[c.kind]?.[op] || op}`;
}
async function runControl(c, chk) {
  if (c.kind === 'lock' || c.kind === 'light' || c.kind === 'cover') return home.set(c.id, chk.op);
  if (c.kind === 'scene' || c.kind === 'script') return ha.callService(c.kind, 'turn_on', c.id);
  if (c.kind === 'alloff') return home.allOff(null);
  if (c.kind === 'vent') { const vi = ventInfo(); if (!vi) throw new WidgetError(503, 'ha_offline', 'Ventilationen svarer ikke'); return ventSet(vi, chk.value); }
  throw new WidgetError(400, 'bad_request', 'Ukendt styring');
}

const etagMatch = (req, etag) => String(req.headers['if-none-match'] || '').split(',').map((s) => s.trim().replace(/^W\//, '')).includes(etag);

// The desktop app's tray icon: the services' state as the page counts it, for a user who may see the server side (as the widgets' alerts).
function trayStatus(owner) {
  const connected = !!ha.status.connected;
  const base = { v: 1, at: Date.now(), ha: connected };
  if (!isAdmin(owner) && !owner.panels?.server) return { ...base, access: false, services: null };
  const list = services.filter((s) => canSee(owner, s)).map((s) => ({
    ...s, probeResult: s.monitor === false ? null : (runtime[s.id]?.probe || null), adapterResult: s.monitor === false ? null : (runtime[s.id]?.adapter || null),
  }));
  return { ...base, access: true, services: servicesSummary(list, { states: filterStates(owner, liveStates()), links: linksFor(owner), connected }) };
}

const REFUSED = { unauthorized: 'ukendt nøgle', revoked: 'slettet nøgle', expired: 'udløbet nøgle', outside_key: 'udefra', scope: 'mangler rettighed' };
async function widgetRoute(req, res, url) {
  const p = url.pathname;
  const ip = clientIp(req); const outside = widgetOutside(req);
  let dev = null;
  try {
    const v = devices.verify(req.headers.authorization);
    if (v.error) {
      dev = v.device || null;
      const b = wBad.hit(ip);
      if (!b.ok) throw new WidgetError(429, 'rate_limited', 'For mange forkerte nøgler – vent lidt', { retryAfter: b.retryAfter });
      const prog = v.device?.kind === 'program';
      throw new WidgetError(401, v.error, v.error === 'expired' ? 'API-nøglen er udløbet – lav en ny under Adgang for programmer'
        : v.error === 'revoked' ? (prog ? 'API-nøglen er slettet' : 'Enheden er tilbagekaldt – par den igen') : 'Ukendt eller manglende nøgle');
    }
    dev = v.device;
    const owner = auth.byId(dev.userId);
    if (!owner) throw new WidgetError(401, 'revoked', 'Nøglens ejer findes ikke længere');
    // "Kun fra hjemmenetværket" (program keys, on by default): never through the Cloudflare tunnel or with its headers.
    if (dev.kind === 'program' && dev.lanOnly !== false && outside) throw new WidgetError(403, 'outside_key', 'Nøglen må kun bruges fra hjemmenetværket');
    const isAction = p === '/api/widget/action';
    const rl = (isAction ? wAct : wRead).hit(dev.id);
    if (!rl.ok) throw new WidgetError(429, 'rate_limited', 'For mange kald – vent lidt', { retryAfter: rl.retryAfter });
    devices.touch(dev, { ip, outside, ua: req.headers['user-agent'] });
    const who = dev.kind === 'program' ? 'Nøglen' : 'Enheden';
    const tag = dev.kind === 'program' ? 'API-nøgle' : 'widget';
    const needRead = () => { if (!dev.scopes.includes('read')) throw new WidgetError(403, 'scope', `${who} må ikke læse status`); };

    if (p === '/api/widget/tray' && req.method === 'GET') {
      if (!dev.scopes.includes('status') && !dev.scopes.includes('read')) throw new WidgetError(403, 'scope', `${who} må ikke læse status`);
      return send(res, 200, trayStatus(owner), { 'cache-control': 'no-store' });
    }

    if (p === '/api/widget/catalog' && req.method === 'GET') {
      needRead();
      const cat = dev.scopes.includes('actions') ? await controlCatalog() : [];
      const controls = cat.filter((c) => mayControl(owner, c.kind)).map((c) => ({ c, ops: allowedOps(dev, c.id, c).filter((o) => c.ops.includes(o)) })).filter((x) => x.ops.length)
        .map(({ c, ops }) => ({ id: c.id, name: c.name, kind: c.kind, area: c.area || null, ops, sensitive: (c.sensitive || []).filter((o) => ops.includes(o)), ...(c.values ? { values: c.values } : {}) }));
      return send(res, 200, {
        v: 1, device: { id: dev.id, name: dev.name, owner: owner.name || owner.username, scopes: dev.scopes },
        cameras: widgetCameras(dev, owner).map(({ id, name }) => ({ id, name })), controls,
        urls: { home: settings.widget?.homeUrl || null, outside: settings.widget?.outsideUrl || kontrolrumOrigin() },
      });
    }

    if (p === '/api/widget/summary' && req.method === 'GET') {
      needRead();
      const PARTS = ['status', 'usage', 'controls', 'cameras'];
      const parts = (url.searchParams.get('parts') || PARTS.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
      for (const x of parts) if (!PARTS.includes(x)) throw new WidgetError(400, 'bad_request', `Ukendt del: ${x}`);
      const want = url.searchParams.get('controls') ? url.searchParams.get('controls').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 16) : null;
      const body = { v: 1, outside };
      if (parts.includes('status')) body.status = await widgetStatus(owner);
      if (parts.includes('usage')) body.usage = await widgetUsage(owner);
      if (parts.includes('controls')) body.controls = (await widgetControls(dev, owner, want)).slice(0, 16);
      if (parts.includes('cameras')) body.cameras = widgetCameras(dev, owner);
      const hash = sha1(JSON.stringify(body)).slice(0, 20);
      const key = `${dev.id}|${[...new Set(parts)].sort()}|${want || ''}`;
      let rec = wSummaries.get(key);
      if (!rec || rec.hash !== hash) { rec = { hash, at: Date.now() }; wSummaries.set(key, rec); if (wSummaries.size > 500) wSummaries.delete(wSummaries.keys().next().value); }
      const headers = { etag: `"${hash}"`, 'cache-control': 'private, max-age=60' };
      if (etagMatch(req, headers.etag)) { res.writeHead(304, headers); return res.end(); }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', ...headers });
      return res.end(JSON.stringify({ v: 1, at: rec.at, ...body }));
    }

    const cm = p.match(/^\/api\/widget\/camera\/([a-z0-9_]+)\.jpg$/);
    if (cm && req.method === 'GET') {
      if (!dev.scopes.includes('cameras')) throw new WidgetError(403, 'scope', `${who} må ikke se kameraer`);
      const cam = allowedCameras(dev, protectCams.map((c) => c.base)).includes(cm[1]) && seesCameras(owner) ? protectCams.find((c) => c.base === cm[1]) : null;
      if (!cam) throw new WidgetError(403, 'not_allowed', 'Det kamera er ikke tilladt for enheden');
      const f = await widgetFrame(cam, bucketWidth(url.searchParams.get('w')));
      if (!f) throw new WidgetError(502, 'no_image', 'Kameraet gav intet billede');
      const headers = { etag: f.etag, 'last-modified': new Date(f.at).toUTCString(), 'cache-control': 'private, max-age=60', 'x-kr-captured': String(f.at) };
      if (etagMatch(req, f.etag)) { res.writeHead(304, headers); return res.end(); }
      res.writeHead(200, { 'content-type': f.type, 'content-length': f.body.length, ...headers });
      return res.end(f.body);
    }

    if (isAction && req.method === 'POST') {
      const body = await readBody(req).catch(() => { throw new WidgetError(400, 'bad_request', 'Ugyldig JSON'); });
      const id = String(body.entity ?? body.control ?? '');
      const cat = dev.scopes.includes('actions') ? await controlCatalog() : [];
      const control = cat.find((c) => c.id === id) || null;
      let chk;
      try {
        chk = checkAction(dev, body, { control, outside, mayControl: !!control && mayControl(owner, control.kind) });
      } catch (e) {
        if (e.extra?.sensitive) {
          extras.add('device', 'warning', `${dev.name} (${tag}): afvist – ${control?.name || id} ${VERB[control?.kind]?.[body.action ?? body.op] || ''}`.trim(), { detail: `${e.message}${outside ? ` · udefra (${ip})` : ''}` });
          console.log(`[${tag === 'widget' ? 'widget' : 'apikey'}] ${dev.name}: afvist ${id} ${body.action ?? body.op}: ${e.code}${outside ? ` udefra ${ip}` : ''}`);
        }
        throw e;
      }
      const ops = allowedOps(dev, id, control).filter((o) => control.ops.includes(o));
      if (devices.seenNonce(dev, body.nonce)) return send(res, 200, { ok: true, duplicate: true, control: controlView(control, ops), changed: false });
      if (!ha.status.connected) throw new WidgetError(503, 'ha_offline', 'Ingen forbindelse til Home Assistant');
      const read = () => (control.kind === 'vent' ? ventInfo()?.state : ha.states.get(id)?.s);
      const before = read();
      if (control.kind === 'vent' && chk.op === 'cycle') { const vi = ventInfo(); if (vi) chk.value = ventNext(vi); }
      await runControl(control, chk);
      devices.rememberNonce(dev, body.nonce);
      extras.add('device', chk.sensitive ? 'warning' : 'info', `${dev.name} (${tag}): ${actionText(control, chk, before)}`, { detail: `${owner.name || owner.username}${outside ? ' · udefra' : ''}` });
      console.log(`[${tag === 'widget' ? 'widget' : 'apikey'}] ${dev.name} (${owner.username}${outside ? ', udefra' : ''}): ${id} ${chk.op}${chk.value ? ` ${chk.value}` : ''}`);
      let changed = false;
      if (control.kind !== 'alloff') for (let i = 0; i < 20 && !changed; i++) { if (read() !== before) changed = true; else await wait(100); }
      return send(res, 200, { ok: true, control: controlView(control, ops), changed });
    }
    throw new WidgetError(404, 'not_found', 'Ukendt endepunkt');
  } catch (e) {
    if (e instanceof WidgetError) {
      if (REFUSED[e.code]) {
        devices.reject({ ip, code: e.code, device: dev });
        // the key's name, never the key
        if (dev?.kind === 'program' || e.code === 'unauthorized') console.log(`[apikey] afvist: ${dev ? `"${dev.name}" (${dev.id})` : 'ukendt nøgle'} fra ${ip}: ${REFUSED[e.code]} ${req.method} ${p}`);
      }
      return send(res, e.status, { error: e.message, code: e.code }, e.extra?.retryAfter ? { 'retry-after': String(e.extra.retryAfter) } : {});
    }
    return send(res, 400, { error: e.message, code: 'bad_request' });
  }
}

// ---- Indstillinger → Enheder (session): list, the choices, create (shown once, with the QR code) and revoke ----
const cleanBase = (u) => {
  if (u === undefined || u === null) return null;
  const s = String(u).trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(s)) throw new Error(`Ugyldig adresse: ${s.slice(0, 60)} (skriv fx http://192.168.1.10:8470)`);
  return s;
};
async function deviceOptions(req, actor) {
  const cameras = seesCameras(actor) ? protectCams.map((c) => ({ id: c.base, name: c.name })) : [];
  const controls = (await controlCatalog()).filter((c) => mayControl(actor, c.kind));
  const host = String(req.headers.host || '');
  return {
    cameras, controls,
    users: isAdmin(actor) ? auth.users.map((u) => ({ id: u.id, name: u.name || u.username, control: isAdmin(u) || !!u.rights?.control, cameras: seesCameras(u) })) : null,
    urls: { home: settings.widget?.homeUrl || (viaTunnel(req) || !host ? '' : `http://${host}`), outside: settings.widget?.outsideUrl || kontrolrumOrigin() },
  };
}
const grantText = (g) => [g.scopes.includes('status') ? 'tjenestestatus' : '', g.scopes.includes('read') ? 'læse' : '', g.cameras.length ? `${g.cameras.length} kamera${g.cameras.length > 1 ? 'er' : ''}` : '', g.actions.length ? `${g.actions.length} handling${g.actions.length > 1 ? 'er' : ''}` : ''].filter(Boolean).join(', ');
async function devicesRoute(req, res, p, user) {
  const admin = isAdmin(user);
  const nameOf = (id) => { const u = auth.byId(id); return u ? u.name || u.username : null; };
  const pub = (d) => Devices.public(d, nameOf(d.userId));
  if (p === '/api/devices' && req.method === 'GET') {
    const list = (admin ? devices.list.filter((d) => d.kind !== 'program') : devices.ofUser(user.id)).slice().sort((a, b) => (a.revoked ? 1 : 0) - (b.revoked ? 1 : 0) || b.created - a.created);
    return send(res, 200, { devices: list.map(pub) });
  }
  if (p === '/api/devices/options' && req.method === 'GET') return send(res, 200, await deviceOptions(req, user));
  if (p === '/api/devices' && req.method === 'POST') {
    const b = await readBody(req);
    const owner = admin && b.userId ? auth.byId(String(b.userId)) : user;
    if (!owner) throw new Error('Ukendt bruger');
    const scopes = Array.isArray(b.scopes) ? b.scopes : [];
    if (scopes.includes('actions') && !(isAdmin(owner) || owner.rights?.control)) throw new Error(`${owner.name || owner.username} har ikke retten "Styre ting"`);
    if (scopes.includes('cameras') && !seesCameras(owner)) throw new Error(`${owner.name || owner.username} har ikke adgang til kameraerne`);
    const opts = await deviceOptions(req, owner);
    const grant = cleanGrant(b, { cameraIds: opts.cameras.map((c) => c.id), controls: opts.controls });
    const home0 = cleanBase(b.home); const out0 = cleanBase(b.out);
    const urls = { home: home0 ?? opts.urls.home, out: out0 ?? opts.urls.outside };
    const { device, token } = devices.create({ name: b.name, userId: owner.id, ...grant, createdBy: user.id });
    if (admin && (home0 !== null || out0 !== null)) {
      const next = { homeUrl: home0 ?? settings.widget?.homeUrl ?? '', outsideUrl: out0 ?? settings.widget?.outsideUrl ?? '' };
      if (next.homeUrl !== settings.widget?.homeUrl || next.outsideUrl !== settings.widget?.outsideUrl) { settings.widget = next; saveSettings(); }
    }
    const link = pairUrl({ name: device.name, token, home: urls.home, out: urls.out });
    extras.add('device', 'info', `${user.name || user.username}: enhed "${device.name}" oprettet${owner.id !== user.id ? ` til ${owner.name || owner.username}` : ''}`, { detail: grantText(grant) });
    if (grant.actions.length) ha.subscribe().catch(() => {}); // stream the new controls' states
    return send(res, 200, { device: pub(device), token, pairUrl: link, qrSvg: qrSvg(link, { label: 'QR-kode til parring af enheden' }) });
  }
  const m = p.match(/^\/api\/devices\/(d_[a-f0-9]+)$/);
  if (m && req.method === 'DELETE') {
    const d = devices.get(m[1]);
    if (!d || (!admin && d.userId !== user.id)) return send(res, 404, { error: 'Ukendt enhed' });
    const was = !!d.revoked;
    devices.revoke(d.id, user.id);
    if (!was) extras.add('device', 'info', `${user.name || user.username}: enhed "${d.name}" tilbagekaldt`, { detail: nameOf(d.userId) || '' });
    return send(res, 200, { device: pub(d) });
  }
  return send(res, 404, { error: 'Ukendt endpoint' });
}

// ---- Indstillinger → Adgang for programmer (admins, session): named API keys for programs (docs/widget-api.md) ----
// The same store and endpoints as the devices, without the QR pairing. The key is in the answer to POST only, once.
const LEVEL_TEXT = { read: 'kun læse', control: 'læse og styre', admin: 'administrator' };
async function apiKeysRoute(req, res, p, user) {
  if (!isAdmin(user)) return send(res, 403, { error: 'Kun for administratorer' });
  const nameOf = (id) => { const u = auth.byId(id); return u ? u.name || u.username : null; };
  const pub = (d) => ({ ...Devices.public(d, nameOf(d.userId)), createdByName: nameOf(d.createdBy), unused: devices.unused(d) });
  if (p === '/api/apikeys' && req.method === 'GET') {
    const keys = devices.programs().sort((a, b) => b.created - a.created).map(pub);
    return send(res, 200, { keys, prefix: KEY_PREFIX, rejected: devices.lastRejected }, { 'cache-control': 'no-store' });
  }
  if (p === '/api/apikeys' && req.method === 'POST') {
    const b = await readBody(req);
    if (!Object.hasOwn(LEVELS, String(b.level))) throw new Error('Vælg en rettighed');
    const { device, token } = devices.createProgram({ name: b.name, userId: user.id, level: String(b.level), lanOnly: b.lanOnly !== false, expiresDays: Number(b.expiresDays || 0), createdBy: user.id });
    extras.add('device', 'info', `${user.name || user.username}: API-nøgle "${device.name}" oprettet`, { detail: `${LEVEL_TEXT[device.level]}${device.lanOnly ? ' · kun hjemmenetværket' : ''} · …${device.hint}` });
    if (device.scopes.includes('actions')) controlCatalog().then(streamProgramControls).catch(() => {});
    return send(res, 200, { key: pub(device), token }, { 'cache-control': 'no-store' });
  }
  const m = p.match(/^\/api\/apikeys\/(k_[a-f0-9]+)$/);
  if (m && req.method === 'DELETE') {
    const d = devices.get(m[1]);
    if (!d || d.kind !== 'program') return send(res, 404, { error: 'Ukendt nøgle' });
    const was = !!d.revoked;
    devices.revoke(d.id, user.id);
    if (!was) extras.add('device', 'info', `${user.name || user.username}: API-nøgle "${d.name}" slettet`, { detail: `…${d.hint}` });
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'Ukendt endpoint' });
}

// ---------- routes ----------
// ---------- tool pages (server/extras.js) ----------
const pagesFor = (u) => {
  const a = isAdmin(u);
  const sees = (ad) => services.some((s) => ad.includes(s.adapter) && !s.disabled && canSee(u, s));
  return {
    events: a || u.panels.server,
    containers: a || u.panels.server,
    cameras: (a || u.panels.cameras) && protectCams.length > 0,
    energy: a || u.panels.energy,
    leave: a || u.panels.home,
    heat: a || u.panels.home,
    styring: a || u.panels.home,
    people: a || (u.panels.home && u.mode !== 'family'),
    car: a || (u.panels.home && u.panels.energy && u.mode !== 'family'),   // where the car is: the same people who may see where the family is
    watch: sees(['plex', 'jellyfin', 'overseerr', 'jellyseerr']),
    backup: a || u.panels.server,
    ask: (a || u.panels.server) && services.some((s) => s.adapter === 'ollama' && !s.disabled),
    familyha: a,
    health: a,
    weather: true,             // the weather page (/ny/): for every user – weather is nobody's secret
  };
};

// ---------- the weather page (/ny/ "Vejr", user 2026-11-11: "byg en helt vejr side … med de sensors") ----------
// The forecast in full (hourly + daily, weather.get_forecasts – cached 20 min in ha.js), every entity of the weather integration
// (state, unit, the attributes that carry lists), the sun, and the last 48 hours as hourly statistics (cached 10 min).
let wxHist = null;
const WX_TIMER = new Set(['laveste_temperatur_naeste_dogn_ensemble_10', 'hojeste_temperatur_naeste_dogn_ensemble_90', 'nedbor_naeste_dogn_ensemble_median',
  'kraftigste_vindstod_naeste_dogn_ensemble_90', 'hojeste_middelvind_naeste_dogn_ensemble_median', 'vandstand_prognose', 'lave_skyer_prognose',
  'mellemhoje_skyer_prognose', 'hoje_skyer_prognose', 'solindstraling_prognose']);
const WX_HIST = { temperatur: ['mean', 'min', 'max'], lufttryk: ['mean'], vindhastighed: ['mean'], vindstod: ['max'], nedbor_malt_sidste_time: ['max'], luftfugtighed: ['mean'] };
async function weatherPage() {
  let entity = settings.overview.weather;
  if (!ha.states.get(entity)) entity = [...ha.states.keys()].find((id) => id.startsWith('weather.') && !/demo|test/i.test(id)) || null;
  const w = entity && ha.states.get(entity);
  if (!w) return { entity: null };
  const pre = wxPrefix();
  const sensors = {};
  for (const [id, e] of ha.states) {
    if (!isWxEntity(id)) continue;
    const [dom, obj] = id.split('.'); const key = `${dom === 'sensor' ? '' : `${dom}:`}${obj.slice(pre.length + 1)}`;
    const a = e.a || {}; const extra = {};
    for (const [k, v] of Object.entries(a)) if (!['friendly_name', 'unit_of_measurement', 'icon', 'device_class', 'state_class', 'attribution', 'access_token', 'entity_picture'].includes(k)) extra[k] = v;
    if (extra.timer && !WX_TIMER.has(key)) delete extra.timer;      // the hourly lists only where a chart draws them
    sensors[key] = { s: e.s, u: a.unit_of_measurement || '', n: a.friendly_name || '', ...(Object.keys(extra).length ? { a: extra } : {}), ...(dom === 'image' ? { id, pic: !!a.entity_picture } : {}) };
  }
  const fc = await ha.forecast(entity).catch(() => null);
  if (!wxHist || wxHist.pre !== pre || Date.now() - wxHist.at > 10 * 60_000) {
    const ids = Object.keys(WX_HIST).map((k) => `sensor.${pre}_${k}`).filter((id) => ha.states.has(id));
    try {
      const st = ids.length ? await ha.statistics(ids, Date.now() - 48 * 3600e3, Date.now(), 'hour', ['mean', 'min', 'max']) : {};
      const data = {};
      for (const id of ids) data[id.slice(pre.length + 8)] = (st?.[id] || []).map((r) => ({ t: typeof r.start === 'number' ? r.start : Date.parse(r.start), mean: r.mean, min: r.min, max: r.max }));
      wxHist = { pre, at: Date.now(), data };
    } catch (e) { wxHist = { pre, at: Date.now() - 8 * 60_000, data: wxHist?.data || {}, error: e.message }; }
  }
  const sun = ha.states.get('sun.sun');
  return {
    entity, condition: w.s, attrs: w.a,
    hourly: (fc?.hourly || []).map((h) => ({ t: h.datetime, c: h.condition, temp: h.temperature, feels: h.apparent_temperature, rain: h.precipitation, rainP: h.precipitation_probability, wind: h.wind_speed, gust: h.wind_gust_speed, dir: h.wind_bearing, hum: h.humidity, cloud: h.cloud_coverage, uv: h.uv_index, p: h.pressure })),
    daily: (fc?.daily || []).map((d) => ({ t: d.datetime, c: d.condition, hi: d.temperature, lo: d.templow, rain: d.precipitation, rainP: d.precipitation_probability, wind: d.wind_speed, gust: d.wind_gust_speed, dir: d.wind_bearing, uv: d.uv_index })),
    sensors, history: wxHist.data,
    sun: sun ? { s: sun.s, rise: sun.a?.next_rising, set: sun.a?.next_setting, dawn: sun.a?.next_dawn, dusk: sun.a?.next_dusk, noon: sun.a?.next_noon, elev: sun.a?.elevation, az: sun.a?.azimuth } : null,
  };
}
async function extrasRoute(req, res, p, url, user, admin) {
  const pages = pagesFor(user);
  const deny = () => send(res, 403, { error: 'Du har ikke adgang til den side' });
  const body = ['POST', 'PUT'].includes(req.method) ? await readBody(req) : {};
  const ctl = admin || user.rights.control;
  // Event log (camera events are for the cameras page and need that right).
  if (p === '/api/x/events') {
    const kinds = (url.searchParams.get('kind') || '').split(',').filter(Boolean);
    const camOnly = kinds.length === 1 && kinds[0] === 'camera';
    if (camOnly ? !pages.cameras : !pages.events) return deny();
    const since = Number(url.searchParams.get('since')) || 0;
    let list = extras.events.filter((e) => e.t > since && (!kinds.length || kinds.includes(e.kind)));
    if (!pages.cameras) list = list.filter((e) => e.kind !== 'camera' && e.kind !== 'doorbell');
    if (!admin) list = list.filter((e) => !ADMIN_KINDS.has(e.kind));
    return send(res, 200, { events: list.slice(-Number(url.searchParams.get('limit') || 800)) });
  }
  const ci = p.match(/^\/api\/x\/camimg\/(\d+-[a-z0-9_]+\.jpg)$/);
  if (ci) {
    if (!pages.cameras) return deny();
    try {
      const buf = fs.readFileSync(path.join(store.file('camevents'), ci[1]));
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400' });
      return res.end(buf);
    } catch { return send(res, 404, 'Intet billede'); }
  }
  if (p === '/api/x/containers') {
    if (!pages.containers) return deny();
    return send(res, 200, { containers: await extras.containers(), known: extras.known });
  }
  if (p === '/api/x/containers/action' && req.method === 'POST') {
    if (!admin) return send(res, 403, { error: 'Kun administratorer kan styre containere' });
    if (['kontrolrum'].includes(String(body.name).toLowerCase())) throw new Error('Kontrolrum kan ikke styre sig selv herfra');
    await extras.containerAction(String(body.name), String(body.action));
    extras.add('container', 'info', `${user.name || user.username}: ${{ start: 'start', stop: 'stop', restart: 'genstart' }[body.action] || body.action} af ${body.name}`);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/x/containers/forget' && req.method === 'POST') {
    if (!admin) return send(res, 403, { error: 'Kun administratorer kan styre containere' });
    extras.forgetContainer(String(body.name));
    extras.add('container', 'info', `${user.name || user.username}: glemte ${body.name}`);
    return send(res, 200, { ok: true });
  }
  // Indstillinger › Advarsler: the forgotten containers, and "Fortryd"
  if (p === '/api/x/containers/forgotten') {
    if (!admin) return send(res, 403, { error: 'Kun administratorer' });
    return send(res, 200, { forgotten: extras.forgottenList() });
  }
  if (p === '/api/x/containers/unforget' && req.method === 'POST') {
    if (!admin) return send(res, 403, { error: 'Kun administratorer kan styre containere' });
    extras.unforgetContainer(String(body.name));
    extras.add('container', 'info', `${user.name || user.username}: holder øje med ${body.name} igen`);
    return send(res, 200, { ok: true, forgotten: extras.forgottenList() });
  }
  if (p === '/api/x/energy') { if (!pages.energy) return deny(); return send(res, 200, await extras.energy()); }
  if (p === '/api/x/weather') { if (!pages.weather) return deny(); return send(res, 200, await weatherPage()); }
  // "Hjemme" on Overblik: exact positions, for the household only (never for a family member's login)
  if (p === '/api/x/people') { if (!pages.people) return deny(); return send(res, 200, await peopleView.view()); }
  if (p === '/api/x/car') { if (!pages.car) return deny(); return send(res, 200, await carView.view()); }
  const ppic = p.match(/^\/api\/x\/people\/pic\/(person\.[a-z0-9_]+)$/);
  if (ppic) { if (!pages.people) return deny(); const r = await peopleView.picture(ppic[1]); if (!r) return send(res, 404, 'Intet billede'); res.writeHead(200, { 'content-type': r.type, 'cache-control': 'private, max-age=3600' }); return res.end(r.body); }
  const ptile = p.match(/^\/api\/x\/tiles\/(\d+)\/(\d+)\/(\d+)$/);
  if (ptile) { if (!pages.people && !pages.car) return deny(); const r = await peopleView.tile(ptile[1], ptile[2], ptile[3]).catch(() => null); if (!r) return send(res, 404, 'Intet kort'); res.writeHead(200, { 'content-type': r.type, 'cache-control': 'private, max-age=604800' }); return res.end(r.body); }
  if (p === '/api/x/rooms') { if (!pages.styring) return deny(); return send(res, 200, await roomCtl.view()); }
  if (p === '/api/x/rooms/act' && req.method === 'POST') {
    if (!pages.styring || !ctl) return send(res, 403, { error: 'Du har ikke ret til at styre ting' });
    await roomCtl.act(String(body.id), String(body.op), body.value);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/x/home') { if (!pages.styring) return deny(); return send(res, 200, await home.view(url.searchParams.has('fresh'))); }
  if (p === '/api/x/home/set' && req.method === 'POST') {
    if (!pages.styring || !ctl) return send(res, 403, { error: 'Du har ikke ret til at styre ting' });
    if (body.alloff) return send(res, 200, { ok: true, n: await home.allOff(body.area ? String(body.area) : null) });
    await home.set(String(body.id), String(body.op), body.value);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/x/heat') { if (!pages.heat) return deny(); return send(res, 200, await extras.heat()); }
  if (p === '/api/x/heat/set' && req.method === 'POST') {
    if (!pages.heat || !ctl) return send(res, 403, { error: 'Du har ikke ret til at styre ting' });
    await extras.heatSet(String(body.id), String(body.op), body.value);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/x/leave') { if (!pages.leave) return deny(); return send(res, 200, await extras.leave()); }
  if (p === '/api/x/leave/action' && req.method === 'POST') {
    if (!pages.leave || !ctl) return send(res, 403, { error: 'Du har ikke ret til at styre ting' });
    const n = await extras.leaveAction(String(body.action), body.id ? String(body.id) : null);
    return send(res, 200, { ok: true, n });
  }
  if (p === '/api/x/watch') { if (!pages.watch) return deny(); return send(res, 200, await extras.watch(user)); }
  if (p === '/api/x/watch/search') { if (!pages.watch) return deny(); return send(res, 200, { results: await extras.search(user, url.searchParams.get('q') || '') }); }
  if (p === '/api/x/watch/request' && req.method === 'POST') {
    if (!pages.watch || !ctl) return send(res, 403, { error: 'Du har ikke ret til at bestille' });
    return send(res, 200, await extras.requestMedia(user, body.type === 'tv' ? 'tv' : 'movie', body.id));
  }
  // Familie-HA: the remote tokens stay on the server; the page gets status only (and whether a token is stored).
  if (p === '/api/x/familyha') { if (!pages.familyha) return deny(); return send(res, 200, familyHa.view()); }
  if (p === '/api/x/familyha/settings') { if (!pages.familyha) return deny(); return send(res, 200, { items: familyHa.settingsView() }); }
  if (p === '/api/x/familyha/refresh' && req.method === 'POST') {
    if (!pages.familyha) return deny();
    const it = settings.familyHa.items.find((i) => i.id === body.id);
    if (body.id && !it) return send(res, 404, { error: 'Ukendt HA' });
    await (it ? familyHa.poll(it, true) : familyHa.pollAll(true));
    return send(res, 200, familyHa.view());
  }
  if (p === '/api/x/familyha/update' && req.method === 'POST') {
    if (!pages.familyha) return deny();
    const ids = Array.isArray(body.ids) ? body.ids.filter((x) => typeof x === 'string' && /^update\.[a-z0-9_]+$/.test(x)) : [];
    if (!body.everything && !ids.length) throw new Error('Vælg hvad der skal opdateres');
    const job = await familyHa.installUpdates(String(body.id), body.everything ? 'all' : ids, user.name || user.username);
    extras.add('update', 'info', `${user.name || user.username}: opdaterer ${job.steps.length} ting på ${settings.familyHa.items.find((i) => i.id === body.id)?.name || body.id}`);
    return send(res, 200, familyHa.view());
  }
  if (p === '/api/x/familyha/ignore' && req.method === 'POST') {
    if (!pages.familyha) return deny();
    familyHa.ignore(String(body.id), String(body.type), body.key, body.label, body.on !== false);
    return send(res, 200, familyHa.view());
  }
  if (p === '/api/x/familyha/logseen' && req.method === 'POST') { if (!pages.familyha) return deny(); await familyHa.markLogSeen(String(body.id)); return send(res, 200, familyHa.view()); }
  if (p === '/api/x/familyha/token' && req.method === 'POST') {
    if (!pages.familyha) return deny();
    familyHa.setToken(String(body.id), body.token ? String(body.token) : '');
    extras.add('familyha', 'info', `${user.name || user.username}: ${body.token ? 'gemte nyt token' : 'fjernede token'} til ${settings.familyHa.items.find((i) => i.id === body.id)?.name || body.id}`);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/x/health') { if (!pages.health) return deny(); return send(res, 200, await health.check()); }
  if (p === '/api/x/health/refresh' && req.method === 'POST') { if (!pages.health) return deny(); health.cache = null; return send(res, 200, await health.check()); }
  if (p === '/api/x/backups') { if (!pages.backup) return deny(); return send(res, 200, await extras.backups()); }
  if (p === '/api/x/scenes') { if (!(admin || user.panels.home)) return deny(); return send(res, 200, { scenes: await extras.scenes() }); }
  if (p === '/api/x/scenes/activate' && req.method === 'POST') {
    if (!ctl) return send(res, 403, { error: 'Du har ikke ret til at styre ting' });
    if (!/^scene\.[a-z0-9_]+$/.test(String(body.id))) throw new Error('Ukendt scene');
    await ha.callService('scene', 'turn_on', String(body.id));
    extras.add('scene', 'info', `Scene aktiveret: ${body.name || body.id}`, { detail: user.name || user.username });
    return send(res, 200, { ok: true });
  }
  if (p === '/api/x/ask' && req.method === 'POST') {
    if (!pages.ask) return deny();
    if (!String(body.q || '').trim()) throw new Error('Skriv et spørgsmål');
    try { await extras.ask(String(body.q), body.history, res); } catch (e) { if (!res.headersSent) return send(res, 502, { error: e.message }); res.end(`\n\n(Fejl: ${e.message})`); }
    return;
  }
  if (p === '/api/x/askcontext') { if (!admin) return deny(); res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end(await extras.askContext()); }
  if (p === '/api/x/cams/entities') { if (!admin) return deny(); return send(res, 200, { cameras: haCamEntities, chosen: [].concat(settings.overview?.extraCams || []) }); }
  if (p === '/api/x/digest') { if (!pages.events) return deny(); return send(res, 200, { text: await extras.digest() }); }
  return send(res, 404, { error: 'Ukendt' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (!isLocalNet(req.socket.remoteAddress)) return rejectRemote(res);
  try {
    const asvc = appSvc(req);
    if (asvc !== undefined) return appHostRequest(req, res, url, asvc);
    if (p === '/healthz') return send(res, 200, { ok: true, version: VERSION, ha: ha.status.connected });
    // The widgets' own API: a device key (Bearer), never the session cookie, the lock or the login logic below.
    if (p.startsWith('/api/widget/')) return await widgetRoute(req, res, url);

    const user = auth.userFromReq(req);

    // ---- desktop app updates: latest.json with a session, the files with it or a ticket from latest.json ----
    if (p === '/desktop' || p.startsWith('/desktop/')) {
      const lk = lockState(req, user);
      return desktopRoute(req, res, p, url, lk.on && lk.locked ? null : user, desktop, send);
    }

    // ---- auth endpoints (no session needed) ----
    if (p === '/api/me') return send(res, 200, { ...meInfo(user), locked: !!lockState(req, user).locked });
    if (p === '/api/auth/setup' && req.method === 'POST') {
      if (!auth.setupRequired()) return send(res, 403, { error: 'Der findes allerede en administrator' });
      const b = await readBody(req);
      const u = auth.createUser({ ...b, role: 'admin', groups: ['*'], panels: { server: true, home: true, energy: true }, rights: { control: true, autologin: true } });
      const cookie = auth.startSession(u, true, { ip: clientIp(req), ua: req.headers['user-agent'] });
      return send(res, 200, meInfo(u), { 'set-cookie': cookie });
    }
    if (p === '/api/auth/login' && req.method === 'POST') {
      const b = await readBody(req);
      const ip = clientIp(req); // auth.login locks an address out after 5 wrong tries
      try {
        const r = auth.login(b.username, b.password, !!b.remember, { ip, ua: req.headers['user-agent'] });
        return send(res, 200, meInfo(r.user), { 'set-cookie': r.cookie });
      } catch (e) {
        if (viaTunnel(req)) console.log(`[login] forkert login via tunnelen fra ${ip} (${String(b.username || '').slice(0, 40)})`);
        return send(res, 401, { error: e.message });
      }
    }
    // Browser errors (phones): logged, at most one a second per address.
    if (p === '/api/client-error' && req.method === 'POST') {
      const ip = clientIp(req); const now = Date.now();
      if (now - (clientErrAt.get(ip) || 0) > 1000) {
        clientErrAt.set(ip, now); if (clientErrAt.size > 2000) clientErrAt.clear();
        const b = await readBody(req).catch(() => ({}));
        console.log(`[klient] ${user?.username || '-'} ${b.kind || '?'} v${b.v || '?'}${b.standalone ? ' app' : ''} ${String(b.url || '')}: ${String(b.msg || '').replace(/\s+/g, ' ').slice(0, 400)}`);
      }
      res.writeHead(204); return res.end();
    }
    // Face ID (passkeys): options + the signed answer; a valid one starts a remembered session.
    if (p === '/api/auth/passkey/options' && req.method === 'POST') {
      try { return send(res, 200, passkeys.loginOptions(req)); } catch (e) { console.log(`[face id] login: ${e.message} (origin ${req.headers.origin || '-'})`); return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/auth/passkey' && req.method === 'POST') {
      const b = await readBody(req);
      const ip = clientIp(req);
      try {
        const u = passkeys.login(req, b);
        const cookie = auth.startSession(u, true, { ip, ua: req.headers['user-agent'] });
        return send(res, 200, meInfo(u), { 'set-cookie': cookie });
      } catch (e) {
        console.log(`[login] Face ID afvist fra ${ip}: ${e.message}`);
        return send(res, 401, { error: e.message });
      }
    }
    if (p === '/api/auth/logout' && req.method === 'POST') {
      return send(res, 200, { ok: true }, { 'set-cookie': auth.logout(req) });
    }

    // ---- an app on its own name: a one-time ticket for kr-<id>.<domain> (server/apphost.js) ----
    const ao = p.match(/^\/api\/open\/([^/]+)$/);
    if (ao && req.method === 'GET') {
      const svc = services.find((s) => s.id === decodeURIComponent(ao[1]));
      if (!svc || !hostable(svc)) return send(res, 404, 'Ukendt app');
      if (!user) return send(res, 302, '', { location: '/', 'cache-control': 'no-store' });
      if (!canSee(user, svc)) return loginWall(req, res, 403, 'Du har ikke adgang til denne app', '/');
      const u0 = new URL(svc.url);
      const t = appHosts.ticket(auth.sessionKeyFromReq(req), svc.id);
      const next = safeNext(url.searchParams.get('next') || u0.pathname + u0.search);
      return send(res, 302, '', { location: `https://${appHostName(svc.id, appDomain())}/__kr/enter?t=${t}&next=${encodeURIComponent(next)}`, 'cache-control': 'no-store' });
    }

    // ---- auto-login prefix proxy ----
    const om = p.match(/^\/open\/([^/]+)(\/.*)?$/);
    if (om) {
      const svc = services.find((s) => s.id === om[1]);
      if (!svc || !loginOf(svc) || !svc.url) return send(res, 404, 'Automatisk login er ikke sat op for denne tjeneste');
      if (!user) return loginWall(req, res, 401, 'Log ind i Kontrolrum først');
      if (!mayAutoLogin(user, svc)) return loginWall(req, res, 403, 'Du har ikke adgang til automatisk login her');
      if (!om[2]) return send(res, 302, '', { location: `/open/${svc.id}/` });
      const login = loginFor(user, svc);
      return proxyHttp(req, res, svc, login, `/open/${svc.id}/`, false, false, authFor(svc, login));
    }
    const stray = strayTarget(req, p, user);
    if (stray) return proxyHttp(req, res, stray.svc, stray.login, `/open/${stray.svc.id}/`, true, false, authFor(stray.svc, stray.login));

    if (p === '/' || p === '/index.html') return send(res, 302, '', { location: `/ny/${url.search}`, 'cache-control': 'no-store' });
    if (!p.startsWith('/api/') && p !== '/auth/callback') return serveStatic(req, res, p);

    // ---- everything below needs a session ----
    if (!user) return send(res, 401, { error: 'Ikke logget ind', setupRequired: auth.setupRequired() });
    // ---- Face ID lock: a locked session may only unlock or log out ----
    const lk = lockState(req, user);
    if (lk.on && lk.locked && !LOCK_ALLOWED.has(p)) return send(res, 423, { error: 'Kontrolrum er låst', locked: true });
    if (lk.on && !lk.locked) lk.s.activeAt = Date.now();
    if (p === '/api/me/unlock/options' && req.method === 'POST') return send(res, 200, passkeys.loginOptions(req));
    if (p === '/api/me/unlock' && req.method === 'POST') {
      const u2 = passkeys.login(req, await readBody(req));
      if (u2.id !== user.id) throw new Error('Det er en anden brugers Face ID');
      if (lk.s) { lk.s.activeAt = Date.now(); delete lk.s.lockedNow; auth.dirty = true; }
      return send(res, 200, { ok: true });
    }
    if (p === '/api/me/unlock/password' && req.method === 'POST') {
      auth.checkPassword(user, (await readBody(req)).password, clientIp(req));
      if (lk.s) { lk.s.activeAt = Date.now(); delete lk.s.lockedNow; auth.dirty = true; }
      return send(res, 200, { ok: true });
    }
    if (p === '/api/me/lock' && req.method === 'POST') { if (lk.s) { lk.s.lockedNow = true; auth.dirty = true; } return send(res, 200, { ok: true }); }
    if (p === '/api/me/alive' && req.method === 'POST') return send(res, 200, { ok: true });
    if (p === '/api/devices' || p.startsWith('/api/devices/')) return await devicesRoute(req, res, p, user);
    if (p === '/api/apikeys' || p.startsWith('/api/apikeys/')) return await apiKeysRoute(req, res, p, user);
    if (p === '/api/me/lock-settings' && req.method === 'PUT') {
      const m = Number((await readBody(req)).minutes);
      // -1 = at once (when the app is hidden), 0 = never, otherwise minutes away (1–240).
      if (!(m === -1 || m === 0 || (Number.isInteger(m) && m >= 1 && m <= 240))) throw new Error('Ukendt tid');
      user.lockMinutes = m; auth.saveUsers();
      return send(res, 200, meInfo(user));
    }
    const admin = isAdmin(user);
    if (p.startsWith('/api/x/')) return await extrasRoute(req, res, p, url, user, admin);

    if (p === '/api/bootstrap') {
      return send(res, 200, {
        version: VERSION, me: auth.publicUser(user), settings, githubToken: admin ? !!secrets._github?.token : undefined, services: servicesFor(user), adapters: admin ? describeAdapters() : [],
        ha: { status: haPublic(user), states: filterStates(user, liveStates()), counts: seesCounts(user) ? ha.counts : null, links: linksFor(user), cams: camsFor(user), ma: maFor(user) },
        updates: admin ? updates.state() : null,
        desktopSync: admin ? desktopSync.status() : null,
        // the local setup (server/site.js): a notice for administrators while site.json is missing or broken
        localSetup: admin ? siteNotice(siteState) : null,
        pages: pagesFor(user),
      });
    }
    if (p === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write('retry: 3000\n\nevent: ping\ndata: {}\n\n');
      clients.set(res, user.id);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (p === '/api/icons') {
      return send(res, 200, fs.readdirSync(path.join(PUBLIC, 'icons')).filter((f) => /\.(svg|png|jpe?g|webp)$/.test(f)).sort());
    }
    // HA image/camera snapshot via the server, so the HA token never reaches the browser.
    if (p === '/api/ha/image') {
      const id = url.searchParams.get('entity') || '';
      const e = ha.states.get(id);
      const allow = allowedEntities(user);
      if (mass.active && mass.has(id)) { if (allow && !allow.has(id)) return send(res, 404, 'Intet billede'); return mass.servePlayerArt(res, id); }
      // the weather integration's maps (radar, satellite) are for every user, as the weather page is
      if (!/^(image|camera|media_player)\./.test(id) || !e?.a?.entity_picture || (allow && !allow.has(id) && !(id.startsWith('image.') && isWxEntity(id)))) return send(res, 404, 'Intet billede');
      const pic = e.a.entity_picture;
      const r = /^https?:/.test(pic)
        ? await request(pic, { timeout: 8000, maxBytes: 5_000_000 })
        : await request(`${ha.url}${pic}`, { headers: { Authorization: `Bearer ${await ha.accessToken()}` }, timeout: 8000, maxBytes: 5_000_000 });
      if (!r.ok) return send(res, 502, 'HA leverede ikke billedet');
      res.writeHead(200, { 'content-type': r.headers['content-type'] || 'image/jpeg', 'cache-control': 'private, max-age=25' });
      return res.end(r.raw);
    }
    // The price card's code from Home Assistant's /local (public there, but not reachable cross-origin from the browser).
    if (p === '/api/ha/pricecard.js') {
      const u = settings.priceCard?.url; if (!u || !ha.url) return send(res, 404, 'Intet elpriskort');
      if (!priceCardJs || priceCardJs.url !== u || Date.now() - priceCardJs.at > 5 * 60_000) {
        const r = await request(`${ha.url}${u}`, { timeout: 8000, maxBytes: 2_000_000 });
        if (r.ok) priceCardJs = { url: u, at: Date.now(), body: r.raw };
        else if (!priceCardJs || priceCardJs.url !== u) return send(res, 502, 'HA leverede ikke elpriskortet');
      }
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'private, max-age=300' });
      return res.end(priceCardJs.body);
    }
    // The sky's own figures (the living sky on Overblik and Vejr, public/ny/js/wxsky.js): the weather as it is right now, read often.
    if (p === '/api/weather/sky') {
      let entity = settings.overview.weather;
      if (!ha.states.get(entity)) entity = [...ha.states.keys()].find((id) => id.startsWith('weather.') && !/demo|test/i.test(id)) || null;
      const w = entity && ha.states.get(entity); if (!w) return send(res, 200, { entity: null });
      const pre = wxPrefix();
      const n = (k) => { const v = ha.states.get(`sensor.${pre}_${k}`)?.s; return v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v); };
      const f = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
      const kmh = /km\/h/i.test(w.a.wind_speed_unit || '') ? 3.6 : 1;
      return send(res, 200, { condition: w.s, temp: f(w.a.temperature), cloud: n('skydaekke') ?? f(w.a.cloud_coverage), wind: n('vindhastighed') ?? (f(w.a.wind_speed) == null ? null : f(w.a.wind_speed) / kmh),
        gust: n('vindstod') ?? (f(w.a.wind_gust_speed) == null ? null : f(w.a.wind_gust_speed) / kmh), bearing: n('vindretning') ?? f(w.a.wind_bearing), rain: n('nedbor_lige_nu'), vis: n('sigtbarhed') ?? f(w.a.visibility),
        high: n('hoje_skyer_prognose'), lightning: n('lyn_sidste_30_min') });
    }
    if (p === '/api/weather') {
      // Configured weather entity, or the first real one if it has been renamed/removed in HA.
      let entity = settings.overview.weather;
      if (!ha.states.get(entity)) entity = [...ha.states.keys()].find((id) => id.startsWith('weather.') && !/demo|test/i.test(id)) || null;
      const w = entity && ha.states.get(entity);
      if (!w) return send(res, 200, { entity: null });
      const fc = await ha.forecast(entity).catch(() => null);
      // wind in m/s everywhere (the weather entity may report km/h – DMI does; the pages say m/s)
      const toMs = (v) => (v == null || !Number.isFinite(Number(v)) ? v : /km\/h/i.test(w.a.wind_speed_unit || '') ? Math.round(Number(v) / 3.6 * 10) / 10 : Number(v));
      return send(res, 200, {
        entity, condition: w.s, temperature: w.a.temperature, humidity: w.a.humidity, wind: toMs(w.a.wind_speed), windBearing: w.a.wind_bearing,
        outdoor: settings.overview.outdoorTemp ? Number(ha.states.get(settings.overview.outdoorTemp)?.s) : null,
        daily: (fc?.daily || []).slice(0, 6).map((d) => ({ t: d.datetime, c: d.condition, hi: d.temperature, lo: d.templow, rain: d.precipitation, rainP: d.precipitation_probability, wind: toMs(d.wind_speed) })),
        hourly: (fc?.hourly || []).slice(0, 12).map((h) => ({ t: h.datetime, c: h.condition, temp: h.temperature, rain: h.precipitation, rainP: h.precipitation_probability })),
      });
    }
    // Images from a service's own API (posters, camera frames). The adapter builds the authenticated URL.
    const im = p.match(/^\/api\/img\/([^/]+)$/);
    if (im) {
      const svc = services.find((s) => s.id === im[1]);
      const a = svc && adapters[svc.adapter];
      const ref = url.searchParams.get('r') || '';
      if (!svc || !canSee(user, svc) || !a?.image || !ref) return send(res, 404, 'Intet billede');
      const key = `${svc.id}|${ref}`;
      const hit = imgCache.get(key);
      if (hit && Date.now() - hit.at < (a.imageTtl || 300_000)) {
        res.writeHead(200, { 'content-type': hit.type, 'cache-control': 'private, max-age=60' });
        return res.end(hit.body);
      }
      const spec = a.image({ base: serviceBase(svc), secrets: secrets[svc.id] || {}, ref });
      if (!spec) return send(res, 404, 'Intet billede');
      const r = await request(spec.url, { headers: spec.headers || {}, timeout: 12_000, maxBytes: 4_000_000 });
      if (!r.ok || !/^image\//.test(r.headers['content-type'] || '')) return send(res, 404, 'Intet billede');
      imgCache.set(key, { at: Date.now(), type: r.headers['content-type'], body: r.raw });
      if (imgCache.size > 300) imgCache.delete(imgCache.keys().next().value);
      res.writeHead(200, { 'content-type': r.headers['content-type'], 'cache-control': 'private, max-age=60' });
      return res.end(r.raw);
    }
    // Small camera frame: go2rtc substream when the camera exists there (≈50 KB), else the full Protect snapshot via HA.
    const cm = p.match(/^\/api\/cam\/([a-z0-9_]+)$/);
    if (cm) {
      const cam = protectCams.find((c) => c.base === cm[1]);
      if (!cam || !(isAdmin(user) || user.panels.cameras)) return send(res, 404, 'Intet kamera');
      // A URL with ?b=<time> (every page asks so) is one moment's picture: the browser may keep it, so the page can show the
      // same frame again (a moved or new tile) without fetching it anew and painting an empty tile meanwhile (1.71.0).
      const camCache = url.searchParams.has('b') ? 'private, max-age=300, immutable' : 'private, max-age=3';
      const g = await g2Source(cam).catch(() => null);
      if (g) {
        const r = await request(joinUrl(g.g2.url, `api/frame.jpeg?src=${encodeURIComponent(g.src)}`), { timeout: 8000, maxBytes: 3_000_000 });
        if (r.ok && /^image\//.test(r.headers['content-type'] || '')) {
          res.writeHead(200, { 'content-type': r.headers['content-type'], 'cache-control': camCache });
          return res.end(r.raw);
        }
      }
      const e = ha.states.get(cam.camera);
      if (!e?.a?.entity_picture) return send(res, 404, 'Intet billede');
      const r = await request(`${ha.url}${e.a.entity_picture}`, { headers: { Authorization: `Bearer ${await ha.accessToken()}` }, timeout: 8000, maxBytes: 5_000_000 });
      if (!r.ok) return send(res, 502, 'HA leverede ikke billedet');
      res.writeHead(200, { 'content-type': r.headers['content-type'] || 'image/jpeg', 'cache-control': camCache });
      return res.end(r.raw);
    }
    // HLS for browsers without MSE (iPhone/iPad): go2rtc's playlist and segments for a camera the user may see. The playlist's
    // relative addresses (hls/playlist.m3u8?id=…) land on this same route; ?hd=1 is the main stream.
    const hl = p.match(/^\/api\/hls\/([a-z0-9_]+)\/(stream\.m3u8|hls\/(?:playlist\.m3u8|init\.mp4|segment\.(?:ts|m4s)))$/);
    if (hl) {
      const cam = protectCams.find((c) => c.base === hl[1]);
      if (!cam || !(isAdmin(user) || user.panels.cameras)) return send(res, 404, 'Intet kamera');
      const g = await g2Source(cam, !url.searchParams.has('hd')).catch(() => null);
      if (!g) return send(res, 404, 'Ingen stream');
      const q = new URLSearchParams(); for (const k of ['id', 'n']) if (url.searchParams.has(k)) q.set(k, url.searchParams.get(k));
      const up = hl[2] === 'stream.m3u8' ? `api/stream.m3u8?src=${encodeURIComponent(g.src)}&mp4` : `api/${hl[2]}?${q}`;
      const r = await request(joinUrl(g.g2.url, up), { timeout: 15_000, maxBytes: 16_000_000 });
      if (!r.ok) return send(res, 502, 'go2rtc leverede ikke strømmen');
      res.writeHead(200, { 'content-type': r.headers['content-type'] || 'application/octet-stream', 'cache-control': 'no-store' });
      return res.end(r.raw);
    }
    if (p === '/api/calendar') {
      if (!admin && !user.panels.home) return send(res, 200, { events: [], calendars: [] });
      const cals = (settings.calendars || []).filter((c) => c.entity);
      if (!cals.length || !ha.hasAuth()) return send(res, 200, { events: [], calendars: cals });
      try {
        const days = Math.min(31, Math.max(1, Number(url.searchParams.get('days')) || settings.calendarDays || 4));
        const events = await ha.calendarEvents(cals.map((c) => c.entity), days);
        return send(res, 200, { calendars: cals, events: events.map((e) => ({ calendar: e.calendar, summary: e.summary, location: e.location || '', start: e.start?.dateTime || e.start?.date, end: e.end?.dateTime || e.end?.date, allDay: !e.start?.dateTime })) });
      } catch (e) { return send(res, 200, { calendars: cals, events: [], error: e.message }); }
    }
    if (p === '/api/me/passkeys' && req.method === 'GET') return send(res, 200, { passkeys: passkeys.list(user) });
    if (p.startsWith('/api/me/passkeys') && req.method === 'POST') {
      try {
        if (p === '/api/me/passkeys/options') return send(res, 200, passkeys.registerOptions(req, user));
        if (p === '/api/me/passkeys') { const list = passkeys.register(req, user, await readBody(req)); extras.add('ha', 'info', `${user.name}: Face ID oprettet`); return send(res, 200, { passkeys: list }); }
      } catch (e) {
        console.log(`[face id] ${user.username}: ${e.message} (origin ${req.headers.origin || '-'}, host ${req.headers.host || '-'})`);
        return send(res, 400, { error: e.message });
      }
    }
    if (p === '/api/me/passkeys' && req.method === 'DELETE') { const b = await readBody(req); return send(res, 200, { passkeys: passkeys.remove(user, String(b.id)) }); }
    if (p === '/api/me/password' && req.method === 'PUT') {
      const b = await readBody(req);
      auth.changePassword(user, b.current, b.next);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/me/prefs' && req.method === 'PUT') {
      const u = auth.updateUser(user.id, { prefs: await readBody(req) });
      return send(res, 200, { prefs: u.prefs || {} });
    }
    if (p === '/api/me/favorites' && req.method === 'PUT') {
      const b = await readBody(req);
      const ids = (b.favorites || []).filter((id) => { const svc = services.find((x) => x.id === id); return svc && canSee(user, svc); });
      const u = auth.updateUser(user.id, { favorites: ids });
      return send(res, 200, { favorites: u.favorites });
    }
    if (p === '/api/me/logout-all' && req.method === 'POST') {
      auth.logoutAll(user.id);
      return send(res, 200, { ok: true }, { 'set-cookie': auth.logout(req) });
    }
    if (p === '/api/action' && req.method === 'POST') {
      const { entity_id: id, service, option } = await readBody(req);
      if (!admin && !user.rights.control) return send(res, 403, { error: 'Du har ikke ret til at styre ting' });
      if (!['turn_on', 'turn_off', 'press', 'select_option'].includes(service)) throw new Error('Ukendt handling');
      // The car's charging goes through EV Ledger only: its plan (mode select) and the "Lad kun til" answer (switch).
      const carCtl = [settings.car?.mode, settings.car?.waitSwitch].filter(Boolean);
      if (service === 'select_option') {
        if (!id || id !== settings.car?.mode || !id.startsWith('select.')) throw new Error('Det valg må ikke ændres herfra');
        if (!user.panels.energy && !admin) return send(res, 403, { error: 'Du har ikke adgang til bilen' });
        const allowSel = allowedEntities(user);
        if (allowSel && !allowSel.has(id)) return send(res, 403, { error: 'Du har ikke adgang til den' });
        const options = ha.states.get(id)?.a?.options || [];
        if (typeof option !== 'string' || !options.includes(option)) throw new Error('Ukendt valg');
        await ha.callService('select', 'select_option', id, { option });
        return send(res, 200, { ok: true });
      }
      const configured = services.some((s) => canSee(user, s) && (s.haButtons || []).some((b) => b.entity === id)) || (id && carCtl.includes(id));
      if (!configured && !settings.ha.actionPatterns.some((r) => new RegExp(r).test(id))) throw new Error('Den entitet må ikke styres herfra');
      if (service === 'press' && !/^(button|input_button)\./.test(id)) throw new Error('Kun knapper kan trykkes');
      if (carCtl.includes(id) && !id.startsWith('switch.')) throw new Error('Den entitet må ikke styres herfra');
      const allow = allowedEntities(user);
      if (allow && !allow.has(id)) return send(res, 403, { error: 'Du har ikke adgang til den' });
      await ha.callService(id.split('.')[0], service, id);
      return send(res, 200, { ok: true });
    }
    // The desktop app's tray icon gets its own read-only key through the logged-in page (docs/widget-api.md).
    if (p === '/api/desktop/status-key' && req.method === 'GET') {
      const machine = cleanMachine(url.searchParams.get('machine'));
      if (!machine) return send(res, 400, { error: 'Mangler maskinens navn' });
      return send(res, 200, { user: user.id, ...devices.desktopState(user.id, machine) }, { 'cache-control': 'no-store' });
    }
    if (p === '/api/desktop/status-key' && req.method === 'POST') {
      const b = await readBody(req);
      const machine = cleanMachine(b.machine);
      if (!machine) return send(res, 400, { error: 'Mangler maskinens navn' });
      const rl = wDesktopKey.hit(user.id);
      if (!rl.ok) return send(res, 429, { error: 'For mange nye nøgler – vent lidt', code: 'rate_limited' }, { 'retry-after': String(rl.retryAfter) });
      const first = !devices.desktopState(user.id, machine).device;
      try {
        const { device, token } = devices.createDesktop({ userId: user.id, machine, enable: b.enable === true });
        if (first) extras.add('device', 'info', `${user.name || user.username}: enhed "${device.name}" oprettet`, { detail: 'tjenestestatus' });
        return send(res, 200, { user: user.id, device: { id: device.id, name: device.name }, token }, { 'cache-control': 'no-store' });
      } catch (e) {
        if (e instanceof WidgetError) return send(res, e.status, { error: e.message, code: e.code });
        throw e;
      }
    }
    // The desktop app plays music itself; it asks here where Music Assistant's Sendspin server is (with the page's own session).
    if (p === '/api/desktop/speaker' && req.method === 'GET') {
      if (!admin && !user.panels.home) return send(res, 403, { error: 'Du har ikke adgang til musikken' });
      return send(res, 200, { url: sendspinUrl(services) });
    }
    // ---- Music Assistant: the players of HA's music_assistant integration, their controls, favourites and search ----
    if (p.startsWith('/api/music/')) {
      if (!admin && !user.panels.home) return send(res, 403, { error: 'Du har ikke adgang til musikken' });
      // Artwork from the direct connection (a signed address, handed out with the player or item it belongs to).
      if (p === '/api/music/art' && req.method === 'GET') return mass.serveArt(res, url.searchParams);
      // the speakers of the user's ha-music-card in HA, so both show the same ones. Connected directly the remembered ones
      // are used at once (HA may be down or starting) and refreshed behind the scenes.
      const direct = mass.active;
      if (direct && ha.status.connected) ha.musicCardConfig().then((c) => mass.rememberCard(c)).catch(() => {});
      const cardSettings = direct ? mass.card : ha.status.connected ? await ha.musicCardConfig().catch(() => null) : null;
      const allowedPlayers = maFor(user);
      const { players, card } = musicPlayers(allowedPlayers, cardSettings,
        allowedPlayers.filter((id) => isDesktopSpeaker(id, liveState(id)?.a?.friendly_name)));
      // The person the music is for (chosen per device on the Musik page; Fælles when left out). Checked here, so an unknown
      // id is refused before anything is asked; through Home Assistant only Fælles exists.
      const personOf = async (id) => {
        const pid = massPeople.check(id);
        if (pid !== SHARED && !direct) throw Object.assign(new Error('Personer virker kun med den direkte forbindelse til Music Assistant'), { status: 503 });
        return (await massPeople.libFor(pid)) || undefined;
      };
      const item = (x) => ({ uri: x.uri, name: x.name || x.uri, type: x.media_type, image: x.image || x.fanart_image || null,
        sub: (x.artists || []).map((a) => a.name).filter((n) => n && n !== '[unknown]').join(', ') || x.version || '' });
      if (p === '/api/music/library' && req.method === 'GET') {
        const type = url.searchParams.get('type');
        if (!MA_TYPES.includes(type)) throw new Error('Ukendt type');
        const lib = await personOf(url.searchParams.get('person'));
        const items = direct ? await mass.library(type, lib) : await ha.maLibrary(type);
        return send(res, 200, { items: items.filter((x) => x?.uri && x.name).map(item) });
      }
      if (p === '/api/music/search' && req.method === 'GET') {
        const q = String(url.searchParams.get('q') || '').trim().slice(0, 80);
        if (q.length < 2) return send(res, 200, { groups: [] });
        const lib = await personOf(url.searchParams.get('person'));
        const r = direct ? await mass.search(q, 8, lib) : await ha.maService('search', { name: q, limit: 8 });
        const groups = [['artists', 'Kunstnere'], ['albums', 'Albums'], ['tracks', 'Numre'], ['playlists', 'Playlister'], ['radio', 'Radio'], ['podcasts', 'Podcasts'], ['audiobooks', 'Lydbøger']]
          .map(([k, title]) => ({ title, items: (r[k] || []).filter((x) => x?.uri).map(item) })).filter((g) => g.items.length);
        return send(res, 200, { groups });
      }
      // The music player (the HA card ha-music-card): what its "hass" stand-in needs besides the streamed states –
      // the players as HA's entity registry shows them, their favourite buttons and whether mass_queue is there.
      const ctl = admin || !!user.rights.control;
      if (p === '/api/music/hass' && req.method === 'GET') {
        const info = (!direct && ha.maInfo) || { players: new Map(), favButtons: new Map() };
        const entities = {};
        for (const id of players) {
          const e = info.players.get(id) || {};
          entities[id] = { entity_id: id, platform: 'music_assistant', hidden: !!e.hidden, device_id: e.device || null };
          const fb = info.favButtons.get(id);
          if (fb) entities[fb] = { entity_id: fb, platform: 'music_assistant', device_id: e.device || null };
        }
        const mq = direct ? DIRECT_ENTRY : ha.status.connected ? await ha.mqEntry().catch(() => null) : null;
        // Kontrolrum's own starting speaker wins over the HA card's default when the user has it
        const own = settings.music?.defaultPlayer;
        const cardOut = own && players.includes(own) ? { entities: card?.entities || [], default_player: own } : card;
        // the persons to choose among (names and ids only) and the one this user starts as
        const people = direct ? massPeople.choices() : [];
        return send(res, 200, { players, entities, card: cardOut, services: mq ? ['mass_queue'] : [], control: ctl,
          people: people.length > 1 ? people : [], person: people.length > 1 ? massPeople.defaultFor(user.id) : SHARED });
      }
      // One websocket message or service call from the card, checked against server/music.js before it goes to HA.
      if (p === '/api/music/ws' && req.method === 'POST') {
        if (direct) {
          const b = await readBody(req);
          const pid = massPeople.check(b.person);
          const c = checkMusicMsg(b.msg, { players: new Set(players), favButtons: new Map(), queues: mass.queueIds(players), maEntry: DIRECT_ENTRY, mqEntry: DIRECT_ENTRY });
          if (c.local) return send(res, 200, { result: c.local });
          if (c.control && !ctl) return send(res, 403, { error: 'Du har ikke ret til at styre ting' });
          // the speakers' own controls never need the person's connection
          const lib = c.send.domain === 'media_player' ? undefined : await personOf(pid);
          return send(res, 200, { result: await mass.execute(c.send, lib) });
        }
        if (!ha.status.connected) return send(res, 503, { error: 'Ikke forbundet til Home Assistant' });
        const b = await readBody(req);
        await personOf(b.person);
        const info = ha.maInfo || { favButtons: new Map() };
        const mine = new Set(players);
        const ctx = {
          players: mine,
          favButtons: new Map([...info.favButtons].filter(([id]) => mine.has(id))),
          queues: new Set(players.map((id) => ha.states.get(id)?.a?.active_queue).filter(Boolean)),
          maEntry: await ha.maEntry().catch(() => null),
          mqEntry: await ha.mqEntry().catch(() => null),
        };
        const c = checkMusicMsg(b.msg, ctx);
        if (c.local) return send(res, 200, { result: c.local });
        if (c.control && !ctl) return send(res, 403, { error: 'Du har ikke ret til at styre ting' });
        return send(res, 200, { result: await ha.send(c.send, 30_000) });
      }
      if (req.method !== 'POST') return send(res, 405, { error: 'Kun POST' });
      if (!ctl) return send(res, 403, { error: 'Du har ikke ret til at styre ting' });
      const b = await readBody(req);
      if (!players.includes(b.player)) throw new Error('Ukendt afspiller');
      if (p === '/api/music/control') {
        const map = {
          play_pause: ['media_play_pause'], play: ['media_play'], pause: ['media_pause'], next: ['media_next_track'], previous: ['media_previous_track'],
          stop: ['media_stop'], on: ['turn_on'], off: ['turn_off'],
          volume: ['volume_set', () => { const v = Number(b.value); if (!Number.isFinite(v) || v < 0 || v > 1) throw new Error('Ugyldig lydstyrke'); return { volume_level: Math.round(v * 100) / 100 }; }],
          mute: ['volume_mute', () => ({ is_volume_muted: !!b.value })],
          shuffle: ['shuffle_set', () => ({ shuffle: !!b.value })],
          repeat: ['repeat_set', () => { if (!['off', 'all', 'one'].includes(b.value)) throw new Error('Ugyldig gentagelse'); return { repeat: b.value }; }],
        };
        const m = map[b.cmd]; if (!m) throw new Error('Ukendt handling');
        const svcData = m[1] ? m[1]() : undefined;
        if (direct) await mass.execute({ domain: 'media_player', service: m[0], service_data: svcData, target: { entity_id: b.player } });
        else await ha.callService('media_player', m[0], b.player, svcData);
        return send(res, 200, { ok: true });
      }
      if (p === '/api/music/play') {
        const uri = String(b.uri || '');
        if (!/^[a-z0-9_-]+:\/\/\S+$/i.test(uri) || uri.length > 300) throw new Error('Ugyldigt medie');
        if (b.type && !MA_TYPES.concat('track').includes(b.type)) throw new Error('Ukendt type');
        const enqueue = b.enqueue || 'play';
        if (!['play', 'replace', 'next', 'add'].includes(enqueue)) throw new Error('Ukendt kø-valg');
        const playData = { media_id: uri, ...(b.type ? { media_type: b.type } : {}), enqueue };
        const lib = await personOf(b.person);
        if (direct) await mass.execute({ domain: 'music_assistant', service: 'play_media', service_data: playData, target: { entity_id: b.player } }, lib);
        else await ha.callService('music_assistant', 'play_media', b.player, playData);
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: 'Ukendt' });
    }
    const rm = p.match(/^\/api\/services\/([^/]+)\/refresh$/);
    if (rm && req.method === 'POST') {
      const svc = services.find((s) => s.id === rm[1]);
      if (!svc || !canSee(user, svc)) return send(res, 404, { error: 'Ukendt tjeneste' });
      await Promise.all([runProbe(svc), runAdapter(svc)]);
      pushServices();
      return send(res, 200, publicService(svc, user));
    }

    // ---- admin only from here ----
    if (!admin) return send(res, 403, { error: 'Kun for administratorer' });
    if (p === '/api/setup' && req.method === 'GET') return send(res, 200, { notice: siteNotice(siteState), keys: SETUP_KEYS });
    if (p === '/api/setup' && req.method === 'POST') {
      // The first-run setup (or the setup of an install whose site.json is missing): the answers are checked like every
      // other setting, written into a NEW site.json (never over an existing one) and saved as the current settings.
      if (siteState.present) return send(res, 409, { error: 'Den lokale opsætning findes allerede – ret den under Indstillinger' });
      const body = await readBody(req);
      for (const k of Object.keys(body || {})) if (!SETUP_KEYS.includes(k)) throw new Error(`${k}: hører ikke til opsætningen`);
      if (!String(body?.ha?.url || '').trim()) throw new Error('ha.url: skriv adressen på Home Assistant');
      const patch = settingsPatch(body, settings, baseDefaults);
      try { createSite(patch); } catch (e) { if (e.status === 409) return send(res, 409, { error: e.message }); throw e; }
      ({ site, state: siteState } = loadSite());
      baseDefaults = baseSettings(site);
      for (const [k, v] of Object.entries(patch)) if (v !== undefined) settings[k] = v;
      settings.fallbacks = structuredClone(site?.fallbacks || {});
      saveSettings(); schedule(); ha.subscribe().catch(() => {});
      broadcastEach('settings', () => settings);
      extras.add('system', 'info', `${user.name || user.username}: den lokale opsætning er gemt`);
      return send(res, 200, { ok: true, settings, localSetup: siteNotice(siteState) });
    }

    // ---- the desktop app's builds from GitHub (server/desktopsync.js): status, and "Søg nu" ----
    if (p === '/api/desktop/sync' && req.method === 'GET') return send(res, 200, desktopSync.status());
    if (p === '/api/desktop/sync' && req.method === 'POST') {
      // Answers when the check is done, or after 15 s with "checking" (big downloads); the rest comes as 'desktop-sync'.
      const run = desktopSync.check({ force: true });
      await Promise.race([run, new Promise((r) => setTimeout(r, 15_000))]);
      return send(res, 200, desktopSync.status());
    }

    // ---- Indstillinger → Opdateringer: Kontrolrum itself, the desktop app and the music card ----
    if (p === '/api/opdateringer' && req.method === 'GET') return send(res, 200, updatesBox());
    if (p === '/api/opdateringer/kontrolrum/check' && req.method === 'POST') { await selfUpdate.check(); return send(res, 200, updatesBox()); }
    if (p === '/api/opdateringer/kontrolrum/update' && req.method === 'POST') {
      selfUpdate.request(String((await readBody(req).catch(() => ({})))?.tag || ''), user.username);
      return send(res, 200, updatesBox());
    }
    if (p === '/api/opdateringer/kontrolrum/cancel' && req.method === 'POST') { selfUpdate.cancel(); return send(res, 200, updatesBox()); }

    // ---- updates: HA's update entities (HA, apps, HACS, firmware, Unraid containers), installed one at a time ----
    if (p === '/api/updates' && req.method === 'GET') return send(res, 200, updates.state());
    if (p === '/api/updates/install' && req.method === 'POST') {
      const b = await readBody(req);
      const ids = Array.isArray(b.ids) ? b.ids.filter((x) => typeof x === 'string' && /^update\.[a-z0-9_]+$/.test(x)) : [];
      if (!b.all && !b.everything && !ids.length) throw new Error('Vælg hvad der skal opdateres');
      updates.install(ids, user.name || user.username, b.everything ? 'everything' : !!b.all);
      return send(res, 200, updates.state());
    }
    if (p === '/api/updates/stop' && req.method === 'POST') { updates.stop(); return send(res, 200, updates.state()); }
    if (p === '/api/updates/dismiss' && req.method === 'POST') { updates.dismiss(); return send(res, 200, updates.state()); }
    if (p === '/api/updates/restart-ha' && req.method === 'POST') {
      if (!ha.status.connected) throw new Error('Ikke forbundet til Home Assistant');
      if (updates.job && !updates.job.finishedAt) throw new Error('Vent til opdateringerne er færdige');
      await ha.send({ type: 'call_service', domain: 'homeassistant', service: 'restart' }).catch((e) => { if (e.code !== 'HA_DISCONNECTED') throw e; });
      if (updates.job) { updates.job.restartSuggested = false; updates.emit('change'); }
      return send(res, 200, { ok: true });
    }

    if (p === '/api/ha/login') {
      const origin = `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
      const state = crypto.randomBytes(16).toString('hex');
      oauthStates.set(state, { origin, at: Date.now() });
      const haBrowser = (settings.ha.browserUrl || settings.ha.url).replace(/\/+$/, '');
      const q = new URLSearchParams({ client_id: `${origin}/`, redirect_uri: `${origin}/auth/callback`, state, response_type: 'code' });
      return send(res, 302, '', { location: `${haBrowser}/auth/authorize?${q}` });
    }
    if (p === '/auth/callback') {
      const st = oauthStates.get(url.searchParams.get('state'));
      oauthStates.delete(url.searchParams.get('state'));
      if (!st || Date.now() - st.at > 10 * 60_000) return send(res, 400, 'Login-forsøget er udløbet. Prøv igen.');
      try {
        await ha.exchangeCode(url.searchParams.get('code'), `${st.origin}/`);
        return send(res, 302, '', { location: '/?ha=ok' });
      } catch (e) {
        return send(res, 302, '', { location: `/?ha=fejl&msg=${encodeURIComponent(e.message)}` });
      }
    }
    if (p === '/api/users' && req.method === 'GET') return send(res, 200, usersList());
    // ---- Indstillinger → Musik: the persons with their own Music Assistant user (server/masspeople.js). Never a token out. ----
    if (p === '/api/music-people' && req.method === 'GET') {
      return send(res, 200, { people: massPeople.adminList(), users: auth.users.map((u) => ({ id: u.id, name: u.name || u.username })),
        direct: mass.active, shared: massClient.publicStatus(), configured: !!massService() });
    }

    if (req.method === 'GET') return send(res, 404, { error: 'Ukendt endpoint' });
    const body = await readBody(req);

    if (p === '/api/users' && req.method === 'POST') {
      const u = auth.createUser(body);
      return send(res, 200, auth.publicUser(u));
    }
    const um = p.match(/^\/api\/users\/([^/]+)(\/logout)?$/);
    if (um) {
      if (um[2] && req.method === 'POST') { auth.logoutAll(um[1]); refreshUser(um[1]); return send(res, 200, { ok: true }); }
      if (req.method === 'PUT') {
        const u = auth.updateUser(um[1], body); refreshUser(u.id);
        // a lost right (role, rights, access to the app) drops the sessions held for them – in every app, not only those kept warm
        for (const s of services) if (!mayAutoLogin(u, s)) forgetSession(s.id, u.id);
        return send(res, 200, auth.publicUser(u));
      }
      if (req.method === 'DELETE') {
        if (um[1] === user.id) throw new Error('Du kan ikke slette dig selv');
        auth.deleteUser(um[1]); refreshUser(um[1]); devices.revokeUser(um[1], user.id);
        // their app links (Tjenester → Login) and the sessions held for them in the apps go with them
        let linked = false;
        for (const s of services) {
          forgetSession(s.id, um[1]);
          if (s.ssoUsers?.[um[1]] !== undefined) { delete s.ssoUsers[um[1]]; if (!Object.keys(s.ssoUsers).length) delete s.ssoUsers; linked = true; }
        }
        if (linked) { saveServices(); pushServices(); }
        return send(res, 200, { ok: true });
      }
    }
    const mpm = p.match(/^\/api\/music-people(?:\/([a-z0-9-]{1,40})(\/token)?)?$/);
    if (mpm) {
      const list = cleanPeople(settings.music?.people);
      const savePeople = (next) => { settings.music = { ...settings.music, people: cleanPeople(next) }; saveSettings(); saveSecrets(); };
      const setToken = async (id, token) => {
        const all = { ...(secrets._massPeople || {}) };
        if (token) { all[id] = token; } else delete all[id];
        if (Object.keys(all).length) secrets._massPeople = all; else delete secrets._massPeople;
      };
      const userOf = (v) => { if (!v) return undefined; if (!auth.users.some((u) => u.id === v)) throw new Error('Ukendt bruger'); return v; };
      const out = () => send(res, 200, { people: massPeople.adminList() });
      if (!mpm[1] && req.method === 'POST') {
        const name = String(body.name || '').trim().slice(0, 40);
        if (!name) throw new Error('Skriv et navn');
        const token = String(body.token || '').trim();
        const id = newPersonId(name, new Set(list.map((x) => x.id)));
        const check = token ? await checkToken({ url: massPeople.getUrl(), token }) : null;
        if (token) await setToken(id, token);
        savePeople([...list, { id, name, user: userOf(body.user), ...(check?.user ? { maUser: check.user } : {}) }]);
        return out();
      }
      const cur = mpm[1] && list.find((x) => x.id === mpm[1]);
      if (!cur) return send(res, 404, { error: 'Ukendt person' });
      if (mpm[2] && req.method === 'POST') {
        // blank + Gem removes the token, as with the GitHub token
        const token = String(body.token || '').trim();
        const check = token ? await checkToken({ url: massPeople.getUrl(), token }) : null;
        await setToken(cur.id, token);
        savePeople(list.map((x) => (x.id === cur.id ? { ...x, maUser: check?.user || undefined } : x)));
        return out();
      }
      if (!mpm[2] && req.method === 'PUT') {
        const name = body.name === undefined ? cur.name : String(body.name || '').trim().slice(0, 40);
        if (!name) throw new Error('Skriv et navn');
        savePeople(list.map((x) => (x.id === cur.id ? { ...x, name, user: body.user === undefined ? x.user : userOf(body.user) } : x)));
        return out();
      }
      if (!mpm[2] && req.method === 'DELETE') {
        await setToken(cur.id, '');
        savePeople(list.filter((x) => x.id !== cur.id));
        return out();
      }
      return send(res, 405, { error: 'Ikke tilladt' });
    }
    if (p === '/api/github/token' && req.method === 'POST') {
      if (body.token) secrets._github = { token: String(body.token).trim() }; else delete secrets._github;
      saveSecrets();
      await Promise.all(services.filter((s) => s.adapter === 'github').map(runAdapter));
      pushServices();
      desktopSync.check().catch(() => {});
      return send(res, 200, { ok: true, set: !!secrets._github });
    }
    if (p === '/api/ha/token' && req.method === 'POST') {
      if (!body.token) throw new Error('Token mangler');
      secrets._ha = { mode: 'token', token: String(body.token).trim() };
      saveSecrets(); ha.restart();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/ha' && req.method === 'DELETE') {
      delete secrets._ha; saveSecrets(); ha.stop(); ha.setStatus({ connected: false, error: 'Ikke forbundet til Home Assistant' });
      return send(res, 200, { ok: true });
    }
    if (p === '/api/monitoring' && req.method === 'PUT') {
      const off = new Set(body.off || []);
      for (const svc of services) {
        if (off.has(svc.id)) svc.monitor = false; else delete svc.monitor;
        if (svc.monitor === false) delete runtime[svc.id];
      }
      saveServices();
      await Promise.all(services.filter((s) => s.monitor !== false).map((s) => Promise.all([runProbe(s), runAdapter(s)])));
      pushServices();
      return send(res, 200, { ok: true, off: [...off] });
    }
    if (p === '/api/settings' && req.method === 'PUT') {
      // every other key is checked field by field (server/settingsvalidate.js); unknown keys and wrong types are refused
      const patch = settingsPatch(body, settings, baseDefaults);
      // Home Assistant's login (token or OAuth) is not sent to a new host unless the admin says so (keepLogin).
      const haHost = patch.ha !== undefined && secrets._ha ? loginMoves([settings.ha?.url], [patch.ha?.url])[0] || '' : '';
      if (haHost && typeof body.keepLogin !== 'boolean') return send(res, 409, keepLoginAsk('Home Assistant', [haHost]));
      const famWas = settings.familyHa?.items || [];
      // The desktop app's GitHub repo and channel: checked, and a change looks at GitHub at once.
      const was = `${settings.desktopRepo}|${settings.desktopChannel}`;
      const repo = body.desktopRepo === undefined ? null : String(body.desktopRepo || '').trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$|\/+$/g, '');
      if (repo && !/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(repo)) throw new Error('Repo skal skrives som ejer/navn, fx MRDonnii/kontrolrum-desktop');
      for (const k of ['desktopChannel', 'kontrolrumChannel']) if (body[k] !== undefined && !['stable', 'beta'].includes(body[k])) throw new Error('Kanal skal være stable eller beta');
      const chWas = settings.kontrolrumChannel;
      if (body.kontrolrumChannel !== undefined) settings.kontrolrumChannel = body.kontrolrumChannel;
      if (repo !== null) settings.desktopRepo = repo || baseDefaults.desktopRepo;
      if (body.desktopChannel !== undefined) settings.desktopChannel = body.desktopChannel;
      for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete settings[k]; else settings[k] = v; }
      // the built-in rules (Kontrolrum's and the Spamfilter's own images) always stay, as after a restart (defaults.js)
      if (patch.updates !== undefined) settings.updates = { ...baseDefaults.updates, ...settings.updates, manual: [...new Set([...(baseDefaults.updates?.manual || []), ...(settings.updates?.manual || [])])] };
      if (haHost && !body.keepLogin) { delete secrets._ha; saveSecrets(); ha.stop(); ha.setStatus({ connected: false, error: 'Ikke forbundet til Home Assistant – log ind igen' }); }
      if (haHost) extras.add('ha', 'info', `${user.name || user.username}: ny Home Assistant-adresse (${haHost}) – login ${body.keepLogin ? 'beholdt' : 'slettet'}`);
      // a house on another host loses its token (familyha.js addressesChanged)
      const famCleared = patch.familyHa !== undefined ? familyHa.addressesChanged(famWas) : [];
      if (famCleared.length) extras.add('familyha', 'warning', `${user.name || user.username}: ny adresse – tokenet til ${famCleared.join(', ')} er slettet`);
      if (`${settings.desktopRepo}|${settings.desktopChannel}` !== was) desktopSync.check({ force: true }).catch(() => {});
      if (body.kontrolrumChannel !== undefined && chWas !== body.kontrolrumChannel) selfUpdate.check().catch(() => {});
      saveSettings(); schedule(); ha.subscribe().catch(() => {});
      broadcastEach('settings', () => settings);
      // famCleared: the houses whose token this very save deleted (the page says so without comparing clocks)
      return send(res, 200, famCleared.length ? { ...settings, famCleared } : settings);
    }
    if (p === '/api/services' && req.method === 'POST') {
      const svc = cleanService(body);
      svc.id = body.id && !services.some((s) => s.id === body.id) ? slug(body.id).replace(/_/g, '-') : `${slug(svc.name).replace(/_/g, '-')}-${crypto.randomBytes(2).toString('hex')}`;
      svc.source = 'manual';
      services.push(svc); saveServices();
      await Promise.all([runProbe(svc), runAdapter(svc)]);
      ha.subscribe().catch(() => {});
      pushServices();
      return send(res, 200, publicService(svc, user));
    }
    // Indstillinger → Tjenester: the top menu's order in one go (drag and drop). `ids` = the services in the top menu, first
    // first; each gets order 1000, 1001, … (the seed's convention: after the group's other services), nothing else changes.
    if (p === '/api/services/nav-order' && req.method === 'PUT') {
      const ids = body?.ids;
      if (!Array.isArray(ids) || !ids.length || ids.length > 100 || !ids.every((x) => typeof x === 'string')) throw new Error('ids skal være en liste med tjenester');
      if (new Set(ids).size !== ids.length) throw new Error('En tjeneste står to gange');
      const list = ids.map((id) => services.find((s) => s.id === id));
      if (list.some((s) => !s)) return send(res, 404, { error: 'Ukendt tjeneste' });
      if (list.some((s) => !s.navLink)) throw new Error('Kun tjenester i topmenuen kan sorteres');
      list.forEach((s, i) => { s.order = 1000 + i; });
      saveServices(); pushServices();
      return send(res, 200, { order: list.map((s) => ({ id: s.id, order: s.order })) });
    }
    const m = p.match(/^\/api\/services\/([^/]+)(\/secrets)?$/);
    if (m) {
      const idx = services.findIndex((s) => s.id === m[1]);
      if (idx < 0) return send(res, 404, { error: 'Ukendt tjeneste' });
      const svc = services[idx];
      if (m[2] && req.method === 'PUT') {
        const cur = { ...(secrets[svc.id] || {}) };
        for (const [k, v] of Object.entries(body)) { if (v === '' || v == null) delete cur[k]; else cur[k] = String(v); }
        if (Object.keys(cur).length) secrets[svc.id] = cur; else delete secrets[svc.id];
        saveSecrets(); syncProxyPorts(); forgetSession(svc.id);
        if (svc.adapter === 'musicassistant') await massClient.settled(4000);
        // "Gem og test" tests the stored "Automatisk login" user (the shared session); the admin's own linked session is
        // logged in anew when they next open the app (ownLoginStatus)
        const login = loginOf(svc);
        await Promise.all([runProbe(svc), runAdapter(svc), login ? sessionCookies(svc, login, true) : null]);
        pushServices();
        return send(res, 200, publicService(svc, user));
      }
      if (!m[2] && req.method === 'PUT') {
        const next = cleanService(body, svc);
        const elsewhere = newHosts(svc, next);
        const moved = Object.keys(secrets[svc.id] || {}).length ? elsewhere : [];
        if (moved.length && typeof body.keepLogin !== 'boolean') return send(res, 409, keepLoginAsk(svc.name, moved));
        services[idx] = next;
        saveServices();
        // the session held for the old address (cookies, CSRF) never goes to the new one, even with "Behold login": the kept
        // login signs in there anew
        if (elsewhere.length) { forgetSession(svc.id); syncProxyPorts(); }
        if (moved.length) {
          if (!body.keepLogin) { delete secrets[svc.id]; saveSecrets(); syncProxyPorts(); }
          extras.add('service', 'info', `${user.name || user.username}: ${svc.name} har fået en ny adresse (${moved.join(', ')}) – login ${body.keepLogin ? 'beholdt' : 'slettet'}`);
        }
        // Another login method: the held session belongs to the old one, and the app may now need its own port.
        if ((services[idx].loginType || '') !== (svc.loginType || '')) { forgetSession(svc.id); syncProxyPorts(); }
        // A user linked to another app user (or unlinked) is logged in anew as that user: their old session goes.
        const was = svc.ssoUsers || {}; const now = services[idx].ssoUsers || {};
        for (const id of new Set([...Object.keys(was), ...Object.keys(now)])) if (was[id] !== now[id]) forgetSession(svc.id, id);
        await Promise.all([runProbe(services[idx]), runAdapter(services[idx])]);
        ha.subscribe().catch(() => {});
        pushServices();
        return send(res, 200, publicService(services[idx], user));
      }
      if (!m[2] && req.method === 'DELETE') {
        services.splice(idx, 1); delete secrets[svc.id]; delete history[svc.id]; delete runtime[svc.id];
        saveServices(); saveSecrets(); syncProxyPorts();
        pushServices();
        return send(res, 200, { ok: true });
      }
    }
    return send(res, 404, { error: 'Ukendt endpoint' });
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
});

server.on('upgrade', (req, socket, head) => {
  if (!isLocalNet(req.socket.remoteAddress)) { socket.destroy(); return; }
  const asvc = appSvc(req);
  if (asvc !== undefined) {
    const u = asvc && appUser(req, asvc);
    if (!u) { socket.destroy(); return; }
    const login = appLogin(u, asvc);
    return proxyAppSocket(req, socket, head, u, asvc, login);
  }
  const user = auth.userFromReq(req);
  if (!user) { socket.destroy(); return; }
  const lv = req.url.match(/^\/api\/live\/([a-z0-9_]+)(\?hd=1)?$/);
  if (lv) return liveUpgrade(req, socket, head, user, lv[1], !lv[2]);
  const m = req.url.match(/^\/open\/([^/]+)\//);
  if (m) {
    const svc = services.find((s) => s.id === m[1]);
    if (!svc || !mayAutoLogin(user, svc)) { socket.destroy(); return; }
    const login = loginFor(user, svc);
    return proxyUpgrade(req, socket, head, svc, login, `/open/${svc.id}/`, false, false, authFor(svc, login));
  }
  const stray = strayTarget(req, req.url.split('?')[0], user);
  if (!stray) { socket.destroy(); return; }
  proxyUpgrade(req, socket, head, stray.svc, stray.login, `/open/${stray.svc.id}/`, true, false, authFor(stray.svc, stray.login));
});

// ---------- timers ----------
let probeTimer; let adapterTimer;
function schedule() {
  clearInterval(probeTimer); clearInterval(adapterTimer);
  probeTimer = setInterval(probeAll, Math.max(15, settings.probeIntervalSec) * 1000);
  adapterTimer = setInterval(adaptAll, Math.max(15, settings.adapterIntervalSec) * 1000);
}

// Extra listen ports (e.g. 80 on the container's own LAN IP) serve the same app.
for (const extra of String(process.env.EXTRA_PORTS || '').split(',').map((x) => Number(x.trim())).filter((x) => x && x !== PORT)) {
  const twin = http.createServer((req, res) => server.emit('request', req, res));
  twin.on('upgrade', (req, socket, head) => server.emit('upgrade', req, socket, head));
  twin.on('error', (e) => console.error(`Port ${extra}:`, e.message));
  twin.listen(extra, () => console.log(`Kontrolrum lytter også på :${extra}`));
}

// HTTPS (iPhone web app: service worker, passkeys): on HTTPS_PORT once a certificate is in /data/certs (fullchain.pem +
// privkey.pem, renewed by the acme job on Unraid). A renewed certificate is picked up without a restart.
{
  const port = Number(process.env.HTTPS_PORT || 0);
  const dir = store.file('certs');
  const files = [path.join(dir, 'fullchain.pem'), path.join(dir, 'privkey.pem')];
  const load = () => ({ cert: fs.readFileSync(files[0]), key: fs.readFileSync(files[1]) });
  let started = false;
  const start = () => {
    if (started || !port || !files.every((f) => fs.existsSync(f))) return;
    let tlsSrv;
    try { tlsSrv = https.createServer(load(), (req, res) => server.emit('request', req, res)); } catch (e) { console.error('HTTPS:', e.message); return; }
    started = true;
    tlsSrv.on('upgrade', (req, socket, head) => server.emit('upgrade', req, socket, head));
    tlsSrv.on('error', (e) => console.error(`HTTPS :${port}:`, e.message));
    tlsSrv.listen(port, () => console.log(`Kontrolrum lytter med HTTPS på :${port}`));
    let mtime = fs.statSync(files[0]).mtimeMs;
    setInterval(() => {
      try { const m = fs.statSync(files[0]).mtimeMs; if (m !== mtime) { tlsSrv.setSecureContext(load()); mtime = m; console.log('HTTPS: nyt certifikat indlæst'); } } catch { /* mid-write */ }
    }, 10 * 60_000);
  };
  start();
  if (port && !started) setInterval(start, 5 * 60_000); // the first certificate arrives later
}

server.listen(PORT, () => {
  console.log(`Kontrolrum ${VERSION} lytter på :${PORT} (data: ${store.DATA_DIR})${auth.setupRequired() ? ' – opret administrator i browseren' : ''}`);
  schedule();
  syncProxyPorts();
  checkAppHosts().catch(() => {});
  setTimeout(() => warmSessions().catch(() => {}), 15_000);
  probeAll();
  adaptAll();
  ha.start();
  desktopSync.start();
  selfUpdate.start();
  maUpdate.start();
});

process.on('uncaughtException', (e) => console.error('Uventet fejl:', e));

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => { store.save('history.json', history); auth.flush(true); devices.flush(); process.exit(0); });
}
