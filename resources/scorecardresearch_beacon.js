// Simpl stand-in for the comScore beacon.
(function () {
  "use strict";
  const noop = function () {};
  window.COMSCORE = { beacon: noop, purge: () => { window._comscore = []; } };
  window._comscore = [];
})();
