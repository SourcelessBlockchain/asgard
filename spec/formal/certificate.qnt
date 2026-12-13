// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

// Rule version 6 (finality-gating): committee votes, the finality certificate, and what a
// certificate does to fork choice. Several nodes, a scaled committee, a clock of slots.
//
// Modelled from the code:
//   committee threshold      src/core/valhalla.ts:610-613   floor(2n/3) + 1 over the committee
//   committee size K = 160   src/core/domr.ts:95 (Logberg validator.finalityCommitteeSize)
//   54 = K - threshold + 1   src/core/domr.ts:215-216 (the quorum-intersection margin at K = 160)
//   what a seat signs        consensus/poe.ts:354-361  valkyriePayload: block hash, node id, context,
//                                                       attestedAtMs. NO height, NO vote type.
//   when a seat signs        src/network/starw-node.ts:1304-1346 attestAccepted/attest: on every block
//                            ACCEPTED (gossip or sync) or produced (:1362-1371), deduplicated by block
//                            HASH only (:1323), never by height
//   what it refuses to sign  src/core/blockchain.ts:11331-11342, :11400-11465 (not on this chain,
//                            stale, unseated, key not admitted) - nothing about an earlier signature
//   certificate builder      src/core/blockchain.ts:12136-12169 buildFinalityCertificate: the highest
//                            height in (certifiedFloor, newHeight-1] whose block on THIS producer's
//                            chain holds a committee quorum of attestations
//   certificate check        src/core/blockchain.ts:12357-12416 (names a block on the carrier's chain,
//                            quorum re-counted) - no check against any other certificate
//   certified floor          src/core/blockchain.ts:12426-12436 noteCertifiedBlock (production :8560,
//                            acceptance :9534), and :10524-10539 where a reorg keeps max(own, trial)
//                            since the F2 fix (the trial's floor whole before it); the trial is a fresh
//                            core replaying the rebuilt chain (:10387-10462)
//   reorg refusal under v6   src/core/blockchain.ts:10892-10898 irreversibleHeight() = certifiedFloor,
//                            read by Skuld at src/core/skuld.ts:1210 and :1241-1262
//   fork choice              consensus/urd.ts:526-549 compareBranches (norn.qnt), adopted only when
//                            strictly better (src/core/skuld.ts:1278-1297)
//   Tyr leader               src/core/tyr.ts:356-366 leaderForSlot = slot mod roster size
//
// The plan's proposed lock rule (upgrade item 9) is NOT in the code. It is modelled as two variants:
//   LOCK = 1  the rule as the plan states it: a seat that cast a final vote at height h for B casts
//             no final vote for any B' != B at h.
//   LOCK = 2  a prefix lock: every final vote a seat casts is on one chain with every final vote it
//             cast before (it never votes for a block that does not extend, or is not an ancestor
//             of, what it voted for).
//   LOCK = 0  the code as written: no lock.
//
// Abstractions, each in the direction that keeps a counterexample real:
//   - Every committee member is also a producer; the leader of slot s is s mod N.
//   - An attestation, once signed, is visible to every producer at once. A real producer may hold
//     fewer, so the builder may certify ANY certifiable height in its window, or none - that covers
//     every subset of signatures a producer could hold. A counterexample here never needs a
//     producer to hold a signature it could not have been sent.
//   - An honest seat signs a block only when it accepts it onto its chain or seals it, as attest()
//     runs right after acceptance (starw-node.ts:2913) and production (:1362-1371). Whether that
//     signature happens is nondeterministic: freshness and the hash dedup only ever remove one.
//   - A node adopts the BEST permitted leaf among the blocks it holds, by compareBranches, exactly
//     as Skuld ranks candidate branches; it refuses a branch forking below its certified floor.
//   - Byzantine members (BYZ) sign anything at any time. They do not produce.
//   - The attestation window (block.attestationWindowBlocks = 8) is never binding at these heights.
module certificate {
  import norn(MAX_SLOT = 0, MAX_LEN = 0, WINDOW = 1, DENSITY_SCALE = 1, STANDBY_IN_FORCE = false) as Norn from "./norn"

  const N: int              // committee size (scaled from 160)
  const BYZ: Set[int]       // Byzantine committee members
  const LOCK: int           // 0 = v6 as written, 1 = plan's height lock, 2 = prefix lock
  const MAX_BLOCKS: int     // bound on blocks ever produced (genesis excluded)
  const MAX_SLOT: int       // bound on the clock
  // true = the code before the F2 fix: a reorg took the trial's certified floor whole. No instance
  // uses it any more; the F2 counterexample is checked in skuld.qnt (skuldRetiredTrialFloor), where
  // simulation and Apalache both find it. Here simulation did not (seed 0x5eed4, 2,000 x 16).
  // false = the code today: max(own, trial), a ratchet a reorg never lowers (blockchain.ts:10539).
  const FLOOR_FROM_TRIAL: bool

  pure val Nodes = 0.to(N - 1)
  pure val T = N * 2 / 3 + 1
  pure val Honest = Nodes.exclude(BYZ)
  pure val GENESIS = 0

  type Block = {
    height: int,
    parent: int,
    slot: int,
    producer: int,
    anc: Set[int],     // ancestors including itself
    certH: int,        // height this block's certificate names, -1 for none
    certB: int,        // block id the certificate names, -1 for none
  }

  var blocks: int -> Block
  var slot: int
  var known: int -> Set[int]
  var tip: int -> int                 // node -> its head block
  var cfloor: int -> int
  var votes: int -> Set[int]          // member -> blocks it signed for
  var lastProduced: int -> int        // honest one-block-per-slot
  var everFinal: int -> Set[int]      // node -> blocks it ever held at or below its certified floor
  var gst: bool                       // partial synchrony: after GST, rounds are synchronous
  var roundsAfterGst: int
  var certsAtGst: int

  // ---- helpers ------------------------------------------------------------------------------

  pure def maxOf(s: Set[int]): int = s.fold(-1, (a, x) => if (x > a) x else a)

  def blk(b: int): Block = blocks.get(b)
  def ids: Set[int] = blocks.keys()
  def heightOf(b: int): int = blk(b).height

  // The block at height h on the chain ending at b (empty when h is above b).
  def atHeight(b: int, h: int): Set[int] = blk(b).anc.filter(x => heightOf(x) == h)

  def forkHeight(a: int, b: int): int = maxOf(blk(a).anc.intersect(blk(b).anc).map(x => heightOf(x)))

  // The suffix of `b` after its fork point with `other`, as compareBranches sees it.
  def branchFrom(b: int, other: int): Norn::Branch = {
    val suffix = blk(b).anc.exclude(blk(other).anc)
    { slots: suffix.map(x => blk(x).slot), len: suffix.size(), standby: false, head: b }
  }

  // compareBranches(candidate, ours) < 0: the candidate is strictly better (skuld.ts:1660-1666).
  def strictlyBetter(cand: int, ours: int): bool =
    Norn::compareWith(branchFrom(cand, ours), branchFrom(ours, cand), false) < 0

  def signers(b: int): Set[int] = Nodes.filter(m => votes.get(m).contains(b))

  // Heights a producer on `tip` may certify: (floor, height(tip)] with a committee quorum on its chain.
  def certifiable(tip: int, floor: int): Set[int] =
    blk(tip).anc.filter(x => heightOf(x) > floor and x != GENESIS and signers(x).size() >= T)

  // The certified floor a fresh trial core reaches by replaying the chain ending at b.
  def trialFloor(b: int): int = maxOf(blk(b).anc.map(x => blk(x).certH))

  def floorAfter(n: int, newHead: int): int = {
    val trial = trialFloor(newHead)
    if (FLOOR_FROM_TRIAL) trial else if (trial > cfloor.get(n)) trial else cfloor.get(n)
  }

  def finalSet(newHead: int, floor: int): Set[int] = blk(newHead).anc.filter(x => heightOf(x) <= floor)

  // Whether an honest member may sign b under the lock variant in force.
  def lockAllows(m: int, b: int): bool =
    if (LOCK == 0) true
    else if (LOCK == 1) votes.get(m).forall(x => heightOf(x) != heightOf(b) or x == b)
    else votes.get(m).forall(x => blk(b).anc.contains(x) or blk(x).anc.contains(b))

  // The same rule for a block not yet in `blocks` (the producer signing what it just sealed).
  def lockAllowsNew(m: int, b: Block, id: int): bool =
    if (LOCK == 0) true
    else if (LOCK == 1) votes.get(m).forall(x => heightOf(x) != b.height)
    else votes.get(m).forall(x => b.anc.contains(x))

  // ---- actions ------------------------------------------------------------------------------

  action init = all {
    blocks' = Map(GENESIS -> { height: 0, parent: -1, slot: -1, producer: -1, anc: Set(GENESIS), certH: -1, certB: -1 }),
    slot' = 0,
    known' = Nodes.mapBy(_ => Set(GENESIS)),
    tip' = Nodes.mapBy(_ => GENESIS),
    cfloor' = Nodes.mapBy(_ => -1),
    votes' = Nodes.mapBy(_ => Set()),
    lastProduced' = Nodes.mapBy(_ => -1),
    everFinal' = Nodes.mapBy(_ => Set()),
    gst' = false,
    roundsAfterGst' = 0,
    certsAtGst' = 0,
  }

  // The leader of slot s seals on its head, carrying a certificate for `certFor` (a block on its
  // chain above its floor with a quorum) or none, and signs its own block (broadcastBlock,
  // starw-node.ts:1362-1371) when `sign` - a signature may always fail to happen.
  action produce(s: int, certFor: int, sign: bool): bool = {
    val p = s % N
    val parent = tip.get(p)
    val id = ids.size()
    val h = heightOf(parent) + 1
    val certOk = certFor == -1 or certifiable(parent, cfloor.get(p)).contains(certFor)
    val certH = if (certFor == -1) -1 else heightOf(certFor)
    val newBlock = { height: h, parent: parent, slot: s, producer: p, anc: blk(parent).anc.union(Set(id)), certH: certH, certB: certFor }
    val floor = if (certH > cfloor.get(p)) certH else cfloor.get(p)
    all {
      Honest.contains(p),
      s >= slot, s <= MAX_SLOT, s > lastProduced.get(p),
      s > blk(parent).slot,
      ids.size() <= MAX_BLOCKS,
      certOk,
      blocks' = blocks.put(id, newBlock),
      slot' = s,
      known' = known.set(p, known.get(p).union(Set(id))),
      tip' = tip.set(p, id),
      cfloor' = cfloor.set(p, floor),
      lastProduced' = lastProduced.set(p, s),
      // the new block is above any height it can certify, so only its ancestors can be final
      everFinal' = everFinal.set(p, everFinal.get(p).union(blk(parent).anc.filter(x => heightOf(x) <= floor))),
      votes' = if (sign and lockAllowsNew(p, newBlock, id)) votes.set(p, votes.get(p).union(Set(id))) else votes,
      gst' = gst, roundsAfterGst' = roundsAfterGst, certsAtGst' = certsAtGst,
    }
  }

  // Node n runs fork choice over the blocks it holds (`held`): the best permitted leaf, or its head.
  def resolveOver(n: int, held: Set[int]): int = {
    val hd = tip.get(n)
    val leafs = held.filter(x => held.forall(y => blk(y).parent != x))
    val ok = leafs.filter(x => x != hd and forkHeight(x, hd) >= cfloor.get(n) and strictlyBetter(x, hd))
    ok.fold(hd, (best, x) =>
      if (best == hd or Norn::compareWith(branchFrom(x, best), branchFrom(best, x), false) < 0) x else best)
  }

  // The floor after moving from the head to `target`. Extending the head applies the new blocks
  // through acceptBlock, which ratchets on every certificate they carry (blockchain.ts:9534); any
  // other move is a reorg and keeps max(own, trial) (blockchain.ts:10539; see FLOOR_FROM_TRIAL).
  def floorOnMove(n: int, target: int): int = {
    val hd = tip.get(n)
    if (target == hd) cfloor.get(n)
    else if (blk(target).anc.contains(hd)) {
      val carried = maxOf(blk(target).anc.exclude(blk(hd).anc).map(x => blk(x).certH))
      if (carried > cfloor.get(n)) carried else cfloor.get(n)
    }
    else floorAfter(n, target)
  }

  // Block b reaches node n (its parent already held); n runs fork choice over what it holds, then
  // signs b if b is now on its chain (attestAccepted -> attestBlock, starw-node.ts:2913 and
  // blockchain.ts:11400-11410) and `sign` - freshness or the network may always prevent it.
  action deliver(n: int, b: int, sign: bool): bool = {
    val held = known.get(n).union(Set(b))
    val target = resolveOver(n, held)
    val floor = floorOnMove(n, target)
    val signs = sign and blk(target).anc.contains(b) and not(votes.get(n).contains(b)) and lockAllows(n, b)
    all {
      Honest.contains(n),
      ids.contains(b),
      not(known.get(n).contains(b)),
      known.get(n).contains(blk(b).parent),
      known' = known.set(n, held),
      tip' = tip.set(n, target),
      cfloor' = cfloor.set(n, floor),
      everFinal' = everFinal.set(n, everFinal.get(n).union(finalSet(target, floor))),
      votes' = if (signs) votes.set(n, votes.get(n).union(Set(b))) else votes,
      blocks' = blocks, slot' = slot, lastProduced' = lastProduced,
      gst' = gst, roundsAfterGst' = roundsAfterGst, certsAtGst' = certsAtGst,
    }
  }

  // A Byzantine member signs any block.
  action byzSign(m: int, b: int): bool = all {
    BYZ.contains(m),
    ids.contains(b), b != GENESIS,
    votes' = votes.set(m, votes.get(m).union(Set(b))),
    blocks' = blocks, slot' = slot, known' = known, tip' = tip, cfloor' = cfloor,
    lastProduced' = lastProduced, everFinal' = everFinal,
    gst' = gst, roundsAfterGst' = roundsAfterGst, certsAtGst' = certsAtGst,
  }

  // ---- partial synchrony -----------------------------------------------------------------

  def certTop: int = maxOf(ids.map(b => blk(b).certH))

  action enterGst: bool = all {
    not(gst),
    gst' = true,
    certsAtGst' = certTop,
    roundsAfterGst' = 0,
    blocks' = blocks, slot' = slot, known' = known, tip' = tip, cfloor' = cfloor, votes' = votes,
    lastProduced' = lastProduced, everFinal' = everFinal,
  }

  // One synchronous round after GST, in the order the code acts: every honest node receives every
  // block, runs fork choice, and signs each newly received block that is on its chain, if it may
  // (fresh, because the round is synchronous); the producer also signs what it seals; the leader of the next
  // slot, if honest, seals on its head carrying the HIGHEST certifiable height, exactly as
  // buildFinalityCertificate scans (blockchain.ts:12143-12166). Byzantine members stay silent: the
  // liveness claim is about >= 2/3 honest, online members, so they are counted as offline.
  action syncRound: bool = {
    val everything = ids
    val newTip = Nodes.mapBy(n => if (Honest.contains(n)) resolveOver(n, everything) else tip.get(n))
    val newFloor = Nodes.mapBy(n => if (Honest.contains(n)) floorOnMove(n, newTip.get(n)) else cfloor.get(n))
    val newVotes = Nodes.mapBy(m =>
      if (Honest.contains(m))
        votes.get(m).union(everything.exclude(known.get(m))
          .filter(x => blk(newTip.get(m)).anc.contains(x) and lockAllows(m, x)))
      else votes.get(m))
    val s1 = slot + 1
    val p = s1 % N
    val parent = newTip.get(p)
    val cands = blk(parent).anc.filter(x => heightOf(x) > newFloor.get(p) and x != GENESIS and Nodes.filter(m => newVotes.get(m).contains(x)).size() >= T)
    val certFor = cands.fold(-1, (best, x) => if (best == -1 or heightOf(x) > heightOf(best)) x else best)
    val certH = if (certFor == -1) -1 else heightOf(certFor)
    val id = ids.size()
    val sealed = Honest.contains(p)
    val newBlock = { height: heightOf(parent) + 1, parent: parent, slot: s1, producer: p,
                     anc: blk(parent).anc.union(Set(id)), certH: certH, certB: certFor }
    val pFloor = if (certH > newFloor.get(p)) certH else newFloor.get(p)
    all {
      gst,
      blocks' = if (sealed) blocks.put(id, newBlock) else blocks,
      slot' = s1,
      known' = Nodes.mapBy(n =>
        if (Honest.contains(n)) (if (sealed and n == p) everything.union(Set(id)) else everything) else known.get(n)),
      tip' = if (sealed) newTip.set(p, id) else newTip,
      cfloor' = if (sealed) newFloor.set(p, pFloor) else newFloor,
      votes' = if (sealed and lockAllowsNew(p, newBlock, id)) newVotes.set(p, newVotes.get(p).union(Set(id))) else newVotes,
      lastProduced' = if (sealed) lastProduced.set(p, s1) else lastProduced,
      everFinal' = Nodes.mapBy(n => everFinal.get(n).union(
        if (Honest.contains(n)) blk(newTip.get(n)).anc.filter(x => heightOf(x) <= newFloor.get(n)) else Set())),
      gst' = gst,
      roundsAfterGst' = roundsAfterGst + 1,
      certsAtGst' = certsAtGst,
    }
  }

  // The asynchronous environment. Choices are drawn from what can actually happen next (a leader of
  // one of the next N slots, a block a node can receive, a certificate a producer could build), so
  // a random walk spends its steps on events rather than on disabled guesses.
  action asyncStep = {
    nondet s = slot.to(slot + N - 1).oneOf()
    nondet n = Honest.oneOf()
    nondet sign = Set(true, false).oneOf()
    val p = s % N
    val certs = certifiable(tip.get(p), cfloor.get(p)).union(Set(-1))
    val deliverable = ids.filter(b => not(known.get(n).contains(b)) and known.get(n).contains(blk(b).parent))
    any {
      { nondet c = certs.oneOf()
        produce(s, c, sign) },
      all { deliverable != Set(), { nondet b = deliverable.oneOf()
        deliver(n, b, sign) } },
      all { BYZ != Set(), { nondet m = BYZ.oneOf()
        nondet b = ids.exclude(Set(GENESIS)).oneOf()
        byzSign(m, b) } },
    }
  }

  action step = if (gst) syncRound else any { asyncStep, enterGst }

  // ---- invariants ---------------------------------------------------------------------------

  def certified: Set[int] = ids.filter(b => blk(b).certH >= 0)

  // No two certificates name different blocks at one height.
  val NoTwoCertsOneHeight = certified.forall(c1 => certified.forall(c2 =>
    blk(c1).certH == blk(c2).certH implies blk(c1).certB == blk(c2).certB))

  // Every two certified blocks lie on one chain (no conflicting finality at ANY heights).
  val CertsOnOneChain = certified.forall(c1 => certified.forall(c2 =>
    blk(blk(c2).certB).anc.contains(blk(c1).certB) or blk(blk(c1).certB).anc.contains(blk(c2).certB)))

  // The reorg bound across the network: no honest node ever loses a block it held as certified.
  val CertifiedNeverRewritten = Honest.forall(n => everFinal.get(n).subseteq(blk(tip.get(n)).anc))

  val Safety = and { NoTwoCertsOneHeight, CertsOnOneChain, CertifiedNeverRewritten }

  // Liveness, as a state property that a stall must violate: some block w exists that at least T
  // honest members could still sign descendants of - its chain keeps their certified prefix
  // (they would not refuse it) and their lock (if any) allows it. When this fails, no certificate
  // can ever be formed again by honest signatures, whatever the network does next. Sound for
  // FLOOR_FROM_TRIAL = false; with the trial floor a floor may later FALL and widen eligibility.
  def eligible(m: int, w: int): bool = and {
    blk(tip.get(m)).anc.filter(x => heightOf(x) <= cfloor.get(m)).subseteq(blk(w).anc),
    if (LOCK == 2) votes.get(m).subseteq(blk(w).anc) else true,
  }
  val NotStuck = ids.exists(w => Honest.filter(m => eligible(m, w)).size() >= T)

  // Liveness under partial synchrony, bounded: within 2N synchronous rounds after GST a certificate
  // above everything certified before GST is sealed.
  val LiveAfterGst = (gst and roundsAfterGst >= 2 * N) implies certTop > certsAtGst

  // ---- scripted witnesses (quint test) ------------------------------------------------------

  action stutter: bool = all {
    blocks' = blocks, slot' = slot, known' = known, tip' = tip, cfloor' = cfloor, votes' = votes,
    lastProduced' = lastProduced, everFinal' = everFinal,
    gst' = gst, roundsAfterGst' = roundsAfterGst, certsAtGst' = certsAtGst,
  }

  // Shared opening (N = 4, threshold 3, every member honest). Slot 0's leader (0) seals B1' (id 1)
  // and signs it; slot 1's leader (1), not yet holding it, seals B1 (id 2) on genesis and signs it.
  // Members 2 and 3 receive B1 and sign it: B1 holds a quorum, {1, 2, 3}.
  run opening =
    init
      .then(produce(0, -1, true))
      .then(produce(1, -1, true))
      .then(deliver(2, 2, true))
      .then(deliver(3, 2, true))

  // v6 as written. Slot 2's leader (2) certifies B1 (id 3 carries it). B1' then reaches 3 and 1,
  // which have not seen id 3: B1' opened the earlier slot, so compareBranches prefers it, the fork
  // is above their certified floor (-1), and they reorganise onto it and sign it - the signature
  // dedup is by block hash (starw-node.ts:1323) and nothing remembers the height. B1' now holds
  // {0, 3, 1}; slot 3's leader (3) certifies it. Two certificates at height 1 for two different
  // blocks, and not one member deviated from the code.
  run conflictingCertificatesWitness =
    opening
      .then(produce(2, 2, true))
      .then(deliver(3, 1, true))
      .then(deliver(1, 1, true))
      .then(produce(3, 1, true))
      .then(all {
        assert(not(NoTwoCertsOneHeight)),
        assert(not(CertsOnOneChain)),
        assert(BYZ == Set()),
        stutter,
      })

  // ... and then a permanent finality stall. Member 1 receives id 3 (B1 plus its certificate):
  // two slots beat one, the fork is above its floor, it reorganises back and its floor becomes 1
  // on B1. Member 0 receives id 4 and its floor becomes 1 on B1'. Now 1, 2 refuse every branch
  // without B1 and 0, 3 every branch without B1': no side holds 3 members, so no certificate can
  // ever be formed again, and the chain itself is split for good.
  run finalityStallWitness =
    conflictingCertificatesWitness
      .then(deliver(1, 3, true))
      .then(deliver(0, 4, true))
      .then(all {
        assert(cfloor.get(0) == 1 and cfloor.get(1) == 1 and cfloor.get(2) == 1 and cfloor.get(3) == 1),
        assert(not(NotStuck)),
        stutter,
      })

  // Sanity of the liveness machinery: from genesis, GST at once, 2N synchronous rounds certify.
  run liveWhenSynchronousWitness =
    init
      .then(enterGst)
      .then((2 * N).reps(_ => syncRound))
      .then(all { assert(LiveAfterGst), assert(certTop >= 1), stutter })

  // The stall above, then GST: 2N synchronous rounds later nothing new is certified.
  run finalityStallLivenessWitness =
    finalityStallWitness
      .then(enterGst)
      .then((2 * N).reps(_ => syncRound))
      .then(all { assert(not(LiveAfterGst)), stutter })

  // The plan's height lock (LOCK = 1). Same opening and certificate for B1. 3 and 1 move to B1'
  // but may not sign it (they signed B1 at height 1). Slot 4's leader (0) seals id 4 on B1' and
  // signs it; 1 and 3 extend to it and sign it - height 2, where they have signed nothing. Slot 5's
  // leader (1) certifies id 4, whose chain holds B1', not B1: conflicting finality with every
  // member honest, and still no two certificates at one height.
  run heightLockCrossHeightWitness =
    opening
      .then(produce(2, 2, true))
      .then(deliver(3, 1, true))
      .then(deliver(1, 1, true))
      .then(produce(4, -1, true))
      .then(deliver(1, 4, true))
      .then(deliver(3, 4, true))
      .then(produce(5, 4, true))
      .then(all {
        assert(NoTwoCertsOneHeight),
        assert(not(CertsOnOneChain)),
        stutter,
      })

  // The prefix lock (LOCK = 2). Slots 0 and 1 as before; 2 receives B1 and 3 receives B1'.
  // 0 and 3 have signed B1', 1 and 2 have signed B1: no quorum at height 1. Every later block
  // extends one of the two, and two members are locked out of each, so no certificate can ever
  // form: safe, and stuck.
  run prefixLockStallWitness =
    init
      .then(produce(0, -1, true))
      .then(produce(1, -1, true))
      .then(deliver(2, 2, true))
      .then(deliver(3, 1, true))
      .then(all { assert(not(NotStuck)), stutter })

  // The prefix-lock stall, then GST: 2N synchronous rounds later nothing is certified.
  run prefixLockLivenessWitness =
    prefixLockStallWitness
      .then(enterGst)
      .then((2 * N).reps(_ => syncRound))
      .then(all { assert(not(LiveAfterGst)), stutter })
}

// ---- instances (N = 4, threshold 3; see spec/formal/README.md for the scaling) -------------

// v6 as written: no lock, the certified floor kept at max(own, trial) on a reorg (the F2 fix).
module certV6 {
  import certificate(N = 4, BYZ = Set(), LOCK = 0, MAX_BLOCKS = 6, MAX_SLOT = 8, FLOOR_FROM_TRIAL = false).*
}

// The plan's height lock, with and without one Byzantine member (1 < 4/3).
module certHeightLock {
  import certificate(N = 4, BYZ = Set(), LOCK = 1, MAX_BLOCKS = 6, MAX_SLOT = 8, FLOOR_FROM_TRIAL = false).*
}
module certHeightLockByz {
  import certificate(N = 4, BYZ = Set(3), LOCK = 1, MAX_BLOCKS = 6, MAX_SLOT = 8, FLOOR_FROM_TRIAL = false).*
}

// The prefix lock, with and without one Byzantine member.
module certPrefixLock {
  import certificate(N = 4, BYZ = Set(), LOCK = 2, MAX_BLOCKS = 6, MAX_SLOT = 8, FLOOR_FROM_TRIAL = false).*
}
module certPrefixLockByz {
  import certificate(N = 4, BYZ = Set(3), LOCK = 2, MAX_BLOCKS = 6, MAX_SLOT = 8, FLOOR_FROM_TRIAL = false).*
}
