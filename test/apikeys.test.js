// Adgang for programmer (1.102.0, docs/widget-api.md "API-nøgler til programmer"): named kr_ keys for programs on the widget
// API – only the hash and the last 4 characters stored, shown once, the three levels, "only from the home network", expiry,
// the rate limits, "sidst afvist", delete one alone, admins only, and that no key ever leaks into a list, a file or the log.
// First the rules (server/widget.js), then the whole server against a fake HA + go2rtc (the same fakes as widget.test.js).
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
const unitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-apikeys-unit-'));
process.env.DATA_DIR = unitDir;
const W = await import('../server/widget.js');

// ---------- the rules ----------
test('program key: kr_ + 43, only hash and hint on disk, a level instead of a grant, kr_dev_ keys unchanged', () => {
  let t = 1_800_000_000_000;
  const d = new W.Devices({ now: () => t });
  const dev = d.create({ name: 'Annas iPhone', userId: 'u1', scopes: ['read'], cameras: [], actions: [] });
  const { device: k, token } = d.createProgram({ name: 'Home Assistant', userId: 'u1', level: 'read', createdBy: 'u1' });
  assert.match(token, /^kr_[A-Za-z0-9_-]{43}$/); assert.ok(!token.startsWith('kr_dev_'));
  assert.equal(k.kind, 'program'); assert.match(k.id, /^k_[a-f0-9]{12}$/);
  assert.deepEqual(k.scopes, ['read', 'status']); assert.equal(k.hint, token.slice(-4));
  assert.equal(k.lanOnly, true, 'only from the home network by default'); assert.equal(k.expires, null);
  const disk = fs.readFileSync(path.join(unitDir, 'devices.json'), 'utf8');
  assert.ok(!disk.includes(token) && !disk.includes(token.slice(3)), 'the key itself is never stored');
  assert.equal(fs.statSync(path.join(unitDir, 'devices.json')).mode & 0o777, 0o600);
  assert.equal(d.verify(`Bearer ${token}`).device.id, k.id);
  assert.equal(d.verify(`Bearer ${dev.token}`).device.id, dev.device.id, 'kr_dev_ still works');
  assert.equal(d.verify(token).error, 'unauthorized', 'only as Bearer');
  assert.equal(d.verify(`Bearer kr_${'x'.repeat(42)}`).error, 'unauthorized');
  assert.deepEqual(d.ofUser('u1').map((x) => x.id), [dev.device.id], 'Enheder never lists program keys');
  assert.deepEqual(d.programs().map((x) => x.id), [k.id]);
  assert.equal(W.Devices.public(k).hash, undefined);
  assert.deepEqual(d.createProgram({ name: 'Styr', userId: 'u1', level: 'control' }).device.scopes, ['read', 'status', 'actions']);
  assert.deepEqual(d.createProgram({ name: 'Alt', userId: 'u1', level: 'admin', lanOnly: false }).device.scopes, ['read', 'status', 'cameras', 'actions']);
  assert.equal(d.programs().find((x) => x.name === 'Alt').lanOnly, false);
  assert.throws(() => d.createProgram({ name: 'x', userId: 'u1', level: 'root' }), /rettighed/);
  assert.throws(() => d.createProgram({ name: 'x', userId: 'u1', level: 'read', expiresDays: 7 }), /udløbstid/);
  assert.throws(() => d.createProgram({ name: ' ', userId: 'u1', level: 'read' }), /navn/);
  assert.throws(() => d.createProgram({ name: 'home assistant', userId: 'u1', level: 'read' }), /allerede/, 'one name per program');
  // expiry
  const { token: t30 } = d.createProgram({ name: 'Kort', userId: 'u1', level: 'read', expiresDays: 30 });
  assert.ok(d.verify(`Bearer ${t30}`).device);
  t += 30 * 86_400_000;
  assert.equal(d.verify(`Bearer ${t30}`).error, 'expired');
  // revoke one: the others work as before
  d.revoke(k.id, 'u1');
  assert.equal(d.verify(`Bearer ${token}`).error, 'revoked');
  assert.ok(d.verify(`Bearer ${dev.token}`).device);
  assert.ok(!d.programs().some((x) => x.id === k.id), 'a deleted key leaves the list');
});

test('program key with control: every op of a control but never the sensitive ones; admin sees every camera', () => {
  const lock = { id: 'lock.hoveddor', name: 'Hoveddør', kind: 'lock', ops: ['lock', 'unlock'], sensitive: ['unlock'] };
  const light = { id: 'light.kokken', name: 'Køkken', kind: 'light', ops: ['toggle', 'on', 'off'], sensitive: [] };
  const prog = { kind: 'program', scopes: W.LEVELS.control, cameras: [], actions: [] };
  assert.deepEqual(W.allowedOps(prog, 'light.kokken', light), ['toggle', 'on', 'off']);
  assert.deepEqual(W.allowedOps(prog, 'lock.hoveddor', lock), ['lock']);
  assert.deepEqual(W.allowedOps(prog, 'light.kokken'), [], 'nothing without the control');
  assert.deepEqual(W.allowedOps({ ...prog, scopes: W.LEVELS.read }, 'light.kokken', light), []);
  const code = (fn) => { try { fn(); return 'ok'; } catch (e) { return e.code; } };
  const fid = { confirmed: true, auth: 'faceid', authAt: Date.now() };
  assert.equal(code(() => W.checkAction(prog, { entity: 'light.kokken', action: 'on' }, { control: light, outside: false, mayControl: true })), 'ok');
  assert.equal(code(() => W.checkAction(prog, { entity: 'lock.hoveddor', action: 'unlock', ...fid }, { control: lock, outside: false, mayControl: true })), 'sensitive', 'a claimed Face ID does not help');
  assert.equal(code(() => W.checkAction(prog, { entity: 'light.kokken', action: 'on' }, { control: light, outside: false, mayControl: false })), 'not_allowed', 'the owner is the ceiling');
  assert.equal(code(() => W.checkAction({ ...prog, scopes: W.LEVELS.read }, { entity: 'light.kokken', action: 'on' }, { control: light })), 'scope');
  assert.deepEqual(W.allowedCameras({ kind: 'program', scopes: W.LEVELS.admin, cameras: [] }, ['a', 'b']), ['a', 'b']);
  assert.deepEqual(W.allowedCameras({ kind: 'program', scopes: W.LEVELS.control, cameras: [] }, ['a', 'b']), []);
  assert.deepEqual(W.allowedCameras({ scopes: ['cameras'], cameras: ['a'] }, ['a', 'b']), ['a'], 'a device keeps its own list');
});

test('"sidst afvist" and "ubrugt i 90 dage": name, IP and reason – never the key', () => {
  let t = 1_900_000_000_000;
  const d = new W.Devices({ file: 'devices-b.json', rejectFile: 'rej-b.json', now: () => t });
  const { device: k, token } = d.createProgram({ name: 'Script', userId: 'u1', level: 'read' });
  d.reject({ ip: '192.168.1.77', code: 'unauthorized' });
  assert.deepEqual(d.lastRejected, { at: t, ip: '192.168.1.77', code: 'unauthorized', name: null, id: null });
  d.reject({ ip: '192.168.1.5', code: 'confirm_required', device: k });
  assert.equal(d.lastRejected.ip, '192.168.1.77', 'a normal Face ID step is no rejection');
  d.reject({ ip: '192.168.1.8', code: 'outside_key', device: k });
  assert.equal(d.lastRejected.name, 'Script');
  d.flush();
  const disk = fs.readFileSync(path.join(unitDir, 'rej-b.json'), 'utf8');
  assert.ok(!disk.includes(token) && !disk.includes(k.hash));
  assert.equal(new W.Devices({ file: 'devices-b.json', rejectFile: 'rej-b.json' }).lastRejected.ip, '192.168.1.8', 'kept over a restart');
  assert.equal(d.unused(k), false);
  t += 91 * 86_400_000;
  assert.equal(d.unused(k), true, 'never used and made 91 days ago');
  d.touch(k, { ip: '192.168.1.20' });
  assert.equal(d.unused(k), false);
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

const ha = await startFakeHa(CAMS, { extra: EXTRA, registry: REGISTRY, template, onService });
const g2 = await startFakeGo2rtc(CAMS, () => JPEG);
const [PORT, P1, P2] = await freePorts(3);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-apikeys-'));
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([{ id: 'go2rtc', name: 'go2rtc', group: 'server', url: g2.url, adapter: 'go2rtc', probe: 'none' }]));
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ha: { url: ha.url }, calendars: [], heat: { vent: { mode: 'select.vent_mode', level: 'select.vent_level' } } }));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ _ha: { mode: 'token', token: 'fake-token' } }), { mode: 0o600 });
const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
const tokens = []; // every key made here: none may show up in a list, a file or the log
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
  return { r, d, t };
};
const bearer = (t, extra = {}) => ({ authorization: `Bearer ${t}`, ...extra });
const act = (t, body, headers = {}) => json('/api/widget/action', { method: 'POST', headers: bearer(t, headers), body });
const TUNNEL = { 'cf-connecting-ip': '203.0.113.7' };
const events = async () => (await json('/api/x/events?kind=device', { headers: { cookie: admin } })).d.events.map((e) => e.text);
const make = async (body) => {
  const r = await json('/api/apikeys', { method: 'POST', headers: { cookie: admin }, body });
  assert.equal(r.r.status, 200, JSON.stringify(r.d));
  tokens.push(r.d.token);
  return r.d;
};

let admin; let plain; let readKey; let readId; let ctlKey; let adminKey;
test('setup: an administrator and a user; only the administrator may see or make API keys', async () => {
  const s = await json('/api/auth/setup', { method: 'POST', body: { username: 'admin', password: 'hemmelig1', name: 'Admin' } });
  assert.equal(s.r.status, 200, log);
  admin = cookieOf(s.r);
  let cams = [];
  for (let i = 0; i < 100 && cams.length < 2; i++) { cams = (await json('/api/bootstrap', { headers: { cookie: admin } })).d.ha?.cams || []; if (cams.length < 2) await new Promise((r) => setTimeout(r, 100)); }
  assert.equal(cams.length, 2, log);
  assert.equal((await json('/api/users', { method: 'POST', headers: { cookie: admin }, body: { username: 'uden', password: 'hemmelig1', name: 'Uden', role: 'user', groups: [], rights: { control: false } } })).r.status, 200);
  plain = cookieOf((await json('/api/auth/login', { method: 'POST', body: { username: 'uden', password: 'hemmelig1' } })).r);
  assert.equal((await json('/api/apikeys')).r.status, 401, 'no session');
  assert.equal((await json('/api/apikeys', { headers: { cookie: plain } })).r.status, 403);
  assert.equal((await json('/api/apikeys', { method: 'POST', headers: { cookie: plain }, body: { name: 'x', level: 'read' } })).r.status, 403);
  const l = await json('/api/apikeys', { headers: { cookie: admin } });
  assert.deepEqual([l.r.status, l.d.keys, l.d.prefix, l.d.rejected], [200, [], 'kr_', null]);
});

test('create: the key once in the answer, then only name, hint and dates; nothing in devices.json or Enheder', async () => {
  const r = await make({ name: 'Home Assistant', level: 'read' });
  readKey = r.token; readId = r.key.id;
  assert.match(readKey, /^kr_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual([r.key.name, r.key.level, r.key.lanOnly, r.key.expires, r.key.hint, r.key.hash], ['Home Assistant', 'read', true, null, readKey.slice(-4), undefined]);
  assert.equal(r.key.createdByName, 'Admin');
  ctlKey = (await make({ name: 'Styrescript', level: 'control' })).token;
  adminKey = (await make({ name: 'Kameraer', level: 'admin', lanOnly: false, expiresDays: 365 })).token;
  const l = await json('/api/apikeys', { headers: { cookie: admin } });
  assert.deepEqual(l.d.keys.map((k) => k.name), ['Kameraer', 'Styrescript', 'Home Assistant'], 'newest first');
  assert.ok(l.d.keys[0].expires > Date.now() + 364 * 86_400_000);
  assert.equal(l.r.headers.get('cache-control'), 'no-store');
  for (const t of tokens) assert.ok(!l.t.includes(t) && !l.t.includes(t.slice(3, 20)), 'the list never has a key');
  assert.ok(l.d.keys.every((k) => !('hash' in k)));
  const disk = fs.readFileSync(path.join(dataDir, 'devices.json'), 'utf8');
  for (const t of tokens) assert.ok(!disk.includes(t), 'only the hash on disk');
  assert.deepEqual((await json('/api/devices', { headers: { cookie: admin } })).d.devices, [], 'Enheder stays for devices');
  assert.equal((await json('/api/apikeys', { method: 'POST', headers: { cookie: admin }, body: { name: 'x', level: 'owner' } })).r.status, 400);
  assert.equal((await json('/api/apikeys', { method: 'POST', headers: { cookie: admin }, body: { name: 'home assistant', level: 'read' } })).r.status, 400);
  assert.ok((await events()).some((e) => e === 'Admin: API-nøgle "Home Assistant" oprettet'));
});

test('read: summary, catalog and tray; no actions, no cameras', async () => {
  const s = await json('/api/widget/summary', { headers: bearer(readKey) });
  assert.equal(s.r.status, 200, JSON.stringify(s.d));
  assert.equal(s.d.status.ha, true); assert.deepEqual([s.d.controls, s.d.cameras], [[], []]);
  assert.equal((await json('/api/widget/catalog', { headers: bearer(readKey) })).d.device.name, 'Home Assistant');
  assert.equal((await json('/api/widget/tray', { headers: bearer(readKey) })).r.status, 200);
  let r = await act(readKey, { entity: 'light.kokken_loft', action: 'toggle' });
  assert.deepEqual([r.r.status, r.d.code], [403, 'scope']); assert.match(r.d.error, /Nøglen må ikke styre/);
  r = await json('/api/widget/camera/have.jpg', { headers: bearer(readKey) });
  assert.deepEqual([r.r.status, r.d.code], [403, 'scope']);
  const l = (await json('/api/apikeys', { headers: { cookie: admin } })).d.keys.find((k) => k.id === readId);
  assert.ok(l.lastUsed > 0); assert.equal(l.lastIp, '127.0.0.1'); assert.equal(l.unused, false);
});

test('control: every control the owner may use, logged with the key\'s name; never unlock or open a gate', async () => {
  const cat = await json('/api/widget/catalog', { headers: bearer(ctlKey) });
  const lock = cat.d.controls.find((c) => c.id === 'lock.hoveddor');
  assert.deepEqual(lock.ops, ['lock'], 'unlock is not offered');
  assert.ok(!cat.d.controls.find((c) => c.id === 'cover.garageport')?.ops.includes('open'));
  assert.deepEqual(cat.d.cameras, []);
  const n0 = ha.calls.length;
  let r = await act(ctlKey, { entity: 'light.kokken_loft', action: 'toggle' });
  assert.equal(r.r.status, 200, JSON.stringify(r.d)); assert.equal(r.d.control.on, true);
  assert.deepEqual(ha.calls.slice(n0).map((m) => `${m.domain}.${m.service}`), ['light.toggle']);
  r = await act(ctlKey, { entity: 'lock.hoveddor', action: 'unlock', confirmed: true, auth: 'faceid', authAt: Date.now() });
  assert.deepEqual([r.r.status, r.d.code], [403, 'sensitive']);
  r = await act(ctlKey, { entity: 'cover.garageport', action: 'open', confirmed: true, auth: 'faceid', authAt: Date.now() });
  assert.deepEqual([r.r.status, r.d.code], [403, 'sensitive']);
  assert.equal(ha.calls.length - n0, 1, 'nothing else reached HA');
  const ev = await events();
  assert.ok(ev.includes('Styrescript (API-nøgle): Køkken Loft tændt'), ev.join(' | '));
  assert.ok(ev.some((e) => /^Styrescript \(API-nøgle\): afvist – Entré Hoveddør|^Styrescript \(API-nøgle\): afvist/.test(e)));
  const part = await json('/api/widget/summary?parts=controls&controls=light.kokken_loft', { headers: bearer(ctlKey) });
  assert.deepEqual(part.d.controls.map((c) => c.id), ['light.kokken_loft']);
});

test('admin: every camera too', async () => {
  const r = await fetch(`${base}/api/widget/camera/indgang.jpg`, { headers: bearer(adminKey) });
  assert.equal(r.status, 200);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), JPEG);
  assert.deepEqual((await json('/api/widget/catalog', { headers: bearer(adminKey) })).d.cameras.map((c) => c.id).sort(), ['have', 'indgang']);
});

test('only from the home network: refused through the tunnel and shown as "sidst afvist" with the name', async () => {
  let r = await json('/api/widget/summary', { headers: bearer(readKey, TUNNEL) });
  assert.deepEqual([r.r.status, r.d.code], [403, 'outside_key']);
  r = await json('/api/widget/summary', { headers: bearer(readKey, { 'cf-ray': 'abc' }) });
  assert.deepEqual([r.r.status, r.d.code], [403, 'outside_key'], 'any Cloudflare header counts');
  r = await json('/api/widget/summary?parts=status', { headers: bearer(adminKey, TUNNEL) });
  assert.equal(r.r.status, 200, 'a key made for use outside works');
  const l = await json('/api/apikeys', { headers: { cookie: admin } });
  assert.deepEqual([l.d.rejected.code, l.d.rejected.name, l.d.rejected.ip], ['outside_key', 'Home Assistant', '127.0.0.1']);
});

test('never in the URL, never as a cookie: only Authorization: Bearer counts', async () => {
  for (const q of ['key', 'token', 'access_token', 'api_key']) {
    const r = await json(`/api/widget/summary?${q}=${readKey}`);
    assert.deepEqual([r.r.status, r.d.code], [401, 'unauthorized'], q);
  }
  assert.equal((await json('/api/widget/summary', { headers: { cookie: `kr_session=${readKey}` } })).r.status, 401);
  assert.equal((await json('/api/widget/summary', { headers: { 'x-api-key': readKey } })).r.status, 401);
  assert.equal((await json('/api/apikeys', { headers: bearer(readKey) })).r.status, 401, 'an API key is no session');
  const bad = `kr_${'Z'.repeat(43)}`;
  const r = await json('/api/widget/summary', { headers: bearer(bad) });
  assert.deepEqual([r.r.status, r.d.code], [401, 'unauthorized']);
  const rej = (await json('/api/apikeys', { headers: { cookie: admin } })).d.rejected;
  assert.deepEqual([rej.code, rej.name], ['unauthorized', null]);
  assert.ok(!JSON.stringify(rej).includes('ZZZZ'), 'not even a part of an unknown key');
});

test('rate limits: 60 reads and 10 actions a minute per key, then 429 with Retry-After; other keys go on', async () => {
  const k = (await make({ name: 'Travl', level: 'control' })).token;
  for (let i = 0; i < 10; i++) assert.equal((await act(k, { entity: 'scene.godnat', action: 'activate' })).r.status, 200, `action ${i}`);
  const a = await act(k, { entity: 'scene.godnat', action: 'activate' });
  assert.deepEqual([a.r.status, a.d.code], [429, 'rate_limited']); assert.ok(Number(a.r.headers.get('retry-after')) >= 1);
  assert.equal((await act(ctlKey, { entity: 'scene.godnat', action: 'activate' })).r.status, 200, 'another key is not affected');
  let last = 0;
  for (let i = 0; i < 61; i++) last = (await fetch(`${base}/api/widget/summary?parts=status`, { headers: bearer(k) })).status;
  assert.equal(last, 429, 'the 61st read');
});

test('delete one: it stops at once, leaves the list, is audited; the others and the kr_dev_ keys work as before', async () => {
  const dev = await json('/api/devices', { method: 'POST', headers: { cookie: admin }, body: { name: 'Annas iPhone', scopes: ['read'] } });
  assert.match(dev.d.token, /^kr_dev_/); tokens.push(dev.d.token);
  assert.equal((await json(`/api/apikeys/${readId}`, { method: 'DELETE', headers: { cookie: plain } })).r.status, 403);
  assert.equal((await json(`/api/apikeys/${dev.d.device.id}`, { method: 'DELETE', headers: { cookie: admin } })).r.status, 404, 'not a device');
  assert.equal((await json(`/api/devices/${readId}`, { method: 'DELETE', headers: { cookie: admin } })).r.status, 404, 'and Enheder cannot touch a program key');
  const d = await json(`/api/apikeys/${readId}`, { method: 'DELETE', headers: { cookie: admin } });
  assert.equal(d.r.status, 200);
  const s = await json('/api/widget/summary', { headers: bearer(readKey) });
  assert.deepEqual([s.r.status, s.d.code], [401, 'revoked']); assert.match(s.d.error, /API-nøglen er slettet/);
  assert.equal((await json('/api/widget/summary?parts=status', { headers: bearer(ctlKey) })).r.status, 200);
  assert.equal((await json('/api/widget/summary?parts=status', { headers: bearer(dev.d.token) })).r.status, 200, 'kr_dev_ unchanged');
  const l = await json('/api/apikeys', { headers: { cookie: admin } });
  assert.ok(!l.d.keys.some((k) => k.id === readId));
  assert.deepEqual([l.d.rejected.code, l.d.rejected.name], ['revoked', 'Home Assistant']);
  assert.ok((await events()).includes('Admin: API-nøgle "Home Assistant" slettet'));
});

test('the log has the keys\' names, never a key', async () => {
  await new Promise((r) => setTimeout(r, 200));
  assert.match(log, /\[apikey\] afvist: "Home Assistant" \(k_[a-f0-9]+\) fra 127\.0\.0\.1: udefra/);
  assert.match(log, /\[apikey\] afvist: ukendt nøgle fra 127\.0\.0\.1/);
  assert.match(log, /\[apikey\] Styrescript \(admin\): light\.kokken_loft toggle/);
  for (const t of [...tokens, `kr_${'Z'.repeat(43)}`]) assert.ok(!log.includes(t) && !log.includes(t.slice(-20)), 'no key in the log');
  const ev = JSON.stringify((await json('/api/x/events?kind=device', { headers: { cookie: admin } })).d);
  for (const t of tokens) assert.ok(!ev.includes(t), 'nor in Hændelser');
});

test('client side: other apps\' keys – the shared format as Bearer, the old format as before; the generic adapter for Dantherm', async () => {
  const { keyHeaders, cleanKey } = await import('../server/adapters/util.js');
  const { json: generic } = await import('../server/adapters/generic.js');
  const http = await import('node:http');
  const legacy = (k) => ({ 'X-Api-Key': k });
  assert.deepEqual(keyHeaders(`fd_${'a'.repeat(43)}`, { prefixes: ['fd_'], legacy }), { Authorization: `Bearer fd_${'a'.repeat(43)}` });
  assert.deepEqual(keyHeaders('gammelNoegle123', { prefixes: ['fd_'], legacy }), { 'X-Api-Key': 'gammelNoegle123' });
  assert.deepEqual(keyHeaders(' Bearer sfha_x \n'), { Authorization: 'Bearer sfha_x' });
  assert.equal(cleanKey('bearer dth_abc'), 'dth_abc');
  let seen = null;
  const srv = http.createServer((q, r) => { seen = { url: q.url, auth: q.headers.authorization, x: q.headers['x-api-key'] }; r.writeHead(200, { 'content-type': 'application/json' }); r.end('{"mode":"auto"}'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${srv.address().port}/`;
    const metrics = [{ label: 'Drift', path: 'mode' }];
    let d = await generic.fetch({ base, secrets: { apiKey: 'dth_EKSEMPEL' }, options: { path: 'api/controller/state', header: 'Authorization', metrics } });
    assert.equal(d.metrics[0].value, 'auto');
    assert.deepEqual(seen, { url: '/api/controller/state', auth: 'Bearer dth_EKSEMPEL', x: undefined });
    await generic.fetch({ base, secrets: { apiKey: 'Bearer raa-token' }, options: { header: 'authorization', metrics } });
    assert.equal(seen.auth, 'Bearer raa-token', 'an old raw token works the same way');
    await generic.fetch({ base, secrets: { apiKey: 'abc' }, options: { header: 'X-Api-Key', metrics } });
    assert.deepEqual([seen.x, seen.auth], ['abc', undefined], 'other headers unchanged');
  } finally { srv.close(); }
});
