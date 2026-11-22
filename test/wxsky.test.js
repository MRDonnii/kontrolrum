// The living sky (public/ny/js/wxsky.js): the real weather decides what the sky shows; the sun and moon stand where they really are.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skyTargets, moonAt, sunAt } from '../public/ny/js/wxsky.js';

test('the cover follows the measured clouds, and rain or snow always comes with a closed sky', () => {
  assert.equal(skyTargets({ condition: 'partlycloudy', cloud: 40 }).cov, 0.4);
  assert.equal(skyTargets({ condition: 'sunny' }).cov, 0.05);
  assert.ok(skyTargets({ condition: 'rainy', cloud: 30 }).cov >= 0.88);
});

test('rain comes from the radar too: showers under a partly cloudy sky, harder rain draws more, frost makes it snow', () => {
  assert.equal(skyTargets({ condition: 'sunny', rain: 0 }).rain, 0);
  const light = skyTargets({ condition: 'partlycloudy', rain: 0.3 }); const hard = skyTargets({ condition: 'pouring', rain: 9 });
  assert.ok(light.rain > 0 && hard.rain > light.rain); assert.ok(hard.dark > light.dark);
  const frost = skyTargets({ condition: 'rainy', rain: 1, temp: -2 }); assert.equal(frost.rain, 0); assert.ok(frost.snow > 0);
});

test('fog comes with poor visibility, lightning only when there is some', () => {
  assert.equal(skyTargets({ condition: 'cloudy', vis: 30 }).fog, 0); assert.ok(skyTargets({ condition: 'cloudy', vis: 1 }).fog > 0.5);
  assert.equal(skyTargets({ condition: 'rainy', lightning: 0 }).storm, false); assert.equal(skyTargets({ condition: 'rainy', lightning: 3 }).storm, true);
});

test('the sun and the moon stand where they should over Denmark', () => {
  const noon = sunAt(Date.parse('2026-06-21T11:20:00Z')); assert.ok(noon.el > 55 && noon.el < 59, `sun ${noon.el}`); assert.ok(Math.abs(noon.az - 180) < 12, `az ${noon.az}`);
  assert.ok(sunAt(Date.parse('2026-12-21T23:00:00Z')).el < -40);
  assert.ok(Math.abs(moonAt(Date.parse('2026-11-24T14:53:00Z')).phase - 0.5) < 0.04, 'full moon 24 Nov 2026');
  assert.ok(Math.min(moonAt(Date.parse('2026-11-09T07:02:00Z')).phase, 1 - moonAt(Date.parse('2026-11-09T07:02:00Z')).phase) < 0.04, 'new moon 9 Nov 2026');
});
