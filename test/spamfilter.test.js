// Spamfilter integration: login recipe, "logged out" detection, session-cookie rotation, the auto-login proxy
// (CSRF + Origin checks, "Log ud", expiry) and the adapter – all against test/fake-spamfilter.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { startFakeSpamfilter, FAKE } from './fake-spamfilter.js';
import { loginType, looksLoggedOut, liveCookies, sessionCookies, loginState, forgetSession, keepCookies, heldCookieNames, ssoAssertion, assertionText } from '../server/formlogin.js';
import { proxyHttp } from '../server/proxy.js';
import { spamfilter } from '../server/adapters/spamfilter.js';

const fake = await startFakeSpamfilter();
test.after(() => fake.close());

const svcOf = (id) => ({ id, name: 'Spamfilter', url: fake.url, apiUrl: fake.url, adapter: 'spamfilter' });
const creds = { loginUser: FAKE.user, loginPass: FAKE.pass };

test('loginType follows the adapter', () => {
  assert.equal(loginType({ adapter: 'spamfilter' }), 'spamfilter');
  assert.equal(loginType({ adapter: 'sonarr' }), 'servarr');
  assert.equal(loginType({ adapter: 'spamfilter', loginType: 'basic' }), 'basic');
});

test('looksLoggedOut for the Spamfilter', () => {
  assert.equal(looksLoggedOut('spamfilter', 302, '/login?next=%2F'), true);
  assert.equal(looksLoggedOut('spamfilter', 302, '/login'), true);
  assert.equal(looksLoggedOut('spamfilter', 302, 'http://192.168.1.10:18080/login?next=/mail'), true);
  assert.equal(looksLoggedOut('spamfilter', 401, ''), true);
  assert.equal(looksLoggedOut('spamfilter', 302, '/login/2fa?next=%2F'), false);
  assert.equal(looksLoggedOut('spamfilter', 302, '/settings?next=/login'), false);
  assert.equal(looksLoggedOut('spamfilter', 302, '/'), false);
  assert.equal(looksLoggedOut('spamfilter', 200, '', '/login?next=%2F'), true);
  assert.equal(looksLoggedOut('spamfilter', 200, '', '/'), false);
  assert.equal(looksLoggedOut('spamfilter', 400, '', '/login'), false);
  // The other apps are unchanged.
  assert.equal(looksLoggedOut('servarr', 302, '/login?returnUrl=/'), true);
  assert.equal(looksLoggedOut('servarr', 200, '', '/login'), false);
});

test('liveCookies drops deletions and keeps name=value', () => {
  assert.deepEqual(liveCookies(['a=1; Path=/; HttpOnly', 'b=; Max-Age=0', 'c=x; Expires=Thu, 01 Jan 1970 00:00:00 GMT', 'd=2; Max-Age=60']), ['a=1', 'd=2']);
});

test('the login recipe gets a session with CSRF + "Husk mig"', async () => {
  const svc = svcOf('sf-login');
  const cookies = await sessionCookies(svc, creds, true);
  assert.ok(cookies.some((c) => c.startsWith('spamfilter_session=')), 'session cookie kept');
  assert.deepEqual({ ok: loginState(svc.id).ok, error: loginState(svc.id).error }, { ok: true, error: null });
  forgetSession(svc.id);
});

test('a 2FA user gives a clear Danish error', async () => {
  const svc = svcOf('sf-2fa');
  const cookies = await sessionCookies(svc, { loginUser: FAKE.mfaUser, loginPass: FAKE.pass }, true);
  assert.deepEqual(cookies, []);
  assert.equal(loginState(svc.id).error, 'Spamfilter-brugeren kræver to-trins-login – brug en bruger uden');
  forgetSession(svc.id);
});

test('a wrong password is refused and not retried at once', async () => {
  const svc = svcOf('sf-wrong');
  const before = fake.state.failed;
  assert.deepEqual(await sessionCookies(svc, { loginUser: FAKE.user, loginPass: 'forkert' }, true), []);
  assert.match(loginState(svc.id).error, /Login afvist/);
  await sessionCookies(svc, { loginUser: FAKE.user, loginPass: 'forkert' }, true);
  await sessionCookies(svc, { loginUser: FAKE.user, loginPass: 'forkert' });
  assert.equal(fake.state.failed, before + 1, 'no new attempts during the back-off');
  forgetSession(svc.id);
});

test('a forced login reuses a session another request already renewed', async () => {
  const svc = svcOf('sf-force');
  const first = await sessionCookies(svc, creds, true);
  const logins = fake.state.logins;
  const second = await sessionCookies(svc, creds, true, ['spamfilter_session=older']);
  assert.equal(second, first, 'no new login');
  assert.equal(fake.state.logins, logins);
  const third = await sessionCookies(svc, creds, true, first);
  assert.notEqual(third, first, 'the session the request used is the current one: log in again');
  assert.equal(fake.state.logins, logins + 1);
  forgetSession(svc.id);
});

test('keepCookies only follows answers to the session we hold', async () => {
  const svc = svcOf('sf-keep');
  const first = await sessionCookies(svc, creds, true);
  keepCookies(svc, ['spamfilter_session=old'], ['spamfilter_session=stale; Path=/']);
  assert.equal(await sessionCookies(svc, creds), first, 'a late answer to another session is ignored');
  keepCookies(svc, first, ['spamfilter_session=; Max-Age=0']);
  assert.equal(await sessionCookies(svc, creds), first, 'deletions are ignored');
  keepCookies(svc, first, ['spamfilter_session=newer; Path=/; HttpOnly']);
  assert.deepEqual(await sessionCookies(svc, creds), ['spamfilter_session=newer']);
  keepCookies({ ...svc, adapter: 'sonarr' }, ['x'], ['spamfilter_session=no']); // other apps: untouched
  assert.deepEqual(await sessionCookies(svc, creds), ['spamfilter_session=newer']);
  forgetSession(svc.id);
});

// ---------- through the auto-login proxy (port mode, like the real Kontrolrum ports) ----------
async function startProxy(svc, c = creds) {
  const auth = { type: 'spamfilter', getCookies: (force, sent) => sessionCookies(svc, c, force, sent), keep: (s, c) => keepCookies(svc, s, c), held: () => heldCookieNames(svc) };
  const srv = http.createServer((req, res) => proxyHttp(req, res, svc, c, '/', true, true, auth));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browserCookies = []; // every Set-Cookie the browser would have received
  const call = (method, path, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = http.request(`${base}${path}`, { method, headers: { ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}), ...headers } }, (res) => {
      browserCookies.push(...[].concat(res.headers['set-cookie'] || []));
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
  return { srv, base, call, browserCookies, close: () => new Promise((r) => { srv.closeAllConnections(); srv.close(r); }) };
}
const csrfOf = (html) => html.match(/name="csrf" value="([^"]+)"/)?.[1];

test('proxy: logged in, POST forms pass CSRF + Origin, cookies rotate, logout/expiry log in again', async () => {
  const svc = svcOf('sf-proxy');
  const p = await startProxy(svc);
  try {
    const logins0 = fake.state.logins;
    let r = await p.call('GET', '/');
    assert.equal(r.status, 200);
    assert.match(r.text, /Logget ind som <b id="who">kontrolrum<\/b>/);
    assert.equal(fake.state.logins, logins0 + 1);
    assert.equal(r.headers['x-frame-options'], 'DENY', 'X-Frame-Options passes unchanged');
    assert.match(r.headers['content-security-policy'] || '', /frame-ancestors 'none'/, "the Spamfilter's CSP is kept on its own port");

    // A form POST as the browser sends it on the proxy origin: Origin = the proxy (or "null" under no-referrer).
    for (const origin of [p.base, 'null']) {
      const page = await p.call('GET', '/');
      r = await p.call('POST', '/settings', { headers: { origin }, body: new URLSearchParams({ csrf: csrfOf(page.text), threshold: '7' }).toString() });
      assert.equal(r.status, 302, `POST with Origin ${origin}`);
      assert.equal(r.headers.location, '/');
      const last = fake.state.posts.at(-1);
      assert.equal(new URL(last.origin).host, last.host, 'the Spamfilter sees its own origin');
      // The flash lives in the renewed session cookie: shown on the next page = the rotation was kept.
      r = await p.call('GET', '/');
      assert.match(r.text, /Gemt: 7/);
    }
    // A wrong token is still refused (the Spamfilter's CSRF check is intact).
    r = await p.call('POST', '/settings', { headers: { origin: p.base }, body: 'csrf=forkert&threshold=1' });
    assert.equal(r.status, 400);

    // Static assets, the service worker and JSON on the proxy port.
    assert.equal((await p.call('GET', '/static/app.js')).status, 200);
    assert.equal((await p.call('GET', '/sw.js')).status, 200);
    assert.equal((await p.call('GET', '/api/stats', { headers: { accept: 'application/json' } })).status, 200);

    // "Log ud" in the Spamfilter: it lands on its login page, and the proxy logs in again quietly.
    const page = await p.call('GET', '/');
    r = await p.call('POST', '/logout', { headers: { origin: 'null' }, body: `csrf=${csrfOf(page.text)}` });
    assert.equal(r.status, 302);
    assert.equal(r.headers.location, '/login');
    const logins1 = fake.state.logins;
    r = await p.call('GET', '/login');
    assert.equal(r.status, 302, 'the login page is skipped');
    assert.equal(r.headers.location, '/');
    assert.equal(fake.state.logins, logins1 + 1);
    r = await p.call('GET', '/');
    assert.match(r.text, /Logget ind som/);

    // Every session revoked ("Log ud overalt" / expiry): the next page and JSON call log in again.
    const page2 = await p.call('GET', '/');
    await p.call('POST', '/logout-all', { headers: { origin: p.base }, body: `csrf=${csrfOf(page2.text)}` });
    r = await p.call('GET', '/');
    assert.equal(r.status, 200);
    assert.match(r.text, /Logget ind som/);
    const page3 = await p.call('GET', '/');
    await p.call('POST', '/logout-all', { headers: { origin: p.base }, body: `csrf=${csrfOf(page3.text)}` });
    r = await p.call('GET', '/api/stats', { headers: { accept: 'application/json' } });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.text).spam, 37);

    // Through all of it (login, rotation, flashes, "Log ud" deleting it) the session cookie never reached the browser.
    assert.ok(fake.state.tick > 0);
    assert.deepEqual(p.browserCookies.filter((c) => /^\s*spamfilter_session=/.test(c)), []);
  } finally {
    await p.close();
    forgetSession(svc.id);
  }
});

test('proxy: with a wrong password the login page is shown, not a loop', async () => {
  const svc = svcOf('sf-proxy-wrong');
  const auth = { type: 'spamfilter', getCookies: (force) => sessionCookies(svc, { loginUser: FAKE.user, loginPass: 'forkert' }, force), keep: (s, c) => keepCookies(svc, s, c), held: () => heldCookieNames(svc) };
  const srv = http.createServer((req, res) => proxyHttp(req, res, svc, creds, '/', true, true, auth));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const failed0 = fake.state.failed;
    const r1 = await fetch(`http://127.0.0.1:${srv.address().port}/`, { redirect: 'manual' });
    assert.equal(r1.status, 302);
    const r2 = await fetch(`http://127.0.0.1:${srv.address().port}/login?next=%2F`, { redirect: 'manual' });
    assert.equal(r2.status, 200);
    assert.match(await r2.text(), /Log ind/);
    assert.equal(fake.state.failed, failed0 + 1, 'one attempt, then the back-off');
    // No server session at all: the browser's own Spamfilter login is still not borrowed.
    await fetch(`http://127.0.0.1:${srv.address().port}/`, { redirect: 'manual', headers: { cookie: 'spamfilter_session=OWNER-OWN-SESSION' } });
    assert.doesNotMatch(fake.state.lastCookie, /OWNER-OWN-SESSION/);
  } finally {
    srv.closeAllConnections(); await new Promise((r) => srv.close(r));
    forgetSession(svc.id);
  }
});

test("proxy: the browser's own Spamfilter login (same host, other port) is neither used nor replaced", async () => {
  const svc = svcOf('sf-proxy-own');
  const p = await startProxy(svc);
  try {
    const own = 'spamfilter_session=OWNER-OWN-SESSION';
    const r = await p.call('GET', '/', { headers: { cookie: `${own}; other=1` } });
    assert.equal(r.status, 200);
    assert.match(r.text, /Logget ind som/);
    assert.doesNotMatch(fake.state.lastCookie, /OWNER-OWN-SESSION/, 'the browser copy is not forwarded');
    assert.match(fake.state.lastCookie, /(^|; )other=1(;|$)/, 'other browser cookies still are');
    assert.equal([].concat(r.headers['set-cookie'] || []).filter((c) => /^spamfilter_session=/.test(c)).length, 0, 'and it is not overwritten');
    assert.deepEqual([...heldCookieNames(svc)], ['spamfilter_session']);
    assert.equal(heldCookieNames({ id: 'x', adapter: 'sonarr', url: 'http://h/' }), null, 'other apps are unchanged');
  } finally {
    await p.close();
    forgetSession(svc.id);
  }
});

// ---------- adapter ----------
test('adapter: metrics, one row per mailbox and the problems', async () => {
  const d = await spamfilter.fetch({ base: fake.url, secrets: { haToken: FAKE.token } });
  assert.equal(d.version, '2.5.0');
  assert.deepEqual(d.metrics.map((m) => [m.label, m.value]), [['Spam i dag', '37'], ['Scannet i dag', '214'], ['Farlige i dag', '1'], ['Bayes', 'aktiv']]);
  assert.equal(d.metrics[2].state, 'warning');
  assert.deepEqual(d.lists[0].items.map((i) => [i.title, i.meta]), [['Anna', '30 spam i dag'], ['Bo', '7 spam i dag']]);
  assert.equal(d.lists[0].items[1].sub, 'Login fejler');
  assert.equal(d.lists[0].items[0].sub, 'Kører · 1 farlig i dag');
  assert.deepEqual(d.alerts, [{ level: 'warning', text: '1 farlig mail ligger stadig i indbakken hos Anna' }]);
});

test('adapter: an sf_ key (Adgang for programmer) and the old sfha_ key both go as Bearer; pasted "Bearer " is fine', async () => {
  for (const haToken of [FAKE.newToken, FAKE.token, `Bearer ${FAKE.newToken}`, ` ${FAKE.token}\n`]) {
    assert.equal((await spamfilter.fetch({ base: fake.url, secrets: { haToken } })).version, '2.5.0', haToken.slice(0, 8));
  }
});

test('adapter: missing or wrong key gives a readable error', async () => {
  await assert.rejects(spamfilter.fetch({ base: fake.url, secrets: {} }), /Mangler API-nøgle/);
  await assert.rejects(spamfilter.fetch({ base: fake.url, secrets: { haToken: 'sfha_forkert' } }), /tjek nøglen/);
});

// ---------- Kontrolrum SSO (Spamfilter 2.9: POST login/kontrolrum) ----------
const ssoCreds = { loginUser: FAKE.user, ssoSecret: FAKE.ssoKey };
const withSso = async (mode, fn) => { fake.state.ssoMode = mode; try { await fn(); } finally { fake.state.ssoMode = 'ok'; } };

test('SSO: the assertion is the shared Kontrolrum format with aud "spamfilter" (same vector as the Spamfilter tests)', () => {
  const a = { v: 1, aud: 'spamfilter', sub: 'kontrolrum', iat: 1763467200, exp: 1763467260, nonce: '0123456789abcdef0123456789abcdef' };
  assert.equal(assertionText(a), 'kontrolrum-sso\n1\nspamfilter\nkontrolrum\n1763467200\n1763467260\n0123456789abcdef0123456789abcdef');
  const signed = ssoAssertion('a'.repeat(64), 'kontrolrum', 'spamfilter', 1763467200 * 1000);
  assert.equal(signed.aud, 'spamfilter');
  assert.equal(signed.exp - signed.iat, 60);
  assert.equal(signed.sig, crypto.createHmac('sha256', 'a'.repeat(64)).update(assertionText(signed)).digest('hex'));
  // The fixed vector, computed independently (Python hmac) in the Spamfilter's tests/test_ui_kontrolrum_sso.py.
  const fixed = { ...a, sig: '9e6d928dae13f90eb74f31e10d25ca48ad62010392610a65d60e9c7c0a20662e' };
  assert.equal(crypto.createHmac('sha256', 'a'.repeat(64)).update(assertionText(fixed)).digest('hex'), fixed.sig);
});

test('SSO: logs in with the key only – no password, no login page', async () => {
  const svc = svcOf('sf-sso');
  const logins0 = fake.state.logins;
  const cookies = await sessionCookies(svc, ssoCreds, true);
  assert.ok(cookies.some((c) => c.startsWith('spamfilter_session=')));
  assert.equal(fake.state.logins, logins0, 'no password login');
  const a = fake.state.sso.at(-1);
  assert.equal(a.aud, 'spamfilter'); assert.equal(a.sub, FAKE.user); assert.equal(a.origin, null);
  assert.match(a.contentType, /application\/json/);
  assert.notEqual(a.nonce, (await sessionCookies(svc, ssoCreds, true), fake.state.sso.at(-1).nonce), 'a new nonce each time');
  assert.deepEqual({ ok: loginState(svc.id).ok, error: loginState(svc.id).error }, { ok: true, error: null });
  forgetSession(svc.id);
});

test('SSO: refusals are said in Danish; a 404 falls back to a stored password', async () => {
  const cases = [
    ['wrong_peer', ssoCreds, /tjek Kontrolrums IP-adresse/],
    ['disabled', ssoCreds, /slået fra i Spamfilteret/],
    ['ok', { loginUser: 'anna', ssoSecret: FAKE.ssoKey }, /må ikke logges ind fra Kontrolrum/],
    ['ok', { loginUser: FAKE.user, ssoSecret: 'b'.repeat(64) }, /afviste SSO-nøglen \(bad_signature\)/],
  ];
  for (const [i, [mode, c, re]] of cases.entries()) {
    const svc = svcOf(`sf-sso-err-${i}`);
    await withSso(mode, async () => { assert.deepEqual(await sessionCookies(svc, c, true), []); });
    assert.match(loginState(svc.id).error, re);
    forgetSession(svc.id);
  }
  for (const mode of ['wrong_peer', 'old']) {
    const svc = svcOf(`sf-sso-fallback-${mode}`);
    const logins0 = fake.state.logins;
    await withSso(mode, async () => { assert.ok((await sessionCookies(svc, { ...ssoCreds, loginPass: FAKE.pass }, true)).length); });
    assert.equal(fake.state.logins, logins0 + 1, `${mode}: the password login was used`);
    forgetSession(svc.id);
  }
});

test('proxy with SSO: a request relayed from the tunnel (CF headers) gets the page, logged in by the key', async () => {
  const svc = svcOf('sf-sso-proxy');
  const p = await startProxy(svc, ssoCreds);
  try {
    const n0 = fake.state.sso.length;
    const r = await p.call('GET', '/', { headers: { 'cf-ray': '8a1b2c3d4e5f-CPH', 'cf-connecting-ip': '203.0.113.7' } });
    assert.equal(r.status, 200);
    assert.match(r.text, /Logget ind som <b id="who">kontrolrum<\/b>/);
    assert.equal(fake.state.sso.length, n0 + 1, 'the handshake itself carries no forwarded headers');
    assert.ok(!p.browserCookies.some((c) => /^spamfilter_session=/.test(c)), 'the session stays on the server');
  } finally { await p.close(); forgetSession(svc.id); }
});
