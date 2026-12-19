/*
 * Cookie banner (Settings > Cookie banner): Silktide Consent Manager
 * (silktide-consent-manager.js) in the site's look (assets/css/cookie-banner.css).
 *
 * - Analytics are written into the page held (type="text/plain"
 *   data-cookie-consent="analytics", admin/lib/site-head.js) and start only
 *   once the visitor accepts; on later visits, at once.
 * - A first visit sees the banner once the page has loaded and its loading
 *   screen (.preloader) has gone, never later than 8 s. It doesn't wait for
 *   the rest of the intro: it comes up at the bottom, clear of it.
 * - Turning analytics off later clears what they left behind and reloads
 *   the page, since scripts that ran can't be taken back.
 * - The choices can be changed at any time with the cookie button in the
 *   footer, under "All rights reserved".
 */
(function () {
  var api = window.silktideConsentManager;
  var el = document.getElementById("cookie-banner-config");
  if (!api || !el) return;
  var T;
  try { T = JSON.parse(el.textContent); } catch (e) { return; }

  // The site's root, from this script's own address (the site may live under a path).
  var ROOT = ((document.currentScript && document.currentScript.src) || "").replace(/assets\/js\/cookie-banner\.js.*$/, "") || "/";
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var para = function (s) { return "<p>" + esc(s) + "</p>"; };

  // "See the Cookie policy and the Privacy policy", under the banner's text
  // and at the foot of Preferences (only the pages that are published).
  function linksLine() {
    var L = T.links || {}, parts = [];
    var a = function (href, text) { return '<a href="' + esc(ROOT + href) + '">' + esc(text) + "</a>"; };
    if (L.cookies) parts.push("the " + a(L.cookies, "Cookie policy"));
    if (L.privacy) parts.push("the " + a(L.privacy, "Privacy policy"));
    return parts.length ? '<p class="cookie-links">See ' + parts.join(" and ") + ".</p>" : "";
  }

  var started = false;
  function startAnalytics() {
    if (started) return;
    started = true;
    [].slice.call(document.querySelectorAll('script[type="text/plain"][data-cookie-consent="analytics"]')).forEach(function (held) {
      var s = document.createElement("script");
      var src = held.getAttribute("data-src");
      if (src) { s.src = src; s.async = true; } else s.text = held.text;
      held.parentNode.replaceChild(s, held);
    });
  }
  function clearAnalytics() {
    document.cookie.split(";").forEach(function (c) {
      var name = c.split("=")[0].trim();
      if (!/^(_ga|_gid|_gat|_ym)/.test(name)) return;
      var host = location.hostname.replace(/^www\./, "");
      ["", "; domain=" + location.hostname, "; domain=." + host].forEach(function (d) {
        document.cookie = name + "=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/" + d;
      });
    });
    try { Object.keys(localStorage).forEach(function (k) { if (/^_ym/.test(k)) localStorage.removeItem(k); }); } catch (e) { /* storage off */ }
  }
  function stopAnalytics() {
    clearAnalytics();
    if (started) location.reload();
  }

  // A choice is kept for 12 months (the AEPD's guidance allows at most 24),
  // then the banner asks again. The date is stamped when a choice is saved.
  var KEEP = 365 * 24 * 3600 * 1000;
  try {
    var chose0 = localStorage.getItem("stcm.hasConsented") !== null;
    var at = +localStorage.getItem("stcm.consentedAt") || 0;
    if (chose0 && !at) localStorage.setItem("stcm.consentedAt", String(Date.now()));
    else if (chose0 && Date.now() - at > KEEP) {
      Object.keys(localStorage).forEach(function (k) { if (/^stcm\./.test(k)) localStorage.removeItem(k); });
      clearAnalytics();
    }
  } catch (e) { /* storage off */ }

  // Preferences open: the page stays where it is (the library would pin the
  // body, which jumps it to the top) and smooth scrolling pauses.
  function hold() { document.documentElement.classList.add("cookie-prefs-open"); if (window.lenis && window.lenis.stop) window.lenis.stop(); }
  function release() { document.documentElement.classList.remove("cookie-prefs-open"); if (window.lenis && window.lenis.start) window.lenis.start(); }

  var bannerSize = null;
  var config = {
    consentTypes: [
      { id: "essential", label: esc(T.essentialLabel), description: para(T.essentialText), required: true },
      { id: "analytics", label: esc(T.analyticsLabel), description: para(T.analyticsText), defaultValue: T.analyticsOn !== false, onAccept: startAnalytics, onReject: stopAnalytics },
    ],
    text: {
      prompt: {
        description: '<div class="cookie-text">' + para(T.text) + linksLine() + "</div>",
        acceptAllButtonText: esc(T.accept),
        rejectNonEssentialButtonText: esc(T.reject),
        preferencesButtonText: esc(T.preferences),
      },
      preferences: { title: esc(T.title), description: para(T.prefsText), saveButtonText: esc(T.save), creditLinkText: "" },
    },
    prompt: { position: "bottomCenter" },
    icon: { position: "bottomLeft" },
    backdrop: { show: true },
    // No focus jump to "Accept" when the banner appears: it is the first
    // thing in the page for the keyboard anyway.
    mode: "wizard",
    onPromptOpen: function () {
      var m = api.getInstance && api.getInstance();
      var p = (m && m.prompt) || document.getElementById("stcm-banner");
      if (!p) return;
      p.setAttribute("role", "region");
      p.setAttribute("aria-label", T.title);
      // While it is up, the page ends that much lower, so the footer's last
      // lines (and its cookie button) can scroll clear of it.
      var root = document.documentElement;
      var fit = function () { root.style.setProperty("--cookie-banner-h", p.offsetHeight + "px"); };
      root.classList.add("cookie-banner-up");
      fit();
      if ("ResizeObserver" in window) (bannerSize = new ResizeObserver(fit)).observe(p);
    },
    onPromptClose: function () {
      document.documentElement.classList.remove("cookie-banner-up");
      if (bannerSize) bannerSize.disconnect();
    },
  };

  function name(m) {
    if (!m) return;
    m.preventBodyScroll = hold;
    m.allowBodyScroll = release;
    // Stamp the date of each saved choice (see KEEP).
    var put = m._setLocalStorageItem;
    if (put) m._setLocalStorageItem = function (key) {
      var ok = put.apply(m, arguments);
      if (/hasConsented$/.test(key)) try { localStorage.setItem("stcm.consentedAt", String(Date.now())); } catch (e) { /* storage off */ }
      return ok;
    };
    if (m.icon) { m.icon.setAttribute("aria-label", T.title); m.icon.title = T.title; }
    var dialog = m.preferences;
    if (!dialog) return;
    if (linksLine() && !dialog.querySelector(".cookie-links")) dialog.insertAdjacentHTML("beforeend", linksLine());
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", T.title);
    var close = dialog.querySelector(".stcm-modal-close");
    if (close) close.setAttribute("aria-label", T.close);
    config.consentTypes.forEach(function (t) {
      var box = dialog.querySelector("#consent-" + t.id);
      if (box) box.setAttribute("aria-label", t.id === "analytics" ? T.analyticsLabel : T.essentialLabel);
    });
  }

  // Preferences open: a click anywhere outside the panel closes it, as its
  // close button does (nothing saved).
  document.addEventListener("click", function (e) {
    var m = api.getInstance && api.getInstance();
    var panel = m && m.preferences;
    if (!panel || panel.style.display !== "flex") return;
    if (panel.contains(e.target) || (m.icon && m.icon.contains(e.target))) return;   // the floating button toggles it itself
    var close = panel.querySelector(".stcm-modal-close");
    if (close) close.click();
  }, true);

  var done = false;
  function start() {
    if (done) return;
    done = true;
    api.init(config);
    name(api.getInstance && api.getInstance());
  }

  // The cookie button in the footer (under "All rights reserved", added by
  // the build) opens the choices, also before the banner has come up. A page
  // without it (404) shows the library's small floating button instead.
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".cookie-prefs-button");
    if (!b) return;
    e.preventDefault();
    start();
    var m = api.getInstance && api.getInstance();
    if (m && m.toggleModal) m.toggleModal(true);
  });
  if (!document.querySelector(".cookie-prefs-button")) document.documentElement.classList.add("cookie-icon-floating");

  var chose = false;
  try { chose = localStorage.getItem("stcm.hasConsented") !== null; } catch (e) { /* storage off */ }
  if (chose) return start();

  // First visit: once the page has loaded and the loading screen has gone.
  function gone(p) {
    if (!p || !p.isConnected) return true;
    var c = getComputedStyle(p), r = p.getBoundingClientRect();
    return c.display === "none" || c.visibility === "hidden" || +c.opacity < 0.05 || r.height === 0 || r.bottom <= 0 || r.top >= innerHeight;
  }
  var t0 = Date.now();
  (function tick() {
    if (done) return;
    if (window.__siteIntroDone || Date.now() - t0 > 8000 || (document.readyState === "complete" && gone(document.querySelector(".preloader")))) return setTimeout(start, 200);
    setTimeout(tick, 100);
  })();
})();
