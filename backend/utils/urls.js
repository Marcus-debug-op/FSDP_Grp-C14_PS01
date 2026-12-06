// One place for the site addresses this backend puts into things that leave it.
// Before, five files each kept their own copy of the same line, so changing the rule
// meant finding all five.
//
// Which one to use depends on who opens the link, and when:
//
//   frontendUrl()   Where the browser app is served from. It is also the CORS origin
//                   (server.js), so on a dev machine it has to stay localhost. Use it
//                   for sending the visitor's own browser back somewhere in this same
//                   session, such as a Stripe return: a local checkout has to come
//                   back to the local app.
//
//   publicSiteUrl() The deployed site. Use it for a link opened later, somewhere else,
//                   on a device that has never heard of your laptop: an email button,
//                   or a QR code printed on a belt record. Falls back to FRONTEND_URL
//                   so nothing breaks before PUBLIC_SITE_URL is set.
//
// Set PUBLIC_SITE_URL in backend/.env and in the deployed backend's environment.
const DEFAULT_FRONTEND_URL = "http://localhost:5173";

// Addresses that only resolve on the machine that produced them.
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/i;

const trim = (url) => url.replace(/\/$/, "");

export const frontendUrl = () => trim(process.env.FRONTEND_URL || DEFAULT_FRONTEND_URL);

export const publicSiteUrl = () =>
  trim(process.env.PUBLIC_SITE_URL || process.env.FRONTEND_URL || DEFAULT_FRONTEND_URL);

export const isLocalUrl = (url) => LOCAL.test(url);

// A link meant to be opened later, elsewhere, is dead if it points at localhost, and by
// then it is too late: an email has already gone, and a printed QR code needs the record
// printing again. So say so loudly while it can still be fixed.
export function warnIfUnreachable(url, what) {
  if (isLocalUrl(url)) {
    console.warn(`${what} points at ${url}, which nobody else can open. Set PUBLIC_SITE_URL to the deployed site.`);
  }
}
