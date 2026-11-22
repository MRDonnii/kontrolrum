// Kiosk Warden's "Fjernstyring" page frames noVNC from another port on the kiosk (http://<this host>:6080/). Inside Kontrolrum
// "this host" is Kontrolrum, and through the tunnel only port 443 exists, so the page would stay black. noVNC is therefore
// served through the app's own auto-login port under a path of its own, websocket included: same origin, and only for those
// who were let in with the stored login (the proxy never comes here without it).
export const NOVNC_PREFIX = '/__kr_novnc/';
const DEFAULT_PORT = 6080;
const ports = new Map(); // service id -> the noVNC port its page asked for (Kiosk Warden's setting KIOSK_NOVNC_PORT)

export function novncRoute(svc, url) {
  if (!String(url).startsWith(NOVNC_PREFIX)) return null;
  const u = new URL(svc.url);
  u.port = String(ports.get(svc.id) || DEFAULT_PORT);
  return { svc: { id: `${svc.id}-novnc`, name: `${svc.name} · noVNC`, url: `${u.origin}/` }, url: `/${String(url).slice(NOVNC_PREFIX.length)}` };
}

// The page's vncUrl() → the path above. Another Warden version without this function is passed on unchanged.
export function rewriteVncPage(html, svc) {
  return String(html).replace(/function vncUrl\(\) \{[\s\S]*?const port = (\d+);[\s\S]*?\n\s*\}/, (m, port) => {
    const n = Number(port);
    if (n >= 1 && n <= 65535) ports.set(svc.id, n);
    return `function vncUrl() {
    const secure = location.protocol === 'https:';
    const port = location.port || (secure ? '443' : '80');
    return '${NOVNC_PREFIX}vnc.html?autoconnect=true&resize=scale&reconnect=true&host=' + encodeURIComponent(location.hostname) + '&port=' + port + '&encrypt=' + (secure ? '1' : '0') + '&path=${NOVNC_PREFIX.slice(1)}websockify&_=' + Date.now() + '#password=' + encodeURIComponent(vncPassword);
  }`;
  });
}
