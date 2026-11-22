// The music player (public/vendor/ha-music-card, the same card as in Home Assistant) talks to HA through a small
// "hass" stand-in in the browser. Its websocket messages and service calls arrive here (POST /api/music/ws) and are
// checked against this allowlist before the server sends them on with its own HA login:
// - only Music Assistant's media players the user may see (and their "favorite current song" buttons),
// - only the services and Music Assistant commands the card uses, with their fields checked,
// - the config entries are always the server's own (the browser can't pick another integration).
// Each check returns the message to send to HA and whether it changes something (needs the right to control things).
// By Claude AI.

const MEDIA_TYPES = new Set(['track', 'album', 'artist', 'playlist', 'radio', 'podcast', 'podcast_episode', 'audiobook', 'folder']);
const ENQUEUE = new Set(['play', 'replace', 'next', 'replace_next', 'add']);
const REPEAT = new Set(['off', 'all', 'one']);
const URI = /^[a-z0-9_-]+:\/\/\S{1,400}$/i;

// media_player services the card calls: name -> checker of the extra fields (entity_id is checked separately).
const PLAYER_SERVICES = {
  media_play_pause: {}, media_play: {}, media_pause: {}, media_stop: {}, media_next_track: {}, media_previous_track: {},
  turn_on: {}, turn_off: {}, toggle: {}, unjoin: {},
  volume_set: { volume_level: (v) => num(v, 0, 1) },
  volume_mute: { is_volume_muted: bool },
  shuffle_set: { shuffle: bool },
  repeat_set: { repeat: (v) => oneOf(v, REPEAT) },
  media_seek: { seek_position: (v) => num(v, 0, 24 * 3600) },
  join: { group_members: 'players' },
};
// Raw Music Assistant commands (mass_queue.send_command): the ones that only read, and the favourites.
const READ_COMMANDS = new Set(['music/item_by_uri', 'music/albums/album_tracks', 'music/playlists/playlist_tracks', 'music/podcasts/podcast_episodes',
  'music/artists/artist_tracks', 'music/artists/artist_albums', 'player_queues/items', 'music/recently_played_items']);
const WRITE_COMMANDS = new Set(['music/favorites/add_item', 'music/favorites/remove_item']);
const QUEUE_ACTIONS = new Set(['move_queue_item_up', 'move_queue_item_down', 'move_queue_item_next', 'remove_queue_item', 'play_queue_item',
  'clear_queue_from_here', 'unfavorite_current_item']);

function fail(msg) { throw Object.assign(new Error(msg), { status: 400 }); }
function num(v, min, max) { const n = Number(v); if (typeof v === 'boolean' || !Number.isFinite(n) || n < min || n > max) fail('Ugyldig værdi'); return n; }
function int(v, min, max) { const n = num(v, min, max); if (!Number.isInteger(n)) fail('Ugyldig værdi'); return n; }
function bool(v) { if (typeof v !== 'boolean') fail('Ugyldig værdi'); return v; }
function str(v, max, re) { if (typeof v !== 'string' || !v || v.length > max || (re && !re.test(v))) fail('Ugyldig værdi'); return v; }
function oneOf(v, set) { if (!set.has(v)) fail('Ugyldig værdi'); return v; }
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

// Copies only the allowed fields; unknown fields are refused rather than dropped (the card never sends them).
function pick(data, spec) {
  const out = {};
  for (const [k, v] of Object.entries(data || {})) {
    if (!(k in spec)) fail(`Feltet ${k} er ikke tilladt`);
    if (v === undefined || v === null) continue;
    out[k] = spec[k](v);
  }
  return out;
}

// The one entity a call is for, from target.entity_id or service_data.entity_id (a list of one is accepted too).
function entityOf(msg) {
  const raw = msg.target?.entity_id ?? msg.service_data?.entity_id;
  const ids = Array.isArray(raw) ? raw : [raw];
  if (ids.length !== 1 || typeof ids[0] !== 'string') fail('Angiv én afspiller');
  return ids[0];
}

// msg: what the card sent (call_service or config_entries/get). ctx: { players: Set, favButtons: Map player -> button,
// queues: Set of the players' active queue ids, maEntry, mqEntry }.
// Returns { local } (answered here), or { send, control } (send to HA; control = needs the right to control things).
export function checkMusicMsg(msg, ctx) {
  if (!isObj(msg)) fail('Ugyldig besked');
  const player = (id) => { if (typeof id !== 'string' || !ctx.players.has(id)) fail('Ukendt afspiller'); return id; };

  if (msg.type === 'config_entries/get') {
    if (msg.domain === 'music_assistant') return { local: ctx.maEntry ? [{ entry_id: ctx.maEntry, domain: 'music_assistant', state: 'loaded' }] : [] };
    if (msg.domain === 'mass_queue') return { local: ctx.mqEntry ? [{ entry_id: ctx.mqEntry, domain: 'mass_queue', state: 'loaded' }] : [] };
    fail('Ukendt integration');
  }
  if (msg.type !== 'call_service') fail('Ukendt besked');
  const { domain, service } = msg;
  const data = isObj(msg.service_data) ? { ...msg.service_data } : {};
  delete data.entity_id;
  const out = (svcData, opts = {}) => ({
    send: { type: 'call_service', domain, service, service_data: svcData, ...(opts.target ? { target: { entity_id: opts.target } } : {}), ...(msg.return_response && opts.response ? { return_response: true } : {}) },
    control: !!opts.control,
  });

  if (domain === 'media_player') {
    const spec = PLAYER_SERVICES[service];
    if (!spec) fail('Den handling er ikke tilladt');
    const id = player(entityOf(msg));
    const svcData = {};
    for (const [k, v] of Object.entries(data)) {
      if (!(k in spec)) fail(`Feltet ${k} er ikke tilladt`);
      if (spec[k] === 'players') {
        const list = Array.isArray(v) ? v : [v];
        if (!list.length || list.length > 30) fail('Ugyldig gruppe');
        svcData[k] = list.map(player);
      } else svcData[k] = spec[k](v);
    }
    return out(svcData, { target: id, control: true });
  }

  if (domain === 'button') {
    if (service !== 'press') fail('Den handling er ikke tilladt');
    const id = entityOf(msg);
    if (![...ctx.favButtons.values()].includes(id)) fail('Den knap må ikke trykkes herfra');
    if (Object.keys(data).length) fail('Ugyldige felter');
    return out({}, { target: id, control: true });
  }

  if (domain === 'music_assistant') {
    if (!ctx.maEntry && (service === 'get_library' || service === 'search')) fail('Music Assistant er ikke sat op i Home Assistant');
    delete data.config_entry_id;
    switch (service) {
      case 'get_library':
        return out({ config_entry_id: ctx.maEntry, ...pick(data, {
          media_type: (v) => oneOf(v, MEDIA_TYPES), limit: (v) => int(v, 1, 500), offset: (v) => int(v, 0, 100000),
          order_by: (v) => str(v, 40, /^[a-z_]+$/), favorite: bool, search: (v) => str(v, 100), album_artists_only: bool,
        }) }, { response: true });
      case 'search':
        return out({ config_entry_id: ctx.maEntry, ...pick(data, {
          name: (v) => str(v, 100), limit: (v) => int(v, 1, 50), media_type: (v) => [].concat(v).map((t) => oneOf(t, MEDIA_TYPES)), library_only: bool,
        }) }, { response: true });
      case 'get_queue':
        if (Object.keys(data).length) fail('Ugyldige felter');
        return out({}, { target: player(entityOf(msg)), response: true });
      case 'play_media': {
        const target = player(entityOf(msg));
        return out(pick(data, {
          media_id: (v) => { const l = Array.isArray(v) ? v : [v]; if (!l.length || l.length > 500) fail('Ugyldigt medie'); l.forEach((u) => str(u, 400, URI)); return v; },
          media_type: (v) => oneOf(v, MEDIA_TYPES), enqueue: (v) => oneOf(v, ENQUEUE), radio_mode: bool,
        }), { target, control: true });
      }
      case 'transfer_queue': {
        const target = player(entityOf(msg));
        return out(pick(data, { source_player: player, auto_play: bool }), { target, control: true });
      }
      default: fail('Den handling er ikke tilladt');
    }
  }

  if (domain === 'mass_queue') {
    if (!ctx.mqEntry) fail('mass_queue-integrationen mangler');
    if (service === 'get_recommendations') return out(pick(data, { entity: player }), { response: true });
    if (service === 'get_queue_items') return out(pick(data, { entity: player, limit_before: (v) => int(v, 0, 500), limit_after: (v) => int(v, 0, 500) }), { response: true });
    if (QUEUE_ACTIONS.has(service)) return out(pick(data, { entity: player, queue_item_id: (v) => str(v, 100, /^[\w-]+$/) }), { control: true });
    if (service === 'send_command') {
      const command = data.command;
      const write = WRITE_COMMANDS.has(command);
      if (!write && !READ_COMMANDS.has(command)) fail('Den Music Assistant-kommando er ikke tilladt');
      const args = isObj(data.data) ? data.data : {};
      const clean = {};
      for (const [k, v] of Object.entries(args)) {
        if (!/^[a-z_]{1,40}$/.test(k)) fail('Ugyldigt felt');
        if (typeof v === 'string') clean[k] = str(v, 400);
        else if (typeof v === 'number' && Number.isFinite(v)) clean[k] = v;
        else if (typeof v === 'boolean') clean[k] = v;
        else fail('Ugyldig værdi');
      }
      // A queue's items only for the queues of the user's own players.
      if (command === 'player_queues/items' && !ctx.queues.has(clean.queue_id)) fail('Ukendt kø');
      if (/^music\//.test(command) && clean.uri !== undefined) str(clean.uri, 400, URI);
      // The user's own play history: only how many (the kinds are set by the server, Music Assistant picks the user).
      if (command === 'music/recently_played_items') { if (Object.keys(clean).some((k) => k !== 'limit')) fail('Ugyldige felter'); int(clean.limit ?? 30, 1, 50); }
      if (command === 'music/favorites/add_item') { if (Object.keys(clean).join() !== 'item') fail('Ugyldige felter'); str(clean.item, 400, URI); }
      return out({ config_entry_id: ctx.mqEntry, command, data: clean }, { response: true, control: write });
    }
    fail('Den handling er ikke tilladt');
  }
  fail('Den handling er ikke tilladt');
}

// The ha-music-card on the user's Home Assistant dashboards decides which speakers the player shows, their names and
// the default one. cfg: a lovelace/config result. Returns { entities: [{ entity_id, name? }], default_player } or null.
export function musicCardSettings(cfg) {
  let found = null;
  const walk = (o) => {
    if (found || !o || typeof o !== 'object') return;
    if (!Array.isArray(o) && typeof o.type === 'string' && o.type.endsWith('ha-music-card')) { found = o; return; }
    for (const v of Array.isArray(o) ? o : Object.values(o)) walk(v);
  };
  walk(cfg);
  if (!found || !Array.isArray(found.entities) || !found.entities.length) return null;
  const entities = found.entities
    .map((e) => (typeof e === 'string' ? { entity_id: e } : isObj(e) && typeof e.entity_id === 'string' ? e : null))
    .filter((e) => e && e.entity_id.startsWith('media_player.'))
    .map((e) => ({ entity_id: e.entity_id, ...(typeof e.name === 'string' && e.name ? { name: e.name.slice(0, 60) } : {}) }));
  if (!entities.length) return null;
  return { entities, default_player: typeof found.default_player === 'string' ? found.default_player : null };
}

// The desktop app is a speaker itself: it signs on to Music Assistant as "Kontrolrum – <machine>" (repo kontrolrum-desktop).
export const isDesktopSpeaker = (id, name) => /^Kontrolrum [–-] /.test(name || '') || /^media_player\.kontrolrum_/.test(id || '');

// Where the desktop app reaches Music Assistant's Sendspin server: the machine of the Music Assistant service, port 8927.
export function sendspinUrl(services) {
  const svc = (services || []).find((s) => s.adapter === 'musicassistant' && s.url && !s.disabled);
  if (!svc) return null;
  try { return `ws://${new URL(svc.url).hostname}:8927/sendspin`; } catch { return null; }
}

// The speakers a user gets in the player: the card's list (in its order) limited to the Music Assistant players the
// user may use, or all of those when no card is configured. The desktop apps' own speakers come and go with the apps,
// so a card's fixed list can't name them: they are added after it.
export function musicPlayers(allowed, card, desktop = []) {
  if (!card) return { players: allowed, card: null };
  const ok = new Set(allowed);
  const listed = card.entities.filter((e) => ok.has(e.entity_id));
  if (!listed.length) return { players: allowed, card: null };
  const extra = desktop.filter((id) => ok.has(id) && !listed.some((e) => e.entity_id === id)).map((entity_id) => ({ entity_id }));
  const entities = [...listed, ...extra];
  return {
    players: entities.map((e) => e.entity_id),
    card: { entities, default_player: listed.some((e) => e.entity_id === card.default_player) ? card.default_player : null },
  };
}
