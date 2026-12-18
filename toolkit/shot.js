// Takes the screenshot the on-page Screenshot tool asked for. Full pages and tall areas are
// captured screen by screen and stitched together; fixed headers are hidden after the first screen.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const p = new URLSearchParams(location.search);
  const tabId = Number(p.get("tab"));
  const windowId = Number(p.get("win"));
  const mode = p.get("mode") || "visible";
  const rect = p.get("rect") ? JSON.parse(p.get("rect")) : null;
  const pageTitle = p.get("title") || "Screenshot";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const MAX_CANVAS = 32000;
  let lastCapture = 0;
  let blob = null;

  const inPage = async (func, args = []) => {
    const [r] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
    return r?.result;
  };
  const capture = async () => {
    // Chrome allows about two captures a second.
    const wait = 560 - (Date.now() - lastCapture);
    if (wait > 0) await sleep(wait);
    lastCapture = Date.now();
    const url = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
    return createImageBitmap(await (await fetch(url)).blob());
  };
  const info = () => inPage(() => ({
    sx: scrollX, sy: scrollY, vw: innerWidth, vh: innerHeight,
    dw: Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth || 0),
    dh: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0)
  }));
  const scrollTo = (x, y) => inPage((x2, y2) => {
    window.scrollTo({ left: x2, top: y2, behavior: "instant" });
    return scrollY;
  }, [x, y]);
  const hideFixed = (on) => inPage((hide) => {
    if (hide) {
      for (const el of document.querySelectorAll("body *")) {
        const pos = getComputedStyle(el).position;
        if ((pos === "fixed" || pos === "sticky") && el.getBoundingClientRect().height > 0) {
          el.dataset.simplShotHidden = el.style.getPropertyValue("visibility") || "-";
          el.style.setProperty("visibility", "hidden", "important");
        }
      }
    } else {
      for (const el of document.querySelectorAll("[data-simpl-shot-hidden]")) {
        const v = el.dataset.simplShotHidden;
        if (v === "-") el.style.removeProperty("visibility");
        else el.style.setProperty("visibility", v);
        delete el.dataset.simplShotHidden;
      }
    }
  }, [on]);

  // Captures document rows y0..y1 (CSS px) and columns x0..x0+w.
  const stitch = async (start, y0, y1, x0, w) => {
    let canvas = null;
    let ctx = null;
    let scale = 1;
    let fit = 1;
    let y = y0;
    let first = true;
    try {
      for (let guard = 0; guard < 200; guard += 1) {
        const actual = await scrollTo(start.sx, y);
        await sleep(first ? 150 : 350);
        const bmp = await capture();
        if (!canvas) {
          scale = bmp.width / start.vw;
          const fullH = (y1 - y0) * scale;
          fit = Math.min(1, MAX_CANVAS / fullH, MAX_CANVAS / (w * scale));
          canvas = new OffscreenCanvas(Math.max(1, Math.round(w * scale * fit)), Math.max(1, Math.round(fullH * fit)));
          ctx = canvas.getContext("2d");
        }
        const top = Math.max(actual, y0);
        const bottom = Math.min(actual + start.vh, y1);
        if (bottom > top) {
          ctx.drawImage(bmp, (x0 - start.sx) * scale, (top - actual) * scale, w * scale, (bottom - top) * scale,
            0, (top - y0) * scale * fit, w * scale * fit, (bottom - top) * scale * fit);
        }
        $("sub").textContent = `Capturing… ${Math.min(100, Math.round(((bottom - y0) / (y1 - y0)) * 100))}%`;
        if (first) {
          first = false;
          await hideFixed(true);
        }
        if (actual + start.vh >= y1 || (guard > 0 && actual <= y - start.vh)) break;
        y = actual + start.vh;
      }
    } finally {
      await hideFixed(false).catch(() => {});
      await scrollTo(start.sx, start.sy).catch(() => {});
    }
    return canvas;
  };

  const run = async () => {
    const start = await info();
    let canvas;
    if (mode === "visible") {
      const bmp = await capture();
      canvas = new OffscreenCanvas(bmp.width, bmp.height);
      canvas.getContext("2d").drawImage(bmp, 0, 0);
    } else if (mode === "full") {
      canvas = await stitch(start, 0, start.dh, start.sx, start.vw);
    } else {
      const r = { x: Math.max(0, rect.x), y: Math.max(0, rect.y), w: Math.min(rect.w, start.vw), h: rect.h };
      if (r.h <= start.vh) {
        // Fits on one screen: make sure it's on screen, then crop.
        let sy = start.sy;
        if (r.y < start.sy || r.y + r.h > start.sy + start.vh) sy = await scrollTo(start.sx, Math.max(0, r.y - 20));
        await sleep(200);
        const bmp = await capture();
        const scale = bmp.width / start.vw;
        canvas = new OffscreenCanvas(Math.max(1, Math.round(r.w * scale)), Math.max(1, Math.round(r.h * scale)));
        canvas.getContext("2d").drawImage(bmp, (r.x - start.sx) * scale, (r.y - sy) * scale, r.w * scale, r.h * scale, 0, 0, r.w * scale, r.h * scale);
        if (sy !== start.sy) await scrollTo(start.sx, start.sy);
      } else {
        canvas = await stitch(start, r.y, r.y + r.h, r.x, r.w);
      }
    }
    blob = await canvas.convertToBlob({ type: "image/png" });
    $("img").src = URL.createObjectURL(blob);
    $("heading").textContent = pageTitle;
    await window.SimplAnnotate?.load(blob);
    $("sub").textContent = `${canvas.width} × ${canvas.height} px · ${(blob.size / 1048576).toFixed(1)} MB`;
    for (const id of ["copy", "jpg", "png"]) $(id).disabled = false;
    const me = await chrome.tabs.getCurrent();
    if (me) chrome.tabs.update(me.id, { active: true });
  };

  const baseName = () => `${pageTitle.replace(/[\\/:*?"<>|~\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Screenshot"} ${new Date().toISOString().slice(0, 10)}`;
  const save = (b, ext) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = `${baseName()}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 20000);
  };
  // With marks (or a crop) the marked-up image is what gets saved and copied.
  const finalPng = async () => (window.SimplAnnotate?.dirty() ? window.SimplAnnotate.toBlob("image/png") : blob);
  $("png").addEventListener("click", async () => save(await finalPng(), "png"));
  $("jpg").addEventListener("click", async () => {
    if (window.SimplAnnotate?.dirty()) {
      save(await window.SimplAnnotate.toBlob("image/jpeg", 0.92), "jpg");
      return;
    }
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, 0, 0);
    save(await c.convertToBlob({ type: "image/jpeg", quality: 0.92 }), "jpg");
  });
  $("copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": finalPng() })]);
      $("copy").textContent = "Copied";
    } catch {
      $("copy").textContent = "Couldn't copy";
    }
    setTimeout(() => { $("copy").textContent = "Copy"; }, 1600);
  });
  $("fit").addEventListener("change", () => {
    $("img").classList.toggle("fit", $("fit").checked);
    $("canvas").classList.toggle("fit", $("fit").checked);
  });

  run().catch(async (e) => {
    $("heading").textContent = "Couldn't take the screenshot";
    $("error").hidden = false;
    $("error").textContent = `${e.message || e}. Try again from the page; some pages (like the Chrome Web Store) can't be captured.`;
    const me = await chrome.tabs.getCurrent();
    if (me) chrome.tabs.update(me.id, { active: true });
  });
})();
