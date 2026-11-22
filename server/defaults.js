// Default settings – NEUTRAL: nothing about a particular home, network or person lives in the program (the owner's rule
// 2026-11-22, "ingen personlige data i koden"). Three layers, each one over the one before:
//   1. DEFAULT_SETTINGS below: empty fields and generic examples only;
//   2. DATA_DIR/site.json: this installation's own defaults ("lokal opsætning"), written once by the first-run setup or by
//      the one-off migration of an existing install. Kontrolrum only ever creates it – it never rewrites or deletes it;
//   3. DATA_DIR/settings.json: everything changed later in Indstillinger.
// `fallbacks` (only in site.json): the values a field falls back to while it is empty.
export const DEFAULT_SETTINGS = {
  title: 'Kontrolrum',
  probeIntervalSec: 60,
  adapterIntervalSec: 60,
  // The server's name (the Unraid host): labels such as "Unraid (<navn>)" and the prefix Home Assistant puts on its
  // entities' names ("<navn> Container x"). Blank = "Server".
  serverName: '',
  ha: {
    // Address the server uses to reach HA (set in the first-run setup).
    url: '',
    // Address the browser is sent to for "Log ind med Home Assistant" (blank = same as url).
    browserUrl: '',
    // Link used for "Åbn Home Assistant".
    openUrl: '',
    // Entities matched by these patterns are streamed live to the page.
    patterns: [
      '^sensor\\.system_monitor_',
      '^person\\.',
      '^media_player\\.',
      '^weather\\.',
      '^(sensor|switch)\\.adguard_home_',
      '^sensor\\.(home_assistant_uptime|backup_last_successful_automatic_backup|backup_next_scheduled_automatic_backup)$',
      '^event\\.[a-z0-9_]+_doorbell$',
    ],
    // Only these entities may be switched from the page.
    actionPatterns: [
      '^switch\\.adguard_home_[a-z0-9_]+_protection$',
    ],
    // Container switch lookup for a service's "container" field. {slug} = container name in snake_case. Blank = off.
    containerPattern: '',
  },
  // Header and overview tiles. Blank = hidden.
  overview: {
    weather: '', outdoorTemp: '', price: '', power: '', alarm: '',
    carName: '', carBattery: '', carRange: '', haCore: 'update.home_assistant_core_update',
    // Protect camera shown in the top bar when no camera is active (base name, e.g. "indgang").
    camFallback: '',
    // Second top camera on big screens when nothing else is active.
    camFallback2: '',
    // Vehicle detections only count on these cameras (empty = every camera).
    vehicleCams: [],
    // The weather page (/ny/ "Vejr"): every sensor/binary_sensor/image of the weather integration with this object-id prefix.
    weatherPrefix: '',
    // Cameras that are on the front page only while their machine works – base → conditions, any one true.
    camWhen: {},
    // Cameras from HA that are not UniFi Protect (Reolink, Frigate, generic …): camera.* entities chosen in Indstillinger.
    extraCams: [],
  },
  // The desktop app's builds come from this GitHub repo's releases (server/desktopsync.js) – the program's own publisher,
  // not a household value. "beta" also takes prereleases, "stable" only full releases.
  desktopRepo: 'MRDonnii/kontrolrum-desktop',
  desktopChannel: 'beta',
  // Indstillinger → Opdateringer (server/selfupdate.js): Kontrolrum's own releases. "stable" (default) only full releases,
  // "beta" prereleases too. It never goes to an older version.
  kontrolrumChannel: 'stable',
  updates: {
    // update entities never installed from here: images built locally with their own update procedure – Kontrolrum itself
    // (an update through Unraid would stop it, or pull an image that doesn't exist) and the Spamfilter. Any server name.
    manual: ['^update\\.(?:[a-z0-9_]+_)?container_(spamfilter|kontrolrum)(_[a-z0-9]+)?_update$'],
    unraidCheck: '00:10', // when Unraid itself looks for new container images (its docker_update schedule)
  },
  // Energy page: groups of cost sensors (today / month / total / per run) and the house meter for today vs yesterday.
  energy: { house: '', houseMonth: '', groups: [] },
  // Backup page: Home Assistant sensors and files in the backup share (mounted read-only at /backup).
  backups: {
    dir: '/backup', usage: '', note: '',
    items: [
      { id: 'ha', name: 'Home Assistant (automatisk)', entity: 'sensor.backup_last_successful_automatic_backup', next: 'sensor.backup_next_scheduled_automatic_backup', warnH: 30, critH: 72 },
    ],
  },
  // Familie-HA (administrators only): read-only status of the family's Home Assistants. Tokens for the remote ones
  // live in secrets.json (_familyHa), never here.
  familyHa: {
    items: [
      { id: 'own', name: 'Hjemme', place: 'vores eget HA', own: true },
    ],
  },
  // Sundhed (administrators only): addresses, the watchdogs' entities (watch: role -> entity, see server/health.js),
  // backup rows to include, scrub age. Blank address = no link.
  health: { unraidUrl: '', hch5Url: '', kioskUrl: '', scrubDays: 40, backups: ['ha'], backupTitle: '', watch: {} },
  // Cloudflare (on Sundhed, server/cloudflare.js): tunnels, zones and the 5xx share, read with a read-only token kept in
  // secrets.json (_cloudflare). ignore = tunnel names/ids left out; ignoreHosts = extra host names left out of the 5xx share.
  cloudflare: { pollMin: 5, holdMin: 5, holdPolls: 2, minConnections: 4, ignore: [], ignoreHosts: [], errorRate: { warnPct: 5, critPct: 25, minErrors: 20 } },
  // "Spørg huset": local model on Ollama.
  ask: { model: 'gemma3:4b' },
  // The speaker the Musik page starts on; empty = the HA card's default_player.
  music: { defaultPlayer: '' },
  // Face ID (passkeys) works on these HTTPS names only. The first is Kontrolrum's public address (https://<navn>).
  passkeyHosts: [],
  // Apps on their own name through the tunnel (kr-<id>.<appDomain>, server/apphost.js). Empty = off.
  appDomain: '',
  // Kontrolrum's own addresses (origins) that may show an app in an iframe, besides the public one (server/embed.js).
  embed: { frameOrigins: [] },
  // The house's name (the brand line and the front page's heading).
  home: { name: '' },
  // The network tile (UniFi through Home Assistant): client counters, gateway load and which device states are listed.
  network: { name: '', clients: '', iot: [], guest: '', other: [], cpu: '', memory: '', devices: '', match: '' },
  // Varme: everything that heats or ventilates the house, controlled through Home Assistant (only these entities).
  heat: { mode: '', rooms: [], floors: [], pumps: [], sourceAuto: '', roomUse: {}, usage: { district: {}, units: [] }, vent: {} },
  // The iOS widgets' pairing code (Indstillinger → Enheder): Kontrolrum's address at home and from outside. Blank = the
  // address the settings page was opened on / https://<first passkey host>.
  widget: { homeUrl: '', outsideUrl: '' },
  // "Forlad huset": entity ids matching this are left out. Blank = nothing left out.
  leave: { exclude: '' },
  // The front page's price card (a /local file in Home Assistant) in the energy tile. Blank url = the plain tile.
  priceCard: { url: '', config: {}, entities: [] },
  // Car + charger panel on the front page (energy panel). Blank = hidden field. prefix = the car's entity names
  // (sensor.<prefix>_battery …), chargerPrefix = the charger's (sensor.<chargerPrefix>_charger_mode …); blank = no car page.
  car: { name: '', prefix: '', chargerPrefix: '' },
  // Calendars shown next to the clock (entity, short name, allDay = only all-day events). Colours follow the list order.
  calendarDays: 4,
  calendars: [],
  groups: [
    { id: 'hjem', icon: 'home', name: 'Hjem', accent: '#3987e5' },
    { id: 'server', icon: 'server', name: 'Server', accent: '#9085e9' },
    { id: 'netvaerk', icon: 'wifi', name: 'Netværk', accent: '#199e70' },
    { id: 'medier', icon: 'play', name: 'Medier', accent: '#d95926' },
    { id: 'fjern', icon: 'pin', name: 'Fjern', accent: '#c98500' },
  ],
};

// The installation's defaults: DEFAULT_SETTINGS with site.json's values over it (the same one-level merge as for
// settings.json). `fallbacks` is never part of the settings themselves.
export function baseSettings(site) {
  const s = structuredClone(DEFAULT_SETTINGS);
  if (!site || typeof site !== 'object') return s;
  for (const [k, v] of Object.entries(site)) {
    if (k === 'fallbacks' || k === 'notify' || k.startsWith('_')) continue; // notify: the retired phone notifications
    if (v && typeof v === 'object' && !Array.isArray(v) && s[k] && typeof s[k] === 'object' && !Array.isArray(s[k])) s[k] = { ...s[k], ...structuredClone(v) };
    else s[k] = structuredClone(v);
  }
  return s;
}

export function mergeSettings(saved, site = null) {
  const base = baseSettings(site);
  const s = structuredClone(base);
  if (!saved) { s.fallbacks = site?.fallbacks && typeof site.fallbacks === 'object' && !Array.isArray(site.fallbacks) ? structuredClone(site.fallbacks) : {}; return s; }
  for (const [k, v] of Object.entries(saved)) {
    if (k === 'fallbacks') continue;
    if (v && typeof v === 'object' && !Array.isArray(v) && s[k] && typeof s[k] === 'object' && !Array.isArray(s[k])) {
      s[k] = { ...s[k], ...v };
    } else {
      s[k] = v;
    }
  }
  // A saved ventilation block from before the running level was shown keeps working with the default sensor.
  // The same goes for every ventilation key added later (the card's controls, its facts in `info`, the alarms): a saved
  // block for the same unit gets the missing ones; a key saved empty stays empty; another unit gets nothing guessed.
  const dv = base.heat?.vent || {};
  const sv = s.heat?.vent && typeof s.heat.vent === 'object' ? (s.heat.vent = structuredClone(s.heat.vent)) : null;
  if (sv && dv.level && sv.level === dv.level) {
    for (const [k, v] of Object.entries(dv)) {
      if (!(k in sv)) sv[k] = structuredClone(v);
      else if (k === 'info' && sv.info && typeof sv.info === 'object' && !Array.isArray(sv.info)) sv.info = { ...structuredClone(v), ...sv.info };
    }
  }
  // The music card's own channel (1.99.0–1.100.x) is gone: the card follows Kontrolrum's updates.
  delete s.musicCardChannel;
  // Phone notifications (1.107.0 and before) are gone: Kontrolrum never sends to phones. A saved block is not used or shown.
  delete s.notify;
  // The old car panel's keys (removed template sensors and the car's own charge switch) are dropped from a saved map.
  for (const k of ['chargeSwitch', 'refreshButton', 'finish', 'costNow', 'costMonth', 'bestStart', 'bestEnd', 'bestPrice', 'targetSoc']) {
    if (s.car) delete s.car[k];
  }
  // Pattern lists: keep defaults added in newer versions even if an older list was saved.
  for (const k of ['patterns', 'actionPatterns']) {
    s.ha[k] = [...new Set([...(base.ha[k] || []), ...(s.ha[k] || [])])];
  }
  s.updates.manual = [...new Set([...(base.updates?.manual || []), ...(s.updates?.manual || [])])];
  // what an empty field falls back to: only from site.json, never saved in settings.json (server/index.js saveSettings)
  s.fallbacks = site?.fallbacks && typeof site.fallbacks === 'object' && !Array.isArray(site.fallbacks) ? structuredClone(site.fallbacks) : {};
  return s;
}
