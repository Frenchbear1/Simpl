// Ruler: a true-to-scale on-screen ruler. Calibrated once per monitor with a bank card,
// it stays right when the page is zoomed (the scale is kept in physical pixels).
(() => {
  "use strict";
  if (globalThis.SimplToolRuler) return;
  globalThis.SimplToolRuler = true;
  const { h, icon, clamp, createHost, toast } = globalThis.SimplKit;

  const CAL_KEY = "simpl_ruler_cal";
  const STATE_KEY = "simpl_ruler_state";
  const CARD_MM = { w: 85.6, h: 53.98 };
  const THICK = 76;

  const screenKey = () => `${Math.round(screen.width * devicePixelRatio)}x${Math.round(screen.height * devicePixelRatio)}`;

  const PANEL_CSS = `
    .ruler { position: fixed; left: 0; top: 0; height: ${THICK}px; transform-origin: 0 0; pointer-events: auto; cursor: grab; touch-action: none;
      border-radius: 4px; box-shadow: 0 1px 2px rgba(15,23,42,.2), 0 10px 30px rgba(15,23,42,.25); }
    .ruler:active { cursor: grabbing; }
    .ruler canvas { display: block; pointer-events: none; }
    .hair { position: absolute; top: 0; bottom: 0; width: 1px; background: #ef4444; pointer-events: none; display: none; }
    .readout { position: absolute; top: 50%; transform: translate(8px, -50%); padding: 3px 8px; border-radius: 6px; background: #0f172a; color: #fff;
      font: 700 11.5px/1.3 Inter, system-ui, sans-serif; white-space: nowrap; pointer-events: none; display: none; }
    .knobs { position: absolute; top: 50%; transform: translateY(-50%); display: flex; gap: 4px; }
    .knob { width: 26px; height: 26px; min-height: 26px; padding: 0; border-radius: 50%; background: var(--accent); color: #fff; border: 2px solid #fff;
      box-shadow: 0 2px 8px rgba(15,23,42,.3); cursor: grab; touch-action: none; }
    .knob:hover:not(:disabled) { background: var(--accent); color: #fff; filter: brightness(1.08); }
    .angle { position: absolute; top: 50%; transform: translateY(-50%); font: 700 11px/1 Inter, system-ui, sans-serif; color: var(--muted); pointer-events: none; }
    .shield { position: fixed; inset: 0; pointer-events: auto; cursor: crosshair; }
    .measures { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; overflow: visible; }
    .measures line { stroke: #ef4444; stroke-width: 2; }
    .measures circle { fill: #fff; stroke: #ef4444; stroke-width: 2; }
    .mlabel { position: fixed; transform: translate(-50%, -130%); padding: 3px 8px; border-radius: 6px; background: #ef4444; color: #fff;
      font: 700 11.5px/1.3 Inter, system-ui, sans-serif; white-space: nowrap; pointer-events: auto; cursor: pointer; }
    .grid { position: fixed; inset: 0; pointer-events: none; }
    .bar { top: auto; bottom: 18px; }
    .calib { position: fixed; inset: 0; pointer-events: auto; display: grid; place-items: center; background: rgba(15,23,42,.55); backdrop-filter: blur(2px); }
    .calib-card { background: var(--surface); color: var(--ink); border-radius: 18px; padding: 18px 20px; box-shadow: var(--shadow); max-width: min(720px, calc(100vw - 32px)); }
    .calib-card h3 { margin: 0 0 4px; font-size: 16px; }
    .calib-card p { margin: 0 0 12px; color: var(--muted); }
    .card-shape { position: relative; height: 0; border: 2px dashed var(--accent); border-radius: 10px; background: color-mix(in srgb, var(--accent) 10%, transparent); margin: 8px 0 14px; }
    .card-shape .grab { position: absolute; right: -14px; top: 50%; transform: translateY(-50%); width: 28px; height: 56px; border-radius: 10px; background: var(--accent);
      cursor: ew-resize; touch-action: none; display: grid; place-items: center; color: #fff; }
    .calib-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .calib-row input[type=range] { flex: 1; min-width: 200px; accent-color: var(--accent); }
  `;

  const start = async () => {
    const stored = await chrome.storage.local.get([CAL_KEY, STATE_KEY]);
    const calAll = stored[CAL_KEY] || {};
    let physPerMm = calAll[screenKey()]?.physPerMm || calAll.__last?.physPerMm || 0;
    const saved = stored[STATE_KEY] || {};
    const st = {
      x: Number.isFinite(saved.x) ? saved.x : 0,
      y: Number.isFinite(saved.y) ? clamp(saved.y, 0, innerHeight - THICK) : Math.round(innerHeight * 0.35),
      angle: Number.isFinite(saved.angle) ? saved.angle : 0,
      scale: saved.scale === "px" ? "px" : "metric",
      unit: ["cm", "in", "mm", "px"].includes(saved.unit) ? saved.unit : "cm",
      grid: false,
      measuring: false
    };
    const pxPerMm = () => (physPerMm ? physPerMm / devicePixelRatio : 96 / 25.4);
    const fmt = (px) => {
      const mm = px / pxPerMm();
      const parts = {
        cm: `${(mm / 10).toFixed(2)} cm`,
        mm: `${mm.toFixed(1)} mm`,
        in: `${(mm / 25.4).toFixed(3)} in`,
        px: `${Math.round(px)} px`
      };
      const other = st.unit === "in" ? parts.cm : st.unit === "px" ? parts.cm : parts.in;
      return `${parts[st.unit]} · ${other}`;
    };
    const saveState = () => chrome.storage.local.set({ [STATE_KEY]: { x: st.x, y: st.y, angle: st.angle, scale: st.scale, unit: st.unit } }).catch(() => {});

    const { host, shadow } = createHost("ruler", PANEL_CSS);
    const grid = h("div", { class: "grid", hidden: true });
    const svgNS = "http://www.w3.org/2000/svg";
    const measures = document.createElementNS(svgNS, "svg");
    measures.setAttribute("class", "measures");
    const labels = h("div");
    const shield = h("div", { class: "shield", hidden: true });
    const canvas = h("canvas");
    const hair = h("div", { class: "hair" });
    const readout = h("div", { class: "readout" });
    const rotKnob = h("button", { class: "knob", type: "button", title: "Drag to rotate (hold Shift to snap)", "aria-label": "Rotate", html: icon("rotate", 13) });
    const angleLabel = h("span", { class: "angle" });
    const knobs = h("div", { class: "knobs" }, rotKnob);
    const ruler = h("div", { class: "ruler", tabindex: "0", "aria-label": "Ruler. Drag to move, arrow keys to nudge, R to turn." }, canvas, hair, readout, knobs, angleLabel);

    const seg = (name, options, current, onPick) => {
      const wrap = h("span", { class: "seg", role: "group", "aria-label": name });
      for (const [value, label] of options) {
        const b = h("button", { type: "button", class: value === current ? "on" : "", text: label, onclick: () => {
          wrap.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
          onPick(value);
        } });
        wrap.append(b);
      }
      return wrap;
    };
    const status = h("span", { class: "status" });
    const measureBtn = h("button", { type: "button", html: `${icon("plus")} Measure`, title: "Drag across the page to measure (M)" });
    const gridBtn = h("button", { type: "button", text: "Grid", title: "Show a grid" });
    const turnBtn = h("button", { type: "button", text: "Turn 90°", title: "Turn the ruler (R)" });
    const calBtn = h("button", { type: "button", text: "Calibrate" });
    const closeBtn = h("button", { type: "button", class: "icon", title: "Close (Esc)", html: icon("close") });
    const bar = h("div", { class: "bar", role: "toolbar", "aria-label": "Ruler" },
      status,
      seg("Units", [["cm", "cm"], ["mm", "mm"], ["in", "in"], ["px", "px"]], st.unit, (v) => {
        st.unit = v;
        st.scale = v === "px" ? "px" : "metric";
        draw();
        redrawMeasures();
        saveState();
      }),
      h("span", { class: "sep" }), turnBtn, measureBtn, gridBtn, calBtn, closeBtn);
    shadow.append(grid, shield, measures, labels, ruler, bar);

    // ---------------------------------------------------------- drawing
    const draw = () => {
      const len = Math.ceil(Math.hypot(innerWidth, innerHeight) + 60);
      const dpr = devicePixelRatio || 1;
      canvas.width = Math.ceil(len * dpr);
      canvas.height = Math.ceil(THICK * dpr);
      canvas.style.width = `${len}px`;
      canvas.style.height = `${THICK}px`;
      ruler.style.width = `${len}px`;
      const ctx = canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const dark = matchMedia("(prefers-color-scheme: dark)").matches && host.dataset.theme !== "light" || host.dataset.theme === "dark";
      ctx.fillStyle = dark ? "rgba(30,37,48,0.94)" : "rgba(255,255,255,0.94)";
      ctx.fillRect(0, 0, len, THICK);
      ctx.strokeStyle = dark ? "#e8edf3" : "#0f172a";
      ctx.fillStyle = dark ? "#e8edf3" : "#0f172a";
      ctx.lineWidth = 1;
      ctx.font = "600 10px Inter, system-ui, sans-serif";
      const line = (x, y0, y1) => {
        const px = Math.round(x) + 0.5;
        ctx.beginPath();
        ctx.moveTo(px, y0);
        ctx.lineTo(px, y1);
        ctx.stroke();
      };
      const ppm = pxPerMm();
      if (st.scale === "px") {
        for (let x = 0; x <= len; x += 2) {
          const t = x % 100 === 0 ? 20 : x % 50 === 0 ? 14 : x % 10 === 0 ? 9 : 4;
          if (t === 4 && x % 4) continue;
          line(x, 0, t);
          if (x % 100 === 0) ctx.fillText(String(x), x + 3, 30);
        }
      } else {
        // Top edge: centimeters and millimeters.
        for (let mm = 0; mm * ppm <= len; mm += 1) {
          const x = mm * ppm;
          const t = mm % 10 === 0 ? 22 : mm % 5 === 0 ? 14 : 8;
          line(x, 0, t);
          if (mm % 10 === 0) ctx.fillText(mm === 0 ? "0 cm" : String(mm / 10), x + 3, 32);
        }
      }
      // Bottom edge: inches in sixteenths.
      const ppi = ppm * 25.4;
      const steps = ppi / 16 >= 3 ? 16 : 8;
      for (let i = 0; (i / steps) * ppi <= len; i += 1) {
        const x = (i / steps) * ppi;
        const f = i % steps;
        const t = f === 0 ? 22 : f % (steps / 2) === 0 ? 16 : f % (steps / 4) === 0 ? 12 : f % (steps / 8) === 0 ? 8 : 5;
        line(x, THICK - t, THICK);
        if (f === 0) ctx.fillText(i === 0 ? "0 in" : String(i / steps), x + 3, THICK - 26);
      }
      knobs.style.left = `${Math.min(innerWidth * 0.5, 9 * ppm * 10)}px`;
      angleLabel.style.left = `${Math.min(innerWidth * 0.5, 9 * ppm * 10) + 34}px`;
      angleLabel.textContent = `${Math.round(((st.angle % 360) + 360) % 360)}°`;
      status.textContent = physPerMm ? "True to scale" : "Not calibrated yet";
      status.title = physPerMm ? "Calibrated for this screen" : "Calibrate with a bank card for true size";
      calBtn.classList.toggle("on", !physPerMm);
      if (st.grid) drawGrid();
      place();
    };
    const place = () => {
      ruler.style.transform = `translate(${st.x}px, ${st.y}px) rotate(${st.angle}deg)`;
    };
    const drawGrid = () => {
      const step = st.unit === "in" ? pxPerMm() * 25.4 / 2 : st.unit === "px" ? 50 : pxPerMm() * 10;
      grid.style.backgroundImage = "linear-gradient(to right, rgba(56,163,209,.35) 1px, transparent 1px), linear-gradient(to bottom, rgba(56,163,209,.35) 1px, transparent 1px)";
      grid.style.backgroundSize = `${step}px ${step}px`;
    };

    // ---------------------------------------------------------- moving and rotating
    const along = (clientX, clientY) => {
      const a = (st.angle * Math.PI) / 180;
      const dx = clientX - st.x;
      const dy = clientY - st.y;
      return dx * Math.cos(a) + dy * Math.sin(a);
    };
    let drag = null;
    ruler.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || event.target.closest(".knob")) return;
      drag = { id: event.pointerId, sx: event.clientX, sy: event.clientY, x: st.x, y: st.y };
      ruler.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    ruler.addEventListener("pointermove", (event) => {
      if (drag && event.pointerId === drag.id) {
        st.x = drag.x + event.clientX - drag.sx;
        st.y = drag.y + event.clientY - drag.sy;
        place();
      }
      const d = along(event.clientX, event.clientY);
      hair.style.display = readout.style.display = "block";
      hair.style.left = `${d}px`;
      readout.style.left = `${d}px`;
      readout.textContent = fmt(Math.max(0, d));
      // Keep the readout off the rotate knob: show it on the other side of the hairline.
      const knobAt = parseFloat(knobs.style.left) || 0;
      const flip = d < knobAt && d + 8 + readout.offsetWidth > knobAt - 4;
      readout.style.transform = flip ? "translate(calc(-100% - 8px), -50%)" : "";
    });
    ruler.addEventListener("pointerleave", () => {
      if (!drag) hair.style.display = readout.style.display = "none";
    });
    const endDrag = () => {
      if (drag) saveState();
      drag = null;
    };
    ruler.addEventListener("pointerup", endDrag);
    ruler.addEventListener("pointercancel", endDrag);

    let rot = null;
    rotKnob.addEventListener("pointerdown", (event) => {
      rot = { id: event.pointerId };
      rotKnob.setPointerCapture(event.pointerId);
      event.preventDefault();
      event.stopPropagation();
    });
    rotKnob.addEventListener("pointermove", (event) => {
      if (!rot || event.pointerId !== rot.id) return;
      let deg = (Math.atan2(event.clientY - st.y, event.clientX - st.x) * 180) / Math.PI;
      const snap = event.shiftKey ? 15 : 0;
      if (snap) deg = Math.round(deg / snap) * snap;
      else for (const s of [0, 45, 90, 135, 180, -45, -90, -135, -180]) if (Math.abs(deg - s) < 2) deg = s;
      st.angle = deg;
      place();
      angleLabel.textContent = `${Math.round(((deg % 360) + 360) % 360)}°`;
    });
    rotKnob.addEventListener("pointerup", () => {
      rot = null;
      saveState();
    });

    const turn = () => {
      st.angle = Math.round(st.angle) % 360 === 90 ? 0 : 90;
      if (st.angle === 90) {
        st.x = Math.round(innerWidth * 0.35) + THICK;
        st.y = 0;
      } else {
        st.x = 0;
        st.y = Math.round(innerHeight * 0.35);
      }
      draw();
      saveState();
    };
    turnBtn.addEventListener("click", turn);
    ruler.addEventListener("keydown", (event) => {
      const n = event.shiftKey ? 10 : 1;
      if (event.key === "ArrowLeft") st.x -= n;
      else if (event.key === "ArrowRight") st.x += n;
      else if (event.key === "ArrowUp") st.y -= n;
      else if (event.key === "ArrowDown") st.y += n;
      else return;
      event.preventDefault();
      place();
      saveState();
    });

    // ---------------------------------------------------------- measuring
    let items = [];
    const redrawMeasures = () => {
      measures.textContent = "";
      labels.textContent = "";
      items.forEach((m, i) => {
        const l = document.createElementNS(svgNS, "line");
        l.setAttribute("x1", m.x1);
        l.setAttribute("y1", m.y1);
        l.setAttribute("x2", m.x2);
        l.setAttribute("y2", m.y2);
        measures.append(l);
        for (const [cx, cy] of [[m.x1, m.y1], [m.x2, m.y2]]) {
          const c = document.createElementNS(svgNS, "circle");
          c.setAttribute("cx", cx);
          c.setAttribute("cy", cy);
          c.setAttribute("r", 3.5);
          measures.append(c);
        }
        const len = Math.hypot(m.x2 - m.x1, m.y2 - m.y1);
        const label = h("div", { class: "mlabel", title: "Click to remove", text: `${fmt(len)}${m.temp ? "" : "  ×"}`, style: { left: `${(m.x1 + m.x2) / 2}px`, top: `${(m.y1 + m.y2) / 2}px` } });
        label.addEventListener("click", () => {
          items.splice(i, 1);
          redrawMeasures();
        });
        labels.append(label);
      });
    };
    let mdrag = null;
    shield.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      mdrag = { id: event.pointerId, m: { x1: event.clientX, y1: event.clientY, x2: event.clientX, y2: event.clientY, temp: true } };
      items.push(mdrag.m);
      shield.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    shield.addEventListener("pointermove", (event) => {
      if (!mdrag || event.pointerId !== mdrag.id) return;
      let x = event.clientX;
      let y = event.clientY;
      if (event.shiftKey) {
        const dx = x - mdrag.m.x1;
        const dy = y - mdrag.m.y1;
        const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
        const r = Math.hypot(dx, dy);
        x = mdrag.m.x1 + r * Math.cos(a);
        y = mdrag.m.y1 + r * Math.sin(a);
      }
      mdrag.m.x2 = x;
      mdrag.m.y2 = y;
      redrawMeasures();
    });
    shield.addEventListener("pointerup", () => {
      if (!mdrag) return;
      const m = mdrag.m;
      mdrag = null;
      if (Math.hypot(m.x2 - m.x1, m.y2 - m.y1) < 3) items = items.filter((x) => x !== m);
      else delete m.temp;
      redrawMeasures();
    });
    const setMeasuring = (on) => {
      st.measuring = on;
      shield.hidden = !on;
      measureBtn.classList.toggle("on", on);
      if (on) toast("Drag across the page to measure. Shift keeps it straight.");
      else {
        items = [];
        redrawMeasures();
      }
    };
    measureBtn.addEventListener("click", () => setMeasuring(!st.measuring));
    gridBtn.addEventListener("click", () => {
      st.grid = !st.grid;
      grid.hidden = !st.grid;
      gridBtn.classList.toggle("on", st.grid);
      if (st.grid) drawGrid();
    });

    // ---------------------------------------------------------- calibration
    const calibrate = () => {
      let widthPx = CARD_MM.w * pxPerMm();
      const shape = h("div", { class: "card-shape" });
      const grab = h("div", { class: "grab", title: "Drag", html: icon("grip", 14) });
      shape.append(grab);
      const range = h("input", { type: "range", min: "120", max: "900", step: "0.5", value: String(widthPx), "aria-label": "Card width" });
      const set = (w) => {
        widthPx = clamp(w, 120, 900);
        shape.style.width = `${widthPx}px`;
        shape.style.height = `${(widthPx * CARD_MM.h) / CARD_MM.w}px`;
        range.value = String(widthPx);
      };
      set(widthPx);
      range.addEventListener("input", () => set(Number(range.value)));
      let g = null;
      grab.addEventListener("pointerdown", (event) => {
        g = { id: event.pointerId, sx: event.clientX, w: widthPx };
        grab.setPointerCapture(event.pointerId);
        event.preventDefault();
      });
      grab.addEventListener("pointermove", (event) => {
        if (g && event.pointerId === g.id) set(g.w + event.clientX - g.sx);
      });
      grab.addEventListener("pointerup", () => {
        g = null;
      });
      const overlay = h("div", { class: "calib" });
      const save = h("button", { type: "button", class: "primary", text: "Save" });
      const reset = h("button", { type: "button", text: "Reset" });
      const cancel = h("button", { type: "button", text: "Cancel" });
      overlay.append(h("div", { class: "calib-card" },
        h("h3", { text: "Calibrate the ruler" }),
        h("p", { text: "Hold any bank card, ID or loyalty card flat against the screen and resize the box until it matches the card's width exactly. Arrow keys fine-tune it. You only do this once per screen." }),
        shape,
        h("div", { class: "calib-row" }, range, reset, cancel, save)));
      shadow.append(overlay);
      range.focus();
      const done = () => overlay.remove();
      cancel.addEventListener("click", done);
      reset.addEventListener("click", async () => {
        physPerMm = 0;
        const all = (await chrome.storage.local.get(CAL_KEY))[CAL_KEY] || {};
        delete all[screenKey()];
        delete all.__last;
        await chrome.storage.local.set({ [CAL_KEY]: all });
        done();
        draw();
      });
      save.addEventListener("click", async () => {
        physPerMm = (widthPx / CARD_MM.w) * devicePixelRatio;
        const all = (await chrome.storage.local.get(CAL_KEY))[CAL_KEY] || {};
        all[screenKey()] = { physPerMm, at: Date.now() };
        all.__last = { physPerMm, at: Date.now() };
        await chrome.storage.local.set({ [CAL_KEY]: all });
        done();
        draw();
        redrawMeasures();
        toast("Calibrated. The ruler is now true to scale on this screen.");
      });
    };
    calBtn.addEventListener("click", calibrate);

    // ---------------------------------------------------------- keys, resize, close
    const onKey = (event) => {
      if (event.target !== document.body && /input|textarea|select/i.test(event.target?.tagName || "") ) return;
      if (event.key === "r" || event.key === "R") turn();
      else if (event.key === "m" || event.key === "M") setMeasuring(!st.measuring);
      else if (event.key === "g" || event.key === "G") gridBtn.click();
      else return;
      event.preventDefault();
    };
    const onResize = () => draw();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onResize);
      host.remove();
      globalThis.SimplTools.closed("ruler");
    };
    closeBtn.addEventListener("click", stop);

    draw();
    ruler.focus({ preventScroll: true });
    if (!physPerMm) setTimeout(() => toast("Tip: press Calibrate once with a bank card for true size."), 400);
    return { stop };
  };

  globalThis.SimplTools.register("ruler", { start });
})();
