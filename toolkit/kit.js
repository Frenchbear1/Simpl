// Simpl Tools: the shared on-page UI kit and tool registry.
// Injected on demand (never on every page) by toolkit/tools-background.js, together
// with the file of the tool being opened. Every tool draws inside its own shadow root
// so page styles can't leak in, and uses the same look as Simpl's picker toolbar.
(() => {
  "use strict";
  if (globalThis.SimplKit) return;

  const ACCENTS = { blue: "#38a3d1", violet: "#8b5cf6", green: "#22c55e", orange: "#f97316", pink: "#ec4899" };
  const HOST_TAG = "simpl-tool-ui";
  const prefs = { theme: "", accent: ACCENTS.blue };

  const readPrefs = async () => {
    try {
      const data = await chrome.storage.local.get("simpl_ui_prefs");
      const p = data.simpl_ui_prefs || {};
      prefs.theme = p.theme === "light" || p.theme === "dark" ? p.theme : "";
      prefs.accent = ACCENTS[p.accent] || (/^#[0-9a-f]{3,8}$/i.test(p.accent || "") ? p.accent : ACCENTS.blue);
      for (const host of document.querySelectorAll(HOST_TAG)) applyPrefs(host);
    } catch {
      // Extension context can go away after an update; keep defaults.
    }
  };
  const applyPrefs = (host) => {
    host.style.setProperty("--accent", prefs.accent);
    if (prefs.theme) host.dataset.theme = prefs.theme;
    else delete host.dataset.theme;
  };
  readPrefs();

  // ------------------------------------------------------------ icons (24px stroke icons)
  const ICONS = {
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
    download: '<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    sparkle: '<path d="M12 3l1.8 4.9L18.7 9.7l-4.9 1.8L12 16.4l-1.8-4.9L5.3 9.7l4.9-1.8z"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/>',
    play: '<path d="M7 5v14l12-7z"/>',
    pause: '<path d="M8 5v14M16 5v14"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    record: '<circle cx="12" cy="12" r="6"/>',
    minus: '<path d="M5 12h14"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    rotate: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>',
    pdf: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/><path d="M9.5 13h5M9.5 16.5h5"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    cursor: '<path d="M5 4l6.5 16 2.3-6.7L20.5 11z"/>',
    up: '<path d="m6 15 6-6 6 6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    grip: '<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>'
  };
  const icon = (name, size = 15) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${ICONS[name] || ""}</svg>`;

  // ------------------------------------------------------------ base styles
  const BASE_CSS = `
    :host {
      all: initial;
      --accent: #38a3d1;
      --ink: #0f172a; --ink-2: #334155; --muted: #64748b;
      --line: rgba(15, 23, 42, 0.1); --surface: rgba(255, 255, 255, 0.97); --surface-2: #f4f6f9;
      --hover: rgba(15, 23, 42, 0.06); --danger: #be123c; --good: #16a34a;
      --shadow: 0 1px 2px rgba(15, 23, 42, 0.06), 0 18px 48px rgba(15, 23, 42, 0.22);
      position: fixed; inset: 0; z-index: 2147483646; pointer-events: none;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 13px; line-height: 1.4; color: var(--ink); color-scheme: light;
    }
    @media (prefers-color-scheme: dark) {
      :host(:not([data-theme="light"])) {
        --ink: #e8edf3; --ink-2: #c3ccd7; --muted: #8b97a7; --line: rgba(255, 255, 255, 0.1);
        --surface: rgba(22, 28, 37, 0.97); --surface-2: #1d2430; --hover: rgba(255, 255, 255, 0.07);
        --danger: #fb7185; --good: #4ade80; color-scheme: dark;
        --shadow: 0 1px 2px rgba(0, 0, 0, 0.3), 0 18px 48px rgba(0, 0, 0, 0.45);
      }
    }
    :host([data-theme="dark"]) {
      --ink: #e8edf3; --ink-2: #c3ccd7; --muted: #8b97a7; --line: rgba(255, 255, 255, 0.1);
      --surface: rgba(22, 28, 37, 0.97); --surface-2: #1d2430; --hover: rgba(255, 255, 255, 0.07);
      --danger: #fb7185; --good: #4ade80; color-scheme: dark;
      --shadow: 0 1px 2px rgba(0, 0, 0, 0.3), 0 18px 48px rgba(0, 0, 0, 0.45);
    }
    *, *::before, *::after { box-sizing: border-box; }
    [hidden] { display: none !important; }
    svg { fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; flex: 0 0 auto; }

    .panel {
      position: fixed; top: 16px; right: 16px; width: 360px; max-width: calc(100vw - 24px);
      max-height: calc(100vh - 32px); display: flex; flex-direction: column;
      background: var(--surface); color: var(--ink); border: 1px solid var(--line); border-radius: 16px;
      box-shadow: var(--shadow); backdrop-filter: blur(16px) saturate(1.4); pointer-events: auto; overflow: hidden;
      animation: kit-in 220ms cubic-bezier(.2, .9, .3, 1.1);
    }
    @keyframes kit-in { from { opacity: 0; transform: translateY(-8px) scale(.98); } }
    .panel-head { display: flex; align-items: center; gap: 9px; padding: 11px 10px 10px 14px; cursor: grab; user-select: none; border-bottom: 1px solid var(--line); }
    .panel-head:active { cursor: grabbing; }
    .panel-icon { width: 28px; height: 28px; border-radius: 9px; display: grid; place-items: center; color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, transparent); }
    .panel-title { flex: 1; min-width: 0; }
    .panel-title strong { display: block; font-size: 13.5px; font-weight: 650; letter-spacing: -0.01em; }
    .panel-title small { display: block; color: var(--muted); font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .panel-body { padding: 12px 14px; overflow: auto; flex: 1; min-height: 0; }
    .panel-foot { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; padding: 10px 14px; border-top: 1px solid var(--line); }
    .panel-foot .grow { flex: 1; }

    button, .btn {
      appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      border: 1px solid var(--line); background: transparent; color: var(--ink-2); border-radius: 999px;
      min-height: 30px; padding: 0 12px; font: 600 12.5px/1 inherit; font-family: inherit; cursor: pointer;
      transition: background 140ms ease, color 140ms ease, transform 120ms ease, border-color 140ms ease; white-space: nowrap;
    }
    button:hover:not(:disabled) { background: var(--hover); color: var(--ink); }
    button:active:not(:disabled) { transform: scale(.96); }
    button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    button:disabled { opacity: .4; cursor: not-allowed; }
    button.primary { background: var(--accent); border-color: transparent; color: #fff; }
    button.primary:hover:not(:disabled) { background: color-mix(in srgb, var(--accent) 86%, #000); color: #fff; }
    button.ghost { border-color: transparent; }
    button.icon { width: 30px; padding: 0; border-color: transparent; }
    button.danger { color: var(--danger); }
    button.on { background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent); border-color: color-mix(in srgb, var(--accent) 40%, transparent); }

    input[type="text"], input[type="number"], input[type="search"], select, textarea {
      font: inherit; color: var(--ink); background: var(--surface-2); border: 1px solid var(--line); border-radius: 10px;
      padding: 7px 10px; min-height: 32px; width: 100%;
    }
    textarea { resize: vertical; min-height: 64px; }
    label.row { display: flex; align-items: center; gap: 8px; margin: 6px 0; color: var(--ink-2); cursor: pointer; }
    label.row input[type="checkbox"] { accent-color: var(--accent); width: 15px; height: 15px; margin: 0; }
    .field { display: grid; gap: 5px; margin: 8px 0; }
    .field > span { font-size: 11.5px; font-weight: 600; color: var(--muted); }
    .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .muted { color: var(--muted); }
    .small { font-size: 11.5px; }
    .hint { color: var(--muted); font-size: 12px; margin: 4px 0 8px; }
    .seg { display: inline-flex; padding: 2px; border-radius: 999px; background: var(--hover); gap: 2px; }
    .seg button { border: 0; min-height: 26px; padding: 0 10px; color: var(--muted); }
    .seg button.on { background: var(--surface); color: var(--ink); box-shadow: 0 1px 3px rgba(15, 23, 42, .16); }
    .list { display: grid; gap: 4px; margin: 6px 0; }
    .item { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 10px; background: var(--surface-2); min-width: 0; }
    .item .grow { flex: 1; min-width: 0; }
    .item .t { display: block; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .item .u { display: block; color: var(--muted); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .badge { display: inline-flex; align-items: center; min-width: 20px; height: 20px; padding: 0 7px; border-radius: 999px; background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent); font-size: 11.5px; font-weight: 700; }
    .empty { text-align: center; color: var(--muted); padding: 18px 8px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }

    .bar {
      position: fixed; top: 14px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 2px;
      max-width: calc(100vw - 16px); padding: 5px; background: var(--surface); color: var(--ink);
      border: 1px solid var(--line); border-radius: 999px; box-shadow: var(--shadow); pointer-events: auto;
      backdrop-filter: blur(16px) saturate(1.5); animation: kit-in 220ms cubic-bezier(.2, .9, .3, 1.1);
    }
    .bar button { border-color: transparent; }
    .bar .status { display: flex; align-items: center; gap: 7px; padding: 0 10px 0 6px; color: var(--ink-2); font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    .bar .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 25%, transparent); animation: kit-pulse 1.6s ease-in-out infinite; flex: 0 0 auto; }
    .bar .dot.rec { background: #ef4444; box-shadow: 0 0 0 3px rgba(239, 68, 68, .25); }
    .bar .sep { width: 1px; height: 18px; margin: 0 3px; background: var(--line); }
    @keyframes kit-pulse { 50% { box-shadow: 0 0 0 6px transparent; } }

    .toast {
      position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); padding: 9px 16px; border-radius: 999px;
      background: #0f172a; color: #fff; font-weight: 600; box-shadow: 0 10px 30px rgba(2, 6, 23, .3); pointer-events: none;
      animation: kit-toast 2.6s ease forwards; white-space: nowrap; max-width: calc(100vw - 32px); overflow: hidden; text-overflow: ellipsis;
    }
    @keyframes kit-toast { 0% { opacity: 0; translate: 0 8px; } 8%, 85% { opacity: 1; translate: 0 0; } 100% { opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { .panel, .bar, .toast { animation: none; } .bar .dot { animation: none; } }
  `;

  // ------------------------------------------------------------ helpers
  const h = (tag, attrs = {}, ...children) => {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === undefined || value === null || value === false) continue;
      if (key === "class") el.className = value;
      else if (key === "html") el.innerHTML = value;
      else if (key === "text") el.textContent = value;
      else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value);
      else if (key === "style" && typeof value === "object") Object.assign(el.style, value);
      else el.setAttribute(key, value === true ? "" : String(value));
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      el.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return el;
  };
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const safeName = (name, fallback = "download") => (String(name || "").replace(/[\\/:*?"<>|~\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100) || fallback);

  const download = (filename, data, mime = "text/plain;charset=utf-8") => {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    (document.body || document.documentElement).append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };

  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
      (document.body || document.documentElement).append(area);
      area.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      area.remove();
      return ok;
    }
  };

  const send = (message) => new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        void chrome.runtime.lastError;
        resolve(response || { ok: false, error: "Simpl didn't answer. Reload the page and try again." });
      });
    } catch (error) {
      resolve({ ok: false, error: "Simpl was updated. Reload the page to keep using this tool." });
    }
  });

  // One shadow host per tool, so tools can be open side by side and close on their own.
  const createHost = (toolId, extraCss = "") => {
    document.querySelector(`${HOST_TAG}[data-tool="${toolId}"]`)?.remove();
    const host = document.createElement(HOST_TAG);
    host.dataset.tool = toolId;
    applyPrefs(host);
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = BASE_CSS + extraCss;
    shadow.append(style);
    document.documentElement.append(host);
    return { host, shadow };
  };

  const isOurs = (node) => {
    for (let el = node; el; el = el.parentNode || el.host) {
      if (el.nodeType === 1 && (el.localName === HOST_TAG || el.localName === "dh-distraction-hider-ui")) return true;
      if (el === document) return false;
    }
    return false;
  };

  const makeDraggable = (panel, handle) => {
    let drag = null;
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || event.target.closest("button, input, select, textarea, a")) return;
      const rect = panel.getBoundingClientRect();
      drag = { id: event.pointerId, dx: event.clientX - rect.left, dy: event.clientY - rect.top };
      handle.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    handle.addEventListener("pointermove", (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const rect = panel.getBoundingClientRect();
      panel.style.left = `${clamp(event.clientX - drag.dx, 4, innerWidth - rect.width - 4)}px`;
      panel.style.top = `${clamp(event.clientY - drag.dy, 4, innerHeight - 40)}px`;
      panel.style.right = "auto";
      panel.style.bottom = "auto";
      panel.style.transform = "none";
    });
    const end = () => {
      drag = null;
    };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };

  // A floating card. Returns its parts plus close().
  const panel = ({ tool, title, subtitle = "", iconSvg = "", width = 360, css = "", onClose, position } = {}) => {
    const { host, shadow } = createHost(tool, css);
    const closeBtn = h("button", { class: "icon", type: "button", title: "Close", "aria-label": "Close", html: icon("close") });
    const titleEl = h("strong", { text: title });
    const subEl = h("small", { text: subtitle });
    const head = h("div", { class: "panel-head" },
      h("span", { class: "panel-icon", html: iconSvg }),
      h("div", { class: "panel-title" }, titleEl, subEl),
      closeBtn);
    const body = h("div", { class: "panel-body" });
    const foot = h("div", { class: "panel-foot", hidden: true });
    const root = h("div", { class: "panel", role: "dialog", "aria-label": title, style: { width: `${width}px` } }, head, body, foot);
    if (position === "left") {
      root.style.right = "auto";
      root.style.left = "16px";
    }
    shadow.append(root);
    makeDraggable(root, head);
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      host.remove();
      try {
        onClose?.();
      } catch {
        // ignore
      }
    };
    closeBtn.addEventListener("click", close);
    return {
      host, shadow, root, head, body, foot, close,
      setTitle: (text) => { titleEl.textContent = text; },
      setSubtitle: (text) => { subEl.textContent = text; },
      isClosed: () => closed
    };
  };

  let toastHost = null;
  const toast = (message) => {
    if (!toastHost || !toastHost.host.isConnected) toastHost = createHost("toast");
    toastHost.shadow.querySelectorAll(".toast").forEach((el) => el.remove());
    const el = h("div", { class: "toast", role: "status", text: message });
    toastHost.shadow.append(el);
    setTimeout(() => el.remove(), 2700);
  };

  // Escape closes the most recently opened tool.
  const escStack = [];
  const onEscape = (fn) => {
    escStack.push(fn);
    return () => {
      const i = escStack.lastIndexOf(fn);
      if (i >= 0) escStack.splice(i, 1);
    };
  };
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !escStack.length) return;
    const fn = escStack[escStack.length - 1];
    event.stopPropagation();
    event.preventDefault();
    fn();
  }, true);

  // A short CSS selector good enough to find an element again on this page.
  const cssPath = (el) => {
    if (!(el instanceof Element)) return "";
    const parts = [];
    for (let e = el; e && e.nodeType === 1 && e !== document.documentElement; e = e.parentElement) {
      if (e.id && /^[A-Za-z][\w-]*$/.test(e.id) && !/\d{4,}/.test(e.id)) {
        parts.unshift(`#${CSS.escape(e.id)}`);
        break;
      }
      let part = e.localName;
      const parent = e.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.localName === e.localName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(e) + 1})`;
      }
      parts.unshift(part);
    }
    return parts.join(" > ");
  };

  // A highlight box that follows an element, used by several pickers.
  const highlighter = (shadow, { color } = {}) => {
    const box = h("div", { style: {
      position: "fixed", left: "0", top: "0", width: "0", height: "0", display: "none", pointerEvents: "none",
      border: `2px solid ${color || "var(--accent)"}`, borderRadius: "6px", zIndex: "1",
      background: `color-mix(in srgb, ${color || "var(--accent)"} 10%, transparent)`, boxSizing: "border-box",
      transition: "all 60ms cubic-bezier(.2,.8,.2,1)"
    } });
    const label = h("span", { style: {
      position: "absolute", left: "-2px", top: "-28px", whiteSpace: "nowrap", color: "#fff", background: "#0f172a",
      borderRadius: "7px", padding: "4px 8px", font: "600 11.5px/1.3 Inter, system-ui, sans-serif", maxWidth: "420px",
      overflow: "hidden", textOverflow: "ellipsis"
    } });
    box.append(label);
    shadow.append(box);
    return {
      show(rect, text = "") {
        if (!rect) return this.hide();
        Object.assign(box.style, { display: "block", left: `${rect.left - 2}px`, top: `${rect.top - 2}px`, width: `${rect.width + 4}px`, height: `${rect.height + 4}px` });
        label.textContent = text;
        label.style.display = text ? "block" : "none";
        label.style.top = rect.top < 34 ? `${rect.height + 8}px` : "-28px";
      },
      hide() { box.style.display = "none"; },
      remove() { box.remove(); }
    };
  };

  // ------------------------------------------------------------ registry
  const tools = new Map();
  const active = new Map();
  const SimplTools = {
    register(id, def) {
      tools.set(id, def);
    },
    async start(id, options = {}) {
      const def = tools.get(id);
      if (!def) return { ok: false, error: `Unknown tool: ${id}` };
      if (active.has(id) && def.toggle !== false && !options.keepOpen) {
        SimplTools.stop(id);
        return { ok: true, stopped: true };
      }
      SimplTools.stop(id);
      let instance;
      try {
        instance = (await def.start(options)) || {};
      } catch (error) {
        toast(error?.message || "That tool couldn't start on this page.");
        return { ok: false, error: error?.message || String(error) };
      }
      if (instance.oneShot) return { ok: true, ...(instance.result || {}) };
      active.set(id, instance);
      const unEsc = instance.noEscape ? () => {} : onEscape(() => SimplTools.stop(id));
      instance.__unEsc = unEsc;
      return { ok: true };
    },
    stop(id) {
      const instance = active.get(id);
      if (!instance) return;
      active.delete(id);
      instance.__unEsc?.();
      try {
        instance.stop?.();
      } catch {
        // ignore
      }
    },
    // Tools call this when the user closes them from their own UI.
    closed(id) {
      const instance = active.get(id);
      if (!instance) return;
      active.delete(id);
      instance.__unEsc?.();
    },
    isActive: (id) => active.has(id),
    has: (id) => tools.has(id)
  };

  globalThis.SimplTools = SimplTools;
  globalThis.SimplKit = Object.freeze({
    h, esc, icon, ICONS, sleep, clamp, safeName, download, copy, send, createHost, panel, toast,
    onEscape, isOurs, cssPath, highlighter, makeDraggable, prefs, HOST_TAG
  });
})();
