// Styring reads Home Assistant's own room control ("Alle Rum"): what its pop-ups offer is what can be pressed here – nothing else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRooms, parsePopup, controlsOf, idsOf, RoomControl, valveOf, batteryOf } from '../server/rooms.js';

const btn = (entity, name, tap = { action: 'toggle' }, more = {}) => ({ type: 'custom:button-card', entity, name, tap_action: tap, ...more });
const opt = (entity, name, option) => btn(entity, name, { action: 'perform-action', perform_action: 'input_select.select_option', target: { entity_id: entity }, data: { option } });
const popup = { type: 'custom:bubble-card', card_type: 'pop-up', hash: '#stue', cards: [
  { type: 'custom:button-card', name: 'Rumstatus', variables: { temp: 'sensor.t', lux: 'sensor.lux', openings: ['binary_sensor.d'] } },
  opt('input_select.p', 'Normal', 'Adaptiv'), opt('input_select.p', 'Nat', 'Nat'), btn('input_boolean.film', 'Filmlys'),
  { type: 'custom:local-conditional-card', id: 'stue_lys', card: { type: 'grid', cards: [btn('light.sofa', 'Off'), btn('light.sofa', 'Off')] } },
  { type: 'custom:local-conditional-card', id: 'stue_enheter', card: { type: 'grid', cards: [{ type: 'custom:button-card', template: 'sensor_big', entity: 'binary_sensor.d', variables: { name: 'Dør', icon: 'mdi:door' } }, { type: 'tile', entity: 'switch.printer', name: 'Printer' }] } },
  { type: 'custom:local-conditional-card', id: 'stue_media', card: { type: 'custom:mini-media-player', entity: 'media_player.tv' } },
  { type: 'custom:button-card', name: 'Styring' }, btn('automation.presence', 'Presence'), btn('fan.ovn', 'Brændeovn'),
  btn('script.restart_home_assistant', 'Genstart', { action: 'perform-action', perform_action: 'script.restart_home_assistant' }), btn('switch.restart_router', 'Genstart router'),
] };
const view = { cards: [{ type: 'custom:ha-home-room-overview-card-v3', rooms: [{ name: 'Stuen', popup: '#stue', icon: 'mdi:sofa', light: 'light.alle', temperature: 'sensor.t' }] }, popup] };

test('a pop-up becomes the room: profile, lamps, modes, controls, info and media, each once', () => {
  const [r] = parseRooms(view);
  assert.equal(r.id, 'stue'); assert.deepEqual(r.profile, { id: 'input_select.p', options: [{ label: 'Normal', value: 'Adaptiv', icon: '' }, { label: 'Nat', value: 'Nat', icon: '' }] });
  assert.deepEqual(r.lights.map((x) => x.id), ['light.sofa']); assert.deepEqual(r.modes.map((x) => x.name), ['Filmlys']);
  assert.deepEqual(r.controls.map((x) => x.id), ['automation.presence', 'fan.ovn']);
  assert.deepEqual(r.info.map((x) => x.name), ['Dør', 'Printer']); assert.deepEqual(r.media.map((x) => x.id), ['media_player.tv']);
  assert.ok(idsOf([r]).includes('sensor.lux'));
});

test('a small room without panes: its lamp is still a lamp', () => {
  assert.deepEqual(parsePopup({ cards: [btn('light.wc', 'Off')] }).lights.map((x) => x.id), ['light.wc']);
});

test('only what the pop-ups offer can be pressed: no restarts, no read-only tiles, no unknown profile', async () => {
  const calls = []; const ha = { states: new Map(), send: async () => ({ views: [{ path: 'cards', ...view }] }), callRaw: async (...a) => { calls.push(a); } };
  const rc = new RoomControl(ha); const ctl = controlsOf(parseRooms(view));
  for (const id of ['script.restart_home_assistant', 'switch.restart_router', 'switch.printer', 'binary_sensor.d']) { assert.equal(ctl.has(id), false, id); await assert.rejects(rc.act(id, 'toggle'), /må ikke styres/); }
  await assert.rejects(rc.act('input_select.p', 'option', 'Disco'), /Ukendt lysprofil'?/); await assert.rejects(rc.act('light.sofa', 'brightness', 500), /Ugyldig/);
  await rc.act('input_select.p', 'option', 'Nat'); await rc.act('light.sofa', 'brightness', 40); await rc.act('automation.presence', 'toggle');
  assert.deepEqual(calls.map((c) => [c[0], c[1]]), [['input_select', 'select_option'], ['light', 'turn_on'], ['automation', 'toggle']]);
  assert.equal(calls[1][2].brightness_pct, 40);
});

test('the rooms are streamed from Home Assistant: their entities are asked for, and asked for again only when the rooms change', async () => {
  let subs = 0; let conf = { views: [{ path: 'cards', ...view }] };
  const rc = new RoomControl({ states: new Map(), send: async () => conf, callRaw: async () => {} }, () => ({}), () => { subs += 1; });
  assert.deepEqual(rc.wanted(), []);
  await rc.load(true); assert.equal(subs, 1); assert.ok(rc.wanted().includes('input_select.p') && rc.wanted().includes('light.sofa'));
  await rc.load(true); assert.equal(subs, 1, 'same rooms: no new subscription');
  conf = { views: [{ path: 'cards', cards: [view.cards[0], { ...popup, cards: [...popup.cards, btn('light.ny', 'Ny', { action: 'toggle' })] }] }] };
  await rc.load(true); assert.equal(subs, 2);
});

test("a room's own buttons do what the room card does, and nothing else", async () => {
  const calls = []; const rec = async (...a) => { calls.push(a); };
  const ha = { states: new Map([['timer.scene_las_stue', { s: 'idle', a: {} }], ['climate.stue', { s: 'heat', a: { min_temp: 5, max_temp: 30 } }]]), callRaw: rec, call: rec };
  const rc = new RoomControl(ha); rc.load = async () => {};
  rc.rooms = [{ id: 'stue', key: 'stue', lights: [{ id: 'light.a' }], lock: 'timer.scene_las_stue', automation: 'automation.stue' }, { id: 'skur', key: '', lights: [], lock: '' }];
  rc.ctl = new Map([['climate.stue', { kind: 'climate' }]]);
  await rc.act('room:stue', 'off'); assert.deepEqual(calls.pop().slice(0, 3), ['script', 'rum_sluk_midlertidigt', { room: 'stue' }]);
  await rc.act('room:stue', 'lock'); assert.deepEqual(calls.splice(-2).map((c) => c.slice(0, 2).join('.')), ['timer.start', 'automation.turn_off']);
  await assert.rejects(rc.act('room:stue', 'restart'), /Ukendt handling/);
  await assert.rejects(rc.act('room:ukendt', 'off'), /Ukendt rum/);
  await assert.rejects(rc.act('room:skur', 'reset'), /ikke den funktion/);
  await assert.rejects(rc.act('climate.stue', 'temp', 99), /Ugyldig temperatur/);
  await assert.rejects(rc.act('climate.stue', 'toggle'), /Ugyldig temperatur/);
});

test('valve and battery are read from the thermostat, also when they arrive as text', () => {
  assert.equal(valveOf({ calibration_balance: JSON.stringify({ a: { 'valve%': 20 }, b: { 'valve%': 45 } }) }), 45);
  assert.equal(valveOf({}), null);
  assert.equal(batteryOf({ batteries: JSON.stringify({ 'climate.a': { battery: 80 }, 'climate.b': { battery: 35 }, 'sensor.x': { battery: 1 } }) }, new Map()), 35);
  assert.equal(batteryOf({ batteries: 'ikke json' }, new Map()), null);
});
