// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { ACCRETION_CHUNK_BYTES, ACCRETION_MAX_CHUNKS, type AccretionManifest, type SealedChunk } from './accretion.js';
import { fromBase64, toHex } from './bytes.js';

/**
 * The wire shapes a holder answers `spaceManifest` and `spaceChunk` with, decoded or refused.
 * Ported from strblkv1 `src/network/roche.ts` (build a3288e7f). Total: never throws.
 */

export const ROCHE_CHUNK_B64_CHARS = Math.ceil(ACCRETION_CHUNK_BYTES / 3) * 4; // roche.ts:136
export const ROCHE_MAX_MANIFEST_CHUNKS = 1_024; // roche.ts:208
const SPACE_ID = /^[0-9a-f]{40}$/; // roche.ts:427
const SHA256_HEX = /^[0-9a-f]{64}$/; // roche.ts:428
const IV_HEX = /^[0-9a-f]{24}$/; // roche.ts:429
const TAG_HEX = /^[0-9a-f]{32}$/; // roche.ts:430
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/; // roche.ts:432
const MAX_PROOF_LENGTH = 16; // roche.ts:440

const isIndex = (value: unknown, ceiling: number): value is number => // roche.ts:933-934
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value < ceiling;

/** A chunk off the wire, or null. roche.ts:955-984 */
export function decodeWireChunk(value: unknown): SealedChunk | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.suite !== 'string' || raw.suite.length > 64) return null;
  if (typeof raw.spaceId !== 'string' || !SPACE_ID.test(raw.spaceId)) return null;
  if (!isIndex(raw.epoch, Number.MAX_SAFE_INTEGER)) return null;
  if (!isIndex(raw.chunkCount, ACCRETION_MAX_CHUNKS + 1) || raw.chunkCount === 0) return null;
  if (!isIndex(raw.index, raw.chunkCount)) return null;
  if (typeof raw.ivHex !== 'string' || !IV_HEX.test(raw.ivHex)) return null;
  if (typeof raw.authTagHex !== 'string' || !TAG_HEX.test(raw.authTagHex)) return null;
  if (typeof raw.cipherTextB64 !== 'string') return null;
  if (raw.cipherTextB64.length !== ROCHE_CHUNK_B64_CHARS) return null;
  if (!BASE64.test(raw.cipherTextB64)) return null;
  let body: Uint8Array;
  try {
    body = fromBase64(raw.cipherTextB64);
  } catch {
    return null;
  }
  if (body.length !== ACCRETION_CHUNK_BYTES) return null; // roche.ts:972 — the load-bearing size check
  return {
    suite: raw.suite,
    spaceId: raw.spaceId,
    epoch: raw.epoch,
    index: raw.index,
    chunkCount: raw.chunkCount,
    ivHex: raw.ivHex,
    authTagHex: raw.authTagHex,
    cipherTextHex: toHex(body),
  };
}

/** A Merkle path off the wire, or null. Bounded before it is walked. roche.ts:987-993 */
export function decodeWireProof(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_PROOF_LENGTH) return null;
  for (const sibling of value) {
    if (typeof sibling !== 'string' || !SHA256_HEX.test(sibling)) return null;
  }
  return [...value] as string[];
}

/** A manifest off the wire, or null. Shape only. roche.ts:1002-1027 */
export function decodeWireManifest(value: unknown): AccretionManifest | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.suite !== 'string' || raw.suite.length > 64) return null;
  if (typeof raw.spaceId !== 'string' || !SPACE_ID.test(raw.spaceId)) return null;
  if (!isIndex(raw.epoch, Number.MAX_SAFE_INTEGER)) return null;
  if (!isIndex(raw.chunkCount, ROCHE_MAX_MANIFEST_CHUNKS + 1) || raw.chunkCount === 0) return null;
  if (!isIndex(raw.totalBytes, Number.MAX_SAFE_INTEGER)) return null;
  if (typeof raw.rootHex !== 'string' || !SHA256_HEX.test(raw.rootHex)) return null;
  if (!Array.isArray(raw.chunkDigestsHex) || raw.chunkDigestsHex.length !== raw.chunkCount) return null;
  for (const digest of raw.chunkDigestsHex) {
    if (typeof digest !== 'string' || !SHA256_HEX.test(digest)) return null;
  }
  return {
    suite: raw.suite,
    spaceId: raw.spaceId,
    epoch: raw.epoch,
    chunkCount: raw.chunkCount,
    totalBytes: raw.totalBytes,
    chunkDigestsHex: [...raw.chunkDigestsHex] as string[],
    rootHex: raw.rootHex,
  };
}
