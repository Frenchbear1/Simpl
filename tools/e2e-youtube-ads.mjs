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
  adBreakHeartbeatParams: "abc",
  auxiliaryUi: { messageRenderers: { enforcementMessageViewModel: { title: "Ad blockers are not allowed" } } }
});

const watchPage = `<!doctype html><html><head><title>watch</title>
<script>var ytInitialPlayerResponse = ${JSON.stringify(playerResponse("initial"))};</script>
</head><body>
<div id="movie_player" class="html5-video-player" style="position:relative;width:640px;height:360px">
  <video class="html5-main-video" style="width:640px;height:360px"></video>
  <div class="video-ads"><div class="ytp-ad-player-overlay">Ad</div></div>
</div>
<script>
// A stand-in for YouTube's player API.
const player = document.getElementById("movie_player");
window.__calls = { seekTo: [], loadVideoById: [] };
window.__fake = { adState: -1, debug: "", time: 42, playability: { status: "OK" } };
Object.assign(player, {
  getAdState: () => window.__fake.adState,
  getStatsForNerds: () => ({ debug_info: window.__fake.debug }),
  getProgressState: () => ({ current: 1, duration: 15 }),
  getCurrentTime: () => window.__fake.time,
  getPlayerState: () => 1,
  pauseVideo: () => {},
  getPlayerResponse: () => ({ playabilityStatus: window.__fake.playability }),
  seekTo: (time) => window.__calls.seekTo.push(time),
  loadVideoById: (args) => window.__calls.loadVideoById.push(args)
});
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
  out.dialogData = "enforcementMessageViewModel" in fetched.auxiliaryUi.messageRenderers;

  // A clean fetch taken from a fresh iframe (a known way around blockers).
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const frameData = await (await frame.contentWindow.fetch("/youtubei/v1/player?frame=1", { method: "POST" })).json();
  out.iframe = { ads: "adPlacements" in frameData };
  const frameParsed = frame.contentWindow.JSON.parse(JSON.stringify(${JSON.stringify(playerResponse("frame"))}));
  out.iframeParse = { ads: "adPlacements" in frameParsed };

  out.looksNative = [fetch, JSON.parse, frame.contentWindow.fetch, Response.prototype.json]
    .every((fn) => Function.prototype.toString.call(fn).includes("[native code]"));

  out.network = await fetch("/pagead/conversion?x=1").then((response) => response.text(), () => "failed");
  out.networkUrl = await fetch("/pagead/conversion?x=2").then((response) => response.url, () => "");

  // The "abnormality" check is neutralised; other promise callbacks still run.
  window.__abnormal = 0;
  window.__normal = 0;
  await Promise.resolve().then(function onAbnormalityDetected() { window.__abnormal += 1; });
  await Promise.resolve().then(() => { window.__normal += 1; });
  out.abnormality = { stopped: window.__abnormal === 0, normal: window.__normal === 1 };

  // The 17-second "wait" penalty timer is cut short.
  out.penaltyMs = await new Promise((done) => {
    const started = performance.now();
    setTimeout(function () {}.bind(null), 17000);
    setTimeout(done.bind(null, 0), 17000);
    setTimeout(() => done(performance.now() - started), 3000);
  });
  out.penaltyMs = out.penaltyMs === 0 ? "fast" : out.penaltyMs;
  return out;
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
    // Wait until the ad-block engine has put its YouTube rules in place, so
    // the first page load doesn't race the service worker's startup.
    let ready = false;
    for (let attempt = 0; attempt < 100 && !ready; attempt += 1) {
      ready = await worker.evaluate(async () => {
        const rules = await chrome.declarativeNetRequest.getDynamicRules();
        return rules.some((rule) => rule.action.type === "redirect" && rule.condition.urlFilter === "||youtube.com/pagead/");
      }).catch(() => false);
      if (!ready) await new Promise((done) => setTimeout(done, 100));
    }
    if (!ready) throw new Error("YouTube network rules never appeared");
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
    check("ad-blocker dialog removed from the data", !out.dialogData);
    check("fetch from a fresh iframe has no ads", !out.iframe.ads);
    check("JSON.parse from a fresh iframe has no ads", !out.iframeParse.ads);
    check("patched functions look native", out.looksNative);
    check("YouTube ad requests get an empty successful answer", out.network === "{}" && out.networkUrl.startsWith("chrome-extension://"), `${out.network} ${out.networkUrl}`);
    check("YouTube's abnormality check is neutralised", out.abnormality.stopped && out.abnormality.normal, JSON.stringify(out.abnormality));
    check("17-second penalty wait is skipped", out.penaltyMs === "fast", String(out.penaltyMs));

    // Every on-page form of the warning goes away.
    await page.evaluate(() => {
      const toast = document.createElement("tp-yt-paper-toast");
      toast.textContent = "Ad blockers violate YouTube's Terms of Service";
      document.body.append(toast);
      const banner = document.createElement("yt-banner-view-model");
      banner.innerHTML = 'You have 3 videos left <a href="https://support.google.com/youtube/answer/3037019">Learn more</a>';
      document.body.append(banner);
      const normal = document.createElement("tp-yt-paper-toast");
      normal.id = "normal-toast";
      normal.textContent = "Saved to Watch later";
      document.body.append(normal);
    });
    await page.waitForFunction(() => !document.querySelector("yt-banner-view-model") &&
      ![...document.querySelectorAll("tp-yt-paper-toast")].some((toast) => /Ad blockers/.test(toast.textContent)), null, { timeout: 3000 })
      .then(() => true, () => false).then((ok) => check("warning toast and 'videos left' banner removed", ok));
    check("ordinary toasts are kept", await page.evaluate(() => Boolean(document.getElementById("normal-toast"))));

    // Patches come back if the page swaps them out.
    await page.evaluate(() => { window.__swapped = () => Promise.reject(new Error("swapped")); window.fetch = window.__swapped; });
    await page.waitForTimeout(500);
    const repatched = await page.evaluate(() => window.fetch !== window.__swapped && window.__SIMPL_YOUTUBE_ADBLOCK__.stats.repatched > 0);
    check("swapped-out fetch is patched again", repatched);

    // Detection signals that are not the player class.
    await page.evaluate(() => { window.__fake.debug = "SSAP, AD 1/1"; });
    await page.waitForFunction(() => window.__calls.seekTo.includes(15), null, { timeout: 3000 }).then(() => true, () => false)
      .then((ok) => check("stitched ad is jumped past", ok));
    await page.evaluate(() => { window.__fake.debug = ""; });

    await page.evaluate(() => {
      const dialog = document.createElement("tp-yt-paper-dialog");
      dialog.append(document.createElement("ytd-enforcement-message-view-model"));
      document.body.append(dialog);
    });
    await page.waitForFunction(() => !document.querySelector("tp-yt-paper-dialog"), null, { timeout: 3000 }).then(() => true, () => false)
      .then((ok) => check("ad-blocker dialog is closed", ok));

    // An ad that will not go away: the video reloads at the same spot.
    await page.waitForTimeout(400);
    await page.evaluate(() => { window.__fake.adState = 1; });
    const reload = await page.waitForFunction(() => window.__calls.loadVideoById[0], null, { timeout: 8000 })
      .then((handle) => handle.jsonValue(), () => null);
    check("stuck ad reloads the video where it was", reload?.videoId === "abc" && reload.startSeconds === 41, JSON.stringify(reload));
    await page.evaluate(() => { window.__fake.adState = -1; window.__calls.loadVideoById.length = 0; });

    // "Ad blockers are not allowed" replacing the video: retry, then embed.
    await page.evaluate(() => {
      history.replaceState(null, "", "/watch?v=blk");
      window.__fake.playability = {
        status: "UNPLAYABLE",
        errorScreen: { playerErrorMessageRenderer: { reason: { simpleText: "Ad blockers are not allowed on YouTube" },
          learnMore: { url: "https://support.google.com/youtube/answer/3037019" } } }
      };
    });
    const retried = await page.waitForFunction(() => window.__calls.loadVideoById.find((call) => call.videoId === "blk"), null, { timeout: 3000 })
      .then(() => true, () => false);
    check("blocked video is requested again", retried);
    const embed = await page.waitForSelector("#simpl-embed-fallback", { state: "attached", timeout: 6000 })
      .then((handle) => handle.getAttribute("src"), () => null);
    check("still blocked: video plays in the embedded player", Boolean(embed?.startsWith("https://www.youtube-nocookie.com/embed/blk?autoplay=1")), embed || "none");
    await page.evaluate(() => {
      window.__fake.playability = { status: "OK" };
      history.replaceState(null, "", "/watch?v=abc");
    });
    await page.waitForFunction(() => !document.getElementById("simpl-embed-fallback"), null, { timeout: 3000 })
      .then(() => true, () => false).then((ok) => check("embed removed after moving to another video", ok));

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
