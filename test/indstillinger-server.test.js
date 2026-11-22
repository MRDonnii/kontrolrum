// Indstillinger (1.103.0) against the whole server: the Tjenester panel saves only what changed (null clears a field, so a
// cleared adapter or container really goes), API keys and the login go in one PUT and never come back, the split sections
// (Overblik, Kameraer, Energi og elpris, Bil og opladning, Rum og styring, Avanceret) each save only their own fields – and
// a user who is not an administrator can change none of it.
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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-indst-'));
// Made-up services on a port nothing listens on.
const url = `http://127.0.0.1:${DEAD}/`;
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([
  { id: 'sonarr', name: 'Sonarr', group: 'medier', url, adapter: 'sonarr', loginType: 'servarr', container: 'sonarr', kuma: 'sonarr', probe: 'none', haEntities: ['sensor.eksempel'] },
  { id: 'kort', name: 'Eksempel-kort', group: 'hjem', url, probe: 'none' },
]));
// this home's local setup: a filled-in example (the program itself ships only neutral defaults)
fs.copyFileSync(path.join(ROOT, 'test', 'fixtures', 'site-example.json'), path.join(dataDir, 'site.json'));
fs.writeFileSync(path.join(dataDir, 'migrations.json'), JSON.stringify({ apps178: true }));
// Made-up family houses (one on a port nothing listens on) and a container that went missing a while ago.
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ familyHa: { items: [{ id: 'own', name: 'Hjemme', own: true }, { id: 'hus-a', name: 'Hus A', place: 'Eksempelby', url: `http://127.0.0.1:${DEAD}` }] } }));
const NOW = Date.now();
fs.writeFileSync(path.join(dataDir, 'containers-known.json'), JSON.stringify({ 'eksempel-app': { first: NOW - 86400e3, seen: NOW - 3600e3, missing: NOW - 3000e3 } }));

const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '', KR_GITHUB_API: 'http://127.0.0.1:9' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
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
await json('/api/users', { method: 'POST', headers: { cookie: admin }, body: { username: 'bruger', password: 'hemmelig1', role: 'user', groups: ['medier', 'hjem'] } });
const plain = cookieOf((await json('/api/auth/login', { method: 'POST', body: { username: 'bruger', password: 'hemmelig1' } })).r);
const boot = async (cookie = admin) => (await json('/api/bootstrap', { headers: { cookie } }));
const svcOf = async (id, cookie = admin) => (await boot(cookie)).d.services.find((s) => s.id === id);

test('Tjenester › Måling: null clears a field, the rest of the service stays', async () => {
  const put = await json('/api/services/sonarr', { method: 'PUT', headers: { cookie: admin }, body: { container: null, kuma: null, haEntities: [], note: 'Serier' } });
  assert.equal(put.r.status, 200);
  const s = await svcOf('sonarr');
  assert.equal(s.container, undefined); assert.equal(s.kuma, undefined);
  assert.deepEqual(s.haEntities, []);
  assert.equal(s.note, 'Serier');
  assert.equal(s.adapter, 'sonarr'); assert.equal(s.loginType, 'servarr'); assert.equal(s.url, url);
  const disk = JSON.parse(fs.readFileSync(path.join(dataDir, 'services.json'), 'utf8')).find((x) => x.id === 'sonarr');
  assert.ok(!('container' in disk) && !('kuma' in disk), 'gone from services.json too');
  // the adapter can be taken off (and put back)
  await json('/api/services/sonarr', { method: 'PUT', headers: { cookie: admin }, body: { adapter: null } });
  assert.equal((await svcOf('sonarr')).adapter, undefined);
  await json('/api/services/sonarr', { method: 'PUT', headers: { cookie: admin }, body: { adapter: 'sonarr' } });
  assert.equal((await svcOf('sonarr')).adapter, 'sonarr');
  // name and group can never be cleared
  assert.equal((await json('/api/services/sonarr', { method: 'PUT', headers: { cookie: admin }, body: { name: null } })).r.status, 400);
  // monitoring: the switch in the panel's Visning (the tab Overvågning is gone)
  await json('/api/services/kort', { method: 'PUT', headers: { cookie: admin }, body: { monitor: false } });
  assert.equal((await svcOf('kort')).monitor, false);
  await json('/api/services/kort', { method: 'PUT', headers: { cookie: admin }, body: { monitor: true } });
  assert.notEqual((await svcOf('kort')).monitor, false);
  // a user who is not an administrator changes nothing
  assert.equal((await json('/api/services/sonarr', { method: 'PUT', headers: { cookie: plain }, body: { container: null } })).r.status, 403);
});

test('Tjenester › API-nøgler + Login in one save: only "gemt" marks come back, to administrators only', async () => {
  const SECRET = { apiKey: 'demo-api-noegle-Q7w', loginUser: 'demo-bruger-k2', loginPass: 'demo-kode-Lp4' };
  const put = await json('/api/services/sonarr/secrets', { method: 'PUT', headers: { cookie: admin }, body: SECRET });
  assert.equal(put.r.status, 200);
  assert.deepEqual([...put.d.secretsSet].sort(), ['apiKey', 'loginPass', 'loginUser']);
  const leaks = (text) => Object.values(SECRET).filter((v) => text.includes(v));
  assert.deepEqual(leaks(put.text), []);
  for (const cookie of [admin, plain]) assert.deepEqual(leaks((await boot(cookie)).text), []);
  assert.deepEqual((await svcOf('sonarr', plain)).secretsSet, []);
  // the adapter's field list (what the panel draws) has labels and hints, never a value
  const ad = (await boot()).d.adapters.find((a) => a.id === 'sonarr');
  assert.deepEqual(ad.fields.map((f) => f.key), ['apiKey']);
  assert.deepEqual(leaks(JSON.stringify((await boot()).d.adapters)), []);
  // "Fjern nøgler": the key goes, the login stays
  const rm = await json('/api/services/sonarr/secrets', { method: 'PUT', headers: { cookie: admin }, body: { apiKey: '' } });
  assert.deepEqual([...rm.d.secretsSet].sort(), ['loginPass', 'loginUser']);
  assert.ok(!log.includes(SECRET.apiKey) && !log.includes(SECRET.loginPass), 'never logged');
});

test('the split sections save only their own fields; the rest of overview, energy and leave stays', async () => {
  const before = (await json('/api/settings', { method: 'PUT', headers: { cookie: admin }, body: {} })).d;
  const groups = before.energy?.groups;
  // Energi og elpris
  let s = (await json('/api/settings', { method: 'PUT', headers: { cookie: admin }, body: { overview: { price: 'sensor.eksempel_pris', power: 'sensor.eksempel_effekt' }, energy: { house: 'sensor.eksempel_hus', houseMonth: 'sensor.eksempel_maaned' } } })).d;
  assert.equal(s.overview.price, 'sensor.eksempel_pris');
  assert.equal(s.overview.camFallback, before.overview.camFallback, 'Kameraer untouched');
  assert.equal(s.overview.weather, before.overview.weather, 'Overblik untouched');
  assert.equal(s.energy.house, 'sensor.eksempel_hus');
  assert.deepEqual(s.energy.groups, groups, 'the Energi page\'s groups stay');
  // Kameraer
  s = (await json('/api/settings', { method: 'PUT', headers: { cookie: admin }, body: { overview: { camFallback: 'eksempel', vehicleCams: ['eksempel'] } } })).d;
  assert.equal(s.overview.price, 'sensor.eksempel_pris', 'Energi og elpris untouched');
  assert.deepEqual(s.overview.vehicleCams, ['eksempel']);
  // Rum og styring, Avanceret
  s = (await json('/api/settings', { method: 'PUT', headers: { cookie: admin }, body: { leave: { exclude: '^light\\.eksempel$' }, probeIntervalSec: 90, adapterIntervalSec: 120 } })).d;
  assert.equal(s.leave.exclude, '^light\\.eksempel$');
  assert.equal(s.probeIntervalSec, 90); assert.equal(s.adapterIntervalSec, 120);
  // Spørg huset (System)
  s = (await json('/api/settings', { method: 'PUT', headers: { cookie: admin }, body: { ask: { model: 'eksempel:1b' } } })).d;
  assert.equal(s.ask.model, 'eksempel:1b');
  // a user who is not an administrator
  assert.equal((await json('/api/settings', { method: 'PUT', headers: { cookie: plain }, body: { overview: { price: 'x' } } })).r.status, 403);
});

test('PUT /api/settings checks every field: unknown fields and wrong types are refused, nothing is saved', async () => {
  const disk = () => fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8');
  const before = disk();
  for (const [body, re] of [
    [{ hemmelig: true }, /hemmelig: ukendt indstilling/],
    [{ health: { unraidUrl: 'http://192.168.1.10', ukendt: 1 } }, /health: ukendt felt "ukendt"/],
    [{ probeIntervalSec: 'tres' }, /probeIntervalSec: skal være et tal/],
    [{ probeIntervalSec: 2 }, /mellem 15 og 3600/],
    [{ cloudflare: { errorRate: { warnPct: 500 } } }, /cloudflare\.errorRate\.warnPct/],
    [{ music: { defaultPlayer: 'sensor.ikke_en_hoejttaler' } }, /media_player/],
    [{ passkeyHosts: ['ikke et navn'] }, /værtsnavn/],
    [{ embed: { frameOrigins: ['ftp://x'] } }, /embed\.frameOrigins/],
    [{ familyHa: { items: [{ id: 'hus-a', name: 'Hus A', token: 'eyJ.demo' }] } }, /ukendt felt "token"/],
    // one bad field stops the whole save, also the good fields next to it
    [{ title: 'Nyt navn', home: { hideAreas: 'ikke en liste' } }, /home\.hideAreas: skal være en liste/],
  ]) {
    const r = await json('/api/settings', { method: 'PUT', headers: { cookie: admin }, body });
    assert.equal(r.r.status, 400, JSON.stringify(body));
    assert.match(r.d.error, re);
  }
  assert.equal(disk(), before, 'settings.json untouched');
  assert.notEqual((await boot()).d.settings.title, 'Nyt navn');
  // a user who is not an administrator changes none of the new ones either
  for (const body of [{ heat: null }, { health: { scrubDays: 10 } }, { passkeyHosts: ['x.example.com'] }, { music: { defaultPlayer: '' } }, { familyHa: { items: [] } }]) {
    assert.equal((await json('/api/settings', { method: 'PUT', headers: { cookie: plain }, body })).r.status, 403, JSON.stringify(body));
  }
});

test('the settings that only lived in settings.json are saved from their screens and can go back to the default', async () => {
  const put = async (body) => { const r = await json('/api/settings', { method: 'PUT', headers: { cookie: admin }, body }); assert.equal(r.r.status, 200, r.text); return r.d; };
  let s = await put({
    home: { name: 'Eksempelhus', hideAreas: ['Lys grupper', 'Teknik'] }, music: { defaultPlayer: 'media_player.eksempel_stue' },
    priceCard: { url: '/local/eksempel/kort.js', entities: ['sensor.eksempel_pris'], config: { type: 'custom:eksempel-kort', days: false } },
    energy: { groups: [{ title: 'Husstanden', items: [{ name: 'Strøm', icon: 'bolt', month: 'sensor.eksempel_maaned' }] }] },
    overview: { camWhen: { printer: [{ entity: 'sensor.eksempel_status', states: ['running'] }] } },
    heat: { rooms: ['climate.eksempel_stue'] },
    health: { unraidUrl: 'http://192.168.1.50', scrubDays: 30, backups: ['kopia'] },
    cloudflare: { pollMin: 10, errorRate: { warnPct: 7.5 }, ignoreHosts: ['test.example.com'] },
    backups: { dir: '/backup', items: [{ id: 'eksempel', name: 'Eksempel-backup', status: '.eksempel.json', warnH: 30, critH: 72 }] },
    widget: { homeUrl: 'http://192.168.1.20:8080', outsideUrl: '' }, passkeyHosts: ['kontrolrum.example.com'], appDomain: 'example.com',
    probeIntervalSec: 120,
  });
  assert.equal(s.home.name, 'Eksempelhus'); assert.deepEqual(s.home.hideAreas, ['Lys grupper', 'Teknik']);
  assert.ok(s.home.skipPower, 'the local setup\'s other home fields stay');
  assert.equal(s.music.defaultPlayer, 'media_player.eksempel_stue');
  assert.equal(s.priceCard.url, '/local/eksempel/kort.js');
  assert.equal(s.energy.groups.length, 1); assert.ok(s.energy.house, 'the house sensor stays');
  assert.deepEqual(Object.keys(s.overview.camWhen), ['printer']); assert.ok(s.overview.price, 'Energi og elpris untouched');
  assert.deepEqual(s.heat.rooms, ['climate.eksempel_stue']); assert.ok(s.heat.vent, 'the rest of Varme stays');
  assert.equal(s.health.scrubDays, 30); assert.ok(s.health.kioskUrl);
  assert.equal(s.cloudflare.errorRate.warnPct, 7.5); assert.equal(typeof s.cloudflare.errorRate.critPct, 'number', 'nested fields merge');
  assert.equal(s.appDomain, 'example.com'); assert.equal(s.probeIntervalSec, 120);
  const disk = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
  assert.equal(disk.health.scrubDays, 30); assert.equal(disk.music.defaultPlayer, 'media_player.eksempel_stue');
  // "Nulstil til standard": null for a block or a field
  s = await put({ heat: null, health: null, cloudflare: { errorRate: null }, home: null, probeIntervalSec: null, energy: { groups: null } });
  assert.notDeepEqual(s.heat.rooms, ['climate.eksempel_stue']);
  assert.notEqual(s.health.scrubDays, 30);
  assert.notEqual(s.cloudflare.errorRate.warnPct, 7.5); assert.equal(s.cloudflare.pollMin, 10, 'only the errorRate went back');
  // back to the installation's defaults: DEFAULT_SETTINGS with the local setup (site.json) over it
  assert.equal(s.home.name, ''); assert.equal(s.home.hideAreas, undefined); assert.equal(s.probeIntervalSec, 60);
  assert.ok(s.energy.groups.length > 1);
  await put({ passkeyHosts: null, appDomain: null, widget: null, priceCard: null, overview: { camWhen: null }, music: null, backups: null, cloudflare: null });
});

test('Familiens HA in Indstillinger: tokens show only as "gemt", ignored warnings and forgotten containers can be undone', async () => {
  const TOKEN = 'eyJ.demo-familie-token.Zx9';
  const view = async (cookie = admin) => json('/api/x/familyha/settings', { headers: { cookie } });
  let v = await view();
  assert.equal(v.r.status, 200);
  assert.deepEqual(v.d.items.map((h) => [h.id, h.hasToken]), [['own', true], ['hus-a', false]]);
  assert.equal((await json('/api/x/familyha/token', { method: 'POST', headers: { cookie: admin }, body: { id: 'hus-a', token: TOKEN } })).r.status, 200);
  v = await view();
  const a = v.d.items.find((h) => h.id === 'hus-a');
  assert.equal(a.hasToken, true); assert.equal(typeof a.tokenAt, 'number');
  assert.ok(!v.text.includes(TOKEN), 'the token never goes back');
  for (const cookie of [admin, plain]) assert.ok(!(await boot(cookie)).text.includes(TOKEN));
  assert.ok(!(await json('/api/x/familyha', { headers: { cookie: admin } })).text.includes(TOKEN));
  assert.equal((await view(plain)).r.status, 403);
  // ignored warnings: listed with the house, and "Fortryd"
  await json('/api/x/familyha/ignore', { method: 'POST', headers: { cookie: admin }, body: { id: 'hus-a', type: 'dev', key: 'eksempel-enhed', label: 'Eksempel-enhed' } });
  assert.deepEqual((await view()).d.items.find((h) => h.id === 'hus-a').ignored.map((x) => [x.type, x.key, x.label]), [['dev', 'eksempel-enhed', 'Eksempel-enhed']]);
  await json('/api/x/familyha/ignore', { method: 'POST', headers: { cookie: admin }, body: { id: 'hus-a', type: 'dev', key: 'eksempel-enhed', on: false } });
  assert.deepEqual((await view()).d.items.find((h) => h.id === 'hus-a').ignored, []);
  // the token can be removed again
  await json('/api/x/familyha/token', { method: 'POST', headers: { cookie: admin }, body: { id: 'hus-a', token: '' } });
  assert.equal((await view()).d.items.find((h) => h.id === 'hus-a').hasToken, false);
  // a forgotten container: listed, and "Fortryd" watches it again as before
  const known = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'containers-known.json'), 'utf8'));
  assert.equal((await json('/api/x/containers/forget', { method: 'POST', headers: { cookie: admin }, body: { name: 'eksempel-app' } })).r.status, 200);
  assert.equal(known()['eksempel-app'], undefined);
  const f = await json('/api/x/containers/forgotten', { headers: { cookie: admin } });
  assert.deepEqual(f.d.forgotten.map((c) => [c.name, c.state]), [['eksempel-app', 'missing']]);
  assert.equal((await json('/api/x/containers/forgotten', { headers: { cookie: plain } })).r.status, 403);
  assert.equal((await json('/api/x/containers/unforget', { method: 'POST', headers: { cookie: plain }, body: { name: 'eksempel-app' } })).r.status, 403);
  const u = await json('/api/x/containers/unforget', { method: 'POST', headers: { cookie: admin }, body: { name: 'eksempel-app' } });
  assert.equal(u.r.status, 200); assert.deepEqual(u.d.forgotten, []);
  assert.equal(known()['eksempel-app'].first, NOW - 86400e3, 'back as it was');
  assert.equal((await json('/api/x/containers/unforget', { method: 'POST', headers: { cookie: admin }, body: { name: 'eksempel-app' } })).r.status, 400);
});

test('the page is served with the menu module, and the service worker knows it', async () => {
  const r = await fetch(`${base}/settings-menu.js`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type') || '', /javascript/);
  assert.match(await r.text(), /export const MENU = \[/);
  assert.match(fs.readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8'), /'\/settings-menu\.js'/);
});
