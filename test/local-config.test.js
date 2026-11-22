// No personal data in the program (the owner's rule 2026-11-22): everything about a home lives in the data folder.
// - the neutral defaults, the layers (defaults → site.json → settings.json) and the fallbacks;
// - no address, name or domain of a particular home anywhere in the program's files;
// - the server on an existing install whose site.json is missing: it starts, says so, and changes no file;
// - the first-run setup writes site.json once and never over an existing one;
// - a restart with the local setup in place leaves every data file byte-identical;
// - unraid/swap.sh changes nothing without the host's own swap.env.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SETTINGS, mergeSettings, baseSettings } from '../server/defaults.js';
import { checkValue, SCHEMA } from '../server/settingsvalidate.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'site-example.json'), 'utf8'));

// The values that must never be in the program. Only short SHA-256 hashes are kept here, so this public file does
// not itself reveal them: the text is split into words, and each word, each pair of words and each word followed by
// the first two letters of the next is hashed and looked up.
const PERSONAL_HASHES = new Set(["389688dd2828c7a5","e31035b61b53a979","090e17983f92f262","915e2db2c341e03e","627609c927d470f9",
  "b77e36d403410702","ef58343ecb7d8b90","09f3a1acc835b200","376842d2cec4eb6d","0ff888e18b9cb376","02b8816a7722e9e6",
  "9ab60eca6ebd10d2","22261f8500403019","0a128b8d99f63cac","448ff49f79b249a7","e795464a40717ba1","5606fa6ff11c9260",
  "6371f538ea6cce16","a5fb986cc1aaf47b"]);
const hash16 = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
function personalHit(text) {
  if (/\b10\.0\.0\.\d/.test(text)) return '10.0.0.x';
  const words = String(text).toLowerCase().match(/[a-z0-9æøå][a-z0-9æøå._-]*/g) ?? [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i].replace(/[._-]+$/, ''), n = (words[i + 1] ?? '').replace(/[._-]+$/, '');
    const parts = w.split('.'), subs = [];
    for (let a = 0; a < parts.length; a++) for (let b = a + 1; b <= parts.length; b++) subs.push(parts.slice(a, b).join('.'));
    for (const c of [...subs, `${w} ${n}`, `${w}_${n}`, `${w} ${n.slice(0, 2)}`]) if (PERSONAL_HASHES.has(hash16(c))) return `«${words[i]} …» (hash ${hash16(c)})`;
  }
  return null;
}

test('the neutral defaults hold nothing of a particular home', () => {
  const text = JSON.stringify(DEFAULT_SETTINGS);
  assert.equal(personalHit(text), null);
  assert.equal(DEFAULT_SETTINGS.ha.url, ''); assert.deepEqual(DEFAULT_SETTINGS.passkeyHosts, []); assert.equal(DEFAULT_SETTINGS.appDomain, '');
  assert.deepEqual(DEFAULT_SETTINGS.embed.frameOrigins, []); assert.deepEqual(DEFAULT_SETTINGS.calendars, []); assert.deepEqual(DEFAULT_SETTINGS.heat.vent, {});
  // and every default passes the rules of Indstillinger, as does every value of a filled-in local setup
  const full = mergeSettings(null, SITE);
  for (const k of Object.keys(SCHEMA)) {
    if (DEFAULT_SETTINGS[k] !== undefined) assert.doesNotThrow(() => checkValue(k, DEFAULT_SETTINGS[k]), k);
    if (full[k] !== undefined) assert.doesNotThrow(() => checkValue(k, full[k]), `site: ${k}`);
  }
});

test('the layers: neutral defaults, then site.json, then settings.json; fallbacks only from site.json', () => {
  const site = { home: { name: 'Eksempelvej' }, ha: { url: 'http://192.168.1.5:8123', patterns: ['^sensor\\.tower_'] }, serverName: 'Tower', fallbacks: { camFallback2: 'have' }, _created: 'x' };
  const b = baseSettings(site);
  assert.equal(b.home.name, 'Eksempelvej'); assert.equal(b.serverName, 'Tower'); assert.equal(b.ha.browserUrl, '', 'the rest of a block stays');
  assert.equal(b.fallbacks, undefined); assert.equal(b._created, undefined);
  const s = mergeSettings({ home: { name: 'Mit hus' }, ha: { patterns: ['^sensor\\.mit_'] }, fallbacks: { camFallback2: 'fra settings' } }, site);
  assert.equal(s.home.name, 'Mit hus', 'what is saved in Indstillinger wins');
  assert.equal(s.ha.url, 'http://192.168.1.5:8123', 'a block saved without the field keeps the local setup\'s value');
  assert.deepEqual(s.ha.patterns, ['^sensor\\.tower_', '^sensor\\.mit_'], 'pattern lists keep the installation\'s own');
  assert.deepEqual(s.fallbacks, { camFallback2: 'have' }, 'fallbacks never come from settings.json');
  assert.deepEqual(mergeSettings(null).fallbacks, {});
  assert.deepEqual(mergeSettings(null, SITE).fallbacks, SITE.fallbacks);
});

// ---------- no personal value in any file of the program ----------
const TEXT = /\.(js|mjs|cjs|json|html|css|md|sh|xml|yml|yaml|example|webmanifest|svg|txt)$|^(Dockerfile|README|docker-entrypoint\.sh)$/;
function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['.git', 'node_modules', 'data', 'vendor', 'fonts'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* files(p); else if (TEXT.test(e.name)) yield p;
  }
}
test('no address, name or domain of a particular home in the program', () => {
  const hits = [];
  for (const f of files(ROOT)) {
    const text = fs.readFileSync(f, 'utf8');
    const m = personalHit(text); if (m) hits.push(`${path.relative(ROOT, f)}: ${m}`);
  }
  assert.deepEqual(hits, []);
});

// ---------- the server ----------
const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '0.0.0.0', () => s.close(() => resolve(true))); });
async function freePorts(n) {
  for (let tries = 0; tries < 50; tries++) {
    const b = 20000 + Math.floor(Math.random() * 30000);
    const ports = Array.from({ length: n }, (_, i) => b + i);
    if ((await Promise.all(ports.map(free))).every(Boolean)) return ports;
  }
  throw new Error('Ingen ledige porte');
}
const children = new Set(); const dirs = [];
test.after(() => { for (const c of children) c.kill('SIGTERM'); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

async function startServer(dataDir) {
  const [PORT, P1, P2] = await freePorts(3);
  const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '', FRAME_ORIGINS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(child);
  let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 150; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
  const json = async (url, { method = 'GET', cookie, body } = {}) => {
    const r = await fetch(`${base}${url}`, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { r, d: await r.json().catch(() => null) };
  };
  const stop = () => new Promise((resolve) => { if (child.exitCode !== null) return resolve(); child.once('exit', resolve); child.kill('SIGTERM'); children.delete(child); });
  return { base, json, stop, log: () => log };
}
const tmpData = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); dirs.push(d); return d; };
const snapshot = (dir, names) => Object.fromEntries(names.map((n) => [n, fs.existsSync(path.join(dir, n)) ? fs.readFileSync(path.join(dir, n)) : null]));
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const users = { users: [], sessions: [] };
async function admin(srv) {
  const s = await srv.json('/api/auth/setup', { method: 'POST', body: { username: 'admin', password: 'hemmelig1', name: 'Admin' } });
  if (s.r.status === 200) return cookieOf(s.r);
  return cookieOf((await srv.json('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'hemmelig1' } })).r);
}

test('an existing install without site.json: it starts, says so, and touches nothing; the setup writes site.json once', async () => {
  const dir = tmpData('kontrolrum-local-missing-');
  const services = [{ id: 'eksempel', name: 'Eksempel', group: 'hjem', url: 'http://127.0.0.1:9/', probe: 'none' }];
  // what an older version left: its whole settings, services and a device list
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ title: 'Mit kontrolrum', ha: { url: 'http://127.0.0.1:9' }, home: { name: 'Gammelt navn' } }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'services.json'), JSON.stringify(services, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'devices.json'), JSON.stringify([], null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'migrations.json'), JSON.stringify({ apps178: true }) + '\n');
  const names = ['settings.json', 'services.json', 'devices.json'];
  const before = snapshot(dir, names);
  const srv = await startServer(dir);
  assert.ok((await fetch(`${srv.base}/healthz`)).ok, srv.log());
  assert.match(srv.log(), /opsætning\].*mangler/);
  const cookie = await admin(srv);
  const b = await srv.json('/api/bootstrap', { cookie });
  assert.equal(b.r.status, 200, srv.log());
  assert.equal(b.d.localSetup.kind, 'missing');
  assert.match(b.d.localSetup.text, /mangler/);
  assert.equal(b.d.settings.title, 'Mit kontrolrum', 'what settings.json holds is used as before');
  assert.equal(fs.existsSync(path.join(dir, 'site.json')), false, 'nothing is guessed or written');
  assert.deepEqual(snapshot(dir, names), before, 'settings.json, services.json and devices.json are unchanged');
  // only administrators hear of it
  assert.equal((await srv.json('/api/users', { method: 'POST', cookie, body: { username: 'bo', password: 'hemmelig1', role: 'user', groups: ['hjem'] } })).r.status, 200);
  const bo = cookieOf((await srv.json('/api/auth/login', { method: 'POST', body: { username: 'bo', password: 'hemmelig1' } })).r);
  assert.equal((await srv.json('/api/bootstrap', { cookie: bo })).d.localSetup, null);
  assert.equal((await srv.json('/api/setup', { method: 'POST', cookie: bo, body: { home: { name: 'x' } } })).r.status, 403);
  // the setup: checked like any setting, written into a NEW site.json
  assert.equal((await srv.json('/api/setup', { method: 'POST', cookie, body: { ha: { url: 'ikke en adresse' } } })).r.status, 400);
  assert.equal((await srv.json('/api/setup', { method: 'POST', cookie, body: { title: 'x', ha: { url: 'http://127.0.0.1:9' } } })).r.status, 400, 'only the setup\'s own fields');
  const ok = await srv.json('/api/setup', { method: 'POST', cookie, body: { home: { name: 'Eksempelvej' }, serverName: 'Tower', ha: { url: 'http://127.0.0.1:9' }, passkeyHosts: ['kontrolrum.example.com'], embed: { frameOrigins: ['http://kontrolrum.local'] } } });
  assert.equal(ok.r.status, 200, JSON.stringify(ok.d));
  assert.equal(ok.d.localSetup, null); assert.equal(ok.d.settings.home.name, 'Eksempelvej'); assert.equal(ok.d.settings.serverName, 'Tower');
  const site = fs.readFileSync(path.join(dir, 'site.json'));
  assert.equal(JSON.parse(site).serverName, 'Tower');
  // never again over it
  const again = await srv.json('/api/setup', { method: 'POST', cookie, body: { home: { name: 'Andet' }, ha: { url: 'http://127.0.0.1:9' } } });
  assert.equal(again.r.status, 409);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'site.json')), site, 'site.json is never rewritten');
  // later changes go to settings.json; site.json stays as it is
  assert.equal((await srv.json('/api/settings', { method: 'PUT', cookie, body: { serverName: 'Nyt navn' } })).r.status, 200);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'site.json')), site);
  await srv.stop();
});

test('a restart with the local setup in place leaves every data file byte-identical', async () => {
  const dir = tmpData('kontrolrum-local-restart-');
  fs.copyFileSync(path.join(ROOT, 'test', 'fixtures', 'site-example.json'), path.join(dir, 'site.json'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ ...mergeSettings({ ha: { url: 'http://127.0.0.1:9' } }, SITE), fallbacks: undefined }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'services.json'), JSON.stringify([{ id: 'eksempel', name: 'Eksempel', group: 'hjem', url: 'http://127.0.0.1:9/', probe: 'none' }], null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'devices.json'), JSON.stringify([], null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'migrations.json'), JSON.stringify({ apps178: true }) + '\n');
  const names = ['site.json', 'settings.json', 'services.json', 'devices.json', 'migrations.json'];
  const before = snapshot(dir, names);
  for (let round = 0; round < 2; round++) {
    const srv = await startServer(dir);
    const cookie = await admin(srv);
    const b = await srv.json('/api/bootstrap', { cookie });
    assert.equal(b.r.status, 200, srv.log());
    assert.equal(b.d.localSetup, null, 'no notice when the local setup is there');
    assert.equal(b.d.settings.home.name, '', 'the example sets no name; the fallback does');
    assert.equal(b.d.settings.fallbacks.houseName, SITE.fallbacks.houseName);
    assert.equal(b.d.settings.serverName, SITE.serverName);
    await srv.stop();
    assert.deepEqual(snapshot(dir, names), before, `round ${round + 1}: unchanged`);
  }
});

test('a fresh install asks for the first-run setup; a broken site.json is said and left as it is', async () => {
  const fresh = tmpData('kontrolrum-local-fresh-');
  let srv = await startServer(fresh);
  let cookie = await admin(srv);
  let b = await srv.json('/api/bootstrap', { cookie });
  assert.equal(b.d.localSetup.kind, 'first-run');
  assert.deepEqual(b.d.services, [], 'the program ships no catalogue of its own');
  assert.equal(b.d.settings.ha.url, '');
  await srv.stop();

  const broken = tmpData('kontrolrum-local-broken-');
  fs.writeFileSync(path.join(broken, 'site.json'), '{ ikke json');
  fs.writeFileSync(path.join(broken, 'services.json'), '[]\n');
  srv = await startServer(broken);
  cookie = await admin(srv);
  b = await srv.json('/api/bootstrap', { cookie });
  assert.equal(b.r.status, 200, srv.log());
  assert.equal(b.d.localSetup.kind, 'broken');
  assert.equal((await srv.json('/api/setup', { method: 'POST', cookie, body: { ha: { url: 'http://127.0.0.1:9' } } })).r.status, 409, 'not over a file that is there');
  assert.equal(fs.readFileSync(path.join(broken, 'site.json'), 'utf8'), '{ ikke json');
  await srv.stop();
});

test('unraid/swap.sh changes nothing without the host\'s swap.env', () => {
  const app = tmpData('kontrolrum-swap-');
  const bin = path.join(app, 'bin'); fs.mkdirSync(bin);
  const calls = path.join(app, 'docker-calls');
  fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/sh\necho "$@" >> ${calls}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'flock'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const r = spawnSync('bash', [path.join(ROOT, 'unraid', 'swap.sh'), 'kontrolrum:latest'], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, KR_APP: app, KR_DEPLOY_LOCK: path.join(app, 'lock') }, encoding: 'utf8' });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /swap\.env mangler/);
  assert.equal(fs.existsSync(calls), false, 'docker was never called');
  assert.equal(fs.existsSync(path.join(app, 'data')), false);
});
void users;
