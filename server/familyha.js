// Familie-HA: read-only status of the family's Home Assistant installations (the house's own HA plus the ones we help
// run). The remote ones are reached with a long-lived token that stays in secrets.json; the browser only gets the
// result. Every poll opens one short WebSocket session (version info, backups, repairs, logs) plus one template render
// (updates and offline devices) and closes it again, so the remote HAs see a few requests every 10 minutes.
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { request } from './http.js';
import * as store from './store.js';

const POLL = 10 * 60_000; // states, versions, backups, repairs
const LOG_POLL = 30 * 60_000; // core log (system_log)
const UA = 'Kontrolrum/1.0 (familie-ha)';
// Install order on a family HA: what restarts it last.
const updRank = (u) => (/operating_system_update$/.test(u.id) ? 3 : /home_assistant_core_update$/.test(u.id) ? 2 : /supervisor_update$/.test(u.id) ? 1 : 0);
// The host a token goes to ("ha.example.com:8123"); '' when there is no usable address.
export const hostOf = (u) => { try { return u ? new URL(String(u).trim()).host.toLowerCase() : ''; } catch { return ''; } };
const urlOf = (u) => { try { return u ? new URL(String(u).trim()) : null; } catch { return null; } };
// Where a stored login would go that it was not saved for: a new host (shown as the host), or plain http on a host it only
// knew over https (shown as http://host – the login would cross the network unencrypted). https on a host known over http
// is fine. before/after: lists of addresses.
export function loginMoves(before, after) {
  const seen = new Map();
  for (const x of before.map(urlOf).filter(Boolean)) { const h = x.host.toLowerCase(); seen.set(h, (seen.get(h) || new Set()).add(x.protocol)); }
  const out = new Set();
  for (const x of after.map(urlOf).filter(Boolean)) {
    const h = x.host.toLowerCase();
    if (!seen.has(h)) out.add(h);
    else if (x.protocol === 'http:' && !seen.get(h).has('http:')) out.add(`http://${h}`);
  }
  return [...out];
}
const IMPORT_FILE = 'family-tokens.json'; // one-time token import: { id: token }, read and deleted at startup

// The UniFi network as Home Assistant's UniFi integration sees it: every gateway/switch/AP (state, uptime, CPU) and the
// clients per WiFi. Empty when the HA has no UniFi integration.
const NET_TEMPLATE = `{% set ids = integration_entities('unifi') %}{% set ns = namespace(dev=[], ssid=[]) %}
{% for e in ids if e.startswith('sensor.') and e.endswith('_state') %}{% set d = device_id(e) %}{% set ents = device_entities(d) if d else [] %}
{% set upt = ents | select('search', '_uptime') | first %}{% set cpu = ents | select('search', 'cpu_utilization') | first %}
{% set ns.dev = ns.dev + [{'name': device_attr(d, 'name_by_user') or device_attr(d, 'name') or e, 'model': device_attr(d, 'model'), 'state': states(e),
  'up': (as_timestamp(states(upt), 0) | int) if upt else 0, 'cpu': (states(cpu) | float(-1)) if cpu else -1}] %}{% endfor %}
{% for e in ids if e.startswith('sensor.') and e.endswith('_clients') %}{% set ns.ssid = ns.ssid + [{'name': (state_attr(e, 'friendly_name') or e) | replace(' Clients', '') | replace(' clients', ''), 'n': states(e) | int(0)}] %}{% endfor %}
{% set tr = ids | select('match', 'device_tracker') | list %}
{{ {'devices': ns.dev | sort(attribute='name'), 'ssids': ns.ssid, 'trackers': tr | count, 'home': tr | select('is_state', 'home') | list | count} | tojson }}`;

// Updates, unavailable entities and devices with no working entity at all ("offline"), in one render.
const TEMPLATE = (exclude) => `{% set ex = ${JSON.stringify(exclude || '^$')} %}{% set ns = namespace(upd=[], devs={}, n=0, orphan=[]) %}
{% for s in states.update if s.state == 'on' %}{% set ns.upd = ns.upd + [{'id': s.entity_id, 'name': s.name, 'cur': s.attributes.get('installed_version'), 'new': s.attributes.get('latest_version'), 'title': s.attributes.get('title'), 'sf': s.attributes.get('supported_features', 0), 'busy': s.attributes.get('in_progress', false)}] %}{% endfor %}
{% for s in states if s.state == 'unavailable' and not (s.entity_id is search(ex)) %}{% set ns.n = ns.n + 1 %}{% set d = device_id(s.entity_id) %}
{% if d %}{% set o = ns.devs.get(d, [0, 9999999999]) %}{% set ns.devs = dict(ns.devs, **{d: [o[0] + 1, [o[1], as_timestamp(s.last_changed) | int(0)] | min]}) %}
{% elif ns.orphan | count < 40 %}{% set ns.orphan = ns.orphan + [{'id': s.entity_id, 'name': s.name, 'since': as_timestamp(s.last_changed) | int(0)}] %}{% endif %}{% endfor %}
{% set ns2 = namespace(off=[]) %}{% for d, v in ns.devs.items() %}{% set st = device_entities(d) | map('states') | list %}
{% if st | reject('in', ['unavailable', 'unknown']) | list | count == 0 %}{% set ids = device_attr(d, 'identifiers') | list %}
{% set ns2.off = ns2.off + [{'name': device_attr(d, 'name_by_user') or device_attr(d, 'name'), 'area': area_name(d), 'model': device_attr(d, 'model'), 'via': (ids[0][0] if ids and ids[0] | count > 0 else none), 'n': v[0], 'since': v[1]}] %}{% endif %}{% endfor %}
{{ {'updates': ns.upd, 'unavailable': ns.n, 'offline': ns2.off | sort(attribute='since', reverse=true), 'orphans': ns.orphan} | tojson }}`;

// Media players that are simply switched off show up as unavailable devices; they are counted, not listed as offline.
const MEDIA_VIA = new Set(['cast', 'dlna_dmr', 'upnp', 'webostv', 'samsungtv', 'braviatv', 'androidtv_remote', 'apple_tv', 'philips_js', 'linkplay', 'yamaha_musiccast', 'heos', 'denonavr', 'music_assistant']);
const SYSTEM_UPDATE = /^update\.home_assistant_(core|operating_system|supervisor)_update$/;
const LOG_LEVELS = new Set(['ERROR', 'CRITICAL']);
// HA groups log entries by logger + source file/line; message[] holds the latest few texts, so it is no key.
const logKey = (e) => `${e.name}|${(e.source || []).join(':')}`;
const devKey = (o) => `${o.name}|${o.area || ''}`;
const IGNORE_TYPES = new Set(['log', 'dev', 'rep']);
const tsMs = (v) => { const t = typeof v === 'number' ? v * 1000 : Date.parse(v); return Number.isFinite(t) ? t : null; };

// One WebSocket session against a remote HA (User-Agent header: Cloudflare blocks requests without a browser-ish one).
function wsSession(url, token, timeout = 20_000) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    let ws;
    try { ws = new WebSocket(url.replace(/^http/, 'ws').replace(/\/+$/, '') + '/api/websocket', { headers: { 'user-agent': UA } }); } catch (e) { reject(e); return; }
    let id = 1; const pend = new Map(); let ready = false;
    const fail = (e) => { clearTimeout(t); try { ws.close(); } catch { /* closed */ } for (const p of pend.values()) p.reject(e); pend.clear(); if (!ready) reject(e); };
    const t = setTimeout(() => fail(new Error('Svarede ikke i tide')), timeout);
    ws.onerror = (ev) => fail(new Error(ev?.message || ev?.error?.message || 'Kunne ikke forbinde'));
    ws.onclose = (ev) => { if (!ready) fail(new Error(`Forbindelsen blev lukket (kode ${ev.code})`)); else for (const p of pend.values()) p.reject(new Error('Forbindelsen blev lukket')); };
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: token }));
      else if (m.type === 'auth_invalid') fail(Object.assign(new Error('Token afvist – lav et nyt langtids-token'), { auth: true }));
      else if (m.type === 'auth_ok') {
        clearTimeout(t); ready = true;
        resolve({
          version: m.ha_version, ms: Math.round(performance.now() - started),
          cmd: (msg, ms = 25_000) => new Promise((res, rej) => {
            const i = id++;
            const tt = setTimeout(() => { pend.delete(i); rej(new Error('Svarede ikke')); }, ms);
            pend.set(i, { resolve: (v) => { clearTimeout(tt); res(v); }, reject: (e) => { clearTimeout(tt); rej(e); } });
            ws.send(JSON.stringify({ id: i, ...msg }));
          }),
          close: () => { try { ws.close(); } catch { /* closed */ } },
        });
      } else if (m.type === 'result' && pend.has(m.id)) {
        const p = pend.get(m.id); pend.delete(m.id);
        if (m.success) p.resolve(m.result); else p.reject(new Error(m.error?.message || 'HA-fejl'));
      }
    };
  });
}

export class FamilyHa extends EventEmitter {
  constructor(ctx) {
    super();
    this.jobs = {}; // HA id -> update run from the Opdateringer page
    this.ctx = ctx; // { ha, getSettings, getSecrets, saveSecrets, addEvent }
    const st = store.load('familyha-state.json', {});
    this.offSeen = st.offSeen || {}; // id -> { device name: first seen offline (0 = already offline at the first check) }
    this.logBase = st.logBase || {}; // id -> { at, counts: {key: count} } – "seen" baseline for new log errors
    this.ignored = st.ignored || {}; // id -> { log|dev|rep: { key: { label, at } } } – "Ignorér" on the Familie-HA page
    this.data = {}; // id -> last result
    this.lastLog = {}; // id -> ts of last system_log read
    this.busy = new Set();
    this.importTokens();
    setTimeout(() => this.pollAll().catch(() => {}), 25_000);
    setInterval(() => this.pollAll().catch((e) => console.error('[familie-ha]', e.message)), 60_000);
  }

  get items() { return this.ctx.getSettings().familyHa?.items || []; }
  token(id) { return this.ctx.getSecrets()._familyHa?.[id]?.token || ''; }
  setToken(id, token) {
    if (!this.items.some((i) => i.id === id && !i.own)) throw new Error('Ukendt HA');
    const s = this.ctx.getSecrets();
    s._familyHa ||= {};
    if (token) s._familyHa[id] = { token: String(token).trim(), at: Date.now() }; else delete s._familyHa[id];
    this.ctx.saveSecrets();
    delete this.data[id]; delete this.lastLog[id];
    this.poll(this.items.find((i) => i.id === id), true).catch(() => {});
  }
  // After Familiens huse is saved (1.103.1): a token never follows its house to another host. When a house's address moves
  // to a new host (or a house gets an id whose token belonged to an earlier one), the token is deleted and Indstillinger
  // says so until a new one is pasted (or Fjern is pressed); a house that is gone takes its token, or that note, with it.
  // Returns the names whose token went.
  addressesChanged(before) {
    const s = this.ctx.getSecrets(); const cleared = []; let dirty = false;
    for (const [id, t] of Object.entries(s._familyHa || {})) {
      const old = (before || []).find((i) => i.id === id), now = this.items.find((i) => i.id === id);
      // a "token slettet" note belongs to the house it was made for: gone with it, never inherited by a new house with that id
      if (!t?.token) { if (!now || now.own || !old) { delete s._familyHa[id]; dirty = true; } continue; }
      if (now && old && !now.own && hostOf(now.url) === hostOf(old.url)) continue;
      if (now && !now.own) s._familyHa[id] = { cleared: 'url', at: Date.now() }; else delete s._familyHa[id];
      delete this.data[id]; delete this.lastLog[id];
      cleared.push(now?.name || old?.name || id);
    }
    if (cleared.length || dirty) this.ctx.saveSecrets();
    return cleared;
  }
  // Tokens can be handed over once as data/family-tokens.json ({ "anna": "eyJ…" }); they move into secrets.json.
  importTokens() {
    const f = store.file(IMPORT_FILE);
    if (!fs.existsSync(f)) return;
    try {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      const s = this.ctx.getSecrets(); s._familyHa ||= {};
      for (const [id, token] of Object.entries(j)) if (typeof token === 'string' && token.length > 20) s._familyHa[id] = { token: token.trim(), at: Date.now() };
      this.ctx.saveSecrets();
      console.log(`[familie-ha] ${Object.keys(j).length} token(s) importeret`);
    } catch (e) { console.error('[familie-ha] token-import fejlede:', e.message); }
    try { fs.rmSync(f, { force: true }); } catch { /* read-only */ }
  }
  saveState() { store.save('familyha-state.json', { logBase: this.logBase, offSeen: this.offSeen, ignored: this.ignored }); }

  async pollAll(force = false) {
    await Promise.all(this.items.map((it) => this.poll(it, force).catch(() => {})));
  }

  async poll(it, force = false) {
    if (!it || this.busy.has(it.id)) return;
    const prev = this.data[it.id];
    // A click on "Tjek nu" may not hammer the remote HA: at most once a minute.
    if (prev && Date.now() - prev.at < (force ? 60_000 : it.poll || POLL)) return;
    this.busy.add(it.id);
    try {
      const r = await this.fetch(it, prev);
      this.data[it.id] = r;
      this.transitions(it, prev, r);
      const lv = this.level(it, r);
      console.log(`[familie-ha] ${it.id}: ${r.online ? `online ${r.ms} ms` : `offline (${r.error})`} · ${lv.level}${lv.reasons.length ? ` · ${lv.reasons.join(', ')}` : ''}`);
    } finally { this.busy.delete(it.id); }
  }

  // Connection for one HA: the house's own goes over Kontrolrum's existing HA connection.
  async connect(it) {
    if (it.own) {
      const ha = this.ctx.ha;
      if (!ha.status.connected) throw new Error(ha.status.error || 'Ikke forbundet til Home Assistant');
      const t0 = performance.now();
      await ha.send({ type: 'ping' }, 10_000);
      return { version: ha.status.version, ms: Math.round(performance.now() - t0), cmd: (m, ms) => ha.send(m, ms || 25_000), template: (tpl) => ha.templateJson(tpl, 30_000), close: () => {} };
    }
    const token = this.token(it.id);
    if (!token) throw Object.assign(new Error('Intet token gemt'), { auth: true });
    const s = await wsSession(it.url, token);
    s.template = async (tpl) => {
      const r = await request(`${it.url.replace(/\/+$/, '')}/api/template`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'user-agent': UA }, body: { template: tpl }, timeout: 30_000, maxBytes: 3_000_000 });
      if (!r.ok) throw new Error(r.error || `HTTP ${r.status}`);
      try { return JSON.parse(r.text); } catch { throw new Error('Skabelonen gav ikke gyldig JSON'); }
    };
    return s;
  }

  async fetch(it, prev) {
    const out = { id: it.id, at: Date.now(), online: false };
    let c;
    try { c = await this.connect(it); } catch (e) {
      return { ...out, error: e.message, auth: !!e.auth, last: prev?.online ? prev : prev?.last || null, since: prev?.online === false ? prev.since : Date.now() };
    }
    out.online = true; out.ms = c.ms; out.core = { version: c.version };
    const safe = (p) => p.catch((e) => ({ _err: e.message }));
    try {
      const [core, os, sup, tpl, backup, repairs, net] = await Promise.all([
        safe(c.cmd({ type: 'supervisor/api', endpoint: '/core/info', method: 'get' })),
        safe(c.cmd({ type: 'supervisor/api', endpoint: '/os/info', method: 'get' })),
        safe(c.cmd({ type: 'supervisor/api', endpoint: '/supervisor/info', method: 'get' })),
        safe(c.template(TEMPLATE(it.exclude))),
        safe(c.cmd({ type: 'backup/info' }, 40_000)),
        safe(c.cmd({ type: 'repairs/list_issues' })),
        safe(c.template(NET_TEMPLATE)),
      ]);
      if (!net._err && net.devices?.length) out.net = { ...net, devices: net.devices.map((x) => ({ ...x, ok: x.state === 'connected' })) };
      if (!core._err) out.core = { version: core.version || c.version, latest: core.version_latest };
      if (!os._err) out.os = { version: os.version, latest: os.version_latest, board: os.board };
      if (!sup._err) out.supervisor = { version: sup.version, latest: sup.version_latest, healthy: sup.healthy, supported: sup.supported };
      if (tpl._err) out.tplError = tpl._err;
      else {
        out.updates = (tpl.updates || []).map((u) => ({ ...u, system: SYSTEM_UPDATE.test(u.id) }));
        const ignore = new Set([...MEDIA_VIA, ...(it.ignoreVia || [])]);
        const off = tpl.offline || [];
        out.unavailable = tpl.unavailable; out.offline = off.filter((o) => !ignore.has(o.via)); out.mediaOff = off.length - out.offline.length; out.orphans = tpl.orphans || [];
        // When did Kontrolrum first see each device offline? (last_changed resets on every HA restart.)
        const first = !this.offSeen[it.id]; const seen = (this.offSeen[it.id] ||= {}); const now = Date.now(); const keep = {};
        for (const o of out.offline) { const k = `${o.name}|${o.area || ''}`; keep[k] = seen[k] ?? (first ? 0 : now); o.firstSeen = keep[k] || null; }
        this.offSeen[it.id] = keep; this.saveState();
      }
      if (backup._err) out.backup = { error: backup._err };
      else {
        const list = (backup.backups || []).filter((b) => b.date).sort((a, b) => (a.date < b.date ? 1 : -1));
        const b = list[0];
        const failedAgents = b ? (Array.isArray(b.failed_agent_ids) ? b.failed_agent_ids.length : Object.keys(b.failed_agent_ids || {}).length) : 0;
        out.backup = {
          count: list.length, newest: b ? { at: tsMs(b.date), name: b.name, agents: Object.keys(b.agents || {}), size: Object.values(b.agents || {}).reduce((a, x) => Math.max(a, x.size || 0), 0), failedAgents } : null,
          lastAuto: tsMs(backup.last_completed_automatic_backup), lastAttempt: tsMs(backup.last_attempted_automatic_backup),
          next: tsMs(backup.next_automatic_backup), state: backup.state,
        };
      }
      if (repairs._err) out.repairs = { error: repairs._err };
      else {
        const active = (repairs.issues || []).filter((i) => !i.ignored && !i.dismissed_version);
        let titles = {};
        if (active.length) {
          const tr = await safe(c.cmd({ type: 'frontend/get_translations', language: it.language || 'da', category: 'issues', integration: [...new Set(active.map((i) => i.domain))] }));
          titles = tr?.resources || {};
        }
        out.repairs = { list: active.map((i) => {
          const base = `component.${i.domain}.issues.${i.translation_key || i.issue_id}`;
          let title = titles[`${base}.title`] || titles[`${base}.fix_flow.step.confirm.title`] || `${i.domain}: ${i.translation_key || i.issue_id}`;
          for (const [k, v] of Object.entries(i.translation_placeholders || {})) title = title.replaceAll(`{${k}}`, v);
          return { domain: i.domain, id: i.issue_id, severity: i.severity, title, created: tsMs(i.created), fixable: !!i.is_fixable };
        }) };
      }
      // The core log is read less often; in between the last result is kept.
      if (!prev?.log || !this.lastLog[it.id] || Date.now() - this.lastLog[it.id] >= LOG_POLL) {
        const log = await safe(c.cmd({ type: 'system_log/list' }));
        this.lastLog[it.id] = Date.now();
        out.log = log._err ? { error: log._err, at: Date.now() } : this.logSummary(it.id, log);
      } else out.log = prev.log;
    } finally { c.close(); }
    return out;
  }

  // Errors since the baseline (the last "Markér som set", else the first read). system_log is deduplicated with a
  // count per message and starts over when HA restarts; a count lower than the baseline means a restart.
  logSummary(id, list) {
    const errs = list.filter((e) => LOG_LEVELS.has(e.level));
    let base = this.logBase[id];
    if (!base) { base = this.logBase[id] = { at: Date.now(), counts: Object.fromEntries(errs.map((e) => [logKey(e), e.count])) }; this.saveState(); }
    const fresh = [];
    for (const e of errs) {
      const k = logKey(e); const was = base.counts[k] || 0;
      const n = e.count >= was && (e.first_occurred || 0) * 1000 < base.at ? e.count - was : e.count;
      if (n > 0 && (e.timestamp || 0) * 1000 > base.at) fresh.push({ key: k, n, level: e.level, name: e.name, source: (e.source?.[0] || '').replace(/^.*site-packages\//, ''), msg: String(e.message?.[0] || '').slice(0, 300), last: tsMs(e.timestamp) });
    }
    fresh.sort((a, b) => b.n - a.n);
    return { at: Date.now(), since: base.at, total: errs.reduce((a, e) => a + (e.count || 0), 0), kinds: errs.length, newCount: fresh.reduce((a, e) => a + e.n, 0), newKinds: fresh.length, top: fresh.slice(0, 60) };
  }
  async markLogSeen(id) {
    const it = this.items.find((i) => i.id === id);
    if (!it) throw new Error('Ukendt HA');
    delete this.logBase[id]; delete this.lastLog[id];
    this.saveState();
    if (this.data[id]) this.data[id].at = 0;
    await this.poll(it, true);
  }

  // "Ignorér": a log error kind, an offline device or a repair the user doesn't care about is left out of the counts,
  // the colour and the lists for good (until "Fortryd"). Applied on read, so it works on the stored result at once.
  ignore(id, type, key, label, on = true) {
    if (!this.items.some((i) => i.id === id)) throw new Error('Ukendt HA');
    if (!IGNORE_TYPES.has(type) || typeof key !== 'string' || !key || key.length > 400) throw new Error('Ugyldig');
    const ig = (this.ignored[id] ||= {}); const m = (ig[type] ||= {});
    if (on) m[key] = { label: String(label || key).slice(0, 200), at: Date.now() }; else delete m[key];
    this.saveState();
  }
  applyIgnore(id, d) {
    if (!d) return d;
    const ig = this.ignored[id] || {};
    const has = (t, k) => !!ig[t]?.[k];
    const out = { ...d };
    if (d.offline) {
      const all = d.offline.map((o) => ({ ...o, key: devKey(o) }));
      out.offline = all.filter((o) => !has('dev', o.key)); out.offIgnored = all.length - out.offline.length;
    }
    if (d.repairs?.list) {
      const all = d.repairs.list.map((r) => ({ ...r, key: `${r.domain}|${r.id}` }));
      const list = all.filter((r) => !has('rep', r.key));
      out.repairs = { ...d.repairs, list, ignoredN: all.length - list.length };
    }
    if (d.log?.top) {
      const gone = d.log.top.filter((e) => e.key && has('log', e.key));
      const keep = d.log.top.filter((e) => !gone.includes(e));
      out.log = { ...d.log, top: keep.slice(0, 8), newCount: Math.max(0, (d.log.newCount || 0) - gone.reduce((a, e) => a + e.n, 0)), newKinds: Math.max(0, (d.log.newKinds || 0) - gone.length), ignoredN: gone.length };
    }
    out.ignoredList = Object.entries(ig).flatMap(([type, m]) => Object.entries(m).map(([key, v]) => ({ type, key, label: v.label, at: v.at })));
    return out;
  }

  level(it, raw) {
    const d = this.applyIgnore(it.id, raw);
    const reasons = [];
    if (!d) return { level: 'unknown', reasons: ['Ikke tjekket endnu'] };
    if (!d.online) return { level: 'critical', reasons: [d.auth ? d.error : `Kan ikke nås: ${d.error}`] };
    const warnH = it.backupWarnH ?? 30; const critH = it.backupCritH ?? 72;
    const bAt = d.backup?.newest?.at;
    let lvl = 'good';
    const up = (l) => { if (l === 'critical' || (l === 'warning' && lvl === 'good')) lvl = l; };
    if (d.backup && !d.backup.error) {
      if (!bAt) { up('critical'); reasons.push('Ingen backup'); }
      else if (Date.now() - bAt > critH * 3600e3) { up('critical'); reasons.push('Backup for gammel'); }
      else if (Date.now() - bAt > warnH * 3600e3) { up('warning'); reasons.push('Backup lidt gammel'); }
      if (d.backup.newest?.failedAgents) { up('warning'); reasons.push('Backup fejlede et sted'); }
    }
    const rep = d.repairs?.list || [];
    if (rep.some((r) => r.severity === 'critical' || r.severity === 'error')) { up('critical'); reasons.push('Alvorlig reparation'); }
    else if (rep.length) { up('warning'); reasons.push(`${rep.length} reparation${rep.length > 1 ? 'er' : ''}`); }
    const netOff = (d.net?.devices || []).filter((x) => !x.ok);
    if (netOff.length) { up('warning'); reasons.push(`Net: ${netOff.map((x) => x.name).join(', ')} offline`); }
    const sys = (d.updates || []).filter((u) => u.system);
    if (sys.length) { up('warning'); reasons.push(`Opdatering: ${sys.map((u) => u.name.replace(/^Home Assistant\s+/i, '').replace(/\s*(update|opdatering)$/i, '')).join(', ')}`); }
    // Devices that dropped out within the last day; the ones that have been gone for long are listed, not flagged.
    const recent = (d.offline || []).filter((o) => o.firstSeen && Date.now() - o.firstSeen < 24 * 3600e3).length;
    if (recent) { up('warning'); reasons.push(`${recent} enhed${recent > 1 ? 'er' : ''} faldet ud det sidste døgn`); }
    if (d.log?.newCount) { up('warning'); reasons.push(`${d.log.newKinds} nye fejl i loggen`); }
    // Parts HA refused (a token without administrator rights gets "Unauthorized" for backups, logs and templates).
    const refused = [d.tplError, d.backup?.error, d.repairs?.error, d.log?.error].filter((e) => e && /unauthori[sz]ed|401|admin/i.test(e));
    if (refused.length) { up('warning'); reasons.push('Tokenet mangler administratorrettigheder'); }
    if (d.supervisor && d.supervisor.healthy === false) { up('critical'); reasons.push('Supervisor er ikke sund'); }
    return { level: lvl, reasons };
  }

  transitions(it, rawPrev, rawCur) {
    const prev = this.applyIgnore(it.id, rawPrev); const cur = this.applyIgnore(it.id, rawCur);
    if (prev?.net && cur?.net) {
      const was = new Map(prev.net.devices.map((x) => [x.name, x.ok]));
      for (const x of cur.net.devices) {
        if (was.get(x.name) === true && !x.ok) this.ctx.addEvent?.('familyha', 'warning', `${it.name}: ${x.name} er offline`, { detail: x.model || '', ha: it.id });
        if (was.get(x.name) === false && x.ok) this.ctx.addEvent?.('familyha', 'good', `${it.name}: ${x.name} er online igen`, { ha: it.id });
      }
    }
    const add = this.ctx.addEvent;
    if (prev && prev.online && !cur.online) add('familyha', 'critical', `${it.name}: Home Assistant kan ikke nås`, { detail: cur.error, ha: it.id });
    else if (prev && !prev.online && cur.online) add('familyha', 'good', `${it.name}: Home Assistant svarer igen`, { detail: `${cur.ms} ms`, ha: it.id });
    if (prev?.online && cur.online) {
      const had = new Set((prev.repairs?.list || []).map((r) => `${r.domain}|${r.id}`));
      for (const r of cur.repairs?.list || []) if (!had.has(`${r.domain}|${r.id}`)) add('familyha', r.severity === 'critical' || r.severity === 'error' ? 'critical' : 'warning', `${it.name}: ny reparation`, { detail: r.title, ha: it.id });
      const bWas = prev.backup?.newest?.at; const bNow = cur.backup?.newest?.at;
      const oldNow = this.level(it, cur).reasons.includes('Backup for gammel'); const oldWas = this.level(it, prev).reasons.includes('Backup for gammel');
      if (oldNow && !oldWas) add('familyha', 'critical', `${it.name}: backup er for gammel`, { detail: bNow ? new Date(bNow).toLocaleString('da-DK') : 'ingen backup', ha: it.id });
      else if (!oldNow && oldWas && bNow !== bWas) add('familyha', 'good', `${it.name}: ny backup`, { detail: cur.backup.newest.name, ha: it.id });
    }
  }

  // What the browser gets (never a token).
  // Installs updates on a family HA that has `updates: true` (the Opdateringer page), one at a time. What restarts that
  // Home Assistant comes last: Supervisor, then Core (with a backup when it offers one), then HA OS.
  async installUpdates(haId, ids, by) {
    const it = this.items.find((x) => x.id === haId && x.updates && !x.own);
    if (!it) throw new Error('Ukendt HA');
    if (this.jobs[haId] && !this.jobs[haId].finishedAt) throw new Error('Der kører allerede opdateringer der');
    const pend = (this.data[haId]?.updates || []).filter((u) => (Number(u.sf) & 1) === 1);
    const pick = ids === 'all' ? pend : pend.filter((u) => ids.includes(u.id));
    if (!pick.length) throw new Error('Der er intet at opdatere');
    pick.sort((a, b) => updRank(a) - updRank(b));
    const job = this.jobs[haId] = { startedAt: Date.now(), by, finishedAt: null, steps: pick.map((u) => ({ id: u.id, name: u.title || u.name, from: u.cur, to: u.new, status: 'waiting', error: null })) };
    (async () => {
      for (const s of job.steps) {
        s.status = 'running'; s.startedAt = Date.now();
        const u = pick.find((x) => x.id === s.id); const restarts = updRank(u) > 0;
        let c = null;
        try {
          c = await this.connect(it);
          await c.cmd({ type: 'call_service', domain: 'update', service: 'install', target: { entity_id: s.id }, service_data: restarts && (Number(u.sf) & 8) ? { backup: true } : {} }, 60 * 60_000);
          s.status = 'done';
        } catch (e) {
          // Core/OS restart Home Assistant under the call, so the connection drops before an answer.
          if (restarts && /lukket|closed/i.test(e.message)) s.status = 'done';
          else { s.status = 'failed'; s.error = e.message; }
        } finally { try { c?.close(); } catch { /* closed */ } s.endedAt = Date.now(); }
        if (restarts && s.status === 'done') await new Promise((r) => setTimeout(r, 90_000)); // let it come back first
      }
      job.finishedAt = Date.now();
      console.log(`[familie-ha] ${haId}: opdateringer ${job.steps.map((s) => `${s.name}=${s.status}`).join(', ')}`);
      if (this.data[haId]) this.data[haId].at = 0;
      this.poll(it, true).catch(() => {});
    })();
    return job;
  }

  // Indstillinger (Hjemmet › Home Assistant, System › Advarsler): the houses, whether a token is stored – never
  // the token itself – and what is ignored on each (for "Fortryd").
  settingsView() {
    return this.items.map((it) => {
      const t = this.ctx.getSecrets()._familyHa?.[it.id]; const ig = this.ignored[it.id] || {};
      return { id: it.id, name: it.name, place: it.place || '', own: !!it.own, hasToken: it.own ? true : !!t?.token, tokenAt: (!it.own && t?.token && t.at) || null,
        tokenCleared: (!it.own && !t?.token && t?.cleared && t.at) || null,
        ignored: Object.entries(ig).flatMap(([type, m]) => Object.entries(m).map(([key, v]) => ({ type, key, label: v.label, at: v.at }))).sort((a, b) => (b.at || 0) - (a.at || 0)) };
    });
  }
  view() {
    return {
      items: this.items.map((it) => {
        const d = this.data[it.id];
        const { level, reasons } = this.level(it, d);
        return { id: it.id, name: it.name, place: it.place || '', own: !!it.own, canUpdate: !!it.updates && !it.own, job: this.jobs[it.id] || null, open: it.openUrl || it.url || this.ctx.getSettings().ha?.openUrl || '', hasToken: it.own ? true : !!this.token(it.id), level, reasons, checking: this.busy.has(it.id), ...(this.applyIgnore(it.id, d) || {}) };
      }),
      poll: POLL, logPoll: LOG_POLL,
    };
  }
}
