// Simpl: makes PopAds believe it already ran.
(function () {
  "use strict";
  const stub = new Proxy(function () {}, { get: () => stub, apply: () => undefined });
  for (const name of ["PopAds", "popns"]) {
    try { Object.defineProperty(window, name, { value: stub, writable: false, configurable: false }); } catch {}
  }
})();
