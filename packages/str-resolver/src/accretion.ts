// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { arrayBufferOf, concatBytes, fromHex, sha256Hex, subtle, utf8Encode } from './bytes.js';

/**
 * The read half of Accretion, ported from strblkv1 `src/hostless/accretion.ts` (build a3288e7f)
 * with WebCrypto in place of `node:crypto`: the public-space key, the chunk digest, the Merkle
 * path check against the anchored root, the manifest check, opening a chunk and reassembly.
 * Sealing is not ported; this package never writes content.
 */

export const ACCRETION_SUITE = 'accretion-aes256gcm-sha256-v2'; // accretion.ts:80
export const ACCRETION_LENGTH_HEADER_BYTES = 8; // accretion.ts:96
export const ACCRETION_CHUNK_BYTES = 262_144; // accretion.ts:106 (256 KiB)
export const ACCRETION_MAX_CHUNKS = 65_536; // accretion.ts:116
const KEY_BYTES = 32; // accretion.ts:118
const IV_BYTES = 12; // accretion.ts:119
const TAG_BYTES = 16; // accretion.ts:120
export const ACCRETION_PUBLIC_KEY_LABEL = 'sourceless-accretion-public-space-key-v1'; // accretion.ts:189
const LEAF_DIGEST = /^[0-9a-f]{64}$/; // accretion.ts:276

/** One sealed chunk. accretion.ts:127-140 */
export interface SealedChunk {
  suite: string;
  spaceId: string;
  epoch: number;
  index: number;
  chunkCount: number;
  ivHex: string;
  cipherTextHex: string;
  authTagHex: string;
}

/** What the chain commits to. accretion.ts:146-163 */
export interface AccretionManifest {
  suite: string;
  spaceId: string;
  epoch: number;
  chunkCount: number;
  totalBytes: number;
  chunkDigestsHex: string[];
  rootHex: string;
}

export type Verdict = { accepted: true } | { accepted: false; reason: string };

/** A public, free space's key: derived from its id. accretion.ts:213-218 */
export async function publicSpaceKey(spaceId: string): Promise<string> {
  if (typeof spaceId !== 'string' || !/^[0-9a-f]{40}$/.test(spaceId)) {
    throw new Error('a space id is 40 lowercase hex characters');
  }
  return sha256Hex(`${ACCRETION_PUBLIC_KEY_LABEL}|${spaceId}`);
}

function assertHex(value: unknown, bytes: number, what: string): void { // accretion.ts:220-224
  if (typeof value !== 'string' || value.length !== bytes * 2 || !/^[0-9a-f]+$/.test(value)) {
    throw new Error(`invalid ${what}: expected ${bytes} bytes of lower-case hex`);
  }
}

function assertIndex(value: unknown, ceiling: number, what: string): void { // accretion.ts:226-230
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value >= ceiling) {
    throw new Error(`invalid ${what}: expected a whole number below ${ceiling}`);
  }
}

/** The AEAD's additional data and the KDF input. accretion.ts:250-262 */
function chunkBinding(header: { spaceId: string; epoch: number; index: number; chunkCount: number }): Uint8Array {
  return utf8Encode(`${ACCRETION_SUITE}|${header.spaceId}|${header.epoch}|${header.index}|${header.chunkCount}`);
}

/** HMAC-SHA256(spaceKey, binding): one key per chunk. accretion.ts:270-271 */
async function chunkKey(spaceKeyHex: string, binding: Uint8Array): Promise<Uint8Array> {
  const hmacKey = await subtle().importKey(
    'raw', arrayBufferOf(fromHex(spaceKeyHex)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  return new Uint8Array(await subtle().sign('HMAC', hmacKey, arrayBufferOf(binding)));
}

function manifestFieldsAreShaped(manifest: AccretionManifest): boolean { // accretion.ts:294-300
  return typeof manifest.spaceId === 'string'
    && typeof manifest.rootHex === 'string'
    && Number.isSafeInteger(manifest.epoch)
    && Number.isSafeInteger(manifest.chunkCount)
    && Number.isSafeInteger(manifest.totalBytes);
}

function chunkFieldsAreShaped(chunk: SealedChunk): boolean { // accretion.ts:302-310
  return typeof chunk.spaceId === 'string'
    && typeof chunk.ivHex === 'string'
    && typeof chunk.cipherTextHex === 'string'
    && typeof chunk.authTagHex === 'string'
    && Number.isSafeInteger(chunk.epoch)
    && Number.isSafeInteger(chunk.index)
    && Number.isSafeInteger(chunk.chunkCount);
}

/** A sealed chunk's leaf digest, over every field. accretion.ts:312-317 */
export function chunkDigest(chunk: SealedChunk): Promise<string> {
  return sha256Hex(
    `accretion-leaf-v1|${chunk.suite}|${chunk.spaceId}|${chunk.epoch}|${chunk.index}`
    + `|${chunk.chunkCount}|${chunk.ivHex}|${chunk.authTagHex}|${chunk.cipherTextHex}`,
  );
}

/** The Merkle root over chunk digests: odd node promoted, root bound to space/epoch/count. accretion.ts:333-360 */
export async function merkleRootOf(chunkDigestsHex: readonly string[], bound: { spaceId: string; epoch: number }): Promise<string> {
  if (chunkDigestsHex.length === 0) {
    return sha256Hex(`accretion-root-v1|${bound.spaceId}|${bound.epoch}|0|`);
  }
  let level = [...chunkDigestsHex];
  while (level.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i] as string;
      const right = level[i + 1];
      next.push(right === undefined ? left : await sha256Hex(`accretion-node-v1|${left}|${right}`));
    }
    level = next;
  }
  return sha256Hex(`accretion-root-v1|${bound.spaceId}|${bound.epoch}|${chunkDigestsHex.length}|${level[0]}`);
}

/** Does this chunk belong to the content the chain committed to? Takes no key. accretion.ts:396-543 */
export async function verifyChunkAgainstRoot(
  chunk: SealedChunk,
  proof: readonly string[],
  index: number,
  rootHex: string,
  bound: { spaceId: string; epoch: number; chunkCount: number },
): Promise<Verdict> {
  try {
    return await verifyChunkAgainstRootChecked(chunk, proof, index, rootHex, bound);
  } catch (error) {
    // `verdictOrRefusal` (accretion.ts:405): an unexpected throw is a refusal, never a pass.
    return { accepted: false, reason: error instanceof Error ? error.message : 'the chunk could not be checked' };
  }
}

async function verifyChunkAgainstRootChecked(
  chunk: SealedChunk,
  proof: readonly string[],
  index: number,
  rootHex: string,
  bound: { spaceId: string; epoch: number; chunkCount: number },
): Promise<Verdict> {
  if (chunk?.suite !== ACCRETION_SUITE) return { accepted: false, reason: 'unsupported chunk suite' }; // :418
  if (bound?.chunkCount === undefined) { // :429
    return { accepted: false, reason: 'a chunk is verified against a stated space, epoch and count, and none were given' };
  }
  if (!Array.isArray(proof)) return { accepted: false, reason: `chunk ${index} was offered with no proof to check it against` }; // :439
  if (!chunkFieldsAreShaped(chunk)) { // :444
    return { accepted: false, reason: `chunk ${index} does not carry the fields a sealed chunk carries` };
  }
  if (typeof rootHex !== 'string' || !LEAF_DIGEST.test(rootHex)) { // :451
    return { accepted: false, reason: `chunk ${index} was offered against something that is not a 64-character lower-case hex root` };
  }
  if (!Number.isSafeInteger(index)) return { accepted: false, reason: 'a chunk is verified at a whole index, and none was given' }; // :466
  if (typeof bound.spaceId !== 'string' || !Number.isSafeInteger(bound.epoch) || !Number.isSafeInteger(bound.chunkCount)) { // :469
    return { accepted: false, reason: `chunk ${index} was offered against a space, epoch and count that are not a name and two whole numbers` };
  }
  if (bound.chunkCount > ACCRETION_MAX_CHUNKS) { // :478
    return { accepted: false, reason: `this manifest claims ${bound.chunkCount} chunks, above the ${ACCRETION_MAX_CHUNKS} ceiling` };
  }
  if (chunk.spaceId !== bound.spaceId || chunk.epoch !== bound.epoch // :488
    || chunk.index !== index || chunk.chunkCount !== bound.chunkCount) {
    return {
      accepted: false,
      reason: `this chunk says it is ${chunk.spaceId} epoch ${chunk.epoch} chunk ${chunk.index} of ${chunk.chunkCount}, `
        + `and it was offered as ${bound.spaceId} epoch ${bound.epoch} chunk ${index} of ${bound.chunkCount}`,
    };
  }
  if (index >= bound.chunkCount) return { accepted: false, reason: `chunk ${index} is past the ${bound.chunkCount} this epoch has` }; // :497

  let running = await chunkDigest(chunk); // :501-521
  let at = index;
  let width = bound.chunkCount;
  let step = 0;
  while (width > 1) {
    const hasSibling = at % 2 === 0 ? at + 1 < width : true;
    if (hasSibling) {
      const sibling = proof[step];
      if (typeof sibling !== 'string') return { accepted: false, reason: `the proof for chunk ${index} is short at level ${step}` };
      running = at % 2 === 0
        ? await sha256Hex(`accretion-node-v1|${running}|${sibling}`)
        : await sha256Hex(`accretion-node-v1|${sibling}|${running}`);
      step += 1;
    }
    at = Math.floor(at / 2);
    width = Math.ceil(width / 2);
  }
  if (step !== proof.length) { // :523
    return { accepted: false, reason: `the proof for chunk ${index} carries ${proof.length - step} elements the tree has no place for` };
  }
  const expected = await sha256Hex(`accretion-root-v1|${bound.spaceId}|${bound.epoch}|${bound.chunkCount}|${running}`); // :531
  if (expected !== rootHex) {
    return {
      accepted: false,
      reason: `chunk ${index} does not belong to the content this space committed to: it folds to ${expected} and the chain holds ${rootHex}`,
    };
  }
  return { accepted: true };
}

/** How many chunks a plaintext of this length becomes, header included. accretion.ts:545-547 */
export function chunkCountFor(totalBytes: number): number {
  return Math.ceil((totalBytes + ACCRETION_LENGTH_HEADER_BYTES) / ACCRETION_CHUNK_BYTES);
}

/** Decrypts one chunk with AES-256-GCM under its derived key. Returns the padded frame. accretion.ts:634-681 */
export async function openChunk(chunk: SealedChunk, spaceKeyHex: string): Promise<Uint8Array> {
  if (chunk?.suite !== ACCRETION_SUITE) throw new Error('unsupported chunk suite'); // :635
  if (!chunkFieldsAreShaped(chunk)) throw new Error('that is not a sealed chunk: its fields are not the primitives a chunk carries'); // :641
  assertHex(spaceKeyHex, KEY_BYTES, 'space key'); // :644
  assertHex(chunk.ivHex, IV_BYTES, 'iv'); // :645
  assertHex(chunk.authTagHex, TAG_BYTES, 'auth tag'); // :646
  assertHex(chunk.cipherTextHex, ACCRETION_CHUNK_BYTES, 'chunk ciphertext'); // :660
  assertIndex(chunk.chunkCount, ACCRETION_MAX_CHUNKS + 1, 'chunk count'); // :661
  assertIndex(chunk.index, chunk.chunkCount, 'chunk index'); // :662

  const binding = chunkBinding(chunk); // :664
  const key = await subtle().importKey('raw', arrayBufferOf(await chunkKey(spaceKeyHex, binding)), { name: 'AES-GCM' }, false, ['decrypt']);
  // WebCrypto takes the tag appended to the ciphertext; Node's decipher takes it separately (:665-672).
  const sealed = concatBytes([fromHex(chunk.cipherTextHex), fromHex(chunk.authTagHex)]);
  const opened = await subtle().decrypt(
    { name: 'AES-GCM', iv: arrayBufferOf(fromHex(chunk.ivHex)), additionalData: arrayBufferOf(binding), tagLength: TAG_BYTES * 8 },
    key,
    arrayBufferOf(sealed),
  );
  return new Uint8Array(opened);
}

/** Puts opened frames back together; the length comes from the sealed bytes. accretion.ts:694-760 */
export function reassemble(frames: ReadonlyArray<Uint8Array | undefined>, manifest: AccretionManifest): Uint8Array {
  if (!Array.isArray(frames) || manifest === null || typeof manifest !== 'object' || !manifestFieldsAreShaped(manifest)) { // :701
    throw new Error('that is not a manifest and a set of frames: nothing here can be reassembled');
  }
  if (frames.length !== manifest.chunkCount) { // :705
    throw new Error(`this epoch has ${manifest.chunkCount} chunks and ${frames.length} were offered`);
  }
  for (let index = 0; index < manifest.chunkCount; index += 1) { // :711
    if (!(frames[index] instanceof Uint8Array)) throw new Error(`chunk ${index} of ${manifest.chunkCount} is missing; ask another peer for it`);
  }
  const whole = concatBytes(frames as Uint8Array[]); // :723
  if (whole.length < ACCRETION_LENGTH_HEADER_BYTES) { // :724-726
    throw new Error('these chunks are too short to carry a length header and are not Accretion content');
  }
  const sealedLength = new DataView(whole.buffer, whole.byteOffset, whole.byteLength).getBigUint64(0, false); // :727
  if (sealedLength > BigInt(whole.length - ACCRETION_LENGTH_HEADER_BYTES)) { // :728-733
    throw new Error(`the sealed length header says ${sealedLength} bytes and the chunks hold ${whole.length - ACCRETION_LENGTH_HEADER_BYTES}`);
  }
  if (!Number.isSafeInteger(manifest.totalBytes) || manifest.totalBytes < 0) { // :741
    throw new Error(`this manifest states a length of ${String(manifest.totalBytes)}, which is not a whole number of bytes`);
  }
  if (sealedLength !== BigInt(manifest.totalBytes)) { // :747
    throw new Error(`this manifest says ${manifest.totalBytes} bytes and the sealed content says ${sealedLength}`);
  }
  return whole.subarray(ACCRETION_LENGTH_HEADER_BYTES, ACCRETION_LENGTH_HEADER_BYTES + Number(sealedLength)); // :754
}

/** Is this manifest the one the chain anchored, and does it hold together? accretion.ts:768-901 */
export async function verifyManifest(manifest: AccretionManifest, anchoredRootHex: string): Promise<Verdict> {
  try {
    return await verifyManifestChecked(manifest, anchoredRootHex);
  } catch (error) {
    return { accepted: false, reason: error instanceof Error ? error.message : 'the manifest could not be checked' };
  }
}

async function verifyManifestChecked(manifest: AccretionManifest, anchoredRootHex: string): Promise<Verdict> {
  if (manifest?.suite !== ACCRETION_SUITE) return { accepted: false, reason: 'unsupported manifest suite' }; // :776
  if (!manifestFieldsAreShaped(manifest)) { // :786
    return { accepted: false, reason: 'this manifest does not carry the fields a manifest carries: a space, an epoch, a chunk count, a byte count and a root' };
  }
  if (manifest.chunkCount < 0 || manifest.chunkCount > ACCRETION_MAX_CHUNKS) { // :793
    return { accepted: false, reason: `a manifest holds between 0 and ${ACCRETION_MAX_CHUNKS} chunks and this one claims ${manifest.chunkCount}` };
  }
  if (!Array.isArray(manifest.chunkDigestsHex) || manifest.chunkDigestsHex.length !== manifest.chunkCount) { // :811
    return { accepted: false, reason: `this manifest says ${manifest.chunkCount} chunks and lists a different number of digests` };
  }
  const malformed = manifest.chunkDigestsHex.findIndex((digest) => !LEAF_DIGEST.test(typeof digest === 'string' ? digest : '')); // :836-839
  if (malformed >= 0) {
    return { accepted: false, reason: `chunk digest ${malformed} of ${manifest.chunkCount} is not a 64-character lower-case hex digest` };
  }
  if (manifest.totalBytes < 0) { // :861
    return { accepted: false, reason: `a manifest states a whole, non-negative byte length and this one says ${String(manifest.totalBytes)}` };
  }
  if (chunkCountFor(manifest.totalBytes) !== manifest.chunkCount) { // :868
    return { accepted: false, reason: `${manifest.totalBytes} bytes is ${chunkCountFor(manifest.totalBytes)} chunks and this manifest claims ${manifest.chunkCount}` };
  }
  const recomputed = await merkleRootOf(manifest.chunkDigestsHex, manifest); // :875
  if (recomputed !== manifest.rootHex) {
    return { accepted: false, reason: `this manifest lists digests that fold to ${recomputed} and calls itself ${manifest.rootHex}` };
  }
  if (manifest.rootHex !== anchoredRootHex) { // :883
    return { accepted: false, reason: `space ${manifest.spaceId} anchors ${anchoredRootHex} and this manifest is ${manifest.rootHex}` };
  }
  return { accepted: true };
}
