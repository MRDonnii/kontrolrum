// The whole Kontrolrum server (temp DATA_DIR, no Home Assistant) with the fake Spamfilter: the "Vis i navigationen"
// field, who gets it, and the auto-login port opening the Spamfilter logged in.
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
const [PORT, P1, P2] = await freePorts(3);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-test-'));
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([
  { id: 'spamfilter', name: 'Spamfilter', group: 'server', url: fake.url, apiUrl: fake.url, adapter: 'spamfilter', icon: 'spamfilter.png', navLink: true, probe: 'server' },
  { id: 'andet', name: 'Andet', group: 'hjem', url: 'http://127.0.0.1:9/', probe: 'none' },
]));
// the public name and the apps' domain: this home's local setup (site.json)
fs.writeFileSync(path.join(dataDir, 'site.json'), JSON.stringify({ passkeyHosts: ['kontrolrum.example.com'], appDomain: 'example.com' }));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ spamfilter: { loginUser: FAKE.user, loginPass: FAKE.pass, haToken: FAKE.token } }), { mode: 0o600 });
const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
test.after(async () => { child.kill('SIGTERM'); await fake.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }

const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const json = async (url, opts = {}) => { const r = await fetch(`${base}${url}`, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined }); return { r, d: await r.json() }; };

let admin; let plain; let opener;
test('setup: an administrator and two ordinary users', async () => {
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

const sfFor = async (cookie) => (await json('/api/bootstrap', { headers: { cookie } })).d.services.find((s) => s.id === 'spamfilter');

test('navLink only for those who may auto-login, with the proxy port to open', async () => {
  const a = await sfFor(admin);
  assert.equal(a.loginType, 'spamfilter');
  assert.equal(a.autoLogin, true);
  assert.equal(a.navLink, true);
  assert.equal(a.navLinkSet, true);
  assert.ok([P1, P2].includes(a.openPort), 'own auto-login port');
  assert.ok(!JSON.stringify(a).includes(FAKE.pass) && !JSON.stringify(a).includes(FAKE.token), 'no secrets to the browser');
  const u = await sfFor(plain);
  assert.equal(u.autoLogin, false);
  assert.equal(u.navLink, false);
  assert.equal(u.navLinkSet, undefined);
  assert.ok(u.openPort, 'the port opens the app, just not with the stored login');
  assert.equal(u.proxyPath, undefined);
  const m = await sfFor(opener);
  assert.equal(m.navLink, true);
});

test('the port opens the whole Spamfilter, logged in only for the right users', async () => {
  const a = await sfFor(admin);
  const port = `http://127.0.0.1:${a.openPort}`;
  let r = await fetch(`${port}/`, { headers: { cookie: admin }, redirect: 'manual' });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Logget ind som/);
  r = await fetch(`${port}/`, { headers: { cookie: opener }, redirect: 'manual' });
  assert.equal(r.status, 200);
  r = await fetch(`${port}/`, { headers: { cookie: plain }, redirect: 'manual' });
  assert.doesNotMatch(await r.text(), /Logget ind som/, 'no auto-login right: the app\'s own login page');
  r = await fetch(`${port}/`, { redirect: 'manual' });
  assert.equal(r.status, 401);
});

test('the adapter fills in the card', async () => {
  for (let i = 0; i < 40; i++) {
    const a = await sfFor(admin);
    if (a.adapterResult) { assert.equal(a.adapterResult.ok, true, JSON.stringify(a.adapterResult)); assert.equal(a.adapterResult.data.metrics[0].label, 'Spam i dag'); return; }
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail('no adapter result');
});

test('a proxied app may not register its service worker on Kontrolrum itself', async () => {
  // Kontrolrum has its own service worker (the iPhone app); a proxied app asking for /sw.js gets that one, never its own.
  const r = await fetch(`${base}/sw.js`, { headers: { cookie: `${admin}; kr_open=spamfilter`, 'service-worker': 'script' } });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Kontrolrum service worker/);
});

test('the editor can turn navLink off and on again', async () => {
  const a = await sfFor(admin);
  const body = { name: a.name, group: a.group, url: a.url, apiUrl: a.apiUrl, adapter: a.adapter, icon: a.icon, navLink: false };
  let r = await json('/api/services/spamfilter', { method: 'PUT', headers: { cookie: admin }, body });
  assert.equal(r.r.status, 200);
  assert.equal(r.d.navLink, false);
  assert.equal(r.d.navLinkSet, false);
  assert.ok(!('navLink' in JSON.parse(fs.readFileSync(path.join(dataDir, 'services.json'), 'utf8')).find((s) => s.id === 'spamfilter')));
  r = await json('/api/services/spamfilter', { method: 'PUT', headers: { cookie: admin }, body: { ...body, navLink: true } });
  assert.equal(r.d.navLink, true);
  // Only administrators can change it.
  r = await json('/api/services/spamfilter', { method: 'PUT', headers: { cookie: opener }, body: { ...body, navLink: false } });
  assert.equal(r.r.status, 403);
});

test('updates: administrators only, and nothing is started without Home Assistant', async () => {
  let r = await json('/api/updates', { headers: { cookie: admin } });
  assert.equal(r.r.status, 200);
  assert.equal(r.d.ready, false); assert.deepEqual(r.d.items, []); assert.equal(r.d.job, null);
  assert.equal((await json('/api/bootstrap', { headers: { cookie: admin } })).d.updates.ready, false);
  assert.equal((await json('/api/bootstrap', { headers: { cookie: opener } })).d.updates, null);
  for (const [url, method] of [['/api/updates', 'GET'], ['/api/updates/install', 'POST'], ['/api/updates/stop', 'POST'], ['/api/updates/restart-ha', 'POST']]) {
    r = await json(url, { method, headers: { cookie: opener }, body: method === 'POST' ? { all: true } : undefined });
    assert.equal(r.r.status, 403, url);
  }
  r = await json('/api/updates/install', { method: 'POST', headers: { cookie: admin }, body: { all: true } });
  assert.ok(r.r.status >= 400 && r.d.error, JSON.stringify(r.d));
  r = await json('/api/updates/install', { method: 'POST', headers: { cookie: admin }, body: { ids: ['update.x; drop'] } });
  assert.match(r.d.error, /Vælg/);
});

test('music player endpoints: login required, no right to control for ordinary users, nothing goes out without Home Assistant', async () => {
  let r = await json('/api/music/ws', { method: 'POST', body: { msg: { type: 'config_entries/get', domain: 'music_assistant' } } });
  assert.equal(r.r.status, 401);
  r = await json('/api/music/hass', { headers: { cookie: plain } });
  assert.equal(r.r.status, 200, JSON.stringify(r.d));
  assert.equal(r.d.control, false);
  r = await json('/api/music/hass', { headers: { cookie: admin } });
  assert.equal(r.r.status, 200);
  assert.deepEqual(r.d.players, []); assert.deepEqual(r.d.services, []); assert.equal(r.d.control, true);
  r = await json('/api/music/ws', { method: 'POST', headers: { cookie: admin }, body: { msg: { type: 'call_service', domain: 'media_player', service: 'media_pause', target: { entity_id: 'media_player.x' } } } });
  assert.equal(r.r.status, 503);
});

// Through the tunnel every home-network app has its own name (kr-<id>.example.com), opened with a one-time ticket.
const hostGet = (host, pathname, headers = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path: pathname, headers: { host, ...headers } }, (res) => {
    let body = ''; res.setEncoding('utf8'); res.on('data', (c) => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
  });
  req.on('error', reject); req.end();
});
const ticketFor = async (cookie, id, next) => {
  const r = await fetch(`${base}/api/open/${id}${next ? `?next=${encodeURIComponent(next)}` : ''}`, { headers: { cookie }, redirect: 'manual' });
  return r;
};

test('an app on its own name: ticket, own cookie, logged in, and nothing without Kontrolrum', async () => {
  const sf = await sfFor(opener);
  assert.equal(sf.hostOpen, true);
  let r = await ticketFor(opener, 'spamfilter');
  assert.equal(r.status, 302);
  const loc = new URL(r.headers.get('location'));
  assert.equal(loc.origin, 'https://kr-spamfilter.example.com');
  assert.equal(loc.pathname, '/__kr/enter');
  const host = loc.host;
  let h = await hostGet('kr-andet.example.com', loc.pathname + loc.search);
  assert.equal(h.status, 403, 'a ticket only works for its own app');
  h = await hostGet(host, loc.pathname + loc.search);
  assert.equal(h.status, 403, 'and only once');

  const t2 = new URL((await ticketFor(opener, 'spamfilter', '/x?y=1')).headers.get('location'));
  assert.equal(t2.searchParams.get('next'), '/x?y=1');
  const t3 = new URL((await ticketFor(opener, 'spamfilter', '//evil.example/')).headers.get('location'));
  assert.equal(t3.searchParams.get('next'), '/', 'no way out to another site');
  h = await hostGet(host, t3.pathname + t3.search);
  assert.equal(h.status, 302);
  assert.equal(h.headers.location, '/');
  const app = String(h.headers['set-cookie']).split(';')[0];
  assert.match(app, /^kr_app=/);
  assert.match(String(h.headers['set-cookie']), /HttpOnly; Secure/);

  h = await hostGet(host, '/', { cookie: app });
  assert.equal(h.status, 200);
  assert.match(h.body, /Logget ind som/);
  h = await hostGet('kr-andet.example.com', '/', { cookie: app, accept: 'text/html' });
  assert.equal(h.status, 302, 'the cookie belongs to one app only');
  h = await hostGet(host, '/', { accept: 'text/html' });
  assert.equal(h.status, 302);
  assert.equal(h.headers.location, 'https://kontrolrum.example.com/api/open/spamfilter?next=%2F');
  h = await hostGet(host, '/api/x');
  assert.equal(h.status, 401);
  h = await hostGet('ukendt.example.com', '/');
  assert.equal(h.status, 404);
  h = await hostGet('kr-findes-ikke.example.com', '/');
  assert.equal(h.status, 404);
  r = await fetch(`${base}/api/open/spamfilter`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/', 'not logged in: Kontrolrum login first');
});

test('an app on its own name: no stored login without the right, and Log ud ends it', async () => {
  // "uden" sees the Spamfilter but may not use its auto-login: the app opens, but on its own login page.
  let loc = new URL((await ticketFor(plain, 'spamfilter')).headers.get('location'));
  let h = await hostGet(loc.host, loc.pathname + loc.search);
  const pc = String(h.headers['set-cookie']).split(';')[0];
  h = await hostGet(loc.host, '/', { cookie: pc });
  assert.doesNotMatch(h.body, /Logget ind som/);

  const s = cookieOf((await json('/api/auth/login', { method: 'POST', body: { username: 'med', password: 'hemmelig1' } })).r);
  loc = new URL((await ticketFor(s, 'spamfilter')).headers.get('location'));
  h = await hostGet(loc.host, loc.pathname + loc.search);
  const app = String(h.headers['set-cookie']).split(';')[0];
  assert.equal((await hostGet(loc.host, '/', { cookie: app })).status, 200);
  await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { cookie: s } });
  assert.equal((await hostGet(loc.host, '/', { cookie: app })).status, 401);
});

test('old entry points open the current design and preserve launch options', async () => {
  for (const p of ['/', '/index.html']) {
    const r = await fetch(`${base}${p}?kr_app=1`, { redirect: 'manual' });
    assert.equal(r.status, 302, p);
    assert.equal(r.headers.get('location'), '/ny/?kr_app=1');
    assert.equal(r.headers.get('cache-control'), 'no-store');
  }
  const html = await (await fetch(`${base}/`)).text();
  assert.match(html, /data-design="ny"/);
  assert.doesNotMatch(html, /kr-design|designBtn|design-atelier/);
  assert.equal((await fetch(`${base}/design-atelier.css`)).status, 404);
  for (const p of ['/app.js', '/ny/js/cg.js', '/ny/js/nav.js', '/ny/js/overlays.js', '/ny/js/palette.js']) {
    const js = await (await fetch(`${base}${p}`)).text();
    assert.doesNotMatch(js, /kr-design|toggle-design|Klassisk design/, p);
  }
  assert.equal((await fetch(`${base}/fonts/InstrumentSerif-Regular.woff2`)).status, 200);
});

test('the new design at /ny/: the page, its styles and scripts are served, and it has every element the engine binds', async () => {
  const pub = (f) => fs.readFileSync(path.join(ROOT, 'public', f), 'utf8');
  for (const p of ['/ny/', '/ny']) {
    const r = await fetch(`${base}${p}`);
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get('content-type'), /text\/html/);
    const html = await r.text();
    assert.match(html, /<html lang="da" data-theme="dark" data-design="ny">/);
    assert.match(html, /<script type="module" src="\/ny\/js\/cg\.js"><\/script>/);
    for (const part of ['class="cg-bar"', 'id="cgNav"', 'id="tabBar"', 'id="navScrim" data-navclose', 'data-panel="huset"', 'data-panel="tjenester"', 'data-panel="drift"', 'data-panel="konto"', 'data-panel="palette"']) assert.ok(html.includes(part), `shell part missing: ${part}`);
    assert.ok(!html.includes('/styles.css'), 'the classic stylesheet is not loaded by the new page');
  }
  // Every id of the classic page exists in the new one (as a real element or as a hidden stub), so app.js never meets null.
  const ids = (html) => new Set([...html.matchAll(/\sid="([\w-]+)"/g)].map((m) => m[1]));
  const ny = ids(pub('ny/index.html'));
  for (const id of ids(pub('index.html'))) if (id !== 'designBtn') assert.ok(ny.has(id), `#${id} is missing in /ny/`);
  for (const f of ['base', 'shell', 'home', 'services', 'tools-house', 'tools-ops', 'overlays']) {
    const r = await fetch(`${base}/ny/css/${f}.css`);
    assert.equal(r.status, 200, `${f}.css`);
    assert.match(r.headers.get('content-type'), /text\/css/);
    assert.ok(pub('ny/index.html').includes(`/ny/css/${f}.css`), `${f}.css is linked`);
  }
  for (const f of ['cg', 'nav', 'home', 'services', 'tools-house', 'tools-ops', 'palette']) {
    const r = await fetch(`${base}/ny/js/${f}.js`);
    assert.equal(r.status, 200, `${f}.js`);
    assert.match(r.headers.get('content-type'), /javascript/);
  }
  assert.equal((await fetch(`${base}/ny/manifest.webmanifest`)).status, 200);
  // The service worker pre-caches the /ny/ files (sw.js SHELL_NY); every one must exist, or its install fails as a whole.
  const swSrc = pub('sw.js'); const list = swSrc.slice(swSrc.indexOf('const SHELL_NY'), swSrc.indexOf('const TIMEOUT'));
  const cssL = /\['base'[^\]]*\]/.exec(list)[0]; const jsL = /\['cg'[^\]]*\]/.exec(list)[0];
  const swFiles = ['/ny/', '/ny/manifest.webmanifest', ...JSON.parse(cssL.replace(/'/g, '"')).map((f) => `/ny/css/${f}.css`), ...JSON.parse(jsL.replace(/'/g, '"')).map((f) => `/ny/js/${f}.js`)];
  for (const f of swFiles) assert.equal((await fetch(`${base}${f}`)).status, 200, `sw.js pre-caches ${f}`);
  const jsDir = fs.readdirSync(path.join(ROOT, 'public', 'ny', 'js')).filter((f) => f.endsWith('.js'));
  for (const f of jsDir) assert.ok(swFiles.includes(`/ny/js/${f}`), `sw.js SHELL_NY lists /ny/js/${f}`);
  // The shared engine's hooks are only ever `if (X.name) …`.
  const app = pub('app.js');
  assert.match(app, /^export const X = \{\};$/m);
  for (const line of app.split('\n')) {
    if (/(^|[^\w$.])X\.\w/.test(line) && !/^\s*\/\//.test(line)) assert.match(line, /if \(X\.\w+( && X\.\w+\(\w*\))?\)/, `unguarded hook: ${line.trim().slice(0, 90)}`);
  }
});
