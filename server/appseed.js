// Kiosk Warden and Dantherm as programs in Kontrolrum (1.78.0). Both have been services since the first seed, but as cards
// with their own login page. This brings an existing services.json up to date, once (index.js keeps the marker): a service
// that is missing is added, and only fields that were never set are filled in. Anything the owner chose stays.
const APPS = [
  { id: 'dantherm', oldName: 'Dantherm HCH5' },
  { id: 'kiosk', oldName: 'Vægskærm · Kiosk Warden' },
];

const originOf = (url) => { try { return new URL(url).origin; } catch { return null; } };

export function addApps(services, seed) {
  let changed = false;
  for (const { id, oldName } of APPS) {
    const sd = seed.find((s) => s.id === id);
    if (!sd) continue;
    // Also an entry the owner made by hand for the same address: the app must not appear twice.
    const svc = services.find((s) => s.id === id) || services.find((s) => originOf(s.url) === originOf(sd.url));
    if (!svc) { services.push(structuredClone(sd)); changed = true; continue; }
    if (svc.name === oldName) { svc.name = sd.name; changed = true; }
    for (const k of ['loginType', 'navLink', 'order']) {
      if (svc[k] === undefined || svc[k] === '') { svc[k] = sd[k]; changed = true; }
    }
  }
  return changed;
}
