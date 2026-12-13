// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { isValidAddress } from '@sourceless/sdk/crypto';
import { sha256AsciiHex } from './sha256.js';

/** `zk13str_<40 lowercase hex>_<4 lowercase hex>`, exactly as the chain writes it. */
const ADDRESS = /^zk13str_([0-9a-f]{40})_([0-9a-f]{4})$/;

/**
 * Whether `s` is an Asgard address: shape AND checksum.
 *
 * The checksum is the first 4 hex of `sha256("zk13str-checksum:" + body)`, the rule
 * `@sourceless/sdk`'s `isValidAddress` and the chain apply. Synchronous because the interface
 * is (`if (isAddress(x))` must never be a truthy promise); {@link isAddressAsync} gives the same
 * answer through the SDK's WebCrypto path, and the tests hold the two to each other.
 *
 * Case is not folded: the chain refuses an upper-case address, so this does too.
 */
export function isAddress(s: string): boolean {
  if (typeof s !== 'string') return false;
  const match = ADDRESS.exec(s);
  if (match === null) return false;
  const [, body, checksum] = match;
  return sha256AsciiHex(`zk13str-checksum:${body!}`).slice(0, 4) === checksum;
}

/** The same check, through `@sourceless/sdk` (WebCrypto). */
export async function isAddressAsync(s: string): Promise<boolean> {
  if (typeof s !== 'string') return false;
  return isValidAddress(s);
}
