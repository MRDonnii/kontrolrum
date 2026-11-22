// Music Assistant's direct update check (server/maupdate.js) against a fake Music Assistant and a fake GitHub.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { MaUpdate, NIGHTLY_BADGE_DAYS, MA_DIRECT_ID, channelOfImage, compareVersions, daysBehind, devBuildDay, mergeMaUpdate, newestRelease, nextDailyAt } from '../server/maupdate.js';
import { Updates } from '../server/updates.js';

const NIGHTLY = 'ghcr.io/music-assistant/server:nightly';
const BETA = 'ghcr.io/music-assistant/server:beta';
const STABLE = 'ghcr.io/music-assistant/server:stable';
const ENTITY = 'update.tower_container_music_assistant_update';
const rel = (tag, prerelease = true, extra = {}) => ({ tag_name: tag, prerelease, draft: false, published_at: '2026-11-18T03:41:21Z', ...extra });
const RELEASES = [
  rel('2.11.0.dev2026111803'), rel('2.11.0.dev2026111703'), rel('2.11.0.dev2026111103'), rel('2.11.0b9'), rel('2.11.0b8'),
  rel('2.10.12', false), rel('2.10.11', false), rel('2.12.0b1', true, { draft: true }),
];

function serve(handler) {
  return new Promise((resolve) => {
    const srv = http.createServer(handler);
    srv.listen(0, '127.0.0.1', () => resolve({ srv, url: `http://127.0.0.1:${srv.address().port}`, close: () => new Promise((r) => { srv.closeAllConnections(); srv.close(r); }) }));
  });
}

async function rig(t, { image = NIGHTLY, version = '2.11.0.dev2026111703', releases = RELEASES, token = null } = {}) {
  const state = { version, releases, maDown: false, ghDown: false, ghCalls: 0, remaining: 50 };
  const ma = await serve((req, res) => {
    if (state.maDown) { res.writeHead(503); return res.end('{}'); }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ server_version: state.version, status: 'running', name: 'MA' }));
  });
  const gh = await serve((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/rate_limit')) return res.end(JSON.stringify({ resources: { core: { remaining: state.remaining, reset: 4102444800 } } }));
    state.ghCalls++;
    if (req.headers.authorization) { res.writeHead(401); return res.end('{}'); }
    if (state.ghDown) { res.writeHead(502); return res.end('{}'); }
    res.setHeader('etag', '"v1"');
    res.end(JSON.stringify(state.releases));
  });
  const m = new MaUpdate({ getBase: () => ma.url, getImage: async () => image, getToken: () => token, api: gh.url });
  t.after(async () => { m.stop(); await ma.close(); await gh.close(); });
  return { m, state };
}

class FakeHA extends EventEmitter {
  constructor(list = []) { super(); this.status = { connected: true }; this.updateList = list; this.platforms = new Map([[ENTITY, 'unraid']]); }
}
const haItem = () => ({ id: ENTITY, name: 'Tower Container music-assistant update', title: 'music-assistant', model: 'Unraid 7.4.0', installed: 'installed', latest: 'update_available', sf: 1 });
const updatesWith = (m, list = []) => new Updates({ ha: new FakeHA(list), getSettings: () => ({ updates: { manual: [], unraidCheck: '00:10' } }), maUpdate: m });

test('.dev versions are ordered by their date, and below the beta and the release of the same version', () => {
  assert.ok(compareVersions('2.11.0.dev2026111803', '2.11.0.dev2026111703') > 0);
  assert.ok(compareVersions('2.11.0.dev2026120103', '2.11.0.dev2026113003') > 0);
  assert.ok(compareVersions('2.11.0.dev2026111804', '2.11.0.dev2026111803') > 0);
  assert.ok(compareVersions('2.11.0b1', '2.11.0.dev2026111803') > 0);
  assert.ok(compareVersions('2.11.0rc1', '2.11.0b9') > 0);
  assert.ok(compareVersions('2.11.0', '2.11.0rc1') > 0);
  assert.ok(compareVersions('2.11.0.dev2026010103', '2.10.12') > 0);
  assert.ok(compareVersions('2.10.10', '2.10.9') > 0, 'numbers, not text');
  assert.equal(compareVersions('2.11.0', 'v2.11.0'), 0);
  assert.equal(compareVersions('nightly', '2.11.0'), null);
});

test('the channel comes from the image tag; a pinned image follows nothing', () => {
  assert.equal(channelOfImage(NIGHTLY), 'nightly');
  assert.equal(channelOfImage(BETA), 'beta');
  assert.equal(channelOfImage(STABLE), 'stable');
  assert.equal(channelOfImage('ghcr.io/music-assistant/server:latest'), 'stable');
  assert.equal(channelOfImage('ghcr.io/music-assistant/server'), 'stable');
  assert.equal(channelOfImage('localhost:5000/music-assistant/server'), 'stable');
  assert.equal(channelOfImage('ghcr.io/music-assistant/server:2.10.12'), null);
  assert.equal(channelOfImage(`${NIGHTLY}@sha256:abc`), null);
  assert.equal(channelOfImage(null), null);
});

test('each channel only sees its own releases, never a draft', () => {
  assert.equal(newestRelease(RELEASES, 'nightly').version, '2.11.0.dev2026111803');
  assert.equal(newestRelease(RELEASES, 'beta').version, '2.11.0b9');
  assert.equal(newestRelease(RELEASES, 'stable').version, '2.10.12');
  assert.equal(newestRelease([rel('2.11.0', true)], 'stable'), null, 'flagged as prerelease');
  assert.match(newestRelease(RELEASES, 'stable').url, /\/releases\/tag\/2\.10\.12$/);
});

for (const [image, version, latest] of [[NIGHTLY, '2.11.0.dev2026111703', '2.11.0.dev2026111803'], [BETA, '2.11.0b8', '2.11.0b9'], [STABLE, '2.10.11', '2.10.12']]) {
  test(`a new version on ${channelOfImage(image)} is found`, async (t) => {
    const { m } = await rig(t, { image, version });
    await m.check();
    const v = m.view();
    assert.equal(v.available, true);
    assert.equal(v.installed, version);
    assert.equal(v.latest, latest);
  });
}

test('the same version and an older one are no update', async (t) => {
  const { m, state } = await rig(t, { version: '2.11.0.dev2026111803' });
  await m.check();
  assert.equal(m.view().known, true);
  assert.equal(m.view().available, false);
  state.version = '2.11.0.dev2026111903'; // ahead of GitHub's list: never a downgrade
  await m.check();
  assert.equal(m.view().available, false);
  assert.deepEqual(updatesWith(m).items(), []);
});

test('nightly: listed at once, but in the badge only from the named number of days behind', () => {
  assert.equal(NIGHTLY_BADGE_DAYS, 7);
  const view = (installed, latest) => ({ known: true, available: true, channel: 'nightly', installed, latest, url: 'u', behindDays: daysBehind(installed, latest), counts: daysBehind(installed, latest) >= NIGHTLY_BADGE_DAYS });
  assert.equal(daysBehind('2.11.0.dev2026111203', '2.11.0.dev2026111803'), 6);
  assert.equal(daysBehind('2.11.0.dev2026111103', '2.11.0.dev2026111803'), 7);
  assert.equal(daysBehind('2.11.0.dev2026113003', '2.11.0.dev2026120703'), 7, 'across a month');
  assert.equal(devBuildDay('2.11.0.dev2026139903'), null);
  assert.equal(mergeMaUpdate([], view('2.11.0.dev2026111203', '2.11.0.dev2026111803'))[0].counts, false);
  assert.equal(mergeMaUpdate([], view('2.11.0.dev2026111103', '2.11.0.dev2026111803'))[0].counts, true);
});

test('nightly end to end: 1 day behind is not counted, 7 days behind is, and the rule is on the entry', async (t) => {
  const { m, state } = await rig(t);
  await m.check();
  let [item] = updatesWith(m).items();
  assert.equal(item.counts, false);
  assert.equal(item.ma.rule, `Dev-version: tæller først med efter ${NIGHTLY_BADGE_DAYS} dage`);
  state.version = '2.11.0.dev2026111103';
  await m.check();
  [item] = updatesWith(m).items();
  assert.equal(item.counts, true);
});

test('beta and stable count as soon as there is a new version', async (t) => {
  for (const [image, version] of [[BETA, '2.11.0b8'], [STABLE, '2.10.11']]) {
    const { m } = await rig(t, { image, version });
    await m.check();
    const [item] = updatesWith(m).items();
    assert.equal(item.counts, true);
    assert.equal(item.ma.rule, null);
  }
});

test('GitHub down: the last result stands, nothing new is claimed, and it backs off', async (t) => {
  const { m, state } = await rig(t);
  await m.check();
  const at = m.view().checkedAt;
  state.ghDown = true;
  await m.check();
  assert.equal(m.view().available, true);
  assert.equal(m.view().latest, '2.11.0.dev2026111803');
  assert.equal(m.view().checkedAt, at);
  assert.match(m.view().error, /GitHub/);
  assert.equal(m.fails, 1);
  await m.check();
  assert.equal(m.fails, 2);
  state.version = '2.11.0.dev2026111803'; // installed meanwhile: the old answer must not keep claiming an update
  await m.check();
  assert.equal(m.view().available, false);
});

test('GitHub down from the start, or a pinned image: no entry at all', async (t) => {
  const a = await rig(t);
  a.state.ghDown = true;
  await a.m.check();
  assert.equal(a.m.view().known, false);
  assert.deepEqual(updatesWith(a.m).items(), []);
  const b = await rig(t, { image: 'ghcr.io/music-assistant/server:2.10.11', version: '2.10.11' });
  await b.m.check();
  assert.equal(b.state.ghCalls, 0);
  assert.deepEqual(updatesWith(b.m).items(), []);
});

test('Music Assistant down: a newer release is not compared with an old version', async (t) => {
  const { m, state } = await rig(t, { version: '2.11.0.dev2026111803' });
  await m.check();
  assert.equal(m.view().available, false);
  state.maDown = true;
  state.releases = [rel('2.11.0.dev2026111903'), ...RELEASES];
  await m.check();
  assert.equal(m.view().available, false, 'it may be down because that very version is being installed');
  assert.match(m.view().error, /Music Assistant/);
  state.maDown = false;
  await m.check();
  assert.equal(m.view().available, true);
  assert.equal(m.view().error, null);
});

test('Music Assistant down from the start: nothing is reported', async (t) => {
  const { m, state } = await rig(t);
  state.maDown = true;
  await m.check();
  assert.equal(m.view().known, false);
  assert.deepEqual(updatesWith(m).items(), []);
});

test('GitHub\'s anonymous quota is left alone when little of it is left', async (t) => {
  const { m, state } = await rig(t);
  state.remaining = 20;
  await m.check();
  assert.equal(state.ghCalls, 0);
  assert.equal(m.view().known, false);
});

test('an expired GitHub token falls back to asking anonymously', async (t) => {
  const { m, state } = await rig(t, { token: 'expired' });
  await m.check();
  assert.equal(state.ghCalls, 2);
  assert.equal(m.view().available, true);
});

test('with HA\'s entity pending there is one entry, installable through HA, with the real versions', async (t) => {
  const { m } = await rig(t, { image: BETA, version: '2.11.0b8' });
  await m.check();
  const items = updatesWith(m, [haItem()]).items();
  assert.equal(items.length, 1);
  assert.equal(items[0].id, ENTITY);
  assert.equal(items[0].name, 'Music Assistant');
  assert.equal(items[0].from, '2.11.0b8');
  assert.equal(items[0].to, '2.11.0b9');
  assert.equal(items[0].canInstall, true);
  assert.equal(items[0].counts, true);
  assert.match(items[0].url, /2\.11\.0b9$/);
});

test('a nightly entity pending in HA can be installed but stays out of the badge until it is a week behind', async (t) => {
  const { m } = await rig(t);
  await m.check();
  const [item] = updatesWith(m, [haItem()]).items();
  assert.equal(item.canInstall, true);
  assert.equal(item.counts, false);
});

test('without HA\'s entity the entry says when Unraid looks next and can\'t be installed', async (t) => {
  const { m } = await rig(t, { image: STABLE, version: '2.10.11' });
  await m.check();
  const u = updatesWith(m);
  const [item] = u.items();
  assert.equal(item.id, MA_DIRECT_ID);
  assert.equal(item.canInstall, false);
  assert.equal(item.inAll, false);
  assert.equal(item.counts, true);
  assert.match(item.note, /næste tjek kl\. 00:10/);
  assert.ok(item.ma.nextUnraidCheckAt > Date.now());
  assert.throws(() => u.install([MA_DIRECT_ID], 'x'), /Unraid/);
});

test('the next daily check is later today or tomorrow', () => {
  const at = (h, min) => new Date(2026, 10, 18, h, min).getTime();
  assert.equal(nextDailyAt(at(0, 5), '00:10'), at(0, 10));
  assert.equal(nextDailyAt(at(14, 20), '00:10'), new Date(2026, 10, 19, 0, 10).getTime());
});

test('the last answers survive a restart', async (t) => {
  const { m } = await rig(t);
  await m.check();
  const saved = JSON.parse(JSON.stringify(m.s));
  const again = new MaUpdate({ getBase: () => null, getImage: async () => null, load: () => saved });
  assert.equal(again.view().available, true);
  assert.equal(again.view().latest, '2.11.0.dev2026111803');
});
