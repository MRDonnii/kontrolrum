// Kontrolrum's own update, as Spamfilter does it (MRDonnii/imap-spamfilter-unraid: filter/updates.py + deploy/update-runner.sh):
// the container never builds or replaces itself and never gets the Docker socket. Under Indstillinger → Om, "Opdatér" only
// writes a small signed request to DATA_DIR/update/request.json – {v, tag, requested_by, ts, nonce, sig}: a version tag and an
// HMAC-SHA256 with the key in DATA_DIR/update/request.key (made here, 0600). No free text.
// The host helper (unraid/update-runner.sh, an Unraid User Script every minute) checks the request field by field, downloads
// that release's source package kontrolrum-X.Y.Z-source.tar.gz (made by tools/release.sh) from the repo set ON THE HOST,
// checks its sha256, builds the image kontrolrum:X.Y.Z and swaps the container (unraid/swap.sh: new container next to the
// old, health check, automatic rollback; the 3 newest images are kept). It writes update/runner.json (alive) and
// update/status.json (state, message, last log lines), which status() shows.
// Every hour (and "Søg nu") Kontrolrum looks for a newer release on the channel (settings.kontrolrumChannel: stable/beta) that
// has a source package; that is "ny version klar". With a GitHub token (secrets._github.token, only ever sent to the API host)
// a private repo can be read; without one the public repo is read anonymously. The host helper has its own (optional) token file.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { pickRelease, parseVersion, cmpVersion, HOUR } from './desktopsync.js';

export const KR_REPO = 'MRDonnii/kontrolrum';
export const RUNNER_ALIVE_MS = 3 * 60_000; // the helper runs every minute
export const REQUEST_MAX_AGE_MS = 60 * 60_000; // the helper refuses older requests
const BACKOFF = [5, 15, 60, 180, 360].map((m) => m * 60_000);
const ACTOR_RE = /[^A-Za-z0-9._@-]/g;
export const sourceAsset = (v) => `kontrolrum-${v}-source.tar.gz`;

/** The signed text, exactly as unraid/update-runner.sh rebuilds it. */
export const signText = ({ tag, requested_by, ts, nonce }) => `v1|${tag}|${requested_by}|${ts}|${nonce}`;
export const cleanActor = (name) => (String(name || '').replace(ACTOR_RE, '_') || 'ukendt').slice(0, 64);

/** Only releases with a source package (and its .sha256) can be installed by the helper. */
export function installable(list) {
  return (Array.isArray(list) ? list : []).filter((r) => {
    if (!/^v\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(String(r?.tag_name))) return false;
    const v = parseVersion(r.tag_name);
    const names = new Set((r.assets || []).map((a) => a?.name));
    const n = sourceAsset(v.join('.'));
    return names.has(n) && names.has(`${n}.sha256`);
  });
}

export class SelfUpdate extends EventEmitter {
  constructor({ dir, version, getSettings = () => ({}), getToken = () => null, api = 'https://api.github.com', fetch: f = globalThis.fetch, now = () => Date.now(), log = (m) => console.log(`[Opdatering] ${m}`) }) {
    super();
    this.dir = dir; // DATA_DIR/update – shared with the host helper
    this.version = version;
    this.getSettings = getSettings;
    this.getToken = getToken;
    this.api = api.replace(/\/+$/, '');
    this.fetch = f;
    this.now = now;
    this.log = log;
    this.running = null;
    this.timer = null;
    this.stopped = true;
    this.fails = 0;
    this.st = { lastCheck: null, nextCheck: null, release: null, message: null, error: null };
  }

  channel() { return this.getSettings()?.kontrolrumChannel === 'beta' ? 'beta' : 'stable'; }

  readJson(name) {
    try {
      const f = path.join(this.dir, name);
      if (fs.lstatSync(f).isSymbolicLink()) return null;
      return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch { return null; }
  }

  /** The helper on the host: seen within the last 3 minutes? */
  runner() {
    const r = this.readJson('runner.json');
    const seen = Number(r?.seen_at) * 1000 || 0;
    return { installed: !!seen, alive: !!seen && this.now() - seen < RUNNER_ALIVE_MS, seenAt: seen || null };
  }

  /** The helper's report on the last request (only its known fields, cut to size). */
  job() {
    const s = this.readJson('status.json');
    if (!s || typeof s !== 'object') return null;
    const state = ['koerer', 'faerdig', 'fejlet'].includes(s.state) ? s.state : null;
    if (!state) return null;
    return {
      state, tag: String(s.tag || '').slice(0, 20), message: String(s.message || '').slice(0, 400),
      startedAt: Number(s.started_at) * 1000 || null, finishedAt: Number(s.finished_at) * 1000 || null,
      log: Array.isArray(s.log) ? s.log.slice(-40).map((l) => String(l).slice(0, 300)) : [],
    };
  }

  pending() {
    const r = this.readJson('request.json');
    return r && typeof r.tag === 'string' ? { tag: r.tag, ts: Number(r.ts) * 1000 || null } : null;
  }

  status() {
    const rel = this.st.release;
    return {
      repo: KR_REPO, channel: this.channel(), current: this.version, checking: !!this.running, token: !!this.getToken(),
      available: rel && cmpVersion(rel.version, this.version) > 0 ? rel : null,
      runner: this.runner(), job: this.job(), pending: this.pending(),
      ...structuredClone(this.st),
    };
  }

  start(firstDelay = 25_000) { this.stopped = false; this.plan(firstDelay); }
  stop() { this.stopped = true; clearTimeout(this.timer); this.timer = null; this.st.nextCheck = null; }
  plan(delay) {
    clearTimeout(this.timer);
    if (this.stopped) return;
    this.st.nextCheck = this.now() + delay;
    this.timer = setTimeout(() => this.check().catch(() => {}), delay);
    this.timer.unref?.();
  }

  check() {
    if (!this.running) {
      this.running = this.runCheck().finally(() => { this.running = null; this.emit('change'); });
      this.emit('change');
    }
    return this.running;
  }

  async runCheck() {
    const st = this.st;
    st.lastCheck = this.now();
    let delay = HOUR;
    try {
      const token = this.getToken();
      const list = await this.json(`/repos/${KR_REPO}/releases?per_page=30`, token);
      if (!Array.isArray(list)) throw new Error('GitHub sendte et svar, der ikke kunne læses');
      const pick = pickRelease(installable(list), this.channel());
      if (!pick) {
        st.release = null;
        st.message = this.channel() === 'stable' && installable(list).some((r) => !r.draft && r.prerelease)
          ? 'Der er ingen stabil udgave med kildepakke på GitHub endnu (kun beta)' : 'Der er ingen udgaver med kildepakke på GitHub endnu';
      } else {
        const r = pick.release;
        st.release = { version: pick.version, tag: r.tag_name, prerelease: !!r.prerelease, published: String(r.published_at || '').slice(0, 10), url: r.html_url || null };
        const c = cmpVersion(pick.version, this.version);
        st.message = c > 0 ? `${pick.version} er klar` : c === 0 ? `Kontrolrum ${this.version} er den nyeste` : `Kontrolrum ${this.version} er nyere end ${pick.version} på GitHub`;
      }
      st.error = null;
      this.fails = 0;
    } catch (e) {
      st.error = e.message || String(e);
      this.fails++;
      delay = e.wait || Math.max(BACKOFF[Math.min(this.fails, BACKOFF.length) - 1], (e.retryAt || 0) - this.now());
      this.log(`fejl: ${st.error}`);
    }
    this.plan(delay);
    return this.status();
  }

  /** The HMAC key shared with the host helper (made on first use, 0600). */
  key() {
    const f = path.join(this.dir, 'request.key');
    try {
      if (!fs.lstatSync(f).isSymbolicLink()) {
        const k = fs.readFileSync(f, 'ascii').trim();
        if (/^[0-9a-f]{64}$/.test(k)) return k;
      }
    } catch { /* made below */ }
    fs.mkdirSync(this.dir, { recursive: true });
    const k = crypto.randomBytes(32).toString('hex');
    this.writeAtomic('request.key', `${k}\n`, 0o600);
    return k;
  }

  writeAtomic(name, text, mode) {
    const tmp = path.join(this.dir, `.${name}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    const fd = fs.openSync(tmp, 'wx', mode);
    try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, path.join(this.dir, name));
  }

  /**
   * "Opdatér": a request for exactly the release Kontrolrum showed as ready (`tag`). Never an older or the same version.
   * Returns the request (without the key).
   */
  request(tag, actor) {
    const rel = this.st.release;
    if (!rel) throw new Error('Søg efter en ny version først');
    if (String(tag) !== rel.tag) throw new Error(`Kun ${rel.tag} kan installeres lige nu`);
    if (cmpVersion(rel.version, this.version) <= 0) throw new Error(`${rel.tag} er ikke nyere end ${this.version}, som kører`);
    if (!/^v\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(rel.tag)) throw new Error('Ugyldig version');
    const job = this.job();
    if (job?.state === 'koerer') throw new Error(`Værtshjælperen er i gang med ${job.tag}`);
    fs.mkdirSync(this.dir, { recursive: true });
    const req = { v: 1, tag: rel.tag, requested_by: cleanActor(actor), ts: Math.floor(this.now() / 1000), nonce: crypto.randomBytes(16).toString('hex') };
    req.sig = crypto.createHmac('sha256', this.key()).update(signText(req)).digest('hex');
    this.writeAtomic('request.json', `${JSON.stringify(req)}\n`, 0o644);
    this.log(`anmodning om ${rel.tag} fra ${req.requested_by}`);
    this.emit('change');
    return { tag: req.tag, requested_by: req.requested_by, ts: req.ts };
  }

  /** Withdraws a request the helper has not picked up yet. */
  cancel() {
    try { fs.rmSync(path.join(this.dir, 'request.json'), { force: true }); } catch { /* gone */ }
    this.emit('change');
  }

  async json(p, token) {
    let res;
    try {
      res = await this.fetch(`${this.api}${p}`, {
        headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'Kontrolrum' },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      throw new Error(`Kan ikke nå GitHub (${e.cause?.code || e.cause?.message || e.message})`);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      // A rejected token (deleted or expired) on a public repo: the same call without it still works.
      if (token && res.status === 401) {
        try { return await this.json(p, ''); } catch { throw Object.assign(new Error('GitHub afviser tokenen (udløbet eller forkert) – gem en ny under Indstillinger → Opdateringer'), { wait: HOUR }); }
      }
      if (!token && [401, 403, 404].includes(res.status) && res.headers.get('x-ratelimit-remaining') !== '0') throw Object.assign(new Error(`Kontrolrum har ingen GitHub-token, og ${KR_REPO} er ikke offentligt (eller findes ikke). Gem en token under Indstillinger → Opdateringer – den skal kunne læse ${KR_REPO}.`), { wait: HOUR });
      if (res.status === 401) throw Object.assign(new Error('GitHub afviser tokenen (udløbet eller forkert) – gem en ny under Indstillinger → Opdateringer'), { wait: HOUR });
      if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
        const at = Number(res.headers.get('x-ratelimit-reset')) * 1000;
        throw Object.assign(new Error('GitHub har sat en grænse for kald'), { retryAt: Number.isFinite(at) ? at + 60_000 : 0 });
      }
      if (res.status === 403 || res.status === 404) throw Object.assign(new Error(`GitHub-tokenen kan ikke se ${KR_REPO}`), { wait: HOUR });
      throw new Error(`GitHub svarede ${res.status}`);
    }
    try { return await res.json(); } catch { throw new Error('GitHub sendte et svar, der ikke kunne læses'); }
  }
}
