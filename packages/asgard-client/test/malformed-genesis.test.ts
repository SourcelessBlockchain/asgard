// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AsgardClient, AsgardError } from '../src/index.js';
import { asgard, fakeFetch, genesisResult, ok, rpcMethod } from './fake-fetch.js';

const codeOf = async (p: Promise<unknown>): Promise<string | undefined> => {
  try {
    await p;
    return undefined;
  } catch (error) {
    return error instanceof AsgardError ? error.code : String(error);
  }
};

describe('a malformed genesis answer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is forgotten at once unless the client is told to hold it', async () => {
    const { fetch, calls } = asgard(undefined, { chainId: 1313 });
    const client = new AsgardClient({ fetch });
    expect(await codeOf(client.status())).toBe('shape');
    expect(await codeOf(client.status())).toBe('shape');
    expect(calls).toHaveLength(2);
  });

  it('is held for the time given, on both doors, so no read asks it again by itself', async () => {
    const { fetch, calls } = asgard(undefined, { chainId: 1313 });
    const client = new AsgardClient({ fetch, holdMalformedGenesisMs: 60_000 });
    for (let i = 0; i < 4; i += 1) {
      expect(await codeOf(client.status())).toBe('shape');
      expect(await codeOf(client.rest('/v1/status'))).toBe('shape');
    }
    expect(calls).toHaveLength(2);
    vi.advanceTimersByTime(59_999);
    expect(await codeOf(client.status())).toBe('shape');
    expect(calls).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(await codeOf(client.status())).toBe('shape');
    expect(calls).toHaveLength(3);
  });

  it('is asked again when a person asks, and the answer then stands', async () => {
    let bad = true;
    const { fetch } = fakeFetch((req) => (rpcMethod(req) === 'genesis' ? ok(req, bad ? { chainId: 1313 } : genesisResult()) : ok(req, null)));
    const client = new AsgardClient({ fetch, holdMalformedGenesisMs: 60_000 });
    expect(await codeOf(client.verifyGenesis())).toBe('shape');
    bad = false;
    expect(await codeOf(client.verifyGenesis())).toBe('shape');
    client.recheckGenesis();
    expect(await codeOf(client.verifyGenesis())).toBeUndefined();
  });

  it('a mismatch is not undone by asking again', async () => {
    const { fetch, calls } = asgard(undefined, genesisResult({ chainId: 2 }));
    const client = new AsgardClient({ fetch, holdMalformedGenesisMs: 60_000 });
    expect(await codeOf(client.verifyGenesis())).toBe('genesis-mismatch');
    client.recheckGenesis();
    vi.advanceTimersByTime(600_000);
    expect(await codeOf(client.verifyGenesis())).toBe('genesis-mismatch');
    expect(calls).toHaveLength(1);
  });

  it('a timeout or a refused connection is still forgotten at once', async () => {
    let calls = 0;
    const { fetch } = fakeFetch(() => {
      calls += 1;
      return 'fail';
    });
    const client = new AsgardClient({ fetch, holdMalformedGenesisMs: 60_000 });
    expect(await codeOf(client.status())).toBe('unavailable');
    expect(await codeOf(client.status())).toBe('unavailable');
    expect(calls).toBe(2);
  });

  it('refuses a hold that is not a whole number of milliseconds', () => {
    expect(() => new AsgardClient({ fetch: asgard().fetch, holdMalformedGenesisMs: -1 })).toThrow(TypeError);
    expect(() => new AsgardClient({ fetch: asgard().fetch, holdMalformedGenesisMs: 1.5 })).toThrow(TypeError);
  });
});

describe('the wait a busy door writes in its body', () => {
  it('is handed on from the whole body, whichever door wrote it', async () => {
    const heidrun = asgard(() => ({ status: 429, body: { error: 'x'.repeat(900), retryAfterMs: 4_200 } }));
    const rest = await new AsgardClient({ fetch: heidrun.fetch }).rest('/v1/status').catch((e: unknown) => e);
    expect(rest).toMatchObject({ code: 'http', detail: { status: 429, retryAfterMs: 4_200 } });
    const iris = asgard((req) => ({ status: 429, body: { jsonrpc: '2.0', id: (req.body as { id: unknown }).id, error: { code: -32000, message: 'slow', data: { retryAfterMs: 2_100 } } } }));
    const rpc = await new AsgardClient({ fetch: iris.fetch }).status().catch((e: unknown) => e);
    expect(rpc).toMatchObject({ code: 'http', detail: { status: 429, retryAfterMs: 2_100 } });
  });

  it('is left out when it is not a positive number', async () => {
    for (const retryAfterMs of ['5', -1, null, 0]) {
      const { fetch } = asgard(() => ({ status: 429, body: { error: 'x', retryAfterMs } }));
      const error = await new AsgardClient({ fetch }).rest('/v1/status').catch((e: unknown) => e);
      expect((error as AsgardError).detail).not.toHaveProperty('retryAfterMs');
    }
  });
});
