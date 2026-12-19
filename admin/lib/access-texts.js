/**
 * The words on a password-protected case study's lock page, editable in the
 * CMS (Access > Lock page text, stored in content/settings/access.json as
 * "texts"). Shared by the build (tools/protect-pages.mjs) and the CMS, so an
 * empty field falls back to the same wording in both.
 */
export const ACCESS_TEXTS = [
  { key: "heading", label: "Heading", value: "The rest of this case study is password protected" },
  { key: "text", label: "Text", value: "Enter the password from my CV to read on. It opens every protected case study on this site.", long: true },
  { key: "passwordPlaceholder", label: "Password field", value: "Password" },
  { key: "openButton", label: "Button", value: "Open" },
  { key: "wrongPassword", label: "Wrong password", value: "That password doesn't match. Check it and try again." },
  { key: "linkInvalid", label: "Expired or wrong link", value: "This link has expired or doesn't match. Request access again below." },
  { key: "askText", label: "Before the request link", value: "or" },
  { key: "askLink", label: "Request link", value: "request access" },
  { key: "backLink", label: "Back to the password", value: "enter the password" },
  { key: "errPassword", label: "Error: no password", value: "Please enter the password." },
  { key: "errName", label: "Error: no name", value: "Please enter your name." },
  { key: "errEmail", label: "Error: email", value: "Please enter a valid email address." },
  { key: "requestText", label: "Request form text", value: "Leave your name and email. Once I've approved your request, you'll get a link by email.", long: true },
  { key: "requestButton", label: "Request button", value: "Send request" },
  { key: "requestDone", label: "After sending", value: "Thank you! I'll look at your request and email you a link to the case study.", long: true },
  { key: "requestFail", label: "If sending fails", value: "Oops! The request didn't go through. Please try again.", long: true },
];

/** The words to use: what was set in the CMS, the defaults for the rest. */
export function accessTexts(saved = {}) {
  const out = {};
  for (const t of ACCESS_TEXTS) out[t.key] = String(saved?.[t.key] ?? "").trim() || t.value;
  return out;
}

/** A request's own password works for 30 days from approval (or until "expires"). */
export const ACCESS_DAYS = 30;
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const expiryOf = (a) => a?.expires || (a?.date ? addDays(a.date, ACCESS_DAYS) : null);
export const inDays = (n, from = new Date().toISOString().slice(0, 10)) => addDays(from, n);
export const isExpired = (a, today = new Date().toISOString().slice(0, 10)) => !!expiryOf(a) && expiryOf(a) < today;
