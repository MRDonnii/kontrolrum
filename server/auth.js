// Users, passwords (scrypt) and sessions. Session tokens are stored hashed; the cookie holds the only copy.
import crypto from 'node:crypto';
import * as store from './store.js';

export const COOKIE = 'kr_session';
const REMEMBER_SEC = 400 * 86400; // browsers cap cookies at 400 days
const SHORT_SEC = 24 * 3600;

export const DEFAULT_RIGHTS = { control: false, autologin: false };
export const DEFAULT_PANELS = { server: false, home: true, energy: true, cameras: false };

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

function verifyPassword(pw, stored) {
  const [kind, s, k] = String(stored || '').split('$');
  if (kind !== 'scrypt') return false;
  const key = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64);
  const want = Buffer.from(k, 'hex');
  return want.length === key.length && crypto.timingSafeEqual(key, want);
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export class Auth {
  constructor() {
    this.users = store.load('users.json', []);
    this.sessions = store.load('sessions.json', {}); // sha(token) -> { userId, created, expires, lastSeen, remember, ua, ip }
    this.fails = new Map(); // ip -> { n, first, until }
    this.dirty = false;
    setInterval(() => this.flush(), 5 * 60_000);
  }

  saveUsers() { store.save('users.json', this.users, 0o600); }
  flush(force = false) {
    if (!this.dirty && !force) return;
    const now = Date.now();
    for (const [k, s] of Object.entries(this.sessions)) if (s.expires < now) delete this.sessions[k];
    store.save('sessions.json', this.sessions, 0o600);
    this.dirty = false;
  }

  setupRequired() { return this.users.length === 0; }
  byId(id) { return this.users.find((u) => u.id === id); }

  publicUser(u) {
    if (!u) return null;
    const { password, passkeys, ...rest } = u;
    return { ...rest, passkeys: (passkeys || []).length, lockMinutes: 0 } // Face ID lock is off (see FACE_ID_LOCK in index.js);
  }

  normalize(input, base = {}) {
    const u = { ...base };
    if (input.name !== undefined) u.name = String(input.name).trim();
    if (input.username !== undefined) u.username = String(input.username).trim().toLowerCase();
    if (input.role !== undefined) u.role = input.role === 'admin' ? 'admin' : 'user';
    if (input.groups !== undefined) u.groups = Array.isArray(input.groups) ? input.groups.map(String) : [];
    if (input.services !== undefined) u.services = Array.isArray(input.services) ? input.services.map(String) : [];
    if (input.panels !== undefined) u.panels = { ...DEFAULT_PANELS, ...(u.panels || {}), ...input.panels };
    if (input.rights !== undefined) u.rights = { ...DEFAULT_RIGHTS, ...(u.rights || {}), ...input.rights };
    if (input.favorites !== undefined) u.favorites = Array.isArray(input.favorites) ? [...new Set(input.favorites.map(String))].slice(0, 60) : [];
    u.favorites ||= [];
    // the person's own choices for how pages look (1.74.0: Styring's view A/B/C) – known keys only, never anything else
    if (input.prefs !== undefined) u.prefs = cleanPrefs({ ...(u.prefs || {}), ...(input.prefs && typeof input.prefs === 'object' ? input.prefs : {}) });
    // "family": a simple front page (calendar, weather, who's home, cameras, scenes, music) without the server parts.
    if (input.mode !== undefined) u.mode = input.mode === 'family' ? 'family' : 'full';
    u.mode ||= 'full';
    u.groups ||= []; u.services ||= []; u.panels ||= { ...DEFAULT_PANELS }; u.rights ||= { ...DEFAULT_RIGHTS }; u.role ||= 'user';
    if (!u.username || !/^[a-z0-9._-]{2,32}$/.test(u.username)) throw new Error('Brugernavn: 2–32 tegn, små bogstaver, tal, punktum, bindestreg');
    if (!u.name) u.name = u.username;
    if (this.users.some((x) => x.username === u.username && x.id !== u.id)) throw new Error('Brugernavnet findes allerede');
    if (input.password) {
      if (String(input.password).length < 6) throw new Error('Adgangskoden skal være mindst 6 tegn');
      u.password = hashPassword(String(input.password));
    }
    if (!u.password) throw new Error('Adgangskode mangler');
    return u;
  }

  createUser(input) {
    const u = this.normalize(input, { id: crypto.randomUUID(), created: Date.now() });
    this.users.push(u); this.saveUsers();
    return u;
  }

  updateUser(id, input) {
    const i = this.users.findIndex((u) => u.id === id);
    if (i < 0) throw new Error('Ukendt bruger');
    const next = this.normalize(input, this.users[i]);
    if (this.users[i].role === 'admin' && next.role !== 'admin' && this.users.filter((u) => u.role === 'admin').length === 1) {
      throw new Error('Der skal være mindst én administrator');
    }
    this.users[i] = next; this.saveUsers();
    return next;
  }

  deleteUser(id) {
    const u = this.byId(id);
    if (!u) throw new Error('Ukendt bruger');
    if (u.role === 'admin' && this.users.filter((x) => x.role === 'admin').length === 1) throw new Error('Der skal være mindst én administrator');
    this.users = this.users.filter((x) => x.id !== id); this.saveUsers();
    this.logoutAll(id);
  }

  // Returns { cookie, user } or throws. Rate-limited per IP.
  login(username, password, remember, meta) {
    const f = this.fails.get(meta.ip);
    if (f && f.until > Date.now()) throw new Error(`For mange forsøg – prøv igen om ${Math.ceil((f.until - Date.now()) / 60000)} min`);
    const u = this.users.find((x) => x.username === String(username || '').trim().toLowerCase());
    if (!u || !verifyPassword(String(password || ''), u.password)) {
      const recent = f && f.first > Date.now() - 15 * 60_000;
      const n = (recent ? f.n : 0) + 1;
      this.fails.set(meta.ip, { n, first: recent ? f.first : Date.now(), until: n >= 5 ? Date.now() + 15 * 60_000 : 0 });
      throw new Error('Forkert brugernavn eller adgangskode');
    }
    this.fails.delete(meta.ip);
    return { cookie: this.startSession(u, remember, meta), user: u };
  }

  startSession(u, remember, meta) {
    const token = crypto.randomBytes(32).toString('base64url');
    const ttl = remember ? REMEMBER_SEC : SHORT_SEC;
    this.sessions[sha(token)] = { userId: u.id, created: Date.now(), activeAt: Date.now(), expires: Date.now() + ttl * 1000, lastSeen: Date.now(), remember: !!remember, ua: String(meta.ua || '').slice(0, 160), ip: meta.ip };
    this.flush(true);
    return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax${remember ? `; Max-Age=${ttl}` : ''}`;
  }

  sessionFromReq(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    const s = token ? this.sessions[sha(token)] : null;
    return s && s.expires >= Date.now() ? s : null;
  }

  // Face ID lock: unlocking with the password instead (same lockout after wrong tries as the login).
  checkPassword(u, password, ip) {
    const f = this.fails.get(ip);
    if (f && f.until > Date.now()) throw new Error(`For mange forsøg – prøv igen om ${Math.ceil((f.until - Date.now()) / 60000)} min`);
    if (!verifyPassword(String(password || ''), u.password)) {
      const recent = f && f.first > Date.now() - 15 * 60_000;
      const n = (recent ? f.n : 0) + 1;
      this.fails.set(ip, { n, first: recent ? f.first : Date.now(), until: n >= 5 ? Date.now() + 15 * 60_000 : 0 });
      throw new Error('Forkert adgangskode');
    }
    this.fails.delete(ip);
  }

  // The stored key of this request's session (the app names in server/apphost.js are tied to it).
  sessionKeyFromReq(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    return token && this.sessions[sha(token)] ? sha(token) : null;
  }
  userFromSessionKey(key) {
    const s = key ? this.sessions[key] : null;
    return s && s.expires >= Date.now() ? this.byId(s.userId) : null;
  }

  userFromReq(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (!token) return null;
    const s = this.sessions[sha(token)];
    if (!s || s.expires < Date.now()) return null;
    const u = this.byId(s.userId);
    if (!u) return null;
    if (Date.now() - s.lastSeen > 60_000) {
      s.lastSeen = Date.now();
      // Remembered devices slide forward, so a device in daily use never gets logged out.
      if (s.remember) s.expires = Date.now() + REMEMBER_SEC * 1000;
      this.dirty = true;
    }
    return u;
  }

  logout(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) { delete this.sessions[sha(token)]; this.flush(true); }
    return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  }

  logoutAll(userId) {
    for (const [k, s] of Object.entries(this.sessions)) if (s.userId === userId) delete this.sessions[k];
    this.flush(true);
  }

  sessionsOf(userId) {
    return Object.values(this.sessions).filter((s) => s.userId === userId && s.expires > Date.now())
      .map((s) => ({ created: s.created, lastSeen: s.lastSeen, remember: s.remember, ua: s.ua, ip: s.ip }))
      .sort((a, b) => b.lastSeen - a.lastSeen);
  }

  changePassword(u, current, next) {
    if (!verifyPassword(String(current || ''), u.password)) throw new Error('Den nuværende adgangskode er forkert');
    this.updateUser(u.id, { password: next });
  }
}

// Visibility: admins see all; users see whole groups they have, plus single services picked for them.
export function canSee(user, svc) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return user.groups.includes('*') || user.groups.includes(svc.group) || user.services.includes(svc.id);
}

export const isAdmin = (u) => u?.role === 'admin';

// Per-person view choices: key -> allowed values. Unknown keys and values are dropped.
const PREFS = { styringView: ['A', 'B', 'C'] };
export function cleanPrefs(p) {
  const out = {};
  for (const [k, ok] of Object.entries(PREFS)) if (ok.includes(p?.[k])) out[k] = p[k];
  return out;
}
