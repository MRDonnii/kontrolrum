// The fixed connection to Home Assistant: Kontrolrum makes its own long-lived token, and never needs a person to log in again.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { HomeAssistant } from '../server/ha.js';

const TOKEN = 'x'.repeat(180);
async function rig(auth, { accept = true, give = TOKEN } = {}) {
  const srv = http.createServer((q, r) => { r.writeHead(accept ? 200 : 401, { 'content-type': 'application/json' }); r.end('{"message":"API running."}'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const store = { auth }; const asked = [];
  const ha = new HomeAssistant({ getSettings: () => ({ ha: { url: `http://127.0.0.1:${srv.address().port}` } }), getAuth: () => store.auth, setAuth: (a) => { store.auth = a; }, wantedEntities: () => new Set() });
  ha.send = async (m) => { asked.push(m); return give; }; ha.fail = () => {};
  return { ha, store, asked, done: () => srv.close() };
}
const oauth = { mode: 'oauth', clientId: 'http://kr/', refreshToken: 'r'.repeat(128), accessToken: 'a', expiresAt: 1 };

test('a browser login becomes a long-lived token, with the login kept as the reserve', async () => {
  const t = await rig({ ...oauth });
  assert.equal(await t.ha.secureLogin(), true);
  assert.equal(t.asked[0].type, 'auth/long_lived_access_token'); assert.equal(t.asked[0].lifespan, 3650);
  assert.equal(t.store.auth.mode, 'token'); assert.equal(t.store.auth.token, TOKEN); assert.equal(t.store.auth.reserve.refreshToken, oauth.refreshToken);
  assert.equal(await t.ha.accessToken(), TOKEN);
  assert.equal(await t.ha.secureLogin(), false, 'only once'); assert.equal(t.asked.length, 1); t.done();
});

test('a token Home Assistant does not accept is never put to use: the login that works stays', async () => {
  const t = await rig({ ...oauth }, { accept: false });
  await assert.rejects(t.ha.secureLogin(), /afviste/); assert.equal(t.store.auth.mode, 'oauth'); t.done();
});

test('a token someone pasted in by hand is left alone', async () => {
  const t = await rig({ mode: 'token', token: 'y'.repeat(180) });
  assert.equal(await t.ha.secureLogin(), false); assert.equal(t.asked.length, 0); t.done();
});

test('a fixed token that is refused falls back to the reserve, which then makes a new one', async () => {
  const t = await rig({ mode: 'token', token: TOKEN, lasting: true, reserve: { mode: 'oauth', clientId: 'http://kr/', refreshToken: 'r'.repeat(128) } });
  await t.ha.onMessage({ type: 'auth_invalid' }, TOKEN);
  assert.equal(t.store.auth.mode, 'oauth'); assert.equal(t.store.auth.refreshToken.length, 128); assert.equal(t.store.auth.token, undefined); t.done();
});

test('a renewal that answers after the login was deleted and the address changed neither brings it back nor reaches the new host', async () => {
  const waiting = []; const hits = { neu: 0 };
  const answer = (r) => () => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify({ access_token: 'n'.repeat(40), expires_in: 1800 })); };
  const old = http.createServer((q, r) => { q.resume(); waiting.push(answer(r)); });
  const neu = http.createServer((q, r) => { hits.neu++; r.writeHead(200); r.end('{}'); });
  await Promise.all([old, neu].map((s) => new Promise((r) => s.listen(0, '127.0.0.1', r))));
  const until = async (n) => { while (waiting.length < n) await new Promise((r) => setTimeout(r, 10)); };
  const cfg = { url: `http://127.0.0.1:${old.address().port}` }; const store = { auth: { ...oauth } };
  const ha = new HomeAssistant({ getSettings: () => ({ ha: cfg }), getAuth: () => store.auth, setAuth: (a) => { store.auth = a; }, wantedEntities: () => new Set() });
  ha.fail = () => {};
  const conn = ha.connect(); const tpl = ha.template('{{ 1 }}').catch((e) => e);
  await until(2);
  // the owner saves a new address and chooses "Slet login" while the old HA is still answering
  cfg.url = `http://127.0.0.1:${neu.address().port}`; delete store.auth; ha.stop();
  waiting.splice(0).forEach((f) => f()); await conn.catch(() => {}); const e = await tpl;
  assert.equal(store.auth, undefined, 'the deleted login stays deleted');
  assert.equal(ha.ws, null, 'no connection is opened'); assert.match(String(e?.message), /ændret undervejs/);
  assert.equal(hits.neu, 0, 'the new host got nothing');
  // two renewals of the same login at once both work (the second is not taken for a changed login)
  store.auth = { ...oauth }; cfg.url = `http://127.0.0.1:${old.address().port}`;
  const two = Promise.all([ha.accessToken(), ha.accessToken()]);
  await until(2); waiting.shift()(); await new Promise((r) => setTimeout(r, 50)); waiting.shift()();
  assert.deepEqual(await two, ['n'.repeat(40), 'n'.repeat(40)]); assert.equal(store.auth.refreshToken, oauth.refreshToken);
  old.closeAllConnections?.(); neu.closeAllConnections?.(); old.close(); neu.close();
});
