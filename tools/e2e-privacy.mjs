// End-to-end checks for cookie banner auto-reject, the privacy report, Focus mode, the YouTube
// distraction hider, the tab manager, reader mode, the font finder and screenshot markup.
// Run: node tools/e2e-privacy.mjs [screenshot-dir]
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.argv[2] || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const PORT = 39000 + Math.floor(Math.random() * 900);
let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} - ${name}${detail ? `  (${detail})` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A copy of the extension with the privacy report's optional permission granted up front.
const copy = mkdtempSync(join(tmpdir(), "simpl-privacy-ext-"));
const skip = new Set([".git", "dist", "node_modules", "tools"]);
cpSync(ROOT, copy, { recursive: true, filter: (src) => !skip.has(basename(src)) });
const manifest = JSON.parse(readFileSync(join(copy, "manifest.json"), "utf8"));
manifest.permissions.push("declarativeNetRequestFeedback");
manifest.optional_permissions = manifest.optional_permissions.filter((p) => p !== "declarativeNetRequestFeedback");
writeFileSync(join(copy, "manifest.json"), JSON.stringify(manifest, null, 2));

const html = (title, body, head = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${head}<style>
body{font:16px/1.5 system-ui;margin:0;padding:24px 32px} .fixed{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #ccc;padding:18px;z-index:9999}
</style></head><body>${body}</body></html>`;
const PARA = "Pilots learn to read the weather long before they learn to fly. Clouds tell you about the air: how stable it is, where it rises and where it sinks. ";
const PAGES = {
  "/onetrust": html("OneTrust", `<p>Content</p><div id="onetrust-consent-sdk"><div id="onetrust-banner-sdk" class="fixed">We use cookies to give you the best experience.
    <button id="onetrust-accept-btn-handler" onclick="window.choice='accept'">Accept All Cookies</button>
    <button id="onetrust-pc-btn-handler">Cookie Settings</button>
    <button id="onetrust-reject-all-handler" onclick="window.choice='reject';document.getElementById('onetrust-banner-sdk').style.display='none'">Reject All</button></div></div>`),
  "/generic": html("Generic", `<p>Content</p><div class="site-notice fixed">This website uses cookies to improve your experience and for marketing.
    <button onclick="window.choice='accept';this.parentNode.remove()">Accept</button> <button onclick="window.choice='reject';this.parentNode.remove()">Decline</button></div>`),
  "/german": html("German", `<p>Inhalt</p><div role="dialog" class="fixed">Wir verwenden Cookies und brauchen Ihre Einwilligung.
    <a href="#" onclick="window.choice='accept';this.parentNode.remove();return false">Alle akzeptieren</a> <a href="#" onclick="window.choice='reject';this.parentNode.remove();return false">Nur notwendige Cookies</a></div>`),
  "/manage": html("Manage", `<p>Content</p>
    <div id="cookie-law" class="fixed">We use cookies for analytics and ads. <button onclick="window.choice='accept';this.parentNode.remove()">Accept all</button>
      <button onclick="document.getElementById('prefs').hidden=false;this.parentNode.remove()">Manage preferences</button></div>
    <div id="prefs" role="dialog" hidden style="position:fixed;top:20%;left:20%;background:#fff;padding:20px;border:1px solid #999">
      <h3>Your cookie choices</h3>
      <label><input type="checkbox" checked disabled> Strictly necessary</label><br>
      <label><input id="an" type="checkbox" checked> Analytics</label><br>
      <label><input id="mk" type="checkbox" checked> Marketing</label><br>
      <button onclick="window.choice='all'">Allow all</button>
      <button onclick="window.choice=JSON.stringify({an:an.checked,mk:mk.checked});prefs.hidden=true">Save my choices</button></div>`),
  "/acceptonly": html("Accept only", `<p>Content</p><div class="cookie-wall fixed">This site uses cookies. By continuing you accept them.
    <button onclick="window.choice='accept';this.parentNode.remove()">OK, got it</button></div>`, "<style>html,body{overflow:hidden}</style>"),
  "/uc": html("Usercentrics", `<p>Content</p><div id="usercentrics-root"></div><script>
    const sr = document.getElementById('usercentrics-root').attachShadow({mode:'open'});
    sr.innerHTML = '<div style="position:fixed;bottom:0;left:0;right:0;background:#fff;padding:16px">We use cookies and similar technologies with your consent. <button data-testid="uc-accept-all-button">Accept All</button><button data-testid="uc-deny-all-button">Deny</button></div>';
    sr.querySelector('[data-testid=uc-deny-all-button]').onclick = () => { window.choice = 'reject'; sr.innerHTML = ''; };
    sr.querySelector('[data-testid=uc-accept-all-button]').onclick = () => { window.choice = 'accept'; };
  </script>`),
  "/frame": html("Frame", `<p>Content</p><iframe src="http://cmp.simpl-test.com/spframe" style="position:fixed;bottom:0;left:0;width:100%;height:160px;border:0"></iframe>
    <script>addEventListener('message', (e) => { if (e.data && e.data.choice) window.choice = e.data.choice; });</script>`),
  "/spframe": html("CMP", `<div class="message-container"><p>We and our partners store and access information on your device (cookies) with your consent.</p>
    <button title="Accept" onclick="parent.postMessage({choice:'accept'},'*')">Accept</button>
    <button class="sp_choice_type_REJECT_ALL" title="Reject all" onclick="parent.postMessage({choice:'reject'},'*')">Reject all</button></div>`),
  "/terms": html("Terms", `<p>Content</p><div role="dialog" class="fixed" id="tos">By using this site you agree to our Terms of Service. <button onclick="window.choice='agree'">I agree</button></div>`),
  "/tracker": html("Tracker", `<p>Article</p><script src="http://www.google-analytics.com/analytics.js"></script><img src="http://ad.doubleclick.net/x.gif">`),
  "/distract": html("Distracting site", "<h1>Endless feed</h1>"),
  "/article": html("How clouds work – Sky Blog", `<header><nav><a href="/">Home</a> <a href="/about">About</a> <a href="/shop">Shop</a></nav></header>
    <main><article><h1 style="font-family:'Fancy Missing Font', serif">How clouds work</h1><p class="byline">By Ada Sky</p>
    <p>${PARA.repeat(3)}</p><h2>Cumulus</h2><p>${PARA.repeat(2)}</p><p><img src="/cloud.svg" alt="A cloud" width="400" height="200"></p>
    <p><span id="mono" style="font-family:NoSuchFontAtAll, monospace;color:#123456;background:#fedcba">Some code-looking text here</span></p>
    <ul><li>Cumulus are puffy.</li><li>Stratus are flat.</li></ul><blockquote>Look up more often.</blockquote><p>${PARA.repeat(2)}</p></article>
    <aside class="sidebar"><h3>Related</h3><a href="/x">Ten weird clouds</a></aside></main><footer class="footer">© Sky Blog · <a href="/privacy">Privacy</a></footer>`),
  "/cloud.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#bae6fd"/><circle cx="200" cy="110" r="60" fill="#fff"/></svg>'
};
const YT = (path) => html("YouTube", `<ytd-app><ytd-browse page-subtype="home"><ytd-rich-grid-renderer id="grid"><div id="contents" class="ytd-rich-grid-renderer">Recommended videos</div></ytd-rich-grid-renderer></ytd-browse>
  <ytd-reel-shelf-renderer id="shorts">Shorts shelf</ytd-reel-shelf-renderer>
  <ytd-watch-flexy><div id="secondary"><div id="related">Up next</div></div></ytd-watch-flexy>
  <ytd-comments id="comments">Comments</ytd-comments><p id="path">${path}</p></ytd-app>`);

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const host = url.hostname;
  if (/youtube\.com$/.test(host)) {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(YT(url.pathname + url.search));
    return;
  }
  const body = PAGES[url.pathname];
  if (body) {
    res.writeHead(200, { "content-type": url.pathname.endsWith(".svg") ? "image/svg+xml" : "text/html" });
    res.end(body);
    return;
  }
  res.writeHead(200, { "content-type": url.pathname.endsWith(".js") ? "text/javascript" : "text/plain" });
  res.end(url.pathname.endsWith(".js") ? "window.__trackerLoaded = true;" : "x");
});

const main = async () => {
  await new Promise((done) => server.listen(PORT, done));
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "simpl-privacy-")), {
    channel: "chromium",
    headless: true,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: SHOTS ? 2 : 1,
    acceptDownloads: true,
    args: [
      `--disable-extensions-except=${copy}`,
      `--load-extension=${copy}`,
      `--host-resolver-rules=MAP * 127.0.0.1:${PORT}, EXCLUDE localhost`,
      "--no-proxy-server"
    ]
  });
  const errors = [];
  const watch = (p, name) => {
    p.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
    p.on("console", (m) => {
      if (m.type() === "error" && /simpl|toolkit|privacy|chrome-extension/i.test(m.text() + (m.location()?.url || ""))) errors.push(`${name} console: ${m.text()}`);
    });
  };
  try {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent("serviceworker");
    const extensionId = new URL(worker.url()).host;
    const ext = (path) => `chrome-extension://${extensionId}/${path}`;
    await worker.evaluate(() => chrome.storage.local.set({ simpl_ui_prefs: { vanish: "instant" } }));
    for (let i = 0; i < 60; i += 1) {
      if ((await worker.evaluate(() => chrome.storage.local.get("simpl_filter_status"))).simpl_filter_status) break;
      await sleep(500);
    }
    // youtube.com is HSTS-preloaded (https only), so Playwright answers it.
    await context.route(/^https:\/\/www\.youtube\.com\//, (route) => {
      const u = new URL(route.request().url());
      return route.fulfill({ status: 200, contentType: "text/html", body: YT(u.pathname + u.search) });
    });
    const run = (tool, url) => worker.evaluate(async ({ t, u }) => {
      const tab = (await chrome.tabs.query({})).filter((x) => (x.url || "").startsWith(u) && !x.discarded).at(-1);
      return self.SimplToolsBackground.runTool(t, tab, {});
    }, { t: tool, u: url });
    const inShadow = (p, tool, sel) => p.locator(`simpl-tool-ui[data-tool="${tool}"]`).locator(sel);

    // ------------------------------------------------ cookie banners
    const page = await context.newPage();
    watch(page, "web");
    const choiceOn = async (path, wait = 4000) => {
      await page.goto(`http://news.simpl-test.com${path}`);
      const end = Date.now() + wait;
      while (Date.now() < end) {
        const c = await page.evaluate(() => window.choice);
        if (c) return c;
        await sleep(150);
      }
      return page.evaluate(() => window.choice);
    };
    check("OneTrust banner rejected", (await choiceOn("/onetrust")) === "reject");
    check("generic banner declined", (await choiceOn("/generic")) === "reject");
    check("German banner: only necessary", (await choiceOn("/german")) === "reject");
    const managed = await choiceOn("/manage", 6000);
    check("settings route switches optional cookies off and saves", managed === JSON.stringify({ an: false, mk: false }), managed);
    check("Usercentrics (shadow DOM) denied", (await choiceOn("/uc")) === "reject");
    check("consent iframe (other site) rejected", (await choiceOn("/frame", 6000)) === "reject");
    await choiceOn("/acceptonly", 2500);
    const wall = await page.evaluate(() => ({ choice: window.choice, hidden: getComputedStyle(document.querySelector(".cookie-wall")).display === "none", overflow: getComputedStyle(document.documentElement).overflow }));
    check("accept-only banner hidden, not accepted, scrolling back", !wall.choice && wall.hidden && wall.overflow !== "hidden", JSON.stringify(wall));
    await choiceOn("/terms", 2500);
    const terms = await page.evaluate(() => ({ choice: window.choice, shown: getComputedStyle(document.getElementById("tos")).display !== "none" }));
    check("non-cookie dialog left alone", !terms.choice && terms.shown, JSON.stringify(terms));
    await worker.evaluate(() => chrome.storage.local.set({ simpl_privacy_prefs: { cookieReject: false } }));
    check("switch off: banner left alone", (await choiceOn("/generic", 2000)) === undefined);
    await worker.evaluate(() => chrome.storage.local.set({ simpl_privacy_prefs: { cookieReject: true, cookieAllowSites: ["simpl-test.com"] } }));
    check("allowed site: banner left alone", (await choiceOn("/generic", 2000)) === undefined);
    await worker.evaluate(() => chrome.storage.local.remove("simpl_privacy_prefs"));

    // ------------------------------------------------ privacy report
    await page.goto("http://news.simpl-test.com/tracker");
    await sleep(1200);
    const reportPage = await context.newPage();
    watch(reportPage, "report");
    await reportPage.goto(ext("privacy/report.html?site=news.simpl-test.com"));
    await reportPage.waitForFunction(() => Number(document.getElementById("tTotal").textContent.replace(/\D/g, "")) > 0, null, { timeout: 10000 }).catch(() => {});
    const rep = await reportPage.evaluate(() => ({
      total: document.getElementById("tTotal").textContent,
      trackers: document.getElementById("tTrackers").textContent,
      consent: document.getElementById("tConsent").textContent,
      perm: document.getElementById("perm").hidden,
      sites: [...document.querySelectorAll("#sites li[data-host]")].map((li) => li.dataset.host),
      top: document.getElementById("top").innerText
    }));
    check("report counts blocked requests", Number(rep.total.replace(/\D/g, "")) >= 2, rep.total);
    check("report names the tracker", /google-analytics\.com/.test(rep.top), rep.top.slice(0, 120));
    check("report counts refused cookie banners", Number(rep.consent) >= 5, rep.consent);
    check("report lists the site, no permission prompt", rep.sites.includes("news.simpl-test.com") && rep.perm, rep.sites.join(","));
    if (SHOTS) await reportPage.screenshot({ path: join(SHOTS, "privacy-report.png"), fullPage: true });
    await reportPage.close();

    // ------------------------------------------------ focus mode
    const inSched = await worker.evaluate(() => {
      const S = self.SimplPrivacyBackground;
      const at = (d, hm) => {
        const x = new Date(2026, 11, 14 + d); // Mon 14 Dec 2026 + d
        x.setHours(...hm);
        return x;
      };
      const day = { on: true, days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" };
      const night = { on: true, days: [5], start: "22:00", end: "06:00" };
      return [S.inSchedule(day, at(0, [10, 0])), S.inSchedule(day, at(0, [17, 0])), S.inSchedule(day, at(5, [10, 0])), S.inSchedule(night, at(4, [23, 0])), S.inSchedule(night, at(5, [5, 0])), S.inSchedule(night, at(5, [7, 0]))];
    });
    check("schedule maths (weekday hours, overnight)", JSON.stringify(inSched) === JSON.stringify([true, false, false, true, true, false]), JSON.stringify(inSched));
    const opts = await context.newPage();
    watch(opts, "options");
    await opts.goto(ext("options.html#focus"));
    await opts.fill("#focusSite", "https://www.distract.simpl-test.com/feed");
    await opts.click("#focusAddForm button[type=submit]");
    await opts.waitForSelector("#focusSites .source");
    check("site added (cleaned to its host)", (await opts.textContent("#focusSites")).includes("distract.simpl-test.com"));
    await opts.selectOption("#focusMinutes", "25");
    await opts.click("#focusStart");
    await opts.waitForFunction(() => document.getElementById("focusTitle").textContent === "Focus is on");
    if (SHOTS) await opts.screenshot({ path: join(SHOTS, "focus-settings.png"), fullPage: true });
    await page.goto("http://distract.simpl-test.com/distract").catch(() => {});
    await page.waitForURL(/blocked\.html/, { timeout: 5000 }).catch(() => {});
    check("blocked site redirected to the focus page", page.url().startsWith(ext("privacy/blocked.html")), page.url());
    await page.waitForFunction(() => document.getElementById("site")?.textContent === "distract.simpl-test.com", null, { timeout: 3000 }).catch(() => {});
    check("focus page names the site", (await page.textContent("#site").catch(() => "")) === "distract.simpl-test.com");
    if (SHOTS) await page.screenshot({ path: join(SHOTS, "focus-blocked.png") });
    await page.goto("http://news.simpl-test.com/distract");
    check("other sites still open", page.url().startsWith("http://news.simpl-test.com"));
    // An already-open tab on the site is caught when focus starts.
    await opts.click("#focusStop");
    const open = await context.newPage();
    await open.goto("http://distract.simpl-test.com/distract");
    await opts.click("#focusStart");
    await open.waitForURL(/blocked\.html/, { timeout: 5000 }).catch(() => {});
    check("open tab on a blocked site is switched to the focus page", open.url().includes("blocked.html"), open.url());
    await open.click("#break");
    await open.waitForURL(/^http:\/\/distract\.simpl-test\.com/, { timeout: 5000 }).catch(() => {});
    check("5-minute break opens the site", open.url().startsWith("http://distract.simpl-test.com"), open.url());
    await open.close();
    await opts.click("#focusStop");
    // The break is still running; end it so focus is fully off.
    await worker.evaluate(async () => {
      const f = (await chrome.storage.local.get("simpl_focus")).simpl_focus;
      await chrome.storage.local.set({ simpl_focus: { ...f, breakUntil: 0, until: 0 } });
      await self.SimplPrivacyBackground.applyFocus();
    });
    await page.goto("http://distract.simpl-test.com/distract");
    check("site opens again after focus ends", page.url().startsWith("http://distract.simpl-test.com"), page.url());

    // ------------------------------------------------ YouTube hider
    await opts.click("#ytShorts");
    await opts.click("#ytRecs");
    await sleep(300);
    await page.goto("https://www.youtube.com/");
    await sleep(500);
    const yt = await page.evaluate(() => ({
      shorts: getComputedStyle(document.getElementById("shorts")).display,
      related: getComputedStyle(document.getElementById("related")).display,
      comments: getComputedStyle(document.getElementById("comments")).display
    }));
    check("YouTube Shorts and recommendations hidden, comments kept", yt.shorts === "none" && yt.related === "none" && yt.comments !== "none", JSON.stringify(yt));
    await page.goto("https://www.youtube.com/shorts/abc123XYZ");
    await page.waitForURL(/watch\?v=abc123XYZ/, { timeout: 4000 }).catch(() => {});
    check("Shorts link opens as a normal video", page.url().includes("/watch?v=abc123XYZ"), page.url());
    await opts.click("#ytOnlyFocus");
    await sleep(300);
    await page.goto("https://www.youtube.com/");
    await sleep(500);
    check("'only during focus' shows them outside focus time", await page.evaluate(() => getComputedStyle(document.getElementById("shorts")).display !== "none"));

    // ------------------------------------------------ cookie settings on the Ad blocking page
    await opts.goto(ext("options.html#adblock"));
    await opts.waitForSelector("#cookieReject");
    check("cookie banner switch on by default", await opts.isChecked("#cookieReject"));
    await opts.click("#cookieReject");
    await sleep(200);
    check("cookie switch saves", (await worker.evaluate(() => chrome.storage.local.get("simpl_privacy_prefs"))).simpl_privacy_prefs?.cookieReject === false);
    await opts.click("#cookieReject");

    // ------------------------------------------------ tab manager
    const dupA = await context.newPage();
    await dupA.goto("http://news.simpl-test.com/article");
    const dupB = await context.newPage();
    await dupB.goto("http://news.simpl-test.com/article#again");
    const tabsPage = await context.newPage();
    watch(tabsPage, "tabs");
    await tabsPage.goto(ext("toolkit/tabs.html"));
    await tabsPage.waitForSelector(".tabrow");
    check("tab manager finds a duplicate", (await tabsPage.textContent("#stats")).includes("1 duplicate"), await tabsPage.textContent("#stats"));
    await tabsPage.click("#saveAll");
    const saved = await worker.evaluate(async () => (await chrome.storage.local.get("simpl_tab_sessions")).simpl_tab_sessions);
    check("save all tabs as a group", saved?.length === 1 && saved[0].tabs.length >= 3, `${saved?.[0]?.tabs.length} tabs`);
    await tabsPage.click("#dupes");
    await sleep(500);
    check("close duplicates", (await worker.evaluate(async () => (await chrome.tabs.query({})).filter((t) => (t.url || "").includes("/article")).length)) === 1);
    const sleeper = await context.newPage();
    await sleeper.goto("http://news.simpl-test.com/onetrust");
    await tabsPage.bringToFront();
    await tabsPage.click("#sleepAll");
    await sleep(800);
    const discarded = await worker.evaluate(async () => (await chrome.tabs.query({ discarded: true })).length);
    check("suspend other tabs", discarded >= 1, `${discarded} suspended`);
    await worker.evaluate(() => chrome.storage.local.set({ simpl_tab_prefs: { autoSuspend: true, minutes: 5 } }));
    const alarm = await worker.evaluate(async () => {
      for (let i = 0; i < 20; i += 1) {
        const a = await chrome.alarms.get("simpl-tab-suspend");
        if (a) return true;
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    });
    check("auto-suspend schedules its check", alarm);
    if (SHOTS) await tabsPage.screenshot({ path: join(SHOTS, "tab-manager.png") });
    await tabsPage.close();

    // ------------------------------------------------ reader mode
    const art = await context.newPage();
    watch(art, "article");
    await art.goto("http://news.simpl-test.com/article");
    check("reader opens", (await run("reader", "http://news.simpl-test.com/article"))?.ok);
    const reader = inShadow(art, "reader", "article");
    await reader.waitFor();
    const rinfo = await reader.evaluate((a) => ({
      title: a.querySelector("h1.title")?.textContent,
      paras: a.querySelectorAll("p").length,
      nav: /Ten weird clouds|Shop/.test(a.textContent),
      img: a.querySelectorAll("img").length,
      byline: a.querySelector(".byline")?.textContent
    }));
    check("reader shows the article without menus and sidebars", rinfo.title === "How clouds work" && rinfo.paras >= 4 && !rinfo.nav && rinfo.img === 1, JSON.stringify(rinfo));
    await inShadow(art, "reader", "button.listen").click();
    await sleep(300);
    const speaking = await inShadow(art, "reader", ".reader").evaluate((r) => ({ state: r.dataset.speech, reading: r.querySelectorAll(".reading").length, error: r.dataset.speechError || "" }));
    // Headless Chromium has no voices: then Listen must stop with a message instead of racing through the article.
    check("Listen reads aloud and highlights the paragraph", speaking.reading === 1 && (speaking.state === "playing" || (speaking.state === "paused" && speaking.error)), JSON.stringify(speaking));
    await inShadow(art, "reader", "button[data-theme='sepia']").click();
    check("theme changes", (await inShadow(art, "reader", ".reader").evaluate((r) => r.style.getPropertyValue("--r-bg"))) === "#f6efe1");
    if (SHOTS) await art.screenshot({ path: join(SHOTS, "reader.png") });
    await art.keyboard.press("Escape");
    await sleep(200);
    const closed = await art.evaluate(() => ({ gone: !document.querySelector('simpl-tool-ui[data-tool="reader"]'), overflow: document.documentElement.style.overflow }));
    check("Esc closes the reader and the page scrolls again", closed.gone && closed.overflow === "", JSON.stringify(closed));

    // ------------------------------------------------ font finder
    check("font finder opens", (await run("fonts", "http://news.simpl-test.com/article"))?.ok);
    await inShadow(art, "fonts", ".font").first().waitFor();
    const fonts = await inShadow(art, "fonts", ".fonts").innerText();
    check("page fonts listed (with what is really drawn)", /monospace/.test(fonts) && !/NoSuchFontAtAll/.test(fonts) && !/Fancy Missing Font/.test(fonts), fonts.replace(/\s+/g, " ").slice(0, 160));
    const box = await art.locator("#mono").boundingBox();
    await art.mouse.move(box.x + 20, box.y + box.height / 2);
    await sleep(150);
    const tip = await inShadow(art, "fonts-hover", ".tip").innerText();
    check("hover shows font and HEX colors", /monospace/.test(tip) && /#123456/.test(tip) && /#FEDCBA/.test(tip), tip.replace(/\s+/g, " "));
    if (SHOTS) await art.screenshot({ path: join(SHOTS, "font-finder.png") });
    await art.keyboard.press("Escape");

    // ------------------------------------------------ screenshot markup
    check("screenshot tool opens", (await run("shot", "http://news.simpl-test.com/article"))?.ok);
    const shotPromise = context.waitForEvent("page");
    await inShadow(art, "shot", "button:has-text('Visible')").click();
    const shotPage = await shotPromise;
    watch(shotPage, "shot");
    await shotPage.waitForFunction(() => !document.getElementById("markup")?.hidden, null, { timeout: 20000 });
    // The page brings itself to the front when the capture is done; let that happen first.
    await shotPage.waitForFunction(() => document.visibilityState === "visible", null, { timeout: 5000 }).catch(() => {});
    await sleep(400);
    await shotPage.bringToFront();
    const c = await shotPage.locator("#canvas").boundingBox();
    await shotPage.mouse.move(c.x + 40, c.y + 40);
    await shotPage.mouse.down();
    await shotPage.mouse.move(c.x + 160, c.y + 90, { steps: 6 });
    await shotPage.mouse.up();
    await shotPage.click(".tool[data-tool='arrow']");
    await shotPage.mouse.move(c.x + 300, c.y + 200);
    await shotPage.mouse.down();
    await shotPage.mouse.move(c.x + 200, c.y + 120, { steps: 4 });
    await shotPage.mouse.up();
    await shotPage.click(".tool[data-tool='text']");
    await shotPage.mouse.click(c.x + 320, c.y + 60);
    await shotPage.waitForSelector(".text-input", { state: "attached", timeout: 5000 });
    await shotPage.keyboard.type("Look here");
    await shotPage.keyboard.press("Enter");
    const marks = await shotPage.evaluate(() => document.getElementById("sub").textContent);
    check("draw, arrow and text marks", /3 marks/.test(marks), marks);
    await shotPage.click("#undo");
    check("undo", /2 marks/.test(await shotPage.textContent("#sub")));
    await shotPage.click(".tool[data-tool='crop']");
    await shotPage.mouse.move(c.x + 20, c.y + 20);
    await shotPage.mouse.down();
    await shotPage.mouse.move(c.x + 220, c.y + 170, { steps: 4 });
    await shotPage.mouse.up();
    const out = await shotPage.evaluate(async () => {
      const b = await window.SimplAnnotate.toBlob();
      const bmp = await createImageBitmap(b);
      return { w: bmp.width, h: bmp.height, dirty: window.SimplAnnotate.dirty() };
    });
    const full = await shotPage.evaluate(() => [document.getElementById("img").naturalWidth, document.getElementById("img").naturalHeight]);
    check("crop makes the saved image smaller", out.dirty && out.w < full[0] && out.h < full[1] && out.w > 50, `${out.w}×${out.h} of ${full.join("×")}`);
    if (SHOTS) await shotPage.screenshot({ path: join(SHOTS, "shot-markup.png") });
    await shotPage.close();

    // ------------------------------------------------ catalog
    const popup = await context.newPage();
    await popup.goto(ext("popup.html"));
    await popup.click("#openTools");
    const names = await popup.locator(".tool-tile .tile-name").allInnerTexts();
    check("new tools in the popup", ["Tab manager", "Reader mode", "Font finder", "Privacy report", "Focus mode"].every((n) => names.includes(n)), names.length + " tools");

    check("no extension errors", !errors.length, errors.join(" | ").slice(0, 400));
  } finally {
    await context.close();
    server.close();
  }
  if (failures) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
  }
  console.log("\nAll privacy, focus and new tool checks passed");
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
