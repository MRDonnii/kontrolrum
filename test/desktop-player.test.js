// The desktop app's own speaker is chosen once per start of the app (public/desktop-player.js). By Claude AI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVE_KEY, DesktopPlayer, PICK_WAIT_MS, START_KEY, cardConfig, findSpeaker } from '../public/desktop-player.js';

const NAME = 'Kontrolrum – PC';
const ID = 'media_player.kontrolrum_pc';
const speaker = { s: 'idle', a: { friendly_name: NAME } };
const room = { s: 'playing', a: { friendly_name: 'Spisestuen' } };
const ROOM = 'media_player.spisestuen';

function memory(values = {}) {
  const map = new Map(Object.entries(values));
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), map };
}

function player(storage, start = 'start-1', clock = { t: 1000 }) {
  const p = new DesktopPlayer({ storage, now: () => clock.t });
  p.configure({ name: NAME, start });
  return p;
}

test('the speaker is found by name, also with Music Assistant\'s suffix, and by its entity id', () => {
  assert.equal(findSpeaker(NAME, { [ID]: speaker, [ROOM]: room }, [ROOM, ID]), ID);
  assert.equal(findSpeaker(NAME, { 'media_player.pc': { s: 'idle', a: { friendly_name: `${NAME} (MA)` } } }, ['media_player.pc']), 'media_player.pc');
  assert.equal(findSpeaker(NAME, { [ID]: { s: 'idle', a: { friendly_name: 'Omdøbt' } } }, [ID]), ID);
});

test('a speaker that is offline, unknown or not allowed is not chosen', () => {
  assert.equal(findSpeaker(NAME, { [ID]: { ...speaker, s: 'unavailable' } }, [ID]), null);
  assert.equal(findSpeaker(NAME, { [ROOM]: room }, [ROOM]), null);
  assert.equal(findSpeaker(NAME, { [ID]: speaker }, [ROOM]), null);
  assert.equal(findSpeaker('', { [ID]: speaker }, [ID]), null);
});

test('every start of the app chooses the speaker once', () => {
  const storage = memory({ [ACTIVE_KEY]: JSON.stringify(ROOM) });
  const first = player(storage);
  assert.equal(first.pick({ [ID]: speaker }, [ID]), ID);
  assert.equal(first.pick({ [ID]: speaker }, [ID]), null);
  assert.equal(player(storage, 'start-2').pick({ [ID]: speaker }, [ID]), ID);
});

test('a speaker that signs on after the page has loaded is still chosen', () => {
  const clock = { t: 1000 };
  const p = player(memory(), 'start-1', clock);
  assert.equal(p.pick({ [ROOM]: room }, [ROOM]), null);
  clock.t += 8000;
  assert.equal(p.pick({ [ROOM]: room, [ID]: speaker }, [ROOM, ID]), ID);
});

test('the user\'s choice holds through a reload until the next start of the app', () => {
  const storage = memory();
  assert.equal(player(storage).pick({ [ID]: speaker }, [ID]), ID);
  storage.setItem(ACTIVE_KEY, JSON.stringify(ROOM));
  assert.equal(player(storage).pick({ [ID]: speaker, [ROOM]: room }, [ID, ROOM]), null);
  assert.equal(storage.getItem(ACTIVE_KEY), JSON.stringify(ROOM));
  assert.equal(player(storage, 'start-2').pick({ [ID]: speaker, [ROOM]: room }, [ID, ROOM]), ID);
});

test('a choice made while waiting for the speaker is not overruled', () => {
  const storage = memory();
  const p = player(storage);
  assert.equal(p.pick({ [ROOM]: room }, [ROOM]), null);
  storage.setItem(ACTIVE_KEY, JSON.stringify(ROOM));
  assert.equal(p.pick({ [ROOM]: room, [ID]: speaker }, [ROOM, ID]), null);
  assert.equal(storage.getItem(START_KEY), 'start-1');
});

test('the wait for the speaker ends', () => {
  const clock = { t: 1000 };
  const p = player(memory(), 'start-1', clock);
  clock.t += PICK_WAIT_MS + 1;
  assert.equal(p.pick({ [ID]: speaker }, [ID]), null);
});

test('a browser and an older desktop app behave as before', async () => {
  const storage = memory();
  const browser = new DesktopPlayer({ storage });
  await browser.load(undefined, 'http://kontrolrum');
  assert.equal(browser.active, false);
  assert.equal(browser.pick({ [ID]: speaker }, [ID]), null);
  assert.equal(browser.speaker({ [ID]: speaker }, [ID]), null);
  assert.equal(storage.map.size, 0);
  const off = new DesktopPlayer({ storage });
  await off.load(async () => 'null', 'http://kontrolrum');
  assert.equal(off.active, false);
  const broken = new DesktopPlayer({ storage });
  await broken.load(async () => { throw new Error('Kun fra Kontrolrum'); }, 'http://kontrolrum');
  assert.equal(broken.active, false);
});

test('the desktop app\'s answer is read', async () => {
  const p = new DesktopPlayer({ storage: memory() });
  let origin = '';
  await p.load(async (o) => { origin = o; return JSON.stringify({ name: NAME, start: 'x' }); }, 'http://kontrolrum');
  assert.equal(origin, 'http://kontrolrum');
  assert.equal(p.active, true);
});

test('only the desktop app\'s own speaker overrides the card\'s default player', () => {
  const card = { entities: [{ entity_id: ROOM }], default_player: ROOM };
  assert.equal(cardConfig(card, 16, false).default_player, ROOM);
  assert.equal('default_player' in cardConfig(card, 16, true), false);
  assert.deepEqual(cardConfig(card, 16, true).entities, card.entities);
  assert.deepEqual(cardConfig(null, 16, false), { entities: [], fill_height: true, top_offset: 0, bottom_offset: 16 });
});
