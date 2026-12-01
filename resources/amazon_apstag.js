// Simpl stand-in for Amazon apstag.js: bid requests return no bids.
(function () {
  "use strict";
  const noop = function () {};
  const previous = window.apstag;
  window.apstag = {
    _Q: [],
    init: noop,
    setDisplayBids: noop,
    targetingKeys: () => [],
    renderImp: noop,
    deleteId: noop,
    rpa: noop,
    upa: noop,
    dpa: noop,
    fetchBids(config, callback) {
      if (typeof callback === "function") {
        setTimeout(() => { try { callback([]); } catch {} }, 1);
      }
    }
  };
  if (previous && Array.isArray(previous._Q)) {
    for (const [name, args] of previous._Q) {
      try { window.apstag[name]?.(...(args || [])); } catch {}
    }
  }
})();
