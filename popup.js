(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const siteHost = $("siteHost");
  const togglePicker = $("togglePicker");
  const pickLabel = $("pickLabel");
  const pickHint = $("pickHint");
  const pickShortcut = $("pickShortcut");
  const countNum = $("countNum");
  const countLabel = $("countLabel");
  const undoLast = $("undoLast");
  const clearSite = $("clearSite");
  const clearLabel = $("clearLabel");
  const adToggle = $("adToggle");
  const adStatus = $("adStatus");
  const youtubeSection = $("youtubeSection");
  const youtubePreview = $("youtubePreview");
  const youtubeAdFilters = $("youtubeAdFilters");
  const message = $("message");
  const openAi = $("openAi");
  const openAiLabel = $("openAiLabel");
  const openAiHint = $("openAiHint");

  const YOUTUBE_PREVIEW_KEY = "simpl_youtube_preview_player_enabled";
  const YOUTUBE_AD_FILTERS_KEY = "simpl_youtube_ad_filters_enabled";
  const UI_PREFS_KEY = "simpl_ui_prefs";

  let prefs = { confirmClear: true };
  let lastCount = null;
  let clearArmedTimer = 0;
  let tabHost = "";
  let isWebTab = false;

  const showMessage = (text) => {
    message.textContent = text || "";
    message.hidden = !text;
  };

  const getActiveTab = async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs[0];
  };

  const sendToActiveTab = async (type) => {
    const tab = await getActiveTab();
    if (!tab?.id || !/^https?:/.test(tab.url || "")) {
      throw new Error("Open a normal website tab first.");
    }

    try {
      return await chrome.tabs.sendMessage(tab.id, { type });
    } catch {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          window.dispatchEvent(new CustomEvent("simpl-extension-reinject"));
        }
      });

      await chrome.scripting.insertCSS({
        target: { tabId: tab.id },
        files: ["content.css"]
      });

      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["cosmetic.js", "vanish-fx.js", "element-names.js", "content.js", "youtube-preview.js", "ai-shared.js", "ai-content.js"]
      });

      return chrome.tabs.sendMessage(tab.id, { type });
    }
  };

  const sendRuntimeMessage = (type, payload = {}) =>
    chrome.runtime.sendMessage({ type, ...payload });

  // ---------------------------------------------------------------- status

  const renderStatus = (hideData) => {
    const count = Number(hideData?.rulesCount || 0);
    countNum.textContent = String(count);
    countLabel.textContent = `hidden on ${hideData?.host ? hideData.host.replace(/^www\./, "") : "this site"}`;
    if (lastCount !== null && count !== lastCount) {
      countNum.classList.remove("bump");
      void countNum.offsetWidth;
      countNum.classList.add("bump");
    }
    lastCount = count;

    const active = Boolean(hideData?.active);
    togglePicker.classList.toggle("active", active);
    pickLabel.textContent = active ? "Done hiding" : "Hide elements";
    pickHint.textContent = active
      ? "Picker is on. Press to turn it off"
      : "Click anything on the page to hide it";
    undoLast.disabled = Number(hideData?.undoCount || 0) === 0;
    clearSite.disabled = count === 0;
  };

  const disablePageActions = (text) => {
    siteHost.textContent = text;
    togglePicker.disabled = true;
    undoLast.disabled = true;
    clearSite.disabled = true;
    countNum.textContent = "–";
    countLabel.textContent = "nothing to hide here";
    openAiHint.textContent = "Open a website to use AI Modify";
  };

  const refresh = async () => {
    try {
      renderStatus(await sendToActiveTab("DH_GET_STATUS"));
    } catch (error) {
      disablePageActions(isWebTab ? "This page can't be changed" : "Simpl works on regular websites");
      if (isWebTab) showMessage(error.message || "This page cannot be edited.");
    }
  };

  // ---------------------------------------------------------------- picker

  togglePicker.addEventListener("click", async () => {
    try {
      await sendToActiveTab("DH_TOGGLE_PICKER");
      window.close();
    } catch (error) {
      showMessage(error.message);
    }
  });

  undoLast.addEventListener("click", async () => {
    try {
      renderStatus(await sendToActiveTab("DH_UNDO_LAST"));
    } catch (error) {
      showMessage(error.message);
    }
  });

  const disarmClear = () => {
    clearTimeout(clearArmedTimer);
    clearSite.classList.remove("confirm");
    clearLabel.textContent = "Reset";
  };

  clearSite.addEventListener("click", async () => {
    if (prefs.confirmClear !== false && !clearSite.classList.contains("confirm")) {
      clearSite.classList.add("confirm");
      clearLabel.textContent = "Tap again";
      clearArmedTimer = setTimeout(disarmClear, 3000);
      return;
    }
    disarmClear();
    try {
      renderStatus(await sendToActiveTab("DH_CLEAR_SITE_RULES"));
    } catch (error) {
      showMessage(error.message);
    }
  });

  // ---------------------------------------------------------------- ad blocking

  const siteCard = document.getElementById("siteCard");
  const siteToggle = document.getElementById("siteToggle");
  const siteLabel = document.getElementById("siteLabel");
  const siteStatus = document.getElementById("siteStatus");
  let pauseHost = "";
  let blockedOnPage = null;

  const renderAdBlockStatus = (data) => {
    const enabled = data?.enabled !== false;
    adToggle.checked = enabled;
    adToggle.closest(".card").classList.toggle("off", !enabled);
    const activeLists = (data?.lists || []).filter((list) => list.active).length;
    adStatus.textContent = enabled
      ? (activeLists ? `Blocking with ${activeLists} filter list${activeLists === 1 ? "" : "s"}` : "Blocking ads and trackers")
      : "Paused on all websites";

    siteCard.hidden = !pauseHost || !enabled;
    if (pauseHost) {
      const paused = data?.sitePaused === true;
      siteToggle.checked = !paused;
      siteCard.classList.toggle("off", paused);
      siteLabel.textContent = pauseHost;
      siteStatus.textContent = paused
        ? "Paused here: nothing is blocked"
        : blockedOnPage
          ? `${blockedOnPage} request${blockedOnPage === 1 ? "" : "s"} blocked on this page`
          : "Filters on for this site";
    }
  };

  const refreshAdBlockStatus = async () => {
    try {
      const tab = await getActiveTab().catch(() => null);
      pauseHost = "";
      if (tab?.url && /^https?:/.test(tab.url)) {
        pauseHost = new URL(tab.url).hostname.replace(/^www\./, "");
        try {
          const matched = await chrome.declarativeNetRequest.getMatchedRules({ tabId: tab.id });
          blockedOnPage = matched.rulesMatchedInfo.length;
        } catch {
          blockedOnPage = null;
        }
      }
      renderAdBlockStatus(await sendRuntimeMessage("SIMPL_GET_ADBLOCK_STATUS", { host: pauseHost }));
    } catch {
      renderAdBlockStatus({ enabled: true });
    }
  };

  siteToggle.addEventListener("change", async () => {
    const wanted = siteToggle.checked;
    siteToggle.disabled = true;
    try {
      const result = await sendRuntimeMessage("SIMPL_SET_SITE_PAUSED", { host: pauseHost, paused: !wanted });
      if (!result?.ok) {
        throw new Error(result?.error || "Could not change this site.");
      }
      renderAdBlockStatus(result);
      const tab = await getActiveTab().catch(() => null);
      if (tab?.id) {
        chrome.tabs.reload(tab.id);
      }
    } catch (error) {
      siteToggle.checked = !wanted;
      showMessage(error.message || "Could not change this site.");
    } finally {
      siteToggle.disabled = false;
    }
  });

  adToggle.addEventListener("change", async () => {
    const wanted = adToggle.checked;
    adToggle.disabled = true;
    try {
      const result = await sendRuntimeMessage("SIMPL_SET_ADBLOCK_ENABLED", { enabled: wanted });
      if (!result?.ok) {
        throw new Error(result?.error || "Ad filters could not be changed.");
      }
      renderAdBlockStatus(result);
    } catch (error) {
      adToggle.checked = !wanted;
      showMessage(error.message || "Ad filters could not be changed.");
    } finally {
      adToggle.disabled = false;
    }
  });

  // ---------------------------------------------------------------- YouTube

  const refreshYoutubeSettings = async () => {
    const data = await chrome.storage.local.get([YOUTUBE_PREVIEW_KEY, YOUTUBE_AD_FILTERS_KEY]);
    youtubePreview.checked = data[YOUTUBE_PREVIEW_KEY] === true;
    youtubeAdFilters.checked = data[YOUTUBE_AD_FILTERS_KEY] === true;
  };

  youtubePreview.addEventListener("change", () => {
    chrome.storage.local.set({ [YOUTUBE_PREVIEW_KEY]: youtubePreview.checked });
  });

  youtubeAdFilters.addEventListener("change", () => {
    chrome.storage.local.set({ [YOUTUBE_AD_FILTERS_KEY]: youtubeAdFilters.checked });
  });

  // ---------------------------------------------------------------- AI

  // sidePanel.open must run inside the click, so the window id is looked up
  // ahead of time.
  let currentWindowId = null;
  chrome.windows.getCurrent().then((win) => {
    currentWindowId = win.id;
  }).catch(() => {});

  openAi.addEventListener("click", () => {
    const opening = currentWindowId !== null && chrome.sidePanel?.open
      ? chrome.sidePanel.open({ windowId: currentWindowId })
      : Promise.reject(new Error("Side panel unavailable"));
    opening
      .then(() => window.close())
      .catch(() => {
        chrome.tabs.create({ url: chrome.runtime.getURL("options.html#ai") });
      });
  });

  const refreshAiLabel = async () => {
    if (!tabHost) {
      return;
    }
    const data = await chrome.storage.local.get("simpl_ai_presets");
    const presets = Object.values(data.simpl_ai_presets || {})
      .filter((preset) => preset && !preset.deleted && preset.enabled !== false);
    const host = tabHost.replace(/^www\./, "").toLowerCase();
    const count = presets.filter((preset) => {
      const wanted = String(preset.scope?.host || "");
      return wanted && (host === wanted || (preset.scope.includeSubdomains !== false && host.endsWith(`.${wanted}`)));
    }).length;
    openAiLabel.textContent = "AI Modify";
    if (count) {
      openAiHint.textContent = `${count} saved preset${count === 1 ? "" : "s"} on this site`;
    }
  };

  // ---------------------------------------------------------------- footer

  $("openOptions").addEventListener("click", () => chrome.runtime.openOptionsPage());
  $("manageSites").addEventListener("click", () => {
    chrome.tabs.create({ url: chrome.runtime.getURL("options.html#hidden") });
    window.close();
  });
  $("openShortcuts").addEventListener("click", () => {
    chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
    window.close();
  });
  $("version").textContent = `v${chrome.runtime.getManifest().version}`;

  chrome.commands?.getAll?.().then((commands) => {
    const shortcut = commands.find((command) => command.name === "toggle-picker")?.shortcut;
    if (shortcut) {
      pickShortcut.textContent = shortcut;
      pickShortcut.hidden = false;
    }
  }).catch(() => {});

  // ---------------------------------------------------------------- start

  const start = async () => {
    const [tab, stored] = await Promise.all([
      getActiveTab().catch(() => null),
      chrome.storage.local.get(UI_PREFS_KEY).catch(() => ({}))
    ]);
    prefs = { ...prefs, ...(stored?.[UI_PREFS_KEY] || {}) };

    try {
      const url = new URL(tab?.url || "");
      isWebTab = /^https?:$/.test(url.protocol);
      tabHost = isWebTab ? url.hostname : "";
    } catch {
      isWebTab = false;
    }

    // The YouTube section only exists on YouTube.
    youtubeSection.hidden = !/(^|\.)youtube\.com$/i.test(tabHost);
    siteHost.textContent = tabHost ? tabHost.replace(/^www\./, "") : "Simpl works on regular websites";
    openAi.disabled = !isWebTab;

    refreshAdBlockStatus();
    refreshAiLabel().catch(() => {});
    if (!youtubeSection.hidden) refreshYoutubeSettings().catch(() => {});

    if (isWebTab) {
      await refresh();
    } else {
      disablePageActions("Simpl works on regular websites");
    }
  };

  start();
})();
