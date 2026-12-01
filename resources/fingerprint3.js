// Simpl stand-in for FingerprintJS 3+: load() resolves to an agent with a fixed id.
(function () {
  "use strict";
  const result = { visitorId: "0000000000000000000000000000000a", confidence: { score: 0 }, components: {} };
  const agent = { get: () => Promise.resolve(result) };
  window.FingerprintJS = {
    load: () => Promise.resolve(agent),
    hashComponents: () => result.visitorId,
    componentsToDebugString: () => ""
  };
})();
