// QR code: shows a QR code for this page (or any text) so it can be opened on a phone.
// Includes a small, self-contained QR encoder (byte mode, versions 1-40, ECC L/M/Q/H).
(() => {
  "use strict";
  if (globalThis.SimplToolQr) return;
  globalThis.SimplToolQr = true;
  const { h, icon, panel, toast, download, safeName } = globalThis.SimplKit;

  // ---------------------------------------------------------- encoder
  const ECC_PER_BLOCK = {
    L: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    M: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    Q: [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    H: [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
  };
  const BLOCKS = {
    L: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    M: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    Q: [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    H: [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
  };
  const FORMAT_ECL = { L: 1, M: 0, Q: 3, H: 2 };

  const rawModules = (ver) => {
    let r = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const n = Math.floor(ver / 7) + 2;
      r -= (25 * n - 10) * n - 55;
      if (ver >= 7) r -= 36;
    }
    return r;
  };
  const dataCodewords = (ver, ecl) => Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[ecl][ver] * BLOCKS[ecl][ver];

  const gfMul = (x, y) => {
    let z = 0;
    for (let i = 7; i >= 0; i -= 1) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xff;
  };
  const rsDivisor = (degree) => {
    const result = new Array(degree).fill(0);
    result[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i += 1) {
      for (let j = 0; j < result.length; j += 1) {
        result[j] = gfMul(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = gfMul(root, 0x02);
    }
    return result;
  };
  const rsRemainder = (data, divisor) => {
    const result = divisor.map(() => 0);
    for (const b of data) {
      const factor = b ^ result.shift();
      result.push(0);
      divisor.forEach((coef, i) => { result[i] ^= gfMul(coef, factor); });
    }
    return result;
  };

  const encode = (text, minEcl = "M") => {
    const bytes = [...new TextEncoder().encode(text)];
    const order = ["H", "Q", "M", "L"];
    let ver = 0;
    let ecl = minEcl;
    for (let v = 1; v <= 40; v += 1) {
      const bits = 4 + (v < 10 ? 8 : 16) + bytes.length * 8;
      if (bits <= dataCodewords(v, minEcl) * 8) {
        ver = v;
        break;
      }
    }
    if (!ver) throw new Error("That's too long for a QR code.");
    // Use a stronger error correction level if it still fits in the same size.
    for (const e of order) {
      if (order.indexOf(e) >= order.indexOf(minEcl)) break;
      if (4 + (ver < 10 ? 8 : 16) + bytes.length * 8 <= dataCodewords(ver, e) * 8) {
        ecl = e;
        break;
      }
    }
    // Bit stream: byte mode, length, data, terminator, padding.
    const bb = [];
    const put = (val, len) => {
      for (let i = len - 1; i >= 0; i -= 1) bb.push((val >>> i) & 1);
    };
    put(4, 4);
    put(bytes.length, ver < 10 ? 8 : 16);
    bytes.forEach((b) => put(b, 8));
    const capacity = dataCodewords(ver, ecl) * 8;
    put(0, Math.min(4, capacity - bb.length));
    put(0, (8 - (bb.length % 8)) % 8);
    for (let pad = 0xec; bb.length < capacity; pad ^= 0xec ^ 0x11) put(pad, 8);
    const data = [];
    for (let i = 0; i < bb.length; i += 8) data.push(parseInt(bb.slice(i, i + 8).join(""), 2));

    // Error correction and interleaving.
    const numBlocks = BLOCKS[ecl][ver];
    const eccLen = ECC_PER_BLOCK[ecl][ver];
    const rawCw = Math.floor(rawModules(ver) / 8);
    const numShort = numBlocks - (rawCw % numBlocks);
    const shortLen = Math.floor(rawCw / numBlocks);
    const div = rsDivisor(eccLen);
    const blocks = [];
    for (let i = 0, k = 0; i < numBlocks; i += 1) {
      const dat = data.slice(k, k + shortLen - eccLen + (i < numShort ? 0 : 1));
      k += dat.length;
      const ecc = rsRemainder(dat, div);
      if (i < numShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    const all = [];
    for (let i = 0; i < blocks[0].length; i += 1) {
      blocks.forEach((b, j) => {
        if (i !== shortLen - eccLen || j >= numShort) all.push(b[i]);
      });
    }

    // Function patterns.
    const size = ver * 4 + 17;
    const mod = Array.from({ length: size }, () => new Array(size).fill(false));
    const fn = Array.from({ length: size }, () => new Array(size).fill(false));
    const setF = (x, y, dark) => {
      mod[y][x] = dark;
      fn[y][x] = true;
    };
    for (let i = 0; i < size; i += 1) {
      setF(6, i, i % 2 === 0);
      setF(i, 6, i % 2 === 0);
    }
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
      for (let dy = -4; dy <= 4; dy += 1) {
        for (let dx = -4; dx <= 4; dx += 1) {
          const d = Math.max(Math.abs(dx), Math.abs(dy));
          const x = cx + dx;
          const y = cy + dy;
          if (x >= 0 && x < size && y >= 0 && y < size) setF(x, y, d !== 2 && d !== 4);
        }
      }
    }
    if (ver > 1) {
      const n = Math.floor(ver / 7) + 2;
      const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
      const pos = [6];
      for (let p = size - 7; pos.length < n; p -= step) pos.splice(1, 0, p);
      pos.forEach((ay, i) => pos.forEach((ax, j) => {
        if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) return;
        for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) setF(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }));
    }
    const drawFormat = (mask) => {
      const d = (FORMAT_ECL[ecl] << 3) | mask;
      let rem = d;
      for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      const bits = ((d << 10) | rem) ^ 0x5412;
      const bit = (i) => ((bits >>> i) & 1) !== 0;
      for (let i = 0; i <= 5; i += 1) setF(8, i, bit(i));
      setF(8, 7, bit(6));
      setF(8, 8, bit(7));
      setF(7, 8, bit(8));
      for (let i = 9; i < 15; i += 1) setF(14 - i, 8, bit(i));
      for (let i = 0; i < 8; i += 1) setF(size - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i += 1) setF(8, size - 15 + i, bit(i));
      setF(8, size - 8, true);
    };
    drawFormat(0);
    if (ver >= 7) {
      let rem = ver;
      for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      const bits = (ver << 12) | rem;
      for (let i = 0; i < 18; i += 1) {
        const bit = ((bits >>> i) & 1) !== 0;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setF(a, b, bit);
        setF(b, a, bit);
      }
    }

    // Data modules in the zigzag order.
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert += 1) {
        for (let j = 0; j < 2; j += 1) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (!fn[y][x] && i < all.length * 8) {
            mod[y][x] = ((all[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
            i += 1;
          }
        }
      }
    }

    const MASKS = [
      (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
      (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
    ];
    const applyMask = (m) => {
      for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) if (!fn[y][x] && MASKS[m](x, y)) mod[y][x] = !mod[y][x];
    };
    const penalty = () => {
      let p = 0;
      const line = (get) => {
        for (let a = 0; a < size; a += 1) {
          let run = 1;
          for (let b = 1; b <= size; b += 1) {
            if (b < size && get(a, b) === get(a, b - 1)) run += 1;
            else {
              if (run >= 5) p += run - 2;
              run = 1;
            }
          }
          const s = Array.from({ length: size }, (_, b) => (get(a, b) ? "1" : "0")).join("");
          p += 40 * ((s.match(/(?=10111010000|00001011101)/g) || []).length);
        }
      };
      line((a, b) => mod[a][b]);
      line((a, b) => mod[b][a]);
      for (let y = 0; y < size - 1; y += 1) for (let x = 0; x < size - 1; x += 1) {
        const c = mod[y][x];
        if (c === mod[y][x + 1] && c === mod[y + 1][x] && c === mod[y + 1][x + 1]) p += 3;
      }
      const dark = mod.reduce((n, row) => n + row.filter(Boolean).length, 0);
      p += Math.ceil(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10 - 10;
      return p;
    };
    let best = 0;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m += 1) {
      applyMask(m);
      drawFormat(m);
      const s = penalty();
      if (s < bestScore) {
        best = m;
        bestScore = s;
      }
      applyMask(m);
    }
    applyMask(best);
    drawFormat(best);
    return { size, modules: mod, version: ver, ecl };
  };

  const draw = (canvas, qr, scale, dark = "#0f172a", light = "#ffffff") => {
    const border = 4;
    const n = qr.size + border * 2;
    canvas.width = canvas.height = n * scale;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = dark;
    for (let y = 0; y < qr.size; y += 1) for (let x = 0; x < qr.size; x += 1) if (qr.modules[y][x]) ctx.fillRect((x + border) * scale, (y + border) * scale, scale, scale);
  };

  // ---------------------------------------------------------- the tool
  const start = async () => {
    const sel = String(getSelection() || "").trim();
    const ui = panel({
      tool: "qr",
      title: "QR code",
      subtitle: "Scan it with your phone's camera",
      iconSvg: '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3z"/></svg>',
      width: 320,
      css: ".qr { display: grid; place-items: center; padding: 10px; background: #fff; border-radius: 14px; border: 1px solid var(--line); margin-bottom: 10px; } .qr canvas { width: 240px; height: 240px; image-rendering: pixelated; }",
      onClose: () => globalThis.SimplTools.closed("qr")
    });
    const canvas = h("canvas");
    const input = h("textarea", { rows: "2", "aria-label": "Text or link" });
    input.value = sel && sel.length < 1500 ? sel : location.href;
    const info = h("p", { class: "hint" });
    ui.body.append(h("div", { class: "qr" }, canvas), input, info);
    const dl = h("button", { type: "button", class: "primary", html: `${icon("download")} Save PNG` });
    const cp = h("button", { type: "button", html: `${icon("copy")} Copy image` });
    ui.foot.hidden = false;
    ui.foot.append(h("span", { class: "grow" }), cp, dl);
    let qr = null;
    const render = () => {
      try {
        qr = encode(input.value || " ");
        draw(canvas, qr, 8);
        info.textContent = `${input.value.length} characters · version ${qr.version}, error correction ${qr.ecl}`;
      } catch (e) {
        info.textContent = e.message;
      }
    };
    input.addEventListener("input", render);
    const big = () => {
      const c = document.createElement("canvas");
      draw(c, qr, 16);
      return new Promise((r) => c.toBlob(r, "image/png"));
    };
    dl.addEventListener("click", async () => download(`QR ${safeName(document.title, "code")}.png`, await big()));
    cp.addEventListener("click", async () => {
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": await big() })]);
        toast("QR code copied");
      } catch {
        toast("Couldn't copy the image. Use Save PNG.");
      }
    });
    render();
    return { stop: () => ui.close() };
  };

  globalThis.SimplQr = { encode };
  globalThis.SimplTools.register("qr", { start });
})();
