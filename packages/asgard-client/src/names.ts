// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The chain's name rule (strblkv1 `src/identity/str-domain.ts`, `normalizeStrDomain`):
 * `STR.<identifier>`, the identifier 1 to 64 of `[A-Za-z0-9._-]`, the prefix case-insensitive.
 */
const IDENTIFIER = /^[A-Za-z0-9._-]{1,64}$/;
const SCHEME = /^str:\/\//i;
const PREFIX = /^str\./i;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * Why an identifier has no str:// address, or `null` when it has one (security review, 2026-11-19).
 * The identifier is taken exactly as given: it is the host of an address, never a domain spelling,
 * so nothing is stripped from it (`str.` is an identifier like any other, the domain STR.str.).
 *
 * `str` is a standard scheme, so a browser rewrites a host that reads as a number into dotted IPv4
 * before anything sees it (`str://1337/` becomes `str://0.0.5.57/`), and refuses one whose last
 * part is a number (`str://liam.1/`). STR.1337 would then open the site of STR.0.0.5.57, which
 * anyone can register. So an identifier has an address only when a URL parser keeps it exactly as
 * it is, and a dotted-quad identifier has none either: it is what such a rewrite produces. The name
 * itself stays valid on the chain; only its address is refused.
 *
 * The same rule, with the same words, is in apps/web (lib/sites.ts) and apps/desktop
 * (src/chrome/str-address.ts); a parity test holds all of them together.
 */
export function strIdentifierProblem(identifier: string): string | null {
  const id = typeof identifier === 'string' ? identifier : '';
  if (!IDENTIFIER.test(id)) return `STR.${id.slice(0, 80)} is not an STR.name: an identifier is 1 to 64 of A-Z a-z 0-9 . _ -`;
  let host = '';
  try {
    host = new URL(`http://${id}/`).hostname;
  } catch {
    host = '';
  }
  if (host === id.toLowerCase() && !IPV4.test(host)) return null;
  return `STR.${id} has no str:// address: browsers read a name that is all numbers, or that ends in a number part, as a network address. It cannot be opened in STR4TUS yet.`;
}

/**
 * The identifier an input names: the host of an address (`str://x/path`, exactly as it stands), or
 * a typed domain spelling with its prefix dropped (`STR.x/path`, no scheme). Anything else is
 * taken as a bare identifier.
 */
export function strIdentifierOf(input: string): string {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (SCHEME.test(raw)) return raw.slice('str://'.length).split(/[/?#]/)[0] ?? '';
  const head = raw.split(/[/?#]/)[0] ?? '';
  return PREFIX.test(head) ? head.slice('STR.'.length) : head;
}

/** Why an address (`str://x`) or a domain (`STR.x`) has no str:// address, or `null`. See {@link strIdentifierProblem}. */
export function strAddressProblem(input: string): string | null {
  return strIdentifierProblem(strIdentifierOf(input));
}

/**
 * An STR.name in the form the chain is asked with, or `null` when it is not one.
 *
 * Two spellings name a site (the owner's ruling, 2026-11-19):
 *   - the address, `str://<identifier>/path`: the domain is `STR.` + the identifier, taken as it
 *     stands. `str://liam/docs` is STR.liam. The identifier keeps its own dots, so
 *     `str://wallet.xplstr.org` is STR.wallet.xplstr.org, and `str://STR.liam` is the identifier
 *     "STR.liam", which is the domain STR.STR.liam: names may contain dots, so a silent rewrite
 *     would make valid names unreachable;
 *   - the domain as it is written, `STR.liam`, `str.liam` or `STR.liam/any/path` (no scheme).
 * A bare `liam` is neither, and is refused.
 *
 * The prefix comes back as `STR.`; the identifier's case is kept, because the chain folds it and
 * `findDomain` answers with the folded form, which is the one to display.
 *
 * Refuses the deprecated `<name>.str` form (`liam.str`), whitespace, an empty or over-long
 * identifier, and any character outside `[A-Za-z0-9._-]` — a port, a user, a percent escape or a
 * non-ASCII look-alike included. Never throws.
 */
export function normaliseStrName(s: string): string | null {
  if (typeof s !== 'string') return null;
  let rest = s.trim();
  if (rest === '' || rest.length > 4096) return null;
  const addressed = SCHEME.test(rest);
  if (addressed) rest = rest.slice('str://'.length);
  const end = rest.search(/[/?#]/);
  const head = end === -1 ? rest : rest.slice(0, end);
  // An address a browser would rewrite names no site: fail closed rather than read the wrong name.
  if (addressed) return strIdentifierProblem(head) === null ? `STR.${head}` : null;
  if (!PREFIX.test(head)) return null;
  const identifier = head.slice('STR.'.length);
  if (!IDENTIFIER.test(identifier)) return null;
  return `STR.${identifier}`;
}

/**
 * The address of a site: `STR.liam` -> `str://liam/`, `str.wallet.xplstr.org` -> `str://wallet.xplstr.org/`.
 * `null` for a name that has no address (see {@link strAddressProblem}).
 */
export function strAddress(name: string, path = '/'): string | null {
  const domain = normaliseStrName(name);
  if (domain === null || strIdentifierProblem(domain.slice('STR.'.length)) !== null) return null;
  const tail = path === '' ? '/' : path.startsWith('/') ? path : `/${path}`;
  return `str://${domain.slice('STR.'.length)}${tail}`;
}
