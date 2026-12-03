// Home Assistant inside Kontrolrum without a second login. The browser only ever holds a placeholder: this proxy swaps it for
// Kontrolrum's own HA token on the way to HA (the Authorization header and the websocket's first message), and only for a signed-in
// admin. The real token stays on the server, and the placeholder is worth nothing without a Kontrolrum session.
import crypto from 'node:crypto';

export const HA_SSO_TOKEN = 'kontrolrum-ha-sso';
const LIFETIME = 1800;   // seconds, as HA's own access tokens
const MAX_BODY = 64 * 1024;

// Runs before HA's own scripts: they find a stored login and never show the login page. A real rejection from HA comes back
// to the login page within seconds, and then it stays there (no redirect loop).
export const ssoHead = () => `<script>(function(){try{var o=location.origin,n=Date.now(),t=${JSON.stringify(HA_SSO_TOKEN)};`
  + `localStorage.setItem('hassTokens',JSON.stringify({access_token:t,refresh_token:t,token_type:'Bearer',expires_in:${LIFETIME},expires:n+${LIFETIME * 1000},hassUrl:o,clientId:o+'/'}));`
  // A login code left in the address (reload, restored window) would be exchanged again and refused by HA on every load.
  + `var q=new URLSearchParams(location.search);if(q.has('auth_callback')&&location.pathname.indexOf('/auth/')!==0){['auth_callback','code','state','storeToken'].forEach(function(k){q.delete(k)});var s=q.toString();history.replaceState(history.state,'',location.pathname+(s?'?'+s:'')+location.hash)}`
  + `if(location.pathname.indexOf('/auth/authorize')===0){var l=+sessionStorage.getItem('krHaSso')||0;if(n-l>15000){sessionStorage.setItem('krHaSso',n);location.replace('/')}}`
  + `}catch(e){}})()</script>`;

export const tokenReply = () => ({ access_token: HA_SSO_TOKEN, token_type: 'Bearer', expires_in: LIFETIME });
export const isSsoBearer = (header) => header === `Bearer ${HA_SSO_TOKEN}`;
export function isSsoRefresh(body) {
  const p = new URLSearchParams(body.toString('utf8'));
  return p.get('grant_type') === 'refresh_token' && p.get('refresh_token') === HA_SSO_TOKEN;
}
let staleLogged = 0, staleCount = 0;
function logStale(req) {
  staleCount++;
  const now = Date.now();
  if (now - staleLogged < 60_000) return;
  staleLogged = now;
  console.log(`[ha-sso] gammelt HA-token i browseren besvaret af Kontrolrum (${staleCount} gange) – ${String(req.headers['user-agent'] || '').slice(0, 80)}`);
  staleCount = 0;
}

// Only HA's own page may use the swap: a websocket opened by another site carries the visitor's cookie as well.
export function sameOriginSocket(req) {
  try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
}

function readLimited(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('For stor')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Every POST to HA's /auth/token passes here, whichever way HA was opened through Kontrolrum. Each refusal from HA costs a
// ban-log line and a reverse DNS lookup, and HA's page retries without pause, so a stale token or an already-used login code
// in a browser would loop against HA forever (seen from the Mac app: ~1 refusal every 3 s).
//  - sso (a signed-in admin): every token refresh is answered here; HA never sees it.
//  - a request body HA has refused is remembered for DEAD_MS and answered here, slowly, without asking HA again.
//  - a client (address + browser) HA refuses BREAK_AFTER times within BREAK_WINDOW_MS is answered here for BREAK_MS,
//    whatever it sends – so even a new token or a new code on every try cannot reach HA more than a few times.
// A login with the right password still works: the password goes to /auth/login_flow, which is not touched, and the fresh
// code that follows has not been refused before.
const DEAD_MS = 10 * 60_000, DEAD_DELAY_MS = 15_000;
const BREAK_AFTER = 3, BREAK_WINDOW_MS = 60_000, BREAK_MS = 5 * 60_000;
const deadBody = new Map();    // sha256 of the request body -> time it may be tried again
const failures = new Map();    // client key -> times HA refused it
const broken = new Map();      // client key -> time it may reach HA again
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const clientKey = (req) => sha(`${req.socket?.remoteAddress || ''}|${req.headers['user-agent'] || ''}`);
let refusedLogged = 0, refusedCount = 0;
function logRefused(req, grant, status) {
  refusedCount++;
  const now = Date.now();
  if (now - refusedLogged < 60_000) return;
  refusedLogged = now;
  console.log(`[ha-sso] HA afviste /auth/token (${grant || '?'}, ${status}; ${refusedCount} gange) fra ${req.socket?.remoteAddress || '?'} – ${String(req.headers['user-agent'] || '').slice(0, 80)}`);
  refusedCount = 0;
}
export function resetTokenGuard() { deadBody.clear(); failures.clear(); broken.clear(); }

export async function guardToken(req, res, base, { sso = false, delay = DEAD_DELAY_MS, now = Date.now } = {}) {
  if (req.method !== 'POST' || req.url.split('?')[0] !== '/auth/token') return req;
  const body = await readLimited(req);
  const p = new URLSearchParams(body.toString('utf8'));
  const grant = p.get('grant_type');
  const reply = (status, obj) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(obj));
    return null;
  };
  if (sso && grant === 'refresh_token') {
    if (p.get('refresh_token') !== HA_SSO_TOKEN) logStale(req);
    return reply(200, tokenReply());
  }
  const t = now();
  for (const [k, until] of deadBody) if (until <= t) deadBody.delete(k);
  for (const [k, until] of broken) if (until <= t) broken.delete(k);
  const key = sha(body), who = clientKey(req);
  if (deadBody.has(key) || broken.has(who)) {
    logStale(req);
    await sleep(delay);
    return reply(400, { error: 'invalid_grant', error_description: 'Invalid credentials' });
  }
  const r = await fetch(`${base.replace(/\/+$/, '')}/auth/token`, {
    method: 'POST', body,
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': String(req.headers['user-agent'] || 'Kontrolrum') },
  });
  const text = await r.text();
  if (r.status >= 400 && r.status < 500) {
    deadBody.set(key, t + DEAD_MS);
    const recent = (failures.get(who) || []).filter((x) => t - x < BREAK_WINDOW_MS);
    recent.push(t);
    failures.set(who, recent);
    if (recent.length >= BREAK_AFTER) { broken.set(who, t + BREAK_MS); failures.delete(who); }
    logRefused(req, grant, r.status);
  } else if (r.ok) failures.delete(who);
  res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' });
  res.end(text);
  return null;
}

// The request to pass on, or null when the answer has been sent here.
export async function prepareRequest(req, res, accessToken, base) {
  const rq = await guardToken(req, res, base, { sso: true });
  if (!rq) return null;
  if (isSsoBearer(req.headers.authorization)) req.headers.authorization = `Bearer ${await accessToken()}`;
  return req;
}

// The browser's first websocket frame, with the placeholder swapped. null = the frame has not arrived in full yet.
export function swapAuthFrame(buf, token) {
  if (buf.length < 2) return null;
  const short = buf[1] & 0x7f;
  if (short === 127 || !(buf[1] & 0x80) || (buf[0] & 0x8f) !== 0x81) return buf;   // not one masked text frame: not the auth message
  if (short === 126 && buf.length < 4) return null;
  const start = short === 126 ? 4 : 2;
  const len = short === 126 ? buf.readUInt16BE(2) : short;
  if (buf.length < start + 4 + len) return null;
  const mask = buf.subarray(start, start + 4);
  const payload = Buffer.from(buf.subarray(start + 4, start + 4 + len)).map((b, i) => b ^ mask[i % 4]);
  let msg;
  try { msg = JSON.parse(Buffer.from(payload).toString('utf8')); } catch { return buf; }
  if (msg?.type !== 'auth' || msg.access_token !== HA_SSO_TOKEN) return buf;
  const next = Buffer.from(JSON.stringify({ ...msg, access_token: token }), 'utf8');
  const newMask = crypto.randomBytes(4);
  const head = next.length < 126 ? Buffer.from([0x81, 0x80 | next.length]) : Buffer.from([0x81, 0x80 | 126, next.length >> 8, next.length & 255]);
  return Buffer.concat([head, newMask, next.map((b, i) => b ^ newMask[i % 4]), buf.subarray(start + 4 + len)]);
}

// Holds the browser's side of the socket until its first frame has been handled, then joins the two sides.
export function relayFirstFrame(socket, head, up, token) {
  let held = head?.length ? Buffer.from(head) : Buffer.alloc(0);
  const feed = (chunk) => {
    held = Buffer.concat([held, chunk]);
    const out = held.length > MAX_BODY + 16 ? held : swapAuthFrame(held, token);
    if (!out) return;
    socket.off('data', feed);
    up.write(out);
    socket.pipe(up);
  };
  socket.on('data', feed);
  if (held.length) feed(Buffer.alloc(0));
}
