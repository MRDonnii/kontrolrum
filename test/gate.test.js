// 1.77: a gate or garage door asks before it opens (the iOS app guards "Åbn <navn>?" with Face ID); blinds never ask.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isGate } from '../server/home.js';

test('gates and garage doors need a confirmation, blinds do not', () => {
  assert.equal(isGate('cover.indgang', 'Indgang', 'gate'), true);
  assert.equal(isGate('cover.garagedor', 'Garagedør', null), true);
  assert.equal(isGate('cover.x', 'Låge mod vejen', null), true);
  assert.equal(isGate('cover.carport', 'Port', 'garage'), true);
  assert.equal(isGate('cover.stue_gardin', 'Stue gardin', 'curtain'), false);
  assert.equal(isGate('cover.kokken', 'Køkken', 'blind'), false);
  assert.equal(isGate('cover.garagen_gardin', 'Garagen gardin', 'curtain'), false);
  assert.equal(isGate('switch.garage_lys', 'Garage lys', null), false);
});
