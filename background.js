// AI website modification lives in its own files; see AI_FEATURES.md.
importScripts("ai-shared.js", "ai-providers.js", "ai-crypto.js", "ai-background.js");
// Ad blocking (filter lists, scriptlets, cosmetic filters) lives in adblock-background.js.
importScripts("adblock-background.js");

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

    return self.SimplAdblock.handleMessage(message, sender);
  };

  chrome.commands.onCommand.addListener(async (command) => {
    if (command !== "toggle-picker") {
      return;
    }

    const tab = await getActiveTab();
    await sendMessage(tab, "DH_TOGGLE_PICKER");
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (typeof message?.type === "string" && message.type.startsWith("SIMPL_AI_")) {
      return false; // answered by ai-background.js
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
