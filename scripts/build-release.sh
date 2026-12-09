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

# ---------- Mac-zip: alleen "Buzepol Markers.app" + README ----------
APPB="$STAGE/Buzepol Markers.app"
RES="$APPB/Contents/Resources/app"
mkdir -p "$APPB/Contents/MacOS" "$RES"
sed "s/__VERSION__/$VER/g" "$ROOT/local/macos/Info.plist.template" > "$APPB/Contents/Info.plist"
cp "$ROOT/local/macos/launcher.sh" "$APPB/Contents/MacOS/BuzepolMarkers"
chmod +x "$APPB/Contents/MacOS/BuzepolMarkers"
cp "$ROOT/local/macos/AppIcon.icns" "$APPB/Contents/Resources/AppIcon.icns"
cp -R "$ROOT/local/lib" "$RES/lib"
cp "$ROOT/local/server.js" "$ROOT/local/runtime.version" "$ROOT/local/config.example.jsonc" "$RES/"
cp "$ROOT/VERSION" "$RES/VERSION"
cp -R "$ROOT/shared-frontend" "$RES/app"
printf '{ "type": "module" }\n' > "$RES/package.json"
cp "$ROOT/docs/README.nl.md" "$STAGE/README.txt"
rm -f "$DIST/$ZIP"
(cd "$STAGE" && zip -qrX "$DIST/$ZIP" "Buzepol Markers.app" README.txt)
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
