// YouTube transcript: read, search and download a video's transcript (or a whole playlist's)
// as text, SRT, VTT, Markdown or JSON. Click any line to jump the video there.
(() => {
  "use strict";
  if (globalThis.SimplToolTranscript) return;
  globalThis.SimplToolTranscript = true;
  const { h, icon, esc, panel, send, toast, download, copy, safeName, sleep } = globalThis.SimplKit;

  const PREFS_KEY = "simpl_transcript_prefs";
  const PANEL_CSS = `
    .meta { display: flex; gap: 6px; align-items: center; margin-bottom: 8px; }
    .meta select { flex: 1; }
    .lines { display: grid; gap: 1px; margin-top: 8px; max-height: min(52vh, 520px); overflow: auto; padding-right: 2px; }
    .line { display: grid; grid-template-columns: 52px 1fr; gap: 8px; padding: 5px 6px; border-radius: 8px; cursor: pointer; align-items: baseline; }
    .line:hover { background: var(--hover); }
    .line.now { background: color-mix(in srgb, var(--accent) 14%, transparent); }
    .line .ts { color: var(--accent); font: 600 11.5px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    .line .tx { color: var(--ink-2); }
    .chapter { padding: 8px 6px 2px; font-weight: 700; font-size: 12px; color: var(--ink); }
    mark { background: #fde68a; color: #0f172a; border-radius: 3px; padding: 0 1px; }
    .loading { display: grid; place-items: center; padding: 30px; color: var(--muted); }
    .error { padding: 12px; border-radius: 10px; background: color-mix(in srgb, var(--danger) 10%, transparent); color: var(--ink-2); }
    .tools { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
    .tools select { width: auto; flex: 1; min-width: 130px; }
    .playlist { margin-top: 10px; padding: 10px; border-radius: 12px; background: var(--surface-2); display: grid; gap: 6px; }
    .playlist .progress { height: 6px; border-radius: 99px; background: var(--hover); overflow: hidden; }
    .playlist .progress span { display: block; height: 100%; width: 0; background: var(--accent); transition: width .3s; }
  `;

  const videoIdOf = (url = location.href) => {
    try {
      const u = new URL(url);
      if (u.searchParams.get("v")) return u.searchParams.get("v");
      const m = /^\/(shorts|live|embed)\/([\w-]{6,})/.exec(u.pathname);
      return m ? m[2] : "";
    } catch {
      return "";
    }
  };
  const listIdOf = () => new URL(location.href).searchParams.get("list") || "";

  const clock = (sec, srt = false, vtt = false) => {
    const s = Math.max(0, sec);
    const hh = Math.floor(s / 3600);
    const mm = Math.floor((s % 3600) / 60);
    const ss = Math.floor(s % 60);
    const ms = Math.round((s - Math.floor(s)) * 1000);
    const p = (n, l = 2) => String(n).padStart(l, "0");
    if (srt) return `${p(hh)}:${p(mm)}:${p(ss)},${p(ms, 3)}`;
    if (vtt) return `${p(hh)}:${p(mm)}:${p(ss)}.${p(ms, 3)}`;
    return hh ? `${hh}:${p(mm)}:${p(ss)}` : `${mm}:${p(ss)}`;
  };

  // Joins lines into readable paragraphs (new paragraph at chapters, sentence ends after ~45s, or long pauses).
  const paragraphs = (data) => {
    const out = [];
    const chapters = [...(data.chapters || [])].sort((x, y) => x.start - y.start);
    let ci = 0;
    let cur = null;
    for (const seg of data.segments) {
      let newChapter = false;
      while (ci < chapters.length && chapters[ci].start <= seg.start + 0.01) {
        if (cur) out.push(cur);
        cur = null;
        out.push({ chapter: chapters[ci].title, start: chapters[ci].start });
        ci += 1;
        newChapter = true;
      }
      const gap = cur ? seg.start - cur.lastStart : 0;
      if (!cur || newChapter || (seg.start - cur.start > 45 && /[.!?]["')]?$/.test(cur.text)) || gap > 8 || seg.start - cur.start > 120) {
        if (cur) out.push(cur);
        cur = { start: seg.start, text: seg.text, lastStart: seg.start };
      } else {
        cur.text += ` ${seg.text}`;
        cur.lastStart = seg.start;
      }
    }
    if (cur) out.push(cur);
    return out;
  };

  const format = (data, kind) => {
    const segs = data.segments;
    const head = `${data.title || "Transcript"}${data.author ? ` · ${data.author}` : ""}\nhttps://www.youtube.com/watch?v=${data.videoId}`;
    switch (kind) {
      case "timed":
        return `${head}\n\n${segs.map((s) => `[${clock(s.start)}] ${s.text}`).join("\n")}\n`;
      case "srt":
        return `${segs.map((s, i) => `${i + 1}\n${clock(s.start, true)} --> ${clock(s.start + (s.dur || 2), true)}\n${s.text}\n`).join("\n")}`;
      case "vtt":
        return `WEBVTT\n\n${segs.map((s) => `${clock(s.start, false, true)} --> ${clock(s.start + (s.dur || 2), false, true)}\n${s.text}\n`).join("\n")}`;
      case "md":
        return `# ${data.title || "Transcript"}\n\n${data.author ? `*${data.author}* · ` : ""}[Watch on YouTube](https://www.youtube.com/watch?v=${data.videoId})\n\n${paragraphs(data).map((p) => (p.chapter ? `## ${p.chapter}` : `**[${clock(p.start)}](https://www.youtube.com/watch?v=${data.videoId}&t=${Math.floor(p.start)}s)** ${p.text}`)).join("\n\n")}\n`;
      case "json":
        return JSON.stringify({ videoId: data.videoId, title: data.title, author: data.author, segments: segs }, null, 2);
      case "plain":
        return `${segs.map((s) => s.text).join(" ").replace(/\s+/g, " ").trim()}\n`;
      default:
        return `${head}\n\n${paragraphs(data).map((p) => (p.chapter ? `== ${p.chapter} ==` : p.text)).join("\n\n")}\n`;
    }
  };
  const EXT = { text: "txt", plain: "txt", timed: "txt", srt: "srt", vtt: "vtt", md: "md", json: "json" };
  const MIME = { json: "application/json", md: "text/markdown;charset=utf-8" };

  const start = async () => {
    const prefs = { format: "text", follow: true, ...((await chrome.storage.local.get(PREFS_KEY))[PREFS_KEY] || {}) };
    const savePrefs = () => chrome.storage.local.set({ [PREFS_KEY]: prefs }).catch(() => {});
    let data = null;
    let currentId = "";
    let lineEls = [];

    const ui = panel({
      tool: "transcript",
      title: "Transcript",
      subtitle: "Loading…",
      iconSvg: '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="M7 11h4M13 11h4M7 15h7"/></svg>',
      width: 400,
      css: PANEL_CSS,
      onClose: () => cleanup()
    });
    const langSel = h("select", { "aria-label": "Language", hidden: true });
    const searchBox = h("input", { type: "search", placeholder: "Search the transcript" });
    const follow = h("input", { type: "checkbox", checked: prefs.follow });
    const lines = h("div", { class: "lines" });
    const playlistBox = h("div", { class: "playlist", hidden: true });
    ui.body.append(h("div", { class: "meta" }, searchBox), h("div", { class: "meta" }, langSel), lines,
      h("label", { class: "row small" }, follow, "Follow the video"), playlistBox);
    const fmtSel = h("select", { "aria-label": "Format" },
      ...[["text", "Text (paragraphs)"], ["timed", "Text with timestamps"], ["plain", "One block of text"], ["md", "Markdown"], ["srt", "SRT subtitles"], ["vtt", "VTT subtitles"], ["json", "JSON"]]
        .map(([v, t]) => h("option", { value: v, text: t, selected: prefs.format === v })));
    const copyBtn = h("button", { type: "button", html: `${icon("copy")} Copy` });
    const dlBtn = h("button", { type: "button", class: "primary", html: `${icon("download")} Download` });
    ui.foot.hidden = false;
    ui.foot.append(h("div", { class: "tools", style: { width: "100%" } }, fmtSel, copyBtn, dlBtn));
    fmtSel.addEventListener("change", () => {
      prefs.format = fmtSel.value;
      savePrefs();
    });
    follow.addEventListener("change", () => {
      prefs.follow = follow.checked;
      savePrefs();
    });

    const video = () => document.querySelector("video.html5-main-video, #movie_player video, video");

    const render = () => {
      lines.textContent = "";
      lineEls = [];
      if (!data) return;
      const q = searchBox.value.trim().toLowerCase();
      const chapters = [...(data.chapters || [])].sort((a, b) => a.start - b.start);
      let ci = 0;
      let shown = 0;
      for (const seg of data.segments) {
        while (!q && ci < chapters.length && chapters[ci].start <= seg.start + 0.01) {
          lines.append(h("div", { class: "chapter", text: chapters[ci].title }));
          ci += 1;
        }
        if (q && !seg.text.toLowerCase().includes(q)) continue;
        const tx = h("span", { class: "tx" });
        if (q) {
          const i = seg.text.toLowerCase().indexOf(q);
          tx.innerHTML = `${esc(seg.text.slice(0, i))}<mark>${esc(seg.text.slice(i, i + q.length))}</mark>${esc(seg.text.slice(i + q.length))}`;
        } else {
          tx.textContent = seg.text;
        }
        const el = h("div", { class: "line", title: "Jump here" }, h("span", { class: "ts", text: clock(seg.start) }), tx);
        el.addEventListener("click", () => {
          const v = video();
          if (v) {
            v.currentTime = seg.start;
            v.play?.().catch(() => {});
          }
        });
        el.dataset.start = String(seg.start);
        lines.append(el);
        lineEls.push({ el, seg });
        shown += 1;
      }
      if (q && !shown) lines.append(h("div", { class: "empty", text: "No line has that." }));
      ui.setSubtitle(`${data.author ? `${data.author} · ` : ""}${data.segments.length} lines${q ? ` · ${shown} match` : ""}`);
    };
    searchBox.addEventListener("input", render);

    let lastNow = null;
    const onTime = () => {
      if (!prefs.follow || !lineEls.length) return;
      const t = video()?.currentTime ?? 0;
      let best = null;
      for (const item of lineEls) {
        if (item.seg.start <= t + 0.2) best = item;
        else break;
      }
      if (best === lastNow) return;
      lastNow?.el.classList.remove("now");
      lastNow = best;
      if (best) {
        best.el.classList.add("now");
        const r = best.el.getBoundingClientRect();
        const box = lines.getBoundingClientRect();
        if (r.top < box.top || r.bottom > box.bottom) lines.scrollTop += r.top - box.top - box.height / 3;
      }
    };
    const timeTimer = setInterval(onTime, 500);

    const load = async (params = "") => {
      const id = videoIdOf();
      if (!id) {
        data = null;
        lines.innerHTML = '<div class="error">Open a video to see its transcript.</div>';
        ui.setSubtitle("No video on this page");
        return;
      }
      currentId = id;
      lines.innerHTML = '<div class="loading">Fetching the transcript…</div>';
      const res = await send({ type: "SIMPL_TOOL_YT_TRANSCRIPT", videoId: id, params });
      if (currentId !== id) return;
      if (!res.ok) {
        data = null;
        lines.innerHTML = `<div class="error">${esc(res.error || "Couldn't get the transcript.")}</div>`;
        ui.setTitle(res.title || "Transcript");
        ui.setSubtitle("No transcript");
        return;
      }
      data = res;
      ui.setTitle(res.title || "Transcript");
      langSel.textContent = "";
      const langs = (res.languages || []).filter((l) => l.params || l.selected);
      langSel.hidden = langs.length < 2;
      for (const l of langs) langSel.append(h("option", { value: l.params, text: l.title, selected: l.selected }));
      render();
      onTime();
      renderPlaylist();
    };
    langSel.addEventListener("change", () => load(langSel.value));

    copyBtn.addEventListener("click", async () => {
      if (!data) return;
      toast((await copy(format(data, fmtSel.value))) ? "Transcript copied" : "Couldn't copy");
    });
    dlBtn.addEventListener("click", () => {
      if (!data) return;
      download(`${safeName(data.title, "transcript")}.${EXT[fmtSel.value]}`, format(data, fmtSel.value), MIME[fmtSel.value]);
    });

    // ---------------------------------------------------------- whole playlist
    let playlistRunning = false;
    const renderPlaylist = () => {
      const list = listIdOf();
      playlistBox.hidden = !list;
      if (!list || playlistRunning) return;
      playlistBox.textContent = "";
      const btn = h("button", { type: "button", html: `${icon("download")} Download the whole playlist` });
      playlistBox.append(h("span", { class: "small muted", text: "This video is in a playlist." }), btn);
      btn.addEventListener("click", () => runPlaylist(list));
    };
    const runPlaylist = async (listId) => {
      playlistRunning = true;
      playlistBox.textContent = "";
      const status = h("span", { class: "small", text: "Reading the playlist…" });
      const bar = h("span");
      const stopBtn = h("button", { type: "button", text: "Stop" });
      let stop = false;
      stopBtn.addEventListener("click", () => { stop = true; });
      playlistBox.append(status, h("div", { class: "progress" }, bar), stopBtn);
      const pl = await send({ type: "SIMPL_TOOL_YT_PLAYLIST", listId });
      if (!pl.ok || !pl.videos?.length) {
        status.textContent = pl.error || "Couldn't read that playlist.";
        playlistRunning = false;
        return;
      }
      const kind = fmtSel.value === "srt" || fmtSel.value === "vtt" ? "timed" : fmtSel.value;
      const parts = [];
      let missing = 0;
      for (const [i, v] of pl.videos.entries()) {
        if (stop) break;
        status.textContent = `${i + 1} of ${pl.videos.length}: ${v.title || v.videoId}`;
        bar.style.width = `${(100 * i) / pl.videos.length}%`;
        const res = await send({ type: "SIMPL_TOOL_YT_TRANSCRIPT", videoId: v.videoId });
        if (res.ok) parts.push(res);
        else missing += 1;
        await sleep(250);
      }
      bar.style.width = "100%";
      const body = kind === "json"
        ? JSON.stringify({ playlist: pl.title, videos: parts.map((p) => ({ videoId: p.videoId, title: p.title, author: p.author, segments: p.segments })) }, null, 2)
        : `${kind === "md" ? `# ${pl.title}\n\n` : `${pl.title}\n\n`}${parts.map((p) => format(p, kind)).join(kind === "md" ? "\n---\n\n" : "\n\n==========\n\n")}`;
      download(`${safeName(pl.title, "playlist")} transcripts.${EXT[kind]}`, body, MIME[kind]);
      status.textContent = `Saved ${parts.length} transcript${parts.length === 1 ? "" : "s"}${missing ? ` (${missing} video${missing === 1 ? "" : "s"} had none)` : ""}.`;
      stopBtn.remove();
      playlistRunning = false;
    };

    // YouTube is a single-page app: follow along when the video changes.
    const onNav = () => {
      if (videoIdOf() !== currentId) load();
    };
    window.addEventListener("yt-navigate-finish", onNav);
    const navTimer = setInterval(onNav, 1500);

    function cleanup() {
      clearInterval(timeTimer);
      clearInterval(navTimer);
      window.removeEventListener("yt-navigate-finish", onNav);
      globalThis.SimplTools.closed("transcript");
    }

    load();
    return { stop: () => ui.close() };
  };

  globalThis.SimplTools.register("transcript", { start });
})();
