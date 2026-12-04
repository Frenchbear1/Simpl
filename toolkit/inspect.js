// Inspect styles: hover anything to see its size, font, colors and spacing. Click to pin it,
// then copy its CSS or selector.
(() => {
  "use strict";
  if (globalThis.SimplToolInspect) return;
  globalThis.SimplToolInspect = true;
  const { h, icon, createHost, toast, copy, isOurs, cssPath, esc } = globalThis.SimplKit;

  const PANEL_CSS = `
    .box { position: fixed; pointer-events: none; box-sizing: border-box; }
    .m { background: rgba(249,115,22,.22); }
    .p { background: rgba(34,197,94,.22); }
    .c { background: rgba(56,163,209,.25); outline: 1px solid rgba(56,163,209,.9); }
    .tip { position: fixed; pointer-events: none; min-width: 230px; max-width: 320px; padding: 10px 12px; border-radius: 12px; background: #0f172a; color: #e2e8f0;
      font: 500 12px/1.5 Inter, system-ui, sans-serif; box-shadow: 0 12px 34px rgba(2,6,23,.4); }
    .tip.pinned { pointer-events: auto; }
    .tip .sel { font: 700 12px/1.4 ui-monospace, Menlo, Consolas, monospace; color: #7dd3fc; word-break: break-all; margin-bottom: 6px; }
    .tip .row { display: grid; grid-template-columns: 74px 1fr; gap: 6px; }
    .tip .k { color: #94a3b8; }
    .tip .sw { display: inline-block; width: 11px; height: 11px; border-radius: 3px; border: 1px solid rgba(255,255,255,.4); vertical-align: -1px; margin-right: 5px; }
    .tip .acts { display: flex; gap: 6px; margin-top: 8px; }
    .tip button { color: #e2e8f0; border-color: rgba(255,255,255,.2); min-height: 26px; font-size: 11.5px; }
    .tip button:hover:not(:disabled) { background: rgba(255,255,255,.1); color: #fff; }
    .bar { top: auto; bottom: 18px; }
  `;

  const start = async () => {
    const { host, shadow } = createHost("inspect", PANEL_CSS);
    const mBox = h("div", { class: "box m" });
    const pBox = h("div", { class: "box p" });
    const cBox = h("div", { class: "box c" });
    const tip = h("div", { class: "tip", hidden: true });
    const close = h("button", { type: "button", class: "icon", html: icon("close") });
    const bar = h("div", { class: "bar" }, h("span", { class: "status" }, h("span", { class: "dot" }), "Hover to inspect · click to pin · Esc to close"), close);
    shadow.append(mBox, pBox, cBox, tip, bar);
    let pinned = null;
    let current = null;

    const px = (v) => parseFloat(v) || 0;
    const place = (box, r) => Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${Math.max(0, r.width)}px`, height: `${Math.max(0, r.height)}px` });
    const describe = (el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const sides = (p) => ["top", "right", "bottom", "left"].map((s) => px(cs.getPropertyValue(`${p}-${s}`)));
      const m = sides("margin");
      const p = sides("padding");
      place(mBox, { left: r.left - m[3], top: r.top - m[0], width: r.width + m[1] + m[3], height: r.height + m[0] + m[2] });
      place(pBox, r);
      place(cBox, { left: r.left + p[3] + px(cs.borderLeftWidth), top: r.top + p[0] + px(cs.borderTopWidth), width: r.width - p[1] - p[3] - px(cs.borderLeftWidth) - px(cs.borderRightWidth), height: r.height - p[0] - p[2] - px(cs.borderTopWidth) - px(cs.borderBottomWidth) });
      const fam = cs.fontFamily.split(",")[0].replace(/["']/g, "").trim();
      const fmt = (a) => (a.every((x) => x === a[0]) ? `${a[0]}px` : a.map((x) => `${x}`).join(" "));
      const name = `${el.localName}${el.id ? `#${el.id}` : ""}${[...el.classList].slice(0, 3).map((c) => `.${c}`).join("")}`;
      const rows = [
        ["Size", `${Math.round(r.width * 10) / 10} × ${Math.round(r.height * 10) / 10}`],
        ["Font", `${esc(fam)} ${cs.fontWeight}`],
        ["Text", `${cs.fontSize} / ${cs.lineHeight}`],
        ["Color", `<span class="sw" style="background:${cs.color}"></span>${cs.color}`],
        ["Background", cs.backgroundColor !== "rgba(0, 0, 0, 0)" ? `<span class="sw" style="background:${cs.backgroundColor}"></span>${cs.backgroundColor}` : "none"],
        ["Margin", fmt(m)],
        ["Padding", fmt(p)],
        ["Radius", cs.borderRadius],
        ["Display", `${cs.display}${cs.position !== "static" ? ` · ${cs.position}` : ""}`]
      ];
      tip.innerHTML = `<div class="sel">${esc(name)}</div>${rows.map(([k, v]) => `<div class="row"><span class="k">${k}</span><span>${v}</span></div>`).join("")}`;
      tip.hidden = false;
      return { cs, r };
    };
    const position = (x, y) => {
      const tr = tip.getBoundingClientRect();
      let left = x + 16;
      let top = y + 16;
      if (left + tr.width > innerWidth - 8) left = x - tr.width - 16;
      if (top + tr.height > innerHeight - 8) top = y - tr.height - 16;
      tip.style.left = `${Math.max(8, left)}px`;
      tip.style.top = `${Math.max(8, top)}px`;
    };
    const cssOf = (el) => {
      const cs = getComputedStyle(el);
      const keys = ["display", "position", "width", "height", "margin", "padding", "font-family", "font-size", "font-weight", "line-height", "letter-spacing", "color", "background-color", "background-image", "border", "border-radius", "box-shadow", "text-align", "gap", "flex-direction", "justify-content", "align-items", "grid-template-columns", "opacity", "transform"];
      const skip = new Set(["none", "normal", "auto", "0px", "rgba(0, 0, 0, 0)", "static", "1", "0px none rgb(0, 0, 0)"]);
      const lines = keys.map((k) => [k, cs.getPropertyValue(k)]).filter(([, v]) => v && !skip.has(v));
      return `${cssPath(el)} {\n${lines.map(([k, v]) => `  ${k}: ${v};`).join("\n")}\n}`;
    };

    const onMove = (e) => {
      if (pinned || isOurs(e.target)) return;
      const el = e.target instanceof Element ? e.target : null;
      if (!el || el === document.documentElement) return;
      current = el;
      describe(el);
      position(e.clientX, e.clientY);
    };
    const onClick = (e) => {
      if (isOurs(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      if (pinned) {
        pinned = null;
        tip.classList.remove("pinned");
        onMove(e);
        return;
      }
      if (!current) return;
      pinned = current;
      describe(pinned);
      tip.classList.add("pinned");
      const acts = h("div", { class: "acts" });
      const copyCss = h("button", { type: "button", text: "Copy CSS" });
      const copySel = h("button", { type: "button", text: "Copy selector" });
      const unpin = h("button", { type: "button", text: "Unpin" });
      copyCss.addEventListener("click", async () => toast((await copy(cssOf(pinned))) ? "CSS copied" : "Couldn't copy"));
      copySel.addEventListener("click", async () => toast((await copy(cssPath(pinned))) ? "Selector copied" : "Couldn't copy"));
      unpin.addEventListener("click", () => {
        pinned = null;
        tip.classList.remove("pinned");
      });
      acts.append(copyCss, copySel, unpin);
      tip.append(acts);
    };
    const swallow = (e) => {
      if (!isOurs(e.target)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const onScroll = () => {
      if (pinned) describe(pinned);
    };
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("mousedown", swallow, true);
    window.addEventListener("scroll", onScroll, true);
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("mousedown", swallow, true);
      window.removeEventListener("scroll", onScroll, true);
      host.remove();
      globalThis.SimplTools.closed("inspect");
    };
    close.addEventListener("click", stop);
    return { stop };
  };

  globalThis.SimplTools.register("inspect", { start });
})();
