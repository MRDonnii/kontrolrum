# Tredjepartsfiler i Kontrolrum

Kontrolrums egen kode er under PolyForm Noncommercial 1.0.0 (se [LICENSE](LICENSE)). Følgende filer kommer fra andre
projekter og beholder deres egen licens og ophavsret.

## Skrifttyper (`public/fonts/`)

| Fil | Projekt | Licens |
|---|---|---|
| `Inter-Variable.woff2` | [Inter](https://rsms.me/inter/) – Copyright (c) 2016 The Inter Project Authors | SIL Open Font License 1.1 |
| `InstrumentSerif-Regular.woff2`, `InstrumentSerif-Italic.woff2` | [Instrument Serif](https://github.com/Instrument/instrument-serif) – Copyright 2022 The Instrument Serif Project Authors | SIL Open Font License 1.1 |

OFL-teksten: <https://openfontlicense.org/open-font-license-official-text/>.

## Ikoner

- **Material Design Icons** (`public/ny/js/rum-icons.js`, `public/vendor/ha-music-card/icons.js`): stier fra
  [@mdi/js](https://github.com/Templarian/MaterialDesign-JS) – Copyright (c) Pictogrammers, Apache License 2.0.
- **Logoer for tjenester** (`public/icons/*.svg`, `*.png`): logoerne for Plex, Sonarr, Radarr, Jellyfin, Home
  Assistant, Unraid, Cloudflare, GitHub osv. tilhører de respektive projekter og firmaer (varemærker) og bruges kun til at
  vise, hvilken tjeneste et kort er. De fleste svarer til samlingen
  [dashboard-icons](https://github.com/homarr-labs/dashboard-icons); `plex.svg` er fra
  [SuperTinyIcons](https://github.com/edent/SuperTinyIcons) (MIT). Fleetdeck, Spamfilter, Kiosk Warden og
  WinStyring er ophavsmandens egne projekter. Kilden til de enkelte logoer er ikke noteret i historikken – se efter før
  offentliggørelse.

## Indlejret kode (`public/vendor/`)

- `ha-music-card/`, `shared/keep-scroll.js` og `charge-timeline.js` er kopier fra ophavsmandens eget projekt
  Smart Home Cards (samme ophavsmand og licens som Kontrolrum).

## Docker-image

Imaget bygges på `node:22-alpine` (Node.js: MIT; Alpine Linux-pakker: hver sin licens). Det følger ikke med i repoet.
