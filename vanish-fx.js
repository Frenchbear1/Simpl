// Simpl vanish effects. Shared by the page picker (content.js) and the
// settings page preview. Exposes globalThis.SimplVanish.play(element, options).
(() => {
  "use strict";

  if (globalThis.SimplVanish) {
    return;
  }

  const UI_TAG = "dh-distraction-hider-ui";
  const CLONE_ATTR = "data-dh-vanish-clone";
  const HIDE_ATTR = "data-simpl-vanishing";
  const HIDE_STYLE_ID = "simpl-vanish-style";

  const ACCENTS = {
    blue: "#38a3d1",
    violet: "#8b5cf6",
    green: "#22c55e",
    orange: "#f97316",
    pink: "#ec4899"
  };

  const STYLES = ["smooth", "dust", "instant"];

  let layerHost = null;
  let layer = null;

  const ensureLayer = () => {
    if (layer && layerHost?.isConnected) {
      return layer;
    }
    layerHost = document.createElement(UI_TAG);
    layerHost.setAttribute("data-simpl-fx", "true");
    const shadow = layerHost.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; overflow: hidden; }
        .layer { position: fixed; inset: 0; overflow: hidden; pointer-events: none; }
        .ring, .dot { position: fixed; pointer-events: none; box-sizing: border-box; will-change: transform, opacity; }
        .dot { border-radius: 999px; }
      </style>
      <div class="layer"></div>`;
    document.documentElement.appendChild(layerHost);
    layer = shadow.querySelector(".layer");
    return layer;
  };

  const ensureHideStyle = () => {
    if (document.getElementById(HIDE_STYLE_ID)) {
      return;
    }
    const style = document.createElement("style");
    style.id = HIDE_STYLE_ID;
    style.textContent = `[${HIDE_ATTR}] { display: none !important; }`;
    (document.head || document.documentElement).appendChild(style);
  };

  const alphaOf = (value) => {
    if (!value || value === "transparent") return 0;
    const match = String(value).match(/rgba?\(([^)]+)\)/i);
    if (!match) return 1;
    const parts = match[1].split(/[,\s/]+/).filter(Boolean);
    return parts.length >= 4 ? Number(parts[3]) : 1;
  };

  const resolveAccent = (accent) => ACCENTS[accent] || (/^#[0-9a-f]{3,8}$/i.test(accent || "") ? accent : ACCENTS.blue);

  const makeClone = (element, rect, computed) => {
    const clone = element.cloneNode(true);
    clone.setAttribute(CLONE_ATTR, "true");
    clone.setAttribute("aria-hidden", "true");
    clone.removeAttribute("id");
    const set = (name, value) => clone.style.setProperty(name, value, "important");
    set("position", "fixed");
    set("left", `${rect.left}px`);
    set("top", `${rect.top}px`);
    set("width", `${rect.width}px`);
    set("height", `${rect.height}px`);
    set("max-width", "none");
    set("max-height", "none");
    set("min-width", "0");
    set("min-height", "0");
    set("margin", "0");
    set("inset", "auto");
    set("translate", "none");
    set("rotate", "none");
    set("scale", "none");
    set("transition", "none");
    set("z-index", "2147483646");
    set("pointer-events", "none");
    set("box-sizing", computed.boxSizing || "border-box");
    set("display", computed.display === "none" || computed.display === "inline" ? "block" : computed.display);
    set("overflow", computed.overflow === "visible" ? "hidden" : computed.overflow);
    set("transform-origin", "center center");
    set("will-change", "opacity, transform, filter");
    set("backface-visibility", "hidden");
    if (alphaOf(computed.backgroundColor) === 0) {
      // Keep the clone readable when its background came from a parent.
      const parentBg = element.parentElement ? getComputedStyle(element.parentElement).backgroundColor : "";
      if (alphaOf(parentBg) > 0.9) set("background-color", parentBg);
    }
    (document.body || document.documentElement).appendChild(clone);
    return clone;
  };

  // A placeholder that keeps the element's space for a moment, then closes the
  // gap smoothly instead of letting the page jump.
  const makeSpacer = (element, rect, computed) => {
    const parent = element.parentElement;
    if (!parent || rect.height < 4 || rect.height > window.innerHeight * 2) {
      return null;
    }
    const parentStyle = getComputedStyle(parent);
    const parentIsFlow = /^(block|flow-root|list-item)$/.test(parentStyle.display) ||
      (/flex$/.test(parentStyle.display) && parentStyle.flexDirection.startsWith("column"));
    const inFlow = !/^(absolute|fixed|sticky)$/.test(computed.position) &&
      computed.float === "none" &&
      !/^(inline|contents|table-cell|table-row)$/.test(computed.display);
    if (!parentIsFlow || !inFlow) {
      return null;
    }
    const spacer = document.createElement("div");
    spacer.setAttribute(CLONE_ATTR, "true");
    spacer.setAttribute("aria-hidden", "true");
    const set = (name, value) => spacer.style.setProperty(name, value, "important");
    set("display", "block");
    set("box-sizing", "border-box");
    set("width", "100%");
    set("height", `${rect.height}px`);
    set("margin", `${computed.marginTop} 0 ${computed.marginBottom} 0`);
    set("padding", "0");
    set("border", "0");
    set("flex", "none");
    set("visibility", "hidden");
    set("pointer-events", "none");
    set("overflow", "hidden");
    parent.insertBefore(spacer, element);
    return spacer;
  };

  const spawn = (className, styles) => {
    const node = document.createElement("span");
    node.className = className;
    Object.assign(node.style, styles);
    ensureLayer().appendChild(node);
    return node;
  };

  const smoothEffect = (rect, computed, accent, animations, nodes) => {
    // Soft ring that breathes outward.
    const radius = parseFloat(computed.borderTopLeftRadius) || 10;
    const ring = spawn("ring", {
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      borderRadius: `${Math.min(radius + 2, 28)}px`,
      border: `2px solid ${accent}`,
      boxShadow: `0 0 0 4px color-mix(in srgb, ${accent} 22%, transparent), 0 0 24px color-mix(in srgb, ${accent} 35%, transparent)`
    });
    nodes.push(ring);
    const growX = 1 + 28 / Math.max(rect.width, 1);
    const growY = 1 + 28 / Math.max(rect.height, 1);
    animations.push(ring.animate([
      { opacity: 0, transform: "scale(1)" },
      { opacity: 1, transform: "scale(1)", offset: 0.12 },
      { opacity: 0, transform: `scale(${growX}, ${growY})` }
    ], { duration: 560, easing: "cubic-bezier(.22,.9,.3,1)", fill: "forwards" }));

    // A few sparkles flying out from the edges.
    const count = Math.round(Math.min(18, Math.max(8, (rect.width + rect.height) / 60)));
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    for (let index = 0; index < count; index += 1) {
      const angle = (index / count) * Math.PI * 2 + Math.random() * 0.5;
      const ex = cx + Math.cos(angle) * rect.width / 2;
      const ey = cy + Math.sin(angle) * rect.height / 2;
      const size = 3 + Math.random() * 3.5;
      const distance = 18 + Math.random() * 34;
      const dot = spawn("dot", {
        left: `${ex - size / 2}px`,
        top: `${ey - size / 2}px`,
        width: `${size}px`,
        height: `${size}px`,
        background: index % 3 === 0 ? "#fff" : accent,
        boxShadow: `0 0 8px ${accent}`
      });
      nodes.push(dot);
      animations.push(dot.animate([
        { opacity: 0, transform: "translate(0, 0) scale(.4)" },
        { opacity: 1, transform: "translate(0, 0) scale(1)", offset: 0.15 },
        { opacity: 0, transform: `translate(${Math.cos(angle) * distance}px, ${Math.sin(angle) * distance}px) scale(.2)` }
      ], {
        duration: 520 + Math.random() * 220,
        delay: 40 + Math.random() * 80,
        easing: "cubic-bezier(.16,.84,.3,1)",
        fill: "forwards"
      }));
    }
  };

  const dustEffect = (element, rect, computed, animations, nodes) => {
    const colors = [computed.backgroundColor, computed.color, computed.borderTopColor, "#e0f2fe", "#94a3b8"]
      .filter((value) => alphaOf(value) > 0.08);
    const palette = colors.length ? colors : ["#cbd5e1", "#f8fafc"];
    const count = Math.min(72, Math.max(16, Math.round((rect.width * rect.height) / 3600)));
    const maxSize = Math.max(4, Math.min(9, Math.round(Math.min(rect.width, rect.height) / 10)));
    for (let index = 0; index < count; index += 1) {
      const size = 2 + Math.random() * maxSize;
      const dot = spawn("dot", {
        left: `${rect.left + rect.width * Math.random() ** 0.55}px`,
        top: `${rect.top + rect.height * Math.random()}px`,
        width: `${size}px`,
        height: `${size}px`,
        background: palette[index % palette.length]
      });
      nodes.push(dot);
      animations.push(dot.animate([
        { opacity: 0, transform: "translate3d(0,0,0) scale(.8)" },
        { opacity: 0.82, offset: 0.12 },
        { opacity: 0.5, offset: 0.7 },
        {
          opacity: 0,
          filter: "blur(3px)",
          transform: `translate3d(${34 + Math.random() * 92}px, ${-34 + Math.random() * 68}px, 0) scale(.12) rotate(${-60 + Math.random() * 160}deg)`
        }
      ], { duration: 820, delay: Math.random() * 120, easing: "cubic-bezier(.16,.84,.28,1)", fill: "forwards" }));
    }
  };

  const CLONE_FRAMES = {
    smooth: [
      { opacity: 1, transform: "translate3d(0,0,0) scale(1)", filter: "blur(0px) brightness(1)", easing: "cubic-bezier(.2,.8,.3,1)" },
      { opacity: 1, transform: "translate3d(0,0,0) scale(1.018)", filter: "blur(0px) brightness(1.05)", offset: 0.2, easing: "cubic-bezier(.55,0,.4,1)" },
      { opacity: 0, transform: "translate3d(0,-8px,0) scale(.84)", filter: "blur(8px) brightness(1.08)" }
    ],
    dust: [
      { opacity: 1, filter: "blur(0px) saturate(1)", transform: "translate3d(0,0,0)", clipPath: "inset(0 0 0 0)" },
      { opacity: 0.78, filter: "blur(.6px) saturate(.9)", transform: "translate3d(4px,-1px,0)", clipPath: "inset(0 0 0 4%)", offset: 0.24 },
      { opacity: 0.32, filter: "blur(3.5px) saturate(.62)", transform: "translate3d(18px,-5px,0)", clipPath: "inset(0 0 0 20%)", offset: 0.68 },
      { opacity: 0, filter: "blur(10px) saturate(.28)", transform: "translate3d(40px,-11px,0)", clipPath: "inset(0 0 0 48%)" }
    ]
  };

  const play = (element, options = {}) => {
    if (!element || !element.isConnected || element.hasAttribute(HIDE_ATTR)) {
      return null;
    }

    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const style = STYLES.includes(options.style) ? options.style : "smooth";
    const accent = resolveAccent(options.accent);
    const rect = element.getBoundingClientRect();
    const computed = getComputedStyle(element);
    const animations = [];
    const nodes = [];
    let spacer = null;
    let clone = null;
    let done = false;

    ensureHideStyle();

    if (style !== "instant") {
      clone = makeClone(element, rect, computed);
      nodes.push(clone);
    }
    if (options.collapse !== false && style !== "instant" && !reduced) {
      spacer = makeSpacer(element, rect, computed);
      if (spacer) nodes.push(spacer);
    }
    element.setAttribute(HIDE_ATTR, "true");

    if (clone) {
      if (reduced) {
        animations.push(clone.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: "forwards" }));
      } else {
        animations.push(clone.animate(CLONE_FRAMES[style], {
          duration: style === "dust" ? 820 : 520,
          easing: style === "dust" ? "cubic-bezier(.17,.84,.22,1)" : "linear",
          fill: "forwards"
        }));
        if (style === "smooth") smoothEffect(rect, computed, accent, animations, nodes);
        if (style === "dust") dustEffect(element, rect, computed, animations, nodes);
      }
    }

    if (spacer) {
      animations.push(spacer.animate([
        { height: `${rect.height}px`, marginTop: computed.marginTop, marginBottom: computed.marginBottom },
        { height: "0px", marginTop: "0px", marginBottom: "0px" }
      ], {
        duration: style === "dust" ? 520 : 380,
        delay: style === "dust" ? 260 : 170,
        easing: "cubic-bezier(.4,0,.2,1)",
        fill: "forwards"
      }));
    }

    const cleanup = (restore) => {
      if (done) return;
      done = true;
      for (const node of nodes) node.remove();
      if (restore || options.keepHidden !== true) element.removeAttribute(HIDE_ATTR);
    };

    // Wait at least a moment so the saved hide rule is in place before the
    // temporary hide attribute comes off (matters for the instant style).
    const settle = new Promise((resolve) => setTimeout(resolve, 400));
    const finished = Promise.all([settle, ...animations.map((animation) => animation.finished.catch(() => {}))])
      .then(() => cleanup(false));

    return {
      finished,
      cancel: () => {
        for (const animation of animations) {
          try { animation.cancel(); } catch { /* already gone */ }
        }
        cleanup(true);
      }
    };
  };

  globalThis.SimplVanish = { play, ACCENTS, STYLES, HIDE_ATTR };
})();
