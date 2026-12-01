#!/bin/bash
# Laat de Marker Logger automatisch starten bij inloggen (LaunchAgent, geen sudo nodig).
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
export APP_DIR
# shellcheck source=lib/bootstrap.sh
source "$APP_DIR/lib/bootstrap.sh"

LABEL="nl.buzepol.markers"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$DATA_DIR/logs"
QUIET="${1:-}"

pause() { [ "$QUIET" = "--quiet" ] || read -r -p "Druk op Enter om dit venster te sluiten." _ || true; }

# macOS (TCC) staat achtergrondprocessen niet toe in Documenten, Bureaublad, Downloads of iCloud Drive.
case "$APP_DIR/" in
  "$HOME/Documents/"*|"$HOME/Desktop/"*|"$HOME/Downloads/"*|"$HOME/Library/Mobile Documents/"*)
    fail "Autostart werkt niet vanuit Documenten, Bureaublad, Downloads of iCloud Drive (macOS blokkeert dat).

  Verplaats de map BuzepolMarkers naar je eigen Programma's-map (~/Applications,
  maak die aan als hij nog niet bestaat) en start install-autostart.command daar opnieuw.
  Je data blijft gewoon bewaard."
    pause; exit 1 ;;
esac

ensure_runtime || { pause; exit 1; }
mkdir -p "$HOME/Library/LaunchAgents" "$LOG_DIR"

xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(xml "$NODE_BIN")</string>
    <string>--disable-warning=ExperimentalWarning</string>
    <string>$(xml "$APP_DIR/server.js")</string>
  </array>
  <key>WorkingDirectory</key><string>$(xml "$APP_DIR")</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>$(xml "$LOG_DIR/launchd.log")</string>
  <key>StandardErrorPath</key><string>$(xml "$LOG_DIR/launchd.log")</string>
</dict>
</plist>
EOF

if command -v launchctl >/dev/null; then
  launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
  if launchctl bootstrap "gui/$(id -u)" "$PLIST"; then
    say "Autostart staat aan. De server draait nu op de achtergrond en start voortaan bij het inloggen."
    say "Log: $LOG_DIR/launchd.log"
    say "Let op: verplaats je deze map, voer dit script dan opnieuw uit."
  else
    fail "launchctl kon de LaunchAgent niet laden."
    pause; exit 1
  fi
else
  say "launchctl niet gevonden (geen macOS?). Plist geschreven naar $PLIST."
fi
pause
