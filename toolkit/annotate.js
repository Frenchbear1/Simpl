// Screenshot markup for toolkit/shot.html: pen, highlighter, arrow, box, text, blur (pixelate)
// and crop, with undo/redo. Marks are kept as a list and drawn over the untouched screenshot,
// so undo is exact; Copy and Save use the marked-up image.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const COLORS = ["#ef4444", "#f97316", "#facc15", "#22c55e", "#38a3d1", "#8b5cf6", "#0f172a", "#ffffff"];
  const TOOLS = [
    { id: "pen", label: "Pen", key: "p", svg: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>' },
    { id: "marker", label: "Highlighter", key: "h", svg: '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>' },
    { id: "arrow", label: "Arrow", key: "a", svg: '<path d="M5 19 19 5"/><path d="M9 5h10v10"/>' },
    { id: "box", label: "Box", key: "b", svg: '<rect x="4" y="5" width="16" height="14" rx="2"/>' },
    { id: "text", label: "Text", key: "t", svg: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>' },
    { id: "blur", label: "Blur", key: "x", svg: '<rect x="4" y="4" width="6" height="6"/><rect x="14" y="4" width="6" height="6"/><rect x="4" y="14" width="6" height="6"/><rect x="14" y="14" width="6" height="6"/>' },
    { id: "crop", label: "Crop", key: "c", svg: '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/>' }
  ];

  let base = null;
  let ops = [];
  let redo = [];
  let tool = "pen";
  let color = COLORS[0];
  let size = 3;
  let canvas;
  let ctx;
  let draft = null;

  const crop = () => {
    const c = [...ops].reverse().find((o) => o.type === "crop");
    return c ? c.rect : { x: 0, y: 0, w: base.width, h: base.height };
  };
  // Marks scale with the image, so they look the same on a 2× screenshot.
  const unit = () => Math.max(1, base.width / 1400);

  const norm = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });

  const drawOp = (c, o) => {
    c.save();
    c.lineCap = "round";
    c.lineJoin = "round";
    if (o.type === "pen" || o.type === "marker") {
      c.strokeStyle = o.color;
      c.lineWidth = o.type === "marker" ? o.size * 5 * unit() : o.size * unit();
      if (o.type === "marker") {
        c.globalAlpha = 0.38;
        c.globalCompositeOperation = "multiply";
      }
      c.beginPath();
      o.points.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
      if (o.points.length === 1) c.lineTo(o.points[0].x + 0.1, o.points[0].y);
      c.stroke();
    } else if (o.type === "arrow") {
      const w = o.size * unit() * 1.2;
      const ang = Math.atan2(o.b.y - o.a.y, o.b.x - o.a.x);
      const head = Math.max(12 * unit(), w * 4.2);
      c.strokeStyle = o.color;
      c.fillStyle = o.color;
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(o.a.x, o.a.y);
      c.lineTo(o.b.x - Math.cos(ang) * head * 0.7, o.b.y - Math.sin(ang) * head * 0.7);
      c.stroke();
      c.beginPath();
      c.moveTo(o.b.x, o.b.y);
      c.lineTo(o.b.x - head * Math.cos(ang - 0.45), o.b.y - head * Math.sin(ang - 0.45));
      c.lineTo(o.b.x - head * Math.cos(ang + 0.45), o.b.y - head * Math.sin(ang + 0.45));
      c.closePath();
      c.fill();
    } else if (o.type === "box") {
      const r = norm(o.a, o.b);
      c.strokeStyle = o.color;
      c.lineWidth = o.size * unit();
      c.beginPath();
      c.roundRect(r.x, r.y, r.w, r.h, 4 * unit());
      c.stroke();
    } else if (o.type === "text") {
      const px = (12 + o.size * 4) * unit();
      c.font = `600 ${px}px Inter, system-ui, -apple-system, "Segoe UI", sans-serif`;
      c.textBaseline = "top";
      c.lineWidth = Math.max(2, px / 7);
      c.strokeStyle = o.color === "#ffffff" || o.color === "#facc15" ? "rgba(15,23,42,.85)" : "rgba(255,255,255,.9)";
      o.text.split("\n").forEach((line, i) => {
        c.strokeText(line, o.at.x, o.at.y + i * px * 1.25);
        c.fillStyle = o.color;
        c.fillText(line, o.at.x, o.at.y + i * px * 1.25);
      });
    } else if (o.type === "blur") {
      const r = norm(o.a, o.b);
      if (r.w >= 2 && r.h >= 2) {
        const block = Math.max(6, Math.round(Math.min(r.w, r.h) / 10), Math.round(10 * unit()));
        const small = new OffscreenCanvas(Math.max(1, Math.round(r.w / block)), Math.max(1, Math.round(r.h / block)));
        small.getContext("2d").drawImage(base, r.x, r.y, r.w, r.h, 0, 0, small.width, small.height);
        c.imageSmoothingEnabled = false;
        c.drawImage(small, 0, 0, small.width, small.height, r.x, r.y, r.w, r.h);
      }
    }
    c.restore();
  };

  const paint = (target = ctx, withDraft = true) => {
    const cr = crop();
    if (target.canvas.width !== Math.round(cr.w) || target.canvas.height !== Math.round(cr.h)) {
      target.canvas.width = Math.round(cr.w);
      target.canvas.height = Math.round(cr.h);
    }
    target.save();
    target.translate(-cr.x, -cr.y);
    target.drawImage(base, 0, 0);
    // Blurs go first, so later marks on top of them stay sharp.
    for (const o of ops) if (o.type === "blur") drawOp(target, o);
    for (const o of ops) if (o.type !== "blur" && o.type !== "crop") drawOp(target, o);
    if (withDraft && draft) {
      if (draft.type === "crop") {
        const r = norm(draft.a, draft.b);
        target.fillStyle = "rgba(8,13,22,.45)";
        target.fillRect(cr.x, cr.y, cr.w, r.y - cr.y);
        target.fillRect(cr.x, r.y + r.h, cr.w, cr.y + cr.h - r.y - r.h);
        target.fillRect(cr.x, r.y, r.x - cr.x, r.h);
        target.fillRect(r.x + r.w, r.y, cr.x + cr.w - r.x - r.w, r.h);
        target.strokeStyle = "#fff";
        target.setLineDash([8 * unit(), 6 * unit()]);
        target.lineWidth = 2 * unit();
        target.strokeRect(r.x, r.y, r.w, r.h);
      } else drawOp(target, draft);
    }
    target.restore();
  };

  const push = (o) => {
    ops.push(o);
    redo = [];
    sync();
  };
  const sync = () => {
    paint();
    $("undo").disabled = !ops.length;
    $("redo").disabled = !redo.length;
    $("clearMarks").disabled = !ops.length;
    document.body.classList.toggle("edited", ops.length > 0);
    const cr = crop();
    $("sub").textContent = `${Math.round(cr.w)} × ${Math.round(cr.h)} px${ops.length ? ` · ${ops.length} mark${ops.length === 1 ? "" : "s"}` : ""}`;
  };

  const point = (e) => {
    const r = canvas.getBoundingClientRect();
    const cr = crop();
    return { x: cr.x + ((e.clientX - r.left) / r.width) * canvas.width, y: cr.y + ((e.clientY - r.top) / r.height) * canvas.height };
  };

  // ------------------------------------------------------------ text input
  let editor = null;
  const commitText = () => {
    if (!editor) return;
    const { input, at, o } = editor;
    editor = null;
    const text = input.value.replace(/\s+$/, "");
    input.remove();
    if (text) push({ ...o, text, at });
  };
  const startText = (e) => {
    commitText();
    const at = point(e);
    const stage = $("stage");
    const sr = stage.getBoundingClientRect();
    const scale = canvas.getBoundingClientRect().width / canvas.width;
    const px = (12 + size * 4) * unit() * scale;
    const input = document.createElement("textarea");
    input.className = "text-input";
    input.rows = 1;
    Object.assign(input.style, { left: `${e.clientX - sr.left}px`, top: `${e.clientY - sr.top}px`, fontSize: `${Math.max(11, px)}px`, color });
    stage.append(input);
    editor = { input, at, o: { type: "text", color, size } };
    input.focus();
    setTimeout(() => input.focus(), 0);
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        commitText();
      }
      if (ev.key === "Escape") {
        editor = null;
        input.remove();
      }
      ev.stopPropagation();
    });
    input.addEventListener("input", () => {
      input.style.height = "auto";
      input.style.height = `${input.scrollHeight}px`;
    });
    input.addEventListener("blur", commitText);
  };

  // ------------------------------------------------------------ toolbar
  const buildBar = () => {
    const tools = $("tools");
    for (const t of TOOLS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "icon tool";
      b.dataset.tool = t.id;
      b.title = `${t.label} (${t.key.toUpperCase()})`;
      b.setAttribute("aria-label", t.label);
      b.innerHTML = `<svg viewBox="0 0 24 24">${t.svg}</svg>`;
      b.addEventListener("click", () => setTool(t.id));
      tools.append(b);
    }
    const colors = $("colors");
    for (const c of COLORS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "swatch";
      b.style.background = c;
      b.dataset.color = c;
      b.title = c;
      b.setAttribute("aria-label", `Color ${c}`);
      b.addEventListener("click", () => {
        color = c;
        colors.querySelectorAll(".swatch").forEach((x) => x.classList.toggle("on", x.dataset.color === c));
      });
      colors.append(b);
    }
    colors.firstElementChild.classList.add("on");
    $("size").addEventListener("input", () => {
      size = Number($("size").value);
    });
    $("undo").addEventListener("click", () => {
      if (!ops.length) return;
      redo.push(ops.pop());
      sync();
    });
    $("redo").addEventListener("click", () => {
      if (!redo.length) return;
      ops.push(redo.pop());
      sync();
    });
    $("clearMarks").addEventListener("click", () => {
      redo = [...ops].reverse();
      ops = [];
      sync();
    });
    document.addEventListener("keydown", (e) => {
      if (e.target.closest?.("input, textarea, select")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        $(e.shiftKey ? "redo" : "undo").click();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        $("redo").click();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = TOOLS.find((x) => x.key === e.key.toLowerCase());
      if (t) setTool(t.id);
    });
  };
  const setTool = (id) => {
    commitText();
    tool = id;
    document.querySelectorAll(".tool").forEach((b) => b.classList.toggle("on", b.dataset.tool === id));
    canvas.style.cursor = id === "text" ? "text" : "crosshair";
  };

  // ------------------------------------------------------------ drawing
  const bind = () => {
    canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (tool === "text") {
        e.preventDefault();
        startText(e);
        return;
      }
      commitText();
      const p = point(e);
      canvas.setPointerCapture(e.pointerId);
      draft = tool === "pen" || tool === "marker" ? { type: tool, color, size, points: [p] } : { type: tool, color, size, a: p, b: p };
      paint();
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!draft) return;
      const p = point(e);
      if (draft.points) draft.points.push(p);
      else draft.b = e.shiftKey && (draft.type === "box" || draft.type === "crop") ? { x: p.x, y: draft.a.y + Math.sign(p.y - draft.a.y) * Math.abs(p.x - draft.a.x) } : p;
      paint();
    });
    const end = () => {
      if (!draft) return;
      const d = draft;
      draft = null;
      if (d.points) {
        push(d);
        return;
      }
      const r = norm(d.a, d.b);
      if (d.type === "arrow" ? Math.hypot(r.w, r.h) < 6 : r.w < 4 || r.h < 4) {
        paint();
        return;
      }
      if (d.type === "crop") {
        const cr = crop();
        const x = Math.max(cr.x, r.x);
        const y = Math.max(cr.y, r.y);
        push({ type: "crop", rect: { x, y, w: Math.min(cr.x + cr.w, r.x + r.w) - x, h: Math.min(cr.y + cr.h, r.y + r.h) - y } });
        setTool("pen");
        return;
      }
      push(d);
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
  };

  // ------------------------------------------------------------ API for shot.js
  window.SimplAnnotate = {
    async load(blob) {
      base = await createImageBitmap(blob);
      canvas = $("canvas");
      ctx = canvas.getContext("2d");
      buildBar();
      bind();
      setTool("pen");
      $("markup").hidden = false;
      sync();
    },
    dirty: () => ops.length > 0,
    async toBlob(type = "image/png", quality) {
      commitText();
      const cr = crop();
      const out = new OffscreenCanvas(Math.round(cr.w), Math.round(cr.h));
      const c = out.getContext("2d");
      if (type === "image/jpeg") {
        c.fillStyle = "#fff";
        c.fillRect(0, 0, out.width, out.height);
      }
      paint(c, false);
      return out.convertToBlob({ type, quality });
    }
  };
})();
