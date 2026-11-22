// Updates: every pending update Home Assistant knows about (HA itself, its apps, HACS, device firmware and – through the
// Unraid integration – the Unraid containers), and a queue that installs them through HA's update.install, one at a time.
// "Opdater alt" takes the routine ones (HACS, apps, containers, Supervisor) and Home Assistant Core last, with a backup;
// device firmware and HA OS are only installed one by one, on purpose.
import { EventEmitter } from 'node:events';
import { MA_ENTITY, mergeMaUpdate } from './maupdate.js';

// Order in a run: what restarts Home Assistant comes last, so it doesn't cut the rest short.
export const KINDS = {
  hacs: { label: 'HACS', rank: 0, all: true },
  app: { label: 'Apps i Home Assistant', rank: 1, all: true },
  unraid: { label: 'Unraid-containere', rank: 2, all: true },
  device: { label: 'Enheder og andet', rank: 3, all: false },
  supervisor: { label: 'Home Assistant', rank: 4, all: true },
  core: { label: 'Home Assistant', rank: 5, all: true },
  os: { label: 'Home Assistant', rank: 6, all: false },
};
const FEATURE_INSTALL = 1;
const FEATURE_BACKUP = 8;
const CALL_TIMEOUT = 60 * 60_000; // one install may take long (backup, big images)
const SETTLE_TIMEOUT = 15 * 60_000; // after HA answered: until the entity shows it is done
const RESTART_TIMEOUT = 30 * 60_000; // Core/Supervisor/OS: until HA is back
const KEEP_JOB = 24 * 3600_000;

export function kindOf(u, platform) {
  const m = String(u.model || '');
  if (platform === 'hassio' || /^Home Assistant /.test(m)) {
    if (m === 'Home Assistant Core' || /home_assistant_core_update$/.test(u.id)) return 'core';
    if (m === 'Home Assistant Supervisor' || /home_assistant_supervisor_update$/.test(u.id)) return 'supervisor';
    if (m === 'Home Assistant Operating System' || /home_assistant_operating_system_update$/.test(u.id)) return 'os';
    return 'app';
  }
  if (platform === 'hacs' || (!platform && ['integration', 'plugin', 'theme', 'template', 'python_script'].includes(m))) return 'hacs';
  if (platform === 'unraid' || /^Unraid\b/.test(m)) return 'unraid';
  return 'device';
}

function niceName(u) {
  // The title, without a version some integrations put in it ("Uptime Kuma 2.5.7").
  const t = String(u.title || '').replace(/\s+v?\d[\w.+-]*$/, '').trim();
  if (t && !/^v?\d/.test(t)) return t;
  return String(u.name || u.id).replace(/^(?:[\w-]+ ){0,2}?Container /i, '').replace(/\s+(update|opdatering|firmware|firmware update|software update)$/i, '').trim() || u.id;
}

// One pending update as the browser sees it.
export function describe(u, platform, manual = []) {
  const kind = kindOf(u, platform);
  const sf = Number(u.sf) || 0;
  const own = manual.some((r) => new RegExp(r).test(u.id));
  const versions = kind === 'unraid' ? null : { from: u.installed ?? null, to: u.latest ?? null };
  return {
    id: u.id,
    name: niceName(u),
    kind,
    group: KINDS[kind].label,
    ...versions,
    busy: !!u.busy,
    pct: typeof u.pct === 'number' ? u.pct : null,
    url: u.url || null,
    canInstall: !own && (sf & FEATURE_INSTALL) === FEATURE_INSTALL,
    counts: !own && (sf & FEATURE_INSTALL) === FEATURE_INSTALL, // part of the badge
    backup: kind === 'core' && (sf & FEATURE_BACKUP) === FEATURE_BACKUP,
    inAll: !own && KINDS[kind].all && (sf & FEATURE_INSTALL) === FEATURE_INSTALL,
    restarts: ['core', 'supervisor', 'os'].includes(kind),
    hacsModel: kind === 'hacs' ? u.model || null : null,
    note: own ? 'Bygges lokalt og opdateres med sin egen opdatering' : !(sf & FEATURE_INSTALL) ? 'Kan ikke opdateres herfra' : null,
  };
}

export const byRun = (a, b) => KINDS[a.kind].rank - KINDS[b.kind].rank || a.name.localeCompare(b.name, 'da');

export class Updates extends EventEmitter {
  // ha: { status.connected, updateList (raw template list, null while unknown), platforms: Map, send(msg, timeout), on('updates'|'status') }
  // maUpdate (server/maupdate.js): Music Assistant's own check, independent of Unraid's nightly one.
  constructor({ ha, getSettings, maUpdate = null, now = () => Date.now() }) {
    super();
    this.ha = ha;
    this.getSettings = getSettings;
    this.maUpdate = maUpdate;
    this.now = now;
    this.job = null;
    this.stopAsked = false;
    this.maPending = false;
    ha.on('updates', () => {
      // Music Assistant's entity went away: most likely just installed, so the direct check looks again soon.
      const pending = (this.ha.updateList || []).some((u) => MA_ENTITY.test(u.id));
      if (this.maPending && !pending && Array.isArray(this.ha.updateList)) this.maUpdate?.recheckSoon();
      this.maPending = pending;
      this.emit('change');
    });
    maUpdate?.on('change', () => this.emit('change'));
  }

  manual() { return this.getSettings().updates?.manual || []; }

  items() {
    const raw = this.ha.updateList || [];
    const items = raw.map((u) => describe(u, this.ha.platforms?.get(u.id), this.manual())).sort(byRun);
    if (!this.maUpdate) return items;
    return mergeMaUpdate(items, this.maUpdate.view(), { haReady: Array.isArray(this.ha.updateList) && !!this.ha.status?.connected, now: this.now(), unraidCheck: this.getSettings().updates?.unraidCheck, group: KINDS.unraid.label }).sort(byRun);
  }

  state() {
    if (this.job?.finishedAt && this.now() - this.job.finishedAt > KEEP_JOB) this.job = null;
    return { ready: Array.isArray(this.ha.updateList), connected: !!this.ha.status?.connected, items: this.items(), job: this.job };
  }

  // Queue these (or every "Opdater alt" one); a running job takes them at the end.
  install(ids, by, all = false) {
    if (!this.ha.status?.connected) throw new Error('Ikke forbundet til Home Assistant');
    const items = this.items();
    // all === 'everything': every update that can be installed here (devices and HA OS too); all === true: the routine ones.
    const pick = all === 'everything' ? items.filter((x) => x.canInstall) : all ? items.filter((x) => x.inAll) : items.filter((x) => ids.includes(x.id));
    if (!all && pick.length !== new Set(ids).size) throw new Error('Den opdatering findes ikke (længere)');
    const bad = pick.find((x) => !x.canInstall);
    if (bad) throw new Error(`${bad.name}: ${bad.note || 'kan ikke opdateres herfra'}`);
    if (!pick.length) throw new Error('Der er ingen opdateringer at installere');
    const running = this.job && !this.job.finishedAt;
    if (!running) { this.job = { startedAt: this.now(), by, finishedAt: null, steps: [], restartSuggested: false }; this.stopAsked = false; }
    const have = new Set(this.job.steps.filter((s) => s.status === 'waiting' || s.status === 'running').map((s) => s.id));
    const add = pick.filter((x) => !have.has(x.id)).map((x) => ({
      id: x.id, name: x.name, kind: x.kind, from: x.from ?? null, to: x.to ?? null, backup: x.backup, hacsModel: x.hacsModel,
      status: 'waiting', error: null, pct: null, startedAt: null, endedAt: null,
    }));
    // Waiting steps are kept in run order, so a Core added later still goes last.
    const done = this.job.steps.filter((s) => s.status !== 'waiting');
    const waiting = [...this.job.steps.filter((s) => s.status === 'waiting'), ...add].sort(byRun);
    this.job.steps = [...done, ...waiting];
    this.stopAsked = false; // asking for more after "Stop" means: carry on with these
    this.emit('change');
    if (!running) this.run().catch((e) => console.log(`[Opdateringer] fejl: ${e.message}`));
    return this.job;
  }

  // Stop after the one that is running now (an install can't be cancelled halfway).
  stop() {
    if (!this.job || this.job.finishedAt) return;
    this.stopAsked = true;
    for (const s of this.job.steps) if (s.status === 'waiting') s.status = 'cancelled';
    this.emit('change');
  }

  dismiss() {
    if (this.job?.finishedAt) { this.job = null; this.emit('change'); }
  }

  async run() {
    const job = this.job;
    for (;;) {
      const step = job.steps.find((s) => s.status === 'waiting');
      if (!step || this.stopAsked) break;
      step.status = 'running'; step.startedAt = this.now(); this.emit('change');
      try {
        await this.installOne(step);
        step.status = 'done';
      } catch (e) {
        step.status = 'failed'; step.error = e.message || String(e);
      }
      step.endedAt = this.now(); step.pct = null;
      this.emit('change');
    }
    const ok = job.steps.filter((s) => s.status === 'done');
    // HACS integrations only take effect after a restart; Core's own update already restarted HA.
    job.restartSuggested = ok.some((s) => s.kind === 'hacs' && s.hacsModel !== 'plugin' && s.hacsModel !== 'theme') && !ok.some((s) => s.kind === 'core');
    job.finishedAt = this.now();
    this.emit('change');
  }

  pendingOf(id) { return (this.ha.updateList || []).find((u) => u.id === id); }

  // Done when HA no longer lists it as pending (or the installed version moved to the target).
  isDone(step) {
    const u = this.pendingOf(step.id);
    if (!u) return Array.isArray(this.ha.updateList);
    return !!step.to && u.installed === step.to && step.kind !== 'unraid';
  }

  waitFor(pred, timeout) {
    return new Promise((resolve) => {
      let t = null;
      const check = () => {
        if (!pred()) return;
        clearTimeout(t); this.ha.off('updates', check); this.ha.off('status', check); resolve(true);
      };
      t = setTimeout(() => { this.ha.off('updates', check); this.ha.off('status', check); resolve(false); }, timeout);
      this.ha.on('updates', check); this.ha.on('status', check);
      check();
    });
  }

  async installOne(step) {
    if (!this.ha.status?.connected) {
      const back = await this.waitFor(() => this.ha.status?.connected && Array.isArray(this.ha.updateList), RESTART_TIMEOUT);
      if (!back) throw new Error('Home Assistant er ikke forbundet');
    }
    if (this.isDone(step)) return; // done meanwhile (installed elsewhere)
    // Progress from the entity while it runs.
    const progress = () => { const u = this.pendingOf(step.id); const p = typeof u?.pct === 'number' ? u.pct : null; if (p !== step.pct) { step.pct = p; this.emit('change'); } };
    this.ha.on('updates', progress);
    try {
      const restarts = ['core', 'supervisor', 'os'].includes(step.kind);
      let lost = false;
      try {
        await this.ha.send({ type: 'call_service', domain: 'update', service: 'install', target: { entity_id: step.id }, service_data: step.backup ? { backup: true } : {} }, CALL_TIMEOUT);
      } catch (e) {
        // Core/OS (and sometimes Supervisor) restart HA under the call: the connection drops before an answer.
        if (!(restarts && e.code === 'HA_DISCONNECTED')) throw e;
        lost = true;
      }
      // Some integrations (Unraid) only notice the new version at their next poll: ask for a fresh state now.
      if (!lost && this.ha.status?.connected) {
        await this.ha.send({ type: 'call_service', domain: 'homeassistant', service: 'update_entity', target: { entity_id: step.id } }, 60_000).catch(() => {});
      }
      if (lost || !this.ha.status?.connected) {
        const back = await this.waitFor(() => this.ha.status?.connected && Array.isArray(this.ha.updateList), RESTART_TIMEOUT);
        if (!back) throw new Error('Home Assistant kom ikke tilbage efter opdateringen');
      }
      const ok = await this.waitFor(() => this.isDone(step), SETTLE_TIMEOUT);
      if (!ok) throw new Error('Opdateringen blev startet, men er ikke meldt færdig endnu – tjek den i Home Assistant');
    } finally {
      this.ha.off('updates', progress);
    }
  }
}
