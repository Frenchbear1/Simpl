(() => {
  "use strict";

  // Drives every settings section except AI setup, Presets and Sync
  // (those live in ai-options.js, which also handles tab routing).

  const STORE_KEY = "dh_sites";
  const LOG_KEY = "dh_activity";
  const STRICT_ADS_KEY = "simpl_strict_ads_enabled";
  const YOUTUBE_PREVIEW_KEY = "simpl_youtube_preview_player_enabled";
  const YOUTUBE_AD_FILTERS_KEY = "simpl_youtube_ad_filters_enabled";
  const YOUTUBE_PREFS_KEY = "simpl_youtube_viewer_prefs";
  const UI_PREFS_KEY = "simpl_ui_prefs";
  const AI_PRESETS_KEY = "simpl_ai_presets";
  const AI_PROVIDERS_KEY = "simpl_ai_providers";
  const AI_SETTINGS_KEY = "simpl_ai_settings";

  const UI_PREF_DEFAULTS = Object.freeze({
    theme: "system",
    accent: "blue",
    vanish: "smooth",
    collapse: true,
    hints: true,
    confirmClear: true,
    logActivity: true,
    aiNames: true,
    showSelectors: false,
    miniStyle: "text"
  });

  const $ = (id) => document.getElementById(id);

  const siteSearch = $("siteSearch");
  const siteList = $("siteList");
  const emptyState = $("emptyState");
  const siteDetail = $("siteDetail");
  const detailHost = $("detailHost");
  const detailMeta = $("detailMeta");
  const detailAvatar = $("detailAvatar");
  const openSite = $("openSite");
  const removeSite = $("removeSite");
  const addRule = $("addRule");
  const disableAll = $("disableAll");
  const enableAll = $("enableAll");
  const rulesList = $("rulesList");
  const activityList = $("activityList");
  const activityScope = $("activityScope");
  const clearLog = $("clearLog");
  const exportData = $("exportData");
  const importData = $("importData");
  const siteButtonTemplate = $("siteButtonTemplate");
  const ruleTemplate = $("ruleTemplate");
  const aiNameRules = $("aiNameRules");
  const showSelectors = $("showSelectors");
  const toast = $("toast");

  const state = {
    sites: {},
    activity: [],
    selectedHost: "",
    youtubePreviewEnabled: false,
    youtubeAdFiltersEnabled: false,
    youtubePrefs: {},
    adsEnabled: true,
    prefs: { ...UI_PREF_DEFAULTS },
    presetCount: 0,
    aiProvider: "",
    filterMeta: null
  };

  const storageGet = (keys) =>
    new Promise((resolve) => chrome.storage.local.get(keys, resolve));

  const storageSet = (value) =>
    new Promise((resolve) => chrome.storage.local.set(value, resolve));

  const nowIso = () => new Date().toISOString();
  const randomId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const numberFormat = new Intl.NumberFormat();

  let toastTimer = 0;
  const showToast = (text) => {
    toast.textContent = text;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 1800);
  };

  // Two-tap confirm for destructive buttons, no browser dialogs.
  const armConfirm = (button, label, action) => {
    const original = button.textContent;
    let timer = 0;
    button.addEventListener("click", async () => {
      if (!button.classList.contains("confirming")) {
        button.classList.add("confirming");
        button.textContent = label;
        timer = setTimeout(() => {
          button.classList.remove("confirming");
          button.textContent = original;
        }, 3000);
        return;
      }
      clearTimeout(timer);
      button.classList.remove("confirming");
      button.textContent = original;
      await action();
    });
  };

  const formatDate = (value) => {
    if (!value) {
      return "never";
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return "never";
    }
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
  };

  const timeAgo = (value) => {
    const ms = Date.now() - Date.parse(value || 0);
    if (!Number.isFinite(ms) || ms < 0) return "";
    const minutes = Math.round(ms / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours} h ago`;
    const days = Math.round(hours / 24);
    if (days < 30) return `${days} d ago`;
    return formatDate(value);
  };

  const avatarFor = (element, host) => {
    const clean = String(host || "?").replace(/^www\./, "");
    element.textContent = clean.charAt(0).toUpperCase();
    let hash = 0;
    for (const char of clean) hash = (hash * 31 + char.charCodeAt(0)) % 360;
    element.style.setProperty("--hue", String(hash));
  };

  // ---------------------------------------------------------------- loading

  const load = async () => {
    const data = await storageGet([
      STORE_KEY,
      LOG_KEY,
      STRICT_ADS_KEY,
      YOUTUBE_PREVIEW_KEY,
      YOUTUBE_AD_FILTERS_KEY,
      YOUTUBE_PREFS_KEY,
      UI_PREFS_KEY,
      AI_PRESETS_KEY,
      AI_PROVIDERS_KEY
    ]);
    state.sites = data[STORE_KEY] && typeof data[STORE_KEY] === "object" ? data[STORE_KEY] : {};
    state.activity = Array.isArray(data[LOG_KEY]) ? data[LOG_KEY] : [];
    state.adsEnabled = data[STRICT_ADS_KEY] !== false;
    state.youtubePreviewEnabled = data[YOUTUBE_PREVIEW_KEY] === true;
    state.youtubeAdFiltersEnabled = data[YOUTUBE_AD_FILTERS_KEY] === true;
    state.youtubePrefs = data[YOUTUBE_PREFS_KEY] && typeof data[YOUTUBE_PREFS_KEY] === "object" ? data[YOUTUBE_PREFS_KEY] : {};
    state.prefs = { ...UI_PREF_DEFAULTS, ...(data[UI_PREFS_KEY] || {}) };
    state.presetCount = countPresets(data[AI_PRESETS_KEY]);

    try {
      const sync = await chrome.storage.sync.get(AI_SETTINGS_KEY);
      const active = sync?.[AI_SETTINGS_KEY]?.activeProvider || "";
      const providers = data[AI_PROVIDERS_KEY] || {};
      state.aiProvider = active && (providers[active]?.apiKey || providers[active]?.model) ? active : "";
    } catch {
      state.aiProvider = "";
    }

    if (state.selectedHost && !state.sites[state.selectedHost]) {
      state.selectedHost = "";
    }
    if (!state.selectedHost) {
      state.selectedHost = sortedSites()[0]?.host || "";
    }

    render();
    renderPrefs();
    loadFilterMeta();
    loadShortcuts();
  };

  const countPresets = (presets) =>
    Object.values(presets || {}).filter((preset) => preset && !preset.deleted).length;

  const loadFilterMeta = async () => {
    try {
      const status = await chrome.runtime.sendMessage({ type: "SIMPL_GET_ADBLOCK_STATUS" });
      state.filterMeta = status?.ok ? status : null;
    } catch {
      state.filterMeta = null;
    }
    renderAdBlock();
    renderOverview();
  };

  const activeListStats = () => {
    const lists = state.filterMeta?.lists || [];
    const active = lists.filter((list) => list.enabled);
    return {
      lists,
      active,
      networkRules: active.reduce((sum, list) => sum + (list.networkRules || 0), 0),
      pageFilters: active.reduce((sum, list) => sum + (list.cosmeticFilters || 0), 0),
      blockedDomains: active.reduce((sum, list) => sum + (list.blockedDomains || 0), 0)
    };
  };

  const loadShortcuts = async () => {
    try {
      const commands = await chrome.commands.getAll();
      const names = {
        "toggle-picker": "Hide elements",
        "open-ai-panel": "AI Modify",
        _execute_action: "Open the popup"
      };
      const parts = commands
        .filter((command) => names[command.name])
        .map((command) => `${names[command.name]}: ${command.shortcut || "not set"}`);
      $("shortcutList").textContent = parts.join(" · ") || "No shortcuts set.";
      const picker = commands.find((command) => command.name === "toggle-picker")?.shortcut;
      const ai = commands.find((command) => command.name === "open-ai-panel")?.shortcut;
      if (picker) $("pickerKey").textContent = picker;
      if (ai) $("aiKey").textContent = ai;
    } catch {
      $("shortcutList").textContent = "Set them in Chrome's extension shortcuts page.";
    }
  };

  // ---------------------------------------------------------------- hidden elements

  const sortedSites = () =>
    Object.entries(state.sites)
      .filter(([, site]) => site && typeof site === "object")
      .map(([host, site]) => ({
        host,
        site,
        time: Date.parse(site.updatedAt || site.createdAt || 0) || 0
      }))
      .sort((a, b) => b.time - a.time);

  const enabledRules = (site) =>
    (Array.isArray(site?.rules) ? site.rules : []).filter((rule) => rule.enabled !== false && rule.selector);

  const visibleSites = () => {
    const query = siteSearch.value.trim().toLowerCase();
    return sortedSites().filter((site) => !query || site.host.toLowerCase().includes(query));
  };

  const renderSites = () => {
    siteList.replaceChildren();

    for (const entry of visibleSites()) {
      const fragment = siteButtonTemplate.content.cloneNode(true);
      const button = fragment.querySelector(".site-button");
      const count = enabledRules(entry.site).length;
      button.classList.toggle("active", entry.host === state.selectedHost);
      avatarFor(fragment.querySelector(".avatar"), entry.host);
      fragment.querySelector(".site-host").textContent = entry.host.replace(/^www\./, "");
      fragment.querySelector(".site-count").textContent = String(count);
      button.title = `${entry.host}: ${plural(count, "hidden element")}`;
      button.addEventListener("click", () => {
        state.selectedHost = entry.host;
        render();
      });
      siteList.appendChild(fragment);
    }

    if (!siteList.children.length) {
      const empty = document.createElement("p");
      empty.className = "hint pad";
      empty.textContent = Object.keys(state.sites).length ? "No matching websites." : "No websites yet.";
      siteList.appendChild(empty);
    }
  };

  const renderDetail = () => {
    const site = state.sites[state.selectedHost];
    emptyState.hidden = Boolean(site);
    siteDetail.hidden = !site;
    rulesList.replaceChildren();

    if (!site) {
      return;
    }

    const rules = Array.isArray(site.rules) ? site.rules : [];
    const onCount = rules.filter((rule) => rule.enabled !== false).length;
    detailHost.textContent = state.selectedHost;
    avatarFor(detailAvatar, state.selectedHost);
    detailMeta.textContent =
      `${onCount} of ${plural(rules.length, "hidden part")} on · updated ${formatDate(site.updatedAt)}`;
    const showCode = state.prefs.showSelectors === true;
    showSelectors.checked = showCode;
    rulesList.classList.toggle("show-code", showCode);
    aiNameRules.hidden = !state.aiProvider || !rules.some((rule) => rule.selector);
    const origin = site.origin || `https://${state.selectedHost}`;
    openSite.href = /^https?:\/\//.test(origin) ? origin : `https://${state.selectedHost}`;

    for (const rule of rules) {
      const fragment = ruleTemplate.content.cloneNode(true);
      const row = fragment.querySelector(".rule-row");
      const enabled = fragment.querySelector(".rule-enabled");
      const selector = fragment.querySelector(".rule-selector");
      const nameInput = fragment.querySelector(".rule-name");
      const detail = fragment.querySelector(".rule-detail");
      const mode = fragment.querySelector(".rule-mode");
      const save = fragment.querySelector(".save-rule");
      const del = fragment.querySelector(".delete-rule");
      const shown = window.SimplNames?.display(rule) || { name: rule.selector || "", detail: "" };

      enabled.checked = rule.enabled !== false;
      selector.value = rule.selector || "";
      selector.title = rule.label ? `Picked: ${rule.label}` : "";
      nameInput.value = rule.selector ? shown.name : "New hidden part";
      nameInput.title = rule.nameSource === "ai" ? "Named by your AI. Click to rename." : "Click to rename";
      detail.textContent = shown.detail ? `“${shown.detail}”` : "";
      detail.title = rule.sample || "";
      detail.hidden = !shown.detail;
      mode.value = rule.mode === "minimize" ? "minimize" : "hide";
      row.classList.toggle("off", rule.enabled === false);
      row.classList.toggle("needs-code", !rule.selector);
      save.hidden = true;

      const saveName = async () => {
        const value = nameInput.value.replace(/\s+/g, " ").trim();
        if (!value) {
          nameInput.value = shown.name;
          return;
        }
        if (value === shown.name) {
          return;
        }
        rule.name = value;
        rule.nameSource = "user";
        rule.updatedAt = nowIso();
        site.updatedAt = nowIso();
        await saveSites();
        showToast("Renamed");
      };
      nameInput.addEventListener("change", saveName);
      nameInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          nameInput.blur();
        } else if (event.key === "Escape") {
          nameInput.value = shown.name;
          nameInput.blur();
        }
      });

      mode.addEventListener("change", async () => {
        rule.mode = mode.value === "minimize" ? "minimize" : "hide";
        rule.updatedAt = nowIso();
        site.updatedAt = nowIso();
        await saveSites();
        showToast(rule.mode === "minimize" ? "Shows as a small bar you can expand" : "Hidden completely");
      });

      selector.addEventListener("input", () => {
        save.hidden = selector.value.trim() === (rule.selector || "");
      });

      enabled.addEventListener("change", async () => {
        rule.enabled = enabled.checked;
        rule.updatedAt = nowIso();
        site.updatedAt = nowIso();
        row.classList.toggle("off", !enabled.checked);
        await saveSites();
      });

      save.addEventListener("click", async () => {
        const value = selector.value.trim();
        if (!value) {
          selector.focus();
          return;
        }
        if (rule.selector !== value && rule.nameSource !== "user") {
          // The old name described the old selector.
          delete rule.name;
          delete rule.detail;
          delete rule.sample;
          delete rule.nameSource;
        }
        rule.selector = value;
        rule.enabled = enabled.checked;
        rule.updatedAt = nowIso();
        site.updatedAt = nowIso();
        await saveSites();
        showToast("Selector saved");
      });

      del.addEventListener("click", async () => {
        row.classList.add("removing");
        await new Promise((resolve) => setTimeout(resolve, 200));
        site.rules = rules.filter((item) => item.id !== rule.id);
        site.updatedAt = nowIso();
        await saveSites();
      });

      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && event.target === selector) {
          save.click();
        }
      });

      rulesList.appendChild(fragment);
    }

    if (!rules.length) {
      const empty = document.createElement("p");
      empty.className = "hint pad";
      empty.textContent = "No hidden elements saved for this website.";
      rulesList.appendChild(empty);
    }
  };

  const activityLabels = {
    hide: "Hid",
    minimize: "Minimized",
    undo: "Restored",
    activated: "Picker on",
    "clear-site": "Reset site"
  };

  const renderActivityInto = (container, entries) => {
    container.replaceChildren();
    for (const entry of entries) {
      const item = document.createElement("div");
      item.className = `activity-item type-${String(entry.type || "").replace(/[^a-z-]/g, "")}`;

      const type = document.createElement("strong");
      type.textContent = activityLabels[entry.type] || entry.type || "Event";

      const readable = entry.selector && state.prefs.showSelectors !== true;
      const detail = document.createElement(readable ? "span" : "code");
      detail.className = "activity-detail";
      detail.title = entry.selector || entry.url || "";
      detail.textContent = readable
        ? (entry.name || window.SimplNames?.fromSelector(entry.selector) || entry.selector)
        : (entry.selector || entry.host || entry.url || "");

      const time = document.createElement("span");
      time.textContent = timeAgo(entry.timestamp);
      time.title = formatDate(entry.timestamp);

      item.append(type, detail, time);
      container.appendChild(item);
    }

    if (!container.children.length) {
      const empty = document.createElement("p");
      empty.className = "hint pad";
      empty.textContent = state.prefs.logActivity === false
        ? "The activity log is off. Turn it on under Data & backup."
        : "No activity yet.";
      container.appendChild(empty);
    }
  };

  const renderActivity = () => {
    const selected = state.selectedHost;
    activityScope.textContent = selected ? `On ${selected}.` : "Everything Simpl hid or restored.";
    renderActivityInto(
      activityList,
      state.activity.filter((entry) => !selected || entry.host === selected).slice(0, 100)
    );
  };

  const saveSites = async () => {
    await storageSet({ [STORE_KEY]: state.sites });
    render();
  };

  // ---------------------------------------------------------------- overview

  const renderOverview = () => {
    const sites = sortedSites();
    const totalHidden = sites.reduce((sum, entry) => sum + enabledRules(entry.site).length, 0);
    const activeSites = sites.filter((entry) => enabledRules(entry.site).length).length;
    $("statHidden").textContent = numberFormat.format(totalHidden);
    $("statHiddenSub").textContent = `on ${plural(activeSites, "website")}`;

    $("statAds").textContent = state.adsEnabled ? "On" : "Paused";
    $("statAds").classList.toggle("warn", !state.adsEnabled);
    const totals = state.filterMeta ? activeListStats() : null;
    $("statAdsSub").textContent = totals
      ? `${plural(totals.active.length, "filter list")} · ${numberFormat.format(totals.networkRules)} rules`
      : "Bundled filter lists";

    $("statPresets").textContent = numberFormat.format(state.presetCount);
    $("statPresetsSub").textContent = state.presetCount === 1 ? "saved change" : "saved changes";

    const providerName = state.aiProvider
      ? window.SimplAIProviders?.PROVIDERS?.[state.aiProvider]?.name || state.aiProvider
      : "";
    $("statAi").textContent = providerName || "Not set up";
    $("statAiSub").textContent = providerName ? "Ready for AI Modify" : "Connect one to use AI Modify";

    const badge = $("hiddenCountBadge");
    badge.hidden = totalHidden === 0;
    badge.textContent = String(totalHidden);

    renderActivityInto($("overviewActivity"), state.activity.slice(0, 6));
  };

  // ---------------------------------------------------------------- ad blocking + YouTube

  const renderAdBlock = () => {
    const on = state.adsEnabled;
    $("adblockEnabled").checked = on;
    $("adHero").classList.toggle("off", !on);
    $("adHeroTitle").textContent = on ? "Ad blocking is on" : "Ad blocking is paused";
    $("adHeroText").textContent = on
      ? "Ads, trackers and annoyances are blocked on every website."
      : "Pages load everything, including ads. Turn it back on any time.";
    $("youtubeAdFiltersEnabled").checked = state.youtubeAdFiltersEnabled;
    $("youtubeAdFiltersMirror").checked = state.youtubeAdFiltersEnabled;

    const meta = state.filterMeta;
    const listBox = $("filterLists");
    listBox.replaceChildren();
    if (!meta) {
      $("filterTotals").textContent = "Filter list details are unavailable.";
      return;
    }
    $("showBlockedCount").checked = meta.showBlockedCount !== false;
    const stats = activeListStats();
    $("filterTotals").textContent =
      `${numberFormat.format(stats.networkRules)} network rules, ${numberFormat.format(stats.blockedDomains)} blocked domains and ` +
      `${numberFormat.format(stats.pageFilters)} page filters` +
      (meta.updatedAt ? `, updated ${formatDate(meta.updatedAt)}` : "") + ".";

    for (const list of stats.lists) {
      const row = document.createElement("label");
      row.className = "setting";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute("role", "switch");
      input.checked = list.enabled;
      input.disabled = !on;
      input.addEventListener("change", async () => {
        input.disabled = true;
        try {
          const result = await chrome.runtime.sendMessage({ type: "SIMPL_SET_FILTER_LIST", id: list.id, enabled: input.checked });
          if (!result?.ok) throw new Error(result?.error || "Could not change the list.");
          state.filterMeta = result;
          const changed = result.lists.find((entry) => entry.id === list.id);
          showToast(changed?.unavailable
            ? `${list.name}: Chrome has no room for more rules`
            : `${list.name} ${input.checked ? "on" : "off"}`);
        } catch (error) {
          showToast(error.message || "Could not change the list.");
        } finally {
          renderAdBlock();
          renderOverview();
        }
      });
      const text = document.createElement("span");
      const title = document.createElement("strong");
      title.textContent = list.name;
      const detail = document.createElement("small");
      const counts = `${numberFormat.format(list.networkRules || 0)} rules · ${numberFormat.format(list.cosmeticFilters || 0)} page filters`;
      detail.textContent = `${list.description} ${counts}${list.unavailable ? " · Not enough room in Chrome right now" : ""}`;
      text.append(title, detail);
      row.append(input, text);
      listBox.appendChild(row);
    }

    const paused = $("pausedSites");
    paused.replaceChildren();
    for (const host of meta.pausedSites || []) {
      const row = document.createElement("div");
      row.className = "source";
      const name = document.createElement("span");
      name.className = "source-host";
      name.textContent = host;
      const resume = document.createElement("button");
      resume.type = "button";
      resume.className = "ghost small-button";
      resume.textContent = "Resume blocking";
      resume.addEventListener("click", async () => {
        resume.disabled = true;
        const result = await chrome.runtime.sendMessage({ type: "SIMPL_SET_SITE_PAUSED", host, paused: false }).catch(() => null);
        if (result?.ok) {
          state.filterMeta = { ...state.filterMeta, pausedSites: result.pausedSites };
          showToast(`Blocking resumed on ${host}`);
        }
        renderAdBlock();
      });
      row.append(name, resume);
      paused.appendChild(row);
    }
    $("pausedEmpty").hidden = Boolean(meta.pausedSites?.length);
  };

  $("showBlockedCount").addEventListener("change", async (event) => {
    const enabled = event.currentTarget.checked;
    const result = await chrome.runtime.sendMessage({ type: "SIMPL_SET_SHOW_BLOCKED_COUNT", enabled }).catch(() => null);
    if (result?.ok) {
      state.filterMeta = result;
    }
    showToast(enabled ? "Blocked count shown on the icon" : "Blocked count hidden");
    renderAdBlock();
  });

  $("adblockEnabled").addEventListener("change", async (event) => {
    const input = event.currentTarget;
    const wanted = input.checked;
    input.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({ type: "SIMPL_SET_ADBLOCK_ENABLED", enabled: wanted });
      if (!result?.ok) throw new Error(result?.error || "Could not change ad blocking.");
      state.adsEnabled = result.enabled !== false;
      showToast(state.adsEnabled ? "Ad blocking on" : "Ad blocking paused");
    } catch (error) {
      state.adsEnabled = !wanted;
      showToast(error.message || "Could not change ad blocking.");
    } finally {
      input.disabled = false;
      renderAdBlock();
      renderOverview();
    }
  });

  const setYoutubeAdFilters = async (value) => {
    state.youtubeAdFiltersEnabled = value;
    await storageSet({ [YOUTUBE_AD_FILTERS_KEY]: value });
    renderAdBlock();
    showToast(value ? "Ad filters on for YouTube" : "Ad filters off for YouTube");
  };
  $("youtubeAdFiltersEnabled").addEventListener("change", (event) => setYoutubeAdFilters(event.currentTarget.checked));
  $("youtubeAdFiltersMirror").addEventListener("change", (event) => setYoutubeAdFilters(event.currentTarget.checked));

  $("youtubePreviewEnabled").addEventListener("change", async (event) => {
    state.youtubePreviewEnabled = event.currentTarget.checked;
    await storageSet({ [YOUTUBE_PREVIEW_KEY]: state.youtubePreviewEnabled });
    showToast(state.youtubePreviewEnabled ? "Viewer on" : "Viewer off");
  });

  const renderYoutube = () => {
    const prefs = state.youtubePrefs;
    $("youtubePreviewEnabled").checked = state.youtubePreviewEnabled;
    $("ytSpeed").value = String(Number.isFinite(prefs.speed) ? prefs.speed : 1);
    if (!$("ytSpeed").value) $("ytSpeed").value = "1";
    $("ytQuality").value = prefs.quality || "hd1080";
    $("ytCaptionSize").value = prefs.captionSize || "m";
    $("ytCaptionPos").value = prefs.captionPos || "bottom-center";
  };

  const saveYoutubePrefs = async (patch) => {
    const data = await storageGet([YOUTUBE_PREFS_KEY]);
    const current = data[YOUTUBE_PREFS_KEY] && typeof data[YOUTUBE_PREFS_KEY] === "object" ? data[YOUTUBE_PREFS_KEY] : {};
    state.youtubePrefs = { ...current, ...patch };
    await storageSet({ [YOUTUBE_PREFS_KEY]: state.youtubePrefs });
    showToast("Saved");
  };

  $("ytSpeed").addEventListener("change", (event) => saveYoutubePrefs({ speed: Number(event.currentTarget.value) }));
  $("ytQuality").addEventListener("change", (event) => saveYoutubePrefs({ quality: event.currentTarget.value }));
  $("ytCaptionSize").addEventListener("change", (event) => saveYoutubePrefs({ captionSize: event.currentTarget.value }));
  $("ytCaptionPos").addEventListener("change", (event) => saveYoutubePrefs({ captionPos: event.currentTarget.value, captionPoint: null }));
  $("ytResetPrefs").addEventListener("click", async () => {
    const data = await storageGet([YOUTUBE_PREFS_KEY]);
    const current = { ...(data[YOUTUBE_PREFS_KEY] || {}) };
    for (const key of ["speed", "quality", "captionSize", "captionPos", "captionPoint"]) delete current[key];
    state.youtubePrefs = current;
    await storageSet({ [YOUTUBE_PREFS_KEY]: current });
    renderYoutube();
    showToast("Playback defaults reset");
  });

  // ---------------------------------------------------------------- look & feel + data prefs

  const savePrefs = async (patch, message = "Saved") => {
    state.prefs = { ...state.prefs, ...patch };
    await storageSet({ [UI_PREFS_KEY]: state.prefs });
    renderPrefs();
    if (message) showToast(message);
  };

  const renderPrefs = () => {
    const prefs = state.prefs;
    for (const name of ["theme", "accent", "vanish", "miniStyle"]) {
      for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
        input.checked = input.value === prefs[name];
      }
    }
    $("prefCollapse").checked = prefs.collapse !== false;
    $("prefHints").checked = prefs.hints !== false;
    $("prefConfirmClear").checked = prefs.confirmClear !== false;
    $("prefAiNames").checked = prefs.aiNames !== false;
    $("prefLogActivity").checked = prefs.logActivity !== false;
    const accent = window.SimplVanish?.ACCENTS?.[prefs.accent] || "#38a3d1";
    $("vanishStage").style.setProperty("--demo-accent", accent);
  };

  for (const name of ["theme", "accent", "vanish", "miniStyle"]) {
    for (const input of document.querySelectorAll(`input[name="${name}"]`)) {
      input.addEventListener("change", () => {
        if (input.checked) {
          savePrefs({ [name]: input.value });
          if (name === "vanish" || name === "accent") playDemo();
        }
      });
    }
  }
  $("prefCollapse").addEventListener("change", (event) => savePrefs({ collapse: event.currentTarget.checked }));
  $("prefHints").addEventListener("change", (event) => savePrefs({ hints: event.currentTarget.checked }));
  $("prefConfirmClear").addEventListener("change", (event) => savePrefs({ confirmClear: event.currentTarget.checked }));
  $("prefAiNames").addEventListener("change", (event) => savePrefs({ aiNames: event.currentTarget.checked }));
  $("prefLogActivity").addEventListener("change", (event) => savePrefs({ logActivity: event.currentTarget.checked }));
  $("openShortcuts").addEventListener("click", () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }));

  // Vanish preview: the same effect the picker uses on real pages.
  const demoCards = () => [...document.querySelectorAll("#demoList [data-demo]")];
  const vanishReset = $("vanishReset");

  const vanishCard = (card) => {
    const run = window.SimplVanish?.play(card, {
      style: state.prefs.vanish,
      accent: state.prefs.accent,
      collapse: state.prefs.collapse !== false,
      keepHidden: true
    });
    if (!run) return;
    vanishReset.hidden = false;
  };

  const restoreDemo = () => {
    for (const card of demoCards()) {
      if (card.hasAttribute(window.SimplVanish?.HIDE_ATTR || "data-simpl-vanishing")) {
        card.removeAttribute(window.SimplVanish.HIDE_ATTR);
        card.animate(
          [{ opacity: 0, transform: "scale(.96)" }, { opacity: 1, transform: "none" }],
          { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" }
        );
      }
    }
    vanishReset.hidden = true;
  };

  const playDemo = () => {
    restoreDemo();
    const first = demoCards()[0];
    if (first) setTimeout(() => vanishCard(first), 300);
  };

  for (const card of demoCards()) {
    card.addEventListener("click", () => vanishCard(card));
  }
  vanishReset.addEventListener("click", restoreDemo);

  // ---------------------------------------------------------------- main render

  const render = () => {
    renderSites();
    renderDetail();
    renderActivity();
    renderOverview();
    renderAdBlock();
    renderYoutube();
  };

  addRule.addEventListener("click", async () => {
    const site = state.sites[state.selectedHost];
    if (!site) {
      return;
    }
    site.rules = Array.isArray(site.rules) ? site.rules : [];
    site.rules.push({
      id: randomId(),
      selector: "",
      enabled: true,
      createdAt: nowIso(),
      updatedAt: nowIso()
    });
    site.updatedAt = nowIso();
    await saveSites();
    const inputs = rulesList.querySelectorAll(".rule-selector");
    inputs[inputs.length - 1]?.focus();
  });

  showSelectors.addEventListener("change", () => {
    savePrefs({ showSelectors: showSelectors.checked }, "");
    render();
  });

  aiNameRules.addEventListener("click", async () => {
    const host = state.selectedHost;
    if (!host) {
      return;
    }
    aiNameRules.disabled = true;
    const before = aiNameRules.textContent;
    aiNameRules.textContent = "Naming…";
    try {
      const result = await chrome.runtime.sendMessage({ type: "SIMPL_AI_NAME_ELEMENTS", host });
      if (!result?.ok) {
        showToast(result?.error || "The AI couldn't name these.");
      } else {
        showToast(result.named ? `Renamed ${plural(result.named, "item")}` : "Nothing to rename (your own names are kept)");
      }
    } catch (error) {
      showToast(error?.message || "The AI couldn't name these.");
    } finally {
      aiNameRules.disabled = false;
      aiNameRules.textContent = before;
    }
  });

  const setAll = async (enabled) => {
    const site = state.sites[state.selectedHost];
    if (!site) {
      return;
    }
    for (const rule of site.rules || []) {
      rule.enabled = enabled;
      rule.updatedAt = nowIso();
    }
    site.updatedAt = nowIso();
    await saveSites();
    showToast(enabled ? "All turned on" : "All turned off");
  };

  enableAll.addEventListener("click", () => setAll(true));
  disableAll.addEventListener("click", () => setAll(false));

  armConfirm(removeSite, "Tap again to remove", async () => {
    if (!state.selectedHost) {
      return;
    }
    const removed = state.selectedHost;
    delete state.sites[removed];
    state.selectedHost = sortedSites()[0]?.host || "";
    await saveSites();
    showToast(`Removed ${removed}`);
  });

  clearLog.addEventListener("click", async () => {
    state.activity = state.selectedHost
      ? state.activity.filter((entry) => entry.host !== state.selectedHost)
      : [];
    await storageSet({ [LOG_KEY]: state.activity });
    render();
    showToast("Activity cleared");
  });

  armConfirm($("clearAllLog"), "Tap again to clear", async () => {
    state.activity = [];
    await storageSet({ [LOG_KEY]: [] });
    render();
    showToast("Activity log cleared");
  });

  armConfirm($("resetHidden"), "Tap again to show everything", async () => {
    state.sites = {};
    state.selectedHost = "";
    await saveSites();
    showToast("Everything is visible again");
  });

  // ---------------------------------------------------------------- backup

  const dataMessage = $("dataMessage");
  const showDataMessage = (text, kind) => {
    dataMessage.textContent = text;
    dataMessage.className = `result-line ${kind}`;
    dataMessage.hidden = false;
  };

  const AD_SETTING_KEYS = ["simpl_filter_lists", "simpl_paused_sites", "simpl_show_blocked_count"];
  exportData.addEventListener("click", async () => {
    state.adBlockBackup = await chrome.storage.local.get(AD_SETTING_KEYS);
    const blob = new Blob([
      JSON.stringify({
        simplBackup: 2,
        exportedAt: nowIso(),
        [STORE_KEY]: state.sites,
        [LOG_KEY]: state.activity,
        [YOUTUBE_PREVIEW_KEY]: state.youtubePreviewEnabled,
        [YOUTUBE_AD_FILTERS_KEY]: state.youtubeAdFiltersEnabled,
        [YOUTUBE_PREFS_KEY]: state.youtubePrefs,
        [UI_PREFS_KEY]: state.prefs,
        [STRICT_ADS_KEY]: state.adsEnabled,
        ...state.adBlockBackup
      }, null, 2)
    ], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `simpl-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast("Backup downloaded");
  });

  importData.addEventListener("change", async () => {
    const file = importData.files?.[0];
    if (!file) {
      return;
    }

    try {
      const data = JSON.parse(await file.text());
      if (!data || typeof data !== "object" || !(STORE_KEY in data)) {
        throw new Error("That file isn't a Simpl backup.");
      }
      const next = {
        [STORE_KEY]: data[STORE_KEY] && typeof data[STORE_KEY] === "object" ? data[STORE_KEY] : {},
        [LOG_KEY]: Array.isArray(data[LOG_KEY]) ? data[LOG_KEY] : [],
        [YOUTUBE_PREVIEW_KEY]: data[YOUTUBE_PREVIEW_KEY] === true,
        [YOUTUBE_AD_FILTERS_KEY]: data[YOUTUBE_AD_FILTERS_KEY] === true
      };
      if (data[YOUTUBE_PREFS_KEY] && typeof data[YOUTUBE_PREFS_KEY] === "object") {
        next[YOUTUBE_PREFS_KEY] = data[YOUTUBE_PREFS_KEY];
      }
      if (data[UI_PREFS_KEY] && typeof data[UI_PREFS_KEY] === "object") {
        next[UI_PREFS_KEY] = { ...UI_PREF_DEFAULTS, ...data[UI_PREFS_KEY] };
      }
      for (const key of AD_SETTING_KEYS) {
        if (data[key] !== undefined) {
          next[key] = data[key];
        }
      }
      await storageSet(next);
      if (typeof data[STRICT_ADS_KEY] === "boolean" && data[STRICT_ADS_KEY] !== state.adsEnabled) {
        // Goes through the background so the network rules switch too.
        await chrome.runtime.sendMessage({ type: "SIMPL_SET_ADBLOCK_ENABLED", enabled: data[STRICT_ADS_KEY] }).catch(() => {});
      }
      state.selectedHost = "";
      await load();
      const siteCount = Object.keys(next[STORE_KEY]).length;
      showDataMessage(`Imported ${plural(siteCount, "website")}.`, "ok");
      showToast("Backup imported");
    } catch (error) {
      showDataMessage(error instanceof SyntaxError ? "That file isn't valid JSON." : error.message, "bad");
    } finally {
      importData.value = "";
    }
  });

  siteSearch.addEventListener("input", renderSites);

  // ---------------------------------------------------------------- live updates

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes[AI_SETTINGS_KEY]) {
      load();
      return;
    }
    if (area !== "local") {
      return;
    }

    let touched = false;
    if (changes[STORE_KEY]) {
      state.sites = changes[STORE_KEY].newValue || {};
      if (state.selectedHost && !state.sites[state.selectedHost]) {
        state.selectedHost = sortedSites()[0]?.host || "";
      }
      touched = true;
    }
    if (changes[LOG_KEY]) {
      state.activity = Array.isArray(changes[LOG_KEY].newValue) ? changes[LOG_KEY].newValue : [];
      touched = true;
    }
    if (["simpl_filter_lists", "simpl_paused_sites", "simpl_show_blocked_count", "simpl_filter_status"].some((key) => changes[key])) {
      loadFilterMeta();
    }
    if (changes[STRICT_ADS_KEY]) {
      state.adsEnabled = changes[STRICT_ADS_KEY].newValue !== false;
      touched = true;
    }
    if (changes[YOUTUBE_PREVIEW_KEY]) {
      state.youtubePreviewEnabled = changes[YOUTUBE_PREVIEW_KEY].newValue === true;
      touched = true;
    }
    if (changes[YOUTUBE_AD_FILTERS_KEY]) {
      state.youtubeAdFiltersEnabled = changes[YOUTUBE_AD_FILTERS_KEY].newValue === true;
      touched = true;
    }
    if (changes[YOUTUBE_PREFS_KEY]) {
      state.youtubePrefs = changes[YOUTUBE_PREFS_KEY].newValue || {};
      touched = true;
    }
    if (changes[UI_PREFS_KEY]) {
      state.prefs = { ...UI_PREF_DEFAULTS, ...(changes[UI_PREFS_KEY].newValue || {}) };
      renderPrefs();
    }
    if (changes[AI_PRESETS_KEY]) {
      state.presetCount = countPresets(changes[AI_PRESETS_KEY].newValue);
      touched = true;
    }
    if (changes[AI_PROVIDERS_KEY]) {
      load();
      return;
    }
    if (touched) {
      render();
    }
  });

  const version = chrome.runtime.getManifest().version;
  $("brandVersion").textContent = `Version ${version}`;
  $("aboutVersion").textContent = `v${version}`;

  document.addEventListener("simpl-options-route", () => {
    renderOverview();
    document.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  load();
})();
