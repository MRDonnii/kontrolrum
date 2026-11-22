// "Hjemme" on Overblik: who is home and where the others are – and nothing about places nobody is at.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPeople, tilePath } from '../server/people.js';

const raw = {
  people: [
    { id: 'person.a', name: 'Anna Test Hansen', s: 'home', lat: 56.4, lon: 10, src: 'device_tracker.anna_iphone', pic: true, lc: '2026-11-18T08:00:00+00:00' },
    { id: 'person.b', name: 'Bo Test Hansen', s: 'Sygehuset', lat: 56.46, lon: 10.03, src: 'device_tracker.bo_iphone', pic: false, lc: '2026-11-18T09:00:00+00:00' },
    { id: 'person.c', name: 'Cia Test Hansen', s: 'not_home', lat: 56.2, lon: 10.2, src: 'device_tracker.cia_ur_location', pic: false, lc: '2026-11-18T10:00:00+00:00' },
  ],
  zones: [{ id: 'zone.home', name: 'Hjem', lat: 56.4, lon: 10, r: 60 }, { id: 'zone.s', name: 'Sygehuset', lat: 56.46, lon: 10.03, r: 400 }, { id: 'zone.ven', name: 'Vennerne', lat: 56.1, lon: 10.1, r: 40 }],
  sensors: {
    'sensor.bo_iphone_battery_level': ['80', '%'], 'sensor.bo_iphone_activity': ['Automotive', null], 'sensor.bo_iphone_geocoded_location': ['Vejen 1\n8900 Byen\nDanmark', null],
    'sensor.hus_proximity_bo_test_hansen_distance': ['7900', 'm'], 'sensor.hus_proximity_bo_test_hansen_direction_of_travel': ['towards', null], 'sensor.bo_waze_travel_time': ['15.7', 'min'],
    'sensor.cia_ur_geocoded_location': ['Skovvej 2\n8000 Aarhus', null], 'sensor.anna_iphone_battery_level': ['unavailable', '%'],
  },
};

test('each person: at home, at a named place, or out at an address, with what the phone knows', () => {
  const { people } = buildPeople(raw); const [a, b, c] = people;
  assert.equal(a.where, 'home'); assert.equal(a.place, 'Hjemme'); assert.equal(a.battery, null); assert.equal(a.km, null);
  assert.equal(b.where, 'zone'); assert.equal(b.place, 'Sygehuset'); assert.equal(b.km, 7.9); assert.equal(b.dir, 'towards'); assert.equal(b.minutes, 15.7); assert.equal(b.battery, 80); assert.equal(b.address, 'Vejen 1, 8900 Byen');
  assert.equal(c.where, 'away'); assert.equal(c.place, null); assert.equal(c.address, 'Skovvej 2, 8000 Aarhus');
});

test('the map only shows home and places someone is at – never the other saved places', () => {
  assert.deepEqual(buildPeople(raw).zones.map((z) => z.name), ['Hjem', 'Sygehuset']);
});

test('map tiles: only real tile addresses are fetched', () => {
  assert.equal(tilePath(12, 2100, 1250), 'https://tile.openstreetmap.org/12/2100/1250.png');
  for (const a of [[30, 1, 1], [3, 99, 1], [3, -1, 1], ['3/../..', 1, 1]]) assert.equal(tilePath(...a), null, String(a));
});
