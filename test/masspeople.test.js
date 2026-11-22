// Music Assistant per person (server/masspeople.js + server/massbridge.js execute(msg, lib)) against a fake Music
// Assistant with a user per token: the music calls go on the chosen person's own connection and the speakers stay on the
// server's own, each person's kept answers are their own (no one is answered from another's library), unknown persons and
// persons without a token are refused, a refused token is told in Danish, the connection closes when idle and is forgotten
// when the token changes, and no token reaches the log. By Claude AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MassClient } from '../server/mass.js';
import { MassBridge } from '../server/massbridge.js';
import { MassPeople, checkToken, cleanPeople, newPersonId, SHARED } from '../server/masspeople.js';
import { startFakeMass } from './fake-mass.js';

const SHARED_TOKEN = 'shared-token-never-logged';
const TOKENS = { 'person-a': 'token-a-never-logged', 'person-b': 'token-b-never-logged' };
const FAST = { minDelay: 20, maxDelay: 80, refusedDelay: 60_000, loginMs: 800, callMs: 500, pingMs: 60_000 };
const until = async (fn, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 10)); } return false; };

const logged = [];
for (const k of ['log', 'warn', 'error']) { const orig = console[k]; console[k] = (...a) => { logged.push(a.join(' ')); if (process.env.SHOW_LOG) orig(...a); }; }

// Each Music Assistant user has a playlist of their own, so an answer shows whose library it came from.
const own = (user) => [{ item_id: user, uri: `library://playlist/${user}`, name: `Playliste for ${user}`, media_type: 'playlist' }];
async function setup(t, { people = [{ id: 'person-a', name: 'Person A' }, { id: 'person-b', name: 'Person B' }], tokens = { ...TOKENS }, idleMs, handlers = {} } = {}) {
  const f = await startFakeMass({ token: SHARED_TOKEN, users: { [TOKENS['person-a']]: 'person_a', [TOKENS['person-b']]: 'person_b' },
    players: [{ player_id: 'stue_id', name: 'Stue', type: 'player', available: true, powered: true, playback_state: 'idle' }],
    queues: [{ queue_id: 'stue_id', active: true, display_name: 'Stue', items: 0 }],
    handlers: { 'music/playlists/library_items': (_, user) => own(user), 'music/search': (_, user) => ({ tracks: own(user) }),
      'music/recommendations': (_, user) => [{ item_id: 'r', name: `Forslag til ${user}`, items: own(user) }], 'music/favorites/add_item': () => null, ...handlers } });
  const c = new MassClient(FAST);
  const b = new MassBridge({ client: c, opts: { warmMs: 0, saveMs: 10 } });
  const settings = { people };
  const mp = new MassPeople({ getPeople: () => settings.people, getToken: (id) => tokens[id] || null, getUrl: () => f.url, libOpts: b.opts,
    makeClient: (o) => new MassClient({ ...FAST, ...o }), ...(idleMs ? { idleMs } : {}), connectMs: 2000 });
  t.after(() => { mp.closeAll(); c.close(); f.close(); });
  c.configure({ url: f.url, token: SHARED_TOKEN });
  assert.equal(await c.settled(), 'connected');
  b.rebuild();
  return { f, c, b, mp, settings, tokens };
}
const lib = (b, l) => b.execute({ domain: 'music_assistant', service: 'get_library', service_data: { media_type: 'playlist', limit: 12, offset: 0 } }, l).then((r) => r.response.items.map((x) => x.name));
const usersOf = (f, command) => f.byUser.filter((x) => x.command === command).map((x) => x.user);

test('the music goes on the chosen person\'s connection, the speakers stay on the server\'s own', async (t) => {
  const { f, b, mp } = await setup(t);
  const a = await mp.libFor('person-a');
  const stue = b.ids()[0];
  await b.execute({ domain: 'music_assistant', service: 'play_media', service_data: { media_id: 'library://playlist/person_a' }, target: { entity_id: stue } }, a);
  await b.execute({ domain: 'music_assistant', service: 'search', service_data: { name: 'x', limit: 5 } }, a);
  await b.execute({ domain: 'mass_queue', service: 'get_recommendations', service_data: {} }, a);
  await b.execute({ domain: 'mass_queue', service: 'send_command', service_data: { command: 'music/favorites/add_item', data: { item: 'library://track/1' } } }, a);
  await b.execute({ domain: 'mass_queue', service: 'move_queue_item_up', service_data: { entity: stue, queue_item_id: 'q1' } }, a).catch(() => {});
  await b.execute({ domain: 'media_player', service: 'volume_set', service_data: { volume_level: 0.3 }, target: { entity_id: stue } }, a);
  await b.execute({ domain: 'media_player', service: 'media_pause', target: { entity_id: stue } }, a);
  const play = f.byUser.find((x) => x.command === 'player_queues/play_media');
  assert.equal(play.user, 'person_a', 'played as the person');
  assert.equal(play.args.queue_id, 'stue_id', 'on the shared speaker\'s queue');
  assert.deepEqual(usersOf(f, 'music/search'), ['person_a']);
  assert.deepEqual(usersOf(f, 'music/recommendations'), ['person_a']);
  assert.deepEqual(usersOf(f, 'music/favorites/add_item'), ['person_a']);
  assert.deepEqual(usersOf(f, 'player_queues/move_item'), ['person_a'], 'the queue as the Kiosk does it');
  assert.deepEqual(usersOf(f, 'players/cmd/volume_set'), ['kontrolrum'], 'volume on the shared connection');
  assert.deepEqual(usersOf(f, 'players/cmd/pause'), ['kontrolrum'], 'transport on the shared connection');
  // Fælles is the server's own user, as before
  await b.execute({ domain: 'music_assistant', service: 'play_media', service_data: { media_id: 'library://track/1' }, target: { entity_id: stue } });
  assert.equal(f.byUser.filter((x) => x.command === 'player_queues/play_media').at(-1).user, 'kontrolrum');
  assert.equal(await mp.libFor(SHARED), null);
  assert.equal(await mp.libFor(undefined), null);
});

test('each person\'s kept answers are their own', async (t) => {
  const { f, b, mp } = await setup(t);
  const a = await mp.libFor('person-a'); const p2 = await mp.libFor('person-b');
  assert.deepEqual(await lib(b), ['Playliste for kontrolrum']);
  assert.deepEqual(await lib(b, a), ['Playliste for person_a']);
  assert.deepEqual(await lib(b, p2), ['Playliste for person_b']);
  // asked again with the very same arguments: each from their own store, nobody else's
  const n = f.calls.length;
  assert.deepEqual(await lib(b, a), ['Playliste for person_a']);
  assert.deepEqual(await lib(b, p2), ['Playliste for person_b']);
  assert.deepEqual(await lib(b), ['Playliste for kontrolrum']);
  assert.equal(f.calls.length, n, 'all three came from the kept answers');
  assert.notEqual(a.reads, b.reads); assert.notEqual(a.reads, p2.reads);
  for (const [l, user] of [[a, 'person_a'], [p2, 'person_b'], [b.lib, 'kontrolrum']]) {
    assert.ok([...l.reads.values()].every((e) => JSON.stringify(e.value).includes(user) && !/person_[ab]|kontrolrum/.test(JSON.stringify(e.value).replaceAll(user, ''))), user);
  }
  // a favourite set by one person makes only their lists be fetched again
  await b.execute({ domain: 'mass_queue', service: 'send_command', service_data: { command: 'music/favorites/add_item', data: { item: 'x' } } }, a);
  assert.equal(a.reads.size, 0);
  assert.ok(p2.reads.size > 0 && b.reads.size > 0);
  // the search is per person as well
  const s = async (l) => (await b.execute({ domain: 'music_assistant', service: 'search', service_data: { name: 'samme', limit: 5 } }, l)).response.tracks.map((x) => x.name);
  assert.deepEqual(await s(a), ['Playliste for person_a']);
  assert.deepEqual(await s(p2), ['Playliste for person_b']);
  assert.deepEqual(await s(), ['Playliste for kontrolrum']);
  // a person's answers are never written to disk
  assert.equal(a.file, null);
});

test('unknown persons and persons without a token are refused; a refused token is told in Danish', async (t) => {
  const { mp, tokens, settings } = await setup(t);
  assert.throws(() => mp.check('nogen'), /Ukendt person/);
  assert.throws(() => mp.check(42), /Ukendt person/);
  assert.throws(() => mp.check('__proto__'), /Ukendt person/);
  delete tokens['person-b'];
  assert.throws(() => mp.check('person-b'), /ikke gemt et Music Assistant-token for Person B/);
  assert.deepEqual(mp.choices(), [{ id: SHARED, name: 'Fælles' }, { id: 'person-a', name: 'Person A' }], 'only persons with a token are offered');
  tokens['person-b'] = 'wrong-token';
  await assert.rejects(mp.libFor('person-b'), (e) => /afviste tokenet for Person B/.test(e.message) && !e.message.includes('wrong-token'));
  // linked Kontrolrum user: starts as that person
  settings.people[0].user = 'u1';
  assert.equal(mp.defaultFor('u1'), 'person-a');
  assert.equal(mp.defaultFor('u2'), SHARED);
});

test('a token is checked once against Music Assistant before it is saved', async (t) => {
  const { f } = await setup(t);
  const make = (o) => new MassClient({ ...FAST, ...o });
  assert.deepEqual(await checkToken({ url: f.url, token: TOKENS['person-a'], makeClient: make }), { user: 'person_a' });
  await assert.rejects(checkToken({ url: f.url, token: 'not-a-token', makeClient: make }), (e) => /afviste tokenet/.test(e.message) && !e.message.includes('not-a-token'));
  await assert.rejects(checkToken({ url: 'http://127.0.0.1:9', token: 'x', makeClient: make, ms: 1500 }), /Kunne ikke nå Music Assistant/);
  await assert.rejects(checkToken({ url: null, token: 'x', makeClient: make }), /ikke sat op/);
});

test('a person\'s connection opens on first use, closes when idle, and is forgotten when the token changes', async (t) => {
  const { f, b, mp, tokens } = await setup(t, { idleMs: 150 });
  assert.equal(mp.open.size, 0, 'nothing is opened before it is used');
  const a = await mp.libFor('person-a');
  assert.equal(mp.adminList().find((p) => p.id === 'person-a').state, 'connected');
  assert.deepEqual(await lib(b, a), ['Playliste for person_a']);
  assert.ok(await until(() => mp.open.get('person-a').client.state === 'off'), 'closed after a while without use');
  assert.ok(a.reads.size > 0, 'the kept answers stay for the next time');
  const again = await mp.libFor('person-a');
  assert.equal(again, a);
  assert.equal(again.client.state, 'connected', 'opened again on use');
  tokens['person-a'] = TOKENS['person-b'];
  mp.sync();
  assert.equal(mp.open.has('person-a'), false, 'a changed token forgets the connection and the kept answers');
  assert.equal(a.reads.size, 0);
  assert.deepEqual(await lib(b, await mp.libFor('person-a')), ['Playliste for person_b']);
  const logins = f.logins.length;
  assert.ok(logins >= 3);
});

test('the persons are checked as settings keeps them, and the tokens never reach the log', () => {
  assert.deepEqual(cleanPeople([{ id: 'person-a', name: ' Person A ', user: 'u1', token: 'x' }, { id: 'faelles', name: 'X' }, { id: 'Bad id', name: 'Y' }, { id: 'person-a', name: 'Igen' }, { id: 'person-b', name: '' }]),
    [{ id: 'person-a', name: 'Person A', user: 'u1' }], 'never a token, never Fælles, no duplicates');
  assert.equal(newPersonId('Person Æble', new Set()), 'person-aeble');
  assert.equal(newPersonId('Person A', new Set(['person-a'])), 'person-a-2');
  assert.equal(newPersonId('Fælles', new Set()), 'faelles-2');
  const all = logged.join('\n');
  for (const tok of [SHARED_TOKEN, ...Object.values(TOKENS), 'wrong-token', 'not-a-token']) assert.ok(!all.includes(tok), 'a token reached the log');
});
