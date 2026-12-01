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

On YouTube the lists stay off unless "YouTube ad filters" is turned on; Simpl's
own ad skipping handles YouTube by default.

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
