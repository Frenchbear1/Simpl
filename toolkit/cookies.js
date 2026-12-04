// Export cookies as cookies.txt (Netscape format, what yt-dlp/curl/wget read), JSON, or a header.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const url = new URLSearchParams(location.search).get("url") || "";
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    host = "";
  }
  let cookies = [];

  if (!host) {
    $("scope").value = "all";
    $("scope").querySelectorAll("option:not([value=all])").forEach((o) => { o.disabled = true; });
  } else {
    $("site").textContent = `${host} · Save cookies as cookies.txt for yt-dlp, curl, wget and other tools. Nothing leaves your computer.`;
  }

  // The format curl and yt-dlp read: one cookie per line, tab separated.
  const netscape = (list) => {
    const lines = [
      "# Netscape HTTP Cookie File",
      "# https://curl.se/docs/http-cookies.html",
      "# Exported by Simpl. Keep this file private.",
      ""
    ];
    for (const c of list) {
      const domain = (c.httpOnly ? "#HttpOnly_" : "") + (c.hostOnly ? c.domain.replace(/^\./, "") : c.domain.startsWith(".") ? c.domain : `.${c.domain}`);
      lines.push([
        domain,
        c.hostOnly ? "FALSE" : "TRUE",
        c.path || "/",
        c.secure ? "TRUE" : "FALSE",
        c.session || !c.expirationDate ? "0" : String(Math.round(c.expirationDate)),
        c.name,
        c.value
      ].join("\t"));
    }
    return `${lines.join("\n")}\n`;
  };
  const asText = () => {
    const f = $("format").value;
    if (f === "json") {
      return JSON.stringify(cookies.map((c) => ({
        domain: c.domain, hostOnly: c.hostOnly, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite,
        session: c.session, expirationDate: c.expirationDate, name: c.name, value: c.value, ...(c.partitionKey ? { partitionKey: c.partitionKey } : {})
      })), null, 2);
    }
    if (f === "header") return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    return netscape(cookies);
  };

  const render = () => {
    const rows = $("rows");
    rows.textContent = "";
    const domains = new Set(cookies.map((c) => c.domain.replace(/^\./, "")));
    $("summary").textContent = `${cookies.length} cookie${cookies.length === 1 ? "" : "s"} from ${domains.size} domain${domains.size === 1 ? "" : "s"}.`;
    for (const c of cookies.slice(0, 2000)) {
      const tr = document.createElement("tr");
      const exp = c.session || !c.expirationDate ? "When the browser closes" : new Date(c.expirationDate * 1000).toLocaleString();
      tr.innerHTML = "<td class='n'></td><td class='d'></td><td class='p'></td><td class='e'></td><td class='v mono'></td>";
      tr.querySelector(".n").textContent = c.name;
      tr.querySelector(".n").insertAdjacentHTML("beforeend", `<br>${c.httpOnly ? "<span class='flag'>HttpOnly</span>" : ""}${c.secure ? "<span class='flag'>Secure</span>" : ""}${c.partitionKey ? "<span class='flag'>Partitioned</span>" : ""}`);
      tr.querySelector(".d").textContent = c.domain;
      tr.querySelector(".p").textContent = c.path;
      tr.querySelector(".e").textContent = exp;
      const v = tr.querySelector(".v");
      v.textContent = "••••••••";
      v.title = "Click to show";
      v.addEventListener("click", () => {
        const open = v.classList.toggle("open");
        v.textContent = open ? c.value : "••••••••";
      });
      rows.append(tr);
    }
    if (!cookies.length) rows.innerHTML = "<tr><td colspan='5' class='empty'>No cookies here.</td></tr>";
  };

  const load = async () => {
    const res = await chrome.runtime.sendMessage({ type: "SIMPL_TOOL_COOKIES", scope: $("scope").value, url });
    cookies = res?.ok ? res.cookies : [];
    cookies.sort((a, b) => a.domain.localeCompare(b.domain) || a.name.localeCompare(b.name));
    render();
  };

  $("scope").addEventListener("change", load);
  $("copy").addEventListener("click", async () => {
    await navigator.clipboard.writeText(asText());
    $("copy").textContent = "Copied";
    setTimeout(() => { $("copy").textContent = "Copy"; }, 1500);
  });
  $("download").addEventListener("click", () => {
    const f = $("format").value;
    const base = $("scope").value === "all" || !host ? "all-sites" : host.replace(/^www\./, "");
    const name = f === "json" ? `${base}_cookies.json` : f === "header" ? `${base}_cookie-header.txt` : `${base}_cookies.txt`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([asText()], { type: f === "json" ? "application/json" : "text/plain" }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 20000);
  });
  load();
})();
