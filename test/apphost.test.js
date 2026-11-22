import test from 'node:test';
import assert from 'node:assert/strict';
import { slug, appHostName, appSlugFromHost, isLanUrl, safeNext, AppHosts } from '../server/apphost.js';
import { canEmbed, embedSrc } from '../public/embed.js';

test('names: kr-<id>.<domain> and back', () => {
  assert.equal(slug('AdGuard_Home'), 'adguard-home');
  assert.equal(appHostName('unraid', 'example.com'), 'kr-unraid.example.com');
  assert.equal(appSlugFromHost('kr-unraid.example.com', 'example.com'), 'unraid');
  assert.equal(appSlugFromHost('KR-Unraid.example.com:443', 'example.com'), 'unraid');
  assert.equal(appSlugFromHost('kontrolrum.example.com', 'example.com'), null);
  assert.equal(appSlugFromHost('kr-a.b.example.com', 'example.com'), null);
  assert.equal(appSlugFromHost('kr-unraid.example.com.evil.com', 'example.com'), null);
  assert.equal(appSlugFromHost('kr-unraid.example.com', ''), null);
});

test('only home-network apps get a name', () => {
  for (const u of ['http://192.168.1.10:8080/', 'https://192.168.1.2/', 'http://kontrolrum.local/', 'http://nas/', 'http://172.20.0.3/']) assert.equal(isLanUrl(u), true, u);
  for (const u of ['https://github.com/', 'https://ha.example.com/', 'ftp://192.168.1.1/', 'nonsense', 'http://172.40.0.1/']) assert.equal(isLanUrl(u), false, u);
});

test('next stays on the app', () => {
  assert.equal(safeNext('/a?b=1'), '/a?b=1');
  for (const n of ['//evil.com/', '/\\evil.com', 'https://evil.com/', '', null]) assert.equal(safeNext(n), '/');
});

test('tickets: one use, one app, one minute', () => {
  const a = new AppHosts();
  const t = a.ticket('key1', 'unraid');
  assert.equal(a.enter(t, 'adguard'), null);
  const t2 = a.ticket('key1', 'unraid');
  const sid = a.enter(t2, 'unraid');
  assert.ok(sid);
  assert.equal(a.enter(t2, 'unraid'), null);
  assert.equal(a.sessionKey(sid, 'unraid'), 'key1');
  assert.equal(a.sessionKey(sid, 'adguard'), null);
  const t3 = a.ticket('key1', 'unraid');
  a.tickets.get(t3).exp = Date.now() - 1;
  assert.equal(a.enter(t3, 'unraid'), null);
});

test('through the tunnel: shown inside Kontrolrum on its own name', () => {
  const pub = { protocol: 'https:', hostname: 'kontrolrum.example.com' };
  const svc = { id: 'spamfilter', embed: true, url: 'http://192.168.1.10:8090/', openPort: 8488, hostOpen: true };
  assert.equal(canEmbed(svc, pub), true);
  assert.equal(embedSrc(svc, pub), '/api/open/spamfilter');
  assert.equal(canEmbed({ ...svc, hostOpen: false }, pub), false);
  assert.equal(embedSrc(svc, { protocol: 'http:', hostname: 'kontrolrum.local' }), 'http://kontrolrum.local:8488/');
});
