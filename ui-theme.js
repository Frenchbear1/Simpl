// Applies the theme picked in Settings → Appearance to Simpl's own pages.
(() => {
  "use strict";
  const KEY = "simpl_ui_prefs";
  const CACHE = "simpl-theme";
  const apply = (theme) => {
    const value = theme === "light" || theme === "dark" ? theme : "";
    if (value) {
      document.documentElement.dataset.theme = value;
    } else {
      delete document.documentElement.dataset.theme;
    }
    try {
      localStorage.setItem(CACHE, value);
    } catch {
      // Storage can be unavailable; the async read below still applies it.
    }
  };
  try {
    apply(localStorage.getItem(CACHE) || "");
  } catch {
    // Fall through to the storage read.
  }
  try {
    chrome.storage.local.get(KEY).then((data) => apply(data?.[KEY]?.theme)).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[KEY]) apply(changes[KEY].newValue?.theme);
    });
  } catch {
    // Not running as an extension page.
  }
})();
