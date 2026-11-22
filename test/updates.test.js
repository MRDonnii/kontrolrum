// The update queue (server/updates.js) against a fake Home Assistant: what "Opdater alt" takes and in which order,
// one install at a time, Core restarting HA under the call, failures, "Stop efter denne" and the restart hint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Updates, describe, kindOf } from '../server/updates.js';
import { mergeSettings } from '../server/defaults.js';

// Shaped like UPDATES_TEMPLATE's output on the real HA (2026-10-24), plus a few kinds that weren't pending that day.
const LIST = () => [
  { id: 'update.home_assistant_core_update', name: 'Home Assistant Core Update', title: 'Home Assistant Core', model: 'Home Assistant Core', installed: '2026.10.2', latest: '2026.10.3', sf: 15 },
  { id: 'update.home_assistant_operating_system_update', name: 'Home Assistant Operating System Update', title: 'Home Assistant Operating System', model: 'Home Assistant Operating System', installed: '18.3', latest: '18.4', sf: 27 },
  { id: 'update.glances_update', name: 'Glances Update', title: 'Glances', model: 'Home Assistant App', installed: '0.23.1', latest: '0.23.2', sf: 29 },
  { id: 'update.ssh_web_terminal_update', name: 'Advanced SSH & Web Terminal Update', title: 'Advanced SSH & Web Terminal', model: 'Home Assistant App', installed: '24.1.7', latest: '24.2.0', sf: 29 },
  { id: 'update.tower_container_ollama_update', name: 'Tower Container ollama update', title: 'ollama', model: 'Unraid 7.4.0-rc.2', installed: 'installed', latest: 'update_available', sf: 1 },
  { id: 'update.tower_container_jellyfin_update', name: 'Tower Container Jellyfin update', title: 'Jellyfin', model: 'Unraid 7.4.0-rc.2', installed: 'installed', latest: 'update_available', sf: 1 },
  { id: 'update.teknikrum_tower_container_kontrolrum_update', name: 'Tower Container Kontrolrum update', title: 'Kontrolrum', model: 'Unraid 7.4.0-rc.2', installed: 'installed', latest: 'update_available', sf: 1 },
  { id: 'update.a0d7b954_uptime_kuma_uptime_kuma_version', name: 'a0d7b954_uptime-kuma Uptime Kuma version', title: 'Uptime Kuma 2.5.7', model: null, installed: '2.5.6', latest: '2.5.7', sf: 16 },
  { id: 'update.apexcharts_card_update', name: 'apexcharts-card Update', title: 'apexcharts-card', model: 'plugin', installed: 'v2.1.2', latest: 'v2.2.3', sf: 23 },
  { id: 'update.bryggersdor_firmware', name: 'Bryggersdør firmware', title: null, model: 'Aqara Smart Lock U200', installed: '085', latest: '086', sf: 23 },
];
const PLATFORMS = new Map([
  ['update.home_assistant_core_update', 'hassio'], ['update.home_assistant_operating_system_update', 'hassio'], ['update.glances_update', 'hassio'],
  ['update.ssh_web_terminal_update', 'hassio'], ['update.tower_container_ollama_update', 'unraid'], ['update.tower_container_jellyfin_update', 'unraid'],
  ['update.teknikrum_tower_container_kontrolrum_update', 'unraid'], ['update.a0d7b954_uptime_kuma_uptime_kuma_version', 'uptime_kuma'],
  ['update.apexcharts_card_update', 'hacs'], ['update.bryggersdor_firmware', 'matter'],
]);

class FakeHA extends EventEmitter {
  constructor(list = LIST()) {
    super();
    this.status = { connected: true };
    this.updateList = list;
    this.platforms = PLATFORMS;
    this.calls = [];
    this.behave = {}; // id -> 'ok' | 'fail' | 'restart'
    this.active = 0; this.maxActive = 0;
  }
  drop(id) { this.updateList = this.updateList.filter((u) => u.id !== id); setTimeout(() => this.emit('updates', this.updateList), 3); }
  send(msg, timeout) {
    if (msg.domain === 'homeassistant' && msg.service === 'update_entity') { this.refreshed = (this.refreshed || 0) + 1; return Promise.resolve({}); }
    assert.equal(msg.domain, 'update'); assert.equal(msg.service, 'install'); assert.ok(timeout >= 30 * 60_000);
    const id = msg.target.entity_id;
    this.calls.push({ id, data: msg.service_data });
    this.active++; this.maxActive = Math.max(this.maxActive, this.active);
    const how = this.behave[id] || 'ok';
    return new Promise((resolve, reject) => setTimeout(() => {
      this.active--;
      if (how === 'fail') return reject(new Error('Supervisor: der skete en fejl'));
      if (how === 'restart') {
        // Core: HA goes away under the call, comes back a moment later on the new version.
        this.status = { connected: false }; this.updateList = null; this.emit('status'); this.emit('updates', null);
        reject(Object.assign(new Error('Forbindelsen til Home Assistant blev afbrudt'), { code: 'HA_DISCONNECTED' }));
        setTimeout(() => { this.status = { connected: true }; this.emit('status'); this.updateList = this.after.filter((u) => u.id !== id); this.emit('updates', this.updateList); }, 20);
        return;
      }
      this.drop(id); resolve({});
    }, 5));
  }
}

const settings = mergeSettings(null);
const make = (ha) => new Updates({ ha, getSettings: () => settings });
const finished = (u) => new Promise((resolve) => { const f = () => { if (u.job?.finishedAt) { u.off('change', f); resolve(u.job); } }; u.on('change', f); f(); });

test('kinds: HA, apps, HACS, Unraid containers, devices', () => {
  const k = Object.fromEntries(LIST().map((u) => [u.id, kindOf(u, PLATFORMS.get(u.id))]));
  assert.equal(k['update.home_assistant_core_update'], 'core');
  assert.equal(k['update.home_assistant_operating_system_update'], 'os');
  assert.equal(k['update.glances_update'], 'app');
  assert.equal(k['update.tower_container_ollama_update'], 'unraid');
  assert.equal(k['update.apexcharts_card_update'], 'hacs');
  assert.equal(k['update.bryggersdor_firmware'], 'device');
  // Without the registry the device model still tells.
  assert.equal(kindOf({ id: 'update.x', model: 'Home Assistant Supervisor' }), 'supervisor');
  assert.equal(kindOf({ id: 'update.y', model: 'Unraid 7.4.0' }), 'unraid');
});

test('describe: names, versions, what may be installed and what "Opdater alt" takes', () => {
  const d = Object.fromEntries(LIST().map((u) => [u.id, describe(u, PLATFORMS.get(u.id), settings.updates.manual)]));
  assert.equal(d['update.tower_container_ollama_update'].name, 'ollama');
  assert.equal(d['update.tower_container_ollama_update'].from, undefined, 'Unraid has no real versions');
  assert.equal(d['update.glances_update'].name, 'Glances');
  assert.equal(d['update.bryggersdor_firmware'].name, 'Bryggersdør');
  assert.equal(d['update.home_assistant_core_update'].backup, true);
  assert.equal(d['update.glances_update'].backup, false);
  // Release notes only (no INSTALL feature): shown, never installed.
  assert.equal(d['update.a0d7b954_uptime_kuma_uptime_kuma_version'].canInstall, false);
  assert.equal(d['update.a0d7b954_uptime_kuma_uptime_kuma_version'].name, 'Uptime Kuma');
  // Built locally: never through Unraid (it would stop Kontrolrum itself).
  assert.equal(d['update.teknikrum_tower_container_kontrolrum_update'].canInstall, false);
  assert.match(d['update.teknikrum_tower_container_kontrolrum_update'].note, /egen opdatering/);
  // One by one only.
  assert.equal(d['update.bryggersdor_firmware'].inAll, false);
  assert.equal(d['update.home_assistant_operating_system_update'].inAll, false);
  assert.equal(d['update.bryggersdor_firmware'].canInstall, true);
});

test('the default "manual" rule covers the Spamfilter and Kontrolrum containers only', () => {
  const re = settings.updates.manual.map((r) => new RegExp(r));
  const hit = (id) => re.some((r) => r.test(id));
  for (const id of ['update.teknikrum_tower_container_spamfilter_update', 'update.teknikrum_tower_container_spamfilter_rspamd_update',
    'update.teknikrum_tower_container_kontrolrum_update', 'update.tower_container_kontrolrum_update']) assert.ok(hit(id), id);
  for (const id of ['update.tower_container_ollama_update', 'update.teknikrum_tower_container_immich_update', 'update.spamfilter_card_update']) assert.ok(!hit(id), id);
  // A saved settings file from an older version keeps the rule.
  assert.deepEqual(mergeSettings({ updates: { manual: ['^update\\.foo$'] } }).updates.manual.length, 2);
});

test('"Opdater alt": routine ones one at a time, HACS first and Core last with a backup', async () => {
  const ha = new FakeHA();
  ha.behave['update.home_assistant_core_update'] = 'restart';
  ha.after = LIST().filter((u) => !['update.glances_update', 'update.ssh_web_terminal_update', 'update.tower_container_ollama_update', 'update.tower_container_jellyfin_update', 'update.apexcharts_card_update'].includes(u.id));
  const u = make(ha);
  u.install([], 'Anna', true);
  const job = await finished(u);
  assert.deepEqual(ha.calls.map((c) => c.id), [
    'update.apexcharts_card_update', 'update.ssh_web_terminal_update', 'update.glances_update',
    'update.tower_container_jellyfin_update', 'update.tower_container_ollama_update', 'update.home_assistant_core_update',
  ]);
  assert.equal(ha.maxActive, 1, 'never two at once');
  assert.deepEqual(ha.calls.at(-1).data, { backup: true });
  assert.deepEqual(ha.calls[0].data, {});
  assert.ok(job.steps.every((s) => s.status === 'done'), JSON.stringify(job.steps));
  assert.equal(job.by, 'Anna');
  assert.equal(job.restartSuggested, false, 'Core already restarted HA');
  assert.equal(ha.refreshed, 5, 'a fresh state after each install that answered (not Core: HA restarted)');
  // Left: OS, firmware, the release-notes-only one and Kontrolrum's own container.
  assert.deepEqual(u.items().map((x) => x.id).sort(), ['update.a0d7b954_uptime_kuma_uptime_kuma_version', 'update.bryggersdor_firmware',
    'update.home_assistant_operating_system_update', 'update.teknikrum_tower_container_kontrolrum_update']);
});

test('a failure is reported and the rest carries on', async () => {
  const ha = new FakeHA();
  ha.behave['update.glances_update'] = 'fail';
  const u = make(ha);
  u.install(['update.glances_update', 'update.tower_container_ollama_update'], 'Anna');
  const job = await finished(u);
  const by = Object.fromEntries(job.steps.map((s) => [s.id, s]));
  assert.equal(by['update.glances_update'].status, 'failed');
  assert.match(by['update.glances_update'].error, /Supervisor/);
  assert.equal(by['update.tower_container_ollama_update'].status, 'done');
});

test('refused: unknown, release-notes-only, Kontrolrum itself, nothing, and while HA is away', () => {
  const ha = new FakeHA();
  const u = make(ha);
  assert.throws(() => u.install(['update.findes_ikke'], 'x'), /findes ikke/);
  assert.throws(() => u.install(['update.a0d7b954_uptime_kuma_uptime_kuma_version'], 'x'), /Kan ikke opdateres herfra/);
  assert.throws(() => u.install(['update.teknikrum_tower_container_kontrolrum_update'], 'x'), /egen opdatering/);
  ha.updateList = [LIST()[1]]; // only OS left: not part of "alt"
  assert.throws(() => u.install([], 'x', true), /ingen opdateringer/);
  ha.status = { connected: false };
  assert.throws(() => u.install(['update.home_assistant_operating_system_update'], 'x'), /Ikke forbundet/);
  assert.equal(ha.calls.length, 0);
});

test('"Stop efter denne" finishes the running one and cancels the rest; more can be queued during a run', async () => {
  const ha = new FakeHA();
  const u = make(ha);
  u.install(['update.glances_update', 'update.ssh_web_terminal_update', 'update.tower_container_jellyfin_update'], 'Anna');
  // Core added while running still goes last, after the waiting app and container.
  u.install(['update.home_assistant_core_update'], 'Anna');
  assert.deepEqual(u.job.steps.map((s) => s.id).slice(-1), ['update.home_assistant_core_update']);
  u.stop();
  const job = await finished(u);
  assert.equal(ha.calls.length, 1);
  assert.deepEqual(job.steps.map((s) => s.status), ['done', 'cancelled', 'cancelled', 'cancelled']);
  u.dismiss();
  assert.equal(u.state().job, null);
});

test('HACS integrations suggest a restart of HA; frontend cards do not', async () => {
  const integ = { id: 'update.ev_ledger_update', name: 'EV Ledger Update', title: 'EV Ledger', model: 'integration', installed: 'v0.10.4', latest: 'v0.10.5', sf: 23 };
  const ha = new FakeHA([...LIST(), integ]);
  const u = make(ha);
  u.install(['update.apexcharts_card_update'], 'x');
  assert.equal((await finished(u)).restartSuggested, false);
  u.install(['update.ev_ledger_update'], 'x');
  assert.equal((await finished(u)).restartSuggested, true);
});

test('an install finished elsewhere meanwhile is simply done', async () => {
  const ha = new FakeHA();
  const u = make(ha);
  u.install(['update.glances_update', 'update.ssh_web_terminal_update'], 'x');
  ha.updateList = ha.updateList.filter((x) => x.id !== 'update.glances_update'); // the first one is running; the second goes away
  ha.updateList = ha.updateList.filter((x) => x.id !== 'update.ssh_web_terminal_update');
  const job = await finished(u);
  assert.deepEqual(job.steps.map((s) => s.status), ['done', 'done']);
  assert.equal(ha.calls.length, 1);
});
