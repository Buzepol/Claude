# Buzepol Marker Logger — handleiding

Met de Marker Logger plaats je tijdens een opname markers met een tijdstempel: via de Stream Deck (Bitfocus Companion 5),
in de browser op de Mac, of op een telefoon of tablet. Na afloop exporteer je ze naar Premiere Pro. De markers staan dan
op het juiste frame van je opname.

- Werkt volledig **zonder internet**. Is er wel verbinding, dan synchroniseert hij met `tools.buzepol.nl/markers`.
- Een marker wordt altijd eerst lokaal opgeslagen. Netwerk of sync kan het plaatsen van een marker nooit blokkeren.

---

## 1. Downloaden en eerste start (Mac)

1. Log in op **https://tools.buzepol.nl/markers/download/** en download `buzepol-markers-<versie>.zip`.
2. Pak de zip uit en zet de map `BuzepolMarkers` in je **eigen Programma's-map** (`~/Applications`; maak die aan als
   hij nog niet bestaat). Niet in Documenten, Bureaublad, Downloads of iCloud Drive: daar blokkeert macOS de
   autostart. Verplaats de map later liever niet (de autostart verwijst ernaar).
3. **Gatekeeper (eenmalig):** macOS blokkeert gedownloade scripts. Kies één van deze twee manieren:
   - Klik met rechts op `start.command`, kies **Open** en klik nog eens op **Open**.
   - Of haal in Terminal het quarantaine-kenmerk van de hele map af:
     ```bash
     xattr -dr com.apple.quarantine ~/Applications/BuzepolMarkers
     ```
4. Dubbelklik `start.command`. Bij de **eerste** start downloadt het script de Node.js-runtime (v26 LTS, ±50 MB) van
   nodejs.org, controleert de SHA-256 en zet hem in `BuzepolMarkers/runtime/`. Daarna is er nooit meer internet nodig.
   Een al geïnstalleerde systeem-Node wordt genegeerd. Geen `sudo`, geen Homebrew.
5. De browser opent `http://127.0.0.1:8787/`. Kies een **admin-wachtwoord** (min. 8 tekens).

Geen internet bij de eerste start? Het script legt uit wat je kunt doen: kopieer de map `runtime` van een andere Mac
waarop de Marker Logger al gedraaid heeft, of zorg voor de mirror op tools.buzepol.nl (zie §8.4).

**Waar staat mijn data?** In `~/Library/Application Support/BuzepolMarkers/`:

| Bestand/map | Inhoud |
|---|---|
| `markers.sqlite` | De database (sessies, knoppen, markers) |
| `config.jsonc` | Instellingen met uitleg in commentaar |
| `backups/` | Dagelijkse backup van de database, de laatste 14 dagen |
| `logs/server.log` | Serverlog (`launchd.log` bij autostart) |
| `app-backups/` | Backup van de app-code van vóór elke update |

Updates en een nieuwe download laten deze map ongemoeid.

## 2. Werken met de Live-pagina

- **Sessie** = één opname. Start er een op de Live-pagina: geef een naam, de framerate, eventueel drop-frame en de
  **clip-start-timecode** (de TOD-timecode waarop de opname begint). Er is per instance precies één actieve sessie.
- **Knoppen**: tik op een gekleurde knop om een marker te plaatsen. Sneltoetsen: **spatie** = eerste knop, **1–9** =
  knoppen in volgorde.
- De **markerlijst** werkt elke seconde bij. Klik op een naam of notitie om die te bewerken (Enter = opslaan, Esc =
  annuleren). Je kunt ook de kleur wijzigen of een marker verwijderen. "Ongedaan maken" verwijdert de laatste marker.
- Bovenaan zie je de **TOD-klok** (incl. offset) en de **positie in de clip**.
- Rechtsboven staat de **sync-status**: `sync uit`, `gesynct`, `n te syncen` of `offline`. Ga er met de muis op staan
  voor het tijdstip van de laatste sync en een eventuele fout.

### Timing en kalibratie

- De tijd van een marker is het moment waarop de **server** het verzoek ontvangt (Mac-klok, ms-precisie).
- Effectieve marker-TOD = servertijd + **klok-offset** van de sessie.
- Loopt de camera of recorder niet gelijk met de Mac? Ga naar *Sessies → (sessie) → Klok kalibreren*. Houd de camera
  naast het scherm, klik **Vastleggen** en typ de timecode die de camera op dat moment toonde. De offset wordt berekend;
  klik daarna op **Opslaan**.
- Is de Mac lang offline geweest, dan kan de klok wat verlopen zijn (macOS synchroniseert via NTP zodra er internet is).
  Kalibreer in dat geval vlak voor de opname.
- **Drop-frame** (29,97/59,94 DF) wordt exact berekend.
- **Let op bij 23,976 / 29,97 / 59,94 zonder drop-frame (NDF):** een NDF-timecode loopt 0,1% langzamer dan de
  wandklok (±3,6 s per uur). Recorders die NDF-TOD gebruiken, springen meestal elke seconde mee met de klok. Daar gaat
  de Marker Logger ook van uit. Twijfel je, gebruik dan DF of kalibreer met de offset.
- Markers buiten de clip (vóór de start of na de duur) worden **gemarkeerd, niet verwijderd**.
- Gaat een opname over middernacht (bijv. start 23:50), dan krijgen markers na 00:00 de juiste positie (+1 dag).

## 3. Autostart

Wil je dat de server altijd draait, ook zonder Terminal-venster? Dubbelklik `install-autostart.command`.

- Er wordt een LaunchAgent gemaakt (`~/Library/LaunchAgents/nl.buzepol.markers.plist`), zonder `sudo`.
- De server start bij het inloggen en herstart automatisch als hij stopt.
- De log staat in `~/Library/Application Support/BuzepolMarkers/logs/launchd.log`.
- Map verplaatst? Voer `install-autostart.command` opnieuw uit.
- Staat de map in Documenten, Bureaublad, Downloads of iCloud Drive, dan weigert het script: macOS laat
  achtergrondprocessen daar geen bestanden lezen. Verplaats de map eerst naar `~/Applications`.
- Uitzetten: `uninstall-autostart.command`.

## 4. Bijwerken

Dubbelklik `update.command`.

1. Het script leest `version.json` op tools.buzepol.nl en vergelijkt dat met de versie in de map.
2. Is er een nieuwere versie, dan downloadt het de zip. Daarvoor gebruikt het het sync-token uit je instellingen, dus
   dat moet ingevuld zijn.
3. Eerst wordt de huidige app-code gebackupt naar `app-backups/` (de laatste 5 blijven bewaard).
4. Daarna wordt de app-code vervangen. **Data, instellingen en de runtime blijven behouden.** Vraagt de nieuwe versie
   een andere Node-versie, dan wordt die bij de volgende start opgehaald.
5. Staat autostart aan, dan wordt de server automatisch herstart.

Terug naar de vorige versie? Pak de nieuwste zip uit `app-backups/` uit over de app-map.

## 5. Companion instellen (Stream Deck)

Companion praat **altijd met de lokale server** (`http://127.0.0.1:8787`), nooit rechtstreeks met internet.

1. Voeg in Companion een verbinding **Generic: HTTP Requests** toe. De Base URL mag leeg blijven.
2. Open in de Marker Logger **Knoppen** (inloggen als admin). Klik bij een knop op **Kopieer voor Companion**.
3. De kaart toont per waarde een kopieerknop:
   - **Actie:** `GET`
   - **URL:** bijv. `http://127.0.0.1:8787/api/m/b7k2?key=…`
   - **Knoptekst**, **achtergrondkleur** en **tekstkleur** (hex)
4. Maak in Companion een knop en zet daar een *HTTP GET*-actie op met die URL. Neem tekst en kleuren over.
5. Onderaan de pagina staan dezelfde kaarten voor **Ongedaan maken**, **Sessie starten**, **Sessie stoppen** en
   **Status**.

Goed om te weten:
- **Knop-ID's veranderen nooit.** Hernoemen of een andere kleur geven breekt je Companion-knoppen dus niet. Bestaande
  markers houden hun oude naam en kleur.
- De URL's bevatten de **API-key**. Deel ze niet. Heb je de API-key vernieuwd (*Instellingen → Sleutels*)? Plak dan
  alle URL's opnieuw in Companion.
- **Status voor feedback:** `GET /api/status?key=…` geeft
  `{session, count, last:{name, tod}, sync:{online, unsynced}}`. In Companion kun je de respons in een variabele
  zetten ("JSON Response Data Variable") en zo bijvoorbeeld het aantal markers op een knop tonen.
- Antwoorden bij fouten: `unknown_button`, `inactive_button`, `no_active_session` of `bad_key`.
- Een bulk-export van een complete Companion-pagina (`.companionconfig`) zit er bewust niet in: dat formaat
  verandert per Companion-versie.

### ATEM via Companion (macro's en automatische markers)

De Marker Logger praat niet zelf met de ATEM. Companion stuurt beide aan, dus je hebt geen extra software nodig.
Voeg in Companion naast **Generic: HTTP Requests** ook de module **Blackmagic: ATEM** toe, met het IP-adres van de
ATEM.

**Eén knop: macro starten en marker zetten**

1. Maak een knop in Companion.
2. Voeg bij *Press actions* toe:
   - **ATEM → Run macro** en kies het macronummer;
   - **Generic HTTP → GET** met de marker-URL uit *Knoppen → Kopieer voor Companion*.
3. Beide acties gaan tegelijk af. Wil je de marker pas na de macro? Zet dan een vertraging (in ms) op de HTTP-actie.
4. Wil je meer vastleggen? Zet een vaste notitie in de URL, bijvoorbeeld
   `http://127.0.0.1:8787/api/m/b7k2?key=…&note=Macro%203`. Companion-variabelen mogen ook in de URL staan.

**Macro gestart op de ATEM zelf → automatisch een marker**

Werkt ook als je de macro op het ATEM-paneel of in ATEM Software Control start. De ATEM-module meldt aan Companion dat
er een macro loopt, via de feedback **Macro: State**.

*Eenmalig voorbereiden:*

1. Maak in de Marker Logger een knop voor macro-markers, bijvoorbeeld "Macro" in paars. Klik op *Kopieer voor
   Companion* en kopieer de URL.
2. Controleer in Companion of de ATEM-verbinding groen is.
3. Geef elke macro in de ATEM **minimaal 1 frame pauze**. Een macro van lengte nul ziet Companion soms niet starten.

*Per macro een trigger maken (Companion → tabblad **Triggers** → **Add trigger**):*

1. **Naam:** bijv. `Marker bij macro 3`.
2. **Events:** voeg toe *On condition becoming true*.
3. **Conditions:** voeg de feedback van de ATEM toe → **Macro: State**:
   - *Macro*: kies het macronummer (bijv. 3);
   - *State*: **Is Running**.
4. **Actions:** voeg toe **Generic HTTP → GET**, met als URL de gekopieerde marker-URL plus de macronaam als notitie:
   `http://127.0.0.1:8787/api/m/<knop-id>?key=<api-key>&note=$(atem:macro_3)`
   (`$(atem:macro_3)` wordt de naam van macro 3 in de ATEM; dat getal moet gelijk zijn aan het macronummer
   uit stap 3.)
5. Zet de trigger aan (schakelaar *Enabled*).

*Testen:* start macro 3 op de ATEM. Op de Live-pagina verschijnt meteen een marker "Macro" met de macronaam als
notitie. Herhaal de trigger voor elke macro die je wilt loggen; met *Duplicate* gaat dat snel, verander dan alleen
het macronummer in de condition en in `$(atem:macro_N)`.

Goed om te weten:

- De marker komt op het moment dat de macro **begint**. Een lange macro geeft dus één marker, aan het begin.
- Start je de macro via een Companion-knop? Gebruik dan óf de trigger, óf de HTTP-actie op die knop, niet allebei,
  anders krijg je twee markers.
- Er is geen variabele "welke macro loopt er nu"; daarom één trigger per macro.

**Automatisch: marker bij wat er in de ATEM gebeurt**

Daarvoor gebruik je een *Trigger* in Companion (tabblad **Triggers**):

| Wat | Gebeurtenis in Companion | Actie |
|---|---|---|
| Marker bij elke programwissel | *On variable change* op de program-bron van de ATEM (kies de variabele in de lijst) | HTTP GET naar de URL van een marker-knop, bijv. "Cut" |
| Sessie starten met de ATEM-opname | Een ATEM-feedback voor "opname actief" wordt waar | HTTP GET naar `/api/session/start?key=…&name=…` |
| Sessie stoppen | Dezelfde feedback wordt onwaar | HTTP GET naar `/api/session/stop?key=…` |

Tips:

- Maak voor automatische markers een **aparte knop** in de Marker Logger, bijvoorbeeld "Cut" in wit. Dan zie je ze
  in Premiere los van je handmatige markers. Je kunt de knop ook op inactief zetten in de Marker Logger, dan negeert
  hij die markers tijdelijk.
- De tijd van een marker komt van de **Mac-klok** (plus de offset van de sessie), niet van de ATEM-timecode.
  Kalibreer de offset tegen de recorder (§2) als de ATEM-opname je bron is.
- De Marker Logger weet niet welke macro of bron het was. Zet dat in de notitie (`&note=…`) als je het in Premiere
  wilt zien.
- Precieze namen van acties, variabelen en feedbacks verschillen per versie van de ATEM-module. Kies ze in de
  keuzelijsten van Companion.

## 6. Telefoon en tablet (LAN)

- Op de Live-pagina van de Mac staan het **LAN-adres** en een **QR-code** (lokaal gemaakt, zonder externe dienst).
- Scan de code op een apparaat in hetzelfde wifi-netwerk, kies **Apparaat (PIN)** en voer de PIN in (*Instellingen →
  Sleutels*). Geef het apparaat een naam: die staat als "bron" bij de markers.
- De Mac zelf hoeft geen PIN in te voeren. Dat kun je uitzetten onder *Instellingen → Toegang*.
- **Verbinding weg?** Er verschijnt een rode melding. Tikken worden dan in de browser bewaard (IndexedDB), met de tijd
  van het apparaat gecorrigeerd voor het gemeten klokverschil. Ze worden automatisch verstuurd zodra de server weer
  bereikbaar is, en krijgen het label **vertraagd**.
- Krijgt de telefoon geen verbinding? Sta in *Systeeminstellingen → Netwerk → Firewall* binnenkomende verbindingen
  voor `node` toe. macOS vraagt hier meestal zelf om bij de eerste start.

## 7. Sync met de online instance

1. Zorg dat de online instance draait (§8).
2. Kies *Instellingen → Synchronisatie*:
   - **Online adres:** `https://tools.buzepol.nl/markers`
   - **Sync-token:** exact hetzelfde als `sync_token` in `config.php` online. Met *Sleutels → Sync-token → Vernieuwen*
     maak je lokaal een sterk token aan; kopieer dat naar `config.php`.
   - Zet **Sync aan** en klik op **Opslaan**, daarna eventueel op **Sync nu**.
3. Met verbinding synct de server elke 10 seconden (instelbaar). Zonder verbinding probeert hij het steeds minder vaak,
   tot maximaal eens per minuut.

Wat er gebeurt:
- Lokale sessies, markers en knoppen gaan naar online. Wat online gewijzigd of geplaatst is, komt terug naar de Mac.
- Alle records hebben een UUID (knoppen een vaste korte ID). Bij een conflict wint de **laatste wijziging**
  (`updated_at`). Verwijderen werkt via een "tombstone", zodat het verwijderen ook aan de andere kant aankomt.
- Elke instance heeft zijn **eigen actieve sessie**. Een sessie die online gestopt wordt, stopt het loggen op de Mac
  niet.
- Knoppen zijn overal gelijk, met dezelfde ID's.

## 8. Online instance installeren (Versio)

### 8.1 Bestanden bouwen

Op een computer met de broncode (en `zip`):
```bash
bash scripts/build-release.sh
```
Dat levert `dist/online/` op (en dezelfde inhoud als `dist/buzepol-markers-online-<versie>.zip`), plus de Mac-zip.

### 8.2 Uploaden

1. Maak in de Versio-bestandsbeheerder de map `markers` aan in de webroot van `tools.buzepol.nl`.
2. Upload de **inhoud** van `dist/online/` naar die map. Upload ook de verborgen `.htaccess`-bestanden. Kan de
   bestandsbeheerder zips uitpakken, upload dan de online-zip en pak hem daar uit.
3. Open **https://tools.buzepol.nl/markers/check.php**. Die controleert:
   - PHP ≥ 8.0, PDO, pdo_sqlite en mbstring;
   - of de map boven de webroot of `./data` schrijfbaar is;
   - of `config.php` gevonden wordt en goed is ingevuld;
   - of `/api/` werkt via mod_rewrite. Zonder rewrite valt de app automatisch terug op `api.php?__path=…`.

   Onderaan staat een formulier waarmee je een **wachtwoord-hash** maakt.

### 8.3 Configureren

1. Kopieer `config.example.php` naar `config.php` en vul in:
   - `admin_password_hash`: de hash uit check.php;
   - `sync_token`: hetzelfde als lokaal, min. 20 tekens;
   - `api_key` en `pin`.
2. **Zet `config.php` bij voorkeur buiten de webroot:** `<map boven public_html>/buzepol-markers/config.php` wordt
   automatisch gevonden. Laat je hem naast `api.php` staan, dan blokkeert `.htaccess` directe toegang.
3. **Database:** komt automatisch in `<map boven webroot>/buzepol-markers-data/` als die schrijfbaar is, anders in
   `markers/data/` (afgeschermd met `.htaccess`). Je kunt ook een eigen pad opgeven met `data_dir`.
4. Controleer `check.php` nog een keer en **verwijder hem daarna**.

De online-instellingen (PIN, keys, token) zijn in de web-UI alleen te lezen. Wijzigen doe je in `config.php`.

### 8.4 Node-runtime-mirror (optioneel)

Voor als nodejs.org onbereikbaar is: download van `https://nodejs.org/dist/v26.14.0/` deze drie bestanden:
- `SHASUMS256.txt`
- `node-v26.14.0-darwin-arm64.tar.gz`
- `node-v26.14.0-darwin-x64.tar.gz`

Upload ze ongewijzigd naar `markers/runtime/v26.14.0/`. `start.command` probeert eerst nodejs.org en daarna deze
mirror, en controleert in beide gevallen de SHA-256.

### 8.5 Nieuwe versie publiceren

1. Verhoog `VERSION` (en eventueel `local/runtime.version`).
2. Draai `scripts/build-release.sh`.
3. Upload `dist/online/download/files/buzepol-markers-<versie>.zip` en `dist/online/version.json`, plus eventueel
   gewijzigde online-bestanden.

`update.command` op de Macs vindt de nieuwe versie dan vanzelf.

## 9. Exporteren naar Premiere Pro (stap voor stap)

Controleer eerst bij de sessie:
- de **framerate** en **drop-frame**;
- de **clip-start-timecode**: de TOD van de recorder bij het begin van de opname;
- de **bestandsnaam** van de opname;
- liefst ook het **volledige pad** naar de opname. In Finder selecteer je het bestand en druk je Option+Cmd+C; plak
  het pad daarna in het veld.

Ga dan naar **Export** en kies de sessie. De voorbeeldtabel toont per marker de TOD, de clip-timecode en het
framenummer. Markers buiten de clip zijn oranje.

### Markers als CSV (aanbevolen)

1. Klik op **Premiere markers (CSV)**.
2. Het bestand heeft exact het formaat dat Premiere zelf gebruikt: `Marker Name,Description,In,Out,Duration,Marker Type`.
   In/Out zijn de **echte timecode (TOD)**, inclusief de offset van de sessie: dezelfde timecode die de camera of
   recorder in de opname schrijft. Het type is `Comment`. Dit werkt ook zonder ingevulde clip-start.
3. Open in Premiere de opname of de reeks en importeer het CSV-bestand via het **Markers**-paneel.

### XML

- **Met pad ingevuld:** de hoofdknop is **Premiere XML (met clip)**. De XML wijst direct naar je opname, dus Premiere
  hoeft niets te koppelen.
- **Zonder pad:** de hoofdknop is **Premiere XML (alleen markers)**. Dat is een lege reeks die begint op de
  clip-start-TC. Kies je toch "met clip", dan vraagt Premiere om de opname te koppelen.
- **Importeren:** in Premiere via **Bestand › Importeren…**. De markers staan als **reeksmarkers** op de tijdlijn en, bij
  de variant met clip, ook op de clip zelf.

Beperkingen:
- **Kleur:** Premiere neemt markerkleuren niet over uit XML of CSV. In de XML staat de kleur daarom als `[red]`,
  `[green]`, enz. aan het eind van de opmerking.
- Markers **buiten de clip** komen niet in de Premiere-CSV, de XML of de EDL. In de algemene CSV staan ze wel.
- **Testen zonder echte opname:** met *Test → Maak testsessie* maak je een nep-sessie (25 fps of 29,97 DF, markers
  elke ~30 s) en download je de bestanden. Er wordt niets opgeslagen.

### DaVinci Resolve (EDL)

Download **DaVinci Resolve (EDL)**. Zet in Resolve de tijdlijn-starttimecode gelijk aan de clip-start, en kies dan
*Timeline › Import › Timeline Markers from EDL…*. Kleuren worden overgenomen: oranje wordt *Sand*, wit wordt *Cream*.

### Algemene CSV (Excel/Numbers)

Kolommen: `nr, tod, clip_tc, frame, name, note, color, button, source, delayed, out_of_range`. Het bestand is UTF-8 met
BOM, zodat Excel en Numbers accenten goed tonen.

## 10. Beveiliging

- De Companion-endpoints vragen de **API-key**, de web-UI een login (admin-wachtwoord of PIN), en de sync een apart
  **sync-token**.
- Wachtwoorden worden gehasht opgeslagen: lokaal met scrypt, online met `password_hash`.
- Alle databasequeries gebruiken prepared statements.
- Er is rate limiting op inloggen (10 per minuut) en op de Companion-endpoints.
- Er worden geen externe CDN's of fonts gebruikt. De QR-code wordt lokaal gemaakt.

## 11. Problemen oplossen

| Probleem | Oplossing |
|---|---|
| "Poort al in gebruik" | Draait de server al via autostart? Open dan http://127.0.0.1:8787/. Of wijzig `port` in `config.jsonc`. |
| Companion geeft `bad_key` | Kopieer de URL opnieuw (de API-key is vernieuwd). |
| Companion geeft `no_active_session` | Start een sessie, op de Live-pagina of met de Start-knop. |
| Telefoon kan niet verbinden | Zit hij op hetzelfde wifi-netwerk? Sta `node` toe in de macOS-firewall. |
| Sync blijft `offline` | Controleer adres en token. Een `bad_token`-fout betekent dat het token lokaal en online niet gelijk is. |
| Markers zitten er een vast stukje naast | Kalibreer de offset (§2). |
| Database terugzetten | Stop de server en kopieer een bestand uit `backups/` naar `markers.sqlite`. |

## 12. Voor ontwikkelaars

```bash
npm test
```

- Draait de unit-, API-, PHP-, sync-, release- en browsertests. Nodig: Node ≥ 22.13, PHP 8 met pdo_sqlite, en
  Playwright voor de browsertests.
- `BM_TEST_DOWNLOAD=1 npm test` test ook de echte download van Node van nodejs.org.
- `BM_QR_PY=/pad/naar/python-met-opencv npm test` controleert de QR-codes met een echte decoder.
- Lokaal de online instance draaien:
  ```bash
  BM_CONFIG=/pad/naar/config.php php -S 127.0.0.1:8080 -t online online/router-dev.php
  ```
- Het API-contract staat in `docs/API.md`.
