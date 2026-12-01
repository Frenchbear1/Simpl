#!/usr/bin/env node
// Unit tests for the shared AI logic (no browser needed):  node tools/test-ai.mjs

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import assert from "node:assert/strict";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const context = vm.createContext({ URL, console, Date, Math, JSON, TextEncoder });
context.globalThis = context;
for (const file of ["ai-shared.js", "ai-providers.js"]) {
  vm.runInContext(readFileSync(join(ROOT, file), "utf8"), context, { filename: file });
}
const AI = context.SimplAI;
const P = context.SimplAIProviders;

let passed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed += 1;
  } catch (error) {
    console.error(`FAIL ${name}\n`, error);
    process.exitCode = 1;
  }
};

test("extractJson handles fences and chatter", () => {
  assert.equal(AI.extractJson("```json\n{\"a\":1}\n```").a, 1);
  assert.equal(AI.extractJson("Sure! Here it is: {\"title\":\"x\",\"nested\":{\"b\":\"}\"}} hope that helps").nested.b, "}");
  assert.throws(() => AI.extractJson("no json here"));
});

test("normalizePlan keeps safe actions and drops unsafe ones", () => {
  const { plan, empty } = AI.normalizePlan({
    title: "Hide stuff",
    category: "ads",
    actions: [
      { type: "hide", selector: "#sidebar" },
      { type: "setAttribute", selector: "a", name: "onclick", value: "alert(1)" },
      { type: "setAttribute", selector: "a", name: "href", value: "javascript:alert(1)" },
      { type: "style", selector: "main", styles: { maxWidth: "1200px", background: "url(javascript:x)" } },
      { type: "media", op: "playbackRate", value: 1.5 },
      { type: "css", css: "body{font-size:18px}" },
      { type: "explode", selector: "x" },
      { type: "insertElement", selector: "h1", tag: "script", text: "x" }
    ],
    js: "document.cookie"
  }, { request: "hide the sidebar" });
  assert.equal(empty, false);
  assert.equal(plan.actions.map((a) => a.type).join(","), "hide,style,media");
  assert.equal(plan.actions[1].styles["max-width"], "1200px");
  assert.equal(plan.actions[1].styles.background, undefined);
  assert.equal(plan.actions[2].selector, "video, audio");
  assert.match(plan.css, /font-size:18px/);
  assert.equal(plan.category, "Ads & clutter");
  assert.ok(plan.jsRisks.includes("reads or writes cookies"));
  assert.ok(plan.warnings.length >= 4);
});

test("normalizePlan strips JS when JavaScript is disabled", () => {
  const { plan } = AI.normalizePlan({ js: "console.log(1)", actions: [] }, { allowJavaScript: false });
  assert.equal(plan.js, "");
  assert.ok(plan.warnings.some((w) => /JavaScript/.test(w)));
});

test("scope matching", () => {
  const scope = AI.normalizeScope({ host: "www.YouTube.com", includeSubdomains: true, pathPrefix: "watch" });
  assert.equal(scope.host, "youtube.com");
  assert.equal(scope.pathPrefix, "/watch");
  assert.equal(AI.scopeMatchesUrl(scope, "https://m.youtube.com/watch?v=1"), true);
  assert.equal(AI.scopeMatchesUrl(scope, "https://youtube.com/feed"), false);
  assert.equal(AI.scopeMatchesUrl({ host: "youtube.com", includeSubdomains: false }, "https://m.youtube.com/"), false);
  assert.equal(AI.scopeMatchesUrl({ host: "youtube.com", includeSubdomains: false }, "https://www.youtube.com/"), true);
  assert.equal(AI.scopeMatchesUrl({ host: "tube.com" }, "https://youtube.com/"), false);
  assert.equal(AI.scopeMatchesUrl({ host: "example.com" }, "chrome://settings"), false);
});

test("presets: create, duplicate, merge with tombstones", () => {
  const { plan } = AI.normalizePlan({ title: "Wide page", actions: [{ type: "style", selector: "main", styles: { "max-width": "none" } }] });
  const a = AI.createPreset({ plan, url: "https://www.example.com/docs/page", request: "make it wide" });
  assert.equal(a.scope.host, "example.com");
  assert.equal(AI.presetsForUrl({ [a.id]: a }, "https://docs.example.com/x").length, 1);
  const b = AI.duplicatePreset(a);
  assert.notEqual(a.id, b.id);
  assert.match(b.title, /copy/);

  const older = { ...a, title: "Old", updatedAt: "2026-01-01T00:00:00.000Z" };
  const newer = { ...a, title: "New", updatedAt: "2026-06-01T00:00:00.000Z" };
  const merged = AI.mergePresetMaps({ [a.id]: older }, { [a.id]: newer, [b.id]: b });
  assert.equal(merged[a.id].title, "New");
  assert.equal(Object.keys(merged).length, 2);

  const tomb = { id: a.id, deleted: true, updatedAt: new Date().toISOString() };
  const afterDelete = AI.mergePresetMaps(merged, { [a.id]: tomb });
  assert.equal(afterDelete[a.id].deleted, true);
  assert.equal(AI.livePresets(afterDelete).length, 1);
  const ancient = AI.mergePresetMaps({ x: { id: "x", deleted: true, updatedAt: "2020-01-01T00:00:00.000Z" } });
  assert.equal(ancient.x, undefined);
  assert.equal(AI.presetMapsEqual(merged, AI.mergePresetMaps(merged)), true);
});

test("export / import round trip", () => {
  const { plan } = AI.normalizePlan({ title: "Dark", css: "body{background:#000}" });
  const p = AI.createPreset({ plan, url: "https://news.example.org/" });
  const file = JSON.parse(JSON.stringify(AI.exportPresets([p])));
  assert.equal(file.format, "simpl-ai-presets");
  const imported = AI.parsePresetImport(file, { [p.id]: p });
  assert.equal(imported.length, 1);
  assert.notEqual(imported[0].id, p.id, "colliding id gets a fresh one");
  assert.equal(imported[0].css, "body{background:#000}");
  assert.throws(() => AI.parsePresetImport({ nope: true }));
});

test("imported JavaScript presets wait for review; URLs lose their query", () => {
  const raw = { id: "x1", title: "Shortcut", js: "console.log(1)", actions: [], scope: { host: "example.com" }, source: { url: "https://example.com/reset?token=SECRET#a" } };
  const [imported] = AI.parsePresetImport({ presets: [raw] }, {});
  assert.equal(imported.needsReview, true);
  assert.equal(imported.autoRun, false);
  assert.equal(imported.source.url, "https://example.com/reset");
  const [cssOnly] = AI.parsePresetImport({ presets: [{ id: "x2", title: "Dark", css: "body{}", scope: { host: "example.com" } }] }, {});
  assert.equal(cssOnly.needsReview, false);
  assert.equal(cssOnly.autoRun, true);
  assert.equal(AI.stripQuery("https://a.com/p?code=1"), "https://a.com/p");
});

test("chunking for Chrome Sync", () => {
  const text = "x".repeat(15000);
  const chunks = AI.chunkString(text, 7000);
  assert.equal(chunks.length, 3);
  assert.equal(chunks.join(""), text);
});

test("categories are guessed when missing", () => {
  assert.equal(AI.normalizeCategory("", "speed up the video player"), "Video & media");
  assert.equal(AI.normalizeCategory("Layout"), "Layout");
  assert.equal(AI.normalizeCategory("nonsense", "zzz"), "Other");
});

test("provider catalog is complete", () => {
  for (const id of P.PROVIDER_ORDER) {
    const meta = P.PROVIDERS[id];
    assert.ok(meta.name && meta.steps.length >= 3 && meta.keyUrl.startsWith("https://"), id);
  }
});

test("model list: unsuitable models are hidden, cheapest first, Particle-1 recommended", () => {
  const ranked = P.rankModels("openrouter", [
    { id: "openai/gpt-5", context: 400000, free: false, price: 11.25 },
    { id: "qwen/qwen3-coder", context: 262000, free: false, price: 1.2 },
    { id: "meta-llama/llama-3.2-1b-instruct", context: 131000, free: false, price: 0.01 },
    { id: "openai/text-embedding-3-small", context: 8000, free: false, price: 0.02 },
    { id: "google/gemini-2.5-flash-image", context: 32000, free: false, price: 2 },
    { id: "tiny/old-model", context: 4096, free: true, price: 0 },
    { id: "deepseek/deepseek-chat:free", context: 163000, free: true, price: 0 },
    { id: "particle-ai/particle-1:free", context: 1000000, free: true, price: 0 }
  ]);
  assert.equal(ranked.map((m) => m.id).join(","), "particle-ai/particle-1:free,deepseek/deepseek-chat:free,qwen/qwen3-coder,openai/gpt-5");
  assert.equal(ranked[0].recommended, true);
  const gemini = P.rankModels("gemini", [{ id: "gemini-2.5-pro" }, { id: "gemini-2.5-flash" }, { id: "gemma-3-4b-it" }, { id: "gemini-embedding-001" }]);
  assert.equal(gemini.map((m) => m.id).join(","), "gemini-2.5-flash,gemini-2.5-pro");
  assert.equal(P.PROVIDER_ORDER[0], "openrouter");
});

test("focused context keeps only the relevant parts of the page", () => {
  const outline = [
    "body",
    "  header#masthead",
    "    nav.top-menu",
    "      a.logo \"Home\"",
    "  div.layout",
    "    main#content",
    "      article.post",
    ...Array.from({ length: 200 }, (_, i) => `        p.para \"Paragraph ${i}\"`),
    "      section#comments.comment-list",
    "        div.comment \"Nice post\"",
    "        div.comment \"Thanks\"",
    "    aside#sidebar.rail",
    "      div.widget \"Trending\"",
    "  footer.site-footer"
  ].join("\n");
  const scan = {
    url: "https://example.com/post",
    outline,
    headings: [],
    media: [{ selector: "video", tag: "video" }],
    overlays: [{ selector: "div.cookie-banner", text: "We use cookies" }],
    iframes: ["iframe.ad host=ads.example 300x250"],
    interactive: { buttons: ["button.close \"Close\"", "button.share \"Share\""], inputs: [], forms: [] },
    styles: { font: "Inter", rootVariables: { "--x": "1" }, stylesheets: ["a.css"] },
    javascript: { frameworks: ["React"], globals: ["player {play}"] }
  };
  const focused = AI.focusScan(scan, "hide the comments section");
  assert.ok(focused.outline.length < outline.length / 3, "outline is much smaller");
  assert.match(focused.outline, /section#comments/);
  assert.match(focused.outline, /div\.comment/);
  assert.match(focused.outline, /header#masthead/, "top of the page is kept");
  assert.doesNotMatch(focused.outline, /Paragraph 150/);
  assert.equal(focused.media.length, 0);
  assert.equal(focused.overlays.length, 0);
  assert.equal(focused.javascript.globals.length, 0);
  assert.equal(focused.styles.stylesheets.length, 0);

  const sidebar = AI.focusScan(scan, "remove the sidebar");
  assert.match(sidebar.outline, /aside#sidebar/);
  const popup = AI.focusScan(scan, "get rid of the cookie popup");
  assert.equal(popup.overlays.length, 1);
  const video = AI.focusScan(scan, "play videos at 2x speed");
  assert.equal(video.media.length, 1);
  assert.equal(video.javascript.globals.length, 1);
  const ads = AI.focusScan(scan, "hide ads");
  assert.equal(ads.iframes.length, 1);
});

test("missing-part warnings only when the count goes up on that page", () => {
  const first = AI.noteMissingCount({}, { presetId: "p", url: "https://a.com/x", count: 2, version: "v1" });
  assert.equal(first.notify, false, "first visit only records the count");
  const same = AI.noteMissingCount(first.map, { presetId: "p", url: "https://a.com/x", count: 2, version: "v1" });
  assert.equal(same.notify, false);
  const more = AI.noteMissingCount(same.map, { presetId: "p", url: "https://a.com/x", count: 3, version: "v1" });
  assert.equal(more.notify, true);
  assert.equal(more.previous, 2);
  const again = AI.noteMissingCount(more.map, { presetId: "p", url: "https://a.com/x", count: 3, version: "v1" });
  assert.equal(again.notify, false, "no repeat warning once the new count is known");
  const fewer = AI.noteMissingCount(again.map, { presetId: "p", url: "https://a.com/x", count: 0, version: "v1" });
  assert.equal(fewer.notify, false);
  const otherPage = AI.noteMissingCount(fewer.map, { presetId: "p", url: "https://a.com/y", count: 5, version: "v1" });
  assert.equal(otherPage.notify, false, "each page has its own count");
  const edited = AI.noteMissingCount(otherPage.map, { presetId: "p", url: "https://a.com/y", count: 9, version: "v2" });
  assert.equal(edited.notify, false, "an edited preset starts a fresh count");
});

// Crypto round trip (Node has WebCrypto).
const cryptoContext = vm.createContext({ crypto: globalThis.crypto, TextEncoder, TextDecoder, btoa, atob, JSON, Date, Uint8Array });
cryptoContext.globalThis = cryptoContext;
vm.runInContext(readFileSync(join(ROOT, "ai-crypto.js"), "utf8"), cryptoContext, { filename: "ai-crypto.js" });
const C = cryptoContext.SimplAICrypto;
const vault = await C.deriveKey("correct horse battery");
const blob = await C.encryptJson(vault, { gemini: { apiKey: "AIzaSecret" } });
assert.ok(!JSON.stringify(blob).includes("AIzaSecret"), "key is not in the encrypted blob");
const sameVault = await C.deriveKey("correct horse battery", blob.salt);
assert.equal((await C.decryptJson(sameVault, blob)).gemini.apiKey, "AIzaSecret");
const wrongVault = await C.deriveKey("wrong passphrase!", blob.salt);
await assert.rejects(() => C.decryptJson(wrongVault, blob));
await assert.rejects(() => C.deriveKey("short"));
passed += 1;

console.log(`${passed} AI tests passed`);
