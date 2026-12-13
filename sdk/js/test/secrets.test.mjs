// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * A keypair does not print its private key unless somebody asks for the private key by name.
 *
 * `console.log(keys)` is the first line anybody writes after deriving one, and it used to put the
 * spending key on the terminal, into the shell's scrollback, into a CI log and into whatever
 * collects stdout. `JSON.stringify(keys)` put it into every structured log line a keypair was
 * attached to. Reading `keys.privateKeyHex` still works - signing needs it - but it now has to be
 * written out deliberately.
 */

import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { describe, it } from 'node:test';

import * as crypto from '../src/crypto.js';

const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon '
  + 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art';

describe('a keypair keeps its private key out of what it prints', () => {
  const every = async () => [
    await crypto.deriveKeypairFromSeed('js-secrets-test'),
    await crypto.keypairFromPrivate('11'.repeat(32)),
    await crypto.accountKeypairFromMnemonic(PHRASE),
    await crypto.vaultKeypairFromMnemonic(PHRASE, 1),
  ];

  it('does not print it through console.log, String or JSON', async () => {
    for (const keys of await every()) {
      const secret = keys.privateKeyHex;
      assert.equal(secret.length, 64, 'the key is still there to sign with');
      for (const rendered of [inspect(keys), String(keys), `${keys}`, JSON.stringify(keys), JSON.stringify({ keys })]) {
        assert.equal(rendered.includes(secret), false, `printed the key: ${rendered}`);
        assert.match(rendered, /redacted/);
      }
      // What is safe to show still shows, or a redacted keypair would be useless to log at all.
      assert.match(inspect(keys), new RegExp(keys.address));
    }
  });

  it('still signs, and a copy made with spread still carries the key it needs', async () => {
    const keys = await crypto.deriveKeypairFromSeed('js-secrets-test');
    const copy = { ...keys };
    assert.equal(copy.privateKeyHex, keys.privateKeyHex);
    const signature = await crypto.signMessage('m', keys.privateKeyHex);
    assert.equal(await crypto.verifyMessage('m', signature, keys.publicKeyHex), true);
  });

  it('does not offer the redaction as a field a caller could mistake for a key', async () => {
    const keys = await crypto.deriveKeypairFromSeed('js-secrets-test');
    assert.deepEqual(Object.keys(keys).sort(), ['address', 'privateKeyHex', 'publicKeyHex']);
  });
});
