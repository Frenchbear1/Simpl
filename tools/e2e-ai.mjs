#!/usr/bin/env node
// End-to-end check of AI website modification against a mock Ollama server.
// Needs Playwright with Chromium:  node tools/e2e-ai.mjs [--shots <dir>]
//
// It loads the unpacked extension, points the Ollama provider at a local mock
// that returns a fixed plan, then drives: scan → generate → preview → undo →
// save preset → auto-apply on reload → JavaScript action → repair diagnosis.

import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const shotsIndex = process.argv.indexOf("--shots");
const SHOTS = shotsIndex > -1 ? resolve(process.argv[shotsIndex + 1]) : "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const PAGE = `<!doctype html><html><head><title>Test News</title>
<style>body{font-family:sans-serif;margin:0} .layout{display:flex} aside.sidebar{width:240px;background:#eee}
main{flex:1;max-width:600px;padding:20px} .cookie-banner{position:fixed;bottom:0;left:0;right:0;background:#333;color:#fff;padding:20px}</style>
</head><body>
<header id="top"><nav aria-label="Main"><a href="/">Home</a></nav></header>
<div class="layout">
  <aside class="sidebar" id="sidebar"><h3>Trending</h3><p>Ad: buy things</p></aside>
  <main><h1>Big story</h1><p class="article-text">Lorem ipsum dolor sit amet.</p>
  <video id="clip" width="320" height="180" muted></video>
  <button id="later" data-testid="late-button" hidden>Late</button></main>
</div>
<div class="cookie-banner" role="dialog">We use cookies <button class="accept">OK</button></div>
<script>window.siteApi = { greet(){ return "hi"; }, version: 3 }; setTimeout(()=>{ const b=document.createElement('div'); b.className='late-promo'; b.textContent='Promo'; document.querySelector('main').append(b); }, 600);</script>
</body></html>`;

const PLAN = {
  title: "Hide sidebar and banner",
  category: "Ads & clutter",
  description: "Hides the trending sidebar, the cookie banner and late promos, and widens the article.",
  summary: "Hides the sidebar and cookie banner and lets the article use the full width.",
  actions: [
    { type: "hide", selector: "#sidebar" },
    { type: "hide", selector: ".cookie-banner" },
    { type: "remove", selector: ".late-promo" },
    { type: "style", selector: "main", styles: { "max-width": "none" } },
    { type: "media", selector: "#clip", op: "playbackRate", value: 1.5 },
    { type: "hide", selector: ".does-not-exist" }
  ],
  css: "h1 { color: rgb(200, 0, 0) !important; }",
  persist: true,
  confidence: 0.9
};

const JS_PLAN = {
  title: "Mark page",
  category: "Productivity",
  description: "Sets a flag using the site's API.",
  actions: [],
  js: "window.__simplMarked = window.siteApi.greet(); document.body.dataset.marked = 'yes';",
  undoJs: "delete window.__simplMarked; delete document.body.dataset.marked;"
};

let chatRequests = [];
let nextPlan = PLAN;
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
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ message: { role: "assistant", content: `Here you go:\n${JSON.stringify(nextPlan)}` } }));
    return;
  }
  res.writeHead(404);
  res.end();
});

const site = createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/html" });
  res.end(PAGE);
});

const listen = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(server.address().port)));

const main = async () => {
  const ollamaPort = await listen(ollama);
  const sitePort = await listen(site);
  const siteUrl = `http://127.0.0.1:${sitePort}/article`;
  const userDataDir = mkdtempSync(join(tmpdir(), "simpl-e2e-"));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`]
  });
  try {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent("serviceworker");
    const extensionId = new URL(worker.url()).host;
    const errors = [];

    await worker.evaluate(async (port) => {
      await chrome.storage.sync.set({
        simpl_ai_settings: { activeProvider: "ollama", models: { ollama: "mock-coder:7b" }, autoRunPresets: true, showPresetToast: true, allowJavaScript: true, scanDetail: "standard", syncPresetsWithChrome: true }
      });
      await chrome.storage.local.set({ simpl_ai_providers: { ollama: { baseUrl: `http://127.0.0.1:${port}`, model: "mock-coder:7b" } } });
    }, ollamaPort);

    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`page: ${error.message}`));
    await page.goto(siteUrl);
    await page.waitForTimeout(800);

    // Use an extension page to talk to the service worker like the side panel does.
    const panel = await context.newPage();
    panel.on("pageerror", (error) => errors.push(`panel: ${error.message}`));
    panel.on("console", (msg) => {
      if (msg.type() === "error") errors.push(`panel console: ${msg.text()}`);
    });
    const tabId = await worker.evaluate(async (url) => (await chrome.tabs.query({})).find((t) => t.url === url).id, siteUrl);
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html?tab=${tabId}`);
    await panel.waitForSelector("#generateButton");
    await panel.waitForFunction(() => document.getElementById("providerChip").classList.contains("ok"));

    // Scan
    const scan = await panel.evaluate((id) => chrome.runtime.sendMessage({ type: "SIMPL_AI_SCAN_TAB", tabId: id }), tabId);
    assert.ok(scan.ok, scan.error);
    assert.match(scan.scan.outline, /aside#sidebar/);
    assert.ok(scan.scan.media.some((m) => m.selector === "#clip"), "video found");
    assert.ok(scan.scan.overlays.some((o) => /cookie-banner/.test(o.selector)), "fixed banner found");
    assert.ok(scan.scan.javascript.globals.some((g) => g.startsWith("siteApi")), "exposed globals found");
    console.log("✓ scan finds DOM, video, overlays and exposed globals");

    // Generate through the UI
    await panel.fill("#requestInput", "Hide the sidebar and cookie banner");
    await panel.click("#generateButton");
    await panel.waitForSelector("#resultCard:not([hidden])", { timeout: 20000 });
    assert.equal(await panel.textContent("#resultTitle"), PLAN.title);
    const prompt = chatRequests.at(-1).messages.map((m) => m.content).join("\n");
    assert.match(prompt, /Hide the sidebar and cookie banner/);
    assert.match(prompt, /aside#sidebar/);
    assert.match(prompt, /cookie-banner/);
    assert.doesNotMatch(prompt, /siteApi/, "focused mode leaves out unrelated page scripts");
    assert.equal(chatRequests.at(-1).format, "json");
    assert.match(await panel.textContent("#resultMeta"), /relevant parts only/);
    console.log("✓ generate sends only the relevant parts of the page");

    // Fallback: the same request with the whole page
    const focusedChars = prompt.length;
    await panel.click("#retryFull");
    await panel.waitForFunction((n) => document.getElementById("resultMeta").textContent.includes("whole page"), null, { timeout: 20000 });
    const fullPrompt = chatRequests.at(-1).messages.map((m) => m.content).join("\n");
    assert.match(fullPrompt, /siteApi/);
    assert.ok(fullPrompt.length > focusedChars, `whole page (${fullPrompt.length}) is bigger than focused (${focusedChars})`);
    assert.equal(await panel.isVisible("#retryFull"), false);
    if (SHOTS) await panel.screenshot({ path: join(SHOTS, "panel-result.png"), fullPage: true });
    console.log(`✓ "Try again with the whole page" resends the full scan (${focusedChars} → ${fullPrompt.length} chars)`);
    assert.equal(await panel.locator("#examples").count(), 0, "suggested prompts are gone");

    // Preview
    await panel.click("#previewButton");
    await panel.waitForSelector("#appliedRow:not([hidden])", { timeout: 10000 });
    const report = await panel.textContent("#applyReport");
    assert.match(report, /could not be found/, "the missing selector is reported");
    let look = await page.evaluate(() => ({
      sidebar: getComputedStyle(document.getElementById("sidebar")).display,
      banner: getComputedStyle(document.querySelector(".cookie-banner")).display,
      main: getComputedStyle(document.querySelector("main")).maxWidth,
      h1: getComputedStyle(document.querySelector("h1")).color,
      rate: document.getElementById("clip").playbackRate,
      promo: document.querySelectorAll(".late-promo").length
    }));
    assert.deepEqual(look, { sidebar: "none", banner: "none", main: "none", h1: "rgb(200, 0, 0)", rate: 1.5, promo: 0 });
    if (SHOTS) {
      await page.screenshot({ path: join(SHOTS, "page-preview.png") });
      await panel.screenshot({ path: join(SHOTS, "panel-applied.png"), fullPage: true });
    }
    console.log("✓ preview applies actions, CSS, media and removes late elements");

    // Undo
    await panel.click("#undoPreview");
    await page.waitForTimeout(200);
    look = await page.evaluate(() => ({
      sidebar: getComputedStyle(document.getElementById("sidebar")).display,
      banner: getComputedStyle(document.querySelector(".cookie-banner")).display,
      main: getComputedStyle(document.querySelector("main")).maxWidth,
      rate: document.getElementById("clip").playbackRate,
      promo: document.querySelectorAll(".late-promo").length,
      styleAttr: document.getElementById("sidebar").getAttribute("style")
    }));
    assert.deepEqual(look, { sidebar: "block", banner: "block", main: "600px", rate: 1, promo: 1, styleAttr: null });
    console.log("✓ undo restores the page exactly");

    // Preview again and save as preset
    await panel.click("#previewButton");
    await panel.waitForSelector("#appliedRow:not([hidden])");
    await panel.click("#saveButton");
    await panel.waitForSelector("#saveForm:not([hidden])");
    assert.equal(await panel.inputValue("#saveHost"), "127.0.0.1");
    await panel.click("#confirmSave");
    await panel.waitForSelector("#presetList .preset", { timeout: 5000 });
    const presets = await worker.evaluate(async () => (await chrome.storage.local.get("simpl_ai_presets")).simpl_ai_presets);
    const saved = Object.values(presets);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].category, "Ads & clutter");
    assert.equal(saved[0].autoRun, true);
    await page.waitForTimeout(500);
    const appliedCount = await page.evaluate(() => document.querySelectorAll("style[id^='simpl-ai-style-']").length);
    assert.equal(appliedCount, 1, "preset applied exactly once after saving");
    console.log("✓ save as preset (auto-titled, categorised) applies once");

    // Reload: preset re-applies with no AI request
    const before = chatRequests.length;
    await page.reload();
    await page.waitForFunction(() => getComputedStyle(document.getElementById("sidebar")).display === "none", null, { timeout: 5000 });
    await page.waitForTimeout(1200);
    assert.equal(await page.evaluate(() => document.querySelectorAll(".late-promo").length), 0, "persist removes late elements");
    assert.equal(chatRequests.length, before, "no AI call on revisit");
    await page.waitForFunction(() => document.querySelector("simpl-ai-ui")?.shadowRoot?.querySelector(".text")?.textContent, null, { timeout: 6000 });
    const toast = await page.evaluate(() => document.querySelector("simpl-ai-ui")?.shadowRoot?.querySelector(".text")?.textContent || "");
    assert.match(toast, /Simpl applied/, "same missing count as last time: no warning");
    const baseline = await worker.evaluate(async () => (await chrome.storage.local.get("simpl_ai_missing_baseline")).simpl_ai_missing_baseline);
    const [baseKey] = Object.keys(baseline);
    assert.match(baseKey, /\|http:\/\/127\.0\.0\.1:\d+\/article$/, "count is stored per page link");
    assert.equal(baseline[baseKey].count, 1);
    // Pretend nothing was missing last time: the warning should appear once.
    await worker.evaluate(async (key) => {
      const data = (await chrome.storage.local.get("simpl_ai_missing_baseline")).simpl_ai_missing_baseline;
      data[key].count = 0;
      await chrome.storage.local.set({ simpl_ai_missing_baseline: data });
    }, baseKey);
    await page.reload();
    await page.waitForFunction(() => /now can't find/.test(document.querySelector("simpl-ai-ui")?.shadowRoot?.querySelector(".text")?.textContent || ""), null, { timeout: 8000 });
    assert.match(await page.evaluate(() => document.querySelector("simpl-ai-ui").shadowRoot.querySelector(".text").textContent), /now can't find 1 part of this page \(was 0\)/);
    await page.reload();
    await page.waitForFunction(() => /Simpl applied/.test(document.querySelector("simpl-ai-ui")?.shadowRoot?.querySelector(".text")?.textContent || ""), null, { timeout: 8000 });
    console.log("✓ missing-part warning shows only when the count for this page goes up");
    const status = await worker.evaluate(async () => (await chrome.storage.local.get("simpl_ai_preset_status")).simpl_ai_preset_status);
    assert.equal(Object.values(status)[0].unmatched, 1);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, "page-auto-applied.png") });
    console.log("✓ preset auto-applies on revisit without an AI request, status recorded");

    // Repair diagnosis prompt
    await panel.reload();
    await panel.waitForSelector("#presetList .preset-repair");
    nextPlan = { ...PLAN, actions: PLAN.actions.slice(0, 5) };
    await panel.click("#presetList .preset-repair");
    await panel.waitForSelector("#repairRow:not([hidden]), #previewRow:not([hidden])", { timeout: 20000 });
    const repairPrompt = chatRequests.at(-1).messages.map((m) => m.content).join("\n");
    assert.match(repairPrompt, /repair a saved preset/);
    assert.match(repairPrompt, /\.does-not-exist → 0/);
    await panel.click("#previewButton");
    await panel.waitForSelector("#repairRow:not([hidden])");
    await panel.click("#saveRepair");
    await page.waitForTimeout(800);
    const repaired = Object.values(await worker.evaluate(async () => (await chrome.storage.local.get("simpl_ai_presets")).simpl_ai_presets))[0];
    assert.equal(repaired.actions.length, 5);
    assert.equal(repaired.history.length, 1);
    assert.ok(repaired.repairedAt);
    console.log("✓ AI repair sees broken selectors and saves a fix with version history");

    // AI JavaScript only runs through chrome.userScripts. Without "Allow user
    // scripts" it must not run at all (no eval fallback), and the panel says why.
    nextPlan = JS_PLAN;
    await panel.fill("#requestInput", "Mark the page");
    await panel.click("#generateButton");
    await panel.waitForFunction(() => document.getElementById("resultTitle").textContent === "Mark page", null, { timeout: 20000 });
    assert.equal(await panel.isVisible("#jsNotice"), true, "JavaScript notice shown");
    assert.match(JSON.stringify(chatRequests.at(-1)), /JavaScript cannot run for this user/, "AI is told to avoid JavaScript");
    await panel.click("#previewButton");
    await panel.waitForSelector("#appliedRow:not([hidden])");
    assert.equal(await page.evaluate(() => document.body.dataset.marked), undefined, "JavaScript must not run without user scripts");
    assert.match(await panel.textContent("#applyReport"), /Allow user scripts/);
    await panel.click("#undoPreview");
    await page.waitForTimeout(300);
    console.log("✓ AI JavaScript never runs without user scripts (no eval fallback)");

    // Clickable scan: list pop-ups, pick one, ask the AI to remove just that
    nextPlan = { ...PLAN, title: "Remove cookie banner", actions: [{ type: "hide", selector: ".cookie-banner" }], css: "" };
    await panel.evaluate((id) => chrome.tabs.sendMessage(id, { type: "SIMPL_AI_UNDO_ALL" }), tabId);
    await panel.click("#scanButton");
    await panel.waitForSelector("#scanCard:not([hidden])");
    await panel.click("#scanStats button.stat:has-text('pop-ups')");
    await panel.waitForSelector("#scanItems .scan-item");
    const overlayRow = panel.locator("#scanItems .scan-item", { hasText: "cookie" }).first();
    await overlayRow.locator("input").check();
    assert.match(await panel.textContent("#scanSelectedCount"), /1 selected/);
    await panel.click("#scanStats button.stat:has-text('buttons')");
    await panel.waitForSelector("#scanItems .scan-item");
    assert.ok(await panel.locator("#scanItems .scan-item").count() > 0, "buttons are listed");
    if (SHOTS) await panel.screenshot({ path: join(SHOTS, "panel-scan.png"), fullPage: true });
    await panel.click("#scanRemove");
    await panel.waitForFunction(() => document.getElementById("resultTitle").textContent === "Remove cookie banner", null, { timeout: 20000 });
    const pickedPrompt = chatRequests.at(-1).messages.map((m) => m.content).join("\n");
    assert.match(pickedPrompt, /Elements the user selected/);
    assert.match(pickedPrompt, /cookie-banner/);
    assert.doesNotMatch(pickedPrompt, /siteApi/);
    assert.equal(await panel.isVisible("#focusChip"), true);
    await panel.click("#clearFocus");
    assert.equal(await panel.isVisible("#focusChip"), false);
    console.log(`✓ scan categories open, picked elements go to the AI on their own (${pickedPrompt.length} chars)`);

    // Out-of-order undo of two changes that touch the same style, plus media and scroll undo
    const both = await page.evaluate(() => getComputedStyle(document.querySelector("h1")).display);
    const a = await panel.evaluate((id) => chrome.tabs.sendMessage(id, { type: "SIMPL_AI_APPLY", plan: { actions: [{ type: "hide", selector: "h1" }] }, label: "A" }), tabId);
    const b = await panel.evaluate((id) => chrome.tabs.sendMessage(id, { type: "SIMPL_AI_APPLY", plan: { actions: [{ type: "hide", selector: "h1" }, { type: "media", selector: "#clip", op: "seek", value: 0 }] }, label: "B" }), tabId);
    await panel.evaluate(([id, modId]) => chrome.tabs.sendMessage(id, { type: "SIMPL_AI_UNDO", modId }), [tabId, a.modId]);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("h1")).display), "none", "B still hides after undoing A first");
    await panel.evaluate(([id, modId]) => chrome.tabs.sendMessage(id, { type: "SIMPL_AI_UNDO", modId }), [tabId, b.modId]);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("h1")).display), both, "fully restored after both undos");
    assert.equal(await page.evaluate(() => document.querySelector("h1").getAttribute("style")), null);
    const late = await panel.evaluate((id) => chrome.tabs.sendMessage(id, { type: "SIMPL_AI_APPLY", plan: { actions: [{ type: "scroll", selector: "#late-anchor" }] }, label: "Scroll" }), tabId);
    assert.equal(late.report.actions[0].matched, 0, "scroll to a missing target is not reported as done");
    console.log("✓ out-of-order undo keeps the other change; scroll waits for its target");

    // Options pages render
    const options = await context.newPage();
    options.on("pageerror", (error) => errors.push(`options: ${error.message}`));
    for (const hash of ["ai", "presets", "sync", "hidden"]) {
      await options.goto(`chrome-extension://${extensionId}/options.html#${hash}`);
      await options.waitForTimeout(400);
      if (SHOTS) await options.screenshot({ path: join(SHOTS, `options-${hash}.png`), fullPage: true });
    }
    await options.goto(`chrome-extension://${extensionId}/options.html#ai`);
    await options.click("#addProvider");
    await options.click("#providerChoices .choice:nth-child(4)");
    await options.click("#toStep3");
    await options.fill("#baseUrlInput", `http://127.0.0.1:${ollamaPort}`);
    await options.click("#testConnection");
    await options.waitForSelector(".wizard-step[data-step='4']:not([hidden]) .model.selected", { timeout: 5000 });
    if (SHOTS) await options.screenshot({ path: join(SHOTS, "options-wizard-model.png"), fullPage: true });
    await options.goto(`chrome-extension://${extensionId}/options.html#presets`);
    await options.waitForSelector(".preset-card");
    await options.click(".preset-card .p-duplicate");
    await options.waitForSelector("#presetDialog[open]");
    await options.click("#dialogCancel");
    await options.waitForFunction(() => document.querySelectorAll(".preset-card").length === 2);
    console.log("✓ settings: wizard connects and lists models, presets duplicate");

    const popup = await context.newPage();
    popup.on("pageerror", (error) => errors.push(`popup: ${error.message}`));
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await popup.waitForSelector("#openAi");
    if (SHOTS) await popup.screenshot({ path: join(SHOTS, "popup.png") });

    assert.deepEqual(errors, [], `no page errors:\n${errors.join("\n")}`);
    console.log("✓ no errors in page, panel, settings or popup");
  } finally {
    await context.close();
    ollama.close();
    site.close();
  }
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
