// Simpl: defuses FuckAdBlock 3.x.
(function () {
  "use strict";
  function FuckAdBlock() {}
  FuckAdBlock.prototype = {
    check() { return false; },
    clearEvent() {},
    emitEvent() { return this; },
    on(detected, callback) { if (!detected) { try { callback(); } catch {} } return this; },
    onDetected() { return this; },
    onNotDetected(callback) { try { callback(); } catch {} return this; },
    setOption() { return this; },
    options: { set() { return this; }, get() { return undefined; } }
  };
  const instance = new FuckAdBlock();
  window.FuckAdBlock = FuckAdBlock;
  window.fuckAdBlock = instance;
  window.BlockAdBlock = FuckAdBlock;
  window.blockAdBlock = instance;
})();
