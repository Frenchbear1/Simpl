// Cookie banner auto-reject. Runs in every frame of every web page (it is tiny until a banner
// shows up). It answers cookie popups with "Reject" so sites don't get consent to track you:
//
// 1. Known consent platforms (OneTrust, Cookiebot, Didomi, Quantcast, Usercentrics, Sourcepoint,
//    TrustArc, Google Funding Choices and ~20 more): click their own "Reject all" button, or open
//    their settings, switch everything optional off and save.
// 2. Any other banner: find a fixed dialog that talks about cookies or consent and click its
//    "Reject all / Decline / Only necessary" button (in 15 languages), or go through its settings.
// 3. If a banner offers no way to say no, hide it and give the page its scrolling back
//    (can be turned off in Settings → Ad blocking).
//
// Off when ad blocking is off, when the site is paused, or when the setting is off.
(() => {
  "use strict";
  if (window.__simplConsentLoaded) return;
  window.__simplConsentLoaded = true;
  if (!/^https?:$/.test(location.protocol)) return;

  const PREFS_KEY = "simpl_privacy_prefs";
  const IS_TOP = window === window.top;
  const WATCH_MS = 45000;
  const MAX_ACTIONS = 4;

  const COOKIE_WORDS = /cookie|consent|gdpr|ccpa|store and\/or access information|einwilligung|zustimmung|rgpd|témoins|traceurs|consentimiento|consenso|toestemming|consentimento|zgod|samtycke|samtykke|evästeet|souhlas|súhlas|çerez|galletas|συναίνεσ/i;
  // "Reject" in plain words, in many languages. Must be the whole meaning of the button.
  const REJECT = new RegExp([
    "^(reject|decline|deny|refuse|disagree)( all| everything| all cookies| cookies| optional cookies| non-essential cookies| additional cookies| and close)?$",
    "^(i )?(do not|don't) (accept|agree|consent)$",
    "^(reject|decline|deny|refuse) (all )?(optional|non[- ]?essential|additional|unnecessary|marketing)( cookies)?$",
    "^(use |allow |accept )?(only|strictly)? ?(necessary|essential|required|functional)( cookies)?( only)?$",
    "^(continue|proceed) without (accepting|agreeing|consent(ing)?)",
    "^(necessary|essential|required) (cookies )?only$",
    "^only (necessary|essential|required)( cookies)?$",
    "^no,? thanks?$",
    "^(alle )?ablehnen$", "^(alles )?ablehnen$", "^nur (notwendige|erforderliche|essenzielle|technisch notwendige)( cookies)?( (akzeptieren|zulassen|erlauben))?$", "^weiter ohne (einwilligung|zustimmung)$",
    "^(tout )?refuser( tout)?$", "^continuer sans accepter$", "^refuser (les )?cookies( non essentiels)?$", "^je refuse$",
    "^rechazar( todo| todas)?( las cookies)?$", "^(solo|sólo) (necesarias|esenciales)$", "^no acepto$",
    "^rifiuta( tutto| tutti)?$", "^(solo|accetta solo) (necessari|essenziali)$", "^continua senza accettare$",
    "^(alles |alle )?weigeren$", "^alleen (noodzakelijke|functionele)( cookies)?$",
    "^(rejeitar|recusar)( tudo| todos)?$", "^apenas (necessários|essenciais)$",
    "^odrzuć( wszystko| wszystkie)?$", "^(avvisa|neka|avböj)( alla)?$", "^(afvis|afslå)( alle)?$", "^avvis( alle)?$",
    "^hylkää( kaikki)?$", "^odmítnout( vše)?$", "^odmietnuť( všetko)?$", "^elutasít(om|ás)?( mindet)?$", "^(reddet|tümünü reddet)$",
    "^απόρριψη( όλων)?$", "^отклонить( все)?$", "^відхилити( все)?$", "^拒绝(全部)?$", "^すべて拒否$", "^거부$"
  ].join("|"), "i");
  const ACCEPT = /\b(accept|agree|allow all|got it|ok|okay|akzeptieren|zustimmen|accepter|j'accepte|aceptar|accetta|accepteren|aceitar|akceptuj|godkänn|accepter|hyväksy|souhlasím)\b/i;
  const WITHOUT = /without|ohne|sans|sin |senza|zonder|sem |bez /i;
  const SETTINGS = /^(manage|customi[sz]e|settings|preferences|options|more options|cookie settings|cookie preferences|manage (cookies|options|preferences|settings|choices)|privacy settings|let me choose|show purposes|einstellungen|anpassen|optionen|mehr optionen|paramètres|personnaliser|gérer|configurar|personalizar|opciones|gestionar|impostazioni|personalizza|gestisci|instellingen|aanpassen|beheren|definições|gerir|ustawienia|inställningar|indstillinger|innstillinger|asetukset|nastavení)/i;
  const SAVE = /^(save|confirm|submit|apply)( (my|and exit|& exit|settings|preferences|choices|selection|and close))*$|^(save|confirm) (my )?(choices|settings|preferences|selection)|^speichern|^auswahl (speichern|bestätigen)|^einstellungen speichern|^enregistrer|^confirmer|^valider|^guardar|^confirmar|^salva|^conferma|^opslaan|^bevestigen|^zapisz|^spara|^gem|^lagre|^tallenna|^uložit/i;

  // Known consent platforms. reject: their "reject" buttons, best first. settings → then save:
  // the route through their settings when there is no reject button on the first layer.
  const CMPS = [
    { name: "OneTrust", banner: "#onetrust-banner-sdk, #onetrust-pc-sdk", reject: "#onetrust-reject-all-handler, .ot-pc-refuse-all-handler, #onetrust-pc-sdk .ot-pc-refuse-all-handler", settings: "#onetrust-pc-btn-handler", save: ".save-preference-btn-handler, #onetrust-pc-sdk .ot-btn-container button.save-preference-btn-handler" },
    { name: "Cookiebot", banner: "#CybotCookiebotDialog", reject: "#CybotCookiebotDialogBodyButtonDecline, #CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll, [data-cookiebot-decline]", settings: "#CybotCookiebotDialogBodyLevelButtonCustomize, #CybotCookiebotDialogNavDetails", save: "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowallSelection, #CybotCookiebotDialogBodyButtonAcceptSelected" },
    { name: "Didomi", banner: "#didomi-notice, #didomi-popup, .didomi-popup-container", reject: "#didomi-notice-disagree-button, .didomi-continue-without-agreeing, #didomi-popup .didomi-components-button--disagree, button[aria-label^='Disagree to all']", settings: "#didomi-notice-learn-more-button", save: ".didomi-consent-popup-actions button[aria-label^='Disagree'], .didomi-components-button--save" },
    { name: "Quantcast", banner: ".qc-cmp2-container, #qc-cmp2-container, #qc-cmp2-ui", reject: "button.qc-cmp2-reject-all, .qc-cmp2-header-links button:first-child", settings: ".qc-cmp2-summary-buttons button[mode='secondary']", save: ".qc-cmp2-footer button[mode='primary'], .qc-cmp2-buttons-desktop button[mode='primary']" },
    { name: "Usercentrics", banner: "#usercentrics-root, #usercentrics-cmp-ui, aside#usercentrics-cmp-ui", reject: "[data-testid='uc-deny-all-button'], #deny, button.uc-deny-button, [data-action-type='deny']", settings: "[data-testid='uc-more-button'], #more", save: "[data-testid='uc-save-button'], #save", shadow: true },
    { name: "TrustArc", banner: "#truste-consent-track, #truste-consent-content, .truste_box_overlay, #consent_blackbar", reject: "#truste-consent-required, .truste-button2, .rejectAll, a.call[aria-label*='Decline' i]" },
    { name: "Sourcepoint", banner: ".message-container, .message-component, #notice", frameOnly: true, reject: "button.sp_choice_type_REJECT_ALL, button[title='Reject all' i], button[title='Reject' i], button[aria-label='Reject all' i], button.sp_choice_type_13", settings: "button.sp_choice_type_12, button[title*='settings' i], button[title*='options' i]", save: "button.sp_choice_type_SAVE_AND_EXIT, button[title*='Save' i]" },
    { name: "Google Funding Choices", banner: ".fc-consent-root, .fc-dialog-container", reject: ".fc-cta-do-not-consent, button[aria-label='Do not consent'], .fc-vendor-preferences-toggle-off", settings: ".fc-cta-manage-options", save: ".fc-confirm-choices" },
    { name: "Osano", banner: ".osano-cm-dialog, .osano-cm-window", reject: ".osano-cm-denyAll, .osano-cm-deny, .osano-cm-button--type_deny" },
    { name: "Complianz", banner: ".cmplz-cookiebanner, #cmplz-cookiebanner-container", reject: ".cmplz-deny, .cmplz-btn.cmplz-deny" },
    { name: "CookieYes", banner: ".cky-consent-container, #cookie-law-info-bar, .cky-consent-bar", reject: ".cky-btn-reject, #cookie_action_close_header_reject, .cli_action_button[data-cli_action='reject']" },
    { name: "Cookie Notice", banner: "#cookie-notice, #cookie-law-info-bar", reject: "#cn-refuse-cookie, .cn-refuse-cookie" },
    { name: "Termly", banner: "[data-tid='banner'], .termly-styles-root", reject: "[data-tid='banner-decline'], button.t-declineButton" },
    { name: "iubenda", banner: "#iubenda-cs-banner", reject: ".iubenda-cs-reject-btn, button.iubenda-cs-reject-btn" },
    { name: "Klaro", banner: ".klaro .cookie-notice, .klaro .cookie-modal", reject: ".klaro .cn-decline, .klaro .cm-btn-decline" },
    { name: "Axeptio", banner: "#axeptio_overlay, .axeptio_widget", reject: "#axeptio_btn_dismiss, button[aria-label*='Refuse' i], button.ButtonGroup__BtnStyle-sc-1usw1pe-0:first-child" },
    { name: "consentmanager", banner: "#cmpbox, #cmpwrapper", reject: ".cmpboxbtnno, #cmpbntnotxt, a.cmpboxbtn.cmpboxbtnno, [data-cmp-action='reject']", shadow: true },
    { name: "Borlabs", banner: "#BorlabsCookieBox, .brlbs-cmpnt-container", reject: "[data-cookie-refuse], a._brlbs-refuse-btn, ._brlbs-refuse, .brlbs-btn-accept-only-essential" },
    { name: "Shopify", banner: "#shopify-pc__banner", reject: "#shopify-pc__banner__btn-decline" },
    { name: "Ketch", banner: "#lanyard_root", reject: "#lanyard_root button[aria-label*='Reject' i], #lanyard_root button[aria-label*='Deny' i]" },
    { name: "Civic", banner: "#ccc, #ccc-notify", reject: "#ccc-reject-settings, #ccc-notify-reject" },
    { name: "Moove GDPR", banner: "#moove_gdpr_cookie_info_bar", reject: ".moove-gdpr-infobar-reject-btn" },
    { name: "CookieFirst", banner: ".cookiefirst-root, [data-cookiefirst-widget]", reject: "[data-cookiefirst-action='reject']" },
    { name: "Cookie Script", banner: "#cookiescript_injected", reject: "#cookiescript_reject" },
    { name: "Piwik PRO", banner: "#ppms_cm_popup_overlay, #ppms_cm_consent_popup", reject: "#ppms_cm_reject-all, #ppms_cm_disagree" },
    { name: "Securiti", banner: ".cmp-banner-root, #securiti-banner", reject: ".cc-deny-btn, button.reject-all" },
    { name: "HubSpot", banner: "#hs-eu-cookie-confirmation", reject: "#hs-eu-decline-button" },
    { name: "Ezoic", banner: "#ez-cookie-dialog-wrapper", reject: "#ez-reject-all, #ez-manage-settings ~ .ez-cmp-btn-reject" },
    { name: "Fides", banner: "#fides-banner, #fides-overlay", reject: "#fides-banner .fides-reject-all-button, .fides-reject-all-button" },
    { name: "LiveRamp", banner: "#_evidon_banner, .evidon-banner", reject: "#_evidon-decline-button, .evidon-banner-declinebutton" },
    { name: "Wix", banner: "[data-hook='consent-banner-root']", reject: "[data-hook='consent-banner-decline-button']" },
    { name: "Squarespace", banner: ".sqs-cookie-banner-v2", reject: ".sqs-cookie-banner-v2-cta.decline, .sqs-cookie-banner-v2-decline" },
    { name: "Cookie Consent (Osano OSS)", banner: ".cc-window.cc-banner, .cc-window.cc-floating", reject: ".cc-deny, .cc-btn.cc-deny" },
    { name: "Termly v2", banner: "#termly-code-snippet-support", reject: "[data-tid='banner-decline']" }
  ];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const textOf = (el) => String(el.innerText || el.textContent || el.value || el.getAttribute?.("aria-label") || el.title || "").replace(/\s+/g, " ").trim();

  // querySelectorAll that also looks inside open shadow roots (Usercentrics, consentmanager…).
  const deepAll = (selector, root = document, out = [], depth = 0) => {
    try {
      out.push(...root.querySelectorAll(selector));
    } catch {
      return out;
    }
    if (depth > 3) return out;
    const hosts = root.querySelectorAll("*");
    for (let i = 0; i < hosts.length && i < 6000; i += 1) {
      const sr = hosts[i].shadowRoot;
      if (sr) deepAll(selector, sr, out, depth + 1);
    }
    return out;
  };

  const visible = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement || e.getRootNode?.().host) {
      const cs = getComputedStyle(e);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
    }
    return true;
  };
  const firstVisible = (selector) => (selector ? deepAll(selector).find(visible) : null);
  // A banner drawn inside a shadow root can have a zero-size host.
  const shown = (el) => visible(el) || Boolean(el.shadowRoot && [...el.shadowRoot.querySelectorAll("*")].slice(0, 500).some(visible));
  const firstShown = (selector) => (selector ? deepAll(selector).find(shown) : null);

  const click = (el) => {
    try {
      el.scrollIntoView?.({ block: "nearest" });
    } catch {}
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
      el.dispatchEvent(new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, composed: true, view: window }));
    }
    el.click();
  };

  let actions = 0;
  const done = new WeakSet();
  let reported = false;
  const report = (action, cmp) => {
    if (reported && action !== "hidden") return;
    reported = true;
    try {
      chrome.runtime.sendMessage({ type: "SIMPL_PRIVACY_CONSENT", action, cmp, frameHost: location.hostname }, () => void chrome.runtime.lastError);
    } catch {}
    document.documentElement.dataset.simplConsent = action;
  };

  // Buttons and links a person could click inside `root`.
  const clickables = (root) => {
    const list = [];
    const scan = (r) => {
      for (const el of r.querySelectorAll("button, a, [role='button'], input[type='button'], input[type='submit'], [onclick], [tabindex='0']")) list.push(el);
      for (const el of r.querySelectorAll("*")) if (el.shadowRoot) scan(el.shadowRoot);
    };
    scan(root);
    if (root.shadowRoot) scan(root.shadowRoot);
    return list.filter(visible);
  };
  const isRejectText = (t) => t.length > 1 && t.length < 60 && REJECT.test(t) && (!ACCEPT.test(t) || WITHOUT.test(t) || /only|nur|seulement|solo|alleen|apenas/i.test(t));
  const navigatesAway = (el) => {
    if (el.localName !== "a") return false;
    const href = el.getAttribute("href") || "";
    if (!href || href === "#" || /^javascript:/i.test(href) || el.getAttribute("role") === "button") return false;
    try {
      const u = new URL(href, location.href);
      return u.pathname !== location.pathname || u.origin !== location.origin;
    } catch {
      return false;
    }
  };
  const findReject = (root) => clickables(root).find((el) => !navigatesAway(el) && isRejectText(textOf(el)));
  const findByText = (root, re) => clickables(root).find((el) => {
    const t = textOf(el);
    return t.length < 60 && re.test(t) && !navigatesAway(el);
  });

  // Switch off every optional purpose inside a settings dialog.
  const switchOffOptional = (root) => {
    let n = 0;
    const scan = (r) => {
      for (const box of r.querySelectorAll("input[type='checkbox']:checked:not(:disabled)")) {
        const label = textOf(box.closest("label, li, tr, div") || box);
        if (/necessary|essential|required|strictly|notwendig|nécessaires|necesarias|necessari/i.test(label) && !/not necessary/i.test(label)) continue;
        box.click();
        if (box.checked) {
          box.checked = false;
          box.dispatchEvent(new Event("change", { bubbles: true }));
        }
        n += 1;
      }
      for (const sw of r.querySelectorAll("[role='switch'][aria-checked='true'], [role='checkbox'][aria-checked='true']")) {
        if (sw.getAttribute("aria-disabled") === "true") continue;
        click(sw);
        n += 1;
      }
      for (const el of r.querySelectorAll("*")) if (el.shadowRoot) scan(el.shadowRoot);
    };
    scan(root);
    return n;
  };

  const waitFor = async (fn, ms = 2500) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const v = fn();
      if (v) return v;
      await sleep(120);
    }
    return null;
  };
  const gone = (el) => waitFor(() => !shown(el), 1500);

  // ------------------------------------------------------------ hide (last resort)
  const unlockScroll = () => {
    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.overflow === "hidden" || cs.overflowY === "hidden") el.style.setProperty("overflow", "auto", "important");
      if (cs.position === "fixed" && el === document.body) el.style.setProperty("position", "static", "important");
    }
    document.documentElement.classList.remove("sp-message-open", "didomi-popup-open", "ot-overflow-hidden", "cmp-open");
    document.body?.classList.remove("modal-open", "no-scroll", "noscroll", "overflow-hidden", "didomi-popup-open", "cookie-consent-open");
  };
  const hide = (el, cmp) => {
    const top = outerFixed(el) || el;
    top.style.setProperty("display", "none", "important");
    top.setAttribute("data-simpl-consent-hidden", "");
    // Dimmed full-screen overlays that came with the banner.
    for (const o of document.querySelectorAll("body > div, body > section, body > aside")) {
      if (o === top || !visible(o)) continue;
      const cs = getComputedStyle(o);
      const r = o.getBoundingClientRect();
      if (cs.position === "fixed" && r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9 && textOf(o).length < 40 && Number(cs.zIndex) > 100) {
        o.style.setProperty("display", "none", "important");
        o.setAttribute("data-simpl-consent-hidden", "");
      }
    }
    unlockScroll();
    report("hidden", cmp);
  };

  // ------------------------------------------------------------ banners we don't know
  const fixedish = (el) => {
    for (let e = el, i = 0; e && e.nodeType === 1 && i < 12; e = e.parentElement, i += 1) {
      const pos = getComputedStyle(e).position;
      if (pos === "fixed" || pos === "sticky") return true;
      if (e.localName === "dialog" || e.getAttribute("role") === "dialog" || e.getAttribute("role") === "alertdialog" || e.getAttribute("aria-modal") === "true") return true;
    }
    return false;
  };
  const outerFixed = (el) => {
    let best = null;
    for (let e = el, i = 0; e && e.nodeType === 1 && e !== document.body && i < 14; e = e.parentElement, i += 1) {
      const pos = getComputedStyle(e).position;
      if (pos === "fixed" || pos === "sticky" || e.localName === "dialog") best = e;
    }
    return best;
  };
  const CANDIDATES = [
    "[id*='cookie' i]", "[class*='cookie' i]", "[id*='consent' i]", "[class*='consent' i]", "[id*='gdpr' i]", "[class*='gdpr' i]",
    "[id*='cmp' i]", "[class*='cmp-' i]", "[id*='privacy' i]", "[class*='privacy' i]", "[aria-label*='cookie' i]", "[aria-label*='consent' i]",
    "[aria-label*='privacy' i]", "[role='dialog']", "[role='alertdialog']", "[aria-modal='true']", "dialog[open]"
  ].join(",");
  const genericBanners = () => {
    const found = [];
    const seen = new Set();
    // Plus fixed bars and boxes near the top of the page, whatever they're called.
    const loose = [];
    for (const el of document.body?.children || []) {
      loose.push(el);
      for (const child of el.children) loose.push(child);
    }
    const looseFixed = loose.slice(0, 400).filter((el) => {
      const pos = getComputedStyle(el).position;
      return pos === "fixed" || pos === "sticky";
    });
    for (const el of [...deepAll(CANDIDATES), ...looseFixed]) {
      if (el === document.body || el === document.documentElement || seen.has(el)) continue;
      if (!visible(el) || !fixedish(el)) continue;
      const text = textOf(el);
      if (text.length < 20 || text.length > 6000 || !COOKIE_WORDS.test(text)) continue;
      if (found.some((f) => f.contains(el))) continue;
      for (let i = found.length - 1; i >= 0; i -= 1) if (el.contains(found[i])) found.splice(i, 1);
      found.push(el);
      seen.add(el);
    }
    // Inside a consent iframe the whole page is the banner.
    if (!IS_TOP && document.body && !found.length) {
      const text = textOf(document.body);
      if (text.length > 20 && text.length < 8000 && COOKIE_WORDS.test(text)) found.push(document.body);
    }
    return found;
  };

  // ------------------------------------------------------------ handling one banner
  const handleKnown = async (cmp) => {
    const banner = firstShown(cmp.banner);
    if (!banner || done.has(banner)) return false;
    if (cmp.frameOnly && IS_TOP && !/privacy-mgmt|sp-prod|sourcepoint|cmp/i.test(location.hostname)) {
      // Sourcepoint's layout classes are generic; only trust them inside its iframe.
      return false;
    }
    done.add(banner);
    actions += 1;
    let btn = firstVisible(cmp.reject) || findReject(banner);
    if (btn) {
      click(btn);
      report("rejected", cmp.name);
      if (!(await gone(banner)) && shown(banner) && visible(banner) && prefs.cookieHideFallback !== false) hide(banner, cmp.name);
      return true;
    }
    const settings = firstVisible(cmp.settings) || findByText(banner, SETTINGS);
    if (settings) {
      click(settings);
      btn = await waitFor(() => firstVisible(cmp.reject) || deepAll(cmp.banner).filter(visible).map(findReject).find(Boolean));
      if (btn) {
        click(btn);
        report("rejected", cmp.name);
        return true;
      }
      const roots = deepAll(cmp.banner).filter(visible);
      roots.forEach(switchOffOptional);
      const save = firstVisible(cmp.save) || roots.map((r) => findByText(r, SAVE)).find(Boolean);
      if (save) {
        click(save);
        report("rejected", cmp.name);
        return true;
      }
    }
    if (prefs.cookieHideFallback !== false && shown(banner)) hide(banner, cmp.name);
    return true;
  };

  let settingsTried = false;
  const handleGeneric = async (banner) => {
    if (done.has(banner)) return;
    done.add(banner);
    actions += 1;
    let btn = findReject(banner);
    if (btn) {
      click(btn);
      report("rejected", "generic");
      await gone(banner);
      return;
    }
    const settings = !settingsTried && findByText(banner, SETTINGS);
    if (settings) {
      settingsTried = true;
      click(settings);
      await sleep(700);
      const panels = [banner, ...genericBanners()].filter(visible);
      btn = panels.map(findReject).find(Boolean);
      if (btn) {
        click(btn);
        report("rejected", "generic");
        return;
      }
      const changed = panels.reduce((n, p) => n + switchOffOptional(p), 0);
      const save = panels.map((p) => findByText(p, SAVE)).find(Boolean);
      if (save && (changed || panels.length)) {
        click(save);
        report("rejected", "generic");
        return;
      }
    }
    // Only an "Accept" button: hide the banner instead of agreeing.
    const accept = clickables(banner).some((el) => ACCEPT.test(textOf(el)));
    if (accept && prefs.cookieHideFallback !== false && visible(banner)) hide(banner, "generic");
  };

  let prefs = {};
  let running = false;
  let queued = false;
  const scan = async () => {
    if (running) {
      queued = true;
      return;
    }
    running = true;
    try {
      for (const cmp of CMPS) {
        if (actions >= MAX_ACTIONS) return;
        if (deepAll(cmp.banner).length) await handleKnown(cmp);
      }
      if (actions >= MAX_ACTIONS) return;
      for (const banner of genericBanners()) {
        if (actions >= MAX_ACTIONS) break;
        if (CMPS.some((c) => { try { return banner.matches(c.banner) || banner.closest(c.banner); } catch { return false; } })) continue;
        await handleGeneric(banner);
      }
    } finally {
      running = false;
      if (queued) {
        queued = false;
        setTimeout(scan, 200);
      }
    }
  };

  const hostMatches = (host, list) => {
    const h = host.replace(/^www\./, "");
    return list.some((s) => {
      const site = String(s || "").toLowerCase().replace(/^www\./, "");
      return site && (h === site || h.endsWith(`.${site}`));
    });
  };

  const begin = async () => {
    let data;
    try {
      data = await chrome.storage.local.get([PREFS_KEY, "simpl_strict_ads_enabled", "simpl_paused_sites"]);
    } catch {
      return;
    }
    prefs = data[PREFS_KEY] || {};
    if (prefs.cookieReject === false || data.simpl_strict_ads_enabled === false) return;
    let topHost = location.hostname;
    try {
      topHost = IS_TOP ? location.hostname : new URL(document.referrer || location.href).hostname;
    } catch {}
    const paused = Array.isArray(data.simpl_paused_sites) ? data.simpl_paused_sites : [];
    const allowed = Array.isArray(prefs.cookieAllowSites) ? prefs.cookieAllowSites : [];
    if (hostMatches(topHost, paused) || hostMatches(topHost, allowed)) return;

    // Busy pages change all the time: scan at most every 250 ms at first, then every 1.5 s.
    const started = Date.now();
    let timer = 0;
    let last = 0;
    const kick = () => {
      if (timer) return;
      const gap = Date.now() - started < 8000 ? 250 : 1500;
      timer = setTimeout(() => {
        timer = 0;
        last = Date.now();
        scan();
      }, Math.max(60, gap - (Date.now() - last)));
    };
    const observer = new MutationObserver(kick);
    const watch = () => {
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "open", "hidden"] });
      kick();
    };
    if (document.documentElement) watch();
    else document.addEventListener("DOMContentLoaded", watch, { once: true });
    setTimeout(() => observer.disconnect(), WATCH_MS);
  };
  begin();
})();
