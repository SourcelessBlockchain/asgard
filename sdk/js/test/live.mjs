// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * This SDK against a running node. Opt-in, and deliberately NOT part of `npm test`.
 *
 *     node sdk/js/test/live.mjs [endpoint] [--read-only]
 *
 * **Why it is separate.** A test that needs a running chain is a test that does not run: it fails
 * on a laptop with the node down, in CI without a testnet, and in a browser test runner always -
 * and a suite that is red for an environmental reason stops being read. Everything that can be
 * asserted without a socket is in `*.test.mjs` and runs everywhere.
 *
 * **What only a live node can tell you.** Whether the verbs this SDK names are the verbs THAT node
 * answers, and whether a record it signs is one the chain's own validators accept. Both are
 * questions about the pair rather than about this code, and neither is answerable from a fixture.
 * It prints, and exits non-zero only if the node refuses something this SDK got wrong.
 *
 * **`--read-only` stops before the first write.** The writes at the end submit records, which is
 * what they are for against a development node and is wrong against a public one: with the flag,
 * every read here can be pointed at a live realm without touching it.
 */

import { Client } from '../src/client.js';
import { BlockFollower } from '../src/follower.js';
import * as crypto from '../src/crypto.js';
import { METHODS, MethodNotFound, RpcError } from '../src/client.js';

const args = process.argv.slice(2);
const readOnly = args.includes('--read-only');
const endpoint = args.find((arg) => !arg.startsWith('--')) ?? 'http://127.0.0.1:8083';
const node = new Client(endpoint);
const line = (label, value) => console.log(`${label.padEnd(18)}${value}`);

await crypto.assertCryptoAvailable();
line('webcrypto', 'ed25519, pbkdf2-sha512, hkdf-sha256, sha-256 all present');

const net = await node.network();
line('endpoint', endpoint);
line('genesis', net.genesisHashHex);
line('chainId', net.chainId);
line('bindings equal', String(net.chainBinding === net.identityChainBinding));
line('height', await node.height());
line('reach', JSON.stringify(await node.submissionReach()));
line('parameters', JSON.stringify(await node.parameters()));

const published = await node.publishedMethods();
const missing = await node.unsupportedMethods();
const unnamed = published.filter((name) => !METHODS.includes(name));
line('node publishes', `${published.length} verbs`);
// Both directions. A verb the node answers and this SDK does not name is a gap; a verb this SDK
// names and the node does not answer is a promise an integrator meets as a -32601 in production.
line('this SDK lacks', unnamed.length === 0 ? 'nothing' : unnamed.join(', '));
line('node lacks', missing.length === 0 ? 'nothing' : missing.join(', '));

const roll = await node.validatorRoll();
line('validators', `${roll.seats.length} seats, total power ${roll.totalPower}`);
const address = roll.seats[0].address;
line('balances', (await node.balances(address)).ledgers.map((l) => l.token).join(' '));
line('nonce', JSON.stringify(await node.nonce(address)));
line('contractNonce', await node.contractNonce(address));
line('domainHolder', JSON.stringify(await node.domainHolder('STR.alex')));
line('findDomain', (await node.findDomain('STR.alex')).standing);

// The four block reads, which are what make an indexer possible - and the verbs most likely to be
// missing, because they are the newest.
for (const [label, run] of [
  ['blockByHeight', () => node.blockByHeight(0)],
  ['blockByHash', async () => node.blockByHash((await node.blockByHeight(0)).hashHex)],
  ['blockRange', () => node.blockRange(0, 1000)],
  ['transactionProof', () => node.transactionProof('nope')],
]) {
  try {
    const answer = await run();
    const shown = label === 'blockRange'
      ? `${answer.blocks.length} blocks (clamped), nextHeight ${answer.nextHeight}`
      : JSON.stringify(answer)?.slice(0, 60) ?? 'null';
    line(label, `ok -> ${shown}`);
  } catch (error) {
    if (error instanceof MethodNotFound) {
      line(label, `-32601: this node publishes ${error.available.length} verbs and not this one`);
    } else throw error;
  }
}

// Two reads newer still. The records under a header, held to the root IN that header rather than
// only to the one the node sent beside the preimage; and this node's own inclusion-latency
// reading, which a node with no meter refuses with -32001 and its own sentence.
const genesisHeader = (await node.blockByHeight(0)).header;
for (const [label, run] of [
  ['recordsPreimage', async () => {
    const held = await node.blockRecordsPreimage(0, { expectRecordsRootHex: genesisHeader.recordsRootHex });
    return held === null
      ? 'null: this node holds no block 0'
      : `block ${held.height}, ${held.preimage.length} chars, hashes to the header's ${held.recordsRootHex.slice(0, 16)}...`;
  }],
  ['inclusionLatency', async () => {
    const { scope, latency } = await node.inclusionLatency();
    const recent = latency.lastBlocks;
    const figures = recent.figures.status === 'unknown'
      ? `unknown (${recent.figures.reason})`
      : `p50 ${recent.figures.value.p50Ms} ms, p99 ${recent.figures.value.p99Ms} ms over ${recent.samples}`;
    return `${scope} at ${latency.lastHeight ?? 'no block yet'}, last ${recent.blocks} blocks: ${figures}`;
  }],
]) {
  try {
    line(label, `ok -> ${await run()}`);
  } catch (error) {
    if (error instanceof MethodNotFound) {
      line(label, `-32601: this node publishes ${error.available.length} verbs and not this one`);
    } else if (error instanceof RpcError && error.code === -32001) {
      line(label, `-32001: ${error.rpcMessage.slice(0, 90)}`);
    } else throw error;
  }
}

try {
  const follower = new BlockFollower(node);
  let blocks = 0;
  let txs = 0;
  for await (const block of follower.blocks()) {
    blocks += 1;
    txs += (block.transactions ?? []).length;
  }
  line('follower', `walked ${blocks} blocks, ${txs} transactions, cursor ${follower.nextHeight}`);
} catch (error) {
  if (error instanceof MethodNotFound) line('follower', error.rpcMessage.slice(0, 100));
  else throw error;
}

if (readOnly) {
  line('writes', 'skipped: --read-only');
  process.exit(0);
}

// A write, signed locally, against a live node. Whatever the chain says about it, the SDK's part
// of the job is done before the request leaves - and a refusal that names a chain RULE is the
// answer this script is looking for. A refusal that names a signature would be this SDK's bug.
const keys = await crypto.deriveKeypairFromSeed('js-sdk-live-smoke');
line('local keypair', keys.address);
for (const [what, run] of [
  ['claimDomain', () => node.claimDomain(keys, 'STR.js-sdk-live-smoke')],
  ['proveDomain', () => node.proveDomain(keys, 'STR.js-sdk-live-smoke')],
  ['send', () => node.send(keys, { to: keys.address, amountMinor: 1n })],
  ['authorizedCall', () => node.authorizedCall(keys, {
    address: `zk13str_${'c0'.repeat(20)}_c0de`, functionName: 'bump', args: [1n],
  })],
]) {
  try {
    line(what, `accepted -> ${JSON.stringify(await run()).slice(0, 80)}`);
  } catch (error) {
    if (!(error instanceof RpcError)) throw error;
    if (/signature/i.test(error.rpcMessage)) {
      console.error(`\nFAILED: the node refused a ${what} on its SIGNATURE, which is this SDK's `
        + `bug rather than a chain rule:\n  ${error.rpcMessage}`);
      process.exit(1);
    }
    line(what, `${error.code}: ${error.rpcMessage.slice(0, 90)}`);
  }
}
