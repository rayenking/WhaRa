//! Stored preferences (JSON under the macOS application-support folder).

use std::collections::BTreeMap;
use std::path::PathBuf as StoragePath;
use std::sync::Mutex as Guard;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
use tauri::Manager as Registry;

/// Accepted notification destinations.
const NOTIFICATION_TARGETS: &[&str] = &["system", "rynamic"];

/// Preset ids accepted from storage; must match `prefs/themes.json`.
const THEME_PRESETS: &[&str] = &[
    "original",
    "sakura",
    "anime-night",
    "cyber-neon",
    "matcha",
    "peach",
];

/// Color slots a user may override; must match each palette in `prefs/themes.json`.
const THEME_COLORS: &[&str] = &[
    "accent",
    "sidebar",
    "header",
    "chatList",
    "chatBackground",
    "composer",
    "incomingBubble",
    "outgoingBubble",
    "text",
    "mutedText",
    "icon",
    "border",
    "stickerFrame",
];

/// Only curated presets and validated cosmetic values may enter WhatsApp Web.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ThemePreferences {
    pub preset: String,
    pub colors: BTreeMap<String, String>,
    pub bubble_radius: u8,
    pub font_scale: u8,
    pub icon_style: String,
    pub wallpaper: String,
}

impl Default for ThemePreferences {
    fn default() -> Self {
        Self {
            preset: "original".into(),
            colors: BTreeMap::new(),
            bubble_radius: 12,
            font_scale: 100,
            icon_style: "original".into(),
            wallpaper: "preset".into(),
        }
    }
}

impl ThemePreferences {
    pub fn tame(mut self) -> Self {
        if !THEME_PRESETS.contains(&self.preset.as_str()) {
            self.preset = "original".into();
        }
        self.colors.retain(|key, value| {
            THEME_COLORS.contains(&key.as_str())
                && value.len() == 7
                && value.starts_with('#')
                && value.bytes().skip(1).all(|part| part.is_ascii_hexdigit())
        });
        self.bubble_radius = self.bubble_radius.clamp(4, 28);
        self.font_scale = self.font_scale.clamp(90, 120);
        if !["original", "soft", "glow"].contains(&self.icon_style.as_str()) {
            self.icon_style = "original".into();
        }
        if !["preset", "none", "soft", "petals", "stars", "grid"].contains(&self.wallpaper.as_str())
        {
            self.wallpaper = "preset".into();
        }
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Preferences {
    /// Interface scale, clamped to 0.6 ..= 2.0
    pub zoom: f64,
    /// Hide message contents until the pointer enters the window
    pub privacy_blur: bool,
    /// System-wide shortcut toggling the privacy blur
    pub blur_hotkey: String,
    /// Start together with the user session
    pub launch_at_login: bool,
    /// Draw the unread counter beside the menu-bar glyph
    pub tray_counter: bool,
    /// Hide instead of quitting when the red button is pressed
    pub keep_running_on_close: bool,
    /// Cosmetic WhatsApp interface theming only; no message data is stored.
    pub theme: ThemePreferences,
    /// Where notifications go: "system" (macOS banners, the default) or
    /// "rynamic" (the local Rynamic island, falling back to macOS while it
    /// is not running).
    pub notification_target: String,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            zoom: 1.0,
            privacy_blur: false,
            blur_hotkey: String::from("CmdOrCtrl+Shift+B"),
            launch_at_login: false,
            tray_counter: true,
            keep_running_on_close: true,
            theme: ThemePreferences::default(),
            notification_target: "system".into(),
        }
    }
}

impl Preferences {
    /// Clamp values that must stay inside a sane range.
    pub fn tame(mut self) -> Self {
        self.zoom = self.zoom.clamp(0.6, 2.0);
        if self.blur_hotkey.trim().is_empty() {
            self.blur_hotkey = Preferences::default().blur_hotkey;
        }
        self.theme = self.theme.tame();
        if !NOTIFICATION_TARGETS.contains(&self.notification_target.as_str()) {
            self.notification_target = "system".into();
        }
        self
    }

    pub fn wants_rynamic(&self) -> bool {
        self.notification_target == "rynamic"
    }
}

pub struct Store(pub Guard<Preferences>);

fn store_file(app: &AppHandle) -> Option<StoragePath> {
    let folder = app.path().app_config_dir().ok()?;
    Some(folder.join("preferences.json"))
}

pub fn read(app: &AppHandle) -> Preferences {
    let raw = store_file(app).and_then(|file| std::fs::read_to_string(file).ok());
    match raw.and_then(|text| serde_json::from_str::<Preferences>(&text).ok()) {
        Some(parsed) => parsed.tame(),
        None => Preferences::default(),
    }
}

pub fn write(app: &AppHandle, value: &Preferences) -> Result<(), String> {
    let file = store_file(app).ok_or("missing config directory")?;
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent).map_err(|err| err.to_string())?;
    }
    let payload = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    std::fs::write(file, payload).map_err(|err| err.to_string())
}

pub fn bootstrap(app: &AppHandle) -> tauri::Result<()> {
    app.manage(Store(Guard::new(read(app))));
    Ok(())
}

/// Current preferences, cheap to clone.
pub fn snapshot(app: &AppHandle) -> Preferences {
    match app.try_state::<Store>() {
        Some(state) => match state.0.lock() {
            Ok(guard) => guard.clone(),
            Err(_) => Preferences::default(),
        },
        None => Preferences::default(),
    }
}

pub fn store(app: &AppHandle, value: Preferences) -> Result<Preferences, String> {
    let value = value.tame();
    if let Some(state) = app.try_state::<Store>() {
        if let Ok(mut guard) = state.0.lock() {
            *guard = value.clone();
        }
    }
    write(app, &value)?;
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn theme_rejects_injected_css_and_unknown_preset() {
        let mut theme = ThemePreferences {
            preset: "data:evil".into(),
            colors: BTreeMap::from([
                ("accent".into(), "#eaa0b9".into()),
                (
                    "outgoingBubble".into(),
                    "url(https://evil.example/x)".into(),
                ),
                ("unknown".into(), "#ffffff".into()),
            ]),
            bubble_radius: 255,
            font_scale: 255,
            icon_style: "javascript:alert(1)".into(),
            wallpaper: "url(https://evil.example)".into(),
        };
        theme = theme.tame();
        assert_eq!(theme.preset, "original");
        assert_eq!(theme.colors.len(), 1);
        assert_eq!(
            theme.colors.get("accent").map(String::as_str),
            Some("#eaa0b9")
        );
        assert_eq!(theme.bubble_radius, 28);
        assert_eq!(theme.font_scale, 120);
        assert_eq!(theme.wallpaper, "preset");
        assert_eq!(theme.icon_style, "original");
    }

    #[test]
    fn allowlists_match_theme_catalog() {
        let catalog: serde_json::Value =
            serde_json::from_str(include_str!("../../prefs/themes.json")).unwrap();
        let presets = catalog["presets"].as_array().unwrap();
        let ids: Vec<&str> = presets.iter().map(|p| p["id"].as_str().unwrap()).collect();
        assert_eq!(
            ids, THEME_PRESETS,
            "update THEME_PRESETS with prefs/themes.json"
        );
        let mut expected: Vec<&str> = THEME_COLORS.to_vec();
        expected.sort_unstable();
        for preset in presets {
            let mut keys: Vec<&str> = preset["colors"]
                .as_object()
                .unwrap()
                .keys()
                .map(String::as_str)
                .collect();
            keys.sort_unstable();
            assert_eq!(keys, expected, "palette {} drifted", preset["id"]);
        }
    }

    #[test]
    fn existing_config_deserializes_with_original_theme() {
        let old = serde_json::json!({"zoom":1.0,"privacyBlur":false});
        let prefs: Preferences = serde_json::from_value(old).unwrap();
        assert_eq!(prefs.theme.preset, "original");
        assert!(prefs.theme.colors.is_empty());
        assert_eq!(prefs.notification_target, "system");
    }

    #[test]
    fn unknown_notification_target_falls_back_to_system() {
        let prefs = Preferences {
            notification_target: "https://evil.example".into(),
            ..Default::default()
        };
        assert_eq!(prefs.tame().notification_target, "system");
        let prefs = Preferences {
            notification_target: "rynamic".into(),
            ..Default::default()
        };
        assert!(prefs.tame().wants_rynamic());
    }
}
