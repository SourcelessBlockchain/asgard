// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The public key of a private key, in an engine that will not export a private key as JWK.
 *
 * **Measured 2026-11-17 in Playwright Firefox 141:** an Ed25519 key imported as PKCS#8 signs, but
 * `exportKey('jwk', privateKey)` throws `OperationError`. This SDK read the public key out of that
 * JWK, so in that browser every keypair it derived threw, and Node exports the JWK, so every other
 * test here took the route that browser refuses and none of them could see it.
 *
 * So this file takes the export away and asserts the SAME public keys and addresses come out, against
 * `spec/conformance-vectors.json` and against `node:crypto`. A derivation that moved here would show
 * a holder an empty wallet with no error.
 */

import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, randomBytes } from 'node:crypto';
import { afterEach, describe, it, mock } from 'node:test';

import * as crypto from '../src/crypto.js';
import { VECTORS } from './vectors.mjs';

const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

function nodePublicKeyHex(seed) {
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]), format: 'der', type: 'pkcs8' });
  const spki = createPublicKey(key).export({ format: 'der', type: 'spki' });
  return Buffer.from(spki.subarray(spki.length - 32)).toString('hex');
}

function allKeyVectors() {
  return [
    ...VECTORS.addresses,
    ...VECTORS.seedDerived,
    ...VECTORS.mnemonics.flatMap((m) => [m.account, ...m.accounts]),
  ];
}

/** Makes this runtime behave like the engine that was measured: a private key will not leave as JWK. */
function refuseJwkExport() {
  const subtle = globalThis.crypto.subtle;
  const original = subtle.exportKey.bind(subtle);
  return mock.method(subtle, 'exportKey', (format, key) => {
    if (format === 'jwk' && key.type === 'private') {
      return Promise.reject(new DOMException('The operation failed for an operation-specific reason', 'OperationError'));
    }
    return original(format, key);
  });
}

afterEach(() => {
  mock.restoreAll();
});

describe('the public key computed from the seed is the one every implementation computes', () => {
  it('reproduces every public key in the conformance vectors', async () => {
    const keys = allKeyVectors();
    assert.ok(keys.length > 10);
    for (const vector of [...keys, ...VECTORS.signatures]) {
      const computed = crypto.toHex(await crypto.ed25519PublicKeyFromSeed(crypto.fromHex(vector.privateKeyHex)));
      assert.equal(computed, vector.publicKeyHex, vector.privateKeyHex);
    }
  });

  it('agrees with node:crypto on random and edge seeds', async () => {
    const seeds = [
      new Uint8Array(32),
      new Uint8Array(32).fill(0xff),
      Uint8Array.from({ length: 32 }, (_, i) => i),
      ...Array.from({ length: 64 }, () => new Uint8Array(randomBytes(32))),
    ];
    for (const seed of seeds) {
      assert.equal(crypto.toHex(await crypto.ed25519PublicKeyFromSeed(seed)), nodePublicKeyHex(seed), crypto.toHex(seed));
    }
  });

  it('leaves the caller\'s seed as it was given', async () => {
    const seed = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
    await crypto.ed25519PublicKeyFromSeed(seed);
    assert.deepEqual([...seed], Array.from({ length: 32 }, (_, i) => i + 1));
  });

  it('refuses a key that is not 32 bytes, as the import does', async () => {
    await assert.rejects(crypto.ed25519PublicKeyFromSeed(new Uint8Array(31)), /32 bytes/);
  });
});

describe('an engine that will not export a private key as JWK derives the same keys', () => {
  it('derives every vector public key and address with the JWK export refused', async () => {
    const spy = refuseJwkExport();
    for (const vector of VECTORS.addresses) {
      const keys = await crypto.keypairFromPrivate(vector.privateKeyHex);
      assert.equal(keys.publicKeyHex, vector.publicKeyHex);
      assert.equal(keys.address, vector.address);
    }
    for (const vector of VECTORS.seedDerived) {
      assert.equal((await crypto.deriveKeypairFromSeed(vector.seed)).address, vector.address);
    }
    // The refused route was the one tried: this asserts the fallback ran, not the fast path.
    assert.ok(spy.mock.calls.some((call) => call.arguments[0] === 'jwk'));
  });

  it('opens every vector phrase to the same account, at every index, with the JWK export refused', async () => {
    refuseJwkExport();
    for (const vector of VECTORS.mnemonics) {
      const account = await crypto.accountKeypairFromMnemonic(vector.mnemonic);
      assert.equal(account.privateKeyHex, vector.account.privateKeyHex);
      assert.equal(account.publicKeyHex, vector.account.publicKeyHex);
      assert.equal(account.address, vector.account.address);
      for (const indexed of vector.accounts) {
        assert.equal((await crypto.accountKeypairFromMnemonic(vector.mnemonic, '', indexed.index)).address, indexed.address);
      }
      assert.equal((await crypto.vaultKeypairFromMnemonic(vector.mnemonic, 1)).address, vector.vaultRotation1.address);
    }
  });

  it('falls back as well when the export succeeds but carries no public key', async () => {
    mock.method(globalThis.crypto.subtle, 'exportKey', async () => ({ kty: 'OKP', crv: 'Ed25519' }));
    const vector = VECTORS.addresses[0];
    assert.equal(await crypto.publicKeyHexFromPrivate(vector.privateKeyHex), vector.publicKeyHex);
  });

  it('refuses rather than returning a computed public key the private key cannot sign for', async () => {
    refuseJwkExport();
    mock.method(globalThis.crypto.subtle, 'verify', async () => false);
    await assert.rejects(crypto.publicKeyHexFromPrivate(VECTORS.addresses[0].privateKeyHex), /does not verify/);
  });
});

describe('the JWK an engine does export is checked too', () => {
  it('refuses an exported public key the private key cannot sign for', async () => {
    mock.method(globalThis.crypto.subtle, 'verify', async () => false);
    await assert.rejects(crypto.publicKeyHexFromPrivate(VECTORS.addresses[0].privateKeyHex), /does not verify/);
  });

  it('refuses an exported public key that belongs to another private key', async () => {
    const other = VECTORS.addresses[1];
    const otherX = Buffer.from(other.publicKeyHex, 'hex').toString('base64url');
    mock.method(globalThis.crypto.subtle, 'exportKey', async () => ({ kty: 'OKP', crv: 'Ed25519', x: otherX }));
    await assert.rejects(crypto.publicKeyHexFromPrivate(VECTORS.addresses[0].privateKeyHex), /does not verify/);
  });

  it('signs and verifies once on the fast path', async () => {
    const sign = mock.method(globalThis.crypto.subtle, 'sign');
    const verify = mock.method(globalThis.crypto.subtle, 'verify');
    const vector = VECTORS.addresses[0];
    assert.equal(await crypto.publicKeyHexFromPrivate(vector.privateKeyHex), vector.publicKeyHex);
    assert.equal(sign.mock.callCount(), 1);
    assert.equal(verify.mock.callCount(), 1);
  });
});
