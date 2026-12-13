// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

// Skuld: the reorg bound one honest node applies, and the finality lines that feed it.
//
// Modelled from the code:
//   SkuldResolver.resolve          src/core/skuld.ts:1196-1339
//     finality first               src/core/skuld.ts:1241-1262  (refuse iff forkHeight < finalHeight
//                                                                 AND forkHeight < irreversible)
//     forkHeight                   src/core/skuld.ts:1232       (first block's height - 1)
//     irreversible line            src/core/skuld.ts:1210       (irreversibleFloor thunk, else finalHeight)
//   SkuldResolver.finalizedHeight  src/core/skuld.ts:1571-1592  (head - depth + 1, the one-block gap fix at
//                                                                 :1576-1583, ratcheted on finalizedFloor :1590)
//   BlockchainCore.finalizedHeight src/core/blockchain.ts:10841-10861 (depth ratchet; certifiedFloor under v6)
//   BlockchainCore.irreversibleHeight src/core/blockchain.ts:10892-10904 (quorum line; certifiedFloor under v6)
//   BlockchainCore wiring          src/core/blockchain.ts:5438-5443 (finalizedFloor and irreversibleFloor thunks)
//   BlockchainCore.finalityStatus  src/core/blockchain.ts:12087-12105 (what a node REPORTS as final)
//   noteCertifiedBlock             src/core/blockchain.ts:12426-12436 (certified floor ratchets on apply)
//   tryBestFork floor adoption     src/core/blockchain.ts:10524-10539 (max(own, trial) since the F2 fix;
//                                                                 the trial's floor taken whole before it)
//
// Abstraction. One honest node. Its chain is a map height -> block id. A competing branch is any
// fork point on the chain and any length; whether it wins fork choice is left nondeterministic,
// because the reorg bound must hold whatever `compareBranches` answers (norn.qnt checks the order
// itself). Block ids are fresh integers, so "rewritten" means "a different id at that height".
// Whether a quorum was measured at the depth line (pre-v6) is nondeterministic at every step.
module skuld {
  const MAX_HEIGHT: int
  const DEPTHS: Set[int]      // governable requiredConfirmations values (12 on the chain, scaled down)
  // 0: no irreversibleFloor thunk (Skuld refuses on the depth line; the pre-2026-10-10 behaviour
  //    and every caller that measures no quorum, skuld.ts:1210)
  // 1: the quorum line (pre-v6 BlockchainCore, blockchain.ts:10892-10904)
  // 2: the certificate line (rule version 6, blockchain.ts:10847 and :10897)
  const MODE: int
  // true = the code today: deepest final is head - depth + 1 (skuld.ts:1584).
  // false = the retired formula head - depth, the one-block final gap (skuld.ts:1578-1583).
  const GAP_FIXED: bool
  // true = Skuld reads the chain's ratchet through finalizedFloor (skuld.ts:1590);
  // false = the retired resolver that recomputed from the live depth only (skuld.ts:285-294).
  const RATCHET_SHARED: bool
  // true = the code before the F2 fix: after a reorg the certified floor was the TRIAL core's, which
  // replays the rebuilt chain from genesis (blockchain.ts:10387-10462) and so only counts
  // certificates the new chain itself carries. false = the code today: max(own, trial), a ratchet
  // that a reorg never lowers (blockchain.ts:10539).
  const FLOOR_FROM_TRIAL: bool

  type State = {
    chain: int -> int,
    certAt: int -> int,      // height -> height the block there certifies (-1 none)
    head: int,
    nextId: int,
    depth: int,
    finalizedFloor: int,     // BlockchainCore.finalizedFloor (depth ratchet)
    irreversibleFloor: int,  // BlockchainCore.irreversibleFloor (quorum ratchet)
    certifiedFloor: int,     // BlockchainCore.certifiedFloor (v6)
    everIrreversible: Set[(int, int)],
    everReportedFinal: Set[(int, int)],
    lastReorgFork: int,
  }

  var s: State

  pure def max2(a: int, b: int): int = if (a > b) a else b

  // Every range is over this constant set, filtered: Apalache needs constant integer ranges.
  pure val Heights = 0.to(MAX_HEIGHT)

  // skuld.ts:1584-1585 (and the retired head - depth).
  pure def depthLine(top: int, depth: int): int = {
    val deepest = if (GAP_FIXED) top - depth + 1 else top - depth
    if (deepest > 0) deepest else -1
  }

  // BlockchainCore.finalizedHeight (blockchain.ts:10841-10861): certifiedFloor under v6, else the
  // depth ratchet. The depth ratchet itself always used head - depth + 1 on the chain side.
  pure def chainFinalized(st: State): int =
    if (MODE == 2) st.certifiedFloor else st.finalizedFloor

  // SkuldResolver.finalizedHeight (skuld.ts:1571-1592).
  pure def skuldFinalHeight(st: State): int = {
    val floor = if (RATCHET_SHARED) chainFinalized(st) else -1
    max2(depthLine(st.head, st.depth), floor)
  }

  // skuld.ts:1210, with the thunk BlockchainCore supplies (blockchain.ts:5443).
  pure def irreversible(st: State): int =
    if (MODE == 0) skuldFinalHeight(st)
    else if (MODE == 1) st.irreversibleFloor
    else st.certifiedFloor

  // BlockchainCore.finalityStatus (blockchain.ts:12087-12105): the heights this node reports final.
  pure def reportedFinalLine(st: State): int =
    if (MODE == 2) st.certifiedFloor
    else max2(chainFinalized(st), st.head - st.depth + 1)

  pure def pairsUpTo(chain: int -> int, line: int): Set[(int, int)] =
    chain.keys().filter(h => h <= line).map(h => (h, chain.get(h)))

  // Every step ends here: ratchet the chain's lines on the new state, then remember what the node
  // has called irreversible and final, so a later rewrite of any of it is visible.
  pure def settle(st: State, quorum: bool): State = {
    val cand = st.head - st.depth + 1
    val ff = max2(st.finalizedFloor, if (cand > 0) cand else -1)
    val irr = if (MODE == 1 and quorum and cand > st.irreversibleFloor) cand else st.irreversibleFloor
    val st2 = { ...st, finalizedFloor: ff, irreversibleFloor: irr }
    {
      ...st2,
      everIrreversible: st2.everIrreversible.union(pairsUpTo(st2.chain, irreversible(st2))),
      everReportedFinal: st2.everReportedFinal.union(pairsUpTo(st2.chain, reportedFinalLine(st2))),
    }
  }

  action init = all {
    s' = {
      chain: Map(0 -> 0),
      certAt: Map(0 -> -1),
      head: 0,
      nextId: 1,
      depth: DEPTHS.fold(1000, (a, d) => if (d < a) d else a),
      finalizedFloor: -1,
      irreversibleFloor: -1,
      certifiedFloor: -1,
      everIrreversible: Set(),
      everReportedFinal: Set(),
      lastReorgFork: -2,
    },
  }

  // A block on the head, with or without a certificate for an earlier height (v6 only).
  action extendWith(certFor: int, quorum: bool): bool = {
    val h = s.head + 1
    val certOk = certFor == -1 or (MODE == 2 and certFor >= 0 and certFor < h)
    val st = {
      ...s,
      chain: s.chain.put(h, s.nextId),
      certAt: s.certAt.put(h, certFor),
      head: h,
      nextId: s.nextId + 1,
      certifiedFloor: if (certFor > s.certifiedFloor) certFor else s.certifiedFloor,
    }
    all { h <= MAX_HEIGHT, certOk, s' = settle(st, quorum) }
  }

  // A competing branch forking at `fork` with `len` new blocks, offered to resolve(). Its first
  // block may carry a certificate for a height at or below the fork point (a block both chains
  // share). Whether it wins fork choice is the `wins` argument: the bound must hold either way.
  action offer(fork: int, len: int, branchCert: int, wins: bool, quorum: bool): bool = {
    val newHead = fork + len
    val finalHeight = skuldFinalHeight(s)
    val backed = fork < irreversible(s)
    val refused = fork < finalHeight and backed
    val adopt = not(refused) and wins
    val newChain = Heights.filter(h => h <= newHead).mapBy(h => if (h <= fork) s.chain.get(h) else s.nextId + (h - fork - 1))
    val newCertAt = Heights.filter(h => h <= newHead).mapBy(h =>
      if (h <= fork) s.certAt.get(h) else if (h == fork + 1 and MODE == 2) branchCert else -1)
    val trialFloor = newCertAt.keys().fold(-1, (a, h) => if (newCertAt.get(h) > a) newCertAt.get(h) else a)
    val floor = if (FLOOR_FROM_TRIAL or trialFloor > s.certifiedFloor) trialFloor else s.certifiedFloor
    val st = if (adopt) {
      ...s,
      chain: newChain,
      certAt: newCertAt,
      head: newHead,
      nextId: s.nextId + len,
      certifiedFloor: floor,
      lastReorgFork: fork,
    } else s
    all { fork <= s.head, len >= 1, newHead <= MAX_HEIGHT, branchCert <= fork, s' = settle(st, quorum) }
  }

  // Governance moves requiredConfirmations (the 12 -> 24 vote measured in skuld.ts:285-294).
  action govern(d: int, quorum: bool): bool = all { DEPTHS.contains(d), s' = settle({ ...s, depth: d }, quorum) }

  action step = {
    nondet quorum = Set(true, false).oneOf()
    nondet certFor = (-1).to(MAX_HEIGHT).oneOf()
    nondet fork = 0.to(MAX_HEIGHT).oneOf()
    nondet len = 1.to(MAX_HEIGHT).oneOf()
    nondet wins = Set(true, false).oneOf()
    nondet d = DEPTHS.oneOf()
    any { extendWith(certFor, quorum), offer(fork, len, certFor, wins, quorum), govern(d, quorum) }
  }

  // ---- invariants ---------------------------------------------------------------------------

  // The reorg bound: nothing this node ever treated as irreversible is rewritten.
  val ReorgBoundIrreversible = s.everIrreversible.forall(p => s.chain.get(p._1) == p._2)

  // The stronger promise: nothing this node ever REPORTED as final is rewritten.
  val ReportedFinalNeverRewritten = s.everReportedFinal.forall(p => s.chain.get(p._1) == p._2)

  // ---- scripted witnesses (quint test) ------------------------------------------------------

  // v6. Heights 1..3 sealed; the block at 3 carries the certificate for height 1, so the node's
  // floor is 1 and it reports 1 final. A branch forking at 2 is above the floor, wins, and carries
  // no certificate: the trial replays 0,1,2 and the new blocks and finds none. Taken from the trial
  // (before the F2 fix) the floor falls to -1 and a branch forking at 0 then rewrites height 1; kept
  // at max(own, trial) it stays 1 and that branch is refused.
  run trialFloorWitness =
    init
      .then(extendWith(-1, false))
      .then(extendWith(-1, false))
      .then(extendWith(1, false))
      .then(all { assert(s.certifiedFloor == 1), offer(2, 2, -1, true, false) })
      .then(all { assert(s.certifiedFloor == (if (FLOOR_FROM_TRIAL) -1 else 1)), offer(0, 5, -1, true, false) })
      .then(all {
        assert(ReorgBoundIrreversible == not(FLOOR_FROM_TRIAL)),
        assert(ReportedFinalNeverRewritten == not(FLOOR_FROM_TRIAL)),
        s' = s,
      })

  // Depth 2. Heights 1 and 2 sealed, so height 1 has two confirmations and is reported final
  // (blockchain.ts:12104). With the retired formula Skuld's final line is head - depth = 0, a branch
  // forking at 0 is not below it, and height 1 is rewritten. With head - depth + 1 it is refused.
  run oneBlockGapWitness =
    init
      .then(extendWith(-1, false))
      .then(extendWith(-1, false))
      .then(all { assert(s.everReportedFinal.contains((1, 1))), offer(0, 3, -1, true, false) })
      .then(all { assert(ReportedFinalNeverRewritten == GAP_FIXED), s' = s })
}

// The code today, no quorum thunk (a caller that measures nothing; also the trial cores).
module skuldDepthOnly {
  import skuld(MAX_HEIGHT = 6, DEPTHS = Set(2, 3), MODE = 0, GAP_FIXED = true, RATCHET_SHARED = true,
    FLOOR_FROM_TRIAL = false).*
}

// The code today, pre-v6 BlockchainCore: the quorum line refuses, the depth line reports.
module skuldQuorumLine {
  import skuld(MAX_HEIGHT = 6, DEPTHS = Set(2, 3), MODE = 1, GAP_FIXED = true, RATCHET_SHARED = true,
    FLOOR_FROM_TRIAL = false).*
}

// The code today under rule version 6: the certificate line both refuses and reports.
module skuldCertificateLine {
  import skuld(MAX_HEIGHT = 6, DEPTHS = Set(2, 3), MODE = 2, GAP_FIXED = true, RATCHET_SHARED = true,
    FLOOR_FROM_TRIAL = false).*
}

// Retired: rule version 6 before the F2 fix, the certified floor taken whole from the trial on a
// reorg. Expected to VIOLATE both reorg-bound invariants.
module skuldRetiredTrialFloor {
  import skuld(MAX_HEIGHT = 6, DEPTHS = Set(2, 3), MODE = 2, GAP_FIXED = true, RATCHET_SHARED = true,
    FLOOR_FROM_TRIAL = true).*
}

// Retired: the one-block final gap (skuld.ts:1576-1583), on a resolver that does not read the
// chain's ratchet, fixed depth.
module skuldRetiredGap {
  import skuld(MAX_HEIGHT = 6, DEPTHS = Set(2), MODE = 0, GAP_FIXED = false, RATCHET_SHARED = false,
    FLOOR_FROM_TRIAL = true).*
}

// Retired: the resolver that ignored the chain's ratchet (skuld.ts:285-294). Expected to VIOLATE.
module skuldRetiredNoRatchet {
  import skuld(MAX_HEIGHT = 6, DEPTHS = Set(2, 3), MODE = 0, GAP_FIXED = true, RATCHET_SHARED = false,
    FLOOR_FROM_TRIAL = true).*
}
