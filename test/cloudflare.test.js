// Cloudflare on Sundhed (server/cloudflare.js) against a fake Cloudflare API: status mapping, the two-poll hold time,
// the ignore list (also for the 5xx share), API errors as a yellow row with a way back, and the one-time token import.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kr-cf-'));
process.env.DATA_DIR = DIR;
const { Cloudflare, CF_DEFAULTS, tunnelLevel, hold, errorRate, rateLevel } = await import('../server/cloudflare.js');
const { mergeSettings } = await import('../server/defaults.js');

const ACC = '0123456789abcdef0123456789abcdef';
const conns = (n, colo = 'cph01') => Array.from({ length: n }, (_, i) => ({ colo_name: i % 2 ? 'fra03' : colo, client_version: '2026.10.0', is_pending_reconnect: false }));
const tunnel = (id, name, status = 'healthy', n = 4) => ({ id, name, status, connections: status === 'down' ? [] : conns(n), conns_inactive_at: status === 'down' ? '2026-11-03T18:01:40Z' : null });
const MIN = 60_000;

function fakeApi() {
  const st = {
    tunnels: [tunnel('t1', 'Hjem-tunnel'), tunnel('t2', 'Feriehus-tunnel'), tunnel('t3', 'Eksempel-tunnel')],
    zones: [{ id: 'z1', name: 'example.com', status: 'active', paused: false }],
    hosts: { t1: ['a.example.com', 'b.example.com'], t2: ['m.example.com'], t3: ['mb.example.com'] },
    all: [{ count: 900, dimensions: { clientRequestHTTPHost: 'a.example.com' } }, { count: 100, dimensions: { clientRequestHTTPHost: 'mb.example.com' } }],
    err: [{ count: 10, dimensions: { clientRequestHTTPHost: 'a.example.com', edgeResponseStatus: 502 } }, { count: 90, dimensions: { clientRequestHTTPHost: 'mb.example.com', edgeResponseStatus: 530 } }],
    fail: null, calls: [],
  };
  const json = (status, body) => ({ status, ok: status < 400, json: async () => body });
  st.fetch = async (url, init) => {
    st.calls.push({ url, auth: init.headers.authorization });
    if (st.fail === 'net') throw new Error('fetch failed');
    if (st.fail === 'auth') return json(403, { success: false, errors: [{ code: 9109, message: 'Invalid access token' }] });
    const u = new URL(url);
    if (u.pathname.endsWith('/cfd_tunnel')) return json(200, { success: true, result: st.tunnels, result_info: { total_pages: 1 } });
    const m = u.pathname.match(/cfd_tunnel\/([^/]+)\/configurations$/);
    if (m) return json(200, { success: true, result: { config: { ingress: [...st.hosts[m[1]].map((hostname) => ({ hostname })), { service: 'http_status:404' }] } } });
    if (u.pathname.endsWith('/zones')) return json(200, { success: true, result: st.zones, result_info: { total_pages: 1 } });
    if (u.pathname.endsWith('/healthchecks')) return json(200, { success: true, result: [], result_info: { total_pages: 1 } });
    if (u.pathname.endsWith('/graphql')) return json(200, { data: { viewer: { zones: [{ zoneTag: 'z1', all: st.all, err: st.err }] } } });
    return json(404, { success: false, errors: [{ message: 'No route' }] });
  };
  return st;
}

function make(api, extra = {}) {
  const secrets = { _cloudflare: { accountId: ACC, token: 'x'.repeat(40) } };
  // this home's ignore list lives in its local setup (site.json), never in the program
  const settings = mergeSettings(extra.settings || null, { cloudflare: { ...CF_DEFAULTS, ignore: ['Eksempel-tunnel'] } });
  let now = Date.parse('2026-11-03T18:00:00Z');
  const cf = new Cloudflare({ getSettings: () => settings, getSecrets: () => secrets, saveSecrets: () => {}, fetch: api.fetch, timers: false });
  const realNow = Date.now;
  const poll = async (advanceMin = 5) => { now += advanceMin * MIN; Date.now = () => now; try { await cf.poll(); return cf.rows(); } finally { Date.now = realNow; } };
  return { cf, poll, secrets, settings };
}
const row = (rows, id) => rows.find((r) => r.id === id);

test('tunnel status mapping', () => {
  assert.equal(tunnelLevel(tunnel('a', 'a')), 'good');
  assert.equal(tunnelLevel(tunnel('a', 'a', 'healthy', 3)), 'warning');
  assert.equal(tunnelLevel(tunnel('a', 'a', 'degraded', 4)), 'warning');
  assert.equal(tunnelLevel(tunnel('a', 'a', 'down')), 'critical');
  assert.equal(tunnelLevel({ status: 'inactive', connections: [] }), 'critical');
  assert.equal(tunnelLevel({ status: 'healthy', connections: [...conns(3), { colo_name: 'x', is_pending_reconnect: true }] }), 'warning', 'a connection waiting to reconnect does not count');
});

test('hold: a non-green state counts only after two polls and 5 minutes; green is taken at once', () => {
  const t0 = 1e12;
  let s = hold(null, 'good', t0);
  s = hold(s, 'critical', t0 + 5 * MIN); assert.equal(s.level, 'good');
  s = hold(s, 'good', t0 + 10 * MIN); assert.equal(s.level, 'good'); assert.equal(s.bad, null);
  s = hold(s, 'critical', t0 + 15 * MIN); assert.equal(s.level, 'good');
  s = hold(s, 'critical', t0 + 16 * MIN); assert.equal(s.level, 'good', 'two polls, but only one minute');
  s = hold(s, 'critical', t0 + 20 * MIN); assert.equal(s.level, 'critical'); assert.equal(s.lc, t0 + 20 * MIN);
  s = hold(s, 'warning', t0 + 25 * MIN); assert.equal(s.level, 'warning', 'already confirmed: follows the raw level');
  s = hold(s, 'good', t0 + 30 * MIN); assert.equal(s.level, 'good');
  assert.equal(hold(null, 'critical', t0).level, 'critical', 'first observation is taken as is');
});

test('5xx share and its level', () => {
  const r = errorRate([{ count: 1000, dimensions: { clientRequestHTTPHost: 'a' } }, { count: 50, dimensions: { clientRequestHTTPHost: 'skip' } }], [{ count: 60, dimensions: { clientRequestHTTPHost: 'a', edgeResponseStatus: 502 } }, { count: 50, dimensions: { clientRequestHTTPHost: 'skip', edgeResponseStatus: 530 } }], new Set(['skip']));
  assert.deepEqual([r.total, r.errors, r.pct], [1000, 60, 6]);
  assert.equal(rateLevel(r), 'warning');
  assert.equal(rateLevel({ errors: 10, pct: 50 }), 'good', 'too few errors to count');
  assert.equal(rateLevel({ errors: 300, pct: 30 }), 'critical');
});

test('rows: one per tunnel (the example tunnel ignored), zones row, blink, confirmation and back', async () => {
  const api = fakeApi();
  const { poll } = make(api);
  let rows = await poll();
  assert.deepEqual(rows.map((r) => r.id), ['cf-t-t1', 'cf-t-t2', 'cf-zones']);
  assert.ok(rows.every((r) => r.level === 'good'));
  assert.match(row(rows, 'cf-t-t1').text, /sund · 4 forbindelser/);
  assert.match(row(rows, 'cf-t-t1').detail, /cph01, fra03.*værter: a\.example\.com, b\.example\.com/);
  assert.match(row(rows, 'cf-t-t1').links[0].href, new RegExp(`^https://one\\.dash\\.cloudflare\\.com/${ACC}/networks/tunnels/cfd_tunnel/t1/`));
  // The ignored tunnel's host (90 errors of 100) is left out of the 5xx share: 10 of 900.
  assert.match(row(rows, 'cf-zones').text, /zonen example\.com aktiv · 5xx 1,1 % sidste time \(10 af 900\)/);
  assert.match(row(rows, 'cf-zones').detail, /skjult: Eksempel-tunnel/);
  assert.ok(!JSON.stringify(rows).includes('x'.repeat(40)), 'token never in the rows');

  api.tunnels[1] = tunnel('t2', 'Feriehus-tunnel', 'down');
  rows = await poll();
  assert.equal(row(rows, 'cf-t-t2').level, 'good', 'one poll is a blink');
  assert.match(row(rows, 'cf-t-t2').text, /^blink: nede siden/);
  rows = await poll();
  assert.equal(row(rows, 'cf-t-t2').level, 'critical');
  assert.match(row(rows, 'cf-t-t2').text, /^nede siden \d\d[.:]\d\d · ingen forbindelser/);

  api.tunnels[0] = tunnel('t1', 'Hjem-tunnel', 'healthy', 3);
  rows = await poll(); rows = await poll();
  assert.equal(row(rows, 'cf-t-t1').level, 'warning');
  assert.match(row(rows, 'cf-t-t1').text, /3 af 4 forbindelser/);

  api.tunnels[1] = tunnel('t2', 'Feriehus-tunnel'); api.tunnels[0] = tunnel('t1', 'Hjem-tunnel');
  rows = await poll();
  assert.equal(row(rows, 'cf-t-t2').level, 'good'); assert.equal(row(rows, 'cf-t-t1').level, 'good');
});

test('API errors: yellow "kan ikke læse Cloudflare" after the hold, tunnels unknown, back to green', async () => {
  const api = fakeApi();
  const { poll } = make(api);
  await poll();
  api.fail = 'auth';
  let rows = await poll();
  assert.equal(row(rows, 'cf-zones').level, 'good');
  assert.match(row(rows, 'cf-zones').text, /^blink: tunneler: token afvist/);
  assert.equal(row(rows, 'cf-t-t1').level, 'good', 'last data kept during a blink');
  rows = await poll();
  assert.equal(row(rows, 'cf-zones').level, 'warning');
  assert.match(row(rows, 'cf-zones').text, /^kan ikke læse Cloudflare: tunneler: token afvist \(HTTP 403\)/);
  assert.equal(row(rows, 'cf-t-t1').level, 'unknown');
  assert.match(row(rows, 'cf-t-t1').text, /^kan ikke læse Cloudflare – sidst set sund/);
  api.fail = 'net';
  rows = await poll();
  assert.match(row(rows, 'cf-zones').text, /fetch failed/);
  api.fail = null;
  rows = await poll();
  assert.ok(rows.every((r) => r.level === 'good'));
});

test('zone not active is red; settings can un-ignore a tunnel', async () => {
  const api = fakeApi();
  const { poll } = make(api, { settings: { cloudflare: { ignore: [] } } });
  let rows = await poll();
  assert.equal(rows.length, 4);
  assert.match(row(rows, 'cf-zones').text, /5xx 10 % sidste time \(100 af 1000\)/);
  assert.equal(row(rows, 'cf-zones').level, 'warning', '10 % with 100 errors is yellow');
  api.zones[0].status = 'pending';
  rows = await poll(); rows = await poll();
  assert.equal(row(rows, 'cf-zones').level, 'critical');
  assert.match(row(rows, 'cf-zones').text, /zone example\.com pending/);
});

test('no token: an unknown row, no API calls; one-time import moves the token into secrets and deletes the file', async () => {
  const api = fakeApi();
  const secrets = {};
  const settings = mergeSettings(null);
  let saved = 0;
  const f = path.join(DIR, 'cloudflare.json');
  fs.writeFileSync(f, JSON.stringify({ accountId: ACC, token: 'y'.repeat(40) }));
  const cf = new Cloudflare({ getSettings: () => settings, getSecrets: () => secrets, saveSecrets: () => { saved++; }, fetch: api.fetch, timers: false });
  assert.equal(secrets._cloudflare.accountId, ACC);
  assert.equal(secrets._cloudflare.token, 'y'.repeat(40));
  assert.equal(saved, 1);
  assert.ok(!fs.existsSync(f));
  await cf.poll();
  assert.ok(api.calls.every((c) => c.auth === `Bearer ${'y'.repeat(40)}`));
  const empty = new Cloudflare({ getSettings: () => settings, getSecrets: () => ({}), saveSecrets: () => {}, fetch: api.fetch, timers: false });
  const n = api.calls.length;
  await empty.poll();
  assert.equal(api.calls.length, n);
  assert.equal(empty.rows()[0].level, 'unknown');
});
