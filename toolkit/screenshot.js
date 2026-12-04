// Screenshot: capture what you see, the whole page, a dragged area or one element.
// The capture itself happens in toolkit/shot.html, which opens next to this tab.
(() => {
  "use strict";
  if (globalThis.SimplToolScreenshot) return;
  globalThis.SimplToolScreenshot = true;
  const { h, icon, createHost, send, toast, isOurs, highlighter, sleep } = globalThis.SimplKit;

  const PANEL_CSS = `
    .shield { position: fixed; inset: 0; pointer-events: auto; cursor: crosshair; }
    .sel { position: fixed; border: 2px solid var(--accent); background: color-mix(in srgb, var(--accent) 12%, transparent); box-shadow: 0 0 0 99999px rgba(8,13,22,.35); pointer-events: none; }
    .size { position: absolute; right: 0; bottom: -26px; padding: 3px 8px; border-radius: 6px; background: #0f172a; color: #fff; font: 600 11px/1.3 Inter, system-ui, sans-serif; white-space: nowrap; }
  `;

  const start = async () => {
    const { host, shadow } = createHost("shot", PANEL_CSS);
    let stopped = false;
    let cleanupMode = () => {};
    const stop = () => {
      if (stopped) return;
      stopped = true;
      cleanupMode();
      host.remove();
      globalThis.SimplTools.closed("shot");
    };
    const go = async (message) => {
      cleanupMode();
      host.remove();
      // Let the page repaint without Simpl's bar before it is captured.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      await sleep(60);
      const res = await send({ type: "SIMPL_TOOL_SHOT", ...message });
      stopped = true;
      globalThis.SimplTools.closed("shot");
      if (!res?.ok) toast(res?.error || "Couldn't take the screenshot.");
    };

    const area = () => {
      cleanupMode();
      const shield = h("div", { class: "shield" });
      const sel = h("div", { class: "sel", hidden: true });
      const size = h("span", { class: "size" });
      sel.append(size);
      shadow.append(shield, sel);
      bar.hidden = true;
      toast("Drag over the part you want. Esc to cancel.");
      let d = null;
      const rectOf = (e) => {
        const x = Math.min(d.x, e.clientX);
        const y = Math.min(d.y, e.clientY);
        return { x, y, w: Math.abs(e.clientX - d.x), h: Math.abs(e.clientY - d.y) };
      };
      shield.addEventListener("pointerdown", (e) => {
        d = { x: e.clientX, y: e.clientY };
        shield.setPointerCapture(e.pointerId);
      });
      shield.addEventListener("pointermove", (e) => {
        if (!d) return;
        const r = rectOf(e);
        Object.assign(sel.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
        sel.hidden = false;
        size.textContent = `${Math.round(r.w)} × ${Math.round(r.h)}`;
      });
      shield.addEventListener("pointerup", (e) => {
        if (!d) return;
        const r = rectOf(e);
        d = null;
        if (r.w < 4 || r.h < 4) return;
        go({ mode: "region", rect: { x: r.x + scrollX, y: r.y + scrollY, w: r.w, h: r.h } });
      });
      cleanupMode = () => {
        shield.remove();
        sel.remove();
        bar.hidden = false;
        cleanupMode = () => {};
      };
    };

    const element = () => {
      cleanupMode();
      bar.hidden = true;
      const hl = highlighter(shadow);
      let target = null;
      toast("Click the element you want. Esc to cancel.");
      const move = (e) => {
        if (isOurs(e.target)) return;
        target = e.target instanceof Element ? e.target : null;
        if (target) {
          const r = target.getBoundingClientRect();
          hl.show(r, `${Math.round(r.width)} × ${Math.round(r.height)}`);
        }
      };
      const click = (e) => {
        if (isOurs(e.target) || !target) return;
        e.preventDefault();
        e.stopPropagation();
        const r = target.getBoundingClientRect();
        hl.remove();
        go({ mode: "region", rect: { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height } });
      };
      const wheel = (e) => {
        // Scroll up/down over the highlight to pick the parent/child.
        if (!target || !e.altKey) return;
        e.preventDefault();
        if (e.deltaY < 0 && target.parentElement && target.parentElement !== document.documentElement) target = target.parentElement;
        else if (e.deltaY > 0 && target.firstElementChild) target = target.firstElementChild;
        const r = target.getBoundingClientRect();
        hl.show(r, `${Math.round(r.width)} × ${Math.round(r.height)}`);
      };
      window.addEventListener("mousemove", move, true);
      window.addEventListener("click", click, true);
      window.addEventListener("wheel", wheel, { capture: true, passive: false });
      cleanupMode = () => {
        window.removeEventListener("mousemove", move, true);
        window.removeEventListener("click", click, true);
        window.removeEventListener("wheel", wheel, { capture: true });
        hl.remove();
        bar.hidden = false;
        cleanupMode = () => {};
      };
    };

    const btn = (label, svg, onClick, title) => {
      const b = h("button", { type: "button", html: `${svg}${label}`, title: title || label });
      b.addEventListener("click", onClick);
      return b;
    };
    const ic = (p) => `<svg viewBox="0 0 24 24" width="15" height="15">${p}</svg>`;
    const bar = h("div", { class: "bar", role: "toolbar", "aria-label": "Screenshot" },
      h("span", { class: "status" }, h("span", { class: "dot" }), "Screenshot"),
      btn("Visible", ic('<rect x="3" y="5" width="18" height="14" rx="2"/>'), () => go({ mode: "visible" }), "What you see now"),
      btn("Full page", ic('<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M9 7h6M9 11h6M9 15h4"/>'), () => go({ mode: "full" }), "The whole page, top to bottom"),
      btn("Area", ic('<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/>'), area, "Drag over a part of the page"),
      btn("Element", icon("cursor"), element, "Click one element (Alt+scroll to pick a bigger or smaller one)"),
      h("span", { class: "sep" }),
      btn("", icon("close"), () => stop(), "Close (Esc)"));
    shadow.append(bar);
    return { stop: () => { if (!stopped) { cleanupMode(); stop(); } } };
  };

  globalThis.SimplTools.register("shot", { start });
})();
