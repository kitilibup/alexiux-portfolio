/*
 * Password-protected case studies (made by tools/protect-pages.mjs).
 *
 * On a lock page: opens the case study with the password - from a link
 * (#pw=..., removed from the address bar at once), remembered on this device,
 * or typed - and keeps the access-request form's "Approve" link up to date.
 * The case study is decrypted here and replaces the lock page exactly as it
 * was built, scripts and all.
 *
 * On an opened case study: its pictures and videos are encrypted files too;
 * each is fetched and decrypted as it comes near the screen.
 */
(function () {
  "use strict";
  var STORE = "alexiux-case-key";
  var subtle = window.crypto && window.crypto.subtle;

  function fromB64(s) { var bin = atob(s), out = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
  function toB64(u8) { var s = ""; for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
  function get(store) { try { return window[store].getItem(STORE); } catch (e) { return null; } }
  function put(store, v) { try { v ? window[store].setItem(STORE, v) : window[store].removeItem(STORE); } catch (e) { /* storage off */ } }
  // Unlocked for this session only: one case study opened (own or CV
  // password) keeps the others open until the browser closes. Nothing is
  // kept on the device after that (an earlier version kept it; cleared here).
  put("localStorage", null);
  function savedKey() { return get("sessionStorage"); }

  function aesKey(raw) { return subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]); }
  function decrypt(key, bytes) {
    return subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) }, key, bytes.subarray(12)).then(function (b) { return new Uint8Array(b); });
  }
  /** Same as normalizePassword + deriveKey in tools/protect-pages.mjs. */
  function derive(password, salt, iterations) {
    var pw = String(password).normalize("NFKC").trim().toLowerCase();
    return subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]).then(function (base) {
      return subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: iterations }, base, 256);
    }).then(function (bits) { return new Uint8Array(bits); });
  }

  var payloadEl = document.getElementById("cs-payload");
  if (payloadEl) lockPage(payloadEl);
  else openedPage();

  /* ---------------------------------------------------------- lock page -- */

  function lockPage(el) {
    var html = document.documentElement;
    var payload = fromB64(el.textContent.trim());
    var salt = el.getAttribute("data-salt");
    var iterations = Number(el.getAttribute("data-iter"));
    var form = document.querySelector(".cs-unlock");
    var input = form && form.querySelector('[name="password"]');
    var msg = form && form.querySelector(".cs-msg");
    var button = form && form.querySelector('[type="submit"]');
    var label = form && form.querySelector(".button_link");
    var shown = false;

    // The message slides open under the field (and closes again) instead of
    // popping in; its text stays while it closes (.is-shown, protect-pages CSS).
    var sayTimer = 0;
    function say(text) {
      if (!msg) return;
      clearTimeout(sayTimer);
      var was = msg.classList.contains("is-shown");
      if (text) msg.textContent = text;
      if (!!text === was) return;
      // Its own height, from what it shows now (open), or down from it (closed).
      msg.style.maxHeight = (was ? msg.offsetHeight : 0) + "px";
      void msg.offsetHeight;
      msg.classList.toggle("is-shown", !!text);
      msg.style.maxHeight = text ? msg.scrollHeight + "px" : "0px";
      sayTimer = setTimeout(function () {
        if (text) msg.style.maxHeight = "none";   // free to wrap on resize
        else msg.textContent = "";
      }, 320);
    }
    function invalid(on) {
      input.classList.toggle("is-invalid", on);
      if (on) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid");
    }

    /** The page stays locked: show it, and start its own scripts (held until now). */
    function show() {
      if (shown) return;
      shown = true;
      html.classList.remove("cs-checking");
      runHeldScripts();
    }

    function runHeldScripts() {
      var held = [].slice.call(document.querySelectorAll('script[type="text/cs-later"]'));
      return held.reduce(function (prev, old) {
        return prev.then(function () {
          var s = document.createElement("script");
          for (var i = 0; i < old.attributes.length; i++) {
            var a = old.attributes[i];
            if (a.name !== "type" && a.name !== "data-cs-type") s.setAttribute(a.name, a.value);
          }
          if (old.getAttribute("data-cs-type")) s.type = old.getAttribute("data-cs-type");
          var wait = null;
          if (old.src) {
            s.async = false;
            if (!old.hasAttribute("async")) wait = new Promise(function (r) { s.onload = s.onerror = r; setTimeout(r, 5000); });
          } else s.textContent = old.textContent;
          old.parentNode.replaceChild(s, old);
          return wait;
        });
      }, Promise.resolve());
    }

    // Replacing the document while it is still being read would mix the two
    // pages: wait until the lock page itself has loaded.
    var parsed = new Promise(function (resolve) {
      if (document.readyState !== "loading") resolve();
      else document.addEventListener("DOMContentLoaded", function () { resolve(); });
    });

    // This case study's key: from the CV password (HMAC, as caseKeyOf in
    // tools/protect-pages.mjs), or unwrapped from the slot of an approved
    // request's own password.
    var slug = el.getAttribute("data-case") || "";
    var epoch = el.getAttribute("data-epoch") || "";
    var slots = [];
    try { slots = JSON.parse((document.getElementById("cs-slots") || {}).textContent || "[]"); } catch (e) { slots = []; }
    slots = slots.map(function (x) { return x && x.s ? x.s : x; }).filter(function (x) { return typeof x === "string"; });
    function caseKeys(raw) {
      var own = subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
        .then(function (k) { return subtle.sign("HMAC", k, new TextEncoder().encode("case:" + slug + (epoch ? ":" + epoch : ""))); })
        .then(function (b) { return new Uint8Array(b); });
      var wrapped = aesKey(raw).then(function (wrap) {
        return Promise.all(slots.map(function (s) { return decrypt(wrap, fromB64(s)).catch(function () { return null; }); }));
      });
      return Promise.all([own, wrapped]).then(function (r) { return [r[0]].concat(r[1].filter(Boolean)); });
    }

    // Live passwords (admin/lib/case-crypto.js): the script answers a
    // password's id with its slot, which only that password opens; inside
    // is the grant key that opens this page's data-gslot.
    var grantsUrl = el.getAttribute("data-grants") || "", gslot = el.getAttribute("data-gslot") || "";
    function remoteKey(raw) {
      if (!grantsUrl || !gslot || !window.fetch) return Promise.reject(new Error("no key"));
      return subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]).then(function (k) {
        return subtle.sign("HMAC", k, new TextEncoder().encode("grant-id"));
      }).then(function (b) {
        var id = Array.prototype.map.call(new Uint8Array(b), function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
        return fetch(grantsUrl + "?op=slot&case=" + encodeURIComponent(slug) + "&id=" + id, { credentials: "omit" });
      }).then(function (res) { return res.json(); }).then(function (d) {
        if (!d || !d.slot) throw new Error("no key");
        return aesKey(raw).then(function (k) { return decrypt(k, fromB64(d.slot)); });
      }).then(function (grant) {
        return aesKey(grant).then(function (k) { return decrypt(k, fromB64(gslot)); });
      });
    }

    function open(raw) {
      return caseKeys(raw).then(function (keys) {
        return keys.reduce(function (prev, K) {
          return prev.catch(function () {
            return aesKey(K).then(function (k) { return decrypt(k, payload); }).then(function (plain) { return { K: K, plain: plain }; });
          });
        }, Promise.reject(new Error("no key")));
      }).catch(function () {
        // Not a password built into the page: perhaps a live one (approved
        // just now, or an extra CV password), held by the owner's script.
        return remoteKey(raw).then(function (K) {
          return aesKey(K).then(function (k) { return decrypt(k, payload); }).then(function (plain) { return { K: K, plain: plain }; });
        });
      }).then(function (r) {
        return parsed.then(function () { return r; });
      }).then(function (r) {
        var plain = r.plain;
        var b64 = toB64(raw);
        put("sessionStorage", b64);
        try { sessionStorage.setItem("alexiux-case-content:" + slug, toB64(r.K)); } catch (e) { /* storage off */ }
        var page = new TextDecoder().decode(plain);
        // The rest of the case study takes the card's place, without a reload.
        if (reveal(page)) return;
        // A page without the markers (no template): the opened page replaces it.
        try { if (window.lenis && window.lenis.destroy) window.lenis.destroy(); } catch (e) { /* gone */ }
        window.lenis = undefined;
        window.__siteMotion = false;
        document.open();
        document.write(page);
        document.close();
      });
    }

    /**
     * In place: the opened page's content (between its cs-private markers)
     * replaces the teaser and the card. Before the page is shown (opened
     * earlier this session) it's swapped in before the site's scripts start;
     * after a password was typed, the card fades and the content unrolls.
     */
    function reveal(page) {
      var gate = document.querySelector(".cs-gate");
      if (!gate || !window.DOMParser) return false;
      var doc = new DOMParser().parseFromString(page, "text/html");
      var walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_COMMENT), a = null, b = null, c;
      while ((c = walker.nextNode())) {
        if (c.data === "cs-private") a = c;
        else if (c.data === "/cs-private") { b = c; break; }
      }
      if (!a || !b || a.parentNode !== b.parentNode) return false;
      var teaser = document.querySelector(".cs-teaser");
      var first = teaser || gate;
      var top = first.getBoundingClientRect().top;
      var keep = teaser ? teaser.getBoundingClientRect().height : 0;
      var nodes = [];
      for (var n = a.nextSibling; n && n !== b; n = n.nextSibling) nodes.push(n);
      var added = nodes.map(function (n) { var m = document.importNode(n, true); first.parentNode.insertBefore(m, first); return m; });
      var media = doc.getElementById("cs-media");
      if (media && !document.getElementById("cs-media")) document.body.appendChild(document.importNode(media, true));

      var animate = shown && !(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) && Element.prototype.animate;
      var done = function () {
        if (teaser && teaser.parentNode) teaser.parentNode.removeChild(teaser);
        if (gate.parentNode) gate.parentNode.removeChild(gate);
        html.classList.remove("cs-unlocking");
        try { window.dispatchEvent(new Event("resize")); } catch (e) { /* old browser */ }
      };
      if (!animate) {
        done();
        openedPage();
        show();
        return true;
      }
      // Typed: the new content starts where the teaser was (same text), so it
      // stays still; the card fades, and the rest unrolls below the teaser.
      added.forEach(function (m) { if (m.nodeType === 1) m.style.display = "none"; });
      html.classList.add("cs-unlocking");
      var fade = gate.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: "ease-out", fill: "forwards" });
      fade.onfinish = function () {
        added.forEach(function (m) { if (m.nodeType === 1) m.style.display = ""; });
        done();
        openedPage();
        added.forEach(function (m) {
          if (m.nodeType !== 1) return;
          var r = m.getBoundingClientRect();
          var hidden = Math.max(0, r.height - Math.max(0, top + keep - r.top));
          if (!hidden) return;
          m.animate([{ clipPath: "inset(0px 0px " + hidden + "px 0px)" }, { clipPath: "inset(0px 0px 0px 0px)" }],
            { duration: Math.min(900, 300 + hidden / 6), easing: "cubic-bezier(.65,0,.35,1)" });
        });
      };
      return true;
    }

    if (!subtle) {
      show();
      say("This browser can't open protected pages. Please try a current version of Chrome, Safari, Firefox or Edge.");
      if (button) button.disabled = true;
      return;
    }

    // 1. A link with the password: used once, then taken out of the address.
    // The head took it out of the address before analytics ran (TAKE_LINK in
    // tools/protect-pages.mjs); a link opened while this page shows comes
    // through hashchange.
    function fromLink() {
      // Kept by the head of whichever page the link opened (the CV link opens Home).
      var taken = window.__csLink;
      if (!taken) try { taken = localStorage.getItem("alexiux-case-link") || sessionStorage.getItem("alexiux-case-link"); } catch (e) { /* storage off */ }
      try { localStorage.removeItem("alexiux-case-link"); sessionStorage.removeItem("alexiux-case-link"); } catch (e) { /* storage off */ }
      window.__csLink = null;
      var m = taken ? [null, taken] : location.hash.match(/[#&]pw=([^&]+)/);
      if (!m) return null;
      var pw = decodeURIComponent(m[1].replace(/\+/g, " "));
      try { if (location.hash) history.replaceState(history.state, "", location.pathname + location.search); } catch (e) { /* file:// */ }
      return derive(pw, salt, iterations).then(open)
        .catch(function () { show(); say(el.getAttribute("data-link-wrong") || "This link has expired or doesn't match. Request access again below."); });
    }
    // The same link opened while this page is showing changes only the address.
    window.addEventListener("hashchange", fromLink);
    var first = fromLink();
    if (!first) {
      // 2. Remembered on this device (or opened earlier in this tab).
      var saved = savedKey();
      first = saved
        ? open(fromB64(saved)).catch(function () { put("sessionStorage", null); put("localStorage", null); show(); })
        : Promise.resolve(show());
    }

    // 3. Typed.
    if (form) input.addEventListener("input", function () { invalid(false); say(""); });
    if (form) form.addEventListener("submit", function (e) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!input.value.trim()) {
        invalid(true);
        say(form.getAttribute("data-err-password") || "Please enter the password.");
        input.focus();
        return;
      }
      // Checking takes a moment: the button stays as it is (no "Opening…"
      // flashing in and out), and says so only if it takes longer. A message
      // already showing stays until there's an answer.
      if (button.disabled) return;
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      var idle = label ? label.textContent : "";
      var slow = setTimeout(function () { if (label) label.textContent = "Opening\u2026"; }, 600);
      first.then(function () { return derive(input.value, salt, iterations); })
        .then(open)
        .catch(function () {
          clearTimeout(slow);
          if (label) label.textContent = idle;
          button.disabled = false;
          button.removeAttribute("aria-busy");
          invalid(true);
          say(el.getAttribute("data-wrong") || "That password doesn't match. Check it and try again.");
          input.select();
        });
    }, true);

    // Back: to the page this one was opened from, or Work.
    var back = document.querySelector(".cs-lock .cs-back");
    if (back) back.addEventListener("click", function (e) {
      var fromSite = false;
      try { fromSite = !!document.referrer && new URL(document.referrer).origin === location.origin; } catch (err) { /* none */ }
      if (fromSite && history.length > 1) { e.preventDefault(); history.back(); }
    });

    // When the card changes what it shows (the password, the request form,
    // the thank-you), it doesn't jump: what's there fades out, the card eases
    // to its new height and the new content fades in.
    var card = document.getElementById("cs-lock");
    var actions = card && card.querySelector(".cs-actions");
    var still = !actions || !actions.animate || (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
    var EASE = "cubic-bezier(.65,0,.35,1)";
    var lastHeight = card ? card.offsetHeight : 0;
    // The card's height a moment ago: a change made by another script (the
    // thank-you) is only seen once it's made.
    if (card && window.ResizeObserver) new ResizeObserver(function () { lastHeight = card.offsetHeight; }).observe(card);
    var swapping = false;
    function swap(change, from) {
      if (still) { change(); return; }
      var h0 = from || card.offsetHeight;
      var fade = from ? null : actions.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: "ease-in", fill: "forwards" });
      swapping = true;
      (fade ? fade.finished : Promise.resolve()).then(function () {
        change();
        var h1 = card.offsetHeight;
        if (fade) fade.cancel();
        swapping = false;
        if (Math.abs(h1 - h0) > 1) {
          card.style.overflow = "hidden";
          card.animate([{ height: h0 + "px" }, { height: h1 + "px" }], { duration: 380, easing: EASE })
            .finished.then(function () { card.style.overflow = ""; }, function () { card.style.overflow = ""; });
        }
        actions.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }],
          { duration: 300, delay: 120, easing: "cubic-bezier(.2,0,0,1)", fill: "backwards" });
      });
    }

    // "Request access" swaps the password for the request form; once the
    // request has gone (its thank-you shows), the password comes back.
    var ask = document.querySelector(".cs-ask-open:not(.cs-back-to-pw)");
    var back = document.querySelector(".cs-back-to-pw");
    var request = document.getElementById("cs-request");
    var askLine = ask && ask.closest("p");
    var backLine = back && back.closest("p");
    function requesting(on) {
      if (swapping || !request || request.hidden === !on) return;
      swap(function () {
        if (form) form.hidden = on;
        if (askLine) askLine.hidden = on;
        request.hidden = !on;
        if (ask) ask.setAttribute("aria-expanded", on ? "true" : "false");
        var first = on ? request.querySelector('[name="Name"]') : input;
        if (first) first.focus({ preventScroll: true });
      });
    }
    if (ask && request) ask.addEventListener("click", function () { requesting(true); });
    if (back) back.addEventListener("click", function () { requesting(false); });
    var done = request && request.querySelector(".w-form-done");
    var thanked = false;
    if (done && window.MutationObserver) new MutationObserver(function () {
      if (thanked || getComputedStyle(done).display === "none") return;
      thanked = true;
      swap(function () {
        if (form) form.hidden = false;
        if (backLine) backLine.hidden = true;
        var intro = request.querySelector(":scope > .cs-text");
        if (intro) intro.hidden = true;
      }, lastHeight);
    }).observe(done, { attributes: true, attributeFilter: ["style", "class"] });

    // The captcha's checkbox is a fixed 302px, wider than the card on small
    // phones: there it is scaled down to fit.
    var cap = card && card.querySelector(".cms-captcha");
    if (cap && window.ResizeObserver) {
      var fit = function () {
        var box = cap.firstElementChild, frame = cap.querySelector("iframe");
        if (!box || !frame || !cap.clientWidth || !frame.offsetWidth) return;
        var s = Math.min(1, cap.clientWidth / frame.offsetWidth);
        box.style.transformOrigin = "0 0";
        box.style.transform = s < 1 ? "scale(" + s.toFixed(3) + ")" : "";
        box.style.marginBottom = s < 1 ? -Math.round(box.offsetHeight * (1 - s)) + "px" : "";
      };
      new ResizeObserver(fit).observe(cap);
      new MutationObserver(fit).observe(cap, { childList: true, subtree: true });
    }


    // The request form: each field says what's wrong, before anything is sent
    // (in the capture phase on window, ahead of contact-form.js).
    var req = document.querySelector('form[name="access-request"]');
    if (req) {
      var errors = { Name: req.getAttribute("data-err-name") || "Please enter your name.", Email: req.getAttribute("data-err-email") || "Please enter a valid email address." };
      var check = function (name) {
        var field = req.querySelector('[name="' + name + '"]');
        if (!field) return true;
        var v = field.value.trim();
        var bad = name === "Email" ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) : !v;
        field.classList.toggle("is-invalid", bad);
        if (bad) field.setAttribute("aria-invalid", "true"); else field.removeAttribute("aria-invalid");
        var note = field.parentElement.querySelector(".cs-field-error");
        if (note) note.textContent = bad ? errors[name] : "";
        return !bad;
      };
      window.addEventListener("submit", function (e) {
        if (e.target !== req) return;
        var ok = ["Name", "Email"].map(check).every(Boolean);
        if (ok) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        var first = req.querySelector(".is-invalid");
        if (first) first.focus();
      }, true);
      req.addEventListener("input", function (e) { if (e.target.classList.contains("is-invalid")) check(e.target.name); });
    }
    if (req) {
      var approve = req.querySelector('[name="Approve"]');
      var oneClick = el.getAttribute("data-approve") || "";
      var update = function () {
        var q = new URLSearchParams({
          case: el.getAttribute("data-case") || "",
          name: (req.querySelector('[name="Name"]') || {}).value || "",
          email: (req.querySelector('[name="Email"]') || {}).value || "",
        });
        var cms = location.origin + (el.getAttribute("data-admin") || "/admin/") + "#/access?" + q.toString();
        // One tap in the email (the owner's own Apps Script page), else the CMS.
        if (oneClick) q.set("title", (req.querySelector('[name="Case study"]') || {}).value || "");
        approve.value = oneClick ? oneClick + "?" + q.toString() : cms;
      };
      req.addEventListener("input", update);
      update();
    }
  }

  /* ------------------------------------------------- opened case study -- */

  function openedPage() {
    // Opened from a link: the password doesn't stay in the address bar.
    if (/[#&]pw=/.test(location.hash)) try { history.replaceState(history.state, "", location.pathname + location.search); } catch (e) { /* file:// */ }
    var mapEl = document.getElementById("cs-media");
    var saved = null;
    try { saved = mapEl && sessionStorage.getItem("alexiux-case-content:" + (mapEl.getAttribute("data-case") || "")); } catch (e) { saved = null; }
    if (!mapEl || !saved || !subtle) return;
    var types = JSON.parse(mapEl.textContent || "{}");
    var base = mapEl.getAttribute("data-base") || "/assets/protected/";
    var keyP = aesKey(fromB64(saved));
    var urls = {};
    var SEL = "[data-cs-src],[data-cs-srcset],[data-cs-poster],[data-cs-href],[data-cs-bg]";

    function url(id) {
      if (!urls[id]) {
        urls[id] = fetch(base + id + ".bin").then(function (res) {
          if (!res.ok) throw new Error(res.status);
          return res.arrayBuffer();
        }).then(function (buf) {
          return keyP.then(function (key) { return decrypt(key, new Uint8Array(buf)); });
        }).then(function (plain) {
          return URL.createObjectURL(new Blob([plain], { type: (types[id] || {}).t || "" }));
        });
        urls[id].catch(function () { delete urls[id]; });
      }
      return urls[id];
    }

    function fill(el) {
      if (el.csFilled) return Promise.resolve();
      el.csFilled = true;
      var d = el.dataset;
      var jobs = [];
      if (d.csSrcset) jobs.push(Promise.all(d.csSrcset.split(",").map(function (c) {
        var parts = c.trim().split(/\s+/);
        return url(parts[0]).then(function (u) { parts[0] = u; return parts.join(" "); });
      })).then(function (list) { el.setAttribute("srcset", list.join(", ")); }));
      if (d.csPoster) jobs.push(url(d.csPoster).then(function (u) { el.setAttribute("poster", u); }));
      if (d.csHref) jobs.push(url(d.csHref).then(function (u) { el.setAttribute("href", u); }));
      if (d.csBg) jobs.push(url(d.csBg).then(function (u) { el.style.backgroundImage = 'url("' + u + '")'; }));
      return Promise.all(jobs).then(function () {
        if (!d.csSrc) return;
        return url(d.csSrc).then(function (u) {
          el.setAttribute("src", u);
          var parent = el.parentElement;
          if (el.tagName === "SOURCE" && parent && /^(VIDEO|AUDIO)$/.test(parent.tagName)) parent.load();
        });
      }).catch(function () { el.csFilled = false; });
    }

    /** A picture's or video's sources come with it. */
    function group(el) {
      var g = el.closest("picture, video, audio") || el;
      var list = [].slice.call(g.querySelectorAll(SEL));
      if (g.matches(SEL)) list.unshift(g);
      return list;
    }

    var io = "IntersectionObserver" in window ? new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        io.unobserve(e.target);
        group(e.target).forEach(fill);
      });
    }, { rootMargin: "1500px 0px" }) : null;

    var all = [].slice.call(document.querySelectorAll(SEL));
    all.forEach(function (el) {
      var target = el.tagName === "SOURCE" ? (el.closest("picture, video, audio") || el.parentElement) : el;
      if (io) io.observe(target.tagName === "PICTURE" ? (target.querySelector("img") || target) : target);
      else fill(el);
    });

    // Anything never scrolled near (hidden tabs, a lightbox) is ready later on.
    function rest() {
      var next = all.filter(function (el) { return !el.csFilled; })[0];
      if (next) fill(next).then(function () { setTimeout(rest, 150); });
    }
    if (document.readyState === "complete") setTimeout(rest, 3000);
    else window.addEventListener("load", function () { setTimeout(rest, 3000); });
  }
})();
