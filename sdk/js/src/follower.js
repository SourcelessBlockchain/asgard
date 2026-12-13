// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * A block follower: the loop every indexer, explorer and dApp backend writes first.
 *
 * **Why this is in the SDK and not left to each caller.** Following a chain is four lines of
 * arithmetic and about six ways to get it wrong, and every one of the six is a data-loss bug
 * rather than a crash:
 *
 *  - asking for the next block before it exists and treating `null` as an error, so the follower
 *    stops at the head instead of waiting there;
 *  - computing the next height locally instead of reading `nextHeight`, which is wrong at exactly
 *    one boundary - the head - and therefore looks correct for the whole of a backfill;
 *  - asking for more than the node's bound and assuming it answered with all of it, so every
 *    fifty-first block is skipped silently;
 *  - resuming from the height ASKED for rather than the height reached;
 *  - following by hash and never noticing a reorganisation, or following by height and never
 *    noticing one either;
 *  - treating a whole run as delivered when the handler threw halfway through it.
 *
 * **The sixth was not answered until 2026-12-01.** An independent review found `poll` adding the
 * run's length to the cursor before {@link BlockFollower#blocks} had yielded a block of it, so a
 * consumer that threw, broke or returned at block 1 of 50 left a resume point 49 blocks past what
 * it had processed. The cursor now moves one block at a time, after the consumer asks for the next
 * one ({@link BlockFollower#advance}), and `poll` does not move it at all. The same review found
 * `poll` taking the node's word for heights and links and the anchor reset on every call to
 * `blocks`; each block is now held to the height asked for and to its parent, across calls.
 *
 * WHAT IT DOES NOT TAKE FROM THE NODE
 * ------------------------------------
 * A block's `hashHex`. It is a field the node writes beside the block, and linking blocks by it
 * meant a node could hand over any contents at all under the right hash. Every block's hash is
 * recomputed here with {@link computeBlockHash}; a block whose `hashHex` is not the hash of what
 * arrived is refused with {@link BlockHashMismatch}, and the parent link is checked against the
 * RECOMPUTED hash. What this still does not do is check the producer's signature or that the
 * producer was seated: a node willing to forge a whole consistent chain is a different attack, and
 * the answer to it is asking more than one node.
 *
 * WHAT IT NEEDS FROM THE NODE
 * ---------------------------
 * `blockRange`, which is one of the four block reads added to the chain in September 2026. A node
 * started before they landed answers `-32601`, so {@link BlockFollower#poll} says which verb is
 * missing rather than reporting the chain as empty.
 */

import { MAX_BLOCK_RANGE, MethodNotFound, RpcError } from './client.js';
import { computeBlockHash } from './crypto.js';

const HASH_HEX = /^[0-9a-f]{64}$/;

/** A block's header height as a bigint, or null when it has none this follower can read. */
function heightOf(block) {
  const height = block?.header?.height;
  if (typeof height === 'bigint') return height >= 0n ? height : null;
  if (typeof height === 'number' && Number.isSafeInteger(height) && height >= 0) return BigInt(height);
  if (typeof height === 'string' && /^[0-9]+$/.test(height)) return BigInt(height);
  return null;
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * A block arrived whose `hashHex` is not the hash of its own contents.
 *
 * Thrown, never skipped: the node sent either a damaged block or a forged one, and a follower that
 * stepped over it would leave a hole in the ledger it feeds or, worse, fill it.
 */
export class BlockHashMismatch extends Error {
  constructor(height, claimedHashHex, computedHashHex) {
    super(
      `block ${height} says its hash is ${JSON.stringify(claimedHashHex)}, and its contents hash to `
      + `${computedHashHex}. The node sent a block that is not the one it names; nothing from this `
      + 'run was accepted and the cursor did not move.',
    );
    this.name = 'BlockHashMismatch';
    this.height = height;
    this.claimedHashHex = claimedHashHex;
    this.computedHashHex = computedHashHex;
  }
}

/**
 * The chain moved under a follower: a block arrived whose parent is not what was processed.
 *
 * Thrown rather than logged. A follower that continued would be writing one ledger from two
 * different histories, and the damage is not visible at the point it happens - it is visible
 * months later as a balance nobody can reconcile.
 */
export class ReorganisationDetected extends Error {
  constructor(height, expectedParentHashHex, block) {
    super(
      `block ${height} names parent ${JSON.stringify(block?.header?.previousHashHex)}, and this `
      + `follower last processed ${JSON.stringify(expectedParentHashHex)}. The chain reorganised `
      + 'below the cursor; rewind to the last height you are sure of rather than continuing.',
    );
    this.name = 'ReorganisationDetected';
    this.height = height;
    this.expectedParentHashHex = expectedParentHashHex;
    this.block = block;
  }
}

/**
 * A block arrived that is not at the height it was asked for.
 *
 * A node answering `blockRange` from 100 with block 103, or with the same block twice, was taken at
 * its word before 2026-12-01 and the cursor moved by the count, so the indexer's height mapping
 * drifted from the chain without a word. `height` is null when the block named no height this
 * follower can read; both heights are bigints.
 */
export class BlockOutOfSequence extends Error {
  constructor(expectedHeight, height, block) {
    super(
      `asked for block ${expectedHeight} and the node answered `
      + `${height === null ? 'no readable height' : `block ${height}`}. Nothing from this run was `
      + 'accepted and the cursor did not move.',
    );
    this.name = 'BlockOutOfSequence';
    this.expectedHeight = expectedHeight;
    this.height = height;
    this.block = block;
  }
}

export class BlockFollower {
  /**
   * @param {import('./client.js').Client} client
   * @param {{ fromHeight?: bigint|number, lastHashHex?: string, batch?: number, pollMs?: number }} options
   *
   * `nextHeight` and `lastHashHex` are the follower's whole state and are deliberately readable,
   * writable values: an indexer that crashes must resume from what it COMMITTED, not from what this
   * object happened to hold, and that is only possible if the cursor is the caller's. `lastHashHex`
   * is the hash of block `nextHeight - 1` as computed here, and the next block must name it as its
   * parent; undefined takes the first block on trust. A caller who moves `nextHeight` by hand sets
   * `lastHashHex` with it, to the hash of the block below or to undefined - a stale anchor is
   * refused as a reorganisation, loudly, rather than ignored.
   */
  constructor(client, {
    fromHeight = 0, lastHashHex, batch = MAX_BLOCK_RANGE, pollMs = 1_000,
  } = {}) {
    const start = typeof fromHeight === 'bigint' || Number.isSafeInteger(fromHeight) ? BigInt(fromHeight) : -1n;
    if (start < 0n) {
      throw new Error('a follower starts at a height, and zero is the genesis block');
    }
    if (lastHashHex !== undefined && lastHashHex !== null
      && !(typeof lastHashHex === 'string' && HASH_HEX.test(lastHashHex))) {
      throw new Error('lastHashHex is the 64-hex hash of the block below fromHeight, or undefined');
    }
    if (!Number.isSafeInteger(Number(batch)) || Number(batch) < 1) throw new Error('a batch is at least one block');
    this.client = client;
    this.nextHeight = start;
    this.lastHashHex = lastHashHex ?? undefined;
    // Clamped here rather than discovered by being clipped. The node caps a range at
    // MAX_BLOCK_RANGE whatever a caller asks for, and a follower that asked for 500 and assumed
    // it received 500 would skip every block after the fiftieth of each run.
    this.batch = Math.min(Number(batch), MAX_BLOCK_RANGE);
    this.pollMs = pollMs;
  }

  /**
   * One bounded run of blocks from the cursor, every one checked. The cursor does NOT move.
   *
   * Resolves `[]` at the head, which is not an error and is the ordinary answer most of the time.
   * Each block is held to three things before the run is returned: its hash is what its contents
   * hash to ({@link BlockHashMismatch}), its height is the one asked for
   * ({@link BlockOutOfSequence}), and it names the block below it as its parent - the anchor
   * `lastHashHex` for the first one ({@link ReorganisationDetected}). A run longer than was asked
   * for, or an answer that is not a run at all, is an {@link RpcError}. Any of them refuses the
   * whole run, so a refused run is asked for again rather than half-consumed.
   *
   * **The cursor moves only through {@link BlockFollower#advance}**, one block at a time, after the
   * block has been handled. `poll` used to move it past the whole run on return.
   *
   * **Reorganisations are seen only at the parent link.** It follows by height, so a chain that
   * reorganised below the cursor answers the heights with different blocks; the link to
   * `lastHashHex` is what catches it. `requiredConfirmations` is 12 on this chain, so a caller
   * writing to a ledger should trail the head by at least that.
   */
  async poll() {
    const { run, refusal } = await this._readRun();
    if (refusal !== undefined) throw refusal;
    return run.map((entry) => entry.block);
  }

  /**
   * Commits ONE block: the cursor moves past it and its hash becomes the anchor.
   *
   * The block must be the next one - at `nextHeight`, linked to `lastHashHex` - or it is refused
   * and the cursor stays. Committing the block just committed again is a no-op, so a consumer of
   * {@link BlockFollower#blocks} may call this before it breaks out of the loop.
   */
  async advance(block) {
    const computed = await BlockFollower.verifiedHash(block);
    const height = heightOf(block);
    if (height !== null && height + 1n === this.nextHeight && computed === this.lastHashHex) return;
    await this._check(block, this.nextHeight, this.lastHashHex);
    this.nextHeight += 1n;
    this.lastHashHex = computed;
  }

  /** The checked prefix of the next run as `{ block, height, computed }`, and the refusal that ended it. */
  async _readRun() {
    const answer = await this._ask();
    const blocks = this._blocksOf(answer);
    const run = [];
    let parent = this.lastHashHex;
    for (let offset = 0; offset < blocks.length; offset += 1) {
      const height = this.nextHeight + BigInt(offset);
      let computed;
      try {
        computed = await this._check(blocks[offset], height, parent);
      } catch (refusal) {
        if (refusal instanceof BlockHashMismatch || refusal instanceof BlockOutOfSequence
          || refusal instanceof ReorganisationDetected) {
          return { run, refusal };
        }
        throw refusal;
      }
      run.push({ block: blocks[offset], height, computed });
      parent = computed;
    }
    return { run, refusal: undefined };
  }

  async _ask() {
    try {
      return await this.client.blockRange(this.nextHeight, this.batch);
    } catch (error) {
      if (error instanceof MethodNotFound) {
        throw new MethodNotFound(
          error.method,
          `this node does not answer '${error.method}', so it cannot be followed. The four block `
          + 'reads (blockByHeight, blockByHash, blockRange, transactionProof) were added to the '
          + 'chain in September 2026; a node started before that has no way to serve an indexer, '
          + 'and reading the head height in a loop is not a substitute because it cannot give you '
          + `the block. The node published: ${error.available.length ? error.available.join(', ') : 'nothing'}`,
          error.data,
        );
      }
      throw error;
    }
  }

  /** The `blocks` of a `blockRange` answer, or an {@link RpcError} saying what came instead. */
  _blocksOf(answer) {
    const blocks = isObject(answer) ? answer.blocks : undefined;
    if (!Array.isArray(blocks) || !blocks.every(isObject)) {
      let shown;
      try {
        shown = String(JSON.stringify(answer)).slice(0, 200);
      } catch {
        shown = String(answer).slice(0, 200);
      }
      throw new RpcError(
        -1,
        `the node answered blockRange from ${this.nextHeight} with something that is not a run of `
        + `blocks: ${shown}. Nothing was accepted and the cursor did not move`,
      );
    }
    if (blocks.length > this.batch) {
      throw new RpcError(
        -1,
        `the node answered blockRange from ${this.nextHeight} with ${blocks.length} blocks to a request `
        + `for at most ${this.batch}. Nothing was accepted and the cursor did not move`,
      );
    }
    return blocks;
  }

  /** One block held to its hash, its height and its parent. Resolves the hash computed here. */
  async _check(block, expectedHeight, parentHashHex) {
    const computed = await BlockFollower.verifiedHash(block);
    const height = heightOf(block);
    if (height !== expectedHeight) throw new BlockOutOfSequence(expectedHeight, height, block);
    if (parentHashHex !== undefined && parentHashHex !== null
      && !BlockFollower.followsFrom(block, parentHashHex)) {
      throw new ReorganisationDetected(Number(height), parentHashHex, block);
    }
    return computed;
  }

  /**
   * The block's hash as computed here, or {@link BlockHashMismatch} if the node's `hashHex` differs.
   */
  static async verifiedHash(block) {
    const computed = await computeBlockHash(block ?? {});
    if (block?.hashHex !== computed) {
      const height = heightOf(block);
      throw new BlockHashMismatch(height === null ? -1 : Number(height), block?.hashHex, computed);
    }
    return computed;
  }

  /** Whether the cursor has reached the head. One read, and it costs the node nothing. */
  async caughtUp() {
    return this.nextHeight > (await this.client.height());
  }

  /**
   * Every block from the cursor, one at a time, in order. An async iterator.
   *
   *     for await (const block of follower.blocks()) { … }
   *
   * `follow: false` stops at the head, which is what a backfill wants. `follow: true` waits there
   * and keeps going, which is what an indexer wants; it never returns on its own.
   *
   * **A block is committed when the consumer asks for the next one**, never before: the cursor
   * moves past a block only after the loop body that handled it has finished. A consumer that
   * throws, breaks or returns leaves the cursor ON the block it was handed, so a resume delivers
   * that block again rather than skipping it - at least once, never zero times. Call
   * {@link BlockFollower#advance} on it before breaking to commit it.
   *
   * The chain link is checked on every block, including the first block of a later call against the
   * last block of an earlier one. The default on a broken link is to THROW
   * {@link ReorganisationDetected}, because silently continuing would write a ledger from two
   * different chains. `onReorg(height, block)` is told instead, for a caller that has somewhere to
   * rewind to, and the walk then STOPS with the cursor on that block: rewind by setting `nextHeight`
   * and `lastHashHex` and walk again.
   *
   * A caller that moves `nextHeight` from inside the loop has its cursor honoured: the rest of the
   * run is dropped and the next run is read from where the cursor now points.
   */
  async * blocks({ follow = false, onReorg } = {}) {
    for (;;) {
      const { run, refusal } = await this._readRun();
      let moved = false;
      for (const { block, height, computed } of run) {
        yield block;
        if (this.nextHeight === height + 1n && this.lastHashHex === computed) continue;
        if (this.nextHeight !== height) {
          moved = true;
          break;
        }
        this.nextHeight = height + 1n;
        this.lastHashHex = computed;
      }
      if (moved) continue;
      if (refusal !== undefined) {
        if (refusal instanceof ReorganisationDetected && onReorg !== undefined) {
          onReorg(refusal.height, refusal.block);
          return;
        }
        throw refusal;
      }
      if (run.length === 0) {
        if (!follow) return;
        await new Promise((resolve) => setTimeout(resolve, this.pollMs));
      }
    }
  }

  /**
   * Whether this block names that hash as its parent.
   *
   * The whole of reorganisation detection for a follower walking forwards, and it is one
   * comparison. Following by height alone cannot see a reorganisation, because the heights keep
   * answering.
   */
  static followsFrom(block, previousHashHex) {
    return block?.header?.previousHashHex === previousHashHex;
  }
}
