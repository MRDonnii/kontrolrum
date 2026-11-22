// Media stack: Plex, Tautulli, Jellyfin, Overseerr/Jellyseerr, Ombi.
import { getJson, joinUrl, request } from '../http.js';
import { num } from './util.js';

// Shelves show each title once: "Senest tilføjet" lists every new season/episode on its own (The Wire ×5), so the
// adapters fetch more and keep the first (newest) entry per series/film, with "N sæsoner" when several seasons came in.
export const SHELF = 10;
export function uniqTitles(items, keyOf, n = SHELF) {
  const by = new Map(); const out = [];
  for (const it of items) {
    const k = keyOf(it);
    if (k == null || k === '') { out.push({ it, ss: new Set() }); continue; }
    const had = by.get(k);
    if (had) { if (it._season != null) had.ss.add(it._season); continue; }
    const v = { it, ss: new Set(it._season != null ? [it._season] : []) };
    by.set(k, v); out.push(v);
  }
  return out.slice(0, n).map(({ it, ss }) => {
    const { _season, ...rest } = it;
    return ss.size > 1 ? { ...rest, sub: `${ss.size} sæsoner` } : rest;
  });
}

export const plex = {
  id: 'plex',
  label: 'Plex',
  image: ({ base, secrets, ref }) => (secrets.token && ref.startsWith('/')
    ? { url: joinUrl(base, `photo/:/transcode?width=300&height=450&minSize=1&upscale=1&url=${encodeURIComponent(ref)}`), headers: { 'X-Plex-Token': secrets.token } }
    : null),
  fields: [{ key: 'token', label: 'X-Plex-Token', secret: true, hint: 'Valgfri – uden token vises kun version' }],
  async fetch({ base, secrets }) {
    const h = { headers: secrets.token ? { 'X-Plex-Token': secrets.token } : {} };
    const ident = await getJson(joinUrl(base, 'identity'), h);
    const out = { version: ident?.MediaContainer?.version, metrics: [], lists: [] };
    if (!secrets.token) {
      out.metrics.push({ label: 'Token', value: 'mangler', state: 'warning' });
      return out;
    }
    const [sessions, sections, recent] = await Promise.all([
      getJson(joinUrl(base, 'status/sessions'), h).catch(() => null),
      getJson(joinUrl(base, 'library/sections'), h).catch(() => null),
      getJson(joinUrl(base, 'library/recentlyAdded?X-Plex-Container-Start=0&X-Plex-Container-Size=50'), h).catch(() => null),
    ]);
    const meta = sessions?.MediaContainer?.Metadata || [];
    out.metrics.push({ label: 'Afspiller', value: sessions?.MediaContainer?.size ?? 0 });
    out.metrics.push({ label: 'Biblioteker', value: sections?.MediaContainer?.size ?? '–' });
    out.now = meta.map((m) => ({
      title: m.grandparentTitle || m.title,
      sub: [m.grandparentTitle ? `S${m.parentIndex ?? '?'}E${m.index ?? '?'} · ${m.title}` : (m.year ? String(m.year) : ''), m.User?.title, m.Player?.title].filter(Boolean).join(' · '),
      img: m.grandparentThumb || m.parentThumb || m.thumb,
      progress: m.duration ? m.viewOffset / m.duration : undefined,
      paused: m.Player?.state === 'paused',
    }));
    out.gallery = { title: 'Senest tilføjet', items: uniqTitles((recent?.MediaContainer?.Metadata || []).map((m) => ({
      title: m.type === 'season' ? m.parentTitle : m.type === 'episode' ? (m.grandparentTitle || m.title) : m.title,
      sub: m.type === 'season' ? m.title : m.type === 'episode' ? `S${m.parentIndex ?? '?'}E${m.index ?? '?'}` : (m.year ? String(m.year) : ''),
      img: m.type === 'episode' ? (m.grandparentThumb || m.parentThumb || m.thumb) : (m.thumb || m.parentThumb),
      _season: m.type === 'season' ? m.index : m.type === 'episode' ? m.parentIndex : undefined,
      _key: m.type === 'season' ? `s:${m.parentRatingKey || m.parentTitle}` : m.type === 'episode' ? `s:${m.grandparentRatingKey || m.grandparentTitle}` : `m:${m.ratingKey || m.title}`,
    })), (x) => x._key).map(({ _key, ...x }) => x) };
    return out;
  },
  // "Hvad skal vi se": continue watching (on deck) + recently added.
  async watch({ base, secrets }) {
    if (!secrets.token) return { error: 'Mangler Plex-token' };
    const h = { headers: { 'X-Plex-Token': secrets.token } };
    const [deck, recent] = await Promise.all([
      getJson(joinUrl(base, 'library/onDeck?X-Plex-Container-Start=0&X-Plex-Container-Size=16'), h).catch(() => null),
      getJson(joinUrl(base, 'library/recentlyAdded?X-Plex-Container-Start=0&X-Plex-Container-Size=16'), h).catch(() => null),
    ]);
    const ep = (m) => (m.type === 'episode' ? `S${m.parentIndex ?? '?'}E${m.index ?? '?'} · ${m.title}` : (m.year ? String(m.year) : ''));
    return {
      continue: (deck?.MediaContainer?.Metadata || []).map((m) => ({ title: m.grandparentTitle || m.title, sub: ep(m), img: m.grandparentThumb || m.parentThumb || m.thumb, progress: m.duration && m.viewOffset ? m.viewOffset / m.duration : null })),
      fresh: (recent?.MediaContainer?.Metadata || []).map((m) => ({ title: m.type === 'season' ? m.parentTitle : m.title, sub: m.type === 'season' ? m.title : (m.year ? String(m.year) : ''), img: m.thumb || m.parentThumb })),
    };
  },
};

export const tautulli = {
  id: 'tautulli',
  label: 'Tautulli',
  image: ({ base, secrets, ref }) => (secrets.apiKey
    ? { url: joinUrl(base, `api/v2?apikey=${encodeURIComponent(secrets.apiKey)}&cmd=pms_image_proxy&img=${encodeURIComponent(ref)}&width=300&height=450&fallback=poster`) }
    : null),
  fields: [{ key: 'apiKey', label: 'API-nøgle', secret: true, hint: 'Settings → Web Interface → API key' }],
  async fetch({ base, secrets }) {
    if (!secrets.apiKey) throw new Error('Mangler API-nøgle');
    const url = (cmd) => joinUrl(base, `api/v2?apikey=${encodeURIComponent(secrets.apiKey)}&cmd=${cmd}`);
    const act = await getJson(url('get_activity'));
    const d = act?.response?.data || {};
    const [homeStats, recent] = await Promise.all([
      getJson(url('get_home_stats&time_range=7&stats_count=1')).catch(() => null),
      getJson(url('get_recently_added&count=40')).catch(() => null),
    ]);
    const top = (homeStats?.response?.data || []).find((s) => s.stat_id === 'top_users')?.rows?.[0];
    return {
      metrics: [
        { label: 'Streams', value: d.stream_count ?? 0 },
        { label: 'Transcode', value: d.stream_count_transcode ?? 0 },
        { label: 'Båndbredde', value: d.total_bandwidth != null ? `${num(d.total_bandwidth / 1000, 1)} Mbit/s` : '–' },
        ...(top ? [{ label: 'Top-bruger 7d', value: top.friendly_name || top.user }] : []),
      ],
      now: (d.sessions || []).map((s) => ({
        title: s.grandparent_title || s.title,
        sub: [s.grandparent_title ? `S${s.parent_media_index}E${s.media_index} · ${s.title}` : s.year, s.friendly_name, s.player, s.transcode_decision === 'transcode' ? 'transcode' : 'direct'].filter(Boolean).join(' · '),
        img: s.grandparent_thumb || s.parent_thumb || s.thumb,
        progress: s.progress_percent != null ? Number(s.progress_percent) / 100 : undefined,
        paused: s.state === 'paused',
      })),
      gallery: { title: 'Senest tilføjet', items: uniqTitles((recent?.response?.data?.recently_added || []).map((r) => ({
        title: r.grandparent_title || r.parent_title || r.title, sub: r.media_type === 'season' ? r.title : (r.year || ''), img: r.thumb || r.parent_thumb || r.grandparent_thumb,
        _season: r.media_type === 'season' ? Number(r.media_index) : r.media_type === 'episode' ? Number(r.parent_media_index) : undefined,
      })), (x) => String(x.title || '').toLowerCase()) },
    };
  },
};

// Jellyfin: API key if it works, else the stored Jellyfin login → access token (cached until it's rejected).
const JF_AUTH = 'MediaBrowser Client="Kontrolrum", Device="Kontrolrum", DeviceId="kontrolrum", Version="1.0"';
const jfTokens = new Map(); // base|user -> token
const jfHeaders = (base, secrets) => {
  const tok = secrets.loginUser && jfTokens.get(`${base}|${secrets.loginUser}`);
  return tok ? { Authorization: `${JF_AUTH}, Token="${tok}"` } : secrets.apiKey ? { 'X-Emby-Token': secrets.apiKey } : null;
};
async function jfLogin(base, secrets) {
  const r = await request(joinUrl(base, 'Users/AuthenticateByName'), { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: JF_AUTH }, body: JSON.stringify({ Username: secrets.loginUser, Pw: secrets.loginPass || '' }) });
  if (!r.ok) throw new Error(`Jellyfin-login afvist (HTTP ${r.status})`);
  jfTokens.set(`${base}|${secrets.loginUser}`, r.json?.AccessToken);
}

export const jellyfin = {
  id: 'jellyfin',
  label: 'Jellyfin',
  image: ({ base, secrets, ref }) => (/^[a-f0-9]{32}$/i.test(ref)
    ? { url: joinUrl(base, `Items/${ref}/Images/Primary?maxHeight=450&quality=85`), headers: jfHeaders(base, secrets) || {} }
    : null),
  fields: [{ key: 'apiKey', label: 'API-nøgle', secret: true, hint: 'Dashboard → API Keys (eller gem et Jellyfin-login nedenfor)' }],
  async fetch({ base, secrets }) {
    const info = await getJson(joinUrl(base, 'System/Info/Public'));
    const out = { version: info?.Version, metrics: [{ label: 'Server', value: info?.ServerName ?? '–' }], lists: [] };
    if (!secrets.apiKey && !secrets.loginUser) return out;
    // Check the credentials once; a rejected key/token falls back to (re)logging in.
    let users = jfHeaders(base, secrets) ? await getJson(joinUrl(base, 'Users'), { headers: jfHeaders(base, secrets) }).catch(() => null) : null;
    if (!users && secrets.loginUser) {
      await jfLogin(base, secrets);
      users = await getJson(joinUrl(base, 'Users'), { headers: jfHeaders(base, secrets) });
    }
    if (!users) throw new Error('API-nøglen blev afvist');
    const h = { headers: jfHeaders(base, secrets) };
    const uid = (users.find((u) => u.Policy?.IsAdministrator) || users[0])?.Id;
    const [sessions, counts, latest] = await Promise.all([
      getJson(joinUrl(base, 'Sessions?activeWithinSeconds=900'), h).catch(() => []),
      getJson(joinUrl(base, 'Items/Counts'), h).catch(() => null),
      uid ? getJson(joinUrl(base, `Users/${uid}/Items/Latest?Limit=16&IncludeItemTypes=Movie,Episode`), h).catch(() => []) : [],
    ]);
    const playing = sessions.filter((s) => s.NowPlayingItem);
    out.metrics.push({ label: 'Afspiller', value: playing.length });
    if (counts) {
      out.metrics.push({ label: 'Film', value: num(counts.MovieCount) });
      out.metrics.push({ label: 'Serier', value: num(counts.SeriesCount) });
      out.metrics.push({ label: 'Episoder', value: num(counts.EpisodeCount) });
    }
    out.now = playing.map((s) => {
      const it = s.NowPlayingItem;
      return {
        title: it.SeriesName || it.Name,
        sub: [it.SeriesName ? `S${it.ParentIndexNumber ?? '?'}E${it.IndexNumber ?? '?'} · ${it.Name}` : it.ProductionYear, s.UserName, s.Client].filter(Boolean).join(' · '),
        img: it.SeriesId || it.Id,
        progress: it.RunTimeTicks ? (s.PlayState?.PositionTicks || 0) / it.RunTimeTicks : undefined,
        paused: !!s.PlayState?.IsPaused,
      };
    });
    // Latest groups new episodes under their series; show the series poster.
    out.gallery = { title: 'Senest tilføjet', items: latest.map((x) => ({ title: x.SeriesName || x.Name, sub: x.SeriesName ? (x.ChildCount ? `${x.ChildCount} nye afsnit` : x.Name) : (x.ProductionYear || ''), img: x.SeriesId || x.Id })) };
    out.lists.push({ title: 'Aktive enheder', items: sessions.slice(0, 8).map((s) => ({ title: s.DeviceName || s.Client, sub: [s.UserName, s.Client].filter(Boolean).join(' · '), meta: s.NowPlayingItem ? 'afspiller' : '' })) });
    return out;
  },
};

// TMDB posters are public; Overseerr/Jellyseerr/Ombi give us poster paths.
const tmdbImage = ({ ref }) => (/^\/[\w.-]+\.(jpg|png)$/i.test(ref) ? { url: `https://image.tmdb.org/t/p/w185${ref}` }
  : /^https:\/\/image\.tmdb\.org\//.test(ref) ? { url: ref } : null);
const tmdbCache = new Map(); // "movie/123" -> { title, poster }

function seerr(id, label) {
  return {
    id,
    label,
    image: tmdbImage,
    fields: [{ key: 'apiKey', label: 'API-nøgle', secret: true, hint: 'Settings → General → API Key' }],
    async fetch({ base, secrets }) {
      const status = await getJson(joinUrl(base, 'api/v1/status'));
      const out = { version: status?.version, metrics: [], alerts: [] };
      if (status?.updateAvailable) out.alerts.push({ level: 'warning', text: 'Opdatering tilgængelig' });
      if (!secrets.apiKey) return out;
      const c = await getJson(joinUrl(base, 'api/v1/request/count'), { headers: { 'X-Api-Key': secrets.apiKey } });
      out.metrics.push(
        { label: 'Afventer', value: c.pending ?? 0, state: c.pending > 0 ? 'warning' : undefined },
        { label: 'Behandles', value: c.processing ?? 0 },
        { label: 'Tilgængelige', value: c.available ?? 0 },
        { label: 'I alt', value: c.total ?? 0 },
      );
      const h = { headers: { 'X-Api-Key': secrets.apiKey } };
      const reqs = await getJson(joinUrl(base, 'api/v1/request?take=40&skip=0&sort=added'), h).catch(() => null);
      // one request per title (the newest); a series' season requests are joined into its seasons list
      const byMedia = new Map();
      for (const r of reqs?.results || []) {
        const k = `${r.media?.mediaType}/${r.media?.tmdbId ?? r.id}`;
        const had = byMedia.get(k);
        if (!had) { byMedia.set(k, { ...r, seasons: [...(r.seasons || [])] }); continue; }
        for (const x of r.seasons || []) if (!had.seasons.some((y) => y.seasonNumber === x.seasonNumber)) had.seasons.push(x);
      }
      const uniq = [...byMedia.values()].slice(0, SHELF);
      for (const r of uniq) r.seasons.sort((a, b) => (a.seasonNumber ?? 0) - (b.seasonNumber ?? 0));
      const items = await Promise.all(uniq.map(async (r) => {
        const kind = r.media?.mediaType === 'tv' ? 'tv' : 'movie';
        const key = `${kind}/${r.media?.tmdbId}`;
        if (!tmdbCache.has(key) && r.media?.tmdbId) {
          const d = await getJson(joinUrl(base, `api/v1/${key}`), h).catch(() => null);
          if (d) tmdbCache.set(key, { title: d.title || d.name, poster: d.posterPath, year: String(d.releaseDate || d.firstAirDate || '').slice(0, 4) || undefined });
        }
        const m = tmdbCache.get(key) || {};
        const state = r.status === 1 ? 'afventer' : r.status === 3 ? 'afvist' : r.media?.status === 5 ? 'tilgængelig' : r.media?.status === 4 ? 'delvist' : 'behandles';
        // state/kind/year/by/date: added for /ny/ (SPEC D13) – title/sub/img/done stay as the classic page reads them
        const key2 = { afventer: 'pending', afvist: 'declined', tilgængelig: 'available', delvist: 'partial', behandles: 'processing' }[state];
        return { title: m.title || 'Ukendt', sub: `${state} · ${r.requestedBy?.displayName || ''}`, img: m.poster, done: r.media?.status === 5,
          state: key2, kind: kind === 'tv' ? 'serie' : 'film', year: m.year, by: r.requestedBy?.displayName || undefined, date: r.createdAt || undefined,
          // added for /ny/: the seasons of a series request, so per-season requests become one poster with "S1–S4"
          seasons: kind === 'tv' && r.seasons?.length ? r.seasons.map((x) => x.seasonNumber).filter((x) => x != null) : undefined };
      }));
      out.gallery = { title: 'Seneste ønsker', items };
      return out;
    },
  };
}
export const overseerr = seerr('overseerr', 'Overseerr');
export const jellyseerr = seerr('jellyseerr', 'Jellyseerr');

export const ombi = {
  id: 'ombi',
  label: 'Ombi',
  image: tmdbImage,
  fields: [{ key: 'apiKey', label: 'API-nøgle', secret: true, hint: 'Settings → Ombi → Api Key' }],
  async fetch({ base, secrets }) {
    const h = { headers: secrets.apiKey ? { ApiKey: secrets.apiKey } : {} };
    const st = await request(joinUrl(base, 'api/v1/Status'), h);
    if (st.error) throw new Error(st.error);
    // api:true marks the reachability figure (added for /ny/, which shows it only when the API does not answer – SPEC D13)
    const out = { metrics: [{ label: 'API', value: st.ok ? 'svarer' : `HTTP ${st.status}`, state: st.ok ? 'good' : 'warning', api: true }] };
    if (!secrets.apiKey) return out;
    const c = await getJson(joinUrl(base, 'api/v1/Request/count'), h).catch(() => null);
    if (c) {
      out.metrics.push(
        { label: 'Afventer', value: c.pending ?? c.Pending ?? 0 },
        { label: 'Godkendt', value: c.approved ?? c.Approved ?? 0 },
        { label: 'Tilgængelige', value: c.available ?? c.Available ?? 0 },
      );
    }
    const [mv, tv] = await Promise.all([
      getJson(joinUrl(base, 'api/v2/Requests/movie/20/0/requestedDate/desc'), h).catch(() => null),
      getJson(joinUrl(base, 'api/v2/Requests/tv/20/0/requestedDate/desc'), h).catch(() => null),
    ]);
    const all = [...(mv?.collection || []).map((x) => ({ ...x, kind: 'film' })), ...(tv?.collection || []).map((x) => ({ ...x, kind: 'serie' }))]
      .sort((a, b) => new Date(b.requestedDate || 0) - new Date(a.requestedDate || 0))
      .filter(function (x) { const k = `${x.kind}/${x.theMovieDbId || x.tvDbId || x.title || x.parentRequest?.title || x.id}`; if (this.has(k)) return false; this.add(k); return true; }, new Set())
      .slice(0, SHELF);
    if (all.length) {
      out.gallery = { title: 'Seneste ønsker', items: all.map((x) => ({
        title: x.title || x.parentRequest?.title, img: x.posterPath || x.parentRequest?.posterPath, done: !!x.available,
        sub: `${x.kind} · ${x.available ? 'tilgængelig' : x.denied ? 'afvist' : x.approved ? 'godkendt' : 'afventer'}`,
        // added for /ny/ (SPEC D13)
        state: x.available ? 'available' : x.denied ? 'declined' : x.approved ? 'processing' : 'pending', kind: x.kind,
        year: String(x.releaseDate || x.parentRequest?.releaseDate || '').slice(0, 4) || undefined,
        by: x.requestedUser?.userAlias || x.requestedUser?.userName || x.requestedByAlias || undefined, date: x.requestedDate || undefined,
      })) };
    }
    return out;
  },
};

// "Hvad skal vi se": resume + next up + latest, for the administrator user.
jellyfin.watch = async ({ base, secrets }) => {
  if (!secrets.apiKey && !secrets.loginUser) return { error: 'Mangler API-nøgle eller login' };
  let users = jfHeaders(base, secrets) ? await getJson(joinUrl(base, 'Users'), { headers: jfHeaders(base, secrets) }).catch(() => null) : null;
  if (!users && secrets.loginUser) { await jfLogin(base, secrets); users = await getJson(joinUrl(base, 'Users'), { headers: jfHeaders(base, secrets) }); }
  if (!users) return { error: 'Jellyfin afviste login' };
  const h = { headers: jfHeaders(base, secrets) };
  const uid = (users.find((u) => u.Policy?.IsAdministrator) || users[0])?.Id;
  const [resume, next, latest] = await Promise.all([
    getJson(joinUrl(base, `Users/${uid}/Items/Resume?Limit=16&MediaTypes=Video`), h).catch(() => null),
    getJson(joinUrl(base, `Shows/NextUp?UserId=${uid}&Limit=16`), h).catch(() => null),
    getJson(joinUrl(base, `Users/${uid}/Items/Latest?Limit=16&IncludeItemTypes=Movie,Episode`), h).catch(() => []),
  ]);
  const sub = (x) => (x.SeriesName ? `S${x.ParentIndexNumber ?? '?'}E${x.IndexNumber ?? '?'} · ${x.Name}` : (x.ProductionYear ? String(x.ProductionYear) : ''));
  return {
    continue: (resume?.Items || []).map((x) => ({ title: x.SeriesName || x.Name, sub: sub(x), img: x.SeriesId || x.Id, progress: x.UserData?.PlayedPercentage != null ? x.UserData.PlayedPercentage / 100 : null })),
    next: (next?.Items || []).map((x) => ({ title: x.SeriesName || x.Name, sub: sub(x), img: x.SeriesId || x.Id })),
    fresh: (latest || []).map((x) => ({ title: x.SeriesName || x.Name, sub: x.SeriesName ? (x.ChildCount ? `${x.ChildCount} nye afsnit` : x.Name) : (x.ProductionYear || ''), img: x.SeriesId || x.Id })),
  };
};
