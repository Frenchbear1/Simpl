#!/usr/bin/env node
// End-to-end check of Simpl's ad blocking in a real Chromium with the
// extension loaded. Every hostname resolves to a local test server, so no
// real ad network is contacted.
//
//   node tools/e2e-adblock.mjs          (needs Playwright; uses xvfb if present)

import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 8765;

const pages = {
  "/ads": `<!doctype html><html><head><title>ads</title></head><body>
    <div id="content">Real content</div>
    <div class="adsbygoogle-box" style="display:block;width:300px;height:250px">ad</div>
    <div class="ad-banner-top" style="height:90px">banner</div>
    <script src="http://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script>
    <script src="http://www.google-analytics.com/analytics.js"></script>
    <img src="http://ad.doubleclick.net/ddm/ad.gif">
  </body></html>`,
  "/scriptlet": `<!doctype html><html><head><script>window.pageSawAdLight = String(window.adLight);</script></head><body>ok</body></html>`,
  "/procedural": `<!doctype html><html><body>
    <div class="elementor-section" id="adbox"><span>Advertisement</span></div>
    <div class="elementor-section" id="keep"><span>Article text</span></div>
  </body></html>`
};

const server = createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  const body = pages[url.pathname];
  if (body) {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(body);
    return;
  }
  response.writeHead(200, { "content-type": url.pathname.endsWith(".js") ? "text/javascript" : "text/plain" });
  response.end(url.pathname.endsWith(".js") ? "window.__realAdScriptLoaded = true;" : "x");
});

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

const main = async () => {
  await new Promise((done) => server.listen(PORT, done));
  const profile = mkdtempSync(join(tmpdir(), "simpl-e2e-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${ROOT}`,
      `--load-extension=${ROOT}`,
      `--host-resolver-rules=MAP * 127.0.0.1:${PORT}, EXCLUDE localhost`,
      "--no-proxy-server"
    ]
  });
  try {
    let [worker] = context.serviceWorkers();
    if (!worker) {
      worker = await context.waitForEvent("serviceworker");
    }
    // Wait for the engine to apply its settings.
    let status = null;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      status = await worker.evaluate(async () => {
        const data = await chrome.storage.local.get("simpl_filter_status");
        const scripts = await chrome.scripting.getRegisteredContentScripts();
        const rulesets = await chrome.declarativeNetRequest.getEnabledRulesets();
        return { status: data.simpl_filter_status, scripts: scripts.length, rulesets };
      });
      if (status.status) {
        break;
      }
      await new Promise((done) => setTimeout(done, 500));
    }
    check("rulesets enabled", status.rulesets.length === 3, status.rulesets.join(","));
    check("scriptlets registered", status.scripts > 0, `${status.scripts} scripts`);
    check("no list failed", !(status.status?.failedLists || []).length);

    const page = await context.newPage();
    const blocked = [];
    page.on("requestfailed", (request) => {
      if (request.failure()?.errorText.includes("ERR_BLOCKED_BY_CLIENT")) {
        blocked.push(request.url());
      }
    });

    await page.goto("http://news.simpl-test.com/ads");
    await page.waitForTimeout(1500);
    check("ad script blocked or neutered", !(await page.evaluate(() => window.__realAdScriptLoaded === true)));
    check("doubleclick image blocked", blocked.some((url) => url.includes("doubleclick")), `${blocked.length} blocked`);
    const hidden = await page.evaluate(() => getComputedStyle(document.querySelector(".adsbygoogle-box")).display);
    check("generic element hiding", hidden === "none", hidden);
    const contentShown = await page.evaluate(() => getComputedStyle(document.getElementById("content")).display);
    check("content stays visible", contentShown !== "none");

    await page.goto("http://news.simpl-test.com/ads?utm_source=newsletter&id=7");
    check("tracking parameter removed", !page.url().includes("utm_source") && page.url().includes("id=7"), page.url());

    await page.goto("http://becclesandbungayjournal.co.uk/scriptlet");
    const adLight = await page.evaluate(() => window.pageSawAdLight);
    check("scriptlet set-constant ran before page", adLight === "true", adLight);

    await page.goto("http://bayequest.com/procedural");
    await page.waitForTimeout(1200);
    const procedural = await page.evaluate(() => [
      getComputedStyle(document.getElementById("adbox")).display,
      getComputedStyle(document.getElementById("keep")).display
    ]);
    check("procedural :has-text() hides", procedural[0] === "none" && procedural[1] !== "none", procedural.join(","));

    // Pause the site and confirm everything stops there.
    await worker.evaluate(() => self.SimplAdblock.handleMessage({ type: "SIMPL_SET_SITE_PAUSED", host: "news.simpl-test.com", paused: true }, {}));
    blocked.length = 0;
    await page.goto("http://news.simpl-test.com/ads");
    await page.waitForTimeout(1200);
    const pausedHidden = await page.evaluate(() => getComputedStyle(document.querySelector(".adsbygoogle-box")).display);
    check("paused site: nothing blocked", !blocked.length, blocked.join(" "));
    check("paused site: nothing hidden", pausedHidden !== "none", pausedHidden);
    await worker.evaluate(() => self.SimplAdblock.handleMessage({ type: "SIMPL_SET_SITE_PAUSED", host: "news.simpl-test.com", paused: false }, {}));

    // Optional lists switch on.
    const listStatus = await worker.evaluate(() => self.SimplAdblock.handleMessage({ type: "SIMPL_SET_FILTER_LIST", id: "cookies", enabled: true }, {}));
    check("cookie list turns on", listStatus.lists.find((list) => list.id === "cookies")?.active === true);
    const rulesets = await worker.evaluate(() => chrome.declarativeNetRequest.getEnabledRulesets());
    check("cookie ruleset enabled", rulesets.includes("simpl_cookies"), rulesets.join(","));

    // Scriptlets are session-only; after a browser restart they come back.
    const restored = await worker.evaluate(async () => {
      const ids = (await chrome.scripting.getRegisteredContentScripts()).map((script) => script.id);
      await chrome.scripting.unregisterContentScripts({ ids });
      await chrome.storage.session.clear();
      const started = performance.now();
      await self.SimplAdblock.applySettings();
      return {
        scripts: (await chrome.scripting.getRegisteredContentScripts()).filter((script) => !script.persistAcrossSessions).length,
        ms: Math.round(performance.now() - started)
      };
    });
    check("scriptlets re-registered after restart", restored.scripts > 0, `${restored.scripts} scripts in ${restored.ms}ms`);

    // Live toggling on an open page, without reloading it.
    await page.goto("http://news.simpl-test.com/ads");
    await page.waitForTimeout(800);
    const adDisplay = () => page.evaluate(() => getComputedStyle(document.querySelector(".adsbygoogle-box")).display);
    const toggle = (enabled) => worker.evaluate((value) => self.SimplAdblock.handleMessage({ type: "SIMPL_SET_ADBLOCK_ENABLED", enabled: value }, {}), enabled);
    const timings = [];
    for (const enabled of [false, true, false, true]) {
      const started = Date.now();
      await toggle(enabled);
      timings.push(Date.now() - started);
      await page.waitForTimeout(600);
      const display = await adDisplay();
      check(`live toggle ${enabled ? "on hides" : "off shows"} the ad`, enabled ? display === "none" : display !== "none", display);
    }
    check("master switch toggles quickly", Math.max(...timings) < 3000, `${timings.join("/")}ms`);

    // Master switch off.
    await worker.evaluate(() => self.SimplAdblock.handleMessage({ type: "SIMPL_SET_ADBLOCK_ENABLED", enabled: false }, {}));
    const off = await worker.evaluate(async () => ({
      rulesets: await chrome.declarativeNetRequest.getEnabledRulesets(),
      scripts: (await chrome.scripting.getRegisteredContentScripts()).length
    }));
    check("master switch off clears everything", !off.rulesets.length && !off.scripts, JSON.stringify(off));
  } finally {
    await context.close();
    server.close();
    rmSync(profile, { recursive: true, force: true });
  }
  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
};

main().catch((error) => {
  console.error(error);
  server.close();
  process.exit(1);
});
