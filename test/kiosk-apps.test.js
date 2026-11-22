// Kiosk Warden and Dantherm as programs inside Kontrolrum (1.78.0): the migration, the login recipes and the whole server
// against test/fake-kiosk-apps.js – framing, cookies, a session that expires, stale CSRF tokens, noVNC, a wrong or missing login.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startFakeWarden, startFakeDantherm, WARDEN, DANTHERM } from './fake-kiosk-apps.js';
import { addApps } from '../server/appseed.js';
import { sessionCookies, sessionCsrf, loginState, forgetSession, freshCsrf, pastLoginPage, looksLoggedOut, REJECTED_RETRY_MS } from '../server/formlogin.js';
import { novncRoute, rewriteVncPage, NOVNC_PREFIX } from '../server/novnc.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// the program ships no catalogue of its own (seed/services.json is empty): a neutral example seed
const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'services-example.json'), 'utf8'));

const before = () => [
  { id: 'dantherm', name: 'Dantherm HCH5', group: 'huset', url: 'http://192.168.1.12:8080/', icon: 'dantherm.svg', probe: 'server' },
  { id: 'kiosk', name: 'Vægskærm · Kiosk Warden', group: 'huset', url: 'http://192.168.1.11:8080/', icon: 'kiosk.svg', probe: 'server' },
];

// ---------- the server under test (started first: node:test begins as soon as a test is declared) ----------
const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '0.0.0.0', () => s.close(() => resolve(true))); });
async function freePorts(n) {
  for (let tries = 0; tries < 50; tries++) {
    const base = 20000 + Math.floor(Math.random() * 30000);
    const ports = Array.from({ length: n }, (_, i) => base + i);
    if ((await Promise.all(ports.map(free))).every(Boolean)) return ports;
  }
  throw new Error('Ingen ledige porte');
}

const warden = await startFakeWarden();
const dantherm = await startFakeDantherm();
const [PORT, P1, , , P4] = await freePorts(5);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-kioskapps-'));
const start = before();
start[0].url = dantherm.url; start[1].url = warden.url;
// the program ships no catalogue any more: the data folder is one that already went through the 1.78.0 migration
addApps(start, seed);
fs.writeFileSync(path.join(dataDir, 'migrations.json'), JSON.stringify({ apps178: true }));
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify(start));
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ appDomain: 'test.lan', passkeyHosts: ['kontrolrum.test.lan'], embed: { frameOrigins: ['http://kontrolrum.local'] } }));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ dantherm: { loginUser: DANTHERM.user, loginPass: DANTHERM.pass }, kiosk: { loginUser: WARDEN.user, loginPass: WARDEN.pass } }));
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P4}`, EXTRA_PORTS: '', FRAME_ORIGINS: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
test.after(async () => { child.kill('SIGTERM'); await warden.close(); await dantherm.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
for (let i = 0; i < 100; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }

const call = (port, { method = 'GET', path: p = '/', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: { host: `kontrolrum.local:${port}`, ...headers, ...(body != null ? { 'content-length': Buffer.byteLength(body) } : {}) } }, (res) => {
    let text = ''; res.setEncoding('utf8'); res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
  });
  req.on('error', reject); req.end(body);
});
const api = async (url, { method = 'GET', cookie, body } = {}) => {
  const r = await fetch(`http://127.0.0.1:${PORT}${url}`, { method, redirect: 'manual', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { r, d: await r.json().catch(() => null) };
};
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
// A websocket handshake and one echoed frame through a port.
const wsEcho = (port, { url, cookie, host }) => new Promise((resolve) => {
  const s = net.connect(port, '127.0.0.1');
  let got = ''; let opened = false;
  const done = (v) => { s.destroy(); resolve(v); };
  s.on('connect', () => s.write(`GET ${url} HTTP/1.1\r\nHost: ${host || `kontrolrum.local:${port}`}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Protocol: binary\r\n${cookie ? `Cookie: ${cookie}\r\n` : ''}\r\n`)); // gitleaks:allow (the RFC 6455 sample key)
  s.on('data', (d) => {
    got += d.toString('latin1');
    if (!opened && got.includes('\r\n\r\n')) { opened = true; if (!got.startsWith('HTTP/1.1 101')) return done('afvist'); got = ''; s.write('ping-vnc'); return; }
    if (opened && got.includes('ping-vnc')) done('ekko');
  });
  s.on('close', () => done('lukket')); s.on('error', () => done('lukket'));
  setTimeout(() => done('timeout'), 4000);
});

// ---------- the migration ----------

test('the seed has both programs with their login recipe', () => {
  const by = (id) => seed.find((s) => s.id === id);
  assert.deepEqual([by('dantherm').name, by('dantherm').loginType, by('dantherm').navLink], ['Dantherm', 'dantherm', true]);
  assert.deepEqual([by('kiosk').name, by('kiosk').loginType, by('kiosk').navLink], ['Kiosk Warden', 'warden', true]);
  // After the unordered pinned apps: the phone's dock and the top bar only have room for two.
  assert.ok(by('dantherm').order > 999 && by('kiosk').order > 999);
});

test('migration: an untouched service becomes a program', () => {
  const list = before();
  assert.equal(addApps(list, seed), true);
  assert.equal(list.length, 2);
  assert.deepEqual(list.map((s) => [s.name, s.loginType, s.navLink]), [['Dantherm', 'dantherm', true], ['Kiosk Warden', 'warden', true]]);
  assert.equal(addApps(list, seed), false, 'nothing left to do');
});

test('migration: a missing service is added, and an entry for the same address is not doubled', () => {
  const list = [{ id: 'min-kiosk', name: 'Min skærm', group: 'server', url: 'http://192.168.1.11:8080/' }];
  addApps(list, seed);
  assert.deepEqual(list.map((s) => s.id).sort(), ['dantherm', 'min-kiosk']);
  assert.equal(list.find((s) => s.id === 'min-kiosk').name, 'Min skærm');
  assert.equal(list.find((s) => s.id === 'min-kiosk').loginType, 'warden');
});

test('migration: nothing the owner set is overwritten', () => {
  const list = before();
  Object.assign(list[0], { name: 'Ventilation', loginType: 'none', navLink: false, order: 3, url: 'http://192.168.1.99/', note: 'min' });
  addApps(list, seed);
  assert.deepEqual([list[0].name, list[0].loginType, list[0].navLink, list[0].order, list[0].url, list[0].note], ['Ventilation', 'none', false, 3, 'http://192.168.1.99/', 'min']);
});

// ---------- small pure rules ----------
test('looksLoggedOut and the way past the login page', () => {
  assert.equal(looksLoggedOut('warden', 303, '/login?next=%2Fsettings'), true);
  assert.equal(looksLoggedOut('dantherm', 302, '/login'), true);
  assert.equal(looksLoggedOut('dantherm', 401, ''), true);
  assert.equal(looksLoggedOut('dantherm', 403, ''), false);
  assert.equal(pastLoginPage('warden', 'GET', '/login?next=%2Fsettings'), '/settings');
  assert.equal(pastLoginPage('warden', 'GET', '/login?next=%2F%2Fevil.example'), '/');
  assert.equal(pastLoginPage('warden', 'GET', '/login?next=%2Flogin'), '/');
  assert.equal(pastLoginPage('dantherm', 'GET', '/login'), '/');
  assert.equal(pastLoginPage('dantherm', 'POST', '/login'), null);
  assert.equal(pastLoginPage('dantherm', 'GET', '/'), null);
  assert.equal(pastLoginPage('spamfilter', 'GET', '/login'), null);
  assert.equal(pastLoginPage('warden', 'GET', '//'), null);
});

test('freshCsrf only touches the page\'s own requests', () => {
  const h = { 'x-csrf-token': 'gammel' };
  freshCsrf('dantherm', 'ny', false, h, '/x', null);
  assert.equal(h['x-csrf-token'], 'gammel');
  freshCsrf('dantherm', 'ny', true, h, '/x', null);
  assert.equal(h['x-csrf-token'], 'ny');
  const none = {};
  freshCsrf('dantherm', 'ny', true, none, '/x', null);
  assert.equal(none['x-csrf-token'], undefined, 'a request without a token does not get one');
  const form = { 'content-type': 'application/x-www-form-urlencoded', 'content-length': '24' };
  const r = freshCsrf('warden', 'n/y', true, form, '/a?csrf=gl&b=1', Buffer.from('a=1&csrf_token=gammel&b=2'));
  assert.equal(r.body.toString(), 'a=1&csrf_token=n%2Fy&b=2');
  assert.equal(r.path, '/a?csrf=n%2Fy&b=1');
  assert.equal(form['content-length'], String(r.body.length));
});

test('the Warden VNC page is pointed at the path on the app\'s own port', () => {
  const svc = { id: 'vnc-test', name: 'K', url: 'http://192.168.1.11:8080/' };
  assert.equal(novncRoute(svc, '/vnc'), null);
  const html = `<script>
  function vncUrl() {
    const host = encodeURIComponent(location.hostname);
    const port = 6123;
    return 'http://' + host + ':' + port + '/vnc.html';
  }
  function reloadFrame() {}
</script>`;
  const out = rewriteVncPage(html, svc);
  assert.match(out, /'\/__kr_novnc\/vnc\.html\?autoconnect=true/);
  assert.match(out, /path=__kr_novnc\/websockify/);
  assert.doesNotMatch(out, /6123/);
  assert.match(out, /function reloadFrame\(\) \{\}/);
  const route = novncRoute(svc, `${NOVNC_PREFIX}core/rfb.js?x=1`);
  assert.equal(route.svc.url, 'http://192.168.1.11:6123/');
  assert.equal(route.url, '/core/rfb.js?x=1');
  assert.equal(rewriteVncPage('<p>andet</p>', svc), '<p>andet</p>');
});

// ---------- the recipes ----------
test('recipes: a refused login waits, the app\'s lockout is said in words, and a new login tries at once', async () => {
  const fake = await startFakeDantherm();
  try {
    const svc = { id: 'r-dantherm', name: 'D', url: fake.url, loginType: 'dantherm' };
    const wrong = { loginUser: DANTHERM.user, loginPass: 'forkert' };
    assert.deepEqual(await sessionCookies(svc, wrong), []);
    assert.match(loginState(svc.id).error, /Login afvist/);
    for (let i = 0; i < 8; i++) await sessionCookies(svc, wrong, true);
    assert.equal(fake.state.failed, 1, 'one attempt, not one per request');
    assert.ok(REJECTED_RETRY_MS >= 10 * 60_000);
    for (let i = 0; i < 4; i++) { forgetSession(svc.id); await sessionCookies(svc, wrong); }
    forgetSession(svc.id);
    await sessionCookies(svc, wrong);
    assert.match(loginState(svc.id).error, /spærret/);
    fake.state.lock.clear();
    forgetSession(svc.id);
    const ok = await sessionCookies(svc, { loginUser: DANTHERM.user, loginPass: DANTHERM.pass });
    assert.match(ok[0], /^dantherm_session=/);
    assert.deepEqual(fake.state.remember, [true], 'Husk mig');
    assert.ok(sessionCsrf(svc.id));
  } finally { await fake.close(); }
});

test('recipes: Kiosk Warden logs in with its form and learns the page\'s CSRF token', async () => {
  const fake = await startFakeWarden();
  try {
    const svc = { id: 'r-warden', name: 'K', url: fake.url, loginType: 'warden' };
    assert.deepEqual(await sessionCookies(svc, { loginUser: WARDEN.user, loginPass: 'forkert' }), []);
    assert.match(loginState(svc.id).error, /Login afvist/);
    forgetSession(svc.id);
    const ok = await sessionCookies(svc, { loginUser: WARDEN.user, loginPass: WARDEN.pass });
    assert.match(ok[0], /^warden_session=/);
    assert.match(sessionCsrf(svc.id), /^[0-9a-f]{64}$/);
  } finally { await fake.close(); }
});

// ---------- the whole server ----------
let admin; let plain; let dPort; let kPort;
const svcOf = async (cookie, id) => (await api('/api/bootstrap', { cookie })).d.services.find((s) => s.id === id);

test('server: both are programs after the migration, and it is only done once', async () => {
  const s = await api('/api/auth/setup', { method: 'POST', body: { username: 'admin', password: 'hemmelig1', name: 'Admin' } });
  assert.equal(s.r.status, 200, log);
  admin = cookieOf(s.r);
  const u = await api('/api/users', { method: 'POST', cookie: admin, body: { username: 'uden', password: 'hemmelig1', role: 'user', groups: ['huset'], rights: { control: false, autologin: false } } });
  assert.equal(u.r.status, 200);
  plain = cookieOf((await api('/api/auth/login', { method: 'POST', body: { username: 'uden', password: 'hemmelig1' } })).r);

  const d = await svcOf(admin, 'dantherm'); const k = await svcOf(admin, 'kiosk');
  assert.deepEqual([d.name, d.loginType, d.navLink, d.autoLogin, d.embed], ['Dantherm', 'dantherm', true, true, true]);
  assert.deepEqual([k.name, k.loginType, k.navLink, k.autoLogin, k.embed], ['Kiosk Warden', 'warden', true, true, true]);
  assert.equal(d.icon, 'dantherm.svg'); assert.equal(k.icon, 'kiosk.svg');
  dPort = d.openPort; kPort = k.openPort;
  assert.ok(dPort && kPort && dPort !== kPort);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'migrations.json'), 'utf8')), { apps178: true });
});

test('server: Dantherm opens logged in and may be framed by Kontrolrum', async () => {
  const r = await call(dPort, { headers: { cookie: admin } });
  assert.equal(r.status, 200);
  assert.match(r.text, /Ventilation/);
  assert.equal(r.headers['x-frame-options'], undefined);
  assert.equal(r.headers['content-security-policy'], `frame-ancestors http://kontrolrum.local http://kontrolrum.local:${PORT}`);
  assert.equal(r.headers['set-cookie'], undefined, 'the session stays on the server');
  assert.deepEqual(dantherm.state.remember.slice(-1), [true]);
  assert.equal((await call(dPort)).status, 401, 'never without a Kontrolrum login');
});

test('server: an expired Dantherm session is renewed without the page noticing', async () => {
  const logins = dantherm.state.logins;
  dantherm.expireAll();
  const r = await call(dPort, { path: '/api/state', headers: { cookie: admin } });
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(r.text), { level: 2 });
  assert.equal(dantherm.state.logins, logins + 1);
  dantherm.expireAll();
  const page = await call(dPort, { headers: { cookie: admin } });
  assert.match(page.text, /Ventilation/);
});

test('server: an open Dantherm page keeps working with its old CSRF token; other pages do not', async () => {
  const old = JSON.parse((await call(dPort, { path: '/api/auth/status', headers: { cookie: admin } })).text).csrf;
  dantherm.expireAll();
  const post = (headers) => call(dPort, { method: 'POST', path: '/api/mode', body: '{"mode":"auto"}', headers: { cookie: admin, 'content-type': 'application/json', 'x-csrf-token': old, ...headers } });
  const own = await post({ origin: `http://kontrolrum.local:${dPort}` });
  assert.equal(own.status, 200, own.text);
  assert.deepEqual(dantherm.state.posts.at(-1), { path: '/api/mode', body: '{"mode":"auto"}' });
  const count = dantherm.state.posts.length;
  assert.equal((await post({ origin: 'http://kontrolrum.local:8499' })).status, 403, 'another app on the same host');
  assert.equal((await post({})).status, 403, 'no Origin');
  assert.equal(dantherm.state.posts.length, count);
});

test('server: "Log ud" in Dantherm ends up back in the app', async () => {
  const csrf = JSON.parse((await call(dPort, { path: '/api/auth/status', headers: { cookie: admin } })).text).csrf;
  const out = await call(dPort, { method: 'POST', path: '/api/auth/logout', body: '{}', headers: { cookie: admin, 'content-type': 'application/json', 'x-csrf-token': csrf, origin: `http://kontrolrum.local:${dPort}` } });
  assert.equal(out.status, 200);
  const login = await call(dPort, { path: '/login', headers: { cookie: admin, accept: 'text/html' } });
  assert.equal(login.status, 302);
  assert.equal(login.headers.location, '/');
  assert.match((await call(dPort, { headers: { cookie: admin } })).text, /Ventilation/);
});

test('server: Kiosk Warden opens logged in, framable, and renews an expired session', async () => {
  const r = await call(kPort, { headers: { cookie: admin } });
  assert.equal(r.status, 200);
  assert.match(r.text, /Kontrolpanel/);
  assert.equal(r.headers['x-frame-options'], undefined);
  assert.equal(r.headers['content-security-policy'], `frame-ancestors 'self' http://kontrolrum.local http://kontrolrum.local:${PORT}`);
  assert.equal(r.headers['referrer-policy'], 'same-origin');
  assert.equal(r.headers['set-cookie'], undefined);
  warden.expireAll();
  const again = await call(kPort, { path: '/api/telemetry', headers: { cookie: admin } });
  assert.deepEqual(JSON.parse(again.text), { cpu: 3 });
  const next = await call(kPort, { path: '/login?next=%2Fvnc', headers: { cookie: admin } });
  assert.deepEqual([next.status, next.headers.location], [302, '/vnc']);
});

test('server: a Warden form from a page with an old token still works; a foreign page is refused', async () => {
  const old = (await call(kPort, { headers: { cookie: admin } })).text.match(/name="csrf_token" value="([^"]+)"/)[1];
  warden.expireAll();
  await call(kPort, { headers: { cookie: admin } }); // a new login: the token above is now out of date
  const post = (headers) => call(kPort, { method: 'POST', path: '/action', body: `csrf_token=${old}&action=wake`, headers: { cookie: admin, 'content-type': 'application/x-www-form-urlencoded', ...headers } });
  const own = await post({ origin: `http://kontrolrum.local:${kPort}` });
  assert.equal(own.status, 303, own.text);
  assert.deepEqual(warden.state.posts.at(-1), { path: '/action', action: 'wake' });
  const count = warden.state.posts.length;
  assert.equal((await post({ origin: 'http://kontrolrum.local:8499' })).status, 403);
  assert.equal((await post({ origin: 'null' })).status, 403);
  assert.equal(warden.state.posts.length, count);
});

test('server: Fjernstyring runs through the app\'s own port, websocket included', async () => {
  const page = await call(kPort, { path: '/vnc', headers: { cookie: admin } });
  assert.match(page.text, /\/__kr_novnc\/vnc\.html/);
  assert.doesNotMatch(page.text, new RegExp(`const port = ${warden.state.novncPort}`));
  const vnc = await call(kPort, { path: '/__kr_novnc/vnc.html', headers: { cookie: admin } });
  assert.equal(vnc.status, 200);
  assert.match(vnc.text, /noVNC/);
  assert.equal(vnc.headers['content-security-policy'], `frame-ancestors 'self' http://kontrolrum.local http://kontrolrum.local:${PORT}`);
  assert.equal(warden.state.novncLast, '/vnc.html');
  assert.equal(await wsEcho(kPort, { url: '/__kr_novnc/websockify', cookie: admin }), 'ekko');
  assert.equal(warden.state.novncUpgrade.url, '/websockify');
  assert.equal(warden.state.novncUpgrade.protocol, 'binary');
  assert.doesNotMatch(warden.state.novncUpgrade.cookie, /kr_session/);
  assert.equal(await wsEcho(kPort, { url: '/__kr_novnc/websockify' }), 'lukket', 'never without a Kontrolrum login');
});

test('server: a user without the auto-login right gets the app\'s own login page and no noVNC', async () => {
  const s = await svcOf(plain, 'kiosk');
  assert.deepEqual([s.autoLogin, s.navLink], [false, false]);
  const r = await call(kPort, { headers: { cookie: plain } });
  assert.equal(r.status, 303);
  assert.match(r.headers.location, /^\/login/);
  const login = await call(kPort, { path: '/login', headers: { cookie: plain } });
  assert.equal(login.status, 200);
  assert.match(login.text, /Kiosk Warden login/);
  assert.notEqual((await call(kPort, { path: '/__kr_novnc/vnc.html', headers: { cookie: plain } })).text.includes('noVNC'), true);
  warden.state.novncUpgrade = null;
  await wsEcho(kPort, { url: '/__kr_novnc/websockify', cookie: plain });
  assert.equal(warden.state.novncUpgrade, null);
});

test('server: through the tunnel and in the apps (own name, https) both are framed and noVNC works', async () => {
  const open = await api('/api/open/kiosk', { cookie: admin });
  assert.equal(open.r.status, 302);
  const to = new URL(open.r.headers.get('location'));
  assert.equal(to.hostname, 'kr-kiosk.test.lan');
  const host = { host: to.hostname, 'x-forwarded-proto': 'https' };
  const enter = await call(PORT, { path: to.pathname + to.search, headers: host });
  assert.equal(enter.status, 302, enter.text);
  const appCookie = enter.headers['set-cookie'][0].split(';')[0];
  const page = await call(PORT, { headers: { ...host, cookie: appCookie } });
  assert.equal(page.status, 200);
  assert.match(page.text, /Kontrolpanel/);
  assert.equal(page.headers['content-security-policy'], "frame-ancestors 'self' https://kontrolrum.test.lan");
  const vnc = await call(PORT, { path: '/__kr_novnc/vnc.html', headers: { ...host, cookie: appCookie } });
  assert.equal(vnc.headers['content-security-policy'], "frame-ancestors 'self' https://kontrolrum.test.lan");
  assert.equal(await wsEcho(PORT, { url: '/__kr_novnc/websockify', cookie: appCookie, host: to.hostname }), 'ekko');
});

test('server: a wrong login is said once in words and not retried; the right one works at once', async () => {
  const failed = dantherm.state.failed;
  await api('/api/services/dantherm/secrets', { method: 'PUT', cookie: admin, body: { loginUser: DANTHERM.user, loginPass: 'forkert-kode' } });
  const s = await svcOf(admin, 'dantherm');
  assert.equal(s.loginStatus.ok, false);
  assert.match(s.loginStatus.error, /Login afvist/);
  for (let i = 0; i < 6; i++) assert.equal((await call(dPort, { headers: { cookie: admin } })).status, 302);
  const login = await call(dPort, { path: '/login', headers: { cookie: admin } });
  assert.equal(login.status, 200, 'the app\'s own login page: there is no session to go back to');
  assert.equal(dantherm.state.failed, failed + 1);
  await api('/api/services/dantherm/secrets', { method: 'PUT', cookie: admin, body: { loginUser: DANTHERM.user, loginPass: DANTHERM.pass } });
  assert.equal((await svcOf(admin, 'dantherm')).loginStatus.ok, true);
  assert.match((await call(dPort, { headers: { cookie: admin } })).text, /Ventilation/);
});

test('server: no stored login: the program is still there for the admin, and says what is missing', async () => {
  await api('/api/services/kiosk/secrets', { method: 'PUT', cookie: admin, body: { loginUser: '', loginPass: '' } });
  const s = await svcOf(admin, 'kiosk');
  assert.deepEqual([s.autoLogin, s.navLink, s.embed], [false, true, true]);
  assert.equal(s.loginStatus.missing, true);
  assert.match(s.loginStatus.error, /Intet login gemt/);
  assert.ok(s.openPort);
  assert.match((await call(kPort, { path: '/login', headers: { cookie: admin } })).text, /Kiosk Warden login/);
  assert.equal((await svcOf(plain, 'kiosk')).loginStatus, undefined, 'the reason is for administrators');
});
