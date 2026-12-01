// End-to-end check for readable names and the Minimize option.
// Loads the unpacked extension in Chromium, picks elements on a local test page
// (one hidden, one minimized), checks the Expand bar toggles the element, then
// checks the settings page shows plain names and that "Name with AI" works with
// a mock Ollama. Run: node tools/e2e-names.mjs [screenshot-dir]
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.argv[2] || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const PAGE = `<!doctype html><html><head><title>Shop</title><style>
body{font:15px system-ui;margin:0;padding:20px;max-width:760px}
.maple-banner{background:#fde68a;padding:24px;margin-bottom:12px}
.s-result-item{border:1px solid #ddd;padding:14px;margin:8px 0}
.navFooterCardContent{background:#eef;padding:18px;margin-top:16px}
</style></head><body>
<div class="maple-banner"><h2>Holiday deals are here</h2><p>Save up to 40% on gifts.</p></div>
<div class="a-section s-result-item s-flex-full-width"><h3>Wireless mouse</h3><p>$19.99</p></div>
<div class="a-section s-result-item s-flex-full-width"><h3>USB-C cable</h3><p>$8.99</p></div>
<div class="navFooterCardContent"><h4>Your orders</h4><p>Track packages and returns.</p></div>
</body></html>`;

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
    const userText = data.messages.find((m) => m.role === "user")?.content || "";
    const items = JSON.parse(userText.slice(userText.indexOf("[")));
    const names = items.map((item) => ({ id: item.id, name: item.selector.includes("maple") ? "Holiday deals banner" : `AI name for ${item.current}` }));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ message: { role: "assistant", content: JSON.stringify({ names }) } }));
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

const assert = (condition, message) => {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`ok - ${message}`);
};

const main = async () => {
  const ollamaPort = await listen(ollama);
  const sitePort = await listen(site);
  const siteUrl = `http://127.0.0.1:${sitePort}/shop`;
  const host = `127.0.0.1`;
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "simpl-names-")), {
    channel: "chromium",
    headless: true,
    viewport: { width: 1100, height: 800 },
    deviceScaleFactor: SHOTS ? 2 : 1,
    args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`]
  });
  const errors = [];
  try {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent("serviceworker");
    const extensionId = new URL(worker.url()).host;

    // AI off first: names must come from code alone. aiNames off so no request is made.
    await worker.evaluate(() => chrome.storage.local.set({ simpl_ui_prefs: { aiNames: false, vanish: "instant" } }));

    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`page: ${error.message}`));
    await page.goto(siteUrl);
    await page.waitForTimeout(600);
    const tabId = await worker.evaluate(async (url) => (await chrome.tabs.query({})).find((t) => t.url === url).id, siteUrl);
    const toggle = () => worker.evaluate((id) => chrome.tabs.sendMessage(id, { type: "DH_TOGGLE_PICKER" }), tabId);

    await toggle();
    await page.waitForTimeout(200);

    // 1) Hide the footer card (default mode).
    const footer = await page.locator(".navFooterCardContent").boundingBox();
    await page.mouse.move(footer.x + 30, footer.y + 10);
    await page.waitForTimeout(150);
    const hoverLabel = await page.evaluate(() => document.querySelector("dh-distraction-hider-ui").shadowRoot.querySelector(".label").textContent);
    console.log("hover label:", hoverLabel);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, "picker-hover.png") });
    await page.mouse.click(footer.x + 30, footer.y + 10);
    await page.waitForTimeout(700);
    assert(await page.locator(".navFooterCardContent").isHidden(), "footer card hidden");

    // 2) Switch to Minimize with the toolbar button and pick the banner.
    await page.evaluate(() => document.querySelector("dh-distraction-hider-ui").shadowRoot.querySelector(".mode-minimize").click());
    const banner = await page.locator(".maple-banner").boundingBox();
    await page.mouse.move(banner.x + 300, banner.y + 70);
    await page.waitForTimeout(150);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, "picker-minimize-mode.png") });
    await page.mouse.click(banner.x + 300, banner.y + 70);
    await page.waitForTimeout(700);

    // 3) Alt+click a search result: minimizes even though... mode is still minimize; switch back to hide first.
    await page.evaluate(() => document.querySelector("dh-distraction-hider-ui").shadowRoot.querySelector(".mode-hide").click());
    const result = await page.locator(".s-result-item").first().boundingBox();
    await page.mouse.move(result.x + 200, result.y + 20);
    await page.waitForTimeout(150);
    await page.keyboard.down("Alt");
    await page.mouse.click(result.x + 200, result.y + 20);
    await page.keyboard.up("Alt");
    await page.waitForTimeout(700);
    await toggle();
    await page.waitForTimeout(300);

    const bars = await page.evaluate(() => [...document.querySelectorAll("simpl-minibar")].map((bar) => bar.shadowRoot.querySelector("button").textContent.trim()));
    console.log("bars:", bars);
    assert(await page.locator(".maple-banner").isHidden(), "banner minimized (hidden)");
    assert(bars.length === 3, "one bar for the banner + one per search result");
    if (SHOTS) await page.screenshot({ path: join(SHOTS, "page-minimized.png") });

    await page.locator("simpl-minibar").first().locator("button").click();
    await page.waitForTimeout(200);
    assert(await page.locator(".maple-banner").isVisible(), "Expand shows the banner again");
    const openText = await page.locator("simpl-minibar").first().locator("button").textContent();
    assert(/Minimize/.test(openText), "bar now offers Minimize");
    if (SHOTS) await page.screenshot({ path: join(SHOTS, "page-expanded.png") });
    await page.locator("simpl-minibar").first().locator("button").click();
    await page.waitForTimeout(200);
    assert(await page.locator(".maple-banner").isHidden(), "Minimize folds it back");

    // Reload: minimized state persists without a flash, bars come back.
    await page.reload();
    await page.waitForTimeout(800);
    assert(await page.locator(".maple-banner").isHidden(), "still minimized after reload");
    assert(await page.locator("simpl-minibar").count() === 3, "bars restored after reload");

    // Content added later gets a bar too.
    await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<div class="a-section s-result-item s-flex-full-width"><h3>Late item</h3></div>'));
    await page.waitForTimeout(700);
    assert(await page.locator("simpl-minibar").count() === 4, "late-loaded match gets a bar");

    const rules = await worker.evaluate((h) => chrome.storage.local.get("dh_sites").then((d) => d.dh_sites[h].rules), host);
    console.log(rules.map((r) => `${r.mode} | ${r.name} | ${r.detail} | ${r.selector}`).join("\n"));
    assert(rules.every((rule) => rule.name && !/div|\./.test(rule.name)), "every rule has a plain name");

    // Settings page: names shown, code hidden by default.
    const options = await context.newPage();
    options.on("pageerror", (error) => errors.push(`options: ${error.message}`));
    await options.goto(`chrome-extension://${extensionId}/options.html#hidden`);
    await options.waitForTimeout(800);
    const route = await options.evaluate(() => location.hash);
    const names = await options.$$eval(".rule-name", (els) => els.map((el) => el.value));
    console.log("settings names:", names, route);
    assert(names.length === 3 && names.every(Boolean), "settings lists plain names");
    assert(await options.locator(".rule-selector").first().isHidden(), "selectors hidden by default");
    if (SHOTS) await options.locator("#siteDetail").screenshot({ path: join(SHOTS, "settings-names.png") });
    await options.locator(".code-switch").click();
    await options.waitForTimeout(200);
    assert(await options.locator(".rule-selector").first().isVisible(), "Show code reveals selectors");
    if (SHOTS) await options.locator("#siteDetail").screenshot({ path: join(SHOTS, "settings-code.png") });
    await options.locator(".code-switch").click();

    // Mode select switches the footer to minimize.
    await options.locator(".rule-mode").first().selectOption("minimize");
    await page.waitForTimeout(500);
    assert(await page.locator("simpl-minibar").count() === 5, "switching a rule to Minimize adds its bar on the open page");

    // Rename by hand.
    await options.locator(".rule-name").first().fill("My footer");
    await options.locator(".rule-name").first().press("Enter");
    await options.waitForTimeout(400);

    // AI naming via mock Ollama.
    await worker.evaluate(async (port) => {
      await chrome.storage.sync.set({ simpl_ai_settings: { activeProvider: "ollama", models: { ollama: "mock-coder:7b" } } });
      await chrome.storage.local.set({ simpl_ai_providers: { ollama: { baseUrl: `http://127.0.0.1:${port}`, model: "mock-coder:7b" } } });
    }, ollamaPort);
    await options.reload();
    await options.waitForTimeout(800);
    assert(await options.locator("#aiNameRules").isVisible(), "Name with AI shows once AI is set up");
    await options.locator("#aiNameRules").click();
    await options.waitForTimeout(1500);
    const aiNames = await options.$$eval(".rule-name", (els) => els.map((el) => el.value));
    console.log("after AI:", aiNames);
    assert(aiNames.includes("Holiday deals banner"), "AI name applied");
    assert(aiNames.includes("My footer"), "hand-made name kept");
    assert(chatRequests.length === 1, "one AI request");
    if (SHOTS) await options.locator("#siteDetail").screenshot({ path: join(SHOTS, "settings-ai.png") });
    if (SHOTS) await options.locator(".panel.activity").screenshot({ path: join(SHOTS, "activity.png") });

    const barText = await page.locator("simpl-minibar").first().locator("button").textContent();
    assert(/Holiday deals banner/.test(barText), "page bar picks up the AI name");

    assert(errors.length === 0, `no page errors ${errors.join("; ")}`);
    console.log("All name/minimize checks passed");
  } finally {
    await context.close();
    ollama.close();
    site.close();
  }
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
