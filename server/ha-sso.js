// Home Assistant inside Kontrolrum without a second login. The browser only ever holds a placeholder: this proxy swaps it for
// Kontrolrum's own HA token on the way to HA (the Authorization header and the websocket's first message), and only for a signed-in
// admin. The real token stays on the server, and the placeholder is worth nothing without a Kontrolrum session.
import crypto from 'node:crypto';
import { Readable } from 'node:stream';

export const HA_SSO_TOKEN = 'kontrolrum-ha-sso';
const LIFETIME = 1800;   // seconds, as HA's own access tokens
const MAX_BODY = 64 * 1024;

// Runs before HA's own scripts: they find a stored login and never show the login page. A real rejection from HA comes back
// to the login page within seconds, and then it stays there (no redirect loop).
export const ssoHead = () => `<script>(function(){try{var o=location.origin,n=Date.now(),t=${JSON.stringify(HA_SSO_TOKEN)};`
  + `localStorage.setItem('hassTokens',JSON.stringify({access_token:t,refresh_token:t,token_type:'Bearer',expires_in:${LIFETIME},expires:n+${LIFETIME * 1000},hassUrl:o,clientId:o+'/'}));`
  + `if(location.pathname.indexOf('/auth/authorize')===0){var l=+sessionStorage.getItem('krHaSso')||0;if(n-l>15000){sessionStorage.setItem('krHaSso',n);location.replace('/')}}`
  + `}catch(e){}})()</script>`;

export const tokenReply = () => ({ access_token: HA_SSO_TOKEN, token_type: 'Bearer', expires_in: LIFETIME });
export const isSsoBearer = (header) => header === `Bearer ${HA_SSO_TOKEN}`;
export function isSsoRefresh(body) {
  const p = new URLSearchParams(body.toString('utf8'));
  return p.get('grant_type') === 'refresh_token' && p.get('refresh_token') === HA_SSO_TOKEN;
}
// Any token refresh from a signed-in admin's HA page. An old, real HA refresh token left in the browser (from before the
// placeholder, or a page that was never reloaded) would be refused by HA, and HA's page retries without pause – a loop that
// loads HA, its ban log, DNS (reverse lookups per failure) and the client's battery. Kontrolrum answers every refresh itself.
export function isRefresh(body) {
  return new URLSearchParams(body.toString('utf8')).get('grant_type') === 'refresh_token';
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

// Home Assistant without the SSO swap (another user, or a page opened before it): a refresh token HA has refused is
// remembered for a while and answered here, slowly, so a page that retries without pause never reaches HA again
// (each refusal costs HA a ban-log line and a reverse DNS lookup, and the page loops at full speed).
const DEAD_MS = 10 * 60_000, DEAD_DELAY_MS = 15_000;
const deadRefresh = new Map();   // sha256 of the refresh token -> time it may be tried again
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function guardRefresh(req, res, base, { delay = DEAD_DELAY_MS, now = Date.now } = {}) {
  if (req.method !== 'POST' || req.url.split('?')[0] !== '/auth/token') return req;
  const body = await readLimited(req);
  const again = () => Object.assign(Readable.from([body]), { method: req.method, url: req.url, headers: req.headers, socket: req.socket, httpVersion: req.httpVersion });
  const p = new URLSearchParams(body.toString('utf8'));
  if (p.get('grant_type') !== 'refresh_token' || !p.get('refresh_token')) return again();
  const key = crypto.createHash('sha256').update(p.get('refresh_token')).digest('hex');
  for (const [k, until] of deadRefresh) if (until <= now()) deadRefresh.delete(k);
  if (deadRefresh.has(key)) {
    logStale(req);
    await sleep(delay);
    res.writeHead(400, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid refresh token' }));
    return null;
  }
  const r = await fetch(`${base.replace(/\/+$/, '')}/auth/token`, { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  const text = await r.text();
  if (r.status >= 400 && r.status < 500) deadRefresh.set(key, now() + DEAD_MS);
  res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' });
  res.end(text);
  return null;
}

// The request to pass on, or null when the answer has been sent here.
export async function prepareRequest(req, res, accessToken) {
  if (req.method === 'POST' && req.url.split('?')[0] === '/auth/token') {
    const body = await readLimited(req);
    if (isRefresh(body)) {
      if (!isSsoRefresh(body)) logStale(req);
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(tokenReply()));
      return null;
    }
    // A real login from HA's own login page: the body was read here, so it is sent on from memory.
    return Object.assign(Readable.from([body]), { method: req.method, url: req.url, headers: req.headers, socket: req.socket, httpVersion: req.httpVersion });
  }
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
