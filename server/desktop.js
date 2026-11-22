// Updates for the desktop app (github.com/MRDonnii/kontrolrum-desktop): GET /desktop/latest.json and GET /desktop/<file>
// from DATA_DIR/desktop/, filled from the desktop repo's GitHub releases (server/desktopsync.js) or by its
// tools/publish-desktop.sh – no Kontrolrum release needed.
// Only latest.json and the files it names are served; nothing else in the data dir is read (never secrets.json).
// latest.json needs a session. The app downloads with its own HTTP client (it can't read the webview's HttpOnly cookie),
// so each file in the answer carries a short-lived ticket (?t=, HMAC with a per-process key, 2 h) that stands in for
// the session for that one file. Like the rest of Kontrolrum the whole thing is LAN/VPN only (checked in index.js).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/;
const PLATFORM = /^[a-z0-9-]{1,40}$/;
export const TICKET_MS = 2 * 60 * 60_000;

export class Desktop {
  constructor(dir, { now = () => Date.now(), key = crypto.randomBytes(32) } = {}) {
    this.dir = dir;
    this.now = now;
    this.key = key;
  }

  /** latest.json, checked and cleaned (null when missing or broken). */
  latest() {
    let d;
    try { d = JSON.parse(fs.readFileSync(path.join(this.dir, 'latest.json'), 'utf8')); } catch { return null; }
    if (!d || typeof d !== 'object' || !/^\d+\.\d+\.\d+$/.test(String(d.version || '')) || !d.files || typeof d.files !== 'object') return null;
    const files = {};
    for (const [k, f] of Object.entries(d.files)) {
      if (!PLATFORM.test(k) || !f || !NAME.test(String(f.file || '')) || !/^[a-f0-9]{64}$/.test(String(f.sha256 || ''))) continue;
      files[k] = { file: String(f.file), sha256: String(f.sha256), size: Math.max(0, Number(f.size) || 0) };
    }
    return { version: d.version, notes: String(d.notes || '').slice(0, 2000), published: String(d.published || '').slice(0, 40), files };
  }

  ticket(file, exp = this.now() + TICKET_MS) {
    return `${exp}.${crypto.createHmac('sha256', this.key).update(`${file}|${exp}`).digest('base64url')}`;
  }

  validTicket(file, t) {
    const m = String(t || '').match(/^(\d{1,15})\.([A-Za-z0-9_-]{20,})$/);
    if (!m || Number(m[1]) < this.now()) return false;
    const want = Buffer.from(this.ticket(file, Number(m[1])).split('.')[1]);
    const got = Buffer.from(m[2]);
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  }

  /** latest.json as the app gets it: every file with a download address that works without the session. */
  forClient() {
    const l = this.latest();
    if (!l) return null;
    for (const f of Object.values(l.files)) f.url = `/desktop/${encodeURIComponent(f.file)}?t=${this.ticket(f.file)}`;
    return l;
  }

  /** The file, if latest.json names it and it really is a file directly in the folder (no symlink out of it). */
  fileFor(name) {
    const l = this.latest();
    if (!l || !NAME.test(name) || !Object.values(l.files).some((f) => f.file === name)) return null;
    try {
      const root = fs.realpathSync(this.dir);
      const real = fs.realpathSync(path.join(root, name));
      if (path.dirname(real) !== root) return null;
      const st = fs.statSync(real);
      return st.isFile() ? { path: real, size: st.size } : null;
    } catch { return null; }
  }
}

/** /desktop/… – `user` is the logged-in user (or null); `send` is index.js' send(). */
export function desktopRoute(req, res, p, url, user, desktop, send) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Kun GET', { allow: 'GET, HEAD' });
  if (p === '/desktop/latest.json') {
    if (!user) return send(res, 401, { error: 'Log ind i Kontrolrum først' });
    const l = desktop.forClient();
    return l ? send(res, 200, l) : send(res, 404, { error: 'Der er ikke lagt en skrivebordsapp op' });
  }
  const m = p.match(/^\/desktop\/([^/]+)$/);
  if (!m) return send(res, 404, 'Ikke fundet');
  let name;
  try { name = decodeURIComponent(m[1]); } catch { return send(res, 400, 'Ugyldigt navn'); }
  if (!user && !desktop.validTicket(name, url.searchParams.get('t'))) return send(res, 401, 'Log ind i Kontrolrum først');
  const f = desktop.fileFor(name);
  if (!f) return send(res, 404, 'Ikke fundet');
  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': String(f.size),
    'content-disposition': `attachment; filename="${name}"`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(f.path).on('error', () => res.destroy()).pipe(res);
}
