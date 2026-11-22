// One service's state on the server: the same rules as statusOf() and isProblem() in public/app.js, so the desktop app's tray
// icon says what the page says while no page is open (test/servicestatus.test.js runs both on the same cases). The one thing the
// server can't know is a service measured from the browser (probe: 'browser'): without another source it counts as "måles ikke".
// ha = { states: { id: { s } }, links: { serviceId: { container, kuma } }, connected }.
const ent = (ha, id) => (id ? ha.states?.[id] : undefined);
const haOk = (ha) => !!ha.connected || Object.keys(ha.states || {}).length > 0;

function kumaState(ha, prefix) {
  if (!prefix) return null;
  const re = new RegExp(`^sensor\\.${prefix}_status(_\\d+)?$`);
  const id = Object.keys(ha.states || {}).find((k) => re.test(k));
  return id ? ha.states[id].s : null;
}

export function statusOf(svc, ha) {
  if (svc.disabled) return { state: 'unknown', label: 'Deaktiveret' };
  if (svc.monitor === false) return { state: 'unknown', label: 'Ikke overvåget' };
  const p = svc.probe !== 'browser' && svc.probe !== 'none' ? svc.probeResult : null;
  if (p && typeof p === 'object') {
    if (p.state === 'up') return { state: 'up', label: p.ms != null ? `${p.ms} ms` : 'Online' };
    if (p.state === 'warn') return { state: 'warn', label: `HTTP ${p.code}` };
    return { state: 'down', label: 'Nede', detail: p.error || (p.code ? `HTTP ${p.code}` : '') };
  }
  if (svc.statusEntity && ent(ha, svc.statusEntity)) {
    return ent(ha, svc.statusEntity).s === 'on' ? { state: 'up', label: 'Online' } : { state: 'down', label: 'Offline' };
  }
  if (svc.probe === 'none' && svc.adapter && svc.adapterResult) {
    const r = svc.adapterResult;
    if (r.ok && r.waiting && !r.data?.version && r.data?.note) return { state: 'unknown', label: 'Venter', detail: r.data.note };   // HA right after a restart (adapters/hainfo.js)
    if (r.ok) return { state: 'up', label: r.data?.version || 'OK' };
    if (/^(Privat repo|GitHub-grænse|Mangler|Udfyld)/.test(r.error || '')) return { state: 'unknown', label: 'Ingen data', detail: r.error };
    return { state: 'warn', label: 'API-fejl', detail: r.error };
  }
  if (svc.probe === 'none' && svc.haMetrics?.length && haOk(ha)) {
    const e = ent(ha, svc.haMetrics[0].entity);
    return e && !['unavailable', 'unknown'].includes(e.s) ? { state: 'up', label: 'Live' } : { state: 'down', label: 'Utilgængelig' };
  }
  const link = ha.links?.[svc.id] || {};
  const k = kumaState(ha, link.kuma || svc.kuma);
  if (k === 'up') return { state: 'up', label: 'Online' };
  if (k === 'down') return { state: 'down', label: 'Nede' };
  const c = link.container;
  if (c && ent(ha, c)) return ent(ha, c).s === 'on' ? { state: 'up', label: 'Kører' } : { state: 'down', label: 'Stoppet' };
  return { state: 'unknown', label: svc.probe === 'browser' ? 'Måler…' : 'Link' };
}

// Problems = down/warn or a real API failure; a key that simply hasn't been entered yet is not a problem.
export function isProblem(svc, ha) {
  if (svc.monitor === false) return false;
  const s = statusOf(svc, ha);
  if (s.state === 'down' || s.state === 'warn') return !(s.state === 'warn' && /^(Mangler|Udfyld)/.test(s.detail || ''));
  const r = svc.adapterResult;
  if (r?.ok && r.data?.problem) return true;
  return !!(svc.adapter && r && !r.ok && !/^(Mangler|Udfyld|Privat repo|GitHub-grænse)/.test(r.error || ''));
}

// The count the page shows under Tjenester ("48 oppe · 2 nede") and the Drift badge (problems), with the problems by name,
// the ones that are down first. list = the services the user may see, with probeResult and adapterResult.
export function servicesSummary(list, ha, { maxItems = 20 } = {}) {
  const c = { total: list.length, up: 0, warn: 0, down: 0, unknown: 0 };
  const items = [];
  for (const svc of list) {
    const s = statusOf(svc, ha);
    c[s.state] += 1;
    if (!isProblem(svc, ha)) continue;
    const label = s.state === 'down' || s.state === 'warn' ? s.label : svc.adapterResult?.ok ? 'Advarsel' : 'API-fejl';
    items.push({ id: svc.id, name: svc.name, state: s.state === 'down' ? 'down' : 'warn', label });
  }
  items.sort((a, b) => (a.state === 'down' ? 0 : 1) - (b.state === 'down' ? 0 : 1) || a.name.localeCompare(b.name, 'da'));
  const text = [`${c.up} oppe`, c.warn ? `${c.warn} advarer` : '', c.down ? `${c.down} nede` : '', c.unknown ? `${c.unknown} måles ikke` : ''].filter(Boolean).join(' · ');
  return { ...c, problems: items.length, text, items: items.slice(0, maxItems) };
}
