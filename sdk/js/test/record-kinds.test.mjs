// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The six record kinds that were relay-only, checked against the bytes the chain itself signs.
 *
 * A burn, a relinquish, a lapse burn, a domain sale, a WSTR wrap or unwrap, and a validator bond.
 * Every vector here was produced by the chain's own payload function
 * (`scripts/lib/conformance-record-kinds.mjs`), so a payload that matches is a payload a node
 * computes, and one that does not is a refusal reading *invalid signature* about a record signed
 * correctly.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import * as crypto from '../src/crypto.js';
import * as records from '../src/records.js';
import { VECTORS, decode, keypair } from './vectors.mjs';

const R = VECTORS.records;
const BINDING = R.chainBinding;

/** The vector record with every `{"$big"}` turned back into a bigint. */
const record = (vector) => decode(vector.record);

describe('a domain burn, a relinquish and a lapse burn', () => {
  const cases = [
    ['domainBurn', 'holder'],
    ['domainRelinquish', 'holder'],
    ['domainLapseBurn', 'delegate'],
  ];

  for (const [name, who] of cases) {
    it(`${name}: folds the payload the chain folds and signs it with the key it names`, async () => {
      const vector = R[name];
      assert.equal(records.recordKindPayload(record(vector), BINDING), vector.signingPayload);
      const keys = await keypair(R[who]);
      const signed = await records.signRecordKind(record(vector), BINDING, keys);
      assert.equal(signed.authorization.signatureHex, vector.signatureHex);
      assert.equal(signed.authorization.publicKeyHex, keys.publicKeyHex);
      // The nonce leaves as a decimal string, like every chain integer on this wire.
      assert.equal(signed.nonce, String(vector.record.nonce.$big));
    });
  }

  it('puts the NAME where the separator would be, because the chain does', () => {
    // `{ domain: separator, chainBinding, ...record }`: the record's own `domain` comes last and
    // wins. A port that kept the separator signs bytes no node computes.
    for (const name of ['domainBurn', 'domainRelinquish', 'domainLapseBurn']) {
      const folded = JSON.parse(R[name].signingPayload);
      assert.equal(folded.domain, 'STR.conformance');
      assert.equal(R[name].signingPayload.includes('-v1'), false);
    }
  });

  it('refuses to sign a burn with a key that is not the burner', async () => {
    const stranger = await keypair(R.successor);
    await assert.rejects(
      () => records.signRecordKind(record(R.domainBurn), BINDING, stranger),
      /signed by its burner.*Nothing was signed/,
    );
  });

  it('signs the normalized name, so the record and the payload name the same domain', async () => {
    const keys = await keypair(R.holder);
    const typed = { ...record(R.domainBurn), domain: '  STR.Conformance ' };
    const signed = await records.signRecordKind(typed, BINDING, keys);
    assert.equal(signed.domain, 'STR.conformance');
    assert.equal(signed.authorization.signatureHex, R.domainBurn.signatureHex);
  });

  it('refuses a field the kind does not carry rather than signing it', () => {
    assert.throws(
      () => records.recordKindPayload({ ...record(R.domainBurn), refundMinor: 1n }, BINDING),
      /refundMinor/,
    );
    const { burner, ...missing } = record(R.domainBurn);
    assert.ok(burner);
    assert.throws(() => records.recordKindPayload(missing, BINDING), /burner/);
  });

  it('refuses a count that is not a whole number before anything is signed', async () => {
    const keys = await keypair(R.holder);
    await assert.rejects(
      () => records.signRecordKind({ ...record(R.domainBurn), nonce: ' 21 ' }, BINDING, keys),
      /nonce/,
    );
  });
});

describe('a WSTR wrap and unwrap', () => {
  it('folds and signs both directions as the chain does', async () => {
    const keys = await keypair(R.holder);
    assert.deepEqual(R.wrap.map((vector) => vector.record.kind), ['wstr-wrap', 'wstr-unwrap']);
    for (const vector of R.wrap) {
      assert.equal(records.recordKindPayload(record(vector), BINDING), vector.signingPayload);
      const signed = await records.signRecordKind(record(vector), BINDING, keys);
      assert.equal(signed.authorization.signatureHex, vector.signatureHex);
      assert.equal(signed.amountMinor, vector.record.amountMinor.$big);
    }
  });
});

describe('a validator bond (Fenrir)', () => {
  it('folds bond, unbond and withdraw field by field and signs each', async () => {
    const keys = await keypair(R.delegate);
    assert.deepEqual(
      R.fenrir.map((vector) => vector.record.kind),
      ['fenrir-bond', 'fenrir-unbond', 'fenrir-withdraw'],
    );
    for (const vector of R.fenrir) {
      assert.equal(records.recordKindPayload(record(vector), BINDING), vector.signingPayload);
      const signed = await records.signRecordKind(record(vector), BINDING, keys);
      assert.equal(signed.authorization.signatureHex, vector.signatureHex);
    }
  });

  it('keeps `kind` out of a bond payload, because the chain names its fields', () => {
    for (const vector of R.fenrir) assert.equal('kind' in JSON.parse(vector.signingPayload), false);
  });

  it('refuses a bond signed by a key that is not the validator it names', async () => {
    const wrong = await keypair(R.holder);
    await assert.rejects(
      () => records.signRecordKind(record(R.fenrir[0]), BINDING, wrong),
      /validator/,
    );
  });
});

describe('a domain sale (wnft-transfer)', () => {
  const terms = () => decode(R.wnftTransfer.terms);

  it('folds the terms both hands sign', () => {
    assert.equal(records.wnftTransferPayload(terms(), BINDING), R.wnftTransfer.signingPayload);
  });

  it('signs the seller hand, then the buyer hand, over identical bytes', async () => {
    const seller = await keypair(R.holder);
    const buyer = await keypair(R.successor);
    const offer = await records.signWnftTransferAsSeller(terms(), BINDING, seller);
    assert.equal(offer.sellerAuthorization.signatureHex, R.wnftTransfer.sellerAuthorization.signatureHex);
    assert.equal('buyerAuthorization' in offer, false);
    const sale = await records.signWnftTransferAsBuyer(offer, BINDING, buyer);
    assert.equal(sale.buyerAuthorization.signatureHex, R.wnftTransfer.buyerAuthorization.signatureHex);
    assert.equal(sale.sellerAuthorization.signatureHex, R.wnftTransfer.sellerAuthorization.signatureHex);
    assert.equal(sale.priceMinor, R.wnftTransfer.terms.priceMinor.$big);
    const both = await records.signWnftTransfer(terms(), BINDING, seller, buyer);
    assert.deepEqual(both, sale);
  });

  it('refuses a hand signed by the wrong party, and a sale to oneself', async () => {
    const seller = await keypair(R.holder);
    const buyer = await keypair(R.successor);
    await assert.rejects(() => records.signWnftTransferAsSeller(terms(), BINDING, buyer), /seller/);
    const offer = await records.signWnftTransferAsSeller(terms(), BINDING, seller);
    await assert.rejects(() => records.signWnftTransferAsBuyer(offer, BINDING, seller), /buyer/);
    await assert.rejects(
      () => records.signWnftTransferAsBuyer({ ...terms() }, BINDING, buyer),
      /seller signs first/,
    );
    await assert.rejects(
      () => records.signWnftTransferAsSeller({ ...terms(), buyer: seller.address }, BINDING, seller),
      /two parties/,
    );
  });
});

describe('the kinds this module does not sign', () => {
  it('names the kind it does not know rather than folding a generic payload', () => {
    assert.throws(
      () => records.recordKindPayload({ kind: 'wnft-set-public', nonce: 1n }, BINDING),
      /wnft-set-public/,
    );
  });

  it('refuses a Gemini key rather than signing half of one', async () => {
    const keys = await keypair(R.holder);
    await assert.rejects(
      () => records.signRecordKind(record(R.domainBurn), BINDING, { ...keys, pqPublicKeyHex: 'ab' }),
      /ML-DSA-65/,
    );
  });
});

describe('review fixes: what a field and a key must be', () => {
  /** A key object whose claimed address is not what its key derives. */
  const forged = async (claimed, actual) => ({ ...(await keypair(actual)), address: claimed.address });

  it('refuses null, an object or an empty string where a field must be text', async () => {
    const base = record(R.domainLapseBurn);
    const keys = await keypair(R.delegate);
    for (const bad of [null, { a: 1 }, '', 7]) {
      assert.throws(() => records.recordKindPayload({ ...base, formerHolder: bad }, BINDING), /formerHolder/);
      await assert.rejects(() => records.signRecordKind({ ...base, formerHolder: bad }, BINDING, keys), /formerHolder/);
    }
    assert.throws(() => records.recordKindPayload({ ...base, nonce: null }, BINDING), /nonce/);
    assert.throws(
      () => records.wnftTransferPayload({ ...decode(R.wnftTransfer.terms), buyer: { a: 1 } }, BINDING),
      /buyer/,
    );
  });

  it('derives the signer from the public key rather than trusting the address it is handed', async () => {
    // Claims to be the holder; the key is the successor's.
    const liar = await forged(R.holder, R.successor);
    await assert.rejects(() => records.signRecordKind(record(R.domainBurn), BINDING, liar), /derives/);
    await assert.rejects(
      () => records.signWnftTransferAsSeller(decode(R.wnftTransfer.terms), BINDING, liar),
      /derives/,
    );
  });

  it('refuses a public key that is not the private key', async () => {
    const holder = await keypair(R.holder);
    const successor = await keypair(R.successor);
    await assert.rejects(
      () => records.signRecordKind(record(R.domainBurn), BINDING, { ...holder, privateKeyHex: successor.privateKeyHex }),
      /private key/,
    );
  });

  it('will not let a buyer close an offer the seller did not sign', async () => {
    const seller = await keypair(R.holder);
    const buyer = await keypair(R.successor);
    const offer = await records.signWnftTransferAsSeller(decode(R.wnftTransfer.terms), BINDING, seller);
    // The price changed after the seller signed.
    await assert.rejects(
      () => records.signWnftTransferAsBuyer({ ...offer, priceMinor: '1' }, BINDING, buyer),
      /seller.*does not verify/,
    );
    // A signature that verifies, by a key that is not the seller's.
    const stranger = await keypair(R.delegate);
    const byStranger = {
      ...offer,
      sellerAuthorization: {
        publicKeyHex: stranger.publicKeyHex,
        signatureHex: await crypto.signMessage(R.wnftTransfer.signingPayload, stranger.privateKeyHex),
      },
    };
    await assert.rejects(() => records.signWnftTransferAsBuyer(byStranger, BINDING, buyer), /derives/);
    await assert.rejects(
      () => records.signWnftTransferAsBuyer({ ...offer, sellerAuthorization: { publicKeyHex: 'zz' } }, BINDING, buyer),
      /sellerAuthorization/,
    );
  });

  it('gives a kind named after an Object property the same refusal', () => {
    for (const kind of ['constructor', 'toString', '__proto__']) {
      assert.throws(() => records.recordKindPayload({ kind, nonce: 1n }, BINDING), /no generic one/);
    }
  });
});
