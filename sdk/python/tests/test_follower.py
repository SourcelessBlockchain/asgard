# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""The block follower, tested for the six ways following a chain goes wrong.

Every one of the six is a data-loss bug rather than a crash, which is why each has a test of its
own rather than one test that "follows a chain":

1. stopping at the head instead of waiting there, because ``[]`` was read as an error;
2. computing the next height locally instead of reading ``nextHeight`` - wrong at exactly one
   boundary, the head, and therefore correct-looking for the whole of a backfill;
3. asking for more than the node's bound and assuming it answered with all of it;
4. resuming from the height ASKED for rather than the height reached;
5. never noticing a reorganisation, which following by height alone cannot see;
6. reporting a run as delivered when the chain had fewer blocks than were asked for.

Run: ``python -m unittest discover -s sdk/python/tests -t sdk/python``
"""

from __future__ import annotations

import unittest

from sourceless.client import MAX_BLOCK_RANGE, Client, MethodNotFound, RpcError
from sourceless.crypto import compute_block_hash, sha256_hex
from sourceless.follower import (
    BlockFollower,
    BlockHashMismatch,
    BlockOutOfSequence,
    ReorganisationDetected,
)

from .test_transport import CAPTURED, StubNode, result_for


def fake_chain(length: int, *, fork_at: int | None = None) -> list:
    """A chain of correctly-linked blocks, in the shape the door answers with, with REAL hashes.

    ``hashHex`` at the top level and ``previousHashHex`` inside the header, which is where the
    real ``Block`` carries them - a follower that looked in the other place would link nothing and
    see a reorganisation on every block. Each hash is the chain's own ``computeBlockHash`` over the
    block, because the follower now recomputes it and refuses a block whose ``hashHex`` differs.
    """
    blocks = []
    previous = "00" * 32
    for height in range(length):
        tag = "ff" if fork_at is not None and height >= fork_at else "11"
        block = {
            "header": {
                "height": str(height),
                "previousHashHex": previous,
                "producer": "zk13str_" + tag * 20 + "_0000",
            },
            "transactions": [],
            "allocations": [],
            "registrations": [],
        }
        block["hashHex"] = compute_block_hash(block)
        blocks.append(block)
        previous = block["hashHex"]
    return blocks


def chain_node(blocks: list, *, bound: int = MAX_BLOCK_RANGE) -> StubNode:
    """A stub that answers ``blockRange`` off ``blocks``, clamping exactly as the node does."""

    def block_range(request):
        params = request["params"]
        start = int(params["fromHeight"])
        take = max(1, min(int(params.get("count") or 20), bound))
        page = blocks[start: start + take]
        following = start + len(page)
        return {
            "blocks": page,
            # The node states where to ask from next, or null at the head.
            "nextHeight": str(following) if following < len(blocks) else None,
        }

    table = {
        **CAPTURED,
        "getStatus": {**CAPTURED["getStatus"], "chainHeight": str(max(0, len(blocks) - 1))},
        "blockRange": block_range,
        "blockByHeight": lambda request: (
            blocks[int(request["params"]["height"])]
            if int(request["params"]["height"]) < len(blocks)
            else None
        ),
    }
    return StubNode(result_for(table))


class Backfilling(unittest.TestCase):
    def test_walks_the_whole_chain_exactly_once_and_in_order(self):
        blocks = fake_chain(137)
        with chain_node(blocks) as node:
            seen = list(BlockFollower(Client(node.endpoint)).blocks())
        self.assertEqual([b["hashHex"] for b in seen], [b["hashHex"] for b in blocks])
        # Exactly once. A resume point taken from the height ASKED for rather than the height
        # reached re-processes the tail of every run, and a ledger built that way double-counts.
        self.assertEqual(len(set(id(b) for b in seen)), len(blocks))

    def test_stops_at_the_head_rather_than_treating_it_as_an_error(self):
        with chain_node(fake_chain(3)) as node:
            follower = BlockFollower(Client(node.endpoint))
            self.assertEqual(len(list(follower.blocks())), 3)
            # The head is reached and the iterator simply ends. Polling for a block that does not
            # exist yet is how a follower waits, and it is not a failure.
            self.assertEqual(follower.poll(), [])
            self.assertTrue(follower.caught_up())

    def test_an_empty_chain_is_an_answer(self):
        with chain_node([]) as node:
            self.assertEqual(list(BlockFollower(Client(node.endpoint)).blocks()), [])

    def test_resumes_from_where_it_got_to_and_not_from_where_it_asked(self):
        blocks = fake_chain(61)
        with chain_node(blocks) as node:
            follower = BlockFollower(Client(node.endpoint), batch=50)
            first = follower.poll()
            self.assertEqual(len(first), 50)
            for block in first:
                follower.advance(block)
            self.assertEqual(follower.next_height, 50)
            second = follower.poll()
            self.assertEqual(len(second), 11)
            for block in second:
                follower.advance(block)
            self.assertEqual(follower.next_height, 61)
        self.assertEqual(
            [int(b["header"]["height"]) for b in first + second], list(range(61))
        )

    def test_the_cursor_is_a_plain_integer_a_caller_can_store(self):
        # An indexer that crashes must resume from what it COMMITTED, not from what this object
        # happened to hold - which is only possible if the cursor is readable and settable.
        blocks = fake_chain(10)
        with chain_node(blocks) as node:
            follower = BlockFollower(Client(node.endpoint), from_height=7)
            self.assertEqual([int(b["header"]["height"]) for b in follower.poll()], [7, 8, 9])
            follower.next_height = 2
            self.assertEqual(int(follower.poll()[0]["header"]["height"]), 2)


class TheNodeSBound(unittest.TestCase):
    def test_clamps_its_own_batch_to_the_bound_rather_than_discovering_it(self):
        # A follower that asked for 500 and assumed it received 500 would skip every block after
        # the fiftieth of each run. The bound is the NODE's and is not negotiable by the caller:
        # this is an unauthenticated public endpoint, and "how many blocks would you like" is an
        # amplifier where one small request buys an arbitrarily large answer.
        follower = BlockFollower(Client("http://127.0.0.1:1"), batch=500)
        self.assertEqual(follower.batch, MAX_BLOCK_RANGE)

    def test_advances_by_what_arrived_even_when_a_node_bounds_lower(self):
        # A node is free to answer with fewer than it was asked for, and a smaller bound than
        # this SDK knows about is exactly what an older or more conservative node would have.
        blocks = fake_chain(25)
        with chain_node(blocks, bound=4) as node:
            follower = BlockFollower(Client(node.endpoint), batch=50)
            run = follower.poll()
            for block in run:
                follower.advance(block)
        self.assertEqual(len(run), 4)
        self.assertEqual(follower.next_height, 4)

    def test_refuses_a_batch_or_a_start_that_means_nothing(self):
        with self.assertRaises(ValueError):
            BlockFollower(Client("http://127.0.0.1:1"), batch=0)
        with self.assertRaises(ValueError):
            BlockFollower(Client("http://127.0.0.1:1"), from_height=-1)


class Reorganisations(unittest.TestCase):
    def test_sees_a_chain_that_moved_under_it(self):
        # Following by HEIGHT cannot see a reorganisation: the heights keep answering, with
        # different blocks in them, and nothing in `blockRange` says so. One comparison against
        # the parent hash is the whole of the detection.
        blocks = fake_chain(6)
        # Forked at 2, spliced at 3: the first three blocks are the history this follower
        # processed, and the last three are a different one - correctly linked among themselves
        # and NOT linked to what came before, which is exactly what a reorganisation looks like
        # from the outside.
        spliced = blocks[:3] + fake_chain(6, fork_at=2)[3:]
        with chain_node(spliced) as node:
            follower = BlockFollower(Client(node.endpoint))
            with self.assertRaises(ReorganisationDetected) as caught:
                list(follower.blocks())
        self.assertEqual(caught.exception.height, 3)
        self.assertIn("rewind", str(caught.exception))

    def test_a_caller_with_somewhere_to_rewind_to_is_told_and_the_walk_stops(self):
        # `on_reorg` used to be called and the walk then CONTINUED onto the other history, which is
        # the one-ledger-from-two-chains failure the default exists to prevent. It now stops with
        # the cursor on the first block it could not link, so the caller rewinds from there.
        blocks = fake_chain(6)
        spliced = blocks[:3] + fake_chain(6, fork_at=2)[3:]
        noticed = []
        with chain_node(spliced) as node:
            follower = BlockFollower(Client(node.endpoint))
            seen = list(follower.blocks(on_reorg=lambda height, block: noticed.append(height)))
        self.assertEqual(noticed, [3])
        self.assertEqual([int(b["header"]["height"]) for b in seen], [0, 1, 2])
        self.assertEqual(follower.next_height, 3)
        self.assertEqual(follower.last_hash_hex, blocks[2]["hashHex"])

    def test_raises_rather_than_logging_by_default(self):
        # A follower that continued would be writing one ledger from two different histories, and
        # the damage is not visible when it happens - it is visible months later as a balance
        # nobody can reconcile. So the default is loud.
        self.assertTrue(issubclass(ReorganisationDetected, RuntimeError))
        block = {"header": {"previousHashHex": "aa"}, "hashHex": "bb"}
        self.assertTrue(BlockFollower.follows_from(block, "aa"))
        self.assertFalse(BlockFollower.follows_from(block, "cc"))
        self.assertFalse(BlockFollower.follows_from({"no": "header"}, "aa"))


class TheNodesHashIsCheckedNotTrusted(unittest.TestCase):
    """``hashHex`` is a field the node writes beside the block, so it is recomputed here.

    The follower used to link each block to the previous one by that field, so a node could hand
    over any contents at all under the right hash and the chain link held.
    """

    def test_refuses_a_block_whose_contents_are_not_what_its_hash_commits_to(self):
        blocks = fake_chain(5)
        tampered = [
            {**block, "transactions": [{"id": "not-the-sealed-one", "amountMinor": "1000000"}]}
            if height == 2 else block
            for height, block in enumerate(blocks)
        ]
        with chain_node(tampered) as node:
            with self.assertRaises(BlockHashMismatch) as caught:
                list(BlockFollower(Client(node.endpoint)).blocks())
        self.assertEqual(caught.exception.height, 2)
        self.assertEqual(caught.exception.claimed_hash_hex, blocks[2]["hashHex"])
        self.assertNotEqual(caught.exception.computed_hash_hex, blocks[2]["hashHex"])

    def test_does_not_move_the_cursor_past_a_run_it_refused(self):
        blocks = fake_chain(4)
        lying = [{**b, "hashHex": "ab" * 32} if i == 1 else b for i, b in enumerate(blocks)]
        with chain_node(lying) as node:
            follower = BlockFollower(Client(node.endpoint))
            with self.assertRaises(BlockHashMismatch):
                follower.poll()
        self.assertEqual(follower.next_height, 0)

    def test_links_on_the_recomputed_hash_so_a_re_hashed_block_still_breaks_the_chain(self):
        # A node that tampers with block 2 AND writes the matching hashHex passes the per-block
        # check; it cannot also make block 3 name that hash as its parent, and the link sees it.
        blocks = fake_chain(5)
        rewritten = {**blocks[2], "header": {**blocks[2]["header"], "producer": "someone-else"}}
        rewritten["hashHex"] = compute_block_hash(rewritten)
        with chain_node(blocks[:2] + [rewritten] + blocks[3:]) as node:
            with self.assertRaises(ReorganisationDetected) as caught:
                list(BlockFollower(Client(node.endpoint)).blocks())
        self.assertEqual(caught.exception.height, 3)

    def test_reproduces_the_hash_of_a_block_exactly_as_the_chain_computes_it(self):
        # Pinned against `src/core/blockchain.ts` `computeBlockHash`: sha256 of the canonical
        # `{header, txs, allocations, registrations}`, absent record arrays as empty ones. The
        # same bytes as the JavaScript client's test of the same name.
        block = {
            "header": {"height": "7", "previousHashHex": "00" * 32, "producedAtMs": 1},
            "transactions": [{"id": "a", "amountMinor": "18446744073709551617"}],
            "hashHex": "ignored",
        }
        expected = sha256_hex(
            (
                '{"allocations":[],"header":{"height":"7","previousHashHex":"' + "00" * 32
                + '","producedAtMs":1},"registrations":[],"txs":[{"amountMinor":"18446744073709551617","id":"a"}]}'
            ).encode("utf-8")
        )
        self.assertEqual(compute_block_hash(block), expected)


def answering_block_range(answer) -> StubNode:
    """A stub whose ``blockRange`` answers ``answer(request)`` whatever was asked."""
    return StubNode(result_for({**CAPTURED, "blockRange": answer}))


class TheCursorMovesOnlyPastWhatWasConsumed(unittest.TestCase):
    """Found by an independent review: the cursor moved past a whole run before any was delivered.

    ``poll`` added the run's length to ``next_height`` and ``blocks`` then yielded the run one block
    at a time, so a consumer that raised, broke or was closed at block 1 of 50 left a resume point 49
    blocks past what it had processed - the exact bug the module says it prevents.
    """

    def test_poll_reads_a_run_and_does_not_move_the_cursor(self):
        with chain_node(fake_chain(5)) as node:
            follower = BlockFollower(Client(node.endpoint))
            first = follower.poll()
            again = follower.poll()
        self.assertEqual(follower.next_height, 0)
        self.assertEqual([b["hashHex"] for b in first], [b["hashHex"] for b in again])

    def test_a_consumer_that_raises_resumes_at_the_block_it_failed_on(self):
        blocks = fake_chain(5)
        with chain_node(blocks) as node:
            follower = BlockFollower(Client(node.endpoint))
            handled = []
            with self.assertRaises(KeyError):
                for block in follower.blocks():
                    if block["header"]["height"] == "2":
                        raise KeyError("the handler failed on block 2")
                    handled.append(int(block["header"]["height"]))
            self.assertEqual(handled, [0, 1])
            self.assertEqual(follower.next_height, 2)
            rest = [int(b["header"]["height"]) for b in follower.blocks()]
        self.assertEqual(rest, [2, 3, 4])

    def test_a_closed_generator_skips_nothing(self):
        # The reviewer's reproduction: one block of three consumed, then the generator closed.
        with chain_node(fake_chain(3)) as node:
            follower = BlockFollower(Client(node.endpoint))
            walk = follower.blocks()
            next(walk)
            walk.close()
        # Block 0 was handed over and the consumer never asked for the next, so whether it was
        # handled is not known here: it is delivered again rather than skipped.
        self.assertEqual(follower.next_height, 0)

    def test_a_block_counts_as_consumed_when_the_next_is_asked_for(self):
        with chain_node(fake_chain(4)) as node:
            follower = BlockFollower(Client(node.endpoint))
            walk = follower.blocks()
            next(walk)
            next(walk)
            self.assertEqual(follower.next_height, 1)
            walk.close()

    def test_advance_commits_a_block_by_hand_and_once(self):
        blocks = fake_chain(3)
        with chain_node(blocks) as node:
            follower = BlockFollower(Client(node.endpoint))
            for block in follower.blocks():
                follower.advance(block)
                if block["header"]["height"] == "1":
                    break
        self.assertEqual(follower.next_height, 2)
        self.assertEqual(follower.last_hash_hex, blocks[1]["hashHex"])

    def test_advance_refuses_a_block_that_is_not_the_next_one(self):
        blocks = fake_chain(3)
        follower = BlockFollower(Client("http://127.0.0.1:1"))
        with self.assertRaises(BlockOutOfSequence):
            follower.advance(blocks[1])
        self.assertEqual(follower.next_height, 0)


class TheNodesRunIsCheckedNotTrusted(unittest.TestCase):
    """Found by an independent review: ``poll`` checked each block's hash and nothing else.

    A node could answer valid blocks from the wrong heights, or blocks that do not link, and the
    cursor moved by their count regardless. The anchor was also reset on every call to ``blocks``,
    so a reorganisation while an indexer was stopped was never seen.
    """

    def test_refuses_blocks_from_heights_it_did_not_ask_for(self):
        blocks = fake_chain(8)
        with answering_block_range(lambda request: {"blocks": blocks[3:6], "nextHeight": "6"}) as node:
            follower = BlockFollower(Client(node.endpoint))
            with self.assertRaises(BlockOutOfSequence) as caught:
                follower.poll()
        self.assertEqual(caught.exception.expected_height, 0)
        self.assertEqual(caught.exception.height, 3)
        self.assertEqual(follower.next_height, 0)

    def test_refuses_a_run_whose_blocks_do_not_link(self):
        blocks = fake_chain(4)
        other = fake_chain(4, fork_at=0)
        unlinked = [blocks[0], other[1], blocks[2], blocks[3]]
        with answering_block_range(lambda request: {"blocks": unlinked, "nextHeight": None}) as node:
            follower = BlockFollower(Client(node.endpoint))
            with self.assertRaises(ReorganisationDetected) as caught:
                follower.poll()
        self.assertEqual(caught.exception.height, 1)
        self.assertEqual(follower.next_height, 0)

    def test_refuses_more_blocks_than_it_asked_for(self):
        blocks = fake_chain(8)
        with answering_block_range(lambda request: {"blocks": blocks, "nextHeight": None}) as node:
            follower = BlockFollower(Client(node.endpoint), batch=5)
            with self.assertRaises(RpcError) as caught:
                follower.poll()
        self.assertIn("8 blocks", str(caught.exception))
        self.assertEqual(follower.next_height, 0)

    def test_says_what_arrived_when_the_answer_is_not_a_run(self):
        for answer in ("not a run", ["a", "list"], 7, {"blocks": "x"}, {"blocks": [1, 2]}):
            with self.subTest(answer=answer):
                with answering_block_range(lambda request, a=answer: a) as node:
                    follower = BlockFollower(Client(node.endpoint))
                    with self.assertRaises(RpcError) as caught:
                        follower.poll()
                self.assertNotIsInstance(caught.exception, AttributeError)
                self.assertIn("blockRange", str(caught.exception))
                self.assertEqual(follower.next_height, 0)

    def test_checks_the_link_across_calls_to_blocks(self):
        # A walk to the head, then the chain reorganises while the indexer waits, then a second
        # walk. The second walk's first block must still link to the first walk's last.
        first_history = fake_chain(3)
        served = list(first_history)
        with chain_node(served) as node:
            follower = BlockFollower(Client(node.endpoint))
            self.assertEqual(len(list(follower.blocks())), 3)
            served[:] = fake_chain(5, fork_at=1)
            with self.assertRaises(ReorganisationDetected) as caught:
                list(follower.blocks())
        self.assertEqual(caught.exception.height, 3)
        self.assertEqual(caught.exception.expected_parent_hash_hex, first_history[2]["hashHex"])
        self.assertEqual(follower.next_height, 3)

    def test_a_resumed_follower_checks_the_anchor_it_was_given(self):
        first_history = fake_chain(3)
        with chain_node(fake_chain(5, fork_at=1)) as node:
            follower = BlockFollower(
                Client(node.endpoint), from_height=3, last_hash_hex=first_history[2]["hashHex"]
            )
            with self.assertRaises(ReorganisationDetected):
                follower.poll()
        self.assertEqual(follower.next_height, 3)

    def test_a_follower_with_no_anchor_takes_the_first_block_on_trust_and_says_so(self):
        with chain_node(fake_chain(5)) as node:
            follower = BlockFollower(Client(node.endpoint), from_height=3)
            self.assertIsNone(follower.last_hash_hex)
            self.assertEqual(len(list(follower.blocks())), 2)


class AgainstANodeThatCannotBeFollowed(unittest.TestCase):
    def test_says_which_verb_is_missing_rather_than_reporting_an_empty_chain(self):
        # The live case, 2026-09-17: the node at 127.0.0.1:51581 publishes 53 verbs and has none
        # of the four block reads, because it was started before they landed. An indexer built on
        # them gets -32601 at the first poll, and the useful error names the verb and the node's
        # own list rather than leaving a developer to guess whether the chain is empty.
        with StubNode(result_for(CAPTURED)) as node:
            follower = BlockFollower(Client(node.endpoint))
            with self.assertRaises(MethodNotFound) as caught:
                follower.poll()
        self.assertEqual(caught.exception.method, "blockRange")
        self.assertIn("cannot be followed", caught.exception.message)
        self.assertIn("genesis", caught.exception.message)
        # The cursor did not move, so a caller that upgrades the node and retries loses nothing.
        self.assertEqual(follower.next_height, 0)


if __name__ == "__main__":
    unittest.main()
