// Realistic Styring data (shape = GET /api/x/home, server/home.js) – from the styring-design mockups (docs/styring-analyse.md),
// used by test/fake-styring-ha.js (a fake Home Assistant built from it) and tools/styring-check.mjs. 1.74.0 adds colour lamps,
// a garage door and a TV for Forlad huset, and the Varme data (thermostats, the ventilation's Pejs / Bål) as HEAT.
// Rooms and names follow the owner's real HA areas (no floors) and the live Styring page of 2026-11-11; rooms whose
// contents were not visible there are filled in plausibly. No live data, no ids from the real installation.
const L = (id, name, s = 'off', b = null, dim = true) => ({ id: `light.${id}`, name, s, b, dim });
const SW = (id, name, s = 'off', confirm) => ({ id: `switch.${id}`, name, s, ...(confirm ? { confirm: true } : {}) });
const SC = (area, names) => names.map((n, i) => ({ id: `scene.${area}_${i}`, name: n, s: 'unknown' }));
const STUE_SC = ['Hygge', 'Film', 'Morgen', 'Aften', 'Læs', 'Fest', 'Rengøring', 'Natlys', 'Godnat', 'Koncentration', 'Energi', 'Afslapning',
  'Middag', 'Brunch', 'Vinter', 'Jul', 'Halloween', 'Solnedgang', 'Arktisk', 'Tropisk', 'Savanne', 'Forår', 'Sommer', 'Efterår',
  'Gaming', 'Fodbold', 'Musik', 'Disco', 'Rolig', 'Blå time', 'Lysende', 'Dæmpet', 'Varm hvid', 'Kold hvid', 'Pastel', 'Regnbue',
  'Stearinlys', 'Pejs', 'Gæster', 'Børn', 'Tidlig morgen', 'Sen aften'];
export const HOME = { at: Date.now(), floors: [{ floor: '', areas: [
  { id: 'badevaerelse', name: 'Badeværelse', entities: [L('badevaerelse', 'Badeværelse'), L('bad_midt', 'Midt'), L('spejl', 'Spejl'), ...SC('bad', ['Morgen', 'Bad', 'Nat', 'Spa', 'Klar', 'Dæmpet', 'Rengøring', 'Slap af'])] },
  { id: 'bryggers', name: 'Bryggers', entities: [L('bryggers', 'Bryggers', 'off', null, false), L('bryggers_lys', 'Lys'), { id: 'lock.bryggers_dor', name: 'Dør', s: 'unlocked', confirm: true },
    SW('anova_lamp', 'Anova Precision Oven Lamp'), SW('torretumbler', 'Tørretumbler', 'on', true), SW('vaskemaskine', 'Vaskemaskine', 'on', true), ...SC('bry', ['Vask', 'Nat', 'Dæmpet', 'Klar', 'Arbejde'])] },
  { id: 'garagen', name: 'Garagen', entities: [L('garage_arbejdsbord', 'Garage Arbejdsbord'), L('garage_pc_lys', 'Garage PC'), L('garagen', 'Garagen'),
    { id: 'lock.garagedoren', name: 'Garagedøren', s: 'locked', confirm: true }, SW('garage_arbejdsbord_stik', 'Garage Arbejdsbord'), SW('bambulab_ams', 'Bambulab AMS', 'on'),
    SW('bambulab_p1s', 'Bambulab P1S printer', 'on', true), SW('pc', 'Kontor PC', 'on', true), SW('kontor_bord', 'Kontor PC Bord'),
    SW('koleskab_garagen', 'Køleskabet Garagen', 'on', true), SW('kompressor', 'Kompressor'), SW('udsugning_laser', 'Udsugning laser'),
    SW('qlima_garagen', 'Qlima Garagen', 'on'), SW('defekt_stik', 'Defekt stik (tidl. udsugning)', 'unavailable'),
    { id: 'vacuum.robot', name: 'Robot', s: 'docked' }, ...SC('gar', ['Arbejde', 'Print', 'Nat', 'Fuld', 'Dæmpet', 'Laser', 'Værksted', 'Sluk'])] },
  { id: 'udelys', name: 'Indgang/fordør', entities: [L('indgang', 'Indgang'), L('indgang_lys', 'Indgang lys'), SW('julekaede_braendeskur', 'Julekæde brændeskur'),
    SW('julekaede_legehuset', 'Julekæde legehuset'), L('udelys_ved_carport', 'udelys ved carport', 'on', null, false), { id: 'lock.hoveddoren', name: 'Hoveddøren', s: 'locked', confirm: true },
    ...SC('ind', ['Velkommen', 'Nat', 'Jul', 'Fest'])] },
  { id: 'kontor', name: 'Kontor', entities: [L('kontor', 'Kontor'), L('kontor_bord', 'Skrivebord'), L('kontor_reol', 'Reol', 'unavailable'), SW('kontor_skaerme', 'Skærme'),
    SW('kontor_printer', 'Printer'), { id: 'cover.kontor_rullegardin', name: 'Rullegardin', s: 'open', pos: 100 }, ...SC('kon', ['Arbejde', 'Møde', 'Fokus', 'Aften', 'Video', 'Læs', 'Sluk'])] },
  { id: 'kokkenet', name: 'Køkkenet', entities: [L('kokken', 'Køkken'), L('kokken_o', 'Køkkenø'), L('kokken_skabe', 'Under skabe'), SW('kaffemaskine', 'Kaffemaskine'),
    SW('opvaskemaskine', 'Opvaskemaskine', 'off', true), SW('fryser', 'Fryser', 'on', true), ...SC('kok', ['Madlavning', 'Morgen', 'Aften', 'Nat', 'Hygge', 'Fuld'])] },
  { id: 'lille_wc', name: 'Lille Wc', entities: [L('lille_wc', 'lille wc'), ...SC('wc', ['Nat', 'Dag'])] },
  { id: 'carl', name: 'Carl', entities: [L('carl', 'Carl'), L('loft_1', 'Loft 1'), L('loft_2', 'Loft 2'), SW('playstation', 'Playstation', 'on'), ...SC('mad', ['Gaming', 'Lektier', 'Nat', 'Film', 'Disco', 'Læs'])] },
  { id: 'mellemgang', name: 'Mellemgang', entities: [L('mellemgang', 'Mellemgang'), ...SC('mel', ['Nat', 'Dag', 'Dæmpet', 'Gæster', 'Jul'])] },
  { id: 'sovevaerelse', name: 'Soveværelse', entities: [{ id: 'fan.blaeser', name: 'Blæser', s: 'off' }, L('mr_p', 'Mr. P'), ...SC('sov', ['Godnat', 'Læs', 'Morgen', 'Vågn op', 'Romantik', 'Nat', 'Dæmpet', 'Klar'])] },
  { id: 'spisestue', name: 'Spisestue', entities: [{ ...L('gang', 'Gang', 'on', 90), ct: [2200, 6500], k: 3000 }, L('lille_pantella', 'Lille pantella', 'on', 90), L('spisebord', 'Spisebord', 'on', 90),
    L('spisestue', 'Spisestue', 'on', 90), L('n_bord', 'N bord', 'on', 90), ...SC('spi', ['Middag'])] },
  { id: 'stue', name: 'Stue', entities: [{ id: 'switch.braendeovnen', name: 'Brændeovnen', s: 'off' }, L('midt_stuen', 'Midt stuen'), { ...L('sofa_stuen', 'Sofa Stuen'), ct: [2200, 6500], col: true }, L('spot_stue', 'Spot stue'),
    L('stor_pantella', 'Stor Pantella'), L('stue', 'Stue'), L('stue_midt', 'Midt'), L('n_midt_3', 'N midt 3 lamper'), ...SC('stue', STUE_SC)] },
  { id: 'teknikrum', name: 'Teknikrum', entities: [SW('qlima_kokken', 'Qlima Køkken', 'on'), SW('qlima_stuen', 'Qlima Stuen', 'on')] },
  { id: 'terrassen', name: 'Terrassen', entities: [L('terrasse_aflang', 'Terrasse filament aflang', 'off', null, false), L('terrasse_stor_rund', 'Terrasse filament stor rund'),
    L('terrasse_lille_rund', 'Terrasse filament lille rund'), SW('terrassevarmer', 'Terrassevarmer', 'off', true), ...SC('ter', ['Aften', 'Fest', 'Grill', 'Hygge', 'Nat', 'Sommer', 'Dæmpet', 'Fuld', 'Jul'])] },
  { id: 'udenfor', name: 'Udenfor', entities: [L('havelys', 'Havelys'), L('skur', 'Skur'), SW('springvand', 'Springvand', 'unavailable'), SW('pumpe', 'Pumpe'), ...SC('ude', ['Aften', 'Nat'])] },
  { id: 'dina', name: 'Dina', entities: [L('dina', 'Dina'), L('dina_natlampe', 'Natlampe'), SW('dina_stjernehimmel', 'Stjernehimmel'), ...SC('vig', ['Godnat', 'Leg', 'Læs', 'Morgen'])] },
  { id: 'lys_grupper', name: 'Lys grupper', entities: [L('alt_lys_badevaerelse', 'alt lys badeværelse'), L('spot_gang', 'Spot gang', 'on', 90), L('udelys_ved_bryggers', 'Udelys ved byggers', 'on'),
    L('garage_alle', 'Garage (alle pærer)'), L('garagen_alt_lys', 'Garagen alt lys'), L('alt_lys_sovevaerelse', 'alt lys soveværelse'), L('sovevaerelse_gruppe', 'Soveværelse'),
    L('alt_lys_spisestue_gang', 'alt lys spisestuen og gang', 'on', 90), L('spots_spisestue', 'Spots spisestue', 'on', 90), L('alle_lamper_stuen', 'alle lamper stuen'),
    L('stuen_lys', 'Stuen lys'), L('lille_wc_gruppe', 'Lille Wc'), L('alt_udelys', 'Alt udelys', 'on'), L('alt_lys', 'Alt lys i huset', 'on')] },
] }] };
// Varme data (GET /api/x/heat) – what Styring reads: room temperatures, the thermostats (target −/+, off) and the ventilation
const T = { 'Badeværelse': 23.7, 'Garagen': 20.4, 'Kontor': 22.6, 'Carl': 22, 'Spisestue': 22.6, 'Stue': 22.4, 'Soveværelse': 19.8, 'Dina': 21.3, 'Køkkenet': 22.1 };
const climate = Object.fromEntries(Object.entries(T).map(([n, v], i) => [`climate.r${i}`, { area: n, name: `${n} termostat`, cur: v, target: i % 3 ? 21 : 22, s: i === 6 ? 'off' : 'heat', action: i % 4 === 0 ? 'heating' : 'idle', modes: ['heat', 'off'], step: 0.5, min: 5, max: 30 }]));
const DUR = ['Slukket', '15 minutter', '30 minutter', '1 time', '2 timer'];
export const HEAT = {
  cfg: { rooms: Object.keys(climate), floors: [], vent: { level: 'select.hch5_niveau', mode: 'select.hch5_tilstand', fireplace: 'select.hch5_pejs', bonfire: 'select.hch5_bal' } },
  states: { ...climate,
    'select.hch5_niveau': { s: '2', name: 'Niveau', options: ['OFF', '1', '2', '3', '4'] },
    'select.hch5_tilstand': { s: 'manual', name: 'Tilstand', options: ['manual', 'auto'] },
    'select.hch5_pejs': { s: 'Slukket', name: 'Pejs', options: DUR },
    'select.hch5_bal': { s: 'Slukket', name: 'Bål', options: DUR } },
  hours: null,
};
// not in Styring (other domains) – Forlad huset's template reads them from the fake HA
export const EXTRA = [
  { id: 'cover.garageport', name: 'Garageport', s: 'open', area: 'garagen', dc: 'garage' },
  { id: 'media_player.stue_tv', name: 'Stue TV', s: 'on', area: 'stue', dc: 'tv' },
  { id: 'binary_sensor.terrassedor', name: 'Terrassedør', s: 'on', area: 'terrassen', dc: 'door' },
];
