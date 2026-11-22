// FleetDeck (was WinStyring) (the owner's PC and image deployment app): the status adapter (X-Api-Key, figures, deployments, warnings as
// problems), the auto-login recipe, X-Forwarded-Prefix under /open/<id>/ with pages passed unchanged, and ?embed=1 in the frame.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fleetdeck } from '../server/adapters/fleetdeck.js';
import { adapters } from '../server/adapters/index.js';
import { proxyHttp } from '../server/proxy.js';
import { loginType, looksLoggedOut, sessionCookies, forgetSession, loginState } from '../server/formlogin.js';
import { embedSrc, canEmbed } from '../public/embed.js';

const KEY = 'ws_test_key';
// a key in the shared format (FleetDeck's "Adgang for programmer"): a new FleetDeck takes it as Bearer (and as X-Api-Key)
const NEW_KEY = `fd_${'A'.repeat(43)}`;
const STATUS = {
  version: '2.0.0', machines: { total: 3, online: 2, offline: 1, busy: 1 }, jobs: { running: 1, queued: 2, failed24h: 1 },
  deployments: [{ machine: 'KIOSK', image: 'Ubuntu 24.04 Desktop', state: 'running', progress: 42, eta: null }, { machine: 'PC-02', image: 'Windows 11', state: 'queued', progress: null, eta: null }],
  activity: [
    { machine: 'KIOSK', type: 'upgrade', title: 'Opdatér alt', state: 'running', progress: 35, step: 'Opdaterer pakker · Sætter op: firefox', since: new Date(Date.now() - 20 * 60e3).toISOString() },
    { machine: 'ARBEJDS-PC', type: 'script', title: 'Ryd op', state: 'waiting', progress: null, step: null, since: new Date(Date.now() - 5 * 60e3).toISOString() },
  ],
  alerts: [{ level: 'warning', title: 'PC-02: disk næsten fuld', since: '2026-11-11T21:00:00Z' }, { level: 'critical', title: 'PC-03: svarer ikke', since: '2026-11-11T21:15:35Z' }, { level: 'info', title: 'ignoreres' }],
  updated: '2026-11-11T22:15:51Z',
};
const seen = [];
const srv = http.createServer((req, res) => {
  seen.push({ url: req.url, prefix: req.headers['x-forwarded-prefix'] || null, cookie: req.headers.cookie || '', auth: req.headers.authorization || null, xkey: req.headers['x-api-key'] || null });
  if (req.url === '/api/kontrolrum/status') {
    if (req.headers['x-api-key'] !== KEY && req.headers.authorization !== `Bearer ${NEW_KEY}`) { res.writeHead(401); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(STATUS));
  }
  if (req.url === '/api/auth/login' && req.method === 'POST') {
    let b = ''; req.on('data', (c) => { b += c; });
    return req.on('end', () => {
      const j = JSON.parse(b || '{}');
      if (j.username === 'admin' && j.password === 'pw') { res.writeHead(200, { 'set-cookie': 'ws_session=abc; HttpOnly; SameSite=Lax; Path=/', 'content-type': 'application/json' }); return res.end('{}'); }
      res.writeHead(j.username === 'locked' ? 429 : 401); return res.end();
    });
  }
  if (req.url === '/api/auth/me') { if (/ws_session=abc/.test(req.headers.cookie || '')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"user":"admin"}'); } res.writeHead(401); return res.end(); }
  const pre = req.headers['x-forwarded-prefix'] || '';
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><base href="${pre}/"><link href="/manifest.webmanifest" rel="manifest"><script src="assets/index.js"></script>`);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}/`;
test.after(() => new Promise((r) => { srv.closeAllConnections(); srv.close(r); }));

test('adapter: figures, running jobs and deployments, only CRITICAL alerts are problems – warnings are told quietly', async () => {
  const d = await fleetdeck.fetch({ base, secrets: { apiKey: KEY } });
  assert.equal(d.version, '2.0.0');
  // a machine that is off and failed jobs are plain figures (no warning colour)
  assert.deepEqual(d.metrics.map((m) => [m.label, m.value, m.state]), [['Maskiner online', '2 / 3', undefined], ['Optaget', '1', undefined], ['Job kører', '1', undefined], ['I kø', '2', undefined], ['Fejlede 24 t', '1', undefined]]);
  // I gang: the running job (step, %, start in the house's time) and the installing deployment – as now rows with a bar
  // (times in the house's clock: today = "HH.MM"; a job started just before midnight would carry its date – hence the pattern)
  const T = /^(\d{1,2}\. [a-zæøå]+\.? )?\d\d\.\d\d$/;
  assert.deepEqual(d.now.map((n) => [n.title, n.progress]), [['KIOSK: Opdatér alt', 0.35], ['KIOSK: Ubuntu 24.04 Desktop', 0.42]]);
  const [s1, s2] = d.now.map((n) => n.sub);
  assert.match(s1, /^Opdaterer pakker · Sætter op: firefox · 35 % · startet /); assert.match(s1.split('startet ')[1], T);
  assert.equal(s2, 'installerer · 42 %');
  assert.deepEqual(d.lists.filter((l) => l.title !== 'Advarsler').map((l) => [l.title, l.items.map((i) => i.title)]), [['I gang', ['KIOSK: Opdatér alt', 'KIOSK: Ubuntu 24.04 Desktop']], ['Venter', ['ARBEJDS-PC: Ryd op', 'PC-02: Windows 11']]]);
  assert.deepEqual(d.lists[0].items.map((i) => i.meta), ['35 %', '42 %']);
  assert.match(d.lists[1].items[0].meta, /^siden /); assert.match(d.lists[1].items[0].meta.slice(6), T);
  assert.equal(d.lists[1].items[0].sub, 'venter'); assert.equal(d.lists[1].items[1].meta, '');
  assert.deepEqual(d.alerts.map((a) => [a.level, a.text]), [['critical', 'PC-03: svarer ikke']]);
  assert.deepEqual(d.warnings.map((a) => a.text), ['PC-02: disk næsten fuld']);
  assert.equal(d.problem, true);
  assert.deepEqual(d.lists.find((l) => l.title === 'Advarsler').items.map((i) => i.title), ['PC-02: disk næsten fuld']);
  // only warnings: seen, but no problem
  const s3 = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify({ ...STATUS, alerts: [{ level: 'warning', title: 'KIOSK: Tjenester er stoppet' }] })); });
  await new Promise((r) => s3.listen(0, '127.0.0.1', r));
  try {
    const w = await fleetdeck.fetch({ base: `http://127.0.0.1:${s3.address().port}/`, secrets: { apiKey: 'x' } });
    assert.equal(w.problem, false); assert.deepEqual(w.alerts, []); assert.equal(w.warnings.length, 1);
  } finally { s3.closeAllConnections(); s3.close(); }
  assert.equal(seen.at(-1).url, '/api/kontrolrum/status');
});

test('adapter: an fd_ key goes as Authorization: Bearer, the old key still as X-Api-Key (unchanged)', async () => {
  const d = await fleetdeck.fetch({ base, secrets: { apiKey: NEW_KEY } });
  assert.equal(d.version, '2.0.0');
  assert.deepEqual([seen.at(-1).auth, seen.at(-1).xkey], [`Bearer ${NEW_KEY}`, null], 'the new key never in X-Api-Key');
  await fleetdeck.fetch({ base, secrets: { apiKey: ` Bearer ${NEW_KEY} ` } });
  assert.equal(seen.at(-1).auth, `Bearer ${NEW_KEY}`, 'pasted with "Bearer " in front');
  await fleetdeck.fetch({ base, secrets: { apiKey: KEY } });
  assert.deepEqual([seen.at(-1).auth, seen.at(-1).xkey], [null, KEY], 'the old key exactly as before');
  assert.ok(!seen.some((x) => x.url.includes(KEY) || x.url.includes(NEW_KEY)), 'never in the URL');
});

test('adapter: no key, a wrong key and an unexpected answer say so in words; no warnings = no problem', async () => {
  await assert.rejects(fleetdeck.fetch({ base, secrets: {} }), /Mangler API-nøgle/);
  await assert.rejects(fleetdeck.fetch({ base, secrets: { apiKey: 'old' } }), /Nøglen blev afvist/);
  const quiet = { ...STATUS, alerts: [], deployments: [], activity: [], machines: { total: 2, online: 2, offline: 0, busy: 0 }, jobs: { running: 0, queued: 0, failed24h: 0 } };
  const s2 = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify(q.url.includes('status') ? quiet : {})); });
  await new Promise((r) => s2.listen(0, '127.0.0.1', r));
  try {
    const d = await fleetdeck.fetch({ base: `http://127.0.0.1:${s2.address().port}/`, secrets: { apiKey: 'x' } });
    assert.equal(d.problem, false); assert.deepEqual(d.now, []); assert.deepEqual(d.lists, []);
    assert.equal(d.metrics.some((m) => m.label === 'Optaget'), false);
  } finally { s2.closeAllConnections(); s2.close(); }
});

test('login: the recipe gets the session cookie; 401 is "logged out"; a lockout (429) is said in words', async () => {
  const svc = { id: 'ws-login', url: base, loginType: 'fleetdeck', adapter: 'fleetdeck' };
  assert.equal(loginType(svc), 'fleetdeck');
  assert.equal(loginType({ ...svc, loginType: 'winstyring', adapter: 'winstyring' }), 'fleetdeck', 'old name still works');
  assert.equal(adapters.winstyring, adapters.fleetdeck, 'old adapter name is an alias');
  assert.deepEqual(await sessionCookies(svc, { loginUser: 'admin', loginPass: 'pw' }, true), ['ws_session=abc']);
  forgetSession(svc.id);
  assert.deepEqual(await sessionCookies({ ...svc, id: 'ws-bad' }, { loginUser: 'admin', loginPass: 'nej' }, true), []);
  assert.match(loginState('ws-bad').error, /Login afvist/);
  assert.deepEqual(await sessionCookies({ ...svc, id: 'ws-lock' }, { loginUser: 'locked', loginPass: 'x' }, true), []);
  assert.match(loginState('ws-lock').error, /låst login/);
  assert.equal(looksLoggedOut('fleetdeck', 401), true);
  assert.equal(looksLoggedOut('fleetdeck', 302, '/login'), false);
  for (const id of ['ws-bad', 'ws-lock']) forgetSession(id);
});

test('proxy under /open/<id>/: X-Forwarded-Prefix is sent and the page passes unchanged (no prefix twice); other apps are rewritten as before', async () => {
  const run = async (svc) => {
    const p = http.createServer((req, res) => proxyHttp(req, res, svc, null, `/open/${svc.id}/`, false, false, null));
    await new Promise((r) => p.listen(0, '127.0.0.1', r));
    try { return await (await fetch(`http://127.0.0.1:${p.address().port}/open/${svc.id}/`)).text(); } finally { p.closeAllConnections(); p.close(); }
  };
  const html = await run({ id: 'fleetdeck', url: base, adapter: 'fleetdeck', loginType: 'fleetdeck' });
  assert.equal(seen.at(-1).prefix, '/open/fleetdeck');
  assert.match(html, /<base href="\/open\/fleetdeck\/">/);
  assert.match(html, /href="\/manifest\.webmanifest"/);                       // its own business – not rewritten
  const other = await run({ id: 'other', url: base });
  assert.equal(seen.at(-1).prefix, null);
  assert.match(other, /href="\/open\/other\/manifest\.webmanifest"/);
});

test('the frame: embedQuery is added to the iframe address at home and through the tunnel; without it nothing changes', () => {
  const svc = { id: 'fleetdeck', url: 'http://192.168.1.29:8585/', embed: true, openPort: 8499, openUrl: '/', embedQuery: 'embed=1' };
  assert.equal(embedSrc(svc, { protocol: 'http:', hostname: 'kontrolrum.local' }), 'http://kontrolrum.local:8499/?embed=1');
  assert.equal(embedSrc(svc, { protocol: 'https:', hostname: 'kontrolrum.example.com' }), '/api/open/fleetdeck?next=%2F%3Fembed%3D1');
  assert.equal(embedSrc({ ...svc, openUrl: '/x?a=1' }, { protocol: 'http:', hostname: '192.168.1.10' }), 'http://192.168.1.10:8499/x?a=1&embed=1');
  const plain = { ...svc, embedQuery: undefined };
  assert.equal(embedSrc(plain, { protocol: 'http:', hostname: 'kontrolrum.local' }), 'http://kontrolrum.local:8499/');
  assert.equal(embedSrc(plain, { protocol: 'https:', hostname: 'kontrolrum.example.com' }), '/api/open/fleetdeck');
  // a prefix-aware app (prefixOpen) runs under /open/<id>/ on Kontrolrum's own host through the tunnel – no kr-<id> name needed
  const pre = { ...svc, prefixOpen: true, proxyPath: '/open/fleetdeck/', hostOpen: false };
  const pub = { protocol: 'https:', hostname: 'kontrolrum.example.com' };
  assert.equal(embedSrc(pre, pub), '/open/fleetdeck/?embed=1');
  assert.equal(canEmbed(pre, pub), true);
  assert.equal(canEmbed({ ...pre, proxyPath: undefined }, pub), false, 'without auto-login there is nothing to frame');
  // once kr-<id> exists in DNS (hostOpen), it opens on its own name like every other app
  assert.equal(embedSrc({ ...pre, hostOpen: true }, pub), '/api/open/fleetdeck?next=%2F%3Fembed%3D1');
});

test('the session watch: a FleetDeck session that ran out is logged in again ahead of time, a live one is left alone', async () => {
  const { checkSession, forgetSession } = await import('../server/formlogin.js');
  let logins = 0; let meCalls = 0;
  const srv = http.createServer((req, res) => {
    if (req.url === '/api/auth/login') { logins++; res.writeHead(200, { 'set-cookie': `fd=${logins}; Path=/; HttpOnly`, 'content-type': 'application/json' }); return res.end('{}'); }
    if (req.url === '/api/auth/me') { meCalls++; const ok = (req.headers.cookie || '').includes(`fd=${logins}`) && meCalls > 1; res.writeHead(ok ? 200 : 401); return res.end(); }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const svc = { id: 'fd-warm', url: `http://127.0.0.1:${srv.address().port}/`, adapter: 'fleetdeck', loginType: 'fleetdeck' };
  const creds = { loginUser: 'u', loginPass: 'p' };
  try {
    assert.equal(await checkSession(svc, creds), true, 'the first answer was 401: logged in again');
    assert.equal(logins, 2);
    assert.equal(await checkSession(svc, creds), true, 'still logged in');
    assert.equal(logins, 2, 'no extra login while the session holds');
    assert.equal(await checkSession({ ...svc, adapter: 'rutorrent', loginType: 'basic' }, creds), null, 'only form logins have a check (Basic needs none)');
  } finally { forgetSession(svc.id); srv.close(); }
});
