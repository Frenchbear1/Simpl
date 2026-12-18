// Color picker: pick any pixel on screen (EyeDropper), copy it as HEX/RGB/HSL, keep a history,
// and see the main colors this page uses.
(() => {
  "use strict";
  if (globalThis.SimplToolColor) return;
  globalThis.SimplToolColor = true;
  const { h, icon, panel, toast, copy, send } = globalThis.SimplKit;
  const HISTORY_KEY = "simpl_color_history";

  const PANEL_CSS = `
    .swatch { height: 64px; border-radius: 12px; border: 1px solid var(--line); margin-bottom: 10px; display: grid; place-items: end start; padding: 8px; }
    .swatch span { font: 700 12px/1 ui-monospace, Menlo, Consolas, monospace; padding: 4px 7px; border-radius: 6px; background: rgba(255,255,255,.85); color: #0f172a; }
    .codes { display: grid; gap: 4px; }
    .code { display: flex; align-items: center; gap: 8px; padding: 4px 4px 4px 10px; border-radius: 10px; background: var(--surface-2); }
    .code b { width: 34px; color: var(--muted); font-size: 11px; }
    .code span { flex: 1; font: 600 12.5px/1.3 ui-monospace, Menlo, Consolas, monospace; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0 10px; }
    .chip { width: 28px; height: 28px; min-height: 28px; padding: 0; border-radius: 8px; border: 1px solid var(--line); cursor: pointer; }
    .chip:hover:not(:disabled) { transform: scale(1.1); }
    h4 { margin: 12px 0 2px; font-size: 12px; color: var(--muted); font-weight: 650; }
  `;

  const hex2rgb = (hex) => {
    const m = hex.replace("#", "");
    const n = parseInt(m.length === 3 ? m.split("").map((c) => c + c).join("") : m.slice(0, 6), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const rgb2hex = (r, g, b) => `#${[r, g, b].map((x) => Math.round(x).toString(16).padStart(2, "0")).join("")}`;
  const rgb2hsl = (r, g, b) => {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let hue = 0;
    let s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      hue = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      hue /= 6;
    }
    return [Math.round(hue * 360), Math.round(s * 100), Math.round(l * 100)];
  };
  const parseCss = (value) => {
    const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[, /]+([\d.]+))?/.exec(value || "");
    if (!m) return null;
    if (m[4] !== undefined && Number(m[4]) < 0.5) return null;
    return rgb2hex(+m[1], +m[2], +m[3]);
  };

  const start = async () => {
    let history = (await chrome.storage.local.get(HISTORY_KEY))[HISTORY_KEY] || [];
    let current = history[0] || "#38a3d1";
    const ui = panel({
      tool: "color",
      title: "Color picker",
      subtitle: "Pick any color on your screen",
      iconSvg: '<svg viewBox="0 0 24 24" width="16" height="16"><path d="m14 7 3 3"/><path d="M5 19l1-4 9.5-9.5a2.1 2.1 0 0 1 3 3L9 18z"/></svg>',
      width: 320,
      css: PANEL_CSS,
      onClose: () => globalThis.SimplTools.closed("color")
    });
    const swatch = h("div", { class: "swatch" }, h("span"));
    const codes = h("div", { class: "codes" });
    const histEl = h("div", { class: "chips" });
    const paletteEl = h("div", { class: "chips" });
    const pickBtn = h("button", { type: "button", class: "primary", html: `${icon("cursor")} Pick a color` });
    ui.body.append(swatch, codes, h("h4", { text: "Recent" }), histEl, h("h4", { text: "This page's colors" }), paletteEl);
    ui.foot.hidden = false;
    const hoverBtn = h("button", { type: "button", title: "Hover any text to see its font and its colors as HEX", text: "Hover text" });
    hoverBtn.addEventListener("click", () => send({ type: "SIMPL_TOOL_RUN", tool: "fonts" }));
    ui.foot.append(h("span", { class: "grow small muted", text: "Click a code to copy it" }), hoverBtn, pickBtn);

    const show = (hex) => {
      current = hex;
      const [r, g, b] = hex2rgb(hex);
      const [hh, s, l] = rgb2hsl(r, g, b);
      swatch.style.background = hex;
      swatch.querySelector("span").textContent = hex.toUpperCase();
      codes.textContent = "";
      for (const [k, v] of [["HEX", hex.toUpperCase()], ["RGB", `rgb(${r}, ${g}, ${b})`], ["HSL", `hsl(${hh}, ${s}%, ${l}%)`]]) {
        const b2 = h("button", { type: "button", class: "icon", title: "Copy", html: icon("copy", 14) });
        const row = h("div", { class: "code" }, h("b", { text: k }), h("span", { text: v }), b2);
        b2.addEventListener("click", async () => toast((await copy(v)) ? `Copied ${v}` : "Couldn't copy"));
        codes.append(row);
      }
    };
    const chip = (hex, where) => {
      const c = h("button", { type: "button", class: "chip", title: `${hex.toUpperCase()} (click to use)`, style: { background: hex } });
      c.addEventListener("click", async () => {
        show(hex);
        toast((await copy(hex.toUpperCase())) ? `Copied ${hex.toUpperCase()}` : hex.toUpperCase());
      });
      where.append(c);
    };
    const renderHistory = () => {
      histEl.textContent = "";
      if (!history.length) histEl.append(h("span", { class: "small muted", text: "Colors you pick show up here." }));
      history.forEach((x) => chip(x, histEl));
    };

    // The page's palette: colors of visible text, backgrounds and borders, most used first.
    const counts = new Map();
    let n = 0;
    for (const el of document.querySelectorAll("body, body *")) {
      if (++n > 4000) break;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const cs = getComputedStyle(el);
      const area = Math.min(r.width * r.height, 400000);
      for (const [prop, weight] of [["background-color", area / 400], ["color", (el.childNodes.length ? 20 : 0)], ["border-top-color", cs.borderTopWidth !== "0px" ? 5 : 0]]) {
        if (!weight) continue;
        const hex = parseCss(cs.getPropertyValue(prop));
        if (hex) counts.set(hex, (counts.get(hex) || 0) + weight);
      }
    }
    [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 18).forEach(([hex]) => chip(hex, paletteEl));

    pickBtn.addEventListener("click", async () => {
      if (!("EyeDropper" in window)) {
        toast("This browser has no screen color picker. Use Chrome or Edge 95+.");
        return;
      }
      try {
        const { sRGBHex } = await new window.EyeDropper().open();
        const hex = sRGBHex.startsWith("#") ? sRGBHex.toLowerCase() : parseCss(sRGBHex) || sRGBHex;
        show(hex);
        history = [hex, ...history.filter((x) => x !== hex)].slice(0, 16);
        await chrome.storage.local.set({ [HISTORY_KEY]: history });
        renderHistory();
        await copy(hex.toUpperCase());
        toast(`Copied ${hex.toUpperCase()}`);
      } catch {
        // Cancelled with Esc.
      }
    });

    show(current);
    renderHistory();
    pickBtn.focus();
    return { stop: () => ui.close() };
  };

  globalThis.SimplTools.register("color", { start });
})();
