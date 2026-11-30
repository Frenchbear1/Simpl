// Simpl AI: provider catalog and API calls (Gemini, Groq, OpenRouter, Ollama).
// Loaded by the service worker (importScripts) and the options page. Keys are
// passed in per call and never stored here.
(() => {
  "use strict";

  const root = typeof globalThis !== "undefined" ? globalThis : self;
  if (root.SimplAIProviders) {
    return;
  }

  const PROVIDERS = Object.freeze({
    gemini: {
      id: "gemini",
      name: "Google Gemini",
      short: "Gemini",
      tagline: "Free tier with generous limits. Fast and good at web pages.",
      needsKey: true,
      keyUrl: "https://aistudio.google.com/app/apikey",
      keyPattern: /^AIza[0-9A-Za-z_-]{30,}$/,
      keyHint: "Gemini keys start with “AIza”.",
      steps: [
        "Open Google AI Studio (the button below) and sign in with your Google account.",
        "Click “Create API key”. If asked, pick or create a Google Cloud project — the default is fine.",
        "Copy the key that appears (it starts with “AIza”).",
        "Come back here and paste it in the next step."
      ],
      privacy: "Requests go to Google's Gemini API. On the free tier Google may use prompts to improve its products."
    },
    groq: {
      id: "groq",
      name: "Groq",
      short: "Groq",
      tagline: "Very fast open models with a free tier.",
      needsKey: true,
      keyUrl: "https://console.groq.com/keys",
      keyPattern: /^gsk_[0-9A-Za-z]{20,}$/,
      keyHint: "Groq keys start with “gsk_”.",
      steps: [
        "Open the Groq console (the button below) and sign in or create a free account.",
        "Click “Create API Key”, give it any name such as “Simpl”, and confirm.",
        "Copy the key right away — Groq only shows it once (it starts with “gsk_”).",
        "Come back here and paste it in the next step."
      ],
      privacy: "Requests go to Groq's API."
    },
    openrouter: {
      id: "openrouter",
      name: "OpenRouter",
      short: "OpenRouter",
      tagline: "One key for hundreds of models, including free ones.",
      needsKey: true,
      keyUrl: "https://openrouter.ai/settings/keys",
      keyPattern: /^sk-or-[0-9A-Za-z-]{20,}$/,
      keyHint: "OpenRouter keys start with “sk-or-”.",
      steps: [
        "Open OpenRouter's key page (the button below) and sign in.",
        "Click “Create Key”. You can set a credit limit to stay in control of spending.",
        "Copy the key (it starts with “sk-or-”).",
        "Come back here and paste it. Models marked Free cost nothing to use."
      ],
      privacy: "Requests go to OpenRouter, which forwards them to the model's provider."
    },
    ollama: {
      id: "ollama",
      name: "Ollama (on this computer)",
      short: "Ollama",
      tagline: "Runs models locally. Nothing leaves your computer.",
      needsKey: false,
      keyUrl: "https://ollama.com/download",
      defaultBaseUrl: "http://localhost:11434",
      steps: [
        "Install Ollama from ollama.com (the button below) and start it.",
        "Download a model in a terminal, for example:  ollama pull qwen2.5-coder:7b",
        "Allow Simpl to talk to Ollama: set the environment variable OLLAMA_ORIGINS to chrome-extension://* and restart Ollama. On Windows: System Properties → Environment Variables → New user variable. On macOS:  launchctl setenv OLLAMA_ORIGINS \"chrome-extension://*\"",
        "Leave the address as http://localhost:11434 unless you changed it, then test the connection."
      ],
      privacy: "Everything stays on this computer."
    }
  });

  const PROVIDER_ORDER = ["gemini", "groq", "openrouter", "ollama"];

  class ProviderError extends Error {
    constructor(message, { status = 0, kind = "error" } = {}) {
      super(message);
      this.name = "ProviderError";
      this.status = status;
      this.kind = kind;
    }
  }

  const withTimeout = async (url, init = {}, timeoutMs = 90000, outerSignal) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
    const onAbort = () => controller.abort(new Error("cancelled"));
    outerSignal?.addEventListener?.("abort", onAbort, { once: true });
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch (error) {
      if (outerSignal?.aborted) {
        throw new ProviderError("Cancelled.", { kind: "cancelled" });
      }
      if (controller.signal.aborted) {
        throw new ProviderError("The AI took too long to answer. Try again, or pick a faster model.", { kind: "timeout" });
      }
      throw new ProviderError(`Could not reach the AI service (${error?.message || "network error"}).`, { kind: "network" });
    } finally {
      clearTimeout(timer);
      outerSignal?.removeEventListener?.("abort", onAbort);
    }
  };

  const readError = async (response) => {
    let detail = "";
    try {
      const text = await response.text();
      try {
        const data = JSON.parse(text);
        detail = data?.error?.message || data?.error?.metadata?.raw || data?.message ||
          (typeof data?.error === "string" ? data.error : "") || text;
      } catch {
        detail = text;
      }
    } catch {
      // ignore
    }
    return String(detail || "").replace(/\s+/g, " ").slice(0, 300);
  };

  const explainHttpError = async (providerId, response) => {
    const detail = await readError(response);
    const status = response.status;
    const name = PROVIDERS[providerId]?.short || "The AI service";
    if (providerId === "ollama" && status === 403) {
      return new ProviderError(
        "Ollama refused the request. Set OLLAMA_ORIGINS to chrome-extension://* and restart Ollama.",
        { status, kind: "origin" }
      );
    }
    if (status === 401 || (status === 403 && providerId !== "ollama") || (status === 400 && /api key|API_KEY_INVALID/i.test(detail))) {
      return new ProviderError(`${name} rejected the API key. Check that it was copied completely.`, { status, kind: "auth" });
    }
    if (status === 429) {
      return new ProviderError(`${name} rate limit reached. Wait a minute or choose another model.${detail ? ` (${detail})` : ""}`, { status, kind: "rate" });
    }
    if (status === 404) {
      return new ProviderError(`${name} could not find that model. Pick another one in Simpl's AI settings.${detail ? ` (${detail})` : ""}`, { status, kind: "model" });
    }
    if (status === 402) {
      return new ProviderError(`${name} needs credits for this model. Choose a free model or add credits.`, { status, kind: "billing" });
    }
    return new ProviderError(`${name} error ${status}${detail ? `: ${detail}` : ""}`, { status });
  };

  const ollamaBase = (config) =>
    String(config?.baseUrl || PROVIDERS.ollama.defaultBaseUrl).trim().replace(/\/+$/, "");

  // ------------------------------------------------------------- models

  const rankModels = (providerId, models) => {
    const score = (model) => {
      const id = model.id.toLowerCase();
      let value = 0;
      if (providerId === "gemini") {
        const version = Number((id.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
        value += version * 10;
        if (id.includes("flash")) value += 6;
        if (id.includes("pro")) value += 4;
        if (id.includes("lite")) value -= 3;
        if (/preview|exp|tts|image|live|embedding|aqa|learnlm|gemma|robotics|computer/.test(id)) value -= 25;
      } else if (providerId === "groq") {
        if (id.includes("gpt-oss-120b")) value += 30;
        if (id.includes("llama-3.3-70b")) value += 26;
        if (id.includes("kimi") || id.includes("qwen")) value += 22;
        if (id.includes("70b") || id.includes("120b")) value += 8;
        if (/whisper|tts|guard|playai|orpheus|prompt-guard|compound/.test(id)) value -= 50;
      } else if (providerId === "openrouter") {
        if (model.free) value += 10;
        if (/gemini|claude|gpt|deepseek|qwen|llama/.test(id)) value += 6;
        if ((model.context || 0) >= 64000) value += 4;
        if (/vision|image|audio|embedding/.test(id)) value -= 10;
      } else if (providerId === "ollama") {
        if (/coder|qwen|llama3|mistral|gemma|deepseek|phi/.test(id)) value += 5;
        if (/embed/.test(id)) value -= 30;
      }
      return value;
    };
    const ranked = models
      .map((model) => ({ ...model, score: score(model) }))
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    if (ranked.length) {
      ranked[0].recommended = true;
    }
    return ranked;
  };

  const listModels = async (providerId, config = {}, { signal } = {}) => {
    const key = String(config.apiKey || "").trim();
    let models = [];
    if (providerId === "gemini") {
      const response = await withTimeout(
        "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
        { headers: { "x-goog-api-key": key } }, 20000, signal
      );
      if (!response.ok) throw await explainHttpError(providerId, response);
      const data = await response.json();
      models = (data.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
        .map((m) => ({
          id: String(m.name || "").replace(/^models\//, ""),
          label: m.displayName || m.name,
          context: m.inputTokenLimit || 0,
          free: false
        }));
    } else if (providerId === "groq") {
      const response = await withTimeout(
        "https://api.groq.com/openai/v1/models",
        { headers: { Authorization: `Bearer ${key}` } }, 20000, signal
      );
      if (!response.ok) throw await explainHttpError(providerId, response);
      const data = await response.json();
      models = (data.data || [])
        .filter((m) => m.active !== false)
        .map((m) => ({ id: m.id, label: m.id, context: m.context_window || 0, free: false }));
    } else if (providerId === "openrouter") {
      // Verify the key first; the model list itself is public.
      const keyCheck = await withTimeout(
        "https://openrouter.ai/api/v1/key",
        { headers: { Authorization: `Bearer ${key}` } }, 20000, signal
      );
      if (!keyCheck.ok) throw await explainHttpError(providerId, keyCheck);
      const response = await withTimeout("https://openrouter.ai/api/v1/models", {}, 20000, signal);
      if (!response.ok) throw await explainHttpError(providerId, response);
      const data = await response.json();
      models = (data.data || [])
        .filter((m) => !m.architecture?.output_modalities || m.architecture.output_modalities.includes("text"))
        .map((m) => ({
          id: m.id,
          label: m.name || m.id,
          context: m.context_length || 0,
          free: m.id.endsWith(":free") || (Number(m.pricing?.prompt) === 0 && Number(m.pricing?.completion) === 0)
        }));
    } else if (providerId === "ollama") {
      const response = await withTimeout(`${ollamaBase(config)}/api/tags`, {}, 8000, signal);
      if (!response.ok) throw await explainHttpError(providerId, response);
      const data = await response.json();
      models = (data.models || []).map((m) => ({
        id: m.name || m.model,
        label: `${m.name || m.model}${m.details?.parameter_size ? ` · ${m.details.parameter_size}` : ""}`,
        context: 0,
        free: true
      }));
      if (!models.length) {
        throw new ProviderError("Ollama is running but has no models yet. Run “ollama pull qwen2.5-coder:7b” and try again.", { kind: "model" });
      }
    } else {
      throw new ProviderError("Unknown AI provider.");
    }
    return rankModels(providerId, models.filter((m) => m.id));
  };

  // ------------------------------------------------------------- chat

  const toMessages = ({ system, user, messages }) => {
    const list = [];
    if (system) list.push({ role: "system", content: String(system) });
    if (Array.isArray(messages) && messages.length) {
      for (const message of messages) {
        list.push({ role: message.role === "assistant" ? "assistant" : "user", content: String(message.content || "") });
      }
    } else if (user) {
      list.push({ role: "user", content: String(user) });
    }
    return list;
  };

  const openAiCompatible = async (providerId, url, headers, body, signal, timeoutMs) => {
    const send = (payload) => withTimeout(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(payload)
    }, timeoutMs, signal);

    let response = await send(body);
    if (!response.ok && response.status === 400 && body.response_format) {
      // Some models do not support JSON mode; retry without it.
      const copy = { ...body };
      delete copy.response_format;
      response = await send(copy);
    }
    if (!response.ok) throw await explainHttpError(providerId, response);
    const data = await response.json();
    if (data?.error) {
      throw new ProviderError(`${PROVIDERS[providerId].short}: ${data.error.message || "unknown error"}`);
    }
    const content = data?.choices?.[0]?.message?.content;
    const text = Array.isArray(content) ? content.map((part) => part?.text || "").join("") : String(content || "");
    return { text, usage: data?.usage || null, model: data?.model || body.model };
  };

  const complete = async (providerId, config, { system = "", user = "", messages = null, json = true, maxTokens = 8192, signal } = {}) => {
    const key = String(config?.apiKey || "").trim();
    const model = String(config?.model || "").trim();
    if (!model) {
      throw new ProviderError("No model selected. Finish the AI setup in Simpl's settings.", { kind: "model" });
    }
    if (PROVIDERS[providerId]?.needsKey && !key) {
      throw new ProviderError("No API key saved for this provider. Finish the AI setup in Simpl's settings.", { kind: "auth" });
    }
    const chat = toMessages({ system, user, messages });

    if (providerId === "gemini") {
      const contents = chat.filter((m) => m.role !== "system").map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }]
      }));
      const body = {
        contents,
        generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens }
      };
      if (system) body.systemInstruction = { parts: [{ text: system }] };
      if (json) body.generationConfig.responseMimeType = "application/json";
      const response = await withTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify(body)
        }, 120000, signal
      );
      if (!response.ok) throw await explainHttpError(providerId, response);
      const data = await response.json();
      const candidate = data?.candidates?.[0];
      if (!candidate) {
        const reason = data?.promptFeedback?.blockReason;
        throw new ProviderError(reason ? `Gemini blocked the request (${reason}).` : "Gemini returned no answer.");
      }
      const text = (candidate.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
      if (!text && candidate.finishReason) {
        throw new ProviderError(`Gemini stopped early (${candidate.finishReason}). Try a shorter request or the quick scan.`);
      }
      return { text, usage: data?.usageMetadata || null, model };
    }

    if (providerId === "groq" || providerId === "openrouter") {
      const body = { model, messages: chat, temperature: 0.2, max_tokens: maxTokens };
      if (json) body.response_format = { type: "json_object" };
      if (providerId === "groq") {
        return openAiCompatible(providerId, "https://api.groq.com/openai/v1/chat/completions",
          { Authorization: `Bearer ${key}` }, body, signal, 120000);
      }
      return openAiCompatible(providerId, "https://openrouter.ai/api/v1/chat/completions", {
        Authorization: `Bearer ${key}`,
        "HTTP-Referer": "https://github.com/frenchbear1/simpl",
        "X-Title": "Simpl"
      }, body, signal, 150000);
    }

    if (providerId === "ollama") {
      const body = {
        model,
        messages: chat,
        stream: false,
        options: { temperature: 0.2, num_ctx: 16384 }
      };
      if (json) body.format = "json";
      const response = await withTimeout(`${ollamaBase(config)}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      }, 300000, signal);
      if (!response.ok) throw await explainHttpError(providerId, response);
      const data = await response.json();
      return { text: String(data?.message?.content || ""), usage: null, model };
    }

    throw new ProviderError("Unknown AI provider.");
  };

  // A tiny round trip that proves the key and model work together.
  const testModel = async (providerId, config, { signal } = {}) => {
    const started = Date.now();
    const { text } = await complete(providerId, config, {
      system: "You are a connectivity check. Reply with JSON only.",
      user: "Return exactly this JSON object: {\"ok\": true, \"message\": \"Simpl is connected\"}",
      json: true,
      maxTokens: 256,
      signal
    });
    let message = text.trim();
    try {
      const data = root.SimplAI ? root.SimplAI.extractJson(text) : JSON.parse(text);
      message = data.message || message;
    } catch {
      // A non-JSON reply still proves connectivity.
    }
    return { ok: true, ms: Date.now() - started, message: String(message).slice(0, 120) };
  };

  root.SimplAIProviders = Object.freeze({
    PROVIDERS,
    PROVIDER_ORDER,
    ProviderError,
    listModels,
    complete,
    testModel
  });
})();
