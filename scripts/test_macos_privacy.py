"""Guard macOS microphone/camera privacy settings against release regressions."""
import json
from pathlib import Path
import plistlib
import unittest


ROOT = Path(__file__).resolve().parents[1]
TAURI = ROOT / "src-tauri"


class MacOSPrivacyPackagingTests(unittest.TestCase):
    def test_usage_descriptions_are_nonempty(self):
        info = plistlib.loads((TAURI / "Info.plist").read_bytes())
        self.assertIn("WhatsApp", info["NSMicrophoneUsageDescription"])
        self.assertIn("WhatsApp", info["NSCameraUsageDescription"])

    def test_hardened_runtime_entitlements_are_configured(self):
        config = json.loads((TAURI / "tauri.conf.json").read_text(encoding="utf-8"))
        entitlements_file = TAURI / config["bundle"]["macOS"]["entitlements"]
        entitlements = plistlib.loads(entitlements_file.read_bytes())
        self.assertIs(entitlements["com.apple.security.device.audio-input"], True)
        self.assertIs(entitlements["com.apple.security.device.camera"], True)

    def test_developer_launcher_uses_verified_app_bundle(self):
        launcher = (ROOT / "scripts" / "run-debug-app.sh").read_text(encoding="utf-8")
        self.assertIn("cargo tauri build --debug --bundles app", launcher)
        self.assertIn('codesign --verify --deep --strict "$bundle"', launcher)
        self.assertIn('open "$bundle"', launcher)
        self.assertNotIn("open target/debug/whara", launcher)


if __name__ == "__main__":
    unittest.main()
