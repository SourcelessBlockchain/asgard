// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

// Eiðr: the rule version 6 finality vote, REDESIGNED (upgrade item 9), checked here before any code
// carries it. `certificate.qnt` is the v6 rule as first written and its counterexamples F1, F3 and
// F4 stay there, unchanged, as the reasons this redesign exists.
//
// THE VOTE. A committee member's final vote is a LINK between two checkpoints on one chain:
//   (source height, source hash) -> (target height, target hash)
// signed over canonical bytes that also carry the vote type ('final'), the signature suite and the
// chain (`consensus/eidr.ts`, `eidrVotePayload`). No seat id and no clock is signed, so every
// member that votes the same link signs the same bytes. Every height is a checkpoint (epoch 1).
//
// THE CERTIFICATE. A block may carry one link certificate: at least T committee votes for ONE link
// whose source is JUSTIFIED on the carrier's chain and whose target lies on it, above the source.
//   - Genesis is justified. The target of a carried link becomes justified on that chain.
//   - A link whose target is the source's DIRECT CHILD (target height = source height + 1)
//     FINALIZES the source. The certified floor is the highest finalized height, kept per node
//     at max(own, chain's) across a reorganisation: finding F2, fixed in `tryBestFork` and
//     modelled in skuld.qnt and certificate.qnt. The justified set is NOT kept that way: it is a
//     field of the chain (`just`, below), because a certificate is valid only against the
//     checkpoints justified on the chain that carries it, and the code takes the trial's whole for
//     the same reason. What a reorganisation could lower is the justified KEY, and fork choice
//     ranks that first, so an adopted chain never carries a lower one.
//
// THE LOCK AND THE UNLOCK (what an honest member signs). A member keeps two numbers: the highest
// target height it has voted for, and the highest SOURCE height it has used (its lock). It casts
// (s -> t) only when
//   (1) height(t) > every target height it voted before    -- never two votes at one height
//   (2) height(s) >= its lock                               -- never a vote that surrounds an earlier one
//   (3) s is the highest justified checkpoint on its chain, and t is on its chain above s.
// (2) is the lock: a member that voted from s votes only for descendants of s ... UNLESS a valid
// certificate shows a justified checkpoint at a height >= the lock on another branch, which (3)
// then makes its source. That is the unlock, in the "higher QC" style of HotStuff and Tendermint's
// proof-of-lock-change, and as a pair of rules it is Casper FFG's two commandments (no double vote,
// no surround vote). Locking on the last TARGET instead is F4: a target may never be justified, and
// a lock that waits on it waits for ever.
//
// FORK CHOICE. Under v6 a node ranks branches first by the height of the highest justified
// checkpoint each carries, then by Norn (`compareBranches`). Without that first key a member locked
// on a justified checkpoint can be carried by Norn onto a branch it may never vote on, and if more
// than N - T members are, finality stalls for ever (`eidrNornOnly`, `nornOnlyStallWitness`).
//
// Abstractions, as in certificate.qnt and in the direction that keeps a counterexample real:
//   - Every committee member is also a producer; the leader of slot s is s mod N.
//   - Votes are visible to every producer at once; a producer may carry ANY certifiable link or
//     none, which covers every subset of votes it could hold.
//   - Honest members vote for any block on their chain the rule allows, at any time (the code votes
//     for its head when it changes); Byzantine members (BYZ) sign any link at any time and do not
//     produce.
//
// SLASHING (Eiðrof, upgrade item 10, `src/governance/eidrof.ts`). Any member whose signed links hold
// a slashable pair -- a double vote (two different links at one target height) or a surround vote
// (one link strictly inside the other) -- may be slashed, once: `slash(m)` is enabled exactly when the
// pair exists and m is not slashed yet, which is what the record's stateless check and the ejection
// index's one-per-offender rule decide. `HonestNeverSlashed` is the claim that matters: no schedule
// the walk reaches slashes an honest member. The ejection's effect on the committee (the seat leaves
// at the next seating) is NOT modelled: the committee here is fixed, which only makes the Byzantine
// member stronger.
module eidr {
  import norn(MAX_SLOT = 0, MAX_LEN = 0, WINDOW = 1, DENSITY_SCALE = 1, STANDBY_IN_FORCE = false) as Norn from "./norn"

  const N: int              // committee size (scaled from 160)
  const BYZ: Set[int]       // Byzantine committee members
  const MAX_BLOCKS: int     // bound on blocks produced before GST (genesis excluded)
  const MAX_SLOT: int       // bound on the clock before GST
  const JUSTIFIED_FIRST: bool  // fork choice ranks the highest justified checkpoint first (the redesign)
  const LIVE_ROUNDS: int    // synchronous rounds after GST within which a new finalization must land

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
    certS: int,        // the link certificate this block carries: source block, -1 for none
    certT: int,        //                                           target block, -1 for none
    // Derived when the block is made, so a check does not re-walk the chain (pure functions of the
    // fields above and the parent's; `mkBlock` is the one place they are computed):
    just: Set[int],             // justified checkpoints on this chain: genesis and every carried target
    jtop: int,                  // the highest of them
    fin: int,                   // the highest finalized height on this chain (0: genesis)
    carried: Set[(int, int)],   // every link carried on this chain
  }

  var blocks: int -> Block
  var slot: int
  var known: int -> Set[int]
  var tip: int -> int
  var cfloor: int -> int              // the certified (finalized) floor, ratcheted
  var votes: int -> Set[(int, int)]   // member -> the links (source, target) it signed
  var lastProduced: int -> int
  var everFinal: int -> Set[int]      // node -> blocks it ever held at or below its floor
  var gst: bool
  var roundsAfterGst: int
  var finAtGst: int
  var slashed: Set[int]                // members slashed on a proven pair (Eiðrof)

  // ---- helpers ------------------------------------------------------------------------------

  pure def maxOf(s: Set[int]): int = s.fold(-1, (a, x) => if (x > a) x else a)

  def blk(b: int): Block = blocks.get(b)
  def ids: Set[int] = blocks.keys()
  def heightOf(b: int): int = blk(b).height

  def forkHeight(a: int, b: int): int = maxOf(blk(a).anc.intersect(blk(b).anc).map(x => heightOf(x)))

  def branchFrom(b: int, other: int): Norn::Branch = {
    val suffix = blk(b).anc.exclude(blk(other).anc)
    { slots: suffix.map(x => blk(x).slot), len: suffix.size(), standby: false, head: b }
  }

  // Justified checkpoints on the chain ending at b: genesis and every carried link's target.
  def justifiedOn(b: int): Set[int] = blk(b).just

  // The highest justified checkpoint on b's chain (all lie on that one chain, so heights differ).
  def jTop(b: int): int = blk(b).jtop
  def jTopH(b: int): int = heightOf(jTop(b))

  // Finalized on the chain ending at b: genesis and every source a carried DIRECT-CHILD link names.
  def finalizedOn(b: int): Set[int] =
    blk(b).anc.filter(x => blk(x).certT >= 0 and heightOf(blk(x).certT) == heightOf(blk(x).certS) + 1)
      .map(x => blk(x).certS).union(Set(GENESIS))
  def finTopH(b: int): int = blk(b).fin

  // A new block on `parent`, carrying (cs -> ct) or nothing (ct = -1), with its derived fields.
  def mkBlock(id: int, parent: int, s: int, p: int, cs: int, ct: int): Block = {
    val pb = blk(parent)
    val h = pb.height + 1
    val hasCert = ct != -1
    val jtop = if (hasCert and heightOf(ct) > heightOf(pb.jtop)) ct else pb.jtop
    val finNow = if (hasCert and heightOf(ct) == heightOf(cs) + 1) heightOf(cs) else -1
    { height: h, parent: parent, slot: s, producer: p, anc: pb.anc.union(Set(id)),
      certS: if (hasCert) cs else -1, certT: ct,
      just: if (hasCert) pb.just.union(Set(ct)) else pb.just,
      jtop: jtop,
      fin: if (finNow > pb.fin) finNow else pb.fin,
      carried: if (hasCert) pb.carried.union(Set((cs, ct))) else pb.carried }
  }

  // The member's two numbers. -1 when it has voted nothing.
  def lastTargetH(m: int): int = maxOf(votes.get(m).map(v => heightOf(v._2)))
  def lockH(m: int): int = maxOf(votes.get(m).map(v => heightOf(v._1)))

  // Rules (1) and (2), for a member and a link, against the votes it holds in `vs`.
  def lockAllowsIn(vs: int -> Set[(int, int)], m: int, s: int, t: int): bool = and {
    vs.get(m).forall(v => heightOf(v._2) < heightOf(t)),
    vs.get(m).forall(v => heightOf(v._1) <= heightOf(s)),
  }

  // Two links a member signed are a slashable pair (consensus/eidr.ts, `eidrVoteConflict`): a double
  // vote (one target height, two links) or a surround vote (one strictly inside the other).
  def conflicting(a: (int, int), b: (int, int)): bool = and {
    a != b,
    or {
      heightOf(a._2) == heightOf(b._2),
      heightOf(a._1) < heightOf(b._1) and heightOf(b._2) < heightOf(a._2),
      heightOf(b._1) < heightOf(a._1) and heightOf(a._2) < heightOf(b._2),
    },
  }

  // Whether member m has signed a slashable pair.
  def slashable(m: int): bool = votes.get(m).exists(a => votes.get(m).exists(b => conflicting(a, b)))

  // The fork-choice order: negative-means-preferred is not needed here, only "x strictly better".
  def better(x: int, y: int): bool =
    if (JUSTIFIED_FIRST and jTopH(x) != jTopH(y)) jTopH(x) > jTopH(y)
    else Norn::compareWith(branchFrom(x, y), branchFrom(y, x), false) < 0

  def signersIn(vs: int -> Set[(int, int)], s: int, t: int): Set[int] = Nodes.filter(m => vs.get(m).contains((s, t)))

  // Links a producer on `parent` may carry, from the votes `vs`: source justified on its chain,
  // target on its chain above the source, a committee quorum for that exact link, and not a link
  // the chain already carries.
  def certifiableIn(vs: int -> Set[(int, int)], parent: int): Set[(int, int)] = {
    val carried = blk(parent).carried
    tuples(justifiedOn(parent), blk(parent).anc).filter(st => and {
      heightOf(st._2) > heightOf(st._1),
      blk(st._2).anc.contains(st._1),
      not(carried.contains(st)),
      signersIn(vs, st._1, st._2).size() >= T,
    })
  }

  def floorFor(n: int, hd: int): int = {
    val f = finTopH(hd)
    if (f > cfloor.get(n)) f else cfloor.get(n)
  }

  def finalSet(hd: int, floor: int): Set[int] = blk(hd).anc.filter(x => heightOf(x) <= floor)

  // Node n runs fork choice over `held`: the best permitted leaf, or its head.
  def resolveOver(n: int, held: Set[int]): int = {
    val hd = tip.get(n)
    val leafs = held.filter(x => held.forall(y => blk(y).parent != x))
    val ok = leafs.filter(x => x != hd and forkHeight(x, hd) >= cfloor.get(n) and better(x, hd))
    ok.fold(hd, (best, x) => if (best == hd or better(x, best)) x else best)
  }

  // ---- actions ------------------------------------------------------------------------------

  action init = all {
    blocks' = Map(GENESIS -> { height: 0, parent: -1, slot: -1, producer: -1, anc: Set(GENESIS), certS: -1, certT: -1,
                               just: Set(GENESIS), jtop: GENESIS, fin: 0, carried: Set() }),
    slot' = 0,
    known' = Nodes.mapBy(_ => Set(GENESIS)),
    tip' = Nodes.mapBy(_ => GENESIS),
    cfloor' = Nodes.mapBy(_ => 0),
    votes' = Nodes.mapBy(_ => Set()),
    lastProduced' = Nodes.mapBy(_ => -1),
    everFinal' = Nodes.mapBy(_ => Set(GENESIS)),
    gst' = false,
    roundsAfterGst' = 0,
    finAtGst' = 0,
    slashed' = Set(),
  }

  // The leader of slot s seals on its head, carrying the link (cs -> ct) or none (cs = ct = -1).
  action produce(s: int, cs: int, ct: int): bool = {
    val p = s % N
    val parent = tip.get(p)
    val id = ids.size()
    val certOk = ct == -1 or certifiableIn(votes, parent).contains((cs, ct))
    val newBlock = mkBlock(id, parent, s, p, cs, ct)
    val finalized = if (ct != -1 and heightOf(ct) == heightOf(cs) + 1) heightOf(cs) else -1
    val floor = if (finalized > cfloor.get(p)) finalized else cfloor.get(p)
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
      everFinal' = everFinal.set(p, everFinal.get(p).union(finalSet(parent, floor))),
      votes' = votes,
      gst' = gst, roundsAfterGst' = roundsAfterGst, finAtGst' = finAtGst,
      slashed' = slashed,
    }
  }

  // Block b reaches node n (its parent already held); n runs fork choice over what it holds.
  action deliver(n: int, b: int): bool = {
    val held = known.get(n).union(Set(b))
    val target = resolveOver(n, held)
    val floor = floorFor(n, target)
    all {
      Honest.contains(n),
      ids.contains(b),
      not(known.get(n).contains(b)),
      known.get(n).contains(blk(b).parent),
      known' = known.set(n, held),
      tip' = tip.set(n, target),
      cfloor' = cfloor.set(n, floor),
      everFinal' = everFinal.set(n, everFinal.get(n).union(finalSet(target, floor))),
      votes' = votes,
      blocks' = blocks, slot' = slot, lastProduced' = lastProduced,
      gst' = gst, roundsAfterGst' = roundsAfterGst, finAtGst' = finAtGst,
      slashed' = slashed,
    }
  }

  // Honest member m casts a final vote for block t on its chain, from the highest justified
  // checkpoint on its chain, when the lock allows it (rules 1 to 3 above).
  action vote(m: int, t: int): bool = {
    val s = jTop(tip.get(m))
    all {
      Honest.contains(m),
      ids.contains(t),
      blk(tip.get(m)).anc.contains(t),
      heightOf(t) > heightOf(s),
      lockAllowsIn(votes, m, s, t),
      votes' = votes.set(m, votes.get(m).union(Set((s, t)))),
      blocks' = blocks, slot' = slot, known' = known, tip' = tip, cfloor' = cfloor,
      lastProduced' = lastProduced, everFinal' = everFinal,
      gst' = gst, roundsAfterGst' = roundsAfterGst, finAtGst' = finAtGst,
      slashed' = slashed,
    }
  }

  // A Byzantine member signs any link between two blocks on one chain.
  action byzVote(m: int, s: int, t: int): bool = all {
    BYZ.contains(m),
    ids.contains(s), ids.contains(t), s != t, blk(t).anc.contains(s),
    votes' = votes.set(m, votes.get(m).union(Set((s, t)))),
    blocks' = blocks, slot' = slot, known' = known, tip' = tip, cfloor' = cfloor,
    lastProduced' = lastProduced, everFinal' = everFinal,
    gst' = gst, roundsAfterGst' = roundsAfterGst, finAtGst' = finAtGst,
    slashed' = slashed,
  }

  // Eiðrof: a member with a slashable pair is slashed, once. The guard is the record's whole check:
  // the pair exists (stateless, from the two votes), and the offender is not already slashed (the
  // ejection index takes nothing more from an offender it holds).
  action slash(m: int): bool = all {
    slashable(m),
    not(slashed.contains(m)),
    slashed' = slashed.union(Set(m)),
    blocks' = blocks, slot' = slot, known' = known, tip' = tip, cfloor' = cfloor, votes' = votes,
    lastProduced' = lastProduced, everFinal' = everFinal,
    gst' = gst, roundsAfterGst' = roundsAfterGst, finAtGst' = finAtGst,
  }

  // ---- partial synchrony -----------------------------------------------------------------

  def finTop: int = maxOf(ids.map(b => finTopH(b)))

  action enterGst: bool = all {
    not(gst),
    gst' = true,
    finAtGst' = finTop,
    roundsAfterGst' = 0,
    blocks' = blocks, slot' = slot, known' = known, tip' = tip, cfloor' = cfloor, votes' = votes,
    lastProduced' = lastProduced, everFinal' = everFinal,
    slashed' = slashed,
  }

  // One synchronous round after GST: every honest node receives every block and runs fork choice;
  // every honest member votes for its new head from the highest justified checkpoint on its chain,
  // if its lock allows; the leader of the next slot, if honest, seals on its head carrying the
  // certifiable link with the HIGHEST target (ties to the higher source). Byzantine members are
  // silent: the claim is about >= 2/3 honest, online members.
  action syncRound: bool = {
    val everything = ids
    val newTip = Nodes.mapBy(n => if (Honest.contains(n)) resolveOver(n, everything) else tip.get(n))
    val newFloor = Nodes.mapBy(n => if (Honest.contains(n)) floorFor(n, newTip.get(n)) else cfloor.get(n))
    val newVotes = Nodes.mapBy(m => {
      val hd = newTip.get(m)
      val s = jTop(hd)
      if (Honest.contains(m) and heightOf(hd) > heightOf(s) and lockAllowsIn(votes, m, s, hd))
        votes.get(m).union(Set((s, hd)))
      else votes.get(m)
    })
    val s1 = slot + 1
    val p = s1 % N
    val parent = newTip.get(p)
    val cands = certifiableIn(newVotes, parent)
    val pick = cands.fold((-1, -1), (best, st) =>
      if (best._2 == -1 or heightOf(st._2) > heightOf(best._2)
          or (heightOf(st._2) == heightOf(best._2) and heightOf(st._1) > heightOf(best._1))) st else best)
    val id = ids.size()
    val sealed = Honest.contains(p)
    val newBlock = mkBlock(id, parent, s1, p, pick._1, pick._2)
    val finalized = if (pick._2 != -1 and heightOf(pick._2) == heightOf(pick._1) + 1) heightOf(pick._1) else -1
    val pFloor = if (finalized > newFloor.get(p)) finalized else newFloor.get(p)
    all {
      gst,
      blocks' = if (sealed) blocks.put(id, newBlock) else blocks,
      slot' = s1,
      known' = Nodes.mapBy(n =>
        if (Honest.contains(n)) (if (sealed and n == p) everything.union(Set(id)) else everything) else known.get(n)),
      tip' = if (sealed) newTip.set(p, id) else newTip,
      cfloor' = if (sealed) newFloor.set(p, pFloor) else newFloor,
      votes' = newVotes,
      lastProduced' = if (sealed) lastProduced.set(p, s1) else lastProduced,
      everFinal' = Nodes.mapBy(n => everFinal.get(n).union(
        if (Honest.contains(n)) finalSet(newTip.get(n), newFloor.get(n)) else Set())),
      gst' = gst,
      roundsAfterGst' = roundsAfterGst + 1,
      finAtGst' = finAtGst,
      slashed' = slashed,
    }
  }

  // The asynchronous environment, drawing only choices that can happen next.
  action asyncStep = {
    nondet s = slot.to(slot + N - 1).oneOf()
    nondet n = Honest.oneOf()
    val p = s % N
    val links = certifiableIn(votes, tip.get(p))
    val deliverable = ids.filter(b => not(known.get(n).contains(b)) and known.get(n).contains(blk(b).parent))
    val votable = blk(tip.get(n)).anc.filter(t =>
      heightOf(t) > jTopH(tip.get(n)) and lockAllowsIn(votes, n, jTop(tip.get(n)), t))
    any {
      produce(s, -1, -1),
      all { links != Set(), { nondet st = links.oneOf()
        produce(s, st._1, st._2) } },
      all { deliverable != Set(), { nondet b = deliverable.oneOf()
        deliver(n, b) } },
      all { votable != Set(), { nondet t = votable.oneOf()
        vote(n, t) } },
      all { BYZ != Set(), { nondet m = BYZ.oneOf()
        nondet t = ids.exclude(Set(GENESIS)).oneOf()
        nondet s = blk(t).anc.exclude(Set(t)).oneOf()
        byzVote(m, s, t) } },
      {
        val provable = Nodes.filter(m => slashable(m) and not(slashed.contains(m)))
        all { provable != Set(), { nondet m = provable.oneOf()
          slash(m) } }
      },
    }
  }

  action step = if (gst) syncRound else any { asyncStep, enterGst }

  // ---- invariants ---------------------------------------------------------------------------

  // Every checkpoint any chain finalized, and every link certificate any block carries.
  def finalizedAll: Set[int] = ids.map(b => finalizedOn(b)).flatten()
  def carriers: Set[int] = ids.filter(b => blk(b).certT >= 0)

  // No two finalized checkpoints conflict, at one height or across heights.
  val FinalizedOnOneChain = finalizedAll.forall(a => finalizedAll.forall(b =>
    blk(a).anc.contains(b) or blk(b).anc.contains(a)))

  // No two certificates name different targets at one height (two justified checkpoints at one
  // height need 2T - N members to vote twice at that height).
  val NoTwoCertsOneHeight = carriers.forall(c1 => carriers.forall(c2 =>
    heightOf(blk(c1).certT) == heightOf(blk(c2).certT) implies blk(c1).certT == blk(c2).certT))

  // The reorg bound across the network: no honest node ever loses a block it held as finalized.
  val CertifiedNeverRewritten = Honest.forall(n => everFinal.get(n).subseteq(blk(tip.get(n)).anc))

  // The rule itself: no honest member ever holds a slashable pair (a double vote or a surround).
  val HonestNeverSlashable = Honest.forall(m => votes.get(m).forall(a => votes.get(m).forall(b =>
    a == b or and {
      heightOf(a._2) != heightOf(b._2),
      not(heightOf(a._1) < heightOf(b._1) and heightOf(b._2) < heightOf(a._2)),
    })))

  // Eiðrof: nobody is slashed without a proven pair, and no honest member is ever slashed.
  val SlashedOnlyOnProof = slashed.forall(m => slashable(m))
  val HonestNeverSlashed = slashed.intersect(Honest) == Set()

  val Safety = and {
    FinalizedOnOneChain, NoTwoCertsOneHeight, CertifiedNeverRewritten, HonestNeverSlashable,
    SlashedOnlyOnProof, HonestNeverSlashed,
  }

  // Liveness, as a state property a permanent stall must violate: some block w exists such that at
  // least T honest members keep their finalized prefix on w's chain AND may vote from w's highest
  // justified checkpoint (their lock is not above it). Targets are new blocks on w, high enough to
  // pass rule (1), which a growing chain always supplies. Under the prefix lock this was F4.
  def eligible(m: int, w: int): bool = and {
    blk(tip.get(m)).anc.filter(x => heightOf(x) <= cfloor.get(m)).subseteq(blk(w).anc),
    lockH(m) <= jTopH(w),
  }
  val NotStuck = ids.exists(w => Honest.filter(m => eligible(m, w)).size() >= T)

  // Liveness under partial synchrony, bounded: within LIVE_ROUNDS synchronous rounds after GST a
  // checkpoint above everything finalized before GST is finalized.
  val LiveAfterGst = (gst and roundsAfterGst >= LIVE_ROUNDS) implies finTop > finAtGst

  // ---- reachability: the simulation reaches the states the safety checks are about -------------
  // Each is EXPECTED to be violated. A safety "holds" over a walk that never finalized anything, or
  // never justified two conflicting blocks, would be evidence of nothing.
  val NothingFinalized = finTop == 0
  val NoConflictingJustification = carriers.forall(c1 => carriers.forall(c2 =>
    blk(blk(c1).certT).anc.contains(blk(c2).certT) or blk(blk(c2).certT).anc.contains(blk(c1).certT)))
  // With a Byzantine member the walk does slash somebody: `HonestNeverSlashed` holding over it is
  // evidence about slashing, not about a walk that never slashed anyone.
  val NoOneSlashed = slashed == Set()

  // ---- scripted witnesses (quint test) ------------------------------------------------------

  action stutter: bool = all {
    blocks' = blocks, slot' = slot, known' = known, tip' = tip, cfloor' = cfloor, votes' = votes,
    lastProduced' = lastProduced, everFinal' = everFinal,
    gst' = gst, roundsAfterGst' = roundsAfterGst, finAtGst' = finAtGst,
    slashed' = slashed,
  }

  // Eiðrof, once. Slot 0's leader (0) seals A (id 1) and slot 1's leader (1), not holding it, seals B
  // (id 2): two blocks at height 1. The Byzantine member 3 signs (genesis -> A) and (genesis -> B), a
  // double vote; the honest members 0 and 1 each vote for the block they hold, which is not a pair.
  // 3 is slashed; the same proof (or any other) cannot slash it again, and nobody honest is slashable.
  run byzSlashedOnceWitness =
    init
      .then(produce(0, -1, -1))
      .then(produce(1, -1, -1))
      .then(vote(0, 1))
      .then(vote(1, 2))
      .then(byzVote(3, 0, 1))
      .then(byzVote(3, 0, 2))
      .then(all {
        assert(slashable(3)),
        assert(not(slashable(0)) and not(slashable(1)) and not(slashable(2))),
        stutter,
      })
      .then(slash(3))
      .then(all {
        assert(slashed == Set(3)),
        assert(not(slashable(3) and not(slashed.contains(3)))),
        assert(Safety),
        stutter,
      })
      // A surround vote by the same member adds a second pair and still slashes nothing more.
      .then(produce(2, -1, -1))
      .then(byzVote(3, 0, 3))
      .then(all { assert(slashed == Set(3)), assert(HonestNeverSlashed), stutter })

  // F1's schedule (certificate.qnt, conflictingCertificatesWitness), under the redesign. Slot 0's
  // leader (0) seals B1' (id 1) and votes for it; slot 1's leader (1), not holding it, seals B1
  // (id 2) and votes; 2 and 3 receive B1 and vote: (genesis -> B1) holds {1, 2, 3}. Slot 2's leader
  // (2) seals id 3 carrying it: B1 is JUSTIFIED (not final: nothing links it to a child yet).
  // B1' then reaches 3 and 1, which have not seen id 3; both reorganise onto it, as before - and
  // now neither may vote for it, because each has voted at height 1 already. B1' keeps one vote,
  // so no certificate for it can exist: one certificate at height 1, as the vote names the height.
  run f1ScheduleWitness =
    init
      .then(produce(0, -1, -1))
      .then(vote(0, 1))
      .then(produce(1, -1, -1))
      .then(vote(1, 2))
      .then(deliver(2, 2))
      .then(vote(2, 2))
      .then(deliver(3, 2))
      .then(vote(3, 2))
      .then(produce(2, 0, 2))
      .then(deliver(3, 1))
      .then(deliver(1, 1))
      .then(all {
        assert(tip.get(3) == 1 and tip.get(1) == 1),
        assert(not(lockAllowsIn(votes, 3, 0, 1)) and not(lockAllowsIn(votes, 1, 0, 1))),
        assert(signersIn(votes, 0, 1).size() == 1),
        assert(certifiableIn(votes, 1) == Set()),
        assert(jTop(3) == 2 and finTopH(3) == 0),
        stutter,
      })
      // Member 1 receives id 3: its chain carries a justified checkpoint at height 1, B1' carries
      // none, so the justified key alone brings 1 back. Two slots or one does not enter into it.
      .then(deliver(1, 3))
      .then(all {
        assert(tip.get(1) == 3),
        assert(Safety),
        assert(NotStuck),
        stutter,
      })

  // F3's schedule (certificate.qnt, heightLockCrossHeightWitness), under the redesign. Members 1
  // and 3, having moved to B1', may vote at height 2 from genesis - their lock is genesis - and
  // with 0 that justifies id 4 at height 2, on B1''s branch. B1 is justified on the other branch.
  // Neither is FINAL, and that is the point: justification may be abandoned, finality may not.
  // The justified key then moves everyone to the higher justified checkpoint (id 4, height 2) and
  // the next certificate finalizes on that branch only.
  run f3ScheduleWitness =
    init
      .then(produce(0, -1, -1))
      .then(vote(0, 1))
      .then(produce(1, -1, -1))
      .then(vote(1, 2))
      .then(deliver(2, 2))
      .then(vote(2, 2))
      .then(deliver(3, 2))
      .then(vote(3, 2))
      .then(produce(2, 0, 2))
      .then(deliver(3, 1))
      .then(deliver(1, 1))
      .then(produce(4, -1, -1))
      .then(vote(0, 4))
      .then(deliver(1, 4))
      .then(vote(1, 4))
      .then(deliver(3, 4))
      .then(vote(3, 4))
      .then(produce(5, 0, 4))
      .then(all {
        assert(NoTwoCertsOneHeight),
        assert(FinalizedOnOneChain),
        assert(finTop == 0),
        stutter,
      })
      .then(enterGst)
      .then(LIVE_ROUNDS.reps(_ => syncRound))
      .then(all { assert(LiveAfterGst), assert(Safety), assert(finTop >= 1), stutter })

  // F4's schedule (certificate.qnt, prefixLockStallWitness), under the redesign: 0 and 3 vote for
  // B1', 1 and 2 for B1, so neither link reaches 3 at height 1. The prefix lock stalled here for
  // ever. Under the redesign every lock is still genesis, so the state is not stuck, and after GST
  // the synchronous rounds finalize.
  run splitRecoversWitness =
    init
      .then(produce(0, -1, -1))
      .then(produce(1, -1, -1))
      .then(deliver(2, 2))
      .then(deliver(3, 1))
      .then(vote(0, 1))
      .then(vote(3, 1))
      .then(vote(1, 2))
      .then(vote(2, 2))
      .then(all { assert(certifiableIn(votes, 1) == Set() and certifiableIn(votes, 2) == Set()), assert(NotStuck), stutter })
      .then(enterGst)
      .then(LIVE_ROUNDS.reps(_ => syncRound))
      .then(all { assert(LiveAfterGst), assert(Safety), assert(finTop >= 1), stutter })

  // Sanity of the liveness machinery: from genesis, GST at once, the synchronous rounds finalize.
  run liveWhenSynchronousWitness =
    init
      .then(enterGst)
      .then(LIVE_ROUNDS.reps(_ => syncRound))
      .then(all { assert(LiveAfterGst), assert(finTop >= 1), assert(Safety), stutter })

  // Why the justified key in fork choice is part of the design, not a detail. Slot 0's leader (0)
  // seals Y1 (id 1) and keeps it; slot 1's leader (1) seals X1 (id 2) on genesis; 1, 2 and 3 vote
  // (genesis -> X1); slot 2's leader (2) seals X2 (id 3) carrying it, so X1 is justified; 2 and 3
  // vote (X1 -> X2), so their lock is height 1. Slot 4's leader (0) seals Y2 (id 4). Y's suffix
  // fills slots {0, 4} and X's {1, 2}: equal coverage and length, Y opened the earlier slot, so Norn
  // alone ranks Y first, and 1, 2 and 3 receive Y1 and Y2.
  run justifiedKeyOpening =
    init
      .then(produce(0, -1, -1))
      .then(produce(1, -1, -1))
      .then(deliver(2, 2))
      .then(deliver(3, 2))
      .then(vote(1, 2))
      .then(vote(2, 2))
      .then(vote(3, 2))
      .then(produce(2, 0, 2))
      .then(deliver(3, 3))
      .then(vote(2, 3))
      .then(vote(3, 3))
      .then(produce(4, -1, -1))
      .then(deliver(1, 1))
      .then(deliver(1, 4))
      .then(deliver(2, 1))
      .then(deliver(2, 4))
      .then(deliver(3, 1))
      .then(deliver(3, 4))
      .then(all { assert(lockH(2) == 1 and lockH(3) == 1), assert(Safety), stutter })

  // With Norn alone (eidrNornOnly) every member is now on Y, whose highest justified checkpoint is
  // genesis. 2 and 3 are locked at height 1 and may never vote on Y; 0 and 1 are two, one short of
  // 3. GST, synchronous rounds, every block on Y: nothing is ever finalized again. The safety
  // invariants all hold - this is a stall, and the reason fork choice must rank justification first.
  run nornOnlyStallWitness =
    justifiedKeyOpening
      .then(all { assert(tip.get(2) == 4 and tip.get(3) == 4 and jTopH(4) == 0), stutter })
      .then(enterGst)
      .then(LIVE_ROUNDS.reps(_ => syncRound))
      .then(all { assert(not(LiveAfterGst)), assert(Safety), stutter })

  // The same schedule under the redesign: X carries the higher justified checkpoint, so 2 and 3 stay
  // on X2 (1, which never received X2, is on Y); after GST everyone converges on X and finalizes.
  run justifiedFirstRecoversWitness =
    justifiedKeyOpening
      .then(all { assert(tip.get(2) == 3 and tip.get(3) == 3 and tip.get(1) == 4), stutter })
      .then(enterGst)
      .then(LIVE_ROUNDS.reps(_ => syncRound))
      .then(all { assert(LiveAfterGst), assert(Safety), assert(finTop >= 1), stutter })
}

// ---- instances (N = 4, threshold 3; see spec/formal/README.md for the scaling) -------------

// The redesign: canonical link vote, lock + unlock, justified-first fork choice.
module eidrChecked {
  import eidr(N = 4, BYZ = Set(), MAX_BLOCKS = 6, MAX_SLOT = 8, JUSTIFIED_FIRST = true, LIVE_ROUNDS = 16).*
}

// The same with one Byzantine member (1 < 4/3), who votes any link at any time and is silent after GST.
module eidrByz {
  import eidr(N = 4, BYZ = Set(3), MAX_BLOCKS = 6, MAX_SLOT = 8, JUSTIFIED_FIRST = true, LIVE_ROUNDS = 16).*
}

// The redesign with Norn alone as fork choice: safe, and NOT live.
module eidrNornOnly {
  import eidr(N = 4, BYZ = Set(), MAX_BLOCKS = 6, MAX_SLOT = 8, JUSTIFIED_FIRST = false, LIVE_ROUNDS = 16).*
}
