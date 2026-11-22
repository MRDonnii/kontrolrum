# Kontrolrum

Ét overblik over alle tjenester, servere og Home Assistant.
Kører som Docker-container på en Unraid-server, fx **http://192.168.1.10:8470/**

Bygget af Claude AI, 2026-10-08.

## Kom i gang (ny installation)

Programmet indeholder ingen adresser, navne eller data fra et bestemt hjem. Alt sættes op i browseren og gemmes kun i
datamappen (`/data` i containeren).

1. **Start containeren.** Unraid: brug skabelonen `unraid/kontrolrum.xml` (bridge-netværk, image
   `ghcr.io/mrdonnii/kontrolrum:latest`). Anden Docker-vært: kopiér `docker-compose.example.yml` til
   `docker-compose.yml` og kør `docker compose up -d`. Uden Docker: `DATA_DIR=./data node server/index.js` (Node 22+).
2. **Åbn** `http://<serverens-ip>:8470` og **opret administratoren**. Den første opsætning åbner af sig selv
   (Indstillinger › System › Installation): husets navn, serverens navn og adressen på Home Assistant.
3. **Home Assistant** (Indstillinger › Hjemmet › Home Assistant): *Log ind med Home Assistant* eller indsæt et
   long-lived token. Kontrolrum virker også uden HA – så vises kun tjenester og status.
4. **Tjenester** (Indstillinger › Tjenester): *Tilføj tjeneste* med navn og adresse; vælg bagefter login (fx
   HTTP Basic, Sonarr/Radarr, Overseerr, eller SSO-nøgle til Fleetdeck, Spamfilter, Kiosk Warden og Dantherm),
   API-nøgler, topmenu og gruppe. Grupper oprettes, omdøbes og fjernes under Tjenester › Grupper.
5. **Hjemmet**: Overblik (vejr, alarm, kalendere, Vejr-siden), Kameraer (UniFi Protect findes af sig selv, andre
   HA-kameraer vælges), Energi og elpris, Bil og opladning, Rum og styring, Musik (Music Assistant og personer).
6. **Personer og adgang**: brugere med roller og rettigheder, enheder og API-nøgler til programmer.
7. **System**: Advarsler, Opdateringer (kanal Stabil/Beta), Installation og Avanceret
   (målinger, Sundhed, Backup-regler, Cloudflare, widget-adresser).

Opdateringer: Kontrolrum ser selv efter nye udgaver på GitHub (offentlige udgaver kræver ingen token). Selve
udskiftningen af containeren laves af værtshjælperen `unraid/update-runner.sh` på Unraid; på andre værter hentes en ny
version med `docker compose pull && docker compose up -d`.

Nogle få, sjældne ting redigeres stadig som JSON under *Avanceret* på den enkelte side (fx energigrupper, betingelser
pr. kamera, elpriskortets opsætning, varmens forbrugs- og ventilationsfelter og en tjenestes HA-kort/adapter-indstillinger).

## Hvad den gør

- **Katalog** over tjenester i grupper, med ikon, link, status og svartid (sparkline) for hver.
- **Overvågning pr. tjeneste** (Indstillinger › Tjenester › Visning, chippen "Overvåges ikke"): slukkede/ubrugte tjenester kan stå som links uden måling og advarsler.
- **Kalender** ved uret: aftaler fra HA-kalendere for de næste dage (Indstillinger › Hjemmet › Overblik).
- **Statusmåling** hvert minut fra serveren, eller fra browseren for værter serveren ikke kan nå
  (macvlan-IP'er som AdGuard 192.168.1.15, nginx 192.168.1.27 og AdGuard Buddy 192.168.1.16, som Unraid-værten isolerer).
- **API-adaptere** henter nøgletal: Sonarr, Radarr, Plex, Tautulli, Jellyfin, Overseerr/Jellyseerr, Ombi,
  Glances, Ollama, go2rtc, Immich, AdGuard, OctoPrint, Music Assistant, Spamfilter, fjern-HA og en generisk JSON-adapter.
- **Home Assistant live** over websocket (`subscribe_entities`, kun de entiteter siden bruger):
  Unraid (CPU, RAM, diske, containere, VM'er), UniFi, AdGuard, Uptime Kuma, personer, alarm, elpris, bil.
- **Bil og opladning** (mens kablet er i): EV Ledgers ladeplan som tidslinje med pauser (hold musen over eller tryk for
  tider og priser), planen i ord, et batteri der fyldes, og "Lad kun til X %" / "Lad til Y %" når EV Ledger spørger.
  Skift mellem Billigst, Lad nu og Pause samt "Følg planen" og "Lad til målet". Alt går gennem EV Ledger (planens
  select og vent-kontakten), aldrig bilens egen ladekontakt, og hver ændring kræver et ekstra tryk. Tidslinjen er den
  samme som Tesla-kortene i Smart Home Cards (`public/vendor/charge-timeline.js`, opdateres med
  `tools/sync-charge-timeline.sh`).
- **Musik** (1.30.0, Music Assistant via HA's `music_assistant`): "Musik" i navigationen (og fanebjælken på telefonen)
  åbner musikafspilleren `#k=music` – præcis samme kort som `ha-music-card` i Home Assistant (Smart Home Cards):
  sidebjælke, hjem med hilsen/genveje/hylder, søgning, bibliotek, album-/playliste-/kunstnersider, afspillerbjælke,
  kø og højttalere (gruppering), mobillayout og afspiller i fuld skærm. Kortet **følger med Kontrolrum** (1.101.0): det
  serveres altid fra kopien i `public/vendor/ha-music-card` (+ `public/vendor/shared/keep-scroll.js`) og opdateres kun, når
  Kontrolrum selv opdateres (se "Musikkortet følger med Kontrolrum" nedenfor).
  `public/music.js` giver kortet et lille `hass`-objekt: tilstandene kommer fra Kontrolrums egen HA-strøm, billeder
  fra HA går via `/api/ha/image`, og alle kald går til `POST /api/music/ws`, som tjekker hver besked mod en
  tilladelsesliste (`server/music.js`: kun brugerens MA-afspillere og deres "favorite current song"-knapper, kun de
  tjenester og Music Assistant-kommandoer kortet bruger, egne config entries) og sender den videre med serverens
  HA-login. Læsning kræver Hjem-panelet, ændringer retten til at styre. "Afspiller nu" på forsiden har stadig
  afspil/pause og næste (`/api/music/control`), og et tryk på et MA-kort åbner afspilleren med den højttaler valgt.
- **Musik pr. person** (1.100.0, kræver den direkte forbindelse til Music Assistant): hver i familien kan have sin egen
  Music Assistant-bruger med et langtids-token. Administratorer opretter personerne under *Indstillinger › Hjemmet › Musik* (navn,
  evt. Kontrolrum-bruger der starter som personen, token – tjekkes mod Music Assistant før det gemmes; tom + Gem fjerner).
  Personerne ligger i `settings.music.people`, tokenerne kun i `secrets.json` (`_massPeople`) og sendes aldrig til en browser.
  Over musikkortet vælges person (pr. enhed, `localStorage`), og valget sendes med hvert kald. `server/masspeople.js` åbner
  personens egen forbindelse ved første brug (lukkes efter 10 min uden brug); alt i `music_assistant.*` og `mass_queue.*`
  (bibliotek, søgning, anbefalinger, favoritter, afspil, kø) går som personen, mens `media_player.*` (afspil/pause,
  lydstyrke, tænd/sluk, gruppering) bliver på serverens egen forbindelse. Hver person har sit eget lager af gemte svar
  (`MassLibrary`, kun i hukommelsen), så ingen får en andens bibliotek fra lageret. "Fælles" er serverens egen bruger.
- **Handlinger**: start/stop Unraid-containere og VM'er via HA (kun entiteter i `ha.actionPatterns`).
- **Redigering** i browseren: tilføj, ret og slet tjenester og grupper, og læg API-nøgler ind.
- **Automatisk login** – to slags: login-sider (Sonarr/Radarr/Lidarr/Prowlarr, Tautulli, Overseerr/Jellyseerr, Spamfilter) hvor
  Kontrolrum selv logger ind og holder sessions-cookien på serveren (logger ind igen når den udløber), og HTTP Basic
  (fx ruTorrent og Pink Browser): brugernavn/adgangskode gemmes på serveren, og
  "Åbn" går via Kontrolrum på en egen port (8480–8519, `PROXY_PORTS`), som sætter login på hvert kald, også websockets.
  Uden ledig port bruges `/open/<id>/` med omskrivning af stier. Virker kun fra private IP'er.
  Et login der fejler, prøves først igen efter 30 sekunder (så appen ikke spærrer for mange forsøg).
- **I navigationen** (feltet `navLink`, "Vis i navigationen" i redigeringen): en tjeneste med automatisk login kan
  få sin egen linje i navigationen (ikon + navn, under "Musik"), som åbner hele siden logget ind i en ny fane – det
  samme som "Åbn med login". Linjen vises kun for brugere, der må se tjenesten og bruge automatisk login (samme regel
  som auto-login-portene, afgjort på serveren).
- **Inde i Kontrolrum** (feltet `embed`, "Vis inde i Kontrolrum" i redigeringen): linjen i navigationen og kortet
  viser appen logget ind *inde i* Kontrolrum (værktøjslinje + hele siden i en iframe) i stedet for en ny fane. Se
  afsnittet "Vis inde i Kontrolrum".
- **Spamfilter** (ejerens IMAP-spamfilter på Unraid-serveren, adapter `spamfilter`): "Spamfilter" i navigationen og kortet
  viser hele Spamfilteret, allerede logget ind, inde i Kontrolrum via sin egen auto-login-port. Se afsnittene nedenfor.

## Mobil og tablet (1.23.0)

Ejerens ønske: Kontrolrum skal også virke på telefon og tablet (familien bruger iPhones og iPads). Under 1280 px har
Kontrolrum sin egen opsætning. Fra 1280 px (vægskærm, skrivebord og computer) er alt som før: sidepanel, ikonskinne
med `[` og overblik.

- **Telefon (under 600 px)**:
  - En slank topbjælke med navn, HA-status, søg, konto og indstillinger. Søg åbner et søgefelt under bjælken.
  - En **fanebjælke i bunden**: Overblik, Musik, apps fra navigationen (fx Spamfilter, højst to), Problemer når der
    er plads, og **Menu**. Menu åbner hele navigationen som et panel med alle kategorier, Elpris/Musik/HA, konto,
    tema og indstillinger.
  - Overblikket står i denne rækkefølge: ur og status (én række man kan skubbe), advarsler, **Favoritter** (kompakte
    rækker), bil og afspiller nu, og til sidst nøgletallene.
  - Vejr, aftaler og kamera ligger i en række man swiper vandret, med snap. Det næste kort kan ses i kanten.
  - Vinduer (Musik, Kalender, Kameraer, Elpris, Indstillinger) og detaljepanelet fylder hele skærmen.
- **Tablet og telefon på tværs (600–1279 px)**:
  - En **skinne til venstre** med ikon og navn på hver plads. Menuknappen øverst viser hele navigationen over siden
    uden at skubbe indholdet.
  - En topbjælke med søgefelt, Elpris og HA-status.
  - Overblikket har ur | vejr og aftaler | kamera i to kolonner. Kortene står i to kolonner op til 1023 px.
  - På lave skærme (telefon på tværs) ruller topbjælken med siden væk, og skinnen ruller samlet. Vinduerne fylder
    hele skærmen.
- **Berøring**:
  - Knapper er mindst 44 px, og indtastningsfelter mindst 16 px, så iOS ikke zoomer.
  - Forklaringer, der før kun viste sig ved mus over (bilens tal, elprisens timer, batteriet), vises med et tryk.
  - På et kort åbner et tryk tjenesten som før. Et tryk på kortets nederste linje (historik, "Detaljer") åbner
    detaljerne, så et tryk der lige rammer ved siden af "Detaljer", ikke forlader Kontrolrum.
  - Indstillingernes faner står i én række, man kan skubbe.
- **Sikre kanter** (notch, Dynamic Island, hjem-streg): topbjælken, skinnen, fanebjælken, vinduer, detaljepanelet og
  beskeder holder sig inden for `env(safe-area-inset-*)`. Højder bruger `dvh`, så Safaris værktøjslinje ikke dækker.
- **Hjemmeskærm (PWA)**:
  - I Safari: Del → "Føj til hjemmeskærm". Appen åbner uden browserlinjer.
  - Ikonerne er lavet ud fra `favicon.svg`: `apple-touch-icon.png` (180 px), `icon-192.png`, `icon-512.png` og
    `icon-maskable-512.png` (Android).
  - Alle henvisninger til ikonerne har `?v=N` (HTML, manifesterne, `offline.html` og `app.js`). Hæv tallet overalt,
    når ikonet skiftes: så henter browsere, service workeren og installerede apps det nye i stedet for deres kopi.
  - `manifest.webmanifest` har `id`/`scope`, og `theme-color` følger det valgte tema.
- **Vis inde i Kontrolrum** (Spamfilter) fylder hele skærmen med "Tilbage" under 1280 px. Iframen får resten af
  højden.
- **Afprøvning**: `node tools/responsive-check.mjs --browser=chromium` (og `--browser=webkit`). Skriptet starter en
  lokal Kontrolrum med startkataloget (uden målinger og adaptere) og det falske Spamfilter. Det tjekker ved 12 størrelser
  fra 390×844 til 1920×1080:
  - ingen vandret rulning
  - at hver plads i navigationen kan nås med synlige knapper på mindst 44 px og åbner
  - søgning, indstillinger, konto og detaljepanel
  - felter på mindst 16 px
  - at appen fylder skærmen

  `--base=<url> --cookie=kr_session=…` kører tjekket mod en Kontrolrum, der allerede kører (fx med et falsk HA).
  Kontakter aldrig 10.0.0.x.

## Opdateringer (1.24.0)

Siden **Opdateringer** (kun administratorer; i menuen under *Opmærksomhed*, på telefonen som fanen *Opdater*, og fra
advarslen på forsiden) viser alt, Home Assistant kan opdatere – også Unraid-containerne, som HA kender via
Unraid-integrationen. Listen kommer fra HA's `update.*`-entiteter (en `render_template`-abonnement, så den er live).

- **Opdater** ud for hver ting, og **Opdater alt** for de rutinemæssige: HACS, apps i HA, Unraid-containere,
  Supervisor og til sidst Home Assistant Core (med backup). Alt installeres med `update.install`, én ad gangen,
  af serveren (`server/updates.js`) – siden kan lukkes imens, og den viser fremgang, fejl og "Stop efter denne".
- Firmware til enheder (låse, termostater, bilen …) og Home Assistant OS opdateres kun enkeltvis.
- Core genstarter HA under opdateringen: køen venter, til forbindelsen er tilbage, og tjekker versionen.
- Efter opdaterede HACS-integrationer tilbydes **Genstart Home Assistant**.
- Spamfilter og Kontrolrum bygges lokalt og opdateres aldrig herfra (`settings.updates.manual`, regex på entity id).
- Opdateringer uden *install*-funktion (kun udgivelsesnoter) vises med et link, men uden knap.

## Sundhed og Familie-HA (1.27.0)

Kun for administratorer. Begge sider læser kun og sender ingen beskeder til telefonen; rødt (og nyt gult) kommer i Hændelser, og menuen viser antallet af røde/gule.

- **Sundhed** (`server/health.js`, hvert 2. min): integrationsvagterne (Zaptec, Tesla Fleet, Tesla Custom), Cloudflare-vagten, termostatvagten, batterivagten, dataproblemer (Rumenergioptimering + DMI), HCH5 Pi, Kiosk Warden, backup-jobbenes statusfiler (Kopia → fjernlager, kontrol + prøve-gendannelse, kiosk-spejl, HA, MariaDB-dump), Unraid (array, diske, ZFS-scrub) og MariaDB-recorderen (`recorder/info`). Hver række linker til, hvor det rettes. Entity-navne kan overstyres i `settings.health.entities`.
- **Unraid-snapshot**: scrub og SMART-selvtest kender HA ikke. `unraid/kontrolrum-health.sh` (kun læsning) skriver `/mnt/user/backup/.unraid-health.json` – installeres på Unraid som `/boot/config/custom/kontrolrum/health.sh` med cron-filen `/boot/config/plugins/dynamix/kontrolrum-health.cron` (`23 * * * * bash /boot/config/custom/kontrolrum/health.sh >/dev/null 2>&1`) og `update_cron`. Uden den står scrub som "ukendt".
- **Familie-HA** (`server/familyha.js`, hvert 10. min, loggen hvert 30.): pr. HA online/svartid, Core/OS/Supervisor, ventende `update.*`, seneste backup, offline enheder (alle entities døde; slukkede medieafspillere tælles for sig), reparationer og nye fejl i loggen siden "Markér som set". En kort WebSocket-session + én skabelon pr. tjek. HA'erne står i `settings.familyHa.items`; tokens ligger i `secrets.json` (`_familyHa`) og sættes på siden ("Nyt token") eller én gang via `data/family-tokens.json` (`{"erik": "…"}`), som læses og slettes ved start. Tokens sendes aldrig til browseren.

## Cloudflare på Sundhed (1.28.0)

Erstatter Cloudflares egen mail ("Tunnel health alert", slået fra). `server/cloudflare.js` læser hvert 5. min med et **læse-token** (Cloudflare Tunnel, Account Settings, Zone, Analytics og Health Checks Read) og lægger gruppen **Cloudflare** på Sundhed:

- **Én række pr. tunnel**: grøn = healthy med mindst 4 aktive forbindelser, gul = degraded eller færre forbindelser, rød = down/inactive. Detaljen viser datacentre, cloudflared-version og tunnelens værter (fra dens ingress); linket går til tunnelen i Cloudflare.
- **Zoner og fejlrate**: zonerne skal være `active` (ellers rød), 5xx-andelen sidste time pr. zone fra GraphQL (`httpRequestsAdaptiveGroups`, virker på Free-planen; gul fra 5 %, rød fra 25 %, først med mindst 20 fejl) med de værste værter i detaljen, og health checks hvis der findes nogen. Kan Cloudflare ikke læses (token afvist, netværk), bliver denne række gul "kan ikke læse Cloudflare", og tunnelrækkerne står som ukendte med det sidst sete.
- **Hold-tid**: en ikke-grøn tilstand tæller først, når den er set i to tjek over mindst 5 min; indtil da står rækken grøn med "blink: …". Rødt og nyt gult går som de øvrige vagter til Hændelser og menuens tal, og "grøn igen" kommer, når det er ok. Ingen beskeder til telefonen.
- **Indstillinger** (*Indstillinger › System › Avanceret › Cloudflare*, `settings.cloudflare`): `ignore` (tunnelnavne/-id'er der ikke vises; standard `[]`, og deres værter tælles heller ikke med i fejlraten), `ignoreHosts`, `minConnections`, `holdMin`/`holdPolls`, `pollMin` og `errorRate` (`warnPct`, `critPct`, `minErrors`).
- **Token**: ligger kun i `secrets.json` (`_cloudflare`) og sendes aldrig til browseren. Det afleveres én gang som `data/cloudflare.json` (`{"accountId": "…", "token": "…"}`, mode 600, ejer 99:100), som læses og slettes ved start. Containeren skal kunne nå `api.cloudflare.com`.

## Spamfilter

- **Tjeneste**: `url` og `apiUrl` = `http://192.168.1.10:18080/`, `adapter: "spamfilter"`, `navLink: true`,
  `embed: true` (fra 1.22.0), ikon `spamfilter.png`. Login (`loginUser`/`loginPass`) og `haToken` ligger kun i `secrets.json`.
- **Login**: Kontrolrum henter `/login` (CSRF-token + cookie), poster brugernavn, adgangskode og "Husk mig" og beholder
  `spamfilter_session`. Brug en Spamfilter-bruger *uden* to-trins-login – ellers står der "Spamfilter-brugeren kræver
  to-trins-login – brug en bruger uden". Brugeren skal ikke være administrator, kun se det man vil se i Kontrolrum.
- **SSO-nøgle** (1.70.0, Spamfilter 2.9+): med `ssoSecret` (Automatisk login → SSO-nøgle) logger Kontrolrum ind uden
  adgangskode: en signeret engangspåstand (`POST /login/kontrolrum`, `aud: "spamfilter"`, samme format som FleetDeck)
  i stedet for login-formularen. Sessionen virker også, når Kontrolrum åbnes gennem tunnellen for en *Kun lokalt*-bruger,
  fordi Spamfilteret binder den til Kontrolrums IP. Svarer Spamfilteret 404 (forkert IP eller ældre version), bruges
  adgangskoden, hvis den er gemt. "Fjern login" fjerner også SSO-nøglen. Se `docs/sso-oversigt.md`.
- **Sessionen** fornyes af Spamfilteret mens man bruger det; proxyen gemmer altid den nyeste cookie (men kun svar på
  den session den selv har, så et gammelt svar ikke overskriver et nyt login). Udløber sessionen, eller trykker man
  "Log ud" i Spamfilteret, logger Kontrolrum stille ind igen: en omdirigering til `/login`, 401 eller selve
  login-siden udløser ét nyt login og samme kald igen.
- **Cookien bliver på serveren**: `spamfilter_session` sendes aldrig videre til browseren (heller ikke når "Log ud"
  sletter den), og browserens egen `spamfilter_session` sendes aldrig til Spamfilteret. Spamfilteret kører på samme
  vært som Kontrolrum, og cookies skelner ikke mellem porte. En kopi i browseren ville derfor give direkte adgang til
  `:18080` uden om Kontrolrums rettigheder og overskrive ejerens eget login dér.
- **Sikkerhedsheadere**: Spamfilterets strenge Content-Security-Policy følger med på dets egen auto-login-port, også
  sandkassen på forhåndsvisningen af ugerapporten. Med `embed` erstattes kun `frame-ancestors` (Kontrolrums egne
  adresser i stedet for `'none'`), og X-Frame-Options fjernes. Uden `embed` følger begge med uændret.
- **Formularer** virker uændret: proxyen sætter `Origin`/`Referer` til Spamfilterets egen adresse (som dets
  same-origin-tjek kræver), og CSRF-tokenet følger sessionen. Statiske filer, `/sw.js` og PWA'en kører på
  auto-login-porten. En proxet apps service worker må aldrig registreres på Kontrolrums egen port.
- **Nøgletal** (adapteren): `GET /api/v1/ha` med `Authorization: Bearer <haToken>` – Spam i dag, Scannet i dag,
  Farlige i dag, Bayes (aktiv/inaktiv), en linje pr. postkasse og Spamfilterets problemer som advarsler. Nøglen er
  den samme som Home Assistant bruger (Spamfilter → Indstillinger → Home Assistant); en ny nøgle afløser den gamle.
  API'et svarer kun hjemmenetværket og giver 404 ved forkert nøgle.

## Vis inde i Kontrolrum

Ejerens ønske: Spamfilteret skal åbne *inde i* Kontrolrum, ikke skifte side.

- **Feltet `embed: true`** ("Vis inde i Kontrolrum" i redigeringen) giver også linjen i navigationen (som `navLink`).
  Linjen, kortet og "Åbn her" i detaljepanelet viser appen i Kontrolrum: en slank værktøjslinje (ikon + navn,
  "Genindlæs", "Åbn i ny fane", "Luk") over hele appen i en iframe. På telefonen fylder den hele skærmen inden for
  de sikre kanter, med "Tilbage" øverst til venstre. Ctrl/⌘-klik på linjen åbner den i en ny Kontrolrum-fane.
- **Link**: `#app/<id>` (fx `http://kontrolrum.local/#app/spamfilter`). Genindlæsning åbner appen igen, og browserens
  "tilbage" går først tilbage inde i appen og derefter ud af den. "Luk"/"Tilbage" springer forbi appens egne sider
  tilbage til siden nedenunder, så browserens "tilbage" bagefter virker som før (har man selv brugt browserens
  tilbage/frem inde i appen, eller har appen genindlæst sig selv, sættes adressen blot til siden nedenunder). At søge
  i sidepanelet lukker appen. "Genindlæs" starter appen forfra fra dens forside uden et ekstra trin i historikken
  (Kontrolrum kan ikke læse adressen inde i en anden oprindelse).
- **Rettigheder** som auto-login: kun brugere, der må se tjenesten og bruge automatisk login, får `embed` fra serveren,
  og porten afviser alle andre (401/403) som før. En bruger uden ret ser hverken linjen eller panelet, heller ikke via
  et `#app/`-link.
- **Samme site**: iframen peger på appens egen auto-login-port på *den vært siden blev åbnet på*
  (`kontrolrum.local` → `http://kontrolrum.local:8488/`, `192.168.1.10:8470` → `http://192.168.1.10:8488/`). Samme vært = samme
  site, så Kontrolrums login-cookie (`kr_session`, `SameSite=Lax`, kun værten, `Path=/`) sendes med fra iframen. Cookies
  skelner ikke mellem porte, så det virker uændret på begge adresser og også på iPhone (Safari blokerer kun cookies i
  iframes fra *andre* sites). Ingen `SameSite=None`. Uden egen port (kun `/open/<id>/`) åbner tjenesten i en ny fane
  som før.
- **Indlejring**: kun for `embed`-tjenester fjerner auto-login-porten `X-Frame-Options` og sætter CSP'ens
  `frame-ancestors` til præcis Kontrolrums adresser på samme vært som kaldet: de konfigurerede adresser
  (`embed.frameOrigins` fra *Indstillinger › System › Installation*, fx `http://kontrolrum.local`, `http://192.168.1.20` + miljøvariablen `FRAME_ORIGINS`,
  kommasepareret) med samme værtsnavn, plus Kontrolrums hovedport på den vært (`http://<vært>:8470`). Fx på
  `kontrolrum.local:8488`: `frame-ancestors http://kontrolrum.local http://kontrolrum.local:8470`. Alle andre direktiver i
  appens egen CSP bevares; har appen ingen, sættes en CSP med kun `frame-ancestors`. Ukendt/ugyldig `Host`: intet ændres.
  Andre tjenester og `/open/<id>/` er uændrede. Kontrolrum selv har ingen CSP, så der skal ikke åbnes for `frame-src`.
- **Inde i appen** virker alt som i en fane: navigation, formularer (CSRF + Origin – proxyen sætter `Origin` til appens
  egen adresse), appens egne `fetch`-kald, sessionsfornyelse (cookien bliver på serveren), nyt login når sessionen
  udløber, downloads (PDF), og links med `target="_blank"` åbner i en ny fane. Kontrolrums "Log ind først"-side på
  porten har `target="_top"`, så den fører ud af iframen.
- **Produktion**: i `/mnt/user/appdata/kontrolrum/data/services.json` har `spamfilter`-tjenesten fået
  `"embed": true` (ved siden af `"navLink": true`), eller sæt flueben i "Vis inde i Kontrolrum" i redigeringen.
- **Afprøvning i browser**: `node tools/embed-check.mjs --browser=chromium` (og `--browser=webkit`) starter en lokal
  Kontrolrum og det falske Spamfilter (`X-Frame-Options: DENY`, `frame-ancestors 'none'`) og tjekker på `localhost` og
  `127.0.0.1`, at iframen viser Spamfilteret logget ind, og at alt ovenfor virker. Kræver `playwright-core`
  (`PW_CORE=<sti>`) og en Chromium/WebKit (`CHROME=`/`WEBKIT=`). Kontakter aldrig 10.0.0.x.

## Altid logget ind (1.66.0)

Ejerens ønske (2026-11-18): en app åbnet gennem Kontrolrum skal bare være logget ind. Hele oversigten pr. tjeneste (hvad
der er sømløst, hvad der ikke er og hvorfor, og forslag til FleetDeck-SSO og Spamfilter) står i
[`docs/sso-oversigt.md`](docs/sso-oversigt.md).

- **Cookies pr. app**: en apps HttpOnly-cookies hedder `kr.<id>.<navn>` i browseren (alle porte på samme vært deler
  cookies); proxyen giver appen navnet tilbage og sender aldrig en anden apps session videre. Script-cookies beholder
  navnet. `Secure` bevares over https, `SameSite=None` → `Lax` over http.
- **Nyt login**: GET/HEAD som før, og nu også kald med indhold (≤ 1 MB) efter et 401 – ikke efter en omdirigering og
  ikke appens egen login-formular. En helt ny session, der straks afvises (fx Spamfilterets "Kun lokalt" via tunnellen),
  giver ikke nye logins i 30 sekunder.
- **Holdes varm** hvert 5. minut: alle login-opskrifter (FleetDeck, Spamfilter, Servarr, Tautulli, Seerr, Dantherm,
  Kiosk Warden).
- **Nye opskrifter**: `dantherm` (HCH5-styringens JSON-login) og `warden` (Kiosk Wardens login-side). AdGuard Home bruger
  sit statuslogin som HTTP Basic. FleetDeck sender `X-Fleetdeck: 1` igen og siger med ord, når brugeren har
  totrinsbekræftelse; med feltet **SSO-nøgle** (`ssoSecret`) logger Kontrolrum ind med en signeret kortlivet påstand i
  stedet for adgangskoden (kræver `POST api/auth/kontrolrum` i FleetDeck – se docs).
- **App-bjælken** siger "Log ind én gang – huskes herefter", når Kontrolrum ikke kan logge ind for dig, og en admin ser
  "Automatisk login fejler" med grunden.

## App-tilstand (1.67.0)

Ejerens ønske (2026-11-18): skrivebordsappen (MRDonnii/kontrolrum-desktop) skal bruge hele pladsen, også når en app vises
inde i Kontrolrum. I en almindelig browser er alt som før.

- **Begge design**: den nye side (`/ny/`, standard) og den klassiske. Porteret fra den ikke-deployede 1.53.0-gren ind
  oven på 1.66.0 (2026-11-18).
- **Genkendelse** (`index.html` og `ny/index.html`, før første tegning): `window.__krDesktop`, som appens startscript sætter før sidens egne
  scripts i WebView2 (Windows), WKWebView (macOS) og WebKitGTK (Linux) – også i app 1.0.0/1.0.1 – eller cookien
  `kr_app=1` (app 1.0.2 sætter den på Kontrolrums vært). `?kr_app=1` slår tilstanden til i en browser (huskes i cookien),
  `?kr_app=0` fra. Giver `html.kr-app`. Ingen egen User-Agent: webview-biblioteket har ingen fælles funktion til det.
- **Udseende i `/ny/`** (`ny/css/overlays.css` "App mode", vinduer fra 1280 px): siden bruger hele bredden (intet
  1480 px-lærred, 24 px kant), og en indlejret app sidder under en slank bjælke på 40 px (før 56 px) med flade knapper.
  Telefon og tablet er uændrede.
- **Udseende i det klassiske design** (`styles.css` "App mode"): ingen max-bredde og mindre ydre margen; en indlejret app fylder resten af
  vinduet under en slank bjælke på 40 px (før 52/57 px) uden kant, radius eller margen, og kun appens egen rullebjælke;
  smalle vinduer får en lavere topbjælke (36 px knapper til mus). Mens en app er åben, bliver menuen til ikonbjælken
  (`autoRail` i `app.js`; brugerens eget valg i `kr-side` røres ikke, og "Vis menu" holder den åben for den app).
  "Åbn i ny fane" hedder "Eget vindue" (appen åbner Kontrolrums app-porte i et eget vindue).
- **Titel**: `document.title` følger siden ("Fleetdeck – Kontrolrum", "Hændelser – Kontrolrum") – i browserfanen og
  i appens vinduestitel.
- Rettet for alle i `/ny/`: en åben app havde en tom 10 px-stribe (sidens rullebjælke-plads) langs højre kant.
- Rettet for alle i det klassiske design: den lukkede detaljeskuffes skygge lå som et gråt bånd langs højre kant (synligt over lyse apps), og
  under 1280 px stod en tom rullebjælke-stribe på 15 px til højre for en åben app.

## Skrivebordsappen som højttaler (1.80.0)

Ejerens ønske (2026-11-18): Music Assistant skal være en del af skrivebordsappen, så Companion-appen ikke behøver at ligge ved siden af.
Skrivebordsappen (MRDonnii/kontrolrum-desktop, 1.3.0+) melder sig selv som afspiller i Music Assistant ("Kontrolrum – <maskine>") og vises
derfor på Musik-siden og i afspilleren som enhver anden højttaler.

- **`GET /api/desktop/speaker`** (kræver login og adgang til musikken): `{ url }` med Sendspin-adressen på Music Assistants maskine
  (`ws://<vært fra Music Assistant-tjenesten>:8927/sendspin`), eller `null` uden en Music Assistant-tjeneste. Appen spørger med sidens egen session.
- **Musik-siden**: Et HA-musikkort med en fast liste af højttalere kan ikke kende appernes højttalere, så de lægges efter kortets liste
  (`musicPlayers`, kendes på navnet `Kontrolrum – …`). Brugerens adgang til enheder gælder som for andre højttalere.
- Selve afspilleren ligger i appen; Kontrolrum sender ingen lyd. Tests: `test/music.test.js`, `test/desktop.test.js`.

## Skrivebordsappens opdateringer (1.68.0)

Ejerens ønske (2026-11-18): skrivebordsappen (MRDonnii/kontrolrum-desktop, 1.1.0+) skal opdatere sig selv. Kontrolrum
lægger byggene ud, så en ny app-version ikke kræver en ny Kontrolrum-version (`server/desktop.js`).

- **Mappen** `data/desktop/` (på Unraid `/mnt/user/appdata/kontrolrum/data/desktop/`): `latest.json` + de filer, den
  nævner. Fyldes af app-repoets `tools/publish-desktop.sh`. Kontrolrum læser kun `latest.json` og de filer, den nævner
  (almindelige filnavne, direkte i mappen – ingen symlinks ud af den); intet andet i datamappen, aldrig `secrets.json`.
- **`GET /desktop/latest.json`** (kræver login): version, noter og pr. platform (`windows-x64`, `macos-arm64`,
  `macos-x64`, `linux-x64`) filnavn, sha256, størrelse og en download-adresse.
- **`GET /desktop/<fil>`** med login, eller med billetten `?t=` fra `latest.json` (HMAC pr. fil med en nøgle, der kun
  lever i processen, gyldig 2 timer): appen henter med sin egen HTTP-klient og kan ikke læse sessions-cookien
  (HttpOnly) fra webvisningen. En billet åbner kun den ene fil.
- Som resten af Kontrolrum kun fra LAN/VPN (og via tunnelen, som også ellers). Tests: `test/desktop.test.js`.

### Fra GitHub (1.69.0)

Ejerens ønske (2026-11-18): "Du skal også få lagt nogle ind så den kan finde update fra github". `server/desktopsync.js`
fylder `data/desktop/` fra GitHub-udgivelserne, så `gh release create` i app-repoet er nok (appen har den inden for en time).

- **Hvornår:** 15 s efter start, så hver time, og med **Søg nu** under *Indstillinger › System › Opdateringer* (vises
  også: hvad Kontrolrum har, nyeste på GitHub, sidst/næste tjek og fejl). Ny GitHub-token eller nyt repo/kanal tjekker med det samme.
- **Hvad:** nyeste udgivelse i `settings.desktopRepo` (standard `MRDonnii/kontrolrum-desktop`) med et `vX.Y.Z`-tag, aldrig
  kladder. `settings.desktopChannel`: `beta` (standard, alt er Beta nu) tager også forhåndsudgaver, `stable` kun rigtige udgaver.
- **Kun hvis nyere** end `data/desktop/latest.json` – også én lagt op i hånden med `tools/publish-desktop.sh` (den bliver
  aldrig erstattet af en ældre fra GitHub; tjekkes igen lige før byggene flyttes på plads).
- **Hentes** med Kontrolrums GitHub-token (`secrets._github`, samme som "Mine projekter"; sendes kun til api.github.com,
  ikke videre med omdirigeringen til GitHubs filserver) via API-adressen for hver fil (`Accept: application/octet-stream`,
  virker for private repos). Først `SHA256SUMS.txt`, så byggene til `data/desktop/.github-<version>/`, hver tjekket mod
  `SHA256SUMS.txt` og den størrelse GitHub oplyser. En platform, udgivelsen ikke har, springes over (vises som "mangler").
- **Lægges ud** først når alt passer: byggene flyttes ind (rename), så `latest.json` (temp-fil + fsync + rename) til sidst –
  noter = udgivelsens tekst, `source: "github"`. Ældre `Kontrolrum-*`-filer slettes. En afbrudt hentning, forkert sha256
  eller GitHub nede/rate-limit efterlader de nuværende filer urørt. Forkert sha256: samme udgivelse hentes ikke igen hver
  time (kun med Søg nu, eller når filerne på GitHub ændres).
- **Fejl og ventetid:** ny prøve efter 5, 15, 60 min, 3 og 6 timer; ved rate-limit tidligst når GitHubs grænse nulstilles;
  mangler/afvist token: klar besked, prøver igen hver time. Tests: `test/desktopsync.test.js` (falsk GitHub over HTTP).

## Kameraerne blinker ikke (1.71.0)

Ejeren (2026-11-18): de små kameraer på Overblik "står og blinker en gang imellem og restarter". Det skete i både browser og
skrivebordsapp (ren sidelogik, ikke en webview-fejl): de små kameraer blev bygget om med `innerHTML` hvert minut (nyt
stillbillede) og ved hver aktivitet, og hver gang stoppede og genstartede alle deres live-streams, og nye `<img>` stod tomme et
øjeblik. Mens det øverste kamera skiftede mellem flere med aktivitet (Autoskift, hver 6. s), byttede et lille kamera plads med det.

- De små kameraer rettes på plads pr. kamera (`patchStills`): billede og live-video lever, så længe kameraet er med.
- Et nyt stillbillede vises først, når det er hentet og afkodet (`img.decode()`); ved en fejl bliver det gamle. Et kamera der
  havde billede, skal give to flade billeder i træk, før det tages ud, og en enkelt fejl tager det ikke ud.
- En stream der stopper (fanen skjult, go2rtc mistede kameraet, kameravinduet åbnet), lægger sit sidste billede som stillbillede
  først, så intet ændrer sig på skærmen, til den nye har sit første billede. Nyt forsøg i baggrunden: 3–30 s (små), 5–30 s (øverst).
- Det øverste kamera skifter først til et nyt kamera, når dets stillbillede er klar (aldrig tomt eller et gammelt billede).
- Ingen MSE eller ingen H.264/H.265-dekoder (fx WebKitGTK uden gst-libav): kun stillbilleder, ingen forbind/luk-løkke. Afviser
  webviewet autoplay, startes de igen ved første tryk.
- `/api/cam/<kamera>?b=<tid>` må gemmes af browseren (`max-age=300, immutable`); uden `?b=` stadig 3 s, fejl aldrig.
- `node tools/cam-flicker-check.mjs [--browser=chromium|gtk]`: falsk HA + go2rtc, aktivitet og et go2rtc-udfald i 2½ min.; tæller
  tomme fliser, live der falder tilbage, udskiftede elementer og stream-genstarter. `gtk` = systemets WebKitGTK uden synligt vindue.
  Før: 130 tomme billeder, 97 tilbagefald, ~27 genstarter pr. lille kamera. Efter: 0 tomme, kun ønskede skift.

## Kameraerne ved genopkobling og i kameravinduet (1.80.1)

Ejeren (2026-11-18, efter 1.75.0): et lille kamera "mister forbindelsen helt, og så blinker de lige og kommer igen".

- **Hver forbindelse får sin egen video.** Billedet på skærmen tømmes aldrig: den nye stream spiller under det gamle, og først
  når den har vist et afkodet billede, toner det gamle ud (krydsfade, øjeblikkeligt med `prefers-reduced-motion`).
- **Væk i længere tid:** efter 8 s en stille "Genopretter" på flisen, efter 45 s toner det frosne billede over i stillbilledet.
- **Vagthunden (`liveWatch`) følger data, ikke tilføjelser til MSE:** 10 s uden nogen besked = tabt. Står billedet stille mens
  data løber, flyttes videoen først til live-kanten, og først 10 s senere kobles der forfra.
- **Stillbilleder hentes to ad gangen,** og et kamera der spiller live, hentes kun hvert 5. minut (før: alle kameraer på én gang hvert minut).
- **Loggen:** `[klient] … live` i containerens log viser højst én gang i minuttet, hvad streams i browseren har gjort (fx `hoveddor:closed1006×2`).
- **Kameravinduet er live** (ejeren: "kamera inde i kamera siden er live og ikke opdatere hver anet sekund"): flisene spiller
  substreams, et kamera åbnet stort spiller hovedstrømmen. Kun fliser på skærmen spiller (højst 16, på telefon 6), og alt stopper
  når siden er skjult eller vinduet lukkes. Hver flise siger, hvad den viser: `Live`, `Forbinder` eller `Stillbillede`.
- **iPhone/iPad uden MSE:** go2rtc's HLS gennem `/api/hls/<kamera>/stream.m3u8` (samme rettighed som `/api/cam`). En browser med MSE,
  der aldrig får data, skifter selv til HLS. Kan ingen af delene spille, står det på siden, og der vises stillbilleder.
- `node tools/cam-real-check.mjs --g2=<go2rtc> [--kick=60] [--window] [--browser=gtk]`: lokal Kontrolrum mod de rigtige streams; tæller tomme
  fliser og synlige spring. `--kick` lukker streams med faste mellemrum.

## Brugere

- Første besøg: opret administrator i browseren. Derefter kræver alt login ("Husk mig" = 400 dage, glidende).
- Administrator ser og styrer alt. Almindelige brugere får pr. bruger: grupper/tjenester de kan se,
  overbliksfelter (server & netværk, hjem, energi & bil) og rettigheder (styre ting, åbne med automatisk login).
- Det håndhæves på serveren: katalog, HA-entiteter, SSE, kamerabilleder, handlinger og auto-login-porte filtreres pr. bruger.
- `users.json` og `sessions.json` (chmod 600): adgangskoder hashes med scrypt, og session-tokens gemmes kun som hash.
  5 forkerte login-forsøg fra samme IP giver 15 minutters pause.

## Sikkerhed

- API-nøgler og HA-login ligger kun i `/data/secrets.json` (chmod 600) og sendes aldrig til browseren.
- Kun lokalt: kald fra andre end private IPv4 (LAN), Tailscale/CGNAT 100.64/10 og lokal IPv6 afvises, også på auto-login-portene. Brug VPN hjemmefra.
- Alle API-kald kræver login, og ændringer kræver administrator.
- go2rtc-adapteren returnerer kun antal: stream-URL'erne indeholder kamera-tokens.

## Struktur

```
server/index.js        HTTP, SSE (/api/stream), timere, endpoints
server/ha.js           HA websocket + OAuth/long-lived token
server/adapters/*.js   én fil pr. tjenestefamilie, registreres i adapters/index.js
server/proxy.js        auto-login reverse proxy (HTTP + websocket)
server/formlogin.js    login-opskrifter (Servarr, Tautulli, Seerr, Spamfilter, FleetDeck, Dantherm, Kiosk Warden) og nyt login
server/embed.js        "Vis inde i Kontrolrum": frame-ancestors og header-omskrivning
server/updates.js      opdateringer fra HA (inkl. Unraid-containere) og køen der installerer dem én ad gangen
server/desktop.js      skrivebordsappens opdateringer: /desktop/latest.json og byggene fra data/desktop/
server/desktopsync.js  henter skrivebordsappens nye udgaver fra GitHub til data/desktop/ (hver time og "Søg nu")
server/widget.js       iOS-widgets: enhedsnøgler (kun hash), omfang, tilladelsesliste, grænser, regler for lås op
server/qr.js           QR-koder uden afhængigheder (parringskoden under Indstillinger › Mine enheder)
public/embed.js        iframe-adresse og #app/<id> (deles af app.js og testene)
public/music.js        "Musik": ha-music-card + hass-stand-in (kald via /api/music/ws)
public/vendor/         kopier fra Smart Home Cards (charge-timeline.js, ha-music-card/, shared/) – ret dem dér
server/music.js        tilladelseslisten for musikafspillerens beskeder til HA
server/defaults.js     standardindstillinger (HA-entiteter, grupper, mønstre)
server/settingsvalidate.js  reglerne for PUT /api/settings: hvert felt tjekkes (type, grænser, lister), ukendte felter afvises
public/settings-menu.js  Indstillingers menu: grupper, afsnit, søgning og dybe links (#indstillinger/hjemmet/energi)
seed/services.json     startkatalog (kopieres til /data første gang)
public/                index.html, app.js, styles.css, ikoner, Inter-font (intet byggetrin)
tools/deploy.sh        bygger og genstarter containeren på Unraid-serveren (over SSH; containerskiftet er unraid/swap.sh)
tools/release.sh       laver en GitHub-udgivelse med kildepakke, som "Opdatér" under Indstillinger → Om kan installere
tools/sync-music-card.sh  udviklerværktøj: kopierer ha-music-card fra Smart Home Cards ind i public/vendor/ før en udgivelse
server/musiccard.js    fjerner den gamle data/music-card/ fra 1.99.0–1.100.x (kortet følger med Kontrolrum)
server/selfupdate.js   Kontrolrums egen opdatering: tjekker udgivelser og skriver den signerede anmodning til værtshjælperen
unraid/update-runner.sh  værtshjælperen (User Script hvert minut): henter, tjekker og installerer den ønskede version
unraid/install-update-runner.sh  lægger værtshjælperen ind som User Script (--dry-run viser hvad der ændres)
unraid/swap.sh         skifter containeren med sundhedstjek og automatisk tilbagerulning; de 3 nyeste images gemmes
tools/shot.mjs         screenshot-harness (Playwright)
tools/embed-check.mjs  browser-tjek af "Vis inde i Kontrolrum" mod det falske Spamfilter (Playwright)
tools/responsive-check.mjs  browser-tjek af telefon/tablet/desktop (vandret rulning, navigation, berøring)
tools/dock-check.mjs        bundmenuen på iPhones og iPads i Safari og iOS-appen (1.77, docs/dock-design.md)
test/                  npm test: node:test + falsk Spamfilter
docs/sso-oversigt.md   login pr. tjeneste: hvad der er sømløst, hvad der ikke er, og forslag (FleetDeck-SSO)
docs/widget-api.md     kontrakten for iOS-appens widgets (/api/widget/*, enhedsnøgler, Cloudflare Access)
```

## Opdateringer (1.99.0)

Én boks under *Indstillinger › System › Opdateringer* (kun administratorer) med en linje pr. ting: version, kanal (Stabil/Beta),
"… klar" og en knap. Kontrolrum tjekker hver time (og med **Søg nu**). **Intet går nogensinde automatisk eller via "Opdatér"
til en ældre version end den, der kører** – versioner sammenlignes som versioner; tilbage er kun et udtrykkeligt
"Rul tilbage til …" med bekræftelse. Kontrolrum sender aldrig push-beskeder om opdateringer.

Den gamle timer på Kiosk (`kontrolrum-music-release.timer` med `tools/release-music-card.sh` og `tools/music-card-newer.sh`,
der kopierede kortet ind, hævede versionen, pushede og udrullede hvert kvarter) er **erstattet af denne updater** og fjernet
fra repoet i 1.99.0. Slå den ikke til igen. Musikkortet har ikke længere sin egen linje (1.101.0, se nedenfor).

- **Kontrolrum selv** (`server/selfupdate.js`): nyeste udgivelse i `MRDonnii/kontrolrum` på kanalen
  (`settings.kontrolrumChannel`, standard `stable`), som har en kildepakke `kontrolrum-X.Y.Z-source.tar.gz` + `.sha256`
  (laves af `tools/release.sh`; Beta som standard, `--stable` når ejeren siger, at versionen er færdig). Kontrolrums
  GitHub-token bruges til at se udgivelserne (privat repo). **Opdatér** skriver kun en lille signeret anmodning
  (`data/update/request.json`, HMAC med `data/update/request.key`). Containeren bygger eller skifter aldrig sig selv og får
  aldrig Docker-soklen. Værtshjælperen `unraid/update-runner.sh` (Unraid User Script **Kontrolrum-update**, hvert minut)
  tjekker anmodningen felt for felt, henter kildepakken for netop den version fra repoet, der er sat **på værten**, tjekker
  sha256 mod både `.sha256`-filen og GitHubs egen, nægter ældre eller samme version, tager backup af `src/`
  (`operations/source-backups/`, 3 gemmes), bygger `kontrolrum:X.Y.Z` og skifter containeren med `unraid/swap.sh` fra den
  nye pakke (sundhedstjek, automatisk tilbagerulning, de 3 nyeste images gemmes). Status og de sidste loglinjer vises i
  boksen; hele loggen ligger i `operations/update-runner-<tid>.log`. Brug aldrig Unraids Update/Apply på containeren.
- **Skrivebordsappen** (`server/desktopsync.js`, se "Fra GitHub" ovenfor): serveren henter appens nye udgaver selv; knappen
  søger med det samme. Appens egen "Opdatér nu" (indsat af skrivebordsappen) vises under boksen.

**Installér værtshjælperen** (én gang, som root på Unraid-serveren, fra en udpakket Kontrolrum ≥ 1.99.0, fx `src/` efter
`tools/deploy.sh --local`): `bash unraid/install-update-runner.sh --dry-run`, så uden `--dry-run`. Læg derefter en
GitHub-token, der kan læse `MRDonnii/kontrolrum`, i `/mnt/user/appdata/kontrolrum/operations/github-token`
(root:root, 0600). `bash /mnt/user/appdata/kontrolrum/src/unraid/update-runner.sh --dry-run` tjekker en ventende anmodning
uden at installere noget. Se også [overleveringen for Musik](docs/musik-overlevering.md).

## Musikkortet følger med Kontrolrum (1.101.0)

Ejerens ønske: alt i én docker og én samlet opdatering. Musikkortet (`ha-music-card` fra Smart Home Cards) hentes ikke
længere fra GitHub: `server/musiccard.js`' hentning, den timelige søgning, versionsmapperne, ruterne
`/api/opdateringer/musikkort/*`, linjen **Musikkortet** under *Indstillinger → Opdateringer* og `settings.musicCardChannel`
er fjernet (en gemt `musicCardChannel` i gamle indstillinger ignoreres og forsvinder ved næste gem). Siden serverer altid
kopien i imaget, `public/vendor/ha-music-card/*.js` og `public/vendor/shared/keep-scroll.js` (som andre statiske filer:
`no-cache` + ETag, så en ny version vises ved næste indlæsning). Kortet opdateres altså kun, når Kontrolrum selv opdateres.

- **Nyt kort ind i Kontrolrum** (før en Kontrolrum-udgivelse): `tools/sync-music-card.sh <sti til ha-smart-home-cards>`
  kopierer `src/cards/ha-music-card/*.js` og `src/cards/shared/keep-scroll.js` uændret ind og skriver en
  "Copied from Smart Home Cards vX.Y.Z (…, commit)"-linje øverst i hver fil. `test/musiccard.test.js` tjekker, at alle filer
  er fra samme version, og at kortets imports bliver i kopien. 1.101.0 har kortet fra Smart Home Cards **v0.5.277**.
- **Den gamle mappe** `data/music-card/` (1.99.0–1.100.x) fjernes ved opstart – kun hvis den ikke indeholder andet end det,
  den gamle kode skrev (`versions/<X.Y.Z>/`, `active.json`, midlertidige filer). Ellers lades den ligge urørt; intet andet
  i `data/` røres.

## Indstillinger – alt samlet ét sted (1.103.0)

Alt der kan sættes op eller justeres, ligger i **Indstillinger** og ikke ude på siderne. Siderne har kun visning og brug
(filtre, liste/galleri, scener, ladetilstand …) og et lille "Indstil ›"-link, der åbner det rigtige felt.
Menuen har seks grupper; en bruger uden administrator-rettighed ser kun Min konto, Udseende og Om.

| Gruppe | Afsnit | Hvad der ligger der |
|---|---|---|
| Min konto | Profil og login · Mine enheder · **Denne skærm** | Adgangskode og Face ID; egne widgets; kamera i toppen, Autoskift og andet kamera **pr. browser**, skjulte kalendere, skrivebords- og iOS-appen |
| Udseende | Tema og visning · Min forside | Tema og Styring-visningen; favoritter og deres rækkefølge (stjernen på kortet er en genvej) |
| Hjemmet | Home Assistant | Forbindelsen og **Familiens Home Assistant**: et token pr. hus (vises kun som "gemt"/"mangler") og husene (`familyHa.items`) |
| | Overblik · Kameraer | Titel, husets navn (`home.name`), vejr, alarm, kalendere; standardkameraer, køretøjer og kameraer der kun er med, mens maskinen kører (`overview.camWhen`) |
| | Energi og elpris | Elpris- og forbrugssensorer, Energi-sidens grupper (`energy.groups`) og elpriskortet (`priceCard`) |
| | Bil og opladning · Rum og styring · Musik | Bilens sensorer; skjulte rum (`home.hideAreas`), Gå hjemmefra (`leave.exclude`), Varme (`heat`); standardhøjttaler (`music.defaultPlayer`) og personer |
| Tjenester | Tjenester · Topmenu · Grupper | Alt om en tjeneste i segmenterne Generelt, API-nøgler, Login, Visning, Måling og Avanceret |
| Personer og adgang | Brugere · Alle enheder · Adgang for programmer | |
| System | **Advarsler** | Listerne **Ignorerede advarsler** (Familiens HA) og **Glemte containere**, begge med "Fortryd". Kontrolrum sender aldrig beskeder til telefoner (ingen `notify.*` i Home Assistant – fjernet efter 1.107.0; en gammel `notify`-blok i settings.json bruges ikke) |
| | Spørg huset · Opdateringer | AI-modellen; kanaler og GitHub-token |
| | **Avanceret** | Målinger (intervaller), Sundhed (`health`), Backup (`backups`), Cloudflare, widget-adresser (`widget`), Face ID-navne og app-domæne (`passkeyHosts`, `appDomain`) – hver blok med "Nulstil til standard" |

- **Søgning** (`/` i dialogen) finder afsnit, felter, tjenester og brugere. **Dybe links:** `#indstillinger/<gruppe>/<afsnit>[/<felt>]`,
  fx `#indstillinger/hjemmet/energi` eller `#indstillinger/tjenester/sonarr/api`.
- **PUT /api/settings** (kun administratorer) tjekker hvert felt efter reglerne i `server/settingsvalidate.js`: ukendte nøgler og
  felter, forkerte typer, tal uden for grænserne, ugyldige mønstre, adresser og entiteter afvises med en dansk besked, der
  nævner feltet (fx `cloudflare.errorRate.warnPct: skal være mellem 0 og 100`), og intet gemmes. Et objekt flettes ind i det
  gemte (kun de sendte felter ændres); `null` sætter en blok eller et felt tilbage til standard. Lister og JSON-felter
  erstattes helt.
- Strukturer uden egen formular (Varme, Energi-sidens grupper, backup-regler, husene) redigeres som JSON i en sammenfoldet blok
  og tjekkes både i browseren og på serveren.
- Familiens HA-tokens og alle andre nøgler bliver i `secrets.json` og sendes aldrig til browseren
  (`GET /api/x/familyha/settings` giver kun `hasToken`/`tokenAt`). "Glem" på Containere kan fortrydes
  (`GET /api/x/containers/forgotten`, `POST /api/x/containers/unforget`; de 50 nyeste huskes i `containers-forgotten.json`).
- **Et login følger ikke en adresse til en ny vært (1.103.1).** Flyttes et hus i Familiens HA til en anden vært (eller tages
  det ud), slettes husets token; Indstillinger viser "slettet – ny adresse", indtil et nyt er sat ind (`tokenCleared`).
  Peger en tjenestes adresse eller API-URL, eller Home Assistant-adressen, på en ny vært, mens der er et gemt login, svarer
  serveren 409 med `keepLogin: { name, hosts }`, og intet gemmes. Siden spørger "Skal login følge med til den nye adresse?"
  og sender igen med `keepLogin: true` (behold) eller `false` (slet login). Samme vært med en anden sti spørger ikke.
- **Felter, skemaet ikke kender** (fra en ældre version eller rettet i hånden), giver ikke "ukendt felt", når de sendes
  uændret tilbage (fx i en JSON-blok). De gemmes som de er; et listeelement matches på `id`, så `entity`, så plads. Et nyt
  eller ændret ukendt felt afvises stadig. Grupper og kalendere (én pr. linje) sender de skjulte felter med tilbage.
- I **Tjenester** bliver det, man har skrevet i et andet segment, mens "Gem og test" venter på serverens måling, stående.
  Det, der blev gemt, tegnes igen fra serverens svar, og gemte nøgler og adgangskoder tømmes som før.
- **SSO pr. person (1.104.0).** Under **Tjenester → <tjeneste> → Login** (FleetDeck, Spamfilter, Dantherm, Kiosk Warden med
  SSO-nøgle) kan admin skrive, hvilket brugernavn hver Kontrolrum-bruger har i appen (fx "anna" i Spamfilter). Den signerede
  påstand får det som `sub`; uden kobling bruges brugeren under "Automatisk login" som før. Hver Kontrolrum-bruger har sin
  egen session i appen (også uden kobling), så to personer aldrig deler en. En koblet bruger logges aldrig ind med den gemte
  adgangskode (den hører til den gemte bruger). Koblingerne gemmes i `services.json` (`ssoUsers`: bruger-id → navn), vises
  kun for admin, og en ændret kobling, mistet ret eller slettet bruger tager personens session med sig. Brugeren skal stadig
  have fluebenet "Må logges ind fra Kontrolrum" i appen. Uden SSO (nøglen fjernet eller en anden login-metode) logges en
  koblet person slet ikke ind, men ser appens egen login-side – aldrig den gemte brugers session. "Gem og test" og banneret
  "Automatisk login virker" gælder den gemte bruger; adminens egen kobling vises på sin egen linje.

## Indstillinger → Adgang for programmer (1.102.0)

Flere navngivne **API-nøgler** til programmer efter den fælles plan for alle apps (AI-Workspace `Faelles-design/api-noegler/`).
En egen fane, kun for administratorer – Enheder bliver, som den er, til iPhone-widgets og skrivebordsappen (pr. bruger, QR-parring).

- Nøglerne (`kr_…`) bruger widget-API'et (`/api/widget/*`) med `Authorization: Bearer`, aldrig i adressen. Rettighed:
  Kun læse / Læse og styre / Administrator, kun fra hjemmenetværket som standard, udløb, rate-limit som enhederne.
  Detaljer i `docs/widget-api.md`.
- Kun SHA-256 og de sidste 4 tegn gemmes; nøglen vises én gang. Listen viser sidst brugt + IP, "Ubrugt i 90 dage" og
  "Sidst afvist". Logs og Hændelser viser nøglens navn, aldrig nøglen.
- `kr_dev_`-nøgler virker uændret; der er intet at flytte.
- Felterne til andre apps' nøgler hedder nu **API-nøgle**: FleetDeck sender en `fd_`-nøgle som `Authorization: Bearer` og
  den gamle nøgle som før i `X-Api-Key`; Spamfilter sender både `sf_` og den gamle `sfha_` som Bearer; den generiske
  JSON-adapter sender nøglen som `Bearer <nøgle>`, når headeren er `Authorization` (fx Dantherms `dth_`-nøgler).

## Indstillinger → Tjenester (1.101.0)

Ét admin-sted for alle tjenester (ejerens valg: forslag A i AI-Workspace `Kontrolrum/afventer/tjenester-admin/`). Fanen
**Tjenester** erstatter "Tilføj tjeneste" og ses kun af administratorer.

- **Filterchips** Alle / Login fejler / Login ikke sat / I topmenu / Deaktiveret (med antal), gruppevælger og søgning.
- **Topmenu-striben**: tjenesterne i topmenuen i den rækkefølge, de vises; de 2 første kommer også i mobilens dock, og der
  er 6 pladser. Træk i en tjeneste (mus overalt på den, touch i grebet ⋮), eller brug pilene ‹ › (vises på den valgte
  tjeneste og ved tastaturfokus). Hele rækkefølgen gemmes på én gang med `PUT /api/services/nav-order` `{ ids: [...] }`
  (kun admin; hver id skal være en tjeneste med `navLink`, ingen dubletter, højst 100). Topmenuen (`public/ny/js/nav.js`)
  sorterer nu på `order` alene – før kom tjenester med `navLabel` altid først.
- **Tabellen**: ikon, navn, gruppe og adresse; automatisk login som **Virker** / **Fejler** (med grunden) / **Ikke sat** /
  **Browserens login-boks** (HTTP Basic, kan ikke testes på forhånd) / **Ikke muligt** (appen husker selv sit login) /
  **Gemt** (endnu ikke testet); og pladsen i topmenuen. Det læses af `loginType`, `loginStatus` og `secretsSet`.
- **Redigér-panelet**: kontakterne Topmenu, Eget faneblad (`embed`) og På min forside (dine egne favoritter); Generelt
  (navn, gruppe, ikon, kort navn i topmenuen, farve, adresse); Automatisk login (login-metode, brugernavn, adgangskode,
  SSO-nøgle med "gemt"-mærke og hjælpetekst). **Gem og test login** gemmer og beder serveren logge ind med det samme
  (`PUT /api/services/:id/secrets` svarer med `loginStatus`; uden nye felter testes det gemte login igen).
  **Deaktivér**/**Aktivér** og **Slet…** (andet tryk: "Bekræft: Slet …"). API-nøgler og Avanceret er links til
  tjenestens sidepanel, som omvendt har linket "Redigér i Indstillinger → Tjenester".
- **+ Tilføj tjeneste** åbner den kendte formular i panelet; den nye tjeneste vælges bagefter, så login og visning kan sættes.
- **FleetDeck** har nu feltet til SSO-nøglen. Nøglen laves i FleetDeck → Indstillinger → fanen Kontrolrum → "Log ind fra
  Kontrolrum" → **Lav SSO-nøgle** (vises kun én gang), og brugeren skal have fluebenet "Må logges ind fra Kontrolrum".
  FleetDeck har ingen IP-liste for SSO (kun en grænse på 10 forsøg pr. 5 min pr. IP).
- **Farve** (`color`, fast palet) bruges som baggrund bag ikonet på kortene, i sidepanelet og i fanen.
- **Telefon**: listen med topmenu-striben ("hold og træk") og en svævende **+ Tilføj tjeneste**; en valgt tjeneste er en
  side med segmenterne Generelt / Login / Visning / API.
- Ingen hemmelighed sendes nogensinde til browseren – kun "gemt"-mærker (`test/tjenester-server.test.js` tjekker det).

## Felter på en tjeneste (udvalg)

- `navLink: true` – vis tjenesten i navigationen som en genvej, der åbner den logget ind i en ny fane
  (kræver automatisk login; se ovenfor).
- `embed: true` – vis tjenesten logget ind inde i Kontrolrum (navigationen og kortet), giver også linjen i
  navigationen. Kræver automatisk login på en egen port; se "Vis inde i Kontrolrum".
- `loginType` – tving login-metoden (`basic`, `servarr`, `tautulli`, `seerr`, `spamfilter`, `fleetdeck`, `dantherm`,
  `warden`, `none`); ellers udledes den af adapteren. Kan også vælges i panelet "Automatisk login" ("Login-metode").
- `rememberLogin: true/false` – appen husker selv sit login (token i browseren): app-bjælken viser "Log ind én gang –
  huskes herefter". Standard efter adapteren (Jellyfin, Plex, Immich, HA, UniFi, Unraid, Uptime Kuma …).
- `order` – rækkefølgen i gruppen og i topmenuen (topmenuen sorterer på `order` alene siden 1.101.0; striben under
  *Indstillinger → Tjenester* giver topmenuens tjenester 1000, 1001, …). `navLabel` – kort navn i topmenuen (fx "PC").
- `color` – tjenestens farve bag ikonet: `grey`, `orange`, `yellow`, `green`, `teal`, `blue`, `purple` eller `red`
  (andet afvises; tom fjerner den).

## Ny tjenestetype

Lav et objekt i `server/adapters/` og tilføj det i `adapters/index.js`:

```js
export const minapp = {
  id: 'minapp', label: 'Min app',
  fields: [{ key: 'apiKey', label: 'API-nøgle', secret: true }],
  async fetch({ base, secrets }) {
    const d = await getJson(joinUrl(base, 'api/status'), { headers: { 'X-Api-Key': secrets.apiKey } });
    return { version: d.version, metrics: [{ label: 'Brugere', value: d.users }], lists: [], alerts: [] };
  },
};
```

## Lokal opsætning – intet personligt i programmet (2026-11-22)

Programmet (koden, imaget, seed-data, tests og docs) indeholder ingen adresser, navne, domæner, IP'er, entiteter eller
andet om et bestemt hjem. Alt det sættes op ved installationen og gemmes kun lokalt i datamappen
(`/data` i containeren = `/mnt/user/appdata/kontrolrum/data` på Unraid):

| Fil | Hvad | Skrives af |
|---|---|---|
| `site.json` | Installationens egne standardværdier: husets navn, servernavn, HA-adresse, offentlig adresse (Face ID), app-domæne, Kontrolrums egne adresser (rammer), navnene i Home Assistant (Unraid, AdGuard, netværk, bil, varme, kalendere, …) og `fallbacks` (værdier et tomt felt falder tilbage til) | Første opsætning (`POST /api/setup`) eller engangs-flyttescriptet. Kontrolrum **opretter** den kun – den bliver aldrig overskrevet, flettet i eller slettet |
| `settings.json` | Alt, der ændres bagefter i Indstillinger (ligger over `site.json`) | Indstillinger |
| `services.json`, `devices.json`, `users.json`, `secrets.json`, … | Som før | Kontrolrum |

Lagene: `server/defaults.js` (neutrale standarder) → `site.json` → `settings.json`. En opdatering rører aldrig datamappen,
og `unraid/swap.sh` tager en kopi af den i `operations/data-backups/` (de 5 nyeste) før hvert containerskift.

- **Ny installation:** efter oprettelsen af administratoren åbner Kontrolrum *Indstillinger › System › Installation* som
  første opsætning (husets navn, servernavn, HA-adresse, offentlig adresse, app-domæne, egne adresser). Det gemmes i `site.json`.
- **Eksisterende installation uden `site.json`:** Kontrolrum starter og kører på de neutrale standarder og det, der står i
  `settings.json`, og viser "Lokal opsætning mangler" under *Kræver opmærksomhed* og i *Indstillinger › Installation*.
- Alt kan rettes i Indstillinger (*System › Installation*, *Avanceret*, *Hjemmet*). `fallbacks` vises der og rettes i `site.json`.

Værtens egne adresser ligger også uden for repoet:

- `tools/deploy.sh` læser `~/.config/kontrolrum/deploy.env` (skabelon: `tools/deploy.env.example`): SSH-mål, nøgle og de
  adresser, der sættes ind i Unraid-skabelonen `unraid/my-Kontrolrum.xml` i stedet for eksempeladresserne 192.168.1.10/.20.
- `unraid/swap.sh` læser `/mnt/user/appdata/kontrolrum/operations/swap.env` på værten (skabelon: `unraid/swap.env.example`):
  containerens LAN-IP, vejen til værten og WebUI/ikon-links. Mangler filen, skifter den ikke container.
- `FRAME_ORIGINS` (miljøvariabel, kommasepareret) lægger flere egne adresser til `embed.frameOrigins`.

## Udvikling og deploy

```
npm run dev                      # DATA_DIR=./data, port 8470, genstarter ved ændringer
npm run check                    # syntakstjek
npm test                         # node:test (ingen afhængigheder) mod et falsk Spamfilter (test/fake-spamfilter.js)
node test/fake-spamfilter.js 18080   # falsk Spamfilter til lokal afprøvning (bruger kontrolrum / hemmelig)
node tools/embed-check.mjs           # browser-tjek af "Vis inde i Kontrolrum" (PW_CORE=<playwright-core>)
node tools/responsive-check.mjs      # browser-tjek af telefon, tablet og desktop (PW_CORE=<playwright-core>)
node tools/dock-check.mjs           # bundmenuen: alle iPhones/iPads, Safari + app, stående + liggende (PW_DIR, CHROME)
node tools/cam-flicker-check.mjs    # browser-tjek af at kameraerne på Overblik ikke blinker (PW_CORE=… CHROME=…; --browser=gtk)
node tools/cam-flicker-check.mjs --stall  # live-vagten: en tavs go2rtc skal genforbindes uden blink
node tools/styring-check.mjs --out=<mappe>   # browser-tjek af Styrings tre visninger (A/B/C, 4 størrelser, alle handlinger)
tools/deploy.sh                  # push → GitHub Actions bygger ghcr.io/mrdonnii/kontrolrum → Unraid henter og genstarter
tools/deploy.sh --local          # nødløsning: byg imaget direkte på Unraid-serveren (læser ~/.config/kontrolrum/deploy.env)
tools/release.sh [--stable] [--dry-run]   # GitHub-udgivelse med kildepakke til "Opdatér" (Beta som standard)
```

Repo: github.com/MRDonnii/kontrolrum. Hvert push til `main` bygger `ghcr.io/mrdonnii/kontrolrum:latest` og `:<version>`.
Unraid skal være logget ind på ghcr.io (`docker login ghcr.io -u MRDonnii` med en classic token med `read:packages`).
Login'et ligger i `/root/.docker` → `/boot/config/plugins/dockerMan` og overlever genstart. Så virker Unraids egen "Update".

Data ligger i `/mnt/user/appdata/kontrolrum/data` og kildekoden i `/mnt/user/appdata/kontrolrum/src`.


## Styring – tre visninger (1.74.0)

Ejeren: *"det er for rodet … så meget der ligger oven i hinanden"* (analysen: `docs/styring-analyse.md` på grenen `styring-design`).
Styring i det nye design har nu tre visninger af de samme data; man skifter i sidehovedet (**Visning: Rum · Scener · Central**) eller
under Indstillinger → Min konto. Valget gemmes på brugeren (`PUT /api/me/prefs` → `prefs.styringView`, kun `A`/`B`/`C`) og i
browseren som reserve. Standard er A.
- **A · Rum og grupper**: hele husets felter øverst (Lys, Udelys, Lysgrupper, Døre, Apparater, Klima, Forlad huset), søgning og
  filter, rummene som harmonika (lukket = én linje med "Alle lys"; rum med tændt lys/ulåst dør åbner selv, ens egne valg huskes),
  én linje pr. ting. Detaljer, scener (søgbare, mest brugte øverst) og lister åbner i ÉT ark – ved siden af listen på PC, nedefra på touch.
- **B · Scener først**: Hurtigt (Sluk alt lys, de mest brugte scener, Udelys …), ét gitter af ens fliser med én handling hver
  (⋯ åbner ét panel), rum-vælger og filter, apparaterne foldet sammen nederst.
- **C · Kommandocentral**: liste (Nu · Typer · Rum) og ét fokuseret panel; lysstyrken er sit eget felt ved siden af kontakten;
  drill-down med "‹ Styring" på telefonen.
- Fælles: intet klæber på siden (kun app-bjælken/docken), ingen skyder oven på en kontakt, ét lag ad gangen (modalt ark med
  fokusfælde og Esc), lysgrupper fra HA er rummets "Alle lys" og står ikke som ekstra fliser, låse/apparater/Pejs/Bål/"Sluk alt"
  spørger i en dialog på siden (virker også i skrivebordsappen), tilstande i ord (Tænder… med spinner, Ikke tilgængelig, rødt
  banner med Prøv igen og knapperne slået fra), skelet ved første indlæsning, `prefers-reduced-motion`.
- Lamper med farve: farvetemperatur og farve i arket (`op: color_temp` / `color`, kun når lampen kan det).
- Ydelse: siden tegnes kun helt om, når dens struktur ændres; en ændring i Home Assistant opdaterer kun de dele, der har ændret
  sig (`public/ny/js/styring-model.js` `part()`/`split()`), som kameraerne i 1.71.
- Filer: `public/ny/js/styring.js`, `styring-model.js` (ren, testes i node), `public/ny/css/styring.css`.
- Test: `test/styring.test.js` (model + server mod en falsk HA, `test/fake-styring-ha.js`) og
  `node tools/styring-check.mjs --out=<mappe>` (browser: de tre visninger i 1920×1080, 1366×768, 1180×820 og 390×844, regler,
  klik på alle handlinger med HA-kaldene kontrolleret, opdatering på stedet).

## Forbindelsen kommer igen efter dvale (1.72.0)

Til skrivebordsappen (vinduet er stadig "synligt" efter dvale, så `visibilitychange` kommer ikke) og browsere generelt:
- **Livestrømmen** (`/api/stream`): serveren sender nu hændelsen `ping` hvert 25. s (før en kommentar, som siden ikke kan
  se). En vagt i siden genforbinder – og henter alt på ny – når strømmen er lukket (EventSource giver op for altid, hvis
  et genforsøg får andet end 200: udløbet session, låst, Cloudflare 502/530), har været tavs i 70 s, eller maskinen har
  sovet; også ved `online`. Efter log ud → log ind og efter oplåsning startes strømmen igen.
- **Værktøjssider**: en fejlende hentning (`pgLoad`) prøves først igen efter 15 s – før gav hver gentegning en ny
  forespørgsel (~200/s), når backend fejlede eller nettet var væk efter dvale.
- **Låseskærmen**: en netværksfejl ved adgangskoden giver "Ingen forbindelse – prøv igen" i stedet for at hænge i "Låser op…".
- Kameraernes live-WebSocket (`/api/live`) fik sin vagt i 1.75.0 (nedenfor).

## Bundmenuen – farvede faner i hele bredden (1.77.0)

Ejeren i iPhone-appen: »Menuen i bunden skal altså designes helt om, gerne mere lækre farvede ikoner, og så skal den passe til
skærmen.« Analyse og de tre forslag (A Flydende pille, B iOS-faner, C Kontrolhjul) står i `docs/dock-design.md`. B er bygget.
- **Én bjælke i hele bredden** helt nede ved kanten på telefon, tablet og Kiosk (`i.cg-dock-bar`, shell.css »THE TAB BAR«).
  Hjemindikatoren ligger i bjælkens egen bundmargen (`--dock-b` ud fra `env(safe-area-inset-bottom)`).
- **Farvede ikoner**: hvide tegninger på fliser i sektionens farve (`DOCK_IC` i nav.js, inline SVG). Den aktive løftes med en
  ring i sin farve og fed etiket. Badges sidder på flisens hjørne.
- **Højst fem faner på en iPhone** (Overblik · Styring · Musik · Huset · Mere). De fastgjorte apps (PC) ligger øverst i Mere.
  Liggende står ikon og ord ved siden af hinanden. iPad liggende bruger topbjælken som før.
- Trykket giver efter som en tast. Med `prefers-reduced-motion` bevæger intet sig.
- **Kroge til iOS-appen 2.0**: `html.kr-native-tabs` skjuler bjælke og strimmel og sætter `--tabs:0`, og `html.kr-chrome-c`
  skjuler titlen, men beholder dens plads. »Appen …« i profilmenuen sender `postMessage({type:'openAppMenu'})`, når
  `__krPlatform === 'ios'`. Porte og garageporte spørger »Åbn <navn>?« (`isGate`, server/home.js), og adgangsnøgler er skjult i appen.
- Tjek: `node tools/dock-check.mjs [--shots=<mappe>]` (iPhone SE/15/15 Pro Max, iPad mini/Air, stående og liggende, Safari og
  app, mørk og lys). `test/gate.test.js`.

## Kameraerne fryser ikke efter dvale (1.75.0)

QA: efter dvale eller et netskift kunne et live-kamera (go2rtc MSE gennem `/api/live`) stå frosset på sit sidste billede for
altid – WebSocket'en var stadig åben, men der kom intet, så `onclose` (og genforsøget fra 1.71) kom aldrig.
- **Vagt i siden** (`liveWatch` i `public/app.js`, bruges af det øverste kamera, kameravinduet og de små kameraer i /ny/): en
  stream regnes for gået i stå, når der ikke er lagt nyt video i bufferen (MSE `updateend`) i 10 s (20 s før det første), når
  videoen ikke har afkodet et nyt billede i 10 s (`getVideoPlaybackQuality`, ellers `currentTime`; kun når den har afkodet
  noget), eller når en genoptagelse ikke giver nyt video inden 4 s: synlig igen, `online`, `pageshow`, `focus`, maskinen har
  sovet (timerne stod stille), eller hændelsen `kr-resume` (en indfødt app kan sende `dispatchEvent(new Event('kr-resume'))`).
- Så lukkes den som en tabt stream: sidste billede bliver stillbillede (intet blink), ny stream i baggrunden, som toner frem ved
  sit første billede. Første forsøg efter 1 s, gentagne fejl venter længere (op til 30 s). Ingen kontrol mens siden er skjult.
- **Serveren** lukker en `/api/live`-forbindelse, der ikke har båret video i 30 s (`LIVE_IDLE_MS`), og slår TCP keep-alive til
  på begge sider, så en død forbindelse også ryddes op dér.
- Kun MSE og almindelige API'er (Chrome og WebKit/WKWebView); siden bruger ikke WebRTC.
- Test: `test/cams.test.js` (serveren lukker en tavs go2rtc-forbindelse) og `node tools/cam-flicker-check.mjs --stall`: falsk
  go2rtc tier stille med åbne sockets, én gang alene og én gang fulgt af `online`; alle streams skal være tilbage inden 18 s
  hhv. 9 s, uden tomme billeder og uden efterladte sockets (exit 1 ellers). Chrome: tilbage efter ~12 s hhv. ~6 s; uden
  vagten kom de aldrig tilbage.

## Widgets til iOS-appen (1.73.0)

Et lille API til iOS-appens widgets, låseskærm, StandBy og Kontrolcenter. Kontrakten står i `docs/widget-api.md`, designet i
`kontrolrum-ios/docs/widgets-arkitektur.md`. Kontrolrum sender stadig aldrig push: widgets henter selv.

- **Indstillinger › Min konto › Mine enheder → Tilføj enhed** laver en enhedsnøgle (`kr_dev_…`, 256 bit) med navn, ejer, omfang og en
  tilladelsesliste. Den vises én gang som tekst og som QR-kode (`kontrolrum://pair?…` med nøgle og adresserne hjemme/udefra).
  Kun et SHA-256-hash gemmes (`devices.json`, chmod 600). Listen viser sidst brugt, IP og hjemme/udefra; **Tilbagekald** virker
  med det samme. Oprettelse, tilbagekaldelse og hver handling logges i Hændelser (art "Enheder"). Slettes en bruger, tilbagekaldes
  brugerens nøgler. Almindelige brugere kan lave nøgler til sig selv, administratorer til alle.
- Omfang: `read` (status, forbrug, tilstand), `cameras` (valgte kameraer), `actions` (valgte `styring:handling`: låse, lys,
  porte, scener, scripts som "Forlad huset", ventilationen, "Sluk alt lys"). Nøglen kan aldrig mere end ejeren.
- `GET /api/widget/catalog`, `GET /api/widget/summary?parts=…` (under 10 KB, `ETag`/304), `GET /api/widget/camera/<id>.jpg?w=…`
  (nedskaleret hos go2rtc/HA, gemt 60 s pr. kamera og bredde) og `POST /api/widget/action`. Kun `Authorization: Bearer`;
  cookies, Face ID-lås og login-logik bruges ikke her. 60 læsninger og 10 handlinger pr. minut pr. nøgle.
- Data fra de kilder, Overblik bruger: HA's websocket-tilstande (styringernes entiteter streames, så længe en nøgle bruger
  dem), Elforbrug (`/api/x/energy`), Varmeforbrug (fjernvarmemåleren + timestatistik), Forlad huset (døre/låse/porte),
  tjenesternes probes, kalenderen og vejret.
- **Lås op og åbn port** kræver, at netop den handling er valgt, `"confirmed": true` og en frisk `"auth": "faceid"`
  (`authAt` højst 120 s). Serveren kan ikke selv tjekke Face ID, så den afviser det altid **udefra** (Cloudflare-tunnellen
  eller et `CF-*`-header). Hjemme og over Tailscale er det tilladt.
- Udefra: en Cloudflare Access-servicenøgle på en separat Access-applikation for `/api/widget/*` (Service Auth). Vejledningen
  står under Indstillinger › Mine enheder og i `docs/widget-api.md`. Kontrolrum kalder ikke Cloudflare.
- Test: `test/widget.test.js` (falsk HA + go2rtc).

## Kiosk Warden og Dantherm som programmer (1.78.0)

Ejerens ønske: begge skal åbnes inde i Kontrolrum og være logget ind. Tjenesterne `kiosk` og `dantherm` findes i forvejen.
- **Opdatering af `services.json`** (`server/appseed.js`, én gang, markeret i `migrations.json`): mangler en tjeneste, bliver den
  tilføjet. Ellers udfyldes kun felter, der aldrig er sat (`loginType`, `navLink`, `order`), og navnet skiftes kun, hvis det
  stadig er det gamle. `order` over 999 holder dem bag de to apps, der er plads til i topbjælken og på telefonens dock.
- **Login**: opskrifterne `dantherm` og `warden` i `server/formlogin.js`. Sessionen bliver på serveren og fornyes, når den udløber.
  Et login, appen afviser, prøves først igen efter 15 minutter, fordi begge apps spærrer Kontrolrums adresse efter 5 forkerte
  forsøg på 5 minutter. Gemmes et nyt login, prøves det med det samme.
- **Mangler login** eller er det forkert, viser app-bjælken "Automatisk login fejler" med grunden (kun for administratorer).
- **CSRF**: et nyt login giver en ny token, mens en åben side stadig sender den gamle. Proxyen sætter den gældende token ind, men
  kun når browserens `Origin` er appens egen adresse, så en anden app på samme vært stadig bliver afvist.
- **Login-siden** vises ikke, så længe Kontrolrum har en session ("Log ud" fører tilbage til appen).
- **Fjernstyring i Kiosk Warden**: noVNC ligger på en anden port på kiosken. Den går nu gennem appens egen port under
  `/__kr_novnc/` (også websocket), så den virker både hjemme og gennem tunnellen. Kun for brugere med automatisk login.
- Test: `test/kiosk-apps.test.js` mod de falske apps i `test/fake-kiosk-apps.js`.

## Licens

Koden er under [PolyForm Noncommercial License 1.0.0](LICENSE) (SPDX: `PolyForm-Noncommercial-1.0.0`). Den må frit
bruges, ændres og deles til ikke-kommercielle formål: privat, i hjemmet, som hobby, i undervisning og i foreninger.
Kommerciel brug kræver skriftlig tilladelse fra ophavsmanden, [MRDonnii](https://github.com/MRDonnii).

Medfølgende filer fra andre projekter (skrifttyper, ikoner, indlejret kode) beholder deres egen licens og ophavsret;
se [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
