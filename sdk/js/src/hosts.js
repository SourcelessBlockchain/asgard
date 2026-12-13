// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * Hosts, as `verifiedFetch` counts and guards them.
 *
 * **One host is one witness.** Two chain doors are two only when their hosts differ, so a host is compared with
 * its case folded and a trailing dot dropped, and without its scheme or port: `https://door.example` and
 * `http://DOOR.example.:8443` are one door. An IP literal is its own host, in the form the URL parser writes
 * it. Whether two different hosts are run by different people is the caller's choice, and nothing here can see it.
 *
 * **Private, loopback and link-local** are judged from the address as written, never from DNS: a browser cannot
 * see what a name resolves to, so a public name pointed at a private address is not caught here. That is why
 * the guard is a guard for URLs a caller chose, not a filter for URLs a stranger typed.
 */

/** A URL's host as one witness: lower case, no trailing dot, no scheme, no port. */
export function normalHost(raw) {
  const { hostname } = new URL(raw);
  return hostname.toLowerCase().replace(/\.+$/, '');
}

/** IPv4 ranges that are not somebody else's machine on the open network: [first octets, prefix length]. */
const PRIVATE_V4 = [
  [[0, 0, 0, 0], 8], [[10, 0, 0, 0], 8], [[100, 64, 0, 0], 10], [[127, 0, 0, 0], 8],
  [[169, 254, 0, 0], 16], [[172, 16, 0, 0], 12], [[192, 168, 0, 0], 16],
];

function v4Private(octets) {
  const value = ((octets[0] << 24) >>> 0) + (octets[1] << 16) + (octets[2] << 8) + octets[3];
  return PRIVATE_V4.some(([base, bits]) => {
    const start = ((base[0] << 24) >>> 0) + (base[1] << 16) + (base[2] << 8) + base[3];
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return ((value & mask) >>> 0) === ((start & mask) >>> 0);
  });
}

function v4Of(text) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (match === null) return null;
  const octets = match.slice(1).map(Number);
  return octets.every((octet) => octet <= 255) ? octets : null;
}

/**
 * Eight 16-bit groups of an IPv6 literal as the URL parser writes it (hex groups, `::` at most once), or null.
 * The parser never writes a dotted IPv4 tail, so none is read.
 */
function v6Groups(text) {
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const part = (half) => (half === '' ? [] : half.split(':'));
  const head = part(halves[0]);
  const rest = halves.length === 2 ? part(halves[1]) : [];
  if ([...head, ...rest].some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  const given = head.length + rest.length;
  if (halves.length === 1 ? given !== 8 : given > 7) return null;
  return [...head, ...Array(8 - given).fill('0'), ...rest].map((group) => parseInt(group, 16));
}

/** Whether a host, as a URL writes it, is a private, loopback, link-local or unspecified address, or localhost. */
export function isPrivateHost(hostname) {
  const host = String(hostname).toLowerCase().replace(/\.+$/, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  const v4 = v4Of(host);
  if (v4 !== null) return v4Private(v4);
  if (!host.startsWith('[') || !host.endsWith(']')) return false;
  const groups = v6Groups(host.slice(1, -1));
  // Not a literal the parser writes: refused rather than guessed at.
  if (groups === null) return true;
  if (groups.slice(0, 7).every((group) => group === 0) && (groups[7] === 0 || groups[7] === 1)) return true;
  if ((groups[0] & 0xfe00) === 0xfc00 || (groups[0] & 0xffc0) === 0xfe80) return true;
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return v4Private([groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff]);
  }
  return false;
}
