// The music page straight to Music Assistant: the whole Kontrolrum server against a fake Music Assistant and a fake Home
// Assistant. With a working token every control goes directly, rights and allowlists still hold, artwork comes through
// Kontrolrum, a failing connection falls back to Home Assistant, and the music keeps working with Home Assistant stopped.
// By Claude AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startFakeMass, PNG } from './fake-mass.js';
import { startFakeHa } from './fake-cams.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = 'direct-token-never-shown';
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };
const STUE = 'media_player.stue'; const KOK = 'media_player.koekken'; const DESK = 'media_player.kontrolrum_pc';
const track = (id, name) => ({ item_id: id, uri: `library://track/${id}`, name, media_type: 'track', favorite: false, provider_mappings: [{ x: 1 }], artists: [{ name: 'Kunstner', uri: 'library://artist/1' }],
  album: { name: 'Plade', uri: 'library://album/1' }, metadata: { images: [{ type: 'thumb', path: 'p.jpg', provider: 'x', proxy_id: 'b'.repeat(64) }] } });
const queueItem = (id, name) => ({ queue_item_id: id, name, duration: 100, media_item: track(id, name) });

const f = await startFakeMass({ token: SECRET, handlers: {
  'music/albums/library_items': () => [{ ...track('9', 'Album'), uri: 'library://album/9', media_type: 'album' }],
  'music/search': () => ({ tracks: [track('1', 'Fundet')], radio: [{ uri: 'library://radio/2', name: 'P3', media_type: 'radio' }] }),
  'music/item_by_uri': (a) => track('1', a.uri),
  'music/playlists/playlist_tracks': () => [track('3', 'Fra playliste')],
  'music/favorites/add_item': () => null, 'music/favorites/remove_item': () => null,
  'music/recommendations': () => [{ item_id: 'r', name: 'Til dig', items: [track('4', 'Forslag')] }],
  'player_queues/items': () => [queueItem('q1', 'Sang'), queueItem('q2', 'Næste'), { queue_item_id: 'q3', name: 'Radio uden medie' }],
} });
f.players.push(
  { player_id: 'stue_id', name: 'Stue', type: 'player', available: true, powered: true, playback_state: 'playing', volume_level: 40, volume_muted: false, supported_features: ['set_members', 'a_future_feature'], group_members: ['stue_id', 'koekken_id'], active_source: 'stue_id', a_future_field: { x: 1 },
    current_media: { uri: 'library://track/7', title: 'Sang', artist: 'Kunstner', album: 'Plade', duration: 200, elapsed_time: 10, elapsed_time_last_updated: Date.now() / 1000, image_url: `${f.url}/imageproxy/${'a'.repeat(64)}?size=0` } },
  { player_id: 'koekken_id', name: 'Køkken MA', type: 'player', available: true, powered: true, playback_state: 'idle', volume_level: 20, active_source: null, synced_to: null, mute_control: 'none' },
  { player_id: 'desk_id', name: 'Kontrolrum – PC', type: 'player', available: true, powered: true, playback_state: 'idle', volume_level: 50 },
  { player_id: 'skjult_id', name: 'Skjult', type: 'player', available: true, powered: true, playback_state: 'idle' },
  { player_id: 'slukket_id', name: 'Slået fra', enabled: false, available: true },
  { player_id: 'proto_id', name: 'Protokol', type: 'protocol', available: true },
);
f.queues.push(
  { queue_id: 'stue_id', active: true, display_name: 'Stue', items: 3, shuffle_enabled: true, repeat_mode: 'all', current_index: 0, elapsed_time: 10, state: 'playing', current_item: queueItem('q1', 'Sang'), next_item: queueItem('q2', 'Næste') },
  { queue_id: 'koekken_id', active: false, display_name: 'Køkken', items: 0, repeat_mode: 'a_future_mode' },
  { queue_id: 'fremmed_id', active: false, display_name: 'Fremmed', items: 0 },
);
const unique = { [STUE]: 'stue_id', [KOK]: 'koekken_id', 'media_player.skjult': 'skjult_id' };
const haOpts = {
  extra: { [STUE]: { s: 'idle', a: { friendly_name: 'Stuen' } }, [KOK]: { s: 'idle', a: { friendly_name: 'Køkkenet' } } },
  registry: { entities: [{ ei: STUE, pl: 'music_assistant', di: 'd1' }, { ei: KOK, pl: 'music_assistant', di: 'd2' }, { ei: 'media_player.skjult', pl: 'music_assistant', di: 'd3', hb: true }] },
  onWs: (m) => {
    if (m.type === 'config/entity_registry/get_entries') return Object.fromEntries(m.entity_ids.map((id) => [id, { entity_id: id, unique_id: unique[id] }]));
    if (m.type === 'lovelace/dashboards/list') return [];
    if (m.type === 'lovelace/config') return { views: [{ cards: [{ type: 'custom:ha-music-card', default_player: STUE, entities: [{ entity_id: KOK, name: 'Køkken' }, { entity_id: STUE }] }] }] };
    return undefined;
  },
};
const ha = await startFakeHa([], haOpts);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-massdirect-'));
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([{ id: 'music-assistant', name: 'Music Assistant', group: 'media', url: f.url, adapter: 'musicassistant' }]));
// the starting speaker is this home's own choice (Indstillinger › Musik): here Kontrolrum's desktop speaker
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ha: { url: ha.url }, music: { defaultPlayer: DESK } }));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ _ha: { mode: 'token', token: 'fake-token' } }), { mode: 0o600 });
const PORT = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
let child; let log = '';
const boot = async () => {
  child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: '', KR_MASS_WARM_MS: '0' } });
  child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
  assert.ok(await until(async () => { try { return (await fetch(`${base}/healthz`)).ok; } catch { return false; } }, 15_000), log);
};
const halt = () => new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); });
const base = `http://127.0.0.1:${PORT}`;
await boot();
test.after(async () => { await halt(); ha.close(); f.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

const call = async (url, { cookie, method, body } = {}) => {
  const r = await fetch(base + url, { method: method || (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let d = null; try { d = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, d, text };
};
const cookieOf = async (username) => {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: 'hemmelig1' }) });
  return (r.headers.get('set-cookie') || '').split(';')[0];
};
let admin; let viewer; let outsider;
const ws = (msg, cookie = admin) => call('/api/music/ws', { cookie, body: { msg } });
const svc = (domain, service, service_data = {}, target) => ({ type: 'call_service', domain, service, service_data, return_response: true, ...(target ? { target: { entity_id: target } } : {}) });
const last = () => f.calls.at(-1);
const save = (token) => call('/api/services/music-assistant/secrets', { cookie: admin, method: 'PUT', body: { token } });
const control = (cmd, value, player = STUE, cookie = admin) => call('/api/music/control', { cookie, body: { player, cmd, value } });

test('without a token everything goes through Home Assistant', async () => {
  const r = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'hemmelig1', name: 'Admin' }) });
  admin = (r.headers.get('set-cookie') || '').split(';')[0];
  for (const [username, panels, rights] of [['viewer', { home: true }, { control: false }], ['outsider', { home: false }, { control: true }]]) {
    assert.equal((await call('/api/users', { cookie: admin, body: { username, password: 'hemmelig1', role: 'user', groups: [], panels, rights } })).status, 200);
  }
  viewer = await cookieOf('viewer'); outsider = await cookieOf('outsider');
  assert.ok(await until(() => fs.existsSync(path.join(dataDir, 'mass-map.json'))), 'the players are learned from HA');
  assert.equal((await control('pause')).status, 200);
  assert.equal(ha.calls.at(-1).service, 'media_pause');
  assert.equal(f.calls.length, 0);
});

test('with a working token the players come from Music Assistant, under their Home Assistant names', async () => {
  assert.equal((await save(SECRET)).d.massStatus.state, 'connected');
  const h = (await call('/api/music/hass', { cookie: admin })).d;
  assert.deepEqual(h.players, [KOK, STUE, DESK], 'the music card\'s order, then the desktop speaker');
  assert.deepEqual(h.services, ['mass_queue']);
  assert.equal(h.card.default_player, DESK, 'Kontrolrum\'s own starting speaker wins over the card\'s, as before');
  const boot2 = (await call('/api/bootstrap', { cookie: admin })).d.ha;
  assert.deepEqual([...boot2.ma].sort(), [DESK, KOK, STUE].sort());
  const s = boot2.states[STUE];
  assert.equal(s.s, 'playing'); assert.equal(s.a.friendly_name, 'Stuen'); assert.equal(s.a.media_title, 'Sang'); assert.equal(s.a.volume_level, 0.4);
  assert.equal(s.a.shuffle, true); assert.equal(s.a.repeat, 'all'); assert.equal(s.a.active_queue, 'stue_id');
  assert.deepEqual(s.a.group_members, [STUE, KOK]);
  assert.ok(s.a.supported_features & 524288, 'can group');
  assert.match(s.a.entity_picture, /^\/api\/music\/art\?/);
  assert.equal(boot2.states[KOK].a.repeat, 'off', 'a repeat mode from a newer Music Assistant is not passed on');
  assert.ok(!(boot2.states[KOK].a.supported_features & 8), 'no mute control');
  assert.ok(!JSON.stringify(boot2.states).includes(f.url), 'no Music Assistant address reaches the browser');
  assert.equal((await call('/api/desktop/speaker', { cookie: admin })).d.url, `ws://127.0.0.1:8927/sendspin`);
});

test('every control goes straight to Music Assistant and not to Home Assistant', async () => {
  const before = ha.calls.length;
  const cases = [
    ['play_pause', undefined, 'players/cmd/play_pause', { player_id: 'stue_id' }], ['play', undefined, 'players/cmd/play', { player_id: 'stue_id' }],
    ['pause', undefined, 'players/cmd/pause', { player_id: 'stue_id' }], ['next', undefined, 'players/cmd/next', { player_id: 'stue_id' }],
    ['previous', undefined, 'players/cmd/previous', { player_id: 'stue_id' }], ['stop', undefined, 'players/cmd/stop', { player_id: 'stue_id' }],
    ['on', undefined, 'players/cmd/power', { player_id: 'stue_id', powered: true }], ['off', undefined, 'players/cmd/power', { player_id: 'stue_id', powered: false }],
    ['volume', 0.55, 'players/cmd/volume_set', { player_id: 'stue_id', volume_level: 55 }], ['mute', true, 'players/cmd/volume_mute', { player_id: 'stue_id', muted: true }],
    ['shuffle', false, 'player_queues/shuffle', { queue_id: 'stue_id', shuffle_enabled: false }], ['repeat', 'one', 'player_queues/repeat', { queue_id: 'stue_id', repeat_mode: 'one' }],
  ];
  for (const [cmd, value, command, args] of cases) {
    const r = await control(cmd, value);
    assert.equal(r.status, 200, `${cmd}: ${r.text}`);
    assert.deepEqual(last(), { command, args }, cmd);
  }
  assert.equal((await call('/api/music/play', { cookie: admin, body: { player: STUE, uri: 'library://album/9', type: 'album', enqueue: 'next' } })).status, 200);
  assert.deepEqual(last(), { command: 'player_queues/play_media', args: { queue_id: 'stue_id', media: ['library://album/9'], option: 'next' } });
  assert.equal(ha.calls.length, before);
});

test('the music card: grouping, seeking, the queue, favourites, library and search', async () => {
  const q = (service, data = {}) => ws(svc('mass_queue', service, { entity: STUE, ...data }));
  const sends = [
    [svc('media_player', 'join', { group_members: [KOK] }, STUE), 'players/cmd/group_many', { target_player: 'stue_id', child_player_ids: ['koekken_id'] }],
    [svc('media_player', 'unjoin', {}, KOK), 'players/cmd/ungroup', { player_id: 'koekken_id' }],
    [svc('media_player', 'media_seek', { seek_position: 42.7 }, STUE), 'players/cmd/seek', { player_id: 'stue_id', position: 42 }],
    [svc('music_assistant', 'transfer_queue', { source_player: STUE, auto_play: true }, DESK), 'player_queues/transfer', { source_queue_id: 'stue_id', target_queue_id: 'desk_id', auto_play: true }],
  ];
  for (const [msg, command, args] of sends) { const r = await ws(msg); assert.equal(r.status, 200, r.text); assert.deepEqual(last(), { command, args }); }
  for (const [service, pos_shift] of [['move_queue_item_up', -1], ['move_queue_item_down', 1], ['move_queue_item_next', 0]]) {
    assert.equal((await q(service, { queue_item_id: 'q2' })).status, 200);
    assert.deepEqual(last(), { command: 'player_queues/move_item', args: { queue_id: 'stue_id', queue_item_id: 'q2', pos_shift } });
  }
  await q('remove_queue_item', { queue_item_id: 'q2' }); assert.deepEqual(last(), { command: 'player_queues/delete_item', args: { queue_id: 'stue_id', item_id_or_index: 'q2' } });
  await q('play_queue_item', { queue_item_id: 'q2' }); assert.deepEqual(last(), { command: 'player_queues/play_index', args: { queue_id: 'stue_id', index: 'q2' } });
  const n = f.calls.length; await q('clear_queue_from_here');
  assert.deepEqual(f.calls.slice(n).filter((c) => c.command === 'player_queues/delete_item').map((c) => c.args.item_id_or_index).sort(), ['q1', 'q2', 'q3']);
  await q('unfavorite_current_item'); assert.deepEqual(last(), { command: 'music/favorites/remove_item', args: { media_type: 'track', library_item_id: '7' } });

  const details = (await ws(svc('music_assistant', 'get_queue', {}, STUE))).d.result.response[STUE];
  assert.equal(details.queue_id, 'stue_id'); assert.equal(details.current_item.media_item.name, 'Sang');
  assert.match(details.current_item.media_item.image, /^\/api\/music\/art\?/);
  assert.equal(details.current_item.media_item.provider_mappings, undefined);
  const rows = (await q('get_queue_items', { limit_before: 3, limit_after: 100 })).d.result.response[STUE];
  assert.deepEqual(rows.map((r) => r.media_title), ['Sang', 'Næste', 'Radio uden medie']);
  assert.equal(rows[0].media_artist, 'Kunstner'); assert.match(rows[0].media_image, /^\/api\/music\/art\?/);
  const cmd = (command, data) => ws(svc('mass_queue', 'send_command', { command, data }));
  assert.equal((await cmd('music/item_by_uri', { uri: 'library://track/1' })).d.result.response.response.uri, 'library://track/1');
  // a playlist page is cut from the whole playlist, fetched once
  await cmd('music/playlists/playlist_tracks', { item_id: '5', provider_instance_id_or_domain: 'library', page: 0 });
  assert.deepEqual(last().args, { item_id: '5', provider_instance_id_or_domain: 'library', limit: 500, offset: 0 });
  const before = f.calls.length;
  assert.deepEqual((await cmd('music/playlists/playlist_tracks', { item_id: '5', provider_instance_id_or_domain: 'library', page: 2 })).d.result.response.response, []);
  assert.equal(f.calls.length, before, 'the next page comes from the kept playlist');
  // the user's own play history: the server sets the kinds, only what the user started, never someone else's
  await cmd('music/recently_played_items', { limit: 40 });
  assert.deepEqual(last(), { command: 'music/recently_played_items', args: { limit: 40, media_types: ['playlist', 'album', 'artist', 'radio', 'podcast', 'audiobook'], fully_played_only: false, user_initiated_only: true } });
  await cmd('music/favorites/add_item', { item: 'library://track/1' }); assert.deepEqual(last(), { command: 'music/favorites/add_item', args: { item: 'library://track/1' } });
  assert.equal((await q('get_recommendations', {})).d.result.response[0].items[0].name, 'Forslag');
  assert.deepEqual((await ws({ type: 'config_entries/get', domain: 'mass_queue' })).d.result.map((e) => e.state), ['loaded']);

  const lib = (await ws(svc('music_assistant', 'get_library', { media_type: 'album', limit: 25, offset: 0, order_by: 'name' }))).d.result.response.items;
  assert.equal(lib[0].name, 'Album');
  const panel = await call('/api/music/library?type=album', { cookie: admin });
  assert.equal(panel.d.items[0].uri, 'library://album/9'); assert.match(panel.d.items[0].image, /^\/api\/music\/art\?/);
  const found = await call('/api/music/search?q=fund', { cookie: admin });
  assert.deepEqual(found.d.groups.map((g) => g.title), ['Numre', 'Radio']);
  assert.deepEqual(last(), { command: 'music/search', args: { search_query: 'fund', limit: 8 } });
});

test('artwork comes through Kontrolrum, only with a valid signature and a login', async () => {
  const pic = (await call('/api/bootstrap', { cookie: admin })).d.ha.states[STUE].a.entity_picture;
  const get = (url, cookie = admin) => fetch(base + url, { headers: cookie ? { cookie } : {} });
  let r = await get(pic);
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG);
  assert.equal(f.art.at(-1), `/imageproxy/${'a'.repeat(64)}?size=512`);
  assert.equal((await get(`/api/ha/image?entity=${encodeURIComponent(STUE)}&v=x`)).status, 200);
  assert.notEqual((await get(pic, '')).status, 200);
  assert.equal((await get(pic, outsider)).status, 403);
  const forged = `/api/music/art?p=${Buffer.from('/imageproxy?path=http://192.168.1.1/&provider=x&size=1').toString('base64url')}&s=${new URLSearchParams(pic.split('?')[1]).get('s')}`;
  const seen = f.art.length;
  assert.equal((await get(forged)).status, 404);
  assert.equal(f.art.length, seen, 'a forged address is never fetched');
});

test('rights and allowlists still hold on the direct path', async () => {
  const n = f.calls.length;
  assert.equal((await control('pause', undefined, STUE, viewer)).status, 403);
  assert.equal((await ws(svc('media_player', 'media_pause', {}, STUE), viewer)).status, 403);
  assert.equal((await ws(svc('mass_queue', 'send_command', { command: 'music/favorites/add_item', data: { item: 'library://track/1' } }), viewer)).status, 403);
  assert.equal((await ws(svc('music_assistant', 'get_queue', {}, STUE), viewer)).status, 200, 'looking is allowed');
  assert.equal((await call('/api/music/hass', { cookie: outsider })).status, 403);
  assert.equal((await control('pause', undefined, STUE, outsider)).status, 403);
  assert.equal((await control('pause', undefined, 'media_player.skjult')).status, 400);
  assert.equal((await ws(svc('media_player', 'media_pause', {}, 'media_player.skjult'))).status, 400);
  assert.equal((await ws(svc('mass_queue', 'send_command', { command: 'config/players', data: {} }))).status, 400);
  assert.equal((await ws(svc('mass_queue', 'send_command', { command: 'player_queues/items', data: { queue_id: 'fremmed_id' } }))).status, 400);
  assert.equal((await ws(svc('light', 'turn_on', {}, STUE))).status, 400);
  assert.equal(f.calls.slice(n).filter((c) => !['player_queues/items'].includes(c.command)).length, 0, 'nothing refused reached Music Assistant');
});

test('changes in Music Assistant reach the open pages live', async () => {
  const ac = new AbortController();
  const res = await fetch(`${base}/api/stream`, { headers: { cookie: admin }, signal: ac.signal });
  const reader = res.body.getReader(); let buf = '';
  const seen = (async () => { for (;;) { const { value, done } = await reader.read(); if (done) return false; buf += Buffer.from(value).toString(); if (/event: ha-delta\ndata: .*Ny sang/.test(buf)) return true; } })().catch(() => false);
  await new Promise((r) => setTimeout(r, 100));
  const p = f.players[0];
  f.emit('player_updated', 'stue_id', { ...p, current_media: { ...p.current_media, title: 'Ny sang' }, another_future_field: true });
  assert.equal(await Promise.race([seen, new Promise((r) => setTimeout(() => r('timeout'), 4000))]), true);
  ac.abort();
  assert.equal((await call('/api/bootstrap', { cookie: admin })).d.ha.states[STUE].a.media_title, 'Ny sang');
});

test('a lost connection comes back by itself', async () => {
  const logins = f.logins.length;
  f.drop();
  assert.ok(await until(async () => f.logins.length > logins && (await call('/api/services/music-assistant/refresh', { cookie: admin, method: 'POST' })).d.massStatus.state === 'connected'));
  assert.equal((await control('next')).status, 200);
  assert.equal(last().command, 'players/cmd/next');
});

test('a refused token or an unreachable server falls back to Home Assistant, and back again', async () => {
  const viaHa = async (service) => { const n = ha.calls.length; const m = f.calls.length; assert.equal((await control('pause')).status, 200); assert.equal(ha.calls.length, n + 1); assert.equal(ha.calls.at(-1).service, service); assert.equal(f.calls.length, m); };
  assert.equal((await save('wrong-token-never-shown')).d.massStatus.state, 'refused');
  await viaHa('media_pause');
  assert.deepEqual((await call('/api/bootstrap', { cookie: admin })).d.ha.states[STUE].s, 'idle', 'Home Assistant\'s own state again');
  assert.equal((await save(SECRET)).d.massStatus.state, 'connected');
  await f.stop();
  assert.ok(await until(async () => (await call('/api/services/music-assistant/refresh', { cookie: admin, method: 'POST' })).d.massStatus.state !== 'connected'));
  await viaHa('media_pause');
  await f.start();
  assert.ok(await until(async () => (await call('/api/services/music-assistant/refresh', { cookie: admin, method: 'POST' })).d.massStatus.state === 'connected', 20_000), 'reconnected');
  assert.equal((await control('pause')).status, 200);
  assert.equal(last().command, 'players/cmd/pause');
});

test('with Home Assistant stopped the music keeps working, also after Kontrolrum restarts', async () => {
  ha.close();
  assert.ok(await until(async () => (await call('/api/bootstrap', { cookie: admin })).d.ha.status.connected === false));
  const check = async () => {
    const h = (await call('/api/music/hass', { cookie: admin })).d;
    assert.deepEqual(h.players, [KOK, STUE, DESK]);
    assert.equal(h.card.entities[0].name, 'Køkken', 'the music card\'s names are remembered');
    assert.equal((await control('next')).status, 200); assert.equal(last().command, 'players/cmd/next');
    assert.equal((await ws(svc('media_player', 'volume_set', { volume_level: 0.3 }, STUE))).status, 200); assert.deepEqual(last().args, { player_id: 'stue_id', volume_level: 30 });
    assert.equal((await call('/api/music/search?q=fund', { cookie: admin })).d.groups.length, 2);
    const st = (await call('/api/bootstrap', { cookie: admin })).d.ha.states[STUE];
    assert.equal(st.s, 'playing');
    assert.equal((await fetch(base + st.a.entity_picture, { headers: { cookie: admin } })).status, 200);
  };
  await check();
  await halt();
  await boot();
  assert.ok(await until(async () => (await call('/api/bootstrap', { cookie: admin })).d?.ha?.ma?.length === 3), log.slice(-400));
  await check();
  assert.ok(!log.includes(SECRET) && !log.includes('wrong-token-never-shown'), 'the token is never logged');
  assert.ok(!fs.readFileSync(path.join(dataDir, 'mass-map.json'), 'utf8').includes(SECRET));
});
