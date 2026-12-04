// Copy as Markdown and Word count: both read the page's main text.
(() => {
  "use strict";
  if (globalThis.SimplToolPageText) return;
  globalThis.SimplToolPageText = true;
  const { h, icon, panel, toast, copy, download, safeName, isOurs } = globalThis.SimplKit;

  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "CANVAS", "IFRAME", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "FORM", "DIALOG", "SIMPL-TOOL-UI", "DH-DISTRACTION-HIDER-UI"]);
  const CHROME = /(^|[\s_-])(nav|navbar|menu|footer|sidebar|related|share|social|comment|cookie|banner|advert|promo|newsletter|subscribe|breadcrumb)s?($|[\s_-])/i;

  const hiddenEl = (el) => {
    const cs = getComputedStyle(el);
    return cs.display === "none" || cs.visibility === "hidden";
  };

  // The element that most looks like the article: lots of paragraph text, few links.
  const mainContent = () => {
    const direct = document.querySelector("article, main, [role='main'], #content, .post-content, .article-body, .entry-content");
    let best = null;
    let bestScore = 0;
    for (const el of document.querySelectorAll("article, main, section, div")) {
      if (isOurs(el) || CHROME.test(`${el.id} ${el.className}`)) continue;
      const ps = el.querySelectorAll(":scope > p, :scope > * > p");
      if (!ps.length) continue;
      let text = 0;
      for (const p of ps) text += (p.textContent || "").trim().length;
      const linkText = [...el.querySelectorAll("a")].reduce((n, a) => n + (a.textContent || "").length, 0);
      const all = (el.textContent || "").length || 1;
      const score = text * (1 - Math.min(0.9, linkText / all));
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    if (direct && (!best || direct.contains(best) || (direct.textContent || "").length < (best.textContent || "").length * 1.8)) return direct;
    return best || document.body;
  };

  const toMarkdown = (root, { links = true, images = true, whole = false } = {}) => {
    const out = [];
    const inline = (node) => {
      let s = "";
      for (const c of node.childNodes) {
        if (c.nodeType === 3) {
          s += c.nodeValue.replace(/\s+/g, " ");
          continue;
        }
        if (c.nodeType !== 1 || SKIP.has(c.tagName) || isOurs(c)) continue;
        if (hiddenEl(c)) continue;
        const t = c.tagName;
        const inner = () => inline(c);
        if (t === "BR") s += "  \n";
        else if (t === "STRONG" || t === "B") {
          const x = inner().trim();
          s += x ? ` **${x}** ` : "";
        } else if (t === "EM" || t === "I") {
          const x = inner().trim();
          s += x ? ` *${x}* ` : "";
        } else if (t === "CODE" || t === "KBD") s += `\`${c.textContent}\``;
        else if (t === "A") {
          const x = inner().trim();
          const href = c.href && /^https?:/.test(c.href) ? c.href : "";
          s += links && href && x ? `[${x}](${href})` : x;
        } else if (t === "IMG") {
          if (images && c.src && !c.src.startsWith("data:")) s += `![${(c.alt || "").replace(/[[\]]/g, "")}](${c.currentSrc || c.src})`;
        } else if (t === "SUP") s += `^${inner()}`;
        else s += inner();
      }
      return s.replace(/ {2,}/g, " ").replace(/\s+([.,;:!?])/g, "$1");
    };
    const block = (node, depth = 0) => {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) {
          const t = c.nodeValue.trim();
          if (t) out.push(t);
          continue;
        }
        if (c.nodeType !== 1 || SKIP.has(c.tagName) || isOurs(c) || hiddenEl(c)) continue;
        if (!whole && c !== root && /^(NAV|FOOTER|ASIDE)$/.test(c.tagName)) continue;
        const t = c.tagName;
        if (/^H[1-6]$/.test(t)) {
          const x = inline(c).trim();
          if (x) out.push(`${"#".repeat(Number(t[1]))} ${x}`);
        } else if (t === "P") {
          const x = inline(c).trim();
          if (x) out.push(x);
        } else if (t === "UL" || t === "OL") {
          const items = [];
          let n = 1;
          for (const li of c.children) {
            if (li.tagName !== "LI") continue;
            const nested = [...li.children].filter((x) => x.tagName === "UL" || x.tagName === "OL");
            const clone = li.cloneNode(true);
            clone.querySelectorAll("ul, ol").forEach((x) => x.remove());
            const x = inline(clone).trim();
            items.push(`${"  ".repeat(depth)}${t === "OL" ? `${n++}.` : "-"} ${x}`);
            for (const sub of nested) {
              const before = out.length;
              block({ childNodes: [sub] }, depth + 1);
              items.push(...out.splice(before));
            }
          }
          if (items.length) out.push(items.join("\n"));
        } else if (t === "PRE") {
          out.push(`\`\`\`\n${c.textContent.replace(/\n$/, "")}\n\`\`\``);
        } else if (t === "BLOCKQUOTE") {
          const x = inline(c).trim();
          if (x) out.push(x.split("\n").map((l) => `> ${l}`).join("\n"));
        } else if (t === "HR") {
          out.push("---");
        } else if (t === "TABLE") {
          const rows = [...c.rows].map((r) => [...r.cells].map((cell) => inline(cell).trim().replace(/\|/g, "\\|").replace(/\n/g, " ")));
          if (rows.length) {
            const w = Math.max(...rows.map((r) => r.length));
            const pad = (r) => [...r, ...Array(w - r.length).fill("")];
            out.push([`| ${pad(rows[0]).join(" | ")} |`, `| ${Array(w).fill("---").join(" | ")} |`, ...rows.slice(1).map((r) => `| ${pad(r).join(" | ")} |`)].join("\n"));
          }
        } else if (t === "IMG" || t === "FIGURE" || t === "PICTURE") {
          if (t === "FIGURE") {
            block(c, depth);
          } else {
            const x = inline({ childNodes: [c] }).trim();
            if (x) out.push(x);
          }
        } else if (t === "FIGCAPTION") {
          const x = inline(c).trim();
          if (x) out.push(`*${x}*`);
        } else if (/^(A|SPAN|STRONG|EM|B|I|CODE|SMALL|LABEL|TIME)$/.test(t)) {
          const x = inline({ childNodes: [c] }).trim();
          if (x) out.push(x);
        } else {
          block(c, depth);
        }
      }
    };
    block(root);
    return out.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
  };

  // ---------------------------------------------------------- Copy as Markdown
  const markdown = async () => {
    const opts = { links: true, images: true, whole: false };
    const ui = panel({
      tool: "markdown",
      title: "Copy as Markdown",
      subtitle: document.title,
      iconSvg: '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 15V9l2.5 3L12 9v6M16 9v6M14 13l2 2 2-2"/></svg>',
      width: 480,
      css: ".preview { width: 100%; min-height: 46vh; font: 12px/1.5 ui-monospace, Menlo, Consolas, monospace; } .opts { display: flex; gap: 14px; flex-wrap: wrap; margin-bottom: 8px; }",
      onClose: () => globalThis.SimplTools.closed("markdown")
    });
    const area = h("textarea", { class: "preview", spellcheck: "false" });
    const box = (label, key) => {
      const b = h("input", { type: "checkbox", checked: opts[key] });
      b.addEventListener("change", () => {
        opts[key] = b.checked;
        build();
      });
      return h("label", { class: "row small" }, b, label);
    };
    ui.body.append(h("div", { class: "opts" }, box("Links", "links"), box("Images", "images"), box("Whole page", "whole")), area);
    const stats = h("span", { class: "grow small muted" });
    const copyBtn = h("button", { type: "button", class: "primary", html: `${icon("copy")} Copy` });
    const dlBtn = h("button", { type: "button", html: `${icon("download")} .md` });
    ui.foot.hidden = false;
    ui.foot.append(stats, dlBtn, copyBtn);
    const build = () => {
      const sel = String(getSelection() || "").trim();
      let root = opts.whole ? document.body : mainContent();
      if (sel && getSelection().rangeCount) {
        const frag = getSelection().getRangeAt(0).cloneContents();
        const div = document.createElement("div");
        div.append(frag);
        root = div;
      }
      const body = toMarkdown(root, opts);
      area.value = `# ${document.title}\n\nSource: ${location.href}\n\n${body}\n`;
      const words = (area.value.match(/\S+/g) || []).length;
      stats.textContent = `${sel ? "Your selection · " : ""}${words.toLocaleString()} words`;
    };
    copyBtn.addEventListener("click", async () => toast((await copy(area.value)) ? "Markdown copied" : "Couldn't copy"));
    dlBtn.addEventListener("click", () => download(`${safeName(document.title, "page")}.md`, area.value, "text/markdown;charset=utf-8"));
    build();
    return { stop: () => ui.close() };
  };

  // ---------------------------------------------------------- Word count
  const STOP = new Set("the a an and or but if then of to in on at for with by from as is are was were be been being it its this that these those i you he she we they them his her our your their not no so do does did have has had will would can could should may might also than too very just about into over more most such only own same other some any each which who whom what when where why how all both few out up down off again further once here there s t don".split(" "));
  const wordcount = async () => {
    const ui = panel({
      tool: "wordcount",
      title: "Word count",
      subtitle: "Select text to count just that",
      iconSvg: '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M4 6h16M4 12h10M4 18h7"/></svg>',
      width: 300,
      css: `.big { font-size: 34px; font-weight: 750; letter-spacing: -0.03em; line-height: 1; }
        .stats { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 12px 0; }
        .stat { padding: 8px 10px; border-radius: 10px; background: var(--surface-2); }
        .stat b { display: block; font-size: 16px; } .stat span { color: var(--muted); font-size: 11.5px; }
        .kw { display: flex; flex-wrap: wrap; gap: 4px; } .kw span { padding: 2px 8px; border-radius: 999px; background: var(--hover); font-size: 11.5px; }`,
      onClose: () => cleanup()
    });
    const big = h("div", { class: "big" });
    const label = h("div", { class: "small muted" });
    const grid = h("div", { class: "stats" });
    const kw = h("div", { class: "kw" });
    ui.body.append(big, label, grid, h("div", { class: "small muted", text: "Most used words" }), kw);
    const update = () => {
      const sel = String(getSelection() || "").trim();
      const text = sel || (mainContent().innerText || "");
      const words = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || [];
      const sentences = (text.match(/[^.!?]+[.!?]+/g) || []).length || (words.length ? 1 : 0);
      const paras = text.split(/\n\s*\n|\n/).filter((p) => p.trim().length > 20).length;
      big.textContent = words.length.toLocaleString();
      label.textContent = sel ? "words in your selection" : "words in the main text";
      const mins = (n, wpm) => {
        const m = n / wpm;
        return m < 1 ? `${Math.max(1, Math.round(m * 60))} sec` : `${Math.round(m)} min`;
      };
      grid.innerHTML = "";
      for (const [v, k] of [
        [text.length.toLocaleString(), "characters"],
        [text.replace(/\s/g, "").length.toLocaleString(), "without spaces"],
        [sentences.toLocaleString(), "sentences"],
        [paras.toLocaleString(), "paragraphs"],
        [mins(words.length, 238), "to read"],
        [mins(words.length, 150), "to say out loud"]
      ]) grid.append(h("div", { class: "stat" }, h("b", { text: v }), h("span", { text: k })));
      const freq = new Map();
      for (const w of words) {
        const x = w.toLowerCase();
        if (x.length < 3 || STOP.has(x) || /^\d+$/.test(x)) continue;
        freq.set(x, (freq.get(x) || 0) + 1);
      }
      kw.textContent = "";
      [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).forEach(([w, n]) => kw.append(h("span", { text: `${w} ${n}` })));
    };
    let t = 0;
    const onSel = () => {
      clearTimeout(t);
      t = setTimeout(update, 200);
    };
    document.addEventListener("selectionchange", onSel);
    function cleanup() {
      document.removeEventListener("selectionchange", onSel);
      globalThis.SimplTools.closed("wordcount");
    }
    update();
    return { stop: () => ui.close() };
  };

  globalThis.SimplPageText = { mainContent, toMarkdown };
  globalThis.SimplTools.register("markdown", { start: markdown });
  globalThis.SimplTools.register("wordcount", { start: wordcount });
})();
