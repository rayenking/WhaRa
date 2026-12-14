# WhaRa local UI development (no Web Inspector)

WhaRa's debug build includes a small **local-only command bridge** for inspecting and
modifying the running WKWebView. It exists to debug WhatsApp Web's changing
layout without opening Developer Tools, clicking the desktop, or relying on
AppleScript/Accessibility UI selectors.

It is compiled **only in debug builds on macOS**. Release builds do not
start a socket or include the bridge module.

## Start

From the repository root:

```sh
# First launch builds a debug .app, signs it locally and opens the bundle.
./scripts/run-debug-app.sh --rebuild

# Next launches reuse the verified bundle; --rebuild recompiles sources.
./scripts/run-debug-app.sh
```

**Do not run `./target/debug/whara` directly for microphone or camera tests.**
A bare Mach-O executable does not give macOS TCC a reliable app-bundle
identity. Two recorded macOS crashes were explicit privacy aborts because
`NSMicrophoneUsageDescription` was not recognized, even though it exists in
the repository source. The runner verifies the bundled `Info.plist`, ad-hoc
codesigns the complete .app with microphone/camera entitlements, and launches
it via `open`. Both mic/camera prompts (and user consent) are still controlled
by macOS; this script does **not** grant the permissions automatically.
To package/verify without opening the UI, pass `--build-only`.

### Avoid repeated macOS Keychain authorization prompts

macOS remembers an application's **code-signing requirement**, not just its
window title. A development app signed with `codesign --sign -` is ad-hoc
signed. Its code hash changes every time the native executable is rebuilt,
so Keychain may ask again even if you previously chose **Always Allow**.
This was confirmed in the local securityd logs (multiple debug hashes and
bundle paths). Apple documents the same behavior in TN3127.

**For all CSS, injected UI and theme changes: do not rebuild or restart.**
Use the existing private Dev Bridge instead:

```sh
python3 scripts/whara-dev.py reload-theme
python3 scripts/whara-dev.py reload-ui
```

These commands reload only WhaRa injection and preserve the running WhatsApp
Web session. Use one or the other depending on which file you edited.

**For native Rust changes:** set up a *persistent local code-signing identity*
once using Keychain Access → Certificate Assistant → Create a Certificate,
select a unique name (e.g. `WhaRa Local Dev`) and certificate type **Code
Signing**. This is a local development certificate, not a notarized release
identity. Inspect available identities using `security find-identity -v -p
codesigning`, then opt into signing with it:

```sh
WHARA_DEV_SIGN_IDENTITY="WhaRa Local Dev" ./scripts/run-debug-app.sh --rebuild
```

On first use, macOS may ask permission for `codesign` to use the certificate
private key, and Keychain may ask once to trust the WhaRa app's new signature.
Review those requests and choose **Always Allow** only when the names and
purposes match. Future rebuilds signed with that **same identity** should keep
a stable app identity. Do not use ad-hoc signing again for that account. Do not
reset the user's WhatsApp data or modify existing Keychain item access rules.

The launcher intentionally does **not** create trust anchors, unlock the
login Keychain, change Keychain ACLs or bypass authorization prompts on your
behalf. No valid signing identity was found on this Mac during investigation,
so ad-hoc signing remains the fallback until the one-time setup is completed.

If another WhaRa instance is running, close it normally first (WhaRa is
single-instance). The development socket lives at:

```
~/Library/Caches/whara-dev-bridge/bridge.sock
```

The bridge directory is mode `0700` and its socket mode `0600`. Only local
processes running as the current macOS user can connect. There is **no TCP port**,
public API, or new WhatsApp-facing Tauri IPC command.

## Useful commands

All commands run from the repository root:

```sh
# Is the debug application connected?
python3 scripts/whara-dev.py status

# Safe structure-only report: viewport, panes, drawers, widths, scroll,
# sidebar icon availability (no contact names or message contents).
python3 scripts/whara-dev.py inspect

# Resize the app without using a mouse.
python3 scripts/whara-dev.py size 470 800
python3 scripts/whara-dev.py size 980 800

# Navigate through WhatsApp's *original* sidebar button handlers and inspect.
python3 scripts/whara-dev.py nav Calls
python3 scripts/whara-dev.py nav Status
python3 scripts/whara-dev.py nav Channels
python3 scripts/whara-dev.py nav Communities
python3 scripts/whara-dev.py nav Media
python3 scripts/whara-dev.py nav Settings
python3 scripts/whara-dev.py nav Chats

# Evaluate a synchronous JS expression and receive its JSON result.
python3 scripts/whara-dev.py eval '({mode:__wharaUi?.diagnostics().compactMode, width:innerWidth})'

# Execute a script file in the existing WKWebView.
# To return a value, end your JavaScript file with a return statement.
python3 scripts/whara-dev.py run /tmp/inspect-whara.js

# Trial CSS: no source changes, immediately visible in the current view.
python3 scripts/whara-dev.py css /tmp/compact-fix.css
python3 scripts/whara-dev.py clear-css

# After editing src-tauri/resources/whara-ui.js:
# Destroys the old injected WhaRa controls/styles and starts the new script,
# while leaving WhatsApp Web, its React nodes and account session in place.
python3 scripts/whara-dev.py reload-ui

# Theme Studio iteration: reload theme CSS engine and preset definitions
# while preserving the logged-in WhatsApp session.
python3 scripts/whara-dev.py reload-theme

# Inspect the local preferences window (no remote WhatsApp IPC).
python3 scripts/whara-dev.py open-prefs
python3 scripts/whara-dev.py prefs-eval 'document.querySelectorAll(".theme-preset").length'
```

`eval` accepts a **single synchronous JavaScript expression**. The `run`
subcommand accepts JavaScript statements (with explicit `return` for output).
The bridge inserts the code directly through native WKWebView's JavaScript
execution API rather than using JS `eval()`/`new Function()`, which WhatsApp
blocks via Content Security Policy. `prefs-eval` and `prefs-run` target only
the local Preferences window and never the remote WhatsApp origin.

Example `/tmp/inspect-whara.js`:

```js
const drawer = document.querySelector('[data-testid="drawer-left"]');
const rect = drawer?.getBoundingClientRect();
return {
  hasDrawer: Boolean(drawer),
  drawerWidth: rect && Math.round(rect.width),
  viewportWidth: innerWidth
};
```

## Notifications and the Rynamic bridge

WhatsApp Web's `Notification` and service-worker `showNotification` calls are
replaced in `whara-inject.js` and posted by `notify.rs`:

- Signed `.app` builds post through `UNUserNotificationCenter` (sender photo
  attachment, tag replacement, click opens the chat). Plain `cargo run` falls
  back to the Tauri plugin, which posts as Terminal.
- The host log `~/Library/Logs/WhaRa/debug.log` shows
  `notification authorization granted: …`. An ad-hoc signed debug build gets a
  new code identity on each rebuild, and macOS may then deny notifications;
  sign with a stable identity (`WHARA_DEV_SIGN_IDENTITY`) to keep the grant.

With **Preferences → Notifications → Rynamic**, `rynamic.rs` connects to
`~/Library/Application Support/Rynamic/bridge.sock` (only when owned by the
current user) and speaks protocol v1 from `docs/RYNAMIC_HANDOFF_PROMPT.md`:
`hello`, `notification`, `retract`, `unread`, `call` out; `action` (`open`,
`reply`, `dismiss`, `answer`, `decline`, `hangup`, `mute`, `unmute`) in, each
answered with a `result`. While Rynamic is unreachable,
notifications go to macOS as usual.

Calls: the page watches `WAWebCallCollection.activeCall` and reports
`call` events (`incoming`, `ongoing`, `ended`). `answer` and `decline` go
through WhatsApp's own notification action bus (`accept_call` /
`decline_call`) and succeed only once the call has left the ringing state;
`hangup`, `mute` and `unmute` use the VoIP stack calls behind the call panel
buttons. While Rynamic is connected, WhatsApp's incoming-call banner is not
forwarded, since the call pill replaces it.

Replies use WhatsApp's own notification quick reply (the banner object that
registers with `WAWebSwNotificationBannerRegistry`), so they go to exactly
the chat the notification came from. For other notifications WhaRa opens the chat and only
types the reply when the open chat's title matches and its composer is empty.

Test without Rynamic (quit Rynamic first; the mock refuses a live socket):

```sh
python3 scripts/rynamic-mock.py                    # prints events, no message text
python3 scripts/rynamic-mock.py --on-notify open   # answer each notification with "open"
```

Do not use `--on-notify reply` with a real account unless you mean to send
that reply.

## README screenshots

The screenshots in `docs/screenshots/` are taken from the real debug app.
`scripts/demo-screenshot.js` edits the live page in place, as you would in Web
Inspector: WhatsApp's own elements stay, and only text nodes (names, messages,
times, counts) and avatar `<img>` sources (cartoon pictures) change. A
MutationObserver re-applies the edits when WhatsApp re-renders. Nothing is
sent or saved; reloading the page restores the real UI.

```bash
S=$(mktemp -d)
{ cat scripts/demo-screenshot.js; echo 'return __wharaDemo.list();'; } > "$S/list.js"
{ cat scripts/demo-screenshot.js; echo 'return __wharaDemo.conversation();'; } > "$S/conv.js"
{ cat scripts/demo-screenshot.js; echo 'return __wharaDemo.verify();'; } > "$S/verify.js"

python3 scripts/whara-dev.py size 470 740
python3 scripts/whara-dev.py run "$S/list.js"     # chat list
python3 scripts/whara-dev.py run "$S/verify.js"   # must report "clean": true
```

For the conversation shot, open a chat **without unread messages** (opening
one marks it read) that has text messages in both directions, then run
`conv.js` and `verify.js` again. Capture only while `verify` reports
`"clean": true`; it lists leftovers by location and length only, never their
text. The WhaRa window must be on screen for `screencapture -o -l <window-id>`.

## Privacy and security

**Only run scripts you wrote or trust.** The development tool can evaluate
arbitrary JavaScript in a logged-in WhatsApp Web page and could read private
conversations if instructed to. The built-in `inspect` command intentionally
reports only layout geometry and known navigation labels.

Do not print or publish message bodies, phone numbers, contact names, cookies,
QR tokens or session credentials from a real account. If screenshots are
required for public documentation, use synthetic fixtures and do not commit a
debug overlay into production injection.

The debug socket is local and private, but another process running as your
macOS user could connect. Quit the debug app when not developing. Never expose
the socket to a remote shell, port-forward or untrusted automation.

## About releases

- `cargo build --release` / `cargo tauri build` excludes `dev_bridge.rs`.
- No Web Inspector is opened automatically, even in a debug build.
- Debug audio/video testing uses a signed `.app`, not a bare executable.
- The entitlements file allows macOS to *ask* for mic/camera consent; it does
  not bypass user privacy settings or guarantee WhatsApp Web calling support.
- Pop-out call windows default to WKWebView's **native** window-open handling.
  For an A/B test of the earlier app-managed popup, completely quit WhaRa,
  then use `open --env WHARA_CALL_POPUP_BACKEND=tauri target/debug/bundle/macos/WhaRa.app`
  (or the signed preview bundle). Quit and reopen normally to restore native
  mode. Only run call tests with the caller's consent.
- Development-only CSS previews are not persisted and disappear when you reload.
- Your existing release updater and WhatsApp Web networking are unaffected.
