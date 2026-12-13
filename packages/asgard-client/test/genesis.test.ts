// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { describe, expect, it } from 'vitest';
import { ASGARD, AsgardClient, AsgardError } from '../src/index.js';
import { GENESIS, OTHER, asgard, fakeFetch, genesisResult, ok, rpcMethod } from './fake-fetch.js';

const STATUS = {
  chainId: 1313, chainHeight: '37434', latestBlockHashHex: 'aa'.repeat(32),
  headProducedAtMs: 1795059442345, secondsSinceHead: 14, seatsOnRoll: 1313,
};

const genesisCalls = (calls: { body: unknown; url: string; method: string }[]): number =>
  calls.filter((c) => (c.body as { method?: string } | undefined)?.method === 'genesis'
    || (c.method === 'GET' && c.url.endsWith('/v1/genesis'))).length;

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AsgardError);
    return (error as AsgardError).code;
  }
  throw new Error('expected a rejection');
}

describe('ASGARD facts', () => {
  it('carries every URL from the plan', () => {
    expect(ASGARD).toEqual({
      chainId: 1313,
      genesisHashHex: GENESIS,
      rpcUrl: 'https://rpc.xplstr.org',
      courierUrl: 'https://wallet.xplstr.org/talk/rpc',
      apiUrl: 'https://api.xplstr.org',
      walletUrl: 'https://wallet.xplstr.org',
      explorerUrl: 'https://xplorer.xplstr.org',
      talkUrl: 'https://wallet.xplstr.org/talk/',
      hostlessGatewayUrl: 'https://hostless.xplstr.org',
    });
    expect(Object.isFrozen(ASGARD)).toBe(true);
  });
});

describe('verifyGenesis', () => {
  it('passes against the pinned genesis and chain id', async () => {
    const { fetch } = asgard();
    const client = new AsgardClient({ fetch });
    await expect(client.verifyGenesis()).resolves.toEqual({ chainId: 1313, genesisHashHex: GENESIS, chainBinding: GENESIS });
  });

  it.each([
    ['a foreign genesis', genesisResult({ genesisHashHex: OTHER, chainBinding: OTHER, identityChainBinding: OTHER })],
    ['a foreign chain id', genesisResult({ chainId: 1 })],
    ['a foreign chainBinding', genesisResult({ chainBinding: OTHER })],
    ['a foreign identityChainBinding', genesisResult({ identityChainBinding: OTHER })],
  ])('refuses %s, and every later call on that client refuses too', async (_name, genesis) => {
    const { fetch, calls } = asgard((req) => ok(req, STATUS), genesis);
    const client = new AsgardClient({ fetch });
    expect(await codeOf(client.verifyGenesis())).toBe('genesis-mismatch');
    const before = calls.length;
    expect(await codeOf(client.status())).toBe('genesis-mismatch');
    expect(await codeOf(client.rpc('getStatus'))).toBe('genesis-mismatch');
    expect(await codeOf(client.rest('/v1/status'))).toBe('genesis-mismatch');
    expect(await codeOf(client.verifyGenesis())).toBe('genesis-mismatch');
    expect(calls.length).toBe(before);
  });

  it('pins the identity binding to the chain binding when a node omits it', async () => {
    const { fetch } = asgard(undefined, genesisResult({ identityChainBinding: undefined }));
    await expect(new AsgardClient({ fetch }).verifyGenesis()).resolves.toMatchObject({ genesisHashHex: GENESIS });
  });

  it('answers shape for a genesis answer with no hash', async () => {
    const { fetch } = asgard(undefined, { chainId: 1313 });
    expect(await codeOf(new AsgardClient({ fetch }).verifyGenesis())).toBe('shape');
  });

  it('honours another pin when one is given', async () => {
    const { fetch } = asgard(undefined, genesisResult({ genesisHashHex: OTHER, chainBinding: OTHER, identityChainBinding: OTHER, chainId: 7 }));
    const client = new AsgardClient({ fetch, genesisHashHex: OTHER.toUpperCase(), chainId: 7 });
    await expect(client.verifyGenesis()).resolves.toMatchObject({ chainId: 7, genesisHashHex: OTHER });
  });

  it('asks once and caches the success', async () => {
    const { fetch, calls } = asgard((req) => ok(req, STATUS));
    const client = new AsgardClient({ fetch });
    await client.verifyGenesis();
    await client.status();
    await client.status();
    await client.verifyGenesis();
    expect(genesisCalls(calls)).toBe(1);
    expect(calls.length).toBe(3);
  });

  it('shares one in-flight check between concurrent first calls', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { fetch, calls } = fakeFetch(async (req) => {
      if (rpcMethod(req) === 'genesis') {
        await gate;
        return ok(req, genesisResult());
      }
      return ok(req, STATUS);
    });
    const client = new AsgardClient({ fetch });
    const all = Promise.all([client.status(), client.status(), client.verifyGenesis(), client.rpc('getStatus')]);
    await Promise.resolve();
    release();
    await all;
    expect(genesisCalls(calls)).toBe(1);
  });

  it('shares the verdict between clients on one fetch and one endpoint, and not across fetches', async () => {
    const a = asgard((req) => ok(req, STATUS));
    await new AsgardClient({ fetch: a.fetch }).status();
    await new AsgardClient({ fetch: a.fetch }).status();
    expect(genesisCalls(a.calls)).toBe(1);
    const b = asgard((req) => ok(req, STATUS));
    await new AsgardClient({ fetch: b.fetch }).status();
    expect(genesisCalls(b.calls)).toBe(1);
  });

  it('keeps a mismatch for a second client on the same fetch and endpoint', async () => {
    const { fetch, calls } = asgard(undefined, genesisResult({ chainId: 2 }));
    expect(await codeOf(new AsgardClient({ fetch }).verifyGenesis())).toBe('genesis-mismatch');
    expect(await codeOf(new AsgardClient({ fetch }).status())).toBe('genesis-mismatch');
    expect(genesisCalls(calls)).toBe(1);
  });

  it('forgets a failure that is not a mismatch, so the next call retries', async () => {
    let first = true;
    const { fetch, calls } = fakeFetch((req) => {
      if (rpcMethod(req) === 'genesis') {
        if (first) { first = false; return { status: 503, body: 'down' }; }
        return ok(req, genesisResult());
      }
      return ok(req, STATUS);
    });
    const client = new AsgardClient({ fetch });
    expect(await codeOf(client.status())).toBe('http');
    await expect(client.status()).resolves.toMatchObject({ chainHeight: '37434' });
    expect(genesisCalls(calls)).toBe(2);
  });

  it('pins the REST door with /v1/genesis before the first read, once', async () => {
    const { fetch, calls } = asgard((req) => ({ body: { path: new URL(req.url).pathname } }));
    const client = new AsgardClient({ fetch });
    await expect(client.rest('/v1/status')).resolves.toEqual({ path: '/v1/status' });
    await client.rest('/v1/live');
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.xplstr.org/v1/genesis', 'https://api.xplstr.org/v1/status', 'https://api.xplstr.org/v1/live',
    ]);
  });

  it('refuses REST reads from a door with a foreign genesis', async () => {
    const { fetch, calls } = fakeFetch((req) => ({ body: req.url.endsWith('/v1/genesis') ? genesisResult({ chainId: 9 }) : {} }));
    const client = new AsgardClient({ fetch });
    expect(await codeOf(client.rest('/v1/status'))).toBe('genesis-mismatch');
    expect(calls.length).toBe(1);
  });
});
