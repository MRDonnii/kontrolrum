// The camera endpoints (1.71.0, the blinking small cameras): the whole Kontrolrum server (temp DATA_DIR) with a fake Home
// Assistant (Protect cameras) and a fake go2rtc. /api/cam/<base>?b=<time> is one moment's picture the browser may keep (so a
// moved or new tile shows it again without an empty frame); without ?b= it stays short-lived; errors are never cached;
// /api/live/<base> reaches go2rtc's substream; a user without the cameras right gets nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startFakeHa, startFakeGo2rtc } from './fake-cams.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '0.0.0.0', () => s.close(() => resolve(true))); });
async function freePorts(n) {
  for (let tries = 0; tries < 50; tries++) {
    const b = 20000 + Math.floor(Math.random() * 30000);
    const ports = Array.from({ length: n }, (_, i) => b + i);
    if ((await Promise.all(ports.map(free))).every(Boolean)) return ports;
  }
  throw new Error('Ingen ledige porte');
}

const CAMS = [{ base: 'indgang', name: 'Indgang' }, { base: 'have', name: 'Have' }];
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);
let failFrames = false;
const ha = await startFakeHa(CAMS);
const g2 = await startFakeGo2rtc(CAMS, () => JPEG, { frameDelay: () => (failFrames ? -1 : 0) });
const [PORT, P1, P2] = await freePorts(3);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-cams-'));
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([{ id: 'go2rtc', name: 'go2rtc', group: 'server', url: g2.url, adapter: 'go2rtc', probe: 'none' }]));
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ha: { url: ha.url } }));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ _ha: { mode: 'token', token: 'fake-token' } }), { mode: 0o600 });
const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '', LIVE_IDLE_MS: '1500' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
test.after(async () => { await new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); }); ha.close(); g2.close(); fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const json = async (url, opts = {}) => { const r = await fetch(`${base}${url}`, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined }); return { r, d: await r.json() }; };

let admin; let plain;
test('setup: an administrator who sees the cameras (found in the fake HA) and a user without the cameras right', async () => {
  const s = await json('/api/auth/setup', { method: 'POST', body: { username: 'admin', password: 'hemmelig1', name: 'Admin' } });
  assert.equal(s.r.status, 200, log);
  admin = cookieOf(s.r);
  let cams = [];
  for (let i = 0; i < 100 && cams.length < 2; i++) { cams = (await json('/api/bootstrap', { headers: { cookie: admin } })).d.ha?.cams || []; if (cams.length < 2) await new Promise((r) => setTimeout(r, 100)); }
  assert.deepEqual(cams.map((c) => c.base).sort(), ['have', 'indgang'], log);
  const u = await json('/api/users', { method: 'POST', headers: { cookie: admin }, body: { username: 'uden', password: 'hemmelig1', role: 'user', groups: ['server'], rights: { control: false } } });
  assert.equal(u.r.status, 200);
  plain = cookieOf((await json('/api/auth/login', { method: 'POST', body: { username: 'uden', password: 'hemmelig1' } })).r);
});

test('/api/cam with ?b=: the go2rtc frame, kept by the browser (one moment\'s picture: immutable)', async () => {
  const r = await fetch(`${base}/api/cam/have?b=${Date.now()}`, { headers: { cookie: admin } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.match(r.headers.get('cache-control'), /^private, max-age=300, immutable$/);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), JPEG);
});

test('/api/cam without ?b=: short-lived as before', async () => {
  const r = await fetch(`${base}/api/cam/have`, { headers: { cookie: admin } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'private, max-age=3');
});

test('/api/cam: go2rtc fails and HA will not give the picture -> an error that is never cached (the page keeps its old frame)', async () => {
  failFrames = true;
  try {
    const r = await fetch(`${base}/api/cam/have?b=${Date.now()}`, { headers: { cookie: admin } });
    assert.equal(r.status, 502);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  } finally { failFrames = false; }
});

test('/api/cam: an unknown camera, and a user without the cameras right, get nothing', async () => {
  assert.equal((await fetch(`${base}/api/cam/findesikke?b=1`, { headers: { cookie: admin } })).status, 404);
  const r = await fetch(`${base}/api/cam/have?b=1`, { headers: { cookie: plain } });
  assert.equal(r.status, 404);
  assert.notEqual(r.headers.get('content-type'), 'image/jpeg');
});

const upgrade = (p, cookie) => new Promise((resolve) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path: p, headers: { cookie, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13' } }); // gitleaks:allow (the RFC 6455 sample key)
  req.on('upgrade', (res, sock) => { sock.destroy(); resolve(res.statusCode); });
  req.on('response', (res) => { res.resume(); resolve(res.statusCode); });
  req.on('error', () => resolve('closed'));
  req.end();
});

test('/api/live: the small cameras get go2rtc\'s substream, ?hd=1 the main stream; no right, no stream', async () => {
  const before = { ...g2.stats.ws };
  assert.equal(await upgrade('/api/live/have', admin), 101);
  assert.equal(await upgrade('/api/live/have?hd=1', admin), 101);
  for (let i = 0; i < 20 && !((g2.stats.ws.have || 0) > (before.have || 0)); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal((g2.stats.ws.have_sub || 0) - (before.have_sub || 0), 1);
  assert.equal((g2.stats.ws.have || 0) - (before.have || 0), 1);
  assert.notEqual(await upgrade('/api/live/have', plain), 101);
});

// a masked client text frame (RFC 6455)
const wsText = (txt) => {
  const body = Buffer.from(txt); const mask = Buffer.from([1, 2, 3, 4]);
  const out = Buffer.concat([Buffer.from([0x81, 0x80 | body.length]), mask, body]);
  for (let i = 0; i < body.length; i++) out[6 + i] ^= mask[i & 3];
  return out;
};
test('/api/live: a stream go2rtc keeps open but stops sending is closed by the server after LIVE_IDLE_MS (the page reconnects)', async () => {
  const r = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/api/live/indgang', headers: { cookie: admin, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13' } }); // gitleaks:allow (the RFC 6455 sample key)
    req.on('upgrade', (res, sock) => {
      let bytes = 0; let stalledAt = 0;
      sock.on('data', (c) => { bytes += c.length; if (!stalledAt && bytes > 60) { stalledAt = Date.now(); g2.stall(); } });
      sock.on('close', () => resolve({ bytes, closedAfter: stalledAt ? Date.now() - stalledAt : -1 }));
      sock.write(wsText(JSON.stringify({ type: 'mse', value: 'avc1.640029' })));
      setTimeout(() => { sock.destroy(); reject(new Error('never closed')); }, 8000);
    });
    req.on('response', (res) => { res.resume(); reject(new Error(`status ${res.statusCode}`)); });
    req.end();
  });
  assert.ok(r.bytes > 60, 'media arrived first');
  assert.ok(r.closedAfter >= 1000 && r.closedAfter < 4000, `closed ${r.closedAfter} ms after go2rtc went silent`);
});

test('/api/hls (iPhone without MSE): playlist and segments of the substream, the main stream with ?hd=1, nothing without the right', async () => {
  const m = await fetch(`${base}/api/hls/have/stream.m3u8`, { headers: { cookie: admin } });
  assert.equal(m.status, 200);
  assert.match(m.headers.get('content-type'), /mpegurl/);
  assert.equal(m.headers.get('cache-control'), 'no-store');
  assert.match(await m.text(), /hls\/playlist\.m3u8\?id=abc/);
  assert.equal(g2.stats.hls, 'have_sub');
  await (await fetch(`${base}/api/hls/have/stream.m3u8?hd=1`, { headers: { cookie: admin } })).text();
  assert.equal(g2.stats.hls, 'have');
  const pl = await fetch(`${base}/api/hls/have/hls/playlist.m3u8?id=abc`, { headers: { cookie: admin } });
  assert.match(await pl.text(), /segment\.m4s\?id=abc&n=1/);
  const seg = await fetch(`${base}/api/hls/have/hls/segment.m4s?id=abc&n=1`, { headers: { cookie: admin } });
  assert.equal(await seg.text(), 'segment');
  assert.equal((await fetch(`${base}/api/hls/have/stream.m3u8`, { headers: { cookie: plain } })).status, 404);
  assert.equal((await fetch(`${base}/api/hls/findesikke/stream.m3u8`, { headers: { cookie: admin } })).status, 404);
  assert.notEqual((await fetch(`${base}/api/hls/have/hls/..%2f..%2fstreams`, { headers: { cookie: admin } })).status, 200);
});
