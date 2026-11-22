import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLayout, shortName, mergeSameName, leavesOut } from '../server/home.js';

test('names lose the room in front', () => {
  assert.equal(shortName('Køkken Loft', 'Køkken'), 'Loft');
  assert.equal(shortName('Køkken - spot', 'Køkken'), 'Spot');
  assert.equal(shortName('Køkken', 'Køkken'), 'Køkken');
  assert.equal(shortName('Loftlampe', 'Stue'), 'Loftlampe');
});

test('only room things that may be switched from here', () => {
  const l = buildLayout({
    floors: [{ floor_id: 'st', name: 'Stueetage', level: 0 }],
    areas: [{ area_id: 'stue', name: 'Stue', floor_id: 'st' }, { area_id: 'tom', name: 'Tom' }, { area_id: 'kok', name: 'Køkken' }],
    devices: [{ id: 'd1', area_id: 'stue' }, { id: 'd2', area_id: 'kok', disabled_by: 'user' }],
    entities: [
      { ei: 'light.loft', di: 'd1' },
      { ei: 'light.skjult', ai: 'stue', hb: true },
      { ei: 'switch.genstart', ai: 'stue', ec: 0 },
      { ei: 'switch.led', ai: 'stue', pl: 'unifi' },
      { ei: 'switch.bil_lader', ai: 'stue', pl: 'tesla_fleet' },
      { ei: 'switch.al_sleep', ai: 'stue', pl: 'adaptive_lighting' },
      { ei: 'switch.stue_thermostat_smart_temperature_control', ai: 'stue', pl: 'mqtt' },
      { ei: 'switch.teknikrum_tower', ai: 'stue', pl: 'shelly' },
      { ei: 'switch.vaskemaskine', ai: 'kok', pl: 'shelly' },
      { ei: 'sensor.temp', ai: 'stue' },
      { ei: 'light.uden_rum' },
      { ei: 'light.via_slaaet_fra_enhed', di: 'd2' },
      { ei: 'scene.hygge', ai: 'stue' },
    ],
    skipPower: 'tower|kiosk', // the machines' power switches: from Indstillinger (home.skipPower)
  });
  assert.deepEqual([...l.ids].sort(), ['light.loft', 'scene.hygge', 'switch.vaskemaskine']);
  assert.equal(l.floors[0].floor, 'Stueetage');
  assert.deepEqual(l.floors[0].areas.map((a) => a.name), ['Stue']);
  assert.equal(l.floors[1].floor, 'Andre rum');
});

test('bulbs with the same name in a room become one tile', () => {
  const m = mergeSameName([
    { id: 'light.a', name: 'Bryggers', s: 'off', b: null, dim: true },
    { id: 'light.b', name: 'bryggers', s: 'on', b: 40, dim: true },
    { id: 'light.c', name: 'Bryggers', s: 'on', b: 70, dim: true },
    { id: 'switch.d', name: 'Bryggers', s: 'off' },
    { id: 'light.e', name: 'Lys', s: 'off' },
  ]);
  assert.deepEqual(m.map((x) => x.id), ['light.a,light.b,light.c', 'switch.d', 'light.e']);
  assert.equal(m[0].s, 'on'); assert.equal(m[0].b, 70); assert.equal(m[0].n, 3);
});

test('a group in the room hides its single bulbs, not other groups', () => {
  const states = { 'light.g': { m: ['light.p1', 'light.p2', 'light.sub'] }, 'light.sub': { m: ['light.p3'] }, 'light.p1': {}, 'light.p2': {}, 'light.p3': {}, 'light.x': {} };
  assert.deepEqual(leavesOut(Object.keys(states), states), ['light.g', 'light.sub', 'light.x']);
});
