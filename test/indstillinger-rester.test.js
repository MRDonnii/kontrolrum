// 1.103.1 (the review of 1.103.0) against the whole server:
// - a stored login, key or token never follows an address to another host by itself: a family house's token is deleted
//   (and Indstillinger says so), a service's login and Home Assistant's ask first (409 keepLogin) – keep or clear;
// - fields of the real settings.json that the schema does not know do not stop a block from being saved, when a form
//   sends them back unchanged (or not at all): every block is saved from a copy of the defaults with an unknown field in
//   every object, and every unknown field is still there afterwards.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mergeSettings } from '../server/defaults.js';
import { SCHEMA } from '../server/settingsvalidate.js';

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
const plainObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

const [PORT, P1, P2, DEAD] = await freePorts(4);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-rester-'));
const here = `http://127.0.0.1:${DEAD}`, other = `http://localhost:${DEAD}`; // two hosts, nothing listens on either

// A copy of the defaults where every address points at the dead port (no real machine is ever asked), and every object the
// schema describes gets a field it does not know – as an older version or a hand edit could have left in settings.json.
const EXTRA = 'gammel værdi';
function addExtras(spec, v) {
  if (!spec || v == null) return;
  if (spec.t === 'obj' && plainObj(v)) { v.ekstraFelt = EXTRA; for (const [k, sub] of Object.entries(spec.keys)) addExtras(sub, v[k]); }
  else if (spec.t === 'list' && Array.isArray(v)) v.forEach((x) => addExtras(spec.of, x));
  else if (spec.t === 'map' && plainObj(v)) Object.values(v).forEach((x) => addExtras(spec.of, x));
}
function countExtras(spec, v) {
  if (!spec || v == null) return 0;
  if (spec.t === 'obj' && plainObj(v)) return (v.ekstraFelt === EXTRA ? 1 : 0) + Object.entries(spec.keys).reduce((n, [k, sub]) => n + countExtras(sub, v[k]), 0);
  if (spec.t === 'list' && Array.isArray(v)) return v.reduce((n, x) => n + countExtras(spec.of, x), 0);
  if (spec.t === 'map' && plainObj(v)) return Object.values(v).reduce((n, x) => n + countExtras(spec.of, x), 0);
  return 0;
}
// a filled-in example installation (test/fixtures/site-example.json): the program's own defaults are almost empty
const SITE = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'site-example.json'), 'utf8'));
const { fallbacks: _fb, ...FULL } = mergeSettings(null, SITE);
const start = JSON.parse(JSON.stringify(FULL).replace(/"https?:\/\/[^/"]+/g, `"${here}`));
start.familyHa.items.push({ id: 'hus-b', name: 'Hus B', place: 'Eksempelby', url: `${here}/b` });
for (const [k, spec] of Object.entries(SCHEMA)) addExtras(spec, start[k]);
start.gammelNoegle = { fra: 'en ældre version' };
const EXTRAS = Object.fromEntries(Object.entries(SCHEMA).map(([k, spec]) => [k, countExtras(spec, start[k])]));
assert.ok(Object.values(EXTRAS).reduce((a, b) => a + b, 0) > 40, 'the copy has unknown fields all over');

const LOGIN = { apiKey: 'demo-noegle-123', loginUser: 'demo', loginPass: 'demo-kode-456' };
const HA_TOKEN = 'eyJ.demo-ha-token.Qw1';
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify(start));
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([
  { id: 'arr', name: 'Eksempel-arr', group: 'medier', url: `${here}/arr/`, adapter: 'sonarr', loginType: 'servarr', probe: 'none' },
  { id: 'kort', name: 'Eksempel-kort', group: 'hjem', url: `${here}/kort/`, probe: 'none' },
]));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ arr: LOGIN, _ha: { mode: 'token', token: HA_TOKEN } }));
fs.writeFileSync(path.join(dataDir, 'migrations.json'), JSON.stringify({ apps178: true }));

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
const disk = (f) => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8'));
const put = (p, body) => json(p, { method: 'PUT', headers: { cookie: admin }, body });

// ---- what the Indstillinger forms send (read from public/app.js, as the browser builds it in the "settings" form) ----
const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const formFields = [...app.matchAll(/set(Field|Num|Lines|Json)\('([\w.]+)'/g)].map((m) => ({ kind: m[1], name: m[2] }));
const carKeys = [...app.slice(app.indexOf('const CAR_FIELDS = {'), app.indexOf('};', app.indexOf('const CAR_FIELDS = {'))).matchAll(/(\w+): '/g)].map((m) => m[1]);
formFields.push(...carKeys.map((k) => ({ kind: 'Field', name: `car.${k}` })), { kind: 'Multi', name: 'overview.vehicleCams' }, { kind: 'Field', name: 'music.defaultPlayer' });
const at = (o, name) => name.split('.').reduce((x, k) => x?.[k], o);
function formValue(kind, v) {
  if (kind === 'Lines' || kind === 'Multi') return Array.isArray(v) ? v : [];
  if (kind === 'Json') return v ?? {};
  if (kind === 'Num') return typeof v === 'number' ? v : undefined;
  return String(v ?? '');
}

test('every block of Indstillinger saves from a copy of the defaults with unknown fields, and the unknown fields stay', async () => {
  assert.ok(formFields.length > 60, `the forms' fields were found (${formFields.length})`);
  const blocks = {};
  for (const { kind, name } of formFields) {
    const v = formValue(kind, at(start, name)); if (v === undefined) continue;
    const parts = name.split('.'); let o = (blocks[parts[0]] ||= {});
    if (parts.length === 1) { blocks[parts[0]] = { [name]: v }; continue; }
    o = (blocks[parts[0]][parts[0]] ||= {});
    for (const k of parts.slice(1, -1)) o = (o[k] ||= {});
    o[parts.at(-1)] = v;
  }
  // the two lists written one per line send the saved item's other fields back unchanged (app.js keepExtra)
  blocks.groups = { groups: start.groups.map((g) => ({ ...g })) };
  blocks.calendars = { calendars: start.calendars.map((c) => ({ ...c })), calendarDays: start.calendarDays };
  for (const [block, body] of Object.entries(blocks)) {
    const r = await put('/api/settings', body);
    assert.equal(r.r.status, 200, `${block}: ${r.text.slice(0, 200)}`);
  }
  const saved = disk('settings.json');
  for (const [k, spec] of Object.entries(SCHEMA)) assert.equal(countExtras(spec, saved[k]), EXTRAS[k], `${k}: the unknown fields are kept`);
  assert.deepEqual(saved.gammelNoegle, start.gammelNoegle);
  assert.equal(saved.familyHa.items.find((h) => h.id === 'hus-b').ekstraFelt, EXTRA);
  // an unknown field that is new, or changed, is still refused – and nothing is saved
  const g = start.groups.map((x) => ({ ...x }));
  g[0].ekstraFelt = 'ændret';
  let r = await put('/api/settings', { groups: g });
  assert.equal(r.r.status, 400); assert.match(r.d.error, /ukendt felt "ekstraFelt"/);
  r = await put('/api/settings', { overview: { nytFelt: 1 } });
  assert.equal(r.r.status, 400); assert.match(r.d.error, /ukendt felt "nytFelt"/);
  assert.deepEqual(disk('settings.json').groups, saved.groups);
});

test('a family house that moves to another host loses its token, and Indstillinger says so; a house that is gone takes its token', async () => {
  const view = async () => (await json('/api/x/familyha/settings', { headers: { cookie: admin } })).d.items;
  const ids = start.familyHa.items.filter((h) => !h.own).map((h) => h.id);
  for (const id of ids) assert.equal((await json('/api/x/familyha/token', { method: 'POST', headers: { cookie: admin }, body: { id, token: `eyJ.demo-${id}.Zx9` } })).r.status, 200);
  const [moved, ...stay] = ids; // the first house moves to another host; hus-b only gets another path on the same host
  const items = disk('settings.json').familyHa.items.map((h) => (h.id === moved ? { ...h, url: `${other}/` } : h.id === 'hus-b' ? { ...h, url: `${here}/b2` } : h));
  const t0 = Date.now();
  const saved1 = await put('/api/settings', { familyHa: { items } });
  assert.equal(saved1.r.status, 200);
  // the answer names the houses this save took the token from (no clock comparison on the page)
  assert.deepEqual(saved1.d.famCleared, [items.find((h) => h.id === moved).name]);
  assert.equal(disk('settings.json').famCleared, undefined, 'not saved as a setting');
  let v = await view();
  const m = v.find((h) => h.id === moved);
  assert.equal(m.hasToken, false); assert.ok(m.tokenCleared >= t0, 'marked: deleted because of the new address'); assert.equal(m.tokenAt, null);
  for (const id of stay) { const h = v.find((x) => x.id === id); assert.equal(h.hasToken, true, id); assert.equal(h.tokenCleared, null); }
  const sec = disk('secrets.json')._familyHa;
  assert.equal(sec[moved].token, undefined, 'the token is gone from secrets.json');
  assert.equal(sec['hus-b'].token, 'eyJ.demo-hus-b.Zx9');
  // a new token takes the mark away
  await json('/api/x/familyha/token', { method: 'POST', headers: { cookie: admin }, body: { id: moved, token: 'eyJ.demo-ny.Zx9' } });
  v = await view();
  assert.equal(v.find((h) => h.id === moved).hasToken, true); assert.equal(v.find((h) => h.id === moved).tokenCleared, null);
  // hus-b is taken out: its token goes too; put back (same id, same address) it has none
  assert.equal((await put('/api/settings', { familyHa: { items: items.filter((h) => h.id !== 'hus-b').map((h) => (h.id === moved ? { ...h, url: `${other}/` } : h)) } })).r.status, 200);
  assert.equal(disk('secrets.json')._familyHa['hus-b'], undefined);
  assert.equal((await put('/api/settings', { familyHa: { items: disk('settings.json').familyHa.items.concat({ id: 'hus-b', name: 'Hus B', url: `${here}/b2` }) } })).r.status, 200);
  assert.equal((await view()).find((h) => h.id === 'hus-b').hasToken, false);
  // a "slettet – ny adresse" mark goes with its house, and Fjern takes it away
  await json('/api/x/familyha/token', { method: 'POST', headers: { cookie: admin }, body: { id: 'hus-b', token: 'eyJ.demo-b2.Zx9' } });
  const moveB = (url) => disk('settings.json').familyHa.items.map((h) => (h.id === 'hus-b' ? { ...h, url } : h));
  assert.deepEqual((await put('/api/settings', { familyHa: { items: moveB(`${other}/b`) } })).d.famCleared, ['Hus B']);
  assert.ok((await view()).find((h) => h.id === 'hus-b').tokenCleared);
  assert.equal((await json('/api/x/familyha/token', { method: 'POST', headers: { cookie: admin }, body: { id: 'hus-b', token: '' } })).r.status, 200);
  assert.equal((await view()).find((h) => h.id === 'hus-b').tokenCleared, null);
  await json('/api/x/familyha/token', { method: 'POST', headers: { cookie: admin }, body: { id: 'hus-b', token: 'eyJ.demo-b3.Zx9' } });
  await put('/api/settings', { familyHa: { items: moveB(`${here}/b`) } });
  assert.ok(disk('secrets.json')._familyHa['hus-b'].cleared);
  await put('/api/settings', { familyHa: { items: disk('settings.json').familyHa.items.filter((h) => h.id !== 'hus-b') } });
  assert.equal(disk('secrets.json')._familyHa['hus-b'], undefined, 'the mark is gone with the house');
  // the log names the house, never the token
  const ev = await json('/api/x/events', { headers: { cookie: admin } });
  if (ev.r.status === 200) assert.ok(!ev.text.includes('eyJ.demo'), 'no token in the log');
  assert.ok(!log.includes('eyJ.demo'));
});

test('a service on another host: the server asks before its login follows (keep or clear); the same host needs no answer', async () => {
  const svcDisk = () => disk('services.json').find((s) => s.id === 'arr');
  // same host, another path: no question, the login stays
  let r = await put('/api/services/arr', { url: `${here}/arr2/` });
  assert.equal(r.r.status, 200);
  assert.deepEqual(disk('secrets.json').arr, LOGIN);
  // another host: 409 with the hosts, nothing saved, no secret in the answer
  r = await put('/api/services/arr', { url: `${other}/arr/` });
  assert.equal(r.r.status, 409);
  assert.deepEqual(r.d.keepLogin, { name: 'Eksempel-arr', hosts: [`localhost:${DEAD}`] });
  for (const s of Object.values(LOGIN)) assert.ok(!r.text.includes(s));
  assert.equal(svcDisk().url, `${here}/arr2/`);
  // the API-URL counts too; "Behold login" keeps it
  r = await put('/api/services/arr', { apiUrl: `${other}/api/` });
  assert.equal(r.r.status, 409);
  r = await put('/api/services/arr', { apiUrl: `${other}/api/`, keepLogin: true });
  assert.equal(r.r.status, 200);
  assert.equal(svcDisk().apiUrl, `${other}/api/`); assert.deepEqual(disk('secrets.json').arr, LOGIN);
  // the address follows to a host the login already goes to (the API-URL's): no question
  assert.equal((await put('/api/services/arr', { url: `${other}/arr/` })).r.status, 200);
  // plain http on a host the login only knew over https asks too (it would cross the network unencrypted); https is fine
  assert.equal((await put('/api/services/arr', { url: 'https://127.0.0.3:9/arr/', keepLogin: true })).r.status, 200);
  r = await put('/api/services/arr', { apiUrl: 'http://127.0.0.3:9/api/' });
  assert.equal(r.r.status, 409); assert.deepEqual(r.d.keepLogin.hosts, ['http://127.0.0.3:9']);
  assert.equal((await put('/api/services/arr', { apiUrl: 'https://127.0.0.3:9/api/' })).r.status, 200);
  // a third host, "Slet login": saved, and the login is gone
  r = await put('/api/services/arr', { url: 'http://127.0.0.2:9/arr/', keepLogin: false });
  assert.equal(r.r.status, 200);
  assert.equal(svcDisk().url, 'http://127.0.0.2:9/arr/');
  assert.equal(disk('secrets.json').arr, undefined);
  assert.deepEqual(r.d.secretsSet || [], []);
  // a service without a stored login is never asked
  assert.equal((await put('/api/services/kort', { url: `${other}/kort/` })).r.status, 200);
});

test('Home Assistant on another host: the server asks before its login follows; "Slet login" disconnects', async () => {
  const ha = disk('settings.json').ha;
  // same host: no question
  assert.equal((await put('/api/settings', { ha: { url: `${here}/` } })).r.status, 200);
  let r = await put('/api/settings', { ha: { url: other } });
  assert.equal(r.r.status, 409);
  assert.deepEqual(r.d.keepLogin, { name: 'Home Assistant', hosts: [`localhost:${DEAD}`] });
  assert.ok(!r.text.includes(HA_TOKEN));
  assert.equal(disk('settings.json').ha.url, `${here}/`, 'nothing saved');
  assert.equal(disk('secrets.json')._ha.token, HA_TOKEN);
  // "Nulstil til standard" asks the same way (keepLogin is the route's own key, not a setting)
  r = await put('/api/settings', { ha: { url: other }, keepLogin: true });
  assert.equal(r.r.status, 200); assert.equal(disk('secrets.json')._ha.token, HA_TOKEN);
  assert.equal(r.d.keepLogin, undefined, 'keepLogin is not saved as a setting');
  r = await put('/api/settings', { ha: { url: `${here}` }, keepLogin: false });
  assert.equal(r.r.status, 200);
  assert.equal(disk('secrets.json')._ha, undefined, 'the login is gone');
  assert.equal(disk('settings.json').ha.browserUrl, ha.browserUrl);
  // without a login there is nothing to ask
  assert.equal((await put('/api/settings', { ha: { url: other } })).r.status, 200);
  assert.ok(!log.includes(HA_TOKEN));
});
