// Indstillinger → Tjenester (1.101.0) against the whole server: the top menu's order saved in one go
// (PUT /api/services/nav-order), the colour of a service (a fixed palette), admin only – and no secret ever reaches the browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '0.0.0.0', () => s.close(() => resolve(true))); });
async function freePorts(n) {
  for (let tries = 0; tries < 50; tries++) {
    const b = 20000 + Math.floor(Math.random() * 30000);
    const ports = Array.from({ length: n }, (_, i) => b + i);
    if ((await Promise.all(ports.map(free))).every(Boolean)) return ports;
  }
  throw new Error('Ingen ledige porte');
}

const [PORT, P1, P2, DEAD] = await freePorts(4);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-tjen-'));
// Fake services on a port nothing listens on (no real app, no real data).
const url = `http://127.0.0.1:${DEAD}/`;
const svcs = [
  { id: 'pc', name: 'FleetDeck', group: 'server', url, loginType: 'fleetdeck', navLink: true, navLabel: 'PC', probe: 'none' },
  { id: 'spam', name: 'Spamfilter', group: 'server', url, loginType: 'spamfilter', navLink: true, probe: 'none' },
  { id: 'warden', name: 'Kiosk Warden', group: 'hjem', url, loginType: 'warden', navLink: true, order: 3, probe: 'none' },
  { id: 'sonarr', name: 'Sonarr', group: 'medier', url, loginType: 'servarr', probe: 'none' },
];
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify(svcs));
fs.writeFileSync(path.join(dataDir, 'migrations.json'), JSON.stringify({ apps178: true }));

const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '', KR_GITHUB_API: 'http://127.0.0.1:9' }, stdio: ['ignore', 'pipe', 'pipe'] });
test.after(async () => { const gone = new Promise((r) => child.once('exit', r)); child.kill('SIGTERM'); await gone; fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 }); });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
const json = async (p, opts = {}) => {
  const r = await fetch(`${base}${p}`, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const text = await r.text();
  let d = null; try { d = JSON.parse(text); } catch { /* not json */ }
  return { r, d, text };
};
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const admin = cookieOf((await json('/api/auth/setup', { method: 'POST', body: { username: 'admin', password: 'hemmelig1', name: 'Admin' } })).r);
await json('/api/users', { method: 'POST', headers: { cookie: admin }, body: { username: 'bruger', password: 'hemmelig1', role: 'user', groups: ['server', 'hjem', 'medier'] } });
const plain = cookieOf((await json('/api/auth/login', { method: 'POST', body: { username: 'bruger', password: 'hemmelig1' } })).r);
const svcOf = async (id, cookie = admin) => (await json('/api/bootstrap', { headers: { cookie } })).d.services.find((s) => s.id === id);

test('nav-order: admin only, checked, and saves the whole top menu at once', async () => {
  const put = (body, cookie = admin) => json('/api/services/nav-order', { method: 'PUT', headers: { cookie }, body });
  assert.equal((await put({ ids: ['warden', 'pc', 'spam'] }, plain)).r.status, 403);
  assert.equal((await put({ ids: ['warden', 'pc', 'spam'] }, '')).r.status, 401);
  assert.equal((await put({})).r.status, 400);
  assert.equal((await put({ ids: 'pc' })).r.status, 400);
  assert.equal((await put({ ids: [] })).r.status, 400);
  assert.equal((await put({ ids: [1, 2] })).r.status, 400);
  assert.equal((await put({ ids: ['pc', 'pc'] })).r.status, 400);
  assert.equal((await put({ ids: ['pc', 'nope'] })).r.status, 404);
  assert.equal((await put({ ids: ['pc', 'sonarr'] })).r.status, 400, 'not in the top menu');
  assert.equal((await svcOf('warden')).order, 3, 'a refused request changes nothing');
  const ok = await put({ ids: ['warden', 'pc', 'spam'] });
  assert.equal(ok.r.status, 200);
  assert.deepEqual(ok.d.order, [{ id: 'warden', order: 1000 }, { id: 'pc', order: 1001 }, { id: 'spam', order: 1002 }]);
  assert.equal((await svcOf('warden')).order, 1000);
  assert.equal((await svcOf('spam')).order, 1002);
  assert.equal((await svcOf('sonarr')).order, undefined, 'the others are untouched');
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'services.json'), 'utf8'));
  assert.equal(saved.find((s) => s.id === 'pc').order, 1001);
  assert.equal(saved.find((s) => s.id === 'pc').navLabel, 'PC');
});

test('colour: one of the palette, empty removes it, anything else is refused; admin only', async () => {
  const put = (body, cookie = admin) => json('/api/services/sonarr', { method: 'PUT', headers: { cookie }, body });
  assert.equal((await put({ color: 'orange' }, plain)).r.status, 403);
  const ok = await put({ color: 'orange' });
  assert.equal(ok.r.status, 200);
  assert.equal(ok.d.color, 'orange');
  for (const bad of ['#ff0000', 'red; background:url(x)', 'pink', 42]) assert.equal((await put({ color: bad })).r.status, 400, String(bad));
  assert.equal((await svcOf('sonarr')).color, 'orange');
  assert.equal((await svcOf('sonarr', plain)).color, 'orange', 'everyone sees the colour');
  const off = await put({ color: '' });
  assert.equal(off.r.status, 200);
  assert.equal('color' in off.d, false);
  const created = await json('/api/services', { method: 'POST', headers: { cookie: admin }, body: { name: 'Ny', group: 'hjem', url, color: 'teal', probe: 'none' } });
  assert.equal(created.r.status, 200);
  assert.equal(created.d.color, 'teal');
  assert.equal((await json('/api/services', { method: 'POST', headers: { cookie: admin }, body: { name: 'Ny2', group: 'hjem', url, color: 'gold' } })).r.status, 400);
});

test('the login and the SSO key stay on the server: only "set" marks and the login status reach the browser', async () => {
  const SECRET = { loginUser: 'demo-bruger-x1', loginPass: 'demo-kode-Z9q', ssoSecret: 'demo-sso-nøgle-7Hk' };
  const put = await json('/api/services/pc/secrets', { method: 'PUT', headers: { cookie: admin }, body: SECRET });
  assert.equal(put.r.status, 200);
  assert.deepEqual([...put.d.secretsSet].sort(), ['loginPass', 'loginUser', 'ssoSecret']);
  assert.ok(put.d.loginStatus && put.d.loginStatus.ok === false, 'the server tried to log in at once (nothing listens) and says so');
  assert.equal(put.d.loginType, 'fleetdeck');
  const leaks = (text) => Object.values(SECRET).filter((v) => text.includes(v));
  assert.deepEqual(leaks(put.text), []);
  for (const cookie of [admin, plain]) assert.deepEqual(leaks((await json('/api/bootstrap', { headers: { cookie } })).text), []);
  assert.deepEqual(leaks((await json('/api/services/nav-order', { method: 'PUT', headers: { cookie: admin }, body: { ids: ['pc', 'spam', 'warden'] } })).text), []);
  assert.deepEqual(leaks((await json('/api/services/pc', { method: 'PUT', headers: { cookie: admin }, body: { color: 'blue' } })).text), []);
  // a user who is not an administrator gets no "set" marks either
  assert.deepEqual((await svcOf('pc', plain)).secretsSet, []);
  assert.equal((await svcOf('pc', plain)).loginStatus, undefined);
  // and cannot store or remove a login
  assert.equal((await json('/api/services/pc/secrets', { method: 'PUT', headers: { cookie: plain }, body: { loginPass: '' } })).r.status, 403);
  // '' removes: the SSO key is gone, the rest stays
  const rm = await json('/api/services/pc/secrets', { method: 'PUT', headers: { cookie: admin }, body: { ssoSecret: '' } });
  assert.deepEqual([...rm.d.secretsSet].sort(), ['loginPass', 'loginUser']);
});

test('the page: the top menu sorts on order alone, FleetDeck has its SSO key, and "Tjenester" replaces "Tilføj tjeneste"', () => {
  const nav = fs.readFileSync(path.join(ROOT, 'public', 'ny', 'js', 'nav.js'), 'utf8');
  const sort = nav.match(/const pinnedAll = .*$/m)[0];
  assert.match(sort, /\(a\.order \?\? 999\) - \(b\.order \?\? 999\)/);
  assert.doesNotMatch(sort, /navLabel/);
  const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
  const sso = app.slice(app.indexOf('const SSO_KEY_APPS = {'), app.indexOf('};', app.indexOf('const SSO_KEY_APPS = {')));
  for (const k of ['fleetdeck', 'spamfilter', 'dantherm', 'warden']) assert.match(sso, new RegExp(`\\n  ${k}: \\{`), k);
  assert.match(sso, /Log ind fra Kontrolrum.*Lav SSO-nøgle/);
  // 1.103.0: the sections live in public/settings-menu.js (Tjenester › Tjenester draws the same panel)
  assert.match(fs.readFileSync(path.join(ROOT, 'public', 'settings-menu.js'), 'utf8'), /\{ id: 'tjenester', tab: 'services', label: 'Tjenester'/);
  assert.doesNotMatch(app, /\['add', 'Tilføj tjeneste'\]/);
  // the palette the page offers is the one the server takes
  const colors = [...app.matchAll(/\['(\w+)', '[^']+', '#[0-9a-f]{6}'\]/g)].map((m) => m[1]);
  const server = fs.readFileSync(path.join(ROOT, 'server', 'index.js'), 'utf8').match(/const SERVICE_COLORS = \[(.*)\];/)[1];
  assert.deepEqual(colors, [...server.matchAll(/'(\w+)'/g)].map((m) => m[1]));
});
