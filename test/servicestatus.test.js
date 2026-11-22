// The tray icon's count on the server against the page's own statusOf()/isProblem(): the same cases through both, so the two can't
// drift apart. The page's functions are cut out of public/app.js and run as they are.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { statusOf, isProblem, servicesSummary } from '../server/servicestatus.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
const cut = (from, to) => { const i = src.indexOf(from); assert.ok(i >= 0, from); const j = src.indexOf(to, i); assert.ok(j > i, to); return src.slice(i, j); };
const pageCode = [cut('function kumaState(prefix) {', 'function statusOf(svc) {'), cut('function statusOf(svc) {', 'function statusBadge('), cut('const isProblem = (svc) => {', 'function matches(svc)')].join('\n');
const page = (ha) => new Function('S', 'specials', `
  const ent = (id) => (id ? S.ha.states[id] : undefined); const st = (id) => ent(id)?.s;
  const haOk = () => !!S.ha.status.connected || Object.keys(S.ha.states || {}).length > 0;
  const linkOf = (svc) => S.ha.links?.[svc.id] || {};
  ${pageCode}
  return { statusOf, isProblem };`)({ bp: {}, ha: { states: ha.states, links: ha.links, status: { connected: ha.connected } } }, {});

const HA = {
  connected: true,
  states: {
    'binary_sensor.on': { s: 'on' }, 'binary_sensor.off': { s: 'off' }, 'sensor.temp': { s: '21' }, 'sensor.gone': { s: 'unavailable' },
    'sensor.kup_status': { s: 'up' }, 'sensor.kdown_status_2': { s: 'down' }, 'sensor.kother_status': { s: 'pending' },
    'switch.c_on': { s: 'on' }, 'switch.c_off': { s: 'off' },
  },
  links: { lc1: { container: 'switch.c_on' }, lc2: { container: 'switch.c_off' }, lc3: { container: 'switch.none' }, lk1: { kuma: 'kup' }, lk2: { kuma: 'kdown' } },
};
const CASES = [
  { id: 'off', disabled: true, probeResult: { state: 'down' } },
  { id: 'nomon', monitor: false, probeResult: { state: 'down' }, adapter: 'x', adapterResult: { ok: false, error: 'boom' } },
  { id: 'p1', probe: 'server', probeResult: { state: 'up', ms: 12 } }, { id: 'p2', probe: 'server', probeResult: { state: 'up' } },
  { id: 'p3', probe: 'server', probeResult: { state: 'warn', code: 503 } }, { id: 'p4', probe: 'server', probeResult: { state: 'down', error: 'Timeout' } },
  { id: 'p5', probe: 'server', probeResult: { state: 'down', code: 500 } }, { id: 'p6', probeResult: { state: 'down' } },
  { id: 'b1', probe: 'browser' }, { id: 'b2', probe: 'browser', statusEntity: 'binary_sensor.off' }, { id: 'b3', probe: 'browser', kuma: 'kup' },
  { id: 'e1', probe: 'none', statusEntity: 'binary_sensor.on' }, { id: 'e2', probe: 'none', statusEntity: 'binary_sensor.off' }, { id: 'e3', probe: 'none', statusEntity: 'binary_sensor.missing' },
  { id: 'a1', probe: 'none', adapter: 'x', adapterResult: { ok: true, data: { version: '1.2' } } }, { id: 'a2', probe: 'none', adapter: 'x', adapterResult: { ok: true, data: {} } },
  { id: 'a3', probe: 'none', adapter: 'x', adapterResult: { ok: false, error: 'Mangler nøgle' } }, { id: 'a4', probe: 'none', adapter: 'x', adapterResult: { ok: false, error: 'Privat repo' } },
  { id: 'a5', probe: 'none', adapter: 'x', adapterResult: { ok: false, error: 'HTTP 500' } }, { id: 'a6', probe: 'none', adapter: 'x', adapterResult: { ok: true, data: { problem: true } } },
  { id: 'a7', probe: 'server', probeResult: { state: 'up', ms: 3 }, adapter: 'x', adapterResult: { ok: false, error: 'HTTP 500' } },
  { id: 'a8', probe: 'server', probeResult: { state: 'up', ms: 3 }, adapter: 'x', adapterResult: { ok: true, data: { problem: true } } },
  { id: 'a9', probe: 'server', probeResult: { state: 'up', ms: 3 }, adapter: 'x', adapterResult: { ok: false, error: 'Udfyld adressen' } },
  { id: 'm1', probe: 'none', haMetrics: [{ entity: 'sensor.temp' }] }, { id: 'm2', probe: 'none', haMetrics: [{ entity: 'sensor.gone' }] }, { id: 'm3', probe: 'none', haMetrics: [{ entity: 'sensor.missing' }] },
  { id: 'lk1' }, { id: 'lk2' }, { id: 'k3', kuma: 'kother' }, { id: 'k4', kuma: 'knone' }, { id: 'lc1' }, { id: 'lc2' }, { id: 'lc3' }, { id: 'link', probe: 'none' },
];

for (const [name, ha] of [['Home Assistant connected', HA], ['Home Assistant gone', { connected: false, states: {}, links: {} }]]) {
  test(`server and page agree on every case – ${name}`, () => {
    const p = page(ha);
    for (const svc of CASES) {
      const a = p.statusOf(svc); const b = statusOf(svc, ha);
      assert.deepEqual([b.state, b.label, b.detail || ''], [a.state, a.label, a.detail || ''], `statusOf ${svc.id}`);
      assert.equal(isProblem(svc, ha), p.isProblem(svc), `isProblem ${svc.id}`);
    }
  });
}

test('summary: the parts add up, the text is the page\'s, problems by name with the ones that are down first', () => {
  const list = [
    { id: 'b', name: 'Ørsted', probe: 'server', probeResult: { state: 'down', error: 'x' } },
    { id: 'a', name: 'Arr', probe: 'server', probeResult: { state: 'down', error: 'x' } },
    { id: 'c', name: 'Bazarr', probe: 'server', probeResult: { state: 'warn', code: 503 } },
    { id: 'd', name: 'Fleet', probe: 'none', adapter: 'x', adapterResult: { ok: true, data: { problem: true } } },
    { id: 'e', name: 'API', probe: 'server', probeResult: { state: 'up' }, adapter: 'x', adapterResult: { ok: false, error: 'HTTP 500' } },
    { id: 'f', name: 'Ok', probe: 'server', probeResult: { state: 'up' } }, { id: 'g', name: 'Link', probe: 'browser' },
    { id: 'h', name: 'Nøgle mangler', probe: 'none', adapter: 'x', adapterResult: { ok: false, error: 'Mangler nøgle' } },
  ];
  const s = servicesSummary(list, HA);
  assert.deepEqual([s.total, s.up, s.warn, s.down, s.unknown, s.problems], [8, 3, 1, 2, 2, 5]);
  assert.equal(s.text, '3 oppe · 1 advarer · 2 nede · 2 måles ikke');
  assert.deepEqual(s.items.map((x) => [x.name, x.state, x.label]), [
    ['Arr', 'down', 'Nede'], ['Ørsted', 'down', 'Nede'], ['API', 'warn', 'API-fejl'], ['Bazarr', 'warn', 'HTTP 503'], ['Fleet', 'warn', 'Advarsel'],
  ]);
  assert.equal(servicesSummary(list, HA, { maxItems: 2 }).items.length, 2);
  assert.equal(servicesSummary(list, HA, { maxItems: 2 }).problems, 5, 'the count is not capped with the list');
  assert.equal(servicesSummary([], HA).text, '0 oppe');
});
