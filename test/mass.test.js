// The direct connection to Music Assistant (server/mass.js) against a fake server, and its token field and status in
// Kontrolrum's settings. While no working token is stored the music keeps going through Home Assistant. By Claude AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MassClient } from '../server/mass.js';
import { startFakeMass } from './fake-mass.js';

// The client's retry/login timers are unref'd (the real server keeps the process alive). On Node 22 the
// test runner would otherwise see an empty event loop while a test waits for a retry.
const keepAlive = setInterval(() => {}, 60_000);
test.after(() => clearInterval(keepAlive));
import { startFakeHa } from './fake-cams.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FAST = { minDelay: 20, maxDelay: 80, refusedDelay: 60_000, loginMs: 800, callMs: 300, pingMs: 60_000 };
const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 15)); } return false; };
const PLAYERS = [{ player_id: 'a', name: 'Stue', playback_state: 'idle' }, { player_id: 'b', name: 'Køkken', playback_state: 'playing' }];

test('login: the players and queues are loaded, also when a long list arrives in parts', async (t) => {
  const f = await startFakeMass({ players: PLAYERS, queues: [{ queue_id: 'a' }] }); t.after(() => f.close());
  const c = new MassClient(FAST); t.after(() => c.close());
  c.configure({ url: f.url, token: 'good-token' });
  assert.equal(await c.settled(), 'connected');
  assert.deepEqual([...c.players.keys()], ['a', 'b']);
  assert.equal(c.queues.size, 1);
  assert.equal(c.version, '9.9.9');
});

test('a refused token is reported and not tried again and again, a new one connects at once', async (t) => {
  const f = await startFakeMass(); t.after(() => f.close());
  const c = new MassClient(FAST); t.after(() => c.close());
  c.configure({ url: f.url, token: 'wrong-token' });
  assert.equal(await c.settled(), 'refused');
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(f.logins.length, 1);
  assert.ok(!JSON.stringify(c.publicStatus()).includes('wrong-token'));
  c.configure({ url: f.url, token: 'good-token' });
  assert.equal(await c.settled(), 'connected');
});

test('a lost connection comes back by itself, with the players read again', async (t) => {
  const f = await startFakeMass({ players: PLAYERS }); t.after(() => f.close());
  const c = new MassClient(FAST); t.after(() => c.close());
  c.configure({ url: f.url, token: 'good-token' });
  await c.settled();
  f.drop();
  assert.ok(await until(() => c.state === 'unreachable' || f.logins.length > 1));
  assert.ok(await until(() => c.connected && c.players.size === 2));
  assert.equal(f.logins.length, 2);
});

test('a server that is down is retried until it is back', async (t) => {
  const f = await startFakeMass(); t.after(() => f.close());
  const c = new MassClient(FAST); t.after(() => c.close());
  await f.stop();
  c.configure({ url: f.url, token: 'good-token' });
  assert.equal(await c.settled(), 'unreachable');
  await f.start();
  assert.ok(await until(() => c.connected));
});

test('calls are time-limited, and a command Music Assistant does not know is an ordinary error', async (t) => {
  const f = await startFakeMass(); t.after(() => f.close());
  const c = new MassClient(FAST); t.after(() => c.close());
  c.configure({ url: f.url, token: 'good-token' });
  await c.settled();
  await assert.rejects(c.call('nope/nothing'), /Invalid command/);
  f.mute = true;
  await assert.rejects(c.call('players/cmd/play', { player_id: 'a' }), (e) => e.status === 504);
  f.mute = false;
  const off = new MassClient(FAST);
  await assert.rejects(off.call('players/all'), (e) => e.status === 503);
});

test('events keep the players and queues live', async (t) => {
  const f = await startFakeMass({ players: PLAYERS, queues: [{ queue_id: 'a', elapsed_time: 1 }] }); t.after(() => f.close());
  const c = new MassClient(FAST); t.after(() => c.close());
  c.configure({ url: f.url, token: 'good-token' });
  await c.settled();
  f.emit('player_updated', 'a', { player_id: 'a', playback_state: 'playing', a_new_field: 1 });
  assert.ok(await until(() => c.players.get('a').playback_state === 'playing'));
  assert.equal(c.players.get('a').name, 'Stue');
  f.emit('player_removed', 'b', null);
  assert.ok(await until(() => !c.players.has('b')));
  f.emit('queue_time_updated', 'a', 42);
  assert.ok(await until(() => c.queues.get('a').elapsed_time === 42));
  f.emit('some_future_event', 'x', { any: 'thing' });
});

// ---------- the settings, on the whole server ----------
const free = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

test('settings: the token field, its status and the way through Home Assistant', async (t) => {
  const SECRET = 'good-token-do-not-show';
  const f = await startFakeMass({ token: SECRET, players: PLAYERS }); t.after(() => f.close());
  const ha = await startFakeHa([], { extra: { 'media_player.stue': { s: 'playing', a: { friendly_name: 'Stue', media_title: 'Sang' } } },
    registry: { entities: [{ ei: 'media_player.stue', pl: 'music_assistant', di: 'd1' }] } });
  t.after(() => ha.close());
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-mass-'));
  fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([{ id: 'music-assistant', name: 'Music Assistant', group: 'media', url: f.url, adapter: 'musicassistant' }]));
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ha: { url: ha.url } }));
  fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ _ha: { mode: 'token', token: 'fake-token' } }), { mode: 0o600 });
  const PORT = await free();
  const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: '' } });
  let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
  t.after(async () => { await new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); }); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${PORT}`;
  assert.ok(await until(async () => { try { return (await fetch(`${base}/healthz`)).ok; } catch { return false; } }, 15_000), log);
  let cookie = '';
  const json = async (url, opts = {}) => {
    const r = await fetch(base + url, { ...opts, headers: { 'content-type': 'application/json', cookie }, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const text = await r.text(); let body = null; try { body = JSON.parse(text); } catch { /* not json */ }
    return { r, body, text };
  };
  const s = await json('/api/auth/setup', { method: 'POST', body: { username: 'admin', password: 'hemmelig1', name: 'Admin' } });
  assert.equal(s.r.status, 200, s.text);
  cookie = (s.r.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(await until(async () => (await json('/api/music/hass')).body?.players?.includes('media_player.stue'), 8000), 'HA players');
  const viaHa = async () => {
    const before = ha.calls.length;
    const r = await json('/api/music/control', { method: 'POST', body: { player: 'media_player.stue', cmd: 'pause' } });
    assert.equal(r.r.status, 200, r.text);
    assert.equal(ha.calls.length, before + 1);
    assert.equal(ha.calls.at(-1).service, 'media_pause');
  };
  const save = (token) => json('/api/services/music-assistant/secrets', { method: 'PUT', body: { token } });

  let r = await json('/api/services/music-assistant/refresh', { method: 'POST' });
  assert.equal(r.body.massStatus.state, 'off');
  assert.match(r.body.massStatus.text, /Home Assistant/);
  await viaHa();

  r = await save('wrong-token-do-not-show');
  assert.equal(r.body.massStatus.state, 'refused');
  assert.deepEqual(r.body.secretsSet, ['token']);
  assert.ok(!r.text.includes('wrong-token-do-not-show'));
  assert.equal(r.body.adapterResult.data.metrics.find((m) => m.label === 'Direkte forbindelse').value, 'token afvist');
  await viaHa();

  r = await save(SECRET);
  assert.equal(r.body.massStatus.state, 'connected', r.text);
  assert.ok(!r.text.includes(SECRET));
  assert.equal(r.body.adapterResult.data.metrics.find((m) => m.label === 'Direkte forbindelse').value, 'forbundet');

  await f.stop();
  assert.ok(await until(async () => (await json('/api/services/music-assistant/refresh', { method: 'POST' })).body.massStatus.state === 'unreachable', 15000));
  await viaHa();
  await f.start();

  r = await save('');
  assert.equal(r.body.massStatus.state, 'off');
  assert.deepEqual(r.body.secretsSet, []);
  assert.ok(!log.includes(SECRET) && !log.includes('wrong-token-do-not-show'), 'the token is never logged');
});
