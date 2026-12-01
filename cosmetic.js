// Simpl cosmetic filtering. Runs in every frame at document_start.
// The background injects plain CSS (element hiding and style filters) as a
// user stylesheet the page cannot remove. This script runs the "procedural"
// filters CSS cannot express, such as :has-text(), :upward() and :xpath().
(() => {
  "use strict";

  if (globalThis.__SIMPL_COSMETIC_FILTERS_LOADED__) {
    return;
  }
  globalThis.__SIMPL_COSMETIC_FILTERS_LOADED__ = true;

  const FILTERS_ENABLED_KEY = "simpl_strict_ads_enabled";
  const WATCHED_KEYS = [
    "simpl_strict_ads_enabled",
    "simpl_youtube_ad_filters_enabled",
    "simpl_filter_lists",
    "simpl_paused_sites"
  ];
  const STYLE_ID = "simpl-community-cosmetic-filters";
  const HIDE_ATTRIBUTE = "data-simpl-hide";

  let requestId = 0;
  // Key of the stylesheet the background injected into this frame. The CSS
  // itself stays in the background.
  let injectedKey = "";
  let procedural = null;
  let proceduralKey = "";

  // -------------------------------------------------------------------------
  // Procedural selectors

  const PROCEDURAL = new Set([
    "-abp-contains", "-abp-has", "contains", "has-text", "has", "if", "if-not", "not",
    "matches-attr", "matches-css", "matches-css-after", "matches-css-before", "matches-path",
    "min-text-length", "nth-ancestor", "upward", "watch-attr", "xpath",
    "remove", "remove-attr", "remove-class", "style"
  ]);
  const NESTING = new Set(["-abp-has", "has", "if", "if-not", "not"]);
  const ACTIONS = new Set(["remove", "remove-attr", "remove-class", "style"]);

  const toRegExp = (text, flags = "") => {
    const value = String(text ?? "").trim().replace(/^(['"])(.*)\1$/, "$2");
    const match = value.match(/^\/(.+)\/([gimsuy]*)$/);
    if (match) {
      try {
        return new RegExp(match[1], match[2] || flags);
      } catch {
        return null;
      }
    }
    if (value === "" || value === "*") {
      return /^/;
    }
    return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
  };

  // Splits "div.ad:has-text(Sponsored) > span" into a CSS prefix and steps.
  const tokenize = (selector) => {
    const tokens = [];
    let css = "";
    let index = 0;
    let quote = "";
    let bracket = 0;
    while (index < selector.length) {
      const character = selector[index];
      if (character === "\\") {
        css += selector.slice(index, index + 2);
        index += 2;
        continue;
      }
      if (quote) {
        css += character;
        if (character === quote) {
          quote = "";
        }
        index += 1;
        continue;
      }
      if (character === "\"" || character === "'") {
        quote = character;
      } else if (character === "[") {
        bracket += 1;
      } else if (character === "]") {
        bracket -= 1;
      } else if (character === ":" && bracket === 0) {
        const match = selector.slice(index + 1).match(/^(-?[a-z][a-z0-9-]*)\(/i);
        const name = match?.[1].toLowerCase();
        if (name && PROCEDURAL.has(name)) {
          // Find the matching parenthesis.
          let depth = 0;
          let end = index + 1 + match[0].length - 1;
          let innerQuote = "";
          for (; end < selector.length; end += 1) {
            const next = selector[end];
            if (next === "\\") {
              end += 1;
              continue;
            }
            if (innerQuote) {
              if (next === innerQuote) {
                innerQuote = "";
              }
              continue;
            }
            if ((next === "\"" || next === "'") && name !== "has-text" && name !== "contains" && name !== "-abp-contains") {
              innerQuote = next;
            } else if (next === "(") {
              depth += 1;
            } else if (next === ")") {
              depth -= 1;
              if (depth === 0) {
                break;
              }
            }
          }
          const arg = selector.slice(index + 1 + match[0].length, end);
          // Native :has()/:not() with plain CSS inside stay in the CSS chunk.
          if (NESTING.has(name) && (name === "has" || name === "not") && !containsProcedural(arg)) {
            css += selector.slice(index, end + 1);
            index = end + 1;
            continue;
          }
          tokens.push({ css });
          css = "";
          tokens.push({ op: name, arg });
          index = end + 1;
          continue;
        }
      }
      css += character;
      index += 1;
    }
    tokens.push({ css });
    return tokens.filter((token) => token.op || token.css.trim() || token.css.startsWith(" "));
  };

  const containsProcedural = (text) => tokenize(text).some((token) => token.op);

  const compile = (selector) => {
    const tokens = tokenize(selector.trim());
    let prefix = "";
    if (tokens[0] && !tokens[0].op) {
      prefix = tokens.shift().css.trim();
    }
    let action = null;
    const last = tokens.at(-1);
    if (last?.op && ACTIONS.has(last.op)) {
      action = tokens.pop();
    }
    const steps = [];
    for (const token of tokens) {
      if (token.op) {
        const step = { op: token.op, arg: token.arg };
        if (NESTING.has(token.op)) {
          step.inner = compile(token.arg.trim());
          step.relative = /^[>+~]/.test(token.arg.trim());
        } else if (["has-text", "contains", "-abp-contains"].includes(token.op)) {
          step.regex = toRegExp(token.arg);
        } else if (token.op.startsWith("matches-css")) {
          const separator = token.arg.indexOf(":");
          step.property = token.arg.slice(0, separator).trim();
          step.regex = toRegExp(token.arg.slice(separator + 1).trim());
          step.pseudo = token.op.endsWith("before") ? "::before" : token.op.endsWith("after") ? "::after" : null;
        } else if (token.op === "matches-attr") {
          const match = token.arg.match(/^\s*(["']?)(.+?)\1\s*(?:=\s*(["']?)(.*)\3)?\s*$/);
          step.name = match ? toRegExp(match[2]) : null;
          step.value = match && match[4] !== undefined ? toRegExp(match[4]) : null;
        } else if (token.op === "matches-path") {
          step.regex = toRegExp(token.arg);
        } else if (token.op === "min-text-length") {
          step.length = Number(token.arg) || 0;
        } else if (token.op === "upward" || token.op === "nth-ancestor") {
          step.count = /^\d+$/.test(token.arg.trim()) ? Number(token.arg) : 0;
          step.selector = step.count ? "" : token.arg.trim();
        }
        steps.push(step);
      } else {
        steps.push({ css: token.css });
      }
    }
    return { prefix, steps, action };
  };

  const ancestor = (node, count) => {
    let current = node;
    for (let index = 0; index < count && current; index += 1) {
      current = current.parentElement;
    }
    return current;
  };

  const applyStep = (nodes, step) => {
    const output = new Set();
    if (step.css !== undefined) {
      const chunk = step.css;
      const trimmed = chunk.trim();
      for (const node of nodes) {
        try {
          if (/^\s/.test(chunk) || trimmed.startsWith(">")) {
            node.querySelectorAll(`:scope ${trimmed}`).forEach((element) => output.add(element));
          } else if (trimmed.startsWith("+") || trimmed.startsWith("~")) {
            const rest = trimmed.slice(1).trim();
            let sibling = node.nextElementSibling;
            while (sibling) {
              if (sibling.matches(rest)) {
                output.add(sibling);
                if (trimmed.startsWith("+")) {
                  break;
                }
              }
              if (trimmed.startsWith("+")) {
                break;
              }
              sibling = sibling.nextElementSibling;
            }
          } else if (node.matches(trimmed)) {
            output.add(node);
          }
        } catch {}
      }
      return output;
    }

    switch (step.op) {
      case "has-text":
      case "contains":
      case "-abp-contains":
        for (const node of nodes) {
          if (step.regex?.test(node.textContent)) {
            output.add(node);
          }
        }
        break;
      case "-abp-has":
      case "has":
      case "if":
        for (const node of nodes) {
          if (queryRelative(step.inner, node, step.relative).size) {
            output.add(node);
          }
        }
        break;
      case "if-not":
        for (const node of nodes) {
          if (!queryRelative(step.inner, node, step.relative).size) {
            output.add(node);
          }
        }
        break;
      case "not":
        for (const node of nodes) {
          if (!matchesSelf(step.inner, node)) {
            output.add(node);
          }
        }
        break;
      case "matches-css":
      case "matches-css-before":
      case "matches-css-after":
        for (const node of nodes) {
          const value = getComputedStyle(node, step.pseudo).getPropertyValue(step.property);
          if (step.regex?.test(value)) {
            output.add(node);
          }
        }
        break;
      case "matches-attr":
        for (const node of nodes) {
          for (const attribute of node.attributes) {
            if (step.name?.test(attribute.name) && (!step.value || step.value.test(attribute.value))) {
              output.add(node);
              break;
            }
          }
        }
        break;
      case "matches-path":
        if (step.regex?.test(location.pathname + location.search)) {
          nodes.forEach((node) => output.add(node));
        }
        break;
      case "min-text-length":
        for (const node of nodes) {
          if (node.textContent.length >= step.length) {
            output.add(node);
          }
        }
        break;
      case "upward":
      case "nth-ancestor":
        for (const node of nodes) {
          const target = step.count ? ancestor(node, step.count) : node.parentElement?.closest(step.selector);
          if (target && target !== document.documentElement && target !== document.body) {
            output.add(target);
          }
        }
        break;
      case "xpath":
        for (const node of nodes) {
          try {
            const result = document.evaluate(step.arg, node, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
            for (let index = 0; index < result.snapshotLength; index += 1) {
              const item = result.snapshotItem(index);
              if (item?.nodeType === 1) {
                output.add(item);
              }
            }
          } catch {}
        }
        break;
      case "watch-attr":
        nodes.forEach((node) => output.add(node));
        break;
      default:
        break;
    }
    return output;
  };

  const run = (compiled, startNodes) => {
    let nodes = startNodes;
    for (const step of compiled.steps) {
      if (!nodes.size) {
        break;
      }
      nodes = applyStep(nodes, step);
    }
    return nodes;
  };

  const queryAll = (compiled) => {
    let start;
    try {
      if (compiled.prefix) {
        start = new Set(document.querySelectorAll(compiled.prefix));
      } else if (compiled.steps[0]?.op === "xpath") {
        start = new Set([document.documentElement]);
      } else {
        start = new Set(document.querySelectorAll("body *"));
      }
    } catch {
      return new Set();
    }
    return run(compiled, start);
  };

  const queryRelative = (compiled, node, relative) => {
    let start;
    try {
      if (compiled.prefix) {
        const prefix = compiled.prefix;
        start = relative && /^[+~]/.test(prefix)
          ? new Set(applyStep(new Set([node]), { css: prefix }))
          : new Set(node.querySelectorAll(`:scope ${relative ? "" : " "}${prefix}`));
      } else {
        start = new Set(node.querySelectorAll("*"));
      }
    } catch {
      return new Set();
    }
    return run(compiled, start);
  };

  const matchesSelf = (compiled, node) => {
    try {
      if (compiled.prefix && !node.matches(compiled.prefix)) {
        return false;
      }
    } catch {
      return false;
    }
    return run(compiled, new Set([node])).has(node);
  };

  const applyAction = (node, action, usedFallback) => {
    if (!action) {
      if (!node.hasAttribute(HIDE_ATTRIBUTE)) {
        node.setAttribute(HIDE_ATTRIBUTE, "");
        if (usedFallback) {
          node.style.setProperty("display", "none", "important");
        }
      }
      return;
    }
    switch (action.op) {
      case "remove":
        node.remove();
        break;
      case "remove-attr": {
        const pattern = toRegExp(action.arg);
        for (const attribute of [...node.attributes]) {
          if (pattern?.test(attribute.name)) {
            node.removeAttribute(attribute.name);
          }
        }
        break;
      }
      case "remove-class": {
        const pattern = toRegExp(action.arg);
        for (const name of [...node.classList]) {
          if (pattern?.test(name)) {
            node.classList.remove(name);
          }
        }
        break;
      }
      case "style":
        for (const declaration of action.arg.split(";")) {
          const separator = declaration.indexOf(":");
          if (separator <= 0) {
            continue;
          }
          const property = declaration.slice(0, separator).trim();
          const value = declaration.slice(separator + 1).replace(/!\s*important/i, "").trim();
          if (property && !/url\(|expression\(/i.test(value)) {
            node.style.setProperty(property, value, "important");
          }
        }
        break;
      default:
        break;
    }
  };

  const startProcedural = (selectors, usedFallback) => {
    stopProcedural();
    const filters = [];
    for (const selector of selectors) {
      try {
        filters.push(compile(selector));
      } catch {}
    }
    if (!filters.length) {
      return;
    }
    let scheduled = false;
    let lastRun = 0;
    const apply = () => {
      scheduled = false;
      lastRun = performance.now();
      if (!document.documentElement) {
        return;
      }
      for (const filter of filters) {
        let nodes;
        try {
          nodes = queryAll(filter);
        } catch {
          continue;
        }
        for (const node of nodes) {
          try {
            applyAction(node, filter.action, usedFallback);
          } catch {}
        }
      }
    };
    const schedule = () => {
      if (scheduled) {
        return;
      }
      scheduled = true;
      // At most a few passes per second while the page keeps changing.
      const wait = Math.max(0, 200 - (performance.now() - lastRun));
      setTimeout(() => {
        if (typeof requestIdleCallback === "function") {
          requestIdleCallback(apply, { timeout: 300 });
        } else {
          apply();
        }
      }, wait);
    };
    const observer = new MutationObserver(schedule);
    const observe = () => {
      if (!procedural || procedural.observer !== observer) {
        return;
      }
      observer.observe(document.documentElement, { childList: true, subtree: true });
      schedule();
    };
    procedural = { observer };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", observe, { once: true });
      if (document.documentElement) {
        schedule();
      }
    } else {
      observe();
    }
  };

  const stopProcedural = () => {
    procedural?.observer.disconnect();
    procedural = null;
    proceduralKey = "";
    for (const node of document.querySelectorAll(`[${HIDE_ATTRIBUTE}]`)) {
      node.removeAttribute(HIDE_ATTRIBUTE);
    }
  };

  // -------------------------------------------------------------------------
  // Stylesheet handling

  const removeFallbackStyle = () => {
    document.getElementById(STYLE_ID)?.remove();
  };

  const addFallbackStyle = (css) => {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      style.setAttribute("data-simpl-filter-lists", "true");
      (document.head || document.documentElement).append(style);
    }
    style.textContent = css;
  };

  const clearAll = async () => {
    stopProcedural();
    removeFallbackStyle();
    if (injectedKey) {
      const key = injectedKey;
      injectedKey = "";
      try {
        await chrome.runtime.sendMessage({ type: "SIMPL_REMOVE_COSMETIC_CSS", key });
      } catch {}
    }
  };

  const applyFilters = async () => {
    const currentRequest = ++requestId;
    const response = await chrome.runtime.sendMessage({ type: "SIMPL_GET_COSMETIC_FILTERS", current: injectedKey });
    if (currentRequest !== requestId) {
      return;
    }
    if (!response?.ok || response.enabled === false) {
      await clearAll();
      return;
    }

    if (response.injected) {
      // The background already swapped out any previous stylesheet.
      injectedKey = response.key || "";
      removeFallbackStyle();
    } else if (response.css) {
      const previousKey = injectedKey;
      injectedKey = "";
      const write = () => addFallbackStyle(response.css);
      if (document.documentElement) {
        write();
      } else {
        document.addEventListener("DOMContentLoaded", write, { once: true });
      }
      if (previousKey) {
        chrome.runtime.sendMessage({ type: "SIMPL_REMOVE_COSMETIC_CSS", key: previousKey }).catch(() => {});
      }
    }

    const selectors = response.procedural || [];
    const nextProceduralKey = `${response.injected ? 1 : 0}|${selectors.join("\n")}`;
    if (!selectors.length) {
      stopProcedural();
    } else if (!procedural || proceduralKey !== nextProceduralKey) {
      startProcedural(selectors, !response.injected);
      proceduralKey = nextProceduralKey;
    }
  };

  // -------------------------------------------------------------------------
  // Reacting to setting changes
  //
  // A toggle used to make every frame of every tab rebuild its stylesheet at
  // the same moment. Now a frame skips changes that do not affect it, and a
  // background tab waits until it is shown again.

  const topHostname = () => {
    try {
      const origins = location.ancestorOrigins;
      if (origins?.length) {
        return new URL(origins[origins.length - 1]).hostname;
      }
    } catch {}
    return location.hostname;
  };

  const normalize = (host) => String(host || "").toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  const pausedHere = (sites) => {
    if (!Array.isArray(sites)) {
      return false;
    }
    const hosts = [normalize(location.hostname), normalize(topHostname())];
    return sites.some((site) => hosts.some((host) => host === site || host.endsWith(`.${site}`)));
  };
  const YOUTUBE_HOST = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtubekids\.com)$/i;
  const onYoutube = () => YOUTUBE_HOST.test(location.hostname) || YOUTUBE_HOST.test(topHostname());

  const affectsThisFrame = (changes) => {
    if (changes[FILTERS_ENABLED_KEY] || changes.simpl_filter_lists) {
      return true;
    }
    if (changes.simpl_paused_sites &&
      pausedHere(changes.simpl_paused_sites.oldValue) !== pausedHere(changes.simpl_paused_sites.newValue)) {
      return true;
    }
    return Boolean(changes.simpl_youtube_ad_filters_enabled) && onYoutube();
  };

  let pending = false;
  let refreshTimer = 0;
  let turnOff = false;
  const refresh = () => {
    refreshTimer = 0;
    if (document.hidden) {
      pending = true;
      return;
    }
    pending = false;
    if (turnOff) {
      turnOff = false;
      requestId += 1;
      clearAll();
      return;
    }
    applyFilters().catch(clearAll);
  };

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !WATCHED_KEYS.some((key) => changes[key]) || !affectsThisFrame(changes)) {
      return;
    }
    if (changes[FILTERS_ENABLED_KEY]) {
      turnOff = changes[FILTERS_ENABLED_KEY].newValue === false;
    }
    // Several keys often change together; handle them as one update.
    if (!refreshTimer) {
      refreshTimer = setTimeout(refresh, 50);
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (pending && !document.hidden && !refreshTimer) {
      refreshTimer = setTimeout(refresh, 0);
    }
  });

  applyFilters().catch(() => {});
})();
