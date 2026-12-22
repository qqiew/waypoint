#!/usr/bin/env bash
# Builds mac/build/Waypoint.app. Flags: --install (copy to ~/Applications), --open (launch afterwards).
set -euo pipefail

INSTALL=0; OPEN=0
for a in "$@"; do
  case "$a" in
    --install) INSTALL=1 ;;
    --open) OPEN=1 ;;
    *) echo "unknown flag: $a" >&2; exit 2 ;;
  esac
done

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MAC="$REPO/mac"
APP="$MAC/build/Waypoint.app"
VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$REPO/package.json" | head -1)"
VERSION="${VERSION:-0.1.0}"

# Shift left: never package a server or UI that fails its tests.
if [ "${SKIP_TESTS:-0}" != "1" ]; then
  echo "==> npm test"
  (cd "$REPO" && npm test --silent) || { echo "Tests failed: not building the app. (SKIP_TESTS=1 to override.)" >&2; exit 1; }
fi

echo "==> swift build (release)"
swift build -c release --package-path "$MAC"
BIN="$(swift build -c release --package-path "$MAC" --show-bin-path)/Waypoint"

echo "==> assembling $APP"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/server"
cp "$BIN" "$APP/Contents/MacOS/Waypoint"

sed -e "s|__VERSION__|$VERSION|g" -e "s|__DATA__|$REPO/data|g" "$MAC/Support/Info.plist.template" > "$APP/Contents/Info.plist"

# icon
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
swift "$MAC/Support/make-icon.swift" "$TMP/icon.png"
SET="$TMP/AppIcon.iconset"; mkdir "$SET"
for s in 16 32 128 256 512; do
  sips -z $s $s "$TMP/icon.png" --out "$SET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) "$TMP/icon.png" --out "$SET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$SET" -o "$APP/Contents/Resources/AppIcon.icns"
# swapped onto the Dock at runtime while the app is in dark mode
swift "$MAC/Support/make-icon.swift" "$APP/Contents/Resources/AppIconDark.png" dark

# bundled server (never data/)
SRV="$APP/Contents/Resources/server"
cp "$REPO/server.js" "$REPO/package.json" "$SRV/"
for d in lib public seed; do cp -R "$REPO/$d" "$SRV/$d"; done

codesign --force --deep --sign - "$APP"
echo "==> built: $APP"

if [ "$INSTALL" = 1 ]; then
  if pgrep -x Waypoint >/dev/null 2>&1; then
    echo "==> quitting running Waypoint"
    osascript -e 'quit app "Waypoint"' || true
    for _ in $(seq 1 25); do pgrep -x Waypoint >/dev/null 2>&1 || break; sleep 0.2; done
  fi
  mkdir -p "$HOME/Applications"
  rm -rf "$HOME/Applications/Waypoint.app"
  cp -R "$APP" "$HOME/Applications/Waypoint.app"
  APP="$HOME/Applications/Waypoint.app"
  echo "==> installed: $APP"
fi

if [ "$OPEN" = 1 ]; then open "$APP"; fi
echo "$APP"
