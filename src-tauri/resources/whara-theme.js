// WhaRa Theme Engine — visual-only layer for the original WhatsApp Web.
// Do not move React nodes, change messages, access session tokens, or replace
// native WhatsApp actions. All theme values are allowlisted CSS colors/numbers.
(() => {
  if (location.hostname !== "web.whatsapp.com") return;
  globalThis.__wharaTheme?.destroy?.();

  const definitions = globalThis.__wharaThemePresets;
  const presets = Array.isArray(definitions?.presets) ? definitions.presets : [];
  const ids = new Set(presets.map((item) => item.id));
  const colorKeys = [
    "accent", "sidebar", "header", "chatList", "chatBackground",
    "composer", "incomingBubble", "outgoingBubble", "text", "mutedText",
    "icon", "border", "stickerFrame",
  ];
  const validColor = (value) =>
    typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);
  const wallpapers = new Set(["preset", "none", "soft", "petals", "stars", "grid"]);
  const iconStyles = new Set(["original", "soft", "glow"]);
  const state = { preset: "original", colors: {}, wallpaper: "preset",
    bubbleRadius: 12, fontScale: 100, iconStyle: "original" };

  const style = document.createElement("style");
  style.id = "whara-theme-styles";
  const root = document.documentElement;
  let destroyed = false;

  // WhatsApp WDS token -> palette slot. Each token also has a "-RGB" twin
  // ("r, g, b") used inside rgba(...) gradients, e.g. the fade behind a
  // bubble's menu chevron; both must change together or old colors leak.
  const wdsTokens = {
    "surface-default": "chatList",
    "background-wash-plain": "chatList",
    "background-wash-inset": "chatList",
    "surface-elevated-default": "header",
    "surface-emphasized": "header",
    "background-elevated-wash-plain": "header",
    "background-elevated-wash-inset": "header",
    "surface-elevated-emphasized": "composer",
    "components-surface-nav-bar": "sidebar",
    "systems-chat-background-wallpaper": "chatBackground",
    "systems-chat-surface-tray": "header",
    "systems-chat-surface-composer": "composer",
    "systems-bubble-surface-incoming": "incomingBubble",
    "systems-bubble-surface-outgoing": "outgoingBubble",
    "systems-bubble-surface-system": "header",
    "systems-bubble-surface-business": "header",
    "systems-bubble-surface-e2e": "header",
    "content-default": "text",
    "content-action-default": "text",
    "content-action-emphasized": "accent",
    "content-external-link": "accent",
    "persistent-always-branded": "accent",
  };
  const rgbTriplet = (hex) => [1, 3, 5]
    .map((at) => parseInt(hex.slice(at, at + 2), 16)).join(", ");

  const stylesheet = (palette, options) => {
    const c = palette;
    const tokens = Object.entries(wdsTokens).map(([token, slot]) =>
      `--WDS-${token}: ${c[slot]} !important;` +
      ` --WDS-${token}-RGB: ${rgbTriplet(c[slot])} !important;`).join("\n        ");
    const variableNames = {
      accent: "accent", sidebar: "sidebar", header: "header",
      chatList: "list", chatBackground: "chat", composer: "composer",
      incomingBubble: "incoming", outgoingBubble: "outgoing",
      text: "text", mutedText: "muted", icon: "icon",
      border: "border", stickerFrame: "sticker",
    };
    const vars = colorKeys.map((key) =>
      `--whara-th-${variableNames[key]}: ${c[key]};`).join("\n");
    const radius = options.bubbleRadius;
    const scale = options.fontScale;
    const wallpaper = options.wallpaper;
    const layers = {
      none: "none",
      soft: `radial-gradient(ellipse at 12% 14%, ${c.header} 0%, transparent 52%), radial-gradient(ellipse at 85% 88%, ${c.outgoingBubble} 0%, transparent 62%)`,
      petals: `radial-gradient(ellipse 7px 4px at 15% 12%, ${c.accent}66 90%, transparent 100%), radial-gradient(ellipse 5px 8px at 61% 38%, ${c.accent}55 85%, transparent 100%), radial-gradient(ellipse 8px 5px at 78% 76%, ${c.accent}44 88%, transparent 100%), linear-gradient(140deg, ${c.chatBackground}, ${c.header})`,
      stars: `radial-gradient(circle at 12% 24%, #ffffffbb 1px, transparent 2px), radial-gradient(circle at 73% 13%, #ffffff88 1px, transparent 2px), radial-gradient(circle at 45% 79%, #ffffffaa 1px, transparent 2px), radial-gradient(ellipse at 60% 105%, ${c.outgoingBubble} 0%, transparent 75%)`,
      grid: `linear-gradient(${c.border}44 1px, transparent 1px), linear-gradient(90deg, ${c.border}44 1px, transparent 1px), radial-gradient(ellipse at 50% 100%, ${c.outgoingBubble}, ${c.chatBackground})`,
    }[wallpaper] || "none";

    const wallpaperSize = wallpaper === "grid" ? "32px 32px, 32px 32px, cover"
      : wallpaper === "petals" || wallpaper === "stars"
        ? "220px 170px, 280px 230px, 340px 290px, cover" : "cover";

    const icon = options.iconStyle === "glow" ? `
        filter: drop-shadow(0 0 5px ${c.accent}88) !important;
      ` : "";
    const softIcon = options.iconStyle === "soft" ? `
      html.whara-theme-on #app :is(#main header, #main footer, #side header)
        button[aria-label], html.whara-theme-on #app #whara-call {
        border-radius: 12px !important;
        background: ${c.accent}20 !important;
      }` : "";

    return `
      html.whara-theme-on { ${vars}
        --whara-th-radius: ${radius}px;
        --whara-th-scale: ${scale / 100};
      }
      /* WhatsApp's own WDS design tokens. Every drawer (Calls, Status,
         Channels, Communities, Tools, Settings, Profile, dialogs) paints
         from these, so remapping them themes panels we never target by
         selector. The tokens are declared on classes on <html>/<body>
         with doubled-class specificity, hence !important. */
      html.whara-theme-on, html.whara-theme-on body {
        ${tokens}
        --WDS-content-deemphasized: ${c.mutedText} !important;
        --WDS-systems-bubble-content-deemphasized: ${c.mutedText} !important;
        --WDS-accent-deemphasized: ${c.accent}33 !important;
        --WDS-components-filter-surface-selected: ${c.accent}40 !important;
        --WDS-components-active-list-row: ${c.accent}26 !important;
        --WDS-surface-highlight: ${c.accent}1f !important;
        --WDS-lines-outline-default: ${c.border} !important;
        --WDS-lines-divider: ${c.border}66 !important;
        --WDS-lines-outline-deemphasized: ${c.border}66 !important;
        --wa-accent: ${c.accent} !important;
      }
      html.whara-theme-on #app { color: var(--whara-th-text) !important; }
      /* Do NOT paint drawer-left itself: WhatsApp keeps a full-height,
         z-index:300 overlay there even when that drawer is inactive. Giving
         it a solid background hides half the compact chat list and messages. */
      html.whara-theme-on #app #side,
      html.whara-theme-on #app #pane-side {
        background-color: var(--whara-th-list) !important;
        color: var(--whara-th-text) !important;
      }
      /* The chat-list heading and filter strip live in divs, not a header,
         in this version of WhatsApp Web. Scope these to the real #side
         rather than the hidden, full-height drawer-left overlay. */
      html.whara-theme-on #app #side > div:first-child,
      html.whara-theme-on #app #side [data-testid="chat-list-search-container"] {
        /* The visible WhatsApp title/header is nested inside this search
           container. Its original black background previously covered
           the themed #side header underneath. */
        background-color: var(--whara-th-header) !important;
        color: var(--whara-th-text) !important;
      }
      html.whara-theme-on #app #side > [role="tablist"] {
        background-color: var(--whara-th-list) !important;
      }
      html.whara-theme-on #app :is(#main header, #side header, [data-testid="drawer-fullscreen"] header),
      html.whara-theme-on #app [data-testid="conversation-header"] {
        background-color: var(--whara-th-header) !important;
        color: var(--whara-th-text) !important;
        border-color: var(--whara-th-border) !important;
      }
      html.whara-theme-on #app [data-testid="wa-web-main-screen"] > div:first-child,
      html.whara-theme-on #app [data-testid="chatlist-header"],
      html.whara-theme-on #app [data-testid="chatlist-header"] > header {
        /* WhatsApp's native title HEADER is a second, solid black surface
           inside chatlist-header; changing just the wrapper leaves it black. */
        background-color: var(--whara-th-header) !important;
        color: var(--whara-th-text) !important;
      }
      html.whara-theme-on #app [data-testid="navbar-primary-section"] button svg,
      html.whara-theme-on #app [data-testid="chatlist-header"] button svg {
        color: var(--whara-th-icon) !important;
        ${icon}
      }
      html.whara-theme-on #app [data-testid="chatlist-header"]
        button[aria-selected="true"],
      html.whara-theme-on #app [data-testid="chatlist-header"]
        button:hover {
        background-color: ${c.accent}33 !important;
      }
      /* Paint the wallpaper once on the whole chat panel. The footer is
         transparent around the composer pill, so painting only the message
         list left a seam and showed WhatsApp's own doodle layer (a masked,
         full-height div) behind the typing area. Hide that native layer. */
      html.whara-theme-on #app #main {
        background-color: var(--whara-th-chat) !important;
        background-image: ${layers} !important;
        background-size: ${wallpaperSize} !important;
      }
      html.whara-theme-on #app #main [data-testid^="conversation-background"] {
        display: none !important;
      }
      html.whara-theme-on #app #main [data-testid="conversation-panel-body"],
      html.whara-theme-on #app #main [data-testid="conversation-panel-messages"] {
        background-color: transparent !important;
        background-image: none !important;
      }
      html.whara-theme-on #app #pane-side [data-testid="cell-frame-container"],
      html.whara-theme-on #app #pane-side [data-testid="message-yourself-row"],
      html.whara-theme-on #app #pane-side [aria-selected="true"] > :is([data-testid="cell-frame-container"], [data-testid="message-yourself-row"]) {
        /* Self-chat (You) uses a separate message-yourself-row component,
           not cell-frame-container. Both should use the preset palette. */
        border-radius: 12px !important;
        background-color: var(--whara-th-list) !important;
        color: var(--whara-th-text) !important;
      }
      html.whara-theme-on #app #pane-side :is([data-testid="cell-frame-container"], [data-testid="message-yourself-row"]):hover {
        background-color: ${c.accent}25 !important;
      }
      /* Selected chat gets a subtle tint only while viewing both panes,
         not the bright native WhatsApp green ring on compact list mode. */
      html.whara-theme-on:not(.whara-compact-list) #app #pane-side [data-testid="cell-frame-container"]:has([aria-selected="true"]) {
        background-color: ${c.accent}25 !important;
      }
      html.whara-theme-on #app #pane-side [data-testid="cell-frame-container"] [dir="auto"] {
        color: var(--whara-th-text) !important;
      }
      html.whara-theme-on #app #pane-side [data-testid="chat-list-timestamp"] {
        color: var(--whara-th-muted) !important;
      }
      html.whara-theme-on #app #side [role="tablist"] button[role="tab"][aria-selected="true"] {
        background-color: ${c.accent}30 !important;
        color: var(--whara-th-text) !important;
        border-color: ${c.accent}66 !important;
      }
      html.whara-theme-on #app #side [role="tablist"] button[role="tab"]:not([aria-selected="true"]):hover {
        background-color: ${c.accent}1b !important;
      }
      html.whara-theme-on #app #side :is(input,[role="searchbox"],[data-testid="chat-list-search"]) {
        caret-color: var(--whara-th-accent) !important;
      }
      /* Native New chat and its SVG stay clickable: palette only. */
      html.whara-theme-on #app button[aria-label="New chat"] {
        background-color: var(--whara-th-accent) !important;
        color: var(--whara-th-chat) !important;
      }
      html.whara-theme-on #app button[aria-label="New chat"] svg {
        color: var(--whara-th-chat) !important;
        fill: currentColor !important;
      }
      html.whara-theme-on #app button[aria-label="New chat"]:hover {
        filter: brightness(1.10);
      }
      html.whara-theme-on #app [data-testid="navbar-primary-section"] [role="status"] {
        background-color: var(--whara-th-accent) !important;
        color: var(--whara-th-chat) !important;
      }
      html.whara-theme-on #app [data-testid="media-hub-modal"] {
        color: var(--whara-th-text) !important;
        background-color: var(--whara-th-header) !important;
      }
      /* WhatsApp's composer outer 64px strip is TRANSPARENT natively,
         with a centered 52px pill. Painting both the strip and the pill
         made the typing UI look like one misaligned block. Color only
         the actual pill; do not alter native spacing or input handlers. */
      html.whara-theme-on #app #main footer,
      html.whara-theme-on #app #main [data-testid="compose-box"] {
        background-color: transparent !important;
        color: var(--whara-th-text) !important;
      }
      html.whara-theme-on #app #main [data-testid="compose-box"]
        > span > div > div > div:first-child {
        background-color: var(--whara-th-composer) !important;
        color: var(--whara-th-text) !important;
      }
      html.whara-theme-on #app #main [data-testid="conversation-compose-box-input"] {
        color: var(--whara-th-text) !important;
        caret-color: var(--whara-th-accent) !important;
        font-size: calc(14px * var(--whara-th-scale)) !important;
      }
      html.whara-theme-on #app #main [data-testid="conversation-compose-box-input"] [data-placeholder] {
        color: var(--whara-th-muted) !important;
      }
      /* Bubble FILL comes from WhatsApp itself via the remapped
         --WDS-systems-bubble-surface-incoming/outgoing tokens: WhatsApp
         knows each message's direction, while guessing it from tails or
         geometry mislabeled tail-less group messages and wide view-once
         cards. Only shape and text color are set here. A text bubble has a
         leading SVG-tail SPAN before its DIV, call logs do not; both real
         surfaces contain msg-meta. */
      html.whara-theme-on #app #main [data-testid="msg-container"]
        > div:has([data-testid="msg-meta"]) {
        color: var(--whara-th-text) !important;
        border-radius: var(--whara-th-radius) !important;
      }
      /* A call card has a second tinted panel inside the bubble. A dark
         translucent layer reads correctly on both bubble directions. */
      html.whara-theme-on #app #main [data-testid="call-log-system-message"] {
        background-color: transparent !important;
        color: var(--whara-th-text) !important;
      }
      html.whara-theme-on #app #main [data-testid="call-log-system-message"] > div:first-child {
        background-color: rgba(0, 0, 0, .2) !important;
        border-radius: calc(var(--whara-th-radius) * .8) !important;
      }
      html.whara-theme-on #app #main [data-testid="call-log-icon-chip"] {
        background-color: color-mix(in srgb, var(--whara-th-header) 70%, black 30%) !important;
        color: var(--whara-th-icon) !important;
      }
      html.whara-theme-on #app #main [data-testid="msg-container"] [data-testid="tail-out"] {
        color: var(--whara-th-outgoing) !important;
      }
      html.whara-theme-on #app #main [data-testid="msg-container"] [data-testid="tail-out"] svg path {
        fill: var(--whara-th-outgoing) !important;
      }
      html.whara-theme-on #app #main [data-testid="msg-container"] [data-testid="tail-in"] {
        color: var(--whara-th-incoming) !important;
      }
      html.whara-theme-on #app #main [data-testid="msg-container"] [data-testid="tail-in"] svg path {
        fill: var(--whara-th-incoming) !important;
      }
      html.whara-theme-on #app #main [data-testid="conversation-info-header-content"],
      html.whara-theme-on #app #side header,
      html.whara-theme-on #app #pane-side [data-testid="cell-frame-container"] {
        color: var(--whara-th-text) !important;
      }
      html.whara-theme-on #app #main [data-testid="msg-container"] :is([data-testid="msg-text"], .selectable-text) {
        color: var(--whara-th-text) !important;
        font-size: calc(14px * var(--whara-th-scale)) !important;
      }
      html.whara-theme-on #app #main [data-testid="msg-container"] [data-testid*="sticker"] img {
        border-radius: calc(var(--whara-th-radius) * .8) !important;
        outline: 1px solid var(--whara-th-sticker) !important;
        outline-offset: 2px !important;
      }
      html.whara-theme-on #whara-back,
      html.whara-theme-on #whara-call,
      html.whara-theme-on #whara-add-to-list {
        color: var(--whara-th-icon) !important;
      }
      html.whara-theme-on #app :is(#main header, #main footer, #side header)
        button svg,
      html.whara-theme-on #app :is(#whara-call, #whara-back, #whara-add-to-list) svg,
      html.whara-theme-on #app #main [data-testid="chat_thread_expressions_button_slot"] svg,
      html.whara-theme-on #app #main [data-testid="compose-box"] button svg {
        color: var(--whara-th-icon) !important;
        ${icon}
      }
      html.whara-theme-on #app :is(#main header, #side header)
        button:hover svg,
      html.whara-theme-on #app #main footer button:hover svg {
        color: var(--whara-th-accent) !important;
      }
      html.whara-theme-on #app #whara-call-menu,
      html.whara-theme-on #app #whara-media-menu,
      html.whara-theme-on #whara-call-menu,
      html.whara-theme-on #whara-media-menu,
      html.whara-theme-on #app [role="menu"] {
        background-color: var(--whara-th-header) !important;
        color: var(--whara-th-text) !important;
        border-color: var(--whara-th-border) !important;
      }
      /* Keep the native emoji reaction strip pill-shaped, but round the
         separate message context menu (Reply/React/etc) to match bubbles. */
      html.whara-theme-on #app [role="menu"]:has([role="menuitem"]) {
        border-radius: calc(var(--whara-th-radius) * .9) !important;
        box-shadow: 0 8px 26px #0006 !important;
      }
      html.whara-theme-on #app [role="menu"] [role="menuitem"] {
        color: var(--whara-th-text) !important;
      }
      html.whara-theme-on #app [role="menu"] [role="menuitem"]:hover,
      html.whara-theme-on #app [role="menu"] [role="menuitem"]:focus-visible {
        background-color: ${c.accent}2e !important;
      }
      html.whara-theme-on #app [role="menu"] svg,
      html.whara-theme-on #app [role="menuitem"] svg {
        color: var(--whara-th-icon) !important;
      }
      /* WhatsApp's contact-info sidebar is a separate fullscreen React
         drawer, not a child of the chat header or composer. Theme the
         drawer's genuine surfaces, including its native section panels,
         without touching the invisible drawer-left overlay. */
      html.whara-theme-on #app [data-testid="chat-info-drawer"] {
        background-color: var(--whara-th-chat) !important;
        color: var(--whara-th-text) !important;
        --background-default: var(--whara-th-list);
        --panel-header-background: var(--whara-th-header);
      }
      html.whara-theme-on #app [data-testid="chat-info-drawer"] > header {
        background-color: var(--whara-th-header) !important;
        color: var(--whara-th-text) !important;
        border-color: var(--whara-th-border) !important;
      }
      /* Native contact detail section cards are direct SECTION > DIV
         children, even though they have no stable data-testid themselves.
         They otherwise retain WhatsApp's #161717 black backgrounds. */
      html.whara-theme-on #app [data-testid="chat-info-drawer"] section > div {
        background-color: var(--whara-th-list) !important;
        color: var(--whara-th-text) !important;
        border-color: var(--whara-th-border) !important;
      }
      html.whara-theme-on #app [data-testid="chat-info-drawer"] section > div
        > div:has([data-testid="block-media-links-docs"]) {
        background-color: var(--whara-th-header) !important;
      }
      html.whara-theme-on #app [data-testid="chat-info-drawer"]
        [data-testid="block-media-links-docs"] > div {
        background-color: transparent !important;
      }
      html.whara-theme-on #app [data-testid="chat-info-drawer"]
        :is([data-testid="block-media-links-docs"], [data-testid="block-mute"],
            [data-testid="chat-theme-row"], [data-testid="contact-info-dm-setting-row"],
            [data-testid="contact-info-acp2-setting-row"], [data-testid="li-favorite"],
            [data-testid="li-lists"]) {
        color: var(--whara-th-text) !important;
      }
      html.whara-theme-on #app [data-testid="chat-info-drawer"]
        :is([data-testid="block-media-links-docs"], [data-testid="block-mute"],
            [data-testid="chat-theme-row"], [data-testid="contact-info-dm-setting-row"],
            [data-testid="contact-info-acp2-setting-row"]):hover {
        background-color: ${c.accent}22 !important;
      }
      html.whara-theme-on #app [data-testid="chat-info-drawer"] button svg {
        color: var(--whara-th-icon) !important;
      }
      /* Media, Links & Docs in Contact info opens its own fullscreen drawer.
         It is different from the Media rail's media-hub-modal. */
      html.whara-theme-on #app [data-testid="media-gallery-drawer"] {
        background-color: var(--whara-th-chat) !important;
        color: var(--whara-th-text) !important;
      }
      html.whara-theme-on #app [data-testid="media-gallery-drawer"] > header {
        background-color: var(--whara-th-header) !important;
        color: var(--whara-th-text) !important;
        border-color: var(--whara-th-border) !important;
      }
      html.whara-theme-on #app [data-testid="media-gallery-drawer"] [role="tablist"] {
        background-color: var(--whara-th-list) !important;
        border-color: var(--whara-th-border) !important;
      }
      html.whara-theme-on #app [data-testid="media-gallery-drawer"] [role="tab"] {
        color: var(--whara-th-muted) !important;
      }
      html.whara-theme-on #app [data-testid="media-gallery-drawer"]
        [role="tab"][aria-selected="true"] {
        color: var(--whara-th-accent) !important;
        border-color: var(--whara-th-accent) !important;
      }
      html.whara-theme-on #app [data-testid="media-gallery-drawer"] button svg {
        color: var(--whara-th-icon) !important;
      }
      html.whara-theme-on #app #main :is(input, textarea):focus-visible {
        outline-color: var(--whara-th-accent) !important;
      }
      ${softIcon}
    `;
  };

  function normalize(payload) {
    const preset = ids.has(payload?.preset) ? payload.preset : "original";
    const override = {};
    for (const [key, value] of Object.entries(payload?.colors || {})) {
      if (colorKeys.includes(key) && validColor(value)) override[key] = value.toLowerCase();
    }
    const number = (value, fallback, min, max) => Number.isFinite(Number(value))
      ? Math.max(min, Math.min(max, Math.round(Number(value)))) : fallback;
    return {
      preset, colors: override,
      bubbleRadius: number(payload?.bubbleRadius, 12, 4, 28),
      fontScale: number(payload?.fontScale, 100, 90, 120),
      wallpaper: wallpapers.has(payload?.wallpaper) ? payload.wallpaper : "preset",
      iconStyle: iconStyles.has(payload?.iconStyle) ? payload.iconStyle : "original",
    };
  }

  function apply(payload) {
    if (destroyed) return;
    const next = normalize(payload);
    Object.assign(state, next);
    const preset = presets.find((p) => p.id === next.preset) || presets[0];
    const vanilla = next.preset === "original" && !Object.keys(next.colors).length &&
      next.wallpaper === "preset" && next.bubbleRadius === 12 &&
      next.fontScale === 100 && next.iconStyle === "original";
    if (vanilla) {
      root.classList.remove("whara-theme-on");
      delete root.dataset.wharaTheme;
      style.textContent = "";
      return {preset: next.preset, enabled: false};
    }
    if (!style.isConnected) (document.head || root).append(style);
    const palette = {...(preset?.colors || presets[0]?.colors || {}), ...next.colors};
    // All colors are trusted shipped presets or validated hex overrides.
    for (const key of colorKeys) if (!validColor(palette[key])) palette[key] = "#202c33";
    const wallpaper = next.wallpaper === "preset" ? preset?.wallpaper || "none" : next.wallpaper;
    style.textContent = stylesheet(palette, {...next, wallpaper});
    root.classList.add("whara-theme-on");
    root.dataset.wharaTheme = next.preset;
    return {preset: next.preset, enabled: true, colors: Object.keys(next.colors).length};
  }

  function destroy() {
    destroyed = true;
    root.classList.remove("whara-theme-on");
    delete root.dataset.wharaTheme;
    style.remove();
    delete globalThis.__wharaTheme;
  }

  globalThis.__wharaTheme = {
    apply, destroy,
    inspect: () => ({preset: state.preset, wallpaper: state.wallpaper,
      overrides: Object.keys(state.colors), enabled: root.classList.contains("whara-theme-on"),
      bubbleRadius: state.bubbleRadius, fontScale: state.fontScale, iconStyle: state.iconStyle}),
  };
  // Host state arrives after the local page bridge initializes. Also fetch
  // it once on a fresh WhatsApp Web navigation/reload to persist selection.
  async function hydrate(attempt = 0) {
    if (destroyed) return;
    const invoke = globalThis.__TAURI__?.core?.invoke;
    if (typeof invoke !== "function") {
      if (attempt < 30) setTimeout(() => hydrate(attempt + 1), 300);
      return;
    }
    try {
      const stored = await invoke("read_config");
      if (stored?.theme) apply(stored.theme);
    } catch { /* theme failure must never prevent WhatsApp from loading */ }
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => hydrate(), {once: true});
  } else {
    hydrate();
  }
})();
