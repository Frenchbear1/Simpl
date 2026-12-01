(() => {
  "use strict";

  const AI = window.SimplAI;
  const { PROVIDERS } = window.SimplAIProviders;
  const { KEYS } = AI;
  const $ = (id) => document.getElementById(id);

  const els = {
    siteLabel: $("siteLabel"),
    providerChip: $("providerChip"),
    setupCard: $("setupCard"),
    blockedCard: $("blockedCard"),
    blockedText: $("blockedText"),
    composer: $("composer"),
    requestInput: $("requestInput"),
    focusChip: $("focusChip"),
    focusText: $("focusText"),
    clearFocus: $("clearFocus"),
    contextMode: $("contextMode"),
    scanDetail: $("scanDetail"),
    scanDetailTitle: $("scanDetailTitle"),
    scanSelectAll: $("scanSelectAll"),
    scanItems: $("scanItems"),
    scanOutline: $("scanOutline"),
    scanActions: $("scanActions"),
    scanSelectedCount: $("scanSelectedCount"),
    scanAsk: $("scanAsk"),
    scanRemove: $("scanRemove"),
    retryFull: $("retryFull"),
    scanButton: $("scanButton"),
    generateButton: $("generateButton"),
    busy: $("busy"),
    busyText: $("busyText"),
    composerError: $("composerError"),
    scanCard: $("scanCard"),
    scanStats: $("scanStats"),
    scanRaw: $("scanRaw"),
    resultCard: $("resultCard"),
    resultKicker: $("resultKicker"),
    resultTitle: $("resultTitle"),
    resultCategory: $("resultCategory"),
    resultSummary: $("resultSummary"),
    resultQuestion: $("resultQuestion"),
    resultWarnings: $("resultWarnings"),
    jsNotice: $("jsNotice"),
    jsRisks: $("jsRisks"),
    resultActions: $("resultActions"),
    cssBlock: $("cssBlock"),
    resultCss: $("resultCss"),
    jsBlock: $("jsBlock"),
    resultJs: $("resultJs"),
    resultMeta: $("resultMeta"),
    previewRow: $("previewRow"),
    previewButton: $("previewButton"),
    appliedRow: $("appliedRow"),
    applyReport: $("applyReport"),
    undoPreview: $("undoPreview"),
    saveButton: $("saveButton"),
    fixButton: $("fixButton"),
    repairRow: $("repairRow"),
    repairReport: $("repairReport"),
    discardRepair: $("discardRepair"),
    saveRepair: $("saveRepair"),
    refineBlock: $("refineBlock"),
    refineInput: $("refineInput"),
    refineButton: $("refineButton"),
    saveForm: $("saveForm"),
    saveTitle: $("saveTitle"),
    saveCategory: $("saveCategory"),
    saveDescription: $("saveDescription"),
    saveHost: $("saveHost"),
    saveSubdomains: $("saveSubdomains"),
    savePathOnly: $("savePathOnly"),
    savePath: $("savePath"),
    saveAutoRun: $("saveAutoRun"),
    cancelSave: $("cancelSave"),
    activeCard: $("activeCard"),
    activeList: $("activeList"),
    undoAll: $("undoAll"),
    reloadHint: $("reloadHint"),
    reloadTab: $("reloadTab"),
    presetsCard: $("presetsCard"),
    presetList: $("presetList"),
    presetEmpty: $("presetEmpty"),
    presetTemplate: $("presetTemplate"),
    managePresets: $("managePresets"),
    openSettings: $("openSettings"),
    openSync: $("openSync"),
    openSetup: $("openSetup")
  };

  const state = {
    tabId: 0,
    url: "",
    host: "",
    editable: false,
    providerReady: false,
    providerLabel: "",
    result: null, // { plan, meta, mode, request, presetId, conversation }
    applied: null, // { modId, report }
    presets: [],
    status: {},
    active: [],
    focusPresetId: "",
    busy: false,
    contextMode: "focused",
    focus: [], // [{ selector, label }] elements picked in the scan view
    scan: null,
    scanCategory: "",
    picked: new Map() // selector -> label
  };

  const send = async (type, payload = {}) => {
    const response = await chrome.runtime.sendMessage({ type, ...payload });
    if (!response) throw new Error("Simpl did not answer. Try again.");
    return response;
  };

  const toTab = async (type, payload = {}) => {
    if (!state.tabId) throw new Error("No tab.");
    await send("SIMPL_AI_ENSURE_CONTENT", { tabId: state.tabId });
    const response = await chrome.tabs.sendMessage(state.tabId, { type, ...payload });
    if (!response) throw new Error("The page did not answer. Reload it and try again.");
    return response;
  };

  const openOptions = (hash = "ai") => {
    chrome.tabs.create({ url: chrome.runtime.getURL(`options.html#${hash}`) });
  };

  const setBusy = (text) => {
    state.busy = Boolean(text);
    els.busy.hidden = !text;
    els.busyText.textContent = text || "";
    for (const button of [els.generateButton, els.scanButton, els.previewButton, els.refineButton, els.fixButton]) {
      button.disabled = Boolean(text) || (!state.editable && button !== els.refineButton);
    }
    if (!text) updateComposerState();
  };

  const showError = (error) => {
    els.composerError.hidden = !error;
    els.composerError.textContent = error ? (error.message || String(error)) : "";
  };

  // ------------------------------------------------------------ provider

  const refreshProvider = async () => {
    const [syncData, localData] = await Promise.all([
      chrome.storage.sync.get(KEYS.settings),
      chrome.storage.local.get(KEYS.providers)
    ]);
    const settings = { ...AI.DEFAULT_SETTINGS, ...(syncData[KEYS.settings] || {}) };
    const providers = localData[KEYS.providers] || {};
    const meta = PROVIDERS[settings.activeProvider];
    const config = providers[settings.activeProvider] || {};
    const model = settings.models?.[settings.activeProvider] || config.model;
    state.contextMode = settings.contextMode === "full" ? "full" : "focused";
    els.contextMode.value = state.contextMode;
    state.providerReady = Boolean(meta && model && (!meta.needsKey || config.apiKey));
    state.providerLabel = meta ? `${meta.short} · ${model || "no model"}` : "";
    els.providerChip.textContent = state.providerReady ? state.providerLabel : meta ? `Finish ${meta.short} setup` : "Set up AI";
    els.providerChip.classList.toggle("ok", state.providerReady);
    els.setupCard.hidden = state.providerReady;
    updateComposerState();
  };

  const updateComposerState = () => {
    const ready = state.providerReady && state.editable && !state.busy;
    els.generateButton.disabled = !ready || !els.requestInput.value.trim();
    els.scanButton.disabled = !state.editable || state.busy;
    els.composer.classList.toggle("disabled", !state.providerReady);
  };

  // ------------------------------------------------------------ tab

  // "sidepanel.html?tab=<id>" pins the panel to one tab (used when it is opened as a page).
  const pinnedTabId = Number(new URLSearchParams(location.search).get("tab")) || 0;

  const refreshTab = async () => {
    const [tab] = pinnedTabId
      ? [await chrome.tabs.get(pinnedTabId).catch(() => null)]
      : await chrome.tabs.query({ active: true, currentWindow: true });
    const previousHost = state.host;
    state.tabId = tab?.id || 0;
    state.url = tab?.url || "";
    try {
      const parsed = new URL(state.url);
      state.host = parsed.hostname;
      state.editable = /^https?:$/.test(parsed.protocol) && !/^(chrome\.google\.com|chromewebstore\.google\.com)$/.test(parsed.hostname);
    } catch {
      state.host = "";
      state.editable = false;
    }
    els.siteLabel.textContent = state.editable ? AI.normalizeHost(state.host) : "This page can't be changed";
    els.blockedCard.hidden = state.editable;
    els.blockedText.textContent = "Open a normal website to change it. Browser pages and the Chrome Web Store can't be modified.";
    if (previousHost && previousHost !== state.host) {
      clearResult();
      setFocus([]);
      state.scan = null;
      els.scanCard.hidden = true;
    }
    updateComposerState();
    await Promise.all([refreshPresets(), refreshActive()]);
  };

  const refreshActive = async () => {
    state.active = [];
    if (state.editable && state.tabId) {
      try {
        const response = await chrome.tabs.sendMessage(state.tabId, { type: "SIMPL_AI_LIST_ACTIVE" });
        state.active = response?.active || [];
      } catch {
        state.active = [];
      }
    }
    renderActive();
    renderPresets();
  };

  const renderActive = () => {
    els.activeList.replaceChildren();
    const list = state.active;
    els.activeCard.hidden = !list.length;
    for (const mod of list) {
      const li = document.createElement("li");
      li.className = "item";
      const dot = document.createElement("span");
      dot.className = `status-dot ${mod.ok ? "active" : "broken"}`;
      const text = document.createElement("div");
      text.className = "item-text";
      const title = document.createElement("strong");
      title.className = "item-title";
      title.textContent = mod.label;
      const sub = document.createElement("small");
      sub.className = "item-sub";
      sub.textContent = `${mod.kind === "auto" ? "Saved preset, applied automatically" : mod.kind === "preset" ? "Saved preset" : "Preview"}${mod.hasJs ? " · JavaScript" : ""}${mod.unmatched ? ` · ${mod.unmatched} part${mod.unmatched === 1 ? "" : "s"} not found` : ""}`;
      text.append(title, sub);
      const undo = document.createElement("button");
      undo.type = "button";
      undo.className = "small";
      undo.textContent = "Undo";
      undo.addEventListener("click", async () => {
        const result = await toTab("SIMPL_AI_UNDO", { modId: mod.modId });
        if (state.applied?.modId === mod.modId) {
          state.applied = null;
          renderResultState();
        }
        els.reloadHint.hidden = !result?.needsReload;
        await refreshActive();
      });
      li.append(dot, text, undo);
      els.activeList.appendChild(li);
    }
  };

  // ------------------------------------------------------------ presets

  const refreshPresets = async () => {
    const data = await chrome.storage.local.get([KEYS.presets, KEYS.presetStatus]);
    state.presets = state.editable ? AI.presetsForUrl(data[KEYS.presets], state.url) : [];
    state.status = data[KEYS.presetStatus] || {};
    renderPresets();
  };

  const savePresetPatch = async (id, patch) => {
    const data = await chrome.storage.local.get(KEYS.presets);
    const map = data[KEYS.presets] || {};
    if (!map[id]) return;
    map[id] = { ...map[id], ...patch, updatedAt: AI.nowIso() };
    await chrome.storage.local.set({ [KEYS.presets]: map });
  };

  const renderPresets = () => {
    els.presetList.replaceChildren();
    els.presetEmpty.hidden = state.presets.length > 0;
    for (const preset of state.presets) {
      const fragment = els.presetTemplate.content.cloneNode(true);
      const li = fragment.querySelector(".preset");
      const status = state.status[preset.id];
      const active = state.active.some((mod) => mod.presetId === preset.id);
      const broken = status && !status.ok;
      const dot = fragment.querySelector(".status-dot");
      dot.classList.add(broken ? "broken" : active ? "active" : status?.ok ? "ok" : "idle");
      dot.title = broken ? "Some parts could not be found last time" : active ? "Active now" : "Saved";
      fragment.querySelector(".item-title").textContent = preset.title;
      const bits = [preset.category];
      if (!preset.enabled) bits.push("disabled");
      if (broken) bits.push(status.errors?.[0] ? "error last run" : `${status.unmatched} part${status.unmatched === 1 ? "" : "s"} missing`);
      if (preset.js) bits.push(preset.needsReview ? "JavaScript, review before use" : "JavaScript");
      fragment.querySelector(".item-sub").textContent = bits.join(" · ");
      li.title = preset.description || preset.request || "";
      const auto = fragment.querySelector(".preset-auto");
      auto.checked = preset.enabled && preset.autoRun;
      auto.addEventListener("change", () => savePresetPatch(preset.id, { autoRun: auto.checked, enabled: auto.checked ? true : preset.enabled }));
      const run = fragment.querySelector(".preset-run");
      const undo = fragment.querySelector(".preset-undo");
      run.textContent = active ? "Re-run" : "Run";
      undo.disabled = !active;
      run.addEventListener("click", async () => {
        try {
          const result = await toTab("SIMPL_AI_RUN_PRESET", { presetId: preset.id });
          if (!result.ok) throw new Error(result.error || "Could not run the preset.");
        } catch (error) {
          showError(error);
        }
        await refreshTab();
      });
      undo.addEventListener("click", async () => {
        const result = await toTab("SIMPL_AI_UNDO_PRESET", { presetId: preset.id });
        els.reloadHint.hidden = !result?.needsReload;
        await refreshActive();
      });
      const repair = fragment.querySelector(".preset-repair");
      repair.disabled = !state.providerReady;
      repair.classList.toggle("primary", Boolean(broken));
      repair.addEventListener("click", () => repairPreset(preset));
      if (state.focusPresetId === preset.id) {
        li.classList.add("focus");
        requestAnimationFrame(() => li.scrollIntoView({ block: "center", behavior: "smooth" }));
      }
      els.presetList.appendChild(fragment);
    }
  };

  // ------------------------------------------------------------ generate

  const describeAction = (action) => {
    const verbs = {
      hide: "Hide",
      show: "Show",
      remove: "Remove",
      style: "Restyle",
      addClass: "Add class",
      removeClass: "Remove class",
      setText: "Set text",
      setAttribute: "Set attr",
      removeAttribute: "Remove attr",
      click: action.repeat ? "Auto-click" : "Click",
      move: "Move",
      insertElement: "Insert",
      media: "Media",
      scroll: "Scroll"
    };
    let detail = action.selector || "";
    if (action.type === "style") detail += ` { ${Object.entries(action.styles).map(([k, v]) => `${k}: ${v}`).join("; ")} }`;
    if (action.type === "media") detail = `${action.op}${action.value !== undefined ? ` ${action.value}` : ""} on ${action.selector}`;
    if (action.type === "move") detail += ` → ${action.position} ${action.target}`;
    if (action.type === "insertElement") detail = `<${action.tag}> ${action.position} ${action.selector}`;
    if (action.type === "setText") detail += ` = "${AI.clampText(action.text, 40)}"`;
    return { verb: verbs[action.type] || action.type, detail, note: action.note || "" };
  };

  const clearResult = () => {
    state.result = null;
    state.applied = null;
    els.resultCard.hidden = true;
    els.saveForm.hidden = true;
  };

  const renderResult = () => {
    const result = state.result;
    if (!result) {
      els.resultCard.hidden = true;
      return;
    }
    const { plan, meta } = result;
    els.resultCard.hidden = false;
    els.resultKicker.textContent = result.mode === "repair" ? "Suggested repair" : "Suggested change";
    els.resultTitle.textContent = plan.title;
    els.resultCategory.textContent = plan.category;
    els.resultSummary.textContent = plan.summary || plan.description || "";
    els.resultQuestion.hidden = !plan.question;
    els.resultQuestion.textContent = plan.question;
    els.resultWarnings.replaceChildren();
    for (const warning of plan.warnings) {
      const li = document.createElement("li");
      li.textContent = warning;
      els.resultWarnings.appendChild(li);
    }
    els.resultWarnings.hidden = !plan.warnings.length;
    els.jsNotice.hidden = !plan.js;
    els.jsRisks.textContent = plan.jsRisks.length
      ? `Review it first: it ${plan.jsRisks.join(", ")}.`
      : "Open “JavaScript” below to review it. Simpl runs it only when you press the button.";
    els.resultActions.replaceChildren();
    plan.actions.forEach((action, index) => {
      const { verb, detail, note } = describeAction(action);
      const li = document.createElement("li");
      li.title = note ? `${note}\nClick to highlight on the page` : "Click to highlight on the page";
      const v = document.createElement("span");
      v.className = "verb";
      v.textContent = verb;
      const code = document.createElement("code");
      code.textContent = detail;
      const hit = document.createElement("span");
      hit.className = "hit";
      const entry = state.applied?.report?.actions?.[index];
      if (entry) {
        hit.textContent = entry.error ? "invalid" : entry.matched ? `${entry.matched} found` : action.optional ? "optional" : "not found";
        hit.classList.toggle("miss", !entry.matched && !action.optional);
      }
      li.append(v, code, hit);
      if (action.selector) {
        li.addEventListener("click", () => toTab("SIMPL_AI_FLASH", { selector: action.selector }).catch(() => {}));
      }
      els.resultActions.appendChild(li);
    });
    els.cssBlock.hidden = !plan.css;
    els.resultCss.textContent = plan.css;
    els.jsBlock.hidden = !plan.js;
    els.resultJs.textContent = plan.undoJs ? `${plan.js}\n\n// ---- undo ----\n${plan.undoJs}` : plan.js;
    const bits = [];
    if (meta?.provider) bits.push(`${PROVIDERS[meta.provider]?.short || meta.provider} · ${meta.model}`);
    if (meta?.ms) bits.push(`${(meta.ms / 1000).toFixed(1)}s`);
    if (meta?.promptChars) bits.push(`about ${Math.round(meta.promptChars / 4).toLocaleString()} tokens sent`);
    if (meta?.contextMode) bits.push(meta.focusCount ? `${meta.focusCount} selected element${meta.focusCount === 1 ? "" : "s"}` : meta.contextMode === "full" ? "whole page" : "relevant parts only");
    els.resultMeta.textContent = bits.join(" · ");
    els.retryFull.hidden = !(meta?.contextMode === "focused" || meta?.focusCount);
    renderResultState();
  };

  const renderResultState = () => {
    const result = state.result;
    if (!result) return;
    const empty = !result.plan.actions.length && !result.plan.css && !result.plan.js;
    const applied = Boolean(state.applied);
    const repair = result.mode === "repair";
    els.previewRow.hidden = applied || empty;
    els.previewButton.textContent = result.plan.js ? (repair ? "Run & preview fix" : "Run & preview") : (repair ? "Preview fix" : "Preview on page");
    els.appliedRow.hidden = !applied || repair;
    els.repairRow.hidden = !applied || !repair;
    if (applied) {
      const report = state.applied.report;
      const total = report.actions.filter((a) => a.type !== "scroll").length;
      const found = report.actions.filter((a) => a.matched && a.type !== "scroll").length;
      let text;
      if (report.ok) {
        text = total ? `Applied. All ${total} part${total === 1 ? "" : "s"} found on the page.` : "Applied.";
      } else if (report.errors.length) {
        text = `Applied with problems: ${report.errors[0]}`;
      } else {
        text = `Applied ${found} of ${total} parts. ${report.unmatched} could not be found.`;
      }
      const target = repair ? els.repairReport : els.applyReport;
      target.textContent = text;
      target.className = `report ${report.ok ? "ok" : "partial"}`;
      els.fixButton.hidden = report.ok;
    }
    els.saveForm.hidden = els.saveForm.hidden || !applied;
  };

  const runGenerate = async (payload, label) => {
    showError(null);
    setBusy("Scanning the page…");
    const steps = setTimeout(() => setBusy(`Asking ${state.providerLabel.split(" · ")[0] || "the AI"}… this can take a few seconds`), 900);
    try {
      const request = {
        tabId: state.tabId,
        contextMode: state.contextMode,
        focusSelectors: state.focus.map((item) => item.selector),
        ...payload
      };
      const response = await send("SIMPL_AI_GENERATE", request);
      if (!response.ok) throw new Error(response.error || "The AI request failed.");
      if (state.applied && payload.mode !== "repair") {
        await toTab("SIMPL_AI_UNDO", { modId: state.applied.modId }).catch(() => {});
      }
      state.applied = null;
      state.result = {
        plan: response.plan,
        meta: response,
        mode: payload.mode || "create",
        request: payload.request || state.result?.request || "",
        presetId: payload.presetId || "",
        payload: request
      };
      els.saveForm.hidden = true;
      els.refineInput.value = "";
      els.refineBlock.open = false;
      renderResult();
      els.resultCard.scrollIntoView({ block: "start", behavior: "smooth" });
      if (response.empty && !response.plan.question) {
        showError("The AI didn't suggest any change. Try describing it differently.");
      }
    } catch (error) {
      showError(error);
    } finally {
      clearTimeout(steps);
      setBusy("");
      await refreshActive();
    }
    return label;
  };

  const generate = () => {
    const request = els.requestInput.value.trim();
    if (!request) return;
    runGenerate({ request, mode: "create" });
  };

  const refine = (feedback) => {
    if (!state.result) return;
    const text = String(feedback || "").trim();
    if (!text) return;
    runGenerate({
      contextMode: state.result.payload?.contextMode,
      focusSelectors: state.result.payload?.focusSelectors || [],
      request: state.result.request,
      mode: "create",
      previousPlan: state.result.plan,
      report: state.applied?.report || null,
      feedback: text
    });
  };

  const repairPreset = async (preset) => {
    state.focusPresetId = preset.id;
    els.requestInput.value = "";
    await runGenerate({ mode: "repair", presetId: preset.id, request: preset.request || preset.title, focusSelectors: [] });
  };

  const preview = async () => {
    const result = state.result;
    if (!result) return;
    showError(null);
    setBusy(result.plan.js ? "Running on the page…" : "Applying…");
    try {
      if (result.mode === "repair") {
        if (result.wasActive === undefined) {
          result.wasActive = state.active.some((mod) => mod.presetId === result.presetId);
        }
        await toTab("SIMPL_AI_UNDO_PRESET", { presetId: result.presetId }).catch(() => {});
      }
      const response = await toTab("SIMPL_AI_APPLY", {
        plan: result.plan,
        label: result.plan.title,
        kind: "preview"
      });
      if (!response.ok) throw new Error(response.error || "Could not apply the change.");
      state.applied = { modId: response.modId, report: response.report };
      renderResult();
    } catch (error) {
      showError(error);
    } finally {
      setBusy("");
      await refreshActive();
    }
  };

  const undoPreview = async () => {
    if (!state.applied) return;
    const result = await toTab("SIMPL_AI_UNDO", { modId: state.applied.modId }).catch(() => null);
    els.reloadHint.hidden = !result?.needsReload;
    state.applied = null;
    els.saveForm.hidden = true;
    renderResult();
    await refreshActive();
  };

  // ------------------------------------------------------------ save

  const openSaveForm = () => {
    const plan = state.result.plan;
    const scope = AI.defaultScopeFor(state.url);
    let path = "/";
    try {
      const parsed = new URL(state.url);
      const segments = parsed.pathname.split("/").filter(Boolean);
      path = segments.length ? `/${segments[0]}` : "/";
    } catch {
      // ignore
    }
    els.saveTitle.value = plan.title;
    els.saveCategory.replaceChildren(...AI.CATEGORIES.map((category) => new Option(category, category, false, category === plan.category)));
    els.saveDescription.value = plan.description || plan.summary || "";
    els.saveHost.value = scope.host;
    els.saveSubdomains.checked = true;
    els.savePathOnly.checked = false;
    els.savePathOnly.disabled = path === "/";
    els.savePath.textContent = path;
    els.saveAutoRun.checked = true;
    els.saveForm.hidden = false;
    els.saveTitle.focus();
    els.saveForm.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  const savePreset = async (event) => {
    event.preventDefault();
    const plan = { ...state.result.plan, title: els.saveTitle.value.trim() || state.result.plan.title, category: els.saveCategory.value, description: els.saveDescription.value.trim() };
    const preset = AI.createPreset({
      plan,
      url: state.url,
      request: state.result.request,
      scope: {
        host: els.saveHost.value,
        includeSubdomains: els.saveSubdomains.checked,
        pathPrefix: els.savePathOnly.checked ? els.savePath.textContent : ""
      },
      provider: state.result.meta?.provider,
      model: state.result.meta?.model
    });
    preset.autoRun = els.saveAutoRun.checked;
    const data = await chrome.storage.local.get(KEYS.presets);
    const map = data[KEYS.presets] || {};
    map[preset.id] = preset;
    // The preview becomes the preset's live instance so it is not applied twice.
    if (state.applied) {
      await toTab("SIMPL_AI_UNDO", { modId: state.applied.modId }).catch(() => {});
      state.applied = null;
    }
    await chrome.storage.local.set({ [KEYS.presets]: map });
    if (!preset.autoRun) {
      await toTab("SIMPL_AI_RUN_PRESET", { presetId: preset.id }).catch(() => {});
    }
    clearResult();
    els.requestInput.value = "";
    state.focusPresetId = preset.id;
    setTimeout(refreshTab, 400);
  };

  const saveRepair = async () => {
    const result = state.result;
    const data = await chrome.storage.local.get([KEYS.presets, KEYS.presetStatus]);
    const map = data[KEYS.presets] || {};
    const current = map[result.presetId];
    if (!current) return;
    const history = [AI.snapshotForHistory(current, "Before AI repair"), ...(current.history || [])].slice(0, 3);
    map[result.presetId] = AI.normalizePreset({
      ...current,
      actions: result.plan.actions,
      css: result.plan.css,
      js: result.plan.js,
      undoJs: result.plan.undoJs,
      persist: result.plan.persist,
      description: current.description || result.plan.description,
      history,
      repairedAt: AI.nowIso(),
      updatedAt: AI.nowIso()
    });
    const status = data[KEYS.presetStatus] || {};
    delete status[result.presetId];
    if (state.applied) {
      await toTab("SIMPL_AI_UNDO", { modId: state.applied.modId }).catch(() => {});
      state.applied = null;
    }
    await chrome.storage.local.set({ [KEYS.presets]: map, [KEYS.presetStatus]: status });
    await toTab("SIMPL_AI_RUN_PRESET", { presetId: result.presetId }).catch(() => {});
    clearResult();
    setTimeout(refreshTab, 400);
  };

  // ------------------------------------------------------------ scan view

  // Splits a scan entry such as `button.close "Close"` into selector and label.
  const splitEntry = (entry) => {
    const text = String(entry || "");
    const quoted = text.match(/^(.*?)\s+"(.*)"$/);
    if (quoted) return { selector: quoted[1].trim(), label: quoted[2] };
    const arrow = text.split(" → ");
    if (arrow.length === 2) return { selector: arrow[1].replace(/\s+\(hidden\)$/, "").trim(), label: arrow[0] };
    // Inputs ("sel type=search …"), forms ("sel (3 fields)") and frames ("sel host=x 300x250").
    const marker = text.match(/^(.*?)\s+(type=.*|host=.*|\(\d+ fields\))$/);
    if (marker) return { selector: marker[1].trim(), label: marker[2].replace(/^\((.*)\)$/, "form · $1") };
    return { selector: text.trim(), label: "" };
  };

  const splitField = (entry) => {
    const text = String(entry || "");
    const at = text.indexOf(" type=");
    return at > 0 ? { selector: text.slice(0, at), label: text.slice(at + 1) } : splitEntry(text);
  };

  const scanCategories = (scan) => {
    const js = scan.javascript || {};
    const headingEntry = (entry) => {
      const match = String(entry).match(/^(h\d) "(.*)" → (.*)$/);
      return match ? { selector: match[3], label: `${match[1]} · ${match[2]}` } : splitEntry(entry);
    };
    return [
      { id: "outline", label: "page elements", count: (scan.outline || "").split("\n").filter(Boolean).length, outline: scan.outline || "" },
      { id: "overlays", label: "pop-ups & sticky bars", items: (scan.overlays || []).map((o) => ({ selector: o.selector, label: o.text || `${o.position} · ${o.box}` })) },
      { id: "media", label: "videos / audio", items: (scan.media || []).map((m) => ({ selector: m.selector, label: `${m.tag} · ${m.size}${m.duration ? ` · ${m.duration}s` : ""}` })) },
      { id: "buttons", label: "buttons", items: (scan.interactive?.buttons || []).map(splitEntry) },
      { id: "inputs", label: "inputs & forms", items: [...(scan.interactive?.inputs || []), ...(scan.interactive?.forms || [])].map(splitField) },
      { id: "sections", label: "page sections", items: (scan.landmarks || []).map(splitEntry) },
      { id: "headings", label: "headings", items: (scan.headings || []).map(headingEntry) },
      { id: "iframes", label: "embedded frames", items: (scan.iframes || []).map(splitEntry) },
      { id: "globals", label: "exposed functions", items: (js.globals || []).map((g) => ({ selector: "", label: g })), viewOnly: true }
    ].map((category) => ({ ...category, count: category.count ?? category.items.length }));
  };

  const renderScanStats = () => {
    const scan = state.scan;
    if (!scan) return;
    els.scanStats.replaceChildren(...scanCategories(scan).map((category) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `stat${state.scanCategory === category.id ? " on" : ""}`;
      button.disabled = !category.count;
      const strong = document.createElement("strong");
      strong.textContent = category.count;
      const small = document.createElement("small");
      small.textContent = category.label;
      button.append(strong, small);
      button.addEventListener("click", () => {
        state.scanCategory = state.scanCategory === category.id ? "" : category.id;
        renderScanStats();
        renderScanDetail();
      });
      return button;
    }));
    const frameworks = scan.javascript?.frameworks || [];
    if (frameworks.length) {
      const p = document.createElement("p");
      p.className = "meta";
      p.style.gridColumn = "1 / -1";
      p.textContent = `Built with: ${frameworks.join(", ")}`;
      els.scanStats.appendChild(p);
    }
  };

  const renderScanActions = () => {
    const count = state.picked.size;
    els.scanActions.hidden = !count;
    els.scanSelectedCount.textContent = `${count} selected`;
    els.scanRemove.disabled = !count || !state.providerReady || state.busy;
    els.scanAsk.disabled = !count;
  };

  const renderScanDetail = () => {
    const category = state.scan ? scanCategories(state.scan).find((c) => c.id === state.scanCategory) : null;
    els.scanDetail.hidden = !category;
    if (!category) return;
    els.scanDetailTitle.textContent = `${category.label.charAt(0).toUpperCase()}${category.label.slice(1)} (${category.count})`;
    els.scanOutline.hidden = category.id !== "outline";
    els.scanItems.hidden = category.id === "outline";
    els.scanSelectAll.parentElement.hidden = category.id === "outline" || category.viewOnly;
    if (category.id === "outline") {
      els.scanOutline.textContent = category.outline;
      return;
    }
    els.scanItems.replaceChildren();
    const selectable = category.items.filter((item) => item.selector && !category.viewOnly);
    els.scanSelectAll.checked = selectable.length > 0 && selectable.every((item) => state.picked.has(item.selector));
    for (const item of category.items) {
      const li = document.createElement("li");
      li.className = `scan-item${state.picked.has(item.selector) ? " picked" : ""}`;
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = state.picked.has(item.selector);
      box.disabled = category.viewOnly || !item.selector;
      box.setAttribute("aria-label", `Select ${item.label || item.selector}`);
      const text = document.createElement("div");
      const label = document.createElement("span");
      label.className = "scan-label";
      label.textContent = item.label || item.selector;
      text.append(label);
      if (item.selector) {
        const code = document.createElement("code");
        code.textContent = item.selector;
        text.append(code);
        li.title = "Click to show it on the page";
      }
      li.append(box, text);
      const toggle = (on) => {
        if (on) state.picked.set(item.selector, item.label || item.selector);
        else state.picked.delete(item.selector);
        li.classList.toggle("picked", on);
        box.checked = on;
        renderScanActions();
      };
      box.addEventListener("click", (event) => {
        event.stopPropagation();
        toggle(box.checked);
      });
      li.addEventListener("click", () => {
        if (!item.selector) return;
        toTab("SIMPL_AI_FLASH", { selector: item.selector }).catch(() => {});
      });
      els.scanItems.appendChild(li);
    }
    renderScanActions();
  };

  const showScan = async () => {
    showError(null);
    setBusy("Scanning the page…");
    try {
      const response = await send("SIMPL_AI_SCAN_TAB", { tabId: state.tabId });
      if (!response.ok) throw new Error(response.error || "Scan failed.");
      state.scan = response.scan;
      // Keep picks that still exist after a rescan.
      const present = new Set(scanCategories(state.scan).flatMap((c) => (c.items || []).map((i) => i.selector)));
      for (const selector of [...state.picked.keys()]) if (!present.has(selector)) state.picked.delete(selector);
      renderScanStats();
      renderScanDetail();
      renderScanActions();
      els.scanRaw.textContent = JSON.stringify(state.scan, null, 1);
      els.scanCard.hidden = false;
    } catch (error) {
      showError(error);
    } finally {
      setBusy("");
    }
  };

  const setFocus = (items) => {
    state.focus = items;
    els.focusChip.hidden = !items.length;
    els.focusText.textContent = items.length
      ? `Working on ${items.length} selected element${items.length === 1 ? "" : "s"}: ${items.slice(0, 3).map((i) => AI.clampText(i.label, 24)).join(", ")}${items.length > 3 ? "…" : ""}`
      : "";
  };

  // "Change this with AI…" from the right-click menu focuses the request on that element.
  const applyElementFocus = (focus) => {
    const element = focus?.element;
    if (!element?.selector) return;
    setFocus([{ selector: element.selector, label: element.label || element.selector }]);
    els.requestInput.focus();
  };

  const pickedItems = () => [...state.picked.entries()].map(([selector, label]) => ({ selector, label }));

  // ------------------------------------------------------------ wiring

  els.contextMode.addEventListener("change", async () => {
    state.contextMode = els.contextMode.value === "full" ? "full" : "focused";
    const data = await chrome.storage.sync.get(KEYS.settings);
    const settings = { ...AI.DEFAULT_SETTINGS, ...(data[KEYS.settings] || {}), contextMode: state.contextMode, updatedAt: AI.nowIso() };
    await chrome.storage.sync.set({ [KEYS.settings]: settings });
  });
  els.clearFocus.addEventListener("click", () => setFocus([]));
  els.scanSelectAll.addEventListener("change", () => {
    const category = state.scan ? scanCategories(state.scan).find((c) => c.id === state.scanCategory) : null;
    for (const item of category?.items || []) {
      if (!item.selector) continue;
      if (els.scanSelectAll.checked) state.picked.set(item.selector, item.label || item.selector);
      else state.picked.delete(item.selector);
    }
    renderScanDetail();
  });
  els.scanAsk.addEventListener("click", () => {
    setFocus(pickedItems());
    els.requestInput.focus();
    els.composer.scrollIntoView({ block: "start", behavior: "smooth" });
  });
  els.scanRemove.addEventListener("click", () => {
    const items = pickedItems();
    if (!items.length) return;
    setFocus(items);
    const request = `Remove these ${items.length === 1 ? "element" : `${items.length} elements`} from the page: ${items.map((i) => `${AI.clampText(i.label, 40)} (${i.selector})`).join("; ")}`;
    els.requestInput.value = request;
    runGenerate({ request, mode: "create" });
  });
  els.retryFull.addEventListener("click", () => {
    const result = state.result;
    if (!result) return;
    runGenerate({ ...result.payload, contextMode: "full", focusSelectors: [], previousPlan: undefined, feedback: undefined, report: undefined });
  });
  els.requestInput.addEventListener("input", updateComposerState);
  els.requestInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) generate();
  });
  els.generateButton.addEventListener("click", generate);
  els.scanButton.addEventListener("click", showScan);
  $("closeScan").addEventListener("click", () => {
    els.scanCard.hidden = true;
    state.scanCategory = "";
  });
  els.previewButton.addEventListener("click", preview);
  els.undoPreview.addEventListener("click", undoPreview);
  els.saveButton.addEventListener("click", openSaveForm);
  els.cancelSave.addEventListener("click", () => {
    els.saveForm.hidden = true;
  });
  els.saveForm.addEventListener("submit", savePreset);
  els.fixButton.addEventListener("click", () => {
    const missing = state.applied?.report?.actions?.filter((a) => !a.matched && a.selector).map((a) => a.selector) || [];
    refine(`Some parts did not work.${missing.length ? ` These selectors matched nothing: ${missing.join(", ")}.` : ""}${state.applied?.report?.errors?.length ? ` Errors: ${state.applied.report.errors.join("; ")}` : ""} Use selectors that exist in the scan.`);
  });
  els.refineButton.addEventListener("click", () => refine(els.refineInput.value));
  els.discardRepair.addEventListener("click", async () => {
    const presetId = state.result?.presetId;
    const wasActive = state.result?.wasActive;
    await undoPreview();
    clearResult();
    // Put the old preset back only if it was on the page before the preview.
    if (presetId && wasActive) await toTab("SIMPL_AI_RUN_PRESET", { presetId }).catch(() => {});
    await refreshActive();
  });
  els.saveRepair.addEventListener("click", saveRepair);
  els.undoAll.addEventListener("click", async () => {
    const result = await toTab("SIMPL_AI_UNDO_ALL").catch(() => null);
    els.reloadHint.hidden = !result?.needsReload;
    state.applied = null;
    renderResult();
    await refreshActive();
  });
  els.reloadTab.addEventListener("click", () => {
    chrome.tabs.reload(state.tabId);
    els.reloadHint.hidden = true;
  });
  els.providerChip.addEventListener("click", () => openOptions("ai"));
  els.openSetup.addEventListener("click", () => openOptions("ai"));
  els.openSettings.addEventListener("click", () => openOptions("ai"));
  els.openSync.addEventListener("click", () => openOptions("sync"));
  els.managePresets.addEventListener("click", () => openOptions(`presets${state.host ? `=${encodeURIComponent(AI.normalizeHost(state.host))}` : ""}`));

  chrome.tabs.onActivated.addListener(() => refreshTab().catch(() => {}));
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (tabId === state.tabId && (info.status === "complete" || info.url)) {
      setTimeout(() => refreshTab().catch(() => {}), info.status === "complete" ? 600 : 0);
    }
  });
  chrome.windows?.onFocusChanged.addListener(() => refreshTab().catch(() => {}));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes[KEYS.presets] || changes[KEYS.presetStatus])) refreshPresets().catch(() => {});
    if ((area === "local" && changes[KEYS.providers]) || (area === "sync" && changes[KEYS.settings])) refreshProvider().catch(() => {});
    if (area === "session" && changes.simpl_ai_panel_focus?.newValue) {
      state.focusPresetId = changes.simpl_ai_panel_focus.newValue.presetId || "";
      applyElementFocus(changes.simpl_ai_panel_focus.newValue);
      refreshTab().catch(() => {});
    }
  });

  const init = async () => {
    try {
      const focus = (await chrome.storage.session.get("simpl_ai_panel_focus")).simpl_ai_panel_focus;
      if (focus && Date.now() - focus.at < 30000) {
        state.focusPresetId = focus.presetId || "";
        applyElementFocus(focus);
      }
    } catch {
      // session storage unavailable
    }
    await refreshProvider();
    await refreshTab();
  };

  init().catch((error) => showError(error));
})();
