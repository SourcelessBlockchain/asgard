// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * A signed record is never lost to a failure, and the advice on the failure fits the record.
 *
 * Found by an independent review of the Python client on 2026-12-01, and the same here:
 *
 *  - in `submitTransactionOnce`, a failure of the read made before a re-post - a 429, a `-32603`, a
 *    node without the verb, or an answer of the wrong shape - escaped with no `record` and no `txId`;
 *  - `claimDomain`, `proveDomain`, `rotateKey`, `grantDelegation`, `revokeDelegation` and
 *    `delegatedSpend` sign locally and post once, and their `OutcomeUnknown` carried no record -
 *    while its message told the caller to re-post it with `submitTransactionOnce`, which takes
 *    transfers only;
 *  - a retry waited `backoffMs` whatever the node asked for, and a 429 on the post itself was never
 *    retried.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import * as crypto from '../src/crypto.js';
import * as records from '../src/records.js';
import {
  Client, NonceConflict, NotDelivered, OutcomeUnknown, RpcError,
} from '../src/client.js';
import { CAPTURED, LIVE_GENESIS } from './stub.mjs';

/** A fetch whose answer to each method is a script: one behaviour per call, the last repeating. */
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
  return { fetch, posts: (method) => sent.filter((r) => r.method === method) };
}

const reset = () => {
  throw new TypeError('fetch failed', { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });
};
const refused = () => {
  throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
};

const BUSY = { error: { code: -32000, message: 'this address is calling faster than its budget allows', data: { retryAfterMs: 300 } } };
const INTERNAL = { error: { code: -32603, message: 'internal error' } };
const NOT_HERE = { error: { code: -32601, message: "there is no method 'transaction' on this endpoint" } };

async function signedTransfer(nonce = 4n) {
  const keys = await crypto.deriveKeypairFromSeed('js-delivery-test');
  const to = (await crypto.deriveKeypairFromSeed('js-delivery-payee')).address;
  return crypto.signTransaction({
    from: keys.address, to, amountMinor: 1_000n, tokenType: 'STR', purpose: 'transfer', nonce,
    timestampMs: 1_700_000_000_000, publicKeyHex: keys.publicKeyHex,
  }, keys.privateKeyHex, 31337, LIVE_GENESIS);
}

const client = (fetch) => new Client('https://node.test', { fetch });

describe('the read before a re-post cannot lose the record', () => {
  async function unknownWithRecord(script, record) {
    const { fetch } = scripted(script);
    let caught;
    await assert.rejects(() => client(fetch).submitTransactionOnce(record, { attempts: 2, backoffMs: 0 }), (error) => {
      caught = error;
      return true;
    });
    assert.ok(caught instanceof OutcomeUnknown, String(caught));
    assert.equal(caught.record, record);
    assert.equal(caught.txId, record.id);
    return caught;
  }

  it('keeps the record when the status read is refused', async () => {
    const record = await signedTransfer();
    for (const refusal of [INTERNAL, NOT_HERE]) {
      await unknownWithRecord({ submitTransaction: [reset], transaction: [refusal] }, record);
    }
  });

  it('waits as long as a status read asked, then posts the same record again', async () => {
    const record = await signedTransfer();
    const { fetch, posts } = scripted({
      submitTransaction: [reset, { txId: record.id, status: 'accepted' }],
      transaction: [BUSY],
    });
    const started = Date.now();
    const answer = await client(fetch).submitTransactionOnce(record, { attempts: 2, backoffMs: 0 });
    assert.equal(answer.status, 'accepted');
    assert.deepEqual(posts('submitTransaction').map((r) => r.params.record), [record, record]);
    // 250 and not 300: the Windows clock ticks in about 16 ms, so a 300 ms sleep can read 297.
    assert.ok(Date.now() - started >= 250, 'the node asked for 300 ms');
  });

  it('keeps the record when the nonce answer has the wrong shape', async () => {
    const record = await signedTransfer();
    for (const bad of ['garbage', { settled: 'x', next: '4' }, { next: '4' }, [1, 2]]) {
      await unknownWithRecord({
        submitTransaction: [reset],
        transaction: [{ txId: record.id, phase: 'unknown' }],
        nonce: [bad],
      }, record);
    }
  });

  it('still raises a definite answer', async () => {
    const record = await signedTransfer();
    const { fetch } = scripted({
      submitTransaction: [reset],
      transaction: [{ txId: record.id, phase: 'unknown' }],
      nonce: [{ address: record.from, settled: '5', next: '5', queued: 0 }],
    });
    await assert.rejects(() => client(fetch).submitTransactionOnce(record, { attempts: 2, backoffMs: 0 }), NonceConflict);
  });

  it('puts the record on a transfer dropped for good', async () => {
    const record = await signedTransfer();
    const { fetch } = scripted({
      submitTransaction: [reset],
      transaction: [{ txId: record.id, phase: 'diverged', reason: 'insufficient balance' }],
    });
    await assert.rejects(() => client(fetch).submitTransactionOnce(record, { attempts: 2, backoffMs: 0 }), (error) => {
      assert.ok(error instanceof RpcError && !(error instanceof OutcomeUnknown), String(error));
      assert.equal(error.record, record);
      return true;
    });
  });
});

describe('a retry honours the wait asked', () => {
  it('retries a refusal that asks for a wait, after it', async () => {
    const record = await signedTransfer();
    const { fetch, posts } = scripted({ submitTransaction: [BUSY, { txId: record.id, status: 'accepted' }] });
    const started = Date.now();
    const answer = await client(fetch).submitTransactionOnce(record, { attempts: 2, backoffMs: 0 });
    assert.equal(answer.status, 'accepted');
    assert.equal(posts('submitTransaction').length, 2);
    assert.ok(Date.now() - started >= 250);
  });

  it('raises a refusal that asks for a wait when no attempt is left', async () => {
    const record = await signedTransfer();
    const { fetch } = scripted({ submitTransaction: [BUSY] });
    await assert.rejects(() => client(fetch).submitTransactionOnce(record, { attempts: 1, backoffMs: 0 }), (error) => {
      assert.equal(error.retryAfterMs, 300);
      return true;
    });
  });

  it('does not sleep through a wait longer than a minute', async () => {
    const record = await signedTransfer();
    const longWait = { error: { ...BUSY.error, data: { retryAfterMs: 3_600_000 } } };
    const { fetch, posts } = scripted({ submitTransaction: [longWait, { status: 'accepted' }] });
    const started = Date.now();
    await assert.rejects(() => client(fetch).submitTransactionOnce(record, { attempts: 3, backoffMs: 0 }), (error) => {
      assert.equal(error.retryAfterMs, 3_600_000);
      return true;
    });
    assert.ok(Date.now() - started < 5_000);
    assert.equal(posts('submitTransaction').length, 1);
  });
});

describe('every signing verb hands back its record', () => {
  const keys = (seed) => crypto.deriveKeypairFromSeed(seed);

  async function cutOff(method, script, act) {
    const { fetch, posts } = scripted({ [method]: [reset], ...script });
    let caught;
    await assert.rejects(() => act(client(fetch)), (error) => {
      caught = error;
      return true;
    });
    assert.ok(caught instanceof OutcomeUnknown, String(caught));
    assert.equal(posts(method).length, 1);
    assert.deepEqual(caught.record, posts(method)[0].params.record, 'the record on the error is the one posted');
    assert.doesNotMatch(caught.message, /submitTransactionOnce/);
    assert.match(caught.message, /Do not sign it again/);
    return caught;
  }

  it('claimDomain', async () => {
    const owner = await keys('js-retry-claim');
    const error = await cutOff('allocateDomain', {
      domainOf: [{ address: owner.address, domain: null }],
      domainHolder: [{ domain: 'STR.retryclaim', holder: null }],
    }, (c) => c.claimDomain(owner, 'STR.retryclaim', { allocatedAtMs: 1_700_000_000_000 }));
    assert.match(error.message, /allocateDomain/);
    assert.match(error.message, /domainHolder/);
  });

  it('proveDomain', async () => {
    const owner = await keys('js-retry-prove');
    const error = await cutOff('submitRegistration', {
      domainOf: [{ address: owner.address, domain: null }],
      domainHolder: [{ domain: 'STR.retryprove', holder: owner.address }],
    }, (c) => c.proveDomain(owner, 'STR.retryprove', { provedAtMs: 1_700_000_000_000 }));
    assert.match(error.message, /submitRegistration/);
    assert.match(error.message, /domainOf/);
  });

  it('rotateKey', async () => {
    const [old, next] = [await keys('js-retry-old'), await keys('js-retry-new')];
    const error = await cutOff('submitKeyRotation', {}, (c) => c.rotateKey(old, next, { rotationIndex: 0, nonce: 0n }));
    assert.match(error.message, /submitKeyRotation/);
    assert.match(error.message, /accountAuthority/);
    assert.equal(error.nonce, '0');
  });

  it('grantDelegation, revokeDelegation and delegatedSpend', async () => {
    const [master, delegate, payee] = [await keys('js-retry-master'), await keys('js-retry-delegate'), await keys('js-retry-payee')];
    for (const act of [
      (c) => c.grantDelegation(master, { delegate: delegate.address, capMinor: 10n, windowBlocks: 10, expiresAtHeight: 100n, nonce: 0n }),
      (c) => c.revokeDelegation(master, { delegate: delegate.address, nonce: 1n }),
      (c) => c.delegatedSpend(delegate, { master: master.address, to: payee.address, amountMinor: 5n, nonce: 0n }),
    ]) {
      const error = await cutOff('submitGefjon', {}, act);
      assert.match(error.message, /submitGefjon/);
      assert.match(error.message, /delegations/);
    }
  });

  it('keeps its own advice for a transfer', async () => {
    const record = await signedTransfer();
    const { fetch } = scripted({ submitTransaction: [reset] });
    await assert.rejects(() => client(fetch).submitTransactionOnce(record, { attempts: 1 }), /submitTransactionOnce/);
  });

  it('reports no nonce for a record that has none, rather than the word undefined', () => {
    const error = new OutcomeUnknown('https://node.test', 'allocateDomain', 'cut off').about({ domain: 'STR.x' });
    assert.equal(error.nonce, undefined);
    assert.equal(error.txId, undefined);
  });

  it('puts the record on an undelivered post too', async () => {
    const owner = await keys('js-retry-undelivered');
    const { fetch } = scripted({
      domainOf: [{ address: owner.address, domain: null }],
      domainHolder: [{ domain: 'STR.retryund', holder: null }],
      allocateDomain: [refused],
    });
    let caught;
    await assert.rejects(
      () => client(fetch).claimDomain(owner, 'STR.retryund', { allocatedAtMs: 1_700_000_000_000 }),
      (error) => {
        caught = error;
        return true;
      },
    );
    assert.ok(caught instanceof NotDelivered, String(caught));
    assert.deepEqual(
      caught.record,
      await records.signDomainClaim('STR.retryund', owner, { allocatedAtMs: 1_700_000_000_000 }),
    );
  });
});
