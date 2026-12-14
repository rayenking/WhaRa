//! Native notifications.
//!
//! WhatsApp Web asks WebKit for permission to show notifications, but WKWebView
//! has no consent UI on macOS and answers `denied` immediately. The page layer
//! therefore reports that notifications are granted and forwards each one here.
//!
//! On macOS, notifications go through `UNUserNotificationCenter` directly:
//! - they are posted as WhaRa itself (tauri-plugin-notification posts as
//!   "Terminal" in debug builds, so nothing appeared unless Terminal was
//!   allowed to notify);
//! - a click is routed back to the page, which runs WhatsApp's own `onclick`
//!   and so opens the right chat;
//! - the page's `tag` becomes the request identifier, so a newer notification
//!   for the same chat replaces the older one, and WhatsApp's `close()`
//!   retracts it once the chat is read;
//! - the sender photo, when the page could read it, is attached.
//!
//! Elsewhere (or when the process is not a bundled .app, where the
//! notification center is unavailable) the Tauri plugin is used.

use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;

/// Largest sender photo accepted from the page, in bytes.
const MAX_ICON_BYTES: usize = 256 * 1024;

/// Post one notification. `key` identifies it for replacement, retraction and
/// click routing; `icon` is an optional JPEG/PNG sender photo.
#[tauri::command]
pub fn push_notice(
    app: AppHandle,
    title: String,
    body: String,
    key: Option<String>,
    icon: Option<Vec<u8>>,
    can_reply: Option<bool>,
    is_call: Option<bool>,
) -> Result<(), String> {
    let title = title.trim();
    let body = body.trim();
    if title.is_empty() && body.is_empty() {
        return Ok(());
    }
    let title = if title.is_empty() { "WhaRa" } else { title };
    let key = key.as_deref().map(clean_key).filter(|key| !key.is_empty());
    let icon = icon.filter(|bytes| !bytes.is_empty() && bytes.len() <= MAX_ICON_BYTES);

    // Opt-in: hand the notification to Rynamic. While it is not reachable,
    // fall through to a macOS notification so nothing is ever lost.
    if crate::config::snapshot(&app).wants_rynamic() {
        // Rynamic shows the call itself as a pill with Accept/Decline.
        if is_call.unwrap_or(false) && crate::rynamic::connected() {
            return Ok(());
        }
        let delivered = crate::rynamic::send(&serde_json::json!({
            "type": "notification",
            "id": key.clone().unwrap_or_else(|| format!("n:{}", crate::rynamic::now_rfc3339())),
            "title": title,
            "subtitle": "",
            "body": body,
            "date": crate::rynamic::now_rfc3339(),
            "icon": icon.as_deref().map(crate::rynamic::base64),
            // The page only claims this for WhatsApp message banners that
            // support quick reply; every reply is still checked again there.
            "canReply": can_reply.unwrap_or(false),
        }));
        if delivered {
            return Ok(());
        }
    }

    #[cfg(target_os = "macos")]
    if native::available() {
        return native::post(&app, title, body, key.as_deref(), icon.as_deref());
    }

    let _ = (key, icon);
    let mut builder = app.notification().builder().title(title);
    if !body.is_empty() {
        builder = builder.body(body);
    }
    builder.show().map_err(|reason| reason.to_string())
}

/// Remove a delivered notification, e.g. after WhatsApp marks the chat read.
#[tauri::command]
pub fn retract_notice(key: String, bridge_only: Option<bool>) {
    let key = clean_key(&key);
    if key.is_empty() {
        return;
    }
    crate::rynamic::send(&serde_json::json!({"type": "retract", "id": key}));
    // The page retracts an incoming-call banner from Rynamic only; on macOS
    // that banner stays until WhatsApp itself closes it.
    if bridge_only.unwrap_or(false) {
        return;
    }
    #[cfg(target_os = "macos")]
    if native::available() {
        native::retract(&key);
    }
}

/// Install the click handler and ask macOS for permission once at startup.
pub fn bootstrap(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    if native::available() {
        native::install(app);
    }
    let _ = app;
}

/// Keys come from the page: keep them short and printable.
fn clean_key(key: &str) -> String {
    key.chars()
        .filter(|c| c.is_ascii_graphic())
        .take(128)
        .collect()
}

#[cfg(target_os = "macos")]
mod native {
    use std::path::PathBuf;
    use std::sync::OnceLock;

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{define_class, msg_send, AnyThread};
    use objc2_foundation::{NSArray, NSBundle, NSError, NSString, NSURL};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNMutableNotificationContent, UNNotification,
        UNNotificationAttachment, UNNotificationPresentationOptions, UNNotificationRequest,
        UNNotificationResponse, UNNotificationSound, UNUserNotificationCenter,
        UNUserNotificationCenterDelegate,
    };
    use tauri::{AppHandle, Manager};

    static APP: OnceLock<AppHandle> = OnceLock::new();

    /// `currentNotificationCenter` raises an Objective-C exception outside a
    /// bundled application (e.g. `cargo run`), so only use it from a .app.
    pub fn available() -> bool {
        static BUNDLED: OnceLock<bool> = OnceLock::new();
        *BUNDLED.get_or_init(|| {
            let bundle = NSBundle::mainBundle();
            bundle.bundleIdentifier().is_some() && bundle.bundlePath().to_string().ends_with(".app")
        })
    }

    pub struct Ivars;

    define_class!(
        // SAFETY: NSObject has no subclassing requirements and this class
        // has no Drop implementation.
        #[unsafe(super(NSObject))]
        #[name = "WhaRaNoticeDelegate"]
        #[ivars = Ivars]
        struct NoticeDelegate;

        unsafe impl NSObjectProtocol for NoticeDelegate {}

        unsafe impl UNUserNotificationCenterDelegate for NoticeDelegate {
            /// Show banners even while WhaRa is frontmost: WhatsApp already
            /// suppresses notifications for the chat currently on screen.
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(
                &self,
                _center: &UNUserNotificationCenter,
                _notification: &UNNotification,
                handler: &block2::DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
            ) {
                handler.call((UNNotificationPresentationOptions::Banner
                    | UNNotificationPresentationOptions::List
                    | UNNotificationPresentationOptions::Sound,));
            }

            /// A click: bring the chat window forward and let the page run
            /// WhatsApp's own click handler for that notification.
            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn did_receive(
                &self,
                _center: &UNUserNotificationCenter,
                response: &UNNotificationResponse,
                handler: &block2::DynBlock<dyn Fn()>,
            ) {
                let key = response.notification().request().identifier().to_string();
                eprintln!("[whara] notification clicked ({} char key)", key.len());
                if let Some(app) = APP.get() {
                    let app = app.clone();
                    let _ = app.clone().run_on_main_thread(move || activate(&app, &key));
                }
                handler.call(());
            }
        }
    );

    impl NoticeDelegate {
        fn new() -> Retained<Self> {
            let this = Self::alloc().set_ivars(Ivars);
            // SAFETY: plain NSObject initialiser.
            unsafe { msg_send![super(this), init] }
        }
    }

    fn activate(app: &AppHandle, key: &str) {
        crate::shell::resume_active_session(app);
        if let Ok(key) = serde_json::to_string(key) {
            crate::shell::run_script(app, &format!("globalThis.__wharaNotice?.activate({key});"));
        }
    }

    pub fn install(app: &AppHandle) {
        let _ = APP.set(app.clone());
        let center = UNUserNotificationCenter::currentNotificationCenter();
        let delegate = NoticeDelegate::new();
        center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        eprintln!("[whara] notification delegate installed");
        // The delegate property is weak; keep ours alive for the app's life.
        std::mem::forget(delegate);

        let done = RcBlock::new(|granted: Bool, error: *mut NSError| {
            eprintln!(
                "[whara] notification authorization granted: {}",
                granted.as_bool()
            );
            if !granted.as_bool() {
                // SAFETY: WebKit/UserNotifications pass a valid NSError or null.
                let reason = unsafe { error.as_ref() }
                    .map(|error| error.localizedDescription().to_string())
                    .unwrap_or_else(|| "denied in System Settings".into());
                eprintln!("[whara] notifications not authorized: {reason}");
            }
        });
        center.requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert
                | UNAuthorizationOptions::Sound
                | UNAuthorizationOptions::Badge,
            &done,
        );
    }

    pub fn post(
        app: &AppHandle,
        title: &str,
        body: &str,
        key: Option<&str>,
        icon: Option<&[u8]>,
    ) -> Result<(), String> {
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        content.setBody(&NSString::from_str(body));
        content.setSound(Some(&UNNotificationSound::defaultSound()));

        let identifier = match key {
            Some(key) => key.to_owned(),
            None => format!("whara-{}", unique()),
        };
        content.setThreadIdentifier(&NSString::from_str(&identifier));

        if let Some(bytes) = icon {
            if let Some(attachment) = attach(app, bytes) {
                content.setAttachments(&NSArray::from_retained_slice(&[attachment]));
            }
        }

        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(&identifier),
            &content,
            None,
        );
        let done = RcBlock::new(|error: *mut NSError| {
            // SAFETY: the completion receives a valid NSError or null.
            if let Some(error) = unsafe { error.as_ref() } {
                eprintln!(
                    "[whara] notification failed: {}",
                    error.localizedDescription()
                );
            }
        });
        UNUserNotificationCenter::currentNotificationCenter()
            .addNotificationRequest_withCompletionHandler(&request, Some(&done));
        eprintln!(
            "[whara] notification posted (attachment: {})",
            icon.is_some()
        );
        Ok(())
    }

    pub fn retract(key: &str) {
        let ids = NSArray::from_retained_slice(&[NSString::from_str(key)]);
        let center = UNUserNotificationCenter::currentNotificationCenter();
        center.removeDeliveredNotificationsWithIdentifiers(&ids);
        center.removePendingNotificationRequestsWithIdentifiers(&ids);
    }

    /// UserNotifications moves an attachment's file into its own store, so
    /// every notification gets a fresh file in the app cache directory.
    fn attach(app: &AppHandle, bytes: &[u8]) -> Option<Retained<UNNotificationAttachment>> {
        let extension = if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
            "png"
        } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
            "jpg"
        } else {
            return None;
        };
        let dir: PathBuf = app.path().app_cache_dir().ok()?.join("notice-icons");
        std::fs::create_dir_all(&dir).ok()?;
        let path = dir.join(format!("{}.{extension}", unique()));
        std::fs::write(&path, bytes).ok()?;
        let url = NSURL::fileURLWithPath(&NSString::from_str(path.to_str()?));
        // SAFETY: no options dictionary is passed.
        let attachment = unsafe {
            UNNotificationAttachment::attachmentWithIdentifier_URL_options_error(
                &NSString::from_str("photo"),
                &url,
                None,
            )
        };
        if attachment.is_err() {
            std::fs::remove_file(&path).ok();
        }
        attachment.ok()
    }

    fn unique() -> String {
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|time| time.as_nanos())
            .unwrap_or_default();
        format!("{nanos:x}-{}", NEXT.fetch_add(1, Ordering::Relaxed))
    }
}
