# Formal models of fork choice, the reorg bound, v6 finality and wallet sortition

SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

Six [Quint](https://quint-lang.org) modules. Four are written from the code they model, with the
file and line of every rule they encode cited in the module's comments. The fifth, `eidr.qnt`, is
the redesign of the rule version 6 vote and certificate, checked here BEFORE the code that carries it
(`consensus/eidr.ts`) was written; see [the redesign](#the-v6-redesign-eidr-eidrqnt). The sixth, `hlutkesti.qnt`,
models a design that has no code yet (wallet sortition finality). The directory is specification and
tooling only; finding F2 below has since been fixed in `src/`, and the models
were updated with it.

| Module | Models | Code |
| --- | --- | --- |
| `norn.qnt` | Norn fork choice: the strict total order over competing branches, and the retired min-density order beside it | `consensus/urd.ts:526-549` (`compareBranches`), `:587-589` (`slotsFilled`), `:609-673` (`minimumChainDensity`), `src/core/skuld.ts:1660-1666` |
| `skuld.qnt` | The reorg bound one honest node applies: the depth line, the quorum line, the v6 certificate line, and what a node reports as final | `src/core/skuld.ts:1196-1339`, `:1571-1592` (the one-block gap fix at `:1576-1583`), `src/core/blockchain.ts:10841-10904`, `:12087-12105`, `:10524-10539` |
| `certificate.qnt` | Rule version 6: who signs what, the certificate a producer builds from the signatures it holds, the certified floor, and fork choice across several nodes; plus two lock rules the code does not have | `consensus/poe.ts:354-361`, `src/network/starw-node.ts:1304-1346`, `src/core/blockchain.ts:12136-12169`, `:12357-12436`, `src/core/valhalla.ts:610-613`, `src/core/domr.ts:95`, `:215-216` |
| `certifyAsWork.qnt` | Certify-as-work, which the code has: whether a producer seals early because a height is certifiable, and whether that terminates | `src/core/blockchain.ts:12193-12240`, `:1119-1125`, `:5500-5507`, `src/core/heartbeat.ts` |
| `eidr.qnt` | The v6 redesign (Eiðr): a final vote that is a link between two checkpoints, a lock with an unlock, a certificate that justifies its target and finalizes its source, and fork choice that ranks the highest justified checkpoint first | `consensus/eidr.ts`, `src/core/eidr-state.ts`, `BlockchainCore.finalVote` / `buildFinalityCertificate` / `verifyFinalityCertificate` / `noteCertifiedBlock`, `SkuldOptions.justifiedKey` |
| `hlutkesti.qnt` | Hlutkesti, wallet sortition finality: a DESIGN with no code. A committee of wallets drawn per height runs Tendermint rounds with a lock held for the height | `docs/design/WALLET_SORTITION.md` (no code to cite) |

## Run it

```
npm run formal:check            # typecheck, scripted witnesses, seeded simulation (~30 min)
npm run formal:check -- --verify   # also the Apalache bounded checks (needs Java 17+, ~25 min more)
```

Quint is not a dependency of this package. The script runs a pinned
`npx -y @informalsystems/quint@0.33.1`, which needs the network on first use; Apalache is
downloaded by Quint the first time `--verify` runs. Offline, the script says so and exits 3. It is
not part of `npm run gates`.

Every check carries an expected outcome and the script fails when an outcome differs **in either
direction**. Several checks are expected to be *violated*: they are counterexamples against the code
as written. When the code changes, they flip, the script goes red, and the model and this page are
updated together. Any single check can be run by hand, for example:

```
cd spec/formal
npx -y @informalsystems/quint@0.33.1 test certificate.qnt --main=certV6 --match=conflictingCertificatesWitness
npx -y @informalsystems/quint@0.33.1 run skuld.qnt --main=skuldRetiredTrialFloor --invariant=ReorgBoundIrreversible --max-samples=4000 --max-steps=12 --seed=0x5eed2 --backend=typescript
npx -y @informalsystems/quint@0.33.1 verify norn.qnt --main=nornChecked --invariant=ForkChoiceSafety --max-steps=0
```

## Scaling

| Quantity | Chain | Model | What is preserved |
| --- | --- | --- | --- |
| Finality committee | 160 (`validator.finalityCommitteeSize`) | 4 | the threshold formula, `floor(2n/3) + 1` |
| Committee threshold | 107 | 3 | |
| Quorum intersection, `2t - n` | 54 (`DOMR_MIN_RESERVED_PLACES`) | 2 | intersection > tolerated faults |
| Tolerated Byzantine members, `< n/3` | 53 | 1 (`BYZ = Set(3)`) | 54 > 53 and 2 > 1 |
| `requiredConfirmations` | 12, governable | 2 or 3, governable | the `head - depth + 1` arithmetic and the ratchet |
| Retired density window | 10 slots | 3 slots | an idle window fits inside the bound |
| `block.attestationWindowBlocks` | 8 | 2 (`certifyAsWork`), unbounded (`certificate`) | the window floor in the builder |
| Heights, slots, blocks | unbounded | 6 to 8 | |

The counterexamples below need **no** Byzantine member, so their shape does not depend on the scale;
what the scale changes is how many seats have to take part (see each one).

## Results

"Proved" below means Apalache found no violation over every execution within the stated bound
(for `norn`, the bound is the whole finite domain: every pair and triple of branches of up to four
blocks over six slots). "Simulated" means random simulation found none at the stated seed and
budget, which is evidence and not proof. "Violated" means a concrete trace was found, by
simulation, by Apalache or by a scripted `quint test` witness; each finding F1 to F4 has a
witness, and F1 and F2 were also replayed on the real code. F2 is fixed; its replay is now a
regression test that asserts the fixed behaviour.

### Fork choice (`norn.qnt`)

| Invariant | Result |
| --- | --- |
| Never prefers a branch with fewer slots filled | **proved** (Apalache, whole bounded domain), simulated (seed `0x5eed1`, 20,000 x 3) |
| Strict (only a branch with itself ties), antisymmetric, transitive, an empty suffix never wins | **proved**, with and without the standby step |
| The retired min-density order never prefers fewer slots | **violated**, as the 2026-10-11 incident showed (`retiredStaleBlockWitness`) |

### The reorg bound (`skuld.qnt`)

| Instance | Never rewrites what it treated as irreversible | Never rewrites what it reported final |
| --- | --- | --- |
| depth line only (no quorum thunk) | holds (simulated) | holds: **proved** to 5 steps (Apalache), simulated |
| pre-v6 `BlockchainCore` (quorum line refuses, depth reports) | holds (simulated) | violated **by design**: `'final'` means confirmed to depth since 2026-10-10 (`blockchain.ts:12073-12084`); without a measured quorum a depth-final block is reorganisable, which is what healed the 2026-10-08 four-way split |
| **v6, as written** (certified floor kept at `max(own, trial)` since the F2 fix) | holds: **proved** to 5 steps (Apalache), simulated | holds (simulated) |
| retired v6, certified floor taken from the trial | **violated** — finding F2 (Apalache within 5 steps, simulation, witness) | **violated** — finding F2 |
| retired `head - depth` formula | — | violated (`oneBlockGapWitness`): the one-block gap fixed at `skuld.ts:1576-1583` |
| retired resolver without the chain's ratchet | violated | violated: the measured 12 -> 24 governance case (`skuld.ts:285-294`) |

### v6 finality (`certificate.qnt`)

Three versions of the signing rule: **as written** (no lock), the **height lock** as the upgrade
plan states it ("a seat that cast a final vote at height h for B does not cast one for B' != B at
h"), and a **prefix lock** (a seat never signs a block that is not on one chain with everything it
signed before).

| Invariant | v6 as written | Height lock | Prefix lock |
| --- | --- | --- | --- |
| No two certificates for different blocks at one height, < 1/3 equivocating | **violated with zero Byzantine members** (F1) | holds (simulated, 0 and 1 Byzantine) | holds (simulated, 0 and 1 Byzantine) |
| Certified blocks always lie on one chain | **violated** (F1) | **violated with zero Byzantine members** (F3) | holds (simulated) |
| An honest node never loses a block it held as certified | holds (simulated) since the F2 fix | holds (simulated) | holds (simulated) |
| Liveness: a certificate within 2n synchronous rounds after GST, all honest online | **violated** (F1 then a 2-2 split, `finalityStallLivenessWitness`) | not shown violated; holds in the synchronous witness | **violated** (F4) |

"If no member equivocates, quorum intersection does the rest" is true and is not the question: on
the code as written, honest members *do* sign two blocks at one height, because the signature
names no height (`consensus/poe.ts:354-361`) and the only dedup is by block hash
(`starw-node.ts:1323`). The open case `docs/design/QUORUM_FINALITY.md` §7.3 names is not a corner:
it is the whole safety argument.

Liveness was checked two ways, both bounded, neither a temporal proof: a state predicate
(`NotStuck`: some block exists that at least `t` honest members could still sign descendants of)
whose violation means no certificate can ever form again, and a synchronous-rounds encoding of
partial synchrony (`LiveAfterGst`: after GST, every round delivers everything, every honest node
runs fork choice and signs, the next leader seals the highest certifiable height). A temporal
`eventually` property under fairness was not attempted.

### Certify-as-work (`certifyAsWork.qnt`)

The code has it (`hasCertifiableWork`, `blockchain.ts:12193-12218`), as production policy that is
inert unless version 6 is in force at the next height.

| Invariant | Result |
| --- | --- |
| Terminates: certificate-only seals never outnumber record-carrying blocks | **proved** to 8 steps (Apalache), simulated (seed `0x5eed5`, 5,000 x 40) |
| An idle, fully signed chain with nothing pending finds no certifiable work unless records sit above the line | simulated |
| After GST, every record-carrying block is eventually certified | holds with the heartbeat (simulated); **violated without it** (`strandedWithoutHeartbeatWitness`): a record block whose signatures were lost to staleness is never certified unless something else is sealed, because certify-as-work only looks for records inside the window and a stale block is never signed again. The heartbeat is that something else, and it cannot be switched off from the CLI (`heartbeat.ts`), so this is a dependency to keep, not a defect |

## The v6 redesign: Eiðr (`eidr.qnt`)

F1 to F4 say what the v6 vote must not be. `eidr.qnt` is what it became, checked before
`consensus/eidr.ts` was written, and the code follows the model rule for rule.

**The vote.** A member's final vote is a LINK `source -> target` between two checkpoints of one
chain (a height and a block hash each), over canonical bytes that also name the format, the
signature suite, the chain (its genesis hash) and the vote type. No seat id and no clock is signed,
so every member voting one link signs identical bytes: the certificate is a signer bitmap over the
committee in seated order with one key and one signature per set bit, and an aggregate signature can
replace the list later without changing what was signed.

**The certificate.** A block carries at most one: a committee quorum of votes for one link whose
source is justified on the carrier's chain below the carrier (genesis always is) and whose target
lies on that chain above the source. It JUSTIFIES its target; when the target is the source's direct
child it FINALIZES the source, and the certified floor rises to it.

**The lock and the unlock.** An honest member votes from the highest justified checkpoint on its own
chain, and only when (1) the target height is above every target height it voted before, and (2) the
source height is at or above every source height it voted from before. (2) is the lock: having
voted from `s`, it votes only for descendants of `s` until a valid certificate shows a justified
checkpoint at a height >= its lock on another branch, which then becomes its source. That is the
unlock, in the "higher QC" style of HotStuff and Tendermint's proof-of-lock-change; as a pair, (1)
and (2) are Casper FFG's two conditions (no double vote, no surround vote) with one checkpoint per
height, and that is why it was chosen over the alternatives:

- It has a published safety argument (accountable safety: two conflicting finalized checkpoints
  need `2t - n` members to break (1) or (2), 54 of 160 here) and a published liveness argument
  (plausible liveness: an honest member can always cast a next vote), both independent of timing.
- The lock sits on the JUSTIFIED source, never on the target. A target may never be justified; a
  lock that waits on one waits for ever, which is F4. A source is justified by construction.
- The chain has no rounds or views, which Tendermint's and HotStuff's unlocks are ordered by. Height
  is the order FFG uses, and the chain already has it.
- The slashing evidence (upgrade item 10) is two signed votes from one key, and nothing else:
  same target height and different links (`double-vote`: the common case is same height, different
  hash), or one link strictly inside the other (`surround-vote`). `eidrVoteConflict` builds it.
- **Slashing is modelled** (Eiðrof, upgrade item 10, `src/governance/eidrof.ts`): `slash(m)` is
  enabled exactly when member `m` holds such a pair and is not slashed yet, which is the record's
  stateless check plus the ejection index's one-per-offender rule. `HonestNeverSlashed` and
  `SlashedOnlyOnProof` are part of `Safety`. The ejection's effect on the committee is not
  modelled (the committee is fixed), which leaves the Byzantine member stronger, not weaker.

**Fork choice.** Under v6 a node ranks branches by the height of the highest justified checkpoint
each carries, and only a tie goes to Norn. It is part of the design, not a preference: a member locked
on a justified checkpoint can be carried by Norn alone onto a branch it may never vote on, and past
`n - t` such members finality stalls for ever (`eidrNornOnly`, `nornOnlyStallWitness`). With fewer
than one third Byzantine, two branches never carry different justified checkpoints at one height,
and the branch holding a finalized checkpoint holds a justified one above it, so the key never asks a
node to cross its certified floor.

| Check | Instance | Result |
| --- | --- | --- |
| F1's schedule: the seats that move to B1' have voted at height 1 and may not vote for it; one certificate at height 1; the justified key brings them back | `eidrChecked` `f1ScheduleWitness` | passes (witness) |
| F3's schedule: B1 and a block on B1''s branch are both JUSTIFIED, neither is final; after GST the rounds finalize on one branch only | `eidrChecked` `f3ScheduleWitness` | passes (witness) |
| F4's schedule: a 2-2 split at one height; not stuck, and after GST the rounds finalize | `eidrChecked` `splitRecoversWitness` | passes (witness) |
| From genesis, GST at once: the synchronous rounds finalize, 0 and 1 Byzantine | `liveWhenSynchronousWitness` | passes (witness) |
| Norn alone as fork choice: two members locked on a justified checkpoint Norn walks away from; nothing is finalized again | `eidrNornOnly` `nornOnlyStallWitness` | passes (witness: the stall) |
| The same schedule with the justified key: they stay, and the rounds finalize | `eidrChecked` `justifiedFirstRecoversWitness` | passes (witness) |
| `Safety`: finalized checkpoints on one chain, no two certificates at one height, no honest node loses a finalized block, no honest member holds a slashable pair | `eidrChecked`, `eidrByz` (1 of 4), `eidrNornOnly` | holds (simulated, seed `0x5eed7`, 3,000 x 22, asynchronous steps) |
| `NotStuck`: some block exists that `t` honest members could still vote above | `eidrChecked`, `eidrByz` | holds (simulated, same budget) |
| `LiveAfterGst`: a new finalization within 16 synchronous rounds after GST | `eidrChecked`, `eidrByz` | holds (simulated, seed `0x5eed8`, 300 x 32) |
| Reachability, `NothingFinalized`: the safety walk above does finalize | `eidrChecked`, `eidrByz` | **violated**, as expected (seed `0x5eed7`, 3,000 x 22) |
| Eiðrof, once: a Byzantine double vote is slashed; the same member is not slashable again, and no honest member is | `eidrByz` `byzSlashedOnceWitness` | passes (witness) |
| `HonestNeverSlashed`: no honest member is ever slashed (also inside `Safety`) | `eidrByz` | holds (simulated, seed `0x5eed7`, 3,000 x 22, asynchronous steps) |
| Reachability, `NoOneSlashed`: the walk above does slash the Byzantine member | `eidrByz` | **violated**, as expected (same budget) |

The same rules replayed on the real code (`tests/integration/eidr-v6-redesign.integration.test.ts`):
F1's schedule on four `BlockchainCore` instances produces one certificate at the height, and the two
seats that reorganise onto B1' are refused a second vote at that height by the lock; the seat that
voted for B1' then unlocks on C's certificate and votes from B1; a 2-2 split at one height is
followed by finalization above it within three rounds; and on a schedule without version 6 the
blocks, their records roots and a Valkyrie head vote are byte-identical to the base commit.

**What the redesign does not settle, and is not claimed to:**

- **Random simulation did not reach conflicting justification** (two justified checkpoints on two
  branches) in the honest instance: 3,000 runs at seed `0x5eed7` and 40,000 runs of 26 asynchronous
  steps at two further seeds (rust backend) found none. It reached finalization in both instances.
  That region, where F1 and F3 live, is covered by the scripted witnesses, which are fixed traces and
  not a search. As with `certificate.qnt`, nothing in `eidr.qnt` is claimed as proved; Apalache was
  not run on it.
- **Liveness is bounded and synchronous.** After GST every round delivers everything and Byzantine
  members are SILENT. A Byzantine member that withholds votes and releases them to justify a
  checkpoint on the other branch at the right moment (the "bouncing" attack on FFG with a
  justified-first fork choice) is not modelled. That is a question for external review.
- **The lock lives in memory.** `BlockchainCore` keeps it for the process and asks the seat's vote
  journal (context `final`) before every vote, but the journal records the target, not the source, so
  after a restart rule (1) survives only as the journal's same-height check and rule (2) not at all.
  Persisting both is a follow-up and a precondition for scheduling v6.
- **Certify-as-work was not re-modelled.** Under Eiðr a record block needs two certificates (one
  justifying it, one linking it to its child), so it is work for at most two seals; the termination
  argument in `certifyAsWork.qnt` is about one.
### Wallet sortition (`hlutkesti.qnt`), a design, not code

The draw is a nondeterministic choice among every committee the fairness assumption admits (at most
`CAP` attacker members; with `EXACT`, `|C| + B < 2T`), so the adversary picks among them. How often
a real draw breaks the assumption is computed by `scripts/sortition-sim.mjs`, not here. Expected
committee 4, T = 3, three rounds per height.

| Check | Result |
| --- | --- |
| `Agreement` (no two values decided at a height), the attacker holding 2 of 6 roll places and at most 1 per committee (`hlutFixed`) | holds (simulated, seed `0x5eed9`, 2,000 x 20) |
| `NotStuck` (T honest members take part and no two honest locks conflict at the highest locked round), `hlutFixed` | holds (simulated) |
| `Agreement` with committee sizes 3 to 5 under the exact criterion (`hlutVrfExact`) | holds (simulated) |
| `NotStuck` with sizes 3 to 5 (`hlutVrfExact`) | **violated, as expected**: an undersized draw with one attacker member has too few honest members |
| `NotStuck` with two offline honest wallets (`hlutOffline`, `offlineStallWitness`) | **violated, as expected** |
| A captured committee decides two values (`capturedCommitteeWitness`) | witness passes |
| A committee drawn larger than expected, with ONE attacker member, decides two values (`oversizedCommitteeWitness`) | witness passes: private VRF selection needs the exact criterion, not `B < n/3` |
| A fresh committee every ROUND decides two values, every wallet honest (`freshRoundsWitness`) | witness passes: one committee per height |
| One committee per height: members locked on the decided value refuse the other (`sameCommitteeLocksWitness`) | witness passes |
| Lock, unlock on a later polka, decide without the attacker (`unlockLivenessWitness`) | witness passes |
| SKIP decided and the next height decides (`skipThenNextHeightWitness`) | witness passes |

Random simulation did not find the captured or the oversized violation by itself; the witnesses are
the evidence for those. Apalache was not run on this module.

## Findings against the code as written

All four concern rule version 6, which is dormant: no realm has it scheduled. Nothing here affects
a running chain today. F1, F3 and F4 are the reason not to schedule v6 as it stands; F2 is fixed.

### F1. Two finality certificates for different blocks at one height, every seat honest

Rule: an honest seat signs every block it accepts onto its chain (`starw-node.ts:1304-1346`,
`:2913`), deduplicated by block hash only (`:1323`); the signed payload carries no height and no
vote type (`consensus/poe.ts:354-361`); `attestability` refuses only blocks not on this chain,
stale, unseated or key-mismatched (`blockchain.ts:11400-11465`); a producer certifies the highest
height on its own chain holding a committee quorum (`blockchain.ts:12136-12169`); a certificate is
checked only against the carrier's own chain (`:12357-12416`).

Trace (`certificate.qnt`, `certV6::conflictingCertificatesWitness`; committee {0,1,2,3}, threshold 3,
leader of slot s is s mod 4):

1. Slot 0: seat 0 seals B1' on the shared parent and signs it. Its delivery is delayed.
2. Slot 1: seat 1, not holding B1', seals B1 on the same parent and signs it.
3. Seats 2 and 3 accept B1 and sign it. B1 holds {1, 2, 3}: a quorum.
4. Slot 2: seat 2 seals a block carrying the certificate for B1. Seat 2's certified floor is now B1's height.
5. B1' reaches seats 3 and 1, which have not yet received seat 2's block. Both branches are one block
   over one slot; B1' opened the earlier slot, so `compareBranches` prefers it (`urd.ts:540-543`).
   The fork is above their certified floor, so Skuld judges rather than refuses, and both
   reorganise onto B1' — and sign it, since their head changed and nothing remembers the height.
   B1' holds {0, 3, 1}: a quorum.
6. Slot 3: seat 3 seals a block carrying the certificate for B1'.

Two certificates, one height, two blocks. Not one seat deviated from the code.

Replayed on the real code: four `BlockchainCore` instances on a v6 schedule, blocks delivered as
independent copies, signatures produced by `attestBlock` and admitted by `admitAttestation`, the
two certificates built by `produceBlock` itself. Both certificates name the same height and
different block hashes, and the certifier of B1 reports B1 `'final'`.

At 160 seats the same race needs at least 54 committee members (`2t - n`) to accept and sign both
blocks inside the freshness window, and a producer on each side holding a quorum. A gossip
partition with two producers sealing seconds apart — the shape of 2026-10-08 at height 561 — is
that situation.

**Consequence: a permanent split, of finality and of the chain** (`finalityStallWitness`,
`finalityStallLivenessWitness`). Continuing the trace: seat 1 receives seat 2's block (two slots
beat one; the fork is above its floor), reorganises back, and its floor becomes B1; seat 0 receives
seat 3's block and its floor becomes B1'. Seats {1, 2} now refuse every branch without B1 and
{0, 3} every branch without B1' (`skuld.ts:1241-1262` with `irreversibleHeight() = certifiedFloor`,
`blockchain.ts:10897`). No side holds 3 members, so no certificate can ever form again; after GST
eight synchronous rounds certify nothing. Every seat honest and online.

### F2. A reorganisation above the certified line can lower it — FIXED

**Fixed:** after a reorganisation the certified floor is now `max(own, trial)`
(`blockchain.ts:10539`), and `skuldCertificateLine` and `certV6` model that. The pre-fix rule is kept
as `skuldRetiredTrialFloor`, expected to violate both reorg-bound invariants. The real-code replay
below is `tests/integration/v6-certified-floor-reorg.integration.test.ts`, which now asserts the
fixed behaviour, including step 4. What follows describes the code before the fix.

Rule: after a reorganisation the node took the trial core's certified floor whole
(`blockchain.ts:10307` before the fix). The trial is a fresh `BlockchainCore` replaying the rebuilt chain from
genesis (`:10173-10211`), so its floor counts only certificates the new chain itself carries
(`noteCertifiedBlock`, `:12426-12436`). The comment at `:10302-10306` argues the trial's line "can
only equal or exceed this node's" because a reorg is refused below the certified floor. That
holds for the certified *block*, not for the block *carrying* the certificate, which sits above
it and can be displaced.

Trace (`skuld.qnt`, `skuldRetiredTrialFloor::trialFloorWitness`):

1. Heights 1, 2, 3 sealed; the block at 3 carries the certificate for 1. Certified floor 1; height 1 is reported `'final'` and is irreversible.
2. A branch forking at 2 (above the floor, so judged, not refused) wins fork choice and carries no certificate.
3. The trial replays 0, 1, 2 and the new blocks, finds no certificate, and the floor falls to -1. Height 1 now reports `'confirming'`.
4. A branch forking at 0 is judged and wins: height 1, which this node certified and reported final, is rewritten.

Replayed on the real code, steps 1 to 3: a seat holding the only quorum for P seals R certifying
P (`finalizedAt()` = P, `finalityStatus(P)` = `'final'`, `irreversibleHeight()` = P); two other
seats extend P's child without R and without a quorum; the seat reorganises onto their two-slot
branch, and `finalizedAt()` and `irreversibleHeight()` fall below P while `finalityStatus(P)`
turns from `'final'` back to `'confirming'`. Step 4 was replayed when the fix was written: four
fresh seats holding only P's parent's history extend it for six slots; before the fix the seat
reorganised onto that branch and P, which it had reported `'final'`, was rewritten.

With the fix (`max(own, trial)`) the seat keeps `finalizedAt()` = P, `irreversibleHeight()` = P and
`finalityStatus(P)` = `'final'` across the reorganisation, and refuses the step-4 branch, which a
seat that never held P's certificate adopts. That variant satisfies both reorg-bound invariants in
every check run. The floor is held in memory: a restart re-derives it from the certificates the
chain carries, so a node restarted after such a reorganisation comes back with the lower line.

**Under Eiðr the finding stands and the fix holds.** A block P is finalized by the link
certificate P -> C, C its child, carried in a block R above both, so R can still be displaced by a
branch forking at C. Fork choice now ranks the justified key first, so that branch must justify a
checkpoint at least as high as C: the three seats that never saw R vote P -> R' (allowed by both
rules: a higher target, the same source) and S' carries it, justifying R' and finalizing nothing.
The replay (`v6-certified-floor-reorg.integration.test.ts`, every vote by `finalVote`, every
certificate by `produceBlock`) has the seat holding R adopt that branch, keep `finalizedAt()` = P,
refuse a branch forking below P that a seat without R adopts, and rise when the adopted branch
finalizes higher. With the floor taken from the trial, the first two fail.

**The justified checkpoints are not kept the same way, on purpose.** They are taken whole from the
trial (`eidrJustified`, beside the floor in `tryBestFork`), as `eidr.qnt` holds them per chain
(`Block.just`). They decide which carried certificate is valid, since a certificate's source must be
justified below it on the chain that carries it, so a node that kept a checkpoint justified only by
a displaced block would accept a certificate every node that never held that block refuses: a split
on one block. What a reorganisation could lower is the justified KEY, and fork choice forbids that:
an adopted branch carries a justified checkpoint at least as high as the node's own. The replay pins
both: after the reorganisation the seat that held R votes the same link as a seat that never did,
and a branch longer on slots filled that displaces R and justifies nothing as high is not adopted.

### F3. The plan's height lock does not stop conflicting finality

With the lock exactly as stated, F1's step 5 cannot happen — seats 1 and 3 may not sign B1' — but a
certificate for a *descendant* of B1' can still form: seat 0 seals on B1' at slot 4, and seats 1
and 3, having moved to B1', sign that block at height 2, where they have signed nothing. Slot 5's
leader certifies it (`certHeightLock::heightLockCrossHeightWitness`). A certificate finalises its
whole prefix (`blockchain.ts:12125-12127`), so B1 and B1' are both final, at different heights, with
every seat honest. "No two certificates at one height" holds and is not enough: the invariant that
matters is that certified blocks lie on one chain.

### F4. A prefix lock is safe and can stall forever

A lock that forbids signing anything not on one chain with everything signed before closes F1 and
F3: every safety check holds with 0 and with 1 Byzantine member. It is not live without an unlock
rule: if seats {0, 3} sign B1' and {1, 2} sign B1 at one height (an ordinary race), no later block
can gather 3 signatures, whichever branch fork choice settles on (`prefixLockStallWitness`,
`prefixLockLivenessWitness`). This is the classic lock-liveness problem; Tendermint resolves it with
rounds and proof-of-lock unlocking, Casper FFG with source and target votes and the surround rule,
Alpenglow with skip certificates. The model shows the need; it does not choose among them.

## For the owner

- **Do not schedule rule version 6 as written.** F1 is a safety failure with no Byzantine seat.
- **F2 is fixed**: the certified floor is ratcheted across a reorganisation (`max(own, trial)`,
  `blockchain.ts:10539`) instead of taken from the trial. It did not need the vote redesign. What is
  left of it is the restart: the floor is re-derived from the chain, not persisted.
- **The lock rule needs to be a prefix-consistency rule plus an unlock mechanism**, not the
  per-height rule in the plan; F3 and F4 are the two halves of why.
- Certify-as-work terminates and needs the heartbeat to stay on for records whose signatures were
  lost; nothing to change.
- **The redesign (Eiðr, above) is built and dormant, and is not a reason to schedule v6 either.**
  Rule version 6 is scheduled nowhere. Before any owner schedules it: external review of the
  vote and certificate design and of `eidr.qnt`, and the F2 floor fix. The persisted lock
  (`src/node/eidr-lock-file.ts`) and the opt-in final-vote topic (`src/network/eidr-gossip.ts`) are
  built and dormant below version 6; the model does not cover either (a seat's memory across a
  restart and the transport are outside it), so their checks are the integration tests that name them.

## Limits

- The model can drift from the code. Every rule cites its lines; the checks only re-run the model.
  When those lines move, re-read them.
- Signatures are visible to every producer at once and a producer may certify any certifiable
  height in its window, which over-approximates what a real producer holds. Every counterexample
  above was checked to need nothing more than a producer holding signatures it was sent.
- Random simulation did **not** find F1 by itself: 40,000 runs of 16 steps (rust backend, seed
  `0x5eed6`) found no violation. The witnesses and the replay on the real code are the evidence.
  Simulation finding nothing is weak evidence of anything.
- Apalache does not reach the certificate model at the depth that matters. A bounded run of
  `certV6` / `NoTwoCertsOneHeight` to 8 steps (the length of F1's witness) checked every execution
  up to 5 steps with no violation in 8 minutes, then spent 12 minutes on the sixth step and was
  stopped. Nothing about `certificate.qnt` is claimed as proved; its safety rows are simulated or
  shown violated by a witness.
- The standby leader (rule version 5) appears only as its fork-choice step in `norn.qnt`; whether a
  standby can lead twice was not modelled.
