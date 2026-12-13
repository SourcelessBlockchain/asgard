<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# Governance — ownership, stewardship, and 51% decisions

Date: 2026-08-29

## 1. The creator

The admin and creator domain is **`STR.ALEX`**.

It is bound to a real person, and that person's legal names are **deliberately not written
into this repository**. What is committed is a hash:

```
CREATOR_IDENTITY_COMMITMENT = 7daca74c164e624291abc4c6dc10888199c7fd0e85414ea8a77d39a210c3a215
```

Anyone can verify a claimed identity against it; nobody can read the identity out of it.
The plaintext aliases live in `.owner-identity.local.json`, which is gitignored.

> **Why a commitment and not the names.** The instruction was to keep it private but note it
> internally. A name written into a tracked file is not private — it is one repository
> setting away from public, permanently, and it stays in git history even if deleted later.
> A commitment gives the same binding with none of that exposure: reveal the aliases when
> you need to prove ownership, and `verifyCreatorIdentity()` returns true.

To prove ownership: `verifyCreatorIdentity(['<alias>', '<alias>', ...])`.

> **One thing to be straight about.** `LICENSE` already carries the copyright holder's name
> in plaintext, and has since the first commit — that is normal and intentional for a
> copyright notice, and this document does not undo it. What the commitment achieves is
> narrower and still worth having: the **full alias set** used for identity verification is
> not published, and no *additional* personal data was added to the repository to record the
> ownership binding. If the goal is that the name should not appear at all, `LICENSE` is the
> file to change, and that is a decision about how you want to hold copyright, not a code
> change.

## 2. Ledger ownership

Every ledger is owned by **`STR.SOURCELESS`** and operated by a steward domain. Decisions
about a ledger are routed to the steward's voting pool, so a change to the financial ledger
is decided by the domain accountable for finance rather than by whoever holds the most keys.

| Ledger | Kind | Steward | Governed by |
|--------|------|---------|-------------|
| STR | token | STR.TREASURY | pool:STR.TREASURY |
| CCOS | token (financial only) | STR.TREASURY | pool:STR.TREASURY |
| ARSS | token | STR.STAR | pool:STR.STAR |
| STR_USD | token | STR.TREASURY | pool:STR.TREASURY |
| ESTR | token | STR.GROK | pool:STR.GROK |
| WSTR | token | STR.OBI | pool:STR.OBI |
| WNFT | identity | STR.ALEX | pool:STR.ALEX |
| STARW | **machine** | STR.STARWARS | pool:STR.STARWARS |
| FEELESS_POOL | pool | STR.TREASURY | pool:STR.TREASURY |
| ENERGY_STR_POOL | pool | STR.GROK | pool:STR.GROK |
| STABLE_STR_POOL | pool | STR.TREASURY | pool:STR.TREASURY |
| CHAIN | **chain** | STR.ALEX | **pool:althing** |

`kind` matters: STARW holds machines, WNFT holds identity, and neither is currency.

`CHAIN` is not a ledger and holds no balance. It is a row in the same table because
chain-wide parameters have to be decided by somebody, and the alternative to giving them a
steward here is a second, parallel notion of authority that nothing else in the tree uses.
A proposal may only be raised in the pool that governs the ledger it names — `propose()`
refuses anything else — so the treasury cannot set the block target by raising the proposal
in its own room.

## 3. Voting pools

**One pool per STR.domain** — one for each domain the genesis declares — **plus the
Althing**, the network assembly, whose roll is every declared node at its declared validation
power. A proposal is raised against the ledger it affects, routed to that ledger's governing
pool, and passes with **more than half of the pool's registered voting power**.

### The Althing, and why chain-wide parameters do not belong to a steward

`CHAIN` used to be governed by `pool:STR.ALEX`, the steward's own pool. That pool has one
member holding all of its power, so 51% of registered power was one member voting for
itself: `chain.requiredConfirmations`, `chain.blockTargetSeconds` and the governance
timelocks were each one signature away from changing.

They are now decided by the assembly. `STR.SOURCELESS` still owns the row and `STR.ALEX`
still stewards it — the steward raises and operates, the network decides. On the deployed
set that is **33,844 of 66,360 power, which is 663 independent node keys at best**. No
coalition of the 21 special domains reaches it: they hold 1,760 between them, 2.6%.

Two properties of the pool worth stating:

- **Its id is `pool:althing`, which no domain can spell.** `poolIdFor` only ever produces
  `pool:STR.<identifier>`, so no domain registration can collide with the network's roll.
- **The roll comes from the chain's own genesis**, never from a compiled-in table. The
  genesis hash commits to `spec.nodes`; seating the electorate from anywhere else would let a
  chain commit to one validator set and be governed by another.

**Liveness.** The bar is measured against registered power, not turnout, and it stays there.
A quorum computed from whoever showed up lets two members in a room decide anything. The
consequence is real and is stated rather than designed around: if more than 49% of registered
power is unreachable, chain-wide governance stops — including the roll change that would
repair it. The answer to an absent node is `remove-member`, which lowers the denominator by a
vote that is visible and itself timelocked at thirty days; it is not a lower percentage.

Four properties the arithmetic has, each guarding a way governance is normally broken:

| Property | What it prevents |
|----------|------------------|
| ~~Threshold is against **total registered power**, not turnout~~ — **superseded 2026-09-13, see below** | Two members in a room deciding everything |
| One member, one vote, **never recast** | Flipping a result after seeing it |
| Proposals **expire** | An old majority executing years later, after power has shifted |
| **Against-votes close a proposal** once passing is impossible | Dead proposals lingering as stored attacks |

The majority is rounded up: 51% of 10 is 6, not 5. A bare half never passes.

**The first row was superseded by the turnout quorum, and the reason is that it could not survive an
unbounded electorate.** A threshold against total registered power is right for a roll of 1313 known
validators and becomes a trap the moment the electorate is every domain holder: at 500,000 domains
with realistic turnout, `ceil(total × 51/100)` is unreachable **forever** — and the mirror clause
that closed a proposal once passing was impossible made nothing ever *defeated* either, so
proposals would accumulate until expiry. A permanently frozen governance is not neutral: Ragnarok
could never be lifted and no parameter ever repaired.

So a proposal is now decided at window close against **turnout**:

- `quorumThreshold = max(governance.quorumFloor, ceil(electorate × governance.turnoutQuorumPercent / 100))`,
  with the floor at 25 and the percentage at 20;
- if turnout clears that threshold, a **majority of the turnout** carries it;
- if it does not, the proposal **expires** rather than passing or being defeated.

The sound early pass and early defeat inside a live tally are unchanged — a proposal that has already
secured a majority of the *whole* electorate does not have to wait. Both parameters are compiled in
rather than record-tunable, for capture resistance: a quorum a majority can set to zero is not a
quorum.

## 4. Open governance decisions

These are the network's own, and the code will not decide them:

1. **Decentralisation schedule.** Validation power outside SourceLess is **0 at genesis**.
   `validationPowerCensus()` publishes it and `survivesOperatorLoss()` reports whether the
   set survives the operator withdrawing (false until independent power exceeds two thirds).
2. ~~**WSTR minting rule** — the last token still refusing to mint.~~ **CLOSED.** Every one of the
   seven tokens now carries `mintRule: 'defined'`; WSTR's authority is `echo-vault`, and the
   1:1 backing invariant is `EchoVault`'s. `assertMintable` keeps its `pending-governance`
   branch with no member in it, for the next token added under a rule nobody has decided.
3. **Domain price settlement** at genesis + 90 days: which liquidity pools feed the medium
   price, and who runs the observation.
4. **Burn interval** — 182 days is the six-month reading in code, **and the open question is no
   longer the number.** The token model promises an automatic six-month *cycle*; what exists is a
   discretionary per-epoch `burn-pool` vote. Schedule versus vote is an open owner decision —
   reserved, because it is a change either to supply policy or to a published statement about
   supply. See
   `docs/design/SEALED_ECONOMICS.md` §2.
5. **What makes a node's claim on ARSS believable** — `claim()` is sealed and must stay sealed
   until this is answered. `SEALED_ECONOMICS.md` §1.

## Timelock

A passed proposal is not an executed proposal.

| Proposal kind | Delay before execution |
|---|---|
| Ordinary | 7 days |
| Change to governance itself | 30 days |

The clock starts when the proposal **passes**, not when execution is first attempted, so
sitting on a passed proposal cannot shorten its delay. A proposal may lengthen its own delay
but never shorten it below the floor for its kind — a timelock a proposal can set to zero is
not a timelock.

The asymmetry is the point. The failure this prevents is a threshold being lowered and a
delay removed in the same change, after which every later safeguard is already gone. Changes
to the rules get more warning than actions taken under them, never less.

`GovernanceOrchestrator.pendingExecution(nowMs)` lists proposals waiting out their delay.
Somebody has to be watching that queue: a timelock nobody reads buys time and nothing else.

## 5. What a proposal can actually do

A proposal's action used to be a free-text string. Nothing read it, so `execute()` returned
`{accepted: true}` and changed nothing: `blockTargetSeconds` was 3 before the vote and 3
after it. That is the worst outcome a vote can have — not a failed change, but a successful
vote that teaches the holders their votes move nothing.

An action is now a typed value, and there are exactly **eight** kinds. The set is closed at
compile time (`GOVERNANCE_ACTION_KINDS`), which is what stops a proposal naming something the
chain cannot evaluate.

| Action | What it does | Decided by | Delay class |
|--------|--------------|-----------|-------------|
| `set-parameter` | Moves one enumerated parameter to one bounded value | the pool governing that parameter's ledger | from the parameter |
| `admit-member` | Adds a member to the **proposing pool's** roll | that pool | governance-change |
| `remove-member` | Removes a member from the **proposing pool's** roll | that pool | governance-change |
| `burn-pool` | Destroys supply already sitting in the Feeless Pool | the assembly, against `FEELESS_POOL` | ordinary |
| `halt-chain` | **Ragnarok** — stops every node at a height | the assembly | governance-change |
| `rotate-attestors` | Replaces the bridge attestor set from a height onward | the assembly, against `CHAIN` | governance-change |
| `schedule-rules` | Appends a consensus rule activation at a height, with a mandatory 1,325-block lead | the assembly, against `CHAIN` | governance-change |
| `admit-validator` | Seats a producer on the **Einherjar roll** | the assembly, against `CHAIN` | governance-change |
| `evict-validator` | Takes a seat off the roll | the assembly, against `CHAIN` | governance-change |
| `rekey-validator` | Replaces the key a seat is held by, changing nothing else | the assembly, against `CHAIN` | governance-change |

**`admit-member` no longer seats a producer, and that is the change owner decision 5 made on
2026-09-14.** It used to: `GladsheimSeating` read `pool:althing` and nothing else, so admitting to
the assembly seated a validator at the next epoch boundary. Decision 5 says the 1313 genesis nodes
are starting validators that **do not vote**, so who may SEAL and who may VOTE became two questions
and needed two rolls. `admit-member` governs the assembly; `admit-validator` governs the seats. See
`docs/design/VALIDATOR_ROLL.md`.

**Eviction has four doors that are NOT a vote**, because each is the holder's own act and the chain
is only following it: a **relinquish** suspends the seat (owner decision 27f — otherwise a departing
validator keeps consensus power for the whole 30-day lapse window), and a **lapse burn**, a **burn**
or a **sale** evicts it. A **Nidingr ejection** is a fifth, on evidence rather than a vote, and it
now takes the seat as well as the assembly place. Admission has exactly one door, and it is a vote:
a seat is the right to seal blocks for everybody, and only the electorate can hand that out.

**A genesis validator cannot be evicted by vote**, refused when the proposal is *raised*. A burn and
a sale are already refused for a genesis domain, so a governance eviction would be the way round
refusals the chain makes elsewhere; a genesis seat is removed by evidence, through an ejection.

There is no action that mints a token, credits an account, or writes arbitrary state. **The set of
things a compromised majority can do is exactly the set of things `src/governance/odin.ts` knows how
to do**, and a governance system that can change anything is a governance system that can be used to
steal. Five of the ten now touch something beyond a roll — `burn-pool` destroys supply,
`rotate-attestors` chooses who may mint `$TR`, `evict-validator` takes a seat, and
`schedule-rules` changes the rules every other action is judged under, and `rekey-validator`
decides which key holds an existing seat — and each was added with
that cost stated rather than assumed away. Odin still holds no ledger handle: an action that
touches state outside governance returns a **`GovernanceEffect`**, of which there are five
(`burn-pool`, `slash-bond`, `rotate-attestors`, `change-seat`, `schedule-rules`), and **block
execution** performs it — on the producer, on every follower and inside the `validateChain`
replay.

**`schedule-rules` is the sharpest of the nine and it was refused on purpose until 2026-09-23.**
`src/core/blockchain.ts` held that a schedule which could change under a running chain "would be
a rule that changes without a height, which is the thing Logretta exists to stop". That is right
about a schedule swapped at runtime and it is not what this is: an appended activation carries
its own height, is voted, rides in a block every node replays, and must clear
**1,325 blocks** of lead — so a node syncing from behind meets the record long before the height
it names. The schedule is append-only and ascending, because rewriting an activation that has
passed would re-judge blocks under rules they were not sealed under. It is a register on
`LedgerManager`, folded into the state root and absent while nothing is scheduled, so two nodes
cannot hold different schedules and both report a valid chain.

What it buys is that a consensus change stops being a flag day — see
`docs/RUNBOOK_UPGRADE.md` §5.3. What it costs, stated rather than assumed
away: **a passed vote naming a rule version nobody implements halts the chain at the height it
names, and no action un-schedules one.** The CLI refuses an unimplemented version at submission;
the chain deliberately does not, because refusing it during block application would split the
network at the vote rather than at the activation, and only the second kind of split is one an
operator can avoid.

### The governable parameters

**There are five governable parameters**, and everything not in this table is not governable.
Bounds are inclusive.

The count is stated in words on purpose: `scripts/check-doc-claims.mjs` reads
`GOVERNABLE_PARAMETERS.length` off the code and fails this document if the sentence and the set
disagree. A table can grow a row without anybody noticing the prose above it; a number cannot.

| Parameter | Ledger | Range | Default | Delay class |
|-----------|--------|-------|---------|-------------|
| `chain.blockTargetSeconds` | CHAIN | 1 - 60 s | 3 s | ordinary |
| `chain.requiredConfirmations` | CHAIN | 4 - 1000 blocks | 12 | ordinary |
| `governance.votingWindowMs` | CHAIN | 1 h - 30 d | 7 d | governance-change |
| `governance.ordinaryTimelockMs` | CHAIN | 7 d - 90 d | 7 d | governance-change |
| `governance.governanceChangeTimelockMs` | CHAIN | 30 d - 365 d | 30 d | governance-change |

Two of those bounds are doing specific work:

- The **timelock floors are the code's floors**. Governance may lengthen its own delay and
  can never shorten it, because there is no legal value below the constant. A timelock the
  timelocked party can lower is not a timelock.
- **`requiredConfirmations` cannot go below 4**, because it must exceed `DEFERRED_DEPTH`
  (3). Under deferred execution a header commits to the state root of three heights earlier,
  so a chain calling a block settled sooner would be calling it settled before anything had
  attested to the result of executing it.

### Refused when raised, not when executed

Every one of these is an error at `propose()` — before a single ballot is cast:

- an action that is prose rather than a typed action;
- an action kind that does not exist;
- a parameter that is not in the registry;
- a value outside the parameter's bounds, or with leading zeros, or not an integer;
- an action raised against a ledger the parameter does not belong to;
- a proposal raised in a pool that does not govern the named ledger.

A proposal that cannot be enacted must never be votable. The alternative is spending the
electorate's attention on a decision that was never going to happen.

### The delay class is read off the action

`ProposalInput` has no `kind` field any more. When the proposer could declare it, the
thirty-day delay was opt-in: you declared your roll change `ordinary` and waited seven days.
It is now derived from the action itself, by `governanceActionKind()`.

There is also no field with which a proposer can shorten their own voting window. A proposer
who could would hold the vote while the electorate was asleep. The window is
`governance.votingWindowMs`, which is itself a governance-change parameter with a one-hour
floor. `timelockMs` remains, and can only ever lengthen the delay.

## 6. Governance is chain state — Odin

Governance used to be an in-memory voting record in one process. Nothing outside
`src/governance/` referred to it: no block field, no snapshot, no propagation. **Two nodes
could disagree about every proposal ever made, including one that passed**, and both would
report `validateChain() === accepted`.

`Odin` (`src/governance/odin.ts`) is that state, in the shape the tree already uses:

| | commits to | via |
|---|---|---|
| `Glasir` | accounts | sparse Merkle tree over `SHA-256(address)` |
| `SindriLedger` | contract code and storage | Glasir leaves + `ContractRecord` fold |
| **`Odin`** | parameters, rolls, proposals | Glasir leaves + `GovernanceRecord` fold |

All three expose the same four methods: `stateRootHex()`, `snapshot()`, `loadSnapshot()`,
`replay()`.

A block carries `governanceRecords`, in one of three shapes:

```
{ kind: 'propose', poolId, ledger, title, action, proposedBy, salt, timelockMs?, authorization }
{ kind: 'vote',    proposalId, member, ballot, authorization }
{ kind: 'execute', proposalId }
```

Three properties make the fold deterministic:

- **No wall clock.** Every record is applied at the producing block's `producedAtMs`, the
  same value a replaying node reads out of the header.
- **A proposal id a submitter can compute.** It folds pool, ledger, title, action, proposer
  and a salt — not the time, which no submitter knows before inclusion. A ballot has to name
  the proposal it is for.
- **Sorted everywhere.** Rolls, votes, parameters and pools fold in byte order, so the root
  depends on the state and not on the route a node took to it.

`propose` and `vote` records are **signed** by the member they claim to come from, verified
against the public key on the roll — the frozen roll for a ballot, so a roll change cannot
retarget who may sign an in-flight vote. While the record lived in one process only the
operator could call `vote()`; a record travelling between nodes is one any peer can author.
`execute` is deliberately unauthenticated: the decision was made by the vote, and requiring a
key to press the button lets whoever holds it hold a passed proposal hostage.

### Which height's governance state a block reads

Same rule as contract execution, and it is worth stating because the two are easy to
conflate:

- **Execution reads live state** - the governance state as it stands after height `H - 1`.
  A block at height `H` applies its records on top of that.
- **The commitment is deferred.** A header at height `H` carries the state root as of
  `H - DEFERRED_DEPTH` (`H - 3`). So the governance state produced by executing block `H` is
  attested to by the header of block `H + 3`, and a producer that folded governance
  incorrectly at `H` is caught at `H + 3`.

A parameter changed by a proposal executed in block `H` is therefore in force for block
`H + 1` onwards. It is *not* in force for the block that executed it: reading a parameter
mid-block, before and after the record that changed it, would make the answer depend on where
in the block you asked.

## The electorate is frozen at proposal time

A proposal captures its voting roll and total power when it is raised, and tallies against
that snapshot for its whole life. Members admitted afterwards cannot vote on it; members
removed afterwards still count in the denominator.

**Since 2026-09-14, WHICH roll gets frozen is itself decided at raise.** Under owner decision 5 the
Althing's electorate is the **democratic franchise** — `franchiseFromVault`, one active,
capital-backed master wNFT, one vote, aggregated to the holder. Slaves, revoked masters and
**zero-lock genesis masters** are excluded, which is how the 1313 genesis validators stay out of the
electorate they are not part of.

It is seated on every node, in `LedgerManager`, and not behind an operator flag: who the electorate
is is a consensus rule, and a franchise one node had seated and another had not would be two nodes
counting one ballot differently.

**A chain cannot launch into its own franchise, so the franchise waits until it can carry a vote.**
On the first block of a new chain there is not one non-genesis master domain, so an unconditionally
democratic Althing would have an electorate of nobody: no quorum reachable, no parameter repairable,
and a Ragnarok halt that could never be lifted. The franchise therefore takes over only once it
holds at least `governance.quorumFloor` voters — the same floor a turnout must clear for a proposal
to carry. Below it, the Althing votes under its admitted members exactly as before. The choice is
made at raise, frozen onto the proposal, and never re-asked, so a proposal raised under one
electorate is counted under it even if the other crosses the threshold while the window is open.
That is also the answer to row 24: a domain that is sold mid-window cannot vote twice, because the
ballot is bound to the holder as of the freeze anchor.

Tallying against live membership makes the denominator an attack surface in both directions:
admitting a large member mid-vote defeats a proposal that had already passed, and removing
members shrinks the threshold until an existing minority's votes clear it.
