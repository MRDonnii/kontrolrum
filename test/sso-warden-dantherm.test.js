// Kontrolrum SSO for Dantherm and Kiosk Warden: the recipes sign an assertion when an SSO key is stored, need no password,
// fall back to a stored password on an app without SSO, and say why in Danish when the app refuses.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { sessionCookies, forgetSession, loginState, assertionText } from '../server/formlogin.js';

const KEY = 'c'.repeat(64);
const state = { mode: 'ok', sso: [], passwords: 0 };
const srv = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => {
    const json = (status, o, h = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
    const REFUSALS = { peer: [404, 'wrong_peer'], off: [403, 'sso_disabled'], user: [401, 'unknown_user'], rate: [429, 'rate_limited'] };
    const refuse = () => {
      const r = REFUSALS[state.mode];
      if (r) json(r[0], { error: r[1] });
      return !!r;
    };
    const signed = (aud) => {
      const a = JSON.parse(b);
      state.sso.push(a);
      const good = a.aud === aud && a.sig === crypto.createHmac('sha256', KEY).update(assertionText(a)).digest('hex');
      return good ? a : null;
    };
    if (req.url === '/d/api/auth/kontrolrum' && req.method === 'POST') {
      if (state.mode === 'old') return json(401, { error: 'Log ind igen', login_required: true });
      if (refuse()) return undefined;
      if (!signed('dantherm')) return json(401, { error: 'bad_signature' });
      return json(200, { ok: true, csrf: 'd-csrf', max_age: 43200 }, { 'set-cookie': 'dantherm_session=sso; Path=/; HttpOnly' });
    }
    if (req.url === '/d/api/auth/login' && req.method === 'POST') {
      state.passwords++;
      return json(200, { ok: true, csrf: 'd-pw' }, { 'set-cookie': 'dantherm_session=pw; Path=/; HttpOnly' });
    }
    if (req.url === '/w/login/kontrolrum' && req.method === 'POST') {
      if (state.mode === 'old') { res.writeHead(303, { location: '/login?next=%2Flogin%2Fkontrolrum' }); return res.end(); }
      if (refuse()) return undefined;
      if (!signed('kioskwarden')) return json(401, { error: 'bad_signature' });
      return json(200, { ok: true, user: 'kr' }, { 'set-cookie': 'warden_session=sso; Path=/; HttpOnly' });
    }
    if (req.url === '/w/login' && req.method === 'POST') {
      state.passwords++;
      res.writeHead(303, { location: '/', 'set-cookie': 'warden_session=pw; Path=/; HttpOnly' });
      return res.end();
    }
    if (req.url === '/w/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<head><meta name="warden-csrf" content="w-csrf"></head>'); }
    res.writeHead(404); return res.end();
  });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
test.after(() => new Promise((r) => { srv.closeAllConnections(); srv.close(r); }));
const base = `http://127.0.0.1:${srv.address().port}`;
const APPS = [
  { type: 'dantherm', path: '/d/', aud: 'dantherm', cookie: 'dantherm_session', name: 'Dantherm' },
  { type: 'warden', path: '/w/', aud: 'kioskwarden', cookie: 'warden_session', name: 'Kiosk Warden' },
];
let n = 0;
const svcOf = (app) => ({ id: `${app.type}-${++n}`, name: app.name, url: base + app.path, loginType: app.type });
const withMode = async (mode, fn) => { state.mode = mode; try { return await fn(); } finally { state.mode = 'ok'; } };

for (const app of APPS) {
  test(`${app.name}: logs in with the SSO key and a user name, without a password`, async () => {
    const svc = svcOf(app);
    const before = state.passwords;
    const cookies = await sessionCookies(svc, { loginUser: 'kr', ssoSecret: KEY }, true);
    assert.deepEqual(cookies, [`${app.cookie}=sso`]);
    assert.equal(state.passwords, before, 'no password login');
    const a = state.sso.at(-1);
    assert.deepEqual([a.v, a.aud, a.sub, a.exp - a.iat], [1, app.aud, 'kr', 60]);
    assert.equal(loginState(svc.id).ok, true);
    forgetSession(svc.id);
  });

  test(`${app.name}: a version without SSO and a missing address fall back to the stored password`, async () => {
    for (const mode of ['old', 'peer']) {
      const svc = svcOf(app);
      const before = state.passwords;
      const cookies = await withMode(mode, () => sessionCookies(svc, { loginUser: 'kr', loginPass: 'pw', ssoSecret: KEY }, true));
      assert.deepEqual(cookies, [`${app.cookie}=pw`], mode);
      assert.equal(state.passwords, before + 1, mode);
      forgetSession(svc.id);
    }
  });

  test(`${app.name}: without a stored password a refusal is said in Danish and no password is posted`, async () => {
    const cases = [
      ['peer', KEY, /tjek Kontrolrums IP-adresse/],
      ['off', KEY, /slået fra/],
      ['user', KEY, /må ikke logges ind fra Kontrolrum/],
      ['rate', KEY, /for mange forsøg/],
      ['old', KEY, /kender ikke SSO-nøglen/],
      ['ok', 'd'.repeat(64), /afviste SSO-nøglen \(bad_signature\)/],
    ];
    for (const [mode, secret, expected] of cases) {
      const svc = svcOf(app);
      const before = state.passwords;
      assert.deepEqual(await withMode(mode, () => sessionCookies(svc, { loginUser: 'kr', ssoSecret: secret }, true)), [], mode);
      assert.match(loginState(svc.id).error, expected);
      assert.equal(state.passwords, before, mode);
      forgetSession(svc.id);
    }
  });

  test(`${app.name}: the password path is unchanged without an SSO key`, async () => {
    const svc = svcOf(app);
    const sent = state.sso.length;
    assert.deepEqual(await sessionCookies(svc, { loginUser: 'kr', loginPass: 'pw' }, true), [`${app.cookie}=pw`]);
    assert.equal(state.sso.length, sent, 'no assertion was sent');
    forgetSession(svc.id);
  });
}

// 1.104.0: a Kontrolrum user linked to their own app user (the server's loginFor: loginUser = the link, no loginPass,
// sessionFor = the Kontrolrum user) gets a session of their own as that user, and no password fall-back.
for (const app of APPS) {
  test(`${app.name}: per person – own session, own sub, never the stored password`, async () => {
    const svc = svcOf(app);
    const shared = { loginUser: 'kr', ssoSecret: KEY, loginPass: 'pw' };
    const linked = { loginUser: 'Anna', ssoSecret: KEY, sessionFor: 'u-1' };
    await sessionCookies(svc, shared, true);
    assert.equal(state.sso.at(-1).sub, 'kr');
    await sessionCookies(svc, linked, true);
    assert.equal(state.sso.at(-1).sub, 'Anna');
    assert.equal(loginState(svc.id, 'u-1').ok, true);
    forgetSession(svc.id, 'u-1');
    const before = state.passwords;
    await withMode('old', async () => assert.deepEqual(await sessionCookies(svc, linked, true), []));
    assert.equal(state.passwords, before, 'a linked person never gets the stored user\'s password login');
    assert.equal(loginState(svc.id, 'u-1').ok, false);
    assert.equal(loginState(svc.id).ok, true, 'the shared session is untouched');
    forgetSession(svc.id);
  });
}
