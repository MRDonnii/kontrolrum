# Kontrolrum Musik — overlevering til Claude

> **Opdateret i 1.99.0 (Claude AI på Kiosk):** Timeren `kontrolrum-music-release.timer` og `tools/release-music-card.sh` /
> `tools/music-card-newer.sh` er **erstattet af updateren** og fjernet fra repoet. Serveren henter nu selv musikkortet fra
> Smart Home Cards' udgivelser, men kun når en administrator trykker **Opdatér** under *Indstillinger → Om → Opdateringer*,
> og aldrig en ældre version end den, der kører (se README, "Opdateringer"). Kopien i `public/vendor/` er reserven.
> Afsnittet "Udgivelse og fejlsøgning" nedenfor beskriver den gamle ordning.
>
> **Opdateret i 1.101.0:** Kortet hentes ikke længere fra GitHub. Det følger med Kontrolrum (kopien i `public/vendor/`,
> lagt ind med `tools/sync-music-card.sh` før en udgivelse) og opdateres kun sammen med Kontrolrum. Se README,
> "Musikkortet følger med Kontrolrum".

**19. november 2026 · Codex på Windows og Kiosk.** Kontrolrum **1.98.6** er pushet, tagget og udrullet på Tower. Den indeholder musikkort **0.1.5** fra Smart Home Cards **0.5.274**.

## Det er lavet

- Kunstnernavnene under nummeret kan åbnes enkeltvis i afspilleren og i tracklister. Et klik på en kunstner i en playliste åbner kunstnersiden. Kunstnernavne uden et Music Assistant-id vises som tekst.
- Tracklister har en fast ▶-knap, der skifter til pause for det aktive nummer. I en playliste starter det valgte nummer først. De næste numre tilføjes i rækkefølge i portioner på højst otte (op til 99 efterfølgende numre). Ved en ny afspilning stopper kortet med at sende flere portioner fra det tidligere valg.
- Ved brugerens timeout viste Music Assistant-loggen, at `player_queues/play_media` brugte over 60 sekunder på at slå numre op. Kontrolrums grænse var 30 sekunder og er nu 75 sekunder for dette kald. Kontrolrum logger fremtidige timeouts med kommandonavn og ventetid. Ved fejl under tilføjelse til køen viser kortet en særskilt besked.

## Her ligger koden

- **Kilde til selve kortet:** `MRDonnii/ha-smart-home-cards`, tag `v0.5.274`, commit `7e8393c`. Ret `src/cards/ha-music-card/views.js`, `styles.js` og `ha-music-card.js`. Playlistetestene ligger i `tests/music-card.test.mjs`. Projektkopien er `K:/Smart-Home-Cards/kilde/`.
- **Kopi i Kontrolrum:** `public/vendor/ha-music-card/` og `public/vendor/shared/keep-scroll.js`. `public/music.js` importerer kortet og giver det en Home Assistant-kompatibel grænseflade. Ret kortets kilde i Smart Home Cards og udgiv den der; Kontrolrum viser så "ny version klar" under Indstillinger → Om → Opdateringer.
- **Direkte forbindelse:** `server/massbridge.js` sender afspilningskaldet og sætter ventetiden. `server/mass.js` håndterer WebSocket-svar og logger timeouts. Ændringen er i commit `51413b5` og med i Kontrolrum `v1.98.6` (`06772c5`). Kontrolrums projektkopi er `K:/Kontrolrum/kilde/`.

## Udgivelse og fejlsøgning (før 1.99.0 – timeren er fjernet)

- Smart Home Cards bruger sit eksisterende GitHub-releasejob. På Kiosk tjekker `kontrolrum-music-release.timer` hver 15. minut efter den seneste færdige udgivelse. `tools/release-music-card.sh` sammenligner kortkoden, kører `tools/sync-music-card.sh` ved ændringer, tester, hæver Kontrolrums patchversion og kalder `tools/deploy.sh --local`. Timeren er aktiv og har udrullet 1.98.5 og 1.98.6. Enhederne ligger i `tools/systemd/`, og det separate checkout på Kiosk er `~/.local/share/kontrolrum-music-release`.
- Kontrolrum Desktop viser serverens kort efter genindlæsning. Kontroller serverversionen via `GET /healthz`. Kør `journalctl --user -u kontrolrum-music-release.service` på Kiosk for releasefejl. Ved nye timeouts sammenhold tidspunktet og kommandonavnet fra `docker logs Kontrolrum` med `docker logs music-assistant` på Tower.
- Verificeret: Smart Home Cards' fulde tests bestod i GitHub Actions. Kiosk kørte 21 musiktests uden fejl. `/healthz` viste `1.98.6`, og den kørende container indeholdt både knappen og den nye timeout. Afspilning på en fysisk højttaler blev ikke testet efter udrulningen.
