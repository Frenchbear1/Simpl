// Unit tests for sites-sync.js: merging hidden elements between two computers.
// Run: node tools/test-sites-sync.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const area = () => ({ get: async () => ({}), set: async () => {}, remove: async () => {}, getBytesInUse: async () => 0 });
const listeners = { addListener() {} };
const sandbox = {
  self: {},
  chrome: { storage: { local: area(), sync: area(), onChanged: listeners }, runtime: { onStartup: listeners, onInstalled: listeners } },
  TextEncoder, setTimeout, clearTimeout, console
};
vm.runInNewContext(readFileSync(join(ROOT, "sites-sync.js"), "utf8"), sandbox);
const { mergeSites, compactSites, chunkText } = sandbox.self.SimplSitesSync;

let passed = 0;
const test = (name, fn) => { fn(); passed += 1; };
const rule = (id, selector, updatedAt, extra = {}) => ({ id, selector, enabled: true, mode: "hide", name: `n-${id}`, nameSource: "auto", createdAt: updatedAt, updatedAt, ...extra });
const remoteOf = (sites, dead = {}) => JSON.parse(JSON.stringify({ v: 1, sites: compactSites(sites, { withNames: true }), dead }));

test("adds rules from another computer", () => {
  const remote = remoteOf({ "a.com": { rules: [rule("r1", ".ad", "2026-01-01T00:00:00Z")] } });
  const { sites } = mergeSites({}, remote, {});
  assert.equal(sites["a.com"].rules.length, 1);
  assert.equal(sites["a.com"].rules[0].selector, ".ad");
  assert.equal(sites["a.com"].rules[0].name, "n-r1");
});

test("newest edit wins", () => {
  const local = { "a.com": { rules: [rule("r1", ".ad", "2026-01-02T00:00:00Z", { enabled: false })] } };
  const older = remoteOf({ "a.com": { rules: [rule("r1", ".ad", "2026-01-01T00:00:00Z")] } });
  assert.equal(mergeSites(local, older, {}).sites["a.com"].rules[0].enabled, false);
  const newer = remoteOf({ "a.com": { rules: [rule("r1", ".ad", "2026-01-03T00:00:00Z")] } });
  assert.equal(mergeSites(local, newer, {}).sites["a.com"].rules[0].enabled, true);
});

test("a removal on one computer removes it on the other", () => {
  const local = { "a.com": { rules: [rule("r1", ".ad", "2026-01-01T00:00:00Z"), rule("r2", ".x", "2026-01-01T00:00:00Z")] } };
  const remote = remoteOf({ "a.com": { rules: [rule("r2", ".x", "2026-01-01T00:00:00Z")] } }, { r1: "2026-01-05T00:00:00Z" });
  const { sites } = mergeSites(local, remote, {});
  assert.equal(JSON.stringify(sites["a.com"].rules.map((r) => r.id)), "[\"r2\"]");
});

test("local tombstones stop a remote rule coming back", () => {
  const remote = remoteOf({ "a.com": { rules: [rule("r1", ".ad", "2026-01-01T00:00:00Z")] } });
  const { sites, dead } = mergeSites({}, remote, { r1: "2026-01-02T00:00:00Z" });
  assert.equal(sites["a.com"], undefined);
  assert.equal(dead.r1, "2026-01-02T00:00:00Z");
});

test("re-hiding after a removal wins over the old tombstone", () => {
  const remote = remoteOf({ "a.com": { rules: [rule("r1", ".ad", "2026-02-01T00:00:00Z")] } }, { r1: "2026-01-02T00:00:00Z" });
  assert.equal(mergeSites({}, remote, {}).sites["a.com"].rules.length, 1);
});

test("same element hidden on both computers is kept once", () => {
  const local = { "a.com": { rules: [rule("r1", ".ad", "2026-01-01T00:00:00Z")] } };
  const remote = remoteOf({ "a.com": { rules: [rule("r9", ".ad", "2026-01-02T00:00:00Z")] } });
  assert.equal(mergeSites(local, remote, {}).sites["a.com"].rules.length, 1);
});

test("a user-given name is not replaced by an automatic one", () => {
  const local = { "a.com": { rules: [rule("r1", ".ad", "2026-01-01T00:00:00Z", { name: "Promo bar", nameSource: "user" })] } };
  const remote = remoteOf({ "a.com": { rules: [rule("r1", ".ad", "2026-01-02T00:00:00Z")] } });
  assert.equal(mergeSites(local, remote, {}).sites["a.com"].rules[0].name, "Promo bar");
});

test("chunks fit Chrome's per-item limit even with many quotes", () => {
  const text = JSON.stringify({ sites: Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`h${i}.com`, [["id", "a[href=\"x\"]", "h", 1, ""]]])) });
  const chunks = chunkText(text);
  assert.equal(chunks.join(""), text);
  for (const chunk of chunks) assert.ok(new TextEncoder().encode(JSON.stringify(chunk)).length <= 7600);
});

console.log(`${passed} sites-sync tests passed`);
