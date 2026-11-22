// A new user sets everything up from the menus (public release): the pieces that were missing or only JSON before –
// - Kameraer: any camera.* in Home Assistant can be added (not only UniFi Protect), chosen in Indstillinger;
// - Opdateringer: the update patterns and Unraid's check time have fields; the GitHub token is optional (public repo);
// - Overblik: the weather page's sensor prefix has a field;
// - Grupper: add and remove (a group in use cannot be removed);
// - JSON boxes as rows: family houses, backup rules, floor heating, heat pumps and Sundhed's watches;
// - the licence and the third-party notices are in the repo, and the public Unraid template / compose file hold nothing personal.
// The browser part runs with playwright-core (PW_CORE or tools' usual path) and Chrome; without them it is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { checkValue } from '../server/settingsvalidate.js';
import { DEFAULT_SETTINGS } from '../server/defaults.js';
import { startFakeStyringHa } from './fake-styring-ha.js';
import { HOME, EXTRA } from './fixtures/styring-home.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('settings: extra cameras are camera.* only; the updates block has rules', () => {
  assert.deepEqual(DEFAULT_SETTINGS.overview.extraCams, [], 'a fresh install adds no camera by itself');
  assert.deepEqual(checkValue('overview', { extraCams: ['camera.indkoersel'] }).extraCams, ['camera.indkoersel']);
  assert.throws(() => checkValue('overview', { extraCams: ['sensor.x'] }));
  assert.throws(() => checkValue('overview', { extraCams: [''] }));
  assert.deepEqual(checkValue('updates', { manual: ['^update\\.mit_image$'], unraidCheck: '01:30' }), { manual: ['^update\\.mit_image$'], unraidCheck: '01:30' });
  assert.throws(() => checkValue('updates', { manual: ['(ugyldig'] }));
  assert.throws(() => checkValue('updates', { unraidCheck: '25:00' }));
});

test('the licence, the notices and the public install files', () => {
  const lic = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8');
  assert.match(lic, /^# PolyForm Noncommercial License 1\.0\.0/);
  assert.match(lic, /\nRequired Notice: Copyright \(c\) 2026 MRDonnii \(https:\/\/github\.com\/MRDonnii\/kontrolrum\)\n?$/);
  assert.match(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'), /## Licens\n[\s\S]*PolyForm-Noncommercial-1\.0\.0[\s\S]*THIRD-PARTY-NOTICES\.md/);
  const tp = fs.readFileSync(path.join(ROOT, 'THIRD-PARTY-NOTICES.md'), 'utf8');
  for (const f of fs.readdirSync(path.join(ROOT, 'public', 'fonts')).filter((x) => x.endsWith('.woff2'))) assert.ok(tp.includes(f), `${f} is in the notices`);
  assert.match(tp, /Material Design Icons/);
  assert.match(fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8'), /COPY [^\n]*LICENSE THIRD-PARTY-NOTICES\.md/);
  assert.match(fs.readFileSync(path.join(ROOT, '.dockerignore'), 'utf8'), /^!THIRD-PARTY-NOTICES\.md$/m, 'the notices are not left out of the image by *.md');
  const xml = fs.readFileSync(path.join(ROOT, 'unraid', 'kontrolrum.xml'), 'utf8');
  assert.match(xml, /<Repository>ghcr\.io\/mrdonnii\/kontrolrum:latest<\/Repository>/);
  assert.match(xml, /<Network>bridge<\/Network>/);
  assert.doesNotMatch(xml, /HOST_ROUTE|br0|ip=/, 'the simple template needs no own LAN IP');
  assert.match(fs.readFileSync(path.join(ROOT, 'docker-compose.example.yml'), 'utf8'), /image: ghcr\.io\/mrdonnii\/kontrolrum:latest/);
});

// ---------- the whole server against a fake HA with a Protect camera and an ordinary one ----------
const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '0.0.0.0', () => s.close(() => resolve(true))); });
async function freePorts(n) {
  for (let tries = 0; tries < 50; tries++) {
    const b = 20000 + Math.floor(Math.random() * 30000);
    const ports = Array.from({ length: n }, (_, i) => b + i);
    if ((await Promise.all(ports.map(free))).every(Boolean)) return ports;
  }
  throw new Error('Ingen ledige porte');
}
const CAMS = [
  { id: 'camera.indkoersel', name: 'Indkørsel', s: 'idle', area: 'garagen' },
  { id: 'camera.have_high_resolution_channel', name: 'Have - High', s: 'idle', area: 'terrassen' },
  { id: 'camera.have_medium_resolution_channel', name: 'Have - Medium', s: 'idle', area: 'terrassen' },
  { id: 'binary_sensor.have_motion', name: 'Have bevægelse', s: 'off', area: 'terrassen', dc: 'motion' },
];
const ha = await startFakeStyringHa(HOME, [...EXTRA, ...CAMS]);
const [PORT, P1, P2] = await freePorts(3);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-public-'));
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ ha: { url: ha.url } }));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ _ha: { mode: 'token', token: 'fake-token' } }), { mode: 0o600 });
// KR_GITHUB_API: an address nothing answers on, so the update checks never leave the machine
const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '', FRAME_ORIGINS: '', KR_GITHUB_API: 'http://127.0.0.1:9' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
test.after(async () => { await new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); }); ha.close(); fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
const json = async (url, opts = {}) => { const r = await fetch(`${base}${url}`, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined }); return { r, d: await r.json().catch(() => null) }; };
let admin;
const until = async (fn) => { for (let i = 0; i < 250; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } return null; };
const camsOf = async () => (await json('/api/bootstrap', { headers: { cookie: admin } })).d?.ha?.cams || [];

test('server: every HA camera can be chosen; a chosen one is a camera like Protect\'s, only for an admin to choose', async () => {
  const s = await json('/api/auth/setup', { method: 'POST', body: { username: 'admin', password: 'hemmelig1', name: 'Admin' } });
  assert.equal(s.r.status, 200, log);
  admin = (s.r.headers.get('set-cookie') || '').split(';')[0];
  const list = await until(async () => { const r = await json('/api/x/cams/entities', { headers: { cookie: admin } }); return r.d?.cameras?.length ? r.d : null; });
  assert.ok(list, log);
  assert.deepEqual(list.cameras.map((c) => [c.id, c.protect]).sort(), [['camera.have_high_resolution_channel', true], ['camera.have_medium_resolution_channel', true], ['camera.indkoersel', false]]);
  assert.deepEqual(list.chosen, []);
  assert.deepEqual((await camsOf()).map((c) => c.base), ['have'], 'before: only the Protect camera');
  assert.equal((await fetch(`${base}/api/cam/indkoersel`, { headers: { cookie: admin } }).then((r) => r.text())), 'Intet kamera');

  const put = await json('/api/settings', { method: 'PUT', headers: { cookie: admin }, body: { overview: { extraCams: ['camera.indkoersel'] } } });
  assert.equal(put.r.status, 200, JSON.stringify(put.d));
  const after = await until(async () => { const c = await camsOf(); return c.some((x) => x.base === 'indkoersel') ? c : null; });
  assert.ok(after, 'the chosen camera is among the cameras');
  assert.equal(after.find((c) => c.base === 'indkoersel').name, 'Indkørsel', 'with the name from HA');
  // the fake HA has no picture: the camera is known, the picture is missing
  assert.equal((await fetch(`${base}/api/cam/indkoersel`, { headers: { cookie: admin } }).then((r) => r.text())), 'Intet billede');
  assert.equal((await json('/api/settings', { method: 'PUT', headers: { cookie: admin }, body: { overview: { extraCams: ['light.x'] } } })).r.status, 400);

  // a user who is not an admin does not get the list of HA's cameras
  const u = await json('/api/users', { method: 'POST', headers: { cookie: admin }, body: { username: 'bo', password: 'hemmelig2', name: 'Bo', role: 'user' } });
  assert.ok(u.r.status === 200 || u.r.status === 201, JSON.stringify(u.d));
  const lr = await json('/api/auth/login', { method: 'POST', body: { username: 'bo', password: 'hemmelig2' } });
  const bo = (lr.r.headers.get('set-cookie') || '').split(';')[0];
  assert.equal((await json('/api/x/cams/entities', { headers: { cookie: bo } })).r.status, 403);
});

test('server: updates and the weather prefix are saved from Indstillinger', async () => {
  const put = await json('/api/settings', { method: 'PUT', headers: { cookie: admin }, body: { updates: { manual: ['^update\\.mit_image$'], unraidCheck: '01:30' }, overview: { weatherPrefix: 'mitvejr' } } });
  assert.equal(put.r.status, 200, JSON.stringify(put.d));
  assert.ok(put.d.updates.manual.includes('^update\\.mit_image$'));
  assert.ok(put.d.updates.manual.length >= 2, 'the built-in rule for Kontrolrum\'s own image stays');
  assert.equal(put.d.updates.unraidCheck, '01:30');
  assert.equal(put.d.overview.weatherPrefix, 'mitvejr');
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));
  assert.equal(saved.updates.unraidCheck, '01:30');
});

// ---------- the menus in a real browser ----------
const require = createRequire(import.meta.url);
let chromium = null;
for (const p of [process.env.PW_CORE, 'playwright-core', '/tmp/repo/frontend-v2/node_modules/playwright-core']) {
  if (!p) continue;
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const canBrowse = !!chromium && fs.existsSync(CHROME);

test('browser: groups are added and removed, JSON lists are rows, cameras are ticked', { timeout: 180_000, skip: !canBrowse && 'playwright-core or Chrome is missing (PW_CORE, CHROME)' }, async () => {
  // a service in "netvaerk", so that group cannot be removed
  assert.equal((await json('/api/services', { method: 'POST', headers: { cookie: admin }, body: { name: 'Router', url: 'http://192.168.1.1', group: 'netvaerk' } })).r.ok, true);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await ctx.addCookies([{ name: admin.split('=')[0], value: admin.split('=').slice(1).join('='), url: base }]);
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
    const go = async (h, sel) => { await page.goto(`${base}/ny/#indstillinger/${h}`); await page.waitForSelector(sel, { timeout: 30000 }); };
    const settings = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'));

    // Grupper
    await go('tjenester/grupper', '.ov-gadd .g-new');
    assert.equal(await page.locator('.ov-grow[data-id=netvaerk] [data-del]').isDisabled(), true, 'a group in use cannot be removed');
    await page.fill('.ov-gadd .g-new', 'Kontor og værksted');
    await page.press('.ov-gadd .g-new', 'Enter');
    await page.locator('.ov-grow[data-id=fjern] [data-del]').click();
    await page.click('form[data-form=groups] button[type=submit]');
    await until(async () => settings().groups?.some((g) => g.id === 'kontor-og-vaerksted'));
    assert.deepEqual(settings().groups.map((g) => g.id), ['hjem', 'server', 'netvaerk', 'medier', 'kontor-og-vaerksted']);
    assert.equal(settings().groups.at(-1).name, 'Kontor og værksted');

    // Familiens huse as rows (Hjemmet › Home Assistant)
    await go('hjemmet/ha', 'details[data-set-f=familyHaItems]');
    const fh = page.locator('details[data-set-f=familyHaItems]');
    await fh.locator('summary').click();
    assert.equal(await fh.locator('textarea[name="familyHa.items"]').isHidden(), true, 'the JSON box is hidden behind the rows');
    await fh.locator('[data-jadd]').click();
    const row = fh.locator('.ov-jrow').last();
    await row.locator('[data-k=name]').fill('Feriehuset'); await row.locator('[data-k=place]').fill('Eksempelby'); await row.locator('[data-k=url]').fill('https://ha.example.org');
    await fh.locator('button[type=submit]').click();
    await until(async () => (settings().familyHa?.items || []).some((h) => h.id === 'feriehuset'));
    assert.deepEqual(settings().familyHa.items.find((h) => h.id === 'feriehuset'), { id: 'feriehuset', name: 'Feriehuset', place: 'Eksempelby', url: 'https://ha.example.org', updates: false });

    // Backup rules as rows (System › Avanceret): an existing rule keeps the fields the row does not show
    await go('system/avanceret', 'details[data-set-f=backups]');
    const bk = page.locator('details[data-set-f=backups]');
    await bk.locator('summary').click();
    await bk.locator('[data-jadd]').click();
    const br = bk.locator('.ov-jrow').last();
    await br.locator('[data-k=name]').fill('Fotos'); await br.locator('[data-k=glob]').fill('^fotos-.*\\.tar$'); await br.locator('[data-k=warnH]').fill('30');
    await bk.locator('button[type=submit]').click();
    await until(async () => (settings().backups?.items || []).some((b) => b.id === 'fotos'));
    const items = settings().backups.items;
    assert.deepEqual(items.find((b) => b.id === 'fotos'), { name: 'Fotos', glob: '^fotos-.*\\.tar$', warnH: 30, id: 'fotos' });
    assert.equal(items.find((b) => b.id === 'ha').next, DEFAULT_SETTINGS.backups.items.find((b) => b.id === 'ha').next, 'a field without a column is kept');

    // Kameraer: tick the ordinary camera off again
    await go('hjemmet/kameraer', '#camExtra input[value="camera.indkoersel"]');
    assert.equal(await page.locator('#camExtra input[value="camera.indkoersel"]').isChecked(), true);
    assert.equal(await page.locator('#camExtra input[value="camera.have_medium_resolution_channel"]').count(), 0, 'Protect\'s channels are not offered');
    await page.locator('#camExtra input[value="camera.indkoersel"]').uncheck();
    await page.locator('#camExtra button[type=submit]').click();
    await until(async () => (settings().overview?.extraCams || ['x']).length === 0);
    assert.deepEqual(settings().overview.extraCams, []);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
