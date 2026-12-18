(() => {
  "use strict";

  if (globalThis.__DH_CONTENT_SCRIPT_LOADED__) {
    return;
  }
  globalThis.__DH_CONTENT_SCRIPT_LOADED__ = true;

  const STORE_KEY = "dh_sites";
  const LOG_KEY = "dh_activity";
  const STRICT_ADS_KEY = "simpl_strict_ads_enabled";
  const YOUTUBE_ADS_KEY = "simpl_youtube_ad_filters_enabled";
  const PAUSED_SITES_KEY = "simpl_paused_sites";
  // Read by youtube-main.js at document_start, before storage can be reached.
  const YOUTUBE_ADS_OFF_FLAG = "simpl_youtube_ads_off";
  const UI_PREFS_KEY = "simpl_ui_prefs";
  const UI_PREF_DEFAULTS = {
    vanish: "smooth",
    accent: "blue",
    collapse: true,
    hints: true,
    logActivity: true,
    aiNames: true,
    miniStyle: "text"
  };
  const STYLE_ID = "dh-persisted-hidden-style";
  const YOUTUBE_AD_STYLE_ID = "simpl-youtube-ad-style";
  const UI_TAG = "dh-distraction-hider-ui";
  const MINI_TAG = "simpl-minibar";
  const MINI_OPEN_ATTR = "data-simpl-open";
  const LOG_LIMIT = 1000;
  const YOUTUBE_AD_SPEED = 20;
  const YOUTUBE_NATIVE_AD_SPEED = 16;
  const YOUTUBE_AD_CHECK_MS = 100;
  const YOUTUBE_AD_SEEK_MS = 500;
  const YOUTUBE_SKIP_EVENT = "simpl-youtube-skip-ad";
  const YOUTUBE_STRICT_ADS_EVENT = "simpl-youtube-strict-ads-state";
  const BLOCKED_PICKER_EVENTS = [
    "pointerdown",
    "pointerup",
    "mousedown",
    "mouseup",
    "touchstart",
    "touchend",
    "auxclick",
    "dblclick"
  ];
  const BLOCKED_UNDO_KEY_EVENTS = ["keypress", "keyup"];
  const WHEEL_LISTENER_OPTIONS = { capture: true, passive: false };

  const state = {
    pickerActive: false,
    hoverElement: null,
    hoverStack: [],
    hoverBase: null,
    hoverDeep: false,
    hoverIndex: 0,
    defaultHoverIndex: 0,
    preferredDepth: null,
    pointerX: null,
    pointerY: null,
    toolbarDrag: null,
    uiHost: null,
    ui: null,
    youtubeCompactTimer: null,
    youtubeCompactorObserver: null,
    youtubeAdAcceleratorTimer: null,
    youtubeAdMediaState: null,
    youtubeContentMediaState: null,
    youtubeAdLastSeekAt: 0,
    youtubeShortsSkipAt: 0,
    vanishingElements: new WeakSet(),
    undoStack: [],
    rules: [],
    pickMode: "hide",
    miniBars: new Map(),
    miniObserver: null,
    miniSyncTimer: null,
    nameCache: new WeakMap(),
    globalAdsEnabled: true,
    youtubeAdsEnabled: false,
    sitePaused: false,
    strictAdsEnabled: true,
    uiPrefs: { ...UI_PREF_DEFAULTS },
    extensionContextInvalidated: false
  };

  let extensionListenersRegistered = false;
  let extensionReinjectListenerRegistered = false;

  const siteKey = location.hostname;
  const siteOrigin = location.origin;

  if (!siteKey || !/^https?:$/.test(location.protocol)) {
    return;
  }

  const nowIso = () => new Date().toISOString();
  const randomId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  const isExtensionContextError = (error) =>
    /extension context invalidated/i.test(error?.message || String(error || ""));

  const markExtensionContextInvalidated = () => {
    if (state.extensionContextInvalidated) {
      return;
    }

    state.extensionContextInvalidated = true;
    state.pickerActive = false;
    state.hoverElement = null;
    state.hoverStack = [];
    state.hoverIndex = 0;
    state.defaultHoverIndex = 0;
    state.preferredDepth = null;
    state.pointerX = null;
    state.pointerY = null;
    cleanupToolbarDrag();
    stopYoutubeCompactor();
    stopYoutubeAdAccelerator();

    try {
      globalThis.__DH_CONTENT_SCRIPT_LOADED__ = false;
      document.documentElement.classList.remove("dh-picker-active");
      removePickerListeners();
      if (state.ui) {
        updateToolbar();
        updateHighlight();
      }
    } catch {
      // The stale content script is already losing access to its extension APIs.
    }

    try {
      if (extensionListenersRegistered) {
        chrome.runtime.onMessage.removeListener(onRuntimeMessage);
        chrome.storage.onChanged.removeListener(onStorageChanged);
        document.removeEventListener("contextmenu", onContextMenu, true);
      }
    } catch {
      // The listener bridge may already be gone.
    } finally {
      extensionListenersRegistered = false;
    }

    if (extensionReinjectListenerRegistered) {
      window.removeEventListener("simpl-extension-reinject", markExtensionContextInvalidated);
      extensionReinjectListenerRegistered = false;
    }
  };

  const handleExtensionApiError = (error) => {
    if (isExtensionContextError(error)) {
      markExtensionContextInvalidated();
    }
  };

  const handleAsyncError = (error) => {
    handleExtensionApiError(error);
  };

  const extensionContextIsValid = () => {
    if (state.extensionContextInvalidated) {
      return false;
    }

    try {
      const isValid = (
        typeof chrome !== "undefined" &&
        Boolean(chrome.runtime?.id)
      );

      if (!isValid) {
        markExtensionContextInvalidated();
      }

      return isValid;
    } catch (error) {
      handleExtensionApiError(error);
      return false;
    }
  };

  const getRuntimeLastError = () => {
    try {
      const error = chrome.runtime?.lastError;
      if (error) {
        handleExtensionApiError(error);
      }
      return error;
    } catch (error) {
      handleExtensionApiError(error);
      return error;
    }
  };

  const resolveOnce = (resolve, fallback, onTimeout) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        onTimeout?.();
        resolve(fallback);
      }
    }, 5000);

    return (value) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      resolve(value);
    };
  };

  const safeSendResponse = (sendResponse, value) => {
    try {
      sendResponse(value);
    } catch (error) {
      handleExtensionApiError(error);
    }
  };

  const respondWithStatus = (promise, sendResponse) => {
    promise
      .then((response) => safeSendResponse(sendResponse, response || getStatus()))
      .catch((error) => {
        handleAsyncError(error);
        safeSendResponse(sendResponse, getStatus());
      });
  };

  const resetPickerState = () => {
    state.pickerActive = false;
    state.hoverElement = null;
    state.hoverStack = [];
    state.hoverIndex = 0;
    state.defaultHoverIndex = 0;
    state.preferredDepth = null;
    state.pointerX = null;
    state.pointerY = null;
    cleanupToolbarDrag();
    document.documentElement.classList.remove("dh-picker-active");
    removePickerListeners();
    if (state.ui) {
      resetToolbarPosition();
      updateToolbar();
      updateHighlight();
    }
  };

  const storageAreaIsAvailable = () => {
    if (!extensionContextIsValid()) {
      return false;
    }

    try {
      return Boolean(chrome.storage?.local);
    } catch {
      markExtensionContextInvalidated();
      return false;
    }
  };

  const storageGet = (keys) =>
    new Promise((resolve) => {
      const finish = resolveOnce(resolve, {}, markExtensionContextInvalidated);
      if (!storageAreaIsAvailable()) {
        finish({});
        return;
      }

      try {
        chrome.storage.local.get(keys, (data) => {
          if (getRuntimeLastError()) {
            finish({});
            return;
          }

          finish(data || {});
        });
      } catch (error) {
        handleExtensionApiError(error);
        finish({});
      }
    });

  const storageSet = (value) =>
    new Promise((resolve) => {
      const finish = resolveOnce(resolve, false, markExtensionContextInvalidated);
      if (!storageAreaIsAvailable()) {
        finish(false);
        return;
      }

      try {
        chrome.storage.local.set(value, () => {
          finish(!getRuntimeLastError());
        });
      } catch (error) {
        handleExtensionApiError(error);
        finish(false);
      }
    });

  const setHistoryGuard = async (enabled) => {
    if (!extensionContextIsValid()) {
      return;
    }

    try {
      await chrome.runtime.sendMessage({
        type: "DH_SET_HISTORY_GUARD",
        enabled: Boolean(enabled)
      });
    } catch (error) {
      handleExtensionApiError(error);
      // Some restricted pages cannot run the main-world guard; event blocking still applies.
    }
  };

  const cssEscape = (value) => {
    if (window.CSS && typeof window.CSS.escape === "function") {
      return window.CSS.escape(value);
    }

    return String(value).replace(/[^a-zA-Z0-9_-]/g, "\\$&");
  };

  const selectorMatches = (selector) => {
    try {
      return Array.from(document.querySelectorAll(selector));
    } catch {
      return [];
    }
  };

  const isUiElement = (element) =>
    Boolean(
      element &&
      (
        element === state.uiHost ||
        element.closest?.(UI_TAG) ||
        element.closest?.(MINI_TAG) ||
        element.closest?.("[data-dh-vanish-clone='true']")
      )
    );

  const isSelectableElement = (element) => {
    if (!element || element.nodeType !== Node.ELEMENT_NODE || isUiElement(element)) {
      return false;
    }

    const tag = element.localName;
    if (!tag || ["html", "body", "head", "script", "style", "link", "meta", "title"].includes(tag)) {
      return false;
    }

    const rect = element.getBoundingClientRect();
    return rect.width > 2 && rect.height > 2;
  };

  const rectContainsPoint = (rect, x, y) =>
    x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;

  const addElementAndParents = (stack, seen, element) => {
    let current = element;

    while (current && current.nodeType === Node.ELEMENT_NODE) {
      if (isSelectableElement(current) && !seen.has(current)) {
        seen.add(current);
        stack.push(current);
      }

      if (current.localName === "body") {
        break;
      }

      current = current.parentElement;
    }
  };

  // Measures each element once, then sorts smallest first (inner before outer).
  const sortByArea = (elements) => {
    const areas = new Map();
    for (const element of elements) {
      const rect = element.getBoundingClientRect();
      areas.set(element, rect.width * rect.height);
    }
    return elements.sort((a, b) => {
      const areaDelta = areas.get(a) - areas.get(b);
      if (areaDelta !== 0) {
        return areaDelta;
      }
      if (a !== b && a.contains(b)) {
        return 1;
      }
      if (a !== b && b.contains(a)) {
        return -1;
      }
      return 0;
    });
  };

  const collectDescendantsAtPoint = (root, x, y) => {
    const matches = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode: (node) => {
        if (!isSelectableElement(node)) {
          return NodeFilter.FILTER_SKIP;
        }

        const rect = node.getBoundingClientRect();
        return rectContainsPoint(rect, x, y)
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP;
      }
    });

    let node = walker.nextNode();
    while (node) {
      matches.push(node);
      if (matches.length >= 40) {
        break;
      }
      node = walker.nextNode();
    }

    return sortByArea(matches);
  };

  const collectVisualDescendants = (root) => {
    if (!root?.querySelectorAll) {
      return [];
    }

    const selector = [
      "img",
      "iframe",
      "video",
      "canvas",
      "svg",
      "object",
      "embed",
      "picture",
      "[role='img']",
      "[id*='promo' i]",
      "[id*='banner' i]",
      "[id*='advert' i]",
      "[id*='ad_' i]",
      "[id*='ad-' i]",
      "[class*='promo' i]",
      "[class*='banner' i]",
      "[class*='advert' i]",
      "[class*='ad_' i]",
      "[class*='ad-' i]"
    ].join(",");

    return sortByArea(Array.from(root.querySelectorAll(selector)).filter(isSelectableElement)).slice(0, 60);
  };

  // The quick stack (what's under the pointer plus its parents) is enough to
  // highlight while the mouse moves. The deep stack, which also searches
  // inside elements for smaller targets, is only built when the user asks for
  // Smaller/Larger, because walking subtrees on every mouse move made the
  // picker lag on big pages.
  const collectElementStack = (element, x = state.pointerX, y = state.pointerY, deep = false) => {
    const stack = [];
    const seen = new Set();
    const pointIsKnown = Number.isFinite(x) && Number.isFinite(y);

    if (pointIsKnown) {
      const pointElements = document.elementsFromPoint(x, y);
      for (const pointElement of pointElements) {
        if (isUiElement(pointElement)) {
          continue;
        }
        addElementAndParents(stack, seen, pointElement);
      }

      if (!deep) {
        addElementAndParents(stack, seen, element);
        return sortByArea(stack);
      }

      for (const pointElement of pointElements.slice(0, 5)) {
        if (!pointElement || isUiElement(pointElement)) {
          continue;
        }

        for (const descendant of collectDescendantsAtPoint(pointElement, x, y)) {
          addElementAndParents(stack, seen, descendant);
        }

        for (const descendant of collectVisualDescendants(pointElement)) {
          addElementAndParents(stack, seen, descendant);
        }
      }
    }

    addElementAndParents(stack, seen, element);
    if (deep) {
      for (const descendant of collectVisualDescendants(element)) {
        addElementAndParents(stack, seen, descendant);
      }
    }

    return sortByArea(stack);
  };

  const resolveRemovalTarget = (element) => element;

  const selectedDepthLabel = () => {
    if (!state.hoverStack.length) {
      return "";
    }

    return `${state.hoverIndex + 1}/${state.hoverStack.length}`;
  };

  const cleanClassNames = (element, limit = 4) =>
    Array.from(element.classList || [])
      .filter((name) => name && name.length <= 48 && !/^dh-/.test(name))
      .filter((name) => !/^\d/.test(name))
      .slice(0, limit);

  const quoteAttr = (value) => String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');

  const isUniqueForElement = (selector, element) => {
    const matches = selectorMatches(selector);
    return matches.length === 1 && matches[0] === element;
  };

  const nthOfType = (element) => {
    let index = 1;
    let sibling = element.previousElementSibling;
    while (sibling) {
      if (sibling.localName === element.localName) {
        index += 1;
      }
      sibling = sibling.previousElementSibling;
    }
    return `${element.localName}:nth-of-type(${index})`;
  };

  const selectorPart = (element, includeNth = false) => {
    const tag = element.localName;
    if (element.id) {
      return `${tag}#${cssEscape(element.id)}`;
    }

    const classes = cleanClassNames(element, 2);
    const classPart = classes.length ? `.${classes.map(cssEscape).join(".")}` : "";
    return `${tag}${classPart}${includeNth ? `:nth-of-type(${nthOfTypeIndex(element)})` : ""}`;
  };

  const nthOfTypeIndex = (element) => {
    let index = 1;
    for (let sibling = element.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (sibling.localName === element.localName) {
        index += 1;
      }
    }
    return index;
  };

  const buildSelector = (element) => {
    const tag = element.localName;

    if (element.id) {
      const byId = `#${cssEscape(element.id)}`;
      if (isUniqueForElement(byId, element)) {
        return byId;
      }
    }

    const usefulAttributes = [
      "data-testid",
      "data-test-id",
      "data-cy",
      "data-ad-slot",
      "data-ad-client",
      "aria-label",
      "role"
    ];

    for (const attr of usefulAttributes) {
      const value = element.getAttribute(attr);
      if (value && value.length <= 80) {
        const selector = `${tag}[${attr}="${quoteAttr(value)}"]`;
        const matches = selectorMatches(selector);
        if (matches.length > 0 && matches.length <= 8 && matches.includes(element)) {
          return selector;
        }
      }
    }

    const classes = cleanClassNames(element, 4);
    if (classes.length) {
      const byClass = `${tag}.${classes.map(cssEscape).join(".")}`;
      const matches = selectorMatches(byClass);
      if (matches.length > 0 && matches.length <= 8 && matches.includes(element)) {
        return byClass;
      }
    }

    const path = [];
    let current = element;
    let depth = 0;

    while (current && current.nodeType === Node.ELEMENT_NODE && current.localName !== "html" && depth < 7) {
      if (current.id) {
        path.unshift(`${current.localName}#${cssEscape(current.id)}`);
        break;
      }

      const classesForPath = cleanClassNames(current, 2);
      let part = current.localName;
      if (classesForPath.length) {
        part += `.${classesForPath.map(cssEscape).join(".")}`;
      }

      const parent = current.parentElement;
      if (parent) {
        const similar = Array.from(parent.children).filter((child) => child.localName === current.localName);
        if (similar.length > 1) {
          part += `:nth-of-type(${nthOfTypeIndex(current)})`;
        }
      }

      path.unshift(part);
      const selector = path.join(" > ");
      if (isUniqueForElement(selector, element)) {
        return selector;
      }

      current = current.parentElement;
      depth += 1;
    }

    return path.join(" > ") || nthOfType(element);
  };

  const ensurePersistedStyle = () => {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      style.type = "text/css";
      document.documentElement.appendChild(style);
    }
    return style;
  };

  const applyRules = (rules = state.rules) => {
    state.rules = Array.isArray(rules) ? rules : [];
    const cssRules = state.rules
      .filter((rule) => rule.enabled !== false && rule.selector)
      .map((rule) => {
        const selector = sanitizeSelector(rule.selector);
        if (!selector) {
          return "";
        }
        // Minimized elements stay hidden by CSS (no flash on load); the small
        // "Expand" bar in front of each one toggles the open attribute.
        return rule.mode === "minimize"
          ? `:is(${selector}):not([${MINI_OPEN_ATTR}]) { display: none !important; }`
          : `${selector} { display: none !important; }`;
      })
      .filter(Boolean);

    const style = ensurePersistedStyle();
    style.textContent = cssRules.join("\n");
    syncMinimizedBars();
    updateToolbar();
  };

  // ---------------------------------------------------------------- minimized elements

  const minimizeRules = () =>
    state.rules.filter((rule) => rule.enabled !== false && rule.mode === "minimize" && sanitizeSelector(rule.selector));

  // Three looks for a minimized element, picked in Settings → Appearance:
  // "text" (default) is just its name in small muted text, "icon" is one small
  // icon with the name as a tooltip, and "bar" is a full-width dashed bar.
  const MINI_STYLES = ["text", "icon", "bar"];
  const MINI_STYLE = `
    :host { all: initial; display: block; box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
    button { all: unset; box-sizing: border-box; cursor: pointer; animation: in 160ms ease; }
    button:focus-visible { outline: 2px solid #38a3d1; outline-offset: 2px; border-radius: 4px; }
    svg { flex: none; }
    .ic-open { display: none; }
    :host([open]) .ic-closed { display: none; }
    :host([open]) .ic-open { display: block; }

    /* text */
    :host([data-style="text"]) { margin: 4px 0; }
    :host([data-style="text"]) button { display: inline-flex; align-items: baseline; gap: 6px; max-width: 100%; color: #6b7280; font-size: 12.5px; line-height: 1.4; }
    :host([data-style="text"]) button:hover .name { text-decoration: underline; text-underline-offset: 2px; color: #374151; }
    :host([data-style="text"]) svg, :host([data-style="text"]) .verb { display: none !important; }
    :host([data-style="text"]) .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    :host([data-style="text"]) .hint { flex: none; opacity: .7; font-size: 11.5px; }

    /* icon */
    :host([data-style="icon"]) { margin: 2px 0; }
    :host([data-style="icon"]) button { display: inline-grid; place-items: center; width: 22px; height: 22px; border-radius: 6px; color: #9ca3af; }
    :host([data-style="icon"]) button:hover { color: #374151; background: rgba(120, 130, 145, .14); }
    :host([data-style="icon"]) svg { width: 15px; height: 15px; }
    :host([data-style="icon"]) .verb, :host([data-style="icon"]) .name, :host([data-style="icon"]) .hint { display: none; }

    /* bar */
    :host([data-style="bar"]) { margin: 6px 0; }
    :host([data-style="bar"]) button {
      display: flex; align-items: center; gap: 8px; width: 100%; min-height: 34px; padding: 7px 12px;
      border: 1px dashed rgba(120, 130, 145, .55); border-radius: 10px; background: rgba(120, 130, 145, .08);
      color: #4b5563; font-size: 13px; line-height: 1.3;
    }
    :host([data-style="bar"]) button:hover { background: rgba(56, 163, 209, .12); border-color: rgba(56, 163, 209, .7); color: #1f2937; }
    :host([data-style="bar"]) svg { width: 14px; height: 14px; }
    :host([data-style="bar"]) .verb { flex: none; font-weight: 700; }
    :host([data-style="bar"]) .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    :host([data-style="bar"]) .hint { display: none; }

    @media (prefers-color-scheme: dark) {
      :host([data-style="text"]) button { color: #9ca3af; }
      :host([data-style="text"]) button:hover .name { color: #e5e7eb; }
      :host([data-style="icon"]) button:hover { color: #e5e7eb; }
      :host([data-style="bar"]) button { color: #cbd5e1; background: rgba(148, 163, 184, .12); border-color: rgba(148, 163, 184, .45); }
      :host([data-style="bar"]) button:hover { color: #f1f5f9; }
    }
    @keyframes in { from { opacity: 0; } }
  `;
  const MINI_ICONS = `<svg class="ic-closed" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c5 0 9 4.5 10 7a13 13 0 0 1-3 4.2M6.2 6.3A13 13 0 0 0 2 12c1 2.5 5 7 10 7a9.8 9.8 0 0 0 4.3-1"/></svg><svg class="ic-open" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`;
  const miniStyle = () => (MINI_STYLES.includes(state.uiPrefs?.miniStyle) ? state.uiPrefs.miniStyle : "text");

  // A rule that matches several elements (search results, feed cards) gets one
  // bar per element, so quote each element's own heading instead of the first one's.
  const miniLabel = (rule, target) => {
    const shown = globalThis.SimplNames?.display(rule);
    if (!shown) {
      return "hidden part";
    }
    if (target) {
      const own = nameElement(target).detail;
      return own ? `${shown.name} · “${own}”` : shown.name;
    }
    return shown.full;
  };

  const renderMiniBar = (bar, rule, open, target) => {
    bar.toggleAttribute("open", open);
    bar.setAttribute("data-style", miniStyle());
    const button = bar.shadowRoot.querySelector("button");
    const label = miniLabel(rule, target);
    button.setAttribute("aria-expanded", String(open));
    button.setAttribute("aria-label", `${open ? "Fold up" : "Show"} ${label}`);
    button.querySelector(".verb").textContent = open ? "Minimize" : "Expand";
    button.querySelector(".name").textContent = label;
    button.querySelector(".hint").textContent = open ? "· fold up" : "";
    button.title = open ? `Fold up: ${label}` : `Show: ${label}`;
  };

  const createMiniBar = (target, rule, multi) => {
    const bar = document.createElement(MINI_TAG);
    const shadow = bar.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>${MINI_STYLE}</style><button type="button">${MINI_ICONS}<span class="verb"></span><span class="name"></span><span class="hint"></span></button>`;
    const record = { bar, target, ruleId: rule.id, multi };
    shadow.querySelector("button").addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const open = !target.hasAttribute(MINI_OPEN_ATTR);
      target.toggleAttribute(MINI_OPEN_ATTR, open);
      const current = state.rules.find((item) => item.id === record.ruleId) || rule;
      renderMiniBar(bar, current, open, record.multi ? target : null);
    });
    renderMiniBar(bar, rule, target.hasAttribute(MINI_OPEN_ATTR), multi ? target : null);
    return record;
  };

  const removeMiniBar = (target) => {
    const record = state.miniBars.get(target);
    if (record) {
      record.bar.remove();
      state.miniBars.delete(target);
    }
    target.removeAttribute?.(MINI_OPEN_ATTR);
  };

  const syncMinimizedBars = () => {
    clearTimeout(state.miniSyncTimer);
    state.miniSyncTimer = null;
    const rules = minimizeRules();
    const wanted = new Map();

    for (const rule of rules) {
      const matches = selectorMatches(rule.selector);
      for (const target of matches) {
        if (!wanted.has(target) && !isUiElement(target) && target.parentNode) {
          wanted.set(target, { rule, multi: matches.length > 1 });
        }
      }
    }

    for (const [target, record] of state.miniBars) {
      const entry = wanted.get(target);
      if (!entry || !target.isConnected || record.ruleId !== entry.rule.id) {
        removeMiniBar(target);
      }
    }

    for (const [target, { rule, multi }] of wanted) {
      let record = state.miniBars.get(target);
      if (!record) {
        record = createMiniBar(target, rule, multi);
        state.miniBars.set(target, record);
      } else {
        record.multi = multi;
        renderMiniBar(record.bar, rule, target.hasAttribute(MINI_OPEN_ATTR), multi ? target : null);
      }
      if (target.previousSibling !== record.bar) {
        target.before(record.bar);
      }
    }

    watchForMinimizedElements(rules.length > 0);
  };

  // Pages that load content later (infinite feeds, SPAs) need new bars. The
  // observer only exists while this site has minimize rules, and coalesces
  // bursts of DOM changes into one pass at most every 400 ms.
  const watchForMinimizedElements = (enabled) => {
    if (!enabled) {
      state.miniObserver?.disconnect();
      state.miniObserver = null;
      return;
    }
    if (state.miniObserver) {
      return;
    }
    state.miniObserver = new MutationObserver((records) => {
      if (state.miniSyncTimer) {
        return;
      }
      const relevant = records.some((record) =>
        [...record.addedNodes, ...record.removedNodes].some((node) => node.nodeType === 1 && node.localName !== MINI_TAG));
      if (relevant) {
        state.miniSyncTimer = setTimeout(syncMinimizedBars, 400);
      }
    });
    state.miniObserver.observe(document.documentElement, { childList: true, subtree: true });
  };

  const sanitizeSelector = (selector) => {
    if (!selector || /[{}]/.test(selector)) {
      return "";
    }

    try {
      document.querySelector(selector);
      return selector;
    } catch {
      return "";
    }
  };

  const youtubeAdSelectors = [
    "ytd-ad-slot-renderer",
    "ytd-display-ad-renderer",
    "ytd-promoted-sparkles-web-renderer",
    "ytd-promoted-video-renderer",
    "ytd-player-legacy-desktop-watch-ads-renderer",
    "ytd-companion-slot-renderer",
    "ytd-rich-item-renderer:has(ytd-ad-slot-renderer)",
    "ytd-rich-item-renderer:has(ytd-display-ad-renderer)",
    "ytd-rich-item-renderer:has(ytd-promoted-sparkles-web-renderer)",
    "ytd-rich-item-renderer:has(ytd-promoted-video-renderer)",
    "ytm-promoted-sparkles-web-renderer",
    "#masthead-ad",
    "#player-ads",
    ".ytp-ad-overlay-container",
    ".ytp-ad-overlay-slot",
    ".ytp-ad-text-overlay",
    "ytd-action-companion-ad-renderer",
    "[aria-label='advertisement' i]",
    "[aria-label='sponsored' i]"
  ];

  const isYouTubeSite = () => /(^|\.)youtube\.com$/i.test(siteKey);

  const isYouTubeHome = () => isYouTubeSite() && location.pathname === "/";

  const isYouTubeShorts = () =>
    isYouTubeSite() && location.pathname.startsWith("/shorts/");

  const getYoutubeRowContents = (row) =>
    Array.from(row.children || []).find((child) => child.id === "contents") || null;

  const directYoutubeRichItems = (row) => {
    const contents = getYoutubeRowContents(row);
    if (!contents) {
      return [];
    }

    return Array.from(contents.children || [])
      .filter((child) => child.localName === "ytd-rich-item-renderer");
  };

  const isYoutubeAdRichItem = (item) =>
    Boolean(item?.querySelector?.(
      [
        "ytd-ad-slot-renderer",
        "ytd-display-ad-renderer",
        "ytd-promoted-sparkles-web-renderer",
        "ytd-promoted-video-renderer"
      ].join(",")
    ));

  const isNormalYoutubeVideoItem = (item) =>
    Boolean(
      item?.localName === "ytd-rich-item-renderer" &&
      !isYoutubeAdRichItem(item) &&
      !item.matches("[hidden], [aria-hidden='true']") &&
      !item.querySelector("ytd-reel-item-renderer, ytd-rich-section-renderer") &&
      item.querySelector("ytd-rich-grid-media")
    );

  const visibleNormalYoutubeItems = (row) =>
    directYoutubeRichItems(row).filter((item) =>
      isNormalYoutubeVideoItem(item) && item.getClientRects().length > 0
    );

  const getYoutubeRowCapacity = (row) => {
    if (!row.dataset.simplSlots) {
      const directItems = directYoutubeRichItems(row);
      row.dataset.simplSlots = String(directItems.length || 0);
    }

    return Number(row.dataset.simplSlots || 0);
  };

  const findNextYoutubeVideoItem = (rows, rowIndex) => {
    for (let index = rowIndex + 1; index < rows.length; index += 1) {
      for (const item of directYoutubeRichItems(rows[index])) {
        if (isNormalYoutubeVideoItem(item)) {
          return item;
        }
      }
    }

    return null;
  };

  const compactYouTubeHomeRows = () => {
    state.youtubeCompactTimer = null;
    if (!state.strictAdsEnabled || !isYouTubeHome()) {
      return;
    }

    const rows = Array.from(document.querySelectorAll("ytd-rich-grid-row"))
      .filter((row) => directYoutubeRichItems(row).some((item) => isNormalYoutubeVideoItem(item) || isYoutubeAdRichItem(item)));

    rows.forEach(getYoutubeRowCapacity);

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const row = rows[rowIndex];
      const contents = getYoutubeRowContents(row);
      const capacity = getYoutubeRowCapacity(row);
      if (!contents || capacity <= 0) {
        continue;
      }

      let visibleItems = visibleNormalYoutubeItems(row);
      let safety = 0;
      while (visibleItems.length < capacity && safety < 6) {
        safety += 1;
        const nextItem = findNextYoutubeVideoItem(rows, rowIndex);
        if (!nextItem) {
          break;
        }

        contents.append(nextItem);
        visibleItems = visibleNormalYoutubeItems(row);
      }
    }
  };

  const scheduleYouTubeHomeCompaction = () => {
    if (state.youtubeCompactTimer || !state.strictAdsEnabled || !isYouTubeHome()) {
      return;
    }

    state.youtubeCompactTimer = setTimeout(compactYouTubeHomeRows, 250);
  };

  const stopYoutubeCompactor = () => {
    clearTimeout(state.youtubeCompactTimer);
    state.youtubeCompactTimer = null;

    if (state.youtubeCompactorObserver) {
      state.youtubeCompactorObserver.disconnect();
      state.youtubeCompactorObserver = null;
    }
  };

  const startYoutubeCompactor = () => {
    if (!state.strictAdsEnabled || !isYouTubeHome() || state.youtubeCompactorObserver) {
      scheduleYouTubeHomeCompaction();
      return;
    }

    state.youtubeCompactorObserver = new MutationObserver(scheduleYouTubeHomeCompaction);
    state.youtubeCompactorObserver.observe(document.documentElement, {
      childList: true,
      subtree: true
    });
    scheduleYouTubeHomeCompaction();
  };

  const readYoutubeMediaState = (video) => ({
    playbackRate: video.playbackRate,
    defaultPlaybackRate: video.defaultPlaybackRate,
    muted: video.muted,
    volume: video.volume
  });

  const restoreYoutubeAdMedia = () => {
    const saved = state.youtubeAdMediaState;
    state.youtubeAdMediaState = null;
    state.youtubeAdLastSeekAt = 0;
    if (!saved?.video?.isConnected) {
      return;
    }

    try {
      saved.video.playbackRate = saved.playbackRate;
      saved.video.defaultPlaybackRate = saved.defaultPlaybackRate;
      saved.video.volume = saved.volume;
      saved.video.muted = saved.muted;
    } catch {
      // YouTube may replace the media element while transitioning out of an ad.
    }
  };

  const getVisibleYoutubeShortsRenderer = () => {
    let bestRenderer = null;
    let bestVisibleHeight = 0;

    for (const renderer of document.querySelectorAll("ytd-reel-video-renderer")) {
      const rect = renderer.getBoundingClientRect();
      const visibleHeight = Math.max(
        0,
        Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0)
      );
      if (visibleHeight > bestVisibleHeight) {
        bestVisibleHeight = visibleHeight;
        bestRenderer = renderer;
      }
    }

    return bestRenderer;
  };

  const isYoutubeShortsAd = (renderer) => {
    if (!renderer) {
      return false;
    }

    if (renderer.matches("[is-ad], [data-is-ad='true'], [ad-client-params]")) {
      return true;
    }

    if (renderer.querySelector([
      "#shorts-player.ad-showing",
      ".html5-video-player.ad-showing",
      "ytd-ad-slot-renderer",
      "ytd-display-ad-renderer",
      "ytd-promoted-video-renderer",
      "ytd-promoted-sparkles-web-renderer",
      "[is-ad]",
      "[data-is-ad='true']",
      "[ad-client-params]",
      "[class*='ad-badge' i]",
      "[id*='ad-badge' i]",
      "a[href*='googleadservices.com']",
      "a[href*='doubleclick.net']"
    ].join(","))) {
      return true;
    }

    return Array.from(renderer.querySelectorAll(
      "[aria-label], span, yt-formatted-string"
    )).some((element) => {
      const label = (
        element.getAttribute("aria-label") ||
        (element.children.length === 0 ? element.textContent : "") ||
        ""
      ).trim().toLowerCase();
      return label === "sponsored" || label.startsWith("sponsored ");
    });
  };

  const skipYoutubeShortsAd = () => {
    if (!isYouTubeShorts()) {
      return;
    }

    const renderer = getVisibleYoutubeShortsRenderer();
    if (!isYoutubeShortsAd(renderer)) {
      return;
    }

    const now = Date.now();
    if (now - state.youtubeShortsSkipAt < 700) {
      return;
    }

    const buttons = document.querySelectorAll([
      "#navigation-button-down button",
      "ytd-shorts button[aria-label='Next video' i]"
    ].join(","));

    for (const button of buttons) {
      if (
        button.disabled ||
        button.getAttribute("aria-disabled") === "true" ||
        button.getClientRects().length === 0
      ) {
        continue;
      }

      state.youtubeShortsSkipAt = now;
      button.click();
      return;
    }
  };

  const youtubeSkipButtonIsActionable = (button) => {
    if (
      !button?.isConnected ||
      button.disabled ||
      button.getAttribute("aria-disabled") === "true" ||
      button.getClientRects().length === 0
    ) {
      return false;
    }

    const style = getComputedStyle(button);
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      style.visibility !== "collapse" &&
      style.opacity !== "0" &&
      style.pointerEvents !== "none"
    );
  };

  const clickYoutubeSkipButton = (player) => {
    const skipSelectors = [
      "button.ytp-skip-ad-button[id^='skip-button:']",
      ".ytp-ad-skip-button",
      ".ytp-ad-skip-button-container",
      ".ytp-ad-skip-button-text",
      ".ytp-skip-ad-button",
      ".ytp-ad-skip-button-modern",
      ".ytp-ad-skip-button-slot button",
      ".ytp-ad-skip-button-slot [role='button']",
      ".videoAdUiSkipButton",
      "[class*='skip-ad-button' i]",
      "[id*='skip-ad' i]"
    ].join(",");
    const accessibleSelectors = [
      "button[aria-label*='Skip' i]",
      "[role='button'][aria-label*='Skip' i]"
    ].join(",");
    const candidates = new Set([
      ...document.querySelectorAll(skipSelectors),
      ...player.querySelectorAll(accessibleSelectors)
    ]);
    const clickedButtons = new Set();
    let foundVisibleSkip = false;

    for (const candidate of candidates) {
      const button = candidate.matches("button, [role='button']")
        ? candidate
        : candidate.closest("button, [role='button']") ||
          candidate.querySelector("button, [role='button']") ||
          candidate;

      if (
        clickedButtons.has(button) ||
        !youtubeSkipButtonIsActionable(button)
      ) {
        continue;
      }

      clickedButtons.add(button);
      foundVisibleSkip = true;
    }

    if (foundVisibleSkip) {
      document.dispatchEvent(new CustomEvent(YOUTUBE_SKIP_EVENT));
    }
  };

  const syncYoutubeMainStrictAdsState = () => {
    if (!isYouTubeSite()) {
      return;
    }

    document.dispatchEvent(new CustomEvent(YOUTUBE_STRICT_ADS_EVENT, {
      detail: state.strictAdsEnabled
    }));
  };

  const applyYoutubeAdSpeed = (video) => {
    try {
      video.defaultPlaybackRate = YOUTUBE_NATIVE_AD_SPEED;
    } catch {
      // Keep going: defaultPlaybackRate support varies by media type.
    }

    try {
      video.playbackRate = YOUTUBE_NATIVE_AD_SPEED;
    } catch {
      // Skip clicking must still run even when a media rate is rejected.
    }

    try {
      video.muted = true;
    } catch {
      // Muting is helpful but not required for acceleration or skipping.
    }

    const now = performance.now();
    if (!state.youtubeAdLastSeekAt) {
      state.youtubeAdLastSeekAt = now;
      return;
    }

    const elapsedMs = Math.min(now - state.youtubeAdLastSeekAt, 1000);
    if (elapsedMs < YOUTUBE_AD_SEEK_MS || video.seeking) {
      return;
    }
    state.youtubeAdLastSeekAt = now;

    const extraSeconds = (elapsedMs / 1000) * (
      YOUTUBE_AD_SPEED - YOUTUBE_NATIVE_AD_SPEED
    );
    if (
      Number.isFinite(video.currentTime) &&
      Number.isFinite(video.duration) &&
      video.duration > 0 &&
      video.currentTime + extraSeconds < video.duration - 0.1
    ) {
      try {
        video.currentTime += extraSeconds;
      } catch {
        // Some stitched or live ads do not expose a seekable timeline.
      }
    }

  };

  const accelerateYoutubeAd = () => {
    if (!state.strictAdsEnabled || !isYouTubeSite()) {
      return;
    }

    skipYoutubeShortsAd();

    const player = document.querySelector(
      isYouTubeShorts() ? "#shorts-player" : "#movie_player"
    );
    const video = player?.querySelector("video.html5-main-video, video");
    if (!player || !video) {
      return;
    }

    const adShowing = player.classList.contains("ad-showing");
    clickYoutubeSkipButton(player);

    if (!adShowing) {
      restoreYoutubeAdMedia();
      state.youtubeContentMediaState = readYoutubeMediaState(video);
      return;
    }

    if (state.youtubeAdMediaState?.video !== video) {
      restoreYoutubeAdMedia();
      state.youtubeAdMediaState = {
        video,
        ...(state.youtubeContentMediaState || readYoutubeMediaState(video))
      };
      state.youtubeAdLastSeekAt = performance.now();
    }

    applyYoutubeAdSpeed(video);
  };

  const stopYoutubeAdAccelerator = () => {
    clearInterval(state.youtubeAdAcceleratorTimer);
    state.youtubeAdAcceleratorTimer = null;
    restoreYoutubeAdMedia();
    state.youtubeContentMediaState = null;
    state.youtubeAdLastSeekAt = 0;
    state.youtubeShortsSkipAt = 0;
  };

  const startYoutubeAdAccelerator = () => {
    if (!state.strictAdsEnabled || !isYouTubeSite()) {
      return;
    }

    if (!state.youtubeAdAcceleratorTimer) {
      state.youtubeAdAcceleratorTimer = setInterval(
        accelerateYoutubeAd,
        YOUTUBE_AD_CHECK_MS
      );
    }
    accelerateYoutubeAd();
  };

  // Simpl's own YouTube ad blocking (stripping ads from the player, plus
  // skipping as a fallback) follows the main ad-blocking switch and the
  // per-site pause. "Use ad filters on YouTube" only adds the filter lists.
  const adBlockingWantedHere = () => state.globalAdsEnabled && !state.sitePaused;

  const hostIsPaused = (paused) => {
    const host = siteKey.toLowerCase().replace(/^www\./, "");
    return Array.isArray(paused) && paused.some((site) => {
      const entry = String(site || "").toLowerCase().replace(/^www\./, "");
      return entry && (host === entry || host.endsWith(`.${entry}`));
    });
  };

  const writeYoutubeAdsFlag = (enabled) => {
    if (!isYouTubeSite()) {
      return;
    }
    try {
      if (enabled) {
        localStorage.removeItem(YOUTUBE_ADS_OFF_FLAG);
      } else {
        localStorage.setItem(YOUTUBE_ADS_OFF_FLAG, "1");
      }
    } catch {
      // Without storage the page just keeps the default (blocking on).
    }
  };

  const removeYoutubeAdStyle = () => {
    document.getElementById(YOUTUBE_AD_STYLE_ID)?.remove();
  };

  const applyYoutubeAdStyle = (enabled = state.strictAdsEnabled) => {
    state.strictAdsEnabled = enabled !== false;
    syncYoutubeMainStrictAdsState();
    writeYoutubeAdsFlag(state.strictAdsEnabled);
    if (!state.strictAdsEnabled || !isYouTubeSite()) {
      removeYoutubeAdStyle();
      stopYoutubeCompactor();
      stopYoutubeAdAccelerator();
      return;
    }

    let style = document.getElementById(YOUTUBE_AD_STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = YOUTUBE_AD_STYLE_ID;
      style.setAttribute("data-simpl-youtube-ads", "true");
      (document.head || document.documentElement).append(style);
    }

    style.textContent = `
${youtubeAdSelectors.join(",\n")} {
  display: none !important;
  visibility: hidden !important;
  pointer-events: none !important;
}
/* If an ad still reaches the player, never show it: the picture, its overlays
   and banners are hidden while Simpl skips it. The skip button stays clickable
   for Simpl (opacity does not pass to it). */
.html5-video-player.ad-showing video,
.html5-video-player.ad-interrupting video {
  opacity: 0 !important;
}
.html5-video-player.ad-showing .video-ads,
.html5-video-player.ad-showing .ytp-ad-player-overlay,
.html5-video-player.ad-showing .ytp-ad-player-overlay-layout,
.html5-video-player.ad-showing .ytp-ad-module,
.html5-video-player.ad-showing .ytp-ad-persistent-progress-bar-container,
.html5-video-player.ad-showing .ytp-chrome-bottom,
.html5-video-player.ad-showing .ytp-chrome-top {
  opacity: 0 !important;
}
.html5-video-player.ad-showing::after {
  content: "Skipping ad\\2026";
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #000;
  color: rgba(255, 255, 255, 0.72);
  font: 500 15px/1.2 Roboto, Arial, sans-serif;
  z-index: 70;
  pointer-events: none;
}
ytd-enforcement-message-view-model,
tp-yt-paper-dialog:has(ytd-enforcement-message-view-model) {
  display: none !important;
}
`;
    startYoutubeCompactor();
    startYoutubeAdAccelerator();
  };

  const applyUiPrefs = (value) => {
    state.uiPrefs = {
      ...UI_PREF_DEFAULTS,
      ...(value && typeof value === "object" ? value : {})
    };
    if (state.uiHost) {
      const accent = globalThis.SimplVanish?.ACCENTS?.[state.uiPrefs.accent] || "#38a3d1";
      state.uiHost.style.setProperty("--dh-accent", accent);
      state.uiHost.toggleAttribute("data-no-hints", state.uiPrefs.hints === false);
    }
    for (const [target, record] of state.miniBars || []) {
      const rule = state.rules.find((item) => item.id === record.ruleId);
      if (rule) renderMiniBar(record.bar, rule, target.hasAttribute(MINI_OPEN_ATTR), record.multi ? target : null);
    }
  };

  const loadCurrentSite = async () => {
    if (!extensionContextIsValid()) {
      return null;
    }

    const data = await storageGet([STORE_KEY, STRICT_ADS_KEY, YOUTUBE_ADS_KEY, UI_PREFS_KEY, PAUSED_SITES_KEY]);
    if (!extensionContextIsValid()) {
      return null;
    }

    applyUiPrefs(data[UI_PREFS_KEY]);

    state.globalAdsEnabled = data[STRICT_ADS_KEY] !== false;
    state.youtubeAdsEnabled = data[YOUTUBE_ADS_KEY] === true;
    state.sitePaused = hostIsPaused(data[PAUSED_SITES_KEY]);
    applyYoutubeAdStyle(
      adBlockingWantedHere()
    );
    const sites = data[STORE_KEY] || {};
    const site = sites[siteKey];
    const rules = site?.rules || [];
    applyRules(rules);
    return site;
  };

  const updateSite = async (mutator) => {
    if (!extensionContextIsValid()) {
      return null;
    }

    const data = await storageGet([STORE_KEY]);
    if (!extensionContextIsValid()) {
      return null;
    }

    const sites = data[STORE_KEY] || {};
    const existing = sites[siteKey] || {
      host: siteKey,
      origin: siteOrigin,
      createdAt: nowIso(),
      activations: 0,
      hides: 0,
      rules: []
    };

    const next = {
      ...existing,
      host: siteKey,
      origin: siteOrigin,
      lastUrl: location.href,
      title: document.title || location.href,
      updatedAt: nowIso(),
      rules: Array.isArray(existing.rules) ? [...existing.rules] : []
    };

    await mutator(next, sites);
    sites[siteKey] = next;
    if (!await storageSet({ [STORE_KEY]: sites })) {
      return null;
    }

    applyRules(next.rules);
    return next;
  };

  const recordActivity = async (type, details = {}) => {
    if (!extensionContextIsValid() || state.uiPrefs.logActivity === false) {
      return;
    }

    const data = await storageGet([LOG_KEY]);
    if (!extensionContextIsValid()) {
      return;
    }

    const log = Array.isArray(data[LOG_KEY]) ? data[LOG_KEY] : [];
    log.unshift({
      id: randomId(),
      type,
      host: siteKey,
      origin: siteOrigin,
      url: location.href,
      title: document.title || location.href,
      timestamp: nowIso(),
      ...details
    });

    await storageSet({ [LOG_KEY]: log.slice(0, LOG_LIMIT) });
  };

  const ensureUi = () => {
    if (state.uiHost && state.ui) {
      return state.ui;
    }

    const host = document.createElement(UI_TAG);
    host.setAttribute("data-dh-ui-root", "true");
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          --dh-accent-color: var(--dh-accent, #38a3d1);
          position: fixed;
          inset: 0;
          z-index: 2147483647;
          pointer-events: none;
          color-scheme: light;
          font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        }

        .highlight {
          position: fixed;
          z-index: 1;
          border: 2px solid var(--dh-accent-color);
          border-radius: 8px;
          background: color-mix(in srgb, var(--dh-accent-color) 10%, transparent);
          box-shadow:
            0 0 0 99999px rgba(8, 13, 22, 0.16),
            0 0 0 4px color-mix(in srgb, var(--dh-accent-color) 18%, transparent);
          left: 0;
          top: 0;
          will-change: transform, width, height;
          transition:
            transform 60ms cubic-bezier(.2,.8,.2,1),
            width 60ms cubic-bezier(.2,.8,.2,1),
            height 60ms cubic-bezier(.2,.8,.2,1);
          display: none;
          pointer-events: none;
          box-sizing: border-box;
        }

        .label {
          position: absolute;
          left: -2px;
          top: -32px;
          max-width: 360px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          color: #fff;
          background: color-mix(in srgb, var(--dh-accent-color) 30%, #0f172a);
          border-radius: 8px;
          padding: 5px 9px;
          font: 600 11.5px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
          box-shadow: 0 10px 30px rgba(2, 6, 23, 0.3);
        }

        .toolbar {
          position: fixed;
          z-index: 3;
          top: 14px;
          left: 50%;
          transform: translateX(-50%);
          display: none;
          align-items: center;
          flex-wrap: nowrap;
          gap: 2px;
          max-width: calc(100vw - 16px);
          padding: 5px;
          color: #0f172a;
          background: rgba(255, 255, 255, 0.94);
          backdrop-filter: blur(16px) saturate(1.5);
          border: 1px solid rgba(15, 23, 42, 0.08);
          border-radius: 999px;
          box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06), 0 16px 40px rgba(15, 23, 42, 0.18);
          pointer-events: auto;
          box-sizing: border-box;
        }

        .toolbar.active {
          display: flex;
          animation: dh-toolbar-in 260ms cubic-bezier(.2,.9,.3,1.2);
        }

        @keyframes dh-toolbar-in {
          from { opacity: 0; translate: 0 -10px; scale: .96; }
          to { opacity: 1; translate: 0 0; scale: 1; }
        }

        .status {
          display: flex;
          align-items: center;
          gap: 7px;
          min-width: 0;
          flex: 1 1 180px;
          padding: 0 10px 0 4px;
          color: #475569;
          font: 500 13px/1.35 Inter, ui-sans-serif, system-ui, sans-serif;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .status::before {
          content: "";
          flex: 0 0 auto;
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: var(--dh-accent-color);
          box-shadow: 0 0 0 3px color-mix(in srgb, var(--dh-accent-color) 25%, transparent);
          animation: dh-pulse 1.6s ease-in-out infinite;
        }

        @keyframes dh-pulse {
          50% { box-shadow: 0 0 0 6px color-mix(in srgb, var(--dh-accent-color) 0%, transparent); }
        }

        .sep {
          flex: 0 0 auto;
          width: 1px;
          height: 18px;
          margin: 0 3px;
          background: rgba(15, 23, 42, 0.1);
        }

        button {
          appearance: none;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          border: 0;
          background: transparent;
          color: #334155;
          border-radius: 999px;
          min-height: 32px;
          padding: 0 11px;
          font: 600 12.5px/1 Inter, ui-sans-serif, system-ui, sans-serif;
          cursor: pointer;
          transition: background 140ms ease, color 140ms ease, transform 120ms ease;
        }

        button svg {
          width: 15px;
          height: 15px;
          fill: none;
          stroke: currentColor;
          stroke-width: 2;
          stroke-linecap: round;
          stroke-linejoin: round;
        }

        button:hover:not(:disabled) {
          background: rgba(15, 23, 42, 0.06);
          color: #0f172a;
        }

        button:active:not(:disabled) {
          transform: scale(.94);
        }

        button:focus-visible {
          outline: 2px solid var(--dh-accent-color);
          outline-offset: 1px;
        }

        button.primary {
          margin-left: 2px;
          padding: 0 14px;
          background: #0f172a;
          color: #fff;
        }

        button.primary:hover:not(:disabled) {
          background: #1e293b;
          color: #fff;
        }

        button:disabled {
          opacity: 0.35;
          cursor: not-allowed;
        }

        .mode-switch {
          flex: 0 0 auto;
          display: inline-flex;
          padding: 2px;
          border-radius: 999px;
          background: rgba(15, 23, 42, 0.06);
        }

        .mode-switch button {
          min-height: 28px;
          padding: 0 10px;
          color: #64748b;
        }

        .mode-switch button.on,
        .mode-switch button.on:hover:not(:disabled) {
          background: #fff;
          color: #0f172a;
          box-shadow: 0 1px 3px rgba(15, 23, 42, 0.16);
        }

        .drag-handle {
          flex: 0 0 auto;
          display: grid;
          grid-template-columns: repeat(2, 3px);
          grid-template-rows: repeat(3, 3px);
          gap: 3px;
          align-content: center;
          justify-content: center;
          width: 24px;
          min-width: 24px;
          min-height: 32px;
          border: 0;
          padding: 0;
          background: transparent;
          cursor: grab;
          touch-action: none;
        }

        .drag-handle:active {
          cursor: grabbing;
          transform: none;
        }

        .drag-handle span {
          width: 3px;
          height: 3px;
          border-radius: 999px;
          background: #94a3b8;
        }

        .shortcut-label {
          position: absolute;
          top: calc(100% + 4px);
          transform: translateX(-50%);
          margin: 0;
          padding: 2px 7px;
          color: #64748b;
          background: rgba(255, 255, 255, 0.92);
          border-radius: 999px;
          box-shadow: 0 2px 8px rgba(15, 23, 42, 0.1);
          font: 500 10.5px/1.25 Inter, ui-sans-serif, system-ui, sans-serif;
          text-align: center;
          white-space: nowrap;
          pointer-events: none;
        }

        :host([data-no-hints]) .shortcut-label {
          display: none;
        }

        .event-shield {
          position: fixed;
          inset: 0;
          z-index: 0;
          display: block;
          background: transparent;
          pointer-events: auto;
          cursor: crosshair;
        }

        .event-shield[hidden] {
          display: none;
        }

        @media (prefers-reduced-motion: reduce) {
          .toolbar.active, .status::before { animation: none; }
          .highlight { transition: none; }
        }
      </style>
      <div class="highlight" part="highlight">
        <span class="label"></span>
      </div>
      <div class="event-shield" aria-hidden="true" hidden></div>
      <div class="toolbar" role="toolbar" aria-label="Simpl picker">
        <button class="drag-handle" type="button" title="Drag toolbar" aria-label="Drag toolbar">
          <span></span><span></span><span></span><span></span><span></span><span></span>
        </button>
        <span class="status">Click an element to hide it.</span>
        <span class="mode-switch" role="radiogroup" aria-label="What a click does">
          <button class="mode-hide" type="button" role="radio" title="Click removes the element completely">Hide</button>
          <button class="mode-minimize" type="button" role="radio" title="Click folds the element into a small bar you can expand (M, or Alt+click)">Minimize</button>
        </span>
        <button class="smaller" type="button" title="Select a smaller nested element"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>Smaller</button>
        <button class="larger" type="button" title="Select a larger parent element"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Larger</button>
        <button class="reset-depth" type="button" title="Reset to the default element selection">Reset</button>
        <span class="sep" aria-hidden="true"></span>
        <button class="undo" type="button" title="Undo the last hidden element"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>Undo</button>
        <button class="done primary" type="button" title="Leave picker mode"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5L20 7"/></svg>Done</button>
        <span class="shortcut-label depth-shortcut">Shift+wheel</span>
        <span class="shortcut-label undo-shortcut">Ctrl+Z</span>
      </div>
    `;

    document.documentElement.appendChild(host);
    state.uiHost = host;
    applyUiPrefs(state.uiPrefs);
    state.ui = {
      shadow,
      highlight: shadow.querySelector(".highlight"),
      label: shadow.querySelector(".label"),
      shield: shadow.querySelector(".event-shield"),
      toolbar: shadow.querySelector(".toolbar"),
      dragHandle: shadow.querySelector(".drag-handle"),
      status: shadow.querySelector(".status"),
      smallerButton: shadow.querySelector(".smaller"),
      largerButton: shadow.querySelector(".larger"),
      resetButton: shadow.querySelector(".reset-depth"),
      undoButton: shadow.querySelector(".undo"),
      doneButton: shadow.querySelector(".done"),
      modeHideButton: shadow.querySelector(".mode-hide"),
      modeMinimizeButton: shadow.querySelector(".mode-minimize"),
      depthShortcut: shadow.querySelector(".depth-shortcut"),
      undoShortcut: shadow.querySelector(".undo-shortcut")
    };

    state.ui.dragHandle.addEventListener("pointerdown", onToolbarDragStart);
    state.ui.smallerButton.addEventListener("click", () => changeSelectionDepth(-1));
    state.ui.largerButton.addEventListener("click", () => changeSelectionDepth(1));
    state.ui.resetButton.addEventListener("click", () => resetSelectionDepth());
    state.ui.undoButton.addEventListener("click", () => {
      undoLastHide().catch(handleAsyncError);
    });
    state.ui.doneButton.addEventListener("click", () => exitPicker());
    state.ui.modeHideButton.addEventListener("click", () => setPickMode("hide"));
    state.ui.modeMinimizeButton.addEventListener("click", () => setPickMode("minimize"));
    state.ui.shield.addEventListener("mousemove", onShieldPointerMove);
    state.ui.shield.addEventListener("mouseover", onShieldPointerMove);
    state.ui.shield.addEventListener("click", onShieldClick);
    state.ui.shield.addEventListener("wheel", onWheel, WHEEL_LISTENER_OPTIONS);
    return state.ui;
  };

  const clampNumber = (value, min, max) => Math.max(min, Math.min(max, value));

  const positionToolbar = (left, top) => {
    if (!state.ui) {
      return;
    }

    const toolbar = state.ui.toolbar;
    const rect = toolbar.getBoundingClientRect();
    const margin = 8;
    const maxLeft = Math.max(margin, window.innerWidth - rect.width - margin);
    const maxTop = Math.max(margin, window.innerHeight - rect.height - margin);
    toolbar.style.left = `${clampNumber(left, margin, maxLeft)}px`;
    toolbar.style.top = `${clampNumber(top, margin, maxTop)}px`;
    toolbar.style.transform = "none";
    positionShortcutLabels();
  };

  const resetToolbarPosition = () => {
    if (!state.ui) {
      return;
    }

    state.ui.toolbar.style.removeProperty("left");
    state.ui.toolbar.style.removeProperty("top");
    state.ui.toolbar.style.removeProperty("transform");
    positionShortcutLabels();
  };

  const cleanupToolbarDrag = () => {
    if (!state.toolbarDrag) {
      return;
    }

    window.removeEventListener("pointermove", onToolbarDragMove, true);
    window.removeEventListener("pointerup", onToolbarDragEnd, true);
    window.removeEventListener("pointercancel", onToolbarDragEnd, true);
    try {
      state.ui?.dragHandle.releasePointerCapture?.(state.toolbarDrag.pointerId);
    } catch {
      // Pointer capture may already be released.
    }
    state.toolbarDrag = null;
  };

  const onToolbarDragStart = (event) => {
    if (!state.pickerActive || event.button !== 0) {
      return;
    }

    claimPickerEvent(event);
    const rect = state.ui.toolbar.getBoundingClientRect();
    state.toolbarDrag = {
      pointerId: event.pointerId,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top
    };

    try {
      state.ui.dragHandle.setPointerCapture?.(event.pointerId);
    } catch {
      // Pointer capture is a nice-to-have for smoother dragging.
    }

    window.addEventListener("pointermove", onToolbarDragMove, true);
    window.addEventListener("pointerup", onToolbarDragEnd, true);
    window.addEventListener("pointercancel", onToolbarDragEnd, true);
  };

  const onToolbarDragMove = (event) => {
    if (!state.toolbarDrag || event.pointerId !== state.toolbarDrag.pointerId) {
      return;
    }

    claimPickerEvent(event);
    positionToolbar(
      event.clientX - state.toolbarDrag.offsetX,
      event.clientY - state.toolbarDrag.offsetY
    );
  };

  const onToolbarDragEnd = (event) => {
    if (!state.toolbarDrag || event.pointerId !== state.toolbarDrag.pointerId) {
      return;
    }

    claimPickerEvent(event);
    cleanupToolbarDrag();
  };

  // Plain-English name for an element (see element-names.js), cached per element
  // because the hover label asks for it on every pointer move.
  const nameElement = (element, count = 1) => {
    if (!element) {
      return { name: "", detail: "", sample: "" };
    }
    const cached = state.nameCache.get(element);
    if (cached && cached.count === count) {
      return cached.value;
    }
    const value = globalThis.SimplNames?.fromElement(element, { count }) || { name: describeElement(element), detail: "", sample: "" };
    state.nameCache.set(element, { count, value });
    return value;
  };

  const friendlyLabel = (element) => {
    const { name, detail } = nameElement(element);
    return detail ? `${name} · “${detail}”` : name;
  };

  const describeElement = (element) => {
    if (!element) {
      return "";
    }

    let description = element.localName;
    if (element.id) {
      description += `#${element.id}`;
    }

    const classes = cleanClassNames(element, 2);
    if (classes.length) {
      description += `.${classes.join(".")}`;
    }

    const text = element.textContent?.trim().replace(/\s+/g, " ").slice(0, 60);
    return text ? `${description} - ${text}` : description;
  };

  const setHoverElement = (element, options = {}) => {
    const deep = options.deep === true || Number.isInteger(state.preferredDepth);
    if (
      options.fromMove &&
      element &&
      element === state.hoverBase &&
      (state.hoverDeep || !deep) &&
      state.hoverStack.length
    ) {
      // Same element as last frame: nothing to recompute.
      return;
    }

    const stack = collectElementStack(element, state.pointerX, state.pointerY, deep);
    state.hoverBase = element;
    state.hoverDeep = deep;
    if (!stack.length) {
      state.hoverElement = null;
      state.hoverStack = [];
      state.hoverIndex = 0;
      state.defaultHoverIndex = 0;
      updateHighlight();
      updateToolbar();
      return;
    }

    state.hoverStack = stack;
    const baseIndex = state.hoverStack.indexOf(element);
    state.defaultHoverIndex = baseIndex >= 0 ? baseIndex : state.hoverStack.length - 1;
    if (!options.ignorePreferredDepth && Number.isInteger(state.preferredDepth)) {
      state.hoverIndex = Math.min(state.preferredDepth, state.hoverStack.length - 1);
    } else {
      const currentIndex = options.preserveCurrentSelection
        ? state.hoverStack.indexOf(state.hoverElement)
        : -1;
      state.hoverIndex = currentIndex >= 0 ? currentIndex : state.defaultHoverIndex;
    }
    state.hoverElement = state.hoverStack[state.hoverIndex];
    updateHighlight();
    updateToolbar();
  };

  // Skips Simpl's own overlay without toggling its styles, which forced a
  // style recalculation on every mouse move.
  const elementFromPointIgnoringPickerUi = (x, y) => {
    for (const element of document.elementsFromPoint(x, y)) {
      if (!isUiElement(element)) {
        return element;
      }
    }
    return null;
  };

  let hoverFrame = 0;
  let hoverTarget = null;
  const scheduleHover = (target = null) => {
    hoverTarget = target;
    if (hoverFrame) {
      return;
    }
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0;
      if (!state.pickerActive || state.pointerX === null || state.pointerY === null) {
        return;
      }
      const element = hoverTarget || elementFromPointIgnoringPickerUi(state.pointerX, state.pointerY);
      hoverTarget = null;
      setHoverElement(element, { fromMove: true });
    });
  };

  const ensureDeepStack = () => {
    if (state.hoverDeep || !state.hoverBase || !state.hoverStack.length) {
      return;
    }
    const current = state.hoverElement;
    const stack = collectElementStack(state.hoverBase, state.pointerX, state.pointerY, true);
    if (!stack.length) {
      return;
    }
    state.hoverStack = stack;
    state.hoverDeep = true;
    const baseIndex = stack.indexOf(state.hoverBase);
    state.defaultHoverIndex = baseIndex >= 0 ? baseIndex : stack.length - 1;
    const currentIndex = stack.indexOf(current);
    state.hoverIndex = currentIndex >= 0 ? currentIndex : state.defaultHoverIndex;
    state.hoverElement = stack[state.hoverIndex];
  };

  const refreshHoverFromPoint = (options = {}) => {
    if (state.pointerX === null || state.pointerY === null) {
      return;
    }

    setHoverElement(elementFromPointIgnoringPickerUi(state.pointerX, state.pointerY), options);
  };

  const changeSelectionDepth = (delta) => {
    ensureDeepStack();
    if (!state.hoverStack.length) {
      return;
    }

    const nextIndex = Math.max(0, Math.min(state.hoverStack.length - 1, state.hoverIndex + delta));
    if (nextIndex === state.hoverIndex) {
      return;
    }

    state.hoverIndex = nextIndex;
    state.preferredDepth = nextIndex;
    state.hoverElement = state.hoverStack[state.hoverIndex];
    updateHighlight();
    updateToolbar();
  };

  const resetSelectionDepth = () => {
    ensureDeepStack();
    if (!state.hoverStack.length) {
      return;
    }

    state.preferredDepth = null;
    state.hoverIndex = Math.max(0, Math.min(state.hoverStack.length - 1, state.defaultHoverIndex));
    state.hoverElement = state.hoverStack[state.hoverIndex];
    updateHighlight();
    updateToolbar();
  };

  const updateHighlight = () => {
    const ui = ensureUi();
    const element = state.hoverElement;
    if (!state.pickerActive || !isSelectableElement(element)) {
      ui.highlight.style.display = "none";
      return;
    }

    const rect = element.getBoundingClientRect();
    ui.highlight.style.display = "block";
    ui.highlight.style.transform = `translate3d(${Math.max(0, rect.left)}px, ${Math.max(0, rect.top)}px, 0)`;
    ui.highlight.style.width = `${Math.max(0, rect.width)}px`;
    ui.highlight.style.height = `${Math.max(0, rect.height)}px`;
    const depth = selectedDepthLabel();
    ui.label.textContent = depth ? `${depth} ${friendlyLabel(element)}` : friendlyLabel(element);
  };

  const positionShortcutLabels = () => {
    if (!state.ui || !state.pickerActive) {
      return;
    }

    requestAnimationFrame(() => {
      if (!state.ui || !state.pickerActive) {
        return;
      }

      const toolbarRect = state.ui.toolbar.getBoundingClientRect();
      const smallerRect = state.ui.smallerButton.getBoundingClientRect();
      const largerRect = state.ui.largerButton.getBoundingClientRect();
      const undoRect = state.ui.undoButton.getBoundingClientRect();

      state.ui.depthShortcut.style.left = `${((smallerRect.left + largerRect.right) / 2) - toolbarRect.left}px`;
      state.ui.undoShortcut.style.left = `${(undoRect.left + (undoRect.width / 2)) - toolbarRect.left}px`;
    });
  };

  const setPickMode = (mode) => {
    state.pickMode = mode === "minimize" ? "minimize" : "hide";
    updateToolbar();
  };

  const updateToolbar = () => {
    if (!state.ui) {
      return;
    }

    state.ui.toolbar.classList.toggle("active", state.pickerActive);
    state.ui.shield.hidden = !state.pickerActive;
    state.ui.smallerButton.disabled = !state.hoverStack.length || state.hoverIndex <= 0;
    state.ui.largerButton.disabled = !state.hoverStack.length || state.hoverIndex >= state.hoverStack.length - 1;
    state.ui.resetButton.disabled = !state.hoverStack.length || state.hoverIndex === state.defaultHoverIndex;
    state.ui.undoButton.disabled = state.undoStack.length === 0;
    const minimizing = state.pickMode === "minimize";
    state.ui.modeHideButton.classList.toggle("on", !minimizing);
    state.ui.modeHideButton.setAttribute("aria-checked", String(!minimizing));
    state.ui.modeMinimizeButton.classList.toggle("on", minimizing);
    state.ui.modeMinimizeButton.setAttribute("aria-checked", String(minimizing));
    const enabledRules = state.rules.filter((rule) => rule.enabled !== false).length;
    const depth = selectedDepthLabel();
    state.ui.status.textContent = state.pickerActive
      ? (depth
        ? `Level ${depth} · ${enabledRules} hidden here`
        : `Click anything to ${minimizing ? "minimize" : "hide"} it · ${enabledRules} hidden here`)
      : "";
    positionShortcutLabels();
  };

  // The effect itself lives in vanish-fx.js so the settings page can preview it.
  const startVanishAnimation = (element) => {
    if (!document.contains(element) || !isSelectableElement(element) || state.vanishingElements.has(element)) {
      return null;
    }

    if (state.ui) {
      state.ui.highlight.style.display = "none";
    }

    const fx = globalThis.SimplVanish;
    const run = fx?.play(element, {
      style: state.uiPrefs.vanish,
      accent: state.uiPrefs.accent,
      collapse: state.uiPrefs.collapse !== false
    });
    if (!run) {
      return null;
    }

    state.vanishingElements.add(element);
    const release = () => state.vanishingElements.delete(element);
    const finished = run.finished.then(release);
    return {
      finished,
      cancel: () => {
        run.cancel();
        release();
      }
    };
  };

  const eventIsFromUi = (event) => event.composedPath?.().includes(state.uiHost);

  const stopPageGesture = (event) => {
    if (eventIsFromUi(event)) {
      return;
    }

    if ("clientX" in event && "clientY" in event) {
      state.pointerX = event.clientX;
      state.pointerY = event.clientY;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  };

  const claimPickerEvent = (event) => {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  };

  const isUndoShortcut = (event) =>
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    String(event.key || "").toLowerCase() === "z";

  const onUndoShortcutCleanupEvent = (event) => {
    if (isUndoShortcut(event)) {
      claimPickerEvent(event);
    }
  };

  const onBeforeInput = (event) => {
    if (event.inputType === "historyUndo") {
      claimPickerEvent(event);
    }
  };

  const onMouseOver = (event) => {
    if (eventIsFromUi(event)) {
      return;
    }
    state.pointerX = event.clientX;
    state.pointerY = event.clientY;
    scheduleHover(event.target);
  };

  const onMouseMove = (event) => {
    if (eventIsFromUi(event)) {
      return;
    }
    state.pointerX = event.clientX;
    state.pointerY = event.clientY;
    scheduleHover(event.target);
  };

  // At most one hover update per frame, however fast the mouse moves.
  const onShieldPointerMove = (event) => {
    state.pointerX = event.clientX;
    state.pointerY = event.clientY;
    scheduleHover();
  };

  const onClick = async (event) => {
    if (eventIsFromUi(event)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    const element = state.hoverElement || event.target;
    if (isSelectableElement(element)) {
      try {
        await hideElement(element, event.altKey ? "minimize" : state.pickMode);
      } catch (error) {
        handleAsyncError(error);
      }
    }
  };

  const onShieldClick = async (event) => {
    claimPickerEvent(event);

    state.pointerX = event.clientX;
    state.pointerY = event.clientY;
    refreshHoverFromPoint();

    const element = state.hoverElement || elementFromPointIgnoringPickerUi(event.clientX, event.clientY);
    if (isSelectableElement(element)) {
      try {
        await hideElement(element, event.altKey ? "minimize" : state.pickMode);
      } catch (error) {
        handleAsyncError(error);
      }
    }
  };

  const onWheel = (event) => {
    const isShieldEvent = state.ui?.shield && event.composedPath?.().includes(state.ui.shield);
    if ((eventIsFromUi(event) && !isShieldEvent) || !event.shiftKey) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    state.pointerX = event.clientX;
    state.pointerY = event.clientY;
    refreshHoverFromPoint({
      ignorePreferredDepth: true,
      preserveCurrentSelection: true
    });

    if (event.deltaY < 0 || event.deltaX < 0) {
      changeSelectionDepth(1);
    } else if (event.deltaY > 0 || event.deltaX > 0) {
      changeSelectionDepth(-1);
    }
  };

  const onKeyDown = (event) => {
    if (!state.pickerActive) {
      return;
    }

    if (event.key === "Escape") {
      claimPickerEvent(event);
      exitPicker();
      return;
    }

    if (isUndoShortcut(event)) {
      claimPickerEvent(event);
      undoLastHide().catch(handleAsyncError);
      return;
    }

    if (event.key === "ArrowLeft" || event.key === "[") {
      claimPickerEvent(event);
      changeSelectionDepth(-1);
      return;
    }

    if (event.key === "ArrowRight" || event.key === "]") {
      claimPickerEvent(event);
      changeSelectionDepth(1);
      return;
    }

    if (event.key === " ") {
      claimPickerEvent(event);
      const element = state.hoverElement;
      if (isSelectableElement(element)) {
        hideElement(element, state.pickMode).catch(handleAsyncError);
      }
      return;
    }

    if (!event.ctrlKey && !event.metaKey && !event.altKey && String(event.key).toLowerCase() === "m") {
      claimPickerEvent(event);
      setPickMode(state.pickMode === "minimize" ? "hide" : "minimize");
    }
  };

  const onViewportChange = () => {
    refreshHoverFromPoint();
    updateHighlight();
    positionShortcutLabels();
  };

  const onPickerVisibilityChange = () => {
    if (state.pickerActive && document.visibilityState === "hidden") {
      exitPicker();
    }
  };

  const onPickerPageHide = () => {
    if (state.pickerActive) {
      exitPicker();
    }
  };

  const addPickerListeners = () => {
    for (const eventName of BLOCKED_PICKER_EVENTS) {
      window.addEventListener(eventName, stopPageGesture, true);
      document.addEventListener(eventName, stopPageGesture, true);
    }
    document.addEventListener("mouseover", onMouseOver, true);
    document.addEventListener("mousemove", onMouseMove, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKeyDown, true);
    for (const eventName of BLOCKED_UNDO_KEY_EVENTS) {
      window.addEventListener(eventName, onUndoShortcutCleanupEvent, true);
      document.addEventListener(eventName, onUndoShortcutCleanupEvent, true);
    }
    window.addEventListener("beforeinput", onBeforeInput, true);
    window.addEventListener("wheel", onWheel, WHEEL_LISTENER_OPTIONS);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("beforeinput", onBeforeInput, true);
    document.addEventListener("wheel", onWheel, WHEEL_LISTENER_OPTIONS);
    window.addEventListener("scroll", onViewportChange, true);
    window.addEventListener("resize", onViewportChange, true);
    document.addEventListener("visibilitychange", onPickerVisibilityChange, true);
    window.addEventListener("pagehide", onPickerPageHide, true);
  };

  const removePickerListeners = () => {
    for (const eventName of BLOCKED_PICKER_EVENTS) {
      window.removeEventListener(eventName, stopPageGesture, true);
      document.removeEventListener(eventName, stopPageGesture, true);
    }
    document.removeEventListener("mouseover", onMouseOver, true);
    document.removeEventListener("mousemove", onMouseMove, true);
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("keydown", onKeyDown, true);
    for (const eventName of BLOCKED_UNDO_KEY_EVENTS) {
      window.removeEventListener(eventName, onUndoShortcutCleanupEvent, true);
      document.removeEventListener(eventName, onUndoShortcutCleanupEvent, true);
    }
    window.removeEventListener("beforeinput", onBeforeInput, true);
    window.removeEventListener("wheel", onWheel, WHEEL_LISTENER_OPTIONS);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("beforeinput", onBeforeInput, true);
    document.removeEventListener("wheel", onWheel, WHEEL_LISTENER_OPTIONS);
    window.removeEventListener("scroll", onViewportChange, true);
    window.removeEventListener("resize", onViewportChange, true);
    document.removeEventListener("visibilitychange", onPickerVisibilityChange, true);
    window.removeEventListener("pagehide", onPickerPageHide, true);
  };

  const enterPicker = async () => {
    if (state.pickerActive || !extensionContextIsValid()) {
      return;
    }

    window.dispatchEvent(new CustomEvent("simpl-hide-picker-start"));
    ensureUi();
    state.pickMode = "hide";
    state.pickerActive = true;
    await setHistoryGuard(true);
    document.documentElement.classList.add("dh-picker-active");
    addPickerListeners();
    updateToolbar();
    updateHighlight();

    await updateSite(async (site) => {
      site.activations = Number(site.activations || 0) + 1;
    });
    await recordActivity("activated");
  };

  const exitPicker = () => {
    const wasActive = state.pickerActive;
    resetPickerState();
    if (wasActive) {
      setHistoryGuard(false);
    }
  };

  const togglePicker = async () => {
    if (state.pickerActive) {
      exitPicker();
    } else {
      await enterPicker();
    }
    return getStatus();
  };

  const hideElement = async (element, mode = "hide") => {
    if (!extensionContextIsValid()) {
      return;
    }

    const target = resolveRemovalTarget(element);
    const selector = buildSelector(target);
    if (!sanitizeSelector(selector)) {
      return;
    }
    const ruleMode = mode === "minimize" ? "minimize" : "hide";
    const matchCount = selectorMatches(selector).length || 1;
    const picked = nameElement(target, matchCount);
    // With several matches, one element's heading would mislabel the rest.
    const naming = matchCount > 1 ? { ...picked, detail: "" } : picked;

    state.hoverElement = null;
    state.hoverStack = [];
    state.hoverIndex = 0;
    state.defaultHoverIndex = 0;
    updateHighlight();
    updateToolbar();
    const vanish = startVanishAnimation(target);

    let ruleForUndo = null;
    try {
      const updatedSite = await updateSite(async (site) => {
        const existing = site.rules.find((rule) => rule.selector === selector);
        if (existing) {
          existing.enabled = true;
          existing.mode = ruleMode;
          existing.updatedAt = nowIso();
          existing.lastUrl = location.href;
          if (!existing.name) {
            Object.assign(existing, { name: naming.name, detail: naming.detail, sample: naming.sample, nameSource: "auto" });
          }
          ruleForUndo = existing;
        } else {
          ruleForUndo = {
            id: randomId(),
            selector,
            enabled: true,
            mode: ruleMode,
            name: naming.name,
            detail: naming.detail,
            sample: naming.sample,
            nameSource: "auto",
            matchCount,
            createdAt: nowIso(),
            updatedAt: nowIso(),
            lastUrl: location.href,
            label: describeElement(target)
          };
          site.rules.push(ruleForUndo);
        }
        site.hides = Number(site.hides || 0) + 1;
      });

      if (!updatedSite || !ruleForUndo) {
        vanish?.cancel();
        return;
      }
    } catch (error) {
      vanish?.cancel();
      handleAsyncError(error);
      return;
    }

    state.undoStack.push({
      ruleId: ruleForUndo.id,
      selector: ruleForUndo.selector,
      label: ruleForUndo.label || describeElement(target),
      name: globalThis.SimplNames?.display(ruleForUndo).full || "",
      timestamp: nowIso()
    });
    await recordActivity(ruleMode === "minimize" ? "minimize" : "hide", {
      selector: ruleForUndo.selector,
      ruleId: ruleForUndo.id,
      name: globalThis.SimplNames?.display(ruleForUndo).full || ""
    });
    requestAiName(ruleForUndo);

    if (state.pickerActive) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      refreshHoverFromPoint();
    } else {
      state.hoverElement = null;
      state.hoverStack = [];
      state.hoverIndex = 0;
      state.defaultHoverIndex = 0;
      state.preferredDepth = null;
      updateHighlight();
      updateToolbar();
    }
  };

  // Optional: if an AI provider is set up, ask it for a nicer name in the
  // background. The service worker writes the result straight into storage, so
  // nothing here waits on it and nothing breaks without AI.
  const requestAiName = (rule) => {
    if (!rule?.id || rule.nameSource === "user" || rule.nameSource === "ai" || state.uiPrefs.aiNames === false) {
      return;
    }
    try {
      chrome.runtime.sendMessage({ type: "SIMPL_AI_NAME_ELEMENTS", host: siteKey, ruleIds: [rule.id], quiet: true }).catch(() => {});
    } catch {
      // Extension reloaded; the settings page can still name it later.
    }
  };

  const undoLastHide = async () => {
    const action = state.undoStack[state.undoStack.length - 1];
    return undoHideByRuleId(action?.ruleId);
  };

  const undoHideByRuleId = async (ruleId) => {
    if (!extensionContextIsValid()) {
      return getStatus();
    }

    const index = state.undoStack.map((action) => action.ruleId).lastIndexOf(ruleId);
    const action = index >= 0 ? state.undoStack[index] : null;
    if (!action) {
      updateToolbar();
      return getStatus();
    }

    state.undoStack = state.undoStack.filter((item) => item.ruleId !== ruleId);
    await updateSite(async (site) => {
      site.rules = site.rules.filter((rule) => rule.id !== action.ruleId);
    });
    await recordActivity("undo", { selector: action.selector, ruleId: action.ruleId, name: action.name || "" });
    updateToolbar();
    if (state.pickerActive) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      refreshHoverFromPoint();
    }
    return getStatus();
  };

  const clearCurrentSite = async () => {
    if (!extensionContextIsValid()) {
      return getStatus();
    }

    await updateSite(async (site) => {
      site.rules = [];
    });
    state.undoStack = [];
    await recordActivity("clear-site");
    return getStatus();
  };

  const getStatus = () => ({
    active: state.pickerActive,
    host: siteKey,
    rulesCount: state.rules.filter((rule) => rule.enabled !== false).length,
    undoCount: state.undoStack.length
  });

  // Remembered on every right-click so the context menu items know what to act on.
  let lastContextTarget = null;
  const onContextMenu = (event) => {
    const element = event.composedPath?.()[0] || event.target;
    lastContextTarget = element instanceof Element ? element : element?.parentElement || null;
  };
  const contextTarget = () =>
    lastContextTarget && lastContextTarget.isConnected && lastContextTarget !== document.documentElement && lastContextTarget !== document.body
      ? lastContextTarget
      : null;

  const onRuntimeMessage = (message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") {
      return false;
    }

    if (message.type === "DH_GET_STATUS") {
      safeSendResponse(sendResponse, getStatus());
      return false;
    }

    if (message.type === "DH_TOGGLE_PICKER") {
      respondWithStatus(togglePicker(), sendResponse);
      return true;
    }

    if (message.type === "DH_UNDO_LAST") {
      respondWithStatus(undoLastHide(), sendResponse);
      return true;
    }

    if (message.type === "DH_CLEAR_SITE_RULES") {
      respondWithStatus(clearCurrentSite(), sendResponse);
      return true;
    }

    // Right-click menu: act on the element the menu was opened on.
    if (message.type === "DH_CONTEXT_HIDE") {
      const target = contextTarget();
      if (!target) {
        safeSendResponse(sendResponse, { ...getStatus(), ok: false });
        return false;
      }
      respondWithStatus(hideElement(target, message.mode === "minimize" ? "minimize" : "hide").then(() => getStatus()), sendResponse);
      return true;
    }

    if (message.type === "DH_CONTEXT_DESCRIBE") {
      const target = contextTarget();
      const selector = target ? buildSelector(resolveRemovalTarget(target)) : "";
      if (!target || !sanitizeSelector(selector)) {
        safeSendResponse(sendResponse, { ok: false });
        return false;
      }
      const naming = nameElement(target, selectorMatches(selector).length || 1);
      safeSendResponse(sendResponse, { ok: true, selector, label: naming.name || describeElement(target) });
      return false;
    }

    return false;
  };

  const onStorageChanged = (changes, area) => {
    if (area !== "local") {
      return;
    }

    if (changes[STRICT_ADS_KEY]) {
      state.globalAdsEnabled = changes[STRICT_ADS_KEY].newValue !== false;
      applyYoutubeAdStyle(
        adBlockingWantedHere()
      );
    }

    if (changes[PAUSED_SITES_KEY]) {
      state.sitePaused = hostIsPaused(changes[PAUSED_SITES_KEY].newValue);
      applyYoutubeAdStyle(adBlockingWantedHere());
    }

    if (changes[YOUTUBE_ADS_KEY]) {
      state.youtubeAdsEnabled = changes[YOUTUBE_ADS_KEY].newValue === true;
      applyYoutubeAdStyle(
        adBlockingWantedHere()
      );
    }

    if (changes[STORE_KEY]) {
      const sites = changes[STORE_KEY].newValue || {};
      applyRules(sites[siteKey]?.rules || []);
    }

    if (changes[UI_PREFS_KEY]) {
      applyUiPrefs(changes[UI_PREFS_KEY].newValue);
    }
  };

  try {
    if (extensionContextIsValid()) {
      chrome.runtime.onMessage.addListener(onRuntimeMessage);
      chrome.storage.onChanged.addListener(onStorageChanged);
      document.addEventListener("contextmenu", onContextMenu, true);
      extensionListenersRegistered = true;
      window.addEventListener("simpl-extension-reinject", markExtensionContextInvalidated);
      extensionReinjectListenerRegistered = true;
    }
  } catch (error) {
    handleExtensionApiError(error);
    // The extension was reloaded while this page still had the old content script.
  }

  loadCurrentSite().catch((error) => {
    handleAsyncError(error);
    // The extension was likely reloaded while this page still had an old content script.
  });
})();
