// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The block follower, tested for the six ways following a chain goes wrong.
 *
 * Every one of the six is a data-loss bug rather than a crash, which is why each has a test of its
 * own rather than one test that "follows a chain":
 *
 *  1. stopping at the head instead of waiting there, because `[]` was read as an error;
 *  2. computing the next height locally instead of reading `nextHeight` - wrong at exactly one
 *     boundary, the head, and therefore correct-looking for the whole of a backfill;
 *  3. asking for more than the node's bound and assuming it answered with all of it;
 *  4. resuming from the height ASKED for rather than the height reached;
 *  5. never noticing a reorganisation, which following by height alone cannot see;
 *  6. reporting a run as delivered when the chain had fewer blocks than were asked for.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  Client, MAX_BLOCK_RANGE, MethodNotFound, RpcError,
} from '../src/client.js';
import * as crypto from '../src/crypto.js';
import { computeBlockHash } from '../src/crypto.js';
import {
  BlockFollower, BlockHashMismatch, BlockOutOfSequence, ReorganisationDetected,
} from '../src/follower.js';
import { CAPTURED, stubFetch } from './stub.mjs';

/**
 * A chain of correctly-linked blocks, in the shape the door answers with, with REAL hashes.
 *
 * `hashHex` at the top level and `previousHashHex` inside the header, which is where the real
 * `Block` carries them - a follower that looked in the other place would link nothing and see a
 * reorganisation on every block. Each hash is the chain's own `computeBlockHash` over the block,
 * because the follower now recomputes it and refuses a block whose `hashHex` is not its hash.
 */
async function fakeChain(length, { forkAt } = {}) {
  const blocks = [];
  let previous = '00'.repeat(32);
  for (let height = 0; height < length; height += 1) {
    const producer = forkAt !== undefined && height >= forkAt ? 'fork' : 'main';
    const block = {
      header: { height: String(height), previousHashHex: previous, producer },
      transactions: [],
      allocations: [],
      registrations: [],
    };
    const hashHex = await computeBlockHash(block);
    blocks.push({ ...block, hashHex });
    previous = hashHex;
  }
  return blocks;
}

/** A stub that answers `blockRange` off `blocks`, clamping exactly as the node does. */
function chainClient(blocks, { bound = MAX_BLOCK_RANGE } = {}) {
  const table = {
    ...CAPTURED,
    getStatus: { ...CAPTURED.getStatus, chainHeight: String(Math.max(0, blocks.length - 1)) },
    blockRange: (request) => {
      const start = Number(request.params.fromHeight);
      const take = Math.max(1, Math.min(Number(request.params.count ?? 20), bound));
      const page = blocks.slice(start, start + take);
      const following = start + page.length;
      return {
        blocks: page,
        // The node states where to ask from next, or null at the head.
        nextHeight: following < blocks.length ? String(following) : null,
      };
    },
  };
  const { fetch } = stubFetch(table);
  return new Client('https://node.test', { fetch });
}

async function collect(iterator) {
  const out = [];
  for await (const item of iterator) out.push(item);
  return out;
}

describe('backfilling', () => {
  it('walks the whole chain exactly once and in order', async () => {
    const blocks = await fakeChain(137);
    const seen = await collect(new BlockFollower(chainClient(blocks)).blocks());
    assert.deepEqual(seen.map((b) => b.hashHex), blocks.map((b) => b.hashHex));
    // Exactly once. A resume point taken from the height ASKED for rather than the height reached
    // re-processes the tail of every run, and a ledger built that way double-counts.
    assert.equal(new Set(seen.map((b) => b.hashHex)).size, blocks.length);
  });

  it('stops at the head rather than treating it as an error', async () => {
    const follower = new BlockFollower(chainClient(await fakeChain(3)));
    assert.equal((await collect(follower.blocks())).length, 3);
    // The head is reached and the iterator simply ends. Polling for a block that does not exist
    // yet is how a follower waits, and it is not a failure.
    assert.deepEqual(await follower.poll(), []);
    assert.equal(await follower.caughtUp(), true);
  });

  it('treats an empty chain as an answer', async () => {
    assert.deepEqual(await collect(new BlockFollower(chainClient([])).blocks()), []);
  });

  it('resumes from where it got to and not from where it asked', async () => {
    const follower = new BlockFollower(chainClient(await fakeChain(61)), { batch: 50 });
    const first = await follower.poll();
    assert.equal(first.length, 50);
    for (const block of first) await follower.advance(block);
    assert.equal(follower.nextHeight, 50n);
    const second = await follower.poll();
    assert.equal(second.length, 11);
    for (const block of second) await follower.advance(block);
    assert.equal(follower.nextHeight, 61n);
    assert.deepEqual(
      [...first, ...second].map((b) => Number(b.header.height)),
      [...Array(61).keys()],
    );
  });

  it('keeps the cursor as a bigint a caller can read and set', async () => {
    // An indexer that crashes must resume from what it COMMITTED, not from what this object
    // happened to hold - which is only possible if the cursor is the caller's.
    const follower = new BlockFollower(chainClient(await fakeChain(10)), { fromHeight: 7 });
    assert.deepEqual((await follower.poll()).map((b) => Number(b.header.height)), [7, 8, 9]);
    follower.nextHeight = 2n;
    assert.equal(Number((await follower.poll())[0].header.height), 2);
  });
});

describe("the node's bound", () => {
  it('clamps its own batch rather than discovering it by being clipped', async () => {
    // A follower that asked for 500 and assumed it received 500 would skip every block after the
    // fiftieth of each run. The bound is the NODE's and is not negotiable by the caller: this is
    // an unauthenticated public endpoint, and "how many blocks would you like" is an amplifier.
    assert.equal(new BlockFollower(chainClient([]), { batch: 500 }).batch, MAX_BLOCK_RANGE);
  });

  it('advances by what arrived even when a node bounds lower', async () => {
    // A node is free to answer with fewer than it was asked for, and a smaller bound than this
    // SDK knows about is exactly what an older or more conservative node would have.
    const follower = new BlockFollower(chainClient(await fakeChain(25), { bound: 4 }), { batch: 50 });
    const run = await follower.poll();
    assert.equal(run.length, 4);
    for (const block of run) await follower.advance(block);
    assert.equal(follower.nextHeight, 4n);
  });

  it('refuses a batch or a start that means nothing', async () => {
    assert.throws(() => new BlockFollower(chainClient([]), { batch: 0 }), /at least one block/);
    assert.throws(() => new BlockFollower(chainClient([]), { fromHeight: -1 }), /starts at a height/);
  });
});

describe('reorganisations', () => {
  // Forked at 2, spliced at 3: the first three blocks are the history this follower processed, and
  // the last three are a different one - correctly linked among themselves and NOT linked to what
  // came before, which is exactly what a reorganisation looks like from the outside.
  const spliced = async () => [...(await fakeChain(6)).slice(0, 3), ...(await fakeChain(6, { forkAt: 2 })).slice(3)];

  it('sees a chain that moved under it', async () => {
    // Following by HEIGHT cannot see a reorganisation: the heights keep answering, with different
    // blocks in them, and nothing in `blockRange` says so. One comparison against the parent hash
    // is the whole of the detection.
    const follower = new BlockFollower(chainClient(await spliced()));
    await assert.rejects(() => collect(follower.blocks()), (error) => {
      assert.ok(error instanceof ReorganisationDetected);
      assert.equal(error.height, 3);
      assert.match(error.message, /rewind/);
      return true;
    });
  });

  it('tells a caller with somewhere to rewind to, and stops', async () => {
    // `onReorg` used to be called and the walk then CONTINUED onto the other history, which is the
    // one-ledger-from-two-chains failure the default exists to prevent. It now stops with the
    // cursor on the first block it could not link, so the caller rewinds from there.
    const blocks = await fakeChain(6);
    const noticed = [];
    const follower = new BlockFollower(chainClient(await spliced()));
    const seen = await collect(follower.blocks({ onReorg: (height) => noticed.push(height) }));
    assert.deepEqual(noticed, [3]);
    assert.deepEqual(seen.map((b) => Number(b.header.height)), [0, 1, 2]);
    assert.equal(follower.nextHeight, 3n);
    assert.equal(follower.lastHashHex, blocks[2].hashHex);
  });

  it('throws rather than logging by default', () => {
    // A follower that continued would be writing one ledger from two different histories, and the
    // damage is not visible when it happens - it is visible months later as a balance nobody can
    // reconcile. So the default is loud.
    const block = { header: { previousHashHex: 'aa' }, hashHex: 'bb' };
    assert.equal(BlockFollower.followsFrom(block, 'aa'), true);
    assert.equal(BlockFollower.followsFrom(block, 'cc'), false);
    assert.equal(BlockFollower.followsFrom({ noHeader: true }, 'aa'), false);
  });
});

describe("the node's hashHex is checked, not trusted", () => {
  // `hashHex` is a field the node writes next to the block. The follower used to link each block
  // to the previous one by that field, so a node could hand over any contents at all under the
  // right hash and the chain link held. The hash is now recomputed here from what arrived.

  it('refuses a block whose contents are not what its hash commits to', async () => {
    const blocks = await fakeChain(5);
    const tampered = blocks.map((block, height) => (height === 2
      ? { ...block, transactions: [{ id: 'not-the-sealed-one', amountMinor: '1000000' }] }
      : block));
    const follower = new BlockFollower(chainClient(tampered));
    await assert.rejects(() => collect(follower.blocks()), (error) => {
      assert.ok(error instanceof BlockHashMismatch);
      assert.equal(error.height, 2);
      assert.equal(error.claimedHashHex, blocks[2].hashHex);
      assert.notEqual(error.computedHashHex, blocks[2].hashHex);
      return true;
    });
  });

  it('does not move the cursor past a run it refused', async () => {
    const blocks = await fakeChain(4);
    const lying = blocks.map((block, height) => (height === 1 ? { ...block, hashHex: 'ab'.repeat(32) } : block));
    const follower = new BlockFollower(chainClient(lying));
    await assert.rejects(() => follower.poll(), BlockHashMismatch);
    assert.equal(follower.nextHeight, 0n);
  });

  it('links on the recomputed hash, so a block re-hashed by the node still breaks the chain', async () => {
    // A node that tampers with block 2 AND writes the matching hashHex passes the per-block check.
    // It cannot also make block 3 name that hash as its parent without re-signing everything after,
    // and the link check sees it.
    const blocks = await fakeChain(5);
    const rewritten = { ...blocks[2], header: { ...blocks[2].header, producer: 'someone-else' } };
    const forged = { ...rewritten, hashHex: await computeBlockHash(rewritten) };
    const follower = new BlockFollower(chainClient([...blocks.slice(0, 2), forged, ...blocks.slice(3)]));
    await assert.rejects(() => collect(follower.blocks()), (error) => {
      assert.ok(error instanceof ReorganisationDetected);
      assert.equal(error.height, 3);
      return true;
    });
  });

  it('reproduces the hash of a block exactly as the chain computes it', async () => {
    // Pinned against `src/core/blockchain.ts` `computeBlockHash`: sha256 of the canonical
    // `{ header, txs, allocations, registrations }`, with absent record arrays as empty ones.
    const block = {
      header: { height: '7', previousHashHex: '00'.repeat(32), producedAtMs: 1 },
      transactions: [{ id: 'a', amountMinor: '18446744073709551617' }],
      hashHex: 'ignored',
    };
    const expected = await crypto.sha256Hex(
      '{"allocations":[],"header":{"height":"7","previousHashHex":"' + '00'.repeat(32)
      + '","producedAtMs":1},"registrations":[],"txs":[{"amountMinor":"18446744073709551617","id":"a"}]}',
    );
    assert.equal(await computeBlockHash(block), expected);
  });
});

/** A client whose `blockRange` answers `answer(request)` whatever was asked. */
function answeringBlockRange(answer) {
  const { fetch } = stubFetch({ ...CAPTURED, blockRange: answer });
  return new Client('https://node.test', { fetch });
}

describe('the cursor moves only past what was consumed', () => {
  // Found by an independent review: `poll` added the run's length to `nextHeight` and `blocks` then
  // yielded the run one block at a time, so a consumer that threw, broke or returned at block 1 of
  // 50 left a resume point 49 blocks past what it had processed.

  it('reads a run with poll and does not move the cursor', async () => {
    const follower = new BlockFollower(chainClient(await fakeChain(5)));
    const first = await follower.poll();
    const again = await follower.poll();
    assert.equal(follower.nextHeight, 0n);
    assert.deepEqual(first.map((b) => b.hashHex), again.map((b) => b.hashHex));
  });

  it('resumes at the block a consumer failed on', async () => {
    const follower = new BlockFollower(chainClient(await fakeChain(5)));
    const handled = [];
    await assert.rejects(async () => {
      for await (const block of follower.blocks()) {
        if (block.header.height === '2') throw new Error('the handler failed on block 2');
        handled.push(Number(block.header.height));
      }
    }, /failed on block 2/);
    assert.deepEqual(handled, [0, 1]);
    assert.equal(follower.nextHeight, 2n);
    const rest = await collect(follower.blocks());
    assert.deepEqual(rest.map((b) => Number(b.header.height)), [2, 3, 4]);
  });

  it('skips nothing when the iterator is returned early', async () => {
    const follower = new BlockFollower(chainClient(await fakeChain(3)));
    const walk = follower.blocks();
    await walk.next();
    await walk.return();
    // Block 0 was handed over and the consumer never asked for the next, so whether it was handled
    // is not known here: it is delivered again rather than skipped.
    assert.equal(follower.nextHeight, 0n);
  });

  it('counts a block as consumed when the next one is asked for', async () => {
    const follower = new BlockFollower(chainClient(await fakeChain(4)));
    const walk = follower.blocks();
    await walk.next();
    await walk.next();
    assert.equal(follower.nextHeight, 1n);
    await walk.return();
  });

  it('commits a block by hand with advance, once', async () => {
    const blocks = await fakeChain(3);
    const follower = new BlockFollower(chainClient(blocks));
    for await (const block of follower.blocks()) {
      await follower.advance(block);
      if (block.header.height === '1') break;
    }
    assert.equal(follower.nextHeight, 2n);
    assert.equal(follower.lastHashHex, blocks[1].hashHex);
  });

  it('refuses to advance past a block that is not the next one', async () => {
    const blocks = await fakeChain(3);
    const follower = new BlockFollower(chainClient(blocks));
    await assert.rejects(() => follower.advance(blocks[1]), BlockOutOfSequence);
    assert.equal(follower.nextHeight, 0n);
  });
});

describe("the node's run is checked, not trusted", () => {
  // Found by an independent review: `poll` checked each block's hash and nothing else. A node
  // could answer valid blocks from the wrong heights, or blocks that do not link, and the cursor
  // moved by their count regardless. The anchor was also reset on every call to `blocks`, so a
  // reorganisation while an indexer was stopped was never seen.

  it('refuses blocks from heights it did not ask for', async () => {
    const blocks = await fakeChain(8);
    const follower = new BlockFollower(answeringBlockRange(() => ({ blocks: blocks.slice(3, 6), nextHeight: '6' })));
    await assert.rejects(() => follower.poll(), (error) => {
      assert.ok(error instanceof BlockOutOfSequence);
      assert.equal(error.expectedHeight, 0n);
      assert.equal(error.height, 3n);
      return true;
    });
    assert.equal(follower.nextHeight, 0n);
  });

  it('refuses a run whose blocks do not link', async () => {
    const blocks = await fakeChain(4);
    const other = await fakeChain(4, { forkAt: 0 });
    const unlinked = [blocks[0], other[1], blocks[2], blocks[3]];
    const follower = new BlockFollower(answeringBlockRange(() => ({ blocks: unlinked, nextHeight: null })));
    await assert.rejects(() => follower.poll(), (error) => {
      assert.ok(error instanceof ReorganisationDetected);
      assert.equal(error.height, 1);
      return true;
    });
    assert.equal(follower.nextHeight, 0n);
  });

  it('refuses more blocks than it asked for', async () => {
    const blocks = await fakeChain(8);
    const follower = new BlockFollower(answeringBlockRange(() => ({ blocks, nextHeight: null })), { batch: 5 });
    await assert.rejects(() => follower.poll(), (error) => {
      assert.ok(error instanceof RpcError);
      assert.match(error.message, /8 blocks/);
      return true;
    });
    assert.equal(follower.nextHeight, 0n);
  });

  it('says what arrived when the answer is not a run', async () => {
    for (const answer of ['not a run', ['a', 'list'], 7, { blocks: 'x' }, { blocks: [1, 2] }]) {
      const follower = new BlockFollower(answeringBlockRange(() => answer));
      await assert.rejects(() => follower.poll(), (error) => {
        assert.ok(error instanceof RpcError, `${JSON.stringify(answer)}: ${error}`);
        assert.match(error.message, /blockRange/);
        return true;
      });
      assert.equal(follower.nextHeight, 0n);
    }
  });

  it('checks the link across calls to blocks', async () => {
    // A walk to the head, then the chain reorganises while the indexer waits, then a second walk.
    // The second walk's first block must still link to the first walk's last.
    const firstHistory = await fakeChain(3);
    const served = [...firstHistory];
    const follower = new BlockFollower(chainClient(served));
    assert.equal((await collect(follower.blocks())).length, 3);
    served.splice(0, served.length, ...(await fakeChain(5, { forkAt: 1 })));
    await assert.rejects(() => collect(follower.blocks()), (error) => {
      assert.ok(error instanceof ReorganisationDetected);
      assert.equal(error.height, 3);
      assert.equal(error.expectedParentHashHex, firstHistory[2].hashHex);
      return true;
    });
    assert.equal(follower.nextHeight, 3n);
  });

  it('checks the anchor a resumed follower was given', async () => {
    const firstHistory = await fakeChain(3);
    const follower = new BlockFollower(chainClient(await fakeChain(5, { forkAt: 1 })), {
      fromHeight: 3n, lastHashHex: firstHistory[2].hashHex,
    });
    await assert.rejects(() => follower.poll(), ReorganisationDetected);
    assert.equal(follower.nextHeight, 3n);
  });

  it('takes the first block on trust when it was given no anchor', async () => {
    const follower = new BlockFollower(chainClient(await fakeChain(5)), { fromHeight: 3 });
    assert.equal(follower.lastHashHex, undefined);
    assert.equal((await collect(follower.blocks())).length, 2);
  });
});

describe('against a node that cannot be followed', () => {
  it('says which verb is missing rather than reporting an empty chain', async () => {
    // The live case, 2026-09-17: a node started before the block reads landed publishes 53 verbs
    // and has none of the four. An indexer built on them gets -32601 at the first poll, and the
    // useful error names the verb and the node's own list rather than leaving a developer to guess
    // whether the chain is empty.
    const { fetch } = stubFetch(CAPTURED);
    const follower = new BlockFollower(new Client('https://node.test', { fetch }));
    await assert.rejects(() => follower.poll(), (error) => {
      assert.ok(error instanceof MethodNotFound);
      assert.equal(error.method, 'blockRange');
      assert.match(error.message, /cannot be followed/);
      assert.match(error.message, /genesis/);
      return true;
    });
    // The cursor did not move, so a caller that upgrades the node and retries loses nothing.
    assert.equal(follower.nextHeight, 0n);
  });
});
