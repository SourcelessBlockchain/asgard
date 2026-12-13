// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { loadSiteWith } from '../src/load.js';
import { serialDoor } from '../src/serial-door.js';
import type { ResolverClient } from '../src/types.js';
import { fakeDoor, siteDoors, siteFixture, tamperB64 } from './helpers.js';

const site = siteFixture();
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function baseSpace(): Record<string, unknown> {
  return {
    spaceId: site.spaceId, creator: site.holder, creatorDomain: site.domain, visibility: 'public',
    priceMinor: '0', token: 'STR', manifestRootHex: site.rootHex, createdAtMs: 1, creatorDomainProved: true,
  };
}

describe('loadSite', () => {
  it('loads the reference-sealed site through both doors and verifies every file', async () => {
    const { chain, holder } = siteDoors();
    const loaded = await loadSiteWith(chain, 'STR.fixture', { holder });
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    const verified = loaded.site;
    expect(verified).toMatchObject({
      domain: 'STR.fixture', holder: site.holder, proved: true, spaceId: site.spaceId,
      manifestRootHex: site.rootHex, epoch: 0, bundleSha256: site.bundleSha256,
    });
    expect(verified.files.map((file) => ({ ...file }))).toEqual(site.entries);
    for (const source of site.sources) expect(sha(verified.bytes(source.path)!)).toBe(source.sha256);
    expect(Object.isFrozen(verified)).toBe(true);
    expect(holder.calls.filter((m) => m === 'spaceChunk')).toHaveLength(3);
    // The chain door is never asked for content.
    expect(chain.calls).not.toContain('spaceChunk');
    expect(chain.calls).not.toContain('spaceManifest');
  });

  it('refuses a tampered chunk with 502 and never serves it', async () => {
    const { chain, holder } = siteDoors({
      chunk: (index, served) => (index === 2 ? { ...served, chunk: { ...served.chunk, cipherTextB64: tamperB64(served.chunk.cipherTextB64, 77) } } : served),
    });
    const loaded = await loadSiteWith(chain, 'STR.fixture', { holder, concurrency: 1 });
    expect(loaded).toMatchObject({ ok: false, status: 502 });
    expect(!loaded.ok && loaded.reason).toMatch(/chunk 2 .* refused: chunk 2 does not belong/);
  });

  it('refuses a chunk from another position served in place of the asked one', async () => {
    const { chain, holder } = siteDoors({ chunk: (index, served) => (index === 1 ? structuredClone(site.chunks[0]!) : served) });
    expect(await loadSiteWith(chain, 'STR.fixture', { holder })).toMatchObject({ ok: false, status: 502 });
  });

  it('refuses a manifest that is not the anchored one with 502', async () => {
    const { chain, holder } = siteDoors({ manifest: (m) => ({ ...m, rootHex: 'e'.repeat(64) }) });
    expect(await loadSiteWith(chain, 'STR.fixture', { holder })).toMatchObject({ ok: false, status: 502 });
  });

  it('refuses when the doors disagree about the anchored root, with 503', async () => {
    const { chain, holder } = siteDoors({ holderSpace: { ...baseSpace(), manifestRootHex: 'd'.repeat(64) } });
    const loaded = await loadSiteWith(chain, 'STR.fixture', { holder });
    expect(loaded).toMatchObject({ ok: false, status: 503 });
    expect(!loaded.ok && loaded.reason).toMatch(/manifestRootHex/);
    expect(holder.calls).not.toContain('spaceManifest');
  });

  it('refuses when the holder door names another holder for the name, with 503', async () => {
    const { chain } = siteDoors();
    const { holder } = siteDoors({ holderOfName: 'zk13str_1111111111111111111111111111111111111111_1111' });
    expect(await loadSiteWith(chain, 'STR.fixture', { holder })).toMatchObject({ ok: false, status: 503 });
  });

  it('refuses a space that is private, priced, unproved, or of another domain or creator, with 409', async () => {
    const variants: Array<Record<string, unknown>> = [
      { visibility: 'private' },
      { priceMinor: '5' },
      { creatorDomainProved: false },
      { creatorDomain: 'STR.other' },
      { creator: 'zk13str_2222222222222222222222222222222222222222_2222' },
    ];
    for (const change of variants) {
      const { chain, holder } = siteDoors({ space: { ...baseSpace(), ...change } });
      const loaded = await loadSiteWith(chain, 'STR.fixture', { holder });
      expect(loaded, JSON.stringify(change)).toMatchObject({ ok: false, status: 409 });
    }
  });

  it('answers 404 when the name has published no site', async () => {
    const { chain, holder } = siteDoors({ space: null });
    expect(await loadSiteWith(chain, 'STR.fixture', { holder })).toMatchObject({ ok: false, status: 404 });
  });

  it('answers 503 when the holder says it does not hold the version yet', async () => {
    const { chain, holder } = siteDoors({ space: { ...baseSpace(), held: null } });
    expect(await loadSiteWith(chain, 'STR.fixture', { holder })).toMatchObject({ ok: false, status: 503 });
  });

  it('refuses a site larger than maxBytes with 502 before fetching a chunk', async () => {
    const { chain, holder } = siteDoors();
    const loaded = await loadSiteWith(chain, 'STR.fixture', { holder, maxBytes: 100_000 });
    expect(loaded).toMatchObject({ ok: false, status: 502 });
    expect(holder.calls).not.toContain('spaceChunk');
  });

  it('refuses a holder door on another chain with 502', async () => {
    const { chain } = siteDoors();
    const elsewhere = fakeDoor({}, 'ab'.repeat(32));
    expect(await loadSiteWith(chain, 'STR.fixture', { holder: elsewhere })).toMatchObject({ ok: false, status: 502 });
  });

  it('stops with 503 when cancelled, and when out of time', async () => {
    const { chain, holder } = siteDoors();
    const controller = new AbortController();
    controller.abort();
    expect(await loadSiteWith(chain, 'STR.fixture', { holder, signal: controller.signal })).toMatchObject({ ok: false, status: 503, reason: 'the load was cancelled' });
    const slow = fakeDoor({ findDomain: () => new Promise(() => {}) });
    const timed = await loadSiteWith(slow, 'STR.fixture', { holder, timeoutMs: 50 });
    expect(timed).toMatchObject({ ok: false, status: 503 });
    expect(!timed.ok && timed.reason).toMatch(/in time/);
  });

  it('signs each access request just before it is sent through a serial door, not when it is queued', async () => {
    const { chain, holder } = siteDoors();
    const seen: Array<{ issuedAtMs: number; sentAtMs: number; doneAtMs: number }> = [];
    const slow: ResolverClient = {
      verifyGenesis: () => holder.verifyGenesis(),
      async rpc<T>(method: string, params?: Record<string, unknown>): Promise<T> {
        const sentAtMs = Date.now();
        const answer = await holder.rpc<T>(method, params);
        if (method === 'spaceManifest' || method === 'spaceChunk') {
          await new Promise((resolve) => setTimeout(resolve, 40));
          seen.push({ issuedAtMs: (params!.request as { issuedAtMs: number }).issuedAtMs, sentAtMs, doneAtMs: Date.now() });
        }
        return answer;
      },
    };
    const loaded = await loadSiteWith(chain, 'STR.fixture', { holder: serialDoor(slow), concurrency: 4 });
    expect(loaded.ok).toBe(true);
    expect(seen).toHaveLength(4); // the manifest and three chunks
    for (let i = 1; i < seen.length; i += 1) {
      // Signed only after the request ahead of it had its answer: no time spent waiting in the queue.
      expect(seen[i]!.issuedAtMs).toBeGreaterThanOrEqual(seen[i - 1]!.doneAtMs);
    }
  });

  it('leaves nothing queued at a serial door once the load is cancelled', async () => {
    const { chain, holder } = siteDoors();
    const controller = new AbortController();
    const slow: ResolverClient = {
      verifyGenesis: () => holder.verifyGenesis(),
      async rpc<T>(method: string, params?: Record<string, unknown>): Promise<T> {
        if (method === 'spaceChunk') {
          // The other lanes queue behind this request while it is in flight; then the load stops.
          await new Promise((resolve) => setTimeout(resolve, 30));
          controller.abort();
        }
        return holder.rpc<T>(method, params);
      },
    };
    const loaded = await loadSiteWith(chain, 'STR.fixture', { holder: serialDoor(slow), concurrency: 4, signal: controller.signal });
    expect(loaded).toMatchObject({ ok: false, status: 503, reason: 'the load was cancelled' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    // The first chunk was in flight when the load stopped; the other lanes' requests were never sent.
    expect(holder.calls.filter((m) => m === 'spaceChunk')).toHaveLength(1);
  });

  it('refuses with 503 when the serial door is busy', async () => {
    const { chain, holder } = siteDoors();
    const stuck: ResolverClient = {
      verifyGenesis: () => holder.verifyGenesis(),
      rpc: <T>(method: string, params?: Record<string, unknown>): Promise<T> =>
        (method === 'blocked' ? new Promise<T>(() => {}) : holder.rpc<T>(method, params)),
    };
    const door = serialDoor(stuck);
    const blockers = Array.from({ length: 65 }, () => door.rpc('blocked'));
    void blockers;
    const loaded = await loadSiteWith(chain, 'STR.fixture', { holder: door });
    expect(loaded).toMatchObject({ ok: false, status: 503 });
    expect(!loaded.ok && loaded.reason).toMatch(/the holder door is busy/);
  });
});
