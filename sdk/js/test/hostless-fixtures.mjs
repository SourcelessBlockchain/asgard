// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The `hostlessRead` vectors made into chunks again, and a keeper and two chain doors that serve them.
 *
 * NOT a `*.test.mjs` file, for the reason `stub.mjs` gives. The seal here is `node:crypto`, written from the
 * vectors' note and not from the SDK, so a key derivation the SDK got wrong does not hide behind the same wrong
 * derivation in its own fixture: the tag and the ciphertext digest are held to the vector first.
 */

import { createCipheriv, createHash, createHmac } from 'node:crypto';

import { VECTORS } from './vectors.mjs';

export const HOSTLESS = VECTORS.hostlessRead;
export const CHUNK_BYTES = HOSTLESS.chunkBytes;

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The content a vector names. */
export function plaintextOf(vector) {
  if (vector.plaintext.kind === 'rule') {
    const out = Buffer.alloc(vector.plaintext.length);
    for (let index = 0; index < out.length; index += 1) out[index] = (index * 31 + 7) & 0xff;
    return out;
  }
  return Buffer.from(vector.plaintext.hex, 'hex');
}

/**
 * A content sealed as the vector seals it: under `keyHex` (the public key unless another is given), with the
 * vector's IVs. Returns sealed chunks in the wire shape `{ suite, spaceId, epoch, index, chunkCount, ivHex,
 * cipherTextHex, authTagHex }`.
 */
export function resealed(vector, keyHex = vector.publicSpaceKeyHex) {
  const plaintext = plaintextOf(vector);
  const { chunkCount } = vector.manifest;
  const framed = Buffer.alloc(chunkCount * CHUNK_BYTES);
  framed.writeBigUInt64BE(BigInt(plaintext.length), 0);
  plaintext.copy(framed, HOSTLESS.lengthHeaderBytes);
  return vector.chunks.map(({ index, ivHex }) => {
    const binding = `${HOSTLESS.suite}|${vector.spaceId}|${vector.epoch}|${index}|${chunkCount}`;
    const key = createHmac('sha256', Buffer.from(keyHex, 'hex')).update(binding).digest();
    const cipher = createCipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'), { authTagLength: 16 });
    cipher.setAAD(Buffer.from(binding, 'utf8'));
    const body = Buffer.concat([cipher.update(framed.subarray(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES)), cipher.final()]);
    return {
      suite: HOSTLESS.suite, spaceId: vector.spaceId, epoch: vector.epoch, index, chunkCount,
      ivHex, cipherTextHex: body.toString('hex'), authTagHex: cipher.getAuthTag().toString('hex'),
    };
  });
}

/** A sealed chunk as a keeper stores and serves it: `iv (12) | tag (16) | ciphertext`. */
export function recordOf(chunk) {
  return Buffer.concat([Buffer.from(chunk.ivHex, 'hex'), Buffer.from(chunk.authTagHex, 'hex'), Buffer.from(chunk.cipherTextHex, 'hex')]);
}

export const KEEPER = 'https://keeper.example';
export const DOOR_A = 'https://door-a.example';
export const DOOR_B = 'https://door-b.example';
export const BINDING = 'aa'.repeat(32);

/**
 * A fetch that answers as a keeper (`GET /v1/space/<space>/<root>` and `/<i>`) and as two chain doors (`genesis`,
 * `space`). `change` may replace any answer: `(url, answer) => answer`, where an answer is
 * `{ status, body: Buffer | string, headers }`. Every URL asked is kept in `asked`.
 */
export function world({ vector, manifest = vector.manifest, records = resealed(vector).map(recordOf), spaces = {}, change } = {}) {
  const asked = [];
  const space = {
    spaceId: vector.spaceId, creator: 'zk13str_creator', creatorDomain: 'STR.conformance', visibility: 'public',
    priceMinor: '0', token: 'STR', manifestRootHex: vector.manifest.rootHex, createdAtMs: 1,
  };
  const rpc = (door, request) => {
    if (request.method === 'genesis') return { genesisHashHex: BINDING, chainId: 1313, chainBinding: BINDING, identityChainBinding: BINDING };
    if (request.method === 'space') return spaces[door] === undefined ? space : spaces[door];
    return undefined;
  };
  const answer = (url, init) => {
    const where = new URL(url);
    const door = where.origin;
    if (init?.method === 'POST' && (door === DOOR_A || door === DOOR_B)) {
      const request = JSON.parse(init.body);
      return { status: 200, body: JSON.stringify({ jsonrpc: '2.0', id: request.id, result: rpc(door, request) ?? null }) };
    }
    const prefix = `/v1/space/${vector.spaceId}/${manifest.rootHex}`;
    if (where.origin === KEEPER && where.pathname === prefix) return { status: 200, body: JSON.stringify({ manifest }) };
    if (where.origin === KEEPER && where.pathname.startsWith(`${prefix}/`)) {
      const record = records[Number(where.pathname.slice(prefix.length + 1))];
      if (record !== undefined) return { status: 200, body: record, headers: { 'content-type': 'application/octet-stream' } };
    }
    return { status: 404, body: '{"error":"not-here"}' };
  };
  const fetch = async (url, init) => {
    asked.push(String(url));
    const plain = answer(String(url), init);
    const given = change === undefined ? plain : (change(String(url), plain) ?? plain);
    return new Response(given.body, { status: given.status, headers: given.headers ?? {} });
  };
  return { fetch, asked };
}
