// The "Musik" page: the music player card from Home Assistant (ha-music-card, copied unchanged into
// public/vendor/ha-music-card by tools/sync-music-card.sh) fed with a small stand-in for Home Assistant's `hass` object.
// - states: the Music Assistant players from Kontrolrum's own live HA stream (SSE), in HA's format. Pictures HA serves
//   itself (/api/media_player_proxy/…) go through Kontrolrum's /api/ha/image, so the HA token stays on the server.
// - entities / services: from GET /api/music/hass (the players as HA's entity registry shows them, and whether the
//   mass_queue integration is there).
// - callWS / callService / connection.sendMessagePromise: POST /api/music/ws, which checks every message against an
//   allowlist (server/music.js) and sends it on with the server's HA login.
// With a working Music Assistant token the server answers all of this from its direct connection (server/massbridge.js),
// in the same format, so this page works the same whichever way the music goes.
// Persons (Claude AI, 2026-11-20): above the card a row of the family's Music Assistant users (server/masspeople.js). The
// chosen one is kept per device and sent with every call, so the card shows and plays that person's library; the speakers
// are shared. Choosing another person builds a new card (the card keeps answers of its own), and the card's recent
// searches are kept per person.
// By Claude AI.
import './vendor/ha-music-card/ha-music-card.js';
import { ACTIVE_KEY, cardConfig } from './desktop-player.js';

export const PERSON_KEY = 'kontrolrum:music-person';
export const SHARED = 'faelles';
const RECENT_KEY = 'ha-music-card:recent-searches'; // the card's own key
const recentKey = (id) => `kontrolrum:music-recent:${id}`;
const HOUSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/></svg>';
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// The person row's buttons (exported for the tests).
export function peopleHtml(people, active) {
  return (people || []).map((p) => {
    const on = p.id === active;
    const av = p.id === SHARED ? HOUSE : esc(String(p.name || '?').trim().slice(0, 1).toUpperCase());
    return `<button type="button" class="mu-person${on ? ' is-active' : ''}" data-person="${esc(p.id)}" aria-pressed="${on}"><span class="av">${av}</span><span class="nm">${esc(p.name)}</span></button>`;
  }).join('');
}

// Which person a device starts as: its own choice if that person is still there, else the server's default for the user.
export function startPerson(saved, people, fallback) {
  const ids = new Set((people || []).map((p) => p.id));
  if (saved && ids.has(saved)) return saved;
  return fallback && ids.has(fallback) ? fallback : SHARED;
}

export class MusicPage {
  // api: Kontrolrum's fetch helper (JSON, login handling); getStates: () => Kontrolrum's live HA states ({s, a, lc});
  // ownSpeaker: the desktop app decides the speaker itself (public/desktop-player.js).
  constructor({ api, getStates, userName, ownSpeaker = false }) {
    this.api = api;
    this.getStates = getStates;
    this.userName = userName || '';
    this.ownSpeaker = ownSpeaker;
    this.wanted = null; // a speaker to choose as soon as the card knows it
    this.refreshed = 0;
    this.card = null;
    this.info = null;
    this.conv = new Map(); // entity id -> [Kontrolrum state object, HA state object] (rebuilt only when it changes)
    this.states = {};
    this.bottom = null;
    this.person = SHARED;
    this.row = null;
    this.box = null;
  }

  call(msg) {
    return this.api('/api/music/ws', { method: 'POST', body: { msg, person: this.person } }).then((r) => r.result);
  }

  async mount(box, bottomOffset) {
    if (this.card) return;
    this.info = await this.api('/api/music/hass');
    this.person = startPerson(ls.get(PERSON_KEY), this.info.people, this.info.person);
    this.box = box;
    this.row = document.createElement('div');
    this.row.className = 'mu-people';
    this.row.setAttribute('role', 'group');
    this.row.setAttribute('aria-label', 'Hvis musik');
    this.row.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-person]');
      if (b) this.switchTo(b.dataset.person);
    });
    this.renderPeople();
    this.bottom = bottomOffset;
    box.replaceChildren(this.row, this.newCard());
    this.update(true);
  }

  newCard() {
    const card = document.createElement('ha-music-card');
    card.setConfig(this.config(this.bottom));
    this.card = card;
    this.states = {};
    return card;
  }

  renderPeople() {
    if (!this.row) return;
    const people = this.info?.people || [];
    this.row.hidden = people.length < 2;
    const html = peopleHtml(people, this.person);
    if (this.row.innerHTML !== html) this.row.innerHTML = html;
  }

  // Another person: their library in a new card; the speaker stays as chosen (the card's own key).
  switchTo(id) {
    if (!id || id === this.person || !(this.info?.people || []).some((p) => p.id === id)) return;
    ls.set(recentKey(this.person), ls.get(RECENT_KEY));
    ls.set(RECENT_KEY, ls.get(recentKey(id)));
    this.person = id;
    ls.set(PERSON_KEY, id);
    this.renderPeople();
    if (this.card && this.box) { const old = this.card; old.replaceWith(this.newCard()); }
    this.update(true);
  }

  // The players or the registry changed in HA (Kontrolrum's "ha-full").
  async refresh() {
    if (!this.card) return;
    this.refreshed = Date.now();
    try {
      const before = JSON.stringify(this.info?.card?.entities || []);
      this.info = await this.api('/api/music/hass');
      // a person removed by an administrator: back to Fælles
      if (!(this.info.people || []).some((p) => p.id === this.person) && this.person !== SHARED) this.switchTo(SHARED);
      if (this.person !== SHARED && !(this.info.people || []).length) { this.person = SHARED; this.card.replaceWith(this.newCard()); }
      this.renderPeople();
      // a desktop speaker that signed on joins the card's list
      if (JSON.stringify(this.info?.card?.entities || []) !== before) this.card.setConfig(this.config(this.bottom));
      this.update(true);
    } catch { /* keeps the old list */ }
  }

  config(bottomOffset) {
    // the speaker list, names and default player of the user's HA card (from the server), else every MA player
    return cardConfig(this.info?.card, bottomOffset, this.ownSpeaker);
  }

  // The room under the card changes with the layout (the phone's tab bar): the card measures its height from it.
  setBottom(px) {
    if (!this.card || px === this.bottom) return;
    this.bottom = px;
    this.card.setConfig(this.config(px));
  }

  // A speaker chosen elsewhere (a "now playing" tile on the front page).
  choose(id) {
    if (!id) return;
    try { localStorage.setItem(ACTIVE_KEY, JSON.stringify(id)); } catch { /* private mode */ }
    this.wanted = id;
    this.applyWanted();
  }

  // A speaker that has just signed on reaches the card a moment after the live states.
  applyWanted() {
    const id = this.wanted;
    if (!id || !this.card || !this.info) return;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(ACTIVE_KEY)); } catch { /* private mode */ }
    if (saved !== null && saved !== id) { this.wanted = null; return; } // the user has chosen another one since
    if (this.card._hass?.states?.[id] && this.card._playerIds().includes(id)) {
      this.wanted = null;
      this.card._setActive(id);
    } else if (Date.now() - this.refreshed > 3000) this.refresh();
  }

  toHass(id, e) {
    const hit = this.conv.get(id);
    if (hit && hit[0] === e) return hit[1];
    const a = { ...e.a };
    if (typeof a.entity_picture === 'string' && a.entity_picture.startsWith('/')) {
      a.entity_picture = `/api/ha/image?entity=${encodeURIComponent(id)}&v=${encodeURIComponent(a.media_title || '')}`;
    }
    const t = new Date((e.lc || 0) * 1000).toISOString();
    const s = { entity_id: id, state: e.s, attributes: a, last_changed: t, last_updated: t, context: { id: '' } };
    this.conv.set(id, [e, s]);
    return s;
  }

  // Pushes the current states to the card (a new hass object only when one of its entities changed).
  update(force = false) {
    if (!this.card || !this.info) return;
    const all = this.getStates() || {};
    const states = {};
    let changed = force;
    for (const id of Object.keys(this.info.entities)) {
      const e = all[id];
      if (!e) continue;
      states[id] = this.toHass(id, e);
      if (states[id] !== this.states[id]) changed = true;
    }
    if (Object.keys(states).length !== Object.keys(this.states).length) changed = true;
    if (!changed) { this.applyWanted(); return; }
    this.states = states;
    const call = (msg) => this.call(msg);
    this.card.hass = {
      states,
      entities: this.info.entities,
      services: Object.fromEntries(['media_player', 'music_assistant', 'button', ...this.info.services].map((d) => [d, {}])),
      language: 'da', locale: { language: 'da', number_format: 'language', time_format: '24' },
      themes: { darkMode: true }, user: { name: this.userName },
      callWS: call,
      callService: (domain, service, data = {}, target) => call({ type: 'call_service', domain, service, service_data: data, ...(target ? { target } : {}) }),
      connection: { sendMessagePromise: call },
    };
    this.applyWanted();
  }
}
