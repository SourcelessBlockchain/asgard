// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The wire, tested.
 *
 * **The bug this file exists because of was shipped in the other SDK, not this one.**
 * `Client.domain_holder` in `sdk/python` returned the node's
 * `{ domain, holder: string | null }` wrapper while declaring `str | None`, so every answer was
 * truthy: a caller writing `if (holder === null) claim()` never claimed, and one writing
 * `if (holder)` read *held* for every free name on the chain. Nothing caught it, because no test
 * in that SDK had ever looked at a response body - the conformance vectors pin what gets SIGNED
 * and say nothing about what the door answers. The same mistake was available in this language;
 * it is closed here by the same means, on the first day rather than after the first release.
 *
 * **Why an injected `fetch` and not a socket.** A test that needs a listening port is a test that
 * is slower, flakier, and impossible in a browser test runner. `Client` takes `{ fetch }` for that
 * reason and for one other: a page inside an extension may have to route through its own. The
 * response bodies below were captured from a live node - chain id 31337 - and are pasted rather
 * than invented, so what is asserted is what a node actually says.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import * as crypto from '../src/crypto.js';
import { Client, METHODS, MethodNotFound, RpcError } from '../src/client.js';
import { CAPTURED, LIVE_ADDRESS, LIVE_GENESIS, stubFetch } from './stub.mjs';
import { ROOT } from './vectors.mjs';

const client = (table, options = {}) => {
  const { fetch, sent } = stubFetch(table, options);
  return { node: new Client('https://node.test', { fetch, ...options.client }), sent };
};

describe('the envelope', () => {
  it('sends JSON-RPC 2.0 with an id and NAMED params', async () => {
    const { node, sent } = client(CAPTURED);
    await node.getStatus();
    assert.equal(sent[0].jsonrpc, '2.0');
    assert.ok('id' in sent[0]);
    assert.equal(sent[0].method, 'getStatus');
    // Named, never positional. A public API whose arguments are an array is one where inserting a
    // parameter silently re-reads every existing caller's third argument as its fourth, so the
    // door takes an object and this sends one - even when it is empty.
    assert.equal(typeof sent[0].params, 'object');
    assert.equal(Array.isArray(sent[0].params), false);
  });

  it('names every parameter the catalogue names', async () => {
    const { node, sent } = client(new Proxy({}, { has: () => true, get: () => null }));
    await node.balances('addr');
    await node.blockByHeight(7);
    await node.blockByHash('abc');
    await node.blockRange(3, 10);
    await node.transactionProof('tx');
    await node.findDomain('STR.a', { address: 'addr', suggest: true });
    await node.wnftAttribute('w', 'k');
    await node.occultationMayRead('t', 'STR.a', 2);
    const byMethod = Object.fromEntries(sent.map((r) => [r.method, r.params]));

    assert.deepEqual(byMethod.balances, { address: 'addr' });
    // A height crosses the wire as a decimal STRING. The door accepts a JSON number too, but only
    // up to 2^53 - and a chain is not required to stop there.
    assert.deepEqual(byMethod.blockByHeight, { height: '7' });
    assert.deepEqual(byMethod.blockByHash, { hashHex: 'abc' });
    assert.deepEqual(byMethod.blockRange, { fromHeight: '3', count: 10 });
    assert.deepEqual(byMethod.transactionProof, { txId: 'tx' });
    assert.deepEqual(byMethod.findDomain, { domain: 'STR.a', address: 'addr', suggest: true });
    assert.deepEqual(byMethod.wnftAttribute, { wnftId: 'w', key: 'k' });
    assert.deepEqual(byMethod.occultationMayRead, { threadId: 't', reader: 'STR.a', epoch: 2 });
  });

  it('leaves an unset optional parameter absent rather than null', async () => {
    // Absent and null are different things to this door: `optionalText` treats null as absent but
    // `suggest: null` would be a flag the caller did not set. Sending nothing is the one spelling
    // that means nothing on every method.
    const { node, sent } = client(new Proxy({}, { has: () => true, get: () => () => [] }));
    await node.delegations();
    await node.findDomain('STR.a');
    await node.spaceList();
    const byMethod = Object.fromEntries(sent.map((r) => [r.method, r.params]));
    assert.deepEqual(byMethod.delegations, {});
    assert.deepEqual(byMethod.findDomain, { domain: 'STR.a' });
    assert.deepEqual(byMethod.spaceList, {});
  });
});

describe('refusals', () => {
  it('carries the code and message the node actually sent', async () => {
    const node = new Client('https://node.test', {
      fetch: async () => new Response(JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        error: {
          code: -32001,
          message: 'STR.alex holds no wNFT on this chain',
          data: { domain: 'STR.alex' },
        },
      }), { status: 200 }),
    });
    await assert.rejects(() => node.organisation('STR.alex'), (error) => {
      // Never paraphrased. The chain's words about its own rules are better than any this SDK
      // could invent, and a rewritten message sends a caller looking for a rule by a name that
      // does not exist.
      assert.ok(error instanceof RpcError);
      assert.equal(error.code, -32001);
      assert.equal(error.rpcMessage, 'STR.alex holds no wNFT on this chain');
      assert.deepEqual(error.data, { domain: 'STR.alex' });
      return true;
    });
  });

  it('reads a refusal out of a non-200 body', async () => {
    // `-32602` arrives with a 400 on some deployments. The envelope is still there, and a client
    // that threw on the status would turn "address is required" into "HTTP 400".
    const node = new Client('https://node.test', {
      fetch: async () => new Response(JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        error: { code: -32602, message: 'address is required and must be a non-empty string' },
      }), { status: 400 }),
    });
    await assert.rejects(() => node.balances('x'), /address is required/);
  });

  it('names what the node does answer when it does not answer the verb', async () => {
    // The live case. The four block reads were added to the chain in September 2026 and a node
    // started before they landed publishes 53 verbs and answers -32601 to blockRange. An indexer
    // that read that as "the chain is empty" would be silently wrong.
    const { node } = client(CAPTURED);
    await assert.rejects(() => node.blockRange(0, 10), (error) => {
      assert.ok(error instanceof MethodNotFound);
      assert.equal(error.method, 'blockRange');
      assert.ok(error.available.includes('genesis'));
      assert.equal(error.available.includes('blockRange'), false);
      return true;
    });
  });

  it('says what arrived when it is not JSON-RPC at all', async () => {
    // A proxy, a captive portal or a wrong port. "Unexpected token <" tells a caller nothing
    // about which; the first bytes of what actually arrived do.
    const { node } = client(CAPTURED, { raw: '<html><body>502 Bad Gateway</body></html>' });
    await assert.rejects(() => node.getStatus(), /502 Bad Gateway/);
    const { node: second } = client(CAPTURED, { raw: '<html>x</html>' });
    await assert.rejects(() => second.getStatus(), /not JSON-RPC/);
  });

  it('says nothing was sent when nothing could be', async () => {
    // A connection refused is not a chain refusal, and the difference decides whether a caller
    // may retry a transfer. "Nothing was sent" is the part that matters - and it is said only when
    // the failure proves it. Node's fetch carries the socket's code on `cause`; a bare
    // `TypeError` with no code is what a dropped answer looks like too, and `delivery.test.mjs`
    // pins that it is NOT read as "nothing was sent".
    const cause = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:8083'), { code: 'ECONNREFUSED' });
    const node = new Client('https://node.test', {
      fetch: async () => { throw new TypeError('fetch failed', { cause }); },
    });
    await assert.rejects(() => node.getStatus(), /Nothing was sent/);
  });
});

describe('what the answers mean', () => {
  it('unwraps the domainHolder wrapper that made every answer truthy', async () => {
    const { node } = client({ ...CAPTURED, domainHolder: { domain: 'STR.alex', holder: null } });
    assert.equal(await node.domainHolder('STR.alex'), null);

    const { node: held } = client({
      ...CAPTURED, domainHolder: { domain: 'STR.alex', holder: LIVE_ADDRESS },
    });
    assert.equal(await held.domainHolder('STR.alex'), LIVE_ADDRESS);
  });

  it('reads a bare string from a node older than the wrapper', async () => {
    // Accepted rather than crashed on: a client that refuses to talk to an older node is a worse
    // failure than one that reads its answer.
    const { node } = client({ ...CAPTURED, domainHolder: LIVE_ADDRESS });
    assert.equal(await node.domainHolder('STR.x'), LIVE_ADDRESS);
    const { node: empty } = client({ ...CAPTURED, domainHolder: null });
    assert.equal(await empty.domainHolder('STR.x'), null);
  });

  it('turns the decimal strings into bigints and numbers, by field', async () => {
    const { node } = client(CAPTURED);
    assert.equal(await node.nextNonce(LIVE_ADDRESS), 0n);
    assert.equal(await node.height(), 571n);
    assert.equal(await node.contractNonce(LIVE_ADDRESS), 0n);
    // A wNFT sequence is a COUNT and fits a number; a nonce and a height are chain integers and
    // do not. Mixing the two is how a client comes to sign a rounded value.
    assert.equal(await node.wnftSequence('x'), 0);
  });

  it('keeps the transfer nonce and the contract nonce apart', async () => {
    // Mixing them produces "nonce N is not the expected M" with two numbers a caller cannot tell
    // apart by looking, so the two reads are separate methods and neither defaults to the other.
    const { node } = client({
      ...CAPTURED,
      nonce: { address: LIVE_ADDRESS, settled: '4', next: '5', queued: 1 },
      contractNonce: { caller: LIVE_ADDRESS, nonce: '2' },
    });
    assert.equal(await node.nextNonce(LIVE_ADDRESS), 5n);
    assert.equal(await node.contractNonce(LIVE_ADDRESS), 2n);
  });
});

describe('the genesis binding', () => {
  it('refuses to sign for a node whose genesis does not match', async () => {
    const { node } = client(CAPTURED, { client: { expectGenesisHashHex: 'ab'.repeat(32) } });
    await assert.rejects(() => node.chainId(), /refusing to sign/);
  });

  it('asks for the genesis once and not again', async () => {
    // A node cannot change its genesis while running, and a client that re-asked would be trusting
    // the answer it is meant to be checking.
    const { node, sent } = client(CAPTURED, { client: { expectGenesisHashHex: LIVE_GENESIS } });
    await node.chainId();
    await node.genesisHashHex();
    await node.chainBinding();
    await node.identityChainBinding();
    assert.equal(sent.filter((r) => r.method === 'genesis').length, 1);
  });

  it('reads both bindings from the node rather than assuming them equal', async () => {
    // They are the same hash on every chain built so far. A client that hard-coded that equality
    // would sign identity records for the wrong binding the first time a chain separated them,
    // which is the entire reason the node publishes two names.
    const { node } = client({
      ...CAPTURED,
      genesis: { ...CAPTURED.genesis, identityChainBinding: 'cd'.repeat(32) },
    });
    assert.equal(await node.chainBinding(), LIVE_GENESIS);
    assert.equal(await node.identityChainBinding(), 'cd'.repeat(32));
  });
});

describe('signing happens here', () => {
  const keys = async () => crypto.deriveKeypairFromSeed('js-transport-test');
  const payee = async () => (await crypto.deriveKeypairFromSeed('js-transport-payee')).address;

  it('puts no private key in anything it sends', async () => {
    // The one assertion that cannot be made by reading the code and staying sure of it: the test
    // looks at the bytes. There is no method here that takes a key and a destination and asks the
    // node to do the rest, because that method would be the whole of a custodial wallet.
    const me = await keys();
    const to = await payee();
    const { node, sent } = client(CAPTURED);
    await node.send(me, { to, amountMinor: 1_000n });
    await node.claimDomain(me, 'STR.js-transport-test');
    await node.proveDomain(me, 'STR.js-transport-test');
    await node.grantDelegation(me, {
      delegate: to, capMinor: 1n, windowBlocks: 10, expiresAtHeight: 99n,
    });
    await node.authorizedCall(me, {
      address: `zk13str_${'c0'.repeat(20)}_c0de`, functionName: 'bump', args: [1n],
    });

    const wire = JSON.stringify(sent);
    assert.equal(wire.includes(me.privateKeyHex), false);
    assert.equal(wire.toUpperCase().includes(me.privateKeyHex.toUpperCase()), false);
  });

  it('sends a signature that verifies over the payload it signed', async () => {
    const me = await keys();
    const to = await payee();
    const { node, sent } = client(CAPTURED);
    await node.send(me, { to, amountMinor: 1_234n, timestampMs: 1_700_000_000_000 });
    const record = sent.find((r) => r.method === 'submitTransaction').params.record;
    const payload = crypto.transactionSigningPayload({
      from: record.from,
      to: record.to,
      amountMinor: BigInt(record.amountMinor),
      tokenType: record.tokenType,
      purpose: record.purpose,
      nonce: BigInt(record.nonce),
      timestampMs: record.timestampMs,
      publicKeyHex: record.publicKeyHex,
    }, 31337, LIVE_GENESIS);
    assert.equal(await crypto.verifyMessage(payload, record.signatureHex, record.publicKeyHex), true);
    // The id is the hash of the same payload the signature covers, so an id computed here and one
    // computed by a node are the same id - which is what makes `transaction(txId)` answerable
    // about a transfer this client sent.
    assert.equal(record.id, await crypto.sha256Hex(payload));
  });

  it('carries a payload commitment onto the record, and leaves the key absent when there is none', async () => {
    const me = await keys();
    const to = await payee();
    const { node, sent } = client(CAPTURED);
    await node.send(me, { to, amountMinor: 1n, timestampMs: 1, payloadHashHex: '4f'.repeat(32) });
    await node.send(me, { to, amountMinor: 1n, timestampMs: 1 });
    const [withCommitment, without] = sent
      .filter((r) => r.method === 'submitTransaction')
      .map((r) => r.params.record);
    assert.equal(withCommitment.payloadHashHex, '4f'.repeat(32));
    // An ABSENT key is JavaScript's `undefined` and `null` is its `null`. The payload folds null
    // either way, so the record must not carry the key when there is nothing to commit.
    assert.equal('payloadHashHex' in without, false);
  });

  it('checks the destination checksum before it sends anything', async () => {
    const me = await keys();
    const to = await payee();
    const broken = to.slice(0, -1) + (to.at(-1) === '0' ? '1' : '0');
    const { node, sent } = client(CAPTURED);
    await assert.rejects(() => node.send(me, { to: broken, amountMinor: 1n }), /Nothing was sent/);
    assert.deepEqual(sent, []);
  });

  it('refuses a number amount instead of quietly rounding it, which both READMEs already promise', async () => {
    // **`Client.send` coerced the money field before the signer could refuse it.** `requireBig`
    // in crypto.js exists precisely to refuse a number, and `send` reached past it with
    // `BigInt(amountMinor)`. Two ways that loses money with nothing said:
    //
    //   BigInt(90071992547409931) === 90071992547409936n   -- a DIFFERENT amount, signed
    //   Python's int(0.5) === 0                            -- a transfer of nothing, signed
    //
    // The shipped README has a section headed "An amount is a `bigint`, and a number is refused"
    // whose example says `amountMinor: 1000` throws. It did not. This is that promise, as a test.
    const me = await keys();
    const to = await payee();
    const { node } = client(CAPTURED);
    await assert.rejects(() => node.send(me, { to, amountMinor: 1000 }), /bigint/i);
    await assert.rejects(() => node.send(me, { to, amountMinor: 0.5 }), /bigint/i);
    await assert.rejects(
      () => node.send(me, { to, amountMinor: 90071992547409931 }),
      /bigint/i,
      'the value that BigInt() silently rounds to ...936',
    );
    // And the correct call still works, so this is a refusal and not a wall.
    await node.send(me, { to, amountMinor: 90071992547409931n });
  });

  it("encodes contract arguments by the door's rule", async () => {
    const { node, sent } = client(CAPTURED);
    await node.callContract({
      address: `zk13str_${'c0'.repeat(20)}_c0de`,
      functionName: 'register',
      caller: LIVE_ADDRESS,
      args: [5n, true, '5'],
    });
    const params = sent.find((r) => r.method === 'callContract').params;
    // A contract integer is a decimal string; text is `{ string: … }`. Sent bare, every all-digit
    // argument would silently become an integer - so a contract taking a postcode would receive a
    // different value than the caller typed, under a signature that covers the value they meant.
    assert.deepEqual(params.args, ['5', true, { string: '5' }]);
  });

  it('reads the rotation index and the nonce from the node', async () => {
    const me = await keys();
    const successor = await crypto.deriveKeypairFromSeed('js-transport-successor');
    const { node, sent } = client({
      ...CAPTURED,
      accountAuthority: { ...CAPTURED.accountAuthority, rotationIndex: 3 },
      nonce: { address: LIVE_ADDRESS, settled: '7', next: '8', queued: 0 },
    });
    await node.rotateKey(me, successor);
    const record = sent.find((r) => r.method === 'submitKeyRotation').params.record;
    // Both must match the chain's own count exactly and neither is guessable from the key.
    assert.equal(record.rotationIndex, 3);
    assert.equal(record.nonce, '8');
    assert.equal(record.from, me.address);
    assert.equal(record.to, successor.address);
    assert.ok(record.fromAuthorization);
    assert.ok(record.toAuthorization);
  });
});

describe('against the catalogue', () => {
  /**
   * This client's vocabulary against the node's, read out of the node's own source.
   *
   * The same shape as `tests/integration/skirnir.integration.test.ts`, which asserts every method
   * the wallet's client calls against `IRIS_METHODS` itself, and for the reason that test gives:
   * two agents disagreed about the name `allocateDomain` in parallel, and a contract test caught
   * them rather than a user. It should stay exactly this strict.
   */
  const catalogue = path.join(ROOT, 'src', 'network', 'iris.ts');
  const published = (() => {
    try {
      const source = readFileSync(catalogue, 'utf8');
      const start = source.indexOf('IRIS_METHODS');
      const body = source.slice(start, source.indexOf(']);', start));
      // Digits allowed after the first letter: `zk13RingMembers` is a verb, and a pattern of letters
      // alone read it as absent and called the SDK's own row an invention.
      return [...body.matchAll(/name: '([a-zA-Z][a-zA-Z0-9]*)'/g)].map((match) => match[1]);
    } catch {
      // An installed package has no `src/network/iris.ts`, and a test that failed there would be
      // failing about the wrong thing.
      return null;
    }
  })();

  it('publishes every verb the node publishes', { skip: published === null }, () => {
    const missing = published.filter((name) => !METHODS.includes(name));
    assert.deepEqual(missing, [], `the node answers these and this SDK does not name them: ${missing}`);
  });

  it('publishes nothing the node does not', { skip: published === null }, () => {
    // The rule that matters more than the one above: a verb this SDK publishes and the node does
    // not is a promise to an integrator who cannot see this tree, and they discover it as a
    // -32601 in production.
    const invented = METHODS.filter((name) => !published.includes(name));
    assert.deepEqual(invented, [], `this SDK names these and the node does not answer them: ${invented}`);
  });

  it('has a named method on Client for every verb', () => {
    // Coverage, asserted rather than counted by hand. `call` reaches any verb, so this asks the
    // stronger question: is there a named method for each, so an integrator does not have to know
    // the wire?
    const aliases = { genesis: 'network' };
    for (const verb of METHODS) {
      const name = aliases[verb] ?? verb;
      assert.equal(
        typeof Client.prototype[name], 'function', `no named method on Client for '${verb}'`,
      );
    }
  });

  it('counts the same verbs in both SDKs', { skip: published === null }, () => {
    // The two clients are held to one catalogue, so a verb added to one and not the other is a
    // divergence an integrator meets as "the Python SDK can do this and the JavaScript one
    // cannot". Read from the Python source rather than trusted.
    const pythonClient = readFileSync(path.join(ROOT, 'sdk', 'python', 'sourceless', 'client.py'), 'utf8');
    const block = pythonClient.slice(pythonClient.indexOf('METHODS: tuple = ('));
    const pythonMethods = [...block.slice(0, block.indexOf('\n)')).matchAll(/"([a-zA-Z][a-zA-Z0-9]*)"/g)]
      .map((match) => match[1]);
    assert.deepEqual([...METHODS].sort(), [...pythonMethods].sort());
  });
});

describe('the published index', () => {
  it('reports which verbs a live node is missing', async () => {
    // Worth calling once at start-up in anything that depends on a verb added recently: a node
    // started before the block reads landed has no way to serve an indexer, and reading the head
    // height in a loop is not a substitute because it cannot give you the block.
    const old = METHODS.filter((n) => !n.startsWith('block') && n !== 'transactionProof');
    const { node } = client(CAPTURED, {
      routes: { '/rpc': { methods: old.map((name) => ({ name, cost: 'read' })) } },
    });
    assert.deepEqual(
      await node.unsupportedMethods(),
      // `blockRecordsPreimage` is a block read too, and came later still: a node this old lacks it.
      ['blockByHeight', 'blockByHash', 'blockRecordsPreimage', 'blockRange', 'transactionProof'],
    );
  });

  it('answers empty for a node that publishes everything', async () => {
    const { node } = client(CAPTURED, {
      routes: { '/rpc': { methods: METHODS.map((name) => ({ name, cost: 'read' })) } },
    });
    assert.deepEqual(await node.unsupportedMethods(), []);
  });

  it('reads health without asking the chain anything', async () => {
    const { node, sent } = client(CAPTURED, {
      routes: { '/health': { status: 'ok', surface: 'iris' } },
    });
    assert.deepEqual(await node.health(), { status: 'ok', surface: 'iris' });
    assert.deepEqual(sent, []);
  });
});
