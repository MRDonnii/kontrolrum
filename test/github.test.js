// GitHub adapter (server/adapters/github.js) against a fake API: answers and failures are remembered (a private repo
// without a token is not asked again at every poll), the anonymous reserve of the house is never used, the last good
// answer survives failures, and a new token asks again at once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeGithub } from '../server/adapters/github.js';

const MIN = 60_000;
const T0 = 1_000_000_000_000;
function fake({ left = 60, resetIn = 60 } = {}) {
  const st = { calls: [], free: 0, left, clock: T0, private: new Set(), down: false, bad: {}, tag: 'v1.2.3' };
  st.reset = Math.round((T0 + resetIn * MIN) / 1000); // GitHub gives seconds
  st.now = () => st.clock;
  st.req = async (url, h) => {
    const auth = h.headers.authorization;
    if (st.down) { st.calls.push('down'); return { error: 'ingen forbindelse' }; }
    if (url.endsWith('/rate_limit')) { st.free++; return { ok: true, status: 200, headers: {}, json: { resources: { core: { remaining: st.left, reset: st.reset } } } }; }
    const path = url.replace('https://api.github.com/repos/', '');
    st.calls.push(path);
    const repo = path.match(/^[^/]+\/[^/?]+/)[0];
    if (!auth && st.left === 0) return { ok: false, status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(st.reset) }, json: {} };
    if (!auth) st.left -= 1;
    const headers = auth ? {} : { 'x-ratelimit-remaining': String(st.left), 'x-ratelimit-reset': String(st.reset) };
    const bad = st.bad[path] || st.bad[path.replace(/\?.*/, '')];
    if (bad) return bad.error ? { error: bad.error } : { ok: false, status: bad.status, headers: { ...headers, ...(bad.headers || {}) }, json: {} };
    if (auth === 'Bearer wrong') return { ok: false, status: 404, headers, json: {} };
    if (st.private.has(repo) && !auth) return { ok: false, status: 404, headers, json: {} };
    if (/\/releases/.test(path)) return { ok: true, status: 200, headers, json: [{ tag_name: st.tag, name: st.tag, published_at: '2026-11-01T10:00:00Z' }] };
    if (/\/actions/.test(path)) return { ok: true, status: 200, headers, json: { workflow_runs: [{ status: 'completed', conclusion: 'success' }] } };
    return { ok: true, status: 200, headers, json: { full_name: repo, open_issues_count: 2, private: false, pushed_at: '2026-11-01T10:00:00Z' } };
  };
  st.gh = makeGithub(st.req, st.now);
  st.get = (repo, token) => st.gh.fetch({ base: `https://github.com/${repo}`, globals: token ? { githubToken: token } : {} });
  st.ver = async (repo, token) => (await st.get(repo, token)).version;
  return st;
}

test('an answer is remembered: one hour without a token, five minutes with one', async () => {
  const st = fake();
  assert.equal(await st.ver('o/a'), 'v1.2.3');
  assert.equal(st.calls.length, 2);
  st.clock += 59 * MIN; await st.get('o/a');
  assert.equal(st.calls.length, 2);
  st.clock += 2 * MIN; await st.get('o/a');
  assert.equal(st.calls.length, 4);
  await st.get('o/a', 'tok');
  assert.equal(st.calls.length, 7); // repo + releases + CI
  st.clock += 4 * MIN; await st.get('o/a', 'tok');
  assert.equal(st.calls.length, 7);
  st.clock += 2 * MIN; await st.get('o/a', 'tok');
  assert.equal(st.calls.length, 10);
});

test('a private repo without a token costs one call per hour, not one per poll', async () => {
  const st = fake({ resetIn: 600 }); st.private.add('o/secret');
  for (let i = 0; i < 59; i++) { await assert.rejects(st.get('o/secret'), /kræver GitHub-token/); st.clock += MIN; }
  assert.equal(st.calls.length, 1);
  st.clock += 2 * MIN; await assert.rejects(st.get('o/secret'), /kræver GitHub-token/);
  assert.equal(st.calls.length, 2);
  assert.equal(await st.ver('o/secret', 'tok'), 'v1.2.3'); // a token added later is used at once
});

test('a wrong token that is corrected asks again at once', async () => {
  const st = fake(); st.private.add('o/secret');
  await assert.rejects(st.get('o/secret', 'wrong'), /Repo ikke fundet/);
  assert.equal(await st.ver('o/secret', 'right'), 'v1.2.3');
});

test('the anonymous reserve is left alone when many repos are asked at once, until GitHub\'s reset time', async () => {
  const st = fake({ left: 26, resetIn: 20 });
  const res = await Promise.allSettled(Array.from({ length: 11 }, (_, i) => st.get(`o/r${i}`)));
  assert.equal(st.left, 20);
  assert.equal(st.calls.length, 6); // three repos, two calls each
  assert.equal(res.filter((r) => r.status === 'fulfilled').length, 3);
  assert.ok(res.slice(3).every((r) => r.status === 'rejected' && /GitHub-grænse/.test(r.reason.message)));
  st.left = 60; // others' use does not matter: the block is GitHub's reset time, not our own count
  st.clock = T0 + 19 * MIN; await Promise.allSettled([st.get('o/r9'), st.get('o/r10')]);
  assert.equal(st.calls.length, 6);
  st.clock = T0 + 21 * MIN; st.reset += 3600;
  assert.equal(await st.ver('o/r10'), 'v1.2.3');
  assert.equal(st.calls.length, 8);
});

test('a start with the quota at the reserve asks nothing (only the free rate_limit)', async () => {
  for (const left of [0, 20, 21]) {
    const st = fake({ left });
    await assert.rejects(st.get('o/a'), /GitHub-grænse/);
    await assert.rejects(st.get('o/b'), /GitHub-grænse/);
    assert.equal(st.calls.length, 0, `left ${left}`);
    assert.equal(st.free, 1);
  }
  const ok = fake({ left: 22 });
  assert.equal(await ok.ver('o/a'), 'v1.2.3');
  assert.equal(ok.left, 20);
});

test('rate-limited or blocked: the last good answer is shown and nothing more is asked', async () => {
  const st = fake({ resetIn: 90 });
  await st.get('o/a'); await st.get('o/b');
  st.left = 0; st.clock += 61 * MIN; st.tag = 'v2.0.0';
  assert.equal(await st.ver('o/a'), 'v1.2.3'); // blocked before any call (the free count says 0)
  assert.equal(await st.ver('o/b'), 'v1.2.3');
  assert.equal(st.calls.length, 4);
  st.left = 60; st.clock = T0 + 91 * MIN; st.reset += 3600;
  assert.equal(await st.ver('o/a'), 'v2.0.0'); // asked again right after the reset
});

test('a limit on the second call shows the old answer; a plain 403 is not a limit', async () => {
  const st = fake(); await st.get('o/a', 'tok');
  st.clock += 6 * MIN; st.tag = 'v2.0.0';
  st.bad['o/a/releases'] = { status: 403, headers: { 'x-ratelimit-remaining': '0' } };
  assert.equal(await st.ver('o/a', 'tok'), 'v1.2.3');
  st.bad['o/a/releases'] = { status: 403, headers: { 'x-ratelimit-remaining': '4990' } }; // a token without access to releases
  st.clock += 6 * MIN;
  assert.equal((await st.get('o/a', 'tok')).metrics[0].value, 'ingen release');
  const an = fake(); an.bad['o/x'] = { status: 403 };
  await assert.rejects(an.get('o/x'), /GitHub svarede 403/);
  assert.equal(await an.ver('o/y'), 'v1.2.3'); // the others are still asked
});

test('a failed second call is not remembered as "no release"', async () => {
  const st = fake();
  st.bad['o/a/releases'] = { error: 'Timeout' };
  await assert.rejects(st.get('o/a'), /Timeout/);
  delete st.bad['o/a/releases']; st.clock += 6 * MIN;
  assert.equal(await st.ver('o/a'), 'v1.2.3');
  st.clock += 61 * MIN; st.bad['o/a/releases'] = { status: 502 }; st.tag = 'v2.0.0';
  assert.equal(await st.ver('o/a'), 'v1.2.3'); // the old answer, not "ingen release"
  delete st.bad['o/a/releases']; st.clock += 6 * MIN;
  assert.equal(await st.ver('o/a'), 'v2.0.0');
});

test('a network failure: asked again after five minutes, the other repos do not wait, the old answer is kept', async () => {
  const st = fake({ resetIn: 600 });
  await st.get('o/a');
  st.clock += 61 * MIN; st.down = true;
  const res = await Promise.allSettled(Array.from({ length: 11 }, (_, i) => st.get(i ? `o/r${i}` : 'o/a')));
  assert.ok(res.every((r) => r.status === 'rejected' && /ingen forbindelse/.test(r.reason.message)));
  assert.equal(st.calls.filter((c) => c === 'down').length, 1); // one timeout, not eleven
  st.clock += 4 * MIN; await assert.rejects(st.get('o/a'), /ingen forbindelse/);
  assert.equal(st.calls.filter((c) => c === 'down').length, 1);
  st.down = false; st.left = 0; st.clock += 2 * MIN;
  assert.equal(await st.ver('o/a'), 'v1.2.3'); // quota gone meanwhile: the answer from before the failure is still there
  st.left = 60; st.clock = T0 + 601 * MIN; st.reset += 3600;
  assert.equal(await st.ver('o/a'), 'v1.2.3');
});

test('two services with the same repo at the same time share one fetch', async () => {
  const st = fake();
  await Promise.all([st.get('o/a'), st.get('o/a')]);
  assert.equal(st.calls.length, 2);
  await Promise.all([st.get('o/b', 'tok'), st.get('o/b', 'tok')]);
  assert.equal(st.calls.length, 5);
});

test('a token on the service itself is used before the shared one, and the field is a secret', async () => {
  const st = fake(); st.private.add('o/own');
  const own = (shared, token) => st.gh.fetch({ base: 'https://github.com/o/own', globals: shared ? { githubToken: shared } : {}, secrets: token ? { token } : {} });
  await assert.rejects(own('wrong', ''), /Repo ikke fundet/);
  assert.equal((await own('wrong', 'right')).version, 'v1.2.3'); // the service's own token wins over the shared one
  st.clock += 60 * MIN;
  assert.equal((await own('', 'right')).version, 'v1.2.3'); // and works without a shared token
  const f = st.gh.fields.find((x) => x.key === 'token');
  assert.ok(f && f.secret === true);
});
