// Sonarr / Radarr (API v3). Same shape, different calendar/queue fields.
import { getJson, joinUrl } from '../http.js';
import { bytes, dkDate } from './util.js';

function arr(kind) {
  const isSonarr = kind === 'sonarr';
  return {
    id: kind,
    label: isSonarr ? 'Sonarr' : 'Radarr',
    fields: [{ key: 'apiKey', label: 'API-nøgle', secret: true, hint: 'Settings → General → API Key' }],
    // ref = "<id>" → the poster the app has cached for that series/movie.
    image: ({ base, secrets, ref }) => (secrets.apiKey && /^\d+$/.test(ref)
      ? { url: joinUrl(base, `api/v3/mediacover/${ref}/poster-250.jpg`), headers: { 'X-Api-Key': secrets.apiKey } }
      : null),
    async fetch({ base, secrets }) {
      if (!secrets.apiKey) throw new Error('Mangler API-nøgle');
      const h = { headers: { 'X-Api-Key': secrets.apiKey } };
      const api = (p) => joinUrl(base, `api/v3/${p}`);
      const start = new Date();
      const end = new Date(Date.now() + 30 * 86400e3);
      const [status, queue, missing, health, cal, disk, hist] = await Promise.all([
        getJson(api('system/status'), h),
        getJson(api(`queue?pageSize=8&${isSonarr ? 'includeSeries' : 'includeMovie'}=true`), h).catch(() => null),
        getJson(api('wanted/missing?pageSize=1'), h).catch(() => null),
        getJson(api('health'), h).catch(() => []),
        getJson(api(`calendar?start=${start.toISOString()}&end=${end.toISOString()}${isSonarr ? '&includeSeries=true' : ''}`), h).catch(() => []),
        getJson(api('diskspace'), h).catch(() => []),
        getJson(api(`history?pageSize=100&sortKey=date&sortDirection=descending&eventType=3&${isSonarr ? 'includeSeries=true&includeEpisode=true' : 'includeMovie=true'}`), { ...h, maxBytes: 8_000_000 }).catch(() => null),
      ]);
      // Recently imported, one entry per series/movie.
      const seen = new Set();
      const recent = (hist?.records || []).filter((r) => { const k = isSonarr ? r.seriesId : r.movieId; if (!k || seen.has(k)) return false; seen.add(k); return true; }).slice(0, 14)
        .map((r) => (isSonarr
          ? { title: r.series?.title || r.sourceTitle, sub: r.episode ? `S${String(r.episode.seasonNumber).padStart(2, '0')}E${String(r.episode.episodeNumber).padStart(2, '0')} · ${dkDate(r.date)}` : dkDate(r.date), img: String(r.seriesId), done: true }
          : { title: r.movie?.title || r.sourceTitle, sub: `${r.movie?.year || ''} · ${dkDate(r.date)}`, img: String(r.movieId), done: true }));
      const biggest = [...(disk || [])].sort((a, b) => b.totalSpace - a.totalSpace)[0];
      const warnings = (health || []).filter((x) => x.type === 'warning' || x.type === 'error');
      const posterId = (e) => String(isSonarr ? (e.seriesId ?? e.series?.id) : (e.id ?? e.movieId));
      const out = {
        version: status?.version,
        // the shelf shows each series once (its next episode), the 'Kommende' list below keeps every episode
        galleries: [{ title: 'Kommende', items: cal.filter(function (e) { const k = posterId(e); if (this.has(k)) return false; this.add(k); return true; }, new Set()).slice(0, 14).map((e) => isSonarr
          ? { title: e.series?.title ?? e.title, sub: `S${String(e.seasonNumber).padStart(2, '0')}E${String(e.episodeNumber).padStart(2, '0')} · ${dkDate(e.airDateUtc)}`, img: posterId(e), done: e.hasFile }
          : { title: e.title, sub: dkDate(e.digitalRelease || e.physicalRelease || e.inCinemas), img: posterId(e), done: e.hasFile }) },
          { title: 'Senest hentet', items: recent }].filter((g) => g.items.length),
        now: (queue?.records || []).slice(0, 3).map((r) => ({
          title: isSonarr ? (r.series?.title ?? r.title) : (r.movie?.title ?? r.title),
          sub: `Henter · ${r.timeleft ? r.timeleft + ' tilbage' : r.status}`,
          img: String(isSonarr ? (r.seriesId ?? r.series?.id) : (r.movieId ?? r.movie?.id)),
          progress: r.size ? 1 - r.sizeleft / r.size : undefined,
        })),
        metrics: [
          { label: 'I kø', value: queue?.totalRecords ?? 0 },
          { label: 'Mangler', value: missing?.totalRecords ?? '–', state: missing?.totalRecords > 0 ? 'warning' : undefined },
          { label: 'Næste 30 dage', value: cal.length },
          ...(biggest ? [{ label: 'Fri plads', value: bytes(biggest.freeSpace) }] : []),
        ],
        alerts: warnings.map((w) => ({ level: w.type === 'error' ? 'critical' : 'warning', text: w.message })),
        lists: [
          {
            title: 'Downloader nu',
            items: (queue?.records || []).map((r) => ({
              title: isSonarr ? `${r.series?.title ?? r.title}` : (r.movie?.title ?? r.title),
              sub: r.timeleft ? `${r.status} · ${r.timeleft} tilbage` : r.status,
              progress: r.size ? 1 - r.sizeleft / r.size : undefined,
            })),
          },
          {
            title: 'Kommende',
            items: cal.slice(0, 10).map((e) => isSonarr
              ? { title: e.series?.title ?? e.title, sub: `S${String(e.seasonNumber).padStart(2, '0')}E${String(e.episodeNumber).padStart(2, '0')} · ${e.title ?? ''}`, meta: dkDate(e.airDateUtc), done: e.hasFile }
              : { title: e.title, sub: e.year ? String(e.year) : '', meta: dkDate(e.digitalRelease || e.physicalRelease || e.inCinemas), done: e.hasFile }),
          },
        ],
      };
      out.gallery = out.galleries[0];
      return out;
    },
  };
}

export const sonarr = arr('sonarr');
export const radarr = arr('radarr');
