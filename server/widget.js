// The iOS app's widgets (docs/widget-api.md): device keys ("Indstillinger → Enheder"), their scopes and action allow-list,
// the per-key rate limits and the rules for sensitive actions. Pure logic and persistence; the routes and the Home Assistant
// side live in server/index.js. A key is stored only as its SHA-256 (devices.json, chmod 600) and shown once.
// Program keys ("Indstillinger → Adgang for programmer", docs/widget-api.md) live in the same list with kind "program": no QR
// pairing, a name, one of three levels (read / control / admin), "only from the home network" and an expiry. They use the
// same /api/widget/* endpoints, rate limits and owner ceiling as a device key; only the prefix (kr_) is new.
import crypto from 'node:crypto';
import * as store from './store.js';

export const TOKEN_PREFIX = 'kr_dev_';
export const KEY_PREFIX = 'kr_';
// kr_dev_ (devices, unchanged) or kr_ (program keys), each with 32 random bytes as base64url.
const TOKEN_RE = /^kr_(dev_)?[A-Za-z0-9_-]{43}$/;
// A program key's level → the scopes it gets. Sensitive ops (unlock, open a gate) are never allowed with a program key:
// they need a person (two taps and Face ID in the app).
export const LEVELS = { read: ['read', 'status'], control: ['read', 'status', 'actions'], admin: ['read', 'status', 'cameras', 'actions'] };
export const EXPIRY_DAYS = [0, 30, 90, 365];
export const UNUSED_DAYS = 90;
const DAY = 86_400_000;
const REJECT_CODES = new Set(['unauthorized', 'revoked', 'expired', 'outside_key', 'scope']);
// status = only the services' state (the desktop app's tray icon): GET /api/widget/tray and nothing else.
export const SCOPES = ['read', 'status', 'cameras', 'actions'];
// What each kind of control can do, and the ops that are sensitive (never from outside, two steps + Face ID).
export const KIND_OPS = {
  lock: ['lock', 'unlock'], light: ['toggle', 'on', 'off'], cover: ['open', 'close', 'stop'], scene: ['activate'],
  script: ['run'], vent: ['cycle', 'set'], alloff: ['run'],
};
export const VIRTUAL = { vent: 'vent', lights_off: 'alloff' };
export const ACTION_LIMIT = 10; // per key per minute
export const READ_LIMIT = 60;
export const AUTH_MAX_AGE = 120_000; // "authAt" (Face ID) at most this old
const NONCE_TTL = 10 * 60_000;

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export class WidgetError extends Error {
  constructor(status, code, message, extra = {}) { super(message); this.status = status; this.code = code; this.extra = extra; }
}

export function kindOf(id) {
  if (VIRTUAL[id]) return VIRTUAL[id];
  const d = String(id).split('.')[0];
  return KIND_OPS[d] && d !== 'vent' && d !== 'alloff' ? d : null;
}
// Sensitive ops of a control: unlocking always; opening a cover that is a garage door, gate or door.
export function sensitiveOps(kind, dc) {
  if (kind === 'lock') return ['unlock'];
  if (kind === 'cover' && (!dc || /^(garage|gate|door)$/.test(dc))) return ['open'];
  return [];
}

// "lock.hoveddor:unlock" → ['lock.hoveddor', 'unlock'] (the id may not contain ':').
export function splitAction(a) {
  const s = String(a || ''); const i = s.lastIndexOf(':');
  return i > 0 ? [s.slice(0, i), s.slice(i + 1)] : [s, ''];
}

// The widget's requested width → one of a few sizes, so the 60 s still cache is shared between widgets.
export const WIDTHS = [240, 360, 480, 640, 800, 1024, 1280];
export function bucketWidth(w) {
  const n = Number(w);
  if (!Number.isFinite(n) || n <= 0) return 640;
  return WIDTHS.find((x) => x >= n) || WIDTHS[WIDTHS.length - 1];
}

// The machine's name as the desktop app sends it: letters, digits and a few signs, at most 40 characters.
export const cleanMachine = (m) => String(m ?? '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40);

export function pairUrl({ name, token, home = '', out = '' }) {
  const q = new URLSearchParams({ v: '1', n: name, t: token, home: home || '', out: out || '' });
  return `kontrolrum://pair?${q.toString().replace(/\+/g, '%20')}`;
}

// Sliding window: at most `limit` hits per `windowMs` per key.
export class RateLimit {
  constructor(limit, windowMs = 60_000, now = Date.now) { this.limit = limit; this.windowMs = windowMs; this.now = now; this.hits = new Map(); }
  hit(key) {
    const t = this.now();
    const list = (this.hits.get(key) || []).filter((x) => t - x < this.windowMs);
    if (list.length >= this.limit) { this.hits.set(key, list); return { ok: false, retryAfter: Math.max(1, Math.ceil((list[0] + this.windowMs - t) / 1000)) }; }
    list.push(t); this.hits.set(key, list);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.length || t - v[v.length - 1] > this.windowMs) this.hits.delete(k);
    return { ok: true };
  }
}

// Scopes, cameras and actions from the "Tilføj enhed" form, checked against what exists (catalog: the cameras' ids and
// every control with its ops). Unknown entries are refused rather than dropped, so the owner sees what went wrong.
export function cleanGrant(input, { cameraIds = [], controls = [] } = {}) {
  const scopes = [...new Set((Array.isArray(input.scopes) ? input.scopes : []).map(String))];
  if (!scopes.length) throw new Error('Vælg mindst ét omfang');
  for (const s of scopes) if (!SCOPES.includes(s)) throw new Error(`Ukendt omfang: ${s}`);
  const cams = scopes.includes('cameras') ? [...new Set((Array.isArray(input.cameras) ? input.cameras : []).map(String))] : [];
  for (const c of cams) if (!cameraIds.includes(c)) throw new Error(`Ukendt kamera: ${c}`);
  if (scopes.includes('cameras') && !cams.length) throw new Error('Vælg mindst ét kamera');
  const acts = scopes.includes('actions') ? [...new Set((Array.isArray(input.actions) ? input.actions : []).map(String))] : [];
  for (const a of acts) {
    const [id, op] = splitAction(a);
    const c = controls.find((x) => x.id === id);
    if (!c) throw new Error(`Ukendt styring: ${id}`);
    if (!c.ops.includes(op)) throw new Error(`${c.name} kan ikke: ${op}`);
  }
  if (scopes.includes('actions') && !acts.length) throw new Error('Vælg mindst én handling');
  return { scopes, cameras: cams, actions: acts.sort() };
}

// The ops a key may use on one control (its allow-list entries for that id). A program key with actions may use every
// op of the control except the sensitive ones (control = the catalog entry; without it, nothing).
export function allowedOps(dev, id, control = null) {
  if (!dev.scopes.includes('actions')) return [];
  if (dev.kind === 'program') return control && control.id === id ? control.ops.filter((o) => !(control.sensitive || []).includes(o)) : [];
  return dev.actions.map(splitAction).filter(([x]) => x === id).map(([, op]) => op);
}
// The cameras a key may see: a device's chosen ones; an admin program key every camera there is (allIds).
export const allowedCameras = (dev, allIds = []) => (!dev.scopes.includes('cameras') ? [] : dev.kind === 'program' ? allIds : dev.cameras || []);

// Every check on POST /api/widget/action before anything is switched. control = the live catalog entry (or null).
// Throws a WidgetError; returns { op, value, sensitive } when the action may run.
export function checkAction(dev, body, { control, outside, mayControl, now = Date.now() }) {
  if (!dev.scopes.includes('actions')) throw new WidgetError(403, 'scope', `${dev.kind === 'program' ? 'Nøglen' : 'Enheden'} må ikke styre noget`);
  const id = String(body.entity ?? body.control ?? '');
  const op = String(body.action ?? body.op ?? '');
  if (!id || !op) throw new WidgetError(400, 'bad_request', 'Angiv entity og action');
  if (dev.kind === 'program' && (control?.sensitive || []).includes(op)) throw new WidgetError(403, 'sensitive', 'Lås op og åbn port kan ikke styres med en API-nøgle', { sensitive: true });
  if (!allowedOps(dev, id, control).includes(op)) throw new WidgetError(403, 'not_allowed', 'Den handling er ikke tilladt for enheden');
  if (!control || !control.ops.includes(op)) throw new WidgetError(403, 'not_allowed', 'Den styring findes ikke længere');
  if (!mayControl) throw new WidgetError(403, 'not_allowed', 'Ejeren må ikke styre ting');
  const sensitive = (control.sensitive || []).includes(op);
  if (sensitive) {
    if (outside) throw new WidgetError(403, 'outside', 'At låse op og åbne porte er slået fra udefra', { sensitive: true });
    if (body.confirmed !== true) throw new WidgetError(403, 'confirm_required', 'Bekræft handlingen (tryk igen)', { sensitive: true });
    const at = Number(body.authAt);
    if (body.auth !== 'faceid' || !Number.isFinite(at) || now - at > AUTH_MAX_AGE || at - now > 30_000) {
      throw new WidgetError(403, 'auth_required', 'Kræver Face ID lige før', { sensitive: true });
    }
  }
  let value;
  if (control.kind === 'vent' && op === 'set') {
    value = String(body.value ?? '');
    if (!(control.values || []).includes(value)) throw new WidgetError(400, 'bad_request', 'Ukendt ventilationstilstand');
  }
  return { id, op, value, sensitive };
}

// The device list (devices.json). Revoked devices stay in the list (for the audit trail) but never authenticate.
export class Devices {
  constructor({ file = 'devices.json', rejectFile = 'api-rejected.json', now = Date.now } = {}) {
    this.file = file; this.rejectFile = rejectFile; this.now = now;
    this.list = store.load(file, []);
    this.lastRejected = store.load(rejectFile, null);
    this.rejectDirty = false;
    this.byHash = new Map(this.list.map((d) => [d.hash, d]));
    this.nonces = new Map();
    this.dirtyAt = 0;
    this.timer = setInterval(() => this.flush(), 60_000); this.timer.unref?.();
  }
  save() { store.save(this.file, this.list, 0o600); this.dirtyAt = 0; }
  flush() {
    if (this.dirtyAt) this.save();
    if (this.rejectDirty) { store.save(this.rejectFile, this.lastRejected, 0o600); this.rejectDirty = false; }
  }

  create({ name, userId, scopes, cameras, actions, createdBy, desktop }) {
    const n = String(name || '').trim().slice(0, 60);
    if (!n) throw new Error('Giv enheden et navn');
    if (!userId) throw new Error('Vælg en ejer');
    const token = TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url');
    const d = {
      id: `d_${crypto.randomBytes(6).toString('hex')}`, name: n, userId, scopes, cameras, actions, hash: sha(token), hint: token.slice(-4),
      created: this.now(), createdBy: createdBy || null, lastUsed: null, lastIp: null, lastOutside: null, uses: 0, revoked: null,
      ...(desktop ? { desktop } : {}),
    };
    this.list.push(d); this.byHash.set(d.hash, d); this.save();
    return { device: d, token };
  }
  // A program key (Adgang for programmer): no QR, a level instead of a hand-picked grant, lanOnly and an expiry.
  createProgram({ name, userId, level, lanOnly = true, expiresDays = 0, createdBy }) {
    const n = String(name || '').trim().slice(0, 60);
    if (!n) throw new Error('Giv nøglen et navn');
    if (!userId) throw new Error('Vælg en ejer');
    if (!Object.hasOwn(LEVELS, level)) throw new Error('Vælg en rettighed');
    const days = Number(expiresDays || 0);
    if (!EXPIRY_DAYS.includes(days)) throw new Error('Ugyldig udløbstid');
    if (this.list.some((d) => d.kind === 'program' && !d.revoked && d.name.toLowerCase() === n.toLowerCase())) throw new Error(`Der findes allerede en nøgle med navnet "${n}"`);
    const token = KEY_PREFIX + crypto.randomBytes(32).toString('base64url');
    const t = this.now();
    const d = {
      id: `k_${crypto.randomBytes(6).toString('hex')}`, kind: 'program', name: n, userId, level, scopes: [...LEVELS[level]], cameras: [], actions: [],
      hash: sha(token), hint: token.slice(-4), lanOnly: lanOnly !== false, expires: days ? t + days * DAY : null,
      created: t, createdBy: createdBy || null, lastUsed: null, lastIp: null, lastOutside: null, uses: 0, revoked: null,
    };
    this.list.push(d); this.byHash.set(d.hash, d); this.save();
    return { device: d, token };
  }
  programs() { return this.list.filter((d) => d.kind === 'program' && !d.revoked); }
  get(id) { return this.list.find((d) => d.id === id) || null; }
  ofUser(userId) { return this.list.filter((d) => d.userId === userId && d.kind !== 'program'); }
  active() { return this.list.filter((d) => !d.revoked); }

  // The device for a Bearer header, or { error } (401 unauthorized / revoked).
  verify(header) {
    const m = /^Bearer\s+(\S+)\s*$/i.exec(String(header || ''));
    if (!m || !TOKEN_RE.test(m[1])) return { error: 'unauthorized' };
    const d = this.byHash.get(sha(m[1]));
    if (!d) return { error: 'unauthorized' };
    if (d.revoked) return { error: 'revoked', device: d };
    if (d.expires && this.now() >= d.expires) return { error: 'expired', device: d };
    return { device: d };
  }
  // "Sidst afvist" under the list: when, from where, why and – for a known key – its name. Never the key or a part of it.
  reject({ ip, code, device }) {
    if (!REJECT_CODES.has(code)) return;
    this.lastRejected = { at: this.now(), ip: ip || null, code, name: device?.name || null, id: device?.id || null };
    this.rejectDirty = true;
  }
  // Not used (or, never used, made) for UNUSED_DAYS days: marked in the list so old keys can be cleaned up.
  unused(d) { return this.now() - (d.lastUsed || d.created || 0) > UNUSED_DAYS * DAY; }
  touch(d, { ip, outside, ua }) {
    d.lastUsed = this.now(); d.lastIp = ip || null; d.lastOutside = !!outside; d.uses = (d.uses || 0) + 1;
    if (ua) d.lastUa = String(ua).slice(0, 120);
    if (!this.dirtyAt) this.dirtyAt = this.now();
  }
  revoke(id, by) {
    const d = this.get(id);
    if (!d) throw new Error('Ukendt enhed');
    if (!d.revoked) { d.revoked = this.now(); d.revokedBy = by || null; this.save(); }
    return d;
  }
  // Revoke every key of a deleted user.
  revokeUser(userId, by) { for (const d of this.list) if (d.userId === userId && !d.revoked) { d.revoked = this.now(); d.revokedBy = by || null; } this.save(); }

  // The desktop app's key for its tray icon: one per user and machine, read-only (scope status), made by the logged-in page.
  // A key revoked under Enheder stays revoked: the app gets a new one only when its user asks for it (enable).
  desktopState(userId, machine) {
    const d = this.list.filter((x) => x.userId === userId && x.desktop === machine).at(-1);
    return { device: d && !d.revoked ? d.id : null, revoked: !!d?.revoked };
  }
  createDesktop({ userId, machine, enable = false }) {
    const { revoked } = this.desktopState(userId, machine);
    if (revoked && !enable) throw new WidgetError(409, 'revoked', 'Appens adgang er tilbagekaldt under Enheder');
    for (const d of this.list.filter((x) => x.userId === userId && x.desktop === machine)) this.byHash.delete(d.hash);
    this.list = this.list.filter((x) => !(x.userId === userId && x.desktop === machine));
    return this.create({ name: `Kontrolrum-appen på ${machine}`, userId, scopes: ['status'], cameras: [], actions: [], createdBy: userId, desktop: machine });
  }

  // A nonce this device used for an action that ran, within 10 minutes → true (the retry is not run again). Only a
  // successful action is remembered (rememberNonce), so a retry after an error does run.
  seenNonce(d, nonce) {
    if (nonce == null || nonce === '') return false;
    const n = String(nonce);
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(n)) throw new WidgetError(400, 'bad_request', 'Ugyldig nonce');
    const t = this.now();
    for (const [k, at] of this.nonces) if (t - at > NONCE_TTL) this.nonces.delete(k);
    return this.nonces.has(`${d.id}|${n}`);
  }
  rememberNonce(d, nonce) { if (nonce != null && nonce !== '') this.nonces.set(`${d.id}|${String(nonce)}`, this.now()); }

  // What the settings page and the app's pairing may see (never the hash).
  static public(d, userName) {
    const { hash, ...rest } = d;
    return { ...rest, owner: userName ?? null };
  }
}
