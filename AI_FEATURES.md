# AI website modification

Simpl can change any website from a plain-English request, using the user's own AI key.

## How it works

1. **Setup wizard** (Settings → AI). Pick Gemini, Groq, OpenRouter or a local Ollama, follow the numbered steps to get a key, paste it, test the connection, then pick a model from the live list (a recommended one is preselected; OpenRouter shows which models are free) and send a test prompt.
2. **AI Modify panel** (popup → AI Modify, or `Alt+Shift+M`). The side panel scans the current page, sends the scan and the request to the AI, and shows the plan: title, category, summary, every action (click one to highlight it on the page), CSS and JavaScript.
3. **Preview** applies the plan live. The panel reports which parts found their elements. **Undo** reverts it exactly. **Refine** sends feedback plus what happened back to the AI. **Save as preset** stores it for the site.
4. **Presets** re-apply automatically on matching pages (no AI request), keep re-applying as the page changes (single-page apps, lazy-loaded content), and show a small notice with Undo. The on-page notice warns about missing parts only when more parts are missing on that page than last time; the count is stored per preset and page link (`simpl_ai_missing_baseline`). If parts stop matching, the preset is flagged in the panel and **Repair with AI** rescans the page and proposes a fix, keeping the last 3 versions.

**Saving tokens.** By default ("Only the relevant parts") the request is matched against the scan. The AI gets the top of the page structure, the outline lines that relate to the request with their parents and children, and only the scan sections the request needs (pop-ups, video, buttons, styles or scripts). "Try again with the whole page" on a result, or the "Send to AI" switch, sends the full scan instead. **Scan page** lists each category's elements. Tick some, then **Remove with AI** or **Ask AI about these**, and the AI receives just those elements and their surroundings.

**Models.** The model picker hides models that can't read a page and write code: speech, image, embedding, moderation and search models, models under about 7B parameters, and anything with less than 16k context. It lists the rest cheapest first. OpenRouter is listed first, and its free Particle-1 (`particle-ai/particle-1:free`) is the recommended model.

## Files

| File | Runs in | Role |
| --- | --- | --- |
| `ai-shared.js` | everywhere | Storage keys, action schema and validation, plan/preset normalisation, scope matching, merge/import/export. Pure logic, unit-tested. |
| `ai-providers.js` | service worker, settings | Provider catalog (setup steps, key pages) and the API calls: list models, chat, test. |
| `ai-crypto.js` | service worker, settings | PBKDF2 + AES-GCM for optional encrypted key sync. |
| `ai-background.js` | service worker | Page scan (plus a main-world probe for frameworks, exposed globals and player APIs), prompt building, AI calls, JavaScript runner, Chrome Sync and Google Drive sync. |
| `ai-content.js` | every page | Scanner, action executor with undo, persistence observer, preset auto-run, notice. |
| `sidepanel.*` | side panel | The AI Modify UI. |
| `ai-options.js` | settings page | Wizard, behaviour, preset manager (edit, duplicate, export, import, delete, repair), sync. |

The existing hide/picker, ad-filter and YouTube features are untouched apart from the settings page gaining tabs and the popup gaining one button.

## What the AI can return

Structured actions (preferred, exactly undoable): `hide`, `show`, `remove`, `style`, `addClass`, `removeClass`, `setText`, `setAttribute`, `removeAttribute`, `click` (optionally repeating), `move`, `insertElement`, `media` (playback rate, mute, volume, loop, seek, skip, picture-in-picture, controls), `scroll`. Plus page-wide `css`, and `js` with an `undoJs`.

Safety rules applied to every plan, whatever the model says: `on*` attributes, `javascript:` URLs, `srcdoc` and `<script>` insertion are dropped; inserted text uses `textContent`; JavaScript is shown before it runs, risky patterns (cookies, storage, network, form submit, passwords, navigation) are called out, and JavaScript can be turned off entirely. Scans never read form values or passwords, and mask emails and long numbers. Page content is labelled as untrusted in the prompt.

## JavaScript runner

AI-written JavaScript runs only through `chrome.userScripts.execute` in the page's main world, which works on every site. It needs the optional `userScripts` permission and the user turning on “Allow user scripts” for Simpl in `chrome://extensions` (Settings → AI explains this). Until then JavaScript is off: the AI is told to use only actions and CSS, and any `js` in an older preset is skipped with a message. There is deliberately no `eval` fallback, because Chrome Web Store policy forbids running code the extension didn't ship with outside the user scripts API.

## Sync

* **Chrome Sync** (`chrome.storage.sync`): AI settings always. Presets too while they fit (about 90 KB, chunked into 7 KB items), newest edit wins per preset, deletions sync as tombstones.
* **Google sync** (optional, Settings → Sync → "Sign in with Google"): `simpl-sync.json` in the hidden Drive App Data folder holds hidden elements (same compact form and tombstones as `sites-sync.js`, with names, no size limit), presets, settings and the encrypted key blob. Syncs on sign-in, after every change, on startup and every 30 minutes. Sign-in is `chrome.identity.launchWebAuthFlow` (implicit flow, works in Vivaldi/Edge/Brave, not only Chrome). Tokens last an hour and are renewed silently with `prompt=none` + `login_hint`; if Google ends the session the page shows "Sign in again".
* **API keys** stay in `chrome.storage.local` by default. Optional encrypted sync: PBKDF2-SHA256 (310k iterations) → AES-256-GCM. Only the ciphertext and salt are synced. The passphrase is never stored.

### Google sign-in setup (one time, by the publisher)

Users never set anything up. Simpl ships one OAuth client, `GOOGLE_CLIENT_ID` in `ai-background.js`. While it is empty the button is disabled and says sign-in isn't switched on yet.

1. Google Cloud Console project with the **Google Drive API** enabled. OAuth consent screen (Google Auth Platform → Branding/Data access) with scopes `drive.appdata`, `openid`, `email`. All three are non-sensitive, so no security review is needed. Publish the app (Audience → In production) so anyone can sign in, not just test users.
2. One OAuth client of type **Web application**. Authorized redirect URIs: `https://<store-extension-id>.chromiumapp.org/`, plus `https://<unpacked-id>.chromiumapp.org/` for each dev copy (the unpacked ID depends on the folder path, so it changes if the folder moves). No JavaScript origins and no client secret are needed.
3. Put the client ID in `GOOGLE_CLIENT_ID`. Client IDs are public, so this is safe to commit.

## Permissions added

`sidePanel`, `alarms` and `unlimitedStorage` are required and show no install warning, so existing users are not prompted on update. `userScripts` and `identity` are optional and are only requested when the user turns on full JavaScript mode or signs in with Google.

## Tests

```
node tools/test-ai.mjs          # unit tests for the shared logic and crypto
node tools/verify-extension.mjs # manifest and feature checks
node tools/e2e-ai.mjs           # loads the extension in Chromium against a mock Ollama
```
