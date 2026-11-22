// Cloudflare: read-only status of the account's tunnels and zones, polled every 5 min with a read-only API token
// (Tunnel/Zone/Analytics/Health Checks Read). The rows go to Sundhed (server/health.js), which turns red and new yellow
// into Hændelser and the menu badge – never phone notifications. Replaces Cloudflare's own "Tunnel health alert" mail.
// The token and account id live in secrets.json (_cloudflare) and never reach the browser; they are handed over once
// as data/cloudflare.json ({ "accountId": "…", "token": "…" }), which is read and deleted at startup.
// A non-green state has to hold for two polls (≥ 5 min) before it counts, so short blips stay quiet.
import fs from 'node:fs';
import * as store from './store.js';

const API = 'https://api.cloudflare.com/client/v4';
const IMPORT_FILE = 'cloudflare.json';
const CONFIG_EVERY = 60 * 60_000; // tunnel ingress (host names) changes rarely
const SLACK = 30_000; // poll jitter allowed on the hold time
const ORDER = { critical: 0, warning: 1, unknown: 2, good: 3 };
const worst = (...l) => l.filter(Boolean).sort((a, b) => ORDER[a] - ORDER[b])[0] || 'good';
const pct = (x) => `${x.toFixed(x < 10 ? 1 : 0).replace('.', ',')} %`;
const hhmm = (t) => new Date(t).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit', timeZone: process.env.TZ || 'Europe/Copenhagen' });
const STATUS_DA = { healthy: 'sund', degraded: 'degraderet', down: 'nede', inactive: 'inaktiv' };

export const CF_DEFAULTS = { pollMin: 5, holdMin: 5, holdPolls: 2, minConnections: 4, ignore: [], ignoreHosts: [], errorRate: { warnPct: 5, critPct: 25, minErrors: 20 } };

// Active connections: the ones not waiting for a reconnect.
export const activeConns = (t) => (t.connections || []).filter((c) => !c.is_pending_reconnect);

// green = healthy with all connections; yellow = degraded or too few connections; red = down/inactive.
export function tunnelLevel(t, minConnections = 4) {
  const n = activeConns(t).length;
  if (t.status === 'down' || t.status === 'inactive') return 'critical';
  if (t.status === 'degraded' || n < minConnections) return 'warning';
  return t.status === 'healthy' ? 'good' : 'warning';
}

// Hold: the shown level only follows a non-green raw level once it has been seen in `polls` polls spanning `ms`.
// Green is taken at once. The first observation is taken as is (the state was already like that when we started).
export function hold(prev, raw, now, { polls = 2, ms = 5 * 60_000 } = {}) {
  if (!prev) return { level: raw, lc: now, bad: raw === 'good' ? null : { since: now, n: polls } };
  const s = { ...prev };
  if (raw === 'good') { s.bad = null; if (s.level !== 'good') { s.level = 'good'; s.lc = now; } return s; }
  s.bad = prev.bad ? { since: prev.bad.since, n: prev.bad.n + 1 } : { since: now, n: 1 };
  if (s.bad.n >= polls && now - s.bad.since >= ms - SLACK && s.level !== raw) { s.level = raw; s.lc = now; }
  return s;
}

// 5xx share per zone from GraphQL rows ({count, dimensions:{clientRequestHTTPHost[, edgeResponseStatus]}}).
export function errorRate(all, errs, skipHosts = new Set()) {
  const keep = (r) => !skipHosts.has(String(r.dimensions?.clientRequestHTTPHost || '').toLowerCase());
  const total = all.filter(keep).reduce((a, r) => a + (r.count || 0), 0);
  const hosts = {};
  for (const r of errs.filter(keep)) {
    const h = r.dimensions?.clientRequestHTTPHost || '?';
    hosts[h] ||= { host: h, n: 0, codes: new Set() };
    hosts[h].n += r.count || 0; hosts[h].codes.add(r.dimensions?.edgeResponseStatus);
  }
  const errors = Object.values(hosts).reduce((a, h) => a + h.n, 0);
  return { total, errors, pct: total ? (errors / total) * 100 : 0, hosts: Object.values(hosts).sort((a, b) => b.n - a.n).map((h) => ({ host: h.host, n: h.n, codes: [...h.codes].filter(Boolean).sort() })) };
}

export function rateLevel(r, { warnPct = 5, critPct = 25, minErrors = 20 } = {}) {
  if (!r || r.errors < minErrors) return 'good';
  return r.pct >= critPct ? 'critical' : r.pct >= warnPct ? 'warning' : 'good';
}

export class Cloudflare {
  constructor(ctx) {
    this.ctx = ctx; // { getSettings, getSecrets, saveSecrets, fetch? }
    this.fetch = ctx.fetch || ((...a) => globalThis.fetch(...a));
    this.data = null; // last poll
    this.holds = {}; // key -> hold state
    this.configs = {}; // tunnel id -> { at, hosts: [] }
    this.busy = false;
    this.importToken();
    if (ctx.timers !== false) {
      setTimeout(() => this.poll().catch(() => {}), 30_000);
      this.timer = setInterval(() => this.poll().catch((e) => console.error('[cloudflare]', e.message)), this.cfg.pollMin * 60_000);
    }
  }
  get cfg() { const c = this.ctx.getSettings().cloudflare || {}; return { ...CF_DEFAULTS, ...c, errorRate: { ...CF_DEFAULTS.errorRate, ...(c.errorRate || {}) } }; }
  get secret() { return this.ctx.getSecrets()._cloudflare || null; }

  importToken() {
    const f = store.file(IMPORT_FILE);
    if (!fs.existsSync(f)) return;
    try {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (typeof j.token === 'string' && j.token.length > 20 && typeof j.accountId === 'string' && /^[0-9a-f]{32}$/i.test(j.accountId)) {
        this.ctx.getSecrets()._cloudflare = { accountId: j.accountId, token: j.token.trim(), at: Date.now() };
        this.ctx.saveSecrets();
        console.log('[cloudflare] token importeret');
      } else console.error('[cloudflare] token-import: forventede { accountId, token }');
    } catch (e) { console.error('[cloudflare] token-import fejlede:', e.message); }
    try { fs.rmSync(f, { force: true }); } catch { /* read-only */ }
  }

  async api(path, init = {}) {
    const r = await this.fetch(`${API}${path}`, { ...init, headers: { authorization: `Bearer ${this.secret.token}`, 'content-type': 'application/json', ...(init.headers || {}) }, signal: AbortSignal.timeout(20_000) });
    let j = null; try { j = await r.json(); } catch { /* not json */ }
    if (r.status === 401 || r.status === 403) throw new Error(`token afvist (HTTP ${r.status})`);
    if (!r.ok || !j || j.success === false || j.errors?.length && !j.data) throw new Error(j?.errors?.[0]?.message || `HTTP ${r.status}`);
    return j;
  }
  async list(path) {
    const out = [];
    for (let page = 1; page <= 10; page++) {
      const j = await this.api(`${path}${path.includes('?') ? '&' : '?'}per_page=50&page=${page}`);
      out.push(...(j.result || []));
      if (!j.result_info || page >= (j.result_info.total_pages || 1)) break;
    }
    return out;
  }
  ignored(t) { const l = (this.cfg.ignore || []).map((x) => String(x).toLowerCase()); return l.includes(String(t.name).toLowerCase()) || l.includes(String(t.id).toLowerCase()); }

  async poll() {
    if (!this.secret || this.busy) return this.data;
    this.busy = true;
    const now = Date.now(); const cfg = this.cfg; const acc = this.secret.accountId;
    const d = { at: now, tunnels: null, zones: null, rate: null, checks: null, errors: [] };
    try {
      try { d.tunnels = await this.list(`/accounts/${acc}/cfd_tunnel?is_deleted=false`); } catch (e) { d.errors.push(`tunneler: ${e.message}`); }
      for (const t of d.tunnels || []) {
        const c = this.configs[t.id];
        if (c && now - c.at < CONFIG_EVERY) continue;
        try {
          const j = await this.api(`/accounts/${acc}/cfd_tunnel/${t.id}/configurations`);
          this.configs[t.id] = { at: now, hosts: (j.result?.config?.ingress || []).map((i) => i.hostname).filter(Boolean) };
        } catch { this.configs[t.id] = { at: now, hosts: c?.hosts || [] }; }
      }
      try { d.zones = await this.list('/zones'); } catch (e) { d.errors.push(`zoner: ${e.message}`); }
      if (d.zones?.length) {
        const skip = new Set([...(cfg.ignoreHosts || []), ...(d.tunnels || []).filter((t) => this.ignored(t)).flatMap((t) => this.configs[t.id]?.hosts || [])].map((h) => String(h).toLowerCase()));
        try { d.rate = await this.rates(d.zones, now, skip); } catch (e) { d.rateError = e.message; }
        d.checks = [];
        for (const z of d.zones) {
          try { d.checks.push(...(await this.list(`/zones/${z.id}/healthchecks`)).map((h) => ({ zone: z.name, name: h.name, status: h.status, reason: h.failure_reason }))); } catch { /* not allowed / none */ }
        }
      }
      // Raw levels → held levels.
      const H = { polls: cfg.holdPolls, ms: cfg.holdMin * 60_000 };
      const apiRaw = d.errors.length ? 'warning' : 'good';
      this.holds.api = hold(this.holds.api, apiRaw, now, H);
      for (const t of d.tunnels || []) this.holds[`t:${t.id}`] = hold(this.holds[`t:${t.id}`], tunnelLevel(t, cfg.minConnections), now, H);
      if (d.zones) this.holds.zones = hold(this.holds.zones, this.zonesRaw(d), now, H);
      // Keep the last good lists when a read fails, so the rows can still say what was seen last.
      if (!d.tunnels && this.data?.tunnels) { d.tunnels = this.data.tunnels; d.tunnelsStale = this.data.tunnelsStale || this.data.at; }
      if (!d.zones && this.data?.zones) { d.zones = this.data.zones; d.rate = this.data.rate; d.checks = this.data.checks; d.zonesStale = this.data.zonesStale || this.data.at; }
      const sum = `${(d.tunnels || []).filter((t) => !this.ignored(t)).map((t) => `${t.name}=${t.status}/${activeConns(t).length}`).join(', ')} | zoner ${(d.zones || []).map((z) => `${z.name}=${z.status}`).join(', ')}${d.rate ? ` | 5xx ${pct(d.rate.pct)}` : ''}${d.errors.length ? ` | fejl: ${d.errors.join('; ')}` : ''}`;
      if (sum.replace(/5xx [^|]+/, '') !== this.lastSum) { this.lastSum = sum.replace(/5xx [^|]+/, ''); console.log(`[cloudflare] ${sum}`); }
      this.data = d;
      return d;
    } finally { this.busy = false; }
  }

  async rates(zones, now, skip) {
    const q = `query($z:[String!],$f:Time!,$t:Time!){viewer{zones(filter:{zoneTag_in:$z}){zoneTag
      all:httpRequestsAdaptiveGroups(limit:500,filter:{datetime_geq:$f,datetime_lt:$t}){count dimensions{clientRequestHTTPHost}}
      err:httpRequestsAdaptiveGroups(limit:500,filter:{datetime_geq:$f,datetime_lt:$t,edgeResponseStatus_geq:500,edgeResponseStatus_lt:600}){count dimensions{clientRequestHTTPHost edgeResponseStatus}}}}}`;
    const j = await this.api('/graphql', { method: 'POST', body: JSON.stringify({ query: q, variables: { z: zones.map((z) => z.id), f: new Date(now - 3600e3).toISOString(), t: new Date(now).toISOString() } }) });
    if (j.errors?.length) throw new Error(j.errors[0].message);
    const per = (j.data?.viewer?.zones || []).map((z) => ({ zone: zones.find((x) => x.id === z.zoneTag)?.name || z.zoneTag, ...errorRate(z.all || [], z.err || [], skip) }));
    const total = per.reduce((a, z) => a + z.total, 0); const errors = per.reduce((a, z) => a + z.errors, 0);
    return { zones: per, total, errors, pct: total ? (errors / total) * 100 : 0 };
  }

  zonesRaw(d) {
    const zl = d.zones.some((z) => z.status !== 'active' || z.paused) ? 'critical' : 'good';
    const rl = worst(...(d.rate?.zones || []).map((z) => rateLevel(z, this.cfg.errorRate)));
    const cl = (d.checks || []).some((c) => c.status === 'unhealthy') ? 'warning' : 'good';
    return worst(zl, rl, cl);
  }

  // Rows for Sundhed. Before the first poll (or without a token) one "unknown" row says why.
  rows() {
    const S = this.secret; const d = this.data; const cfg = this.cfg;
    const L = (href, label) => ({ href, label });
    if (!S) return [{ id: 'cf-zones', name: 'Cloudflare', level: 'unknown', text: 'ikke sat op – læg et læse-token i data/cloudflare.json', links: [L('https://dash.cloudflare.com/profile/api-tokens', 'API-tokens')] }];
    if (!d) return [{ id: 'cf-zones', name: 'Cloudflare', level: 'unknown', text: 'første tjek er ikke kørt endnu' }];
    const acc = S.accountId;
    const apiBad = this.holds.api?.level !== 'good';
    const rows = [];
    for (const t of (d.tunnels || []).filter((x) => !this.ignored(x))) {
      const h = this.holds[`t:${t.id}`] || { level: 'unknown' };
      const raw = tunnelLevel(t, cfg.minConnections); const n = activeConns(t).length;
      const colos = [...new Set(activeConns(t).map((c) => c.colo_name).filter(Boolean))].sort();
      const ver = [...new Set(activeConns(t).map((c) => c.client_version).filter(Boolean))];
      const st = STATUS_DA[t.status] || t.status;
      let text = t.status === 'down' || t.status === 'inactive' ? `${st}${t.conns_inactive_at ? ` siden ${hhmm(Date.parse(t.conns_inactive_at))}` : ''} · ingen forbindelser` : `${st} · ${n < cfg.minConnections ? `${n} af ${cfg.minConnections}` : n} forbindelser`;
      if (raw !== 'good' && h.level === 'good') text = `blink: ${text} (tæller først efter ${cfg.holdMin} min)`;
      let level = h.level;
      if (d.tunnelsStale && apiBad) { level = 'unknown'; text = `kan ikke læse Cloudflare – sidst set ${text}`; }
      rows.push({
        id: `cf-t-${t.id}`, name: `Tunnel ${t.name}`, level, text,
        detail: [colos.length ? `datacentre: ${colos.join(', ')}` : '', ver.length ? `cloudflared ${ver.join(', ')}` : '', this.configs[t.id]?.hosts?.length ? `værter: ${this.configs[t.id].hosts.join(', ')}` : ''].filter(Boolean).join(' · '),
        since: h.lc || null,
        links: [L(`https://one.dash.cloudflare.com/${acc}/networks/tunnels/cfd_tunnel/${t.id}/edit?tab=overview`, 'Tunnelen i Cloudflare')],
      });
    }
    // Zones + 5xx + health checks; this row also carries "can't read Cloudflare", so it has a way back to green.
    const zh = this.holds.zones || { level: 'unknown' };
    const parts = []; const det = [];
    if (apiBad) parts.push(`kan ikke læse Cloudflare: ${d.errors.join('; ') || 'ukendt fejl'}`);
    else if (d.errors.length) parts.push(`blink: ${d.errors.join('; ')} (tæller først efter ${cfg.holdMin} min)`);
    if (d.zones) {
      const off = d.zones.filter((z) => z.status !== 'active' || z.paused);
      parts.push(off.length ? `zone ${off.map((z) => `${z.name} ${z.paused ? 'sat på pause' : z.status}`).join(', ')}` : `${d.zones.length === 1 ? `zonen ${d.zones[0].name}` : `${d.zones.length} zoner`} aktiv${d.zones.length === 1 ? '' : 'e'}`);
      if (d.rate) {
        parts.push(`5xx ${pct(d.rate.pct)} sidste time (${d.rate.errors} af ${d.rate.total})`);
        const top = d.rate.zones.flatMap((z) => z.hosts).sort((a, b) => b.n - a.n).slice(0, 5);
        if (top.length) det.push(`5xx: ${top.map((x) => `${x.host} ${x.n} (${x.codes.join('/')})`).join(', ')}`);
      } else if (d.rateError) det.push(`fejlrate kan ikke læses: ${d.rateError}`);
      if (d.checks?.length) { const bad = d.checks.filter((c) => c.status === 'unhealthy'); parts.push(bad.length ? `health check fejler: ${bad.map((c) => c.name).join(', ')}` : `${d.checks.length} health checks ok`); }
      if ((d.tunnels || []).some((t) => this.ignored(t))) det.push(`skjult: ${(d.tunnels || []).filter((t) => this.ignored(t)).map((t) => t.name).join(', ')} (og dens værter i fejlraten)`);
    }
    det.push(`tjekket ${hhmm(d.at)}, hvert ${cfg.pollMin}. min`);
    rows.push({
      id: 'cf-zones', name: 'Zoner og fejlrate', level: apiBad ? worst('warning', zh.level === 'unknown' ? null : zh.level) : zh.level, text: parts.join(' · '), detail: det.join(' · '), since: zh.lc || null,
      links: [L(`https://dash.cloudflare.com/${acc}/${d.zones?.[0]?.name || ''}/analytics/traffic`, 'Trafik i Cloudflare'), L(`https://dash.cloudflare.com/${acc}/notifications`, 'Cloudflare-notifikationer')],
    });
    return rows;
  }
}
