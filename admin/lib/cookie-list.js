/**
 * The Cookie policy's list of cookies, written by the build from what the
 * site actually runs (Settings > Integrations, Forms, Cookie banner, General,
 * plus what the content holds: protected case studies, a preloader, a Wistia
 * player). The Cookie policy page marks the spot with data-cookie-list; the
 * rest of the page stays editable in the CMS. Lifetimes are the providers'
 * own, as published (checked December 2026).
 */

const ID = { ga4Id: /^G-[A-Z0-9]+$/i, gtmId: /^GTM-[A-Z0-9]+$/i, yandexId: /^\d+$/ };
const id = (k, v) => (ID[k].test(String(v || "").trim()) ? String(v).trim() : "");

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const names = (...n) => n.map((x) => `<code>${esc(x)}</code>`).join("<br/>");

/**
 * facts: { protectedCases, preloader, wistia } from the content.
 * Returns { necessary: [...], analytics: [...] }, rows of
 * [name(s) html, provider, purpose, duration, type].
 */
export function cookieRows(site = {}, facts = {}) {
  const i = site.integrations || {};
  const form = site.contactForm || {};
  const banner = !!site.cookies?.enabled;
  const necessary = [];
  const analytics = [];

  if (banner) necessary.push([names("stcm.hasConsented", "stcm.consent.essential", "stcm.consent.analytics", "stcm.consentedAt"), "This site", "Remembers your cookie choice and when you made it", "12 months", "Local storage"]);
  if (facts.preloader) necessary.push([names("site:loaded"), "This site", "Plays the opening animation only once per visit", "Until you close the tab", "Session storage"]);
  if (facts.protectedCases) {
    necessary.push(
      [names("alexiux-case-key"), "This site", "Keeps protected case studies open after you entered a password", "Until you close the browser", "Session storage"],
      [names("alexiux-case-link"), "This site", "Passes the password from an access link to the page, then is deleted", "A moment", "Local storage"],
      [names("alexiux-case-content:<case study>"), "This site", "Keeps an opened case study readable while you move around the site", "Until you close the tab", "Session storage"],
    );
  }
  if (site.general?.cacheAssets !== false) necessary.push(["Site cache", "This site", "Keeps the site’s own files (pages, pictures, scripts) for faster visits; holds no personal data", "Until the site updates or you clear its data", "Cache storage"]);

  const captcha = form.service && form.captcha;
  if (captcha === "hcaptcha") {
    necessary.push(
      [names("hmt_id"), "hCaptcha", "Tells people from bots on the contact form", "30 days", "Third‑party cookie"],
      [names("hc_accessibility"), "hCaptcha", "Remembers the accessible version of the check, if you use it", "Up to 30 days", "Third‑party cookie"],
      [names("__cf_bm", "__cflb", "INGRESSCOOKIE"), "hCaptcha", "Security and load balancing for the check", "Up to 1 day (<code>__cf_bm</code>), up to 30 days (others)", "Third‑party cookies"],
    );
  } else if (captcha === "recaptcha") {
    necessary.push([names("_GRECAPTCHA"), "Google reCAPTCHA", "Tells people from bots on the contact form", "6 months", "Third‑party cookie"]);
  }
  if (facts.wistia) necessary.push([names("wistia", "wistia-viewer-preferences"), "Wistia", "Remembers video player settings, such as volume. Viewing is not tracked on this site.", "Until you clear the site’s data", "Local storage"]);

  const ga = id("ga4Id", i.ga4Id);
  if (ga || id("gtmId", i.gtmId)) {
    analytics.push(
      [names("_ga"), "Google Analytics", "Tells visitors apart", "2 years", "Cookie"],
      [names(ga ? `_ga_${ga.replace(/^G-/i, "")}` : "_ga_<container ID>"), "Google Analytics", "Keeps the state of a visit", "2 years", "Cookie"],
    );
  }
  const ym = id("yandexId", i.yandexId);
  if (ym) {
    analytics.push(
      [names("_ym_uid"), "Yandex Metrica", "Tells visitors apart", "1 year", "Cookie and local storage"],
      [names("_ym_d"), "Yandex Metrica", "Date of your first visit", "1 year", "Cookie"],
      [names("_ym_isad"), "Yandex Metrica", "Checks whether an ad blocker is on", "20 hours", "Cookie"],
    );
    if (i.yandexWebvisor) analytics.push([names("_ym_visorc"), "Yandex Metrica", "Session recordings", "30 minutes", "Cookie"]);
    analytics.push(
      [names("_ym_metrika_enabled"), "Yandex Metrica", "Checks that the other cookies were set", "60 minutes", "Cookie"],
      [names("_ym_hostIndex"), "Yandex Metrica", "Limits the number of requests", "1 day", "Cookie"],
      [names(`_ym${ym}_lastHit`, `_ym${ym}_lsid`, `_ym${ym}_reqNum`, "_ym_retryReqs"), "Yandex Metrica", "Keep track of the visit and of data waiting to be sent", "Until you clear the site’s data", "Local storage"],
      [names("yandexuid", "yuidss", "ymex", "i"), "Yandex", "Recognise your browser across Yandex services; set on Yandex’s domains, and many browsers block them", "1 year", "Third‑party cookies"],
      [names("is_gdpr", "is_gdpr_b"), "Yandex", "Record that EU data protection rules apply to you", "Up to 2 years", "Third‑party cookies"],
    );
  }
  return { necessary, analytics };
}

const LABELS = ["Name", "Provider", "Purpose", "Duration", "Type"];
function table(rows) {
  const head = LABELS.map((l) => `<th>${l}</th>`).join("");
  const body = rows.map((r) => `<tr>${r.map((c, k) => `<td data-label="${LABELS[k]}">${k === 0 || k === 3 ? c : esc(c)}</td>`).join("")}</tr>`).join("");
  return `<div class="legal-table"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

/** The list as it goes on the page: necessary, then analytics (if any). */
export function cookieListHtml({ necessary, analytics }) {
  return (necessary.length ? `<h3>Necessary</h3>${table(necessary)}` : "") +
    (analytics.length ? `<h3>Analytics, only if you accept</h3>${table(analytics)}` : "") +
    `<p>Durations are the longest each provider sets. Some browsers keep cookies for less time.</p>`;
}

/**
 * Fill every data-cookie-list element of a page with the list. In the CMS it
 * holds only a short note (no nested <div>), which the list replaces.
 */
export function withCookieList(html, list) {
  return String(html).replace(/(<div\b[^>]*\sdata-cookie-list\b[^>]*>)(?:(?!<div\b)[\s\S])*?(<\/div>)/g, (m, open, close) => open + list + close);
}

/** "Last updated" on a page: every <time data-updated> gets the page's date. */
const LONG = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export function withUpdated(html, iso) {
  if (!iso || !/data-updated/.test(html)) return html;
  const text = LONG.format(new Date(`${iso}T00:00:00Z`));
  return String(html).replace(/<time\b[^>]*\sdata-updated\b[^>]*>[\s\S]*?<\/time>/g, `<time data-updated="" datetime="${iso}">${text}</time>`);
}
