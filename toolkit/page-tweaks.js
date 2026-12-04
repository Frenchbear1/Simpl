// Small page tweaks: Auto-scroll, Auto-refresh, Edit page text, Dark page, Allow copy.
(() => {
  "use strict";
  if (globalThis.SimplToolTweaks) return;
  globalThis.SimplToolTweaks = true;
  const { h, icon, createHost, toast, send, clamp, panel } = globalThis.SimplKit;

  const btn = (html, title, fn) => {
    const el = h("button", { type: "button", html, title: title || "" });
    el.addEventListener("mousedown", (e) => e.preventDefault());
    el.addEventListener("click", fn);
    return el;
  };

  // ---------------------------------------------------------- auto-scroll
  const autoscroll = async () => {
    const { host, shadow } = createHost("autoscroll", ".bar { top: auto; bottom: 22px; } input[type=range] { width: 140px; accent-color: var(--accent); }");
    let speed = Number((await chrome.storage.local.get("simpl_autoscroll_speed")).simpl_autoscroll_speed) || 60;
    let paused = false;
    let carry = 0;
    let last = performance.now();
    let raf = 0;
    const label = h("span", { class: "status" });
    const range = h("input", { type: "range", min: "10", max: "600", step: "5", value: String(speed), "aria-label": "Speed" });
    const pauseBtn = btn(icon("pause", 14), "Pause (P)", () => setPaused(!paused));
    const setLabel = () => { label.textContent = paused ? "Paused" : `Scrolling · ${speed} px/s`; };
    const setPaused = (p) => {
      paused = p;
      pauseBtn.innerHTML = icon(p ? "play" : "pause", 14);
      setLabel();
      last = performance.now();
    };
    range.addEventListener("input", () => {
      speed = Number(range.value);
      setLabel();
      chrome.storage.local.set({ simpl_autoscroll_speed: speed }).catch(() => {});
    });
    const bar = h("div", { class: "bar" }, label, btn(icon("minus", 14), "Slower (−)", () => { range.value = String((speed = clamp(speed - 10, 10, 600))); setLabel(); }), range,
      btn(icon("plus", 14), "Faster (+)", () => { range.value = String((speed = clamp(speed + 10, 10, 600))); setLabel(); }), pauseBtn, btn(icon("close"), "Stop", () => stop()));
    shadow.append(bar);
    setLabel();
    const scroller = () => {
      const el = document.scrollingElement || document.documentElement;
      if (el.scrollHeight > innerHeight + 10) return null;
      // Pages that scroll inside a box: use the biggest scrollable box.
      let best = null;
      for (const e of document.querySelectorAll("body *")) {
        if (e.scrollHeight > e.clientHeight + 50 && e.clientHeight > innerHeight * 0.5 && /(auto|scroll)/.test(getComputedStyle(e).overflowY)) {
          if (!best || e.clientHeight > best.clientHeight) best = e;
        }
      }
      return best;
    };
    const box = scroller();
    const tick = (now) => {
      const dt = Math.min(100, now - last);
      last = now;
      if (!paused) {
        carry += (speed * dt) / 1000;
        const step = Math.floor(carry);
        if (step >= 1) {
          carry -= step;
          if (box) box.scrollTop += step;
          else window.scrollBy(0, step);
          const atEnd = box ? box.scrollTop + box.clientHeight >= box.scrollHeight - 2 : innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
          if (atEnd) setPaused(true);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const onKey = (e) => {
      if (/input|textarea|select/i.test(e.target?.tagName || "") || e.target?.isContentEditable) return;
      if (e.key === "p" || e.key === "P") setPaused(!paused);
      else if (e.key === "+" || e.key === "=") range.value = String((speed = clamp(speed + 10, 10, 600)));
      else if (e.key === "-") range.value = String((speed = clamp(speed - 10, 10, 600)));
      else return;
      setLabel();
      e.preventDefault();
    };
    // Scrolling by hand pauses briefly so you can read.
    const onWheel = () => {
      if (!paused) last = performance.now() + 800;
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("wheel", onWheel, { passive: true });
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("wheel", onWheel);
      host.remove();
      globalThis.SimplTools.closed("autoscroll");
    };
    return { stop };
  };

  // ---------------------------------------------------------- auto-refresh
  const refresh = async (options = {}) => {
    const current = options.resume ? { seconds: options.seconds } : (await send({ type: "SIMPL_TOOL_REFRESH_GET" })).refresh;
    const css = ".pill { position: fixed; right: 16px; bottom: 16px; display: flex; gap: 8px; align-items: center; padding: 5px 5px 5px 14px; border-radius: 999px; background: var(--surface); border: 1px solid var(--line); box-shadow: var(--shadow); pointer-events: auto; font-weight: 600; } .pill button { min-height: 28px; } .choices { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }";
    if (current?.seconds) {
      // Running: show a small countdown with Stop.
      const { host, shadow } = createHost("refresh", css);
      let left = current.seconds;
      const label = h("span", { text: "" });
      const fmt = (s) => (s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`);
      const stopBtn = btn("Stop", "Stop refreshing this tab", async () => {
        await send({ type: "SIMPL_TOOL_REFRESH_SET", seconds: 0 });
        stop();
        toast("Auto-refresh stopped.");
      });
      shadow.append(h("div", { class: "pill" }, h("span", { html: icon("rotate", 14) }), label, stopBtn));
      const timer = setInterval(() => {
        left -= 1;
        label.textContent = `Refreshing in ${fmt(Math.max(0, left))}`;
        if (left <= 0) {
          clearInterval(timer);
          location.reload();
        }
      }, 1000);
      label.textContent = `Refreshing in ${fmt(left)}`;
      let stopped = false;
      const stop = () => {
        if (stopped) return;
        stopped = true;
        clearInterval(timer);
        host.remove();
        globalThis.SimplTools.closed("refresh");
      };
      return { stop, noEscape: true };
    }
    const ui = panel({
      tool: "refresh",
      title: "Auto-refresh",
      subtitle: "Reload this tab on a timer",
      iconSvg: icon("rotate", 16),
      width: 300,
      css,
      onClose: () => globalThis.SimplTools.closed("refresh")
    });
    const choices = h("div", { class: "choices" });
    for (const [s, t] of [[5, "5s"], [10, "10s"], [30, "30s"], [60, "1m"], [120, "2m"], [300, "5m"], [900, "15m"], [1800, "30m"]]) {
      choices.append(btn(t, "", async () => {
        await send({ type: "SIMPL_TOOL_REFRESH_SET", seconds: s });
        ui.close();
        globalThis.SimplTools.start("refresh", { resume: true, keepOpen: true, seconds: s });
      }));
    }
    const custom = h("input", { type: "number", min: "2", max: "86400", placeholder: "Seconds" });
    const go = btn("Start", "", async () => {
      const s = Math.round(Number(custom.value));
      if (!(s >= 2)) return custom.focus();
      await send({ type: "SIMPL_TOOL_REFRESH_SET", seconds: s });
      ui.close();
      globalThis.SimplTools.start("refresh", { resume: true, keepOpen: true, seconds: s });
    });
    ui.body.append(h("p", { class: "hint", text: "Keeps going until you press Stop or close the tab, even after each reload." }), choices,
      h("div", { class: "row", style: { marginTop: "10px" } }, custom, go));
    return { stop: () => ui.close() };
  };

  // ---------------------------------------------------------- edit page text
  const edit = async () => {
    const { host, shadow } = createHost("edit", "");
    const before = document.designMode;
    document.designMode = "on";
    const bar = h("div", { class: "bar" }, h("span", { class: "status" }, h("span", { class: "dot" }), "Click any text to change it. Reload the page to undo everything."),
      btn(`${icon("check", 14)}Done`, "Stop editing (Esc)", () => stop()));
    bar.querySelector("button").classList.add("primary");
    shadow.append(bar);
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      document.designMode = before === "on" ? "off" : before;
      host.remove();
      globalThis.SimplTools.closed("edit");
    };
    return { stop };
  };

  // ---------------------------------------------------------- dark page
  const dark = async () => {
    const style = document.createElement("style");
    style.id = "simpl-dark-page";
    style.textContent = `
      html { filter: invert(0.92) hue-rotate(180deg) !important; background: #fff !important; }
      img, video, picture, canvas, iframe, embed, object, svg image, [style*="background-image"], simpl-tool-ui, dh-distraction-hider-ui { filter: invert(1) hue-rotate(180deg) !important; }
      picture img, a img:has(+ img) { filter: none !important; }
    `;
    document.documentElement.append(style);
    toast("Dark page on. Run it again to turn it off.");
    return { stop: () => { style.remove(); toast("Dark page off."); }, noEscape: true };
  };

  // ---------------------------------------------------------- allow copy, select and right-click
  const unlock = async () => {
    const style = document.createElement("style");
    style.textContent = "*, *::before, *::after { -webkit-user-select: text !important; user-select: text !important; -webkit-touch-callout: default !important; } ::selection { background: #b4d5fe !important; color: inherit !important; }";
    document.documentElement.append(style);
    const EVENTS = ["contextmenu", "copy", "cut", "paste", "selectstart", "dragstart", "beforecopy", "keydown", "mousedown", "mouseup"];
    // Let the browser's own behavior through by stopping the site's blockers from hearing the event.
    const guard = (e) => {
      if (e.type === "keydown" && !((e.ctrlKey || e.metaKey) && /^[acvxp]$/i.test(e.key))) return;
      if ((e.type === "mousedown" || e.type === "mouseup") && e.button !== 2) return;
      e.stopImmediatePropagation();
    };
    for (const t of EVENTS) window.addEventListener(t, guard, true);
    for (const el of [document, document.body, ...document.querySelectorAll("[oncontextmenu],[oncopy],[onselectstart],[ondragstart],[onpaste],[oncut],[onmousedown]")]) {
      for (const a of ["oncontextmenu", "oncopy", "oncut", "onpaste", "onselectstart", "ondragstart", "onmousedown"]) el?.removeAttribute?.(a);
    }
    toast("Copying, selecting and right-click are back on for this page.");
    return {
      stop: () => {
        style.remove();
        for (const t of EVENTS) window.removeEventListener(t, guard, true);
        toast("Back to the site's own rules.");
      },
      noEscape: true
    };
  };

  globalThis.SimplTools.register("autoscroll", { start: autoscroll });
  globalThis.SimplTools.register("refresh", { start: refresh, toggle: false });
  globalThis.SimplTools.register("edit", { start: edit });
  globalThis.SimplTools.register("dark", { start: dark });
  globalThis.SimplTools.register("unlock", { start: unlock });
})();
