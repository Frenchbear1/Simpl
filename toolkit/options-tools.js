// Settings → Tools: show or hide tools in the popup, open Flows, ruler calibration.
(() => {
  "use strict";
  const Catalog = globalThis.SimplToolCatalog;
  const box = document.getElementById("toolsSettings");
  if (!Catalog || !box) return;
  const KEY = "simpl_tools_prefs";

  const render = async () => {
    const prefs = (await chrome.storage.local.get(KEY))[KEY] || {};
    const hidden = new Set(prefs.hidden || []);
    box.textContent = "";
    for (const group of Catalog.GROUPS) {
      const h3 = document.createElement("p");
      h3.className = "nav-label";
      h3.style.margin = "14px 0 4px";
      h3.textContent = group;
      box.append(h3);
      for (const tool of Catalog.TOOLS.filter((t) => t.group === group)) {
        const label = document.createElement("label");
        label.className = "setting";
        label.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" style="flex:0 0 auto;margin-top:1px;color:var(--accent)">${tool.icon}</svg><input type="checkbox" role="switch"><span><strong></strong><small></small></span>`;
        label.querySelector("strong").textContent = tool.name;
        label.querySelector("small").textContent = tool.desc;
        const input = label.querySelector("input");
        input.checked = !hidden.has(tool.id);
        input.addEventListener("change", async () => {
          const fresh = (await chrome.storage.local.get(KEY))[KEY] || {};
          const set = new Set(fresh.hidden || []);
          if (input.checked) set.delete(tool.id);
          else set.add(tool.id);
          await chrome.storage.local.set({ [KEY]: { ...fresh, hidden: [...set] } });
        });
        box.append(label);
      }
    }
  };

  const rulerStatus = async () => {
    const cal = (await chrome.storage.local.get("simpl_ruler_cal")).simpl_ruler_cal || {};
    const screens = Object.keys(cal).filter((k) => k !== "__last");
    document.getElementById("rulerCal").textContent = screens.length
      ? `Calibrated for ${screens.length} screen${screens.length === 1 ? "" : "s"} (${screens.join(", ")}). Open the ruler and press Calibrate to redo it.`
      : "Not calibrated yet. Open the ruler on any page and press Calibrate, with a bank card held against the screen.";
    document.getElementById("rulerReset").disabled = !screens.length;
  };

  document.getElementById("rulerReset").addEventListener("click", async () => {
    await chrome.storage.local.remove("simpl_ruler_cal");
    rulerStatus();
  });
  document.getElementById("toolShortcuts").addEventListener("click", (e) => {
    e.preventDefault();
    chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
  });
  render();
  rulerStatus();
})();
