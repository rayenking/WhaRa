#!/usr/bin/env bash
# Launch the *bundled* debug app so macOS TCC sees Info.plist and the
# camera/microphone entitlements. Never launch target/debug/whara directly for
# voice/video testing: it is a bare Mach-O executable, not an app bundle.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo"
bundle="$repo/target/debug/bundle/macos/WhaRa.app"
plist="$bundle/Contents/Info.plist"
entitlements="$repo/src-tauri/Entitlements.plist"

rebuild=false
build_only=false
for arg in "$@"; do
  case "$arg" in
    --rebuild) rebuild=true ;;
    --build-only) build_only=true ;;
    *) echo "Unknown argument: $arg (use --rebuild and/or --build-only)" >&2; exit 2 ;;
  esac
done

if [[ "$rebuild" == true || ! -f "$plist" ]]; then
  # Updater artifacts are a release-only concern and require private keys.
  cargo tauri build --debug --bundles app --ci \
    --config src-tauri/tauri.conf.json \
    --config '{"bundle":{"createUpdaterArtifacts":false}}'
fi

# A standalone Rust binary may contain an embedded __info_plist section, but
# an app bundle gives TCC a stable CFBundleIdentifier and privacy descriptions.
for key in CFBundleIdentifier NSMicrophoneUsageDescription NSCameraUsageDescription; do
  value="$(plutil -extract "$key" raw "$plist")"
  if [[ -z "$value" ]]; then
    echo "Missing $key in $plist; refusing to launch" >&2
    exit 1
  fi
done

# Tauri's debug bundler can retain cargo's linker-signed Mach-O, which is not
# a valid signed .app by itself. Sign the complete bundle with the same
# hardened-runtime permissions used by a release. Re-sign only if needed.
signed=false
if codesign --verify --deep --strict "$bundle" >/dev/null 2>&1; then
  granted="$(codesign -d --entitlements - "$bundle" 2>/dev/null || true)"
  if [[ "$granted" == *com.apple.security.device.audio-input* && \
        "$granted" == *com.apple.security.device.camera* ]]; then
    signed=true
  fi
fi
if [[ "$signed" == false ]]; then
  codesign --force --deep --sign - --options runtime \
    --entitlements "$entitlements" "$bundle"
fi
codesign --verify --deep --strict "$bundle"
echo "Verified debug bundle: $bundle"
echo "Microphone and camera privacy strings + entitlements are present."

if [[ "$build_only" == false ]]; then
  # Launch as a macOS app, not as the bare Contents/MacOS executable.
  open "$bundle"
  echo "Started WhaRa debug .app (Web Inspector remains closed)."
fi
