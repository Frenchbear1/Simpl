// YouTube download: save the video as MP4 or its audio as MP3, at the quality you pick,
// optionally trimmed to a start and end time. The download itself runs in the Simpl helper
// (yt-dlp + ffmpeg on your computer); this panel only gathers choices and shows progress.
(() => {
  "use strict";
  if (globalThis.SimplToolYtdl) return;
  globalThis.SimplToolYtdl = true;
  const { h, icon, panel, send, toast, safeName } = globalThis.SimplKit;

  const PREFS_KEY = "simpl_ytdl_prefs";
  const BITRATES = [
    { value: "320", label: "320 kbps" },
    { value: "256", label: "256 kbps" },
    { value: "192", label: "192 kbps" },
    { value: "128", label: "128 kbps (smallest)" },
    { value: "best", label: "Best VBR (V0)" }
  ];
  const FALLBACK_HEIGHTS = [2160, 1440, 1080, 720, 480, 360, 240, 144].map((height) => ({ height, fps: 30 }));

  const PANEL_CSS = `
    .setup { padding: 12px; border-radius: 12px; background: color-mix(in srgb, var(--accent) 10%, transparent); margin-bottom: 10px; display: grid; gap: 8px; }
    .setup p { margin: 0; color: var(--ink-2); }
    .setup .actions { display: flex; gap: 6px; flex-wrap: wrap; }
    .row2 { display: flex; gap: 8px; align-items: center; }
    .row2 > .grow { flex: 1; min-width: 0; }
    .seg.wide { display: flex; width: 100%; }
    .seg.wide button { flex: 1; }
    .section { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--line); }
    .trim { display: grid; gap: 8px; margin-top: 6px; }
    .slider { position: relative; height: 26px; }
    .slider .track { position: absolute; left: 8px; right: 8px; top: 11px; height: 4px; border-radius: 99px; background: var(--hover); }
    .slider .fill { position: absolute; top: 11px; height: 4px; border-radius: 99px; background: var(--accent); }
    .slider input[type=range] { position: absolute; inset: 0; width: 100%; margin: 0; background: none; pointer-events: none; -webkit-appearance: none; appearance: none; height: 26px; }
    .slider input[type=range]::-webkit-slider-runnable-track { background: transparent; height: 26px; }
    .slider input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; pointer-events: auto; width: 16px; height: 16px; margin-top: 5px; border-radius: 50%; background: var(--surface); border: 2px solid var(--accent); box-shadow: 0 1px 4px rgba(15,23,42,.3); cursor: grab; }
    .times { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .time { display: grid; gap: 4px; }
    .time > span { font-size: 11.5px; font-weight: 600; color: var(--muted); }
    .time .row2 input { text-align: center; font-variant-numeric: tabular-nums; }
    .time .row2 button { padding: 0 9px; font-size: 11.5px; }
    .length { font-size: 12px; color: var(--muted); text-align: center; }
    .folder { font-size: 12px; color: var(--ink-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; direction: rtl; text-align: left; }
    .jobs { display: grid; gap: 6px; margin-top: 10px; }
    .job { padding: 9px 10px; border-radius: 12px; background: var(--surface-2); display: grid; gap: 6px; }
    .job .top { display: flex; gap: 8px; align-items: center; min-width: 0; }
    .job .top .grow { flex: 1; min-width: 0; }
    .job .t { display: block; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .job .s { display: block; color: var(--muted); font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .job .s.err { color: var(--danger); white-space: normal; }
    .job .bar { height: 5px; border-radius: 99px; background: var(--hover); overflow: hidden; }
    .job .bar span { display: block; height: 100%; width: 0; background: var(--accent); transition: width .25s; }
    .job .bar.busy span { width: 35% !important; animation: ytdl-busy 1.1s ease-in-out infinite; }
    .job.done .bar span { background: var(--good); }
    .job .acts { display: flex; gap: 4px; flex-wrap: wrap; }
    .job .acts button { min-height: 26px; padding: 0 10px; font-size: 12px; }
    @keyframes ytdl-busy { 0% { transform: translateX(-100%); } 100% { transform: translateX(290%); } }
  `;

  const videoIdOf = (url = location.href) => {
    try {
      const u = new URL(url);
      if (u.hostname === "youtu.be") return u.pathname.slice(1, 12);
      if (u.searchParams.get("v")) return u.searchParams.get("v");
      const m = /^\/(shorts|live|embed)\/([\w-]{6,})/.exec(u.pathname);
      return m ? m[2] : "";
    } catch {
      return "";
    }
  };

  // The playlist this page is about: ?list= on a watch or playlist page, or the album on a YouTube Music page.
  const listIdOf = () => {
    try {
      const fromUrl = new URL(location.href).searchParams.get("list") || "";
      if (fromUrl && !/^(RD|UL|LL$|WL$)/.test(fromUrl)) return fromUrl; // skip auto-mixes, Liked and Watch later
      if (location.hostname === "music.youtube.com" && /^\/browse\//.test(location.pathname)) {
        const link = document.querySelector('a[href*="list=OLAK5uy_"]');
        const m = link && /list=(OLAK5uy_[\w-]+)/.exec(link.getAttribute("href"));
        if (m) return m[1];
      }
    } catch {
      // ignore
    }
    return "";
  };

  const clock = (sec) => {
    const s = Math.max(0, Math.round(sec));
    const hh = Math.floor(s / 3600);
    const mm = Math.floor((s % 3600) / 60);
    const ss = s % 60;
    const p = (n) => String(n).padStart(2, "0");
    return hh ? `${hh}:${p(mm)}:${p(ss)}` : `${mm}:${p(ss)}`;
  };
  // "1:05", "65", "1:02:03", "1m5s" -> seconds, or NaN.
  const parseClock = (text) => {
    const t = String(text || "").trim().toLowerCase();
    if (!t) return NaN;
    const hms = /^(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+(?:\.\d+)?)s?)?$/.exec(t);
    if (hms && /[hm]/.test(t)) return (Number(hms[1]) || 0) * 3600 + (Number(hms[2]) || 0) * 60 + (Number(hms[3]) || 0);
    if (!/^[\d:.]+$/.test(t)) return NaN;
    return t.split(":").reduce((acc, part) => acc * 60 + (Number(part) || 0), 0);
  };

  const heightLabel = ({ height, fps }) => {
    const name = height >= 2160 ? " (4K)" : height >= 1440 ? " (2K)" : height >= 1080 ? " (Full HD)" : height >= 720 ? " (HD)" : "";
    return `${height}p${fps > 30 ? fps : ""}${name}`;
  };

  const start = async () => {
    const prefs = {
      format: "mp4", height: 1080, bitrate: "192", compatible: true, exact: false, thumbnail: true, cookies: false, folder: "",
      ...((await chrome.storage.local.get(PREFS_KEY))[PREFS_KEY] || {})
    };
    const savePrefs = () => chrome.storage.local.set({ [PREFS_KEY]: prefs }).catch(() => {});

    let info = null;
    let helper = null;
    let trimOn = false;
    let trimStart = 0;
    let trimEnd = 0;
    let lastUrl = location.href;
    let listId = "";
    let playlist = null; // { title, count }
    let scope = "video";
    const jobEls = new Map();

    const ui = panel({
      tool: "ytdl",
      title: "YouTube download",
      subtitle: "Reading this video…",
      iconSvg: '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="2.5" y="4" width="19" height="13" rx="3"/><path d="m10 8 4 2.5-4 2.5z"/><path d="M12 17v4M9 19l3 2 3-2"/></svg>',
      width: 380,
      css: PANEL_CSS,
      onClose: () => cleanup()
    });

    // ---------------------------------------------------------- helper status
    const setupBox = h("div", { class: "setup", hidden: true });
    const renderSetup = (result) => {
      setupBox.textContent = "";
      setupBox.hidden = false;
      setupBox.append(
        h("p", {}, h("strong", { text: "One-time setup" })),
        h("p", { class: "small", text: `${result?.error || "The Simpl helper isn't reachable."} Downloads run in a small helper on your computer (yt-dlp + ffmpeg), because YouTube doesn't let extensions save videos on their own.` }),
        h("div", { class: "actions" },
          h("button", { class: "primary", type: "button", text: "Set up the helper", onclick: () => send({ type: "SIMPL_TOOL_YTDL_SETUP" }) }),
          h("button", { type: "button", text: "Check again", onclick: () => checkHelper() }))
      );
    };
    const checkHelper = async () => {
      const res = await send({ type: "SIMPL_TOOL_YTDL_PING" });
      helper = res?.ok ? res : null;
      if (helper) {
        setupBox.hidden = true;
        if (!prefs.folder && helper.downloads) {
          prefs.folder = helper.downloads;
          savePrefs();
        }
        helperNote.textContent = `Helper ready · yt-dlp ${helper.ytdlp || "?"}`;
      } else {
        renderSetup(res);
        helperNote.textContent = "";
      }
      renderFolder();
      refreshButton();
    };

    // ---------------------------------------------------------- this video or the whole playlist
    const oneBtn = h("button", { type: "button", text: "This video" });
    const allBtn = h("button", { type: "button", text: "Whole playlist" });
    const scopeNote = h("p", { class: "hint", style: { margin: "4px 0 0" } });
    const scopeBox = h("div", { class: "field", hidden: true, style: { marginTop: "0" } }, h("span", { text: "Download" }), h("div", { class: "seg wide" }, oneBtn, allBtn), scopeNote);
    const renderScope = () => {
      scopeBox.hidden = !listId;
      if (!listId) scope = "video";
      else if (!info?.videoId) scope = "playlist";
      oneBtn.disabled = !info?.videoId;
      oneBtn.classList.toggle("on", scope === "video");
      allBtn.classList.toggle("on", scope === "playlist");
      // YouTube's page lists the first 100; the helper still gets all of them.
      const n = playlist?.count ? (playlist.count >= 100 ? "100+" : String(playlist.count)) : "";
      const count = n ? `${n} videos` : "every video";
      allBtn.textContent = n ? `Whole playlist (${n})` : "Whole playlist";
      scopeNote.textContent = scope === "playlist"
        ? `Saves ${count} from "${playlist?.title || "this playlist"}" into a folder of its own, numbered in playlist order.`
        : "";
      ui.setSubtitle(scope === "playlist" ? (playlist?.title || "Playlist") : info?.isLive ? `${info.title} (live now)` : info?.title || "YouTube video");
      trimSection.hidden = scope === "playlist";
      refreshButton();
    };
    oneBtn.addEventListener("click", () => { scope = "video"; renderScope(); });
    allBtn.addEventListener("click", () => { scope = "playlist"; renderScope(); });

    // ---------------------------------------------------------- format & quality
    const mp4Btn = h("button", { type: "button", html: `${icon("play", 13)} MP4 video` });
    const mp3Btn = h("button", { type: "button", html: `<svg viewBox="0 0 24 24" width="13" height="13"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg> MP3 audio` });
    const seg = h("div", { class: "seg wide" }, mp4Btn, mp3Btn);
    const quality = h("select", { "aria-label": "Quality" });
    const qualityHint = h("p", { class: "hint", style: { margin: "4px 0 0" } });
    const compatible = h("input", { type: "checkbox" });
    const compatibleRow = h("label", { class: "row", title: "Prefers H.264 video and AAC audio, which play in Windows Photos, iPhone, PowerPoint and video editors. Above 1080p YouTube only has VP9/AV1, so those still download in the newer codec." },
      compatible, h("span", { text: "Most compatible (H.264, plays everywhere)" }));

    const renderQuality = () => {
      const isMp3 = prefs.format === "mp3";
      mp4Btn.classList.toggle("on", !isMp3);
      mp3Btn.classList.toggle("on", isMp3);
      compatibleRow.hidden = isMp3;
      exactRow.hidden = isMp3 || !trimOn;
      quality.textContent = "";
      if (isMp3) {
        for (const b of BITRATES) quality.append(h("option", { value: b.value, text: b.label }));
        quality.value = BITRATES.some((b) => b.value === prefs.bitrate) ? prefs.bitrate : "192";
        const src = info?.audioKbps;
        qualityHint.textContent = src
          ? `This video's audio is about ${src} kbps, so higher settings make a bigger file but don't add detail.`
          : "YouTube audio is usually 128–160 kbps, so 192 kbps keeps all of it.";
      } else {
        const list = info?.heights?.length ? info.heights : FALLBACK_HEIGHTS;
        for (const item of list) quality.append(h("option", { value: String(item.height), text: heightLabel(item) }));
        // Best available at or below the saved choice.
        const pick = list.find((item) => item.height <= prefs.height) || list[list.length - 1];
        quality.value = String(pick?.height || "");
        qualityHint.textContent = info?.heights?.length ? `Best for this video: ${heightLabel(list[0])}.` : "";
      }
    };
    mp4Btn.addEventListener("click", () => { prefs.format = "mp4"; savePrefs(); renderQuality(); });
    mp3Btn.addEventListener("click", () => { prefs.format = "mp3"; savePrefs(); renderQuality(); });
    quality.addEventListener("change", () => {
      if (prefs.format === "mp3") prefs.bitrate = quality.value;
      else prefs.height = Number(quality.value) || 1080;
      savePrefs();
    });
    compatible.checked = prefs.compatible !== false;
    compatible.addEventListener("change", () => { prefs.compatible = compatible.checked; savePrefs(); });

    // ---------------------------------------------------------- trim
    const trimToggle = h("input", { type: "checkbox" });
    const fill = h("div", { class: "fill" });
    const rangeA = h("input", { type: "range", min: "0", max: "100", step: "1", "aria-label": "Start" });
    const rangeB = h("input", { type: "range", min: "0", max: "100", step: "1", "aria-label": "End" });
    const startInput = h("input", { type: "text", "aria-label": "Start time", inputmode: "numeric" });
    const endInput = h("input", { type: "text", "aria-label": "End time", inputmode: "numeric" });
    const lengthEl = h("div", { class: "length" });
    const exact = h("input", { type: "checkbox" });
    const exactRow = h("label", { class: "row", title: "Without this, the clip starts at the nearest keyframe, which can be a second or two early. Exact cuts re-encode the edges, so they take longer." },
      exact, h("span", { text: "Exact cut (slower)" }));
    exact.checked = Boolean(prefs.exact);
    exact.addEventListener("change", () => { prefs.exact = exact.checked; savePrefs(); });

    const videoEl = () => document.querySelector("#movie_player video, video.html5-main-video") || document.querySelector("video");
    const duration = () => info?.duration || Math.round(videoEl()?.duration || 0) || 0;

    const renderTrim = () => {
      const dur = duration();
      rangeA.max = rangeB.max = String(Math.max(1, dur));
      rangeA.value = String(trimStart);
      rangeB.value = String(trimEnd);
      if (document.activeElement !== startInput) startInput.value = clock(trimStart);
      if (document.activeElement !== endInput) endInput.value = clock(trimEnd);
      const max = Math.max(1, dur);
      fill.style.left = `calc(8px + (100% - 16px) * ${trimStart / max})`;
      fill.style.width = `calc((100% - 16px) * ${Math.max(0, trimEnd - trimStart) / max})`;
      lengthEl.textContent = trimEnd > trimStart ? `Clip length ${clock(trimEnd - trimStart)} of ${clock(dur)}` : "End must be after start";
      lengthEl.style.color = trimEnd > trimStart ? "" : "var(--danger)";
      refreshButton();
    };
    const setStart = (sec) => {
      trimStart = Math.max(0, Math.min(Math.round(sec), duration()));
      if (trimEnd <= trimStart) trimEnd = Math.min(duration(), trimStart + 1);
      renderTrim();
    };
    const setEnd = (sec) => {
      trimEnd = Math.max(0, Math.min(Math.round(sec), duration()));
      if (trimEnd <= trimStart) trimStart = Math.max(0, trimEnd - 1);
      renderTrim();
    };
    rangeA.addEventListener("input", () => {
      setStart(Number(rangeA.value));
      const v = videoEl();
      if (v) v.currentTime = trimStart;
    });
    rangeB.addEventListener("input", () => {
      setEnd(Number(rangeB.value));
      const v = videoEl();
      if (v) v.currentTime = trimEnd;
    });
    const commitInput = (input, setter) => {
      const sec = parseClock(input.value);
      if (Number.isFinite(sec)) setter(sec);
      else renderTrim();
    };
    startInput.addEventListener("change", () => commitInput(startInput, setStart));
    endInput.addEventListener("change", () => commitInput(endInput, setEnd));
    for (const input of [startInput, endInput]) {
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") input.blur();
        e.stopPropagation(); // keep YouTube's keyboard shortcuts out of the text box
      });
      input.addEventListener("blur", () => renderTrim());
    }
    const nowBtn = (setter, label) => h("button", { type: "button", title: `Set the ${label} to where the video is now`, text: "Now", onclick: () => setter(videoEl()?.currentTime || 0) });

    const trimBody = h("div", { class: "trim", hidden: true },
      h("div", { class: "slider" }, h("div", { class: "track" }), fill, rangeA, rangeB),
      h("div", { class: "times" },
        h("div", { class: "time" }, h("span", { text: "Start" }), h("div", { class: "row2" }, h("div", { class: "grow" }, startInput), nowBtn(setStart, "start"))),
        h("div", { class: "time" }, h("span", { text: "End" }), h("div", { class: "row2" }, h("div", { class: "grow" }, endInput), nowBtn(setEnd, "end")))),
      lengthEl,
      exactRow);
    trimToggle.addEventListener("change", () => {
      trimOn = trimToggle.checked;
      trimBody.hidden = !trimOn;
      if (trimOn && trimEnd <= trimStart) {
        trimStart = 0;
        trimEnd = duration();
      }
      renderTrim();
      renderQuality();
    });

    const trimSection = h("div", { class: "section" },
      h("label", { class: "row" }, trimToggle, h("span", { text: "Trim to a part of the video" })),
      trimBody);

    // ---------------------------------------------------------- options & folder
    const thumb = h("input", { type: "checkbox" });
    thumb.checked = prefs.thumbnail !== false;
    thumb.addEventListener("change", () => { prefs.thumbnail = thumb.checked; savePrefs(); });
    const cookies = h("input", { type: "checkbox" });
    cookies.checked = Boolean(prefs.cookies);
    cookies.addEventListener("change", () => { prefs.cookies = cookies.checked; savePrefs(); });

    const folderEl = h("div", { class: "folder grow" });
    const renderFolder = () => {
      folderEl.textContent = prefs.folder || (helper ? "Downloads" : "Your Downloads folder");
      folderEl.title = prefs.folder || "";
    };
    const changeFolder = h("button", { type: "button", text: "Change", onclick: async () => {
      if (!helper) return checkHelper();
      changeFolder.disabled = true;
      const res = await send({ type: "SIMPL_TOOL_YTDL_PICK_FOLDER", folder: prefs.folder });
      changeFolder.disabled = false;
      if (res?.ok && res.folder) {
        prefs.folder = res.folder;
        savePrefs();
        renderFolder();
      } else if (!res?.ok && res?.error) toast(res.error);
    } });
    const helperNote = h("span", { class: "small muted" });

    // ---------------------------------------------------------- download & jobs
    const goBtn = h("button", { class: "primary", type: "button", html: `${icon("download", 14)} Download` });
    const jobsBox = h("div", { class: "jobs" });
    function refreshButton() {
      if (scope === "playlist") {
        goBtn.disabled = !helper || !listId;
        goBtn.title = !helper ? "Set up the helper first" : "";
        return;
      }
      const badTrim = trimOn && !(trimEnd > trimStart);
      goBtn.disabled = !helper || !info?.videoId || badTrim || info?.isLive;
      goBtn.title = !helper ? "Set up the helper first" : info?.isLive ? "Live streams can't be downloaded while they're live" : "";
    }

    const renderJob = (job) => {
      let el = jobEls.get(job.id);
      if (!el) {
        el = {
          root: h("div", { class: "job" }),
          title: h("span", { class: "t" }),
          status: h("span", { class: "s" }),
          bar: h("div", { class: "bar" }, h("span")),
          acts: h("div", { class: "acts" })
        };
        el.root.append(h("div", { class: "top" }, h("div", { class: "grow" }, el.title, el.status)), el.bar, el.acts);
        jobEls.set(job.id, el);
        jobsBox.prepend(el.root);
      }
      el.title.textContent = job.title;
      el.title.title = job.title;
      el.root.classList.toggle("done", job.state === "done");
      const running = job.state === "running" || job.state === "starting";
      const pct = Math.round(job.percent || 0);
      el.bar.hidden = !running && job.state !== "done";
      el.bar.classList.toggle("busy", running && !(job.percent > 0 && job.percent < 100));
      el.bar.firstChild.style.width = `${job.state === "done" ? 100 : pct}%`;
      el.status.classList.toggle("err", job.state === "error");
      if (job.state === "error") el.status.textContent = job.error || "Download failed.";
      else if (job.state === "done") el.status.textContent = `${job.label} · saved${job.note ? ` · ${job.note}` : ""}`;
      else if (job.state === "cancelled") el.status.textContent = `${job.label} · cancelled`;
      else el.status.textContent = [job.label, job.stage, job.percent > 0 && job.percent < 100 ? `${pct}%` : "", job.speed, job.eta ? `${job.eta} left` : ""].filter(Boolean).join(" · ");
      el.acts.textContent = "";
      if (running) {
        el.acts.append(h("button", { type: "button", class: "danger", text: "Cancel", onclick: () => send({ type: "SIMPL_TOOL_YTDL_CANCEL", id: job.id }) }));
      } else {
        if (job.state === "done" && job.file) {
          el.acts.append(
            h("button", { type: "button", text: job.isFolder ? "Open folder" : "Show in folder", onclick: () => send({ type: "SIMPL_TOOL_YTDL_REVEAL", path: job.file }) }));
          if (!job.isFolder) el.acts.append(h("button", { type: "button", text: "Open", onclick: () => send({ type: "SIMPL_TOOL_YTDL_REVEAL", path: job.file, open: true }) }));
        }
        el.acts.append(h("button", { type: "button", class: "ghost", text: "Dismiss", onclick: () => {
          send({ type: "SIMPL_TOOL_YTDL_CLEAR", id: job.id });
          el.root.remove();
          jobEls.delete(job.id);
        } }));
      }
    };

    goBtn.addEventListener("click", async () => {
      if (goBtn.disabled) return;
      const isMp3 = prefs.format === "mp3";
      const whole = scope === "playlist";
      const qualityText = quality.selectedOptions[0]?.textContent?.replace(/\s*\(.*\)$/, "") || "";
      const trimText = !whole && trimOn ? ` · ${clock(trimStart)}–${clock(trimEnd)}` : "";
      const countText = whole ? ` · ${playlist?.count ? `${playlist.count >= 100 ? "100+" : playlist.count} videos` : "playlist"}` : "";
      const label = `${isMp3 ? "MP3" : "MP4"} ${qualityText}${trimText}${countText}`;
      goBtn.disabled = true;
      const res = await send({
        type: "SIMPL_TOOL_YTDL_START",
        url: whole ? `https://www.youtube.com/playlist?list=${listId}` : `https://www.youtube.com/watch?v=${info.videoId}`,
        videoId: whole ? "" : info.videoId,
        title: whole ? safeName(playlist?.title, "Playlist") : safeName(info.title, "YouTube video"),
        playlist: whole,
        label,
        options: {
          format: prefs.format,
          height: isMp3 ? 0 : Number(quality.value) || 1080,
          bitrate: isMp3 ? quality.value : "192",
          compatible: compatible.checked,
          start: !whole && trimOn ? trimStart : null,
          end: !whole && trimOn ? trimEnd : null,
          exact: !whole && trimOn && !isMp3 && exact.checked,
          folder: prefs.folder,
          thumbnail: thumb.checked,
          cookies: cookies.checked
        }
      });
      refreshButton();
      if (!res?.ok) {
        if (res?.setup) {
          helper = null;
          renderSetup(res);
          refreshButton();
        }
        toast(res?.error || "Couldn't start the download.");
        return;
      }
      renderJob(res.job);
      toast(`Downloading ${label}`);
    });

    const onMessage = (message) => {
      if (message?.type === "SIMPL_YTDL_EVENT" && message.job) {
        renderJob(message.job);
        if (message.job.state === "done") toast(`Saved: ${message.job.title}`);
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);

    // ---------------------------------------------------------- layout
    ui.body.append(
      setupBox,
      scopeBox,
      seg,
      h("div", { class: "field" }, h("span", { text: "Quality" }), quality),
      qualityHint,
      compatibleRow,
      trimSection,
      h("div", { class: "section" },
        h("label", { class: "row", title: "Adds the video thumbnail as cover art, plus title and channel, so it looks right in music players." }, thumb, h("span", { text: "Add cover art and title" })),
        h("label", { class: "row", title: "Sends your YouTube cookies to the helper for this download only, for age-restricted, private or members-only videos. Leave off otherwise: heavy downloading while signed in can get an account flagged." },
          cookies, h("span", { text: "Use my YouTube sign-in (age-restricted videos)" }))),
      h("div", { class: "section" },
        h("div", { class: "field", style: { margin: "0" } }, h("span", { text: "Save to" }),
          h("div", { class: "row2" }, folderEl, changeFolder))),
      jobsBox
    );
    ui.foot.hidden = false;
    ui.foot.append(helperNote, h("span", { class: "grow" }), goBtn);

    // ---------------------------------------------------------- load the video
    const loadPlaylist = async () => {
      listId = listIdOf();
      playlist = null;
      if (listId && listId !== playlist?.id) {
        renderScope();
        const res = await send({ type: "SIMPL_TOOL_YT_PLAYLIST", listId });
        if (listId === listIdOf()) {
          playlist = { id: listId, title: res?.ok ? res.title : "", count: res?.ok ? (res.videos || []).length : 0 };
          // Open on a playlist or album page (no video playing): default to the whole thing.
          if (!videoIdOf()) scope = "playlist";
        }
      }
      renderScope();
    };

    const loadInfo = async () => {
      const wanted = videoIdOf();
      info = null;
      refreshButton();
      if (!wanted) {
        ui.setSubtitle(listIdOf() ? "Playlist" : "Open a video or playlist to download it");
        renderScope();
        return;
      }
      let res = null;
      // Right after YouTube switches videos the player can still describe the old one; retry briefly.
      for (let i = 0; i < 6; i += 1) {
        res = await send({ type: "SIMPL_TOOL_YTDL_INFO" });
        if (res?.ok && (res.videoId === wanted || !res.videoId)) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      if (!res?.ok || (res.videoId && res.videoId !== wanted)) res = { ok: true, title: document.title.replace(/ - YouTube$/, ""), duration: 0, heights: [] };
      info = { ...res, videoId: wanted };
      trimStart = 0;
      trimEnd = duration();
      renderQuality();
      renderTrim();
      renderScope();
    };

    const poll = setInterval(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        if (videoIdOf() !== info?.videoId) loadInfo();
        if (listIdOf() !== listId) loadPlaylist();
      }
    }, 800);

    function cleanup() {
      clearInterval(poll);
      chrome.runtime.onMessage.removeListener(onMessage);
      globalThis.SimplTools?.closed("ytdl");
    }

    renderFolder();
    renderQuality();
    await Promise.all([loadInfo(), checkHelper(), loadPlaylist()]);
    const existing = await send({ type: "SIMPL_TOOL_YTDL_JOBS" });
    for (const job of existing?.jobs || []) renderJob(job);

    return { stop: () => ui.close() };
  };

  globalThis.SimplTools.register("ytdl", { start });
})();
