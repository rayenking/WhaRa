# WhaRa Theme Studio

Theme Studio changes **only the look** of the original WhatsApp Web page. It
doesn't replace message delivery, network requests, the WhatsApp protocol,
React components, buttons, chats, or sticker content.

## Presets

Open **WhaRa Preferences → Appearance & Themes**, then click a theme card:

| Preset | Look |
| --- | --- |
| Original WhatsApp | No WhaRa theme CSS. Original WhatsApp appearance. |
| Sakura Bloom | Soft pinks, cherry-blossom-style CSS petals, and blush chat bubbles |
| Anime Night | Midnight blue, violet bubbles and a CSS star field |
| Cyber Neon | Deep blue, cyan accents and a subtle cyber grid |
| Matcha Garden | Calming leafy green gradients |
| Peach Dream | Peach, rose and lavender hues |

The anime-inspired presets don't use copyrighted character art or remote images.

All palettes are in `prefs/themes.json`, the single catalog used by the
local Preferences window and by the injected theme engine.

## Customize

Theme Studio includes 13 color controls:

- Accent, sidebar, header, chat list, chat background and typing area.
- Received and sent message bubbles, main text and secondary text.
- Action icons (including microphone, call and video where supported),
  borders and sticker framing.

Change **bubble roundness**, **text size** (90–120%), **icon treatment** (native,
soft button background or colored glow) and **chat wallpaper** (theme default,
none, soft gradient, petals, stars or grid).

All settings apply to both compact and regular WhaRa window layouts.
The selected theme persists in the local `preferences.json` file. Switching
presets resets per-color overrides, while **Reset colors** keeps the current
preset. **Restore Original** removes theme overrides and WhaRa's theme CSS.

The theme system changes icon **color and treatment**, not WhatsApp's icon
glyphs or functions. It can style a sticker frame, but it intentionally does
not recolor or replace any sticker another person sends.

## Implementation and security

- `src-tauri/src/config.rs` validates presets, allowed color names, HEX values,
  wallpaper and icon options, plus numeric ranges, before saving them.
- `src-tauri/src/bridge.rs` pushes that validated object to WhatsApp Web.
- `src-tauri/resources/whara-theme.js` adds one scoped stylesheet and
  CSS-based decorations. It does **not** read message text or contacts.
- The CSS is reversible; Original has no WhaRa theme overrides.
- Theme preferences stay local, not in WhatsApp's localStorage.
- Theme backgrounds use CSS gradients only: no external network image fetches.

WhatsApp Web can change its markup, so some selectors may require updating.
Test visually across compact and desktop modes after major WhatsApp updates.

## Development

With a signed WhaRa **debug** app running:

```sh
python3 scripts/whara-dev.py status
python3 scripts/whara-dev.py open-prefs
python3 scripts/whara-dev.py prefs-eval 'document.querySelectorAll(".theme-preset").length'
python3 scripts/whara-dev.py eval 'globalThis.__wharaTheme?.inspect()'
```

The extra `prefs-eval` command is a private, debug-only local socket operation.
It is not exposed to the remote WhatsApp page or production builds. Never
inspect real chats, contact names, tokens, or messages through the bridge.

Before committing, run unit tests and confirm the actual theme visually on
macOS. Per the project's development workflow, do not commit unconfirmed UI
changes simply because automated tests pass.
