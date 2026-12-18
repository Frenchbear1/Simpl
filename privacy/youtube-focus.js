// YouTube distraction hider: hides Shorts, recommendations and comments when the user
// turns them on in Settings → Focus (always, or only during focus time).
// Runs at document_start in YouTube's pages; only adds classes and one stylesheet.
(() => {
  "use strict";
  if (window.__simplYtFocus) return;
  window.__simplYtFocus = true;
  const KEY = "simpl_focus";
  const CSS = `
    html.simpl-no-shorts ytd-reel-shelf-renderer,
    html.simpl-no-shorts ytd-rich-shelf-renderer[is-shorts],
    html.simpl-no-shorts ytd-rich-section-renderer:has(ytd-rich-shelf-renderer[is-shorts]),
    html.simpl-no-shorts ytd-rich-item-renderer:has(a[href^="/shorts/"]),
    html.simpl-no-shorts ytd-video-renderer:has(a[href^="/shorts/"]),
    html.simpl-no-shorts ytd-grid-video-renderer:has(a[href^="/shorts/"]),
    html.simpl-no-shorts grid-shelf-view-model:has(a[href^="/shorts/"]),
    html.simpl-no-shorts ytm-shorts-lockup-view-model,
    html.simpl-no-shorts ytm-shorts-lockup-view-model-v2,
    html.simpl-no-shorts ytd-guide-entry-renderer:has(a[title="Shorts"]),
    html.simpl-no-shorts ytd-mini-guide-entry-renderer[aria-label="Shorts"],
    html.simpl-no-shorts yt-chip-cloud-chip-renderer:has(yt-formatted-string[title="Shorts"]),
    html.simpl-no-shorts yt-tab-shape[tab-title="Shorts"],
    html.simpl-no-shorts ytm-pivot-bar-item-renderer:has(.pivot-shorts),
    html.simpl-no-recs ytd-browse[page-subtype="home"] #contents.ytd-rich-grid-renderer,
    html.simpl-no-recs ytd-browse[page-subtype="home"] ytd-rich-grid-renderer,
    html.simpl-no-recs ytd-watch-flexy #secondary #related,
    html.simpl-no-recs ytd-watch-flexy #related,
    html.simpl-no-recs ytd-watch-next-secondary-results-renderer,
    html.simpl-no-recs .ytp-endscreen-content,
    html.simpl-no-recs .ytp-ce-element,
    html.simpl-no-recs .ytp-fullscreen-grid,
    html.simpl-no-recs .ytp-autonav-endscreen-countdown-overlay,
    html.simpl-no-comments ytd-comments#comments,
    html.simpl-no-comments ytd-item-section-renderer#sections[section-identifier="comment-item-section"],
    html.simpl-no-comments ytm-comments-entry-point-header-renderer
    { display: none !important; }
    html.simpl-no-recs ytd-browse[page-subtype="home"] ytd-two-column-browse-results-renderer::before {
      content: "Recommendations are hidden by Simpl Focus. Search for what you came for.";
      display: block; margin: 48px auto; max-width: 520px; text-align: center; color: var(--yt-spec-text-secondary, #606060);
      font: 500 15px/1.5 Roboto, Arial, sans-serif;
    }
  `;
  let state = { shorts: false, recs: false, comments: false };
  const apply = () => {
    const root = document.documentElement;
    if (!root) return;
    root.classList.toggle("simpl-no-shorts", state.shorts);
    root.classList.toggle("simpl-no-recs", state.recs);
    root.classList.toggle("simpl-no-comments", state.comments);
    if ((state.shorts || state.recs || state.comments) && !document.getElementById("simpl-yt-focus-css")) {
      const style = document.createElement("style");
      style.id = "simpl-yt-focus-css";
      style.textContent = CSS;
      (document.head || root).append(style);
    }
    // A Shorts link opens as a normal video instead.
    if (state.shorts) {
      const m = /^\/shorts\/([\w-]{6,})/.exec(location.pathname);
      if (m) location.replace(`/watch?v=${m[1]}`);
    }
  };
  const load = async () => {
    try {
      const data = await chrome.storage.local.get([KEY, "simpl_focus_live"]);
      const f = data[KEY] || {};
      const focusTime = Boolean(data.simpl_focus_live?.focusTime);
      const on = !f.ytOnlyFocus || focusTime;
      state = { shorts: on && Boolean(f.ytShorts), recs: on && Boolean(f.ytRecs), comments: on && Boolean(f.ytComments) };
      apply();
    } catch {
      // Extension was updated; the page keeps the last state.
    }
  };
  load();
  chrome.storage.onChanged.addListener((changes) => {
    if (changes[KEY] || changes.simpl_focus_live) load();
  });
  // YouTube changes pages without loading.
  window.addEventListener("yt-navigate-finish", apply);
  document.addEventListener("DOMContentLoaded", apply);
})();
