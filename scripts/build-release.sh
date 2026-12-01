#!/bin/bash
# Bouwt de releasebestanden:
#   dist/buzepol-markers-<versie>.zip          → download-zip voor de Mac (geen Node erin)
#   dist/online/                                → klaar om naar tools.buzepol.nl/markers te uploaden
#   dist/buzepol-markers-online-<versie>.zip   → dezelfde online-map als één zip
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="${BM_DIST:-$ROOT/dist}"
VER="$(tr -d '[:space:]' < "$ROOT/VERSION")"
NODEV="$(tr -d '[:space:]' < "$ROOT/local/runtime.version")"
ZIP="buzepol-markers-$VER.zip"

sha() { if command -v shasum >/dev/null; then shasum -a 256 "$1" | awk '{print $1}'; else sha256sum "$1" | awk '{print $1}'; fi; }

mkdir -p "$DIST"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

# ---------- Mac-zip ----------
APP="$STAGE/BuzepolMarkers"
mkdir -p "$APP"
cp -R "$ROOT/local/lib" "$APP/lib"
cp "$ROOT/local/server.js" "$ROOT/local/runtime.version" "$ROOT/local/config.example.jsonc" "$APP/"
cp "$ROOT"/local/*.command "$APP/"
cp "$ROOT/VERSION" "$APP/VERSION"
cp -R "$ROOT/shared-frontend" "$APP/app"
cp "$ROOT/docs/README.nl.md" "$APP/README.txt"
printf '{ "type": "module" }\n' > "$APP/package.json"
chmod +x "$APP"/*.command
rm -f "$DIST/$ZIP"
(cd "$STAGE" && zip -qrX "$DIST/$ZIP" BuzepolMarkers)
ZIPSHA="$(sha "$DIST/$ZIP")"

# ---------- online-map ----------
ONL="$DIST/online"
rm -rf "$ONL"
mkdir -p "$ONL"
cp -R "$ROOT/online/." "$ONL/"
rm -f "$ONL/router-dev.php" "$ONL/data/.gitkeep" "$ONL/download/files/.gitkeep"
cp -R "$ROOT/shared-frontend/." "$ONL/"
cp "$DIST/$ZIP" "$ONL/download/files/$ZIP"
cat > "$ONL/version.json" <<EOF
{
  "version": "$VER",
  "file": "$ZIP",
  "sha256": "$ZIPSHA",
  "node": "$NODEV",
  "notes": ""
}
EOF
rm -f "$DIST/buzepol-markers-online-$VER.zip"
(cd "$ONL" && zip -qrX "$DIST/buzepol-markers-online-$VER.zip" .)

echo "Klaar:"
echo "  $DIST/$ZIP  (sha256 $ZIPSHA)"
echo "  $DIST/online/  → upload de inhoud naar tools.buzepol.nl/markers/"
echo "  $DIST/buzepol-markers-online-$VER.zip"
