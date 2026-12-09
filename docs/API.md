# REST-API — Buzepol Marker Logger

Beide backends (lokale Node-server en online PHP) implementeren dit contract. De frontend werkt ongewijzigd op allebei.
Alle antwoorden zijn JSON met `ok: true|false`; fouten: `{ "ok": false, "error": "<code>" }` met passende HTTP-status.

Basis-URL: lokaal `http://127.0.0.1:8787`, online `https://tools.buzepol.nl/markers` (alle paden hieronder relatief: `/api/...`).

## Authenticatie

| Niveau | Hoe |
|---|---|
| `key` | Query `?key=<apiKey>` of header `X-Api-Key` (Companion-endpoints) |
| `user` | Cookie `bm_sess` na `POST /api/login` (PIN of wachtwoord). Lokaal: localhost zonder login als `localhostSkipsPin` aan staat (apparaatnaam "Mac") |
| `admin` | Cookie na login met admin-wachtwoord |
| `sync` | Header `Authorization: Bearer <syncToken>` (alleen online `POST /api/sync`) |

Rate limits (per IP): login 10/min, Companion 30/s (burst 60), overig 100/s.

## Companion (GET, `key`)

| Endpoint | Antwoord |
|---|---|
| `GET /api/m/{buttonId}` (`&note=` optioneel) | `{ok, id, name, color, tod:"HH:MM:SS"}` |
| `GET /api/undo` | `{ok, undone:{id,name}\|null}` |
| `GET /api/session/start?name=...` (`&fps=` optioneel) | `{ok, session:{id,name}}` — sluit vorige actieve sessie |
| `GET /api/session/stop` | `{ok, session:{id,name}\|null}` |
| `GET /api/status` | `{ok, session:{id,name}\|null, count, last:{name,color,tod}\|null, sync:{enabled,online,lastSyncAt,unsynced}}` |

Foutcodes: `bad_key` (401), `unknown_button` (404), `inactive_button` (409), `no_active_session` (409), `rate_limited` (429).

## Publiek

- `GET /api/info` → `{ok, instance:"local"|"online", version, port, lan:[url], syncEnabled, needsSetup, localhost, auth:{kind,deviceName,implicit}|null, timezone}`
- `GET /api/time` → `{ok, now}` (ms epoch, voor klok-synchronisatie in de browser)
- `POST /api/setup {password}` → eerste admin-wachtwoord (lokaal: alleen vanaf localhost; min. 8 tekens). `already_setup` (409).
- `POST /api/login {password}` (admin) of `{pin, deviceName}` (apparaat) → `{ok, auth}` + cookie. `bad_credentials` (401).
- `POST /api/logout`
- `PATCH /api/device {deviceName}` (`user`) → apparaatnaam = bron van markers.

## Web (`user`, tenzij `admin` vermeld)

- `GET /api/live[?session=id]` → `{ok, now, session, active, markers, buttons, sync}` (live-pagina pollt elke seconde)
- Knoppen: `GET /api/buttons` (incl. inactief) · `POST /api/buttons {name,color,default_note}` (admin) · `PATCH /api/buttons/{id}` (admin; `name,color,default_note,active,sort_order`) · `DELETE /api/buttons/{id}` (admin, soft) · `POST /api/buttons/reorder {ids:[...]}` (admin)
- Sessies: `GET /api/sessions` → `{sessions (met marker_count), active}` · `POST /api/sessions {name,date,fps,drop_frame,offset_ms,clip_start_tc,clip_filename,clip_duration_tc,start?}` · `GET/PATCH /api/sessions/{id}` · `DELETE /api/sessions/{id}` (admin) · `POST /api/sessions/{id}/activate` · `POST /api/sessions/stop` · `GET /api/sessions/{id}/markers`
- Markers: `POST /api/markers {buttonId | name,color, note?, sessionId?, delayed?, clientTs?, tsEstimate?}` — tijdstempel = server-ontvangst, behalve bij `delayed:true` (offline-wachtrij): dan `tsEstimate` (client-tijd gecorrigeerd met gemeten klokverschil). · `PATCH /api/markers/{id} {name,note,color,ts_ms}` · `DELETE /api/markers/{id}` (soft) · `POST /api/undo`
- Instellingen (admin): `GET /api/settings` · `PATCH /api/settings {pin, localhostSkipsPin, timezone, sync:{enabled,url,token,intervalSec}}` · `POST /api/settings/regenerate {what:"apiKey"|"pin"|"syncToken"}` · `POST /api/settings/password {current,password}` (logt alle sessies uit)
- Sync: `GET /api/sync/status` · `POST /api/sync/now` (alleen lokaal)
- Server stoppen (admin, alleen vanaf localhost, alleen lokaal): `POST /api/shutdown`

Validatiefouten: `bad_fps`, `bad_drop_frame`, `bad_tc`, `bad_color`, `bad_status`, `not_found`, `bad_json`, `body_too_large`.

## Sync (online, `sync`)

`POST /api/sync`

```json
{ "since": 123, "changes": { "sessions": [...], "buttons": [...], "markers": [...] } }
```

- De online server past elke record toe met **last-write-wins** op `updated_at` (ms); bij gelijke `updated_at` wint de lexicografisch grootste canonieke string (velden in vaste volgorde, gescheiden door U+0001). Verwijderen = `deleted:1` (tombstone).
- Antwoord: `{ok, applied, skipped, changes:{sessions,buttons,markers}, cursor}` met alle records waarvan de online `seq` > `since`. De lokale server bewaart `cursor` en past de changes met dezelfde regel toe.
- Herhaalde pushes zijn idempotent.
- `GET /api/sync/ping` → `{ok, instance:"online"}` (bereikbaarheidscheck, token vereist).

## Records

```
session: id, name, date, fps, drop_frame, offset_ms, clip_start_tc, clip_filename, clip_duration_tc,
         status(active|closed), origin(local|online), created_at, updated_at, deleted
button:  id(4 tekens), name, color, default_note, sort_order, active, created_at, updated_at, deleted
marker:  id, session_id, ts_ms, button_id, name, color, note, source, delayed, client_ts_ms,
         created_at, updated_at, deleted
```
Kleuren: `green red purple orange yellow white blue cyan`. fps: `23.976 24 25 29.97 30 50 59.94 60`.
De actieve sessie is per instance (niet gesynct); `status` wel.
