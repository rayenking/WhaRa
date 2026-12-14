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

# An ad-hoc signature changes its code identity on every rebuild. macOS
# Keychain remembers the exact binary hash, so WhatsApp Web encrypted
# storage can ask to be unlocked repeatedly. A persistent local code-signing
# certificate keeps the app's designated requirement stable across builds.
# Opt in explicitly; never alter existing Keychain ACLs or stored passwords.
sign_identity="${WHARA_DEV_SIGN_IDENTITY:--}"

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
  signature="$(codesign -dv --verbose=3 "$bundle" 2>&1 || true)"
  matches_identity=false
  if [[ "$sign_identity" == "-" && "$signature" == *"Signature=adhoc"* ]]; then
    matches_identity=true
  elif [[ "$sign_identity" != "-" && "$signature" == *"Authority=$sign_identity"* ]]; then
    matches_identity=true
  fi
  if [[ "$granted" == *com.apple.security.device.audio-input* && \
        "$granted" == *com.apple.security.device.camera* && \
        "$matches_identity" == true ]]; then
    signed=true
  fi
fi
if [[ "$signed" == false ]]; then
  codesign --force --sign "$sign_identity" --options runtime \
    --entitlements "$entitlements" "$bundle"
fi
codesign --verify --deep --strict "$bundle"
echo "Verified debug bundle: $bundle"
echo "Microphone and camera privacy strings + entitlements are present."
if [[ "$sign_identity" == "-" ]]; then
  echo "Note: ad-hoc debug signing changes code identity after native rebuilds." >&2
  echo "For persistent Keychain access use a local Code Signing identity:" >&2
  echo "  WHARA_DEV_SIGN_IDENTITY='Your certificate name' ./scripts/run-debug-app.sh --rebuild" >&2
  echo "For ordinary UI/theme tweaks use reload-ui or reload-theme (no restart)." >&2
else
  echo "Stable development signature: $sign_identity"
fi

if [[ "$build_only" == false ]]; then
  # Launch as a macOS app, not as the bare Contents/MacOS executable.
  # Keep the host's stderr ([whara] diagnostics, never message text) in a
  # log file; `open` would otherwise discard it.
  log_dir="$HOME/Library/Logs/WhaRa"
  mkdir -p "$log_dir"
  log_file="$log_dir/debug.log"
  : > "$log_file"
  open --stdout "$log_file" --stderr "$log_file" "$bundle"
  echo "Started WhaRa debug .app (Web Inspector remains closed)."
  echo "Host log: $log_file"
fi
