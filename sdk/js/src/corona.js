// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * Corona unpacked in any engine: a port of `unpackCorona` in `src/hostless/corona.ts`, the one-file form a
 * hostless site is published in (`sourceless-hostless-site-v1`).
 *
 * ```
 * MAGIC  "sourceless-hostless-site-v1\n"         28 bytes
 * LEN    4-byte big-endian length of INDEX (at most 1 MiB)
 * INDEX  canonical JSON {"files":[{"length":n,"path":"p","sha256":"hex","type":"mime"}, ...]}, sorted by path
 * BODY   the files' bytes in INDEX order; the bundle ends at the last byte of the last file
 * ```
 *
 * A bundle that unpacks here is one a packer could have written, byte for byte, and every file's bytes hash to
 * what its row says. **Unpacking is not rendering.** What a page then does with a file it took from here (and
 * that a bundle may carry scripts) is the page's to decide; the chain's own gateway serves scripts as plain text.
 */

import { canonicalStringify, sha256Hex } from './crypto.js';

export const CORONA_FORMAT = 'sourceless-hostless-site-v1';
const MAGIC = new TextEncoder().encode(`${CORONA_FORMAT}\n`);
const HEADER_BYTES = MAGIC.length + 4;
export const CORONA_MAX_FILES = 512;
export const CORONA_MAX_FILE_BYTES = 4 * 1024 * 1024;
export const CORONA_MAX_BUNDLE_BYTES = 16 * 1024 * 1024;
export const CORONA_MAX_INDEX_BYTES = 1024 * 1024;
export const CORONA_MAX_PATH_BYTES = 200;
const SEGMENT = /^[A-Za-z0-9._~-]+$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const FALLBACK = 'application/octet-stream';

/** The extension table of the spec, and nothing else. */
const TYPES = Object.freeze({
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8', json: 'application/json',
  xml: 'application/xml', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff',
  woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp3: 'audio/mpeg', ogg: 'audio/ogg',
  wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm', pdf: 'application/pdf',
});

/** A refusal to unpack, with the rule the bundle broke. */
export class CoronaRefusal extends Error {
  constructor(message) {
    super(message);
    this.name = 'CoronaRefusal';
  }
}

const refuse = (reason) => { throw new CoronaRefusal(reason); };
const utf8 = (text) => new TextEncoder().encode(text);
const mib = (bytes) => `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;

/** Byte order of two UTF-8 strings. */
function compareUtf8(left, right) {
  const a = utf8(left);
  const b = utf8(right);
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

/**
 * Why a path may not be in a bundle, or undefined when it may. The reason never repeats the path: a bundle is a
 * stranger's, and its paths are the stranger's words.
 */
export function coronaPathRefusal(path) {
  if (typeof path !== 'string') return 'a path is a string';
  const bytes = utf8(path).length;
  if (bytes < 1 || bytes > CORONA_MAX_PATH_BYTES) return `a path is 1 to ${CORONA_MAX_PATH_BYTES} bytes of UTF-8 and this one is ${bytes}`;
  if (path.includes('\u0000')) return 'the path holds a NUL';
  if (path.includes('\\')) return 'the path holds a backslash; segments are separated by "/"';
  for (const segment of path.split('/')) {
    if (segment === '') return 'the path has an empty segment';
    if (segment === '.' || segment === '..') return 'the path has a "." or ".." segment';
    if (!SEGMENT.test(segment)) return 'the path has a segment outside [A-Za-z0-9._~-]';
  }
  return undefined;
}

/** The type the index records for a path: the table's own rows, or octet-stream. */
export function coronaTypeFor(path) {
  const last = path.slice(path.lastIndexOf('/') + 1);
  const dot = last.lastIndexOf('.');
  const extension = dot < 0 ? '' : last.slice(dot + 1).toLowerCase();
  return Object.hasOwn(TYPES, extension) ? TYPES[extension] : FALLBACK;
}

function parseIndex(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return refuse('the bundle index is not JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length !== 1 || !Array.isArray(parsed.files)) {
    return refuse('the bundle index is an object holding only "files", an array');
  }
  return parsed.files.map((row, position) => {
    const keys = row !== null && typeof row === 'object' && !Array.isArray(row) ? Object.keys(row).sort() : [];
    if (keys.join(',') !== 'length,path,sha256,type') return refuse(`index row ${position} holds exactly length, path, sha256 and type`);
    const { length, path, sha256, type } = row;
    if (typeof path !== 'string') return refuse(`index row ${position} has no path`);
    if (!Number.isSafeInteger(length) || length < 0) return refuse(`index row ${position}: its length is not a whole number of bytes`);
    if (typeof sha256 !== 'string' || !SHA256_HEX.test(sha256)) return refuse(`index row ${position}: its sha256 is not 64 lowercase hex`);
    if (typeof type !== 'string') return refuse(`index row ${position}: it has no type`);
    return { length, path, sha256, type };
  });
}

function assertFileSet(rows) {
  if (rows.length > CORONA_MAX_FILES) refuse(`a bundle holds at most ${CORONA_MAX_FILES} files and this one has ${rows.length}`);
  for (const [position, row] of rows.entries()) {
    const refusal = coronaPathRefusal(row.path);
    if (refusal !== undefined) refuse(`index row ${position}: ${refusal}`);
    if (row.length > CORONA_MAX_FILE_BYTES) refuse(`index row ${position} is ${mib(row.length)} and a file in a bundle is at most 4 MiB`);
  }
}

function sameBytes(left, right) {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) if (left[i] !== right[i]) return false;
  return true;
}

/**
 * Unpacks a bundle and checks every rule of the spec, or throws {@link CoronaRefusal} with the first it breaks.
 * Returns `{ entries, bodyBytes, entry(path), bytes(path) }`; `bytes` is a view into the bundle.
 */
export async function unpackCorona(bundle) {
  if (!(bundle instanceof Uint8Array)) refuse('a bundle is bytes');
  if (bundle.length > CORONA_MAX_BUNDLE_BYTES) refuse(`the bundle is ${mib(bundle.length)} and a bundle is at most 16 MiB`);
  if (bundle.length < HEADER_BYTES || !sameBytes(bundle.subarray(0, MAGIC.length), MAGIC)) {
    refuse(`this is not a ${CORONA_FORMAT} bundle: it does not begin with the magic line`);
  }
  const indexLength = new DataView(bundle.buffer, bundle.byteOffset, bundle.byteLength).getUint32(MAGIC.length);
  if (indexLength > CORONA_MAX_INDEX_BYTES) refuse(`the index says it is ${mib(indexLength)} and is at most 1 MiB`);
  if (HEADER_BYTES + indexLength > bundle.length) refuse('the index runs past the end of the bundle');
  const indexBytes = bundle.subarray(HEADER_BYTES, HEADER_BYTES + indexLength);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(indexBytes);
  } catch {
    return refuse('the bundle index is not UTF-8');
  }
  const entries = parseIndex(text);
  if (!sameBytes(utf8(canonicalStringify({ files: entries })), indexBytes)) {
    refuse('the bundle index is not in canonical form (keys sorted, no spaces): a packer would not have written it');
  }
  assertFileSet(entries);
  for (let i = 1; i < entries.length; i += 1) {
    if (compareUtf8(entries[i - 1].path, entries[i].path) >= 0) {
      refuse(`the index is sorted by path, with no path twice, and row ${i} does not follow row ${i - 1}`);
    }
  }
  for (const [position, entry] of entries.entries()) {
    if (entry.type !== coronaTypeFor(entry.path)) refuse(`index row ${position}: its type is not the one the table gives its extension`);
  }
  const bodyBytes = entries.reduce((sum, entry) => sum + entry.length, 0);
  const end = HEADER_BYTES + indexLength + bodyBytes;
  if (end > bundle.length) refuse('the bundle is shorter than its index says');
  if (end < bundle.length) refuse(`a bundle ends exactly at the last file, and this one has ${bundle.length - end} byte(s) after it`);
  const offsets = new Map();
  let cursor = HEADER_BYTES + indexLength;
  for (const [position, entry] of entries.entries()) {
    if (await sha256Hex(bundle.subarray(cursor, cursor + entry.length)) !== entry.sha256) {
      refuse(`index row ${position}: its bytes do not hash to the sha256 the index records`);
    }
    offsets.set(entry.path, { entry, start: cursor });
    cursor += entry.length;
  }
  return {
    entries: Object.freeze(entries.map((entry) => Object.freeze({ ...entry }))),
    bodyBytes,
    entry: (path) => offsets.get(path)?.entry,
    bytes: (path) => {
      const held = offsets.get(path);
      return held === undefined ? undefined : bundle.subarray(held.start, held.start + held.entry.length);
    },
  };
}
