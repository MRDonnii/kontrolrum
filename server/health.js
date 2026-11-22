// Sundhed: one green/yellow/red overview of the house's own watchdogs. Everything is read: HA entities the watchdogs
// already maintain (integration watchdogs, Cloudflare, thermostats, batteries, data problems, HCH5 Pi, Kiosk Warden,
// Unraid, MariaDB), the backup jobs' status files on /backup and Unraid's optional health snapshot
// (/backup/.unraid-health.json, written by unraid/kontrolrum-health.sh) and Cloudflare's API (server/cloudflare.js).
// Each row links to where it is fixed.
import fs from 'node:fs';
import path from 'node:path';

const CACHE = 60_000;
// The Unraid disks' health sensors: a pattern from the local setup (health.diskPattern), e.g. ^binary_sensor\.tower_disk_.+_health$
const diskRe = (p) => { try { return p ? new RegExp(p) : null; } catch { return null; } };
const ORDER = { critical: 0, warning: 1, unknown: 2, good: 3 };
const worst = (...l) => l.filter(Boolean).sort((a, b) => ORDER[a] - ORDER[b])[0] || 'good';
const ago = (ms) => {
  if (ms == null) return 'ukendt';
  const m = Math.round(ms / 60000);
  if (m < 1) return 'lige nu'; if (m < 60) return `${m} min siden`;
  const h = Math.round(m / 60); if (h < 48) return `${h} t siden`;
  return `${Math.round(h / 24)} dage siden`;
};
const num = (s) => { const n = parseFloat(s?.s); return Number.isFinite(n) ? n : null; };
const bad = (s) => !s || s.s === 'unavailable' || s.s === 'unknown';
const listOf = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v && v !== 'Ingen' ? v.split(/,\s*/) : []).map((x) => (typeof x === 'string' ? x : x?.name || x?.navn || x?.entity_id || JSON.stringify(x))).slice(0, 12);

export class Health {
  constructor(ctx) {
    this.ctx = ctx; // { ha, getSettings, backups(), addEvent, cloudflare }
    this.cache = null;
    this.prevLevel = {};
    setInterval(() => this.check().catch((e) => console.error('[sundhed]', e.message)), 2 * 60_000);
    setTimeout(() => this.check().catch(() => {}), 40_000);
  }
  get cfg() { return this.ctx.getSettings().health || {}; }

  // The entities are streamed over Kontrolrum's HA connection (wantedEntities in index.js), so a check costs HA nothing.
  // The watchdogs' entities (role -> entity id) come from the local setup (settings.health.watch, Indstillinger → Avanceret
  // → Sundhed); health.entities still overrides single roles. A role without an entity is left out of the page.
  entities() {
    return { ...(this.cfg.watch || {}), ...(this.cfg.entities || {}) };
  }
  wanted(ids) { const re = diskRe(this.cfg.diskPattern); return [...Object.values(this.entities()), ...(re ? ids.filter((id) => re.test(id)) : [])]; }
  states(ids) {
    const o = {};
    for (const id of ids) { const st = this.ctx.ha.states.get(id); if (st) o[id] = { s: st.s, lc: Math.floor(st.lc || 0), a: st.a || {} }; }
    return o;
  }

  async check() {
    if (this.cache && Date.now() - this.cache.at < CACHE) return this.cache.data;
    const data = await this.build();
    this.cache = { at: Date.now(), data };
    this.transitions(data);
    const sum = JSON.stringify(data.counts);
    if (sum !== this.lastSum) { this.lastSum = sum; console.log(`[sundhed] ${data.counts.critical} røde, ${data.counts.warning} gule, ${data.counts.good} grønne, ${data.counts.unknown} ukendte: ${data.groups.flatMap((g) => g.rows).filter((r) => r.level === 'critical' || r.level === 'warning').map((r) => `${r.name} (${r.level === 'critical' ? 'rød' : 'gul'})`).join(', ') || 'alt ok'}`); }
    return data;
  }

  transitions(data) {
    const add = this.ctx.addEvent;
    for (const g of data.groups) for (const r of g.rows) {
      const was = this.prevLevel[r.id]; this.prevLevel[r.id] = r.level;
      if (was === undefined || was === r.level || r.level === 'unknown' || was === 'unknown') continue;
      if (r.level === 'critical') add('health', 'critical', `Sundhed: ${r.name} er rød`, { detail: r.text });
      else if (r.level === 'warning' && was === 'good') add('health', 'warning', `Sundhed: ${r.name} er gul`, { detail: r.text });
      else if (r.level === 'good') add('health', 'good', `Sundhed: ${r.name} er grøn igen`, { detail: r.text });
    }
  }

  async build() {
    const ha = this.ctx.ha;
    const S = this.ctx.getSettings();
    const haUrl = (S.ha?.openUrl || S.ha?.url || '').replace(/\/+$/, '');
    const unraid = (this.cfg.unraidUrl || S.fallbacks?.unraidUrl || '').replace(/\/+$/, '');
    const server = S.serverName || 'Server';
    const haHost = (() => { try { return new URL(S.ha?.openUrl || '').hostname; } catch { return ''; } })();
    const L = {
      ha: (p, label = 'Åbn i Home Assistant') => ({ href: `${haUrl}${p}`, label }),
      auto: (id) => ({ href: `${haUrl}/config/automation/edit/${encodeURIComponent(id)}`, label: 'Automationen' }),
      hist: (e) => ({ href: `${haUrl}/history?entity_id=${encodeURIComponent(e)}`, label: 'Historik' }),
      url: (href, label) => ({ href, label }),
      view: (v, label) => ({ view: v, label }),
    };
    const groups = [];
    const haOk = ha.status.connected;
    if (!haOk) {
      groups.push({ id: 'ha', title: 'Home Assistant', rows: [{ id: 'ha', name: 'Forbindelse til Home Assistant', level: 'critical', text: ha.status.error || 'Ikke forbundet', links: [L.url(haUrl, 'Åbn Home Assistant')] }] });
    }
    const E = this.entities();
    const DISK_RE = diskRe(this.cfg.diskPattern);
    const diskIds = DISK_RE ? [...ha.states.keys()].filter((id) => DISK_RE.test(id)) : [];
    const St = haOk ? this.states([...Object.values(E), ...diskIds]) : {};
    const s = (k) => St[E[k] || k];
    // a row whose main entity is not set up (health.watch) is left out – a fresh install shows only what it has
    const ROLE = { zaptec: 'zaptec', fleet: 'fleet', custom: 'custom', cloudflare: 'cfProblem', termostat: 'tvProb', batteri: 'bvKrit', dataproblem: 'roe', hch5: 'hch5', kiosk: 'kHealth', array: 'arr', mariadb: 'mdb' };
    const setUp = (r) => !ROLE[r.id] || !!E[ROLE[r.id]];
    const trig = (k) => { const v = s(k)?.a?.last_triggered; const t = v ? Date.parse(String(v).replace(' ', 'T')) : NaN; return Number.isFinite(t) ? t : null; };
    const autoInfo = (k) => { const a = s(k); if (!a) return { level: 'warning', text: 'vagten findes ikke' }; if (a.s !== 'on') return { level: 'warning', text: 'vagten er slået fra' }; const t = trig(k); return { level: null, text: t ? `sidst udløst ${ago(Date.now() - t)}` : 'aldrig udløst' }; };
    const autoLink = (k) => (s(k)?.a?.id ? L.auto(s(k).a.id) : L.ha('/config/automation/dashboard', 'Automationer'));
    const since = (k) => (s(k)?.lc ? s(k).lc * 1000 : null);
    const forMin = (k) => (since(k) ? (Date.now() - since(k)) / 60000 : 0);

    if (haOk) {
      // ---- integration watchdogs ----
      const iw = [];
      {
        const a = autoInfo('zaptecAuto'); const z = s('zaptec');
        const lvl = !z ? 'unknown' : z.s === 'unavailable' ? 'critical' : z.s === 'off' ? 'warning' : 'good';
        iw.push({ id: 'zaptec', name: 'Zaptec', level: worst(lvl, a.level), text: !z ? 'laderens sensor findes ikke' : z.s === 'unavailable' ? `integrationen svarer ikke (${Math.round(forMin('zaptec'))} min) – vagten genindlæser` : z.s === 'off' ? 'laderen selv er offline (genindlæsning hjælper ikke)' : 'laderen er online', detail: a.text, since: since('zaptec'), links: [autoLink('zaptecAuto'), L.ha('/config/integrations/integration/zaptec', 'Integrationen')] });
      }
      {
        const a = autoInfo('fleetAuto'); const f = s('fleet');
        const lvl = !f ? 'unknown' : f.s === 'unavailable' ? (forMin('fleet') >= 15 ? 'critical' : 'warning') : 'good';
        iw.push({ id: 'fleet', name: 'Tesla Fleet', level: worst(lvl, a.level), text: !f ? 'sensoren findes ikke' : f.s === 'unavailable' ? `batteriniveau utilgængeligt i ${Math.round(forMin('fleet'))} min` : `svarer (batteri ${f.s} %)`, detail: a.text, since: since('fleet'), links: [autoLink('fleetAuto'), L.ha('/config/integrations/integration/tesla_fleet', 'Integrationen')] });
      }
      {
        const a = autoInfo('customAuto'); const c = s('custom'); const t = trig('customAuto');
        const recent = t && Date.now() - t < 60 * 60_000;
        const dv = s('carData')?.s; const dt = dv ? Date.parse(dv) : NaN;
        const lvl = !c ? 'unknown' : c.s === 'unavailable' ? (forMin('custom') >= 15 ? 'critical' : 'warning') : recent ? 'warning' : 'good';
        iw.push({ id: 'custom', name: 'Tesla Custom', level: worst(lvl, a.level), text: !c ? 'sensoren findes ikke' : c.s === 'unavailable' ? `utilgængelig i ${Math.round(forMin('custom'))} min` : recent ? 'genindlæst inden for den sidste time' : 'svarer', detail: [a.text, Number.isFinite(dt) ? `bilens data ${ago(Date.now() - dt)}` : ''].filter(Boolean).join(' · '), links: [autoLink('customAuto'), L.ha('/config/integrations/integration/tesla_custom', 'Integrationen')] });
      }
      if (iw.some(setUp)) groups.push({ id: 'integrations', title: 'Integrationsvagter', rows: iw.filter(setUp) });

      // ---- watchdogs in HA ----
      const w = [];
      {
        const p = s('cfProblem'); const a = autoInfo('cfAuto');
        const lvl = !p ? 'unknown' : p.s === 'on' ? 'critical' : p.s === 'off' ? 'good' : 'warning';
        w.push({ id: 'cloudflare', name: `Cloudflare-tunnel${haHost ? ` (${haHost})` : ''}`, level: worst(lvl, a.level), text: !p ? 'vagten findes ikke' : p.s === 'on' ? `problem: ${p.a?.aarsag || 'ukendt årsag'}` : p.s === 'off' ? `ok · ${s('cfConn')?.s ?? '?'} forbindelser` : `vagten er ${p.s}`, detail: [a.text, num(s('cfErr')) ? `${num(s('cfErr'))} fejl i tunnelen siden start` : ''].filter(Boolean).join(' · '), since: since('cfProblem'), links: [L.hist(E.cfProblem), autoLink('cfAuto')] });
      }
      {
        const n = (k) => num(s(k)) ?? 0; const a = autoInfo('tvAuto');
        const fejl = n('tvFejl'); const other = n('tvBat') + n('tvKold') + n('tvFrossen');
        const exists = !!s('tvProb');
        const units = [...new Set(['tvFejl', 'tvBat', 'tvKold', 'tvFrossen', 'tvProb'].flatMap((k) => listOf(s(k)?.a?.enheder)))];
        const parts = [fejl && `${fejl} BT-fejl`, n('tvBat') && `${n('tvBat')} lavt batteri`, n('tvKold') && `${n('tvKold')} kolde rum`, n('tvFrossen') && `${n('tvFrossen')} frosne målinger`].filter(Boolean);
        w.push({ id: 'termostat', name: 'Termostatvagt', level: !exists ? 'unknown' : worst(fejl ? 'critical' : other || n('tvProb') ? 'warning' : 'good', a.level), text: !exists ? 'sensorerne findes ikke' : parts.length ? parts.join(', ') : n('tvProb') ? `${n('tvProb')} problemer` : 'ingen problemer', detail: [units.length ? units.join(', ') : '', a.text].filter(Boolean).join(' · '), links: [L.ha('/energi-overblik/varme-center', 'Varme Center'), autoLink('tvAuto')] });
      }
      {
        const n = (k) => num(s(k)) ?? 0; const a = autoInfo('bvAuto');
        const krit = n('bvKrit'); const lav = n('bvLav'); const ikke = n('bvIkke');
        const units = [...new Set(['bvKrit', 'bvLav', 'bvIkke'].flatMap((k) => listOf(s(k)?.a?.enheder)))];
        w.push({ id: 'batteri', name: 'Batterier og offline-enheder', level: !s('bvKrit') ? 'unknown' : worst(krit ? 'critical' : lav || ikke ? 'warning' : 'good', a.level), text: !s('bvKrit') ? 'batterivagten findes ikke' : [krit && `${krit} kritisk lave`, lav && `${lav} lave`, ikke && `${ikke} ikke rapporteret`].filter(Boolean).join(', ') || 'alle batterier ok og rapporterer', detail: [units.join(', '), a.text].filter(Boolean).join(' · '), links: [L.ha('/energi-overblik/Batteristatus', 'Batteristatus'), autoLink('bvAuto')] });
      }
      {
        const roe = s('roe'); const t = s('dmiT'); const wx = s('dmiW'); const a = autoInfo('dpAuto');
        const roeMin = roe?.s === 'on' ? forMin('roe') : 0;
        const dmiDown = bad(t) || bad(wx);
        const lvl = !roe && !t ? 'unknown' : dmiDown ? (Math.max(forMin('dmiT'), forMin('dmiW')) >= 30 ? 'critical' : 'warning') : roeMin >= 60 ? 'critical' : roeMin >= 15 ? 'warning' : 'good';
        const inputs = [...listOf(roe?.a?.unavailable_weather_inputs), ...listOf(roe?.a?.missing_valve_data), ...listOf(roe?.a?.unavailable_external_heat_data)];
        w.push({ id: 'dataproblem', name: 'Dataproblemer (varme og DMI)', level: worst(lvl, a.level), text: dmiDown ? `DMI ${bad(t) ? 'temperatur' : 'vejr'} er utilgængelig` : roe?.s === 'on' ? `Rumenergioptimering mangler data (${Math.round(roeMin)} min)` : `ingen · DMI ${t?.s ?? '?'} °C`, detail: [inputs.length ? `mangler: ${inputs.join(', ')}` : '', a.text].filter(Boolean).join(' · '), links: [L.ha('/energi-overblik/varme-center', 'Varme Center'), L.hist(E.roe)] });
      }
      {
        const h = s('hch5'); const c = s('hac1'); const a = autoInfo('hch5Auto');
        const lvl = !h ? 'unknown' : h.s === 'unavailable' ? (forMin('hch5') >= 10 ? 'critical' : 'warning') : c?.s === 'off' ? 'warning' : 'good';
        w.push({ id: 'hch5', name: 'HCH5 Pi (ventilation)', level: worst(lvl, a.level), text: !h ? 'Dantherm-sensoren findes ikke' : h.s === 'unavailable' ? `styringen svarer ikke (${Math.round(forMin('hch5'))} min) – netboot-vagten genstarter Pi'en` : c?.s === 'off' ? 'PassiveLink HAC1 har ingen forbindelse' : `kører · trin ${h.s}`, detail: a.text, since: h?.s === 'unavailable' ? since('hch5') : null, links: [L.url(this.cfg.hch5Url || S.fallbacks?.hch5Url || '', 'Dantherm WebUI'), autoLink('hch5Auto')] });
      }
      {
        const hl = s('kHealth'); const st = s('kStatus'); const beat = s('kBeat')?.s ? Date.parse(s('kBeat').s) : NaN;
        const beatAge = Number.isFinite(beat) ? Date.now() - beat : null;
        const upd = s('kUpd'); const sys = s('kSys'); const rb = s('kReboot'); const errs = num(s('kErr')) ?? 0;
        const lvl = !hl ? 'unknown' : hl.s !== 'on' || (st && st.s !== 'online') ? 'critical' : beatAge != null && beatAge > 15 * 60_000 ? 'warning' : upd?.s === 'on' || rb?.s === 'on' || errs ? 'warning' : 'good';
        const notes = [upd?.s === 'on' && `Kiosk Warden ${upd.a?.latest_version} er klar`, sys?.s === 'on' && `Ubuntu: ${sys.a?.latest_version}`, rb?.s === 'on' && 'genstart påkrævet', errs && `${errs} fejl`].filter(Boolean);
        w.push({ id: 'kiosk', name: 'Kiosk Warden', level: lvl, text: !hl ? 'kiosk-entities findes ikke' : hl.s !== 'on' ? `kiosken er ikke sund (${s('kDetail')?.s || hl.s})` : notes.length ? notes.join(', ') : `sund · ${s('kDetail')?.s || 'ok'}`, detail: [s('kVer')?.s ? `version ${s('kVer').s}` : '', beatAge != null ? `hjerteslag ${ago(beatAge)}` : ''].filter(Boolean).join(' · '), links: [L.url(this.cfg.kioskUrl || S.fallbacks?.kioskUrl || '', 'Kiosk Warden'), L.ha('/teknik-overblik/kiosk-system', 'Kiosk-siden')] });
      }
      if (w.some(setUp)) groups.push({ id: 'watch', title: 'Vagter i Home Assistant', rows: w.filter(setUp) });
    }

    // ---- Cloudflare (own API poll, server/cloudflare.js; works without HA) ----
    if (this.ctx.cloudflare) groups.push({ id: 'cloudflare', title: 'Cloudflare', rows: this.ctx.cloudflare.rows() });

    // ---- backups (status files + HA) ----
    const bk = await this.ctx.backups().catch(() => null);
    if (bk) {
      const pick = this.cfg.backups || ['ha'];
      const LBL = { good: 'ok', warning: 'lidt gammel', critical: 'for gammel', unknown: 'ukendt' };
      groups.push({ id: 'backup', title: this.cfg.backupTitle ? `Backup (${this.cfg.backupTitle})` : 'Backup', rows: bk.items.filter((b) => pick.includes(b.id)).map((b) => ({
        id: `bk-${b.id}`, name: b.name, level: b.level, text: b.failed ? b.extra : `${b.at ? ago(b.age) : 'aldrig'} · ${LBL[b.level]}`, detail: b.failed ? '' : b.extra, at: b.at, links: [L.view('backup', 'Backup-siden')],
      })) });
    }

    // ---- Unraid ----
    const ur = [];
    const snap = this.unraidSnapshot();
    if (haOk) {
      const a = s('arr'); const flags = ['dDis', 'dMiss', 'dInv'].filter((k) => s(k)?.s === 'on');
      const FL = { dDis: 'deaktiverede diske', dMiss: 'manglende diske', dInv: 'ugyldige diske' };
      ur.push({ id: 'array', name: 'Array', level: !a ? 'unknown' : flags.length || !/^start/i.test(a.s) ? 'critical' : 'good', text: !a ? 'Unraid-integrationen mangler' : flags.length ? flags.map((k) => FL[k]).join(', ') : `${a.s === 'started' ? 'startet' : a.s}${s('parity')?.s === 'on' ? ' · paritetstjek kører' : ''}`, links: [L.url(`${unraid}/Main`, 'Unraid Main')] });
      const sick = diskIds.filter((id) => St[id]?.s === 'on').map((id) => St[id].a?.friendly_name || id);
      const gone = diskIds.filter((id) => bad(St[id]));
      const failedTests = (snap?.disks || []).filter((d) => d.selftest && !/without error|in progress/i.test(d.selftest));
      const smartBad = (snap?.disks || []).filter((d) => d.health && !/PASSED|OK/i.test(d.health));
      ur.push({ id: 'smart', name: 'Diske (SMART)', level: sick.length || smartBad.length ? 'critical' : failedTests.length ? 'warning' : !diskIds.length && !snap ? 'unknown' : 'good',
        text: sick.length ? `problem: ${sick.join(', ')}` : smartBad.length ? `SMART: ${smartBad.map((d) => `${d.dev} ${d.health}`).join(', ')}` : failedTests.length ? `selvtest fejlet: ${failedTests.map((d) => `${d.dev} (${d.model})`).join(', ')}` : `${diskIds.length || snap?.disks?.length || 0} diske ok${gone.length ? ` · ${gone.length} uden data` : ''}`,
        detail: snap ? `selvtest og SMART fra Unraid-snapshot ${ago(Date.now() - snap.at)}${failedTests.length ? ` · ${failedTests.map((d) => d.selftest).join(' | ')}` : ''}` : `${s('dHealth')?.s ? `Unraid siger ${s('dHealth').s} · ` : ''}selvtest-resultater kræver Unraid-snapshot (unraid/kontrolrum-health.sh)`, links: [L.url(`${unraid}/Main`, 'Unraid Main'), L.url(`${unraid}/Settings/Userscripts`, 'SMART selvtest')] });
    }
    {
      // ZFS scrub: only Unraid's snapshot knows it.
      const pools = snap?.pools || [];
      const parsed = pools.map((p) => {
        const m = String(p.scan || '').match(/repaired (\S+) in (\S+) with (\d+) errors on (.+)$/);
        const at = m ? Date.parse(m[4]) : NaN;
        return { ...p, at: Number.isFinite(at) ? at : null, errs: m ? Number(m[3]) : null, repaired: m?.[1] };
      });
      const maxAge = (this.cfg.scrubDays ?? 40) * 86400e3;
      const lvl = !snap ? 'unknown' : parsed.some((p) => p.health !== 'ONLINE' || p.errs > 0 || (p.errors && !/No known data errors/i.test(p.errors))) ? 'critical' : parsed.some((p) => !p.at || Date.now() - p.at > maxAge) ? 'warning' : 'good';
      ur.push({ id: 'scrub', name: 'ZFS-pools og scrub', level: lvl, text: !snap ? 'ingen data – Unraid-snapshot er ikke sat op' : parsed.map((p) => `${p.name} ${p.health === 'ONLINE' ? 'ok' : p.health}${p.at ? `, scrub ${ago(Date.now() - p.at)}${p.errs ? ` (${p.errs} fejl)` : ''}` : ', ingen scrub'}`).join(' · '),
        detail: snap ? `Unraid-snapshot ${ago(Date.now() - snap.at)}` : 'Installer unraid/kontrolrum-health.sh (timevis, kun læsning) for at se scrub', at: parsed.map((p) => p.at).filter(Boolean).sort().at(-1) || null, links: [L.url(`${unraid}/Main`, 'Unraid Main')] });
      if (snap && Date.now() - snap.at > 3 * 3600e3) ur.push({ id: 'snapshot', name: 'Unraid-snapshot', level: 'warning', text: `ikke opdateret i ${ago(Date.now() - snap.at).replace(' siden', '')}`, links: [L.url(`${unraid}/Settings/Userscripts`, 'User Scripts')] });
    }
    groups.push({ id: 'unraid', title: `Unraid (${server})`, rows: ur.filter(setUp) });

    // ---- MariaDB recorder ----
    if (haOk && E.mdb) {
      const sw = s('mdb');
      let rec = null; try { rec = await ha.send({ type: 'recorder/info' }, 10_000); } catch { /* not admin / old HA */ }
      const dump = bk?.items.find((b) => b.id === 'mariadb');
      const kopia = bk?.items.find((b) => b.id === 'kopia');
      const lvl = !sw ? 'unknown' : sw.s !== 'on' ? 'critical' : rec && (!rec.recording || !rec.thread_running) ? 'critical' : rec && rec.backlog > (rec.max_backlog || 65000) / 4 ? 'warning' : rec?.migration_in_progress ? 'warning' : dump && dump.level !== 'good' ? 'warning' : 'good';
      groups.push({ id: 'db', title: 'Database', rows: [{
        id: 'mariadb', name: 'MariaDB 12.3 (recorder)', level: lvl,
        text: !sw ? 'containerens kontakt findes ikke' : sw.s !== 'on' ? `containeren er ${sw.s === 'off' ? 'stoppet' : sw.s}` : rec ? (rec.recording && rec.thread_running ? `optager · kø ${rec.backlog ?? 0}` : 'recorder optager IKKE') + (rec.migration_in_progress ? ' · migrering i gang' : '') : 'container kører',
        detail: [dump ? `dump ${dump.at ? ago(dump.age) : 'mangler'}` : '', kopia?.extra?.includes('HA-database') ? kopia.extra.split(' · ').find((x) => x.startsWith('HA-database')) : ''].filter(Boolean).join(' · '),
        links: [L.url(`${unraid}/Docker`, 'Unraid Docker'), L.ha('/config/repairs', 'Reparationer')],
      }] });
    }

    const all = groups.flatMap((g) => g.rows);
    return { at: Date.now(), groups, counts: { critical: all.filter((r) => r.level === 'critical').length, warning: all.filter((r) => r.level === 'warning').length, good: all.filter((r) => r.level === 'good').length, unknown: all.filter((r) => r.level === 'unknown').length } };
  }

  unraidSnapshot() {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(this.cfg.dir || '/backup', '.unraid-health.json'), 'utf8'));
      return { ...j, at: (j.finished || 0) * 1000 };
    } catch { return null; }
  }
}
