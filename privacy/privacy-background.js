// Privacy & focus (service-worker side):
//   - cookie banner results reported by privacy/consent.js
//   - the privacy report: what Simpl blocked on each site (needs the optional
//     declarativeNetRequestFeedback permission, asked on the report page)
//   - Focus mode: block chosen sites on a schedule or for a while (session DNR rules)
//   - Tab manager: suspend tabs you haven't used for a while
//
// Storage (chrome.storage.local):
//   simpl_privacy_prefs   { cookieReject, cookieHideFallback, cookieAllowSites[] }
//   simpl_privacy_report  { since, sites: { host: { consent, hidden, rules: { "<list>:<ruleId>": n }, total, last } } }
//   simpl_focus           { sites[], schedule: { on, days[], start, end }, until, breakUntil, yt* }
//   simpl_tab_prefs       { autoSuspend, minutes, skipPinned, skipAudio }
//   simpl_tab_sessions    [{ id, name, created, tabs: [{ url, title, pinned }] }]   (tab manager page)
(() => {
  "use strict";
  const local = chrome.storage.local;
  const session = chrome.storage.session;
  const REPORT_KEY = "simpl_privacy_report";
  const FOCUS_KEY = "simpl_focus";
  const TAB_PREFS_KEY = "simpl_tab_prefs";
  const FEEDBACK = { permissions: ["declarativeNetRequestFeedback"] };
  const FOCUS_RULE_BASE = 7000;
  const FOCUS_PRIORITY = 2_000_000;
  const MAX_SITES = 400;
  const MAX_RULES_PER_SITE = 80;
  const isWeb = (url = "") => /^https?:/i.test(url);
  const hostOf = (url) => {
    try {
      return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    } catch {
      return "";
    }
  };
  const cleanSite = (value) => {
    let s = String(value || "").trim().toLowerCase();
    if (!s) return "";
    if (!/^[a-z]+:\/\//.test(s)) s = `https://${s}`;
    try {
      return new URL(s).hostname.replace(/^www\./, "").replace(/\.$/, "");
    } catch {
      return "";
    }
  };
  const siteMatches = (host, sites) => sites.some((s) => host === s || host.endsWith(`.${s}`));

  // ------------------------------------------------------------ report storage (serialized writes)
  let writeQueue = Promise.resolve();
  const updateReport = (fn) => {
    writeQueue = writeQueue.catch(() => {}).then(async () => {
      const data = (await local.get(REPORT_KEY))[REPORT_KEY] || {};
      const report = { since: data.since || Date.now(), sites: data.sites || {} };
      fn(report);
      const hosts = Object.keys(report.sites);
      if (hosts.length > MAX_SITES) {
        hosts.sort((a, b) => (report.sites[b].last || 0) - (report.sites[a].last || 0));
        for (const h of hosts.slice(MAX_SITES)) delete report.sites[h];
      }
      await local.set({ [REPORT_KEY]: report });
    });
    return writeQueue;
  };
  const siteEntry = (report, host) => {
    report.sites[host] ||= { consent: 0, hidden: 0, rules: {}, total: 0, last: 0 };
    return report.sites[host];
  };

  // ------------------------------------------------------------ privacy report: blocked requests
  // Chrome keeps matched rules for 5 minutes and allows ~20 reads per 10 minutes, so read once a minute.
  const tabHosts = new Map();
  let lastPoll = 0;
  let pollChain = Promise.resolve();
  const hasFeedback = () => chrome.permissions.contains(FEEDBACK).catch(() => false);

  // Matches can show up a moment after later ones, so remember which ones were counted
  // (by tab, rule and time) instead of trusting a "seen up to" time.
  const pollOnce = async (force) => {
    if (!chrome.declarativeNetRequest.getMatchedRules) return { ok: false };
    if (!force && Date.now() - lastPoll < 40000) return { ok: true, skipped: true };
    if (!(await hasFeedback())) return { ok: false, noPermission: true };
    lastPoll = Date.now();
    const since = Date.now() - 6 * 60000;
    let info;
    try {
      info = await chrome.declarativeNetRequest.getMatchedRules({ minTimeStamp: since });
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
    const seenList = ((await session.get("simpl_privacy_seen")).simpl_privacy_seen || []).filter((k) => Number(k.split("|")[2]) > since);
    const seen = new Set(seenList);
    const fresh = [];
    for (const m of info?.rulesMatchedInfo || []) {
      if (!/^simpl_/.test(m.rule?.rulesetId || "")) continue;
      const key = `${m.tabId}|${m.rule.rulesetId}:${m.rule.ruleId}|${m.timeStamp}`;
      if (seen.has(key)) continue;
      seen.add(key);
      fresh.push(m);
    }
    if (!fresh.length) return { ok: true, added: 0 };
    await session.set({ simpl_privacy_seen: [...seen].slice(-5000) }).catch(() => {});
    // Hosts of tabs we haven't seen navigate yet.
    for (const tabId of new Set(fresh.map((m) => m.tabId))) {
      if (tabId >= 0 && !tabHosts.has(tabId)) {
        const tab = await chrome.tabs.get(tabId).catch(() => null);
        if (tab && isWeb(tab.url)) tabHosts.set(tabId, hostOf(tab.url));
      }
    }
    // Chrome sometimes logs a page's early requests (preloads) without a tab. Give those to the
    // tab whose own blocked request is closest in time, if one is within 3 seconds.
    const withTab = (info?.rulesMatchedInfo || []).filter((m) => m.tabId >= 0);
    const tabFor = (m) => {
      if (m.tabId >= 0) return m.tabId;
      let best = null;
      for (const o of withTab) if (Math.abs(o.timeStamp - m.timeStamp) < 3000 && (!best || Math.abs(o.timeStamp - m.timeStamp) < Math.abs(best.timeStamp - m.timeStamp))) best = o;
      return best ? best.tabId : -1;
    };
    await updateReport((report) => {
      for (const m of fresh) {
        const host = tabHosts.get(tabFor(m));
        if (!host) continue;
        const entry = siteEntry(report, host);
        const key = `${m.rule.rulesetId.replace(/^simpl_/, "")}:${m.rule.ruleId}`;
        if (entry.rules[key] || Object.keys(entry.rules).length < MAX_RULES_PER_SITE) entry.rules[key] = (entry.rules[key] || 0) + 1;
        entry.total = (entry.total || 0) + 1;
        entry.last = Math.max(entry.last || 0, m.timeStamp);
      }
    });
    return { ok: true, added: fresh.length };
  };
  // One read at a time, so two can't count the same match.
  const pollMatched = (force = false) => {
    pollChain = pollChain.catch(() => {}).then(() => pollOnce(force));
    return pollChain;
  };

  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.url || info.status === "loading") {
      // Requests from the old page come before this; read them first.
      if (info.url && tabHosts.has(tabId) && hostOf(info.url) !== tabHosts.get(tabId)) pollMatched().catch(() => {});
      if (isWeb(tab.url)) tabHosts.set(tabId, hostOf(tab.url));
    }
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    pollMatched().catch(() => {}).finally(() => tabHosts.delete(tabId));
  });

  // ------------------------------------------------------------ focus mode
  const getFocus = async () => {
    const f = (await local.get(FOCUS_KEY))[FOCUS_KEY] || {};
    return {
      sites: Array.isArray(f.sites) ? f.sites.map(cleanSite).filter(Boolean) : [],
      schedule: { on: false, days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00", ...(f.schedule || {}) },
      until: Number(f.until) || 0,
      breakUntil: Number(f.breakUntil) || 0,
      breaksToday: f.breaksToday || { day: "", n: 0 },
      ytShorts: Boolean(f.ytShorts),
      ytRecs: Boolean(f.ytRecs),
      ytComments: Boolean(f.ytComments),
      ytOnlyFocus: Boolean(f.ytOnlyFocus)
    };
  };
  const minutesOf = (hhmm) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ""));
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  };
  // Is `date` inside the schedule? Windows may cross midnight (22:00 → 06:00).
  const inSchedule = (schedule, date = new Date()) => {
    if (!schedule?.on) return false;
    const start = minutesOf(schedule.start);
    const end = minutesOf(schedule.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) return false;
    const now = date.getHours() * 60 + date.getMinutes();
    const days = new Set((schedule.days || []).map(Number));
    if (start < end) return days.has(date.getDay()) && now >= start && now < end;
    // Overnight: the part after midnight belongs to the previous day.
    if (now >= start) return days.has(date.getDay());
    if (now < end) return days.has((date.getDay() + 6) % 7);
    return false;
  };
  const focusState = (f, now = Date.now()) => {
    const manual = f.until > now;
    const scheduled = inSchedule(f.schedule, new Date(now));
    const onBreak = f.breakUntil > now;
    return { active: (manual || scheduled) && !onBreak && f.sites.length > 0, manual, scheduled, onBreak, focusTime: manual || scheduled };
  };
  const blockedUrl = (url) => `${chrome.runtime.getURL("privacy/blocked.html")}#${encodeURIComponent(url)}`;
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  let applied = "";
  const applyFocus = async () => {
    const f = await getFocus();
    const st = focusState(f);
    const key = st.active ? f.sites.join(",") : "";
    await session.set({ simpl_focus_active: st.active }).catch(() => {});
    // Content scripts can't read session storage; the YouTube hider needs "is it focus time".
    const live = (await local.get("simpl_focus_live")).simpl_focus_live || {};
    if (live.active !== st.active || live.focusTime !== st.focusTime) await local.set({ simpl_focus_live: { active: st.active, focusTime: st.focusTime } });
    if (key !== applied) {
      applied = key;
      const existing = (await chrome.declarativeNetRequest.getSessionRules()).filter((r) => r.id >= FOCUS_RULE_BASE && r.id < FOCUS_RULE_BASE + 1000);
      const addRules = st.active ? f.sites.slice(0, 900).map((site, i) => ({
        id: FOCUS_RULE_BASE + i,
        priority: FOCUS_PRIORITY,
        action: { type: "redirect", redirect: { regexSubstitution: `${chrome.runtime.getURL("privacy/blocked.html")}#\\0` } },
        condition: { regexFilter: `^https?://([^/?#]*\\.)?${escapeRe(site)}([:/?#].*)?$`, resourceTypes: ["main_frame"], requestDomains: [site] }
      })) : [];
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: existing.map((r) => r.id), addRules });
      if (st.active) {
        // Tabs already open on a blocked site.
        for (const tab of await chrome.tabs.query({})) {
          if (isWeb(tab.url) && siteMatches(hostOf(tab.url), f.sites)) chrome.tabs.update(tab.id, { url: blockedUrl(tab.url) }).catch(() => {});
        }
      }
    }
    // Wake up at the next change (end of a timer or break, or the next minute for the schedule).
    const nexts = [f.until, f.breakUntil].filter((t) => t > Date.now());
    if (f.schedule.on) nexts.push(Date.now() + 60000);
    if (nexts.length) chrome.alarms.create("simpl-focus", { when: Math.min(...nexts) + 500 });
    else chrome.alarms.clear("simpl-focus");
    return { ...st, focus: f };
  };

  // Sites that change pages without loading (YouTube, X…) skip the network rule.
  chrome.tabs.onUpdated.addListener(async (tabId, info) => {
    if (!info.url || !isWeb(info.url)) return;
    const active = (await session.get("simpl_focus_active")).simpl_focus_active;
    if (!active) return;
    const f = await getFocus();
    if (siteMatches(hostOf(info.url), f.sites)) chrome.tabs.update(tabId, { url: blockedUrl(info.url) }).catch(() => {});
  });

  const saveFocus = async (patch) => {
    const f = { ...(await getFocus()), ...patch };
    if (patch.sites) f.sites = [...new Set(patch.sites.map(cleanSite).filter(Boolean))].sort();
    await local.set({ [FOCUS_KEY]: f });
    return applyFocus();
  };

  // ------------------------------------------------------------ tabs: suspend idle ones
  const getTabPrefs = async () => ({ autoSuspend: false, minutes: 60, skipPinned: true, skipAudio: true, ...((await local.get(TAB_PREFS_KEY))[TAB_PREFS_KEY] || {}) });
  const suspendable = (tab, prefs) => !tab.active && !tab.discarded && isWeb(tab.url) && tab.status !== "loading"
    && !(prefs.skipPinned && tab.pinned) && !(prefs.skipAudio && tab.audible) && tab.autoDiscardable !== false;
  const suspendIdle = async () => {
    const prefs = await getTabPrefs();
    if (!prefs.autoSuspend) return 0;
    const cutoff = Date.now() - Math.max(5, Number(prefs.minutes) || 60) * 60000;
    let n = 0;
    for (const tab of await chrome.tabs.query({})) {
      if (suspendable(tab, prefs) && (tab.lastAccessed || Date.now()) < cutoff) {
        if (await chrome.tabs.discard(tab.id).catch(() => null)) n += 1;
      }
    }
    return n;
  };
  const scheduleSuspend = async () => {
    const prefs = await getTabPrefs();
    if (prefs.autoSuspend) chrome.alarms.create("simpl-tab-suspend", { periodInMinutes: 5 });
    else chrome.alarms.clear("simpl-tab-suspend");
  };

  // ------------------------------------------------------------ alarms & startup
  const schedulePoll = async () => {
    if (await hasFeedback()) chrome.alarms.create("simpl-privacy-poll", { periodInMinutes: 1 });
    else chrome.alarms.clear("simpl-privacy-poll");
  };
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === "simpl-focus") applyFocus().catch(() => {});
    if (alarm.name === "simpl-tab-suspend") suspendIdle().catch(() => {});
    if (alarm.name === "simpl-privacy-poll") pollMatched().catch(() => {});
  });
  chrome.permissions.onAdded?.addListener(() => schedulePoll());
  chrome.permissions.onRemoved?.addListener(() => schedulePoll());
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[TAB_PREFS_KEY]) scheduleSuspend().catch(() => {});
  });
  const boot = () => {
    applied = "-";
    applyFocus().catch(() => {});
    scheduleSuspend().catch(() => {});
    schedulePoll().catch(() => {});
  };
  chrome.runtime.onStartup.addListener(boot);
  chrome.runtime.onInstalled.addListener(boot);
  boot();

  // ------------------------------------------------------------ messages
  const today = () => new Date().toDateString();
  const handlers = {
    SIMPL_PRIVACY_CONSENT: async (message, sender) => {
      const host = hostOf(sender.tab?.url || sender.url || "");
      if (!host) return { ok: false };
      await updateReport((report) => {
        const entry = siteEntry(report, host);
        if (message.action === "hidden") entry.hidden = (entry.hidden || 0) + 1;
        else entry.consent = (entry.consent || 0) + 1;
        entry.cmp = String(message.cmp || "").slice(0, 40);
        entry.last = Date.now();
      });
      return { ok: true };
    },
    SIMPL_PRIVACY_REPORT_GET: async () => {
      const poll = await pollMatched(true).catch(() => ({ ok: false }));
      await writeQueue;
      return { ok: true, report: (await local.get(REPORT_KEY))[REPORT_KEY] || { since: Date.now(), sites: {} }, feedback: await hasFeedback(), poll };
    },
    SIMPL_PRIVACY_REPORT_CLEAR: async () => {
      await writeQueue;
      await local.set({ [REPORT_KEY]: { since: Date.now(), sites: {} } });
      return { ok: true };
    },
    SIMPL_PRIVACY_PERMISSION_CHANGED: async () => {
      await schedulePoll();
      return { ok: true, feedback: await hasFeedback() };
    },
    SIMPL_FOCUS_GET: async () => ({ ok: true, ...(await applyFocus()) }),
    SIMPL_FOCUS_SAVE: async (message) => {
      const allowed = ["sites", "schedule", "ytShorts", "ytRecs", "ytComments", "ytOnlyFocus"];
      const patch = Object.fromEntries(Object.entries(message.patch || {}).filter(([k]) => allowed.includes(k)));
      return { ok: true, ...(await saveFocus(patch)) };
    },
    SIMPL_FOCUS_START: async (message) => {
      const minutes = Math.max(1, Math.min(24 * 60, Number(message.minutes) || 25));
      return { ok: true, ...(await saveFocus({ until: Date.now() + minutes * 60000, breakUntil: 0 })) };
    },
    SIMPL_FOCUS_STOP: async () => ({ ok: true, ...(await saveFocus({ until: 0 })) }),
    // A short break from the blocked page. At most 3 a day, so it stays a choice and not a reflex.
    SIMPL_FOCUS_BREAK: async (message) => {
      const f = await getFocus();
      const count = f.breaksToday.day === today() ? f.breaksToday.n : 0;
      if (count >= 3) return { ok: false, error: "No breaks left today. You've got this." };
      const minutes = Math.max(1, Math.min(15, Number(message.minutes) || 5));
      const st = await saveFocus({ breakUntil: Date.now() + minutes * 60000, breaksToday: { day: today(), n: count + 1 } });
      return { ok: true, breaksLeft: 2 - count, ...st };
    },
    SIMPL_FOCUS_ADD_SITE: async (message) => {
      const f = await getFocus();
      const site = cleanSite(message.site);
      if (!site) return { ok: false, error: "That doesn't look like a website." };
      return { ok: true, site, ...(await saveFocus({ sites: [...f.sites, site] })) };
    },
    SIMPL_TABS_SUSPEND: async (message) => {
      const ids = Array.isArray(message.tabIds) ? message.tabIds : [];
      let n = 0;
      for (const id of ids) if (await chrome.tabs.discard(id).catch(() => null)) n += 1;
      return { ok: true, suspended: n };
    },
    SIMPL_TABS_SUSPEND_IDLE_NOW: async () => ({ ok: true, suspended: await suspendIdle() })
  };

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const handler = message && handlers[message.type];
    if (!handler) return false;
    Promise.resolve().then(() => handler(message, sender))
      .then((result) => sendResponse(result || { ok: false }))
      .catch((error) => sendResponse({ ok: false, error: error?.message || String(error) }));
    return true;
  });

  self.SimplPrivacyBackground = Object.freeze({ applyFocus, inSchedule, focusState, pollMatched, suspendIdle, getFocus });
})();
