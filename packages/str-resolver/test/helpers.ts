// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { deriveAddress } from '@sourceless/sdk/crypto';

import { arrayBufferOf, fromHex, subtle, utf8Encode } from '../src/bytes.js';
import { oortAccessPayload, type OortAccessRequest } from '../src/oort.js';
import type { ResolverClient } from '../src/types.js';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

export interface WireChunkFixture {
  chunk: Record<string, unknown> & { cipherTextB64: string };
  proof: string[];
}

export interface SiteFixture {
  domain: string;
  holder: string;
  spaceId: string;
  publicSpaceKey: string;
  rootHex: string;
  bundleSha256: string;
  entries: Array<{ length: number; path: string; sha256: string; type: string }>;
  manifest: { suite: string; spaceId: string; epoch: number; chunkCount: number; totalBytes: number; chunkDigestsHex: string[]; rootHex: string };
  chunks: WireChunkFixture[];
  access: { chainBinding: string; draft: Record<string, unknown>; payload: string };
  sources: Array<{ path: string; sha256: string; length: number }>;
}

export const GENESIS = '1cf8655125cc1bbbc0ca06a491f53775499785c349b4d0f5748d5ea170e517bf';

export function siteFixture(): SiteFixture {
  return JSON.parse(readFileSync(join(fixtures, 'reference-site.json'), 'utf8')) as SiteFixture;
}

export function referenceBundle(): Uint8Array {
  return new Uint8Array(readFileSync(join(fixtures, 'reference-site.bundle')));
}

export interface RefusalCase { name: string; refused: boolean; reason?: string; bytesB64?: string; remake?: string }

export function refusalCases(): RefusalCase[] {
  return JSON.parse(readFileSync(join(fixtures, 'reference-refusals.json'), 'utf8')) as RefusalCase[];
}

export type Handler = (params: Record<string, unknown>) => unknown;

/** A door that answers from a table, pinned to the Asgard genesis, counting what it was asked. */
export function fakeDoor(handlers: Record<string, Handler>, genesis = GENESIS): ResolverClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async verifyGenesis() {
      return { chainId: 1313, genesisHashHex: genesis, chainBinding: genesis };
    },
    async rpc<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      calls.push(method);
      const handler = handlers[method];
      if (handler === undefined) throw Object.assign(new Error(`unknown method ${method}`), { code: 'rpc' });
      return (await handler(params)) as T;
    },
  };
}

/** What the live space door would check of a read request (oort.ts:1294-1418), enough to fail a bad one. */
export async function assertSignedRead(raw: unknown, spaceId: string, chainBinding = GENESIS): Promise<void> {
  const request = raw as OortAccessRequest;
  if (request.purpose !== 'read' || request.spaceId !== spaceId) throw new Error('not a read of this space');
  if (!/^[0-9a-f]{32}$/.test(request.nonceHex)) throw new Error('bad nonce');
  if (Math.abs(Date.now() - request.issuedAtMs) > 120_000) throw new Error('stale');
  const { authorization, ...draft } = request;
  const key = await subtle().importKey('raw', arrayBufferOf(fromHex(authorization.publicKeyHex)), { name: 'Ed25519' }, false, ['verify']);
  const ok = await subtle().verify('Ed25519', key, arrayBufferOf(fromHex(authorization.signatureHex)), arrayBufferOf(utf8Encode(oortAccessPayload(draft, chainBinding))));
  if (!ok) throw new Error('the signature does not verify over this request and chain');
  if (await deriveAddress(authorization.publicKeyHex) !== request.reader.id) throw new Error('signed by somebody else');
}

export interface SiteDoors {
  chain: ReturnType<typeof fakeDoor>;
  holder: ReturnType<typeof fakeDoor>;
}

/**
 * A chain door and a holder door for the fixture site, honest by default. `space` overrides the
 * space answer on both doors, `holderSpace` on the holder door only; `chunk` rewrites one served chunk.
 */
export function siteDoors(options: {
  space?: Record<string, unknown> | null;
  holderSpace?: Record<string, unknown> | null;
  chunk?: (index: number, served: WireChunkFixture) => WireChunkFixture;
  manifest?: (manifest: Record<string, unknown>) => unknown;
  holderOfName?: string | null;
  provedOf?: string | null;
  findDomain?: Record<string, unknown>;
} = {}): SiteDoors {
  const site = siteFixture();
  const space = options.space === undefined ? {
    spaceId: site.spaceId,
    creator: site.holder,
    creatorDomain: site.domain,
    visibility: 'public',
    priceMinor: '0',
    token: 'STR',
    manifestRootHex: site.rootHex,
    createdAtMs: 1,
    creatorDomainProved: true,
  } : options.space;
  const names: Record<string, Handler> = {
    findDomain: ({ domain }) => (domain === site.domain ? (options.findDomain ?? {
      asked: domain, domain, standing: 'held', holder: site.holder, proved: true,
    }) : { asked: domain, domain, standing: 'free', holder: null, proved: false }),
    domainHolder: ({ domain }) => ({ domain, holder: domain === site.domain ? (options.holderOfName === undefined ? site.holder : options.holderOfName) : null }),
    domainOf: ({ address }) => ({ address, domain: address === site.holder ? (options.provedOf === undefined ? site.domain : options.provedOf) : null }),
  };
  const chain = fakeDoor({ ...names, space: ({ spaceId }) => (spaceId === site.spaceId ? space : null) });
  const holderSpace = options.holderSpace === undefined ? space : options.holderSpace;
  const holder = fakeDoor({
    ...names,
    space: ({ spaceId }) => (spaceId === site.spaceId ? holderSpace : null),
    spaceManifest: async ({ request }) => {
      await assertSignedRead(request, site.spaceId);
      const manifest = options.manifest ? options.manifest({ ...site.manifest }) : site.manifest;
      return { spaceId: site.spaceId, manifest, missing: [], anchoredRootHex: site.rootHex };
    },
    spaceChunk: async ({ request, epoch, index }) => {
      await assertSignedRead(request, site.spaceId);
      if (epoch !== 0 || typeof index !== 'number') throw new Error('no such chunk');
      const held = site.chunks[index];
      if (held === undefined) throw new Error('no such chunk');
      const served = options.chunk ? options.chunk(index, structuredClone(held)) : held;
      return { spaceId: site.spaceId, chunk: served.chunk, proof: served.proof, anchoredRootHex: site.rootHex };
    },
  });
  return { chain, holder };
}

/** Flips one base64 character of a chunk's ciphertext to another valid one. */
export function tamperB64(b64: string, at: number): string {
  const c = b64[at]!;
  return `${b64.slice(0, at)}${c === 'A' ? 'B' : 'A'}${b64.slice(at + 1)}`;
}
