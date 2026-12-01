#!/usr/bin/env node
// Compiles community filter lists into what a Manifest V3 extension can run:
//   rules/dnr/<list>.json            static declarativeNetRequest rulesets
//   rules/cosmetic/<list>/*.json     element hiding, CSS and procedural filters
//   rules/scriptlets/<list>/*.js     per-site scriptlet data (run by scriptlets.js)
//   rules/filter-metadata.json       lists, counts and source commits
//
// Usage: node tools/build-filter-lists.mjs [--source-root <folder>]
// The source root holds clones of easylist, adguard and uassets. Without it the
// three repositories are cloned into a temporary folder.

import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { domainToASCII, fileURLToPath } from "node:url";

const TOOL_DIR = dirname(fileURLToPath(import.meta.url));
const EXTENSION_ROOT = resolve(TOOL_DIR, "..");
const RULES_DIR = join(EXTENSION_ROOT, "rules");
const LICENSES_DIR = join(EXTENSION_ROOT, "licenses");
const MANIFEST_PATH = join(EXTENSION_ROOT, "manifest.json");

const MAX_REGEX_RULES_PER_RULESET = 1_000;
const MAX_DOMAINS_PER_MERGED_RULE = 4_000;
const COSMETIC_SHARD_TARGET_BYTES = 90_000;
const SCRIPTLET_SHARD_TARGET_BYTES = 60_000;

const REPOSITORIES = {
  easylist: {
    label: "EasyList",
    url: "https://github.com/easylist/easylist.git"
  },
  adguard: {
    label: "AdGuard Filters",
    url: "https://github.com/AdguardTeam/AdguardFilters.git"
  },
  uassets: {
    label: "uBlock Origin uAssets",
    url: "https://github.com/uBlockOrigin/uAssets.git"
  }
};

// Each list becomes one static ruleset plus its own cosmetic and scriptlet data,
// so it can be switched on and off on its own.
const LISTS = [
  {
    id: "ads",
    name: "Ads",
    description: "Ad servers, ad scripts, sponsored blocks and anti-adblock walls.",
    defaultEnabled: true,
    sources: [
      { repo: "easylist", template: "easylist.template", label: "EasyList" },
      { repo: "uassets", template: "templates/ublock-filters.template", label: "uBlock filters" },
      { repo: "uassets", files: ["filters/quick-fixes.txt", "filters/unbreak.txt"], label: "uBlock quick fixes and unbreak" },
      { repo: "adguard", dir: "BaseFilter/sections", label: "AdGuard Base" }
    ]
  },
  {
    id: "privacy",
    name: "Trackers",
    description: "Analytics, tracking pixels, fingerprinting and tracking parameters in links.",
    defaultEnabled: true,
    sources: [
      { repo: "easylist", template: "easyprivacy.template", label: "EasyPrivacy" },
      { repo: "uassets", files: ["filters/privacy.txt", "filters/privacy-removeparam.txt"], label: "uBlock privacy" },
      { repo: "adguard", dir: "SpywareFilter/sections", exclude: /^mobile/, label: "AdGuard Tracking Protection" },
      { repo: "adguard", dir: "TrackParamFilter/sections", label: "AdGuard URL Tracking" }
    ]
  },
  {
    id: "security",
    name: "Malware and scams",
    description: "Known malware, scam, phishing and crypto-mining sites.",
    defaultEnabled: true,
    sources: [
      { repo: "uassets", files: ["filters/badware.txt", "filters/resource-abuse.txt"], label: "uBlock badware and resource abuse" }
    ]
  },
  {
    id: "cookies",
    name: "Cookie banners",
    description: "Hides cookie consent popups and banners.",
    defaultEnabled: false,
    sources: [
      { repo: "easylist", template: "easylist-cookie-uBO.template", label: "EasyList Cookie" },
      { repo: "uassets", files: ["filters/annoyances-cookies.txt"], label: "uBlock cookie notices" },
      { repo: "adguard", dir: "AnnoyancesFilter/Cookies/sections", label: "AdGuard Cookie Notices" }
    ]
  },
  {
    id: "annoyances",
    name: "Annoyances",
    description: "Newsletter popups, chat widgets, social buttons, app banners and other clutter.",
    defaultEnabled: false,
    sources: [
      { repo: "easylist", template: "fanboy-annoyance-uBO.template", skip: /easylist_cookie[\\/]/, label: "Fanboy Annoyances" },
      { repo: "uassets", files: ["filters/annoyances-others.txt"], label: "uBlock annoyances" },
      { repo: "adguard", dir: "AnnoyancesFilter/Popups/sections", label: "AdGuard Popups" },
      { repo: "adguard", dir: "AnnoyancesFilter/Other/sections", label: "AdGuard Other Annoyances" },
      { repo: "adguard", dir: "AnnoyancesFilter/Widgets/sections", label: "AdGuard Widgets" },
      { repo: "adguard", dir: "SocialFilter/sections", label: "AdGuard Social" }
    ]
  }
];

const CAPABILITIES = {
  adguard: false,
  adguard_ext_chromium: false,
  cap_html_filtering: false,
  cap_ipaddress: false,
  cap_responseheader: false,
  cap_user_stylesheet: true,
  env_chromium: true,
  env_firefox: false,
  env_mobile: false,
  env_mv3: true,
  env_safari: false,
  ext_abp: false,
  ext_ublock: true,
  ext_ubol: true,
  false: false
};

const ALL_RESOURCE_TYPES = [
  "main_frame",
  "sub_frame",
  "stylesheet",
  "script",
  "image",
  "font",
  "object",
  "xmlhttprequest",
  "ping",
  "csp_report",
  "media",
  "websocket",
  "webtransport",
  "webbundle",
  "other"
];

const RESOURCE_TYPE_ALIASES = new Map([
  ["beacon", "ping"],
  ["css", "stylesheet"],
  ["doc", "main_frame"],
  ["document", "main_frame"],
  ["font", "font"],
  ["frame", "sub_frame"],
  ["image", "image"],
  ["media", "media"],
  ["object", "object"],
  ["object-subrequest", "object"],
  ["other", "other"],
  ["ping", "ping"],
  ["script", "script"],
  ["stylesheet", "stylesheet"],
  ["subdocument", "sub_frame"],
  ["websocket", "websocket"],
  ["xhr", "xmlhttprequest"],
  ["xmlhttprequest", "xmlhttprequest"]
]);

const REQUEST_METHODS = new Set(["connect", "delete", "get", "head", "options", "patch", "post", "put"]);

// Neutered stand-ins shipped in resources/ for $redirect filters. Anything not
// listed here is turned into a plain block.
const REDIRECT_RESOURCES = new Map([
  ["noopjs", "noop.js"],
  ["noop.js", "noop.js"],
  ["abp-resource:blank-js", "noop.js"],
  ["blank-js", "noop.js"],
  ["nooptext", "noop.txt"],
  ["noop.txt", "noop.txt"],
  ["blank-text", "noop.txt"],
  ["noopcss", "noop.css"],
  ["noop.css", "noop.css"],
  ["blank-css", "noop.css"],
  ["noopframe", "noop.html"],
  ["noop.html", "noop.html"],
  ["blank-html", "noop.html"],
  ["noopjson", "noop.json"],
  ["noop.json", "noop.json"],
  ["1x1.gif", "1x1.gif"],
  ["1x1-transparent.gif", "1x1.gif"],
  ["1x1-transparent-gif", "1x1.gif"],
  ["2x2.png", "2x2.png"],
  ["2x2-transparent.png", "2x2.png"],
  ["3x2.png", "3x2.png"],
  ["3x2-transparent.png", "3x2.png"],
  ["32x32.png", "32x32.png"],
  ["32x32-transparent.png", "32x32.png"],
  ["noopmp3-0.1s", "noop-0.1s.mp3"],
  ["noop-0.1s.mp3", "noop-0.1s.mp3"],
  ["blank-mp3", "noop-0.1s.mp3"],
  ["noopmp4-1s", "noop-1s.mp4"],
  ["noop-1s.mp4", "noop-1s.mp4"],
  ["blank-mp4", "noop-1s.mp4"],
  ["noopvast-2.0", "noop-vast2.xml"],
  ["noop-vast2.xml", "noop-vast2.xml"],
  ["noopvast-3.0", "noop-vast3.xml"],
  ["noop-vast3.xml", "noop-vast3.xml"],
  ["noopvast-4.0", "noop-vast4.xml"],
  ["noop-vast4.xml", "noop-vast4.xml"],
  ["noopvmap-1.0", "noop-vmap1.xml"],
  ["noop-vmap1.xml", "noop-vmap1.xml"],
  ["google-analytics", "google-analytics_analytics.js"],
  ["google-analytics.com/analytics.js", "google-analytics_analytics.js"],
  ["google-analytics_analytics.js", "google-analytics_analytics.js"],
  ["googletagmanager-gtm", "google-analytics_analytics.js"],
  ["googletagmanager_gtm.js", "google-analytics_analytics.js"],
  ["google-analytics-ga", "google-analytics_ga.js"],
  ["google-analytics_ga.js", "google-analytics_ga.js"],
  ["googlesyndication-adsbygoogle", "googlesyndication_adsbygoogle.js"],
  ["googlesyndication_adsbygoogle.js", "googlesyndication_adsbygoogle.js"],
  ["googlesyndication.com/adsbygoogle.js", "googlesyndication_adsbygoogle.js"],
  ["googletagservices-gpt", "googletagservices_gpt.js"],
  ["googletagservices_gpt.js", "googletagservices_gpt.js"],
  ["googletagservices.com/gpt.js", "googletagservices_gpt.js"],
  ["google-ima3", "google-ima.js"],
  ["google-ima.js", "google-ima.js"],
  ["amazon-apstag", "amazon_apstag.js"],
  ["amazon_apstag.js", "amazon_apstag.js"],
  ["prebid-ads.js", "prebid-ads.js"],
  ["prebid", "prebid-ads.js"],
  ["fingerprint2.js", "fingerprint2.js"],
  ["fingerprintjs2", "fingerprint2.js"],
  ["fingerprint3.js", "fingerprint3.js"],
  ["fingerprintjs3", "fingerprint3.js"],
  ["scorecardresearch_beacon.js", "scorecardresearch_beacon.js"],
  ["scorecardresearch-beacon", "scorecardresearch_beacon.js"],
  ["outbrain-widget.js", "noop.js"],
  ["nobab.js", "nobab.js"],
  ["bab-defuser.js", "nobab.js"],
  ["nofab.js", "nofab.js"],
  ["fuckadblock.js-3.2.0", "nofab.js"],
  ["popads.js", "popads.js"],
  ["popads-dummy.js", "popads.js"],
  ["ampproject_v0.js", "ampproject_v0.js"],
  ["ampproject.org/v0.js", "ampproject_v0.js"]
]);

// Scriptlets that scriptlets.js implements, with uBO and AdGuard aliases.
// Rules that call anything else are dropped at build time.
const SCRIPTLET_ALIASES = new Map(Object.entries({
  "set-constant": ["set", "set-constant", "trusted-set", "trusted-set-constant", "ubo-set-constant", "ubo-set"],
  "abort-current-script": ["acs", "acis", "abort-current-script", "abort-current-inline-script", "ubo-abort-current-script", "ubo-acs", "ubo-abort-current-inline-script", "ubo-acis"],
  "abort-on-property-read": ["aopr", "abort-on-property-read", "ubo-abort-on-property-read", "ubo-aopr"],
  "abort-on-property-write": ["aopw", "abort-on-property-write", "ubo-abort-on-property-write", "ubo-aopw"],
  "abort-on-stack-trace": ["aost", "abort-on-stack-trace", "ubo-abort-on-stack-trace", "ubo-aost"],
  "addEventListener-defuser": ["aeld", "addEventListener-defuser", "prevent-addEventListener", "ubo-addEventListener-defuser", "ubo-aeld"],
  "no-setTimeout-if": ["nostif", "no-setTimeout-if", "setTimeout-defuser", "prevent-setTimeout", "ubo-no-setTimeout-if", "ubo-nostif", "ubo-setTimeout-defuser"],
  "no-setInterval-if": ["nosiif", "no-setInterval-if", "setInterval-defuser", "prevent-setInterval", "ubo-no-setInterval-if", "ubo-nosiif", "ubo-setInterval-defuser"],
  "adjust-setTimeout": ["nano-stb", "nano-setTimeout-booster", "adjust-setTimeout", "ubo-nano-stb", "ubo-nano-setTimeout-booster"],
  "adjust-setInterval": ["nano-sib", "nano-setInterval-booster", "adjust-setInterval", "ubo-nano-sib", "ubo-nano-setInterval-booster"],
  "window.open-defuser": ["nowoif", "no-window-open-if", "window.open-defuser", "prevent-window-open", "ubo-nowoif", "ubo-no-window-open-if", "ubo-window.open-defuser"],
  "remove-node-text": ["rmnt", "remove-node-text", "ubo-rmnt", "ubo-remove-node-text"],
  "replace-node-text": ["rpnt", "trusted-rpnt", "replace-node-text", "trusted-replace-node-text"],
  "remove-attr": ["ra", "remove-attr", "ubo-ra", "ubo-remove-attr"],
  "remove-class": ["rc", "remove-class", "ubo-rc", "ubo-remove-class"],
  "set-attr": ["set-attr", "trusted-set-attr", "ubo-set-attr"],
  "no-fetch-if": ["no-fetch-if", "prevent-fetch", "trusted-prevent-fetch", "ubo-no-fetch-if"],
  "no-xhr-if": ["no-xhr-if", "prevent-xhr", "trusted-prevent-xhr", "ubo-no-xhr-if"],
  "json-prune": ["json-prune", "ubo-json-prune"],
  "json-prune-fetch-response": ["json-prune-fetch-response", "ubo-json-prune-fetch-response"],
  "json-prune-xhr-response": ["json-prune-xhr-response", "ubo-json-prune-xhr-response"],
  "replace-fetch-response": ["trusted-replace-fetch-response", "trusted-rpfr"],
  "replace-xhr-response": ["trusted-replace-xhr-response"],
  "set-cookie": ["set-cookie", "trusted-set-cookie", "ubo-set-cookie"],
  "set-cookie-reload": ["set-cookie-reload", "trusted-set-cookie-reload", "ubo-set-cookie-reload"],
  "remove-cookie": ["remove-cookie", "cookie-remover", "ubo-cookie-remover", "ubo-remove-cookie"],
  "set-local-storage-item": ["set-local-storage-item", "trusted-set-local-storage-item", "ubo-set-local-storage-item"],
  "set-session-storage-item": ["set-session-storage-item", "trusted-set-session-storage-item", "ubo-set-session-storage-item"],
  "noeval": ["noeval", "ubo-noeval"],
  "noeval-if": ["noeval-if", "prevent-eval-if", "ubo-noeval-if"],
  "click-element": ["trusted-click-element"],
  "href-sanitizer": ["href-sanitizer", "ubo-href-sanitizer"],
  "nowebrtc": ["nowebrtc", "ubo-nowebrtc"],
  "nobab": ["nobab", "bab-defuser", "prevent-bab", "ubo-nobab"],
  "nofab": ["nofab", "fuckadblock-defuser", "prevent-fab-3.2.0", "ubo-nofab"],
  "no-requestAnimationFrame-if": ["norafif", "no-requestAnimationFrame-if", "prevent-requestAnimationFrame", "ubo-norafif"],
  "prevent-element-src-loading": ["prevent-element-src-loading"],
  "disable-newtab-links": ["disable-newtab-links", "ubo-disable-newtab-links"],
  "close-window": ["close-window", "window-close-if", "ubo-close-window"],
  "refresh-defuser": ["refresh-defuser", "ubo-refresh-defuser"],
  "spoof-css": ["spoof-css", "ubo-spoof-css"],
  "no-innerHTML-if": ["prevent-innerHTML"],
  "popads-dummy": ["popads-dummy", "popads.net"]
}).flatMap(([canonical, aliases]) => aliases.map((alias) => [alias.toLowerCase(), canonical])));

const UNSUPPORTED_NETWORK_OPTIONS = new Set([
  "app",
  "cname",
  "content",
  "cookie",
  "ehide",
  "elemhide",
  "empty",
  "extension",
  "generichide",
  "genericblock",
  "ghide",
  "header",
  "hls",
  "inline-font",
  "inline-script",
  "ipaddress",
  "jsinject",
  "jsonprune",
  "mp4",
  "network",
  "permissions",
  "popunder",
  "popup",
  "redirect-rule",
  "removeheader",
  "replace",
  "responseheader",
  "shide",
  "sitekey",
  "specifichide",
  "stealth",
  "urlskip",
  "urltransform",
  "uritransform",
  "webrtc",
  "xmlprune"
]);

const PROCEDURAL_OPERATORS = new Set([
  "-abp-contains",
  "-abp-has",
  "contains",
  "has-text",
  "if",
  "if-not",
  "matches-attr",
  "matches-css",
  "matches-css-after",
  "matches-css-before",
  "matches-path",
  "min-text-length",
  "nth-ancestor",
  "upward",
  "watch-attr",
  "xpath"
]);
const ACTION_OPERATORS = new Set(["remove", "remove-attr", "remove-class", "style"]);
const UNSUPPORTED_SELECTOR_OPERATORS = /:(?:-abp-properties|matches-media|matches-property|others|shadow)\(/i;

// ---------------------------------------------------------------------------
// Sources

const parseArgs = () => {
  const args = process.argv.slice(2);
  let sourceRoot = "";
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--source-root") {
      sourceRoot = resolve(args[index + 1] || "");
      index += 1;
      continue;
    }
    if (args[index] === "--help") {
      console.log("Usage: node tools/build-filter-lists.mjs [--source-root <folder>]");
      process.exit(0);
    }
    throw new Error(`Unknown argument: ${args[index]}`);
  }
  return { sourceRoot };
};

const cloneRepositories = (root) => {
  for (const [name, repository] of Object.entries(REPOSITORIES)) {
    execFileSync("git", ["clone", "--depth", "1", repository.url, join(root, name)], {
      stdio: "inherit"
    });
  }
};

const getCommit = (repositoryPath) =>
  execFileSync("git", ["-C", repositoryPath, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

const readText = (path) => readFileSync(path, "utf8").replace(/^﻿/, "");

const repoPath = (root, relativePath) => join(root, ...relativePath.trim().split(/[\\/]+/));

const filesFromTemplate = (root, templatePath, skip) => {
  const template = readText(repoPath(root, templatePath));
  return Array.from(template.matchAll(/^%include\s+[a-z0-9_-]+:([^%]+)%/gmi), (match) =>
    repoPath(root, match[1])
  ).filter((path) => existsSync(path) && !(skip && skip.test(path)));
};

const sourceFiles = (sourcePaths, source) => {
  const root = sourcePaths[source.repo];
  if (source.template) {
    return filesFromTemplate(root, source.template, source.skip);
  }
  if (source.dir) {
    const directory = repoPath(root, source.dir);
    if (!existsSync(directory)) {
      return [];
    }
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".txt") && !(source.exclude && source.exclude.test(entry.name)))
      .map((entry) => join(directory, entry.name))
      .sort((left, right) => left.localeCompare(right));
  }
  return (source.files || []).map((file) => repoPath(root, file)).filter((path) => existsSync(path));
};

const evaluateCondition = (expression) => {
  // Small recursive-descent evaluator for !#if expressions: ! && || ( ).
  const tokens = expression.match(/!|&&|\|\||\(|\)|[a-z0-9_]+/gi) || [];
  let position = 0;
  const parsePrimary = () => {
    const token = tokens[position++];
    if (token === "!") {
      return !parsePrimary();
    }
    if (token === "(") {
      const value = parseOr();
      position += 1;
      return value;
    }
    return CAPABILITIES[token] === true;
  };
  const parseAnd = () => {
    let value = parsePrimary();
    while (tokens[position] === "&&") {
      position += 1;
      value = parsePrimary() && value;
    }
    return value;
  };
  const parseOr = () => {
    let value = parseAnd();
    while (tokens[position] === "||") {
      position += 1;
      value = parseAnd() || value;
    }
    return value;
  };
  return tokens.length ? parseOr() : false;
};

// Returns the active lines of a filter file, following !#if blocks and
// !#include directives (each file is read once per list).
const expandFile = (path, visited, output) => {
  if (visited.has(path) || !existsSync(path)) {
    return;
  }
  visited.add(path);
  const stack = [];
  let active = true;
  for (const rawLine of readText(path).split(/\r?\n/)) {
    const line = rawLine.trim();
    const ifMatch = line.match(/^!#if\s+(.+)$/i);
    if (ifMatch) {
      const condition = evaluateCondition(ifMatch[1]);
      stack.push({ parentActive: active, condition });
      active = active && condition;
      continue;
    }
    if (/^!#else\b/i.test(line)) {
      const frame = stack.at(-1);
      if (frame) {
        active = frame.parentActive && !frame.condition;
      }
      continue;
    }
    if (/^!#endif\b/i.test(line)) {
      const frame = stack.pop();
      active = frame ? frame.parentActive : true;
      continue;
    }
    if (!active) {
      continue;
    }
    const includeMatch = line.match(/^!#include\s+(\S+)/i);
    if (includeMatch) {
      expandFile(join(dirname(path), ...includeMatch[1].split("/")), visited, output);
      continue;
    }
    if (line && !line.startsWith("!") && !line.startsWith("[")) {
      output.push(line);
    }
  }
};

// ---------------------------------------------------------------------------
// Shared helpers

const normalizeDomain = (value) => {
  let domain = String(value || "").trim().toLowerCase().replace(/^\.+|\.+$/g, "");
  if (!domain) {
    return "";
  }
  if (/[^\x20-\x7E]/.test(domain)) {
    domain = domainToASCII(domain);
  }
  if (
    !domain ||
    domain.includes("/") ||
    domain.includes(":") ||
    !/^[a-z0-9_]([a-z0-9._-]*[a-z0-9_])?$/.test(domain)
  ) {
    return "";
  }
  return domain;
};

// Cosmetic and scriptlet filters may also use "example.*" entities.
const normalizeCosmeticDomain = (value) => {
  const raw = String(value || "").trim().replace(/>>$/, "");
  if (/^[^*]+\.\*$/.test(raw)) {
    const base = normalizeDomain(raw.slice(0, -2));
    return base ? `${base}.*` : "";
  }
  if (/^\/.+\/$/.test(raw)) {
    return "";
  }
  return normalizeDomain(raw);
};

const isEntity = (domain) => domain.endsWith(".*");

const splitDomains = (value, separator = "|") => {
  const included = [];
  const excluded = [];
  let valid = true;
  for (const rawDomain of value.split(separator)) {
    if (!rawDomain.trim()) {
      continue;
    }
    const isExcluded = rawDomain.trim().startsWith("~");
    const domain = normalizeDomain(rawDomain.trim().replace(/^~/, ""));
    if (!domain) {
      valid = false;
      continue;
    }
    (isExcluded ? excluded : included).push(domain);
  }
  return {
    valid,
    included: [...new Set(included)].sort(),
    excluded: [...new Set(excluded)].sort()
  };
};

const findOptionDelimiter = (line) => {
  // The last unescaped "$" that is not inside a regex starts the options.
  if (line.startsWith("/")) {
    // A regex ends at the first "/$" followed by options, or at the end.
    for (let index = 1; index < line.length - 1; index += 1) {
      if (line[index] === "/" && line[index + 1] === "$" && line[index - 1] !== "\\" &&
        /^[~a-z0-9_-]+(?:[=,]|$)/i.test(line.slice(index + 2))) {
        return index + 1;
      }
    }
    if (line.endsWith("/")) {
      return -1;
    }
  }
  for (let index = line.length - 1; index >= 0; index -= 1) {
    if (line[index] === "$" && line[index - 1] !== "\\") {
      // "$" followed by something that looks like options.
      if (/^[~a-z0-9_-]+(?:[=,]|$)/i.test(line.slice(index + 1))) {
        return index;
      }
    }
  }
  return -1;
};

const splitOptions = (optionText) => {
  // Commas inside option values are escaped as "\,".
  const options = [];
  let current = "";
  for (let index = 0; index < optionText.length; index += 1) {
    const character = optionText[index];
    if (character === "\\" && optionText[index + 1] === ",") {
      current += ",";
      index += 1;
      continue;
    }
    if (character === ",") {
      options.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  if (current) {
    options.push(current);
  }
  return options;
};

const isValidDnrUrlFilter = (pattern) => {
  if (typeof pattern !== "string" || !pattern.length || pattern.length > 2_000) {
    return false;
  }
  if (/[^\x20-\x7E]/.test(pattern) || /\s/.test(pattern) || pattern.startsWith("||*")) {
    return false;
  }
  // "|" is only valid as a leading "|" / "||" or a trailing "|".
  const body = pattern.replace(/^\|\|?/, "").replace(/\|$/, "");
  return !body.includes("|");
};

// RE2 (used by Chrome) does not support look-around or back-references.
// Regexes Chrome reported as unsupported in an earlier build (see
// tools/check-regexes.mjs); kept so builds without a browser skip them too.
const KNOWN_BAD_REGEXES = new Set(
  existsSync(join(TOOL_DIR, "unsupported-regexes.json"))
    ? JSON.parse(readFileSync(join(TOOL_DIR, "unsupported-regexes.json"), "utf8"))
    : []
);

const isRe2Compatible = (source) => {
  if (source.length > 1_000 || /[^\x20-\x7E]/.test(source)) {
    return false;
  }
  if (/\(\?[=!<]|\(\?<[=!]|\\[1-9]|\\[pP]\{|\(\?[a-z]*[ux]/.test(source)) {
    return false;
  }
  if (KNOWN_BAD_REGEXES.has(source)) {
    return false;
  }
  // Chrome caps each compiled regex at a small memory budget. Large counted
  // repetitions ({32}, {20,}, ...) are what blows it, so keep them small.
  let repetition = 0;
  for (const match of source.matchAll(/\{(\d+)(?:,(\d*))?\}/g)) {
    const lower = Number(match[1]);
    const upper = match[2] ? Number(match[2]) : lower;
    const size = Math.max(lower, upper || 0);
    if (size >= 25) {
      return false;
    }
    repetition += size;
  }
  if (repetition >= 40 || (source.match(/\|/g) || []).length > 12) {
    return false;
  }
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
};

const stableCondition = (condition) => {
  const output = {};
  const keys = [
    "urlFilter",
    "regexFilter",
    "isUrlFilterCaseSensitive",
    "domainType",
    "requestMethods",
    "excludedRequestMethods",
    "resourceTypes",
    "excludedResourceTypes",
    "initiatorDomains",
    "excludedInitiatorDomains",
    "requestDomains",
    "excludedRequestDomains"
  ];
  for (const key of keys) {
    if (condition[key] !== undefined) {
      output[key] = condition[key];
    }
  }
  return output;
};

const normalizeFilterText = (line) => line.trim();

// ---------------------------------------------------------------------------
// Network filters

const badfilterKey = (line) => {
  const optionDelimiter = findOptionDelimiter(line);
  if (optionDelimiter < 0) {
    return line;
  }
  const options = splitOptions(line.slice(optionDelimiter + 1))
    .filter((option) => option.toLowerCase() !== "badfilter");
  return options.length ? `${line.slice(0, optionDelimiter)}$${options.join(",")}` : line.slice(0, optionDelimiter);
};

const hostFromPattern = (pattern) => {
  const match = pattern.match(/^\|\|([a-z0-9.-]+)\^?\|?$/i) || pattern.match(/^([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i);
  return match ? normalizeDomain(match[1]) : "";
};

// Converts one network filter into DNR rules. Returns:
//   { rules: [...] }               rules to add
//   { cosmeticFlag: {...} }        $generichide / $elemhide style exceptions
//   null                           not representable
const parseNetworkFilter = (rawLine) => {
  let line = rawLine.trim();
  if (
    !line ||
    /#[@$?%]?#|#@[$?%]#|\$\$|#\^#/.test(line)
  ) {
    return null;
  }

  const isException = line.startsWith("@@");
  if (isException) {
    line = line.slice(2);
  }

  const optionDelimiter = findOptionDelimiter(line);
  let pattern = (optionDelimiter >= 0 ? line.slice(0, optionDelimiter) : line).trim();
  const optionText = optionDelimiter >= 0 ? line.slice(optionDelimiter + 1) : "";

  const condition = {};
  const resourceTypes = new Set();
  const excludedResourceTypes = new Set();
  let priority = 0;
  let important = false;
  let redirect = "";
  let removeParam = null;
  let csp = null;
  let allTypes = false;
  let isDocument = false;
  const cosmeticFlags = new Set();

  for (const rawOption of splitOptions(optionText)) {
    const option = rawOption.trim();
    if (!option) {
      continue;
    }
    const negated = option.startsWith("~");
    const body = negated ? option.slice(1) : option;
    const separator = body.indexOf("=");
    const name = (separator >= 0 ? body.slice(0, separator) : body).toLowerCase();
    const value = separator >= 0 ? body.slice(separator + 1) : "";

    if (RESOURCE_TYPE_ALIASES.has(name)) {
      const type = RESOURCE_TYPE_ALIASES.get(name);
      if (type === "main_frame" && !negated) {
        isDocument = true;
      }
      (negated ? excludedResourceTypes : resourceTypes).add(type);
      continue;
    }
    if (["1p", "first-party", "strict1p"].includes(name)) {
      condition.domainType = negated ? "thirdParty" : "firstParty";
      continue;
    }
    if (["3p", "third-party", "strict3p"].includes(name)) {
      condition.domainType = negated ? "firstParty" : "thirdParty";
      continue;
    }
    if (name === "domain" || name === "from") {
      const domains = splitDomains(value);
      if (!domains.valid) {
        return null;
      }
      if (domains.included.length) {
        condition.initiatorDomains = domains.included;
      }
      if (domains.excluded.length) {
        condition.excludedInitiatorDomains = domains.excluded;
      }
      continue;
    }
    if (name === "to") {
      const domains = splitDomains(value);
      if (!domains.valid) {
        return null;
      }
      if (domains.included.length) {
        condition.requestDomains = domains.included;
      }
      if (domains.excluded.length) {
        condition.excludedRequestDomains = domains.excluded;
      }
      continue;
    }
    if (name === "denyallow") {
      const domains = splitDomains(value);
      if (!domains.valid || domains.excluded.length) {
        return null;
      }
      condition.excludedRequestDomains = domains.included;
      continue;
    }
    if (name === "method") {
      const included = [];
      const excluded = [];
      for (const method of value.toLowerCase().split("|")) {
        const isExcludedMethod = method.startsWith("~");
        const methodName = method.replace(/^~/, "");
        if (!REQUEST_METHODS.has(methodName)) {
          return null;
        }
        (isExcludedMethod ? excluded : included).push(methodName);
      }
      if (included.length) {
        condition.requestMethods = included.sort();
      }
      if (excluded.length) {
        condition.excludedRequestMethods = excluded.sort();
      }
      continue;
    }
    if (name === "match-case") {
      condition.isUrlFilterCaseSensitive = !negated;
      continue;
    }
    if (name === "important") {
      important = true;
      continue;
    }
    if (name === "all") {
      allTypes = true;
      continue;
    }
    if (name === "badfilter") {
      return null;
    }
    if (name === "redirect") {
      redirect = value.replace(/:\d+$/, "").toLowerCase();
      continue;
    }
    if (name === "removeparam" || name === "queryprune") {
      if (negated) {
        return null;
      }
      removeParam = value;
      continue;
    }
    if (name === "csp") {
      csp = value;
      continue;
    }
    if (isException && ["generichide", "ghide", "elemhide", "ehide", "specifichide", "shide", "content", "jsinject", "extension"].includes(name)) {
      cosmeticFlags.add(name);
      continue;
    }
    if (isException && name === "urlblock") {
      continue;
    }
    if (UNSUPPORTED_NETWORK_OPTIONS.has(name) || name) {
      return null;
    }
  }

  // @@||example.com^$generichide and friends only affect cosmetic filtering.
  if (cosmeticFlags.size) {
    if (resourceTypes.size && !isDocument) {
      return null;
    }
    const hosts = [];
    const host = hostFromPattern(pattern);
    if (host) {
      hosts.push(host);
    } else if (pattern && pattern !== "*" && pattern !== "|" && pattern !== "||") {
      return null;
    }
    hosts.push(...(condition.initiatorDomains || []));
    if (!hosts.length) {
      return null;
    }
    const flags = {
      generichide: ["generichide", "ghide"].some((flag) => cosmeticFlags.has(flag)),
      elemhide: ["elemhide", "ehide", "content"].some((flag) => cosmeticFlags.has(flag)),
      specifichide: ["specifichide", "shide"].some((flag) => cosmeticFlags.has(flag)),
      noscriptlets: ["jsinject", "content", "extension"].some((flag) => cosmeticFlags.has(flag))
    };
    if (cosmeticFlags.has("extension")) {
      flags.elemhide = true;
      flags.document = true;
    }
    return { cosmeticFlag: { hosts, flags } };
  }

  if (pattern === "*" || pattern === "|" || pattern === "||") {
    pattern = "";
  }

  if (pattern.length > 2 && pattern.startsWith("/") && pattern.endsWith("/")) {
    const source = pattern.slice(1, -1);
    if (!isRe2Compatible(source)) {
      return null;
    }
    condition.regexFilter = source;
  } else if (pattern) {
    if (!isValidDnrUrlFilter(pattern)) {
      return null;
    }
    // "||example.com^" is better expressed as requestDomains so it can merge.
    const host = /^\|\|[a-z0-9.-]+\^$/i.test(pattern) ? normalizeDomain(pattern.slice(2, -1)) : "";
    if (host && !condition.requestDomains && !condition.excludedRequestDomains) {
      condition.requestDomains = [host];
    } else {
      condition.urlFilter = pattern;
    }
  }

  if (condition.isUrlFilterCaseSensitive === false) {
    delete condition.isUrlFilterCaseSensitive;
  }
  if (condition.isUrlFilterCaseSensitive && !condition.urlFilter && !condition.regexFilter) {
    delete condition.isUrlFilterCaseSensitive;
  }

  // Filters that would apply to every request everywhere are never safe.
  const hasScope = condition.urlFilter || condition.regexFilter || condition.requestDomains ||
    condition.initiatorDomains || (removeParam !== null);
  if (!hasScope) {
    return null;
  }

  if (allTypes) {
    resourceTypes.clear();
    ALL_RESOURCE_TYPES.forEach((type) => resourceTypes.add(type));
  }
  for (const type of excludedResourceTypes) {
    resourceTypes.delete(type);
  }
  if (resourceTypes.size) {
    condition.resourceTypes = [...resourceTypes].sort();
  } else if (excludedResourceTypes.size) {
    condition.excludedResourceTypes = [...excludedResourceTypes].sort();
  }

  // Priorities: removeparam 5, block/csp 10, redirect 11, allow 20,
  // important block 30, important redirect 31, important allow 40.
  let action;
  if (removeParam !== null) {
    if (isException || important) {
      return null;
    }
    if (!condition.resourceTypes) {
      condition.resourceTypes = ["main_frame", "sub_frame", "xmlhttprequest"];
      delete condition.excludedResourceTypes;
    }
    if (removeParam === "") {
      action = { type: "redirect", redirect: { transform: { query: "" } } };
    } else if (/^[A-Za-z0-9_.\-[\]%]+$/.test(removeParam)) {
      action = { type: "redirect", redirect: { transform: { queryTransform: { removeParams: [removeParam] } } } };
    } else {
      return null;
    }
    priority = 5;
  } else if (csp !== null) {
    if (isException || !csp || /[^\x20-\x7E]/.test(csp) || /report-(?:uri|to)/i.test(csp)) {
      return null;
    }
    // For documents the site is the request, not the initiator.
    if (!condition.urlFilter && !condition.regexFilter && !condition.requestDomains) {
      if (!condition.initiatorDomains) {
        return null;
      }
      condition.requestDomains = condition.initiatorDomains;
      delete condition.initiatorDomains;
      if (condition.excludedInitiatorDomains) {
        condition.excludedRequestDomains = condition.excludedInitiatorDomains;
        delete condition.excludedInitiatorDomains;
      }
    }
    condition.resourceTypes = ["main_frame", "sub_frame"];
    delete condition.excludedResourceTypes;
    action = {
      type: "modifyHeaders",
      responseHeaders: [{ header: "content-security-policy", operation: "append", value: csp }]
    };
    priority = important ? 30 : 10;
  } else if (isException) {
    if (isDocument && condition.resourceTypes?.every((type) => type === "main_frame" || type === "sub_frame")) {
      action = { type: "allowAllRequests" };
      condition.resourceTypes = ["main_frame", "sub_frame"];
      if (!condition.urlFilter && !condition.regexFilter && !condition.requestDomains && condition.initiatorDomains) {
        condition.requestDomains = condition.initiatorDomains;
        delete condition.initiatorDomains;
      }
    } else {
      action = { type: "allow" };
    }
    priority = important ? 40 : 20;
  } else if (redirect && REDIRECT_RESOURCES.has(redirect) && !isDocument) {
    action = { type: "redirect", redirect: { extensionPath: `/resources/${REDIRECT_RESOURCES.get(redirect)}` } };
    priority = important ? 31 : 11;
  } else {
    action = { type: "block" };
    priority = important ? 30 : 10;
  }

  // A blocked document only makes sense for the malware list; everywhere else a
  // document type keeps it to frames to avoid breaking whole sites.
  return {
    rules: [{
      priority,
      action,
      condition: stableCondition(condition)
    }],
    blocksDocument: action.type === "block" && condition.resourceTypes?.includes("main_frame")
  };
};

// Rules that differ only in requestDomains collapse into one rule.
const mergeNetworkRules = (rules) => {
  const merged = new Map();
  const output = [];
  for (const rule of rules) {
    const condition = rule.condition;
    if (
      condition.requestDomains?.length === 1 &&
      !condition.urlFilter &&
      !condition.regexFilter &&
      !rule.action.redirect?.transform
    ) {
      const { requestDomains, ...rest } = condition;
      const key = JSON.stringify({ priority: rule.priority, action: rule.action, condition: rest });
      if (!merged.has(key)) {
        merged.set(key, { rule, domains: new Set() });
      }
      merged.get(key).domains.add(requestDomains[0]);
      continue;
    }
    // Chrome applies only one redirect per request, so a generic removeparam
    // rule would shadow the others. Each one only matches URLs that carry its
    // parameter; with several, the request is redirected once per parameter.
    if (rule.action.redirect?.transform?.queryTransform && !condition.urlFilter && !condition.regexFilter) {
      const [param] = rule.action.redirect.transform.queryTransform.removeParams;
      output.push({ ...rule, condition: stableCondition({ ...condition, urlFilter: `${param}=` }) });
      continue;
    }
    output.push(rule);
  }
  for (const entry of merged.values()) {
    if (entry.domains) {
      const domains = [...entry.domains].sort();
      // Drop subdomains already covered by a parent domain in the same group.
      const domainSet = new Set(domains);
      const minimal = domains.filter((domain) => {
        const labels = domain.split(".");
        for (let index = 1; index < labels.length - 1; index += 1) {
          if (domainSet.has(labels.slice(index).join("."))) {
            return false;
          }
        }
        return true;
      });
      for (let index = 0; index < minimal.length; index += MAX_DOMAINS_PER_MERGED_RULE) {
        output.push({
          priority: entry.rule.priority,
          action: entry.rule.action,
          condition: stableCondition({
            ...entry.rule.condition,
            requestDomains: minimal.slice(index, index + MAX_DOMAINS_PER_MERGED_RULE)
          })
        });
      }
    } else {
      const params = [...entry.params].sort();
      for (let index = 0; index < params.length; index += 200) {
        output.push({
          priority: entry.rule.priority,
          action: {
            type: "redirect",
            redirect: { transform: { queryTransform: { removeParams: params.slice(index, index + 200) } } }
          },
          condition: entry.rule.condition
        });
      }
    }
  }
  return output;
};

// ---------------------------------------------------------------------------
// Cosmetic filters

const balanced = (text) => {
  const stack = [];
  let quote = "";
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === "\\") {
      index += 1;
      continue;
    }
    if (quote) {
      if (character === quote) {
        quote = "";
      }
      continue;
    }
    if (character === "\"" || character === "'") {
      quote = character;
    } else if (character === "(" || character === "[") {
      stack.push(character);
    } else if (character === ")" || character === "]") {
      const open = stack.pop();
      if ((character === ")" && open !== "(") || (character === "]" && open !== "[")) {
        return false;
      }
    }
  }
  return !quote && !stack.length;
};

// Finds procedural operators (":has-text(" etc.) outside quotes and brackets.
const findOperators = (selector) => {
  const found = [];
  let quote = "";
  let bracket = 0;
  for (let index = 0; index < selector.length; index += 1) {
    const character = selector[index];
    if (character === "\\") {
      index += 1;
      continue;
    }
    if (quote) {
      if (character === quote) {
        quote = "";
      }
      continue;
    }
    if (character === "\"" || character === "'") {
      quote = character;
      continue;
    }
    if (character === "[") {
      bracket += 1;
    } else if (character === "]") {
      bracket -= 1;
    } else if (character === ":" && bracket === 0) {
      const match = selector.slice(index + 1).match(/^(-?[a-z][a-z0-9-]*)\(/i);
      if (match) {
        found.push(match[1].toLowerCase());
      }
    }
  }
  return found;
};

const isSafeCssDeclaration = (declaration) => (
  declaration.length > 0 &&
  declaration.length < 1_000 &&
  !/[{}<>]|url\s*\(|expression\s*\(|@import|javascript:|\\/i.test(declaration)
);

const isPlainCssSelector = (selector) => {
  if (!selector || selector.length > 2_000 || /[{}\r\n]|\/\*|<|@/.test(selector) || !balanced(selector)) {
    return false;
  }
  if (/\[-(?:abp|ext)-/i.test(selector) || UNSUPPORTED_SELECTOR_OPERATORS.test(selector)) {
    return false;
  }
  return !findOperators(selector).some((name) => PROCEDURAL_OPERATORS.has(name) || ACTION_OPERATORS.has(name));
};

// Classifies the body of a cosmetic filter. Returns
//   { kind: "hide", selector } | { kind: "css", css } |
//   { kind: "procedural", selector } | null
const classifySelector = (body, syntax) => {
  let selector = body.trim();
  if (!selector || selector.startsWith("^") || selector.startsWith("+") || selector.length > 4_000) {
    return null;
  }
  if (!balanced(selector) || /[\r\n]/.test(selector) || UNSUPPORTED_SELECTOR_OPERATORS.test(selector)) {
    return null;
  }

  // AdGuard "#$#selector { declarations }".
  if (syntax === "css" || syntax === "css-procedural") {
    const match = selector.match(/^(.+?)\s*\{\s*([^{}]*)\s*\}$/);
    if (!match) {
      return null;
    }
    const target = match[1].trim();
    const declaration = match[2].trim().replace(/;$/, "");
    if (/^remove\s*:\s*true$/i.test(declaration)) {
      return { kind: "procedural", selector: `${target}:remove()` };
    }
    if (!isSafeCssDeclaration(declaration)) {
      return null;
    }
    if (isPlainCssSelector(target)) {
      return { kind: "css", css: `${target}{${declaration}}` };
    }
    return { kind: "procedural", selector: `${target}:style(${declaration})` };
  }

  // uBO action operators at the end of a selector.
  const styleMatch = selector.match(/^(.*):style\((.*)\)$/);
  if (styleMatch) {
    const target = styleMatch[1];
    const declaration = styleMatch[2].trim().replace(/;$/, "");
    if (!isSafeCssDeclaration(declaration)) {
      return null;
    }
    if (isPlainCssSelector(target)) {
      return { kind: "css", css: `${target}{${declaration}}` };
    }
    return { kind: "procedural", selector };
  }

  if (/^(.*):remove(?:-attr|-class)?\(.*\)$/.test(selector)) {
    return { kind: "procedural", selector };
  }

  if (isPlainCssSelector(selector)) {
    return { kind: "hide", selector };
  }

  const operators = findOperators(selector);
  if (operators.some((name) => PROCEDURAL_OPERATORS.has(name))) {
    return { kind: "procedural", selector };
  }
  return null;
};

// Splits "domains##body" (and the AdGuard/uBO variants) into its parts.
const COSMETIC_SEPARATORS = [
  ["#@%#", "scriptlet", true],
  ["#@$?#", "css-procedural", true],
  ["#@$#", "css", true],
  ["#@?#", "procedural", true],
  ["#@#", "standard", true],
  ["#%#", "scriptlet", false],
  ["#$?#", "css-procedural", false],
  ["#$#", "css", false],
  ["#?#", "procedural", false],
  ["##", "standard", false]
];

const splitCosmeticFilter = (line) => {
  let best = null;
  for (const [separator, syntax, isException] of COSMETIC_SEPARATORS) {
    const index = line.indexOf(separator);
    if (index >= 0 && (!best || index < best.index)) {
      best = { index, separator, syntax, isException };
    }
  }
  if (!best) {
    return null;
  }
  const domainsText = line.slice(0, best.index).trim();
  if (/[\s/$|^=]/.test(domainsText)) {
    return null;
  }
  const included = [];
  const excluded = [];
  for (const rawDomain of domainsText.split(",")) {
    if (!rawDomain.trim()) {
      continue;
    }
    const isExcludedDomain = rawDomain.trim().startsWith("~");
    const domain = normalizeCosmeticDomain(rawDomain.trim().replace(/^~/, ""));
    if (!domain) {
      return null;
    }
    (isExcludedDomain ? excluded : included).push(domain);
  }
  return {
    ...best,
    body: line.slice(best.index + best.separator.length).trim(),
    included: [...new Set(included)],
    excluded: [...new Set(excluded)]
  };
};

// Parses scriptlet arguments: uBO "name, a, b" or AdGuard "'name', 'a', 'b'".
const parseScriptletArgs = (text, quoted) => {
  const args = [];
  if (quoted) {
    const expression = /\s*(['"])((?:\\.|(?!\1).)*)\1\s*(?:,|$)/gy;
    let match;
    let position = 0;
    while ((match = expression.exec(text)) !== null) {
      args.push(match[2].replace(/\\(.)/g, "$1"));
      position = expression.lastIndex;
      if (position >= text.length) {
        break;
      }
    }
    if (text.slice(position).trim()) {
      return null;
    }
    return args;
  }
  let current = "";
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === "\\" && text[index + 1] === ",") {
      current += ",";
      index += 1;
      continue;
    }
    if (character === ",") {
      args.push(current.trim());
      current = "";
      continue;
    }
    current += character;
  }
  args.push(current.trim());
  return args.map((arg) => {
    if (arg.length >= 2 && /^(['"`]).*\1$/.test(arg)) {
      return arg.slice(1, -1);
    }
    return arg;
  });
};

const parseScriptlet = (body, syntax) => {
  let name;
  let args;
  if (syntax === "scriptlet") {
    const match = body.match(/^\/\/scriptlet\((.*)\)$/);
    if (!match) {
      return null;
    }
    args = parseScriptletArgs(match[1], true);
  } else {
    const match = body.match(/^\+js\((.*)\)$/);
    if (!match) {
      return null;
    }
    if (!match[1].trim()) {
      return { all: true };
    }
    args = parseScriptletArgs(match[1], false);
  }
  if (!args || !args.length) {
    return syntax === "scriptlet" ? { all: true } : null;
  }
  name = args.shift().replace(/\.js$/, "").toLowerCase();
  const canonical = SCRIPTLET_ALIASES.get(name);
  if (!canonical) {
    return { unsupported: name };
  }
  while (args.length && args.at(-1) === "") {
    args.pop();
  }
  if (args.some((arg) => arg.length > 3_000)) {
    return null;
  }
  return { name: canonical, args };
};

// ---------------------------------------------------------------------------
// Output helpers

const writeJson = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value)}\n`, "utf8");
};

const fnv = (text) => {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

// Groups a hostname with its parent site so a site and its subdomains end up in
// the same scriptlet shard.
const siteKey = (domain) => {
  if (isEntity(domain)) {
    return domain;
  }
  const labels = domain.split(".");
  if (labels.length <= 2) {
    return domain;
  }
  const secondLevel = labels.at(-2);
  if (labels.at(-1).length === 2 && secondLevel.length <= 3) {
    return labels.slice(-3).join(".");
  }
  return labels.slice(-2).join(".");
};

const mapToSortedObject = (map) =>
  Object.fromEntries(
    [...map.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, values]) => [key, [...values].sort()])
  );

const addToMap = (map, key, value) => {
  if (!map.has(key)) {
    map.set(key, new Set());
  }
  map.get(key).add(value);
};

// ---------------------------------------------------------------------------
// Main

const compileList = (list, sourcePaths, badfilters) => {
  const networkRules = new Map();
  const genericHide = new Set();
  const genericCss = new Set();
  const genericExceptions = new Set();
  const domainHide = new Map();
  const domainCss = new Map();
  const domainProcedural = new Map();
  const domainExceptions = new Map();
  const domainFlags = new Map();
  const scriptlets = new Map();
  const scriptletExceptions = new Map();
  const unsupportedScriptlets = new Map();
  const stats = {
    sources: [],
    inputLines: 0,
    networkFilters: 0,
    cosmeticFilters: 0,
    scriptletFilters: 0,
    skipped: 0
  };

  const addFlag = (domain, flags) => {
    const existing = domainFlags.get(domain) || {};
    for (const [key, value] of Object.entries(flags)) {
      if (value) {
        existing[key] = 1;
      }
    }
    domainFlags.set(domain, existing);
  };

  for (const source of list.sources) {
    const files = sourceFiles(sourcePaths, source);
    const lines = [];
    const visited = new Set();
    for (const file of files) {
      expandFile(file, visited, lines);
    }
    stats.sources.push({ repo: source.repo, label: source.label, files: visited.size, lines: lines.length });
    stats.inputLines += lines.length;

    for (const line of lines) {
      const cosmetic = splitCosmeticFilter(line);
      if (cosmetic) {
        const { syntax, isException, body, included, excluded } = cosmetic;

        if (syntax === "scriptlet" || body.startsWith("+js(")) {
          const scriptlet = parseScriptlet(body, syntax === "scriptlet" ? "scriptlet" : "ubo");
          if (!scriptlet) {
            stats.skipped += 1;
            continue;
          }
          if (scriptlet.unsupported) {
            unsupportedScriptlets.set(scriptlet.unsupported, (unsupportedScriptlets.get(scriptlet.unsupported) || 0) + 1);
            stats.skipped += 1;
            continue;
          }
          const key = scriptlet.all ? "*" : JSON.stringify([scriptlet.name, ...scriptlet.args]);
          if (isException) {
            for (const domain of included.length ? included : ["*"]) {
              addToMap(scriptletExceptions, domain, key);
            }
            continue;
          }
          if (!included.length || scriptlet.all) {
            // Generic scriptlets run everywhere; Simpl only runs site-specific ones.
            stats.skipped += 1;
            continue;
          }
          for (const domain of included) {
            addToMap(scriptlets, domain, key);
          }
          for (const domain of excluded) {
            addToMap(scriptletExceptions, domain, key);
          }
          stats.scriptletFilters += 1;
          continue;
        }

        const classified = classifySelector(body, syntax);
        if (!classified) {
          stats.skipped += 1;
          continue;
        }
        const value = classified.selector || classified.css;
        if (isException) {
          if (!included.length) {
            genericExceptions.add(value);
          } else {
            for (const domain of included) {
              addToMap(domainExceptions, domain, value);
            }
          }
          continue;
        }
        stats.cosmeticFilters += 1;
        if (!included.length) {
          if (classified.kind === "hide") {
            genericHide.add(value);
          } else if (classified.kind === "css") {
            genericCss.add(value);
          }
          // Generic procedural filters are too costly to run on every page.
          for (const domain of excluded) {
            addToMap(domainExceptions, domain, value);
          }
          continue;
        }
        const target = classified.kind === "hide" ? domainHide : classified.kind === "css" ? domainCss : domainProcedural;
        for (const domain of included) {
          addToMap(target, domain, value);
        }
        for (const domain of excluded) {
          addToMap(domainExceptions, domain, value);
        }
        continue;
      }

      if (/badfilter/i.test(line) || badfilters.has(badfilterKey(line))) {
        stats.skipped += 1;
        continue;
      }
      const parsed = parseNetworkFilter(line);
      if (!parsed) {
        stats.skipped += 1;
        continue;
      }
      if (parsed.cosmeticFlag) {
        for (const host of parsed.cosmeticFlag.hosts) {
          addFlag(host, parsed.cosmeticFlag.flags);
        }
        if (parsed.cosmeticFlag.flags.document) {
          // $document style exception without blocking semantics.
        }
        continue;
      }
      if (parsed.blocksDocument && list.id !== "security") {
        // Strict blocking of whole pages stays limited to the malware list.
        const rule = parsed.rules[0];
        const types = rule.condition.resourceTypes.filter((type) => type !== "main_frame");
        if (!types.length) {
          stats.skipped += 1;
          continue;
        }
        rule.condition.resourceTypes = types;
      }
      stats.networkFilters += 1;
      for (const rule of parsed.rules) {
        networkRules.set(JSON.stringify(rule), rule);
      }
    }
  }

  // Generic exceptions cancel generic and site selectors in this list.
  for (const value of genericExceptions) {
    genericHide.delete(value);
    genericCss.delete(value);
    for (const map of [domainHide, domainCss, domainProcedural]) {
      for (const set of map.values()) {
        set.delete(value);
      }
    }
  }

  // Network: merge, cap regex rules, assign IDs.
  let rules = mergeNetworkRules([...networkRules.values()]);
  const regexRules = rules.filter((rule) => rule.condition.regexFilter);
  if (regexRules.length > MAX_REGEX_RULES_PER_RULESET) {
    const keep = new Set(regexRules
      .sort((left, right) => left.condition.regexFilter.length - right.condition.regexFilter.length)
      .slice(0, MAX_REGEX_RULES_PER_RULESET));
    rules = rules.filter((rule) => !rule.condition.regexFilter || keep.has(rule));
  }
  rules.sort((left, right) => {
    const leftKey = JSON.stringify(left);
    const rightKey = JSON.stringify(right);
    return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
  });
  const dnr = rules.map((rule, index) => ({ id: index + 1, ...rule }));

  return {
    dnr,
    cosmetic: {
      genericHide,
      genericCss,
      genericExceptions,
      domainHide,
      domainCss,
      domainProcedural,
      domainExceptions,
      domainFlags
    },
    scriptlets,
    scriptletExceptions,
    unsupportedScriptlets,
    stats
  };
};

const writeCosmetic = (list, cosmetic) => {
  const directory = join(RULES_DIR, "cosmetic", list.id);
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });

  writeJson(join(directory, "generic.json"), {
    version: 2,
    hide: [...cosmetic.genericHide].sort(),
    css: [...cosmetic.genericCss].sort(),
    exceptions: [...cosmetic.genericExceptions].sort()
  });

  const domains = new Set([
    ...cosmetic.domainHide.keys(),
    ...cosmetic.domainCss.keys(),
    ...cosmetic.domainProcedural.keys(),
    ...cosmetic.domainExceptions.keys(),
    ...cosmetic.domainFlags.keys()
  ]);
  let bytes = 0;
  for (const map of [cosmetic.domainHide, cosmetic.domainCss, cosmetic.domainProcedural, cosmetic.domainExceptions]) {
    for (const [domain, values] of map) {
      bytes += domain.length + 8;
      for (const value of values) {
        bytes += value.length + 3;
      }
    }
  }
  const shardCount = Math.max(1, Math.ceil(bytes / COSMETIC_SHARD_TARGET_BYTES));
  const shards = Array.from({ length: shardCount }, () => ({
    hide: new Map(),
    css: new Map(),
    procedural: new Map(),
    exceptions: new Map(),
    flags: {}
  }));
  for (const domain of domains) {
    const shard = shards[fnv(domain) % shardCount];
    if (cosmetic.domainHide.has(domain)) {
      shard.hide.set(domain, cosmetic.domainHide.get(domain));
    }
    if (cosmetic.domainCss.has(domain)) {
      shard.css.set(domain, cosmetic.domainCss.get(domain));
    }
    if (cosmetic.domainProcedural.has(domain)) {
      shard.procedural.set(domain, cosmetic.domainProcedural.get(domain));
    }
    if (cosmetic.domainExceptions.has(domain)) {
      shard.exceptions.set(domain, cosmetic.domainExceptions.get(domain));
    }
    if (cosmetic.domainFlags.has(domain)) {
      shard.flags[domain] = cosmetic.domainFlags.get(domain);
    }
  }
  shards.forEach((shard, index) => {
    writeJson(join(directory, `domains-${String(index).padStart(2, "0")}.json`), {
      version: 2,
      hide: mapToSortedObject(shard.hide),
      css: mapToSortedObject(shard.css),
      procedural: mapToSortedObject(shard.procedural),
      exceptions: mapToSortedObject(shard.exceptions),
      flags: Object.fromEntries(Object.entries(shard.flags).sort(([left], [right]) => left.localeCompare(right)))
    });
  });

  return {
    shards: shardCount,
    genericHide: cosmetic.genericHide.size,
    genericCss: cosmetic.genericCss.size,
    domainHide: [...cosmetic.domainHide.values()].reduce((sum, set) => sum + set.size, 0),
    domainCss: [...cosmetic.domainCss.values()].reduce((sum, set) => sum + set.size, 0),
    domainProcedural: [...cosmetic.domainProcedural.values()].reduce((sum, set) => sum + set.size, 0),
    domains: domains.size
  };
};

// Scriptlet data files are plain scripts that queue their data for
// scriptlets.js, which runs right after them in the page's main world.
const writeScriptlets = (list, scriptlets, exceptions, globalExceptions) => {
  const directory = join(RULES_DIR, "scriptlets", list.id);
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });

  // Drop rules cancelled by an exception on the same hostname in any list.
  const entries = new Map();
  const everywhere = globalExceptions.get("*") || new Set();
  for (const [domain, keys] of scriptlets) {
    const cancelled = new Set([...(globalExceptions.get(domain) || []), ...everywhere]);
    if (cancelled.has("*")) {
      continue;
    }
    const kept = [...keys].filter((key) => !cancelled.has(key));
    if (kept.length) {
      entries.set(domain, kept);
    }
  }

  // Keep the exceptions that still matter at runtime (subdomain exceptions).
  const runtimeExceptions = new Map();
  for (const [domain, keys] of globalExceptions) {
    if (domain === "*") {
      continue;
    }
    runtimeExceptions.set(domain, [...keys]);
  }

  const groups = new Map();
  for (const [domain, keys] of entries) {
    const group = siteKey(domain);
    if (!groups.has(group)) {
      groups.set(group, { domains: new Map(), exceptions: new Map() });
    }
    groups.get(group).domains.set(domain, keys);
  }
  for (const [domain, keys] of runtimeExceptions) {
    const group = groups.get(siteKey(domain));
    if (group) {
      group.exceptions.set(domain, keys);
    }
  }

  const entityGroups = [...groups.keys()].filter(isEntity);
  const siteGroups = [...groups.keys()].filter((key) => !isEntity(key));
  let bytes = 0;
  for (const key of siteGroups) {
    bytes += JSON.stringify([...groups.get(key).domains]).length;
  }
  const shardCount = Math.max(1, Math.ceil(bytes / SCRIPTLET_SHARD_TARGET_BYTES));
  const shards = Array.from({ length: shardCount }, () => []);
  for (const key of siteGroups) {
    shards[fnv(key) % shardCount].push(key);
  }

  const index = [];
  const writeShard = (name, groupKeys, matchesAll) => {
    if (!groupKeys.length) {
      return;
    }
    // Each scriptlet call is stored once per shard and referenced by number.
    const calls = [];
    const callIndex = new Map();
    const refer = (key) => {
      if (!callIndex.has(key)) {
        callIndex.set(key, calls.length);
        calls.push(JSON.parse(key));
      }
      return callIndex.get(key);
    };
    const hosts = {};
    const excepted = {};
    const matches = new Set();
    for (const groupKey of groupKeys.sort()) {
      const group = groups.get(groupKey);
      for (const [domain, keys] of [...group.domains].sort(([left], [right]) => left.localeCompare(right))) {
        hosts[domain] = keys.sort().map(refer);
        if (!isEntity(domain)) {
          matches.add(domain);
        }
      }
      for (const [domain, keys] of group.exceptions) {
        excepted[domain] = keys.map((key) => (key === "*" ? "*" : JSON.stringify(JSON.parse(key))));
      }
    }
    const file = `${name}.js`;
    const data = { list: list.id, calls, hosts, exceptions: excepted };
    writeFileSync(
      join(directory, file),
      `(self.__simplScriptletQueue=self.__simplScriptletQueue||[]).push(${JSON.stringify(data)});\n`,
      "utf8"
    );
    index.push({
      file: `rules/scriptlets/${list.id}/${file}`,
      matches: matchesAll ? ["<all_urls>"] : [...matches].sort()
    });
  };

  shards.forEach((keys, shardIndex) => writeShard(`sites-${String(shardIndex).padStart(2, "0")}`, keys, false));
  writeShard("entities", entityGroups, true);
  writeJson(join(directory, "index.json"), { version: 1, shards: index });

  return {
    hosts: entries.size,
    calls: [...entries.values()].reduce((sum, keys) => sum + keys.length, 0),
    shards: index.length
  };
};

const updateManifest = (lists) => {
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
  manifest.declarative_net_request = {
    rule_resources: lists.map((list) => ({
      id: `simpl_${list.id}`,
      enabled: list.defaultEnabled,
      path: `rules/dnr/${list.id}.json`
    }))
  };
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
};

const main = () => {
  const { sourceRoot } = parseArgs();
  const ownsSourceRoot = !sourceRoot;
  const workingRoot = sourceRoot || mkdtempSync(join(tmpdir(), "simpl-filter-sources-"));

  try {
    if (ownsSourceRoot) {
      cloneRepositories(workingRoot);
    }
    const sourcePaths = Object.fromEntries(
      Object.keys(REPOSITORIES).map((name) => [name, join(workingRoot, name)])
    );
    for (const [name, path] of Object.entries(sourcePaths)) {
      if (!existsSync(path)) {
        throw new Error(`Missing ${name} source repository at ${path}`);
      }
    }

    // $badfilter cancels the matching filter in every list.
    const badfilters = new Set();
    for (const list of LISTS) {
      for (const source of list.sources) {
        const lines = [];
        const visited = new Set();
        for (const file of sourceFiles(sourcePaths, source)) {
          expandFile(file, visited, lines);
        }
        for (const line of lines) {
          if (/[$,]badfilter(?:,|$)/i.test(line) && !line.includes("##")) {
            badfilters.add(badfilterKey(normalizeFilterText(line)));
          }
        }
      }
    }

    const compiled = LISTS.map((list) => ({ list, ...compileList(list, sourcePaths, badfilters) }));

    // Scriptlet exceptions apply across lists, the way uBO treats them.
    const globalScriptletExceptions = new Map();
    for (const { scriptletExceptions } of compiled) {
      for (const [domain, keys] of scriptletExceptions) {
        for (const key of keys) {
          addToMap(globalScriptletExceptions, domain, key);
        }
      }
    }

    rmSync(join(RULES_DIR, "dnr"), { recursive: true, force: true });
    rmSync(join(RULES_DIR, "cosmetic"), { recursive: true, force: true });
    rmSync(join(RULES_DIR, "scriptlets"), { recursive: true, force: true });
    rmSync(join(RULES_DIR, "network-primary.json"), { force: true });
    rmSync(join(RULES_DIR, "network-secondary.json"), { force: true });
    mkdirSync(LICENSES_DIR, { recursive: true });

    const unsupported = new Map();
    const listsMetadata = [];
    for (const { list, dnr, cosmetic, scriptlets, unsupportedScriptlets, stats } of compiled) {
      writeJson(join(RULES_DIR, "dnr", `${list.id}.json`), dnr);
      const cosmeticStats = writeCosmetic(list, cosmetic);
      const scriptletStats = writeScriptlets(list, scriptlets, null, globalScriptletExceptions);
      for (const [name, count] of unsupportedScriptlets) {
        unsupported.set(name, (unsupported.get(name) || 0) + count);
      }
      const actionCounts = {};
      for (const rule of dnr) {
        const type = rule.action.redirect?.transform ? "removeparam" : rule.action.type;
        actionCounts[type] = (actionCounts[type] || 0) + 1;
      }
      listsMetadata.push({
        id: list.id,
        name: list.name,
        description: list.description,
        defaultEnabled: list.defaultEnabled,
        rulesetId: `simpl_${list.id}`,
        networkRules: dnr.length,
        regexRules: dnr.filter((rule) => rule.condition.regexFilter).length,
        blockedDomains: dnr.reduce((sum, rule) => sum + (rule.action.type === "block" ? rule.condition.requestDomains?.length || 0 : 0), 0),
        actions: actionCounts,
        cosmetic: cosmeticStats,
        scriptlets: scriptletStats,
        stats
      });
    }

    const metadata = {
      generatedAt: new Date().toISOString(),
      formatVersion: 2,
      lists: listsMetadata,
      sources: Object.fromEntries(
        Object.entries(REPOSITORIES).map(([name, repository]) => [name, {
          name: repository.label,
          repository: repository.url.replace(/\.git$/, ""),
          commit: getCommit(sourcePaths[name])
        }])
      ),
      unsupportedScriptlets: Object.fromEntries([...unsupported].sort((left, right) => right[1] - left[1]).slice(0, 40))
    };
    writeJson(join(RULES_DIR, "filter-metadata.json"), metadata);
    updateManifest(LISTS);
    cpSync(join(sourcePaths.adguard, "LICENSE"), join(LICENSES_DIR, "GPL-3.0.txt"));

    console.log(JSON.stringify({
      lists: listsMetadata.map((list) => ({
        id: list.id,
        networkRules: list.networkRules,
        regexRules: list.regexRules,
        blockedDomains: list.blockedDomains,
        actions: list.actions,
        cosmetic: list.cosmetic,
        scriptlets: list.scriptlets,
        filters: {
          network: list.stats.networkFilters,
          cosmetic: list.stats.cosmeticFilters,
          scriptlet: list.stats.scriptletFilters,
          skipped: list.stats.skipped
        }
      })),
      unsupportedScriptlets: metadata.unsupportedScriptlets
    }, null, 2));
  } finally {
    if (ownsSourceRoot) {
      rmSync(workingRoot, { recursive: true, force: true });
    }
  }
};

main();
