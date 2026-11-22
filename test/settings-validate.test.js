// PUT /api/settings's rules (server/settingsvalidate.js, 1.103.0 trin 3): every setting that has a screen in Indstillinger
// is checked field by field – unknown fields and keys are refused, types, limits and lists are checked, an object is merged
// into what is saved, null goes back to the default – and every default passes its own rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsPatch, checkValue, SCHEMA, ROUTE_KEYS, SettingsError } from '../server/settingsvalidate.js';
import { DEFAULT_SETTINGS, mergeSettings } from '../server/defaults.js';

const cur = () => mergeSettings({});
const patch = (body, now = cur()) => settingsPatch(body, now, DEFAULT_SETTINGS);
const refused = (body, re) => assert.throws(() => patch(body), (e) => e instanceof SettingsError && e.status === 400 && re.test(e.message), JSON.stringify(body));

test('every default passes its own rules, and every setting that is not the route\'s own has rules', () => {
  for (const k of Object.keys(DEFAULT_SETTINGS)) {
    if (ROUTE_KEYS.includes(k)) continue;
    assert.ok(SCHEMA[k], `rules for ${k}`);
    assert.doesNotThrow(() => checkValue(k, DEFAULT_SETTINGS[k]), k);
  }
  // the 15 that only lived in settings.json before 1.103.0 now have rules (and a screen)
  for (const k of ['energy', 'priceCard', 'home', 'leave', 'heat', 'overview', 'music', 'familyHa', 'backups', 'health', 'cloudflare', 'widget', 'probeIntervalSec', 'adapterIntervalSec', 'passkeyHosts', 'appDomain']) assert.ok(SCHEMA[k], k);
});

test('unknown keys and fields are refused with the field\'s name', () => {
  refused({ hemmelig: 1 }, /^hemmelig: ukendt indstilling/);
  refused({ updates: { manual: [], hvornaar: 1 } }, /^updates: ukendt felt "hvornaar"/); // updates has rules since the public release
  refused({ health: { unraidUrl: 'http://192.168.1.10', ukendt: true } }, /^health: ukendt felt "ukendt"/);
  refused({ cloudflare: { errorRate: { warnPct: 5, x: 1 } } }, /^cloudflare\.errorRate: ukendt felt "x"/);
  refused({ familyHa: { items: [{ id: 'hus', name: 'Hus', token: 'eyJ.demo' }] } }, /familyHa\.items\[1\]: ukendt felt "token"/);
  refused({ music: { people: [] } }, /^music: ukendt felt "people"/); // the persons have their own route
  refused(JSON.parse('{"__proto__": {"x": 1}}'), /ukendt indstilling/);
  refused({ heat: JSON.parse('{"vent": {"__proto__": {"x": 1}}}') }, /ugyldig nøgle/);
  refused([], /som et objekt/);
  // retired keys from older pages are dropped quietly; the route's own keys are left to the route
  assert.deepEqual(patch({ musicCardChannel: 'beta', kontrolrumChannel: 'beta', desktopRepo: 'o/r' }), {});
  // the phone notifications of 1.107 and before: an old page's block is dropped, never kept or refused
  assert.deepEqual(patch({ notify: { enabled: true, service: 'mobile_app_telefon' } }), {});
});

test('types, limits and lists', () => {
  refused({ probeIntervalSec: '60' }, /^probeIntervalSec: skal være et tal/);
  refused({ probeIntervalSec: 5 }, /mellem 15 og 3600/);
  refused({ adapterIntervalSec: 60.5 }, /helt tal/);
  refused({ calendarDays: 9 }, /mellem 1 og 7/);
  refused({ title: '   ' }, /må ikke være tom/);
  refused({ overview: { price: 'ikke en entitet' } }, /^overview\.price: .*er ikke en entitet/);
  refused({ overview: { weather: 'sensor.vejr' } }, /skal være en weather\.\*/);
  refused({ music: { defaultPlayer: 'light.stue' } }, /media_player/);
  refused({ car: { prefix: 'Store Bogstaver' } }, /kun små bogstaver/);
  refused({ updates: { unraidCheck: '25:00' } }, /klokkeslæt/);
  refused({ calendars: [{ entity: 'calendar.familie', allDay: 'ja' }] }, /true eller false/);
  refused({ leave: { exclude: '(uafsluttet' } }, /gyldigt mønster/);
  refused({ health: { unraidUrl: 'ftp://192.168.1.10' } }, /http:\/\/ eller https:\/\//);
  refused({ widget: { outsideUrl: 'https://bruger:kode@example.com' } }, /http/);
  refused({ health: { scrubDays: 0 } }, /mellem 1 og 365/);
  refused({ cloudflare: { errorRate: { warnPct: 101 } } }, /^cloudflare\.errorRate\.warnPct: skal være mellem 0 og 100/);
  refused({ cloudflare: { ignoreHosts: ['ok.example.com', 'ikke et navn'] } }, /^cloudflare\.ignoreHosts\[2\]: .*værtsnavn/);
  assert.deepEqual(patch({ passkeyHosts: [] }).passkeyHosts, [], 'no public name yet (a fresh install)');
  refused({ passkeyHosts: 'kontrolrum.example.com' }, /skal være en liste/);
  refused({ home: { hideAreas: ['x'.repeat(61)] } }, /højst 60 tegn/);
  refused({ home: { hideAreas: Array.from({ length: 51 }, (_, i) => `Rum ${i}`) } }, /højst 50 i listen/);
  refused({ energy: { groups: [{ title: 'Husstanden', items: [{ name: 'Strøm', month: 'binary_sensor.x' }] }] } }, /^energy\.groups\[1\]\.items\[1\]\.month: skal være en sensor/);
  refused({ energy: { groups: [{ items: [] }] } }, /energy\.groups\[1\]\.title: mangler/);
  refused({ backups: { items: [{ id: 'a b', name: 'X' }] } }, /backups\.items\[1\]\.id/);
  refused({ backups: { dir: 'backup' } }, /sti/);
  refused({ heat: { rooms: ['sensor.stue'] } }, /climate/);
  refused({ heat: { usage: [] } }, /heat\.usage: skal være et objekt/);
  refused({ priceCard: { url: 'javascript:alert(1)' } }, /sti i Home Assistant/);
  refused({ priceCard: { url: 'https://example.com/kort.js' } }, /sti i Home Assistant/);
  refused({ priceCard: { url: '/local/../api/states' } }, /sti i Home Assistant/);
  refused({ priceCard: { config: { a: 'x'.repeat(9000) } } }, /teksten er for lang|for stor/);
  refused({ groups: [{ id: 'hjem', name: 'Hjem', accent: 'blå' }] }, /farve/);
  refused({ groups: [] }, /mindst 1/);
  refused({ appDomain: 'ikke gyldigt!' }, /værtsnavn/);
});

test('an object is merged: only the fields sent change; null = back to the default', () => {
  const now = cur();
  now.health = { ...now.health, unraidUrl: 'http://192.168.1.50', entities: { unraid: 'sensor.eksempel' } };
  let p = patch({ health: { scrubDays: 30 } }, now);
  assert.equal(p.health.scrubDays, 30);
  assert.equal(p.health.unraidUrl, 'http://192.168.1.50', 'the rest stays');
  assert.deepEqual(p.health.entities, { unraid: 'sensor.eksempel' }, 'fields without a screen stay');
  // nested objects are merged too
  p = patch({ cloudflare: { errorRate: { warnPct: 7.5 } } }, now);
  assert.equal(p.cloudflare.errorRate.warnPct, 7.5);
  assert.equal(p.cloudflare.errorRate.critPct, DEFAULT_SETTINGS.cloudflare.errorRate.critPct);
  assert.equal(p.cloudflare.pollMin, DEFAULT_SETTINGS.cloudflare.pollMin);
  // null for a field or a whole block
  p = patch({ health: { unraidUrl: null } }, now);
  assert.equal(p.health.unraidUrl, DEFAULT_SETTINGS.health.unraidUrl);
  assert.equal(patch({ probeIntervalSec: null }, now).probeIntervalSec, DEFAULT_SETTINGS.probeIntervalSec);
  assert.deepEqual(patch({ heat: null }, now).heat, DEFAULT_SETTINGS.heat);
  assert.deepEqual(patch({ home: null }, now).home, DEFAULT_SETTINGS.home);
  const { home: _h, ...noHome } = DEFAULT_SETTINGS;
  const gone = settingsPatch({ home: null }, now, noHome);
  assert.ok('home' in gone && gone.home === undefined, 'no default: the key goes');
  // strings are trimmed, hosts lower-cased, and a list replaces the old one
  p = patch({ home: { name: '  Eksempelhus ', hideAreas: ['Lys grupper', 'Teknik'] }, passkeyHosts: ['Kontrolrum.Example.com'], appDomain: '' }, now);
  assert.equal(p.home.name, 'Eksempelhus');
  assert.deepEqual(p.home.hideAreas, ['Lys grupper', 'Teknik']);
  assert.deepEqual(p.passkeyHosts, ['kontrolrum.example.com']);
  assert.equal(p.appDomain, '');
  // a blank entity hides the field; free JSON is kept as sent
  p = patch({ overview: { alarm: '' }, priceCard: { config: { type: 'custom:eksempel-kort', days: false } } }, now);
  assert.equal(p.overview.alarm, '');
  assert.deepEqual(p.priceCard.config, { type: 'custom:eksempel-kort', days: false });
  assert.equal(p.priceCard.url, DEFAULT_SETTINGS.priceCard.url);
});

test('a field the schema does not know is kept when it comes back unchanged (matched on id, entity or place); new or changed is refused', () => {
  const now = cur();
  now.groups = [{ id: 'a', name: 'A', accent: '#123456', order: 2 }, { id: 'b', name: 'B', accent: '#654321' }];
  now.familyHa = { items: [{ id: 'hus', name: 'Hus', url: 'http://hus.eksempel:8123', poll: 600000 }] };
  now.heat = { ...now.heat, floors: [{ name: 'Bad', entity: 'input_number.bad', gammel: true }] };
  now.overview = { ...now.overview, gammel: 'x' };
  // the list sent in another order with the unknown field as it was: kept
  let p = patch({ groups: [{ id: 'b', name: 'B', accent: '#654321' }, { id: 'a', name: 'A2', accent: '#123456', order: 2 }] }, now);
  assert.deepEqual(p.groups[1], { id: 'a', name: 'A2', accent: '#123456', order: 2 });
  p = patch({ familyHa: { items: [{ id: 'hus', name: 'Hus', url: 'http://hus.eksempel:8123', poll: 600000 }] } }, now);
  assert.equal(p.familyHa.items[0].poll, 600000);
  p = patch({ heat: { floors: [{ name: 'Bad 2', entity: 'input_number.bad', gammel: true }] } }, now);
  assert.equal(p.heat.floors[0].gammel, true);
  // an object block: the unknown field stays whether it is sent back or not
  assert.equal(patch({ overview: { weather: 'weather.x' } }, now).overview.gammel, 'x');
  assert.equal(patch({ overview: { weather: 'weather.x', gammel: 'x' } }, now).overview.gammel, 'x');
  // changed, moved to another item, or new: refused
  assert.throws(() => patch({ groups: [{ id: 'a', name: 'A', accent: '#123456', order: 3 }] }, now), /groups\[1\]: ukendt felt "order"/);
  assert.throws(() => patch({ groups: [{ id: 'b', name: 'B', accent: '#654321', order: 2 }] }, now), /ukendt felt "order"/);
  // a new item is never compared with whatever was saved at its place in the list (1.103.1)
  assert.throws(() => patch({ groups: [{ id: 'c', name: 'C', accent: '#123456', order: 2 }, { id: 'b', name: 'B', accent: '#654321' }] }, now), /groups\[1\]: ukendt felt "order"/);
  assert.throws(() => patch({ overview: { gammel: 'y' } }, now), /overview: ukendt felt "gammel"/);
  assert.throws(() => patch({ groups: [{ id: 'a', name: 'A', accent: '#123456', __proto__: { x: 1 } }] }, now));
  assert.throws(() => patch({ heat: { floors: [{ name: 'Bad', entity: 'input_number.bad', ny: 1 }] } }, now), /ukendt felt "ny"/);
});
