<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# Hard forks and upgrades — changing consensus safely

**Audience:** consensus engineers deciding how a change ships, and operators carrying it onto a
running network.
**Scope:** the definitive guide to changing what a block *means*. It consolidates and points at the
runbooks rather than repeating them. Read the ones it names before you act.

| You want to… | Go to |
|---|---|
| classify a change and roll a build onto nodes | RUNBOOK_UPGRADE.md |
| schedule a consensus rule change by vote | §3, then [GOVERNANCE.md](GOVERNANCE.md) |
| re-genesis / do a genesis-changing fork | §2.2, then RUNBOOK_RAGNAROK.md |
| undo an upgrade that went wrong | §6, then RUNBOOK_ROLLBACK.md |
| run a sovereign / business chain | BUSINESS_FORKS.md |
| recover an accidental partition fork | §5, then design/FINALITY_PARTITION.md |

**The whole of this document rests on one default: a consensus change ships as a scheduled Logretta
rule version, with genesis untouched. A genesis-changing fork is the exception, for a change that
cannot be expressed as a rule.** §1 is the mechanism, §2 is the choice, and everything after is how
to carry it out without forking the network by accident.

---

## 1. The mechanism — Logretta

`src/core/logretta.ts` is the register of consensus **rule versions**. Read its module header
once; it is the authority and this section is the summary.

**A rule version is a single integer**, not a set of feature flags. One linear ordering means a
node answers one question — *is my build this version* — and can answer it before it judges a single
block. Each version carries a `ConsensusRules` payload: the concrete values in force while that
version is live (today `aresCompilerVersion`, `settlesDerivedIdentities`,
`requiresProvedValidatorSeat`). A payload may only hold a rule some code path actually **reads** —
`verifyLogrettaRegistry` refuses two versions with identical payloads, because a version that
changes nothing is a coordination point with nothing to coordinate.

**A chain carries a schedule**, ascending by height, starting at height 0:
`[{version, activationHeight}, …]`. `consensusRulesAtHeight(schedule, height)` returns the rules in
force at a height — the greatest activation at or below it. A node replaying history therefore
applies the rules that were live **then**, not the rules that are live now. That is the property
that lets a node restart, replay, and reach the same state root it produced.

**`GENESIS_RULE_VERSION`** is the version a chain is in force under when its genesis names no
schedule. A genesis that departs from the baseline says so, and the departure is covered by the
genesis hash (`genesisConsensusFold`) — which is what makes it a different chain rather than a
different opinion about the same one.

**The refusal is the safety property.** A node that reaches a height whose rule version it does not
implement **stops** with a named reason. It does not fall back to the newest version it knows, and
it does not fall back to the oldest — both are the fork. `consensusRulesAtHeight` throws rather than
defaulting; `resolveConsensusRules` returns a verdict for a status line. Two refusals, two actions:

- **`unknown-version`** — the schedule names a version this build has never heard of. *Upgrade the
  build.* This is the normal, expected state of an old node after a rollout is scheduled: it keeps
  validating every height below the activation perfectly, and stops exactly at the activation and
  not a block earlier.
- **`not-implemented`** — this build knows the version by name but cannot apply it, because a rule
  in it names a capability this binary lacks (today: the compiled-in AresLang compiler). `buildImplements` folds `RULE_CHECKS`, one check per `ConsensusRules` member, so the verdict and
  the sentence explaining it cannot disagree.

**Where a node reaches this.** `assertNetworkRulesImplemented` (`src/core/snotra.ts`) turns the
question for a named realm into a refusal with an exit code, before a socket opens.
`BlockchainCore` (`src/core/blockchain.ts`) resolves the rules at block-judgement time from the
schedule it holds. The schedule lives on `LedgerManager.consensusSchedule` (a `LogrettaSchedule`)
and folds into the state root, so two nodes cannot hold different schedules and both report a valid
chain.

---

## 2. Two kinds of change

RUNBOOK_UPGRADE.md §0 classifies every change into three kinds: **A** a
rolling restart (nothing a peer can see), **B** the state transition moved (genesis hash may be
unchanged), **C** the genesis moved. This document is about B and C — the two that are hard forks.
The first question is always: *can this be expressed as a `ConsensusRules` member?*

### 2.1 Keep-genesis, in-place upgrade — THE DEFAULT

A new Logretta rule version, activated at a chosen height `H`. **Genesis hash, chain identity and
every key are unchanged. Behaviour below `H` is byte-identical.** The chain is the same chain; it
starts applying a different rule from `H` onward. This is the right shape for anything that fits a
`ConsensusRules` member: an AresLang compiler bump, Nafnfestr identity settling, a bond-driven
seating rule.

Consequences, stated plainly:

- Nodes that upgrade before `H` follow straight through the activation.
- A node that has not upgraded by `H` meets a version it cannot implement and **stops** — it does
  not fork onto a minority chain. That is the designed outcome; the activation lead (§3) is the
  window to avoid it.
- History is preserved. Blocks below `H` keep validating under the rules they were sealed with.

### 2.2 Genesis-changing hard fork / re-genesis — THE EXCEPTION

A new genesis means a new genesis hash, which means a **new chain identity**. Use it only when a
change cannot be expressed as a rule version — for example altering the hashed `BlockHeader`, which
no `ConsensusRules` member can reach (see design/FINALITY_PARTITION.md
§6.3 for the one concrete case: consensus-level finality needs the attestation set inside the header,
and that is a header change).

The honest cost, because it is large and irreversible:

- **Keys, history and bindings change.** The node set is inside the genesis hash
  (BUSINESS_FORKS.md §5.2), so transaction signatures, block signatures,
  contract authorizations (`chainBinding`), the Feeless Pool address and the Althing roll all move
  or no longer apply. A re-genesis keeps **no** sealed blocks.
- **The two builds cannot peer at all** — the clean partition of RUNBOOK_UPGRADE.md
  §5.1. This is the *safer* failure mode, because it is loud and immediate.
- **It is a coordinated restart.** Every operator agrees in advance on the new genesis and the
  cutover. RUNBOOK_RAGNAROK.md is the halt that stops the old chain while you
  decide; note it **cannot start the new one** — lifting a halt and standing up a new genesis is
  every operator by hand.

Midgard is the worked precedent, recorded in `src/core/snotra.ts`: Midgard I had sealed 51,480
blocks before Nafnfestr and AresLang 1.3.0 existed, so activating either underneath it would have
re-judged its own history. The owner chose a **re-genesis** (Midgard II, hash moved from `102d5848…`
to `e88a8753…` via a generation marker in the chain name) over a `schedule-rules` vote on the
running chain. The genesis hash *moved on purpose*: the schedule is not in the genesis hash, so
leaving the name alone would have produced a chain with byte-identical identity and different state
roots from block 0 — a match for anyone checking they were on the right network, and wrong.

---

## 3. The coordinated rollout (keep-genesis)

This is the procedure for §2.1. It has an off-chain half (get the build everywhere) and an on-chain
half (schedule the activation). **Do them in that order.** A rule scheduled before the build is on
every node is a scheduled network halt.

### 3.1 Deploy the build to every node *before* `H`

1. **Build coherence first.** Every node on the network must run a build that implements the version
   being scheduled, and the Bifrost handshake advertises consensus rule versions — a node even one
   build ahead or behind on an exact-match wire version gets zero peers though the socket is open.
   Because a build advertises every version it *implements*, not only the ones scheduled, this
   applies **during the deploy as well as after `H`**. A build that adds an unscheduled version
   is refused by every node still on the old build, so it cannot be rolled out host by host until
   a tolerant release (schedule-trimmed rule-version adverts) is on every node first. See
   RUNBOOK_V4_ACTIVATION.md Phase 1 and
   BUILD_AND_RELEASE.md. A build whose compiler is named by no rule
   version fails `verifyLogretta` at the register, so a consensus-affecting change cannot ship
   without a declaration.
2. **Gate and classify the candidate** per RUNBOOK_UPGRADE.md §1–§3:
   typecheck, tests, the genesis-identity check (kind C), and the canary (kind B — nothing else
   finds a silent state-transition change).
3. **Snapshot and verify the held height BEFORE swapping any build.** An upgrade that loses chain
   history is a real trap: a build that computes state differently, or a restore that does not
   reproduce the root, surfaces as a node on the wrong chain reporting itself healthy. Take the
   backup and prove the height is held per RUNBOOK_BACKUP.md, and run the
   rollback preflight (`scripts/rollback.mjs`) forwards so you know the new build can replay this
   chain, per RUNBOOK_ROLLBACK.md §3.
4. **Roll one host, watch it, then the rest** — RUNBOOK_UPGRADE.md §3 U5/U6.
   No orchestrator exists; it is per host, by hand, watching five status fields each time.

### 3.2 Schedule the activation on-chain

Once the build is everywhere and verified, a `schedule-rules` governance action appends
`{version, activationHeight}` to the chain's schedule. The proposal path (Odin's enactment check in
`src/governance/odin.ts`) and the replay path (`LogrettaSchedule.append` in `src/core/logretta.ts`)
read one constant against one height, so a vote cannot pass a record the replay refuses.

```sh
strblk wallet propose schedule-rules <version> <activationHeight>
```

Then the ordinary governance path: a vote (the seven-day `governance.votingWindowMs` default), the
**30-day governance-change timelock**, then `execute`. Four properties make it safe, each with a test
(`tests/integration/rule-schedule.integration.test.ts`):

| Property | Why |
|---|---|
| Carries its own height | Voted, in a block every node replays. Nothing changes without a height. |
| Minimum lead — **1,325 blocks** (`logretta.minRuleActivationLead`; about 66 minutes at the 3 s target, about 22 hours at Asgard's ~60 s cadence) | A node syncing from behind meets the record long before the height it names. The lead is the upgrade window, not a grace period after it. |
| Append-only, ascending | A height or version at or below one already scheduled is refused, so nothing re-judges a sealed block. |
| Consensus state | Folded into the state root, absent while nothing is scheduled. Two nodes cannot disagree and both report valid. |

The activation lands in the register at the enacting height **+ 1**, and the rules change at the
height it names (a much larger number — the two are separate fields so they cannot be confused).

**Two lead floors are written down, and only one is enforced.** The `schedule-rules` path enforces
`MIN_RULE_ACTIVATION_LEAD` = **1,325 blocks** (Logberg `logretta.minRuleActivationLead`), measured
from the enacting height. Logberg also states `consensus.ruleActivationMinLeadBlocks` =
**28,800 blocks** (with a 2,592,000-block ceiling), read by `scheduleRuleActivation` in
`src/core/logretta.ts` — but no production path calls that function, so the 28,800 floor and the
ceiling are **not enforced** on a `schedule-rules` record. Which figure should be the floor is an
owner decision; until it is made, 1,325 is the one the chain applies. An activation that also
clears 28,800 blocks satisfies both.

### 3.3 The residual hazard

**The CLI refuses a version this build does not implement; the chain deliberately does not.**
`parseGovernanceAction` runs during block application, so refusing there would split the network at
the *vote* — a split no operator can avoid — rather than at the activation, which every operator
avoids by upgrading in time. So the check is advisory, on the submission surface only. The
consequence, stated so it is not discovered: **a passed vote naming a version nobody implements
halts the chain at the height it names, and there is no action that un-schedules one.** Treat a
`schedule-rules` vote with the same care as a `halt-chain` vote.

### 3.4 Scheduled on Asgard: rule version 12 at height 80,000

Asgard's compiled schedule is `[3 from 0, 12 from 80,000]` (`ASGARD_RULE12_HEIGHT`, Logberg
`chain.asgardRule12Height`, `src/core/snotra.ts`). It is a release-scheduled activation, the
keep-genesis kind of §2.1: no vote scheduled it, and no vote may. Asgard goes from version 3 straight
to 12 and never schedules 9 or 11. The development realm stays on 3, and Midgard III on 3 then 8.

**What version 12 carries.** Version 12, `nafnvordr-stadgengill` (`src/core/logretta.ts`, record 12),
is version 3 plus three rules, taken together at one height:

- **The names rule** (versions 9 and 10, **Nafnvörðr**, `src/identity/nafnvordr.ts`): a block is
  invalid if it books a name of 1 to 4 characters without a signed approval, which binds the chain,
  the name, the receiving wallet, its date and its expiry (30 days at most) and books once. A wallet
  holds one unproved booking at a time.
- **Missed-turn suspension** (version 11): a seat that leaves ten due turns in a row unsealed is
  skipped by the producer rotation from the next epoch anchor, until it seals again. It is not
  ejected, not slashed and loses no balance; it stays seated and still counts in the quorum
  denominator. A missed turn is read from sealed blocks alone, so every node and every replay
  charges the same seats.
- **The bounded standby leader** (**Staðgengill**): a slot whose leader is absent may be sealed by
  its one standby, `roster[(slot × stride) mod N]` (`TyrSchedule.standbyLeaderForSlot`,
  `src/core/tyr.ts:462`), where the stride is the first whole number at or above `0.618 N` that is
  coprime with `N`. The standby is lawful only when its block's slot and stamp are at least 90 s
  (the grace, Logberg `consensus.standbyLeaderGraceMs`) past its parent's; the slot's own leader stays
  lawful throughout, and fork choice prefers the leader over its standby at one slot. The standby is
  named by the slot number and the committed rotation alone, so every node names the same seat.

**Measured** (101 seats, 50 of them offline and consecutive in rotation order, every block an idle one
sealed a heartbeat after its parent): the worst gap between blocks was 183 s in every epoch under
version 3, and 90 to 96 s under version 12, with a mean of 70 to 76 s. Every core accepted every
standby block, and the replay from genesis and the restore from a snapshot equalled the live node
byte for byte. Below the activation, the Asgard schedule sealed the same producers, block hashes and
snapshot as the build before it.

**What an operator does.** Every seat and every follower must run a build carrying this schedule
before height 80,000 (§3.1). A node declares 12 on the wire only from the tip before the activation
(79,999); up to tip 79,998 it declares `[2, 3]`, the set its older peers compare against. A build
without the schedule does not stop at 80,000, because to it the schedule is still `[3 from 0]`: it
refuses the first standby block as out of turn and forks off there. `consensusSchedule` over
JSON-RPC answers the schedule a node holds, and `parameters` the AresLang compiler a deploy landing
in the next block must be built with; versions 3 and 12 both pin `areslang-1.3.0`.

---

## 4. Worked example — the `permissionless-admission` rule (register version 5, designed as v4)

This shows the §3 procedure end to end on a concrete rule. **State of the register in this tree:**
`src/core/logretta.ts` declares versions **1–6**, and every realm in `src/core/snotra.ts` (dev,
Midgard, Asgard) is in force under **version 3 from height 0**. Version 4 is the USD-target domain lock (Gullveig). The `permissionless-admission` rule
is **version 5** in the register (it was designed as "v4" and renumbered when version 4 landed
first), with finality gating as version 6. Both are built in this tree, **OFF on every
realm until scheduled**, genesis untouched, and pre-rule behaviour byte-identical — exactly the
posture versions 2 and 3 held before they were activated. It is not scheduled, not in force and not
deployed on any realm. This section is how it *would* be rolled out. See
design/PERMISSIONLESS_ADMISSION.md for the design.

What the rule changes (all expressible as `ConsensusRules` members, which is why it is a keep-genesis
upgrade and not a re-genesis): **bond-driven Skadi seating** (a seat is earned by a posted bond
rather than only by genesis declaration or governance vote), **Dómr committee finality** (a block's
finality is backed by a measured committee quorum — the fix line of
design/FINALITY_PARTITION.md, promoted to a rule), and a **bounded
Tyr standby-leader** (`src/core/tyr.ts`) so a dead slot does not stall the chain.

Why it must be a versioned rule and not a silent ship: each of those moves the state root or the
set of valid blocks. A node that seats on a bond and a node that does not derive different validator
rolls from the same block; a node that requires a committee quorum and a node that does not disagree
about which blocks are final. Two builds would compute two chains — which is the exact failure
Logretta exists to refuse.

Rollout, following §3:

1. **Declare it.** Add the version record to `RULE_VERSIONS` in `src/core/logretta.ts` with its new
   `ConsensusRules` members, its `what` and its `whyItIsAConsensusRule`, and give each new member a
   `RULE_CHECKS` entry and a `buildCapability()` answer. `verifyLogrettaRegistry` enforces that the
   payload differs from every earlier version and that this build implements it.
2. **Ship the build to every node and verify** — §3.1. Until it is activated anywhere,
   `describeNetworkRules` reports the realms as still on version 3 and a node that has the new build
   keeps following the live chain unchanged, because the schedule has not named the version.
3. **Choose the height and schedule it** — §3.2, per realm, respecting the 1,325-block lead and the
   seven-day vote plus 30-day timelock:

   ```sh
   strblk wallet propose schedule-rules 5 <activationHeight>
   ```

   On Asgard the recommended activation height is **at least about 108,000**. That is a
   recommendation for review, not a rule: the owner chooses the height, and the only bound the chain
   enforces is the 1,325-block lead from the block that enacts the record, about 37 days after the
   proposal.

   On the dev realm, where the chain is rebuilt from genesis constantly, the version would instead
   be baked into the realm schedule from height 0 (as version 3 already is), because there is no
   history to protect.
4. **At the activation height**, every node on the new build applies bond-driven seating, committee
   finality and standby leadership together. Any node that missed the window stops with the
   `unknown-version` refusal and its operator upgrades — it never forks.

---

## 5. Forks that are NOT consensus changes

Two things wear the word "fork" and neither is a Logretta change.

### 5.1 Accidental network-partition forks

A gossip partition lets two honest producer sets each extend their own branch. Nobody equivocates;
it is a liveness event. The danger is the finality rule turning it permanent:
design/FINALITY_PARTITION.md is the measured Asgard incident where a
**depth-only** finality line (`head − requiredConfirmations + 1`, ratcheted) made every branch that
could produce twelve blocks declare its own blocks irreversible — so each side locked a conflicting
history **below the line** and the split could not be reorganised. Four branches, 957 and 985 blocks
deep, beyond any automatic reorg.

The fix, shipped on that branch, is **finality over the full set rather than over this node's own
production**: the line that *refuses* a reorganisation reads a measured committee quorum and
fail-closes when it cannot measure one; the depth line stays and only *reports*. A branch that
cannot show agreement for the block it would protect locks nothing, stays reorganisable, and
converges on whatever `compareBranches` ranks first — a strict total order, so every honest node
reaches one head (`src/core/skuld.ts`). This is the content the
design/RESILIENCE_AND_SELF_HEALING.md companion collects;
design/FINALITY_PARTITION.md is the incident and the measurement it
rests on.

**Recovering a partition fork** (an operator action, not a consensus change):

- **Reset only chain state. Keep the seat keys.** Stop the node, move `chain/` aside (do not
  delete — it is evidence), keep `identity.json`, and resync from a known-good peer. You keep your
  identity and your seat. RUNBOOK_ROLLBACK.md §6 is the exact commands.
- **Never rewind at or below the finality line.** Re-sealing at a height you have already gossiped
  as settled is a provable equivocation; Skuld raises a `GjallarhornAlarm` any third party can
  verify and **Nidingr** takes your seat. You would turn an outage into a slashing.
- **Why minority finalization must be prevented at all:** a branch backed by a minority of the roll
  that is allowed to call its own blocks irreversible is a guaranteed permanent split. Finality must
  be a property the whole set can evidence, which is why the quorum line fail-closes rather than
  ratcheting on local production.

A deep, already-existing partition (like the Asgard four-branch case) is **beyond automatic reorg**
and needs a person: one history is chosen and the other hosts are resynchronised from it. The fix
prevents the next one; it does not heal one already 957 blocks deep.

### 5.2 Deliberate business forks

A new sovereign chain launched from its own genesis — a different people with their own hall. This
is not an upgrade and nothing about it touches the parent chain. It is a genesis-changing fork by
construction, and it is fully covered by BUSINESS_FORKS.md: what it inherits
(the whole software), what it must replace (genesis, keys, chain id, owner domain), what is
irreversible once the genesis is fixed, and the `scripts/fork.mjs` one-command path.

---

## 6. Rollback / abort an upgrade

RUNBOOK_ROLLBACK.md is the full procedure; this is what is specific to a
consensus change.

- **A build rollback is safe** — put the old `dist` back and start it on the same data directory.
  Chain state is not touched in either direction, which is why rolling forward and rolling back are
  the same three steps. Run the `scripts/rollback.mjs` preflight first; a refusal that two builds
  disagree about one chain on disk is a hard fork wearing a version number — do not proceed.
- **A scheduled rule activation cannot be un-scheduled** (§3.3). Once a `schedule-rules` proposal has
  executed, the activation is append-only chain state. If the version it names turns out to be
  unimplementable, the only stop is a `halt-chain` vote before the activation height
  (RUNBOOK_RAGNAROK.md) — and a network halt ends the chain; it is not a
  pause button. The defence is the lead and the timelock: use the window to confirm every node is on
  a build that implements the version.
- **Never rewind chain state at or below the finality line**, in any direction, for any reason. It
  is an equivocation and it is irreversible — §5.1.
- **If a kind-B rollout is already diverging mid-flight**, a local halt (`strblk node --halt-at H
  --halt-reason "…"`) stops your node immediately while you roll it back.

---

## 7. Pre-fork checklist

Before scheduling any consensus change (keep-genesis), confirm every line:

- [ ] The change is expressible as a `ConsensusRules` member. **If not, it is a re-genesis (§2.2),
      not this procedure.**
- [ ] A new rule version record is declared in `src/core/logretta.ts`, with a distinct payload,
      `RULE_CHECKS` and `buildCapability()` entries for every new member, and `verifyLogretta`
      passing.
- [ ] The candidate build is gated (typecheck, tests) and classified, and the canary has run for a
      kind-B change (RUNBOOK_UPGRADE.md §1–§4).
- [ ] The current height is snapshotted and verified to be held, and the rollback preflight clears
      (RUNBOOK_BACKUP.md, RUNBOOK_ROLLBACK.md §3).
- [ ] The build implementing the version is deployed to **every** node and each reports healthy
      (§3.1). Build coherence verified (BUILD_AND_RELEASE.md).
- [ ] `describeNetworkRules` on a representative node shows the realm's schedule and confirms this
      build implements the version to be scheduled.
- [ ] The activation height gives at least the 1,325-block lead from the enacting height (the
      enforced floor; the 28,800-block Logberg figure is not enforced, §3.2), and the seven-day
      vote plus 30-day governance-change timelock is understood.
- [ ] It is understood that a node not upgraded by the activation height **stops**, and that the
      scheduled activation **cannot be un-scheduled** (§3.3).
- [ ] An operator with a terminal is watching the rollout — there is no automated watcher.

For a genesis-changing fork, use the RUNBOOK_RAGNAROK.md and
RUNBOOK_CUSTODY.md checklists as well: a new genesis is a key ceremony and a
coordinated restart, not an operation.

---

## 8. Where the code and the companions are

| Thing | Where |
|---|---|
| Rule versions, the schedule, the refusal | `src/core/logretta.ts` (`KnownRuleVersion`, `GENESIS_RULE_VERSION`, `ConsensusRules`, `RULE_CHECKS`, `scheduleRuleActivation`, `LogrettaSchedule`) |
| Per-realm schedules and the start-up refusal | `src/core/snotra.ts` (`consensusSchedule`, `assertNetworkRulesImplemented`, `describeNetworkRules`) |
| Where a node resolves rules at block-judgement | `src/core/blockchain.ts` (`consensusScheduleInForce`, `adoptBaseline`) |
| Fork choice and equivocation witness | `src/core/skuld.ts` (`compareBranches`, `GjallarhornAlarm`) |
| Standby leadership | `src/core/tyr.ts` |
| The `schedule-rules` governance action | `src/governance/actions.ts`, `src/governance/odin.ts`, `src/governance/effects.ts` |
| Classifying and rolling a build | RUNBOOK_UPGRADE.md |
| Coordinated halt / re-genesis | RUNBOOK_RAGNAROK.md |
| Rolling back a node | RUNBOOK_ROLLBACK.md |
| Backup and restore | RUNBOOK_BACKUP.md |
| Governance mechanics | [GOVERNANCE.md](GOVERNANCE.md) |
| Partition-fork incident and finality fix | design/FINALITY_PARTITION.md, design/RESILIENCE_AND_SELF_HEALING.md |
| Permissionless admission design | design/PERMISSIONLESS_ADMISSION.md |
| Sovereign / business chains | BUSINESS_FORKS.md |
| Operations overview | OPERATIONS_HANDBOOK.md |

---

*Created by Alexandru Marius Stratulat and the SourceLess Team.*
