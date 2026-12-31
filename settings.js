/* What the tracker is told from outside, beyond the database: in Vercel's settings, or in a file named .env on a computer. */
"use strict";

/* SITE_URL is where people open the tracker. Vercel says it by itself. An address that only works on this computer is no use in
   an email. */
function site({ SITE_URL, VERCEL_PROJECT_PRODUCTION_URL }) {
  const url = URL.parse(SITE_URL || (VERCEL_PROJECT_PRODUCTION_URL ? `https://${VERCEL_PROJECT_PRODUCTION_URL}` : ""));
  return url?.protocol === "https:" ? url.origin : "";
}
const settings = (env) => ({ site: site(env), secret: env.SECRET_KEY ?? "" });

module.exports = { settings };
