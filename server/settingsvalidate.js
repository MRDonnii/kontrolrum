// PUT /api/settings: what may be changed, and how each field must look (1.103.0, Indstillinger trin 3). Every key that has a
// screen in Indstillinger is described here; anything else is refused with a Danish message that names the field, so a
// typo or a wrong type never lands in settings.json. Administrators only (the route checks that).
//
// Rules for a body:
// - top-level keys not in SCHEMA are refused (a few retired keys from older pages are quietly dropped: RETIRED);
// - an object ("obj") is merged into what is saved: only the keys sent change, and a key sent as null goes back to its
//   default (or away when it has none) – `{ heat: null }` resets the whole block;
// - a list, a map and free JSON ("json") are replaced as a whole;
// - strings are trimmed; '' means "empty/hidden" wherever a field may be blank.

const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

export class SettingsError extends Error { constructor(msg) { super(msg); this.status = 400; } }
const fail = (path, msg) => { throw new SettingsError(`${path}: ${msg}`); };

// ---- field kinds ----
const str = (max = 200, o = {}) => ({ t: 'str', max, ...o });
const entity = (domains, o = {}) => ({ t: 'entity', domains, ...o });
const regex = (max = 500) => ({ t: 'regex', max });
const url = (o = {}) => ({ t: 'url', ...o });
const host = () => ({ t: 'host' });
const int = (min, max) => ({ t: 'int', min, max });
const num = (min, max) => ({ t: 'num', min, max });
const bool = () => ({ t: 'bool' });
const time = () => ({ t: 'time' });
const oneOf = (...of) => ({ t: 'enum', of });
const slug = (o = {}) => ({ t: 'slug', ...o });
const color = () => ({ t: 'color' });
const list = (of, max = 100, min = 0) => ({ t: 'list', of, max, min });
const obj = (keys, required = []) => ({ t: 'obj', keys, required });
const map = (key, of, max = 100) => ({ t: 'map', key, of, max });
const json = (maxBytes = 32_000) => ({ t: 'json', maxBytes });

const ENTITY_RE = /^[a-z_]+\.[a-z0-9_]+$/;
const ICONS = ['home', 'server', 'wifi', 'play', 'cloud', 'pin', 'cube', 'shield', 'bolt', 'grid', 'fan', 'code'];

// One camera condition (overview.camWhen): the camera is in the top rotation while one of its conditions holds.
const camCond = obj({ entity: entity(), states: list(str(60), 20), above: num(-1e9, 1e9), below: num(-1e9, 1e9) }, ['entity']);
const energyItem = obj({ name: str(60, { min: 1 }), icon: str(30), today: entity(['sensor']), month: entity(['sensor']), total: entity(['sensor']), per: entity(['sensor']) }, ['name']);
const energyGroup = obj({ title: str(80, { min: 1 }), kind: oneOf('per'), items: list(energyItem, 60), auto: regex(), autoKey: oneOf('today', 'month', 'total', 'per'), sort: bool() }, ['title']);
const backupItem = obj({
  id: slug(), name: str(80, { min: 1 }), status: str(120, { re: /^[\w.-]+$/, msg: 'skal være et filnavn' }), entity: entity(), next: entity(),
  glob: regex(), dir: str(120, { re: /^[\w.-]+(\/[\w.-]+)*$/, msg: 'skal være en mappe i backup-sharet' }),
  warnH: int(1, 24 * 366), critH: int(1, 24 * 366), missing: str(120),
}, ['id', 'name']);
const familyItem = obj({
  id: slug(), name: str(60, { min: 1 }), place: str(80), url: url(), openUrl: url(), own: bool(), updates: bool(),
  exclude: str(500), ignoreVia: list(str(60), 30),
}, ['id', 'name']);

export const SCHEMA = {
  title: str(60, { min: 1 }),
  probeIntervalSec: int(15, 3600),
  adapterIntervalSec: int(15, 3600),
  serverName: str(40),
  ha: obj({ url: url(), browserUrl: url(), openUrl: url(), patterns: list(regex(), 100), actionPatterns: list(regex(), 100), containerPattern: regex(),
    panels: obj({ unraid: list(regex(), 20), unifi: list(regex(), 20) }), unraid: str(60, { re: /^[a-z0-9_]*$/, msg: 'kun små bogstaver, tal og _' }),
    adguard: str(80, { re: /^[a-z0-9_]*$/, msg: 'kun små bogstaver, tal og _' }) }),
  overview: obj({
    weather: entity(['weather']), outdoorTemp: entity(['sensor']), price: entity(['sensor']), power: entity(['sensor']),
    alarm: entity(['alarm_control_panel']), carName: str(40), carBattery: entity(['sensor']), carRange: entity(['sensor']),
    haCore: entity(['update']), camFallback: slug({ empty: true }), camFallback2: slug({ empty: true }), vehicleCams: list(slug(), 50),
    weatherPrefix: str(60, { re: /^[a-z0-9_]*$/, msg: 'kun små bogstaver, tal og _' }), camWhen: map(slug(), list(camCond, 10), 50),
    extraCams: list(entity(['camera'], { min: 1 }), 60),
  }),
  groups: list(obj({ id: slug(), name: str(40, { min: 1 }), accent: color(), icon: oneOf(...ICONS) }, ['id', 'name', 'accent']), 40, 1),
  calendars: list(obj({ entity: entity(['calendar'], { min: 1 }), name: str(40), allDay: bool() }, ['entity']), 40),
  calendarDays: int(1, 7),
  car: obj({
    name: str(40), battery: entity(), range: entity(), limit: entity(), charging: entity(), plugged: entity(), location: entity(),
    chargerMode: entity(), chargerPower: entity(), session: entity(), plan: entity(), mode: entity(), status: entity(), waitSwitch: entity(),
    planTarget: entity(), planCost: entity(), planEnergy: entity(), costToday: entity(), energyToday: entity(), energyMonth: entity(),
    costYear: entity(), priceTomorrow: entity(),
    prefix: str(60, { re: /^[a-z0-9_]*$/, msg: 'kun små bogstaver, tal og _' }), chargerPrefix: str(60, { re: /^[a-z0-9_]*$/, msg: 'kun små bogstaver, tal og _' }),
  }),
  energy: obj({ house: entity(['sensor']), houseMonth: entity(['sensor']), groups: list(energyGroup, 20) }),
  backups: obj({ dir: str(200, { re: /^\/[\w./-]*$/, msg: 'skal være en sti, fx /backup' }), usage: entity(['sensor']), note: str(400), items: list(backupItem, 40) }),
  ask: obj({ model: str(80, { min: 1, re: /^[\w.:/-]+$/, msg: 'skal være et modelnavn, fx gemma3:4b' }) }),
  leave: obj({ exclude: regex(1000) }),
  heat: obj({
    mode: entity(), rooms: list(entity(['climate'], { min: 1 }), 60), sourceAuto: entity(),
    floors: list(obj({ name: str(60, { min: 1 }), entity: entity(), temp: entity() }, ['name', 'entity']), 40),
    pumps: list(obj({ entity: entity(['climate'], { min: 1 }), use: entity() }, ['entity']), 20),
    roomUse: map(entity(['climate'], { min: 1 }), map(str(30, { re: /^[a-zA-Z]+$/, msg: 'skal være et navn' }), entity(), 20), 60),
    usage: json(), vent: json(),
  }),
  widget: obj({ homeUrl: url(), outsideUrl: url() }),
  // the card's file is fetched as <HA-adresse><url> by /api/ha/pricecard.js: only a path on Home Assistant, never a whole address
  priceCard: obj({ url: str(300, { re: /^\/(?!.*\.\.)[\w./%-]+\.m?js(\?[\w=&.%-]*)?$/, msg: 'skal være en sti i Home Assistant, fx /local/mappe/kort.js' }), config: json(8000), entities: list(entity(null, { min: 1 }), 60) }),
  home: obj({ name: str(60), hideAreas: list(str(60, { min: 1 }), 50), skipPower: regex() }),
  music: obj({ defaultPlayer: entity(['media_player']) }),
  familyHa: obj({ items: list(familyItem, 20) }),
  // Opdateringer: update entities never installed from here (patterns), and when Unraid itself looks for new images
  updates: obj({ manual: list(regex(), 30), unraidCheck: time() }),
  health: obj({ diskPattern: regex(), unraidUrl: url(), hch5Url: url(), kioskUrl: url(), scrubDays: int(1, 365), backups: list(slug(), 40), backupTitle: str(80),
    watch: map(str(40, { re: /^\w+$/, msg: 'skal være et navn' }), entity(), 100), entities: map(str(40, { re: /^\w+$/, msg: 'skal være et navn' }), entity(), 60) }),
  cloudflare: obj({
    pollMin: int(1, 60), holdMin: int(0, 120), holdPolls: int(1, 20), minConnections: int(0, 16),
    ignore: list(str(80, { min: 1 }), 50), ignoreHosts: list(host(), 100),
    errorRate: obj({ warnPct: num(0, 100), critPct: num(0, 100), minErrors: int(0, 1_000_000) }),
  }),
  passkeyHosts: list(host(), 10),
  embed: obj({ frameOrigins: list(url(), 20) }),
  network: obj({ name: str(40), clients: entity(['sensor']), iot: list(entity(['sensor']), 10), guest: entity(['sensor']), other: list(entity(['sensor']), 10),
    cpu: entity(['sensor']), memory: entity(['sensor']), devices: regex(), match: regex() }),
  appDomain: { t: 'host', empty: true },
};
// Handled by the route itself (checked there): the desktop app's repo, the update channels and keepLogin (whether HA's
// login follows a new address).
export const ROUTE_KEYS = ['desktopRepo', 'desktopChannel', 'kontrolrumChannel', 'keepLogin'];
// Sent by pages of older versions and no longer kept – dropped without an error. `notify` = the phone notifications of
// 1.107 and before: Kontrolrum never sends to phones.
export const RETIRED = ['musicCardChannel', 'notify'];

// A field the schema does not know, already in settings.json (written by hand or by an older version): a form that sends it
// back unchanged – a JSON box shows a whole list – must not fail on it (1.103.1). It is kept as it is; a new unknown field,
// or a changed one, is still refused. `cur` = what is saved at the same place (a list item is matched on id, then entity,
// then position).
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const keptAsIs = (cur, k, x) => plain(cur) && Object.hasOwn(cur, k) && same(cur[k], x);
// The saved element a list element is compared with: the one with the same id/entity; an element with an id/entity that is
// not saved yet is new (nothing to compare with). Only an element without either is matched by content, then by position –
// and only with a saved element that has none either.
const KEYED = ['id', 'entity'];
const keyed = (x) => plain(x) && KEYED.some((k) => typeof x[k] === 'string');
function curItem(cur, x, i) {
  if (!Array.isArray(cur)) return undefined;
  if (keyed(x)) {
    for (const key of KEYED) if (typeof x[key] === 'string') { const hit = cur.find((c) => plain(c) && c[key] === x[key]); if (hit) return hit; }
    return undefined;
  }
  return cur.find((c) => !keyed(c) && same(c, x)) ?? (keyed(cur[i]) ? undefined : cur[i]);
}

// ---- checking one value ----
function check(spec, v, path, depth = 0, cur = undefined) {
  switch (spec.t) {
    case 'str': {
      if (typeof v !== 'string') fail(path, 'skal være tekst');
      const s = v.trim();
      if (s.length > spec.max) fail(path, `højst ${spec.max} tegn`);
      if (s.length < (spec.min || 0)) fail(path, 'må ikke være tom');
      if (s && spec.re && !spec.re.test(s)) fail(path, spec.msg || 'har et forkert format');
      return s;
    }
    case 'entity': {
      if (typeof v !== 'string') fail(path, 'skal være en entitet (tekst)');
      const s = v.trim();
      if (!s) { if (spec.min) fail(path, 'mangler en entitet'); return ''; }
      if (s.length > 255 || !ENTITY_RE.test(s)) fail(path, `"${s.slice(0, 60)}" er ikke en entitet (fx sensor.navn)`);
      if (spec.domains && !spec.domains.includes(s.split('.')[0])) fail(path, `skal være en ${spec.domains.map((d) => `${d}.*`).join(' eller ')}`);
      return s;
    }
    case 'regex': {
      if (typeof v !== 'string') fail(path, 'skal være et mønster (tekst)');
      const s = v.trim();
      if (s.length > spec.max) fail(path, `højst ${spec.max} tegn`);
      try { new RegExp(s.replace('{slug}', 'x')); } catch { fail(path, 'er ikke et gyldigt mønster (regulært udtryk)'); }
      return s;
    }
    case 'url': {
      if (typeof v !== 'string') fail(path, 'skal være en adresse (tekst)');
      const s = v.trim();
      if (!s) { if (spec.empty === false) fail(path, 'mangler en adresse'); return ''; }
      if (s.length > 500) fail(path, 'adressen er for lang');
      let u = null; try { u = new URL(s); } catch { /* below */ }
      if (!u || !['http:', 'https:'].includes(u.protocol) || u.username || u.password) fail(path, 'skal være en adresse, der begynder med http:// eller https://');
      return s;
    }
    case 'host': {
      if (typeof v !== 'string') fail(path, 'skal være et værtsnavn (tekst)');
      const s = v.trim().toLowerCase();
      if (!s && spec.empty) return '';
      if (s.length > 253 || !/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) fail(path, `"${s.slice(0, 60)}" er ikke et værtsnavn (fx kontrolrum.example.com)`);
      return s;
    }
    case 'int': case 'num': {
      if (typeof v !== 'number' || !Number.isFinite(v)) fail(path, 'skal være et tal');
      if (spec.t === 'int' && !Number.isInteger(v)) fail(path, 'skal være et helt tal');
      if (v < spec.min || v > spec.max) fail(path, `skal være mellem ${spec.min} og ${spec.max}`);
      return v;
    }
    case 'bool': if (typeof v !== 'boolean') fail(path, 'skal være true eller false'); return v;
    case 'time': if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.trim())) fail(path, 'skal være et klokkeslæt (tt:mm)'); return v.trim();
    case 'enum': if (!spec.of.includes(v)) fail(path, `skal være en af: ${spec.of.join(', ')}`); return v;
    case 'slug': if (spec.empty && v === '') return '';
      if (typeof v !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,59}$/i.test(v.trim())) fail(path, 'kun bogstaver, tal, - og _ (uden mellemrum)'); return v.trim();
    case 'color': if (typeof v !== 'string' || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim())) fail(path, 'skal være en farve som #3987e5'); return v.trim();
    case 'list': {
      if (!Array.isArray(v)) fail(path, 'skal være en liste');
      if (v.length > spec.max) fail(path, `højst ${spec.max} i listen`);
      if (v.length < spec.min) fail(path, `mindst ${spec.min} i listen`);
      return v.map((x, i) => check(spec.of, x, `${path}[${i + 1}]`, depth + 1, curItem(cur, x, i)));
    }
    case 'map': {
      if (!plain(v)) fail(path, 'skal være et objekt');
      const ks = Object.keys(v);
      if (ks.length > spec.max) fail(path, `højst ${spec.max} nøgler`);
      const out = {};
      for (const k of ks) {
        if (BAD_KEYS.has(k)) fail(path, `ugyldig nøgle "${k}"`);
        out[check(spec.key, k, `${path} (nøglen "${k.slice(0, 60)}")`)] = check(spec.of, v[k], `${path}.${k}`, depth + 1, plain(cur) ? cur[k] : undefined);
      }
      return out;
    }
    case 'obj': {
      if (!plain(v)) fail(path, 'skal være et objekt');
      const out = {};
      for (const [k, x] of Object.entries(v)) {
        if (x !== undefined && !BAD_KEYS.has(k) && !Object.hasOwn(spec.keys, k) && keptAsIs(cur, k, x)) { out[k] = structuredClone(x); continue; }
        if (BAD_KEYS.has(k) || !Object.hasOwn(spec.keys, k)) fail(path, `ukendt felt "${String(k).slice(0, 60)}"`);
        if (x === undefined) continue;
        out[k] = check(spec.keys[k], x, `${path}.${k}`, depth + 1, plain(cur) ? cur[k] : undefined);
      }
      for (const k of spec.required) if (out[k] === undefined || out[k] === '') fail(`${path}.${k}`, 'mangler');
      return out;
    }
    case 'json': {
      walkJson(v, path, 0);
      if (JSON.stringify(v).length > spec.maxBytes) fail(path, `er for stor (højst ${Math.round(spec.maxBytes / 1000)} kB)`);
      return structuredClone(v);
    }
    default: throw new Error(`ukendt felttype ${spec.t}`);
  }
}
// free JSON (heat.usage, heat.vent, priceCard.config): an object of plain values, not too deep, no odd keys
function walkJson(v, path, depth) {
  if (depth === 0 && !plain(v)) fail(path, 'skal være et objekt');
  if (depth > 6) fail(path, 'er for dybt indlejret');
  if (v === null || typeof v === 'boolean') return;
  if (typeof v === 'number') { if (!Number.isFinite(v)) fail(path, 'skal være et tal'); return; }
  if (typeof v === 'string') { if (v.length > 1000) fail(path, 'teksten er for lang'); return; }
  if (Array.isArray(v)) { if (v.length > 200) fail(path, 'listen er for lang'); v.forEach((x, i) => walkJson(x, `${path}[${i + 1}]`, depth + 1)); return; }
  if (!plain(v)) fail(path, 'har en ugyldig værdi');
  for (const [k, x] of Object.entries(v)) {
    if (BAD_KEYS.has(k) || k.length > 80) fail(path, `ugyldig nøgle "${k.slice(0, 60)}"`);
    walkJson(x, `${path}.${k}`, depth + 1);
  }
}

// merge a checked object into what is saved; null = back to the default (or away)
function mergeObj(spec, cur, input, def, path) {
  if (!plain(input)) fail(path, 'skal være et objekt');
  const out = plain(cur) ? { ...cur } : {};
  for (const [k, x] of Object.entries(input)) {
    if (x !== undefined && !BAD_KEYS.has(k) && !Object.hasOwn(spec.keys, k) && keptAsIs(cur, k, x)) continue; // unchanged, kept
    if (BAD_KEYS.has(k) || !Object.hasOwn(spec.keys, k)) fail(path, `ukendt felt "${String(k).slice(0, 60)}"`);
    if (x === undefined) continue;
    const sub = spec.keys[k]; const d = plain(def) ? def[k] : undefined;
    if (x === null) { if (d === undefined) delete out[k]; else out[k] = structuredClone(d); continue; }
    out[k] = sub.t === 'obj' ? mergeObj(sub, out[k], x, d, `${path}.${k}`) : check(sub, x, `${path}.${k}`, 1, out[k]);
  }
  return out;
}

/**
 * The body of PUT /api/settings -> { key: new value } for the keys in SCHEMA (the route keys are left to the route).
 * `current` = the settings now, `defaults` = DEFAULT_SETTINGS. Throws a SettingsError (400) with a Danish message.
 */
export function settingsPatch(body, current, defaults) {
  if (!plain(body)) throw new SettingsError('Indstillingerne skal sendes som et objekt');
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    if (ROUTE_KEYS.includes(k) || RETIRED.includes(k) || v === undefined) continue;
    if (BAD_KEYS.has(k) || !Object.hasOwn(SCHEMA, k)) fail(k, 'ukendt indstilling – kan ikke ændres herfra');
    const spec = SCHEMA[k];
    if (v === null) { out[k] = defaults[k] === undefined ? undefined : structuredClone(defaults[k]); continue; }
    out[k] = spec.t === 'obj' ? mergeObj(spec, current[k], v, defaults[k], k) : check(spec, v, k, 0, current[k]);
  }
  return out;
}
/** Checks a whole value the way a PUT would (the tests run every default through it). */
export const checkValue = (key, value) => check(SCHEMA[key], value, key);
