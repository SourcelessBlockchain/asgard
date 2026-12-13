// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

// Hlutkesti: wallet sortition finality, a DESIGN (docs/design/WALLET_SORTITION.md). There is no code
// for it in src/; this module checks the design before any is written, as eidr.qnt did for Eiðr.
//
// THE DESIGN, as modelled. Seats keep producing blocks. Finality is decided height by height by a
// committee of wallets drawn from the eligibility roll (one place per STR.domain, present last
// epoch, equal weight), fresh for every height:
//   - C(h) is a fair random draw. The draw itself (a public sample from an unbiasable seed, or
//     private VRF self-selection) is abstracted as a NONDETERMINISTIC choice among every committee
//     the fairness assumption admits: at most CAP attacker members, and, with EXACT, the exact
//     criterion |C| + |C n BYZ| < 2T. The model then lets the ADVERSARY pick among them, which is
//     stronger than a fair coin. How often a real draw breaks the assumption is not a model
//     question; scripts/sortition-sim.mjs computes it.
//   - Inside a height the committee runs Tendermint's rounds: a proposal (h, r, v, vr), a prevote
//     and a precommit per member per round, a lock taken on precommit, and the proof-of-lock unlock
//     (a proposal carrying a polka from round vr >= the member's lock round). The lock is
//     TEMPORARY: it lives for the height and is dropped when the height is decided, which is what
//     lets a wallet vote without keeping the chain.
//   - A value is a block at h or SKIP. T precommits of C(h) for one value at one round decide it.
//     Height h+1 opens only once h is decided, and its candidates extend the decided chain, so
//     "decided blocks lie on one chain" follows from Agreement at every height.
//   - T = floor(2 x CSIZE / 3) + 1, CSIZE the EXPECTED committee size. With SIZES = {CSIZE} the
//     draw has a fixed size (the public sample); with several sizes it varies, as a private VRF
//     draw does, and T stays fixed by the expected size, which is the cost of private selection.
//
// Abstractions, in the direction that keeps a counterexample real:
//   - Every message is visible to every member when it acts, and an honest member may still prevote
//     or precommit NIL at any time (its timeout fired first). That covers every partial view.
//   - Proposals are unconstrained: any value at any round with any valid-round, so a Byzantine
//     proposer (two blocks at one height) is always possible.
//   - Byzantine members of C(h) cast any prevote and any precommit, any number of times.
//   - OFFLINE honest wallets never act: asleep, gone, or cut off by a denial of service.
//   - Three rounds per height (0, 1, 2); heights 1 to MAX_H.
//
// What is checked, and what is not: Agreement (no two values decided at one height) and NotStuck
// (the undecided height still has T honest online members and no honest lock conflict, so a fresh
// round with the proposal (v*, r*) of the highest lock would let every honest member prevote it).
// Random simulation is evidence and not proof; every violation listed is shown by a fixed witness.
// The seed, the stateless execution witness, aggregation and slashing are outside the model.
module hlutkesti {
  const W: int            // wallets on the eligibility roll
  const BYZ: Set[int]     // the attacker's wallets
  const OFFLINE: Set[int] // honest wallets that never take part
  const CSIZE: int        // expected committee size; T is taken from it
  const SIZES: Set[int]   // the sizes a draw may produce
  const CAP: int          // the most attacker members a fair draw is assumed to hold
  const EXACT: bool       // also require |C| + |C n BYZ| < 2T of every draw
  const FRESH: bool       // a NEW committee every round (the naive variant), else one per height
  const MAX_H: int        // heights 1 .. MAX_H

  pure val Wallets = 0.to(W - 1)
  pure val Honest = Wallets.exclude(BYZ)
  pure val Online = Honest.exclude(OFFLINE)
  pure val T = CSIZE * 2 / 3 + 1
  pure val NIL = -1
  pure val SKIP = 2
  pure val Values = Set(0, 1, SKIP)
  pure val Heights = 1.to(MAX_H)
  pure val Rounds = 0.to(2)

  // Every committee the fairness assumption admits.
  pure val Draws = Wallets.powerset().filter(c => and {
    SIZES.contains(c.size()),
    c.intersect(BYZ).size() <= CAP,
    not(EXACT) or c.size() + c.intersect(BYZ).size() < 2 * T,
  })

  var comm: (int, int) -> Set[int]            // (height, round) -> committee
  var opened: Set[int]
  var proposals: Set[(int, int, int, int)]    // (height, round, value, valid round or -1)
  var prevotes: Set[(int, int, int, int)]     // (height, round, member, value or NIL)
  var precommits: Set[(int, int, int, int)]
  var rnd: (int, int) -> int                  // (member, height) -> its round
  var lockV: (int, int) -> int                // (member, height) -> locked value, NIL for none
  var lockR: (int, int) -> int                // (member, height) -> locked round, -1 for none

  // ---- helpers ------------------------------------------------------------------------------

  def members(h: int, r: int): Set[int] = if (comm.keys().contains((h, r))) comm.get((h, r)) else Set()

  def votersFor(vs: Set[(int, int, int, int)], h: int, r: int, v: int): Set[int] =
    vs.filter(x => x._1 == h and x._2 == r and x._4 == v).map(x => x._3).intersect(members(h, r))

  def polka(h: int, r: int, v: int): bool = v != NIL and votersFor(prevotes, h, r, v).size() >= T

  def decidedAt(h: int): Set[int] =
    Values.filter(v => Rounds.exists(r => votersFor(precommits, h, r, v).size() >= T))

  def hasVoted(vs: Set[(int, int, int, int)], h: int, r: int, m: int): bool =
    vs.exists(x => x._1 == h and x._2 == r and x._3 == m)

  // Tendermint's prevote rule: a fresh proposal only if unlocked or locked on it; a proposal
  // carrying a polka from round vr only if the member's lock is no later than vr, or on that value.
  def prevoteAllowed(m: int, h: int, r: int, v: int): bool =
    v == NIL or proposals.exists(p => and {
      p._1 == h, p._2 == r, p._3 == v,
      if (p._4 == -1) lockR.get((m, h)) == -1 or lockV.get((m, h)) == v
      else and { polka(h, p._4, v), lockR.get((m, h)) <= p._4 or lockV.get((m, h)) == v },
    })

  // ---- actions ------------------------------------------------------------------------------

  action init = all {
    comm' = Map(),
    opened' = Set(),
    proposals' = Set(),
    prevotes' = Set(),
    precommits' = Set(),
    rnd' = tuples(Wallets, Heights).mapBy(_ => 0),
    lockV' = tuples(Wallets, Heights).mapBy(_ => NIL),
    lockR' = tuples(Wallets, Heights).mapBy(_ => -1),
  }

  // Height h may open once h - 1 is decided.
  def canOpen(h: int): bool = and {
    Heights.contains(h),
    not(opened.contains(h)),
    h == 1 or decidedAt(h - 1) != Set(),
  }

  // Open height h with the committees d0, d1, d2 for its rounds (one committee for all three
  // unless FRESH).
  action openWith(h: int, d0: Set[int], d1: Set[int], d2: Set[int]): bool = all {
    canOpen(h),
    Draws.contains(d0), Draws.contains(d1), Draws.contains(d2),
    comm' = comm.put((h, 0), d0).put((h, 1), if (FRESH) d1 else d0).put((h, 2), if (FRESH) d2 else d0),
    opened' = opened.union(Set(h)),
    proposals' = proposals, prevotes' = prevotes, precommits' = precommits,
    rnd' = rnd, lockV' = lockV, lockR' = lockR,
  }

  // The guard comes BEFORE the draws: the simulator backtracks over a failed nondet, and three
  // draws behind a false guard would be tried in every combination.
  action open(h: int): bool = all {
    canOpen(h),
    {
      nondet d0 = Draws.oneOf()
      nondet d1 = Draws.oneOf()
      nondet d2 = Draws.oneOf()
      openWith(h, d0, d1, d2)
    },
  }

  action propose(h: int, r: int, v: int, vr: int): bool = all {
    opened.contains(h), Rounds.contains(r), Values.contains(v), vr >= -1, vr < r,
    proposals' = proposals.union(Set((h, r, v, vr))),
    comm' = comm, opened' = opened, prevotes' = prevotes, precommits' = precommits,
    rnd' = rnd, lockV' = lockV, lockR' = lockR,
  }

  action prevote(m: int, h: int, v: int): bool = {
    val r = rnd.get((m, h))
    all {
      opened.contains(h), Online.contains(m), members(h, r).contains(m),
      not(hasVoted(prevotes, h, r, m)),
      prevoteAllowed(m, h, r, v),
      prevotes' = prevotes.union(Set((h, r, m, v))),
      comm' = comm, opened' = opened, proposals' = proposals, precommits' = precommits,
      rnd' = rnd, lockV' = lockV, lockR' = lockR,
    }
  }

  // A member precommits a value only on a polka for it in its round, and locks on it there.
  action precommit(m: int, h: int, v: int): bool = {
    val r = rnd.get((m, h))
    all {
      opened.contains(h), Online.contains(m), members(h, r).contains(m),
      hasVoted(prevotes, h, r, m), not(hasVoted(precommits, h, r, m)),
      v == NIL or polka(h, r, v),
      precommits' = precommits.union(Set((h, r, m, v))),
      lockV' = if (v != NIL) lockV.set((m, h), v) else lockV,
      lockR' = if (v != NIL) lockR.set((m, h), r) else lockR,
      comm' = comm, opened' = opened, proposals' = proposals, prevotes' = prevotes, rnd' = rnd,
    }
  }

  // A member leaves a round once it has precommitted in it, or at once if it is not on its committee.
  action nextRound(m: int, h: int): bool = {
    val r = rnd.get((m, h))
    all {
      opened.contains(h), Honest.contains(m), r < 2,
      hasVoted(precommits, h, r, m) or not(members(h, r).contains(m)),
      rnd' = rnd.set((m, h), r + 1),
      comm' = comm, opened' = opened, proposals' = proposals, prevotes' = prevotes,
      precommits' = precommits, lockV' = lockV, lockR' = lockR,
    }
  }

  action byzPrevote(m: int, h: int, r: int, v: int): bool = all {
    opened.contains(h), BYZ.contains(m), members(h, r).contains(m), Values.contains(v),
    prevotes' = prevotes.union(Set((h, r, m, v))),
    comm' = comm, opened' = opened, proposals' = proposals, precommits' = precommits,
    rnd' = rnd, lockV' = lockV, lockR' = lockR,
  }

  action byzPrecommit(m: int, h: int, r: int, v: int): bool = all {
    opened.contains(h), BYZ.contains(m), members(h, r).contains(m), Values.contains(v),
    precommits' = precommits.union(Set((h, r, m, v))),
    comm' = comm, opened' = opened, proposals' = proposals, prevotes' = prevotes,
    rnd' = rnd, lockV' = lockV, lockR' = lockR,
  }

  // The step picks an action kind, then its parameters from the choices that are ENABLED, guard
  // first: the simulator backtracks over a failed nondet, and picking blind among every member,
  // height, round and value makes almost every pick fail.
  def prevoteChoices: Set[(int, int, int)] =
    tuples(Online, opened, Values.union(Set(NIL))).filter(t => {
      val r = rnd.get((t._1, t._2))
      and {
        members(t._2, r).contains(t._1),
        not(hasVoted(prevotes, t._2, r, t._1)),
        prevoteAllowed(t._1, t._2, r, t._3),
      }
    })

  def precommitChoices: Set[(int, int, int)] =
    tuples(Online, opened, Values.union(Set(NIL))).filter(t => {
      val r = rnd.get((t._1, t._2))
      and {
        members(t._2, r).contains(t._1),
        hasVoted(prevotes, t._2, r, t._1),
        not(hasVoted(precommits, t._2, r, t._1)),
        t._3 == NIL or polka(t._2, r, t._3),
      }
    })

  def nextChoices: Set[(int, int)] =
    tuples(Honest, opened).filter(t => {
      val r = rnd.get((t._1, t._2))
      r < 2 and (hasVoted(precommits, t._2, r, t._1) or not(members(t._2, r).contains(t._1)))
    })

  def byzChoices: Set[(int, int, int)] =
    tuples(BYZ, opened, Rounds).filter(t => members(t._2, t._3).contains(t._1))

  action step = any {
    all { Heights.exists(h => canOpen(h)), { nondet h = Heights.filter(h => canOpen(h)).oneOf() open(h) } },
    all {
      opened != Set(),
      {
        nondet h = opened.oneOf()
        nondet r = Rounds.oneOf()
        nondet v = Values.oneOf()
        nondet vr = Set(-1, 0, 1).filter(x => x < r).oneOf()
        propose(h, r, v, vr)
      },
    },
    all { prevoteChoices != Set(), { nondet t = prevoteChoices.oneOf() prevote(t._1, t._2, t._3) } },
    all { precommitChoices != Set(), { nondet t = precommitChoices.oneOf() precommit(t._1, t._2, t._3) } },
    all { nextChoices != Set(), { nondet t = nextChoices.oneOf() nextRound(t._1, t._2) } },
    all {
      byzChoices != Set(),
      { nondet t = byzChoices.oneOf() nondet v = Values.oneOf() byzPrevote(t._1, t._2, t._3, v) },
    },
    all {
      byzChoices != Set(),
      { nondet t = byzChoices.oneOf() nondet v = Values.oneOf() byzPrecommit(t._1, t._2, t._3, v) },
    },
  }

  // ---- properties ---------------------------------------------------------------------------

  // No two values decided at one height. With sequential heights this is "decided blocks lie on one
  // chain", and it is the only safety property finality has to give.
  val Agreement = Heights.forall(h => decidedAt(h).size() <= 1)

  // The honest locks at the highest locked round all name one value.
  def locksAgree(h: int): bool = {
    val locked = members(h, 0).intersect(Honest).filter(m => lockR.get((m, h)) >= 0)
    val top = locked.fold(-1, (a, m) => if (lockR.get((m, h)) > a) lockR.get((m, h)) else a)
    locked.filter(m => lockR.get((m, h)) == top).map(m => lockV.get((m, h))).size() <= 1
  }

  // An open, undecided height can still be decided: T honest members of its committee take part,
  // and no two honest locks conflict at the highest locked round. Then a round whose proposal is
  // the value v* of the highest lock, carrying its polka round r*, lets every honest member prevote
  // v* (a lower lock unlocks on r* >= its round; a lock at r* is on v*), and they decide it. One
  // committee per height only; the FRESH variant is checked for safety alone.
  val NotStuck = opened.forall(h => decidedAt(h) != Set() or and {
    members(h, 0).intersect(Online).size() >= T,
    locksAgree(h),
  })

  val Safety = Agreement

  action stutter: bool = all {
    comm' = comm, opened' = opened, proposals' = proposals, prevotes' = prevotes,
    precommits' = precommits, rnd' = rnd, lockV' = lockV, lockR' = lockR,
  }

  // ---- witnesses ----------------------------------------------------------------------------

  // A captured committee: two of four members are the attacker's (2 >= 2T - n = 2). A Byzantine
  // proposer offers both blocks; one honest member prevotes each; the attacker votes for both.
  // Two polkas, two decisions, one height. This is the event the simulation prices per block.
  run capturedCommitteeWitness =
    init
      .then(openWith(1, Set(0, 1, 4, 5), Set(0, 1, 4, 5), Set(0, 1, 4, 5)))
      .then(propose(1, 0, 0, -1))
      .then(propose(1, 0, 1, -1))
      .then(prevote(0, 1, 0))
      .then(prevote(1, 1, 1))
      .then(byzPrevote(4, 1, 0, 0))
      .then(byzPrevote(4, 1, 0, 1))
      .then(byzPrevote(5, 1, 0, 0))
      .then(byzPrevote(5, 1, 0, 1))
      .then(precommit(0, 1, 0))
      .then(precommit(1, 1, 1))
      .then(byzPrecommit(4, 1, 0, 0))
      .then(byzPrecommit(4, 1, 0, 1))
      .then(byzPrecommit(5, 1, 0, 0))
      .then(byzPrecommit(5, 1, 0, 1))
      .then(all { assert(not(Agreement)), assert(decidedAt(1) == Set(0, 1)), stutter })

  // Private selection: a committee drawn LARGER than expected (5 where CSIZE = 4, so T = 3) holding
  // ONE attacker member, within the cap that is safe at the expected size. Two quorums of 3 out of
  // 5 overlap in one member, and that member is the attacker's. The fixed-size bound "B < n/3" does
  // not carry over to a draw whose size varies; the exact criterion |C| + B < 2T does.
  run oversizedCommitteeWitness =
    init
      .then(openWith(1, Set(0, 1, 2, 3, 5), Set(0, 1, 2, 3, 5), Set(0, 1, 2, 3, 5)))
      .then(propose(1, 0, 0, -1))
      .then(propose(1, 0, 1, -1))
      .then(prevote(0, 1, 0))
      .then(prevote(1, 1, 0))
      .then(prevote(2, 1, 1))
      .then(prevote(3, 1, 1))
      .then(byzPrevote(5, 1, 0, 0))
      .then(byzPrevote(5, 1, 0, 1))
      .then(precommit(0, 1, 0))
      .then(precommit(1, 1, 0))
      .then(precommit(2, 1, 1))
      .then(precommit(3, 1, 1))
      .then(byzPrecommit(5, 1, 0, 0))
      .then(byzPrecommit(5, 1, 0, 1))
      .then(all {
        assert(not(Agreement)),
        assert(members(1, 0).intersect(BYZ).size() == 1),
        stutter,
      })

  // The naive variant, a fresh committee every ROUND: {0,1,2,3} decides block 0 in round 0; the
  // round-1 committee {4,5,6,7} never voted at this height, holds no lock, has not yet received the
  // decision, and decides block 1. Every member honest. A lock binds the member that took it, so
  // the committee that holds the locks has to be the one that votes next: one committee per height.
  run freshRoundsWitness =
    init
      .then(openWith(1, Set(0, 1, 2, 3), Set(4, 5, 6, 7), Set(0, 1, 2, 3)))
      .then(propose(1, 0, 0, -1))
      .then(prevote(0, 1, 0))
      .then(prevote(1, 1, 0))
      .then(prevote(2, 1, 0))
      .then(precommit(0, 1, 0))
      .then(precommit(1, 1, 0))
      .then(precommit(2, 1, 0))
      .then(nextRound(4, 1))
      .then(nextRound(5, 1))
      .then(nextRound(6, 1))
      .then(propose(1, 1, 1, -1))
      .then(prevote(4, 1, 1))
      .then(prevote(5, 1, 1))
      .then(prevote(6, 1, 1))
      .then(precommit(4, 1, 1))
      .then(precommit(5, 1, 1))
      .then(precommit(6, 1, 1))
      .then(all { assert(not(Agreement)), assert(BYZ == Set()), stutter })

  // One committee per height, the same opening: block 0 is decided in round 0 by {0, 1, 2}, who
  // lock on it. In round 1 a fresh proposal of block 1 finds them locked: they may only prevote
  // NIL, and member 3 alone cannot make a polka. Nothing conflicting can be decided.
  run sameCommitteeLocksWitness =
    init
      .then(openWith(1, Set(0, 1, 2, 3), Set(0, 1, 2, 3), Set(0, 1, 2, 3)))
      .then(propose(1, 0, 0, -1))
      .then(prevote(0, 1, 0))
      .then(prevote(1, 1, 0))
      .then(prevote(2, 1, 0))
      .then(precommit(0, 1, 0))
      .then(precommit(1, 1, 0))
      .then(precommit(2, 1, 0))
      .then(nextRound(0, 1))
      .then(propose(1, 1, 1, -1))
      .then(all {
        assert(decidedAt(1) == Set(0)),
        assert(not(prevoteAllowed(0, 1, 1, 1))),
        assert(not(prevoteAllowed(1, 1, 1, 1))),
        assert(not(prevoteAllowed(2, 1, 1, 1))),
        assert(prevoteAllowed(3, 1, 1, 1)),
        assert(Agreement),
        stutter,
      })

  // Lock and unlock (liveness). Committee {0, 1, 2, 5}, member 5 the attacker's. Round 0: a polka
  // for block 0 forms, only member 0 sees it in time and precommits (locks 0@0); no decision.
  // Round 1: a fresh proposal of block 1; member 0 must prevote NIL, 1 and 2 and the attacker
  // prevote 1, a polka for 1; 1 and 2 precommit and lock 1@1; the attacker goes silent; no
  // decision. Round 2: block 1 proposed WITH its round-1 polka: member 0's lock (round 0) is
  // older, it unlocks, and {0, 1, 2} decide block 1 without the attacker.
  run unlockLivenessWitness =
    init
      .then(openWith(1, Set(0, 1, 2, 5), Set(0, 1, 2, 5), Set(0, 1, 2, 5)))
      .then(propose(1, 0, 0, -1))
      .then(prevote(0, 1, 0))
      .then(prevote(1, 1, 0))
      .then(prevote(2, 1, NIL))
      .then(byzPrevote(5, 1, 0, 0))
      .then(precommit(0, 1, 0))
      .then(precommit(1, 1, NIL))
      .then(precommit(2, 1, NIL))
      .then(nextRound(0, 1))
      .then(nextRound(1, 1))
      .then(nextRound(2, 1))
      .then(propose(1, 1, 1, -1))
      .then(prevote(0, 1, NIL))
      .then(prevote(1, 1, 1))
      .then(prevote(2, 1, 1))
      .then(byzPrevote(5, 1, 1, 1))
      .then(precommit(0, 1, NIL))
      .then(precommit(1, 1, 1))
      .then(precommit(2, 1, 1))
      .then(all { assert(decidedAt(1) == Set()), assert(NotStuck), stutter })
      .then(nextRound(0, 1))
      .then(nextRound(1, 1))
      .then(nextRound(2, 1))
      .then(propose(1, 2, 1, 1))
      .then(prevote(0, 1, 1))
      .then(prevote(1, 1, 1))
      .then(prevote(2, 1, 1))
      .then(precommit(0, 1, 1))
      .then(precommit(1, 1, 1))
      .then(precommit(2, 1, 1))
      .then(all { assert(decidedAt(1) == Set(1)), assert(Agreement), stutter })

  // A height may decide SKIP (no block), and the next height opens on it.
  run skipThenNextHeightWitness =
    init
      .then(openWith(1, Set(0, 1, 2, 3), Set(0, 1, 2, 3), Set(0, 1, 2, 3)))
      .then(propose(1, 0, SKIP, -1))
      .then(prevote(0, 1, SKIP))
      .then(prevote(1, 1, SKIP))
      .then(prevote(2, 1, SKIP))
      .then(precommit(0, 1, SKIP))
      .then(precommit(1, 1, SKIP))
      .then(precommit(2, 1, SKIP))
      .then(openWith(2, Set(0, 1, 3, 5), Set(0, 1, 3, 5), Set(0, 1, 3, 5)))
      .then(propose(2, 0, 0, -1))
      .then(prevote(0, 2, 0))
      .then(prevote(1, 2, 0))
      .then(prevote(3, 2, 0))
      .then(precommit(0, 2, 0))
      .then(precommit(1, 2, 0))
      .then(precommit(3, 2, 0))
      .then(all {
        assert(decidedAt(1) == Set(SKIP)),
        assert(decidedAt(2) == Set(0)),
        assert(Agreement),
        stutter,
      })

  // Too few members take part: a committee of four holding two offline honest wallets and one of
  // the attacker's has one honest online member, below T = 3. The height cannot be decided until
  // they return; the chain goes on producing and finality waits. The simulation prices this.
  run offlineStallWitness =
    init
      .then(openWith(1, Set(0, 2, 3, 5), Set(0, 2, 3, 5), Set(0, 2, 3, 5)))
      .then(all { assert(not(NotStuck)), assert(Agreement), stutter })
}

// ---- instances (expected committee 4, T = 3; see spec/formal/README.md for the scaling) -------

// The recommended shape: one committee per height, fixed size, the attacker holding a THIRD of
// the roll (2 of 6) but at most one place in any committee (the fair-draw assumption).
module hlutFixed {
  import hlutkesti(W = 6, BYZ = Set(4, 5), OFFLINE = Set(), CSIZE = 4, SIZES = Set(4), CAP = 1,
    EXACT = false, FRESH = false, MAX_H = 2).*
}

// The same, with a committee the assumption does not hold for: two attacker places of four.
module hlutCaptured {
  import hlutkesti(W = 6, BYZ = Set(4, 5), OFFLINE = Set(), CSIZE = 4, SIZES = Set(4), CAP = 2,
    EXACT = false, FRESH = false, MAX_H = 2).*
}

// Private selection: the size varies around the expected 4, the cap is the one safe at size 4.
module hlutVrfSizes {
  import hlutkesti(W = 6, BYZ = Set(5), OFFLINE = Set(), CSIZE = 4, SIZES = Set(3, 4, 5), CAP = 1,
    EXACT = false, FRESH = false, MAX_H = 2).*
}

// Private selection under the exact criterion |C| + B < 2T: safe whatever the size.
module hlutVrfExact {
  import hlutkesti(W = 6, BYZ = Set(4, 5), OFFLINE = Set(), CSIZE = 4, SIZES = Set(3, 4, 5), CAP = 2,
    EXACT = true, FRESH = false, MAX_H = 2).*
}

// The naive variant: a fresh committee every round, every wallet honest.
module hlutFresh {
  import hlutkesti(W = 8, BYZ = Set(), OFFLINE = Set(), CSIZE = 4, SIZES = Set(4), CAP = 0,
    EXACT = false, FRESH = true, MAX_H = 1).*
}

// Two honest wallets of six never take part.
module hlutOffline {
  import hlutkesti(W = 6, BYZ = Set(5), OFFLINE = Set(2, 3), CSIZE = 4, SIZES = Set(4), CAP = 1,
    EXACT = false, FRESH = false, MAX_H = 2).*
}
