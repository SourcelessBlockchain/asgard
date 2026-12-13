// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { describe, expect, it } from 'vitest';
import { AsgardClient, AsgardError, MAX_RPC_BATCH, rpcErrorCode } from '../src/index.js';
import { asgard, GENESIS, genesisResult, OTHER, rpcMethod, type SeenRequest } from './fake-fetch.js';

const A1 = 'zk13str_c4fbb229f29f9c2e8bfaf59e526bcc869dc9df4d_e222';
const A2 = 'zk13str_0123456789abcdef0123456789abcdef01234567_abcd';

type Call = { jsonrpc: string; id: number; method: string; params: Record<string, unknown> };

const batchOf = (req: SeenRequest): Call[] | undefined => (Array.isArray(req.body) ? (req.body as Call[]) : undefined);

/** Iris's answer to a batch: one reply per call, in whatever order `reply` builds them. */
const answering = (reply: (call: Call) => unknown) => (req: SeenRequest) => {
  const calls = batchOf(req);
  if (calls === undefined) return { status: 500, body: { error: 'not a batch' } };
  return { body: calls.map(reply) };
};

describe('rpcBatch: one JSON-RPC batch on the Iris door', () => {
  it('sends one POST with every call, after the genesis pin, and answers in the order asked', async () => {
    const { fetch, calls } = asgard(answering((c) => ({ jsonrpc: '2.0', id: c.id, result: { asked: c.params } })));
    const client = new AsgardClient({ fetch });
    const out = await client.rpcBatch([
      { method: 'domainOf', params: { address: A1 } },
      { method: 'findDomain', params: { domain: 'STR.liam' } },
    ]);
    expect(rpcMethod(calls[0]!)).toBe('genesis');
    expect(calls).toHaveLength(2);
    const sent = batchOf(calls[1]!)!;
    expect(sent.map((c) => c.method)).toEqual(['domainOf', 'findDomain']);
    expect(new Set(sent.map((c) => c.id)).size).toBe(2);
    expect(calls[1]).toMatchObject({ method: 'POST', url: 'https://rpc.xplstr.org', credentials: 'omit', redirect: 'error' });
    expect(out).toEqual([
      { ok: true, value: { asked: { address: A1 } } },
      { ok: true, value: { asked: { domain: 'STR.liam' } } },
    ]);
  });

  it('matches answers by id, not by position', async () => {
    const { fetch } = asgard((req) => ({
      body: batchOf(req)!.map((c) => ({ jsonrpc: '2.0', id: c.id, result: c.params['address'] })).reverse(),
    }));
    const out = await new AsgardClient({ fetch }).rpcBatch([
      { method: 'domainOf', params: { address: A1 } },
      { method: 'domainOf', params: { address: A2 } },
    ]);
    expect(out.map((o) => (o.ok ? o.value : null))).toEqual([A1, A2]);
  });

  it('gives each refused call its own rpc error, with the wait the door asked for', async () => {
    const { fetch } = asgard(answering((c) => (c.params['address'] === A2
      ? { jsonrpc: '2.0', id: c.id, error: { code: -32000, message: 'slow down', data: { retryAfterMs: 1500 } } }
      : { jsonrpc: '2.0', id: c.id, result: { address: A1, domain: null } })));
    const out = await new AsgardClient({ fetch }).rpcBatch([
      { method: 'domainOf', params: { address: A1 } },
      { method: 'domainOf', params: { address: A2 } },
    ]);
    expect(out[0]).toEqual({ ok: true, value: { address: A1, domain: null } });
    const refused = out[1]!;
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error).toBeInstanceOf(AsgardError);
    expect(rpcErrorCode(refused.error)).toBe(-32000);
    expect(refused.error.detail).toMatchObject({ method: 'domainOf', data: { retryAfterMs: 1500 } });
  });

  it('says which call got no answer, or a broken one, without failing the others', async () => {
    const { fetch } = asgard((req) => {
      const [first, second, third] = batchOf(req)!;
      return { body: [
        { jsonrpc: '2.0', id: first!.id, result: 1 },
        { jsonrpc: '1.0', id: second!.id, result: 2 },
        { jsonrpc: '2.0', id: third!.id + 100, result: 3 },
      ] };
    });
    const out = await new AsgardClient({ fetch }).rpcBatch([
      { method: 'getStatus' }, { method: 'getStatus' }, { method: 'getStatus' },
    ]);
    expect(out[0]).toEqual({ ok: true, value: 1 });
    expect(out[1]).toMatchObject({ ok: false, error: { code: 'shape' } });
    expect(out[2]).toMatchObject({ ok: false, error: { code: 'shape' } });
  });

  it('rejects whole when the HTTP request fails, carrying the status and the wait', async () => {
    const { fetch } = asgard(() => ({ status: 429, headers: { 'retry-after': '3' }, body: { error: 'busy', retryAfterMs: 2500 } }));
    const error = await new AsgardClient({ fetch }).rpcBatch([{ method: 'getStatus' }]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AsgardError);
    expect((error as AsgardError).detail).toMatchObject({ status: 429, retryAfter: '3', retryAfterMs: 2500 });
  });

  it('rejects whole when the door answers a single error in place of the batch', async () => {
    const { fetch } = asgard(() => ({ body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'a batch may carry at most 20 calls' } } }));
    const error = await new AsgardClient({ fetch }).rpcBatch([{ method: 'getStatus' }]).catch((e: unknown) => e);
    expect(rpcErrorCode(error)).toBe(-32600);
  });

  it(`refuses an empty batch, one past ${MAX_RPC_BATCH} calls, and a bad method, before sending anything`, async () => {
    const { fetch, calls } = asgard();
    const client = new AsgardClient({ fetch });
    await expect(client.rpcBatch([])).rejects.toThrow(RangeError);
    await expect(client.rpcBatch(Array.from({ length: MAX_RPC_BATCH + 1 }, () => ({ method: 'getStatus' })))).rejects.toThrow(RangeError);
    await expect(client.rpcBatch([{ method: 'no spaces' }])).rejects.toThrow(TypeError);
    await expect(client.rpcBatch([{ method: 'x', params: [] as unknown as Record<string, unknown> }])).rejects.toThrow(TypeError);
    expect(calls).toHaveLength(0);
  });

  it('sends nothing to an endpoint on another chain', async () => {
    const { fetch, calls } = asgard(undefined, genesisResult({ genesisHashHex: OTHER }));
    const error = await new AsgardClient({ fetch }).rpcBatch([{ method: 'getStatus' }]).catch((e: unknown) => e);
    expect((error as AsgardError).code).toBe('genesis-mismatch');
    expect(calls.filter((c) => batchOf(c) !== undefined)).toHaveLength(0);
    expect(GENESIS).not.toBe(OTHER);
  });
});

describe('domainsOf and findDomains: the typed batch reads', () => {
  it('checks each answer as domainOf and findDomain do, one outcome per input', async () => {
    const { fetch, calls } = asgard(answering((c) => {
      if (c.method === 'domainOf') {
        return c.params['address'] === A1
          ? { jsonrpc: '2.0', id: c.id, result: { address: A1, domain: 'STR.liam' } }
          : { jsonrpc: '2.0', id: c.id, result: { address: 7 } };
      }
      return { jsonrpc: '2.0', id: c.id, result: { domain: c.params['domain'], standing: 'held', summary: 's', holder: A1, proved: true } };
    }));
    const client = new AsgardClient({ fetch });
    const reverse = await client.domainsOf([A1, A2]);
    expect(reverse[0]).toEqual({ ok: true, value: { address: A1, domain: 'STR.liam' } });
    expect(reverse[1]).toMatchObject({ ok: false, error: { code: 'shape' } });

    const forward = await client.findDomains(['str.liam']);
    expect(forward[0]).toMatchObject({ ok: true, value: { domain: 'STR.liam', standing: 'held', proved: true } });
    const sent = calls.flatMap((c) => batchOf(c) ?? []);
    expect(sent.find((c) => c.method === 'findDomain')?.params).toEqual({ domain: 'STR.liam' });
  });

  it("refuses a malformed input as that call's own error and still asks the others", async () => {
    const { fetch, calls } = asgard(answering((c) => ({ jsonrpc: '2.0', id: c.id, result: c.method === 'domainOf'
      ? { address: c.params['address'], domain: null }
      : { domain: c.params['domain'], standing: 'available', summary: 's', holder: null, proved: false } })));
    const client = new AsgardClient({ fetch });
    const reverse = await client.domainsOf(['', A1]);
    expect(reverse[0]).toMatchObject({ ok: false });
    expect(reverse[0]?.ok === false && reverse[0].error).toBeInstanceOf(TypeError);
    expect(reverse[1]).toEqual({ ok: true, value: { address: A1, domain: null } });

    const forward = await client.findDomains(['str://1337', 'STR.liam']);
    expect(forward[0]?.ok === false && forward[0].error).toBeInstanceOf(RangeError);
    expect(forward[1]).toMatchObject({ ok: true, value: { domain: 'STR.liam' } });
    const sent = calls.flatMap((c) => batchOf(c) ?? []);
    expect(sent.map((c) => c.params)).toEqual([{ address: A1 }, { domain: 'STR.liam' }]);
  });

  it('sends nothing when every input is malformed', async () => {
    const { fetch, calls } = asgard();
    const out = await new AsgardClient({ fetch }).domainsOf(['']);
    expect(out).toHaveLength(1);
    expect(out[0]?.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it(`refuses more than ${MAX_RPC_BATCH} inputs whole`, async () => {
    const { fetch } = asgard();
    await expect(new AsgardClient({ fetch }).domainsOf(Array.from({ length: MAX_RPC_BATCH + 1 }, () => A1))).rejects.toThrow(RangeError);
  });

  it('answers an empty list with an empty list and sends nothing', async () => {
    const { fetch, calls } = asgard();
    const client = new AsgardClient({ fetch });
    expect(await client.domainsOf([])).toEqual([]);
    expect(await client.findDomains([])).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});
