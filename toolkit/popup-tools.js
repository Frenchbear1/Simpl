// The Tools view in Simpl's popup: a searchable grid of every tool.
(() => {
  "use strict";
  const Catalog = globalThis.SimplToolCatalog;
  if (!Catalog) return;
  const $ = (id) => document.getElementById(id);
  const list = $("toolsList");
  const search = $("toolsSearch");
  const message = $("toolsMessage");
  const RECENT_KEY = "simpl_tools_recent";
  const PREFS_KEY = "simpl_tools_prefs";

  let tab = null;
  let recent = [];
  let hidden = new Set();
  let isWeb = false;
  let isYoutube = false;

  const say = (text) => {
    message.textContent = text || "";
    message.hidden = !text;
  };

  const open = (focus = true) => {
    document.body.classList.add("tools-open");
    $("toolsView").hidden = false;
    render();
    if (focus) search.focus();
    chrome.storage.session?.set({ simpl_popup_view: "tools" }).catch(() => {});
  };
  const close = () => {
    document.body.classList.remove("tools-open");
    $("toolsView").hidden = true;
    chrome.storage.session?.set({ simpl_popup_view: "" }).catch(() => {});
  };

  const availability = (tool) => {
    if (tool.run === "browser") return tool.id === "pagepdf" && !isWeb ? "Open a web page first" : "";
    if (!isWeb) return "Works on regular web pages";
    if (tool.youtube && !isYoutube) return "Open a YouTube video first";
    return "";
  };

  const tile = (tool) => {
    const why = availability(tool);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tool-tile";
    button.dataset.tool = tool.id;
    button.title = why ? `${tool.desc}\n${why}` : tool.desc;
    button.disabled = Boolean(why);
    button.innerHTML = `<span class="tile-icon"><svg viewBox="0 0 24 24" aria-hidden="true">${tool.icon}</svg></span><span class="tile-name"></span>`;
    button.querySelector(".tile-name").textContent = tool.name;
    button.addEventListener("click", () => launch(tool));
    return button;
  };

  const group = (title, tools) => {
    const section = document.createElement("section");
    section.className = "tools-group";
    const h2 = document.createElement("h2");
    h2.textContent = title;
    const grid = document.createElement("div");
    grid.className = "tools-grid";
    tools.forEach((tool) => grid.append(tile(tool)));
    section.append(h2, grid);
    return section;
  };

  const render = () => {
    const q = search.value.trim().toLowerCase();
    list.textContent = "";
    const visible = Catalog.TOOLS.filter((t) => !hidden.has(t.id));
    if (q) {
      const words = q.split(/\s+/);
      const hits = visible.filter((t) => {
        const hay = `${t.name} ${t.desc} ${t.keywords} ${t.group}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      });
      if (!hits.length) {
        list.innerHTML = '<p class="tools-empty">No tool matches that.</p>';
        return;
      }
      list.append(group("Results", hits));
      return;
    }
    const recentTools = recent.map((id) => Catalog.byId[id]).filter((t) => t && !hidden.has(t.id)).slice(0, 3);
    if (recentTools.length) list.append(group("Recent", recentTools));
    for (const name of Catalog.GROUPS) {
      const tools = visible.filter((t) => t.group === name);
      if (tools.length) list.append(group(name, tools));
    }
  };

  const remember = async (id) => {
    recent = [id, ...recent.filter((x) => x !== id)].slice(0, 6);
    await chrome.storage.local.set({ [RECENT_KEY]: recent }).catch(() => {});
  };

  const copyText = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  };

  const launch = async (tool) => {
    say("");
    await remember(tool.id);
    let response;
    try {
      response = await chrome.runtime.sendMessage({ type: "SIMPL_TOOL_RUN", tool: tool.id, tabId: tab?.id });
    } catch (error) {
      response = { ok: false, error: error?.message };
    }
    if (!response?.ok) {
      say(response?.error || "That tool couldn't open here.");
      return;
    }
    if (tool.id === "tablinks") {
      const lines = response.tabs.map((t) => `${t.title}\n${t.url}`);
      const ok = await copyText(lines.join("\n\n"));
      say(ok ? `Copied ${response.tabs.length} tab link${response.tabs.length === 1 ? "" : "s"}.` : "Couldn't reach the clipboard.");
      return;
    }
    if (tool.id === "dupes") {
      say(response.closed ? `Closed ${response.closed} duplicate tab${response.closed === 1 ? "" : "s"}.` : "No duplicate tabs in this window.");
      return;
    }
    window.close();
  };

  $("openTools").addEventListener("click", () => open());
  $("toolsBack").addEventListener("click", close);
  search.addEventListener("input", render);
  search.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      const first = list.querySelector(".tool-tile:not(:disabled)");
      first?.click();
    }
    if (event.key === "Escape" && search.value) {
      search.value = "";
      render();
      event.preventDefault();
    }
  });

  (async () => {
    const [tabs, stored, view] = await Promise.all([
      chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []),
      chrome.storage.local.get([RECENT_KEY, PREFS_KEY]).catch(() => ({})),
      chrome.storage.session?.get("simpl_popup_view").catch(() => ({})) || {}
    ]);
    tab = tabs[0] || null;
    recent = Array.isArray(stored[RECENT_KEY]) ? stored[RECENT_KEY] : [];
    hidden = new Set(stored[PREFS_KEY]?.hidden || []);
    try {
      const url = new URL(tab?.url || "");
      isWeb = /^https?:$/.test(url.protocol);
      isYoutube = isWeb && /(^|\.)youtube\.com$/i.test(url.hostname);
    } catch {
      isWeb = false;
    }
    $("toolsHint").textContent = `${Catalog.TOOLS.length - hidden.size} tools: PDF merge, ruler, screenshots, flows…`;
    // Reopen on the Tools view if that's where the popup was last left.
    if (view?.simpl_popup_view === "tools") open(false);
  })();
})();
