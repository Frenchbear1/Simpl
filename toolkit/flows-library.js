// Flows library: browse, edit, run, import and export recorded flows.
(() => {
  "use strict";
  const KEY = "simpl_flows";
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let flows = [];
  let selected = location.hash.slice(1) || "";
  let showInfo = false;
  let undoTimer = 0;

  const load = async () => {
    flows = (await chrome.storage.local.get(KEY))[KEY] || [];
  };
  const save = async () => {
    await chrome.storage.local.set({ [KEY]: flows });
  };
  const current = () => flows.find((f) => f.id === selected);
  const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

  const describe = (step) => {
    const l = step.locator || {};
    const what = l.text || l.label || l.aria || l.placeholder || l.name || l.title || l.tag || "element";
    const short = `“${String(what).slice(0, 50)}”`;
    switch (step.type) {
      case "navigate": return `Open ${String(step.url || "").replace(/^https?:\/\/(www\.)?/, "").slice(0, 80)}`;
      case "click": return `Click ${short}`;
      case "input": return typeof step.checked === "boolean" ? `${step.checked ? "Tick" : "Untick"} ${short}` : `Type in ${short}`;
      case "select": return `Choose “${String(step.text || step.value).slice(0, 40)}” in ${short}`;
      case "key": return `Press ${step.key}`;
      case "scroll": return `Scroll to ${step.y || 0}px`;
      case "wait": return `Wait ${Math.round((step.ms || 0) / 100) / 10} seconds`;
      default: return step.type;
    }
  };
  const when = (t) => {
    if (!t) return "never";
    const d = Date.now() - t;
    if (d < 60000) return "just now";
    if (d < 3600000) return `${Math.round(d / 60000)} min ago`;
    if (d < 86400000) return `${Math.round(d / 3600000)} h ago`;
    return new Date(t).toLocaleDateString();
  };

  const renderList = () => {
    const q = $("search").value.trim().toLowerCase();
    const list = $("flowList");
    list.textContent = "";
    const hits = flows.filter((f) => !q || JSON.stringify(f).toLowerCase().includes(q));
    if (!hits.length) {
      list.innerHTML = `<p class="empty">${flows.length ? "No flow matches." : "No flows yet. Open any website, then Simpl → Tools → Flows → Record."}</p>`;
      return;
    }
    for (const f of hits) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `flow-item${f.id === selected ? " on" : ""}`;
      b.innerHTML = `<strong>${esc(f.name)}</strong><small>${esc(f.host)} · ${f.steps.length - 1} steps${f.autoRun ? " · runs by itself" : ""}</small>`;
      b.addEventListener("click", () => {
        selected = f.id;
        history.replaceState(null, "", `#${f.id}`);
        render();
      });
      list.append(b);
    }
  };

  const showUndo = (text, restore) => {
    clearTimeout(undoTimer);
    $("undoText").textContent = text;
    $("undo").hidden = false;
    $("undoBtn").onclick = async () => {
      $("undo").hidden = true;
      await restore();
      render();
    };
    undoTimer = setTimeout(() => { $("undo").hidden = true; }, 7000);
  };

  const download = (name, text) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 20000);
  };

  const renderDetail = () => {
    const box = $("detail");
    const f = current();
    if (!f) {
      box.innerHTML = `<div class="card empty">${flows.length ? "Pick a flow on the left." : "Record your first flow: open a website, click Simpl in the toolbar, then Tools → Flows → Record a new flow."}</div>`;
      return;
    }
    box.innerHTML = `
      <section class="card">
        <div class="detail-head">
          <input class="name" id="fName" type="text" aria-label="Flow name">
          <button id="runBtn" class="primary" type="button"><svg viewBox="0 0 24 24"><path d="M7 5v14l12-7z"/></svg>Run in a new tab</button>
        </div>
        <p class="muted small" style="margin:4px 4px 0">${esc(f.host)} · made ${when(f.created)} · last run ${when(f.lastRun)} · run ${f.runs || 0}×</p>
        <div class="settings">
          <label class="field">Start page<input id="fUrl" type="url"></label>
          <label class="field">Speed<select id="fSpeed"><option value="fast">Fast</option><option value="normal">Normal</option><option value="slow">Slow (like a person)</option></select></label>
          <label class="field">Run by itself<span class="row" style="min-height:36px"><input id="fAuto" type="checkbox" role="switch"><span class="muted small" style="font-weight:500">whenever the start page opens or reloads</span></span></label>
        </div>
        <div class="row" style="margin-top:14px">
          <button id="dupBtn" type="button">Duplicate</button>
          <button id="exportBtn" type="button">Export</button>
          <label class="check small"><input id="infoBox" type="checkbox"> Show details</label>
          <span class="grow"></span>
          <button id="delBtn" class="danger" type="button">Delete flow</button>
        </div>
      </section>
      <section class="card ${showInfo ? "show-info" : ""}" id="stepsCard">
        <div class="row" style="margin-bottom:10px"><h2 class="grow">Steps</h2><button id="addWait" type="button">+ Add a wait at the end</button></div>
        <ol class="steps" id="steps"></ol>
      </section>`;
    $("fName").value = f.name;
    $("fUrl").value = f.startUrl;
    $("fSpeed").value = f.speed || "normal";
    $("fAuto").checked = Boolean(f.autoRun);
    $("infoBox").checked = showInfo;
    $("fName").addEventListener("change", async () => {
      f.name = $("fName").value.trim() || f.name;
      f.updated = Date.now();
      await save();
      renderList();
    });
    $("fUrl").addEventListener("change", async () => {
      try {
        const u = new URL($("fUrl").value);
        f.startUrl = u.href;
        f.host = u.hostname.replace(/^www\./, "");
        if (f.steps[0]?.type === "navigate") f.steps[0].url = u.href;
        await save();
        renderList();
      } catch {
        $("fUrl").value = f.startUrl;
      }
    });
    $("fSpeed").addEventListener("change", async () => {
      f.speed = $("fSpeed").value;
      await save();
    });
    $("fAuto").addEventListener("change", async () => {
      f.autoRun = $("fAuto").checked;
      if (f.autoRun) for (const x of flows) if (x !== f && x.autoRun && x.startUrl === f.startUrl) x.autoRun = false;
      await save();
      renderList();
    });
    $("infoBox").addEventListener("change", () => {
      showInfo = $("infoBox").checked;
      $("stepsCard").classList.toggle("show-info", showInfo);
    });
    $("runBtn").addEventListener("click", () => chrome.runtime.sendMessage({ type: "SIMPL_FLOW_RUN_NEW_TAB", flowId: f.id }));
    $("dupBtn").addEventListener("click", async () => {
      const copy = { ...structuredClone(f), id: newId(), name: `${f.name} (copy)`, autoRun: false, runs: 0, lastRun: 0, created: Date.now() };
      flows.splice(flows.indexOf(f) + 1, 0, copy);
      selected = copy.id;
      await save();
      render();
    });
    $("exportBtn").addEventListener("click", () => download(`${f.name.replace(/[\\/:*?"<>|]+/g, " ")}.flow.json`, JSON.stringify({ simplFlows: 1, flows: [f] }, null, 2)));
    $("delBtn").addEventListener("click", async () => {
      const i = flows.indexOf(f);
      flows.splice(i, 1);
      selected = flows[Math.min(i, flows.length - 1)]?.id || "";
      await save();
      render();
      showUndo(`Deleted “${f.name}”`, async () => {
        flows.splice(i, 0, f);
        selected = f.id;
        await save();
      });
    });
    $("addWait").addEventListener("click", async () => {
      f.steps.push({ id: newId(), type: "wait", ms: 2000 });
      await save();
      renderSteps(f);
    });
    renderSteps(f);
  };

  const renderSteps = (f) => {
    const ol = $("steps");
    ol.textContent = "";
    f.steps.forEach((step, i) => {
      const li = document.createElement("li");
      li.className = `step t-${step.type}`;
      const loc = step.locator || {};
      const info = [step.url && step.type !== "navigate" ? `on ${step.url}` : "", loc.css ? `element: ${loc.css}` : "", loc.id ? `id: ${loc.id}` : "", loc.name ? `name: ${loc.name}` : ""].filter(Boolean).join(" · ");
      li.innerHTML = `<div class="grow"><div class="what"></div><div class="sub info mono"></div><div class="edit"></div></div><div class="ops"></div>`;
      li.querySelector(".what").textContent = describe(step);
      li.querySelector(".info").textContent = info;
      const edit = li.querySelector(".edit");
      const ops = li.querySelector(".ops");
      const commit = async () => {
        f.updated = Date.now();
        await save();
        li.querySelector(".what").textContent = describe(step);
      };
      if (step.type === "input" && typeof step.checked !== "boolean") {
        const input = document.createElement("input");
        input.type = step.secret ? "password" : "text";
        input.value = step.value || "";
        input.placeholder = step.ask ? "Asked when the flow runs" : "Text to type";
        input.disabled = Boolean(step.ask);
        input.addEventListener("change", () => {
          step.value = input.value;
          commit();
        });
        const ask = document.createElement("label");
        ask.className = "check small";
        ask.innerHTML = `<input type="checkbox" ${step.ask ? "checked" : ""}> Ask me each time`;
        ask.querySelector("input").addEventListener("change", (e) => {
          step.ask = e.target.checked;
          input.disabled = step.ask;
          input.placeholder = step.ask ? "Asked when the flow runs" : "Text to type";
          if (!step.ask && step.secret) {
            input.type = "password";
          }
          commit();
        });
        edit.append(input, ask);
      } else if (step.type === "wait") {
        const input = document.createElement("input");
        input.type = "number";
        input.min = "0.1";
        input.step = "0.5";
        input.value = String((step.ms || 0) / 1000);
        input.style.maxWidth = "120px";
        input.addEventListener("change", () => {
          step.ms = Math.max(100, Math.min(120000, Number(input.value) * 1000 || 1000));
          commit();
        });
        edit.append(input, Object.assign(document.createElement("span"), { className: "muted small", textContent: "seconds" }));
      } else if (step.type === "navigate" && i > 0) {
        const input = document.createElement("input");
        input.type = "text";
        input.value = step.url || "";
        input.addEventListener("change", () => {
          step.url = input.value;
          commit();
        });
        edit.append(input);
      } else if (step.type === "key") {
        const sel = document.createElement("select");
        for (const k of ["Enter", "Escape", "Tab"]) sel.append(new Option(k, k, false, step.key === k));
        sel.addEventListener("change", () => {
          step.key = sel.value;
          commit();
        });
        edit.append(sel);
      } else {
        edit.remove();
      }
      if (i > 0) {
        const mk = (label, title, fn, disabled = false) => {
          const b = document.createElement("button");
          b.type = "button";
          b.innerHTML = label;
          b.title = title;
          b.disabled = disabled;
          b.addEventListener("click", fn);
          ops.append(b);
        };
        mk("↑", "Move up", async () => {
          [f.steps[i - 1], f.steps[i]] = [f.steps[i], f.steps[i - 1]];
          await save();
          renderSteps(f);
        }, i <= 1);
        mk("↓", "Move down", async () => {
          [f.steps[i + 1], f.steps[i]] = [f.steps[i], f.steps[i + 1]];
          await save();
          renderSteps(f);
        }, i >= f.steps.length - 1);
        mk("⏱", "Add a wait after this", async () => {
          f.steps.splice(i + 1, 0, { id: newId(), type: "wait", ms: 2000 });
          await save();
          renderSteps(f);
        });
        mk("✕", "Remove this step", async () => {
          const [removed] = f.steps.splice(i, 1);
          await save();
          renderSteps(f);
          showUndo(`Removed “${describe(removed)}”`, async () => {
            f.steps.splice(i, 0, removed);
            await save();
          });
        });
      }
      ol.append(li);
    });
  };

  const render = () => {
    if (!current() && flows.length && !selected) selected = flows[0].id;
    renderList();
    renderDetail();
  };

  $("search").addEventListener("input", renderList);
  $("exportAll").addEventListener("click", () => download("simpl-flows.json", JSON.stringify({ simplFlows: 1, flows }, null, 2)));
  $("importBtn").addEventListener("click", () => $("importFile").click());
  $("importFile").addEventListener("change", async () => {
    const file = $("importFile").files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const incoming = Array.isArray(data) ? data : data.flows;
      if (!Array.isArray(incoming)) throw new Error("not a flows file");
      let added = 0;
      for (const f of incoming) {
        if (!f || !Array.isArray(f.steps) || !f.startUrl) continue;
        const copy = { ...f, id: flows.some((x) => x.id === f.id) ? newId() : f.id || newId(), autoRun: false };
        flows.unshift(copy);
        added += 1;
      }
      await save();
      selected = flows[0]?.id || "";
      render();
      showUndo(`Imported ${added} flow${added === 1 ? "" : "s"}`, async () => {
        flows.splice(0, added);
        await save();
      });
    } catch (e) {
      alert(`That file couldn't be imported (${e.message}).`);
    }
    $("importFile").value = "";
  });
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "local" || !changes[KEY]) return;
    const active = document.activeElement;
    if (active && /INPUT|SELECT|TEXTAREA/.test(active.tagName)) return; // don't yank an edit in progress
    await load();
    render();
  });

  load().then(render);
})();
