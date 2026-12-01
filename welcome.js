// First-run tour, opened once when Simpl is installed.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const PREFS_KEY = "simpl_ui_prefs";

  // Real shortcuts, in case the user changed them.
  chrome.commands?.getAll?.().then((commands) => {
    const key = (name) => commands.find((c) => c.name === name)?.shortcut;
    if (key("toggle-picker")) $("pickerKey").textContent = key("toggle-picker");
    if (key("open-ai-panel")) $("aiKey").textContent = key("open-ai-panel");
  }).catch(() => {});

  // Try-it area: the same hide animation the user will see on real pages.
  let prefs = {};
  chrome.storage.local.get(PREFS_KEY).then((data) => { prefs = data[PREFS_KEY] || {}; }).catch(() => {});
  const cards = [...document.querySelectorAll("[data-demo]")];
  const hide = (card) => {
    const run = window.SimplVanish?.play(card, {
      style: prefs.vanish || "smooth",
      accent: prefs.accent || "blue",
      collapse: prefs.collapse !== false,
      keepHidden: true
    });
    if (!run) card.hidden = true;
    $("demoReset").hidden = false;
  };
  for (const card of cards) card.addEventListener("click", () => hide(card));
  $("demoReset").addEventListener("click", () => {
    for (const card of cards) {
      window.SimplVanish?.restore?.(card);
      card.hidden = false;
      card.removeAttribute(window.SimplVanish?.HIDE_ATTR || "data-simpl-vanishing");
      card.style.cssText = "";
    }
    $("demoReset").hidden = true;
  });

  // Optional filter lists.
  const toggles = [...document.querySelectorAll("[data-list]")];
  const names = { cookies: "Cookie banners", annoyances: "Annoyances" };
  const render = (status) => {
    for (const input of toggles) {
      const list = status?.lists?.find((item) => item.id === input.dataset.list);
      if (list) input.checked = Boolean(list.enabled);
    }
  };
  chrome.runtime.sendMessage({ type: "SIMPL_GET_ADBLOCK_STATUS" }).then(render).catch(() => {});
  for (const input of toggles) {
    input.addEventListener("change", async () => {
      input.disabled = true;
      try {
        render(await chrome.runtime.sendMessage({ type: "SIMPL_SET_FILTER_LIST", id: input.dataset.list, enabled: input.checked }));
        $("listStatus").textContent = `${names[input.dataset.list]} ${input.checked ? "on" : "off"}. You can change this any time in Settings → Ad blocking.`;
      } catch {
        input.checked = !input.checked;
      } finally {
        input.disabled = false;
      }
    });
  }

  $("done").addEventListener("click", () => {
    chrome.tabs?.getCurrent?.((tab) => (tab?.id ? chrome.tabs.remove(tab.id) : window.close()));
  });
})();
