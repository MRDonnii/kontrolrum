// Which speaker the Musik page starts on inside the desktop app (repo kontrolrum-desktop): that machine's own speaker, chosen
// once per start of the app. A choice the user makes afterwards holds until the app is started again. Browsers, and desktop
// apps that do not name a speaker, never get an active DesktopPlayer, so everything here is skipped for them.
// By Claude AI.
export const ACTIVE_KEY = 'ha-music-card:active-player'; // the music card's own key for the chosen speaker
export const START_KEY = 'kontrolrum:desktop-player-start'; // the start of the app that has had its speaker chosen
export const PICK_WAIT_MS = 2 * 60 * 1000; // the speaker signs on a little after the page has loaded

const plainName = (name) => String(name || '').replace(/ \((MA|Music Assistant)\)$/i, '').trim().toLowerCase();
// the same entity id server/massbridge.js gives a desktop speaker
const slug = (s) => String(s || '').toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'oe').replace(/å/g, 'aa')
  .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);

// The entity of the speaker called `name` among the players the user may use. A speaker that is not signed on yet does not count.
export function findSpeaker(name, states, allowed) {
  const wanted = plainName(name);
  if (!wanted) return null;
  const host = /^kontrolrum [–-] (.+)$/.exec(wanted)?.[1];
  const entity = host ? `media_player.kontrolrum_${slug(host)}` : null;
  const usable = (allowed || []).filter((id) => states?.[id] && states[id].s !== 'unavailable');
  return usable.find((id) => plainName(states[id].a?.friendly_name) === wanted) || (entity && usable.includes(entity) ? entity : null);
}

// The music card's settings. Its default player wins over the remembered one, so the desktop app leaves it out.
export function cardConfig(card, bottomOffset, ownSpeaker) {
  return {
    entities: card?.entities || [],
    ...(card?.default_player && !ownSpeaker ? { default_player: card.default_player } : {}),
    fill_height: true, top_offset: 0, bottom_offset: bottomOffset,
  };
}

export class DesktopPlayer {
  constructor({ storage, now = Date.now } = {}) {
    this.storage = storage; this.now = now;
    this.name = ''; this.start = ''; this.done = true; this.saved = null; this.since = 0;
  }

  get active() { return !!this.name; }

  read(key) { try { return this.storage?.getItem(key) ?? null; } catch { return null; } }

  // What the app says about itself: { name: "Kontrolrum – PC", start: <a new value at every start of the app> }.
  configure(info) {
    if (!info?.name || !info?.start) return;
    this.name = String(info.name); this.start = String(info.start);
    this.done = this.read(START_KEY) === this.start;
    this.saved = this.read(ACTIVE_KEY);
    this.since = this.now();
  }

  // Asks the desktop app. Older apps and browsers have no such function; the page never waits long for the answer.
  async load(ask, origin, waitMs = 1500) {
    if (typeof ask !== 'function') return;
    try {
      const answer = await Promise.race([ask(origin), new Promise((done) => { setTimeout(done, waitMs, null); })]);
      this.configure(typeof answer === 'string' ? JSON.parse(answer) : answer);
    } catch { /* an app that cannot answer: the page behaves as in a browser */ }
  }

  finish() {
    this.done = true;
    try { this.storage?.setItem(START_KEY, this.start); } catch { /* private mode */ }
  }

  speaker(states, allowed) { return this.active ? findSpeaker(this.name, states, allowed) : null; }

  // Called with the live states: the speaker to choose now, once per start of the app, or null.
  pick(states, allowed) {
    if (!this.active || this.done) return null;
    if (this.read(ACTIVE_KEY) !== this.saved || this.now() - this.since > PICK_WAIT_MS) { this.finish(); return null; }
    const id = this.speaker(states, allowed);
    if (id) this.finish();
    return id;
  }
}
