// Styring (1.74.0): the model of the three views (public/ny/js/styring-model.js – pure, runs here) and the server behind them:
// the whole Kontrolrum (temp DATA_DIR) against a fake Home Assistant with the owner's rooms (test/fake-styring-ha.js) –
// GET /api/x/home with the colour fields, every command reaching HA as the right service call, and the per-person view
// choice (PUT /api/me/prefs, only known keys and values). The browser side: tools/styring-check.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as M from '../public/ny/js/styring-model.js';
import { colorOf } from '../server/home.js';
import { cleanPrefs } from '../server/auth.js';
import { startFakeStyringHa } from './fake-styring-ha.js';
import { HOME } from './fixtures/styring-home.js';

const hide = new Set(['lys grupper']);
const built = (home = HOME, top = {}) => M.build({ placed: M.placeRooms(home.floors, hide), top });

test('model: every thing once – the light groups are the rooms\' "Alle lys", groups of no room are house-wide', () => {
  const m = built();
  const rowIds = m.rooms.flatMap((r) => r.things.map((e) => e.id));
  assert.equal(new Set(rowIds).size, rowIds.length, 'no thing twice');
  for (const id of ['light.alt_lys_badevaerelse', 'light.stuen_lys', 'light.spots_spisestue', 'light.alt_udelys']) assert.ok(!rowIds.includes(id), `${id} is not a row`);
  const bad = m.rooms.find((r) => r.name === 'Badeværelse');
  assert.deepEqual(bad.groups.map((e) => e.id), ['light.alt_lys_badevaerelse']);
  assert.deepEqual(M.lampIds(bad).sort(), ['light.bad_midt', 'light.badevaerelse', 'light.spejl']);
  // "Lille Wc" (a group with the same name as the room's lamp) is that lamp again: left out
  assert.equal(m.rooms.find((r) => r.name === 'Lille Wc').groups.length, 0);
  assert.deepEqual(m.houseGroups.map((e) => e.name).sort(), ['Alt lys i huset', 'Alt udelys', 'Garage (alle pærer)', 'Spot gang']);
  assert.ok(!m.rooms.some((r) => r.name === 'Lys grupper' || r.name === 'Hele huset'), 'pseudo-rooms are not rooms');
  // a group learnt as "top" (over lamps with rows of their own) is a group too
  const top = built(HOME, { 'light.stue': 'top' });
  assert.ok(top.rooms.find((r) => r.name === 'Stue').groups.some((e) => e.id === 'light.stue'));
});

test('model: kinds, states in words, counts', () => {
  const k = (id, name, s = 'off') => M.kindOf({ id, name, s });
  assert.equal(k('switch.koleskab', 'Køleskabet Garagen'), 'apparat');
  assert.equal(k('switch.julekaede', 'Julekæde brændeskur'), 'lys');
  assert.equal(k('switch.qlima', 'Qlima Garagen'), 'klima');
  assert.equal(k('fan.blaeser', 'Blæser'), 'klima');
  assert.equal(k('lock.dor', 'Dør'), 'laas');
  assert.equal(M.stateText({ id: 'light.x', s: 'on', b: 40 }), 'Tændt · 40 %');
  assert.equal(M.stateText({ id: 'light.x', s: 'unavailable' }), 'Ikke tilgængelig');
  assert.equal(M.stateText({ id: 'lock.x', s: 'unlocked' }), 'Ulåst');
  assert.equal(M.stateText({ id: 'cover.x', s: 'open', pos: 40 }), '40 % åben');
  assert.equal(M.stateText({ id: 'light.x', s: 'off' }, 'Tænder…'), 'Tænder…');
  const m = built();
  assert.equal(m.lightsOn, 6, 'the six lamps lit in the fixture (Spisestue 5 + udelys ved carport)');
  assert.equal(m.locksOpen, 1);
  assert.ok(M.unsafe({ id: 'lock.x', s: 'unlocked' }) && !M.isOn({ id: 'lock.x', s: 'unlocked' }));
  assert.equal(m.rooms.find((r) => r.name === 'Stue').scenes.length, 42);
});

test('model: scenes – the most used first, searchable', () => {
  const sc = [{ id: 'a', name: 'Hygge' }, { id: 'b', name: 'Film' }, { id: 'c', name: 'Jul' }];
  const o = M.sceneOrder(sc, { c: 3, b: 1 });
  assert.deepEqual(o.top.map((s) => s.id), ['c', 'b']);
  assert.deepEqual(o.all.map((s) => s.id), ['a', 'b', 'c'], 'the full list keeps HA\'s order');
  assert.ok(M.matches('kok', 'Køkken'));
  assert.ok(M.matches('stue jul', 'Stue', 'Jul'));
  assert.ok(!M.matches('bad', 'Stue'));
});

test('patch markers: the skeleton hides the parts, so a state change is a part change', () => {
  const a = `<div>${M.part('r:1', '<p data-st-p="r:1">Tændt</p>')}${M.part('r:2', '<p data-st-p="r:2">Slukket</p>')}</div>`;
  const b = `<div>${M.part('r:1', '<p data-st-p="r:1">Slukket</p>')}${M.part('r:2', '<p data-st-p="r:2">Slukket</p>')}</div>`;
  const A = M.split(a); const B = M.split(b);
  assert.equal(A.skel, B.skel);
  assert.notEqual(A.map.get('r:1'), B.map.get('r:1'));
  assert.equal(A.map.get('r:2'), B.map.get('r:2'));
  assert.notEqual(M.split('<div class="x">').skel, M.split('<div class="y">').skel);
});

test('colour fields and prefs are cleaned', () => {
  assert.deepEqual(colorOf({ ct: [2200, 6500], col: true, k: 3000.4, hs: [30.2, 80] }), { ct: [2200, 6500], col: true, k: 3000, hs: [30, 80] });
  assert.deepEqual(colorOf({ ct: [null, null], col: false, k: null, hs: null }), {});
  assert.deepEqual(cleanPrefs({ styringView: 'B', evil: '<x>' }), { styringView: 'B' });
  assert.deepEqual(cleanPrefs({ styringView: 'Z' }), {});
});

// ---------------------------------------------------------------------------------------------- the server with a fake HA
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
const ha = await startFakeStyringHa();
const [PORT, P1, P2] = await freePorts(3);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-styring-'));
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ha: { url: ha.url } }));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ _ha: { mode: 'token', token: 'fake-token' } }), { mode: 0o600 });
const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
test.after(async () => { await new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); }); ha.close(); fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const json = async (url, opts = {}) => { const r = await fetch(`${base}${url}`, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined }); return { r, d: await r.json().catch(() => null) }; };
let admin;
const set = (body) => json('/api/x/home/set', { method: 'POST', headers: { cookie: admin }, body });
const last = () => ha.calls.at(-1);

test('server: Styring\'s data from the fake HA, with the colour a lamp can do', async () => {
  const s = await json('/api/auth/setup', { method: 'POST', body: { username: 'admin', password: 'hemmelig1', name: 'Admin' } });
  assert.equal(s.r.status, 200, log);
  admin = cookieOf(s.r);
  let d = null;
  for (let i = 0; i < 100; i++) { const r = await json('/api/x/home', { headers: { cookie: admin } }); if (r.r.status === 200) { d = r.d; break; } await new Promise((res) => setTimeout(res, 100)); }
  assert.ok(d, log);
  const ents = d.floors.flatMap((g) => g.areas).flatMap((a) => a.entities);
  const sofa = ents.find((e) => e.id === 'light.sofa_stuen'); const gang = ents.find((e) => e.id === 'light.gang');
  assert.deepEqual(sofa.ct, [2200, 6500]); assert.equal(sofa.col, true);
  assert.equal(gang.k, 3000); assert.equal(gang.b, 90);
  assert.ok(!('ct' in ents.find((e) => e.id === 'light.kontor')), 'a lamp without colour sends no colour fields');
});

test('server: every Styring command reaches HA as its service call', async () => {
  const cases = [
    [{ id: 'light.kontor', op: 'toggle' }, 'light', 'toggle', ['light.kontor']],
    [{ id: 'light.gang', op: 'brightness', value: 40 }, 'light', 'turn_on', ['light.gang'], { brightness_pct: 40 }],
    [{ id: 'light.gang', op: 'color_temp', value: 2700 }, 'light', 'turn_on', ['light.gang'], { color_temp_kelvin: 2700 }],
    [{ id: 'light.sofa_stuen', op: 'color', value: [230, 80] }, 'light', 'turn_on', ['light.sofa_stuen'], { hs_color: [230, 80] }],
    [{ id: 'light.gang,light.spisebord', op: 'off' }, 'light', 'turn_off', ['light.gang', 'light.spisebord']],
    [{ id: 'switch.koleskab_garagen', op: 'toggle' }, 'switch', 'toggle', ['switch.koleskab_garagen']],
    [{ id: 'lock.hoveddoren', op: 'unlock' }, 'lock', 'unlock', ['lock.hoveddoren']],
    [{ id: 'lock.hoveddoren', op: 'lock' }, 'lock', 'lock', ['lock.hoveddoren']],
    [{ id: 'cover.kontor_rullegardin', op: 'close' }, 'cover', 'close_cover', ['cover.kontor_rullegardin']],
    [{ id: 'cover.kontor_rullegardin', op: 'position', value: 40 }, 'cover', 'set_cover_position', ['cover.kontor_rullegardin'], { position: 40 }],
    [{ id: 'vacuum.robot', op: 'start' }, 'vacuum', 'start', ['vacuum.robot']],
    [{ id: 'fan.blaeser', op: 'toggle' }, 'fan', 'toggle', ['fan.blaeser']],
    [{ id: 'scene.stue_15', op: 'activate' }, 'scene', 'turn_on', ['scene.stue_15']],
  ];
  for (const [body, domain, service, ids, data] of cases) {
    const r = await set(body);
    assert.equal(r.r.status, 200, `${JSON.stringify(body)}: ${JSON.stringify(r.d)}`);
    const c = last();
    assert.deepEqual([c.domain, c.service, c.ids], [domain, service, ids], JSON.stringify(body));
    if (data) assert.deepEqual(c.data, data);
  }
  const off = await set({ alloff: true, area: 'spisestue' });
  assert.equal(off.d.n, 5); assert.deepEqual([last().domain, last().service], ['light', 'turn_off']);
  // refused: a colour out of range, an id HA's areas do not list, a mixed list
  for (const body of [{ id: 'light.gang', op: 'color_temp', value: 99999 }, { id: 'light.gang', op: 'color', value: [400, 10] }, { id: 'light.ikke_her', op: 'toggle' }, { id: 'light.gang,switch.fryser', op: 'off' }]) {
    assert.equal((await set(body)).r.status, 400, JSON.stringify(body));
  }
});

test('server: the view choice is saved per person, only known values', async () => {
  const r = await json('/api/me/prefs', { method: 'PUT', headers: { cookie: admin }, body: { styringView: 'C', other: 'x' } });
  assert.equal(r.r.status, 200); assert.deepEqual(r.d.prefs, { styringView: 'C' });
  assert.equal((await json('/api/me', { headers: { cookie: admin } })).d.user.prefs.styringView, 'C');
  await json('/api/me/prefs', { method: 'PUT', headers: { cookie: admin }, body: { styringView: 'nonsense' } });
  assert.deepEqual((await json('/api/me', { headers: { cookie: admin } })).d.user.prefs, {});
  assert.equal((await json('/api/me/prefs', { method: 'PUT', body: { styringView: 'A' } })).r.status, 401);
});
