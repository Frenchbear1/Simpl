// Live checks for the Tools that depend on things outside Simpl: real websites and YouTube's real API.
// Unlike e2e-tools.mjs nothing is mocked except the YouTube watch page's HTML shell, so this needs
// internet access and can fail when a site changes. Not run in CI; run it before releasing.
// Run: node tools/live-tools.mjs [screenshot-dir]
// Env: LIVE_PROXY=http://host:port to send the browser through a proxy.
//      LIVE_YT_API=https://youtubei.googleapis.com (default) answers YouTube's /youtubei/v1 calls.
//      LIVE_SITE=https://nodejs.org/docs/latest/api/ is the real site used for pages, PDFs and cookies.
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.argv[2] || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const SITE = process.env.LIVE_SITE || "https://nodejs.org/docs/latest/api/";
const YT_API = process.env.LIVE_YT_API || "https://youtubei.googleapis.com";
let failures = 0;
const check = (condition, message) => {
  if (!condition) failures += 1;
  console.log(`${condition ? "ok" : "FAIL"} - ${message}`);
};

const copy = mkdtempSync(join(tmpdir(), "simpl-live-ext-"));
const skip = new Set([".git", "dist", "node_modules", "tools"]);
cpSync(ROOT, copy, { recursive: true, filter: (src) => !skip.has(basename(src)) });
const manifest = JSON.parse(readFileSync(join(copy, "manifest.json"), "utf8"));
manifest.permissions.push("debugger");
manifest.optional_permissions = manifest.optional_permissions.filter((p) => p !== "debugger");
writeFileSync(join(copy, "manifest.json"), JSON.stringify(manifest, null, 2));

// The watch page's HTML is the only thing faked (with the ytcfg YouTube serves); every /youtubei/v1 call
// goes to YouTube's real API.
const watchShell = (videoId) => `<!doctype html><html lang="en"><head><title>YouTube</title><script>
window.ytcfg = { data_: { INNERTUBE_API_KEY: "", INNERTUBE_CLIENT_VERSION: "2.20261210.01.00", INNERTUBE_CONTEXT_CLIENT_NAME: 1,
  INNERTUBE_CONTEXT: { client: { clientName: "WEB", clientVersion: "2.20261210.01.00", hl: "en", gl: "US" } } } };
</script></head><body><video class="html5-main-video" muted></video><h1>${videoId}</h1></body></html>`;

const main = async () => {
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "simpl-live-")), {
    channel: "chromium",
    headless: true,
    acceptDownloads: true,
    viewport: { width: 1280, height: 800 },
    ...(process.env.LIVE_PROXY ? { proxy: { server: process.env.LIVE_PROXY } } : {}),
    args: [`--disable-extensions-except=${copy}`, `--load-extension=${copy}`]
  });
  const errors = [];
  const watch = (p, name) => p.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  try {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent("serviceworker");
    const extensionId = new URL(worker.url()).host;
    const ext = (path) => `chrome-extension://${extensionId}/${path}`;
    await worker.evaluate(() => chrome.storage.local.set({ simpl_ui_prefs: { vanish: "instant" } }));
    const run = (tool, url, options = {}) => worker.evaluate(async ({ t, u, o }) => {
      const tab = (await chrome.tabs.query({})).find((x) => (x.url || x.pendingUrl || "").startsWith(u));
      return self.SimplToolsBackground.runTool(t, tab, o);
    }, { t: tool, u: url, o: options });
    const inShadow = (p, tool, sel) => p.locator(`simpl-tool-ui[data-tool="${tool}"]`).locator(sel);
    const step = async (name, fn) => {
      try {
        await fn();
      } catch (error) {
        check(false, `${name}: ${String(error?.message || error).split("\n")[0]}`);
      }
    };

    // ------------------------------------------------ YouTube transcript + playlist (real YouTube API)
    await context.route("https://www.youtube.com/**", async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      if (u.pathname.startsWith("/youtubei/v1/")) {
        // Forward to the real API, keeping the request as the page sent it (minus cookies, which never exist here).
        const res = await route.fetch({ url: `${YT_API}${u.pathname}${u.search}` }).catch(() => null);
        return res ? route.fulfill({ response: res }) : route.abort();
      }
      if (u.pathname === "/watch") return route.fulfill({ status: 200, contentType: "text/html", body: watchShell(u.searchParams.get("v")) });
      return route.fulfill({ status: 204, body: "" });
    });
    const yt = await context.newPage();
    watch(yt, "youtube");
    await step("transcript (TED talk, English, chapters)", async () => {
      await yt.goto("https://www.youtube.com/watch?v=iG9CE55wbtY");
      await run("transcript", "https://www.youtube.com/watch");
      await inShadow(yt, "transcript", ".line").first().waitFor({ timeout: 30000 });
      const lines = await inShadow(yt, "transcript", ".line").count();
      const chapters = await inShadow(yt, "transcript", ".chapter").count();
      const first = await inShadow(yt, "transcript", ".line .tx").first().textContent();
      check(lines > 100 && chapters >= 5, `real transcript loads (${lines} lines, ${chapters} chapters, first: "${first.slice(0, 50)}")`);
      if (SHOTS) await yt.screenshot({ path: join(SHOTS, "live-transcript.png") });
      await inShadow(yt, "transcript", "select[aria-label='Format']").selectOption("srt");
      const dl = yt.waitForEvent("download");
      await inShadow(yt, "transcript", "button:has-text('Download')").click();
      const srt = readFileSync(await (await dl).path(), "utf8");
      check(/^1\n\d\d:\d\d:\d\d,\d{3} --> \d\d:\d\d:\d\d,\d{3}\n\S/.test(srt), "real transcript downloads as SRT");
    });
    await step("transcript for a second video after navigating", async () => {
      await yt.goto("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI");
      await run("transcript", "https://www.youtube.com/watch");
      await inShadow(yt, "transcript", ".line").first().waitFor({ timeout: 30000 });
      const text = await inShadow(yt, "transcript", ".lines").textContent();
      check(/strangers to love/i.test(text), "second real transcript loads");
      const plBtn = inShadow(yt, "transcript", "button:has-text('whole playlist')");
      check(await plBtn.isVisible(), "playlist download is offered");
      // Read the playlist only (fetching 100 transcripts takes minutes).
      const pl = await worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ url: "https://www.youtube.com/*" });
        const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => chrome.runtime.sendMessage({ type: "SIMPL_TOOL_YT_PLAYLIST", listId: "PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI" }) });
        return r.result;
      });
      check(pl?.ok && pl.videos.length > 50 && pl.videos.every((v) => /^[\w-]{11}$/.test(v.videoId)), `real playlist is read (${pl?.title}: ${pl?.videos?.length} videos${pl?.error ? `, ${pl.error}` : ""})`);
    });

    // ------------------------------------------------ Real website
    const web = await context.newPage();
    watch(web, "site");
    await web.goto(SITE, { waitUntil: "domcontentloaded", timeout: 45000 });
    await web.waitForTimeout(800);
    const links = await web.evaluate((origin) => [...new Set([...document.querySelectorAll("a[href]")].map((a) => a.href).filter((h) => h.startsWith(origin) && !h.includes("#")))].slice(3, 6), new URL(SITE).origin);

    await step("Links to PDF on real pages", async () => {
      const pdfPage = context.waitForEvent("page");
      await worker.evaluate(async (items) => {
        const id = `live${Date.now()}`;
        await chrome.storage.local.set({ [`simpl_pdf_job_${id}`]: { mode: "links", items, title: "Live test", sourceUrl: "", options: {}, created: Date.now() } });
        await chrome.tabs.create({ url: chrome.runtime.getURL(`toolkit/pdf.html?job=${id}`) });
      }, links.map((url) => ({ url, title: "" })));
      const p = await pdfPage;
      watch(p, "pdf.html");
      const dl = await p.waitForEvent("download", { timeout: 120000 });
      const bytes = readFileSync(await dl.path());
      const pages = (bytes.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;
      check(bytes.slice(0, 5).toString() === "%PDF-" && pages > links.length, `PDF of ${links.length} real pages (${dl.suggestedFilename()}, ${pages} pages, ${Math.round(bytes.length / 1024)} KB)`);
      if (SHOTS) await p.screenshot({ path: join(SHOTS, "live-pdf.png") });
      await p.close();
    });

    await step("Save page as PDF on a real page", async () => {
      await web.bringToFront();
      const one = context.waitForEvent("page");
      await run("pagepdf", SITE);
      const p = await one;
      const dl = await p.waitForEvent("download", { timeout: 60000 });
      const bytes = readFileSync(await dl.path());
      check(bytes.slice(0, 5).toString() === "%PDF-" && bytes.length > 20000, `Save page as PDF (${dl.suggestedFilename()}, ${Math.round(bytes.length / 1024)} KB)`);
      await p.close();
    });

    await step("Full-page screenshot of a real page", async () => {
      await web.bringToFront();
      await run("shot", SITE);
      await web.waitForTimeout(300);
      const shotPage = context.waitForEvent("page");
      await inShadow(web, "shot", "button:has-text('Full page')").click();
      const p = await shotPage;
      await p.waitForFunction(() => document.getElementById("img")?.naturalWidth > 0, null, { timeout: 60000 });
      const dims = await p.evaluate(() => [document.getElementById("img").naturalWidth, document.getElementById("img").naturalHeight]);
      check(dims[0] >= 1200 && dims[1] > 800, `full-page screenshot (${dims.join("×")})`);
      await p.close();
    });

    await step("Grab images from a real page", async () => {
      await web.goto("https://github.com/", { waitUntil: "domcontentloaded", timeout: 45000 });
      await web.waitForTimeout(1500);
      const gal = context.waitForEvent("page");
      await run("images", "https://github.com/");
      const p = await gal;
      await p.waitForSelector(".tile", { timeout: 30000 });
      const tiles = await p.locator(".tile").count();
      check(tiles >= 3, `image gallery lists the real page's images (${tiles})`);
      if (SHOTS) await p.screenshot({ path: join(SHOTS, "live-images.png") });
      await p.close();
    });

    await step("Export cookies for a real site", async () => {
      await web.bringToFront();
      const cp = context.waitForEvent("page");
      await run("cookies", "https://github.com/");
      const p = await cp;
      await p.waitForTimeout(800);
      const dl = p.waitForEvent("download");
      await p.locator("#download").click();
      const txt = readFileSync(await (await dl).path(), "utf8");
      const rows = txt.split("\n").filter((l) => /github\.com\t/.test(l));
      check(txt.startsWith("# Netscape HTTP Cookie File") && rows.length >= 1, `cookies.txt for github.com (${rows.length} cookies)`);
      await p.close();
    });

    await step("Copy as Markdown on a real page", async () => {
      await web.goto(SITE, { waitUntil: "domcontentloaded", timeout: 45000 });
      await web.waitForTimeout(500);
      await run("markdown", SITE);
      await web.waitForTimeout(500);
      const md = await inShadow(web, "markdown", "textarea").inputValue();
      check(md.length > 500 && /^# /.test(md), `Markdown of the real page (${md.length} chars)`);
    });

    check(!errors.length, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  } finally {
    await context.close();
  }
  console.log(failures ? `\n${failures} live check(s) failed` : "\nall live checks passed");
  process.exitCode = failures ? 1 : 0;
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
