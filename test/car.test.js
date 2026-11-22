// the car's page and front-page card: the same rules as Home Assistant's car card
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCar as build, carIds } from '../server/car.js';

// the car's entity names come from Indstillinger (settings.car.prefix / chargerPrefix)
const CFG = { name: 'Minbil', prefix: 'minbil', chargerPrefix: 'lader' };
const buildCar = (raw, now) => build(raw, now, CFG);

const NOW = Date.parse('2026-11-18T20:00:00Z');
const base = (s = {}, more = {}) => ({ s: { 'device_tracker.minbil_location_tracker': 'home', 'sensor.minbil_home_charging_power': '0', 'sensor.minbil_shift_state': 'P', 'binary_sensor.minbil_plugged_in': 'off', 'select.minbil_charge_mode': 'smart', 'sensor.lader_charger_mode': 'connected', ...s }, blocks: [], ...more });
const block = { start: '2026-11-18T23:00:00+00:00', end: '2026-11-19T01:00:00+00:00', kwh: 30, cost: 56 };

test('nothing going on: no card on the front page', () => { assert.equal(buildCar(base(), NOW).kind, null); });
test('at home the charger decides: a car that only says "charging" is not charging', () => {
  assert.equal(buildCar(base({ 'sensor.minbil_charging': 'charging' }), NOW).kind, null);
  assert.equal(buildCar(base({ 'sensor.minbil_home_charging_power': '7.2' }), NOW).kind, 'charge');
});
test('away the car itself says it charges', () => { assert.equal(buildCar(base({ 'device_tracker.minbil_location_tracker': 'not_home', 'sensor.minbil_charging': 'charging' }), NOW).kind, 'charge'); });
test('a plan needs the cable in at home, a live mode and a block ahead', () => {
  const on = { 'binary_sensor.minbil_plugged_in': 'on' };
  assert.equal(buildCar(base(on, { blocks: [block] }), NOW).kind, 'plan');
  assert.equal(buildCar(base({}, { blocks: [block] }), NOW).kind, null);
  assert.equal(buildCar(base({ ...on, 'select.minbil_charge_mode': 'off' }, { blocks: [block] }), NOW).kind, null);
  assert.equal(buildCar(base({ ...on, 'sensor.lader_charger_mode': 'disconnected' }, { blocks: [block] }), NOW).kind, null);
  assert.equal(buildCar(base(on, { blocks: [{ ...block, end: '2026-11-18T19:00:00+00:00' }] }), NOW).kind, null);
});
test('driving shows, and charging goes before it', () => {
  assert.equal(buildCar(base({ 'sensor.minbil_shift_state': 'D' }), NOW).kind, 'drive');
  assert.equal(buildCar(base({ 'sensor.minbil_shift_state': 'D', 'sensor.minbil_home_charging_power': '3' }), NOW).kind, 'charge');
});
test('unknown figures stay empty, and tyre pressure is shown in bar', () => {
  const c = buildCar(base({ 'sensor.minbil_battery': 'unknown', 'sensor.minbil_tpms_front_left': '41.05' }), NOW);
  assert.equal(c.battery, null); assert.equal(c.tyres.fl, 2.8);
});

test('the entity names follow the settings, and no prefix = no car', () => {
  const a = carIds({ prefix: 'anna_bil', chargerPrefix: 'wallbox' });
  assert.ok(a.configured && a.ids.includes('sensor.anna_bil_battery') && a.ids.includes('sensor.wallbox_charger_mode'));
  assert.equal(carIds({}).configured, false);
  assert.equal(build({ s: { 'sensor.anna_bil_battery': '55' } }, NOW, { prefix: 'anna_bil', name: 'Annas bil' }).battery, 55);
  assert.equal(build({ s: { 'sensor.anna_bil_battery': '55' } }, NOW, { prefix: 'anna_bil', name: 'Annas bil' }).name, 'Annas bil');
});
