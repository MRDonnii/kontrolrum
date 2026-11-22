// The whole server, started on a data dir left by 1.99.0–1.100.x (a music card downloaded to DATA_DIR/music-card and a saved
// musicCardChannel): since 1.101.0 the card is always the copy in the image, the old folder is removed and nothing else is
// touched, and Indstillinger → Opdateringer (admin only) has Kontrolrum and the desktop app – no music card line.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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

const [PORT, P1, P2] = await freePorts(3);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-upd-'));
// A card downloaded by 1.100.x, as its server/musiccard.js laid it out, next to another file of the data dir.
const files = { 'ha-music-card/ha-music-card.js': 'export const downloaded = "0.5.276";\n', 'shared/keep-scroll.js': 'export const k = 1;\n' };
const vdir = path.join(dataDir, 'music-card', 'versions', '0.5.276');
for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(vdir, rel)), { recursive: true }); fs.writeFileSync(path.join(vdir, rel), text); }
fs.writeFileSync(path.join(vdir, 'manifest.json'), '{}');
fs.writeFileSync(path.join(dataDir, 'music-card', 'active.json'), JSON.stringify({ version: '0.5.276', previous: 'bundled' }));
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ musicCardChannel: 'beta', kontrolrumChannel: 'stable' }));
fs.writeFileSync(path.join(dataDir, 'keep-me.txt'), 'not the music card\n');

const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '', KR_GITHUB_API: 'http://127.0.0.1:9' }, stdio: ['ignore', 'pipe', 'pipe'] });
test.after(async () => { const gone = new Promise((r) => child.once('exit', r)); child.kill('SIGTERM'); await gone; fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 }); });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
const json = async (p, opts = {}) => {
  const r = await fetch(`${base}${p}`, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  return { r, d: await r.json().catch(() => null) };
};
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];

test('the music card is always the copy in the image; the old download folder is gone, nothing else', async () => {
  assert.equal(fs.existsSync(path.join(dataDir, 'music-card')), false);
  assert.equal(fs.readFileSync(path.join(dataDir, 'keep-me.txt'), 'utf8'), 'not the music card\n');
  const copy = fs.readFileSync(path.join(ROOT, 'public', 'vendor', 'ha-music-card', 'ha-music-card.js'), 'utf8');
  assert.match(copy, /^\/\/ Copied from Smart Home Cards v\d+\.\d+\.\d+ /);
  const r = await fetch(`${base}/vendor/ha-music-card/ha-music-card.js`, { headers: { 'accept-encoding': 'identity' } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/javascript/);
  assert.equal(r.headers.get('cache-control'), 'no-cache');
  assert.equal(await r.text(), copy);
  const etag = r.headers.get('etag');
  assert.ok(etag);
  assert.equal((await fetch(`${base}/vendor/ha-music-card/ha-music-card.js`, { headers: { 'if-none-match': etag } })).status, 304);
  const ks = await fetch(`${base}/vendor/shared/keep-scroll.js`);
  assert.equal(ks.status, 200);
  assert.equal(ks.headers.get('cache-control'), 'no-cache');
  assert.match(await ks.text(), /^\/\/ Copied from Smart Home Cards v/);
  assert.equal((await fetch(`${base}/vendor/ha-music-card/api.js`)).status, 200);
  assert.equal((await fetch(`${base}/vendor/ha-music-card/manifest.json`)).status, 404);
  assert.equal((await fetch(`${base}/vendor/charge-timeline.js`)).status, 200);
});

test('Opdateringer: admin only, Kontrolrum and the desktop app, no music card', async () => {
  const s = await json('/api/auth/setup', { method: 'POST', body: { username: 'admin', password: 'hemmelig1', name: 'Admin' } });
  const admin = cookieOf(s.r);
  await json('/api/users', { method: 'POST', headers: { cookie: admin }, body: { username: 'bruger', password: 'hemmelig1', role: 'user', groups: [] } });
  const plain = cookieOf((await json('/api/auth/login', { method: 'POST', body: { username: 'bruger', password: 'hemmelig1' } })).r);
  assert.equal((await json('/api/opdateringer', { headers: { cookie: plain } })).r.status, 403);
  assert.equal((await json('/api/opdateringer/kontrolrum/update', { method: 'POST', headers: { cookie: plain }, body: { tag: 'v9.9.9' } })).r.status, 403);
  const { d } = await json('/api/opdateringer', { headers: { cookie: admin } });
  assert.deepEqual(Object.keys(d).sort(), ['desktop', 'kontrolrum']);
  assert.equal(d.kontrolrum.channel, 'stable');
  assert.equal(d.kontrolrum.runner.installed, false);
  // "Opdatér" for Kontrolrum without a release shown as ready: refused, no request file
  const u = await json('/api/opdateringer/kontrolrum/update', { method: 'POST', headers: { cookie: admin }, body: { tag: 'v9.9.9' } });
  assert.equal(u.r.status, 400);
  assert.equal(fs.existsSync(path.join(dataDir, 'update', 'request.json')), false);
  // the music card's own routes are gone
  for (const a of ['check', 'update', 'rollback']) {
    assert.notEqual((await json(`/api/opdateringer/musikkort/${a}`, { method: 'POST', headers: { cookie: admin }, body: { to: '0.5.275' } })).r.status, 200);
  }
  // the saved musicCardChannel is dropped and not taken again; the Kontrolrum channel is still checked
  const g = await json('/api/bootstrap', { headers: { cookie: admin } });
  assert.equal(g.d.settings.kontrolrumChannel, 'stable');
  assert.equal('musicCardChannel' in g.d.settings, false);
  assert.equal((await json('/api/settings', { method: 'PUT', headers: { cookie: admin }, body: { kontrolrumChannel: 'nightly' } })).r.status, 400);
  const set = await json('/api/settings', { method: 'PUT', headers: { cookie: admin }, body: { musicCardChannel: 'beta', kontrolrumChannel: 'beta' } });
  assert.equal(set.r.status, 200);
  assert.equal('musicCardChannel' in set.d, false);
  assert.equal(set.d.kontrolrumChannel, 'beta');
});
