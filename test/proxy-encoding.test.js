// An app on its own port: its compressed scripts and styles pass through untouched, everything else is still
// fetched uncompressed so it can be rewritten (Home Assistant's 6.5 MB card bundle arrived uncompressed and too late).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { proxyHttp, passEncoding } from '../server/proxy.js';
import { getJson } from '../server/http.js';

const listen = (srv) => new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(srv.address().port)));
const JS = 'console.log("http://127.0.0.1:UP/x");'.repeat(200);

const seen = [];
const upstream = http.createServer((req, res) => {
  seen.push({ url: req.url, ae: req.headers['accept-encoding'] });
  if (req.url === '/api/map_tiles/tilejson.json') {
    // Always pre-compressed gzip even when Accept-Encoding: identity (as HA map_tiles does).
    const out = zlib.gzipSync(JSON.stringify({ tilejson: '3.0.0', tiles: ['/api/map_tiles/vector/{z}/{x}/{y}.mvt'] }));
    res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip', 'content-length': out.length });
    return res.end(out);
  }
  if (req.url.endsWith('.mvt')) {
    const out = zlib.gzipSync(Buffer.from('MVT_PAYLOAD'));
    res.writeHead(200, { 'content-type': 'application/vnd.mapbox-vector-tile', 'content-encoding': 'gzip', 'content-length': out.length });
    return res.end(out);
  }
  const body = req.url.startsWith('/page') ? `<a href="http://127.0.0.1:${upPort}/y">y</a>` : JS.replaceAll('UP', String(upPort));
  const type = req.url.startsWith('/page') ? 'text/html' : 'application/javascript';
  const gz = /gzip/.test(req.headers['accept-encoding'] || '');
  const out = gz ? zlib.gzipSync(body) : Buffer.from(body);
  res.writeHead(200, { 'content-type': type, 'content-length': out.length, 'cache-control': 'public, max-age=60', ...(gz ? { 'content-encoding': 'gzip' } : {}) });
  res.end(out);
});
const upPort = await listen(upstream);
const svc = { id: 'app', url: `http://127.0.0.1:${upPort}/` };
const proxy = http.createServer((req, res) => proxyHttp(req, res, svc, null, '/', true, true));
const proxyPort = await listen(proxy);
test.after(() => { upstream.close(); proxy.close(); });

const get = (path, ae) => new Promise((ok, bad) => http.get({ host: '127.0.0.1', port: proxyPort, path, headers: ae ? { 'accept-encoding': ae } : {} }, (r) => {
  const chunks = []; r.on('data', (c) => chunks.push(c)); r.on('end', () => ok({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks) }));
}).on('error', bad));

test('passEncoding: only scripts/styles on a port, only encodings the browser accepts', () => {
  assert.equal(passEncoding(true, 'GET', '/local/a.js?v=1', 'gzip, deflate, br, zstd'), 'br, gzip, deflate');
  assert.equal(passEncoding(true, 'GET', '/a.css', 'gzip'), 'gzip');
  assert.equal(passEncoding(true, 'HEAD', '/a.mjs', 'br;q=1'), 'br');
  assert.equal(passEncoding(true, 'GET', '/a.js', 'zstd'), null);
  assert.equal(passEncoding(true, 'GET', '/a.js', ''), null);
  assert.equal(passEncoding(true, 'GET', '/page', 'gzip'), null);
  assert.equal(passEncoding(true, 'GET', '/api/x.json', 'gzip'), null);
  assert.equal(passEncoding(true, 'POST', '/a.js', 'gzip'), null);
  assert.equal(passEncoding(false, 'GET', '/a.js', 'gzip'), null);
});

test('a script passes through compressed and unchanged', async () => {
  const r = await get('/static/app.js?v=2', 'gzip, deflate, br');
  assert.equal(r.headers['content-encoding'], 'gzip');
  assert.match(r.headers.vary, /Accept-Encoding/);
  assert.equal(r.headers['cache-control'], 'public, max-age=60');
  assert.equal(Number(r.headers['content-length']), r.body.length);
  assert.equal(zlib.gunzipSync(r.body).toString(), JS.replaceAll('UP', String(upPort)));
  assert.equal(seen.at(-1).ae, 'br, gzip, deflate');
});

test('a browser without compression gets the old uncompressed, rewritten script', async () => {
  const r = await get('/static/app.js', '');
  assert.equal(r.headers['content-encoding'], undefined);
  assert.equal(seen.at(-1).ae, 'identity');
  assert.ok(!r.body.toString().includes(`127.0.0.1:${upPort}`));
});

test('pages are still fetched uncompressed and rewritten', async () => {
  const r = await get('/page', 'gzip, br');
  assert.equal(seen.at(-1).ae, 'identity');
  assert.equal(r.headers['content-encoding'], undefined);
  assert.equal(r.body.toString(), '<a href="/y">y</a>');
});

test('pre-compressed JSON (e.g. HA tilejson.json) is decoded before rewriting', async () => {
  const r = await get('/api/map_tiles/tilejson.json', 'gzip, deflate, br');
  assert.equal(seen.at(-1).ae, 'identity');
  assert.equal(r.headers['content-encoding'], undefined);
  assert.equal(Number(r.headers['content-length']), r.body.length);
  const parsed = JSON.parse(r.body.toString('utf8'));
  assert.equal(parsed.tilejson, '3.0.0');
});

test('pre-compressed binary tiles (e.g. HA .mvt) keep Content-Encoding when piped through', async () => {
  const r = await get('/api/map_tiles/vector/13/4322/2533.mvt', 'gzip, deflate, br');
  assert.equal(r.headers['content-encoding'], 'gzip');
  assert.equal(Number(r.headers['content-length']), r.body.length);
  assert.equal(zlib.gunzipSync(r.body).toString('utf8'), 'MVT_PAYLOAD');
});

test('http client decodes unexpected gzip responses before JSON parsing', async () => {
  const data = await getJson(`http://127.0.0.1:${upPort}/api/map_tiles/tilejson.json`);
  assert.equal(data.tilejson, '3.0.0');
});
