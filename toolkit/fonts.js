// Font finder: hover any text to see the font that is actually drawn (not just the CSS stack),
// its size, weight and line height, and its text and background colors as HEX. Click to pin and
// copy. The side panel lists every font the page uses; click one to flash where it is used.
(() => {
  "use strict";
  if (globalThis.SimplToolFonts) return;
  globalThis.SimplToolFonts = true;
  const { h, icon, panel, createHost, toast, copy, isOurs, send } = globalThis.SimplKit;

  const GENERIC = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded", "math", "emoji", "fangsong", "-apple-system", "blinkmacsystemfont"]);
  const TIP_CSS = `
    .tip { position: fixed; pointer-events: none; min-width: 240px; max-width: 340px; padding: 11px 13px; border-radius: 12px; background: #0f172a; color: #e2e8f0;
      font: 500 12px/1.5 Inter, system-ui, sans-serif; box-shadow: 0 12px 34px rgba(2,6,23,.4); z-index: 3; }
    .tip.pinned { pointer-events: auto; }
    .tip .fam { font-size: 17px; line-height: 1.25; font-weight: 650; color: #fff; margin-bottom: 2px; word-break: break-word; }
    .tip .stack { color: #94a3b8; font-size: 11px; margin-bottom: 7px; word-break: break-word; }
    .tip .row { display: grid; grid-template-columns: 78px 1fr; gap: 6px; align-items: center; }
    .tip .k { color: #94a3b8; }
    .tip .sw { display: inline-block; width: 12px; height: 12px; border-radius: 3px; border: 1px solid rgba(255,255,255,.4); vertical-align: -2px; margin-right: 6px; }
    .tip .mono { font: 600 12px/1.4 ui-monospace, Menlo, Consolas, monospace; }
    .tip .acts { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 9px; }
    .tip button { color: #e2e8f0; border-color: rgba(255,255,255,.2); min-height: 26px; font-size: 11.5px; padding: 0 10px; }
    .tip button:hover:not(:disabled) { background: rgba(255,255,255,.1); color: #fff; }
    .tip .contrast { display: inline-block; margin-left: 6px; padding: 0 6px; border-radius: 5px; font-size: 10.5px; font-weight: 700; }
    .outline { position: fixed; pointer-events: none; border: 2px solid var(--accent); border-radius: 4px; background: color-mix(in srgb, var(--accent) 8%, transparent); }
    .flash { position: fixed; pointer-events: none; border: 2px solid #f97316; border-radius: 4px; background: rgba(249,115,22,.15); animation: fl 1.6s ease forwards; }
    @keyframes fl { 0%, 70% { opacity: 1; } 100% { opacity: 0; } }
    .font { display: grid; gap: 2px; padding: 8px 10px; border-radius: 10px; background: var(--surface-2); cursor: pointer; border: 1px solid transparent; }
    .font:hover { border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
    .font .sample { font-size: 18px; line-height: 1.25; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .font .meta { display: flex; gap: 8px; color: var(--muted); font-size: 11.5px; }
    .font .meta b { color: var(--ink-2); font-weight: 650; }
    .fonts { display: grid; gap: 6px; }
  `;

  // ------------------------------------------------------------ color helpers
  const parse = (value) => {
    const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[, /]+([\d.]+%?))?/.exec(value || "");
    if (!m) return null;
    let a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : Number(m[4]);
    if (!Number.isFinite(a)) a = 1;
    return { r: +m[1], g: +m[2], b: +m[3], a };
  };
  const hex = ({ r, g, b }) => `#${[r, g, b].map((x) => Math.round(x).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
  const blend = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  // The color actually behind an element: its background, or the first ancestor's that isn't see-through.
  const backgroundOf = (el) => {
    const layers = [];
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c && c.a > 0) {
        layers.push(c);
        if (c.a >= 1) break;
      }
    }
    let out = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i -= 1) out = blend(layers[i], out);
    return out;
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };

  // ------------------------------------------------------------ which font is really drawn
  const ctx = document.createElement("canvas").getContext("2d");
  const TEST = "mmmmmmmmmmlli1WwQ@#ÆgjÅ";
  const widths = new Map();
  const widthOf = (font) => {
    if (!widths.has(font)) {
      ctx.font = `72px ${font}`;
      widths.set(font, ctx.measureText(TEST).width);
    }
    return widths.get(font);
  };
  const avail = new Map();
  const strip = (f) => f.trim().replace(/^["']|["']$/g, "");
  const isAvailable = (family) => {
    const key = family.toLowerCase();
    if (GENERIC.has(key)) return true;
    if (avail.has(key)) return avail.get(key);
    let ok = false;
    try {
      for (const face of document.fonts) {
        if (strip(face.family).toLowerCase() === key && face.status === "loaded") {
          ok = true;
          break;
        }
      }
    } catch {}
    if (!ok) {
      const q = `"${family.replace(/"/g, '\\"')}"`;
      ok = ["monospace", "serif", "sans-serif"].some((base) => widthOf(`${q}, ${base}`) !== widthOf(base));
    }
    avail.set(key, ok);
    return ok;
  };
  const rendered = (stack) => {
    const fams = stack.split(",").map(strip).filter(Boolean);
    const hit = fams.find(isAvailable);
    if (!hit) return { family: "Browser default", generic: true, stack: fams };
    return { family: hit, generic: GENERIC.has(hit.toLowerCase()), stack: fams };
  };
  const weightName = (w) => ({ 100: "Thin", 200: "Extra light", 300: "Light", 400: "Regular", 500: "Medium", 600: "Semibold", 700: "Bold", 800: "Extra bold", 900: "Black" }[Math.round(Number(w) / 100) * 100] || w);

  // The element whose own text is under the pointer.
  const textElementAt = (x, y, fallback) => {
    const range = document.caretRangeFromPoint?.(x, y);
    const node = range?.startContainer;
    if (node && node.nodeType === 3 && node.textContent.trim()) {
      const el = node.parentElement;
      if (el && !isOurs(el)) {
        const r = document.createRange();
        r.selectNodeContents(node);
        const box = [...r.getClientRects()].find((b) => x >= b.left - 2 && x <= b.right + 2 && y >= b.top - 2 && y <= b.bottom + 2);
        if (box) return el;
      }
    }
    return fallback instanceof Element && !isOurs(fallback) ? fallback : null;
  };

  const start = async () => {
    const { host, shadow } = createHost("fonts-hover", TIP_CSS);
    const tip = h("div", { class: "tip", hidden: true });
    const outline = h("div", { class: "outline", hidden: true });
    shadow.append(outline, tip);

    const ui = panel({
      tool: "fonts",
      title: "Font finder",
      subtitle: "Hover text · click to pin · Esc to close",
      iconSvg: '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M4 20 10 4h2l6 16"/><path d="M6.5 14h9"/><path d="M17 20h4"/></svg>',
      width: 320,
      css: TIP_CSS,
      onClose: () => stop()
    });
    const fontsEl = h("div", { class: "fonts" });
    ui.body.append(h("p", { class: "hint", text: "Fonts on this page, most used first. Click one to see where it is." }), fontsEl);
    ui.foot.hidden = false;
    const colorBtn = h("button", { type: "button", html: `${icon("cursor", 14)} Pick a color` });
    colorBtn.addEventListener("click", () => send({ type: "SIMPL_TOOL_RUN", tool: "color" }));
    ui.foot.append(h("span", { class: "grow small muted", text: "" }), colorBtn);

    // ---- every font on the page
    const usage = new Map();
    let n = 0;
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    while (walker.nextNode() && n < 20000) {
      n += 1;
      const node = walker.currentNode;
      const text = node.textContent.trim();
      const el = node.parentElement;
      if (!text || !el || isOurs(el) || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const f = rendered(cs.fontFamily);
      const entry = usage.get(f.family) || { family: f.family, generic: f.generic, chars: 0, weights: new Set(), sizes: new Set(), els: [], sample: "" };
      entry.chars += text.length;
      entry.weights.add(weightName(cs.fontWeight));
      entry.sizes.add(Math.round(parseFloat(cs.fontSize)));
      if (entry.els.length < 400) entry.els.push(el);
      if (!entry.sample && text.length > 12) entry.sample = text.slice(0, 60);
      usage.set(f.family, entry);
    }
    const list = [...usage.values()].sort((a, b) => b.chars - a.chars);
    if (!list.length) fontsEl.append(h("p", { class: "empty", text: "No text on this page." }));
    for (const f of list) {
      const sizes = [...f.sizes].sort((a, b) => a - b);
      const card = h("div", { class: "font", title: "Click to see where it is used, double-click to copy the name" },
        h("div", { class: "sample", style: { fontFamily: f.generic ? f.family : `"${f.family}", sans-serif` }, text: f.sample || f.family }),
        h("div", { class: "meta" }, h("b", { text: f.family }), h("span", { text: `${[...f.weights].slice(0, 3).join(", ")} · ${sizes[0]}${sizes.length > 1 ? `–${sizes.at(-1)}` : ""}px` })));
      card.addEventListener("click", () => {
        let shown = 0;
        for (const el of f.els) {
          const r = el.getBoundingClientRect();
          if (r.bottom < 0 || r.top > innerHeight || !r.width) continue;
          const fl = h("div", { class: "flash", style: { left: `${r.left - 2}px`, top: `${r.top - 2}px`, width: `${r.width + 4}px`, height: `${r.height + 4}px` } });
          shadow.append(fl);
          setTimeout(() => fl.remove(), 1700);
          if (++shown > 60) break;
        }
        if (!shown) {
          f.els[0]?.scrollIntoView({ block: "center", behavior: "smooth" });
          toast(`${f.family} is used further down. Scrolling there.`);
        }
      });
      card.addEventListener("dblclick", async () => toast((await copy(f.family)) ? `Copied ${f.family}` : "Couldn't copy"));
      fontsEl.append(card);
    }
    ui.setSubtitle(`${list.length} font${list.length === 1 ? "" : "s"} · hover text · click to pin`);

    // ---- hover
    let pinned = null;
    let current = null;
    const describe = (el) => {
      const cs = getComputedStyle(el);
      const f = rendered(cs.fontFamily);
      const fg = parse(cs.color) || { r: 0, g: 0, b: 0, a: 1 };
      const bg = backgroundOf(el);
      const fgHex = hex(fg.a < 1 ? blend(fg, bg) : fg);
      const bgHex = hex(bg);
      const ratio = contrast(fg.a < 1 ? blend(fg, bg) : fg, bg);
      const big = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700);
      const pass = ratio >= (big ? 3 : 4.5);
      tip.textContent = "";
      tip.append(...[
        h("div", { class: "fam", style: { fontFamily: f.generic ? f.family : `"${f.family}", ${cs.fontFamily}` }, text: f.family }),
        h("div", { class: "stack", text: f.stack.length > 1 || f.stack[0] !== f.family ? `CSS: ${f.stack.join(", ")}` : "" }),
        h("div", { class: "row" }, h("span", { class: "k", text: "Size" }), h("span", { text: `${cs.fontSize} / ${cs.lineHeight === "normal" ? "normal" : cs.lineHeight}` })),
        h("div", { class: "row" }, h("span", { class: "k", text: "Weight" }), h("span", { text: `${weightName(cs.fontWeight)} (${cs.fontWeight})${cs.fontStyle !== "normal" ? ` · ${cs.fontStyle}` : ""}` })),
        cs.letterSpacing !== "normal" ? h("div", { class: "row" }, h("span", { class: "k", text: "Spacing" }), h("span", { text: cs.letterSpacing })) : null,
        h("div", { class: "row" }, h("span", { class: "k", text: "Text color" }), h("span", { class: "mono" }, h("span", { class: "sw", style: { background: fgHex } }), fgHex)),
        h("div", { class: "row" }, h("span", { class: "k", text: "Background" }), h("span", { class: "mono" }, h("span", { class: "sw", style: { background: bgHex } }), bgHex)),
        h("div", { class: "row" }, h("span", { class: "k", text: "Contrast" }), h("span", {}, `${ratio.toFixed(2)}:1`, h("span", { class: "contrast", style: { background: pass ? "#14532d" : "#7f1d1d", color: pass ? "#bbf7d0" : "#fecaca" }, text: pass ? "Readable" : "Low" })))
      ].filter(Boolean));
      tip.hidden = false;
      const r = el.getBoundingClientRect();
      Object.assign(outline.style, { left: `${r.left - 2}px`, top: `${r.top - 2}px`, width: `${r.width + 4}px`, height: `${r.height + 4}px` });
      outline.hidden = false;
      return { f, fgHex, bgHex, cs };
    };
    const place = (x, y) => {
      const tr = tip.getBoundingClientRect();
      let left = x + 16;
      let top = y + 18;
      if (left + tr.width > innerWidth - 8) left = x - tr.width - 16;
      if (top + tr.height > innerHeight - 8) top = y - tr.height - 14;
      tip.style.left = `${Math.max(8, left)}px`;
      tip.style.top = `${Math.max(8, top)}px`;
    };
    const onMove = (e) => {
      if (pinned || isOurs(e.target)) return;
      const el = textElementAt(e.clientX, e.clientY, e.target);
      if (!el || el === document.documentElement || el === document.body) {
        tip.hidden = true;
        outline.hidden = true;
        current = null;
        return;
      }
      current = el;
      describe(el);
      place(e.clientX, e.clientY);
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
      const d = describe(pinned);
      tip.classList.add("pinned");
      const acts = h("div", { class: "acts" });
      const add = (label, value) => {
        const b = h("button", { type: "button", text: label });
        b.addEventListener("click", async () => toast((await copy(value)) ? `Copied ${value.length > 40 ? label.replace(/^Copy /, "") : value}` : "Couldn't copy"));
        acts.append(b);
      };
      add("Copy font", d.f.family);
      add("Copy color", d.fgHex);
      add("Copy background", d.bgHex);
      add("Copy CSS", `font-family: ${d.cs.fontFamily};\nfont-size: ${d.cs.fontSize};\nfont-weight: ${d.cs.fontWeight};\nline-height: ${d.cs.lineHeight};\ncolor: ${d.fgHex};`);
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
      else {
        tip.hidden = true;
        outline.hidden = true;
      }
    };
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("mousedown", swallow, true);
    window.addEventListener("scroll", onScroll, true);
    let stopped = false;
    function stop() {
      if (stopped) return;
      stopped = true;
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("mousedown", swallow, true);
      window.removeEventListener("scroll", onScroll, true);
      host.remove();
      ui.close();
      globalThis.SimplTools.closed("fonts");
    }
    return { stop };
  };

  globalThis.SimplTools.register("fonts", { start });
})();
