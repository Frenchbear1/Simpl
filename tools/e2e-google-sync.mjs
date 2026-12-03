// End-to-end check for "Sign in with Google" sync.
// Loads a temporary copy of the extension with a test OAuth client ID, fakes
// Google sign-in (chrome.identity.launchWebAuthFlow) and the Drive App Data API
// (fetch) inside the service worker, then presses the button on the Sync page
// and checks hidden elements and presets travel both ways, and that an expired
// sign-in shows "Sign in again".
// Run: node tools/e2e-google-sync.mjs [screenshot-dir]
import { createRequire } from "node:module";
import { cpSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = process.argv[2] || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const assert = (condition, message) => {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`ok - ${message}`);
};

// A copy with a client ID filled in and identity granted up front (optional
// permissions can't be granted without a real click on a browser prompt).
const copy = mkdtempSync(join(tmpdir(), "simpl-gsync-ext-"));
const skip = new Set([".git", "dist", "node_modules", "tools"]);
cpSync(ROOT, copy, { recursive: true, filter: (src) => !skip.has(basename(src)) });
const bgPath = join(copy, "ai-background.js");
const bg = readFileSync(bgPath, "utf8");
assert(/const GOOGLE_CLIENT_ID = "[^"]*";/.test(bg), "ai-background.js has a GOOGLE_CLIENT_ID constant");
writeFileSync(bgPath, bg.replace(/const GOOGLE_CLIENT_ID = "[^"]*";/, 'const GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";'));
const manifest = JSON.parse(readFileSync(join(copy, "manifest.json"), "utf8"));
manifest.permissions.push("identity");
manifest.optional_permissions = manifest.optional_permissions.filter((p) => p !== "identity");
writeFileSync(join(copy, "manifest.json"), JSON.stringify(manifest, null, 2));

const REMOTE_RULE = ["r-remote-1", ".sidebar-ad", "h", 1, "2026-11-30T10:00:00.000Z", "Sidebar ad", "auto"];

const main = async () => {
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "simpl-gsync-")), {
    channel: "chromium",
    headless: true,
    viewport: { width: 1180, height: 900 },
    args: [`--disable-extensions-except=${copy}`, `--load-extension=${copy}`]
  });
  const errors = [];
  try {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent("serviceworker");
    const extId = new URL(worker.url()).host;

    // Fake Google: sign-in returns a token; Drive keeps one file in memory.
    await worker.evaluate(async (remoteRule) => {
      self.__auth = { calls: [], fail: false };
      chrome.identity.launchWebAuthFlow = async (details) => {
        self.__auth.calls.push(details);
        if (self.__auth.fail) throw new Error("User interaction required.");
        return `${chrome.identity.getRedirectURL()}#access_token=tok-${self.__auth.calls.length}&expires_in=3600&token_type=Bearer`;
      };
      self.__drive = {
        file: {
          id: "file-1",
          body: {
            format: "simpl-sync",
            version: 1,
            presets: {},
            settings: { updatedAt: "2020-01-01T00:00:00.000Z" },
            sites: { v: 1, sites: { "news.example": [remoteRule] }, dead: {} }
          }
        },
        uploads: 0
      };
      const realFetch = self.fetch.bind(self);
      self.fetch = async (input, init = {}) => {
        const url = String(input);
        const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
        if (url.startsWith("https://www.googleapis.com/drive/v3/files?")) return json({ files: self.__drive.file ? [{ id: self.__drive.file.id }] : [] });
        if (url.includes("/drive/v3/files/file-1?alt=media")) return json(self.__drive.file.body);
        if (url.includes("/upload/drive/v3/files/file-1")) {
          self.__drive.file.body = JSON.parse(init.body);
          self.__drive.uploads += 1;
          return json({ id: "file-1" });
        }
        if (url.startsWith("https://www.googleapis.com/oauth2/v3/userinfo")) return json({ email: "test.user@gmail.com" });
        if (url.startsWith("https://oauth2.googleapis.com/revoke")) return json({});
        return realFetch(input, init);
      };
      // Something hidden on this computer before signing in.
      await chrome.storage.local.set({
        dh_sites: {
          "shop.example": {
            host: "shop.example",
            origin: "https://shop.example",
            rules: [{ id: "r-local-1", selector: ".promo-banner", mode: "minimize", enabled: true, createdAt: "2026-12-01T09:00:00.000Z", updatedAt: "2026-12-01T09:00:00.000Z", name: "Promo banner", nameSource: "auto" }]
          }
        }
      });
    }, REMOTE_RULE);

    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`chrome-extension://${extId}/options.html#sync`);
    await page.waitForTimeout(600);

    const button = page.locator("#driveConnect");
    assert(await button.isVisible(), "Sync page shows the Sign in with Google button");
    assert(await button.isEnabled(), "the button is enabled when a client ID is built in");
    assert((await button.textContent()).includes("Sign in with Google"), "button says Sign in with Google");
    assert(await page.locator("#redirectUrl, #clientIdInput").count() === 0, "no OAuth client ID or redirect URI fields on the page");
    assert(!(await page.locator(".sync-more").evaluate((el) => el.open)), "Chrome Sync and API key options are tucked under More sync options");
    if (SHOTS) await page.screenshot({ path: join(SHOTS, "sync-signed-out.png"), fullPage: true });

    await button.click();
    await page.locator("#driveConnected").waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(400);
    assert((await page.locator("#driveAccount").textContent()).includes("test.user@gmail.com"), "shows the signed-in Google account");

    const auth = await worker.evaluate(() => self.__auth.calls[0]);
    const authUrl = new URL(auth.url);
    assert(auth.interactive === true, "sign-in opens interactively");
    assert(authUrl.searchParams.get("client_id") === "test-client.apps.googleusercontent.com", "uses the built-in client ID");
    assert(authUrl.searchParams.get("redirect_uri") === `https://${extId}.chromiumapp.org/`, "redirect URI is this extension's chromiumapp.org address");
    assert(authUrl.searchParams.get("scope").includes("drive.appdata"), "asks only for the private app folder scope");

    const sites = await worker.evaluate(async () => (await chrome.storage.local.get("dh_sites")).dh_sites);
    assert(sites["news.example"]?.rules?.some((r) => r.selector === ".sidebar-ad"), "hidden element from another computer arrives through Google sync");
    assert(sites["shop.example"]?.rules?.some((r) => r.selector === ".promo-banner"), "local hidden element is kept");
    const drive = await worker.evaluate(() => self.__drive);
    assert(drive.uploads >= 1, "merged data is uploaded to Drive");
    assert(drive.file.body.sites?.sites?.["shop.example"]?.[0]?.[1] === ".promo-banner", "this computer's hidden element is now in Drive");
    assert(!("googleClientId" in (drive.file.body.settings || {})), "no client ID is stored in synced settings");
    const statusText = await page.locator("#driveStatus").textContent();
    assert(/2 hidden elements/.test(statusText), `status line counts hidden elements ("${statusText}")`);
    if (SHOTS) await page.screenshot({ path: join(SHOTS, "sync-signed-in.png"), fullPage: true });

    // A new change syncs by itself.
    const before = drive.uploads;
    await worker.evaluate(async () => {
      const sites = (await chrome.storage.local.get("dh_sites")).dh_sites;
      sites["shop.example"].rules.push({ id: "r-local-2", selector: ".cookie-bar", mode: "hide", enabled: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      await chrome.storage.local.set({ dh_sites: sites });
    });
    await page.waitForTimeout(4500);
    const after = await worker.evaluate(() => self.__drive);
    assert(after.uploads > before && after.file.body.sites.sites["shop.example"].some((row) => row[1] === ".cookie-bar"), "hiding something new uploads it automatically");

    // Google session ended: the silent renewal fails, the page offers Sign in again.
    await worker.evaluate(async () => {
      self.__auth.fail = true;
      await chrome.storage.session.remove("simpl_ai_google_token");
    });
    await page.click("#driveSyncNow");
    await page.locator("#driveSignInAgain").waitFor({ state: "visible", timeout: 8000 });
    const silent = await worker.evaluate(() => self.__auth.calls.at(-1));
    assert(silent.interactive === false && new URL(silent.url).searchParams.get("prompt") === "none", "renewal is silent (prompt=none)");
    assert(new URL(silent.url).searchParams.get("login_hint") === "test.user@gmail.com", "renewal asks for the same account");
    assert(silent.abortOnLoadForNonInteractive === false, "renewal waits for Google's redirect");
    assert(await page.locator("#driveSignInAgain").isVisible(), "expired sign-in shows Sign in again");
    await worker.evaluate(() => {
      self.__auth.fail = false;
    });
    await page.click("#driveReconnect");
    await page.locator("#driveSignInAgain").waitFor({ state: "hidden", timeout: 8000 });
    assert(true, "Sign in again restores syncing");

    await page.click("#driveDisconnect");
    await page.locator("#driveDisconnected").waitFor({ state: "visible", timeout: 5000 });
    assert(true, "Sign out returns to the Sign in with Google button");

    assert(errors.length === 0, `no page errors (${errors.join("; ")})`);
  } finally {
    await context.close();
  }
};

main().then(() => console.log("google sync e2e passed")).catch((error) => {
  console.error(error);
  process.exit(1);
});
