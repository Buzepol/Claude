#!/bin/bash
# Buzepol Marker Logger — bijwerken naar de nieuwste versie van tools.buzepol.nl.
# Data, instellingen en de Node-runtime blijven behouden; er wordt eerst een backup gemaakt.
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
export APP_DIR

# Bash leest scripts regel voor regel: draai vanaf een kopie, want dit bestand wordt zelf vervangen.
if [ -z "${BM_UPDATE_COPY:-}" ]; then
  copy="$(mktemp -t bm-update).sh"
  cp "$0" "$copy"
  BM_UPDATE_COPY=1 exec /bin/bash "$copy" "$@"
fi

# shellcheck source=lib/bootstrap.sh
source "$APP_DIR/lib/bootstrap.sh"
pause() { read -r -p "Druk op Enter om dit venster te sluiten." _ || true; }

say "Buzepol Marker Logger — bijwerken"
say "---------------------------------"
ensure_runtime || { pause; exit 1; }

"$NODE_BIN" --disable-warning=ExperimentalWarning "$APP_DIR/lib/update.js" "$@"
status=$?

if [ "$status" = "10" ]; then
  # Nieuwe versie geïnstalleerd: runtime controleren (versie kan veranderd zijn) en autostart herladen.
  source "$APP_DIR/lib/bootstrap.sh"
  ensure_runtime || { pause; exit 1; }
  if [ -f "$HOME/Library/LaunchAgents/nl.buzepol.markers.plist" ]; then
    say "Autostart opnieuw laden…"
    /bin/bash "$APP_DIR/install-autostart.command" --quiet
  else
    say "Start de Marker Logger opnieuw met start.command."
  fi
fi
pause
