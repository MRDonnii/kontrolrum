// Desktop app updates (server/desktop.js): latest.json behind the login, the build files with the session or a
// short-lived ticket, and nothing else from the data dir – not unlisted files, not secrets.json, no way out of the folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Desktop, TICKET_MS } from '../server/desktop.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const EXE = Buffer.from('MZ fake windows build '.repeat(500));
const DMG = Buffer.from('fake dmg '.repeat(300));

function makeDir() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-desktop-test-'));
  const dir = path.join(dataDir, 'desktop');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'Kontrolrum-1.1.0-windows-x64.exe'), EXE);
  fs.writeFileSync(path.join(dir, 'Kontrolrum-1.1.0-macos-arm64.dmg'), DMG);
  fs.writeFileSync(path.join(dir, 'ikke-listet.txt'), 'hemmeligt');
  fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ x: { loginPass: 'topsecret' } }), { mode: 0o600 });
  fs.symlinkSync(path.join(dataDir, 'secrets.json'), path.join(dir, 'Kontrolrum-1.1.0-linux-x64.tar.gz'));
  fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify({
    version: '1.1.0', notes: 'Selvopdatering', published: '2026-11-18',
    files: {
      'windows-x64': { file: 'Kontrolrum-1.1.0-windows-x64.exe', sha256: sha(EXE), size: EXE.length },
      'macos-arm64': { file: 'Kontrolrum-1.1.0-macos-arm64.dmg', sha256: sha(DMG), size: DMG.length },
      'linux-x64': { file: 'Kontrolrum-1.1.0-linux-x64.tar.gz', sha256: 'a'.repeat(64), size: 1 },   // symlink out of the folder
      'bad/name': { file: '../secrets.json', sha256: 'b'.repeat(64) },
      'macos-x64': { file: '../secrets.json', sha256: 'c'.repeat(64) },
    },
  }));
  return { dataDir, dir };
}

test('latest.json is cleaned: only well-formed platforms and plain file names', () => {
  const { dataDir, dir } = makeDir();
  const l = new Desktop(dir).latest();
  assert.equal(l.version, '1.1.0');
  assert.deepEqual(Object.keys(l.files).sort(), ['linux-x64', 'macos-arm64', 'windows-x64']);
  fs.writeFileSync(path.join(dir, 'latest.json'), '{ ikke json');
  assert.equal(new Desktop(dir).latest(), null);
  fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify({ version: 'x', files: {} }));
  assert.equal(new Desktop(dir).latest(), null);
  fs.rmSync(dataDir, { recursive: true, force: true });
  assert.equal(new Desktop(dir).latest(), null, 'no folder → nothing');
});

test('files: only those latest.json names, inside the folder', () => {
  const { dataDir, dir } = makeDir();
  const d = new Desktop(dir);
  assert.equal(d.fileFor('Kontrolrum-1.1.0-windows-x64.exe').size, EXE.length);
  assert.equal(d.fileFor('ikke-listet.txt'), null, 'not in latest.json');
  assert.equal(d.fileFor('latest.json'), null);
  assert.equal(d.fileFor('Kontrolrum-1.1.0-linux-x64.tar.gz'), null, 'symlink to secrets.json outside the folder');
  assert.equal(d.fileFor('../secrets.json'), null);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('tickets: per file, signed, expire', () => {
  let now = 1_000_000;
  const d = new Desktop('/nowhere', { now: () => now });
  const t = d.ticket('a.exe');
  assert.ok(d.validTicket('a.exe', t));
  assert.ok(!d.validTicket('b.exe', t), 'another file');
  assert.ok(!d.validTicket('a.exe', t.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'))), 'tampered');
  assert.ok(!d.validTicket('a.exe', `${now + TICKET_MS * 10}.${t.split('.')[1]}`), 'longer life without a new signature');
  assert.ok(!new Desktop('/nowhere', { now: () => now }).validTicket('a.exe', t), 'another process key');
  assert.ok(!d.validTicket('a.exe', ''));
  now += TICKET_MS + 1;
  assert.ok(!d.validTicket('a.exe', t), 'expired');
});

// ---- the whole server ----
const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '0.0.0.0', () => s.close(() => resolve(true))); });
async function freePorts(n) {
  for (let tries = 0; tries < 50; tries++) {
    const base = 20000 + Math.floor(Math.random() * 30000);
    const ports = Array.from({ length: n }, (_, i) => base + i);
    if ((await Promise.all(ports.map(free))).every(Boolean)) return ports;
  }
  throw new Error('Ingen ledige porte');
}

test('server: /desktop/ behind the login, files with session or ticket', async (t) => {
  const { dataDir } = makeDir();
  fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([{ id: 'music-assistant', name: 'Music Assistant', adapter: 'musicassistant', url: 'http://192.168.1.10:8095/' }]));
  const [PORT, P1, P2] = await freePorts(3);
  const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
  // wait for the server to save and exit before the data dir goes (else its SIGTERM save throws and it stays up)
  t.after(async () => {
    const gone = new Promise((r) => child.once('exit', r));
    child.kill('SIGTERM');
    await Promise.race([gone, new Promise((r) => setTimeout(r, 5000))]);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }

  const setup = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'hemmelig1', name: 'Admin' }) });
  assert.equal(setup.status, 200, log);
  const cookie = (setup.headers.get('set-cookie') || '').split(';')[0];

  assert.equal((await fetch(`${base}/desktop/latest.json`)).status, 401, 'latest.json needs the login');
  // the desktop app's speaker: where Music Assistant is, only with the page's session
  assert.equal((await fetch(`${base}/api/desktop/speaker`)).status, 401, 'the speaker address needs the login');
  const speaker = await fetch(`${base}/api/desktop/speaker`, { headers: { cookie } });
  assert.equal(speaker.status, 200);
  assert.deepEqual(await speaker.json(), { url: 'ws://192.168.1.10:8927/sendspin' });
  assert.equal((await fetch(`${base}/desktop/Kontrolrum-1.1.0-windows-x64.exe`)).status, 401, 'a file needs the login or a ticket');

  const lr = await fetch(`${base}/desktop/latest.json`, { headers: { cookie } });
  assert.equal(lr.status, 200);
  const latest = await lr.json();
  assert.equal(latest.version, '1.1.0');
  const win = latest.files['windows-x64'];
  assert.equal(win.sha256, sha(EXE));
  assert.match(win.url, /^\/desktop\/Kontrolrum-1\.1\.0-windows-x64\.exe\?t=\d+\.[\w-]+$/);
  assert.ok(!JSON.stringify(latest).includes('topsecret'));

  // the app's own HTTP client: no cookie, only the ticket
  const fr = await fetch(base + win.url);
  assert.equal(fr.status, 200);
  assert.equal(fr.headers.get('content-length'), String(EXE.length));
  assert.equal(sha(Buffer.from(await fr.arrayBuffer())), sha(EXE));
  const head = await fetch(base + win.url, { method: 'HEAD' });
  assert.equal(head.status, 200);
  // a ticket for one file does not open another
  const dmgWithExeTicket = `${base}/desktop/Kontrolrum-1.1.0-macos-arm64.dmg?${win.url.split('?')[1]}`;
  assert.equal((await fetch(dmgWithExeTicket)).status, 401);
  // with the session, no ticket needed
  assert.equal((await fetch(`${base}/desktop/Kontrolrum-1.1.0-macos-arm64.dmg`, { headers: { cookie } })).status, 200);

  // nothing else from the data dir, logged in or not
  for (const bad of ['ikke-listet.txt', 'Kontrolrum-1.1.0-linux-x64.tar.gz', '..%2Fsecrets.json', '%2E%2E%2Fsecrets.json', 'latest.json.bak']) {
    const r = await fetch(`${base}/desktop/${bad}`, { headers: { cookie } });
    assert.equal(r.status, 404, bad);
    assert.ok(!(await r.text()).includes('topsecret'), bad);
  }
  assert.equal((await fetch(`${base}/desktop/../secrets.json`, { headers: { cookie } })).status !== 200, true);
  assert.equal((await fetch(`${base}/desktop/latest.json`, { method: 'POST', headers: { cookie } })).status, 405);
});
