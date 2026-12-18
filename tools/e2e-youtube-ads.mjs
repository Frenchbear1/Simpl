#!/usr/bin/env node
// End-to-end check of Simpl's YouTube ad stripping in a real Chromium with the
// extension loaded. youtube.com requests are answered by the test with
// fake player responses with ads in them; nothing reaches the real YouTube.
//
//   node tools/e2e-youtube-ads.mjs          (needs Playwright)

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const playerResponse = (id) => ({
  responseContext: {},
  playabilityStatus: { status: "OK" },
  videoDetails: { videoId: id, title: `Video ${id}` },
  adPlacements: [{ adPlacementRenderer: { config: { kind: "AD_PLACEMENT_KIND_START" } } }],
  adSlots: [{ adSlotRenderer: { adSlotMetadata: { slotType: "SLOT_TYPE_PLAYER_BYTES" } } }],
  playerAds: [{ playerLegacyDesktopWatchAdsRenderer: {} }],
  adBreakHeartbeatParams: "abc"
});

const watchPage = `<!doctype html><html><head><title>watch</title>
<script>var ytInitialPlayerResponse = ${JSON.stringify(playerResponse("initial"))};</script>
</head><body>
<div id="movie_player" class="html5-video-player" style="position:relative;width:640px;height:360px">
  <video class="html5-main-video" style="width:640px;height:360px"></video>
  <div class="video-ads"><div class="ytp-ad-player-overlay">Ad</div></div>
</div>
<script>
window.__results = (async () => {
  const out = {};
  const initial = window.ytInitialPlayerResponse;
  out.initial = { ads: "adPlacements" in initial || "adSlots" in initial || "playerAds" in initial, title: initial.videoDetails.title };

  const fetched = await (await fetch("/youtubei/v1/player?key=x", { method: "POST", body: "{}" })).json();
  out.fetchJson = { ads: "adPlacements" in fetched || "adSlots" in fetched, title: fetched.videoDetails.title };

  const fetchedText = JSON.parse(await (await fetch(new Request("/youtubei/v1/player?prettyPrint=false", { method: "POST", body: "{}" }))).text());
  out.fetchText = { ads: "adPlacements" in fetchedText, title: fetchedText.videoDetails.title };

  const nested = await (await fetch("/youtubei/v1/next")).json();
  out.nested = { ads: "adPlacements" in nested.playerResponse, title: nested.playerResponse.videoDetails.title };

  const reel = await (await fetch("/youtubei/v1/reel/reel_watch_sequence")).json();
  out.reel = reel.entries.map((entry) => entry.command.reelWatchEndpoint.videoId);

  const other = await (await fetch("/api/other")).json();
  out.otherUntouched = "adPlacements" in other;

  out.xhr = await new Promise((done) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/youtubei/v1/player?xhr=1");
    xhr.onload = () => {
      const data = JSON.parse(xhr.responseText);
      done({ ads: "adPlacements" in data, title: data.videoDetails.title });
    };
    xhr.send("{}");
  });

  const parsed = JSON.parse(JSON.stringify({ playerResponse: ${JSON.stringify(playerResponse("parsed"))} }));
  out.jsonParse = { ads: "adPlacements" in parsed.playerResponse };
  return out;
})();
</script>
</body></html>`;

// youtube.com is HSTS-preloaded, so requests are answered by Playwright's
// router instead of a plain HTTP server.
const answer = (route) => {
  const url = new URL(route.request().url());
  const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
  if (url.pathname === "/watch") {
    return route.fulfill({ status: 200, contentType: "text/html", body: watchPage });
  }
  if (url.pathname === "/youtubei/v1/player") {
    return json(playerResponse(url.searchParams.has("xhr") ? "xhr" : "fetched"));
  }
  if (url.pathname === "/youtubei/v1/next") {
    return json({ contents: {}, playerResponse: playerResponse("nested") });
  }
  if (url.pathname === "/youtubei/v1/reel/reel_watch_sequence") {
    return json({
      entries: [
        { command: { reelWatchEndpoint: { videoId: "short1" } } },
        { command: { reelWatchEndpoint: { videoId: "adshort", adClientParams: { isAd: true } } } },
        { command: { reelWatchEndpoint: { videoId: "short2" } } }
      ]
    });
  }
  if (url.pathname === "/api/other") {
    return json({ adPlacements: [1] });
  }
  return route.fulfill({ status: 404, body: "" });
};

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

const main = async () => {
  const profile = mkdtempSync(join(tmpdir(), "simpl-yt-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${ROOT}`,
      `--load-extension=${ROOT}`,
      "--no-proxy-server"
    ]
  });
  try {
    let [worker] = context.serviceWorkers();
    if (!worker) {
      worker = await context.waitForEvent("serviceworker");
    }
    await context.route(/^https:\/\/www\.youtube\.com\//, answer);
    await context.route(/^https?:\/\/(?!www\.youtube\.com\/)/, (route) => route.abort());
    const page = await context.newPage();
    await page.goto("https://www.youtube.com/watch?v=abc");
    const out = await page.evaluate(() => window.__results);

    check("first player response has no ads", !out.initial.ads && out.initial.title === "Video initial");
    check("fetch().json() player response has no ads", !out.fetchJson.ads && out.fetchJson.title === "Video fetched");
    check("fetch(Request).text() player response has no ads", !out.fetchText.ads && out.fetchText.title === "Video fetched");
    check("player response inside /next has no ads", !out.nested.ads && out.nested.title === "Video nested");
    check("Shorts ad removed from the feed", JSON.stringify(out.reel) === JSON.stringify(["short1", "short2"]), out.reel.join(","));
    check("unrelated responses are untouched", out.otherUntouched);
    check("XHR player response has no ads", !out.xhr.ads && out.xhr.title === "Video xhr");
    check("JSON.parse player response has no ads", !out.jsonParse.ads);

    // Fallback: an ad that still reaches the player is never visible.
    await page.waitForSelector("#simpl-youtube-ad-style", { state: "attached", timeout: 10000 });
    await page.evaluate(() => document.getElementById("movie_player").classList.add("ad-showing"));
    await page.waitForTimeout(300);
    const hidden = await page.evaluate(() => ({
      video: getComputedStyle(document.querySelector("video")).opacity,
      overlay: getComputedStyle(document.querySelector(".video-ads")).opacity,
      cover: getComputedStyle(document.getElementById("movie_player"), "::after").content,
      muted: document.querySelector("video").muted
    }));
    check("ad picture is hidden while skipping", hidden.video === "0" && hidden.overlay === "0", JSON.stringify(hidden));
    check("player shows 'Skipping ad' cover", hidden.cover.includes("Skipping ad"), hidden.cover);
    check("ad is muted", hidden.muted === true);
    await page.evaluate(() => document.getElementById("movie_player").classList.remove("ad-showing"));

    // Turning ad blocking off leaves YouTube's responses alone after reload.
    await worker.evaluate(() => chrome.storage.local.set({ simpl_strict_ads_enabled: false }));
    await page.waitForFunction(() => localStorage.getItem("simpl_youtube_ads_off") === "1", null, { timeout: 10000 });
    await page.reload();
    const off = await page.evaluate(() => window.__results);
    check("ads are left alone when ad blocking is off", off.initial.ads && off.fetchJson.ads);

    await worker.evaluate(() => chrome.storage.local.set({ simpl_strict_ads_enabled: true }));
    await page.waitForFunction(() => localStorage.getItem("simpl_youtube_ads_off") === null, null, { timeout: 10000 });
    await page.reload();
    const on = await page.evaluate(() => window.__results);
    check("ads are stripped again when turned back on", !on.initial.ads && !on.fetchJson.ads);

    // Pausing YouTube turns Simpl's YouTube ad blocking off too.
    await worker.evaluate(() => chrome.storage.local.set({ simpl_paused_sites: ["youtube.com"] }));
    await page.waitForFunction(() => localStorage.getItem("simpl_youtube_ads_off") === "1", null, { timeout: 10000 });
    check("pausing YouTube turns its ad blocking off", true);
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }

  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} YouTube ad checks passed.`);
  process.exit(failed.length ? 1 : 0);
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
