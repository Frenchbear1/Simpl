#!/usr/bin/env node

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TOOL_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(TOOL_DIR, "..");
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const assert = (condition, message) => {
  if (!condition) {
    throw new Error(message);
  }
};

const isValidDnrUrlFilter = (pattern) => (
  typeof pattern === "string" &&
  pattern.length > 0 &&
  pattern.length <= 2_000 &&
  !/[^\x20-\x7E]/.test(pattern) &&
  !pattern.startsWith("||*")
);

const manifest = readJson(join(ROOT, "manifest.json"));
const metadata = readJson(join(ROOT, "rules", "filter-metadata.json"));

assert(manifest.manifest_version === 3, "Simpl must remain a Manifest V3 extension.");
assert(Number(manifest.minimum_chrome_version) >= 121, "Chrome 121+ is required.");
assert(metadata.formatVersion === 2, "Filter metadata is from an older compiler.");

const VALID_ACTIONS = new Set(["allow", "allowAllRequests", "block", "redirect", "modifyHeaders"]);
const resources = new Set(readdirSync(join(ROOT, "resources")));
const rulesets = manifest.declarative_net_request?.rule_resources || [];
assert(rulesets.length === metadata.lists.length, "Every filter list needs a static ruleset.");
let defaultRules = 0;
for (const list of metadata.lists) {
  const entry = rulesets.find((ruleset) => ruleset.id === list.rulesetId);
  assert(entry && entry.path === `rules/dnr/${list.id}.json`, `Ruleset for ${list.id} is not registered.`);
  assert(entry.enabled === list.defaultEnabled, `Ruleset ${list.id} default state is wrong.`);
  const rules = readJson(join(ROOT, entry.path));
  assert(rules.length === list.networkRules, `${list.id} rule count does not match metadata.`);
  if (list.defaultEnabled) {
    defaultRules += rules.length;
  }
  const ids = new Set();
  let regexCount = 0;
  for (const rule of rules) {
    assert(Number.isInteger(rule.id) && rule.id > 0 && !ids.has(rule.id), `${list.id}: bad rule ID ${rule.id}`);
    ids.add(rule.id);
    assert(VALID_ACTIONS.has(rule.action?.type), `${list.id}: unsafe rule action ${rule.action?.type}`);
    const condition = rule.condition || {};
    if (condition.urlFilter !== undefined) {
      assert(isValidDnrUrlFilter(condition.urlFilter), `${list.id} rule ${rule.id} has an invalid URL filter.`);
    }
    if (condition.regexFilter) {
      regexCount += 1;
    }
    assert(
      condition.urlFilter || condition.regexFilter || condition.requestDomains || condition.initiatorDomains,
      `${list.id} rule ${rule.id} would match every request.`
    );
    assert(!(condition.resourceTypes && condition.excludedResourceTypes), `${list.id} rule ${rule.id} mixes resource type lists.`);
    if (rule.action.type === "allowAllRequests") {
      assert(condition.resourceTypes?.every((type) => type === "main_frame" || type === "sub_frame"), `${list.id} rule ${rule.id}: allowAllRequests needs frame types.`);
    }
    if (rule.action.redirect?.extensionPath) {
      const file = rule.action.redirect.extensionPath.replace(/^\/resources\//, "");
      assert(resources.has(file), `${list.id} rule ${rule.id} redirects to missing resource ${file}.`);
    }
    if (condition.resourceTypes?.includes("main_frame") && rule.action.type === "block") {
      assert(list.id === "security", `${list.id} rule ${rule.id} blocks whole pages outside the malware list.`);
    }
  }
  assert(regexCount <= 1000, `${list.id} has more than 1000 regex rules.`);

  const generic = readJson(join(ROOT, "rules", "cosmetic", list.id, "generic.json"));
  assert(generic.version === 2 && Array.isArray(generic.hide), `${list.id} generic cosmetic file is invalid.`);
  for (let index = 0; index < list.cosmetic.shards; index += 1) {
    const shard = readJson(join(ROOT, "rules", "cosmetic", list.id, `domains-${String(index).padStart(2, "0")}.json`));
    assert(shard.version === 2 && shard.hide && shard.exceptions && shard.procedural && shard.css, `${list.id} cosmetic shard ${index} is invalid.`);
  }
  const scriptletIndex = readJson(join(ROOT, "rules", "scriptlets", list.id, "index.json"));
  for (const shard of scriptletIndex.shards) {
    assert(readFileSync(join(ROOT, shard.file), "utf8").startsWith("(self.__simplScriptletQueue="), `${shard.file} is not a scriptlet data file.`);
  }
}
assert(defaultRules < 60_000, `Default lists use ${defaultRules} rules; keep them well inside Chrome's shared pool.`);
assert(
  !readJson(join(ROOT, "rules", "cosmetic", "ads", "generic.json")).hide.some((selector) => selector.startsWith("body *:not(a,br,button,canvas")),
  "A site-scoped cosmetic rule was incorrectly promoted to a generic rule."
);
assert(
  manifest.web_accessible_resources?.some((entry) => entry.resources.includes("resources/*")),
  "Redirect resources must be web accessible."
);
const cosmeticScript = manifest.content_scripts.find((entry) => entry.js?.includes("cosmetic.js"));
assert(cosmeticScript?.all_frames && cosmeticScript.run_at === "document_start", "cosmetic.js must run in all frames at document_start.");

for (const source of ["easylist", "adguard", "uassets"]) {
  assert(metadata.sources?.[source]?.commit?.length === 40, `${source} commit metadata is missing.`);
}

const content = readFileSync(join(ROOT, "content.js"), "utf8");
const background = readFileSync(join(ROOT, "background.js"), "utf8") + readFileSync(join(ROOT, "adblock-background.js"), "utf8");
const options = readFileSync(join(ROOT, "options.js"), "utf8");
const popup = readFileSync(join(ROOT, "popup.html"), "utf8");
const youtubePreview = readFileSync(join(ROOT, "youtube-preview.js"), "utf8");
const youtubeMain = readFileSync(join(ROOT, "youtube-main.js"), "utf8");
assert(background.includes("isYoutubeHost"), "YouTube cosmetic isolation is missing.");
assert(
  manifest.content_scripts.some((entry) => entry.js?.includes("youtube-preview.js")),
  "The YouTube preview content script is not registered."
);
assert(
  background.includes("simpl_youtube_ad_filters_enabled") &&
  options.includes("simpl_youtube_ad_filters_enabled"),
  "The YouTube-only ad-filter setting is incomplete."
);
assert(
  manifest.content_scripts.some((entry) => (
    entry.js?.[0] === "youtube-adblock.js" && entry.world === "MAIN" && entry.run_at === "document_start"
  )),
  "YouTube ad stripping must run in the page at document_start, before the player loads."
);
assert(
  readFileSync(join(ROOT, "youtube-adblock.js"), "utf8").includes("adPlacements") &&
  readFileSync(join(ROOT, "youtube-adblock.js"), "utf8").includes("simpl_youtube_ads_off") &&
  content.includes("simpl_youtube_ads_off"),
  "YouTube ad stripping or its on/off flag is missing."
);
assert(!manifest.commands?.["toggle-layout"], "The removed page-arranger command remains registered.");
assert(
  !manifest.content_scripts.some((entry) => (
    entry.js?.includes("layout.js") || entry.css?.includes("layout.css")
  )),
  "Removed page-arranger assets remain registered."
);
for (const removedLabel of ["Arrange Page", "Undo Move", "Reset Layout"]) {
  assert(!popup.includes(removedLabel), `Removed popup action remains: ${removedLabel}`);
}
for (const marker of [
  "simpl_youtube_preview_player_enabled",
  "ytd-video-preview-loader",
  "yt-lockup-view-model",
  "ytd-video-preview\"",
  "window.addEventListener(\"click\", onClick, true)",
  "simpl-youtube-preview-controls",
  "simpl-youtube-preview-speed",
  "simpl-youtube-preview-settings-button",
  "simpl-youtube-player-command",
  "simpl_youtube_viewer_prefs"
]) {
  assert(youtubePreview.includes(marker), `YouTube preview marker is missing: ${marker}`);
}
for (const removedControl of [
  "simpl-youtube-preview-loop",
  "simpl-youtube-preview-title-text"
]) {
  assert(!youtubePreview.includes(removedControl), `Removed preview control remains: ${removedControl}`);
}
assert(
  youtubeMain.includes("simpl-youtube-player-command") &&
  youtubeMain.includes("simpl-youtube-player-result") &&
  youtubeMain.includes("setPlaybackQualityRange") &&
  youtubeMain.includes("\"captions\", \"track\""),
  "The main-world YouTube player bridge is missing."
);
assert(
  popup.includes("youtubePreview") && popup.includes("YouTube viewer"),
  "The popup YouTube viewer section is missing."
);
for (const marker of [
  "YOUTUBE_AD_SPEED",
  "accelerateYoutubeAd",
  "skipYoutubeShortsAd",
  "ytd-ad-slot-renderer",
  "compactYouTubeHomeRows"
]) {
  assert(content.includes(marker), `YouTube feature marker is missing: ${marker}`);
}

// UI refresh: shared vanish effect and theme
assert(
  manifest.content_scripts.some((entry) => entry.js?.join(",") === "vanish-fx.js,element-names.js,content.js"),
  "vanish-fx.js and element-names.js must load before content.js."
);
assert(content.includes("SimplVanish") && content.includes("simpl_ui_prefs"), "Picker is not wired to the vanish effect and UI prefs.");
assert(!/youtubeSection"[^>]*\bopen\b/.test(popup) && popup.includes('id="youtubeSection" hidden'), "The popup YouTube section must start hidden.");

// AI website modification
const aiContent = readFileSync(join(ROOT, "ai-content.js"), "utf8");
const aiBackground = readFileSync(join(ROOT, "ai-background.js"), "utf8");
assert(
  manifest.content_scripts.some((entry) => entry.js?.join(",") === "ai-shared.js,ai-content.js"),
  "The AI content script is not registered."
);
assert(manifest.side_panel?.default_path === "sidepanel.html", "The AI side panel is not registered.");
assert(manifest.permissions.includes("sidePanel"), "sidePanel permission is missing.");
assert(
  !manifest.permissions.includes("userScripts") && !manifest.permissions.includes("identity"),
  "userScripts and identity must stay optional so updates do not prompt existing users."
);
assert(background.includes("importScripts(\"ai-shared.js\", \"ai-providers.js\", \"ai-crypto.js\", \"ai-background.js\")"), "background.js does not load the AI modules.");
assert(background.includes("startsWith(\"SIMPL_AI_\")"), "background.js must leave SIMPL_AI_ messages to ai-background.js.");
for (const marker of ["SIMPL_AI_APPLY", "SIMPL_AI_UNDO", "SIMPL_AI_SCAN", "syncPresetsWithUrl", "simpl-ai-reinject"]) {
  assert(aiContent.includes(marker), `AI content marker is missing: ${marker}`);
}
for (const marker of ["SIMPL_AI_GENERATE", "userScripts.execute", "appDataFolder", "pushPresetsToChromeSync", "encryptJson"]) {
  assert(aiBackground.includes(marker), `AI background marker is missing: ${marker}`);
}

console.log(JSON.stringify({
  manifestVersion: manifest.version,
  defaultNetworkRules: defaultRules,
  lists: Object.fromEntries(metadata.lists.map((list) => [list.id, list.networkRules])),
  sourceCommits: Object.fromEntries(
    Object.entries(metadata.sources).map(([name, data]) => [name, data.commit.slice(0, 12)])
  )
}, null, 2));
