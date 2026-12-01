# Buzepol Marker Logger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Offline-first marker logger (Node local server + PHP online instance + shared vanilla frontend) met Companion-endpoints, sync en Premiere/Resolve-export.

**Architecture:** Eén REST-contract, twee dunne backends met identiek SQLite-schema. Alle TC-/export-/QR-logica als pure ES-modules in `shared-frontend/js/lib/`, getest met `node --test`. Sync = lokaal-geïnitieerde bidirectionele upsert met server-seq-cursor en last-write-wins op `updated_at`.

**Tech Stack:** Node 26 LTS (`node:http`, `node:sqlite`, `node:crypto`, geen npm-deps), PHP 8.x + PDO SQLite, vanilla HTML/CSS/JS, bash (`.command`), launchd.

**Spec:** `docs/superpowers/specs/2026-12-01-marker-logger-design.md`

## Global Constraints
- Node gepind: `local/runtime.version` = `26.14.0`. Geen npm-dependencies. Code moet ook op Node 22.13+ draaien (testcontainer).
- Geen CDN's/externe assets; geen build-step.
- Poort default `8787`, bind `0.0.0.0`.
- Data-map: `~/Library/Application Support/BuzepolMarkers/` (override via env `BUZEPOL_MARKERS_HOME`, nodig voor tests).
- fps-waarden exact: `23.976, 24, 25, 29.97, 30, 50, 59.94, 60`; default `25`. DF alleen geldig bij 29.97/59.94.
- Kleuren exact: `green, red, purple, orange, yellow, white, blue, cyan`.
- Knop-ID: `[a-z0-9]{4}`, onveranderlijk.
- UI-teksten Nederlands; code/API Engels.
- Companion-response < 50 ms lokaal; marker-write nooit afhankelijk van netwerk.
- Companion-marker zonder actieve sessie → `{ok:false,error:"no_active_session"}`.
- Backups: dagelijks, 14 bewaren.

## Review Focus
1. **Twee snelle drukken binnen dezelfde ms** → twee markers, verschillende UUID's, volgorde stabiel (sort op `ts_ms, created_seq`). Test in Task 5.
2. **Clip-start-TC ontbreekt / ongeldig** → export toont posities als "—" en markeert, crasht niet. Test in Task 3.
3. **Sessie over middernacht** (clip-start 23:50, marker 00:05) → positie +15 min, niet −23:45. Test in Task 3 (`wrapMidnight`).
4. **Sync bij half-mislukte push** (netwerk weg na online-commit) → herhaalde push is idempotent, geen duplicaten. Test in Task 9.
5. **Knop hernoemd na markers** → bestaande markers houden oude naam/kleur; Companion-URL blijft werken. Test in Task 5.

---

### Task 1: Repo-skelet

**Files:** Create `package.json` (root, `"type":"module"`, script `test`: `node --test tests/`), `.gitignore` (`node_modules`, `local/runtime/`, `dist/`, `*.sqlite*`, `.data/`), `README.md` (vervangen: korte NL-intro + verwijzing `docs/README.nl.md`), `local/runtime.version` (`26.14.0`), `VERSION` (`1.0.0`).

- [ ] Bestanden aanmaken; `npm test` draait (0 tests ok).
- [ ] Commit `chore: project skeleton`.

### Task 2: Timecode-lib

**Files:** Create `shared-frontend/js/lib/tc.js`; Test `tests/tc.test.js`.

**Produces:**
- `FPS_LIST: number[]`
- `fpsInfo(fps:number) -> {nominal:int, real:number, ntsc:boolean, dfAllowed:boolean}` (23.976→24/24000/1001, 29.97→30, 59.94→60)
- `tcToFrames(tc:string, fps, df:boolean) -> int` (accepteert `:` en `;`; gooit `Error('bad_tc')`)
- `framesToTc(frames:int, fps, df) -> string` (DF-separator `;` vóór frames)
- `msOfDayToFrames(msOfDay:number, fps, df) -> int`: DF → `floor(ms*real/1000)` (DF-label volgt wandklok); anders `floor(ms*nominal/1000)`.
- `todMsToMsOfDay(epochMs:number, tzOffsetMin:number) -> number`
- `isValidTc(tc, fps, df) -> boolean`

- [ ] Tests: `tcToFrames('00:01:00;02',29.97,true)===1800`; `framesToTc(1800,29.97,true)==='00:01:00;02'`; `framesToTc(17982,29.97,true)==='00:10:00;00'`; 59.94 DF: `tcToFrames('00:01:00;04',59.94,true)===3600`; round-trip 0..200000 voor 29.97DF en 59.94DF; `tcToFrames('10:00:00:00',25,false)===900000`; `00:00:00:24` bij 24 ok, `00:00:00:25` bij 25 → bad_tc; `msOfDayToFrames(3600000,25,false)===90000`.
- [ ] Run `node --test tests/tc.test.js` → FAIL; implementeer (standaard SMPTE DF-algoritme: drop = 2 (30) / 4 (60) per minuut behalve elke 10e); → PASS.
- [ ] Commit `feat: timecode library with drop-frame`.

### Task 3: Export-libs

**Files:** Create `shared-frontend/js/lib/positions.js`, `csv.js`, `xmeml.js`, `edl.js`, `export.js` (barrel); Test `tests/export.test.js`.

**Consumes:** Task 2.
**Produces:**
- `computeRows(session, markers, {tzOffsetMin}) -> Row[]` met `Row = {n, id, todTc, clipTc|null, frame|null, outOfRange:boolean, name, note, color, buttonId, source, delayed}`. Alleen niet-verwijderde markers, gesorteerd. Effective ms = `ts_ms + offset_ms`. Middernacht-wrap: als `frame < 0` en `frame + framesPerDay >= 0` en clip-start ≥ 12:00 → `+framesPerDay`. `outOfRange` als `frame<0` of (duration gezet en `frame > durFrames`).
- `toCsv(session, rows) -> string` (kolommen: `nr,tod,clip_tc,frame,name,note,color,button,source`; RFC4180 quoting; `;`-safe; BOM voor Excel).
- `toXmeml(session, rows, {markersOnly:boolean}) -> string`: `<xmeml version="4">`, `<sequence>` met `<rate><timebase>nominal</timebase><ntsc>TRUE|FALSE</ntsc></rate>`, `<timecode>` met `<string>`, `<frame>`, `<displayformat>DF|NDF</displayformat>`; niet markersOnly: één `<clipitem>` met `<file id="file-1"><name>`, `<pathurl>file://localhost/` + encoded filename, `<timecode>` = clip-start, duration = max(durFrames, laatste marker+1); markers als `<marker><name/><comment/><in/><out>-1</out></marker>` binnen clipitem. markersOnly: markers onder `<sequence>`. Comment = `note` + ` [color]`. Out-of-range markers weglaten in XML (in CSV wel, gemarkeerd). XML-escape alle tekst.
- `toEdl(session, rows) -> string` (Resolve-marker-EDL): `TITLE: <naam>`, `FCM: DROP FRAME|NON-DROP FRAME`, per marker een event `NNN  001      V     C        <recTC> <recTC+1> <recTC> <recTC+1>` (recTC = clip-start + positie, dus TOD-gebaseerd zoals de bron) gevolgd door ` |C:ResolveColor<Kleur> |M:<naam> |D:1` en optioneel `* <notitie>`. Kleurmap: green→Green, red→Red, purple→Purple, orange→Sand, yellow→Yellow, white→Cream, blue→Blue, cyan→Cyan.
- [ ] Tests: 25fps sessie clip-start `10:00:00:00`, marker op 10:00:01.000 TOD → frame 25, clipTc `00:00:01:00`; 29.97DF; Review Focus 2 (clip_start_tc leeg → `clipTc===null`, geen throw); Review Focus 3 (middernacht); xmeml bevat `<timebase>30</timebase><ntsc>TRUE</ntsc>` voor 29.97 en escaped `&amp;`; CSV quoting van `"`; EDL bevat `FCM: DROP FRAME` en `|M:`.
- [ ] Run → FAIL; implementeer; → PASS. Commit `feat: export generators`.

### Task 4: QR-lib

**Files:** Create `shared-frontend/js/lib/qr.js`; Test `tests/qr.test.js`.
**Produces:** `qrMatrix(text:string) -> boolean[][]` (byte mode, ECC M, versie 1–10 auto, mask-penalty-selectie), `qrSvg(text, {scale=4, margin=4}) -> string`.
- [ ] Test: `qrMatrix('http://192.168.1.10:8787/')` lengte 25 of 29 (versie 2/3), finder-patterns op drie hoeken correct; vergelijk met vaste referentiematrix voor `'HELLO'` (versie 1, 21×21) — referentie genereren met python `qrcode` indien beschikbaar, anders finder/timing/format-bits checken.
- [ ] Implementeer (Reed-Solomon GF(256), Nayuki-achtig ontwerp). Commit `feat: local QR generator`.

### Task 5: Lokale store

**Files:** Create `local/lib/store.js`, `local/lib/schema.sql`, `local/lib/ids.js`; Test `tests/store.test.js`.
**Produces:**
- `ids.js`: `uuid()`, `shortId(existing:Set) -> string`, `randomToken(bytes=24) -> string` (base64url).
- `openStore(dbPath) -> Store` (WAL, `synchronous=NORMAL`, `busy_timeout`). Tabellen `sessions, buttons, markers` met kolom `seq INTEGER` (globale teller in `meta`), `kv(key,value)`.
- Store-methoden: `listButtons({includeInactive})`, `createButton({name,color,default_note})`, `updateButton(id, patch)`, `reorderButtons(ids[])`, `deleteButton(id)` (soft); `createSession(fields)`, `updateSession(id,patch)`, `listSessions()`, `getSession(id)`, `startSession({name,...}) ` (sluit huidige actieve, zet `kv.active_session_id`), `stopSession()`, `activeSession()`; `addMarker({sessionId, buttonId|null, name, color, note, source, tsMs, delayed, clientTsMs})`, `updateMarker(id, patch)`, `deleteMarker(id)`, `undoLast(sessionId) -> marker|null`, `listMarkers(sessionId)`; sync: `changesSince(seq) -> {sessions,buttons,markers,maxSeq}`, `applyRemote(kind, record) -> 'applied'|'skipped'` (LWW: `updated_at` groter wint; gelijk → lexicografisch grotere JSON-hash wint; **zet eigen seq niet als bron 'remote'** via kolom `dirty=0`), `unsyncedCount(lastPushedSeq)`, `getKv/setKv`.
- Default-knoppen bij lege DB: `Goed`(green), `Fout`(red), `Highlight`(yellow), `Notitie`(blue).
- [ ] Tests: Review Focus 1 (twee markers zelfde ms, verschillende id, `listMarkers` volgorde op insert); Review Focus 5 (rename knop → oude marker houdt naam; `addMarker` via knop-id blijft werken); undo soft-delete; LWW-matrix; reopen DB na close behoudt data.
- [ ] Implementeer met prepared statements; `updated_at=Date.now()`, maar als `<=` vorige waarde → `vorige+1` (monotoon). Commit `feat: sqlite store`.

### Task 6: Config, auth, rate limit

**Files:** Create `local/lib/paths.js`, `local/lib/config.js`, `local/lib/auth.js`, `local/lib/ratelimit.js`, `local/config.example.jsonc`; Test `tests/auth.test.js`.
**Produces:**
- `paths()` → `{home, db, config, backups, logs}` uit `BUZEPOL_MARKERS_HOME` of Application Support.
- `loadConfig() -> Config` (JSONC, comments strippen; ontbreekt → genereren met `apiKey`, `syncToken`, `pin` (6 cijfers), `adminPasswordHash: null` → eerste login zet wachtwoord), `saveConfig(cfg)` (atomic: tmp + rename). Velden: `port, bind, apiKey, pin, localhostSkipsPin (true), adminPasswordHash, sync:{enabled, url, token, intervalSec:10}, timezone:"Europe/Amsterdam", backupKeep:14`.
- `hashPassword(pw) -> 'scrypt$N$r$p$salt$hash'`, `verifyPassword(pw, stored) -> boolean` (timingSafeEqual).
- Sessie-cookies: `createSession(kind:'admin'|'device', deviceName) -> token`, `getAuth(req) -> {kind, deviceName}|null`; in-memory + gepersisteerd in `kv` zodat herstart niet uitlogt. Cookie `bm_sess`, HttpOnly, SameSite=Lax.
- `isLocalhost(req)`.
- `RateLimiter({capacity, refillPerSec}).take(key) -> boolean`.
- [ ] Tests: hash/verify; fout wachtwoord false; ratelimiter blokkeert na capacity; config atomic write. Commit `feat: config and auth`.

### Task 7: Lokale HTTP-server + API

**Files:** Create `local/server.js`, `local/lib/router.js`, `local/lib/api.js`, `local/lib/static.js`, `docs/API.md`; Test `tests/api.test.js`.
**Consumes:** Task 5, 6. **Produces:** `startServer({home, port}) -> Promise<{server, close()}>` (export voor tests).
- Endpoints exact zoals spec §7. Auth-regels: Companion (`/api/m/*`, `/api/undo`, `/api/session/start|stop`, `/api/status`) → `key` query = `apiKey`; web → cookie; LAN-device login `POST /api/login {pin, deviceName}`; admin `POST /api/login {password}`; localhost met `localhostSkipsPin` → automatisch device-sessie "Mac". Admin-only: settings, knoppen wijzigen, regenerate. Devices mogen: markers plaatsen/bewerken, sessies starten/stoppen.
- `/api/info` → `{instance:'local', version, lan:[ips], port, syncEnabled}`; `/api/time` → `{now}`.
- `/api/status` → `{ok, session:{id,name}|null, count, last:{name,tod}|null, sync:{online, lastSyncAt, unsynced}}`.
- Statische files uit `../shared-frontend` met juiste MIME, `Cache-Control: no-cache`; security headers (`X-Content-Type-Options`, CSP `default-src 'self'; img-src 'self' data:`).
- Body-limiet 256 KB; JSON-fouten `{ok:false,error}`.
- [ ] Tests (server op random poort, tijdelijke home): marker via `/api/m/<id>?key=` → 200 en p50 < 50 ms over 50 calls; foute key → 401 `bad_key`; onbekende knop → 404 `unknown_button`; inactieve → 409 `inactive_button`; geen sessie → 409 `no_active_session`; undo; LAN zonder PIN → 401; herstart server → markers aanwezig.
- [ ] Commit `feat: local server and REST API`.

### Task 8: Backups + logging

**Files:** Create `local/lib/backup.js`, `local/lib/log.js`; Test `tests/backup.test.js`.
**Produces:** `runBackupIfDue(store, dir, keep=14)` (`VACUUM INTO backups/markers-YYYY-MM-DD.sqlite`, één per dag, oudste weg), `scheduleBackups()` (check bij start + elk uur); `log.info/warn/error` → stdout + `logs/server.log` (roteer > 5 MB).
- [ ] Test: 16 nep-backups → na run 14 over. Commit `feat: daily backups`.

### Task 9: Online PHP-backend

**Files:** Create `online/index.php`, `online/.htaccess`, `online/lib/{db.php,auth.php,api.php,sync.php,util.php,schema.sql}`, `online/config.example.php`, `online/check.php`, `online/download/index.php`, `online/version.json`, `online/runtime/README.txt`, `online/data/.htaccess`.
- Router via `.htaccess` RewriteRule → `index.php?__path=`; fallback `index.php/api/...` (PATH_INFO) als mod_rewrite ontbreekt; frontend gebruikt `API_BASE` uit `/api/info`-detectie.
- Zelfde schema + LWW-regels als Task 5 (`schema.sql` identiek gehouden — kopie, test vergelijkt). Online heeft eigen `kv.active_session_id`, geen Companion-key-loze toegang (Companion-endpoints ook online beschikbaar met eigen apiKey).
- `POST /api/sync` (Bearer token): `{since, changes}` → apply (transactie), antwoord `{ok, changes: changesSince(since) excl. net-toegepaste records, cursor:maxSeq}`.
- DB-pad: `config.php` `data_dir`; default probeert `dirname($_SERVER['DOCUMENT_ROOT']).'/buzepol-markers-data'`, valt terug op `__DIR__.'/data'`.
- Shared frontend wordt bij upload in `online/app/` geplaatst (build-script kopieert).
- `check.php`: toont PHP-versie, pdo_sqlite, mod_rewrite (via test-request), schrijfbaarheid beide paden; zelfverwijder-advies.
- `/download`: login (admin-wachtwoord) → lijst zips in `download/files/`.
- [ ] Test `tests/php.test.js`: start `php -S 127.0.0.1:<port> -t online online/router-dev.php` (dev-router emuleert rewrite), login, sessie, marker, export-data gelijk aan lokaal contract (zelfde JSON-shape als Task 7).
- [ ] Commit `feat: online PHP backend`.

### Task 10: Sync-client (lokaal)

**Files:** Create `local/lib/sync.js`; Test `tests/sync.test.js`.
**Produces:** `createSync({store, config, log}) -> {start(), stop(), syncNow() -> Promise<result>, status() -> {online, lastSyncAt, lastError, unsynced}}`. Kv: `sync.pushed_seq`, `sync.remote_cursor`. Timeout 5 s, backoff 10→60 s.
- [ ] Test (Review Focus 4): lokale server + PHP; markers offline maken (sync url onbereikbaar) → status offline, unsynced>0; PHP starten → syncNow → online heeft markers, unsynced 0; push herhalen → geen duplicaten; online knop hernoemen + lokaal oudere edit → online wint; tombstone propageert; online-geplaatste marker verschijnt lokaal.
- [ ] Commit `feat: bidirectional sync`.

### Task 11: Frontend

**Files:** Create `shared-frontend/index.html`, `css/app.css`, `js/app.js` (hash-router), `js/api.js`, `js/pages/{login,live,sessions,buttons,export,settings,test}.js`, `js/queue.js`, `js/ui.js`.
**Consumes:** `/api/*` (Task 7/9), libs (Task 2–4).
- `api.js`: `apiBase` (relatief, werkt onder `/markers/`), `api(method, path, body)`, gooit `ApiError{status, code}`; netwerkfout → `OfflineError`.
- `queue.js` (IndexedDB `bm-queue`): `enqueue({buttonId, clientTs})`, `flush()` → `POST /api/markers {buttonId, clientTs, delayed:true}`; flush bij reconnect.
- Live: grid knoppen, sneltoetsen (niet in input-velden), klok (server-tijd met RTT-correctie), lijst poll 1 s, inline edit, sync-indicator, LAN-QR (alleen `instance==='local'`), offline-banner.
- Sessies: lijst, maken/starten/stoppen/bewerken, kalibratiehelper (offset).
- Knoppen: CRUD, drag & drop (pointer events, werkt op touch), preview, Companion-kaart met copy-knoppen (clipboard API + fallback `execCommand`), waarschuwing API-key.
- Export: preview-tabel + download XML/markers-only XML/CSV/EDL (Blob).
- Instellingen: wachtwoord, PIN, regenerate key/token (bevestiging + waarschuwing), sync-url/token, apparaatnaam.
- Test-pagina: "Maak testsessie" (25 fps en 29.97DF, 20 markers, alle kleuren) → direct exports.
- [ ] Rooktest met Playwright (`tests/e2e.smoke.mjs`, handmatig script): login, knop tikken, marker in lijst, export-download start. Screenshot ter controle.
- [ ] Commit `feat: shared web frontend`.

### Task 12: Distributie-scripts

**Files:** Create `local/start.command`, `local/update.command`, `local/install-autostart.command`, `local/uninstall-autostart.command`, `local/lib/bootstrap.sh`, `scripts/build-release.sh`.
- `bootstrap.sh`: `ensure_runtime` — leest versie, `uname -m` → `arm64|x64`, controleert `runtime/node-<ver>/bin/node`; anders download `https://nodejs.org/dist/v$V/node-v$V-darwin-$ARCH.tar.gz` + `SHASUMS256.txt` met `curl -fL --progress-bar`, fallback `https://tools.buzepol.nl/markers/runtime/v$V/`, `shasum -a 256` check, extract naar tmp → `mv` atomair; geen netwerk → NL-melding. Altijd `PATH` met runtime eerst, roept runtime-node met absoluut pad.
- `update.command`: `version.json` (`{version, zip, sha256}`) ophalen, vergelijken met `VERSION`, backup app-map naar `~/Library/Application Support/BuzepolMarkers/app-backups/<ts>.zip`, download + sha256, vervang alles behalve `runtime/`.
- Autostart: `~/Library/LaunchAgents/nl.buzepol.markers.plist`, `RunAtLoad`, `KeepAlive`, log naar `logs/launchd.log`; `launchctl bootstrap gui/$UID` / `bootout`.
- `build-release.sh`: maakt `dist/buzepol-markers-<ver>.zip` (map `BuzepolMarkers/` met `local/*` + `shared-frontend/` als `app/`… — **besluit:** zipstructuur `BuzepolMarkers/{server.js,lib,app,*.command,VERSION,runtime.version,config.example.jsonc,README.txt}`; `static.js` zoekt frontend in `./app` of `../shared-frontend`), plus `dist/online/` (online + `app/`) en schrijft `version.json` met sha256.
- [ ] Verifieer: `bash -n` op alle scripts; `shellcheck` indien aanwezig; bootstrap-test op Linux met `ARCH`-override naar `linux-x64` (env `BM_PLATFORM=linux`) downloadt + verifieert echte tarball.
- [ ] Commit `feat: bootstrap, update, autostart and release scripts`.

### Task 13: Documentatie

**Files:** Create `docs/README.nl.md` (download + Gatekeeper, eerste start, autostart, updaten, Companion, LAN/telefoon, sync, Versio-upload incl. check.php en runtime-mirror, Premiere-workflow stap voor stap, beperkingen xmeml-kleur en NDF-drift), `docs/API.md` afronden.
- [ ] Commit `docs: Dutch README and API reference`.

### Task 14: Eindverificatie
- [ ] `npm test` volledig groen; build-release draait; PHP-lint `php -l` op alle files; Playwright-rooktest.
- [ ] Push branch.
