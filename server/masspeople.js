// Music Assistant per person (Claude AI, 2026-11-20; owner: "hver i familien har sin egen Music Assistant-bruger").
// Each family member has a Music Assistant user of their own with a long-lived token. On the Musik page a person is chosen
// (per device), and the library, search, recommendations, favourites and what is played are that person's: the card's
// music calls go on the person's own connection (server/massbridge.js execute(msg, lib)), the speakers stay shared on the
// server's own connection. "Fælles" is the server's own Music Assistant user (the token of the Music Assistant service).
// - The persons (id, name, an optional Kontrolrum user they start as) are in settings.music.people; the tokens are in
//   secrets.json (secrets._massPeople) only, and are never sent to a browser, logged or put in an error text.
// - A person's connection is opened on first use and closed after a while without use. Their kept answers are their own
//   (a MassLibrary each, in memory only, with lower limits than the shared one), so no one is answered from another's.
// By Claude AI.
import { MassClient } from './mass.js';
import { MassLibrary } from './massbridge.js';

export const SHARED = 'faelles';
export const SHARED_NAME = 'Fælles';
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
// A person's kept answers: about a third of the shared store's room, and never on disk.
const LIMITS = { entries: 100, items: 3000 };

// A new person's id from their name (never 'faelles', never one that is taken).
export const newPersonId = (name, taken) => {
  const base = String(name).toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'oe').replace(/å/g, 'aa')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'person';
  let id = base === SHARED ? `${base}-2` : base; let n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
};

// The checked list of persons as settings keeps it.
export function cleanPeople(list) {
  const out = []; const seen = new Set();
  for (const p of Array.isArray(list) ? list : []) {
    const name = String(p?.name || '').trim().slice(0, 40);
    if (!name || !ID.test(String(p?.id || '')) || p.id === SHARED || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push({ id: p.id, name, ...(typeof p.user === 'string' && p.user ? { user: p.user.slice(0, 80) } : {}),
      ...(typeof p.maUser === 'string' && p.maUser ? { maUser: p.maUser.slice(0, 80) } : {}) });
  }
  return out;
}

// One connection test of a token; resolves with the name of the Music Assistant user it belongs to.
export async function checkToken({ url, token, makeClient = (o) => new MassClient(o), ms = 10_000 }) {
  if (!url) throw fail('Music Assistant er ikke sat op endnu – tilføj tjenesten Music Assistant først', 400);
  const c = makeClient({ label: 'Music Assistant · tjek af token', refusedDelay: 3600_000, minDelay: 3600_000 });
  try {
    c.configure({ url, token });
    const state = await c.settled(ms);
    if (state === 'connected') return { user: c.user };
    if (state === 'refused') throw fail('Music Assistant afviste tokenet. Brug et langtids-token fra personens egen bruger i Music Assistant.', 400);
    throw fail('Kunne ikke nå Music Assistant, så tokenet blev ikke gemt. Prøv igen om lidt.', 502);
  } finally { c.close(); }
}

export class MassPeople {
  // getPeople: () => settings.music.people; getToken: (id) => token | null; getUrl: () => Music Assistant's address | null;
  // libOpts: the shared bridge's opts (waitMs, fetchMs).
  constructor({ getPeople, getToken, getUrl, libOpts = {}, makeClient = (o) => new MassClient(o), idleMs = 10 * 60_000, connectMs = 10_000, limits = LIMITS }) {
    Object.assign(this, { getPeople, getToken, getUrl, libOpts, makeClient, idleMs, connectMs, limits });
    this.open = new Map(); // id -> { client, lib, token, url, timer }
  }

  list() { return cleanPeople(this.getPeople()); }
  find(id) { return this.list().find((p) => p.id === id) || null; }
  hasToken(id) { return !!this.getToken(id); }

  // The persons a page may choose among: Fælles first, then those with a token. Only names and ids, never a token.
  choices() {
    return [{ id: SHARED, name: SHARED_NAME }, ...this.list().filter((p) => this.hasToken(p.id)).map((p) => ({ id: p.id, name: p.name }))];
  }

  // The person a Kontrolrum user starts as (when an administrator has linked them), else Fælles.
  defaultFor(userId) {
    const p = userId ? this.list().find((x) => x.user === userId && this.hasToken(x.id)) : null;
    return p ? p.id : SHARED;
  }

  // The checked person id of a request ('' and unknown values are refused, except that nothing at all means Fælles).
  check(id) {
    if (id === undefined || id === null || id === '' || id === SHARED) return SHARED;
    const p = typeof id === 'string' ? this.find(id) : null;
    if (!p) throw fail('Ukendt person');
    if (!this.hasToken(p.id)) throw fail(`Der er ikke gemt et Music Assistant-token for ${p.name}`);
    return p.id;
  }

  // The library of the person a request names (opened on first use), or null for Fælles (the bridge's own).
  async libFor(id) {
    const pid = this.check(id);
    if (pid === SHARED) return null;
    const p = this.find(pid);
    const token = this.getToken(pid); const url = this.getUrl();
    if (!url) throw fail('Music Assistant er ikke sat op', 503);
    let e = this.open.get(pid);
    if (e && (e.token !== token || e.url !== url)) { this.drop(pid); e = null; }
    if (!e) {
      const client = this.makeClient({ label: `Music Assistant · ${pid}` });
      e = { client, lib: new MassLibrary({ client, file: null, opts: this.libOpts, limits: this.limits }), token, url, timer: null };
      this.open.set(pid, e);
    }
    if (!e.client.url) e.client.configure({ url, token });
    this.touch(pid, e);
    if (!e.client.connected) await e.client.settled(this.connectMs);
    if (e.client.state === 'refused') throw fail(`Music Assistant afviste tokenet for ${p.name} – en administrator kan sætte et nyt under Indstillinger → Musik`, 502);
    if (!e.client.connected) throw fail(`Kan ikke nå Music Assistant som ${p.name} lige nu – prøv igen om lidt`, 503);
    return e.lib;
  }

  touch(id, e) {
    clearTimeout(e.timer);
    e.timer = setTimeout(() => this.sleep(id), this.idleMs);
    e.timer.unref?.();
  }

  // Not used for a while: the connection is closed; the kept answers stay for the next time.
  sleep(id) {
    const e = this.open.get(id);
    if (!e) return;
    clearTimeout(e.timer); e.timer = null;
    e.client.close();
  }

  drop(id) {
    const e = this.open.get(id);
    if (!e) return;
    clearTimeout(e.timer);
    e.client.close(); e.lib.dispose();
    this.open.delete(id);
  }

  // After a change of the persons, a token or the address: what no longer matches is closed and forgotten.
  sync() {
    const url = this.getUrl();
    for (const [id, e] of [...this.open]) if (!this.find(id) || this.getToken(id) !== e.token || url !== e.url) this.drop(id);
  }

  // For the administrator's settings: per person whether a token is saved and how the connection is. Never the token.
  adminList() {
    return this.list().map((p) => {
      const c = this.open.get(p.id)?.client;
      return { ...p, tokenSet: this.hasToken(p.id), state: c ? c.state : 'off', ...(c?.connected && c.user ? { maUser: c.user } : {}) };
    });
  }

  closeAll() { for (const id of [...this.open.keys()]) this.drop(id); }
}
