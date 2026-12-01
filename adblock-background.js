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
//   SIMPL_GET_COSMETIC_FILTERS                (from cosmetic.js)
//   SIMPL_REMOVE_COSMETIC_CSS { css }         (from cosmetic.js)
(() => {
  "use strict";

  const KEYS = {
    enabled: "simpl_strict_ads_enabled",
    youtube: "simpl_youtube_ad_filters_enabled",
    lists: "simpl_filter_lists",
    paused: "simpl_paused_sites",
    badge: "simpl_show_blocked_count",
    appliedState: "simpl_filter_applied_state",
    status: "simpl_filter_status"
  };
  const SETTING_KEYS = [KEYS.enabled, KEYS.youtube, KEYS.lists, KEYS.paused, KEYS.badge];
  const SCRIPTLET_ID_PREFIX = "simpl-sl-";
  const DYNAMIC_RULE_IDS = { youtube: 1, paused: 2 };
  const PAUSE_PRIORITY = 1_000_000;
  const YOUTUBE_PRIORITY = 100;
  const HIDE_ATTRIBUTE = "data-simpl-hide";
  const YOUTUBE_DOMAINS = ["youtube.com", "youtube-nocookie.com", "youtubekids.com"];

  const storageGet = (keys) => chrome.storage.local.get(keys);
  const storageSet = (value) => chrome.storage.local.set(value);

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

  const getSettings = async () => {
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
    return [`*://${host}/*`, `*://*.${host}/*`];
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

  const applyScriptlets = async (settings) => {
    const registered = await chrome.scripting.getRegisteredContentScripts();
    const ours = registered.filter((script) => script.id.startsWith(SCRIPTLET_ID_PREFIX)).map((script) => script.id);
    if (ours.length) {
      await chrome.scripting.unregisterContentScripts({ ids: ours });
    }
    if (!settings.enabled) {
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
          persistAcrossSessions: true
        });
      });
    }
    try {
      await chrome.scripting.registerContentScripts(scripts);
    } catch {
      // One bad entry fails the whole batch; register the rest one by one.
      for (const script of scripts) {
        await chrome.scripting.registerContentScripts([script]).catch(() => {});
      }
    }
    return scripts.length;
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
  const applySettings = (force = false) => {
    applyChain = applyChain.catch(() => {}).then(async () => {
      const settings = await getSettings();
      const signature = stateSignature(settings);
      const stored = await storageGet([KEYS.appliedState]);
      const registered = await chrome.scripting.getRegisteredContentScripts().catch(() => []);
      const scriptletsPresent = !settings.enabled || registered.some((script) => script.id.startsWith(SCRIPTLET_ID_PREFIX));
      await applyBadge(settings);
      if (!force && stored[KEYS.appliedState] === signature && scriptletsPresent) {
        return;
      }
      const failedLists = await applyRulesets(settings);
      await applyDynamicRules(settings);
      const scriptletScripts = await applyScriptlets(settings);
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

  const buildCosmetic = async (hostname, settings) => {
    const lists = settings.lists.filter((list) => list.enabled);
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
      return { hide: [], css: [], procedural: [] };
    }

    for (const { shardCount, shards, generic } of perList) {
      if (!flags.generichide) {
        generic.hide.forEach((selector) => hide.add(selector));
        generic.css.forEach((rule) => css.add(rule));
      }
      generic.exceptions.forEach((value) => exceptions.add(value));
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
    for (const value of exceptions) {
      hide.delete(value);
      css.delete(value);
      procedural.delete(value);
    }
    return { hide: [...hide], css: [...css], procedural: [...procedural] };
  };

  const cssText = ({ hide, css }) => {
    const lines = [`[${HIDE_ATTRIBUTE}]{display:none!important}`];
    for (const selector of hide) {
      lines.push(`${selector}{display:none!important}`);
    }
    for (const rule of css) {
      lines.push(rule);
    }
    return lines.join("\n");
  };

  const senderHostname = (sender) => {
    try {
      return new URL(sender.url || sender.tab?.url || "").hostname;
    } catch {
      return "";
    }
  };

  const getCosmeticFilters = async (sender) => {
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
    const filters = await buildCosmetic(hostname, settings);
    const css = cssText(filters);
    let injected = false;
    if (sender.tab?.id !== undefined && sender.frameId !== undefined) {
      try {
        await chrome.scripting.insertCSS({
          target: { tabId: sender.tab.id, frameIds: [sender.frameId] },
          css,
          origin: "USER"
        });
        injected = true;
      } catch {}
    }
    return { ok: true, enabled: true, injected, css, procedural: filters.procedural };
  };

  const removeCosmeticCss = async (sender, css) => {
    if (sender.tab?.id === undefined || sender.frameId === undefined || typeof css !== "string" || !css) {
      return { ok: false };
    }
    await chrome.scripting.removeCSS({
      target: { tabId: sender.tab.id, frameIds: [sender.frameId] },
      css,
      origin: "USER"
    }).catch(() => {});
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
    await storageSet({ [KEYS.enabled]: Boolean(enabled) });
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
    await storageSet({ [KEYS.lists]: lists });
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
    await storageSet({ [KEYS.paused]: [...current].sort() });
    await applySettings();
    return getStatus(normalized);
  };

  const setShowBlockedCount = async (enabled) => {
    await storageSet({ [KEYS.badge]: Boolean(enabled) });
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
        return getCosmeticFilters(sender);
      case "SIMPL_REMOVE_COSMETIC_CSS":
        return removeCosmeticCss(sender, message.css);
      default:
        return null;
    }
  };

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && SETTING_KEYS.some((key) => changes[key])) {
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
