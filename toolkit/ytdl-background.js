// Simpl Tools: YouTube download, service-worker side.
// Downloads run in the Simpl helper on the user's computer (yt-dlp + ffmpeg), reached through
// Chrome native messaging. Each download gets its own helper process, so several can run at
// once and closing one never touches the others. Progress is pushed to the tab that started it.
// Loaded by background.js before toolkit/tools-background.js, which merges these handlers.
(() => {
  "use strict";
  const HOST = "com.simpl.ytdl";
  const jobs = new Map(); // jobId -> job
  const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

  const hasNative = () => chrome.permissions.contains({ permissions: ["nativeMessaging"] }).catch(() => false);

  // Plain-English versions of Chrome's native messaging errors.
  const explain = (message = "") => {
    if (/not found|not registered/i.test(message)) return { setup: true, error: "The Simpl helper isn't installed on this computer yet." };
    if (/forbidden/i.test(message)) return { setup: true, error: "The helper is installed for a different copy of Simpl. Run the setup command again." };
    if (/exited|failed to start/i.test(message)) return { setup: true, error: "The helper couldn't start. Run the setup command again to repair it." };
    return { error: message || "The helper stopped unexpectedly." };
  };

  // One request, one answer (ping, folder picker, show in folder, update).
  const ask = async (payload, timeoutMs = 120000) => {
    if (!(await hasNative())) return { ok: false, setup: true, permission: true, error: "Simpl needs permission to talk to the helper." };
    return new Promise((resolve) => {
      let port;
      let done = false;
      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          port?.disconnect();
        } catch {
          // already gone
        }
        resolve(result);
      };
      const timer = setTimeout(() => finish({ ok: false, error: "The helper didn't answer." }), timeoutMs);
      try {
        port = chrome.runtime.connectNative(HOST);
      } catch (error) {
        finish({ ok: false, ...explain(error?.message) });
        return;
      }
      port.onMessage.addListener((msg) => {
        if (msg?.type === "result") finish({ ok: true, ...msg });
        else if (msg?.type === "error") finish({ ok: false, error: msg.error });
      });
      port.onDisconnect.addListener(() => finish({ ok: false, ...explain(chrome.runtime.lastError?.message) }));
      port.postMessage(payload);
    });
  };

  // The tab's YouTube cookies as cookies.txt, only when the user turned "Use my sign-in" on.
  const youtubeCookies = async () => {
    const list = [];
    for (const domain of ["youtube.com", "google.com"]) {
      try {
        list.push(...(await chrome.cookies.getAll({ domain })));
      } catch {
        // ignore
      }
    }
    const lines = ["# Netscape HTTP Cookie File", ""];
    for (const c of list) {
      const domain = c.hostOnly ? c.domain.replace(/^\./, "") : c.domain.startsWith(".") ? c.domain : `.${c.domain}`;
      lines.push([domain, c.hostOnly ? "FALSE" : "TRUE", c.path || "/", c.secure ? "TRUE" : "FALSE",
        c.session || !c.expirationDate ? "0" : String(Math.round(c.expirationDate)), c.name, c.value].join("\t"));
    }
    return `${lines.join("\n")}\n`;
  };

  const publicJob = (job) => ({
    id: job.id, videoId: job.videoId, title: job.title, label: job.label, state: job.state, percent: job.percent, stage: job.stage,
    speed: job.speed, eta: job.eta, file: job.file, isFolder: job.isFolder, note: job.note, error: job.error, started: job.started
  });

  const push = (job) => {
    if (job.tabId == null) return;
    chrome.tabs.sendMessage(job.tabId, { type: "SIMPL_YTDL_EVENT", job: publicJob(job) }).catch(() => {});
  };

  const startJob = async (message, sender) => {
    const tabId = sender.tab?.id;
    if (!(await hasNative())) return { ok: false, setup: true, permission: true, error: "Simpl needs permission to talk to the helper." };
    const opts = message.options || {};
    const url = String(message.url || "");
    if (!/^https:\/\/(www\.|m\.|music\.)?youtube\.com\//i.test(url) && !/^https:\/\/youtu\.be\//i.test(url)) {
      return { ok: false, error: "That isn't a YouTube video link." };
    }
    const job = {
      id: newId(), tabId, videoId: String(message.videoId || ""), title: String(message.title || "YouTube video"),
      label: String(message.label || ""), state: "starting", percent: 0, stage: "Starting…", speed: "", eta: "",
      file: "", isFolder: false, note: "", error: "", started: Date.now(), port: null
    };
    jobs.set(job.id, job);

    let port;
    try {
      port = chrome.runtime.connectNative(HOST);
    } catch (error) {
      jobs.delete(job.id);
      return { ok: false, ...explain(error?.message) };
    }
    job.port = port;
    port.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "progress") {
        job.state = "running";
        if (typeof msg.percent === "number") job.percent = Math.max(0, Math.min(100, msg.percent));
        if (msg.stage) job.stage = String(msg.stage);
        job.speed = msg.speed ? String(msg.speed) : "";
        job.eta = msg.eta ? String(msg.eta) : "";
      } else if (msg.type === "done") {
        job.state = "done";
        job.percent = 100;
        job.stage = "Saved";
        job.file = String(msg.file || "");
        job.isFolder = Boolean(msg.isFolder);
        job.note = msg.note ? String(msg.note) : "";
        job.port = null;
        try {
          port.disconnect();
        } catch {
          // ignore
        }
      } else if (msg.type === "error") {
        job.state = "error";
        job.error = String(msg.error || "Download failed.");
        job.port = null;
      }
      push(job);
    });
    port.onDisconnect.addListener(() => {
      const why = chrome.runtime.lastError?.message;
      job.port = null;
      if (job.state === "done" || job.state === "error" || job.state === "cancelled") return;
      job.state = "error";
      job.error = explain(why).error;
      push(job);
    });

    const payload = {
      cmd: "download",
      url,
      playlist: Boolean(message.playlist),
      format: opts.format === "mp3" ? "mp3" : "mp4",
      height: Number(opts.height) || 0,
      bitrate: String(opts.bitrate || "192"),
      compatible: opts.compatible !== false,
      start: Number.isFinite(opts.start) ? Math.max(0, opts.start) : null,
      end: Number.isFinite(opts.end) ? Math.max(0, opts.end) : null,
      exact: Boolean(opts.exact),
      folder: String(opts.folder || ""),
      thumbnail: opts.thumbnail !== false
    };
    if (opts.cookies) payload.cookies = await youtubeCookies();
    port.postMessage(payload);
    push(job);
    return { ok: true, job: publicJob(job) };
  };

  // Keep finished jobs for an hour so a reopened panel still shows them.
  const prune = () => {
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const [id, job] of jobs) if (!job.port && job.started < cutoff) jobs.delete(id);
  };

  // Runs in YouTube's main world: what the player knows about the current video.
  function ytVideoInfoInPage() {
    const player = document.getElementById("movie_player");
    let resp = null;
    try {
      resp = player?.getPlayerResponse?.() || null;
    } catch {
      resp = null;
    }
    if (!resp) resp = window.ytInitialPlayerResponse || null;
    const details = resp?.videoDetails || {};
    const formats = [...(resp?.streamingData?.adaptiveFormats || []), ...(resp?.streamingData?.formats || [])];
    const heights = {};
    let audioKbps = 0;
    for (const f of formats) {
      const mime = String(f.mimeType || "");
      if (mime.startsWith("video/") && f.height) {
        const fps = Number(f.fps) || 30;
        heights[f.height] = Math.max(heights[f.height] || 0, fps);
      } else if (mime.startsWith("audio/") && f.bitrate) {
        audioKbps = Math.max(audioKbps, Math.round((f.averageBitrate || f.bitrate) / 1000));
      }
    }
    const video = document.querySelector("#movie_player video, video.html5-main-video, video");
    return {
      ok: true,
      videoId: details.videoId || "",
      title: details.title || document.title.replace(/ - YouTube$/, ""),
      author: details.author || "",
      duration: Number(details.lengthSeconds) || (video && Number.isFinite(video.duration) ? Math.round(video.duration) : 0),
      isLive: Boolean(details.isLiveContent && details.isLive),
      heights: Object.entries(heights).map(([h, fps]) => ({ height: Number(h), fps })).sort((a, b) => b.height - a.height),
      audioKbps
    };
  }

  self.SimplYtdlHandlers = {
    SIMPL_TOOL_YTDL_INFO: async (message, sender) => {
      const tabId = sender.tab?.id;
      if (!tabId) return { ok: false, error: "No tab." };
      const [first] = await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func: ytVideoInfoInPage });
      return first?.result || { ok: false, error: "YouTube didn't answer." };
    },
    SIMPL_TOOL_YTDL_PING: async () => ask({ cmd: "ping" }, 20000),
    SIMPL_TOOL_YTDL_START: (message, sender) => startJob(message, sender),
    SIMPL_TOOL_YTDL_CANCEL: async (message) => {
      const job = jobs.get(String(message.id || ""));
      if (!job) return { ok: false };
      job.state = "cancelled";
      job.stage = "Cancelled";
      try {
        job.port?.postMessage({ cmd: "cancel" });
      } catch {
        // ignore
      }
      // Give the helper a moment to stop yt-dlp and clean up its part files, then hang up.
      const port = job.port;
      job.port = null;
      setTimeout(() => {
        try {
          port?.disconnect();
        } catch {
          // ignore
        }
      }, 1500);
      push(job);
      return { ok: true };
    },
    SIMPL_TOOL_YTDL_JOBS: async (message, sender) => {
      prune();
      const tabId = sender.tab?.id;
      return { ok: true, jobs: [...jobs.values()].filter((j) => j.tabId === tabId).map(publicJob) };
    },
    SIMPL_TOOL_YTDL_CLEAR: async (message) => {
      const job = jobs.get(String(message.id || ""));
      if (job && !job.port) jobs.delete(job.id);
      return { ok: true };
    },
    SIMPL_TOOL_YTDL_REVEAL: async (message) => ask({ cmd: "reveal", path: String(message.path || ""), open: Boolean(message.open) }, 20000),
    SIMPL_TOOL_YTDL_PICK_FOLDER: async (message) => ask({ cmd: "pickFolder", folder: String(message.folder || "") }, 10 * 60 * 1000),
    SIMPL_TOOL_YTDL_UPDATE: async () => ask({ cmd: "update" }, 5 * 60 * 1000),
    SIMPL_TOOL_YTDL_SETUP: async (message, sender) => {
      const tab = sender.tab;
      await chrome.tabs.create({
        url: chrome.runtime.getURL("toolkit/ytdl-setup.html"),
        index: tab ? tab.index + 1 : undefined,
        windowId: tab?.windowId,
        openerTabId: tab?.id
      });
      return { ok: true };
    }
  };
})();
