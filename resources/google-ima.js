// Simpl stand-in for the Google IMA SDK (ima3.js). Video players that wait on
// IMA get a working API whose ad requests fail right away, so they go straight
// to the real video.
(function () {
  "use strict";
  if (window.google && window.google.ima && window.google.ima.__simpl) {
    return;
  }
  const noop = function () {};

  class Emitter {
    constructor() { this._listeners = new Map(); }
    addEventListener(types, listener) {
      for (const type of [].concat(types)) {
        if (!this._listeners.has(type)) { this._listeners.set(type, new Set()); }
        this._listeners.get(type).add(listener);
      }
    }
    removeEventListener(types, listener) {
      for (const type of [].concat(types)) { this._listeners.get(type)?.delete(listener); }
    }
    _emit(type, event) {
      for (const listener of this._listeners.get(type) || []) {
        try { listener(event); } catch {}
      }
    }
  }

  const AdErrorType = { AD_LOAD: "adLoadError", AD_PLAY: "adPlayError" };
  const ErrorCode = { VAST_EMPTY_RESPONSE: 1009, VAST_NO_ADS_AFTER_WRAPPER: 303, UNKNOWN_ERROR: 900 };

  class AdError {
    constructor() { this.type = AdErrorType.AD_LOAD; this.errorCode = ErrorCode.VAST_EMPTY_RESPONSE; this.message = "No ads"; }
    getErrorCode() { return this.errorCode; }
    getVastErrorCode() { return this.errorCode; }
    getInnerError() { return null; }
    getMessage() { return this.message; }
    getType() { return this.type; }
    toString() { return `AdError ${this.errorCode}: ${this.message}`; }
  }
  AdError.ErrorCode = ErrorCode;
  AdError.Type = AdErrorType;

  class AdErrorEvent {
    constructor(userRequestContext) { this._error = new AdError(); this._context = userRequestContext; this.type = "adError"; }
    getError() { return this._error; }
    getUserRequestContext() { return this._context || {}; }
  }
  AdErrorEvent.Type = { AD_ERROR: "adError" };

  const AdEventType = {};
  for (const name of [
    "ALL_ADS_COMPLETED", "AD_BREAK_READY", "AD_BUFFERING", "AD_CAN_PLAY", "AD_METADATA", "AD_PROGRESS", "CLICK",
    "COMPLETE", "CONTENT_PAUSE_REQUESTED", "CONTENT_RESUME_REQUESTED", "DURATION_CHANGE", "FIRST_QUARTILE",
    "IMPRESSION", "INTERACTION", "LINEAR_CHANGED", "LOADED", "LOG", "MIDPOINT", "PAUSED", "RESUMED",
    "SKIPPABLE_STATE_CHANGED", "SKIPPED", "STARTED", "THIRD_QUARTILE", "USER_CLOSE", "VIDEO_CLICKED",
    "VIDEO_ICON_CLICKED", "VOLUME_CHANGED", "VOLUME_MUTED"
  ]) {
    AdEventType[name] = name.toLowerCase();
  }
  const AdEvent = function () {};
  AdEvent.Type = AdEventType;

  class AdsManager extends Emitter {
    constructor() { super(); this.volume = 1; }
    collapse() {}
    configureAdsManager() {}
    destroy() {}
    discardAdBreak() {}
    expand() {}
    focus() {}
    getAdSkippableState() { return false; }
    getCuePoints() { return [0]; }
    getCurrentAd() { return null; }
    getCurrentAdCuePoints() { return []; }
    getRemainingTime() { return 0; }
    getVolume() { return this.volume; }
    init() {}
    isCustomClickTrackingUsed() { return false; }
    isCustomPlaybackUsed() { return false; }
    pause() {}
    requestNextAdBreak() {}
    resize() {}
    resume() {}
    setVolume(value) { this.volume = value; }
    skip() {}
    start() {
      setTimeout(() => {
        this._emit(AdEventType.CONTENT_RESUME_REQUESTED, { type: AdEventType.CONTENT_RESUME_REQUESTED });
        this._emit(AdEventType.ALL_ADS_COMPLETED, { type: AdEventType.ALL_ADS_COMPLETED });
      }, 1);
    }
    stop() {}
    updateAdsRenderingSettings() {}
  }

  class AdsManagerLoadedEvent {
    constructor(context) { this.type = "adsManagerLoaded"; this._context = context; }
    getAdsManager() { return new AdsManager(); }
    getUserRequestContext() { return this._context || {}; }
  }
  AdsManagerLoadedEvent.Type = { ADS_MANAGER_LOADED: "adsManagerLoaded" };

  class AdsLoader extends Emitter {
    constructor() { super(); this._settings = new ImaSdkSettings(); }
    contentComplete() {}
    destroy() {}
    getSettings() { return this._settings; }
    getVersion() { return "3.0.0"; }
    requestAds(request, userRequestContext) {
      setTimeout(() => this._emit(AdErrorEvent.Type.AD_ERROR, new AdErrorEvent(userRequestContext)), 1);
    }
  }

  class AdDisplayContainer { constructor() {} destroy() {} initialize() {} }
  class AdsRequest { constructor() { this.adTagUrl = ""; } setAdWillAutoPlay() {} setAdWillPlayMuted() {} setContinuousPlayback() {} }
  class AdsRenderingSettings { constructor() { this.enablePreloading = false; } }
  class ImaSdkSettings {
    getCompanionBackfill() { return "always"; }
    getDisableCustomPlaybackForIOS10Plus() { return false; }
    getFeatureFlags() { return {}; }
    getLocale() { return "en"; }
    getNumRedirects() { return 0; }
    getPlayerType() { return ""; }
    getPlayerVersion() { return ""; }
    getPpid() { return ""; }
    isCookiesEnabled() { return false; }
    setAutoPlayAdBreaks() {}
    setCompanionBackfill() {}
    setCookiesEnabled() {}
    setDisableCustomPlaybackForIOS10Plus() {}
    setFeatureFlags() {}
    setLocale() {}
    setNumRedirects() {}
    setPlayerType() {}
    setPlayerVersion() {}
    setPpid() {}
    setSessionId() {}
    setVpaidAllowed() {}
    setVpaidMode() {}
  }
  ImaSdkSettings.CompanionBackfillMode = { ALWAYS: "always", ON_MASTER_AD: "on_master_ad" };
  ImaSdkSettings.VpaidMode = { DISABLED: 0, ENABLED: 1, INSECURE: 2 };

  const ima = {
    __simpl: true,
    AdDisplayContainer,
    AdError,
    AdErrorEvent,
    AdEvent,
    AdsLoader,
    AdsManager,
    AdsManagerLoadedEvent,
    AdsRenderingSettings,
    AdsRequest,
    CompanionAdSelectionSettings: class { },
    ImaSdkSettings,
    OmidAccessMode: { DOMAIN: "domain", FULL: "full", LIMITED: "limited" },
    UiElements: { AD_ATTRIBUTION: "adAttribution", COUNTDOWN: "countdown" },
    UniversalAdIdInfo: class { getAdIdRegistry() { return ""; } getAdIdValue() { return ""; } },
    ViewMode: { FULLSCREEN: "fullscreen", NORMAL: "normal" },
    settings: new ImaSdkSettings(),
    VERSION: "3.0.0",
    dai: { api: {} }
  };
  window.google = window.google || {};
  window.google.ima = ima;
  noop();
})();
