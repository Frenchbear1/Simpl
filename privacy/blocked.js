// The page Focus mode shows instead of a blocked site.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const original = decodeURIComponent(location.hash.slice(1) || "");
  let host = "";
  try {
    host = new URL(original).hostname.replace(/^www\./, "");
  } catch {}
  if (host) {
    $("site").textContent = host;
    document.title = `${host} is blocked – Focus time`;
  }
  const QUOTES = [
    "Small steps every day add up.",
    "The best time to focus is now.",
    "Do the hard thing first.",
    "One thing at a time.",
    "You'll be glad you stayed on task."
  ];
  $("quote").textContent = QUOTES[new Date().getDate() % QUOTES.length];
  const say = (text) => {
    $("msg").textContent = text;
    $("msg").hidden = !text;
  };
  const fmt = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
  };
  let state = null;
  const refresh = async () => {
    state = await chrome.runtime.sendMessage({ type: "SIMPL_FOCUS_GET" }).catch(() => null);
    if (!state?.ok) return;
    if (!state.active && original) {
      // Focus is over (or on a break): go to the page.
      location.replace(original);
      return;
    }
    tick();
  };
  const tick = () => {
    if (!state) return;
    const until = state.manual ? state.focus.until : 0;
    $("left").hidden = !until;
    if (until) {
      const ms = until - Date.now();
      $("left").textContent = `${fmt(ms)} left`;
      if (ms <= 0) refresh();
    }
  };
  setInterval(tick, 1000);
  setInterval(refresh, 30000);
  $("back").addEventListener("click", () => {
    if (history.length > 1) history.back();
    else chrome.tabs.getCurrent((t) => t && chrome.tabs.remove(t.id));
  });
  $("break").addEventListener("click", async () => {
    const res = await chrome.runtime.sendMessage({ type: "SIMPL_FOCUS_BREAK", minutes: 5 }).catch(() => null);
    if (!res?.ok) {
      say(res?.error || "Couldn't start a break.");
      return;
    }
    location.replace(original || "about:blank");
  });
  $("settings").addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("options.html#focus") }));
  refresh();
})();
