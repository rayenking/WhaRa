// WhaRa page layer — injected into the WhatsApp Web document.
// Talks back to the Rust host through the Tauri bridge and provides the
// hooks used by our own features: unread badge, privacy veil and zoom.
(() => {
  const host = location.hostname;
  if (!/(^|\.)whatsapp\.com$/.test(host)) return;
  if (globalThis.__whara) return;

  // Resolved lazily: an initialization script runs before the host installs
  // `window.__TAURI__`, so reading it at the top level captures undefined for
  // the lifetime of the page.
  const call = (name, payload) => {
    try {
      const invoke = globalThis.__TAURI__?.core?.invoke;
      if (typeof invoke === "function") return invoke(name, payload ?? {});
    } catch {
      /* host bridge not ready yet */
    }
    return Promise.resolve(null);
  };

  // WebKit exposes the Notifications API but has no permission UI on macOS:
  // `requestPermission()` settles on "denied" straight away, which is why
  // WhatsApp's own "Turn on" button snaps shut the moment it is pressed.
  // Answer from our layer instead and let the host post a real notification
  // through the notification centre.
  // Notifications we posted, by key, so a click on the macOS banner can run
  // WhatsApp's own handler (which opens that chat) and close() can retract
  // the banner once the chat is read. A tag reuses its key, so a newer
  // notification for the same chat replaces the older one everywhere.
  const notices = new Map();
  let noticeSerial = 0;
  const remember = (key, notice) => {
    notices.delete(key);
    notices.set(key, notice);
    while (notices.size > 60) notices.delete(notices.keys().next().value);
  };

  // Sender photo -> small JPEG bytes. Avatars are same-origin blob: URLs or
  // WhatsApp CDN images; anything unreadable is skipped, never fatal.
  const photoBytes = async (source) => {
    if (typeof source !== "string" || !source) return null;
    if (!/^(blob:|data:image\/|https:\/\/[^/]*\.(whatsapp\.net|whatsapp\.com)\/)/.test(source)) {
      return null;
    }
    try {
      const response = await fetch(source, {credentials: "omit"});
      if (!response.ok) return null;
      const bitmap = await createImageBitmap(await response.blob());
      const side = 128;
      const canvas = new OffscreenCanvas(side, side);
      const scale = Math.max(side / bitmap.width, side / bitmap.height);
      const w = bitmap.width * scale;
      const h = bitmap.height * scale;
      canvas.getContext("2d").drawImage(bitmap, (side - w) / 2, (side - h) / 2, w, h);
      bitmap.close?.();
      const jpeg = await canvas.convertToBlob({type: "image/jpeg", quality: 0.82});
      return Array.from(new Uint8Array(await jpeg.arrayBuffer()));
    } catch {
      return null;
    }
  };

  const announce = async (title, options, key, canReply = false, banner = null) => {
    const head = String(title ?? "");
    const detail = String(options?.body ?? "");
    if (!head && !detail) return;
    const icon = await photoBytes(options?.icon || options?.image);
    // Incoming-call banners carry accept/decline actions; with Rynamic the
    // call pill replaces them, so the host can skip them there.
    const isCall = isCallBanner(banner) || (Array.isArray(options?.actions) &&
      options.actions.some((entry) => /call/i.test(String(entry?.action ?? ""))));
    call("push_notice", {
      title: head, body: detail, key, icon, canReply: Boolean(canReply), isCall,
    });
  };

  // WhatsApp shows message notifications through its service worker. Each
  // one belongs to a "banner" object registered in WhatsApp's own
  // WAWebSwNotificationBannerRegistry; the key travels in
  // options.data.notificationBannerKey. Clicking goes through the registry
  // (opens the right chat) and replying uses the banner's quickReply, the
  // same path as WhatsApp Desktop's notification reply. We only observe the
  // registry: no WhatsApp behaviour changes. Any failure leaves the plain
  // notification working.
  const banners = new Map();
  // WhatsApp keys an incoming-call banner "call:<wid>" (WAWebNotificationsCallNotification).
  const isCallBanner = (banner) => /^call:/.test(String(banner?.key ?? ""));
  // A message banner for a chat the user can write in. WhatsApp Web's own
  // isReplyable is always false (desktop-only), so we decide here; channels,
  // Status and read-only chats are excluded.
  const replyableChat = (banner) => {
    const chat = banner?.chat;
    if (!chat || !banner.msg || isCallBanner(banner)) return null;
    if (chat.isReadOnly === true || chat.isNewsletter === true) return null;
    if (/status@broadcast|@newsletter/.test(String(chat.id?._serialized ?? chat.id ?? ""))) return null;
    return chat;
  };
  const registry = () => {
    try {
      return typeof globalThis.require === "function"
        ? globalThis.require("WAWebSwNotificationBannerRegistry") : null;
    } catch {
      return null;
    }
  };
  // The registry only receives {onClick, onClose}. To reach the banner itself
  // (key "call:…", isReplyable, quickReply, chat) we note which banner is
  // registering: the WAWebBaseNotificationBanner method that calls
  // registerSwNotificationBanner, found by its code since its name is minified.
  let registering = null;
  const watchBannerClass = () => {
    try {
      const module = globalThis.require?.("WAWebBaseNotificationBanner");
      const proto = (module && "default" in module ? module.default : module)?.prototype;
      if (!proto || proto.__wharaWatched) return Boolean(proto);
      for (const name of Object.getOwnPropertyNames(proto)) {
        const method = proto[name];
        if (name === "constructor" || typeof method !== "function") continue;
        // The method that registers with the service-worker registry, and the
        // one that dispatches to it or to `new Notification` (same banner).
        const source = Function.prototype.toString.call(method);
        if (!source.includes("registerSwNotificationBanner(") &&
          !source.includes("Notifications API is unavailable")) {
          continue;
        }
        proto[name] = function () {
          const previous = registering;
          registering = this;
          try {
            return method.apply(this, arguments);
          } finally {
            registering = previous;
          }
        };
      }
      proto.__wharaWatched = true;
      return true;
    } catch {
      return false;
    }
  };
  const watchRegistry = () => {
    const module = registry();
    if (module) watchBannerClass();
    if (!module || module.registerSwNotificationBanner?.__whara) return Boolean(module);
    const register = module.registerSwNotificationBanner;
    const unregister = module.unregisterSwNotificationBanner;
    if (typeof register !== "function") return false;
    const wrapped = function (banner) {
      const key = register.apply(this, arguments);
      if (typeof key === "string") {
        banners.set(key, registering ?? banner);
        while (banners.size > 80) banners.delete(banners.keys().next().value);
      }
      return key;
    };
    wrapped.__whara = true;
    module.registerSwNotificationBanner = wrapped;
    if (typeof unregister === "function") {
      module.unregisterSwNotificationBanner = function (key) {
        banners.delete(key);
        return unregister.apply(this, arguments);
      };
    }
    return true;
  };
  {
    let tries = 0;
    const timer = setInterval(() => {
      if (watchRegistry() || ++tries > 300) clearInterval(timer);
    }, 1000);
  }

  // Called from the host when the user clicks a banner.
  globalThis.__wharaNotice = {
    activate(key) {
      const notice = notices.get(key);
      if (!notice) return false;
      // WhatsApp's own banner click opens the right chat, even after the
      // banner left the registry.
      if (typeof notice.__banner?.click === "function") {
        try { globalThis.focus?.(); } catch { /* ignore */ }
        try {
          notice.__banner.click();
          return true;
        } catch (error) {
          console.error(error);
        }
      }
      if (notice.__bannerKey) {
        try { globalThis.focus?.(); } catch { /* ignore */ }
        try {
          return Boolean(registry()?.handleSwNotificationBannerClick(notice.__bannerKey));
        } catch (error) {
          console.error(error);
          return false;
        }
      }
      const event = {
        type: "click", target: notice, currentTarget: notice,
        defaultPrevented: false, preventDefault() { this.defaultPrevented = true; },
        stopPropagation() {},
      };
      try { globalThis.focus?.(); } catch { /* ignore */ }
      try { notice.onclick?.call(notice, event); } catch (error) { console.error(error); }
      for (const listener of notice.__listeners.click || []) {
        try { listener.call(notice, event); } catch (error) { console.error(error); }
      }
      return true;
    },
    size: () => notices.size,
    // Diagnostics for the dev bridge: shape only, never names or text.
    shapes: () => [...notices.entries()].map(([key, notice]) => ({
      kind: key.split(":")[0],
      path: notice.__bannerKey ? "sw" : "ctor",
      banner: Boolean(notice.__banner),
      chat: Boolean(notice.__banner?.chat),
      msg: Boolean(notice.__banner?.msg),
      call: isCallBanner(notice.__banner),
      replyable: Boolean(replyableChat(notice.__banner)),
    })),

    // Rynamic may connect after the badge and call were last reported.
    resync() {
      if (memory.badge >= 0) call("report_unread", { total: memory.badge });
      calls.sent = "";
    },

    // An action from Rynamic (open / reply / dismiss), always answered with
    // rynamic_result so the island can show success or the reason it failed.
    async perform({ requestId, action, id, text }) {
      const done = (ok, error) =>
        call("rynamic_result", { requestId, ok, error: error ?? null });
      if (action === "dismiss") {
        done(true);
        return;
      }
      if (CALL_ACTIONS.has(action)) {
        try {
          await callAction(action, id);
          done(true);
        } catch (error) {
          done(false, String(error?.message || error));
        }
        return;
      }
      const notice = notices.get(id);
      if (!notice) {
        // The window was already brought forward by the host; an old item
        // from Rynamic's history just opens WhaRa.
        if (action === "open") done(true);
        else done(false, "notification no longer available");
        return;
      }
      try {
        if (action === "open") {
          done(this.activate(id));
        } else if (action === "reply") {
          await replyTo(notice, id, String(text ?? ""));
          done(true);
        } else {
          done(false, "unsupported action");
        }
      } catch (error) {
        done(false, String(error?.message || error));
      }
    },
  };

  // ---- Calls -> Rynamic -------------------------------------------------
  // WhatsApp Web keeps the current call in WAWebCallCollection.activeCall.
  // We poll it (cheap property reads) and report changes; actions use the
  // same paths as WhatsApp's own controls: the notification action bus for
  // accept/decline, and the VoIP stack's endCall/setCallMute for the call
  // panel buttons. Nothing here runs unless a call exists.
  const CALL_ACTIONS = new Set(["answer", "decline", "hangup", "mute", "unmute"]);
  const wa = (name) => {
    try {
      const module = typeof globalThis.require === "function" ? globalThis.require(name) : null;
      return module && typeof module === "object" && "default" in module ? module.default : module;
    } catch {
      return null;
    }
  };
  const calls = { id: null, sent: "", since: null, icon: null, iconFor: null };
  const activeCall = () => wa("WAWebCallCollection")?.activeCall ?? null;

  const callerName = (active) => {
    try {
      const jid = active.groupJid ?? active.peerJid;
      const chat = jid ? wa("WAWebChatCollection")?.ChatCollection?.get?.(jid) : null;
      const contact = active.peerJid
        ? wa("WAWebContactCollection")?.ContactCollection?.get?.(active.peerJid) : null;
      const name = chat?.formattedTitle || contact?.formattedName || contact?.name ||
        contact?.pushname;
      return String(name || (active.isGroup ? "Group call" : "WhatsApp call")).slice(0, 200);
    } catch {
      return active.isGroup ? "Group call" : "WhatsApp call";
    }
  };

  const callPhoto = async (active) => {
    try {
      const jid = active.groupJid ?? active.peerJid;
      const thumb = jid ? wa("WAWebProfilePicThumbCollection")
        ?.ProfilePicThumbCollection?.get?.(jid) : null;
      return await photoBytes(thumb?.img || thumb?.imgFull || thumb?.eurl);
    } catch {
      return null;
    }
  };

  const callSnapshot = () => {
    const active = activeCall();
    const utils = wa("WAWebVoipCallStateUtils");
    if (!active?.id || !utils || typeof active.getState !== "function") return null;
    const state = active.getState();
    if (state == null || utils.isCallTerminal?.(state)) return null;
    const incoming = !active.outgoing && Boolean(utils.isCallIncoming?.(state));
    const connected = Boolean(utils.isCallConnected?.(state));
    return { active, incoming, connected };
  };

  const reportCall = (payload) => call("report_call", { call: payload });

  const watchCall = () => {
    const snap = callSnapshot();
    const id = snap ? String(snap.active.id) : null;
    if (calls.id && calls.id !== id) {
      reportCall({ id: calls.id, state: "ended" });
      Object.assign(calls, { id: null, sent: "", since: null, icon: null, iconFor: null });
    }
    if (!snap) return;
    const { active, incoming, connected } = snap;
    calls.id = id;
    if (connected && !calls.since) calls.since = new Date().toISOString();
    if (calls.iconFor !== id) {
      calls.iconFor = id;
      callPhoto(active).then((bytes) => {
        if (calls.id !== id || !bytes) return;
        calls.icon = bytes;
        calls.sent = "";
      });
    }
    const payload = {
      id,
      state: incoming ? "incoming" : "ongoing",
      caller: callerName(active),
      kind: active.isVideo ? "video" : "voice",
      since: incoming ? null : calls.since,
      muted: Boolean(active.selfMicMuted),
      canAnswer: incoming,
      canDecline: incoming,
      canHangUp: !incoming,
      canMute: !incoming,
    };
    const signature = JSON.stringify(payload) + (calls.icon ? "+icon" : "");
    if (signature === calls.sent) return;
    // Backup for the duplicate: drop any incoming-call banner we forwarded.
    for (const [key, notice] of notices) {
      if (isCallBanner(notice.__banner ?? banners.get(notice.__bannerKey))) {
        notices.delete(key);
        call("retract_notice", { key, bridgeOnly: true });
      }
    }
    // The photo is sent once per call; Rynamic keeps it.
    const firstWithIcon = calls.icon && !calls.sent.endsWith("+icon");
    calls.sent = signature;
    reportCall(firstWithIcon ? { ...payload, icon: calls.icon } : payload);
  };
  setInterval(() => {
    try {
      watchCall();
    } catch (error) {
      console.error(error);
    }
  }, 600);

  const voipStack = async () => {
    const stack = await wa("WAWebVoipStackInterface")?.getVoipStackInterface?.();
    if (!stack || stack.type !== "web") throw new Error("WhatsApp call controls are not ready");
    return stack;
  };

  // After answer/decline: did the call end up where the user asked?
  const checkOutcome = (action, id) => {
    const snap = callSnapshot();
    const live = snap && String(snap.active.id) === String(id);
    if (action === "answer" && !live) throw new Error("the call ended before it was answered");
    if (action === "decline" && live && !snap.incoming) {
      throw new Error("the call was answered instead");
    }
  };

  const callAction = async (action, id) => {
    const active = activeCall();
    if (!active || String(active.id) !== String(id)) throw new Error("call is no longer active");
    if (action === "answer" || action === "decline") {
      const bus = wa("WAWebVoipNotificationActionBus");
      if (typeof bus?.trigger !== "function") throw new Error("WhatsApp call controls are not ready");
      // Repeated taps of the same action while WhatsApp is still working on
      // it share one attempt; a different action waits for it and then
      // reports what really happened.
      if (calls.pending?.id === active.id) {
        if (calls.pending.action === action) return calls.pending.promise;
        await calls.pending.promise.catch(() => {});
        const after = callSnapshot();
        const stillRinging = after?.incoming && String(after.active.id) === String(id);
        if (!stillRinging) return checkOutcome(action, id);
      }
      let claimed = false;
      bus.trigger(action === "answer" ? "accept_call" : "decline_call", {
        callId: active.id,
        claim: () => (claimed ? false : (claimed = true)),
      });
      if (!claimed) throw new Error("WhatsApp did not take the call action");
      // Only report success once the call really left the ringing state.
      const promise = until(() => {
        const snap = callSnapshot();
        const settled = !snap || String(snap.active.id) !== String(id) || !snap.incoming;
        if (settled) watchCall();
        return settled;
      }, 9000).then((settled) => {
        if (!settled) throw new Error("WhatsApp is still connecting the call");
        return checkOutcome(action, id);
      }).finally(() => {
        if (calls.pending?.promise === promise) calls.pending = null;
      });
      calls.pending = { id: active.id, action, promise };
      return promise;
    }
    const stack = await voipStack();
    if (activeCall() !== active) throw new Error("call is no longer active");
    if (action === "hangup") {
      const reason = wa("WAWebVoipSignalingEnums")?.EndCallReason?.Self;
      if (reason == null) throw new Error("WhatsApp call controls are not ready");
      const finish = active.beginUserEndedCallIntent?.();
      let ended = false;
      try {
        await stack.endCall(reason, true);
        ended = true;
      } finally {
        finish?.(ended);
      }
      watchCall();
      return;
    }
    const status = await stack.setCallMute(action === "mute");
    if (status !== 0 && status !== undefined) throw new Error("mute failed (" + status + ")");
    calls.sent = "";
    watchCall();
  };

  // Reply from Rynamic: open the notification's chat through WhatsApp's own
  // click handler, then type and send. Refuses (sends nothing) unless the
  // open chat's title matches the notification and the composer is empty,
  // so a reply can never land in the wrong chat or merge with a draft.
  const normalize = (value) =>
    String(value ?? "").normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
  const until = async (check, ms) => {
    const end = Date.now() + ms;
    for (;;) {
      const value = check();
      if (value) return value;
      if (Date.now() > end) return null;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  const replyTo = async (notice, id, text) => {
    if (!text.trim()) throw new Error("empty reply");
    const banner = notice.__banner ?? (notice.__bannerKey ? banners.get(notice.__bannerKey) : null);
    if (banner) {
      const chat = replyableChat(banner);
      if (!chat) throw new Error("this chat does not accept replies");
      // The same call WhatsApp's own notification quick reply makes.
      const sender = globalThis.require?.("WAWebSendTextMsgChatAction");
      if (typeof sender?.sendTextMsgToChat !== "function") {
        throw new Error("WhatsApp is not ready to send");
      }
      const outcome = await sender.sendTextMsgToChat(chat, text);
      const status = Array.isArray(outcome) ? outcome[1] : outcome;
      const code = String(status?.messageSendResult ?? status ?? "");
      if (/error|fail/i.test(code)) throw new Error("WhatsApp could not send the message");
      // Like quick reply: mark the chat read and drop the banner.
      globalThis.require?.("WAWebUpdateUnreadChatAction")
        ?.sendSeen?.({ chat, afterAvailable: false })?.catch?.(() => {});
      notice.close();
      return;
    }
    if (typeof notice.onclick !== "function" && !notice.__listeners.click?.size) {
      throw new Error("this notification cannot open its chat");
    }
    globalThis.__wharaNotice.activate(id);
    const expected = normalize(notice.title);
    const header = await until(() => {
      const title = document.querySelector(
        '#main header [data-testid="conversation-info-header-chat-title"]');
      return title && normalize(title.textContent) === expected ? title : null;
    }, 6000);
    if (!header) throw new Error("could not open the chat for this notification");
    const box = await until(() => document.querySelector(
      '#main footer [data-testid="conversation-compose-box-input"]'), 3000);
    if (!box) throw new Error("message box not found");
    if (box.textContent.trim()) throw new Error("chat has an unsent draft; open it to reply");
    box.focus();
    document.execCommand("insertText", false, text);
    const send = await until(() => document.querySelector(
      '#main footer button[aria-label="Send"]'), 2000);
    if (!send) throw new Error("send button did not appear");
    send.click();
    const sent = await until(() => !box.isConnected || !box.textContent.trim(), 3000);
    if (!sent) throw new Error("send not confirmed");
  };

  const installNotice = () => {
    const Native = globalThis.Notification;
    if (typeof Native !== "function" || Native.__whara) return;

    // Called with and without `new`; both shapes have to work.
    const Shim = function Notice(title, options) {
      const notice = this instanceof Shim ? this : Object.create(Shim.prototype);
      const tag = String(options?.tag ?? "");
      const key = tag ? "tag:" + tag : "n:" + (++noticeSerial);
      notice.title = String(title ?? "");
      notice.body = String(options?.body ?? "");
      notice.tag = tag;
      notice.icon = String(options?.icon ?? "");
      notice.data = options?.data ?? null;
      notice.onclick = null;
      notice.onclose = null;
      notice.onerror = null;
      notice.onshow = null;
      notice.__listeners = {};
      notice.addEventListener = (type, listener) => {
        if (typeof listener !== "function") return;
        (notice.__listeners[type] ||= new Set()).add(listener);
      };
      notice.removeEventListener = (type, listener) => {
        notice.__listeners[type]?.delete(listener);
      };
      // WhatsApp closes a notification once its chat is read.
      notice.close = () => {
        if (notices.get(key) !== notice) return;
        notices.delete(key);
        call("retract_notice", { key });
        try { notice.onclose?.call(notice, {type: "close", target: notice}); } catch { /* ignore */ }
      };
      // Set while WhatsApp's banner object creates this notification.
      notice.__banner = registering;
      remember(key, notice);
      announce(title, options, key, Boolean(replyableChat(registering)), registering);
      return notice;
    };

    Object.defineProperty(Shim, "permission", {
      configurable: true,
      get: () => "granted",
    });
    Shim.requestPermission = () => Promise.resolve("granted");
    Shim.maxActions = Native.maxActions ?? 0;
    Shim.__whara = true;
    globalThis.Notification = Shim;

    // WhatsApp reads the state through the Permissions API as well, and WebKit
    // answers "prompt" there no matter what the shim reports. Without this the
    // notification help panel still appears and offers a button that can only
    // open a browser preference pane that does not exist inside the panel.
    try {
      const permissions = navigator.permissions;
      if (permissions && !permissions.__whara) {
        const query = permissions.query.bind(permissions);
        permissions.query = (descriptor) => {
          if (descriptor?.name === "notifications") {
            return Promise.resolve({
              state: "granted",
              name: "notifications",
              onchange: null,
              addEventListener: () => {},
              removeEventListener: () => {},
              dispatchEvent: () => false,
            });
          }
          return query(descriptor);
        };
        permissions.__whara = true;
      }
    } catch {
      /* permissions API unavailable */
    }

    // Some call sites go through the service-worker registration instead.
    const worker = globalThis.ServiceWorkerRegistration;
    if (worker?.prototype?.showNotification && !worker.prototype.showNotification.__whara) {
      const replaced = (title, options) => {
        watchRegistry();
        const tag = String(options?.tag ?? "");
        const bannerKey = options?.data?.notificationBannerKey;
        const key = tag ? "tag:" + tag
          : typeof bannerKey === "string" ? "banner:" + bannerKey : "n:" + (++noticeSerial);
        const banner = typeof bannerKey === "string" ? banners.get(bannerKey) : null;
        const record = {
          title: String(title ?? ""),
          body: String(options?.body ?? ""),
          tag,
          data: options?.data ?? null,
          __bannerKey: typeof bannerKey === "string" ? bannerKey : null,
          __banner: banner,
          __listeners: {},
          onclick: null,
          close() {
            if (notices.get(key) !== record) return;
            notices.delete(key);
            call("retract_notice", { key });
          },
        };
        remember(key, record);
        announce(title, options, key, Boolean(replyableChat(banner)), banner);
        return Promise.resolve();
      };
      replaced.__whara = true;
      worker.prototype.showNotification = replaced;
    }
    // WhatsApp closes a service-worker notification (e.g. after the chat is
    // read) by listing them with getNotifications({tag}) and calling close().
    if (worker?.prototype && !worker.prototype.getNotifications?.__whara) {
      const listed = (filter) => {
        const tag = filter?.tag != null ? String(filter.tag) : null;
        return Promise.resolve([...notices.values()].filter((notice) =>
          notice.__bannerKey !== undefined && (tag === null || notice.tag === tag)));
      };
      listed.__whara = true;
      worker.prototype.getNotifications = listed;
    }
  };

  installNotice();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", installNotice, { once: true });
  }

  const memory = { enabled: false, pinned: false, badge: -1 };
  let sheet = null;
  let ticker = 0;

  // Responsive/layout DOM injection is intentionally disabled. WhatsApp native layout remains untouched.

  const mountSheet = () => {
    if (sheet?.isConnected) return;
    sheet = document.createElement("style");
    sheet.textContent =
      "html.veiled #app{filter:blur(16px) saturate(.9);transition:filter .16s ease}";
    (document.head ?? document.documentElement).append(sheet);
  };

  /** Blur only while the window is in the background, unless pinned. */
  const veiledNow = () =>
    memory.enabled && (memory.pinned || !document.hasFocus());

  const paintVeil = () => {
    mountSheet();
    document.documentElement.classList.toggle("veiled", veiledNow());
  };

  // The unread total from the title, or null when the title is something
  // else: during an incoming call WhatsApp flashes the title with call text,
  // which must not read as "0 unread".
  const readBadge = () => {
    const label = (document.title ?? "").trim();
    const bracketed = label.match(/\((\d+)\)/);
    if (bracketed) return Number(bracketed[1]) || 0;
    if (/^[•*]/.test(label)) return 1;
    return /^whatsapp$/i.test(label) ? 0 : null;
  };

  let candidate = null;
  const trackBadge = () => {
    if (ticker) return;
    ticker = setInterval(() => {
      const seen = readBadge();
      if (seen === null || seen === memory.badge) {
        candidate = null;
        return;
      }
      // Report a new total only once it holds for two readings in a row.
      if (candidate !== seen) {
        candidate = seen;
        return;
      }
      candidate = null;
      memory.badge = seen;
      call("report_unread", { total: seen });
    }, 1000);
  };

  globalThis.__whara = {
    setBlur(next) {
      memory.enabled = Boolean(next);
      if (!memory.enabled) memory.pinned = false;
      paintVeil();
      return memory.enabled;
    },
    async toggleBlur() {
      memory.enabled = !memory.enabled;
      memory.pinned = false;
      paintVeil();
      // Keep the stored preference in sync with the shortcut / menu.
      await call("store_config", { patch: { privacyBlur: memory.enabled } });
      return memory.enabled;
    },
    blurred() {
      return veiledNow();
    },
  };

  addEventListener("focus", paintVeil, true);
  addEventListener("blur", paintVeil, true);
  document.addEventListener("visibilitychange", paintVeil);

  addEventListener(
    "keydown",
    (press) => {
      if (!press.metaKey || !press.shiftKey) return;
      if (String(press.key).toLowerCase() !== "b") return;
      press.preventDefault();
      globalThis.__whara.toggleBlur();
    },
    true,
  );

  const start = async () => {
    mountSheet();
    trackBadge();
    const stored = await call("read_config");
    if (!stored) return;
    if (typeof stored.privacyBlur === "boolean") {
      memory.enabled = stored.privacyBlur;
      paintVeil();
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();