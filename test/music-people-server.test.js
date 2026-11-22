// Music Assistant per person through the whole Kontrolrum server (server/index.js + server/masspeople.js), against a fake
// Music Assistant with a user per token: an administrator adds, renames, links and removes persons under Indstillinger →
// Musik; a token is checked against Music Assistant before it is saved, kept in secrets.json only, and never sent to a
// browser or written to the log; the Musik page is offered the persons with a token; every music user may pick any of
// them, the server refuses unknown ones, and the music goes as the chosen person while the speakers stay shared.
// By Claude AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startFakeMass } from './fake-mass.js';
import { startFakeHa } from './fake-cams.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHARED_TOKEN = 'server-shared-token-secret';
const TOKEN_A = 'person-a-token-secret'; const TOKEN_B = 'person-b-token-secret';
const TOKENS = [SHARED_TOKEN, TOKEN_A, TOKEN_B];
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };
const own = (user) => [{ item_id: user, uri: `library://album/${user}`, name: `Album for ${user}`, media_type: 'album' }];

const f = await startFakeMass({ token: SHARED_TOKEN, users: { [TOKEN_A]: 'person_a', [TOKEN_B]: 'person_b' },
  players: [{ player_id: 'stue_id', name: 'Stue', type: 'player', available: true, powered: true, playback_state: 'idle', volume_level: 30 }],
  queues: [{ queue_id: 'stue_id', active: true, display_name: 'Stue', items: 0 }],
  handlers: { 'music/albums/library_items': (_, user) => own(user), 'music/search': (_, user) => ({ albums: own(user) }) } });
const ha = await startFakeHa([], {});
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-musicpeople-'));
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([{ id: 'music-assistant', name: 'Music Assistant', group: 'media', url: f.url, adapter: 'musicassistant' }]));
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ha: { url: ha.url } }));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ _ha: { mode: 'token', token: 'fake-token' }, 'music-assistant': { token: SHARED_TOKEN } }), { mode: 0o600 });
const PORT = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const base = `http://127.0.0.1:${PORT}`;
let log = '';
const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: '', KR_MASS_WARM_MS: '0' } });
child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
assert.ok(await until(async () => { try { return (await fetch(`${base}/healthz`)).ok; } catch { return false; } }, 15_000), log);
test.after(async () => { await new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); }); ha.close(); f.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

const call = async (url, { cookie, method, body } = {}) => {
  const r = await fetch(base + url, { method: method || (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let d = null; try { d = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, d, text };
};
const noToken = (text, where) => { for (const t of TOKENS) assert.ok(!text.includes(t), `a token in ${where}`); };
const read = (file) => fs.readFileSync(path.join(dataDir, file), 'utf8');
let admin; let viewer; let viewerId; let stue;
const lib = (cookie, person) => call('/api/music/ws', { cookie, body: { person, msg: { type: 'call_service', domain: 'music_assistant', service: 'get_library', service_data: { media_type: 'album', limit: 5 }, return_response: true } } });

test('an administrator adds persons; a token is checked first and stays on the server', async () => {
  const r = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'hemmelig1', name: 'Admin' }) });
  admin = (r.headers.get('set-cookie') || '').split(';')[0];
  const u = await call('/api/users', { cookie: admin, body: { username: 'viewer', password: 'hemmelig1', role: 'user', groups: [], panels: { home: true }, rights: { control: false } } });
  assert.equal(u.status, 200, u.text); viewerId = u.d.id;
  const lr = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'viewer', password: 'hemmelig1' }) });
  viewer = (lr.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(await until(async () => ((await call('/api/music/hass', { cookie: admin })).d?.players || []).length === 1), 'direct connection up');
  stue = (await call('/api/music/hass', { cookie: admin })).d.players[0];

  const bad = await call('/api/music-people', { cookie: admin, body: { name: 'Person A', token: 'wrong-token-secret' } });
  assert.equal(bad.status, 400);
  assert.match(bad.d.error, /Music Assistant afviste tokenet/);
  assert.ok(!bad.text.includes('wrong-token-secret'));
  assert.deepEqual((await call('/api/music-people', { cookie: admin })).d.people, [], 'nothing saved');

  const a = await call('/api/music-people', { cookie: admin, body: { name: 'Person A', token: TOKEN_A } });
  assert.equal(a.status, 200, a.text);
  noToken(a.text, 'the answer');
  assert.deepEqual(a.d.people.map((p) => [p.id, p.name, p.tokenSet, p.maUser]), [['person-a', 'Person A', true, 'person_a']]);
  const b = await call('/api/music-people', { cookie: admin, body: { name: 'Person B' } });
  assert.deepEqual(b.d.people.map((p) => [p.id, p.tokenSet]), [['person-a', true], ['person-b', false]]);
  assert.equal((await call('/api/music-people/person-b/token', { cookie: admin, body: { token: TOKEN_B } })).status, 200);

  const list = await call('/api/music-people', { cookie: admin });
  noToken(list.text, 'the admin list');
  assert.ok(list.d.users.some((x) => x.id === viewerId));
  assert.ok(read('secrets.json').includes(TOKEN_A) && read('secrets.json').includes(TOKEN_B), 'kept in secrets.json');
  noToken(read('settings.json'), 'settings.json');
  for (const file of fs.readdirSync(dataDir).filter((x) => x !== 'secrets.json' && fs.statSync(path.join(dataDir, x)).isFile())) {
    for (const t of [TOKEN_A, TOKEN_B]) assert.ok(!read(file).includes(t), `a person's token in ${file}`);
  }
  // not for others
  assert.equal((await call('/api/music-people', { cookie: viewer })).status, 403);
  assert.equal((await call('/api/music-people', { cookie: viewer, body: { name: 'X', token: TOKEN_A } })).status, 403);
});

test('the Musik page is offered the persons, and no page gets a token', async () => {
  for (const cookie of [admin, viewer]) {
    const h = await call('/api/music/hass', { cookie });
    assert.deepEqual(h.d.people, [{ id: 'faelles', name: 'Fælles' }, { id: 'person-a', name: 'Person A' }, { id: 'person-b', name: 'Person B' }]);
    assert.equal(h.d.person, 'faelles');
    noToken(h.text, '/api/music/hass');
    noToken((await call('/api/bootstrap', { cookie })).text, '/api/bootstrap');
  }
  // a Kontrolrum user linked to a person starts as them
  const put = await call('/api/music-people/person-b', { cookie: admin, method: 'PUT', body: { user: viewerId } });
  assert.equal(put.status, 200, put.text);
  assert.equal((await call('/api/music/hass', { cookie: viewer })).d.person, 'person-b');
  assert.equal((await call('/api/music/hass', { cookie: admin })).d.person, 'faelles');
  assert.equal((await call('/api/music-people/person-b', { cookie: admin, method: 'PUT', body: { user: 'nobody' } })).status, 400);
});

test('every music user may pick any person; the music goes as them, the speakers stay shared', async () => {
  const names = async (cookie, person) => { const r = await lib(cookie, person); assert.equal(r.status, 200, r.text); return r.d.result.response.items.map((x) => x.name); };
  assert.deepEqual(await names(viewer), ['Album for kontrolrum'], 'nothing chosen = Fælles');
  assert.deepEqual(await names(viewer, 'faelles'), ['Album for kontrolrum']);
  assert.deepEqual(await names(viewer, 'person-a'), ['Album for person_a']);
  assert.deepEqual(await names(admin, 'person-b'), ['Album for person_b']);
  assert.deepEqual(await names(viewer, 'person-a'), ['Album for person_a'], 'from Person A\'s own kept answers');
  for (const person of ['nobody', '../x', 42, 'faelles-2']) {
    const r = await lib(viewer, person);
    assert.equal(r.status, 400); assert.match(r.d.error, /Ukendt person/);
  }
  const s = await call('/api/music/search?q=noget&person=person-a', { cookie: viewer });
  assert.deepEqual(s.d.groups[0].items.map((x) => x.name), ['Album for person_a']);
  assert.equal((await call('/api/music/library?type=album&person=nobody', { cookie: viewer })).status, 400);
  // played as the person on the shared speaker; transport on the server's own connection
  assert.equal((await call('/api/music/play', { cookie: admin, body: { player: stue, uri: 'library://album/9', type: 'album', person: 'person-a' } })).status, 200);
  const play = f.byUser.filter((x) => x.command === 'player_queues/play_media').at(-1);
  assert.deepEqual([play.user, play.args.queue_id], ['person_a', 'stue_id']);
  const n = f.byUser.length;
  const ws = await call('/api/music/ws', { cookie: admin, body: { person: 'person-a', msg: { type: 'call_service', domain: 'media_player', service: 'media_pause', target: { entity_id: stue } } } });
  assert.equal(ws.status, 200, ws.text);
  assert.deepEqual(f.byUser.slice(n).map((x) => [x.command, x.user]), [['players/cmd/pause', 'kontrolrum']]);
  // the rights still hold: the viewer may not control things, whoever is chosen
  const deny = await call('/api/music/ws', { cookie: viewer, body: { person: 'person-a', msg: { type: 'call_service', domain: 'music_assistant', service: 'play_media', service_data: { media_id: 'library://track/1' }, target: { entity_id: stue } } } });
  assert.equal(deny.status, 403);
});

test('blank + Gem removes a token, a person can be renamed and deleted, and no token is ever logged', async () => {
  const r = await call('/api/music-people/person-a/token', { cookie: admin, body: { token: '' } });
  assert.equal(r.status, 200);
  assert.equal(r.d.people.find((p) => p.id === 'person-a').tokenSet, false);
  assert.ok(!read('secrets.json').includes(TOKEN_A), 'gone from secrets.json');
  assert.deepEqual((await call('/api/music/hass', { cookie: viewer })).d.people.map((p) => p.id), ['faelles', 'person-b']);
  assert.match((await lib(viewer, 'person-a')).d.error, /ikke gemt et Music Assistant-token/);
  const ren = await call('/api/music-people/person-a', { cookie: admin, method: 'PUT', body: { name: 'Person C' } });
  assert.equal(ren.d.people.find((p) => p.id === 'person-a').name, 'Person C');
  assert.equal((await call('/api/music-people/person-b', { cookie: admin, method: 'DELETE' })).status, 200);
  assert.ok(!read('secrets.json').includes(TOKEN_B));
  assert.ok(!('_massPeople' in JSON.parse(read('secrets.json'))), 'no empty leftovers');
  assert.deepEqual((await call('/api/music/hass', { cookie: viewer })).d.people, [], 'no row with Fælles alone');
  assert.equal((await lib(viewer, 'person-b')).status, 400);
  assert.equal((await call('/api/music-people/person-b', { cookie: admin, method: 'DELETE' })).status, 404);
  noToken(log, 'the server log');
  assert.ok(!log.includes('wrong-token-secret'));
});
