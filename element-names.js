// Plain-English names for hidden elements.
// Used by the picker (content.js) to name what you just hid, and by the settings
// page to name older entries that were saved before names existed. No network,
// no AI: everything here is cheap string work. AI naming is optional and lives in
// ai-background.js (SIMPL_AI_NAME_ELEMENTS).
(() => {
  if (globalThis.SimplNames) {
    return;
  }

  // Words that describe layout or styling, not what the thing is.
  const NOISE = new Set(`
    a an the and or of to in on for with by is are be it its this that your my our
    div span el elem element node item0 wrapper wrap wrp inner outer container cont ctr
    content contents body root main-inner holder box view module component comp widget
    layout grid row col cols column columns flex flexbox block inline cell
    full width height size sizing spacing space gap margin padding pad mt mb ml mr pt pb pl pr mx my px py
    top bottom left right center centre middle start end align aligned
    none base small medium large xl lg md sm xs xxl mini micro tiny big
    js is has no not can show shown visible hidden hide active inactive enabled disabled selected open
    clearfix clear float pull push fixed sticky absolute relative static
    text font bold italic color colour bg background dark light theme primary secondary tertiary
    default style styled styles css scss global local desktop mobile tablet responsive
    first last odd even new old v1 v2 v3 x y z
    ytd ytm yt renderer render rendered
    ui ux
  `.trim().split(/\s+/));

  // Generic structure words: kept only when nothing better is left.
  const WEAK = new Set(["section", "area", "region", "group", "part", "wrapper", "panel", "list", "items", "item", "unit", "slot", "zone", "frame"]);

  const WORDS = {
    nav: "navigation", navbar: "navigation bar", navigation: "navigation", menu: "menu", menubar: "menu bar",
    btn: "button", button: "button", img: "image", image: "image", pic: "picture", thumb: "thumbnail", thumbnail: "thumbnail",
    hdr: "header", header: "header", masthead: "header", ftr: "footer", footer: "footer",
    sidebar: "sidebar", aside: "sidebar", rail: "sidebar", sidenav: "side menu",
    modal: "popup", popup: "popup", popover: "popup", dialog: "popup", overlay: "overlay", lightbox: "popup",
    toast: "notification", notif: "notification", notification: "notification", alert: "alert",
    ad: "ad", ads: "ads", advert: "ad", advertisement: "ad", adslot: "ad", adunit: "ad", dfp: "ad", gpt: "ad", adsense: "ad",
    sponsor: "sponsored", sponsored: "sponsored", promo: "promo", promoted: "promoted", promotion: "promo",
    cta: "call to action", newsletter: "newsletter", subscribe: "subscribe box", signup: "sign-up box",
    cookie: "cookie", cookies: "cookie", consent: "consent", gdpr: "consent", banner: "banner",
    carousel: "carousel", slider: "slider", swiper: "slider", slideshow: "slideshow", hero: "hero banner",
    feed: "feed", shelf: "shelf", recs: "recommendations", reco: "recommendations", recommendations: "recommendations",
    related: "related", trending: "trending", suggested: "suggested", suggestions: "suggestions",
    comment: "comment", comments: "comments", reply: "reply", replies: "replies", review: "review", reviews: "reviews",
    chat: "chat", livechat: "live chat", widget: "widget", search: "search", searchbar: "search bar",
    result: "result", results: "results", card: "card", cards: "cards", tile: "tile", tiles: "tiles",
    video: "video", player: "player", short: "short", shorts: "shorts", reel: "reel", reels: "reels", story: "story", stories: "stories",
    social: "social", share: "share", sharing: "share buttons", follow: "follow", like: "like",
    breadcrumb: "breadcrumbs", breadcrumbs: "breadcrumbs", pagination: "page numbers", pager: "page numbers",
    tooltip: "tooltip", badge: "badge", chip: "chip", chips: "chips", tag: "tag", tags: "tags",
    logo: "logo", icon: "icon", avatar: "avatar", profile: "profile", account: "account",
    cart: "cart", basket: "cart", checkout: "checkout", price: "price", deal: "deal", deals: "deals", offer: "offer", offers: "offers",
    paywall: "paywall", upsell: "upsell", upgrade: "upgrade", premium: "premium",
    title: "title", heading: "heading", headline: "headline", caption: "caption", desc: "description", description: "description",
    footnote: "footnote", disclaimer: "disclaimer", legal: "legal text", copyright: "copyright",
    survey: "survey", feedback: "feedback", rating: "rating", stars: "stars", nps: "survey",
    app: "app", download: "download", install: "install", notice: "notice", announcement: "announcement",
    trc: "ad", taboola: "Taboola ads", outbrain: "Outbrain ads", ob: "Outbrain ads"
  };

  const TAG_NOUNS = {
    nav: "navigation", header: "header", footer: "footer", aside: "sidebar", main: "main content",
    section: "section", article: "article", form: "form", img: "image", picture: "image", svg: "icon",
    video: "video", audio: "audio player", iframe: "embedded frame", button: "button", a: "link",
    ul: "list", ol: "list", li: "list item", dl: "list", table: "table", tr: "table row", td: "table cell",
    h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading",
    p: "paragraph", blockquote: "quote", figure: "figure", figcaption: "caption", dialog: "popup",
    input: "input box", textarea: "text box", select: "dropdown", label: "label", details: "expandable section",
    span: "text", label_: "label", div: "block", ins: "ad slot"
  };

  const ROLE_NOUNS = {
    banner: "header", navigation: "navigation", contentinfo: "footer", complementary: "sidebar",
    dialog: "popup", alertdialog: "popup", alert: "alert", search: "search bar", region: "section",
    menu: "menu", menubar: "menu bar", toolbar: "toolbar", tablist: "tabs", tab: "tab", feed: "feed",
    article: "article", listitem: "list item", list: "list", img: "image", button: "button", link: "link",
    heading: "heading", status: "status message", marquee: "ticker", timer: "timer", tooltip: "tooltip"
  };

  const PHRASES = [
    [/\bresult item\b|\bsearch result item\b|^results?$/, "search result"],
    [/\bnavigation footer\b/, "footer"],
    [/\bnavigation header\b/, "header"],
    [/\bcookie (banner|consent|notice|popup)\b|\bconsent (banner|popup)\b/, "cookie banner"],
    [/\bad ad\b/, "ad"],
    [/\bsponsored ad\b|\bad sponsored\b/, "sponsored ad"],
    [/\bpromo promo\b/, "promo"],
    [/^sponsored$/, "sponsored post"],
    [/^promoted$/, "promoted post"]
  ];

  const clip = (value, max) => {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    if (text.length <= max) {
      return text;
    }
    const cut = text.slice(0, max);
    const space = cut.lastIndexOf(" ");
    return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
  };

  const capitalize = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);

  const looksHashed = (token) =>
    token.length > 4 && /\d/.test(token) && /[a-z]/i.test(token) && !/^(h[1-6]|v\d|mp4|3d|4k|2fa|x\d+)$/i.test(token);

  // "navFooterCardContent" / "s-result-item" / "ytd_rich_shelf" -> ["nav", "footer", "card", "content"]
  const splitWords = (raw) =>
    String(raw || "")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .split(/[^A-Za-z0-9]+/)
      .map((part) => part.toLowerCase())
      .filter(Boolean);

  const meaningfulWords = (rawTokens) => {
    const words = [];
    for (const raw of rawTokens) {
      if (looksHashed(raw)) {
        continue;
      }
      for (const word of splitWords(raw)) {
        if (word.length < 2 && word !== "a") {
          continue;
        }
        if (/^\d+$/.test(word) || NOISE.has(word) || looksHashed(word)) {
          continue;
        }
        if (word.length <= 2 && !WORDS[word]) {
          continue;
        }
        const mapped = WORDS[word] || word;
        if (!words.includes(mapped)) {
          words.push(mapped);
        }
      }
    }
    return words;
  };

  const tidyPhrase = (words) => {
    let list = [...words];
    const strong = list.filter((word) => !WEAK.has(word));
    if (strong.length) {
      list = list.filter((word) => !WEAK.has(word) || word === "list" && strong.length < 2);
    }
    if (list.some((word) => /^(footer|header|sidebar)$/.test(word))) {
      list = list.filter((word) => word !== "navigation");
    }
    // Keep it short: the last words in a class name are usually the most specific.
    if (list.length > 4) {
      list = list.slice(-4);
    }
    let phrase = list.join(" ");
    for (const [pattern, replacement] of PHRASES) {
      phrase = phrase.replace(pattern, replacement);
    }
    return phrase.replace(/\s+/g, " ").trim();
  };

  const pluralize = (phrase) => {
    if (!phrase || /s$/i.test(phrase) || /\b(in|of|below|above|under|on|for)\b|ed$/i.test(phrase) || /\b(content|navigation|info|news|chat|feedback|legal text|copyright)$/i.test(phrase)) {
      return phrase;
    }
    if (/f$/i.test(phrase)) {
      return `${phrase.slice(0, -1)}ves`;
    }
    if (/y$/i.test(phrase) && !/[aeiou]y$/i.test(phrase)) {
      return `${phrase.slice(0, -1)}ies`;
    }
    if (/(x|ch|sh)$/i.test(phrase)) {
      return `${phrase}es`;
    }
    return `${phrase}s`;
  };

  // ---------------------------------------------------------------- selector-only

  const parseSelector = (selector) => {
    // Use the last compound (the element itself), but borrow words from ancestors
    // if the last part says nothing useful.
    const compounds = String(selector || "")
      .split(/\s*[>+~]\s*|\s+/)
      .map((part) => part.trim())
      .filter(Boolean);
    return compounds.map((compound) => {
      const tag = (compound.match(/^[a-z][a-z0-9-]*/i) || [""])[0].toLowerCase();
      const tokens = [];
      for (const match of compound.matchAll(/[.#]((?:\\.|[A-Za-z0-9_-])+)/g)) {
        tokens.push(match[1].replace(/\\/g, ""));
      }
      for (const match of compound.matchAll(/\[\s*([a-z-]+)\s*[~|^$*]?=\s*["']?([^"'\]]*)["']?\s*\]/gi)) {
        const attr = match[1].toLowerCase();
        if (attr === "role") {
          tokens.push(ROLE_NOUNS[match[2].toLowerCase()] || match[2]);
        } else if (/label|title|alt|testid|test-id|cy|name|component/.test(attr)) {
          tokens.push(match[2]);
        } else if (/^data-ad/.test(attr)) {
          tokens.push("ad");
        }
      }
      if (tag.includes("-")) {
        tokens.push(tag);
      }
      return { tag, tokens };
    });
  };

  const fromSelector = (selector, { count = 0 } = {}) => {
    const parts = parseSelector(selector);
    if (!parts.length) {
      return "Hidden element";
    }
    const last = parts[parts.length - 1];
    let phrase = tidyPhrase(meaningfulWords(last.tokens));
    const tagNoun = TAG_NOUNS[last.tag] || "";

    if (!phrase) {
      // Borrow from the closest ancestor that has meaningful words.
      for (let index = parts.length - 2; index >= 0 && !phrase; index -= 1) {
        const ancestor = tidyPhrase(meaningfulWords(parts[index].tokens));
        if (ancestor) {
          phrase = `${tagNoun && tagNoun !== "block" ? tagNoun : "part"} in ${ancestor}`;
        }
      }
    } else if (tagNoun && /^(heading|image|link|button|video|list|table|form|paragraph|input box|dropdown)$/.test(tagNoun) && !phrase.includes(tagNoun)) {
      phrase = `${phrase} ${tagNoun}`;
    }

    if (!phrase) {
      phrase = tagNoun && tagNoun !== "block" ? tagNoun : "hidden element";
    }

    return capitalize(count > 1 ? pluralize(phrase) : phrase);
  };

  // ---------------------------------------------------------------- live element

  const visibleText = (node, max = 200) => {
    try {
      return clip(node?.innerText || node?.textContent || "", max);
    } catch {
      return clip(node?.textContent || "", max);
    }
  };

  const firstHeading = (element) => {
    if (/^h[1-6]$/.test(element.localName)) {
      return visibleText(element, 70);
    }
    const heading = element.querySelector?.("h1, h2, h3, h4, h5, h6, [role='heading'], legend, figcaption, caption");
    return heading ? visibleText(heading, 70) : "";
  };

  const ownLabel = (element) => {
    const label =
      element.getAttribute?.("aria-label") ||
      element.getAttribute?.("title") ||
      (element.localName === "img" ? element.getAttribute("alt") : "") ||
      "";
    if (label) {
      return clip(label, 60);
    }
    const labelledBy = element.getAttribute?.("aria-labelledby");
    if (labelledBy) {
      const target = element.ownerDocument?.getElementById(labelledBy.split(/\s+/)[0]);
      if (target) {
        return visibleText(target, 60);
      }
    }
    return "";
  };

  const AD_TEXT = /^(sponsored|advertisement|ad|ads|promoted|anzeige|publicité|publicidad|patrocinado)\b/i;
  const AD_TOKEN = /(^|[^a-z])(ad|ads|advert|advertisement|adslot|adunit|adsense|dfp|gpt|sponsor|sponsored|promoted|taboola|outbrain)([^a-z]|$)/i;

  const elementTokens = (element) => {
    const tokens = [];
    if (element.id) tokens.push(element.id);
    for (const name of element.classList || []) tokens.push(name);
    if (element.localName.includes("-")) tokens.push(element.localName);
    for (const attr of ["data-testid", "data-test-id", "data-component", "data-module", "data-cy"]) {
      const value = element.getAttribute(attr);
      if (value && value.length < 60) tokens.push(value);
    }
    return tokens;
  };

  const iframeName = (element) => {
    try {
      const host = new URL(element.src, location.href).hostname.replace(/^www\./, "");
      if (/youtube|youtu\.be/.test(host)) return "YouTube video";
      if (/vimeo/.test(host)) return "Vimeo video";
      if (/doubleclick|googlesyndication|adservice|amazon-adsystem|adnxs|taboola|outbrain/.test(host)) return "Ad";
      if (/twitter|x\.com/.test(host)) return "Embedded post";
      if (/facebook/.test(host)) return "Facebook widget";
      return host ? `Embedded ${host}` : "Embedded frame";
    } catch {
      return "Embedded frame";
    }
  };

  // Returns { name, detail, sample } where name is the plain-English kind of thing
  // ("Footer cards"), detail is a short quote from it ("Your Orders") and sample is
  // a longer snippet kept for optional AI naming.
  const fromElement = (element, { count = 1 } = {}) => {
    if (!element || element.nodeType !== 1) {
      return { name: "Hidden element", detail: "", sample: "" };
    }

    const tag = element.localName;
    const role = (element.getAttribute("role") || "").toLowerCase();
    const tokens = elementTokens(element);
    const text = visibleText(element, 240);
    const heading = firstHeading(element);
    const label = ownLabel(element);

    let phrase = tidyPhrase(meaningfulWords(tokens));
    const landmark = ROLE_NOUNS[role] || (["nav", "header", "footer", "aside", "dialog", "form", "video", "img", "picture", "svg", "iframe", "button", "table"].includes(tag) ? TAG_NOUNS[tag] : "");
    const tagNoun = TAG_NOUNS[tag] || "";

    const isAd =
      tokens.some((token) => AD_TOKEN.test(token.replace(/([a-z])([A-Z])/g, "$1-$2"))) ||
      AD_TEXT.test(text) ||
      /^(sponsored|advertisement)$/i.test(label);

    if (tag === "iframe") {
      phrase = iframeName(element).toLowerCase();
    } else if (isAd && !/\bad|sponsored|promo/.test(phrase)) {
      phrase = AD_TEXT.test(text) && /^sponsored/i.test(text) ? "sponsored post" : "ad";
    }

    if (!phrase) {
      phrase = landmark || "";
    } else if (landmark && !phrase.includes(landmark) && /^(heading|image|video|button|form|table|popup)$/.test(landmark)) {
      phrase = `${phrase} ${landmark}`;
    }

    if (!phrase && /^h[1-6]$/.test(tag)) {
      phrase = "heading";
    }
    if (!phrase) {
      phrase = tagNoun && !/^(block|text)$/.test(tagNoun) ? tagNoun : "section";
    }

    let detail = label || heading || "";
    if (!detail && text && text.length <= 60) {
      detail = text;
    }
    if (!detail && text) {
      detail = clip(text, 48);
    }
    if (detail && phrase.toLowerCase().includes(detail.toLowerCase())) {
      detail = "";
    }

    const name = capitalize(count > 1 ? pluralize(phrase) : phrase).replace(/^Youtube/, "YouTube");
    const sample = clip([label, heading, text].filter(Boolean).join(" | "), 240);
    return { name, detail: clip(detail, 60), sample };
  };

  // What to show in lists: the saved name (AI or picker), otherwise derive one.
  const display = (rule = {}) => {
    const name = String(rule.name || "").trim() || fromSelector(rule.selector, { count: rule.matchCount || 0 });
    const detail = String(rule.detail || "").trim();
    return { name, detail, full: detail ? `${name} · “${detail}”` : name };
  };

  globalThis.SimplNames = Object.freeze({
    fromSelector,
    fromElement,
    display,
    clip,
    _splitWords: splitWords
  });
})();
