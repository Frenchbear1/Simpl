// Simpl stand-in for adsbygoogle.js: accepts ad slots without loading ads.
(function () {
  "use strict";
  const queue = {
    loaded: true,
    push(item) {
      if (item && typeof item.onload === "function") {
        try { item.onload(); } catch {}
      }
      return 0;
    }
  };
  const previous = window.adsbygoogle;
  window.adsbygoogle = queue;
  if (Array.isArray(previous)) {
    previous.forEach((item) => queue.push(item));
  }
  for (const ins of document.querySelectorAll("ins.adsbygoogle")) {
    ins.setAttribute("data-adsbygoogle-status", "done");
    ins.setAttribute("data-ad-status", "unfilled");
  }
})();
