// Syncs hidden and minimized elements (chrome.storage.local "dh_sites") through
// Chrome Sync, so they follow the user's Chrome profile to every computer.
//
// Only what is needed to re-apply a rule is synced: id, selector, mode, on/off,
// name and when it last changed. Deleted rules travel as tombstones so a removal
// on one computer is not undone by another. Chrome Sync is small (about 100 KB
// shared with AI presets), so if the rules don't fit with names, they sync
// without names, and if they still don't fit, syncing pauses and the settings
// page says so.
(() => {
  "use strict";

  const STORE_KEY = "dh_sites";
  const TOMBSTONES_KEY = "simpl_sites_tombstones"; // local: { ruleKey: iso }
  const DEVICE_KEY = "simpl_sync_device_id"; // local
  const META_KEY = "simpl_sites_sync_meta"; // sync
  const CHUNK_PREFIX = "simpl_sites_sync_"; // sync
  const SETTINGS_KEY = "simpl_ai_settings"; // sync, shared with ai-background.js
  const SYNC_TOTAL = 100 * 1024;
  const MAX_BUDGET = 48 * 1024;
  const TOMBSTONE_DAYS = 60;

  const local = chrome.storage.local;
  const sync = chrome.storage.sync;
  const nowIso = () => new Date().toISOString();
  const time = (iso) => Date.parse(iso || 0) || 0;
  const byteLength = (value) => new TextEncoder().encode(JSON.stringify(value)).length;

  const ruleKey = (rule) => (rule?.id ? String(rule.id) : `sel:${rule?.selector || ""}`);

  // Splits text so each piece, once JSON-encoded the way Chrome stores it, stays
  // under the 8 KB per-item limit (quotes and backslashes grow when escaped).
  const chunkText = (text, limit = 7600) => {
    const chunks = [];
    let start = 0;
    while (start < text.length) {
      let size = Math.min(limit, text.length - start);
      let piece = text.slice(start, start + size);
      while (size > 1 && byteLength(piece) > limit) {
        size = Math.floor(size * 0.85);
        piece = text.slice(start, start + size);
      }
      chunks.push(piece);
      start += size;
    }
    return chunks;
  };

  let applyingRemote = false;
  let lastStatus = null;

  const enabled = async () => {
    const settings = (await sync.get(SETTINGS_KEY))[SETTINGS_KEY] || {};
    return settings.syncHiddenWithChrome !== false;
  };

  const deviceId = async () => {
    const stored = (await local.get(DEVICE_KEY))[DEVICE_KEY];
    if (stored) return stored;
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    await local.set({ [DEVICE_KEY]: id });
    return id;
  };

  const getTombstones = async () => {
    const stones = (await local.get(TOMBSTONES_KEY))[TOMBSTONES_KEY] || {};
    const cutoff = Date.now() - TOMBSTONE_DAYS * 86400000;
    for (const [key, at] of Object.entries(stones)) if (time(at) < cutoff) delete stones[key];
    return stones;
  };

  // ---------------------------------------------------------------- encode

  const compactSites = (sites, { withNames }) => {
    const out = {};
    for (const [host, site] of Object.entries(sites || {})) {
      const rules = Array.isArray(site?.rules) ? site.rules : [];
      const rows = rules
        .filter((rule) => rule && typeof rule.selector === "string" && rule.selector.trim())
        .map((rule) => {
          const row = [
            ruleKey(rule),
            rule.selector,
            rule.mode === "minimize" ? "m" : "h",
            rule.enabled === false ? 0 : 1,
            rule.updatedAt || rule.createdAt || ""
          ];
          if (withNames && rule.name) row.push(rule.name, rule.nameSource || "auto");
          return row;
        });
      if (rows.length) out[host] = rows;
    }
    return out;
  };

  const decodeRow = (row) => {
    if (!Array.isArray(row) || typeof row[1] !== "string") return null;
    const [key, selector, mode, on, updatedAt, name, nameSource] = row;
    return {
      key: String(key),
      selector,
      mode: mode === "m" ? "minimize" : "hide",
      enabled: on !== 0,
      updatedAt: updatedAt || "",
      name: typeof name === "string" ? name : undefined,
      nameSource: typeof nameSource === "string" ? nameSource : undefined
    };
  };

  // ---------------------------------------------------------------- merge

  // Pure: returns the merged dh_sites map. Newest edit wins per rule; a tombstone
  // newer than a rule's last edit removes it everywhere.
  const mergeSites = (localSites, remote, localStones) => {
    const sites = JSON.parse(JSON.stringify(localSites || {}));
    const dead = { ...(remote?.dead || {}) };
    for (const [key, at] of Object.entries(localStones || {})) {
      if (time(at) > time(dead[key])) dead[key] = at;
    }
    const isDead = (key, updatedAt) => dead[key] && time(dead[key]) >= time(updatedAt);

    for (const [host, rows] of Object.entries(remote?.sites || {})) {
      if (!Array.isArray(rows)) continue;
      const site = sites[host] || {
        host,
        origin: `https://${host}`,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        activations: 0,
        hides: 0,
        rules: [],
        syncedFromAnotherDevice: true
      };
      const rules = Array.isArray(site.rules) ? site.rules : [];
      const index = new Map(rules.map((rule, i) => [ruleKey(rule), i]));
      let touched = false;
      for (const row of rows) {
        const incoming = decodeRow(row);
        if (!incoming || isDead(incoming.key, incoming.updatedAt)) continue;
        const at = index.get(incoming.key);
        const existing = at === undefined ? null : rules[at];
        if (existing && time(existing.updatedAt || existing.createdAt) >= time(incoming.updatedAt)) continue;
        const next = {
          ...(existing || {
            id: incoming.key.startsWith("sel:") ? undefined : incoming.key,
            createdAt: incoming.updatedAt || nowIso(),
            label: incoming.name || incoming.selector
          }),
          selector: incoming.selector,
          mode: incoming.mode,
          enabled: incoming.enabled,
          updatedAt: incoming.updatedAt || nowIso()
        };
        if (incoming.name && !(existing?.nameSource === "user" && incoming.nameSource !== "user")) {
          next.name = incoming.name;
          next.nameSource = incoming.nameSource || "auto";
        }
        if (next.id === undefined) delete next.id;
        if (existing) rules[at] = next;
        else {
          index.set(incoming.key, rules.length);
          rules.push(next);
        }
        touched = true;
      }
      if (touched) {
        site.rules = rules;
        site.updatedAt = nowIso();
        sites[host] = site;
      }
    }

    for (const [host, site] of Object.entries(sites)) {
      if (!Array.isArray(site?.rules)) continue;
      const before = site.rules.length;
      const seen = new Map();
      const kept = [];
      for (const rule of site.rules) {
        const key = ruleKey(rule);
        if (isDead(key, rule.updatedAt || rule.createdAt)) continue;
        // The same element hidden separately on two computers: keep the newer rule.
        const dup = seen.get(rule.selector);
        if (dup !== undefined) {
          if (time(rule.updatedAt) > time(kept[dup].updatedAt)) kept[dup] = rule;
          continue;
        }
        seen.set(rule.selector, kept.length);
        kept.push(rule);
      }
      if (kept.length !== before) {
        if (!kept.length) delete sites[host];
        else sites[host] = { ...site, rules: kept };
      }
    }
    return { sites, dead };
  };

  const sameSites = (a, b) => JSON.stringify(a || {}) === JSON.stringify(b || {});

  // ---------------------------------------------------------------- remote io

  const readRemote = async () => {
    const meta = (await sync.get(META_KEY))[META_KEY];
    if (!meta?.count) return { meta: meta || null, data: null };
    const keys = Array.from({ length: meta.count }, (_, i) => `${CHUNK_PREFIX}${i}`);
    const stored = await sync.get(keys);
    try {
      return { meta, data: JSON.parse(keys.map((key) => stored[key] || "").join("")) };
    } catch {
      return { meta, data: null, incomplete: true }; // chunks still arriving
    }
  };

  const budget = async (meta) => {
    const ownKeys = [META_KEY, ...Array.from({ length: meta?.count || 0 }, (_, i) => `${CHUNK_PREFIX}${i}`)];
    const [all, own] = await Promise.all([sync.getBytesInUse(null), sync.getBytesInUse(ownKeys)]);
    return Math.max(0, Math.min(MAX_BUDGET, SYNC_TOTAL - (all - own) - 2048));
  };

  const writeRemote = async (sites, dead, previousMeta) => {
    const limit = await budget(previousMeta);
    let names = true;
    let text = JSON.stringify({ v: 1, sites: compactSites(sites, { withNames: true }), dead });
    if (text.length > limit) {
      names = false;
      text = JSON.stringify({ v: 1, sites: compactSites(sites, { withNames: false }), dead });
    }
    const ruleCount = Object.values(sites).reduce((n, site) => n + (site?.rules?.length || 0), 0);
    if (text.length > limit) {
      lastStatus = { ok: false, overflow: true, size: text.length, budget: limit, rules: ruleCount, checkedAt: nowIso() };
      return lastStatus;
    }
    const chunks = chunkText(text);
    const payload = {};
    chunks.forEach((chunk, i) => {
      payload[`${CHUNK_PREFIX}${i}`] = chunk;
    });
    await sync.set(payload);
    const meta = { count: chunks.length, size: text.length, updatedAt: nowIso(), by: await deviceId(), names };
    await sync.set({ [META_KEY]: meta });
    const stale = [];
    for (let i = chunks.length; i < (previousMeta?.count || 0); i += 1) stale.push(`${CHUNK_PREFIX}${i}`);
    if (stale.length) await sync.remove(stale);
    lastStatus = { ok: true, size: text.length, budget: limit, rules: ruleCount, names, updatedAt: meta.updatedAt };
    return lastStatus;
  };

  const writeLocal = async (sites) => {
    applyingRemote = true;
    try {
      await local.set({ [STORE_KEY]: sites });
    } finally {
      setTimeout(() => {
        applyingRemote = false;
      }, 100);
    }
  };

  // ---------------------------------------------------------------- sync

  let running = null;

  // Pull, merge into this computer, then push the merged result.
  const syncNow = async ({ push = true } = {}) => {
    if (running) return running;
    running = (async () => {
      if (!(await enabled())) {
        lastStatus = { ok: true, disabled: true };
        return lastStatus;
      }
      const { meta, data, incomplete } = await readRemote();
      if (incomplete) return { ok: false, waiting: true };
      const current = (await local.get(STORE_KEY))[STORE_KEY] || {};
      const stones = await getTombstones();
      const { sites, dead } = mergeSites(current, data, stones);
      if (!sameSites(current, sites)) await writeLocal(sites);
      await local.set({ [TOMBSTONES_KEY]: dead });
      const remoteSame = data && JSON.stringify(data.sites) === JSON.stringify(compactSites(sites, { withNames: data && meta?.names !== false }))
        && JSON.stringify(data.dead || {}) === JSON.stringify(dead);
      if (!push || remoteSame) {
        lastStatus = { ok: true, size: meta?.size || 0, budget: await budget(meta), names: meta?.names !== false, updatedAt: meta?.updatedAt, rules: Object.values(sites).reduce((n, s) => n + (s?.rules?.length || 0), 0) };
        return lastStatus;
      }
      return writeRemote(sites, dead, meta);
    })().finally(() => {
      running = null;
    });
    return running;
  };

  let pushTimer = 0;
  const schedulePush = () => {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => syncNow().catch((error) => console.warn("Simpl: hidden elements sync failed", error)), 2000);
  };

  // Remember rules removed on this computer so the removal syncs too.
  const recordDeletions = async (oldSites, newSites) => {
    const keep = new Set();
    for (const site of Object.values(newSites || {})) for (const rule of site?.rules || []) keep.add(ruleKey(rule));
    const removed = [];
    for (const site of Object.values(oldSites || {})) {
      for (const rule of site?.rules || []) if (!keep.has(ruleKey(rule))) removed.push(ruleKey(rule));
    }
    if (!removed.length) return;
    const stones = await getTombstones();
    const at = nowIso();
    for (const key of removed) stones[key] = at;
    await local.set({ [TOMBSTONES_KEY]: stones });
  };

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[STORE_KEY] && !applyingRemote) {
      recordDeletions(changes[STORE_KEY].oldValue, changes[STORE_KEY].newValue)
        .catch(() => {})
        .finally(schedulePush);
    }
    if (area === "sync" && changes[META_KEY]?.newValue) {
      deviceId().then((mine) => {
        if (changes[META_KEY].newValue.by !== mine) syncNow({ push: false }).catch(() => {});
      });
    }
    if (area === "sync" && changes[SETTINGS_KEY]) {
      const was = changes[SETTINGS_KEY].oldValue?.syncHiddenWithChrome;
      const now = changes[SETTINGS_KEY].newValue?.syncHiddenWithChrome;
      if (was !== now && now !== false) schedulePush();
    }
  });

  chrome.runtime.onStartup.addListener(() => syncNow().catch(() => {}));
  chrome.runtime.onInstalled.addListener(() => syncNow().catch(() => {}));

  const handleMessage = async (message) => {
    if (message.type === "SIMPL_SITES_SYNC_NOW") return syncNow();
    if (message.type === "SIMPL_SITES_SYNC_STATUS") {
      if (!lastStatus) {
        const { meta } = await readRemote();
        lastStatus = meta
          ? { ok: true, size: meta.size, budget: await budget(meta), names: meta.names !== false, updatedAt: meta.updatedAt }
          : { ok: true, size: 0, budget: await budget(null) };
      }
      return { ...lastStatus, enabled: await enabled() };
    }
    return null;
  };

  // Google sync (Drive) carries the same compact form, with names and no size
  // limit. These let ai-background.js read and merge it.
  const exportData = async () => {
    const current = (await local.get(STORE_KEY))[STORE_KEY] || {};
    return { v: 1, sites: compactSites(current, { withNames: true }), dead: await getTombstones() };
  };

  const applyRemote = async (data) => {
    if (!data || typeof data !== "object") return false;
    const current = (await local.get(STORE_KEY))[STORE_KEY] || {};
    const { sites, dead } = mergeSites(current, data, await getTombstones());
    await local.set({ [TOMBSTONES_KEY]: dead });
    if (sameSites(current, sites)) return false;
    await writeLocal(sites);
    schedulePush(); // pass Drive's changes on to Chrome Sync too
    return true;
  };

  self.SimplSitesSync = { handleMessage, syncNow, mergeSites, compactSites, chunkText, exportData, applyRemote, isApplying: () => applyingRemote };
})();
