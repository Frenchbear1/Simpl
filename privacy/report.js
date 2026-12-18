// Privacy report: per-site counts of what Simpl blocked (from Chrome's matched-rule log, read by
// privacy/privacy-background.js) and cookie banners it refused (privacy/consent.js).
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const FEEDBACK = { permissions: ["declarativeNetRequestFeedback"] };
  const LISTS = { ads: "Ads", privacy: "Trackers", security: "Malware & scams", cookies: "Cookie notices", annoyances: "Annoyances" };
  const focusSite = new URLSearchParams(location.search).get("site") || "";
  const ruleMaps = {};
  let report = { sites: {} };
  let resolved = [];

  const nf = new Intl.NumberFormat();
  const loadRules = async (list) => {
    if (ruleMaps[list]) return ruleMaps[list];
    ruleMaps[list] = (async () => {
      const map = new Map();
      try {
        const rules = await (await fetch(chrome.runtime.getURL(`rules/dnr/${list}.json`))).json();
        for (const r of rules) {
          const type = r.action?.type;
          if (type !== "block" && type !== "redirect") continue;
          const c = r.condition || {};
          // A rule can list several domains and Chrome doesn't say which one matched.
          const doms = c.requestDomains || [];
          let domain = doms.length === 1 ? doms[0] : doms.length > 1 && doms.length <= 3 ? doms.map(base).join(" / ") : "";
          if (!domain && c.urlFilter) domain = (/^\|\|([a-z0-9.-]+)/i.exec(c.urlFilter) || [])[1] || "";
          map.set(r.id, domain || "other");
        }
      } catch {}
      return map;
    })();
    return ruleMaps[list];
  };
  // A friendly owner name: "google-analytics.com" -> "google-analytics.com", strips subdomains.
  const base = (domain) => {
    const parts = domain.split(".");
    const n = parts.length > 2 && /^(co|com|org|net|gov|ac|edu)$/.test(parts[parts.length - 2]) && parts.at(-1).length === 2 ? 3 : 2;
    return parts.slice(-n).join(".");
  };

  const resolve = async () => {
    const lists = new Set();
    for (const s of Object.values(report.sites)) for (const k of Object.keys(s.rules || {})) lists.add(k.split(":")[0]);
    await Promise.all([...lists].filter((l) => LISTS[l]).map(loadRules));
    resolved = [];
    for (const [host, s] of Object.entries(report.sites)) {
      const kinds = {};
      const domains = {};
      let total = 0;
      for (const [key, n] of Object.entries(s.rules || {})) {
        const [list, id] = key.split(":");
        const map = await ruleMaps[list];
        const domain = map?.get(Number(id));
        if (!domain) continue;
        kinds[list] = (kinds[list] || 0) + n;
        const d = domain === "other" || domain.includes(" / ") ? domain : base(domain);
        domains[d] = (domains[d] || 0) + n;
        total += n;
      }
      resolved.push({ host, total, kinds, domains, consent: s.consent || 0, hidden: s.hidden || 0, cmp: s.cmp || "", last: s.last || 0 });
    }
    resolved.sort((a, b) => b.total - a.total || (b.consent + b.hidden) - (a.consent + a.hidden) || b.last - a.last);
  };

  const render = () => {
    const sum = (f) => resolved.reduce((n, s) => n + f(s), 0);
    $("tTotal").textContent = nf.format(sum((s) => s.total));
    $("tTrackers").textContent = nf.format(sum((s) => s.kinds.privacy || 0));
    $("tAds").textContent = nf.format(sum((s) => s.kinds.ads || 0));
    $("tConsent").textContent = nf.format(sum((s) => s.consent + s.hidden));
    $("tSites").textContent = nf.format(resolved.length);
    $("since").textContent = report.since ? `Since ${new Date(report.since).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}. It stays on this computer.` : $("since").textContent;

    // Top companies across sites.
    const all = {};
    for (const s of resolved) for (const [d, n] of Object.entries(s.domains)) if (d !== "other") all[d] = (all[d] || 0) + n;
    const top = Object.entries(all).sort((a, b) => b[1] - a[1]).slice(0, 12);
    const max = top[0]?.[1] || 1;
    const topEl = $("top");
    topEl.textContent = "";
    if (!top.length) topEl.innerHTML = '<p class="empty">Nothing blocked yet. Browse for a bit and come back.</p>';
    for (const [d, n] of top) {
      const row = document.createElement("div");
      row.className = "bar-row";
      row.innerHTML = '<span class="name"></span><span class="track"><span></span></span><span class="n"></span>';
      row.querySelector(".name").textContent = d;
      row.querySelector(".track span").style.width = `${Math.max(3, (n / max) * 100)}%`;
      row.querySelector(".n").textContent = nf.format(n);
      topEl.append(row);
    }

    const q = $("q").value.trim().toLowerCase();
    const list = $("sites");
    list.textContent = "";
    const rows = resolved.filter((s) => !q || s.host.includes(q));
    if (!rows.length) {
      list.innerHTML = '<li class="empty" style="display:block;background:none">No websites yet.</li>';
      return;
    }
    for (const s of rows.slice(0, 300)) {
      const li = document.createElement("li");
      li.dataset.host = s.host;
      const pills = [];
      if (s.kinds.privacy) pills.push(`<span class="pill t">${nf.format(s.kinds.privacy)} trackers</span>`);
      if (s.kinds.ads) pills.push(`<span class="pill">${nf.format(s.kinds.ads)} ads</span>`);
      if (s.kinds.security) pills.push(`<span class="pill s">${nf.format(s.kinds.security)} unsafe</span>`);
      if (s.consent) pills.push('<span class="pill c">cookie banner refused</span>');
      else if (s.hidden) pills.push('<span class="pill c">cookie banner hidden</span>');
      li.innerHTML = `<span class="dot" style="background:var(--accent)"></span><span class="grow"><span class="t"></span><span class="u"></span></span><span class="row">${pills.join("")}</span><span class="meta"></span><div class="detail"></div>`;
      li.querySelector(".t").textContent = s.host;
      li.querySelector(".u").textContent = s.last ? `Last visit ${new Date(s.last).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}${s.cmp && s.cmp !== "generic" ? ` · ${s.cmp}` : ""}` : "";
      li.querySelector(".meta").textContent = `${nf.format(s.total)} blocked`;
      const detail = li.querySelector(".detail");
      const doms = Object.entries(s.domains).sort((a, b) => b[1] - a[1]).slice(0, 15);
      detail.innerHTML = doms.length ? '<div class="bars"></div>' : '<p class="small muted">No requests blocked here (only the cookie banner).</p>';
      const dmax = doms[0]?.[1] || 1;
      for (const [d, n] of doms) {
        const row = document.createElement("div");
        row.className = "bar-row";
        row.innerHTML = '<span class="name"></span><span class="track"><span></span></span><span class="n"></span>';
        row.querySelector(".name").textContent = d;
        row.querySelector(".track span").style.width = `${Math.max(3, (n / dmax) * 100)}%`;
        row.querySelector(".n").textContent = nf.format(n);
        detail.querySelector(".bars").append(row);
      }
      li.addEventListener("click", () => li.classList.toggle("open"));
      if (focusSite && (s.host === focusSite || focusSite.endsWith(`.${s.host}`))) li.classList.add("open");
      list.append(li);
    }
  };

  const load = async () => {
    const res = await chrome.runtime.sendMessage({ type: "SIMPL_PRIVACY_REPORT_GET" }).catch(() => null);
    report = res?.report || { sites: {} };
    $("perm").hidden = Boolean(res?.feedback);
    await resolve();
    render();
  };

  $("grant").addEventListener("click", async () => {
    const ok = await chrome.permissions.request(FEEDBACK).catch(() => false);
    await chrome.runtime.sendMessage({ type: "SIMPL_PRIVACY_PERMISSION_CHANGED" }).catch(() => {});
    if (ok) load();
  });
  $("refresh").addEventListener("click", load);
  // Two taps to clear, no browser dialogs.
  let armed = 0;
  $("clear").addEventListener("click", async () => {
    if (!armed) {
      $("clear").textContent = "Click again to clear";
      armed = setTimeout(() => {
        armed = 0;
        $("clear").textContent = "Clear";
      }, 3000);
      return;
    }
    clearTimeout(armed);
    armed = 0;
    $("clear").textContent = "Clear";
    await chrome.runtime.sendMessage({ type: "SIMPL_PRIVACY_REPORT_CLEAR" });
    load();
  });
  $("q").addEventListener("input", render);
  if (focusSite) $("q").value = "";
  load();
})();
