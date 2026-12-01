// Simpl: defuses "BlockAdBlock" style detectors.
(function () {
  "use strict";
  const make = () => {
    const detector = {
      onDetected() { return detector; },
      onNotDetected(callback) { try { callback(); } catch {} return detector; },
      check() { return false; },
      emitEvent() { return detector; },
      clearEvent() {},
      setOption() { return detector; }
    };
    return detector;
  };
  window.blockAdBlock = make();
  window.BlockAdBlock = make;
  window.sniffAdBlock = make();
  window.fuckAdBlock = window.fuckAdBlock || make();
})();
