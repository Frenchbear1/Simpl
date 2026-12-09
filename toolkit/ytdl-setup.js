// YouTube download setup: permission, the one-line helper install, and a connection check.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const SCRIPT = "https://raw.githubusercontent.com/Frenchbear1/Simpl/main/helper/ytdl/install.ps1";
  const id = chrome.runtime.id;
  const installCmd = `& ([scriptblock]::Create((irm '${SCRIPT}'))) -ExtensionId ${id}`;
  $("cmd").textContent = installCmd;
  $("uninstall").textContent = `& ([scriptblock]::Create((irm '${SCRIPT}'))) -Uninstall`;

  const send = (message) => new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (res) => {
      void chrome.runtime.lastError;
      resolve(res || { ok: false, error: "Simpl didn't answer." });
    });
  });

  const has = () => chrome.permissions.contains({ permissions: ["nativeMessaging"] }).catch(() => false);
  const renderAllow = async () => {
    const ok = await has();
    $("step1").classList.toggle("ok", ok);
    $("allow").hidden = ok;
    $("allowStatus").textContent = ok ? "Allowed." : "";
  };
  $("allow").addEventListener("click", async () => {
    try {
      await chrome.permissions.request({ permissions: ["nativeMessaging"] });
    } catch (error) {
      $("allowStatus").textContent = error?.message || String(error);
    }
    renderAllow();
  });

  $("copy").addEventListener("click", async () => {
    await navigator.clipboard.writeText(installCmd);
    $("copy").textContent = "Copied";
    setTimeout(() => { $("copy").textContent = "Copy command"; }, 1800);
  });

  const status = (text, kind) => {
    $("status").hidden = false;
    $("status").className = `notice ${kind || ""}`;
    $("status").textContent = text;
  };
  const check = async () => {
    if (!(await has())) {
      status("Do step 1 first.", "bad");
      return;
    }
    $("check").disabled = true;
    status("Checking…");
    const res = await send({ type: "SIMPL_TOOL_YTDL_PING" });
    $("check").disabled = false;
    $("step2").classList.toggle("ok", Boolean(res.ok));
    $("step3").classList.toggle("ok", Boolean(res.ok));
    $("update").disabled = !res.ok;
    if (res.ok) {
      const missing = [!res.ffmpeg && "ffmpeg", !res.deno && "deno"].filter(Boolean);
      status(missing.length
        ? `Connected (yt-dlp ${res.ytdlp}), but ${missing.join(" and ")} is missing. Run the command in step 2 again.`
        : `All set. yt-dlp ${res.ytdlp}, ffmpeg and deno are ready. Open any YouTube video and choose Tools → YouTube download.`, missing.length ? "bad" : "good");
    } else {
      status(res.error || "The helper didn't answer. Run the command in step 2, then check again.", "bad");
    }
  };
  $("check").addEventListener("click", check);
  $("update").addEventListener("click", async () => {
    $("update").disabled = true;
    status("Updating yt-dlp…");
    const res = await send({ type: "SIMPL_TOOL_YTDL_UPDATE" });
    $("update").disabled = false;
    $("out").hidden = !res.output;
    $("out").textContent = res.output || "";
    status(res.ok ? `yt-dlp ${res.ytdlp} is up to date.` : res.error || "Update failed.", res.ok ? "good" : "bad");
  });

  renderAllow().then(async () => {
    if (await has()) check();
  });
})();
