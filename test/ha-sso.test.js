import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { HA_SSO_TOKEN, prepareRequest, guardToken, resetTokenGuard, sameOriginSocket, ssoHead, swapAuthFrame } from '../server/ha-sso.js';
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
  resetTokenGuard();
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
    const rq = await prepareRequest(req, res, async () => REAL, svc.url);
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

async function guardRig(t, answer) {
  resetTokenGuard();
  const seen = [];
  const ha = http.createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.push({ body: Buffer.concat(chunks).toString(), ua: req.headers['user-agent'] });
      const [status, obj] = answer(Buffer.concat(chunks).toString());
      res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj));
    });
  });
  const base = `http://127.0.0.1:${await listen(ha)}/`;
  const front = http.createServer((req, res) => guardToken(req, res, base, { delay: 0 }).then((rq) => { if (rq) { res.writeHead(204); res.end(); } }));
  const url = `http://127.0.0.1:${await listen(front)}/auth/token`;
  t.after(() => { front.close(); ha.close(); front.closeAllConnections(); ha.closeAllConnections(); });
  const post = (body, ua = 'Mac-app') => fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': ua }, body });
  return { seen, post, url };
}
const refuse = () => [400, { error: 'invalid_grant' }];

test('a refresh token HA refused is answered here and never sent to HA again', async (t) => {
  const { seen, post } = await guardRig(t, refuse);
  for (let i = 0; i < 5; i++) assert.equal((await post('grant_type=refresh_token&refresh_token=dead')).status, 400);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].ua, 'Mac-app');   // HA's log shows who it was
});

test('a login code used up is not exchanged again, however often the page reloads', async (t) => {
  const { seen, post } = await guardRig(t, refuse);
  for (let i = 0; i < 20; i++) assert.equal((await post('grant_type=authorization_code&code=used&client_id=x')).status, 400);
  assert.equal(seen.length, 1);
});

test('a client sending a new bad token every time reaches HA at most three times', async (t) => {
  const { seen, post } = await guardRig(t, refuse);
  for (let i = 0; i < 30; i++) await post(`grant_type=refresh_token&refresh_token=t${i}`);
  assert.equal(seen.length, 3);
  // another browser on the same address is not punished for it
  assert.equal((await post('grant_type=authorization_code&code=fresh', 'Other-browser')).status, 400);
  assert.equal(seen.length, 4);
});

test('a good login passes, other requests are left alone, and a slip does not lock anyone out', async (t) => {
  const { seen, post, url } = await guardRig(t, (b) => (b.includes('good') ? [200, { access_token: 'a' }] : [400, { error: 'invalid_grant' }]));
  assert.equal((await post('grant_type=authorization_code&code=bad1')).status, 400);
  const ok = await post('grant_type=authorization_code&code=good');
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).access_token, 'a');
  assert.equal((await post('grant_type=authorization_code&code=bad2')).status, 400);
  assert.equal((await post('grant_type=refresh_token&refresh_token=good2')).status, 200);   // a success clears the count
  assert.equal(seen.length, 4);
  assert.equal((await fetch(url.replace('/auth/token', '/api/states'))).status, 204);
});

test('for a signed-in admin every refresh is answered here, never by HA', async (t) => {
  resetTokenGuard();
  let hits = 0;
  const ha = http.createServer((req, res) => { hits++; req.resume(); res.end('{}'); });
  const base = `http://127.0.0.1:${await listen(ha)}/`;
  const front = http.createServer((req, res) => guardToken(req, res, base, { sso: true, delay: 0 }).then(() => {}));
  const url = `http://127.0.0.1:${await listen(front)}/auth/token`;
  t.after(() => { front.close(); ha.close(); front.closeAllConnections(); ha.closeAllConnections(); });
  for (const tok of [HA_SSO_TOKEN, 'old-real-token', 'another-old-one']) {
    const r = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `grant_type=refresh_token&refresh_token=${tok}` })).json();
    assert.equal(r.access_token, HA_SSO_TOKEN);
  }
  assert.equal(hits, 0);
});

test('the page drops a login code left in the address, but not on HA login pages', () => {
  const run = (href) => {
    const u = new URL(href); let replaced = null; const store = {};
    const fakeWin = {
      location: { origin: u.origin, pathname: u.pathname, search: u.search, hash: u.hash, replace() {} },
      history: { state: null, replaceState: (_s, _t, to) => { replaced = to; } },
      localStorage: { setItem: (k, v) => { store[k] = v; } },
      sessionStorage: { getItem: () => null, setItem() {} },
      URLSearchParams,
    };
    const js = ssoHead().replace(/^<script>|<\/script>$/g, '');
    new Function(...Object.keys(fakeWin), 'Date', js)(...Object.values(fakeWin), Date);
    return replaced;
  };
  assert.equal(run('http://ha.local/lovelace/0?auth_callback=1&code=abc&state=xyz#x'), '/lovelace/0#x');
  assert.equal(run('http://ha.local/?auth_callback=1&code=abc&state=xyz&edit=1'), '/?edit=1');
  assert.equal(run('http://ha.local/auth/authorize?client_id=a&state=s&code=c'), null);
  assert.equal(run('http://ha.local/lovelace/0'), null);
});
