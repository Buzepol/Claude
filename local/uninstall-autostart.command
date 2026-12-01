#!/bin/bash
# Zet de autostart van de Marker Logger uit. Data en instellingen blijven bewaard.
LABEL="nl.buzepol.markers"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

if command -v launchctl >/dev/null; then
  launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
fi
if [ -f "$PLIST" ]; then
  rm -f "$PLIST"
  echo "Autostart staat uit en de achtergrondserver is gestopt."
else
  echo "Autostart stond niet aan."
fi
read -r -p "Druk op Enter om dit venster te sluiten." _ || true
