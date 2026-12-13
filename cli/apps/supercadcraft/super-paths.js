// SPDX-License-Identifier: Apache-2.0
/**
 * super-paths.js — where the hosted apps' files and SuperCad Studio's own server-made pieces are, for the page the build runs in.
 *  - On the site (the lab, /supercad/app) the apps' builds sit under /assets/apps/<app>/<build>/ and the panel payloads come from a
 *    PHP route. <build> is the folder this file itself was loaded from ('dev' in the lab, '0.8' in a frozen release): a Super x.y
 *    always runs the same version of each app (mounts.inc super_mount_build).
 *  - In the browser edition (a folder of static files, #cc-edition in the page) the same paths are served relative to index.html,
 *    the payloads are files made when the edition was packed (payload/<app>.json), and ModelCraft runs in its own packed page (frame-modelcraft.html).
 * Import specifiers stay absolute (/assets/…): the edition's import map maps "/assets/" to its own folder.
 */

export const BUILD = (/\/supercadcraft\/([^/]+)\//.exec(import.meta.url) || [])[1] || 'dev';

export const EDITION = (() => {
  try { const e = JSON.parse(document.getElementById('cc-edition').textContent); return e && e.edition ? e : null; } catch { return null; }
})();

/** An import specifier for a file of a hosted app's build. */
export function appModule(app, rel) { return `/assets/apps/${app}/${BUILD}/${rel}`; }

/** A URL for fetch(): a site path (/assets/…) stays absolute on the site and is made relative to the page in the edition. */
export function fetchUrl(path) { return EDITION ? new URL('.' + path, document.baseURI).href : path; }

/** The URL of one hosted app's panel payload (css, markup, language) — a route on the site, a packed file in the edition. */
export function payloadUrl(app, lang) {
  if (EDITION) return fetchUrl(`/assets/apps/supercadcraft/${BUILD}/payload/${encodeURIComponent(app)}.json`);
  const base = location.pathname.startsWith('/supercad/') ? '/supercad/app-payload' : '/lab/supercadstudio-app';
  return `${base}?app=${encodeURIComponent(app)}${lang ? '&lang=' + encodeURIComponent(lang) : ''}`;
}

/** The URL of an app that runs in a frame of its own (ModelCraft). */
export function frameUrl(app, lang) {
  const q = lang ? '&lang=' + encodeURIComponent(lang) : '';
  if (EDITION) return new URL(`./frame-${app}.html?embed=1${q}`, document.baseURI).href;
  return (location.pathname.startsWith('/supercad/') ? `/supercad/embed?app=${app}` : `/lab/${app}?embed=1`) + q;
}
