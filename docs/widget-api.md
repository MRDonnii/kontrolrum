# Kontrolrums widget-API (1.73.0)

Kontrakten mellem Kontrolrum og iOS-appens widgets, låseskærm, StandBy og Kontrolcenter. Design og baggrund:
`kontrolrum-ios/docs/widgets-arkitektur.md`. Kontrolrum sender **aldrig push**: widgets henter selv (tidslinjen) eller får
data fra appen, mens den er åben.

Alt herunder er stabilt i version 1 (`"v": 1` i svarene). Nye felter kan komme til; appen skal ignorere felter, den ikke kender,
og tåle `null` i alle felter med data fra Home Assistant.

---

## 1. Enhedsnøgler

En enhedsnøgle (`kr_dev_` + 43 tegn base64url, 256 bit) laves i Kontrolrum under **Indstillinger → Enheder → Tilføj enhed**.
Den vises **én gang** som tekst og som QR-kode. Serveren gemmer kun et SHA-256-hash (`devices.json`, chmod 600), ligesom sessioner.

| Felt | Betydning |
|---|---|
| navn | fx "Annas iPhone". Står i hændelsesloggen ved hver handling: "Annas iPhone (widget): Sluk alt lys" |
| ejer | en Kontrolrum-bruger. Nøglen kan aldrig mere end ejeren: ejerens rettigheder tjekkes ved hvert kald |
| omfang | `read`, `cameras`, `actions` (se nedenfor) |
| kameraer | de kameraer, nøglen må hente stillbilleder fra (kun med `cameras`) |
| handlinger | tilladelseslisten `"<styring>:<handling>"`, fx `"lock.hoveddor:lock"` (kun med `actions`) |

- **Tilbagekald** gør nøglen ugyldig med det samme (svar `401 revoked`). Listen viser sidst brugt, fra hvilken IP, og om det
  var hjemme eller udefra. Oprettelse og tilbagekaldelse logges i Hændelser (art "Enheder").
- Ejeren skal have retten **Styre ting** (eller være administrator) for at handlinger virker; kameraer kræver feltet
  **Kameraer**; forbrug og bil kræver **Energi & bil**; døre, låse, alarm og kalender kræver **Hjem**; nede-tjenester kræver
  **Server & netværk**. Mangler ejeren en rettighed, er den del `null` i svaret (ingen fejl).

### Omfang

| Omfang | Giver |
|---|---|
| `read` | `GET /api/widget/catalog`, `GET /api/widget/summary` (status, forbrug, tilstand for tilladte styringer) og `GET /api/widget/tray` |
| `status` | Kun `GET /api/widget/tray` (tjenesternes tilstand). Skrivebordsappens egen nøgle (afsnit 5) |
| `cameras` | `GET /api/widget/camera/<id>.jpg` for de valgte kameraer |
| `actions` | `POST /api/widget/action` for præcis de valgte `styring:handling`-par |

### API-nøgler til programmer (1.102.0)

Til programmer (fx et Home Assistant-script, der læser `/api/widget/summary`) laver en administrator en **API-nøgle** under
**Indstillinger → Adgang for programmer → Ny API-nøgle**. Den bruger de samme endepunkter, grænser og ejer-loft som en
enhedsnøgle, men uden QR-parring og uden håndplukket liste:

- Format `kr_` + 43 tegn base64url (`kr_dev_`-nøgler virker uændret). Kun SHA-256 og de sidste 4 tegn gemmes (`devices.json`,
  `kind: "program"`), og nøglen vises én gang.
- Navn, ejer (den administrator der laver den), **rettighed**, **kun fra hjemmenetværket** (standard: til) og **udløber**
  (aldrig / 30 / 90 / 365 dage).

| Rettighed | Omfang |
|---|---|
| Kun læse (`read`) | `read` + `status`: catalog, summary og tray |
| Læse og styre (`control`) | + `actions` på alle styringer ejeren må bruge – **aldrig** de følsomme (lås op, åbn port): `403 sensitive` |
| Administrator (`admin`) | + `cameras` (alle kameraer ejeren må se) |

- "Kun fra hjemmenetværket": kald gennem Cloudflare-tunnellen (eller med dens headere) giver `403 outside_key`.
- En udløbet nøgle giver `401 expired`, en slettet `401 revoked`.
- Listen viser navn, `kr_…<sidste 4>`, rettighed, oprettet (af hvem), sidst brugt + IP og mærket **Ubrugt i 90 dage**.
  Under listen står **Sidst afvist** (tid, IP, årsag og nøglens navn, hvis den er kendt – aldrig nøglen selv).
- Oprettelse, sletning og handlinger logges i Hændelser med nøglens navn: "Home Assistant (API-nøgle): Køkken Loft tændt".
- Session-endepunkterne (kun administratorer): `GET /api/apikeys` (listen, aldrig hash eller nøgle), `POST /api/apikeys`
  `{ name, level, lanOnly, expiresDays }` → `{ key, token }` (eneste gang nøglen sendes), `DELETE /api/apikeys/<id>`.

### QR-koden (parring)

QR-koden og teksten under den indeholder en URL:

```
kontrolrum://pair?v=1&n=<navn>&t=<nøgle>&home=<adresse hjemme>&out=<adresse udefra>
```

Alle værdier er URL-kodede. `home` er fx `http://192.168.1.10:8470`, `out` fx `https://kontrolrum.example.com`. En af dem kan
mangle (tom). Appen gemmer nøglen i nøgleringen (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`, fælles nøglering-gruppe).

**Fra appen uden QR:** appen kan lave nøglen selv inde i webvisningen (brugerens session, samme oprindelse):

```js
await fetch('/api/devices', { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'Annas iPhone', scopes: ['read', 'cameras'], cameras: ['indgang'], actions: [] }) }).then(r => r.json())
// → { device: {…}, token: 'kr_dev_…', pairUrl: 'kontrolrum://pair?…', qrSvg: '<svg …>' }
```

En almindelig bruger kan kun lave nøgler til sig selv; en administrator kan angive `userId`. Valgfrit: `home` og `out`
(adresserne i parringslinket; standard er Indstillinger → Enheder). Endepunkterne med session:

| Kald | |
|---|---|
| `GET /api/devices/options` | de kameraer og styringer, brugeren kan vælge (samme form som `catalog`), brugerne (kun admin) og adresserne |
| `GET /api/devices` | enhederne (admin: alle; ellers egne), med `lastUsed`, `lastIp`, `lastOutside`, `revoked` – aldrig nøglen eller hashet |
| `POST /api/devices` | opret (svaret ovenfor – det eneste sted, nøglen findes i klartekst) |
| `DELETE /api/devices/<id>` | tilbagekald |

---

## 2. Kald

Alle kald under `/api/widget/` sendes med

```
Authorization: Bearer kr_dev_…
```

- **Cookies bruges aldrig** her: en gyldig `kr_session` uden Bearer-nøgle giver `401`. Kaldene går uden om browserens
  session, Face ID-lås og login-logik.
- Kontrolrums regel om kun lokale kald gælder stadig (LAN, Tailscale 100.64/10, lokal IPv6). Udefra kommer kaldet
  gennem Cloudflare-tunnellen (afsnit 4).
- Svar er JSON (UTF-8), undtagen kamerabilledet. Fejl har altid formen `{ "error": "<dansk tekst>", "code": "<kode>" }`.

### Fejlkoder

| HTTP | `code` | Hvornår |
|---|---|---|
| 401 | `unauthorized` | ingen, ukendt eller forkert nøgle |
| 401 | `revoked` | nøglen er tilbagekaldt, eller ejeren er slettet → appen bør bede om ny parring |
| 401 | `expired` | API-nøglen er udløbet |
| 403 | `outside_key` | API-nøgle med "kun fra hjemmenetværket" brugt udefra |
| 403 | `sensitive` | API-nøgle forsøgte en følsom handling (lås op, åbn port) – kræver altid en person |
| 403 | `scope` | nøglen har ikke omfanget (fx `cameras`) |
| 403 | `not_allowed` | styringen/handlingen/kameraet er ikke på nøglens liste, findes ikke længere, eller ejeren må ikke |
| 403 | `confirm_required` | følsom handling uden `"confirmed": true` |
| 403 | `auth_required` | følsom handling uden frisk `"auth": "faceid"` + `authAt` |
| 403 | `outside` | følsom handling udefra (via Cloudflare-tunnellen) – kun hjemme eller over Tailscale |
| 400 | `bad_request` | ugyldig JSON, ukendt værdi |
| 404 | `not_found` | ukendt endepunkt |
| 429 | `rate_limited` | for mange kald; `Retry-After` (sekunder) står i svaret |
| 502 | `no_image` | kameraet gav intet billede |
| 503 | `ha_offline` | ingen forbindelse til Home Assistant (handlinger) |

### Grænser pr. nøgle

- Læsning (`catalog`, `summary`, `camera`): **60 pr. minut**.
- Handlinger: **10 pr. minut**.
- Forkerte nøgler: 20 pr. 10 minutter pr. IP, derefter `429` for den IP.

---

## 3. Endepunkter

### `GET /api/widget/catalog` (omfang `read`)

Til valgene i "Rediger widget" (`EntityQuery`).

```json
{
  "v": 1,
  "device": { "id": "d_3f9a…", "name": "Annas iPhone", "owner": "Anna", "scopes": ["read", "cameras", "actions"] },
  "cameras": [{ "id": "indgang", "name": "Indgang" }],
  "controls": [
    { "id": "lock.hoveddor", "name": "Hoveddør", "kind": "lock", "area": "Entré", "ops": ["lock", "unlock"], "sensitive": ["unlock"] },
    { "id": "lights_off", "name": "Sluk alt lys", "kind": "alloff", "ops": ["run"], "sensitive": [] },
    { "id": "vent", "name": "Ventilation", "kind": "vent", "ops": ["cycle", "set"], "sensitive": [], "values": ["auto", "1", "2", "3", "4"] }
  ],
  "urls": { "home": "http://192.168.1.10:8470", "outside": "https://kontrolrum.example.com" }
}
```

Kun kameraer og styringer på nøglens lister, og kun `ops`, der er tilladt for nøglen. Uden omfanget `cameras`/`actions` er
listen tom.

### `GET /api/widget/summary?parts=status,usage,controls,cameras&controls=id1,id2` (omfang `read`)

- `parts` (valgfri): kommaliste af `status`, `usage`, `controls`, `cameras`. Standard: alle.
- `controls` (valgfri): kun disse styringer (højst 16). Standard: alle på nøglens liste.
- Svaret er kompakt (typisk 1–4 KB, altid under 10 KB) og har `ETag` og `Cache-Control: private, max-age=60`.
  Send `If-None-Match: <etag>` → `304` uden indhold, når intet er ændret.
- `at` er tidspunktet (ms siden 1970), hvor *dette indhold* først blev set; ved uændret indhold er det det samme som før.

```json
{
  "v": 1,
  "at": 1763460000000,
  "outside": false,
  "status": {
    "ha": true,
    "alerts": { "down": 1, "warn": 0, "items": [{ "name": "Sonarr", "state": "down" }] },
    "doors": {
      "open": [{ "id": "binary_sensor.terrassedor", "name": "Terrassedør", "kind": "door", "since": 1763459000000 }],
      "unlocked": [{ "id": "lock.hoveddor", "name": "Hoveddør", "state": "unlocked" }],
      "covers": [{ "id": "cover.garageport", "name": "Garageport" }],
      "counts": { "open": 1, "unlocked": 1, "covers": 1 },
      "alarm": "disarmed"
    },
    "car": { "name": "Bil", "battery": 64, "range": 312, "plugged": true, "charging": true, "limit": 80, "status": "charging", "finish": 1763480000000 },
    "weather": { "condition": "cloudy", "temp": 7.2, "outdoor": 6.8 },
    "next": { "summary": "Tandlæge", "start": "2026-11-18T16:00:00+01:00", "allDay": false, "calendar": "Familie" }
  },
  "usage": {
    "el": {
      "unit": "kWh", "today": 12.3, "yesterdaySame": 11.0, "yesterdayTotal": 19.2, "diffPct": 12,
      "powerW": 1234, "price": 2.31, "priceUnit": "kr/kWh",
      "hours": { "today": [0.4, 0.3, "…24 tal, null = ingen data / ikke endnu"], "yesterday": ["…24 tal"] }
    },
    "heat": {
      "unit": "kWh", "today": 40.1, "yesterdaySame": 38.0, "yesterdayTotal": 61.0, "diffPct": 6, "powerKw": 3.2,
      "hours": { "today": ["…24"], "yesterday": ["…24"] }
    }
  },
  "controls": [
    { "id": "lock.hoveddor", "name": "Hoveddør", "area": "Entré", "kind": "lock", "state": "locked", "on": false, "ops": ["lock", "unlock"], "sensitive": ["unlock"] },
    { "id": "light.kokken_loft", "name": "Loft", "area": "Køkken", "kind": "light", "state": "on", "on": true, "ops": ["toggle"], "sensitive": [] },
    { "id": "vent", "name": "Ventilation", "area": null, "kind": "vent", "state": "2", "label": "Niveau 2", "on": true, "ops": ["cycle"], "sensitive": [], "values": ["auto", "1", "2", "3", "4"] }
  ],
  "cameras": [{ "id": "indgang", "name": "Indgang", "last": { "t": 1763459520000, "text": "Indgang: Person" } }]
}
```

Regler for felterne:
- En del, ejeren ikke har ret til, eller som ikke er sat op, er `null` (fx `"car": null`). Tal er afrundet (kWh 0,01, W 1).
- `hours.today[h]` er kWh i time `h` (dansk tid, 0–23). Den igangværende time er måleren nu minus de færdige timer.
  Timer efter nu er `null`. `yesterdaySame` = i går til samme klokkeslæt (inkl. brøkdelen af den igangværende time).
- `diffPct` = (today − yesterdaySame) / yesterdaySame × 100, afrundet; `null` hvis i går er 0 eller mangler.
- `controls[].state` er Home Assistants tilstand (`on`/`off`, `locked`/`unlocked`/`jammed`, `open`/`closed`, scener: tidspunkt,
  scripts: `on` mens de kører). `on` er det, en knap skal vise som "tændt" (hvid flise): lys tændt, lås **ulåst**, port åben,
  script i gang, ventilation ikke på auto. `state` er `"unavailable"`, hvis HA ikke kender den lige nu.
- `alerts.items` og `doors.open/unlocked/covers` har højst 5 elementer hver; det fulde antal står i `down`/`warn` og `doors.counts`.
- `name` på lys, låse og porte er kort inden for rummet (som i Styring: "Loft" i Køkken); `area` er rummet. Vis fx
  "Køkken · Loft", når der er plads.
- `doors` er listen fra Forlad huset (døre/vinduer åbne, ulåste låse, åbne porte, alarm), uden bilernes egne døre.

### `GET /api/widget/camera/<id>.jpg?w=<px>` (omfang `cameras`)

- Kun kameraer på nøglens liste (ellers `403 not_allowed`).
- `w` = ønsket bredde i pixels (widgettens pixelstørrelse, fx `1014`). Rundes op til nærmeste af 240, 360, 480, 640, 800, 1024,
  1280 (standard 640). Billedet nedskaleres hos go2rtc/Home Assistant, så det typisk fylder 30–90 KB.
- Serveren gemmer seneste billede pr. kamera og bredde i **60 s**. Svaret har `Last-Modified` (optagetidspunktet),
  `ETag`, `Cache-Control: private, max-age=60` og `X-Kr-Captured: <ms>`. `If-None-Match` → `304`.
- Vis altid tidspunktet ("Stillbillede · 9.38"): det er et stillbillede, ikke live.

### `POST /api/widget/action` (omfang `actions`)

```json
{ "entity": "lock.hoveddor", "action": "unlock", "confirmed": true, "auth": "faceid", "authAt": 1763460000000, "nonce": "8c1f…" }
```

| Felt | |
|---|---|
| `entity` (eller `control`) | styringens `id` fra `catalog` |
| `action` (eller `op`) | en af styringens `ops` |
| `value` | kun til `vent:set`: en af `values` |
| `confirmed` | `true` kræves til følsomme handlinger (andet tryk) |
| `auth`, `authAt` | `"faceid"` og tidspunktet (ms) for Face ID/kode – kræves til følsomme handlinger, højst 120 s gammelt |
| `nonce` | valgfri, 8–64 tegn. Samme nonce inden for 10 min udføres ikke igen, men svarer `{"ok": true, "duplicate": true}` |

Svar `200`:

```json
{ "ok": true, "control": { "id": "lock.hoveddor", "kind": "lock", "state": "unlocked", "on": true, "ops": ["lock", "unlock"], "sensitive": ["unlock"] }, "changed": true }
```

`control` er tilstanden efter op til 2 s; `changed: false` betyder, at HA ikke har meldt ændringen endnu (vis den forventede
tilstand, og genindlæs tidslinjen lidt senere).

**Styringer og handlinger:**

| `kind` | id | `ops` | Følsom |
|---|---|---|---|
| `lock` | `lock.*` | `lock`, `unlock` | `unlock` |
| `light` | `light.*` | `toggle`, `on`, `off` | – |
| `cover` | `cover.*` (garage, port, dør) | `open`, `close`, `stop` | `open` |
| `scene` | `scene.*` | `activate` | – |
| `script` | `script.*` (fx "Forlad huset", "Godnat") | `run` | – |
| `vent` | `vent` | `cycle` (Auto → 1 → 2 → 3 → Auto), `set` (`value`) | – |
| `alloff` | `lights_off` | `run` (sluk alt lys i huset) | – |

**Følsomme handlinger** (lås op, åbn port):
1. Nøglen skal have præcis den handling på listen (fx `lock.hoveddor:unlock`) – den vælges aldrig som standard.
2. `confirmed: true` (andet tryk i widgetten) – ellers `403 confirm_required`.
3. `auth: "faceid"` og `authAt` inden for 120 s – ellers `403 auth_required`. Serveren kan ikke selv kontrollere Face ID;
   feltet betyder, at appens intent kørte med `IntentAuthenticationPolicy.requiresAuthentication`.
4. **Aldrig udefra:** kommer kaldet gennem Cloudflare-tunnellen (`CF-Connecting-IP`, `CF-Ray` eller Cloudflare Access-headere),
   svarer serveren `403 outside`. Hjemme (LAN) og over Tailscale er det tilladt.

Hver handling logges i Hændelser med enhedens navn ("Annas iPhone (widget): Hoveddør låst op"), også afviste følsomme forsøg.

---

## 4. Udefra: Cloudflare Access-servicenøgle

Kontrolrum ændres ikke for at virke udefra; det ser kun tunnellen. Cloudflare tjekker servicenøglen, Kontrolrum tjekker
enhedsnøglen. To lag: en lækket Cloudflare-nøgle giver intet uden enhedsnøglen, og omvendt.

Opsætning i Cloudflare (vises også under Indstillinger → Enheder):
1. **Zero Trust → Access controls → Service credentials → Service Tokens → Create Service Token.** Navn fx
   "Kontrolrum widget – Annas iPhone" (én pr. enhed). Kopiér **Client ID** og **Client Secret** (vises kun én gang).
2. **Access controls → Applications → Add an application → Self-hosted.** Domæne = Kontrolrums offentlige navn, sti
   `api/widget/*`. Den mere præcise sti vinder over den almindelige Kontrolrum-applikation (GitHub-login), som bliver ved med
   at gælde resten.
3. Politik på den nye applikation: **Action = Service Auth**, regel **Include → Service Token → (nøglen fra trin 1)**.
4. Appen sender på alle kald til den offentlige adresse:
   ```
   CF-Access-Client-Id: <Client ID>.access
   CF-Access-Client-Secret: <Client Secret>
   Authorization: Bearer kr_dev_…
   ```
5. Mistes telefonen: tilbagekald enhedsnøglen i Kontrolrum **og** slet servicenøglen i Cloudflare. Servicenøgler udløber
   (standard 1 år); Cloudflare kan advare før.

Hjemme kaldes `home`-adressen uden Cloudflare-headere. Alternativ uden Cloudflare: Tailscale (100.x-adressen), som Kontrolrum
allerede tillader – også til følsomme handlinger.

---

## 5. Kort for appen

| Brug | Kald | Hvor tit |
|---|---|---|
| Status/styring | `summary?parts=status,controls&controls=…` | tidslinje +15 min, nat +60 min |
| Forbrug | `summary?parts=usage` | +20 min |
| Kamera | `camera/<id>.jpg?w=<px>` + `summary?parts=cameras` | +20 min, ikke om natten i StandBy |
| Knap | `action` | ved tryk (tæller ikke i WidgetKits budget) |
| Konfiguration | `catalog` | når "Rediger widget" åbnes |

Gem `ETag` pr. URL og send `If-None-Match`. Ved `401 revoked`: vis "Enheden er tilbagekaldt – par igen i appen".

---

## 5. Skrivebordsappens bakkeikon

Skrivebordsappen viser tjenesternes tilstand i bakken, også når vinduet er skjult og ingen side er åben. Den bruger sin egen
enhedsnøgle med omfanget `status`, som kun kan læse `GET /api/widget/tray`.

### Nøglen (med sidens session)

| Kald | |
|---|---|
| `GET /api/desktop/status-key?machine=<navn>` | `{ user, device, revoked }`: brugerens id, den aktive nøgles id for maskinen (eller `null`), og om nøglen er tilbagekaldt |
| `POST /api/desktop/status-key` `{ machine, enable? }` | Laver maskinens nøgle og erstatter en tidligere: `{ user, device: { id, name }, token }`. Højst 6 pr. bruger pr. time |

- Nøglen står under **Indstillinger → Enheder** som "Kontrolrum-appen på <maskine>", med "kun tjenestestatus".
- **Tilbagekald** virker også her: Så svarer `POST` `409 revoked`, indtil brugeren selv beder om adgang igen i appen (`enable: true`).
- Svaret på `POST` er det eneste sted, nøglen findes i klartekst. Appen gemmer den i styresystemets nøglering.

### `GET /api/widget/tray` (omfang `status` eller `read`)

```json
{
  "v": 1,
  "at": 1763460000000,
  "ha": true,
  "access": true,
  "services": {
    "total": 50, "up": 48, "warn": 0, "down": 2, "unknown": 0, "problems": 2,
    "text": "48 oppe · 2 nede",
    "items": [{ "id": "sonarr", "name": "Sonarr", "state": "down", "label": "Nede" }]
  }
}
```

- Tallene er de samme som sidens: `text` er linjen under Tjenester, og `problems` er tallet på Drift. `items` er højst 20, de nede først.
- `access: false` og `services: null`: ejeren har ikke **Server & netværk**.
- Tjenester, der kun måles fra browseren (`probe: "browser"`), tæller som "måles ikke", medmindre de har en anden kilde.
- `Cache-Control: no-store`. Appen spørger hvert 45. sekund, så grænsen på 60 kald i minuttet rækker.
