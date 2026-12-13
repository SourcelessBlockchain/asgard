// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { canonicalStringify, deriveAddress } from '@sourceless/sdk/crypto';

import { arrayBufferOf, sha256Hex, subtle, toHex, utf8Encode } from './bytes.js';

/**
 * The two pieces of Oort (strblkv1 `src/hostless/oort.ts`, build a3288e7f) a reader needs: the
 * site's space id, and a signed `read` access request, which `spaceManifest` and `spaceChunk`
 * require even for a public, free space (`src/cli/space-door.ts:407-424`, `asReader`).
 */

const SPACE_ID_DOMAIN = 'sourceless-oort-space-id-v1'; // oort.ts:166
export const OORT_ACCESS_DOMAIN = 'sourceless-oort-access-v1'; // oort.ts:1174

/** spaceIdFor(creator, name, salt): oort.ts:195-197. A site is spaceIdFor(holder, 'site', ''). */
export async function spaceIdFor(creator: string, name: string, salt = ''): Promise<string> {
  return (await sha256Hex(`${SPACE_ID_DOMAIN}:${creator}:${name}:${salt}`)).slice(0, 40);
}

/** The draft of a read request, before its authorization. oort.ts:1218-1235 */
export interface OortAccessDraft {
  spaceId: string;
  purpose: 'read';
  reader: { kind: 'address'; id: string };
  issuedAtMs: number;
  nonceHex: string;
}

export interface OortAccessRequest extends OortAccessDraft {
  authorization: { publicKeyHex: string; signatureHex: string };
}

/** The bytes a request signs over. oort.ts:1257-1264 */
export function oortAccessPayload(draft: OortAccessDraft, chainBinding: string): string {
  const unsigned: Record<string, unknown> = { ...draft };
  delete unsigned.authorization;
  return canonicalStringify({ domain: OORT_ACCESS_DOMAIN, chainBinding, ...unsigned });
}

/**
 * A throwaway reader for one site load.
 *
 * Albedo does the same with `generateAccountKeypair()` (albedo.ts:224 makes it, albedo-fetch.ts:65-71
 * signs with it). Here the private key is a NON-EXTRACTABLE WebCrypto key: its bytes are never
 * visible to this code, it is never stored, it owns no funds and no name, and it is dropped when
 * the load ends. It only proves to the holder that a request is fresh and signed, which the door
 * requires of every reader; a public, free space admits any address (`mayRead`).
 */
export interface EphemeralReader {
  readonly address: string;
  sign(draft: Omit<OortAccessDraft, 'reader'>, chainBinding: string): Promise<OortAccessRequest>;
}

export async function ephemeralReader(): Promise<EphemeralReader> {
  const pair = await subtle().generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']) as CryptoKeyPair;
  const publicKeyHex = toHex(new Uint8Array(await subtle().exportKey('raw', pair.publicKey)));
  const address = await deriveAddress(publicKeyHex);
  return {
    address,
    async sign(partial, chainBinding) {
      const draft: OortAccessDraft = { ...partial, reader: { kind: 'address', id: address } };
      const payload = utf8Encode(oortAccessPayload(draft, chainBinding));
      // signing.ts:466-469: Ed25519 over the UTF-8 bytes of the payload, hex.
      const signature = new Uint8Array(await subtle().sign('Ed25519', pair.privateKey, arrayBufferOf(payload)));
      return { ...draft, authorization: { publicKeyHex, signatureHex: toHex(signature) } };
    },
  };
}

/** 16 random bytes of hex, as albedo-fetch.ts:70 `randomBytes(16).toString('hex')`. */
export function nonceHex(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return toHex(bytes);
}
