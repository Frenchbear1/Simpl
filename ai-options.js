// Simpl settings page: AI provider wizard, behaviour, preset manager and sync.
// The original "Hidden elements" tab is still driven by options.js.
(() => {
  "use strict";

  const AI = window.SimplAI;
  const P = window.SimplAIProviders;
  const C = window.SimplAICrypto;
  const { KEYS } = AI;
  const $ = (id) => document.getElementById(id);

  const state = {
    settings: { ...AI.DEFAULT_SETTINGS },
    providers: {},
    presets: {},
    status: {},
    wizard: { step: 1, providerId: "", key: "", baseUrl: "", models: [], model: "" },
    repair: null
  };

  const send = async (type, payload = {}) => {
    const response = await chrome.runtime.sendMessage({ type, ...payload });
    if (!response) throw new Error("Simpl did not answer. Try again.");
    return response;
  };

  const loadSettings = async () => {
    const data = await chrome.storage.sync.get(KEYS.settings);
    state.settings = { ...AI.DEFAULT_SETTINGS, ...(data[KEYS.settings] || {}) };
  };

  const saveSettings = async (patch) => {
    await loadSettings();
    state.settings = { ...state.settings, ...patch, updatedAt: AI.nowIso() };
    await chrome.storage.sync.set({ [KEYS.settings]: state.settings });
  };

  const loadLocal = async () => {
    const data = await chrome.storage.local.get([KEYS.providers, KEYS.presets, KEYS.presetStatus]);
    state.providers = data[KEYS.providers] || {};
    state.presets = data[KEYS.presets] || {};
    state.status = data[KEYS.presetStatus] || {};
  };

  const saveProviders = async () => {
    await chrome.storage.local.set({ [KEYS.providers]: state.providers });
  };

  const savePresets = async () => {
    await chrome.storage.local.set({ [KEYS.presets]: state.presets });
  };

  const showLine = (el, text, kind = "ok") => {
    el.hidden = !text;
    el.textContent = text || "";
    el.className = `result-line ${kind}`;
  };

  const download = (name, data) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const formatDate = (value) => {
    if (!value) return "never";
    try {
      return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
    } catch {
      return value;
    }
  };

  const slug = (text) => String(text || "preset").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "preset";

  // ------------------------------------------------------------ tabs

  const tabs = [...document.querySelectorAll(".tab")];
  const panels = [...document.querySelectorAll(".tab-panel")];

  const route = () => {
    const raw = decodeURIComponent(location.hash.slice(1));
    const [name, arg] = raw.split("=");
    const tab = panels.some((panel) => panel.dataset.panel === name) ? name : "overview";
    for (const link of tabs) link.classList.toggle("active", link.dataset.tab === tab);
    for (const panel of panels) panel.hidden = panel.dataset.panel !== tab;
    window.scrollTo({ top: 0 });
    document.dispatchEvent(new CustomEvent("simpl-options-route", { detail: { tab } }));
    if (tab === "presets" && arg !== undefined) {
      $("presetSearch").value = arg;
      renderPresets();
    }
    if (tab === "sync") refreshSync().catch(() => {});
    if (tab === "ai") refreshJsRunner().catch(() => {});
  };

  window.addEventListener("hashchange", route);

  // ------------------------------------------------------------ providers

  const configuredProviders = () =>
    P.PROVIDER_ORDER.filter((id) => {
      const config = state.providers[id];
      return config && (config.apiKey || (id === "ollama" && config.model));
    });

  const renderProviders = () => {
    const holder = $("providerCards");
    holder.replaceChildren();
    const list = configuredProviders();
    $("noProviders").hidden = list.length > 0;
    for (const id of list) {
      const meta = P.PROVIDERS[id];
      const config = state.providers[id];
      const active = state.settings.activeProvider === id;
      const card = document.createElement("article");
      card.className = `provider-card${active ? " active" : ""}`;
      const head = document.createElement("div");
      head.className = "provider-head";
      const name = document.createElement("strong");
      name.textContent = meta.name;
      head.append(name);
      if (active) {
        const badge = document.createElement("span");
        badge.className = "badge";
        badge.textContent = "In use";
        head.append(badge);
      }
      const sub = document.createElement("p");
      sub.className = "hint";
      const model = state.settings.models?.[id] || config.model || "no model chosen";
      sub.textContent = `Model: ${model}${config.apiKey ? ` · key …${config.apiKey.slice(-4)}` : ""}${config.testedAt ? ` · tested ${formatDate(config.testedAt)}` : ""}`;
      const row = document.createElement("div");
      row.className = "row";
      const mk = (label, cls, fn) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        if (cls) button.className = cls;
        button.addEventListener("click", fn);
        row.append(button);
        return button;
      };
      if (!active) {
        mk("Use this", "primary", async () => {
          await saveSettings({ activeProvider: id });
          renderProviders();
        });
      }
      mk("Change model", "", () => openWizard(id, 4));
      mk(P.PROVIDERS[id].needsKey ? "Replace key" : "Change address", "", () => openWizard(id, 3));
      const test = mk("Test", "", async () => {
        test.disabled = true;
        test.textContent = "Testing…";
        try {
          const result = await P.testModel(id, { ...config, model });
          state.providers[id] = { ...config, testedAt: AI.nowIso() };
          await saveProviders();
          test.textContent = `OK · ${(result.ms / 1000).toFixed(1)}s`;
        } catch (error) {
          test.textContent = "Failed";
          test.title = error.message;
          alertLine(error.message);
        } finally {
          test.disabled = false;
        }
      });
      mk("Remove", "danger", async () => {
        if (!confirm(`Remove ${meta.name} and its key from this computer?`)) return;
        delete state.providers[id];
        await saveProviders();
        if (active) {
          const next = configuredProviders()[0] || "";
          await saveSettings({ activeProvider: next });
        }
        renderProviders();
      });
      card.append(head, sub, row);
      holder.append(card);
    }
  };

  const alertLine = (text) => {
    const line = $("connectResult");
    if (!$("wizard").hidden) {
      showLine(line, text, "bad");
    } else {
      // Surface the error near the provider list.
      let note = document.getElementById("providerError");
      if (!note) {
        note = document.createElement("p");
        note.id = "providerError";
        note.className = "note warn";
        $("providerCards").after(note);
      }
      note.textContent = text;
      setTimeout(() => note.remove(), 8000);
    }
  };

  // ------------------------------------------------------------ wizard

  const stepTitles = {
    1: "Choose an AI provider",
    2: "Get your API key",
    3: "Connect",
    4: "Pick a model",
    5: "All set"
  };

  const setStep = (step) => {
    state.wizard.step = step;
    $("wizardKicker").textContent = `Step ${step} of 5`;
    const meta = P.PROVIDERS[state.wizard.providerId];
    $("wizardTitle").textContent = step === 2 && meta ? `Get your ${meta.short} API key` : step === 2 && !meta ? stepTitles[2] : step === 3 && meta && !meta.needsKey ? "Connect to Ollama" : stepTitles[step];
    for (const el of document.querySelectorAll(".wizard-step")) el.hidden = Number(el.dataset.step) !== step;
    for (const li of document.querySelectorAll("#stepper li")) {
      const n = Number(li.dataset.step);
      li.classList.toggle("done", n < step);
      li.classList.toggle("current", n === step);
    }
    if (step === 2) renderKeyStep();
    if (step === 3) renderConnectStep();
    if (step === 4) renderModels();
  };

  const renderChoices = () => {
    const grid = $("providerChoices");
    grid.replaceChildren();
    for (const id of P.PROVIDER_ORDER) {
      const meta = P.PROVIDERS[id];
      const button = document.createElement("button");
      button.type = "button";
      button.className = "choice";
      const title = document.createElement("strong");
      title.textContent = meta.name;
      const tag = document.createElement("span");
      tag.textContent = meta.tagline;
      const flag = document.createElement("small");
      flag.textContent = meta.needsKey ? "Needs a free API key" : "No key needed";
      button.append(title, tag, flag);
      if (meta.recommended) {
        button.classList.add("recommended");
        title.append(" ", Object.assign(document.createElement("span"), { className: "badge", textContent: "Recommended" }));
      }
      if (configuredProviders().includes(id)) {
        const done = document.createElement("small");
        done.className = "already";
        done.textContent = "Already connected";
        button.append(done);
      }
      button.addEventListener("click", () => {
        state.wizard = { step: 2, providerId: id, key: state.providers[id]?.apiKey || "", baseUrl: state.providers[id]?.baseUrl || meta.defaultBaseUrl || "", models: [], model: state.providers[id]?.model || "" };
        setStep(2);
      });
      grid.append(button);
    }
  };

  const renderKeyStep = () => {
    const meta = P.PROVIDERS[state.wizard.providerId];
    $("keyIntro").textContent = meta.needsKey
      ? `${meta.name} gives you a personal API key. Simpl stores it only on this computer and uses it to send your requests directly to ${meta.short}.`
      : "Ollama runs AI models on your own computer, so there is no key. A few one-time steps:";
    const list = $("keySteps");
    list.replaceChildren(...meta.steps.map((text) => {
      const li = document.createElement("li");
      li.textContent = text;
      return li;
    }));
    const link = $("keyLink");
    link.href = meta.keyUrl;
    link.textContent = meta.needsKey ? `Open ${meta.short} key page` : "Download Ollama";
    $("toStep3").textContent = meta.needsKey ? "I have my key" : "Ollama is running";
    $("keyPrivacy").textContent = meta.privacy;
  };

  const renderConnectStep = () => {
    const meta = P.PROVIDERS[state.wizard.providerId];
    $("keyField").hidden = !meta.needsKey;
    $("baseUrlField").hidden = meta.needsKey;
    $("keyInput").value = state.wizard.key;
    $("keyHint").textContent = meta.keyHint || "";
    $("baseUrlInput").value = state.wizard.baseUrl || meta.defaultBaseUrl || "";
    $("connectResult").hidden = true;
    setTimeout(() => (meta.needsKey ? $("keyInput") : $("baseUrlInput")).focus(), 30);
  };

  const testConnection = async () => {
    const id = state.wizard.providerId;
    const meta = P.PROVIDERS[id];
    const key = $("keyInput").value.trim().replace(/^["']|["']$/g, "");
    const baseUrl = $("baseUrlInput").value.trim() || meta.defaultBaseUrl || "";
    if (meta.needsKey && !key) {
      showLine($("connectResult"), "Paste your key first.", "bad");
      return;
    }
    state.wizard.key = key;
    state.wizard.baseUrl = baseUrl;
    const button = $("testConnection");
    button.disabled = true;
    button.textContent = "Testing…";
    showLine($("connectResult"), meta.needsKey && meta.keyPattern && !meta.keyPattern.test(key) ? `Checking… (${meta.keyHint} This one looks different, but Simpl will try it.)` : "Checking…", "info");
    try {
      const models = await P.listModels(id, { apiKey: key, baseUrl });
      state.wizard.models = models;
      if (!state.wizard.model || !models.some((m) => m.id === state.wizard.model)) {
        state.wizard.model = models.find((m) => m.recommended)?.id || models[0]?.id || "";
      }
      showLine($("connectResult"), `Connected. ${models.length} model${models.length === 1 ? "" : "s"} available.`, "ok");
      setTimeout(() => setStep(4), 500);
    } catch (error) {
      showLine($("connectResult"), error.message, "bad");
    } finally {
      button.disabled = false;
      button.textContent = "Test connection";
    }
  };

  const renderModels = () => {
    const list = $("modelList");
    const query = $("modelSearch").value.trim().toLowerCase();
    const freeOnly = $("freeOnly").checked;
    $("freeOnly").parentElement.hidden = state.wizard.providerId !== "openrouter";
    list.replaceChildren();
    const models = state.wizard.models.filter((m) => (!query || m.id.toLowerCase().includes(query) || String(m.label).toLowerCase().includes(query)) && (!freeOnly || m.free));
    for (const model of models.slice(0, 150)) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = `model${model.id === state.wizard.model ? " selected" : ""}`;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(model.id === state.wizard.model));
      const name = document.createElement("span");
      name.className = "model-name";
      name.textContent = model.label && model.label !== model.id ? `${model.label}` : model.id;
      const id = document.createElement("code");
      id.textContent = model.id;
      const tags = document.createElement("span");
      tags.className = "model-tags";
      if (model.recommended) tags.append(Object.assign(document.createElement("span"), { className: "badge", textContent: "Recommended" }));
      if (model.free && state.wizard.providerId === "openrouter") tags.append(Object.assign(document.createElement("span"), { className: "badge ok", textContent: "Free" }));
      else if (model.price > 0 && Number.isFinite(model.price)) tags.append(Object.assign(document.createElement("small"), { textContent: `$${model.price < 1 ? model.price.toFixed(2) : model.price.toFixed(1)} per 1M tokens` }));
      if (model.context) tags.append(Object.assign(document.createElement("small"), { textContent: `${Math.round(model.context / 1000)}k context` }));
      row.append(name, id, tags);
      row.addEventListener("click", () => {
        state.wizard.model = model.id;
        renderModels();
      });
      list.append(row);
    }
    if (!models.length) {
      const empty = document.createElement("p");
      empty.className = "hint";
      empty.textContent = state.wizard.models.length ? "No models match." : "Test the connection first to load models.";
      list.append(empty);
    }
    let note = document.getElementById("modelNote");
    if (!note) {
      note = Object.assign(document.createElement("p"), { id: "modelNote", className: "model-note" });
      list.after(note);
    }
    note.textContent = state.wizard.models.length
      ? "Only models that can read a web page and write code are listed, cheapest first."
      : "";
    $("finishWizard").disabled = !state.wizard.model;
    $("testModel").disabled = !state.wizard.model;
  };

  const testWizardModel = async () => {
    const button = $("testModel");
    button.disabled = true;
    button.textContent = "Testing…";
    showLine($("modelResult"), `Sending a test prompt to ${state.wizard.model}…`, "info");
    try {
      const result = await P.testModel(state.wizard.providerId, { apiKey: state.wizard.key, baseUrl: state.wizard.baseUrl, model: state.wizard.model });
      showLine($("modelResult"), `It works: “${result.message}” (${(result.ms / 1000).toFixed(1)}s).`, "ok");
    } catch (error) {
      showLine($("modelResult"), error.message, "bad");
    } finally {
      button.disabled = false;
      button.textContent = "Send a test prompt";
    }
  };

  const finishWizard = async () => {
    const { providerId, key, baseUrl, model } = state.wizard;
    const meta = P.PROVIDERS[providerId];
    state.providers[providerId] = {
      ...(state.providers[providerId] || {}),
      apiKey: meta.needsKey ? key : "",
      baseUrl: meta.needsKey ? "" : baseUrl,
      model,
      testedAt: AI.nowIso(),
      updatedAt: AI.nowIso()
    };
    await saveProviders();
    await saveSettings({ activeProvider: providerId, models: { ...(state.settings.models || {}), [providerId]: model } });
    $("doneTitle").textContent = `${meta.short} is connected with ${model}`;
    setStep(5);
    renderProviders();
  };

  const openWizard = (providerId = "", step = 1) => {
    $("wizard").hidden = false;
    renderChoices();
    if (providerId) {
      const meta = P.PROVIDERS[providerId];
      const config = state.providers[providerId] || {};
      state.wizard = { step, providerId, key: config.apiKey || "", baseUrl: config.baseUrl || meta.defaultBaseUrl || "", models: [], model: state.settings.models?.[providerId] || config.model || "" };
      if (step === 4) {
        setStep(4);
        showLine($("modelResult"), "Loading models…", "info");
        P.listModels(providerId, config).then((models) => {
          state.wizard.models = models;
          $("modelResult").hidden = true;
          renderModels();
        }).catch((error) => showLine($("modelResult"), error.message, "bad"));
        return;
      }
    } else {
      state.wizard = { step: 1, providerId: "", key: "", baseUrl: "", models: [], model: "" };
    }
    setStep(state.wizard.step || step);
    $("wizard").scrollIntoView({ behavior: "smooth", block: "start" });
  };

  $("addProvider").addEventListener("click", () => openWizard());
  $("wizardClose").addEventListener("click", () => {
    $("wizard").hidden = true;
  });
  $("wizardDone").addEventListener("click", () => {
    $("wizard").hidden = true;
  });
  $("toStep3").addEventListener("click", () => setStep(3));
  $("back2").addEventListener("click", () => setStep(2));
  $("back3").addEventListener("click", () => setStep(3));
  $("testConnection").addEventListener("click", testConnection);
  $("keyInput").addEventListener("keydown", (event) => {
    if (event.key === "Enter") testConnection();
  });
  $("toggleKey").addEventListener("click", () => {
    const input = $("keyInput");
    input.type = input.type === "password" ? "text" : "password";
    $("toggleKey").textContent = input.type === "password" ? "Show" : "Hide";
  });
  $("modelSearch").addEventListener("input", renderModels);
  $("freeOnly").addEventListener("change", renderModels);
  $("testModel").addEventListener("click", testWizardModel);
  $("finishWizard").addEventListener("click", finishWizard);

  // ------------------------------------------------------------ behaviour

  const bindSetting = (id, key) => {
    const input = $(id);
    input.addEventListener("change", () => saveSettings({ [key]: input.type === "checkbox" ? input.checked : input.value }));
  };

  const renderBehaviour = () => {
    $("setAutoRun").checked = state.settings.autoRunPresets !== false;
    $("setToast").checked = state.settings.showPresetToast !== false;
    $("setAllowJs").checked = state.settings.allowJavaScript !== false;
    $("setTextSnippets").checked = state.settings.includeTextSnippets !== false;
    $("setScanDetail").value = state.settings.scanDetail || "standard";
    $("setChromePresetSync").checked = state.settings.syncPresetsWithChrome !== false;
    $("setChromeHiddenSync").checked = state.settings.syncHiddenWithChrome !== false;
    $("clientIdInput").value = state.settings.googleClientId || "";
  };

  bindSetting("setAutoRun", "autoRunPresets");
  bindSetting("setToast", "showPresetToast");
  bindSetting("setAllowJs", "allowJavaScript");
  bindSetting("setTextSnippets", "includeTextSnippets");
  bindSetting("setScanDetail", "scanDetail");

  let jsRunnerTimer = 0;
  const refreshJsRunner = async () => {
    clearTimeout(jsRunnerTimer);
    try {
      const status = await send("SIMPL_AI_JS_RUNNER_STATUS");
      const text = $("jsRunnerText");
      if (status.ready) {
        text.textContent = "On: JavaScript changes run on every site, through Chrome's user scripts.";
        $("enableUserScripts").hidden = true;
        $("userScriptsSteps").hidden = true;
      } else {
        text.textContent = status.granted
          ? "Almost there: Chrome still needs “Allow user scripts” turned on for Simpl."
          : "JavaScript changes are off. Simpl still changes pages with styles and its built-in actions, which covers most requests. Turn on user scripts to let presets run JavaScript too.";
        $("enableUserScripts").hidden = status.granted;
        $("userScriptsSteps").hidden = !status.granted;
        if (!document.hidden && !$("tab-ai").hidden) jsRunnerTimer = setTimeout(() => refreshJsRunner().catch(() => {}), 4000);
      }
    } catch {
      $("jsRunnerText").textContent = "Could not check the JavaScript runner.";
    }
  };

  $("enableUserScripts").addEventListener("click", async () => {
    try {
      await chrome.permissions.request({ permissions: ["userScripts"] });
    } catch {
      // Some Chrome versions only allow this permission at install time.
    }
    $("userScriptsSteps").hidden = false;
    refreshJsRunner().catch(() => {});
  });

  const renderHistory = async () => {
    const data = await chrome.storage.local.get(KEYS.history);
    const list = $("historyList");
    list.replaceChildren();
    const entries = (data[KEYS.history] || []).slice(0, 8);
    for (const entry of entries) {
      const li = document.createElement("li");
      const title = document.createElement("strong");
      title.textContent = entry.title || entry.request;
      const sub = document.createElement("small");
      let host = "";
      try {
        host = new URL(entry.url).hostname;
      } catch {
        // ignore
      }
      sub.textContent = `${host} · ${P.PROVIDERS[entry.providerId]?.short || ""} · ${formatDate(entry.at)}`;
      li.append(title, sub);
      li.title = entry.request;
      list.append(li);
    }
    if (!entries.length) {
      const li = document.createElement("li");
      li.className = "hint";
      li.textContent = "Nothing yet.";
      list.append(li);
    }
  };

  // ------------------------------------------------------------ presets

  const categoryFilter = $("presetCategory");
  for (const category of AI.CATEGORIES) categoryFilter.append(new Option(category, category));

  const renderPresets = () => {
    const holder = $("presetGroups");
    holder.replaceChildren();
    const query = $("presetSearch").value.trim().toLowerCase();
    const category = categoryFilter.value;
    const all = AI.livePresets(state.presets);
    const badge = $("presetCountBadge");
    badge.hidden = !all.length;
    badge.textContent = all.length;
    const filtered = all.filter((preset) =>
      (!category || preset.category === category) &&
      (!query || [preset.title, preset.description, preset.request, preset.scope?.host, preset.category].join(" ").toLowerCase().includes(query)));
    $("presetsEmpty").hidden = all.length > 0;
    const groups = new Map();
    for (const preset of filtered) {
      const host = preset.scope?.host || "unknown";
      if (!groups.has(host)) groups.set(host, []);
      groups.get(host).push(preset);
    }
    for (const [host, presets] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const group = document.createElement("section");
      group.className = "preset-group";
      const h = document.createElement("h3");
      h.textContent = host;
      const count = document.createElement("span");
      count.className = "count";
      count.textContent = presets.length;
      h.append(count);
      group.append(h);
      for (const preset of presets.sort((a, b) => a.title.localeCompare(b.title))) group.append(presetCard(preset));
      holder.append(group);
    }
    if (all.length && !filtered.length) {
      const p = document.createElement("p");
      p.className = "hint";
      p.textContent = "No presets match your search.";
      holder.append(p);
    }
  };

  const presetCard = (preset) => {
    const fragment = $("presetCardTemplate").content.cloneNode(true);
    const card = fragment.querySelector(".preset-card");
    const status = state.status[preset.id];
    const broken = status && !status.ok;
    fragment.querySelector(".p-title").textContent = preset.title;
    fragment.querySelector(".p-category").textContent = preset.category;
    fragment.querySelector(".p-js").hidden = !preset.js;
    fragment.querySelector(".p-review").hidden = !preset.needsReview;
    fragment.querySelector(".p-broken").hidden = !broken;
    fragment.querySelector(".p-description").textContent = preset.description || preset.request || "";
    const parts = [
      AI.describeScope(preset.scope),
      `${preset.actions.length} action${preset.actions.length === 1 ? "" : "s"}${preset.css ? " + CSS" : ""}${preset.js ? " + JS" : ""}`,
      preset.autoRun ? "applies automatically" : "manual",
      status ? `last run ${formatDate(status.at)}${broken ? ` (${status.errors?.[0] || `${status.unmatched} missing`})` : " OK"}` : "not run yet"
    ];
    if (preset.repairedAt) parts.push(`repaired ${formatDate(preset.repairedAt)}`);
    fragment.querySelector(".p-meta").textContent = parts.join(" · ");
    card.classList.toggle("disabled", !preset.enabled);
    const enabled = fragment.querySelector(".p-enabled");
    enabled.checked = preset.enabled;
    enabled.addEventListener("change", async () => {
      state.presets[preset.id] = { ...preset, enabled: enabled.checked, updatedAt: AI.nowIso() };
      await savePresets();
    });
    fragment.querySelector(".p-edit").addEventListener("click", () => openEditor(preset.id));
    fragment.querySelector(".p-duplicate").addEventListener("click", async () => {
      const copy = AI.duplicatePreset(preset);
      state.presets[copy.id] = copy;
      await savePresets();
      openEditor(copy.id);
    });
    fragment.querySelector(".p-export").addEventListener("click", () => {
      download(`simpl-preset-${slug(preset.title)}.json`, AI.exportPresets([preset]));
    });
    const repair = fragment.querySelector(".p-repair");
    repair.classList.toggle("primary", Boolean(broken));
    repair.addEventListener("click", () => startRepair(preset.id));
    fragment.querySelector(".p-delete").addEventListener("click", async () => {
      if (!confirm(`Delete “${preset.title}”? This also removes it from your other computers.`)) return;
      state.presets[preset.id] = { id: preset.id, deleted: true, updatedAt: AI.nowIso() };
      await savePresets();
    });
    return fragment;
  };

  $("presetSearch").addEventListener("input", renderPresets);
  categoryFilter.addEventListener("change", renderPresets);

  $("exportPresets").addEventListener("click", () => {
    const list = AI.livePresets(state.presets);
    if (!list.length) {
      showLine($("presetMessage"), "There are no presets to export yet.", "info");
      return;
    }
    download(`simpl-presets-${new Date().toISOString().slice(0, 10)}.json`, AI.exportPresets(list));
  });

  $("importPresets").addEventListener("change", async () => {
    const input = $("importPresets");
    const file = input.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const imported = AI.parsePresetImport(data, state.presets);
      for (const preset of imported) state.presets[preset.id] = preset;
      await savePresets();
      const withJs = imported.filter((preset) => preset.js).length;
      showLine($("presetMessage"), `Imported ${imported.length} preset${imported.length === 1 ? "" : "s"}.${withJs ? ` ${withJs} contain${withJs === 1 ? "s" : ""} JavaScript and won't run until you open Edit and review the code.` : ""}`, withJs ? "info" : "ok");
    } catch (error) {
      showLine($("presetMessage"), error.message || "That file could not be imported.", "bad");
    } finally {
      input.value = "";
    }
  });

  // Editor
  const dialog = $("presetDialog");
  let editingId = "";
  $("editCategory").append(...AI.CATEGORIES.map((c) => new Option(c, c)));

  const openEditor = (id) => {
    const preset = state.presets[id];
    if (!preset || preset.deleted) return;
    editingId = id;
    $("editTitle").value = preset.title;
    $("editCategory").value = preset.category;
    $("editDescription").value = preset.description || "";
    $("editHost").value = preset.scope.host;
    $("editPath").value = preset.scope.pathPrefix || "";
    $("editSubdomains").checked = preset.scope.includeSubdomains !== false;
    $("editEnabled").checked = preset.enabled;
    $("editAutoRun").checked = preset.autoRun;
    $("editPersist").checked = preset.persist !== false;
    $("editActions").value = JSON.stringify(preset.actions, null, 2);
    $("editCss").value = preset.css || "";
    $("editJs").value = preset.js || "";
    $("editUndoJs").value = preset.undoJs || "";
    $("editError").hidden = true;
    $("restoreVersion").hidden = !preset.history?.length;
    $("dialogSave").textContent = preset.needsReview ? "I've reviewed the JavaScript, save" : "Save changes";
    $("restoreVersion").title = preset.history?.[0] ? `${preset.history[0].reason}, ${formatDate(preset.history[0].savedAt)}` : "";
    dialog.showModal();
  };

  const closeEditor = () => dialog.close();
  $("dialogClose").addEventListener("click", closeEditor);
  $("dialogCancel").addEventListener("click", closeEditor);

  $("restoreVersion").addEventListener("click", () => {
    const preset = state.presets[editingId];
    const previous = preset?.history?.[0];
    if (!previous) return;
    $("editActions").value = JSON.stringify(previous.actions, null, 2);
    $("editCss").value = previous.css || "";
    $("editJs").value = previous.js || "";
    $("editUndoJs").value = previous.undoJs || "";
    $("editError").hidden = false;
    $("editError").textContent = "Previous version loaded. Press “Save changes” to keep it.";
  });

  $("presetForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const preset = state.presets[editingId];
    if (!preset) return;
    let actions;
    try {
      actions = JSON.parse($("editActions").value || "[]");
      if (!Array.isArray(actions)) throw new Error("Actions must be a JSON array.");
    } catch (error) {
      $("editError").hidden = false;
      $("editError").textContent = `Actions are not valid JSON: ${error.message}`;
      return;
    }
    const { plan } = AI.normalizePlan({ actions, css: $("editCss").value, js: $("editJs").value, undoJs: $("editUndoJs").value });
    const dropped = actions.length - plan.actions.length - actions.filter((a) => a?.type === "css").length;
    const codeChanged = JSON.stringify(plan.actions) !== JSON.stringify(preset.actions) || plan.css !== preset.css || plan.js !== preset.js || plan.undoJs !== preset.undoJs;
    const restored = !$("editError").hidden && /Previous version loaded/.test($("editError").textContent);
    const history = codeChanged
      ? (restored ? (preset.history || []).slice(1) : [AI.snapshotForHistory(preset, "Before manual edit"), ...(preset.history || [])].slice(0, 3))
      : preset.history;
    state.presets[editingId] = AI.normalizePreset({
      ...preset,
      title: $("editTitle").value.trim() || preset.title,
      category: $("editCategory").value,
      description: $("editDescription").value.trim(),
      scope: { host: $("editHost").value, includeSubdomains: $("editSubdomains").checked, pathPrefix: $("editPath").value.trim() },
      enabled: $("editEnabled").checked,
      autoRun: $("editAutoRun").checked,
      persist: $("editPersist").checked,
      actions: plan.actions,
      css: plan.css,
      js: plan.js,
      undoJs: plan.undoJs,
      history,
      needsReview: false, // the user has now seen and saved the code
      updatedAt: AI.nowIso()
    });
    await savePresets();
    if (dropped > 0) {
      $("editError").hidden = false;
      $("editError").textContent = `Saved. ${dropped} action${dropped === 1 ? " was" : "s were"} not valid and left out: ${plan.warnings.join(" ")}`;
      return;
    }
    closeEditor();
  });

  // Repair
  const repairDialog = $("repairDialog");

  const startRepair = async (id) => {
    const preset = state.presets[id];
    if (!preset) return;
    state.repair = { id, tabId: 0, plan: null, modId: "" };
    $("repairTitle").textContent = `Repairing “${preset.title}”`;
    $("repairBody").hidden = true;
    $("repairTest").hidden = true;
    $("repairTestButton").disabled = true;
    $("repairSave").disabled = true;
    repairDialog.showModal();
    const status = $("repairStatus");
    try {
      showLine(status, `Opening ${preset.scope.host} to rescan it…`, "info");
      const tab = await send("SIMPL_AI_TAB_FOR_PRESET", { presetId: id });
      if (!tab.ok) throw new Error(tab.error);
      state.repair.tabId = tab.tabId;
      showLine(status, "Scanning the page and asking the AI for a fix…", "info");
      const response = await send("SIMPL_AI_GENERATE", { tabId: tab.tabId, mode: "repair", presetId: id });
      if (!response.ok) throw new Error(response.error || "Repair failed.");
      state.repair.plan = response.plan;
      if (response.empty) {
        showLine(status, response.plan.question || "The AI could not find a fix. The site may have removed what this preset changed.", "bad");
        return;
      }
      showLine(status, `Fix ready (${P.PROVIDERS[response.provider]?.short} · ${response.model}). Test it on the page, then save.`, "ok");
      $("repairSummary").textContent = response.plan.summary || response.plan.description || "";
      const view = (p) => JSON.stringify({ actions: p.actions, css: p.css || undefined, js: p.js || undefined }, null, 1);
      $("repairBefore").textContent = view(preset);
      $("repairAfter").textContent = view(response.plan);
      $("repairBody").hidden = false;
      $("repairTestButton").disabled = false;
      $("repairSave").disabled = false;
    } catch (error) {
      showLine(status, error.message, "bad");
    }
  };

  $("repairTestButton").addEventListener("click", async () => {
    const repair = state.repair;
    if (!repair?.plan) return;
    try {
      if (repair.wasActive === undefined) {
        const listed = await chrome.tabs.sendMessage(repair.tabId, { type: "SIMPL_AI_LIST_ACTIVE" }).catch(() => null);
        repair.wasActive = Boolean(listed?.active?.some((mod) => mod.presetId === repair.id));
      }
      await chrome.tabs.sendMessage(repair.tabId, { type: "SIMPL_AI_UNDO_PRESET", presetId: repair.id });
      if (repair.modId) await chrome.tabs.sendMessage(repair.tabId, { type: "SIMPL_AI_UNDO", modId: repair.modId });
      const result = await chrome.tabs.sendMessage(repair.tabId, { type: "SIMPL_AI_APPLY", plan: repair.plan, label: "Repair test", kind: "preview" });
      repair.modId = result.modId;
      const report = result.report;
      const total = report.actions.length;
      const found = report.actions.filter((a) => a.matched).length;
      showLine($("repairTest"), report.ok ? `Works: all ${total} parts found. Check the page tab to confirm it looks right.` : `${found} of ${total} parts found${report.errors[0] ? `. ${report.errors[0]}` : ""}.`, report.ok ? "ok" : "bad");
      chrome.tabs.update(repair.tabId, { active: true }).catch(() => {});
    } catch (error) {
      showLine($("repairTest"), error.message || "Could not test on the page.", "bad");
    }
  });

  $("repairSave").addEventListener("click", async () => {
    const repair = state.repair;
    const current = state.presets[repair?.id];
    if (!repair?.plan || !current) return;
    state.presets[repair.id] = AI.normalizePreset({
      ...current,
      actions: repair.plan.actions,
      css: repair.plan.css,
      js: repair.plan.js,
      undoJs: repair.plan.undoJs,
      persist: repair.plan.persist,
      history: [AI.snapshotForHistory(current, "Before AI repair"), ...(current.history || [])].slice(0, 3),
      repairedAt: AI.nowIso(),
      updatedAt: AI.nowIso()
    });
    delete state.status[repair.id];
    if (repair.modId && repair.tabId) {
      await chrome.tabs.sendMessage(repair.tabId, { type: "SIMPL_AI_UNDO", modId: repair.modId }).catch(() => {});
    }
    await chrome.storage.local.set({ [KEYS.presets]: state.presets, [KEYS.presetStatus]: state.status });
    repairDialog.close();
  });

  $("repairClose").addEventListener("click", async () => {
    const repair = state.repair;
    if (repair?.modId && repair.tabId) {
      await chrome.tabs.sendMessage(repair.tabId, { type: "SIMPL_AI_UNDO", modId: repair.modId }).catch(() => {});
      if (repair.wasActive) {
        await chrome.tabs.sendMessage(repair.tabId, { type: "SIMPL_AI_RUN_PRESET", presetId: repair.id }).catch(() => {});
      }
    }
    repairDialog.close();
  });

  // ------------------------------------------------------------ sync

  const refreshSync = async () => {
    const status = await send("SIMPL_AI_SYNC_STATUS");
    const meta = status.chrome;
    const budget = 90 * 1024;
    const size = meta?.size || 0;
    $("chromeMeter").style.width = `${Math.min(100, Math.round((size / budget) * 100))}%`;
    $("chromeMeter").classList.toggle("over", Boolean(meta?.overflow));
    const count = AI.livePresets(state.presets).length;
    $("chromeSyncText").textContent = state.settings.syncPresetsWithChrome === false
      ? "Presets are not synced through Chrome."
      : meta?.overflow
        ? `Your presets (${Math.round(size / 1024)} KB) are too big for Chrome Sync. Connect Google Drive to sync them.`
        : `${count} preset${count === 1 ? "" : "s"}, ${Math.round(size / 1024)} KB of ${Math.round(budget / 1024)} KB${meta?.updatedAt ? ` · synced ${formatDate(meta.updatedAt)}` : ""}.`;

    const hidden = await send("SIMPL_SITES_SYNC_STATUS").catch(() => null);
    $("hiddenSyncText").textContent = state.settings.syncHiddenWithChrome === false
      ? "Hidden elements stay on this computer."
      : !hidden
        ? ""
        : hidden.overflow
          ? `You have too many hidden elements (${Math.round((hidden.size || 0) / 1024)} KB) for the space Chrome Sync has left. They stay on this computer until some are removed.`
          : `${hidden.size ? `${Math.round(hidden.size / 1024)} KB synced` : "Nothing synced yet"}${hidden.names === false ? " (without names, to fit)" : ""}${hidden.updatedAt ? ` · ${formatDate(hidden.updatedAt)}` : ""}.`;

    const drive = status.drive || {};
    $("driveConnected").hidden = !drive.connected;
    $("driveDisconnected").hidden = Boolean(drive.connected);
    $("driveNeedsClient").hidden = status.hasClientId;
    $("driveAccount").textContent = drive.email ? `Connected as ${drive.email}` : "Connected";
    $("driveStatus").textContent = drive.lastSyncAt
      ? `Last synced ${formatDate(drive.lastSyncAt)} · ${drive.presetCount ?? 0} presets · ${Math.round((drive.size || 0) / 1024)} KB. Syncs automatically every 30 minutes and after changes.`
      : "Not synced yet.";
    $("driveError").hidden = !drive.lastError;
    $("driveError").textContent = drive.lastError ? `Last sync problem: ${drive.lastError}` : "";
    $("redirectUrl").value = status.redirectUrl;

    const vault = status.vault;
    const on = state.settings.syncKeysEncrypted && vault;
    $("keySyncOn").hidden = !on;
    $("keySyncUnlock").hidden = on || !status.encryptedKeys;
    $("keySyncOff").hidden = on || status.encryptedKeys;
  };

  $("setChromeHiddenSync").addEventListener("change", async () => {
    await saveSettings({ syncHiddenWithChrome: $("setChromeHiddenSync").checked });
    await send("SIMPL_SITES_SYNC_NOW").catch(() => {});
    refreshSync().catch(() => {});
  });

  $("setChromePresetSync").addEventListener("change", async () => {
    await saveSettings({ syncPresetsWithChrome: $("setChromePresetSync").checked });
    await send("SIMPL_AI_SYNC_NOW").catch(() => {});
    refreshSync().catch(() => {});
  });

  $("driveConnect").addEventListener("click", async () => {
    const button = $("driveConnect");
    $("driveError").hidden = true;
    try {
      const granted = await chrome.permissions.request({ permissions: ["identity"] });
      if (!granted) throw new Error("Simpl needs permission to open Google sign-in.");
      button.disabled = true;
      button.textContent = "Waiting for Google…";
      const result = await send("SIMPL_AI_DRIVE_CONNECT");
      if (!result.ok) throw new Error(result.error || "Could not connect.");
    } catch (error) {
      $("driveError").hidden = false;
      $("driveError").textContent = error.message;
    } finally {
      button.disabled = false;
      button.textContent = "Connect Google account";
      refreshSync().catch(() => {});
    }
  });

  $("driveSyncNow").addEventListener("click", async () => {
    const button = $("driveSyncNow");
    button.disabled = true;
    button.textContent = "Syncing…";
    try {
      const result = await send("SIMPL_AI_SYNC_NOW");
      if (!result.ok) throw new Error(result.error);
    } catch (error) {
      $("driveError").hidden = false;
      $("driveError").textContent = error.message;
    } finally {
      button.disabled = false;
      button.textContent = "Sync now";
      refreshSync().catch(() => {});
    }
  });

  $("driveDisconnect").addEventListener("click", async () => {
    await send("SIMPL_AI_DRIVE_DISCONNECT", { deleteRemote: $("driveDeleteRemote").checked });
    refreshSync().catch(() => {});
  });

  $("copyRedirect").addEventListener("click", () => {
    navigator.clipboard.writeText($("redirectUrl").value).then(() => {
      $("copyRedirect").textContent = "Copied";
      setTimeout(() => {
        $("copyRedirect").textContent = "Copy";
      }, 1500);
    }).catch(() => $("redirectUrl").select());
  });

  $("saveClientId").addEventListener("click", async () => {
    const value = $("clientIdInput").value.trim();
    if (value && !/\.apps\.googleusercontent\.com$/.test(value)) {
      $("driveError").hidden = false;
      $("driveError").textContent = "That doesn't look like a Google OAuth client ID (it should end with .apps.googleusercontent.com).";
      return;
    }
    await saveSettings({ googleClientId: value });
    $("saveClientId").textContent = "Saved";
    setTimeout(() => {
      $("saveClientId").textContent = "Save client ID";
    }, 1500);
    refreshSync().catch(() => {});
  });

  const keyMessage = (text, kind) => showLine($("keySyncMessage"), text, kind);

  $("enableKeySync").addEventListener("click", async () => {
    const one = $("passphrase").value;
    const two = $("passphrase2").value;
    if (one !== two) {
      keyMessage("The two passphrases don't match.", "bad");
      return;
    }
    try {
      keyMessage("Encrypting…", "info");
      const vault = await C.deriveKey(one);
      await chrome.storage.local.set({ [KEYS.keyVault]: vault });
      await saveSettings({ syncKeysEncrypted: true });
      await send("SIMPL_AI_KEYS_PUSH");
      $("passphrase").value = "";
      $("passphrase2").value = "";
      keyMessage("Done. On your other computer, open Simpl → Settings → Sync and enter the same passphrase.", "ok");
    } catch (error) {
      keyMessage(error.message, "bad");
    }
    refreshSync().catch(() => {});
  });

  $("unlockKeys").addEventListener("click", async () => {
    try {
      keyMessage("Unlocking…", "info");
      const blob = (await chrome.storage.sync.get(KEYS.encryptedKeys))[KEYS.encryptedKeys];
      const vault = await C.deriveKey($("unlockPassphrase").value, blob?.salt);
      await C.decryptJson(vault, blob); // throws on a wrong passphrase
      await chrome.storage.local.set({ [KEYS.keyVault]: vault });
      await saveSettings({ syncKeysEncrypted: true });
      await send("SIMPL_AI_KEYS_APPLY");
      $("unlockPassphrase").value = "";
      keyMessage("Keys unlocked on this computer.", "ok");
      await loadLocal();
      renderProviders();
    } catch (error) {
      keyMessage(error.message, "bad");
    }
    refreshSync().catch(() => {});
  });

  $("disableKeySync").addEventListener("click", async () => {
    if (!confirm("Stop syncing API keys? The encrypted copy is removed from sync; keys stay on each computer that already has them.")) return;
    await saveSettings({ syncKeysEncrypted: false });
    await chrome.storage.local.remove(KEYS.keyVault);
    await chrome.storage.sync.remove(KEYS.encryptedKeys);
    keyMessage("Key sync is off.", "ok");
    refreshSync().catch(() => {});
  });

  // ------------------------------------------------------------ live updates

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area === "local" && (changes[KEYS.presets] || changes[KEYS.presetStatus] || changes[KEYS.providers])) {
      await loadLocal();
      renderPresets();
      renderProviders();
    }
    if (area === "local" && changes[KEYS.history]) renderHistory().catch(() => {});
    if (area === "local" && changes[KEYS.driveState] && !$("tab-sync").hidden) refreshSync().catch(() => {});
    if (area === "sync" && changes[KEYS.settings]) {
      await loadSettings();
      renderBehaviour();
      renderProviders();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !$("tab-ai").hidden) refreshJsRunner().catch(() => {});
  });

  const init = async () => {
    await Promise.all([loadSettings(), loadLocal()]);
    renderBehaviour();
    renderProviders();
    renderPresets();
    renderHistory().catch(() => {});
    route();
    if (location.hash.startsWith("#ai") && !configuredProviders().length) openWizard();
  };

  init();
})();
