#!/bin/bash
# Buzepol Marker Logger — starten (dubbelklik in Finder).
# Eerste keer: rechtsklik → Open (Gatekeeper). Zie README.txt.
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
export APP_DIR
# shellcheck source=lib/bootstrap.sh
source "$APP_DIR/lib/bootstrap.sh"

clear 2>/dev/null || true
say "Buzepol Marker Logger $(cat "$APP_DIR/VERSION" 2>/dev/null)"
say "-------------------------------------"

if ! ensure_runtime; then
  say ""
  read -r -p "Druk op Enter om dit venster te sluiten." _ || true
  exit 1
fi

if [ -f "$HOME/Library/LaunchAgents/nl.buzepol.markers.plist" ] && curl -fs -m 2 "http://127.0.0.1:8787/api/time" >/dev/null 2>&1; then
  say "De Marker Logger draait al op de achtergrond (autostart)."
  say "Open http://127.0.0.1:8787/ in je browser."
  command -v open >/dev/null && open "http://127.0.0.1:8787/"
  read -r -p "Druk op Enter om dit venster te sluiten." _ || true
  exit 0
fi

say "Server start. Sluit dit venster (of Ctrl+C) om te stoppen."
say ""
( sleep 1.5; command -v open >/dev/null && open "http://127.0.0.1:8787/" ) >/dev/null 2>&1 &
exec "$NODE_BIN" --disable-warning=ExperimentalWarning "$APP_DIR/server.js"
