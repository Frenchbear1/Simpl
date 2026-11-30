// Simpl AI: passphrase-based encryption for optional API key sync.
// PBKDF2-SHA256 (310k iterations) derives an AES-256-GCM key. Only the
// encrypted blob and the random salt are ever synced; the passphrase is never
// stored, and the derived key stays in chrome.storage.local on each computer.
(() => {
  "use strict";

  const root = typeof globalThis !== "undefined" ? globalThis : self;
  if (root.SimplAICrypto) {
    return;
  }

  const ITERATIONS = 310000;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const toBase64 = (bytes) => {
    let binary = "";
    const view = new Uint8Array(bytes);
    for (let i = 0; i < view.length; i += 1) {
      binary += String.fromCharCode(view[i]);
    }
    return btoa(binary);
  };

  const fromBase64 = (text) => {
    const binary = atob(String(text || ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  };

  const deriveKey = async (passphrase, saltBase64 = "") => {
    const phrase = String(passphrase || "");
    if (phrase.length < 8) {
      throw new Error("Use a passphrase of at least 8 characters.");
    }
    const salt = saltBase64 ? fromBase64(saltBase64) : crypto.getRandomValues(new Uint8Array(16));
    const material = await crypto.subtle.importKey("raw", encoder.encode(phrase), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS },
      material,
      256
    );
    return { keyRaw: toBase64(bits), salt: toBase64(salt) };
  };

  const importAesKey = (keyRaw) =>
    crypto.subtle.importKey("raw", fromBase64(keyRaw), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);

  const encryptJson = async (vault, value) => {
    const key = await importAesKey(vault.keyRaw);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(value)));
    return {
      v: 1,
      alg: "PBKDF2-SHA256/AES-GCM",
      iterations: ITERATIONS,
      salt: vault.salt,
      iv: toBase64(iv),
      data: toBase64(data),
      updatedAt: new Date().toISOString()
    };
  };

  const decryptJson = async (vault, blob) => {
    if (!blob?.data || !blob?.iv) {
      throw new Error("There is no encrypted data to unlock.");
    }
    const key = await importAesKey(vault.keyRaw);
    try {
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(blob.iv) }, key, fromBase64(blob.data));
      return JSON.parse(decoder.decode(plain));
    } catch {
      throw new Error("That passphrase does not match the one used on your other computer.");
    }
  };

  root.SimplAICrypto = Object.freeze({ deriveKey, encryptJson, decryptJson, toBase64, fromBase64 });
})();
