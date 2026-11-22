// Varme: the ventilation row shows the level the unit runs right now (its own sensor), not only the chosen level.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSettings, DEFAULT_SETTINGS } from '../server/defaults.js';
import { Extras } from '../server/extras.js';

// A home's ventilation unit is part of its local setup (site.json); the program ships none. An example unit:
const VENT = {
  mode: 'select.vent_mode', level: 'select.vent_level', effective: 'sensor.vent_effective', bypass: 'select.vent_bypass', afterheat: 'climate.vent_afterheat',
  cool: ['button.vent_cool_30'], coolStop: 'button.vent_cool_stop', boost: ['button.vent_boost_15', 'button.vent_boost_30'], boostStop: 'button.vent_boost_stop',
  freeCool: 'switch.vent_free_cool', fireplace: 'select.vent_fireplace', bonfire: 'select.vent_bonfire',
  info: { outdoor: 'sensor.vent_outdoor', supply: 'sensor.vent_supply', co2: 'sensor.vent_co2', standby: 'select.vent_standby' },
  alarms: ['binary_sensor.vent_alarm_fan', 'binary_sensor.vent_alarm_frost'],
};
const SITE = { heat: { ...DEFAULT_SETTINGS.heat, vent: VENT } };

test('the running ventilation level is part of the Varme settings, also for a saved block from before it existed', () => {
  const dv = VENT;
  assert.match(dv.effective, /^sensor\./);
  assert.equal(mergeSettings(null, SITE).heat.vent.effective, dv.effective);
  const old = { heat: { vent: { mode: dv.mode, level: dv.level, bypass: dv.bypass } } };
  assert.equal(mergeSettings(old, SITE).heat.vent.effective, dv.effective);
  const other = { heat: { vent: { mode: 'select.x_mode', level: 'select.x_level' } } };
  assert.equal(mergeSettings(other, SITE).heat.vent.effective, undefined); // another unit: no guessed sensor
  const none = { heat: { vent: { ...dv, effective: '' } } };
  assert.equal(mergeSettings(none, SITE).heat.vent.effective, '');
});

// The ventilation card: its controls (boost, cooling, free cooling, fireplace, bonfire), its read-only facts and the unit's alarms.
test('a saved ventilation block for the same unit gets the card keys added later; another unit gets nothing guessed', () => {
  const dv = VENT;
  assert.ok(dv.boost.length && dv.coolStop && dv.freeCool && dv.info.outdoor && dv.alarms.length);
  const old = { heat: { vent: { mode: dv.mode, level: dv.level, bypass: dv.bypass, effective: dv.effective, cool: dv.cool } } };
  const before = structuredClone(old);
  const m = mergeSettings(old, SITE).heat.vent;
  assert.deepEqual(m.boost, dv.boost);
  assert.equal(m.freeCool, dv.freeCool);
  assert.deepEqual(m.info, dv.info);
  assert.deepEqual(m.alarms, dv.alarms);
  assert.deepEqual(old, before);                                   // the saved block itself is not changed
  // a saved info map keeps its own entities (also an emptied role) and gets the roles added later
  const part = { heat: { vent: { ...dv, info: { outdoor: 'sensor.mine_ude', co2: '' } } } };
  const pi = mergeSettings(part, SITE).heat.vent.info;
  assert.equal(pi.outdoor, 'sensor.mine_ude');
  assert.equal(pi.co2, '');
  assert.equal(pi.supply, dv.info.supply);
  const other = { heat: { vent: { mode: 'select.x_mode', level: 'select.x_level' } } };
  const o = mergeSettings(other, SITE).heat.vent;
  assert.equal(o.info, undefined);
  assert.equal(o.boost, undefined);
  const none = { heat: { vent: { ...dv, boost: [] } } };
  assert.deepEqual(mergeSettings(none, SITE).heat.vent.boost, []);
});

test('the card reads its facts and alarms but only the controls can be changed', async () => {
  const settings = mergeSettings(null, SITE);
  const fake = { settings, heatCtlIds: Extras.prototype.heatCtlIds, heatInfoIds: Extras.prototype.heatInfoIds };
  const ids = Extras.prototype.heatIds.call(fake);
  const v = settings.heat.vent;
  for (const id of [...v.boost, v.boostStop, v.coolStop, v.freeCool, v.fireplace, v.bonfire, v.info.co2, v.info.standby, ...v.alarms]) assert.ok(ids.includes(id), id);
  assert.equal(new Set(ids).size, ids.length);                       // each entity once in the template
  const ctl = Extras.prototype.heatCtlIds.call(fake);
  assert.ok(ctl.includes(v.boost[0]) && ctl.includes(v.freeCool));
  assert.ok(!ctl.includes(v.info.standby) && !ctl.includes(v.alarms[0]));
  // a read-only fact is refused before Home Assistant is asked
  let asked = false;
  const ext = { ...fake, heat: async () => { asked = true; return { states: {} }; }, ctx: { ha: {} } };
  await assert.rejects(Extras.prototype.heatSet.call(ext, v.info.standby, 'option', 'Permanent'), /må ikke styres/);
  assert.equal(asked, false);
});
