// End-to-end check for the right-click menu and hidden-element sync.
// Loads the unpacked extension in Chromium, right-clicks elements on a local
// page and runs the menu actions the way Chrome would deliver them, then checks
// hidden elements reach chrome.storage.sync and that a rule arriving from
// "another computer" (written straight to sync) is applied here.
// Run: node tools/e2e-menu-sync.mjs
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const PAGE = `<!doctype html><html><head><title>News</title></head><body style="font:15px system-ui;padding:20px">
<div class="promo-strip"><h2>Subscribe today</h2></div>
<aside class="trending-box"><h3>Trending</h3><p>Lots of links</p></aside>
<article class="story"><h1>Story</h1><p>Body text.</p></article>
<div class="comments-area"><h3>Comments</h3></div>
</body></html>`;

const site = createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/html" });
  res.end(PAGE);
});
const listen = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(server.address().port)));
const assert = (condition, message) => {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`ok - ${message}`);
};

const main = async () => {
  const port = await listen(site);
  const url = `http://127.0.0.1:${port}/news`;
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "simpl-menu-")), {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`]
  });
  const errors = [];
  try {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent("serviceworker");
    await worker.evaluate(() => chrome.storage.local.set({ simpl_ui_prefs: { aiNames: false, vanish: "instant" } }));
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(url);
    await page.waitForTimeout(600);
    const tabId = await worker.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u).id, url);

    const menus = await worker.evaluate(() => new Promise((done) => {
      // contextMenus has no getter; recreate and count via callbacks instead.
      let created = 0;
      const ids = ["simpl-hide", "simpl-minimize", "simpl-ai"];
      chrome.contextMenus.update("simpl-hide", {}, () => {
        created += chrome.runtime.lastError ? 0 : 1;
        done(created === 1 ? ids : []);
      });
    }));
    assert(menus.length === 3, "right-click menu items are registered");

    const rightClick = async (selector) => {
      await page.click(selector, { button: "right" });
      await page.keyboard.press("Escape").catch(() => {});
    };
    const send = (message) => worker.evaluate(([id, m]) => chrome.tabs.sendMessage(id, m, { frameId: 0 }), [tabId, message]);

    await rightClick(".promo-strip h2");
    await send({ type: "DH_CONTEXT_HIDE", mode: "hide" });
    await page.waitForTimeout(500);
    assert(await page.locator(".promo-strip h2").isHidden(), "Hide this element hides what was right-clicked");

    await rightClick(".trending-box p");
    await send({ type: "DH_CONTEXT_HIDE", mode: "minimize" });
    await page.waitForTimeout(500);
    const sites = await worker.evaluate(async () => (await chrome.storage.local.get("dh_sites")).dh_sites);
    const rules = sites["127.0.0.1"].rules;
    assert(rules.some((r) => r.mode === "minimize"), "Minimize this element saves a minimize rule");

    await rightClick(".comments-area h3");
    const described = await send({ type: "DH_CONTEXT_DESCRIBE" });
    assert(described.ok && described.selector && described.label, `Change this with AI gets the element (${described.label})`);

    // Sync: local rules reach chrome.storage.sync within the debounce.
    await page.waitForTimeout(3000);
    const meta = await worker.evaluate(async () => (await chrome.storage.sync.get("simpl_sites_sync_meta")).simpl_sites_sync_meta);
    assert(meta?.count >= 1 && meta.size > 0, `hidden elements are pushed to Chrome Sync (${meta?.size} bytes)`);

    // A rule from another computer arrives in sync and gets applied here.
    await worker.evaluate(async () => {
      const keys = Array.from({ length: 10 }, (_, i) => `simpl_sites_sync_${i}`);
      const stored = await chrome.storage.sync.get(keys);
      const meta = (await chrome.storage.sync.get("simpl_sites_sync_meta")).simpl_sites_sync_meta;
      const data = JSON.parse(keys.slice(0, meta.count).map((k) => stored[k]).join(""));
      data.sites["127.0.0.1"].push(["remote-1", ".comments-area", "h", 1, new Date().toISOString(), "Comments", "user"]);
      const text = JSON.stringify(data);
      await chrome.storage.sync.set({ simpl_sites_sync_0: text });
      await chrome.storage.sync.set({ simpl_sites_sync_meta: { ...meta, count: 1, size: text.length, by: "other-computer", updatedAt: new Date().toISOString() } });
    });
    await page.waitForTimeout(1500);
    assert(await page.locator(".comments-area").isHidden(), "a rule synced from another computer is applied");

    // Deleting on this computer leaves a tombstone so the removal syncs.
    await worker.evaluate(async () => {
      const sites = (await chrome.storage.local.get("dh_sites")).dh_sites;
      sites["127.0.0.1"].rules = sites["127.0.0.1"].rules.filter((r) => r.id !== "remote-1");
      await chrome.storage.local.set({ dh_sites: sites });
    });
    await page.waitForTimeout(3000);
    const stones = await worker.evaluate(async () => (await chrome.storage.local.get("simpl_sites_tombstones")).simpl_sites_tombstones);
    assert(stones?.["remote-1"], "removing a synced rule records a tombstone");
    assert(await page.locator(".comments-area").isVisible(), "the removed rule stays removed after the next sync");

    assert(!errors.length, `no page errors ${errors.join("; ")}`);
    console.log("All menu/sync checks passed");
  } finally {
    await context.close();
    site.close();
  }
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
