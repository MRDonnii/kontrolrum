// The cards that read through Home Assistant (Zigbee2MQTT, ESPHome, UniFi Protect, Uptime Kuma – server/adapters/hainfo.js):
// right after a restart HA is not connected yet. That is a short wait ("Venter på Home Assistant", the last figures kept),
// not "API-fejl: Ikke forbundet til Home Assistant" until the next round; only when HA stays away is it an error.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z2m, esphome, protect, kuma, HaWaiting, haWaitResult, HA_WAIT_MS, HA_RETRY_MS } from '../server/adapters/hainfo.js';
import { statusOf, isProblem } from '../server/servicestatus.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('without a connection to HA every HA card throws HaWaiting (the same text as before)', async () => {
  for (const a of [z2m, esphome, protect, kuma]) {
    await assert.rejects(a.fetch({ globals: { haTemplate: null } }), (e) => e instanceof HaWaiting && e.haWait === true && e.message === 'Ikke forbundet til Home Assistant', a.id);
  }
  // with a connection it renders as before
  const d = await kuma.fetch({ globals: { haTemplate: async () => [{ p: 'x', name: 'Eksempel', status: 'up', ms: '12', up: '99.9', type: 'http' }] } });
  assert.equal(d.metrics[0].value, 1);
});

test('the wait: the last figures stay, or "Venter på Home Assistant" – never an error – until HA has been away too long', () => {
  const t0 = 1_000_000;
  // first round after start: nothing to keep
  const w = haWaitResult(null, t0, t0 + 2000);
  assert.equal(w.ok, true); assert.equal(w.waiting, true);
  assert.equal(w.data.note, 'Venter på Home Assistant');
  assert.match(JSON.stringify(w.data.metrics), /venter/);
  // a result from before HA went away is kept (marked waiting) and stays the same while waiting
  const prev = { ok: true, data: { metrics: [{ label: 'Enheder', value: 7 }] }, at: t0 - 5000, ms: 40 };
  const k = haWaitResult(prev, t0, t0 + 1000);
  assert.deepEqual(k.data, prev.data); assert.equal(k.waiting, true);
  assert.equal(haWaitResult(k, t0, t0 + 2000), k);
  // an earlier error (not a wait) is not kept as data
  assert.equal(haWaitResult({ ok: false, error: 'x' }, t0, t0 + 1000).data.note, 'Venter på Home Assistant');
  // too long: the plain error again
  assert.equal(haWaitResult(prev, t0, t0 + HA_WAIT_MS + 1), null);
  assert.equal(haWaitResult(prev, null, t0), null, 'HA connected = nothing to wait for');
  assert.ok(HA_RETRY_MS >= 15_000 && HA_RETRY_MS <= 30_000, 'tried again within 15–30 s');
  // the card's status while waiting is not "API-fejl"
  const svc = { id: 'z', name: 'Zigbee', adapter: 'z2m', probe: 'none', adapterResult: w };
  assert.deepEqual(statusOf(svc, {}), { state: 'unknown', label: 'Venter', detail: 'Venter på Home Assistant' });
  assert.equal(isProblem(svc, {}), false);
  assert.equal(statusOf({ ...svc, adapterResult: { ok: false, error: 'Ikke forbundet til Home Assistant' } }, {}).label, 'API-fejl', 'after the wait: the error as before');
});

test('the server uses the wait for HaWaiting only, and fetches the waiting cards again when HA connects', () => {
  const src = fs.readFileSync(path.join(ROOT, 'server', 'index.js'), 'utf8');
  const fn = src.slice(src.indexOf('let haDownSince'), src.indexOf('async function pool('));
  assert.match(fn, /result = \(e\.haWait && haWaitResult\(runtime\[svc\.id\]\?\.adapter, haDownSince\)\) \|\| \{ ok: false, error: e\.message/);
  assert.match(fn, /setTimeout\(\(\) => \{ haRetry\.delete\(svc\.id\); runAdapter\(svc\)/);
  assert.match(fn, /if \(ha\.status\.connected\) \{\s*haDownSince = null;/);
  assert.match(fn, /runtime\[s\.id\]\?\.adapter\?\.waiting/);
});
