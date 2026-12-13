// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * Reading a public free hostless space in this SDK, held to `spec/conformance-vectors.json` (`hostlessRead`).
 *
 * The port first: every key, digest, fold, proof, verdict and opened byte against the numbers the chain's own
 * functions produced. Then `verifiedFetch` against a keeper that lies in each way a keeper can, and two chain doors
 * that disagree: every lie is refused with the name of the check that caught it, and nothing is returned.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import * as hostless from '../src/hostless.js';
import { CoronaRefusal, unpackCorona } from '../src/corona.js';
import { VerifiedFetchError, anchoredRoot, verifiedFetch, verifiedFetchSite } from '../src/verified-fetch.js';
import {
  DOOR_A, DOOR_B, HOSTLESS, KEEPER, plaintextOf, recordOf, resealed, sha256, world,
} from './hostless-fixtures.mjs';

const [SITE, THREE, EMPTY] = HOSTLESS.contents;

describe('the hostless read port, against the vectors', () => {
  it('names the suite, the sizes and the label the chain uses', () => {
    assert.equal(hostless.ACCRETION_SUITE, HOSTLESS.suite);
    assert.equal(hostless.ACCRETION_CHUNK_BYTES, HOSTLESS.chunkBytes);
    assert.equal(hostless.ACCRETION_LENGTH_HEADER_BYTES, HOSTLESS.lengthHeaderBytes);
    assert.equal(hostless.ACCRETION_MAX_CHUNKS, HOSTLESS.maxChunks);
    assert.equal(hostless.RECORD_BYTES, HOSTLESS.recordBytes);
    assert.equal(hostless.ACCRETION_PUBLIC_KEY_LABEL, HOSTLESS.publicKeyLabel);
  });

  it('derives every public space key, and refuses what is not a space id', async () => {
    for (const { spaceId, keyHex } of HOSTLESS.publicKeys) assert.equal(await hostless.publicSpaceKey(spaceId), keyHex);
    await assert.rejects(hostless.publicSpaceKey('AB'.repeat(20)), /40 lowercase hex/);
  });

  for (const vector of HOSTLESS.contents) {
    it(`digests, folds, proves, verifies and opens "${vector.label}" as the chain does`, async () => {
      const chunks = resealed(vector);
      const plaintext = plaintextOf(vector);
      assert.equal(sha256(plaintext), vector.plaintextSha256);
      assert.equal(hostless.chunkCountFor(plaintext.length), vector.manifest.chunkCount);
      const digests = [];
      const frames = [];
      for (const [index, chunk] of chunks.entries()) {
        const pinned = vector.chunks[index];
        // The fixture's seal is held to the vector before the SDK is asked anything about it.
        assert.equal(chunk.authTagHex, pinned.authTagHex);
        assert.equal(sha256(Buffer.from(chunk.cipherTextHex, 'hex')), pinned.cipherTextSha256);
        digests.push(await hostless.chunkDigest(chunk));
        assert.equal(digests[index], pinned.digestHex);
        assert.deepEqual(await hostless.proofFor(vector.manifest.chunkDigestsHex, index), pinned.proof);
        assert.deepEqual(
          await hostless.verifyChunkAgainstRoot(chunk, pinned.proof, index, vector.manifest.rootHex, vector.manifest),
          { accepted: true },
        );
        const decoded = hostless.decodeRecord(recordOf(chunk), vector.manifest, index);
        assert.deepEqual(decoded, chunk);
        frames.push(await hostless.openChunk(chunk, vector.publicSpaceKeyHex));
      }
      assert.equal(await hostless.merkleRootOf(digests, vector.manifest), vector.manifest.rootHex);
      assert.deepEqual(await hostless.verifyManifest(vector.manifest, vector.manifest.rootHex), { accepted: true });
      assert.equal(hostless.sealedLength(frames[0], vector.manifest.chunkCount), vector.plaintextBytes);
      const opened = hostless.reassemble(frames, vector.manifest);
      assert.ok(Buffer.from(opened).equals(plaintext));
      if (vector.site !== null) assert.deepEqual((await unpackCorona(opened)).entries, vector.site.entries);
    });
  }

  it('folds every Merkle width as the chain does', async () => {
    for (const { spaceId, epoch, digests, rootHex, proofs } of HOSTLESS.merkle) {
      assert.equal(await hostless.merkleRootOf(digests, { spaceId, epoch }), rootHex);
      for (const [index, proof] of proofs.entries()) assert.deepEqual(await hostless.proofFor(digests, index), proof);
    }
  });

  it('refuses every manifest the chain refuses, with a reason', async () => {
    for (const { label, manifest, anchoredRootHex } of HOSTLESS.refusedManifests) {
      const verdict = await hostless.verifyManifest(manifest, anchoredRootHex);
      assert.equal(verdict.accepted, false, label);
      assert.equal(typeof verdict.reason, 'string', label);
    }
  });

  it('refuses a tampered chunk, a chunk at another index, a long or short proof, and a wrong root', async () => {
    const chunks = resealed(THREE);
    const { manifest } = THREE;
    const proof = THREE.chunks[1].proof;
    const flipped = { ...chunks[1], cipherTextHex: `${chunks[1].cipherTextHex.slice(0, -2)}${chunks[1].cipherTextHex.endsWith('00') ? '01' : '00'}` };
    const refused = async (...args) => (await hostless.verifyChunkAgainstRoot(...args)).accepted;
    assert.equal(await refused(flipped, proof, 1, manifest.rootHex, manifest), false);
    assert.equal(await refused(chunks[1], proof, 0, manifest.rootHex, manifest), false);
    assert.equal(await refused(chunks[1], [...proof, proof[0]], 1, manifest.rootHex, manifest), false);
    assert.equal(await refused(chunks[1], proof.slice(1), 1, manifest.rootHex, manifest), false);
    assert.equal(await refused(chunks[1], proof, 1, SITE.manifest.rootHex, manifest), false);
    assert.equal(await refused(chunks[1], undefined, 1, manifest.rootHex, manifest), false);
    assert.equal(await refused(chunks[1], proof, 1, manifest.rootHex, undefined), false);
    assert.equal(await refused({ ...chunks[1], ivHex: { length: 1e9 } }, proof, 1, manifest.rootHex, manifest), false);
  });

  it('will not open a chunk under another key, nor one whose ciphertext is not exactly one chunk', async () => {
    const [chunk] = resealed(SITE);
    await assert.rejects(hostless.openChunk(chunk, THREE.publicSpaceKeyHex));
    await assert.rejects(hostless.openChunk({ ...chunk, cipherTextHex: chunk.cipherTextHex.slice(2) }, SITE.publicSpaceKeyHex), /chunk ciphertext/);
    await assert.rejects(hostless.openChunk({ ...chunk, cipherTextHex: { length: 1e9 } }, SITE.publicSpaceKeyHex), /not a sealed chunk/);
  });

  it('reassembles nothing with a chunk missing, and refuses a sealed length the chunks cannot hold', async () => {
    const frames = await Promise.all(resealed(THREE).map((chunk) => hostless.openChunk(chunk, THREE.publicSpaceKeyHex)));
    assert.throws(() => hostless.reassemble([frames[0], undefined, frames[2]], THREE.manifest), /chunk 1 of 3 is missing/);
    assert.throws(() => hostless.reassemble(frames.slice(0, 2), THREE.manifest), /3 chunks and 2 were offered/);
    assert.throws(() => hostless.reassemble(frames, { ...THREE.manifest, totalBytes: 5 }), /says 5 bytes/);
    assert.throws(() => hostless.sealedLength(frames[0], 1), /does not fit/);
    assert.throws(() => hostless.decodeRecord(Buffer.alloc(10), THREE.manifest, 0), /a record is/);
  });
});

describe('Corona, unpacked in this SDK', () => {
  const bundle = () => Buffer.from(SITE.plaintext.hex, 'hex');

  it('refuses a bundle with no magic, one that ends after its last file, and a file whose bytes do not hash', async () => {
    const good = bundle();
    await assert.rejects(unpackCorona(Buffer.concat([Buffer.from('x'), good.subarray(1)])), CoronaRefusal);
    await assert.rejects(unpackCorona(Buffer.concat([good, Buffer.from([0])])), /ends exactly at the last file/);
    const flipped = Buffer.from(good);
    flipped[flipped.length - 1] ^= 1;
    await assert.rejects(unpackCorona(flipped), /do not hash/);
    await assert.rejects(unpackCorona(good.subarray(0, good.length - 1)), /shorter than its index/);
  });

  it('serves each file by its path, and nothing for a path it does not hold', async () => {
    const site = await unpackCorona(bundle());
    assert.equal(Buffer.from(site.bytes('style.css')).toString('utf8'), 'p{color:#123456}\n');
    assert.equal(site.bytes('missing.html'), undefined);
    assert.equal(site.entry('index.html').type, 'text/html; charset=utf-8');
  });
});

/** The check a refusal names, or a failure that says nothing was refused. */
async function refusal(promise) {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof VerifiedFetchError, `not a VerifiedFetchError: ${error?.stack ?? error}`);
    return error;
  }
  assert.fail('nothing was refused');
}

describe('verifiedFetch: the root from the caller or two chain doors, never from the keeper', () => {
  it('returns the content, byte for byte, when every chunk verifies against the root it was given', async () => {
    for (const vector of [SITE, THREE, EMPTY]) {
      const { fetch } = world({ vector });
      const bytes = await verifiedFetch({ spaceId: vector.spaceId, rootHex: vector.manifest.rootHex, holder: KEEPER, fetch });
      assert.ok(Buffer.from(bytes).equals(plaintextOf(vector)), vector.label);
    }
  });

  it('takes the root from two chain doors that agree, and unpacks a site', async () => {
    const { fetch, asked } = world({ vector: SITE });
    const { bytes, site } = await verifiedFetchSite({ spaceId: SITE.spaceId, rpcUrls: [DOOR_A, DOOR_B], holder: KEEPER, fetch });
    assert.ok(Buffer.from(bytes).equals(plaintextOf(SITE)));
    assert.equal(Buffer.from(site.bytes('index.html')).toString('utf8').startsWith('<!doctype html>'), true);
    assert.ok(asked.some((url) => url.startsWith(DOOR_A)) && asked.some((url) => url.startsWith(DOOR_B)));
    assert.equal(await anchoredRoot({ spaceId: SITE.spaceId, rpcUrls: [DOOR_A, DOOR_B], fetch }), SITE.manifest.rootHex);
  });

  it('asks the keeper nothing when it has no root to hold the keeper to', async () => {
    const { fetch, asked } = world({ vector: SITE });
    const error = await refusal(verifiedFetch({ spaceId: SITE.spaceId, holder: KEEPER, fetch }));
    assert.equal(error.check, 'input');
    assert.deepEqual(asked, []);
  });

  it('refuses two doors that disagree on the root, one door, one door named twice, and a space that is not public and free', async () => {
    const other = { ...SITE.manifest, rootHex: THREE.manifest.rootHex };
    const disagree = world({ vector: SITE, spaces: { [DOOR_B]: { ...spaceRow(SITE), manifestRootHex: other.rootHex } } });
    assert.equal((await refusal(verifiedFetch({ spaceId: SITE.spaceId, rpcUrls: [DOOR_A, DOOR_B], holder: KEEPER, fetch: disagree.fetch }))).check, 'root');
    assert.ok(!disagree.asked.some((url) => url.startsWith(KEEPER)));
    const { fetch } = world({ vector: SITE });
    assert.equal((await refusal(verifiedFetch({ spaceId: SITE.spaceId, rpcUrls: [DOOR_A], holder: KEEPER, fetch }))).check, 'root');
    assert.equal((await refusal(verifiedFetch({ spaceId: SITE.spaceId, rpcUrls: [DOOR_A, `${DOOR_A}/`], holder: KEEPER, fetch }))).check, 'root');
    for (const change of [{ visibility: 'dedicated' }, { priceMinor: '5' }]) {
      const priced = world({ vector: SITE, spaces: { [DOOR_A]: { ...spaceRow(SITE), ...change }, [DOOR_B]: { ...spaceRow(SITE), ...change } } });
      assert.equal((await refusal(verifiedFetch({ spaceId: SITE.spaceId, rpcUrls: [DOOR_A, DOOR_B], holder: KEEPER, fetch: priced.fetch }))).check, 'root');
    }
    const none = world({ vector: SITE, spaces: { [DOOR_A]: null } });
    assert.equal((await refusal(verifiedFetch({ spaceId: SITE.spaceId, rpcUrls: [DOOR_A, DOOR_B], holder: KEEPER, fetch: none.fetch }))).check, 'root');
    const given = world({ vector: SITE });
    const mismatch = await refusal(verifiedFetch({ spaceId: SITE.spaceId, rootHex: THREE.manifest.rootHex, rpcUrls: [DOOR_A, DOOR_B], holder: KEEPER, fetch: given.fetch }));
    assert.equal(mismatch.check, 'root');
  });
});

describe('verifiedFetch: what a keeper serves is refused unless it verifies', () => {
  const read = (vector, options) => verifiedFetch({ spaceId: vector.spaceId, rootHex: vector.manifest.rootHex, holder: KEEPER, ...options });
  const swapRecord = (index, bytes) => (url, answer) => (url.endsWith(`/${index}`) && url.includes('/v1/space/') ? { ...answer, body: bytes } : answer);

  it('refuses a tampered chunk, naming its index', async () => {
    const records = resealed(THREE).map(recordOf);
    records[2] = Buffer.from(records[2]);
    records[2][records[2].length - 1] ^= 0x40;
    const error = await refusal(read(THREE, { fetch: world({ vector: THREE, records }).fetch }));
    assert.equal(error.check, 'chunk');
    assert.equal(error.index, 2);
  });

  it('refuses a manifest for another root, with the root the caller gave', async () => {
    // A keeper that answers every root with the one version it has.
    const { fetch } = world({ vector: THREE, change: (url, answer) => (url.startsWith(KEEPER) && !url.endsWith(THREE.manifest.rootHex) && /\/v1\/space\/[0-9a-f]{40}\/[0-9a-f]{64}$/.test(url) ? { status: 200, body: JSON.stringify({ manifest: THREE.manifest }) } : answer) });
    const wrongRoot = 'ee'.repeat(32);
    const error = await refusal(verifiedFetch({ spaceId: THREE.spaceId, rootHex: wrongRoot, holder: KEEPER, fetch }));
    assert.equal(error.check, 'manifest');
  });

  it('refuses a manifest that names another space', async () => {
    const { fetch } = world({ vector: THREE, change: (url, answer) => (url.endsWith(THREE.manifest.rootHex) ? { status: 200, body: JSON.stringify({ manifest: { ...THREE.manifest, spaceId: SITE.spaceId } }) } : answer) });
    assert.equal((await refusal(read(THREE, { fetch }))).check, 'space');
  });

  it('refuses a manifest whose digests do not fold to the root', async () => {
    const digests = [...THREE.manifest.chunkDigestsHex].reverse();
    const { fetch } = world({ vector: THREE, change: (url, answer) => (url.endsWith(THREE.manifest.rootHex) ? { status: 200, body: JSON.stringify({ manifest: { ...THREE.manifest, chunkDigestsHex: digests } }) } : answer) });
    assert.equal((await refusal(read(THREE, { fetch }))).check, 'manifest');
  });

  it('refuses a truncated record and a truncated manifest', async () => {
    const short = resealed(SITE).map(recordOf)[0].subarray(0, HOSTLESS.recordBytes - 1);
    assert.equal((await refusal(read(SITE, { fetch: world({ vector: SITE, change: swapRecord(0, short) }).fetch }))).check, 'truncated');
    const cut = JSON.stringify({ manifest: SITE.manifest }).slice(0, 80);
    const { fetch } = world({ vector: SITE, change: (url, answer) => (url.endsWith(SITE.manifest.rootHex) ? { status: 200, body: cut } : answer) });
    assert.equal((await refusal(read(SITE, { fetch }))).check, 'manifest');
  });

  it('refuses an oversized record, an oversized manifest, and a manifest larger than the caller will read', async () => {
    const long = Buffer.concat([resealed(SITE).map(recordOf)[0], Buffer.alloc(1)]);
    assert.equal((await refusal(read(SITE, { fetch: world({ vector: SITE, change: swapRecord(0, long) }).fetch }))).check, 'oversized');
    const padded = JSON.stringify({ manifest: SITE.manifest, pad: 'x'.repeat(300 * 1024) });
    const big = world({ vector: SITE, change: (url, answer) => (url.endsWith(SITE.manifest.rootHex) ? { status: 200, body: padded } : answer) });
    assert.equal((await refusal(read(SITE, { fetch: big.fetch }))).check, 'oversized');
    const declared = world({ vector: SITE, change: (url, answer) => (url.endsWith('/0') ? { ...answer, headers: { 'content-length': String(HOSTLESS.recordBytes + 1) } } : answer) });
    assert.equal((await refusal(read(SITE, { fetch: declared.fetch }))).check, 'oversized');
    const { fetch, asked } = world({ vector: THREE });
    assert.equal((await refusal(read(THREE, { fetch, maxBytes: HOSTLESS.chunkBytes }))).check, 'oversized');
    assert.ok(!asked.some((url) => /\/\d+$/.test(url)), 'no chunk was asked for');
    // One chunk either way, and more content in it than the caller takes: the sealed length says so.
    assert.equal((await refusal(read(SITE, { fetch: world({ vector: SITE }).fetch, maxBytes: 100 }))).check, 'oversized');
  });

  it('refuses content that verifies against its root and does not open under the public key', async () => {
    const otherKey = THREE.publicSpaceKeyHex;
    const records = resealed(SITE, otherKey).map(recordOf);
    const digests = await Promise.all(resealed(SITE, otherKey).map((chunk) => hostless.chunkDigest(chunk)));
    const manifest = { ...SITE.manifest, chunkDigestsHex: digests, rootHex: await hostless.merkleRootOf(digests, SITE.manifest) };
    const { fetch } = world({ vector: SITE, manifest, records });
    const error = await refusal(verifiedFetch({ spaceId: SITE.spaceId, rootHex: manifest.rootHex, holder: KEEPER, fetch }));
    assert.equal(error.check, 'open');
  });

  it('refuses a keeper that does not answer 200, a redirect, and a holder that is not a plain origin', async () => {
    const gone = world({ vector: SITE, change: () => ({ status: 404, body: '{"error":"not-here"}' }) });
    assert.equal((await refusal(read(SITE, { fetch: gone.fetch }))).check, 'transport');
    const moved = world({ vector: SITE, change: () => ({ status: 302, body: '', headers: { location: 'https://elsewhere.example/' } }) });
    assert.equal((await refusal(read(SITE, { fetch: moved.fetch }))).check, 'transport');
    const { fetch } = world({ vector: SITE });
    for (const holder of ['ftp://keeper.example', 'https://user:pw@keeper.example', 'https://keeper.example/?x=1', 'not a url']) {
      assert.equal((await refusal(verifiedFetch({ spaceId: SITE.spaceId, rootHex: SITE.manifest.rootHex, holder, fetch }))).check, 'input', holder);
    }
  });

  it('refuses a space id or a root that is not one, before anything is asked', async () => {
    const { fetch, asked } = world({ vector: SITE });
    assert.equal((await refusal(verifiedFetch({ spaceId: 'nope', rootHex: SITE.manifest.rootHex, holder: KEEPER, fetch }))).check, 'input');
    assert.equal((await refusal(verifiedFetch({ spaceId: SITE.spaceId, rootHex: 'AB'.repeat(32), holder: KEEPER, fetch }))).check, 'input');
    assert.deepEqual(asked, []);
  });

  it('refuses a site bundle that does not unpack, after it verified', async () => {
    const { fetch } = world({ vector: THREE });
    const error = await refusal(verifiedFetchSite({ spaceId: THREE.spaceId, rootHex: THREE.manifest.rootHex, holder: KEEPER, fetch }));
    assert.equal(error.check, 'site');
  });
});

function spaceRow(vector) {
  return {
    spaceId: vector.spaceId, creator: 'zk13str_creator', creatorDomain: 'STR.conformance', visibility: 'public',
    priceMinor: '0', token: 'STR', manifestRootHex: vector.manifest.rootHex, createdAtMs: 1,
  };
}
