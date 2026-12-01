// Simpl AI: page-side engine. Scans the page for the AI, applies structured
// actions and CSS with full undo, asks the service worker to run approved
// JavaScript, and re-applies saved presets automatically on matching sites.
(() => {
  "use strict";

  if (globalThis.__SIMPL_AI_CONTENT_LOADED__) {
    return;
  }
  if (!/^https?:$/.test(location.protocol) || !globalThis.SimplAI) {
    return;
  }
  globalThis.__SIMPL_AI_CONTENT_LOADED__ = true;

  const AI = globalThis.SimplAI;
  const { KEYS } = AI;
  const STYLE_PREFIX = "simpl-ai-style-";
  const MARK_ATTR = "data-simpl-ai";
  const UI_TAG = "simpl-ai-ui";

  const state = {
    mods: new Map(), // modId -> modification record
    order: [], // modIds, oldest first
    observer: null,
    tickTimer: 0,
    href: location.href,
    urlTimer: 0,
    settings: { ...AI.DEFAULT_SETTINGS },
    dead: false,
    toastHost: null,
    toastTimer: 0
  };

  const isUiNode = (node) => node?.nodeType === 1 && (node.localName === UI_TAG || node.closest?.(UI_TAG));

  const contextAlive = () => {
    if (state.dead) return false;
    try {
      return Boolean(chrome.runtime?.id);
    } catch {
      return false;
    }
  };

  const shutdown = () => {
    state.dead = true;
    globalThis.__SIMPL_AI_CONTENT_LOADED__ = false;
    clearInterval(state.urlTimer);
    state.observer?.disconnect();
    try {
      chrome.runtime.onMessage.removeListener(onMessage);
      chrome.storage.onChanged.removeListener(onStorageChanged);
    } catch {
      // already detached
    }
  };

  const send = async (message) => {
    if (!contextAlive()) {
      throw new Error("Simpl was updated. Reload this page.");
    }
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (error) {
      if (/context invalidated/i.test(error?.message || "")) {
        shutdown();
      }
      throw error;
    }
  };

  const storageGet = async (area, keys) => {
    if (!contextAlive()) return {};
    try {
      return await chrome.storage[area].get(keys);
    } catch {
      return {};
    }
  };

  // ------------------------------------------------------------ selectors

  const safeQueryAll = (selector) => {
    try {
      return { nodes: [...document.querySelectorAll(selector)].filter((node) => !isUiNode(node)), error: "" };
    } catch (error) {
      return { nodes: [], error: `Invalid selector: ${selector}` };
    }
  };

  const cssEscape = (value) => (window.CSS?.escape ? CSS.escape(value) : String(value).replace(/[^\w-]/g, "\\$&"));

  const looksGenerated = (token) =>
    /^(css|sc|jsx|emotion|svelte|styled|tw)-[\w-]{4,}$/i.test(token) ||
    /[0-9a-f]{6,}/i.test(token) ||
    /^_?[a-z]{1,3}[A-Z0-9_]{4,}$/.test(token) ||
    /\d{3,}/.test(token) ||
    token.length > 40;

  const countMatches = (selector) => {
    try {
      return document.querySelectorAll(selector).length;
    } catch {
      return 0;
    }
  };

  const simpleSelector = (el) => {
    const tag = el.localName;
    if (el.id && !looksGenerated(el.id) && /^[A-Za-z][\w-]*$/.test(el.id)) {
      return `#${cssEscape(el.id)}`;
    }
    const attrSelector = (names) => {
      for (const attr of names) {
        const value = el.getAttribute(attr);
        if (value && value.length <= 60 && !/\d{5,}/.test(value)) {
          return `${tag}[${attr}="${value.replace(/"/g, "\\\"")}"]`;
        }
      }
      return "";
    };
    const testId = attrSelector(["data-testid", "data-test-id", "data-qa", "data-cy"]);
    if (testId) return testId;
    const classes = [...el.classList].filter((c) => !looksGenerated(c) && !c.startsWith("dh-") && !c.startsWith("simpl-")).slice(0, 2);
    if (classes.length) return `${tag}.${classes.map(cssEscape).join(".")}`;
    return attrSelector(["aria-label", "name", "role", "data-id"]) || tag;
  };

  const selectorFor = (el) => {
    let selector = simpleSelector(el);
    if (selector.startsWith("#") || countMatches(selector) === 1) {
      return selector;
    }
    // Climb up to three ancestors to make it more specific.
    let current = el;
    let path = selector;
    for (let depth = 0; depth < 3 && current.parentElement && current.parentElement !== document.documentElement; depth += 1) {
      current = current.parentElement;
      const parent = simpleSelector(current);
      if (parent === "div" || parent === "span") {
        continue;
      }
      path = `${parent} ${path}`;
      if (parent.startsWith("#") || countMatches(path) === 1) {
        return path;
      }
    }
    return path;
  };

  // ------------------------------------------------------------ scanner

  const redact = (text) =>
    String(text || "")
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
      .replace(/\b\d[\d\s-]{7,}\d\b/g, "[number]");

  const directText = (el, max) => {
    let text = "";
    for (const node of el.childNodes) {
      if (node.nodeType === 3) {
        text += node.nodeValue;
        if (text.length > max * 2) break;
      }
    }
    return AI.clampText(redact(text), max);
  };

  const SKIP_TAGS = new Set(["script", "style", "noscript", "template", "link", "meta", "path", "defs", "symbol", "use", "g", "br", "wbr", "source", "track", "head"]);

  const isVisible = (el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      return el.localName === "dialog" ? false : getComputedStyle(el).display === "contents";
    }
    const style = getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none";
  };

  const signature = (el) => `${el.localName}.${[...el.classList].slice(0, 3).join(".")}`;

  const describeNode = (el, limits, includeText) => {
    const parts = [simpleSelector(el)];
    if (el.localName !== parts[0].split(/[.#[]/)[0]) {
      parts[0] = `${el.localName}${parts[0].startsWith("#") ? parts[0] : ""}`;
    }
    const tag = el.localName;
    const bits = [];
    if (el.id) bits.push(`#${el.id}`);
    const classes = [...el.classList].slice(0, 4);
    if (classes.length) bits.push(`.${classes.join(".")}`);
    for (const attr of ["role", "aria-label", "data-testid", "type", "name", "href", "src", "title", "placeholder"]) {
      let value = el.getAttribute(attr);
      if (!value) continue;
      if (attr === "href" || attr === "src") {
        value = value.split("?")[0].slice(0, 70);
      }
      if (attr === "aria-label" || attr === "title" || attr === "placeholder") {
        if (!includeText) continue;
        value = AI.clampText(redact(value), 50);
      }
      bits.push(`[${attr}=${JSON.stringify(value)}]`);
    }
    const style = getComputedStyle(el);
    if (style.position === "fixed" || style.position === "sticky") bits.push(`{${style.position}}`);
    if (style.display === "none") bits.push("{hidden}");
    let line = `${tag}${bits.join("")}`;
    if (includeText && !["html", "body"].includes(tag)) {
      const text = directText(el, limits.text);
      if (text) line += ` "${text}"`;
    }
    return line;
  };

  const buildOutline = (limits, includeText) => {
    const lines = [];
    let count = 0;
    const walk = (el, depth) => {
      if (count >= limits.nodes || depth > limits.depth) return;
      const tag = el.localName;
      if (SKIP_TAGS.has(tag) || isUiNode(el) || el.hasAttribute?.(MARK_ATTR)) return;
      if (tag !== "body" && !isVisible(el)) return;
      const children = [...el.children].filter((child) => !SKIP_TAGS.has(child.localName) && !isUiNode(child));
      // Collapse plain wrappers with a single child to save space.
      const plainWrapper = (tag === "div" || tag === "span") && !el.id && !el.classList.length && children.length === 1 && !directText(el, 5);
      if (!plainWrapper) {
        lines.push(`${"  ".repeat(Math.min(depth, 20))}${describeNode(el, limits, includeText)}`);
        count += 1;
      }
      if (tag === "svg" || tag === "video" || tag === "iframe" || tag === "canvas" || tag === "select") return;
      const nextDepth = plainWrapper ? depth : depth + 1;
      let shown = 0;
      let index = 0;
      while (index < children.length) {
        const child = children[index];
        const sig = signature(child);
        let run = 1;
        while (index + run < children.length && signature(children[index + run]) === sig) run += 1;
        if (shown >= 14) {
          lines.push(`${"  ".repeat(Math.min(nextDepth, 20))}… ${children.length - index} more children`);
          count += 1;
          break;
        }
        walk(child, nextDepth);
        if (run > 2) {
          lines.push(`${"  ".repeat(Math.min(nextDepth, 20))}×${run - 1} more similar ${sig}`);
          count += 1;
          index += run;
        } else {
          index += 1;
        }
        shown += 1;
        if (count >= limits.nodes) break;
      }
    };
    if (document.body) walk(document.body, 0);
    if (count >= limits.nodes) lines.push("… (outline truncated)");
    return lines.join("\n");
  };

  const collectMedia = () =>
    [...document.querySelectorAll("video, audio")].slice(0, 12).map((media) => {
      const rect = media.getBoundingClientRect();
      const src = (media.currentSrc || media.src || "").split("?")[0];
      return {
        selector: selectorFor(media),
        tag: media.localName,
        src: src.startsWith("blob:") ? "blob (streamed)" : src.slice(0, 100),
        duration: Number.isFinite(media.duration) ? Math.round(media.duration) : null,
        currentTime: Math.round(media.currentTime || 0),
        paused: media.paused,
        muted: media.muted,
        volume: Math.round((media.volume || 0) * 100) / 100,
        playbackRate: media.playbackRate,
        loop: media.loop,
        controls: media.controls,
        size: `${Math.round(rect.width)}x${Math.round(rect.height)}`,
        player: (() => {
          const container = media.closest("#movie_player, .html5-video-player, .video-js, .jwplayer, .plyr, .vjs-tech, [class*='player' i]");
          return container && container !== media ? selectorFor(container) : "";
        })()
      };
    });

  const collectOverlays = (includeText) => {
    const found = [];
    const all = document.body ? document.body.querySelectorAll("*") : [];
    const limit = Math.min(all.length, 6000);
    for (let i = 0; i < limit && found.length < 25; i += 1) {
      const el = all[i];
      if (isUiNode(el)) continue;
      const style = getComputedStyle(el);
      if (style.position !== "fixed" && style.position !== "sticky") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 20 || style.display === "none" || style.visibility === "hidden") continue;
      found.push({
        selector: selectorFor(el),
        position: style.position,
        zIndex: style.zIndex,
        box: `${Math.round(rect.left)},${Math.round(rect.top)} ${Math.round(rect.width)}x${Math.round(rect.height)}`,
        text: includeText ? AI.clampText(redact(el.innerText || ""), 80) : ""
      });
    }
    return found;
  };

  const collectInteractive = (includeText) => {
    const buttons = [];
    for (const el of document.querySelectorAll("button, [role='button'], input[type='button'], input[type='submit'], summary")) {
      if (buttons.length >= 50) break;
      if (isUiNode(el) || !isVisible(el)) continue;
      const label = includeText ? AI.clampText(redact(el.getAttribute("aria-label") || el.innerText || el.value || el.title || ""), 40) : "";
      buttons.push(label ? `${selectorFor(el)} "${label}"` : selectorFor(el));
    }
    const inputs = [];
    for (const el of document.querySelectorAll("input, textarea, select, [contenteditable='true']")) {
      if (inputs.length >= 30) break;
      if (isUiNode(el) || el.type === "hidden") continue;
      const type = el.type === "password" ? "password (value never read)" : (el.type || el.localName);
      inputs.push(`${selectorFor(el)} type=${type}${el.placeholder && includeText ? ` placeholder=${JSON.stringify(AI.clampText(el.placeholder, 40))}` : ""}`);
    }
    const forms = [...document.forms].slice(0, 10).map((form) => `${selectorFor(form)} (${form.elements.length} fields)`);
    return {
      buttons,
      inputs,
      forms,
      linkCount: document.links.length
    };
  };

  const collectStyles = () => {
    const sheets = [];
    let inlineStyleTags = 0;
    for (const sheet of document.styleSheets) {
      if (!sheet.href) {
        inlineStyleTags += 1;
        continue;
      }
      if (sheets.length >= 20) continue;
      let rules = "cross-origin";
      try {
        rules = sheet.cssRules.length;
      } catch {
        // cross-origin sheet
      }
      sheets.push(`${sheet.href.split("?")[0].slice(0, 100)} (${rules} rules)`);
    }
    const rootStyle = getComputedStyle(document.documentElement);
    const vars = {};
    // Custom properties declared on :root are only enumerable via the rules.
    try {
      for (const sheet of document.styleSheets) {
        let list;
        try {
          list = sheet.cssRules;
        } catch {
          continue;
        }
        for (const rule of list) {
          if (rule.selectorText && /^(:root|html)\b/.test(rule.selectorText)) {
            for (const prop of rule.style) {
              if (prop.startsWith("--") && Object.keys(vars).length < 30) {
                vars[prop] = rootStyle.getPropertyValue(prop).trim().slice(0, 60);
              }
            }
          }
        }
        if (Object.keys(vars).length >= 30) break;
      }
    } catch {
      // ignore
    }
    const body = document.body ? getComputedStyle(document.body) : rootStyle;
    return {
      font: `${body.fontFamily.slice(0, 80)} ${body.fontSize}`,
      color: body.color,
      background: body.backgroundColor === "rgba(0, 0, 0, 0)" ? rootStyle.backgroundColor : body.backgroundColor,
      colorScheme: rootStyle.colorScheme || "normal",
      prefersDark: matchMedia("(prefers-color-scheme: dark)").matches,
      stylesheets: sheets,
      inlineStyleTags,
      rootVariables: vars
    };
  };

  const collectScripts = () => {
    const external = [];
    let inline = 0;
    let modules = 0;
    for (const script of document.scripts) {
      if (script.type === "module") modules += 1;
      if (script.src) {
        if (external.length < 30) {
          try {
            const url = new URL(script.src);
            external.push(`${url.host}${url.pathname.slice(0, 60)}`);
          } catch {
            // ignore
          }
        }
      } else {
        inline += 1;
      }
    }
    return { external, inlineCount: inline, moduleCount: modules };
  };

  const collectCustomElements = () => {
    const tags = new Map();
    const all = document.body ? document.body.querySelectorAll("*") : [];
    for (let i = 0; i < Math.min(all.length, 8000); i += 1) {
      const tag = all[i].localName;
      if (tag.includes("-") && tag !== UI_TAG && !tag.startsWith("dh-")) {
        tags.set(tag, (tags.get(tag) || 0) + 1);
      }
    }
    return [...tags.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([tag, n]) => `${tag}×${n}`);
  };

  const scanPage = ({ detail = "standard", includeText = true } = {}) => {
    const limits = AI.SCAN_LIMITS[detail] || AI.SCAN_LIMITS.standard;
    const meta = (name) => document.querySelector(`meta[name="${name}"], meta[property="${name}"]`)?.content || "";
    const landmarks = [...document.querySelectorAll("header, nav, main, aside, footer, [role='banner'], [role='navigation'], [role='main'], [role='complementary'], [role='contentinfo'], [role='dialog'], dialog[open]")]
      .filter((el) => !isUiNode(el))
      .slice(0, 25)
      .map((el) => `${el.localName}${el.getAttribute("role") ? `[role=${el.getAttribute("role")}]` : ""} → ${selectorFor(el)}${isVisible(el) ? "" : " (hidden)"}`);
    const headings = includeText
      ? [...document.querySelectorAll("h1, h2, h3")].slice(0, 25).map((h) => `${h.localName} "${AI.clampText(redact(h.innerText), 70)}" → ${selectorFor(h)}`)
      : [];
    const iframes = [...document.querySelectorAll("iframe")].slice(0, 15).map((frame) => {
      const rect = frame.getBoundingClientRect();
      let host = "";
      try {
        host = new URL(frame.src, location.href).host;
      } catch {
        // ignore
      }
      return `${selectorFor(frame)} host=${host || "inline"} ${Math.round(rect.width)}x${Math.round(rect.height)}`;
    });
    return {
      // Origin and path only: query strings can carry reset tokens or OAuth codes.
      url: `${location.origin}${location.pathname}`.slice(0, 300),
      title: AI.clampText(document.title, 120),
      lang: document.documentElement.lang || "",
      viewport: `${innerWidth}x${innerHeight}`,
      pageHeight: document.documentElement.scrollHeight,
      meta: {
        description: includeText ? AI.clampText(meta("description"), 160) : "",
        generator: meta("generator"),
        siteName: meta("og:site_name"),
        themeColor: meta("theme-color")
      },
      styles: collectStyles(),
      landmarks,
      headings,
      outline: buildOutline(limits, includeText),
      interactive: collectInteractive(includeText),
      media: collectMedia(),
      overlays: collectOverlays(includeText),
      iframes,
      scripts: collectScripts(),
      customElements: collectCustomElements(),
      shadowRoots: [...(document.body?.querySelectorAll("*") || [])].slice(0, 8000).filter((el) => el.shadowRoot && !isUiNode(el)).length,
      activeModifications: activeList().map((mod) => mod.label)
    };
  };

  // Outline of a few chosen elements: where they sit and what is inside them.
  const describeElements = (selectors, { detail = "standard", includeText = true } = {}) => {
    const limits = AI.SCAN_LIMITS[detail] || AI.SCAN_LIMITS.standard;
    const out = [];
    for (const selector of (Array.isArray(selectors) ? selectors : []).slice(0, 25)) {
      const { nodes, error } = safeQueryAll(selector);
      if (error || !nodes.length) {
        out.push({ selector, count: 0, path: "", outline: error ? `invalid selector: ${error}` : "not on the page right now" });
        continue;
      }
      const el = nodes[0];
      const path = [];
      for (let current = el.parentElement; current && current !== document.body && path.length < 6; current = current.parentElement) {
        path.unshift(simpleSelector(current));
      }
      const lines = [];
      const walk = (node, depth) => {
        if (lines.length >= 40 || depth > 3) return;
        if (SKIP_TAGS.has(node.localName) || isUiNode(node)) return;
        lines.push(`${"  ".repeat(depth)}${describeNode(node, limits, includeText)}`);
        if (["svg", "video", "iframe", "canvas", "select"].includes(node.localName)) return;
        const children = [...node.children];
        children.slice(0, 10).forEach((child) => walk(child, depth + 1));
        if (children.length > 10) lines.push(`${"  ".repeat(depth + 1)}… ${children.length - 10} more children`);
      };
      walk(el, 0);
      out.push({ selector, count: nodes.length, path: path.join(" > "), outline: lines.join("\n") });
    }
    return out;
  };

  // ------------------------------------------------------------ executor

  const records = (action) => {
    if (!action._records) action._records = new Map();
    return action._records;
  };

  // The inline value each property had before any Simpl AI change touched it,
  // so modifications can be undone in any order without clobbering each other.
  const styleOriginals = new WeakMap();

  const setStyle = (el, record, prop, value, important = true) => {
    if (!record.styles) record.styles = {};
    let originals = styleOriginals.get(el);
    if (!originals) {
      originals = {};
      styleOriginals.set(el, originals);
    }
    if (!(prop in originals)) {
      originals[prop] = [el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)];
    }
    if (!(prop in record.styles)) {
      record.styles[prop] = originals[prop];
    }
    if (el.style.getPropertyValue(prop) !== value || (important && el.style.getPropertyPriority(prop) !== "important")) {
      el.style.setProperty(prop, value, important ? "important" : "");
    }
  };

  const restoreStyles = (el, record) => {
    const originals = styleOriginals.get(el) || {};
    for (const prop of Object.keys(record.styles || {})) {
      const [value, priority] = originals[prop] || record.styles[prop];
      if (value) {
        el.style.setProperty(prop, value, priority);
      } else {
        el.style.removeProperty(prop);
      }
    }
    if (el.getAttribute("style") === "") {
      el.removeAttribute("style");
    }
  };

  const placeNode = (node, target, position) => {
    if (position === "before") target.before(node);
    else if (position === "after") target.after(node);
    else if (position === "prepend") target.prepend(node);
    else target.append(node);
  };

  const mediaReapply = (action, el, record) => {
    const value = action.value;
    switch (action.op) {
      case "playbackRate":
        if (Number.isFinite(value) && value > 0 && Math.abs(el.playbackRate - value) > 0.001) el.playbackRate = Math.min(16, value);
        break;
      case "mute":
        if (!el.muted) el.muted = true;
        break;
      case "unmute":
        if (el.muted) el.muted = false;
        break;
      case "volume":
        if (Number.isFinite(value)) el.volume = Math.max(0, Math.min(1, value > 1 ? value / 100 : value));
        break;
      case "loop":
        el.loop = true;
        break;
      case "noLoop":
        el.loop = false;
        break;
      case "showControls":
        el.controls = true;
        break;
      case "hideControls":
        el.controls = false;
        break;
      default:
        break;
    }
    record.reapplied = (record.reapplied || 0) + 1;
  };

  const revealElement = (el, record) => {
    if (el.hasAttribute("hidden")) el.removeAttribute("hidden");
    if (getComputedStyle(el).display === "none") setStyle(el, record, "display", "revert");
    if (getComputedStyle(el).display === "none") setStyle(el, record, "display", "block");
    if (getComputedStyle(el).visibility === "hidden") setStyle(el, record, "visibility", "visible");
  };

  // Applies one action to one element. Returns true when something changed.
  const applyToElement = (action, el, mod) => {
    const map = records(action);
    if (map.has(el)) {
      const existing = map.get(el);
      // Re-assert idempotent visual changes that the site may have reverted.
      if (action.type === "hide") setStyle(el, existing, "display", "none");
      if (action.type === "show") revealElement(el, existing);
      if (action.type === "style") {
        for (const [prop, value] of Object.entries(action.styles)) setStyle(el, existing, prop, value, action.important);
      }
      if (action.type === "media" && existing.persistent) mediaReapply(action, el, existing);
      return false;
    }
    const record = {};
    switch (action.type) {
      case "hide":
        setStyle(el, record, "display", "none");
        break;
      case "show":
        record.hiddenAttr = el.hasAttribute("hidden");
        revealElement(el, record);
        break;
      case "remove":
        record.parent = el.parentNode;
        record.next = el.nextSibling;
        el.remove();
        break;
      case "style":
        for (const [prop, value] of Object.entries(action.styles)) setStyle(el, record, prop, value, action.important);
        break;
      case "addClass":
        record.added = action.className.split(" ").filter((c) => !el.classList.contains(c));
        el.classList.add(...record.added);
        break;
      case "removeClass":
        record.removed = action.className.split(" ").filter((c) => el.classList.contains(c));
        el.classList.remove(...record.removed);
        break;
      case "setText":
        record.children = [...el.childNodes];
        el.textContent = action.text;
        break;
      case "setAttribute":
        record.had = el.hasAttribute(action.name);
        record.old = el.getAttribute(action.name);
        el.setAttribute(action.name, action.value);
        break;
      case "removeAttribute":
        record.had = el.hasAttribute(action.name);
        record.old = el.getAttribute(action.name);
        el.removeAttribute(action.name);
        break;
      case "click":
        el.click();
        break;
      case "move": {
        const target = safeQueryAll(action.target).nodes[0];
        if (!target || target === el || el.contains(target)) return false;
        record.parent = el.parentNode;
        record.next = el.nextSibling;
        placeNode(el, target, action.position);
        break;
      }
      case "insertElement": {
        const node = document.createElement(action.tag);
        node.setAttribute(MARK_ATTR, mod.id);
        if (action.text) node.textContent = action.text;
        for (const [name, value] of Object.entries(action.attributes || {})) node.setAttribute(name, value);
        for (const [prop, value] of Object.entries(action.styles || {})) node.style.setProperty(prop, value);
        placeNode(node, el, action.position);
        record.inserted = node;
        break;
      }
      case "media": {
        record.prev = { playbackRate: el.playbackRate, muted: el.muted, volume: el.volume, loop: el.loop, controls: el.controls, paused: el.paused, currentTime: el.currentTime };
        record.oneShot = ["pause", "play", "seek", "skip"].includes(action.op);
        const value = action.value;
        if (action.op === "pause") el.pause?.();
        else if (action.op === "play") el.play?.().catch(() => {});
        else if (action.op === "seek" && Number.isFinite(value)) el.currentTime = Math.max(0, value);
        else if (action.op === "skip" && Number.isFinite(value)) el.currentTime = Math.max(0, el.currentTime + value);
        else if (action.op === "pictureInPicture") {
          el.requestPictureInPicture?.().catch(() => {});
          record.pip = true;
        } else {
          record.persistent = true;
          mediaReapply(action, el, record);
          // Sites like YouTube reset these when a new video loads.
          record.listener = () => mediaReapply(action, el, record);
          for (const type of ["loadedmetadata", "play", "ratechange", "volumechange"]) el.addEventListener(type, record.listener);
        }
        break;
      }
      default:
        return false;
    }
    map.set(el, record);
    return true;
  };

  const undoElement = (action, el, record) => {
    switch (action.type) {
      case "hide":
      case "style":
        restoreStyles(el, record);
        break;
      case "show":
        restoreStyles(el, record);
        if (record.hiddenAttr) el.setAttribute("hidden", "");
        break;
      case "remove":
      case "move":
        if (record.parent?.isConnected !== false && record.parent) {
          try {
            record.parent.insertBefore(el, record.next && record.next.parentNode === record.parent ? record.next : null);
          } catch {
            // the original parent is gone
          }
        }
        break;
      case "addClass":
        el.classList.remove(...(record.added || []));
        break;
      case "removeClass":
        el.classList.add(...(record.removed || []));
        break;
      case "setText":
        el.replaceChildren(...(record.children || []));
        break;
      case "setAttribute":
      case "removeAttribute":
        if (record.had) el.setAttribute(action.name, record.old ?? "");
        else el.removeAttribute(action.name);
        break;
      case "insertElement":
        record.inserted?.remove();
        break;
      case "media":
        if (record.listener) {
          for (const type of ["loadedmetadata", "play", "ratechange", "volumechange"]) el.removeEventListener(type, record.listener);
        }
        if (record.persistent && record.prev) {
          try {
            el.playbackRate = record.prev.playbackRate;
            el.muted = record.prev.muted;
            el.volume = record.prev.volume;
            el.loop = record.prev.loop;
            el.controls = record.prev.controls;
          } catch {
            // ignore
          }
        }
        if (record.oneShot && record.prev) {
          try {
            if (action.op === "seek" || action.op === "skip") el.currentTime = record.prev.currentTime;
            if (record.prev.paused && !el.paused) el.pause();
            else if (!record.prev.paused && el.paused) el.play?.().catch(() => {});
          } catch {
            // ignore
          }
        }
        if (record.pip && document.pictureInPictureElement === el) document.exitPictureInPicture?.().catch(() => {});
        break;
      default:
        break;
    }
  };

  const runAction = (action, mod) => {
    if (action.type === "scroll") {
      if (!action._done) {
        if (action.selector) {
          const { nodes, error } = safeQueryAll(action.selector);
          // Keep retrying until the target exists; only then count it as done.
          if (!nodes[0]) return { matched: 0, error };
          action._prevY = scrollY;
          action._done = true;
          nodes[0].scrollIntoView({ behavior: "smooth", block: "start" });
          return { matched: 1, error: "" };
        }
        action._prevY = scrollY;
        action._done = true;
        scrollTo({ top: action.y ?? 0, behavior: "smooth" });
      }
      return { matched: 1, error: "" };
    }
    const { nodes, error } = safeQueryAll(action.selector);
    const targets = action.all === false ? nodes.slice(0, 1) : nodes;
    let changed = 0;
    for (const el of targets) {
      if (el.hasAttribute(MARK_ATTR) && action.type !== "insertElement") continue;
      // One-shot actions run once per element; click with repeat keeps watching for new ones.
      if (applyToElement(action, el, mod)) changed += 1;
    }
    action._matched = Math.max(action._matched || 0, records(action).size, nodes.length ? 1 : 0);
    return { matched: nodes.length, changed, error };
  };

  const ensureCss = (mod) => {
    if (!mod.css) return;
    const id = `${STYLE_PREFIX}${mod.id}`;
    let style = document.getElementById(id);
    if (!style) {
      style = document.createElement("style");
      style.id = id;
      style.setAttribute(MARK_ATTR, mod.id);
      style.textContent = mod.css;
      (document.head || document.documentElement).appendChild(style);
    } else if (!style.isConnected) {
      (document.head || document.documentElement).appendChild(style);
    }
  };

  const persistentActive = () => state.order.some((id) => state.mods.get(id)?.persist);

  const tick = () => {
    state.tickTimer = 0;
    for (const id of state.order) {
      const mod = state.mods.get(id);
      if (!mod?.persist) continue;
      ensureCss(mod);
      for (const action of mod.actions) {
        if (action.persist === false || action.type === "scroll") continue;
        if (action.type === "click" && !action.repeat) continue;
        runAction(action, mod);
      }
    }
  };

  const scheduleTick = () => {
    if (!state.tickTimer) state.tickTimer = setTimeout(tick, 120);
  };

  const ensureObserver = () => {
    if (state.observer || !persistentActive()) return;
    state.observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.addedNodes.length || mutation.type === "attributes") {
          scheduleTick();
          return;
        }
      }
    });
    state.observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class", "hidden"] });
  };

  const stopObserverIfIdle = () => {
    if (state.observer && !persistentActive()) {
      state.observer.disconnect();
      state.observer = null;
    }
  };

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const runJavaScript = async (code, label) => {
    if (!code) return null;
    try {
      const result = await send({ type: "SIMPL_AI_RUN_JS", code, label });
      return result || { ok: false, error: "No response from Simpl." };
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  };

  const applyPlan = async (plan, { label = "", presetId = "", kind = "preview", runJs = true, waitForElements = true } = {}) => {
    const { plan: clean } = AI.normalizePlan(plan, { request: label });
    const mod = {
      id: AI.randomId("mod"),
      label: label || clean.title,
      presetId,
      kind,
      appliedAt: Date.now(),
      persist: clean.persist,
      css: clean.css,
      js: clean.js,
      undoJs: clean.undoJs,
      jsRan: false,
      actions: clean.actions.map((action) => ({ ...action }))
    };
    state.mods.set(mod.id, mod);
    state.order.push(mod.id);
    ensureCss(mod);

    const report = { actions: [], css: Boolean(mod.css), js: null };
    for (const action of mod.actions) {
      const result = runAction(action, mod);
      report.actions.push({ type: action.type, selector: action.selector || "", optional: Boolean(action.optional), ...result });
    }

    // Give late-loading pages a moment before calling something "not found".
    if (waitForElements) {
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const missing = report.actions.filter((entry) => !entry.matched && !entry.error && entry.type !== "scroll");
        if (!missing.length) break;
        await wait(250);
        mod.actions.forEach((action, index) => {
          if (!report.actions[index].matched && !report.actions[index].error) {
            Object.assign(report.actions[index], runAction(action, mod));
          }
        });
      }
    }

    if (mod.js && runJs) {
      report.js = await runJavaScript(mod.js, mod.label);
      mod.jsRan = Boolean(report.js?.ok);
    }
    ensureObserver();

    const unmatched = report.actions.filter((entry) => !entry.matched && !entry.optional && entry.type !== "scroll");
    report.unmatched = unmatched.length;
    report.errors = [
      ...report.actions.filter((entry) => entry.error).map((entry) => entry.error),
      ...(report.js && !report.js.ok ? [`JavaScript: ${report.js.error}`] : [])
    ];
    report.ok = !report.errors.length && !unmatched.length;
    mod.report = report;
    return { ok: true, modId: mod.id, report, label: mod.label };
  };

  // After an undo, put back what the still-active changes set on shared elements.
  const reassertRemaining = () => {
    for (const id of state.order) {
      const other = state.mods.get(id);
      if (!other) continue;
      for (const action of other.actions) {
        if (!["hide", "show", "style"].includes(action.type)) continue;
        for (const el of records(action).keys()) applyToElement(action, el, other);
      }
    }
  };

  const undoMod = async (modId) => {
    const mod = state.mods.get(modId);
    if (!mod) return { ok: false, error: "That change is no longer active on this page." };
    state.mods.delete(modId);
    state.order = state.order.filter((id) => id !== modId);
    for (const action of [...mod.actions].reverse()) {
      if (action.type === "scroll" && action._done) {
        scrollTo({ top: action._prevY || 0 });
        continue;
      }
      const entries = [...records(action).entries()].reverse();
      for (const [el, record] of entries) undoElement(action, el, record);
      records(action).clear();
    }
    document.getElementById(`${STYLE_PREFIX}${mod.id}`)?.remove();
    reassertRemaining();
    let needsReload = false;
    let jsUndo = null;
    if (mod.jsRan) {
      if (mod.undoJs) {
        jsUndo = await runJavaScript(mod.undoJs, `Undo ${mod.label}`);
        needsReload = !jsUndo?.ok;
      } else {
        needsReload = true;
      }
    }
    stopObserverIfIdle();
    return { ok: true, needsReload, jsUndo };
  };

  const activeList = () =>
    state.order.map((id) => state.mods.get(id)).filter(Boolean).map((mod) => ({
      modId: mod.id,
      label: mod.label,
      presetId: mod.presetId,
      kind: mod.kind,
      appliedAt: mod.appliedAt,
      hasJs: Boolean(mod.js),
      ok: mod.report?.ok !== false,
      unmatched: mod.report?.unmatched || 0
    }));

  // Which parts of a preset still find their elements (used by AI repair).
  const diagnosePlan = (plan) => {
    const { plan: clean } = AI.normalizePlan(plan);
    return clean.actions.map((action) => {
      if (!action.selector) return { type: action.type, selector: "", matched: null };
      const { nodes, error } = safeQueryAll(action.selector);
      return { type: action.type, selector: action.selector, matched: nodes.length, error, target: action.target ? safeQueryAll(action.target).nodes.length : undefined };
    });
  };

  // ------------------------------------------------------------ presets

  const writeStatus = async (presetId, status) => {
    if (!contextAlive()) return;
    try {
      const data = await chrome.storage.local.get(KEYS.presetStatus);
      const map = data[KEYS.presetStatus] || {};
      map[presetId] = { ...status, at: new Date().toISOString(), url: `${location.origin}${location.pathname}`.slice(0, 200) };
      await chrome.storage.local.set({ [KEYS.presetStatus]: map });
    } catch {
      // ignore
    }
  };

  const runPreset = async (preset, kind = "preset") => {
    const result = await applyPlan(preset, { label: preset.title, presetId: preset.id, kind });
    await writeStatus(preset.id, {
      ok: result.report.ok,
      unmatched: result.report.unmatched,
      errors: result.report.errors.slice(0, 5),
      matched: result.report.actions.map((entry) => entry.matched)
    });
    return result;
  };

  // Storage changes and URL changes can arrive together; run one pass at a time.
  let presetQueue = Promise.resolve();
  const syncPresetsWithUrl = (options) => {
    presetQueue = presetQueue.then(() => syncPresetsOnce(options)).catch(() => {});
    return presetQueue;
  };

  const syncPresetsOnce = async ({ initial = false } = {}) => {
    if (!contextAlive()) return;
    const [local, sync] = await Promise.all([storageGet("local", KEYS.presets), storageGet("sync", KEYS.settings)]);
    state.settings = { ...AI.DEFAULT_SETTINGS, ...(sync[KEYS.settings] || {}) };
    const presets = AI.presetsForUrl(local[KEYS.presets], location.href);
    // Imported presets with JavaScript wait until the user has reviewed the code.
    const wanted = new Map(presets.filter((p) => p.enabled && p.autoRun && state.settings.autoRunPresets && !(p.needsReview && p.js)).map((p) => [p.id, p]));

    // Undo auto-run presets that no longer apply (SPA navigation, edits, disabling).
    for (const mod of activeList()) {
      if (mod.kind !== "auto") continue;
      const preset = wanted.get(mod.presetId);
      if (!preset) {
        await undoMod(mod.modId);
      } else if (state.mods.get(mod.modId)?.presetUpdatedAt !== preset.updatedAt) {
        await undoMod(mod.modId);
      } else {
        wanted.delete(mod.presetId);
      }
    }
    // Presets the user applied by hand stay until they undo them.
    for (const mod of activeList()) {
      if (mod.kind === "preset") wanted.delete(mod.presetId);
    }

    const applied = [];
    for (const preset of wanted.values()) {
      const result = await runPreset(preset, "auto");
      const mod = state.mods.get(result.modId);
      if (mod) mod.presetUpdatedAt = preset.updatedAt;
      applied.push({ preset, report: result.report, warn: false });
    }
    if (!applied.length) return;
    await markNewlyMissing(applied);
    if (state.settings.showPresetToast && (initial || applied.some((item) => item.warn))) {
      showToast(applied);
    }
  };

  // The warning only appears when more parts are missing on this page than
  // the last time the preset ran here. The first run on a page sets the count.
  const markNewlyMissing = async (applied) => {
    if (!contextAlive()) return;
    try {
      const url = `${location.origin}${location.pathname}`;
      const data = await chrome.storage.local.get(KEYS.missingBaseline);
      let map = data[KEYS.missingBaseline] || {};
      for (const item of applied) {
        const count = item.report.errors.length ? Math.max(1, item.report.unmatched) : item.report.unmatched;
        const result = AI.noteMissingCount(map, { presetId: item.preset.id, url, count, version: item.preset.updatedAt || "" });
        map = result.map;
        item.warn = result.notify;
        item.previousMissing = result.previous;
        item.missing = count;
      }
      await chrome.storage.local.set({ [KEYS.missingBaseline]: map });
    } catch {
      // Without storage, stay quiet rather than warn on every visit.
    }
  };

  // ------------------------------------------------------------ toast

  const showToast = (applied) => {
    try {
      if (!state.toastHost) {
        state.toastHost = document.createElement(UI_TAG);
        const shadow = state.toastHost.attachShadow({ mode: "open" });
        shadow.innerHTML = `
          <style>
            :host { all: initial; position: fixed; right: 16px; bottom: 16px; z-index: 2147483646; font-family: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
            .toast { display: flex; align-items: center; gap: 10px; max-width: 360px; padding: 9px 10px 9px 12px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; color: #0f172a; box-shadow: 0 10px 30px rgba(15, 23, 42, 0.16); font-size: 12.5px; line-height: 1.35; opacity: 0; transform: translateY(8px); transition: opacity 160ms ease, transform 160ms ease; }
            .toast.show { opacity: 1; transform: none; }
            .dot { flex: 0 0 auto; width: 8px; height: 8px; border-radius: 50%; background: #38a3d1; }
            .toast.warn .dot { background: #f59e0b; }
            .text { flex: 1; min-width: 0; }
            .text strong { font-weight: 650; }
            button { appearance: none; border: 1px solid #e2e8f0; border-radius: 7px; background: #f8fafc; color: #0f172a; font: 600 12px/1 inherit; padding: 6px 9px; cursor: pointer; }
            button:hover { background: #f1f5f9; border-color: #cbd5e1; }
            .close { border: 0; background: transparent; color: #64748b; padding: 4px 6px; font-size: 14px; }
          </style>
          <div class="toast" role="status"><span class="dot"></span><span class="text"></span><button class="action" type="button"></button><button class="close" type="button" aria-label="Close">×</button></div>`;
        (document.body || document.documentElement).appendChild(state.toastHost);
      }
      const shadow = state.toastHost.shadowRoot;
      const toast = shadow.querySelector(".toast");
      const text = shadow.querySelector(".text");
      const action = shadow.querySelector(".action");
      const close = shadow.querySelector(".close");
      const broken = applied.filter((item) => item.warn);
      toast.classList.toggle("warn", broken.length > 0);
      text.replaceChildren();
      const strong = document.createElement("strong");
      if (broken.length) {
        strong.textContent = `“${broken[0].preset.title}”`;
        const before = broken[0].previousMissing || 0;
        const now = broken[0].missing || 0;
        text.append("Simpl: ", strong, ` now can't find ${now} part${now === 1 ? "" : "s"} of this page (was ${before}).`);
        action.textContent = "Fix with AI";
        action.onclick = () => {
          send({ type: "SIMPL_AI_OPEN_PANEL", focusPresetId: broken[0].preset.id }).catch(() => {});
          hideToast();
        };
      } else {
        strong.textContent = applied.length === 1 ? `“${applied[0].preset.title}”` : `${applied.length} presets`;
        text.append("Simpl applied ", strong, ".");
        action.textContent = "Undo";
        action.onclick = async () => {
          for (const mod of activeList().filter((m) => m.kind === "auto")) await undoMod(mod.modId);
          hideToast();
        };
      }
      close.onclick = hideToast;
      requestAnimationFrame(() => toast.classList.add("show"));
      clearTimeout(state.toastTimer);
      state.toastTimer = setTimeout(hideToast, broken.length ? 9000 : 4500);
    } catch {
      // never break the page over a toast
    }
  };

  const hideToast = () => {
    const toast = state.toastHost?.shadowRoot?.querySelector(".toast");
    toast?.classList.remove("show");
    setTimeout(() => {
      state.toastHost?.remove();
      state.toastHost = null;
    }, 200);
  };

  // ------------------------------------------------------------ highlight

  const flash = (selector) => {
    const { nodes, error } = safeQueryAll(selector);
    if (error) return { ok: false, error, count: 0 };
    nodes.slice(0, 30).forEach((el) => {
      const prevOutline = [el.style.getPropertyValue("outline"), el.style.getPropertyPriority("outline")];
      const prevOffset = [el.style.getPropertyValue("outline-offset"), el.style.getPropertyPriority("outline-offset")];
      el.style.setProperty("outline", "3px solid #38a3d1", "important");
      el.style.setProperty("outline-offset", "2px", "important");
      setTimeout(() => {
        prevOutline[0] ? el.style.setProperty("outline", ...prevOutline) : el.style.removeProperty("outline");
        prevOffset[0] ? el.style.setProperty("outline-offset", ...prevOffset) : el.style.removeProperty("outline-offset");
      }, 1400);
    });
    nodes[0]?.scrollIntoView({ block: "center", behavior: "smooth" });
    return { ok: true, count: nodes.length };
  };

  // ------------------------------------------------------------ messages

  const handle = async (message) => {
    switch (message.type) {
      case "SIMPL_AI_PING":
        return { ok: true, url: location.href, host: location.hostname, active: activeList() };
      case "SIMPL_AI_SCAN":
        return { ok: true, scan: scanPage(message) };
      case "SIMPL_AI_DESCRIBE":
        return { ok: true, elements: describeElements(message.selectors, message) };
      case "SIMPL_AI_APPLY":
        return applyPlan(message.plan, { label: message.label, presetId: message.presetId || "", kind: message.kind || "preview", runJs: message.runJs !== false });
      case "SIMPL_AI_RUN_PRESET": {
        const data = await storageGet("local", KEYS.presets);
        const preset = data[KEYS.presets]?.[message.presetId];
        if (!preset || preset.deleted) return { ok: false, error: "Preset not found." };
        if (preset.needsReview && preset.js) {
          return { ok: false, error: "This imported preset contains JavaScript. Review it in Settings → Presets → Edit before running it." };
        }
        for (const mod of activeList().filter((m) => m.presetId === preset.id)) await undoMod(mod.modId);
        return runPreset(preset, "preset");
      }
      case "SIMPL_AI_UNDO":
        return undoMod(message.modId);
      case "SIMPL_AI_UNDO_PRESET": {
        let needsReload = false;
        for (const mod of activeList().filter((m) => m.presetId === message.presetId)) {
          const result = await undoMod(mod.modId);
          needsReload = needsReload || result.needsReload;
        }
        return { ok: true, needsReload };
      }
      case "SIMPL_AI_UNDO_ALL": {
        let needsReload = false;
        for (const mod of [...activeList()].reverse()) {
          const result = await undoMod(mod.modId);
          needsReload = needsReload || result.needsReload;
        }
        return { ok: true, needsReload };
      }
      case "SIMPL_AI_LIST_ACTIVE":
        return { ok: true, active: activeList() };
      case "SIMPL_AI_DIAGNOSE":
        return { ok: true, diagnosis: diagnosePlan(message.plan) };
      case "SIMPL_AI_FLASH":
        return flash(message.selector);
      default:
        return null;
    }
  };

  function onMessage(message, _sender, sendResponse) {
    if (!message || typeof message.type !== "string" || !message.type.startsWith("SIMPL_AI_") || message.target === "background") {
      return false;
    }
    handle(message)
      .then((result) => {
        if (result !== null) sendResponse(result);
      })
      .catch((error) => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  }

  function onStorageChanged(changes, area) {
    if ((area === "local" && changes[KEYS.presets]) || (area === "sync" && changes[KEYS.settings])) {
      syncPresetsWithUrl().catch(() => {});
    }
  }

  try {
    chrome.runtime.onMessage.addListener(onMessage);
    chrome.storage.onChanged.addListener(onStorageChanged);
  } catch {
    shutdown();
    return;
  }
  window.addEventListener("simpl-extension-reinject", shutdown, { once: true });
  window.addEventListener("simpl-ai-reinject", shutdown, { once: true });

  // Single-page apps change the URL without reloading; re-check presets.
  state.urlTimer = setInterval(() => {
    if (!contextAlive()) {
      shutdown();
      return;
    }
    if (location.href !== state.href) {
      state.href = location.href;
      syncPresetsWithUrl().catch(() => {});
    }
  }, 800);

  syncPresetsWithUrl({ initial: true }).catch(() => {});
})();
