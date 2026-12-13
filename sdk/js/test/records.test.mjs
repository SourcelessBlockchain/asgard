// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The record signers, checked against the bytes the chain itself folds.
 *
 * Every assertion compares a **signing payload byte for byte** before it compares a signature, and
 * the order is deliberate: a signature that differs tells you only that something is wrong, while a
 * payload that differs tells you which field. Ed25519 as specified is deterministic, so a matching
 * payload and a differing signature would mean a differing Ed25519 - a much larger problem than a
 * field order.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import * as crypto from '../src/crypto.js';
import * as records from '../src/records.js';
import { Client, METHODS } from '../src/client.js';
import { stubFetch } from './stub.mjs';
import { ROOT, VECTORS, decode, keypair } from './vectors.mjs';

const RECORDS = VECTORS.records;
const BINDING = RECORDS.chainBinding;

describe('a domain claim', () => {
  it('folds the payload the chain folds', () => {
    assert.equal(
      records.domainClaimPayload(RECORDS.domainClaim.terms),
      RECORDS.domainClaim.signingPayload,
    );
  });

  it('signs a claim the chain would accept, allocated to the signer', async () => {
    const keys = await keypair(RECORDS.holder);
    const { terms, signatureHex } = RECORDS.domainClaim;
    const claim = await records.signDomainClaim(terms.domain, keys, {
      allocatedAtMs: terms.allocatedAtMs,
    });
    assert.equal(claim.signatureHex, signatureHex);
    // Allocated to the SIGNER and to nobody else. A claim used to be a bare (domain, address)
    // pair, which let a stranger reserve names pointing at somebody else's wallet.
    assert.equal(claim.walletAddress, keys.address);
    assert.equal(claim.publicKeyHex, keys.publicKeyHex);
  });

  it('folds exactly five keys for a classical claim', () => {
    // The count is load-bearing: this payload names its fields, so a sixth key would move the
    // digest of every claim ever signed and therefore the records root of every block that
    // carried one. An unconditional `pqSuite: undefined` is exactly that sixth key the day
    // somebody makes it `null`.
    assert.equal(Object.keys(JSON.parse(RECORDS.domainClaim.signingPayload)).length, 5);
  });

  it('folds both Gemini fields once either is declared, valid or not', () => {
    // Presence, not validity. A malformed declaration must produce stable bytes so the verifier
    // refuses it by name rather than by "signature does not verify".
    const folded = JSON.parse(
      records.domainClaimPayload({ ...RECORDS.domainClaim.terms, pqSuite: 'whatever' }),
    );
    assert.equal(folded.pqSuite, 'whatever');
    assert.equal(folded.pqPublicKeyHex, null);
  });

  it('refuses to SIGN a Gemini proof by name rather than dropping its lattice half', async () => {
    // The claim builder takes no post-quantum arguments, so the refusal is reachable on the proof
    // path, where a caller can attach them. Dropping them silently would produce a digest no node
    // computes and a refusal that names the SIGNATURE - the worst error a client can cause,
    // because it blames the key.
    const keys = await keypair(RECORDS.holder);
    await assert.rejects(
      () => records.signDomainProof('STR.x', { ...keys, pqSuite: 'ed25519+ml-dsa-65' }),
      /ML-DSA-65/,
    );
  });
});

describe('a domain proof', () => {
  it('matches every proof vector', async () => {
    const keys = await keypair(RECORDS.holder);
    for (const vector of RECORDS.domainProofs) {
      const terms = decode(vector.terms);
      assert.equal(records.domainProofPayload(terms), vector.signingPayload);

      const proof = await records.signDomainProof(terms.domain, keys, {
        domainClass: vector.domainClass, provedAtMs: terms.provedAtMs,
      });
      assert.equal(proof.signatureHex, vector.signatureHex);
      assert.equal(proof.wnftId, terms.wnftId);
      // The lock leaves as a decimal string, like every chain integer on this wire.
      assert.equal(proof.lockedMinor, terms.lockedMinor.toString());
      assert.equal(typeof proof.lockedMinor, 'string');
    }
  });

  it('keeps domainClass on the record and out of the payload', () => {
    // The trap. The chain derives the required LOCK from the class and refuses a proof whose lock
    // does not meet it, so the payload commits to the AMOUNT. A port that helpfully folded the
    // class in produces a digest no node computes.
    const business = RECORDS.domainProofs.find((v) => v.domainClass === 'business');
    const folded = JSON.parse(business.signingPayload);
    assert.equal('domainClass' in folded, false);
    assert.equal(Object.keys(folded).length, 7);
    assert.equal(business.terms.domainClass, 'business');
  });

  it('prices the two classes the way the chain prices them', () => {
    assert.equal(records.requiredLockMinor('personal'), 1_000n * 10n ** 13n);
    assert.equal(records.requiredLockMinor('business'), 5_000n * 10n ** 13n);
    // An unrecognised class is refused rather than quietly treated as the cheap one, which would
    // be a 4,000 STR discount available by typo.
    assert.throws(() => records.requiredLockMinor('charity'), /personal/);
  });
});

describe('STR.domain names', () => {
  it('folds case the way the chain does', () => {
    for (const typed of ['STR.Alice', 'str.ALICE', '  STR.alice  ']) {
      assert.equal(records.normalizeStrDomain(typed), 'STR.alice');
    }
  });

  it('refuses the retired form by naming the replacement', () => {
    assert.throws(() => records.normalizeStrDomain('alice.str'), /STR\.alice/);
  });

  it('derives the wNFT id both sides derive, case-folded first', async () => {
    assert.equal(
      await records.wnftIdForDomain('STR.conformance'),
      RECORDS.domainProofs[0].terms.wnftId,
    );
    assert.equal(
      await records.wnftIdForDomain('STR.CONFORMANCE'),
      await records.wnftIdForDomain('STR.conformance'),
    );
  });
});

describe('a key rotation', () => {
  it('folds the payload both hands sign', () => {
    assert.equal(
      records.keyRotationPayload(decode(RECORDS.keyRotation.terms), BINDING),
      RECORDS.keyRotation.signingPayload,
    );
  });

  it('has both hands sign the identical bytes', async () => {
    const record = await records.signKeyRotation(
      decode(RECORDS.keyRotation.terms), BINDING,
      await keypair(RECORDS.holder), await keypair(RECORDS.successor),
    );
    assert.deepEqual(record.fromAuthorization, RECORDS.keyRotation.fromAuthorization);
    assert.deepEqual(record.toAuthorization, RECORDS.keyRotation.toAuthorization);
    // Neither authorization is inside what the other signed, which is what makes a swapped pair
    // fail on the address binding rather than on a label a forger could edit.
    assert.notEqual(
      record.fromAuthorization.signatureHex, record.toAuthorization.signatureHex,
    );
  });

  it('keeps rotationIndex a number and makes nonce a string', async () => {
    const folded = JSON.parse(RECORDS.keyRotation.signingPayload);
    assert.equal(typeof folded.rotationIndex, 'number');
    // Promoting the index would make the record re-encode differently from the bytes both keys
    // signed, and the node would refuse a rotation both holders authorised correctly.
    assert.equal(typeof folded.nonce, 'string');
    const record = await records.signKeyRotation(
      decode(RECORDS.keyRotation.terms), BINDING,
      await keypair(RECORDS.holder), await keypair(RECORDS.successor),
    );
    assert.equal(typeof record.nonce, 'string');
    assert.equal(typeof record.rotationIndex, 'number');
  });

  it('will not close a rotation nobody opened', async () => {
    const successor = await keypair(RECORDS.successor);
    await assert.rejects(
      () => records.signKeyRotationAsSuccessor(decode(RECORDS.keyRotation.terms), BINDING, successor),
      /retiring key signs first/,
    );
  });

  it('derives each hand from its public key rather than the address the key object claims', async () => {
    const holder = await keypair(RECORDS.holder);
    const successor = await keypair(RECORDS.successor);
    const terms = decode(RECORDS.keyRotation.terms);
    // Claims the retiring address; the key is the successor's.
    await assert.rejects(
      () => records.signKeyRotationAsHolder(terms, BINDING, { ...successor, address: holder.address }),
      /derives/,
    );
    // The right public key over somebody else's private key.
    await assert.rejects(
      () => records.signKeyRotationAsHolder(terms, BINDING, { ...holder, privateKeyHex: successor.privateKeyHex }),
      /private key/,
    );
  });

  it('refuses a negative rotation index', () => {
    assert.throws(() => records.keyRotationTerms('a', 'b', -1, 0), /cannot be negative/);
  });
});

describe('a Gefjon delegation', () => {
  const keysFor = (signer) => keypair(signer === 'delegate' ? RECORDS.delegate : RECORDS.holder);

  it('matches every delegation vector', async () => {
    for (const vector of RECORDS.gefjon) {
      const record = decode(vector.record);
      assert.equal(records.gefjonPayload(record, BINDING), vector.signingPayload);
      const signed = await records.signGefjonRecord(record, BINDING, await keysFor(vector.signer));
      assert.equal(signed.authorization.signatureHex, vector.signatureHex);
      assert.equal(signed.authorization.publicKeyHex, vector.publicKeyHex);
    }
  });

  it('sends every chain integer as a decimal string and every count as a number', async () => {
    for (const vector of RECORDS.gefjon) {
      const record = decode(vector.record);
      const signed = await records.signGefjonRecord(record, BINDING, await keysFor(vector.signer));
      for (const field of ['capMinor', 'expiresAtHeight', 'amountMinor', 'nonce']) {
        if (field in signed) assert.equal(typeof signed[field], 'string');
      }
      // `windowBlocks` is a count and stays a JSON number, for `rotationIndex`'s reason.
      if ('windowBlocks' in signed) assert.equal(typeof signed.windowBlocks, 'number');
    }
  });

  it('is signed by the delegate for a spend and by the master for the rest', async () => {
    const spend = decode(RECORDS.gefjon.find((v) => v.record.kind === 'gefjon-spend').record);
    const grant = decode(RECORDS.gefjon.find((v) => v.record.kind === 'gefjon-grant').record);
    assert.equal(records.gefjonSignerOf(spend), spend.delegate);
    assert.equal(records.gefjonSignerOf(grant), grant.master);

    // Signed with the wrong hand it is refused HERE, with both addresses named, rather than by
    // the chain with a reason a client cannot read off the signature.
    const master = await keypair(RECORDS.holder);
    const delegate = await keypair(RECORDS.delegate);
    await assert.rejects(() => records.signGefjonRecord(spend, BINDING, master), /the delegate/);
    await assert.rejects(() => records.signGefjonRecord(grant, BINDING, delegate), /the master/);
  });

  it('refuses a kind it has no payload for', () => {
    assert.throws(() => records.gefjonPayload({ kind: 'gefjon-borrow' }, BINDING), /gefjon-grant/);
  });
});

describe('contract argument encoding', () => {
  it('encodes every shape the chain has a branch for', () => {
    assert.equal(records.encodeAresValue(42n), 'i:42');
    assert.equal(records.encodeAresValue(true), 'b:1');
    assert.equal(records.encodeAresValue(false), 'b:0');
    assert.equal(records.encodeAresValue('plain-ascii'), 's:11:plain-ascii');
  });

  it('counts UTF-16 code units, which is what this language already does', () => {
    // The trap is in the other direction here: `String.prototype.length` IS code units, so this
    // language gets it right by accident and Python has to do it deliberately. The vector carries
    // an emoji so both are pinned to the same answer.
    assert.equal(records.encodeAresValue('key \u{1F511} é'), 'u:8:006b006500790020d83ddd11002000e9');
  });

  it('refuses a number, because an Ares integer is a bigint', () => {
    assert.throws(() => records.encodeAresValue(42), /bigint/);
  });

  it('keeps the wire encoding separate from the signed encoding', () => {
    // Two encodings for one list and both are right: the signature covers `encodeAresValue`, and
    // the door parses this. A client that sent text bare would have every all-digit argument
    // silently become an integer.
    assert.deepEqual(records.aresArgsToWire([5n, true, '5']), ['5', true, { string: '5' }]);
    assert.throws(() => records.aresArgsToWire([5]), /number/);
  });
});

describe('contract authorizations', () => {
  it('matches the call authorization vector', async () => {
    const vector = RECORDS.callAuthorization;
    const input = decode(vector.input);
    const keys = await keypair(RECORDS.holder);
    assert.equal(
      records.callAuthorizationPayload({
        contractAddress: input.contractAddress,
        functionName: input.functionName,
        args: input.args,
        caller: input.caller,
        nonce: input.nonce,
        chain: input.chain,
      }),
      vector.signingPayload,
    );
    const authorization = await records.signCallAuthorization(keys, {
      contractAddress: input.contractAddress,
      functionName: input.functionName,
      args: input.args,
      nonce: input.nonce,
      chain: input.chain,
    });
    assert.equal(authorization.signatureHex, vector.signatureHex);
    // A decimal string on the wire. `'0' !== 0n` refused every contract call submitted over
    // JSON-RPC on every realm until the node learned to promote it back.
    assert.equal(typeof authorization.nonce, 'string');
  });

  it('matches the deploy authorization vector', async () => {
    const vector = RECORDS.deployAuthorization;
    const input = decode(vector.input);
    const keys = await keypair(RECORDS.holder);
    assert.equal(
      records.deployAuthorizationPayload({
        name: input.name,
        bytecodeHex: input.bytecodeHex,
        deployer: input.deployer,
        salt: input.salt,
        nonce: input.nonce,
        chain: input.chain,
      }),
      vector.signingPayload,
    );
    const authorization = await records.signDeployAuthorization(keys, {
      name: input.name,
      bytecodeHex: input.bytecodeHex,
      salt: input.salt,
      nonce: input.nonce,
      chain: input.chain,
    });
    assert.equal(authorization.signatureHex, vector.signatureHex);
  });

  it('refuses to sign a deployment over anything that is not bytecode', async () => {
    // A deploy authorization is a statement about the exact bytes that will run. There is no
    // AresLang compiler here, so the bytecode comes from the caller - and a caller who passed the
    // SOURCE by mistake would be authorising something unrunnable under a signature that looks
    // correct.
    const keys = await keypair(RECORDS.holder);
    await assert.rejects(
      () => records.signDeployAuthorization(keys, {
        name: 'Counter', bytecodeHex: 'contract Counter {}', nonce: 0n, chain: BINDING,
      }),
      /compiled container/,
    );
  });

  it('requires the chain binding rather than defaulting it', () => {
    // A contract's address derives from its name, bytecode, deployer and salt, so the same
    // deployment sits at the same address on mainnet, a testnet and a fork. Without the binding
    // an authorization captured on one executes on another wherever the nonce lines up.
    assert.throws(
      () => records.callAuthorizationPayload({
        contractAddress: 'a', functionName: 'f', args: [], caller: 'c', nonce: 0n,
      }),
      /chain is required/,
    );
    assert.equal(records.UNBOUND_CHAIN, 'sourceless:unbound-chain');
    assert.notEqual(
      records.callAuthorizationPayload({
        contractAddress: 'a', functionName: 'f', args: [], caller: 'c', nonce: 0n, chain: BINDING,
      }),
      records.callAuthorizationPayload({
        contractAddress: 'a', functionName: 'f', args: [], caller: 'c', nonce: 0n,
        chain: records.UNBOUND_CHAIN,
      }),
    );
  });
});

describe('the two SDKs agree with each other, not only with the vectors', () => {
  it('derives the same address from the same phrase as the Python port', async () => {
    // The vectors are the contract and both SDKs are held to them, so this is a belt-and-braces
    // assertion with one job: if the vector file is ever regenerated wrongly, both SDKs would
    // still "pass" against it while disagreeing with the chain. A fixed literal cannot move with
    // the file.
    const account = await crypto.accountKeypairFromMnemonic(
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
    );
    assert.equal(account.address, 'zk13str_c8450a8e7c47e0de5488da5302005ce91711b9c8_a215');
    assert.equal(
      (await crypto.deriveKeypairFromSeed('conformance')).address,
      'zk13str_ff11f8c3e3cff01eeca9d2c4451ff5b587c1f195_3b16',
    );
  });
});

describe('the record kinds this SDK relays and does not sign', () => {
  /**
   * The three READMEs said "eleven" and "eight" about one list. The count is not a number anybody
   * should keep by hand: it is every `submit…` verb except the ones whose record a vector pins and
   * this SDK signs, so it is computed here and each README is held to it. Ten since 2026-12-04,
   * when a burn, a relinquish, a lapse burn, a sale, a wrap and a validator bond gained vectors.
   */
  const SIGNED_HERE = new Set([
    'submitTransaction', 'submitRegistration', 'submitGefjon', 'submitKeyRotation',
    'submitDomainBurn', 'submitDomainRelinquish', 'submitDomainLapseBurn', 'submitWnftTransfer',
    'submitWrapRecord', 'submitFenrir',
  ]);
  it('signs every verb it says it signs', () => {
    // A verb listed here that the client does not publish would make the count below a lie.
    for (const verb of SIGNED_HERE) assert.ok(METHODS.includes(verb), verb);
  });
  const relayed = METHODS.filter((verb) => verb.startsWith('submit') && !SIGNED_HERE.has(verb));
  const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
    'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen',
    'nineteen', 'twenty'];
  const sources = [
    ['sdk/README.md', /Sign (\w+) of the record kinds/],
    ['sdk/js/README.md', /(\w+) record kinds that have no vector yet/],
    ['sdk/python/README.md', /(\w+) record kinds that have no vector yet/],
  ];

  for (const [file, pattern] of sources) {
    const at = path.join(ROOT, file);
    it(`${file} states the count the client publishes`, { skip: !existsSync(at) }, () => {
      const found = readFileSync(at, 'utf8').match(pattern);
      assert.ok(found, `${file} no longer states the count`);
      assert.equal(WORDS.indexOf(found[1].toLowerCase()), relayed.length,
        `${file} says ${found[1]}; the relay-only verbs are ${relayed.length}: ${relayed.join(', ')}`);
    });
  }
});

describe('a deployment signed here and submitted whole', () => {
  /**
   * `sdk/README.md` 3.5 told a caller to submit `deployContract` unsigned and take `bytecodeHex`
   * off the receipt. The node refuses an unsigned deploy at the door and sends no bytecode, so
   * that step could not be followed. The bytes now come from the caller - a published vector, or
   * `strblk wallet deploy <file> --dry-run --json` - and this is the one call that signs them.
   */
  it('signs the bytes it is given with the contract nonce and the chain binding, and sends them', async () => {
    const vector = RECORDS.deployAuthorization;
    const input = decode(vector.input);
    const keys = await keypair(RECORDS.holder);
    const { fetch, sent } = stubFetch({
      genesis: { genesisHashHex: input.chain, chainId: 1, chainBinding: input.chain, identityChainBinding: input.chain },
      contractNonce: { caller: keys.address, nonce: String(input.nonce) },
      deployContract: { status: 'queued' },
    });
    const node = new Client('https://node.test', { fetch });
    await node.authorizedDeploy(keys, {
      name: input.name, source: 'contract Counter {}', bytecodeHex: input.bytecodeHex, salt: input.salt,
    });
    const deploy = sent.find((request) => request.method === 'deployContract').params;
    assert.deepEqual(deploy.source, { name: input.name, source: 'contract Counter {}' });
    assert.equal(deploy.deployer, keys.address);
    assert.equal(deploy.salt, input.salt);
    assert.equal(deploy.authorization.signatureHex, vector.signatureHex);
    assert.equal(deploy.authorization.nonce, String(input.nonce));
  });

  it('sends the source with LF line endings, the text the dry run compiled', async () => {
    // `strblk wallet deploy --dry-run` compiles the source with CRLF made LF. A file saved on
    // Windows and sent as it is would ask the node to compile a different text from the one whose
    // bytes were signed, so this sends the same normalised text the dry run reports.
    const vector = RECORDS.deployAuthorization;
    const input = decode(vector.input);
    const keys = await keypair(RECORDS.holder);
    const { fetch, sent } = stubFetch({
      genesis: { genesisHashHex: input.chain, chainId: 1, chainBinding: input.chain, identityChainBinding: input.chain },
      contractNonce: { caller: keys.address, nonce: String(input.nonce) },
      deployContract: { status: 'queued' },
    });
    const node = new Client('https://node.test', { fetch });
    await node.authorizedDeploy(keys, {
      name: input.name, source: 'contract Counter {\r\n}\r\n', bytecodeHex: input.bytecodeHex, salt: input.salt,
    });
    const deploy = sent.find((request) => request.method === 'deployContract').params;
    assert.equal(deploy.source.source, 'contract Counter {\n}\n');
  });

  it('refuses source in place of bytecode before anything is sent', async () => {
    const keys = await keypair(RECORDS.holder);
    const { fetch, sent } = stubFetch({});
    const node = new Client('https://node.test', { fetch });
    await assert.rejects(
      () => node.authorizedDeploy(keys, { name: 'Counter', source: 'contract Counter {}', bytecodeHex: 'contract Counter {}' }),
      /bytecodeHex/,
    );
    assert.deepEqual(sent, []);
  });
});
