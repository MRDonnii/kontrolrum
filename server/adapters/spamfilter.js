// The owner's IMAP Spamfilter (Flask, on the Unraid host). Its read-only Home Assistant API (GET /api/v1/ha) needs an API key as
// Authorization: Bearer – the shared format (sf_…, Spamfilter → Adgang for programmer → Ny API-nøgle) or the old single
// sfha_ key from Indstillinger → Home Assistant – and only answers from the home network; anything else
// (wrong key, not LAN) is a plain 404. Opening the app itself goes through the auto-login proxy (formlogin.js).
import { request, joinUrl } from '../http.js';
import { num, keyHeaders } from './util.js';

export const spamfilter = {
  id: 'spamfilter', label: 'Spamfilter',
  fields: [{ key: 'haToken', label: 'API-nøgle (sf_… eller sfha_…)', secret: true, hint: 'Lav en egen nøgle til Kontrolrum i Spamfilter under Adgang for programmer → Ny API-nøgle (Kun læse). Den gamle Home Assistant-nøgle (sfha_…) virker også.' }],
  async fetch({ base, secrets }) {
    if (!secrets.haToken) throw new Error('Mangler API-nøgle fra Spamfilteret');
    const r = await request(joinUrl(base, 'api/v1/ha'), { headers: keyHeaders(secrets.haToken) });
    if (r.error) throw new Error(r.error);
    if (r.status === 404 || r.status === 401 || r.status === 403) throw new Error('Afvist – tjek nøglen, og at Kontrolrum kalder fra hjemmenetværket');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = r.json;
    if (!d || typeof d !== 'object' || !d.totals) throw new Error('Uventet svar fra Spamfilteret');
    const t = d.totals || {};
    const threats = t.threats_today ?? d.threats_today ?? 0;
    const bayes = d.bayes?.active;
    const accounts = Object.values(d.accounts || {});
    return {
      version: d.version,
      metrics: [
        { label: 'Spam i dag', value: num(t.spam_today ?? 0) },
        { label: 'Scannet i dag', value: num(t.scanned_today ?? 0) },
        { label: 'Farlige i dag', value: num(threats), state: threats > 0 ? 'warning' : undefined },
        { label: 'Bayes', value: bayes == null ? '–' : bayes ? 'aktiv' : 'inaktiv', state: bayes === false ? 'warning' : undefined },
      ],
      lists: [{
        title: 'Postkasser',
        items: accounts.map((a) => ({
          title: a.display_name || '?',
          // state_label is the Spamfilter's own wording ("Kører", "Login fejler", ...).
          sub: [a.state_label, a.threats_today ? `${num(a.threats_today)} ${a.threats_today === 1 ? 'farlig' : 'farlige'} i dag` : ''].filter(Boolean).join(' · '),
          meta: `${num(a.spam_today ?? 0)} spam i dag`,
        })),
      }],
      alerts: (d.problems || []).map((text) => ({ level: 'warning', text: String(text) })),
    };
  },
};
