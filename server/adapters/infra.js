// Infrastructure: Glances, Ollama, go2rtc, Immich, AdGuard Home, OctoPrint, Music Assistant, remote Home Assistant.
import { getJson, joinUrl, request } from '../http.js';
import { bytes, duration, num } from './util.js';

export const glances = {
  id: 'glances',
  label: 'Glances',
  fields: [],
  async fetch({ base }) {
    let v = 4;
    let q = await getJson(joinUrl(base, 'api/4/quicklook')).catch(() => null);
    if (!q) { v = 3; q = await getJson(joinUrl(base, 'api/3/quicklook')); }
    const [uptime, sensors, load] = await Promise.all([
      getJson(joinUrl(base, `api/${v}/uptime`)).catch(() => null),
      getJson(joinUrl(base, `api/${v}/sensors`)).catch(() => []),
      getJson(joinUrl(base, `api/${v}/load`)).catch(() => null),
    ]);
    const temps = (sensors || []).filter((s) => s.type === 'temperature_core' && typeof s.value === 'number');
    const pkg = temps.find((s) => /package/i.test(s.label)) || temps.sort((a, b) => b.value - a.value)[0];
    const pct = (x) => ({ value: num(x, 0), unit: '%', state: x > 90 ? 'critical' : x > 75 ? 'warning' : undefined, gauge: x / 100 });
    return {
      version: `API v${v}`,
      metrics: [
        { label: 'CPU', ...pct(q.cpu) },
        { label: 'RAM', ...pct(q.mem) },
        ...(load ? [{ label: 'Load 1m', value: num(load.min1, 2) }] : []),
        ...(pkg ? [{ label: 'Temp', value: num(pkg.value, 0), unit: '°C', state: pkg.value >= (pkg.warning || 80) ? 'warning' : undefined }] : []),
        ...(uptime ? [{ label: 'Oppe', value: String(uptime).replace(' days,', ' d').replace(' day,', ' d').split('.')[0] }] : []),
      ],
      info: q.cpu_name ? [{ label: 'CPU', value: q.cpu_name }] : [],
    };
  },
};

export const ollama = {
  id: 'ollama',
  label: 'Ollama',
  fields: [],
  async fetch({ base }) {
    const [ver, tags, ps] = await Promise.all([
      getJson(joinUrl(base, 'api/version')),
      getJson(joinUrl(base, 'api/tags')).catch(() => ({ models: [] })),
      getJson(joinUrl(base, 'api/ps')).catch(() => ({ models: [] })),
    ]);
    return {
      version: ver?.version,
      metrics: [
        { label: 'Modeller', value: tags.models?.length ?? 0 },
        { label: 'Indlæst', value: ps.models?.length ?? 0 },
        { label: 'VRAM brugt', value: bytes((ps.models || []).reduce((s, m) => s + (m.size_vram || 0), 0)) },
      ],
      lists: [
        { title: 'Indlæst i hukommelsen', items: (ps.models || []).map((m) => ({ title: m.name, sub: bytes(m.size_vram) + ' VRAM' })) },
        { title: 'Installerede modeller', items: (tags.models || []).map((m) => ({ title: m.name, sub: bytes(m.size) })) },
      ],
    };
  },
};

export const go2rtc = {
  id: 'go2rtc',
  label: 'go2rtc',
  fields: [],
  imageTtl: 15_000, // camera frames go stale fast
  image: ({ base, ref }) => (/^[\w.-]+$/.test(ref) ? { url: joinUrl(base, `api/frame.jpeg?src=${encodeURIComponent(ref)}`) } : null),
  async fetch({ base }) {
    // Never return producer URLs: they carry camera credentials/tokens.
    const streams = await getJson(joinUrl(base, 'api/streams'));
    const names = Object.keys(streams || {});
    const main = names.filter((n) => !/_sub$/i.test(n));
    const watching = names.filter((n) => (streams[n].consumers || []).length > 0);
    return {
      metrics: [
        { label: 'Kameraer', value: main.length },
        { label: 'Streams', value: names.length },
        { label: 'Ses nu', value: watching.length },
      ],
      lists: [{ title: 'Aktive streams', items: watching.map((n) => ({ title: n.replace(/_/g, ' '), sub: `${streams[n].consumers.length} seer(e)` })) }],
      // Prefer the low-res substream for snapshots.
      gallery: { title: 'Kameraer', live: true, wide: true, items: main.map((n) => ({ title: n.replace(/_/g, ' '), img: names.includes(`${n}_sub`) ? `${n}_sub` : n })) },
    };
  },
};

export const immich = {
  id: 'immich',
  label: 'Immich',
  fields: [{ key: 'apiKey', label: 'API-nøgle', secret: true, hint: 'Kontoindstillinger → API-nøgler (admin-nøgle giver også statistik)' }],
  imageTtl: 24 * 3600_000, // thumbnails never change
  image: ({ base, secrets, ref }) => (secrets.apiKey && /^[0-9a-f-]{36}$/i.test(ref)
    ? { url: joinUrl(base, `api/assets/${ref}/thumbnail?size=thumbnail`), headers: { 'x-api-key': secrets.apiKey } }
    : null),
  async fetch({ base, secrets }) {
    const v = await getJson(joinUrl(base, 'api/server/version'));
    const out = { version: `${v.major}.${v.minor}.${v.patch}`, metrics: [], galleries: [] };
    if (!secrets.apiKey) return out;
    const h = { headers: { 'x-api-key': secrets.apiKey } };
    const [stats, mine, recent, memories] = await Promise.all([
      getJson(joinUrl(base, 'api/server/statistics'), h).catch(() => null),
      getJson(joinUrl(base, 'api/assets/statistics'), h).catch(() => null),
      getJson(joinUrl(base, 'api/search/metadata'), { ...h, method: 'POST', body: { size: 18, order: 'desc', type: 'IMAGE' } }).catch(() => null),
      getJson(joinUrl(base, 'api/memories'), { ...h, maxBytes: 25_000_000, timeout: 30000 }).catch(() => []),
    ]);
    out.metrics.push(
      { label: 'Billeder', value: num(stats?.photos ?? mine?.images) },
      { label: 'Videoer', value: num(stats?.videos ?? mine?.videos) },
      // External libraries count as 0 B, so only show usage when Immich actually reports some.
      ...(stats?.usage ? [{ label: 'Forbrug', value: bytes(stats.usage) }] : []),
    );
    const now = Date.now(); const year = new Date().getFullYear();
    const today = (memories || []).filter((m) => (!m.showAt || new Date(m.showAt) <= now) && (!m.hideAt || new Date(m.hideAt) >= now));
    const mem = today.flatMap((m) => (m.assets || []).slice(0, 6).map((a) => ({ title: m.data?.year ? `${year - m.data.year} år siden` : 'Minde', sub: dateDk(a.fileCreatedAt), img: a.id }))).slice(0, 18);
    if (mem.length) { out.galleries.push({ title: 'Minder i dag', square: true, items: mem }); out.metrics.push({ label: 'Minder i dag', value: mem.length }); }
    out.galleries.push({ title: 'Seneste billeder', square: true, items: (recent?.assets?.items || []).map((a) => ({ title: dateDk(a.fileCreatedAt), sub: a.exifInfo?.city || '', img: a.id })) });
    out.gallery = out.galleries[0];
    return out;
  },
};

function dateDk(iso) {
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleDateString('da-DK', { day: 'numeric', month: 'short', year: 'numeric' });
}

export const adguard = {
  id: 'adguard',
  label: 'AdGuard Home',
  fields: [
    { key: 'username', label: 'Brugernavn', secret: false },
    { key: 'password', label: 'Adgangskode', secret: true },
  ],
  async fetch({ base, secrets }) {
    // Falls back to the auto-login credentials (same AdGuard user).
    const user = secrets.username || secrets.loginUser, pass = secrets.password || secrets.loginPass;
    if (!user || !pass) throw new Error('Mangler login');
    const h = { headers: { Authorization: 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64') } };
    const [st, stats] = await Promise.all([
      getJson(joinUrl(base, 'control/status'), h),
      getJson(joinUrl(base, 'control/stats'), h),
    ]);
    const ratio = stats.num_dns_queries ? (stats.num_blocked_filtering / stats.num_dns_queries) * 100 : 0;
    return {
      version: st.version,
      metrics: [
        { label: 'Beskyttelse', value: st.protection_enabled ? 'til' : 'fra', state: st.protection_enabled ? 'good' : 'critical' },
        { label: 'Forespørgsler', value: num(stats.num_dns_queries) },
        { label: 'Blokeret', value: num(ratio, 1), unit: '%' },
        { label: 'Svartid', value: num(stats.avg_processing_time * 1000, 1), unit: 'ms' },
      ],
      lists: [{
        title: 'Mest blokerede',
        items: (stats.top_blocked_domains || []).slice(0, 8).map((o) => { const [d, c] = Object.entries(o)[0]; return { title: d, meta: num(c) }; }),
      }],
    };
  },
};

// AdGuard Buddy: combined stats for all AdGuard instances it manages (its own API needs no login).
export const adguardbuddy = {
  id: 'adguardbuddy',
  label: 'AdGuard Buddy',
  fields: [],
  async fetch({ base }) {
    const [st, sync] = await Promise.all([
      getJson(joinUrl(base, 'api/statistics/combined'), { timeout: 15000, maxBytes: 8_000_000 }),
      getJson(joinUrl(base, 'api/auto-sync-config')).catch(() => null),
    ]);
    const ratio = st.dns_queries ? (st.num_blocked_filtering / st.dns_queries) * 100 : 0;
    const top = (arr, n) => (arr || []).slice(0, n).map((o) => { const [k, v] = Object.entries(o)[0]; return { title: k, meta: num(v) }; });
    return {
      metrics: [
        { label: 'Forespørgsler', value: num(st.dns_queries) },
        { label: 'Blokeret', value: num(ratio, 1), unit: '%' },
        { label: 'Svartid', value: num((st.avg_processing_time || 0) * 1000, 1), unit: 'ms' },
        { label: 'Auto-synk', value: sync?.config?.enabled ? (sync.isPaused ? 'pause' : 'til') : 'fra' },
      ],
      lists: [
        { title: 'Mest blokerede', items: top(st.top_blocked_domains, 8) },
        { title: 'Flest forespørgsler (klienter)', items: top(st.top_clients, 8) },
        { title: 'Upstream svartid', items: (st.top_upstreams_avg_time || []).map((o) => { const [k, v] = Object.entries(o)[0]; return { title: k, meta: `${num(v * 1000, 1)} ms` }; }) },
      ],
    };
  },
};

export const octoprint = {
  id: 'octoprint',
  label: 'OctoPrint',
  fields: [{ key: 'apiKey', label: 'API-nøgle', secret: true }],
  async fetch({ base, secrets }) {
    if (!secrets.apiKey) throw new Error('Mangler API-nøgle');
    const h = { headers: { 'X-Api-Key': secrets.apiKey } };
    const [job, printer] = await Promise.all([
      getJson(joinUrl(base, 'api/job'), h),
      getJson(joinUrl(base, 'api/printer'), h).catch(() => null),
    ]);
    const t = printer?.temperature || {};
    return {
      metrics: [
        { label: 'Status', value: job.state },
        { label: 'Fremdrift', value: job.progress?.completion != null ? num(job.progress.completion, 0) : '–', unit: '%' },
        { label: 'Tilbage', value: duration(job.progress?.printTimeLeft) || '–' },
        ...(t.tool0 ? [{ label: 'Dyse', value: num(t.tool0.actual, 0), unit: '°C' }] : []),
        ...(t.bed ? [{ label: 'Bed', value: num(t.bed.actual, 0), unit: '°C' }] : []),
      ],
      info: job.job?.file?.name ? [{ label: 'Fil', value: job.job.file.name }] : [],
    };
  },
};

export const musicassistant = {
  id: 'musicassistant',
  label: 'Music Assistant',
  fields: [{ key: 'token', label: 'Adgangstoken til Music Assistant (direkte forbindelse)', secret: true,
    hint: 'Lav det i Music Assistant: klik på din bruger i menuen → Profile → Long-lived access tokens → Create new token. Tokenet vises kun én gang. Uden token går musikken gennem Home Assistant.' }],
  async fetch({ base, globals }) {
    const i = await getJson(joinUrl(base, 'info'));
    const mass = globals?.mass;
    const MASS = { connected: ['forbundet', 'good'], connecting: ['forbinder', 'warning'], refused: ['token afvist', 'critical'], unreachable: ['ingen forbindelse', 'critical'], off: ['ikke sat op', undefined] };
    return {
      version: i.server_version,
      metrics: [
        { label: 'Status', value: i.status === 'running' ? 'kører' : i.status, state: i.status === 'running' ? 'good' : 'warning' },
        { label: 'Fjernadgang', value: i.has_remote_access ? 'ja' : 'nej' },
        ...(mass ? [{ label: 'Direkte forbindelse', value: (MASS[mass.state] || [mass.state])[0], state: (MASS[mass.state] || [])[1] }] : []),
      ],
      info: [{ label: 'Navn', value: i.name }],
    };
  },
};

// A second/remote Home Assistant (e.g. Mols) reached with a long-lived token.
export const homeassistant = {
  id: 'homeassistant',
  label: 'Home Assistant (fjern)',
  fields: [{ key: 'token', label: 'Long-lived token', secret: true, hint: 'Profil → Sikkerhed → Long-lived access tokens' }],
  async fetch({ base, secrets }) {
    if (!secrets.token) throw new Error('Mangler token');
    const h = { headers: { Authorization: `Bearer ${secrets.token}` } };
    const cfg = await getJson(joinUrl(base, 'api/config'), h);
    const tpl = await request(joinUrl(base, 'api/template'), {
      ...h,
      method: 'POST',
      body: { template: "{{ states.light|selectattr('state','eq','on')|list|count }}|{{ states|selectattr('state','eq','unavailable')|list|count }}|{{ states.update|selectattr('state','eq','on')|list|count }}" },
    });
    const [lights, unavail, updates] = (tpl.text || '').split('|').map((x) => parseInt(x, 10));
    return {
      version: cfg.version,
      metrics: [
        { label: 'Lys tændt', value: lights ?? '–' },
        { label: 'Utilgængelige', value: unavail ?? '–', state: unavail > 20 ? 'warning' : undefined },
        { label: 'Opdateringer', value: updates ?? '–', state: updates > 0 ? 'warning' : undefined },
      ],
      info: [{ label: 'Lokation', value: cfg.location_name }],
    };
  },
};
