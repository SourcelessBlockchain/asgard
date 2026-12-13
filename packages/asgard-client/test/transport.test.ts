// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { describe, expect, it } from 'vitest';
import { AsgardClient, AsgardError, DOMAIN_STANDINGS, RPC_ERROR, TX_PHASES, httpStatus, rpcErrorCode } from '../src/index.js';
import { asgard, ok, rpcMethod, type SeenRequest } from './fake-fetch.js';

async function caught(promise: Promise<unknown>): Promise<AsgardError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AsgardError);
    return error as AsgardError;
  }
  throw new Error('expected a rejection');
}

const id = (req: SeenRequest): unknown => (req.body as { id: unknown }).id;

describe('the request', () => {
  it('is JSON-RPC 2.0 over POST, content-type only, no credentials, no redirects', async () => {
    const { fetch, calls } = asgard((req) => ok(req, { x: 1 }));
    await new AsgardClient({ fetch }).rpc('parameters', { a: 1n });
    const call = calls[1]!;
    expect(call.url).toBe('https://rpc.xplstr.org');
    expect(call.method).toBe('POST');
    expect(call.headers).toEqual({ 'content-type': 'application/json' });
    expect(call.credentials).toBe('omit');
    expect(call.redirect).toBe('error');
    expect(call.body).toMatchObject({ jsonrpc: '2.0', method: 'parameters', params: { a: '1' } });
    expect(typeof id(call)).toBe('number');
    expect(id(calls[0]!)).not.toBe(id(call));
  });

  it('GETs REST with no headers and no credentials', async () => {
    const { fetch, calls } = asgard(() => ({ body: {} }));
    await new AsgardClient({ fetch }).rest('/v1/blocks?from=1&count=2');
    expect(calls[1]).toMatchObject({ method: 'GET', url: 'https://api.xplstr.org/v1/blocks?from=1&count=2', headers: {}, credentials: 'omit' });
  });

  it.each(['/status', 'v1/status', '/v1/../admin', '/v1//x', '/v1/a b', '/v1/a#b', '/v1/a\\b', '/v2/x'])(
    'refuses the REST path %j before any request',
    async (path) => {
      const { fetch, calls } = asgard();
      await expect(new AsgardClient({ fetch }).rest(path)).rejects.toBeInstanceOf(TypeError);
      expect(calls.length).toBe(0);
    },
  );

  it.each([
    '/v1/%2e%2e/admin', '/v1/%2E%2E/admin', '/v1/%2e%2E/admin', '/v1/.%2e/admin', '/v1/%2E./admin',
    '/v1/%2e/status', '/v1/%2E', '/v1/x/%2e%2e', '/v1/a%2fb', '/v1/a%2Fb', '/v1/%2f%2fx', '/v1/a%5cb', '/v1/a%5Cb',
  ])(
    'refuses the percent-encoded REST path %j before any request',
    async (path) => {
      const { fetch, calls } = asgard();
      await expect(new AsgardClient({ fetch }).rest(path)).rejects.toBeInstanceOf(TypeError);
      expect(calls.length).toBe(0);
    },
  );

  it('accepts an encoded dot inside a name and an encoded slash in the query', async () => {
    const { fetch, calls } = asgard(() => ({ body: {} }));
    const client = new AsgardClient({ fetch });
    await client.rest('/v1/names/STR%2eliam');
    await client.rest('/v1/search?q=a%2Fb%2e%2e');
    expect(calls.slice(1).map((c) => c.url)).toEqual([
      'https://api.xplstr.org/v1/names/STR%2eliam',
      'https://api.xplstr.org/v1/search?q=a%2Fb%2e%2e',
    ]);
  });

  it('refuses plain http to another host, and a URL with credentials', () => {
    expect(() => new AsgardClient({ rpcUrl: 'http://rpc.example' })).toThrow(TypeError);
    expect(() => new AsgardClient({ apiUrl: 'https://u:p@api.example' })).toThrow(TypeError);
    expect(() => new AsgardClient({ rpcUrl: 'http://127.0.0.1:8083', fetch: asgard().fetch })).not.toThrow();
    expect(() => new AsgardClient({ timeoutMs: 0 })).toThrow(TypeError);
    expect(() => new AsgardClient({ genesisHashHex: 'zz' })).toThrow(TypeError);
  });

  it('posts to the courier door when it is the rpcUrl', async () => {
    const { fetch, calls } = asgard((req) => ok(req, null));
    await new AsgardClient({ fetch, rpcUrl: 'https://wallet.xplstr.org/talk/rpc/' }).space('s1');
    expect(calls.map((c) => c.url)).toEqual(['https://wallet.xplstr.org/talk/rpc', 'https://wallet.xplstr.org/talk/rpc']);
    expect(calls[1]!.body).toMatchObject({ method: 'space', params: { spaceId: 's1' } });
  });
});

describe('error mapping', () => {
  it('maps a JSON-RPC error to rpc, carrying code, message and data', async () => {
    const { fetch } = asgard((req) => ({
      body: { jsonrpc: '2.0', id: id(req), error: { code: -32601, message: "there is no method 'nope'", data: { methods: ['getStatus'] } } },
    }));
    const error = await caught(new AsgardClient({ fetch }).rpc('nope'));
    expect(error.code).toBe('rpc');
    expect(error.detail).toEqual({ code: -32601, message: "there is no method 'nope'", data: { methods: ['getStatus'] }, method: 'nope' });
    expect(rpcErrorCode(error)).toBe(RPC_ERROR.methodNotFound);
    expect(error.message).toContain('-32601');
  });

  it('accepts an error answered with id null (a refusal the node could not tie to a request)', async () => {
    const { fetch } = asgard(() => ({ body: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse' } } }));
    expect(rpcErrorCode(await caught(new AsgardClient({ fetch }).rpc('x')))).toBe(-32700);
  });

  it('maps a status outside 2xx to http, with the body, the inner RPC error and retry-after', async () => {
    const { fetch } = asgard((req) => ({
      status: 429,
      headers: { 'retry-after': '2' },
      body: { jsonrpc: '2.0', id: id(req), error: { code: -32000, message: 'slow down', data: { retryAfterMs: 2000 } } },
    }));
    const error = await caught(new AsgardClient({ fetch }).rpc('getStatus'));
    expect(error.code).toBe('http');
    expect(httpStatus(error)).toBe(429);
    expect(error.detail).toMatchObject({ status: 429, retryAfter: '2', rpcError: { code: -32000, message: 'slow down' } });
    expect(rpcErrorCode(error)).toBeUndefined();
  });

  it('maps a REST 404 to http', async () => {
    const { fetch } = asgard(() => ({ status: 404, body: { error: 'no block at that height' } }));
    const error = await caught(new AsgardClient({ fetch }).rest('/v1/block/height/99999999'));
    expect(error.code).toBe('http');
    expect(httpStatus(error)).toBe(404);
    expect(error.message).toContain('no block at that height');
  });

  it.each<[string, (req: SeenRequest) => { status?: number; body?: unknown }]>([
    ['a body that is not JSON', () => ({ body: '<html>proxy</html>' })],
    ['an answer with a different id', (req) => ({ body: { jsonrpc: '2.0', id: Number(id(req)) + 1, result: 1 } })],
    ['an answer with no id', () => ({ body: { jsonrpc: '2.0', result: 1 } })],
    ['an answer with neither result nor error', (req) => ({ body: { jsonrpc: '2.0', id: id(req) } })],
    ['an answer that is not JSON-RPC 2.0', (req) => ({ body: { id: id(req), result: 1 } })],
    ['an array', () => ({ body: [] })],
    ['an error with no numeric code', (req) => ({ body: { jsonrpc: '2.0', id: id(req), error: { message: 'x' } } })],
    ['an error answered to another id', (req) => ({ body: { jsonrpc: '2.0', id: Number(id(req)) + 5, error: { code: -32001, message: 'x' } } })],
  ])('maps %s to shape', async (_name, reply) => {
    const { fetch } = asgard(reply);
    expect((await caught(new AsgardClient({ fetch }).rpc('getStatus'))).code).toBe('shape');
  });

  it('maps a REST body that is not JSON to shape', async () => {
    const { fetch } = asgard(() => ({ body: 'not json' }));
    expect((await caught(new AsgardClient({ fetch }).rest('/v1/status'))).code).toBe('shape');
  });

  it('times out a request that never answers, via the abort signal', async () => {
    const { fetch, calls } = asgard(() => 'hang');
    const started = Date.now();
    const error = await caught(new AsgardClient({ fetch, timeoutMs: 50 }).rpc('getStatus'));
    expect(error.code).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(calls[1]!.signal?.aborted).toBe(true);
  });

  it('times out the genesis check itself', async () => {
    const { fetch } = asgard((req) => ok(req, 1));
    const hanging = ((input: unknown, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) as { method?: string } : {};
      if (body.method === 'genesis') {
        return new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
      }
      return fetch(input as string, init);
    }) as typeof globalThis.fetch;
    expect((await caught(new AsgardClient({ fetch: hanging, timeoutMs: 30 }).status())).code).toBe('timeout');
  });

  it('maps a network failure to unavailable', async () => {
    const { fetch } = asgard(() => 'fail');
    expect((await caught(new AsgardClient({ fetch }).rpc('getStatus'))).code).toBe('unavailable');
  });
});

describe('typed wrappers', () => {
  const ADDRESS = 'zk13str_c4fbb229f29f9c2e8bfaf59e526bcc869dc9df4d_e222';

  it('status checks the fields it types as required', async () => {
    const good = { chainId: 1313, chainHeight: '5', latestBlockHashHex: 'a', headProducedAtMs: 1, secondsSinceHead: 2, seatsOnRoll: 3 };
    await expect(new AsgardClient({ fetch: asgard((req) => ok(req, good)).fetch }).status()).resolves.toEqual(good);
    const bad = { ...good, chainHeight: 5 };
    expect((await caught(new AsgardClient({ fetch: asgard((req) => ok(req, bad)).fetch }).status())).code).toBe('shape');
  });

  it('balances keeps every amount a string', async () => {
    const answer = {
      address: ADDRESS,
      ledgers: [{ token: 'STR', balanceMinor: '10020000000000000', availableMinor: '20000000000000', lockedMinor: '10000000000000000', transferable: true }],
      settledNonce: '0', nextNonce: '0',
    };
    const { fetch, calls } = asgard((req) => ok(req, answer));
    await expect(new AsgardClient({ fetch }).balances(ADDRESS)).resolves.toEqual(answer);
    expect(calls[1]!.body).toMatchObject({ method: 'balances', params: { address: ADDRESS } });
    const bad = { ...answer, ledgers: [{ ...answer.ledgers[0], balanceMinor: 1.5 }] };
    expect((await caught(new AsgardClient({ fetch: asgard((req) => ok(req, bad)).fetch }).balances(ADDRESS))).code).toBe('shape');
  });

  it('nonce answers queued as a string', async () => {
    const { fetch } = asgard((req) => ok(req, { address: ADDRESS, settled: '4', next: '6', queued: 2 }));
    await expect(new AsgardClient({ fetch }).nonce(ADDRESS)).resolves.toEqual({ address: ADDRESS, settled: '4', next: '6', queued: '2' });
  });

  it("transaction passes 'unknown' through as a phase, not an error", async () => {
    const unknown = { txId: '00', phase: 'unknown', settledForGood: false, render: 'unknown to this node', confirmations: { status: 'unknown', reason: 'r' } };
    await expect(new AsgardClient({ fetch: asgard((req) => ok(req, unknown)).fetch }).transaction('00')).resolves.toMatchObject({ phase: 'unknown' });
  });

  it('transaction passes a phase this client does not know through as a string, so a new chain phase hides nothing', async () => {
    const later = { txId: '00', phase: 'rejected', settledForGood: false, render: 'refused by the chain' };
    await expect(new AsgardClient({ fetch: asgard((req) => ok(req, later)).fetch }).transaction('00')).resolves.toEqual(later);
    expect(TX_PHASES).toEqual(['queued', 'settled', 'final', 'diverged', 'abandoned', 'unknown']);
    expect(TX_PHASES).not.toContain('rejected');
    for (const phase of [7, null, '', ['final']]) {
      const bad = { ...later, phase };
      expect((await caught(new AsgardClient({ fetch: asgard((req) => ok(req, bad)).fetch }).transaction('00'))).code, JSON.stringify(phase)).toBe('shape');
    }
  });

  it('block and blocks send decimal-string heights and bound the count', async () => {
    const { fetch, calls } = asgard((req) => ok(req, rpcMethod(req) === 'blockRange' ? { blocks: [{ h: 1 }], nextHeight: '2' } : null));
    const client = new AsgardClient({ fetch });
    await expect(client.block(10n)).resolves.toBeNull();
    await expect(client.blocks(1, 1)).resolves.toEqual([{ h: 1 }]);
    await expect(client.blockRange(2n ** 70n, 50)).resolves.toEqual({ blocks: [{ h: 1 }], nextHeight: '2' });
    expect(calls.slice(1).map((c) => c.body)).toMatchObject([
      { method: 'blockByHeight', params: { height: '10' } },
      { method: 'blockRange', params: { fromHeight: '1', count: 1 } },
      { method: 'blockRange', params: { fromHeight: '1180591620717411303424', count: 50 } },
    ]);
    await expect(client.blocks(1, 0)).rejects.toBeInstanceOf(RangeError);
    await expect(client.blocks(1, 51)).rejects.toBeInstanceOf(RangeError);
    await expect(client.block(-1)).rejects.toBeInstanceOf(RangeError);
    await expect(client.block(1.5)).rejects.toBeInstanceOf(RangeError);
  });

  it('findDomain never sends an address-form string: a str:// address that names no site is refused locally', async () => {
    const finding = { asked: 'STR.str.liam', domain: 'STR.str.liam', standing: 'free', summary: 's', holder: null, proved: false };
    const { fetch, calls } = asgard((req) => ok(req, finding));
    const client = new AsgardClient({ fetch });
    for (const address of ['str://1337', 'str://0xdeadbeef/x', 'str://liam.1/', 'str://0.0.5.57/', 'str://STR.1337/', 'str://li am/', 'str://']) {
      await expect(client.findDomain(address)).rejects.toBeInstanceOf(RangeError);
    }
    await expect(client.findDomain('str://1337')).rejects.toThrow(
      'STR.1337 has no str:// address: browsers read a name that is all numbers, or that ends in a number part, as a network address. It cannot be opened in STR4TUS yet.',
    );
    await expect(client.findDomain('str://STR.1337/')).rejects.toThrow('STR.STR.1337 has no str:// address');
    expect(calls).toHaveLength(0);
    // The identifier is the host exactly: str://str.liam is STR.str.liam.
    await client.findDomain('str://str.liam/');
    const sent = calls.map((c) => (c.body as { method?: string; params?: unknown })).filter((b) => b.method === 'findDomain');
    expect(sent.map((b) => b.params)).toEqual([{ domain: 'STR.str.liam' }]);
  });

  it('findDomain asks with the normalised name, and checks the standing', async () => {
    const finding = { asked: 'STR.liam', domain: 'STR.liam', standing: 'held', summary: 's', holder: ADDRESS, proved: true };
    const { fetch, calls } = asgard((req) => ok(req, finding));
    const client = new AsgardClient({ fetch });
    await expect(client.findDomain('str://liam/index.html')).resolves.toEqual(finding);
    await client.findDomain('liam.str');
    expect(calls.slice(1).map((c) => (c.body as { params: unknown }).params)).toEqual([{ domain: 'STR.liam' }, { domain: 'liam.str' }]);
    for (const standing of [3, null, '', { held: true }]) {
      const bad = { ...finding, standing };
      expect((await caught(new AsgardClient({ fetch: asgard((req) => ok(req, bad)).fetch }).findDomain('STR.liam'))).code, JSON.stringify(standing)).toBe('shape');
    }
  });

  it('findDomain passes a standing this client does not know through as a string, which is not held', async () => {
    const later = { asked: 'STR.liam', domain: 'STR.liam', standing: 'frozen', summary: 's', holder: ADDRESS, proved: true };
    const found = await new AsgardClient({ fetch: asgard((req) => ok(req, later)).fetch }).findDomain('STR.liam');
    expect(found).toEqual(later);
    expect(found.standing === 'held').toBe(false);
    expect(DOMAIN_STANDINGS).toEqual(['invalid', 'available', 'booked', 'held', 'cooldown', 'barred']);
  });

  it('domainOf answers the address and its domain or null', async () => {
    const { fetch } = asgard((req) => ok(req, { address: ADDRESS, domain: null }));
    await expect(new AsgardClient({ fetch }).domainOf(ADDRESS)).resolves.toEqual({ address: ADDRESS, domain: null });
  });

  it('refuses an empty argument before any request', async () => {
    const { fetch, calls } = asgard();
    const client = new AsgardClient({ fetch });
    await expect(client.balances('')).rejects.toBeInstanceOf(TypeError);
    await expect(client.rpc('bad method')).rejects.toBeInstanceOf(TypeError);
    expect(calls.length).toBe(0);
  });
});
