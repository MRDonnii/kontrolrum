// Kontrolrum extras: event log, containers, camera events, energy, "leaving home", what to watch,
// backups and "ask the house" (local Ollama). Routes live under /api/x/…; index.js wires the hooks (probes, HA deltas).
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { request, getJson, joinUrl } from './http.js';
import * as store from './store.js';

const MAX_EVENTS = 3000;
const CAM_DIR = 'camevents';
const CAM_KEEP = 3 * 86400e3;
const CAM_MAX = 500;
// Containers that ran at least this long are tracked; shorter runs (Kopia's nightly backup and maintenance containers,
// a test, an unnamed one-off) come and go by design and are no loss when they are gone.
const LONG_RUN = 30 * 60_000;
const DET_DA = { person_detected: 'Person', vehicle_detected: 'Køretøj', animal_detected: 'Dyr', package_detected: 'Pakke' };

const dur = (ms) => {
  const m = Math.round(ms / 60000);
  if (m < 1) return 'under et minut';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} t ${m % 60} min` : `${Math.floor(h / 24)} d ${h % 24} t`;
};
const slugOf = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

export class Extras extends EventEmitter {
  constructor(ctx) {
    super();
    this.ctx = ctx; // { ha, getSettings, getServices, getRuntime, getSecrets, getUpdates, getCams, camFrame, adapters, serviceBase, canSee }
    this.events = store.load('events.json', []);
    this.dirty = false;
    // Survives restarts (deploys): open outages and backups already warned about.
    const st = store.load('extras-state.json', {});
    this.down = st.down || {}; // service id -> { since }
    this.prev = new Map(); // HA entity id -> last state (for transitions)
    this.lastDet = {}; // `${base}|${kind}` -> ts (throttle)
    this.known = store.load('containers-known.json', {}); // name -> { first, seen, stopped?, missing? }
    // "Glem" on Containere: name -> { at, was } (what known had), so Indstillinger › Advarsler can undo it
    this.forgotten = store.load('containers-forgotten.json', {});
    this.backupWarned = st.backupWarned || {}; // item id -> day
    this.cache = {};
    fs.mkdirSync(store.file(CAM_DIR), { recursive: true });
    setInterval(() => this.flush(), 30_000);
    setInterval(() => this.tick().catch((e) => console.error('[extras]', e.message)), 60_000);
    setTimeout(() => this.tick().catch(() => {}), 20_000);
  }

  get settings() { return this.ctx.getSettings(); }

  // ---------- event log ----------
  add(kind, level, text, extra = {}) {
    const ev = { t: Date.now(), kind, level, text, ...extra };
    this.events.push(ev);
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
    this.dirty = true;
    this.emit('event', ev);
    return ev;
  }
  flush() {
    if (this.dirty) { this.dirty = false; store.save('events.json', this.events); }
    const st = JSON.stringify({ down: this.down, backupWarned: this.backupWarned });
    if (st !== this.lastState) { this.lastState = st; store.save('extras-state.json', JSON.parse(st)); }
  }

  // Kontrolrum never sends notifications to phones (no Home Assistant notify.* call anywhere): what happens is shown in
  // Kontrolrum itself – the Hændelser page, its count in the menu and a short message on the screen.

  // ---------- service probes: down / up again ----------
  onProbe(svc, prev, p) {
    const cur = p.state;
    const d = this.down[svc.id];
    if (cur === 'down') {
      if (!d) {
        this.down[svc.id] = { since: Date.now() };
        this.add('service', 'critical', `${svc.name} er nede`, { svc: svc.id, detail: p.error || (p.code ? `HTTP ${p.code}` : '') });
      }
    } else if (d && (cur === 'up' || cur === 'warn')) {
      delete this.down[svc.id];
      const took = dur(Date.now() - d.since);
      this.add('service', 'good', `${svc.name} er oppe igen`, { svc: svc.id, detail: `nede i ${took}` });
    }
  }

  // ---------- HA state transitions (containers, doorbell, detections, car, alarm) ----------
  seed(states) { this.prev.clear(); for (const [id, s] of Object.entries(states)) this.prev.set(id, s?.s); }
  onDelta(delta) {
    const o = this.settings.overview || {}; const car = this.settings.car || {};
    // the container switches: Indstillinger's container pattern with {slug} as the name
    let containerRe = null;
    try { const cp = this.settings.ha?.containerPattern; if (cp) containerRe = new RegExp(cp.replace('{slug}', '(.+)')); } catch { /* bad pattern */ }
    for (const [id, s] of Object.entries(delta)) {
      const cur = s?.s; const old = this.prev.get(id);
      this.prev.set(id, cur);
      if (old === undefined || old === cur || cur === undefined) continue;
      const name = s?.a?.friendly_name || id;
      let m;
      if (containerRe && (m = id.match(containerRe))) {
        // "<server> Container x" -> "x" (the server's name differs from home to home)
        const label = name.replace(/^(?:[\w-]+\s+){0,2}?container\s+/i, '').trim() || m[m.length - 1];
        if (cur === 'off' && old === 'on') this.add('container', 'warning', `Container ${label} stoppet`, { entity: id });
        else if (cur === 'on' && old === 'off') this.add('container', 'good', `Container ${label} startet`, { entity: id });
        else if (cur === 'unavailable') this.add('container', 'warning', `Container ${label} er ikke tilgængelig i HA`, { entity: id });
      } else if (/^event\.[a-z0-9_]+_doorbell$/.test(id) && cur !== 'unavailable' && cur !== 'unknown') {
        const base = id.slice(6, -9);
        this.camEvent(base, 'doorbell', 'Det ringer på døren', 'warning');
        this.emit('doorbell', { base, t: Date.now() });
      } else if ((m = id.match(/^binary_sensor\.(.+)_(person_detected|vehicle_detected|animal_detected|package_detected)$/)) && cur === 'on') {
        const base = m[1]; const kind = m[2];
        if (kind === 'vehicle_detected' && !(o.vehicleCams || []).includes(base)) continue;
        const cam = (this.ctx.getCams() || []).find((c) => c.base === base);
        this.camEvent(base, kind, `${DET_DA[kind]} ved ${cam?.name || base}`, 'info');
      } else if (car.chargerMode && id === car.chargerMode) {
        if (cur === 'connected_charging') this.add('car', 'good', `${car.name || 'Bilen'} begyndte at lade`, { entity: id });
        else if (old === 'connected_charging') this.add('car', 'info', `${car.name || 'Bilen'} stoppede med at lade`, { entity: id, detail: { connected_finished: 'færdig', connected_requesting: 'venter', disconnected: 'kabel taget ud' }[cur] || cur });
        else if (cur === 'disconnected' && old !== 'unavailable') this.add('car', 'info', `${car.name || 'Bilen'}s kabel er taget ud`, { entity: id });
        else if (old === 'disconnected' && /^connected/.test(cur)) this.add('car', 'info', `${car.name || 'Bilen'} er sat til laderen`, { entity: id });
      } else if (o.alarm && id === o.alarm) {
        const DA = { armed_away: 'tilkoblet (ude)', armed_home: 'tilkoblet (hjemme)', armed_night: 'tilkoblet (nat)', disarmed: 'frakoblet', triggered: 'UDLØST', pending: 'ved at tilkoble', arming: 'tilkobler' };
        this.add('alarm', cur === 'triggered' ? 'critical' : 'info', `Alarmen er ${DA[cur] || cur}`, { entity: id });
      }
    }
  }
  onHaStatus(st) {
    const was = this.haConnected;
    this.haConnected = !!st.connected;
    if (was === undefined) return;
    if (was && !st.connected) this.add('ha', 'warning', 'Forbindelsen til Home Assistant blev afbrudt', { detail: st.error || '' });
    else if (!was && st.connected) this.add('ha', 'good', 'Forbundet til Home Assistant igen', { detail: st.version || '' });
  }
  onUpdateDone(name, ok, err) {
    this.add('update', ok ? 'good' : 'critical', ok ? `${name} er opdateret` : `Opdatering af ${name} fejlede`, { detail: err || '' });
  }

  async camEvent(base, kind, text, level) {
    const key = `${base}|${kind}`;
    if (Date.now() - (this.lastDet[key] || 0) < 60_000) return;
    this.lastDet[key] = Date.now();
    let img = null;
    try {
      const buf = await this.ctx.camFrame(base);
      if (buf) { img = `${Date.now()}-${base}.jpg`; fs.writeFileSync(path.join(store.file(CAM_DIR), img), buf); }
    } catch { /* event without picture */ }
    this.add('camera', level, text, { cam: base, det: kind, img });
    this.pruneCamImages();
  }
  pruneCamImages() {
    const dir = store.file(CAM_DIR);
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).sort();
    const old = Date.now() - CAM_KEEP;
    for (const [i, f] of files.entries()) if (parseInt(f, 10) < old || i < files.length - CAM_MAX) fs.rmSync(path.join(dir, f), { force: true });
  }

  // ---------- every minute: forget outages of removed services, containers, backups ----------
  async tick() {
    const services = this.ctx.getServices();
    for (const id of Object.keys(this.down)) {
      const svc = services.find((s) => s.id === id);
      if (!svc || svc.monitor === false) delete this.down[id];
    }
    await this.checkContainers().catch(() => {});
    await this.checkBackups().catch(() => {});
  }

  // The short status at the top of Hændelser (GET /api/x/digest).
  async digest() {
    const services = this.ctx.getServices().filter((s) => s.monitor !== false && !s.disabled);
    const rt = this.ctx.getRuntime();
    const down = services.filter((s) => rt[s.id]?.probe?.state === 'down').map((s) => s.name);
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const night = this.events.filter((e) => e.t >= start.getTime() - 6 * 3600e3 && e.kind === 'service' && e.level === 'critical');
    // Music Assistant's direct check is for the badge and the update page only, never for the phone.
    const upd = (this.ctx.getUpdates()?.items || []).filter((x) => x.counts !== false && !x.directOnly).length;
    const backups = await this.backups().catch(() => ({ items: [] }));
    const bad = backups.items.filter((b) => b.level === 'critical').map((b) => b.name);
    const lines = [down.length ? `Nede: ${down.join(', ')}` : `Alle ${services.length} tjenester kører`];
    if (night.length) lines.push(`${night.length} udfald i nat (${[...new Set(night.map((e) => this.svcName(e.svc)))].join(', ')})`);
    if (upd) lines.push(`${upd} opdatering${upd > 1 ? 'er' : ''} klar`);
    if (bad.length) lines.push(`Gammel backup: ${bad.join(', ')}`);
    const missing = Object.entries(this.known).filter(([, k]) => k.missing).map(([n]) => n);
    if (missing.length) lines.push(`Container findes ikke længere: ${missing.join(', ')}`);
    const stopped = Object.entries(this.known).filter(([, k]) => k.stopped).map(([n]) => n);
    if (stopped.length) lines.push(`Container stoppet: ${stopped.join(', ')}`);
    return lines.join('\n');
  }
  svcName(id) { return this.ctx.getServices().find((s) => s.id === id)?.name || id; }

  // ---------- containers (Glances on the Unraid host) ----------
  glancesBase() {
    const g = this.ctx.getServices().find((s) => s.adapter === 'glances' && /10\.0\.0\.10\b/.test(s.url || '')) || this.ctx.getServices().find((s) => s.id === 'glances');
    return g ? (g.apiUrl || g.url) : null;
  }
  async containers() {
    if (this.cache.ct && Date.now() - this.cache.ct.at < 10_000) return this.cache.ct.data;
    const base = this.glancesBase();
    if (!base) throw new Error('Ingen Glances-tjeneste på Unraid');
    const list = await getJson(joinUrl(base, 'api/4/containers'), { timeout: 8000, maxBytes: 4_000_000 });
    const ha = this.ctx.ha;
    const services = this.ctx.getServices();
    const data = list.map((c) => {
      const slug = slugOf(c.name);
      const sw = this.switchFor(c.name);
      const svc = services.find((s) => s.container && slugOf(s.container) === slug);
      return {
        name: c.name, status: c.status, uptime: c.uptime, cpu: c.cpu_percent ?? c.cpu?.total ?? null,
        mem: c.memory_usage ?? c.memory?.usage ?? null, memLimit: c.memory_limit ?? c.memory?.limit ?? null,
        rx: c.network_rx ?? null, tx: c.network_tx ?? null, image: Array.isArray(c.image) ? c.image[0] : c.image,
        switch: sw, switchState: sw ? ha.states.get(sw)?.s : null, svc: svc?.id || null,
      };
    }).sort((a, b) => a.name.localeCompare(b.name, 'da'));
    this.cache.ct = { at: Date.now(), data };
    return data;
  }
  // The Unraid integration's switch for a container: it exists for stopped containers too (Glances lists only running ones).
  switchFor(name) {
    const pattern = this.settings.ha?.containerPattern || '';
    if (!pattern) return null;
    const re = new RegExp(pattern.replace('{slug}', slugOf(name)));
    return [...this.ctx.ha.states.keys()].find((k) => re.test(k)) || null;
  }
  async checkContainers() {
    if (this.cache.ctCheck && Date.now() - this.cache.ctCheck < 110_000) return;
    this.cache.ctCheck = Date.now();
    const list = await this.containers();
    const names = new Set(list.map((c) => c.name));
    const now = Date.now(); let changed = false;
    for (const c of list) {
      const k = this.known[c.name];
      if (!k) { this.known[c.name] = { first: now, seen: now }; changed = true; continue; }
      k.first ??= 0; // tracked before 1.26.2 and running: a real container
      if (k.missing || k.stopped) { delete k.missing; delete k.stopped; this.add('container', 'good', `Container ${c.name} kører igen`); }
      k.seen = now; changed = true;
    }
    for (const [name, k] of Object.entries(this.known)) {
      if (names.has(name)) continue;
      const sw = this.switchFor(name);
      const swState = sw ? this.ctx.ha.states.get(sw)?.s : null;
      if (k.first === undefined) { k.first = sw ? 0 : k.seen; changed = true; } // before 1.26.2: only containers Unraid knows count
      if (k.seen - k.first < LONG_RUN || now - k.seen > 7 * 86400e3) { delete this.known[name]; changed = true; continue; }
      if (now - k.seen < 3 * 60_000) continue;
      if (swState === 'off') {
        if (!k.stopped) {
          k.stopped = now; delete k.missing; changed = true;
          this.add('container', 'warning', `Container ${name} er stoppet`, { detail: 'Den findes stadig på Unraid og kan startes igen' });
        }
      } else if (!sw || swState === 'unavailable') {
        if (!k.missing) {
          k.missing = now; delete k.stopped; changed = true;
          this.add('container', 'critical', `Container ${name} findes ikke længere på Unraid`, { detail: 'Slettet eller ikke genoprettet' });
        }
      } // the switch says on but Glances doesn't list it yet: just recreated or starting
    }
    if (changed) store.save('containers-known.json', this.known);
  }
  // Stop warning about a container that was stopped or removed on purpose.
  forgetContainer(name) {
    if (!this.known[name]) throw new Error('Ukendt container');
    this.forgotten[name] = { at: Date.now(), was: this.known[name] };
    // the newest 50 are kept for "Fortryd"
    const keep = Object.entries(this.forgotten).sort((a, b) => b[1].at - a[1].at).slice(0, 50);
    this.forgotten = Object.fromEntries(keep);
    delete this.known[name];
    store.save('containers-known.json', this.known);
    store.save('containers-forgotten.json', this.forgotten);
  }
  // "Fortryd": it is watched again as before (unless it has turned up again in the meantime – then it already is).
  unforgetContainer(name) {
    const f = this.forgotten[name];
    if (!f) throw new Error('Containeren er ikke glemt');
    if (!this.known[name] && f.was && typeof f.was === 'object') this.known[name] = f.was;
    delete this.forgotten[name];
    store.save('containers-known.json', this.known);
    store.save('containers-forgotten.json', this.forgotten);
  }
  forgottenList() {
    return Object.entries(this.forgotten).sort((a, b) => b[1].at - a[1].at)
      .map(([name, f]) => ({ name, at: f.at, state: f.was?.missing ? 'missing' : f.was?.stopped ? 'stopped' : '' }));
  }
  async containerAction(name, action) {
    const list = await this.containers();
    const c = list.find((x) => x.name === name);
    // A stopped container is not in Glances' list; the known ones can still be started through their switch.
    if (!c && !this.known[name]) throw new Error('Ukendt container');
    const sw = c?.switch || this.switchFor(name);
    if (!sw) throw new Error('Containeren har ingen kontakt i Home Assistant (Unraid-integrationen)');
    const ha = this.ctx.ha;
    if (action === 'start') await ha.callService('switch', 'turn_on', sw);
    else if (action === 'stop') await ha.callService('switch', 'turn_off', sw);
    else if (action === 'restart') {
      await ha.callService('switch', 'turn_off', sw);
      for (let i = 0; i < 30 && ha.states.get(sw)?.s !== 'off'; i++) await new Promise((r) => setTimeout(r, 1000));
      await ha.callService('switch', 'turn_on', sw);
    } else throw new Error('Ukendt handling');
    this.cache.ct = null;
  }

  // ---------- energy ----------
  async energy() {
    if (this.cache.en && Date.now() - this.cache.en.at < 60_000) return this.cache.en.data;
    const cfg = this.settings.energy || {};
    const ha = this.ctx.ha;
    const groups = [];
    const ids = new Set();
    for (const g of cfg.groups || []) for (const it of g.items || []) for (const k of ['today', 'month', 'total', 'per', 'kwh']) if (it[k]) ids.add(it[k]);
    for (const k of ['house', 'houseMonth', 'price']) if (cfg[k]) ids.add(cfg[k]);
    // Groups made from a pattern (e.g. Room Energy Optimizer's rooms).
    const auto = (cfg.groups || []).filter((g) => g.auto);
    let autoIds = {};
    if (auto.length) {
      autoIds = await ha.templateJson(`{% set ns = namespace(o={}) %}{% for p in ${JSON.stringify(auto.map((g) => g.auto))} %}{% set ns.o = dict(ns.o, **{p: states.sensor | map(attribute='entity_id') | select('match', p) | list}) %}{% endfor %}{{ ns.o | tojson }}`).catch(() => ({}));
      for (const l of Object.values(autoIds)) l.forEach((i) => ids.add(i));
    }
    const S = await ha.statesOf([...ids]);
    const val = (id) => { const s = S[id]; if (!s) return null; const n = parseFloat(s.s); return isNaN(n) ? null : n; };
    for (const g of cfg.groups || []) {
      let items = g.items || [];
      if (g.auto) {
        const re = new RegExp(g.auto);
        items = (autoIds[g.auto] || []).map((id) => ({ name: (S[id]?.n || id).replace(/^(Rumenergioptimering|Room Energy Optimizer)\s+/i, '').replace(/\s+estimated cost this month$/i, '').replace(/^\w/, (c) => c.toUpperCase()), [g.autoKey || 'month']: id, _m: id.match(re)?.[1] }));
      }
      const rows = items.map((it) => ({ name: it.name, icon: it.icon, today: val(it.today), month: val(it.month), total: val(it.total), per: val(it.per), kwh: val(it.kwh), year: val(it.year) }))
        .filter((r) => [r.today, r.month, r.total, r.per, r.kwh].some((x) => x != null));
      if (rows.length) groups.push({ title: g.title, kind: g.kind || 'cost', rows: g.sort ? rows.sort((a, b) => (b.month ?? 0) - (a.month ?? 0)) : rows });
    }
    // Today vs yesterday, hourly, from the recorder's statistics of the daily house meter.
    let curve = null;
    if (cfg.house) {
      try {
        const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - 1);
        const st = await ha.statistics([cfg.house], start, Date.now(), 'hour', ['change']);
        const rows = st?.[cfg.house] || [];
        const today0 = new Date(); today0.setHours(0, 0, 0, 0);
        const yesterday = Array(24).fill(null); const today = Array(24).fill(null);
        for (const r of rows) {
          const t = new Date(r.start); const h = t.getHours(); const v = r.change == null ? null : Math.max(0, r.change);
          if (t >= today0) today[h] = v; else yesterday[h] = v;
        }
        const sumTo = (arr, n) => arr.slice(0, n).reduce((a, v) => a + (v || 0), 0);
        const nowH = new Date().getHours();
        const soFar = val(cfg.house) ?? sumTo(today, nowH);
        // The recorder only has finished hours; the running hour is what the meter shows beyond them.
        if (today[nowH] == null) today[nowH] = Math.max(0, soFar - sumTo(today, nowH));
        curve = { today, yesterday, todaySoFar: soFar, yesterdaySame: sumTo(yesterday, nowH) + (yesterday[nowH] || 0) * (new Date().getMinutes() / 60), yesterdayTotal: sumTo(yesterday, 24) };
      } catch (e) { curve = { error: e.message }; }
    }
    const data = { groups, curve, houseMonth: val(cfg.houseMonth), unitHouse: S[cfg.house]?.u || 'kWh' };
    this.cache.en = { at: Date.now(), data };
    return data;
  }

  // ---------- leaving home ----------
  async leave() {
    const cfg = this.settings.leave || {};
    // blank = nothing left out ('^$' matches no entity id; an empty pattern would match all of them)
    const ex = cfg.exclude || this.settings.fallbacks?.leaveExclude || '^$';
    const alarm = this.settings.overview?.alarm || '';
    const tpl = `{% set ex = ${JSON.stringify(ex)} %}{% set ns = namespace(open=[], locks=[], lights=[], covers=[], tvs=[]) %}
{% for s in states.binary_sensor if s.state == 'on' and s.attributes.get('device_class') in ['door','window','garage_door','opening'] and not (s.entity_id is search(ex)) %}{% set ns.open = ns.open + [{'id': s.entity_id, 'name': s.name, 'area': area_name(s.entity_id), 'dc': s.attributes.get('device_class'), 'since': as_timestamp(s.last_changed) | int(0)}] %}{% endfor %}
{% for s in states.lock if s.state in ['unlocked','open','opening','jammed','unlocking'] and not (s.entity_id is search(ex)) %}{% set ns.locks = ns.locks + [{'id': s.entity_id, 'name': s.name, 'area': area_name(s.entity_id), 'state': s.state}] %}{% endfor %}
{% for s in states.light if s.state == 'on' and not s.attributes.get('entity_id') and not (s.entity_id is search(ex)) %}{% set ns.lights = ns.lights + [{'id': s.entity_id, 'name': s.name, 'area': area_name(s.entity_id)}] %}{% endfor %}
{% for s in states.cover if s.state in ['open','opening'] and s.attributes.get('device_class') in ['garage','gate','door'] and not (s.entity_id is search(ex)) %}{% set ns.covers = ns.covers + [{'id': s.entity_id, 'name': s.name, 'area': area_name(s.entity_id)}] %}{% endfor %}
{% for s in states.media_player if s.state in ['on','playing','paused'] and s.attributes.get('device_class') == 'tv' %}{% set ns.tvs = ns.tvs + [{'id': s.entity_id, 'name': s.name, 'area': area_name(s.entity_id), 'state': s.state}] %}{% endfor %}
{{ {'open': ns.open, 'locks': ns.locks, 'lights': ns.lights, 'covers': ns.covers, 'tvs': ns.tvs, 'alarm': states(${JSON.stringify(alarm)}) if ${JSON.stringify(alarm)} else none} | tojson }}`;
    return this.ctx.ha.templateJson(tpl);
  }
  async leaveAction(action, id) {
    const ha = this.ctx.ha;
    const l = await this.leave();
    if (action === 'lights-off') { if (l.lights.length) await ha.callRaw('light', 'turn_off', {}, { entity_id: l.lights.map((x) => x.id) }); return l.lights.length; }
    if (action === 'light-off' && l.lights.some((x) => x.id === id)) { await ha.callService('light', 'turn_off', id); return 1; }
    if (action === 'lock' && l.locks.some((x) => x.id === id)) { await ha.callService('lock', 'lock', id); return 1; }
    if (action === 'tv-off' && l.tvs.some((x) => x.id === id)) { await ha.callService('media_player', 'turn_off', id); return 1; }
    if (action === 'cover-close' && l.covers.some((x) => x.id === id)) { await ha.callService('cover', 'close_cover', id); return 1; }
    throw new Error('Ukendt handling');
  }

  // ---------- varme ----------
  // The entities the Varme page may change (plus the few sensors shown beside them) …
  heatCtlIds() {
    const c = this.settings.heat || {};
    const v = c.vent || {};
    return [c.mode, ...(c.rooms || []), ...(c.floors || []).flatMap((f) => [f.entity, f.temp]), ...(c.pumps || []).flatMap((p) => [p.entity, p.use]),
      c.sourceAuto, v.mode, v.level, v.effective, v.bypass, v.afterheat, ...(v.cool || []), v.coolStop, ...(v.boost || []), v.boostStop,
      v.freeCool, v.fireplace, v.bonfire].filter(Boolean);
  }
  // … and the ventilation card's facts and alarms, which are read only (never in heatSet).
  heatInfoIds() {
    const v = this.settings.heat?.vent || {};
    const info = v.info && typeof v.info === 'object' ? Object.values(v.info) : [];
    const u = this.settings.heat?.usage || {};
    const ru = this.settings.heat?.roomUse && typeof this.settings.heat.roomUse === 'object' ? Object.values(this.settings.heat.roomUse) : [];
    const use = [...Object.values(u.district || {}), ...(Array.isArray(u.units) ? u.units : []).flatMap((x) => [x?.power, x?.today, x?.month, x?.heat]), ...ru.flatMap((x) => [x?.power, x?.costMonth, x?.valve])];
    return [...info, ...(Array.isArray(v.alarms) ? v.alarms : []), ...use].filter((x) => typeof x === 'string' && /^[a-z_]+\.[a-z0-9_]+$/.test(x));
  }
  heatIds() { return [...new Set([...this.heatCtlIds(), ...this.heatInfoIds()])]; }
  async heat() {
    const ctlIds = [...new Set(this.heatCtlIds())];
    const infoIds = this.heatInfoIds().filter((id) => !ctlIds.includes(id));
    // the read-only facts only carry their state, name and unit (the payload is fetched every 10 s)
    const tpl = `{% set ns = namespace(o={}) %}{% for id in ${JSON.stringify(ctlIds)} %}{% set s = states[id] %}{% if s %}{% set a = s.attributes %}{% set ns.o = dict(ns.o, **{id: {'s': s.state, 'name': a.get('friendly_name'), 'area': area_name(id), 'cur': a.get('current_temperature'), 'target': a.get('temperature'), 'action': a.get('hvac_action'), 'modes': a.get('hvac_modes'), 'min': a.get('min_temp', a.get('min')), 'max': a.get('max_temp', a.get('max')), 'step': a.get('target_temp_step', a.get('step')), 'options': a.get('options'), 'unit': a.get('unit_of_measurement')}}) %}{% endif %}{% endfor %}`
      + `{% for id in ${JSON.stringify(infoIds)} %}{% set s = states[id] %}{% if s %}{% set ns.o = dict(ns.o, **{id: {'s': s.state, 'name': s.attributes.get('friendly_name'), 'unit': s.attributes.get('unit_of_measurement')}}) %}{% endif %}{% endfor %}{{ ns.o | tojson }}`;
    const [states, hours] = await Promise.all([this.ctx.ha.templateJson(tpl), this.heatHours().catch((e) => { if (this.cache.heatHoursErr !== e.message) console.log(`[varme] forbrug pr. time fejlede: ${e.message}`); this.cache.heatHoursErr = e.message; return null; })]);
    return { cfg: this.settings.heat || {}, states, hours };
  }
  // "Forbrug i dag" as a graph: kWh per hour since midnight – district heating split into radiators and hot water, and the
  // electric units together (long-term statistics, "change" per hour; cached 5 min, the page polls every 10 s).
  async heatHours() {
    const u = this.settings.heat?.usage || {}; const d = u.district || {};
    const el = (Array.isArray(u.units) ? u.units : []).map((x) => x?.today).filter(Boolean);
    const roomPow = Object.entries(this.settings.heat?.roomUse || {}).map(([room, x]) => [room, x?.power]).filter(([, id]) => id);
    const ids = [d.radiator, d.water, ...el].filter(Boolean);
    if (!ids.length && !roomPow.length) return null;
    const c = this.cache.heatHours;
    if (c && Date.now() - c.at < 5 * 60_000) return c.data;
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const yStart = new Date(start); yStart.setDate(yStart.getDate() - 1);   // yesterday too: Overblik's Varmeforbrug compares
    const [st, sm] = await Promise.all([
      ids.length ? this.ctx.ha.statistics(ids, yStart.getTime(), Date.now(), 'hour', ['change']) : {},
      roomPow.length ? this.ctx.ha.statistics(roomPow.map(([, id]) => id), start.getTime(), Date.now(), 'hour', ['mean']).catch(() => ({})) : {},
    ]);
    // each room's radiator: kWh in the finished hours today (the hourly mean of its W estimate), the running hour added on the page
    const rooms = Object.fromEntries(roomPow.map(([room, id]) => [room, Math.round((sm?.[id] || []).reduce((a, r) => a + Math.max(0, Number(r.mean) || 0), 0)) / 1000]));
    const roomHours = (sm && Object.values(sm)[0]?.length) || 0;
    const at = (id) => new Map((st?.[id] || []).map((r) => [Math.round(Number(r.start) / 3600e3), Number(r.change) || 0]));
    const R = at(d.radiator); const W = at(d.water); const E = el.map(at);
    const h0 = Math.round(start.getTime() / 3600e3); const now = Math.floor(Date.now() / 3600e3);
    const r2 = (x) => Math.round(x * 1000) / 1000;
    const rows = [];
    for (let h = h0; h <= now; h++) rows.push({ t: h * 3600e3, rad: r2(Math.max(0, R.get(h) || 0)), water: r2(Math.max(0, W.get(h) || 0)), el: r2(E.reduce((a, m) => a + Math.max(0, m.get(h) || 0), 0)) });
    const yRows = [];
    for (let h = Math.round(yStart.getTime() / 3600e3); h < h0; h++) yRows.push({ t: h * 3600e3, rad: r2(Math.max(0, R.get(h) || 0)), water: r2(Math.max(0, W.get(h) || 0)) });
    const data = { start: start.getTime(), rows, yRows, rooms, roomHours };
    if (!this.cache.heatHours) console.log(`[varme] forbrug pr. time: ${rows.length} timer, fjernvarme ${rows.filter((r) => r.rad || r.water).length} med data, ${Object.values(rooms).filter((x) => x > 0).length}/${roomPow.length} rum med kWh`);
    this.cache.heatHours = { at: Date.now(), data };
    return data;
  }
  // One change from the Varme page; only the configured controls, values within the entity's own limits.
  async heatSet(id, op, value) {
    if (!this.heatCtlIds().includes(id)) throw new Error('Den må ikke styres herfra');
    const { states } = await this.heat();
    const e = states[id];
    if (!e) throw new Error('Findes ikke i Home Assistant');
    const ha = this.ctx.ha;
    const domain = id.split('.')[0];
    const clamp = (v) => { const n = Number(v); if (!Number.isFinite(n)) throw new Error('Ugyldig værdi'); const st = Number(e.step) || 0.5; return Math.min(Number(e.max ?? 35), Math.max(Number(e.min ?? 5), Math.round(n / st) * st)); };
    if (domain === 'climate' && op === 'temp') return ha.callRaw('climate', 'set_temperature', { temperature: clamp(value) }, { entity_id: id });
    if (domain === 'climate' && op === 'mode') { if (!(e.modes || []).includes(value)) throw new Error('Ukendt tilstand'); return ha.callRaw('climate', 'set_hvac_mode', { hvac_mode: value }, { entity_id: id }); }
    if ((domain === 'input_number' || domain === 'number') && op === 'value') return ha.callRaw(domain, 'set_value', { value: clamp(value) }, { entity_id: id });
    if ((domain === 'input_boolean' || domain === 'switch') && op === 'toggle') return ha.callRaw(domain, value ? 'turn_on' : 'turn_off', {}, { entity_id: id });
    if ((domain === 'select' || domain === 'input_select') && op === 'option') { if (!(e.options || []).includes(value)) throw new Error('Ukendt valg'); return ha.callRaw(domain, 'select_option', { option: value }, { entity_id: id }); }
    if (domain === 'button' && op === 'press') return ha.callRaw('button', 'press', {}, { entity_id: id });
    throw new Error('Ukendt handling');
  }

  // ---------- backups ----------
  async backups() {
    if (this.cache.bk && Date.now() - this.cache.bk.at < 120_000) return this.cache.bk.data;
    const cfg = this.settings.backups || { items: [] };
    const ha = this.ctx.ha;
    const ids = cfg.items.filter((i) => i.entity).map((i) => i.entity).concat(cfg.items.filter((i) => i.next).map((i) => i.next), cfg.usage ? [cfg.usage] : []);
    const S = await ha.statesOf(ids).catch(() => ({}));
    const root = cfg.dir || '/backup';
    const items = cfg.items.map((it) => {
      let at = null; let extra = ''; let failed = false;
      if (it.status) {
        try {
          const j = JSON.parse(fs.readFileSync(path.join(root, it.status), 'utf8'));
          at = j.finished ? j.finished * 1000 : null;
          failed = j.ok === false;
          const dur = j.started && j.finished ? Math.max(0, j.finished - j.started) : null;
          extra = failed ? `FEJLEDE: ${j.error || j.message || `kode ${j.rc}`}` : [j.message, j.restoreTest, j.mariadb ? `HA-database: ${j.mariadb}` : '', dur != null ? `tog ${dur < 90 ? `${dur} s` : `${Math.round(dur / 60)} min`}` : ''].filter(Boolean).join(' · ');
        } catch (e) { extra = e.code === 'ENOENT' ? (it.missing || 'ingen status endnu') : e.message; }
      } else if (it.entity) {
        const v = S[it.entity]?.s;
        const t = v ? Date.parse(String(v).replace(' ', 'T')) : NaN;
        at = Number.isFinite(t) ? t : null;
        if (it.next && S[it.next]?.s && Number.isFinite(Date.parse(S[it.next].s))) extra = `næste ${new Date(S[it.next].s).toLocaleString('da-DK', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`;
      } else if (it.glob) {
        try {
          const dir = path.join(root, it.dir || '');
          const re = new RegExp(it.glob);
          const files = fs.readdirSync(dir).filter((f) => re.test(f)).map((f) => { const s = fs.statSync(path.join(dir, f)); return { f, t: s.mtimeMs, size: s.size }; }).sort((a, b) => b.t - a.t);
          if (files.length) { at = files[0].t; extra = `${files.length} fil${files.length > 1 ? 'er' : ''} · ${(files.reduce((a, x) => a + x.size, 0) / 1e9).toLocaleString('da-DK', { maximumFractionDigits: 1 })} GB`; }
        } catch (e) { extra = e.code === 'ENOENT' ? 'mappen findes ikke i containeren' : e.message; }
      }
      const age = at ? Date.now() - at : null;
      const level = failed ? 'critical' : age == null ? 'unknown' : age > (it.critH ?? 72) * 3600e3 ? 'critical' : age > (it.warnH ?? 30) * 3600e3 ? 'warning' : 'good';
      return { id: it.id, name: it.name, at, age, level, extra, note: it.note || '', failed };
    });
    const usage = cfg.usage && S[cfg.usage] ? parseFloat(S[cfg.usage].s) : null;
    const data = { items, usage };
    this.cache.bk = { at: Date.now(), data };
    return data;
  }
  async checkBackups() {
    if (this.cache.bkCheck && Date.now() - this.cache.bkCheck < 30 * 60_000) return;
    this.cache.bkCheck = Date.now();
    const { items } = await this.backups();
    const day = new Date().toDateString();
    // A backup that is fine again may warn again next time it gets old.
    for (const b of items.filter((x) => x.level === 'good')) delete this.backupWarned[b.id];
    for (const b of items.filter((x) => x.failed && x.at)) {
      if (this.backupWarned[`${b.id}|run`] === b.at) continue;
      this.backupWarned[`${b.id}|run`] = b.at;
      this.add('backup', 'critical', `${b.name} fejlede`, { detail: b.extra });
    }
    for (const b of items.filter((x) => x.level === 'critical' && !x.failed)) {
      if (this.backupWarned[b.id] === day) continue;
      const first = !this.backupWarned[b.id];
      this.backupWarned[b.id] = day;
      if (first) {
        this.add('backup', 'critical', `Backup for gammel: ${b.name}`, { detail: b.at ? `seneste ${dur(b.age)} siden` : 'ingen backup fundet' });
      }
    }
  }

  // ---------- what to watch (Plex/Jellyfin continue + next up, Overseerr search/request) ----------
  async watch(user) {
    const services = this.ctx.getServices().filter((s) => ['plex', 'jellyfin'].includes(s.adapter) && !s.disabled && this.ctx.canSee(user, s));
    const out = [];
    await Promise.all(services.map(async (svc) => {
      const a = this.ctx.adapters[svc.adapter];
      if (!a?.watch) return;
      const key = `w|${svc.id}`;
      if (!this.cache[key] || Date.now() - this.cache[key].at > 120_000) {
        try { this.cache[key] = { at: Date.now(), data: await a.watch({ base: this.ctx.serviceBase(svc), secrets: this.ctx.getSecrets()[svc.id] || {} }) }; } catch (e) { this.cache[key] = { at: Date.now(), data: { error: e.message } }; }
      }
      out.push({ svc: svc.id, name: svc.name, ...this.cache[key].data });
    }));
    const seerr = this.ctx.getServices().find((s) => ['overseerr', 'jellyseerr'].includes(s.adapter) && this.ctx.canSee(user, s) && this.ctx.getSecrets()[s.id]?.apiKey);
    return { sources: out.sort((a, b) => a.name.localeCompare(b.name)), request: seerr ? seerr.id : null };
  }
  seerr(user) {
    const s = this.ctx.getServices().find((x) => ['overseerr', 'jellyseerr'].includes(x.adapter) && this.ctx.canSee(user, x) && this.ctx.getSecrets()[x.id]?.apiKey);
    if (!s) throw new Error('Ingen Overseerr med API-nøgle');
    return { base: this.ctx.serviceBase(s), h: { 'X-Api-Key': this.ctx.getSecrets()[s.id].apiKey } };
  }
  async search(user, q) {
    const { base, h } = this.seerr(user);
    const r = await getJson(joinUrl(base, `api/v1/search?query=${encodeURIComponent(q)}&page=1&language=da`), { headers: h, timeout: 12_000 });
    const STATUS = { 2: 'Bestilt', 3: 'Henter', 4: 'Delvist', 5: 'Findes' };
    return (r.results || []).filter((x) => ['movie', 'tv'].includes(x.mediaType)).slice(0, 18).map((x) => ({
      id: x.id, type: x.mediaType, title: x.title || x.name, year: String(x.releaseDate || x.firstAirDate || '').slice(0, 4),
      poster: x.posterPath ? `https://image.tmdb.org/t/p/w185${x.posterPath}` : null, overview: (x.overview || '').slice(0, 260),
      status: STATUS[x.mediaInfo?.status] || null,
    }));
  }
  async requestMedia(user, type, id) {
    const { base, h } = this.seerr(user);
    const body = { mediaType: type, mediaId: Number(id), ...(type === 'tv' ? { seasons: 'all' } : {}) };
    const r = await request(joinUrl(base, 'api/v1/request'), { method: 'POST', headers: h, body, timeout: 15_000 });
    if (!r.ok) throw new Error(r.json?.message || `Overseerr svarede ${r.status}`);
    this.add('media', 'good', `Bestilt i Overseerr: ${r.json?.media?.title || `${type} ${id}`}`, { detail: user.name || user.username });
    return r.json;
  }

  // ---------- scenes (family view) ----------
  async scenes() {
    const list = await this.ctx.ha.templateJson(`{% set ns = namespace(o=[]) %}{% for s in states.scene %}{% set ns.o = ns.o + [{'id': s.entity_id, 'name': s.name, 'area': area_name(s.entity_id)}] %}{% endfor %}{{ ns.o | tojson }}`);
    return list.sort((a, b) => a.name.localeCompare(b.name, 'da'));
  }

  // ---------- ask the house (local Ollama) ----------
  // The whole house as the model sees it (user 2026-11-17: "Den skal kunne se alt"): every area with its lights, climate,
  // covers, locks, media, robots and the sensors that describe a room (temperature, humidity, CO2, doors/windows, water,
  // smoke, presence, low batteries), then the people, alarm panels and calendars. One HA template, cached 60 s.
  async haSnapshot() {
    if (this.cache.snap && Date.now() - this.cache.snap.at < 60_000) return this.cache.snap.text;
    const tpl = `{%- set D = ['light','climate','cover','lock','media_player','vacuum','lawn_mower','fan','alarm_control_panel','water_heater','humidifier','valve'] -%}
{%- set DC = ['temperature','humidity','carbon_dioxide','pm25','door','window','opening','garage_door','moisture','smoke','gas','carbon_monoxide','occupancy','presence','battery'] -%}
{%- set ns = namespace(o=[]) -%}
{%- for a in areas() -%}{%- set en = namespace(e=[]) -%}
{%- for id in area_entities(a) -%}{%- set s = states[id] -%}
{%- if s and s.state not in ['unavailable','unknown'] -%}{%- set dc = s.attributes.device_class | default('', true) -%}
{%- if s.domain in D or (s.domain in ['sensor','binary_sensor'] and dc in DC and (dc != 'battery' or (s.state | float(100)) < 25)) -%}
{%- set x = '' -%}
{%- if s.domain == 'climate' -%}{%- set x = (s.attributes.current_temperature | string) ~ '|' ~ (s.attributes.temperature | string) ~ '|' ~ (s.attributes.hvac_action | default('', true)) -%}
{%- elif s.domain == 'light' and s.state == 'on' -%}{%- set x = ((s.attributes.brightness | default(255, true) | int) * 100 / 255) | round(0) | int | string -%}
{%- elif s.domain == 'media_player' and s.state == 'playing' -%}{%- set x = (s.attributes.media_title | default('', true)) ~ ' – ' ~ (s.attributes.media_artist | default('', true)) -%}
{%- elif s.domain == 'vacuum' or s.domain == 'lawn_mower' -%}{%- set x = (s.attributes.battery_level | default('', true) | string) -%}{%- endif -%}
{%- set en.e = en.e + [[s.name, s.state, s.attributes.unit_of_measurement | default('', true), dc, s.domain, x]] -%}
{%- endif -%}{%- endif -%}{%- endfor -%}
{%- if en.e -%}{%- set ns.o = ns.o + [{'a': area_name(a), 'e': en.e}] -%}{%- endif -%}{%- endfor -%}
{%- set g = namespace(p=[], al=[], c=[]) -%}
{%- for s in states.person -%}{%- set g.p = g.p + [[s.name, s.state]] -%}{%- endfor -%}
{%- for s in states.alarm_control_panel -%}{%- set g.al = g.al + [[s.name, s.state]] -%}{%- endfor -%}
{%- for s in states.calendar -%}{%- if s.attributes.message -%}{%- set g.c = g.c + [[s.name, s.attributes.message, s.attributes.start_time | default('', true), s.state]] -%}{%- endif -%}{%- endfor -%}
{{ {'areas': ns.o, 'people': g.p, 'alarms': g.al, 'cal': g.c} | tojson }}`;
    const d = await this.ctx.ha.templateJson(tpl);
    const ON = { light: ['tændt', 'slukket'], fan: ['kører', 'slukket'] };
    const BIN = { door: ['åben', 'lukket'], window: ['åbent', 'lukket'], opening: ['åben', 'lukket'], garage_door: ['åben', 'lukket'], moisture: ['VAND!', 'tørt'],
      smoke: ['RØG!', 'ok'], gas: ['GAS!', 'ok'], carbon_monoxide: ['CO!', 'ok'], occupancy: ['nogen', 'ingen'], presence: ['nogen', 'ingen'] };
    const LOCK = { locked: 'låst', unlocked: 'ulåst', open: 'åben', jammed: 'blokeret' };
    const one = ([name, s, u, dc, dom, x]) => {
      if (dom === 'climate') { const [cur, tgt, act] = String(x).split('|'); return `${name}: ${s === 'off' ? 'slukket' : `${cur}° → mål ${tgt}°${act ? ` (${act})` : ''}`}`; }
      if (dom === 'light') return `${name} ${s === 'on' ? `tændt${x ? ` ${x} %` : ''}` : 'slukket'}`;
      if (dom === 'media_player') return `${name}: ${s === 'playing' ? `spiller ${x}` : s}`;
      if (dom === 'lock') return `${name}: ${LOCK[s] || s}`;
      if (dom === 'vacuum' || dom === 'lawn_mower') return `${name}: ${s}${x ? ` (batteri ${x} %)` : ''}`;
      if (dom === 'binary_sensor' && BIN[dc]) return `${name}: ${BIN[dc][s === 'on' ? 0 : 1]}`;
      if (ON[dom]) return `${name} ${ON[dom][s === 'on' ? 0 : 1]}`;
      return `${name}: ${s}${u ? ` ${u}` : ''}`;
    };
    const lines = (d.areas || []).map((a) => `- ${a.a}: ${a.e.map(one).join('; ')}`);
    if (d.people?.length) lines.push(`- Personer: ${d.people.map(([n, s]) => `${n} ${s === 'home' ? 'hjemme' : s === 'not_home' ? 'ude' : s}`).join(', ')}`);
    if (d.alarms?.length) lines.push(`- Alarmpaneler: ${d.alarms.map(([n, s]) => `${n} ${s}`).join(', ')}`);
    if (d.cal?.length) lines.push(`- Kalendere (næste eller aktuelle aftale): ${d.cal.map(([n, m, t, s]) => `${n}: ${m}${t ? ` (${t})` : ''}${s === 'on' ? ' – i gang nu' : ''}`).join('; ')}`);
    const text = lines.join('\n') || '(ingen data)';
    this.cache.snap = { at: Date.now(), text };
    return text;
  }
  async askContext() {
    const services = this.ctx.getServices().filter((s) => !s.disabled);
    const rt = this.ctx.getRuntime();
    const svcLines = services.map((s) => {
      const p = rt[s.id]?.probe; const a = rt[s.id]?.adapter;
      const metrics = a?.ok ? (a.data?.metrics || []).slice(0, 5).map((m) => `${m.label} ${m.value}${m.unit || ''}`).join(', ') : (a && !a.ok ? `API-fejl: ${a.error}` : '');
      return `- ${s.name} [${s.group}]: ${s.monitor === false ? 'ikke overvåget' : p ? `${p.state}${p.ms != null ? ` ${p.ms} ms` : ''}${p.error ? ` (${p.error})` : ''}` : 'ingen måling'}${metrics ? ` · ${metrics}` : ''}`;
    });
    const since = Date.now() - 3 * 86400e3;
    const evLines = this.events.filter((e) => e.t >= since && e.kind !== 'camera').slice(-120).map((e) => `- ${new Date(e.t).toLocaleString('da-DK', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}: ${e.text}${e.detail ? ` (${typeof e.detail === 'string' ? e.detail : ''})` : ''}`);
    const camCount = this.events.filter((e) => e.t >= Date.now() - 86400e3 && e.kind === 'camera').length;
    const [energy, backups, containers] = await Promise.all([this.energy().catch(() => null), this.backups().catch(() => null), this.containers().catch(() => [])]);
    const enLines = energy ? energy.groups.flatMap((g) => g.rows.map((r) => `- ${g.title} · ${r.name}: ${[r.today != null ? `i dag ${r.today.toFixed(2)} kr` : '', r.month != null ? `måned ${r.month.toFixed(2)} kr` : '', r.total != null ? `i alt ${r.total.toFixed(2)} kr` : '', r.per != null ? `pr. gang ${r.per.toFixed(2)} kr` : ''].filter(Boolean).join(', ')}`)) : [];
    if (energy?.curve && !energy.curve.error) enLines.unshift(`- Husets strøm i dag: ${energy.curve.todaySoFar?.toFixed?.(1)} kWh (i går til samme tid ${energy.curve.yesterdaySame.toFixed(1)} kWh, hele i går ${energy.curve.yesterdayTotal.toFixed(1)} kWh)`);
    const bkLines = backups ? backups.items.map((b) => `- ${b.name}: ${b.at ? `seneste for ${dur(b.age)} siden` : 'ukendt'} (${b.level})`) : [];
    const ctLines = containers.map((c) => `- ${c.name}: ${c.status}, oppe ${c.uptime || '?'}, CPU ${c.cpu != null ? c.cpu.toFixed(1) : '?'} %, RAM ${c.mem ? (c.mem / 1e9).toFixed(2) : '?'} GB`);
    const upd = (this.ctx.getUpdates()?.items || []).map((u) => `- ${u.name} ${u.installed || ''} → ${u.latest || ''}`);
    // the electricity price hour by hour ahead and the cheapest windows (user 2026-11-17: "Hvornår bør jeg vaske tøj i dag?" got
    // "ingen information" – the model had no prices), plus the house's now: weather, outdoor temperature, power
    const st = (id) => (id ? this.ctx.ha.states.get(id) : null);
    const o = this.settings.overview || {}; const car = this.settings.car || {};
    const tz = { timeZone: 'Europe/Copenhagen' };
    const hh = (t) => new Date(t).toLocaleString('da-DK', { ...tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit' }).replace(/\.$/, '');
    const kr = (v) => v.toLocaleString('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const raw = [...(st(o.price)?.a?.prices || []), ...(st(car.priceTomorrow)?.a?.prices || [])]
      .map((p) => ({ t: Date.parse(p.start), v: Number(p.price) })).filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v));
    const hours = new Map();                               // quarter prices → the hour's mean
    for (const p of raw) { const h = new Date(p.t); h.setMinutes(0, 0, 0); const b = hours.get(+h) || { t: +h, sum: 0, n: 0 }; b.sum += p.v; b.n += 1; hours.set(+h, b); }
    const now = new Date(); now.setMinutes(0, 0, 0);
    const ahead = [...hours.values()].filter((b) => b.t >= +now).sort((a, b) => a.t - b.t).slice(0, 36).map((b) => ({ t: b.t, v: b.sum / b.n }));
    const cheapest = (n) => { let best = null; for (let i = 0; i + n <= ahead.length; i++) { const w = ahead.slice(i, i + n); if (w.some((x, k) => k && x.t - w[k - 1].t !== 3600e3)) continue; const avg = w.reduce((a, x) => a + x.v, 0) / n; if (!best || avg < best.avg) best = { t: w[0].t, avg }; } return best; };
    const c2 = cheapest(2); const c3 = cheapest(3);
    const priceLines = ahead.length ? [
      `- Pris nu: ${kr(ahead[0].v)} kr/kWh (inkl. moms, tariffer og afgifter)`,
      c2 ? `- Billigste 2 timer: fra ${hh(c2.t)} (snit ${kr(c2.avg)} kr/kWh)` : '', c3 ? `- Billigste 3 timer: fra ${hh(c3.t)} (snit ${kr(c3.avg)} kr/kWh)` : '',
      `- Time for time:`, ...ahead.map((b) => `  ${hh(b.t)}: ${kr(b.v)} kr`),
    ].filter(Boolean) : [];
    const wx = st(o.weather); const ut = st(o.outdoorTemp); const pw = st(o.power);
    const houseLines = [
      wx ? `- Vejret nu: ${wx.s}${wx.a?.temperature != null ? `, ${wx.a.temperature}° (DMI)` : ''}` : '',
      ut && Number.isFinite(Number(ut.s)) ? `- Udetemperatur ved huset: ${ut.s}°` : '',
      pw && Number.isFinite(Number(pw.s)) ? `- Husets forbrug lige nu: ${pw.s} ${pw.a?.unit_of_measurement || 'W'}` : '',
      ...Object.entries({ Bil: car.name ? null : null, 'Bilens batteri': car.battery, 'Bilens rækkevidde': car.range, 'Bilen lader': car.charging, 'Kabel i bilen': car.plugged })
        .filter(([, id]) => id && st(id) && !['unavailable', 'unknown'].includes(st(id).s)).map(([k, id]) => `- ${k}: ${st(id).s}${st(id).a?.unit_of_measurement ? ` ${st(id).a.unit_of_measurement}` : ''}`),
    ].filter(Boolean);
    const snap = await this.haSnapshot().catch((e) => `(kunne ikke hente: ${e.message})`);
    return [
      `Tid nu: ${new Date().toLocaleString('da-DK', { dateStyle: 'full', timeStyle: 'short', ...tz })}`,
      `## Elpris (strøm til husets apparater)\n${priceLines.join('\n') || '(ingen prisdata)'}`,
      `## Huset nu\n${houseLines.join('\n') || '(ingen data)'}`,
      `## Rum for rum og hele huset (Home Assistant lige nu)\n${snap}`,
      `## Tjenester (status nu)\n${svcLines.join('\n')}`,
      `## Hændelser de sidste 3 døgn (ældste først)\n${evLines.join('\n') || '(ingen)'}\nKamera-registreringer det sidste døgn: ${camCount}`,
      `## Energi og udgifter\n${enLines.join('\n') || '(ingen data)'}`,
      `## Backups\n${bkLines.join('\n') || '(ingen data)'}`,
      `## Containere på Unraid\n${ctLines.join('\n') || '(ingen data)'}`,
      `## Ventende opdateringer\n${upd.join('\n') || '(ingen)'}`,
    ].join('\n\n');
  }
  async ask(q, history, res) {
    const cfg = this.settings.ask || {};
    const o = this.ctx.getServices().find((s) => s.adapter === 'ollama');
    if (!o) throw new Error('Ingen Ollama-tjeneste');
    const ctx = await this.askContext();
    const messages = [
      { role: 'system', content: `Du er assistenten i "Kontrolrum", familiens dashboard for hus, server og netværk. Svar altid kort og konkret på dansk. Brug kun data nedenfor; findes svaret ikke i dataene, så sig det ærligt. Tider er dansk tid. Spørges der, hvornår noget strømkrævende bør køre (vaskemaskine, tørretumbler, opvasker, bil), så brug elprisen time for time: en vask eller opvask tager ca. 2-3 timer, så foreslå det billigste vindue af den længde, sig hvornår det starter og hvad prisen er.\n\n${ctx}` },
      ...(Array.isArray(history) ? history.slice(-6).filter((m) => ['user', 'assistant'].includes(m.role) && typeof m.content === 'string') : []),
      { role: 'user', content: String(q).slice(0, 2000) },
    ];
    const http = await import('node:http');
    const u = new URL(joinUrl(o.apiUrl || o.url, 'api/chat'));
    await new Promise((resolve, reject) => {
      const rq = http.request({ host: u.hostname, port: u.port || 80, path: u.pathname, method: 'POST', headers: { 'content-type': 'application/json' } }, (r) => {
        if (r.statusCode !== 200) { let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => reject(new Error(`Ollama svarede ${r.statusCode}: ${b.slice(0, 160)}`))); return; }
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
        let buf = '';
        r.on('data', (c) => {
          buf += c;
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i); buf = buf.slice(i + 1);
            try { const j = JSON.parse(line); if (j.message?.content) res.write(j.message.content); } catch { /* partial */ }
          }
        });
        r.on('end', () => { res.end(); resolve(); });
        r.on('error', reject);
      });
      rq.on('error', reject);
      rq.setTimeout(180_000, () => rq.destroy(new Error('Ollama svarede ikke i tide')));
      res.on('close', () => rq.destroy());
      rq.end(JSON.stringify({ model: cfg.model || 'gemma3:4b', messages, stream: true, think: false, keep_alive: '10m', options: { temperature: 0.2, num_ctx: 32768 } }));
    });
  }
}
