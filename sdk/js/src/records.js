// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The records a client signs that are not a transfer.
 *
 * **Why this had to exist before the SDK was an SDK.** `crypto.js` can sign one thing: a transfer.
 * This chain spends only under a proved STR.domain. A key this SDK makes can receive forever; its
 * first spend is refused - *sender has no proved STR.domain; SourceLess requires one to spend* -
 * unless the first two records below have settled, or the account holds 1,000 STR available and
 * no booked name, in which case the block that carries the spend locks 1,000 STR and gives the
 * account a name the chain generates (Nafnfestr). `Client#send` refuses to sign that spend
 * unless it is told a derived name is wanted. This said *spend never* until 2026-11-23.
 *
 * Five kinds, and between them they are the difference between reading the chain and using it:
 *
 *  1. **the claim** ({@link signDomainClaim}, posted to `allocateDomain`) reserves a name. It
 *     costs nothing and locks nothing, and an allocated address may RECEIVE and no more;
 *  2. **the proof** ({@link signDomainProof}, posted to `submitRegistration`) locks 1,000 STR -
 *     5,000 for a business name - and mints the wNFT. Only once a block carries it does the
 *     account transact. The lock is not a fee: it stays the holder's, frozen, and comes back
 *     through Helgrind if the name is ever burned;
 *  3. **the rotation** ({@link signKeyRotation}) moves an account's whole standing to a new key
 *     and retires the old address permanently;
 *  4. **the delegation** ({@link signGefjonRecord}) opens a bounded authority for somebody else
 *     to spend from your account, closes one, or exercises one;
 *  5. **the authorization** ({@link signCallAuthorization}) authorises one contract call.
 *
 * Six more live in `record-kinds.js` and are re-exported from here: a domain burn, a relinquish, a
 * lapse burn, a domain sale, a WSTR wrap or unwrap, and a validator bond.
 *
 * WHAT MAKES THIS DELICATE
 * ------------------------
 * Every payload here is a **named field fold**: the chain lists the fields it signs rather than
 * spreading whatever the caller attached. That is what makes each one reproducible, and also what
 * makes getting one wrong silent. One extra key, one missing key, one chain integer written as a
 * JSON number, and the digest moves - the node then refuses a correctly-signed record and the
 * holder reads *invalid signature*, which blames their key for a bug in this file.
 *
 * So nothing here is written from the prose. Every payload is pinned byte for byte against
 * `spec/conformance-vectors.json` in `test/records.test.mjs`.
 */

import {
  canonicalStringify, deriveAddress, publicKeyHexFromPrivate, sha256Hex, signMessage,
} from './crypto.js';

// A burn, a relinquish, a lapse burn, a domain sale, a wrap and a validator bond. Kept in their own
// file for size and re-exported here, so `records` stays the one place a caller looks.
export * from './record-kinds.js';

/**
 * A chain count - an amount, a nonce, a height - as a bigint, or a refusal naming the field.
 *
 * A bigint, a safe integer, or plain ASCII decimal digits; never negative. The builders below used
 * `BigInt(x)`, which reads `' 7 '` as 7, `'+5'` as 5, `'0x10'` as 16 and `''` as ZERO, so a blank or
 * mistyped nonce or cap was signed as a different number without a word. Found by an independent
 * review on 2026-12-01; `sourceless.crypto.chain_count` is the same rule.
 */
export function chainCount(value, field) {
  let number;
  if (typeof value === 'bigint') number = value;
  else if (typeof value === 'number' && Number.isSafeInteger(value)) number = BigInt(value);
  else if (typeof value === 'string' && /^-?[0-9]+$/.test(value)) number = BigInt(value);
  else {
    throw new Error(
      `${field} is a whole number of the chain's units - a bigint, a safe integer or plain decimal `
      + `digits - not ${typeof value === 'string' ? JSON.stringify(value) : String(value)}. Nothing was signed`,
    );
  }
  if (number < 0n) throw new Error(`${field} cannot be negative, and ${number} is. Nothing was signed`);
  return number;
}

/**
 * The address a signing key really derives, after checking its public key is its private key's.
 *
 * Read from the KEY and never from the `address` the key object carries: an object claiming one
 * address over another key's material passed every signer check here until 2026-12-04, and signed
 * a record the chain then refused on the address binding. The private key is never named in the
 * refusal.
 */
export async function signingAddressOf(keys) {
  const publicKeyHex = keys?.publicKeyHex;
  let derived;
  try {
    derived = await publicKeyHexFromPrivate(keys?.privateKeyHex);
  } catch {
    derived = undefined;
  }
  if (typeof publicKeyHex !== 'string' || derived !== publicKeyHex) {
    throw new Error(
      `the public key offered (${String(publicKeyHex)}) is not the one this private key derives. `
      + 'Nothing was signed',
    );
  }
  return deriveAddress(publicKeyHex);
}

/** Refuses a rotation hand signed by a key that is not the address the terms name. */
async function heldBy(keys, address, hand, field) {
  const derived = await signingAddressOf(keys);
  if (derived !== address) {
    throw new Error(
      `the ${hand} hand of a rotation is signed by its ${field} address, which these terms name as `
      + `${address}; the key offered derives ${derived}. Nothing was signed.`,
    );
  }
}

// ---------------------------------------------------------------------------
// STR.domain
// ---------------------------------------------------------------------------

export const STR_DOMAIN_PREFIX = 'STR.';
export const MAX_IDENTIFIER_LENGTH = 64;
export const STR_DECIMALS = 13;
export const DOMAIN_LOCK_MINOR = 1_000n * 10n ** BigInt(STR_DECIMALS);
export const BUSINESS_DOMAIN_LOCK_MINOR = 5_000n * 10n ** BigInt(STR_DECIMALS);

export const DOMAIN_CLAIM_DOMAIN = 'str-domain-claim-v1';
export const DOMAIN_PROOF_DOMAIN = 'str-domain-proof-v1';

/**
 * `normalizeStrDomain` from `src/identity/str-domain.ts`, character for character.
 *
 * `toLowerCase()` and never `toLocaleLowerCase()`: the locale-aware form maps I to a dotless i
 * under a Turkish locale, so a browser in Istanbul would claim a DIFFERENT name than the same text
 * claimed anywhere else. The identifier is ASCII-restricted just above, where `toLowerCase()` is
 * locale-independent by definition - which is what makes that safe rather than merely unlikely to
 * bite.
 */
export function normalizeStrDomain(input) {
  const trimmed = String(input ?? '').trim();
  if (!trimmed) throw new Error('STR domain is required');
  if (/\s/.test(trimmed)) throw new Error(`STR domain may not contain spaces: ${input}`);
  if (/\.str$/i.test(trimmed) && !/^str\./i.test(trimmed)) {
    throw new Error(
      `'${trimmed}' uses the deprecated <name>.str format; use STR.${trimmed.replace(/\.str$/i, '')}`,
    );
  }
  if (!/^str\./i.test(trimmed)) throw new Error(`STR domain must start with 'STR.': ${input}`);
  const identifier = trimmed.slice(STR_DOMAIN_PREFIX.length);
  if (!identifier) throw new Error('STR domain needs an identifier after the prefix');
  if (identifier.length > MAX_IDENTIFIER_LENGTH) {
    throw new Error(`STR domain identifier exceeds ${MAX_IDENTIFIER_LENGTH} characters`);
  }
  if (!/^[a-zA-Z0-9\-_.]+$/.test(identifier)) {
    throw new Error(`STR domain identifier has invalid characters: ${identifier}`);
  }
  return `${STR_DOMAIN_PREFIX}${identifier.toLowerCase()}`;
}

export function isValidStrDomain(input) {
  try {
    normalizeStrDomain(input);
    return true;
  } catch {
    return false;
  }
}

/** One wNFT per domain, forever, at an id both sides derive rather than exchange. */
export async function wnftIdForDomain(domain) {
  return sha256Hex(`wnft:str-domain:v1:${normalizeStrDomain(domain)}`);
}

/**
 * What a class costs to hold. The chain derives this and never reads it off a record.
 *
 * Which is why a proof naming a lock the class does not require is refused: the amount in the
 * payload is checked against this, not trusted from it.
 */
export function requiredLockMinor(domainClass = 'personal') {
  if (domainClass !== 'personal' && domainClass !== 'business') {
    throw new Error(
      `a domain class is 'personal' or 'business'; received ${JSON.stringify(domainClass)}. There `
      + 'is no third class, and an unrecognised one is refused rather than treated as personal.',
    );
  }
  return domainClass === 'business' ? BUSINESS_DOMAIN_LOCK_MINOR : DOMAIN_LOCK_MINOR;
}

/**
 * The Gemini pair, present only when the record declares post-quantum material at all.
 *
 * **Presence, not validity**, exactly as the chain does it: a malformed declaration must still
 * produce stable bytes so the verifier refuses it by name rather than by "signature does not
 * verify", which would blame the wrong thing.
 *
 * **Absent when absent, and that is load-bearing.** A classical claim folds exactly five keys and
 * a classical proof exactly seven. An unconditional `pqSuite: undefined` is byte-identical today
 * and moves every digest the day somebody makes it `null` - so the branch is conditional rather
 * than relying on the encoder to drop it.
 *
 * Unpinned by the conformance vectors, which carry classical records only. Implemented because
 * leaving it out would make a Gemini record's classical half unverifiable here, and named as
 * unpinned because saying it is checked would not be true.
 */
function pqTail(record) {
  const declares = record.pqSuite !== undefined || record.pqPublicKeyHex !== undefined;
  if (!declares) return {};
  return { pqSuite: record.pqSuite ?? null, pqPublicKeyHex: record.pqPublicKeyHex ?? null };
}

/**
 * Refuses to sign for a Gemini identity by name, rather than signing half of one.
 *
 * Given the KEYPAIR and not the record, because that is where a caller's post-quantum material
 * actually arrives: a `GeminiKeypair` carries `pqPublicKeyHex`, and its `address` commits to both
 * keys - so a claim built from one here would name a `walletAddress` that the classical public key
 * does not derive, and the chain would refuse it while pointing at the key rather than at the
 * missing lattice half.
 *
 * Checked against the unsigned record too, for a caller that attaches the fields by hand.
 */
function assertClassical(source, what) {
  if (source?.pqSuite !== undefined || source?.pqPublicKeyHex !== undefined
    || source?.pqSignatureHex !== undefined) {
    throw new Error(
      `this SDK cannot sign a Gemini (ed25519+ml-dsa-65) ${what}: WebCrypto has no ML-DSA-65. The `
      + 'classical half of the payload is produced correctly here, so a Gemini record can be '
      + 'VERIFIED against it, but the lattice half has to be signed by a runtime that has one.',
    );
  }
}

/** `domainClaimPayload`. Five keys for a classical claim, and the count is load-bearing. */
export function domainClaimPayload(claim) {
  return canonicalStringify({
    domain: DOMAIN_CLAIM_DOMAIN,
    strDomain: claim.domain,
    walletAddress: claim.walletAddress,
    publicKeyHex: claim.publicKeyHex,
    allocatedAtMs: claim.allocatedAtMs,
    ...pqTail(claim),
  });
}

/**
 * The signed claim to a name, ready for `allocateDomain`.
 *
 * It allocates to the SIGNER and there is no argument for anything else. A claim used to be a bare
 * (domain, address) pair, which let a stranger reserve every desirable name for free AND allocate
 * names pointing at somebody else's wallet; the signature is what makes *you can only ever
 * allocate to yourself* true rather than merely intended.
 */
export async function signDomainClaim(domain, keys, { allocatedAtMs = Date.now() } = {}) {
  const unsigned = {
    domain: normalizeStrDomain(domain),
    walletAddress: keys.address,
    allocatedAtMs,
    publicKeyHex: keys.publicKeyHex,
  };
  assertClassical(keys, 'domain claim');
  assertClassical(unsigned, 'domain claim');
  return { ...unsigned, signatureHex: await signMessage(domainClaimPayload(unsigned), keys.privateKeyHex) };
}

/**
 * `domainProofPayload`, and `domainClass` is deliberately NOT in it.
 *
 * The class rides on the record; the AMOUNT is what the payload commits to, because the chain
 * derives the amount from the class and refuses a proof whose lock does not meet it. A port that
 * helpfully added `domainClass` here would produce a digest no node computes, and the refusal a
 * holder would read is *signature invalid* about a proof signed correctly - the worst error a
 * wallet can cause, because it blames the key.
 */
export function domainProofPayload(proof) {
  return canonicalStringify({
    domain: DOMAIN_PROOF_DOMAIN,
    strDomain: proof.domain,
    walletAddress: proof.walletAddress,
    publicKeyHex: proof.publicKeyHex,
    wnftId: proof.wnftId,
    lockedMinor: chainCount(proof.lockedMinor, 'lockedMinor'),
    provedAtMs: proof.provedAtMs,
    ...pqTail(proof),
  });
}

/**
 * The signed proof that locks the STR and mints the wNFT, ready for `submitRegistration`.
 *
 * `lockedMinor` goes out as a DECIMAL STRING, like every chain integer on this wire, and the node
 * promotes it back. A JSON number here would be 10^16 through a double: exact today, and one
 * governance vote away from not being.
 */
export async function signDomainProof(
  domain, keys, { domainClass = 'personal', provedAtMs = Date.now() } = {},
) {
  const normalized = normalizeStrDomain(domain);
  const unsigned = {
    domain: normalized,
    walletAddress: keys.address,
    publicKeyHex: keys.publicKeyHex,
    wnftId: await wnftIdForDomain(normalized),
    lockedMinor: requiredLockMinor(domainClass),
    provedAtMs,
    ...(domainClass === 'business' ? { domainClass } : {}),
  };
  assertClassical(keys, 'domain proof');
  assertClassical(unsigned, 'domain proof');
  return {
    ...unsigned,
    lockedMinor: unsigned.lockedMinor.toString(),
    signatureHex: await signMessage(domainProofPayload(unsigned), keys.privateKeyHex),
  };
}

// ---------------------------------------------------------------------------
// Hamskipti: the account key rotation
// ---------------------------------------------------------------------------

export const KEY_ROTATION_RECORD_DOMAIN = 'str-key-rotation-v1';

/**
 * The bytes BOTH hands sign, with neither signature in them.
 *
 * Bound to the chain, so a rotation signed for a testnet does not carry to mainnet; bound to the
 * nonce, so it cannot be replayed and CAN be withdrawn by spending that nonce on anything else;
 * bound to `rotationIndex`, so a rotation signed for one position in the lineage cannot settle at
 * another.
 *
 * `rotationIndex` stays a JSON number and `nonce` becomes a decimal string. That asymmetry is the
 * chain's and is not a detail: promoting the index would make the record re-encode differently
 * from the bytes both keys signed.
 */
export function keyRotationPayload(record, chainBinding) {
  const { fromAuthorization, toAuthorization, ...terms } = record;
  return canonicalStringify({
    domain: KEY_ROTATION_RECORD_DOMAIN,
    chainBinding,
    ...terms,
    nonce: chainCount(terms.nonce, 'nonce'),
  });
}

/** The four terms of a rotation, each a fact the chain checks against its own state. */
export function keyRotationTerms(fromAddress, toAddress, rotationIndex, nonce) {
  if (!Number.isSafeInteger(rotationIndex) || rotationIndex < 0) {
    throw new Error('rotationIndex is a count of earlier rotations and cannot be negative');
  }
  return {
    kind: 'key-rotation',
    from: fromAddress,
    to: toAddress,
    rotationIndex,
    nonce: chainCount(nonce, 'nonce'),
  };
}

/**
 * The old key's hand. The result is deliberately NOT a submittable record.
 *
 * It is a half-signed OFFER and it binds nobody: the far side is not proved to exist yet.
 */
export async function signKeyRotationAsHolder(terms, chainBinding, keys) {
  // The key must be the one `terms.from` names: a rotation is irreversible, and one signed by
  // another key is a refusal the chain gives a block later.
  await heldBy(keys, terms.from, 'retiring', 'from');
  const payload = keyRotationPayload(terms, chainBinding);
  return {
    ...terms,
    fromAuthorization: {
      publicKeyHex: keys.publicKeyHex,
      signatureHex: await signMessage(payload, keys.privateKeyHex),
    },
  };
}

/**
 * The new key's hand, closing a rotation the old key already authorised.
 *
 * The new key signs the same payload, which excludes both authorizations, so neither hand is
 * inside what the other signed - which is what makes a swapped pair fail on the address binding
 * rather than on a label a forger could edit.
 */
export async function signKeyRotationAsSuccessor(offer, chainBinding, keys) {
  if (offer.fromAuthorization === undefined) {
    throw new Error(
      'a rotation is closed in the order it happens: the retiring key signs first. This record '
      + 'carries no fromAuthorization, so there is nothing to close.',
    );
  }
  await heldBy(keys, offer.to, 'successor', 'to');
  const { fromAuthorization, ...terms } = offer;
  const payload = keyRotationPayload(terms, chainBinding);
  return {
    ...terms,
    nonce: chainCount(terms.nonce, 'nonce').toString(),
    fromAuthorization,
    toAuthorization: {
      publicKeyHex: keys.publicKeyHex,
      signatureHex: await signMessage(payload, keys.privateKeyHex),
    },
  };
}

/**
 * Both hands at once, which is the ordinary case: one holder, two of their own keys.
 *
 * **This retires `terms.from` permanently and chain-wide.** After it applies nothing may be
 * credited to that address, it holds no domain, and it may never claim one. The destination must
 * be VIRGIN - no balance on any ledger, no nonce, no allocation, no proved domain - because a
 * rotation is not a merge and neither "whose domain survives" nor "whose nonce continues" has an
 * answer the holder could have meant.
 */
export async function signKeyRotation(terms, chainBinding, oldKeys, newKeys) {
  const offer = await signKeyRotationAsHolder(terms, chainBinding, oldKeys);
  return signKeyRotationAsSuccessor(offer, chainBinding, newKeys);
}

// ---------------------------------------------------------------------------
// Gefjon: bounded spending delegation
// ---------------------------------------------------------------------------

export const GEFJON_GRANT_DOMAIN = 'str-gefjon-grant-v1';
export const GEFJON_REVOKE_DOMAIN = 'str-gefjon-revoke-v1';
export const GEFJON_SPEND_DOMAIN = 'str-gefjon-spend-v1';

/**
 * A master opening a bounded authority for one address on ONE ledger.
 *
 * Never a set: a delegation over "everything" is the shared key it replaces. `windowBlocks` stays
 * a JSON number for `rotationIndex`'s reason.
 */
export function gefjonGrantPayload(record, chainBinding) {
  return canonicalStringify({
    domain: GEFJON_GRANT_DOMAIN,
    chainBinding,
    master: record.master,
    delegate: record.delegate,
    token: record.token,
    capMinor: chainCount(record.capMinor, 'capMinor').toString(),
    windowBlocks: record.windowBlocks,
    expiresAtHeight: chainCount(record.expiresAtHeight, 'expiresAtHeight').toString(),
    nonce: chainCount(record.nonce, 'nonce').toString(),
  });
}

/** A master closing an authority it opened. Immediate, and it does not reach what was spent. */
export function gefjonRevokePayload(record, chainBinding) {
  return canonicalStringify({
    domain: GEFJON_REVOKE_DOMAIN,
    chainBinding,
    master: record.master,
    delegate: record.delegate,
    token: record.token,
    nonce: chainCount(record.nonce, 'nonce').toString(),
  });
}

/**
 * A delegate moving value out of the master's account, within the authority it holds.
 *
 * `nonce` is the **delegate's** chain-wide nonce and never the master's. The replay boundary
 * belongs to whoever signs: if a spend consumed the master's nonce, one delegate spending would
 * invalidate whatever every other delegate had already signed, and an organisation with fifty
 * delegated signers - the exact case this record exists for - would have a lock convoy at the till.
 */
export function gefjonSpendPayload(record, chainBinding) {
  return canonicalStringify({
    domain: GEFJON_SPEND_DOMAIN,
    chainBinding,
    master: record.master,
    delegate: record.delegate,
    to: record.to,
    token: record.token,
    amountMinor: chainCount(record.amountMinor, 'amountMinor').toString(),
    nonce: chainCount(record.nonce, 'nonce').toString(),
  });
}

const GEFJON_PAYLOADS = {
  'gefjon-grant': gefjonGrantPayload,
  'gefjon-revoke': gefjonRevokePayload,
  'gefjon-spend': gefjonSpendPayload,
};

/**
 * Which chain integers each Gefjon shape carries.
 *
 * Three shapes share one record kind and none carries all four, exactly as
 * `src/gungnir/records.ts` names the union rather than keeping three tables in step with one
 * signature check.
 */
const GEFJON_BIGINTS = {
  'gefjon-grant': ['capMinor', 'expiresAtHeight', 'nonce'],
  'gefjon-revoke': ['nonce'],
  'gefjon-spend': ['amountMinor', 'nonce'],
};

/** Who must have signed: the master opens and closes, the DELEGATE spends. */
export function gefjonSignerOf(record) {
  return record.kind === 'gefjon-spend' ? record.delegate : record.master;
}

export function gefjonPayload(record, chainBinding) {
  const build = GEFJON_PAYLOADS[record?.kind];
  if (build === undefined) {
    throw new Error(
      `a delegation record is one of ${Object.keys(GEFJON_PAYLOADS).sort().join(', ')}; received `
      + `${JSON.stringify(record?.kind)}. The three sign different bytes, so there is no generic one.`,
    );
  }
  return build(record, chainBinding);
}

/**
 * Signs a grant, a revocation or a spend, and refuses to sign it with the wrong key.
 *
 * The refusal is the point. A grant signed by the delegate and a spend signed by the master both
 * verify as Ed25519 and both are refused by the chain for a reason a client cannot read off the
 * signature; checking it here costs one comparison and turns a rejected block record into an error
 * at the call site, with the two addresses named.
 */
export async function signGefjonRecord(record, chainBinding, keys) {
  const expected = gefjonSignerOf(record);
  if (expected !== keys.address) {
    const who = record.kind === 'gefjon-spend' ? 'the delegate' : 'the master';
    throw new Error(
      `a ${record.kind} is signed by ${who}, which this record names as ${expected}; the key `
      + `offered derives ${keys.address}. Nothing was signed.`,
    );
  }
  const payload = gefjonPayload(record, chainBinding);
  const out = { ...record };
  delete out.authorization;
  for (const field of GEFJON_BIGINTS[record.kind]) out[field] = chainCount(record[field], field).toString();
  out.authorization = {
    publicKeyHex: keys.publicKeyHex,
    signatureHex: await signMessage(payload, keys.privateKeyHex),
  };
  return out;
}

// ---------------------------------------------------------------------------
// Contracts
// ---------------------------------------------------------------------------

export const ARES_CALL_AUTH_DOMAIN = 'ares-call-authorization:v1';
export const ARES_DEPLOY_AUTH_DOMAIN = 'ares-deploy-authorization:v1';

/**
 * A binding no chain accepts, so a caller who forgets to bind gets a refusal rather than an
 * authorization that verifies on every chain at once. The chain's own default, by the same name.
 */
export const UNBOUND_CHAIN = 'sourceless:unbound-chain';

/**
 * `encodeAresValue` from `src/core/contract-state.ts`, including the hex branch.
 *
 * Type-tagged, so the integer 1, the string `"1"` and `true` are three different values rather
 * than three spellings of one. Length-prefixed, so `s:1:a` and `s:2:ab` cannot be confused by
 * concatenation.
 *
 * The hex branch exists because the encoding is HASHED as UTF-8, and Node's encoder maps every
 * unpaired surrogate to U+FFFD - so a contract storing `"\ud800"` and one storing `"�"`
 * produced the identical slot commitment. Lengths and hex are counted in UTF-16 code units, which
 * is what `String.prototype.length` already is here; a port to a language that counts code POINTS
 * has to do this deliberately, which is why the conformance vector carries an emoji.
 */
export function encodeAresValue(value) {
  if (typeof value === 'bigint') return `i:${value.toString()}`;
  if (typeof value === 'boolean') return `b:${value ? '1' : '0'}`;
  if (typeof value === 'number') {
    throw new Error(
      `refusing to encode the number ${value} as a contract integer: an Ares integer is a bigint, `
      + `and a JSON number past 2^53 is already wrong. Write it as ${value}n.`,
    );
  }
  if (typeof value !== 'string') {
    throw new Error(
      `a contract argument is a bigint, a boolean or a string; received ${typeof value}`,
    );
  }
  let printable = true;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code > 0x7e) { printable = false; break; }
  }
  if (printable) return `s:${value.length}:${value}`;
  let hex = '';
  for (let index = 0; index < value.length; index += 1) {
    hex += value.charCodeAt(index).toString(16).padStart(4, '0');
  }
  return `u:${value.length}:${hex}`;
}

/**
 * The argument list as the JSON-RPC door reads it, which is NOT how it is signed.
 *
 * Two encodings for one list and both are right. {@link encodeAresValue} produces the bytes inside
 * the signature; this produces the JSON the node parses. They differ because JSON has no integer
 * type that can carry a contract integer and no way to tell the string `"5"` from the number five,
 * and the door resolves that by rule rather than by guess: a boolean is a boolean, a contract
 * integer is a decimal STRING, and text is `{ string: "..." }`.
 *
 * A client that sent text bare would have every all-digit argument silently become an integer, so
 * a contract taking a postcode or an account number would receive a different value than the
 * caller typed - under a signature that covers the value they meant.
 */
export function aresArgsToWire(args = []) {
  return [...args].map((value, index) => {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'string') return { string: value };
    throw new Error(
      `args[${index}] is a ${typeof value}: a contract argument is a bigint, a boolean or a `
      + 'string, and nothing else has an Ares type to become.',
    );
  });
}

/**
 * The exact bytes a caller signs to authorise ONE call.
 *
 * `chain` is the binding that stops an authorization crossing chains, and leaving it out is not a
 * smaller mistake than getting it wrong: a contract's address derives from its name, bytecode,
 * deployer and salt, so the same deployment sits at the same address on mainnet, on a testnet and
 * on a fork. Without the binding an authorization captured on one executes on another wherever
 * the caller's nonce lines up. It is a required parameter here rather than a defaulted one for
 * that reason.
 */
export function callAuthorizationPayload({ contractAddress, functionName, args = [], caller, nonce, chain }) {
  if (typeof chain !== 'string' || chain === '') {
    throw new Error(
      'chain is required: it is the binding that stops this authorization executing on a different '
      + `SourceLess chain at the same contract address. Pass the node's chainBinding, or `
      + `${JSON.stringify(UNBOUND_CHAIN)} if you genuinely want one no chain accepts.`,
    );
  }
  return canonicalStringify({
    domain: ARES_CALL_AUTH_DOMAIN,
    chain,
    contractAddress,
    functionName,
    args: [...args].map(encodeAresValue),
    caller,
    nonce: chainCount(nonce, 'nonce').toString(),
  });
}

/**
 * Signs one contract call, from a key that never leaves this context.
 *
 * `nonce` leaves as a decimal string and the node promotes it back. That promotion is not
 * cosmetic: every contract deploy and call submitted over JSON-RPC was refused on every realm
 * until the node learned to promote this field, because `'0' !== 0n`, and the refusal read *nonce
 * 0 is not the expected 0* - which is why nobody read it as a type error. Read the nonce from
 * `contractNonce`, never from `nonce`: they are two different counters.
 */
export async function signCallAuthorization(keys, { contractAddress, functionName, args = [], nonce, chain }) {
  const payload = callAuthorizationPayload({
    contractAddress, functionName, args, caller: keys.address, nonce, chain,
  });
  return {
    callerAddress: keys.address,
    publicKeyHex: keys.publicKeyHex,
    nonce: chainCount(nonce, 'nonce').toString(),
    signatureHex: await signMessage(payload, keys.privateKeyHex),
  };
}

/**
 * The exact bytes a deployer signs: over COMPILED BYTECODE, not over the source text.
 *
 * Which is why this SDK can build the payload and cannot build the input. There is no AresLang
 * compiler here, so the bytecode has to come from somewhere the caller trusts - and a client that
 * asked a node to compile for it would be signing over bytes it never saw, which is the one thing
 * a deploy authorization exists to prevent. See `sdk/README.md`.
 */
export function deployAuthorizationPayload({ name, bytecodeHex, deployer, salt = '', nonce, chain }) {
  return canonicalStringify({
    domain: ARES_DEPLOY_AUTH_DOMAIN,
    chain,
    name,
    bytecodeHex,
    deployer,
    salt,
    nonce: chainCount(nonce, 'nonce').toString(),
  });
}

/** Signs one deployment, over bytecode the CALLER compiled. Never over source. */
export async function signDeployAuthorization(keys, { name, bytecodeHex, salt = '', nonce, chain }) {
  if (!/^([0-9a-f]{2})+$/.test(bytecodeHex ?? '')) {
    throw new Error(
      'bytecodeHex is the compiled container in lowercase hex. Refusing to sign over something '
      + 'that is not bytecode: a deploy authorization is a statement about the exact bytes that '
      + 'will run.',
    );
  }
  const payload = deployAuthorizationPayload({
    name, bytecodeHex, deployer: keys.address, salt, nonce, chain,
  });
  return {
    callerAddress: keys.address,
    publicKeyHex: keys.publicKeyHex,
    nonce: chainCount(nonce, 'nonce').toString(),
    signatureHex: await signMessage(payload, keys.privateKeyHex),
  };
}
