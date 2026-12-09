#!/bin/bash
# Buzepol Markers.app — starter. Start de server op de achtergrond (eenmalig de Node-runtime downloaden)
# en opent de web-interface in de browser. Draait de server al, dan opent alleen de browser.
APP_DIR="$(cd "$(dirname "$0")/../Resources/app" && pwd)"
export APP_DIR
DATA_DIR="${BUZEPOL_MARKERS_HOME:-$HOME/Library/Application Support/BuzepolMarkers}"
export RUNTIME_ROOT="${RUNTIME_ROOT:-$DATA_DIR/runtime}"
LOG_DIR="$DATA_DIR/logs"
LOG="$LOG_DIR/app.log"
PIDFILE="$DATA_DIR/server.pid"
mkdir -p "$LOG_DIR"

# shellcheck source=../lib/bootstrap.sh
source "$APP_DIR/lib/bootstrap.sh"

notify() {
  if command -v osascript >/dev/null 2>&1; then
    osascript -e "display notification \"$1\" with title \"Buzepol Markers\"" >/dev/null 2>&1 || true
  fi
  printf '%s\n' "$1"
}

alert() {
  if command -v osascript >/dev/null 2>&1; then
    osascript -e 'on run argv' -e 'display dialog (item 1 of argv) with title "Buzepol Markers" buttons {"OK"} default button 1 with icon stop' -e 'end run' "$1" >/dev/null 2>&1 || true
  fi
  printf 'FOUT: %s\n' "$1" >&2
}

open_browser() {
  [ -n "${BM_NO_BROWSER:-}" ] && return 0
  if command -v open >/dev/null 2>&1; then open "$1"
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$1" >/dev/null 2>&1 &
  fi
}

running() { curl -fs -m 2 "http://127.0.0.1:$1/api/time" >/dev/null 2>&1; }

{ echo; echo "=== $(date '+%Y-%m-%d %H:%M:%S') start ==="; } >> "$LOG"

# Runtime (eenmalig ~50 MB downloaden; daarna offline)
detect_platform >> "$LOG" 2>&1 || { alert "Deze Mac wordt niet ondersteund. Zie $LOG"; exit 1; }
if ! runtime_ok; then
  notify "Eerste start: Node.js wordt eenmalig gedownload (±50 MB). Even geduld…"
  if ! ensure_runtime >> "$LOG" 2>&1; then
    alert "De Node-runtime kon niet worden gedownload. De eerste start heeft éénmalig internet nodig. Probeer het opnieuw met internet. Details: $LOG"
    exit 1
  fi
fi

PORT="$("$NODE_BIN" "$APP_DIR/lib/print-port.js" 2>>"$LOG")"
PORT="${PORT:-8787}"
URL="http://127.0.0.1:$PORT/"

if running "$PORT"; then
  echo "De Marker Logger draait al op $URL"
  open_browser "$URL"
  exit 0
fi

nohup "$NODE_BIN" --disable-warning=ExperimentalWarning "$APP_DIR/server.js" >> "$LOG" 2>&1 < /dev/null &
echo $! > "$PIDFILE"
disown 2>/dev/null || true

for _ in $(seq 1 100); do
  if running "$PORT"; then
    echo "Server gestart op $URL"
    open_browser "$URL"
    exit 0
  fi
  if ! kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then break; fi
  sleep 0.2
done

alert "De server kon niet starten. Mogelijk is poort $PORT al in gebruik. Details: $LOG"
exit 1
