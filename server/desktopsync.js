// The desktop app's builds from GitHub (settings.desktopRepo, default MRDonnii/kontrolrum-desktop) into DATA_DIR/desktop/,
// which server/desktop.js serves to the app. At start and every hour (and "Søg nu" under Indstillinger → Opdateringer): the newest
// release on the channel (stable: only full releases; beta: prereleases too), and if it is newer than latest.json there,
// its platform files + SHA256SUMS.txt through the API asset address (private repo: Accept: application/octet-stream,
// GitHub redirects to a signed address; fetch drops the token on that cross-origin hop), each checked against
// SHA256SUMS.txt and the size GitHub gives. Only then are they moved into place, latest.json last (temp + rename), and
// older builds removed. A newer version laid out by hand (the desktop repo's tools/publish-desktop.sh) is never
// replaced by an older one from GitHub. GitHub down or rate-limited: the current files stay, the next try backs off.
// Uses the GitHub token Kontrolrum already has (secrets._github.token), only ever sent to the API host; without one a public
// repo is read anonymously.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Desktop } from './desktop.js';

export const DEFAULT_REPO = 'MRDonnii/kontrolrum-desktop';
// Platform key in latest.json → the end of the build's file name (the desktop repo's build.sh / make_latest.py).
export const PLATFORMS = { 'windows-x64': '-windows-x64.exe', 'macos-arm64': '-macos-arm64.dmg', 'macos-x64': '-macos-x64.dmg', 'linux-x64': '-linux-x64.tar.gz' };
export const SUMS = 'SHA256SUMS.txt';
export const HOUR = 60 * 60_000;
const BACKOFF = [5, 15, 60, 180, 360].map((m) => m * 60_000); // after 1, 2, 3 … failures in a row
const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const MAX_FILE = 2 * 1024 ** 3;

export function parseVersion(s) {
  const m = String(s || '').trim().match(/^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
export function cmpVersion(a, b) {
  const x = Array.isArray(a) ? a : parseVersion(a);
  const y = Array.isArray(b) ? b : parseVersion(b);
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** The newest usable release on the channel: not a draft, a vX.Y.Z tag, and on "stable" not a prerelease. */
export function pickRelease(list, channel) {
  let best = null;
  for (const r of Array.isArray(list) ? list : []) {
    if (!r || r.draft || (channel !== 'beta' && r.prerelease)) continue;
    const v = parseVersion(r.tag_name);
    if (v && (!best || cmpVersion(v, best.v) > 0)) best = { r, v };
  }
  return best ? { release: best.r, version: best.v.join('.') } : null;
}

/** sha256sum output → Map(file → hash). */
export function parseSums(text) {
  const out = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (m) out.set(path.basename(m[2].trim()), m[1].toLowerCase());
  }
  return out;
}

class SyncError extends Error {
  constructor(msg, { retryAt = 0, wait = 0 } = {}) { super(msg); this.retryAt = retryAt; this.wait = wait; }
}

export class DesktopSync extends EventEmitter {
  constructor({ dir, getSettings, getToken, api = 'https://api.github.com', fetch: f = globalThis.fetch, now = () => Date.now(), log = (m) => console.log(`[Skrivebordsapp] ${m}`), downloadTimeout = 20 * 60_000 }) {
    super();
    this.dir = dir;
    this.desktop = new Desktop(dir);
    this.getSettings = getSettings;
    this.getToken = getToken;
    this.api = api.replace(/\/+$/, '');
    this.fetch = f;
    this.now = now;
    this.log = log;
    this.downloadTimeout = downloadTimeout;
    this.running = null;
    this.timer = null;
    this.stopped = true;
    this.fails = 0;
    this.bad = null; // { sig, error }: a release whose files failed their check is not downloaded again until it changes
    this.st = { lastCheck: null, lastOk: null, nextCheck: null, release: null, message: null, error: null, missing: [], progress: null };
  }

  repo() { return String(this.getSettings()?.desktopRepo || DEFAULT_REPO).trim(); }
  channel() { return this.getSettings()?.desktopChannel === 'stable' ? 'stable' : 'beta'; }

  /** What Indstillinger → Om shows (administrators). */
  status() {
    const l = this.desktop.latest();
    let source = null;
    try { source = l ? JSON.parse(fs.readFileSync(path.join(this.dir, 'latest.json'), 'utf8')).source || 'manual' : null; } catch { /* gone meanwhile */ }
    return {
      repo: this.repo(), channel: this.channel(), token: !!this.getToken(), checking: !!this.running,
      installed: l ? { version: l.version, published: l.published, platforms: Object.keys(l.files), source } : null,
      ...structuredClone(this.st),
    };
  }

  start(firstDelay = 15_000) {
    this.stopped = false;
    this.plan(firstDelay);
  }

  stop() { this.stopped = true; clearTimeout(this.timer); this.timer = null; this.st.nextCheck = null; }

  plan(delay) {
    clearTimeout(this.timer);
    if (this.stopped) return;
    this.st.nextCheck = this.now() + delay;
    this.timer = setTimeout(() => this.check().catch(() => {}), delay);
    this.timer.unref?.();
  }

  /** One check (a running one is shared). `force`: also a release whose files failed their check last time. */
  check({ force = false } = {}) {
    if (!this.running) {
      this.running = this.run(force).finally(() => { this.running = null; this.emit('change'); });
      this.emit('change');
    }
    return this.running;
  }

  async run(force) {
    const st = this.st;
    st.lastCheck = this.now();
    let delay = HOUR;
    try {
      st.message = await this.sync(force);
      st.error = null;
      st.lastOk = this.now();
      this.fails = 0;
    } catch (e) {
      st.error = e.message || String(e);
      this.fails++;
      delay = e.wait || Math.max(BACKOFF[Math.min(this.fails, BACKOFF.length) - 1], (e.retryAt || 0) - this.now());
      this.log(`fejl: ${st.error}`);
    } finally {
      st.progress = null;
    }
    this.plan(delay);
    return this.status();
  }

  async sync(force) {
    const st = this.st;
    const token = this.getToken();
    const repo = this.repo();
    // Without a token a public repo is read anonymously (60 calls an hour per address – one check an hour needs one or two);
    // a private one answers 404, and get() says that a token is needed.
    if (!REPO_RE.test(repo)) throw new SyncError(`"${repo}" er ikke et GitHub-repo (ejer/navn)`, { wait: HOUR });
    const res = await this.get(`/repos/${repo}/releases?per_page=30`, token, 'application/vnd.github+json', 30_000, repo);
    let list;
    try { list = await res.json(); } catch { throw new SyncError('GitHub sendte et svar, der ikke kunne læses'); }
    if (!Array.isArray(list)) throw new SyncError('GitHub sendte et svar, der ikke kunne læses');
    const pick = pickRelease(list, this.channel());
    if (!pick) {
      st.release = null; st.missing = [];
      return this.channel() === 'stable' && list.some((r) => r && !r.draft && r.prerelease && parseVersion(r.tag_name))
        ? 'Der er ingen stabil udgave på GitHub endnu (kun beta)' : 'Der er ingen udgaver på GitHub endnu';
    }
    const r = pick.release;
    const v = pick.version;
    const names = new Map(Object.entries(PLATFORMS).map(([p, suf]) => [p, `Kontrolrum-${v}${suf}`]));
    const assets = new Map((r.assets || []).filter((a) => a && (a.state == null || a.state === 'uploaded')).map((a) => [a.name, a]));
    st.release = { version: v, tag: r.tag_name, prerelease: !!r.prerelease, published: String(r.published_at || '').slice(0, 10), url: r.html_url || null };
    st.missing = [...names].filter(([, n]) => !assets.has(n)).map(([p]) => p);
    const cur = this.desktop.latest();
    if (cur && cmpVersion(cur.version, v) >= 0) {
      return cmpVersion(cur.version, v) === 0 ? `Kontrolrum har allerede ${v}` : `Kontrolrum har ${cur.version} (lagt op i hånden), som er nyere end ${v} på GitHub`;
    }
    const want = [...names].filter(([, n]) => assets.has(n));
    if (!want.length) throw new SyncError(`${r.tag_name} på GitHub har ingen af byggene (fx Kontrolrum-${v}-windows-x64.exe)`, { wait: HOUR });
    if (!assets.has(SUMS)) throw new SyncError(`${r.tag_name} på GitHub mangler ${SUMS}`, { wait: HOUR });
    const sig = `${r.id}|${[SUMS, ...want.map(([, n]) => n)].map((n) => { const a = assets.get(n); return `${a.id}:${a.size}:${a.updated_at || ''}`; }).join(',')}`;
    if (!force && this.bad?.sig === sig) throw new SyncError(this.bad.error, { wait: HOUR });
    try {
      return await this.install(repo, token, r, v, want, assets);
    } catch (e) {
      if (e.bad) this.bad = { sig, error: e.message };
      throw e;
    }
  }

  async install(repo, token, r, v, want, assets) {
    const work = path.join(this.dir, `.github-${v}`);
    fs.mkdirSync(this.dir, { recursive: true });
    fs.rmSync(work, { recursive: true, force: true });
    fs.mkdirSync(work);
    try {
      this.st.progress = `Henter ${SUMS}`; this.emit('change');
      const sums = parseSums(await this.download(repo, token, assets.get(SUMS), path.join(work, SUMS), 1024 * 1024).then(() => fs.readFileSync(path.join(work, SUMS), 'utf8')));
      const files = {};
      let i = 0;
      for (const [p, name] of want) {
        const expect = sums.get(name);
        if (!expect) throw Object.assign(new SyncError(`${SUMS} i ${r.tag_name} nævner ikke ${name}`), { bad: true });
        this.st.progress = `Henter ${name} (${++i} af ${want.length})`; this.emit('change');
        const got = await this.download(repo, token, assets.get(name), path.join(work, name), MAX_FILE);
        if (got.sha256 !== expect) throw Object.assign(new SyncError(`${name} passer ikke med ${SUMS} (sha256) – ${v} er ikke lagt op`), { bad: true });
        files[p] = { file: name, sha256: got.sha256, size: got.size };
      }
      // Laid out by hand while this downloaded? Then that one stays.
      const cur = this.desktop.latest();
      if (cur && cmpVersion(cur.version, v) >= 0) return `Kontrolrum har ${cur.version} (lagt op imens), ${v} fra GitHub blev ikke lagt op`;
      for (const f of Object.values(files)) fs.renameSync(path.join(work, f.file), path.join(this.dir, f.file));
      const latest = {
        version: v, notes: String(r.body || '').trim().slice(0, 2000), published: String(r.published_at || '').slice(0, 10) || new Date(this.now()).toISOString().slice(0, 10),
        files, source: 'github', tag: r.tag_name, prerelease: !!r.prerelease,
      };
      const tmp = path.join(this.dir, `.latest.json.${process.pid}.tmp`);
      const fd = fs.openSync(tmp, 'w', 0o644);
      try { fs.writeSync(fd, `${JSON.stringify(latest, null, 2)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, path.join(this.dir, 'latest.json'));
      // Only the newest version's builds are kept (whatever latest.json names now).
      const keep = new Set(Object.values(this.desktop.latest()?.files || files).map((f) => f.file));
      for (const n of fs.readdirSync(this.dir)) if (/^Kontrolrum-/.test(n) && !keep.has(n)) fs.rmSync(path.join(this.dir, n), { force: true });
      this.log(`${v} hentet fra GitHub (${Object.keys(files).join(', ')})`);
      return `Hentede ${v} fra GitHub${this.st.missing.length ? ` (uden ${this.st.missing.join(', ')})` : ''}`;
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  }

  /** GET on the API host with the token; GitHub's answers turned into Danish errors with a retry time. */
  async get(p, token, accept, timeout, repo) {
    let res;
    try {
      res = await this.fetch(`${this.api}${p}`, {
        headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), accept, 'x-github-api-version': '2022-11-28', 'user-agent': 'Kontrolrum' },
        redirect: 'follow', signal: AbortSignal.timeout(timeout),
      });
    } catch (e) {
      throw new SyncError(`Kan ikke nå GitHub (${e.cause?.code || e.cause?.message || e.message})`);
    }
    if (res.ok) return res;
    await res.body?.cancel().catch(() => {});
    // A rejected token (deleted or expired) on a public repo: the same call without it still works.
    if (token && res.status === 401) {
      try { return await this.get(p, null, accept, timeout, repo); } catch { throw new SyncError('GitHub afviser tokenen (udløbet eller forkert) – gem en ny under Indstillinger → Opdateringer', { wait: HOUR }); }
    }
    const h = (k) => res.headers.get(k);
    const s = res.status;
    if ((s === 403 || s === 429) && (h('x-ratelimit-remaining') === '0' || h('retry-after'))) {
      const at = h('retry-after') ? this.now() + Number(h('retry-after')) * 1000 : Number(h('x-ratelimit-reset')) * 1000;
      const retryAt = Number.isFinite(at) && at > this.now() ? at + 60_000 : this.now() + HOUR;
      throw new SyncError(`GitHub har sat en grænse for kald – prøver igen kl. ${new Date(retryAt).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}`, { retryAt });
    }
    if (!token && (s === 401 || s === 403 || s === 404)) throw new SyncError(`Kontrolrum har ingen GitHub-token, og ${repo} er ikke offentligt (eller findes ikke). Gem en token under Indstillinger → Opdateringer – den skal kunne læse ${repo}.`, { wait: HOUR });
    if (s === 401) throw new SyncError('GitHub afviser tokenen (udløbet eller forkert) – gem en ny under Indstillinger → Opdateringer', { wait: HOUR });
    if (s === 403 || s === 404) throw new SyncError(`GitHub-tokenen kan ikke se ${repo} (eller repoet findes ikke) – den skal kunne læse indhold i det`, { wait: HOUR });
    throw new SyncError(`GitHub svarede ${s}`);
  }

  /** One release asset to `file`, hashed while it streams; it must be exactly as big as GitHub says. */
  async download(repo, token, asset, file, max) {
    const res = await this.get(`/repos/${repo}/releases/assets/${encodeURIComponent(asset.id)}`, token, 'application/octet-stream', this.downloadTimeout, repo);
    const want = Number(asset.size);
    if (!(want >= 0) || want > max) throw new SyncError(`${asset.name} er for stor (${want} byte)`);
    const h = crypto.createHash('sha256');
    let size = 0;
    const count = new Transform({
      transform(chunk, _enc, cb) {
        size += chunk.length;
        if (size > want) return cb(new SyncError(`${asset.name} er større end GitHub siger`));
        h.update(chunk); cb(null, chunk);
      },
    });
    try {
      await pipeline(Readable.fromWeb(res.body), count, fs.createWriteStream(file, { mode: 0o644 }));
    } catch (e) {
      throw e instanceof SyncError ? e : new SyncError(`${asset.name} blev kun hentet delvist (${size} af ${want} byte): ${e.cause?.code || e.message}`);
    }
    if (size !== want) throw new SyncError(`${asset.name} blev kun hentet delvist (${size} af ${want} byte)`);
    return { sha256: h.digest('hex'), size };
  }
}
