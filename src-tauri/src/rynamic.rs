//! Optional bridge to Rynamic, the user's local "Dynamic Island" app.
//!
//! When the "Notifications → Rynamic" preference is on, WhaRa connects as a
//! client to Rynamic's private Unix socket and sends structured events
//! (notifications, retractions, unread count) as newline-delimited JSON.
//! Rynamic answers with actions (open, reply, dismiss) that WhaRa performs in
//! WhatsApp Web itself, then reports each result back.
//!
//! Protocol v1 is the contract in `docs/RYNAMIC_HANDOFF_PROMPT.md`.
//! While Rynamic is not reachable every notification falls back to macOS, so
//! choosing Rynamic can never silence WhatsApp.

use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::fs::{FileTypeExt, MetadataExt};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::AppHandle;

/// Protocol version announced in `hello`.
const PROTOCOL: u32 = 1;
/// Longest line accepted from Rynamic (the contract caps lines at 512 KiB).
const MAX_LINE: usize = 512 * 1024;
/// Longest reply text forwarded into a chat.
const MAX_REPLY: usize = 4096;
/// Actions WhaRa can perform.
const ACTIONS: &[&str] = &[
    "open", "reply", "dismiss", "answer", "decline", "hangup", "mute", "unmute",
];
/// Is a call ringing or ongoing (as last reported by the page)?
static CALL_LIVE: AtomicBool = AtomicBool::new(false);
/// Largest call photo forwarded (same cap as notification photos).
const MAX_ICON_BYTES: usize = 256 * 1024;

struct Bridge {
    /// The preference: should the worker keep (re)connecting?
    wanted: AtomicBool,
    /// Is a worker thread alive?
    running: AtomicBool,
    /// Write half of the live connection.
    writer: Mutex<Option<UnixStream>>,
}

fn bridge() -> &'static Bridge {
    static BRIDGE: OnceLock<Bridge> = OnceLock::new();
    BRIDGE.get_or_init(|| Bridge {
        wanted: AtomicBool::new(false),
        running: AtomicBool::new(false),
        writer: Mutex::new(None),
    })
}

/// `~/Library/Application Support/Rynamic/bridge.sock`.
fn socket_path() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")?;
    Some(PathBuf::from(home).join("Library/Application Support/Rynamic/bridge.sock"))
}

/// Only talk to a socket owned by the same user as our home directory, so
/// another account cannot impersonate Rynamic to read message previews.
fn trusted_socket(path: &PathBuf) -> bool {
    let (Ok(socket), Some(home)) = (std::fs::metadata(path), std::env::var_os("HOME")) else {
        return false;
    };
    let Ok(home) = std::fs::metadata(home) else {
        return false;
    };
    socket.file_type().is_socket() && socket.uid() == home.uid()
}

/// True while a Rynamic connection is open.
pub fn connected() -> bool {
    bridge().writer.lock().map(|w| w.is_some()).unwrap_or(false)
}

/// Follow the preference: start or stop the connection worker.
pub fn sync(app: &AppHandle, enabled: bool) {
    let state = bridge();
    state.wanted.store(enabled, Ordering::SeqCst);
    if !enabled {
        if let Ok(mut writer) = state.writer.lock() {
            if let Some(stream) = writer.take() {
                stream.shutdown(std::net::Shutdown::Both).ok();
            }
        }
        return;
    }
    if state.running.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::Builder::new()
        .name("whara-rynamic".into())
        .spawn(move || {
            worker(&app);
            bridge().running.store(false, Ordering::SeqCst);
        })
        .ok();
}

/// Send one event. Returns false when Rynamic is not connected, so the caller
/// can fall back to a macOS notification.
pub fn send(event: &Value) -> bool {
    let Ok(mut line) = serde_json::to_vec(event) else {
        return false;
    };
    line.push(b'\n');
    let Ok(mut writer) = bridge().writer.lock() else {
        return false;
    };
    let Some(stream) = writer.as_mut() else {
        return false;
    };
    if stream.write_all(&line).and_then(|_| stream.flush()).is_ok() {
        return true;
    }
    eprintln!("[whara] rynamic: write failed, falling back to macOS");
    if let Some(stream) = writer.take() {
        stream.shutdown(std::net::Shutdown::Both).ok();
    }
    false
}

fn worker(app: &AppHandle) {
    let mut backoff = 1u64;
    while bridge().wanted.load(Ordering::SeqCst) {
        match connect() {
            Some(stream) => {
                backoff = 1;
                eprintln!("[whara] rynamic: connected");
                serve(app, stream);
                eprintln!("[whara] rynamic: disconnected");
            }
            None => backoff = (backoff * 2).min(10),
        }
        // Sleep in short steps so turning the preference off stops quickly.
        for _ in 0..backoff * 4 {
            if !bridge().wanted.load(Ordering::SeqCst) {
                return;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
    }
}

fn connect() -> Option<UnixStream> {
    let path = socket_path()?;
    if !trusted_socket(&path) {
        return None;
    }
    let stream = UnixStream::connect(&path).ok()?;
    stream.set_write_timeout(Some(Duration::from_secs(2))).ok();
    Some(stream)
}

fn serve(app: &AppHandle, stream: UnixStream) {
    let Ok(reader) = stream.try_clone() else {
        return;
    };
    if let Ok(mut writer) = bridge().writer.lock() {
        *writer = Some(stream);
    }
    send(&json!({
        "type": "hello",
        "protocol": PROTOCOL,
        "app": "WhaRa",
        "bundleID": "com.whara.desktop",
        "version": env!("CARGO_PKG_VERSION"),
        "capabilities": ["notify", "open", "reply", "dismiss", "unread", "call"],
    }));
    // Rynamic may connect after WhatsApp already reported its unread total.
    crate::shell::run_script(app, "globalThis.__wharaNotice?.resync?.();");

    let mut lines = BufReader::new(reader);
    let mut line = Vec::new();
    loop {
        line.clear();
        match lines
            .by_ref()
            .take(MAX_LINE as u64 + 1)
            .read_until(b'\n', &mut line)
        {
            Ok(0) | Err(_) => break,
            Ok(n) if n > MAX_LINE => {
                eprintln!("[whara] rynamic: oversized line, closing");
                break;
            }
            Ok(_) => {}
        }
        if let Ok(message) = serde_json::from_slice::<Value>(&line) {
            handle(app, &message);
        }
    }
    if let Ok(mut writer) = bridge().writer.lock() {
        if let Some(stream) = writer.take() {
            stream.shutdown(std::net::Shutdown::Both).ok();
        }
    }
}

/// Validate one action from Rynamic and hand it to the page.
fn handle(app: &AppHandle, message: &Value) {
    if message["type"] != "action" {
        return;
    }
    let request = message["requestId"].as_str().unwrap_or_default();
    if request.is_empty() || request.len() > 128 {
        return;
    }
    let action = message["action"].as_str().unwrap_or_default();
    let id = message["id"].as_str().unwrap_or_default();
    if !ACTIONS.contains(&action) {
        result(request, false, Some("unsupported action"));
        return;
    }
    if id.is_empty() || id.len() > 160 {
        result(request, false, Some("missing id"));
        return;
    }
    let text: String = message["text"].as_str().unwrap_or_default().to_owned();
    if action == "reply" && (text.trim().is_empty() || text.chars().count() > MAX_REPLY) {
        result(request, false, Some("reply text must be 1-4096 characters"));
        return;
    }
    eprintln!("[whara] rynamic: action {action}");
    let payload = json!({"requestId": request, "action": action, "id": id, "text": text});
    let handle = app.clone();
    // Open, and like WhatsApp's own call notification, Accept/Decline bring
    // WhaRa forward (Rynamic activates the app too); the call needs a visible
    // page for its microphone. Hang up and mute stay in the background.
    let bring_forward = matches!(action, "open" | "answer" | "decline");
    let _ = app.run_on_main_thread(move || {
        if bring_forward {
            crate::shell::resume_active_session(&handle);
        }
        crate::shell::run_script(
            &handle,
            &format!(
                "(globalThis.__wharaNotice?.perform ?? ((a) => \
                 globalThis.__TAURI__?.core?.invoke('rynamic_result', \
                 {{requestId: a.requestId, ok: false, error: 'page not ready'}})))({payload});"
            ),
        );
    });
}

fn result(request: &str, ok: bool, error: Option<&str>) {
    let mut message = json!({"type": "result", "requestId": request, "ok": ok});
    if let Some(error) = error {
        message["error"] = json!(error);
    }
    send(&message);
}

/// The page reports how an action went.
#[tauri::command]
pub fn rynamic_result(request_id: String, ok: bool, error: Option<String>) {
    if request_id.is_empty() || request_id.len() > 128 {
        return;
    }
    let error = error.map(|e| e.chars().take(200).collect::<String>());
    result(&request_id, ok, error.as_deref());
}

/// A call as reported by the page (see `whara-inject.js`).
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CallReport {
    id: String,
    state: String,
    #[serde(default)]
    caller: String,
    #[serde(default)]
    kind: String,
    since: Option<String>,
    #[serde(default)]
    muted: bool,
    #[serde(default)]
    can_answer: bool,
    #[serde(default)]
    can_decline: bool,
    #[serde(default)]
    can_hang_up: bool,
    #[serde(default)]
    can_mute: bool,
    icon: Option<Vec<u8>>,
}

impl CallReport {
    /// Protocol message, or None when a field is out of range.
    fn message(&self) -> Option<Value> {
        if self.id.is_empty() || self.id.len() > 128 {
            return None;
        }
        if !matches!(self.state.as_str(), "incoming" | "ongoing" | "ended") {
            return None;
        }
        let mut message = json!({"type": "call", "id": self.id, "state": self.state});
        if self.state == "ended" {
            return Some(message);
        }
        message["caller"] = json!(self.caller.chars().take(200).collect::<String>());
        message["kind"] = json!(if self.kind == "video" {
            "video"
        } else {
            "voice"
        });
        message["muted"] = json!(self.muted);
        message["canAnswer"] = json!(self.can_answer);
        message["canDecline"] = json!(self.can_decline);
        message["canHangUp"] = json!(self.can_hang_up);
        message["canMute"] = json!(self.can_mute);
        if let Some(since) = self
            .since
            .as_deref()
            .filter(|s| !s.is_empty() && s.len() <= 40)
        {
            message["since"] = json!(since);
        }
        if let Some(icon) = self
            .icon
            .as_deref()
            .filter(|b| !b.is_empty() && b.len() <= MAX_ICON_BYTES)
        {
            message["icon"] = json!(base64(icon));
        }
        Some(message)
    }
}

/// The page reports the current WhatsApp call; forwarded only to Rynamic.
#[tauri::command]
pub fn report_call(app: AppHandle, call: CallReport) {
    // Keep WhatsApp's call UI responsive while WhaRa is hidden, whichever
    // notification target is chosen; restored when the call ends.
    let ringing_or_live = call.state != "ended";
    if CALL_LIVE.swap(ringing_or_live, Ordering::SeqCst) != ringing_or_live {
        crate::shell::keep_running_for_call(&app, ringing_or_live);
    }
    if !crate::config::snapshot(&app).wants_rynamic() {
        return;
    }
    if let Some(message) = call.message() {
        send(&message);
    }
}

/// For the Preferences window.
#[tauri::command]
pub fn rynamic_status(app: AppHandle) -> Value {
    json!({
        "enabled": crate::config::snapshot(&app).wants_rynamic(),
        "connected": connected(),
    })
}

/// Current UTC time as RFC 3339 (`2026-12-14T10:31:00Z`), without a date crate.
pub fn now_rfc3339() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or_default();
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Howard Hinnant's days-from-civil inverse.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

/// Standard base64 for the sender photo in `notification.icon`.
pub fn base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        out.push(TABLE[(n >> 18) as usize & 63] as char);
        out.push(TABLE[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            TABLE[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[n as usize & 63] as char
        } else {
            '='
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_matches_rfc4648_vectors() {
        let cases = [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foob", "Zm9vYg=="),
            ("fooba", "Zm9vYmE="),
            ("foobar", "Zm9vYmFy"),
        ];
        for (plain, encoded) in cases {
            assert_eq!(base64(plain.as_bytes()), encoded);
        }
    }

    fn report(state: &str) -> CallReport {
        CallReport {
            id: "call-1".into(),
            state: state.into(),
            caller: "x".repeat(300),
            kind: "telepathy".into(),
            since: Some("2026-12-14T10:00:00.000Z".into()),
            muted: true,
            can_answer: false,
            can_decline: false,
            can_hang_up: true,
            can_mute: true,
            icon: Some(vec![1, 2, 3]),
        }
    }

    #[test]
    fn call_report_is_clamped_to_the_protocol() {
        let message = report("ongoing").message().unwrap();
        assert_eq!(message["type"], "call");
        assert_eq!(message["kind"], "voice");
        assert_eq!(message["caller"].as_str().unwrap().len(), 200);
        assert_eq!(message["icon"], "AQID");
        assert_eq!(message["canHangUp"], true);
        let ended = report("ended").message().unwrap();
        assert_eq!(
            ended,
            json!({"type": "call", "id": "call-1", "state": "ended"})
        );
        assert!(report("ringing").message().is_none());
    }

    #[test]
    fn timestamp_is_rfc3339_utc() {
        let stamp = now_rfc3339();
        assert_eq!(stamp.len(), 20);
        assert!(stamp.ends_with('Z') && stamp.as_bytes()[10] == b'T');
        assert!(stamp.starts_with("20"));
    }

    #[test]
    fn send_without_connection_reports_fallback() {
        assert!(!send(&json!({"type": "unread", "count": 1})));
    }
}
