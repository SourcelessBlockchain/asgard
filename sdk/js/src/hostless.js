// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * Accretion, the reading half, in any engine with WebCrypto: a port of `src/hostless/accretion.ts`
 * (`publicSpaceKey`, `chunkDigest`, `merkleRootOf`, `proofFor`, `verifyChunkAgainstRoot`, `verifyManifest`,
 * `openChunk`, `reassemble`) and of `decodeRecord` and `sealedLength` in `src/hostless/regolith.ts`.
 *
 * **A port, held to the chain's numbers.** Every preimage, label and fold below is the chain's, character for
 * character, and `spec/conformance-vectors.json` (`hostlessRead`) is what proves it: the vectors were produced by
 * the chain's own functions and `test/hostless.test.mjs` holds this file to them. The refusal sentences are this
 * file's own; what must agree is which inputs are accepted and every value computed. A refusal names counts and
 * positions and never repeats a string field of what it refuses: those are a stranger's words.
 *
 * **Verify, then open.** {@link verifyChunkAgainstRoot} takes no key and answers one question against a root the
 * caller trusts. Only a chunk that passed it should reach {@link openChunk}; `verified-fetch.js` keeps that order.
 *
 * Nothing here seals. A client that reads does not need to, and a second sealer would be a second place for the
 * one rule that matters on the way in (a fresh IV per chunk) to be got wrong.
 *
 * Every function that hashes is asynchronous, because WebCrypto is.
 */

import { fromHex, sha256Hex, toHex } from './crypto.js';

export const ACCRETION_SUITE = 'accretion-aes256gcm-sha256-v2';
export const ACCRETION_LENGTH_HEADER_BYTES = 8;
export const ACCRETION_CHUNK_BYTES = 262_144;
/** A ceiling per epoch: `chunkCount` is read from a manifest a stranger sent, so above it is a refusal. */
export const ACCRETION_MAX_CHUNKS = 65_536;
export const ACCRETION_PUBLIC_KEY_LABEL = 'sourceless-accretion-public-space-key-v1';
/** One sealed chunk as a keeper stores and serves it: `iv (12) | tag (16) | ciphertext (262,144)`. */
export const RECORD_BYTES = 12 + 16 + ACCRETION_CHUNK_BYTES;

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const LEAF_DIGEST = /^[0-9a-f]{64}$/;
const SPACE_ID = /^[0-9a-f]{40}$/;

function subtle() {
  const provider = globalThis.crypto?.subtle;
  if (!provider) throw new Error('this environment has no Web Crypto, so a sealed chunk cannot be opened here');
  return provider;
}

/** A chunk's place in a refusal: the number, or `?` for anything that is not one. */
const shown = (index) => (Number.isSafeInteger(index) ? String(index) : '?');

/** `verdictOrRefusal`: a verdict, or a refusal when examining the input threw. */
async function verdictOf(run) {
  try {
    return await run();
  } catch (error) {
    const kind = error instanceof Error ? error.constructor.name : typeof error;
    return {
      accepted: false,
      reason: `this input could not be examined without ${kind}, so it is refused rather than accepted`,
    };
  }
}

function assertHex(value, bytes, what) {
  if (typeof value !== 'string' || value.length !== bytes * 2 || !/^[0-9a-f]+$/.test(value)) {
    throw new Error(`invalid ${what}: expected ${bytes} bytes of lower-case hex`);
  }
}

function assertIndex(value, ceiling, what) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value >= ceiling) {
    throw new Error(`invalid ${what}: expected a whole number below ${ceiling}`);
  }
}

/** The key of a public free space, which anybody derives from its id. */
export async function publicSpaceKey(spaceId) {
  if (typeof spaceId !== 'string' || !SPACE_ID.test(spaceId)) {
    throw new Error('a space id is 40 lowercase hex characters');
  }
  return sha256Hex(`${ACCRETION_PUBLIC_KEY_LABEL}|${spaceId}`);
}

/** The AEAD additional data of one chunk, and what its key is derived under. */
function chunkBinding(header) {
  return `${ACCRETION_SUITE}|${header.spaceId}|${header.epoch}|${header.index}|${header.chunkCount}`;
}

/** HMAC-SHA256(space key, binding), as an AES-256-GCM key that can only decrypt. */
async function chunkKey(spaceKeyHex, binding) {
  const mac = await subtle().importKey('raw', fromHex(spaceKeyHex), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const raw = await subtle().sign('HMAC', mac, new TextEncoder().encode(binding));
  return subtle().importKey('raw', raw, { name: 'AES-GCM' }, false, ['decrypt']);
}

function manifestFieldsAreShaped(manifest) {
  return typeof manifest.spaceId === 'string'
    && typeof manifest.rootHex === 'string'
    && Number.isSafeInteger(manifest.epoch)
    && Number.isSafeInteger(manifest.chunkCount)
    && Number.isSafeInteger(manifest.totalBytes);
}

function chunkFieldsAreShaped(chunk) {
  return typeof chunk.spaceId === 'string'
    && typeof chunk.ivHex === 'string'
    && typeof chunk.cipherTextHex === 'string'
    && typeof chunk.authTagHex === 'string'
    && Number.isSafeInteger(chunk.epoch)
    && Number.isSafeInteger(chunk.index)
    && Number.isSafeInteger(chunk.chunkCount);
}

/** A sealed chunk's Merkle leaf: over the whole chunk, so no field of it is unpinned. */
export async function chunkDigest(chunk) {
  return sha256Hex(
    `accretion-leaf-v1|${chunk.suite}|${chunk.spaceId}|${chunk.epoch}|${chunk.index}`
    + `|${chunk.chunkCount}|${chunk.ivHex}|${chunk.authTagHex}|${chunk.cipherTextHex}`,
  );
}

const node = (left, right) => sha256Hex(`accretion-node-v1|${left}|${right}`);

/** The root over chunk digests: an odd node is promoted, never doubled, and the root is bound to its place. */
export async function merkleRootOf(chunkDigestsHex, bound) {
  if (chunkDigestsHex.length === 0) return sha256Hex(`accretion-root-v1|${bound.spaceId}|${bound.epoch}|0|`);
  let level = [...chunkDigestsHex];
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(level[i + 1] === undefined ? level[i] : await node(level[i], level[i + 1]));
    }
    level = next;
  }
  return sha256Hex(`accretion-root-v1|${bound.spaceId}|${bound.epoch}|${chunkDigestsHex.length}|${level[0]}`);
}

/** The sibling path that proves one chunk belongs. A promoted node contributes no sibling. */
export async function proofFor(chunkDigestsHex, index) {
  assertIndex(index, chunkDigestsHex.length, 'chunk index');
  const path = [];
  let level = [...chunkDigestsHex];
  let at = index;
  while (level.length > 1) {
    const sibling = at % 2 === 0 ? level[at + 1] : level[at - 1];
    if (sibling !== undefined) path.push(sibling);
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(level[i + 1] === undefined ? level[i] : await node(level[i], level[i + 1]));
    }
    at = Math.floor(at / 2);
    level = next;
  }
  return path;
}

/** Does this chunk belong to the content the root commits to? Takes no key. Never throws. */
export function verifyChunkAgainstRoot(chunk, proof, index, rootHex, bound) {
  return verdictOf(() => chunkVerdict(chunk, proof, index, rootHex, bound));
}

async function chunkVerdict(chunk, proof, index, rootHex, bound) {
  const refuse = (reason) => ({ accepted: false, reason });
  if (chunk?.suite !== ACCRETION_SUITE) return refuse(`this chunk is not of the suite ${ACCRETION_SUITE}`);
  if (bound?.chunkCount === undefined) return refuse('a chunk is verified against a stated space, epoch and count, and none were given');
  if (!Array.isArray(proof)) return refuse(`chunk ${shown(index)} was offered with no proof to check it against`);
  if (!chunkFieldsAreShaped(chunk)) return refuse(`chunk ${shown(index)} does not carry the fields a sealed chunk carries`);
  if (typeof rootHex !== 'string' || !LEAF_DIGEST.test(rootHex)) {
    return refuse(`chunk ${shown(index)} was offered against something that is not a 64-character lower-case hex root`);
  }
  if (!Number.isSafeInteger(index)) return refuse('a chunk is verified at a whole index, and none was given');
  if (typeof bound.spaceId !== 'string' || !Number.isSafeInteger(bound.epoch) || !Number.isSafeInteger(bound.chunkCount)) {
    return refuse(`chunk ${index} was offered against a space, epoch and count that are not a name and two whole numbers`);
  }
  if (bound.chunkCount > ACCRETION_MAX_CHUNKS) {
    return refuse(`this manifest claims ${bound.chunkCount} chunks, above the ${ACCRETION_MAX_CHUNKS} ceiling`);
  }
  if (chunk.spaceId !== bound.spaceId || chunk.epoch !== bound.epoch || chunk.index !== index || chunk.chunkCount !== bound.chunkCount) {
    return refuse(`this chunk's space, epoch, index or count is not the place it was offered at, chunk ${index} of ${bound.chunkCount}`);
  }
  if (index >= bound.chunkCount) return refuse(`chunk ${index} is past the ${bound.chunkCount} this epoch has`);

  let running = await chunkDigest(chunk);
  let at = index;
  let width = bound.chunkCount;
  let step = 0;
  while (width > 1) {
    const hasSibling = at % 2 === 0 ? at + 1 < width : true;
    if (hasSibling) {
      const sibling = proof[step];
      if (typeof sibling !== 'string') return refuse(`the proof for chunk ${index} is short at level ${step}`);
      running = at % 2 === 0 ? await node(running, sibling) : await node(sibling, running);
      step += 1;
    }
    at = Math.floor(at / 2);
    width = Math.ceil(width / 2);
  }
  if (step !== proof.length) {
    return refuse(`the proof for chunk ${index} carries ${proof.length - step} elements the tree has no place for`);
  }
  const expected = await sha256Hex(`accretion-root-v1|${bound.spaceId}|${bound.epoch}|${bound.chunkCount}|${running}`);
  if (expected !== rootHex) {
    return refuse(`chunk ${index} does not belong to the content committed to: it folds to ${expected} and the root is ${rootHex}`);
  }
  return { accepted: true };
}

/** How many chunks content of this length becomes, header included. */
export function chunkCountFor(totalBytes) {
  return Math.ceil((totalBytes + ACCRETION_LENGTH_HEADER_BYTES) / ACCRETION_CHUNK_BYTES);
}

/** Is this the manifest the root commits to, and does it hold together? Never throws. */
export function verifyManifest(manifest, anchoredRootHex) {
  return verdictOf(() => manifestVerdict(manifest, anchoredRootHex));
}

async function manifestVerdict(manifest, anchoredRootHex) {
  const refuse = (reason) => ({ accepted: false, reason });
  if (manifest?.suite !== ACCRETION_SUITE) return refuse(`this manifest is not of the suite ${ACCRETION_SUITE}`);
  if (!manifestFieldsAreShaped(manifest)) {
    return refuse('this manifest does not carry the fields a manifest carries: a space, an epoch, a chunk count, a byte count and a root');
  }
  if (manifest.chunkCount < 0 || manifest.chunkCount > ACCRETION_MAX_CHUNKS) {
    return refuse(`a manifest holds between 0 and ${ACCRETION_MAX_CHUNKS} chunks and this one claims ${manifest.chunkCount}`);
  }
  if (!Array.isArray(manifest.chunkDigestsHex) || manifest.chunkDigestsHex.length !== manifest.chunkCount) {
    const listed = Array.isArray(manifest.chunkDigestsHex) ? manifest.chunkDigestsHex.length : 'no';
    return refuse(`this manifest says ${manifest.chunkCount} chunks and lists ${listed} digests`);
  }
  const malformed = manifest.chunkDigestsHex.findIndex((digest) => typeof digest !== 'string' || !LEAF_DIGEST.test(digest));
  if (malformed >= 0) return refuse(`chunk digest ${malformed} of ${manifest.chunkCount} is not a 64-character lower-case hex digest`);
  if (manifest.totalBytes < 0) return refuse(`a manifest states a whole, non-negative byte length and this one says ${manifest.totalBytes}`);
  if (chunkCountFor(manifest.totalBytes) !== manifest.chunkCount) {
    return refuse(`${manifest.totalBytes} bytes is ${chunkCountFor(manifest.totalBytes)} chunks and this manifest claims ${manifest.chunkCount}`);
  }
  const recomputed = await merkleRootOf(manifest.chunkDigestsHex, manifest);
  if (recomputed !== manifest.rootHex) {
    return refuse('this manifest lists digests that do not fold to the root it names');
  }
  if (manifest.rootHex !== anchoredRootHex) {
    return refuse('this manifest is of another root than the one anchored: these are different contents');
  }
  return { accepted: true };
}

/** Decrypts one chunk to its padded frame. Throws when it does not open: a wrong key, or any field altered. */
export async function openChunk(chunk, spaceKeyHex) {
  if (chunk?.suite !== ACCRETION_SUITE) throw new Error(`this chunk is not of the suite ${ACCRETION_SUITE}`);
  if (!chunkFieldsAreShaped(chunk)) throw new Error('that is not a sealed chunk: its fields are not the primitives a chunk carries');
  assertHex(spaceKeyHex, KEY_BYTES, 'space key');
  assertHex(chunk.ivHex, IV_BYTES, 'iv');
  assertHex(chunk.authTagHex, TAG_BYTES, 'auth tag');
  assertHex(chunk.cipherTextHex, ACCRETION_CHUNK_BYTES, 'chunk ciphertext');
  assertIndex(chunk.chunkCount, ACCRETION_MAX_CHUNKS + 1, 'chunk count');
  assertIndex(chunk.index, chunk.chunkCount, 'chunk index');
  const binding = chunkBinding(chunk);
  const sealed = new Uint8Array(ACCRETION_CHUNK_BYTES + TAG_BYTES);
  sealed.set(fromHex(chunk.cipherTextHex), 0);
  sealed.set(fromHex(chunk.authTagHex), ACCRETION_CHUNK_BYTES);
  let frame;
  try {
    frame = await subtle().decrypt(
      { name: 'AES-GCM', iv: fromHex(chunk.ivHex), additionalData: new TextEncoder().encode(binding), tagLength: TAG_BYTES * 8 },
      await chunkKey(spaceKeyHex, binding),
      sealed,
    );
  } catch {
    throw new Error(`chunk ${chunk.index} does not open under that key: the key is another, or the chunk was altered`);
  }
  return new Uint8Array(frame);
}

/**
 * The content length sealed in the first opened frame of an object of `chunkCount` chunks. Throws when it does not
 * fit that many chunks. For a public space the key is public, so the tag proves nothing about who sealed it: this
 * length is the publisher's only when chunk 0 was verified against the root before it was opened.
 */
export function sealedLength(frame, chunkCount) {
  if (!(frame instanceof Uint8Array) || frame.length < ACCRETION_LENGTH_HEADER_BYTES) throw new Error('that frame has no length header');
  const length = new DataView(frame.buffer, frame.byteOffset, ACCRETION_LENGTH_HEADER_BYTES).getBigUint64(0);
  const full = BigInt(chunkCount * ACCRETION_CHUNK_BYTES - ACCRETION_LENGTH_HEADER_BYTES);
  if (length > full || chunkCountFor(Number(length)) !== chunkCount) throw new Error('the sealed length does not fit the number of chunks');
  return Number(length);
}

/** Opened frames put back together. A missing chunk is an error, never a shorter document. */
export function reassemble(frames, manifest) {
  if (!Array.isArray(frames) || manifest === null || typeof manifest !== 'object' || !manifestFieldsAreShaped(manifest)) {
    throw new Error('that is not a manifest and a set of frames: nothing here can be reassembled');
  }
  if (frames.length !== manifest.chunkCount) {
    throw new Error(`this epoch has ${manifest.chunkCount} chunks and ${frames.length} were offered`);
  }
  for (let index = 0; index < manifest.chunkCount; index += 1) {
    if (!(frames[index] instanceof Uint8Array)) throw new Error(`chunk ${index} of ${manifest.chunkCount} is missing; ask another keeper for it`);
  }
  const total = frames.reduce((sum, frame) => sum + frame.length, 0);
  if (total < ACCRETION_LENGTH_HEADER_BYTES) throw new Error('these chunks are too short to carry a length header');
  const whole = new Uint8Array(total);
  let at = 0;
  for (const frame of frames) {
    whole.set(frame, at);
    at += frame.length;
  }
  const length = new DataView(whole.buffer, 0, ACCRETION_LENGTH_HEADER_BYTES).getBigUint64(0);
  if (length > BigInt(total - ACCRETION_LENGTH_HEADER_BYTES)) {
    throw new Error(`the sealed length header says ${length} bytes and the chunks hold ${total - ACCRETION_LENGTH_HEADER_BYTES}`);
  }
  if (manifest.totalBytes < 0) throw new Error(`this manifest states a length of ${manifest.totalBytes}, which is not a whole number of bytes`);
  if (length !== BigInt(manifest.totalBytes)) {
    throw new Error(`this manifest says ${manifest.totalBytes} bytes and the sealed content says ${length}`);
  }
  return whole.subarray(ACCRETION_LENGTH_HEADER_BYTES, ACCRETION_LENGTH_HEADER_BYTES + Number(length));
}

/** A keeper's record as a sealed chunk, at the place it was asked for. */
export function decodeRecord(record, bound, index) {
  if (!(record instanceof Uint8Array) || record.length !== RECORD_BYTES) {
    throw new Error(`a record is ${RECORD_BYTES} bytes and this is ${record?.length ?? 'not bytes'}`);
  }
  return {
    suite: ACCRETION_SUITE, spaceId: bound.spaceId, epoch: bound.epoch, index, chunkCount: bound.chunkCount,
    ivHex: toHex(record.subarray(0, IV_BYTES)),
    authTagHex: toHex(record.subarray(IV_BYTES, IV_BYTES + TAG_BYTES)),
    cipherTextHex: toHex(record.subarray(IV_BYTES + TAG_BYTES)),
  };
}
