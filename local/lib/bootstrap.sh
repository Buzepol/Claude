#!/bin/bash
# Gedeelde functies voor de .command-scripts: zorgt voor een eigen Node-runtime in ./runtime.
# Gebruikt nooit een systeem-Node, en heeft na de eerste download geen internet meer nodig.

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
DATA_DIR="${BUZEPOL_MARKERS_HOME:-$HOME/Library/Application Support/BuzepolMarkers}"
# Map voor de Node-runtime. De .app zet dit op Application Support, zodat de app-bundle zelf ongewijzigd blijft.
RUNTIME_ROOT="${RUNTIME_ROOT:-$APP_DIR/runtime}"
NODE_VERSION="$(tr -d '[:space:]' < "$APP_DIR/runtime.version")"
MIRROR_BASE="${BM_MIRROR:-https://tools.buzepol.nl/markers/runtime}"
NODEJS_BASE="${BM_NODEJS_BASE:-https://nodejs.org/dist}"

say()  { printf '%s\n' "$*"; }
fail() { printf '\n\033[31mFOUT:\033[0m %s\n' "$*" >&2; return 1; }

detect_platform() {
  local os arch
  os="${BM_PLATFORM:-$(uname -s | tr '[:upper:]' '[:lower:]')}"
  case "$os" in
    darwin|linux) ;;
    *) fail "Niet-ondersteund besturingssysteem: $os"; return 1 ;;
  esac
  arch="${BM_ARCH:-$(uname -m)}"
  case "$arch" in
    arm64|aarch64) arch=arm64 ;;
    x86_64|amd64)  arch=x64 ;;
    *) fail "Niet-ondersteunde processor: $arch"; return 1 ;;
  esac
  PLATFORM="$os"
  ARCH="$arch"
  NODE_DIST="node-v${NODE_VERSION}-${PLATFORM}-${ARCH}"
  NODE_TARBALL="${NODE_DIST}.tar.gz"
  RUNTIME_DIR="$RUNTIME_ROOT/$NODE_DIST"
  NODE_BIN="$RUNTIME_DIR/bin/node"
}

runtime_ok() {
  [ -x "$NODE_BIN" ] && [ "$("$NODE_BIN" --version 2>/dev/null)" = "v${NODE_VERSION}" ]
}

sha256_of() {
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  else sha256sum "$1" | awk '{print $1}'; fi
}

# Download van één bron + controle tegen SHASUMS256.txt van diezelfde bron.
try_download() {
  local base="$1" tmp="$2" expected actual
  say "Downloaden van $base/ …"
  curl -fsSL --connect-timeout 10 --retry 2 -o "$tmp/SHASUMS256.txt" "$base/SHASUMS256.txt" || return 1
  expected="$(awk -v f="$NODE_TARBALL" '$2 == f {print $1}' "$tmp/SHASUMS256.txt")"
  if [ -z "$expected" ]; then
    say "  $NODE_TARBALL staat niet in SHASUMS256.txt van deze bron."
    return 1
  fi
  curl -fL --connect-timeout 10 --retry 2 --progress-bar -o "$tmp/$NODE_TARBALL" "$base/$NODE_TARBALL" || return 1
  actual="$(sha256_of "$tmp/$NODE_TARBALL")"
  if [ "$actual" != "$expected" ]; then
    say "  Controlegetal klopt NIET (verwacht $expected, kreeg $actual). Bestand wordt niet gebruikt."
    rm -f "$tmp/$NODE_TARBALL"
    return 1
  fi
  say "  Controlegetal (SHA-256) klopt."
  return 0
}

ensure_runtime() {
  detect_platform || return 1
  if runtime_ok; then return 0; fi

  say ""
  say "Eenmalige installatie: Node.js $NODE_VERSION ($PLATFORM-$ARCH) wordt in deze map gezet."
  say "Daarna werkt de Marker Logger volledig zonder internet."
  say ""
  mkdir -p "$RUNTIME_ROOT"
  local tmp ok=""
  tmp="$(mktemp -d "$RUNTIME_ROOT/.download.XXXXXX")"
  if try_download "$NODEJS_BASE/v$NODE_VERSION" "$tmp"; then ok=1
  elif try_download "$MIRROR_BASE/v$NODE_VERSION" "$tmp"; then ok=1
  fi
  if [ -z "$ok" ]; then
    rm -rf "$tmp"
    fail "De Node-runtime kon niet worden gedownload.

  De eerste keer starten heeft éénmalig internet nodig (ongeveer 50 MB).
  - Controleer de internetverbinding en start start.command opnieuw.
  - Geen internet hier? Kopieer de map 'runtime' van een Mac waarop de
    Marker Logger al eens gestart is naar deze map, of zet het bestand
    $NODE_TARBALL (van nodejs.org) samen met SHASUMS256.txt op
    $MIRROR_BASE/v$NODE_VERSION/."
    return 1
  fi
  say "Uitpakken…"
  tar -xzf "$tmp/$NODE_TARBALL" -C "$tmp" || { rm -rf "$tmp"; fail "Uitpakken mislukt."; return 1; }
  rm -rf "$RUNTIME_DIR"
  mv "$tmp/$NODE_DIST" "$RUNTIME_DIR"
  rm -rf "$tmp"
  # Oude runtime-versies opruimen (alleen mappen die wij zelf maakten).
  local d
  for d in "$RUNTIME_ROOT"/node-v*; do
    [ -d "$d" ] && [ "$d" != "$RUNTIME_DIR" ] && rm -rf "$d"
  done
  runtime_ok || { fail "De gedownloade Node-runtime start niet."; return 1; }
  say "Node.js $NODE_VERSION staat klaar."
  say ""
}
