// AI website modification lives in its own files; see AI_FEATURES.md.
importScripts("ai-shared.js", "ai-providers.js", "ai-crypto.js", "ai-background.js");
// Ad blocking (filter lists, scriptlets, cosmetic filters) lives in adblock-background.js.
importScripts("adblock-background.js");
// Hidden elements follow the user's Chrome profile through Chrome Sync.
importScripts("sites-sync.js");
// Tools (Links to PDF, Flows, ruler, screenshots, transcripts…) live in toolkit/.
importScripts("toolkit/catalog.js", "toolkit/tools-background.js");
// Cookie banner auto-reject, privacy report, Focus mode and tab suspending live in privacy/.
importScripts("privacy/privacy-background.js");

(() => {
  "use strict";

  const editableUrl = (url = "") => /^https?:/.test(url);

  const getActiveTab = async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs[0];
  };

  const injectContent = async (tabId) => {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        window.dispatchEvent(new CustomEvent("simpl-extension-reinject"));
      }
    });

    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ["content.css"]
    });

    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["cosmetic.js", "vanish-fx.js", "element-names.js", "content.js", "youtube-preview.js", "ai-shared.js", "ai-content.js"]
    });
  };

  const sendMessage = async (tab, type) => {
    if (!tab?.id || !editableUrl(tab.url)) {
      return;
    }

    try {
      await chrome.tabs.sendMessage(tab.id, { type });
    } catch {
      await injectContent(tab.id);
      await chrome.tabs.sendMessage(tab.id, { type });
    }
  };

  const setHistoryGuard = async (tabId, enabled) => {
    await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      args: [Boolean(enabled), Date.now() + 30 * 60 * 1000],
      func: (nextEnabled, expiresAt) => {
        const key = "__DH_HISTORY_GUARD__";

        if (!window[key]) {
          const nativePushState = window.history.pushState;
          Object.defineProperty(window, key, {
            configurable: false,
            enumerable: false,
            value: {
              enabled: false,
              expiresAt: 0,
              nativePushState
            }
          });

          window.history.pushState = function (...args) {
            const guard = window[key];
            if (guard?.enabled && Date.now() < guard.expiresAt) {
              return undefined;
            }

            return guard.nativePushState.apply(this, args);
          };
        }

        window[key].enabled = nextEnabled;
        window[key].expiresAt = nextEnabled ? expiresAt : 0;
      }
    });
  };

  const handleRuntimeMessage = async (message, sender) => {
    if (message?.type === "DH_SET_HISTORY_GUARD") {
      const tabId = sender.tab?.id;
      if (!tabId) {
        return { ok: false };
      }
      await setHistoryGuard(tabId, message.enabled);
      return { ok: true };
    }

    if (message?.type?.startsWith?.("SIMPL_SITES_SYNC_")) {
      return self.SimplSitesSync.handleMessage(message, sender);
    }

    return self.SimplAdblock.handleMessage(message, sender);
  };

  chrome.commands.onCommand.addListener(async (command) => {
    if (command !== "toggle-picker") {
      return;
    }

    const tab = await getActiveTab();
    await sendMessage(tab, "DH_TOGGLE_PICKER");
  });

  // ------------------------------------------------------------ right-click menu

  const MENU_CONTEXTS = ["page", "frame", "link", "image", "video", "audio", "selection", "editable"];
  const MENU_PATTERNS = ["http://*/*", "https://*/*"];

  const createContextMenus = () => {
    if (!chrome.contextMenus) return;
    chrome.contextMenus.removeAll(() => {
      void chrome.runtime.lastError;
      const items = [
        { id: "simpl-hide", title: "Hide this element" },
        { id: "simpl-minimize", title: "Minimize this element" },
        { id: "simpl-sep", type: "separator" },
        { id: "simpl-ai", title: "Change this with AI…" },
        { id: "simpl-sep2", type: "separator" },
        { id: "simpl-tools", title: "Tools" }
      ];
      for (const item of items) {
        chrome.contextMenus.create({ ...item, contexts: MENU_CONTEXTS, documentUrlPatterns: MENU_PATTERNS }, () => void chrome.runtime.lastError);
      }
      for (const id of ["ruler", "shot", "color", "fonts", "pdf", "markdown", "reader", "inspect", "blueprint", "video", "qr"]) {
        const tool = self.SimplToolCatalog?.byId[id];
        if (!tool) continue;
        chrome.contextMenus.create({ id: `simpl-tool-${id}`, parentId: "simpl-tools", title: tool.name, contexts: MENU_CONTEXTS, documentUrlPatterns: MENU_PATTERNS }, () => void chrome.runtime.lastError);
      }
      chrome.contextMenus.create({ id: "simpl-tool-transcript", parentId: "simpl-tools", title: "YouTube transcript", contexts: MENU_CONTEXTS, documentUrlPatterns: ["https://*.youtube.com/*"] }, () => void chrome.runtime.lastError);
    });
  };

  // The content script may not be in tabs opened before Simpl was installed or updated.
  const sendToTop = async (tabId, message) => {
    try {
      return await chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
    } catch {
      await injectContent(tabId);
      return null; // the new script missed the right-click, so it can't know the element
    }
  };

  chrome.contextMenus?.onClicked.addListener((info, tab) => {
    if (!tab?.id || !editableUrl(tab.url)) return;
    if (typeof info.menuItemId === "string" && info.menuItemId.startsWith("simpl-tool-")) {
      self.SimplToolsBackground?.runTool(info.menuItemId.slice("simpl-tool-".length), tab).catch(() => {});
      return;
    }
    if (info.menuItemId === "simpl-ai") {
      // sidePanel.open must run inside the click's user gesture, before any await.
      chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
      (async () => {
        const described = await sendToTop(tab.id, { type: "DH_CONTEXT_DESCRIBE" });
        await chrome.storage.session.set({
          simpl_ai_panel_focus: {
            presetId: "",
            at: Date.now(),
            tabId: tab.id,
            element: described?.ok ? { selector: described.selector, label: described.label } : null
          }
        });
      })().catch(() => {});
      return;
    }
    if (info.menuItemId === "simpl-hide" || info.menuItemId === "simpl-minimize") {
      sendToTop(tab.id, { type: "DH_CONTEXT_HIDE", mode: info.menuItemId === "simpl-minimize" ? "minimize" : "hide" }).catch(() => {});
    }
  });

  chrome.runtime.onInstalled.addListener((details) => {
    createContextMenus();
    // First install only: show the short welcome tour. Updates stay quiet.
    if (details?.reason === "install") {
      chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") }).catch(() => {});
    }
  });
  chrome.runtime.onStartup.addListener(createContextMenus);

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (typeof message?.type === "string" && message.type.startsWith("SIMPL_AI_")) {
      return false; // answered by ai-background.js
    }
    if (typeof message?.type === "string" && (message.type.startsWith("SIMPL_TOOL_") || message.type.startsWith("SIMPL_FLOW_"))) {
      return false; // answered by toolkit/tools-background.js
    }
    if (typeof message?.type === "string" && /^SIMPL_(PRIVACY|FOCUS|TABS)_/.test(message.type)) {
      return false; // answered by privacy/privacy-background.js
    }
    handleRuntimeMessage(message, sender)
      .then((response) => {
        sendResponse(response || { ok: false });
      })
      .catch((error) => {
        sendResponse({ ok: false, error: error?.message || String(error) });
      });
    return true;
  });
})();
