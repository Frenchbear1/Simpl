// Simpl stand-in for FingerprintJS 2: returns a fixed, meaningless id.
(function () {
  "use strict";
  const id = "0000000000000000000000000000000a";
  function Fingerprint2() {}
  Fingerprint2.get = (options, callback) => {
    const done = typeof options === "function" ? options : callback;
    setTimeout(() => { try { done && done([]); } catch {} }, 1);
  };
  Fingerprint2.getPromise = () => Promise.resolve([]);
  Fingerprint2.getV18 = (options, callback) => {
    const done = typeof options === "function" ? options : callback;
    setTimeout(() => { try { done && done(id, []); } catch {} }, 1);
  };
  Fingerprint2.x64hash128 = () => id;
  Fingerprint2.prototype.get = function (callback) {
    setTimeout(() => { try { callback && callback(id, []); } catch {} }, 1);
  };
  window.Fingerprint2 = Fingerprint2;
})();
