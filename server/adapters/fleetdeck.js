// FleetDeck – the owner's own PC control and Windows/Ubuntu image deployment app (ASP.NET, e.g. http://192.168.1.29:8585).
// Its read-only status for Kontrolrum: GET /api/kontrolrum/status with an API key (401 without or with a wrong key). A key in
// the shared format (fd_…, FleetDeck's "Adgang for programmer" → Ny API-nøgle) goes as Authorization: Bearer; the old
// single key from Indstillinger → Kontrolrum still goes as X-Api-Key, which both old and new FleetDeck take. Opening the app
// itself goes through the auto-login proxy (formlogin.js recipe "fleetdeck"); its health is GET /api/health (probeUrl).
// The answer (times ISO 8601 UTC): { version, machines: {total, online, offline, busy}, jobs: {running, queued, failed24h},
// deployments: [{ machine, image, state: queued|running, progress: 0–100|null, eta: null }], alerts: [{ level, title, since }] }.
// activity: the jobs that run or wait (at most 50, running first): [{ machine, type, title, state: running|queued|waiting,
// progress: 0–100|null, step: text|null, since }] – since = the start of a running job, the creation of a waiting one.
// Shown: "I gang" (running jobs and installing deployments, with a bar and the step) and "Venter" (the rest).
// Its open warnings: only the CRITICAL ones are problems (Problemer, the Drift count, Overblik's attention list – data.alerts,
// data.problem); the plain warnings are told quietly on the card and in its details (data.warnings) – a PC that crashed once
// or a stopped service is worth seeing, not a standing red flag (user 2026-11-12: "Det er en træls fane at have stående").
// A machine that is off is no warning either (PCs sleep at night); failed jobs are a plain figure.
import { request, joinUrl } from '../http.js';
import { num, keyHeaders } from './util.js';

const STATE_DA = { queued: 'lagt klar', running: 'installerer' };
const pct = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(100, Number(v))));
// a UTC time as the house's clock ("00.10"; another day: "12. nov 00.10")
function hm(t) {
  const d = new Date(t); if (!Number.isFinite(+d)) return '';
  const tz = { timeZone: 'Europe/Copenhagen' };
  const time = d.toLocaleTimeString('da-DK', { ...tz, hour: '2-digit', minute: '2-digit' }).replace(':', '.');
  const day = (x) => x.toLocaleDateString('da-DK', { ...tz, day: 'numeric', month: 'short' });
  return day(d) === day(new Date()) ? time : `${day(d)} ${time}`;
}
const n0 = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export const fleetdeck = {
  id: 'fleetdeck', label: 'FleetDeck',
  fields: [{ key: 'apiKey', label: 'API-nøgle (fd_…)', secret: true, hint: 'Lav den i FleetDeck under Adgang for programmer → Ny API-nøgle (Kun læse). En ældre FleetDeck har én nøgle under Indstillinger → Kontrolrum – den virker også.' },
    { key: 'ssoSecret', label: 'SSO-nøgle (login uden adgangskode)', secret: true, hint: 'Fra FleetDeck under Indstillinger → Kontrolrum → Log ind fra Kontrolrum (kræver en FleetDeck med Kontrolrum-SSO). Så logger Kontrolrum ind som brugeren under "Automatisk login" uden adgangskode – også når brugeren har totrinsbekræftelse.' }],
  async fetch({ base, secrets }) {
    if (!secrets.apiKey) throw new Error('Mangler API-nøgle fra FleetDeck');
    const auth = keyHeaders(secrets.apiKey, { prefixes: ['fd_'], legacy: (k) => ({ 'X-Api-Key': k }) });
    const r = await request(joinUrl(base, 'api/kontrolrum/status'), { headers: { ...auth, accept: 'application/json' } });
    if (r.error) throw new Error(r.error);
    if (r.status === 401 || r.status === 403) throw new Error('Nøglen blev afvist – lav en ny i FleetDeck under Adgang for programmer → Ny API-nøgle');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = r.json;
    if (!d || typeof d !== 'object' || !d.machines) throw new Error('Uventet svar fra FleetDeck');
    const m = d.machines || {}; const j = d.jobs || {};
    const total = n0(m.total); const online = n0(m.online); const offline = n0(m.offline); const busy = n0(m.busy);
    const failed = n0(j.failed24h);
    const deps = Array.isArray(d.deployments) ? d.deployments : [];
    const acts = Array.isArray(d.activity) ? d.activity : [];
    // one row per job: "KIOSK: Opdatér alt" · its step · its progress; a deployment: "KIOSK: Ubuntu 24.04 Desktop" · installerer
    const actRow = (a) => { const p = pct(a.progress); return { title: `${a.machine || '?'}: ${a.title || a.type || 'Job'}`, p, since: a.since || null,
      sub: [a.step, a.state === 'running' && p != null ? `${num(p)} %` : '', a.state === 'running' && a.since ? `startet ${hm(a.since)}` : a.state === 'waiting' ? 'venter' : a.state === 'queued' ? 'i kø' : ''].filter(Boolean).join(' · ') }; };
    const depRow = (x) => { const p = pct(x.progress); return { title: `${x.machine || '?'}: ${x.image || 'Udrulning'}`, p, since: null,
      sub: [STATE_DA[x.state] || x.state, p != null ? `${num(p)} %` : ''].filter(Boolean).join(' · ') }; };
    const running = [...acts.filter((a) => a?.state === 'running').map(actRow), ...deps.filter((x) => x?.state === 'running').map(depRow)];
    const waiting = [...acts.filter((a) => a && a.state !== 'running').map(actRow), ...deps.filter((x) => x && x.state !== 'running').map(depRow)];
    const open = (Array.isArray(d.alerts) ? d.alerts : []).filter((a) => a && (a.level === 'warning' || a.level === 'critical'))
      .map((a) => ({ level: a.level, text: String(a.title || 'Advarsel'), since: a.since || null }));
    const alerts = open.filter((a) => a.level === 'critical');
    const warnings = open.filter((a) => a.level === 'warning');
    return {
      version: d.version,
      metrics: [
        { label: 'Maskiner online', value: `${num(online)} / ${num(total)}` },
        ...(busy ? [{ label: 'Optaget', value: num(busy) }] : []),
        { label: 'Job kører', value: num(n0(j.running)) },
        { label: 'I kø', value: num(n0(j.queued)) },
        { label: 'Fejlede 24 t', value: num(failed) },
      ],
      // "I gang" as the card's now rows (bar + step); the lists: I gang and Venter
      now: running.map((x) => ({ title: x.title, sub: x.sub, progress: x.p == null ? null : x.p / 100 })),
      lists: [
        running.length ? { title: 'I gang', items: running.map((x) => ({ title: x.title, sub: x.sub, meta: x.p != null ? `${num(x.p)} %` : x.since ? `siden ${hm(x.since)}` : '' })) } : null,
        waiting.length ? { title: 'Venter', items: waiting.map((x) => ({ title: x.title, sub: x.sub, meta: x.since ? `siden ${hm(x.since)}` : '' })) } : null,
        warnings.length ? { title: 'Advarsler', items: warnings.map((a) => ({ title: a.text, meta: a.since ? `siden ${hm(a.since)}` : '' })) } : null,
      ].filter(Boolean),
      alerts,
      warnings,
      problem: alerts.length > 0,
    };
  },
};
