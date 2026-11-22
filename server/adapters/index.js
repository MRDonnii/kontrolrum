// Adapter registry. To add a service type: write an object with
// { id, label, fields, fetch({ base, secrets, options }) } and list it here.
import { sonarr, radarr } from './arr.js';
import { plex, tautulli, jellyfin, overseerr, jellyseerr, ombi } from './media.js';
import { glances, ollama, go2rtc, immich, adguard, adguardbuddy, octoprint, musicassistant, homeassistant } from './infra.js';
import { json } from './generic.js';
import { rutorrent } from './torrent.js';
import { github } from './github.js';
import { spamfilter } from './spamfilter.js';
import { fleetdeck } from './fleetdeck.js';
import { z2m, esphome, protect, kuma } from './hainfo.js';

const list = [sonarr, radarr, plex, tautulli, jellyfin, overseerr, jellyseerr, ombi,
  glances, ollama, go2rtc, immich, adguard, adguardbuddy, octoprint, musicassistant, homeassistant, rutorrent, github, spamfilter, fleetdeck, z2m, esphome, protect, kuma, json];

export const adapters = Object.fromEntries(list.map((a) => [a.id, a]));
// FleetDeck was called WinStyring until 2026-11: services saved with the old adapter name keep working
Object.defineProperty(adapters, 'winstyring', { value: fleetdeck, enumerable: false });

// What the browser may know about an adapter (no code, no secrets).
export function describeAdapters() {
  return list.map((a) => ({ id: a.id, label: a.label, fields: a.fields, options: !!a.options, usesLogin: !!a.usesLogin }));
}
