// A tiny stand-in for the owner's Spamfilter (Flask) for tests and local screenshots – never the real one.
// Imitates what the auto-login proxy and the adapter depend on: GET /login with a session-bound CSRF token and a
// pre-session cookie, POST /login (username/password/remember/csrf, ?next=), a 2FA step for one user, a signed
// cookie session ("spamfilter_session", SameSite=Strict) that is re-issued whenever it changes (sliding "ts",
// flashes), CSRF + Origin/Referer same-origin checks on every POST, "Log ud" (session cleared, flash kept),
// X-Frame-Options: DENY + a strict CSP (frame-ancestors 'none') + COOP, static assets, /sw.js, a PDF download, a link
// that opens in a new tab, the read-only GET /api/v1/ha (bearer token, LAN) and the Kontrolrum SSO handshake
// POST /login/kontrolrum (2.9: HMAC assertion, aud "spamfilter", one-time nonce; state.ssoMode = 'ok' | 'wrong_peer' |
// 'disabled' | 'old' (no endpoint)).
//   node test/fake-spamfilter.js [port]      (default 18080)
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const FAKE = { user: 'kontrolrum', pass: 'hemmelig', mfaUser: 'tofaktor', token: 'sfha_test_token', newToken: `sf_${'B'.repeat(43)}`, ssoKey: 'a'.repeat(64) };
const KEY = crypto.randomBytes(16);

const sign = (obj) => { const b = Buffer.from(JSON.stringify(obj)).toString('base64url'); return `${b}.${crypto.createHmac('sha256', KEY).update(b).digest('base64url')}`; };
function unsign(v) {
  const [b, sig] = String(v || '').split('.');
  if (!b || !sig || crypto.createHmac('sha256', KEY).update(b).digest('base64url') !== sig) return {};
  try { return JSON.parse(Buffer.from(b, 'base64url').toString()); } catch { return {}; }
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' }[c]));
const safeNext = (n) => (typeof n === 'string' && n.startsWith('/') && !n.startsWith('//') ? n : '/');

export function startFakeSpamfilter({ port = 0, host = '127.0.0.1' } = {}) {
  const state = { gen: 1, logins: 0, failed: 0, posts: [], tick: 0, haCalls: 0, sso: [], nonces: new Set(), ssoMode: 'ok', ssoUsers: new Set([FAKE.user]) };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    state.lastCookie = req.headers.cookie || ''; // what the proxy forwarded (tests check the browser's own copy is not)
    const cookies = Object.fromEntries(String(req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((c) => [c.split('=')[0], c.slice(c.indexOf('=') + 1)]));
    const before = cookies.spamfilter_session ? unsign(cookies.spamfilter_session) : {};
    const session = { ...before };
    const user = session.u && session.gen === state.gen ? session.u : null;
    if (session.u && !user) { for (const k of Object.keys(session)) delete session[k]; }
    if (user) session.ts = ++state.tick; // sliding idle window: the cookie changes on use, like Flask's
    const headers = {
      'content-security-policy': "default-src 'self'; frame-ancestors 'none'; form-action 'self'",
      'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store', 'cross-origin-opener-policy': 'same-origin',
    };
    const finish = (status, extra = {}, body = '') => {
      if (JSON.stringify(session) !== JSON.stringify(before)) {
        headers['set-cookie'] = Object.keys(session).length
          ? `spamfilter_session=${sign(session)}; Expires=${new Date(Date.now() + 30 * 86400e3).toUTCString()}; HttpOnly; Path=/; SameSite=Strict`
          : 'spamfilter_session=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; Path=/; SameSite=Strict';
      }
      res.writeHead(status, { ...headers, ...extra });
      res.end(body);
    };
    const html = (status, body) => finish(status, { 'content-type': 'text/html; charset=utf-8' }, `<!doctype html><html><head><meta charset="utf-8"><title>Spamfilter</title>
      <link rel="stylesheet" href="/static/app.css"><script src="/static/app.js" defer></script></head><body>${body}</body></html>`);
    const csrf = () => (session.csrf ||= crypto.randomBytes(12).toString('hex'));
    const sameOrigin = () => {
      const o = req.headers.origin && req.headers.origin !== 'null' ? req.headers.origin : req.headers.referer;
      if (!o) return true;
      try { return new URL(o).host === req.headers.host; } catch { return false; }
    };
    const readForm = (cb) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => cb(Object.fromEntries(new URLSearchParams(d)))); };
    const flashes = () => { const f = session.flash || []; delete session.flash; return f.map((x) => `<p class="flash">${esc(x)}</p>`).join(''); };

    if (p === '/api/v1/ha') {
      const lan = /^(::ffff:)?(127\.|10\.|192\.168\.)|^::1$/.test(req.socket.remoteAddress || '');
      if (!lan || ![`Bearer ${FAKE.token}`, `Bearer ${FAKE.newToken}`].includes(req.headers.authorization)) return finish(404, { 'content-type': 'text/plain' }, 'Not Found');
      state.haCalls++;
      return finish(200, { 'content-type': 'application/json' }, JSON.stringify({
        version: '2.5.0', ok: false, problems: ['1 farlig mail ligger stadig i indbakken hos Anna'],
        bayes: { active: true, spam: 812, ham: 1640 }, threats_today: 1, lookalike: { new_registrations: 0, last_run: null },
        totals: { scanned_today: 214, spam_today: 37, spam_by_user_today: 2, threats_today: 1, spam_7d: [30, 41, 28, 35, 50, 44, 37] },
        accounts: {
          anna: { display_name: 'Anna', state_label: 'Kører', spam_today: 30, scanned_today: 160, threats_today: 1, login_ok: true },
          bo: { display_name: 'Bo', state_label: 'Login fejler', spam_today: 7, scanned_today: 54, threats_today: 0, login_ok: false },
        },
      }));
    }
    if (p === '/sw.js') return finish(200, { 'content-type': 'text/javascript' }, "self.addEventListener('fetch', () => {});");
    if (p === '/static/app.js') {
      return finish(200, { 'content-type': 'text/javascript' }, `document.addEventListener('DOMContentLoaded', () => {
        document.documentElement.dataset.js = 'ok';
        if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(() => { document.documentElement.dataset.sw = 'ok'; }).catch(() => { document.documentElement.dataset.sw = 'fejl'; });
        fetch('/api/stats', { headers: { accept: 'application/json' } }).then((r) => r.json()).then((d) => { const el = document.getElementById('stats'); if (el) el.textContent = 'Spam i dag: ' + d.spam; }).catch(() => {});
      });`);
    }
    if (p === '/static/app.css') return finish(200, { 'content-type': 'text/css' }, 'body{font:15px system-ui;background:#101418;color:#eef;padding:24px}.flash{color:#7c7}button{font:inherit;padding:6px 12px}');
    if (p === '/static/icon-192.png') return finish(404, {}, '');

    if (p === '/login/kontrolrum' && state.ssoMode === 'old') return finish(404, { 'content-type': 'text/html' }, 'Not Found'); // Flask: unknown URL
    if (p === '/login/kontrolrum' && req.method === 'POST') {
      let d = ''; req.on('data', (c) => { d += c; });
      req.on('end', () => {
        const json = (status, obj) => finish(status, { 'content-type': 'application/json' }, JSON.stringify(obj));
        if (state.ssoMode === 'wrong_peer' || req.headers['x-forwarded-for'] || req.headers['cf-ray']) return finish(404, { 'content-type': 'text/html' }, 'Not Found');
        if (state.ssoMode === 'disabled') return json(403, { error: 'sso_disabled' });
        let a; try { a = JSON.parse(d); } catch { return json(400, { error: 'bad_request' }); }
        state.sso.push({ ...a, origin: req.headers.origin || null, contentType: req.headers['content-type'] });
        const text = ['kontrolrum-sso', a.v, a.aud, a.sub, a.iat, a.exp, a.nonce].join('\n');
        const want = crypto.createHmac('sha256', FAKE.ssoKey).update(text).digest('hex');
        if (typeof a.sig !== 'string' || a.sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(a.sig), Buffer.from(want))) return json(401, { error: 'bad_signature' });
        if (a.aud !== 'spamfilter') return json(401, { error: 'bad_audience' });
        const now = Math.floor(Date.now() / 1000);
        if (a.exp < a.iat || a.exp - a.iat > 120 || a.iat > now + 60 || a.exp + 60 < now) return json(401, { error: 'expired' });
        if (state.nonces.has(a.nonce)) return json(401, { error: 'replay' });
        state.nonces.add(a.nonce);
        if (!state.ssoUsers.has(a.sub)) return json(401, { error: 'unknown_user' });
        for (const k of Object.keys(session)) delete session[k];
        Object.assign(session, { u: a.sub, gen: state.gen, kr: 1, ts: ++state.tick, csrf: crypto.randomBytes(12).toString('hex') });
        return json(200, { ok: true, user: a.sub });
      });
      return;
    }
    if (p === '/login' && req.method === 'GET') {
      if (user) return finish(302, { location: safeNext(url.searchParams.get('next')) });
      return html(200, `<h1>Log ind</h1>${flashes()}<form method="post" action="/login?next=${encodeURIComponent(safeNext(url.searchParams.get('next')))}">
        <input type="hidden" name="csrf" value="${esc(csrf())}"><input name="username"><input name="password" type="password">
        <label><input type="checkbox" name="remember" value="1">Husk mig på denne enhed i 30 dage</label><button>Log ind</button></form>`);
    }
    if (p === '/login' && req.method === 'POST') {
      return readForm((f) => {
        if (!session.csrf || f.csrf !== session.csrf || !sameOrigin()) return html(400, '<p>Siden var udløbet. Prøv igen.</p>');
        const next = safeNext(url.searchParams.get('next'));
        if (f.username === FAKE.mfaUser && f.password === FAKE.pass) {
          for (const k of Object.keys(session)) delete session[k];
          session.pre = { u: f.username }; session.csrf = crypto.randomBytes(12).toString('hex');
          return finish(302, { location: `/login/2fa?next=${encodeURIComponent(next)}` });
        }
        if (f.username !== FAKE.user || f.password !== FAKE.pass) { state.failed++; return html(401, '<p>Forkert brugernavn eller adgangskode.</p>'); }
        state.logins++;
        for (const k of Object.keys(session)) delete session[k];
        Object.assign(session, { u: f.username, gen: state.gen, rm: f.remember === '1' ? 1 : 0, ts: ++state.tick, csrf: crypto.randomBytes(12).toString('hex') });
        return finish(302, { location: next });
      });
    }
    if (p === '/login/2fa') return html(200, '<h1>Indtast kode</h1>');

    if (!user) {
      if (/application\/json/.test(req.headers.accept || '') && !/text\/html/.test(req.headers.accept || '')) return finish(401, { 'content-type': 'application/json' }, JSON.stringify({ ok: false, redirect: '/login' }));
      return finish(302, { location: `/login?next=${encodeURIComponent(req.method === 'GET' ? url.pathname + url.search : '/')}` });
    }

    if (req.method === 'POST') {
      return readForm((f) => {
        const sent = req.headers['x-csrf-token'] || f.csrf;
        if (!sent || sent !== session.csrf || !sameOrigin()) return finish(400, { 'content-type': 'text/plain' }, 'csrf');
        state.posts.push({ path: p, origin: req.headers.origin || null, host: req.headers.host });
        if (p === '/logout') {
          for (const k of Object.keys(session)) delete session[k];
          session.flash = ['Du er logget ud.'];
          return finish(302, { location: '/login' });
        }
        if (p === '/logout-all') { state.gen++; return finish(302, { location: '/login' }); }
        session.flash = [`Gemt: ${f.threshold || '–'}`];
        return finish(302, { location: '/' });
      });
    }
    if (p === '/api/stats') return finish(200, { 'content-type': 'application/json' }, JSON.stringify({ spam: 37 }));
    if (p === '/guide.pdf') {
      return finish(200, { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="Spamfilter-familieguide.pdf"' },
        '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
    }
    if (p === '/help') return html(200, '<h1 id="help">Hjælp</h1>');
    if (p === '/') {
      return html(200, `<h1>Spamfilter</h1><p>Logget ind som <b id="who">${esc(user)}</b></p>${flashes()}<p id="stats"></p>
        <form method="post" action="/settings"><input type="hidden" name="csrf" value="${esc(csrf())}"><input name="threshold" value="6.5"><button id="save">Gem</button></form>
        <form method="post" action="/logout"><input type="hidden" name="csrf" value="${esc(csrf())}"><button id="logout">Log ud</button></form>
        <p><a id="guide" href="/guide.pdf" download>Hent familieguiden (PDF)</a> · <a id="helpLink" href="/help" target="_blank" rel="noopener">Hjælp</a></p>`);
    }
    return finish(404, { 'content-type': 'text/plain' }, 'Ikke fundet');
  });
  return new Promise((resolve) => server.listen(port, host, () => {
    const a = server.address();
    resolve({ server, state, url: `http://${host}:${a.port}/`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) });
  }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || 18080);
  startFakeSpamfilter({ port, host: process.argv[3] || '127.0.0.1' }).then((f) => console.log(`Falsk Spamfilter på ${f.url} (bruger ${FAKE.user})`));
}
