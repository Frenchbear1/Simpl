// Simpl scriptlet engine. Runs in the page's main world at document_start,
// right after one of the generated rules/scriptlets/<list>/*.js data files,
// which queue { calls, hosts, exceptions } for the current site.
//
// Each scriptlet is a small, original implementation of a filter-list
// "scriptlet" (as used by uBlock Origin and AdGuard filters) that neutralises
// ad scripts and anti-adblock checks before the page's own code runs.
(() => {
  "use strict";

  const queue = self.__simplScriptletQueue;
  try {
    delete self.__simplScriptletQueue;
  } catch {
    self.__simplScriptletQueue = undefined;
  }
  if (!Array.isArray(queue) || !queue.length) {
    return;
  }

  // Natives captured before the page can touch them.
  const win = window;
  const doc = document;
  const { defineProperty, getOwnPropertyDescriptor, getPrototypeOf, keys: objectKeys } = Object;
  const ReflectApply = Reflect.apply;
  const JSONParse = JSON.parse;
  const JSONStringify = JSON.stringify;
  const RegExpCtor = RegExp;
  const nativeSetTimeout = win.setTimeout.bind(win);
  const nativeFetch = typeof win.fetch === "function" ? win.fetch : null;
  const NativeResponse = win.Response;
  const NativeMutationObserver = win.MutationObserver;

  // -------------------------------------------------------------------------
  // Hostname matching

  const hostnameOf = () => {
    let hostname = "";
    try {
      hostname = win.location.hostname;
      if (!hostname && win.location.ancestorOrigins?.length) {
        hostname = new URL(win.location.ancestorOrigins[0]).hostname;
      }
    } catch {}
    return String(hostname || "").toLowerCase().replace(/\.$/, "");
  };

  const hostnameCandidates = (hostname) => {
    const labels = hostname.split(".").filter(Boolean);
    const candidates = [];
    for (let start = 0; start < labels.length; start += 1) {
      candidates.push(labels.slice(start).join("."));
    }
    // "example.*" entities: the site name followed by any public suffix.
    for (let start = 0; start < labels.length; start += 1) {
      for (let end = start + 1; end < labels.length; end += 1) {
        candidates.push(`${labels.slice(start, end).join(".")}.*`);
      }
    }
    return candidates;
  };

  // -------------------------------------------------------------------------
  // Helpers

  const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // "" and "*" match everything, "/re/flags" is a regex, anything else is a
  // literal substring.
  const toRegExp = (pattern, defaultFlags = "") => {
    const text = String(pattern ?? "");
    if (text === "" || text === "*") {
      return /^/;
    }
    const match = text.match(/^\/(.+)\/([dgimsuvy]*)$/);
    if (match) {
      try {
        return new RegExpCtor(match[1], match[2] || defaultFlags);
      } catch {
        return /(?!)/;
      }
    }
    return new RegExpCtor(escapeRegExp(text), defaultFlags);
  };

  // A pattern that may start with "!" to invert it.
  const toMatcher = (pattern) => {
    let text = String(pattern ?? "");
    const negated = text.startsWith("!");
    if (negated) {
      text = text.slice(1);
    }
    const expression = toRegExp(text);
    return (value) => expression.test(String(value)) !== negated;
  };

  const safeString = (value) => {
    try {
      if (typeof value === "function") {
        return Function.prototype.toString.call(value);
      }
      return String(value);
    } catch {
      return "";
    }
  };

  const noopFunc = function () {};
  const trueFunc = function () { return true; };
  const falseFunc = function () { return false; };

  const constantValue = (raw, trusted = true) => {
    const text = String(raw ?? "");
    switch (text) {
      case "undefined": return { value: undefined };
      case "false": return { value: false };
      case "true": return { value: true };
      case "null": return { value: null };
      case "''":
      case "\"\"":
      case "emptyStr":
      case "": return { value: "" };
      case "noopFunc": return { value: noopFunc };
      case "trueFunc": return { value: trueFunc };
      case "falseFunc": return { value: falseFunc };
      case "throwFunc": return { value: function () { throw new TypeError(); } };
      case "noopCallbackFunc": return { value: function () { return noopFunc; } };
      case "noopPromiseResolve": return { value: function () { return Promise.resolve(); } };
      case "noopPromiseReject": return { value: function () { return Promise.reject(); } };
      case "[]":
      case "emptyArr": return { value: [] };
      case "{}":
      case "emptyObj": return { value: {} };
      case "NaN": return { value: Number.NaN };
      case "Infinity": return { value: Number.POSITIVE_INFINITY };
      case "-Infinity": return { value: Number.NEGATIVE_INFINITY };
      case "yes": return { value: "yes" };
      case "no": return { value: "no" };
      default:
        break;
    }
    if (/^-?\d+(?:\.\d+)?$/.test(text)) {
      return { value: Number(text) };
    }
    if (trusted && /^[[{"]/.test(text)) {
      try {
        return { value: JSONParse(text) };
      } catch {}
    }
    if (trusted) {
      return { value: text };
    }
    return null;
  };

  const onReady = (callback) => {
    if (doc.readyState === "loading") {
      doc.addEventListener("DOMContentLoaded", callback, { once: true });
    } else {
      callback();
    }
  };

  // Calls `callback` now, when the DOM is ready, and (throttled) whenever it
  // changes.
  const watchDom = (callback, { attributes = false } = {}) => {
    let pending = false;
    const run = () => {
      pending = false;
      try {
        callback();
      } catch {}
    };
    const schedule = () => {
      if (!pending) {
        pending = true;
        nativeSetTimeout(run, 30);
      }
    };
    run();
    onReady(run);
    const start = () => {
      const observer = new NativeMutationObserver(schedule);
      observer.observe(doc.documentElement || doc, {
        childList: true,
        subtree: true,
        attributes
      });
    };
    if (doc.documentElement) {
      start();
    } else {
      nativeSetTimeout(start, 0);
    }
  };

  // Replaces obj[name] with a Proxy so toString and the function's identity
  // look the same to the page.
  const wrapMethod = (owner, name, apply) => {
    if (!owner) {
      return;
    }
    const original = owner[name];
    if (typeof original !== "function") {
      return;
    }
    const proxy = new Proxy(original, {
      apply: (target, thisArg, args) => apply(target, thisArg, args)
    });
    try {
      owner[name] = proxy;
    } catch {}
  };

  // Walks "a.b.c" on `root`, waiting with a setter trap on any link that does
  // not exist yet. `onFinal(owner, prop)` runs once the last owner exists.
  const trapChain = (root, chain, onFinal) => {
    const parts = String(chain).split(".");
    const walk = (owner, index) => {
      const prop = parts[index];
      if (index === parts.length - 1) {
        onFinal(owner, prop);
        return;
      }
      let value;
      try {
        value = owner[prop];
      } catch {
        return;
      }
      if (value !== undefined && value !== null && (typeof value === "object" || typeof value === "function")) {
        walk(value, index + 1);
        return;
      }
      const descriptor = getOwnPropertyDescriptor(owner, prop);
      if (descriptor && descriptor.configurable === false) {
        return;
      }
      let current = value;
      try {
        defineProperty(owner, prop, {
          configurable: true,
          enumerable: true,
          get() {
            return current;
          },
          set(next) {
            current = next;
            if (next !== undefined && next !== null && (typeof next === "object" || typeof next === "function")) {
              walk(next, index + 1);
            }
          }
        });
      } catch {}
    };
    walk(root, 0);
  };

  const randomMarker = () => `${Math.random().toString(36).slice(2)}`;

  const abortError = () => new ReferenceError(randomMarker());

  // -------------------------------------------------------------------------
  // Request matching for fetch/XHR scriptlets ("url:/ads/ method:POST").

  const parsePropsToMatch = (text) => {
    const needles = [];
    const source = String(text ?? "").trim();
    if (!source || source === "*") {
      return needles;
    }
    for (const token of source.split(/\s+/)) {
      const separator = token.indexOf(":");
      if (separator > 0 && /^[a-zA-Z]+$/.test(token.slice(0, separator))) {
        needles.push([token.slice(0, separator), toMatcher(token.slice(separator + 1))]);
      } else {
        needles.push(["url", toMatcher(token)]);
      }
    }
    return needles;
  };

  const requestMatches = (needles, details) => needles.every(([key, matcher]) => {
    if (details[key] === undefined) {
      return false;
    }
    return matcher(details[key]);
  });

  const fetchDetails = (resource, options) => {
    const details = { url: "", method: "GET" };
    try {
      if (typeof resource === "string" || resource instanceof URL) {
        details.url = String(resource);
      } else if (resource && typeof resource === "object") {
        details.url = String(resource.url || "");
        details.method = resource.method || details.method;
        details.body = resource.body;
        details.mode = resource.mode;
        details.credentials = resource.credentials;
      }
      if (options && typeof options === "object") {
        for (const key of ["method", "body", "mode", "credentials", "cache", "redirect", "referrer", "referrerPolicy", "integrity"]) {
          if (options[key] !== undefined) {
            details[key] = options[key];
          }
        }
      }
      details.url = new URL(details.url, doc.baseURI).href;
    } catch {}
    return details;
  };

  // -------------------------------------------------------------------------
  // JSON pruning ("a.b", "*.ads", "[].x", "list.[-].isAd")

  const prunePaths = (text) => String(text ?? "")
    .split(/\s+/)
    .filter((path) => path && path !== "important" && path !== "legacyImportant");

  const hasPath = (object, parts) => {
    if (!parts.length) {
      return true;
    }
    if (object === null || typeof object !== "object") {
      return false;
    }
    const [head, ...rest] = parts;
    if (head === "*" || head === "[]" || head === "[-]") {
      return objectKeys(object).some((key) => hasPath(object[key], rest));
    }
    return Object.prototype.hasOwnProperty.call(object, head) && hasPath(object[head], rest);
  };

  const removePath = (object, parts) => {
    if (object === null || typeof object !== "object" || !parts.length) {
      return false;
    }
    const [head, ...rest] = parts;
    if (head === "[-]") {
      if (!Array.isArray(object)) {
        return false;
      }
      let removed = false;
      for (let index = object.length - 1; index >= 0; index -= 1) {
        if (hasPath(object[index], rest)) {
          object.splice(index, 1);
          removed = true;
        }
      }
      return removed;
    }
    if (head === "*" || head === "[]") {
      let removed = false;
      for (const key of objectKeys(object)) {
        if (rest.length ? removePath(object[key], rest) : delete object[key]) {
          removed = true;
        }
      }
      return removed;
    }
    if (!Object.prototype.hasOwnProperty.call(object, head)) {
      return false;
    }
    if (!rest.length) {
      delete object[head];
      return true;
    }
    return removePath(object[head], rest);
  };

  const makePruner = (propsToRemove, requiredProps) => {
    const removals = prunePaths(propsToRemove).map((path) => path.split("."));
    const required = prunePaths(requiredProps).map((path) => path.split("."));
    return (object) => {
      if (object === null || typeof object !== "object" || !removals.length) {
        return false;
      }
      if (!required.every((parts) => hasPath(object, parts))) {
        return false;
      }
      let changed = false;
      for (const parts of removals) {
        if (removePath(object, parts)) {
          changed = true;
        }
      }
      return changed;
    };
  };

  // -------------------------------------------------------------------------
  // Scriptlets

  const SCRIPTLETS = {
    "set-constant"(chain, rawValue) {
      if (!chain) {
        return;
      }
      const parsed = constantValue(rawValue);
      if (!parsed) {
        return;
      }
      const { value } = parsed;
      trapChain(win, chain, (owner, prop) => {
        const descriptor = getOwnPropertyDescriptor(owner, prop);
        if (descriptor && descriptor.configurable === false) {
          if (descriptor.writable) {
            try { owner[prop] = value; } catch {}
          }
          return;
        }
        try {
          defineProperty(owner, prop, {
            configurable: true,
            enumerable: descriptor ? descriptor.enumerable : true,
            get: () => value,
            set: () => {}
          });
        } catch {}
      });
    },

    "abort-on-property-read"(chain) {
      if (!chain) {
        return;
      }
      trapChain(win, chain, (owner, prop) => {
        try {
          defineProperty(owner, prop, {
            configurable: true,
            get() { throw abortError(); },
            set() {}
          });
        } catch {}
      });
    },

    "abort-on-property-write"(chain) {
      if (!chain) {
        return;
      }
      trapChain(win, chain, (owner, prop) => {
        try {
          defineProperty(owner, prop, {
            configurable: true,
            get: () => undefined,
            set() { throw abortError(); }
          });
        } catch {}
      });
    },

    "abort-current-script"(chain, needle) {
      if (!chain) {
        return;
      }
      const matches = needle ? toMatcher(needle) : () => true;
      const ownScript = doc.currentScript;
      const shouldAbort = () => {
        const script = doc.currentScript;
        if (!(script instanceof HTMLScriptElement) || script === ownScript) {
          return false;
        }
        const text = script.textContent.trim() || script.src || "";
        return matches(text);
      };
      trapChain(win, chain, (owner, prop) => {
        const descriptor = getOwnPropertyDescriptor(owner, prop);
        if (descriptor && descriptor.configurable === false) {
          return;
        }
        let value = owner[prop];
        const getter = descriptor?.get;
        const setter = descriptor?.set;
        try {
          defineProperty(owner, prop, {
            configurable: true,
            enumerable: descriptor ? descriptor.enumerable : true,
            get() {
              if (shouldAbort()) {
                throw abortError();
              }
              return getter ? ReflectApply(getter, this, []) : value;
            },
            set(next) {
              if (shouldAbort()) {
                throw abortError();
              }
              if (setter) {
                ReflectApply(setter, this, [next]);
              } else {
                value = next;
              }
            }
          });
        } catch {}
      });
    },

    "abort-on-stack-trace"(chain, needle) {
      if (!chain) {
        return;
      }
      const matches = toMatcher(needle);
      const check = () => {
        const stack = String(new Error().stack || "").split("\n").slice(2).join("\n");
        return matches(stack);
      };
      trapChain(win, chain, (owner, prop) => {
        const descriptor = getOwnPropertyDescriptor(owner, prop);
        if (descriptor && descriptor.configurable === false) {
          return;
        }
        let value = owner[prop];
        try {
          defineProperty(owner, prop, {
            configurable: true,
            get() {
              if (check()) {
                throw abortError();
              }
              return value;
            },
            set(next) {
              if (check()) {
                throw abortError();
              }
              value = next;
            }
          });
        } catch {}
      });
    },

    "addEventListener-defuser"(type, needle) {
      const typeMatches = toMatcher(type);
      const handlerMatches = toMatcher(needle);
      wrapMethod(win.EventTarget?.prototype, "addEventListener", (target, thisArg, args) => {
        const [eventType, handler] = args;
        if (typeMatches(eventType) && handlerMatches(safeString(handler?.handleEvent || handler))) {
          return undefined;
        }
        return ReflectApply(target, thisArg, args);
      });
    },

    "no-setTimeout-if"(needle, delay) {
      const callbackMatches = toMatcher(needle);
      const delayMatches = delay ? toMatcher(delay.startsWith("!") ? `!/^${escapeRegExp(delay.slice(1))}$/` : `/^${escapeRegExp(delay)}$/`) : () => true;
      wrapMethod(win, "setTimeout", (target, thisArg, args) => {
        const [callback, wait] = args;
        if (callbackMatches(safeString(callback)) && delayMatches(String(wait ?? 0))) {
          args[0] = noopFunc;
        }
        return ReflectApply(target, thisArg, args);
      });
    },

    "no-setInterval-if"(needle, delay) {
      const callbackMatches = toMatcher(needle);
      const delayMatches = delay ? toMatcher(delay.startsWith("!") ? `!/^${escapeRegExp(delay.slice(1))}$/` : `/^${escapeRegExp(delay)}$/`) : () => true;
      wrapMethod(win, "setInterval", (target, thisArg, args) => {
        const [callback, wait] = args;
        if (callbackMatches(safeString(callback)) && delayMatches(String(wait ?? 0))) {
          args[0] = noopFunc;
        }
        return ReflectApply(target, thisArg, args);
      });
    },

    "adjust-setTimeout"(needle, delay = "1000", boost = "0.05") {
      const callbackMatches = toMatcher(needle);
      const wantedDelay = delay === "*" ? null : Number(delay || 1000);
      const factor = Math.min(50, Math.max(0.001, Number(boost) || 0.05));
      wrapMethod(win, "setTimeout", (target, thisArg, args) => {
        if (callbackMatches(safeString(args[0])) && (wantedDelay === null || Number(args[1]) === wantedDelay)) {
          args[1] = Number(args[1] || 0) * factor;
        }
        return ReflectApply(target, thisArg, args);
      });
    },

    "adjust-setInterval"(needle, delay = "1000", boost = "0.05") {
      const callbackMatches = toMatcher(needle);
      const wantedDelay = delay === "*" ? null : Number(delay || 1000);
      const factor = Math.min(50, Math.max(0.001, Number(boost) || 0.05));
      wrapMethod(win, "setInterval", (target, thisArg, args) => {
        if (callbackMatches(safeString(args[0])) && (wantedDelay === null || Number(args[1]) === wantedDelay)) {
          args[1] = Number(args[1] || 0) * factor;
        }
        return ReflectApply(target, thisArg, args);
      });
    },

    "window.open-defuser"(pattern = "", delay, decoy) {
      let text = String(pattern);
      // Old AdGuard syntax: "1" blocks matching, "0" blocks non-matching.
      if (text === "1" || text === "0") {
        const invert = text === "0";
        text = delay || "";
        if (invert) {
          text = `!${text}`;
        }
      }
      const urlMatches = toMatcher(text);
      const fakeWindow = () => {
        const stub = new Proxy(win, {
          get(target, prop) {
            if (prop === "closed") {
              return false;
            }
            if (prop === "document") {
              return doc.implementation.createHTMLDocument("");
            }
            const value = target[prop];
            return typeof value === "function" ? noopFunc : value;
          },
          set: () => true
        });
        return stub;
      };
      wrapMethod(win, "open", (target, thisArg, args) => {
        const url = String(args[0] ?? "");
        if (!urlMatches(url)) {
          return ReflectApply(target, thisArg, args);
        }
        if (decoy === "blank" || decoy === "obj" || decoy === "frame") {
          return fakeWindow();
        }
        return fakeWindow();
      });
    },

    "remove-node-text"(nodeName, pattern) {
      const nameMatches = toMatcher(nodeName === "" ? "" : `/^${escapeRegExp(String(nodeName)).replace(/\\\*/g, ".*")}$/i`);
      const textMatches = toRegExp(pattern);
      const handle = (node) => {
        if (!nameMatches(node.nodeName.toLowerCase())) {
          return;
        }
        if (textMatches.test(node.textContent)) {
          node.textContent = "";
        }
      };
      const process = (nodes) => {
        for (const node of nodes) {
          handle(node);
          if (node.nodeType === 1 && node.childNodes?.length) {
            const walker = doc.createTreeWalker(node, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
              handle(walker.currentNode);
            }
          }
        }
      };
      const observer = new NativeMutationObserver((records) => {
        for (const record of records) {
          process(record.addedNodes);
        }
      });
      const start = () => {
        if (doc.documentElement) {
          process([doc.documentElement]);
        }
        observer.observe(doc, { childList: true, subtree: true });
      };
      start();
      onReady(() => process(doc.documentElement ? [doc.documentElement] : []));
    },

    "replace-node-text"(nodeName, pattern, replacement = "") {
      const nameMatches = toMatcher(`/^${escapeRegExp(String(nodeName)).replace(/\\\*/g, ".*")}$/i`);
      const expression = toRegExp(pattern, "g");
      const handle = (node) => {
        if (!nameMatches(node.nodeName.toLowerCase())) {
          return;
        }
        const before = node.textContent;
        expression.lastIndex = 0;
        if (expression.test(before)) {
          expression.lastIndex = 0;
          node.textContent = before.replace(expression, replacement);
        }
      };
      const process = (nodes) => {
        for (const node of nodes) {
          handle(node);
          if (node.nodeType === 1 && node.childNodes?.length) {
            const walker = doc.createTreeWalker(node, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
              handle(walker.currentNode);
            }
          }
        }
      };
      const observer = new NativeMutationObserver((records) => {
        for (const record of records) {
          process(record.addedNodes);
        }
      });
      if (doc.documentElement) {
        process([doc.documentElement]);
      }
      observer.observe(doc, { childList: true, subtree: true });
    },

    "remove-attr"(attributes, selector) {
      const names = String(attributes || "").split(/\s*\|\s*/).filter(Boolean);
      if (!names.length) {
        return;
      }
      const query = selector || names.map((name) => `[${CSS.escape(name)}]`).join(",");
      watchDom(() => {
        for (const element of doc.querySelectorAll(query)) {
          for (const name of names) {
            element.removeAttribute(name);
          }
        }
      }, { attributes: true });
    },

    "remove-class"(classes, selector) {
      const names = String(classes || "").split(/\s*\|\s*/).filter(Boolean);
      if (!names.length) {
        return;
      }
      const query = selector || names.map((name) => `.${CSS.escape(name)}`).join(",");
      watchDom(() => {
        for (const element of doc.querySelectorAll(query)) {
          element.classList.remove(...names);
        }
      }, { attributes: true });
    },

    "set-attr"(selector, attribute, value = "") {
      if (!selector || !attribute || /^on/i.test(attribute)) {
        return;
      }
      watchDom(() => {
        for (const element of doc.querySelectorAll(selector)) {
          if (value.startsWith("[") && value.endsWith("]")) {
            const source = element.getAttribute(value.slice(1, -1));
            if (source !== null) {
              element.setAttribute(attribute, source);
            }
          } else if (element.getAttribute(attribute) !== value) {
            element.setAttribute(attribute, value);
          }
        }
      }, { attributes: true });
    },

    "no-fetch-if"(propsToMatch, responseBody = "") {
      if (!nativeFetch) {
        return;
      }
      const needles = parsePropsToMatch(propsToMatch);
      const bodyFor = () => {
        switch (responseBody) {
          case "emptyObj": return "{}";
          case "emptyArr": return "[]";
          case "true": return randomMarker().repeat(3);
          case "emptyStr":
          case "":
            return "";
          default:
            return responseBody;
        }
      };
      wrapMethod(win, "fetch", (target, thisArg, args) => {
        const details = fetchDetails(args[0], args[1]);
        if (!requestMatches(needles, details)) {
          return ReflectApply(target, thisArg, args);
        }
        const response = new NativeResponse(bodyFor(), {
          status: 200,
          statusText: "OK",
          headers: { "Content-Type": responseBody === "emptyObj" || responseBody === "emptyArr" ? "application/json" : "text/plain" }
        });
        try {
          defineProperty(response, "url", { value: details.url });
          if (responseBody === "opaque") {
            defineProperty(response, "type", { value: "opaque" });
          }
        } catch {}
        return Promise.resolve(response);
      });
    },

    "no-xhr-if"(propsToMatch, directive = "") {
      const XHR = win.XMLHttpRequest;
      if (!XHR) {
        return;
      }
      const needles = parsePropsToMatch(propsToMatch);
      const pending = new WeakMap();
      wrapMethod(XHR.prototype, "open", (target, thisArg, args) => {
        const details = { method: String(args[0] || "GET").toUpperCase(), url: "" };
        try {
          details.url = new URL(String(args[1] ?? ""), doc.baseURI).href;
        } catch {
          details.url = String(args[1] ?? "");
        }
        if (requestMatches(needles, details)) {
          pending.set(thisArg, details);
        } else {
          pending.delete(thisArg);
        }
        return ReflectApply(target, thisArg, args);
      });
      wrapMethod(XHR.prototype, "send", (target, thisArg, args) => {
        const details = pending.get(thisArg);
        if (!details) {
          return ReflectApply(target, thisArg, args);
        }
        const body = directive === "true" ? randomMarker().repeat(3) : directive === "emptyObj" ? "{}" : directive === "emptyArr" ? "[]" : "";
        const values = {
          readyState: 4,
          response: thisArg.responseType === "json" ? JSONParse(body || "null") : body,
          responseText: body,
          responseURL: details.url,
          responseXML: null,
          status: 200,
          statusText: "OK"
        };
        for (const [name, value] of Object.entries(values)) {
          try {
            defineProperty(thisArg, name, { configurable: true, get: () => value });
          } catch {}
        }
        nativeSetTimeout(() => {
          for (const type of ["readystatechange", "load", "loadend"]) {
            try {
              thisArg.dispatchEvent(new Event(type));
            } catch {}
          }
        }, 1);
        return undefined;
      });
    },

    "json-prune"(propsToRemove, requiredProps, stackNeedle) {
      const prune = makePruner(propsToRemove, requiredProps);
      const stackMatches = stackNeedle ? toMatcher(stackNeedle) : null;
      const allowed = () => !stackMatches || stackMatches(String(new Error().stack || ""));
      wrapMethod(JSON, "parse", (target, thisArg, args) => {
        const result = ReflectApply(target, thisArg, args);
        if (allowed()) {
          prune(result);
        }
        return result;
      });
      if (NativeResponse) {
        wrapMethod(NativeResponse.prototype, "json", (target, thisArg, args) =>
          ReflectApply(target, thisArg, args).then((result) => {
            prune(result);
            return result;
          })
        );
      }
    },

    "json-prune-fetch-response"(propsToRemove, requiredProps, ...extra) {
      if (!nativeFetch) {
        return;
      }
      const options = {};
      for (let index = 0; index + 1 < extra.length; index += 2) {
        options[extra[index]] = extra[index + 1];
      }
      const needles = parsePropsToMatch(options.propsToMatch);
      const prune = makePruner(propsToRemove, requiredProps);
      wrapMethod(win, "fetch", (target, thisArg, args) => {
        const details = fetchDetails(args[0], args[1]);
        const pending = ReflectApply(target, thisArg, args);
        if (!requestMatches(needles, details)) {
          return pending;
        }
        return pending.then((response) => response.clone().text().then((text) => {
          let data;
          try {
            data = JSONParse(text);
          } catch {
            return response;
          }
          if (!prune(data)) {
            return response;
          }
          const replaced = new NativeResponse(JSONStringify(data), {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers
          });
          try {
            defineProperty(replaced, "url", { value: response.url });
            defineProperty(replaced, "type", { value: response.type });
            defineProperty(replaced, "redirected", { value: response.redirected });
          } catch {}
          return replaced;
        }).catch(() => response));
      });
    },

    "json-prune-xhr-response"(propsToRemove, requiredProps, ...extra) {
      const options = {};
      for (let index = 0; index + 1 < extra.length; index += 2) {
        options[extra[index]] = extra[index + 1];
      }
      const needles = parsePropsToMatch(options.propsToMatch);
      const prune = makePruner(propsToRemove, requiredProps);
      SCRIPTLET_HELPERS.editXhrResponse(needles, (text, xhr) => {
        let data;
        if (xhr.responseType === "json" && text && typeof text === "object") {
          data = text;
          prune(data);
          return data;
        }
        try {
          data = JSONParse(text);
        } catch {
          return text;
        }
        return prune(data) ? JSONStringify(data) : text;
      });
    },

    "replace-fetch-response"(pattern, replacement = "", propsToMatch = "") {
      if (!nativeFetch || !pattern) {
        return;
      }
      const expression = toRegExp(pattern, "g");
      const needles = parsePropsToMatch(propsToMatch);
      wrapMethod(win, "fetch", (target, thisArg, args) => {
        const details = fetchDetails(args[0], args[1]);
        const pending = ReflectApply(target, thisArg, args);
        if (!requestMatches(needles, details)) {
          return pending;
        }
        return pending.then((response) => response.clone().text().then((text) => {
          expression.lastIndex = 0;
          const next = text.replace(expression, replacement);
          if (next === text) {
            return response;
          }
          const replaced = new NativeResponse(next, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers
          });
          try {
            defineProperty(replaced, "url", { value: response.url });
            defineProperty(replaced, "type", { value: response.type });
          } catch {}
          return replaced;
        }).catch(() => response));
      });
    },

    "replace-xhr-response"(pattern, replacement = "", propsToMatch = "") {
      if (!pattern) {
        return;
      }
      const expression = toRegExp(pattern, "g");
      const needles = parsePropsToMatch(propsToMatch);
      SCRIPTLET_HELPERS.editXhrResponse(needles, (text) => {
        if (typeof text !== "string") {
          return text;
        }
        expression.lastIndex = 0;
        return text.replace(expression, replacement);
      });
    },

    "set-cookie"(name, value = "", third = "", fourth = "") {
      if (!name) {
        return;
      }
      const resolved = SCRIPTLET_HELPERS.dynamicValue(value);
      let path = "/";
      let expires = "";
      // trusted-set-cookie(name, value, offsetExpiresSec, path)
      if (third && !third.startsWith("/") && third !== "none") {
        const seconds = SCRIPTLET_HELPERS.parseOffset(third);
        if (seconds !== null) {
          expires = new Date(Date.now() + seconds * 1000).toUTCString();
        }
        path = fourth || "/";
      } else if (third) {
        path = third;
      }
      SCRIPTLET_HELPERS.writeCookie(name, resolved, path, expires);
    },

    "set-cookie-reload"(name, value = "", third = "", fourth = "") {
      if (!name) {
        return;
      }
      const before = doc.cookie;
      SCRIPTLETS["set-cookie"](name, value, third, fourth);
      if (doc.cookie !== before && !SCRIPTLET_HELPERS.cookieValue(`simpl-reloaded-${name}`)) {
        SCRIPTLET_HELPERS.writeCookie(`simpl-reloaded-${name}`, "1", "/", new Date(Date.now() + 60_000).toUTCString());
        win.location.reload();
      }
    },

    "remove-cookie"(needle = "") {
      const matches = toMatcher(needle);
      const remove = () => {
        for (const entry of doc.cookie.split(";")) {
          const name = entry.split("=")[0].trim();
          if (!name || !matches(name)) {
            continue;
          }
          const expired = "Thu, 01 Jan 1970 00:00:00 GMT";
          const hostParts = win.location.hostname.split(".");
          for (let index = 0; index < hostParts.length - 1; index += 1) {
            const domain = hostParts.slice(index).join(".");
            doc.cookie = `${name}=; expires=${expired}; path=/; domain=.${domain}`;
          }
          doc.cookie = `${name}=; expires=${expired}; path=/`;
          doc.cookie = `${name}=; expires=${expired}`;
        }
      };
      remove();
      win.addEventListener("beforeunload", remove);
      doc.addEventListener("visibilitychange", remove);
    },

    "set-local-storage-item"(key, value) {
      SCRIPTLET_HELPERS.setStorageItem("localStorage", key, value);
    },

    "set-session-storage-item"(key, value) {
      SCRIPTLET_HELPERS.setStorageItem("sessionStorage", key, value);
    },

    noeval() {
      wrapMethod(win, "eval", () => undefined);
    },

    "noeval-if"(needle) {
      const matches = toMatcher(needle);
      wrapMethod(win, "eval", (target, thisArg, args) => {
        if (matches(String(args[0]))) {
          return undefined;
        }
        return ReflectApply(target, thisArg, args);
      });
    },

    "click-element"(selectors, extraMatch = "", delay = "") {
      const list = String(selectors || "").split(/\s*,\s*(?![^[]*\])/).filter(Boolean);
      if (!list.length) {
        return;
      }
      if (extraMatch) {
        const conditions = extraMatch.split(/\s*,\s*/).filter(Boolean);
        const met = conditions.every((condition) => {
          const [kind, ...rest] = condition.split(":");
          const target = rest.join(":");
          const negated = kind.startsWith("!");
          const type = kind.replace(/^!/, "");
          let present = true;
          if (type === "cookie") {
            const matcher = toRegExp(target);
            present = doc.cookie.split(";").some((entry) => matcher.test(entry.trim().split("=")[0]));
          } else if (type === "localStorage") {
            try {
              present = win.localStorage.getItem(target) !== null;
            } catch {
              present = false;
            }
          } else {
            return true;
          }
          return negated ? !present : present;
        });
        if (!met) {
          return;
        }
      }
      const wait = Math.max(0, Math.min(10_000, Number(delay) || 0));
      const queryDeep = (selector) => {
        let roots = [doc];
        const parts = selector.split(/\s*>>>\s*/);
        for (let index = 0; index < parts.length; index += 1) {
          const found = [];
          for (const root of roots) {
            const element = root.querySelector(parts[index]);
            if (element) {
              found.push(index === parts.length - 1 ? element : element.shadowRoot);
            }
          }
          roots = found.filter(Boolean);
          if (!roots.length) {
            return null;
          }
        }
        return roots[0] || null;
      };
      let position = 0;
      const started = Date.now();
      let observer = null;
      const tryNext = () => {
        if (position >= list.length || Date.now() - started > 10_000) {
          observer?.disconnect();
          return;
        }
        const element = queryDeep(list[position]);
        if (!element) {
          return;
        }
        position += 1;
        nativeSetTimeout(() => {
          try {
            element.click();
          } catch {}
          tryNext();
        }, wait);
      };
      onReady(() => {
        observer = new NativeMutationObserver(tryNext);
        observer.observe(doc.documentElement, { childList: true, subtree: true });
        tryNext();
        nativeSetTimeout(() => observer?.disconnect(), 10_000);
      });
    },

    "href-sanitizer"(selector, source = "text") {
      if (!selector) {
        return;
      }
      const extract = (anchor) => {
        if (source === "text") {
          return anchor.textContent.trim();
        }
        if (source.startsWith("[") && source.endsWith("]")) {
          return anchor.getAttribute(source.slice(1, -1)) || "";
        }
        if (source.startsWith("?")) {
          try {
            return new URL(anchor.href).searchParams.get(source.slice(1)) || "";
          } catch {
            return "";
          }
        }
        return "";
      };
      watchDom(() => {
        for (const anchor of doc.querySelectorAll(selector)) {
          const target = extract(anchor);
          if (!/^https?:\/\//.test(target)) {
            continue;
          }
          try {
            const url = new URL(target);
            if (anchor.href !== url.href) {
              anchor.setAttribute("href", url.href);
            }
          } catch {}
        }
      });
    },

    nowebrtc() {
      for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) {
        if (typeof win[name] !== "function") {
          continue;
        }
        const Stub = function () {
          return {
            close: noopFunc,
            createDataChannel: noopFunc,
            createOffer: () => Promise.reject(new DOMException("", "NotSupportedError")),
            setRemoteDescription: () => Promise.reject(new DOMException("", "NotSupportedError")),
            addEventListener: noopFunc,
            removeEventListener: noopFunc
          };
        };
        Stub.prototype = win[name].prototype;
        try {
          win[name] = Stub;
        } catch {}
      }
    },

    nobab() {
      const detector = {
        onDetected() { return detector; },
        onNotDetected(callback) { try { callback(); } catch {} return detector; },
        check: falseFunc,
        emitEvent() { return detector; },
        clearEvent: noopFunc,
        setOption() { return detector; }
      };
      SCRIPTLETS["set-constant"]("blockAdBlock", "{}");
      try {
        defineProperty(win, "blockAdBlock", { configurable: true, get: () => detector, set: noopFunc });
        defineProperty(win, "sniffAdBlock", { configurable: true, get: () => detector, set: noopFunc });
      } catch {}
    },

    nofab() {
      function FuckAdBlock() {}
      FuckAdBlock.prototype = {
        check: falseFunc,
        clearEvent: noopFunc,
        emitEvent() { return this; },
        on(detected, callback) { if (!detected) { try { callback(); } catch {} } return this; },
        onDetected() { return this; },
        onNotDetected(callback) { try { callback(); } catch {} return this; },
        setOption() { return this; },
        options: { set() { return this; }, get: noopFunc }
      };
      const instance = new FuckAdBlock();
      for (const [name, value] of [["FuckAdBlock", FuckAdBlock], ["BlockAdBlock", FuckAdBlock], ["fuckAdBlock", instance], ["blockAdBlock", instance]]) {
        try {
          defineProperty(win, name, { configurable: true, get: () => value, set: noopFunc });
        } catch {}
      }
    },

    "no-requestAnimationFrame-if"(needle) {
      const matches = toMatcher(needle);
      wrapMethod(win, "requestAnimationFrame", (target, thisArg, args) => {
        if (matches(safeString(args[0]))) {
          args[0] = noopFunc;
        }
        return ReflectApply(target, thisArg, args);
      });
    },

    "prevent-element-src-loading"(tagName, pattern) {
      const tag = String(tagName || "").toLowerCase();
      const ctorName = { script: "HTMLScriptElement", img: "HTMLImageElement", iframe: "HTMLIFrameElement", link: "HTMLLinkElement" }[tag];
      if (!ctorName || !win[ctorName]) {
        return;
      }
      const matches = toRegExp(pattern);
      const placeholder = {
        script: "data:text/javascript;base64,KCk9Pnt9",
        img: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
        iframe: "data:text/html;base64,PGRpdj48L2Rpdj4=",
        link: "data:text/plain;base64,"
      }[tag];
      const property = tag === "link" ? "href" : "src";
      const proto = win[ctorName].prototype;
      const descriptor = getOwnPropertyDescriptor(proto, property);
      if (descriptor?.set) {
        try {
          defineProperty(proto, property, {
            ...descriptor,
            set(value) {
              return ReflectApply(descriptor.set, this, [matches.test(String(value)) ? placeholder : value]);
            }
          });
        } catch {}
      }
      wrapMethod(win.Element?.prototype, "setAttribute", (target, thisArg, args) => {
        if (thisArg instanceof win[ctorName] && String(args[0]).toLowerCase() === property && matches.test(String(args[1]))) {
          args[1] = placeholder;
        }
        return ReflectApply(target, thisArg, args);
      });
    },

    "disable-newtab-links"() {
      doc.addEventListener("click", (event) => {
        const anchor = event.target?.closest?.("a[target]");
        if (anchor && anchor.target !== "_self") {
          anchor.removeAttribute("target");
        }
      }, true);
    },

    "close-window"(pattern = "") {
      const matches = toMatcher(pattern);
      if (matches(win.location.href)) {
        try {
          win.close();
        } catch {}
      }
    },

    "refresh-defuser"() {
      onReady(() => {
        for (const meta of doc.querySelectorAll("meta[http-equiv=\"refresh\" i]")) {
          meta.remove();
        }
      });
    },

    "spoof-css"(selector, ...pairs) {
      if (!selector) {
        return;
      }
      const spoofs = {};
      for (let index = 0; index + 1 < pairs.length; index += 2) {
        spoofs[pairs[index]] = pairs[index + 1];
      }
      const camel = (name) => name.replace(/-([a-z])/g, (match, letter) => letter.toUpperCase());
      wrapMethod(win, "getComputedStyle", (target, thisArg, args) => {
        const style = ReflectApply(target, thisArg, args);
        let element = args[0];
        try {
          if (!(element instanceof Element) || !element.matches(selector)) {
            return style;
          }
        } catch {
          return style;
        }
        return new Proxy(style, {
          get(object, prop) {
            const key = typeof prop === "string" ? prop : "";
            if (key && (spoofs[key] !== undefined || spoofs[key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)] !== undefined)) {
              return spoofs[key] ?? spoofs[key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)];
            }
            if (key === "getPropertyValue") {
              return (name) => (spoofs[name] !== undefined || spoofs[camel(name)] !== undefined
                ? spoofs[name] ?? spoofs[camel(name)]
                : object.getPropertyValue(name));
            }
            const value = Reflect.get(object, prop, object);
            return typeof value === "function" ? value.bind(object) : value;
          }
        });
      });
    },

    "no-innerHTML-if"(selector = "", pattern = "") {
      const matches = toRegExp(pattern);
      const descriptor = getOwnPropertyDescriptor(win.Element.prototype, "innerHTML");
      if (!descriptor?.set) {
        return;
      }
      try {
        defineProperty(win.Element.prototype, "innerHTML", {
          ...descriptor,
          set(value) {
            try {
              if ((!selector || this.matches(selector)) && matches.test(String(value))) {
                return undefined;
              }
            } catch {}
            return ReflectApply(descriptor.set, this, [value]);
          }
        });
      } catch {}
    },

    "popads-dummy"() {
      for (const name of ["PopAds", "popns"]) {
        try {
          defineProperty(win, name, { configurable: false, get: () => noopFunc, set: noopFunc });
        } catch {}
      }
    }
  };

  const SCRIPTLET_HELPERS = {
    parseOffset(text) {
      const value = String(text).trim();
      if (/^\d+$/.test(value)) {
        return Number(value);
      }
      const match = value.match(/^(\d+)\s*(year|month|week|day|hour|minute|second)s?$/i);
      if (!match) {
        return null;
      }
      const unit = { year: 31_536_000, month: 2_592_000, week: 604_800, day: 86_400, hour: 3_600, minute: 60, second: 1 }[match[2].toLowerCase()];
      return Number(match[1]) * unit;
    },

    dynamicValue(value) {
      switch (value) {
        case "$now$": return String(Date.now());
        case "$currentDate$": return new Date().toUTCString();
        case "$currentISODate$": return new Date().toISOString();
        case "emptyObj": return "{}";
        case "emptyArr": return "[]";
        case "''":
        case "emptyStr": return "";
        default: return String(value ?? "");
      }
    },

    cookieValue(name) {
      for (const entry of doc.cookie.split(";")) {
        const separator = entry.indexOf("=");
        if (separator > 0 && entry.slice(0, separator).trim() === name) {
          return entry.slice(separator + 1).trim();
        }
      }
      return null;
    },

    writeCookie(name, value, path, expires) {
      if (SCRIPTLET_HELPERS.cookieValue(name) === value) {
        return;
      }
      let cookie = `${name}=${value}`;
      if (path && path !== "none") {
        cookie += `; path=${path}`;
      }
      if (expires) {
        cookie += `; expires=${expires}`;
      }
      try {
        doc.cookie = cookie;
      } catch {}
    },

    setStorageItem(area, key, value) {
      if (!key) {
        return;
      }
      let storage;
      try {
        storage = win[area];
      } catch {
        return;
      }
      if (!storage) {
        return;
      }
      try {
        if (value === "$remove$" || value === "undefined") {
          if (key.startsWith("/") && key.endsWith("/")) {
            const matcher = toRegExp(key);
            for (let index = storage.length - 1; index >= 0; index -= 1) {
              const name = storage.key(index);
              if (name && matcher.test(name)) {
                storage.removeItem(name);
              }
            }
          } else {
            storage.removeItem(key);
          }
          return;
        }
        const resolved = SCRIPTLET_HELPERS.dynamicValue(value);
        if (storage.getItem(key) !== resolved) {
          storage.setItem(key, resolved);
        }
      } catch {}
    },

    // Rewrites the body of matching XHR responses.
    editXhrResponse(needles, edit) {
      const XHR = win.XMLHttpRequest;
      if (!XHR) {
        return;
      }
      const matched = new WeakMap();
      wrapMethod(XHR.prototype, "open", (target, thisArg, args) => {
        const details = { method: String(args[0] || "GET").toUpperCase(), url: "" };
        try {
          details.url = new URL(String(args[1] ?? ""), doc.baseURI).href;
        } catch {
          details.url = String(args[1] ?? "");
        }
        if (requestMatches(needles, details)) {
          matched.set(thisArg, { done: false, value: undefined });
        } else {
          matched.delete(thisArg);
        }
        return ReflectApply(target, thisArg, args);
      });
      const proto = XHR.prototype;
      const readValue = (xhr, name, getter) => {
        const state = matched.get(xhr);
        const original = ReflectApply(getter, xhr, []);
        if (!state || xhr.readyState !== 4) {
          return original;
        }
        if (!state.done) {
          state.done = true;
          try {
            const responseType = xhr.responseType;
            const source = responseType === "" || responseType === "text"
              ? ReflectApply(getOwnPropertyDescriptor(proto, "responseText").get, xhr, [])
              : ReflectApply(getOwnPropertyDescriptor(proto, "response").get, xhr, []);
            state.value = edit(source, xhr);
          } catch {
            state.value = undefined;
            state.failed = true;
          }
        }
        if (state.failed) {
          return original;
        }
        if (name === "responseText") {
          return typeof state.value === "string" ? state.value : original;
        }
        return state.value;
      };
      for (const name of ["response", "responseText"]) {
        const descriptor = getOwnPropertyDescriptor(proto, name);
        if (!descriptor?.get) {
          continue;
        }
        const getter = descriptor.get;
        try {
          defineProperty(proto, name, {
            ...descriptor,
            get() {
              return readValue(this, name, getter);
            }
          });
        } catch {}
      }
    }
  };

  // -------------------------------------------------------------------------
  // Run what applies to this page.

  const hostname = hostnameOf();
  if (!hostname) {
    return;
  }
  const candidates = hostnameCandidates(hostname);
  const done = new Set();

  for (const data of queue) {
    if (!data || !Array.isArray(data.calls) || !data.hosts) {
      continue;
    }
    const excepted = new Set();
    for (const candidate of candidates) {
      for (const key of data.exceptions?.[candidate] || []) {
        excepted.add(key);
      }
    }
    if (excepted.has("*")) {
      continue;
    }
    for (const candidate of candidates) {
      for (const callIndex of data.hosts[candidate] || []) {
        const call = data.calls[callIndex];
        if (!Array.isArray(call)) {
          continue;
        }
        const key = JSONStringify(call);
        if (done.has(key) || excepted.has(key)) {
          continue;
        }
        done.add(key);
        const [name, ...args] = call;
        const scriptlet = SCRIPTLETS[name];
        if (!scriptlet) {
          continue;
        }
        try {
          scriptlet(...args);
        } catch {}
      }
    }
  }
  void getPrototypeOf;
})();
