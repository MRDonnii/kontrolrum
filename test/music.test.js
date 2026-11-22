// The music player's allowlist (server/music.js): what the card may send to Home Assistant through /api/music/ws.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkMusicMsg, isDesktopSpeaker, musicCardSettings, musicPlayers, sendspinUrl } from '../server/music.js';

const ctx = {
  players: new Set(['media_player.stue', 'media_player.kokken']),
  favButtons: new Map([['media_player.stue', 'button.stue_favorite_current_song']]),
  queues: new Set(['q-stue']),
  maEntry: 'MA1', mqEntry: 'MQ1',
};
const svc = (domain, service, service_data = {}, target, extra = {}) => ({ type: 'call_service', domain, service, service_data, ...(target ? { target: { entity_id: target } } : {}), ...extra });
const refused = (msg, re) => assert.throws(() => checkMusicMsg(msg, ctx), re);

test('config entries are answered with the server\'s own', () => {
  assert.deepEqual(checkMusicMsg({ type: 'config_entries/get', domain: 'music_assistant' }, ctx).local, [{ entry_id: 'MA1', domain: 'music_assistant', state: 'loaded' }]);
  assert.deepEqual(checkMusicMsg({ type: 'config_entries/get', domain: 'mass_queue' }, { ...ctx, mqEntry: null }).local, []);
  refused({ type: 'config_entries/get', domain: 'hassio' }, /Ukendt integration/);
});

test('other websocket messages and domains are refused', () => {
  refused({ type: 'auth/current_user' }, /Ukendt besked/);
  refused({ type: 'get_states' }, /Ukendt besked/);
  refused(svc('light', 'turn_on', {}, 'light.stue'), /ikke tilladt/);
  refused(svc('homeassistant', 'restart'), /ikke tilladt/);
  refused(svc('script', 'turn_on', {}, 'script.x'), /ikke tilladt/);
});

test('media_player: only the user\'s MA players, known services and checked fields', () => {
  const c = checkMusicMsg(svc('media_player', 'volume_set', { entity_id: 'media_player.stue', volume_level: 0.4 }), ctx);
  assert.deepEqual(c.send, { type: 'call_service', domain: 'media_player', service: 'volume_set', service_data: { volume_level: 0.4 }, target: { entity_id: 'media_player.stue' } });
  assert.equal(c.control, true);
  refused(svc('media_player', 'media_pause', {}, 'media_player.apple_tv'), /Ukendt afspiller/);
  refused(svc('media_player', 'play_media', { media_content_id: 'x', media_content_type: 'music' }, 'media_player.stue'), /ikke tilladt/);
  refused(svc('media_player', 'volume_set', { volume_level: 3 }, 'media_player.stue'), /Ugyldig/);
  refused(svc('media_player', 'repeat_set', { repeat: 'sometimes' }, 'media_player.stue'), /Ugyldig/);
  refused(svc('media_player', 'media_pause', { entity_id: ['media_player.stue', 'media_player.kokken'] }), /én afspiller/);
  assert.deepEqual(checkMusicMsg(svc('media_player', 'join', { group_members: ['media_player.kokken'] }, 'media_player.stue'), ctx).send.service_data, { group_members: ['media_player.kokken'] });
  refused(svc('media_player', 'join', { group_members: ['media_player.apple_tv'] }, 'media_player.stue'), /Ukendt afspiller/);
});

test('buttons: only the players\' "favorite current song" buttons', () => {
  assert.equal(checkMusicMsg(svc('button', 'press', { entity_id: 'button.stue_favorite_current_song' }), ctx).control, true);
  refused(svc('button', 'press', {}, 'button.genstart_router'), /knap/);
});

test('music_assistant: config entry forced, reads are not control, plays are', () => {
  const lib = checkMusicMsg(svc('music_assistant', 'get_library', { config_entry_id: 'OTHER', media_type: 'album', limit: 50, offset: 0, order_by: 'name', favorite: true }, undefined, { return_response: true }), ctx);
  assert.equal(lib.send.service_data.config_entry_id, 'MA1');
  assert.equal(lib.send.return_response, true);
  assert.equal(lib.control, false);
  refused(svc('music_assistant', 'get_library', { media_type: 'album', evil: 1 }), /Feltet evil/);
  assert.equal(checkMusicMsg(svc('music_assistant', 'get_queue', {}, 'media_player.kokken', { return_response: true }), ctx).control, false);
  const play = checkMusicMsg(svc('music_assistant', 'play_media', { media_id: 'library://album/2', media_type: 'album', enqueue: 'replace' }, 'media_player.stue'), ctx);
  assert.equal(play.control, true);
  assert.deepEqual(play.send.target, { entity_id: 'media_player.stue' });
  refused(svc('music_assistant', 'play_media', { media_id: 'javascript:alert(1)' }, 'media_player.stue'), /Ugyldig/);
  refused(svc('music_assistant', 'play_media', { media_id: 'library://album/2' }, 'media_player.apple_tv'), /Ukendt afspiller/);
  refused(svc('music_assistant', 'transfer_queue', { source_player: 'media_player.apple_tv' }, 'media_player.stue'), /Ukendt afspiller/);
  assert.throws(() => checkMusicMsg(svc('music_assistant', 'get_library', { media_type: 'album' }), { ...ctx, maEntry: null }), /Music Assistant er ikke sat op/);
});

test('mass_queue: queue actions on own players, only the allowed raw commands, own queues only', () => {
  assert.equal(checkMusicMsg(svc('mass_queue', 'remove_queue_item', { entity: 'media_player.stue', queue_item_id: 'abc123' }), ctx).control, true);
  refused(svc('mass_queue', 'remove_queue_item', { entity: 'media_player.apple_tv', queue_item_id: 'abc' }), /Ukendt afspiller/);
  const cmd = checkMusicMsg(svc('mass_queue', 'send_command', { config_entry_id: 'X', command: 'music/albums/album_tracks', data: { item_id: '2', provider_instance_id_or_domain: 'library' } }, undefined, { return_response: true }), ctx);
  assert.equal(cmd.send.service_data.config_entry_id, 'MQ1');
  assert.equal(cmd.control, false);
  assert.equal(checkMusicMsg(svc('mass_queue', 'send_command', { command: 'music/favorites/add_item', data: { item: 'spotify://track/1' } }), ctx).control, true);
  // the user's own play history (the home page as in Spotify): only how many, read-only
  assert.equal(checkMusicMsg(svc('mass_queue', 'send_command', { command: 'music/recently_played_items', data: { limit: 40 } }), ctx).control, false);
  refused(svc('mass_queue', 'send_command', { command: 'music/recently_played_items', data: { limit: 40, userid: 'someone-else' } }), /Ugyldige felter/);
  refused(svc('mass_queue', 'send_command', { command: 'music/recently_played_items', data: { limit: 500 } }), /Ugyldig/);
  refused(svc('mass_queue', 'send_command', { command: 'players/cmd/power', data: {} }), /kommando er ikke tilladt/);
  refused(svc('mass_queue', 'send_command', { command: 'config/providers/remove', data: {} }), /kommando er ikke tilladt/);
  refused(svc('mass_queue', 'send_command', { command: 'music/item_by_uri', data: { uri: { nested: 1 } } }), /Ugyldig/);
  assert.ok(checkMusicMsg(svc('mass_queue', 'send_command', { command: 'player_queues/items', data: { queue_id: 'q-stue', limit: 100, offset: 0 } }), ctx).send);
  refused(svc('mass_queue', 'send_command', { command: 'player_queues/items', data: { queue_id: 'q-someone-else' } }), /Ukendt kø/);
  assert.throws(() => checkMusicMsg(svc('mass_queue', 'get_recommendations', { entity: 'media_player.stue' }), { ...ctx, mqEntry: null }), /mass_queue/);
});

test('musicCardSettings finds the card on a dashboard and keeps its speakers, names and default', () => {
  const cfg = { views: [{ cards: [{ type: 'vertical-stack', cards: [{ type: 'custom:ha-music-card', default_player: 'media_player.b',
    entities: [{ entity_id: 'media_player.b', name: 'Bad' }, 'media_player.a', { entity_id: 'light.x' }, 7] }] }] }] };
  assert.deepEqual(musicCardSettings(cfg), {
    entities: [{ entity_id: 'media_player.b', name: 'Bad' }, { entity_id: 'media_player.a' }], default_player: 'media_player.b' });
  assert.equal(musicCardSettings({ views: [] }), null);
  assert.equal(musicCardSettings(null), null);
});

test('musicPlayers limits the card list to the allowed Music Assistant players', () => {
  const card = { entities: [{ entity_id: 'media_player.b', name: 'Bad' }, { entity_id: 'media_player.other' }], default_player: 'media_player.other' };
  assert.deepEqual(musicPlayers(['media_player.a', 'media_player.b'], card), {
    players: ['media_player.b'], card: { entities: [{ entity_id: 'media_player.b', name: 'Bad' }], default_player: null } });
  assert.deepEqual(musicPlayers(['media_player.a'], null), { players: ['media_player.a'], card: null });
  assert.deepEqual(musicPlayers(['media_player.a'], card), { players: ['media_player.a'], card: null });
});

test('the desktop app finds Music Assistant\'s Sendspin server through the Music Assistant service', () => {
  assert.equal(sendspinUrl([{ adapter: 'glances', url: 'http://192.168.1.10:61208/' }, { adapter: 'musicassistant', url: 'http://192.168.1.10:8095/' }]), 'ws://192.168.1.10:8927/sendspin');
  assert.equal(sendspinUrl([{ adapter: 'musicassistant', url: 'http://[fd00::10]:8095/' }]), 'ws://[fd00::10]:8927/sendspin');
  assert.equal(sendspinUrl([{ adapter: 'musicassistant', url: 'http://192.168.1.10:8095/', disabled: true }]), null);
  assert.equal(sendspinUrl([{ adapter: 'musicassistant' }]), null);
  assert.equal(sendspinUrl([{ adapter: 'musicassistant', url: 'ikke en adresse' }]), null);
  assert.equal(sendspinUrl([]), null);
});

test('the desktop app\'s speakers are recognised by name or entity id', () => {
  assert.equal(isDesktopSpeaker('media_player.pc', 'Kontrolrum – ARBEJDS-PC'), true);
  assert.equal(isDesktopSpeaker('media_player.kontrolrum_macbook', undefined), true);
  assert.equal(isDesktopSpeaker('media_player.stue', 'Stue'), false);
  assert.equal(isDesktopSpeaker('media_player.stue', 'Kontrolrummet'), false);
});

test('a card\'s fixed list of speakers still offers the desktop apps\' own speakers', () => {
  const card = { entities: [{ entity_id: 'media_player.stue', name: 'Stuen' }], default_player: 'media_player.stue' };
  const allowed = ['media_player.stue', 'media_player.kokken', 'media_player.kontrolrum_pc'];
  const r = musicPlayers(allowed, card, ['media_player.kontrolrum_pc']);
  assert.deepEqual(r.players, ['media_player.stue', 'media_player.kontrolrum_pc']);
  assert.deepEqual(r.card.entities, [{ entity_id: 'media_player.stue', name: 'Stuen' }, { entity_id: 'media_player.kontrolrum_pc' }]);
  assert.equal(r.card.default_player, 'media_player.stue');
  // not for a user who may not use that speaker, and never twice
  assert.deepEqual(musicPlayers(['media_player.stue'], card, ['media_player.kontrolrum_pc']).players, ['media_player.stue']);
  const listed = { entities: [{ entity_id: 'media_player.kontrolrum_pc' }], default_player: null };
  assert.deepEqual(musicPlayers(allowed, listed, ['media_player.kontrolrum_pc']).players, ['media_player.kontrolrum_pc']);
  // without a card everything allowed is offered, as before
  assert.deepEqual(musicPlayers(allowed, null, ['media_player.kontrolrum_pc']).players, allowed);
});
