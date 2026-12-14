// End-to-end checks for Simpl's Tools. Loads a copy of the extension (with the optional
// debugger permission granted up front) in Chromium, serves local test pages, mocks Ollama
// and YouTube, and exercises every tool.
// Run: node tools/e2e-tools.mjs [screenshot-dir]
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
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`ok - ${message}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const copy = mkdtempSync(join(tmpdir(), "simpl-tools-ext-"));
const skip = new Set([".git", "dist", "node_modules", "tools"]);
cpSync(ROOT, copy, { recursive: true, filter: (src) => !skip.has(basename(src)) });
const manifest = JSON.parse(readFileSync(join(copy, "manifest.json"), "utf8"));
manifest.permissions.push("debugger");
manifest.optional_permissions = manifest.optional_permissions.filter((p) => p !== "debugger");
writeFileSync(join(copy, "manifest.json"), JSON.stringify(manifest, null, 2));

// ---------------------------------------------------------------- test site
const ARTICLES = Array.from({ length: 6 }, (_, i) => ({ slug: `chapter-${i + 1}`, title: `Chapter ${i + 1}: ${["Getting started", "Basics", "Weather", "Navigation", "Radio", "Emergencies"][i]}` }));
const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>
body{font:15px/1.5 system-ui;margin:0;padding:24px 32px;max-width:900px} nav a{margin-right:12px} .toc li{margin:4px 0}
table{border-collapse:collapse} td,th{border:1px solid #ccc;padding:4px 8px} .tall{height:2200px;background:linear-gradient(#e0f2fe,#fef3c7)}
</style></head><body>${body}</body></html>`;
const INDEX = page("Pilot Handbook", `
<nav><a href="/">Home</a><a href="/about">About</a><a href="/login">Sign in</a></nav>
<article><h1>Pilot Handbook</h1><p>Everything you need, one chapter at a time. This handbook covers the basics of flying, weather, navigation and radio work.</p>
<h2>Contents</h2><ul class="toc">${ARTICLES.map((a) => `<li><a class="toc-link" href="/${a.slug}">${a.title}</a></li>`).join("")}</ul>
<p>Also see <a href="/files/checklist.pdf">the printable checklist (PDF)</a>.</p>
<h2>Fuel table</h2><table><tr><th>Aircraft</th><th>Gallons</th><th>Hours</th></tr><tr><td>C172</td><td>53</td><td>4.5</td></tr><tr><td>PA-28</td><td>48</td><td>4.0</td></tr></table>
<p><img src="/img/plane.svg" alt="A small plane" width="240" height="120"></p>
<video id="vid" src="/video.mp4" width="320" height="180" muted loop></video>
</article>
<footer><a href="/privacy">Privacy</a> <a href="/terms">Terms</a></footer>`);
const LOGIN = page("Sign in", `<h1>Sign in</h1><form action="/welcome" method="get">
<label>Email <input id="email" name="email" type="email"></label><br><br>
<label>Password <input id="pw" name="pw" type="password" autocomplete="current-password"></label><br><br>
<label><input id="remember" name="remember" type="checkbox" value="yes"> Remember me</label><br><br>
<label>Plan <select id="plan" name="plan"><option value="free">Free</option><option value="pro">Pro</option></select></label><br><br>
<button id="go" type="submit">Sign in</button></form>`);
const SHOP = page("Plane Shop", `
<header class="site-header"><nav class="main-nav"><a href="/">Home</a><a href="/shop">Shop</a><a href="/about">About</a><a href="/login">Sign in</a></nav></header>
<main><h1>Planes for sale</h1><form class="search" action="/search"><input name="q" type="search" placeholder="Search planes"></form>
<div class="product-grid css-9xk2ab">${Array.from({ length: 8 }, (_, i) => `<div class="product-card css-1a2b3c">
<a class="product-link" href="/p/${i + 1}"><img class="thumb" src="/img/plane.svg" alt="Plane model ${i + 1}" width="120" height="60"><h3 class="product-title">Plane model ${i + 1}</h3></a>
<span class="price">$${(1200 + i * 111).toLocaleString("en-US")}.99</span>
<div class="stars" aria-label="${(3 + (i % 3) * 0.5).toFixed(1)} out of 5 stars">★★★★☆</div>
<span class="reviews">${10 + i * 7} reviews</span>
<time datetime="2026-11-${String(i + 1).padStart(2, "0")}">Nov ${i + 1}, 2026</time></div>`).join("")}</div>
<nav class="pagination"><a href="/shop?page=1">1</a><a href="/shop?page=2">2</a><a rel="next" href="/shop?page=2">Next</a></nav></main>
<footer><a href="/privacy">Privacy</a> <a href="/terms">Terms</a> <a href="/help">Help</a></footer>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"ItemList","name":"Planes","numberOfItems":8}</script>`);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect width="240" height="120" fill="#38a3d1"/><path d="M20 70 L200 50 L220 60 L40 80Z" fill="#fff"/></svg>';

const site = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const send = (type, body, extra = {}) => {
    res.writeHead(200, { "Content-Type": type, ...extra });
    res.end(body);
  };
  if (url.pathname === "/") return send("text/html", INDEX, { "Set-Cookie": "session=abc123; Path=/; HttpOnly" });
  if (url.pathname === "/login") return send("text/html", LOGIN);
  if (url.pathname === "/shop") return send("text/html", SHOP);
  if (url.pathname === "/welcome") return send("text/html", page("Welcome", `<h1 id="hello">Welcome ${url.searchParams.get("email")}</h1><p id="got">${[...url.searchParams].map(([k, v]) => `${k}=${v}`).join("&")}</p>`));
  if (url.pathname === "/img/plane.svg") return send("image/svg+xml", SVG);
  if (url.pathname === "/video.mp4") return send("video/mp4", readFileSync(join(ROOT, "resources", "noop-1s.mp4")));
  if (url.pathname === "/files/checklist.pdf") return send("application/pdf", MINI_PDF);
  if (url.pathname === "/long") return send("text/html", page("Long page", `<h1>Top of a long page</h1><div class="tall"></div><p>Bottom</p>`));
  const a = ARTICLES.find((x) => `/${x.slug}` === url.pathname);
  if (a) return send("text/html", page(a.title, `<h1>${a.title}</h1><p>${"This chapter explains things in plain words. ".repeat(40)}</p>`));
  send("text/html", page("Other", "<p>Other page</p>"));
});
// A one-page PDF made by hand.
const MINI_PDF = (() => {
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>"];
  let out = "%PDF-1.4\n";
  const offs = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
})();

let chatRequests = [];
const ollama = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  if (req.url === "/api/tags") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ models: [{ name: "mock-coder:7b", details: { parameter_size: "7B" } }] }));
    return;
  }
  if (req.url === "/api/chat") {
    const data = JSON.parse(body);
    chatRequests.push(data);
    const user = data.messages.find((m) => m.role === "user")?.content || "";
    const picks = [...user.matchAll(/^(\d+)\. Chapter [135]:/gm)].map((m) => Number(m[1]));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ message: { role: "assistant", content: JSON.stringify({ picks, note: "Picked the odd chapters." }) } }));
    return;
  }
  res.writeHead(404);
  res.end();
});
const listen = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(server.address().port)));

// ---------------------------------------------------------------- fake YouTube
const YT_PAGE = `<!doctype html><html><head><title>Test video - YouTube</title><script>
window.ytcfg = { data_: { INNERTUBE_API_KEY: "k", INNERTUBE_CONTEXT: { client: { clientName: "WEB", clientVersion: "2.0" } }, INNERTUBE_CONTEXT_CLIENT_NAME: 1, INNERTUBE_CLIENT_VERSION: "2.0" } };
var ytInitialPlayerResponse = {"videoDetails":{"videoId":"abc123XYZ","title":"How wings work","author":"Flight School","lengthSeconds":"120"},"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"vssId":".en","languageCode":"en","name":{"simpleText":"English"},"baseUrl":"/api/timedtext?lang=en"},{"vssId":".es","languageCode":"es","name":{"simpleText":"Spanish"},"baseUrl":"/api/timedtext?lang=es"}],"audioTracks":[{"defaultCaptionTrackIndex":0}]}}};
var ytInitialData = {"engagementPanels":[{"x":{"getTranscriptEndpoint":{"params":"PARAMS_EN"}}}]};
</script></head><body><video class="html5-main-video" src="/video.mp4" muted></video><h1>How wings work</h1></body></html>`;
const transcriptJson = (lang) => ({
  actions: [{ updateEngagementPanelAction: { content: { transcriptRenderer: { content: { transcriptSearchPanelRenderer: {
    body: { transcriptSegmentListRenderer: { initialSegments: [
      { transcriptSectionHeaderRenderer: { startMs: "0", snippet: { simpleText: "Intro" } } },
      { transcriptSegmentRenderer: { startMs: "0", endMs: "2500", snippet: { runs: [{ text: lang === "es" ? "Hola a todos" : "Hello everyone" }] } } },
      { transcriptSegmentRenderer: { startMs: "2500", endMs: "6000", snippet: { runs: [{ text: "today we talk about lift." }] } } },
      { transcriptSegmentRenderer: { startMs: "6000", endMs: "9000", snippet: { simpleText: "Wings push air down." } } }
    ] } },
    footer: { transcriptFooterRenderer: { languageMenu: { sortFilterSubMenuRenderer: { subMenuItems: [
      { title: "English", selected: lang !== "es", continuation: { reloadContinuationData: { continuation: "PARAMS_EN" } } },
      { title: "Spanish", selected: lang === "es", continuation: { reloadContinuationData: { continuation: "PARAMS_ES" } } }
    ] } } } }
  } } } } } }]
});

// YouTube's modern transcript panel (get_panel, PAmodern_transcript_view), as YouTube sent it in Dec 2026.
const panelItem = (start, extra) => ({ macroMarkersPanelItemViewModel: { ...extra, onTap: { innertubeCommand: { watchEndpoint: { videoId: "abc123XYZ", startTimeSeconds: start } } } } });
const panelLine = (start, text) => panelItem(start, { item: { timelineItemViewModel: { timestamp: "0:00", contentItems: [{ transcriptSegmentViewModel: { simpleText: text } }] } } });
const panelJson = (lang) => ({
  content: { engagementPanelSectionListRenderer: { content: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: [
    panelItem(0, { item: { timelineChapterViewModel: { title: "Intro" } } }),
    panelLine(0, lang === "es" ? "Hola a todos" : "Hello everyone"),
    panelLine(2.5, "today we talk about lift."),
    panelLine(6, "Wings push air down.")
  ] } }] } } } },
  frameworkUpdates: { entityBatchUpdate: { mutations: [{ payload: { timedMarkersListSyncEntity: { sections: [{ timedSyncDataList: [
    { videoTimeMs: "0", endTimeMs: "2500" }, { videoTimeMs: "2500", endTimeMs: "6000" }, { videoTimeMs: "6000", endTimeMs: "9000" }
  ] }] } } }] } }
});
// Reads the caption track id (field 6) out of the panel's protobuf params.
const panelLang = (params) => {
  const raw = Buffer.from(params || "", "base64").toString("latin1");
  const m = /\x32[\s\S](\.?[a-z]*\.?[a-z-]+)$/i.exec(raw);
  return m ? m[1].replace(/^a?\./, "") : "en";
};

const main = async () => {
  const sitePort = await listen(site);
  const ollamaPort = await listen(ollama);
  const base = `http://127.0.0.1:${sitePort}`;
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "simpl-tools-")), {
    channel: "chromium",
    headless: true,
    acceptDownloads: true,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: SHOTS ? 2 : 1,
    args: [`--disable-extensions-except=${copy}`, `--load-extension=${copy}`]
  });
  const errors = [];
  const watch = (p, name) => {
    p.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
    p.on("console", (m) => {
      if (m.type() === "error" && /simpl|toolkit|chrome-extension/i.test(m.text() + (m.location()?.url || ""))) errors.push(`${name} console: ${m.text()}`);
    });
  };
  try {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent("serviceworker");
    const extensionId = new URL(worker.url()).host;
    const ext = (path) => `chrome-extension://${extensionId}/${path}`;
    await worker.evaluate(() => chrome.storage.local.set({ simpl_ui_prefs: { vanish: "instant" } }));

    const tabIdFor = (url) => worker.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => (t.url || t.pendingUrl || "").startsWith(u))?.id, url);
    const run = (tool, url, options = {}) => worker.evaluate(async ({ t, u, o }) => {
      const tab = (await chrome.tabs.query({})).find((x) => (x.url || x.pendingUrl || "").startsWith(u));
      return self.SimplToolsBackground.runTool(t, tab, o);
    }, { t: tool, u: url, o: options });
    const shadow = (p, tool) => p.evaluate((t) => Boolean(document.querySelector(`simpl-tool-ui[data-tool="${t}"]`)), tool);
    const inShadow = (p, tool, sel) => p.locator(`simpl-tool-ui[data-tool="${tool}"]`).locator(sel);

    // ------------------------------------------------ popup Tools view
    const popup = await context.newPage();
    watch(popup, "popup");
    await popup.setViewportSize({ width: 336, height: 600 });
    await popup.goto(ext("popup.html"));
    await popup.waitForTimeout(300);
    assert(await popup.locator("#openTools").isVisible(), "popup has a Tools card");
    if (SHOTS) await popup.screenshot({ path: join(SHOTS, "popup-home.png") });
    await popup.locator("#openTools").click();
    const tiles = await popup.locator(".tool-tile").count();
    assert(tiles >= 24, `popup lists every tool (${tiles} tiles)`);
    await popup.locator("#toolsSearch").fill("pdf");
    assert((await popup.locator(".tool-tile").count()) >= 2, "tool search finds PDF tools");
    await popup.locator("#toolsSearch").fill("");
    if (SHOTS) await popup.screenshot({ path: join(SHOTS, "popup-tools.png"), fullPage: true });
    await popup.close();

    // ------------------------------------------------ Links to PDF: click a link, AI pick, build the PDF
    const web = await context.newPage();
    watch(web, "page");
    await web.goto(`${base}/`);
    await web.waitForTimeout(400);
    await run("pdf", `${base}/`);
    await web.waitForTimeout(300);
    assert(await shadow(web, "pdf"), "Links to PDF panel opens");
    await web.locator("a.toc-link").nth(1).hover();
    await web.waitForTimeout(150);
    const candidates = await web.locator("a[data-simpl-candidate]").count();
    assert(candidates === 6, `hovering a chapter lights up all 6 chapters (${candidates})`);
    if (SHOTS) await web.screenshot({ path: join(SHOTS, "pdf-hover.png") });
    await web.locator("a.toc-link").nth(1).click();
    await web.waitForTimeout(300);
    assert(web.url() === `${base}/`, "clicking a link while picking doesn't navigate");
    const basket = await worker.evaluate(() => chrome.storage.local.get("simpl_pdf_basket").then((d) => d.simpl_pdf_basket));
    assert(basket.groups.length === 1 && basket.groups[0].items.length === 6, "the whole group of 6 chapters is picked");
    assert((await web.locator("a[data-simpl-picked]").count()) === 6, "picked links are marked green");
    // Remove the group, then pick with AI instead.
    await web.locator("a.toc-link").nth(0).click();
    await web.waitForTimeout(200);
    await worker.evaluate(async (port) => {
      await chrome.storage.sync.set({ simpl_ai_settings: { activeProvider: "ollama", models: { ollama: "mock-coder:7b" } } });
      await chrome.storage.local.set({ simpl_ai_providers: { ollama: { baseUrl: `http://127.0.0.1:${port}`, model: "mock-coder:7b" } } });
    }, ollamaPort);
    await inShadow(web, "pdf", "button:has-text('Describe with AI')").click();
    await inShadow(web, "pdf", "textarea").fill("the odd numbered chapters");
    await inShadow(web, "pdf", "button:has-text('Find links')").click();
    await web.waitForTimeout(1500);
    const basket2 = await worker.evaluate(() => chrome.storage.local.get("simpl_pdf_basket").then((d) => d.simpl_pdf_basket));
    const aiUrls = basket2.groups.flatMap((g) => g.items.map((i) => i.url));
    assert(chatRequests.length === 1 && aiUrls.length === 3 && aiUrls.every((u) => /chapter-[135]$/.test(u)), `AI picked chapters 1, 3, 5 (${aiUrls.join(", ")})`);
    if (SHOTS) await web.screenshot({ path: join(SHOTS, "pdf-ai.png") });
    // Add the PDF file link too, then make the PDF.
    await inShadow(web, "pdf", "button:has-text('Click links')").click();
    await web.keyboard.down("Alt");
    await web.locator("a[href='/files/checklist.pdf']").click();
    await web.keyboard.up("Alt");
    await web.waitForTimeout(200);
    const pdfPagePromise = context.waitForEvent("page");
    await inShadow(web, "pdf", "button:has-text('Make PDF')").click();
    const pdfPage = await pdfPagePromise;
    watch(pdfPage, "pdf.html");
    const download = await pdfPage.waitForEvent("download", { timeout: 60000 });
    const pdfPath = await download.path();
    const pdfBytes = readFileSync(pdfPath);
    const pageCount = (pdfBytes.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;
    console.log("pdf:", download.suggestedFilename(), pdfBytes.length, "bytes", pageCount, "pages");
    assert(pdfBytes.slice(0, 5).toString() === "%PDF-" && pageCount >= 5, "merged PDF downloaded with the picked pages and a contents page");
    assert(/Outlines/.test(pdfBytes.toString("latin1")), "merged PDF has bookmarks");
    {
      const { PDFDocument, PDFName } = createRequire(import.meta.url)("../toolkit/lib/pdf-lib.min.js");
      const doc = await PDFDocument.load(pdfBytes);
      const annots = doc.getPage(0).node.Annots();
      const links = annots ? annots.asArray().filter((r) => doc.context.lookup(r).get(PDFName.of("Subtype"))?.toString() === "/Link").length : 0;
      assert(links >= 3, `contents page has clickable links (${links})`);
    }
    if (SHOTS) await pdfPage.screenshot({ path: join(SHOTS, "pdf-done.png") });
    await pdfPage.close();

    // ------------------------------------------------ Save page as PDF
    const onePromise = context.waitForEvent("page");
    await run("pagepdf", `${base}/`);
    const one = await onePromise;
    const oneDl = await one.waitForEvent("download", { timeout: 30000 });
    assert(readFileSync(await oneDl.path()).slice(0, 5).toString() === "%PDF-", `Save page as PDF downloads ${oneDl.suggestedFilename()}`);
    await one.close();

    // ------------------------------------------------ Ruler
    await web.bringToFront();
    await run("ruler", `${base}/`);
    await web.waitForTimeout(300);
    assert(await shadow(web, "ruler"), "ruler opens");
    await inShadow(web, "ruler", "button:has-text('Calibrate')").click();
    await inShadow(web, "ruler", ".calib input[type=range]").fill("380");
    await inShadow(web, "ruler", ".calib button:has-text('Save')").click();
    const cal = await worker.evaluate(() => chrome.storage.local.get("simpl_ruler_cal").then((d) => d.simpl_ruler_cal));
    const k = Object.keys(cal).find((x) => x !== "__last");
    assert(Math.abs(cal[k].physPerMm - (380 / 85.6) * (SHOTS ? 2 : 1)) < 0.05, "calibration stores physical pixels per mm");
    await inShadow(web, "ruler", "button:has-text('Measure')").click();
    await web.mouse.move(200, 500);
    await web.mouse.down();
    await web.mouse.move(580, 500, { steps: 5 });
    await web.mouse.up();
    const label = await inShadow(web, "ruler", ".mlabel").first().textContent();
    assert(/^8\.56 cm/.test(label), `a 380px line measures one card width (8.56 cm) after calibrating the card to 380px (${label})`);
    await web.mouse.move(400, 330);
    if (SHOTS) await web.screenshot({ path: join(SHOTS, "ruler.png") });
    await web.keyboard.press("Escape");
    await web.waitForTimeout(100);
    assert(!(await shadow(web, "ruler")), "Esc closes the ruler");

    // ------------------------------------------------ Smoke test every other page tool
    for (const tool of ["color", "inspect", "markdown", "wordcount", "links", "qr", "autoscroll", "video", "edit", "dark", "unlock", "password", "refresh", "table", "shot"]) {
      const res = await run(tool, `${base}/`);
      await web.waitForTimeout(250);
      assert(res?.ok !== false, `${tool} opens (${JSON.stringify(res)})`);
      if (SHOTS && ["markdown", "qr", "color", "password", "links", "video"].includes(tool)) await web.screenshot({ path: join(SHOTS, `tool-${tool}.png`) });
      if (tool === "markdown") {
        const md = await inShadow(web, "markdown", "textarea").inputValue();
        assert(/^# Pilot Handbook/.test(md) && md.includes("- [Chapter 1: Getting started](") && md.includes("| Aircraft | Gallons | Hours |"), "Markdown has the title, list links and table");
      }
      if (tool === "wordcount") {
        const words = Number((await inShadow(web, "wordcount", ".big").textContent()).replace(/,/g, ""));
        assert(words > 30, `word count counts the article (${words})`);
      }
      if (tool === "table") {
        assert(await inShadow(web, "table", "td:has-text('C172')").count() === 1, "single table opens straight in Table to CSV");
      }
      if (tool === "shot") {
        const shotPromise = context.waitForEvent("page");
        await inShadow(web, "shot", "button:has-text('Full page')").click();
        const shotPage = await shotPromise;
        watch(shotPage, "shot.html");
        await shotPage.waitForFunction(() => document.getElementById("img")?.naturalWidth > 0, null, { timeout: 30000 }).catch(async (e) => {
          console.log("shot page:", await shotPage.evaluate(() => document.body.innerText.slice(0, 400)), errors);
          throw e;
        });
        const dims = await shotPage.evaluate(() => [document.getElementById("img").naturalWidth, document.getElementById("img").naturalHeight]);
        assert(dims[0] > 0, `screenshot captured (${dims.join("×")})`);
        await shotPage.close();
        await web.bringToFront();
        continue;
      }
      // Toggle off again (second run closes the tool).
      await run(tool, `${base}/`);
      await web.waitForTimeout(100);
    }
    // ------------------------------------------------ Page blueprint: click to pick, similar items, options
    await web.goto(`${base}/shop`);
    await web.waitForTimeout(300);
    await run("blueprint", `${base}/shop`);
    await web.waitForTimeout(400);
    assert(await shadow(web, "blueprint"), "Page blueprint opens");
    assert(await inShadow(web, "blueprint", "[data-sugg]").count() >= 1, "blueprint suggests the repeating items it found");
    // Nothing picked yet: Copy for AI still has the auto-detected products.
    await inShadow(web, "blueprint", "button[data-tab=output]").click();
    await inShadow(web, "blueprint", "button[data-view=json]").click();
    const auto = JSON.parse(await inShadow(web, "blueprint", "textarea").inputValue());
    assert(auto.collections[0]?.count === 8 && !auto.picked, `before picking, the blueprint uses the 8 auto-found products (${auto.collections[0]?.item})`);
    await inShadow(web, "blueprint", "button[data-tab=build]").click();
    // Pick a price, then a title in another card: one set of 8 with both fields.
    await web.locator(".product-card .price").first().click();
    await web.waitForTimeout(200);
    assert(web.url() === `${base}/shop`, "picking doesn't click through");
    await web.locator(".product-card h3").nth(2).click();
    await web.waitForTimeout(200);
    assert(web.url() === `${base}/shop`, "picking a title inside a link doesn't navigate");
    await web.locator("h1").click({ modifiers: ["Alt"] });
    await web.waitForTimeout(200);
    if (SHOTS) await web.screenshot({ path: join(SHOTS, "blueprint.png") });
    const readBp = async () => {
      await inShadow(web, "blueprint", "button[data-tab=output]").click();
      await inShadow(web, "blueprint", "button[data-view=json]").click();
      const out = JSON.parse(await inShadow(web, "blueprint", "textarea").inputValue());
      await inShadow(web, "blueprint", "button[data-tab=build]").click();
      return out;
    };
    let bp = await readBp();
    let cards = bp.collections[0];
    console.log("blueprint picked:", cards.name, cards.count, cards.item, cards.fields.map((f) => `${f.name}:${f.type}:${f.read}`).join(" "));
    assert(bp.picked && bp.collections.length === 1 && cards.count === 8, `clicking a price finds all 8 cards (${cards.item})`);
    assert(!/css-/.test(cards.item), "generated class names are left out of selectors");
    assert(cards.fields.map((f) => f.type).join(",") === "price,title,link", `picked fields are price, title and its link (${cards.fields.map((f) => f.type)})`);
    assert(bp.values.length === 1 && bp.values[0].value === "Planes for sale", "Alt+click picks one single value");
    let extracted = await web.evaluate((src) => (0, eval)(src), cards.extract);
    assert(extracted.length === 8 && extracted[7].price === "$1,977.99" && extracted[7].title === "Plane model 8" && /\/p\/8$/.test(extracted[7].titleUrl), `generated code extracts all 8 picked items (${JSON.stringify(extracted[7])})`);
    assert(cards.rows?.length === 8 && /product-card/.test(cards.itemHtml), "blueprint includes real data rows and one item's HTML");
    // Find the rest of the fields.
    await inShadow(web, "blueprint", "button:has-text('Find all fields')").click();
    bp = await readBp();
    const types = new Set(bp.collections[0].fields.map((f) => f.type));
    for (const t of ["price", "title", "link", "image", "rating", "date", "count"]) assert(types.has(t), `Find all fields adds a ${t} field`);
    // Click a picked field again to remove it.
    const before = bp.collections[0].fields.length;
    await web.locator(".product-card .price").nth(4).click();
    bp = await readBp();
    assert(bp.collections[0].fields.length === before - 1 && !bp.collections[0].fields.some((f) => f.type === "price"), "clicking a picked field again removes it");
    // Bigger / smaller items.
    assert(await inShadow(web, "blueprint", "button[title='Smaller items']").first().isVisible(), "item size can be changed");
    // Options: turn off item HTML; it is remembered.
    await inShadow(web, "blueprint", "details.opts summary").click();
    await inShadow(web, "blueprint", "label.row:has-text('HTML of one item') input").uncheck();
    await inShadow(web, "blueprint", "textarea[placeholder^='What should']").fill("Save every plane and its price to a sheet.");
    await inShadow(web, "blueprint", "textarea[placeholder^='What should']").blur();
    bp = await readBp();
    assert(!bp.collections[0].itemHtml && bp.goal === "Save every plane and its price to a sheet.", "options change the blueprint");
    const bpPrefs = await worker.evaluate(() => chrome.storage.local.get("simpl_blueprint_prefs").then((d) => d.simpl_blueprint_prefs));
    assert(bpPrefs.inc.html === false, "blueprint options are remembered");
    await inShadow(web, "blueprint", "button[data-tab=output]").click();
    await inShadow(web, "blueprint", "button[data-view=markdown]").click();
    const bpMd = await inShadow(web, "blueprint", "textarea").inputValue();
    assert(/^# Page blueprint: Plane Shop/.test(bpMd) && bpMd.includes("## What I want to build") && bpMd.includes("| Field | Type | Selector inside item |") && bpMd.includes("```js") && /next page/.test(bpMd), "Markdown blueprint has the goal, fields, code and pagination");
    await inShadow(web, "blueprint", "button[data-view=csv]").click();
    const bpCsv = await inShadow(web, "blueprint", "textarea").inputValue();
    assert(bpCsv.split(/\r?\n/).filter(Boolean).length === 9 && /Plane model 1/.test(bpCsv), "CSV view has a header and 8 rows");
    await inShadow(web, "blueprint", "button[data-tab=build]").click();
    if (SHOTS) await web.screenshot({ path: join(SHOTS, "blueprint-summary.png") });
    await web.keyboard.press("Escape");
    await web.waitForTimeout(100);
    assert(!(await shadow(web, "blueprint")), "Esc closes Page blueprint");
    await web.locator(".product-card h3").first().click();
    await web.waitForTimeout(300);
    assert(/\/p\/1$/.test(web.url()), "after closing, clicks reach the page again");
    await web.goto(`${base}/`);
    await web.waitForTimeout(300);

    const dlImages = context.waitForEvent("page");
    await run("images", `${base}/`);
    const gallery = await dlImages;
    watch(gallery, "images.html");
    await gallery.waitForSelector(".tile");
    assert((await gallery.locator(".tile").count()) >= 1, "image gallery lists the page's images");
    if (SHOTS) await gallery.screenshot({ path: join(SHOTS, "images.png") });
    await gallery.close();

    // ------------------------------------------------ cookies
    await web.bringToFront();
    const cookiesPromise = context.waitForEvent("page");
    await run("cookies", `${base}/`);
    const cookiesPage = await cookiesPromise;
    watch(cookiesPage, "cookies.html");
    await cookiesPage.waitForTimeout(500);
    const cookieDl = cookiesPage.waitForEvent("download");
    await cookiesPage.locator("#download").click();
    const cookieText = readFileSync(await (await cookieDl).path(), "utf8");
    assert(cookieText.startsWith("# Netscape HTTP Cookie File") && /#HttpOnly_127\.0\.0\.1\tFALSE\t\/\tFALSE\t0\tsession\tabc123/.test(cookieText), "cookies.txt has the HttpOnly session cookie in Netscape format");
    if (SHOTS) await cookiesPage.screenshot({ path: join(SHOTS, "cookies.png") });
    await cookiesPage.close();

    // ------------------------------------------------ Flows: record a sign-in, replay it
    await web.goto(`${base}/login`);
    await web.waitForTimeout(300);
    await run("flows", `${base}/login`);
    await web.waitForTimeout(300);
    await inShadow(web, "flows", "button:has-text('Record a new flow')").click();
    await web.waitForTimeout(300);
    await web.locator("#email").click();
    await web.locator("#email").pressSequentially("pilot@example.com", { delay: 10 });
    await web.locator("#pw").click();
    await web.locator("#pw").pressSequentially("hunter2", { delay: 10 });
    await web.locator("#remember").check();
    // Playwright's selectOption fires synthetic events, which the recorder ignores on purpose; use the keyboard like a person would.
    await web.locator("#plan").focus();
    await web.keyboard.press("ArrowDown");
    await web.waitForTimeout(800);
    if (SHOTS) await web.screenshot({ path: join(SHOTS, "flows-recording.png") });
    await web.locator("#go").click();
    await web.waitForURL(/welcome/);
    await web.waitForTimeout(1200);
    await web.locator('simpl-tool-ui[data-tool="flows-hud"]').locator("button:has-text('Finish')").click();
    await web.waitForTimeout(500);
    const flows = await worker.evaluate(() => chrome.storage.local.get("simpl_flows").then((d) => d.simpl_flows));
    const flow = flows[0];
    console.log(flow.steps.map((s) => `${s.type}${s.value !== undefined ? `=${s.value}` : ""}${s.checked !== undefined ? `:${s.checked}` : ""}`).join(" | "));
    assert(flow.steps.some((s) => s.type === "input" && s.value === "pilot@example.com"), "recorded typing the email");
    assert(flow.steps.some((s) => s.type === "input" && s.secret && s.value === ""), "password was not saved");
    assert(flow.steps.some((s) => s.type === "select" && s.value === "pro") && flow.steps.some((s) => s.checked === true), "recorded the checkbox and the select");
    assert(flow.steps.some((s) => s.type === "click" && s.locator?.text === "Sign in"), "recorded the Sign in click");
    if (SHOTS) await web.screenshot({ path: join(SHOTS, "flows-saved.png") });

    // Replay from the start page; Simpl asks for the password.
    await web.goto(`${base}/login`);
    await web.waitForTimeout(300);
    await worker.evaluate(async (id) => {
      const tab = (await chrome.tabs.query({})).find((t) => (t.url || "").includes("/login"));
      return chrome.runtime.sendMessage ? null : null;
    });
    const tabId = await tabIdFor(`${base}/login`);
    await worker.evaluate(async ({ tabId: t, flowId }) => {
      // Same as pressing Play in the panel.
      const handlers = self.SimplToolsBackground;
      return handlers;
    }, { tabId, flowId: flow.id });
    await run("flows", `${base}/login`);
    await web.waitForTimeout(300);
    await inShadow(web, "flows", "button[title='Play']").first().click();
    const ask = web.locator('simpl-tool-ui[data-tool="flows-hud"]').locator(".ask input");
    await ask.waitFor({ timeout: 15000 });
    if (SHOTS) await web.screenshot({ path: join(SHOTS, "flows-ask.png") });
    await ask.fill("hunter2");
    await ask.press("Enter");
    await web.waitForURL(/welcome/, { timeout: 20000 });
    const got = await web.locator("#got").textContent();
    console.log("replayed:", got);
    assert(/email=pilot@example.com/.test(got) && /pw=hunter2/.test(got) && /remember=yes/.test(got) && /plan=pro/.test(got), "replay filled the form and signed in");
    await web.waitForTimeout(800);
    const runs = await worker.evaluate(() => chrome.storage.local.get("simpl_flows").then((d) => d.simpl_flows[0].runs));
    assert(runs === 1, "the run is counted");

    // Library page.
    const lib = await context.newPage();
    watch(lib, "flows.html");
    await lib.goto(ext(`toolkit/flows.html#${flow.id}`));
    await lib.waitForSelector(".step");
    assert((await lib.locator(".step").count()) === flow.steps.length, "library shows every step");
    if (SHOTS) await lib.screenshot({ path: join(SHOTS, "flows-library.png"), fullPage: true });
    await lib.close();

    // ------------------------------------------------ YouTube transcript (mocked YouTube)
    const ytRequests = [];
    await context.route("https://www.youtube.com/**", async (route) => {
      const u = new URL(route.request().url());
      if (u.pathname === "/watch") return route.fulfill({ status: 200, contentType: "text/html", body: YT_PAGE });
      if (u.pathname === "/youtubei/v1/get_panel") {
        const body = JSON.parse(route.request().postData() || "{}");
        ytRequests.push({ path: u.pathname, credentials: route.request().headers().cookie ? "include" : "omit", panelId: body.panelId });
        if (body.panelId !== "PAmodern_transcript_view") return route.fulfill({ status: 400, body: "{}" });
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(panelJson(panelLang(body.params))) });
      }
      if (u.pathname === "/youtubei/v1/get_transcript") {
        // What YouTube does now for most videos.
        return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: 400, status: "FAILED_PRECONDITION" } }) });
      }
      if (u.pathname === "/youtubei/v1/browse") {
        const body = JSON.parse(route.request().postData() || "{}");
        const lockup = (id, title) => ({ lockupViewModel: { contentId: id, contentType: "LOCKUP_CONTENT_TYPE_VIDEO", metadata: { lockupMetadataViewModel: { title: { content: title } } }, rendererContext: { commandContext: { onTap: { innertubeCommand: { watchEndpoint: { videoId: id } } } } } } });
        const page = body.continuation
          ? { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [lockup("vid3", "Third")] } }] }
          : { metadata: { playlistMetadataRenderer: { title: "Flight basics" } }, contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { x: [lockup("abc123XYZ", "How wings work"), lockup("vid2", "Second"), { continuationItemViewModel: { continuationCommand: { innertubeCommand: { continuationCommand: { token: "MORE" } } } } }] } } }] } } };
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(page) });
      }
      if (u.pathname === "/youtubei/v1/get_transcript_legacy") {
        const body = JSON.parse(route.request().postData() || "{}");
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(transcriptJson(body.params === "PARAMS_ES" ? "es" : "en")) });
      }
      if (u.pathname === "/video.mp4") return route.fulfill({ status: 200, contentType: "video/mp4", body: readFileSync(join(ROOT, "resources", "noop-1s.mp4")) });
      return route.fulfill({ status: 204, body: "" });
    });
    const yt = await context.newPage();
    watch(yt, "youtube");
    await yt.goto("https://www.youtube.com/watch?v=abc123XYZ");
    await yt.waitForTimeout(500);
    const ytRes = await run("transcript", "https://www.youtube.com/watch");
    await yt.waitForTimeout(800);
    assert(ytRes?.ok !== false, "transcript tool opens on YouTube");
    const lines = await inShadow(yt, "transcript", ".line").count();
    assert(lines === 3, `transcript shows 3 lines (${lines})`);
    assert(await inShadow(yt, "transcript", ".chapter:has-text('Intro')").count() === 1, "chapters show up");
    if (SHOTS) await yt.screenshot({ path: join(SHOTS, "transcript.png") });
    await inShadow(yt, "transcript", "select[aria-label='Format']").selectOption("srt");
    const srtDl = yt.waitForEvent("download");
    await inShadow(yt, "transcript", "button:has-text('Download')").click();
    const srt = readFileSync(await (await srtDl).path(), "utf8");
    assert(srt.startsWith("1\n00:00:00,000 --> 00:00:02,500\nHello everyone"), "SRT download is well formed");
    await inShadow(yt, "transcript", "select[aria-label='Language']").selectOption({ label: "Spanish" });
    await yt.waitForTimeout(600);
    assert(await inShadow(yt, "transcript", ".line:has-text('Hola a todos')").count() === 1, "switching language reloads the transcript");
    assert(ytRequests.some((r) => r.path === "/youtubei/v1/get_panel" && r.credentials === "omit"), "transcript uses YouTube's modern panel, signed out");
    // Whole playlist
    await yt.goto("https://www.youtube.com/watch?v=abc123XYZ&list=PLtest");
    await yt.waitForTimeout(500);
    await run("transcript", "https://www.youtube.com/watch");
    await yt.waitForTimeout(800);
    const plDl = yt.waitForEvent("download");
    await inShadow(yt, "transcript", "button:has-text('whole playlist')").click();
    const plText = readFileSync(await (await plDl).path(), "utf8");
    assert(plText.startsWith("Flight basics") && (plText.match(/Wings push air down/g) || []).length === 3, "playlist download has every video (incl. the next page)");
    assert((await run("transcript", `${base}/`)).ok === false, "transcript refuses non-YouTube pages");

    // ------------------------------------------------ Settings → Tools
    const opts = await context.newPage();
    watch(opts, "options");
    await opts.goto(ext("options.html#tools"));
    await opts.waitForTimeout(500);
    assert(await opts.locator("#toolsSettings .setting").count() >= 24, "settings lists every tool");
    assert(/Calibrated for 1 screen/.test(await opts.locator("#rulerCal").textContent()), "settings shows ruler calibration");
    if (SHOTS) await opts.screenshot({ path: join(SHOTS, "settings-tools.png") });
    await opts.locator("#toolsSettings .setting").first().locator("input").uncheck();
    const hidden = await worker.evaluate(() => chrome.storage.local.get("simpl_tools_prefs").then((d) => d.simpl_tools_prefs.hidden));
    assert(hidden.includes("pdf"), "turning a tool off hides it from the popup");

    const relevant = errors.filter((e) => !/youtube.*(ERR_|Failed to load resource|net::)/i.test(e));
    if (relevant.length) console.log(relevant.join("\n"));
    assert(relevant.length === 0, "no errors from Simpl's tools");
  } finally {
    await context.close();
    site.close();
    ollama.close();
  }
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
