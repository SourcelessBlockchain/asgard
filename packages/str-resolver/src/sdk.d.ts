// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

// Types for the parts of the pinned SDK (sdk/js, plain JS, no declarations) that this
// package calls. Signatures copied from sdk/js/src/crypto.js and records.js.

declare module '@sourceless/sdk/crypto' {
  /** crypto.js:633 — `src/core/canonical.ts`'s encoder: keys in byte order, no spaces. */
  export function canonicalStringify(value: unknown): string;
  /** crypto.js:174 — `zk13str_<40 hex>_<4 hex>` from a raw 32-byte Ed25519 public key. */
  export function deriveAddress(publicKeyHex: string): Promise<string>;
  /** crypto.js:159 — lowercase hex sha256 of a UTF-8 string or of bytes. */
  export function sha256Hex(input: string | Uint8Array): Promise<string>;
}

declare module '@sourceless/sdk/records' {
  /** records.js:65 — `normalizeStrDomain` of `src/identity/str-domain.ts`; throws on a bad name. */
  export function normalizeStrDomain(input: string): string;
}
