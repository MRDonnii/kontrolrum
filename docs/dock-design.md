# Bundmenuen (dokken) – analyse, tre forslag og det byggede (1.77.0)

Ejeren 2026-11-18 i iPhone-appen: »Menuen i bunden skal altså designes helt om, gerne mere lækre farvede ikoner, og så skal
den passe til skærmen.« Senere: »Du bygger bare« – forslag B er bygget.

Billeder: `/mnt/ai-workspace/Kontrolrum/skitser/dock-{foer,A,B,C}-*.png` og én `dock-*-oversigt.png` pr. forslag (alle
størrelser, Safari og app, mørk øverst og lys nederst). Check med skærmbilleder: `skaermbilleder/dock-ny-*.png`.

## Før (1.75.0)
Målt med `docs/dock-skitser/render.mjs … foer` (Playwright-enheder: iPhone SE 3, iPhone 15, iPhone 15 Pro Max, iPad Mini,
iPad (gen 11) = iPad Air 11", iPhone 15 liggende; Safari og appen med emulerede sikre områder).
- **Seks mål på en iPhone**: kapslen med Overblik · Styring · Musik · Huset · Mere og en rund Apps-knap ved siden af
  (iOS holder sig til fem). På iPhone SE er hver fane 55 pt bred, og den aktive »Overblik« blev til »Over…«.
- **Passer ikke til skærmen**: to svævende kapsler med luft på siderne og en tapetplade bag dem.
- **Hjemindikatoren**: dokken står `safe-b − 12` over kanten. Liggende (21 pt) rører indikatoren dokkens underkant.
- **Ikoner**: ensfarvede streger, kun den aktive er tonet. Etiketterne er 12 px grå, og den aktive markering er en svag grå pille bag
  ikonet.
- **Badge**: »13« på Mere/Drift dækker liggende en del af ordet »Drift«.
- **Berøring liggende**: fanerne er kun 42 pt høje (under de 44 pt).
- iPad: syv mål (seks ord + PC) i to kapsler. Det virker, men ser ud som telefonens.

## De tre forslag (skitser lagt oven på den rigtige side med testdata)
- **A »Flydende pille«** (`docs/dock-skitser/A.js`): en glaskapsel over hjemindikatoren. Kun ikoner i sektionens farve; den
  aktive er en fyldt farvet kapsel med ordet. Smuk og lav, men ordene er skjult, så det kræver, at man kender ikonerne.
- **B »iOS-faner«** (bygget): én bjælke i hele bredden helt nede ved kanten, som systemets egen fanebjælke. Hvert ord har en
  farvet flise (hvid tegning på farvet felt, som iOS-ikoner), etiketter under, og den aktive løftes med en ring i sin farve og fed
  tekst. Højst fem faner på iPhone; de fastgjorte apps (PC) ligger øverst i Mere. Passer bogstaveligt til skærmen.
- **C »Kontrolhjul«** (`docs/dock-skitser/C.js`): fire faner og en hævet rund handlingsknap i midten med et hurtigark (scener,
  Forlad huset, Sluk alt lys, Lås alle). Hurtigst til handlinger, men Musik ryger ud af dokken og knappen dobler Overbliks
  scener.

**Anbefaling og valg: B.** Den løser begge ønsker direkte (farver og pasform), lærer man ikke noget nyt, og den spiller
sammen med iOS-appen: i design C (standard) er Kontrolrums bjælke den eneste nederst. I design B skjuler appen den med
`html.kr-native-tabs`.

## Det byggede (1.77.0)
- `public/ny/js/nav.js` har `DOCK_IC`: otte tegninger på et 24-gitter med 2 px streg, som inline SVG (skarpe ved 2x og 3x).
  Dokkens faner har `.cg-tab-ic.cg-ti[data-ti=<ord>]`. Farverne er base.css' slagsfarver: Overblik orange, Styring gul,
  Musik rød-pink, Huset grøn, Tjenester indigo, Drift blå, Mere grå, Apps lilla. En fastgjort app beholder sit eget logo.
- `public/ny/css/shell.css` har afsnittet »THE TAB BAR (1.77)«. `i.cg-dock-bar` er bjælkens materiale fra toppen og helt ned
  til kanten. Kapslerne er blevet rækker. Den aktive flise løftes 1 px, skaleres til 1.06 og får en ring i sin farve, mens de
  andre er en anelse dæmpede. Et tryk giver en flise, der trykkes ind (0.86). Med `prefers-reduced-motion` bevæger intet sig,
  og trykket svarer kun med farve.
- Mål (base.css): telefon 58 pt + `max(6, safe-b − 4)` (88 pt i appen på iPhone 15, 64 i Safari), tablet/Kiosk 68 +
  `max(8, safe-b)`, liggende telefon 44 + `max(4, safe-b − 4)` med ikon og ord ved siden af hinanden. Ordene centreres på
  tablets og Kiosk, og PC står efter en hårstreg.
- Telefon: `.cg-mere-apps` øverst i Mere-arket viser de fastgjorte apps. PC er stadig to tryk væk, som før bag Apps-knappen.
  Den runde Apps-knap vises kun, når der ikke er nogen Mere.
- iPad liggende (1024/1180 bred) har ingen dok: ordene står i topbjælken som før.
- Højden er ikke sparet: med musik i gang fylder strimmel + bjælke 150 pt på iPhone 15 i appen (før 142), fordi bjælken nu selv
  rummer hjemindikatoren. Gevinsten er pasform, større mål (77 × 58 pt mod 58 × 50) og ingen afkortede ord.

## iOS-appen 2.0 (kontrolrum-ios `docs/kontrolrum-aendringer.md`)
- `html.kr-native-tabs` skjuler `nav#tabBar` og `#cgNpStrip` og sætter `--tabs`/`--dock-h` til 0 (design B: appens egne faner).
- `html.kr-chrome-c .cg-brand{visibility:hidden}`: titlens plads bevares til appens statusø (design C).
- Profilmenuen har punktet »Appen …« (`data-cg="app-menu"`), når `window.__krPlatform === 'ios'`. Et rigtigt tryk sender
  `webkit.messageHandlers.kr.postMessage({type:'openAppMenu'})`. Appen bør holde op med selv at indsætte sin række, når
  `[data-cg="app-menu"]` findes.
- Porte og garageporte (`isGate` i `server/home.js`: device class gate/garage eller navnet port/garage/låge, aldrig
  gardiner) får `confirm`. »▲« spørger »Åbn <navn>?« i `public/app.js` og i Styring. Styring spørger i sin egen dialog på
  siden (som ved låse), så appens Face ID-vagt på `confirm()` kun gælder den klassiske vej.
- Adgangsnøgler (WebAuthn) er skjult i appen (`pkOk`): ingen »Log ind med Face ID«, låseskærmen viser adgangskoden direkte, og
  under Min konto henvises til appens egen Face ID-lås.
- Sikre områder: bjælken lægger selv `env(safe-area-inset-bottom)` til (`--safe-b`). Appen har
  `contentInsetAdjustmentBehavior = .never`, så det sker ikke dobbelt.

## Sådan tegnes og tjekkes det
```
node tools/dock-check.mjs --shots=<mappe>        # alle enheder, Safari + app, mørk + lys, stående + liggende (exit 1 ved fejl)
node docs/dock-skitser/serve.mjs &               # testserver til skitserne
node docs/dock-skitser/render.mjs <mappe> foer|A|B|C [--sheet] [--only=15,se]
python3 docs/dock-skitser/overview.py <mappe> <A|B|C|foer> <ud.png> "<titel>"
```
`PW_DIR` = mappe med `node_modules/playwright-core`, `CHROME` = Chrome. WebKit kører ikke på Kiosk (mangler libicu74), så
alt er Chromium med enhedernes egne Playwright-profiler (`isMobile`, touch, skala).
