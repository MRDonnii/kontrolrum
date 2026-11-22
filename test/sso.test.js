// "Altid logget ind" (1.66.0): every app opened through Kontrolrum is logged in. Covers the cookie handling in the
// browser (own prefix per app, Secure/SameSite over http), a new login + replay when a session runs out (also for
// requests with a body), no login storm when the app refuses a fresh session, FleetDeck's two-step login and its
// proposed SSO handshake, the keep-warm check for every form login and the app bar's login hint.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { proxyHttp, cookieToBrowser, cookieNs } from '../server/proxy.js';
import { sessionCookies, forgetSession, loginState, keepCookies, heldCookieNames, sessionRefused, checkSession, keepsWarm, remembersLogin, ssoAssertion, assertionText } from '../server/formlogin.js';

// ---------- a fake app with a JSON login (Seerr-style: api/v1/auth/local, 401 when out) ----------
const app = { logins: 0, valid: new Set(), seen: [], refuseAll: false };
const appSrv = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const cookie = req.headers.cookie || '';
    const sid = cookie.match(/(?:^|;\s*)connect\.sid=([^;]+)/)?.[1];
    const ok = !app.refuseAll && sid && app.valid.has(sid);
    app.seen.push({ method: req.method, url: req.url, cookie, body, ok: !!ok });
    if (req.url === '/api/v1/auth/local' && req.method === 'POST') {
      const j = JSON.parse(body || '{}');
      if (j.email !== 'kr@home' || j.password !== 'pw') { res.writeHead(401); return res.end(); }
      app.logins++;
      const s = `s${app.logins}`;
      app.valid.add(s);
      res.writeHead(200, { 'set-cookie': `connect.sid=${s}; Path=/; HttpOnly; SameSite=Lax`, 'content-type': 'application/json' });
      return res.end('{"id":1}');
    }
    if (app.refuseAll && req.url === '/') { res.writeHead(302, { location: '/login' }); return res.end(); }
    if (!ok) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"message":"Unauthorized"}'); }
    if (req.url === '/api/v1/auth/me') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"id":1}'); }
    if (req.url === '/set') {
      res.writeHead(200, { 'content-type': 'text/plain', 'set-cookie': ['prefs=dark; Path=/; HttpOnly; Secure; SameSite=None', 'XSRF-TOKEN=abc; Path=/; SameSite=Lax', '__Host-id=7; Path=/; Secure; HttpOnly'] });
      return res.end('ok');
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, method: req.method, body }));
  });
});
await new Promise((r) => appSrv.listen(0, '127.0.0.1', r));
const appUrl = `http://127.0.0.1:${appSrv.address().port}/`;
test.after(() => new Promise((r) => { appSrv.closeAllConnections(); appSrv.close(r); }));

const creds = { loginUser: 'kr@home', loginPass: 'pw' };
const svcOf = (id) => ({ id, name: id, url: appUrl, adapter: 'overseerr' });

async function startProxy(svc) {
  const auth = { type: 'seerr', getCookies: (force, sent) => sessionCookies(svc, creds, force, sent), keep: (s, c) => keepCookies(svc, s, c), held: () => heldCookieNames(svc), refused: (s) => sessionRefused(svc, s) };
  const srv = http.createServer((req, res) => proxyHttp(req, res, svc, creds, '/', true, true, auth));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = (method, path, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = http.request(`${base}${path}`, { method, headers: { ...(body != null ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}), ...headers } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
  return { call, close: () => new Promise((r) => { srv.closeAllConnections(); srv.close(r); }) };
}

test('cookieToBrowser: HttpOnly cookies get the app prefix, script cookies keep their name, Secure/SameSite fit http', () => {
  const ns = cookieNs({ id: 'unifi' });
  assert.equal(ns, 'kr.unifi.');
  assert.equal(cookieToBrowser('TOKEN=x; Path=/; Domain=192.168.1.1; HttpOnly; Secure; SameSite=None', { ns }), 'kr.unifi.TOKEN=x; Path=/; HttpOnly; SameSite=Lax');
  assert.equal(cookieToBrowser('csrftoken=y; Path=/; SameSite=Lax', { ns }), 'csrftoken=y; Path=/; SameSite=Lax', 'a script may read it');
  assert.equal(cookieToBrowser('__Host-id=7; Path=/; Secure', { ns }), 'kr.unifi.__Host-id=7; Path=/', 'over http a __Host- name alone is refused');
  // Over https (the tunnel) Secure and SameSite=None stay; the session still gets its prefix.
  assert.equal(cookieToBrowser('sid=1; Path=/; HttpOnly; Secure; SameSite=None', { ns, secure: true }), 'kr.unifi.sid=1; Path=/; HttpOnly; Secure; SameSite=None');
  // /open/<id>/: the path moves under the prefix, as before.
  assert.equal(cookieToBrowser('sid=1; Path=/rutorrent/x; HttpOnly', { ns, t: { basePath: '/rutorrent/' }, prefix: '/open/ru/' }), 'kr.unifi.sid=1; Path=/open/ru/x; HttpOnly');
  // "secure" inside a value or another attribute's name is not the flag.
  assert.equal(cookieToBrowser('a=insecure; Path=/', { ns }), 'a=insecure; Path=/');
});

test('proxy: cookies are kept apart per app, the app gets its own names back, never another app\'s session', async () => {
  const svc = svcOf('sso-cookies');
  const p = await startProxy(svc);
  try {
    let r = await p.call('GET', '/set');
    assert.equal(r.status, 200);
    const set = r.headers['set-cookie'];
    assert.deepEqual(set, ['kr.sso-cookies.prefs=dark; Path=/; HttpOnly; SameSite=Lax', 'XSRF-TOKEN=abc; Path=/; SameSite=Lax', 'kr.sso-cookies.__Host-id=7; Path=/; HttpOnly']);
    assert.ok(!set.some((c) => /connect\.sid/.test(c)), 'the held session is never sent to the browser');
    // The browser sends everything on this host: Kontrolrum's own, another app's session, this app's, an old plain copy.
    const browser = 'kr_session=K; kr.other.sid=OTHER; prefs=old; kr.sso-cookies.prefs=dark; XSRF-TOKEN=abc; kr.sso-cookies.__Host-id=7; plain=1';
    r = await p.call('GET', '/echo', { headers: { cookie: browser } });
    assert.equal(r.status, 200);
    const sent = app.seen.at(-1).cookie.split('; ');
    assert.ok(sent.includes('prefs=dark'), 'its own cookie under its real name (wins over an old plain copy)');
    assert.ok(!sent.includes('prefs=old'));
    assert.ok(sent.includes('__Host-id=7') && sent.includes('XSRF-TOKEN=abc') && sent.includes('plain=1'));
    assert.ok(!sent.some((c) => /^kr[._]/.test(c) || /OTHER/.test(c)), 'no Kontrolrum cookie and no other app\'s session');
    assert.ok(sent.some((c) => /^connect\.sid=s\d+$/.test(c)), 'the server-held session');
  } finally { await p.close(); forgetSession(svc.id); }
});

test('proxy: an expired session is logged in again – a GET, and a JSON POST that got 401 is sent again with its body', async () => {
  const svc = svcOf('sso-replay');
  const p = await startProxy(svc);
  try {
    let r = await p.call('GET', '/api/v1/status');
    assert.equal(r.status, 200);
    const l0 = app.logins;
    app.valid.clear(); // every session ran out
    r = await p.call('GET', '/api/v1/status');
    assert.equal(r.status, 200, 'GET: logged in again and repeated');
    assert.equal(app.logins, l0 + 1);

    app.valid.clear();
    const payload = JSON.stringify({ title: 'Dune', n: 2 });
    r = await p.call('POST', '/api/v1/request', { body: payload });
    assert.equal(r.status, 200, 'POST: logged in again and sent again');
    assert.deepEqual(JSON.parse(r.text), { ok: true, method: 'POST', body: payload });
    assert.equal(app.logins, l0 + 2);
    const posts = app.seen.filter((x) => x.url === '/api/v1/request');
    assert.deepEqual(posts.map((x) => [x.ok, x.body]), [[false, payload], [true, payload]], 'the same body twice, the first refused');

    // The app's own login form is never replayed (a wrong password typed in the app stays the app's answer).
    app.valid.clear();
    const l1 = app.logins;
    r = await p.call('POST', '/api/v1/auth/local', { body: JSON.stringify({ email: 'x', password: 'y' }) });
    assert.equal(r.status, 401);
    assert.equal(app.logins, l1);

    // A body over the limit streams through as before (not kept): the 401 reaches the browser.
    app.valid.clear();
    const big = JSON.stringify({ blob: 'x'.repeat(1024 * 1024 + 10) });
    r = await p.call('PUT', '/api/v1/upload', { body: big });
    assert.equal(r.status, 401);
    assert.equal(app.seen.at(-1).body.length, big.length, 'the whole body reached the app');
  } finally { await p.close(); forgetSession(svc.id); }
});

test('proxy: a fresh session the app still refuses gives no login storm (e.g. a "home network only" user via the tunnel)', async () => {
  const svc = svcOf('sso-storm');
  const p = await startProxy(svc);
  try {
    let r = await p.call('GET', '/');
    assert.equal(r.status, 200);
    app.refuseAll = true;
    const l0 = app.logins;
    r = await p.call('GET', '/');
    assert.equal(r.status, 302, 'the login page is shown, not a loop');
    assert.equal(app.logins, l0 + 1, 'one new login was tried');
    for (let i = 0; i < 5; i++) assert.equal((await p.call('GET', '/')).status, 302);
    assert.equal(app.logins, l0 + 1, 'then no new login for a while');
    assert.equal(loginState(svc.id).ok, true, 'the stored session stays (it works from home)');
    app.refuseAll = false;
    assert.equal((await p.call('GET', '/')).status, 200, 'and is used again as soon as the app takes it');
  } finally { app.refuseAll = false; await p.close(); forgetSession(svc.id); }
});

test('keep-warm covers every form login: Seerr is logged in again when api/v1/auth/me says 401', async () => {
  const svc = svcOf('sso-warm');
  try {
    assert.equal(keepsWarm(svc), true);
    assert.equal(keepsWarm({ adapter: 'sonarr' }), true);
    assert.equal(keepsWarm({ adapter: 'tautulli' }), true);
    assert.equal(keepsWarm({ adapter: 'rutorrent' }), false, 'Basic needs no session');
    assert.equal(await checkSession(svc, creds), true);
    const l0 = app.logins;
    app.valid.clear();
    assert.equal(await checkSession(svc, creds), true);
    assert.equal(app.logins, l0 + 1);
    assert.equal(app.seen.at(-2).url, '/api/v1/auth/me');
  } finally { forgetSession(svc.id); }
});

test('the app bar hint: apps that remember their own login, overridable per service', () => {
  assert.equal(remembersLogin({ adapter: 'jellyfin' }), true);
  assert.equal(remembersLogin({ adapter: 'homeassistant' }), true);
  assert.equal(remembersLogin({ adapter: 'glances' }), false);
  assert.equal(remembersLogin({ adapter: 'glances', rememberLogin: true }), true);
  assert.equal(remembersLogin({ adapter: 'plex', rememberLogin: false }), false);
});

// ---------- FleetDeck: CSRF header, two-step login, and the proposed SSO handshake ----------
const SSO_KEY = 'delt-hemmelighed-til-test';
const fd = { mode: 'plain', logins: [], sso: [], nonces: new Set(), ssoStatus: null };
const fdSrv = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => { b += c; });
  req.on('end', () => {
    const j = JSON.parse(b || '{}');
    const json = (status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
    if (req.url === '/api/auth/login') {
      fd.logins.push({ csrf: req.headers['x-fleetdeck'], origin: req.headers.origin || null });
      if (j.username !== 'kontrolrum' || j.password !== 'pw') return json(401, { title: 'Forkert brugernavn eller adgangskode' });
      if (fd.mode === 'totp') return json(200, { twoFactor: 'code', ticket: 't' });
      if (fd.mode === 'enroll') return json(200, { username: 'kontrolrum', role: 'admin', mustEnroll: true }, { 'set-cookie': 'ws_session=e; Path=/; HttpOnly' });
      return json(200, { username: 'kontrolrum', role: 'admin', mustEnroll: false }, { 'set-cookie': 'ws_session=pw; Path=/; HttpOnly; SameSite=Lax' });
    }
    if (req.url === '/api/auth/kontrolrum') {
      if (fd.ssoStatus) return json(fd.ssoStatus, {});
      fd.sso.push({ ...j, csrf: req.headers['x-fleetdeck'] });
      const want = crypto.createHmac('sha256', SSO_KEY).update(['kontrolrum-sso', j.v, j.aud, j.sub, j.iat, j.exp, j.nonce].join('\n')).digest('hex');
      const now = Math.floor(Date.now() / 1000);
      if (!j.sig || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(String(j.sig).padEnd(want.length).slice(0, want.length)))) return json(401, { error: 'bad_signature' });
      if (j.aud !== 'fleetdeck' || j.exp < now || j.iat > now + 30 || j.exp - j.iat > 120) return json(401, { error: 'expired' });
      if (fd.nonces.has(j.nonce)) return json(401, { error: 'replay' });
      fd.nonces.add(j.nonce);
      return json(200, { username: j.sub, role: 'admin', mustEnroll: false }, { 'set-cookie': 'ws_session=sso; Path=/; HttpOnly; SameSite=Lax' });
    }
    json(404, {});
  });
});
await new Promise((r) => fdSrv.listen(0, '127.0.0.1', r));
const fdUrl = `http://127.0.0.1:${fdSrv.address().port}/`;
test.after(() => new Promise((r) => { fdSrv.closeAllConnections(); fdSrv.close(r); }));
const fdSvc = (id) => ({ id, name: 'FleetDeck', url: fdUrl, adapter: 'fleetdeck' });

test('FleetDeck: the login sends X-Fleetdeck and no Origin; two-step login and a required set-up are said in words', async () => {
  const pw = { loginUser: 'kontrolrum', loginPass: 'pw' };
  try {
    fd.mode = 'plain';
    assert.deepEqual(await sessionCookies(fdSvc('fd-a'), pw), ['ws_session=pw']);
    assert.deepEqual(fd.logins.at(-1), { csrf: '1', origin: null });
    fd.mode = 'totp';
    assert.deepEqual(await sessionCookies(fdSvc('fd-b'), pw), []);
    assert.match(loginState('fd-b').error, /totrinsbekræftelse – brug en SSO-nøgle/);
    fd.mode = 'enroll';
    assert.deepEqual(await sessionCookies(fdSvc('fd-c'), pw), []);
    assert.match(loginState('fd-c').error, /sætter totrinsbekræftelse op/);
  } finally { fd.mode = 'plain'; for (const id of ['fd-a', 'fd-b', 'fd-c']) forgetSession(id); }
});

test('FleetDeck SSO: a signed, short-lived, one-time assertion for the user – no password, also with two-step login', async () => {
  try {
    const a = ssoAssertion(SSO_KEY, 'kontrolrum', 'fleetdeck', Date.UTC(2026, 10, 18, 12));
    assert.deepEqual(Object.keys(a), ['v', 'aud', 'sub', 'iat', 'exp', 'nonce', 'sig']);
    assert.equal(a.exp - a.iat, 60);
    assert.match(a.nonce, /^[0-9a-f]{32}$/);
    assert.equal(assertionText(a), `kontrolrum-sso\n1\nfleetdeck\nkontrolrum\n${a.iat}\n${a.exp}\n${a.nonce}`);
    assert.equal(a.sig, crypto.createHmac('sha256', SSO_KEY).update(assertionText(a)).digest('hex'));
    assert.notEqual(ssoAssertion(SSO_KEY, 'kontrolrum', 'fleetdeck').nonce, ssoAssertion(SSO_KEY, 'kontrolrum', 'fleetdeck').nonce);

    fd.mode = 'totp'; // the password login would stop at the code step – SSO doesn't
    const n0 = fd.logins.length;
    assert.deepEqual(await sessionCookies(fdSvc('fd-sso'), { loginUser: 'kontrolrum', ssoSecret: SSO_KEY }), ['ws_session=sso']);
    assert.equal(fd.logins.length, n0, 'no password login');
    assert.equal(fd.sso.at(-1).sub, 'kontrolrum');
    assert.equal(fd.sso.at(-1).csrf, '1');

    // A wrong key: FleetDeck's reason, and a hint where to make a new one.
    assert.deepEqual(await sessionCookies(fdSvc('fd-sso-bad'), { loginUser: 'kontrolrum', ssoSecret: 'forkert' }), []);
    assert.match(loginState('fd-sso-bad').error, /afviste SSO-nøglen \(bad_signature\)/);

    // An older FleetDeck without the endpoint: the password when there is one, else a clear error.
    fd.mode = 'plain'; fd.ssoStatus = 404;
    assert.deepEqual(await sessionCookies(fdSvc('fd-old'), { loginUser: 'kontrolrum', loginPass: 'pw', ssoSecret: SSO_KEY }), ['ws_session=pw']);
    assert.deepEqual(await sessionCookies(fdSvc('fd-old2'), { loginUser: 'kontrolrum', ssoSecret: SSO_KEY }), []);
    assert.match(loginState('fd-old2').error, /kender ikke Kontrolrum-SSO/);
  } finally { fd.mode = 'plain'; fd.ssoStatus = null; for (const id of ['fd-sso', 'fd-sso-bad', 'fd-old', 'fd-old2']) forgetSession(id); }
});

// ---------- the owner's own apps: Dantherm HCH5 web UI (JSON login) and Kiosk Warden (form login) ----------
const own = { dLogins: 0, wLogins: 0, dValid: new Set(), wValid: new Set(), seen: [] };
const ownSrv = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => { b += c; });
  req.on('end', () => {
    const ck = req.headers.cookie || '';
    own.seen.push({ method: req.method, url: req.url, ck, body: b, type: req.headers['content-type'] || '' });
    // Dantherm under /d/ (as if at the root of its own host)
    if (req.url === '/d/api/auth/login' && req.method === 'POST') {
      const j = JSON.parse(b || '{}');
      if (j.username !== 'kr' || j.password !== 'hemmelig-1234') { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"error":"Forkert brugernavn eller adgangskode"}'); }
      const sid = `d${++own.dLogins}`; own.dValid.add(sid);
      res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': `hch5_session=${sid}; Path=/; HttpOnly; SameSite=Strict${j.remember ? '; Max-Age=2592000' : ''}` });
      return res.end('{"ok":true,"csrf":"c"}');
    }
    if (req.url.startsWith('/d/')) {
      const sid = ck.match(/hch5_session=([^;]+)/)?.[1];
      if (!own.dValid.has(sid)) { if (req.url.startsWith('/d/api/')) { res.writeHead(401); return res.end(); } res.writeHead(302, { location: '/d/login' }); return res.end(); }
      res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<h1>HCH5</h1>');
    }
    // Kiosk Warden under /w/
    if (req.url === '/w/login' && req.method === 'POST') {
      const f = new URLSearchParams(b);
      if (f.get('username') !== 'kr' || f.get('password') !== 'pw') { res.writeHead(401, { 'content-type': 'text/html' }); return res.end('<form action="/login">'); }
      const sid = `w${++own.wLogins}`; own.wValid.add(sid);
      res.writeHead(303, { location: f.get('next') || '/', 'set-cookie': `warden_session=${sid}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${f.get('remember') === 'true' ? 2592000 : 43200}` });
      return res.end();
    }
    if (req.url.startsWith('/w/')) {
      const sid = ck.match(/warden_session=([^;]+)/)?.[1];
      if (!own.wValid.has(sid)) { res.writeHead(303, { location: `/w/login?next=${encodeURIComponent(req.url)}` }); return res.end(); }
      res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<h1>Kiosk Warden</h1>');
    }
    res.writeHead(404); res.end();
  });
});
await new Promise((r) => ownSrv.listen(0, '127.0.0.1', r));
const ownUrl = `http://127.0.0.1:${ownSrv.address().port}`;
test.after(() => new Promise((r) => { ownSrv.closeAllConnections(); ownSrv.close(r); }));

test('Dantherm: JSON login with "Husk mig", a wrong password in words, and the keep-warm check logs in again', async () => {
  const svc = { id: 'dt', name: 'Dantherm', url: `${ownUrl}/d/`, loginType: 'dantherm' };
  try {
    assert.deepEqual(await sessionCookies(svc, { loginUser: 'kr', loginPass: 'hemmelig-1234' }), ['hch5_session=d1']);
    const login = own.seen.at(-1);
    assert.equal(login.type, 'application/json');
    assert.deepEqual(JSON.parse(login.body), { username: 'kr', password: 'hemmelig-1234', remember: true });
    own.dValid.clear();
    assert.equal(keepsWarm(svc), true);
    assert.equal(await checkSession(svc, { loginUser: 'kr', loginPass: 'hemmelig-1234' }), true);
    assert.equal(own.dLogins, 2, 'the start page sent it to /login: logged in again');
    assert.deepEqual(await sessionCookies({ ...svc, id: 'dt-bad' }, { loginUser: 'kr', loginPass: 'forkert' }), []);
    assert.equal(loginState('dt-bad').error, 'Login afvist – tjek brugernavn og adgangskode');
  } finally { forgetSession('dt'); forgetSession('dt-bad'); }
});

test('Kiosk Warden: form login with "Husk mig i 30 dage"; through the proxy an expired session logs in again', async () => {
  const svc = { id: 'kw', name: 'Kiosk Warden', url: `${ownUrl}/w/`, loginType: 'warden' };
  const kcreds = { loginUser: 'kr', loginPass: 'pw' };
  const auth = { type: 'warden', getCookies: (force, sent) => sessionCookies(svc, kcreds, force, sent), held: () => heldCookieNames(svc), refused: (s) => sessionRefused(svc, s) };
  // /open/<id>/ style (path mode), so the app's own sub-path maps to the prefix
  const srv = http.createServer((req, res) => proxyHttp(req, res, svc, kcreds, '/open/kw/', false, false, auth));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const get = (path) => new Promise((resolve, reject) => http.get(`http://127.0.0.1:${srv.address().port}${path}`, (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, text: t })); }).on('error', reject));
  try {
    let r = await get('/open/kw/');
    assert.equal(r.status, 200);
    assert.match(r.text, /Kiosk Warden/);
    const login = own.seen.find((x) => x.url === '/w/login');
    assert.equal(new URLSearchParams(login.body).get('remember'), 'true');
    own.wValid.clear();
    r = await get('/open/kw/');
    assert.equal(r.status, 200, 'logged in again instead of the login page');
    assert.equal(own.wLogins, 2);
    assert.deepEqual(await sessionCookies({ ...svc, id: 'kw-bad' }, { loginUser: 'kr', loginPass: 'nej' }), []);
    assert.equal(loginState('kw-bad').error, 'Login afvist – tjek brugernavn og adgangskode');
  } finally { srv.closeAllConnections(); await new Promise((r) => srv.close(r)); forgetSession('kw'); forgetSession('kw-bad'); }
});

test('FleetDeck SSO per person (1.104.0): a linked Kontrolrum user is signed in as their FleetDeck user, in a session of their own', async () => {
  const shared = { loginUser: 'kontrolrum', ssoSecret: SSO_KEY, loginPass: 'pw' };
  const linked = { loginUser: 'Anna', ssoSecret: SSO_KEY, sessionFor: 'u-1' };
  try {
    await sessionCookies(fdSvc('fd-p'), shared, true);
    assert.equal(fd.sso.at(-1).sub, 'kontrolrum');
    await sessionCookies(fdSvc('fd-p'), linked, true);
    assert.equal(fd.sso.at(-1).sub, 'Anna');
    assert.equal(loginState('fd-p', 'u-1').ok, true);
    // FleetDeck without SSO (404): the linked person gets no password login with the stored user's password
    forgetSession('fd-p', 'u-1');
    fd.ssoStatus = 404;
    const n0 = fd.logins.length;
    assert.deepEqual(await sessionCookies(fdSvc('fd-p'), linked, true), []);
    assert.equal(fd.logins.length, n0);
  } finally { fd.ssoStatus = 0; forgetSession('fd-p'); }
});
