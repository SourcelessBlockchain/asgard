// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { CORONA_FALLBACK_TYPE, extensionOf } from './corona.js';
import { utf8Encode } from './bytes.js';
import type { VerifiedSite } from './types.js';
import { sitePath } from './url.js';

/**
 * One file of a verified site as an inert HTTP answer (PLAN.md rule 5). Modelled on Albedo's
 * `answerFile` (strblkv1 `src/hostless/albedo-answer.ts:36-64`) and `coronaServedAs`
 * (`src/hostless/corona.ts:183-188`), and served as the live gateway serves it: a file the type
 * table does not name is refused with 403 (UNTYPED_REFUSAL), never sent as a download (PLAN.md
 * rule 5, decided 2026-11-19).
 */

/** PLAN.md rule 5, exactly. */
export const SITE_CSP = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
  + "font-src 'self'; media-src 'self'; script-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

const PLAIN_TEXT = 'text/plain; charset=utf-8'; // corona.ts:88
const SCRIPT_EXTENSIONS: ReadonlySet<string> = new Set(['js', 'mjs']); // corona.ts:89

/** Headers on every answer, a file and a refusal alike. */
export const SITE_BASE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Security-Policy': SITE_CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
});

/** The refusal for a file the site table does not type, word for word (albedo-guard.ts:61-62). */
export const UNTYPED_REFUSAL = 'this gateway serves only the file types in the hostless site table (pages, styles, text, '
  + 'images, fonts, audio, video, PDF, and JavaScript as text); this file is none of them';

/**
 * How a file is sent, exactly as corona.ts:183-188. Anything the table does not type
 * (`application/octet-stream`) is not served at all: a download is still a file a visitor can save
 * and run, and a list of refused extensions always misses the next one (corona.ts:179-182).
 */
export function servedAs(path: string, type: string): { contentType: string; attachment: boolean } | null {
  if (SCRIPT_EXTENSIONS.has(extensionOf(path))) return { contentType: PLAIN_TEXT, attachment: false };
  if (type === CORONA_FALLBACK_TYPE) return null;
  if (type === 'application/pdf') return { contentType: type, attachment: true };
  return { contentType: type, attachment: false };
}

type SiteAnswer = { status: number; headers: Record<string, string>; body: Uint8Array };

function text(status: number, message: string, extra: Record<string, string> = {}): SiteAnswer {
  const body = utf8Encode(`${message}\n`);
  return {
    status,
    headers: {
      ...SITE_BASE_HEADERS,
      'Content-Type': PLAIN_TEXT,
      'Content-Length': String(body.length),
      'Cache-Control': 'no-store',
      ...extra,
    },
    body,
  };
}

/**
 * The answer for one path of a verified site. Never throws.
 *
 * '' and '/' serve `index.html`; '<dir>/' serves `<dir>/index.html`; '<dir>' (no slash) redirects
 * to '<dir>/' when the site has that index (albedo-answer.ts:42-44), so relative links resolve.
 */
export function siteResponse(site: VerifiedSite, path: string): SiteAnswer {
  const file = sitePath(typeof path === 'string' ? path : '');
  if (typeof file !== 'string') return text(400, file.reason);
  const entry = site.entry(file);
  if (entry === undefined) {
    const last = file.slice(file.lastIndexOf('/') + 1);
    if (site.entry(`${file}/index.html`) !== undefined) {
      return text(308, `the page is at ${last}/`, { Location: `${last}/` });
    }
    return text(404, `${site.domain} holds no ${file}`);
  }
  const bytes = site.bytes(entry.path);
  if (bytes === undefined) return text(404, `${site.domain} holds no ${file}`);
  const served = servedAs(entry.path, entry.type);
  if (served === null) return text(403, UNTYPED_REFUSAL); // albedo-answer.ts:47
  const name = entry.path.slice(entry.path.lastIndexOf('/') + 1);
  return {
    status: 200,
    headers: {
      ...SITE_BASE_HEADERS,
      'Content-Type': served.contentType,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'no-cache',
      ETag: `"${entry.sha256}"`,
      // The name passed the bundle path rule ([A-Za-z0-9._~-]), so it needs no quoting beyond this.
      ...(served.attachment ? { 'Content-Disposition': `attachment; filename="${name}"` } : {}),
    },
    body: bytes.slice(),
  };
}
