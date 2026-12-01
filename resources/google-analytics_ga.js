// Simpl stand-in for the legacy ga.js tracker.
(function () {
  "use strict";
  const noop = function () {};
  const tracker = new Proxy({}, { get: (target, name) => (name === "_getLinkerUrl" ? (url) => url : noop) });
  const gat = { _createTracker: () => tracker, _getTracker: () => tracker, _getTrackerByName: () => tracker, _anonymizeIp: noop, _forceSSL: noop };
  const gaq = {
    push(...items) {
      for (const item of items) {
        if (typeof item === "function") {
          try { item(); } catch {}
        } else if (Array.isArray(item) && item[0] === "_set" && item[1] === "hitCallback" && typeof item[2] === "function") {
          setTimeout(() => { try { item[2](); } catch {} }, 1);
        }
      }
      return 0;
    }
  };
  const queued = Array.isArray(window._gaq) ? window._gaq : [];
  window._gat = gat;
  window._gaq = gaq;
  gaq.push(...queued);
})();
