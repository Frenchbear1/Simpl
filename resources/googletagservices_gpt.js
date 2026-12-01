// Simpl stand-in for Google Publisher Tag (gpt.js): every call works and is
// chainable, no slot ever loads an ad.
(function () {
  "use strict";
  const noop = function () {};
  const listeners = new Map();
  const chain = (target) => new Proxy(target, {
    get(object, name) {
      if (name in object) {
        return object[name];
      }
      return function () { return chain(object); };
    }
  });
  const makeSlot = (path = "", sizes = [], id = "") => chain({
    getAdUnitPath: () => path,
    getSlotElementId: () => id,
    getSizes: () => [],
    getTargeting: () => [],
    getTargetingKeys: () => [],
    getTargetingMap: () => ({}),
    getResponseInformation: () => null,
    getHtml: () => "",
    getCategoryExclusions: () => [],
    getAttributeKeys: () => [],
    get: () => null
  });
  const slots = [];
  const fire = (type, slot) => {
    for (const listener of listeners.get(type) || []) {
      try { listener({ slot, isEmpty: true, size: null, serviceName: "publisher_ads" }); } catch {}
    }
  };
  const pubads = chain({
    addEventListener(type, listener) {
      if (!listeners.has(type)) {
        listeners.set(type, []);
      }
      listeners.get(type).push(listener);
      return pubads;
    },
    removeEventListener: () => true,
    getSlots: () => slots.slice(),
    getTargeting: () => [],
    getTargetingKeys: () => [],
    isInitialLoadDisabled: () => false,
    refresh(list) {
      (list || slots).forEach((slot) => fire("slotRenderEnded", slot));
      return pubads;
    }
  });
  const googletag = window.googletag || {};
  const queue = Array.isArray(googletag.cmd) ? googletag.cmd : [];
  Object.assign(googletag, {
    apiReady: true,
    pubadsReady: true,
    cmd: { push(...callbacks) { callbacks.forEach((callback) => { try { callback(); } catch {} }); return 0; } },
    pubads: () => pubads,
    companionAds: () => chain({}),
    content: () => chain({}),
    defineSlot(path, sizes, id) { const slot = makeSlot(path, sizes, id); slots.push(slot); return slot; },
    defineOutOfPageSlot(path, id) { const slot = makeSlot(path, [], id); slots.push(slot); return slot; },
    destroySlots: () => true,
    disablePublisherConsole: noop,
    display(id) { const slot = slots.find((entry) => entry.getSlotElementId() === id); if (slot) { fire("slotRenderEnded", slot); } },
    enableServices: noop,
    getVersion: () => "",
    openConsole: noop,
    setAdIframeTitle: noop,
    sizeMapping: () => chain({ build: () => [] }),
    enums: { OutOfPageFormat: {}, TrafficSource: {} },
    secureSignalProviders: { push: noop, clearAllCache: noop }
  });
  window.googletag = googletag;
  googletag.cmd.push(...queue);
})();
