// The list of Simpl tools. Shared by the popup, the settings page and the service worker.
// `files` are injected into the page (after toolkit/kit.js) when the tool opens.
// `run` is "page" (opens on the page), "browser" (works on tabs, no page UI).
(() => {
  "use strict";
  const P = (d) => d; // icon paths, 24×24 stroke icons
  const TOOLS = [
    // ---- Save & capture
    { id: "pdf", name: "Links to PDF", group: "Save & capture", run: "page", files: ["toolkit/link-picker.js"],
      desc: "Pick a group of links, or describe them to AI, and merge every page into one PDF.",
      keywords: "merge pdf links crawl print bundle combine",
      icon: P('<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/><path d="M9.5 13h5M9.5 16.5h5"/>') },
    { id: "pagepdf", name: "Save page as PDF", group: "Save & capture", run: "browser",
      desc: "Save this page as a clean PDF in one click.",
      keywords: "print pdf save export",
      icon: P('<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>') },
    { id: "shot", name: "Screenshot", group: "Save & capture", run: "page", files: ["toolkit/screenshot.js"],
      desc: "Capture what you see, the whole page, an area, or one element.",
      keywords: "capture image png screen full page",
      icon: P('<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="3"/>') },
    { id: "transcript", name: "YouTube transcript", group: "Save & capture", run: "page", files: ["toolkit/transcript.js"], youtube: true,
      desc: "Read, search and download a video's transcript (or a whole playlist's).",
      keywords: "youtube captions subtitles srt vtt text",
      icon: P('<rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="M7 11h4M13 11h4M7 15h7"/>') },
    // @store-exclude-start (needs the helper app; left out of the Chrome Web Store build)
    { id: "ytdl", name: "YouTube download", group: "Save & capture", run: "page", files: ["toolkit/ytdl.js"], youtube: true,
      desc: "Save a video as MP4 or its audio as MP3. Pick the quality and trim it to just the part you want.",
      keywords: "youtube download mp3 mp4 video audio save trim clip yt-dlp",
      icon: P('<rect x="2.5" y="4" width="19" height="13" rx="3"/><path d="m10 8 4 2.5-4 2.5z"/><path d="M12 17v4M9 19l3 2 3-2"/>') },
    // @store-exclude-end
    { id: "markdown", name: "Copy as Markdown", group: "Save & capture", run: "page", files: ["toolkit/page-text.js"],
      desc: "Copy the main text of this page as clean Markdown, ready for notes or AI.",
      keywords: "markdown article text reader copy md",
      icon: P('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 15V9l2.5 3L12 9v6M16 9v6M14 13l2 2 2-2"/>') },
    { id: "images", name: "Grab images", group: "Save & capture", run: "page", files: ["toolkit/grab.js"],
      desc: "See every image on the page in a gallery and download the ones you want.",
      keywords: "images pictures download gallery photos",
      icon: P('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>') },
    { id: "links", name: "List links", group: "Save & capture", run: "page", files: ["toolkit/grab.js"],
      desc: "Every link on the page in one list. Filter, copy or export them.",
      keywords: "links urls export csv copy",
      icon: P('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>') },
    { id: "table", name: "Table to CSV", group: "Save & capture", run: "page", files: ["toolkit/grab.js"],
      desc: "Click any table to copy it or download it as a spreadsheet.",
      keywords: "table csv excel spreadsheet export data",
      icon: P('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16M15 4v16"/>') },

    // ---- Measure & inspect
    { id: "ruler", name: "Ruler", group: "Measure & inspect", run: "page", files: ["toolkit/ruler.js"],
      desc: "A true-to-scale ruler across your screen, in inches or centimeters. Drag to measure.",
      keywords: "ruler measure scale inch cm mm size distance",
      icon: P('<path d="M3 17 17 3l4 4L7 21z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/>') },
    { id: "color", name: "Color picker", group: "Measure & inspect", run: "page", files: ["toolkit/color.js"],
      desc: "Pick any color on screen and copy it as HEX, RGB or HSL. See the page's palette.",
      keywords: "color eyedropper hex rgb palette",
      icon: P('<path d="m14 7 3 3"/><path d="M5 19l1-4 9.5-9.5a2.1 2.1 0 0 1 3 3L9 18z"/>') },
    { id: "inspect", name: "Inspect styles", group: "Measure & inspect", run: "page", files: ["toolkit/inspect.js"],
      desc: "Hover anything to see its size, font, colors and spacing. Click to copy its CSS.",
      keywords: "inspect font css size spacing what font",
      icon: P('<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/><path d="M11 8v6M8 11h6"/>') },
    { id: "wordcount", name: "Word count", group: "Measure & inspect", run: "page", files: ["toolkit/page-text.js"],
      desc: "Words, characters and reading time for the page or the text you selected.",
      keywords: "words count characters reading time",
      icon: P('<path d="M4 6h16M4 12h10M4 18h7"/><path d="M17 15v6M14 18h6"/>') },
    { id: "qr", name: "QR code", group: "Measure & inspect", run: "page", files: ["toolkit/qr.js"],
      desc: "Show a QR code for this page (or any text) to open it on your phone.",
      keywords: "qr code phone share",
      icon: P('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/>') },

    // ---- Automate
    { id: "flows", name: "Flows", group: "Automate", run: "page", files: ["toolkit/flows.js"],
      desc: "Record what you do on a site once, then replay it with one click or automatically.",
      keywords: "record replay automate macro flow repeat autofill",
      icon: P('<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.5 6H15a3 3 0 0 1 0 6H9a3 3 0 0 0 0 6h6.5"/>') },
    { id: "autoscroll", name: "Auto-scroll", group: "Automate", run: "page", files: ["toolkit/page-tweaks.js"],
      desc: "Scroll the page hands-free at a speed you choose.",
      keywords: "scroll auto reading teleprompter",
      icon: P('<path d="M12 4v16"/><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>') },
    { id: "refresh", name: "Auto-refresh", group: "Automate", run: "page", files: ["toolkit/page-tweaks.js"],
      desc: "Reload this tab every few seconds or minutes until you stop it.",
      keywords: "reload refresh timer interval",
      icon: P('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>') },

    // ---- Page tweaks
    { id: "video", name: "Video speed", group: "Page tweaks", run: "page", files: ["toolkit/video.js"],
      desc: "Speed up any video up to 16×, loop it, pop it out, or save a frame.",
      keywords: "video speed playback fast slow pip picture loop",
      icon: P('<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>') },
    { id: "edit", name: "Edit page text", group: "Page tweaks", run: "page", files: ["toolkit/page-tweaks.js"],
      desc: "Type straight onto the page to change any text, for mockups or screenshots.",
      keywords: "edit design mode text change mockup",
      icon: P('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>') },
    { id: "dark", name: "Dark page", group: "Page tweaks", run: "page", files: ["toolkit/page-tweaks.js"],
      desc: "Turn a bright page dark, keeping photos and videos as they are.",
      keywords: "dark mode night invert",
      icon: P('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>') },
    { id: "unlock", name: "Allow copy", group: "Page tweaks", run: "page", files: ["toolkit/page-tweaks.js"],
      desc: "Turn copying, selecting, pasting and right-click back on where a site blocks them.",
      keywords: "copy paste right click select unblock",
      icon: P('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.8-1.2"/>') },
    { id: "password", name: "Password maker", group: "Page tweaks", run: "page", files: ["toolkit/password.js"],
      desc: "Make a strong password and fill it into the sign-up form on this page.",
      keywords: "password generate strong random passphrase",
      icon: P('<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M15 8l2 2"/>') },

    // ---- Tabs
    { id: "tablinks", name: "Copy tab links", group: "Tabs", run: "browser",
      desc: "Copy the title and link of every tab in this window.",
      keywords: "tabs copy urls list markdown",
      icon: P('<rect x="3" y="6" width="14" height="14" rx="2"/><path d="M7 2h12a2 2 0 0 1 2 2v12"/>') },
    { id: "cookies", name: "Export cookies", group: "Tabs", run: "browser",
      desc: "Save this site's cookies as cookies.txt (Netscape) or JSON, for yt-dlp, curl and other tools.",
      keywords: "cookies cookies.txt netscape export yt-dlp curl wget",
      icon: P('<path d="M12 3a9 9 0 1 0 9 9 4 4 0 0 1-4-4 4 4 0 0 1-5-5z"/><path d="M8.5 11.5h.01M12 16h.01M15.5 13.5h.01M8 15.5h.01"/>') },
    { id: "dupes", name: "Close duplicate tabs", group: "Tabs", run: "browser",
      desc: "Close tabs that show the same page twice in this window.",
      keywords: "tabs duplicates close clean",
      icon: P('<rect x="3" y="7" width="13" height="13" rx="2"/><path d="M8 3h11a2 2 0 0 1 2 2v11"/><path d="m7 11 5 5M12 11l-5 5"/>') }
  ];

  const GROUPS = ["Save & capture", "Measure & inspect", "Automate", "Page tweaks", "Tabs"];
  const byId = Object.fromEntries(TOOLS.map((tool) => [tool.id, tool]));
  globalThis.SimplToolCatalog = Object.freeze({ TOOLS, GROUPS, byId });
})();
