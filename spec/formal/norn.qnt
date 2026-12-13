// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

// Norn fork choice: the strict total order every node ranks competing branches by.
//
// Modelled from the code, not from the docs:
//   compareBranches        consensus/urd.ts:526-549   (the order: slots filled, length, first slot,
//                                                       leader-over-standby, head hash)
//   slotsFilled            consensus/urd.ts:587-589   (DISTINCT slots, not blocks)
//   firstSlotOf            consensus/urd.ts:598-601   (empty suffix answers +infinity)
//   standbyOpenedDelta     consensus/urd.ts:568-579   (only when options.standbySeal is supplied)
//   minimumChainDensity    consensus/urd.ts:609-673   (the RETIRED step 1, kept as `retiredCompare`)
//   densityOf              consensus/urd.ts:773-779   (rounded onto a 1/DENSITY_SCALE grid, capped at 1)
//   the retired order      consensus/urd.ts:458-459   ("density, then suffix length, then head-hash bytes")
//   why it was retired     consensus/urd.ts:491-512   (one stale block ranked above the live chain)
//   SkuldResolver.strictlyBetter src/core/skuld.ts:1660-1666 (adopt only on compareBranches < 0)
//
// Abstraction. compareBranches reads four things off a suffix: the set of distinct slots, the
// number of blocks, the slot of the first block, whether the first block was a standby seal, and
// the head hash. A branch here is exactly those. The first block's slot is the minimum slot,
// because a block stamped before its parent is refused (src/core/blockchain.ts:1574-1575), so
// stamps, and therefore slots, never decrease along a branch. A branch holds at least one block
// per distinct slot (len >= |slots|), and an empty suffix has no slots and length 0. The head hash
// is an integer compared by value, standing for compareBytes over the hex hash; two branches with
// the same head hash are the same branch.
module norn {
  // Scaled instance bounds (see spec/formal/README.md for the scaling).
  const MAX_SLOT: int      // slots are 0..MAX_SLOT after the fork point
  const MAX_LEN: int       // longest suffix considered
  const WINDOW: int        // windowSlots of the retired comparator (10 on the chain, blockchain.ts:5418)
  const DENSITY_SCALE: int // forkchoice.densityScale (1,000,000 on the chain)
  const STANDBY_IN_FORCE: bool // whether options.standbySeal is supplied (rule version 5 heights)

  type Branch = { slots: Set[int], len: int, standby: bool, head: int }

  pure val INF = 1000000000

  pure def minOf(s: Set[int]): int = s.fold(INF, (acc, x) => if (x < acc) x else acc)
  pure def maxOf(s: Set[int]): int = s.fold(-1, (acc, x) => if (x > acc) x else acc)
  pure def sign(x: int): int = if (x > 0) 1 else if (x < 0) -1 else 0

  // ---- the order in force (consensus/urd.ts:526-549) ----------------------------------------

  pure def slotsFilled(b: Branch): int = b.slots.size()

  pure def firstSlot(b: Branch): int = if (b.len == 0) INF else minOf(b.slots)

  pure def standbyDelta(l: Branch, r: Branch, standbyInForce: bool): int =
    if (not(standbyInForce) or l.len == 0 or r.len == 0 or l.standby == r.standby) 0
    else if (l.standby) 1 else -1

  // Negative means `l` is preferred, exactly as compareBranches returns.
  pure def compareWith(l: Branch, r: Branch, standbyInForce: bool): int = {
    val coverage = slotsFilled(r) - slotsFilled(l)
    val lengthDelta = r.len - l.len
    val ls = firstSlot(l)
    val rs = firstSlot(r)
    val slot = if (ls == rs) 0 else ls - rs
    val standby = standbyDelta(l, r, standbyInForce)
    if (coverage != 0) coverage
    else if (lengthDelta != 0) lengthDelta
    else if (slot != 0) slot
    else if (standby != 0) standby
    else l.head - r.head
  }

  pure def compare(l: Branch, r: Branch): int = compareWith(l, r, STANDBY_IN_FORCE)

  // ---- the retired order (consensus/urd.ts:491-512, 609-673, 773-779) -------------------------

  // densityOf: Math.round(count * SCALE / den) capped at SCALE. Math.round rounds .5 upward, which
  // for non-negative values is floor(x + 1/2).
  pure def densityOf(count: int, den: int): int =
    if (den <= 0) 0 else {
      val scaled = (2 * count * DENSITY_SCALE + den) / (2 * den)
      if (scaled > DENSITY_SCALE) DENSITY_SCALE else scaled
    }

  pure def minimumChainDensity(b: Branch): int =
    if (b.len == 0) 0 else {
      val first = minOf(b.slots)
      val last = maxOf(b.slots)
      if (last - first < WINDOW) {
        // Not a full window yet: owed = max(windowSlots, blockCount, span + 1).
        val owed0 = if (WINDOW > b.len) WINDOW else b.len
        val owed = if (owed0 > last - first + 1) owed0 else last - first + 1
        densityOf(b.slots.size(), owed)
      } else {
        // Windowed pass over distinct slots. The MAX_DENSITY_SLOT_SPAN (100,000) branch is never
        // reachable at these bounds.
        Slots.filter(start => start >= first and start <= last - WINDOW + 1).fold(INF, (acc, start) => {
          val count = b.slots.filter(s => s >= start and s < start + WINDOW).size()
          val d = densityOf(count, WINDOW)
          if (d < acc) d else acc
        })
      }
    }

  // The order before 2026-10-11 (consensus/urd.ts:458-459): density, then suffix length, then head hash.
  pure def retiredCompare(l: Branch, r: Branch): int = {
    val density = minimumChainDensity(r) - minimumChainDensity(l)
    val lengthDelta = r.len - l.len
    if (density != 0) density else if (lengthDelta != 0) lengthDelta else l.head - r.head
  }

  // ---- the finite universe of branches ------------------------------------------------------

  pure val Slots = 0.to(MAX_SLOT)

  var left: Branch
  var mid: Branch
  var right: Branch

  // A well-formed branch by construction: at most MAX_LEN blocks, at least one per distinct slot,
  // no standby flag on an empty suffix.
  pure val SlotSets = Slots.powerset().filter(s => s.size() <= MAX_LEN)

  pure def branchOf(slots: Set[int], extra: int, standby: bool, headHash: int): Branch = {
    val n = slots.size() + extra
    val len = if (slots == Set()) 0 else if (n > MAX_LEN) MAX_LEN else n
    { slots: slots, len: len, standby: standby and len > 0, head: headHash }
  }

  // The three head hashes are distinct (any order of them); `alias` makes two of the three
  // variables the SAME branch, so the tie and self-comparison cases are explored as well.
  pure val Orders = Set((0, 1, 2), (0, 2, 1), (1, 0, 2), (1, 2, 0), (2, 0, 1), (2, 1, 0))

  action pick = {
    nondet ls = SlotSets.oneOf()
    nondet ms = SlotSets.oneOf()
    nondet rs = SlotSets.oneOf()
    nondet le = 0.to(MAX_LEN).oneOf()
    nondet me = 0.to(MAX_LEN).oneOf()
    nondet re = 0.to(MAX_LEN).oneOf()
    nondet lb = Set(true, false).oneOf()
    nondet mb = Set(true, false).oneOf()
    nondet rb = Set(true, false).oneOf()
    nondet order = Orders.oneOf()
    nondet alias = 0.to(3).oneOf()
    val l = branchOf(ls, le, lb, order._1)
    val m0 = branchOf(ms, me, mb, order._2)
    val r0 = branchOf(rs, re, rb, order._3)
    val m = if (alias == 1) l else m0
    val r = if (alias == 2) l else if (alias == 3) m else r0
    all { left' = l, mid' = m, right' = r }
  }

  action init = pick
  action step = pick

  // ---- invariants ---------------------------------------------------------------------------

  // Fork choice never prefers a branch with fewer slots filled (step 1 is the coverage count).
  val NeverPrefersFewerSlots =
    compare(left, right) < 0 implies slotsFilled(left) >= slotsFilled(right)

  // Strict: only a branch compared with itself is a tie (skuld.ts:1660-1666 relies on this).
  val Strict = (compare(left, right) == 0) iff (left == right)

  // Antisymmetric: every node ranks the pair the same way whichever side it holds.
  val Antisymmetric = sign(compare(left, right)) == -sign(compare(right, left))

  // Transitive: a node holding three branches reaches the same winner in any offer order.
  val Transitive =
    (compare(left, mid) < 0 and compare(mid, right) < 0) implies compare(left, right) < 0

  // A branch that adds nothing never beats one that filled a slot.
  val EmptyNeverWins = (left.len == 0 and right.len > 0) implies compare(left, right) > 0

  val ForkChoiceSafety = and {
    NeverPrefersFewerSlots, Strict, Antisymmetric, Transitive, EmptyNeverWins,
  }

  // The RETIRED comparator against the same property. Expected to be VIOLATED: this is the
  // 2026-10-11 defect, a one-block stale branch ranked above the live chain (urd.ts:491-512).
  val RetiredNeverPrefersFewerSlots =
    retiredCompare(left, right) < 0 implies slotsFilled(left) >= slotsFilled(right)

  // ---- scripted witness (quint test) --------------------------------------------------------

  // The production shape of the 2026-10-11 defect (urd.ts:491-512), scaled to WINDOW = 3: the live
  // branch filled slots 0, 1 and 5 and was idle for a whole window (2, 3, 4), so its windowed
  // minimum density is 0; a single stale block in slot 2 spans no window and scores 1/3. The
  // retired order ranks the one stale block first; the order in force ranks the live chain first.
  run retiredStaleBlockWitness = {
    val live = { slots: Set(0, 1, 5), len: 3, standby: false, head: 0 }
    val stale = { slots: Set(2), len: 1, standby: false, head: 1 }
    pick.then(all {
      assert(minimumChainDensity(live) == 0),
      assert(retiredCompare(stale, live) < 0),
      assert(compare(live, stale) < 0),
      left' = left, mid' = mid, right' = right,
    })
  }
}

// The instance checked by `npm run formal:check`. windowSlots is scaled from 10 to 3 so that an
// idle window fits inside MAX_SLOT; everything else in the order is scale-free.
module nornChecked {
  import norn(
    MAX_SLOT = 5,
    MAX_LEN = 4,
    WINDOW = 3,
    DENSITY_SCALE = 1000000,
    STANDBY_IN_FORCE = true,
  ).*
}

module nornNoStandby {
  import norn(
    MAX_SLOT = 5,
    MAX_LEN = 4,
    WINDOW = 3,
    DENSITY_SCALE = 1000000,
    STANDBY_IN_FORCE = false,
  ).*
}
