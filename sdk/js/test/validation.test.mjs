// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * What is refused before anything is signed.
 *
 * Found by an independent review of the Python client on 2026-12-01, and checked here for the same:
 *
 *  - `signTransaction` signed a negative `amountMinor` and a negative `nonce`;
 *  - the record builders coerced with `BigInt(x)`, which reads `' 7 '` as 7, `'+5'` as 5, `'0x10'`
 *    as 16 and `''` as ZERO - so a blank nonce or cap was signed as 0 without a word;
 *  - `signKeyRotation` did not check that the two keys are the `from` and `to` of the terms, on the
 *    one record that retires an address for good.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { Client } from '../src/client.js';
import * as crypto from '../src/crypto.js';
import * as records from '../src/records.js';

const GENESIS = '8ee28b94b15c1db6cfb7e052d2ade53b5e1a8be5d8698e17a679f4b567a576ea';

async function transfer(changes) {
  const keys = await crypto.deriveKeypairFromSeed('js-validation-sender');
  const to = (await crypto.deriveKeypairFromSeed('js-validation-payee')).address;
  return crypto.signTransaction({
    from: keys.address, to, amountMinor: 1_000n, tokenType: 'STR', purpose: 'transfer', nonce: 0n,
    timestampMs: 1_700_000_000_000, publicKeyHex: keys.publicKeyHex, ...changes,
  }, keys.privateKeyHex, 31337, GENESIS);
}

describe('a transfer is not signed for a negative amount or nonce', () => {
  it('refuses a negative amount', async () => {
    await assert.rejects(() => transfer({ amountMinor: -5n }), /amountMinor/);
  });

  it('refuses a negative nonce', async () => {
    await assert.rejects(() => transfer({ nonce: -1n }), /nonce/);
  });

  it('still signs zero and a large amount', async () => {
    assert.equal((await transfer({ amountMinor: 0n })).amountMinor, '0');
    assert.equal((await transfer({ amountMinor: 2n ** 70n })).amountMinor, String(2n ** 70n));
  });
});

describe('a chain integer in a record is plain decimal digits', () => {
  const old = crypto.deriveKeypairFromSeed('js-validation-old');
  const next = crypto.deriveKeypairFromSeed('js-validation-new');

  it('refuses what BigInt would have read in a rotation nonce', async () => {
    const [from, to] = [(await old).address, (await next).address];
    for (const bad of [' 7 ', '+5', '0x10', '', '1_0', '1.5', 1.9, -1n, null, undefined, true]) {
      assert.throws(() => records.keyRotationTerms(from, to, 0, bad), /nonce/, JSON.stringify(String(bad)));
    }
    assert.equal(records.keyRotationTerms(from, to, 0, 3n).nonce, 3n);
    assert.equal(records.keyRotationTerms(from, to, 0, '3').nonce, 3n);
    assert.equal(records.keyRotationTerms(from, to, 0, 3).nonce, 3n);
  });

  it('refuses what BigInt would have read in a delegation', async () => {
    const master = await crypto.deriveKeypairFromSeed('js-validation-master');
    const delegate = (await crypto.deriveKeypairFromSeed('js-validation-delegate')).address;
    const grant = {
      kind: 'gefjon-grant', master: master.address, delegate, token: 'STR',
      capMinor: 10n, windowBlocks: 10, expiresAtHeight: 100n, nonce: 0n,
    };
    for (const [field, bad] of [['capMinor', '0x10'], ['nonce', ''], ['expiresAtHeight', ' 9 '], ['capMinor', '+1']]) {
      await assert.rejects(
        () => records.signGefjonRecord({ ...grant, [field]: bad }, GENESIS, master),
        new RegExp(field),
      );
    }
    const signed = await records.signGefjonRecord(grant, GENESIS, master);
    assert.equal(signed.capMinor, '10');
  });
});

describe('a delegation is refused before anything is asked', () => {
  // `nonce ?? nextNonce()` then `await this.chainBinding()` came before any check, so a fractional
  // nonce reached the network, and `Number(windowBlocks)` let 1.5 into the signed bytes.
  const offline = () => new Client('https://node.test', {
    fetch: async () => { throw new Error('nothing may be sent for a refused delegation'); },
  });

  it('refuses a fractional or negative nonce', async () => {
    const master = await crypto.deriveKeypairFromSeed('js-validation-master');
    const delegate = await crypto.deriveKeypairFromSeed('js-validation-delegate');
    for (const bad of [1.9, -1n, '1_0']) {
      for (const act of [
        (c) => c.grantDelegation(master, { delegate: delegate.address, capMinor: 1n, windowBlocks: 1, expiresAtHeight: 9n, nonce: bad }),
        (c) => c.revokeDelegation(master, { delegate: delegate.address, nonce: bad }),
        (c) => c.delegatedSpend(delegate, { master: master.address, to: master.address, amountMinor: 1n, nonce: bad }),
      ]) {
        await assert.rejects(() => act(offline()), (error) => {
          assert.match(error.message, /nonce/, String(error));
          assert.doesNotMatch(error.message, /nothing may be sent/);
          return true;
        });
      }
    }
  });

  it('refuses a window that is not a whole positive number', async () => {
    const master = await crypto.deriveKeypairFromSeed('js-validation-master');
    const delegate = await crypto.deriveKeypairFromSeed('js-validation-delegate');
    for (const bad of [1.5, 0, -3, true, '7']) {
      await assert.rejects(
        () => offline().grantDelegation(master, { delegate: delegate.address, capMinor: 1n, windowBlocks: bad, expiresAtHeight: 9n, nonce: 0n }),
        /window/,
        String(bad),
      );
    }
  });
});

describe('a rotation is held to its keys', () => {
  it('refuses a retiring key that is not the from address, and a successor that is not the to', async () => {
    const [old, next, other] = await Promise.all(
      ['js-validation-old', 'js-validation-new', 'js-validation-other'].map((seed) => crypto.deriveKeypairFromSeed(seed)),
    );
    const terms = records.keyRotationTerms(old.address, next.address, 0, 0n);
    await assert.rejects(() => records.signKeyRotation(terms, GENESIS, other, next), (error) => {
      assert.match(error.message, /Nothing was signed/);
      assert.ok(error.message.includes(old.address));
      return true;
    });
    await assert.rejects(() => records.signKeyRotation(terms, GENESIS, old, other), (error) => {
      assert.match(error.message, /Nothing was signed/);
      assert.ok(error.message.includes(next.address));
      return true;
    });
    await assert.rejects(() => records.signKeyRotation(terms, GENESIS, next, old), /Nothing was signed/);
    const record = await records.signKeyRotation(terms, GENESIS, old, next);
    assert.equal(record.nonce, '0');
  });
});
