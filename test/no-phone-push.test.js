// Owner rule: Kontrolrum never sends notifications to phones. The "Send også beskeder til telefonen" feature (Home
// Assistant notify.* / mobile_app_*, 1.107.0 and before) is gone, and nothing may bring it back:
// - the source: no notify.* service call, no mobile_app_ phone, no /api/x/notify route, no settings for it;
// - server/ha.js refuses a call_service in the notify domain, whoever asks;
// - the whole server against a fake HA that records every service call: an old install's settings.json with the notify
//   block switched on (a phone chosen, an outage long past the limit, a morning digest due) starts, is not rewritten,
//   shows nothing of it, and after the first minute's check HA has seen no notify.* call. The outage is in Hændelser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SETTINGS, mergeSettings, baseSettings } from '../server/defaults.js';
import { SCHEMA, settingsPatch } from '../server/settingsvalidate.js';
import { HomeAssistant } from '../server/ha.js';
import { startFakeStyringHa } from './fake-styring-ha.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------- the source ----------
function sources(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['node_modules', 'vendor', 'fonts'].includes(e.name)) sources(p, out); }
    else if (/\.(m?js|html)$/.test(e.name)) out.push(p);
  }
  return out;
}
const FILES = [...sources(path.join(ROOT, 'server')), ...sources(path.join(ROOT, 'public'))];
const FORBIDDEN = [
  [/domain\s*:\s*['"`]notify['"`]/, 'a call_service in the notify domain'],
  [/\bcall(?:Raw|Service)\s*\(\s*['"`]notify['"`]/, 'callRaw/callService("notify", …)'],
  [/['"`]notify\.[a-z0-9_]+['"`]/, 'a notify.<service> name'],
  [/\/api\/services\/notify/, 'HA\'s REST notify service'],
  [/mobile_app_/, 'a companion-app phone (mobile_app_…)'],
  [/\/api\/x\/notify/, 'the old /api/x/notify routes'],
  [/notifyServices|renderNotifyTab|data-form="notify"|notify-test/, 'the old phone settings'],
  [/settings\.notify|S\.settings\.notify|fallbacks\?*\.notifyUrl/, 'the old notify settings being read'],
  [/Send også beskeder til telefonen/, 'the old switch'],
];

test('source: no notify.* service call, no phone, no routes or settings for it', () => {
  assert.ok(FILES.length > 30, `the sources were found (${FILES.length})`);
  const hits = [];
  for (const f of FILES) {
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    lines.forEach((line, i) => { for (const [re, what] of FORBIDDEN) if (re.test(line)) hits.push(`${path.relative(ROOT, f)}:${i + 1}: ${what}`); });
  }
  assert.deepEqual(hits, []);
  assert.equal('notify' in DEFAULT_SETTINGS, false, 'no default');
  assert.equal(Object.hasOwn(SCHEMA, 'notify'), false, 'no schema');
});

test('settings: an old notify block (settings.json or site.json) is dropped, an old page sending it gets no error', () => {
  const old = { enabled: true, service: 'mobile_app_telefon', down: true, downMinutes: 1, morning: '00:00' };
  assert.equal('notify' in mergeSettings({ notify: old }), false);
  assert.equal('notify' in mergeSettings({ notify: old }, { notify: old }), false);
  assert.equal('notify' in baseSettings({ notify: old }), false);
  assert.deepEqual(settingsPatch({ notify: old }, mergeSettings(null), DEFAULT_SETTINGS), {});
});

test('server/ha.js refuses a call_service in the notify domain before anything is sent', async () => {
  const sent = [];
  const ha = new HomeAssistant({ getSettings: () => ({}), getAuth: () => null, setAuth: () => {}, wantedEntities: () => [] });
  ha.ws = { send: (m) => sent.push(m) }; ha.status.connected = true;
  for (const domain of ['notify', 'NOTIFY', ' notify ']) {
    await assert.rejects(ha.send({ type: 'call_service', domain, service: 'mobile_app_telefon', service_data: { message: 'x' } }), (e) => e.code === 'NOTIFY_REFUSED');
  }
  await assert.rejects(ha.callRaw('notify', 'notify', { message: 'x' }), (e) => e.code === 'NOTIFY_REFUSED');
  await assert.rejects(ha.callService('notify', 'send_message', 'notify.telefon', { message: 'x' }), (e) => e.code === 'NOTIFY_REFUSED');
  assert.deepEqual(sent, [], 'nothing reached Home Assistant');
  // other services still go through
  const p = ha.callRaw('light', 'turn_off', {}, { entity_id: 'light.stue' });
  assert.equal(sent.length, 1);
  assert.equal(JSON.parse(sent[0]).domain, 'light');
  ha.pending.clear(); p.catch(() => {});
});

// ---------- the whole server against a fake HA that records every service call ----------
const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '0.0.0.0', () => s.close(() => resolve(true))); });
async function freePorts(n) {
  for (let tries = 0; tries < 50; tries++) {
    const b = 20000 + Math.floor(Math.random() * 30000);
    const ports = Array.from({ length: n }, (_, i) => b + i);
    if ((await Promise.all(ports.map(free))).every(Boolean)) return ports;
  }
  throw new Error('Ingen ledige porte');
}

const ha = await startFakeStyringHa();
const [PORT, P1, P2, DEAD] = await freePorts(4);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-nopush-'));
// An install from 1.107.0 that switched the phone messages on: a phone, every kind on, the morning digest due at once
const OLD_NOTIFY = { enabled: true, service: 'mobile_app_telefon', url: 'http://kontrolrum.local', down: true, downMinutes: 1, recover: true, containers: true, backups: true, morningEnabled: true, morning: '00:00' };
const settingsText = JSON.stringify({ ha: { url: ha.url }, probeIntervalSec: 15, notify: OLD_NOTIFY }, null, 2) + '\n';
fs.writeFileSync(path.join(dataDir, 'settings.json'), settingsText);
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ _ha: { mode: 'token', token: 'fake-token' } }), { mode: 0o600 });
// two monitored services nothing answers on: an outage of one began an hour ago and was never sent anywhere (1.107.0
// would send it at the first check), the other goes down now (a new event in Hændelser)
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([
  { id: 'nede', name: 'Nede-tjeneste', group: 'server', url: `http://127.0.0.1:${DEAD}/` },
  { id: 'ny-nede', name: 'Ny nede-tjeneste', group: 'server', url: `http://127.0.0.1:${DEAD}/ny` },
]));
fs.writeFileSync(path.join(dataDir, 'extras-state.json'), JSON.stringify({ down: { nede: { since: Date.now() - 3600_000, notified: false } }, backupWarned: {}, digestDay: null }));
const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '', FRAME_ORIGINS: '', KR_GITHUB_API: 'http://127.0.0.1:9' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
const started = Date.now();
test.after(async () => { await new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); }); ha.close(); fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
const json = async (url, opts = {}) => { const r = await fetch(`${base}${url}`, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined }); return { r, d: await r.json().catch(() => null) }; };
const until = async (fn, n = 250) => { for (let i = 0; i < n; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } return null; };
const notifyCalls = () => ha.calls.filter((c) => String(c.domain).toLowerCase() === 'notify');

test('server: an old notify block is ignored – not shown, not used, the file not rewritten – and HA never gets a notify.* call', async () => {
  const s = await json('/api/auth/setup', { method: 'POST', body: { username: 'admin', password: 'hemmelig1', name: 'Admin' } });
  assert.equal(s.r.status, 200, log);
  const admin = (s.r.headers.get('set-cookie') || '').split(';')[0];
  assert.equal(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'), settingsText, 'settings.json is not rewritten at start');

  const boot = await json('/api/bootstrap', { headers: { cookie: admin } });
  assert.equal(boot.r.status, 200);
  assert.equal(JSON.stringify(boot.d).includes('mobile_app_telefon'), false, 'the old phone is not shown');
  assert.equal('notify' in (boot.d.settings || {}), false);
  const st = await json('/api/settings', { headers: { cookie: admin } });
  if (st.r.status === 200) assert.equal(JSON.stringify(st.d).includes('mobile_app_telefon'), false);

  // the old routes are gone; the status at the top of Hændelser has its own address
  for (const [m, u] of [['GET', '/api/x/notify/services'], ['POST', '/api/x/notify/test'], ['GET', '/api/x/notify/digest']]) {
    assert.equal((await json(u, { method: m, headers: { cookie: admin } })).r.status, 404, `${m} ${u}`);
  }
  const dg = await json('/api/x/digest', { headers: { cookie: admin } });
  assert.equal(dg.r.status, 200);
  assert.equal(typeof dg.d.text, 'string');

  // an old page that sends the block back: no error, nothing kept
  const put = await json('/api/settings', { method: 'PUT', headers: { cookie: admin }, body: { notify: OLD_NOTIFY } });
  assert.equal(put.r.status, 200, JSON.stringify(put.d));
  assert.equal(JSON.stringify(put.d).includes('mobile_app_telefon'), false);

  // HA is connected and Kontrolrum uses it (the fake records the calls it gets)
  assert.ok(await until(async () => (await json('/healthz')).d?.ha === true), log);
  // the outage is shown in Kontrolrum itself …
  const ev = await until(async () => { const r = await json('/api/x/events', { headers: { cookie: admin } }); return (r.d?.events || []).find((e) => e.svc === 'ny-nede'); }, 400);
  assert.ok(ev, `the outage is in Hændelser\n${log.slice(-2000)}`);
  // … and after the first minute's check (20 s after the start: long outages, containers, backups, the morning digest)
  // Home Assistant has still seen no notify.* call
  await new Promise((r) => setTimeout(r, Math.max(0, started + 24_000 - Date.now())));
  assert.deepEqual(notifyCalls(), [], 'no notify.* call reached Home Assistant');
  assert.equal(/\[notify\]/.test(log), false, log.slice(-2000));
  assert.ok(child.exitCode === null, 'the server is still running');
});

test('the fake HA really records service calls (so an empty notify list means something)', async () => {
  const before = ha.calls.length;
  // a direct websocket call through the same fake, the way server/ha.js sends it
  const ws = new WebSocket(`${ha.url.replace('http', 'ws')}/api/websocket`);
  await new Promise((resolve, reject) => {
    ws.onerror = reject;
    ws.onmessage = (m) => {
      const x = JSON.parse(m.data);
      if (x.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: 'x' }));
      else if (x.type === 'auth_ok') ws.send(JSON.stringify({ id: 1, type: 'call_service', domain: 'notify', service: 'mobile_app_test', service_data: { message: 'x' } }));
      else if (x.id === 1) { ws.close(); resolve(); }
    };
  });
  assert.equal(ha.calls.length, before + 1);
  assert.equal(notifyCalls().length, 1, 'a notify call would have been caught');
  ha.calls.splice(before, 1);
});
