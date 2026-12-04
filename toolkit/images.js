// Image gallery for "Grab images": filter, select and download, one by one or as a ZIP.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const key = `simpl_images_${new URLSearchParams(location.search).get("job")}`;
  let images = [];
  const picked = new Set();

  const extOf = (img, mime = "") => {
    const m = /image\/(png|jpe?g|gif|webp|svg\+xml|avif|bmp|x-icon|vnd\.microsoft\.icon)/.exec(mime || img.url.slice(0, 40));
    if (m) return { "svg+xml": "svg", jpeg: "jpg", "x-icon": "ico", "vnd.microsoft.icon": "ico" }[m[1]] || m[1];
    const p = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)(?:$|[?#])/i.exec(img.url);
    return p ? p[1].toLowerCase().replace("jpeg", "jpg") : "jpg";
  };
  const nameOf = (img, i, mime) => {
    let base = "";
    try {
      base = decodeURIComponent(new URL(img.url).pathname.split("/").pop() || "").replace(/\.[a-z0-9]+$/i, "");
    } catch {
      base = "";
    }
    base = (base || img.alt || `image-${i + 1}`).replace(/[\\/:*?"<>|~\u0000-\u001f]+/g, " ").trim().slice(0, 60) || `image-${i + 1}`;
    return `${base}.${extOf(img, mime)}`;
  };
  const typeOf = (img) => extOf(img).replace("jpg", "jpg");

  const visibleList = () => {
    const min = Number($("minSize").value);
    const type = $("type").value;
    const q = $("q").value.trim().toLowerCase();
    return images.filter((img) => (!img.w || !img.h || Math.max(img.w, img.h) >= min) && (!type || typeOf(img) === type) && (!q || `${img.url} ${img.alt}`.toLowerCase().includes(q)));
  };

  const render = () => {
    const list = visibleList();
    const g = $("gallery");
    g.textContent = "";
    for (const img of list) {
      const tile = document.createElement("div");
      tile.className = `tile${picked.has(img.url) ? " on" : ""}`;
      tile.innerHTML = `<input class="tick" type="checkbox"><div class="thumb"><img loading="lazy" alt=""></div><div class="cap"><b></b><span></span></div><a class="btn open" target="_blank" rel="noopener">Open</a>`;
      const tick = tile.querySelector(".tick");
      tick.checked = picked.has(img.url);
      const im = tile.querySelector("img");
      im.src = img.url;
      im.addEventListener("load", () => {
        if (!img.w) {
          img.w = im.naturalWidth;
          img.h = im.naturalHeight;
          tile.querySelector(".cap span").textContent = `${img.w} × ${img.h} · ${typeOf(img).toUpperCase()}${img.kind !== "image" ? ` · ${img.kind}` : ""}`;
        }
      });
      tile.querySelector(".cap b").textContent = img.alt || img.url.split("/").pop().split("?")[0] || "image";
      tile.querySelector(".cap span").textContent = `${img.w ? `${img.w} × ${img.h} · ` : ""}${typeOf(img).toUpperCase()}${img.kind !== "image" ? ` · ${img.kind}` : ""}`;
      tile.querySelector(".open").href = img.url;
      const toggle = () => {
        if (picked.has(img.url)) picked.delete(img.url);
        else picked.add(img.url);
        tile.classList.toggle("on", picked.has(img.url));
        tick.checked = picked.has(img.url);
        status();
      };
      tile.addEventListener("click", (e) => {
        if (e.target.closest(".open")) return;
        if (e.target === tick) {
          e.stopPropagation();
        }
        toggle();
        if (e.target === tick) tick.checked = picked.has(img.url);
      });
      g.append(tile);
    }
    if (!list.length) g.innerHTML = '<p class="empty">No images match these filters.</p>';
    status();
  };
  const status = () => {
    const n = picked.size;
    $("status").textContent = `${visibleList().length} shown · ${n} selected`;
    $("dl").disabled = $("zip").disabled = !n;
    $("dl").textContent = n ? `Download ${n}` : "Download";
  };

  const fetchBlob = async (img) => {
    const res = await fetch(img.url, { credentials: "include" });
    if (!res.ok) throw new Error(String(res.status));
    return res.blob();
  };
  const saveBlob = (blob, name) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  };

  // A small "stored" (uncompressed) ZIP writer; images are already compressed.
  const CRC = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const zip = (files) => {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name);
      const crc = crc32(f.data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, f.data.length, true);
      local.setUint32(22, f.data.length, true);
      local.setUint16(26, name.length, true);
      parts.push(new Uint8Array(local.buffer), name, f.data);
      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true);
      cen.setUint16(4, 20, true);
      cen.setUint16(6, 20, true);
      cen.setUint16(8, 0x0800, true);
      cen.setUint32(16, crc, true);
      cen.setUint32(20, f.data.length, true);
      cen.setUint32(24, f.data.length, true);
      cen.setUint16(28, name.length, true);
      cen.setUint32(42, offset, true);
      central.push(new Uint8Array(cen.buffer), name);
      offset += 30 + name.length + f.data.length;
    }
    const size = central.reduce((n, p) => n + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, size, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: "application/zip" });
  };

  const selected = () => images.filter((i) => picked.has(i.url));
  $("dl").addEventListener("click", async () => {
    const list = selected();
    let ok = 0;
    for (const [i, img] of list.entries()) {
      $("status").textContent = `Downloading ${i + 1} of ${list.length}…`;
      try {
        const blob = await fetchBlob(img);
        saveBlob(blob, nameOf(img, i, blob.type));
        ok += 1;
      } catch {
        // skip
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    $("status").textContent = `Downloaded ${ok} of ${list.length}.`;
  });
  $("zip").addEventListener("click", async () => {
    const list = selected();
    const files = [];
    const used = new Set();
    for (const [i, img] of list.entries()) {
      $("status").textContent = `Adding ${i + 1} of ${list.length} to the ZIP…`;
      try {
        const blob = await fetchBlob(img);
        let name = nameOf(img, i, blob.type);
        while (used.has(name.toLowerCase())) name = name.replace(/(\.\w+)$/, `-${i + 1}$1`);
        used.add(name.toLowerCase());
        files.push({ name, data: new Uint8Array(await blob.arrayBuffer()) });
      } catch {
        // skip
      }
    }
    const title = (document.title.replace(/^Images – /, "") || "images").replace(/[\\/:*?"<>|]+/g, " ").slice(0, 60);
    saveBlob(zip(files), `${title} images.zip`);
    $("status").textContent = `Saved ${files.length} image${files.length === 1 ? "" : "s"} in a ZIP${files.length < list.length ? ` (${list.length - files.length} couldn't be fetched)` : ""}.`;
  });
  $("all").addEventListener("click", () => {
    visibleList().forEach((i) => picked.add(i.url));
    render();
  });
  $("none").addEventListener("click", () => {
    picked.clear();
    render();
  });
  for (const id of ["minSize", "type"]) $(id).addEventListener("change", render);
  $("q").addEventListener("input", render);

  chrome.storage.session.get(key).then((d) => {
    const job = d[key];
    if (!job) {
      $("gallery").innerHTML = '<p class="empty">This gallery has expired. Run Grab images again from the page.</p>';
      return;
    }
    images = job.images;
    document.title = `Images – ${job.title || "Simpl"}`;
    $("sub").textContent = `${images.length} images on ${job.title || job.url}`;
    const types = [...new Set(images.map(typeOf))].sort();
    for (const t of types) $("type").append(new Option(t.toUpperCase(), t));
    render();
  });
})();
