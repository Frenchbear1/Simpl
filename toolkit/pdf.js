/* Simpl's PDF builder: opens each picked page in a background tab, prints it to PDF with
   Chrome's own printer (DevTools protocol), then merges everything into one PDF with
   bookmarks and an optional clickable contents page. Builds on David's Links to One PDF. */
(() => {
  "use strict";
  const { PDFDocument, PDFName, PDFHexString, PDFNull, PDFString, StandardFonts, rgb } = PDFLib;
  const $ = (id) => document.getElementById(id);
  const PAPER = { letter: [8.5, 11], a4: [8.27, 11.69], legal: [8.5, 14] };
  const MAX_PARALLEL = 8;
  const LOAD_TIMEOUT = 45000;
  const SKIP_EXT = /\.(png|jpe?g|gif|webp|svg|ico|bmp|tiff?|zip|rar|7z|gz|tar|exe|msi|dmg|apk|mp3|m4a|wav|ogg|mp4|m4v|mov|avi|webm|mkv|docx?|xlsx?|pptx?|csv|json|xml|rss|ics)$/i;

  const params = new URLSearchParams(location.search);
  const jobKey = `simpl_pdf_job_${params.get("job")}`;
  let job = null;
  let opts = {};
  let nodes = [];
  let workerWindowId = null;
  let pump = null;
  let stopRequested = false;
  let cancelled = false;
  let running = false;
  let doneCount = 0;
  let failCount = 0;
  const openTabs = new Set();
  const t0 = Date.now();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------------------------------------------------------- UI
  const setStatus = (text) => {
    $("status").textContent = text;
    document.title = `${text} – Simpl`;
  };
  const refreshStats = () => {
    const finished = doneCount + failCount;
    $("nDone").textContent = doneCount;
    $("nTotal").textContent = nodes.length;
    $("nFailed").textContent = failCount;
    $("bar").style.width = nodes.length ? `${((100 * finished) / nodes.length).toFixed(1)}%` : "0";
  };
  const timer = setInterval(() => {
    const s = Math.floor((Date.now() - t0) / 1000);
    $("elapsed").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }, 1000);
  const addRow = (node) => {
    const li = document.createElement("li");
    li.innerHTML = '<span class="dot"></span><div class="grow"><span class="t"></span><span class="u"></span></div><span class="meta">waiting</span>';
    li.querySelector(".t").textContent = node.title || node.url;
    li.querySelector(".u").textContent = node.url;
    $("list").append(li);
    node.li = li;
  };
  const updateRow = (node, state, meta) => {
    node.li.className = state;
    node.li.querySelector(".meta").textContent = meta;
    if (node.title) node.li.querySelector(".t").textContent = node.title;
  };

  // ---------------------------------------------------------- printing
  // Runs before the site's own code in each background tab. Background tabs never paint, so
  // sites waiting for a frame or for content to scroll into view would print blank.
  const PAGE_SHIM = `(() => {
    if (window.__simplPdfShim) return; window.__simplPdfShim = true;
    let q = [], idn = 0, scheduled = false, flushes = 0;
    const ch = new MessageChannel();
    const flush = () => { scheduled = false; flushes++; const now = performance.now(), run = q; q = [];
      for (const [, cb] of run) { try { cb(now); } catch (e) { setTimeout(() => { throw e; }); } } };
    ch.port1.onmessage = flush;
    window.requestAnimationFrame = cb => { const n = ++idn; q.push([n, cb]);
      if (!scheduled) { scheduled = true; if (flushes < 3000) ch.port2.postMessage(0); else setTimeout(flush, 50); } return n; };
    window.cancelAnimationFrame = n => { q = q.filter(x => x[0] !== n); };
    window.IntersectionObserver = class { constructor(cb) { this.cb = cb; this.els = new Set(); }
      observe(el) { this.els.add(el); setTimeout(() => { if (!this.els.has(el)) return; const r = el.getBoundingClientRect();
        try { this.cb([{ target: el, isIntersecting: true, intersectionRatio: 1, boundingClientRect: r, intersectionRect: r, rootBounds: null, time: performance.now() }], this); } catch (e) {} }, 0); }
      unobserve(el) { this.els.delete(el); } disconnect() { this.els.clear(); } takeRecords() { return []; } };
  })();`;

  // Runs inside the captured page: load lazy images, then let clipped scroll boxes grow.
  async function preparePage() {
    for (const img of document.images) {
      if (img.loading === "lazy") img.loading = "eager";
      const ds = img.dataset.src || img.dataset.lazySrc || img.dataset.original;
      if (ds && (!img.getAttribute("src") || img.src.startsWith("data:"))) img.src = ds;
    }
    await new Promise((r) => setTimeout(r, 1200));
    const pending = [...document.images].filter((i) => !i.complete);
    await Promise.race([
      Promise.all(pending.map((i) => new Promise((r) => { i.addEventListener("load", r); i.addEventListener("error", r); }))),
      new Promise((r) => setTimeout(r, 6000))
    ]);
    try {
      const set = (el, k, v) => el.style.setProperty(k, v, "important");
      let main = null;
      let best = 200;
      for (const e of document.querySelectorAll("body *")) {
        if (e.clientHeight < 100 || e.scrollHeight <= e.clientHeight + 20) continue;
        if (!/(auto|scroll|hidden|clip)/.test(getComputedStyle(e).overflowY)) continue;
        const n = (e.innerText || "").length;
        if (n > best) {
          best = n;
          main = e;
        }
      }
      if (main) {
        for (let e = main; e; e = e.parentElement) {
          set(e, "height", "auto");
          set(e, "max-height", "none");
          set(e, "overflow", "visible");
          set(e, "overflow-y", "visible");
        }
      }
    } catch {
      // Print as is.
    }
    return document.title || location.href;
  }

  const b64ToBytes = (b64) => {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  };

  // Some print styles hide the whole page. In "auto" we compare the text shown in print vs
  // on screen, and print it as it looks on screen when print mode hides most of it.
  const pickMedia = async (target) => {
    if (opts.look === "screen" || opts.look === "print") return opts.look;
    const textLen = async (media) => {
      await chrome.debugger.sendCommand(target, "Emulation.setEmulatedMedia", { media });
      const r = await chrome.debugger.sendCommand(target, "Runtime.evaluate", { expression: "(document.body && document.body.innerText || '').trim().length", returnByValue: true });
      return r?.result?.value || 0;
    };
    const onPrint = await textLen("print");
    const onScreen = await textLen("screen");
    return onScreen > 100 && onPrint < onScreen * 0.3 ? "screen" : "print";
  };

  const printTarget = async (target) => {
    const media = await pickMedia(target);
    await chrome.debugger.sendCommand(target, "Emulation.setEmulatedMedia", { media: media === "screen" ? "screen" : "" });
    const [w, h] = PAPER[opts.paper] || PAPER.letter;
    const footer = opts.footer !== false;
    const res = await chrome.debugger.sendCommand(target, "Page.printToPDF", {
      printBackground: true,
      paperWidth: w,
      paperHeight: h,
      marginTop: 0.4,
      marginBottom: footer ? 0.55 : 0.4,
      marginLeft: 0.4,
      marginRight: 0.4,
      displayHeaderFooter: footer,
      headerTemplate: "<div></div>",
      footerTemplate:
        '<div style="font-size:7px;color:#888;width:100%;padding:0 0.4in;display:flex;justify-content:space-between;font-family:sans-serif">' +
        '<span class="url" style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis;max-width:85%"></span>' +
        '<span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>'
    });
    return b64ToBytes(res.data);
  };

  // Locked PDFs (no password, just "can't edit") have to be unlocked before merging.
  const openPdf = async (bytes) => {
    const probe = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    if (!probe.isEncrypted) return probe;
    try {
      const doc = await PDFDocument.load(bytes, { password: "", updateMetadata: false });
      doc.unlocked = true;
      return doc;
    } catch {
      throw new Error("this PDF needs a password, so it was left out");
    }
  };

  const isPdfUrl = (url) => {
    try {
      return /\.pdf$/i.test(new URL(url).pathname);
    } catch {
      return false;
    }
  };

  const openWorkerTab = async (url) => {
    if (workerWindowId !== null) {
      try {
        return await chrome.tabs.create({ windowId: workerWindowId, url, active: false });
      } catch {
        workerWindowId = null;
      }
    }
    try {
      const w = await chrome.windows.create({ url: "about:blank", focused: false, state: "minimized" });
      workerWindowId = w.id;
      return await chrome.tabs.create({ windowId: workerWindowId, url, active: false });
    } catch {
      return chrome.tabs.create({ url, active: false });
    }
  };
  const closeWorkerWindow = async () => {
    if (workerWindowId === null) return;
    const id = workerWindowId;
    workerWindowId = null;
    await chrome.windows.remove(id).catch(() => {});
  };
  const waitForTab = (tabId, needUrl) => new Promise((resolve) => {
    const startAt = Date.now();
    const check = async () => {
      if (Date.now() - startAt > LOAD_TIMEOUT) return resolve();
      try {
        const t = await chrome.tabs.get(tabId);
        if (t.status === "complete" && (!needUrl || (t.url && !t.url.startsWith("about:")))) return resolve();
      } catch {
        return resolve();
      }
      setTimeout(check, 250);
    };
    check();
  });

  const captureNode = async (node) => {
    if (cancelled) return;
    updateRow(node, "loading", "loading");
    if (isPdfUrl(node.url) && opts.linkedPdfs !== false) {
      try {
        const r = await fetch(node.url, { credentials: "include" });
        if (!r.ok) throw new Error(`the site answered ${r.status}`);
        const bytes = new Uint8Array(await r.arrayBuffer());
        const doc = await openPdf(bytes);
        node.pdf = doc.unlocked ? await doc.save() : bytes;
        node.title = node.title || doc.getTitle() || decodeURIComponent(new URL(node.url).pathname.split("/").pop());
        node.status = "done";
        doneCount += 1;
        updateRow(node, "done", `PDF file · ${doc.getPageCount()} page${doc.getPageCount() === 1 ? "" : "s"}${doc.unlocked ? " (unlocked)" : ""}`);
      } catch (e) {
        node.status = "failed";
        failCount += 1;
        updateRow(node, "failed", `failed: ${e.message || e}`);
      }
      refreshStats();
      return;
    }
    if (SKIP_EXT.test(new URL(node.url).pathname)) {
      node.status = "failed";
      failCount += 1;
      updateRow(node, "failed", "not a web page");
      refreshStats();
      return;
    }
    let tab;
    let attached = false;
    try {
      tab = await openWorkerTab("about:blank");
      openTabs.add(tab.id);
      await waitForTab(tab.id, false);
      const target = { tabId: tab.id };
      await chrome.debugger.attach(target, "1.3");
      attached = true;
      await chrome.debugger.sendCommand(target, "Page.enable");
      await chrome.debugger.sendCommand(target, "Page.addScriptToEvaluateOnNewDocument", { source: PAGE_SHIM });
      await chrome.debugger.sendCommand(target, "Page.navigate", { url: node.url });
      await waitForTab(tab.id, true);
      if (cancelled) return;
      const [{ result }] = await chrome.scripting.executeScript({ target, func: preparePage });
      if (!node.title || node.title === node.url) node.title = String(result || node.url).trim();
      updateRow(node, "loading", "printing");
      node.pdf = await printTarget(target);
      node.status = "done";
      doneCount += 1;
      updateRow(node, "done", `${(node.pdf.length / 1024).toFixed(0)} KB`);
    } catch (e) {
      node.status = "failed";
      failCount += 1;
      updateRow(node, "failed", `failed: ${e.message || e}`);
    } finally {
      if (attached) await chrome.debugger.detach({ tabId: tab.id }).catch(() => {});
      if (tab) {
        openTabs.delete(tab.id);
        chrome.tabs.remove(tab.id).catch(() => {});
      }
      refreshStats();
    }
  };

  const runPool = (items, fn) => new Promise((resolve) => {
    let i = 0;
    let active = 0;
    pump = () => {
      while (active < opts.parallel && i < items.length && !stopRequested && !cancelled) {
        active += 1;
        fn(items[i++]).catch(() => {}).finally(() => {
          active -= 1;
          pump();
        });
      }
      if (active === 0 && (i >= items.length || stopRequested || cancelled)) resolve();
    };
    pump();
  });

  // ---------------------------------------------------------- merging
  const latin = (s) => String(s || "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/[^\x20-\x7e\xa0-\xff]/g, "?");

  const addOutline = (doc, entries) => {
    const ctx = doc.context;
    const refs = entries.map(() => ctx.nextRef());
    const outlineRef = ctx.nextRef();
    entries.forEach((e, i) => {
      const d = {
        Title: PDFHexString.fromText(e.title),
        Parent: outlineRef,
        Dest: ctx.obj([e.pageRef, PDFName.of("XYZ"), PDFNull, PDFNull, PDFNull])
      };
      if (i > 0) d.Prev = refs[i - 1];
      if (i < entries.length - 1) d.Next = refs[i + 1];
      ctx.assign(refs[i], ctx.obj(d));
    });
    ctx.assign(outlineRef, ctx.obj({ Type: "Outlines", First: refs[0], Last: refs[refs.length - 1], Count: entries.length }));
    doc.catalog.set(PDFName.of("Outlines"), outlineRef);
    doc.catalog.set(PDFName.of("PageMode"), PDFName.of("UseOutlines"));
  };

  const tocPerPage = () => Math.floor(((PAPER[opts.paper] || PAPER.letter)[1] * 72 - 196) / 20);
  const tocPageCount = (n) => Math.max(1, Math.ceil(n / tocPerPage()));

  // A contents page (or several) at the front, each title a link to its page.
  const addContents = async (doc, entries, title) => {
    const [wIn, hIn] = PAPER[opts.paper] || PAPER.letter;
    const W = wIn * 72;
    const H = hIn * 72;
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const perPage = tocPerPage();
    const pagesNeeded = tocPageCount(entries.length);
    const tocPages = [];
    for (let p = 0; p < pagesNeeded; p += 1) tocPages.push(doc.insertPage(p, [W, H]));
    const fit = (text, f, size, max) => {
      let t = latin(text);
      while (t.length > 4 && f.widthOfTextAtSize(t, size) > max) t = `${t.slice(0, -4)}...`;
      return t;
    };
    tocPages.forEach((page, p) => {
      let y = H - 72;
      if (p === 0) {
        page.drawText(fit(title || "Contents", bold, 20, W - 144), { x: 72, y, size: 20, font: bold, color: rgb(0.06, 0.09, 0.16) });
        y -= 22;
        page.drawText(`${entries.length} page${entries.length === 1 ? "" : "s"} · made with Simpl`, { x: 72, y, size: 9.5, font, color: rgb(0.4, 0.45, 0.53) });
        y -= 30;
      } else {
        y -= 20;
      }
      const slice = entries.slice(p * perPage, (p + 1) * perPage);
      for (const [k, e] of slice.entries()) {
        const n = p * perPage + k + 1;
        const pageNo = String(e.pageIndex + 1);
        const numW = font.widthOfTextAtSize(pageNo, 10.5);
        const label = fit(`${n}.  ${e.title}`, font, 10.5, W - 144 - numW - 24);
        page.drawText(label, { x: 72, y, size: 10.5, font, color: rgb(0.13, 0.2, 0.33) });
        page.drawText(pageNo, { x: W - 72 - numW, y, size: 10.5, font, color: rgb(0.4, 0.45, 0.53) });
        const annot = doc.context.register(doc.context.obj({
          Type: "Annot",
          Subtype: "Link",
          Rect: [72, y - 4, W - 72, y + 12],
          Border: [0, 0, 0],
          Dest: [e.pageRef, PDFName.of("XYZ"), PDFNull, PDFNull, PDFNull]
        }));
        page.node.addAnnot(annot);
        y -= 20;
      }
    });
    return pagesNeeded;
  };

  const mergeAndSave = async () => {
    const parts = nodes.filter((n) => n.pdf);
    if (!parts.length) {
      setStatus("Nothing was saved, so there's no PDF.");
      return;
    }
    const out = await PDFDocument.create();
    const title = job.mode === "tab" ? job.title : job.title || parts[0].title || "Simpl PDF";
    out.setTitle(latin(title));
    out.setCreator("Simpl");
    const entries = [];
    let k = 0;
    for (const node of parts) {
      k += 1;
      setStatus(`Merging ${k} of ${parts.length}…`);
      try {
        const src = await openPdf(node.pdf);
        const pageIndex = out.getPageCount();
        const pages = await out.copyPages(src, src.getPageIndices());
        pages.forEach((p) => out.addPage(p));
        if (pages[0]) entries.push({ title: node.title || node.url, pageRef: pages[0].ref, pageIndex });
      } catch {
        updateRow(node, "failed", "couldn't merge");
      }
      node.pdf = null;
      if (k % 10 === 0) await sleep(0);
    }
    if (opts.contents && entries.length > 1) {
      const added = tocPageCount(entries.length);
      entries.forEach((e) => { e.pageIndex += added; });
      await addContents(out, entries, title);
    }
    if (entries.length > 1) addOutline(out, entries);
    setStatus("Saving the PDF…");
    const bytes = await out.save();
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    const name = String(title).replace(/[\\/:*?"<>|~\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 90) || "Simpl PDF";
    const filename = job.mode === "tab" ? `${name}.pdf` : `${name} (${parts.length} pages).pdf`;
    const a = $("download");
    a.href = url;
    a.download = filename;
    a.hidden = false;
    a.click();
    const mb = (bytes.length / 1048576).toFixed(1);
    setStatus(job.mode === "tab"
      ? `Done. Saved “${filename}” (${out.getPageCount()} pages, ${mb} MB) to your Downloads.`
      : `Done. ${parts.length} pages merged into one PDF (${out.getPageCount()} PDF pages, ${mb} MB), saved to your Downloads.`);
    chrome.storage.local.remove(jobKey).catch(() => {});
  };

  // ---------------------------------------------------------- one tab
  const printOneTab = async () => {
    const node = { url: job.url, title: job.title };
    nodes = [node];
    addRow(node);
    refreshStats();
    const target = { tabId: job.tabId };
    let attached = false;
    try {
      updateRow(node, "loading", "printing");
      setStatus("Printing the page…");
      await chrome.debugger.attach(target, "1.3");
      attached = true;
      node.pdf = await printTarget(target);
      node.status = "done";
      doneCount = 1;
      updateRow(node, "done", `${(node.pdf.length / 1024).toFixed(0)} KB`);
    } catch (e) {
      failCount = 1;
      updateRow(node, "failed", `failed: ${e.message || e}`);
      setStatus("Couldn't print that page. Is the tab still open?");
    } finally {
      if (attached) await chrome.debugger.detach(target).catch(() => {});
      refreshStats();
    }
    if (node.pdf) await mergeAndSave();
  };

  // ---------------------------------------------------------- main
  const showParallel = () => {
    $("nParallel").textContent = opts.parallel;
  };
  const setParallel = (n) => {
    opts.parallel = Math.max(1, Math.min(MAX_PARALLEL, n));
    showParallel();
    chrome.storage.local.get("simpl_pdf_options").then((d) => chrome.storage.local.set({ simpl_pdf_options: { ...(d.simpl_pdf_options || {}), parallel: opts.parallel } }));
    pump?.();
  };

  const run = async () => {
    $("permission").hidden = true;
    $("progressCard").hidden = false;
    running = true;
    if (job.mode === "tab") {
      $("stop").hidden = true;
      $("slower").parentElement.hidden = true;
      await printOneTab();
    } else {
      const seen = new Set();
      for (const item of job.items) {
        if (seen.has(item.url)) continue;
        seen.add(item.url);
        const node = { url: item.url, title: item.title || "" };
        nodes.push(node);
        addRow(node);
      }
      refreshStats();
      setStatus(`Saving ${nodes.length} page${nodes.length === 1 ? "" : "s"}…`);
      await runPool(nodes, captureNode);
      await closeWorkerWindow();
      for (const n of nodes) if (!n.status) updateRow(n, "", "skipped");
      if (cancelled) {
        setStatus("Cancelled. Nothing was saved.");
      } else {
        await mergeAndSave();
      }
    }
    running = false;
    clearInterval(timer);
    $("stop").disabled = true;
    $("cancel").disabled = true;
  };

  const main = async () => {
    job = (await chrome.storage.local.get(jobKey))[jobKey];
    if (!job) {
      setStatus("This PDF job is finished or was cleared. Start a new one from Simpl's Tools.");
      $("stop").hidden = $("cancel").hidden = true;
      clearInterval(timer);
      return;
    }
    const stored = (await chrome.storage.local.get("simpl_pdf_options")).simpl_pdf_options || {};
    opts = { paper: "letter", look: "auto", footer: true, contents: true, parallel: 4, linkedPdfs: true, ...stored, ...(job.options || {}) };
    opts.parallel = Math.max(1, Math.min(MAX_PARALLEL, Number(opts.parallel) || 4));
    showParallel();
    $("title").textContent = job.mode === "tab" ? "Save page as PDF" : "Links to PDF";
    $("source").textContent = job.mode === "tab" ? job.title : `${job.items.length} page${job.items.length === 1 ? "" : "s"}${job.title ? ` · from “${job.title}”` : ""}`;
    const has = await chrome.permissions.contains({ permissions: ["debugger"] });
    if (has) {
      run();
    } else {
      $("permission").hidden = false;
      $("progressCard").hidden = true;
      setStatus("Waiting for permission");
    }
  };

  $("allow").addEventListener("click", async () => {
    const ok = await chrome.permissions.request({ permissions: ["debugger"] }).catch(() => false);
    if (ok) run();
    else setStatus("Chrome didn't allow it, so the PDF can't be made.");
  });
  $("slower").addEventListener("click", () => setParallel(opts.parallel - 1));
  $("faster").addEventListener("click", () => setParallel(opts.parallel + 1));
  $("stop").addEventListener("click", () => {
    stopRequested = true;
    $("stop").disabled = true;
    setStatus("Stopping after the pages in progress finish…");
  });
  $("cancel").addEventListener("click", () => {
    cancelled = stopRequested = true;
    $("stop").disabled = $("cancel").disabled = true;
    for (const id of openTabs) chrome.tabs.remove(id).catch(() => {});
    closeWorkerWindow();
    setStatus("Cancelled. Nothing was saved.");
  });
  window.addEventListener("beforeunload", (e) => {
    if (running && !cancelled) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  main().catch((e) => setStatus(`Something went wrong: ${e.message || e}`));
})();
