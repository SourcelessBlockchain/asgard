// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * "Nothing was sent" is a claim about the past, and it may only be made when it is true.
 *
 * **The defect this file exists because of.** Every transport failure used to read
 * `could not reach …: Nothing was sent`, including a timeout that fired AFTER the node had the
 * transfer and a connection reset while the answer was on its way back. A caller who believed it
 * called `send` again; `send` read the node's nonce, which the first transfer had already moved,
 * signed a SECOND transfer at the next nonce, and paid twice. Nothing in either answer was false
 * about the socket, and the money moved twice anyway.
 *
 * So there are two failures now and they are different classes:
 *
 *  - {@link NotDelivered}: the request provably never left - a refused connection, a name that
 *    does not resolve, a certificate refused before a byte of the request was written. Retrying
 *    is safe.
 *  - {@link OutcomeUnknown}: the request may have arrived. A retry must not sign anything new;
 *    {@link Client#submitTransactionOnce} asks where the SAME record got to and re-posts only that
 *    record, so the chain's own nonce rule makes a second payment impossible.
 *
 * Sockets, where a socket is needed, are opened on 61750-61799 only.
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { inspect } from 'node:util';

import * as crypto from '../src/crypto.js';
import {
  Client, NonceConflict, NotDelivered, OutcomeUnknown, RpcError,
} from '../src/client.js';
import { isStateWrite, retryCostOf } from '../src/transport.js';
import { CAPTURED, LIVE_GENESIS } from './stub.mjs';

const PORTS = Array.from({ length: 50 }, (_, index) => 61750 + index);

const networkError = (code) => {
  const cause = Object.assign(new Error(`connect ${code} 127.0.0.1:61799`), { code });
  return new TypeError('fetch failed', { cause });
};

/**
 * A fetch whose answer to each method is a SCRIPT: one behaviour per call, the last repeating.
 *
 * A behaviour is a value (answered as `result`), `{ error }` (answered as a JSON-RPC refusal), or a
 * function that throws or returns a `Response` - which is how a refused connection, a reset and a
 * cut-off body are produced without a network.
 */
function scripted(script) {
  const sent = [];
  const used = {};
  const fetch = async (_url, init) => {
    const request = JSON.parse(init.body);
    sent.push(request);
    const steps = script[request.method] ?? [CAPTURED[request.method]];
    const index = Math.min(used[request.method] ?? 0, steps.length - 1);
    used[request.method] = (used[request.method] ?? 0) + 1;
    const step = steps[index];
    if (typeof step === 'function') return step(init);
    const body = step && typeof step === 'object' && 'error' in step
      ? { jsonrpc: '2.0', id: request.id, error: step.error }
      : { jsonrpc: '2.0', id: request.id, result: step };
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { fetch, sent, posts: (method) => sent.filter((r) => r.method === method) };
}

const refused = () => { throw networkError('ECONNREFUSED'); };
const reset = () => { throw networkError('ECONNRESET'); };

async function signedTransfer(nonce = 4n) {
  const keys = await crypto.deriveKeypairFromSeed('js-delivery-test');
  const to = (await crypto.deriveKeypairFromSeed('js-delivery-payee')).address;
  const record = await crypto.signTransaction({
    from: keys.address,
    to,
    amountMinor: 1_000n,
    tokenType: 'STR',
    purpose: 'transfer',
    nonce,
    timestampMs: 1_700_000_000_000,
    publicKeyHex: keys.publicKeyHex,
  }, keys.privateKeyHex, 31337, LIVE_GENESIS);
  return { keys, to, record };
}

async function listenInRange(handler) {
  for (const port of PORTS) {
    const server = http.createServer(handler);
    const bound = await new Promise((resolve) => {
      server.once('error', () => resolve(false));
      server.listen(port, '127.0.0.1', () => resolve(true));
    });
    if (bound) return { server, port };
  }
  throw new Error('no free port in 61750-61799');
}

describe('a transport failure says whether the request left', () => {
  it('says nothing was sent when the connection was refused', async () => {
    const node = new Client('https://node.test', { fetch: async () => refused() });
    await assert.rejects(() => node.getStatus(), (error) => {
      assert.ok(error instanceof NotDelivered);
      assert.ok(error instanceof RpcError, 'still an RpcError, so existing handlers keep working');
      assert.equal(error.retrySafe, true);
      assert.match(error.message, /Nothing was sent/);
      return true;
    });
  });

  it('does NOT say nothing was sent when a reset could have come after delivery', async () => {
    const node = new Client('https://node.test', { fetch: async () => reset() });
    const { record } = await signedTransfer();
    await assert.rejects(() => node.submitTransaction(record), (error) => {
      assert.ok(error instanceof OutcomeUnknown);
      // A write whose outcome is unknown is exactly the one a blind retry pays twice for.
      assert.equal(error.retrySafe, false);
      assert.doesNotMatch(error.message, /Nothing was sent/);
      assert.match(error.message, /Do not sign it again/);
      return true;
    });
    // A read whose outcome is unknown costs nothing to ask again, and says so.
    await assert.rejects(() => node.getStatus(), (error) => {
      assert.ok(error instanceof OutcomeUnknown);
      assert.equal(error.retrySafe, true);
      return true;
    });
  });

  it('treats a failure with no cause as unknown, because a browser gives none', async () => {
    // `TypeError: Failed to fetch` is what a browser says for a refused port AND for a connection
    // dropped after the request was written. One string for both cannot prove nothing was sent.
    const node = new Client('https://node.test', { fetch: async () => { throw new TypeError('Failed to fetch'); } });
    await assert.rejects(() => node.getStatus(), OutcomeUnknown);
  });

  it('treats a timeout as unknown: the node may be working on it', async () => {
    // MEASURED 2026-09-19 against a live node: `nonce` answered in 0.05 s, 21 s and 39 s on
    // consecutive calls. A submit that times out at 15 s has very often ARRIVED.
    const node = new Client('https://node.test', {
      timeoutMs: 20,
      fetch: (_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
    });
    await assert.rejects(() => node.getStatus(), (error) => {
      assert.ok(error instanceof OutcomeUnknown);
      assert.match(error.message, /20 ms/);
      return true;
    });
  });

  it('treats an answer cut off after its headers as unknown: the node certainly had it', async () => {
    const node = new Client('https://node.test', {
      fetch: async () => new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"jsonrpc":"2.0",'));
          controller.error(new Error('terminated'));
        },
      }), { status: 200 }),
    });
    await assert.rejects(() => node.getStatus(), OutcomeUnknown);
  });

  it('treats a body that is not JSON-RPC as unknown, and still quotes it', async () => {
    // A proxy's 502 page can arrive after the node behind it accepted the write.
    const node = new Client('https://node.test', {
      fetch: async () => new Response('<html><body>502 Bad Gateway</body></html>', { status: 502 }),
    });
    await assert.rejects(() => node.getStatus(), (error) => {
      assert.ok(error instanceof OutcomeUnknown);
      assert.match(error.message, /502 Bad Gateway/);
      assert.match(error.message, /not JSON-RPC/);
      return true;
    });
  });
});

describe('a request that cannot be written is refused before the wire', () => {
  it('says nothing was sent when a parameter cannot be serialised, and never calls fetch', async () => {
    // A BigInt where the wire wants a decimal string used to throw inside the fetch block, and the
    // TypeError was dressed as "the connection failed ... may have reached the node, do not sign
    // it again" about a request that was never built, let alone sent.
    let fetched = 0;
    const node = new Client('http://127.0.0.1:20999', { fetch: async () => { fetched += 1; return refused(); } });
    await assert.rejects(() => node.submitTransaction({ id: 'x', amountMinor: 1n }), (error) => {
      assert.ok(error instanceof TypeError, `a TypeError, not ${error?.name}`);
      assert.ok(!(error instanceof OutcomeUnknown));
      assert.match(error.message, /submitTransaction/);
      assert.match(error.message, /Nothing was sent/);
      assert.doesNotMatch(error.message, /may have reached/);
      return true;
    });
    assert.equal(fetched, 0, 'nothing may be handed to fetch');
  });
});

describe('the same classification over a real socket', () => {
  it('reads a refused port as not delivered', async () => {
    // Bind, learn the port, close it: nothing listens there for the call that follows.
    const { server, port } = await listenInRange((_req, res) => res.end());
    await new Promise((resolve) => server.close(resolve));
    const node = new Client(`http://127.0.0.1:${port}`);
    await assert.rejects(() => node.getStatus(), NotDelivered);
  });

  it('reads a connection dropped after the request arrived as unknown', async () => {
    let arrived = 0;
    const { server, port } = await listenInRange((req) => {
      req.resume();
      req.on('end', () => { arrived += 1; req.socket.destroy(); });
    });
    try {
      const node = new Client(`http://127.0.0.1:${port}`);
      await assert.rejects(() => node.getStatus(), OutcomeUnknown);
      // The point of the class: the request DID arrive, and "Nothing was sent" would have lied.
      assert.equal(arrived, 1);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('a read the node prices as a write is not called safe to repeat', () => {
  // Found by an independent review: retry safety was decided by the method name alone, so a cut-off
  // answer to `spaceHolders { whoHolds: true }` said "It is a read, so asking again is safe" while
  // the node prices that call as a write and asks its peers over the wire (`src/network/iris.ts`).
  // The answer here is the reviewer's reproduction: 200, content-length 500, 28 bytes, closed.
  const cutAt28 = (req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': '500' });
      res.write('{"jsonrpc":"2.0","id":1,"result":{}}'.slice(0, 28), () => res.socket.destroy());
    });
  };

  async function cutOff(ask) {
    const { server, port } = await listenInRange(cutAt28);
    try {
      const node = new Client(`http://127.0.0.1:${port}`);
      let caught;
      await assert.rejects(() => ask(node), (error) => { caught = error; return error instanceof OutcomeUnknown; });
      return caught;
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  const SPACE = 'a'.repeat(64);
  const NONCE = 'b'.repeat(64);

  it('keeps a plain spaceHolders safe to ask again', async () => {
    const error = await cutOff((node) => node.spaceHolders(SPACE));
    assert.equal(error.retrySafe, true);
    assert.match(error.message, /It is a read, so asking again is safe/);
  });

  it('does not call spaceHolders with whoHolds safe: it may have asked the node\'s peers', async () => {
    const error = await cutOff((node) => node.spaceHolders(SPACE, undefined, true));
    assert.equal(error.retrySafe, false);
    assert.doesNotMatch(error.message, /It is a read/);
    assert.match(error.message, /may have asked this node's peers/);
    assert.match(error.message, /spends another write from this caller's limit/);
  });

  it('does not call spaceManifest with prove safe: it may have spent one of the node\'s proofs', async () => {
    const error = await cutOff((node) => node.spaceManifest({ spaceId: SPACE }, 0, undefined, { proveNonceHex: NONCE }));
    assert.equal(error.retrySafe, false);
    assert.doesNotMatch(error.message, /It is a read/);
    assert.match(error.message, /may have spent one of this node's signed proofs/);
    assert.match(error.message, /spends another write from this caller's limit/);
  });

  it('keeps the error it is re-attached to just as unsafe', async () => {
    const error = await cutOff((node) => node.spaceHolders(SPACE, undefined, true));
    assert.equal(error.about({ id: 'x', from: 'y', nonce: 1 }).retrySafe, false);
  });
});

describe('every read the node prices as a write is not called safe to repeat', () => {
  // Found by an independent review: six verbs the node prices as writes still said "It is a read,
  // so asking again is safe". Each is `cost: 'write'` in `src/network/iris.ts`, charged against the
  // caller's write limit whatever its params, so a retry loop built on `retrySafe` spent it.
  const SPACE = 'a'.repeat(64);
  const PRICED = {
    spaceFetch: (node) => node.spaceFetch({ spaceId: SPACE }),
    spaceManifest: (node) => node.spaceManifest({ spaceId: SPACE }, 0),
    spaceChunk: (node) => node.spaceChunk({ spaceId: SPACE }, 0, 0),
    spaceEnvelope: (node) => node.spaceEnvelope({ spaceId: SPACE }),
    courierFetch: (node) => node.courierFetch({ domain: 'STR.x' }),
    talkBoardRead: (node) => node.talkBoardRead({ boardId: 'b' }),
  };

  it('gives each a retry cost whatever its params', () => {
    for (const method of Object.keys(PRICED)) {
      assert.notEqual(retryCostOf(method, {}), undefined, method);
      assert.notEqual(retryCostOf(method, undefined), undefined, method);
    }
  });

  it('does not call a cut-off answer to any of them safe', async () => {
    for (const [method, ask] of Object.entries(PRICED)) {
      const fetch = async () => {
        throw new TypeError('fetch failed', { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });
      };
      await assert.rejects(() => ask(new Client('https://node.test', { fetch })), (error) => {
        assert.ok(error instanceof OutcomeUnknown, `${method}: ${error}`);
        assert.equal(error.retrySafe, false, method);
        assert.doesNotMatch(error.message, /It is a read/);
        assert.match(error.message, /spends another write from this caller's limit/);
        assert.equal(error.about({ id: 'x' }).retrySafe, false);
        return true;
      });
    }
  });

  it('keeps the proof-specific cost for a manifest with a proof', () => {
    assert.match(retryCostOf('spaceManifest', { prove: 'b'.repeat(64) }), /may have spent one of this node's signed proofs/);
  });

  it('leaves nothing the catalogue prices as a write called safe here', async (t) => {
    const { readFile } = await import('node:fs/promises');
    const catalogue = new URL('../../../src/network/iris.ts', import.meta.url);
    const { existsSync } = await import('node:fs');
    if (!existsSync(catalogue)) return t.skip('node source is not in this repository; checked in the SourceLess Chain repository');
    const source = await readFile(catalogue, 'utf8');
    const priced = [...source.matchAll(/name: '(\w+)', cost: 'write'/g)].map((match) => match[1]);
    assert.ok(priced.length > 20);
    const unsafe = priced.filter((method) => !isStateWrite(method) && retryCostOf(method, {}) === undefined);
    assert.deepEqual(unsafe, [], 'priced as a write by the node and called safe to repeat here');
  });
});

describe('an error whose outcome is unknown does not carry the request it was about', () => {
  // Found by an independent review of #359: the error kept the whole params object to decide
  // `retrySafe` and re-decide it in `about()`, so a logged `spaceManifest` failure carried the
  // signed reader `request` and the `prove` nonce. It now keeps only what asking again costs.
  // The markers below are fixtures, placed in params so that any copy of them is visible.
  const cutAt28 = (req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': '500' });
      res.write('{"jsonrpc":"2.0","id":1,"result":{}}'.slice(0, 28), () => res.socket.destroy());
    });
  };

  async function cutOff(ask) {
    const { server, port } = await listenInRange(cutAt28);
    try {
      const node = new Client(`http://127.0.0.1:${port}`);
      let caught;
      await assert.rejects(() => ask(node), (error) => { caught = error; return error instanceof OutcomeUnknown; });
      return caught;
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  const SPACE = 'a'.repeat(64);
  const HOLDERS_MARKER = 'fee1dead'.repeat(8);
  const READER_MARKER = 'fixture-reader-signature-marker';
  const NONCE_MARKER = 'facade00'.repeat(8);
  const RECORD = { id: 'x', from: 'y', nonce: 1 };

  function assertCarriesNone(error, markers) {
    const shown = [inspect(error, { depth: Infinity }), JSON.stringify(error)];
    for (const key of Reflect.ownKeys(error)) shown.push(inspect(error[key], { depth: Infinity }));
    assert.equal(Object.hasOwn(error, 'params'), false, 'no params on the error');
    for (const marker of markers) {
      for (const text of shown) assert.equal(text.includes(marker), false, `${marker} leaked into ${text}`);
    }
  }

  it('keeps no part of a spaceHolders whoHolds request, before or after about()', async () => {
    const error = await cutOff((node) => node.spaceHolders(HOLDERS_MARKER, undefined, true));
    assertCarriesNone(error, [HOLDERS_MARKER]);
    const reattached = error.about(RECORD);
    assertCarriesNone(reattached, [HOLDERS_MARKER]);
    for (const each of [error, reattached]) {
      assert.equal(each.retrySafe, false);
      assert.match(each.message, /may have asked this node's peers/);
    }
    assert.equal(reattached.message, error.message);
  });

  it('keeps neither the signed reader request nor the prove nonce of a spaceManifest', async () => {
    const request = { spaceId: SPACE, signatureHex: READER_MARKER };
    const error = await cutOff((node) => node.spaceManifest(request, 0, undefined, { proveNonceHex: NONCE_MARKER }));
    assertCarriesNone(error, [READER_MARKER, NONCE_MARKER]);
    const reattached = error.about(RECORD);
    assertCarriesNone(reattached, [READER_MARKER, NONCE_MARKER]);
    for (const each of [error, reattached]) {
      assert.equal(each.retrySafe, false);
      assert.match(each.message, /may have spent one of this node's signed proofs/);
    }
    assert.equal(reattached.message, error.message);
  });

  it('keeps a plain read safe to ask again, before and after about()', async () => {
    const error = await cutOff((node) => node.spaceHolders(HOLDERS_MARKER));
    assertCarriesNone(error, [HOLDERS_MARKER]);
    const reattached = error.about(RECORD);
    assertCarriesNone(reattached, [HOLDERS_MARKER]);
    for (const each of [error, reattached]) {
      assert.equal(each.retrySafe, true);
      assert.match(each.message, /It is a read, so asking again is safe/);
    }
  });

  it('takes a cost already derived, and decides from it alone', () => {
    const cost = retryCostOf('spaceHolders', { spaceId: HOLDERS_MARKER, whoHolds: true });
    const error = new OutcomeUnknown('http://node.test', 'spaceHolders', 'cut off', { retryCost: cost });
    assert.equal(error.retryCost, cost);
    assert.equal(error.retrySafe, false);
    assert.ok(error.message.includes(cost));
    assertCarriesNone(error, [HOLDERS_MARKER]);
  });
});

describe('send never pays twice', () => {
  it('hands back the signed record when the outcome is unknown, and signs nothing new', async () => {
    const { keys, to } = await signedTransfer();
    const script = scripted({ submitTransaction: [reset] });
    const node = new Client('https://node.test', { fetch: script.fetch });
    await assert.rejects(() => node.send(keys, { to, amountMinor: 5n }), (error) => {
      assert.ok(error instanceof OutcomeUnknown);
      // Everything a caller needs to ask where it got to, or to re-post the SAME bytes.
      assert.equal(error.record.from, keys.address);
      assert.equal(error.txId, error.record.id);
      assert.equal(error.nonce, '0');
      assert.match(error.message, /submitTransactionOnce|transaction\(/);
      return true;
    });
    assert.equal(script.posts('submitTransaction').length, 1);
  });

  it('retries a transfer that was not delivered with the identical record', async () => {
    const { keys, to } = await signedTransfer();
    const script = scripted({
      submitTransaction: [refused, { txId: 'x', status: 'accepted' }],
    });
    const node = new Client('https://node.test', { fetch: script.fetch });
    await node.send(keys, { to, amountMinor: 5n, attempts: 2, backoffMs: 0 });
    const [first, second] = script.posts('submitTransaction').map((r) => r.params.record);
    // Same id, same nonce, same signature: a resubmission, never a second transfer.
    assert.deepEqual(second, first);
    // And the nonce was read once, before signing, not again before the retry.
    assert.equal(script.posts('nonce').length, 1);
  });
});

describe('submitTransactionOnce', () => {
  it('asks where the record got to before posting it again, and does not re-post a landed one', async () => {
    const { record } = await signedTransfer();
    const script = scripted({
      submitTransaction: [reset],
      transaction: [{ txId: record.id, phase: 'queued', settledForGood: false }],
    });
    const node = new Client('https://node.test', { fetch: script.fetch });
    const answer = await node.submitTransactionOnce(record, { attempts: 3, backoffMs: 0 });
    assert.equal(answer.alreadyKnown, true);
    assert.equal(answer.phase, 'queued');
    assert.equal(script.posts('submitTransaction').length, 1);
  });

  it('re-posts the same record when the node has neither it nor anything at its nonce', async () => {
    const { record } = await signedTransfer(4n);
    const script = scripted({
      submitTransaction: [reset, { txId: record.id, status: 'accepted' }],
      transaction: [{ txId: record.id, phase: 'unknown', settledForGood: false }],
      nonce: [{ address: record.from, settled: '4', next: '4', queued: 0 }],
    });
    const node = new Client('https://node.test', { fetch: script.fetch });
    await node.submitTransactionOnce(record, { attempts: 2, backoffMs: 0 });
    const posted = script.posts('submitTransaction').map((r) => r.params.record);
    assert.equal(posted.length, 2);
    assert.deepEqual(posted[1], record);
  });

  it('refuses to re-post when the nonce is already taken, and says by what', async () => {
    const { record } = await signedTransfer(4n);
    const script = scripted({
      submitTransaction: [reset],
      transaction: [{ txId: record.id, phase: 'unknown', settledForGood: false }],
      nonce: [{ address: record.from, settled: '5', next: '5', queued: 0 }],
    });
    const node = new Client('https://node.test', { fetch: script.fetch });
    await assert.rejects(() => node.submitTransactionOnce(record, { attempts: 3, backoffMs: 0 }), (error) => {
      assert.ok(error instanceof NonceConflict);
      assert.equal(error.nonce, '4');
      assert.match(error.message, /settled/);
      return true;
    });
    assert.equal(script.posts('submitTransaction').length, 1);
  });

  it('does not re-post a record the node dropped for good', async () => {
    const { record } = await signedTransfer();
    const script = scripted({
      submitTransaction: [reset],
      transaction: [{ txId: record.id, phase: 'diverged', reason: 'dropped: insufficient balance' }],
    });
    const node = new Client('https://node.test', { fetch: script.fetch });
    await assert.rejects(
      () => node.submitTransactionOnce(record, { attempts: 3, backoffMs: 0 }),
      (error) => error instanceof RpcError && /insufficient balance/.test(error.message),
    );
    assert.equal(script.posts('submitTransaction').length, 1);
  });

  it('stays "unknown" to the end if any attempt might have arrived', async () => {
    // A later "connection refused" proves only that the LATER attempt did not leave. The first
    // may have, so the error the caller finally sees must not invite a fresh signature.
    const { record } = await signedTransfer();
    const script = scripted({
      submitTransaction: [reset, refused],
      transaction: [refused],
    });
    const node = new Client('https://node.test', { fetch: script.fetch });
    await assert.rejects(
      () => node.submitTransactionOnce(record, { attempts: 3, backoffMs: 0 }),
      (error) => error instanceof OutcomeUnknown && error.record === record,
    );
  });

  it('reads a refusal of the re-post as success when the first copy turns out to have landed', async () => {
    const { record } = await signedTransfer(4n);
    const script = scripted({
      submitTransaction: [reset, { error: { code: -32000, message: 'duplicate transaction' } }],
      transaction: [
        { txId: record.id, phase: 'unknown' },
        { txId: record.id, phase: 'queued' },
      ],
      nonce: [{ address: record.from, settled: '4', next: '4', queued: 0 }],
    });
    const node = new Client('https://node.test', { fetch: script.fetch });
    const answer = await node.submitTransactionOnce(record, { attempts: 2, backoffMs: 0 });
    assert.equal(answer.alreadyKnown, true);
  });

  it('refuses a record that is not a signed transfer', async () => {
    const node = new Client('https://node.test', { fetch: scripted({}).fetch });
    await assert.rejects(() => node.submitTransactionOnce({ from: 'x' }), /signed transfer/);
  });
});
