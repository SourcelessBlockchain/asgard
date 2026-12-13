// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * Refusals that arrive as something other than a JSON-RPC envelope, against a stubbed `fetch`.
 *
 * Every case here was reproduced on 2026-11-28 against the shipped client: the wallet proxy's 403
 * and 429 bodies carry `error` as a SENTENCE, and the client read it as an object and threw
 * `RpcError code 0 "refused"`, dropping the words and the `Retry-After`; an HTTP 500 answering `{}`
 * resolved as `undefined`, a success with no value; and a refused GET dropped the body, so `/ready`
 * said "HTTP 503" and not why.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { Client, MethodNotFound, NotDelivered, OutcomeUnknown, RpcError } from '../src/client.js';
import { REFUSED_CODE, REFUSED_STATUS, retryAfterOf } from '../src/transport.js';

/** A client whose every request is answered with `status`, `body` and `headers`. No socket. */
function answering(status, body, headers = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return new Client('https://node.test', {
    fetch: async () => new Response(raw, { status, headers: { 'content-type': 'application/json', ...headers } }),
  });
}

const WALLET_403 = { error: 'this wallet forwards only the methods its page calls, and deployContract is not one of them' };
const WALLET_429 = { error: 'this wallet is answering too many calls from your address. Try again in 7 s. That call was not sent to the node.' };

describe('a refusal written as a sentence', () => {
  it('is an RpcError carrying the sentence and the HTTP status, never "refused (code 0)"', async () => {
    const node = answering(403, WALLET_403);
    await assert.rejects(() => node.call('deployContract', {}), (error) => {
      assert.ok(error instanceof RpcError);
      assert.ok(!(error instanceof OutcomeUnknown) && !(error instanceof NotDelivered));
      assert.equal(error.code, -1);
      assert.equal(error.rpcMessage, WALLET_403.error);
      assert.equal(error.httpStatus, 403);
      assert.equal(error.retryAfterMs, undefined);
      return true;
    });
  });

  it('keeps the wait a 429 asked for, from Retry-After', async () => {
    const node = answering(429, WALLET_429, { 'retry-after': '7' });
    await assert.rejects(() => node.getStatus(), (error) => {
      assert.ok(error instanceof RpcError);
      assert.equal(error.httpStatus, 429);
      assert.equal(error.retryAfterMs, 7000);
      assert.match(error.message, /Try again in 7 s/);
      return true;
    });
  });
});

describe('an envelope refusal', () => {
  it("prefers the node's exact retryAfterMs to the rounded header", async () => {
    const node = answering(429, {
      jsonrpc: '2.0', id: null,
      error: { code: -32000, message: 'this address is calling faster than its budget allows', data: { retryAfterMs: 1500 } },
    }, { 'retry-after': '2' });
    await assert.rejects(() => node.getStatus(), (error) => {
      assert.equal(error.code, -32000);
      assert.equal(error.httpStatus, 429);
      assert.equal(error.retryAfterMs, 1500);
      assert.deepEqual(error.data, { retryAfterMs: 1500 });
      return true;
    });
  });

  it('still names what the node answers when it does not answer the verb, with the status', async () => {
    const node = answering(200, {
      jsonrpc: '2.0', id: 1,
      error: { code: -32601, message: "there is no method 'blockRange' on this endpoint", data: { methods: ['getStatus'] } },
    });
    await assert.rejects(() => node.call('blockRange', {}), (error) => {
      assert.ok(error instanceof MethodNotFound);
      assert.deepEqual(error.available, ['getStatus']);
      assert.equal(error.httpStatus, 200);
      return true;
    });
  });
});

describe('an answer with neither a result nor an error', () => {
  it('on a status that is not 2xx is an unknown outcome, not a success', async () => {
    const node = answering(500, {});
    await assert.rejects(() => node.getStatus(), (error) => {
      assert.ok(error instanceof OutcomeUnknown);
      assert.equal(error.retrySafe, true);
      assert.match(error.message, /HTTP 500 with neither a result nor an error/);
      return true;
    });
  });

  it('for a write says do not sign it again', async () => {
    const node = answering(502, {});
    await assert.rejects(() => node.call('submitTransaction', { record: {} }), (error) => {
      assert.ok(error instanceof OutcomeUnknown);
      assert.equal(error.retrySafe, false);
      assert.match(error.message, /Do not sign it again/);
      return true;
    });
  });

  it('leaves a null result a null result', async () => {
    const node = answering(200, { jsonrpc: '2.0', id: 1, result: null });
    assert.equal(await node.call('blockByHeight', { height: 9 }), null);
  });
});

describe('a refused GET', () => {
  it('carries the body: the reason a node gave for not being ready, and its status', async () => {
    const node = answering(503, { ready: false, reason: 'this node is 412 blocks behind its peers' });
    await assert.rejects(() => node.health(), (error) => {
      assert.ok(error instanceof RpcError);
      assert.equal(error.httpStatus, 503);
      assert.match(error.message, /GET \/health was refused with HTTP 503: this node is 412 blocks behind/);
      assert.deepEqual(error.data, { ready: false, reason: 'this node is 412 blocks behind its peers' });
      return true;
    });
  });

  it('carries a body that is not JSON as text, and the wait it asked for', async () => {
    const node = answering(429, 'slow down', { 'retry-after': '3' });
    await assert.rejects(() => node.health(), (error) => {
      assert.match(error.message, /HTTP 429: slow down/);
      assert.equal(error.data, 'slow down');
      assert.equal(error.retryAfterMs, 3000);
      return true;
    });
  });
});

describe('retryAfterOf', () => {
  it('reads seconds and an HTTP date, and invents nothing from a header that is neither', () => {
    const headers = (value) => new Headers(value === undefined ? {} : { 'retry-after': value });
    const now = Date.parse('2026-11-28T12:00:00Z');
    assert.equal(retryAfterOf(undefined, headers('5'), now), 5000);
    assert.equal(retryAfterOf(undefined, headers('Sat, 28 Nov 2026 12:00:04 GMT'), now), 4000);
    assert.equal(retryAfterOf(undefined, headers('soon'), now), undefined);
    assert.equal(retryAfterOf(undefined, headers(undefined), now), undefined);
    assert.equal(retryAfterOf({ retryAfterMs: 250 }, headers('9'), now), 250);
  });
});

// ---- which non-envelope refusals mean "not taken" ---------------------------

const ROOT = new URL('../../../', import.meta.url);

/** The wallet's 502 when the node behind it gave no answer: `unansweredBody`, `src/wallet/gna-fate.ts`. */
const WALLET_502_UNKNOWN = {
  error: 'this wallet could not reach the node behind it: socket hang up. Whether it arrived is not known: check before sending it again.',
  delivered: 'unknown',
};
const WALLET_502_NEVER = {
  error: 'this wallet could not reach the node behind it: connect ECONNREFUSED 127.0.0.1:8083. That request was not sent.',
  delivered: 'never',
};

describe('a refusal that is not an envelope is read by its status', () => {
  it("is held to the wallet's own list of statuses that mean not taken", async (t) => {
    const { readFile } = await import('node:fs/promises');
    const { existsSync } = await import('node:fs');
    if (!existsSync(new URL('src/wallet/gna-fate.ts', ROOT))) return t.skip('node source is not in this repository; checked in the SourceLess Chain repository');
    const fate = await readFile(new URL('src/wallet/gna-fate.ts', ROOT), 'utf8');
    const listed = /FATE_REFUSED_STATUS = new Set\(\[([0-9, ]+)\]\)/.exec(fate);
    assert.ok(listed, 'FATE_REFUSED_STATUS was not found in src/wallet/gna-fate.ts');
    const wallet = listed[1].split(',').map((part) => Number(part.trim())).sort((a, b) => a - b);
    assert.deepEqual([...REFUSED_STATUS].sort((a, b) => a - b), wallet);
  });

  it("is held to the wallet's own list of JSON-RPC codes that mean not taken", async (t) => {
    const { readFile } = await import('node:fs/promises');
    const { existsSync } = await import('node:fs');
    if (!existsSync(new URL('src/wallet/gna-fate.ts', ROOT))) return t.skip('node source is not in this repository; checked in the SourceLess Chain repository');
    const fate = await readFile(new URL('src/wallet/gna-fate.ts', ROOT), 'utf8');
    const listed = /FATE_REFUSED_CODE = new Set\(\[([-0-9, ]+)\]\)/.exec(fate);
    assert.ok(listed, 'FATE_REFUSED_CODE was not found in src/wallet/gna-fate.ts');
    const wallet = listed[1].split(',').map((part) => Number(part.trim())).sort((a, b) => a - b);
    assert.deepEqual([...REFUSED_CODE].sort((a, b) => a - b), wallet);
  });

  it("believes delivered: 'never' only on a 502, as the wallet does", async () => {
    const node = answering(500, WALLET_502_NEVER);
    await assert.rejects(() => node.call('submitTransaction', { record: {} }), (error) => {
      assert.ok(error instanceof OutcomeUnknown);
      assert.equal(error.retrySafe, false);
      return true;
    });
  });

  it("reads the wallet's 502 'Whether it arrived is not known' on a transfer as unknown, never as refused", async () => {
    const node = answering(502, WALLET_502_UNKNOWN);
    await assert.rejects(() => node.call('submitTransaction', { record: {} }), (error) => {
      assert.ok(error instanceof OutcomeUnknown);
      assert.equal(error.retrySafe, false);
      assert.equal(error.httpStatus, 502);
      assert.match(error.message, /Whether it arrived is not known/);
      assert.match(error.message, /Do not sign it again/);
      return true;
    });
  });

  it("reads the wallet's 502 for a node it never reached as not delivered", async () => {
    const node = answering(502, WALLET_502_NEVER);
    await assert.rejects(() => node.call('submitTransaction', { record: {} }), (error) => {
      assert.ok(error instanceof NotDelivered);
      assert.equal(error.retrySafe, true);
      assert.equal(error.httpStatus, 502);
      return true;
    });
  });

  it('reads a sentence on any status outside the list as unknown, a read included', async () => {
    for (const status of [200, 408, 409, 500, 503]) {
      const node = answering(status, { error: 'something went wrong' });
      await assert.rejects(() => node.getStatus(), (error) => {
        assert.ok(error instanceof OutcomeUnknown, `HTTP ${status}`);
        assert.equal(error.retrySafe, true);
        assert.equal(error.httpStatus, status);
        return true;
      });
    }
  });
});

/**
 * The cases the two clients are held to agree on, one table in each test file. `then` is the class
 * thrown, or `result` for an answer that resolves; `code` is the RpcError code where there is one.
 */
const AGREEMENT = [
  { status: 200, body: { jsonrpc: '2.0', id: 1, error: {} }, then: 'OutcomeUnknown' },
  { status: 400, body: { jsonrpc: '2.0', id: 1, error: {} }, then: 'RpcError', code: -1 },
  { status: 200, body: { jsonrpc: '2.0', id: 1, error: 0, result: 'r' }, then: 'result', value: 'r' },
  { status: 200, body: { jsonrpc: '2.0', id: 1, error: null, result: 'r' }, then: 'result', value: 'r' },
  { status: 500, body: { jsonrpc: '2.0', id: 1, error: 0 }, then: 'OutcomeUnknown' },
  { status: 200, body: { jsonrpc: '2.0', id: 1, error: { code: 'abc', message: 'm' } }, then: 'RpcError', code: -1 },
  { status: 200, body: { jsonrpc: '2.0', id: 1, error: { code: '-32602', message: 'm' } }, then: 'RpcError', code: -32602 },
  { status: 200, body: { jsonrpc: '2.0', id: 1, error: { code: 1.5, message: 'm' } }, then: 'RpcError', code: -1 },
  { status: 200, body: { jsonrpc: '2.0', id: 1, error: { message: 'm' } }, then: 'RpcError', code: 0 },
  { status: 502, body: { jsonrpc: '2.0', id: 1, error: { code: -32001, message: 'm' } }, then: 'RpcError', code: -32001 },
  // A state write's envelope is held to the wallet's rule: refused only on a refused status, or on
  // a 200 with one of the codes a node answers a call it did not take with.
  { method: 'submitTransaction', status: 200, body: { jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'm' } }, then: 'RpcError', code: -32602 },
  { method: 'submitTransaction', status: 200, body: { jsonrpc: '2.0', id: 1, error: { code: -32001, message: 'm' } }, then: 'RpcError', code: -32001 },
  { method: 'submitTransaction', status: 200, body: { jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'm' } }, then: 'OutcomeUnknown', retrySafe: false, httpStatus: 200 },
  { method: 'submitTransaction', status: 200, body: { jsonrpc: '2.0', id: 1, error: { message: 'm' } }, then: 'OutcomeUnknown', retrySafe: false },
  { method: 'submitTransaction', status: 500, body: { jsonrpc: '2.0', id: 1, error: { code: -32001, message: 'm' } }, then: 'OutcomeUnknown', retrySafe: false, httpStatus: 500 },
  { method: 'submitTransaction', status: 429, body: { jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'm' } }, then: 'RpcError', code: -32603 },
  { method: 'submitTransaction', status: 200, body: { jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'm' } }, then: 'MethodNotFound', code: -32601 },
  { method: 'submitTransaction', status: 431, body: { error: 'request header fields too large' }, then: 'RpcError', code: -1 },
];

describe('the cases the JavaScript and Python clients agree on', () => {
  for (const [index, row] of AGREEMENT.entries()) {
    const method = row.method ?? 'getStatus';
    it(`case ${index}: ${method} HTTP ${row.status} ${JSON.stringify(row.body.error)} -> ${row.then}`, async () => {
      const node = answering(row.status, row.body);
      if (row.then === 'result') {
        assert.equal(await node.call(method, {}), row.value);
        return;
      }
      await assert.rejects(() => node.call(method, {}), (error) => {
        assert.equal(error.name, row.then);
        if (row.code !== undefined) assert.equal(error.code, row.code);
        if (row.retrySafe !== undefined) assert.equal(error.retrySafe, row.retrySafe);
        if (row.httpStatus !== undefined) assert.equal(error.httpStatus, row.httpStatus);
        return true;
      });
    });
  }

  it('reads Retry-After only as whole ASCII seconds or an IMF-fixdate in GMT', () => {
    // A plain getter: a header a fetch Headers cannot even hold (a non-Latin-1 digit) is still asked about.
    const headers = (value) => ({ get: (name) => (name === 'retry-after' ? value : null) });
    const now = Date.parse('2026-11-28T12:00:00Z');
    assert.equal(retryAfterOf(undefined, headers(' 5 '), now), 5000);
    assert.equal(retryAfterOf(undefined, headers('Saturday, 28-Nov-26 12:00:04 GMT'), now), undefined);
    assert.equal(retryAfterOf(undefined, headers('Sat, 28 Nov 2026 12:00:04 +0000'), now), undefined);
    assert.equal(retryAfterOf(undefined, headers('Sat, 28 Nov 2026 12:00:04 -0000'), now), undefined);
    assert.equal(retryAfterOf(undefined, headers('2026-11-28T12:00:04Z'), now), undefined);
    assert.equal(retryAfterOf(undefined, headers('٣'), now), undefined);
    assert.equal(retryAfterOf(undefined, headers('-1'), now), undefined);
  });
});
