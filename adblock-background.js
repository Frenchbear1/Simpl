// Simpl ad blocking engine (service worker side).
//
// - Network: one static declarativeNetRequest ruleset per filter list
//   (rules/dnr/<list>.json), switched on and off with the list.
// - Dynamic rules: the YouTube pass-through and paused sites.
// - Scriptlets: rules/scriptlets/<list>/*.js data files registered as
//   main-world content scripts together with scriptlets.js.
// - Cosmetic: CSS is injected per frame as a user stylesheet; procedural
//   filters are handed to cosmetic.js.
//
// Settings live in chrome.storage.local:
//   simpl_strict_ads_enabled          master switch (default on)
//   simpl_filter_lists                { [listId]: boolean } overrides
//   simpl_paused_sites                [hostname] where blocking is paused
//   simpl_show_blocked_count          badge with blocked requests (default on)
//   simpl_youtube_ad_filters_enabled  filter lists on YouTube (default off)
//
// Messages (chrome.runtime.sendMessage):
//   SIMPL_GET_ADBLOCK_STATUS { host? }        -> status, lists, paused state
//   SIMPL_SET_ADBLOCK_ENABLED { enabled }
//   SIMPL_SET_FILTER_LIST { id, enabled }
//   SIMPL_SET_SITE_PAUSED { host, paused }
//   SIMPL_SET_SHOW_BLOCKED_COUNT { enabled }
//   SIMPL_GET_COSMETIC_FILTERS { current? }   (from cosmetic.js)
//   SIMPL_REMOVE_COSMETIC_CSS { key }         (from cosmetic.js)
//
// Keeping toggles light:
// - Scriptlets are registered with persistAcrossSessions: false. Persisting
//   tens of thousands of match patterns made every change take 10+ seconds
//   of browser CPU; registering them once per browser session takes ~0.2 s.
// - Cosmetic CSS is built once per site and list combination and cached. The
//   stylesheet never travels to the page; frames refer to it by key, and a
//   frame whose CSS did not change is left alone.
(() => {
  "use strict";

  const KEYS = {
    enabled: "simpl_strict_ads_enabled",
    youtube: "simpl_youtube_ad_filters_enabled",
    lists: "simpl_filter_lists",
    paused: "simpl_paused_sites",
    badge: "simpl_show_blocked_count",
    appliedState: "simpl_filter_applied_state",
    status: "simpl_filter_status",
    // chrome.storage.session: what scriptlets are registered this browser session.
    scriptlets: "simpl_scriptlets_registered"
  };
  const SETTING_KEYS = [KEYS.enabled, KEYS.youtube, KEYS.lists, KEYS.paused, KEYS.badge];
  const SCRIPTLET_ID_PREFIX = "simpl-sl-";
  const DYNAMIC_RULE_IDS = { youtube: 1, paused: 2, youtubeAdsFirst: 10 };
  // YouTube's own ad requests, handled whenever ad blocking is on, even while
  // the filter lists are off there. They outrank the YouTube pass-through rule
  // but not a paused site. Paths come from EasyList and uBlock filters.
  //
  // YouTube detects blockers partly by checking whether ad requests fail, so
  // instead of failing they get an empty, successful answer from Simpl's own
  // stub files: the ad loads "fine" and has nothing in it.
  const YOUTUBE_AD_URLS = [
    "||youtube.com/pagead/",
    "||youtube.com/youtubei/v1/player/ad_break",
    "||youtube.com/get_video_info?*adunit",
    "||youtube.com/get_midroll_",
    "||googlesyndication.com^",
    "||doubleclick.net^",
    "||googleadservices.com^"
  ];
  const YOUTUBE_AD_STUBS = [
    { path: "/resources/noop.js", resourceTypes: ["script"] },
    { path: "/resources/1x1.gif", resourceTypes: ["image"] },
    { path: "/resources/noop.html", resourceTypes: ["sub_frame"] },
    { path: "/resources/noop.json", resourceTypes: ["xmlhttprequest", "other"] }
  ];
  const YOUTUBE_AD_PRIORITY = 200;
  const PAUSE_PRIORITY = 1_000_000;
  const YOUTUBE_PRIORITY = 100;
  const HIDE_ATTRIBUTE = "data-simpl-hide";
  const YOUTUBE_DOMAINS = ["youtube.com", "youtube-nocookie.com", "youtubekids.com"];

  const storageGet = (keys) => chrome.storage.local.get(keys);
  const storageSet = (value) => chrome.storage.local.set(value);
  // Saves a setting and drops the in-memory copy of the settings.
  const saveSetting = async (value) => {
    await storageSet(value);
    settingsPromise = null;
  };

  const loadJson = async (path) => {
    const response = await fetch(chrome.runtime.getURL(path));
    if (!response.ok) {
      throw new Error(`Could not load ${path}.`);
    }
    return response.json();
  };

  const cache = new Map();
  const cachedJson = (path) => {
    if (!cache.has(path)) {
      cache.set(path, loadJson(path).catch((error) => {
        cache.delete(path);
        throw error;
      }));
    }
    return cache.get(path);
  };

  const getMetadata = () => cachedJson("rules/filter-metadata.json");

  // -------------------------------------------------------------------------
  // Settings

  const normalizeHost = (value) => {
    let host = String(value || "").trim().toLowerCase();
    try {
      if (host.includes("/")) {
        host = new URL(host).hostname;
      }
    } catch {}
    return host.replace(/^www\./, "").replace(/\.$/, "");
  };

  let settingsPromise = null;
  const getSettings = () => {
    if (!settingsPromise) {
      settingsPromise = readSettings().catch((error) => {
        settingsPromise = null;
        throw error;
      });
    }
    return settingsPromise;
  };

  const readSettings = async () => {
    const [data, metadata] = await Promise.all([storageGet(SETTING_KEYS), getMetadata()]);
    const overrides = data[KEYS.lists] && typeof data[KEYS.lists] === "object" ? data[KEYS.lists] : {};
    const lists = metadata.lists.map((list) => ({
      ...list,
      enabled: typeof overrides[list.id] === "boolean" ? overrides[list.id] : list.defaultEnabled
    }));
    return {
      enabled: data[KEYS.enabled] !== false,
      youtube: data[KEYS.youtube] === true,
      badge: data[KEYS.badge] !== false,
      paused: Array.isArray(data[KEYS.paused]) ? data[KEYS.paused].map(normalizeHost).filter(Boolean) : [],
      lists,
      bundle: metadata.generatedAt
    };
  };

  const isYoutubeHost = (hostname) => {
    const host = String(hostname || "").toLowerCase();
    return YOUTUBE_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  };

  const isPausedHost = (hostname, paused) => {
    const host = String(hostname || "").toLowerCase();
    return paused.some((site) => host === site || host.endsWith(`.${site}`));
  };

  // -------------------------------------------------------------------------
  // Applying settings (rulesets, dynamic rules, scriptlets, badge)

  const hostMatchPatterns = (host) => {
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      return [`*://${host}/*`];
    }
    if (!/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(host)) {
      return [];
    }
    // "*.example.com" also matches example.com itself.
    return [`*://*.${host}/*`];
  };

  const applyRulesets = async (settings) => {
    const wanted = settings.enabled ? settings.lists.filter((list) => list.enabled) : [];
    const all = settings.lists.map((list) => list.rulesetId);
    const wantedIds = wanted.map((list) => list.rulesetId);
    const failed = [];
    try {
      await chrome.declarativeNetRequest.updateEnabledRulesets({
        enableRulesetIds: wantedIds,
        disableRulesetIds: all.filter((id) => !wantedIds.includes(id))
      });
    } catch {
      // Not enough room for everything at once (other extensions share the
      // static rule pool): enable lists one at a time, most important first.
      await chrome.declarativeNetRequest.updateEnabledRulesets({
        enableRulesetIds: [],
        disableRulesetIds: all
      }).catch(() => {});
      for (const id of wantedIds) {
        try {
          await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: [id] });
        } catch {
          failed.push(id.replace(/^simpl_/, ""));
        }
      }
    }
    return failed;
  };

  const applyDynamicRules = async (settings) => {
    const rules = [];
    if (settings.enabled && !settings.youtube) {
      // YouTube keeps working with Simpl's own ad skipping instead of lists.
      rules.push({
        id: DYNAMIC_RULE_IDS.youtube,
        priority: YOUTUBE_PRIORITY,
        action: { type: "allow" },
        condition: { initiatorDomains: YOUTUBE_DOMAINS }
      });
    }
    if (settings.enabled) {
      let nextId = DYNAMIC_RULE_IDS.youtubeAdsFirst;
      for (const urlFilter of YOUTUBE_AD_URLS) {
        for (const stub of YOUTUBE_AD_STUBS) {
          rules.push({
            id: nextId++,
            priority: YOUTUBE_AD_PRIORITY,
            action: { type: "redirect", redirect: { extensionPath: stub.path } },
            condition: { urlFilter, initiatorDomains: YOUTUBE_DOMAINS, resourceTypes: stub.resourceTypes }
          });
        }
        // Beacons and anything else: dropped (nothing reads their answer).
        rules.push({
          id: nextId++,
          priority: YOUTUBE_AD_PRIORITY,
          action: { type: "block" },
          condition: { urlFilter, initiatorDomains: YOUTUBE_DOMAINS, resourceTypes: ["ping", "media", "font", "stylesheet", "websocket"] }
        });
      }
    }
    if (settings.enabled && settings.paused.length) {
      rules.push({
        id: DYNAMIC_RULE_IDS.paused,
        priority: PAUSE_PRIORITY,
        action: { type: "allowAllRequests" },
        condition: { requestDomains: settings.paused, resourceTypes: ["main_frame", "sub_frame"] }
      });
    }
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: existing.map((rule) => rule.id),
      addRules: rules
    });
  };

  const sessionGet = (key) => chrome.storage.session.get(key).then((data) => data[key]).catch(() => undefined);
  const sessionSet = (value) => chrome.storage.session.set(value).catch(() => {});

  const unregisterScriptlets = async (knownIds) => {
    let ids = knownIds;
    if (!Array.isArray(ids)) {
      const registered = await chrome.scripting.getRegisteredContentScripts().catch(() => []);
      ids = registered.filter((script) => script.id.startsWith(SCRIPTLET_ID_PREFIX)).map((script) => script.id);
    }
    if (!ids.length) {
      return;
    }
    try {
      await chrome.scripting.unregisterContentScripts({ ids });
    } catch {
      // Some id was already gone; fall back to what is really registered.
      if (knownIds) {
        await unregisterScriptlets(undefined);
      }
    }
  };

  const applyScriptlets = async (settings, signature) => {
    const previous = await sessionGet(KEYS.scriptlets);
    await unregisterScriptlets(previous?.ids);
    await sessionSet({ [KEYS.scriptlets]: { signature: "", ids: [] } });
    if (!settings.enabled) {
      await sessionSet({ [KEYS.scriptlets]: { signature, ids: [] } });
      return 0;
    }
    const excludeMatches = [
      ...settings.paused.flatMap(hostMatchPatterns),
      ...(settings.youtube ? [] : YOUTUBE_DOMAINS.flatMap(hostMatchPatterns))
    ];
    const scripts = [];
    for (const list of settings.lists.filter((entry) => entry.enabled)) {
      let index;
      try {
        index = await cachedJson(`rules/scriptlets/${list.id}/index.json`);
      } catch {
        continue;
      }
      index.shards.forEach((shard, shardIndex) => {
        const matches = shard.matches.includes("<all_urls>")
          ? ["http://*/*", "https://*/*"]
          : shard.matches.flatMap(hostMatchPatterns);
        if (!matches.length) {
          return;
        }
        scripts.push({
          id: `${SCRIPTLET_ID_PREFIX}${list.id}-${shardIndex}`,
          js: [shard.file, "scriptlets.js"],
          matches,
          ...(excludeMatches.length ? { excludeMatches } : {}),
          runAt: "document_start",
          world: "MAIN",
          allFrames: true,
          // Registered again at every browser start instead (see top).
          persistAcrossSessions: false
        });
      });
    }
    let ids = scripts.map((script) => script.id);
    try {
      await chrome.scripting.registerContentScripts(scripts);
    } catch {
      // One bad entry fails the whole batch; register the rest one by one.
      ids = [];
      for (const script of scripts) {
        try {
          await chrome.scripting.registerContentScripts([script]);
          ids.push(script.id);
        } catch {}
      }
    }
    await sessionSet({ [KEYS.scriptlets]: { signature, ids } });
    return ids.length;
  };

  const applyBadge = async (settings) => {
    try {
      await chrome.declarativeNetRequest.setExtensionActionOptions({
        displayActionCountAsBadgeText: settings.enabled && settings.badge
      });
      if (settings.enabled && settings.badge) {
        chrome.action.setBadgeBackgroundColor({ color: "#4b5563" }).catch?.(() => {});
      }
    } catch {}
  };

  const stateSignature = (settings) => JSON.stringify({
    enabled: settings.enabled,
    youtube: settings.youtube,
    paused: [...settings.paused].sort(),
    lists: settings.lists.filter((list) => list.enabled).map((list) => list.id),
    bundle: settings.bundle,
    version: chrome.runtime.getManifest().version
  });

  let applyChain = Promise.resolve();
  let lastBadge = null;
  const applySettings = (force = false) => {
    applyChain = applyChain.catch(() => {}).then(async () => {
      const settings = await getSettings();
      const signature = stateSignature(settings);
      const [stored, scriptlets] = await Promise.all([
        storageGet([KEYS.appliedState, KEYS.status]),
        sessionGet(KEYS.scriptlets)
      ]);
      const badge = settings.enabled && settings.badge;
      if (force || badge !== lastBadge) {
        lastBadge = badge;
        await applyBadge(settings);
      }
      const networkCurrent = !force && stored[KEYS.appliedState] === signature;
      // Session-only scriptlets are gone after a browser restart.
      const scriptletsCurrent = !force && scriptlets?.signature === signature;
      if (networkCurrent && scriptletsCurrent) {
        return;
      }
      let failedLists = stored[KEYS.status]?.failedLists || [];
      if (!networkCurrent) {
        failedLists = await applyRulesets(settings);
        await applyDynamicRules(settings);
      }
      const scriptletScripts = scriptletsCurrent
        ? stored[KEYS.status]?.scriptletScripts || 0
        : await applyScriptlets(settings, signature);
      await storageSet({
        [KEYS.appliedState]: signature,
        [KEYS.status]: { failedLists, scriptletScripts, appliedAt: Date.now() }
      });
    });
    return applyChain;
  };

  // -------------------------------------------------------------------------
  // Cosmetic filters

  const fnv = (text) => {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  };

  const hostnameCandidates = (hostname) => {
    const labels = String(hostname || "").toLowerCase().replace(/^\.+|\.+$/g, "").split(".").filter(Boolean);
    const candidates = [];
    for (let start = 0; start < labels.length; start += 1) {
      candidates.push(labels.slice(start).join("."));
    }
    for (let start = 0; start < labels.length; start += 1) {
      for (let end = start + 1; end < labels.length; end += 1) {
        candidates.push(`${labels.slice(start, end).join(".")}.*`);
      }
    }
    return candidates;
  };

  // Generic filters are the same on every site: merge them once per list
  // combination instead of once per frame.
  const genericCache = new Map();
  const genericFor = (lists, perList) => {
    const key = lists.map((list) => list.id).join(",");
    if (!genericCache.has(key)) {
      const hide = new Set();
      const css = new Set();
      const exceptions = new Set();
      for (const { generic } of perList) {
        generic.hide.forEach((selector) => hide.add(selector));
        generic.css.forEach((rule) => css.add(rule));
        generic.exceptions.forEach((value) => exceptions.add(value));
      }
      for (const value of exceptions) {
        hide.delete(value);
        css.delete(value);
      }
      genericCache.set(key, { hide, css, exceptions, text: cssLines(hide, css).join("\n") });
    }
    return genericCache.get(key);
  };

  const cssLines = (hide, css) => {
    const lines = [];
    for (const selector of hide) {
      lines.push(`${selector}{display:none!important}`);
    }
    for (const rule of css) {
      lines.push(rule);
    }
    return lines;
  };

  const buildCosmetic = async (hostname, lists) => {
    const candidates = hostnameCandidates(hostname);
    const hide = new Set();
    const css = new Set();
    const procedural = new Set();
    const exceptions = new Set();
    const flags = {};
    const perList = await Promise.all(lists.map(async (list) => {
      const shardCount = list.cosmetic?.shards || 1;
      const indexes = [...new Set(candidates.map((domain) => fnv(domain) % shardCount))];
      const shards = new Map(await Promise.all(indexes.map(async (index) => [
        index,
        await cachedJson(`rules/cosmetic/${list.id}/domains-${String(index).padStart(2, "0")}.json`)
      ])));
      const generic = await cachedJson(`rules/cosmetic/${list.id}/generic.json`);
      return { list, shardCount, shards, generic };
    }));

    for (const { shardCount, shards } of perList) {
      for (const domain of candidates) {
        const shard = shards.get(fnv(domain) % shardCount);
        Object.assign(flags, shard?.flags?.[domain] || {});
      }
    }
    if (flags.elemhide || flags.document) {
      return { css: "", procedural: [] };
    }

    for (const { shardCount, shards } of perList) {
      for (const domain of candidates) {
        const shard = shards.get(fnv(domain) % shardCount);
        if (!shard) {
          continue;
        }
        if (!flags.specifichide) {
          (shard.hide[domain] || []).forEach((selector) => hide.add(selector));
          (shard.css[domain] || []).forEach((rule) => css.add(rule));
          (shard.procedural[domain] || []).forEach((selector) => procedural.add(selector));
        }
        (shard.exceptions[domain] || []).forEach((value) => exceptions.add(value));
      }
    }
    const generic = genericFor(lists, perList);
    for (const value of [...exceptions, ...generic.exceptions]) {
      hide.delete(value);
      css.delete(value);
      procedural.delete(value);
    }
    const lines = [`[${HIDE_ATTRIBUTE}]{display:none!important}`];
    if (!flags.generichide) {
      // Rare: a site exception switches off one of the generic filters.
      const hit = [...exceptions].some((value) => generic.hide.has(value) || generic.css.has(value));
      if (hit) {
        lines.push(...cssLines(
          [...generic.hide].filter((value) => !exceptions.has(value)),
          [...generic.css].filter((value) => !exceptions.has(value))
        ));
      } else if (generic.text) {
        lines.push(generic.text);
      }
    }
    lines.push(...cssLines(hide, css));
    return { css: lines.join("\n"), procedural: [...procedural] };
  };

  // Built stylesheets by key ("<bundle>|<list ids>|<hostname>"). A frame
  // keeps only the key; the background can always rebuild the CSS from it.
  const COSMETIC_CACHE_SIZE = 64;
  const cosmeticCache = new Map();
  const cosmeticKey = (settings, hostname) =>
    `${settings.bundle}|${settings.lists.filter((list) => list.enabled).map((list) => list.id).join(",")}|${hostname}`;

  const cosmeticFor = async (key) => {
    let entry = cosmeticCache.get(key);
    if (entry) {
      cosmeticCache.delete(key);
      cosmeticCache.set(key, entry);
      return entry;
    }
    entry = (async () => {
      const [bundle, ids, hostname] = key.split("|");
      const metadata = await getMetadata();
      if (bundle !== metadata.generatedAt) {
        return null;
      }
      const wanted = new Set(ids ? ids.split(",") : []);
      return buildCosmetic(hostname, metadata.lists.filter((list) => wanted.has(list.id)));
    })();
    cosmeticCache.set(key, entry);
    entry.catch(() => cosmeticCache.delete(key));
    while (cosmeticCache.size > COSMETIC_CACHE_SIZE) {
      cosmeticCache.delete(cosmeticCache.keys().next().value);
    }
    return entry;
  };

  const senderHostname = (sender) => {
    try {
      return new URL(sender.url || sender.tab?.url || "").hostname;
    } catch {
      return "";
    }
  };

  const frameTarget = (sender) =>
    sender.tab?.id !== undefined && sender.frameId !== undefined
      ? { tabId: sender.tab.id, frameIds: [sender.frameId] }
      : null;

  const removeCssByKey = async (target, key) => {
    if (!target || typeof key !== "string" || !key) {
      return;
    }
    const entry = await cosmeticFor(key).catch(() => null);
    if (entry?.css) {
      await chrome.scripting.removeCSS({ target, css: entry.css, origin: "USER" }).catch(() => {});
    }
  };

  const getCosmeticFilters = async (sender, current) => {
    const hostname = senderHostname(sender);
    const settings = await getSettings();
    let topHostname = hostname;
    try {
      topHostname = new URL(sender.tab?.url || sender.url || "").hostname;
    } catch {}
    if (
      !settings.enabled ||
      !hostname ||
      isPausedHost(topHostname, settings.paused) ||
      isPausedHost(hostname, settings.paused) ||
      ((isYoutubeHost(hostname) || isYoutubeHost(topHostname)) && !settings.youtube)
    ) {
      return { ok: true, enabled: false };
    }
    const key = cosmeticKey(settings, hostname);
    const filters = await cosmeticFor(key);
    if (!filters) {
      return { ok: true, enabled: false };
    }
    const target = frameTarget(sender);
    if (current === key && target) {
      return { ok: true, enabled: true, injected: true, unchanged: true, key, procedural: filters.procedural };
    }
    let injected = false;
    if (target) {
      const previous = typeof current === "string" && current ? await cosmeticFor(current).catch(() => null) : null;
      if (previous?.css === filters.css) {
        return { ok: true, enabled: true, injected: true, key, procedural: filters.procedural };
      }
      try {
        await chrome.scripting.insertCSS({ target, css: filters.css, origin: "USER" });
        injected = true;
      } catch {}
      if (injected && previous?.css) {
        await chrome.scripting.removeCSS({ target, css: previous.css, origin: "USER" }).catch(() => {});
      }
    }
    return injected
      ? { ok: true, enabled: true, injected: true, key, procedural: filters.procedural }
      : { ok: true, enabled: true, injected: false, css: filters.css, procedural: filters.procedural };
  };

  const removeCosmeticCss = async (sender, key) => {
    const target = frameTarget(sender);
    if (!target) {
      return { ok: false };
    }
    await removeCssByKey(target, key);
    return { ok: true };
  };

  // -------------------------------------------------------------------------
  // Status and settings messages

  const getStatus = async (host) => {
    const [settings, data] = await Promise.all([getSettings(), storageGet([KEYS.status])]);
    const failed = new Set(data[KEYS.status]?.failedLists || []);
    const normalized = normalizeHost(host);
    return {
      ok: true,
      enabled: settings.enabled,
      showBlockedCount: settings.badge,
      youtubeFilters: settings.youtube,
      pausedSites: settings.paused,
      sitePaused: normalized ? isPausedHost(normalized, settings.paused) : false,
      host: normalized,
      lists: settings.lists.map((list) => ({
        id: list.id,
        name: list.name,
        description: list.description,
        enabled: list.enabled,
        active: settings.enabled && list.enabled && !failed.has(list.id),
        unavailable: failed.has(list.id),
        networkRules: list.networkRules,
        blockedDomains: list.blockedDomains,
        cosmeticFilters: (list.cosmetic?.genericHide || 0) + (list.cosmetic?.domainHide || 0) +
          (list.cosmetic?.domainCss || 0) + (list.cosmetic?.domainProcedural || 0),
        scriptletSites: list.scriptlets?.hosts || 0
      })),
      updatedAt: settings.bundle
    };
  };

  const setEnabled = async (enabled) => {
    await saveSetting({ [KEYS.enabled]: Boolean(enabled) });
    await applySettings();
    return { ok: true, enabled: Boolean(enabled) };
  };

  const setList = async (id, enabled) => {
    const metadata = await getMetadata();
    if (!metadata.lists.some((list) => list.id === id)) {
      return { ok: false, error: "Unknown filter list." };
    }
    const data = await storageGet([KEYS.lists]);
    const lists = { ...(data[KEYS.lists] || {}), [id]: Boolean(enabled) };
    await saveSetting({ [KEYS.lists]: lists });
    await applySettings();
    return getStatus();
  };

  const setSitePaused = async (host, paused) => {
    const normalized = normalizeHost(host);
    if (!normalized) {
      return { ok: false, error: "No site to pause." };
    }
    const data = await storageGet([KEYS.paused]);
    const current = new Set(Array.isArray(data[KEYS.paused]) ? data[KEYS.paused] : []);
    if (paused) {
      current.add(normalized);
    } else {
      for (const site of [...current]) {
        if (normalized === site || normalized.endsWith(`.${site}`)) {
          current.delete(site);
        }
      }
    }
    await saveSetting({ [KEYS.paused]: [...current].sort() });
    await applySettings();
    return getStatus(normalized);
  };

  const setShowBlockedCount = async (enabled) => {
    await saveSetting({ [KEYS.badge]: Boolean(enabled) });
    await applySettings();
    return getStatus();
  };

  const handleMessage = (message, sender) => {
    switch (message?.type) {
      case "SIMPL_GET_ADBLOCK_STATUS":
        return getStatus(message.host);
      case "SIMPL_SET_ADBLOCK_ENABLED":
        return setEnabled(message.enabled);
      case "SIMPL_SET_FILTER_LIST":
        return setList(message.id, message.enabled);
      case "SIMPL_SET_SITE_PAUSED":
        return setSitePaused(message.host, message.paused);
      case "SIMPL_SET_SHOW_BLOCKED_COUNT":
        return setShowBlockedCount(message.enabled);
      case "SIMPL_GET_COSMETIC_FILTERS":
        return getCosmeticFilters(sender, message.current);
      case "SIMPL_REMOVE_COSMETIC_CSS":
        return removeCosmeticCss(sender, message.key);
      default:
        return null;
    }
  };

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && SETTING_KEYS.some((key) => changes[key])) {
      settingsPromise = null;
      applySettings().catch(() => {});
    }
  });

  chrome.runtime.onInstalled.addListener(() => {
    applySettings(true).catch(() => {});
  });

  chrome.runtime.onStartup.addListener(() => {
    applySettings().catch(() => {});
  });

  applySettings().catch(() => {});

  self.SimplAdblock = { handleMessage, applySettings, getStatus };
})();
