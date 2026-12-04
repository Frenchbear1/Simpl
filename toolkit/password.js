// Password maker: strong random or easy-to-type passwords, made with the browser's
// secure random generator, and filled straight into the sign-up form on the page.
(() => {
  "use strict";
  if (globalThis.SimplToolPassword) return;
  globalThis.SimplToolPassword = true;
  const { h, icon, panel, toast, copy, isOurs } = globalThis.SimplKit;
  const PREFS_KEY = "simpl_password_prefs";

  const LOWER = "abcdefghijkmnopqrstuvwxyz";
  const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const DIGITS = "23456789";
  const SYMBOLS = "!#$%&*+-=?@^_~";
  const LOOKALIKE_FREE = { lower: LOWER, upper: UPPER, digits: DIGITS };
  const FULL = { lower: "abcdefghijklmnopqrstuvwxyz", upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ", digits: "0123456789" };

  // Unbiased random integer below n.
  const rand = (n) => {
    const max = Math.floor(0x100000000 / n) * n;
    const buf = new Uint32Array(1);
    do crypto.getRandomValues(buf); while (buf[0] >= max);
    return buf[0] % n;
  };

  const makeRandom = (o) => {
    const sets = o.clear ? LOOKALIKE_FREE : FULL;
    const groups = [o.lower && sets.lower, o.upper && sets.upper, o.digits && sets.digits, o.symbols && SYMBOLS].filter(Boolean);
    if (!groups.length) groups.push(sets.lower);
    const all = groups.join("");
    const chars = groups.map((g) => g[rand(g.length)]);
    while (chars.length < o.length) chars.push(all[rand(all.length)]);
    for (let i = chars.length - 1; i > 0; i -= 1) {
      const j = rand(i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return { value: chars.slice(0, o.length).join(""), bits: o.length * Math.log2(all.length) };
  };

  // Easy to read and type: pronounceable chunks with a number and a symbol.
  const makeMemorable = (o) => {
    const C = "bcdfghjkmnprstvwxz";
    const V = "aeiou";
    const words = [];
    let bits = 0;
    const count = Math.max(3, Math.round(o.length / 5));
    for (let w = 0; w < count; w += 1) {
      let word = "";
      for (let s = 0; s < 2; s += 1) word += C[rand(C.length)] + V[rand(V.length)];
      word += C[rand(C.length)];
      bits += 3 * Math.log2(C.length) + 2 * Math.log2(V.length);
      if (o.upper && rand(2)) {
        word = word[0].toUpperCase() + word.slice(1);
        bits += 1;
      }
      words.push(word);
    }
    if (o.digits) {
      words.push(String(rand(90) + 10));
      bits += Math.log2(90);
    }
    const sep = o.symbols ? SYMBOLS[rand(SYMBOLS.length)] : "-";
    if (o.symbols) bits += Math.log2(SYMBOLS.length);
    return { value: words.join(sep), bits };
  };

  const strength = (bits) => (bits >= 100 ? ["Excellent", 1] : bits >= 75 ? ["Very strong", 0.85] : bits >= 60 ? ["Strong", 0.65] : bits >= 45 ? ["OK", 0.45] : ["Weak", 0.25]);

  const start = async () => {
    const o = { mode: "random", length: 20, lower: true, upper: true, digits: true, symbols: true, clear: true, ...((await chrome.storage.local.get(PREFS_KEY))[PREFS_KEY] || {}) };
    const save = () => chrome.storage.local.set({ [PREFS_KEY]: o }).catch(() => {});
    const ui = panel({
      tool: "password",
      title: "Password maker",
      subtitle: "Made on your computer, never sent anywhere",
      iconSvg: '<svg viewBox="0 0 24 24" width="16" height="16"><circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M15 8l2 2"/></svg>',
      width: 340,
      css: `.pw { font: 600 16px/1.4 ui-monospace, Menlo, Consolas, monospace; word-break: break-all; padding: 12px; border-radius: 12px; background: var(--surface-2); border: 1px solid var(--line); min-height: 52px; user-select: all; }
        .meter { height: 6px; border-radius: 99px; background: var(--hover); overflow: hidden; margin: 8px 0 2px; } .meter span { display: block; height: 100%; border-radius: inherit; transition: width .25s, background .25s; }
        input[type=range] { width: 100%; accent-color: var(--accent); } .opts { display: grid; grid-template-columns: 1fr 1fr; }`,
      onClose: () => globalThis.SimplTools.closed("password")
    });
    const out = h("div", { class: "pw", "aria-live": "polite" });
    const meterFill = h("span");
    const meterText = h("div", { class: "small muted" });
    const modeSeg = h("span", { class: "seg" });
    const len = h("input", { type: "range", min: "8", max: "64", value: String(o.length), "aria-label": "Length" });
    const lenLabel = h("span", { class: "small muted" });
    const check = (label, key) => {
      const b = h("input", { type: "checkbox", checked: o[key] });
      b.addEventListener("change", () => {
        o[key] = b.checked;
        save();
        gen();
      });
      return h("label", { class: "row small" }, b, label);
    };
    for (const [m, t] of [["random", "Random"], ["memorable", "Easy to type"]]) {
      const b = h("button", { type: "button", class: o.mode === m ? "on" : "", text: t });
      b.addEventListener("click", () => {
        o.mode = m;
        modeSeg.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
        save();
        gen();
      });
      modeSeg.append(b);
    }
    ui.body.append(out, h("div", { class: "meter" }, meterFill), meterText,
      h("div", { style: { margin: "12px 0 6px" } }, modeSeg),
      h("div", { class: "row", style: { justifyContent: "space-between" } }, h("span", { class: "small", text: "Length" }), lenLabel), len,
      h("div", { class: "opts" }, check("a–z", "lower"), check("A–Z", "upper"), check("0–9", "digits"), check("Symbols", "symbols"), check("No look-alikes (l, 1, O, 0)", "clear")));
    const regen = h("button", { type: "button", class: "icon", title: "Make another", html: icon("rotate") });
    const copyBtn = h("button", { type: "button", html: `${icon("copy")} Copy` });
    const fill = h("button", { type: "button", class: "primary", text: "Fill on page" });
    ui.foot.hidden = false;
    ui.foot.append(regen, h("span", { class: "grow" }), copyBtn, fill);

    let current = "";
    const gen = () => {
      const r = o.mode === "memorable" ? makeMemorable(o) : makeRandom(o);
      current = r.value;
      out.textContent = current;
      const [label, frac] = strength(r.bits);
      meterFill.style.width = `${frac * 100}%`;
      meterFill.style.background = frac >= 0.65 ? "var(--good)" : frac >= 0.45 ? "#f59e0b" : "var(--danger)";
      meterText.textContent = `${label} · about ${Math.round(r.bits)} bits`;
      lenLabel.textContent = o.mode === "memorable" ? `${current.length} characters` : String(o.length);
    };
    len.addEventListener("input", () => {
      o.length = Number(len.value);
      save();
      gen();
    });
    regen.addEventListener("click", gen);
    copyBtn.addEventListener("click", async () => toast((await copy(current)) ? "Password copied. Paste it somewhere safe." : "Couldn't copy"));
    fill.addEventListener("click", () => {
      const fields = [...document.querySelectorAll('input[type="password"]')].filter((f) => !isOurs(f) && !f.disabled && !f.readOnly && f.getClientRects().length);
      if (!fields.length) return toast("There's no password box on this page.");
      // Prefer new-password boxes (sign-up, change password); otherwise all of them.
      const targets = fields.filter((f) => /new-password/i.test(f.autocomplete)).length ? fields.filter((f) => /new-password/i.test(f.autocomplete)) : fields;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      for (const f of targets) {
        f.focus();
        setter.call(f, current);
        f.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: current }));
        f.dispatchEvent(new Event("change", { bubbles: true }));
      }
      copy(current);
      toast(`Filled ${targets.length} box${targets.length === 1 ? "" : "es"} and copied it. Let your browser save it when it asks.`);
    });
    gen();
    return { stop: () => ui.close() };
  };

  globalThis.SimplTools.register("password", { start });
})();
