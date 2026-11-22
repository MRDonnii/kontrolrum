// Kontrolrum-SSO per person (1.104.0): the signed assertion names the Kontrolrum user's own app user when the admin has
// linked one (Tjenester → <tjeneste> → Login, svc.ssoUsers), else the stored "Automatisk login" user; every Kontrolrum user
// has a session of their own in the app; a linked user is never logged in with the stored password; only users with the
// right get in; the links never reach a non-admin's browser. Unit part: the per-user session jars in server/formlogin.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startFakeSpamfilter, FAKE } from './fake-spamfilter.js';
import { sessionCookies, loginState, ownLoginState, forgetSession, sessionUsers, jarKey, sessionCsrf, checkSession } from '../server/formlogin.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------- the whole server ----------
const free = (port) => new Promise((resolve) => { const s = net.createServer().once('error', () => resolve(false)).listen(port, '0.0.0.0', () => s.close(() => resolve(true))); });
async function freePorts(n) {
  for (let tries = 0; tries < 50; tries++) {
    const base = 20000 + Math.floor(Math.random() * 30000);
    const ports = Array.from({ length: n }, (_, i) => base + i);
    if ((await Promise.all(ports.map(free))).every(Boolean)) return ports;
  }
  throw new Error('Ingen ledige porte');
}

const fake = await startFakeSpamfilter();
fake.state.ssoUsers.add('Anna');
const [PORT, P1, , P3] = await freePorts(4);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kontrolrum-ssoperson-'));
fs.writeFileSync(path.join(dataDir, 'services.json'), JSON.stringify([{ id: 'spamfilter', name: 'Spamfilter', group: 'server', url: fake.url, adapter: 'spamfilter', probe: 'server', monitor: false }]));
fs.writeFileSync(path.join(dataDir, 'secrets.json'), JSON.stringify({ spamfilter: { loginUser: FAKE.user, ssoSecret: FAKE.ssoKey } }));
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PROXY_PORTS: `${P1}-${P3}`, EXTRA_PORTS: '', FRAME_ORIGINS: '', KR_GITHUB_API: 'http://127.0.0.1:9' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = ''; child.stdout.on('data', (c) => { log += c; }); child.stderr.on('data', (c) => { log += c; });
// the server has stopped (and written its last file) before its data folder goes; a hung fetch fails its test, never the file
const exited = new Promise((r) => child.once('exit', r));
test.after(async () => {
  child.kill('SIGTERM');
  await Promise.race([exited, new Promise((r) => setTimeout(r, 5000).unref())]);
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  await fake.close(); fs.rmSync(dataDir, { recursive: true, force: true });
});
let up = false;
for (let i = 0; i < 100 && !up && child.exitCode === null; i++) {
  try { up = (await fetch(`http://127.0.0.1:${PORT}/healthz`, { signal: AbortSignal.timeout(2000) })).ok; } catch { /* starting */ }
  if (!up) await new Promise((r) => setTimeout(r, 100));
}
if (!up) { child.kill('SIGKILL'); await fake.close(); throw new Error(`Kontrolrum startede ikke på port ${PORT}:\n${log}`); }

// ---------- unit: one jar per Kontrolrum user ----------
test('formlogin: with sessionFor each Kontrolrum user gets an own session, the assertion carries their user', async () => {
  const fake = await startFakeSpamfilter();
  try {
    fake.state.ssoUsers.add('Anna');
    const svc = { id: 'sf-unit', name: 'Spamfilter', url: fake.url, adapter: 'spamfilter' };
    const shared = { loginUser: FAKE.user, ssoSecret: FAKE.ssoKey };
    const anna = { ...shared, loginUser: 'Anna', sessionFor: 'u-anna' };
    const bo = { ...shared, sessionFor: 'u-bo' };
    assert.equal(jarKey(svc, anna), 'sf-unit\u0000u-anna');
    assert.equal(jarKey(svc, shared), 'sf-unit');
    const a = await sessionCookies(svc, anna);
    const b = await sessionCookies(svc, bo);
    assert.ok(a.length && b.length);
    assert.notDeepEqual(a, b, 'two people never share a session');
    assert.deepEqual(fake.state.sso.map((x) => x.sub), ['Anna', FAKE.user]);
    assert.deepEqual(await sessionCookies(svc, anna), a, 'the held session is reused');
    assert.equal(fake.state.sso.length, 2);
    assert.deepEqual(sessionUsers('sf-unit').sort(), ['u-anna', 'u-bo']);
    assert.equal(loginState('sf-unit', 'u-anna').ok, true);
    assert.equal(loginState('sf-unit').ok, true, 'without a shared session: the newest per-user state');
    assert.equal(sessionCsrf(jarKey(svc, anna)), null);
    forgetSession('sf-unit', 'u-anna');
    assert.deepEqual(sessionUsers('sf-unit'), ['u-bo'], 'one user forgotten, the other kept');
    forgetSession('sf-unit');
    assert.deepEqual(sessionUsers('sf-unit'), [], 'the whole service forgotten');
    assert.equal(loginState('sf-unit'), null);
  } finally { await fake.close(); }
});

test('formlogin: checkSession keeps a person\'s renewed Spamfilter cookie in their own jar', async () => {
  const fake = await startFakeSpamfilter();
  try {
    const svc = { id: 'sf-warm', name: 'Spamfilter', url: fake.url, adapter: 'spamfilter' };
    const bo = { loginUser: FAKE.user, ssoSecret: FAKE.ssoKey, sessionFor: 'u-bo' };
    const first = await sessionCookies(svc, bo);
    assert.ok(first.length);
    assert.equal(await checkSession(svc, bo), true);
    const after = await sessionCookies(svc, bo);
    assert.notDeepEqual(after, first, 'the rotated cookie from the check is kept');
    assert.equal(fake.state.sso.length, 1, 'no new login');
    assert.equal(ownLoginState('sf-warm', 'u-bo').ok, true);
    assert.equal(ownLoginState('sf-warm', 'u-nobody'), null, 'no fall-back to another session');
  } finally { forgetSession('sf-warm'); await fake.close(); }
});

const api = async (url, { method = 'GET', cookie, body } = {}) => {
  const r = await fetch(`http://127.0.0.1:${PORT}${url}`, { method, redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { r, d: await r.json().catch(() => null) };
};
const cookieOf = (r) => (r.headers.get('set-cookie') || '').split(';')[0];
const open = async (cookie) => {
  const r = await fetch(`http://127.0.0.1:${PORT}/open/spamfilter/`, { redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { cookie, accept: 'text/html' } });
  const text = await r.text();
  return { status: r.status, who: text.match(/id="who">([^<]*)</)?.[1] || null, location: r.headers.get('location') };
};

const people = {};
async function person(username, autologin) {
  const u = await api('/api/users', { method: 'POST', cookie: people.admin.cookie, body: { username, password: 'hemmelig1', role: 'user', groups: ['server'], rights: { control: false, autologin } } });
  assert.equal(u.r.status, 200, JSON.stringify(u.d));
  const cookie = cookieOf((await api('/api/auth/login', { method: 'POST', body: { username, password: 'hemmelig1' } })).r);
  people[username] = { id: u.d.id, cookie };
}

test('server: a linked person is logged in as their own app user, an unlinked one as the stored user', async () => {
  const s = await api('/api/auth/setup', { method: 'POST', body: { username: 'admin', password: 'hemmelig1', name: 'Admin' } });
  assert.equal(s.r.status, 200, log);
  people.admin = { cookie: cookieOf(s.r), id: s.d?.user?.id };
  await person('anna', true); await person('bo', true); await person('carl', false);
  const put = await api('/api/services/spamfilter', { method: 'PUT', cookie: people.admin.cookie, body: { ssoUsers: { [people.anna.id]: ' Anna ' } } });
  assert.equal(put.r.status, 200, JSON.stringify(put.d));
  assert.deepEqual(put.d.ssoUsers, { [people.anna.id]: 'Anna' }, 'trimmed, and shown to the admin');

  const before = fake.state.sso.length;
  assert.equal((await open(people.anna.cookie)).who, 'Anna');
  assert.equal((await open(people.bo.cookie)).who, FAKE.user, 'no link: the stored "Automatisk login" user');
  assert.deepEqual(fake.state.sso.slice(before).map((a) => a.sub), ['Anna', FAKE.user]);
});

test('server: each person keeps their own session – no new login per request, and never the other\'s', async () => {
  const before = fake.state.sso.length;
  for (let i = 0; i < 2; i++) {
    assert.equal((await open(people.anna.cookie)).who, 'Anna');
    assert.equal((await open(people.bo.cookie)).who, FAKE.user);
  }
  assert.equal(fake.state.sso.length, before, 'the sessions are held per person');
});

test('server: rights – without the auto-login right no login is made, and a non-admin never sees the links', async () => {
  const before = fake.state.sso.length;
  const c = await open(people.carl.cookie);
  assert.equal(c.status, 403);
  assert.equal(fake.state.sso.length, before);
  const boot = await api('/api/bootstrap', { cookie: people.anna.cookie });
  const svc = boot.d.services.find((x) => x.id === 'spamfilter');
  assert.ok(svc, 'anna sees the app');
  assert.equal(svc.ssoUsers, undefined, 'the links stay with the admin');
  assert.deepEqual(svc.secretsSet, []);
  assert.doesNotMatch(JSON.stringify(boot.d), new RegExp(FAKE.ssoKey), 'no key to the browser');
  const no = await api('/api/services/spamfilter', { method: 'PUT', cookie: people.anna.cookie, body: { ssoUsers: { [people.anna.id]: 'admin' } } });
  assert.notEqual(no.r.status, 200, 'only an admin may link');
});

test('server: links are checked – one line, a known Kontrolrum user', async () => {
  const bad1 = await api('/api/services/spamfilter', { method: 'PUT', cookie: people.admin.cookie, body: { ssoUsers: { [people.bo.id]: 'x\nkontrolrum' } } });
  assert.equal(bad1.r.status, 400); assert.match(bad1.d.error, /én linje/);
  const bad2 = await api('/api/services/spamfilter', { method: 'PUT', cookie: people.admin.cookie, body: { ssoUsers: { 'no-such-user': 'Anna' } } });
  assert.equal(bad2.r.status, 400); assert.match(bad2.d.error, /ukendt Kontrolrum-bruger/);
  const svc = (await api('/api/bootstrap', { cookie: people.admin.cookie })).d.services.find((x) => x.id === 'spamfilter');
  assert.deepEqual(svc.ssoUsers, { [people.anna.id]: 'Anna' }, 'unchanged after a refused save');
});

test('server: a changed link logs that person in anew, the other keeps their session', async () => {
  fake.state.ssoUsers.add('Bo');
  const before = fake.state.sso.length;
  const put = await api('/api/services/spamfilter', { method: 'PUT', cookie: people.admin.cookie, body: { ssoUsers: { [people.anna.id]: 'Anna', [people.bo.id]: 'Bo' } } });
  assert.equal(put.r.status, 200);
  assert.equal((await open(people.bo.cookie)).who, 'Bo');
  assert.equal((await open(people.anna.cookie)).who, 'Anna');
  assert.deepEqual(fake.state.sso.slice(before).map((a) => a.sub), ['Bo'], 'only bo logged in again');
  // removing every link: back to the stored user
  const clear = await api('/api/services/spamfilter', { method: 'PUT', cookie: people.admin.cookie, body: { ssoUsers: null } });
  assert.equal(clear.r.status, 200); assert.equal(clear.d.ssoUsers, undefined);
  assert.equal((await open(people.anna.cookie)).who, FAKE.user);
});

test('server: fall-back – a linked person is never logged in with the stored user\'s password', async () => {
  const put = await api('/api/services/spamfilter', { method: 'PUT', cookie: people.admin.cookie, body: { ssoUsers: { [people.anna.id]: 'Anna' } } });
  assert.equal(put.r.status, 200);
  fake.state.ssoMode = 'old'; // a Spamfilter without SSO (404): the password is the fall-back
  try {
    const sec = await api('/api/services/spamfilter/secrets', { method: 'PUT', cookie: people.admin.cookie, body: { loginPass: FAKE.pass } });
    assert.equal(sec.r.status, 200);
    assert.equal((await open(people.bo.cookie)).who, FAKE.user, 'unlinked: the stored user with its password, as before');
    const a = await open(people.anna.cookie);
    assert.notEqual(a.who, FAKE.user, 'anna is not let in as the stored user');
    assert.equal(a.who, null);
  } finally { fake.state.ssoMode = 'ok'; }
});

test('server: SSO key removed – a linked person sees the app\'s login page, never the stored user\'s session', async () => {
  // anna is still linked (Anna) and the stored user has a password from the fall-back test; "Gem og test" starts anew
  // (her refused attempt from the fall-back test is forgotten)
  assert.equal((await api('/api/services/spamfilter/secrets', { method: 'PUT', cookie: people.admin.cookie, body: {} })).r.status, 200);
  assert.equal((await open(people.anna.cookie)).who, 'Anna');
  const off = await api('/api/services/spamfilter/secrets', { method: 'PUT', cookie: people.admin.cookie, body: { ssoSecret: '' } });
  assert.equal(off.r.status, 200, JSON.stringify(off.d));
  try {
    assert.equal((await open(people.bo.cookie)).who, FAKE.user, 'unlinked: the stored user with its password, as before');
    const a = await open(people.anna.cookie);
    assert.notEqual(a.who, FAKE.user, 'anna is not let in as the stored user');
    assert.equal(a.status, 403);
    const svc = (await api('/api/bootstrap', { cookie: people.anna.cookie })).d.services.find((x) => x.id === 'spamfilter');
    assert.equal(svc.autoLogin, false);
  } finally {
    const on = await api('/api/services/spamfilter/secrets', { method: 'PUT', cookie: people.admin.cookie, body: { ssoSecret: FAKE.ssoKey } });
    assert.equal(on.r.status, 200);
  }
  assert.equal((await open(people.anna.cookie)).who, 'Anna', 'with the key back: her own app user again');
});

test('server: a lost right drops the person\'s session at once', async () => {
  assert.equal((await open(people.anna.cookie)).who, 'Anna');
  const off = await api(`/api/users/${people.anna.id}`, { method: 'PUT', cookie: people.admin.cookie, body: { rights: { autologin: false } } });
  assert.equal(off.r.status, 200, JSON.stringify(off.d));
  assert.equal((await open(people.anna.cookie)).status, 403);
  await api(`/api/users/${people.anna.id}`, { method: 'PUT', cookie: people.admin.cookie, body: { rights: { autologin: true } } });
  const before = fake.state.sso.length;
  assert.equal((await open(people.anna.cookie)).who, 'Anna');
  assert.deepEqual(fake.state.sso.slice(before).map((x) => x.sub), ['Anna'], 'the old session was dropped: a new login');
});

test('server: "Gem og test" tests the stored user; the admin\'s own link is shown apart', async () => {
  // the admin linked to an app user without the tick in Spamfilter: their own login fails, "Automatisk login" still works
  const link = await api('/api/services/spamfilter', { method: 'PUT', cookie: people.admin.cookie, body: { ssoUsers: { [people.anna.id]: 'Anna', [people.admin.id]: 'NoTick' } } });
  assert.equal(link.r.status, 200, JSON.stringify(link.d));
  const sec = await api('/api/services/spamfilter/secrets', { method: 'PUT', cookie: people.admin.cookie, body: {} });
  assert.equal(sec.r.status, 200);
  assert.equal(sec.d.loginStatus?.ok, true, 'the stored user is tested');
  assert.equal((await open(people.admin.cookie)).who, null);
  const svc = (await api('/api/bootstrap', { cookie: people.admin.cookie })).d.services.find((x) => x.id === 'spamfilter');
  assert.equal(svc.loginStatus?.ok, true, 'the banner is about Automatisk login');
  assert.equal(svc.ownLoginStatus?.ok, false, 'the admin\'s own link is shown on its own');
  assert.equal(svc.ownSsoUser, 'NoTick');
  const reset = await api('/api/services/spamfilter', { method: 'PUT', cookie: people.admin.cookie, body: { ssoUsers: { [people.anna.id]: 'Anna' } } });
  assert.equal(reset.r.status, 200);
});

test('server: a deleted Kontrolrum user loses their link', async () => {
  const del = await api(`/api/users/${people.anna.id}`, { method: 'DELETE', cookie: people.admin.cookie });
  assert.equal(del.r.status, 200);
  const svc = (await api('/api/bootstrap', { cookie: people.admin.cookie })).d.services.find((x) => x.id === 'spamfilter');
  assert.equal(svc.ssoUsers, undefined);
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'services.json'), 'utf8')).find((x) => x.id === 'spamfilter');
  assert.equal(saved.ssoUsers, undefined);
});
