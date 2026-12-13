// Auto-login reverse proxy: /open/<id>/... → the service URL, with HTTP Basic credentials added server-side.
// The password never reaches the browser. Absolute paths in HTML/CSS/JS and redirects are rewritten to the prefix.
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import net from 'node:net';
import zlib from 'node:zlib';
import { looksLoggedOut, freshCsrf, pastLoginPage } from './formlogin.js';
import { allowFraming } from './embed.js';
import { relayFirstFrame } from './ha-sso.js';
import { novncRoute, rewriteVncPage } from './novnc.js';

const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host', 'accept-encoding', 'authorization']);
const DROP_RES = new Set(['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'keep-alive', 'strict-transport-security', 'content-security-policy', 'content-security-policy-report-only', 'www-authenticate']);
const TEXT = /^(text\/html|text\/css|application\/(x-)?javascript|text\/javascript|application\/json)/i;
// Static scripts and styles on an app's own port: the app's own gzip/brotli passes through untouched. Their content never
// names the app's LAN address, so there is nothing to rewrite, and buffering + rewriting them uncompressed cost a lot:
// Home Assistant's frontend is ~21 MB raw against ~8 MB compressed, and its card bundles arrived so late that the
// dashboard showed "Konfigurationsfejl" before they were defined (2026-12-03).
const ASSET = /\.(m?js|css)$/i;
const ENCODINGS = ['br', 'gzip', 'deflate'];
export function passEncoding(portMode, method, url, acceptEncoding) {
  if (!portMode || (method !== 'GET' && method !== 'HEAD') || !ASSET.test(String(url || '').split('?')[0])) return null;
  const want = String(acceptEncoding || '').toLowerCase().split(',').map((x) => x.split(';')[0].trim());
  const ok = ENCODINGS.filter((e) => want.includes(e));
  return ok.length ? ok.join(', ') : null;
}

// Some upstreams (e.g. Home Assistant's pre-compressed map tiles and tilejson) send Content-Encoding even when asked for identity.
function decodeBody(buf, enc) {
  if (!buf.length || !enc || enc === 'identity') return buf;
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buf);
    if (enc === 'deflate') return zlib.inflateSync(buf);
    if (enc === 'br') return zlib.brotliDecompressSync(buf);
  } catch { /* fall back to raw bytes */ }
  return buf;
}

// portMode: the app gets its own Kontrolrum port and keeps its real paths, so nothing but the origin is rewritten.
export function target(svc, portMode = false) {
  const u = new URL(svc.url);
  const basePath = portMode ? '/' : u.pathname.replace(/[^/]*$/, ''); // directory of the URL ("/rutorrent/" or "/")
  return { origin: u.origin, basePath, protocol: u.protocol, hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), host: u.host };
}

// Where the browser should be sent: the prefix plus whatever the URL had after its directory.
export function openPath(svc) {
  const u = new URL(svc.url);
  return `/open/${svc.id}/${u.pathname.slice(target(svc).basePath.length)}${u.search}`;
}

// raw: a stray absolute request (e.g. "/socket.io/...") caught by the fallback, sent to the upstream unchanged.
function upstreamPath(t, prefix, reqUrl, raw) {
  return raw ? reqUrl : t.basePath + reqUrl.slice(prefix.length);
}

// Kontrolrum's own cookies must never be forwarded to the upstream app.
function stripOwnCookies(v) {
  const out = String(v || '').split(/;\s*/).filter((c) => c && !/^(kr_session|kr_open|kr_app)=/.test(c)).join('; ');
  return out || null;
}

// The browser keeps one cookie jar per HOST, not per port: every app on its own Kontrolrum port (kontrolrum.local:84xx)
// shares it with Kontrolrum and with every other app. So an app's HttpOnly cookies (sessions – no script can read them,
// so the name is free to change) get its own prefix in the browser, "kr.<id>.<name>": app A never receives app B's
// session, two apps with a cookie called "session" or "TOKEN" no longer log each other out, and the proxy gives the app
// its own name back. Cookies a script may read keep their name (e.g. a CSRF token read by the app's JavaScript).
export const cookieNs = (svc) => `kr.${String(svc?.id || '').replace(/[^A-Za-z0-9_-]/g, '-')}.`;

// One Set-Cookie from the app → the browser: no Domain (the browser talks to Kontrolrum's host), the path under the
// prefix, Secure only when the browser came over https, SameSite=None → Lax over http (None without Secure is refused;
// the iframe is the same site as Kontrolrum, so Lax is sent), and the prefix above. A __Secure-/__Host- cookie is
// refused over http by name alone, so it is always prefixed there.
export function cookieToBrowser(c, { ns = '', secure = false, t = { basePath: '/' }, prefix = '/' } = {}) {
  let out = String(c).replace(/;\s*domain=[^;]*/gi, '')
    .replace(/;\s*path=([^;]*)/i, (m, p) => `; Path=${p.startsWith(t.basePath) ? prefix + p.slice(t.basePath.length) : prefix}`);
  if (!secure) {
    out = out.replace(/;\s*secure(?=\s*(;|$))/gi, '');
    out = out.replace(/;\s*samesite=\s*none(?=\s*(;|$))/gi, '; SameSite=Lax');
  }
  const eq = out.indexOf('=');
  const name = eq > 0 ? out.slice(0, eq).trim() : '';
  if (ns && name && (/;\s*httponly(\s*;|\s*$)/i.test(out) || (!secure && /^__(secure|host)-/i.test(name)))) out = ns + out.trimStart();
  return out;
}

// Browser cookies → the app: Kontrolrum's own never; another app's prefixed ones never; this app's prefixed ones under
// their real name (they win over an old unprefixed copy); held: names never taken from the browser (the server keeps
// that session itself, e.g. the owner's own direct login). Then the server-held session, which wins on name clashes.
function mergeCookies(browser, session = [], held = null, ns = '') {
  const plain = new Map();
  const mine = new Map();
  for (const c of (stripOwnCookies(browser) || '').split(/;\s*/).filter(Boolean)) {
    const name = c.split('=')[0];
    if (name.startsWith('kr.')) {
      if (ns && name.startsWith(ns) && name.length > ns.length) mine.set(name.slice(ns.length), c.slice(ns.length));
      continue;
    }
    plain.set(name, c);
  }
  const map = new Map([...plain, ...mine]);
  for (const n of held || []) map.delete(n);
  for (const c of session) map.set(c.split('=')[0], c);
  return [...map.values()].join('; ') || null;
}

// Did the browser come over https (the tunnel's cloudflared, or Kontrolrum's own TLS port)? Only decides whether
// cookies keep their Secure flag – a client that lies only spoils its own cookies.
const secureFront = (req) => !!req.socket?.encrypted || /^https$/i.test(String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim())
  || /"scheme"\s*:\s*"https"/.test(String(req.headers['cf-visitor'] || ''));

// A request with a body is replayed after a new login only when the app said 401 (it did nothing) – never after a redirect
// (a "Log ud" form also ends on the login page), never the app's own login form, and only small bodies (kept in memory).
const REPLAY_MAX = 1024 * 1024;
const LOGIN_PATH = /\/(login|signin|logout|auth\/(local|login|signin|logout|2fa|kontrolrum))(\/|\?|$)/i;

// The browser says which page sent this: the app's own page on this very address?
function fromOwnPage(req) {
  try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
}

function basic(creds) {
  return 'Basic ' + Buffer.from(`${creds.loginUser}:${creds.loginPass}`).toString('base64');
}

// Apps that build their own addresses from X-Forwarded-Prefix (a <base href> and only relative URLs – FleetDeck): under
// /open/<id>/ they are told the prefix, and their pages and redirects pass as they are (rewriting them too = the prefix twice).
const PREFIX_AWARE = new Set(['fleetdeck', 'winstyring']); // winstyring = FleetDeck's old name
export const prefixAware = (svc) => PREFIX_AWARE.has(svc.adapter) || PREFIX_AWARE.has(svc.loginType);
const hasPrefix = (prefix) => !!prefix && prefix !== '/';

function rewriteLocation(loc, t, prefix) {
  try {
    const u = new URL(loc, `${t.origin}${t.basePath}`);
    if (u.origin !== t.origin) return loc;
    if (!u.pathname.startsWith(t.basePath)) return loc;
    return prefix + u.pathname.slice(t.basePath.length) + u.search + u.hash;
  } catch { return loc; }
}

function rewriteBody(text, type, t, prefix) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let out = text.split(`${t.origin}${t.basePath}`).join(prefix);
  out = out.split(`//${t.host}${t.basePath}`).join(prefix);
  if (t.basePath !== '/') {
    // Quoted or url(...) paths that start with the app's own directory.
    out = out.replace(new RegExp(`(["'(=]\\s*)${esc(t.basePath)}`, 'g'), `$1${prefix}`);
  } else if (/html|css/i.test(type)) {
    // App at the root: rewrite root-relative attributes and css urls, but not protocol-relative ones.
    out = out.replace(/((?:src|href|action|data-src|poster)\s*=\s*["'])\/(?!\/)/gi, `$1${prefix}`);
    out = out.replace(/(url\(\s*["']?)\/(?!\/)/gi, `$1${prefix}`);
  }
  return out;
}

// auth (optional): { type, getCookies(force, sentWith), keep?, held?, refused? } for apps with a login page; Basic auth otherwise.
// frame (optional, port mode, "embed" services only): the Kontrolrum origins that may show the app in an iframe.
// htmlHead (optional): a script placed first in the app's pages, which are then never cached (server/ha-sso.js).
export async function proxyHttp(req, res, svc, creds, prefix, raw = false, portMode = false, auth = null, frame = null, htmlHead = null) {
  // Kiosk Warden's remote control: noVNC on the kiosk's other port, reached through this one (server/novnc.js). It is framed by
  // the app's own page as well, and frame-ancestors is checked against every parent.
  const vnc = portMode && auth?.type === 'warden' ? novncRoute(svc, req.url) : null;
  if (vnc) { req.url = vnc.url; return proxyHttp(req, res, vnc.svc, null, '/', true, true, null, frame?.length ? ["'self'", ...frame] : frame); }
  const t = target(svc, portMode);
  const bodyless = req.method === 'GET' || req.method === 'HEAD';
  const ns = cookieNs(svc);
  const secure = secureFront(req);
  // A small body from an auto-login app's own scripts (JSON, a form) is kept, so it can be sent again after a new login.
  const len = Number(req.headers['content-length']);
  const body = auth && !bodyless && len >= 0 && len <= REPLAY_MAX ? await readBody(req) : null;
  let session = auth ? await auth.getCookies(false) : [];
  const past = auth && session.length && !auth.stuck?.() ? pastLoginPage(auth.type, req.method, upstreamPath(t, prefix, req.url, raw)) : null;
  if (past) { res.writeHead(302, { location: prefix + past.slice(1), 'cache-control': 'no-store' }); return res.end(); }
  // The Spamfilter's own strict CSP (incl. the sandbox on its mail preview) still fits on its own port: real paths, 'self' = this origin.
  const keepCsp = portMode && auth?.type === 'spamfilter';
  const aware = !portMode && !raw && hasPrefix(prefix) && prefixAware(svc);
  const passEnc = passEncoding(portMode, req.method, req.url, req.headers['accept-encoding']);

  const attempt = (canRetry) => {
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k) && !k.startsWith('x-forwarded') && k !== 'cf-connecting-ip') headers[k] = v;
    headers.host = t.host;
    const cookie = mergeCookies(headers.cookie, session, auth?.held?.(), ns);
    if (cookie) headers.cookie = cookie; else delete headers.cookie;
    // Basic login for nginx-style login boxes, but never replace an app's own Authorization header (e.g. MediaBrowser, Bearer).
    // No creds: an app on its own name without (or without the right to) auto-login – the browser's own header passes.
    if (!auth && creds && !(req.headers.authorization && !/^Basic /i.test(req.headers.authorization))) headers.authorization = basic(creds);
    else if (!auth && req.headers.authorization) headers.authorization = req.headers.authorization;
    headers['accept-encoding'] = passEnc || 'identity';
    if (aware) headers['x-forwarded-prefix'] = prefix.replace(/\/$/, '');
    if (headers.origin) headers.origin = t.origin;
    if (headers.referer) headers.referer = portMode ? headers.referer.replace(/^https?:\/\/[^/]+\//, `${t.origin}/`) : headers.referer.replace(/^https?:\/\/[^/]+\/open\/[^/]+\//, `${t.origin}${t.basePath}`);
    const lib = t.protocol === 'https:' ? https : http;
    const { path, body: payload } = freshCsrf(auth?.type, auth?.csrf?.(), fromOwnPage(req), headers, upstreamPath(t, prefix, req.url, raw), body);
    const sentWith = session;
    const up = lib.request({
      hostname: t.hostname, port: t.port, method: req.method, path, headers,
      rejectUnauthorized: false, servername: t.hostname,
    }, (ur) => {
      // Session expired: log in again and repeat the request once – a GET/HEAD always, a request with a kept body only
      // after a 401 (the app did nothing with it) and not the app's own login/logout.
      const out0 = auth && looksLoggedOut(auth.type, ur.statusCode, ur.headers.location, path);
      const replayable = bodyless || (body && ur.statusCode === 401 && !LOGIN_PATH.test(path.split('?')[0]));
      if (out0 && canRetry && replayable) {
        ur.resume();
        auth.getCookies(true, sentWith).then((c) => { session = c; attempt(false); });
        return;
      }
      // Logged out right after a new login: the app refuses this session here – no new login for a while (no storm).
      if (out0 && !canRetry) auth.refused?.(sentWith);
      // Still (or newly) logged out and no retry left: the browser is about to see the app's login page – say why in the log.
      if (out0) {
        console.log(`[login] ${svc.name}: ${req.method} ${path.split('?')[0]} → HTTP ${ur.statusCode}${ur.headers.location ? ` → ${String(ur.headers.location).split('?')[0]}` : ''} (${canRetry ? (replayable ? '' : 'med indhold – kan ikke gentages') : 'efter nyt login'})`);
      }
      // Apps that renew their session cookie on use: the server-held session follows along.
      if (auth?.keep && ur.headers['set-cookie']) auth.keep(sentWith, ur.headers['set-cookie']);
      const out = {};
      for (const [k, v] of Object.entries(ur.headers)) if (!DROP_RES.has(k) || (keepCsp && /^content-security-policy/.test(k))) out[k] = v;
      if (out.location && !(aware && String(out.location).startsWith(prefix.replace(/\/$/, '')))) out.location = rewriteLocation(out.location, t, prefix);
      // Shown inside Kontrolrum: X-Frame-Options goes, and frame-ancestors names exactly Kontrolrum's own origins.
      if (portMode && frame?.length) allowFraming(out, frame);
      // Kiosk Warden says no-referrer, which makes a browser send "Origin: null" with its forms: fromOwnPage needs the real one.
      if (auth?.type === 'warden' && out['referrer-policy']) out['referrer-policy'] = 'same-origin';
      // Server-held session cookies (and their deletion on "Log ud") never reach the browser.
      const held = auth?.held?.();
      if (held && out['set-cookie']) {
        out['set-cookie'] = [].concat(out['set-cookie']).filter((c) => !held.has(c.split('=')[0].trim()));
        if (!out['set-cookie'].length) delete out['set-cookie'];
      }
      if (out['set-cookie']) out['set-cookie'] = [].concat(out['set-cookie']).map((c) => cookieToBrowser(c, { ns, secure, t, prefix }));
      out['cache-control'] = out['cache-control'] || 'no-cache';
      const enc = String(ur.headers['content-encoding'] || '').trim().toLowerCase();
      if (passEnc) out.vary = [...new Set(String(out.vary || '').split(',').map((v) => v.trim()).filter(Boolean).concat('Accept-Encoding'))].join(', ');
      if (passEnc && enc && enc !== 'identity') {
        out['content-encoding'] = ur.headers['content-encoding'];
        if (ur.headers['content-length']) out['content-length'] = ur.headers['content-length'];
        res.writeHead(ur.statusCode, out);
        ur.pipe(res);
        return;
      }
      const type = ur.headers['content-type'] || '';
      // Remember which service this tab is using, so stray absolute requests (websockets, XHR) can follow it.
      if (/text\/html/i.test(type) && !raw && !portMode) out['set-cookie'] = [...[].concat(out['set-cookie'] || []), `kr_open=${svc.id}; Path=/; SameSite=Lax`];
      if (TEXT.test(type) && req.method !== 'HEAD') {
        const chunks = [];
        ur.on('data', (c) => chunks.push(c));
        ur.on('end', () => {
          let text = decodeBody(Buffer.concat(chunks), enc).toString('utf8');
          if (portMode && auth?.type === 'warden' && /text\/html/i.test(type)) text = rewriteVncPage(text, svc);
          let page = aware ? text : rewriteBody(text, type, t, prefix);
          if (htmlHead && /text\/html/i.test(type)) { page = page.replace(/<head[^>]*>/i, (m) => m + htmlHead); out['cache-control'] = 'no-store'; delete out.etag; delete out['last-modified']; }
          const body = Buffer.from(page, 'utf8');
          out['content-length'] = body.length;
          res.writeHead(ur.statusCode, out);
          res.end(body);
        });
        ur.on('error', () => res.destroy());
      } else {
        if (enc && enc !== 'identity') out['content-encoding'] = ur.headers['content-encoding'];
        if (ur.headers['content-length']) out['content-length'] = ur.headers['content-length'];
        res.writeHead(ur.statusCode, out);
        ur.pipe(res);
      }
    });
    up.setTimeout(60_000, () => up.destroy(new Error('Timeout')));
    up.on('error', (e) => {
      if (!res.headersSent) { res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }); res.end(`Kontrolrum kunne ikke nå tjenesten: ${e.message}`); }
      else res.destroy();
    });
    if (bodyless) up.end(); else if (payload) up.end(payload); else req.pipe(up);
  };
  attempt(true);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => resolve(Buffer.concat(chunks)));
  });
}

// WebSocket upgrade passthrough (VNC/browser-in-browser apps, socket.io).
// authToken (optional): swapped into the browser's first message (server/ha-sso.js); that message must then arrive uncompressed.
export async function proxyUpgrade(req, socket, head, svc, creds, prefix, raw = false, portMode = false, auth = null, authToken = null) {
  const vnc = portMode && auth?.type === 'warden' ? novncRoute(svc, req.url) : null;
  if (vnc) { req.url = vnc.url; return proxyUpgrade(req, socket, head, vnc.svc, null, '/', true, true, null); }
  const t = target(svc, portMode);
  const session = auth ? await auth.getCookies(false) : [];
  const connect = t.protocol === 'https:'
    ? (cb) => tls.connect({ host: t.hostname, port: t.port, servername: t.hostname, rejectUnauthorized: false }, cb)
    : (cb) => net.connect({ host: t.hostname, port: t.port }, cb);
  const up = connect(() => {
    const lines = [`${req.method} ${upstreamPath(t, prefix, req.url, raw)} HTTP/1.1`, `Host: ${t.host}`];
    if (!portMode && !raw && hasPrefix(prefix) && prefixAware(svc)) lines.push(`X-Forwarded-Prefix: ${prefix.replace(/\/$/, '')}`);
    if (!auth && creds) lines.push(`Authorization: ${basic(creds)}`);
    const cookie = mergeCookies(req.headers.cookie, session, auth?.held?.(), cookieNs(svc));
    if (cookie) lines.push(`cookie: ${cookie}`);
    for (const [k, v] of Object.entries(req.headers)) {
      if (['host', 'cf-connecting-ip', 'cookie'].includes(k) || (k === 'authorization' && (auth || creds)) || k.startsWith('x-forwarded') || (authToken && k === 'sec-websocket-extensions')) continue;
      const val = k === 'origin' ? t.origin : v;
      if (val == null) continue;
      for (const one of [].concat(val)) lines.push(`${k}: ${one}`);
    }
    up.write(lines.join('\r\n') + '\r\n\r\n');
    up.pipe(socket);
    if (authToken) return relayFirstFrame(socket, head, up, authToken);
    if (head?.length) up.write(head);
    socket.pipe(up);
  });
  const close = () => { up.destroy(); socket.destroy(); };
  up.on('error', close); socket.on('error', close); socket.once('close', () => up.destroy());
  up.setTimeout(0);
}
