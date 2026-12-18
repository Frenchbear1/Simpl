// Tab manager: every open tab by window, duplicates, suspending (chrome.tabs.discard),
// and saved tab groups (simpl_tab_sessions). Auto-suspend runs in privacy/privacy-background.js.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const SESSIONS_KEY = "simpl_tab_sessions";
  const PREFS_KEY = "simpl_tab_prefs";
  const ICON = {
    go: '<svg viewBox="0 0 24 24"><path d="M7 17 17 7M9 7h8v8"/></svg>',
    sleep: '<svg viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/></svg>'
  };
  let me = null;
  let tabs = [];

  const toast = (text) => {
    document.querySelectorAll(".toast").forEach((t) => t.remove());
    const el = document.createElement("div");
    el.className = "toast";
    el.setAttribute("role", "status");
    el.textContent = text;
    document.body.append(el);
    setTimeout(() => el.remove(), 2400);
  };
  const keyOf = (url) => {
    try {
      const u = new URL(url);
      u.hash = "";
      return u.href;
    } catch {
      return url || "";
    }
  };
  const hostOf = (url) => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url || "";
    }
  };
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const isMe = (t) => t.id === me?.id;

  const dupeIds = () => {
    const seen = new Map();
    const dupes = new Set();
    const ordered = [...tabs].sort((a, b) => Number(b.active) - Number(a.active) || Number(b.pinned) - Number(a.pinned) || a.index - b.index);
    for (const t of ordered) {
      if (!t.url || isMe(t)) continue;
      const k = keyOf(t.url);
      if (seen.has(k)) {
        if (!t.pinned) dupes.add(t.id);
      } else seen.set(k, t.id);
    }
    return dupes;
  };

  const btn = (svg, title, onClick) => {
    const b = document.createElement("button");
    b.type = "button";
    b.title = title;
    b.setAttribute("aria-label", title);
    b.innerHTML = svg;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick();
    });
    return b;
  };

  const render = () => {
    const q = $("q").value.trim().toLowerCase();
    const dupes = dupeIds();
    const windows = new Map();
    for (const t of tabs) {
      if (isMe(t)) continue;
      if (q && !`${t.title} ${t.url}`.toLowerCase().includes(q)) continue;
      if (!windows.has(t.windowId)) windows.set(t.windowId, []);
      windows.get(t.windowId).push(t);
    }
    const all = tabs.filter((t) => !isMe(t));
    const asleep = all.filter((t) => t.discarded).length;
    $("stats").textContent = `${plural(all.length, "tab")} in ${plural(new Set(all.map((t) => t.windowId)).size, "window")} · ${asleep} suspended · ${plural(dupes.size, "duplicate")}`;
    $("dupes").disabled = !dupes.size;
    const box = $("tabs");
    box.textContent = "";
    if (!windows.size) {
      box.innerHTML = '<p class="empty">No tabs match.</p>';
      return;
    }
    let w = 0;
    for (const [windowId, list] of windows) {
      w += 1;
      const head = document.createElement("div");
      head.className = "win-head";
      const title = document.createElement("span");
      title.className = "grow";
      title.textContent = `${windowId === me?.windowId ? "This window" : `Window ${w}`} · ${plural(list.length, "tab")}`;
      head.append(title);
      box.append(head);
      const ul = document.createElement("ul");
      ul.className = "list";
      for (const t of list) {
        const li = document.createElement("li");
        li.className = `tabrow${t.discarded ? " discarded" : ""}${t.active ? " active" : ""}`;
        li.dataset.tabId = t.id;
        const fav = /^(https?:|data:image)/.test(t.favIconUrl || "") ? Object.assign(document.createElement("img"), { src: t.favIconUrl, alt: "" }) : Object.assign(document.createElement("span"), { className: "fav" });
        fav.addEventListener?.("error", () => fav.replaceWith(Object.assign(document.createElement("span"), { className: "fav" })));
        const text = document.createElement("span");
        text.className = "grow";
        text.innerHTML = '<span class="t"></span><span class="u"></span>';
        text.querySelector(".t").textContent = t.title || t.url;
        text.querySelector(".u").textContent = hostOf(t.url);
        const tags = document.createElement("span");
        tags.className = "row";
        const tag = (label, cls = "") => tags.append(Object.assign(document.createElement("span"), { className: `tag ${cls}`, textContent: label }));
        if (t.pinned) tag("pinned");
        if (t.audible) tag("playing");
        if (t.discarded) tag("suspended", "sleep");
        if (dupes.has(t.id)) tag("duplicate", "dupe");
        const acts = document.createElement("span");
        acts.className = "acts";
        acts.append(btn(ICON.go, "Go to tab", () => focusTab(t)));
        if (!t.discarded && !t.active) acts.append(btn(ICON.sleep, "Suspend", () => suspend([t.id])));
        acts.append(btn(ICON.close, "Close tab", async () => {
          await chrome.tabs.remove(t.id).catch(() => {});
          refresh();
        }));
        li.append(fav, text, tags, acts);
        li.addEventListener("dblclick", () => focusTab(t));
        ul.append(li);
      }
      box.append(ul);
    }
  };

  const focusTab = async (t) => {
    await chrome.windows.update(t.windowId, { focused: true }).catch(() => {});
    await chrome.tabs.update(t.id, { active: true }).catch(() => {});
  };
  const suspend = async (ids) => {
    const res = await chrome.runtime.sendMessage({ type: "SIMPL_TABS_SUSPEND", tabIds: ids }).catch(() => null);
    toast(res?.suspended ? `Suspended ${plural(res.suspended, "tab")}` : "Nothing to suspend");
    refresh();
  };

  // ------------------------------------------------------------ saved groups
  const getSessions = async () => (await chrome.storage.local.get(SESSIONS_KEY))[SESSIONS_KEY] || [];
  const setSessions = (list) => chrome.storage.local.set({ [SESSIONS_KEY]: list });
  const save = async (scope) => {
    const list = tabs.filter((t) => !isMe(t) && /^(https?|file|ftp):/.test(t.url || "") && (scope === "all" || t.windowId === me?.windowId));
    if (!list.length) {
      toast("No web pages to save here.");
      return;
    }
    const date = new Date();
    const name = $("groupName").value.trim() || `${scope === "all" ? "All tabs" : "Window"} · ${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
    const sessions = await getSessions();
    sessions.unshift({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name, created: Date.now(), tabs: list.map((t) => ({ url: t.url, title: t.title || t.url, pinned: Boolean(t.pinned) })) });
    await setSessions(sessions.slice(0, 200));
    $("groupName").value = "";
    toast(`Saved ${plural(list.length, "tab")}`);
    if ($("closeAfter").checked) {
      await chrome.tabs.remove(list.filter((t) => !t.pinned).map((t) => t.id)).catch(() => {});
      refresh();
    }
    renderSaved();
  };
  const renderSaved = async () => {
    const sessions = await getSessions();
    const ul = $("saved");
    ul.textContent = "";
    if (!sessions.length) {
      ul.innerHTML = '<li class="empty" style="display:block;background:none;padding:12px">Saved groups show up here.</li>';
      return;
    }
    for (const s of sessions) {
      const li = document.createElement("li");
      li.dataset.session = s.id;
      const text = document.createElement("span");
      text.className = "grow name";
      text.innerHTML = '<span class="t"></span><span class="u"></span>';
      text.querySelector(".t").textContent = s.name;
      text.querySelector(".u").textContent = `${plural(s.tabs.length, "tab")} · ${new Date(s.created).toLocaleDateString()}`;
      text.addEventListener("click", () => li.classList.toggle("open"));
      const open = document.createElement("button");
      open.type = "button";
      open.textContent = "Open";
      open.title = "Open these tabs in a new window";
      open.addEventListener("click", async () => {
        const win = await chrome.windows.create({ url: s.tabs.map((t) => t.url), focused: true });
        for (const [i, t] of s.tabs.entries()) if (t.pinned && win.tabs?.[i]) chrome.tabs.update(win.tabs[i].id, { pinned: true }).catch(() => {});
      });
      const del = btn(ICON.trash, "Delete group", async () => {
        await setSessions((await getSessions()).filter((x) => x.id !== s.id));
        renderSaved();
      });
      del.className = "icon ghost";
      const inner = document.createElement("div");
      inner.className = "tabs-in";
      for (const t of s.tabs) {
        const a = document.createElement("a");
        a.href = t.url;
        a.target = "_blank";
        a.rel = "noopener";
        a.textContent = t.title || t.url;
        a.title = t.url;
        inner.append(a);
      }
      li.append(text, open, del, inner);
      ul.append(li);
    }
  };

  // ------------------------------------------------------------ auto-suspend settings
  const loadPrefs = async () => {
    const p = { autoSuspend: false, minutes: 60, skipPinned: true, skipAudio: true, ...((await chrome.storage.local.get(PREFS_KEY))[PREFS_KEY] || {}) };
    $("auto").checked = p.autoSuspend;
    $("minutes").value = String(p.minutes);
    $("skipPinned").checked = p.skipPinned;
    $("skipAudio").checked = p.skipAudio;
  };
  const savePrefs = () => chrome.storage.local.set({ [PREFS_KEY]: { autoSuspend: $("auto").checked, minutes: Number($("minutes").value), skipPinned: $("skipPinned").checked, skipAudio: $("skipAudio").checked } });
  for (const id of ["auto", "minutes", "skipPinned", "skipAudio"]) $(id).addEventListener("change", savePrefs);

  // ------------------------------------------------------------ wiring
  let pending = 0;
  const refresh = async () => {
    tabs = await chrome.tabs.query({});
    render();
  };
  const soon = () => {
    clearTimeout(pending);
    pending = setTimeout(refresh, 150);
  };
  for (const ev of ["onCreated", "onRemoved", "onUpdated", "onMoved", "onActivated", "onReplaced", "onAttached"]) chrome.tabs[ev]?.addListener(soon);

  $("q").addEventListener("input", render);
  $("dupes").addEventListener("click", async () => {
    const ids = [...dupeIds()];
    await chrome.tabs.remove(ids).catch(() => {});
    toast(`Closed ${plural(ids.length, "duplicate tab")}`);
    refresh();
  });
  $("sleepAll").addEventListener("click", async () => {
    const prefs = { skipPinned: $("skipPinned").checked, skipAudio: $("skipAudio").checked };
    const ids = tabs.filter((t) => !isMe(t) && !t.active && !t.discarded && /^https?:/.test(t.url || "") && !(prefs.skipPinned && t.pinned) && !(prefs.skipAudio && t.audible)).map((t) => t.id);
    suspend(ids);
  });
  $("saveWindow").addEventListener("click", () => save("window"));
  $("saveAll").addEventListener("click", () => save("all"));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[SESSIONS_KEY]) renderSaved();
  });

  (async () => {
    me = await chrome.tabs.getCurrent().catch(() => null);
    await Promise.all([refresh(), renderSaved(), loadPrefs()]);
    $("q").focus();
  })();
})();
