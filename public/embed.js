// Apps shown inside Kontrolrum (the "embed" field). Small pure helpers, shared by app.js and the tests.

// Every app is "embed" unless switched off. At home it is framed through its own Kontrolrum port (8480–8519, the stored
// login added for those who may use it); an app without a port (on the internet) can't be framed and opens in a new tab.
// Through the Cloudflare tunnel (https://kontrolrum.example.com) only port 443 reaches Kontrolrum, so the ports can't be used.
export const viaPublicName = (loc = globalThis.location) => !!loc && !/^(\d{1,3}\.){3}\d{1,3}$|^localhost$|\.home$|\.local$/.test(loc.hostname);
// There every app on the home network has its own name instead (kr-<id>.example.com, server/apphost.js), reached via
// /api/open/<id>, which logs it in with a one-time ticket. Same site, so it can be shown in the iframe too.
// An app that follows X-Forwarded-Prefix (prefixOpen, FleetDeck) runs logged in under /open/<id>/ on Kontrolrum itself.
const prefixPath = (svc) => (svc.prefixOpen && svc.proxyPath) || '';
export const canEmbed = (svc, loc = globalThis.location) => !!(svc && svc.embed && svc.url && (viaPublicName(loc) ? (svc.hostOpen || prefixPath(svc)) : svc.openPort));
export const appOpenPath = (svc) => `/api/open/${encodeURIComponent(svc.id)}`;

// The iframe address: the app's auto-login port on the host this page was opened on (kontrolrum.local →
// kontrolrum.local:8488, 192.168.1.10:8470 → 192.168.1.10:8488). Same host = same site, so the Kontrolrum login cookie that
// lets the port in is sent from inside the iframe too (Safari blocks cookies only in cross-site iframes).
// embedQuery: an app with a lighter look inside a frame (WinStyring "embed=1": no top bar and menu) – only in the frame.
const withQuery = (path, q) => (q ? `${path}${path.includes('?') ? '&' : '?'}${q}` : path);
const appPath = (svc) => { try { const u = new URL(svc.url); return u.pathname + u.search; } catch { return '/'; } };
export const embedSrc = (svc, loc) => (viaPublicName(loc)
  ? !svc.hostOpen && prefixPath(svc) ? withQuery(prefixPath(svc), svc.embedQuery)
  : (svc.embedQuery ? `${appOpenPath(svc)}?next=${encodeURIComponent(withQuery(appPath(svc), svc.embedQuery))}` : appOpenPath(svc))
  : `${loc.protocol}//${loc.hostname}:${svc.openPort}${withQuery(svc.openUrl || '/', svc.embedQuery)}`);

// Deep link: #app/<id> (reload and back/forward keep the app open).
export const appHash = (id) => `#app/${encodeURIComponent(id)}`;
export function appFromHash(hash) {
  const m = String(hash || '').match(/^#?app\/([^/?#&=]+)\/?$/);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return null; }
}
