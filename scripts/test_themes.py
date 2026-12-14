"""Theme catalog and safety regression tests for visual-only WhatsApp themes."""
import json
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / "prefs" / "themes.json"
ENGINE = ROOT / "src-tauri" / "resources" / "whara-theme.js"
COLORS = {
    "accent", "sidebar", "header", "chatList", "chatBackground",
    "composer", "incomingBubble", "outgoingBubble", "text",
    "mutedText", "icon", "border", "stickerFrame",
}
EXPECTED = {"original", "sakura", "anime-night", "cyber-neon", "matcha", "peach"}


class ThemesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = json.loads(CATALOG.read_text())
        cls.engine = ENGINE.read_text()

    def test_catalog_has_all_six_presets(self):
        presets = self.catalog["presets"]
        self.assertEqual({p["id"] for p in presets}, EXPECTED)
        self.assertEqual(len(presets), len(EXPECTED))
        self.assertEqual(self.catalog["version"], 1)

    def test_every_color_is_hex_and_every_palette_matches_schema(self):
        for preset in self.catalog["presets"]:
            with self.subTest(preset=preset["id"]):
                self.assertEqual(set(preset["colors"]), COLORS)
                for color in preset["colors"].values():
                    self.assertRegex(color, r"^#[0-9a-fA-F]{6}$")
                self.assertIn(preset["wallpaper"], {
                    "none", "soft", "petals", "stars", "grid",
                })

    def test_original_is_first_and_presets_have_nonempty_labels(self):
        self.assertEqual(self.catalog["presets"][0]["id"], "original")
        for item in self.catalog["presets"]:
            self.assertTrue(item["name"].strip())
            self.assertTrue(item["description"].strip())

    def test_theme_engine_is_reversible_and_does_not_fetch_artwork(self):
        self.assertIn('root.classList.remove("whara-theme-on")', self.engine)
        self.assertIn('style.textContent = ""', self.engine)
        self.assertIn("whara-theme-styles", self.engine)
        self.assertNotIn("fetch(", self.engine)
        self.assertNotIn("localStorage", self.engine)
        self.assertNotIn("innerText", self.engine)
        self.assertNotIn("textContent.includes(", self.engine)

    def test_native_chatlist_header_and_self_chat_have_theme_rules(self):
        # Real WhatsApp has a second nested native title HEADER and uses
        # message-yourself-row instead of cell-frame-container for (You).
        self.assertIn('[data-testid="chatlist-header"] > header', self.engine)
        self.assertIn('[data-testid="message-yourself-row"]', self.engine)
        self.assertIn('background-color: var(--whara-th-header) !important;', self.engine)
        self.assertIn('background-color: var(--whara-th-list) !important;', self.engine)

    def test_theme_never_paints_inactive_full_height_drawer(self):
        # Regression: WhatsApp leaves drawer-left visible in the DOM with
        # a high z-index even when the actual UI is the chat list or thread.
        # Giving that empty overlay a solid theme color obscures half the UI.
        self.assertNotIn(
            'html.whara-theme-on #app [data-testid="drawer-left"] {',
            self.engine,
        )
        self.assertIn(
            'html.whara-theme-on #app #pane-side [data-testid="cell-frame-container"] {',
            self.engine,
        )

    def test_real_bubble_surface_and_call_log_are_themed(self):
        # Text: SVG tail SPAN then bubble DIV. Call log: bubble DIV first.
        # Never select bubble surfaces by nth-child in the mixed React DOM.
        self.assertIn(
            '> div:has([data-testid="msg-meta"]) {',
            self.engine,
        )
        self.assertNotIn(
            '[data-testid="msg-container"] > div:first-child {',
            self.engine,
        )
        self.assertIn('[data-testid="call-log-system-message"] > div:first-child {', self.engine)
        self.assertIn('[data-testid="call-log-icon-chip"]', self.engine)
        self.assertIn('[data-testid="tail-out"] svg path', self.engine)
        self.assertIn("var(--whara-th-outgoing)", self.engine)

    def test_action_composer_and_native_menu_have_theme_rules(self):
        self.assertIn('button[aria-label="New chat"]', self.engine)
        self.assertIn('[data-testid="compose-box"]', self.engine)
        self.assertIn('#app [role="menu"]', self.engine)
        self.assertIn('[data-testid="navbar-primary-section"] [role="status"]', self.engine)
        # The native composer is a transparent wrapper around a 52px pill.
        self.assertIn('background-color: transparent !important;', self.engine)
        self.assertIn('background-color: var(--whara-th-composer) !important;', self.engine)

    def test_contact_info_and_media_gallery_have_individual_layers(self):
        # Both are native WhatsApp drawers, not part of main chat panel.
        self.assertIn('[data-testid="chat-info-drawer"] section > div', self.engine)
        self.assertIn('[data-testid="chat-info-drawer"] > header', self.engine)
        self.assertIn('[data-testid="media-gallery-drawer"] > header', self.engine)
        self.assertIn('[data-testid="media-gallery-drawer"] [role="tablist"]', self.engine)
        self.assertIn('[role="tab"][aria-selected="true"]', self.engine)

    def test_compact_back_to_list_hides_active_chat_ring(self):
        ui = (ROOT / "src-tauri" / "resources" / "whara-ui.js").read_text()
        self.assertIn(
            'html.whara-compact-list #app #pane-side [aria-selected="true"]',
            ui,
        )
        self.assertIn('background-color: var(--whara-th-list,', ui)
        self.assertIn('outline: none !important;', ui)
        self.assertIn('state.showList = true;', ui)

    def test_theme_html_contains_the_real_editor_fields(self):
        page = (ROOT / "prefs" / "index.html").read_text()
        for identifier in (
            "themePresets", "themeColors", "resetTheme", "resetColors",
            "bubbleRadius", "fontScale", "iconStyle", "wallpaper",
        ):
            self.assertIn('id="' + identifier + '"', page)
        self.assertIn('fetch("themes.json")', page)


if __name__ == "__main__":
    unittest.main()
