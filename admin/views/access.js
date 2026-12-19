/**
 * Access: password-protected case studies (tools/protect-pages.mjs).
 *
 *  - which case studies are protected (the same switch as in each project),
 *  - the one password that opens them, and the direct link to send,
 *  - an access request opened from its email (the lock page's form puts an
 *    "Approve" link to #/access?case=&name=&email= in it): approving opens
 *    a ready-written email with the link in your mail app and adds the
 *    person to the list,
 *  - who has been sent the link.
 *
 * Kept in content/settings/access.json, in the private source repository;
 * the build reads the password from there and never publishes the file.
 */

import { el, toast, confirmDialog, plural, whileBusy } from "../lib/dom.js?v=7256e460";
import { store, commit, recordPath, serializeRecord, siteUrl } from "../store.js?v=7256e460";
import { CONFIG } from "../config.js?v=7256e460";
import { ACCESS_TEXTS, ACCESS_DAYS, expiryOf, inDays, isExpired } from "../lib/access-texts.js?v=7256e460";
import { mailerScript, SCRIPT_VERSION } from "../lib/mailer-script.js?v=7256e460";
import { deriveKey, grantKeyOf, grantFor, hmac, hex, toB64 } from "../lib/case-crypto.js?v=7256e460";

export { mailerScript };

const FILE = "content/settings/access.json";
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";   // no 0/o, 1/l to mix up

export function newPassword() {
  const n = new Uint32Array(12);
  crypto.getRandomValues(n);
  return [...n].map((x) => ALPHABET[x % ALPHABET.length]).join("").replace(/(.{4})(.{4})(.{4})/, "$1-$2-$3");
}

/*
 * Sending the link: a small Google Apps Script, published as a web app from
 * the owner's own Google account, sends it from their address. It accepts
 * only requests with its key, and only this one email with a link to this
 * site, so its address can't be used to send anything else.
 */
export function newMailerKey() {
  const n = new Uint8Array(24);
  crypto.getRandomValues(n);
  return [...n].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Ask the script to send; resolves when Google confirms it was sent. */
async function sendWith(mailer, payload) {
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(mailer?.url || "")) throw new Error("Sending isn't set up yet.");
  let res;
  try {
    res = await fetch(mailer.url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ key: mailer.key, ...payload }) });
  } catch {
    // Google answers a web app that isn't open to "Anyone" with a sign-in page, which the browser can't read.
    throw new Error("Google didn't let the CMS reach the script. In Apps Script: Deploy \u2192 Manage deployments \u2192 edit \u2192 Who has access: Anyone (not \u201cAnyone with Google account\u201d) \u2192 Deploy. Then reload the CMS and try again.");
  }
  let body = null;
  try { body = await res.json(); } catch { /* not JSON: an error page */ }
  if (!res.ok || !body?.ok) throw new Error(body?.error ? `Google says: ${body.error}` : `Google answered ${res.status}. Check the script is deployed for "Anyone".`);
  return body;
}

/**
 * Wait until the site has been published with this commit, so a new
 * request's link already works when its email arrives. Local: no deploy.
 */
async function published(sha, onTick = () => {}) {
  if (store.backend.mode === "local" || !sha) return;
  const until = Date.now() + 8 * 60 * 1000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 5000));
    let run = null;
    try { run = await store.backend.latestRun(); } catch { /* try again */ }
    if (run?.head_sha === sha) {
      onTick(run.status);
      if (run.status === "completed") {
        if (run.conclusion === "success") return;
        throw new Error("The site couldn't be published (see Publishing on GitHub).");
      }
    }
  }
  throw new Error("Publishing is taking longer than usual.");
}

/** Same as accessId in tools/protect-pages.mjs. */
async function accessIdOf(a) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${String(a.email || "").toLowerCase()}|${a.case}|${a.date || ""}`));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 24);
}

const linkFor = (slug, password) => `${siteUrl(`/project/${slug}/`)}#pw=${encodeURIComponent(password)}`;
const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "";

function emailFor({ name, project, password }) {
  const title = String(project.title || project.slug).trim();
  return {
    subject: `Your link to my ${title} case study`,
    body: [
      `Hi${firstName(name) ? " " + firstName(name) : ""},`,
      "",
      `Thanks for your interest. Here's the link to my ${title} case study:`,
      linkFor(project.slug, password),
      "",
      `If you're asked for a password, it's: ${password}`,
      `The link works for ${ACCESS_DAYS} days.`,
      "",
      "Best,",
      "Alexei",
    ].join("\n"),
  };
}

export function accessView({ query = "" } = {}) {
  const projects = () => (store.items.projects || []).filter((p) => !p.draft);
  let data = { password: "", approved: [] };
  const page = el("div", { className: "page access" },
    el("header", { className: "page-head" },
      el("div", {},
        el("h1", {}, "Access"),
        el("p", { className: "muted" }, "Password-protected case studies: who can open them and how."))),
    el("p", { className: "hint" }, "Loading…"));

  const shape = (d = {}) => ({ password: d.password || "", approved: Array.isArray(d.approved) ? d.approved : [], ...(d.mailer ? { mailer: d.mailer } : {}), ...(d.texts ? { texts: d.texts } : {}) });
  const latest = () => store.backend.readJson(FILE)
    .catch((err) => { if (err.status === 404 || /not found/i.test(err.message)) return {}; throw err; })
    .then(shape);
  /** The same person's entry in another copy of the list. */
  const same = (x, a) => !x.removed && (x.email || "").toLowerCase() === (a.email || "").toLowerCase() && x.case === a.case && x.date === a.date;

  /*
   * Live passwords (admin/lib/case-crypto.js): approved requests and extra
   * CV passwords are kept by the owner's script, not built into the site,
   * so adding, revoking or removing one works at once. The script needs each
   * protected case study's grant key (for approving from the email) and
   * every live password needs a slot for every protected case study: both
   * follow the CV password and the protected list (syncLive).
   */
  let live = null; // { grants, keys } once the script answered
  const liveOn = () => !!data.mailer?.url;
  const callScript = (payload) => sendWith(data.mailer, payload);
  const protectedSlugs = () => projects().filter((p) => p.protected).map((p) => p.slug).sort();
  const loadLive = async () => {
    if (!liveOn()) { live = null; return; }
    try {
      const r = await callScript({ op: "list" });
      live = { grants: r.grants || [], keys: r.keys || "", tag: r.tag || "" };
      // An older copy still answers, but lacks later fixes: say so.
      if (r.version !== SCRIPT_VERSION) live.old = r.version || "an earlier one";
    }
    catch (err) { live = { error: err.message, grants: [] }; }
  };
  const grantKeysNow = async () => {
    const master = await deriveKey(data.password);
    const slugs = protectedSlugs();
    const keys = {};
    for (const s of slugs) keys[s] = await grantKeyOf(master, s);
    return { keys, fp: hex(await hmac(master, `fp:${slugs.join(",")}`)).slice(0, 24) };
  };
  /** Brings the script up to date with the CV password and the protected list. */
  const syncLive = async ({ force = false } = {}) => {
    if (!liveOn() || !live || live.error) return;
    if (!data.password) { live.sync = "Set the password for your CV first: approving needs it."; return; }
    const { keys, fp } = await grantKeysNow();
    // The keys always go, even when nothing changed, so a script that lost
    // them (or a fresh one) gets them back on the next visit to Access.
    if (force || live.keys !== fp) for (const g of live.grants) {
      if (!g.password) continue;
      const { id, slots } = await grantFor(g.password, keys);
      const { id: _old, ...rest } = g;
      await callScript({ op: "put", id, grant: { ...rest, slots } });
    }
    try {
      await callScript({ op: "keys", keys: Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, toB64(v)])), fp });
    } catch (err) { live.sync = `Couldn't give your script the case study keys: ${err.message}`; throw err; }
    live.keys = fp;
    live.sync = "ready";
  };
  /** A new live password: its id and a slot for every protected case study. */
  const putLive = async (password, record) => {
    const { keys } = await grantKeysNow();
    const { id, slots } = await grantFor(password, keys);
    const grant = { ...record, password, slots };
    await callScript({ op: "put", id, grant });
    return { id, ...grant };
  };
  const activeLive = (email) => (live?.grants || []).find((g) => g.kind === "person" && (g.email || "").toLowerCase() === email.toLowerCase() && !g.revoked && !isExpired(g));
  /**
   * Every change is applied to the settings as they are now on GitHub, read
   * just before saving: a screen open for a while can't lose a change made
   * elsewhere, and isn't refused for being out of date.
   */
  const save = async (change, message) => {
    const next = change(await latest());
    await commit([{ path: FILE, content: JSON.stringify(next, null, 2) + "\n" }], message);
    data = next;
  };

  const section = (title, hint, ...kids) => el("section", { className: "panel access-section" },
    el("h2", {}, title), hint ? el("p", { className: "hint" }, hint) : null, ...kids);

  const copy = (text, what) => { navigator.clipboard?.writeText(text); toast(`${what} copied`); };
  const scriptText = (key) => mailerScript(key, CONFIG.siteUrl || siteUrl("/"), { repo: `${CONFIG.owner}/${CONFIG.repo}`, branch: CONFIG.branch });

  /* -------------------------------------------------------------- request -- */
  const request = () => {
    const q = new URLSearchParams(query);
    const name = q.get("name")?.trim(), email = q.get("email")?.trim();
    const project = projects().find((p) => p.slug === q.get("case"));
    if (!email || !project) return null;
    const already = (liveOn() && activeLive(email)) || data.approved.find((a) => !a.removed && (a.email || "").toLowerCase() === email.toLowerCase() && a.case === project.slug && !a.revoked && !isExpired(a));
    const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    const ready = !!data.mailer?.url;
    const status = el("p", { className: "hint" });
    const approve = el("button", { className: "btn primary", disabled: !valid || !data.password }, already?.password ? (already.sent ? "Send their link again" : "Send their link") : "Approve and send the link");
    const gmailBtn = el("a", { className: "btn", target: "_blank", rel: "noreferrer", hidden: true }, "Write it in Gmail");
    const sendWithGmail = (pw) => {
      const mail = emailFor({ name, project, password: pw });
      gmailBtn.href = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}&su=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.body)}`;
      gmailBtn.hidden = false;
    };
    approve.onclick = async () => {
      if (!project.protected && !(await confirmDialog("Not protected", `${project.title} isn't password protected at the moment, so it's open to everyone anyway. Go on?`, { ok: "Go on" }))) return;
      approve.disabled = true;
      if (liveOn() && live && !live.error) {
        // Live: their password works at once, no publishing.
        try {
          status.textContent = "Sending\u2026";
          let g = activeLive(email);
          if (!g) g = await putLive(newPassword(), { kind: "person", name: name || "", email, case: project.slug, date: new Date().toISOString().slice(0, 10), expires: inDays(ACCESS_DAYS), sent: false });
          await callScript({ to: email, name: name || "", title: String(project.title).trim(), link: linkFor(project.slug, g.password), password: g.password });
          await callScript({ op: "patch", id: g.id, patch: { sent: true, sentDate: new Date().toISOString().slice(0, 10) } });
          toast(`Sent ${name || email} their link. It works now.`);
          await loadLive();
          render();
        } catch (err) {
          status.textContent = "";
          approve.disabled = false;
          toast(`The link wasn't sent. ${err.message}`, "error");
        }
        return;
      }
      // Their own password, for this case study only: published before it is sent.
      let entry = already?.password ? already : { name: name || "", email, case: project.slug, date: new Date().toISOString().slice(0, 10), expires: inDays(ACCESS_DAYS), password: newPassword(), sent: false };
      try {
        if (!already?.password) {
          status.textContent = "Publishing their link (about a minute)\u2026";
          const base = await latest();
          const list = [entry, ...base.approved.filter((x) => x.removed || !((x.email || "").toLowerCase() === email.toLowerCase() && x.case === project.slug))];
          const next = { ...base, approved: list };
          const c = await store.backend.commit([{ path: FILE, content: JSON.stringify(next, null, 2) + "\n" }], `CMS: access to ${project.slug} for ${email}`);
          data = next;
          await published(c?.sha, (st) => { status.textContent = st === "completed" ? "Published." : "Publishing their link (about a minute)\u2026"; });
        }
        if (!ready) {
          status.textContent = "Their link works now. Send it with Gmail, or set up sending below.";
          sendWithGmail(entry.password);
          approve.disabled = false;
          return;
        }
        status.textContent = "Sending\u2026";
        await sendWith(data.mailer, { to: email, name: name || "", title: String(project.title).trim(), link: linkFor(project.slug, entry.password), password: entry.password });
        entry = { ...entry, sent: true, sentDate: new Date().toISOString().slice(0, 10) };
        await save((d) => ({ ...d, approved: d.approved.map((x) => (same(x, entry) ? entry : x)) }), `CMS: link sent to ${email}`);
        toast(`Sent ${name || email} their link.`);
        render();
      } catch (err) {
        status.textContent = "";
        approve.disabled = false;
        if (entry.password) sendWithGmail(entry.password);
        toast(`The link wasn't sent. ${err.message}`, "error");
      }
    };
    // Declining sends nothing: the request just goes away.
    const decline = el("button", { className: "btn", type: "button", onclick: () => { toast(`Declined. Nothing was sent to ${name || email}.`); location.hash = "#/access"; } }, "Decline");
    if (already?.password) sendWithGmail(already.password);
    return section("Request", null,
      el("p", { className: "access-request" },
        el("strong", {}, name || "Someone"), ` (${email}) asked to see `, el("strong", {}, String(project.title).trim()), "."),
      !valid ? el("p", { className: "error" }, "That email address doesn't look right.") : null,
      already ? el("p", { className: "hint" }, already.sent ? `Approved on ${already.date}; link sent.` : already.password ? `Approved on ${already.date}; the link hasn't been sent yet.` : `Approved on ${already.date}, before links were personal: approving again gives them their own link.`) : null,
      el("div", { className: "inline" }, approve, already ? null : decline, gmailBtn),
      status,
      el("p", { className: "hint" }, liveOn()
        ? `They get their own password, built into the link. It opens every protected case study for ${ACCESS_DAYS} days and works at once. Renew or revoke it any time in the list below.`
        : `They get their own password, built into the link, for this case study only, for ${ACCESS_DAYS} days. Your CV password stays yours. Renew or revoke it any time in the list below.`));
  };

  /* -------------------------------------------------------------- sending -- */
  const sending = () => {
    const mailer = data.mailer || {};
    const urlInput = el("input", { type: "url", value: mailer.url || "", placeholder: "https://script.google.com/macros/s/\u2026/exec", className: "access-url" });
    const testTo = el("input", { type: "email", placeholder: "Your email, for a test", className: "access-url" });
    const copyScript = el("button", { className: "btn", type: "button" }, "Copy the script");
    copyScript.onclick = async () => {
      let key = mailer.key;
      if (!key) {
        key = newMailerKey();
        try { await save((d) => ({ ...d, mailer: { ...(d.mailer || {}), key } }), "CMS: key for sending access links"); }
        catch (err) { return toast(err.message, "error"); }
      }
      copy(scriptText(key), "Script");
      render();
    };
    const saveUrl = el("button", { className: "btn primary", type: "button" }, "Save");
    saveUrl.onclick = async () => {
      const url = urlInput.value.trim();
      if (url && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) return toast("That isn't a web app address. It starts with https://script.google.com/macros/s/ and ends with /exec.", "error");
      if (!data.mailer?.key) return toast("Copy the script first: it carries the key.", "error");
      try { await save((d) => ({ ...d, mailer: { ...(d.mailer || {}), url } }), "CMS: address for sending access links"); toast(url ? "Saved. Send a test to check it." : "Sending switched off."); render(); }
      catch (err) { toast(err.message, "error"); }
    };
    const test = el("button", { className: "btn", type: "button", disabled: !mailer.url }, "Send a test");
    test.onclick = async () => {
      const to = testTo.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return toast("Type the address to send the test to.", "error");
      test.disabled = true;
      try { await whileBusy(test, () => sendWith(data.mailer, { to, test: true, link: siteUrl("/project/x/") })); toast(`Test sent to ${to}. Check your inbox.`); }
      catch (err) { toast(`The test wasn't sent. ${err.message}`, "error"); }
      test.disabled = false;
    };
    return section("Sending the link",
      mailer.url ? "Approving a request emails the link from your Google account." : "Set up once, so approving a request emails the link from your own Google account (free; a Google Apps Script does the sending).",
      mailer.url ? el("p", {}, el("span", { className: "badge" }, "Connected")) : el("ol", { className: "access-steps" },
        el("li", {}, copyScript, " Its key is saved here, and it only sends this one email."),
        el("li", {}, "Open ", el("a", { href: "https://script.google.com/home/projects/create", target: "_blank", rel: "noreferrer" }, "script.google.com \u2197"), ", replace everything in the new project with the script, and save."),
        el("li", {}, "Deploy \u2192 New deployment \u2192 Web app. Execute as: Me. Who has access: Anyone. Deploy, and allow access when Google asks (if it says the app isn't verified: Advanced \u2192 Go to the project)."),
        el("li", {}, "Paste the Web app address here and save.")),
      el("div", { className: "inline" }, urlInput, saveUrl),
      el("div", { className: "inline" }, testTo, test),
      mailer.url ? el("p", { className: "hint" }, "To set it up again (another Google account, or a new key): ", el("button", { className: "link", onclick: async () => {
        if (!(await confirmDialog("Set up sending again?", "A new key is made; the script you deployed stops working until you replace it with the new one.", { ok: "Start again" }))) return;
        try { await save((d) => ({ ...d, mailer: { key: newMailerKey() } }), "CMS: new key for sending access links"); render(); } catch (err) { toast(err.message, "error"); }
      } }, "start again")) : null,
      mailer.url ? approveByEmail(mailer) : null);
  };

  /* Approving from the request email, without the CMS: the same script, as
     a second web app only its owner can open (admin/lib/mailer-script.js). */
  const approveByEmail = (mailer) => {
    const input = el("input", { type: "url", value: mailer.approveUrl || "", placeholder: "https://script.google.com/macros/s/\u2026/exec", className: "access-url" });
    const copyAgain = el("button", { className: "btn", type: "button" }, "Copy the script");
    copyAgain.onclick = () => copy(scriptText(mailer.key), "Script");
    const saveBtn = el("button", { className: "btn primary", type: "button" }, "Save");
    saveBtn.onclick = async () => {
      const url = input.value.trim();
      if (url && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) return toast("That isn't a web app address. It starts with https://script.google.com/macros/s/ and ends with /exec.", "error");
      if (url && url === mailer.url) return toast("That's the sending address (Anyone). Paste the second one, deployed for Only myself.", "error");
      try { await save((d) => ({ ...d, mailer: { ...(d.mailer || {}), approveUrl: url } }), "CMS: address for approving access by email"); toast(url ? "Saved. Request emails get the one-tap Approve link once the site has published." : "Approving by email switched off."); render(); }
      catch (err) { toast(err.message, "error"); }
    };
    // An older copy that still works is left alone: no nagging to paste it again.
    const outdated = live?.error;
    return el("div", { className: "access-approve" },
      outdated ? el("div", { className: "access-update" },
        el("h3", {}, "Update your Google script"),
        el("p", { className: "error" }, live.error
          ? `Your script answered: ${live.error}. Passwords now work at once, without publishing the site, and the script needs its new version for that.`
          : `Google is running version ${live.old} of your script. The current one is version ${SCRIPT_VERSION}.`),
        el("ol", { className: "access-steps" },
          el("li", {}, copyAgain, " In Apps Script, replace all the code with it and save."),
          el("li", {}, "Deploy \u2192 Manage deployments. Pick the first deployment in the list on the left \u2192 edit (pencil) \u2192 open the Version menu and choose New version \u2192 Deploy. The address stays the same."),
          el("li", {}, "Do the same for the second deployment in that list. Each one keeps its own version, so both need it."),
          el("li", {}, "Reload this page.")),
        /Wrong key/.test(live.error || "") ? el("p", { className: "hint" },
          "Still says Wrong key? In Apps Script, press ⌘F and find var KEY. That line must end with ",
          el("code", {}, `${String(mailer.key || "").slice(-6)}";`),
          ". If it ends differently, that copy is older: copy the script again. Also check the Files list on the left shows only one file (Code.gs). Delete any other file with an older copy in it, because Google runs every file together and the older key can win.") : null) : null,
      el("h3", {}, "Approve from the email"),
      el("p", { className: "hint" }, mailer.approveUrl
        ? "On. The Approve link in a request email opens a page only you can open. One tap there gives them their password and emails it; it works at once."
        : "Optional: approve a request with one tap in its email, without opening the CMS. It works at once."),
      mailer.approveUrl && live?.sync === "ready"
        ? el("p", { className: "hint" }, el("span", { className: "badge" }, "Ready"), ` Your script has the keys for ${protectedSlugs().length} protected case ${protectedSlugs().length === 1 ? "study" : "studies"}. If the Approve page still says a case study isn't set up, the Only myself deployment belongs to a different Apps Script project: make it from this same script.`)
        : mailer.approveUrl && live?.sync ? el("p", { className: "error" }, live.sync)
        : mailer.approveUrl && !live?.error ? el("p", { className: "hint" }, "Checking your script\u2026") : null,
      el("ol", { className: "access-steps" },
        el("li", {}, "In Apps Script: Deploy \u2192 New deployment \u2192 Web app. Execute as: Me. Who has access: Only myself. Deploy."),
        el("li", {}, "Paste that second Web app address here and save. Open it once and allow access if Google asks.")),
      el("div", { className: "inline" }, input, saveBtn),
      outdated ? null : el("p", { className: "hint" }, el("button", { className: "btn", type: "button", onclick: () => copy(scriptText(mailer.key), "Script") }, "Copy the script"),
        ` Your script is up to date (version ${SCRIPT_VERSION})${live?.tag ? `, script name ${live.tag}` : ""}. The approval page shows its version and script name at the bottom. A lower version there: set New version on that deployment. A different script name there: that address belongs to another Apps Script project, so people you approve there won't appear here. Make the Only myself deployment in the same project as the sending one.`));
  };

  /* ------------------------------------------------------- case studies -- */
  const caseStudies = () => section("Protected case studies",
    "A protected case study shows its opening, then asks for the password. Its card stays on Home and Work. Switching publishes the change.",
    el("div", { className: "access-cases" }, ...projects().map((p) => {
      const box = el("input", { type: "checkbox", checked: !!p.protected, className: "switch" });
      box.onchange = async () => {
        if (box.checked && !data.password) { box.checked = false; return toast("Set a password first.", "error"); }
        const next = { ...p, protected: box.checked };
        if (!box.checked) delete next.protected;
        box.disabled = true;
        try {
          await commit([{ path: recordPath("projects", next), content: serializeRecord("projects", next) }],
            `CMS: ${box.checked ? "password-protect" : "unprotect"} ${p.slug}`);
          Object.assign(p, { protected: box.checked });
          if (!box.checked) delete p.protected;
          toast(`${String(p.title).trim()} is ${box.checked ? "password protected" : "open to everyone"} once the site has published.`);
          // Live passwords get a slot for it too.
          await syncLive().catch((err) => toast(`Couldn't update your Google script: ${err.message}`, "error"));
          render();
        } catch (err) { box.checked = !box.checked; toast(err.message, "error"); }
        box.disabled = false;
      };
      return el("label", { className: "toggle access-case" }, box,
        el("span", {}, String(p.title || p.slug).trim()),
        p.protected ? el("span", { className: "badge" }, "Protected") : null);
    })));

  /* ----------------------------------------------------------- password -- */
  const password = () => {
    const input = el("input", { type: "password", value: data.password, autocomplete: "off", className: "access-password", spellcheck: false });
    const show = el("button", { className: "btn small", type: "button" }, "Show");
    show.onclick = () => { input.type = input.type === "password" ? "text" : "password"; show.textContent = input.type === "password" ? "Show" : "Hide"; };
    const make = el("button", { className: "btn small", type: "button", onclick: () => { input.value = newPassword(); input.type = "text"; show.textContent = "Hide"; } }, "New password");
    const saveBtn = el("button", { className: "btn primary", type: "button" }, "Save password");
    saveBtn.onclick = async () => {
      const v = input.value.trim();
      if (v.length < 8) return toast("Use at least 8 characters.", "error");
      if (v === data.password) return toast("That's the current password.");
      if (data.password && !(await confirmDialog("Change the CV password?",
        "Links and the password in your CV stop working once the site has published. People you approved keep their own links.",
        { ok: "Change password", danger: true }))) return;
      try {
        await save((d) => ({ ...d, password: v }), "CMS: change the case-study password");
        toast("Password saved. It works once the site has published.");
        await syncLive().catch((err) => toast(`Couldn't update your Google script: ${err.message}`, "error"));
        render();
      }
      catch (err) { toast(err.message, "error"); }
    };
    return section("Password for your CV",
      "This one is only for your CV: it opens every protected case study. People you approve get their own. Case and spaces don't matter when typing it.",
      el("div", { className: "inline" }, input, show, make), el("div", { className: "inline" }, saveBtn),
      morePasswords());
  };

  /* More CV passwords: live, so adding, changing or removing one works at once. */
  const morePasswords = () => {
    const head = el("h3", {}, "More CV passwords");
    if (!liveOn()) return el("div", { className: "access-more" }, head, el("p", { className: "hint" }, "Set up sending the link (above) to add more passwords: they work at once, without publishing the site."));
    if (!live) return el("div", { className: "access-more" }, head, el("p", { className: "hint" }, "Loading\u2026"));
    if (live.error) return el("div", { className: "access-more" }, head, el("p", { className: "error" }, `Couldn't reach your Google script: ${live.error}`));
    if (!data.password) return el("div", { className: "access-more" }, head, el("p", { className: "hint" }, "Save the main CV password first."));
    const extras = live.grants.filter((g) => g.kind === "cv");
    const valid = (v) => {
      if (v.length < 8) { toast("Use at least 8 characters.", "error"); return false; }
      const n = v.normalize("NFKC").trim().toLowerCase();
      if (n === String(data.password).normalize("NFKC").trim().toLowerCase() || extras.some((g) => g.password.normalize("NFKC").trim().toLowerCase() === n)) { toast("That password is already in use.", "error"); return false; }
      return true;
    };
    const row = (g) => {
      const input = el("input", { type: "text", value: g.password, autocomplete: "off", spellcheck: false, className: "access-password" });
      const label = el("input", { type: "text", value: g.label || "", placeholder: "Note (e.g. which CV)", className: "access-note" });
      const saveBtn = el("button", { className: "btn small", type: "button" }, "Save");
      saveBtn.onclick = () => whileBusy(saveBtn, async () => {
        const v = input.value.trim(), note = label.value.trim();
        try {
          if (v === g.password) {
            if (note !== (g.label || "")) await callScript({ op: "patch", id: g.id, patch: { label: note } });
          } else {
            if (!valid(v)) return;
            await putLive(v, { kind: "cv", label: note, date: g.date });
            await callScript({ op: "delete", id: g.id });
          }
          toast("Saved. It works now.");
          await loadLive(); render();
        } catch (err) { toast(err.message, "error"); }
      });
      const remove = el("button", { className: "link danger", type: "button" }, "Remove");
      remove.onclick = async () => {
        if (!(await confirmDialog("Remove this password?", "It stops working at once, also on a device that opened a case study with it, from its next visit.", { ok: "Remove", danger: true }))) return;
        try { await callScript({ op: "delete", id: g.id }); toast("Removed."); await loadLive(); render(); }
        catch (err) { toast(err.message, "error"); }
      };
      const link = el("button", { className: "link", type: "button", onclick: () => copy(cvLink(g.password), "CV link") }, "Copy link");
      return el("div", { className: "inline access-more-row" }, input, label, saveBtn, link, remove);
    };
    const add = el("input", { type: "text", placeholder: "New password", autocomplete: "off", spellcheck: false, className: "access-password" });
    const note = el("input", { type: "text", placeholder: "Note (e.g. which CV)", className: "access-note" });
    const gen = el("button", { className: "btn small", type: "button", onclick: () => { add.value = newPassword(); } }, "Make one");
    const addBtn = el("button", { className: "btn primary small", type: "button" }, "Add");
    addBtn.onclick = () => whileBusy(addBtn, async () => {
      const v = add.value.trim();
      if (!valid(v)) return;
      try {
        await putLive(v, { kind: "cv", label: note.value.trim(), date: new Date().toISOString().slice(0, 10) });
        toast("Added. It works now.");
        await loadLive(); render();
      } catch (err) { toast(err.message, "error"); }
    });
    return el("div", { className: "access-more" }, head,
      el("p", { className: "hint" }, "Each one opens every protected case study too, and works at once: no publishing. Change or remove one any time."),
      ...extras.map(row),
      el("div", { className: "inline access-more-row" }, add, note, gen, addBtn));
  };

  /* -------------------------------------------------------------- links -- */
  const cvLink = (password) => `${siteUrl("/")}#pw=${encodeURIComponent(password)}`;
  let cvChoice = ""; // "" = the main password, else the id of a CV password below
  const links = () => {
    const usable = liveOn() && live && !live.error;
    const extras = (usable ? live.grants : []).filter((g) => g.kind === "cv");
    if (cvChoice && !extras.some((g) => g.id === cvChoice)) cvChoice = "";
    const norm = (v) => String(v || "").normalize("NFKC").trim().toLowerCase();
    const chosen = () => (cvChoice ? extras.find((g) => g.id === cvChoice)?.password : data.password) || "";
    const known = (v) => (norm(v) === norm(data.password) ? { id: "" } : extras.find((g) => norm(g.password) === norm(v)));
    // The password in the link is a field: type another one and the link
    // follows; a new one becomes one of your CV passwords when you save it.
    const field = el("input", { type: "text", value: chosen(), autocomplete: "off", spellcheck: false, className: "access-password", attrs: { "aria-label": "Password in the link" } });
    const code = el("code", {}, cvLink(chosen()));
    const useBtn = el("button", { className: "btn primary small", type: "button", disabled: true }, "Save");
    const note = el("p", { className: "hint", hidden: true });
    const pick = extras.length
      ? el("select", { className: "access-pick", attrs: { "aria-label": "Choose a CV password" } },
        el("option", { value: "" }, "Main CV password"),
        ...extras.map((g) => el("option", { value: g.id, selected: g.id === cvChoice }, g.label ? `${g.label} (${g.password})` : g.password)))
      : null;
    const sync = () => {
      const v = field.value.trim(), k = known(v);
      code.textContent = cvLink(v);
      if (k) { cvChoice = k.id; if (pick) pick.value = k.id; }
      const fresh = !!v && !k;
      useBtn.disabled = !fresh;
      note.hidden = !fresh;
      note.textContent = !fresh ? "" : usable
        ? "New password: press Save and the link works at once. Your other CV passwords keep working."
        : "Press Save to make this your main CV password.";
    };
    field.oninput = sync;
    if (pick) pick.onchange = () => { cvChoice = pick.value; field.value = chosen(); sync(); };
    useBtn.onclick = () => whileBusy(useBtn, async () => {
      const v = field.value.trim();
      if (v.length < 8) return toast("Use at least 8 characters.", "error");
      if (!usable) {
        // No script to keep extra passwords: this becomes the main one.
        if (!(await confirmDialog("Change your CV password?", "Links with the old password stop working once the site has published (about a minute). People you approved keep their own passwords.", { ok: "Change password" }))) return;
        try { await save((d) => ({ ...d, password: v }), "CMS: case study password changed"); toast("Saved. The new link works once the site has published."); render(); }
        catch (err) { toast(err.message, "error"); }
        return;
      }
      try {
        const g = await putLive(v, { kind: "cv", label: "CV link", date: new Date().toISOString().slice(0, 10) });
        cvChoice = g.id;
        toast("Saved. The link works now.");
        await loadLive(); render();
      } catch (err) { toast(err.message, "error"); }
    });
    const copyBtn = el("button", { className: "btn small", type: "button", onclick: () => {
      if (!known(field.value.trim())) return toast("Save that password first, or the link won't open anything.", "error");
      copy(cvLink(field.value.trim()), "CV link");
    } }, "Copy link");
    return section("Link for your CV",
      "Opens your home page and unlocks every protected case study for that visit, so they open without asking. It carries one of your CV passwords: pick one, or type a new one and save it. When you change or remove that password, the link stops working, so copy it again. The password is in the part after #: browsers never send it to any server, and the site takes it out of the address before analytics run.",
      data.password
        ? el("div", { className: "access-link" },
          el("label", { className: "inline" }, el("span", { className: "muted small" }, "Password in the link"), field, useBtn, pick),
          code, note,
          el("div", { className: "inline" }, copyBtn))
        : el("p", { className: "hint" }, "Set a password first."));
  };

  /* ------------------------------------------------------ lock page text -- */
  const texts = () => {
    const saved = data.texts || {};
    const inputs = ACCESS_TEXTS.map((t) => {
      const input = t.long
        ? el("textarea", { rows: 2, placeholder: t.value, className: "access-text" })
        : el("input", { type: "text", placeholder: t.value, className: "access-text" });
      input.value = saved[t.key] || "";
      input.dataset.key = t.key;
      return el("label", { className: "access-text-row" }, el("span", { className: "muted small" }, t.label), input);
    });
    const saveBtn = el("button", { className: "btn primary", type: "button" }, "Save text");
    saveBtn.onclick = async () => {
      const next = {};
      for (const row of inputs) {
        const input = row.querySelector("[data-key]");
        const v = input.value.trim();
        if (v) next[input.dataset.key] = v;
      }
      try { await save((d) => ({ ...d, texts: next }), "CMS: lock page text"); toast("Saved. The lock pages show it once the site has published."); render(); }
      catch (err) { toast(err.message, "error"); }
    };
    return section("Lock page text",
      "The words on a protected case study's lock page. An empty field keeps the wording shown in grey.",
      el("div", { className: "access-texts" }, ...inputs), el("div", { className: "inline" }, saveBtn));
  };

  /* ---------------------------------------------------------- approved -- */
  const setRevoked = async (a, revoked) => {
      try {
        await save((d) => ({ ...d, approved: d.approved.map((x) => (same(x, a) ? { ...x, revoked } : x)) }), `CMS: ${revoked ? "revoke" : "restore"} access for ${a.email}`);
        toast(revoked ? `${a.name || a.email}'s link stops working once the site has published.` : `${a.name || a.email}'s link works again once the site has published.`);
        render();
      } catch (err) { toast(err.message, "error"); }
  };
  const approved = () => {
    const shown = data.approved.filter((a) => !a.removed);
    const people = (live?.grants || []).filter((g) => g.kind === "person").sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const liveRows = people.map((g) => el("tr", { className: g.revoked ? "is-draft" : "" },
      el("td", {}, g.name || "\u2014"), el("td", {}, el("a", { href: `mailto:${g.email}` }, g.email)),
      el("td", {}, "All protected", el("span", { className: "muted small" }, ` (asked for ${String(projects().find((p) => p.slug === g.case)?.title || g.case).trim()})`)),
      el("td", {}, g.date, g.revoked ? " (revoked)" : isExpired(g) ? " \u00b7 expired" : ` \u00b7 until ${g.expires}`, !g.sent && !g.revoked ? " (not sent)" : "", g.used ? el("span", { className: "muted small" }, ` \u00b7 last opened ${g.used}`) : null),
      el("td", { className: "inline" },
        !g.revoked && !isExpired(g) ? el("button", { className: "link", onclick: () => copy(linkFor(g.case, g.password), "Their link") }, "Copy link") : null,
        !g.revoked ? el("button", { className: "link", onclick: async () => {
          try { await callScript({ op: "patch", id: g.id, patch: { expires: inDays(ACCESS_DAYS) } }); toast(`${g.name || g.email}'s link works until ${inDays(ACCESS_DAYS)}.`); await loadLive(); render(); }
          catch (err) { toast(err.message, "error"); }
        } }, "Renew") : null,
        el("button", { className: "link" + (g.revoked ? "" : " danger"), onclick: async () => {
          if (!g.revoked && !(await confirmDialog("Revoke their link?", `${g.name || g.email}'s link and password stop working at once.`, { ok: "Revoke", danger: true }))) return;
          try { await callScript({ op: "patch", id: g.id, patch: { revoked: !g.revoked } }); toast(g.revoked ? "Restored. It works again." : "Revoked."); await loadLive(); render(); }
          catch (err) { toast(err.message, "error"); }
        } }, g.revoked ? "Restore" : "Revoke"),
        el("button", { className: "link danger", onclick: async () => {
          if (!(await confirmDialog("Remove from the list?", "Their link stops working at once.", { ok: "Remove", danger: true }))) return;
          try { await callScript({ op: "delete", id: g.id }); await loadLive(); render(); }
          catch (err) { toast(err.message, "error"); }
        } }, "Remove"))));
    if (liveOn()) {
      return section(`Approved (${people.length + shown.length})`, `Each person has their own password. It opens every protected case study for ${ACCESS_DAYS} days; Renew gives ${ACCESS_DAYS} more. Changes work at once.`,
        live?.error ? el("p", { className: "error" }, `Couldn't reach your Google script: ${live.error}`) : null,
        people.length || shown.length
          ? el("table", { className: "table" },
            el("thead", {}, el("tr", {}, el("th", {}, "Name"), el("th", {}, "Email"), el("th", {}, "Opens"), el("th", {}, "Approved"), el("th", {}, ""))),
            el("tbody", {}, ...liveRows, ...legacyRows(shown)))
          : el("p", { className: "hint" }, "Nobody yet. Requests from the lock page arrive by email, with an Approve link."));
    }
    return section(`Approved (${shown.length})`, `Each person has their own link, for the case study they asked for. It expires after ${ACCESS_DAYS} days (the site rebuilds every night); Renew gives ${ACCESS_DAYS} more.`,
      shown.length
        ? el("table", { className: "table" },
          el("thead", {}, el("tr", {}, el("th", {}, "Name"), el("th", {}, "Email"), el("th", {}, "Case study"), el("th", {}, "Approved"), el("th", {}, ""))),
          el("tbody", {}, ...legacyRows(shown)))
        : el("p", { className: "hint" }, "Nobody yet. Requests from the lock page arrive by email, with a link that opens them here."));
  };
  /** Approvals built into the site (before live passwords): they change once it publishes. */
  const legacyRows = (shown) => shown.map((a) => el("tr", { className: a.revoked ? "is-draft" : "" },
            el("td", {}, a.name || "\u2014"), el("td", {}, el("a", { href: `mailto:${a.email}` }, a.email)),
            el("td", {}, String(projects().find((p) => p.slug === a.case)?.title || a.case).trim()),
            el("td", {}, a.date, a.revoked ? " (revoked)" : !a.password ? " (no own link)" : isExpired(a) ? " \u00b7 expired" : ` \u00b7 until ${expiryOf(a)}`, a.password && !a.sent && !a.revoked ? " (not sent)" : ""),
            el("td", { className: "inline" },
              a.password && !a.revoked && !isExpired(a) ? el("button", { className: "link", onclick: () => copy(linkFor(a.case, a.password), "Their link") }, "Copy link") : null,
              a.password && !a.revoked ? el("button", { className: "link", onclick: async () => {
                try {
                  await save((d) => ({ ...d, approved: d.approved.map((x) => (same(x, a) ? { ...x, expires: inDays(ACCESS_DAYS) } : x)) }), `CMS: renew access for ${a.email}`);
                  toast(`${a.name || a.email}'s link works until ${inDays(ACCESS_DAYS)} once the site has published.`);
                  render();
                } catch (err) { toast(err.message, "error"); }
              } }, "Renew") : null,
              a.password ? el("button", { className: "link" + (a.revoked ? "" : " danger"), onclick: async () => {
                if (!a.revoked && !(await confirmDialog("Revoke their link?", `${a.name || a.email}'s link and password stop working once the site has published, also on a device that remembered it.`, { ok: "Revoke", danger: true }))) return;
                setRevoked(a, !a.revoked);
              } }, a.revoked ? "Restore" : "Revoke") : null,
              el("button", { className: "link danger", onclick: async () => {
                if (!(await confirmDialog("Remove from the list?", a.password ? `Their link stops working too, once the site has published.` : `This only removes them from your list.`, { ok: "Remove", danger: true }))) return;
                try {
                  // Their details go; an anonymous marker stays, so the case study's key changes for them.
                  const marker = a.password ? { case: a.case, id: await accessIdOf(a), removed: true } : null;
                  await save((d) => ({ ...d, approved: d.approved.map((x) => (same(x, a) ? marker : x)).filter(Boolean) }), `CMS: remove someone from the access list`);
                  render();
                }
                catch (err) { toast(err.message, "error"); }
              } }, "Remove"))));

  function render() {
    page.replaceChildren(page.firstChild, ...[request(), caseStudies(), sending(), password(), links(), texts(), approved()].filter(Boolean));
  }

  latest()
    .then(async (d) => {
      data = d;
      render();
      await loadLive();
      render();
      try { await syncLive(); } catch (err) { toast(`Couldn't update your Google script: ${err.message}`, "error"); }
      render();
    })
    .catch((err) => { page.replaceChildren(page.firstChild, el("p", { className: "error" }, `Couldn't load the access settings: ${err.message}`)); });
  return page;
}
