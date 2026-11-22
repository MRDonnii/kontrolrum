// Kontrolrum's own update: server/selfupdate.js (the signed request) and the host helper unraid/update-runner.sh with
// unraid/swap.sh, run against a fake GitHub and a fake `docker` (nothing real is built or started).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SelfUpdate, KR_REPO, installable, signText, sourceAsset } from '../server/selfupdate.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kr-su-'));
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

/** A source package like tools/release.sh makes, for version v. */
function sourcePackage(v, { pkgVersion = v, extra } = {}) {
  const d = tmp();
  const top = path.join(d, `kontrolrum-${v}`);
  fs.mkdirSync(path.join(top, 'unraid'), { recursive: true });
  fs.writeFileSync(path.join(top, 'package.json'), JSON.stringify({ name: 'kontrolrum', version: pkgVersion }));
  fs.writeFileSync(path.join(top, 'Dockerfile'), 'FROM scratch\n');
  fs.copyFileSync(path.join(ROOT, 'unraid', 'swap.sh'), path.join(top, 'unraid', 'swap.sh'));
  extra?.(top);
  const out = path.join(d, sourceAsset(v));
  assert.equal(spawnSync('tar', ['-czf', out, '-C', d, `kontrolrum-${v}`]).status, 0);
  return fs.readFileSync(out);
}

const release = (tag, { prerelease = true, assets = true } = {}) => {
  const v = tag.slice(1);
  return { id: Number(v.replace(/\./g, '')), tag_name: tag, prerelease, draft: false, published_at: '2026-11-20T10:00:00Z', html_url: `https://github.com/${KR_REPO}/releases/tag/${tag}`,
    assets: assets ? [{ id: 11, name: sourceAsset(v), size: 1 }, { id: 12, name: `${sourceAsset(v)}.sha256`, size: 1 }] : [] };
};

/** Fake GitHub (releases + assets) and the container's /healthz. */
async function fakeHost({ releases = [], pkg, sums, digest, running = '1.98.10' }) {
  const calls = [];
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    calls.push({ path: u.pathname, auth: req.headers.authorization || null });
    const json = (c, d) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)); };
    if (u.pathname === '/healthz') return json(200, { ok: true, version: running });
    if (u.pathname === `/repos/${KR_REPO}/releases`) return json(200, releases);
    const t = u.pathname.match(new RegExp(`^/repos/${KR_REPO}/releases/tags/(.+)$`));
    if (t) {
      const r = releases.find((x) => x.tag_name === t[1]);
      if (!r) return json(404, {});
      return json(200, { ...r, assets: r.assets.map((a) => (a.id === 11 && digest !== undefined ? { ...a, digest } : a)) });
    }
    if (u.pathname === `/repos/${KR_REPO}/releases/assets/11`) { res.writeHead(200); return res.end(pkg); }
    if (u.pathname === `/repos/${KR_REPO}/releases/assets/12`) { res.writeHead(200); return res.end(sums); }
    json(404, {});
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, calls, close: () => new Promise((r) => srv.close(r)) };
}

/** A fake `docker` on PATH that logs its calls; FAKE_DOCKER_UNHEALTHY=1 makes the new container fail its health check. */
function fakeDocker(dir) {
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/bash
echo "$*" >> "${dir}/docker.log"
case "$1 $2" in
  "inspect -f") case "$3" in *Image*) echo sha256:oldimage ;; *Running*) echo true ;; esac ;;
  "image inspect") echo sha256:oldlatest ;;
  "exec Kontrolrum") [ "\${FAKE_DOCKER_UNHEALTHY:-0}" = 1 ] && exit 1; echo '{"ok":true}' ;;
  "images --format") printf '1.99.1\\n1.99.0\\n1.98.10\\n1.98.9\\n1.98.8\\n' ;;
  "logs Kontrolrum") echo "boom" ;;
esac
exit 0
`, { mode: 0o755 });
  return bin;
}

/** A Kontrolrum app dir on the "host" with a request written by SelfUpdate. */
async function hostWithRequest(host, { tag = 'v1.99.1', now } = {}) {
  const app = tmp();
  fs.mkdirSync(path.join(app, 'data', 'update'), { recursive: true });
  fs.mkdirSync(path.join(app, 'src'));
  fs.writeFileSync(path.join(app, 'src', 'package.json'), JSON.stringify({ version: '1.98.10' }));
  fs.writeFileSync(path.join(app, 'src', 'old.txt'), 'old');
  // the host's own addresses for unraid/swap.sh live on the host (operations/swap.env), never in the program
  fs.mkdirSync(path.join(app, 'operations'), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(app, 'operations', 'swap.env'), 'KR_LAN_IP=192.168.1.20\nKR_HOST_ROUTE="192.168.1.10 via 172.31.250.1"\nKR_WEBUI=http://kontrolrum.local/\n');
  const su = new SelfUpdate({ dir: path.join(app, 'data', 'update'), version: '1.98.10', getToken: () => 'tok', api: host.url, now, log: () => {} });
  su.getSettings = () => ({ kontrolrumChannel: 'beta' });
  await su.check();
  if (tag) su.request(tag, 'admin');
  return { app, su };
}

function runRunner(app, host, bin, args = [], env = {}) {
  return new Promise((resolve) => {
    const p = spawn('bash', [path.join(ROOT, 'unraid', 'update-runner.sh'), ...args], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, KR_APP: app, KR_UPDATE_API: host.url, KR_HEALTH_URL: `${host.url}/healthz`,
        KR_UPDATE_LOCK: path.join(app, 'runner.lock'), KR_DEPLOY_LOCK: path.join(app, 'deploy.lock'), KR_NOTIFY_BIN: '/nonexistent', KR_HEALTH_WAIT: '0', ...env },
    });
    let out = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ code, out }));
  });
}
const statusOf = (app) => JSON.parse(fs.readFileSync(path.join(app, 'data', 'update', 'status.json'), 'utf8'));

test('installable: only vX.Y.Z releases with a source package and its .sha256', () => {
  const ok = release('v1.99.1');
  const noSum = { ...release('v1.99.2'), assets: [{ id: 1, name: sourceAsset('1.99.2') }] };
  const badTag = { ...release('v1.99.3'), tag_name: '1.99.3' };
  assert.deepEqual(installable([ok, noSum, badTag, release('v1.99.4', { assets: false })]).map((r) => r.tag_name), ['v1.99.1']);
});

test('the request: exactly the release shown as ready, signed, never older or the same version', async () => {
  const host = await fakeHost({ releases: [release('v1.99.1'), release('v1.98.9', { prerelease: false })] });
  try {
    const dir = tmp();
    const settings = { kontrolrumChannel: 'stable' };
    const su = new SelfUpdate({ dir, version: '1.98.10', getSettings: () => settings, getToken: () => 'tok', api: host.url, log: () => {} });
    let st = await su.check();
    assert.equal(st.release.version, '1.98.9', 'stable: only full releases');
    assert.equal(st.available, null, 'older is never offered');
    assert.throws(() => su.request('v1.98.9', 'admin'), /ikke nyere end 1\.98\.10/);
    settings.kontrolrumChannel = 'beta';
    st = await su.check();
    assert.equal(st.available.tag, 'v1.99.1');
    assert.throws(() => su.request('v2.0.0', 'admin'), /Kun v1\.99\.1/);
    su.request('v1.99.1', 'ad"min\n');
    const req = JSON.parse(fs.readFileSync(path.join(dir, 'request.json'), 'utf8'));
    assert.deepEqual(Object.keys(req).sort(), ['nonce', 'requested_by', 'sig', 'tag', 'ts', 'v']);
    assert.equal(req.requested_by, 'ad_min_');
    const key = fs.readFileSync(path.join(dir, 'request.key'), 'utf8').trim();
    assert.equal((fs.statSync(path.join(dir, 'request.key')).mode & 0o777), 0o600);
    assert.equal(req.sig, crypto.createHmac('sha256', key).update(signText(req)).digest('hex'));
    assert.equal(su.status().pending.tag, 'v1.99.1');
    assert.equal(host.calls.find((c) => c.path.endsWith('/releases')).auth, 'Bearer tok');
    su.cancel();
    assert.equal(su.status().pending, null);
    assert.equal(su.status().runner.installed, false);
  } finally { await host.close(); }
});

test('host helper: --dry-run checks the request and the package, installs nothing and keeps the request', async () => {
  const pkg = sourcePackage('1.99.1');
  const host = await fakeHost({ releases: [release('v1.99.1')], pkg, sums: `${sha256(pkg)}  ${sourceAsset('1.99.1')}\n`, digest: `sha256:${sha256(pkg)}` });
  try {
    const { app } = await hostWithRequest(host);
    const bin = fakeDocker(app);
    fs.mkdirSync(path.join(app, 'operations'), { recursive: true, mode: 0o700 });
    const r = await runRunner(app, host, bin, ['--dry-run']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /\[DRY RUN\] v1\.99\.1 verified/);
    assert.ok(fs.existsSync(path.join(app, 'data', 'update', 'request.json')), 'request kept');
    assert.equal(fs.existsSync(path.join(app, 'docker.log')), false, 'docker never called');
    assert.equal(fs.readFileSync(path.join(app, 'src', 'old.txt'), 'utf8'), 'old');
  } finally { await host.close(); }
});

test('host helper: installs the version – src swapped, image built, container swapped, 3 images kept', async () => {
  const pkg = sourcePackage('1.99.1');
  const host = await fakeHost({ releases: [release('v1.99.1')], pkg, sums: `${sha256(pkg)}  ${sourceAsset('1.99.1')}\n`, digest: `sha256:${sha256(pkg)}` });
  try {
    const { app, su } = await hostWithRequest(host);
    const bin = fakeDocker(app);
    const r = await runRunner(app, host, bin);
    assert.equal(r.code, 0, r.out);
    const st = statusOf(app);
    assert.equal(st.state, 'faerdig');
    assert.equal(st.tag, 'v1.99.1');
    assert.equal(JSON.parse(fs.readFileSync(path.join(app, 'src', 'package.json'), 'utf8')).version, '1.99.1');
    assert.equal(fs.existsSync(path.join(app, 'src', 'old.txt')), false);
    assert.equal(fs.existsSync(path.join(app, 'data', 'update', 'request.json')), false, 'request consumed');
    assert.equal(fs.readdirSync(path.join(app, 'operations', 'source-backups')).length, 1);
    const log = fs.readFileSync(path.join(app, 'docker.log'), 'utf8');
    assert.match(log, /^build -q -t kontrolrum:1\.99\.1 -t kontrolrum:latest /m);
    assert.match(log, /^create --name Kontrolrum-new .* kontrolrum:latest$/m);
    assert.match(log, /^rmi kontrolrum:1\.98\.9 kontrolrum:1\.98\.8$/m, 'only the 3 newest version images are kept');
    assert.doesNotMatch(log, /^tag /m);
    assert.ok(!/\/var\/run\/docker\.sock/.test(fs.readFileSync(path.join(ROOT, 'tools', 'deploy.sh'), 'utf8') + fs.readFileSync(path.join(ROOT, 'unraid', 'swap.sh'), 'utf8')), 'the container never gets the Docker socket');
    // the page sees the helper and the result
    const s = su.status();
    assert.equal(s.runner.alive, true);
    assert.equal(s.job.state, 'faerdig');
  } finally { await host.close(); }
});

test('host helper: a new container that fails its health check is rolled back – old src and image back', async () => {
  const pkg = sourcePackage('1.99.1');
  const host = await fakeHost({ releases: [release('v1.99.1')], pkg, sums: `${sha256(pkg)}  ${sourceAsset('1.99.1')}\n` });
  try {
    const { app } = await hostWithRequest(host);
    const bin = fakeDocker(app);
    const r = await runRunner(app, host, bin, [], { FAKE_DOCKER_UNHEALTHY: '1' });
    assert.equal(r.code, 1);
    const st = statusOf(app);
    assert.equal(st.state, 'fejlet');
    assert.match(st.message, /hidtidige version kører videre/);
    assert.equal(fs.readFileSync(path.join(app, 'src', 'old.txt'), 'utf8'), 'old', 'previous src/ restored');
    const log = fs.readFileSync(path.join(app, 'docker.log'), 'utf8');
    assert.match(log, /^rename Kontrolrum-old Kontrolrum$/m);
    assert.match(log, /^tag sha256:oldimage kontrolrum:latest$/m, 'swap.sh points :latest back at the old image');
    assert.match(log, /^tag sha256:oldlatest kontrolrum:latest$/m, 'the runner too');
  } finally { await host.close(); }
});

test('host helper refuses: wrong checksum, wrong signature, replay, older version, wrong package version', async () => {
  const pkg = sourcePackage('1.99.1');
  const good = `${sha256(pkg)}  ${sourceAsset('1.99.1')}\n`;
  const cases = [
    { name: 'sha256 file', host: { sums: `${'0'.repeat(64)}  x\n` }, want: /kontrolsummen passer ikke med \.sha256-filen/ },
    { name: 'GitHub digest', host: { sums: good, digest: `sha256:${'1'.repeat(64)}` }, want: /kontrolsummen passer ikke med GitHubs/ },
    { name: 'signature', host: { sums: good }, edit: (r) => ({ ...r, tag: 'v1.99.2' }), want: /signaturen passer ikke/ },
    { name: 'extra field', host: { sums: good }, edit: (r) => ({ ...r, cmd: 'rm -rf /' }), want: /rigtige format/ },
    { name: 'old request', host: { sums: good }, now: () => Date.now() - 2 * 3600_000, want: /for gammel/ },
    { name: 'not newer', host: { sums: good, running: '1.99.1' }, want: /ikke nyere end den kørende 1\.99\.1/ },
    { name: 'package version', host: { pkg: sourcePackage('1.99.1', { pkgVersion: '1.99.0' }) }, want: /ikke version 1\.99\.1/ },
    { name: 'link in package', host: { pkg: sourcePackage('1.99.1', { extra: (top) => fs.symlinkSync('/etc/passwd', path.join(top, 'x')) }) }, want: /links eller specielle filer/ },
  ];
  for (const c of cases) {
    const p = c.host.pkg || pkg;
    const host = await fakeHost({ releases: [release('v1.99.1')], pkg: p, sums: c.host.sums ?? `${sha256(p)}  ${sourceAsset('1.99.1')}\n`, digest: c.host.digest, running: c.host.running });
    try {
      const { app } = await hostWithRequest(host, { now: c.now });
      if (c.edit) {
        const f = path.join(app, 'data', 'update', 'request.json');
        fs.writeFileSync(f, JSON.stringify(c.edit(JSON.parse(fs.readFileSync(f, 'utf8')))));
      }
      const bin = fakeDocker(app);
      const r = await runRunner(app, host, bin);
      assert.equal(r.code, 1, `${c.name}: ${r.out}`);
      assert.match(statusOf(app).message, c.want, c.name);
      assert.equal(fs.existsSync(path.join(app, 'docker.log')) && /build|create/.test(fs.readFileSync(path.join(app, 'docker.log'), 'utf8')), false, `${c.name}: nothing built`);
      assert.equal(fs.readFileSync(path.join(app, 'src', 'old.txt'), 'utf8'), 'old');
    } finally { await host.close(); }
  }
  // replay: the same signed request a second time
  const host = await fakeHost({ releases: [release('v1.99.1')], pkg, sums: good });
  try {
    const { app } = await hostWithRequest(host);
    const bin = fakeDocker(app);
    const req = fs.readFileSync(path.join(app, 'data', 'update', 'request.json'));
    assert.equal((await runRunner(app, host, bin)).code, 0);
    fs.writeFileSync(path.join(app, 'data', 'update', 'request.json'), req);
    const r = await runRunner(app, host, bin, [], { KR_HEALTH_URL: 'http://127.0.0.1:1/none' });
    assert.equal(r.code, 1);
    assert.match(statusOf(app).message, /brugt før/);
  } finally { await host.close(); }
});

test('host helper without a request only reports that it is alive', async () => {
  const host = await fakeHost({});
  try {
    const { app, su } = await hostWithRequest(host, { tag: null });
    const r = await runRunner(app, host, fakeDocker(app));
    assert.equal(r.code, 0, r.out);
    assert.equal(su.runner().alive, true);
    assert.equal(fs.existsSync(path.join(app, 'data', 'update', 'status.json')), false);
  } finally { await host.close(); }
});

test('install-update-runner.sh --dry-run writes nothing; the User Script is the runner inline', () => {
  const app = tmp();
  fs.mkdirSync(path.join(app, 'data'));
  const us = tmp();
  fs.writeFileSync(path.join(us, 'schedule.json'), '{}\n');
  const r = spawnSync('bash', [path.join(ROOT, 'unraid', 'install-update-runner.sh'), '--dry-run'], { env: { ...process.env, KR_APP: app, USER_SCRIPTS_DIR: us, UPDATE_CRON_BIN: '/nonexistent' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /Kontrolrum-update/);
  assert.match(r.stdout, /dry-run: intet er skrevet/);
  assert.deepEqual(fs.readdirSync(us), ['schedule.json']);
  assert.deepEqual(fs.readdirSync(app), ['data']);
  assert.equal(spawnSync('bash', ['-n', path.join(ROOT, 'unraid', 'update-runner.sh')]).status, 0);
  assert.equal(spawnSync('bash', ['-n', path.join(ROOT, 'unraid', 'swap.sh')]).status, 0);
  assert.equal(spawnSync('bash', ['-n', path.join(ROOT, 'tools', 'release.sh')]).status, 0);
});

test('the music card timer is gone from the repo', () => {
  for (const f of ['tools/release-music-card.sh', 'tools/music-card-newer.sh', 'tools/systemd/kontrolrum-music-release.service', 'tools/systemd/kontrolrum-music-release.timer']) {
    assert.equal(fs.existsSync(path.join(ROOT, f)), false, f);
  }
  assert.match(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'), /erstattet af denne updater/);
});

test('without a GitHub token: a public repo is read anonymously, a private one asks for a token', async () => {
  const seen = [];
  let open = true;
  const srv = http.createServer((req, res) => {
    seen.push(req.headers.authorization || null);
    const ok = open && req.url.startsWith(`/repos/${KR_REPO}/releases?`);
    res.writeHead(ok ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(ok ? [release('v1.99.1', { prerelease: false })] : { message: 'Not Found' }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const su = new SelfUpdate({ dir: tmp(), version: '1.98.10', getSettings: () => ({ kontrolrumChannel: 'stable' }), getToken: () => undefined, api: `http://127.0.0.1:${srv.address().port}`, log: () => {} });
    let st = await su.check();
    assert.equal(st.error ?? null, null);
    assert.equal(st.token, false);
    assert.equal(st.available?.tag, 'v1.99.1', 'a public release is offered without a token');
    open = false;
    st = await su.check();
    assert.match(st.error, /ingen GitHub-token.*ikke offentligt.*Indstillinger → Opdateringer/);
    assert.ok(seen.length >= 2 && seen.every((a) => a === null), 'no authorization header without a token');
  } finally { srv.close(); }
});

test('a rejected token: the call is retried once without it; only if that fails too is the token blamed', async () => {
  const seen = [];
  let open = true;
  const srv = http.createServer((req, res) => {
    seen.push(req.headers.authorization || null);
    const anon = !req.headers.authorization;
    const ok = anon && open && req.url.startsWith(`/repos/${KR_REPO}/releases?`);
    res.writeHead(ok ? 200 : anon ? 404 : 401, { 'content-type': 'application/json' });
    res.end(JSON.stringify(ok ? [release('v1.99.1', { prerelease: false })] : { message: anon ? 'Not Found' : 'Bad credentials' }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const su = new SelfUpdate({ dir: tmp(), version: '1.98.10', getSettings: () => ({ kontrolrumChannel: 'stable' }), getToken: () => 'slettet', api: `http://127.0.0.1:${srv.address().port}`, log: () => {} });
    let st = await su.check();
    assert.equal(st.error ?? null, null);
    assert.equal(st.available?.tag, 'v1.99.1', 'the public release is found without the dead token');
    assert.deepEqual(seen.slice(0, 2), ['Bearer slettet', null]);
    open = false;
    seen.length = 0;
    st = await su.check();
    assert.match(st.error, /afviser tokenen/);
    assert.deepEqual(seen, ['Bearer slettet', null], 'one retry, no more');
  } finally { srv.close(); }
});
