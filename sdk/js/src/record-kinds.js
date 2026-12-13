// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * Six record kinds this SDK could only relay until 2026-12-04, and now signs.
 *
 *  - **a domain burn** (`submitDomainBurn`): destroys the burner's name and refunds its lock;
 *  - **a relinquish** (`submitDomainRelinquish`): gives a name up and starts its 30-day lapse;
 *  - **a lapse burn** (`submitDomainLapseBurn`): ends a relinquished name after the window. The
 *    refund goes to the FORMER HOLDER, never to the executor;
 *  - **a domain sale** (`submitWnftTransfer`): both parties sign identical bytes;
 *  - **a WSTR wrap or unwrap** (`submitWrapRecord`);
 *  - **a validator bond** (`submitFenrir`): a bond, an unbond or a withdrawal, signed by the key
 *    that SEALS BLOCKS. That key lives in a producer's keystore; this signs with whatever key the
 *    caller hands it, and refuses one whose address is not the validator the record names.
 *
 * Each is pinned byte for byte against a vector the chain's own payload function produced
 * (`scripts/lib/conformance-record-kinds.mjs`), in `test/record-kinds.test.mjs`.
 *
 * TWO WAYS THE CHAIN FOLDS, AND WHY BOTH ARE COPIED EXACTLY
 * ---------------------------------------------------------
 * The burn, relinquish, lapse-burn, sale and wrap payloads are a SPREAD:
 * `{ domain: <separator>, chainBinding, ...record }` minus the authorization. The Fenrir payloads
 * name their fields and carry no `kind`. This module names the fields of every kind - a record
 * with a field the kind does not carry is refused, not signed - and then folds them the way the
 * chain does, including its one surprise:
 *
 * **In the burn, relinquish, lapse-burn and sale payloads the separator is not there.** Each of
 * those records has its own `domain` field (the STR.domain name), the spread comes last, and the
 * name replaces `str-domain-burn-v1` in the signed bytes. `kind` is what tells a burn from a
 * relinquish. A port that "fixed" this signs bytes no node computes; changing it is the chain's
 * decision about every record already signed, and not this file's.
 */

import { canonicalStringify, deriveAddress, signMessage, verifyMessage } from './crypto.js';
import { chainCount, normalizeStrDomain, signingAddressOf } from './records.js';

export const DOMAIN_BURN_RECORD_DOMAIN = 'str-domain-burn-v1';
export const DOMAIN_RELINQUISH_RECORD_DOMAIN = 'str-domain-relinquish-v1';
export const DOMAIN_LAPSE_BURN_RECORD_DOMAIN = 'str-domain-lapse-burn-v1';
export const WNFT_TRANSFER_RECORD_DOMAIN = 'str-wnft-transfer-v1';
export const ECHO_RECORD_DOMAIN = 'str-wstr-wrap-record-v1';
export const FENRIR_BOND_DOMAIN = 'str-fenrir-bond-v1';
export const FENRIR_UNBOND_DOMAIN = 'str-fenrir-unbond-v1';
export const FENRIR_WITHDRAW_DOMAIN = 'str-fenrir-withdraw-v1';

/** `{ domain: separator, chainBinding, ...unsigned }`, exactly as the chain spreads it. */
const spread = (separator) => (unsigned, chainBinding) => canonicalStringify({
  domain: separator, chainBinding, ...unsigned,
});

/** A Fenrir fold: named fields, no `kind`, as `src/governance/fenrir.ts` writes it. */
const fenrir = (separator, withAmount) => (unsigned, chainBinding) => canonicalStringify({
  domain: separator,
  chainBinding,
  validator: unsigned.validator,
  ...(withAmount ? { amountMinor: unsigned.amountMinor } : {}),
  nonce: unsigned.nonce,
});

/**
 * Every kind this module signs: its fields (the record minus its authorization), which of them are
 * chain integers, which field names the signer, and how the chain folds it.
 *
 * The bigint lists are the ones `src/gungnir/records.ts` promotes at the node's door, so a field
 * this SDK sends as a decimal string is the field the node turns back into a bigint.
 */
const KINDS = {
  'domain-burn': {
    fields: ['kind', 'domain', 'burner', 'nonce'], counts: ['nonce'], signer: 'burner', names: true,
    fold: spread(DOMAIN_BURN_RECORD_DOMAIN),
  },
  'domain-relinquish': {
    fields: ['kind', 'domain', 'holder', 'nonce'], counts: ['nonce'], signer: 'holder', names: true,
    fold: spread(DOMAIN_RELINQUISH_RECORD_DOMAIN),
  },
  'domain-lapse-burn': {
    fields: ['kind', 'domain', 'executor', 'formerHolder', 'nonce'], counts: ['nonce'], signer: 'executor', names: true,
    fold: spread(DOMAIN_LAPSE_BURN_RECORD_DOMAIN),
  },
  'wstr-wrap': {
    fields: ['kind', 'holder', 'amountMinor', 'nonce'], counts: ['amountMinor', 'nonce'], signer: 'holder',
    fold: spread(ECHO_RECORD_DOMAIN),
  },
  'wstr-unwrap': {
    fields: ['kind', 'holder', 'amountMinor', 'nonce'], counts: ['amountMinor', 'nonce'], signer: 'holder',
    fold: spread(ECHO_RECORD_DOMAIN),
  },
  'fenrir-bond': {
    fields: ['kind', 'validator', 'amountMinor', 'nonce'], counts: ['amountMinor', 'nonce'], signer: 'validator',
    fold: fenrir(FENRIR_BOND_DOMAIN, true),
  },
  'fenrir-unbond': {
    fields: ['kind', 'validator', 'nonce'], counts: ['nonce'], signer: 'validator',
    fold: fenrir(FENRIR_UNBOND_DOMAIN, false),
  },
  'fenrir-withdraw': {
    fields: ['kind', 'validator', 'nonce'], counts: ['nonce'], signer: 'validator',
    fold: fenrir(FENRIR_WITHDRAW_DOMAIN, false),
  },
};

const SALE_FIELDS = ['kind', 'domain', 'seller', 'buyer', 'priceMinor', 'sellerNonce', 'buyerNonce'];
const SALE_COUNTS = ['priceMinor', 'sellerNonce', 'buyerNonce'];

/** The record kinds {@link signRecordKind} signs, for a caller that wants to ask first. */
export const SIGNED_RECORD_KINDS = Object.freeze(Object.keys(KINDS));

/**
 * Exactly the named fields, each count a bigint, or a refusal naming the field.
 *
 * `omit` are the authorization fields, which are never inside what is signed. Anything else the
 * kind does not carry is refused: the node's shape check refuses it anyway, and a signature that
 * covered it would be a signature over a record no node accepts.
 */
function unsignedOf(record, fields, counts, omit, what) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    throw new Error(`a ${what} record is an object; received ${JSON.stringify(record)}. Nothing was signed`);
  }
  const extra = Object.keys(record).filter((key) => !fields.includes(key) && !omit.includes(key));
  if (extra.length > 0) {
    throw new Error(
      `a ${what} carries ${fields.join(', ')} and its authorization; this one also carries `
      + `${extra.join(', ')}, which no node accepts. Nothing was signed`,
    );
  }
  const out = {};
  for (const field of fields) {
    const value = record[field];
    if (value === undefined || value === null) {
      throw new Error(`a ${what} needs ${field}, and this one has none. Nothing was signed`);
    }
    if (counts.includes(field)) {
      out[field] = chainCount(value, field);
    } else if (typeof value !== 'string' || value === '') {
      // Every other field of these kinds is text: an address, a name, a kind. An object or a number
      // here would be folded into the signed bytes and refused by the node's shape check.
      throw new Error(
        `a ${what}'s ${field} is a non-empty string, not ${JSON.stringify(value)}. Nothing was signed`,
      );
    } else {
      out[field] = value;
    }
  }
  return out;
}

function shapeOf(record) {
  // An own-property lookup, so `kind: 'constructor'` meets this refusal and not Object's prototype.
  const kind = record?.kind;
  const shape = typeof kind === 'string' && Object.prototype.hasOwnProperty.call(KINDS, kind) ? KINDS[kind] : undefined;
  if (shape === undefined) {
    throw new Error(
      `this SDK signs ${SIGNED_RECORD_KINDS.join(', ')} and wnft-transfer here; received `
      + `${JSON.stringify(record?.kind)}. Each kind folds its own payload, so there is no generic one `
      + 'to fall back on. Nothing was signed',
    );
  }
  return shape;
}

/** The bytes the chain verifies for one of {@link SIGNED_RECORD_KINDS}. */
export function recordKindPayload(record, chainBinding) {
  const shape = shapeOf(record);
  return shape.fold(unsignedOf(record, shape.fields, shape.counts, ['authorization'], record.kind), chainBinding);
}

/**
 * These records carry one classical authorization and nothing else, so a Gemini account cannot
 * produce one the chain accepts: its address commits to both keys and the classical key alone
 * does not derive it. Refused by name rather than signed and refused a block later.
 */
function assertClassicalKeys(keys, what) {
  if (keys?.pqSuite !== undefined || keys?.pqPublicKeyHex !== undefined) {
    throw new Error(
      `this SDK cannot sign a ${what} for a Gemini (ed25519+ml-dsa-65) key: the record carries one `
      + 'classical authorization, and WebCrypto has no ML-DSA-65. Nothing was signed',
    );
  }
}

/** Derived from the key itself, never from the `address` the key object claims. */
async function heldBy(keys, address, role, what) {
  const derived = await signingAddressOf(keys);
  if (derived !== address) {
    throw new Error(
      `a ${what} is signed by its ${role}, which this record names as ${address}; the key offered `
      + `derives ${derived}. Nothing was signed`,
    );
  }
}

/** Counts out as decimal strings, as every chain integer travels on this wire. */
function wire(unsigned, counts) {
  const out = { ...unsigned };
  for (const field of counts) out[field] = unsigned[field].toString();
  return out;
}

/**
 * Signs a burn, a relinquish, a lapse burn, a wrap, an unwrap or a Fenrir record, and refuses
 * the wrong key.
 *
 * Returns the record ready for its `submit…` verb, counts as decimal strings and a domain name
 * normalized: the chain checks a NORMALIZED name and never folds one, so the record and the bytes
 * signed must already agree on it.
 */
export async function signRecordKind(record, chainBinding, keys) {
  const shape = shapeOf(record);
  assertClassicalKeys(keys, record.kind);
  const named = shape.names ? { ...record, domain: normalizeStrDomain(record.domain) } : record;
  const unsigned = unsignedOf(named, shape.fields, shape.counts, ['authorization'], record.kind);
  await heldBy(keys, unsigned[shape.signer], shape.signer, record.kind);
  const payload = shape.fold(unsigned, chainBinding);
  return {
    ...wire(unsigned, shape.counts),
    authorization: { publicKeyHex: keys.publicKeyHex, signatureHex: await signMessage(payload, keys.privateKeyHex) },
  };
}

// ---------------------------------------------------------------------------
// A domain sale: the handsal, two hands over identical bytes
// ---------------------------------------------------------------------------

function saleTerms(record) {
  const named = record?.domain === undefined ? record : { ...record, domain: normalizeStrDomain(record.domain) };
  const terms = unsignedOf(named, SALE_FIELDS, SALE_COUNTS, ['sellerAuthorization', 'buyerAuthorization'], 'wnft-transfer');
  if (terms.kind !== 'wnft-transfer') {
    throw new Error(`a domain sale is kind 'wnft-transfer', not ${JSON.stringify(terms.kind)}. Nothing was signed`);
  }
  if (terms.seller === terms.buyer) {
    throw new Error(
      'a sale needs two parties: these terms name one address as both seller and buyer, which the '
      + 'chain refuses. Nothing was signed',
    );
  }
  return terms;
}

/** The bytes both parties sign, with neither signature in them. */
export function wnftTransferPayload(terms, chainBinding) {
  return spread(WNFT_TRANSFER_RECORD_DOMAIN)(saleTerms(terms), chainBinding);
}

/**
 * The seller's hand. The result is a half-signed OFFER and binds nobody until the buyer closes it.
 *
 * `priceMinor` is what the buyer pays the seller, and it is not the lock: the lock moves with the
 * name and is read off the wNFT by the chain, never from this record.
 */
export async function signWnftTransferAsSeller(terms, chainBinding, keys) {
  const unsigned = saleTerms(terms);
  assertClassicalKeys(keys, 'wnft-transfer');
  await heldBy(keys, unsigned.seller, 'seller', 'wnft-transfer');
  const payload = spread(WNFT_TRANSFER_RECORD_DOMAIN)(unsigned, chainBinding);
  return {
    ...wire(unsigned, SALE_COUNTS),
    sellerAuthorization: { publicKeyHex: keys.publicKeyHex, signatureHex: await signMessage(payload, keys.privateKeyHex) },
  };
}

/** The buyer's hand, closing an offer the seller has already signed. */
export async function signWnftTransferAsBuyer(offer, chainBinding, keys) {
  if (offer?.sellerAuthorization === undefined) {
    throw new Error(
      'a sale is closed in the order it happens: the seller signs first. This record carries no '
      + 'sellerAuthorization, so there is nothing to close. Nothing was signed',
    );
  }
  const unsigned = saleTerms(offer);
  assertClassicalKeys(keys, 'wnft-transfer');
  await heldBy(keys, unsigned.buyer, 'buyer', 'wnft-transfer');
  const payload = spread(WNFT_TRANSFER_RECORD_DOMAIN)(unsigned, chainBinding);
  await assertSellerSigned(offer.sellerAuthorization, payload, unsigned.seller);
  return {
    ...wire(unsigned, SALE_COUNTS),
    sellerAuthorization: offer.sellerAuthorization,
    buyerAuthorization: { publicKeyHex: keys.publicKeyHex, signatureHex: await signMessage(payload, keys.privateKeyHex) },
  };
}

/**
 * The buyer commits to the offer the SELLER signed, so that hand is checked first: over these exact
 * terms on this chain, by a key that derives `seller`. A buyer who signed a price edited after the
 * seller's signature, or an offer from someone posing as the seller, would hand the node a sale it
 * refuses - after the buyer had signed it.
 */
async function assertSellerSigned(hand, payload, seller) {
  if (typeof hand?.publicKeyHex !== 'string' || !/^[0-9a-f]{64}$/.test(hand.publicKeyHex)
    || typeof hand?.signatureHex !== 'string') {
    throw new Error(
      "this offer's sellerAuthorization needs a 32-byte lowercase-hex publicKeyHex and a signatureHex. "
      + 'Nothing was signed',
    );
  }
  if (!(await verifyMessage(payload, hand.signatureHex, hand.publicKeyHex))) {
    throw new Error(
      "the seller's signature on this offer does not verify over these terms on this chain: the terms "
      + 'changed after the seller signed, or it was signed for another chain. Nothing was signed',
    );
  }
  const signer = await deriveAddress(hand.publicKeyHex);
  if (signer !== seller) {
    throw new Error(
      `this offer names ${seller} as the seller, but its sellerAuthorization key derives ${signer}. `
      + 'Nothing was signed',
    );
  }
}

/** Both hands at once, for a caller that legitimately holds both keys. */
export async function signWnftTransfer(terms, chainBinding, sellerKeys, buyerKeys) {
  return signWnftTransferAsBuyer(
    await signWnftTransferAsSeller(terms, chainBinding, sellerKeys),
    chainBinding,
    buyerKeys,
  );
}
