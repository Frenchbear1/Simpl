// Settings → Ad blocking (cookie banners, privacy report) and Settings → Focus.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  if (!$("cookieReject") || !$("focusSites")) return;
  const PREFS_KEY = "simpl_privacy_prefs";
  const toastEl = $("toast");
  let toastTimer = 0;
  const toast = (text) => {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 1800);
  };
  const send = (message) => chrome.runtime.sendMessage(message).catch(() => null);

  // ------------------------------------------------------------ cookie banners
  const getPrefs = async () => ({ cookieReject: true, cookieHideFallback: true, cookieAllowSites: [], ...((await chrome.storage.local.get(PREFS_KEY))[PREFS_KEY] || {}) });
  const savePrefs = async (patch) => chrome.storage.local.set({ [PREFS_KEY]: { ...(await getPrefs()), ...patch } });
  const loadCookie = async () => {
    const p = await getPrefs();
    $("cookieReject").checked = p.cookieReject !== false;
    $("cookieHide").checked = p.cookieHideFallback !== false;
    $("cookieHide").disabled = !$("cookieReject").checked;
    if (document.activeElement !== $("cookieAllow")) $("cookieAllow").value = (p.cookieAllowSites || []).join("\n");
  };
  $("cookieReject").addEventListener("change", async () => {
    await savePrefs({ cookieReject: $("cookieReject").checked });
    $("cookieHide").disabled = !$("cookieReject").checked;
    toast($("cookieReject").checked ? "Cookie banners will be rejected" : "Cookie banners left alone");
  });
  $("cookieHide").addEventListener("change", () => savePrefs({ cookieHideFallback: $("cookieHide").checked }));
  $("cookieAllow").addEventListener("change", async () => {
    const sites = [...new Set($("cookieAllow").value.split(/[\s,]+/).map((s) => s.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "")).filter(Boolean))];
    await savePrefs({ cookieAllowSites: sites });
    $("cookieAllow").value = sites.join("\n");
    toast("Saved");
  });
  const loadSummary = async () => {
    const report = (await chrome.storage.local.get("simpl_privacy_report")).simpl_privacy_report;
    const sites = Object.values(report?.sites || {});
    if (!sites.length) return;
    const blocked = sites.reduce((n, s) => n + (s.total || 0), 0);
    const banners = sites.reduce((n, s) => n + (s.consent || 0) + (s.hidden || 0), 0);
    $("privacySummary").textContent = `${blocked.toLocaleString()} requests blocked and ${banners.toLocaleString()} cookie banner${banners === 1 ? "" : "s"} refused on ${sites.length.toLocaleString()} site${sites.length === 1 ? "" : "s"}.`;
  };

  // ------------------------------------------------------------ focus
  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const ORDER = [1, 2, 3, 4, 5, 6, 0];
  const SUGGEST = ["youtube.com", "reddit.com", "x.com", "facebook.com", "instagram.com", "tiktok.com", "netflix.com", "twitch.tv", "news.ycombinator.com"];
  let state = null;
  let ticker = 0;

  const fmtLeft = (ms) => {
    const m = Math.max(0, Math.round(ms / 60000));
    return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
  };
  const renderFocus = () => {
    if (!state?.focus) return;
    const f = state.focus;
    const hero = $("focusHero");
    hero.classList.toggle("on", state.active);
    $("focusBadge").hidden = !state.active;
    if (state.onBreak) {
      $("focusTitle").textContent = "On a short break";
      $("focusText").textContent = `Blocking comes back in ${fmtLeft(f.breakUntil - Date.now())}.`;
    } else if (state.manual) {
      $("focusTitle").textContent = "Focus is on";
      $("focusText").textContent = `${fmtLeft(f.until - Date.now())} left. ${f.sites.length} site${f.sites.length === 1 ? "" : "s"} blocked.`;
    } else if (state.scheduled) {
      $("focusTitle").textContent = "Focus is on (schedule)";
      $("focusText").textContent = `Until ${f.schedule.end}. ${f.sites.length} site${f.sites.length === 1 ? "" : "s"} blocked.`;
    } else {
      $("focusTitle").textContent = "Focus is off";
      $("focusText").textContent = f.sites.length ? "Start a focus session, or set a schedule below." : "Add the sites you want blocked, then start a focus session.";
    }
    $("focusStop").hidden = !state.manual;
    $("focusStart").textContent = state.manual ? "Restart" : "Start focus";
    $("focusStart").disabled = !f.sites.length;

    const list = $("focusSites");
    list.replaceChildren();
    for (const site of f.sites) {
      const row = document.createElement("div");
      row.className = "source";
      const name = document.createElement("span");
      name.className = "source-host";
      name.textContent = site;
      name.style.color = "var(--ink)";
      name.style.fontWeight = "650";
      name.style.fontSize = "13px";
      const del = document.createElement("button");
      del.type = "button";
      del.className = "ghost small-button";
      del.textContent = "Remove";
      del.disabled = state.active && !state.onBreak;
      del.title = del.disabled ? "Sites can't be removed during focus time" : "";
      del.addEventListener("click", async () => {
        state = await send({ type: "SIMPL_FOCUS_SAVE", patch: { sites: f.sites.filter((s) => s !== site) } });
        renderFocus();
      });
      row.append(name, del);
      list.append(row);
    }
    $("focusEmpty").hidden = f.sites.length > 0;
    const sug = $("focusSuggest");
    sug.replaceChildren();
    for (const site of SUGGEST.filter((s) => !f.sites.includes(s)).slice(0, 6)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "site-chip ghost";
      b.textContent = `+ ${site}`;
      b.addEventListener("click", () => addSite(site));
      sug.append(b);
    }

    $("schedOn").checked = Boolean(f.schedule.on);
    if (document.activeElement !== $("schedStart")) $("schedStart").value = f.schedule.start || "09:00";
    if (document.activeElement !== $("schedEnd")) $("schedEnd").value = f.schedule.end || "17:00";
    const days = new Set((f.schedule.days || []).map(Number));
    for (const b of $("schedDays").querySelectorAll("button")) b.classList.toggle("on", days.has(Number(b.dataset.day)));
    $("ytShorts").checked = f.ytShorts;
    $("ytRecs").checked = f.ytRecs;
    $("ytComments").checked = f.ytComments;
    $("ytOnlyFocus").checked = f.ytOnlyFocus;
  };
  const loadFocus = async () => {
    state = await send({ type: "SIMPL_FOCUS_GET" });
    renderFocus();
  };
  const addSite = async (value) => {
    const res = await send({ type: "SIMPL_FOCUS_ADD_SITE", site: value });
    if (!res?.ok) {
      toast(res?.error || "Couldn't add that site.");
      return;
    }
    state = res;
    $("focusSite").value = "";
    renderFocus();
    toast(`${res.site} added`);
  };
  const saveSchedule = async () => {
    const days = [...$("schedDays").querySelectorAll("button.on")].map((b) => Number(b.dataset.day));
    state = await send({ type: "SIMPL_FOCUS_SAVE", patch: { schedule: { on: $("schedOn").checked, start: $("schedStart").value || "09:00", end: $("schedEnd").value || "17:00", days } } });
    renderFocus();
  };

  for (const d of ORDER) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "day-chip small-button";
    b.dataset.day = String(d);
    b.textContent = DAYS[d];
    b.addEventListener("click", () => {
      b.classList.toggle("on");
      saveSchedule();
    });
    $("schedDays").append(b);
  }
  $("focusAddForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if ($("focusSite").value.trim()) addSite($("focusSite").value);
  });
  $("focusStart").addEventListener("click", async () => {
    state = await send({ type: "SIMPL_FOCUS_START", minutes: Number($("focusMinutes").value) });
    renderFocus();
    toast("Focus started");
  });
  $("focusStop").addEventListener("click", async () => {
    state = await send({ type: "SIMPL_FOCUS_STOP" });
    renderFocus();
    toast("Focus ended");
  });
  for (const id of ["schedOn", "schedStart", "schedEnd"]) $(id).addEventListener("change", saveSchedule);
  for (const id of ["ytShorts", "ytRecs", "ytComments", "ytOnlyFocus"]) {
    $(id).addEventListener("change", async () => {
      state = await send({ type: "SIMPL_FOCUS_SAVE", patch: { [id]: $(id).checked } });
      renderFocus();
    });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[PREFS_KEY]) loadCookie();
    if (changes.simpl_focus || changes.simpl_focus_live) loadFocus();
  });
  document.addEventListener("simpl-options-route", (e) => {
    clearInterval(ticker);
    if (e.detail?.tab === "focus") {
      loadFocus();
      ticker = setInterval(renderFocus, 15000);
    }
    if (e.detail?.tab === "adblock") loadSummary();
  });
  loadCookie();
  loadFocus();
  loadSummary();
})();
