// Tiny stand-ins for the owner's Kiosk Warden (webui/server.py) and Dantherm web UI (gateway/controller_dashboard_server.py,
// webui_auth.py) for tests and local screenshots – never the real ones. They imitate what the auto-login proxy depends on:
// the login flows and answers, 5 misses in 5 minutes per address = lockout (429), CSRF tokens tied to the session, their framing
// headers, Warden's "Fjernstyring" page and a noVNC port with a websocket.
import http from 'node:http';
import crypto from 'node:crypto';

export const WARDEN = { user: 'admin', pass: 'warden-kode-1' };
export const DANTHERM = { user: 'anna', pass: 'dantherm-kode-1' };

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const stop = (server) => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); });
const token = () => crypto.randomBytes(18).toString('base64url');
const cookieOf = (req, name) => String(req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) || '';
const readBody = (req) => new Promise((resolve) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => resolve(Buffer.concat(c).toString())); });

function lockout() {
  const misses = new Map();
  return {
    blocked: (ip) => (misses.get(ip) || []).filter((t) => Date.now() - t < 300_000).length >= 5,
    miss: (ip) => misses.set(ip, [...(misses.get(ip) || []), Date.now()]),
    clear: () => misses.clear(),
  };
}

// ---------- Kiosk Warden ----------
export async function startFakeWarden() {
  const state = { logins: 0, failed: 0, sessions: new Set(), posts: [], lock: lockout(), novncPort: 0, sockets: new Set() };
  const csrfOf = (t) => crypto.createHash('sha256').update(`csrf:${t}`).digest('hex');
  const security = {
    'x-frame-options': 'SAMEORIGIN', 'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-src http: https:; connect-src 'self'",
  };
  const html = (res, status, body, t) => {
    const page = t ? body.replace('</head>', `<meta name="warden-csrf" content="${csrfOf(t)}">\n</head>`)
      .replace(/(<form method="post"[^>]*>)/g, `$1<input type="hidden" name="csrf_token" value="${csrfOf(t)}">`) : body;
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...security });
    res.end(page);
  };
  const redirect = (res, location, cookie) => { res.writeHead(303, { location, ...security, ...(cookie ? { 'set-cookie': cookie } : {}) }); res.end(); };
  const sessionCookie = (t, age) => `warden_session=${t}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}`;
  const loginPage = (error = '') => `<!doctype html><html lang="da"><head><title>Login</title></head><body><h1>Kiosk Warden login</h1><p>${error}</p><form method="post" action="/login"><input name="username"><input name="password" type="password"></form></body></html>`;
  const vncPage = `<!doctype html><html lang="da"><head><title>Fjernstyring</title></head><body><h1>Fjernstyring</h1>
<iframe id="vncframe" allowfullscreen></iframe>
<script>
  const vncPassword = "vnc-kode";
  function vncUrl() {
    const host = encodeURIComponent(location.hostname);
    const port = ${'${NOVNC}'};
    return 'http://' + host + ':' + port + '/vnc.html?autoconnect=true&resize=scale&reconnect=true&host=' + host + '&port=' + port + '&_=' + Date.now() + '#password=' + encodeURIComponent(vncPassword);
  }
  function reloadFrame() { document.getElementById('vncframe').src = vncUrl(); }
  reloadFrame();
</script></body></html>`;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const t = cookieOf(req, 'warden_session');
    const authed = state.sessions.has(t);
    if (req.method === 'GET') {
      if (url.pathname === '/login') return authed ? redirect(res, '/') : html(res, 200, loginPage());
      if (url.pathname === '/logout') return redirect(res, '/login', sessionCookie('', 0));
      if (!authed) return redirect(res, `/login?${new URLSearchParams({ next: req.url })}`);
      if (url.pathname === '/vnc') return html(res, 200, vncPage.replace('${NOVNC}', String(state.novncPort)), t);
      if (url.pathname === '/api/telemetry') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', ...security }); return res.end('{"cpu":3}'); }
      if (url.pathname === '/') return html(res, 200, '<!doctype html><html lang="da"><head><title>Kiosk Warden</title></head><body><h1>Kontrolpanel</h1><form method="post" action="/action"><button name="action" value="wake">Vågn</button></form></body></html>', t);
      res.writeHead(404); return res.end();
    }
    const raw = await readBody(req);
    const fields = new URLSearchParams(raw);
    if (url.pathname === '/login') {
      const ip = req.socket.remoteAddress;
      if (state.lock.blocked(ip)) return html(res, 429, loginPage('For mange loginforsøg. Prøv igen om lidt.'));
      if (fields.get('username') !== WARDEN.user || fields.get('password') !== WARDEN.pass) {
        state.failed++; state.lock.miss(ip);
        return html(res, 401, loginPage('Forkert brugernavn eller password.'));
      }
      state.logins++;
      const fresh = token(); state.sessions.add(fresh);
      const age = fields.get('remember') === 'true' ? 2592000 : 28800;
      return redirect(res, fields.get('next') || '/', sessionCookie(fresh, age));
    }
    if (!authed) return redirect(res, `/login?${new URLSearchParams({ next: url.pathname })}`);
    const supplied = fields.get('csrf_token') || req.headers['x-warden-csrf'] || url.searchParams.get('csrf') || '';
    if (supplied !== csrfOf(t)) return html(res, 403, '<h1>Sikkerhedskontrollen afviste forespørgslen. Genindlæs siden og prøv igen.</h1>');
    state.posts.push({ path: url.pathname, action: fields.get('action') });
    return redirect(res, '/');
  });

  // noVNC (websockify): static files and an echoing websocket on /websockify.
  const novnc = http.createServer((req, res) => {
    state.novncLast = req.url;
    if (req.url.split('?')[0] === '/vnc.html') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>noVNC</title><h1>noVNC</h1>'); }
    res.writeHead(404); res.end();
  });
  novnc.on('upgrade', (req, socket) => {
    state.novncUpgrade = { url: req.url, cookie: req.headers.cookie || '', protocol: req.headers['sec-websocket-protocol'] || '' };
    const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: binary\r\n\r\n`);
    socket.on('data', (d) => socket.write(d));
    socket.on('end', () => socket.end());
    socket.on('error', () => {});
    state.sockets.add(socket);
  });

  state.novncPort = await listen(novnc);
  const port = await listen(server);
  return { url: `http://127.0.0.1:${port}/`, state, expireAll: () => state.sessions.clear(), close: async () => { for (const s of state.sockets) s.destroy(); await stop(server); await stop(novnc); } };
}

// ---------- Dantherm web UI ----------
export async function startFakeDantherm() {
  const state = { logins: 0, failed: 0, remember: [], sessions: new Map(), posts: [], lock: lockout() };
  const csp = "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self' https://api.open-meteo.com; img-src 'self' data:";
  const send = (res, status, type, body, extra = {}) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': csp, ...extra }); res.end(body); };
  const json = (res, status, obj, extra) => send(res, status, 'application/json', JSON.stringify(obj), extra);
  const loginRequired = (res) => json(res, 401, { error: 'Log ind igen', login_required: true });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const session = state.sessions.get(cookieOf(req, 'dantherm_session'));
    if (req.method === 'GET') {
      if (url.pathname === '/api/auth/status') return json(res, 200, { configured: true, enabled: true, authenticated: !!session, username: session ? DANTHERM.user : null, csrf: session?.csrf ?? null });
      if (url.pathname === '/login') return send(res, 200, 'text/html; charset=utf-8', '<!doctype html><title>Log ind</title><h1>Dantherm login</h1>');
      if (!session) return url.pathname.startsWith('/api/') ? loginRequired(res) : send(res, 302, 'text/plain', '', { location: '/login' });
      if (url.pathname === '/') return send(res, 200, 'text/html; charset=utf-8', '<!doctype html><title>Dantherm</title><h1>Ventilation</h1>');
      if (url.pathname === '/api/state') return json(res, 200, { level: 2 });
      return send(res, 404, 'text/plain', 'Ikke fundet');
    }
    const raw = await readBody(req);
    if (url.pathname === '/api/auth/login') {
      const ip = req.socket.remoteAddress;
      if (state.lock.blocked(ip)) return json(res, 429, { error: 'For mange forsøg. Vent fem minutter.' });
      const data = JSON.parse(raw || '{}');
      if (data.username !== DANTHERM.user || data.password !== DANTHERM.pass) { state.failed++; state.lock.miss(ip); return json(res, 401, { error: 'Forkert brugernavn eller adgangskode' }); }
      state.logins++; state.remember.push(data.remember);
      const sid = token(); const csrf = token();
      state.sessions.set(sid, { csrf });
      return json(res, 200, { ok: true, csrf, max_age: 2592000 }, { 'set-cookie': `dantherm_session=${sid}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000` });
    }
    if (!session) return loginRequired(res);
    if (req.headers['x-csrf-token'] !== session.csrf) return json(res, 403, { error: 'Ugyldig sikkerhedstoken' });
    if (url.pathname === '/api/auth/logout') { state.sessions.delete(cookieOf(req, 'dantherm_session')); return json(res, 200, { ok: true }); }
    state.posts.push({ path: url.pathname, body: raw });
    return json(res, 200, { ok: true });
  });

  const port = await listen(server);
  return { url: `http://127.0.0.1:${port}/`, state, expireAll: () => state.sessions.clear(), close: () => stop(server) };
}
