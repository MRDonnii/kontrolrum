// Music Assistant: is there a newer version than the one running? Unraid only looks for new images once a night (00:10) and
// the nightly is published around 04:40, so Home Assistant's update entity can lag almost a day behind. This asks the two
// sources directly: the running server for its version and GitHub's releases for the newest one on the channel the
// container follows (from its image tag). Detection only: nothing is installed from here and nobody's phone is told.
//
// Installing still goes through HA's update.install, and that needs Unraid's own check first: the entity's state is Unraid's
// cached digest comparison (GraphQL isUpdateAvailable reads /var/lib/docker/unraid-update-status.json). homeassistant.update_entity
// only re-reads that cache, so a "search now" button here would do nothing, which is why there is none.
import { EventEmitter } from 'node:events';
import { request } from './http.js';
import { musicassistant } from './adapters/infra.js';

// The nightly is published almost every day: it only counts in the badge once the installed build is this far behind.
export const NIGHTLY_BADGE_DAYS = 7;
export const CHECK_EVERY = 30 * 60_000;
const FIRST_CHECK = 20_000; // Home Assistant has had time to connect
const BACKOFF_MIN = 5 * 60_000;
const BACKOFF_MAX = 2 * 3600_000;
const RECHECK_AFTER_INSTALL = 90_000;
const ANON_RESERVE = 20; // anonymous GitHub calls of the hour left to everything else on the network (as server/adapters/github.js)
const DAY = 86_400_000;
const REPO = 'music-assistant/server';
const STATE_FILE = 'ma-update.json';
// Music Assistant's container update on the Unraid host (update.<server>_container_music_assistant_update)
export const MA_ENTITY = /^update\.(?:[a-z0-9_]+_)?container_music_assistant(_[a-z0-9]+)?_update$/;
export const MA_DIRECT_ID = 'music-assistant-direct';
// The container's image, as the Unraid integration reports it on the container's switch.
export const MA_IMAGE_TEMPLATE = "{{ states.switch | selectattr('attributes.image', 'defined') | selectattr('attributes.image', 'search', 'music-assistant/server') | map(attribute='attributes.image') | list | to_json }}";

const PHASE = { dev: 0, b: 1, rc: 2, final: 3 };

// 2.11.0, 2.11.0b9, 2.11.0rc1 and 2.11.0.dev2026111803 (PEP 440 order: dev < beta < rc < the release itself).
export function parseVersion(v) {
  const m = /^v?(\d+(?:\.\d+)*?)(?:(b|rc)(\d+)|\.dev(\d+))?$/i.exec(String(v ?? '').trim());
  if (!m) return null;
  const release = m[1].split('.').map(Number);
  const n = Number(m[3] ?? m[4] ?? 0);
  if (!Number.isSafeInteger(n) || release.some((x) => !Number.isSafeInteger(x))) return null;
  const phase = m[4] != null ? PHASE.dev : m[2] ? PHASE[m[2].toLowerCase()] : PHASE.final;
  return { release, phase, n };
}

// >0 when a is newer than b, null when either can't be read (and then nothing may be concluded from them).
export function compareVersions(a, b) {
  const x = parseVersion(a); const y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.release.length, y.release.length); i++) {
    const d = (x.release[i] || 0) - (y.release[i] || 0);
    if (d) return d;
  }
  return x.phase - y.phase || x.n - y.n;
}

// The channel an image follows; null for a pinned version or a tag we don't know, which never moves as far as we can tell.
export function channelOfImage(image) {
  const s = String(image || '').trim();
  if (!s || s.includes('@')) return null;
  const last = s.split('/').pop();
  const tag = last.includes(':') ? last.split(':').pop().toLowerCase() : 'latest';
  if (tag === 'nightly' || tag === 'dev') return 'nightly';
  if (tag === 'beta') return 'beta';
  if (tag === 'stable' || tag === 'latest') return 'stable';
  return null;
}

const inChannel = (tag, prerelease, channel) => {
  const v = parseVersion(tag);
  if (!v) return false;
  if (channel === 'nightly') return v.phase === PHASE.dev;
  if (channel === 'beta') return v.phase === PHASE.b || v.phase === PHASE.rc;
  return channel === 'stable' && v.phase === PHASE.final && !prerelease;
};

// The newest published release on a channel.
export function newestRelease(list, channel) {
  let best = null;
  for (const r of Array.isArray(list) ? list : []) {
    if (!r || r.draft || !inChannel(r.tag_name, !!r.prerelease, channel)) continue;
    if (!best || compareVersions(r.tag_name, best.tag_name) > 0) best = r;
  }
  return best && { version: best.tag_name, publishedAt: Date.parse(best.published_at) || null, url: `https://github.com/${REPO}/releases/tag/${encodeURIComponent(best.tag_name)}` };
}

// The day a .dev build was made, from its version number (2026111803 = 2026-11-18, build 03).
export function devBuildDay(version) {
  const m = /\.dev(\d{4})(\d{2})(\d{2})\d*$/i.exec(String(version ?? '').trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const c = new Date(t);
  return c.getUTCFullYear() === y && c.getUTCMonth() === mo - 1 && c.getUTCDate() === d ? t : null;
}

// Whole days the installed build is behind the newest one; null when that can't be known.
export function daysBehind(installed, latest, installedPublishedAt = null, latestPublishedAt = null) {
  const a = devBuildDay(installed); const b = devBuildDay(latest);
  if (a != null && b != null) return Math.max(0, Math.round((b - a) / DAY));
  if (installedPublishedAt && latestPublishedAt) return Math.max(0, Math.floor((latestPublishedAt - installedPublishedAt) / DAY));
  return null;
}

// The next time a daily "HH:MM" comes round, local time.
export function nextDailyAt(now, hhmm = '00:10') {
  const [h, m] = String(hhmm).split(':').map(Number);
  const d = new Date(now);
  d.setHours(h || 0, m || 0, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

export class MaUpdate extends EventEmitter {
  // getBase(): Music Assistant's address; getImage(): the container's image (null while unknown); getToken(): GitHub token, if any.
  constructor({ getBase, getImage, getToken = () => null, load = () => null, save = () => {}, req = request, api = 'https://api.github.com', now = () => Date.now() }) {
    super();
    Object.assign(this, { getBase, getImage, getToken, saveState: save, req, api, now });
    // What survives a restart: the last good answers, so a restart while GitHub is away doesn't lose them.
    this.s = { image: null, installed: null, installedPublishedAt: null, latest: null, latestChannel: null, checkedAt: null, ...(load(STATE_FILE) || {}) };
    this.error = null;
    this.fails = 0;
    this.blockedUntil = 0; // GitHub's rate limit
    this.cache = null; // { key, etag, list }: an unchanged list costs no quota
    this.timer = null;
    this.running = null;
  }

  start() { this.schedule(FIRST_CHECK); }
  stop() { clearTimeout(this.timer); this.timer = null; }

  schedule(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.check().catch(() => {}), ms);
    this.timer.unref?.();
  }

  // Soon after an install: the entry must not go on claiming an update that has just been installed.
  recheckSoon() { this.schedule(RECHECK_AFTER_INSTALL); }

  check() {
    if (!this.running) this.running = this.run().finally(() => { this.running = null; });
    return this.running;
  }

  async releases(useToken = true) {
    if (this.now() < this.blockedUntil) throw new Error('GitHub-grænse nået');
    const token = (useToken && this.getToken()) || null;
    const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}) };
    if (!token) {
      const q = await this.req(`${this.api}/rate_limit`, { headers }); // free, and others on the network use the same quota
      if (q.error) throw new Error(q.error);
      const rate = q.json?.resources?.core || q.json?.rate;
      if (q.ok && rate && Number(rate.remaining) <= ANON_RESERVE) {
        this.blockedUntil = Number(rate.reset) * 1000 || this.now() + 3600_000;
        throw new Error('GitHub-grænse nået');
      }
    }
    const key = token ? 'token' : 'anon';
    const cached = this.cache?.key === key ? this.cache : null;
    const r = await this.req(`${this.api}/repos/${REPO}/releases?per_page=60`, {
      headers: { ...headers, ...(cached?.etag ? { 'if-none-match': cached.etag } : {}) }, timeout: 15_000, maxBytes: 8_000_000, followRedirects: 3,
    });
    if (r.error) throw new Error(r.error);
    if (r.status === 304 && cached) return cached.list;
    if (r.status === 401 && token) return this.releases(false); // an expired token: the releases are public
    if (r.status === 429 || (r.status === 403 && (r.headers?.['x-ratelimit-remaining'] === '0' || r.headers?.['retry-after'] != null))) {
      const wait = Number(r.headers?.['retry-after']);
      const reset = Number(r.headers?.['x-ratelimit-reset']) * 1000;
      this.blockedUntil = wait > 0 ? this.now() + wait * 1000 : reset > this.now() ? reset : this.now() + 3600_000;
      throw new Error('GitHub-grænse nået');
    }
    if (!r.ok || !Array.isArray(r.json)) throw new Error(`GitHub svarede ${r.status}`);
    this.cache = { key, etag: r.headers?.etag || null, list: r.json };
    return r.json;
  }

  async run() {
    const problems = [];
    try {
      const image = await this.getImage();
      if (image) this.s.image = image;
      else if (!this.s.image) problems.push('kender ikke containerens image endnu');
    } catch (e) {
      if (!this.s.image) problems.push('kender ikke containerens image endnu');
    }
    const channel = channelOfImage(this.s.image);

    let installed = null;
    try {
      const base = this.getBase();
      if (!base) throw new Error('ingen Music Assistant-tjeneste');
      installed = (await musicassistant.fetch({ base })).version;
      if (!parseVersion(installed)) throw new Error('ukendt version');
    } catch (e) {
      installed = null;
      problems.push(`Music Assistant svarer ikke (${e.message})`);
    }

    let list = null;
    if (channel) {
      try { list = await this.releases(); } catch (e) { problems.push(`GitHub svarer ikke (${e.message})`); }
    }
    const newest = list ? newestRelease(list, channel) : null;
    if (list && !newest) problems.push('ingen udgivelser på kanalen');

    if (this.s.latestChannel !== channel) { this.s.latest = null; this.s.latestChannel = channel; }
    // Without the running version a newer release proves nothing (it may be the one being installed): the last result stands.
    if (installed) {
      if (installed !== this.s.installed) this.s.installedPublishedAt = null;
      this.s.installed = installed;
      if (newest) this.s.latest = newest;
      const own = list?.find((r) => r?.tag_name === installed);
      if (own) this.s.installedPublishedAt = Date.parse(own.published_at) || null;
    }
    if (installed && newest) this.s.checkedAt = this.now();

    this.error = problems.length ? problems.join(', ') : null;
    this.fails = problems.length ? this.fails + 1 : 0;
    try { this.saveState(STATE_FILE, this.s); } catch { /* the next check saves again */ }
    this.schedule(this.fails ? Math.min(BACKOFF_MIN * 2 ** (this.fails - 1), BACKOFF_MAX) : CHECK_EVERY);
    this.emit('change');
  }

  // What is known right now; known: false while there's nothing to compare.
  view() {
    const { image, installed, latest, latestChannel, checkedAt, installedPublishedAt } = this.s;
    const channel = channelOfImage(image);
    const base = { channel, image, checkedAt, error: this.error };
    if (!channel || !installed || !latest || latestChannel !== channel) return { ...base, known: false, available: false, counts: false };
    const cmp = compareVersions(latest.version, installed);
    if (cmp == null) return { ...base, known: false, available: false, counts: false };
    const available = cmp > 0;
    const behind = available ? daysBehind(installed, latest.version, installedPublishedAt, latest.publishedAt) : 0;
    const counts = available && (channel !== 'nightly' || (behind != null && behind >= NIGHTLY_BADGE_DAYS));
    return { ...base, known: true, available, counts, installed, latest: latest.version, url: latest.url, behindDays: behind };
  }
}

const hhmm = (t) => new Date(t).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' }).replace('.', ':');

// The update page's list with Music Assistant's direct check worked in: one entry, whatever HA's entity says.
export function mergeMaUpdate(items, view, { haReady = true, now = Date.now(), unraidCheck = '00:10', group = 'Unraid-containere' } = {}) {
  if (!view?.known) return items;
  const at = items.findIndex((x) => MA_ENTITY.test(x.id));
  const ha = at >= 0 ? items[at] : null;
  const ma = {
    channel: view.channel, checkedAt: view.checkedAt, error: view.error, behindDays: view.behindDays ?? null,
    rule: view.channel === 'nightly' ? `Dev-version: tæller først med efter ${NIGHTLY_BADGE_DAYS} dage` : null,
  };
  if (!view.available) {
    // HA reports a new image of the version already running: its own entry, but a nightly doesn't count before it is behind.
    if (!ha || view.channel !== 'nightly') return items;
    return items.map((x, i) => (i === at ? { ...x, name: 'Music Assistant', counts: false, ma } : x));
  }
  const versions = { name: 'Music Assistant', from: view.installed, to: view.latest, url: view.url, counts: view.counts };
  if (ha) return items.map((x, i) => (i === at ? { ...x, ...versions, ma } : x));
  const next = nextDailyAt(now, unraidCheck);
  const note = haReady
    ? `Kan først installeres, når Unraid selv har fundet den – næste tjek kl. ${hhmm(next)}`
    : 'Kan ikke installeres, mens Home Assistant ikke er forbundet';
  return [...items, {
    id: MA_DIRECT_ID, kind: 'unraid', group, ...versions, busy: false, pct: null,
    canInstall: false, backup: false, inAll: false, restarts: false, hacsModel: null, note, directOnly: true,
    ma: { ...ma, waitingForUnraid: haReady, nextUnraidCheckAt: haReady ? next : null },
  }];
}
