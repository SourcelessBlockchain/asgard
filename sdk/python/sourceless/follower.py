# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""A block follower: the loop every indexer, explorer and accounting job writes first.

**Why this is in the SDK and not left to each caller.** Following a chain is four lines of
arithmetic and about six ways to get it wrong, and every one of the six is a data-loss bug rather
than a crash:

* asking for the next block before it exists and treating ``null`` as an error, so the follower
  stops at the head instead of waiting there;
* computing the next height locally instead of reading ``nextHeight``, which is wrong at exactly
  one boundary - the head - and therefore looks correct for the whole of a backfill;
* asking for more than the node's bound and assuming it answered with all of it, so every
  fifty-first block is skipped silently;
* re-processing a run after a disconnect because the resume point was the height ASKED for rather
  than the height reached;
* following by hash and never noticing a reorganisation, or following by height and never
  noticing one either;
* treating the whole run as delivered when the handler raised halfway through it.

The class below is the small, boring answer to all six, and the reorganisation question is
answered honestly rather than quietly: see :meth:`BlockFollower.poll`.

**The sixth was not answered until 2026-12-01.** An independent review found ``poll`` adding the
run's length to the cursor before :meth:`BlockFollower.blocks` had yielded a block of it, so a
consumer that raised, broke or closed the generator at block 1 of 50 left a resume point 49 blocks
past what it had processed. The cursor now moves one block at a time, after the consumer asks for
the next one (:meth:`BlockFollower.advance`), and ``poll`` does not move it at all. The same review
found ``poll`` taking the node's word for heights and links and the anchor reset on every call to
``blocks``; each block is now held to the height asked for and to its parent, across calls.

WHAT IT DOES NOT TAKE FROM THE NODE
-----------------------------------
A block's ``hashHex``. It is a field the node writes beside the block, and linking blocks by it
meant a node could hand over any contents at all under the right hash. Every block's hash is
recomputed here with :func:`sourceless.crypto.compute_block_hash`; a block whose ``hashHex`` is
not the hash of what arrived is refused with :class:`BlockHashMismatch`, and the parent link is
checked against the RECOMPUTED hash. What this still does not do is check the producer's
signature or that the producer was seated: a node willing to forge a whole consistent chain is
a different attack, and the answer to it is asking more than one node.

WHAT IT NEEDS FROM THE NODE
---------------------------
``blockRange`` and ``blockByHeight``, which are two of the four block reads added to the chain in
September 2026. A node started before they landed answers ``-32601``, and a follower built on them
against such a node fails at the first poll - so :meth:`BlockFollower.poll` says which verb is
missing rather than reporting the chain as empty.
"""

from __future__ import annotations

import json
import re
import time
from typing import Any, Callable, Iterable, Iterator, Mapping

from .client import MAX_BLOCK_RANGE, Client, MethodNotFound, RpcError
from .crypto import compute_block_hash

_HASH_HEX = re.compile(r"[0-9a-f]{64}")
_DECIMAL = re.compile(r"[0-9]+")


def _height_of(block: Any) -> int | None:
    """A block's header height as an integer, or None when it has none this follower can read."""
    header = block.get("header") if isinstance(block, Mapping) else None
    height = header.get("height") if isinstance(header, Mapping) else None
    if isinstance(height, int) and not isinstance(height, bool):
        return height
    if isinstance(height, str) and _DECIMAL.fullmatch(height):
        return int(height)
    return None


class BlockFollower:
    """Walks a chain forwards from a height, in bounded runs, exactly once per block.

        >>> follower = BlockFollower(Client("http://127.0.0.1:51581"))
        >>> for block in follower.blocks():           # doctest: +SKIP
        ...     print(block["header"]["height"], len(block["transactions"]))

    ``next_height`` and ``last_hash_hex`` are the follower's whole state, and they are deliberately
    plain values a caller can read, store and hand back: an indexer that crashes must resume from
    what it COMMITTED, not from what this object happened to hold, and that is only possible if the
    cursor is theirs. ``last_hash_hex`` is the hash of block ``next_height - 1`` as computed here,
    and the next block must name it as its parent; ``None`` takes the first block on trust. A caller
    who moves ``next_height`` by hand sets ``last_hash_hex`` with it, to the hash of the block below
    or to ``None`` - a stale anchor is refused as a reorganisation, loudly, rather than ignored.
    """

    def __init__(
        self,
        client: Client,
        *,
        from_height: int = 0,
        last_hash_hex: str | None = None,
        batch: int = MAX_BLOCK_RANGE,
        poll_seconds: float = 1.0,
    ):
        if not isinstance(from_height, int) or isinstance(from_height, bool) or from_height < 0:
            raise ValueError("a follower starts at a height, and zero is the genesis block")
        if last_hash_hex is not None and not (
            isinstance(last_hash_hex, str) and _HASH_HEX.fullmatch(last_hash_hex)
        ):
            raise ValueError("last_hash_hex is the 64-hex hash of the block below from_height, or None")
        if not isinstance(batch, int) or isinstance(batch, bool) or batch < 1:
            raise ValueError("a batch is at least one block")
        self.client = client
        self.next_height = from_height
        self.last_hash_hex = last_hash_hex
        # Clamped here rather than discovered by being clipped. The node caps a range at
        # MAX_BLOCK_RANGE whatever a caller asks for, and a follower that asked for 500 and
        # assumed it received 500 would skip every block after the fiftieth of each run.
        self.batch = min(batch, MAX_BLOCK_RANGE)
        self.poll_seconds = poll_seconds

    # -- one turn ----------------------------------------------------------

    def poll(self) -> list:
        """One bounded run of blocks from the cursor, every one checked. The cursor does NOT move.

        Returns ``[]`` at the head, which is not an error and is the ordinary answer most of the
        time. Each block is held to three things before the run is returned: its hash is what its
        contents hash to (:class:`BlockHashMismatch`), its height is the one asked for
        (:class:`BlockOutOfSequence`), and it names the block below it as its parent - the anchor
        ``last_hash_hex`` for the first one (:class:`ReorganisationDetected`). A run longer than
        was asked for, or an answer that is not a run at all, is an :class:`RpcError`. Any of them
        refuses the whole run, so a refused run is asked for again rather than half-consumed.

        **The cursor moves only through** :meth:`advance`, one block at a time, after the block has
        been handled. ``poll`` used to move it past the whole run on return, which made a run the
        unit of delivery while the consumer handled blocks one at a time.

        **Reorganisations are seen only at the parent link.** It follows by height, so a chain that
        reorganised below the cursor answers the heights with different blocks and nothing in
        ``blockRange`` says so; the link to ``last_hash_hex`` is what catches it. Two of the chain's
        own parameters are the honest context: ``requiredConfirmations`` is 12, so a caller writing
        to a ledger should trail the head by at least that.
        """
        run, refusal = self._read_run()
        if refusal is not None:
            raise refusal
        return [block for block, _, _ in run]

    def advance(self, block: Mapping[str, Any]) -> None:
        """Commits ONE block: the cursor moves past it and its hash becomes the anchor.

        The block must be the next one - at ``next_height``, linked to ``last_hash_hex`` - or it is
        refused and the cursor stays. Committing the block just committed again is a no-op, so a
        consumer of :meth:`blocks` may call this before it breaks out of the loop.
        """
        computed = self.verified_hash(block)
        height = _height_of(block)
        if height is not None and height + 1 == self.next_height and computed == self.last_hash_hex:
            return
        self._check(block, self.next_height, self.last_hash_hex)
        self.next_height += 1
        self.last_hash_hex = computed

    def _read_run(self) -> tuple[list, Exception | None]:
        """The checked prefix of the next run as ``(block, height, hash)``, and the refusal that ended it."""
        answer = self._ask()
        accepted: list = []
        parent = self.last_hash_hex
        for offset, block in enumerate(self._blocks_of(answer)):
            try:
                computed = self._check(block, self.next_height + offset, parent)
            except (BlockHashMismatch, BlockOutOfSequence, ReorganisationDetected) as refusal:
                return accepted, refusal
            accepted.append((block, self.next_height + offset, computed))
            parent = computed
        return accepted, None

    def _ask(self) -> Any:
        try:
            return self.client.block_range(self.next_height, self.batch)
        except MethodNotFound as error:
            raise MethodNotFound(
                error.method,
                f"this node does not answer '{error.method}', so it cannot be followed. The four "
                "block reads (blockByHeight, blockByHash, blockRange, transactionProof) were "
                "added to the chain in September 2026; a node started before that has no way to "
                "serve an indexer, and reading the head height in a loop is not a substitute "
                "because it cannot give you the block. The node published: "
                + (", ".join(error.available) if error.available else "nothing"),
                error.data,
            ) from error

    def _blocks_of(self, answer: Any) -> list:
        """The ``blocks`` of a ``blockRange`` answer, or an :class:`RpcError` saying what came instead."""
        blocks = answer.get("blocks") if isinstance(answer, Mapping) else None
        if not isinstance(blocks, list) or not all(isinstance(block, Mapping) for block in blocks):
            shown = json.dumps(answer, default=repr)[:200]
            raise RpcError(
                -1,
                f"the node answered blockRange from {self.next_height} with something that is not a "
                f"run of blocks: {shown}. Nothing was accepted and the cursor did not move",
            )
        if len(blocks) > self.batch:
            raise RpcError(
                -1,
                f"the node answered blockRange from {self.next_height} with {len(blocks)} blocks to a "
                f"request for at most {self.batch}. Nothing was accepted and the cursor did not move",
            )
        return blocks

    def _check(self, block: Any, expected_height: int, parent_hash_hex: str | None) -> str:
        """One block held to its hash, its height and its parent. Returns the hash computed here."""
        computed = self.verified_hash(block)
        height = _height_of(block)
        if height != expected_height:
            raise BlockOutOfSequence(expected_height, height, block)
        if parent_hash_hex is not None and not self.follows_from(block, parent_hash_hex):
            raise ReorganisationDetected(height, parent_hash_hex, block)
        return computed

    @staticmethod
    def verified_hash(block: Any) -> str:
        """The block's hash as computed here, or :class:`BlockHashMismatch` if ``hashHex`` differs."""
        computed = compute_block_hash(block if isinstance(block, dict) else {})
        claimed = block.get("hashHex") if isinstance(block, dict) else None
        if claimed != computed:
            height = _height_of(block)
            raise BlockHashMismatch(-1 if height is None else height, claimed, computed)
        return computed

    def caught_up(self) -> bool:
        """Whether the cursor has reached the head. One read, and it costs the node nothing."""
        return self.next_height > self.client.height()

    # -- the loop ----------------------------------------------------------

    def blocks(self, *, follow: bool = False, on_reorg: Callable[[int, dict], None] | None = None) -> Iterator[dict]:
        """Every block from the cursor, one at a time, in order.

        ``follow=False`` stops at the head, which is what a backfill wants. ``follow=True`` waits
        there and keeps going, which is what an indexer wants; it never returns on its own.

        **A block is committed when the consumer asks for the next one**, never before: the cursor
        moves past a block only after the loop body that handled it has finished. A consumer that
        raises, breaks or closes the generator leaves the cursor ON the block it was handed, so a
        resume delivers that block again rather than skipping it - at least once, never zero
        times. Call :meth:`advance` on it before breaking to commit it.

        The chain link is checked on every block, including the first block of a later call
        against the last block of an earlier one. A block whose parent is not the block this
        follower committed below it means the history moved under it, and the default is to RAISE
        :class:`ReorganisationDetected`, because silently continuing would write a ledger from two
        different chains. ``on_reorg(height, block)`` is told instead, for a caller that has
        somewhere to rewind to, and the walk then STOPS with the cursor on that block: rewind by
        setting ``next_height`` and ``last_hash_hex`` and walk again.

        A caller that moves ``next_height`` from inside the loop has its cursor honoured: the rest
        of the run is dropped and the next run is read from where the cursor now points.
        """
        while True:
            run, refusal = self._read_run()
            moved = False
            for block, height, computed in run:
                yield block
                if (self.next_height, self.last_hash_hex) == (height + 1, computed):
                    continue  # committed by hand with `advance`
                if self.next_height != height:
                    moved = True  # the caller moved the cursor: read again from there
                    break
                self.next_height = height + 1
                self.last_hash_hex = computed
            if moved:
                continue
            if refusal is not None:
                if isinstance(refusal, ReorganisationDetected) and on_reorg is not None:
                    on_reorg(refusal.height, refusal.block)
                    return
                raise refusal
            if not run:
                if not follow:
                    return
                time.sleep(self.poll_seconds)

    @staticmethod
    def follows_from(block: Any, previous_hash_hex: str) -> bool:
        """Whether this block names that hash as its parent.

        The whole of reorganisation detection for a follower walking forwards, and it is one
        comparison. Following by height alone cannot see a reorganisation at all, because the
        heights keep answering.
        """
        header = block.get("header") if isinstance(block, dict) else None
        return isinstance(header, dict) and header.get("previousHashHex") == previous_hash_hex


class ReorganisationDetected(RuntimeError):
    """The chain moved under a follower: a block arrived whose parent is not what was processed.

    Raised rather than logged. A follower that continued would be writing one ledger from two
    different histories, and the damage is not visible at the point it happens - it is visible
    months later as a balance nobody can reconcile.
    """

    def __init__(self, height: int, expected_parent_hash_hex: str, block: dict):
        super().__init__(
            f"block {height} names parent "
            f"{block.get('header', {}).get('previousHashHex')!r}, and this follower last "
            f"processed {expected_parent_hash_hex!r}. The chain reorganised below the cursor; "
            "rewind to the last height you are sure of rather than continuing."
        )
        self.height = height
        self.expected_parent_hash_hex = expected_parent_hash_hex
        self.block = block


class BlockOutOfSequence(RuntimeError):
    """A block arrived that is not at the height it was asked for.

    A node answering ``blockRange`` from 100 with block 103, or with the same block twice, was
    taken at its word before 2026-12-01 and the cursor moved by the count, so the indexer's
    height mapping drifted from the chain without a word. ``height`` is None when the block named
    no height this follower can read.
    """

    def __init__(self, expected_height: int, height: int | None, block: Any):
        shown = "no readable height" if height is None else f"block {height}"
        super().__init__(
            f"asked for block {expected_height} and the node answered {shown}. Nothing from this "
            "run was accepted and the cursor did not move."
        )
        self.expected_height = expected_height
        self.height = height
        self.block = block


class BlockHashMismatch(RuntimeError):
    """A block arrived whose ``hashHex`` is not the hash of its own contents.

    Raised, never skipped: the node sent either a damaged block or a forged one, and a follower
    that stepped over it would leave a hole in the ledger it feeds or, worse, fill it.
    """

    def __init__(self, height: int, claimed_hash_hex: Any, computed_hash_hex: str):
        super().__init__(
            f"block {height} says its hash is {claimed_hash_hex!r}, and its contents hash to "
            f"{computed_hash_hex}. The node sent a block that is not the one it names; nothing "
            "from this run was accepted and the cursor did not move."
        )
        self.height = height
        self.claimed_hash_hex = claimed_hash_hex
        self.computed_hash_hex = computed_hash_hex


__all__: Iterable[str] = (
    "BlockFollower",
    "BlockHashMismatch",
    "BlockOutOfSequence",
    "ReorganisationDetected",
)
