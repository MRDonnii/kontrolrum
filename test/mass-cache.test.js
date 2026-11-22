// The kept lists of the direct Music Assistant connection (server/massbridge.js) and how the connection stays up
// (server/mass.js), against a fake Music Assistant that can be slow: a list Music Assistant needs long for doesn't hold
// the page, the same list is fetched once, a playlist's pages come from one fetch, old lists are served at once and
// fetched again behind the scenes, the lists survive a restart, the start page's lists are fetched right after connecting,
// a busy but talking Music Assistant is not cut off, and the token never reaches the log. By Claude AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MassClient } from '../server/mass.js';
import { MassBridge } from '../server/massbridge.js';
import { startFakeMass } from './fake-mass.js';

const TOKEN = 'cache-token-never-logged';
const FAST = { minDelay: 20, maxDelay: 80, refusedDelay: 60_000, loginMs: 800, callMs: 300, pingMs: 60_000 };
const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 10)); } return false; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const later = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms));
const track = (i) => ({ item_id: String(i), uri: `library://track/${i}`, name: `Nummer ${i}`, media_type: 'track', provider_mappings: [{ big: 'x'.repeat(50) }] });
const tracks = (n) => Array.from({ length: n }, (_, i) => track(i + 1));
const count = (f, command) => f.calls.filter((c) => c.command === command).length;

// Everything written to the log during the tests, to show the token never is.
const logged = [];
for (const k of ['log', 'warn', 'error']) { const orig = console[k]; console[k] = (...a) => { logged.push(a.join(' ')); if (process.env.SHOW_LOG) orig(...a); }; }

async function setup(t, { handlers = {}, opts = {}, client = {}, load, save } = {}) {
  const f = await startFakeMass({ token: TOKEN, handlers, players: [{ player_id: 'a', name: 'Stue', type: 'player', available: true }] });
  const c = new MassClient({ ...FAST, ...client });
  const b = new MassBridge({ client: c, load: load || (() => null), save: save || (() => {}), opts: { warmMs: 0, saveMs: 10, ...opts } });
  t.after(() => { c.close(); f.close(); });
  c.configure({ url: f.url, token: TOKEN });
  assert.equal(await c.settled(), 'connected');
  return { f, c, b };
}
const playlistPage = (b, page, item_id = 'p1') => b.execute({ domain: 'mass_queue', service: 'send_command',
  service_data: { command: 'music/playlists/playlist_tracks', data: { item_id, provider_instance_id_or_domain: 'library', page } } }).then((r) => r.response.response);
const library = (b, args = {}) => b.execute({ domain: 'music_assistant', service: 'get_library', service_data: { media_type: 'playlist', limit: 12, offset: 0, order_by: 'last_played_desc', ...args } }).then((r) => r.response.items);

test('a playlist Music Assistant needs long for does not hold the page, and is ready on the next ask', async (t) => {
  const { f, b } = await setup(t, { handlers: { 'music/playlists/playlist_tracks': () => later(300, tracks(120)) }, opts: { waitMs: 80 } });
  const t0 = Date.now();
  await assert.rejects(playlistPage(b, 0), (e) => e.status === 504 && /henter stadig/.test(e.message));
  assert.ok(Date.now() - t0 < 250, 'answered at the deadline, not when Music Assistant was done');
  // asked again while Music Assistant is still busy: the same fetch, not a new one
  await assert.rejects(playlistPage(b, 0), (e) => e.status === 504);
  assert.ok(await until(() => b.reads.get([...b.reads.keys()][0])?.value));
  assert.equal(count(f, 'music/playlists/playlist_tracks'), 1);
  const t1 = Date.now();
  const first = await playlistPage(b, 0);
  assert.ok(Date.now() - t1 < 50);
  assert.equal(first.length, 50);
  assert.equal(first[0].name, 'Nummer 1');
  assert.equal(first[0].provider_mappings, undefined);
});

test('a playlist is fetched whole once and its pages are cut from it; the same list asked twice at once is one fetch', async (t) => {
  const { f, b } = await setup(t, { handlers: { 'music/playlists/playlist_tracks': () => later(40, tracks(120)) } });
  const [a, a2] = await Promise.all([playlistPage(b, 0), playlistPage(b, 0)]);
  assert.equal(a.length, 50); assert.equal(a2.length, 50);
  assert.deepEqual(f.calls.filter((c) => c.command === 'music/playlists/playlist_tracks').map((c) => c.args),
    [{ item_id: 'p1', provider_instance_id_or_domain: 'library', limit: 500, offset: 0 }]);
  assert.deepEqual((await playlistPage(b, 1)).map((x) => x.name).slice(0, 1), ['Nummer 51']);
  assert.equal((await playlistPage(b, 2)).length, 20);
  assert.equal((await playlistPage(b, 3)).length, 0);
  assert.equal(count(f, 'music/playlists/playlist_tracks'), 1);
});

test('an old list is served at once and fetched again behind the scenes; a library change marks the lists old', async (t) => {
  let n = 0;
  const { f, b } = await setup(t, { handlers: { 'music/playlists/library_items': () => later(60, [{ item_id: 'x', uri: 'library://playlist/x', name: `Liste ${++n}`, media_type: 'playlist' }]) } });
  assert.equal((await library(b))[0].name, 'Liste 1');
  assert.equal((await library(b))[0].name, 'Liste 1');
  assert.equal(count(f, 'music/playlists/library_items'), 1, 'fresh: no new fetch');
  for (const e of b.reads.values()) e.at -= 10 * 60_000; // ten minutes pass
  const t0 = Date.now();
  assert.equal((await library(b))[0].name, 'Liste 1', 'the old list at once');
  assert.ok(Date.now() - t0 < 40);
  assert.ok(await until(async () => (await library(b))[0].name === 'Liste 2'), 'and the new one shortly after');
  f.emit('media_item_updated', 'library://track/9', { media_type: 'track', uri: 'library://track/9' });
  assert.ok(await until(async () => (await library(b))[0].name === 'Liste 3'), 'a library change: fetched again');
});

test('after a favourite is set the lists are fetched anew before they are shown', async (t) => {
  let n = 0;
  const { f, b } = await setup(t, { handlers: {
    'music/playlists/library_items': () => [{ item_id: 'x', uri: 'library://playlist/x', name: `Liste ${++n}`, media_type: 'playlist' }],
    'music/favorites/add_item': () => null,
  } });
  assert.equal((await library(b))[0].name, 'Liste 1');
  await b.execute({ domain: 'mass_queue', service: 'send_command', service_data: { command: 'music/favorites/add_item', data: { item: 'library://playlist/x' } } });
  assert.equal((await library(b))[0].name, 'Liste 2');
  assert.equal(count(f, 'music/favorites/add_item'), 1);
});

test('the kept lists survive a restart, without pictures signed for the old process and without the token', async (t) => {
  const files = {};
  const save = (name, data) => { files[name] = JSON.parse(JSON.stringify(data)); };
  const load = (name, fallback) => files[name] ?? fallback;
  const handlers = { 'music/playlists/playlist_tracks': () => tracks(60).map((x) => ({ ...x, image: 'https://i.scdn.co/image/abc' })),
    'music/playlists/library_items': () => [{ item_id: 'x', uri: 'library://playlist/x', name: 'Liste', media_type: 'playlist' }] };
  const one = await setup(t, { handlers, save, load });
  await playlistPage(one.b, 0); await library(one.b);
  assert.ok(await until(() => JSON.parse(files['mass-cache.json']?.entries || '[]').length === 2));
  assert.ok(!JSON.stringify(files).includes(TOKEN));
  assert.ok(!JSON.stringify(files).includes('/api/music/art'), 'raw answers are kept; art addresses are signed when served');
  one.c.close();
  const two = await setup(t, { handlers, save, load });
  const page = await playlistPage(two.b, 1);
  assert.equal(page.length, 10);
  assert.match(page[0].image, /^\/api\/music\/art\?/);
  assert.equal(count(two.f, 'music/playlists/playlist_tracks'), 0, 'served from the saved lists');
});

test('right after connecting the start page\'s lists and the latest playlists are fetched', async (t) => {
  const lists = [1, 2, 3].map((i) => ({ item_id: `p${i}`, provider: 'library', uri: `library://playlist/p${i}`, name: `P${i}`, media_type: 'playlist' }));
  const { f, b } = await setup(t, { opts: { warmMs: 10, warmPlaylists: 2 }, handlers: {
    'music/playlists/library_items': () => lists, 'music/albums/library_items': () => [], 'music/radios/library_items': () => [],
    'music/podcasts/library_items': () => [], 'music/playlists/playlist_tracks': () => tracks(3),
  } });
  assert.ok(await until(() => count(f, 'music/playlists/playlist_tracks') === 2 && !b.warming));
  assert.deepEqual(f.calls.filter((c) => c.command === 'music/playlists/playlist_tracks').map((c) => c.args.item_id), ['p1', 'p2']);
  const n = f.calls.length;
  assert.equal((await library(b)).length, 3, 'the card\'s first list is ready');
  assert.equal((await playlistPage(b, 0, 'p1')).length, 3);
  assert.equal(f.calls.length, n, 'nothing more was fetched');
});

test('a busy Music Assistant that keeps talking is not cut off; a silent one is, after two unanswered questions', async (t) => {
  const { f, c } = await setup(t, { client: { pingMs: 40, pingWaitMs: 40 } });
  f.mute = true; // no answers, but events keep coming (music playing)
  const talk = setInterval(() => f.emit('queue_time_updated', 'a', 1), 15);
  await sleep(400);
  clearInterval(talk);
  assert.equal(c.state, 'connected');
  assert.equal(f.logins.length, 1);
  // now it is silent too: given up and connected again once it answers
  assert.ok(await until(() => c.state !== 'connected'));
  f.mute = false;
  assert.ok(await until(() => c.connected));
  assert.equal(f.logins.length, 2);
  assert.ok(logged.some((l) => /forbindelsen blev tabt \(svarede ikke/.test(l)), 'the loss is logged with its reason');
  assert.ok(logged.some((l) => /forbundet direkte .*efter \d+ s uden forbindelse/.test(l)), 'and the return');
});

test('one answer that is too slow does not cut the connection, and slow answers are logged by command name', async (t) => {
  const { c } = await setup(t, { client: { pingMs: 30, pingWaitMs: 30, slowMs: 50 }, handlers: { info: () => later(45, { server_version: '9.9.9' }), 'music/slow': () => later(70, []) } });
  await c.call('music/slow', {}, 1000);
  await sleep(200);
  assert.equal(c.state, 'connected');
  assert.ok(logged.some((l) => /\[Music Assistant\] music\/slow tog 0\.\d s/.test(l)));
});

test('the token is never in the log', () => {
  assert.ok(logged.length > 0);
  assert.ok(!logged.some((l) => l.includes(TOKEN)));
});

test('a kept track still gives the card everything it shows', async (t) => {
  const { normItem } = await import('../public/vendor/ha-music-card/api.js');
  const rich = { item_id: '7', provider: 'spotify', uri: 'spotify://track/7', name: 'Sang', version: 'Live', media_type: 'track', favorite: true, duration: 201,
    track_number: 3, external_ids: [['isrc', 'x']], provider_mappings: [{ big: 'x'.repeat(500) }], position: 4,
    artists: [{ item_id: 'a1', uri: 'spotify://artist/a1', name: 'Kunstner', media_type: 'artist', metadata: { images: [{ type: 'thumb', path: 'x' }], genres: ['pop'] } }],
    album: { item_id: 'b1', uri: 'spotify://album/b1', name: 'Plade', media_type: 'album', artists: [{ name: 'Kunstner' }], metadata: { images: [{ type: 'thumb', path: 'https://i.scdn.co/image/alb', provider: 'spotify' }, { type: 'back', path: 'y' }] } },
    metadata: { description: 'Om sangen', year: 1999, release_date: '1999-01-01', genres: ['pop'], preview: 'https://p', images: [{ type: 'thumb', path: 'https://i.scdn.co/image/t', provider: 'spotify', remotely_accessible: true }, { type: 'fanart', path: 'https://f', provider: 'spotify' }, { type: 'logo', path: 'z' }] } };
  const { b } = await setup(t, { handlers: { 'music/playlists/playlist_tracks': () => [rich] } });
  const served = (await playlistPage(b, 0))[0];
  const config = {};
  const strip = (i) => ({ ...i, image: i.image ? 'billede' : null, image_large: i.image_large ? 'billede' : null });
  assert.deepEqual(strip(normItem(served, config)), strip(normItem(b.art(rich), config)));
  assert.ok(served.image && served.fanart_image, 'the picture and the background picture');
  assert.ok(JSON.stringify([...b.reads.values()][0].value[0]).length < JSON.stringify(rich).length / 2, 'kept in less than half the room');
});
