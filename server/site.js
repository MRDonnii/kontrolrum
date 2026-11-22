// The installation's local setup ("lokal opsætning", the owner's rule 2026-11-22: nothing personal in the program).
// DATA_DIR/site.json holds this home's own defaults – addresses, the house's name, its Home Assistant entities – and is
// laid under settings.json (server/defaults.js). It lives in the data volume, so an update never touches it.
//
// Kontrolrum only ever CREATES site.json (first-run setup, POST /api/setup): it never rewrites, merges into or deletes an
// existing one. A missing or unreadable file never stops Kontrolrum: it runs on the neutral defaults and the page shows a
// notice to administrators (existing install: run the migration or the setup; fresh install: the first-run setup).
import fs from 'node:fs';
import { file } from './store.js';

export const SITE_FILE = 'site.json';
// Files that mean "this data folder was in use before" – an existing install, not a fresh one.
const IN_USE = ['settings.json', 'services.json', 'users.json', 'devices.json'];

/** -> { site: object|null, state: { present, error, fresh } } – never throws. */
export function loadSite() {
  const p = file(SITE_FILE);
  const fresh = !IN_USE.some((n) => fs.existsSync(file(n)));
  if (!fs.existsSync(p)) return { site: null, state: { present: false, error: '', fresh } };
  try {
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('ikke et JSON-objekt');
    return { site: j, state: { present: true, error: '', fresh: false } };
  } catch (e) {
    return { site: null, state: { present: false, error: `site.json kan ikke læses (${e.message})`, fresh: false } };
  }
}

/**
 * Writes a NEW site.json (mode 0644). Refuses when one exists already (flag 'wx': the check and the write are one step),
 * so an existing local setup is never overwritten. Throws { status: 409 } then.
 */
export function createSite(values) {
  const body = JSON.stringify({ _created: new Date().toISOString(), _by: 'setup', ...values }, null, 2) + '\n';
  try {
    fs.writeFileSync(file(SITE_FILE), body, { flag: 'wx', mode: 0o644 });
  } catch (e) {
    if (e.code === 'EEXIST') { const err = new Error('Den lokale opsætning findes allerede – ret den under Indstillinger'); err.status = 409; throw err; }
    throw e;
  }
}

/** The page's notice (administrators): null when all is well. */
export function siteNotice(state) {
  if (state.present) return null;
  if (state.error) return { kind: 'broken', text: `Den lokale opsætning kan ikke læses: ${state.error}. Kontrolrum kører videre med neutrale standardværdier. Ret eller gendan filen site.json i datamappen.` };
  if (state.fresh) return { kind: 'first-run', text: 'Velkommen! Udfyld den første opsætning, så Kontrolrum ved, hvor Home Assistant og dine adresser er.' };
  return { kind: 'missing', text: 'Den lokale opsætning (site.json) mangler i datamappen. Kontrolrum kører videre med neutrale standardværdier og det, der er gemt i Indstillinger. Kør flyttescriptet fra den tidligere version, eller udfyld opsætningen her.' };
}
