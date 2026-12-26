/**
 * Live passwords for protected case studies (WebCrypto: the CMS, the owner's
 * approval page in Apps Script, and Node for the tests).
 *
 * The CV password is built into every lock page (tools/protect-pages.mjs).
 * Other passwords (approved requests, extra CV passwords) are not: they live
 * in the owner's Google Apps Script (admin/lib/mailer-script.js), so adding,
 * revoking or removing one works at once, without publishing the site.
 *
 *   master   = PBKDF2(CV password)                   (deriveKey)
 *   grant    = HMAC(master, "grant:<slug>")           one per case study, stable
 *   page     = the case key wrapped with its grant   (built into the lock page: data-gslot)
 *   raw      = PBKDF2(live password)
 *   id       = hex HMAC(raw, "grant-id")              what the lock page asks the script for
 *   slot     = the grant wrapped with raw            what the script answers
 *
 * The script only ever holds slots and ids: never a key that opens anything
 * without the password.
 */

export const SALT = "alexiux.com/case-studies/v1";
export const ITERATIONS = 600000;

const subtle = () => globalThis.crypto.subtle;
const enc = (s) => new TextEncoder().encode(s);

export const normalizePassword = (p) => String(p ?? "").normalize("NFKC").trim().toLowerCase();

export async function deriveKey(password) {
  const base = await subtle().importKey("raw", enc(normalizePassword(password)), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await subtle().deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc(SALT), iterations: ITERATIONS }, base, 256));
}

export async function hmac(key, text) {
  const k = await subtle().importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await subtle().sign("HMAC", k, enc(text)));
}

export const grantKeyOf = (master, slug) => hmac(master, `grant:${slug}`);

export const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
export const toB64 = (b) => btoa(String.fromCharCode(...b));
export const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** iv (12) + ciphertext + tag, as the lock page decrypts it. */
export async function wrap(key, plain) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const k = await subtle().importKey("raw", key, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv }, k, plain));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}

export async function unwrap(key, bytes) {
  const k = await subtle().importKey("raw", key, "AES-GCM", false, ["decrypt"]);
  return new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) }, k, bytes.subarray(12)));
}

/** What the script keeps for one live password: its id and, per case study, a slot. */
export async function grantFor(password, grants) {
  const raw = await deriveKey(password);
  const id = hex(await hmac(raw, "grant-id"));
  const slots = {};
  for (const [slug, grant] of Object.entries(grants)) slots[slug] = toB64(await wrap(raw, grant));
  return { id, slots };
}

/** The grant keys of these case studies, from the CV password. */
export async function grantKeys(cvPassword, slugs) {
  const master = await deriveKey(cvPassword);
  const out = {};
  for (const s of slugs) out[s] = await grantKeyOf(master, s);
  return out;
}

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o, 1/l to mix up

export function newPassword() {
  const n = new Uint32Array(12);
  globalThis.crypto.getRandomValues(n);
  return [...n].map((x) => ALPHABET[x % ALPHABET.length]).join("").replace(/(.{4})(.{4})(.{4})/, "$1-$2-$3");
}
