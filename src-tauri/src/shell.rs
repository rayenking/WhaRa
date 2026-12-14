//! Chat window creation plus the small preferences window.

use std::sync::atomic::{AtomicU64, Ordering};
use tauri::webview::NewWindowResponse;
use tauri::AppHandle;
use tauri::Manager as Registry;
use tauri::WebviewUrl;
use tauri::WebviewWindow;
use tauri::WebviewWindowBuilder;

pub const CHAT: &str = "chat";
pub const PREFS: &str = "prefs";

const WHATSAPP_HOME: &str = "https://web.whatsapp.com/";
static NEXT_POPUP_ID: AtomicU64 = AtomicU64::new(1);

/// Let WhatsApp open the call popup inside a related WKWebView. Also allow
/// about:blank: WhatsApp can open a blank window and populate it from JS.
fn whatsapp_popup_url(url: &tauri::Url) -> bool {
    (url.scheme() == "https" && url.host_str() == Some("web.whatsapp.com"))
        || (url.scheme() == "about" && url.path() == "blank")
        || (url.scheme() == "blob"
            && tauri::Url::parse(url.path()).is_ok_and(|origin| {
                origin.scheme() == "https" && origin.host_str() == Some("web.whatsapp.com")
            }))
}

/// Other HTTPS popups still belong in the user's ordinary browser, not in
/// a privileged WhatsApp window. Non-web schemes must never launch anything.
fn open_external_popup(url: &tauri::Url) {
    if matches!(url.scheme(), "http" | "https") {
        crate::refresh::open_page(url.as_str()).ok();
    }
}

/// Ignore malformed page-provided dimensions, then enforce usable bounds.
fn popup_dimension(requested: Option<f64>, fallback: f64, min: f64, max: f64) -> f64 {
    requested
        .filter(|value| value.is_finite())
        .map_or(fallback, |value| value.clamp(min, max))
}
/// Debugging toggle: native WKWebView is the default because the app-managed
/// new-window path can create a valid window while still stalling WhatsApp's
/// cross-window transfer. Keep the Tauri backend for A/B troubleshooting.
fn call_popup_backend() -> &'static str {
    let raw = std::env::var("WHARA_CALL_POPUP_BACKEND").ok();
    popup_backend_choice(raw.as_deref())
}

fn popup_backend_choice(value: Option<&str>) -> &'static str {
    if value == Some("tauri") {
        "tauri"
    } else {
        "native"
    }
}

/// A Wry native popup (NewWindowResponse::Allow) inherits its opener's
/// WKWebViewConfiguration and opener relationship, but Wry 0.57.2 does not
/// assign a WKUIDelegate on that new webview. In particular, WebKit uses that
/// delegate for microphone/camera permission requests, so WhatsApp may wait
/// forever for the transferred call to gain media permission.
///
/// Preserve WebKit's original opener semantics; just reuse the already
/// installed, trusted main-WhaRa WKUIDelegate. Never grant permissions from
/// JavaScript, and never touch unrelated native windows.
#[cfg(target_os = "macos")]
fn attach_native_popup_ui_delegate(app: AppHandle) {
    std::thread::spawn(move || {
        use std::time::Duration;
        for delay in [25, 175, 500] {
            std::thread::sleep(Duration::from_millis(delay));
            let Some(main) = app.get_webview_window(CHAT) else {
                return;
            };
            if let Err(error) = main.with_webview(|native| {
                use objc2::MainThreadMarker;
                use objc2_app_kit::NSApplication;
                use objc2_web_kit::WKWebView;

                let Some(mtm) = MainThreadMarker::new() else {
                    return;
                };
                let cocoa_app = NSApplication::sharedApplication(mtm);

                // SAFETY: with_webview provides the live opener's WKWebView
                // on the macOS UI thread; all ObjC delegate work is local.
                unsafe {
                    let parent: &WKWebView = &*native.inner().cast();
                    let Some(delegate) = parent.UIDelegate() else {
                        return;
                    };
                    for window in cocoa_app.windows().iter() {
                        // The Wry native popup directly installs WKWebView as
                        // the NSWindow content view. Tauri-owned webviews use
                        // separate window plumbing and already have delegates.
                        let Some(content) = window.contentView() else {
                            continue;
                        };
                        let Some(child) = content.downcast_ref::<WKWebView>() else {
                            continue;
                        };
                        if std::ptr::eq(parent, child) || child.UIDelegate().is_some() {
                            continue;
                        }
                        // Never borrow a delegate for a popup from another
                        // site. about:blank inherits WhatsApp's origin during
                        // window.open, so it is intentionally allowed here.
                        let is_whatsapp = child.URL().is_none_or(|url| {
                            let Some(text) = url.absoluteString() else {
                                return false;
                            };
                            tauri::Url::parse(&text.to_string())
                                .is_ok_and(|url| whatsapp_popup_url(&url))
                        });
                        if is_whatsapp {
                            child.setUIDelegate(Some(&delegate));
                            eprintln!(
                                "[whara] attached microphone/camera UI handler to related popup"
                            );
                        }
                    }
                }
            }) {
                eprintln!("[whara] popup UI delegate setup failed: {error}");
                return;
            }
        }
    });
}

/// WhatsApp Web gates login on a recent engine and rejects the bare WKWebView
/// user agent. The engine really is Safari, so the panel advertises the Safari
/// release that ships with the running macOS.
#[cfg(target_os = "macos")]
fn browser_identity() -> String {
    safari_identity(mac_os_major())
}

/// macOS major version, 0 when it cannot be read.
#[cfg(target_os = "macos")]
fn mac_os_major() -> u64 {
    use objc2_foundation::NSProcessInfo;

    NSProcessInfo::processInfo()
        .operatingSystemVersion()
        .majorVersion as u64
}

/// Safari freezes the OS token at `10_15_7` while its own version tracks the OS:
/// the major plus three up to macOS 15, then equal from macOS 26 on, when both
/// switched to year-based numbering.
#[cfg(target_os = "macos")]
fn safari_application_name(mac_os_major: u64) -> String {
    let safari = if mac_os_major >= 26 {
        mac_os_major
    } else {
        mac_os_major.max(11) + 3
    };
    format!("Version/{safari}.0 Safari/605.1.15")
}

#[cfg(target_os = "macos")]
fn safari_identity(mac_os_major: u64) -> String {
    format!(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 \
         (KHTML, like Gecko) {}",
        safari_application_name(mac_os_major)
    )
}

/// Load both independent page layers. The native WhatsApp internals remain
/// in their original DOM; the second layer adds reversible UI controls.
#[cfg(all(target_os = "macos", debug_assertions))]
fn injected_js() -> String {
    let base = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/resources/whara-inject.js"
    ))
    .expect("failed to read injected WhatsApp bridge");
    let ui = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/resources/whara-ui.js"
    ))
    .expect("failed to read injected WhaRa UI");
    let catalog =
        std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../prefs/themes.json"))
            .expect("missing theme presets");
    let theme = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/resources/whara-theme.js"
    ))
    .expect("missing theme engine");
    format!("{base}\n{ui}\nglobalThis.__wharaThemePresets = {catalog};\n{theme}")
}

#[cfg(all(target_os = "macos", not(debug_assertions)))]
fn injected_js() -> String {
    format!(
        "{}\n{}\nglobalThis.__wharaThemePresets = {};\n{}",
        include_str!("../resources/whara-inject.js"),
        include_str!("../resources/whara-ui.js"),
        include_str!("../../prefs/themes.json"),
        include_str!("../resources/whara-theme.js"),
    )
}

/// WebKit suspends a web view whose window is hidden, occluded or on another
/// Space. During a call that stalls WhatsApp's call UI, so Accept/Decline from
/// Rynamic only took effect once the user switched to WhaRa's Space. While a
/// call is ringing or ongoing the chat view (and the call popups created from
/// it, which share its WKPreferences) keep running; afterwards the original
/// policy returns, so an idle WhaRa still saves energy. macOS 14+ only.
pub fn keep_running_for_call(app: &AppHandle, active: bool) {
    #[cfg(target_os = "macos")]
    {
        use std::sync::Mutex;
        // The policy before the first call, restored when calls end.
        static SAVED: Mutex<Option<isize>> = Mutex::new(None);
        let Some(main) = app.get_webview_window(CHAT) else {
            return;
        };
        let result = main.with_webview(move |native| {
            use objc2::runtime::AnyObject;
            use objc2::sel;
            use objc2_web_kit::{WKInactiveSchedulingPolicy, WKWebView};
            // SAFETY: with_webview runs on the main thread with the live
            // WKWebView; the selector is checked before use (macOS 14+).
            unsafe {
                let view: &WKWebView = &*native.inner().cast();
                let prefs = view.configuration().preferences();
                let object: &AnyObject = &prefs;
                if !object
                    .class()
                    .responds_to(sel!(setInactiveSchedulingPolicy:))
                {
                    return;
                }
                let Ok(mut saved) = SAVED.lock() else {
                    return;
                };
                if active {
                    if saved.is_none() {
                        *saved = Some(prefs.inactiveSchedulingPolicy().0);
                    }
                    prefs.setInactiveSchedulingPolicy(WKInactiveSchedulingPolicy::None);
                } else if let Some(previous) = saved.take() {
                    prefs.setInactiveSchedulingPolicy(WKInactiveSchedulingPolicy(previous));
                }
            }
        });
        if let Err(error) = result {
            eprintln!("[whara] could not change call scheduling: {error}");
        } else {
            eprintln!(
                "[whara] background scheduling for call: {}",
                if active { "running" } else { "default" }
            );
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, active);
}

/// Create (or return) the main WhatsApp panel.
pub fn mount_chat(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(panel) = app.get_webview_window(CHAT) {
        return Ok(panel);
    }

    let home: tauri::Url = WHATSAPP_HOME.parse().expect("static WhatsApp URL");

    let mut builder = WebviewWindowBuilder::new(app, CHAT, WebviewUrl::External(home))
        .title("WhaRa")
        .inner_size(1120.0, 800.0)
        // Match the observed Telegram compact window dimensions (470 x 740)
        // on this Mac. Single-pane WhatsApp navigation activates below 800 px.
        .min_inner_size(470.0, 740.0)
        .center()
        // A chat app must keep receiving messages and calls while its window
        // is hidden; WebKit's default suspends hidden views entirely. Throttle
        // (like a Safari background tab); calls lift it to full speed.
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Throttle)
        .initialization_script(injected_js());

    // WhatsApp Web gates login on a recent engine and rejects the bare WKWebView
    // user agent. The engine really is Safari, so the panel advertises the Safari
    // release that ships with the running macOS.
    builder = builder.user_agent(&browser_identity());

    // WhatsApp calls use window.open. Sending HTTPS popups to Chrome broke
    // call transfer, and the custom Tauri child could stall on "Moving call
    // here…". Let related WhatsApp popups use WebKit's native implementation
    // by default, including the original opener configuration. Keep the old
    // Tauri path selectable for diagnostics. External links still use Chrome.
    let popup_app = app.clone();
    builder = builder.on_new_window(move |url, features| {
        if !whatsapp_popup_url(&url) {
            open_external_popup(&url);
            return NewWindowResponse::Deny;
        }

        // Prefer WebKit's own popup creation, which keeps the native opener
        // relationship from window.open without passing through a separately
        // constructed Tauri WebviewWindow. WhatsApp's "Moving call here…"
        // handoff depends on browser-level cross-window communication.
        // WHARA_CALL_POPUP_BACKEND=tauri retains the old path for comparison.
        if call_popup_backend() == "native" {
            // Wry's built-in popup uses a new WKWebView. Unlike the Tauri
            // WebviewWindow branch, it does not apply our customUserAgent.
            // WhatsApp rejects bare WKWebView user agents, so supply the
            // Safari suffix on the popup's related configuration *before*
            // native WebKit constructs its view. The opener's own custom
            // user agent remains unchanged.
            #[cfg(target_os = "macos")]
            unsafe {
                use objc2_foundation::NSString;
                let suffix = safari_application_name(mac_os_major());
                features
                    .opener()
                    .target_configuration
                    .setApplicationNameForUserAgent(Some(&NSString::from_str(&suffix)));
            }
            // Wry's native NSWindow path constructs a WKWebView without a
            // WKUIDelegate. The opener does have one, which handles media
            // capture permissions; attach that handler to the newly opened
            // native view on the next main-loop iterations.
            #[cfg(target_os = "macos")]
            attach_native_popup_ui_delegate(popup_app.clone());
            eprintln!("[whara] opening related WhatsApp popup via native WebKit");
            return NewWindowResponse::Allow;
        }

        let label = format!(
            "whara-popup-{}",
            NEXT_POPUP_ID.fetch_add(1, Ordering::Relaxed)
        );
        let blank = tauri::Url::parse("about:blank").expect("static blank URL");
        // Preserve the WhatsApp opener's WebKit configuration while keeping
        // requested popup size within a usable range on macOS.
        let requested = features.size();
        let width = popup_dimension(requested.map(|size| size.width), 680.0, 500.0, 1080.0);
        let height = popup_dimension(requested.map(|size| size.height), 560.0, 430.0, 900.0);
        let popup = WebviewWindowBuilder::new(&popup_app, &label, WebviewUrl::External(blank))
            .title("WhaRa · Call")
            .user_agent(&browser_identity())
            .window_features(features)
            .inner_size(width, height)
            .min_inner_size(420.0, 360.0)
            .center()
            .on_document_title_changed(|window, title| {
                if !title.is_empty() {
                    window.set_title(&title).ok();
                }
            })
            .on_navigation(|target| {
                if whatsapp_popup_url(target) {
                    true
                } else {
                    open_external_popup(target);
                    false
                }
            })
            .build();

        match popup {
            Ok(window) => NewWindowResponse::Create { window },
            Err(err) => {
                eprintln!("[whara] could not open WhatsApp popup: {err}");
                NewWindowResponse::Deny
            }
        }
    });

    let panel = builder.build()?;

    // DevTools stay closed by default, including debug builds.
    // Development inspection uses the local-only CLI bridge instead.
    Ok(panel)
}

/// Bring the chat to the front, creating it if it was closed for good.
pub fn resume_active_session(app: &AppHandle) {
    match app.get_webview_window(CHAT) {
        Some(panel) => {
            panel.show().ok();
            panel.unminimize().ok();
            panel.set_focus().ok();
        }
        None => {
            if let Ok(panel) = mount_chat(app) {
                panel.set_focus().ok();
            }
        }
    }
}

pub fn minimise_to_menubar(app: &AppHandle) {
    if let Some(panel) = app.get_webview_window(CHAT) {
        panel.hide().ok();
    }
}

pub fn toggle_chat(app: &AppHandle) {
    match app.get_webview_window(CHAT) {
        Some(panel) if panel.is_visible().unwrap_or(false) => {
            panel.hide().ok();
        }
        Some(panel) => {
            panel.show().ok();
            panel.set_focus().ok();
        }
        None => resume_active_session(app),
    }
}

/// Open the local preferences page, reusing the window when it exists.
pub fn open_preferences(app: &AppHandle) {
    if let Some(panel) = app.get_webview_window(PREFS) {
        panel.show().ok();
        panel.set_focus().ok();
        return;
    }

    WebviewWindowBuilder::new(app, PREFS, WebviewUrl::App("index.html".into()))
        .title("WhaRa Preferences")
        .inner_size(570.0, 780.0)
        .min_inner_size(510.0, 600.0)
        .center()
        .build()
        .ok();
}

/// Execute JavaScript inside the WhatsApp view; ignore failures while loading.
pub fn run_script(app: &AppHandle, source: &str) {
    if let Some(panel) = app.get_webview_window(CHAT) {
        panel.eval(source).ok();
    }
}

pub fn set_interface_zoom(app: &AppHandle, zoom: f64) {
    if let Some(panel) = app.get_webview_window(CHAT) {
        // Use WebKit's page zoom rather than CSS `zoom` on <html>. CSS zoom
        // changes the coordinate/layout space seen by WhatsApp's virtualized
        // lists and responsive panes; native zoom leaves the DOM layout engine
        // and its viewport calculations in control.
        panel.set_zoom(zoom.clamp(0.6, 2.0)).ok();
    }
}

pub fn set_privacy_blur(app: &AppHandle, active: bool) {
    run_script(
        app,
        &format!("window.__whara && window.__whara.setBlur({active});"),
    );
}

pub fn flip_privacy_blur(app: &AppHandle) {
    run_script(app, "window.__whara && window.__whara.toggleBlur();");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_whatsapp_popups_and_blank_opener_windows() {
        for raw in [
            "https://web.whatsapp.com/",
            "https://web.whatsapp.com/call/?id=demo",
            "about:blank",
            "blob:https://web.whatsapp.com/dummy-uuid",
        ] {
            assert!(
                whatsapp_popup_url(&tauri::Url::parse(raw).unwrap()),
                "{raw}"
            );
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn related_native_webkit_popup_gets_safari_user_agent_suffix() {
        assert_eq!(safari_application_name(26), "Version/26.0 Safari/605.1.15");
        assert_eq!(safari_application_name(15), "Version/18.0 Safari/605.1.15");
    }

    #[test]
    fn native_webkit_is_default_popup_backend() {
        assert_eq!(popup_backend_choice(None), "native");
        assert_eq!(popup_backend_choice(Some("native")), "native");
        assert_eq!(popup_backend_choice(Some("invalid")), "native");
        assert_eq!(popup_backend_choice(Some("tauri")), "tauri");
    }

    #[test]
    fn clamps_popup_dimensions() {
        assert_eq!(popup_dimension(None, 680.0, 500.0, 1080.0), 680.0);
        assert_eq!(popup_dimension(Some(100.0), 680.0, 500.0, 1080.0), 500.0);
        assert_eq!(popup_dimension(Some(4000.0), 680.0, 500.0, 1080.0), 1080.0);
        assert_eq!(popup_dimension(Some(f64::NAN), 680.0, 500.0, 1080.0), 680.0);
    }

    #[test]
    fn denies_external_or_spoofed_popup_origins() {
        for raw in [
            "https://google.com/",
            "https://web.whatsapp.com.evil.example/call",
            "http://web.whatsapp.com/call",
            "https://call.whatsapp.com/",
            "javascript:alert(1)",
            "data:text/html,hello",
            "about:config",
        ] {
            assert!(
                !whatsapp_popup_url(&tauri::Url::parse(raw).unwrap()),
                "{raw}"
            );
        }
    }

    /// Safari's version tracks the OS, so the token must move with it.
    #[cfg(target_os = "macos")]
    #[test]
    fn safari_token_follows_the_operating_system() {
        assert!(safari_identity(15).contains("Version/18.0 Safari/605.1.15"));
        assert!(safari_identity(26).contains("Version/26.0 Safari/605.1.15"));
    }

    /// The frozen OS token is what makes WhatsApp accept the request.
    #[cfg(target_os = "macos")]
    #[test]
    fn os_token_stays_frozen() {
        assert!(safari_identity(26)
            .starts_with("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15"));
    }
}
