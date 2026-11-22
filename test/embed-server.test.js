// The whole Kontrolrum server (temp DATA_DIR, no Home Assistant) with the fake Spamfilter: the "embed" field
// ("Vis inde i Kontrolrum", the default since 1.40.0), who gets it, and the ports' framing headers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startFakeSpamfilter, FAKE } from './fake-spamfilter.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '0.0.0.0', () => s.close(() => resolve(true))); });
async function freePorts(n) {
  for (let tries = 0; tries < 50; tries++) {
    const base = 20000 + Math.floor(Math.random() * 30000);
    const ports = Array.from({ length: n }, (_, i) => base + i);
    if ((await Promise.all(ports.map(free))).every(Boolean)) return ports;
  }
  throw new Error('Ingen ledige porte');
}

const fake = await startFakeSpamfilter();
const [PORT, P1, , P3] = await freePorts(4);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-embed-'));
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([
  { id: 'spamfilter', name: 'Spamfilter', group: 'server', url: fake.url, apiUrl: fake.url, adapter: 'spamfilter', icon: 'spamfilter.png', embed: true, probe: 'none' },
  // The same app switched to "new tab": its port must stay exactly as in 1.21.0.
  { id: 'andet-sf', name: 'Andet Spamfilter', group: 'server', url: fake.url, adapter: 'spamfilter', navLink: true, embed: false, probe: 'none' },
]));
// Kontrolrum's own addresses on the home network: the local setup (site.json), as on a real install
fs.writeFileSync(path.join(dataDir, 'site.json'), JSON.stringify({ embed: { frameOrigins: ['http://kontrolrum.local', 'http://192.168.1.28', 'http://192.168.1.10:8470'] } }));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ spamfilter: { loginUser: FAKE.user, loginPass: FAKE.pass }, 'andet-sf': { loginUser: FAKE.user, loginPass: FAKE.pass } }), { mode: 0o600 });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P3}`, EXTRA_PORTS: '', FRAME_ORIGINS: 'http://127.0.0.1:1234, http://kontrolrum.test' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
test.after(async () => { child.kill('SIGTERM'); await fake.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }

const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const json = async (url, opts = {}) => { const r = await fetch(`${base}${url}`, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined }); return { r, d: await r.json() }; };
// GET on a proxy port with any Host header (fetch can't set Host).
const portGet = (port, { host, cookie, path: p = '/' } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path: p, headers: { ...(host ? { host } : {}), ...(cookie ? { cookie } : {}) } }, (res) => {
    let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
  });
  req.on('error', reject); req.end();
});

let admin; let plain; let opener;
test('setup: an administrator, a user without auto-login and one with', async () => {
  const s = await json('/api/auth/setup', { method: 'POST', body: { username: 'admin', password: 'hemmelig1', name: 'Admin' } });
  assert.equal(s.r.status, 200, log);
  admin = cookieOf(s.r);
  for (const [username, autologin] of [['uden', false], ['med', true]]) {
    const u = await json('/api/users', { method: 'POST', headers: { cookie: admin }, body: { username, password: 'hemmelig1', role: 'user', groups: ['server'], rights: { control: false, autologin } } });
    assert.equal(u.r.status, 200);
  }
  plain = cookieOf((await json('/api/auth/login', { method: 'POST', body: { username: 'uden', password: 'hemmelig1' } })).r);
  opener = cookieOf((await json('/api/auth/login', { method: 'POST', body: { username: 'med', password: 'hemmelig1' } })).r);
});

const svcFor = async (cookie, id = 'spamfilter') => (await json('/api/bootstrap', { headers: { cookie } })).d.services.find((s) => s.id === id);

test('embed for everyone who sees the app; the old embed: true became the navigation entry', async () => {
  const a = await svcFor(admin);
  assert.equal(a.embed, true);
  assert.equal(a.embedSet, true);
  assert.equal(a.navLink, true);
  assert.equal(a.navLinkSet, true, 'migrated from embed: true');
  const stored = JSON.parse(fs.readFileSync(path.join(dataDir, 'services.json'), 'utf8')).find((s) => s.id === 'spamfilter');
  assert.equal(stored.embed, undefined);
  assert.equal(stored.navLink, true);
  assert.ok(a.openPort >= P1 && a.openPort <= P3);
  const m = await svcFor(opener);
  assert.equal(m.embed, true);
  assert.equal(m.embedSet, undefined, 'the stored choice is for administrators');
  const u = await svcFor(plain);
  assert.equal(u.embed, true, 'no auto-login right: still shown, on the app\'s own login page');
  assert.equal(u.navLink, false);
  assert.equal(u.autoLogin, false);
  assert.ok(u.openPort);
  const other = await svcFor(admin, 'andet-sf');
  assert.equal(other.embed, false);
  assert.equal(other.navLink, true);
});

test('the embed port: framable by Kontrolrum on the same host only, logged in, and it still refuses the wrong users', async () => {
  const port = (await svcFor(admin)).openPort;
  const cases = [
    ['127.0.0.1', `http://127.0.0.1:1234 http://127.0.0.1:${PORT}`],
    ['localhost', `http://localhost:${PORT}`],
    ['kontrolrum.local', `http://kontrolrum.local http://kontrolrum.local:${PORT}`],
    ['kontrolrum.test', `http://kontrolrum.test http://kontrolrum.test:${PORT}`],
    ['192.168.1.10', `http://192.168.1.10:8470 http://192.168.1.10:${PORT}`],
  ];
  for (const [h, fa] of cases) {
    const r = await portGet(port, { host: `${h}:${port}`, cookie: admin });
    assert.equal(r.status, 200, h);
    assert.match(r.text, /Logget ind som/);
    assert.equal(r.headers['x-frame-options'], undefined, h);
    assert.equal(r.headers['content-security-policy'], `default-src 'self'; frame-ancestors ${fa}; form-action 'self'`, h);
  }
  // Rights are checked on the port exactly as before.
  assert.equal((await portGet(port, { cookie: opener })).status, 200);
  const no = await portGet(port, { cookie: plain });
  assert.doesNotMatch(no.text || '', /Logget ind som/, 'no auto-login right: not logged in with the stored login');
  const out = await portGet(port, {});
  assert.equal(out.status, 401);
  assert.match(out.text, /target="_top"/, 'the login wall leads out of the iframe');
});

test('an app switched to new tab keeps its X-Frame-Options and CSP', async () => {
  const port = (await svcFor(admin, 'andet-sf')).openPort;
  const r = await portGet(port, { host: `kontrolrum.local:${port}`, cookie: admin });
  assert.equal(r.status, 200);
  assert.equal(r.headers['x-frame-options'], 'DENY');
  assert.equal(r.headers['content-security-policy'], "default-src 'self'; frame-ancestors 'none'; form-action 'self'");
});

test('Kontrolrum serves the panel code', async () => {
  const js = await fetch(`${base}/embed.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
  assert.match(await (await fetch(`${base}/`)).text(), /id="appView"/);
});

test('the editor can turn embed off and on again (administrators only)', async () => {
  const a = await svcFor(admin);
  const body = { name: a.name, group: a.group, url: a.url, apiUrl: a.apiUrl, adapter: a.adapter, icon: a.icon, embed: false };
  let r = await json('/api/services/spamfilter', { method: 'PUT', headers: { cookie: admin }, body });
  assert.equal(r.r.status, 200);
  assert.equal(r.d.embed, false);
  assert.equal(r.d.embedSet, false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'services.json'), 'utf8')).find((s) => s.id === 'spamfilter').embed, false);
  // Not embed any more: the port is an ordinary auto-login port again.
  const port = a.openPort;
  let p = await portGet(port, { cookie: admin });
  assert.equal(p.headers['x-frame-options'], 'DENY');
  r = await json('/api/services/spamfilter', { method: 'PUT', headers: { cookie: admin }, body: { ...body, embed: true } });
  assert.equal(r.d.embed, true);
  assert.ok(!('embed' in JSON.parse(fs.readFileSync(path.join(dataDir, 'services.json'), 'utf8')).find((s) => s.id === 'spamfilter')), 'on is the default');
  p = await portGet(port, { cookie: admin });
  assert.equal(p.headers['x-frame-options'], undefined);
  r = await json('/api/services/spamfilter', { method: 'PUT', headers: { cookie: opener }, body: { ...body, embed: false } });
  assert.equal(r.r.status, 403);
});
