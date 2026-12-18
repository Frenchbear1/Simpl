// Reader mode: the article alone, in a calm full-screen view with adjustable text, width and
// theme, and Listen (text-to-speech with the browser's own voices) that highlights and follows
// the paragraph being read. Click any paragraph while listening to jump there.
(() => {
  "use strict";
  if (globalThis.SimplToolReader) return;
  globalThis.SimplToolReader = true;
  const { h, icon, createHost, toast, isOurs } = globalThis.SimplKit;
  const PREFS_KEY = "simpl_reader_prefs";
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "CANVAS", "IFRAME", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "FORM", "DIALOG", "NAV", "ASIDE", "FOOTER", "SIMPL-TOOL-UI", "DH-DISTRACTION-HIDER-UI", "OBJECT", "EMBED"]);
  const CHROME = /(^|[\s_-])(nav|navbar|menu|footer|sidebar|related|share|sharing|social|comments?|cookie|banner|advert|ads?|promo|newsletter|subscribe|breadcrumbs?|popup|modal|byline-share|toolbar|recommend(ed|ations)?|outbrain|taboola)($|[\s_-])/i;
  const KEEP = new Set(["P", "H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "LI", "BLOCKQUOTE", "PRE", "CODE", "FIGURE", "FIGCAPTION", "IMG", "PICTURE", "A", "STRONG", "EM", "B", "I", "U", "S", "MARK", "SMALL", "SUP", "SUB", "BR", "HR", "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TD", "TH", "CAPTION", "DL", "DT", "DD", "Q", "CITE", "ABBR", "TIME", "KBD", "DEL", "INS"]);
  const BLOCKS = "p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption, dd, dt, pre, td, th";

  const THEMES = {
    light: { bg: "#fbfbf9", ink: "#1f2328", muted: "#6b7280", line: "#e7e5e0", accent: "#2589b5", hl: "rgba(56,163,209,.16)", bar: "rgba(255,255,255,.92)" },
    sepia: { bg: "#f6efe1", ink: "#3b2f22", muted: "#7c6a55", line: "#e4d7bf", accent: "#a2560f", hl: "rgba(217,145,61,.22)", bar: "rgba(246,239,225,.94)" },
    dark: { bg: "#15181d", ink: "#dfe3e8", muted: "#8d97a5", line: "#2a3039", accent: "#6cc3ea", hl: "rgba(108,195,234,.18)", bar: "rgba(21,24,29,.92)" }
  };
  const FONTS = {
    serif: 'Charter, "Iowan Old Style", "Palatino Linotype", Georgia, Cambria, "Times New Roman", serif',
    sans: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif'
  };

  const CSS = `
    :host { pointer-events: auto; }
    .reader { position: fixed; inset: 0; overflow: auto; background: var(--r-bg); color: var(--r-ink); pointer-events: auto; animation: rin 200ms ease; overscroll-behavior: contain; }
    @keyframes rin { from { opacity: 0; } }
    .rbar { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 4px; flex-wrap: wrap; padding: 8px 14px; background: var(--r-bar);
      border-bottom: 1px solid var(--r-line); backdrop-filter: blur(12px) saturate(1.4); }
    .rbar button, .rbar select { color: var(--r-ink); border-color: transparent; }
    .rbar button:hover:not(:disabled) { background: color-mix(in srgb, var(--r-ink) 8%, transparent); color: var(--r-ink); }
    .rbar button.on { background: color-mix(in srgb, var(--r-accent) 18%, transparent); color: var(--r-accent); }
    .rbar select { background: color-mix(in srgb, var(--r-ink) 6%, transparent); width: auto; min-height: 30px; padding: 4px 8px; border-radius: 999px; font-size: 12.5px; max-width: 190px; }
    .rbar .sep { width: 1px; height: 20px; background: var(--r-line); margin: 0 4px; }
    .rbar .grow { flex: 1; }
    .rbar .listen { background: var(--r-accent); color: #fff; }
    .rbar .listen:hover:not(:disabled) { background: color-mix(in srgb, var(--r-accent) 85%, #000); color: #fff; }
    .rbar .info { color: var(--r-muted); font-size: 12px; padding: 0 6px; white-space: nowrap; }
    .sw { width: 22px; height: 22px; min-height: 22px; padding: 0; border-radius: 50%; border: 2px solid var(--r-line) !important; }
    .sw.on { outline: 2px solid var(--r-accent); outline-offset: 1px; }
    article { max-width: var(--r-width); margin: 0 auto; padding: 42px 24px 120px; font-family: var(--r-font); font-size: var(--r-size); line-height: 1.72; }
    article .site { color: var(--r-muted); font: 600 13px/1.4 Inter, system-ui, sans-serif; text-transform: uppercase; letter-spacing: .06em; margin-bottom: 10px; }
    article h1.title { font-size: 1.85em; line-height: 1.2; letter-spacing: -0.015em; margin: 0 0 12px; }
    article .byline { color: var(--r-muted); font: 500 14px/1.5 Inter, system-ui, sans-serif; margin-bottom: 30px; padding-bottom: 22px; border-bottom: 1px solid var(--r-line); }
    article h2, article h3, article h4 { line-height: 1.3; margin: 1.6em 0 .5em; }
    article h2 { font-size: 1.35em; } article h3 { font-size: 1.15em; } article h4, article h5, article h6 { font-size: 1em; }
    article p, article ul, article ol, article blockquote, article pre, article figure, article table, article dl { margin: 0 0 1.1em; }
    article img { max-width: 100%; height: auto; border-radius: 6px; display: block; margin: 0 auto; }
    article figure { margin-left: 0; margin-right: 0; }
    article figcaption { color: var(--r-muted); font-size: .82em; text-align: center; margin-top: 6px; }
    article a { color: var(--r-accent); text-decoration: underline; text-underline-offset: 2px; }
    article blockquote { border-left: 3px solid var(--r-accent); margin-left: 0; padding: 2px 0 2px 18px; color: color-mix(in srgb, var(--r-ink) 85%, var(--r-muted)); font-style: italic; }
    article pre { overflow: auto; padding: 12px 14px; border-radius: 8px; background: color-mix(in srgb, var(--r-ink) 6%, transparent); font-size: .82em; line-height: 1.5; }
    article code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: .9em; }
    article table { border-collapse: collapse; width: 100%; font-size: .88em; display: block; overflow: auto; }
    article td, article th { border: 1px solid var(--r-line); padding: 6px 9px; text-align: left; }
    article hr { border: 0; border-top: 1px solid var(--r-line); margin: 2em 0; }
    article .reading { background: var(--r-hl); box-shadow: 0 0 0 6px var(--r-hl); border-radius: 4px; transition: background 200ms ease; }
    article.listening :is(p, li, h2, h3, h4, blockquote, figcaption) { cursor: pointer; }
    .end { text-align: center; color: var(--r-muted); font: 500 13px/1.4 Inter, system-ui, sans-serif; margin-top: 40px; }
    @media (prefers-reduced-motion: reduce) { .reader { animation: none; } }
  `;

  // ------------------------------------------------------------ extraction
  const hiddenEl = (el) => {
    const cs = getComputedStyle(el);
    return cs.display === "none" || cs.visibility === "hidden";
  };
  const mainContent = () => {
    const direct = document.querySelector("article, main, [role='main'], #content, .post-content, .article-body, .entry-content, .post-body, .story-body");
    let best = null;
    let bestScore = 0;
    for (const el of document.querySelectorAll("article, main, section, div")) {
      if (isOurs(el) || CHROME.test(`${el.id} ${typeof el.className === "string" ? el.className : ""}`)) continue;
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
  const meta = (...names) => {
    for (const n of names) {
      const v = document.querySelector(`meta[property="${n}"], meta[name="${n}"]`)?.content?.trim();
      if (v) return v;
    }
    return "";
  };

  // A clean copy of the article: only reading tags, absolute links and images.
  const cleanCopy = (root, title) => {
    const frag = document.createDocumentFragment();
    let droppedTitle = false;
    const walk = (node, into) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          into.append(child.textContent);
          continue;
        }
        if (child.nodeType !== 1 || SKIP.has(child.tagName) || isOurs(child)) continue;
        if (child.getAttribute("aria-hidden") === "true" || child.hidden) continue;
        if (child !== root && CHROME.test(`${child.id} ${typeof child.className === "string" ? child.className : ""}`) && (child.textContent || "").length < 2000) continue;
        if (hiddenEl(child)) continue;
        const tag = child.tagName;
        if (tag === "H1" && !droppedTitle && (child.textContent || "").trim() === title) {
          droppedTitle = true;
          continue;
        }
        if (tag === "HEADER" && child !== root && child.querySelector("h1")) continue;
        if (tag === "IMG") {
          const src = child.currentSrc || child.src;
          const r = child.getBoundingClientRect();
          if (!src || /^data:/.test(src) && src.length < 200 || (r.width && r.width < 60)) continue;
          into.append(h("img", { src, alt: child.alt || "", loading: "lazy" }));
          continue;
        }
        if (tag === "PICTURE") {
          const img = child.querySelector("img");
          if (img && (img.currentSrc || img.src)) into.append(h("img", { src: img.currentSrc || img.src, alt: img.alt || "", loading: "lazy" }));
          continue;
        }
        if (!KEEP.has(tag)) {
          // Layout wrappers: keep what's inside. Block-ish wrappers with only text become paragraphs.
          const display = getComputedStyle(child).display;
          if (/block|flex|grid|list-item|table/.test(display) && !child.querySelector("p, div, li, h1, h2, h3, h4, h5, h6, ul, ol, figure, table, blockquote, pre") && (child.textContent || "").trim().length > 40) {
            const p = document.createElement("p");
            walk(child, p);
            into.append(p);
          } else {
            walk(child, into);
          }
          continue;
        }
        const el = document.createElement(tag.toLowerCase());
        if (tag === "A") {
          const href = child.getAttribute("href");
          if (href && !/^javascript:/i.test(href)) {
            try {
              el.href = new URL(href, location.href).href;
            } catch {}
            el.target = "_blank";
            el.rel = "noopener noreferrer";
          }
        }
        if ((tag === "TD" || tag === "TH") && child.colSpan > 1) el.colSpan = child.colSpan;
        walk(child, el);
        if (!el.textContent.trim() && !el.querySelector("img") && !/^(BR|HR)$/.test(tag)) continue;
        into.append(el);
      }
    };
    walk(root, frag);
    return frag;
  };

  const extract = () => {
    const root = mainContent();
    const h1 = (root.querySelector("h1") || document.querySelector("h1"))?.textContent?.replace(/\s+/g, " ").trim();
    const title = h1 || meta("og:title", "twitter:title") || document.title;
    const author = meta("author", "article:author", "parsely-author") || document.querySelector("[rel='author'], .byline, .author, [itemprop='author']")?.textContent?.replace(/\s+/g, " ").trim().slice(0, 80) || "";
    const dateRaw = meta("article:published_time", "date", "pubdate") || document.querySelector("time[datetime]")?.getAttribute("datetime") || "";
    let date = "";
    if (dateRaw) {
      const d = new Date(dateRaw);
      if (!Number.isNaN(d.getTime())) date = d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
    }
    const site = meta("og:site_name", "application-name") || location.hostname.replace(/^www\./, "");
    return { title: title.trim(), author, date, site, content: cleanCopy(root, (h1 || "").trim()) };
  };

  // ------------------------------------------------------------ speech
  const chunks = (text) => {
    const out = [];
    const sentences = text.match(/[^.!?…]+[.!?…]*["')\]]*\s*/g) || [text];
    let cur = "";
    for (const s of sentences) {
      if ((cur + s).length > 220 && cur) {
        out.push(cur.trim());
        cur = "";
      }
      if (s.length > 220) {
        for (let i = 0; i < s.length; i += 200) {
          const part = s.slice(i, i + 200);
          out.push(part.trim());
        }
      } else cur += s;
    }
    if (cur.trim()) out.push(cur.trim());
    return out.filter(Boolean);
  };

  const start = async () => {
    const prefs = { theme: "light", font: "serif", size: 20, width: 700, rate: 1, voice: "", ...((await chrome.storage.local.get(PREFS_KEY))[PREFS_KEY] || {}) };
    if (!prefs.theme || !THEMES[prefs.theme]) prefs.theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    const savePrefs = () => chrome.storage.local.set({ [PREFS_KEY]: prefs }).catch(() => {});
    const data = extract();
    const words = (data.content.textContent || "").match(/\S+/g)?.length || 0;
    if (words < 30) toast("This page doesn't have much of an article. Showing what Simpl found.");

    const { host, shadow } = createHost("reader", CSS);
    const reader = h("div", { class: "reader", role: "dialog", "aria-label": "Reader mode", tabindex: "-1" });
    const article = h("article", { lang: document.documentElement.lang || undefined });
    article.append(
      h("div", { class: "site", text: data.site }),
      h("h1", { class: "title", text: data.title }),
      h("div", { class: "byline", text: [data.author, data.date, `${Math.max(1, Math.round(words / 230))} min read`].filter(Boolean).join(" · ") }),
      data.content,
      h("p", { class: "end", text: "— End —" }));

    const ic = (p) => `<svg viewBox="0 0 24 24" width="16" height="16">${p}</svg>`;
    const button = (html, title, onClick, cls = "") => {
      const b = h("button", { type: "button", title, "aria-label": title, html, class: cls });
      b.addEventListener("click", onClick);
      return b;
    };
    const closeBtn = button(icon("close", 16), "Close reader (Esc)", () => globalThis.SimplTools.stop("reader"), "icon");
    const smaller = button(ic('<path d="M4 18 9 6l5 12M6 14h6"/><path d="M16 12h5"/>'), "Smaller text", () => setSize(-2), "icon");
    const bigger = button(ic('<path d="M3 19 9 5l6 14M5.5 14h7"/><path d="M17 12h5M19.5 9.5v5"/>'), "Bigger text", () => setSize(2), "icon");
    const fontBtn = button("Aa", "Serif or sans-serif", () => {
      prefs.font = prefs.font === "serif" ? "sans" : "serif";
      applyLook();
      savePrefs();
    });
    const widthBtn = button(ic('<path d="M4 12h16M7 9l-3 3 3 3M17 9l3 3-3 3"/>'), "Wider or narrower text", () => {
      prefs.width = prefs.width >= 860 ? 560 : prefs.width + 150;
      applyLook();
      savePrefs();
    }, "icon");
    const swatches = Object.entries(THEMES).map(([name, t]) => {
      const b = button("", `${name[0].toUpperCase()}${name.slice(1)} theme`, () => {
        prefs.theme = name;
        applyLook();
        savePrefs();
      }, "sw");
      b.dataset.theme = name;
      b.style.background = t.bg;
      return b;
    });
    const listenBtn = button(`${icon("play", 14)} Listen`, "Read the article aloud", () => toggleListen(), "listen");
    const stopBtn = button(icon("stop", 14), "Stop reading aloud", () => stopSpeech(), "icon");
    stopBtn.hidden = true;
    const rateSel = h("select", { "aria-label": "Reading speed", title: "Reading speed" },
      ...[0.75, 1, 1.25, 1.5, 1.75, 2, 2.5].map((r) => h("option", { value: String(r), text: `${r}×` })));
    rateSel.value = String(prefs.rate);
    const voiceSel = h("select", { "aria-label": "Voice", title: "Voice" });
    const info = h("span", { class: "info", text: `${words.toLocaleString()} words` });
    const bar = h("div", { class: "rbar" }, closeBtn, h("span", { class: "sep" }), smaller, bigger, fontBtn, widthBtn, h("span", { class: "sep" }), ...swatches,
      h("span", { class: "grow" }), info, voiceSel, rateSel, stopBtn, listenBtn);
    reader.append(bar, article);
    shadow.append(reader);

    const applyLook = () => {
      const t = THEMES[prefs.theme];
      for (const [k, v] of Object.entries({ bg: t.bg, ink: t.ink, muted: t.muted, line: t.line, accent: t.accent, hl: t.hl, bar: t.bar })) reader.style.setProperty(`--r-${k}`, v);
      reader.style.setProperty("--r-font", FONTS[prefs.font] || FONTS.serif);
      reader.style.setProperty("--r-size", `${prefs.size}px`);
      reader.style.setProperty("--r-width", `${prefs.width}px`);
      host.style.colorScheme = prefs.theme === "dark" ? "dark" : "light";
      swatches.forEach((s) => s.classList.toggle("on", s.dataset.theme === prefs.theme));
      fontBtn.style.fontFamily = prefs.font === "serif" ? FONTS.serif : FONTS.sans;
    };
    const setSize = (d) => {
      prefs.size = Math.max(14, Math.min(32, prefs.size + d));
      applyLook();
      savePrefs();
    };
    applyLook();

    // Keep the page underneath from scrolling.
    const prevOverflow = document.documentElement.style.getPropertyValue("overflow");
    const prevPriority = document.documentElement.style.getPropertyPriority("overflow");
    document.documentElement.style.setProperty("overflow", "hidden", "important");
    reader.focus();

    // ---------------------------------------------------------- listen
    const synth = window.speechSynthesis;
    let voices = [];
    const fillVoices = () => {
      voices = synth?.getVoices?.() || [];
      const lang = (document.documentElement.lang || navigator.language || "en").slice(0, 2).toLowerCase();
      const sorted = [...voices].sort((a, b) => Number(b.lang.toLowerCase().startsWith(lang)) - Number(a.lang.toLowerCase().startsWith(lang)) || Number(b.localService) - Number(a.localService));
      voiceSel.textContent = "";
      voiceSel.append(h("option", { value: "", text: "Default voice" }));
      for (const v of sorted) voiceSel.append(h("option", { value: v.voiceURI, text: `${v.name} (${v.lang})` }));
      voiceSel.value = voices.some((v) => v.voiceURI === prefs.voice) ? prefs.voice : "";
      voiceSel.hidden = !voices.length;
    };
    fillVoices();
    synth?.addEventListener?.("voiceschanged", fillVoices);

    const blocks = [...article.querySelectorAll(BLOCKS)].filter((el) => !el.closest(".site, .byline") && !el.querySelector(BLOCKS) && el.textContent.trim().length > 1);
    blocks.unshift(article.querySelector("h1.title"));
    let index = -1;
    let parts = [];
    let part = 0;
    let state = "idle"; // idle | playing | paused
    let token = 0;
    let failures = 0;

    const mark = () => {
      article.querySelectorAll(".reading").forEach((el) => el.classList.remove("reading"));
      const el = blocks[index];
      if (!el) return;
      el.classList.add("reading");
      const r = el.getBoundingClientRect();
      if (r.top < 70 || r.bottom > innerHeight - 40) el.scrollIntoView({ block: "center", behavior: "smooth" });
    };
    const setState = (s) => {
      state = s;
      article.classList.toggle("listening", s !== "idle");
      stopBtn.hidden = s === "idle";
      listenBtn.innerHTML = s === "playing" ? `${icon("pause", 14)} Pause` : s === "paused" ? `${icon("play", 14)} Resume` : `${icon("play", 14)} Listen`;
      reader.dataset.speech = s;
    };
    const speakPart = () => {
      if (state !== "playing") return;
      if (index >= blocks.length) {
        stopSpeech();
        toast("Finished reading.");
        return;
      }
      if (part >= parts.length) {
        index += 1;
        if (index >= blocks.length) {
          speakPart();
          return;
        }
        parts = chunks(blocks[index].textContent.replace(/\s+/g, " ").trim());
        part = 0;
        mark();
        speakPart();
        return;
      }
      if (!synth) {
        toast("This browser can't read aloud.");
        stopSpeech();
        return;
      }
      const u = new SpeechSynthesisUtterance(parts[part]);
      u.rate = Number(rateSel.value) || 1;
      const voice = voices.find((v) => v.voiceURI === voiceSel.value);
      if (voice) {
        u.voice = voice;
        u.lang = voice.lang;
      } else if (document.documentElement.lang) u.lang = document.documentElement.lang;
      const mine = token;
      u.onend = () => {
        if (mine !== token) return;
        part += 1;
        speakPart();
      };
      u.onstart = () => {
        failures = 0;
      };
      u.onerror = (e) => {
        if (mine !== token || e.error === "interrupted" || e.error === "canceled") return;
        failures += 1;
        reader.dataset.speechError = e.error || "error";
        // One bad sentence is skipped; if speech itself doesn't work, say so instead of racing to the end.
        if (failures >= 2 || e.error === "not-allowed" || e.error === "synthesis-unavailable" || e.error === "audio-hardware") {
          token += 1;
          synth.cancel();
          setState("paused");
          toast(e.error === "not-allowed" ? "Click Listen again to start reading aloud." : "Your computer's voices didn't answer. Try another voice.");
          return;
        }
        part += 1;
        speakPart();
      };
      synth.speak(u);
    };
    const playFrom = (i) => {
      token += 1;
      synth?.cancel();
      index = Math.max(0, i);
      parts = chunks(blocks[index].textContent.replace(/\s+/g, " ").trim());
      part = 0;
      setState("playing");
      mark();
      speakPart();
    };
    const toggleListen = () => {
      if (state === "idle") {
        // Start where the reader is looking.
        const first = blocks.findIndex((el) => el.getBoundingClientRect().bottom > 80);
        playFrom(first > 0 ? first : 0);
      } else if (state === "playing") {
        synth?.pause();
        setState("paused");
      } else {
        setState("playing");
        if (synth?.paused) synth.resume();
        else speakPart();
      }
    };
    function stopSpeech() {
      token += 1;
      synth?.cancel();
      setState("idle");
      article.querySelectorAll(".reading").forEach((el) => el.classList.remove("reading"));
    }
    rateSel.addEventListener("change", () => {
      prefs.rate = Number(rateSel.value);
      savePrefs();
      if (state === "playing") playFrom(index);
    });
    voiceSel.addEventListener("change", () => {
      prefs.voice = voiceSel.value;
      savePrefs();
      if (state === "playing") playFrom(index);
    });
    article.addEventListener("click", (e) => {
      if (state === "idle" || e.target.closest("a")) return;
      const el = e.target.closest(BLOCKS);
      const i = blocks.findIndex((b) => b === el || b.contains(el) || el?.contains(b));
      if (i >= 0) playFrom(i);
    });
    reader.addEventListener("keydown", (e) => {
      if (e.key === " " && e.target === reader) {
        e.preventDefault();
        toggleListen();
      }
    });
    setState("idle");

    return {
      stop() {
        stopSpeech();
        synth?.removeEventListener?.("voiceschanged", fillVoices);
        if (prevOverflow) document.documentElement.style.setProperty("overflow", prevOverflow, prevPriority);
        else document.documentElement.style.removeProperty("overflow");
        host.remove();
      }
    };
  };

  globalThis.SimplTools.register("reader", { start });
})();
