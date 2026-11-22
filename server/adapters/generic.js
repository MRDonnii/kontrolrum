// Generic JSON adapter: point it at any JSON endpoint and pick values with dot paths.
// options: { path: "api/stats", header: "X-Api-Key", metrics: [{ label: "Brugere", path: "data.users" }] }
// header "Authorization" sends the key as "Bearer <key>" (the shared API-key format of the owner's own apps, e.g. Dantherm's
// dth_… keys for GET api/controller/state); a key pasted with "Bearer " in front is sent as it is.
import { getJson, joinUrl } from '../http.js';
import { pick, cleanKey } from './util.js';

export const json = {
  id: 'json',
  label: 'Generisk JSON',
  fields: [{ key: 'apiKey', label: 'API-nøgle (valgfri)', secret: true, hint: 'Sendes i headeren fra "header"-feltet i indstillinger. Står der Authorization, sendes den som "Bearer <nøgle>".' }],
  options: true,
  async fetch({ base, secrets, options = {} }) {
    const headers = {};
    if (secrets.apiKey && options.header) {
      headers[options.header] = /^authorization$/i.test(options.header) ? `Bearer ${cleanKey(secrets.apiKey)}` : secrets.apiKey;
    }
    const data = await getJson(joinUrl(base, options.path || ''), { headers });
    return {
      metrics: (options.metrics || []).map((m) => ({ label: m.label, value: pick(data, m.path) ?? '–', unit: m.unit })),
    };
  },
};
