// Page blueprint: maps a page's layout, its repeating items (cards, rows, results), the
// selectors that reach each field, and what each field holds (price, date, link, image...).
// The result is a Markdown brief or JSON you can hand to an AI to build a scraper.
(() => {
  "use strict";
  if (globalThis.SimplToolBlueprint) return;
  globalThis.SimplToolBlueprint = true;
  const { h, icon, panel, toast, copy, download, safeName, isOurs, cssPath, highlighter } = globalThis.SimplKit;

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
  const leavesOf = (item) => {
    const out = [];
    const walk = [item, ...item.querySelectorAll("*")].slice(0, 400);
    for (const el of walk) {
      if (skipEl(el) || out.length >= 40) continue;
      if (el.closest("svg") && el.localName !== "svg") continue;
      if (!visible(el) && el.localName !== "meta") continue;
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
    if (attr === "aria-label" || attr === "title") return "rating";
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

  const describeGroup = (g, index) => {
    const containerSel = uniqueSelector(g.container);
    const items = g.items;
    const common = classParts(items[0]).filter((p) => items.every((it) => it.matches(`${it.localName}${p}`)));
    const tag = items[0].localName;
    let itemPart = `${tag}${common.slice(0, 2).join("")}`;
    if (!common.length) {
      const attr = attrPart(items[0], ["data-testid", "data-test", "itemtype", "data-type", "role"]);
      if (attr && items.every((it) => it.matches(`${tag}${attr}`))) itemPart = `${tag}${attr}`;
    }
    let itemSel = `${containerSel} > ${itemPart}`;
    const matched = countIn(document, itemSel);
    // A shorter selector is nicer when it finds exactly the same items.
    if (common.length && countIn(document, itemPart) === items.length) itemSel = itemPart;

    const sample = items.slice(0, 12);
    const map = new Map();
    let order = 0;
    for (const it of sample) {
      const seen = new Set();
      for (const leaf of leavesOf(it)) {
        const sel = relSelector(it, leaf.el);
        const key = `${sel}@${leaf.attr}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!map.has(key)) map.set(key, { sel, attr: leaf.attr, values: [], tags: [], hint: hintOf(leaf.el), itemprop: /^[a-z][\w-]{1,30}$/i.test(leaf.el.getAttribute("itemprop") || "") && leaf.attr !== "href" ? leaf.el.getAttribute("itemprop") : "", order: order++, hits: 0 });
        const f = map.get(key);
        f.hits++;
        if (f.values.length < 12) f.values.push(leaf.value);
        if (!f.tags.includes(leaf.el.localName)) f.tags.push(leaf.el.localName);
        if (!f.hint) f.hint = hintOf(leaf.el);
      }
    }
    const need = Math.max(2, Math.ceil(sample.length * 0.4));
    let fields = [...map.values()].filter((f) => f.hits >= need).sort((a, b) => a.order - b.order);
    // Drop fields that repeat another field's values exactly (a wrapper around the same text).
    const sigs = new Set();
    fields = fields.filter((f) => {
      const s = `${f.attr === "text" ? "t" : f.attr}|${f.values.join("\u0001")}`;
      if (sigs.has(s)) return false;
      sigs.add(s);
      return true;
    }).slice(0, 16);
    const names = new Set();
    // Links that always end in the same word (/stargazers, /forks, /reviews) are named by it,
    // and so is the text inside them.
    const hrefWord = new Map();
    for (const f of fields) {
      if (f.attr !== "href") continue;
      const words = f.values.map((v) => {
        try {
          return new URL(v).pathname.split("/").filter(Boolean).pop() || "";
        } catch {
          return "";
        }
      });
      if (words.length > 1 && words.every((w) => w === words[0]) && /^[a-z][a-z-]{2,20}$/i.test(words[0])) hrefWord.set(f.sel, camel(words[0].toLowerCase()));
    }
    const titleSel = new Set(fields.filter((f) => f.attr === "text" && typeOf(f) === "title").map((f) => f.sel));
    const out = fields.map((f) => {
      const type = typeOf(f);
      let base = f.itemprop || (f.hint && !["meta", "link", "url", "label"].includes(f.hint) ? f.hint : "");
      if (f.attr === "href") base = hrefWord.get(f.sel) ? `${hrefWord.get(f.sel)}Url` : titleSel.has(f.sel) || (base && /title|name|headline/.test(base)) ? "titleUrl" : base && base !== "image" ? `${base}Url` : "link";
      else if (f.attr === "text" && hrefWord.get(f.sel) && !["title", "image"].includes(type)) base = hrefWord.get(f.sel);
      else if (type === "image") base = base && /image|thumb|photo|avatar/.test(base) ? base : "image";
      else if (type === "image-alt") base = "imageAlt";
      else if (type === "fixed text" && !base) base = "fixedText";
      else if (!base) base = { title: "title", price: "price", date: "date", rating: "rating", count: "count", duration: "duration", email: "email", phone: "phone", percent: "discount", description: "description", label: "label", name: "name", number: "number" }[type] || "text";
      base = camel(base);
      let name = base;
      if (names.has(name) && f.attr === "text" && base !== "text") name = `${base}Text`;
      for (let i = 2; names.has(name); i++) name = `${base}${i}`;
      names.add(name);
      const distinct = [...new Set(f.values.filter(Boolean))];
      return { name, type, selector: f.sel, read: f.attr, found: `${f.hits}/${sample.length}`, examples: distinct.slice(0, 3).map((v) => norm(v, 90)) };
    });

    const hintSrc = `${typeof items[0].className === "string" ? items[0].className : ""} ${items[0].getAttribute("itemtype") || ""} ${items[0].getAttribute("data-testid") || ""} ${tag}`.toLowerCase();
    const word = ITEM_WORDS.find((w) => hintSrc.includes(w));
    const hasPrice = out.some((f) => f.type === "price");
    let label = word ? `${word[0].toUpperCase()}${word.slice(1)}s` : tag === "li" ? "List items" : tag === "a" ? "Links" : tag === "article" ? "Articles" : tag === "tr" ? "Rows" : "Repeating blocks";
    if (!word && hasPrice) label = "Products";
    const region = g.container.closest("nav, header, footer, aside, main, [role=main], [role=navigation]");
    return {
      id: index + 1,
      label,
      count: items.length,
      region: region ? region.localName === "main" || region.getAttribute("role") === "main" ? "main" : region.localName === "nav" || region.getAttribute("role") === "navigation" ? "navigation" : region.localName : "page",
      container: containerSel,
      item: itemSel,
      itemMatches: countIn(document, itemSel),
      fields: out,
      _container: g.container,
      _items: items,
      _matchedLong: matched
    };
  };

  const snippetFor = (group) => {
    const lines = group.fields.filter((f) => f.type !== "image-alt" || group.fields.length < 6).map((f) => {
      const target = f.selector === ":scope" ? "el" : `el.querySelector(${JSON.stringify(f.selector)})`;
      const opt = f.selector === ":scope" ? "" : "?";
      let read;
      if (f.read === "text") read = `${target}${opt}.textContent.trim()`;
      else if (f.read === "href") read = `${target}${opt}.href`;
      else if (f.read === "src") read = `${target}${opt}.currentSrc || ${target}${opt}.src`;
      else read = `${target}${opt}.getAttribute(${JSON.stringify(f.read)})`;
      return `  ${/^[A-Za-z_$][\w$]*$/.test(f.name) ? f.name : JSON.stringify(f.name)}: ${read},`;
    });
    return `// ${group.label}: ${group.count} on this page\n[...document.querySelectorAll(${JSON.stringify(group.item)})].map((el) => ({\n${lines.join("\n")}\n}))`;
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

  const scan = (root = document.body) => {
    const started = performance.now();
    const groups = findGroups(root).map(describeGroup);
    const bp = {
      page: {
        url: location.href,
        title: document.title,
        lang: document.documentElement.lang || "",
        description: norm(document.querySelector('meta[name="description"]')?.content || "", 200),
        canonical: document.querySelector("link[rel=canonical]")?.href || "",
        scope: root === document.body ? "whole page" : uniqueSelector(root),
        viewport: `${innerWidth}×${innerHeight}`,
        scrollHeight: document.documentElement.scrollHeight,
        scannedAt: new Date().toISOString()
      },
      groups,
      landmarks: landmarks(root),
      headings: headings(root),
      tables: tables(root),
      forms: forms(root),
      pagination: pagination(root),
      data: builtInData(),
      media: { images: root.querySelectorAll("img").length, videos: root.querySelectorAll("video").length, iframes: [...root.querySelectorAll("iframe")].map((f) => f.src).filter(Boolean).slice(0, 6) }
    };
    bp.page.kind = pageKind(bp);
    for (const g of groups) g.extract = snippetFor(g);
    bp.ms = Math.round(performance.now() - started);
    return bp;
  };

  const toJSON = (bp) => JSON.stringify(bp, (k, v) => (k.startsWith("_") ? undefined : v), 2);

  const cell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
  const code = (s) => (s ? `\`${String(s).replace(/`/g, "'")}\`` : "");
  const toMarkdown = (bp) => {
    const L = [];
    const p = bp.page;
    L.push(`# Page blueprint: ${p.title || p.url}`);
    L.push("");
    L.push(`- URL: ${p.url}`);
    L.push(`- Looks like: ${p.kind}${bp.data.tech.length ? ` · Built with: ${bp.data.tech.join(", ")}` : ""}`);
    L.push(`- Scanned: ${p.scope}, viewport ${p.viewport}, page height ${p.scrollHeight}px${p.lang ? `, lang ${p.lang}` : ""}`);
    if (p.description) L.push(`- Description: ${p.description}`);
    L.push("");
    L.push("> Made by Simpl's Page blueprint. Selectors were checked against the live page when it was scanned. \"Inside item\" selectors are relative to one item: use `item.querySelector(selector)`, and `:scope` means the item itself. \"Read\" says what to take: `text` = textContent, otherwise the attribute with that name. Class names that looked auto-generated were left out on purpose, because they change between builds.");
    L.push("");
    L.push("## Repeating items (most likely what you want to scrape)");
    L.push("");
    if (!bp.groups.length) L.push("No repeating items found. The page may load them later (scroll, then scan again) or they may be inside an iframe.");
    for (const g of bp.groups) {
      L.push(`### ${g.id}. ${g.label}: ${g.count} on the page${g.region !== "main" && g.region !== "page" ? ` (in ${g.region})` : ""}`);
      L.push("");
      L.push(`- Container: ${code(g.container)}`);
      L.push(`- Each item: ${code(g.item)} (matches ${g.itemMatches})`);
      L.push("");
      if (g.fields.length) {
        L.push("| Field | Type | Selector inside item | Read | Found in | Examples |");
        L.push("| --- | --- | --- | --- | --- | --- |");
        for (const f of g.fields) L.push(`| ${cell(f.name)} | ${f.type} | ${cell(code(f.selector))} | ${f.read} | ${f.found} | ${cell(f.examples.map((e) => `"${e}"`).join(", "))} |`);
        L.push("");
      }
      L.push("```js");
      L.push(g.extract);
      L.push("```");
      L.push("");
    }
    if (bp.tables.length) {
      L.push("## Tables");
      L.push("");
      for (const t of bp.tables) {
        L.push(`- ${code(t.selector)}${t.caption ? ` "${t.caption}"` : ""}: ${t.rows} rows. Rows: ${code(t.rowSelector)}, cells: ${code(t.cellSelector)}`);
        if (t.columns.length) L.push(`  - Columns: ${t.columns.map((c, i) => `${i + 1}. ${c || "(blank)"}`).join(" · ")}`);
        if (t.firstRow.length) L.push(`  - First row: ${t.firstRow.map((c) => `"${c}"`).join(", ")}`);
      }
      L.push("");
    }
    L.push("## Pagination and loading more");
    L.push("");
    if (bp.pagination.length) for (const x of bp.pagination) L.push(`- ${x.kind}: ${code(x.selector)}${x.text ? ` "${x.text}"` : ""}${x.href ? ` → ${x.href}` : ""}`);
    else L.push(`- No next-page link or load-more button found.${p.scrollHeight > innerHeight * 3 ? " The page is long, so it may load more items as you scroll (infinite scroll)." : ""}`);
    L.push("");
    const d = bp.data;
    L.push("## Data already in the page (often easier than scraping HTML)");
    L.push("");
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
    L.push("## Layout");
    L.push("");
    if (bp.landmarks.length) {
      L.push("| Region | Selector | Heading or label | Size | Links |");
      L.push("| --- | --- | --- | --- | --- |");
      for (const r of bp.landmarks) L.push(`| ${r.region} | ${cell(code(r.selector))} | ${cell(r.heading || r.label)} | ${r.size} | ${r.links} |`);
    } else L.push("No landmark elements (header, nav, main, footer, section). The page is built from plain divs, so use the item selectors above.");
    L.push("");
    if (bp.headings.length) {
      L.push("## Headings");
      L.push("");
      for (const x of bp.headings) L.push(`${"  ".repeat(x.level - 1)}- h${x.level} ${x.text} ${code(x.selector)}`);
      L.push("");
    }
    if (bp.forms.length) {
      L.push("## Forms and inputs");
      L.push("");
      for (const f of bp.forms) {
        L.push(`- ${code(f.selector)}${f.method ? ` ${f.method}` : ""}${f.action ? ` → ${f.action}` : ""}`);
        for (const x of f.fields) L.push(`  - ${code(x.selector)} ${x.type}${x.label ? ` "${x.label}"` : ""}${x.required ? " (required)" : ""}`);
      }
      L.push("");
    }
    L.push(`Media: ${bp.media.images} images, ${bp.media.videos} videos${bp.media.iframes.length ? `, iframes: ${bp.media.iframes.join(", ")}` : ""}.`);
    return `${L.join("\n").replace(/\n{3,}/g, "\n\n")}\n`;
  };

  // ---------------------------------------------------------- panel
  const ICON = '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 9v12M13 13h5M13 17h3"/></svg>';
  const start = async (options = {}) => {
    let bp = null;
    let root = document.body;
    let view = "summary";
    let picking = false;
    const ui = panel({
      tool: "blueprint",
      title: "Page blueprint",
      subtitle: "Layout, repeating items and selectors, ready for AI",
      iconSvg: ICON,
      width: 540,
      css: `
        .views { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 10px; }
        .out { width: 100%; min-height: 50vh; font: 11.5px/1.5 ui-monospace, Menlo, Consolas, monospace; white-space: pre; }
        .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 10px; }
        .kpi { padding: 7px 9px; border-radius: 10px; background: var(--surface-2); }
        .kpi b { display: block; font-size: 16px; } .kpi span { color: var(--muted); font-size: 11px; }
        .group { border: 1px solid var(--line); border-radius: 12px; padding: 9px 10px; margin: 8px 0; cursor: default; }
        .group:hover { border-color: color-mix(in srgb, var(--accent) 55%, transparent); }
        .ghead { display: flex; align-items: center; gap: 8px; }
        .ghead strong { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .gsel { font: 11px/1.4 ui-monospace, Menlo, Consolas, monospace; color: var(--muted); word-break: break-all; margin: 4px 0 6px; }
        .fields { display: grid; grid-template-columns: auto auto 1fr; gap: 3px 8px; font-size: 11.5px; align-items: baseline; }
        .ft { padding: 1px 7px; border-radius: 999px; font-size: 10.5px; font-weight: 700; background: var(--hover); color: var(--ink-2); justify-self: start; }
        .ft.price { background: rgba(34,197,94,.16); color: #15803d; } .ft.link { background: rgba(56,163,209,.16); color: #0369a1; }
        .ft.image { background: rgba(236,72,153,.14); color: #be185d; } .ft.date { background: rgba(249,115,22,.15); color: #c2410c; }
        .ft.title { background: rgba(139,92,246,.15); color: #6d28d9; } .ft.rating { background: rgba(234,179,8,.18); color: #a16207; }
        .fn { font-weight: 600; } .fx { color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .sec { margin: 12px 0 4px; font-weight: 650; font-size: 12px; color: var(--ink-2); }
        .note { font-size: 11.5px; color: var(--muted); margin: 3px 0; word-break: break-word; }
        .scope { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; font-size: 11.5px; color: var(--muted); }
        .scope code { font-family: ui-monospace, Menlo, Consolas, monospace; color: var(--ink-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
      `,
      onClose: () => cleanup()
    });
    const hl = highlighter(ui.shadow);
    const seg = h("div", { class: "seg" });
    const views = { summary: "Summary", markdown: "Markdown", json: "JSON" };
    const segBtns = Object.entries(views).map(([k, label]) => {
      const b = h("button", { type: "button", text: label, "data-view": k });
      b.addEventListener("click", () => {
        view = k;
        render();
      });
      seg.append(b);
      return b;
    });
    const rescan = h("button", { type: "button", class: "ghost", html: `${icon("rotate")} Rescan`, title: "Scan again (after scrolling or loading more)" });
    const scopeRow = h("div", { class: "scope", hidden: true });
    const content = h("div");
    ui.body.append(h("div", { class: "views" }, seg, rescan), scopeRow, content);
    const stats = h("span", { class: "grow small muted" });
    const pickBtn = h("button", { type: "button", html: `${icon("cursor")} Pick area`, title: "Click part of the page to blueprint just that part" });
    const dlBtn = h("button", { type: "button", html: `${icon("download")} Save` , title: "Download the blueprint (.md, or .json from the JSON view)" });
    const jsonBtn = h("button", { type: "button", html: `${icon("copy")} JSON` });
    const copyBtn = h("button", { type: "button", class: "primary", html: `${icon("sparkle")} Copy for AI` });
    ui.foot.hidden = false;
    ui.foot.append(stats, pickBtn, dlBtn, jsonBtn, copyBtn);

    const typeChip = (t) => h("span", { class: `ft ${t.replace(/[^a-z-]/g, "")}`, text: t });
    const renderSummary = () => {
      content.textContent = "";
      const n = (v, k) => h("div", { class: "kpi" }, h("b", { text: String(v) }), h("span", { text: k }));
      content.append(h("div", { class: "kpis" }, n(bp.groups.length, "item groups"), n(bp.tables.length, "tables"), n(bp.forms.length, "forms"), n(bp.data.jsonLd.length + bp.data.scripts.length, "data blocks")));
      content.append(h("div", { class: "note", text: `Looks like: ${bp.page.kind}${bp.data.tech.length ? ` · ${bp.data.tech.join(", ")}` : ""}` }));
      if (!bp.groups.length) content.append(h("div", { class: "empty", text: "No repeating items found. Scroll to load content, then Rescan, or Pick area." }));
      else content.append(h("div", { class: "sec", text: "Repeating items" }));
      for (const g of bp.groups) {
        const fields = h("div", { class: "fields" });
        for (const f of g.fields.slice(0, 9)) fields.append(typeChip(f.type), h("span", { class: "fn", text: f.name }), h("span", { class: "fx", text: f.examples[0] || "", title: `${f.selector} → ${f.read}` }));
        if (g.fields.length > 9) fields.append(h("span"), h("span", { class: "muted", text: `+${g.fields.length - 9} more` }), h("span"));
        const show = h("button", { type: "button", class: "ghost", text: "Show" });
        const copySnip = h("button", { type: "button", class: "ghost", html: `${icon("copy")} Code`, title: "Copy JavaScript that extracts these items" });
        const card = h("div", { class: "group" },
          h("div", { class: "ghead" }, h("span", { class: "badge", text: g.count }), h("strong", { text: `${g.label}${g.region === "navigation" || g.region === "footer" || g.region === "header" ? ` · ${g.region}` : ""}` }), show, copySnip),
          h("div", { class: "gsel", text: g.item }),
          fields);
        const light = () => {
          const r = g._container.getBoundingClientRect();
          hl.show(r, `${g.count} × ${g.label.toLowerCase()}`);
        };
        card.addEventListener("mouseenter", light);
        card.addEventListener("mouseleave", () => hl.hide());
        show.addEventListener("click", () => {
          g._items[0].scrollIntoView({ block: "center", behavior: "smooth" });
          setTimeout(light, 450);
        });
        copySnip.addEventListener("click", async () => toast((await copy(g.extract)) ? "Extraction code copied" : "Couldn't copy"));
        content.append(card);
      }
      if (bp.pagination.length) {
        content.append(h("div", { class: "sec", text: "Pagination" }));
        for (const x of bp.pagination) content.append(h("div", { class: "note", text: `${x.kind}: ${x.selector}${x.href ? ` → ${x.href}` : ""}` }));
      }
      const d = bp.data;
      if (d.jsonLd.length || d.scripts.length || d.apis.length) {
        content.append(h("div", { class: "sec", text: "Data already in the page" }));
        for (const j of d.jsonLd) content.append(h("div", { class: "note", text: `JSON-LD ${j.type}: ${j.keys.slice(0, 8).join(", ")}` }));
        for (const s of d.scripts) content.append(h("div", { class: "note", text: `${s.what} (${s.selector})` }));
        if (d.apis.length) content.append(h("div", { class: "note", text: `${d.apis.length} API call${d.apis.length === 1 ? "" : "s"} seen, e.g. ${d.apis[0].url}` }));
      }
      if (bp.tables.length || bp.forms.length || bp.landmarks.length) {
        content.append(h("div", { class: "sec", text: "Also in the blueprint" }));
        content.append(h("div", { class: "note", text: `${bp.landmarks.length} layout regions, ${bp.headings.length} headings, ${bp.tables.length} tables, ${bp.forms.length} forms. See Markdown or JSON for every selector.` }));
      }
    };
    const render = () => {
      segBtns.forEach((b) => b.classList.toggle("on", b.dataset.view === view));
      hl.hide();
      if (!bp) return;
      if (view === "summary") renderSummary();
      else {
        content.textContent = "";
        const area = h("textarea", { class: "out", spellcheck: "false", readonly: true });
        area.value = view === "json" ? toJSON(bp) : toMarkdown(bp);
        content.append(area);
      }
      dlBtn.innerHTML = `${icon("download")} ${view === "json" ? ".json" : ".md"}`;
      const tokens = Math.round(toMarkdown(bp).length / 4);
      stats.textContent = `${bp.groups.reduce((a, g) => a + g.count, 0)} items · ~${tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : tokens} tokens · ${bp.ms} ms`;
      if (root !== document.body) {
        scopeRow.hidden = false;
        scopeRow.textContent = "";
        const all = h("button", { type: "button", class: "ghost", text: "Whole page" });
        all.addEventListener("click", () => {
          root = document.body;
          run();
        });
        scopeRow.append(h("span", { text: "Only:" }), h("code", { text: bp.page.scope }), all);
      } else scopeRow.hidden = true;
    };
    const run = () => {
      try {
        bp = scan(root);
      } catch (error) {
        content.textContent = "";
        content.append(h("div", { class: "empty", text: `Couldn't scan this page: ${error?.message || error}` }));
        return;
      }
      ui.host.dataset.groups = String(bp.groups.length);
      render();
    };

    // Pick area: hover to highlight, click to scan just that element.
    const pickHl = highlighter(ui.shadow, { color: "#8b5cf6" });
    let hover = null;
    const onMove = (e) => {
      if (!picking || isOurs(e.target)) return;
      hover = e.target instanceof Element ? e.target : null;
      if (hover) pickHl.show(hover.getBoundingClientRect(), `${hover.localName}${classParts(hover).slice(0, 2).join("")} · click to scan`);
    };
    const onClick = (e) => {
      if (!picking || isOurs(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      stopPick();
      if (hover) {
        root = hover;
        run();
      }
    };
    const onKey = (e) => {
      if (picking && e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        stopPick();
      }
    };
    const startPick = () => {
      picking = true;
      pickBtn.classList.add("on");
      window.addEventListener("mousemove", onMove, true);
      window.addEventListener("click", onClick, true);
      window.addEventListener("keydown", onKey, true);
      toast("Click the part of the page you want to blueprint");
    };
    function stopPick() {
      picking = false;
      pickBtn.classList.remove("on");
      pickHl.hide();
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKey, true);
    }
    pickBtn.addEventListener("click", () => (picking ? stopPick() : startPick()));
    rescan.addEventListener("click", run);
    copyBtn.addEventListener("click", async () => toast((await copy(toMarkdown(bp))) ? "Blueprint copied. Paste it into your AI chat" : "Couldn't copy"));
    jsonBtn.addEventListener("click", async () => toast((await copy(toJSON(bp))) ? "JSON copied" : "Couldn't copy"));
    dlBtn.addEventListener("click", () => {
      const name = `${safeName(document.title || location.hostname, "page")} blueprint`;
      if (view === "json") download(`${name}.json`, toJSON(bp), "application/json");
      else download(`${name}.md`, toMarkdown(bp), "text/markdown;charset=utf-8");
    });
    function cleanup() {
      stopPick();
      globalThis.SimplTools.closed("blueprint");
    }
    if (options.view && views[options.view]) view = options.view;
    run();
    return { stop: () => ui.close() };
  };

  globalThis.SimplBlueprint = { scan, toMarkdown, toJSON };
  globalThis.SimplTools.register("blueprint", { start });
})();
