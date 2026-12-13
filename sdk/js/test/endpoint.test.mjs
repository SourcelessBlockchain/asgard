// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * What a client checks about the node before it signs anything for it.
 *
 * **Two holes this closes.** The genesis pin covered `genesisHashHex` and nothing else, while
 * every Gefjon grant, key rotation and contract authorization is signed against `chainBinding` -
 * a value the same pinned node answered unchecked. A node that reported the right genesis and a
 * foreign binding got signatures valid on another network. And `http://` was accepted for any
 * host, so anybody on the path could BE that node: rewrite the binding, the nonce, the balance.
 *
 * The rules now: when a genesis is pinned, both bindings must equal it unless the caller pins them
 * separately (the chain derives both from the genesis hash today; `src/core/blockchain.ts` builds
 * the ledgers with `this.genesisHashHex`). And plain `http://` is refused for anything that is not
 * this machine unless the caller says, by name, that they accept it.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { Client, RpcError } from '../src/client.js';
import { CAPTURED, LIVE_GENESIS, stubFetch } from './stub.mjs';

const OTHER = 'cd'.repeat(32);
const { fetch } = stubFetch(CAPTURED);

describe('plain http is for this machine only', () => {
  for (const endpoint of [
    'http://127.0.0.1:8083', 'http://127.4.5.6:8083', 'http://localhost:8083',
    'http://[::1]:8083', 'http://node.localhost:8083',
  ]) {
    it(`accepts ${endpoint}`, () => {
      assert.doesNotThrow(() => new Client(endpoint, { fetch }));
    });
  }

  for (const endpoint of ['http://rpc.xplstr.org', 'http://192.168.1.20:8083', 'http://10.0.0.1']) {
    it(`refuses ${endpoint} and names the way out`, () => {
      assert.throws(() => new Client(endpoint, { fetch }), (error) => {
        assert.match(error.message, /https/);
        assert.match(error.message, /allowInsecureHttp/);
        return true;
      });
    });
  }

  it('accepts a remote http node when the caller says so by name', () => {
    assert.doesNotThrow(() => new Client('http://192.168.1.20:8083', { fetch, allowInsecureHttp: true }));
  });

  it('accepts https anywhere', () => {
    assert.doesNotThrow(() => new Client('https://rpc.xplstr.org', { fetch }));
  });

  it('refuses a scheme that is not http at all', () => {
    assert.throws(() => new Client('file:///etc/passwd', { fetch }), /http/);
    assert.throws(() => new Client('ftp://node.test', { fetch }), /http/);
  });

  it('accepts a same-origin path, which inherits the page it is on', () => {
    assert.doesNotThrow(() => new Client('', { fetch }));
    assert.doesNotThrow(() => new Client('/rpc-door', { fetch }));
  });
});

describe('the genesis pin covers both bindings', () => {
  const node = (genesis, options = {}) => new Client('https://node.test', {
    fetch: stubFetch({ ...CAPTURED, genesis: { ...CAPTURED.genesis, ...genesis } }).fetch,
    expectGenesisHashHex: LIVE_GENESIS,
    ...options,
  });

  it('refuses a chain binding that is not the pinned genesis', async () => {
    await assert.rejects(() => node({ chainBinding: OTHER }).chainBinding(), (error) => {
      assert.ok(error instanceof RpcError);
      assert.match(error.message, /refusing to sign/);
      assert.match(error.message, /chainBinding/);
      return true;
    });
  });

  it('refuses an identity binding that is not the pinned genesis', async () => {
    await assert.rejects(
      () => node({ identityChainBinding: OTHER }).identityChainBinding(),
      /identityChainBinding/,
    );
  });

  it('refuses before ANY signing read, not only the binding read', async () => {
    // `send` reads chainId and genesisHashHex, never chainBinding; the pin must still hold there,
    // or a mismatched node is refused for a rotation and served for a transfer.
    await assert.rejects(() => node({ chainBinding: OTHER }).chainId(), /chainBinding/);
  });

  it('accepts a separated binding the caller pinned by name', async () => {
    const client = node(
      { chainBinding: OTHER, identityChainBinding: OTHER },
      { expectChainBindingHex: OTHER, expectIdentityChainBindingHex: OTHER },
    );
    assert.equal(await client.chainBinding(), OTHER);
    assert.equal(await client.identityChainBinding(), OTHER);
  });

  it('refuses a separated binding that does not match the one pinned', async () => {
    await assert.rejects(
      () => node({ chainBinding: OTHER }, { expectChainBindingHex: 'ef'.repeat(32) }).chainBinding(),
      /chainBinding/,
    );
  });

  it('refuses a node that answers no chain binding when one is pinned', async () => {
    await assert.rejects(() => node({ chainBinding: undefined }).chainBinding(), /chainBinding/);
  });

  it('pins a binding on its own, without a genesis pin', async () => {
    const client = new Client('https://node.test', {
      fetch: stubFetch(CAPTURED).fetch,
      expectChainBindingHex: OTHER,
    });
    await assert.rejects(() => client.chainBinding(), /chainBinding/);
  });
});
