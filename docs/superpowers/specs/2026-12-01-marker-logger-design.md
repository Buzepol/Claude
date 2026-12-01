# Buzepol Marker Logger — design

Status: concept, wacht op akkoord · 2026-12-01

## 1. Doel en waarom
Live productie-logging: tijdens een opname markers plaatsen (Stream Deck via Companion 5, of web-UI op Mac/telefoon/tablet) en die exporteren zodat ze in Premiere Pro exact op het opgenomen clip liggen. Moet volledig offline werken; synct met tools.buzepol.nl/markers als er verbinding is.

**Succes:** marker-druk → < 50 ms lokaal vastgelegd, nooit verloren; XML-import in Premiere zet markers op het juiste frame (ook 29.97/59.94 DF).
**Anti-goals:** iets dat marker-plaatsing blokkeert (netwerk, sync, login-timeouts); handmatige Node-installatie; externe CDN's; native app.

## 2. Vastgelegde keuzes (gebruiker)
| Onderwerp | Keuze |
|---|---|
| Node | **v26 LTS "Lithium"** (gepind, bv. 26.14.0), portable in `./runtime` |
| Opslag lokaal | `node:sqlite` (v26: zonder flag, stability 1.2 RC) achter een store-interface |
| Versio-check | `online/check.php` test PHP-versie, pdo_sqlite, mod_rewrite, schrijfrechten, pad buiten webroot |
| DB-locatie online | auto-detect: buiten webroot indien schrijfbaar, anders `data/` met `.htaccess` deny |
| Online rol | **volledig, ook live** (eigen actieve sessie + markers) |
| Accounts | één admin-wachtwoord per instance; LAN-devices via PIN + apparaatnaam |
| Companion | **alleen copy-helper**, geen `.companionconfig`-export |
| UI-taal | Nederlands; code/API Engels |
| Oplevering | alles in één keer, daarna één review |

## 3. Architectuur
```
Stream Deck → Companion 5 ──GET──▶ Local Node server (127.0.0.1/0.0.0.0:8787) ──sync (HTTPS, token)──▶ Versio PHP (tools.buzepol.nl/markers)
Browsers (Mac / LAN) ─────────────▶ shared-frontend (vanilla JS)  ◀──────── same frontend, same REST API ────────┘
```
- **Eén REST-contract** (`docs/API.md`), twee dunne backends. Frontend detecteert backend-capabilities via `GET /api/info` (bv. `{instance:"local"|"online", lan, qr, sync}`).
- **Gedeelde JS** (`shared-frontend/js/lib/`): timecode + drop-frame, export (xmeml/CSV/EDL), QR-generator. Pure ES-modules zonder DOM → ook in Node te unit-testen.
- **Approaches overwogen:** (a) dunne backends + logica in gedeelde frontend-JS — **gekozen** (export één keer, werkt offline, Versio heeft geen Node); (b) export server-side in beide backends — dubbel onderhoud; (c) online als pure statische mirror zonder PHP-logica — onmogelijk door "online ook live" en download-login.

## 4. Datamodel (beide backends identiek; SQLite)
Alle records: `id` (UUID v4; knoppen: 4-char short ID), `updated_at` (ms epoch, server-gezet), `deleted` (0/1).
- **sessions**: name, date, fps (23.976|24|25|29.97|30|50|59.94|60), drop_frame, offset_ms, clip_start_tc, clip_filename, clip_duration_tc?, status (active|closed), origin (`local`|`online`), created_at.
- **buttons**: id (short, `[a-z0-9]{4}`, onveranderlijk), name, color (green|red|purple|orange|yellow|white|blue|cyan), default_note, sort_order, active.
- **markers**: id, session_id, ts_ms (server-TOD bij ontvangst, ms epoch), button_id, name, color (gekopieerd), note, source (companion|web|<devicenaam>), delayed (0/1), client_ts_ms?, created_at.
- **kv/settings** (niet gesynct): active_session_id, last_sync_at, sync cursors.
- **Actieve sessie** = instance-lokale pointer, niet gesynct. Wel gesynct: `status`. Regel: per instance hoogstens één sessie die *deze* instance actief heeft; Companion-endpoints gebruiken de lokale pointer.

## 5. Timing
- Marker-TOD = `ts_ms + session.offset_ms`, weergegeven in lokale tijd van de instance (`Europe/Amsterdam`; online idem via PHP timezone-config).
- Kalibratie: grote live serverklok (server-tijd via `/api/time`, RTT-gecompenseerd); gebruiker voert camera-TC in op een moment → `offset_ms` = cam_TC − server_TOD.
- Clip-positie: `frames = tc_to_frames(markerTOD) − tc_to_frames(clip_start_tc)` bij sessie-fps; DF-correctie voor 29.97/59.94 (SMPTE drop 2/4 frames per minuut behalve elke 10e). Buiten clip-range (negatief of > duration) → gemarkeerd, niet verwijderd.
- Online-instance: Versio-klok (NTP) + offset; UI toont dat lokaal leidend is.

## 6. Sync (bidirectioneel, initiatief altijd bij lokaal)
- Lokaal pollt elke 10 s (`/api/sync/ping` online), plus knop "Sync nu".
- `POST /api/sync` (Bearer sync-token): body `{since: cursor, changes: {sessions, buttons, markers}}` → online upsert per record (`updated_at` hoger wint; gelijk → hoogste id deterministisch), antwoord `{changes since cursor, new cursor}`. Lokaal past dezelfde upsert-regel toe.
- Cursor = server-seq (monotone teller per wijziging) i.p.v. klok, om klokverschil tussen Mac en Versio te omzeilen; `updated_at` alleen voor conflictbeslissing.
- Tombstones (soft delete) worden gesynct; geen hard delete via sync.
- Unsynced-teller = lokale records met `seq > last_pushed_seq`.
- Marker-write is nooit afhankelijk van sync (sync draait asynchroon, timeout 5 s, exponential backoff).

## 7. API (samenvatting; volledig in `docs/API.md`)
- Companion (GET, `?key=`): `/api/m/{buttonId}`, `/api/undo`, `/api/session/start?name=`, `/api/session/stop`, `/api/status`. Minimale JSON, foutcodes: `unknown_button`, `inactive_button`, `no_active_session`, `bad_key`.
- Web (cookie-sessie): `/api/login`, `/api/logout`, `/api/info`, `/api/time`, CRUD `/api/sessions`, `/api/buttons` (+ `/reorder`), `/api/sessions/{id}/markers`, `PATCH/DELETE /api/markers/{id}`, `POST /api/markers` (met optioneel `client_ts`, `delayed`), `/api/settings` (regenerate key/token/PIN), `/api/sync/status`, `/api/sync/now`.
- Sync: `/api/sync` (token).
- Online-only: `/download` (login), `/version.json`, `/runtime/` (mirror).
- Geen sessie actief bij Companion-marker: **foutmelding** (`no_active_session`), geen auto-sessie. *(mijn keuze — voorkomt markers in een vergeten sessie)*

## 8. Frontend
Pagina's (hash-router, één `index.html`): **Live**, **Sessies**, **Knoppen**, **Export**, **Instellingen**, **Test**.
- Live: grote knoppen in volgorde/kleur, sneltoetsen (spatie = 1e knop, 1–9), live klok, markerlijst (poll 1 s) met inline edit/verwijder/undo, sync-indicator, LAN-adres + QR (lokaal gegenereerd), verbindingswaarschuwing.
- Offline-queue: tap bij onbereikbare server → IndexedDB met client-tijd → replay als `delayed`.
- Knoppen: CRUD, drag & drop, Stream-Deck-preview, "Kopieer voor Companion" + instructiekaart (Generic HTTP, GET, URL, tekst, bg/tekst-hex), ook voor Undo/Start/Stop/Status; waarschuwing dat URL's de API-key bevatten.
- Dark UI, mobile-first, geen externe assets.

## 9. Export (gedeelde JS)
1. **FCP7 xmeml v4** — sequence (timebase/ntsc uit fps, start-TC = clip-start) met één clipitem (file pathurl = clip_filename, source-TC = clip-start); markers als clip-markers `<marker><name/><comment/><in/><out>-1</out></marker>`. Kleur: Premiere leest uit xmeml geen betrouwbare markerkleur → kleur in comment (`[red]`) + documenteren. *Te verifiëren in bouw; beperkingen in README.*
2. **Markers-only** variant: lege sequence vanaf clip-start met sequence-markers.
3. **CSV**: nr, TOD, clip-TC, frame, naam, notitie, kleur, knop, bron.
4. **EDL CMX3600** met `* LOC:`-regels (Resolve-markerformaat incl. kleur).
Preview-tabel met clip-TC vóór download.

## 10. Beveiliging & robuustheid
- API-key (Companion), admin-wachtwoord (scrypt-hash lokaal, `password_hash` online), PIN voor LAN (localhost kan PIN overslaan, configureerbaar), sync-token. Constant-time vergelijkingen.
- Prepared statements overal; rate limit (token bucket per IP; Companion-endpoints ruim, login streng).
- Lokaal: SQLite WAL, dagelijkse backup (`VACUUM INTO`), 14 bewaren; config/logs in `~/Library/Application Support/BuzepolMarkers/`.
- Online: DB buiten webroot of `.htaccess` deny; config.php buiten webroot of beschermd.

## 11. Distributie
- `start.command`: negeert systeem-Node; leest `runtime.version`; detecteert arm64/x64; downloadt `node-v26.x-darwin-<arch>.tar.gz` van nodejs.org (fallback: tools.buzepol.nl/markers/runtime/), verifieert tegen SHASUMS256, extraheert naar `./runtime`; Nederlandse fout bij geen runtime + geen internet. Geen sudo.
- `update.command`: leest `version.json`, backup app-code, vervangt code, behoudt data/config/runtime.
- `install-/uninstall-autostart.command`: LaunchAgent `nl.buzepol.markers` → gebundelde runtime, log in Application Support.
- `scripts/build-zip.sh`: bouwt `buzepol-markers-<versie>.zip` (local + shared-frontend) voor upload naar `online/download/`.

## 12. Repo-indeling
```
local/            server.js, lib/*, *.command, runtime.version, config.example.jsonc, scripts/
online/           index.php, lib/*, .htaccess, check.php, config.example.php, version.json, download/, runtime/
shared-frontend/  index.html, css/, js/ (app), js/lib/ (tc, export, qr — pure)
docs/             README.nl.md, API.md, specs/
tests/            node:test unit (tc/DF, exports), integratie (lokale server), sync (Node ⇄ php -S)
```
De huidige root-`README.md` (oud DupeScout-project) wordt vervangen door een korte verwijzing — *vraag ik apart bevestiging voor.*

## 13. Tests
- Unit: TC ⇄ frames alle fps, DF-randgevallen (00:00:59;29 → 00:01:00;02, 10-minuutsgrens), export-snapshots, xmeml well-formed.
- Integratie: Companion-endpoints (< 50 ms), undo, auth/PIN/rate-limit, herstart zonder dataverlies.
- Sync: lokaal offline markers → online starten (`php -S`) → sync → conflict (last-write-wins) + tombstone.
- In-app testpagina: genereert nep-sessie met markers voor Premiere-validatie.

## 14. Overgelaten aan de bouwer
Exacte CSS/visuele stijl; interne modulestructuur; rate-limitwaarden; QR-encoder-implementatie (byte-mode, ECC M); logrotatie.
