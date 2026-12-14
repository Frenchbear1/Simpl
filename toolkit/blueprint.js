// Page blueprint: click the things you want to scrape (as many as you like). Simpl finds every
// item like each one, the selector for every field inside it and what the field holds (price,
// date, link, image...), and writes it up as Markdown, JSON or CSV to hand to an AI.
(() => {
  "use strict";
  if (globalThis.SimplToolBlueprint) return;
  globalThis.SimplToolBlueprint = true;
  const { h, icon, panel, toast, copy, download, safeName, isOurs, cssPath, highlighter, esc } = globalThis.SimplKit;

  const SKIP = new Set(["script", "style", "noscript", "template", "svg", "canvas", "iframe", "head", "link", "meta", "select", "option", "datalist", "br", "hr", "path", "source", "track", "simpl-tool-ui", "dh-distraction-hider-ui"]);
  const CHROME_RE = /(^|[\s_-])(nav|navbar|menu|footer|header|breadcrumbs?|cookie|banner|advert|ads?|promo|social|share)($|[\s_-])/i;
  const UTILITY_RE = /^(?:(?:flex|grid|block|inline|inline-block|inline-flex|hidden|visible|invisible|relative|absolute|fixed|sticky|static|container|row|col|clearfix|group|peer|truncate|uppercase|lowercase|capitalize|italic|underline|sr-only|grow|shrink|border|rounded|shadow|transition|ring|outline|active|selected|disabled|open|show|fade|in)$|(?:w|h|p[xytrbl]?|-?m[xytrbl]?|text|bg|border|rounded|gap|items|justify|self|place|font|leading|tracking|shadow|overflow|col|row|space|min|max|z|top|left|right|bottom|inset|opacity|duration|ease|cursor|select|order|basis|object|aspect|ring|fill|stroke|line-clamp|whitespace|break|align|float|d|js|is|has|col-sm|col-md|col-lg|col-xs)-)/;
  const HINTS = ["title", "headline", "heading", "name", "price", "amount", "cost", "discount", "sale", "date", "time", "author", "byline", "rating", "stars", "score", "reviews", "review", "brand", "vendor", "seller", "description", "desc", "summary", "excerpt", "snippet", "category", "tag", "label", "badge", "location", "address", "city", "image", "thumb", "thumbnail", "avatar", "photo", "count", "views", "likes", "comments", "duration", "sku", "stock", "availability", "status", "subtitle", "meta", "url", "link"];
  const ITEM_WORDS = ["product", "card", "result", "post", "article", "story", "video", "item", "listing", "tile", "entry", "comment", "review", "job", "event", "recipe", "row", "track", "episode", "repo", "user", "message", "thread", "hit", "offer", "deal", "property", "hotel", "news"];
  const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december";
  const TYPE_RE = {
    price: /^(?:from\s+|now\s+|was\s+)?(?:[$€£¥₹₩₽¢]|US\$|CA\$|A\$|C\$|USD|EUR|GBP|CAD|AUD|JPY|INR|CHF)\s?\d[\d.,\s]*(?:\s?[-–]\s?(?:[$€£¥₹]\s?)?\d[\d.,]*)?$|^\d[\d.,\s]*\s?(?:[$€£¥₹₽]|USD|EUR|GBP|kr|zł|Kč|lei|CHF|руб\.?)$/i,
    date: new RegExp(`^(?:\\w+,?\\s+)?(?:\\d{4}-\\d{2}-\\d{2}(?:[T ][\\d:.]+Z?)?|\\d{1,2}[/.]\\d{1,2}[/.]\\d{2,4}|(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?(?:\\s+\\d{4})?|\\d{1,2}\\s+(?:${MONTHS})\\.?,?(?:\\s+\\d{4})?|(?:about\\s+|an?\\s+|\\d+\\s*)(?:sec|second|min|minute|hr|hour|day|week|month|year)s?\\s+ago|yesterday|today|just now)(?:\\s*(?:at\\s+)?\\d{1,2}:\\d{2}\\s*(?:am|pm)?)?$`, "i"),
    rating: /(?:^|\s)\d(?:[.,]\d)?\s*(?:\/|out of|of)\s*(?:5|10)\b|^[★☆✩✪⭐]{1,5}|^\d(?:[.,]\d)?\s*(?:stars?|★)|\bstars?\s*rating\b|^rated\s+\d/i,
    count: /^\(?[\d.,]+\s*[kKmMbB]?\+?\)?\s*(?:reviews?|ratings?|views?|comments?|likes?|sold|bought|answers?|votes?|followers?|subscribers?|results?|items?|watching|replies|stars?)?$/i,
    duration: /^\d{1,2}(?::\d{2}){1,2}$|^\d+\s*(?:min|mins|minutes|h|hr|hrs|hours)(?:\s+\d+\s*(?:min|m))?$/i,
    email: /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i,
    phone: /^\+?[\d\s().-]{7,}\d$/,
    percent: /^[-+]?\d[\d.,]*\s?%(?:\s*off)?$/i
  };

  const norm = (s, max = 160) => {
    const t = String(s ?? "").replace(/\s+/g, " ").trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
  };
  const quote = (v) => `"${String(v).replace(/["\\]/g, "\\$&")}"`;
  const ident = (c) => globalThis.CSS.escape(c);
  const visible = (el) => {
    try {
      if (typeof el.checkVisibility === "function") return el.checkVisibility({ visibilityProperty: true, opacityProperty: false });
    } catch {
      // older engines
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  };
  const skipEl = (el) => !el || el.nodeType !== 1 || SKIP.has(el.localName) || isOurs(el);

  // Classes that look written by a person, not generated (css-1x2y3z, sc-abc, hashes).
  const goodClass = (c) => {
    if (!/^[a-zA-Z_][\w-]{1,48}$/.test(c) || /\d{3,}/.test(c)) return false;
    if (/^(css|sc|jsx|svelte|emotion|styled|chakra|tw)-/i.test(c) || /^(ng|ember)-/.test(c)) return false;
    // A random-looking tail like "x1a2B3c" or "_3fG7k" is a hash.
    const tail = c.split(/[-_]/).pop() || "";
    if (tail.length >= 5 && /\d/.test(tail) && /[a-z]/i.test(tail) && !/^[a-z]+\d{1,2}$/i.test(tail)) return false;
    return !UTILITY_RE.test(c);
  };
  const moduleClass = (c) => {
    // CSS modules: Card_title__a1B2c → [class*="Card_title__"]
    const m = /^([A-Za-z][\w-]*_[A-Za-z][\w-]*__)[\w-]{4,}$/.exec(c);
    return m ? `[class*=${quote(m[1])}]` : "";
  };
  const classParts = (el) => {
    const out = [];
    for (const c of el.classList || []) {
      if (goodClass(c)) out.push(`.${ident(c)}`);
      else {
        const m = moduleClass(c);
        if (m) out.push(m);
      }
    }
    return out;
  };
  const TEST_ATTRS = ["data-testid", "data-test", "data-test-id", "data-qa", "data-cy", "data-component", "data-type", "itemprop", "itemtype", "role", "aria-label", "name"];
  const attrPart = (el, attrs = TEST_ATTRS) => {
    for (const a of attrs) {
      const v = el.getAttribute(a);
      if (!v || v.length > 60 || /\d{4,}/.test(v)) continue;
      if (a === "role" && /^(presentation|none|img|link|button|listitem|list)$/.test(v)) continue;
      return `[${a}=${quote(v)}]`;
    }
    return "";
  };
  const stableId = (el) => el.id && /^[A-Za-z][\w-]{0,60}$/.test(el.id) && !/\d{3,}/.test(el.id) && !/^(ember|react|radix|headlessui|mui|:r)/i.test(el.id);
  const countIn = (scope, sel) => {
    try {
      return scope.querySelectorAll(sel).length;
    } catch {
      return -1;
    }
  };

  // A selector that matches exactly this one element on the page.
  const uniqueSelector = (el) => {
    if (!(el instanceof Element)) return "";
    if (el === document.body) return "body";
    const parts = [];
    for (let e = el, depth = 0; e && e.nodeType === 1 && depth < 9; e = e.parentElement, depth++) {
      if (e === document.documentElement) break;
      if (e === document.body) {
        parts.unshift("body");
        break;
      }
      if (stableId(e) && countIn(document, `#${ident(e.id)}`) === 1) {
        parts.unshift(`#${ident(e.id)}`);
        const sel = parts.join(" > ");
        if (countIn(document, sel) === 1) return sel;
        break;
      }
      const tag = e.localName;
      const cls = classParts(e).slice(0, 2).join("");
      const attr = cls ? "" : attrPart(e, TEST_ATTRS.slice(0, 7));
      let part = `${tag}${cls || attr}`;
      const parent = e.parentElement;
      if (parent && [...parent.children].filter((c) => c !== e && c.matches(part)).length) {
        const same = [...parent.children].filter((c) => c.localName === tag);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(e) + 1})`;
      }
      parts.unshift(part);
      const sel = parts.join(" > ");
      if (countIn(document, sel) === 1) return sel;
    }
    const joined = parts.join(" > ");
    return countIn(document, joined) === 1 ? joined : cssPath(el);
  };

  // A selector, relative to an item, that finds this leaf as the first match inside it.
  const relSelector = (item, leaf) => {
    if (item === leaf) return ":scope";
    const tag = leaf.localName;
    const firstIs = (sel) => {
      try {
        return item.querySelector(sel) === leaf;
      } catch {
        return false;
      }
    };
    const cands = [];
    const attr = attrPart(leaf, ["itemprop", "data-testid", "data-test", "data-test-id", "data-qa", "data-cy", "data-type"]);
    if (attr) cands.push(attr, `${tag}${attr}`);
    const cls = classParts(leaf);
    for (const c of cls) cands.push(`${tag}${c}`);
    if (cls.length > 1) cands.push(`${tag}${cls.slice(0, 2).join("")}`);
    if (leaf.localName === "time" || /^h[1-6]$/.test(tag) || tag === "img" || tag === "a") cands.push(tag);
    if (tag === "a" && leaf.getAttribute("href")) {
      const parentCls = leaf.parentElement && leaf.parentElement !== item ? classParts(leaf.parentElement)[0] : "";
      if (parentCls) cands.push(`${leaf.parentElement.localName}${parentCls} > a`);
    }
    for (const c of cands) if (firstIs(c)) return c;
    // Walk up from the leaf to the item.
    const segs = [];
    for (let e = leaf; e && e !== item; e = e.parentElement) {
      const t = e.localName;
      const c = classParts(e)[0] || "";
      let seg = `${t}${c}`;
      const parent = e.parentElement;
      if (parent) {
        const same = [...parent.children].filter((x) => x.localName === t);
        if (same.length > 1 && [...parent.children].filter((x) => x !== e && x.matches(seg)).length) seg = `${t}:nth-of-type(${same.indexOf(e) + 1})`;
      }
      segs.unshift(seg);
      const sel = segs.join(" > ");
      if (firstIs(sel)) return sel;
      if (firstIs(`:scope > ${sel}`)) return `:scope > ${sel}`;
    }
    return `:scope > ${segs.join(" > ")}`;
  };

  const hintOf = (el) => {
    const src = `${el.getAttribute("itemprop") || ""} ${el.getAttribute("data-testid") || ""} ${el.getAttribute("data-test") || ""} ${el.className && typeof el.className === "string" ? el.className : ""}`.toLowerCase();
    if (!src.trim()) return "";
    const words = src.split(/[^a-z]+/).filter(Boolean);
    for (const hnt of HINTS) if (words.includes(hnt)) return hnt;
    for (const hnt of HINTS) if (hnt.length > 3 && src.includes(hnt)) return hnt;
    return "";
  };

  const directText = (el) => {
    let s = "";
    for (const n of el.childNodes) if (n.nodeType === 3) s += n.nodeValue;
    return s.trim();
  };

  // The readable pieces of an item: text, links, images, dates, ratings.
  const leavesOf = (item, opts = {}) => {
    const out = [];
    const max = opts.max || 80;
    const walk = [item, ...item.querySelectorAll("*")].slice(0, 800);
    for (const el of walk) {
      if (skipEl(el) || out.length >= max) continue;
      if (el.closest("svg") && el.localName !== "svg") continue;
      if (!opts.hidden && !visible(el) && el.localName !== "meta") continue;
      if (opts.dataAttrs) {
        for (const a of el.attributes) {
          if (!a.name.startsWith("data-") || /^data-(simpl|v-|reactid|testid|test|qa|cy)/.test(a.name)) continue;
          const v = a.value.trim();
          if (v && v.length <= 120 && !/^[{[]/.test(v)) out.push({ el, attr: a.name, value: v });
        }
      }
      const tag = el.localName;
      if (tag === "img") {
        const lazy = ["data-src", "data-lazy-src", "data-original", "data-srcset"].find((a) => el.getAttribute(a));
        const real = el.currentSrc || el.src || "";
        const useLazy = lazy && (!real || real.startsWith("data:") || /placeholder|blank|spacer|lazy/i.test(real));
        const attr = useLazy ? lazy : "src";
        out.push({ el, attr, value: useLazy ? el.getAttribute(lazy) : real });
        if (el.alt && el.alt.trim().length > 2) out.push({ el, attr: "alt", value: el.alt.trim() });
        continue;
      }
      if (tag === "a" && el.getAttribute("href") && !/^(#|javascript:)/i.test(el.getAttribute("href"))) out.push({ el, attr: "href", value: el.href });
      if (tag === "time" && el.getAttribute("datetime")) out.push({ el, attr: "datetime", value: el.getAttribute("datetime") });
      if (tag === "meta" && el.getAttribute("itemprop") && el.getAttribute("content")) out.push({ el, attr: "content", value: el.getAttribute("content") });
      if (tag === "data" && el.getAttribute("value")) out.push({ el, attr: "value", value: el.getAttribute("value") });
      const label = el.getAttribute("aria-label") || (tag !== "a" ? el.getAttribute("title") : "");
      if (label && /\d/.test(label) && TYPE_RE.rating.test(label)) out.push({ el, attr: el.getAttribute("aria-label") ? "aria-label" : "title", value: label });
      const own = directText(el);
      if (own && /[\p{L}\p{N}$€£¥₹★]/u.test(own)) {
        out.push({ el, attr: "text", value: norm(el.textContent, 200) });
      }
    }
    return out;
  };

  const typeOf = (field) => {
    const { attr, values, tags, hint } = field;
    if (attr === "src" || attr.startsWith("data-src") || attr === "data-lazy-src" || attr === "data-original") return "image";
    if (attr === "alt") return "image-alt";
    if (attr === "href") return "link";
    if (attr === "datetime") return "date";
    if (attr === "html") return "html";
    if ((attr === "aria-label" || attr === "title") && values.some((v) => TYPE_RE.rating.test(v))) return "rating";
    const vals = values.filter(Boolean);
    const votes = {};
    for (const v of vals) {
      for (const [k, re] of Object.entries(TYPE_RE)) {
        if (re.test(v)) {
          votes[k] = (votes[k] || 0) + 1;
          break;
        }
      }
    }
    const [best, n] = Object.entries(votes).sort((a, b) => b[1] - a[1])[0] || [];
    if (best && n >= Math.max(1, vals.length * 0.6)) {
      if (best === "phone" && !/phone|tel|contact/.test(hint)) return /^\d[\d.,]*$/.test(vals[0]) ? "number" : "text";
      return best;
    }
    if (vals.length && vals.every((v) => /^[-+]?\d[\d.,]*$/.test(v))) return "number";
    if (tags.some((t) => /^h[1-6]$/.test(t)) || /title|headline|heading|name/.test(hint)) return "title";
    if (/price|amount|cost/.test(hint)) return "price";
    if (/date|time/.test(hint)) return "date";
    if (/author|byline|seller|vendor|brand/.test(hint)) return "name";
    if (vals.length >= 3 && vals.every((v) => v === vals[0])) return "fixed text";
    const avg = vals.reduce((a, v) => a + v.length, 0) / (vals.length || 1);
    if (avg > 90) return "description";
    const distinct = new Set(vals).size;
    if (avg < 24 && distinct < vals.length * 0.6) return "label";
    return "text";
  };

  const camel = (s) => s.replace(/[-_\s]+(\w)/g, (_, c) => c.toUpperCase());

  // ---------------------------------------------------------- repeating items
  const findGroups = (root) => {
    const cands = [];
    const all = [root, ...root.querySelectorAll("*")];
    for (const parent of all) {
      if (skipEl(parent) || parent.children.length < 3) continue;
      if (/^(tbody|thead|tfoot|tr|table|colgroup|picture|svg)$/.test(parent.localName)) continue;
      const bySig = new Map();
      for (const child of parent.children) {
        if (skipEl(child)) continue;
        const sig = `${child.localName}${classParts(child)[0] || attrPart(child, ["data-testid", "data-test", "itemtype", "data-type"]) || ""}`;
        if (!bySig.has(sig)) bySig.set(sig, []);
        bySig.get(sig).push(child);
      }
      for (const [sig, kids] of bySig) {
        if (kids.length < 3) continue;
        const items = kids.filter((k) => visible(k) && ((k.textContent || "").trim().length > 1 || k.querySelector("img")));
        if (items.length < 3) continue;
        cands.push({ container: parent, sig, items });
      }
    }
    for (const c of cands) {
      const sample = c.items.slice(0, 8);
      let leaves = 0;
      let text = 0;
      let media = 0;
      for (const it of sample) {
        const n = Math.min(10, it.querySelectorAll("a[href], img, h1, h2, h3, h4, h5, h6, time, p, span, strong, b").length + 1);
        leaves += n;
        text += Math.min(400, (it.textContent || "").replace(/\s+/g, " ").trim().length);
        if (it.querySelector("img, picture")) media++;
      }
      leaves /= sample.length;
      text /= sample.length;
      const r = c.container.getBoundingClientRect();
      const inChrome = Boolean(c.container.closest("nav, footer, header, [role=navigation], [role=contentinfo], aside")) || CHROME_RE.test(`${c.container.id} ${typeof c.container.className === "string" ? c.container.className : ""}`);
      c.inChrome = inChrome;
      c.score = Math.pow(c.items.length, 0.55) * (1 + leaves) * Math.log(12 + text) * (1 + media / sample.length) * (inChrome ? 0.35 : 1) * (r.width * r.height > 20000 ? 1 : 0.6);
    }
    cands.sort((a, b) => b.score - a.score);
    const kept = [];
    for (const c of cands) {
      if (kept.length >= 8) break;
      if (kept.some((k) => k.items.some((it) => it.contains(c.container)))) continue;
      if (kept.some((k) => k.container === c.container)) continue;
      // A wrapper whose only children are the items of a group we already have is the same group.
      if (kept.some((k) => c.items.length === k.items.length && c.items.every((it, i) => it.contains(k.items[i]) || k.items[i].contains(it)))) continue;
      kept.push(c);
    }
    return kept;
  };

  // ---------------------------------------------------------- the rest of the page
  const landmarks = (root) => {
    const out = [];
    const sel = "header, nav, main, aside, footer, [role=banner], [role=navigation], [role=main], [role=complementary], [role=contentinfo], [role=search], section, article, form";
    for (const el of root.querySelectorAll(sel)) {
      if (out.length >= 30 || skipEl(el) || !visible(el)) continue;
      const tag = el.localName;
      const role = el.getAttribute("role");
      if ((tag === "section" || tag === "article") && el.parentElement?.closest("section, article")) continue;
      if (tag === "form" && !role) continue;
      const r = el.getBoundingClientRect();
      if (r.width * r.height < 400) continue;
      const heading = el.querySelector("h1, h2, h3, [role=heading]");
      const kind = { banner: "header", navigation: "nav", main: "main", complementary: "aside", contentinfo: "footer", search: "search" }[role] || tag;
      out.push({
        region: kind,
        selector: uniqueSelector(el),
        heading: heading ? norm(heading.textContent, 70) : "",
        label: norm(el.getAttribute("aria-label") || "", 50),
        size: `${Math.round(r.width)}×${Math.round(r.height)}`,
        links: el.querySelectorAll("a[href]").length
      });
    }
    return out;
  };

  const headings = (root) => [...root.querySelectorAll("h1, h2, h3, h4")]
    .filter((el) => !skipEl(el) && visible(el) && norm(el.textContent))
    .slice(0, 60)
    .map((el) => ({ level: Number(el.localName[1]), text: norm(el.textContent, 100), selector: uniqueSelector(el) }));

  const tables = (root) => [...root.querySelectorAll("table")].filter((t) => !skipEl(t) && visible(t) && t.rows.length >= 2).slice(0, 8).map((t) => {
    const sel = uniqueSelector(t);
    const headRow = t.tHead?.rows[0] || ([...t.rows].find((r) => r.querySelector("th")) || null);
    const cols = headRow ? [...headRow.cells].map((c) => norm(c.textContent, 40)) : [];
    const body = [...t.rows].filter((r) => r !== headRow && r.parentElement?.localName !== "thead");
    return {
      selector: sel,
      caption: norm(t.caption?.textContent || t.getAttribute("aria-label") || "", 80),
      columns: cols,
      rows: body.length,
      rowSelector: `${sel} ${t.tBodies.length ? "tbody " : ""}tr`,
      cellSelector: "td:nth-child(N)",
      firstRow: body[0] ? [...body[0].cells].map((c) => norm(c.textContent, 50)) : []
    };
  });

  const labelFor = (input) => {
    if (input.id) {
      const l = document.querySelector(`label[for=${quote(input.id)}]`);
      if (l) return norm(l.textContent, 50);
    }
    const wrap = input.closest("label");
    if (wrap) return norm(wrap.textContent, 50);
    return norm(input.getAttribute("aria-label") || input.getAttribute("placeholder") || "", 50);
  };
  const forms = (root) => {
    const list = [...root.querySelectorAll("form")].filter((f) => !skipEl(f) && visible(f));
    const loose = [...root.querySelectorAll("input[type=search], input[name=q], input[name=query], input[name=search]")].filter((i) => !i.form && visible(i));
    const out = list.slice(0, 8).map((f) => ({
      selector: uniqueSelector(f),
      action: f.getAttribute("action") ? f.action : "",
      method: (f.getAttribute("method") || "get").toUpperCase(),
      fields: [...f.elements].filter((e) => e.name || e.id).filter((e) => e.type !== "hidden" || e.name).slice(0, 20).map((e) => ({
        selector: e.name ? `[name=${quote(e.name)}]` : `#${ident(e.id)}`,
        type: e.localName === "input" ? e.type : e.localName,
        name: e.name || "",
        label: e.type === "hidden" ? "(hidden)" : labelFor(e),
        required: e.required || undefined
      }))
    }));
    for (const i of loose.slice(0, 3)) out.push({ selector: uniqueSelector(i), action: "", method: "", fields: [{ selector: i.name ? `[name=${quote(i.name)}]` : uniqueSelector(i), type: i.type, name: i.name || "", label: labelFor(i) }] });
    return out;
  };

  const pagination = (root) => {
    const out = [];
    const add = (kind, el, text = "") => {
      if (out.length >= 8 || out.some((o) => o._el === el)) return;
      out.push({ kind, text: norm(text || el.textContent || el.getAttribute("aria-label") || "", 40), selector: uniqueSelector(el), href: el.href || el.getAttribute("href") || "", _el: el });
    };
    const relNext = document.querySelector("link[rel=next]");
    if (relNext) out.push({ kind: "next page (link rel=next in <head>)", text: "", selector: "link[rel=next]", href: relNext.href });
    for (const a of root.querySelectorAll("a[rel~=next]")) add("next page", a);
    for (const el of root.querySelectorAll("a, button, [role=button]")) {
      if (skipEl(el) || isOurs(el) || !visible(el)) continue;
      const t = norm(el.textContent || el.getAttribute("aria-label") || "", 40);
      const aria = el.getAttribute("aria-label") || "";
      if (/^(next|next page|older( posts)?|›|»|→|>)$/i.test(t) || /^next( page)?$/i.test(aria)) add("next page", el, t || aria);
      else if (/^(load|show|view|see) more\b|^more results$/i.test(t)) add("load more button", el, t);
    }
    const nav = root.querySelector("nav[aria-label*=pagination i], .pagination, [class*=pagination], [class*=pager], ul.pages");
    if (nav && !skipEl(nav)) add("page numbers", nav, `${nav.querySelectorAll("a").length} links`);
    return out;
  };

  const builtInData = () => {
    const jsonLd = [];
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const data = JSON.parse(s.textContent);
        const nodes = Array.isArray(data) ? data : data["@graph"] ? data["@graph"] : [data];
        for (const n of nodes.slice(0, 6)) {
          const type = [].concat(n["@type"] || "Thing").join(", ");
          const text = JSON.stringify(n);
          jsonLd.push({ type, keys: Object.keys(n).filter((k) => !k.startsWith("@")).slice(0, 20), sample: text.length > 900 ? `${text.slice(0, 900)}…` : text });
        }
      } catch {
        jsonLd.push({ type: "(invalid JSON)", keys: [], sample: "" });
      }
    }
    const scripts = [];
    const next = document.getElementById("__NEXT_DATA__");
    if (next) {
      let keys = [];
      try {
        keys = Object.keys(JSON.parse(next.textContent)?.props?.pageProps || {}).slice(0, 15);
      } catch {
        keys = [];
      }
      scripts.push({ selector: "script#__NEXT_DATA__", what: "Next.js page data (JSON). Read props.pageProps", keys, size: next.textContent.length });
    }
    for (const s of document.querySelectorAll('script[type="application/json"]')) {
      if (s === next || scripts.length >= 8) continue;
      const sel = s.id ? `script#${ident(s.id)}` : s.getAttribute("data-target") ? `script[data-target=${quote(s.getAttribute("data-target"))}]` : 'script[type="application/json"]';
      scripts.push({ selector: sel, what: "Inline JSON", keys: (() => {
        try {
          const d = JSON.parse(s.textContent);
          return d && typeof d === "object" ? Object.keys(d).slice(0, 12) : [];
        } catch {
          return [];
        }
      })(), size: s.textContent.length });
    }
    for (const s of document.querySelectorAll("script:not([src])")) {
      if (scripts.length >= 10) break;
      const m = /window\.(__[A-Z_]+__|__INITIAL_STATE__|__APOLLO_STATE__|__PRELOADED_STATE__|ytInitialData|__NUXT__)\s*=/.exec(s.textContent.slice(0, 4000));
      if (m) scripts.push({ selector: "inline <script>", what: `Sets window.${m[1]} (page state; read it from the page's own context)`, keys: [], size: s.textContent.length });
    }
    const apis = [];
    const seen = new Set();
    for (const e of performance.getEntriesByType("resource")) {
      if (!["fetch", "xmlhttprequest"].includes(e.initiatorType)) continue;
      let u;
      try {
        u = new URL(e.name);
      } catch {
        continue;
      }
      if (/google-analytics|googletagmanager|doubleclick|facebook|hotjar|segment|sentry|newrelic|clarity|datadog|analytics|pixel|beacon|telemetry|collect/i.test(u.host + u.pathname)) continue;
      const key = `${u.host}${u.pathname}`;
      if (seen.has(key)) continue;
      seen.add(key);
      apis.push({ url: `${u.origin}${u.pathname}${u.search ? "?…" : ""}`, query: [...u.searchParams.keys()].slice(0, 10), sameSite: u.host === location.host || u.host.endsWith(`.${location.host.split(".").slice(-2).join(".")}`) });
      if (apis.length >= 15) break;
    }
    const tech = [];
    const gen = document.querySelector("meta[name=generator]")?.content;
    if (gen) tech.push(gen);
    if (next || document.querySelector("#__next")) tech.push("Next.js (React)");
    if (document.querySelector("#__nuxt, #__NUXT_DATA__")) tech.push("Nuxt (Vue)");
    if (document.querySelector("[data-reactroot], #root > *, #app > *") && !tech.length) tech.push("Client-rendered app (React/Vue-style root)");
    if (document.querySelector("[ng-version]")) tech.push("Angular");
    if (document.querySelector("[data-svelte-h], [class*=svelte-]")) tech.push("Svelte");
    if (document.querySelector('link[href*="cdn.shopify.com"], script[src*="cdn.shopify.com"]')) tech.push("Shopify");
    if (document.querySelector('link[href*="wp-content"], script[src*="wp-content"]')) tech.push("WordPress");
    const micro = [...new Set([...document.querySelectorAll("[itemtype]")].map((e) => e.getAttribute("itemtype").replace(/^https?:\/\/schema\.org\//, "")))].slice(0, 10);
    return { jsonLd, scripts, apis, tech: [...new Set(tech)], microdata: micro };
  };

  const pageKind = (bp) => {
    const types = bp.data.jsonLd.map((j) => j.type).join(" ");
    const g = bp.groups[0];
    if (/\bProduct\b/.test(types) && !(g && g.count > 6 && g.fields.some((f) => f.type === "price"))) return "Product page";
    if (/Recipe/.test(types)) return "Recipe";
    if (/JobPosting/.test(types)) return "Job posting";
    if (/Event\b/.test(types) && !g) return "Event page";
    if (/(News)?Article|BlogPosting|Report/.test(types)) return "Article";
    if (/SearchResultsPage/.test(types) || /[?&](q|query|search|s|k)=/.test(location.search)) return "Search results";
    if (g && g.region !== "navigation" && g.fields.some((f) => f.type === "price") && g.count >= 3) return "Product listing";
    if (/ItemList|CollectionPage/.test(types) || (g && g.count >= 6 && g.region !== "navigation")) return "List / feed";
    const og = document.querySelector('meta[property="og:type"]')?.content;
    if (og) return `og:type ${og}`;
    return "Page";
  };

  // ---------------------------------------------------------- reading values
  const TYPES = ["text", "title", "price", "date", "rating", "count", "number", "percent", "duration", "link", "image", "image-alt", "description", "label", "name", "email", "phone", "fixed text", "html"];
  const COLORS = ["#8b5cf6", "#f97316", "#22c55e", "#ec4899", "#0ea5e9", "#eab308", "#14b8a6", "#ef4444"];
  const queryAll = (sel) => {
    try {
      return [...document.querySelectorAll(sel)].filter((e) => !isOurs(e));
    } catch {
      return [];
    }
  };
  const findIn = (item, sel) => {
    if (!item) return null;
    if (sel === ":scope") return item;
    try {
      return item.querySelector(sel);
    } catch {
      return null;
    }
  };
  const readVal = (el, read) => {
    if (!el) return "";
    if (read === "text") return norm(el.textContent, 400);
    if (read === "href") return el.href || el.getAttribute("href") || "";
    if (read === "src") return el.currentSrc || el.src || el.getAttribute("src") || "";
    if (read === "html") return norm(el.innerHTML, 400);
    return el.getAttribute(read) ?? "";
  };
  const readsFor = (el) => {
    const out = [];
    if (el.localName === "img") out.push("src", "alt");
    if (el.localName === "a" && el.getAttribute("href")) out.push("href");
    out.push("text");
    for (const a of el.attributes) {
      if (["class", "style"].includes(a.name) || a.name.startsWith("on") || a.value.length > 300) continue;
      out.push(a.name);
    }
    out.push("html");
    return [...new Set(out)];
  };
  const defaultRead = (el) => {
    const tag = el.localName;
    if (tag === "img") return "src";
    if (tag === "meta") return "content";
    if ((el.textContent || "").trim()) return "text";
    if (el.getAttribute("aria-label")) return "aria-label";
    if (el.getAttribute("title")) return "title";
    if (tag === "a") return "href";
    return "text";
  };
  const fieldName = (el, read, type, taken) => {
    const ip = el?.getAttribute?.("itemprop") || "";
    let base = /^[a-z][\w-]{1,30}$/i.test(ip) && read !== "href" ? ip : "";
    const hint = el ? hintOf(el) : "";
    if (!base && hint && !["meta", "link", "url", "label"].includes(hint)) base = hint;
    if (read === "href") base = base && !/image|thumb|photo/.test(base) ? `${base}Url` : "link";
    else if (type === "image") base = base && /image|thumb|photo|avatar/.test(base) ? base : "image";
    else if (type === "image-alt") base = "imageAlt";
    else if (type === "fixed text" && !base) base = "fixedText";
    else if (!base) {
      base = { title: "title", price: "price", date: "date", rating: "rating", count: "count", duration: "duration", email: "email", phone: "phone", percent: "discount", description: "description", label: "label", name: "name", number: "number", html: "html" }[type]
        || (!["text", "html"].includes(read) ? read.replace(/^(data|aria)-/, "") : "text");
    }
    base = camel(base);
    let name = base;
    for (let i = 2; taken.has(name); i++) name = `${base}${i}`;
    return name;
  };

  // ---------------------------------------------------------- similar items
  const sigOf = (e) => `${e.localName}${classParts(e)[0] || attrPart(e, ["data-testid", "data-test", "itemtype", "data-type"]) || ""}`;
  const nested = (list) => list.some((x, i) => list.some((y, j) => i !== j && x.contains(y)));
  const itemPartOf = (a, items) => {
    const tag = a.localName;
    const common = classParts(a).filter((p) => items.every((it) => it.matches(`${tag}${p}`)));
    if (common.length) return { part: `${tag}${common.slice(0, 2).join("")}`, classed: true };
    const at = attrPart(a, ["data-testid", "data-test", "itemtype", "data-type", "role"]);
    if (at && items.every((it) => it.matches(`${tag}${at}`))) return { part: `${tag}${at}`, classed: true };
    return { part: tag, classed: false };
  };
  // Every way to see `el` as one field of a repeating item, smallest item first.
  const levelsFor = (el) => {
    const levels = [];
    const push = (a, itemSel, depth, how) => {
      if (levels.some((l) => l.itemSel === itemSel)) return;
      const items = queryAll(itemSel);
      if (items.length < 2 || !items.includes(a) || nested(items.slice(0, 60))) return;
      const rel = relSelector(a, el);
      const hits = items.filter((it) => findIn(it, rel)).length;
      if (hits < Math.max(2, Math.ceil(items.length * 0.5))) return;
      levels.push({ depth, item: a, itemSel, count: items.length, how });
    };
    for (let a = el, depth = 0; a && a !== document.body && a !== document.documentElement && depth < 14; a = a.parentElement, depth++) {
      const p = a.parentElement;
      if (!p || skipEl(a)) continue;
      const sig = sigOf(a);
      const sibs = [...p.children].filter((c) => !skipEl(c) && sigOf(c) === sig);
      const { part, classed } = itemPartOf(a, sibs.length >= 2 ? sibs : [a]);
      if (sibs.length >= 2) push(a, `${uniqueSelector(p)} > ${part}`, depth, "siblings");
      if (classed) push(a, part, depth, "page");
    }
    return levels;
  };
  // The item should hold the clicked thing (not be it), so prefer levels above it. Among
  // those, most items wins; on a tie, the bigger item (it holds more fields).
  const bestLevel = (levels) => {
    const pool = levels.some((l) => l.depth >= 1 && l.count >= 3) ? levels.filter((l) => l.depth >= 1 && l.count >= 3) : levels;
    let best = null;
    for (const l of pool) {
      if (!best || l.count > best.count || (l.count === best.count && (l.depth > best.depth || (l.depth === best.depth && l.itemSel.length < best.itemSel.length)))) best = l;
    }
    return Math.max(0, levels.indexOf(best));
  };

  // Fields found automatically inside a set's items.
  const discover = (items, prefs) => {
    const sample = items.slice(0, 12);
    const map = new Map();
    let order = 0;
    for (const it of sample) {
      const seen = new Set();
      for (const leaf of leavesOf(it, { dataAttrs: prefs.dataAttrs, hidden: prefs.hidden })) {
        const sel = relSelector(it, leaf.el);
        const key = `${sel}@${leaf.attr}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!map.has(key)) map.set(key, { sel, read: leaf.attr, el: leaf.el, values: [], tags: [], hint: hintOf(leaf.el), order: order++, hits: 0 });
        const f = map.get(key);
        f.hits++;
        if (f.values.length < 12) f.values.push(leaf.value);
        if (!f.tags.includes(leaf.el.localName)) f.tags.push(leaf.el.localName);
      }
    }
    const need = Math.max(2, Math.ceil(sample.length * (prefs.presence / 100)));
    const sigs = new Set();
    return [...map.values()].filter((f) => f.hits >= Math.min(need, sample.length)).sort((a, b) => a.order - b.order).filter((f) => {
      const s = `${f.read === "text" ? "t" : f.read}|${f.values.join("\u0001")}`;
      if (sigs.has(s)) return false;
      sigs.add(s);
      return true;
    }).slice(0, 40);
  };

  const cleanHtml = (el, max = 2500) => {
    if (!el) return "";
    const c = el.cloneNode(true);
    c.querySelectorAll("script, style, noscript, template, simpl-tool-ui").forEach((x) => x.remove());
    c.querySelectorAll("svg").forEach((x) => {
      x.innerHTML = "";
    });
    for (const x of [c, ...c.querySelectorAll("*")]) {
      for (const a of [...x.attributes]) {
        if (a.name.startsWith("on") || a.name === "style" || a.name.startsWith("data-simpl")) x.removeAttribute(a.name);
        else if (a.value.startsWith("data:")) x.setAttribute(a.name, "data:…");
        else if (a.value.length > 140) x.setAttribute(a.name, `${a.value.slice(0, 140)}…`);
      }
    }
    const html = c.outerHTML.replace(/<!--[\s\S]*?-->/g, "").replace(/>\s+</g, "><").replace(/\s{2,}/g, " ").replace(/></g, ">\n<");
    return html.length > max ? `${html.slice(0, max)}\n<!-- …cut, ${html.length.toLocaleString()} chars in all -->` : html;
  };

  const ident2 = (name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));
  const readCode = (target, read, optional) => {
    const o = optional ? "?" : "";
    if (read === "text") return `${target}${o}.textContent.trim()`;
    if (read === "href") return `${target}${o}.href`;
    if (read === "src") return `(${target}${o}.currentSrc || ${target}${o}.src)`;
    if (read === "html") return `${target}${o}.innerHTML`;
    return `${target}${o}.getAttribute(${JSON.stringify(read)})`;
  };
  const codeFor = (col) => {
    const lines = col.fields.map((f) => {
      const t = f.selector === ":scope" ? "el" : `el.querySelector(${JSON.stringify(f.selector)})`;
      return `  ${ident2(f.name)}: ${readCode(t, f.read, f.selector !== ":scope")},`;
    });
    return `// ${col.name}: ${col.count} on this page\n[...document.querySelectorAll(${JSON.stringify(col.item)})].map((el) => ({\n${lines.join("\n")}\n}))`;
  };
  const codeAll = (bp) => {
    const parts = bp.collections.map((c) => `  ${ident2(camel(c.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()) || "items")}: ${codeFor(c).split("\n").slice(1).join("\n  ")},`);
    for (const v of bp.values) parts.push(`  ${ident2(v.name)}: ${readCode(`document.querySelector(${JSON.stringify(v.selector)})`, v.read, true)},`);
    return `// Paste into the page's DevTools console, or use in a content script\n({\n${parts.join("\n")}\n})`;
  };

  // ---------------------------------------------------------- output
  const cell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
  const code = (s) => (s ? `\`${String(s).replace(/`/g, "'")}\`` : "");
  const toJSON = (bp) => JSON.stringify(bp, null, 2);
  const csvCell = (v) => (/[",\n\r]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));
  const toCSV = (rows) => {
    if (!rows?.length) return "";
    const keys = Object.keys(rows[0]);
    return `${[keys.map(csvCell).join(","), ...rows.map((r) => keys.map((k) => csvCell(r[k])).join(","))].join("\r\n")}\r\n`;
  };
  const toMarkdown = (bp) => {
    const L = [];
    const p = bp.page;
    L.push(`# Page blueprint: ${p.title || p.url}`, "");
    L.push(`- URL: ${p.url}`);
    L.push(`- Looks like: ${p.kind}${bp.data?.tech?.length ? ` · Built with: ${bp.data.tech.join(", ")}` : ""}`);
    L.push(`- Viewport ${p.viewport}, page height ${p.scrollHeight}px${p.lang ? `, lang ${p.lang}` : ""}`);
    if (p.description) L.push(`- Description: ${p.description}`);
    L.push("");
    if (bp.goal) L.push("## What I want to build", "", bp.goal, "");
    L.push(`> Made by Simpl's Page blueprint. ${bp.picked ? "I picked these elements by hand on the page." : "These were found automatically."} Selectors were checked against the live page. "Selector inside item" is relative to one item: use \`item.querySelector(selector)\`; \`:scope\` means the item itself. "Read" is what to take: \`text\` = textContent, \`html\` = innerHTML, anything else is that attribute. Auto-generated class names were left out on purpose because they change between builds.`, "");
    if (bp.collections.length) L.push("## Repeating items", "");
    for (const c of bp.collections) {
      L.push(`### ${c.name}: ${c.count} on the page`, "");
      L.push(`- Each item: ${code(c.item)}`, "");
      if (c.fields.length) {
        L.push("| Field | Type | Selector inside item | Read | Examples |", "| --- | --- | --- | --- | --- |");
        for (const f of c.fields) L.push(`| ${cell(f.name)} | ${f.type} | ${cell(code(f.selector))} | ${f.read} | ${cell(f.examples.map((e) => `"${e}"`).join(", "))} |`);
        L.push("");
      }
      if (c.extract) L.push("```js", c.extract, "```", "");
      if (c.itemHtml) L.push("HTML of the first item:", "", "```html", c.itemHtml, "```", "");
      if (c.rows?.length) L.push(`Data (${c.rows.length} of ${c.count} rows):`, "", "```json", JSON.stringify(c.rows, null, 1), "```", "");
    }
    if (bp.values.length) {
      L.push("## Single values", "", "| Name | Type | Selector | Read | Value now |", "| --- | --- | --- | --- | --- |");
      for (const v of bp.values) L.push(`| ${cell(v.name)} | ${v.type} | ${cell(code(v.selector))} | ${v.read} | ${cell(norm(v.value, 120))} |`);
      L.push("");
    }
    if (bp.extractAll && (bp.collections.length + bp.values.length > 1)) L.push("## Everything at once", "", "```js", bp.extractAll, "```", "");
    if (bp.tables?.length) {
      L.push("## Tables", "");
      for (const t of bp.tables) {
        L.push(`- ${code(t.selector)}${t.caption ? ` "${t.caption}"` : ""}: ${t.rows} rows. Rows: ${code(t.rowSelector)}, cells: ${code(t.cellSelector)}`);
        if (t.columns.length) L.push(`  - Columns: ${t.columns.map((c, i) => `${i + 1}. ${c || "(blank)"}`).join(" · ")}`);
        if (t.firstRow.length) L.push(`  - First row: ${t.firstRow.map((c) => `"${c}"`).join(", ")}`);
      }
      L.push("");
    }
    if (bp.pagination) {
      L.push("## Pagination and loading more", "");
      if (bp.pagination.length) for (const x of bp.pagination) L.push(`- ${x.kind}: ${code(x.selector)}${x.text ? ` "${x.text}"` : ""}${x.href ? ` → ${x.href}` : ""}`);
      else L.push(`- No next-page link or load-more button found.${p.scrollHeight > p.innerHeight * 3 ? " The page is long, so it may load more as you scroll." : ""}`);
      L.push("");
    }
    const d = bp.data;
    if (d) {
      L.push("## Data already in the page (often easier than scraping HTML)", "");
      if (!d.jsonLd.length && !d.scripts.length && !d.apis.length && !d.microdata.length) L.push("- None found.");
      for (const j of d.jsonLd) {
        L.push(`- JSON-LD ${code(j.type)} in ${code('script[type="application/ld+json"]')}. Keys: ${j.keys.join(", ")}`);
        if (j.sample) L.push(`  - Sample: ${code(j.sample)}`);
      }
      if (d.microdata.length) L.push(`- Microdata (itemprop attributes): ${d.microdata.join(", ")}`);
      for (const s of d.scripts) L.push(`- ${s.what}: ${code(s.selector)}${s.keys.length ? `. Keys: ${s.keys.join(", ")}` : ""} (${s.size.toLocaleString()} chars)`);
      if (d.apis.length) {
        L.push("- API calls the page made (fetch/XHR), which may return the same data as JSON:");
        for (const a of d.apis) L.push(`  - ${a.url}${a.query.length ? ` (params: ${a.query.join(", ")})` : ""}${a.sameSite ? "" : " (other site)"}`);
      }
      L.push("");
    }
    if (bp.layout) {
      L.push("## Layout", "");
      if (bp.layout.length) {
        L.push("| Region | Selector | Heading or label | Size | Links |", "| --- | --- | --- | --- | --- |");
        for (const r of bp.layout) L.push(`| ${r.region} | ${cell(code(r.selector))} | ${cell(r.heading || r.label)} | ${r.size} | ${r.links} |`);
      } else L.push("No landmark elements (header, nav, main, footer, section): the page is plain divs.");
      L.push("");
    }
    if (bp.headings?.length) {
      L.push("## Headings", "");
      for (const x of bp.headings) L.push(`${"  ".repeat(x.level - 1)}- h${x.level} ${x.text} ${code(x.selector)}`);
      L.push("");
    }
    if (bp.forms?.length) {
      L.push("## Forms and inputs", "");
      for (const f of bp.forms) {
        L.push(`- ${code(f.selector)}${f.method ? ` ${f.method}` : ""}${f.action ? ` → ${f.action}` : ""}`);
        for (const x of f.fields) L.push(`  - ${code(x.selector)} ${x.type}${x.label ? ` "${x.label}"` : ""}${x.required ? " (required)" : ""}`);
      }
      L.push("");
    }
    return `${L.join("\n").replace(/\n{3,}/g, "\n\n")}\n`;
  };

  // ---------------------------------------------------------- panel
  const PREFS_KEY = "simpl_blueprint_prefs";
  const DEFAULT_PREFS = {
    goal: "", examples: 3, rows: 20, presence: 40, hidden: false, dataAttrs: false,
    inc: { code: true, html: true, rows: true, layout: true, headings: false, tables: true, forms: true, pagination: true, data: true }
  };
  const ICON = '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 9v12M13 13h5M13 17h3"/></svg>';

  const start = async () => {
    let prefs = structuredClone(DEFAULT_PREFS);
    try {
      const saved = (await chrome.storage.local.get(PREFS_KEY))[PREFS_KEY];
      if (saved) prefs = { ...prefs, ...saved, inc: { ...prefs.inc, ...(saved.inc || {}) } };
    } catch {
      // keep defaults
    }
    const savePrefs = () => {
      try {
        chrome.storage.local.set({ [PREFS_KEY]: prefs });
      } catch {
        // ignore
      }
    };

    const sets = [];
    const singles = [];
    let nextId = 1;
    let tab = "build";
    let outView = "markdown";
    let csvSet = 0;
    let picking = true;
    let suggestions = null;

    const ui = panel({
      tool: "blueprint",
      title: "Page blueprint",
      subtitle: "Click what you want to scrape",
      iconSvg: ICON,
      width: 460,
      css: `
        .tabs { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px; }
        .tools { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
        .help { font-size: 12px; color: var(--muted); background: var(--surface-2); border-radius: 12px; padding: 10px 12px; line-height: 1.5; }
        .help b { color: var(--ink-2); }
        .sugg { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; margin: 8px 0; font-size: 11.5px; color: var(--muted); }
        .sugg button { min-height: 26px; font-size: 11.5px; padding: 0 9px; }
        .set { border: 1px solid var(--line); border-left: 4px solid var(--c); border-radius: 12px; padding: 8px 9px; margin: 8px 0; }
        .shead { display: flex; align-items: center; gap: 5px; }
        .shead input.nm { font-weight: 650; min-height: 28px; padding: 4px 8px; flex: 1; min-width: 0; }
        .shead button { min-height: 26px; padding: 0 7px; font-size: 11.5px; }
        .shead button.icon { width: 26px; padding: 0; }
        .cnt { font-size: 11.5px; font-weight: 700; color: var(--c); white-space: nowrap; }
        input.sel { font: 11px/1.3 ui-monospace, Menlo, Consolas, monospace; min-height: 24px; padding: 3px 7px; border-radius: 7px; color: var(--muted); }
        .isel { display: flex; align-items: center; gap: 6px; margin: 6px 0 4px; font-size: 11px; color: var(--muted); white-space: nowrap; }
        .f { display: grid; grid-template-columns: minmax(0, 1fr) 92px 84px 24px; gap: 4px; align-items: center; margin-top: 6px; }
        .f input.fn, .f select { min-height: 26px; padding: 2px 6px; font-size: 12px; border-radius: 7px; }
        .f .x { width: 24px; min-height: 24px; padding: 0; border-color: transparent; }
        .f .meta { grid-column: 1 / -1; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 6px; align-items: center; }
        .ex { font-size: 11px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .actions { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 8px; }
        .actions button { min-height: 26px; font-size: 11.5px; padding: 0 9px; }
        .prev { overflow: auto; max-height: 180px; margin-top: 6px; border: 1px solid var(--line); border-radius: 8px; }
        .prev table { border-collapse: collapse; font-size: 11px; min-width: 100%; }
        .prev th, .prev td { border-bottom: 1px solid var(--line); padding: 3px 6px; text-align: left; max-width: 180px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .prev th { position: sticky; top: 0; background: var(--surface-2); }
        details.opts { margin-top: 10px; border-top: 1px solid var(--line); padding-top: 8px; }
        details.opts summary { cursor: pointer; font-weight: 650; color: var(--ink-2); font-size: 12.5px; }
        .og { display: grid; grid-template-columns: 1fr 1fr; gap: 0 10px; }
        .og label.row { margin: 3px 0; font-size: 12px; }
        .sub { font-size: 11px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; margin: 10px 0 2px; }
        .out { width: 100%; min-height: 46vh; font: 11.5px/1.5 ui-monospace, Menlo, Consolas, monospace; white-space: pre; }
        .layer { position: fixed; inset: 0; pointer-events: none; }
        .ib { position: fixed; box-sizing: border-box; border: 1.5px dashed var(--c); border-radius: 6px; }
        .fb { position: fixed; box-sizing: border-box; border: 2px solid var(--c); border-radius: 4px; background: color-mix(in srgb, var(--c) 16%, transparent); }
        .fb span { position: absolute; left: -2px; top: -17px; font: 700 10px/1 Inter, system-ui, sans-serif; color: #fff; background: var(--c); border-radius: 4px; padding: 2px 4px; white-space: nowrap; }
      `,
      onClose: () => cleanup()
    });
    const layer = h("div", { class: "layer" });
    ui.shadow.insertBefore(layer, ui.root);
    const hl = highlighter(ui.shadow, { color: "#8b5cf6" });

    // -------------------------------------------------------- model
    const itemsOf = (set) => queryAll(set.itemSel);
    const valuesOf = (set, f) => itemsOf(set).slice(0, 40).map((it) => readVal(findIn(it, f.sel), f.read));
    const retype = (set, f) => {
      const values = set ? valuesOf(set, f).filter(Boolean) : [readVal(document.querySelector(f.sel), f.read)];
      const el = f.el;
      f.type = typeOf({ attr: f.read, values, tags: el ? [el.localName] : [], hint: el ? hintOf(el) : "" });
    };
    const takenNames = (list) => new Set(list.map((f) => f.name));
    const addField = (set, el, read = defaultRead(el), item = null) => {
      const it = item || itemsOf(set).find((x) => x === el || x.contains(el));
      if (!it) return null;
      const sel = relSelector(it, el);
      if (set.fields.some((f) => f.sel === sel && f.read === read)) return null;
      const f = { sel, read, el, reads: readsFor(el), name: "", type: "text" };
      retype(set, f);
      f.name = fieldName(el, read, f.type, takenNames(set.fields));
      set.fields.push(f);
      // Text inside a link: take the link too.
      const link = el.closest("a[href]");
      if (read === "text" && link && it.contains(link) && !/^(#|javascript:)/i.test(link.getAttribute("href"))) {
        const lsel = relSelector(it, link);
        if (!set.fields.some((x) => x.sel === lsel && x.read === "href")) {
          const lf = { sel: lsel, read: "href", el: link, reads: readsFor(link), name: "", type: "link" };
          // Links that always end in the same word (/stargazers, /reviews) name both fields.
          const words = valuesOf(set, lf).map((v) => {
            try {
              return new URL(v).pathname.split("/").filter(Boolean).pop() || "";
            } catch {
              return "";
            }
          });
          const word = words.length > 1 && words.every((w) => w === words[0]) && /^[a-z][a-z-]{2,20}$/i.test(words[0]) ? camel(words[0].toLowerCase()) : "";
          if (word && ["text", "count", "number", "label"].includes(f.name.replace(/\d+$/, "")) && !takenNames(set.fields).has(word)) f.name = word;
          const taken = takenNames(set.fields);
          lf.name = taken.has(`${f.name}Url`) ? fieldName(null, "href", "link", taken) : `${f.name}Url`;
          set.fields.push(lf);
        }
      }
      return f;
    };
    const addAllFields = (set) => {
      const items = itemsOf(set);
      let added = 0;
      for (const d of discover(items, prefs)) {
        if (set.fields.some((f) => f.sel === d.sel && f.read === d.read)) continue;
        const f = { sel: d.sel, read: d.read, el: d.el, reads: readsFor(d.el), name: "", type: "text" };
        f.type = typeOf({ attr: d.read, values: d.values, tags: d.tags, hint: d.hint });
        f.name = fieldName(d.el, d.read, f.type, takenNames(set.fields));
        set.fields.push(f);
        added++;
      }
      return added;
    };
    const setLabel = (items) => {
      const it = items[0];
      const src = `${typeof it.className === "string" ? it.className : ""} ${it.getAttribute("itemtype") || ""} ${it.getAttribute("data-testid") || ""}`.toLowerCase();
      const word = ITEM_WORDS.find((w) => src.includes(w));
      if (word) return `${word[0].toUpperCase()}${word.slice(1)}s`;
      return { li: "List items", a: "Links", article: "Articles", tr: "Rows", img: "Images" }[it.localName] || "Items";
    };
    const newSet = (levels, level) => {
      const l = levels[level];
      const items = queryAll(l.itemSel);
      const names = new Set(sets.map((s) => s.name));
      let name = setLabel(items);
      for (let i = 2; names.has(name); i++) name = `${setLabel(items)} ${i}`;
      const set = { id: nextId++, name, color: COLORS[(nextId - 2) % COLORS.length], itemSel: l.itemSel, levels, level, fields: [], preview: false };
      sets.push(set);
      return set;
    };
    const changeLevel = (set, dir) => {
      const next = set.level + dir;
      if (next < 0 || next >= set.levels.length) return;
      const l = set.levels[next];
      const items = queryAll(l.itemSel);
      const kept = [];
      for (const f of set.fields) {
        const it = items.find((x) => x === f.el || x.contains(f.el));
        if (!it) continue;
        f.sel = relSelector(it, f.el);
        kept.push(f);
      }
      set.level = next;
      set.itemSel = l.itemSel;
      set.fields = kept;
      for (const f of set.fields) retype(set, f);
    };
    const fieldAt = (el) => {
      for (const set of sets) {
        for (const it of itemsOf(set)) {
          if (it !== el && !it.contains(el)) continue;
          const i = set.fields.findIndex((f) => findIn(it, f.sel) === el);
          if (i >= 0) return { set, i };
        }
      }
      const s = singles.findIndex((f) => f.el === el || document.querySelector(f.sel) === el);
      return s >= 0 ? { set: null, i: s } : null;
    };
    // Icons and empty wrappers aren't useful on their own: take the nearest thing with content.
    const normalizeTarget = (el) => {
      const svg = el.closest("svg");
      if (svg && svg.parentElement) el = svg.parentElement;
      for (let i = 0; i < 3 && el.parentElement && el.parentElement !== document.body; i++) {
        if ((el.textContent || "").trim() || /^(img|video|audio|picture|input|textarea|select|meta|time|data)$/.test(el.localName) || el.getAttribute("aria-label") || el.getAttribute("title")) break;
        el = el.parentElement;
      }
      return el;
    };
    const pick = (el, { single = false } = {}) => {
      const existing = fieldAt(el);
      if (existing) {
        if (existing.set) existing.set.fields.splice(existing.i, 1);
        else singles.splice(existing.i, 1);
        return "Removed";
      }
      if (!single) {
        for (const set of sets) {
          const it = itemsOf(set).find((x) => x === el || x.contains(el));
          if (!it) continue;
          if (it === el) {
            const n = addAllFields(set);
            return `Added ${n} field${n === 1 ? "" : "s"} to ${set.name}`;
          }
          const f = addField(set, el, defaultRead(el), it);
          return f ? `Added ${f.name} to ${set.name}` : "Already picked";
        }
        const levels = levelsFor(el);
        if (levels.length) {
          const set = newSet(levels, bestLevel(levels));
          const it = queryAll(set.itemSel).find((x) => x === el || x.contains(el));
          if (it === el) addAllFields(set);
          else addField(set, el, defaultRead(el), it);
          return `Found ${queryAll(set.itemSel).length} like this`;
        }
      }
      const read = defaultRead(el);
      const f = { sel: uniqueSelector(el), read, el, reads: readsFor(el), name: "", type: "text" };
      retype(null, f);
      f.name = fieldName(el, read, f.type, takenNames(singles));
      singles.push(f);
      return "Added a single value";
    };

    // -------------------------------------------------------- blueprint
    const autoSets = () => {
      if (!suggestions) suggestions = findGroups(document.body).slice(0, 6).map((g) => {
        const { part } = itemPartOf(g.items[0], g.items);
        const scoped = `${uniqueSelector(g.container)} > ${part}`;
        const itemSel = queryAll(part).length === g.items.length ? part : scoped;
        return { itemSel, count: queryAll(itemSel).length, label: setLabel(g.items), inChrome: g.inChrome };
      }).filter((s) => s.count >= 2);
      return suggestions;
    };
    const addSuggestion = (s) => {
      if (sets.some((x) => x.itemSel === s.itemSel)) return null;
      const set = newSet([{ itemSel: s.itemSel, count: s.count, depth: 0, how: "auto" }], 0);
      set.name = sets.filter((x) => x.name.startsWith(s.label)).length > 1 ? `${s.label} ${sets.length}` : s.label;
      addAllFields(set);
      return set;
    };
    const build = () => {
      const picked = sets.length + singles.length > 0;
      let useSets = sets;
      if (!picked) {
        const tmp = [];
        for (const s of autoSets().filter((x) => !x.inChrome).slice(0, 3)) {
          const set = { name: s.label, itemSel: s.itemSel, fields: [] };
          const items = queryAll(s.itemSel);
          for (const d of discover(items, prefs)) {
            const type = typeOf({ attr: d.read, values: d.values, tags: d.tags, hint: d.hint });
            set.fields.push({ sel: d.sel, read: d.read, el: d.el, type, name: fieldName(d.el, d.read, type, takenNames(set.fields)) });
          }
          tmp.push(set);
        }
        useSets = tmp;
      }
      const collections = useSets.map((set) => {
        const items = queryAll(set.itemSel);
        const n = prefs.examples;
        const fields = set.fields.map((f) => ({
          name: f.name, type: f.type, selector: f.sel, read: f.read,
          found: `${items.filter((it) => findIn(it, f.sel)).length}/${items.length}`,
          examples: [...new Set(items.slice(0, 30).map((it) => norm(readVal(findIn(it, f.sel), f.read), 90)).filter(Boolean))].slice(0, n)
        }));
        const col = { name: set.name, count: items.length, item: set.itemSel, fields };
        const region = items[0]?.closest("nav, header, footer, aside, main, [role=main], [role=navigation]");
        col.region = region ? (region.localName === "main" || region.getAttribute("role") === "main" ? "main" : region.localName === "nav" ? "navigation" : region.localName) : "page";
        if (prefs.inc.code && fields.length) col.extract = codeFor(col);
        if (prefs.inc.html) col.itemHtml = cleanHtml(items[0]);
        if (prefs.inc.rows && prefs.rows) col.rows = items.slice(0, prefs.rows === "all" ? items.length : prefs.rows).map((it) => Object.fromEntries(set.fields.map((f) => [f.name, readVal(findIn(it, f.sel), f.read)])));
        return col;
      });
      const values = singles.map((f) => ({ name: f.name, type: f.type, selector: f.sel, read: f.read, value: readVal(document.querySelector(f.sel), f.read) }));
      const bp = {
        page: {
          url: location.href, title: document.title, lang: document.documentElement.lang || "",
          description: norm(document.querySelector('meta[name="description"]')?.content || "", 200),
          viewport: `${innerWidth}×${innerHeight}`, innerHeight, scrollHeight: document.documentElement.scrollHeight, scannedAt: new Date().toISOString()
        },
        goal: prefs.goal.trim(),
        picked,
        collections,
        values
      };
      const inc = prefs.inc;
      const data = builtInData();
      if (inc.data) bp.data = data;
      if (inc.layout) bp.layout = landmarks(document.body);
      if (inc.headings) bp.headings = headings(document.body);
      if (inc.tables) bp.tables = tables(document.body);
      if (inc.forms) bp.forms = forms(document.body);
      if (inc.pagination) bp.pagination = pagination(document.body).map(({ _el, ...rest }) => rest);
      bp.page.kind = pageKind({ data, groups: collections });
      if (inc.code && collections.length + values.length) bp.extractAll = codeAll(bp);
      return bp;
    };

    // -------------------------------------------------------- overlay
    let raf = 0;
    const drawSoon = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(draw);
    };
    const onScreen = (r) => r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && r.width + r.height > 0;
    function draw() {
      layer.textContent = "";
      let boxes = 0;
      const box = (cls, r, color, label) => {
        if (boxes > 600 || !onScreen(r)) return;
        boxes++;
        const b = h("div", { class: cls, style: { left: `${r.left - 2}px`, top: `${r.top - 2}px`, width: `${r.width + 4}px`, height: `${r.height + 4}px` } });
        b.style.setProperty("--c", color);
        if (label) b.append(h("span", { text: label }));
        layer.append(b);
      };
      for (const set of sets) {
        const items = itemsOf(set);
        items.forEach((it, idx) => {
          const r = it.getBoundingClientRect();
          if (!onScreen(r)) return;
          box("ib", r, set.color);
          const byEl = new Map();
          for (const f of set.fields) {
            const el = findIn(it, f.sel);
            if (el && el !== it) byEl.set(el, [...(byEl.get(el) || []), f.name]);
          }
          for (const [el, names] of byEl) box("fb", el.getBoundingClientRect(), set.color, idx === 0 || boxes < 40 ? names.join(" + ") : "");
        });
      }
      for (const f of singles) {
        const el = document.querySelector(f.sel);
        if (el) box("fb", el.getBoundingClientRect(), "#0ea5e9", f.name);
      }
    }

    // -------------------------------------------------------- UI
    const seg = h("div", { class: "seg" });
    const tabBtns = [["build", "Build"], ["output", "Output"]].map(([k, label]) => {
      const b = h("button", { type: "button", text: label, "data-tab": k });
      b.addEventListener("click", () => {
        tab = k;
        render();
      });
      seg.append(b);
      return b;
    });
    const pickBtn = h("button", { type: "button", "data-act": "pick" });
    const content = h("div");
    ui.body.append(h("div", { class: "tabs" }, seg, pickBtn), content);
    const stats = h("span", { class: "grow small muted" });
    const dlBtn = h("button", { type: "button", html: `${icon("download")} Save`, title: "Download the blueprint" });
    const jsonBtn = h("button", { type: "button", html: `${icon("copy")} JSON` });
    const copyBtn = h("button", { type: "button", class: "primary", html: `${icon("sparkle")} Copy for AI` });
    ui.foot.hidden = false;
    ui.foot.append(stats, dlBtn, jsonBtn, copyBtn);

    const select = (options, value, onChange, attrs = {}) => {
      const s = h("select", attrs);
      for (const o of options) {
        const [v, label] = Array.isArray(o) ? o : [o, o];
        s.append(h("option", { value: String(v), text: label, selected: String(v) === String(value) }));
      }
      s.addEventListener("change", () => onChange(s.value));
      return s;
    };
    const check = (label, get, set) => {
      const b = h("input", { type: "checkbox", checked: get() });
      b.addEventListener("change", () => {
        set(b.checked);
        savePrefs();
      });
      return h("label", { class: "row" }, b, label);
    };

    const fieldRow = (set, f, list) => {
      const nameIn = h("input", { type: "text", class: "fn", value: f.name, "aria-label": "Field name" });
      nameIn.addEventListener("change", () => {
        f.name = nameIn.value.trim().replace(/\s+/g, "_") || f.name;
        nameIn.value = f.name;
        drawSoon();
      });
      const typeSel = select(TYPES, f.type, (v) => {
        f.type = v;
      }, { "aria-label": "Type" });
      const reads = f.reads || [f.read];
      const readSel = select(reads.includes(f.read) ? reads : [f.read, ...reads], f.read, (v) => {
        f.read = v;
        retype(set, f);
        render();
      }, { "aria-label": "What to read" });
      const x = h("button", { type: "button", class: "x", title: "Remove", html: icon("close", 13) });
      x.addEventListener("click", () => {
        list.splice(list.indexOf(f), 1);
        render();
      });
      const selIn = h("input", { type: "text", class: "sel", value: f.sel, title: "Selector (edit to change)", spellcheck: "false" });
      selIn.addEventListener("change", () => {
        f.sel = selIn.value.trim() || f.sel;
        const el = set ? findIn(itemsOf(set)[0], f.sel) : document.querySelector(f.sel);
        if (el) {
          f.el = el;
          f.reads = readsFor(el);
        }
        retype(set, f);
        render();
      });
      const first = set ? valuesOf(set, f).find(Boolean) : readVal(document.querySelector(f.sel), f.read);
      return h("div", { class: "f", "data-field": f.name }, nameIn, typeSel, readSel, x,
        h("div", { class: "meta" }, selIn, h("span", { class: "ex", text: first ? `“${norm(first, 80)}”` : "(empty)", title: first || "" })));
    };

    const setCard = (set) => {
      const items = itemsOf(set);
      const card = h("div", { class: "set", "data-set": set.id });
      card.style.setProperty("--c", set.color);
      const nm = h("input", { type: "text", class: "nm", value: set.name, "aria-label": "Name" });
      nm.addEventListener("change", () => {
        set.name = nm.value.trim() || set.name;
      });
      const smaller = h("button", { type: "button", class: "icon", title: "Smaller items", html: icon("minus", 13), disabled: set.level <= 0 });
      const bigger = h("button", { type: "button", class: "icon", title: "Bigger items", html: icon("plus", 13), disabled: set.level >= set.levels.length - 1 });
      smaller.addEventListener("click", () => {
        changeLevel(set, -1);
        render();
      });
      bigger.addEventListener("click", () => {
        changeLevel(set, 1);
        render();
      });
      const del = h("button", { type: "button", class: "icon", title: "Remove this set", html: icon("trash", 13) });
      del.addEventListener("click", () => {
        sets.splice(sets.indexOf(set), 1);
        render();
      });
      card.append(h("div", { class: "shead" }, nm, h("span", { class: "cnt", text: `${items.length} found` }), smaller, bigger, del));
      const itemIn = h("input", { type: "text", class: "sel", value: set.itemSel, spellcheck: "false", title: "Selector for each item (edit to change)" });
      itemIn.addEventListener("change", () => {
        const v = itemIn.value.trim();
        if (v && queryAll(v).length) {
          set.itemSel = v;
          set.levels = [...set.levels, { itemSel: v, count: queryAll(v).length, depth: 99, how: "custom" }];
          set.level = set.levels.length - 1;
          for (const f of set.fields) retype(set, f);
        } else toast("That selector finds nothing on this page");
        render();
      });
      card.append(h("div", { class: "isel" }, h("span", { text: "Each item" }), itemIn));
      for (const f of set.fields) card.append(fieldRow(set, f, set.fields));
      if (!set.fields.length) card.append(h("div", { class: "ex", text: "Click inside one of the outlined items to add fields." }));
      const all = h("button", { type: "button", html: `${icon("sparkle", 13)} Find all fields` });
      all.addEventListener("click", () => {
        const n = addAllFields(set);
        toast(n ? `Added ${n} field${n === 1 ? "" : "s"}` : "No more fields found");
        render();
      });
      const prevBtn = h("button", { type: "button", class: set.preview ? "on" : "", text: "Preview data" });
      prevBtn.addEventListener("click", () => {
        set.preview = !set.preview;
        render();
      });
      const show = h("button", { type: "button", text: "Show" });
      show.addEventListener("click", () => items[0]?.scrollIntoView({ block: "center", behavior: "smooth" }));
      const codeBtn = h("button", { type: "button", html: `${icon("copy", 13)} Code` });
      codeBtn.addEventListener("click", async () => {
        const col = build().collections.find((c) => c.name === set.name);
        toast((await copy(codeFor(col))) ? "Extraction code copied" : "Couldn't copy");
      });
      card.append(h("div", { class: "actions" }, all, prevBtn, show, codeBtn));
      if (set.preview && set.fields.length) {
        const t = h("table");
        t.append(h("tr", {}, set.fields.map((f) => h("th", { text: f.name }))));
        for (const it of items.slice(0, 8)) t.append(h("tr", {}, set.fields.map((f) => h("td", { text: readVal(findIn(it, f.sel), f.read), title: readVal(findIn(it, f.sel), f.read) }))));
        card.append(h("div", { class: "prev" }, t));
      }
      return card;
    };

    const optionsBox = () => {
      const d = h("details", { class: "opts", open: Boolean(prefs.__open) });
      d.addEventListener("toggle", () => {
        prefs.__open = d.open;
        savePrefs();
      });
      const goal = h("textarea", { placeholder: "What should the AI build? e.g. \"A Chrome extension that saves every product's name and price to a CSV each day\"", rows: 2 });
      goal.value = prefs.goal;
      goal.addEventListener("change", () => {
        prefs.goal = goal.value;
        savePrefs();
      });
      const inc = (label, key) => check(label, () => prefs.inc[key], (v) => {
        prefs.inc[key] = v;
      });
      d.append(h("summary", { text: "Options" }),
        h("div", { class: "field" }, h("span", { text: "Your goal (goes at the top for the AI)" }), goal),
        h("div", { class: "sub", text: "Put in the blueprint" }),
        h("div", { class: "og" }, inc("Extraction code", "code"), inc("HTML of one item", "html"), inc("Real data rows", "rows"), inc("Built-in data and APIs", "data"),
          inc("Pagination", "pagination"), inc("Page layout", "layout"), inc("Tables", "tables"), inc("Forms", "forms"), inc("Headings", "headings")),
        h("div", { class: "grid2" },
          h("label", { class: "field" }, h("span", { text: "Examples per field" }), select([1, 3, 5, 10], prefs.examples, (v) => {
            prefs.examples = Number(v);
            savePrefs();
          })),
          h("label", { class: "field" }, h("span", { text: "Data rows" }), select([[5, "5"], [20, "20"], [100, "100"], ["all", "All"]], prefs.rows, (v) => {
            prefs.rows = v === "all" ? "all" : Number(v);
            savePrefs();
          }))),
        h("div", { class: "sub", text: "Find all fields" }),
        h("div", { class: "og" },
          check("Hidden elements", () => prefs.hidden, (v) => {
            prefs.hidden = v;
          }),
          check("data-* attributes", () => prefs.dataAttrs, (v) => {
            prefs.dataAttrs = v;
          })),
        h("label", { class: "field" }, h("span", { text: "A field must be in at least" }), select([[20, "20% of items"], [40, "40% of items"], [60, "60% of items"], [80, "80% of items"], [100, "every item"]], prefs.presence, (v) => {
          prefs.presence = Number(v);
          savePrefs();
        })));
      return d;
    };

    const renderBuild = () => {
      content.textContent = "";
      if (!sets.length && !singles.length) {
        content.append(h("div", { class: "help", html: "<b>Click anything you want to scrape</b>: a price, a title, a whole card. Simpl finds every item like it and outlines them. Keep clicking to add more fields, or click a picked one again to remove it.<br><b>Alt+click</b> picks just that one element. <b>Copy for AI</b> works even before you pick, using what Simpl finds on its own." }));
      }
      const sugg = autoSets().filter((s) => !sets.some((x) => x.itemSel === s.itemSel));
      if (sugg.length) {
        const row = h("div", { class: "sugg" }, h("span", { text: "Found:" }));
        for (const s of sugg.slice(0, 5)) {
          const b = h("button", { type: "button", "data-sugg": s.itemSel, html: `${icon("plus", 12)} ${esc(s.label)} <span class="muted">${s.count}</span>` });
          b.addEventListener("click", () => {
            addSuggestion(s);
            render();
          });
          row.append(b);
        }
        content.append(row);
      }
      for (const set of sets) content.append(setCard(set));
      if (singles.length) {
        const card = h("div", { class: "set", "data-set": "singles" });
        card.style.setProperty("--c", "#0ea5e9");
        card.append(h("div", { class: "shead" }, h("strong", { text: "Single values", style: { flex: "1" } }), h("span", { class: "cnt", text: String(singles.length) })));
        for (const f of singles) card.append(fieldRow(null, f, singles));
        content.append(card);
      }
      if (sets.length || singles.length) {
        const clear = h("button", { type: "button", class: "ghost danger", html: `${icon("trash", 13)} Clear all` });
        clear.addEventListener("click", () => {
          sets.length = 0;
          singles.length = 0;
          render();
        });
        content.append(h("div", { class: "tools" }, clear));
      }
      content.append(optionsBox());
    };
    const renderOutput = () => {
      content.textContent = "";
      const bp = build();
      const views = h("div", { class: "seg" });
      for (const [k, label] of [["markdown", "Markdown"], ["json", "JSON"], ["csv", "CSV"]]) {
        const b = h("button", { type: "button", text: label, "data-view": k, class: outView === k ? "on" : "" });
        b.addEventListener("click", () => {
          outView = k;
          render();
        });
        views.append(b);
      }
      const top = h("div", { class: "tools" }, views);
      if (outView === "csv" && bp.collections.length > 1) top.append(select(bp.collections.map((c, i) => [i, c.name]), csvSet, (v) => {
        csvSet = Number(v);
        render();
      }));
      const area = h("textarea", { class: "out", spellcheck: "false", readonly: true });
      if (outView === "json") area.value = toJSON(bp);
      else if (outView === "csv") {
        const set = sets[csvSet] || null;
        const col = bp.collections[csvSet] || bp.collections[0];
        const items = col ? queryAll(col.item) : [];
        const fields = set ? set.fields : (col?.fields || []).map((f) => ({ name: f.name, sel: f.selector, read: f.read }));
        area.value = toCSV(items.map((it) => Object.fromEntries(fields.map((f) => [f.name, readVal(findIn(it, f.sel), f.read)])))) || "Nothing to put in a spreadsheet yet.";
      } else area.value = toMarkdown(bp);
      content.append(top, area);
    };
    function render() {
      tabBtns.forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
      pickBtn.innerHTML = picking ? `${icon("cursor")} Picking` : `${icon("cursor")} Pick`;
      pickBtn.classList.toggle("on", picking);
      ui.setSubtitle(picking ? "Click what you want to scrape · Alt+click for one element" : `${location.host}`);
      if (tab === "build") renderBuild();
      else renderOutput();
      dlBtn.innerHTML = `${icon("download")} ${tab === "output" && outView === "json" ? ".json" : tab === "output" && outView === "csv" ? ".csv" : ".md"}`;
      const total = sets.reduce((a, s) => a + s.fields.length, 0) + singles.length;
      stats.textContent = sets.length || singles.length ? `${sets.length} set${sets.length === 1 ? "" : "s"} · ${total} field${total === 1 ? "" : "s"}` : "Nothing picked yet";
      ui.host.dataset.sets = String(sets.length);
      drawSoon();
    }

    // -------------------------------------------------------- picking
    let hover = null;
    let hoverTimer = 0;
    const describeHover = (el) => {
      for (const set of sets) if (itemsOf(set).some((x) => x === el || x.contains(el))) return fieldAt(el) ? "click to remove" : `add to ${set.name}`;
      if (fieldAt(el)) return "click to remove";
      const levels = levelsFor(el);
      if (!levels.length) return "single value";
      return `${levels[bestLevel(levels)].count} like this`;
    };
    const onMove = (e) => {
      if (!picking || isOurs(e.target)) return;
      const el = e.target instanceof Element ? normalizeTarget(e.target) : null;
      if (!el || el === hover) return;
      hover = el;
      const tag = `${el.localName}${classParts(el).slice(0, 1).join("")}`;
      hl.show(el.getBoundingClientRect(), tag);
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => {
        if (hover === el && picking) hl.show(el.getBoundingClientRect(), `${tag} · ${e.altKey ? "single value" : describeHover(el)}`);
      }, 90);
    };
    const swallow = (e) => {
      if (picking && !isOurs(e.target)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const onClick = (e) => {
      if (!picking || isOurs(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      const el = e.target instanceof Element ? normalizeTarget(e.target) : null;
      if (!el || el === document.body || el === document.documentElement) return;
      let msg;
      try {
        msg = pick(el, { single: e.altKey });
      } catch (error) {
        msg = `Couldn't pick that: ${error?.message || error}`;
      }
      tab = "build";
      render();
      hover = null;
      hl.hide();
      toast(msg);
    };
    const setPicking = (on) => {
      picking = on;
      if (!on) hl.hide();
      render();
    };
    pickBtn.addEventListener("click", () => setPicking(!picking));
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("mousedown", swallow, true);
    window.addEventListener("pointerdown", swallow, true);
    window.addEventListener("mouseup", swallow, true);
    window.addEventListener("auxclick", swallow, true);
    window.addEventListener("scroll", drawSoon, true);
    window.addEventListener("resize", drawSoon);

    const fileBase = () => `${safeName(document.title || location.hostname, "page")} blueprint`;
    copyBtn.addEventListener("click", async () => toast((await copy(toMarkdown(build()))) ? "Blueprint copied. Paste it into your AI chat" : "Couldn't copy"));
    jsonBtn.addEventListener("click", async () => toast((await copy(toJSON(build()))) ? "JSON copied" : "Couldn't copy"));
    dlBtn.addEventListener("click", () => {
      if (tab === "output" && outView === "json") download(`${fileBase()}.json`, toJSON(build()), "application/json");
      else if (tab === "output" && outView === "csv") download(`${fileBase()}.csv`, content.querySelector("textarea")?.value || "", "text/csv;charset=utf-8");
      else download(`${fileBase()}.md`, toMarkdown(build()), "text/markdown;charset=utf-8");
    });
    let stopped = false;
    function cleanup() {
      if (stopped) return;
      stopped = true;
      cancelAnimationFrame(raf);
      clearTimeout(hoverTimer);
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("mousedown", swallow, true);
      window.removeEventListener("pointerdown", swallow, true);
      window.removeEventListener("mouseup", swallow, true);
      window.removeEventListener("auxclick", swallow, true);
      window.removeEventListener("scroll", drawSoon, true);
      window.removeEventListener("resize", drawSoon);
      globalThis.SimplTools.closed("blueprint");
    }
    render();
    return { stop: () => ui.close() };
  };

  globalThis.SimplBlueprint = { levelsFor, discover, toMarkdown, toJSON, findGroups };
  globalThis.SimplTools.register("blueprint", { start });
})();
