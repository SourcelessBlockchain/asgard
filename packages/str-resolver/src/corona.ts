// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { canonicalStringify } from '@sourceless/sdk/crypto';

import { bytesEqual, compareUtf8, sha256Hex, utf8Encode } from './bytes.js';

/**
 * Unpacking a `sourceless-hostless-site-v1` bundle, ported from strblkv1 `src/hostless/corona.ts`
 * (build a3288e7f) with WebCrypto in place of `node:crypto`. The format is frozen in strblkv1
 * `docs/HOSTLESS_SITE_BUNDLE.md`; every rule below cites the line it was ported from.
 *
 * Only unpack is ported: this package reads sites, it never writes one.
 */

export const CORONA_FORMAT = 'sourceless-hostless-site-v1'; // corona.ts:48
export const CORONA_MAGIC = `${CORONA_FORMAT}\n`; // corona.ts:50
const MAGIC_BYTES = utf8Encode(CORONA_MAGIC); // corona.ts:51 (28 bytes)
export const CORONA_MAX_FILES = 512; // corona.ts:52
export const CORONA_MAX_FILE_BYTES = 4 * 1024 * 1024; // corona.ts:53
export const CORONA_MAX_BUNDLE_BYTES = 16 * 1024 * 1024; // corona.ts:54
export const CORONA_MAX_INDEX_BYTES = 1024 * 1024; // corona.ts:55
export const CORONA_MAX_PATH_BYTES = 200; // corona.ts:56

/** The extension table of the spec, and nothing else. corona.ts:59-85 */
export const CORONA_TYPES: Readonly<Record<string, string>> = Object.freeze({
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  json: 'application/json',
  xml: 'application/xml',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm',
  pdf: 'application/pdf',
});

export const CORONA_FALLBACK_TYPE = 'application/octet-stream'; // corona.ts:87
const SEGMENT = /^[A-Za-z0-9._~-]+$/; // corona.ts:90
const SHA256_HEX = /^[0-9a-f]{64}$/; // corona.ts:91
const HEADER_BYTES = MAGIC_BYTES.length + 4; // corona.ts:92

/** One row of the index, exactly as the bundle carries it. corona.ts:101-106 */
export interface CoronaEntry {
  readonly length: number;
  readonly path: string;
  readonly sha256: string;
  readonly type: string;
}

/** A bundle that unpacked: its index, and each file's bytes by path. corona.ts:109-116 */
export interface CoronaSite {
  readonly entries: readonly CoronaEntry[];
  readonly bodyBytes: number;
  entry(path: string): CoronaEntry | undefined;
  bytes(path: string): Uint8Array | undefined;
}

/** A refusal of unpack, with the reason in words. corona.ts:119 */
export class CoronaRefusal extends Error {}

const refuse = (reason: string): never => { throw new CoronaRefusal(reason); };

function byteLength(text: string): number {
  return utf8Encode(text).length;
}

/** Why a path may not be in a bundle, or undefined when it may. corona.ts:135-151 */
export function coronaPathRefusal(path: unknown): string | undefined {
  if (typeof path !== 'string') return 'a path is a string';
  const bytes = byteLength(path);
  if (bytes < 1 || bytes > CORONA_MAX_PATH_BYTES) {
    return `a path is 1 to ${CORONA_MAX_PATH_BYTES} bytes of UTF-8 and ${JSON.stringify(path.slice(0, 40))} is ${bytes}`;
  }
  if (path.includes('\u0000')) return `the path ${JSON.stringify(path)} holds a NUL`;
  if (path.includes('\\')) return `the path ${JSON.stringify(path)} holds a backslash; segments are separated by "/"`;
  for (const segment of path.split('/')) {
    if (segment === '') return `the path ${JSON.stringify(path)} has an empty segment (a leading, doubled or trailing "/")`;
    if (segment === '.' || segment === '..') return `the path ${JSON.stringify(path)} has a "." or ".." segment`;
    if (!SEGMENT.test(segment)) {
      return `the path ${JSON.stringify(path)} has a segment outside [A-Za-z0-9._~-]: ${JSON.stringify(segment)}`;
    }
  }
  return undefined;
}

/** The lower-cased extension of a path's last segment, or '' when it has none. corona.ts:154-158 */
export function extensionOf(path: string): string {
  const last = path.slice(path.lastIndexOf('/') + 1);
  const dot = last.lastIndexOf('.');
  return dot < 0 ? '' : last.slice(dot + 1).toLowerCase();
}

/** The type the index records for a path; the table's OWN rows only. corona.ts:169-172 */
export function coronaTypeFor(path: string): string {
  const extension = extensionOf(path);
  return Object.hasOwn(CORONA_TYPES, extension) ? CORONA_TYPES[extension]! : CORONA_FALLBACK_TYPE;
}

function mib(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

/** Every path lawful, every file within the limits. corona.ts:195-204 */
function assertFileSet(rows: ReadonlyArray<{ path: string; length: number }>): void {
  if (rows.length > CORONA_MAX_FILES) refuse(`a bundle holds at most ${CORONA_MAX_FILES} files and this one has ${rows.length}`);
  for (const row of rows) {
    const refusal = coronaPathRefusal(row.path);
    if (refusal !== undefined) refuse(refusal);
    if (row.length > CORONA_MAX_FILE_BYTES) {
      refuse(`${row.path} is ${mib(row.length)} and a file in a bundle is at most 4 MiB`);
    }
  }
}

/** The index JSON, checked for shape row by row. corona.ts:235-260 */
function parseIndex(text: string): CoronaEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return refuse('the bundle index is not JSON');
  }
  const root = parsed as { files?: unknown } | null;
  if (root === null || typeof root !== 'object' || Array.isArray(root)
    || Object.keys(root).length !== 1 || !Array.isArray(root.files)) {
    return refuse('the bundle index is an object holding only "files", an array');
  }
  return (root.files as unknown[]).map((row, position) => {
    const entry = row as Record<string, unknown> | null;
    const keys = entry !== null && typeof entry === 'object' && !Array.isArray(entry) ? Object.keys(entry).sort() : [];
    if (keys.join(',') !== 'length,path,sha256,type') {
      return refuse(`index row ${position} holds exactly length, path, sha256 and type`);
    }
    const { length, path, sha256, type } = entry as Record<string, unknown>;
    if (typeof path !== 'string') return refuse(`index row ${position} has no path`);
    if (!Number.isSafeInteger(length) || (length as number) < 0) return refuse(`${path}: its length is not a whole number of bytes`);
    if (typeof sha256 !== 'string' || !SHA256_HEX.test(sha256)) return refuse(`${path}: its sha256 is not 64 lowercase hex`);
    if (typeof type !== 'string') return refuse(`${path}: it has no type`);
    return { length: length as number, path, sha256, type };
  });
}

/**
 * Unpacks a bundle and checks every rule of the spec, or refuses with the first one it breaks.
 * corona.ts:263-314. `maxBundleBytes` may only lower the 16 MiB ceiling.
 */
export async function unpackCorona(bundle: Uint8Array, maxBundleBytes = CORONA_MAX_BUNDLE_BYTES): Promise<CoronaSite> {
  const ceiling = Math.min(maxBundleBytes, CORONA_MAX_BUNDLE_BYTES);
  // corona.ts:264
  if (bundle.length > ceiling) refuse(`the bundle is ${mib(bundle.length)} and a bundle is at most ${mib(ceiling)}`);
  // corona.ts:265-267
  if (bundle.length < HEADER_BYTES || !bytesEqual(bundle.subarray(0, MAGIC_BYTES.length), MAGIC_BYTES)) {
    refuse(`this is not a ${CORONA_FORMAT} bundle: it does not begin with the magic line`);
  }
  // corona.ts:268 (unsigned big-endian)
  const indexLength = new DataView(bundle.buffer, bundle.byteOffset, bundle.byteLength).getUint32(MAGIC_BYTES.length, false);
  if (indexLength > CORONA_MAX_INDEX_BYTES) refuse(`the index says it is ${mib(indexLength)} and is at most 1 MiB`); // :269
  if (HEADER_BYTES + indexLength > bundle.length) refuse('the index runs past the end of the bundle'); // :270
  const indexBytes = bundle.subarray(HEADER_BYTES, HEADER_BYTES + indexLength);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(indexBytes); // :274
  } catch {
    return refuse('the bundle index is not UTF-8');
  }
  // A BOM would be stripped by TextDecoder and the re-serialisation below would then not match;
  // that is exactly the refusal Node gives too, so nothing extra is needed for it.
  const entries = parseIndex(text);
  // corona.ts:279-281 — re-serialise and compare the bytes.
  if (!bytesEqual(utf8Encode(canonicalStringify({ files: entries })), indexBytes)) {
    refuse('the bundle index is not in canonical form (keys sorted, no spaces): a packer would not have written it');
  }
  assertFileSet(entries); // :282
  for (let i = 1; i < entries.length; i += 1) { // :283-287
    if (compareUtf8(entries[i - 1]!.path, entries[i]!.path) >= 0) {
      refuse(`the index is sorted by path, with no path twice, and ${entries[i]!.path} follows ${entries[i - 1]!.path}`);
    }
  }
  for (const entry of entries) { // :288-291
    const expected = coronaTypeFor(entry.path);
    if (entry.type !== expected) refuse(`${entry.path}: its type ${JSON.stringify(entry.type)} is not what the table gives ${expected}`);
  }
  const bodyBytes = entries.reduce((sum, entry) => sum + entry.length, 0); // :292
  const end = HEADER_BYTES + indexLength + bodyBytes;
  if (end > bundle.length) refuse('the bundle is shorter than its index says'); // :294
  if (end < bundle.length) refuse(`a bundle ends exactly at the last file, and this one has ${bundle.length - end} byte(s) after it`); // :295

  const offsets = new Map<string, { entry: CoronaEntry; start: number }>();
  let cursor = HEADER_BYTES + indexLength;
  for (const entry of entries) { // :299-304
    const bytes = bundle.subarray(cursor, cursor + entry.length);
    if (await sha256Hex(bytes) !== entry.sha256) refuse(`${entry.path}: its bytes do not hash to the sha256 the index records`);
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
