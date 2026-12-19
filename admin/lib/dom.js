/** Small DOM and value helpers shared by every part of the CMS. */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/**
 * el("button", { className: "btn", onclick }, "Save")
 * Props are assigned as properties; `attrs` sets attributes, `dataset` data-*.
 */
export function el(tag, props = {}, ...kids) {
  const { attrs, dataset, style, ...rest } = props || {};
  const node = Object.assign(document.createElement(tag), rest);
  if (attrs) for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) node.setAttribute(k, v === true ? "" : v);
  if (dataset) Object.assign(node.dataset, dataset);
  if (style) Object.assign(node.style, style);
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    node.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
  return node;
}

/* ----------------------------------------------------------------- values -- */

export const getField = (obj, path) =>
  path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);

export function setField(obj, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  let cur = obj;
  for (const k of keys) {
    if (typeof cur[k] !== "object" || cur[k] === null) cur[k] = {};
    cur = cur[k];
  }
  cur[last] = value;
}

export const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export const slugify = (s) =>
  String(s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** A record as written to disk: no editor bookkeeping. */
export function stripInternal(record) {
  const out = {};
  for (const [k, v] of Object.entries(record)) if (!k.startsWith("__")) out[k] = v;
  return out;
}

export const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/* ------------------------------------------------------------------ paths --
 * Content stores root-absolute paths (/assets/img/...). On a project-pages
 * deploy the site lives under /<repo>/, so inside the CMS those would resolve
 * to the domain root and 404. They're rebased for display only - what is
 * stored never changes.
 */
export const SITE_BASE = location.pathname.replace(/\/admin(?:\/.*)?$/, "");

/*
 * Files uploaded in this session. On GitHub an upload reaches the live site
 * only when the deploy after it finishes (about a minute), so until then the
 * CMS shows the browser's own copy instead of a missing image.
 */
const localCopies = new Map(); // "/assets/uploads/x.avif" -> blob: URL
export function rememberLocalCopy(path, blob) {
  const key = "/" + String(path).replace(/^\/+/, "");
  if (localCopies.has(key)) URL.revokeObjectURL(localCopies.get(key));
  localCopies.set(key, URL.createObjectURL(blob));
}

export const assetUrl = (p) => {
  if (!p) return "";
  if (/^((https?:)?\/\/|blob:|data:)/.test(p)) return p;
  const key = "/" + String(p).replace(/^\/+/, "");
  return localCopies.get(key) || SITE_BASE + key;
};

/**
 * Editors that save their own DOM (rich text, the Designer): an <img> whose
 * file was uploaded in this session shows the browser's copy, and keeps its
 * real address in data-cms-local-src, which is what gets saved.
 */
export function showLocalCopies(root) {
  for (const img of root.querySelectorAll("img[src]:not([data-cms-local-src])")) {
    const real = img.getAttribute("src");
    const key = SITE_BASE && real.startsWith(SITE_BASE + "/") ? real.slice(SITE_BASE.length) : real;
    const url = localCopies.get(key);
    if (!url) continue;
    img.setAttribute("data-cms-local-src", real);
    img.setAttribute("src", url);
  }
}

/*
 * Files the live site doesn't have - a password-protected case study's
 * pictures (published only encrypted), or an upload whose deploy hasn't
 * finished - come from the repository instead, read with the editor's own
 * sign-in. The backend registers its reader (GitHub.readBlob).
 */
let repoReader = null;
const pendingCopies = new Map();
export function setRepoReader(fn) { repoReader = fn; }

/** The browser's copy of a site file, fetched from the repository once; null if it can't be. */
export function repoCopy(path) {
  const key = "/" + String(path).replace(/^\/+/, "");
  if (localCopies.has(key)) return Promise.resolve(localCopies.get(key));
  if (!repoReader || !/^\/assets\//.test(key)) return Promise.resolve(null);
  if (!pendingCopies.has(key)) {
    pendingCopies.set(key, repoReader(key.slice(1))
      .then((blob) => { rememberLocalCopy(key, blob); return localCopies.get(key); })
      .catch(() => { pendingCopies.delete(key); return null; }));
  }
  return pendingCopies.get(key);
}

/** The site path of a URL the CMS showed (assetUrl), or null. */
function sitePathOf(url) {
  if (!url || /^(blob|data):/.test(url)) return null;
  try {
    const u = new URL(url, location.href);
    if (u.origin !== location.origin) return null;
    const p = decodeURI(u.pathname);
    return SITE_BASE && p.startsWith(SITE_BASE + "/") ? p.slice(SITE_BASE.length) : p;
  } catch { return null; }
}

/**
 * Swap one attribute to the repository's copy. The real address stays in
 * data-cms-local-<attr>, which is what editors that save their DOM write
 * (webflow-html.js serializeAttrs).
 */
async function swapToRepo(node, attr, path) {
  const url = await repoCopy(path);
  if (!url) return false;
  const local = `data-cms-local-${attr}`;
  if (!node.hasAttribute(local)) node.setAttribute(local, node.getAttribute(attr));
  if (attr === "srcset") node.setAttribute("srcset", node.getAttribute("srcset").replace(/[^\s,]+/, url));
  else node.setAttribute(attr, url);
  node.classList?.remove("missing");
  return true;
}

/**
 * Pictures and videos in this document (or a frame's) that fail to load from
 * the site are shown from the repository. Video posters fail silently, so
 * they are checked up front.
 */
export function fallBackToRepo(doc) {
  if (!doc || doc.__repoFallback || !repoReader) return;
  doc.__repoFallback = true;
  doc.addEventListener("error", (e) => {
    const t = e.target;
    if (!t || !/^(IMG|VIDEO|SOURCE)$/.test(t.tagName || "")) return;
    const failed = t.currentSrc || t.getAttribute("src");
    const path = sitePathOf(failed);
    if (!path) return;
    // A <picture> may have picked one of its sources.
    const source = t.tagName === "IMG" && t.parentElement?.tagName === "PICTURE"
      ? [...t.parentElement.querySelectorAll("source[srcset]")].find((s) => sitePathOf(s.getAttribute("srcset").split(/[\s,]/)[0]) === path)
      : null;
    if (source) swapToRepo(source, "srcset", path);
    else if (t.tagName === "SOURCE") swapToRepo(t, "src", path).then((ok) => ok && t.parentElement?.load?.());
    else swapToRepo(t, "src", path);
  }, true);
  const posters = () => {
    for (const v of doc.querySelectorAll("video[poster]")) {
      const path = sitePathOf(v.getAttribute("poster"));
      if (!path || v.__posterChecked) continue;
      v.__posterChecked = true;
      const probe = new Image();
      probe.onerror = () => swapToRepo(v, "poster", path);
      probe.src = v.getAttribute("poster");
    }
  };
  posters();
  if (doc.defaultView?.MutationObserver) new doc.defaultView.MutationObserver(posters).observe(doc.documentElement, { childList: true, subtree: true });
}

/** The same for a frame, every time its document is replaced. */
export function fallBackInFrame(frame) {
  const attach = () => { try { fallBackToRepo(frame.contentDocument); } catch { /* not ours */ } };
  frame.addEventListener("load", attach);
  attach();
}

/** Markup with this session's uploads pointing at the browser's copies (see above). */
export function withLocalCopies(html) {
  let s = String(html);
  for (const [p, url] of localCopies) {
    const esc = (SITE_BASE + p).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const plain = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    s = s.replace(new RegExp(`(?:${esc}|${plain})(?![\\w./-])`, "g"), url);
  }
  return s;
}

export const toSiteHtml = (html) =>
  SITE_BASE ? String(html).replace(/(src|href)="\/(?!\/)/g, `$1="${SITE_BASE}/`) : String(html);

export const fromSiteHtml = (html) =>
  SITE_BASE ? String(html).replace(new RegExp(`(src|href)="${SITE_BASE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`, "g"), '$1="/') : String(html);

/* --------------------------------------------------------------- feedback -- */

export function toast(message, kind = "ok") {
  let stack = $("#toasts");
  if (!stack) document.body.append((stack = el("div", { id: "toasts", attrs: { role: "status", "aria-live": "polite" } })));
  const node = el("div", { className: `toast ${kind}` }, message);
  stack.append(node);
  setTimeout(() => node.remove(), kind === "error" ? 8000 : 4000);
}

/**
 * A modal dialog. Resolves with whatever `close(value)` is called with;
 * Escape and the backdrop resolve with null.
 */
export function modal({ title, body, actions = [], wide = false, onOpen }) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const close = (value = null) => {
      overlay.remove();
      document.removeEventListener("keydown", onKey, true);
      prevFocus?.focus?.();
      resolve(value);
    };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(null); } };
    const box = el("div", { className: "modal" + (wide ? " wide" : ""), attrs: { role: "dialog", "aria-modal": "true", "aria-label": title } },
      el("header", {},
        el("h2", {}, title),
        el("button", { className: "icon-btn", title: "Close", attrs: { "aria-label": "Close" }, onclick: () => close(null) }, "\u00d7")),
      el("div", { className: "modal-body" }, typeof body === "function" ? body(close) : body),
      actions.length ? el("footer", { className: "modal-actions" }, ...actions.map((a) =>
        el("button", {
          className: "btn" + (a.primary ? " primary" : "") + (a.danger ? " danger" : ""),
          onclick: async () => { const v = a.onClick ? await a.onClick(close) : a.value; if (v !== undefined) close(v); },
        }, a.label))) : null
    );
    const overlay = el("div", { className: "overlay", onmousedown: (e) => { if (e.target === overlay) close(null); } }, box);
    document.addEventListener("keydown", onKey, true);
    document.body.append(overlay);
    onOpen?.(box, close);
    (box.querySelector("[autofocus]") || box.querySelector("input,select,textarea,button.primary"))?.focus();
  });
}

export const confirmDialog = (title, message, { ok = "OK", danger = false } = {}) =>
  modal({
    title,
    body: el("p", {}, message),
    actions: [{ label: "Cancel", value: false }, { label: ok, value: true, primary: !danger, danger }],
  }).then((v) => v === true);

/** Format a count: 1 image, 3 images. */
export const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

/* ---------------------------------------------------------------- saving --
 * Anything that takes longer than 400 ms says so (the Doherty threshold):
 * the button that started it reads "Saving…" (or Deleting…, Sending…) with
 * a spinner and can't be pressed twice; a switch gets "Saving…" beside it.
 * Quicker saves show nothing, so nothing flickers. store.commit uses this
 * for every save; anything else can call whileBusy() itself.
 */
let lastPressed = null;
const remember = (e) => {
  const t = e.target?.closest?.("button, a.btn, input[type=checkbox], input[type=submit]");
  if (t) lastPressed = { el: t, at: Date.now() };
};
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", remember, true);
  document.addEventListener("click", remember, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") remember(e); }, true);
}
/** The control the person just used, if it was a moment ago. */
export const justPressed = () => (lastPressed && Date.now() - lastPressed.at < 3000 && lastPressed.el.isConnected ? lastPressed.el : null);

const BUSY_WORDS = [
  [/^save|^publish/i, "Saving\u2026"], [/^delete/i, "Deleting\u2026"], [/^remove/i, "Removing\u2026"], [/^send/i, "Sending\u2026"],
  [/^approve/i, "Approving\u2026"], [/^revoke/i, "Revoking\u2026"], [/^renew/i, "Renewing\u2026"], [/^restore/i, "Restoring\u2026"],
  [/^upload/i, "Uploading\u2026"], [/^copy/i, "Saving\u2026"], [/^back up/i, "Backing up\u2026"],
];

export async function whileBusy(control, work, { after = 400, label } = {}) {
  if (!control) return work();
  let shown = false, note = null;
  const was = { text: control.textContent, disabled: control.disabled };
  const timer = setTimeout(() => {
    if (!control.isConnected) return;
    shown = true;
    control.setAttribute("aria-busy", "true");
    if (control.matches("input[type=checkbox]")) {
      note = el("span", { className: "busy-note", attrs: { role: "status" } }, label || "Saving\u2026");
      (control.closest("label") || control).after(note);
      control.disabled = true;
      return;
    }
    const words = label || (BUSY_WORDS.find(([re]) => re.test(was.text.trim())) || [, "Saving\u2026"])[1];
    if (control.matches("button, input[type=submit]")) control.disabled = true;
    control.classList.add("is-busy");
    if (control.matches("input[type=submit]")) control.value = words;
    else control.textContent = words;
  }, after);
  try { return await work(); }
  finally {
    clearTimeout(timer);
    if (shown) {
      control.removeAttribute("aria-busy");
      control.classList.remove("is-busy");
      note?.remove();
      if (control.matches("input[type=checkbox]")) control.disabled = was.disabled;
      else {
        if (control.isConnected && control.textContent !== was.text && !control.matches("input")) control.textContent = was.text;
        if (control.matches("button, input[type=submit]")) control.disabled = was.disabled;
      }
    }
  }
}
