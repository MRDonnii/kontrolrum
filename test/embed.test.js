// "Vis inde i Kontrolrum" (embed): which origins may frame an app, how its headers are rewritten (only for embed
// services), and how the browser builds the iframe address from its own host – against test/fake-spamfilter.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startFakeSpamfilter, FAKE } from './fake-spamfilter.js';
import { sessionCookies, forgetSession, keepCookies, heldCookieNames } from '../server/formlogin.js';
import { proxyHttp } from '../server/proxy.js';
import { DEFAULT_FRAME_ORIGINS, parseOrigins, requestHostname, frameAncestors, setFrameAncestors, allowFraming } from '../server/embed.js';
import { canEmbed, embedSrc, appHash, appFromHash } from '../public/embed.js';

const fake = await startFakeSpamfilter();
test.after(() => fake.close());
const creds = { loginUser: FAKE.user, loginPass: FAKE.pass };

// ---------- frame-ancestors ----------
test('parseOrigins: origins only, default ports dropped, junk ignored', () => {
  assert.deepEqual(parseOrigins(['http://kontrolrum.local/', 'http://192.168.1.10:8470/x', 'http://a:80', 'ftp://x', 'nope', '', 'http://b:81,http://c']),
    ['http://kontrolrum.local', 'http://192.168.1.10:8470', 'http://a', 'http://b:81', 'http://c']);
  // nothing of a particular network is built in: the origins come from the local setup (settings.embed.frameOrigins)
  assert.deepEqual(DEFAULT_FRAME_ORIGINS, []);
});

test('requestHostname: plain hosts only', () => {
  assert.equal(requestHostname('kontrolrum.local:8488'), 'kontrolrum.local');
  assert.equal(requestHostname('KONTROLRUM.local'), 'kontrolrum.local');
  assert.equal(requestHostname('192.168.1.10:8488'), '192.168.1.10');
  assert.equal(requestHostname('[::1]:8488'), '[::1]');
  for (const bad of ['', undefined, "x'; script-src *", 'a b', 'a,b', 'u@h', 'h/x']) assert.equal(requestHostname(bad), null, String(bad));
});

test('frameAncestors: exactly the Kontrolrum origins on the host the port was opened on', () => {
  const SITE = ['http://kontrolrum.local', 'http://192.168.1.28', 'http://192.168.1.10:8470'];
  const o = { origins: SITE, port: 8470 };
  assert.deepEqual(frameAncestors('kontrolrum.local:8488', o), ['http://kontrolrum.local', 'http://kontrolrum.local:8470']);
  assert.deepEqual(frameAncestors('192.168.1.28:8488', o), ['http://192.168.1.28', 'http://192.168.1.28:8470']);
  assert.deepEqual(frameAncestors('192.168.1.10:8488', o), ['http://192.168.1.10:8470'], 'not 192.168.1.10:80 (that is Unraid, not Kontrolrum)');
  assert.deepEqual(frameAncestors('localhost:8488', o), ['http://localhost:8470']);
  assert.deepEqual(frameAncestors('127.0.0.1:8488', { ...o, origins: parseOrigins([...SITE, 'http://127.0.0.1:9000']) }), ['http://127.0.0.1:9000', 'http://127.0.0.1:8470']);
  assert.deepEqual(frameAncestors("evil'; x", o), [], 'odd Host: nothing is allowed (the app keeps its own "do not frame")');
});

test('setFrameAncestors replaces only frame-ancestors and keeps every other directive', () => {
  const sf = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
  const out = setFrameAncestors(sf, ['http://kontrolrum.local', 'http://kontrolrum.local:8470']);
  assert.equal(out, "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors http://kontrolrum.local http://kontrolrum.local:8470; base-uri 'none'; form-action 'self'");
  // The mail preview's sandbox stays.
  assert.match(setFrameAncestors("default-src 'none'; sandbox; frame-ancestors 'none'", ['http://a']), /^default-src 'none'; sandbox; frame-ancestors http:\/\/a$/);
  assert.equal(setFrameAncestors("default-src 'self'", ['http://a']), "default-src 'self'; frame-ancestors http://a", 'added when missing');
  assert.equal(setFrameAncestors("frame-ancestors 'none'; frame-ancestors 'self'", ['http://a']), 'frame-ancestors http://a', 'duplicates go');
  assert.equal(setFrameAncestors("a 'self'; frame-ancestors 'none', b 'self'", ['http://a']), "a 'self'; frame-ancestors http://a, b 'self'; frame-ancestors http://a", 'each policy');
  assert.equal(setFrameAncestors("a 'self'", ['http://a'], false), "a 'self'", 'report-only: never added');
});

test('allowFraming: X-Frame-Options goes, CSP frame-ancestors set; no ancestors = untouched', () => {
  const h = { 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'self'; frame-ancestors 'none'", 'content-security-policy-report-only': "frame-ancestors 'none'", 'x-content-type-options': 'nosniff' };
  allowFraming(h, ['http://k']);
  assert.deepEqual(h, { 'content-security-policy': "default-src 'self'; frame-ancestors http://k", 'content-security-policy-report-only': ['frame-ancestors http://k'], 'x-content-type-options': 'nosniff' });
  assert.deepEqual(allowFraming({ 'x-frame-options': 'DENY' }, ['http://k']), { 'content-security-policy': 'frame-ancestors http://k' }, 'a CSP with only frame-ancestors when the app has none');
  const keep = { 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'" };
  assert.deepEqual(allowFraming({ ...keep }, []), keep);
  assert.deepEqual(allowFraming({ ...keep }, null), keep);
});

// ---------- the browser side (public/embed.js) ----------
test('the iframe address is built from the page\'s own host', () => {
  const svc = { id: 'spamfilter', url: 'http://192.168.1.10:18080/', embed: true, openPort: 8488, openUrl: '/' };
  assert.equal(embedSrc(svc, { protocol: 'http:', hostname: 'kontrolrum.local' }), 'http://kontrolrum.local:8488/');
  assert.equal(embedSrc(svc, { protocol: 'http:', hostname: '192.168.1.10' }), 'http://192.168.1.10:8488/');
  assert.equal(embedSrc(svc, { protocol: 'http:', hostname: '192.168.1.28' }), 'http://192.168.1.28:8488/');
  assert.equal(embedSrc({ ...svc, openUrl: '/x?y=1' }, { protocol: 'http:', hostname: 'localhost' }), 'http://localhost:8488/x?y=1');
  assert.equal(canEmbed(svc), true);
  assert.equal(canEmbed({ ...svc, openPort: undefined, openUrl: '/open/spamfilter/' }), false, 'no own port: new tab as before');
  assert.equal(canEmbed({ ...svc, embed: false }), false, 'not embed (or no rights: the server sends embed: false)');
  assert.equal(canEmbed(null), false);
});

test('deep link #app/<id>', () => {
  assert.equal(appHash('spamfilter'), '#app/spamfilter');
  assert.equal(appFromHash('#app/spamfilter'), 'spamfilter');
  assert.equal(appFromHash('#app/spam%20filter/'), 'spam filter');
  for (const h of ['', '#', '#k=server', '#spamfilter', '#app/', '#app/a/b', '#app/a&k=1', '#app/%E0']) assert.equal(appFromHash(h), null, h);
});

// ---------- through the proxy in port mode: only embed services change ----------
async function proxyOn(svc, frame) {
  const auth = { type: 'spamfilter', getCookies: (force, sent) => sessionCookies(svc, creds, force, sent), keep: (s, c) => keepCookies(svc, s, c), held: () => heldCookieNames(svc) };
  const srv = http.createServer((req, res) => proxyHttp(req, res, svc, creds, '/', true, true, auth, frame));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${srv.address().port}`, close: () => new Promise((r) => { srv.closeAllConnections(); srv.close(r); forgetSession(svc.id); }) };
}

test('proxy: an embed service may be framed by Kontrolrum only; everything else in its CSP is kept', async () => {
  const p = await proxyOn({ id: 'emb', name: 'Spamfilter', url: fake.url, apiUrl: fake.url, adapter: 'spamfilter' }, ['http://kontrolrum.local', 'http://kontrolrum.local:8470']);
  try {
    for (const path of ['/', '/login', '/static/app.js', '/guide.pdf', '/does-not-exist']) {
      const r = await fetch(`${p.base}${path}`, { redirect: 'manual' });
      assert.equal(r.headers.get('x-frame-options'), null, `${path}: no X-Frame-Options`);
      assert.equal(r.headers.get('content-security-policy'), "default-src 'self'; frame-ancestors http://kontrolrum.local http://kontrolrum.local:8470; form-action 'self'", path);
    }
    const r = await fetch(`${p.base}/`);
    assert.match(await r.text(), /Logget ind som/);
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer', 'other security headers pass unchanged');
    assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin');
    const pdf = await fetch(`${p.base}/guide.pdf`);
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.match(pdf.headers.get('content-disposition'), /attachment/);
    assert.match(await pdf.text(), /^%PDF/);
  } finally { await p.close(); }
});

test('proxy: other services (no embed) keep X-Frame-Options and their own CSP untouched', async () => {
  for (const frame of [null, undefined, []]) {
    const p = await proxyOn({ id: `plain-${String(frame)}`, name: 'Spamfilter', url: fake.url, apiUrl: fake.url, adapter: 'spamfilter' }, frame);
    try {
      const r = await fetch(`${p.base}/`);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('x-frame-options'), 'DENY');
      assert.equal(r.headers.get('content-security-policy'), "default-src 'self'; frame-ancestors 'none'; form-action 'self'");
    } finally { await p.close(); }
  }
});

test("allowFraming keeps an app's own frames: SAMEORIGIN or frame-ancestors 'self' adds 'self' (HA ingress, Zigbee2MQTT)", () => {
  const anc = ['http://192.168.1.10:8470'];
  assert.deepEqual(allowFraming({ 'x-frame-options': 'SAMEORIGIN' }, anc), { 'content-security-policy': "frame-ancestors 'self' http://192.168.1.10:8470" });
  assert.deepEqual(allowFraming({ 'x-frame-options': ['sameorigin'] }, anc)['content-security-policy'], "frame-ancestors 'self' http://192.168.1.10:8470");
  assert.equal(allowFraming({ 'content-security-policy': "default-src 'self'; frame-ancestors 'self'" }, anc)['content-security-policy'], "default-src 'self'; frame-ancestors 'self' http://192.168.1.10:8470");
  assert.equal(allowFraming({ 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'" }, anc)['content-security-policy'], 'frame-ancestors http://192.168.1.10:8470', "an app that framed nothing doesn't get 'self'");
  assert.equal(allowFraming({ 'content-security-policy': "default-src 'self'" }, anc)['content-security-policy'], "default-src 'self'; frame-ancestors http://192.168.1.10:8470", "'self' in other directives doesn't count");
  assert.deepEqual(anc, ['http://192.168.1.10:8470'], 'the shared ancestors list is not changed');
});
