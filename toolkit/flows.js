// Flows: record what you do on a site, then replay it with one click or automatically.
// The service worker (toolkit/tools-background.js) keeps the recording or replay going
// across page loads and re-injects this file on each new page.
(() => {
  "use strict";
  if (globalThis.SimplToolFlows) return;
  globalThis.SimplToolFlows = true;
  const { h, icon, esc, panel, send, toast, isOurs, sleep, createHost, highlighter } = globalThis.SimplKit;

  const TEST_ATTRS = ["data-testid", "data-test", "data-test-id", "data-qa", "data-cy", "data-automation-id"];
  const SENSITIVE_AC = /(^|\s)(current-password|new-password|one-time-code|cc-number|cc-csc|cc-exp)/i;
  const SPEED = { fast: 60, normal: 350, slow: 900 };
  const FIND_TIMEOUT = 12000;

  // ---------------------------------------------------------- element helpers
  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const stable = (v) => v && v.length <= 120 && !/\d{5,}/.test(v) && !/[a-f0-9]{12,}/i.test(v) && !/^(?:css|sc|jss|jsx|ember|react|svelte|mui|chakra)[-_]?[a-z0-9]{5,}$/i.test(v);
  const visible = (el) => {
    if (!(el instanceof Element) || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) !== 0;
  };
  const actionable = (el) => (el instanceof Element
    ? el.closest('button, a, input, textarea, select, option, label, summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="option"], [role="checkbox"], [role="switch"], [contenteditable=""], [contenteditable="true"], [onclick], [tabindex]') || el
    : null);
  const isEditable = (el) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el?.isContentEditable === true;
  const isSensitive = (el) => el instanceof Element && ((el.getAttribute("type") || "").toLowerCase() === "password" || SENSITIVE_AC.test(el.getAttribute("autocomplete") || ""));
  const textOf = (el) => (el instanceof HTMLInputElement ? (["button", "submit", "reset"].includes(el.type) ? el.value : el.placeholder || "") : norm(el.innerText || el.textContent || "")).slice(0, 120);
  const labelFor = (el) => {
    if (el.id) {
      try {
        const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (l) return norm(l.textContent).slice(0, 80);
      } catch {
        // ignore
      }
    }
    const wrap = el.closest("label");
    return wrap ? norm(wrap.textContent).slice(0, 80) : "";
  };

  const cssPath = (el) => {
    if (el.id && stable(el.id)) {
      const s = `#${CSS.escape(el.id)}`;
      try {
        if (document.querySelectorAll(s).length === 1) return s;
      } catch {
        // continue
      }
    }
    const parts = [];
    for (let e = el; e && e.nodeType === 1 && parts.length < 8; e = e.parentElement) {
      let part = e.localName;
      const cls = [...e.classList].filter(stable).slice(0, 2);
      if (cls.length) part += cls.map((c) => `.${CSS.escape(c)}`).join("");
      const parent = e.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.localName === e.localName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(e) + 1})`;
      }
      parts.unshift(part);
      const sel = parts.join(" > ");
      try {
        if (document.querySelectorAll(sel).length === 1) return sel;
      } catch {
        // continue
      }
      if (e.id && stable(e.id)) {
        parts[0] = `#${CSS.escape(e.id)}`;
        break;
      }
    }
    return parts.join(" > ");
  };

  const locate = (el) => {
    const loc = { tag: el.localName, css: cssPath(el) };
    if (el.id && stable(el.id)) loc.id = el.id;
    for (const a of TEST_ATTRS) {
      const v = el.getAttribute(a);
      if (v) {
        loc.test = [a, v.slice(0, 200)];
        break;
      }
    }
    for (const a of ["name", "aria-label", "placeholder", "type", "role", "title", "href"]) {
      const v = el.getAttribute(a);
      if (v && v.length < 300) loc[a === "aria-label" ? "aria" : a] = a === "href" ? v : norm(v);
    }
    const t = textOf(el);
    if (t) loc.text = t;
    const label = labelFor(el);
    if (label) loc.label = label;
    const r = el.getBoundingClientRect();
    loc.point = { x: (r.left + r.width / 2) / innerWidth, y: (r.top + r.height / 2 + scrollY) / Math.max(1, document.documentElement.scrollHeight) };
    return loc;
  };

  // Finds the element a step was recorded on, trying the most reliable clues first.
  const resolve = (loc) => {
    if (!loc) return null;
    const tryOne = (sel) => {
      try {
        const els = [...document.querySelectorAll(sel)].filter(visible);
        return els.length === 1 ? els[0] : els.length > 1 ? els : null;
      } catch {
        return null;
      }
    };
    const q = (v) => String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const tag = /^[a-z][a-z0-9-]*$/.test(loc.tag || "") ? loc.tag : "*";
    const direct = [];
    if (loc.test) direct.push(`[${loc.test[0]}="${q(loc.test[1])}"]`);
    if (loc.id) direct.push(`#${CSS.escape(loc.id)}`);
    if (loc.name) direct.push(`${tag}[name="${q(loc.name)}"]`);
    if (loc.aria) direct.push(`${tag}[aria-label="${q(loc.aria)}"]`);
    if (loc.placeholder) direct.push(`${tag}[placeholder="${q(loc.placeholder)}"]`);
    if (loc.css) direct.push(loc.css);
    const textMatch = (els) => {
      if (!loc.text) return null;
      const want = loc.text.toLowerCase();
      return els.find((e) => textOf(e).toLowerCase() === want) || null;
    };
    for (const sel of direct) {
      const r = tryOne(sel);
      if (r instanceof Element) return r;
      if (Array.isArray(r)) {
        const t = textMatch(r);
        if (t) return t;
      }
    }
    if (loc.text) {
      const want = loc.text.toLowerCase();
      const els = [...document.querySelectorAll(tag)].filter(visible);
      const exact = els.filter((e) => textOf(e).toLowerCase() === want);
      if (exact.length) return exact.sort((a, b) => a.getElementsByTagName("*").length - b.getElementsByTagName("*").length)[0];
      if (want.length > 3) {
        const part = els.filter((e) => textOf(e).toLowerCase().includes(want));
        if (part.length) return part.sort((a, b) => textOf(a).length - textOf(b).length)[0];
      }
    }
    if (loc.label) {
      for (const l of document.querySelectorAll("label")) {
        if (norm(l.textContent).toLowerCase() === loc.label.toLowerCase()) {
          const c = l.control || l.querySelector("input,select,textarea");
          if (c && visible(c)) return c;
        }
      }
    }
    if (loc.href && tag === "a") {
      const a = [...document.querySelectorAll("a[href]")].find((x) => x.getAttribute("href") === loc.href && visible(x));
      if (a) return a;
    }
    return null;
  };

  const ready = (el, type) => el && el.isConnected && visible(el) && !el.matches?.(":disabled") && el.getAttribute?.("aria-disabled") !== "true" &&
    !((type === "input" || type === "select") && el.readOnly) && getComputedStyle(el).pointerEvents !== "none";

  const waitFor = (loc, type, timeout = FIND_TIMEOUT, signal) => new Promise((done) => {
    const t0 = Date.now();
    const check = () => {
      if (signal?.stopped) return done(null);
      const el = resolve(loc);
      if (ready(el, type)) return done(el);
      if (Date.now() - t0 > timeout) return done(null);
      setTimeout(check, 120);
    };
    check();
  });

  const VOLATILE = /^(state|nonce|code|session_state|sid|token|ticket|ts|timestamp|_|utm_.*|fbclid|gclid|ref|returnurl|return_url|redirect_uri|continue)$/i;
  const sameRoute = (a, b) => {
    try {
      const x = new URL(a);
      const y = new URL(b);
      if (x.origin !== y.origin || x.pathname.replace(/\/$/, "") !== y.pathname.replace(/\/$/, "")) return false;
      for (const [k, v] of x.searchParams) if (!VOLATILE.test(k) && y.searchParams.get(k) !== v) return false;
      return true;
    } catch {
      return false;
    }
  };

  const describe = (step) => {
    const l = step.locator || {};
    const what = l.text || l.label || l.aria || l.placeholder || l.name || l.title || l.tag || "element";
    const short = `“${String(what).slice(0, 40)}”`;
    switch (step.type) {
      case "navigate": return `Open ${String(step.url || "").replace(/^https?:\/\/(www\.)?/, "").slice(0, 60)}`;
      case "click": return `Click ${short}`;
      case "input": return typeof step.checked === "boolean" ? `${step.checked ? "Tick" : "Untick"} ${short}` : `Type in ${short}`;
      case "select": return `Choose “${String(step.text || step.value).slice(0, 30)}” in ${short}`;
      case "key": return `Press ${step.key}`;
      case "scroll": return "Scroll";
      case "wait": return `Wait ${Math.round((step.ms || 0) / 100) / 10}s`;
      default: return step.type;
    }
  };

  // ---------------------------------------------------------- performing steps
  const setNative = (el, value) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc?.set) desc.set.call(el, value);
    else el.value = value;
  };
  const fire = (el, type, init = {}) => el.dispatchEvent(new (type.startsWith("pointer") ? PointerEvent : type.startsWith("key") ? KeyboardEvent : type.startsWith("mouse") || type === "click" ? MouseEvent : Event)(type, { bubbles: true, cancelable: true, composed: true, view: window, ...init }));
  const clickLike = (el) => {
    const r = el.getBoundingClientRect();
    const init = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, buttons: 1, pointerId: 1, pointerType: "mouse", isPrimary: true };
    fire(el, "pointerover", init);
    fire(el, "mouseover", init);
    fire(el, "pointerdown", init);
    fire(el, "mousedown", init);
    if (typeof el.focus === "function") el.focus({ preventScroll: true });
    fire(el, "pointerup", { ...init, buttons: 0 });
    fire(el, "mouseup", { ...init, buttons: 0 });
    el.click();
  };
  const typeInto = (el, value) => {
    el.focus?.({ preventScroll: true });
    if (el.isContentEditable) {
      document.execCommand?.("selectAll", false);
      if (!document.execCommand?.("insertText", false, value)) el.textContent = value;
    } else {
      setNative(el, value);
    }
    el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: value }));
    fire(el, "change");
  };
  const pressKey = (el, key) => {
    const target = el || document.activeElement || document.body;
    const codes = { Enter: 13, Escape: 27, Tab: 9 };
    const init = { key, code: key, keyCode: codes[key] || 0, which: codes[key] || 0 };
    const notPrevented = fire(target, "keydown", init);
    fire(target, "keypress", init);
    fire(target, "keyup", init);
    // Synthetic Enter doesn't submit forms by itself, so do what the browser would.
    if (key === "Enter" && notPrevented && target instanceof HTMLInputElement && target.form) {
      setTimeout(() => {
        if (!target.isConnected) return;
        try {
          target.form.requestSubmit();
        } catch {
          // The form may have no submit button; nothing else to do.
        }
      }, 250);
    }
  };

  // ---------------------------------------------------------- the runtime
  const PANEL_CSS = `
    .flow { display: grid; gap: 6px; }
    .flow .item { gap: 6px; }
    .flow .item .grow { cursor: default; }
    .flow .auto { display: flex; align-items: center; gap: 4px; font-size: 11px; color: var(--muted); }
    .flow .auto input { accent-color: var(--accent); margin: 0; }
    .bar .status { max-width: 46vw; }
    .ask { display: flex; gap: 6px; align-items: center; padding: 0 4px; }
    .ask input { min-height: 30px; width: 200px; }
    .pickhint { position: fixed; left: 50%; top: 70px; transform: translateX(-50%); padding: 8px 14px; border-radius: 999px; background: #0f172a; color: #fff; font-weight: 600; pointer-events: none; }
    .shield { position: fixed; inset: 0; pointer-events: auto; cursor: crosshair; }
  `;

  let rt = null; // the live runtime on this page

  const makeRuntime = () => {
    const { host, shadow } = createHost("flows-hud", PANEL_CSS);
    const hud = { host, shadow, bar: null };
    let stopped = false;
    const cleanups = [];
    const self = {
      mode: "",
      stop() {
        if (stopped) return;
        stopped = true;
        cleanups.forEach((fn) => fn());
        host.remove();
        rt = null;
      }
    };

    const setBar = (status, buttons = [], { rec = false } = {}) => {
      hud.bar?.remove();
      const bar = h("div", { class: "bar", role: "toolbar", "aria-label": "Flow" },
        h("span", { class: "status" }, h("span", { class: `dot${rec ? " rec" : ""}` }), h("span", { class: "label", text: status })));
      for (const b of buttons) {
        if (b === "|") {
          bar.append(h("span", { class: "sep" }));
          continue;
        }
        if (b instanceof Node) {
          bar.append(b);
          continue;
        }
        const btn = h("button", { type: "button", class: b.primary ? "primary" : b.danger ? "danger" : "", html: `${b.icon ? icon(b.icon, 14) : ""}${esc(b.label)}`, title: b.title || "" });
        // Don't steal focus from the page while recording or replaying.
        btn.addEventListener("mousedown", (e) => e.preventDefault());
        btn.addEventListener("click", b.onClick);
        bar.append(btn);
      }
      shadow.append(bar);
      hud.bar = bar;
      return bar;
    };
    const setStatus = (text) => {
      const label = hud.bar?.querySelector(".label");
      if (label) label.textContent = text;
    };

    // ------------------------------------------------ recording
    const record = async (sessionState) => {
      self.mode = "record";
      let count = Math.max(0, (sessionState.steps?.length || 1) - 1);
      const learning = Boolean(sessionState.learnFor);
      const pending = new Map();
      let lastScroll = 0;
      const statusText = () => `${learning ? "Showing the fix" : "Recording"} · ${count} step${count === 1 ? "" : "s"}`;
      // Steps go out one after another so they're saved in the order they happened.
      let sending = Promise.resolve();
      const push = (step) => {
        const stamped = { ...step, at: Date.now() };
        sending = sending.then(async () => {
          const res = await send({ type: "SIMPL_FLOW_STEP", step: stamped });
          if (res?.ok) {
            count = res.count;
            setStatus(statusText());
          }
        });
        return sending;
      };
      const flush = (el) => {
        const p = pending.get(el);
        if (!p) return;
        clearTimeout(p);
        pending.delete(el);
        if (!el.isConnected && !(el instanceof Element)) return;
        if (el instanceof HTMLInputElement && el.type === "file") return;
        const secret = isSensitive(el);
        const value = el.isContentEditable ? norm(el.innerText).slice(0, 20000) : String(el.value ?? "").slice(0, 20000);
        push({ type: "input", url: location.href, locator: locate(el), value: secret ? "" : value, secret, ask: secret, label: secret ? "Password" : "" });
        if (secret) toast("Passwords aren't saved. Simpl asks for them when the flow runs, unless the browser fills them in.");
      };
      const flushAll = () => [...pending.keys()].forEach(flush);
      const onClick = (e) => {
        if (isOurs(e.target) || !e.isTrusted) return;
        flushAll();
        const el = actionable(e.target);
        if (!el) return;
        if (el instanceof HTMLSelectElement || el instanceof HTMLOptionElement) return;
        if (el instanceof HTMLInputElement && ["checkbox", "radio", "text", "email", "search", "password", "number", "tel", "url"].includes(el.type)) return;
        if (el instanceof HTMLTextAreaElement) return;
        if (el instanceof HTMLLabelElement && el.control && ["checkbox", "radio"].includes(el.control.type)) return;
        push({ type: "click", url: location.href, locator: locate(el) });
      };
      const onInput = (e) => {
        if (isOurs(e.target) || !e.isTrusted) return;
        const el = e.target;
        if (!isEditable(el) || (el instanceof HTMLInputElement && ["checkbox", "radio"].includes(el.type))) return;
        clearTimeout(pending.get(el));
        pending.set(el, setTimeout(() => flush(el), 700));
      };
      const onChange = (e) => {
        if (isOurs(e.target) || !e.isTrusted) return;
        const el = e.target;
        if (el instanceof HTMLSelectElement) {
          push({ type: "select", url: location.href, locator: locate(el), value: el.value, text: norm(el.selectedOptions[0]?.textContent || "") });
        } else if (el instanceof HTMLInputElement && ["checkbox", "radio"].includes(el.type)) {
          push({ type: "input", url: location.href, locator: locate(el), checked: el.checked, value: el.value });
        } else if (isEditable(el)) {
          flush(el);
        }
      };
      const onKey = (e) => {
        if (isOurs(e.target) || !e.isTrusted || !["Enter", "Escape"].includes(e.key)) return;
        if (e.key === "Enter" && e.target instanceof HTMLTextAreaElement) return;
        if (isEditable(e.target)) flush(e.target);
        push({ type: "key", url: location.href, key: e.key, locator: e.target instanceof Element && e.target !== document.body ? locate(e.target) : null });
      };
      const onScroll = () => {
        const now = Date.now();
        if (now - lastScroll < 500) return;
        lastScroll = now;
        setTimeout(() => push({ type: "scroll", url: location.href, x: Math.round(scrollX), y: Math.round(scrollY) }), 300);
      };
      const onHide = () => flushAll();
      window.addEventListener("click", onClick, true);
      window.addEventListener("input", onInput, true);
      window.addEventListener("change", onChange, true);
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("scroll", onScroll, { capture: true, passive: true });
      window.addEventListener("pagehide", onHide, true);
      cleanups.push(() => {
        window.removeEventListener("click", onClick, true);
        window.removeEventListener("input", onInput, true);
        window.removeEventListener("change", onChange, true);
        window.removeEventListener("keydown", onKey, true);
        window.removeEventListener("scroll", onScroll, { capture: true });
        window.removeEventListener("pagehide", onHide, true);
        pending.forEach((t) => clearTimeout(t));
      });
      // Pages reached by typing a link or a bookmark are recorded as "open this page".
      push({ type: "navigate", url: location.href, passive: true });

      const finish = async (discard = false) => {
        flushAll();
        await sleep(80);
        const res = await send({ type: "SIMPL_FLOW_RECORD_FINISH", discard });
        self.stop();
        if (discard) toast("Recording thrown away.");
        else if (res?.ok) toast(learning ? "Fixed. The flow uses your new steps from now on." : `Saved “${res.flow.name}” with ${res.flow.steps.length - 1} steps.`);
        else toast(res?.error || "Nothing was saved.");
        if (res?.ok && !learning) openPanel({ highlight: res.flow.id });
      };
      setBar(statusText(), [
        { label: "Undo", icon: "rotate", title: "Remove the last step", onClick: async () => {
          const r = await send({ type: "SIMPL_FLOW_RECORD_UNDO" });
          if (r?.ok) {
            count = r.count;
            setStatus(statusText());
          }
        } },
        { label: "Wait", icon: "pause", title: "Add a 2 second pause here", onClick: () => push({ type: "wait", ms: 2000, url: location.href }) },
        "|",
        { label: "Finish", icon: "check", primary: true, onClick: () => finish(false) },
        { label: "Discard", icon: "trash", onClick: () => finish(true) }
      ], { rec: true });
    };

    // ------------------------------------------------ replaying
    const play = async (sessionState, flow) => {
      self.mode = "play";
      const signal = { stopped: false, paused: false };
      cleanups.push(() => { signal.stopped = true; });
      const steps = flow.steps;
      let index = sessionState.index || 1;
      const vars = sessionState.vars || {};
      const total = steps.length - 1;
      const delay = SPEED[sessionState.speed] ?? SPEED.normal;
      const hl = highlighter(shadow, { color: "#22c55e" });

      const stopRun = async (message) => {
        signal.stopped = true;
        await send({ type: "SIMPL_FLOW_PLAY_DONE", completed: false });
        self.stop();
        if (message) toast(message);
      };
      const runningBar = () => setBar(`Playing “${flow.name}” · step ${Math.min(index, total)} of ${total}`, [
        { label: "Pause", icon: "pause", onClick: (e) => {
          signal.paused = !signal.paused;
          e.currentTarget.innerHTML = signal.paused ? `${icon("play", 14)}Resume` : `${icon("pause", 14)}Pause`;
        } },
        { label: "Stop", icon: "stop", onClick: () => stopRun("Flow stopped.") }
      ]);
      runningBar();

      const askValue = (step) => new Promise((done) => {
        const input = h("input", { type: step.secret ? "password" : "text", placeholder: step.label || describe(step), "aria-label": step.label || "Value" });
        const ok = h("button", { type: "button", class: "primary", text: "Continue" });
        const wrap = h("span", { class: "ask" }, input, ok);
        setBar(`${step.secret ? "Enter the password" : `Value for ${describe(step)}`}`, [wrap, { label: "Stop", icon: "stop", onClick: () => { done(null); stopRun("Flow stopped."); } }]);
        const go = () => {
          done(input.value);
          runningBar();
        };
        ok.addEventListener("click", go);
        input.addEventListener("keydown", (e) => {
          e.stopPropagation();
          if (e.key === "Enter") go();
        });
        setTimeout(() => input.focus(), 50);
      });

      const pickElement = () => new Promise((done) => {
        const shield = h("div", { class: "shield" });
        const hint = h("div", { class: "pickhint", text: "Click the element this step should use · Esc to cancel" });
        const pickHl = highlighter(shadow);
        shadow.append(shield, hint);
        const under = (e) => {
          shield.style.pointerEvents = "none";
          const el = document.elementFromPoint(e.clientX, e.clientY);
          shield.style.pointerEvents = "auto";
          return el && !isOurs(el) ? actionable(el) : null;
        };
        const end = (el) => {
          shield.remove();
          hint.remove();
          pickHl.remove();
          window.removeEventListener("keydown", onEsc, true);
          done(el);
        };
        const onEsc = (e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            end(null);
          }
        };
        shield.addEventListener("mousemove", (e) => {
          const el = under(e);
          if (el) pickHl.show(el.getBoundingClientRect(), describe({ type: "click", locator: { text: textOf(el), tag: el.localName } }));
        });
        shield.addEventListener("click", (e) => end(under(e)));
        window.addEventListener("keydown", onEsc, true);
      });

      const blocked = (step, why) => new Promise((done) => {
        setBar(`${why} (step ${index} of ${total})`, [
          { label: "Retry", icon: "rotate", onClick: () => { runningBar(); done("retry"); } },
          { label: "Point to it", icon: "cursor", title: "Click the right element and the flow learns it", onClick: async () => {
            const el = await pickElement();
            if (!el) return;
            step.locator = locate(el);
            await send({ type: "SIMPL_FLOW_FIX_STEP", flowId: flow.id, stepId: step.id, locator: step.locator });
            toast("Got it. The flow will use that from now on.");
            runningBar();
            done("retry");
          } },
          { label: "Skip", onClick: () => { runningBar(); done("skip"); } },
          { label: "Re-record from here", title: "Do the rest yourself and the flow learns it", onClick: async () => {
            signal.stopped = true;
            await send({ type: "SIMPL_FLOW_LEARN", flowId: flow.id, index });
            self.stop();
            rt = makeRuntime();
            rt.record({ steps: [{}], learnFor: { flowId: flow.id, index } });
            done("learn");
          } },
          { label: "Stop", icon: "stop", danger: true, onClick: () => { done("stop"); stopRun("Flow stopped."); } }
        ]);
      });

      while (index <= total && !signal.stopped) {
        while (signal.paused && !signal.stopped) await sleep(200);
        if (signal.stopped) return;
        const step = steps[index];
        setStatus(`Playing “${flow.name}” · ${index} of ${total}: ${describe(step)}`);

        // Wait briefly for the page this step was recorded on (a click may still be loading it).
        if (step.url && step.type !== "navigate" && !sameRoute(location.href, step.url)) {
          const t0 = Date.now();
          while (Date.now() - t0 < 5000 && !sameRoute(location.href, step.url) && !signal.stopped) await sleep(150);
        }

        if (step.type === "navigate") {
          if (!sameRoute(location.href, step.url)) {
            const t0 = Date.now();
            while (Date.now() - t0 < 4000 && !sameRoute(location.href, step.url)) await sleep(150);
            if (!sameRoute(location.href, step.url)) {
              await send({ type: "SIMPL_FLOW_PROGRESS", index: index + 1 });
              location.href = step.url;
              return;
            }
          }
          index += 1;
          continue;
        }
        if (step.type === "wait") {
          await sleep(Math.min(120000, step.ms || 1000));
          index += 1;
          await send({ type: "SIMPL_FLOW_PROGRESS", index });
          continue;
        }
        if (step.type === "scroll") {
          window.scrollTo({ left: step.x || 0, top: step.y || 0, behavior: delay > 200 ? "smooth" : "auto" });
          await sleep(Math.min(400, delay));
          index += 1;
          continue;
        }

        let el = null;
        if (step.type === "key" && !step.locator) {
          el = document.activeElement;
        } else {
          el = await waitFor(step.locator, step.type, FIND_TIMEOUT, signal);
        }
        if (signal.stopped) return;
        if (!el) {
          const answer = await blocked(step, `Couldn't find ${describe(step).replace(/^\w+ /, "")}`);
          if (answer === "retry") continue;
          if (answer === "skip") {
            index += 1;
            continue;
          }
          return;
        }
        el.scrollIntoView?.({ block: "center", inline: "nearest" });
        hl.show(el.getBoundingClientRect(), describe(step));
        await sleep(Math.max(40, delay / 2));
        hl.hide();

        let value = step.value;
        if (step.type === "input" && step.ask && typeof step.checked !== "boolean") {
          // Leave a field the browser already filled (saved passwords) alone.
          if (step.secret && el.value) {
            index += 1;
            continue;
          }
          if (vars[step.id] === undefined) {
            const v = await askValue(step);
            if (v === null) return;
            vars[step.id] = v;
          }
          value = vars[step.id];
        }

        // Save progress first: this action may load a new page.
        await send({ type: "SIMPL_FLOW_PROGRESS", index: index + 1 });
        try {
          if (step.type === "click") clickLike(el);
          else if (step.type === "input" && typeof step.checked === "boolean") {
            if (el.checked !== step.checked) clickLike(el);
          } else if (step.type === "input") typeInto(el, value ?? "");
          else if (step.type === "select") {
            el.focus?.();
            setNative(el, step.value);
            fire(el, "input");
            fire(el, "change");
          } else if (step.type === "key") pressKey(el, step.key);
        } catch (error) {
          const answer = await blocked(step, `That step failed: ${error.message || error}`);
          if (answer === "retry") continue;
          if (answer !== "skip") return;
        }
        index += 1;
        await sleep(delay);
      }
      if (signal.stopped) return;
      const res = await send({ type: "SIMPL_FLOW_PLAY_DONE", completed: true });
      self.stop();
      if (!res?.again) toast(`Flow “${flow.name}” finished.`);
    };

    self.record = record;
    self.play = play;
    return self;
  };

  // ---------------------------------------------------------- the Flows panel
  let panelUi = null;
  const openPanel = async ({ highlight } = {}) => {
    panelUi?.close();
    const host = location.hostname.replace(/^www\./, "");
    const ui = panel({
      tool: "flows",
      title: "Flows",
      subtitle: host,
      iconSvg: '<svg viewBox="0 0 24 24" width="16" height="16"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.5 6H15a3 3 0 0 1 0 6H9a3 3 0 0 0 0 6h6.5"/></svg>',
      width: 360,
      css: PANEL_CSS,
      onClose: () => {
        panelUi = null;
        globalThis.SimplTools.closed("flows");
      }
    });
    panelUi = ui;
    const listEl = h("div", { class: "flow" });
    ui.body.append(
      h("p", { class: "hint", text: "Record what you do here once. Replay it with one click, or let it run by itself whenever you open the page." }),
      listEl);
    const recBtn = h("button", { type: "button", class: "primary", html: `${icon("record")} Record a new flow` });
    const libBtn = h("button", { type: "button", class: "ghost", text: "All flows" });
    ui.foot.hidden = false;
    ui.foot.append(libBtn, h("span", { class: "grow" }), recBtn);
    libBtn.addEventListener("click", () => send({ type: "SIMPL_FLOW_OPEN_LIBRARY" }));
    recBtn.addEventListener("click", async () => {
      const res = await send({ type: "SIMPL_FLOW_RECORD_START" });
      if (!res?.ok) return toast(res?.error || "Couldn't start recording.");
      ui.close();
      rt?.stop();
      rt = makeRuntime();
      rt.record({ steps: [{}] });
      toast("Recording. Do the steps, then press Finish.");
    });
    const render = async () => {
      const res = await send({ type: "SIMPL_FLOW_LIST", host });
      listEl.textContent = "";
      const flows = res?.flows || [];
      if (!flows.length) {
        listEl.append(h("div", { class: "empty", text: "No flows for this site yet." }));
        return;
      }
      for (const f of flows) {
        const play = h("button", { type: "button", class: "icon primary", title: "Play", html: icon("play", 14) });
        const edit = h("button", { type: "button", class: "icon", title: "Edit", html: '<svg viewBox="0 0 24 24" width="14" height="14"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>' });
        const auto = h("input", { type: "checkbox", checked: Boolean(f.autoRun), title: "Run by itself when this page opens" });
        const item = h("div", { class: "item", style: f.id === highlight ? { outline: "2px solid var(--accent)" } : {} },
          h("div", { class: "grow" }, h("span", { class: "t", text: f.name }), h("span", { class: "u", text: `${f.steps.length - 1} steps${f.runs ? ` · run ${f.runs}×` : ""}` })),
          h("label", { class: "auto", title: "Run by itself when this page opens" }, auto, "Auto"),
          edit, play);
        play.addEventListener("click", async () => {
          ui.close();
          const r = await send({ type: "SIMPL_FLOW_PLAY", flowId: f.id, fromPage: true });
          if (!r?.ok) return toast(r?.error || "Couldn't play that flow.");
          if (r.navigating) return;
          rt?.stop();
          rt = makeRuntime();
          rt.play(r.session, r.flow);
        });
        edit.addEventListener("click", () => send({ type: "SIMPL_FLOW_OPEN_LIBRARY", flowId: f.id }));
        auto.addEventListener("change", async () => {
          const all = (await chrome.storage.local.get("simpl_flows")).simpl_flows || [];
          for (const x of all) {
            if (x.host !== f.host) continue;
            // One automatic flow per start page keeps things predictable.
            if (x.id === f.id) x.autoRun = auto.checked;
            else if (auto.checked && x.autoRun && x.startUrl === f.startUrl) x.autoRun = false;
          }
          await chrome.storage.local.set({ simpl_flows: all });
          toast(auto.checked ? "This flow now runs by itself when the page opens." : "Automatic run turned off.");
          render();
        });
        listEl.append(item);
      }
    };
    render();
    return ui;
  };

  // ---------------------------------------------------------- entry point
  const start = async (options = {}) => {
    const state = await send({ type: "SIMPL_FLOW_STATE" });
    const s = state?.session;
    if (s && !rt) {
      rt = makeRuntime();
      if (s.mode === "record") rt.record(s);
      else if (s.mode === "play" && state.flow) rt.play(s, state.flow);
      else rt.stop();
    }
    if (options.resume) return { oneShot: true };
    if (s) {
      toast(s.mode === "record" ? "Recording is on. Use Finish in the bar at the top." : "A flow is playing. Use Stop in the bar at the top.");
      return { oneShot: true };
    }
    const ui = await openPanel();
    return { stop: () => ui.close() };
  };

  globalThis.SimplTools.register("flows", { start });
})();
