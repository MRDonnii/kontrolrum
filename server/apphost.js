// Apps on their own name through the Cloudflare tunnel: kr-<id>.example.com. Only port 443 reaches Kontrolrum from the
// internet, so the auto-login ports (8480–8519) can't be used there. Instead every app gets its own host name, all
// pointing at Kontrolrum (one wildcard route *.example.com in the tunnel), and Kontrolrum proxies it with its real paths
// (port mode) and the stored login. Same site as kontrolrum.example.com, so the app can be shown in an iframe and its
// cookie is sent there too (Safari only blocks cross-site cookies).
//
// Login: Kontrolrum's own session cookie stays on kontrolrum.example.com. Opening an app goes through
// /api/open/<id> on Kontrolrum, which hands a one-time ticket (60 s) to kr-<id>.…/__kr/enter; that sets a cookie
// only for that one app name. The app cookie is tied to the Kontrolrum session, so "Log ud" there ends it as well.
import crypto from 'node:crypto';

export const APP_COOKIE = 'kr_app';
const TICKET_TTL = 60_000;

export const slug = (id) => String(id || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
export const appHostName = (id, domain, prefix = 'kr-') => `${prefix}${slug(id)}.${domain}`;

// The service id slug from a Host header like "kr-unraid.example.com", or null.
export function appSlugFromHost(hostHeader, domain, prefix = 'kr-') {
  const h = String(hostHeader || '').toLowerCase().replace(/:\d+$/, '');
  if (!domain || !h.endsWith(`.${domain}`)) return null;
  const sub = h.slice(0, -domain.length - 1);
  if (!sub.startsWith(prefix) || sub.includes('.')) return null;
  return sub.slice(prefix.length) || null;
}

// Only apps on the home network get a name (an internet address is opened directly).
export function isLanUrl(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (!/^https?:$/.test(u.protocol)) return false;
  const h = u.hostname.replace(/^\[|\]$/g, '');
  if (/^(10\.|192\.168\.|127\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/\.(home|local|lan)$/.test(h) || !h.includes('.')) return true;
  return /^(f[cd]|fe[89ab])/i.test(h) && h.includes(':');
}

// Only a path on the app itself may follow the ticket (no //other.host).
export const safeNext = (next) => (typeof next === 'string' && /^\/(?![/\\])/.test(next) ? next : '/');

export class AppHosts {
  constructor() { this.tickets = new Map(); this.sessions = new Map(); }

  ticket(sessionKey, svcId) {
    const now = Date.now();
    for (const [k, v] of this.tickets) if (v.exp < now) this.tickets.delete(k);
    const t = crypto.randomBytes(24).toString('base64url');
    this.tickets.set(t, { sessionKey, svcId, exp: now + TICKET_TTL });
    return t;
  }

  // Ticket -> a new app cookie value for that one service (null when wrong, used or too old).
  enter(ticket, svcId) {
    const v = this.tickets.get(String(ticket || ''));
    this.tickets.delete(String(ticket || ''));
    if (!v || v.exp < Date.now() || v.svcId !== svcId) return null;
    const sid = crypto.randomBytes(32).toString('base64url');
    this.sessions.set(sid, { sessionKey: v.sessionKey, svcId });
    return sid;
  }

  // The Kontrolrum session key behind an app cookie, if it belongs to this service.
  sessionKey(sid, svcId) {
    const s = this.sessions.get(String(sid || ''));
    return s && s.svcId === svcId ? s.sessionKey : null;
  }

  drop(sessionKey) { for (const [k, v] of this.sessions) if (v.sessionKey === sessionKey) this.sessions.delete(k); }
}
