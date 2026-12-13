// Small HTTP client on top of node:http/https.
// Self-signed certificates are accepted on purpose: most LAN gear (UniFi, Unraid, Scrypted) uses them.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import zlib from 'node:zlib';

// DNS-cache: Node slår værtsnavnet op ved hver ny forbindelse. Kontrolrum prober mange tjenester på samme vært
// (fx pink.seedhost.eu) hele tiden, hvilket gav ca. 2.200 DNS-opslag i timen i AdGuard. Svar gemmes i 5 min;
// fejl gemmes ikke, så en vært der kommer tilbage bliver fundet med det samme.
const DNS_TTL_MS = 5 * 60_000;
const dnsCache = new Map();
export function cachedLookup(hostname, options, callback) {
  if (typeof options === 'function') { callback = options; options = {}; }
  if (typeof options === 'number') options = { family: options };
  const opts = options || {};
  const reply = (addresses) => (opts.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family));
  const key = `${hostname}|${opts.family || 0}`;
  const hit = dnsCache.get(key);
  if (hit && hit.expires > Date.now()) { process.nextTick(reply, hit.addresses); return; }
  dns.lookup(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses?.length) return callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }));
    dnsCache.set(key, { addresses, expires: Date.now() + DNS_TTL_MS });
    reply(addresses);
  });
}

const insecureAgent = new https.Agent({ rejectUnauthorized: false, keepAlive: true, keepAliveMsecs: 1000, timeout: 30_000, lookup: cachedLookup });
const plainAgent = new http.Agent({ keepAlive: true, keepAliveMsecs: 1000, timeout: 30_000, lookup: cachedLookup });

export function request(url, opts = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    timeout = 6000,
    maxBytes = 2_000_000,
    followRedirects = 0,
  } = opts;
  const started = performance.now();
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch { return resolve({ ok: false, error: 'Ugyldig URL', ms: 0 }); }
    const lib = u.protocol === 'https:' ? https : http;
    const payload = body == null ? null : (typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    const h = { 'user-agent': 'Kontrolrum/1.0', accept: 'application/json, text/plain, */*', ...headers };
    if (payload && !Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['content-type'] = 'application/json';
    if (payload) h['content-length'] = Buffer.byteLength(payload);
    const req = lib.request(u, { method, headers: h, agent: u.protocol === 'https:' ? insecureAgent : plainAgent }, (res) => {
      const chunks = []; let size = 0;
      let done = false;
      res.on('data', (c) => {
        size += c.length;
        if (size > maxBytes) {
          // Too big: stop reading and answer instead of hanging forever (a destroyed stream never emits 'end').
          done = true; res.destroy();
          resolve({ ok: false, status: res.statusCode, error: 'Svaret var for stort', ms: Math.round(performance.now() - started) });
          return;
        }
        chunks.push(c);
      });
      res.on('close', () => { if (!done && !res.complete) { done = true; resolve({ ok: false, status: res.statusCode, error: 'Forbindelsen blev afbrudt', ms: Math.round(performance.now() - started) }); } });
      res.on('end', async () => {
        if (done) return;
        done = true;
        const ms = Math.round(performance.now() - started);
        const loc = res.headers.location;
        if (followRedirects > 0 && loc && res.statusCode >= 300 && res.statusCode < 400) {
          const next = new URL(loc, u).toString();
          const r = await request(next, { ...opts, followRedirects: followRedirects - 1 });
          return resolve({ ...r, ms: ms + (r.ms || 0) });
        }
        let raw = Buffer.concat(chunks);
        const enc = String(res.headers['content-encoding'] || '').trim().toLowerCase();
        if (raw.length && enc && enc !== 'identity') {
          try {
            if (enc === 'gzip' || enc === 'x-gzip') raw = zlib.gunzipSync(raw);
            else if (enc === 'deflate') raw = zlib.inflateSync(raw);
            else if (enc === 'br') raw = zlib.brotliDecompressSync(raw);
          } catch { /* keep raw bytes */ }
        }
        const text = raw.toString('utf8');
        let json;
        if ((res.headers['content-type'] || '').includes('json') || /^[\[{]/.test(text.trim())) {
          try { json = JSON.parse(text); } catch { /* not json */ }
        }
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, headers: res.headers, raw, text, json, ms });
      });
      res.on('error', (e) => resolve({ ok: false, error: e.message, ms: Math.round(performance.now() - started) }));
    });
    req.setTimeout(timeout, () => req.destroy(new Error('Timeout')));
    req.on('error', (e) => {
      // A kept-alive socket the server closed while idle (AdGuard: exactly 60 s, same as our poll) → retry once on a fresh one.
      if (req.reusedSocket && (e.code === 'ECONNRESET' || e.code === 'EPIPE') && !opts._retried) {
        return request(url, { ...opts, _retried: true }).then(resolve);
      }
      resolve({ ok: false, error: friendlyError(e), ms: Math.round(performance.now() - started) });
    });
    if (payload) req.write(payload);
    req.end();
  });
}

function friendlyError(e) {
  const map = {
    ECONNREFUSED: 'Forbindelse afvist',
    EHOSTUNREACH: 'Vært kan ikke nås',
    ENETUNREACH: 'Netværk kan ikke nås',
    ENOTFOUND: 'DNS-navn findes ikke',
    ECONNRESET: 'Forbindelse nulstillet',
    EAI_AGAIN: 'DNS-opslag fejlede',
  };
  if (e.message === 'Timeout') return 'Timeout';
  return map[e.code] || e.message;
}

// Fetch JSON or throw a readable error. Used by adapters.
export async function getJson(url, opts = {}) {
  const r = await request(url, opts);
  if (r.error) throw new Error(r.error);
  if (r.status === 401 || r.status === 403) throw new Error(`Adgang nægtet (${r.status}) – tjek API-nøgle`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (r.json === undefined) throw new Error('Svaret var ikke JSON');
  return r.json;
}

export function joinUrl(base, path) {
  if (!base) return path;
  return base.replace(/\/+$/, '') + '/' + String(path).replace(/^\/+/, '');
}
