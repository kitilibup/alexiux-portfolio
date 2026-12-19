/**
 * Site-wide head and body code from Settings: favicon, webclip, Google Tag
 * Manager, Google Analytics, Yandex Metrika, verification tags, Finsweet,
 * the Awwwards badge and custom code.
 *
 * These used to be pasted into every page's captured <head>. They now live
 * once in content/settings/site.json and are emitted on every page:
 *   siteHead()   where <!--cms:site-head--> sits in each head
 *   bodyStart()  right after <body>
 *   bodyEnd()    right before </body>
 *
 * IDs are validated before they're put into script, so a typo in the CMS can't
 * break out of a string - and can't inject markup.
 */

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

export const ID_PATTERNS = {
  gtmId: /^GTM-[A-Z0-9]{4,12}$/,
  ga4Id: /^G-[A-Z0-9]{4,16}$/,
  yandexId: /^\d{5,12}$/,
  pinterestVerification: /^[a-f0-9]{16,64}$/i,
};

const valid = (key, v) => ID_PATTERNS[key].test(String(v || "").trim());
const id = (key, v) => (valid(key, v) ? String(v).trim() : "");

export const MARKER = "<!--cms:site-head-->";

/* Smooth scrolling (Lenis, self-hosted) and the scrollbar's look. */
export const LENIS_SRC = "/assets/js/lenis-1.1.13.min.js";
const LENIS_LERP = { subtle: 0.16, medium: 0.1, strong: 0.07 };
const LENIS_CSS = "html.lenis,html.lenis body{height:auto}.lenis.lenis-smooth{scroll-behavior:auto!important}.lenis.lenis-smooth [data-lenis-prevent]{overscroll-behavior:contain}.lenis.lenis-stopped{overflow:hidden}.lenis.lenis-smooth iframe{pointer-events:none}";
// The scrollbar's space stays reserved when the page is locked (the open
// menu sets overflow: hidden), so nothing shifts sideways.
const GUTTER = "html{scrollbar-gutter:stable}";
const SCROLLBAR_CSS = {
  // Chrome and Safari draw a 4px thumb; Firefox gets its own thin scrollbar.
  // Standard properties only: Chrome ignores the reserved gutter for custom
  // ::-webkit-scrollbar styling, which made the page shift when the menu opened.
  thin: "html{scrollbar-width:thin;scrollbar-color:rgba(0,0,0,.3) transparent}" + GUTTER,
  hidden: "html{scrollbar-width:none}::-webkit-scrollbar{display:none}",
  default: GUTTER,
};
/* Seamless navigation: the browser cross-fades between pages (View
   Transitions; browsers without it simply navigate), and links are fetched
   ahead when the pointer rests on them (Speculation Rules, prefetch only -
   nothing runs, so analytics never count a page nobody opened). */
const TRANSITION_MS = { fade: 300, slow: 500 };
const transitionCss = (g) => {
  const ms = TRANSITION_MS[g.pageTransition];
  return ms ? `@view-transition{navigation:auto}::view-transition-old(root),::view-transition-new(root){animation-duration:${ms}ms}@media (prefers-reduced-motion:reduce){@view-transition{navigation:none}}` : "";
};
/* Instant links: a page is built ahead in the background (images and all)
   when the pointer rests on its link or presses it, so it appears complete
   on click (Chrome, Edge; other browsers just open it). Analytics and the
   site's animations wait until the page is actually shown (whenShown). */
const PREFETCH = '<script type="speculationrules">{"prerender":[{"source":"document","where":{"and":[{"href_matches":"/*"},{"not":{"href_matches":"/admin/*"}},{"not":{"selector_matches":"[target=_blank]"}}]},"eagerness":"moderate"}]}</script>';
/** Runs f once the page is shown: at once, or when a page built ahead is opened. */
const WHEN_SHOWN = "(function(f){document.prerendering?document.addEventListener('prerenderingchange',f,{once:true}):f()})";
/* Preloader once per visit: the first page load of a visit records it
   (sessionStorage, gone when the tab closes); a page with a preloader opened
   later in the visit hides it before anything is drawn and shows what the
   preloader's end would have revealed. Only applies where a .preloader exists. */
const SKIP = "html.cms-skip-intro:has(.preloader)";
const PRELOADER_ONCE = '<script>try{if(sessionStorage.getItem("site:loaded"))document.documentElement.classList.add("cms-skip-intro");sessionStorage.setItem("site:loaded","1")}catch(e){}</script>' +
  `<style>${SKIP} .preloader{display:none!important}${SKIP} .first-section{opacity:1!important;transform:none!important}${SKIP} .navbar-name,${SKIP} .wave-hand{opacity:1!important}</style>`;

const scrollCss = (g) => (g.smoothScroll ? LENIS_CSS : "") + (SCROLLBAR_CSS[g.scrollbar] || "") + transitionCss(g);
// Pauses while the page is locked (body overflow hidden, e.g. the open menu), as Webflow's native scrolling did.
const lenisScript = (g) => {
  if (!g.smoothScroll) return "";
  const lerp = LENIS_LERP[g.smoothScrollFeel] || LENIS_LERP.subtle;
  return `<script src="${LENIS_SRC}"></script><script>(function(){if(!window.Lenis||(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches))return;var l=new Lenis({lerp:${lerp},smoothWheel:true});window.lenis=l;function f(t){l.raf(t);requestAnimationFrame(f)}requestAnimationFrame(f);var b=document.body;function lock(){getComputedStyle(b).overflow==='hidden'?l.stop():l.start()}new MutationObserver(lock).observe(b,{attributes:true,attributeFilter:['style','class']})})();</script>`;
};

/**
 * The cookie banner (Settings > Cookie banner): Silktide Consent Manager,
 * kept with the site (assets/js), in the site's look (assets/css/cookie-banner.css),
 * shown after the intro (assets/js/cookie-banner.js). Only when there are
 * analytics to ask about. Texts: what's set in the CMS, else these.
 */
export const COOKIE_TEXTS = {
  text: "This site uses analytics cookies to see how visitors use it. They stay off unless you accept.",
  accept: "Accept",
  reject: "Reject",
  preferences: "Preferences",
  title: "Cookie preferences",
  prefsText: "Choose which cookies this site may use. You can change this at any time with the cookie button in the footer.",
  essentialLabel: "Essential",
  essentialText: "Needed for the site to work, such as remembering this choice. Always on.",
  analyticsLabel: "Analytics",
  analyticsText: "Count visits and show how the site is used. Nothing is used for advertising.",
  save: "Save",
  close: "Close",
};
const COOKIE_FIELDS = ["text", "accept", "reject", "preferences", "title", "prefsText", "essentialText", "analyticsText", "save"];

/** Which analytics run on the site, by name, for the banner's wording. */
function analyticsNames(i = {}) {
  const names = [];
  if (id("ga4Id", i.ga4Id)) names.push("Google Analytics");
  else if (id("gtmId", i.gtmId)) names.push("Google Tag Manager");
  if (id("yandexId", i.yandexId)) names.push("Yandex Metrica");
  return names;
}
export const cookieBannerOn = (site = {}) => !!site.cookies?.enabled && analyticsNames(site.integrations).length > 0;

/** The pages the banner's links line points to, when they are published. */
const POLICY_PAGES = { cookies: "cookie-policy", privacy: "privacy-policy" };

export function cookieTexts(site = {}, pages = []) {
  const i = site.integrations || {};
  const names = analyticsNames(i);
  const out = { ...COOKIE_TEXTS };
  if (names.length) {
    out.text = `This site uses analytics cookies from ${names.join(" and ")} to see how visitors use it. They stay off unless you accept.`;
    out.analyticsText = `${names.join(" and ")} count visits and show how the site is used` +
      (id("yandexId", i.yandexId) && i.yandexWebvisor ? ", including recordings of how visitors scroll and click (never what they type)" : "") +
      ". Nothing is used for advertising.";
  }
  for (const k of COOKIE_FIELDS) {
    const v = String(site.cookies?.[k] ?? "").trim();
    if (v) out[k] = v;
  }
  // Where the Analytics switch starts in Preferences (on unless turned off).
  out.analyticsOn = site.cookies?.analyticsOn !== false;
  // "See the Cookie policy and the Privacy policy": only the pages that are
  // published (cookie-banner.js writes the line).
  out.links = Object.fromEntries(Object.entries(POLICY_PAGES).filter(([, slug]) => pages.includes(slug)).map(([k, slug]) => [k, `${slug}/`]));
  return out;
}

const cookieBanner = (site, pages) =>
  `<link href="/assets/css/cookie-banner.css" rel="stylesheet" type="text/css"/>` +
  `<script type="application/json" id="cookie-banner-config">${JSON.stringify(cookieTexts(site, pages)).replace(/</g, "\\u003c")}</script>` +
  `<script src="/assets/js/silktide-consent-manager.js" defer=""></script>` +
  `<script src="/assets/js/cookie-banner.js" defer=""></script>`;

/** Silktide's cookie glyph (MIT), for the footer's cookie button. */
const COOKIE_GLYPH = '<svg viewBox="0 0 38 38" aria-hidden="true" focusable="false"><path d="M19.1172 1.15625C19.0547 0.734374 18.7344 0.390624 18.3125 0.328124C16.5859 0.0859365 14.8281 0.398437 13.2813 1.21875L7.5 4.30469C5.96094 5.125 4.71875 6.41406 3.95313 7.98437L1.08594 13.8906C0.320314 15.4609 0.0703136 17.2422 0.375001 18.9609L1.50781 25.4297C1.8125 27.1562 2.64844 28.7344 3.90625 29.9531L8.61719 34.5156C9.875 35.7344 11.4766 36.5156 13.2031 36.7578L19.6875 37.6719C21.4141 37.9141 23.1719 37.6016 24.7188 36.7812L30.5 33.6953C32.0391 32.875 33.2813 31.5859 34.0469 30.0078L36.9141 24.1094C37.6797 22.5391 37.9297 20.7578 37.625 19.0391C37.5547 18.625 37.2109 18.3125 36.7969 18.25C32.7734 17.6094 29.5469 14.5703 28.6328 10.6406C28.4922 10.0469 28.0078 9.59375 27.4063 9.5C23.1406 8.82031 19.7734 5.4375 19.1094 1.15625H19.1172ZM15.25 10.25C15.913 10.25 16.5489 10.5134 17.0178 10.9822C17.4866 11.4511 17.75 12.087 17.75 12.75C17.75 13.413 17.4866 14.0489 17.0178 14.5178C16.5489 14.9866 15.913 15.25 15.25 15.25C14.587 15.25 13.9511 14.9866 13.4822 14.5178C13.0134 14.0489 12.75 13.413 12.75 12.75C12.75 12.087 13.0134 11.4511 13.4822 10.9822C13.9511 10.5134 14.587 10.25 15.25 10.25ZM10.25 25.25C10.25 24.587 10.5134 23.9511 10.9822 23.4822C11.4511 23.0134 12.087 22.75 12.75 22.75C13.413 22.75 14.0489 23.0134 14.5178 23.4822C14.9866 23.9511 15.25 24.587 15.25 25.25C15.25 25.913 14.9866 26.5489 14.5178 27.0178C14.0489 27.4866 13.413 27.75 12.75 27.75C12.087 27.75 11.4511 27.4866 10.9822 27.0178C10.5134 26.5489 10.25 25.913 10.25 25.25ZM27.75 20.25C28.413 20.25 29.0489 20.5134 29.5178 20.9822C29.9866 21.4511 30.25 22.087 30.25 22.75C30.25 23.413 29.9866 24.0489 29.5178 24.5178C29.0489 24.9866 28.413 25.25 27.75 25.25C27.087 25.25 26.4511 24.9866 25.9822 24.5178C25.5134 24.0489 25.25 23.413 25.25 22.75C25.25 22.087 25.5134 21.4511 25.9822 20.9822C26.4511 20.5134 27.087 20.25 27.75 20.25Z"/></svg>';

/**
 * With the cookie banner on, the footer gets a cookie button that reopens the
 * choices (cookie-banner.js), under the copyright line ("All rights
 * reserved", the footer's first .text-extra-small), inside it so it stays in
 * that grid cell. A footer without that line gets none; the page then shows
 * a small floating button instead.
 */
export function withCookieButton(site = {}, footerHtml = "") {
  if (!cookieBannerOn(site) || !footerHtml || footerHtml.includes("cookie-prefs-button")) return footerHtml;
  const m = /<p\b[^>]*class="[^"]*\btext-extra-small\b[^"]*"[^>]*>[\s\S]*?(<\/p>)/.exec(footerHtml);
  if (!m) return footerHtml;
  const title = esc(cookieTexts(site).title);
  const at = m.index + m[0].length - m[1].length;
  return footerHtml.slice(0, at) + `<button type="button" class="cookie-prefs-button" aria-label="${title}" title="${title}">${COOKIE_GLYPH}</button>` + footerHtml.slice(at);
}

/**
 * With the cookie banner on, analytics are written so they don't run: the
 * banner starts them once the visitor accepts (cookie-banner.js). Without
 * it, they run as before.
 */
function untilConsent(tag, on) {
  if (!on) return tag;
  return tag
    .replace(/<script\b[^>]*\ssrc="([^"]+)"[^>]*><\/script>/g, (m, src) => `<script type="text/plain" data-cookie-consent="analytics" data-src="${src}"></script>`)
    .replace(/<script>/g, '<script type="text/plain" data-cookie-consent="analytics">')
    .replace(/<noscript>[\s\S]*?<\/noscript>/g, "");   // a no-JavaScript pixel can't wait for consent
}

export function siteHead(site = {}, { pages = [] } = {}) {
  const g = site.general || {};
  const i = site.integrations || {};
  const code = site.customCode || {};
  const out = [];

  const banner = cookieBannerOn(site);
  if (banner) out.push(cookieBanner(site, pages));

  if (g.favicon) out.push(`<link href="${esc(g.favicon)}" rel="shortcut icon" type="${/\.svg$/i.test(g.favicon) ? "image/svg+xml" : "image/x-icon"}"/>`);
  if (g.webclip) out.push(`<link href="${esc(g.webclip)}" rel="apple-touch-icon"/>`);
  if (scrollCss(g)) out.push(`<style>${scrollCss(g)}</style>`);
  out.push(SKIP_CSS);
  if (g.prefetchPages) out.push(PREFETCH);
  if (g.preloaderOnce) out.push(PRELOADER_ONCE);
  // The preloader's battery fills for at least this long (assets/js/motion.js).
  const min = Number(g.preloaderMin);
  if (min > 0) out.push(`<script>window.SITE_PRELOADER_MIN=${Math.round(Math.min(min, 10) * 1000)}</script>`);

  // Analytics: held until consent while the cookie banner is on (untilConsent).
  const ana = [];
  const gtm = id("gtmId", i.gtmId);
  if (gtm) {
    ana.push(`<script>${WHEN_SHOWN}(function(){(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${gtm}')});</script>`);
  }

  // Analytics directly, unless Tag Manager is set and told to carry it.
  const ga = id("ga4Id", i.ga4Id);
  if (ga && !(gtm && i.gaViaGtm)) {
    ana.push(`<script async src="https://www.googletagmanager.com/gtag/js?id=${ga}"></script>`,
      `<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}${WHEN_SHOWN}(function(){gtag('js',new Date());gtag('config','${ga}')});</script>`);
  }

  const ym = id("yandexId", i.yandexId);
  if (ym) {
    const opts = { clickmap: i.yandexClickmap !== false, trackLinks: true, accurateTrackBounce: true, webvisor: !!i.yandexWebvisor };
    ana.push(`<script>${WHEN_SHOWN}(function(){(function(m,e,t,r,i,k,a){m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};m[i].l=1*new Date();for(var j=0;j<document.scripts.length;j++){if(document.scripts[j].src===r){return;}}k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a)})(window,document,"script","https://mc.yandex.ru/metrika/tag.js","ym");ym(${ym},"init",${JSON.stringify(opts)})});</script>`,
      `<noscript><div><img src="https://mc.yandex.ru/watch/${ym}" style="position:absolute;left:-9999px" alt=""/></div></noscript>`);
  }

  if (ana.length) out.push(untilConsent(ana.join(""), banner));

  const pin = id("pinterestVerification", i.pinterestVerification);
  if (pin) out.push(`<meta name="p:domain_verify" content="${pin}"/>`);

  // Finsweet Sweet Text is done by the build (sweetText below), not by
  // Finsweet's script: that one blocked the first paint on every page, then
  // rewrote all rich text and started Webflow's interactions a second time.

  if (code.head) out.push(code.head);
  return out.join("");
}

/* Skip link: the first thing a keyboard or screen-reader user reaches. Hidden
   until focused (Tab), it jumps past the navigation to the page content,
   marked by MAIN_TARGET (out of the layout, so nothing moves). */
export const SKIP_LINK = '<a class="skipLink" href="#main">Skip to content</a>';
export const MAIN_TARGET = '<div id="main" class="skip-target" tabindex="-1"></div>';
const SKIP_CSS = "<style>.skipLink{position:fixed;left:16px;top:16px;z-index:10000;padding:12px 20px;background:#101010;color:#fff;font-size:1rem;line-height:1.2;text-decoration:none;border-radius:4px;transform:translateY(-200%);transition:transform .2s}.skipLink:focus,.skipLink:focus-visible{transform:none;outline:2px solid #fff;outline-offset:2px}.skip-target{position:absolute;width:1px;height:1px;overflow:hidden;outline:none}</style>";

export function bodyStart(site = {}) {
  const i = site.integrations || {};
  const out = [SKIP_LINK];
  const gtm = id("gtmId", i.gtmId);
  // Not with the cookie banner on: a no-JavaScript fallback can't wait for consent.
  if (gtm && !cookieBannerOn(site)) out.push(`<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=${gtm}" height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>`);
  // The badge was in <head>, which ended the head early; it belongs in the body.
  if (i.awwwardsBadge && i.awwwardsBadgeHtml) out.push(i.awwwardsBadgeHtml);
  return out.join("");
}

/* Project pages opened from inside the site (a project card on Home or Work,
   "Next case") start at the case title row ("01 Campy. 2024") instead of the
   intro header above it. Only for a fresh link navigation from this site: a
   direct visit, a reload, Back/Forward (which restore their own position) and
   #anchors are left alone. Runs before the first paint (pagereveal), so the
   jump is never seen; DOMContentLoaded is the fallback. */
export const PROJECT_ANCHOR = '<script>(function(){try{var n=performance.getEntriesByType("navigation")[0];' +
  'if(location.hash||!n||n.type!=="navigate"||!document.referrer||new URL(document.referrer).origin!==location.origin||new URL(document.referrer).pathname===location.pathname)return}catch(e){return}' +
  'var done=0;function go(){if(done)return;var el=document.querySelector(".case-heading-container:not(a *)");if(!el)return;done=1;' +
  'var y=Math.max(0,Math.round(el.getBoundingClientRect().top+scrollY)-24);if(window.lenis)lenis.scrollTo(y,{immediate:true,force:true});else scrollTo({top:y,behavior:"instant"})}' +
  'addEventListener("pagereveal",go);document.addEventListener("DOMContentLoaded",go)})();</script>';

/**
 * Finsweet Sweet Text, as the build: <big-dot>•<big-dot> written in rich text
 * (stored escaped, &lt;big-dot&gt;) becomes <span class="big-dot">•</span>,
 * the same markup Finsweet's script produced in the browser.
 */
export const sweetText = (html) => html.replace(/&lt;([a-z][\w-]*)&gt;([\s\S]*?)&lt;\1&gt;/g, '<span class="$1">$2</span>');

/** The site's own script (assets/js/site.js): built-in fixes, on every page. */
export const SITE_JS = '<script src="/assets/js/site.js" defer=""></script>';
/* Keep files on visitors' devices (src/sw.js): registered once the page has
   loaded, never on a local preview (a port in the address) so edits show at
   once there; switched off, it removes itself and what it kept. */
export const cacheScript = (g = {}) => g.cacheAssets === false
  ? '<script id="site-cache">if(navigator.serviceWorker)navigator.serviceWorker.getRegistrations().then(function(r){r.forEach(function(x){x.unregister()})});if(window.caches)caches.keys().then(function(k){k.forEach(function(n){if(/^site-/.test(n))caches.delete(n)})})</script>'
  : '<script id="site-cache">if("serviceWorker"in navigator&&!location.port)addEventListener("load",function(){var s=document.querySelector(\'script[src*="/assets/js/site.js"]\'),root=s?s.src.replace(/assets\\/js\\/site\\.js.*$/,""):"/";navigator.serviceWorker.register(root+"sw.js",{scope:root}).catch(function(){})})</script>';
export const bodyEnd = (site = {}) => SITE_JS + lenisScript(site.general || {}) + cacheScript(site.general || {}) + (site.customCode?.bodyEnd || "");

/** Settings problems worth showing in the CMS and the content check. */
export function validateSite(site = {}) {
  const i = site.integrations || {};
  const errors = [];
  const label = { gtmId: "Tag Manager container ID (GTM-XXXXXXX)", ga4Id: "Google Analytics ID (G-XXXXXXXXXX)", yandexId: "Yandex Metrika counter (digits)", pinterestVerification: "Pinterest code" };
  for (const k of Object.keys(ID_PATTERNS)) {
    if (i[k] && !valid(k, i[k])) errors.push(`${label[k]} doesn't look right, so it's left off the site.`);
  }
  if (i.gaViaGtm && !valid("gtmId", i.gtmId)) errors.push("Analytics is set to go through Tag Manager, but there's no valid container ID — Analytics is loaded directly instead.");
  return errors;
}
