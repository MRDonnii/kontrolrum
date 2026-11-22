// ruTorrent via its httprpc plugin. Uses the service's auto-login (HTTP Basic) credentials.
import { request, joinUrl } from '../http.js';
import { bytes, num } from './util.js';

// Column order of httprpc "list" mode (ruTorrent 3.x/4.x).
const C = { state: 3, name: 4, size: 5, done: 8, upTotal: 9, ratio: 10, up: 11, down: 12, label: 14, left: 19, active: 28 };

export const rutorrent = {
  id: 'rutorrent',
  label: 'ruTorrent',
  fields: [],
  usesLogin: true,
  async fetch({ base, secrets }) {
    if (!secrets.loginUser || !secrets.loginPass) throw new Error('Udfyld "Automatisk login" for at hente torrent-tal');
    const r = await request(joinUrl(base, 'plugins/httprpc/action.php'), {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${secrets.loginUser}:${secrets.loginPass}`).toString('base64'),
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'mode=list',
      timeout: 15000,
      maxBytes: 20_000_000,
    });
    if (r.error) throw new Error(r.error);
    if (r.status === 401) throw new Error('Login afvist');
    if (!r.ok || !r.json?.t) throw new Error(`httprpc svarede ${r.status ?? ''} – er pluginnet slået til?`);
    const list = Object.values(r.json.t);
    const n = (x, i) => Number(x[i]) || 0;
    const down = list.reduce((s, x) => s + n(x, C.down), 0);
    const up = list.reduce((s, x) => s + n(x, C.up), 0);
    const downloading = list.filter((x) => n(x, C.left) > 0 && x[C.state] === '1');
    const seeding = list.filter((x) => n(x, C.left) === 0 && x[C.state] === '1');
    const totalUp = list.reduce((s, x) => s + n(x, C.upTotal), 0);
    const totalSize = list.reduce((s, x) => s + n(x, C.size), 0);
    return {
      metrics: [
        { label: 'Torrents', value: num(list.length) },
        { label: 'Henter', value: downloading.length },
        { label: '↓', value: `${bytes(down)}/s` },
        { label: '↑', value: `${bytes(up)}/s` },
      ],
      info: [
        { label: 'Seeder', value: `${seeding.length}` },
        { label: 'Samlet størrelse', value: bytes(totalSize) },
        { label: 'Uploadet i alt', value: bytes(totalUp) },
      ],
      lists: [
        {
          title: 'Henter nu',
          items: downloading.sort((a, b) => n(b, C.down) - n(a, C.down)).slice(0, 12).map((x) => ({
            title: x[C.name],
            sub: `${bytes(n(x, C.down))}/s · ${bytes(n(x, C.left))} tilbage${x[C.label] ? ` · ${decodeURIComponent(x[C.label])}` : ''}`,
            progress: n(x, C.size) ? n(x, C.done) / n(x, C.size) : undefined,
          })),
        },
        {
          title: 'Uploader mest lige nu',
          items: [...list].filter((x) => n(x, C.up) > 0).sort((a, b) => n(b, C.up) - n(a, C.up)).slice(0, 8)
            .map((x) => ({ title: x[C.name], meta: `${bytes(n(x, C.up))}/s`, sub: `ratio ${num(n(x, C.ratio) / 1000, 2)}` })),
        },
      ],
    };
  },
};
