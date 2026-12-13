// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { describe, expect, it } from 'vitest';

import {
  chunkCountFor, merkleRootOf, openChunk, publicSpaceKey, reassemble, verifyChunkAgainstRoot, verifyManifest,
} from '../src/accretion.js';
import { ephemeralReader, oortAccessPayload, spaceIdFor, type OortAccessDraft } from '../src/oort.js';
import { decodeWireChunk, decodeWireManifest, decodeWireProof } from '../src/wire.js';
import { assertSignedRead, referenceBundle, siteFixture, tamperB64 } from './helpers.js';

const site = siteFixture();
const manifest = decodeWireManifest(site.manifest)!;

describe('the Accretion read path against chunks the reference sealed', () => {
  it('derives the space id and the public key exactly as the reference', async () => {
    expect(await spaceIdFor(site.holder, 'site', '')).toBe(site.spaceId);
    expect(await publicSpaceKey(site.spaceId)).toBe(site.publicSpaceKey);
  });

  it('accepts the manifest the chain anchors, and recomputes its root', async () => {
    expect(manifest).not.toBeNull();
    expect(manifest.chunkCount).toBe(3);
    expect(chunkCountFor(manifest.totalBytes)).toBe(3);
    expect(await merkleRootOf(manifest.chunkDigestsHex, manifest)).toBe(site.rootHex);
    expect(await verifyManifest(manifest, site.rootHex)).toEqual({ accepted: true });
  });

  it('refuses a manifest against a different anchored root, or with a digest changed', async () => {
    expect((await verifyManifest(manifest, '0'.repeat(64))).accepted).toBe(false);
    const altered = { ...manifest, chunkDigestsHex: [...manifest.chunkDigestsHex] };
    altered.chunkDigestsHex[1] = 'f'.repeat(64);
    expect((await verifyManifest(altered, site.rootHex)).accepted).toBe(false);
    expect((await verifyManifest({ ...manifest, totalBytes: manifest.totalBytes + 300_000 }, site.rootHex)).accepted).toBe(false);
  });

  it('verifies every chunk by its Merkle path, opens it, and reassembles the reference bundle', async () => {
    const key = await publicSpaceKey(site.spaceId);
    const frames: Uint8Array[] = [];
    for (const [index, served] of site.chunks.entries()) {
      const chunk = decodeWireChunk(served.chunk)!;
      const proof = decodeWireProof(served.proof)!;
      expect(await verifyChunkAgainstRoot(chunk, proof, index, site.rootHex, manifest)).toEqual({ accepted: true });
      frames.push(await openChunk(chunk, key));
    }
    const bundle = reassemble(frames, manifest);
    expect(Buffer.from(bundle).equals(Buffer.from(referenceBundle()))).toBe(true);
  });

  it('refuses a tampered chunk before it is decrypted', async () => {
    const served = site.chunks[1]!;
    const tampered = decodeWireChunk({ ...served.chunk, cipherTextB64: tamperB64(served.chunk.cipherTextB64, 1000) })!;
    expect(tampered).not.toBeNull();
    const verdict = await verifyChunkAgainstRoot(tampered, served.proof, 1, site.rootHex, manifest);
    expect(verdict.accepted).toBe(false);
    expect(!verdict.accepted && verdict.reason).toMatch(/does not belong/);
    // And had it been opened anyway, GCM would refuse it too.
    await expect(openChunk(tampered, await publicSpaceKey(site.spaceId))).rejects.toThrow();
  });

  it('refuses a chunk offered at another index, a bad proof, and a proof with a spare element', async () => {
    const chunk0 = decodeWireChunk(site.chunks[0]!.chunk)!;
    expect((await verifyChunkAgainstRoot(chunk0, site.chunks[0]!.proof, 1, site.rootHex, manifest)).accepted).toBe(false);
    const badProof = [...site.chunks[0]!.proof];
    badProof[0] = 'a'.repeat(64);
    expect((await verifyChunkAgainstRoot(chunk0, badProof, 0, site.rootHex, manifest)).accepted).toBe(false);
    expect((await verifyChunkAgainstRoot(chunk0, [...site.chunks[0]!.proof, 'b'.repeat(64)], 0, site.rootHex, manifest)).accepted).toBe(false);
    expect((await verifyChunkAgainstRoot(chunk0, site.chunks[0]!.proof.slice(1), 0, site.rootHex, manifest)).accepted).toBe(false);
    // Chunk 2 is the promoted odd node: its path is shorter, and still exact.
    const chunk2 = decodeWireChunk(site.chunks[2]!.chunk)!;
    expect(site.chunks[2]!.proof.length).toBe(1);
    expect((await verifyChunkAgainstRoot(chunk2, site.chunks[2]!.proof, 2, site.rootHex, manifest)).accepted).toBe(true);
  });

  it('refuses wire chunks of the wrong size or alphabet, and over-long proofs', () => {
    const wire = site.chunks[0]!.chunk;
    expect(decodeWireChunk({ ...wire, cipherTextB64: wire.cipherTextB64.slice(4) })).toBeNull();
    expect(decodeWireChunk({ ...wire, cipherTextB64: `!${wire.cipherTextB64.slice(1)}` })).toBeNull();
    expect(decodeWireChunk({ ...wire, ivHex: 'zz' })).toBeNull();
    expect(decodeWireChunk({ ...wire, index: 3 })).toBeNull();
    expect(decodeWireChunk(null)).toBeNull();
    expect(decodeWireProof(Array.from({ length: 17 }, () => 'a'.repeat(64)))).toBeNull();
    expect(decodeWireProof(['A'.repeat(64)])).toBeNull();
    expect(decodeWireManifest({ ...site.manifest, chunkCount: 1025 })).toBeNull();
  });

  it('refuses a reassembly whose manifest length disagrees with the sealed length', async () => {
    const key = await publicSpaceKey(site.spaceId);
    const frames = await Promise.all(site.chunks.map((served) => openChunk(decodeWireChunk(served.chunk)!, key)));
    expect(() => reassemble(frames, { ...manifest, totalBytes: manifest.totalBytes - 1 })).toThrow(/sealed content says/);
    expect(() => reassemble(frames.slice(0, 2), manifest)).toThrow();
  });
});

describe('the read access request', () => {
  it('signs over the same payload bytes the reference builds', () => {
    expect(oortAccessPayload(site.access.draft as unknown as OortAccessDraft, site.access.chainBinding)).toBe(site.access.payload);
  });

  it('signs a request the door would accept, with a key that is never extractable', async () => {
    const reader = await ephemeralReader();
    expect(reader.address).toMatch(/^zk13str_[0-9a-f]{40}_[0-9a-f]{4}$/);
    const request = await reader.sign({ spaceId: site.spaceId, purpose: 'read', issuedAtMs: Date.now(), nonceHex: '0'.repeat(32) }, site.access.chainBinding);
    await expect(assertSignedRead(request, site.spaceId, site.access.chainBinding)).resolves.toBeUndefined();
    await expect(assertSignedRead({ ...request, issuedAtMs: request.issuedAtMs + 1 }, site.spaceId, site.access.chainBinding)).rejects.toThrow();
    // Only the declared fields: the door refuses any other (oort.ts:1312-1316).
    expect(Object.keys(request).sort()).toEqual(['authorization', 'issuedAtMs', 'nonceHex', 'purpose', 'reader', 'spaceId']);
  });
});
