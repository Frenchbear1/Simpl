// Simpl AI: shared, dependency-free logic used by the service worker, the
// side panel, the options page and the page content script (and by the Node
// tests in tools/). Nothing here touches the network or the DOM.
(() => {
  "use strict";

  const root = typeof globalThis !== "undefined" ? globalThis : self;
  if (root.SimplAI) {
    return;
  }

  const KEYS = Object.freeze({
    // chrome.storage.local (this computer only)
    providers: "simpl_ai_providers", // { [providerId]: { apiKey, baseUrl, model, testedAt } }
    presets: "simpl_ai_presets", // { [presetId]: preset | tombstone }
    presetStatus: "simpl_ai_preset_status", // { [presetId]: last run result }, never synced
    keyVault: "simpl_ai_key_vault", // { salt, keyRaw } derived AES key for encrypted key sync
    driveState: "simpl_ai_drive_state", // { connected, fileId, lastSyncAt, lastError, email }
    history: "simpl_ai_history", // recent requests on this computer
    missingBaseline: "simpl_ai_missing_baseline", // { "presetId|url": { count, version } } parts not found per page
    // chrome.storage.sync (lightweight, follows the Chrome profile)
    settings: "simpl_ai_settings",
    encryptedKeys: "simpl_ai_keys_encrypted",
    presetChunkMeta: "simpl_ai_presets_sync_meta",
    presetChunkPrefix: "simpl_ai_presets_sync_"
  });

  const CATEGORIES = Object.freeze([
    "Ads & clutter",
    "Layout",
    "Appearance",
    "Reading",
    "Video & media",
    "Accessibility",
    "Productivity",
    "Privacy",
    "Other"
  ]);

  const DEFAULT_SETTINGS = Object.freeze({
    activeProvider: "",
    models: {}, // { [providerId]: modelId } mirrored to sync so other computers pick the same model
    autoRunPresets: true,
    showPresetToast: true,
    confirmJavaScript: true,
    allowJavaScript: true,
    scanDetail: "standard", // "quick" | "standard" | "deep"
    contextMode: "focused", // "focused" sends only the relevant parts of the page, "full" sends the whole scan
    includeTextSnippets: true,
    syncPresetsWithChrome: true,
    syncHiddenWithChrome: true,
    syncKeysEncrypted: false,
    googleClientId: "",
    updatedAt: ""
  });

  const SCAN_LIMITS = Object.freeze({
    quick: { nodes: 160, depth: 7, chars: 14000, globals: 60, text: 50 },
    standard: { nodes: 420, depth: 10, chars: 32000, globals: 120, text: 70 },
    deep: { nodes: 900, depth: 14, chars: 64000, globals: 220, text: 90 }
  });

  // Structured actions the content script knows how to apply and undo.
  const ACTION_TYPES = Object.freeze({
    hide: { selector: true },
    show: { selector: true },
    remove: { selector: true },
    style: { selector: true },
    addClass: { selector: true },
    removeClass: { selector: true },
    setText: { selector: true },
    setAttribute: { selector: true },
    removeAttribute: { selector: true },
    click: { selector: true },
    move: { selector: true },
    insertElement: { selector: true },
    media: { selector: false },
    scroll: { selector: false },
    css: { selector: false }
  });

  const MEDIA_OPS = Object.freeze([
    "playbackRate", "mute", "unmute", "volume", "pause", "play", "loop",
    "noLoop", "seek", "skip", "pictureInPicture", "showControls", "hideControls"
  ]);

  const INSERT_TAGS = Object.freeze([
    "div", "span", "p", "a", "button", "strong", "em", "small", "section",
    "aside", "h1", "h2", "h3", "h4", "ul", "ol", "li", "hr", "br", "label", "img"
  ]);

  const SAFE_ATTRIBUTE = /^(?!on)[a-z][a-z0-9_:.-]*$/i;
  const UNSAFE_URL = /^\s*(javascript|vbscript|data:text\/html)/i;

  const nowIso = () => new Date().toISOString();

  // Keeps origin + path; query strings and fragments can hold tokens.
  const stripQuery = (url) => {
    try {
      const parsed = new URL(url);
      return `${parsed.origin}${parsed.pathname}`.slice(0, 300);
    } catch {
      return "";
    }
  };
  const randomId = (prefix = "p") =>
    `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

  const clampText = (value, max) => {
    const text = String(value ?? "").replace(/\s+/g, " ").trim();
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  };

  const isPlainObject = (value) =>
    Boolean(value) && typeof value === "object" && !Array.isArray(value);

  // ---------------------------------------------------------------- hosts

  const normalizeHost = (host) =>
    String(host || "").trim().toLowerCase().replace(/^\*\./, "").replace(/^www\./, "").replace(/\.$/, "");

  const defaultScopeFor = (url) => {
    try {
      const parsed = new URL(url);
      return { host: normalizeHost(parsed.hostname), includeSubdomains: true, pathPrefix: "" };
    } catch {
      return { host: "", includeSubdomains: true, pathPrefix: "" };
    }
  };

  const normalizeScope = (scope, fallbackUrl = "") => {
    const base = isPlainObject(scope) ? scope : {};
    const fallback = defaultScopeFor(fallbackUrl);
    let pathPrefix = String(base.pathPrefix || "").trim();
    if (pathPrefix && !pathPrefix.startsWith("/")) {
      pathPrefix = `/${pathPrefix}`;
    }
    return {
      host: normalizeHost(base.host || fallback.host),
      includeSubdomains: base.includeSubdomains !== false,
      pathPrefix: pathPrefix === "/" ? "" : pathPrefix
    };
  };

  const scopeMatchesUrl = (scope, url) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    if (!/^https?:$/.test(parsed.protocol)) {
      return false;
    }
    const host = normalizeHost(parsed.hostname);
    const wanted = normalizeHost(scope?.host);
    if (!wanted) {
      return false;
    }
    const hostOk = host === wanted || (scope.includeSubdomains !== false && host.endsWith(`.${wanted}`));
    if (!hostOk) {
      return false;
    }
    return !scope.pathPrefix || parsed.pathname.startsWith(scope.pathPrefix);
  };

  const describeScope = (scope) => {
    if (!scope?.host) {
      return "No website";
    }
    const host = scope.includeSubdomains !== false ? `${scope.host} (and subdomains)` : scope.host;
    return scope.pathPrefix ? `${host}, pages under ${scope.pathPrefix}` : host;
  };

  // -------------------------------------------------------------- actions

  const cleanSelector = (value) => {
    const selector = String(value || "").trim();
    if (!selector || selector.length > 600) {
      return "";
    }
    return selector;
  };

  const cleanStyleObject = (value) => {
    const out = {};
    if (!isPlainObject(value)) {
      return out;
    }
    for (const [key, raw] of Object.entries(value).slice(0, 40)) {
      const prop = String(key).trim().replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
      if (!/^-{0,2}[a-z][a-z0-9-]*$/.test(prop)) {
        continue;
      }
      const val = String(raw ?? "").slice(0, 400);
      if (/expression\s*\(|javascript:/i.test(val)) {
        continue;
      }
      out[prop] = val;
    }
    return out;
  };

  // Returns { action, warning } — action is null when it cannot be used.
  const normalizeAction = (input) => {
    if (!isPlainObject(input)) {
      return { action: null, warning: "Skipped an action that was not an object." };
    }
    const type = String(input.type || "").trim();
    const spec = ACTION_TYPES[type];
    if (!spec) {
      return { action: null, warning: `Skipped unknown action type "${type || "?"}".` };
    }
    const action = { type };
    const selector = cleanSelector(input.selector);
    if (spec.selector && !selector) {
      return { action: null, warning: `Skipped a ${type} action without a selector.` };
    }
    if (selector) {
      action.selector = selector;
    }
    if (input.all === false) {
      action.all = false;
    }
    if (input.persist === false) {
      action.persist = false;
    }
    if (input.optional === true) {
      action.optional = true;
    }
    if (input.note) {
      action.note = clampText(input.note, 160);
    }

    switch (type) {
      case "style": {
        action.styles = cleanStyleObject(input.styles || input.style || input.value);
        action.important = input.important !== false;
        if (!Object.keys(action.styles).length) {
          return { action: null, warning: "Skipped a style action with no usable CSS properties." };
        }
        break;
      }
      case "addClass":
      case "removeClass": {
        const classes = String(input.className || input.value || "").split(/\s+/).filter((c) => /^[\w-]+$/.test(c));
        if (!classes.length) {
          return { action: null, warning: `Skipped a ${type} action without a class name.` };
        }
        action.className = classes.join(" ");
        break;
      }
      case "setText":
        action.text = String(input.text ?? input.value ?? "").slice(0, 2000);
        break;
      case "setAttribute":
      case "removeAttribute": {
        const name = String(input.name || input.attribute || "").trim();
        if (!SAFE_ATTRIBUTE.test(name)) {
          return { action: null, warning: `Skipped attribute "${name}" because event handler attributes are not allowed.` };
        }
        action.name = name;
        if (type === "setAttribute") {
          const value = String(input.value ?? "").slice(0, 2000);
          if (/^(href|src|action|formaction|srcdoc)$/i.test(name) && UNSAFE_URL.test(value)) {
            return { action: null, warning: "Skipped an attribute containing a script URL." };
          }
          if (/^srcdoc$/i.test(name)) {
            return { action: null, warning: "Skipped a srcdoc attribute." };
          }
          action.value = value;
        }
        break;
      }
      case "click":
        action.repeat = input.repeat === true; // keep clicking when the element reappears (e.g. "Skip" buttons)
        break;
      case "move": {
        const target = cleanSelector(input.target);
        if (!target) {
          return { action: null, warning: "Skipped a move action without a target." };
        }
        action.target = target;
        action.position = ["before", "after", "prepend", "append"].includes(input.position) ? input.position : "append";
        break;
      }
      case "insertElement": {
        const tag = String(input.tag || "div").toLowerCase();
        if (!INSERT_TAGS.includes(tag)) {
          return { action: null, warning: `Skipped inserting a <${tag}> element.` };
        }
        action.tag = tag;
        action.text = String(input.text ?? "").slice(0, 2000);
        action.position = ["before", "after", "prepend", "append"].includes(input.position) ? input.position : "after";
        action.styles = cleanStyleObject(input.styles || input.style);
        const attrs = {};
        if (isPlainObject(input.attributes)) {
          for (const [name, value] of Object.entries(input.attributes).slice(0, 12)) {
            const text = String(value ?? "").slice(0, 1000);
            if (SAFE_ATTRIBUTE.test(name) && !UNSAFE_URL.test(text) && !/^srcdoc$/i.test(name)) {
              attrs[name] = text;
            }
          }
        }
        action.attributes = attrs;
        break;
      }
      case "media": {
        const op = String(input.op || input.operation || "").trim();
        if (!MEDIA_OPS.includes(op)) {
          return { action: null, warning: `Skipped unknown media operation "${op}".` };
        }
        action.op = op;
        if (!action.selector) {
          action.selector = "video, audio";
        }
        const value = Number(input.value);
        if (Number.isFinite(value)) {
          action.value = value;
        }
        break;
      }
      case "scroll":
        if (Number.isFinite(Number(input.y))) {
          action.y = Number(input.y);
        }
        break;
      case "css": {
        const css = String(input.css || input.value || "");
        if (!css.trim()) {
          return { action: null, warning: "Skipped an empty css action." };
        }
        action.css = css.slice(0, 40000);
        break;
      }
      default:
        break;
    }
    return { action, warning: "" };
  };

  // Flags patterns in generated JavaScript that deserve the user's attention.
  const RISK_PATTERNS = [
    [/\bdocument\.cookie\b/, "reads or writes cookies"],
    [/\b(localStorage|sessionStorage|indexedDB)\b/, "touches the site's stored data"],
    [/\b(fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource)\b/, "makes network requests"],
    [/\b(eval|Function)\s*\(/, "builds code at runtime"],
    [/\.submit\s*\(|requestSubmit/, "submits a form"],
    [/type\s*=\s*["']?password|\[type=["']?password/i, "touches password fields"],
    [/\b(location\.(href|assign|replace)|window\.open)\b/, "navigates away or opens windows"],
    [/\bchrome\.|browser\./, "references extension APIs"],
    [/import\s*\(|<script/i, "loads more scripts"]
  ];

  const scanJavaScriptRisks = (code) => {
    const text = String(code || "");
    const risks = [];
    for (const [pattern, label] of RISK_PATTERNS) {
      if (pattern.test(text)) {
        risks.push(label);
      }
    }
    return risks;
  };

  const guessCategory = (text) => {
    const value = String(text || "").toLowerCase();
    const table = [
      ["Ads & clutter", /\b(ad|ads|sponsor|banner|popup|pop-up|cookie|clutter|distract|promo|recommend|sidebar|shorts|notification)\b/],
      ["Video & media", /\b(video|audio|player|playback|speed|volume|mute|caption|subtitle|stream|autoplay|music)\b/],
      ["Reading", /\b(read|article|text|font|width|line height|typography|reader)\b/],
      ["Accessibility", /\b(contrast|accessib|bigger|larger text|zoom|dyslex|focus outline|screen reader)\b/],
      ["Appearance", /\b(dark|theme|color|colour|background|style|rounded|look)\b/],
      ["Layout", /\b(layout|move|column|grid|header|footer|wide|center|position|rearrange)\b/],
      ["Privacy", /\b(privacy|track|blur|hide my|personal|avatar)\b/],
      ["Productivity", /\b(shortcut|button|auto|faster|skip|open in|download|copy|count|timer)\b/]
    ];
    for (const [category, pattern] of table) {
      if (pattern.test(value)) {
        return category;
      }
    }
    return "Other";
  };

  const normalizeCategory = (value, fallbackText = "") => {
    const text = String(value || "").trim().toLowerCase();
    const match = CATEGORIES.find((category) => category.toLowerCase() === text) ||
      CATEGORIES.find((category) => text && category.toLowerCase().includes(text.split(/\s|&/)[0]));
    return match || guessCategory(`${value} ${fallbackText}`);
  };

  const titleFromRequest = (request) => {
    const text = clampText(request, 60).replace(/[.?!]+$/, "");
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : "Website modification";
  };

  // A "plan" is what the AI returns and what a preset stores.
  const normalizePlan = (input, { request = "", allowJavaScript = true } = {}) => {
    const warnings = [];
    const source = isPlainObject(input) ? input : {};
    const actions = [];
    const rawActions = Array.isArray(source.actions) ? source.actions.slice(0, 80) : [];
    for (const raw of rawActions) {
      const { action, warning } = normalizeAction(raw);
      if (action) {
        actions.push(action);
      }
      if (warning) {
        warnings.push(warning);
      }
    }

    let css = typeof source.css === "string" ? source.css.slice(0, 60000) : "";
    for (const action of actions.filter((item) => item.type === "css")) {
      css = `${css}\n${action.css}`.trim();
    }
    const finalActions = actions.filter((item) => item.type !== "css");

    let js = typeof source.js === "string" ? source.js.trim().slice(0, 60000) : "";
    let undoJs = typeof source.undoJs === "string" ? source.undoJs.trim().slice(0, 20000) : "";
    if (js && !allowJavaScript) {
      warnings.push("JavaScript was left out because JavaScript modifications are turned off in Simpl's AI settings.");
      js = "";
      undoJs = "";
    }

    const summaryText = `${source.title || ""} ${source.description || ""} ${request}`;
    const plan = {
      title: clampText(source.title, 70) || titleFromRequest(request),
      category: normalizeCategory(source.category, summaryText),
      description: clampText(source.description || source.summary, 400),
      summary: clampText(source.summary || source.description, 600),
      actions: finalActions,
      css: css.trim(),
      js,
      undoJs,
      persist: source.persist !== false,
      runAt: source.runAt === "start" ? "start" : "idle",
      confidence: Number.isFinite(Number(source.confidence)) ? Math.max(0, Math.min(1, Number(source.confidence))) : null,
      question: clampText(source.question || source.needsMoreInfo, 400),
      warnings: [
        ...(Array.isArray(source.warnings) ? source.warnings.map((w) => clampText(w, 240)).filter(Boolean).slice(0, 8) : []),
        ...warnings
      ],
      jsRisks: scanJavaScriptRisks(js)
    };
    const empty = !plan.actions.length && !plan.css && !plan.js;
    return { plan, empty };
  };

  // Pulls the first JSON object out of a model reply (handles ```json fences and chatter).
  const extractJson = (text) => {
    const raw = String(text || "").trim();
    if (!raw) {
      throw new Error("The AI returned an empty reply.");
    }
    const attempts = [raw];
    const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) {
      attempts.push(fence[1]);
    }
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start !== -1 && end > start) {
      attempts.push(raw.slice(start, end + 1));
    }
    for (const attempt of attempts) {
      try {
        const value = JSON.parse(attempt);
        if (isPlainObject(value)) {
          return value;
        }
      } catch {
        // try the next candidate
      }
    }
    // Last resort: balanced-brace scan from the first "{".
    if (start !== -1) {
      let depth = 0;
      let inString = false;
      let escaped = false;
      for (let i = start; i < raw.length; i += 1) {
        const ch = raw[i];
        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (ch === "\\") {
            escaped = true;
          } else if (ch === "\"") {
            inString = false;
          }
          continue;
        }
        if (ch === "\"") {
          inString = true;
        } else if (ch === "{") {
          depth += 1;
        } else if (ch === "}") {
          depth -= 1;
          if (depth === 0) {
            try {
              return JSON.parse(raw.slice(start, i + 1));
            } catch {
              break;
            }
          }
        }
      }
    }
    throw new Error("The AI reply was not valid JSON. Try again or pick a stronger model.");
  };

  // -------------------------------------------------------------- presets

  const PRESET_VERSION = 1;

  const createPreset = ({ plan, url, request = "", scope, provider = "", model = "" }) => {
    const time = nowIso();
    return normalizePreset({
      id: randomId("preset"),
      version: PRESET_VERSION,
      title: plan.title,
      category: plan.category,
      description: plan.description || plan.summary,
      request,
      scope: scope || defaultScopeFor(url),
      enabled: true,
      autoRun: true,
      actions: plan.actions,
      css: plan.css,
      js: plan.js,
      undoJs: plan.undoJs,
      persist: plan.persist,
      runAt: plan.runAt,
      createdAt: time,
      updatedAt: time,
      source: { provider, model, url: stripQuery(url) },
      history: []
    }, url);
  };

  const normalizePreset = (input, fallbackUrl = "") => {
    if (!isPlainObject(input) || !input.id) {
      return null;
    }
    if (input.deleted) {
      return { id: String(input.id), deleted: true, updatedAt: input.updatedAt || nowIso() };
    }
    const { plan } = normalizePlan(input, { request: input.request || input.title });
    return {
      id: String(input.id),
      version: PRESET_VERSION,
      title: plan.title,
      category: plan.category,
      description: clampText(input.description, 400),
      request: clampText(input.request, 600),
      scope: normalizeScope(input.scope, fallbackUrl || input.source?.url || ""),
      enabled: input.enabled !== false,
      autoRun: input.autoRun !== false,
      actions: plan.actions,
      css: plan.css,
      js: plan.js,
      undoJs: plan.undoJs,
      persist: plan.persist,
      runAt: plan.runAt,
      createdAt: input.createdAt || nowIso(),
      updatedAt: input.updatedAt || nowIso(),
      source: isPlainObject(input.source) ? {
        provider: String(input.source.provider || ""),
        model: String(input.source.model || ""),
        url: stripQuery(input.source.url)
      } : { provider: "", model: "", url: "" },
      repairedAt: input.repairedAt || "",
      needsReview: input.needsReview === true && Boolean(plan.js),
      history: Array.isArray(input.history) ? input.history.slice(0, 3).map((entry) => ({
        savedAt: entry.savedAt || "",
        reason: clampText(entry.reason, 80),
        actions: Array.isArray(entry.actions) ? entry.actions : [],
        css: String(entry.css || ""),
        js: String(entry.js || ""),
        undoJs: String(entry.undoJs || "")
      })) : []
    };
  };

  const snapshotForHistory = (preset, reason) => ({
    savedAt: nowIso(),
    reason,
    actions: preset.actions,
    css: preset.css,
    js: preset.js,
    undoJs: preset.undoJs
  });

  const duplicatePreset = (preset) => {
    const time = nowIso();
    return normalizePreset({
      ...preset,
      id: randomId("preset"),
      title: clampText(`${preset.title} (copy)`, 70),
      createdAt: time,
      updatedAt: time,
      history: []
    });
  };

  const livePresets = (map) =>
    Object.values(isPlainObject(map) ? map : {}).filter((preset) => preset && !preset.deleted);

  const presetsForUrl = (map, url) =>
    livePresets(map)
      .filter((preset) => scopeMatchesUrl(preset.scope, url))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));

  // Newest edit wins per preset; deletions travel as tombstones.
  const mergePresetMaps = (...maps) => {
    const merged = {};
    for (const map of maps) {
      if (!isPlainObject(map)) {
        continue;
      }
      for (const [id, raw] of Object.entries(map)) {
        const preset = normalizePreset({ ...raw, id });
        if (!preset) {
          continue;
        }
        const current = merged[id];
        if (!current || Date.parse(preset.updatedAt || 0) > Date.parse(current.updatedAt || 0)) {
          merged[id] = preset;
        }
      }
    }
    // Drop tombstones older than 60 days so the map does not grow forever.
    const cutoff = Date.now() - 60 * 24 * 60 * 60 * 1000;
    for (const [id, preset] of Object.entries(merged)) {
      if (preset.deleted && Date.parse(preset.updatedAt || 0) < cutoff) {
        delete merged[id];
      }
    }
    return merged;
  };

  const presetMapsEqual = (a, b) => {
    const ka = Object.keys(a || {}).sort();
    const kb = Object.keys(b || {}).sort();
    if (ka.join("|") !== kb.join("|")) {
      return false;
    }
    return ka.every((id) => a[id]?.updatedAt === b[id]?.updatedAt && Boolean(a[id]?.deleted) === Boolean(b[id]?.deleted));
  };

  const EXPORT_FORMAT = "simpl-ai-presets";

  const exportPresets = (presets) => ({
    format: EXPORT_FORMAT,
    version: 1,
    exportedAt: nowIso(),
    presets: presets.filter((preset) => preset && !preset.deleted).map((preset) => {
      const copy = { ...preset };
      delete copy.history;
      return copy;
    })
  });

  // Accepts our export format, a bare array, or a single preset. Imports get
  // fresh ids when they collide with a different existing preset.
  const parsePresetImport = (data, existingMap = {}) => {
    let list = [];
    if (Array.isArray(data)) {
      list = data;
    } else if (isPlainObject(data) && Array.isArray(data.presets)) {
      list = data.presets;
    } else if (isPlainObject(data) && (data.actions || data.css || data.js)) {
      list = [data];
    } else {
      throw new Error("This file does not contain Simpl presets.");
    }
    const imported = [];
    for (const raw of list.slice(0, 2000)) {
      if (!isPlainObject(raw)) {
        continue;
      }
      let id = String(raw.id || randomId("preset"));
      if (existingMap[id] && !existingMap[id].deleted) {
        id = randomId("preset");
      }
      const preset = normalizePreset({ ...raw, id, needsReview: Boolean(raw.js), updatedAt: nowIso(), createdAt: raw.createdAt || nowIso() });
      if (preset && !preset.deleted && preset.scope.host) {
        // Shared JavaScript never runs on its own: it waits for the user to review it.
        if (preset.js) preset.autoRun = false;
        imported.push(preset);
      }
    }
    if (!imported.length) {
      throw new Error("No usable presets were found in this file.");
    }
    return imported;
  };

  // Splits a string into Chrome Sync-sized pieces (8 KB per item limit, keys included).
  // Chrome counts each item as its JSON encoding, where quotes and backslashes
  // grow, so a piece is shortened until its encoded size fits.
  const chunkString = (text, size = 7000) => {
    const encodedSize = (piece) => new TextEncoder().encode(JSON.stringify(piece)).length;
    const chunks = [];
    let start = 0;
    while (start < text.length) {
      let length = Math.min(size, text.length - start);
      while (length > 1 && encodedSize(text.slice(start, start + length)) > size) length = Math.floor(length * 0.85);
      chunks.push(text.slice(start, start + length));
      start += length;
    }
    return chunks;
  };

  // Compact copy for Chrome Sync: no history, no source URL.
  const compactPresetForSync = (preset) => {
    if (preset.deleted) {
      return { id: preset.id, deleted: true, updatedAt: preset.updatedAt };
    }
    const copy = { ...preset };
    delete copy.history;
    copy.source = { provider: preset.source?.provider || "", model: preset.source?.model || "", url: "" };
    return copy;
  };

  // ------------------------------------------------------------ focused context
  // Sending the whole page scan with every request costs a lot of tokens. These
  // helpers keep only the parts of a scan that relate to what the user asked.

  const STOP_WORDS = new Set(("the and for with this that from into onto over under when then than them they their there these those what which while " +
    "make makes made can could would should will want please also just only all any some more less very really page site website web " +
    "change changes changed add adds get set put use using let lets thing things stuff here like keep look looks way one two " +
    "div span section article main body html class element elements part parts item items area box boxes").split(/\s+/));

  // Words people use for parts of a page, mapped to what those parts are usually called in markup.
  const SYNONYMS = {
    sidebar: ["aside", "sidebar", "side", "rail", "complementary", "secondary"],
    side: ["aside", "sidebar", "side", "rail", "complementary"],
    comment: ["comment", "discussion", "replies", "reply", "disqus"],
    ad: ["ad", "ads", "advert", "sponsor", "promo", "promoted", "dfp", "gpt"],
    advert: ["ad", "ads", "advert", "sponsor", "promo"],
    sponsor: ["sponsor", "promo", "promoted", "ad"],
    header: ["header", "banner", "masthead", "topbar", "navbar"],
    top: ["header", "banner", "masthead", "topbar", "navbar"],
    footer: ["footer", "contentinfo"],
    bottom: ["footer", "contentinfo"],
    nav: ["nav", "menu", "navigation"],
    menu: ["nav", "menu", "navigation", "drawer"],
    popup: ["modal", "dialog", "popup", "overlay", "consent"],
    "pop-up": ["modal", "dialog", "popup", "overlay", "consent"],
    cookie: ["cookie", "consent", "gdpr", "cmp", "onetrust", "privacy"],
    banner: ["banner", "consent", "notice", "alert", "promo"],
    video: ["video", "player", "media"],
    player: ["video", "player", "media"],
    short: ["short", "shorts", "reel"],
    recommend: ["recommend", "related", "suggest", "upnext", "secondary"],
    related: ["related", "recommend", "suggest"],
    newsletter: ["newsletter", "subscribe", "signup"],
    chat: ["chat", "intercom", "drift", "widget", "messenger"],
    notification: ["notification", "toast", "alert", "bell"],
    search: ["search", "query"],
    logo: ["logo", "brand"],
    feed: ["feed", "timeline", "stream"],
    article: ["article", "post", "story", "content"],
    text: ["article", "content", "prose", "post"]
  };

  const FOCUS_TOPICS = {
    media: /video|audio|player|speed|playback|mute|volume|loop|caption|subtitle|picture.in|\bpip\b|autoplay|seek|skip|rewind|forward/,
    overlays: /pop.?up|cookie|consent|banner|modal|dialog|overlay|sticky|fixed|floating|newsletter|subscribe|paywall|chat|notification|toast|annoy/,
    buttons: /button|click|skip|dismiss|close|press|toggle|expand|load more|show more|tap/,
    inputs: /\bform|input|field|search|textarea|typ(e|ing)|fill|login|sign.?in|password/,
    iframes: /iframe|embed|frame|\bads?\b|advert|widget/,
    styles: /dark|light mode|theme|colou?r|font|text|size|bigger|larger|smaller|read|contrast|spacing|width|wide|narrow|layout|background|style|look/,
    javascript: /shortcut|hotkey|keyboard|\bkey\b|script|function|timer|automatic|\bapi\b|javascript/,
    whole: /whole|entire|everything|all (the )?text|every page|dark mode|light mode|font|theme|zoom/
  };

  const stem = (word) => word.replace(/(ies)$/, "y").replace(/(ing|ed|es|s)$/, "") || word;

  const focusTerms = (text) => {
    const terms = new Set();
    const words = String(text || "").toLowerCase().split(/[^a-z0-9-]+/).filter((w) => w.length >= 2);
    for (const raw of words) {
      const word = stem(raw);
      for (const [key, list] of Object.entries(SYNONYMS)) {
        if (word === key || raw === key || (word.length >= 4 && key.startsWith(word))) list.forEach((term) => terms.add(term));
      }
      if (word.length >= 3 && !STOP_WORDS.has(word) && !STOP_WORDS.has(raw)) terms.add(word);
    }
    return [...terms];
  };

  const focusTopics = (text) => {
    const lower = String(text || "").toLowerCase();
    return Object.fromEntries(Object.entries(FOCUS_TOPICS).map(([name, pattern]) => [name, pattern.test(lower)]));
  };

  // Short terms such as "ad" only count as whole tokens; longer ones may be part of a class name.
  const lineMatches = (line, terms) => {
    const lower = line.toLowerCase();
    return terms.some((term) => (term.length <= 3
      ? new RegExp(`(^|[^a-z0-9])${term}([^a-z0-9]|$)`).test(lower)
      : lower.includes(term)));
  };

  const outlineDepth = (line) => (line.match(/^ */)[0].length / 2) | 0;

  // Keeps matching outline lines, their ancestors and a few levels below them,
  // plus the top of the page so the AI still sees the overall structure.
  const focusOutline = (outline, terms, { skeletonDepth = 2, maxChars = 9000, keepMatches = true } = {}) => {
    const lines = String(outline || "").split("\n").filter(Boolean);
    const keep = new Set();
    const depths = lines.map(outlineDepth);
    lines.forEach((line, index) => {
      if (depths[index] <= skeletonDepth && !line.trim().startsWith("×") && !line.trim().startsWith("…")) keep.add(index);
    });
    let matches = 0;
    if (keepMatches && terms.length) {
      lines.forEach((line, index) => {
        if (!lineMatches(line, terms)) return;
        matches += 1;
        keep.add(index);
        // ancestors
        let depth = depths[index];
        for (let back = index - 1; back >= 0 && depth > 0; back -= 1) {
          if (depths[back] < depth) {
            keep.add(back);
            depth = depths[back];
          }
        }
        // descendants, two levels deep, at most 30 lines
        let taken = 0;
        for (let next = index + 1; next < lines.length && depths[next] > depths[index] && taken < 30; next += 1) {
          if (depths[next] <= depths[index] + 2) {
            keep.add(next);
            taken += 1;
          }
        }
      });
    }
    const kept = [...keep].sort((a, b) => a - b);
    const out = [];
    let previous = -1;
    let size = 0;
    for (const index of kept) {
      if (previous >= 0 && index > previous + 1) out.push(`${"  ".repeat(depths[index])}⋯`);
      out.push(lines[index]);
      size += lines[index].length + 1;
      previous = index;
      if (size > maxChars) {
        out.push("… (focused outline cut to fit)");
        break;
      }
    }
    return { outline: out.join("\n"), matches, total: lines.length, kept: kept.length };
  };

  const filterEntries = (list, terms, limit) => {
    if (!Array.isArray(list)) return [];
    const text = (item) => (typeof item === "string" ? item : JSON.stringify(item));
    return list.filter((item) => lineMatches(text(item), terms)).slice(0, limit);
  };

  // Returns a smaller copy of a scan that only keeps what relates to `request`.
  const focusScan = (scan, request, { maxOutlineChars = 9000 } = {}) => {
    const terms = focusTerms(request);
    const topics = focusTopics(request);
    const selected = Array.isArray(scan.selected) && scan.selected.length > 0;
    const focus = focusOutline(scan.outline, terms, {
      skeletonDepth: selected ? 1 : topics.whole ? 3 : 2,
      maxChars: maxOutlineChars,
      keepMatches: !selected
    });
    const js = scan.javascript || {};
    const keepJs = topics.javascript || topics.media;
    const out = {
      ...scan,
      outline: focus.outline,
      headings: (scan.headings || []).slice(0, 12),
      media: topics.media ? scan.media : filterEntries(scan.media, terms, 4),
      overlays: topics.overlays ? scan.overlays : filterEntries(scan.overlays, terms, 6),
      iframes: topics.iframes ? scan.iframes : filterEntries(scan.iframes, terms, 4),
      interactive: {
        ...(scan.interactive || {}),
        buttons: topics.buttons ? (scan.interactive?.buttons || []).slice(0, 30) : filterEntries(scan.interactive?.buttons, terms, 12),
        inputs: topics.inputs ? scan.interactive?.inputs || [] : filterEntries(scan.interactive?.inputs, terms, 8),
        forms: topics.inputs ? scan.interactive?.forms || [] : []
      },
      styles: topics.styles ? scan.styles : { ...(scan.styles || {}), rootVariables: {}, stylesheets: [] },
      javascript: keepJs ? js : { frameworks: js.frameworks || [], globals: [], playerApis: [], csp: js.csp || "" },
      customElements: keepJs ? scan.customElements : [],
      focus: {
        terms: terms.slice(0, 20),
        matchedLines: focus.matches,
        keptLines: focus.kept,
        totalLines: focus.total
      }
    };
    return out;
  };

  // ------------------------------------------------------------ missing parts per page
  // Remembers how many parts of a preset were missing on each page, so the
  // on-page warning only appears when that number goes up.

  const MISSING_BASELINE_LIMIT = 500;

  const noteMissingCount = (map, { presetId, url, count, version = "" }) => {
    const next = isPlainObject(map) ? { ...map } : {};
    const key = `${presetId}|${String(url || "").slice(0, 200)}`;
    const previous = next[key];
    const known = Boolean(previous) && previous.version === version;
    const notify = known && count > previous.count;
    next[key] = { count: Math.max(0, Number(count) || 0), version, at: nowIso() };
    const keys = Object.keys(next);
    if (keys.length > MISSING_BASELINE_LIMIT) {
      keys.sort((a, b) => String(next[a].at).localeCompare(String(next[b].at)));
      for (const old of keys.slice(0, keys.length - MISSING_BASELINE_LIMIT)) delete next[old];
    }
    return { map: next, notify, previous: known ? previous.count : null, firstVisit: !known };
  };

  root.SimplAI = Object.freeze({
    KEYS,
    CATEGORIES,
    DEFAULT_SETTINGS,
    SCAN_LIMITS,
    ACTION_TYPES,
    MEDIA_OPS,
    INSERT_TAGS,
    EXPORT_FORMAT,
    nowIso,
    randomId,
    clampText,
    stripQuery,
    isPlainObject,
    normalizeHost,
    defaultScopeFor,
    normalizeScope,
    scopeMatchesUrl,
    describeScope,
    normalizeAction,
    normalizePlan,
    extractJson,
    scanJavaScriptRisks,
    guessCategory,
    normalizeCategory,
    createPreset,
    normalizePreset,
    snapshotForHistory,
    duplicatePreset,
    livePresets,
    presetsForUrl,
    mergePresetMaps,
    presetMapsEqual,
    exportPresets,
    parsePresetImport,
    chunkString,
    compactPresetForSync,
    focusTerms,
    focusTopics,
    focusOutline,
    focusScan,
    noteMissingCount
  });
})();
