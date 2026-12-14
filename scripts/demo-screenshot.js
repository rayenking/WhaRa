// README screenshot helper for the DEBUG WhaRa build (scripts/whara-dev.py run).
//
// Replaces every visible name, message, time, count and avatar in the real
// WhatsApp Web page with fictional demo content, the same way you would edit
// text in Web Inspector: WhatsApp's own elements stay, only their text and
// avatar image sources change (cartoon pictures, never photos of people). Nothing is sent or saved; reloading the page (or any
// new message) restores the real UI.
//
// Privacy contract: `verify()` lists anything visible that is NOT demo content
// or a fixed WhatsApp UI label, by location and length only. Take a
// screenshot only when it reports `clean: true`.
//
// Usage (see docs/DEVELOPMENT.md, "README screenshots"): append
// `return __wharaDemo.list();` (or conversation() / verify()) to a copy of
// this file and run it with `python3 scripts/whara-dev.py run <file>`.
(() => {
  const MARK = "data-whara-demo";

  const CHATS = [
    { name: "Stella (You)", face: "🐱", text: "Welcome to WhaRa! Try compact mode.", time: "09:46", g: ["#c084fc", "#7c3aed"] },
    { name: "WhaRa Demo", face: "🤖", text: "New release preview is looking great 🎉", time: "09:38", unread: 2, g: ["#22d3ee", "#0e7490"] },
    { name: "Design Team", face: "🦊", text: "Alex: The new mockups are ready.", time: "Yesterday", unread: 1, g: ["#fdba74", "#ea580c"] },
    { name: "Project Chat", face: "🐼", text: "Looks good. Let’s ship the update!", time: "Yesterday", g: ["#93c5fd", "#2563eb"] },
    { name: "Friends", face: "🐸", text: "Mia: See everyone this weekend 👋", time: "Wed", g: ["#f9a8d4", "#db2777"] },
    { name: "Notes to Self", face: "🐢", text: "Remember: check the changelog.", time: "Tue", g: ["#86efac", "#15803d"] },
    { name: "Rynamic", face: "🐝", text: "Calls now show up in the island 📞", time: "Mon", g: ["#fcd34d", "#b45309"] },
    { name: "Book Club", face: "🦉", text: "Sam: Chapter 4 for next week?", time: "Sun", g: ["#a5b4fc", "#4338ca"] },
    { name: "Coffee Run", face: "🐻", text: "Two flat whites, please ☕️", time: "Sat", g: ["#d6d3d1", "#78716c"] },
    { name: "Family", face: "🐰", text: "Mom: Dinner at seven 🍝", time: "Fri", g: ["#fca5a5", "#b91c1c"] },
  ];

  const CONVERSATION = {
    name: "Stella",
    face: "🐱",
    subtitle: "online",
    g: ["#c084fc", "#7c3aed"],
    earlier: { day: "Yesterday", messages: [
      { out: false, text: "Did you try the new Theme Studio?", time: "21:14" },
      { out: true, text: "Sakura Bloom is my favourite so far 🌸", time: "21:16" },
      { out: true, text: "And Restore Original puts everything back.", time: "21:16" },
      { out: false, text: "Nice, see you tomorrow!", time: "21:20" },
    ] },
    day: "Today",
    messages: [
      { out: false, text: "Hey! Welcome to WhaRa 👋", time: "09:41" },
      { out: true, text: "Compact mode makes WhatsApp Web easy to use in a small window.", time: "09:42" },
      { out: false, text: "Is this the original WhatsApp Web?", time: "09:43" },
      { out: true, text: "Yes! WhaRa loads the real web.whatsapp.com and only adds a Mac-friendly interface.", time: "09:44" },
      { out: false, text: "And notifications can go to Rynamic?", time: "09:45" },
      { out: true, text: "Exactly, with reply and call controls right in the island ✨", time: "09:46" },
    ],
  };

  // Fixed WhatsApp UI labels that may stay visible (English UI).
  const UI = new Set([
    "WhatsApp", "All", "Unread", "Favorites", "Groups", "Archived", "Chats",
    "Type a message", "Search or start a new chat", "Search", "Today",
    "Messages and calls are end-to-end encrypted. Only people in this chat can read, listen to, or share them. Learn more",
  ]);

  const escapeHtml = (value) => String(value).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // Cartoon avatars (emoji on a coloured circle): never a photo of a person.
  const avatar = (face, colors, size) => {
    const box = document.createElement("div");
    box.setAttribute(MARK, "");
    box.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;flex:none;display:flex;` +
      `align-items:center;justify-content:center;font:${Math.round(size * 0.58)}px/1 ` +
      `"Apple Color Emoji",system-ui,sans-serif;background:linear-gradient(135deg,${colors[0]},${colors[1]})`;
    box.textContent = face;
    return box;
  };

  const demoText = (text, className = "") => {
    const span = document.createElement("span");
    span.setAttribute(MARK, "");
    span.setAttribute("dir", "auto");
    if (className) span.className = className;
    span.textContent = text;
    return span;
  };

  const classOf = (root, selector) =>
    [...(root?.querySelectorAll(selector) ?? [])]
      .find((el) => !el.hasAttribute(MARK) && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
      ?.className ?? "";

  // Does this box still show anything that is not demo content?
  const dirty = (box) => {
    if (!box) return false;
    if (!box.querySelector(`[${MARK}]`)) return true;
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.textContent.trim() && !node.parentElement.closest(`[${MARK}]`)) return true;
    }
    return [...box.querySelectorAll("img")].some((img) => !img.closest(`[${MARK}]`));
  };

  // ---- In-place editing, like changing text in Web Inspector ----------
  // WhatsApp's own elements stay; only text nodes and <img> sources change.
  // What we wrote is remembered across runs, so verify() can tell it apart
  // from anything WhatsApp renders later.
  const owned = (globalThis.__wharaDemoText ??= new WeakMap());
  const ownedImg = (globalThis.__wharaDemoImg ??= new WeakMap());
  const setText = (node, value) => {
    if (node.textContent !== value) node.textContent = value;
    owned.set(node, value);
  };
  const ours = (node) => owned.has(node) && owned.get(node) === node.textContent;

  const textNodes = (box) => {
    const nodes = [];
    if (!box) return nodes;
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.textContent.trim() || owned.has(node)) nodes.push(node);
    }
    // Visible text first: WhatsApp also keeps screen-reader-only copies.
    const shown = (node) => node.parentElement.getBoundingClientRect().width > 2;
    return [...nodes.filter(shown), ...nodes.filter((node) => !shown(node))];
  };

  // Put `value` in the first text node of `box` and empty the rest; emoji
  // pictures WhatsApp drew inside the old text are hidden.
  const fill = (box, value) => {
    if (!box) return;
    const nodes = textNodes(box);
    if (!nodes.length || nodes[0].parentElement.getBoundingClientRect().width <= 2) {
      const node = document.createTextNode("");
      const spans = [...box.querySelectorAll("span")].filter((el) => el.getBoundingClientRect().width > 2);
      (spans[0] ?? box).append(node);
      nodes.unshift(node);
    }
    setText(nodes[0], value);
    nodes.slice(1).forEach((node) => setText(node, ""));
    box.querySelectorAll("img").forEach((img) => { if (!ownedImg.has(img)) img.style.display = "none"; });
  };

  // Cartoon picture (emoji on a gradient) for an existing avatar <img>.
  const faces = (globalThis.__wharaDemoFaces ??= new Map());
  const faceUrl = (face, colors) => {
    const key = face + colors.join();
    if (!faces.has(key)) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 192;
      const ctx = canvas.getContext("2d");
      const gradient = ctx.createLinearGradient(0, 0, 192, 192);
      gradient.addColorStop(0, colors[0]);
      gradient.addColorStop(1, colors[1]);
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 192, 192);
      ctx.fillStyle = "#000"; // WebKit draws no emoji with a gradient fill
      ctx.font = '112px "Apple Color Emoji"';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(face, 96, 104);
      const url = canvas.toDataURL("image/png");
      // The emoji font may still be loading: cache only a drawn face.
      const probe = document.createElement("canvas").getContext("2d");
      probe.canvas.width = probe.canvas.height = 40;
      probe.font = '30px "Apple Color Emoji"';
      probe.fillText(face, 0, 30);
      const alpha = probe.getImageData(0, 0, 40, 40).data.filter((_, i) => i % 4 === 3 && _).length;
      if (!alpha) return url;
      faces.set(key, url);
    }
    return faces.get(key);
  };
  const setPicture = (img, face, colors) => {
    const url = faceUrl(face, colors);
    if (img.getAttribute("src") !== url) {
      img.removeAttribute("srcset");
      img.src = url;
    }
    img.style.visibility = "";
    img.style.opacity = "1";
    ownedImg.set(img, url);
  };

  const isBadge = (node) => /^\d+$/.test(node.textContent.trim() || owned.get(node) || "") &&
    !!node.parentElement.closest('[aria-label*="nread"]');

  const maskRow = (row, chat) => {
    const frame = row.querySelector('[data-testid="cell-frame-container"], [data-testid="message-yourself-row"]');
    if (!frame) return 0;
    const slot = frame.firstElementChild;
    const picture = slot?.querySelector("img");
    if (picture) setPicture(picture, chat.face, chat.g);
    else if (slot) {
      // Photo not loaded yet (or none): paint the round placeholder instead.
      // The deepest box (inside the svg's foreignObject) is the photo area;
      // WhatsApp's own mask keeps it round.
      const round = [...slot.querySelectorAll("div")].filter((el) => el.getBoundingClientRect().width >= 30).pop();
      if (round) {
        round.style.background = `center / cover url("${faceUrl(chat.face, chat.g)}")`;
        round.setAttribute(MARK, "");
      }
    }

    fill(frame.querySelector('[data-testid="cell-frame-title"]'), chat.name);
    const detail = frame.querySelector('[data-testid="cell-frame-primary-detail"]');
    if (textNodes(detail).length) fill(detail, chat.time);

    let unread = 0;
    const secondary = frame.querySelector('[data-testid="cell-frame-secondary"]');
    const nodes = textNodes(secondary);
    const badges = nodes.filter(isBadge);
    badges.forEach((node) => { unread = chat.unread ?? 1; setText(node, String(unread)); });
    const preview = nodes.filter((node) => !badges.includes(node));
    if (secondary && (!preview.length || preview[0].parentElement.getBoundingClientRect().width <= 2)) {
      // Photo/call previews have only an icon: add the text next to it.
      const host = secondary.querySelector("span[title]") ??
        [...secondary.querySelectorAll("span")].find((el) => el.getBoundingClientRect().width > 2 && !el.closest('[aria-label*="nread"]'));
      if (host) {
        const node = document.createTextNode("");
        host.append(node);
        preview.unshift(node);
      }
    }
    secondary?.querySelectorAll("span[title]").forEach((el) => el.setAttribute("title", chat.text));
    if (preview.length) {
      setText(preview[0], chat.text);
      preview.slice(1).forEach((node) => setText(node, ""));
    }
    secondary?.querySelectorAll("img").forEach((img) => { if (!ownedImg.has(img)) img.style.display = "none"; });
    // Anything else in the row (labels, tags) is emptied too.
    for (const node of textNodes(frame)) {
      if (!ours(node)) setText(node, "");
    }
    frame.querySelectorAll("img").forEach((img) => { if (!ownedImg.has(img)) img.style.visibility = "hidden"; });
    return unread;
  };

  const list = (fromObserver = false) => {
    // Keep WhatsApp's own order: the row nearest the top gets CHATS[0].
    const rows = [...document.querySelectorAll('#pane-side [role="row"]')]
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    let total = 0;
    rows.forEach((row, index) => { total += maskRow(row, CHATS[index % CHATS.length]); });
    // The "Archived" entry above the list is not part of the demo.
    document.querySelectorAll('[data-testid="chatlist-panel-archived-button"]')
      .forEach((entry) => { entry.style.display = "none"; });

    // No hover highlight from wherever the mouse happens to be.
    const pane = document.getElementById("pane-side");
    if (pane) pane.style.pointerEvents = "none";
    // "Get WhatsApp for Mac" promo at the bottom of the list.
    for (const button of document.querySelectorAll('#side button, #side [role="button"]')) {
      if (/WhatsApp for/.test(button.textContent) && !button.closest("#pane-side")) {
        let box = button;
        while (box.parentElement && box.parentElement.id !== "side" && box.parentElement.children.length === 1) box = box.parentElement;
        hide(box);
      }
    }
    // Filter chips: keep the four standard ones with a demo unread count.
    const chips = [...document.querySelectorAll('[data-testid="chat_list_filters_row"] button, #side [role="tab"]')];
    chips.forEach((chip) => {
      const label = chip.textContent.trim();
      if (/^Unread/.test(label)) {
        // Keep WhatsApp's own label elements; only the count changes.
        const walker = document.createTreeWalker(chip, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (/\d/.test(node.textContent) || owned.has(node)) setText(node, node.textContent.replace(/\d+/, String(total)));
        }
      }
      else if (!["All", "Favorites", "Groups"].includes(label)) chip.style.display = "none";
    });

    sidebar(total);
    if (!fromObserver) keepMasked(() => { list(true); if (conversationOn) conversation(true); });
    return { rows: rows.length };
  };

  // WhatsApp re-renders rows when messages arrive; mask them again at once.
  let observer = null;
  let scheduled = false;
  const keepMasked = (again) => {
    observer?.disconnect();
    observer = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        observer.disconnect();
        try { again(); } finally { observer.observe(document.getElementById("app"), { childList: true, subtree: true, characterData: true }); }
      });
    });
    observer.observe(document.getElementById("app"), { childList: true, subtree: true, characterData: true });
    titleWatch?.disconnect();
    titleWatch = new MutationObserver(() => { if (document.title !== "WhatsApp") document.title = "WhatsApp"; });
    titleWatch.observe(document.head, { childList: true, subtree: true, characterData: true });
  };
  let titleWatch = null;
  const stop = () => {
    observer?.disconnect();
    titleWatch?.disconnect();
    const pane = document.getElementById("pane-side");
    if (pane) pane.style.pointerEvents = "";
  };

  // The left navigation column: the closest box holding the Chats button.
  const navColumn = () => {
    let node = document.querySelector('[aria-label="Chats"], [data-navbar-item-index="0"]');
    while (node && node.parentElement && node.getBoundingClientRect().height < innerHeight * 0.8) {
      node = node.parentElement;
    }
    return node;
  };

  // Left navigation: unread count bubbles and your own profile photo.
  const sidebar = (count) => {
    const nav = document.querySelector('[data-testid="chatlist-header"]') ?? navColumn();
    if (!nav) return;
    const walker = document.createTreeWalker(nav, NodeFilter.SHOW_TEXT);
    const digits = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (/^\d+\+?$/.test(node.textContent.trim()) || owned.has(node)) digits.push(node);
    }
    digits.forEach((node, index) => setText(node, index === 0 ? String(count) : "1"));
    // The lowest picture is your profile photo; others (communities,
    // channels) are hidden.
    const footer = nav.querySelector('[data-testid="navbar-footer-section"]');
    const pictures = [...nav.querySelectorAll("img")];
    let profile = null;
    for (const picture of pictures) {
      const inFooter = footer?.contains(picture);
      if (inFooter && picture.tagName === "IMG") profile = picture;
      else if (!inFooter) {
        (picture.closest("button, [role='button'], [role='listitem']") ?? picture.parentElement).style.visibility = "hidden";
        picture.style.visibility = "hidden";
      }
    }
    if (profile) setPicture(profile, CONVERSATION.face, CONVERSATION.g);
    // Window title shows the real unread total ("(67) WhatsApp").
    if (document.title !== "WhatsApp") document.title = "WhatsApp";
  };

  // ---- Open conversation ------------------------------------------------
  const HID = "data-whara-hid";
  const hide = (el, how = "display") => {
    if (how === "display") el.style.display = "none"; else el.style.visibility = "hidden";
    el.setAttribute(HID, "");
  };
  const unhideAll = (root) => {
    root.querySelectorAll(`[${HID}]`).forEach((el) => {
      el.style.display = "";
      el.style.visibility = "";
      el.removeAttribute(HID);
    });
  };

  const hideRealRows = (main) => {
    for (const row of main.querySelectorAll('[role="row"]')) {
      if (!row.hasAttribute("data-whara-demo-row") && row.style.display !== "none") hide(row);
    }
    // Floating date labels and other loose text in the message area.
    const area = main.querySelector('[data-testid="conversation-panel-body"]') ??
      main.querySelector('[data-testid="conversation-panel-messages"]');
    if (area) {
      const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
      const loose = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement;
        if (node.textContent.trim() && !el.closest(`[${MARK}], [data-whara-demo-row], [role="row"]`)) loose.push(el);
      }
      // Hide the whole floating box (label and its pill background).
      loose.forEach((el) => {
        let box = el;
        while (box.parentElement && box.parentElement !== area &&
          !box.parentElement.querySelector(`[${MARK}], [data-whara-demo-row]`)) box = box.parentElement;
        if (!box.querySelector(`[${MARK}], [data-whara-demo-row], [role="row"]`)) hide(box);
      });
      // Never leave demo content under a hidden box.
      for (const demo of area.querySelectorAll("[data-whara-demo-row]")) {
        for (let up = demo.parentElement; up && up !== area; up = up.parentElement) {
          if (up.style.visibility === "hidden") up.style.visibility = "";
          if (up.style.display === "none") up.style.display = "";
        }
      }
    }
    // Banners in the message list, e.g. "Syncing older messages…".
    for (const button of main.querySelectorAll('[data-testid="conversation-panel-messages"] button')) {
      if (!button.closest("[data-whara-demo-row]")) hide(button);
    }
  };

  // Put the newest demo bubble at the bottom of the message area, as
  // WhatsApp does (list spacers below the hidden real rows would leave a gap).
  const alignBottom = (main) => {
    const demo = [...main.querySelectorAll("[data-whara-demo-row]")];
    const last = demo[demo.length - 1];
    if (!last) return;
    let scroller = last.parentElement;
    while (scroller && scroller !== main && scroller.scrollHeight <= scroller.clientHeight + 2) scroller = scroller.parentElement;
    if (!scroller || scroller === main) return;
    const view = scroller.getBoundingClientRect();
    scroller.scrollTop += last.getBoundingClientRect().bottom - (view.bottom - 10);
  };

  let conversationOn = false;
  const conversation = (fromObserver = false) => {
    conversationOn = true;
    const main = document.querySelector("#main");
    if (!main) return { error: "open a chat first" };
    const panel = main.getBoundingClientRect();
    const center = panel.left + panel.width / 2;

    // Header: avatar, name, subtitle.
    const header = main.querySelector("header");
    const avatarSlot = header?.querySelector('[data-testid="conversation-header-avatar"]');
    if (avatarSlot && dirty(avatarSlot)) {
      const rect = avatarSlot.getBoundingClientRect();
      avatarSlot.replaceChildren(avatar(CONVERSATION.face, CONVERSATION.g, Math.round(Math.min(rect.width, rect.height)) || 40));
    }
    const title = header?.querySelector('[data-testid="conversation-info-header-chat-title"]');
    if (title && dirty(title)) title.replaceChildren(demoText(CONVERSATION.name));
    header?.querySelectorAll('[data-testid="you-label"]').forEach((label) => { label.style.display = "none"; });
    const subtitle = header?.querySelector('[data-testid="chat-subtitle"]');
    if (subtitle && dirty(subtitle)) subtitle.replaceChildren(demoText(CONVERSATION.subtitle, classOf(subtitle, "span")));

    if (main.querySelector("[data-whara-demo-row]")) {
      hideRealRows(main);
      alignBottom(main);
      sidebar(2);
      return { messages: CONVERSATION.messages.length, kept: true };
    }

    // Messages: clone real text bubbles as templates, hide every real row.
    // Start clean: restore what earlier runs hid, drop old demo content.
    unhideAll(main);
    main.querySelectorAll("[data-whara-demo-row]").forEach((node) => node.remove());
    main.querySelectorAll(`[data-testid="conversation-panel-messages"] div[${MARK}]`).forEach((node) => node.remove());
    const rows = [...main.querySelectorAll('[role="row"]')];
    const templates = {};
    for (const row of rows) {
      const box = row.querySelector('[data-testid="msg-container"]');
      if (!box || !row.querySelector('[data-testid="selectable-text"]')) continue;
      if (row.querySelector('img, video, audio, canvas, [data-testid="quoted-message"], [data-testid*="link-preview"]')) continue;
      const rect = box.getBoundingClientRect();
      if (!rect.width) continue;
      const dir = rect.left + rect.width / 2 > center ? "out" : "in";
      const tail = row.querySelector('[data-testid^="tail-"]') ? "tail" : "plain";
      templates[`${dir}-${tail}`] ??= row;
    }
    const template = (dir, tail) =>
      templates[`${dir}-${tail}`] ?? templates[`${dir}-${tail === "tail" ? "plain" : "tail"}`];
    if (!template("in", "tail") || !template("out", "tail")) {
      return { error: "need an incoming and an outgoing text message in view", found: Object.keys(templates) };
    }

    const container = rows[0]?.parentElement;
    if (!container) return { error: "no message list" };
    hideRealRows(main);

    const dayChip = (label) => {
      const day = document.createElement("div");
      day.setAttribute(MARK, "");
      day.style.cssText = "display:flex;justify-content:center;margin:12px 0 8px";
      const chip = demoText(label);
      chip.style.cssText = "padding:6px 12px;border-radius:8px;font:500 12.5px/1.2 -apple-system,system-ui;" +
        "background:var(--WDS-systems-bubble-surface-system, #182229);color:var(--WDS-content-deemphasized, #8696a0)";
      day.append(chip);
      container.append(day);
    };

    let previous = null;
    const blocks = [CONVERSATION.earlier, { day: CONVERSATION.day, messages: CONVERSATION.messages }];
    for (const block of blocks) {
    dayChip(block.day);
    previous = null;
    for (const message of block.messages) {
      const dir = message.out ? "out" : "in";
      const source = template(dir, previous === dir ? "plain" : "tail");
      previous = dir;
      const clone = source.cloneNode(true);
      clone.style.display = "";
      clone.removeAttribute("data-id");
      clone.querySelectorAll("[data-id]").forEach((node) => node.removeAttribute("data-id"));
      const text = clone.querySelector('[data-testid="selectable-text"]');
      text.replaceChildren(demoText(message.text));
      // Time stamp: replace the text in the meta line, keep the ticks.
      const meta = clone.querySelector('[data-testid="msg-meta"]');
      if (meta) {
        const walker = document.createTreeWalker(meta, NodeFilter.SHOW_TEXT);
        const stamps = [];
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (node.textContent.trim() && !node.parentElement.closest("svg")) stamps.push(node);
        }
        stamps.forEach((node, index) => {
          if (index === 0) node.parentElement.replaceChildren(demoText(message.time));
          else node.parentElement.style.display = "none";
        });
      }
      clone.querySelectorAll('[data-testid="addon-bubble-container"], [data-testid*="reaction"]').forEach((node) => node.replaceChildren());
      clone.setAttribute("data-whara-demo-row", "");
      container.append(clone);
    }
    }
    alignBottom(main);
    sidebar(2);
    if (!fromObserver) keepMasked(() => { list(true); conversation(true); });
    return { messages: CONVERSATION.messages.length, templates: Object.keys(templates) };
  };

  const visible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    if (rect.right < 0 || rect.bottom < 0 || rect.left > innerWidth || rect.top > innerHeight) return false;
    const style = getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0.05;
  };

  const where = (el) => {
    const parts = [];
    for (let node = el; node && node !== document.body && parts.length < 4; node = node.parentElement) {
      const tag = node.tagName.toLowerCase();
      const id = node.dataset?.testid || node.id || node.getAttribute("role") || "";
      parts.push(id ? `${tag}[${id}]` : tag);
    }
    return parts.join(" < ");
  };

  // Anything visible that is not demo content or a fixed UI label.
  const verify = () => {
    const leaks = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent.replace(/\s+/g, " ").trim();
      const el = node.parentElement;
      if (!text || !el || ours(node) || el.closest(`[${MARK}]`) || el.closest("svg title, style, script")) continue;
      if (el.closest('[data-testid^="whara-"], [id^="whara-"]')) continue; // WhaRa's own compact controls
      if (!visible(el) || UI.has(text) || /^\d{1,2}$/.test(text) && el.closest("[role='tab'], button")) continue;
      leaks.push({ at: where(el), length: text.length });
    }
    for (const img of document.querySelectorAll("img, image, video, canvas")) {
      if (img.closest(`[${MARK}]`) || ownedImg.get(img) === img.getAttribute("src") || !visible(img)) continue;
      const src = img.currentSrc || img.src || img.getAttribute("href") || "";
      if (img.tagName === "IMG" && /^data:image\/(svg|gif)/.test(src) && img.width <= 24) continue; // emoji / icons
      leaks.push({ at: where(img), media: img.tagName.toLowerCase() });
    }
    for (const el of document.querySelectorAll("[style*='background-image']")) {
      if (el.closest(`[${MARK}]`) || !visible(el)) continue;
      if (/url\(/.test(el.style.backgroundImage)) leaks.push({ at: where(el), media: "background" });
    }
    if (document.title !== "WhatsApp") leaks.push({ at: "document.title", length: document.title.length });
    return { clean: leaks.length === 0, leaks: leaks.slice(0, 40), count: leaks.length };
  };

  globalThis.__wharaDemo?.stop?.();
  globalThis.__wharaDemo = { list, conversation, verify, stop, CHATS, CONVERSATION, escapeHtml };
})();
