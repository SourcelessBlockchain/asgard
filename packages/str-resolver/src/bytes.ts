// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * Bytes, hex, base64 and SHA-256 over WebCrypto. Nothing here touches Node's `Buffer`, so the same
 * code runs in Node, in Electron's main process and in a browser.
 */

const HEX_TABLE: readonly string[] = Array.from({ length: 256 }, (_, n) => n.toString(16).padStart(2, '0'));

export const utf8Encode = (text: string): Uint8Array => new TextEncoder().encode(text);

export function toHex(bytes: Uint8Array): string {
  const parts = new Array<string>(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) parts[i] = HEX_TABLE[bytes[i]!]!;
  return parts.join('');
}

/** Lowercase or uppercase hex of even length to bytes; throws on anything else. */
export function fromHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) throw new Error('not hex');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Strict base64 (standard alphabet, padded) to bytes. The caller has already checked the alphabet. */
export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** A standalone ArrayBuffer copy, which is what WebCrypto's typings accept. */
export function arrayBufferOf(bytes: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
}

export function subtle(): SubtleCrypto {
  const provider = globalThis.crypto;
  if (provider?.subtle === undefined) throw new Error('this environment has no Web Crypto');
  return provider.subtle;
}

export async function sha256Bytes(input: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await subtle().digest('SHA-256', arrayBufferOf(input)));
}

/**
 * Lowercase hex SHA-256 of a UTF-8 string or of bytes. The string form is
 * `src/core/canonical.ts:29` `sha256Hex(input: string)` (Node hashes a string as UTF-8).
 */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  return toHex(await sha256Bytes(typeof input === 'string' ? utf8Encode(input) : input));
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/** Byte order of two UTF-8 strings: `corona.ts:130` `compareUtf8`. */
export function compareUtf8(left: string, right: string): number {
  const a = utf8Encode(left);
  const b = utf8Encode(right);
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    if (a[i] !== b[i]) return a[i]! - b[i]!;
  }
  return a.length - b.length;
}
