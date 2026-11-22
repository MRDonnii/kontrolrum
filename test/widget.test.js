// The iOS widgets' API (docs/widget-api.md): device keys (hash only, revoke), scopes, the action allow-list, sensitive
// actions (never through the tunnel, confirmation + Face ID), the rate limits, the summary's ETag, the camera scope and no
// cookie auth – first the pure rules (server/widget.js, server/qr.js), then the whole server against a fake HA + go2rtc.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startFakeHa, startFakeGo2rtc } from './fake-cams.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const unitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-widget-unit-'));
process.env.DATA_DIR = unitDir;
const W = await import('../server/widget.js');
const { qrMatrix, qrSvg } = await import('../server/qr.js');

// ---------- the rules ----------
test('device key: random kr_dev_ key, only its hash on disk (chmod 600), verify, revoke', () => {
  const d = new W.Devices();
  const { device, token } = d.create({ name: 'Annas iPhone', userId: 'u1', scopes: ['read'], cameras: [], actions: [] });
  assert.match(token, /^kr_dev_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(d.create({ name: 'x', userId: 'u1', scopes: ['read'], cameras: [], actions: [] }).token, token, 'a new key every time');
  const file = path.join(unitDir, 'devices.json');
  const disk = fs.readFileSync(file, 'utf8');
  assert.ok(!disk.includes(token) && !disk.includes(token.slice(7)), 'the key itself is never stored');
  assert.ok(disk.includes(device.hash) && device.hash.length === 64);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(d.verify(`Bearer ${token}`).device.id, device.id);
  assert.equal(d.verify(`bearer ${token}  `).device.id, device.id);
  assert.equal(d.verify(token).error, 'unauthorized', 'only as Bearer');
  assert.equal(d.verify(`Bearer ${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`).error, 'unauthorized');
  assert.equal(d.verify('Bearer kr_session=abc').error, 'unauthorized');
  assert.equal(d.verify('').error, 'unauthorized');
  d.revoke(device.id, 'admin');
  assert.equal(d.verify(`Bearer ${token}`).error, 'revoked');
  assert.ok(W.Devices.public(device, 'Anna').hash === undefined, 'the list never shows the hash');
  assert.equal(new W.Devices().verify(`Bearer ${token}`).error, 'revoked', 'revocation is saved');
  assert.throws(() => d.create({ name: ' ', userId: 'u1', scopes: ['read'], cameras: [], actions: [] }), /navn/);
});

const CONTROLS = [
  { id: 'lock.hoveddor', name: 'Hoveddør', kind: 'lock', ops: ['lock', 'unlock'], sensitive: ['unlock'] },
  { id: 'light.kokken', name: 'Køkken', kind: 'light', ops: ['toggle', 'on', 'off'], sensitive: [] },
  { id: 'vent', name: 'Ventilation', kind: 'vent', ops: ['cycle', 'set'], sensitive: [], values: ['auto', '1', '2'] },
];

test('scopes: only known scopes, cameras and controls; lists only with their scope', () => {
  const ctx = { cameraIds: ['have'], controls: CONTROLS };
  assert.deepEqual(W.cleanGrant({ scopes: ['read'], cameras: ['have'], actions: ['light.kokken:toggle'] }, ctx), { scopes: ['read'], cameras: [], actions: [] });
  assert.deepEqual(W.cleanGrant({ scopes: ['read', 'cameras', 'actions'], cameras: ['have'], actions: ['lock.hoveddor:lock', 'light.kokken:toggle'] }, ctx).actions, ['light.kokken:toggle', 'lock.hoveddor:lock']);
  assert.throws(() => W.cleanGrant({ scopes: [] }, ctx), /mindst ét omfang/);
  assert.throws(() => W.cleanGrant({ scopes: ['admin'] }, ctx), /Ukendt omfang/);
  assert.throws(() => W.cleanGrant({ scopes: ['cameras'], cameras: ['hoveddor'] }, ctx), /Ukendt kamera/);
  assert.throws(() => W.cleanGrant({ scopes: ['actions'], actions: ['switch.fryser:off'] }, ctx), /Ukendt styring/);
  assert.throws(() => W.cleanGrant({ scopes: ['actions'], actions: ['light.kokken:unlock'] }, ctx), /kan ikke/);
  assert.equal(W.sensitiveOps('cover', 'garage')[0], 'open');
  assert.deepEqual(W.sensitiveOps('cover', 'blind'), []);
  assert.deepEqual(W.sensitiveOps('lock'), ['unlock']);
  assert.equal(W.kindOf('vent'), 'vent'); assert.equal(W.kindOf('lights_off'), 'alloff'); assert.equal(W.kindOf('switch.x'), null);
});

test('action allow-list and sensitive actions: outside, confirmation and a fresh Face ID', () => {
  const dev = { scopes: ['read', 'actions'], actions: ['lock.hoveddor:lock', 'lock.hoveddor:unlock', 'light.kokken:toggle', 'vent:set'] };
  const now = 1_000_000_000;
  const ctx = (id, extra = {}) => ({ control: CONTROLS.find((c) => c.id === id), outside: false, mayControl: true, now, ...extra });
  const code = (fn) => { try { fn(); return 'ok'; } catch (e) { return e.code; } };
  assert.equal(code(() => W.checkAction(dev, { entity: 'light.kokken', action: 'toggle' }, ctx('light.kokken'))), 'ok');
  assert.equal(code(() => W.checkAction(dev, { control: 'light.kokken', op: 'toggle' }, ctx('light.kokken'))), 'ok', 'the design doc\'s names work too');
  assert.equal(code(() => W.checkAction(dev, { entity: 'light.kokken', action: 'on' }, ctx('light.kokken'))), 'not_allowed', 'only the chosen op');
  assert.equal(code(() => W.checkAction(dev, { entity: 'light.stue', action: 'toggle' }, ctx('light.stue'))), 'not_allowed');
  assert.equal(code(() => W.checkAction(dev, { entity: 'light.kokken', action: 'toggle' }, ctx('light.kokken', { mayControl: false }))), 'not_allowed', 'the owner lost the right');
  assert.equal(code(() => W.checkAction(dev, { entity: 'light.kokken', action: 'toggle' }, ctx('light.kokken', { control: null }))), 'not_allowed', 'gone from HA');
  assert.equal(code(() => W.checkAction({ ...dev, scopes: ['read'] }, { entity: 'light.kokken', action: 'toggle' }, ctx('light.kokken'))), 'scope');
  assert.equal(code(() => W.checkAction(dev, { entity: 'lock.hoveddor', action: 'lock' }, ctx('lock.hoveddor', { outside: true }))), 'ok', 'locking works from outside');
  const fid = { confirmed: true, auth: 'faceid', authAt: now - 5000 };
  assert.equal(code(() => W.checkAction(dev, { entity: 'lock.hoveddor', action: 'unlock', ...fid }, ctx('lock.hoveddor', { outside: true }))), 'outside');
  assert.equal(code(() => W.checkAction(dev, { entity: 'lock.hoveddor', action: 'unlock', auth: 'faceid', authAt: now }, ctx('lock.hoveddor'))), 'confirm_required');
  assert.equal(code(() => W.checkAction(dev, { entity: 'lock.hoveddor', action: 'unlock', confirmed: 'true', auth: 'faceid', authAt: now }, ctx('lock.hoveddor'))), 'confirm_required', 'only a real true');
  assert.equal(code(() => W.checkAction(dev, { entity: 'lock.hoveddor', action: 'unlock', confirmed: true }, ctx('lock.hoveddor'))), 'auth_required');
  assert.equal(code(() => W.checkAction(dev, { entity: 'lock.hoveddor', action: 'unlock', ...fid, authAt: now - 121_000 }, ctx('lock.hoveddor'))), 'auth_required', 'stale Face ID');
  assert.equal(code(() => W.checkAction(dev, { entity: 'lock.hoveddor', action: 'unlock', ...fid, auth: 'pin' }, ctx('lock.hoveddor'))), 'auth_required');
  assert.equal(code(() => W.checkAction(dev, { entity: 'lock.hoveddor', action: 'unlock', ...fid }, ctx('lock.hoveddor'))), 'ok');
  assert.equal(code(() => W.checkAction(dev, { entity: 'vent', action: 'set', value: '9' }, ctx('vent'))), 'bad_request');
  assert.equal(W.checkAction(dev, { entity: 'vent', action: 'set', value: '2' }, ctx('vent')).value, '2');
});

test('rate limit: a sliding window per key, with the seconds to wait', () => {
  let t = 0; const rl = new W.RateLimit(10, 60_000, () => t);
  for (let i = 0; i < 10; i++) { assert.equal(rl.hit('a').ok, true); t += 1000; }
  const r = rl.hit('a'); assert.equal(r.ok, false); assert.equal(r.retryAfter, 50);
  assert.equal(rl.hit('b').ok, true, 'per key');
  t = 60_001; assert.equal(rl.hit('a').ok, true, 'the oldest hit has left the window');
});

test('nonce: a retry of an action that ran is not run again; a bad nonce is refused', () => {
  const d = new W.Devices({ file: 'devices-nonce.json' });
  const dev = { id: 'd_1' };
  assert.equal(d.seenNonce(dev, 'abcdefgh1'), false);
  d.rememberNonce(dev, 'abcdefgh1');
  assert.equal(d.seenNonce(dev, 'abcdefgh1'), true);
  assert.equal(d.seenNonce({ id: 'd_2' }, 'abcdefgh1'), false, 'per device');
  assert.throws(() => d.seenNonce(dev, 'x'), /nonce/);
});

test('camera widths, the pairing URL and the QR code', () => {
  assert.equal(W.bucketWidth(1014), 1024); assert.equal(W.bucketWidth(100), 240); assert.equal(W.bucketWidth(5000), 1280); assert.equal(W.bucketWidth('x'), 640);
  const link = W.pairUrl({ name: 'Annas iPhone', token: 'kr_dev_abc', home: 'http://192.168.1.10:8470', out: 'https://k.example.com' });
  const u = new URL(link);
  assert.equal(u.protocol, 'kontrolrum:'); assert.equal(u.searchParams.get('t'), 'kr_dev_abc'); assert.equal(u.searchParams.get('n'), 'Annas iPhone');
  assert.equal(u.searchParams.get('home'), 'http://192.168.1.10:8470'); assert.equal(u.searchParams.get('out'), 'https://k.example.com');
  assert.ok(!link.includes('+'), 'spaces as %20');
  // version 9 (53 modules) for a real pairing link; the three finder patterns; deterministic
  const m = qrMatrix(`kontrolrum://pair?v=1&n=Annas%20iPhone&t=kr_dev_${'a'.repeat(43)}&home=http%3A%2F%2F192.168.1.10%3A8470&out=https%3A%2F%2Fkontrolrum.example.com`);
  assert.equal(m.length, 53);
  const finder = (x0, y0) => [0, 1, 2, 3, 4, 5, 6].every((y) => [0, 1, 2, 3, 4, 5, 6].every((x) => m[y0 + y][x0 + x] === (Math.max(Math.abs(x - 3), Math.abs(y - 3)) !== 2)));
  assert.ok(finder(0, 0) && finder(46, 0) && finder(0, 46));
  assert.equal(m[45][8], true, 'the dark module');
  assert.equal(qrMatrix('hej').length, 21);
  assert.deepEqual(qrMatrix('samme tekst'), qrMatrix('samme tekst'));
  const svg = qrSvg('hej');
  assert.match(svg, /^<svg [^>]*viewBox="0 0 29 29"[^>]*>.*<\/svg>$/);
});

// ---------- the whole server ----------
const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '0.0.0.0', () => s.close(() => resolve(true))); });
async function freePorts(n) {
  for (let tries = 0; tries < 50; tries++) {
    const b = 20000 + Math.floor(Math.random() * 30000);
    const ports = Array.from({ length: n }, (_, i) => b + i);
    if ((await Promise.all(ports.map(free))).every(Boolean)) return ports;
  }
  throw new Error('Ingen ledige porte');
}

const CAMS = [{ base: 'indgang', name: 'Indgang' }, { base: 'have', name: 'Have' }];
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);
const EXTRA = {
  'lock.hoveddor': { s: 'locked', a: { friendly_name: 'Entré Hoveddør' } },
  'light.kokken_loft': { s: 'off', a: { friendly_name: 'Køkken Loft' } },
  'cover.garageport': { s: 'closed', a: { friendly_name: 'Garageport', device_class: 'garage' } },
  'scene.godnat': { s: '2026-11-18T20:00:00+00:00', a: { friendly_name: 'Godnat' } },
  'script.forlad_huset': { s: 'off', a: { friendly_name: 'Forlad huset' } },
  'select.vent_mode': { s: 'smart_auto', a: { friendly_name: 'Drift', options: ['local_auto', 'smart_auto', 'manual'] } },
  'select.vent_level': { s: '2', a: { friendly_name: 'Niveau', options: ['OFF', '1', '2', '3', '4'] } },
  'sensor.dagligt_husforbrug_uden_bil': { s: '7.5', a: { unit_of_measurement: 'kWh' } },
  'sensor.calefa_fjernvarme_energi_dag': { s: '30.2', a: { unit_of_measurement: 'kWh' } },
  'sensor.husforbrug_uden_billader': { s: '1234', a: { unit_of_measurement: 'W' } },
  'sensor.stromligning_current_price_vat': { s: '2.314', a: { unit_of_measurement: 'kr/kWh' } },
  'weather.dmi_vejr': { s: 'cloudy', a: { friendly_name: 'Vejr', temperature: 7.2 } },
};
const REGISTRY = {
  areas: [{ area_id: 'entre', name: 'Entré' }, { area_id: 'kokken', name: 'Køkken' }],
  entities: [{ ei: 'lock.hoveddor', ai: 'entre', pl: 'test' }, { ei: 'light.kokken_loft', ai: 'kokken', pl: 'test' }, { ei: 'cover.garageport', ai: 'entre', pl: 'test' }],
};
const idsIn = (tpl) => { const m = /for i in (\[[^\]]*\])/.exec(tpl); return m ? JSON.parse(m[1]) : []; };
function template(tpl, states) {
  const get = (id) => states.get(id);
  if (tpl.includes("'dim':")) return Object.fromEntries(idsIn(tpl).filter(get).map((id) => [id, { s: get(id).s, n: get(id).a.friendly_name, b: null, dim: false, pos: null, sf: 0, dc: get(id).a.device_class || null, m: null }]));
  if (tpl.includes("'u': s.attributes.get('unit_of_measurement')")) return Object.fromEntries(idsIn(tpl).filter(get).map((id) => [id, { s: get(id).s, u: get(id).a.unit_of_measurement, n: get(id).a.friendly_name, lc: 0 }]));
  if (tpl.includes('states.scene')) return [{ id: 'scene.godnat', name: 'Godnat', area: null }];
  if (tpl.includes('states.script')) return [{ id: 'script.forlad_huset', name: 'Forlad huset' }];
  if (tpl.includes('ns.open')) return { open: [{ id: 'binary_sensor.terrassedor', name: 'Terrassedør', area: 'Stue', dc: 'door', since: 1763459000 }], locks: [], lights: [], covers: [], tvs: [], alarm: 'disarmed' };
  return {};
}
function onService(m, states) {
  const id = Array.isArray(m.target?.entity_id) ? m.target.entity_id[0] : m.target?.entity_id;
  const cur = states.get(id)?.s;
  if (m.domain === 'lock') return { [id]: m.service === 'unlock' ? 'unlocked' : 'locked' };
  if (m.domain === 'light') return { [id]: m.service === 'toggle' ? (cur === 'on' ? 'off' : 'on') : m.service === 'turn_on' ? 'on' : 'off' };
  if (m.domain === 'scene') return { [id]: new Date().toISOString() };
  if (m.domain === 'select') return { [id]: m.service_data.option };
  return {};
}

let failFrames = false;
const ha = await startFakeHa(CAMS, { extra: EXTRA, registry: REGISTRY, template, onService });
const g2 = await startFakeGo2rtc(CAMS, () => JPEG, { frameDelay: () => (failFrames ? -1 : 0) });
const [PORT, P1, P2] = await freePorts(3);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-widget-'));
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([{ id: 'go2rtc', name: 'go2rtc', group: 'server', url: g2.url, adapter: 'go2rtc', probe: 'none' }]));
// this home's sensors (weather, energy, …): a filled-in example local setup
fs.copyFileSync(path.join(ROOT, 'test', 'fixtures', 'site-example.json'), path.join(dataDir, 'site.json'));
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ha: { url: ha.url }, calendars: [], heat: { vent: { mode: 'select.vent_mode', level: 'select.vent_level' } }, widget: { homeUrl: 'http://192.168.1.10:8470', outsideUrl: 'https://kontrolrum.example.com' } }));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ _ha: { mode: 'token', token: 'fake-token' } }), { mode: 0o600 });
const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
test.after(async () => {
  await new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); });
  ha.close(); g2.close();
  for (const d of [dataDir, unitDir]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const json = async (url, opts = {}) => {
  const r = await fetch(`${base}${url}`, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const t = await r.text(); let d = null; try { d = JSON.parse(t); } catch { d = t; }
  return { r, d };
};
const bearer = (t, extra = {}) => ({ authorization: `Bearer ${t}`, ...extra });
const act = (t, body, headers = {}) => json('/api/widget/action', { method: 'POST', headers: bearer(t, headers), body });
const TUNNEL = { 'cf-connecting-ip': '203.0.113.7' };

let admin; let plain; let full; let fullId; let readOnly;
test('setup: an administrator, a user without control/cameras; the admin pairs a phone (key shown once + QR)', async () => {
  const s = await json('/api/auth/setup', { method: 'POST', body: { username: 'admin', password: 'hemmelig1', name: 'Admin' } });
  assert.equal(s.r.status, 200, log);
  admin = cookieOf(s.r);
  let cams = [];
  for (let i = 0; i < 100 && cams.length < 2; i++) { cams = (await json('/api/bootstrap', { headers: { cookie: admin } })).d.ha?.cams || []; if (cams.length < 2) await new Promise((r) => setTimeout(r, 100)); }
  assert.equal(cams.length, 2, log);
  assert.equal((await json('/api/users', { method: 'POST', headers: { cookie: admin }, body: { username: 'uden', password: 'hemmelig1', name: 'Uden', role: 'user', groups: [], rights: { control: false } } })).r.status, 200);
  plain = cookieOf((await json('/api/auth/login', { method: 'POST', body: { username: 'uden', password: 'hemmelig1' } })).r);

  const o = await json('/api/devices/options', { headers: { cookie: admin } });
  assert.equal(o.r.status, 200);
  assert.deepEqual(o.d.cameras.map((c) => c.id).sort(), ['have', 'indgang']);
  const ids = o.d.controls.map((c) => c.id);
  for (const id of ['lock.hoveddor', 'light.kokken_loft', 'cover.garageport', 'scene.godnat', 'script.forlad_huset', 'vent', 'lights_off']) assert.ok(ids.includes(id), `${id} in ${ids}`);
  assert.deepEqual(o.d.controls.find((c) => c.id === 'cover.garageport').sensitive, ['open']);
  assert.deepEqual(o.d.controls.find((c) => c.id === 'vent').values, ['auto', '1', '2', '3', '4']);
  assert.equal(o.d.urls.home, 'http://192.168.1.10:8470');

  const c = await json('/api/devices', { method: 'POST', headers: { cookie: admin }, body: {
    name: 'Annas iPhone', scopes: ['read', 'cameras', 'actions'], cameras: ['have'],
    actions: ['lock.hoveddor:lock', 'lock.hoveddor:unlock', 'light.kokken_loft:toggle', 'vent:cycle', 'scene.godnat:activate', 'script.forlad_huset:run'] } });
  assert.equal(c.r.status, 200, JSON.stringify(c.d));
  full = c.d.token; fullId = c.d.device.id;
  assert.match(full, /^kr_dev_/);
  assert.equal(c.d.device.hash, undefined);
  assert.equal(c.d.device.owner, 'Admin');
  assert.match(c.d.qrSvg, /^<svg /);
  assert.equal(new URL(c.d.pairUrl).searchParams.get('t'), full);
  assert.equal(new URL(c.d.pairUrl).searchParams.get('out'), 'https://kontrolrum.example.com');
  assert.ok(!fs.readFileSync(path.join(dataDir, 'devices.json'), 'utf8').includes(full), 'only the hash on disk');
  const l = await json('/api/devices', { headers: { cookie: admin } });
  assert.equal(l.d.devices.length, 1); assert.ok(!JSON.stringify(l.d).includes(full) && !('hash' in l.d.devices[0]));

  const r = await json('/api/devices', { method: 'POST', headers: { cookie: admin }, body: { name: 'Køkkenskærm', scopes: ['read'] } });
  readOnly = r.d.token;
  // the audit trail
  const ev = await json('/api/x/events?kind=device', { headers: { cookie: admin } });
  assert.ok(ev.d.events.some((e) => /enhed "Annas iPhone" oprettet/.test(e.text)), JSON.stringify(ev.d));
});

test('creating: an owner without the rights cannot get actions or cameras; a user only for themselves', async () => {
  const users = (await json('/api/devices/options', { headers: { cookie: admin } })).d.users;
  const uden = users.find((u) => u.name === 'Uden');
  let r = await json('/api/devices', { method: 'POST', headers: { cookie: admin }, body: { name: 'x', userId: uden.id, scopes: ['actions'], actions: ['light.kokken_loft:toggle'] } });
  assert.equal(r.r.status, 400); assert.match(r.d.error, /Styre ting/);
  r = await json('/api/devices', { method: 'POST', headers: { cookie: admin }, body: { name: 'x', userId: uden.id, scopes: ['cameras'], cameras: ['have'] } });
  assert.equal(r.r.status, 400); assert.match(r.d.error, /kameraerne/);
  r = await json('/api/devices', { method: 'POST', headers: { cookie: admin }, body: { name: 'x', scopes: ['actions'], actions: ['switch.fryser:off'] } });
  assert.equal(r.r.status, 400); assert.match(r.d.error, /Ukendt styring/);
  r = await json('/api/devices', { method: 'POST', headers: { cookie: plain }, body: { name: 'Udens telefon', userId: 'someone-else', scopes: ['read'] } });
  assert.equal(r.r.status, 200); assert.equal(r.d.device.owner, 'Uden', 'userId is ignored for an ordinary user');
  const mine = await json('/api/devices', { headers: { cookie: plain } });
  assert.deepEqual(mine.d.devices.map((d) => d.name), ['Udens telefon'], 'a user only sees their own');
  assert.equal((await json(`/api/devices/${fullId}`, { method: 'DELETE', headers: { cookie: plain } })).r.status, 404, 'and cannot revoke others');
  assert.equal((await json('/api/devices', { method: 'POST', body: { name: 'x', scopes: ['read'] } })).r.status, 401, 'no session, no key');
});

test('no cookie auth on /api/widget/*: a valid session without the key gets 401', async () => {
  for (const [url, method] of [['/api/widget/summary', 'GET'], ['/api/widget/catalog', 'GET'], ['/api/widget/camera/have.jpg', 'GET'], ['/api/widget/action', 'POST']]) {
    const r = await json(url, { method, headers: { cookie: admin }, body: method === 'POST' ? { entity: 'light.kokken_loft', action: 'toggle' } : undefined });
    assert.equal(r.r.status, 401, url); assert.equal(r.d.code, 'unauthorized');
  }
  const r = await json('/api/widget/summary', { headers: { cookie: `kr_session=${full}` } });
  assert.equal(r.r.status, 401, 'the key as a cookie is not accepted either');
  assert.equal((await json('/api/widget/summary', { headers: { authorization: `Bearer ${full}x` } })).r.status, 401);
});

test('catalog: only the chosen cameras and ops', async () => {
  const r = await json('/api/widget/catalog', { headers: bearer(full) });
  assert.equal(r.r.status, 200, JSON.stringify(r.d));
  assert.deepEqual(r.d.cameras, [{ id: 'have', name: 'Have' }]);
  assert.deepEqual(r.d.controls.map((c) => `${c.id}:${c.ops.join('+')}`).sort(), ['light.kokken_loft:toggle', 'lock.hoveddor:lock+unlock', 'scene.godnat:activate', 'script.forlad_huset:run', 'vent:cycle']);
  assert.deepEqual(r.d.controls.find((c) => c.id === 'lock.hoveddor').sensitive, ['unlock']);
  assert.equal(r.d.device.name, 'Annas iPhone');
  assert.deepEqual(r.d.urls, { home: 'http://192.168.1.10:8470', outside: 'https://kontrolrum.example.com' });
  const ro = await json('/api/widget/catalog', { headers: bearer(readOnly) });
  assert.deepEqual([ro.d.cameras, ro.d.controls], [[], []]);
});

test('desktop tray key: read-only, one per machine, revoked stays revoked until the user asks, never more than the tray', async () => {
  const key = (body, cookie = admin) => json('/api/desktop/status-key', { method: 'POST', headers: { cookie }, body });
  assert.equal((await json('/api/desktop/status-key?machine=PC1')).r.status, 401, 'no session, no answer');
  assert.equal((await key({ machine: '///' })).r.status, 400, 'a machine name is required');
  const before = await json('/api/desktop/status-key?machine=PC1', { headers: { cookie: admin } });
  assert.deepEqual([before.d.device, before.d.revoked], [null, false]);
  const a = await key({ machine: 'PC1' });
  assert.equal(a.r.status, 200, JSON.stringify(a.d));
  assert.match(a.d.token, /^kr_dev_/);
  const list = (await json('/api/devices', { headers: { cookie: admin } })).d.devices.filter((d) => d.desktop === 'PC1');
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].scopes, ['status']);
  assert.equal(list[0].name, 'Kontrolrum-appen på PC1');

  const tray = await json('/api/widget/tray', { headers: bearer(a.d.token) });
  assert.equal(tray.r.status, 200, JSON.stringify(tray.d));
  assert.equal(tray.d.v, 1); assert.equal(tray.d.access, true); assert.equal(tray.d.ha, true);
  assert.equal(tray.r.headers.get('cache-control'), 'no-store');
  assert.equal(tray.d.services.total, tray.d.services.up + tray.d.services.warn + tray.d.services.down + tray.d.services.unknown, 'the parts add up');
  assert.equal(typeof tray.d.services.text, 'string');
  for (const url of ['/api/widget/summary', '/api/widget/catalog', '/api/widget/camera/have.jpg']) {
    const r = await json(url, { headers: bearer(a.d.token) });
    assert.equal(r.r.status, 403, url); assert.equal(r.d.code, 'scope', url);
  }
  assert.equal((await act(a.d.token, { entity: 'light.kokken_loft', action: 'toggle' })).r.status, 403, 'the key can do nothing');
  assert.equal((await json('/api/widget/tray', { headers: { cookie: admin } })).r.status, 401, 'the session is not a key');

  const b = await key({ machine: 'PC1' });
  assert.equal(b.r.status, 200);
  assert.equal((await json('/api/widget/tray', { headers: bearer(a.d.token) })).r.status, 401, 'a new key replaces the old one');
  assert.equal((await json('/api/devices', { headers: { cookie: admin } })).d.devices.filter((d) => d.desktop === 'PC1').length, 1, 'and takes its place in the list');

  assert.equal((await json(`/api/devices/${b.d.device.id}`, { method: 'DELETE', headers: { cookie: admin } })).r.status, 200);
  const gone = await json('/api/widget/tray', { headers: bearer(b.d.token) });
  assert.equal(gone.r.status, 401); assert.equal(gone.d.code, 'revoked');
  const st = await json('/api/desktop/status-key?machine=PC1', { headers: { cookie: admin } });
  assert.deepEqual([st.d.device, st.d.revoked], [null, true]);
  const refused = await key({ machine: 'PC1' });
  assert.equal(refused.r.status, 409, 'a revoked key is not silently replaced'); assert.equal(refused.d.code, 'revoked');
  const again = await key({ machine: 'PC1', enable: true });
  assert.equal(again.r.status, 200, 'but the user can ask for it');
  assert.equal((await json('/api/widget/tray', { headers: bearer(again.d.token) })).r.status, 200);
  assert.equal((await json(`/api/devices/${again.d.device.id}`, { method: 'DELETE', headers: { cookie: admin } })).r.status, 200);
});

test('desktop tray: a user without the server side gets no service names', async () => {
  const k = await json('/api/desktop/status-key', { method: 'POST', headers: { cookie: plain }, body: { machine: 'PC2' } });
  assert.equal(k.r.status, 200, JSON.stringify(k.d));
  const t = await json('/api/widget/tray', { headers: bearer(k.d.token) });
  assert.equal(t.r.status, 200);
  assert.equal(t.d.access, false); assert.equal(t.d.services, null);
});

test('summary: compact, every part, the controls\' states; ETag → 304', async () => {
  const r = await fetch(`${base}/api/widget/summary`, { headers: bearer(full) });
  assert.equal(r.status, 200);
  const text = await r.text(); const d = JSON.parse(text);
  assert.ok(Buffer.byteLength(text) < 10_000, `${Buffer.byteLength(text)} bytes`);
  assert.equal(d.v, 1); assert.equal(d.outside, false); assert.ok(d.at > 0);
  assert.equal(r.headers.get('cache-control'), 'private, max-age=60');
  const etag = r.headers.get('etag'); assert.match(etag, /^"[a-f0-9]{20}"$/);
  assert.equal(d.status.ha, true);
  assert.deepEqual(d.status.doors.open.map((x) => x.name), ['Terrassedør']);
  assert.equal(d.status.doors.open[0].since, 1763459000000);
  assert.equal(d.status.weather.condition, 'cloudy');
  assert.equal(d.usage.el.today, 7.5); assert.equal(d.usage.el.powerW, 1234); assert.equal(d.usage.el.price, 2.31);
  assert.equal(d.usage.el.hours.today.length, 24); assert.equal(d.usage.heat.today, 30.2);
  const lock = d.controls.find((c) => c.id === 'lock.hoveddor');
  assert.deepEqual([lock.state, lock.on, lock.kind], ['locked', false, 'lock']);
  assert.deepEqual(d.controls.find((c) => c.id === 'vent').label, 'Auto');
  assert.deepEqual(d.cameras.map((c) => c.id), ['have']);
  const again = await fetch(`${base}/api/widget/summary`, { headers: bearer(full, { 'if-none-match': etag }) });
  assert.equal(again.status, 304); assert.equal(await again.text(), '');
  assert.equal(again.headers.get('etag'), etag);
  const other = await fetch(`${base}/api/widget/summary`, { headers: bearer(full, { 'if-none-match': '"nope"' }) });
  assert.equal(other.status, 200); assert.equal(JSON.parse(await other.text()).at, d.at, 'unchanged content keeps its time');
  const part = await json('/api/widget/summary?parts=controls&controls=lock.hoveddor', { headers: bearer(full) });
  assert.deepEqual(Object.keys(part.d).sort(), ['at', 'controls', 'outside', 'v']);
  assert.deepEqual(part.d.controls.map((c) => c.id), ['lock.hoveddor']);
  assert.equal((await json('/api/widget/summary?parts=secrets', { headers: bearer(full) })).d.code, 'bad_request');
  const ro = await json('/api/widget/summary', { headers: bearer(readOnly) });
  assert.deepEqual([ro.d.controls, ro.d.cameras], [[], []]);
  const out = await json('/api/widget/summary?parts=controls', { headers: bearer(full, TUNNEL) });
  assert.equal(out.d.outside, true, 'through the tunnel');
});

test('camera: only the key\'s cameras, a cached still at a widget width', async () => {
  const before = g2.stats.frames;
  const r = await fetch(`${base}/api/widget/camera/have.jpg?w=1014`, { headers: bearer(full) });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), JPEG);
  assert.equal(r.headers.get('cache-control'), 'private, max-age=60');
  assert.ok(r.headers.get('last-modified') && Number(r.headers.get('x-kr-captured')) > 0);
  const r2 = await fetch(`${base}/api/widget/camera/have.jpg?w=1000`, { headers: bearer(full, { 'if-none-match': r.headers.get('etag') }) });
  assert.equal(r2.status, 304, 'same width bucket, same still');
  assert.equal(g2.stats.frames - before, 1, 'one fetch from go2rtc within 60 s');
  failFrames = true;
  assert.equal((await fetch(`${base}/api/widget/camera/have.jpg?w=1014`, { headers: bearer(full) })).status, 200, 'still served from the cache');
  failFrames = false;
  let x = await json('/api/widget/camera/indgang.jpg', { headers: bearer(full) });
  assert.equal(x.r.status, 403); assert.equal(x.d.code, 'not_allowed');
  x = await json('/api/widget/camera/have.jpg', { headers: bearer(readOnly) });
  assert.equal(x.r.status, 403); assert.equal(x.d.code, 'scope');
  x = await json('/api/widget/camera/../../etc.jpg', { headers: bearer(full) });
  assert.notEqual(x.r.status, 200);
});

test('actions: only the allow-list; toggled in HA and logged with the device name', async () => {
  const n0 = ha.calls.length;
  let r = await act(full, { entity: 'light.kokken_loft', action: 'toggle' });
  assert.equal(r.r.status, 200, JSON.stringify(r.d));
  assert.equal(r.d.ok, true); assert.equal(r.d.changed, true); assert.equal(r.d.control.state, 'on'); assert.equal(r.d.control.on, true);
  assert.deepEqual(ha.calls.slice(n0).map((m) => `${m.domain}.${m.service}`), ['light.toggle']);
  r = await act(full, { entity: 'light.kokken_loft', action: 'on' });
  assert.equal(r.r.status, 403); assert.equal(r.d.code, 'not_allowed');
  r = await act(full, { entity: 'cover.garageport', action: 'open', confirmed: true, auth: 'faceid', authAt: Date.now() });
  assert.equal(r.r.status, 403); assert.equal(r.d.code, 'not_allowed', 'never chosen for this key');
  r = await act(readOnly, { entity: 'light.kokken_loft', action: 'toggle' });
  assert.equal(r.r.status, 403); assert.equal(r.d.code, 'scope');
  r = await act(full, { entity: 'vent', action: 'cycle' });
  assert.equal(r.r.status, 200, JSON.stringify(r.d));
  assert.deepEqual(ha.calls.slice(-2).map((m) => `${m.target.entity_id}=${m.service_data.option}`), ['select.vent_mode=manual', 'select.vent_level=1'], 'Auto → 1');
  r = await act(full, { entity: 'script.forlad_huset', action: 'run' });
  assert.equal(r.r.status, 200); assert.equal(ha.calls.at(-1).domain, 'script');
  assert.equal(ha.calls.length - n0, 4, 'nothing else reached HA');
  const ev = await json('/api/x/events?kind=device', { headers: { cookie: admin } });
  assert.ok(ev.d.events.some((e) => e.text === 'Annas iPhone (widget): Køkken Loft tændt'), ev.d.events.map((e) => e.text).join(' | '));
  assert.ok(ev.d.events.some((e) => e.text === 'Annas iPhone (widget): Forlad huset startet'));
});

test('unlock: refused through the tunnel and without confirmation/Face ID; allowed at home with both', async () => {
  const c = await json('/api/devices', { method: 'POST', headers: { cookie: admin }, body: { name: 'Låsen', scopes: ['read', 'actions'], actions: ['lock.hoveddor:lock', 'lock.hoveddor:unlock'] } });
  const full = c.d.token;
  const n0 = ha.calls.length;
  const fid = () => ({ confirmed: true, auth: 'faceid', authAt: Date.now() });
  let r = await act(full, { entity: 'lock.hoveddor', action: 'unlock', ...fid() }, TUNNEL);
  assert.equal(r.r.status, 403); assert.equal(r.d.code, 'outside');
  r = await act(full, { entity: 'lock.hoveddor', action: 'unlock', ...fid() }, { 'cf-ray': '8a1b2c3d4e5f-CPH' });
  assert.equal(r.d.code, 'outside', 'any Cloudflare header counts as outside');
  r = await act(full, { entity: 'lock.hoveddor', action: 'unlock', auth: 'faceid', authAt: Date.now() });
  assert.equal(r.d.code, 'confirm_required');
  r = await act(full, { entity: 'lock.hoveddor', action: 'unlock', confirmed: true });
  assert.equal(r.d.code, 'auth_required');
  assert.equal(ha.calls.length, n0, 'nothing reached HA');
  r = await act(full, { entity: 'lock.hoveddor', action: 'lock' }, TUNNEL);
  assert.equal(r.r.status, 200, 'locking is fine from outside');
  r = await act(full, { entity: 'lock.hoveddor', action: 'unlock', ...fid(), nonce: 'unlock-0001' });
  assert.equal(r.r.status, 200, JSON.stringify(r.d)); assert.equal(r.d.control.state, 'unlocked'); assert.equal(r.d.control.on, true);
  assert.equal(ha.calls.at(-1).service, 'unlock');
  const n1 = ha.calls.length;
  r = await act(full, { entity: 'lock.hoveddor', action: 'unlock', ...fid(), nonce: 'unlock-0001' });
  assert.equal(r.d.duplicate, true); assert.equal(ha.calls.length, n1, 'the retry was not run again');
  const ev = (await json('/api/x/events?kind=device', { headers: { cookie: admin } })).d.events.map((e) => e.text);
  assert.ok(ev.includes('Låsen (widget): Entré Hoveddør låst op'), ev.join(' | '));
  assert.ok(ev.some((t) => /Låsen \(widget\): afvist – Hoveddør låst op/.test(t)), 'refused attempts are logged too');
});

test('rate limits: 10 actions a minute per key, then 429 with Retry-After; reads 60 a minute', async () => {
  const k = (await json('/api/devices', { method: 'POST', headers: { cookie: admin }, body: { name: 'Rate', scopes: ['read', 'actions'], actions: ['scene.godnat:activate'] } })).d.token;
  for (let i = 0; i < 10; i++) assert.equal((await act(k, { entity: 'scene.godnat', action: 'activate' })).r.status, 200, `action ${i}`);
  const r = await act(k, { entity: 'scene.godnat', action: 'activate' });
  assert.equal(r.r.status, 429); assert.equal(r.d.code, 'rate_limited'); assert.ok(Number(r.r.headers.get('retry-after')) >= 1);
  assert.equal((await act(full, { entity: 'scene.godnat', action: 'activate' })).r.status, 200, 'other keys are not affected');
  let last = 0;
  for (let i = 0; i < 61; i++) last = (await fetch(`${base}/api/widget/catalog`, { headers: bearer(k) })).status;
  assert.equal(last, 429, 'the 61st read');
});

test('revoke: the key stops at once; the list shows it as revoked; audited', async () => {
  const r = await json(`/api/devices/${fullId}`, { method: 'DELETE', headers: { cookie: admin } });
  assert.equal(r.r.status, 200); assert.ok(r.d.device.revoked > 0);
  const s = await json('/api/widget/summary', { headers: bearer(full) });
  assert.equal(s.r.status, 401); assert.equal(s.d.code, 'revoked');
  const l = (await json('/api/devices', { headers: { cookie: admin } })).d.devices;
  const d = l.find((x) => x.id === fullId);
  assert.ok(d.revoked && d.lastUsed > 0 && d.lastIp === '127.0.0.1');
  assert.equal(l.at(-1).id, fullId, 'revoked ones last');
  const ev = (await json('/api/x/events?kind=device', { headers: { cookie: admin } })).d.events.map((e) => e.text);
  assert.ok(ev.some((t) => /enhed "Annas iPhone" tilbagekaldt/.test(t)));
});
