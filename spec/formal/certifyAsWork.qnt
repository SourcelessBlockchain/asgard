// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

// Certify-as-work: whether a producer seals a block early because a height is certifiable.
//
// It exists in the code, as production policy and not as a consensus rule:
//   hasCertifiableWork        src/core/blockchain.ts:12193-12218  (false unless rule version 6 is in
//                             force at the next height; true only when the lowest record-carrying
//                             height above the certified line and inside the attestation window is
//                             covered by the certificate the producer would build)
//   committeeCountReachedFrom src/core/blockchain.ts:12227-12240  (a count of committee names first)
//   buildFinalityCertificate  src/core/blockchain.ts:12136-12169  (the HIGHEST certifiable height in
//                             (certifiedFloor, newHeight - 1], floored at the attestation window)
//   blockCarriesRecords       src/core/blockchain.ts:1119-1125    (a certificate is not content)
//   hasSealableWork           src/core/blockchain.ts:5500-5507    (records, identities, mempool, or
//                             certifiable work)
//   ATTESTATION_WINDOW_BLOCKS src/core/blockchain.ts:1091         (Logberg block.attestationWindowBlocks = 8)
//   the heartbeat             src/core/heartbeat.ts               (an idle leader seals an empty block
//                             once the head is producer.heartbeatMs old, 60 s by default)
//
// Abstraction. One chain with rule version 6 in force from height 1, no forks (fork choice is
// norn.qnt's and skuld.qnt's business). A height's signatures are a count of committee members.
// Records arrive whenever the environment submits them. A signature may arrive for any block still
// inside the attestation window of the head (collectableBlock, blockchain.ts:11405-11413), and may
// never arrive (freshness, loss).
module certifyAsWork {
  const N: int              // committee size (scaled)
  const WINDOW: int         // ATTESTATION_WINDOW_BLOCKS (8 on the chain)
  const MAX_HEIGHT: int
  const HEARTBEAT: bool     // whether the idle heartbeat is on (it is; a test may switch it off)

  pure val T = N * 2 / 3 + 1
  // Every range is over this constant set, filtered: Apalache needs constant integer ranges.
  pure val Heights = 0.to(MAX_HEIGHT)

  type Blk = { content: bool, certH: int }

  var chain: int -> Blk
  var sigs: int -> int          // height -> committee signatures held
  var floor: int                // certifiedFloor
  var pending: bool             // records waiting to be sealed
  var contentBlocks: int        // blocks sealed carrying records
  var certOnlySeals: int        // blocks sealed ONLY because of certify-as-work
  var heartbeats: int           // heartbeat blocks sealed after GST
  var gst: bool                 // after GST every new block is signed by the whole committee

  def top: int = chain.keys().fold(0, (a, h) => if (h > a) h else a)

  // buildFinalityCertificate(next): highest h in [max(floor + 1, next - 1 - WINDOW), next - 1] with
  // a quorum, or -1.
  def certFor(nextH: int): int = {
    val windowFloor = nextH - 1 - WINDOW
    val lo = if (floor + 1 > windowFloor) floor + 1 else windowFloor
    Heights.filter(h => h >= lo and h <= nextH - 1 and h >= 1 and sigs.get(h) >= T).fold(-1, (a, h) => if (h > a) h else a)
  }

  // hasCertifiableWork (blockchain.ts:12193-12218).
  def certifiableWork: bool = {
    val nextH = top + 1
    val windowFloor = nextH - 1 - WINDOW
    val from0 = if (floor + 1 > windowFloor) floor + 1 else windowFloor
    val from = if (from0 < 0) 0 else from0
    val contentHeights = Heights.filter(h => h >= from and h <= nextH - 1 and h >= 1 and chain.get(h).content)
    if (contentHeights == Set()) false
    else {
      val lowest = contentHeights.fold(MAX_HEIGHT + 1, (a, h) => if (h < a) h else a)
      val counted = Heights.filter(h => h >= lowest and h <= nextH - 1).exists(h => sigs.get(h) >= T)
      counted and certFor(nextH) >= lowest
    }
  }

  // A block sealed at top + 1. `why` says which work it was sealed for.
  action seal(why: str): bool = {
    val nextH = top + 1
    val c = certFor(nextH)
    val newFloor = if (c > floor) c else floor
    val carries = pending
    val work = certifiableWork
    val forRecords = why == "records"
    val forCertify = why == "certify"
    val forHeartbeat = why == "heartbeat"
    val allowed = (forRecords and carries)
      or (forCertify and not(carries) and work)
      or (forHeartbeat and HEARTBEAT and not(carries) and not(work))
    all {
      nextH <= MAX_HEIGHT,
      allowed,
      chain' = chain.put(nextH, { content: carries, certH: c }),
      sigs' = sigs.put(nextH, if (gst) N else 0),
      floor' = newFloor,
      pending' = false,
      contentBlocks' = contentBlocks + (if (carries) 1 else 0),
      certOnlySeals' = certOnlySeals + (if (forCertify) 1 else 0),
      heartbeats' = heartbeats + (if (forHeartbeat and gst) 1 else 0),
      gst' = gst,
    }
  }

  action submit: bool = all {
    not(pending), top < MAX_HEIGHT,
    pending' = true,
    chain' = chain, sigs' = sigs, floor' = floor, contentBlocks' = contentBlocks,
    certOnlySeals' = certOnlySeals, heartbeats' = heartbeats, gst' = gst,
  }

  action sign(h: int): bool = all {
    h >= 1, h <= top, h >= top - WINDOW, sigs.get(h) < N,
    sigs' = sigs.set(h, sigs.get(h) + 1),
    chain' = chain, floor' = floor, pending' = pending, contentBlocks' = contentBlocks,
    certOnlySeals' = certOnlySeals, heartbeats' = heartbeats, gst' = gst,
  }

  action enterGst: bool = all {
    not(gst),
    gst' = true,
    // From here on every NEW block is signed by the whole committee as it is sealed. A block
    // sealed before GST whose signatures were lost stays unsigned: a seat signs only a FRESH block
    // (attestability, blockchain.ts:11419-11429), and a late block is stale by the time it arrives.
    sigs' = sigs,
    chain' = chain, floor' = floor, pending' = pending, contentBlocks' = contentBlocks,
    certOnlySeals' = certOnlySeals, heartbeats' = heartbeats,
  }

  action init = all {
    chain' = Map(0 -> { content: false, certH: -1 }),
    sigs' = Map(0 -> 0),
    floor' = -1,
    pending' = false,
    contentBlocks' = 0,
    certOnlySeals' = 0,
    heartbeats' = 0,
    gst' = false,
  }

  action step = {
    nondet h = 1.to(MAX_HEIGHT).oneOf()
    any { seal("records"), seal("certify"), seal("heartbeat"), submit, sign(h), enterGst }
  }

  // ---- invariants ---------------------------------------------------------------------------

  // Termination: every block sealed for certify-as-work alone raises the certified line past at
  // least one record-carrying block, so there are never more of them than record-carrying blocks.
  // A certificate-only block is not content, so it is never itself a reason to seal another.
  val CertifyAsWorkTerminates = certOnlySeals <= contentBlocks

  // Termination, stated on an idle chain: once nothing is pending and every block is signed, the
  // producer finds no certifiable work after at most one certify-as-work block.
  val IdleChainGoesQuiet =
    (not(pending) and gst and chain.keys().forall(h => h == 0 or sigs.get(h) == N) and certifiableWork)
      implies chain.keys().exists(h => h >= 1 and h > floor and chain.get(h).content)

  // Liveness, bounded: after GST, in a quiet state (nothing pending, no certifiable work) that the
  // heartbeat has had two turns to reach, every record-carrying block is at or below the certified
  // line. With the heartbeat on this holds: a heartbeat block is signed, the nextH one carries its
  // certificate, and that certificate covers every height below it. With HEARTBEAT = false it is
  // expected to FAIL: a record block whose signatures were lost before GST and that has left the
  // window is never certified, because certify-as-work only looks inside the window and nothing
  // else seals.
  val RecordsEventuallyCertified =
    (gst and not(pending) and not(certifiableWork) and heartbeats >= (if (HEARTBEAT) 2 else 0))
      implies chain.keys().forall(h => not(chain.get(h).content) or h <= floor)


  // ---- scripted witnesses (quint test) ------------------------------------------------------

  // Records sealed at 1 and signed by the whole committee: that is work, a certificate-only block
  // at 2 certifies 1, and once 2 is signed too nothing is work any more.
  run certifyThenQuietWitness =
    init
      .then(submit)
      .then(seal("records"))
      .then(4.reps(_ => sign(1)))
      .then(all { assert(certifiableWork), seal("certify") })
      .then(4.reps(_ => sign(2)))
      .then(all {
        assert(floor == 1),
        assert(not(certifiableWork)),
        assert(certOnlySeals == 1 and contentBlocks == 1),
        chain' = chain, sigs' = sigs, floor' = floor, pending' = pending, contentBlocks' = contentBlocks,
        certOnlySeals' = certOnlySeals, heartbeats' = heartbeats, gst' = gst,
      })

  // No heartbeat: records sealed at 1 lose their signatures (the block arrives stale), GST comes,
  // and nothing is ever sealed again, so height 1 is never certified.
  run strandedWithoutHeartbeatWitness =
    init
      .then(submit)
      .then(seal("records"))
      .then(enterGst)
      .then(all {
        assert(not(certifiableWork)),
        assert(not(RecordsEventuallyCertified) == not(HEARTBEAT)),
        chain' = chain, sigs' = sigs, floor' = floor, pending' = pending, contentBlocks' = contentBlocks,
        certOnlySeals' = certOnlySeals, heartbeats' = heartbeats, gst' = gst,
      })
}

module cawChecked {
  import certifyAsWork(N = 4, WINDOW = 2, MAX_HEIGHT = 8, HEARTBEAT = true).*
}

module cawNoHeartbeat {
  import certifyAsWork(N = 4, WINDOW = 2, MAX_HEIGHT = 8, HEARTBEAT = false).*
}
