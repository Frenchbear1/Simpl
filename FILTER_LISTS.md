# Simpl ad blocking

Simpl compiles community filter lists into what a Manifest V3 extension can run.
Everything runs locally; no list is downloaded at runtime.

## Lists

| List | Default | Sources |
| --- | --- | --- |
| Ads | on | EasyList, uBlock filters (incl. quick fixes and unbreak), AdGuard Base |
| Trackers | on | EasyPrivacy, uBlock privacy, AdGuard Tracking Protection, AdGuard URL Tracking |
| Malware and scams | on | uBlock badware and resource-abuse |
| Cookie banners | off | EasyList Cookie, uBlock cookie notices, AdGuard Cookie Notices |
| Annoyances | off | Fanboy Annoyances, uBlock annoyances, AdGuard Popups, Other, Widgets and Social |

Each list is switched on and off as a unit (`SIMPL_SET_FILTER_LIST`).

## What is supported

- **Network filters** become one static declarativeNetRequest ruleset per list
  (`rules/dnr/<list>.json`). Plain `||domain^` filters with the same options are
  merged into one rule with `requestDomains`, which is how roughly 160,000
  filters fit in about 50,000 rules.
- `$redirect` to neutered stand-ins in `resources/` (no-op scripts, blank media,
  analytics, adsbygoogle, GPT, IMA and similar stubs written for Simpl).
- `$removeparam` (tracking parameters are stripped from links), `$csp`,
  `$denyallow`, `$to`, `$method`, `$important`, `$badfilter`, `$document`
  exceptions, regex filters that Chrome's RE2 accepts.
- `$generichide`, `$elemhide`, `$specifichide` exceptions.
- **Cosmetic filters**: CSS hiding, `:style()`, AdGuard `#$#` CSS, and
  procedural filters (`:has-text()`, `:upward()`, `:xpath()`,
  `:matches-css()`, `:matches-attr()`, `:min-text-length()`, `:remove()`,
  `:remove-attr()`, `:remove-class()` and nested forms), including `example.*`
  entity domains. CSS is injected as a user stylesheet pages cannot remove.
- **Scriptlets** (`##+js(...)`, AdGuard `//scriptlet(...)`): about 40 common
  scriptlets, implemented in `scriptlets.js` and run before page scripts.
  Unsupported scriptlets are listed in `rules/filter-metadata.json`.

Not supported: HTML filtering, response header filtering, `$popup`,
`$redirect-rule`, `$replace`, generic scriptlets and generic procedural filters.

## Keeping toggles light

Switching ad blocking, a list or a paused site on or off should cost well under
a second. Two things keep it that way:

- Scriptlets are registered with `persistAcrossSessions: false` and registered
  again at each browser start (about 0.2 s). Persisting tens of thousands of
  match patterns made every change take 10+ seconds of browser CPU.
- Cosmetic CSS is built once per site and list combination and cached in the
  service worker. Frames keep only a key to their stylesheet, skip changes
  that do not affect them, and background tabs wait until they are shown.

`node tools/e2e-adblock.mjs` checks that the master switch toggles quickly.

On YouTube the lists stay off unless "YouTube ad filters" is turned on; Simpl's
own YouTube blocking handles it by default, in layers (see the top of
`youtube-adblock.js`): ad lists (`adPlacements`, `adSlots`) are stripped from
every player response (page, fetch, XHR, JSON.parse, Response, and inside
same-origin iframes) before the player reads them; the patches look native and
are put back if replaced; YouTube's ad requests are blocked by dynamic DNR rules
(`adblock-background.js`); any ad that still starts is detected by several
signals, skipped or jumped past, hidden behind a "Skipping ad" cover, and if it
won't go away the video reloads where it was. YouTube's anti-blocker measures
are handled too: its ad checks get empty successful answers instead of
failures, its "abnormality" callback and 17-second penalty timer are
neutralised, the warning pop-up / "videos left" countdown / toasts / banners are
removed from the data and the page, and a video replaced by "Ad blockers are
not allowed" is requested again and then played in the embedded
(youtube-nocookie) player. Test:
`node tools/e2e-youtube-ads.mjs`.

## Update the bundled lists

From the extension directory:

```
node tools/build-filter-lists.mjs
node tools/check-regexes.mjs        # needs Playwright; rerun the build if it rejects any
node tools/verify-extension.mjs
node tools/e2e-adblock.mjs          # needs Playwright
```

`tools/unsupported-regexes.json` remembers regexes Chrome refused, so later
builds skip them even without a browser. A single refused regex stops Chrome
from loading the extension, so do not skip the check after updating lists.

## Licensing

EasyList and its sister lists are dual-licensed under GPL-3.0-or-later or
CC BY-SA 3.0-or-later. AdGuard Filters and uBlock Origin uAssets are GPL-3.0.
See `THIRD_PARTY_NOTICES.md` and `licenses/GPL-3.0.txt`.
