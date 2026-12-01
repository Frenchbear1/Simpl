#!/usr/bin/env node
// Asks a real Chromium which regexFilter rules in rules/dnr/*.json it accepts.
// Chrome refuses to load the whole extension if a static ruleset contains a
// regex over its memory budget, so run this after build-filter-lists.mjs:
//
//   node tools/check-regexes.mjs   -> adds rejects to tools/unsupported-regexes.json
//
// If it reports new rejects, run the build again (it skips everything listed).

import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const TOOL_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(TOOL_DIR, "..");
const KNOWN = join(TOOL_DIR, "unsupported-regexes.json");

const regexes = new Map();
for (const file of readdirSync(join(ROOT, "rules", "dnr"))) {
  for (const rule of JSON.parse(readFileSync(join(ROOT, "rules", "dnr", file), "utf8"))) {
    if (rule.condition.regexFilter) {
      regexes.set(rule.condition.regexFilter, Boolean(rule.condition.isUrlFilterCaseSensitive));
    }
  }
}

const extension = mkdtempSync(join(tmpdir(), "simpl-regex-ext-"));
const profile = mkdtempSync(join(tmpdir(), "simpl-regex-profile-"));
writeFileSync(join(extension, "manifest.json"), JSON.stringify({
  manifest_version: 3,
  name: "regex check",
  version: "1",
  permissions: ["declarativeNetRequest"],
  background: { service_worker: "sw.js" }
}));
writeFileSync(join(extension, "sw.js"), "");

const context = await chromium.launchPersistentContext(profile, {
  channel: "chromium",
  headless: true,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`]
});
let rejected = [];
try {
  let [worker] = context.serviceWorkers();
  if (!worker) {
    worker = await context.waitForEvent("serviceworker");
  }
  rejected = await worker.evaluate(async (list) => {
    const out = [];
    for (const [regex, isCaseSensitive] of list) {
      const result = await chrome.declarativeNetRequest.isRegexSupported({ regex, isCaseSensitive });
      if (!result.isSupported) {
        out.push(regex);
      }
    }
    return out;
  }, [...regexes]);
} finally {
  await context.close();
  rmSync(extension, { recursive: true, force: true });
  rmSync(profile, { recursive: true, force: true });
}

const known = existsSync(KNOWN) ? JSON.parse(readFileSync(KNOWN, "utf8")) : [];
const merged = [...new Set([...known, ...rejected])].sort();
writeFileSync(KNOWN, `${JSON.stringify(merged, null, 2)}\n`);
console.log(`${regexes.size} regex rules checked, ${rejected.length} rejected by Chrome.`);
process.exit(rejected.length ? 1 : 0);
