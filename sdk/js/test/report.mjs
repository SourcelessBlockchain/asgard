// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * Every conformance vector, one line each, pass or fail — and the value this SDK actually produced.
 *
 * The test suite next door asserts the same facts, but it reports a count of test FUNCTIONS: one
 * failing assertion inside a loop over three vectors hides the other two and names neither. This
 * walks the vector file itself, so the number it prints is a number of vectors, and a failure
 * names the vector, the expectation and what this SDK produced instead.
 *
 * It exists for a second reason: `--json` emits every produced value keyed by a vector id that
 * `sdk/python/tests/report.py` emits under the SAME ids, so the two clients can be compared to
 * each other rather than only to the file. Two clients that each match the vectors agree; two
 * clients that agree with each other may still both be wrong; this repository needs both checks,
 * and `node sdk/conformance-report.mjs` runs them together.
 *
 * Run: `node sdk/js/test/report.mjs` or `node sdk/js/test/report.mjs --json`.
 */

import * as crypto from '../src/crypto.js';
import * as records from '../src/records.js';
import { WORDLIST } from '../src/wordlist.js';
import * as hostless from '../src/hostless.js';
import { unpackCorona } from '../src/corona.js';
import { plaintextOf, resealed, sha256 } from './hostless-fixtures.mjs';
import { VECTORS, decode } from './vectors.mjs';

/** One measured value: what was asked for, what the vector says, what this SDK produced. */
const results = [];

async function check(id, expected, produce) {
  let actual;
  let error = null;
  try {
    actual = await produce();
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  const value = error === null ? String(actual) : null;
  results.push({
    id,
    expected: expected === undefined ? null : String(expected),
    actual: value,
    ok: error === null && (expected === undefined || value === String(expected)),
    error,
  });
}

/** A value with no vector behind it: recorded for the cross-language comparison only. */
async function observe(id, produce) {
  await check(id, undefined, produce);
}

async function run() {
  // --- addresses -----------------------------------------------------------
  for (const [i, v] of VECTORS.addresses.entries()) {
    await check(`addresses[${i}].publicKeyHex`, v.publicKeyHex,
      () => crypto.publicKeyHexFromPrivate(v.privateKeyHex));
    await check(`addresses[${i}].address`, v.address,
      () => crypto.deriveAddress(v.publicKeyHex));
    await check(`addresses[${i}].isValidAddress`, 'true',
      () => crypto.isValidAddress(v.address));
    const broken = v.address.slice(0, -1) + (v.address.at(-1) === '0' ? '1' : '0');
    await check(`addresses[${i}].rejectsBrokenChecksum`, 'false',
      () => crypto.isValidAddress(broken));
  }

  // --- seed derivation -----------------------------------------------------
  for (const [i, v] of VECTORS.seedDerived.entries()) {
    await check(`seedDerived[${i}].privateKeyHex`, v.privateKeyHex,
      async () => (await crypto.deriveKeypairFromSeed(v.seed)).privateKeyHex);
    await check(`seedDerived[${i}].publicKeyHex`, v.publicKeyHex,
      async () => (await crypto.deriveKeypairFromSeed(v.seed)).publicKeyHex);
    await check(`seedDerived[${i}].address`, v.address,
      async () => (await crypto.deriveKeypairFromSeed(v.seed)).address);
  }

  // --- BIP-39 and the Ariadne derivation -----------------------------------
  for (const [i, v] of VECTORS.mnemonics.entries()) {
    await check(`mnemonics[${i}].entropyHex`, v.entropyHex,
      async () => crypto.toHex(await crypto.mnemonicToEntropy(v.mnemonic)));
    await check(`mnemonics[${i}].mnemonic`, v.mnemonic,
      () => crypto.entropyToMnemonic(crypto.fromHex(v.entropyHex)));
    await check(`mnemonics[${i}].seedHex`, v.seedHex,
      async () => crypto.toHex(await crypto.mnemonicToSeed(v.mnemonic)));
    await check(`mnemonics[${i}].seedWithPassphraseHex`, v.seedWithPassphraseHex,
      async () => crypto.toHex(await crypto.mnemonicToSeed(v.mnemonic, 'TREZOR')));
    await check(`mnemonics[${i}].account.privateKeyHex`, v.account.privateKeyHex,
      async () => (await crypto.accountKeypairFromMnemonic(v.mnemonic)).privateKeyHex);
    await check(`mnemonics[${i}].account.publicKeyHex`, v.account.publicKeyHex,
      async () => (await crypto.accountKeypairFromMnemonic(v.mnemonic)).publicKeyHex);
    await check(`mnemonics[${i}].account.address`, v.account.address,
      async () => (await crypto.accountKeypairFromMnemonic(v.mnemonic)).address);
    await check(`mnemonics[${i}].vaultRotation1.address`, v.vaultRotation1.address,
      async () => (await crypto.vaultKeypairFromMnemonic(v.mnemonic, 1)).address);
    for (const a of v.accounts) {
      await check(`mnemonics[${i}].accounts[${a.index}].address`, a.address,
        async () => (await crypto.accountKeypairFromMnemonic(v.mnemonic, '', a.index)).address);
    }
  }

  // --- canonical encoding --------------------------------------------------
  for (const [i, v] of VECTORS.canonical.entries()) {
    await check(`canonical[${i}]`, v.encoded, () => crypto.canonicalStringify(decode(v.value)));
  }

  // --- message signatures --------------------------------------------------
  for (const [i, v] of VECTORS.signatures.entries()) {
    await check(`signatures[${i}].signatureHex`, v.signatureHex,
      () => crypto.signMessage(v.message, v.privateKeyHex));
    await check(`signatures[${i}].verifies`, 'true',
      () => crypto.verifyMessage(v.message, v.signatureHex, v.publicKeyHex));
  }

  // --- transfers -----------------------------------------------------------
  for (const [i, v] of VECTORS.transactions.entries()) {
    const unsigned = decode(v.unsigned);
    await check(`transactions[${i}].signingPayload`, v.signingPayload,
      () => crypto.transactionSigningPayload(unsigned, v.chainId, v.genesisHashHex));
    await check(`transactions[${i}].transactionId`, v.transactionId,
      () => crypto.transactionId(unsigned, v.chainId, v.genesisHashHex));
    await check(`transactions[${i}].signatureHex`, v.signatureHex,
      async () => (await crypto.signTransaction(
        unsigned, v.privateKeyHex, v.chainId, v.genesisHashHex,
      )).signatureHex);
    await check(`transactions[${i}].signedRecord.id`, v.transactionId,
      async () => (await crypto.signTransaction(
        unsigned, v.privateKeyHex, v.chainId, v.genesisHashHex,
      )).id);
  }

  // --- records -------------------------------------------------------------
  const R = VECTORS.records;
  const binding = R.chainBinding;
  const holder = await crypto.keypairFromPrivate(R.holder.privateKeyHex);
  const successor = await crypto.keypairFromPrivate(R.successor.privateKeyHex);
  const delegate = await crypto.keypairFromPrivate(R.delegate.privateKeyHex);

  await check('records.holder.address', R.holder.address, () => holder.address);
  await check('records.successor.address', R.successor.address, () => successor.address);
  await check('records.delegate.address', R.delegate.address, () => delegate.address);

  const claim = R.domainClaim;
  await check('records.domainClaim.signingPayload', claim.signingPayload,
    () => records.domainClaimPayload(decode(claim.terms)));
  await check('records.domainClaim.signatureHex', claim.signatureHex,
    async () => (await records.signDomainClaim(claim.terms.domain, holder, {
      allocatedAtMs: claim.terms.allocatedAtMs,
    })).signatureHex);

  for (const [i, proof] of R.domainProofs.entries()) {
    await check(`records.domainProofs[${i}].signingPayload`, proof.signingPayload,
      () => records.domainProofPayload(decode(proof.terms)));
    await check(`records.domainProofs[${i}].signatureHex`, proof.signatureHex,
      async () => (await records.signDomainProof(proof.terms.domain, holder, {
        domainClass: proof.domainClass,
        provedAtMs: proof.terms.provedAtMs,
      })).signatureHex);
    await check(`records.domainProofs[${i}].wnftId`, proof.terms.wnftId,
      () => records.wnftIdForDomain(proof.terms.domain));
    await check(`records.domainProofs[${i}].lockedMinor`, proof.terms.lockedMinor.$big,
      () => records.requiredLockMinor(proof.domainClass).toString());
  }

  const rotation = R.keyRotation;
  const terms = decode(rotation.terms);
  await check('records.keyRotation.signingPayload', rotation.signingPayload,
    () => records.keyRotationPayload(terms, binding));
  await check('records.keyRotation.fromAuthorization.signatureHex',
    rotation.fromAuthorization.signatureHex,
    async () => (await records.signKeyRotation(terms, binding, holder, successor))
      .fromAuthorization.signatureHex);
  await check('records.keyRotation.toAuthorization.signatureHex',
    rotation.toAuthorization.signatureHex,
    async () => (await records.signKeyRotation(terms, binding, holder, successor))
      .toAuthorization.signatureHex);

  for (const [i, g] of R.gefjon.entries()) {
    const record = decode(g.record);
    const keys = g.signer === 'delegate' ? delegate : holder;
    await check(`records.gefjon[${i}].signingPayload`, g.signingPayload,
      () => records.gefjonPayload(record, binding));
    await check(`records.gefjon[${i}].signatureHex`, g.signatureHex,
      async () => (await records.signGefjonRecord(record, binding, keys)).authorization.signatureHex);
    await check(`records.gefjon[${i}].signer`, g.signer === 'delegate' ? delegate.address : holder.address,
      () => records.gefjonSignerOf(record));
  }

  const call = R.callAuthorization;
  await check('records.callAuthorization.signingPayload', call.signingPayload,
    () => records.callAuthorizationPayload(decode(call.input)));
  await check('records.callAuthorization.signatureHex', call.signatureHex,
    async () => (await records.signCallAuthorization(holder, {
      contractAddress: call.input.contractAddress,
      functionName: call.input.functionName,
      args: decode(call.input.args),
      nonce: BigInt(call.input.nonce.$big),
      chain: call.input.chain,
    })).signatureHex);

  const deploy = R.deployAuthorization;
  await check('records.deployAuthorization.signingPayload', deploy.signingPayload,
    () => records.deployAuthorizationPayload(decode(deploy.input)));
  await check('records.deployAuthorization.signatureHex', deploy.signatureHex,
    async () => (await records.signDeployAuthorization(holder, {
      name: deploy.input.name,
      bytecodeHex: deploy.input.bytecodeHex,
      salt: deploy.input.salt,
      nonce: BigInt(deploy.input.nonce.$big),
      chain: deploy.input.chain,
    })).signatureHex);

  // A burn, a relinquish, a lapse burn, a wrap, an unwrap and the three validator bond records.
  const signerOf = { domainBurn: holder, domainRelinquish: holder, domainLapseBurn: delegate };
  const kinds = [
    ...['domainBurn', 'domainRelinquish', 'domainLapseBurn'].map((name) => [`records.${name}`, R[name], signerOf[name]]),
    ...R.wrap.map((v, i) => [`records.wrap[${i}]`, v, holder]),
    ...R.fenrir.map((v, i) => [`records.fenrir[${i}]`, v, delegate]),
  ];
  for (const [id, v, keys] of kinds) {
    const record = decode(v.record);
    await check(`${id}.signingPayload`, v.signingPayload, () => records.recordKindPayload(record, binding));
    await check(`${id}.signatureHex`, v.signatureHex,
      async () => (await records.signRecordKind(record, binding, keys)).authorization.signatureHex);
  }

  const sale = R.wnftTransfer;
  await check('records.wnftTransfer.signingPayload', sale.signingPayload,
    () => records.wnftTransferPayload(decode(sale.terms), binding));
  await check('records.wnftTransfer.sellerAuthorization.signatureHex', sale.sellerAuthorization.signatureHex,
    async () => (await records.signWnftTransfer(decode(sale.terms), binding, holder, successor))
      .sellerAuthorization.signatureHex);
  await check('records.wnftTransfer.buyerAuthorization.signatureHex', sale.buyerAuthorization.signatureHex,
    async () => (await records.signWnftTransfer(decode(sale.terms), binding, holder, successor))
      .buyerAuthorization.signatureHex);

  await hostlessRows();

  // --- values with no vector, recorded so the two clients can be compared ---
  await observe('x.wordlist.length', () => WORDLIST.length);
  await observe('x.wordlist.sha256', () => crypto.sha256Hex(`${WORDLIST.join('\n')}\n`));
  for (const value of ['STR.Alice', 'alice', '  STR.BOB  ', 'STR.a-b_c']) {
    await observe(`x.normalizeStrDomain(${JSON.stringify(value)})`,
      () => records.normalizeStrDomain(value));
  }
  for (const value of [0n, 42n, -7n, 2n ** 70n, true, false, '', 'plain', 'é🔑', 'a:b']) {
    await observe(`x.encodeAresValue(${typeof value === 'bigint' ? `${value}n` : JSON.stringify(value)})`,
      () => records.encodeAresValue(value));
  }
  await observe('x.canonical.nullKept', () => crypto.canonicalStringify({ a: null, c: 1 }));
  await observe('x.canonical.nested',
    () => crypto.canonicalStringify({ b: [1, { z: 1n, a: 'x' }], a: { '': 0 } }));
  const phrase = VECTORS.mnemonics[0].mnemonic;
  for (const [label, typed] of [
    ['bom', `﻿${phrase}`],
    ['fileSeparator', phrase.replace(/ /g, '\x1f')],
    ['zeroWidth', `${phrase}​`],
    ['upper', phrase.toUpperCase()],
    ['doubleSpaced', phrase.replace(/ /g, '  ')],
  ]) {
    await observe(`x.normalizeMnemonic.${label}`, () => crypto.normalizeMnemonic(typed));
  }
  await observe('x.sha256Hex.empty', () => crypto.sha256Hex(''));
  await observe('x.requiredLockMinor.personal', () => records.requiredLockMinor('personal').toString());
  await observe('x.requiredLockMinor.business', () => records.requiredLockMinor('business').toString());

  return results;
}

/** `hostlessRead`: reading a public free space, every value from the vectors' own inputs. */
async function hostlessRows() {
  const H = VECTORS.hostlessRead;
  for (const [i, v] of H.publicKeys.entries()) {
    await check(`hostlessRead.publicKeys[${i}].keyHex`, v.keyHex, () => hostless.publicSpaceKey(v.spaceId));
  }
  for (const [i, v] of H.contents.entries()) {
    const at = `hostlessRead.contents[${i}]`;
    const chunks = resealed(v);
    const digests = [];
    const frames = [];
    for (const [j, chunk] of chunks.entries()) {
      const pinned = v.chunks[j];
      await check(`${at}.chunks[${j}].authTagHex`, pinned.authTagHex, () => chunk.authTagHex);
      await check(`${at}.chunks[${j}].digestHex`, pinned.digestHex, async () => {
        digests[j] = await hostless.chunkDigest(chunk);
        return digests[j];
      });
      await check(`${at}.chunks[${j}].proof`, pinned.proof.join(','),
        async () => (await hostless.proofFor(v.manifest.chunkDigestsHex, j)).join(','));
      await check(`${at}.chunks[${j}].verifies`, 'true', async () => (await hostless.verifyChunkAgainstRoot(
        chunk, pinned.proof, j, v.manifest.rootHex, v.manifest)).accepted);
      frames[j] = await hostless.openChunk(chunk, v.publicSpaceKeyHex).catch(() => undefined);
    }
    await check(`${at}.publicSpaceKeyHex`, v.publicSpaceKeyHex, () => hostless.publicSpaceKey(v.spaceId));
    await check(`${at}.rootHex`, v.manifest.rootHex, () => hostless.merkleRootOf(digests, v.manifest));
    await check(`${at}.verifyManifest`, 'true', async () => (await hostless.verifyManifest(v.manifest, v.manifest.rootHex)).accepted);
    await check(`${at}.plaintextSha256`, v.plaintextSha256, () => sha256(hostless.reassemble(frames, v.manifest)));
    await check(`${at}.plaintextBytes`, v.plaintextBytes, () => plaintextOf(v).length);
    if (v.site !== null) {
      await check(`${at}.site`, crypto.canonicalStringify(v.site.entries),
        async () => crypto.canonicalStringify((await unpackCorona(hostless.reassemble(frames, v.manifest))).entries));
    }
  }
  for (const [i, v] of H.merkle.entries()) {
    await check(`hostlessRead.merkle[${i}].rootHex`, v.rootHex, () => hostless.merkleRootOf(v.digests, v));
    for (const [j, proof] of v.proofs.entries()) {
      await check(`hostlessRead.merkle[${i}].proofs[${j}]`, proof.join(','), async () => (await hostless.proofFor(v.digests, j)).join(','));
    }
  }
  for (const [i, v] of H.refusedManifests.entries()) {
    await check(`hostlessRead.refusedManifests[${i}].accepted`, 'false',
      async () => (await hostless.verifyManifest(v.manifest, v.anchoredRootHex)).accepted);
  }
}

const rows = await run();
const vectorRows = rows.filter((row) => row.expected !== null);
const failed = vectorRows.filter((row) => !row.ok);

if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify({ language: 'javascript', rows }, null, 2)}\n`);
} else {
  for (const row of vectorRows) {
    process.stdout.write(`${row.ok ? 'PASS' : 'FAIL'}  ${row.id}\n`);
    if (!row.ok) {
      process.stdout.write(`      expected: ${row.expected}\n`);
      process.stdout.write(`      actual:   ${row.error === null ? row.actual : `ERROR ${row.error}`}\n`);
    }
  }
  process.stdout.write(
    `\n${vectorRows.length - failed.length}/${vectorRows.length} vector checks passed`
    + ` (${rows.length - vectorRows.length} further values recorded for cross-client comparison)\n`,
  );
}

process.exit(failed.length === 0 ? 0 : 1);
