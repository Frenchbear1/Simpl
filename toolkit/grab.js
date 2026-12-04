// List links, Grab images and Table to CSV.
(() => {
  "use strict";
  if (globalThis.SimplToolGrab) return;
  globalThis.SimplToolGrab = true;
  const { h, icon, panel, toast, copy, download, safeName, isOurs, send, createHost, highlighter } = globalThis.SimplKit;

  const csvCell = (v) => {
    const s = String(v ?? "");
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const toCsv = (rows) => `﻿${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
  const toTsv = (rows) => rows.map((r) => r.map((c) => String(c ?? "").replace(/[\t\n\r]+/g, " ")).join("\t")).join("\n");
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();

  // ---------------------------------------------------------- links
  const links = async () => {
    const all = [];
    const seen = new Map();
    for (const a of document.querySelectorAll("a[href]")) {
      if (isOurs(a)) continue;
      let url;
      try {
        url = new URL(a.href, location.href);
      } catch {
        continue;
      }
      if (!/^(https?|mailto|tel):$/.test(url.protocol)) continue;
      const text = clean(a.innerText || a.getAttribute("aria-label") || a.title || a.querySelector("img")?.alt || "");
      const key = url.href;
      if (seen.has(key)) {
        seen.get(key).count += 1;
        if (!seen.get(key).text && text) seen.get(key).text = text;
        continue;
      }
      const item = { url: url.href, text, host: url.hostname, count: 1, internal: url.hostname === location.hostname };
      seen.set(key, item);
      all.push(item);
    }
    const ui = panel({
      tool: "links",
      title: "Links on this page",
      subtitle: `${all.length} unique links`,
      iconSvg: icon("link", 16),
      width: 440,
      css: `.rows { display: grid; gap: 2px; max-height: 50vh; overflow: auto; margin-top: 8px; }
        .rows a { display: block; padding: 5px 8px; border-radius: 8px; text-decoration: none; color: inherit; min-width: 0; }
        .rows a:hover { background: var(--hover); }
        .rows .t { display: block; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .rows .u { display: block; color: var(--muted); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .filters { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 6px; }`,
      onClose: () => globalThis.SimplTools.closed("links")
    });
    const q = h("input", { type: "search", placeholder: "Filter by text or address" });
    const scope = h("select", { "aria-label": "Which links" },
      h("option", { value: "all", text: "All links" }), h("option", { value: "in", text: "This site only" }), h("option", { value: "out", text: "Other sites only" }));
    const rows = h("div", { class: "rows" });
    ui.body.append(q, h("div", { class: "filters" }, scope), rows);
    const copyBtn = h("button", { type: "button", class: "primary", html: `${icon("copy")} Copy links` });
    const mdBtn = h("button", { type: "button", text: "Copy as Markdown" });
    const csvBtn = h("button", { type: "button", html: `${icon("download")} CSV` });
    const pdfBtn = h("button", { type: "button", class: "ghost", html: `${icon("pdf")} Add to PDF`, title: "Add these links to the Links to PDF list" });
    ui.foot.hidden = false;
    ui.foot.append(pdfBtn, h("span", { class: "grow" }), csvBtn, mdBtn, copyBtn);
    let shown = [];
    const render = () => {
      const words = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      shown = all.filter((l) => (scope.value === "all" || (scope.value === "in") === l.internal) && words.every((w) => `${l.text} ${l.url}`.toLowerCase().includes(w)));
      rows.textContent = "";
      for (const l of shown.slice(0, 1500)) {
        rows.append(h("a", { href: l.url, target: "_blank", rel: "noopener" }, h("span", { class: "t", text: l.text || "(no text)" }), h("span", { class: "u", text: l.url })));
      }
      if (!shown.length) rows.append(h("div", { class: "empty", text: "No links match." }));
      ui.setSubtitle(`${shown.length} of ${all.length} unique links`);
    };
    q.addEventListener("input", render);
    scope.addEventListener("change", render);
    copyBtn.addEventListener("click", async () => toast((await copy(shown.map((l) => l.url).join("\n"))) ? `Copied ${shown.length} links` : "Couldn't copy"));
    mdBtn.addEventListener("click", async () => toast((await copy(shown.map((l) => `- [${(l.text || l.url).replace(/[[\]]/g, "")}](${l.url})`).join("\n"))) ? "Copied as Markdown" : "Couldn't copy"));
    csvBtn.addEventListener("click", () => download(`${safeName(document.title, "links")} links.csv`, toCsv([["Text", "URL", "Site", "Times on page"], ...shown.map((l) => [l.text, l.url, l.host, l.count])]), "text/csv;charset=utf-8"));
    pdfBtn.addEventListener("click", async () => {
      const web = shown.filter((l) => /^https?:/.test(l.url));
      const key = "simpl_pdf_basket";
      const basket = (await chrome.storage.local.get(key))[key] || { groups: [], title: "" };
      const have = new Set(basket.groups.flatMap((g) => g.items.map((i) => i.url)));
      const items = web.filter((l) => !have.has(l.url.split("#")[0])).map((l) => ({ url: l.url.split("#")[0], title: l.text || l.url }));
      if (!items.length) return toast("Those links are already in the PDF list.");
      basket.groups.push({ id: Date.now(), items, label: q.value ? `Links matching “${q.value}”` : "Links from List links", host: location.host, page: location.href });
      basket.title = basket.title || document.title;
      await chrome.storage.local.set({ [key]: basket });
      toast(`Added ${items.length} links. Open Tools → Links to PDF to make the PDF.`);
    });
    render();
    q.focus();
    return { stop: () => ui.close() };
  };

  // ---------------------------------------------------------- images
  const images = async () => {
    const found = new Map();
    const add = (src, info = {}) => {
      if (!src) return;
      let url;
      try {
        url = new URL(src, location.href).href;
      } catch {
        return;
      }
      if (!/^(https?:|data:image\/)/.test(url) || (url.startsWith("data:") && url.length < 200)) return;
      const prev = found.get(url);
      if (prev) {
        prev.w = Math.max(prev.w || 0, info.w || 0);
        prev.h = Math.max(prev.h || 0, info.h || 0);
        return;
      }
      found.set(url, { url, alt: clean(info.alt).slice(0, 120), w: info.w || 0, h: info.h || 0, kind: info.kind || "image" });
    };
    const biggestFromSrcset = (srcset) => {
      let best = "";
      let bestW = 0;
      for (const part of String(srcset || "").split(",")) {
        const [u, d] = part.trim().split(/\s+/);
        const w = parseFloat(d) * (d?.endsWith("x") ? 1000 : 1) || 1;
        if (u && w >= bestW) {
          best = u;
          bestW = w;
        }
      }
      return best;
    };
    for (const img of document.images) {
      if (isOurs(img)) continue;
      add(img.currentSrc || img.src, { alt: img.alt, w: img.naturalWidth, h: img.naturalHeight });
      const big = biggestFromSrcset(img.srcset);
      if (big) add(big, { alt: img.alt, w: img.naturalWidth, h: img.naturalHeight });
    }
    for (const s of document.querySelectorAll("picture source[srcset]")) add(biggestFromSrcset(s.srcset), { alt: s.parentElement?.querySelector("img")?.alt });
    for (const v of document.querySelectorAll("video[poster]")) add(v.poster, { kind: "video poster" });
    for (const m of document.querySelectorAll('meta[property="og:image"], meta[name="twitter:image"]')) add(m.content, { kind: "share image" });
    for (const l of document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]')) add(l.href, { kind: "icon" });
    let n = 0;
    for (const el of document.querySelectorAll("body *")) {
      if (++n > 6000) break;
      const bg = getComputedStyle(el).backgroundImage;
      if (!bg || bg === "none") continue;
      for (const m of bg.matchAll(/url\(["']?([^"')]+)["']?\)/g)) add(m[1], { kind: "background" });
    }
    const list = [...found.values()];
    if (!list.length) {
      toast("No images found on this page.");
      return { oneShot: true };
    }
    const res = await send({ type: "SIMPL_TOOL_IMAGES_OPEN", images: list });
    if (!res.ok) toast(res.error || "Couldn't open the gallery.");
    return { oneShot: true };
  };

  // ---------------------------------------------------------- tables
  const tableRows = (table) => {
    if (table instanceof HTMLTableElement) {
      const grid = [];
      [...table.rows].forEach((row, r) => {
        grid[r] = grid[r] || [];
        let c = 0;
        for (const cell of row.cells) {
          while (grid[r][c] !== undefined) c += 1;
          const text = clean(cell.innerText);
          const cs = Math.max(1, cell.colSpan || 1);
          const rs = Math.max(1, Math.min(50, cell.rowSpan || 1));
          for (let dr = 0; dr < rs; dr += 1) {
            grid[r + dr] = grid[r + dr] || [];
            for (let dc = 0; dc < cs; dc += 1) grid[r + dr][c + dc] = dr === 0 && dc === 0 ? text : "";
          }
          c += cs;
        }
      });
      return grid.map((r) => [...r].map((x) => x ?? ""));
    }
    // ARIA grids and div-based tables.
    return [...table.querySelectorAll('[role="row"]')].map((row) => [...row.querySelectorAll('[role="cell"], [role="gridcell"], [role="columnheader"], [role="rowheader"]')].map((c) => clean(c.innerText)));
  };

  const table = async () => {
    const tables = [...document.querySelectorAll('table, [role="table"], [role="grid"], [role="treegrid"]')].filter((t) => !isOurs(t) && t.getBoundingClientRect().width > 0 && tableRows(t).length > 0);
    if (!tables.length) {
      toast("No tables on this page.");
      return { oneShot: true };
    }
    const { host, shadow } = createHost("table-pick", "");
    const hl = highlighter(shadow, { color: "#22c55e" });
    let ui = null;
    const bar = h("div", { class: "bar" }, h("span", { class: "status" }, h("span", { class: "dot" }), `Click a table (${tables.length} on this page)`));
    const closeBtn = h("button", { type: "button", class: "icon", html: icon("close") });
    bar.append(closeBtn);
    shadow.append(bar);
    let hover = null;
    let switching = false;
    const onMove = (e) => {
      if (isOurs(e.target)) return;
      hover = tables.find((t) => t.contains(e.target)) || null;
      if (hover) {
        const rows = tableRows(hover);
        hl.show(hover.getBoundingClientRect(), `${rows.length} rows × ${Math.max(...rows.map((r) => r.length))} columns · click to export`);
      } else {
        hl.hide();
      }
    };
    const showTable = (t) => {
      const rows = tableRows(t).filter((r) => r.some((c) => c));
      ui?.close();
      ui = panel({
        tool: "table",
        title: "Table to CSV",
        subtitle: `${rows.length} rows × ${Math.max(...rows.map((r) => r.length))} columns`,
        iconSvg: '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16M15 4v16"/></svg>',
        width: 460,
        css: `.prev { overflow: auto; max-height: 40vh; border: 1px solid var(--line); border-radius: 10px; }
          table { border-collapse: collapse; font-size: 11.5px; } td { border-bottom: 1px solid var(--line); padding: 4px 8px; white-space: nowrap; max-width: 220px; overflow: hidden; text-overflow: ellipsis; }
          tr:first-child td { font-weight: 700; background: var(--surface-2); }`,
        onClose: () => {
          if (!switching) stop();
        }
      });
      const prev = h("div", { class: "prev" });
      const tbl = h("table");
      for (const r of rows.slice(0, 40)) tbl.append(h("tr", {}, ...r.map((c) => h("td", { text: c }))));
      prev.append(tbl);
      ui.body.append(prev, rows.length > 40 ? h("p", { class: "hint", text: `Showing 40 of ${rows.length} rows. Copy and download include all of them.` }) : "");
      const copyBtn = h("button", { type: "button", class: "primary", html: `${icon("copy")} Copy for spreadsheet` });
      const csvBtn = h("button", { type: "button", html: `${icon("download")} CSV` });
      const another = h("button", { type: "button", class: "ghost", text: "Pick another table" });
      ui.foot.hidden = false;
      ui.foot.append(another, h("span", { class: "grow" }), csvBtn, copyBtn);
      copyBtn.addEventListener("click", async () => toast((await copy(toTsv(rows))) ? "Copied. Paste it into Sheets or Excel." : "Couldn't copy"));
      csvBtn.addEventListener("click", () => download(`${safeName(document.title, "table")}.csv`, toCsv(rows), "text/csv;charset=utf-8"));
      another.addEventListener("click", () => {
        switching = true;
        ui.close();
        ui = null;
        switching = false;
        startPicking();
      });
    };
    const onClick = (e) => {
      if (isOurs(e.target) || !hover) return;
      e.preventDefault();
      e.stopPropagation();
      const t = hover;
      endPicking();
      showTable(t);
    };
    const startPicking = () => {
      bar.hidden = false;
      window.addEventListener("mousemove", onMove, true);
      window.addEventListener("click", onClick, true);
    };
    const endPicking = () => {
      bar.hidden = true;
      hl.hide();
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("click", onClick, true);
    };
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      endPicking();
      host.remove();
      ui?.close();
      globalThis.SimplTools.closed("table");
    };
    closeBtn.addEventListener("click", stop);
    if (tables.length === 1) showTable(tables[0]);
    else startPicking();
    return { stop };
  };

  globalThis.SimplTools.register("links", { start: links });
  globalThis.SimplTools.register("images", { start: images });
  globalThis.SimplTools.register("table", { start: table });
})();
