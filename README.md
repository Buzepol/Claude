# Buzepol Marker Logger

Offline-first tool om tijdens een opname markers met tijdstempel te plaatsen (Stream Deck via Bitfocus
Companion 5, of de web-interface op Mac/telefoon/tablet) en ze te exporteren naar Premiere Pro (FCP7 XML),
DaVinci Resolve (EDL) of CSV.

- `local/` — lokale Node-server (draait op de Mac met Companion), start-/update-/autostart-scripts
- `online/` — PHP-instance voor tools.buzepol.nl/markers (sync, archief, download)
- `shared-frontend/` — de web-interface, door beide backends geserveerd
- `docs/README.nl.md` — **volledige handleiding** (installatie, Companion, sync, Premiere-workflow)
- `docs/API.md` — REST-API

Tests: `npm test` (Node ≥ 22.13, PHP 8 met pdo_sqlite voor de sync-tests).
