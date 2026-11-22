// GitHub repo: latest release, CI, issues. Answers AND failures are remembered, so a repo that fails (private without a
// token, renamed, rate-limited) is not asked again at every poll. Without a token the calls count against the anonymous
// quota of the whole house (60/h per public IP). Unraid plugins use that same quota to fetch drivers at boot, so the
// last calls of the hour are never used here: anonymous repos are asked one at a time, and only when two more calls
// leave the reserve alone (GitHub's own count, read from /rate_limit – which is free – before every repo).
import { request } from '../http.js';
import { dkDate, num } from './util.js';

const API = 'https://api.github.com';
const TOKEN_TTL = 5 * 60_000;
const ANON_TTL = 60 * 60_000; // two calls per repo per hour
const SHORT_TTL = 5 * 60_000; // failures worth asking again soon (network, 5xx, quota)
const ANON_RESERVE = 20; // anonymous calls of the hour left to everything else on the network
const ANON_DOWN = 60_000; // after a network failure the other anonymous repos are not kept waiting for their own timeout
const LIMIT_MSG = 'GitHub-grænse nået – prøver igen senere';

const hash = (t) => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
// A real limit, not every 403: a token without access to a repo also answers 403.
const limited = (r) => r.status === 429 || (r.status === 403 && (r.headers?.['x-ratelimit-remaining'] === '0' || r.headers?.['retry-after'] != null));

export function makeGithub(req = request, now = () => Date.now()) {
  const cache = new Map(); // key -> { at, ttl, data?, error?, last? }; last = the newest good answer, kept through failures
  const inflight = new Map(); // key -> the fetch that is running, shared by services with the same repo
  const anon = { left: null, reset: 0, blockedUntil: 0, downUntil: 0, downMsg: '', queue: Promise.resolve() };

  const block = (r) => {
    const wait = Number(r?.headers?.['retry-after']);
    anon.blockedUntil = Number.isFinite(wait) && wait > 0 ? now() + Math.max(60, wait) * 1000 : anon.reset > now() ? anon.reset : now() + ANON_TTL;
  };
  const note = (r) => { // GitHub's own count of the anonymous quota
    const left = Number(r.headers?.['x-ratelimit-remaining'] ?? NaN);
    const reset = Number(r.headers?.['x-ratelimit-reset'] ?? NaN) * 1000;
    if (Number.isFinite(left)) { anon.left = left; if (reset > now()) anon.reset = reset; }
    if (limited(r)) block(r);
  };
  // True when two more anonymous calls (repo + releases) leave the reserve alone.
  async function anonBudget() {
    if (now() < anon.blockedUntil) return false;
    // Asked before every repo: it costs nothing, and others on the network use the same quota in the meantime.
    const r = await req(`${API}/rate_limit`, { headers: { accept: 'application/vnd.github+json' } });
    if (r.error) throw new Error(r.error);
    if (limited(r)) { block(r); return false; }
    const rate = r.json?.resources?.core || r.json?.rate;
    if (!r.ok || !rate) throw new Error(`GitHub svarede ${r.status}`);
    anon.left = Number(rate.remaining); anon.reset = Number(rate.reset) * 1000;
    if (!(anon.left - 2 >= ANON_RESERVE)) { block(); return false; }
    return true;
  }

  async function load(repo, token, key) {
    const hit = cache.get(key);
    const last = hit?.data ?? hit?.last;
    const ttl = token ? TOKEN_TTL : ANON_TTL;
    const fail = (msg, { stale = false, ttl: t = ttl } = {}) => {
      cache.set(key, { at: now(), ttl: t, error: msg, last, data: stale ? last : undefined });
      if (stale && last) return last;
      throw new Error(msg);
    };
    const down = (msg) => { if (!token) { anon.downUntil = now() + ANON_DOWN; anon.downMsg = msg; } return fail(msg, { ttl: SHORT_TTL }); };
    if (!token) {
      if (now() < anon.downUntil) return fail(anon.downMsg, { ttl: SHORT_TTL });
      let room;
      try { room = await anonBudget(); } catch (e) { return down(e.message); }
      if (!room) { if (last) return last; throw new Error(LIMIT_MSG); } // not remembered: asked again right after GitHub's reset
    }
    // A renamed or transferred repo answers 301 with the new address, so redirects are followed.
    const h = { followRedirects: 3, headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}) } };
    let name = repo;
    const api = async (p) => { const r = await req(`${API}/repos/${name}${p}`, h); if (!token && !r.error) note(r); return r; };
    const r = await api('');
    if (r.error) return down(r.error);
    if (limited(r)) return fail(LIMIT_MSG, { stale: true, ttl: SHORT_TTL });
    if (r.status === 404) return fail(token ? 'Repo ikke fundet – tokenen har ikke adgang (sæt en GitHub-token på tjenesten under API-adgang)' : 'Privat repo – kræver GitHub-token (Indstillinger → Opdateringer)');
    if (!r.ok) return fail(`GitHub svarede ${r.status}`, { ttl: SHORT_TTL });
    const info = r.json;
    name = info.full_name || repo;
    const moved = name.toLowerCase() !== repo.toLowerCase();
    // Two calls per repo (plus CI with a token): the newest releases give both latest and stable.
    const [rels, runs] = await Promise.all([
      api('/releases?per_page=10'),
      token ? api('/actions/runs?per_page=1') : Promise.resolve(null),
    ]);
    if (limited(rels)) return fail(LIMIT_MSG, { stale: true, ttl: SHORT_TTL });
    // A failed second call must not be remembered as "no release".
    if (rels.error || rels.status >= 500) return fail(rels.error || `GitHub svarede ${rels.status}`, { stale: true, ttl: SHORT_TTL });
    const list = rels.ok ? rels.json.filter((x) => !x.draft) : [];
    const stable = list.find((x) => !x.prerelease) || null;
    const latest = list[0] || stable; // newest incl. beta/prerelease
    const run = runs?.ok ? runs.json.workflow_runs?.[0] : null;
    const CI_DA = { success: 'grøn', failure: 'fejlet', action_required: 'afventer godkendelse', cancelled: 'annulleret', skipped: 'sprunget over', timed_out: 'timeout', startup_failure: 'kunne ikke starte' };
    const ci = run ? (run.status !== 'completed' ? 'kører' : CI_DA[run.conclusion] || run.conclusion) : null;
    const data = {
      version: latest?.tag_name,
      metrics: [
        { label: latest?.prerelease ? 'Seneste beta' : 'Seneste', value: latest?.tag_name || 'ingen release' },
        ...(stable && latest && stable.tag_name !== latest.tag_name ? [{ label: 'Stabil', value: stable.tag_name }] : latest ? [{ label: 'Udgivet', value: dkDate(latest.published_at) }] : []),
        ...(ci ? [{ label: 'CI', value: ci, state: run.conclusion === 'failure' || run.conclusion === 'startup_failure' ? 'critical' : undefined }] : []),
        { label: 'Issues', value: num(info.open_issues_count) },
      ],
      info: [
        { label: 'Repo', value: name },
        ...(moved ? [{ label: 'Omdøbt fra', value: `${repo} – ret URL'en` }] : []),
        { label: 'Synlighed', value: info.private ? 'privat' : 'offentlig' },
        { label: 'Sidst pushet', value: dkDate(info.pushed_at) },
        ...(info.archived ? [{ label: 'Status', value: 'arkiveret' }] : []),
      ],
      lists: [{
        title: 'Seneste releases',
        items: list.slice(0, 5).map((x) => ({ title: x.name || x.tag_name, sub: x.prerelease ? 'prerelease' : '', meta: dkDate(x.published_at) })),
      }],
    };
    cache.set(key, { at: now(), ttl, data, last: data });
    return data;
  }

  return {
    id: 'github',
    label: 'GitHub',
    // A token of its own for a private repo the shared token (Indstillinger → Opdateringer) does not cover.
    fields: [{ key: 'token', label: 'GitHub-token (valgfri)', secret: true,
      hint: 'Til et privat repo: en fine-grained token med Contents = Read-only til netop det repo. Uden den bruges den fælles token fra Indstillinger → Opdateringer.' }],
    options: true,
    async fetch({ base, options = {}, globals = {}, secrets = {} }) {
      const repo = options.repo || (String(base).match(/github\.com\/([^/]+\/[^/#?]+)/) || [])[1];
      if (!repo) throw new Error('Ukendt repo – angiv "repo" (fx MRDonnii/navn)');
      const token = (typeof secrets.token === 'string' && secrets.token.trim()) || globals.githubToken;
      const key = `${token ? `t${hash(String(token))}` : 'a'}:${repo}`; // a new or corrected token asks again at once
      const fresh = () => { const hit = cache.get(key); return hit && now() - hit.at < hit.ttl ? hit : null; };
      const answer = (hit) => { if (hit.data) return hit.data; throw new Error(hit.error); };
      const hit = fresh();
      if (hit) return answer(hit);
      if (inflight.has(key)) return inflight.get(key);
      let run;
      if (token) run = load(repo, token, key);
      else { // anonymous: one repo at a time, so the quota left is known before the next call
        run = anon.queue.then(() => { const again = fresh(); return again ? answer(again) : load(repo, token, key); });
        anon.queue = run.catch(() => {});
      }
      const done = run.finally(() => inflight.delete(key));
      inflight.set(key, done);
      return done;
    },
  };
}

export const github = makeGithub();
