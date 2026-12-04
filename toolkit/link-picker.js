// Links to PDF: pick a group of similar links with one click (or describe them and let
// Simpl's AI find them), collect them in a basket that survives page changes, then hand
// them to toolkit/pdf.html, which saves every page as a PDF and merges them into one.
(() => {
  "use strict";
  if (globalThis.SimplToolLinkPicker) return;
  globalThis.SimplToolLinkPicker = true;
  const { h, icon, esc, panel, send, toast, isOurs } = globalThis.SimplKit;

  const BASKET_KEY = "simpl_pdf_basket";
  const OPTIONS_KEY = "simpl_pdf_options";
  const DEFAULT_OPTIONS = { includeStart: false, paper: "letter", look: "auto", footer: true, contents: true, parallel: 4, linkedPdfs: true };

  // ---------------------------------------------------------- URLs
  const norm = (href) => {
    try {
      const u = new URL(href, location.href);
      if (!/^https?:$/.test(u.protocol)) return null;
      u.hash = "";
      return u.href;
    } catch {
      return null;
    }
  };
  const here = () => norm(location.href);
  const cleanText = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const linkText = (a) => cleanText(a.innerText || a.textContent || a.getAttribute("aria-label") || a.title || a.querySelector("img")?.alt || "");

  const itemsOfEls = (els) => {
    const out = [];
    const seen = new Set();
    let samePage = 0;
    for (const el of els) {
      const a = el.closest("a[href]");
      for (const x of a ? [a] : el.querySelectorAll("a[href]")) {
        const url = norm(x.href);
        if (!url) continue;
        if (url === here()) {
          samePage += 1;
          continue;
        }
        if (seen.has(url)) continue;
        seen.add(url);
        out.push({ url, title: linkText(x) || url.replace(/^https?:\/\/(www\.)?/, "") });
      }
    }
    return { items: out, samePage };
  };
  const qsa = (sel) => {
    try {
      return [...document.querySelectorAll(sel)];
    } catch {
      return [];
    }
  };

  // ---------------------------------------------------------- "similar links" selectors
  const BAD_CLASS = /^(active|current|selected|hover|hovered|focus|focused|open|opened|show|shown|visible|hidden|in|on|first|last|odd|even|is-|has-|js-|ng-|v-|css-|sc-|jsx-|simpl-)/i;
  const stableClass = (c) => c.length < 40 && !BAD_CLASS.test(c) && !/\d{3,}/.test(c) && !/[:[\]/@!]/.test(c);
  const stableId = (el) => {
    if (!el.id || !/^[A-Za-z][\w-]*$/.test(el.id) || /\d{3,}/.test(el.id)) return false;
    try {
      return document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1;
    } catch {
      return false;
    }
  };
  const seg = (el) => {
    const tag = el.localName;
    const cls = [...el.classList].filter(stableClass).slice(0, 3).map((c) => `.${CSS.escape(c)}`).join("");
    let n = 1;
    for (let s = el.previousElementSibling; s; s = s.previousElementSibling) if (s.localName === tag) n += 1;
    const generic = (/^[a-z][a-z0-9-]*$/.test(tag) ? tag : "*") + cls;
    return { generic, exact: `${generic}:nth-of-type(${n})` };
  };
  const pathOf = (el, useIds) => {
    const segs = [];
    let root = "body";
    for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      if (useIds && e !== el && stableId(e)) {
        root = `#${CSS.escape(e.id)}`;
        break;
      }
      segs.push(seg(e));
    }
    return { segs, root };
  };
  const build = (p, isGeneric) => [p.root, ...p.segs.map((s, j) => (isGeneric(j) ? s.generic : s.exact)).reverse()].join(" > ");
  const candCache = new WeakMap();
  // Every way of loosening the link's path, from "just this one" to "everything like it".
  const candidatesFor = (el) => {
    if (candCache.has(el)) return candCache.get(el);
    const sels = new Set();
    for (const p of [pathOf(el, true), pathOf(el, false)]) {
      sels.add(build(p, () => false));
      for (let i = 0; i < p.segs.length; i += 1) {
        sels.add(build(p, (j) => j === i));
        sels.add(build(p, (j) => j <= i));
      }
    }
    const list = [];
    for (const sel of sels) {
      const els = qsa(sel);
      if (els.includes(el)) list.push({ sel, count: itemsOfEls(els).items.length });
    }
    list.sort((a, b) => a.count - b.count || a.sel.length - b.sel.length);
    const out = [];
    for (const x of list) if (x.count > 0 && (!out.length || out[out.length - 1].count !== x.count)) out.push(x);
    candCache.set(el, out);
    return out;
  };
  const smartIdx = (cands) => {
    const i = cands.findIndex((c) => c.count > 1);
    return i >= 0 ? i : 0;
  };

  // ---------------------------------------------------------- page highlight styles
  const PAGE_STYLE = `
    a[data-simpl-picked] { outline: 2px solid #22c55e !important; outline-offset: 2px !important; background-color: rgba(34,197,94,.12) !important; border-radius: 3px; }
    a[data-simpl-candidate] { outline: 2px dashed var(--simpl-pick-accent, #38a3d1) !important; outline-offset: 2px !important; background-color: rgba(56,163,209,.12) !important; border-radius: 3px; }
    a[data-simpl-picked][data-simpl-candidate] { outline-color: #ef4444 !important; background-color: rgba(239,68,68,.12) !important; }
    html.simpl-linkpick a, html.simpl-linkpick a * { cursor: copy !important; }
  `;

  const PANEL_CSS = `
    .tabs { display: flex; margin-bottom: 10px; }
    .tabs .seg { width: 100%; }
    .tabs .seg button { flex: 1; }
    .group { border: 1px solid var(--line); border-radius: 12px; margin: 6px 0; overflow: hidden; }
    .group-head { display: flex; align-items: center; gap: 6px; padding: 6px 6px 6px 10px; background: var(--surface-2); }
    .group-head .name { flex: 1; min-width: 0; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .group-head button { min-height: 26px; padding: 0 8px; font-size: 11.5px; }
    .group-items { max-height: 180px; overflow: auto; padding: 4px; display: grid; gap: 2px; }
    .group-items .item { background: transparent; padding: 3px 6px; }
    .group-items .item button { width: 24px; min-height: 24px; }
    .total { display: flex; align-items: center; gap: 8px; margin: 10px 0 4px; font-weight: 650; }
    .opts summary { cursor: pointer; color: var(--ink-2); font-weight: 600; margin-top: 10px; }
    .ai-note { margin: 6px 0; padding: 8px 10px; border-radius: 10px; background: color-mix(in srgb, var(--accent) 10%, transparent); color: var(--ink-2); }
    .warn { color: var(--danger); }
  `;

  const start = async () => {
    const stored = await chrome.storage.local.get([BASKET_KEY, OPTIONS_KEY]);
    const basket = stored[BASKET_KEY] && Array.isArray(stored[BASKET_KEY].groups) ? stored[BASKET_KEY] : { groups: [], title: "" };
    const options = { ...DEFAULT_OPTIONS, ...(stored[OPTIONS_KEY] || {}) };
    let mode = "click";
    let picking = true;
    let hoverEl = null;
    let hoverCands = null;
    let hoverIdx = 0;
    let lastGroup = null;
    let nextId = Math.max(0, ...basket.groups.map((g) => g.id || 0)) + 1;

    const styleEl = document.createElement("style");
    styleEl.textContent = PAGE_STYLE;
    document.documentElement.append(styleEl);
    document.documentElement.classList.add("simpl-linkpick");

    const ui = panel({
      tool: "pdf",
      title: "Links to PDF",
      subtitle: "Click a link to add every link like it",
      iconSvg: icon("pdf", 16),
      width: 370,
      css: PANEL_CSS,
      onClose: () => cleanup()
    });

    const allItems = () => {
      const out = [];
      const seen = new Set();
      for (const g of basket.groups) for (const it of g.items) if (!seen.has(it.url)) {
        seen.add(it.url);
        out.push(it);
      }
      return out;
    };
    const save = () => chrome.storage.local.set({ [BASKET_KEY]: basket }).catch(() => {});
    const saveOptions = () => chrome.storage.local.set({ [OPTIONS_KEY]: options }).catch(() => {});

    const markPicked = () => {
      const set = new Set(allItems().map((i) => i.url));
      for (const a of document.querySelectorAll("a[data-simpl-picked]")) a.removeAttribute("data-simpl-picked");
      if (!set.size) return;
      for (const a of document.querySelectorAll("a[href]")) if (set.has(norm(a.href))) a.setAttribute("data-simpl-picked", "");
    };
    const clearCandidates = () => {
      for (const a of document.querySelectorAll("a[data-simpl-candidate]")) a.removeAttribute("data-simpl-candidate");
    };
    const showCandidates = (els) => {
      clearCandidates();
      for (const el of els) {
        const a = el.closest("a[href]");
        for (const x of a ? [a] : el.querySelectorAll("a[href]")) x.setAttribute("data-simpl-candidate", "");
      }
    };

    // ---------------------------------------------------------- panel UI
    const clickTab = h("button", { type: "button", class: "on", text: "Click links" });
    const aiTab = h("button", { type: "button", text: "Describe with AI" });
    const tabs = h("div", { class: "tabs" }, h("span", { class: "seg" }, clickTab, aiTab));
    const clickHelp = h("div", {},
      h("p", { class: "hint", html: "Point at a link: every link like it lights up. <b>Click</b> to add them all, <b>Alt+click</b> for just that one. Clicking anything that isn't a link works as usual, so you can open tabs and menus." }),
      h("label", { class: "row" }, h("input", { type: "checkbox", id: "pause" }), "Pause picking (links work normally)"));
    const pauseBox = clickHelp.querySelector("#pause");
    const aiInput = h("textarea", { placeholder: "e.g. every chapter in the table of contents, or all the article links but not the ads", rows: "3" });
    const aiBtn = h("button", { type: "button", class: "primary", html: `${icon("sparkle")} Find links` });
    const aiNote = h("div", { class: "ai-note", hidden: true });
    const aiPane = h("div", { hidden: true },
      h("p", { class: "hint", text: "Say which links you want. Simpl's AI reads the links on this page and picks them for you." }),
      aiInput, h("div", { style: { display: "flex", justifyContent: "flex-end", marginTop: "8px" } }, aiBtn), aiNote);
    const groupsEl = h("div");
    const totalEl = h("div", { class: "total" });
    const optSel = (label, key, choices) => {
      const sel = h("select", {}, ...choices.map(([v, t]) => h("option", { value: v, text: t, selected: String(options[key]) === String(v) })));
      sel.addEventListener("change", () => {
        options[key] = key === "parallel" ? Number(sel.value) : sel.value;
        saveOptions();
      });
      return h("label", { class: "field" }, h("span", { text: label }), sel);
    };
    const optCheck = (label, key) => {
      const box = h("input", { type: "checkbox", checked: Boolean(options[key]) });
      box.addEventListener("change", () => {
        options[key] = box.checked;
        saveOptions();
      });
      return h("label", { class: "row" }, box, label);
    };
    const opts = h("details", { class: "opts" }, h("summary", { text: "PDF options" }),
      h("div", { class: "grid2" },
        optSel("Paper", "paper", [["letter", "Letter"], ["a4", "A4"], ["legal", "Legal"]]),
        optSel("Look", "look", [["auto", "Automatic"], ["print", "Printer version"], ["screen", "As on screen"]]),
        optSel("Pages at once", "parallel", [[1, "1"], [2, "2"], [4, "4"], [6, "6"], [8, "8"]])),
      optCheck("Put this page first", "includeStart"),
      optCheck("Contents page with clickable titles", "contents"),
      optCheck("Show each page's link at the bottom", "footer"),
      optCheck("Add linked PDF files as they are", "linkedPdfs"));
    ui.body.append(tabs, clickHelp, aiPane, totalEl, groupsEl, opts);

    const makeBtn = h("button", { type: "button", class: "primary", html: `${icon("pdf")} Make PDF` });
    const clearBtn = h("button", { type: "button", class: "ghost danger", text: "Clear" });
    ui.foot.hidden = false;
    ui.foot.append(clearBtn, h("span", { class: "grow" }), makeBtn);

    const render = () => {
      const items = allItems();
      totalEl.innerHTML = items.length
        ? `<span class="badge">${items.length}</span> page${items.length === 1 ? "" : "s"} picked${basket.groups.some((g) => g.host && g.host !== location.host) ? " <span class='muted small'>(from several pages)</span>" : ""}`
        : "<span class='muted'>Nothing picked yet.</span>";
      makeBtn.disabled = !items.length && !options.includeStart;
      makeBtn.innerHTML = `${icon("pdf")} Make PDF${items.length ? ` (${items.length + (options.includeStart ? 1 : 0)})` : ""}`;
      groupsEl.textContent = "";
      basket.groups.forEach((g) => {
        const fewer = h("button", { type: "button", text: "Fewer", title: "Narrow this group", disabled: !g.cands || g.idx <= 0 || g.host !== location.host });
        const more = h("button", { type: "button", text: "More", title: "Widen this group", disabled: !g.cands || g.idx >= g.cands.length - 1 || g.host !== location.host });
        const remove = h("button", { type: "button", class: "icon", title: "Remove group", html: icon("trash", 14) });
        const list = h("div", { class: "group-items", hidden: !g.open });
        const name = h("span", { class: "name", title: g.label, text: `${g.ai ? "✦ " : ""}${g.label}` });
        const toggle = h("button", { type: "button", class: "ghost", text: `${g.items.length}`, title: "Show the links" });
        toggle.addEventListener("click", () => {
          g.open = !g.open;
          list.hidden = !g.open;
        });
        fewer.addEventListener("click", () => regroup(g, -1));
        more.addEventListener("click", () => regroup(g, 1));
        remove.addEventListener("click", () => {
          basket.groups = basket.groups.filter((x) => x !== g);
          changed();
        });
        for (const it of g.items) {
          const x = h("button", { type: "button", class: "icon", title: "Remove", html: icon("close", 12) });
          x.addEventListener("click", () => {
            g.items = g.items.filter((y) => y !== it);
            if (!g.items.length) basket.groups = basket.groups.filter((y) => y !== g);
            changed();
          });
          list.append(h("div", { class: "item" }, h("div", { class: "grow" }, h("span", { class: "t", text: it.title }), h("span", { class: "u", text: it.url })), x));
        }
        groupsEl.append(h("div", { class: "group" }, h("div", { class: "group-head" }, name, toggle, fewer, more, remove), list));
      });
    };
    const changed = () => {
      save();
      markPicked();
      render();
    };

    const labelOf = (items) => {
      const t = items.map((i) => i.title).filter(Boolean);
      return t.length ? t.slice(0, 2).join(", ") + (t.length > 2 ? "…" : "") : "Links";
    };

    const addGroup = (items, extra = {}) => {
      const have = new Set(allItems().map((i) => i.url));
      const fresh = items.filter((i) => !have.has(i.url));
      if (!fresh.length) {
        toast("Those links are already in your list.");
        return null;
      }
      const g = { id: nextId++, items: fresh, label: labelOf(fresh), host: location.host, page: location.href, ...extra };
      basket.groups.push(g);
      if (!basket.title) basket.title = document.title;
      lastGroup = g;
      changed();
      return g;
    };
    const regroup = (g, delta) => {
      if (!g.cands) return;
      const idx = Math.max(0, Math.min(g.cands.length - 1, g.idx + delta));
      const items = itemsOfEls(qsa(g.cands[idx].sel)).items;
      if (!items.length) return;
      g.idx = idx;
      g.items = items;
      g.label = labelOf(items);
      changed();
    };

    // ---------------------------------------------------------- picking by clicking
    const linkAt = (target) => (target instanceof Element ? target.closest("a[href]") : null);
    const onMove = (event) => {
      if (!picking || mode !== "click" || isOurs(event.target)) {
        if (hoverEl) {
          hoverEl = null;
          clearCandidates();
        }
        return;
      }
      const a = linkAt(event.target);
      if (a === hoverEl) return;
      hoverEl = a;
      if (!a || !norm(a.href)) {
        clearCandidates();
        ui.setSubtitle("Click a link to add every link like it");
        return;
      }
      if (event.altKey) {
        hoverCands = null;
        showCandidates([a]);
        ui.setSubtitle("Click to add just this link");
        return;
      }
      hoverCands = candidatesFor(a);
      hoverIdx = smartIdx(hoverCands);
      const sel = hoverCands[hoverIdx]?.sel;
      const els = sel ? qsa(sel) : [a];
      showCandidates(els);
      const n = itemsOfEls(els).items.length;
      ui.setSubtitle(n ? `Click to add ${n} link${n === 1 ? "" : "s"} · Alt+click for one` : "That link only jumps within this page");
    };
    const onClick = (event) => {
      if (!picking || mode !== "click" || isOurs(event.target)) return;
      const a = linkAt(event.target);
      if (!a || !norm(a.href)) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (event.altKey) {
        const one = itemsOfEls([a]).items;
        if (one.length) addGroup(one, { label: one[0].title });
        else toast("That link only jumps to another spot on this page.");
        return;
      }
      const cands = candidatesFor(a);
      const idx = smartIdx(cands);
      const items = itemsOfEls(cands[idx] ? qsa(cands[idx].sel) : [a]).items;
      if (!items.length) {
        toast("That link only jumps to another spot on this page.");
        return;
      }
      // Clicking a link that's already picked removes its group.
      const url = norm(a.href);
      const existing = basket.groups.find((g) => g.items.some((i) => i.url === url));
      if (existing) {
        basket.groups = basket.groups.filter((g) => g !== existing);
        changed();
        toast("Removed that group.");
        return;
      }
      addGroup(items, { cands, idx });
      clearCandidates();
      hoverEl = null;
    };
    // Some sites navigate on mousedown/pointerup; swallow those for links while picking.
    const swallow = (event) => {
      if (!picking || mode !== "click" || isOurs(event.target) || event.button !== 0) return;
      if (linkAt(event.target)) {
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("mousedown", swallow, true);
    window.addEventListener("pointerdown", swallow, true);
    window.addEventListener("auxclick", onClick, true);

    pauseBox.addEventListener("change", () => {
      picking = !pauseBox.checked;
      document.documentElement.classList.toggle("simpl-linkpick", picking);
      clearCandidates();
    });

    // ---------------------------------------------------------- picking with AI
    const headingFor = (el) => {
      // The nearest heading above the link, as context for the AI.
      let node = el;
      for (let depth = 0; node && depth < 8; depth += 1, node = node.parentElement) {
        let sib = node.previousElementSibling;
        for (let k = 0; sib && k < 6; k += 1, sib = sib.previousElementSibling) {
          if (/^H[1-6]$/.test(sib.tagName)) return cleanText(sib.textContent).slice(0, 60);
          const inner = sib.querySelector?.("h1,h2,h3,h4,h5,h6");
          if (inner && k < 2) return cleanText(inner.textContent).slice(0, 60);
        }
        const label = node.getAttribute?.("aria-label");
        if (label && /^(nav|section|aside|ul|ol|div)$/i.test(node.tagName)) return cleanText(label).slice(0, 60);
        if (/^(NAV|FOOTER|HEADER|ASIDE)$/.test(node.tagName)) return node.tagName.toLowerCase();
      }
      return "";
    };
    const collectLinks = () => {
      const out = [];
      const seen = new Set();
      for (const a of document.querySelectorAll("a[href]")) {
        if (isOurs(a)) continue;
        const url = norm(a.href);
        if (!url || url === here() || seen.has(url)) continue;
        const r = a.getBoundingClientRect();
        if (!r.width && !r.height && !a.getClientRects().length) continue;
        seen.add(url);
        out.push({ el: a, url, text: linkText(a), ctx: headingFor(a) });
      }
      return out;
    };
    const runAi = async () => {
      const request = aiInput.value.trim();
      if (!request) {
        aiInput.focus();
        return;
      }
      aiBtn.disabled = true;
      aiBtn.textContent = "Looking…";
      aiNote.hidden = true;
      const links = collectLinks();
      const res = await send({
        type: "SIMPL_TOOL_AI_PICK_LINKS",
        request,
        title: document.title,
        pageUrl: location.href,
        links: links.slice(0, 600).map((l, i) => ({ i, text: l.text, url: l.url, ctx: l.ctx }))
      });
      aiBtn.disabled = false;
      aiBtn.innerHTML = `${icon("sparkle")} Find links`;
      aiNote.hidden = false;
      if (!res.ok) {
        aiNote.innerHTML = res.noAi
          ? `AI isn't set up yet. <a href="#" id="aiSetup">Set it up in Simpl settings</a>, or use Click links.`
          : `<span class="warn">${esc(res.error || "The AI didn't answer.")}</span>`;
        aiNote.querySelector("#aiSetup")?.addEventListener("click", (e) => {
          e.preventDefault();
          send({ type: "SIMPL_TOOL_OPEN_SETTINGS", route: "ai" });
        });
        return;
      }
      const picked = [...new Set(res.picks)].map((i) => links[i]).filter(Boolean);
      if (!picked.length) {
        aiNote.textContent = res.note || "The AI didn't find links matching that. Try describing them differently.";
        return;
      }
      showCandidates(picked.map((l) => l.el));
      setTimeout(clearCandidates, 2500);
      const g = addGroup(picked.map((l) => ({ url: l.url, title: l.text || l.url })), { ai: true, request });
      if (g) g.label = request.slice(0, 60);
      render();
      aiNote.textContent = `${res.note ? `${res.note} ` : ""}Added ${picked.length} link${picked.length === 1 ? "" : "s"}. Remove any you don't want below.`;
      picked[0].el.scrollIntoView({ block: "center", behavior: "smooth" });
    };
    aiBtn.addEventListener("click", runAi);
    aiInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) runAi();
    });
    const setMode = (m) => {
      mode = m;
      clickTab.classList.toggle("on", m === "click");
      aiTab.classList.toggle("on", m === "ai");
      clickHelp.hidden = m !== "click";
      aiPane.hidden = m !== "ai";
      document.documentElement.classList.toggle("simpl-linkpick", m === "click" && picking);
      clearCandidates();
      if (m === "ai") aiInput.focus();
    };
    clickTab.addEventListener("click", () => setMode("click"));
    aiTab.addEventListener("click", () => setMode("ai"));

    clearBtn.addEventListener("click", () => {
      basket.groups = [];
      basket.title = "";
      changed();
    });
    makeBtn.addEventListener("click", async () => {
      const items = allItems();
      const list = options.includeStart ? [{ url: location.href, title: document.title || location.href }, ...items.filter((i) => i.url !== here())] : items;
      if (!list.length) return;
      makeBtn.disabled = true;
      const res = await send({ type: "SIMPL_TOOL_PDF_START", items: list, title: basket.title || document.title, options });
      makeBtn.disabled = false;
      if (!res.ok) {
        toast(res.error || "Couldn't start the PDF.");
        return;
      }
      basket.groups = [];
      basket.title = "";
      save();
      ui.close();
    });

    function cleanup() {
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("mousedown", swallow, true);
      window.removeEventListener("pointerdown", swallow, true);
      window.removeEventListener("auxclick", onClick, true);
      clearCandidates();
      for (const a of document.querySelectorAll("a[data-simpl-picked]")) a.removeAttribute("data-simpl-picked");
      document.documentElement.classList.remove("simpl-linkpick");
      styleEl.remove();
      globalThis.SimplTools.closed("pdf");
    }

    // Groups from other pages can't be widened here, and their element info is stale.
    for (const g of basket.groups) if (g.host !== location.host || g.page !== location.href) delete g.cands;
    markPicked();
    render();
    send({ type: "SIMPL_TOOL_HAS_AI" }).then((r) => {
      if (r?.hasAi === false) aiTab.title = "Set up AI in Simpl settings first";
    });
    return { stop: () => ui.close() };
  };

  globalThis.SimplTools.register("pdf", { start });
})();
