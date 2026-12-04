// Video speed: control any HTML5 video on the page. Speed up to 16×, skip, loop,
// picture-in-picture and saving the current frame.
(() => {
  "use strict";
  if (globalThis.SimplToolVideo) return;
  globalThis.SimplToolVideo = true;
  const { h, icon, createHost, toast, download, safeName, send, clamp } = globalThis.SimplKit;

  const PANEL_CSS = `
    .bar { top: auto; bottom: 22px; }
    .speed { min-width: 54px; text-align: center; font: 750 15px/1 Inter, system-ui, sans-serif; font-variant-numeric: tabular-nums; }
    .bar button { padding: 0 9px; }
  `;

  const pickVideo = (exclude) => {
    const vids = [...document.querySelectorAll("video")].filter((v) => v !== exclude && v.getBoundingClientRect().width > 40);
    const score = (v) => {
      const r = v.getBoundingClientRect();
      const visibleArea = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
      return visibleArea + (v.paused ? 0 : 1e7);
    };
    return vids.sort((a, b) => score(b) - score(a))[0] || null;
  };

  const start = async () => {
    let video = pickVideo();
    if (!video) {
      toast("There's no video on this page.");
      return { oneShot: true };
    }
    const { host, shadow } = createHost("video", PANEL_CSS);
    let wanted = video.playbackRate || 1;
    const speedEl = h("span", { class: "speed" });
    const b = (html, title, fn) => {
      const el = h("button", { type: "button", html, title });
      el.addEventListener("mousedown", (e) => e.preventDefault());
      el.addEventListener("click", fn);
      return el;
    };
    const setSpeed = (s) => {
      wanted = Math.round(clamp(s, 0.1, 16) * 100) / 100;
      video.playbackRate = wanted;
      speedEl.textContent = `${wanted}×`;
    };
    const loopBtn = b("Loop", "Play this video on repeat", () => {
      video.loop = !video.loop;
      loopBtn.classList.toggle("on", video.loop);
    });
    const others = document.querySelectorAll("video").length > 1;
    const bar = h("div", { class: "bar", role: "toolbar", "aria-label": "Video" },
      b("−10s", "Back 10 seconds (←)", () => { video.currentTime = Math.max(0, video.currentTime - 10); }),
      b(icon("minus"), "Slower ( [ )", () => setSpeed(wanted - (wanted > 4 ? 1 : 0.25))),
      speedEl,
      b(icon("plus"), "Faster ( ] )", () => setSpeed(wanted + (wanted >= 4 ? 1 : 0.25))),
      b("+10s", "Forward 10 seconds (→)", () => { video.currentTime += 10; }),
      h("span", { class: "sep" }),
      b("1×", "Normal speed", () => setSpeed(1)),
      b("2×", "", () => setSpeed(2)),
      b("3×", "", () => setSpeed(3)),
      h("span", { class: "sep" }),
      loopBtn,
      b("Pop out", "Picture-in-picture", async () => {
        try {
          video.disablePictureInPicture = false;
          if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
          else await video.requestPictureInPicture();
        } catch {
          toast("This video can't pop out.");
        }
      }),
      b("Save frame", "Save the current frame as an image", async () => {
        try {
          const c = document.createElement("canvas");
          c.width = video.videoWidth;
          c.height = video.videoHeight;
          c.getContext("2d").drawImage(video, 0, 0);
          const blob = await new Promise((r) => c.toBlob(r, "image/png"));
          if (!blob) throw new Error("tainted");
          download(`${safeName(document.title, "frame")} ${Math.floor(video.currentTime)}s.png`, blob);
        } catch {
          // Protected or cross-site video: fall back to a screenshot of it.
          const r = video.getBoundingClientRect();
          host.style.display = "none";
          await new Promise((res) => setTimeout(res, 80));
          await send({ type: "SIMPL_TOOL_SHOT", mode: "region", rect: { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height } });
          host.style.display = "";
        }
      }),
      others ? b("Next video", "Control another video on this page", () => {
        const next = pickVideo(video);
        if (next) {
          video = next;
          wanted = video.playbackRate || 1;
          setSpeed(wanted);
          loopBtn.classList.toggle("on", video.loop);
          video.scrollIntoView({ block: "center", behavior: "smooth" });
        }
      }) : "",
      b(icon("close"), "Close", () => stop()));
    shadow.append(bar);
    setSpeed(wanted);
    loopBtn.classList.toggle("on", video.loop);

    // Sites that reset the speed (or a new video loading) get the chosen speed back.
    const onRate = (e) => {
      const v = e.target;
      if (v instanceof HTMLVideoElement && v === video && Math.abs(v.playbackRate - wanted) > 0.01) {
        setTimeout(() => {
          if (Math.abs(v.playbackRate - wanted) > 0.01) v.playbackRate = wanted;
        }, 0);
      }
    };
    const onPlay = (e) => {
      if (e.target instanceof HTMLVideoElement && e.target === video) video.playbackRate = wanted;
    };
    const onKey = (e) => {
      if (/input|textarea|select/i.test(e.target?.tagName || "") || e.target?.isContentEditable) return;
      if (e.key === "]" || e.key === "d") setSpeed(wanted + (wanted >= 4 ? 1 : 0.25));
      else if (e.key === "[" || e.key === "s") setSpeed(wanted - (wanted > 4 ? 1 : 0.25));
      else if (e.key === "r") setSpeed(1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("ratechange", onRate, true);
    document.addEventListener("loadeddata", onPlay, true);
    document.addEventListener("play", onPlay, true);
    window.addEventListener("keydown", onKey, true);
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      document.removeEventListener("ratechange", onRate, true);
      document.removeEventListener("loadeddata", onPlay, true);
      document.removeEventListener("play", onPlay, true);
      window.removeEventListener("keydown", onKey, true);
      host.remove();
      globalThis.SimplTools.closed("video");
    };
    return { stop };
  };

  globalThis.SimplTools.register("video", { start });
})();
