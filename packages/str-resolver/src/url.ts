// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { strIdentifierProblem } from '@str4tus/asgard-client';
import { normalizeStrDomain } from '@sourceless/sdk/records';

import { coronaPathRefusal } from './corona.js';
import { refusal, type StrRefusal } from './types.js';

/**
 * `str://<identifier>/a/b` (the domain is `STR.<identifier>`) and `STR.name/a/b`, parsed and held
 * to the same path rules Albedo applies (strblkv1 `src/hostless/albedo-guard.ts`, build a3288e7f).
 */

export const MAX_URL_LENGTH = 2_048; // albedo-guard.ts:21 ALBEDO_MAX_URL_LENGTH

/** An STR.name in the chain's form ('str.LIAM' -> 'STR.liam'), or null. records.js:65 / str-domain.ts:124 */
export function normaliseDomain(input: string): string | null {
  try {
    return normalizeStrDomain(input);
  } catch {
    return null;
  }
}

/** One percent-encoded segment, decoded, or why not. albedo-guard.ts:110-122 */
function decodeSegment(raw: string): string | { reason: string } {
  if (/%(?![0-9A-Fa-f]{2})/.test(raw)) return { reason: `${JSON.stringify(raw)} holds a "%" that is not an escape` };
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return { reason: `${JSON.stringify(raw)} does not decode as UTF-8` };
  }
  if (decoded.includes('/')) return { reason: `${JSON.stringify(raw)} encodes a "/" inside a segment` };
  if (decoded.includes('\\')) return { reason: `${JSON.stringify(raw)} encodes a backslash` };
  if (decoded.includes('\u0000')) return { reason: `${JSON.stringify(raw)} encodes a NUL` };
  return decoded;
}

/**
 * The bundle file a site path names, or why it names none. albedo-guard.ts:128-141, with the
 * leading '/' optional: '' and '/' are 'index.html', a trailing '/' names '<dir>/index.html', and
 * '.', '..', empty segments, backslashes and NULs are refused by the bundle's own path rule.
 */
export function sitePath(urlPath: string): string | { reason: string } {
  const pathOnly = urlPath.split('?')[0]!.split('#')[0]!;
  const trimmed = pathOnly.startsWith('/') ? pathOnly.slice(1) : pathOnly;
  if (trimmed === '') return 'index.html';
  const rawSegments = trimmed.split('/');
  const trailing = rawSegments[rawSegments.length - 1] === '';
  const body = trailing ? rawSegments.slice(0, -1) : rawSegments;
  const decoded: string[] = [];
  for (const raw of body) {
    const one = decodeSegment(raw);
    if (typeof one !== 'string') return one;
    decoded.push(one);
  }
  const joined = [...decoded, ...(trailing ? ['index.html'] : [])].join('/');
  const refused = coronaPathRefusal(joined);
  return refused === undefined ? joined : { reason: refused };
}

/**
 * Parses `str://<identifier>/path` or `STR.name/path`. The domain comes back in the chain's form,
 * the path as a URL path that begins with '/' and has passed the site path rule (a trailing '/' kept).
 *
 * The address carries the identifier only (the owner's ruling, 2026-11-19): `str://liam/docs` is
 * STR.liam, `str://wallet.xplstr.org` is STR.wallet.xplstr.org. The identifier is taken as it
 * stands, so `str://STR.liam` is the identifier "STR.liam" and the domain STR.STR.liam: names may
 * contain dots, and rewriting it would make such a name unreachable.
 */
export function parseStrUrl(url: string): { ok: true; domain: string; path: string } | StrRefusal {
  if (typeof url !== 'string') return refusal(400, 'a str:// address is a string');
  const text = url.trim();
  if (text === '') return refusal(400, 'an empty address names no site');
  if (text.length > MAX_URL_LENGTH) return refusal(400, `an address is at most ${MAX_URL_LENGTH} characters`);
  let rest: string;
  const addressed = /^str:\/\//i.test(text);
  if (addressed) rest = text.slice('str://'.length);
  else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return refusal(400, 'only str:// addresses name a hostless site');
  else rest = text;

  const cut = rest.search(/[/?#]/);
  const authority = cut < 0 ? rest : rest.slice(0, cut);
  const after = cut < 0 ? '' : rest.slice(cut);
  if (authority.includes('@') || authority.includes(':')) {
    return refusal(400, 'an STR.name address carries no user, password or port');
  }
  // Fail closed on an address a browser would have rewritten (str://1337 is read as 0.0.5.57), and
  // on one that is already such a rewrite: no site is ever served for a network-address host.
  if (addressed && authority !== '') {
    // The identifier is the host exactly as it stands: nothing is stripped from it.
    const problem = strIdentifierProblem(authority);
    if (problem !== null) return refusal(400, problem);
  }
  const domain = addressed ? (authority === '' ? null : normaliseDomain(`STR.${authority}`)) : normaliseDomain(authority);
  if (domain === null) {
    return addressed
      ? refusal(400, `${JSON.stringify(authority.slice(0, 80))} is not an STR.name identifier (1 to 64 of A-Z a-z 0-9 . _ -)`)
      : refusal(400, `${JSON.stringify(authority.slice(0, 80))} is not an STR.name (STR. and 1 to 64 of A-Z a-z 0-9 . _ -)`);
  }

  const pathOnly = after.split('?')[0]!.split('#')[0]!;
  const path = pathOnly === '' ? '/' : pathOnly;
  const file = sitePath(path);
  if (typeof file !== 'string') return refusal(400, file.reason);
  // Re-spelled from the decoded, validated segments: the path rule admits only [A-Za-z0-9._~-],
  // so the result needs no escaping and decodes to itself.
  const trailing = path.endsWith('/');
  const segments = file === 'index.html' && path === '/' ? [] : file.split('/');
  if (trailing && segments.length > 0) segments.pop();
  return { ok: true, domain, path: `/${segments.join('/')}${trailing && segments.length > 0 ? '/' : ''}` };
}
