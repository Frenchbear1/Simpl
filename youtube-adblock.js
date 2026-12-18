// Simpl: YouTube video ad blocking, in layers.
//
// Runs in YouTube's own page (MAIN world) at document_start, before any of
// YouTube's scripts. Each layer covers a way the others can fail:
//
//   1. Strip    YouTube's player only plays the ads it is told about (the
//               adPlacements / adSlots lists in each player response). They are
//               removed wherever a player response arrives: the first response
//               in the page, fetch, XHR, JSON.parse, Response.json/text, and the
//               same functions inside same-origin iframes (a known way to get
//               around patched functions). Shorts ads are removed from the feed
//               and YouTube's "ad blockers are not allowed" dialog from the data.
//   2. Stealth  The patched functions report themselves as native code, and are
//               put back if anything replaces them.
//   3. Network  (adblock-background.js) YouTube's ad requests are blocked.
//   4. Detect   If an ad still starts (for example one stitched into the video
//               stream), it is recognised by several independent signals:
//               player classes, the player's ad state, its stats, ad UI in the
//               player.
//   5. Skip     Skip button, jump to the end of the ad, jump past stitched ads.
//               content.js mutes it and hides it behind a "Skipping ad" cover.
//   6. Recover  An ad still showing after a few seconds reloads the video at
//               the point it had reached, without the ad.
//
// content.js leaves `simpl_youtube_ads_off` in YouTube's localStorage when ad
// blocking is off for YouTube; this file reads it synchronously at start.

(() => {
  "use strict";

  if (globalThis.__SIMPL_YOUTUBE_ADBLOCK__) {
    return;
  }

  const ADS_OFF_FLAG = "simpl_youtube_ads_off";
  const STATE_EVENT = "simpl-youtube-strict-ads-state";

  let enabled = true;
  try {
    enabled = localStorage.getItem(ADS_OFF_FLAG) !== "1";
  } catch {
    // Storage can be blocked; keep blocking on.
  }
  // `strictAdsEnabled` from content.js arrives later; until then trust the flag.
  let skippingEnabled = enabled;

  const stats = { stripped: 0, shortsRemoved: 0, skipped: 0, stitchedSkipped: 0, reloads: 0, dialogs: 0, repatched: 0 };

  // ------------------------------------------------------------------ Strip

  const AD_KEYS = ["adPlacements", "adSlots"];
  const DIALOG_KEYS = ["enforcementMessageViewModel"];
  const AD_TEXT = /"(?:adPlacements|adSlots|playerAds|adClientParams|enforcementMessageViewModel)"/;
  const AD_URL = /\/youtubei\/v1\/(?:player|get_watch|next|reel\/reel_watch_sequence|reel\/reel_item_watch|navigation\/resolve_url)\b|\/(?:watch|playlist)\?|\/shorts\//;
  const MAX_DEPTH = 8;
  const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

  const isShortsAdEntry = (entry) => Boolean(
    entry?.command?.reelWatchEndpoint?.adClientParams?.isAd ||
    entry?.reelWatchEndpoint?.adClientParams?.isAd
  );

  // Removes ad lists (and the anti-blocker dialog) from a parsed response and
  // from responses nested inside it. Returns true when something was removed.
  const pruneAds = (value, depth = 0) => {
    if (!value || typeof value !== "object" || depth > MAX_DEPTH) {
      return false;
    }
    let changed = false;
    if (Array.isArray(value)) {
      for (let index = value.length - 1; index >= 0; index -= 1) {
        if (isShortsAdEntry(value[index])) {
          value.splice(index, 1);
          stats.shortsRemoved += 1;
          changed = true;
        } else if (pruneAds(value[index], depth + 1)) {
          changed = true;
        }
      }
      return changed;
    }
    let removedAds = false;
    for (const key of AD_KEYS) {
      if (hasOwn(value, key)) {
        delete value[key];
        removedAds = true;
      }
    }
    if (removedAds) {
      // playerAds only lives next to the lists above; drop it with them.
      if (hasOwn(value, "playerAds")) {
        delete value.playerAds;
      }
      stats.stripped += 1;
      changed = true;
    }
    for (const key of DIALOG_KEYS) {
      if (hasOwn(value, key)) {
        delete value[key];
        stats.dialogs += 1;
        changed = true;
      }
    }
    for (const key of Object.keys(value)) {
      const child = value[key];
      if (child && typeof child === "object" && pruneAds(child, depth + 1)) {
        changed = true;
      }
    }
    return changed;
  };

  const safePrune = (value) => {
    try {
      return pruneAds(value);
    } catch {
      return false;
    }
  };

  // Captured before anything else on the page runs.
  const nativeJsonParse = JSON.parse;
  const nativeStringify = JSON.stringify;

  // Rewrites a response body. JSON is pruned properly; bodies that do not parse
  // (partial or prefixed) have the ad keys renamed, which the player ignores.
  const stripAdsFromText = (text) => {
    if (!enabled || typeof text !== "string" || !AD_TEXT.test(text)) {
      return text;
    }
    const prefix = /^\)\]\}'\s*/.exec(text)?.[0] || "";
    try {
      const data = nativeJsonParse(text.slice(prefix.length));
      return pruneAds(data) ? prefix + nativeStringify(data) : text;
    } catch {
      const renamed = text
        .replace(/"adPlacements"\s*:/g, "\"simplNoAds1\":")
        .replace(/"adSlots"\s*:/g, "\"simplNoAds2\":")
        .replace(/"enforcementMessageViewModel"\s*:/g, "\"simplNoDialog\":");
      if (renamed !== text) {
        stats.stripped += 1;
      }
      return renamed;
    }
  };

  const requestUrl = (input) => {
    try {
      if (typeof input === "string") return input;
      if (input && typeof input.href === "string") return input.href;
      if (input && typeof input.url === "string") return input.url;
    } catch {
      // Fall through.
    }
    return "";
  };

  // ---------------------------------------------------------------- Stealth

  const disguised = new WeakMap();
  const disguise = (fn, name) => {
    disguised.set(fn, `function ${name}() { [native code] }`);
    return fn;
  };

  // ------------------------------------------------- Patches, for any window

  const realms = new Map(); // window -> { fetch, parse, ... } as installed

  const fortify = (win) => {
    let realm;
    try {
      if (!win || win.__simplYoutubeFortified === true && realms.has(win)) {
        return;
      }
      realm = { win };
      // Function.prototype.toString: hides every disguised function.
      const fnProto = win.Function.prototype;
      const nativeToString = fnProto.toString;
      const toString = disguise(function toString() {
        if (disguised.has(this)) {
          return disguised.get(this);
        }
        return nativeToString.apply(this, arguments);
      }, "toString");
      fnProto.toString = toString;
      realm.toString = toString;

      // JSON.parse
      const nativeParse = win.JSON.parse;
      const patchedParse = disguise(function parse(text) {
        const result = nativeParse.apply(this, arguments);
        if (enabled && typeof text === "string" && text.length > 40 && AD_TEXT.test(text)) {
          safePrune(result);
        }
        return result;
      }, "parse");
      win.JSON.parse = patchedParse;
      realm.parse = patchedParse;

      // Response.prototype.json / text
      const ResponseProto = win.Response?.prototype;
      const nativeText = ResponseProto?.text;
      if (ResponseProto) {
        const nativeJson = ResponseProto.json;
        ResponseProto.json = disguise(function json() {
          return nativeJson.apply(this, arguments).then((data) => {
            if (enabled && AD_URL.test(this.url || "")) {
              safePrune(data);
            }
            return data;
          });
        }, "json");
        ResponseProto.text = disguise(function text() {
          return nativeText.apply(this, arguments).then((body) => (
            AD_URL.test(this.url || "") ? stripAdsFromText(body) : body
          ));
        }, "text");
      }

      // fetch
      const nativeFetch = win.fetch;
      if (typeof nativeFetch === "function") {
        const patchedFetch = disguise(function fetch(input) {
          const pending = nativeFetch.apply(this, arguments);
          if (!enabled || !AD_URL.test(requestUrl(input))) {
            return pending;
          }
          return pending.then(async (response) => {
            try {
              if (!response || response.type === "opaque" || response.bodyUsed || !nativeText) {
                return response;
              }
              const body = await nativeText.call(response.clone());
              const cleaned = stripAdsFromText(body);
              if (cleaned === body) {
                return response;
              }
              const replacement = new win.Response(cleaned, {
                status: response.status,
                statusText: response.statusText,
                headers: response.headers
              });
              Object.defineProperties(replacement, {
                url: { value: response.url },
                type: { value: response.type },
                redirected: { value: response.redirected }
              });
              return replacement;
            } catch {
              return response;
            }
          });
        }, "fetch");
        win.fetch = patchedFetch;
        realm.fetch = patchedFetch;
      }

      // XMLHttpRequest
      const xhrProto = win.XMLHttpRequest?.prototype;
      if (xhrProto) {
        const urls = new WeakMap();
        const cache = new WeakMap();
        const nativeOpen = xhrProto.open;
        xhrProto.open = disguise(function open(method, url) {
          try {
            urls.set(this, String(url || ""));
            cache.delete(this);
          } catch {
            // The request still opens normally.
          }
          return nativeOpen.apply(this, arguments);
        }, "open");
        const cleanText = (xhr, raw) => {
          if (!enabled || xhr.readyState !== 4 || typeof raw !== "string" || !AD_URL.test(urls.get(xhr) || "")) {
            return raw;
          }
          const cached = cache.get(xhr);
          if (cached && cached.raw === raw) {
            return cached.cleaned;
          }
          const cleaned = stripAdsFromText(raw);
          cache.set(xhr, { raw, cleaned });
          return cleaned;
        };
        const textDescriptor = Object.getOwnPropertyDescriptor(xhrProto, "responseText");
        if (textDescriptor?.get) {
          Object.defineProperty(xhrProto, "responseText", {
            ...textDescriptor,
            get: disguise(function responseText() {
              return cleanText(this, textDescriptor.get.call(this));
            }, "get responseText")
          });
        }
        const responseDescriptor = Object.getOwnPropertyDescriptor(xhrProto, "response");
        if (responseDescriptor?.get) {
          Object.defineProperty(xhrProto, "response", {
            ...responseDescriptor,
            get: disguise(function response() {
              const raw = responseDescriptor.get.call(this);
              if (typeof raw === "string") {
                return cleanText(this, raw);
              }
              if (enabled && raw && typeof raw === "object" && this.readyState === 4 &&
                  AD_URL.test(urls.get(this) || "")) {
                safePrune(raw);
              }
              return raw;
            }, "get response")
          });
        }
      }

      // Same-origin iframes are new windows with clean copies of everything
      // above; patch each one the moment the page reaches into it.
      const frameProto = win.HTMLIFrameElement?.prototype;
      const windowDescriptor = frameProto && Object.getOwnPropertyDescriptor(frameProto, "contentWindow");
      if (windowDescriptor?.get) {
        Object.defineProperty(frameProto, "contentWindow", {
          ...windowDescriptor,
          get: disguise(function contentWindow() {
            const child = windowDescriptor.get.call(this);
            fortifyChild(child);
            return child;
          }, "get contentWindow")
        });
      }
      const documentDescriptor = frameProto && Object.getOwnPropertyDescriptor(frameProto, "contentDocument");
      if (documentDescriptor?.get) {
        Object.defineProperty(frameProto, "contentDocument", {
          ...documentDescriptor,
          get: disguise(function contentDocument() {
            const doc = documentDescriptor.get.call(this);
            fortifyChild(doc?.defaultView);
            return doc;
          }, "get contentDocument")
        });
      }

      Object.defineProperty(win, "__simplYoutubeFortified", { value: true, configurable: true });
      realms.set(win, realm);
    } catch {
      // A realm we cannot patch (cross-origin or frozen) is left alone.
    }
  };

  const fortifyChild = (child) => {
    try {
      // Throws for cross-origin frames, which cannot reach YouTube's data.
      if (child && child !== window && child.JSON && !realms.has(child)) {
        fortify(child);
      }
    } catch {
      // Cross-origin.
    }
  };

  // Puts patches back if the page swapped any of them out.
  const checkPatches = () => {
    for (const [win, realm] of realms) {
      try {
        if (win.closed) {
          realms.delete(win);
          continue;
        }
        let tampered = false;
        if (realm.fetch && win.fetch !== realm.fetch) tampered = true;
        if (realm.parse && win.JSON.parse !== realm.parse) tampered = true;
        if (realm.toString && win.Function.prototype.toString !== realm.toString) tampered = true;
        if (tampered) {
          realms.delete(win);
          delete win.__simplYoutubeFortified;
          fortify(win);
          stats.repatched += 1;
        }
      } catch {
        realms.delete(win);
      }
    }
  };

  fortify(window);

  // Frames added to the page are patched as soon as they appear, too.
  const watchFrames = () => {
    try {
      new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          for (const node of mutation.addedNodes) {
            if (node.nodeType !== 1) continue;
            const frames = node.localName === "iframe" ? [node] : node.querySelectorAll?.("iframe") || [];
            for (const frame of frames) {
              fortifyChild(frame.contentWindow);
            }
          }
        }
      }).observe(document.documentElement || document, { childList: true, subtree: true });
    } catch {
      // The contentWindow hook still covers frames.
    }
  };
  watchFrames();

  // The first player response is in the page as `var ytInitialPlayerResponse`;
  // a setter on window sees it before the player does.
  const trapGlobal = (name) => {
    try {
      const existing = Object.getOwnPropertyDescriptor(window, name);
      if (existing && !existing.configurable) {
        return;
      }
      let stored = existing ? existing.value : undefined;
      if (enabled && stored) safePrune(stored);
      Object.defineProperty(window, name, {
        configurable: true,
        enumerable: true,
        get: () => stored,
        set: (value) => {
          if (enabled && value && typeof value === "object") {
            safePrune(value);
          }
          stored = value;
        }
      });
    } catch {
      // Skip globals the page made read-only.
    }
  };
  trapGlobal("ytInitialPlayerResponse");
  trapGlobal("playerResponse");

  // ---------------------------------------------- Detect, skip and recover

  const SKIP_SELECTOR = [
    "button.ytp-skip-ad-button",
    "button.ytp-ad-skip-button",
    "button.ytp-ad-skip-button-modern",
    ".ytp-ad-skip-button-slot button",
    ".ytp-ad-skip-button-container button"
  ].join(",");
  const AD_UI_SELECTOR = [
    ".ytp-ad-player-overlay",
    ".ytp-ad-player-overlay-layout",
    ".ytp-ad-preview-container",
    ".ytp-ad-badge",
    ".ytp-ad-simple-ad-badge",
    ".ytp-ad-text",
    ".ytp-ad-duration-remaining"
  ].join(",");
  const RECOVER_AFTER_MS = 3500;
  const MAX_RELOADS_PER_VIDEO = 2;

  const call = (fn, fallback) => {
    try {
      return fn();
    } catch {
      return fallback;
    }
  };

  const visible = (element) => Boolean(element && element.getClientRects().length && getComputedStyle(element).display !== "none");

  // Each signal on its own is enough; YouTube rarely changes all of them at once.
  const detectAd = (player) => {
    const signals = [];
    if (player.classList.contains("ad-showing")) signals.push("class");
    if (player.classList.contains("ad-interrupting")) signals.push("interrupting");
    if (call(() => player.getAdState?.(), -1) === 1) signals.push("adState");
    const debug = String(call(() => player.getStatsForNerds?.()?.debug_info, "") || "");
    if (debug.startsWith("SSAP, AD")) signals.push("stitched");
    const ui = player.querySelector(AD_UI_SELECTOR);
    if (ui && visible(ui)) signals.push("adUi");
    return signals;
  };

  const urlVideoId = () => {
    try {
      const url = new URL(location.href);
      if (url.pathname === "/watch") return url.searchParams.get("v");
      const match = /^\/(?:live|embed)\/([\w-]{6,})/.exec(url.pathname);
      return match ? match[1] : null;
    } catch {
      return null;
    }
  };

  const watch = {
    videoId: null,
    contentTime: 0,
    adSince: 0,
    reloads: 0,
    lastSeekAt: 0
  };

  const clickSkip = (player) => {
    let clicked = false;
    for (const button of player.querySelectorAll(SKIP_SELECTOR)) {
      if (visible(button) && !button.disabled) {
        call(() => button.click());
        clicked = true;
      }
    }
    return clicked;
  };

  const skipAd = (player, signals) => {
    const now = Date.now();
    if (clickSkip(player)) {
      stats.skipped += 1;
    }
    if (now - watch.lastSeekAt < 400) {
      return;
    }
    watch.lastSeekAt = now;
    if (signals.includes("stitched")) {
      // The ad is part of the stream: move the player to the end of the ad.
      const progress = call(() => player.getProgressState?.(), null);
      if (progress && progress.duration > 0) {
        call(() => player.seekTo?.(progress.duration));
        stats.stitchedSkipped += 1;
      }
      return;
    }
    // A separate ad clip: jump it to its end. Short clips only, so a misread
    // signal can never skip through the real video.
    const video = player.querySelector("video");
    if (video && Number.isFinite(video.duration) && video.duration > 0 && video.duration < 240 &&
        video.currentTime < video.duration - 0.25) {
      call(() => {
        video.muted = true;
        video.currentTime = video.duration - 0.1;
      });
    }
  };

  const recover = (player) => {
    const videoId = urlVideoId();
    if (!videoId || watch.reloads >= MAX_RELOADS_PER_VIDEO || typeof player.loadVideoById !== "function") {
      return;
    }
    watch.reloads += 1;
    stats.reloads += 1;
    watch.adSince = 0;
    // Reload without the ad (layer 1 strips it from the new response).
    const live = call(() => player.getVideoData?.()?.isLive, false) === true;
    call(() => player.loadVideoById(live ? { videoId } : { videoId, startSeconds: Math.max(0, watch.contentTime - 1) }));
  };

  const dismissDialog = () => {
    const message = document.querySelector("ytd-enforcement-message-view-model");
    if (!message) {
      return;
    }
    (message.closest("tp-yt-paper-dialog") || message).remove();
    document.querySelector("tp-yt-iron-overlay-backdrop.opened")?.remove();
    stats.dialogs += 1;
    const player = document.getElementById("movie_player");
    if (call(() => player?.getPlayerState?.(), -1) === 2) {
      call(() => player.playVideo());
    }
  };

  const tick = () => {
    checkPatches();
    if (!skippingEnabled) {
      return;
    }
    dismissDialog();
    const player = document.getElementById("movie_player");
    if (!player || typeof player.classList === "undefined") {
      return;
    }
    const videoId = urlVideoId();
    if (videoId !== watch.videoId) {
      watch.videoId = videoId;
      watch.contentTime = 0;
      watch.reloads = 0;
      watch.adSince = 0;
    }
    const signals = detectAd(player);
    // Strong signals act alone; weaker ones (ad UI, "interrupting") must agree.
    const isAd = signals.some((signal) => signal === "class" || signal === "adState" || signal === "stitched") ||
      signals.length >= 2;
    if (!isAd) {
      watch.adSince = 0;
      const time = call(() => player.getCurrentTime?.(), 0);
      if (Number.isFinite(time) && time > 0) {
        watch.contentTime = time;
      }
      return;
    }
    const now = Date.now();
    if (!watch.adSince) {
      watch.adSince = now;
    }
    skipAd(player, signals);
    if (now - watch.adSince > RECOVER_AFTER_MS) {
      recover(player);
    }
  };

  setInterval(tick, 150);
  document.addEventListener("yt-navigate-finish", tick, true);

  document.addEventListener(STATE_EVENT, (event) => {
    skippingEnabled = event.detail === true;
    enabled = skippingEnabled;
  }, true);

  Object.defineProperty(globalThis, "__SIMPL_YOUTUBE_ADBLOCK__", {
    value: Object.freeze({
      prune: pruneAds,
      stripText: stripAdsFromText,
      stats,
      get enabled() {
        return enabled;
      }
    }),
    configurable: false
  });
})();
