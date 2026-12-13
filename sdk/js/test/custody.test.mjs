// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The headline claim of the README, proved against the bytes rather than against the intent.
 *
 * *The key never leaves your process.* That sentence is the whole difference between this and a
 * custodial wallet, and it is exactly the kind of sentence that stays in a README after the code
 * stops making it true. Nobody notices, because a client that posted a seed to a node would work
 * perfectly - the transfer would land, the balance would move, and the loss would be discovered by
 * somebody else, later, with the money already gone.
 *
 * So this does two things a reader cannot do by reading:
 *
 *  1. Calls EVERY method that accepts a keypair and looks for the private key, the seed and the
 *     mnemonic in the request bodies. The transport suite does this for a few; there are nine,
 *     and the ones it did not cover are the delegation, rotation and deploy paths - which are
 *     where a key would be most plausibly handed over "to be checked".
 *  2. Pins the SET of methods that take a key. A new custodial method - `sendFromSeed`, say -
 *     would pass check 1 simply by not being called, so this fails on an unlisted signer instead.
 *     Adding one is then a deliberate act with this comment attached to it.
 *
 * Run: `node --test sdk/js/test/`
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { Client } from '../src/client.js';
import * as crypto from '../src/crypto.js';
import { CAPTURED, LIVE_GENESIS, stubFetch } from './stub.mjs';

/** Every method that takes a keypair, and the only ones permitted to. */
const SIGNERS = [
  'authorizedCall',
  'authorizedDeploy',
  'claimDomain',
  'delegatedSpend',
  'grantDelegation',
  'proveDomain',
  'revokeDelegation',
  'rotateKey',
  'send',
];

/** A phrase used nowhere else, so a hit in the request bytes cannot be a coincidence. */
const MNEMONIC = 'legal winner thank year wave sausage worth useful legal winner thank yellow';

/** The first parameter's name, which is how this SDK marks a method that signs. */
function firstParameterName(method) {
  const source = method.toString();
  const open = source.indexOf('(');
  const head = source.slice(open + 1, source.indexOf(')', open));
  return head.split(',')[0].trim();
}

function takesAKeypair(method) {
  const name = firstParameterName(method);
  return name === 'keys' || /Keys$/.test(name);
}

function node() {
  return stubFetch({
    ...CAPTURED,
    submitTransaction: { txId: 'x', status: 'accepted' },
    allocateDomain: { claim: 'x', status: 'accepted' },
    submitRegistration: { domain: 'STR.x', status: 'accepted' },
    submitGefjon: { status: 'accepted' },
    submitKeyRotation: { status: 'accepted' },
    callContract: { status: 'accepted' },
    deployContract: { status: 'queued' },
  });
}

/**
 * Drives all nine, and returns the names of the signers that actually ran to completion.
 *
 * Recorded as each one returns, not copied from {@link SIGNERS}: a set built from the list it is
 * compared with is equal to it whatever this function drove, and the audit would pass with a
 * signer never called. Each method is wrapped on this one instance, so the record is of the call
 * the client received.
 */
async function callEverySigner(client, keys, successor, other) {
  const driven = new Set();
  for (const name of SIGNERS) {
    const original = client[name].bind(client);
    Object.defineProperty(client, name, {
      value: async (...args) => {
        const answer = await original(...args);
        driven.add(name);
        return answer;
      },
    });
  }
  const contract = `zk13str_${'c0'.repeat(20)}_c0de`;
  await client.send(keys, { to: other.address, amountMinor: 1000n });
  await client.claimDomain(keys, 'STR.custody-audit');
  await client.proveDomain(keys, 'STR.custody-audit');
  await client.rotateKey(keys, successor, { rotationIndex: 0, nonce: 1n });
  await client.grantDelegation(keys, {
    delegate: other.address, capMinor: 5n, windowBlocks: 10, expiresAtHeight: 99n,
  });
  await client.revokeDelegation(keys, { delegate: other.address, nonce: 2n });
  await client.delegatedSpend(keys, {
    master: other.address, to: other.address, amountMinor: 1n, nonce: 3n,
  });
  await client.authorizedCall(keys, { address: contract, functionName: 'bump', args: [1n] });
  await client.authorizedDeploy(keys, {
    name: 'Counter', source: 'contract Counter {}', bytecodeHex: `41524553${'00'.repeat(4)}`,
  });
  return driven;
}

describe('the key never leaves', () => {
  it('sends no secret from any signing method', async () => {
    const keys = await crypto.accountKeypairFromMnemonic(MNEMONIC);
    const seedHex = crypto.toHex(await crypto.mnemonicToSeed(MNEMONIC));
    const successor = await crypto.deriveKeypairFromSeed('custody-audit-successor');
    const other = await crypto.deriveKeypairFromSeed('custody-audit-destination');

    const { fetch, sent } = node();
    const client = new Client('https://node.invalid', { fetch });
    const driven = await callEverySigner(client, keys, successor, other);
    assert.deepEqual([...driven].sort(), [...SIGNERS].sort());

    const wire = JSON.stringify(sent);
    assert.notEqual(wire, '[]');
    // The private key, the seed it came from and the phrase that generates both. A client that
    // leaked any one of the three gave away every key the holder will ever have, not only the
    // one in use.
    for (const [secret, what] of [
      [keys.privateKeyHex, 'the private key'],
      [seedHex, 'the BIP-39 seed'],
      [MNEMONIC, 'the mnemonic'],
      [successor.privateKeyHex, "the successor's private key"],
    ]) {
      assert.equal(wire.toLowerCase().includes(secret.toLowerCase()), false, `${what} was sent`);
    }
    // And the public half IS there, because that is what a node needs to check a signature.
    // Asserted so this cannot pass by sending nothing at all.
    assert.equal(wire.includes(keys.publicKeyHex), true);
  });

  it('lets only the named methods take a key at all', () => {
    const found = Object.getOwnPropertyNames(Client.prototype)
      .filter((name) => name !== 'constructor' && !name.startsWith('_'))
      .filter((name) => typeof Client.prototype[name] === 'function')
      .filter((name) => takesAKeypair(Client.prototype[name]))
      .sort();
    assert.deepEqual(
      found,
      [...SIGNERS].sort(),
      'a method that accepts a keypair is not in SIGNERS. Add it there AND to callEverySigner, '
      + 'or it goes unaudited - which is how a custodial method ships.',
    );
  });

  it('asks for no secret by parameter name anywhere', () => {
    const forbidden = ['privatekey', 'mnemonic', 'seed', 'passphrase', 'secret'];
    const offenders = [];
    for (const name of Object.getOwnPropertyNames(Client.prototype)) {
      if (name === 'constructor' || typeof Client.prototype[name] !== 'function') continue;
      const source = Client.prototype[name].toString();
      const head = source.slice(source.indexOf('(') + 1, source.indexOf('{'));
      for (const word of forbidden) {
        if (head.toLowerCase().includes(word)) offenders.push(`${name}: ${word}`);
      }
    }
    assert.deepEqual(offenders, []);
  });

  it('binds what it signed to the genesis it was told to expect', async () => {
    // Not custody, but the same class of silent failure: a signature made for the wrong chain is
    // refused as "invalid signature" about a record signed correctly.
    const keys = await crypto.accountKeypairFromMnemonic(MNEMONIC);
    const other = await crypto.deriveKeypairFromSeed('custody-audit-destination');
    const { fetch, sent } = node();
    const client = new Client('https://node.invalid', { fetch, expectGenesisHashHex: LIVE_GENESIS });
    await client.send(keys, { to: other.address, amountMinor: 1n });
    const methods = sent.map((request) => request.method);
    assert.equal(methods.includes('genesis'), true);
    assert.equal(methods.includes('submitTransaction'), true);
  });
});
