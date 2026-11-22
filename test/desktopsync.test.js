// The desktop app's builds from GitHub (server/desktopsync.js) against a fake GitHub API over real HTTP: a new release
// is downloaded, checked and laid out with latest.json last; the same version or an older one (laid out by hand) is
// left alone; prereleases only on "beta"; a bad checksum, a cut-off download or GitHub being down/rate-limited leave the
// current files as they were; a platform missing from the release is skipped; no token gives a clear message.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DesktopSync, pickRelease, parseSums, cmpVersion, HOUR } from '../server/desktopsync.js';
import { Desktop } from '../server/desktop.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const TOKEN = 'github_pat_test';
const KINDS = { 'windows-x64': '-windows-x64.exe', 'macos-arm64': '-macos-arm64.dmg', 'macos-x64': '-macos-x64.dmg', 'linux-x64': '-linux-x64.tar.gz' };

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));

// A release with all four builds (or `only` some), SHA256SUMS.txt and the given flags.
function release(id, version, { prerelease = true, only = Object.keys(KINDS), draft = false, body = `Noter til ${version}` } = {}) {
  const files = {};
  for (const k of only) files[`Kontrolrum-${version}${KINDS[k]}`] = Buffer.from(`${k} build of ${version} `.repeat(2000));
  files['SHA256SUMS.txt'] = Buffer.from(Object.entries(files).map(([n, b]) => `${sha(b)}  ${n}\n`).join(''));
  return { id, tag_name: `v${version}`, prerelease, draft, body, published_at: '2026-11-18T10:00:00Z', html_url: `https://github.com/o/r/releases/tag/v${version}`, files };
}

async function fakeGithub() {
  const st = { releases: [], calls: [], cdnAuth: [], apiAuth: [], down: false, limited: false, cut: null, corrupt: null, public: false };
  const assets = new Map(); // id -> { name, data }
  let nextAsset = 1000;
  // The "CDN" GitHub redirects asset downloads to – another origin, like objects.githubusercontent.com.
  const cdn = http.createServer((req, res) => {
    st.cdnAuth.push(req.headers.authorization || null);
    const a = assets.get(Number(req.url.split('/').pop()));
    if (!a) { res.writeHead(404); return res.end(); }
    let data = a.data;
    if (st.corrupt === a.name) data = Buffer.from(data.toString().replace(/build/, 'BUILD'));
    if (st.cut === a.name) {
      res.writeHead(200, { 'content-length': String(data.length) });
      res.write(data.subarray(0, 1000));
      return setTimeout(() => res.destroy(), 20);
    }
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(data.length) });
    res.end(data);
  });
  const cdnBase = await listen(cdn);
  const api = http.createServer((req, res) => {
    st.calls.push(req.url); st.apiAuth.push(req.headers.authorization || null);
    const json = (code, body, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    if (st.down) return json(502, { message: 'Bad gateway' });
    if (st.limited) return json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.round(Date.now() / 1000) + 1800) });
    // like GitHub: a wrong token is 401; no token sees a public repo, and a private one is "not found"
    if (req.headers.authorization ? req.headers.authorization !== `Bearer ${TOKEN}` : !st.public) return req.headers.authorization ? json(401, { message: 'Bad credentials' }) : json(404, { message: 'Not Found' });
    if (!/^\/repos\/o\/r\//.test(req.url)) return json(404, { message: 'Not Found' });
    if (req.url.startsWith('/repos/o/r/releases?')) {
      return json(200, st.releases.map((r) => ({
        id: r.id, tag_name: r.tag_name, prerelease: r.prerelease, draft: r.draft, body: r.body, published_at: r.published_at, html_url: r.html_url,
        assets: Object.entries(r.files).map(([name, data]) => {
          let a = [...assets.entries()].find(([, x]) => x.data === data);
          if (!a) { a = [nextAsset++, { name, data }]; assets.set(a[0], a[1]); }
          return { id: a[0], name, size: data.length, state: 'uploaded', updated_at: '2026-11-18T10:00:00Z', url: `https://evil.example/${a[0]}` };
        }),
      })));
    }
    const m = req.url.match(/^\/repos\/o\/r\/releases\/assets\/(\d+)$/);
    if (m && assets.has(Number(m[1]))) {
      if (req.headers.accept !== 'application/octet-stream') return json(200, { id: Number(m[1]) }); // metadata, not the file
      res.writeHead(302, { location: `${cdnBase}/files/${m[1]}` });
      return res.end();
    }
    return json(404, { message: 'Not Found' });
  });
  st.base = await listen(api);
  st.close = () => { api.close(); cdn.close(); api.closeAllConnections?.(); cdn.closeAllConnections?.(); };
  return st;
}

function setup(gh, { channel = 'beta', token = TOKEN } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-desktopsync-'));
  const dir = path.join(dataDir, 'desktop');
  const settings = { desktopRepo: 'o/r', desktopChannel: channel };
  const s = new DesktopSync({ dir, getSettings: () => settings, getToken: () => token, api: gh.base, log: () => {} });
  return { s, dir, settings, desktop: new Desktop(dir), done: () => { s.stop(); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

// latest.json and builds as tools/publish-desktop.sh lays them out.
function manual(dir, version) {
  fs.mkdirSync(dir, { recursive: true });
  const files = {};
  for (const [k, suf] of Object.entries(KINDS)) {
    const name = `Kontrolrum-${version}${suf}`; const data = Buffer.from(`manual ${k} ${version}`);
    fs.writeFileSync(path.join(dir, name), data);
    files[k] = { file: name, sha256: sha(data), size: data.length };
  }
  fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify({ version, notes: 'i hånden', published: '2026-11-17', files }));
}
const ls = (dir) => fs.readdirSync(dir).sort();

test('helpers: versions, channel pick, SHA256SUMS', () => {
  assert.ok(cmpVersion('1.10.0', '1.9.9') > 0);
  assert.equal(cmpVersion('v1.1.0', '1.1.0'), 0);
  const list = [{ tag_name: 'v1.1.0', prerelease: false }, { tag_name: 'v1.2.0', prerelease: true }, { tag_name: 'v9.0.0', draft: true }, { tag_name: 'nightly' }];
  assert.equal(pickRelease(list, 'beta').version, '1.2.0');
  assert.equal(pickRelease(list, 'stable').version, '1.1.0');
  assert.equal(pickRelease([{ tag_name: 'v1.2.0', prerelease: true }], 'stable'), null);
  const s = parseSums(`${'a'.repeat(64)}  Kontrolrum-1.0.0-windows-x64.exe\n${'B'.repeat(64)} *dist/x.dmg\nnoise\n`);
  assert.equal(s.get('Kontrolrum-1.0.0-windows-x64.exe'), 'a'.repeat(64));
  assert.equal(s.get('x.dmg'), 'b'.repeat(64));
});

test('a new release is downloaded, checked and laid out – latest.json last, old builds removed, no token at the CDN', async () => {
  const gh = await fakeGithub();
  const t = setup(gh);
  try {
    manual(t.dir, '1.1.0');
    fs.writeFileSync(path.join(t.dir, 'ikke-en-build.txt'), 'bliver');
    const r = release(1, '1.2.0', { body: '**Beta**: nyt' });
    gh.releases = [release(0, '1.1.0'), r];
    const st = await t.s.check();
    assert.equal(st.error, null, st.error);
    assert.equal(st.message, 'Hentede 1.2.0 fra GitHub');
    assert.equal(st.installed.version, '1.2.0');
    assert.equal(st.installed.source, 'github');
    assert.deepEqual(st.release.version, '1.2.0');
    const l = t.desktop.latest();
    assert.equal(l.notes, '**Beta**: nyt');
    assert.equal(l.published, '2026-11-18');
    assert.deepEqual(Object.keys(l.files).sort(), Object.keys(KINDS).sort());
    for (const f of Object.values(l.files)) {
      const data = r.files[f.file];
      assert.equal(f.sha256, sha(data)); assert.equal(f.size, data.length);
      assert.deepEqual(fs.readFileSync(path.join(t.dir, f.file)), data);
      assert.ok(t.desktop.fileFor(f.file));
    }
    // only the new builds, latest.json and what isn't a build; no temp files left
    assert.deepEqual(ls(t.dir), [...Object.values(l.files).map((f) => f.file), 'ikke-en-build.txt', 'latest.json'].sort());
    // the token went to the API only, never to the redirect target; the release's own asset URLs are not used
    assert.ok(gh.cdnAuth.length === 5 && gh.cdnAuth.every((a) => a === null), JSON.stringify(gh.cdnAuth));
    assert.ok(gh.calls.every((c) => c.startsWith('/repos/o/r/')));
    // planned again in an hour
    assert.ok(st.nextCheck == null || st.nextCheck - Date.now() > HOUR - 5000);
  } finally { t.done(); gh.close(); }
});

test('same version (or an older one on GitHub than the one laid out by hand) is left alone, nothing is downloaded', async () => {
  const gh = await fakeGithub();
  const t = setup(gh);
  try {
    manual(t.dir, '1.2.0');
    const before = fs.readFileSync(path.join(t.dir, 'latest.json'), 'utf8');
    gh.releases = [release(1, '1.2.0')];
    let st = await t.s.check();
    assert.equal(st.error, null);
    assert.equal(st.message, 'Kontrolrum har allerede 1.2.0');
    gh.releases = [release(2, '1.1.5')];
    st = await t.s.check();
    assert.match(st.message, /har 1\.2\.0 \(lagt op i hånden\), som er nyere end 1\.1\.5/);
    assert.equal(st.installed.source, 'manual');
    assert.equal(fs.readFileSync(path.join(t.dir, 'latest.json'), 'utf8'), before);
    assert.equal(gh.cdnAuth.length, 0);
    assert.ok(!gh.calls.some((c) => c.includes('/assets/')));
  } finally { t.done(); gh.close(); }
});

test('prereleases only on the beta channel; drafts never', async () => {
  const gh = await fakeGithub();
  const t = setup(gh, { channel: 'stable' });
  try {
    gh.releases = [release(1, '1.2.0', { prerelease: true }), release(3, '2.0.0', { prerelease: false, draft: true })];
    let st = await t.s.check();
    assert.equal(st.error, null);
    assert.equal(st.message, 'Der er ingen stabil udgave på GitHub endnu (kun beta)');
    assert.equal(st.installed, null);
    gh.releases.push(release(2, '1.1.0', { prerelease: false }));
    st = await t.s.check();
    assert.equal(st.installed.version, '1.1.0');
    assert.equal(t.desktop.latest().version, '1.1.0');
    t.settings.desktopChannel = 'beta';
    st = await t.s.check();
    assert.equal(st.installed.version, '1.2.0');
    assert.equal(JSON.parse(fs.readFileSync(path.join(t.dir, 'latest.json'), 'utf8')).prerelease, true);
  } finally { t.done(); gh.close(); }
});

test('a bad checksum lays nothing out, and the release is not downloaded again every hour until it changes', async () => {
  const gh = await fakeGithub();
  const t = setup(gh);
  try {
    manual(t.dir, '1.1.0');
    const before = ls(t.dir);
    gh.releases = [release(1, '1.2.0')];
    gh.corrupt = 'Kontrolrum-1.2.0-macos-x64.dmg';
    let st = await t.s.check();
    assert.match(st.error, /Kontrolrum-1\.2\.0-macos-x64\.dmg passer ikke med SHA256SUMS\.txt/);
    assert.equal(st.installed.version, '1.1.0');
    assert.deepEqual(ls(t.dir), before);
    const n = gh.cdnAuth.length;
    st = await t.s.check();
    assert.match(st.error, /passer ikke/);
    assert.equal(gh.cdnAuth.length, n, 'not downloaded again');
    // "Søg nu" tries again; fixed on GitHub meanwhile → laid out
    gh.corrupt = null;
    st = await t.s.check({ force: true });
    assert.equal(st.error, null);
    assert.equal(st.installed.version, '1.2.0');
  } finally { t.done(); gh.close(); }
});

test('a download cut off halfway leaves the current files and no half-written latest.json', async () => {
  const gh = await fakeGithub();
  const t = setup(gh);
  try {
    manual(t.dir, '1.1.0');
    const before = fs.readFileSync(path.join(t.dir, 'latest.json'), 'utf8');
    const files = ls(t.dir);
    gh.releases = [release(1, '1.2.0')];
    gh.cut = 'Kontrolrum-1.2.0-linux-x64.tar.gz';
    t.s.start(HOUR);
    let st = await t.s.check();
    assert.match(st.error, /Kontrolrum-1\.2\.0-linux-x64\.tar\.gz blev kun hentet delvist/);
    assert.equal(fs.readFileSync(path.join(t.dir, 'latest.json'), 'utf8'), before);
    assert.deepEqual(ls(t.dir), files);
    // backs off a little, then gets it
    assert.ok(st.nextCheck - Date.now() <= 5 * 60_000 + 1000 && st.nextCheck > Date.now());
    gh.cut = null;
    st = await t.s.check();
    assert.equal(st.installed.version, '1.2.0');
  } finally { t.done(); gh.close(); }
});

test('a platform missing from the release is skipped, the others are laid out', async () => {
  const gh = await fakeGithub();
  const t = setup(gh);
  try {
    gh.releases = [release(1, '1.2.0', { only: ['windows-x64', 'linux-x64'] })];
    const st = await t.s.check();
    assert.equal(st.error, null);
    assert.equal(st.message, 'Hentede 1.2.0 fra GitHub (uden macos-arm64, macos-x64)');
    assert.deepEqual(st.missing, ['macos-arm64', 'macos-x64']);
    assert.deepEqual(Object.keys(t.desktop.latest().files).sort(), ['linux-x64', 'windows-x64']);
  } finally { t.done(); gh.close(); }
});

test('no token and a private repo: one anonymous call, then a clear message to save a token', async () => {
  const gh = await fakeGithub();
  const t = setup(gh, { token: null });
  try {
    const st = await t.s.check();
    assert.match(st.error, /ingen GitHub-token.*ikke offentligt.*Indstillinger → Opdateringer.*o\/r/);
    assert.equal(st.token, false);
    assert.equal(gh.calls.length, 1);
    assert.deepEqual(gh.apiAuth, [null], 'no authorization header is sent without a token');
  } finally { t.done(); gh.close(); }
});

test('no token and a public repo (a public install): the release is fetched anonymously', async () => {
  const gh = await fakeGithub();
  gh.public = true;
  gh.releases = [release(1, '1.2.0')];
  const t = setup(gh, { token: null });
  try {
    const st = await t.s.check();
    assert.equal(st.error, null);
    assert.match(st.message, /Hentede 1\.2\.0 fra GitHub/);
    assert.ok(gh.apiAuth.length >= 2 && gh.apiAuth.every((a) => a === null), 'never an authorization header');
    assert.deepEqual(Object.keys(t.desktop.latest().files).sort(), ['linux-x64', 'macos-arm64', 'macos-x64', 'windows-x64']);
  } finally { t.done(); gh.close(); }
});

test('a rejected token on a public repo: each call is retried once without it and the release is fetched', async () => {
  const gh = await fakeGithub();
  gh.public = true;
  gh.releases = [release(1, '1.2.0')];
  const t = setup(gh, { token: 'slettet' });
  try {
    const st = await t.s.check();
    assert.equal(st.error, null);
    assert.match(st.message, /Hentede 1\.2\.0 fra GitHub/);
    assert.deepEqual(Object.keys(t.desktop.latest().files).sort(), ['linux-x64', 'macos-arm64', 'macos-x64', 'windows-x64']);
    for (let i = 0; i < gh.apiAuth.length; i += 2) assert.deepEqual(gh.apiAuth.slice(i, i + 2), ['Bearer slettet', null], 'token first, then the same call anonymously');
  } finally { t.done(); gh.close(); }
});

test('a rejected token on a private repo: the anonymous retry fails too, so the token error stays', async () => {
  const gh = await fakeGithub();
  gh.releases = [release(1, '1.2.0')];
  const t = setup(gh, { token: 'slettet' });
  try {
    const st = await t.s.check();
    assert.match(st.error, /afviser tokenen/);
    assert.deepEqual(gh.apiAuth, ['Bearer slettet', null], 'one retry, no more');
  } finally { t.done(); gh.close(); }
});

test('GitHub down, rate-limited or refusing the token: current files stay, the next try backs off', async () => {
  const gh = await fakeGithub();
  const t = setup(gh);
  try {
    manual(t.dir, '1.1.0');
    const before = fs.readFileSync(path.join(t.dir, 'latest.json'), 'utf8');
    gh.releases = [release(1, '1.2.0')];
    t.s.start(60 * 60_000); // timers on, so nextCheck is planned
    gh.down = true;
    let st = await t.s.check();
    assert.match(st.error, /GitHub svarede 502/);
    const first = st.nextCheck - Date.now();
    st = await t.s.check();
    assert.ok(st.nextCheck - Date.now() > first, 'longer the second time');
    gh.down = false; gh.limited = true;
    st = await t.s.check();
    assert.match(st.error, /grænse for kald/);
    assert.ok(st.nextCheck - Date.now() >= 30 * 60_000, 'waits for the reset');
    gh.limited = false;
    const bad = setup(gh, { token: 'forkert' });
    st = await bad.s.check();
    assert.match(st.error, /afviser tokenen/);
    bad.done();
    assert.equal(fs.readFileSync(path.join(t.dir, 'latest.json'), 'utf8'), before);
    st = await t.s.check();
    assert.equal(st.error, null);
    assert.equal(st.installed.version, '1.2.0');
    assert.ok(st.nextCheck - Date.now() > HOUR - 5000);
  } finally { t.done(); gh.close(); }
});

test('a check running is shared; status says checking meanwhile', async () => {
  const gh = await fakeGithub();
  const t = setup(gh);
  try {
    gh.releases = [release(1, '1.2.0')];
    const a = t.s.check(); const b = t.s.check();
    assert.equal(a, b);
    assert.equal(t.s.status().checking, true);
    await a;
    assert.equal(t.s.status().checking, false);
  } finally { t.done(); gh.close(); }
});

// ---- the whole server: the token from secrets.json, "Søg nu", the settings, and the app gets what came from GitHub ----
const free = (port) => new Promise((resolve) => { const v = net.createServer().once('error', () => resolve(false)).listen(port, '0.0.0.0', () => v.close(() => resolve(true))); });
async function freePorts(n) {
  for (let tries = 0; tries < 50; tries++) {
    const base = 20000 + Math.floor(Math.random() * 30000);
    const ports = Array.from({ length: n }, (_, i) => base + i);
    if ((await Promise.all(ports.map(free))).every(Boolean)) return ports;
  }
  throw new Error('Ingen ledige porte');
}

test('server: "Søg nu" lays the GitHub release out for /desktop/, settings are checked, admins only', async (t) => {
  const gh = await fakeGithub();
  gh.releases = [release(1, '1.2.0')];
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-desktopsync-srv-'));
  fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ _github: { token: TOKEN } }), { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'services.json'), '[]'); // no GitHub adapters asking the real GitHub with the test token
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ desktopRepo: 'o/r' }));
  const [PORT, P1, P2] = await freePorts(3);
  const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P2}`, EXTRA_PORTS: '', KR_GITHUB_API: gh.base }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
  t.after(async () => {
    const gone = new Promise((r) => child.once('exit', r));
    child.kill('SIGTERM');
    await Promise.race([gone, new Promise((r) => setTimeout(r, 5000))]);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    fs.rmSync(dataDir, { recursive: true, force: true });
    gh.close();
  });
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }
  const setupRes = await fetch(`${base}/api/auth/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'hemmelig1', name: 'Admin' }) });
  assert.equal(setupRes.status, 200, log);
  const cookie = (setupRes.headers.get('set-cookie') || '').split(';')[0];
  const j = (p, o = {}) => fetch(`${base}${p}`, { ...o, headers: { cookie, 'content-type': 'application/json', ...(o.headers || {}) } });

  assert.equal((await fetch(`${base}/api/desktop/sync`, { method: 'POST' })).status, 401);
  const boot = await (await j('/api/bootstrap')).json();
  assert.equal(boot.desktopSync.repo, 'o/r');
  assert.equal(boot.desktopSync.channel, 'beta');
  assert.equal(boot.desktopSync.token, true);
  assert.ok(!JSON.stringify(boot).includes(TOKEN), 'the token is never sent to the browser');

  const r = await j('/api/desktop/sync', { method: 'POST' });
  assert.equal(r.status, 200);
  const st = await r.json();
  assert.equal(st.error, null, `${st.error}\n${log}`);
  assert.equal(st.installed.version, '1.2.0');
  const latest = await (await j('/desktop/latest.json')).json();
  assert.equal(latest.version, '1.2.0');
  const win = latest.files['windows-x64'];
  const got = Buffer.from(await (await fetch(base + win.url)).arrayBuffer());
  assert.deepEqual(got, release(1, '1.2.0').files['Kontrolrum-1.2.0-windows-x64.exe']);

  // settings: a bad repo or channel is refused; a GitHub address is cleaned to owner/name
  assert.equal((await j('/api/settings', { method: 'PUT', body: JSON.stringify({ desktopRepo: 'ikke et repo' }) })).status, 400);
  assert.equal((await j('/api/settings', { method: 'PUT', body: JSON.stringify({ desktopChannel: 'nightly' }) })).status, 400);
  const saved = await (await j('/api/settings', { method: 'PUT', body: JSON.stringify({ desktopRepo: 'https://github.com/o/r.git', desktopChannel: 'stable' }) })).json();
  assert.equal(saved.desktopRepo, 'o/r');
  assert.equal(saved.desktopChannel, 'stable');
});
