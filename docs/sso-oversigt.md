# Altid logget ind – oversigt over login i Kontrolrum (1.66.0)

Ejerens ønske (2026-11-18): *"så ligeså snart de åbnes igennem kontrolrum skal de bare være logget ind"*.
Kontrolrums eget login er den eneste port. Bagved logger Kontrolrum selv ind i appen og holder sessionen på
serveren. Den kommer aldrig ud i browseren. Intet her ændrer, hvem der må hvad: en app åbnes kun logget ind for brugere,
der må se den og har retten "Åbne med automatisk login". Porte og `/open/` svarer stadig kun LAN, Tailscale og
Kontrolrums egen tunnel (`isLocalNet`/`viaTunnel`).

Oversigten indeholder ingen hemmeligheder. "Login gemt" er udledt af, hvilke tjenester der har fået en auto-login-port
(`proxy-ports.json`), og af README. `secrets.json` er ikke læst.

## Sådan logger Kontrolrum ind (kort)

| Måde | Hvordan | Apps |
|---|---|---|
| HTTP Basic | Brugernavn/adgangskode sættes på hvert kald (også websockets) | ruTorrent, Pink Browser, AdGuard Home |
| Login-opskrift | Kontrolrum logger ind på appens login (formular eller JSON), holder cookien på serveren og logger ind igen, når den udløber | Sonarr/Radarr, Tautulli, Overseerr, Spamfilter, FleetDeck, **Dantherm, Kiosk Warden (nye)** |
| Appen husker selv | Token i browserens `localStorage` eller OAuth, som en proxy ikke kan udfylde. Man logger ind én gang pr. adresse | Home Assistant, Jellyfin, Plex, Immich, Uptime Kuma, UniFi, Unraid, Ombi |
| Intet login | – | Glances, go2rtc, Ollama, Music Assistant, AdGuard Buddy, HA Smartdash |

## Oversigt pr. tjeneste

Forkortelser: **P** = egen auto-login-port (8480–8519), så appen kan vises inde i Kontrolrum. **Fane** = åbner i ny fane
(ekstern adresse uden gemt login, eller siden må ikke indlejres).

| Tjeneste | Adresse | Login-type | Automatisk i dag (1.65.0) | Hvad fejlede | Efter 1.66.0 / næste skridt |
|---|---|---|---|---|---|
| Spamfilter | LAN :18080, P | SSO-nøgle (1.70.0, Spamfilter 2.9: `POST /login/kontrolrum`, `aud:"spamfilter"`), ellers formular + CSRF + "Husk mig", bruger `kontrolrum` (admin, *Kun lokalt*, uden 2FA) | Ja, og holdes varm hvert 5. min | Via Cloudflare-tunnellen afviste Spamfilteret brugeren (Kun lokalt) ved password-login | Med SSO-nøglen sømløst også via tunnellen: sessionen er bundet til Kontrolrums IP. Uden nøgle som før. Se afsnittet om Spamfilter |
| FleetDeck | LAN :8585, P | JSON-login (`api/auth/login`) + CSRF-header, TOTP siden 2026-11-18 | Ja (uden `X-Fleetdeck`-headeren; FleetDeck tillader det kun, når der ikke sendes Origin) | Får brugeren 2FA, svarer FleetDeck `{twoFactor:"code"}` uden session, og auto-login holder stille op med "sendte ingen session". Det samme sker, hvis politikken kræver 2FA (`mustEnroll`) | Headeren sendes igen. 2FA og "skal sætte 2FA op" står med ord i Indstillinger og i app-bjælken. SSO-nøgle forberedt i Kontrolrum (feltet `ssoSecret`). Kræver API i FleetDeck, se nedenfor |
| Sonarr, Radarr | Seedhost (https), P | Servarr-formular | Ja | Kun GET blev gentaget efter nyt login | Nu også JSON-kald efter 401, og sessionen holdes varm |
| Tautulli | Seedhost, Fane | Formular (`auth/signin`) | Nej: opskrift findes, men intet login er gemt | Login-side i ny fane | Gem login under "Automatisk login", så får den port og vises inde i Kontrolrum |
| Overseerr | Seedhost, Fane | Lokalt login (e-mail) eller Plex-OAuth | Nej, intet login gemt | Login-side | Slå "Enable Local Sign-In" til i Overseerr, lav en lokal bruger og gem den i Kontrolrum. Ellers "Log ind én gang" |
| ruTorrent | Seedhost, P | HTTP Basic | Ja | – | Sømløst |
| Pink Browser | Seedhost, Fane | HTTP Basic | Nej, intet login gemt | Browserens login-boks | Gem login, så er den sømløs |
| Seedhost kundeområde | seedhost.eu (WHMCS), P | Formular med CSRF (WHMCS) | **Nej**, selvom der er et login gemt: det bruges som Basic, og det ignorerer WHMCS | Login-siden vises, selvom "Automatisk login" ser ud til at være slået til | Sæt "Login-metode" til "Appen husker selv" (WHMCS har "Husk mig"). En WHMCS-opskrift er ikke lavet: captcha/2FA og et eksternt firma |
| AdGuard Home (.15) og AdGuard Kiosk (.11) | LAN, P | Login-side, men tager også HTTP Basic | Kun hvis login er gemt under "Automatisk login". Statuslogin (`username`/`password`) blev ikke brugt | `login.html` inde i Kontrolrum | Statusloginet genbruges nu som Basic, så der gemmes ingen ny adgangskode (ikke afprøvet mod den rigtige AdGuard) |
| Dantherm | LAN .12:8080, P | JSON-login (`api/auth/login`, "Husk mig") | Nej | Login-side | **Program fra 1.78.0**: login-metoden sættes af sig selv. Gem en bruger under "Automatisk login" (gerne rollen *Bruger*) |
| Kiosk Warden | LAN .11:8080, P | Formular (`/login`, "Husk mig i 30 dage") | Nej | Login-side | **Program fra 1.78.0**: login-metoden sættes af sig selv. Gem login under "Automatisk login". Fjernstyring (noVNC) går gennem appens egen port |
| Home Assistant | ha.example.com (via Cloudflare), Fane | HA-login (token i `localStorage`, OAuth-flow) | Nej | Login én gang pr. browser (HA husker det) | Hint i app-bjælken. Forslag om token-ombytning nedenfor |
| Zigbee2MQTT, ESPHome, UniFi Protect, Bambu, Calefa, REO | Sider i HA (ingress), Fane | HA-login | Nej | Som HA | Følger HA |
| HA Mols, HA MBJ | Eksterne HA, Fane | HA-login | Nej | Som HA | Huskes af HA. Ingen ændring (familiens egne HA) |
| Jellyfin | LAN :8096, P | Eget login, token i `localStorage` | Nej | Login én gang **pr. adresse** (kontrolrum.local:8487 og 192.168.1.10:8487 er to adresser) | Hint "Log ind én gang – huskes herefter" |
| Plex (lokal) | LAN :32400, P | plex.tv-konto (OAuth-popup), token i `localStorage` | Nej | Som Jellyfin | Hint. Plex' "uden login fra LAN" (allowedNetworks) gælder ikke webappen |
| Plex · Seedhost, Ombi | Eksterne, Fane | plex.tv / eget login | Nej | – | Huskes af appen |
| Immich | LAN :8084, P | Eget login, HttpOnly-cookie + `immich_is_authenticated` | Nej | Login én gang | Hint. Cookies holdes nu adskilt pr. app. Forslag: API-nøgle-header, se nedenfor |
| Unraid | LAN .10, P | Login-formular (root) | Nej | Login én gang pr. session | Hint. Ingen opskrift: root-adgangskoden bør ikke ligge i Kontrolrum |
| UniFi · UDM-SE | LAN .1 (https), P | UniFi OS-login (JSON + CSRF-token, evt. MFA) | Nej | Cookie med `Secure`/`SameSite=None` over http blev afvist af browseren | `SameSite=None` bliver til `Lax` over http, så login inde i Kontrolrum huskes. Hint |
| Uptime Kuma | LAN .25:3001, P | Eget login (JWT i `localStorage`) | Nej | Login én gang | Hint |
| Scrypted | LAN .10:10443 (https), P | Eget login (cookie) | Nej | Over http blev `Secure`-cookies afvist | Cookien virker nu over http. Sæt `rememberLogin: true` på tjenesten for at få hintet |
| Glances (×2), go2rtc, Ollama, Music Assistant, AdGuard Buddy, HA Smartdash | LAN, P | Intet login set (200 uden login, prøvet 2026-11-18) | – (ikke nødvendigt) | – | Sømløst |
| Kalender (Google), GitHub-projekter | Internet, Fane | Google/GitHub-konto (OAuth); må ikke indlejres (X-Frame-Options) | – | Kan ikke vises inde i Kontrolrum | Uændret. Browserens egen Google/GitHub-session bruges |

## Hvad 1.66.0 lukker (generelt)

- **Cookies pr. app**: browseren har én cookie-krukke pr. *vært*, ikke pr. port. Alle apps på `kontrolrum.local:84xx`
  delte derfor cookies med hinanden. App A fik app B's session, og to apps med en cookie af samme navn (`session`,
  `TOKEN`) loggede hinanden ud. Nu får appens HttpOnly-cookies et præfiks i browseren (`kr.<id>.<navn>`). Proxyen giver
  appen navnet tilbage og sender aldrig en anden apps session videre. Cookies, som et script må læse (fx en CSRF-token
  eller Immichs `immich_is_authenticated`), beholder deres navn.
- **http i stedet for https**: `Secure` fjernes kun, når browseren kom over http. Over tunnellen (https) bliver den.
  `SameSite=None` uden `Secure` afvises af browseren og bliver derfor til `Lax` over http. Det virker i iframen, fordi den er
  samme site som Kontrolrum. `__Host-`/`__Secure-`-cookies får præfikset, så de ikke afvises over http.
- **Nyt login uden at brugeren mærker det**: GET/HEAD blev gentaget før. Nu bliver et kald med indhold (JSON, formular,
  højst 1 MB) også sendt igen efter et 401, fordi appen ikke har gjort noget med det. Det sker aldrig efter en
  omdirigering (fx "Log ud") og aldrig for appens egen login-formular.
- **Ingen login-storm**: når en helt ny session straks bliver afvist, logges der ikke ind igen i 30 sekunder. Det sker
  fx for Spamfilterets "Kun lokalt" via tunnellen.
- **Holdes varm**: alle login-opskrifter (ikke kun FleetDeck og Spamfilter) tjekkes hvert 5. minut, og der logges ind
  igen i forvejen.
- **Login-metode** kan vælges i panelet "Automatisk login" (admin), også for apps uden adapter. Feltet
  `rememberLogin: true/false` på en tjeneste styrer hintet.
- **App-bjælken** viser "Log ind én gang – huskes herefter", når Kontrolrum ikke kan logge ind for dig. En admin ser
  "Automatisk login fejler" med grunden, når en opskrift fejler (fx FleetDeck med 2FA). På telefonen står hintet på sin
  egen linje under bjælken.

## FleetDeck: 2FA og forslag til Kontrolrum-SSO

**Problem**: FleetDeck 3.x har TOTP. Har Kontrolrum-brugeren 2FA, svarer `POST api/auth/login` `200 {twoFactor:"code",
ticket}` uden cookie, og en proxy kan ikke taste koden. Kræver politikken 2FA for admins (`twofa_policy`), får en
bruger uden 2FA `mustEnroll: true` og en session, der kun må sætte 2FA op. Kontrolrum siger nu begge dele med ord, men
kan ikke komme forbi dem. Løsningen er et betroet håndtryk, der erstatter adgangskoden, så Kontrolrum ikke skal gemme
den.

**Ønsket API i FleetDeck** (Kontrolrum-siden er bygget og testet mod en falsk FleetDeck i `test/sso.test.js`):

1. **Indstillinger → Kontrolrum → "Log ind fra Kontrolrum"**: knappen "Lav SSO-nøgle" laver 32 tilfældige bytes,
   der vises én gang som hex. Den gemmes krypteret med DataProtection i stil med `TotpSecret`. "Ny nøgle" gør den gamle
   ugyldig med det samme, og "Slå fra" sletter den. Pr. bruger findes et flueben "Må logges ind fra Kontrolrum"
   (standard: fra). Valgfrit: en IP-liste over Kontrolrums afsendere (`192.168.1.28`, Docker-bridgen `172.31.250.0/24`).
2. **`POST /api/auth/kontrolrum`**. Headere: `Content-Type: application/json`, `X-Fleetdeck: 1`, ingen Origin
   (server-til-server). Body:
   ```json
   { "v": 1, "aud": "fleetdeck", "sub": "<FleetDeck-brugernavn>", "iat": 1763467200, "exp": 1763467260,
     "nonce": "<32 hex>", "sig": "<hex HMAC-SHA256(nøgle, tekst)>" }
   ```
   `tekst` = linjerne `kontrolrum-sso`, `v`, `aud`, `sub`, `iat`, `exp`, `nonce` adskilt af `\n`.
3. **FleetDeck tjekker** i denne rækkefølge og giver samme svartid ved alle afslag:
   - SSO er slået til (ellers `403 {error:"sso_disabled"}`).
   - Signaturen matcher, sammenlignet med `CryptographicOperations.FixedTimeEquals` (ellers `401 {error:"bad_signature"}`).
   - `aud == "fleetdeck"`, `iat` er højst 30 s i fremtiden, `exp` er ikke passeret og `exp - iat ≤ 120` (ellers `401 {error:"expired"}`).
   - `nonce` er ikke set de sidste 5 minutter (ellers `401 {error:"replay"}`).
   - Brugeren findes, er ikke låst og har fluebenet (ellers `401 {error:"unknown_user"}`).
   - Rate limit som `login` (ellers `429`).
4. **Ved succes** sker det samme som `Complete()`: `ws_session` sættes, og svaret er
   `200 {username, role, mustEnroll:false}`. Sessionen får `tfa=1`, fordi Kontrolrum selv kræver login (passkey/Face ID
   uden for LAN). Revisionsloggen får `login · kontrolrum-sso`. Hele endpointet afvises, hvis forespørgslen har
   `X-Forwarded-For`/`CF-Connecting-IP`, så det kun virker direkte fra Kontrolrum.
5. **Kontrolrum**: læg nøglen i FleetDeck-tjenestens "API-nøgler" som **SSO-nøgle** og brugernavnet under
   "Automatisk login". Adgangskoden kan så fjernes. En FleetDeck uden endpointet (404/405) får adgangskoden, hvis
   den stadig er gemt.

## Spamfilter

- **Med SSO-nøgle (1.70.0, kræver Spamfilter 2.9)**: Kontrolrum signerer en kort engangspåstand i stedet for at poste
  adgangskoden – samme format som FleetDeck, nu fælles i `ssoAssertion(secret, sub, aud)` i `server/formlogin.js`:
  ```json
  { "v": 1, "aud": "spamfilter", "sub": "kontrolrum", "iat": 1763467200, "exp": 1763467260,
    "nonce": "<32 hex>", "sig": "<hex HMAC-SHA256(nøgle, tekst)>" }
  ```
  `POST <spamfilter>/login/kontrolrum` som JSON, uden Origin og uden proxy-headere. Spamfilteret svarer 200 + sessions-
  cookien, og den session må bruges for en *Kun lokalt*-bruger, også når Kontrolrum selv er åbnet gennem
  Cloudflare-tunnellen, men **kun fra Kontrolrums IP** (en kopieret cookie, der bruges direkte på tunnel-adressen,
  logges ud). Adgangskoden til *Kun lokalt*-brugere virker stadig kun hjemme.
  - Svar og tekster: 404 = Kontrolrums IP er ikke sat i Spamfilteret, eller Spamfilteret er ældre end 2.9. Så bruges
    adgangskoden, hvis den stadig er gemt. 403 = SSO slået fra. 401 `unknown_user` = brugeren mangler fluebenet. 401
    ellers = forkert eller gammel nøgle. 429 = for mange forsøg (10 pr. 5 min).
  - **Opsætning én gang**: Spamfilter → Indstillinger → Kontrolrum → **Lav SSO-nøgle**, skriv **Kontrolrums IP-adresse**
    (den adresse Spamfilteret ser Kontrolrum fra; kortet viser den ved "Seneste afviste forsøg", hvis den mangler),
    Brugere → `kontrolrum` → **Må logges ind fra Kontrolrum**. I Kontrolrum: Spamfilter-tjenesten → **Automatisk login →
    SSO-nøgle**. Adgangskoden kan derefter fjernes.
- **Uden SSO-nøgle**: login-opskriften (CSRF-token fra `/login`, "Husk mig", bruger `kontrolrum` uden 2FA og med *Kun
  lokalt*) logger ind på LAN og Tailscale. Sessionen bliver på serveren og fornyes, logges ind igen efter "Log ud" eller
  udløb og holdes varm hvert 5. minut.
- **Via Cloudflare-tunnellen uden SSO-nøgle** (`kontrolrum.example.com`): Kontrolrum sender ærligt Cloudflare-headerne
  (`CF-Ray` m.fl.) videre. Spamfilteret ser derfor kaldet som udefra og lukker en password-session for en *Kun
  lokalt*-bruger (`login_blocked_external` i revisionsloggen). 1.66.0 fjernede login-stormen.

## Dantherm og Kiosk Warden

- **Med SSO-nøgle (Dantherm 1.7, Kiosk Warden med `POST /login/kontrolrum`)**: samme påstand som ovenfor, med `aud:"dantherm"`
  til `POST <dantherm>/api/auth/kontrolrum` og `aud:"kioskwarden"` til `POST <warden>/login/kontrolrum`. Brugernavn og
  SSO-nøgle er nok; adgangskoden kan fjernes.
- **Svar**: 404 = Kontrolrums IP er ikke sat i appen (så bruges adgangskoden, hvis den er gemt). 403 = SSO slået fra. 401
  `unknown_user` = brugeren mangler fluebenet. 401 ellers = forkert eller gammel nøgle. 429 = for mange forsøg (10 pr. 5 min).
  En version uden SSO svarer 401 `login_required` (Dantherm) eller en omdirigering (Kiosk Warden); så bruges adgangskoden.
- **Kontrolrums IP**: appen ser den adresse, Kontrolrum kalder fra, ofte `192.168.1.28` eller en Docker-gateway. Står den forkert,
  vises den afviste adresse under "Seneste afviste forsøg" i appen og med kommandoen `status`.
- **Parring**: kommandoerne skriver kun nøglen på stdout, så den kan sendes direkte videre.
  - Dantherm (på Pi'en): `sudo -u passivelink-webui env DANTHERM_WEBUI_AUTH_FILE=/var/lib/dantherm-hch5-ha/webui-auth.json /opt/dantherm-passivelink-webui/venv/bin/python /opt/dantherm-passivelink-webui/kontrolrum_sso.py kontrolrum-sso <bruger> --peer <kontrolrums-ip>`
  - Kiosk Warden (på kiosken, som kiosk-brugeren): `python3 ~/kiosk/webui/kontrolrum_sso.py kontrolrum-sso <bruger> --peer <kontrolrums-ip>`

## Hvem påstanden gælder (1.104.0)

`sub` er den Kontrolrum-bruger, der åbner appen, oversat til brugernavnet i appen, når admin har koblet personen under
**Tjenester → <tjeneste> → Login → Brugere i …** (`svc.ssoUsers` i `services.json`: Kontrolrum-bruger-id → navn). Uden kobling
er `sub` brugeren under "Automatisk login" (fx `kontrolrum`). Det gælder alle fire SSO-apps (FleetDeck, Spamfilter, Dantherm,
Kiosk Warden). Sessionen holdes pr. Kontrolrum-bruger (`jarKey` i `server/formlogin.js`), så to personer aldrig deler en
session; en koblet person falder aldrig tilbage til den gemte adgangskode. Retten "Automatisk login" afgør stadig, hvem der
logges ind; appen afgør med sit eget flueben, hvilke af dens brugere Kontrolrum må logge ind som. Uden SSO (nøglen fjernet,
en anden login-metode) logges en koblet person ikke ind (`mayAutoLogin` er falsk), så de ser appens egen login-side. Den
fælles session holdes kun varm som status for "Automatisk login" (den gemte bruger); ingen trafik går gennem den i en SSO-app.

## Forslag, der ikke er bygget (kræver ejerens valg)

- **Home Assistant uden login** (token-ombytning): Kontrolrum har allerede en HA-token. Proxyen kunne servere HA på en
  egen port med en *falsk* token i `localStorage.hassTokens` og bytte den til den rigtige i websocket-`auth`-beskeden og
  i `Authorization`-headere. Den rigtige token forlader så aldrig serveren. Det kræver, at HA-tjenesten peger på
  LAN-adressen, og at HA-brugeren bag tokenen er den, familien må være. Alternativet er HA's `trusted_networks` med
  Kontrolrums IP (`192.168.1.28`) og `allow_bypass_login`. Det er enklere, men så kan alt fra den IP logge ind uden kode.
- **Immich**: API-nøgle som header (`x-api-key`) i stedet for adgangskode. Webappen skal først afprøves med det.
- **UniFi OS**: JSON-login + `X-CSRF-Token`. Det kræver en lokal admin uden MFA, så det frarådes.
- **Unraid**: en opskrift er let, men den kræver root-adgangskoden i Kontrolrum. Den er derfor ikke lavet.
