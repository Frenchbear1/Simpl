// Simpl stand-in for analytics.js / gtag.js / gtm.js: keeps pages that wait on
// analytics callbacks working while sending nothing.
(function () {
  "use strict";
  const noop = function () {};
  const runCallback = (value) => {
    const callback = value && (value.hitCallback || value.eventCallback);
    if (typeof callback === "function") {
      setTimeout(() => { try { callback(); } catch {} }, 1);
    }
  };
  const tracker = { get: noop, set: noop, send: noop };
  const ga = function (...args) {
    const last = args[args.length - 1];
    if (typeof last === "function") {
      setTimeout(() => { try { last(tracker); } catch {} }, 1);
    } else {
      runCallback(last);
    }
  };
  ga.create = () => tracker;
  ga.getByName = () => tracker;
  ga.getAll = () => [tracker];
  ga.remove = noop;
  ga.loaded = true;
  ga.answer = 42;
  const queued = window.ga && window.ga.q;
  window.ga = ga;
  const gaName = window.GoogleAnalyticsObject;
  if (typeof gaName === "string" && gaName && gaName !== "ga") {
    window[gaName] = ga;
  }
  if (Array.isArray(queued)) {
    queued.forEach((entry) => { try { ga(...entry); } catch {} });
  }
  const dataLayer = window.dataLayer;
  if (dataLayer && typeof dataLayer.push === "function") {
    const push = dataLayer.push.bind(dataLayer);
    dataLayer.push = (...items) => {
      items.forEach(runCallback);
      return push(...items);
    };
    if (Array.isArray(dataLayer)) {
      dataLayer.forEach(runCallback);
    }
    dataLayer.hide && dataLayer.hide.end && setTimeout(() => { try { dataLayer.hide.end(); } catch {} }, 1);
  }
  if (typeof window.gtag !== "function") {
    window.gtag = function (...args) { args.forEach(runCallback); };
  }
  window._gaq = window._gaq || { push: noop };
  window.google_tag_manager = window.google_tag_manager || {};
})();
