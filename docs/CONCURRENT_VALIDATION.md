<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# Concurrent validation, "frame in frame", and what more validators actually buy

**Status: analysis. Nothing below is applied.** No runtime code was changed, no host was touched,
nothing was restarted or deployed. Asgard is live and was not written to. Every figure is either a
measurement already recorded in this tree, dated and attributed there, or arithmetic over
constants in the code, and is labelled as which.

Date: 2026-10-07. Desk: architecture.

---

## 0. The five answers, before the evidence

1. **Single-leader-per-slot is deliberate, argued, and defended against the alternative in the
   source itself.** It is not a stage. `src/core/tyr.ts` exists *because* concurrent sealing was
   tried and broke the chain, and the file refuses even a backup leader on the ground that "a rule
   that lets somebody else seal in your slot is a rule that lets two nodes seal in one slot."
2. **"Frame in frame validation" does not exist in this tree, under that name or any synonym.**
   Zero occurrences of the phrase. `frame` here means one of two unrelated things: an SLNN wire
   frame, and a VM call frame. Neither is a validation concurrency mechanism. The nearest real
   things are named in §3 and none of them is what the phrase suggests.
3. **One mechanism does run concurrently across seats today: Valkyrie attestation.** All seats
   verify and sign the same block at the same time. It is real, it is on the hot path, and **it
   gates nothing** — finality is depth-based. Everything else on the list is reserved, designed,
   or arithmetically dead at this roll size.
4. **The chain does not get faster as validators join. It gets slower.** Block interval is fixed
   by the clock, not by the roll. Transaction capacity *falls* as attendance rises, because every
   attending seat spends 289 bytes of a 400,000-byte block that transactions also have to fit in.
5. **The published canon does not overclaim. It is, on this subject, more pessimistic than the
   owner's belief and correct to be.** The overclaims are on an external public page that this
   repository already catches. §5.

---

## 1. Single leader per slot — deliberate, and the argument is in the file

### 1.1 What the code does

`src/core/tyr.ts` (561 lines). Round-robin authority-based slot leadership, a fixed roster
taking turns by slot. Four rules, quoted from the file header:

> - slot = `floor((producedAtMs - epochStartMs) / slotMs)`;
> - the leader of a slot is `roster[slot mod roster.length]`;
> - a block's author MUST be its slot's leader;
> - a block's slot MUST be strictly greater than its parent's.

At `slotMs` 3,000 and a 1,313-seat roll, each seat leads once per 3,939 seconds — **65.65
minutes**. Exactly one seat may seal in any slot.

### 1.2 Why — the failure it was built against

This is the part that settles the question, and it is in the file, not inferred:

> There was no leader election of any kind. `verifyProducerAuthorised` asked whether a producer
> was *in* the validator set and never whether it was *that producer's turn*, so every member of
> the set was entitled to seal every height. Two nodes started on default flags each sealed on
> their own 3-second timer, both at height H, both authorised, both accepted by everybody. [...]
> the split was permanent. Twelve blocks later both nodes reported conflicting blocks as `final`,
> with no byzantine actor anywhere and no rule broken. **A chain that forks irreparably when two
> honest validators are switched on is not a consensus protocol; it is a broadcast bus.**

**Concurrent sealing is not an unbuilt feature. It is the defect Tyr was written to remove.** The
owner's "multiple validators cannot work at the same time" is an accurate description of a
property the chain acquired on purpose, after the alternative was observed to destroy it.

### 1.3 The alternatives were weighed, and why each was refused

Also from the `tyr.ts` header, each refusal grounded in something this chain lacks rather than in
a preference:

| Scheme | Why refused, in the file's words |
|---|---|
| BFT proposer rotation | liveness comes from pre-vote/pre-commit rounds inside a height, and "there is no such protocol here — `ValkyrieAttestation` exists but no node exchanges one" (that half has since been built; the rounds have not) — "importing the rotation without the rounds would import the name and none of the safety" |
| VRF-based slot leadership | needs a per-slot VRF and an epoch randomness beacon. "Neither exists here. `Gaia` produces entropy but it is not chain-committed per slot" |
| Stake weighting | "needs stake. `Einherjar.stake` is an unbacked number with no ledger lock behind it [...] weighting by it would weight by a field anybody can write" |
| A backup leader after *g* silent slots | "two validators disagreeing about whether g slots have elapsed both seal at one height, and the fork it creates is indistinguishable from the one this file exists to prevent" |

The missing ingredient is the same one in three rows: **a per-slot randomness beacon that no
participant can grind.** That single absence blocks VRF leadership and Ghost witness sampling
(§2.3). It no longer blocks the finality committee (§2.4): Dómr was built without a beacon, seeded
from committed chain state and bounded by a reservation instead, which is why the beacon is now a
hardening item for the committee rather than its precondition. It is still the one structural item
that would unlock most of the rest, and the chain does not have it.

*(Corrected 2026-11-16: this paragraph and §2.4 said committees were blocked on the beacon. That was
true when written on 2026-10-07 and stopped being true when Dómr was built.)*

### 1.4 Does the architecture intend concurrent validation anywhere?

**Yes — in exactly one place, and it is one layer away from where the owner is looking.**
`src/core/ledger-manager.ts:45-54`:

> SourceLess keeps one ledger per token rather than one ledger with a token column [...] Ledgers
> are independent, so they can be validated — **and eventually produced** — in parallel, and a
> fault in one cannot corrupt another's balances.

"Eventually" is load-bearing. The ledgers are *separated* so that parallel production becomes
possible later; nothing produces them in parallel today. One block per slot carries all of them.
This is the **Nebula** item, §2.5.

---

## 2. Every candidate parallelism mechanism, graded

| Mechanism | Grade | Evidence |
|---|---|---|
| Valkyrie attestation | **BUILT, concurrent across seats, gates nothing** | §2.1 |
| Verify-pool | **BUILT, concurrent across CPU cores of one node** | §2.2 |
| Ghost witness quorum | **BUILT, arithmetically dead above 25 seats, and no external door** | §2.3 |
| Sampled committees / sub-committees | **BUILT (Dómr), declared in rule versions 5 and 6, activated on no realm** | §2.4 |
| Nebula — multi-ledger parallelism | **RESERVED NAME ONLY** | §2.5 |
| Pipelining | **NOT A FEATURE** — the word appears as an attack vector and as nonce batching | §2.6 |
| Barycenter / hostless | **BUILT, and not a consensus layer at all** | §2.7 |

### 2.1 Valkyrie attestation — the one genuinely concurrent thing, and it decides nothing

Every seat independently verifies each block and signs it. That is 1,313 validators doing
validation work simultaneously. It is real and it is live.

What it does not do, from `src/core/valhalla.ts:136-152`:

> **It does not gate finality, and it must not, yet.** `Block.attestations` is carried outside the
> hashed content — necessarily, since a signature over the block hash cannot be inside it — so two
> nodes holding the identical chain can hold different attestation sets for the same block. A
> finality rule reading that array is a rule each node enforces against its own inbox [...]
> So quorum is measured and reported (`measureBlockQuorum`, `assessPoEThreat`) and finality stays
> depth-based.

So: **the one concurrent mechanism in the system produces a signature that consensus deliberately
refuses to read.** `validateChain` is written not to read it. Finality is `requiredConfirmations =
12` blocks of depth — about 36 seconds — whatever the signatures say.

The fix is named in the same file and is a hard fork: a later block's *signed header* committing to
the attestation set it saw for an earlier one, which makes the set chain state. That is
`docs/design/QUORUM_FINALITY.md` §4.1, Phase 2, unbuilt.

And the quorum has never been reached. `GladsheimSeating.quorumThreshold()` is
`floor(seated × 2 / 3) + 1` = **876** at 1,313 seats; the live chain carries **748–772**
(`docs/design/ATTESTATION_BYTES.md` §1, owner-supplied live measurement). Measured through the real
limiter across four consecutive slots the best count was **816 of 876**, with 51.5% of frames
refused: **219 frames per link per slot needed against 192 refilled** (`QUORUM_FINALITY.md` §1.2,
Experiment C). Two estimates of a ceiling near 230 seats were withdrawn on 2026-10-07: the live chain carried three times that.

### 2.2 Verify-pool — real parallelism, wrong axis

`src/crypto/verify-pool.ts` checks a block's signatures across the cores of **one machine** under
`Atomics.wait`, taking a 512-transaction block to 30.1 µs/tx. The header states the boundary
precisely:

> Verifying a signature is a PURE PREDICATE [...] **Applying transactions is the opposite: order
> decides the state root, so parallel execution needs deterministic conflict scheduling** and buys
> the smaller share. This does the big half and touches no consensus rule.

This scales with **cores on a host**, not with validators on the roll. Adding the 1,314th seat adds
nothing to it.

### 2.3 Ghost witness quorum — built, and dead at this size

`src/ledger/ghost.ts`. `GHOST_MAX_WITNESS_FANOUT = 16`, so one round's reach is this node's own
seat plus at most 16 peers = **17**. The threshold is the full seating's two-thirds-plus-one.
`ghostWitnessReach` makes the ceiling computable, and the file states the result:

> - **21 seats (Midgard): WORKS.** Threshold 15, reach 17 [...]
> - **25 seats: the ceiling, with no slack at all.** Threshold 17, reach 17 [...]
> - **26 seats and above: DOES NOT WORK, at any traffic level.**
> - **1313 seats [...]: DOES NOT WORK.** Threshold 876 against a reach of 17.

Two further facts, from `docs/GHOST_INDEX_ON_ASGARD.md` (2026-10-07):

- **No client can reach it.** `submitInstant` lives on `IgniteHexOperations`
  (`src/ops/dashboard.ts:464`), constructed inside `strblk`. There is no `ghost` method on the
  JSON-RPC surface, no verb on the wallet CLI, and `src/wallet/skidbladnir.ts:136` says so in its
  own words. On Asgard, where clients speak over the wire, no client can obtain a ghost receipt at
  all. *2026-11-16:* still true of receipts. Three READ methods now exist — `ghostTransaction`,
  `ghostEvents`, `ghostFollowerStatus` — served only by a follower that holds no seat key and seals
  nothing; they are not a fast path and change nothing above. See `docs/GHOST_INDEX_ON_ASGARD.md` §7.
- **The producer never consults it.** `offerToGhostIndex` discards the receipt and swallows any
  throw into a counter. The selection loop in `BlockchainCore` reads the mempool and the canonical
  `LedgerManager` and nothing else. `GhostEntry` carries no `to`, no `amountMinor` and no
  signature, so it could not hand a producer a transaction to seal even if asked.

**Turning the Ghost index on would not raise throughput by one transaction per block.** That is the
conclusion of the dedicated document, and this desk concurs.

### 2.4 Committees and sub-committees — built (Dómr), activated nowhere

**Corrected 2026-11-16.** This section said committees were "designed, escalated, blocked" on a
per-slot beacon the chain does not have. The committee has since been built without one, and the
section now says what exists.

**Dómr** (`src/core/domr.ts`) is the bounded finality committee: 160 seats (Logberg
`validator.finalityCommitteeSize`) sampled from the seated set, threshold 107 (two thirds plus one).
`docs/design/QUORUM_FINALITY.md` §7.1 asked whether the quorum denominator should be the whole
seating or a sampled committee; the build answers it with a committee, for the reason
`docs/design/QUORUM_REACHABILITY.md` measured: ~~a quorum of the whole seating is not carriable in a
block past about 750 seats~~ *corrected 2026-11-30:* the quorum walls are a seated set of 1,352 (quorum 902, the last that fits beside the record budget) and 1,990 (quorum 1,327, the last any block can carry), from `quorumCarriability` (`src/core/valhalla.ts:294`) and `docs/design/QUORUM_REACHABILITY.md` §3.3.4. Below those, what fails is
per-block attestation reach.

The beacon objection was answered differently, not ignored. The committee is not drawn from
anything a requester chooses (the objection `ghost.ts` raises for Ghost witnesses still stands
there). It is drawn from committed chain state:

- the seed is a one-epoch **lookback** over the seating committed at the previous epoch's anchor,
  so nothing bonded after that anchor can move it;
- **120 places** (Logberg `validator.presenceReservedPlaces`) are reserved for genesis seats that
  sealed a Hérvist presence record for the epoch, and filled from absent genesis seats, never from
  bonded ones, so bonded seats can hold at most 40 places, below the 54 that could block and the
  107 that could finalize;
- the open places are drawn only from seats already in the lookback seating, by per-seat priority
  keys in exact integer arithmetic.

What the beacon would still add is stated in `docs/design/V5_ELIGIBILITY_ADR.md` §8: a bonder can
grind its own address against a predicted seed, and an anchor producer can choose which bonds it
includes. Both are bounded to the 40 open places, and closing them needs unbiasable randomness, a
governance item. The beacon is therefore a hardening item for the committee, no longer its
precondition.

**Activation.** Logretta version 5 (`permissionless-admission`) makes the committee quorum
reachable and reports it; version 6 (`finality-gating`) gates finality on a committee certificate
carried in a later block's records root. Both are declared and implemented in `src/core/logretta.ts`
and **scheduled on no realm**: `dev`, `midgard` and `asgard` stay on version 3, so finality on the
live chain is still depth-based (§4.4). What a v6 activation would find on the live chain today is
measured by `scripts/v6-readiness.mjs`, read-only, from the public RPC.

### 2.5 Nebula — a reserved name with no code behind it

`docs/NAMING.md:312` lists **Nebula** in the *reserved names* table against "multi-ledger
sharding", and `docs/NAMING.md:282` refuses to spend it elsewhere: *"a reservation that is quietly
spent is worse than one that was never made."*

`docs/HARDENING_AND_PERFORMANCE.md` P5, verbatim:

> ### P5. Multi-ledger parallelism `HIGH IMPACT — architectural`
> The `sourceless-blockchain` repo already specifies six ledgers (Main, Asset, Contract,
> Governance, CCOIN, CCOS). Independent ledgers can produce blocks in parallel; only cross-ledger
> transactions need coordination. **This is the design that makes a large TPS figure plausible at
> all, and this repo does not implement it yet. Reserve Nebula for it.**

It is item **14 of 20** in that document's ordered plan — after the mainnet gates, not before them.
**Nebula is a name and a paragraph. There is no Nebula.**

Note the sentence in P5 that bears directly on the owner's expectation: multi-ledger parallelism is
*"the design that makes a large TPS figure plausible at all."* Whatever throughput story was told
at the beginning of this project, the component that would deliver it has never been written.

### 2.6 Pipelining — not a thing here

Every `pipelin*` hit in the consensus path is one of two unrelated uses: an **attack** that the
peer cap closes (`src/network/starw-node.ts:2039`, `docs/book/NETWORK.md:1854`), and **nonce
pipelining** by a single sender so that one leader gets a longer contiguous run in its own slot
(`docs/GHOST_INDEX_ON_ASGARD.md:208`). Neither is cross-seat concurrency. There is no block
pipelining: a header at H commits to the state root as of H−3, which is deferred commitment, not
parallel production.

### 2.7 Barycenter / hostless — not a consensus layer

`src/hostless/` — Oort, Accretion, Stardust, Kuiper, Lagrange, Orrery, Frigg, Styx
. Encrypted spaces, light-client stations, read surfaces over state that
already exists: `src/hostless/index.ts:1-17` describes them as holding no state of their own. They
are storage and surface. **Nothing in `src/hostless/` validates a block.** It cannot be a
concurrency answer because it is not in the consensus path at all.

---

## 3. "Frame in frame validation" — it does not exist

**Searched the whole tree for `frame in frame`, `frame-in-frame`, `frameInFrame` and
`frame_in_frame`: zero matches.** Not in source, not in `docs/`, not in `holocron/`, not in the
specs, not in the tests.

`frame` in this tree has exactly two meanings, and they are unrelated to each other and to
validation concurrency:

1. **An SLNN wire frame** — the network unit. `MAX_FRAME_BYTES` is 524,288; a length prefix
   precedes the body so oversized frames are refused unallocated; `PROTOCOL_LIMITS` meters frames
   per peer per slot. This is the meaning in every consensus-adjacent sentence containing the word,
   including the one that kills the 1,313-seat quorum: *"219 frames per link per slot are needed
   against 192 refilled."*
2. **A VM call frame** — `MAX_CALL_DEPTH`, the AresLang interpreter's frame stack.

**There is one literal frame inside a frame, and it is transport encryption, not validation.**
`sealFrame` (`src/network/bifrost.ts:1081`) wraps a bare Rune frame inside a sealed frame under the
Bifrost session key; `isSealedFrame` at line 974 distinguishes them. A node opens the outer frame,
then validates the inner one. That is a cryptographic envelope. It performs no consensus work, it
runs on one node, and it would be there if the roll had one seat.

### What the phrase is most likely reaching for

Offered as a reading, labelled as a reading and not as a finding. Three candidates:

- **Ghost Protocol.** `holocron/INTELLECTUAL_PROPERTY.md:178` lists it among patentable subject
  matter as *"near-instant validation with obfuscation and later reconciliation."* That is a fast
  inner verdict nested inside a slower outer settlement, which is the shape "frame in frame"
  describes. If this is the referent, §2.3 is the answer: built, off, unreachable, and
  arithmetically impossible at 1,313 seats.
- **Re-validation at every hop.** `holocron/LITEPAPER.md:32` — Ratatoskr gossips a transaction as a
  Rune frame *"re-validated at every hop."* Nested validation in a real sense: the frame is
  checked, then its payload is checked, at each relay. It is a safety property, it costs time
  rather than saving it, and it provides no concurrency.
- **The Bifrost envelope.** The literal frame-in-frame above.

**Whichever was meant, none of the three makes validation concurrent across seats, and none makes
anything instant on a 1,313-seat roll.** If "frame in frame validation" is a design held outside
this repository, it has never been written down here and no code implements it; it should be
specified before it is assumed, and it would need a `docs/NAMING.md` entry.

---

## 4. What more validators actually do to throughput

### 4.1 The one sentence

> **Adding validators does not make this chain faster; past roughly 750 attesting seats it makes it
> slower, because block time is fixed by the clock at 3 seconds no matter how many seats exist,
> while every extra attending seat spends 289 bytes out of the same 400,000-byte block that
> transactions have to fit in.**

### 4.2 Block interval does not improve with the roll

A block arrives when a slot's leader seals. `tyr.ts` states the liveness law:

> With a roster of N and k validators actually online, the expected gap between blocks is N/k slots.

At full attendance, k = N, the gap is **one slot — 3 seconds — for any N.** 13 seats: 3 seconds.
1,313 seats: 3 seconds. 13,000 seats: 3 seconds. Adding seats does not shorten the interval, and
below full attendance it lengthens it: 1,313 seats with 3 producers online is 437.67 slots, about
**21.9 minutes per block** (`holocron/WHITEPAPER.md:168-169`).

### 4.3 Transaction capacity falls as attendance rises

`BlockchainCore.acceptBlock` and the fork-pool path both measure `canonicalStringify(block).length`
and **refuse** anything over `MAX_BLOCK_BYTES` = 400,000. That string includes
`block.attestations`. One attestation is **289 bytes** (live measurement; 287 measured in this tree
through the real `valkyrieAttest`; 272–285 in September, the spread being STR domain length — three
independent figures that agree).

From `docs/design/ATTESTATION_BYTES.md` §5, with the transaction consequence added here as
arithmetic over the same constants. Two inputs, both derived from the height-29 live measurement:
a transaction is **562 B** (12,926 ÷ 23), and the header, records and `consensusProof` together are
**1,288 B** (234,905 − 220,691 − 12,926). `maxTx` defaults to 100 at
`src/core/blockchain.ts:4286`.

| attesting seats | attestation bytes | header + records + proof | bytes left for transactions | transactions the bytes allow | effective cap | tx/s at a 3 s slot |
|---|---|---|---|---|---|---|
| 13 | 3,757 | 1,288 | 394,955 | 702 | **100** (`maxTx`) | **33.3** |
| 751 (today) | 217,039 | 1,288 | 181,673 | 323 | **100** (`maxTx`) | **33.3** |
| 876 (quorum) | 253,164 | 1,288 | 145,548 | 258 | **100** (`maxTx`) | **33.3** |
| 1,313 (full attendance) | 379,457 | 1,288 | 19,255 | **34** | **34** (bytes) | **11.3** |
| 1,384 | 400,000 | over | — | — | **block refused** | — |

Read the last two rows. **At full participation on the roll that exists today a block is 5,767
bytes — about nineteen attestations, or ten transactions — under a limit that every honest peer
enforces as a refusal.** The absolute ceiling, with a block containing nothing but attestations, is
1,384 of them, against a roll of 1,313.

So the honest shape of the curve is:

- **0 → ~750 seats:** throughput flat at the `maxTx` cap of 100 transactions per block, 33.3 tx/s.
  Extra seats buy *security* — more independent verifiers — and cost bandwidth and disk. They buy
  no speed.
- **~750 → 1,313 seats:** throughput **falls**, from 100 transactions a block to 33, because the
  byte budget overtakes the transaction cap as the binding constraint. **A third of today's
  capacity at full attendance.**
- **beyond ~1,384 attesting seats:** blocks are refused by the size gate on the sync path, by every
  honest follower. Not slow — refused.

`ATTESTATION_BYTES.md` §5 draws the conclusion this desk endorses as an architectural finding:

> **Participation rising is indistinguishable from an attack.** Today's 57% participation is the
> only thing keeping the block under the limit.

### 4.4 Finality does not improve either

Finality is depth-based at `requiredConfirmations = 12`, so a payer waits about **36 seconds**
whatever the seal rate or the roll size says. No number of validators changes that. The Phase 2
header change in `QUORUM_FINALITY.md` would, as a chain-identity change; Logretta version 6
(`finality-gating`, §2.4) would without one, by carrying the committee certificate in a later
block's records root, and it is scheduled on no realm.

### 4.5 What would actually buy throughput, in order of cost

Named so the ask is concrete rather than a refusal.

1. **BLS aggregate attestations.** Measured in `ATTESTATION_BYTES.md` §4.2 on a developer box: 876
   signatures → one 96-byte aggregate plus a 165-byte bitfield = **261 bytes**, a factor of ~970.
   Verifier CPU is **unchanged** (168 ms against 176 ms) — the win is entirely bytes, and bytes are
   the wall. Cost: a per-seat BLS key registration with proof of possession, because a genesis
   record commits an ed25519 *address* and no ed25519 address derives a BLS key. Moderate work.
   **This removes the §4.3 cliff and nothing else does.**
2. **Re-encode the attestation.** `ATTESTATION_BYTES.md` §6.3, and the surprising one: the JSON
   encoding is covered by **no signature and no hash**, so the carrier can change without moving
   the genesis hash. 289 → ~90 bytes once the roll records keys.
3. **Strip attestations from served blocks** (§6.1) and **prune below finality depth** (§6.2).
   Node-local, no agreement needed, 94% off a light client's download and 2.32 TB/year → ~2.6 MB
   resident. These do not raise throughput; they stop the storage cost compounding.
4. **A per-slot randomness beacon.** The single unlock for VRF leadership, sampled committees and
   Ghost witness sampling. Large, and `tyr.ts` warns that inventing one is "exactly the novel
   scheme this work was told not to write."
5. **Nebula — multi-ledger parallel production.** The only item on this list that makes *validator
   count* improve throughput, by letting independent ledgers seal concurrently. It is the biggest
   and it is unstarted.

**Nothing on that list is small, and item 1 is the one with a date on it set by how fast the roll
grows rather than by anything the team chooses.**

---

## 5. The canon against the code — the canon holds

This was the item most likely to be bad news and it is the opposite. The published corpus does not
overclaim concurrency or throughput. It is, on this subject, **more pessimistic than the owner's
belief and correct to be.** Checked line by line:

| Claim surface | What it says | Verdict |
|---|---|---|
| `holocron/COMPARISON.md:164` | *"There is no multi-node throughput figure for this chain, so none is offered."* Single-node figures are dated and host-named. **"The 131,300 TPS figure circulating elsewhere has no benchmark behind it in either tree, and it is not used here."** | **Correct** |
| `holocron/WHITEPAPER.md:168` | *"Liveness is `N/k` slots per block"* — 1,313 seats with 3 producers is 21.9 minutes against 3 seconds at full attendance | **Correct, and states the cost of a large roll explicitly** |
| `holocron/WHITEPAPER.md:701`, `LITEPAPER.md:105`, `COMPARISON.md:25` | The 1,313-seat roll and its 876 quorum **"do not work"** — settled *negatively*, not left open | **Correct, and unusually blunt** |
| `holocron/LITEPAPER.md:32` | Ghost admission *"returning `isFinal: false` in under a millisecond"*; a Valkyrie quorum may pre-confirm the *commitment*, never the transaction | **Correct, and the recommended clause was applied on 2026-10-07.** The sentence now states that `submitInstant` has no JSON-RPC method and no wallet verb, that the producer discards the receipt, and that the witness round cannot succeed above 25 seats. `holocron/WHITEPAPER.md` §3 carries the same clause. |
| `holocron/INNOVATIONS.md:64-65` | Carries its own correction that `HestiaNode` **does** construct a `GhostLedger` | **Self-correcting, and the better behaviour** |
| `docs/ARCHITECTURE.md:386` | *"the 131,300 TPS figure still has no benchmark behind it in either tree and should not be repeated"* | **Correct** |
| `holocron/INTELLECTUAL_PROPERTY.md:178` | **Ghost Protocol** — *"near-instant validation with obfuscation and later reconciliation"* | **The one sentence to watch.** It is in a list of *candidate patentable subject matter*, not a claim of a running feature, and in that context it is defensible. Read out of context it describes something this network cannot currently do at 1,313 seats. **The recommended parenthetical was applied on 2026-10-07**: the line now binds itself to `ghostWitnessReach` and says the round cannot succeed on 1,313 seats. |

**Where the overclaims actually are: the external public site, and this repository already caught
them.** `docs/BUILD_STATUS.md:646-664` records a deployed page asserting `MAINNET OPERATIONAL`,
`BLOCK: #9,142,881`, `TPS PEAK: 18,400+`, `FINALITY: 0.28s`, `STATUS: 99.9% UPTIME` — **every one
of them a hardcoded string**, across six bundles containing zero WebSockets and zero RPC endpoints.
Against this tree: Asgard refuses to start without the custody ceremony; no mainnet height exists;
18,400 has no benchmark; finality is 12 confirmations, about 36 s, not 0.28 s; nothing has been
deployed to measure uptime of.

That page, not the canon, is where a reader meets the belief this document contradicts. **The
`FINALITY: 0.28s` string is the closest thing in any published material to "nearly instant
validation", and it is a literal of a number nothing measured.**

---

## 6. What this desk recommends, and what it does not touch

**Unapplied. This document changes no code and no host.** Asgard is live and was not written to.

1. **Correct the deployed site's five hardcoded strings**, or take the page down. It is the only
   published surface that contradicts the code, and it contradicts it in five places at once. Owner
   decision; outside this desk's gate.
2. **Decide `QUORUM_FINALITY.md` §7.1** — whole seating or committee. Already escalated, already
   row 9 of `OPEN_DECISIONS.md`, and §4.3 above gives it a deadline it did not have: the byte wall
   arrives on its own as participation improves.
3. **Cost BLS aggregation properly** on validator hardware rather than a developer box. It is the
   only item that removes the ceiling, and it is the cheapest of the five in §4.5.
4. **Either specify "frame in frame validation" or retire the phrase.** It names nothing in this
   tree. If it is a real design it needs a `docs/NAMING.md` entry and an interface before anyone
   builds against it; if it is a description of Ghost Protocol then §2.3 is its status and the
   phrase should be dropped in favour of the registered name.
5. ~~**Add one clause to `holocron/LITEPAPER.md:28`** noting that the ghost fast path has no JSON-RPC
   or CLI door, and one parenthetical to `INTELLECTUAL_PROPERTY.md:178` binding "Ghost Protocol" to
   `ghostWitnessReach`.~~ **Both applied 2026-10-07** by the canon pass that took the published corpus
   to the live mainnet. Recommendation 4 — specify "frame in frame validation" or retire the phrase —
   was answered the second way for now: the corpus states in two documents that the phrase names nothing
   in this tree, which retires it from the published material without deciding whether a design behind
   it exists. **That decision is still the owner's.**

**No boundary change, no interface version bump, and therefore no migration plan is owed by this
document.** It is a finding, not an architecture change.

---

## 7. Sources

Every line read for this document, so the next reader does not re-derive it.

- `src/core/tyr.ts` — round-robin slot rotation, the two-honest-validators fork, the refusal of a backup
  leader, the N/k liveness law
- `src/core/valhalla.ts:100-185` — quorum threshold, why it does not gate finality, what Phase 2
  would cost
- `src/ledger/ghost.ts:2190-2250` — `GHOST_MAX_WITNESS_FANOUT`, `ghostWitnessReach`, the
  anti-grinding argument against sampled committees
- `src/crypto/verify-pool.ts:1-60` — core-parallel verification, and why execution is not parallel
- `src/core/ledger-manager.ts:45-54` — ledgers separated so they *can eventually* be produced in
  parallel
- `src/core/blockchain.ts:556, 4286, 5719, 6070, 6565` — `MAX_BLOCK_BYTES`, `maxTx ?? 100`, the
  three size refusals
- `src/network/bifrost.ts:974-1005` — `isSealedFrame` / `sealFrame`, the literal frame in a frame
- `src/ops/dashboard.ts:464`, `src/wallet/skidbladnir.ts:136` — `submitInstant` has no wire door
- `docs/design/ATTESTATION_BYTES.md` §1, §4.2, §5, §6 — 289 bytes, 93.9%, the byte wall, BLS
- `docs/design/QUORUM_FINALITY.md` §1.1, §1.2, §4.1, §7.1 — 13/40/1313 measurements, 219-against-192
- `docs/GHOST_INDEX_ON_ASGARD.md` — the ghost index recommendation and its two new facts
- `docs/HARDENING_AND_PERFORMANCE.md` P2, P5, P7, plan items 11 and 14 — Nebula, parallel
  verification, the ordered plan
- `docs/NAMING.md:282, 312` — Nebula reserved, and the rule against quietly spending a reservation
- `docs/BUILD_STATUS.md:646-664, 1000` — the deployed site's five strings; Nebula among names given up
- `docs/OPEN_DECISIONS.md` row 9 — the committee denominator
- `holocron/WHITEPAPER.md`, `LITEPAPER.md`, `COMPARISON.md`, `INNOVATIONS.md`,
  `INTELLECTUAL_PROPERTY.md`, `README.md`, `RESULTS.md` — the published claims checked in §5
