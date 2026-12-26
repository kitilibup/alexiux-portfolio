/**
 * The Google Apps Script the owner runs from their own Google account
 * (CMS > Access > Sending the link). It does two things:
 *
 *  - sends the email with a case-study link, when the CMS asks with its key
 *    (doPost, the "Anyone" deployment);
 *  - keeps the live passwords (approved requests, extra CV passwords): for
 *    each, only its id and slots (admin/lib/case-crypto.js), and answers a
 *    lock page's lookup (doGet ?op=slot). Adding, revoking or removing one
 *    works at once, without publishing the site;
 *  - approves an access request in one tap from the request email, without
 *    the CMS (doGet, the "Only myself" deployment): the page makes their
 *    password and slot in your browser, the script keeps it and emails them.
 *
 * The script's code is the body of appsScript() below, so it stays plain,
 * readable JavaScript here (and is tested in tests/mailer-script.test.mjs);
 * it never runs in the CMS.
 */

import { ACCESS_DAYS } from "./access-texts.js?v=7256e460";
import { SALT, ITERATIONS } from "./case-crypto.js?v=7256e460";

/** Raised with every change to the script, so the CMS can tell an old copy is still deployed. */
export const SCRIPT_VERSION = 7;

export function mailerScript(key, site) {
  const origin = new URL(site, typeof location === "undefined" ? undefined : location.href).origin;
  const src = String(appsScript);
  const body = src.slice(src.indexOf("{") + 1, src.lastIndexOf("}")).replace(/^\n/, "").replace(/^ {2}/gm, "");
  return `// alexiux.com: access to password-protected case studies, from this
// Google account. Two web app deployments of this one script
// (Deploy > New deployment > Web app, Execute as: Me):
//   1. Who has access: Anyone. The CMS sends links through it; it only
//      accepts requests with the key below and only sends this one email.
//   2. Who has access: Only myself. The Approve link in access-request emails
//      opens it; Google lets only you in.
// It keeps live passwords as ids and slots only: nothing it holds opens a
// case study without the password.
var KEY = ${JSON.stringify(key)};
var SITE = ${JSON.stringify(origin)};
var DAYS = ${ACCESS_DAYS};
var VERSION = ${SCRIPT_VERSION};
var SALT = ${JSON.stringify(SALT)};
var ITERATIONS = ${ITERATIONS};

${body}`;
}


/* eslint-disable no-unused-vars, no-undef */
function appsScript() {
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var SLUG = /^[a-z0-9][a-z0-9-]{0,80}$/;
  var ID = /^[0-9a-f]{64}$/;

  /* ------------------------------------------------ public: GET requests -- */

  function doGet(e) {
    var p = (e && e.parameter) || {};
    if (p.op === "slot") return reply_(slotFor_(String(p.id || ""), String(p.case || "")));
    return approvalPage_(p);
  }

  /** A lock page asks: the slot of this password for this case study, if it works. */
  function slotFor_(id, slug) {
    if (!ID.test(id) || !SLUG.test(slug)) return { ok: false, v: VERSION };
    var props = PropertiesService.getScriptProperties();
    var g = readJson_(props.getProperty("grant:" + id));
    if (!g || g.revoked || expired_(g) || !g.slots || !g.slots[slug]) return { ok: false };
    var today = new Date().toISOString().slice(0, 10);
    if (g.used !== today) { g.used = today; props.setProperty("grant:" + id, JSON.stringify(g)); }
    return { ok: true, slot: g.slots[slug] };
  }

  /* ------------------------------------------ the CMS: POST with the key -- */

  function doPost(e) {
    var d;
    try { d = JSON.parse(e.postData.contents); } catch (err) { return reply_({ ok: false, error: "Bad request" }); }
    if (d.key !== KEY) return reply_({ ok: false, error: "Wrong key" });
    try {
      var props = PropertiesService.getScriptProperties();
      switch (d.op || "send") {
        case "send":
          if (d.test) sendMail_(d.to, "Test: sending works", "This is a test from the CMS on " + SITE + ". Approved requests will get their link like this.");
          else sendLink_({ to: d.to, name: d.name, title: d.title, link: d.link, password: d.password });
          return reply_({ ok: true });
        case "list":
          return reply_({ ok: true, version: VERSION, tag: tag_(), grants: grants_(), keys: props.getProperty("keys:fp") || "" });
        case "put":
          if (!ID.test(d.id || "") || !d.grant) throw new Error("Bad grant");
          props.setProperty("grant:" + d.id, JSON.stringify(d.grant));
          return reply_({ ok: true });
        case "patch": {
          var g = readJson_(props.getProperty("grant:" + d.id));
          if (!g) throw new Error("Not found");
          Object.keys(d.patch || {}).forEach(function (k) { g[k] = d.patch[k]; });
          props.setProperty("grant:" + d.id, JSON.stringify(g));
          return reply_({ ok: true });
        }
        case "delete":
          props.deleteProperty("grant:" + d.id);
          return reply_({ ok: true });
        case "keys":
          // The grant keys, for approving from the email (only your own page gets them).
          props.setProperty("keys", JSON.stringify(d.keys || {}));
          props.setProperty("keys:fp", String(d.fp || ""));
          return reply_({ ok: true });
        default:
          throw new Error("Unknown request");
      }
    } catch (err) {
      return reply_({ ok: false, error: err.message });
    }
  }

  function reply_(o) {
    return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
  }

  function readJson_(s) { try { return s ? JSON.parse(s) : null; } catch (err) { return null; } }

  /** A short name for this script project, made once: both web apps of one project show the same. */
  function tag_() {
    var props = PropertiesService.getScriptProperties(), t = props.getProperty("tag");
    if (!t) { t = Utilities.getUuid().replace(/-/g, "").slice(0, 4).toUpperCase(); props.setProperty("tag", t); }
    return t;
  }

  function grants_() {
    var all = PropertiesService.getScriptProperties().getProperties(), out = [];
    Object.keys(all).forEach(function (k) {
      if (k.indexOf("grant:") !== 0) return;
      var g = readJson_(all[k]);
      if (g) { g.id = k.slice(6); out.push(g); }
    });
    return out;
  }

  function expired_(g) {
    return !!g.expires && g.expires < new Date().toISOString().slice(0, 10);
  }

  /* ------------------------------------------------------------ sending -- */

  /** At most 25 emails a day, whatever happens to the key. */
  function sendMail_(to, subject, body) {
    to = String(to || "").trim();
    if (!EMAIL.test(to)) throw new Error("Bad address");
    var props = PropertiesService.getScriptProperties();
    var day = "sent:" + new Date().toISOString().slice(0, 10);
    var count = Number(props.getProperty(day) || 0);
    if (count >= 25) throw new Error("Daily limit reached (25 emails)");
    props.setProperty(day, String(count + 1));
    MailApp.sendEmail({ to: to, name: "Alexei", subject: subject, body: body });
  }

  function sendLink_(o) {
    var link = String(o.link || "");
    if (link.indexOf(SITE + "/project/") !== 0 || link.length > 300) throw new Error("Bad link");
    var password = String(o.password || "");
    if (!/^[\w-]{1,64}$/.test(password)) throw new Error("Bad password");
    var title = String(o.title || "").replace(/[\r\n]+/g, " ").slice(0, 120);
    var first = String(o.name || "").replace(/[\r\n]+/g, " ").trim().split(/\s+/)[0].slice(0, 60);
    sendMail_(o.to, "Your link to my " + title + " case study",
      "Hi" + (first ? " " + first : "") + ",\n\nThanks for your interest. Here's the link to my " + title + " case study:\n" + link +
      "\n\nIf you're asked for a password, it's: " + password + "\nThe same password opens my other protected case studies too. It works for " + DAYS + " days.\n\nBest,\nAlexei");
  }

  function linkFor_(slug, password) {
    return SITE + "/project/" + slug + "/#pw=" + encodeURIComponent(password);
  }

  /* ---------------------------------- one-tap approval from the request email -- */

  /** Only the account that runs the script (the "Only myself" deployment). */
  function isOwner_() {
    var me = Session.getEffectiveUser().getEmail();
    return !!me && Session.getActiveUser().getEmail() === me;
  }

  function request_(p) {
    var slug = String(p.case || p.slug || "").trim(); // the page hands back what this returned
    var email = String(p.email || "").trim();
    var name = String(p.name || "").replace(/[\r\n]+/g, " ").trim().slice(0, 100);
    var title = String(p.title || "").replace(/[\r\n]+/g, " ").trim().slice(0, 120) || slug;
    if (!SLUG.test(slug)) return { error: "This link doesn't name a case study." };
    if (!EMAIL.test(email)) return { error: "That email address doesn't look right: " + email };
    return { slug: slug, email: email, name: name, title: title };
  }

  /** Their approval that still works, if any. */
  function current_(r) {
    var lower = r.email.toLowerCase();
    return grants_().filter(function (g) {
      return g.kind === "person" && (g.email || "").toLowerCase() === lower && !g.revoked && !expired_(g);
    })[0] || null;
  }

  /** Opening the link only shows the request: approving takes the button. */
  function approvalPage_(p) {
    if (!isOwner_()) return page_("Not available", "<p>Only the site owner can approve requests. Open the link signed in to the Google account that runs this script.</p>");
    var r = request_(p);
    if (r.error) return page_("Can't approve", "<p>" + esc_(r.error) + "</p>");
    var keys = readJson_(PropertiesService.getScriptProperties().getProperty("keys")) || {};
    if (!keys[r.slug]) return page_("Can't approve yet", "<p>" + esc_(r.title) + " isn't set up for approving by email. Open Access in the CMS once: it sets this up.</p>");
    var cur = current_(r);
    var note = cur ? "Approved on " + cur.date + (cur.sent ? ", link sent." : ".") + " Approving again sends them the same link." : "";
    return page_("Approve access",
      "<p><strong>" + esc_(r.name || "Someone") + "</strong> (" + esc_(r.email) + ") asked to see <strong>" + esc_(r.title) + "</strong>.</p>" +
      (note ? "<p class=\"hint\">" + esc_(note) + "</p>" : "") +
      "<p><button id=\"go\">Approve and send the link</button> <button id=\"no\" class=\"quiet\">Decline</button></p><p id=\"status\" class=\"hint\" role=\"status\"></p>" +
      "<p class=\"hint\">They get their own password. It opens every protected case study, for " + DAYS + " days, and works at once. Revoke it any time in the CMS.</p>" +
      "<script>var R=" + JSON.stringify(r).replace(/</g, "\\u003c") + ",SALT=" + JSON.stringify(SALT) + ",ITERATIONS=" + ITERATIONS + ";\n" +
      String(approvalClient_) + "\napprovalClient_();</script>");
  }

  /** In your browser, on that page: makes the password and its slot (as admin/lib/case-crypto.js). */
  function approvalClient_() {
    var go = document.getElementById("go"), st = document.getElementById("status"), S = crypto.subtle, T = new TextEncoder();
    var call = function (fn, arg) {
      return new Promise(function (ok, fail) { google.script.run.withSuccessHandler(ok).withFailureHandler(fail)[fn](arg); });
    };
    var b64 = function (u) { return btoa(String.fromCharCode.apply(null, u)); };
    var unb64 = function (s) { return Uint8Array.from(atob(s), function (c) { return c.charCodeAt(0); }); };
    var newPassword = function () {
      var A = "abcdefghjkmnpqrstuvwxyz23456789", n = crypto.getRandomValues(new Uint32Array(12)), s = "";
      for (var i = 0; i < 12; i++) s += A[n[i] % A.length];
      return s.replace(/(.{4})(.{4})(.{4})/, "$1-$2-$3");
    };
    var no = document.getElementById("no");
    no.onclick = function () {
      // Nothing is sent and nothing is kept: the request just ends here.
      st.textContent = "Declined. Nothing was sent, and they have no access. You can close this page.";
      go.hidden = no.hidden = true;
    };
    go.onclick = function () {
      go.disabled = true;
      st.textContent = "Approving…";
      call("approveStart", R).then(function (start) {
        if (start.password) return call("approveFinish", { r: R, existing: true });
        var pw = newPassword(), raw, id;
        return S.importKey("raw", T.encode(pw.normalize("NFKC").trim().toLowerCase()), "PBKDF2", false, ["deriveBits"]).then(function (base) {
          return S.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: T.encode(SALT), iterations: ITERATIONS }, base, 256);
        }).then(function (bits) {
          raw = new Uint8Array(bits);
          return S.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
        }).then(function (k) { return S.sign("HMAC", k, T.encode("grant-id")); }).then(function (b) {
          id = Array.prototype.map.call(new Uint8Array(b), function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
          return S.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
        }).then(function (k) {
          // One slot per protected case study: the password opens them all.
          var slots = {};
          return Promise.all(Object.keys(start.grants).map(function (slug) {
            var iv = crypto.getRandomValues(new Uint8Array(12));
            return S.encrypt({ name: "AES-GCM", iv: iv }, k, unb64(start.grants[slug])).then(function (ct) {
              var out = new Uint8Array(12 + ct.byteLength);
              out.set(iv);
              out.set(new Uint8Array(ct), 12);
              slots[slug] = b64(out);
            });
          })).then(function () { return call("approveFinish", { r: R, id: id, slots: slots, password: pw }); });
        });
      }).then(function (m) { st.textContent = m; go.hidden = no.hidden = true; }, function (e) { st.textContent = (e && e.message) || String(e); go.disabled = false; });
    };
  }

  /** The grant key of the case study (only to you), or their current password. */
  function approveStart(input) {
    if (!isOwner_()) throw new Error("Only the site owner can approve requests.");
    var r = request_(input || {});
    if (r.error) throw new Error(r.error);
    var cur = current_(r);
    if (cur) return { password: true };
    var keys = readJson_(PropertiesService.getScriptProperties().getProperty("keys")) || {};
    if (!keys[r.slug]) throw new Error("Open Access in the CMS once to set up approving by email.");
    return { grants: keys };
  }

  function approveFinish(d) {
    if (!isOwner_()) throw new Error("Only the site owner can approve requests.");
    var r = request_((d && d.r) || {});
    if (r.error) throw new Error(r.error);
    var props = PropertiesService.getScriptProperties(), today = new Date().toISOString().slice(0, 10);
    var g, id;
    if (d.existing) {
      g = current_(r);
      if (!g) throw new Error("Their approval has just ended. Reload and approve again.");
      id = g.id;
      delete g.id;
    } else {
      if (!ID.test(d.id || "") || !d.slots || !d.slots[r.slug] || !/^[\w-]{1,64}$/.test(d.password || "")) throw new Error("Something went wrong making the password. Try again.");
      id = d.id;
      var slots = {};
      Object.keys(d.slots).forEach(function (k) { if (SLUG.test(k)) slots[k] = String(d.slots[k]); });
      g = { kind: "person", name: r.name, email: r.email, case: r.slug, date: today, expires: addDays_(today, DAYS), password: d.password, slots: slots, sent: false };
      props.setProperty("grant:" + id, JSON.stringify(g));
    }
    sendLink_({ to: r.email, name: r.name, title: r.title, link: linkFor_(r.slug, g.password), password: g.password });
    g.sent = true;
    g.sentDate = today;
    props.setProperty("grant:" + id, JSON.stringify(g));
    return "Done. " + (r.name || r.email) + " has their link, and it works now. You can close this page.";
  }

  function addDays_(iso, n) {
    return new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
  }

  function page_(title, html) {
    return HtmlService.createHtmlOutput(
      "<style>body{font:17px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#101010;max-width:520px;margin:48px auto;padding:0 20px}" +
      "h1{font-size:24px;font-weight:500;margin:0 0 16px}.hint{color:#666;font-size:15px}" +
      "button{font:inherit;font-weight:600;padding:12px 20px;border:0;border-radius:8px;background:#101010;color:#fff;cursor:pointer}button.quiet{background:none;color:#101010;text-decoration:underline}button:disabled{opacity:.5}</style>" +
      "<h1>" + esc_(title) + "</h1>" + html + "<p class=\"hint\" style=\"margin-top:40px;font-size:13px\">Script version " + VERSION + " \u00b7 script name " + tag_() + "</p>")
      .setTitle(title)
      .addMetaTag("viewport", "width=device-width, initial-scale=1");
  }

  function esc_(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]; });
  }
}
