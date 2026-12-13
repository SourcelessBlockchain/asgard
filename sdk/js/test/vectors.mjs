// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The conformance vectors, loaded once, and the one convention needed to read them.
 *
 * Shared rather than copied into each test file, because the `{"$big": "…"}` decoder is the thing
 * every test here depends on being right and two copies of it would be one copy and one bug.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as crypto from '../src/crypto.js';

/** `sdk/js/test` -> `sdk/js` -> `sdk` -> repository root. */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const VECTORS = JSON.parse(
  readFileSync(path.join(ROOT, 'spec', 'conformance-vectors.json'), 'utf8'),
);

/**
 * Turns the vectors' `{"$big": "…"}` marker into a `bigint`.
 *
 * The marker exists because JavaScript has two integer types and most languages have one, and the
 * difference is visible in the signed bytes: `canonicalStringify` renders a bigint as a decimal
 * STRING and a number as a number. A vector that wrote a bigint as a bare JSON number would be
 * ambiguous exactly where being wrong is silent.
 *
 * It matters as much in this direction as in the other: `JSON.parse` gives back a `number`, so a
 * test that fed the raw vector straight into the signer would be testing the wrong branch of the
 * encoder and passing.
 */
export function decode(value) {
  if (Array.isArray(value)) return value.map(decode);
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === '$big') return BigInt(value.$big);
    return Object.fromEntries(keys.map((key) => [key, decode(value[key])]));
  }
  return value;
}

/**
 * A vector's keypair, rebuilt from its private key rather than read out of the file.
 *
 * Deliberately re-derived: if the address in the vector and the address this SDK derives from the
 * same private key ever differ, that is the silent failure the whole file exists to catch, and it
 * should be caught HERE rather than in the one test that happens to compare addresses.
 */
export async function keypair(entry) {
  const keys = await crypto.keypairFromPrivate(entry.privateKeyHex);
  if (keys.publicKeyHex !== entry.publicKeyHex) throw new Error('public key derivation moved');
  if (keys.address !== entry.address) throw new Error('address derivation moved');
  return keys;
}
