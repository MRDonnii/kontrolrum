import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { HA_SSO_TOKEN, prepareRequest, sameOriginSocket, ssoHead, swapAuthFrame } from '../server/ha-sso.js';
import { proxyHttp, proxyUpgrade } from '../server/proxy.js';

const REAL = 'real-server-side-token';
const listen = (srv) => new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(srv.address().port)));
function clientFrame(text) {
  const data = Buffer.from(text); const mask = crypto.randomBytes(4);
  const head = data.length < 126 ? Buffer.from([0x81, 0x80 | data.length]) : Buffer.from([0x81, 0xfe, data.length >> 8, data.length & 255]);
  return Buffer.concat([head, mask, data.map((b, i) => b ^ mask[i % 4])]);
}
function readFrame(buf) {
  const short = buf[1] & 0x7f; const start = short === 126 ? 4 : 2; const len = short === 126 ? buf.readUInt16BE(2) : short;
  const mask = buf.subarray(start, start + 4);
  return Buffer.from(buf.subarray(start + 4, start + 4 + len).map((b, i) => b ^ mask[i % 4])).toString();
}

test('the auth frame gets the real token, also when it grows past 125 bytes', () => {
  const long = 'x'.repeat(200);
  const out = swapAuthFrame(clientFrame(JSON.stringify({ type: 'auth', access_token: HA_SSO_TOKEN })), long);
  assert.deepEqual(JSON.parse(readFrame(out)), { type: 'auth', access_token: long });
});
test('other frames pass untouched and a partial frame waits', () => {
  const other = clientFrame(JSON.stringify({ type: 'auth', access_token: 'somebody-elses' }));
  assert.equal(swapAuthFrame(other, REAL), other);
  assert.equal(swapAuthFrame(other.subarray(0, 5), REAL), null);
});
test('the page only ever holds the placeholder', () => {
  assert.ok(ssoHead().includes(HA_SSO_TOKEN));
  assert.ok(!ssoHead().includes(REAL));
});
test('a websocket from another site gets no swap', () => {
  assert.equal(sameOriginSocket({ headers: { origin: 'http://evil.example', host: '192.168.1.10:8504' } }), false);
  assert.equal(sameOriginSocket({ headers: { origin: 'http://192.168.1.10:8504', host: '192.168.1.10:8504' } }), true);
  assert.equal(sameOriginSocket({ headers: { host: '192.168.1.10:8504' } }), false);
});

test('through the proxy: page, API call, token refresh, real login and websocket', async (t) => {
  const seen = {};
  const ha = http.createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen[req.url] = { auth: req.headers.authorization, body: Buffer.concat(chunks).toString() };
      res.writeHead(200, { 'content-type': req.url === '/' ? 'text/html' : 'application/json' });
      res.end(req.url === '/' ? '<!doctype html><html><head><title>HA</title></head></html>' : '{"ok":true}');
    });
  });
  let wsAuth; let extensions;
  ha.on('upgrade', (req, socket) => {
    extensions = req.headers['sec-websocket-extensions'];
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    socket.once('data', (d) => { wsAuth = JSON.parse(readFrame(d)); socket.end(); });
  });
  const svc = { id: 'home-assistant', url: `http://127.0.0.1:${await listen(ha)}/` };
  const front = http.createServer(async (req, res) => {
    const rq = await prepareRequest(req, res, async () => REAL);
    if (rq) proxyHttp(rq, res, svc, null, '/', true, true, null, null, ssoHead());
  });
  front.on('upgrade', (req, socket, head) => proxyUpgrade(req, socket, head, svc, null, '/', true, true, null, REAL));
  const port = await listen(front);
  t.after(() => { front.close(); ha.close(); front.closeAllConnections(); ha.closeAllConnections(); });
  const base = `http://127.0.0.1:${port}`;

  const page = await fetch(`${base}/`);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.match(await page.text(), /<head><script>.*hassTokens.*<\/script><title>/);

  await (await fetch(`${base}/api/states`, { headers: { authorization: `Bearer ${HA_SSO_TOKEN}` } })).text();
  assert.equal(seen['/api/states'].auth, `Bearer ${REAL}`);

  const form = { 'content-type': 'application/x-www-form-urlencoded' };
  const refreshed = await (await fetch(`${base}/auth/token`, { method: 'POST', headers: form, body: `grant_type=refresh_token&refresh_token=${HA_SSO_TOKEN}` })).json();
  assert.equal(refreshed.access_token, HA_SSO_TOKEN);
  assert.equal(seen['/auth/token'], undefined);
  // An old, real HA refresh token left in the browser is answered here too and never reaches HA (it would loop there)
  const stale = await (await fetch(`${base}/auth/token`, { method: 'POST', headers: form, body: 'grant_type=refresh_token&refresh_token=old-real-token&client_id=x' })).json();
  assert.equal(stale.access_token, HA_SSO_TOKEN);
  assert.equal(seen['/auth/token'], undefined);

  await (await fetch(`${base}/auth/token`, { method: 'POST', headers: form, body: 'grant_type=authorization_code&code=abc' })).text();
  assert.equal(seen['/auth/token'].body, 'grant_type=authorization_code&code=abc');

  await new Promise((done, fail) => {
    const c = net.connect(port, '127.0.0.1', () => c.write(`GET /api/websocket HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: a\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Extensions: permessage-deflate\r\n\r\n`));
    c.once('data', () => c.write(clientFrame(JSON.stringify({ type: 'auth', access_token: HA_SSO_TOKEN }))));
    c.on('close', done); c.on('error', fail);
  });
  assert.deepEqual(wsAuth, { type: 'auth', access_token: REAL });
  assert.equal(extensions, undefined);
});

test('without the swap, a refresh token HA refused is answered here and never sent to HA again', async (t) => {
  const { guardRefresh } = await import('../server/ha-sso.js');
  let hits = 0;
  const ha = http.createServer((req, res) => { hits++; req.resume(); req.on('end', () => { res.writeHead(400, { 'content-type': 'application/json' }); res.end('{"error":"invalid_grant"}'); }); });
  await new Promise((r) => ha.listen(0, '127.0.0.1', r));
  t.after(() => ha.close());
  const base = `http://127.0.0.1:${ha.address().port}/`;
  const front = http.createServer((req, res) => guardRefresh(req, res, base, { delay: 0 }).then((rq) => { if (rq) { res.writeHead(204); res.end(); } }));
  await new Promise((r) => front.listen(0, '127.0.0.1', r));
  t.after(() => front.close());
  const url = `http://127.0.0.1:${front.address().port}/auth/token`;
  const post = (body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
  assert.equal((await post('grant_type=refresh_token&refresh_token=dead')).status, 400);
  assert.equal((await post('grant_type=refresh_token&refresh_token=dead')).status, 400);
  assert.equal(hits, 1);
  assert.equal((await post('grant_type=authorization_code&code=x')).status, 204);   // a real login passes on
});
