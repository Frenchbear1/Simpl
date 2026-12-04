# Third-party filter notices

Simpl contains generated filtering data derived from the projects below. The
exact revisions used for the current bundle are recorded in
`rules/filter-metadata.json`.

## EasyList

Source: https://github.com/easylist/easylist

Includes EasyList, EasyPrivacy, EasyList Cookie and Fanboy's Annoyance lists.

Copyright the EasyList authors. EasyList repository contents are dual-licensed
under GNU GPL version 3 or later, or Creative Commons Attribution-ShareAlike 3.0
Unported or later. Simpl uses the GPL option for the generated bundle.

## AdGuard Filters

Source: https://github.com/AdguardTeam/AdguardFilters

Includes the Base, Tracking Protection, URL Tracking, Annoyances and Social
filters.

Copyright the AdGuard Filters contributors. Licensed under GNU GPL version 3.

## uBlock Origin uAssets

Source: https://github.com/uBlockOrigin/uAssets

Copyright the uBlock Origin uAssets contributors. Licensed under GNU GPL
version 3.

The complete GNU GPL version 3 license is included at `licenses/GPL-3.0.txt`.
Generated filters may be modified or redistributed under the applicable source
licenses. Simpl's compiler excludes rules whose behavior cannot be represented
faithfully and safely by its Manifest V3 filtering engine.

Simpl's scriptlet engine (`scriptlets.js`) and the stand-in files in
`resources/` are Simpl's own implementations of the behaviour these filter
lists expect; they contain no code from uBlock Origin or AdGuard.

## pdf-lib

`toolkit/lib/pdf-lib.min.js` is pdf-lib (https://github.com/Hopding/pdf-lib),
copyright Andrew Dillon, used under the MIT License. The license text is
included at `licenses/pdf-lib-MIT.txt`. Simpl's Links to PDF and Save page as
PDF tools use it to merge pages into one file.
