<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# SourceLess Tokenomics — canonical

Date: 2026-08-29, reconciled against the code on 2026-09-06
Status: authoritative. Supersedes `TOKEN_ECONOMICS.md` and `FINAL_TOKENOMICS_SPECS.md`
in `alexccoin/sourceless-blockchain` wherever they disagree, with each disagreement
recorded below rather than quietly resolved.

**This document describes decisions, and not all of them run.** Several sections below
described mechanisms the code does not reach — an ARSS payment path, two of the three Feeless
Pool exits, the 90-day domain settlement — and each now says so at the point it is described,
rather than being deleted. A reader needs to know the thing exists and does not run.
`docs/book/ECONOMICS.md` reads the same layer from the files and names the line each one stops
at.

---

## 1. STR — native

| | |
|---|---|
| Max cap | **63,000,000,000 STR** (hard) |
| Public | **21,000,000,000** (one third) |
| Treasury | **42,000,000,000** (two thirds) |
| Decimals | 13 |

The treasury's 42B is the reserve behind the native ledger, and behind the lock that holds a
`STR.domain`.

**The domain lock is re-quoted, not fixed for ever.** A domain locks **1000 STR** as its base
quote. The design re-quotes that requirement against a **settled medium reference value** rather
than a spot tick, so a single volatile print cannot shut newcomers out of the network or let them
in for nothing.

**Settlement at genesis + 90 days.** A domain costs a flat **1000 STR from genesis**. Ninety
days later the requirement **settles into parity**: the medium reference value taken from the
**liquidity pools** fixes what 1000 STR held at that moment, and the STR quantity floats from then
on to hold it.

The delay is the mechanism, not a formality. At genesis there is no market to quote against,
so a fixed quantity is the only honest rule; ninety days of pool trading is what makes a
medium price meaningful enough to peg to. If no medium price exists at day 90, settlement
does not happen and the base quote holds — the network does not peg to a number nobody can
verify. Once settled, a later price does not re-peg the target.

> **None of that runs.** `settleDomainPrice`, `MediumPriceOracle`, `quoteDomainLock` and the
> `fixed-value` mode are all implemented in `src/economics/parity.ts`, and no production path
> reaches any of them. The only caller in the tree is a `strblk` display command
> (`src/cli/strblk.ts`), which builds a throwaway oracle to print a quote. Every domain
> registration on the block path — `applyRegistration` in `src/core/blockchain.ts` — locks the
> flat `DOMAIN_LOCK_MINOR`, 1000 STR. No block-path caller consumes a `DomainLockQuote` at all,
> so the quantity a settled policy would produce reaches nothing that could act on it.
>
> The gap is not the arithmetic; it is that a price observation has no way to reach the chain.
> Getting one there is an oracle, with every trust question an oracle carries, and nobody has
> specified it. The section stays because the design is a real decision the network has taken
> and will have to implement — but it describes an intention, not a rule the chain enforces.

### The USD-target domain lock — built, SCHEDULED ON NO REALM (Gullveig, rule version 4)

**Status: implemented and tested, active nowhere.** On Asgard, Midgard and dev a personal
STR.domain locks 1,000 STR and a business one 5,000 STR, exactly as above, and a golden test
(`tests/integration/gullveig-golden.integration.test.ts`) pins that the block hashes and state
roots below an activation height are byte-identical to the build before this rule existed. The
`parity.ts` sketch above is superseded by it and is still not reached by anything; its
`maxLockStr: 10_000n` cap in particular conflicts with the price floor and must not be used.

**The owner's rule (2026-10-26).** A name locks the STR worth a USD target at the chain's
settled reference value, never a fixed quantity, with the reference never read below the floor of
the band below:

| class | target, first 30 days after activation | target after | most it can ever lock (at the floor) |
|---|---|---|---|
| personal | $10 | $30 | **30,000** STR |
| business | $150 | $500 | **500,000** STR |

The lock is `ceil(target / settled value)` whole STR — rounded up, so a lock is never worth less
than its target at the settled value. "They pay in USD but they get STR
locked under their domains": the lock is STR, on the wNFT, refundable on burn like every lock.

**Bounds, and why they are these.** The settled value is clamped into a compiled band
(`gullveig.floorMicroUsdPerStr` and `gullveig.ceilingMicroUsdPerStr` in Logberg). The floor is the
owner's, and it is what bounds the lock from above: the most a personal name can ever lock is
**30,000 STR**, a business name **500,000 STR**. The ceiling is a proposal: at the ceiling a
personal name locks 30 STR (10 in the promotional window), and the lock falls no further, so a
captured committee cannot drive the sybil cost of a name to one STR. The old 100 – 10,000 STR bounds in `parity.ts` cannot stand beside the floor: at the
floor the rule requires 30,000 STR.

**The price on chain.** Every seat must derive the same lock at the same height, so no seat reads
a price from the internet. The price arrives as a `price` record in a block: micro-USD per STR,
the window measured, a strictly sequential round, and the one documented source — the
time-weighted average of the BSC PancakeSwap STR/WBNB pool
`0x60f17fcc6f062ac2704bda6d8f2b115dd3feaaf2` times the Chainlink BNB/USD feed over the same
window — signed by a **strict majority of the realm's price committee** over this chain's
binding. The committee is named per realm in `src/core/snotra.ts`; **it is empty on every realm**,
so no price can be posted anywhere today.

**Medium price, settlement, staleness.** The lock follows a *settled* price that moves at most
once a day of chain time, at activation + k days. At each boundary: the lower median of the
observations sealed in the day before it; at most a 25% move from the previous settled price;
clamped to the band. A window with fewer than three observations, or whose newest is more than
six hours old, is stale and **the previous settled price stands** — never a spot value. Before
the first settlement the lock is the fixed 1,000 / 5,000 STR. A price record can never change
the lock of a proof sealed in the same block. The promotional window is the first thirty days
of the **chain's own clock** from the first block sealed under the rule.

**A claim never names its price.** A proof restates the lock the chain derives for its class at
the height it is sealed at, and a proof stating any other figure — above or below — is refused.
The wallet asks the node for the quote and signs it; between settlement boundaries it does not
move. **No existing lock is repriced**: the lock is derived once, when the name is proved, and
lands on the wNFT. A sale moves the lock the seller posted; a burn refunds exactly it.

**Not governable, deliberately.** The targets, the band, the window and the change bound are
compiled in (Logberg `gullveig.*`). A vote that could move the USD target could price names at
zero. Changing any of them is a new consensus rule version activated at a height.

**What turns it on — owner decisions still owed.**

1. **The price committee**: who signs, how many (a strict majority must sign each record; 3-of-5
   is the recommendation), and the tooling that measures the TWAP and posts it. Until named, the
   rule is in force and inert.
2. **The activation height** on each realm, at least the 1,325-block lead the `schedule-rules`
   path enforces ahead of the block that enacts it. Logberg also states a 28,800-block floor
   (`consensus.ruleActivationMinLeadBlocks`); it is not enforced on that path, and which floor
   applies is itself an owner decision.
3. **The business ratio**: built as $150 / $500, the owner's 2026-10-26 figures, replacing the
   5x-personal default ($50 / $150).
4. **The band ceiling** (proposed, `gullveig.ceilingMicroUsdPerStr`) and the 25%-per-day change bound.
5. **Derived identities (Nafnfestr)** still lock a fixed 1,000 STR under this rule: a name the
   chain derives for a spender is not priced. At the floor that makes a derived name 30x cheaper
   than a chosen one. Whether it follows the personal target is a decision, not a gap to close
   quietly.
6. **Rotating the committee** by governance (Modgud's rotation is the model) is not built; today
   a new committee is a new build.
7. **The rule-version ordinal.** Open pull requests #12 and #15 each declare a version 4; whichever
   lands second is renumbered, and must carry the other's capabilities, because versions are a
   total order. No genesis or chain binds the ordinal, so a renumber has no chain impact.

**Rollout, when the owner schedules it.** Every seat on a build carrying rule version 4 and the
realm's committee **before** the activation height; then one `schedule-rules` proposal (or a
realm baseline) naming version 4 at that height; then the committee begins posting. A seat still
on the old build stops at the activation height rather than forking. The genesis does not move:
the schedule and the committee are not in any genesis preimage.

## 2. CCOS — the financial token and ledger

| | |
|---|---|
| Max cap | **63,000,000 CCOS** (hard) — and the premine is the same number |
| Public | **21,000,000**, seeded at genesis |
| Treasury | **42,000,000**, seeded at genesis |
| Decimals | 13 |
| Parity | **1000 STR = 1 CCOS** |
| Scope | **financial transactions only** |
| Issuance | **premined.** The whole cap is issued once, in two genesis allocations, and never again (§6b) |

CCOS is not general-purpose. Its ledger carries financial transactions and nothing else,
which is why it is a separate ledger rather than a column on the STR one.

> **Conflict with the repo.** `TOKEN_ECONOMICS.md` says CCOS reward minting has
> *"Cap: No hard cap (dynamic supply)"*. That contradicts the 63M cap. **The cap wins**, and
> since 2026-09-07 it wins twice over: CCOS is premined to exactly 63,000,000, so post-mining in
> CCOS is refused outright by `assertMintable` rather than merely bounded by the cap. Dynamic
> supply is not a policy this chain can express for this token any more.

## 3. Post-mining — how a fee-free chain pays for execution

SourceLess charges users nothing. Executing a smart contract still costs something, so the
network **post-mines** to cover that expense instead of billing the sender.

```
postMined = min(executionCost, 10% of transactionAmount)
```

- **The execution cost is the main rule.** The amount post-mined tracks what the expense
  actually was — the notional fee — rather than being a flat reward.
- **10% is a hard ceiling**, never a target. Cost above the ceiling is reported as
  `uncoveredMinor` rather than quietly minted.
- **The supply cap is absolute.** Post-mining stops at the token's max cap.
- Applies to expenses **in any token in the ecosystem**; the mint lands on that token's own
  ledger.

### What the 10% is actually 10% of

**Not a transfer amount.** This document and the README both read as though the ceiling were a
tenth of the value a transaction moves. On the only path that runs, it is not.

Post-mining is reached from exactly one place: `postMineForContractRecord`
(`src/core/blockchain.ts`), called once per contract record a block carries, on the producer, on
every follower and in the `validateChain` replay. A contract record carries no transfer amount,
so it supplies these two quantities instead:

```
transactionAmountMinor = record.gasLimit * EXECUTION_COST_MINOR_PER_GAS   // declared budget
executionCostMinor     = outcome.gasUsed * EXECUTION_COST_MINOR_PER_GAS   // gas actually burned
```

So the ceiling is **10% of the gas budget the caller declared**, and the cost is the gas the
call actually used. Written out, the mint is fully covered exactly when

```
gasUsed <= gasLimit / 10
```

and that has a consequence worth stating plainly rather than leaving to be rediscovered: **a
caller who declares a gas limit at least ten times what the call uses is always covered in
full, and a caller who declares a tight limit is covered to a tenth and eats the rest.** The
declared limit is chosen by the caller, and nothing in the tree prices the difference or
rejects an inflated one. Over-declaring is free and strictly better for the caller.

That is a materially different rule from "10% of the transaction". It may still be the right
rule — a gas budget is the only magnitude a contract call has — but it is not the rule these
documents described, and the difference decides who pays for what.

Two further behaviours of the live path:

- **A deploy mints nothing.** `postMineForContractRecord` returns zero for anything that is not
  a `call` with a `gasUsed`. The contract ledger does not report the gas a deploy's initialiser
  burned, so deployment cost is **unmeasured** and is left that way rather than guessed.
- **A reverted call still mints the gas it burned.** The network did the work either way, and
  not covering failures would make failure the cheap way to consume a node.

The repo's `LedgerTransactionType` already reserves `POST_MINING`, and its documented
2.5%–10% band shares this ceiling.

### Where post-mined supply goes: the Feeless Pool

Post-mining credits neither a validator nor the treasury. It credits the **Feeless Pool**,
which was designed with three exits. **One of them runs. Two are sealed and throw.**

| Exit | What happens | State |
|------|--------------|-------|
| **STR.domain consumption** | Funds a domain lock. The tokens move to the holder and are **locked for life** — never releasable, never burnable, never spendable again. | **Sealed.** `consumeForDomain` throws. |
| **Smart contract expenses** | Covers the cost of execution, which is what the network charges no fee for. | **Sealed.** `consumeForExecution` throws. |
| **Burn** | Supply sitting unconsumed in the pool is destroyed. | **Runs**, as a governance `burn-pool` record. |

**Why the two are sealed** (`src/economics/feeless-pool.ts` carries the full account). Each
minted to an address the caller named, and did it outside block execution. Two faults, either
one disqualifying: nothing authenticated the caller, so the beneficiary was whoever held the
process; and nothing recorded the movement in a block, so the serving node's ledger stopped
following from its own chain and a peer had no record of it. The domain exit made both worse by
locking the result **for life**, which makes a wrong or hostile beneficiary unrecoverable by any
path this chain has. Neither had a production caller, so sealing them removed no capability the
network was using.

Re-opening them needs the same thing the burn got: a record kind a block carries and every node
applies, and a decision about who is entitled to name a beneficiary. **Nobody has specified
that**, so they stay sealed.

**A consequence to state rather than imply: nothing is locked for life.** `lockForLife` has no
caller in `src/`. The permanence described above is the design of the exit that does not run, so
post-mined supply has, today, no path by which it becomes lasting.

**How the burn actually happens — and it is not a timer.** Exit 3 was re-opened on the only
shape that was acceptable. It is a `burn-pool` governance action (`src/governance/actions.ts`)
naming a token, an **amount** in minor units, and the burn epoch it settles. It is decided by
the Althing rather than by the pool's steward — routing it to the steward would have made "51%
of validation power" mean one domain voting for itself — it needs `APPROVAL_PERCENT` (51%) of a
**frozen roll** rather than a number a caller supplies, and Odin refuses a second burn of the
same `(token, epoch)` at three separate points. Odin decides and does not move the balance: it
returns an effect that block execution applies, so the producer, every follower and the replay
all book the same burn from the same block.

Two details that are consequences of that shape:

- **It burns the lesser of what was approved and what is still there.** Post-mining keeps
  crediting the pool while a vote runs, so validators approve an amount they have seen rather
  than a variable whose meaning changes between the ballot and the execution.
- **A burn of zero is a no-op, not a throw.** Throwing would fail the block carrying the record,
  which would hand anyone who can drain the pool a way to stall the chain.

**Why the burn matters.** It is what makes minting inside a hard cap coherent. Without it,
post-mining would ratchet supply toward the 63M/63B ceiling and then simply stop. With it,
minted supply that found no use is returned, and the cap keeps its meaning.

The pool reconciles its own books: `minted = lockedForLife + spentOnExecution + burned +
available`. If that fails, supply has moved somewhere the pool cannot account for, and the
fee-free claim stops being auditable. With two exits sealed the first two terms are always
zero, so what it checks today is that everything credited is either still present or burned.

**Burn interval:** `BURN_INTERVAL_MS` is 182 days, and it is **not a governable parameter and
not a trigger**. It is the divisor `epochOf()` uses to number burn epochs; nothing schedules a
burn when one elapses, and a `burn-pool` proposal names whichever epoch it settles. See §3a for
why "governance may set it" was wrong.

## 3a. No economic constant in this tree is governable

`GovernableParameter` (`src/governance/parameters.ts`) is a **closed union of five keys**, and
nothing outside it is governable — a `set-parameter` proposal naming anything else is refused
when it is raised, not discovered to be meaningless when it executes. The five are
`chain.blockTargetSeconds`, `chain.requiredConfirmations`, `governance.votingWindowMs`,
`governance.ordinaryTimelockMs` and `governance.governanceChangeTimelockMs`.

**None of them is an economic constant.** So each of these changes only by shipping a new build
— which, for a mainnet, is a coordinated upgrade rather than a vote:

| Constant | Value | Where |
|---|---|---|
| post-mining ceiling | 10% | `POST_MINING_CEILING_PERCENT`, `src/economics/post-mining.ts` |
| gas price | 1 minor unit per gas | `EXECUTION_COST_MINOR_PER_GAS`, `src/core/blockchain.ts` |
| burn interval | 182 days | `BURN_INTERVAL_MS`, `src/economics/feeless-pool.ts` |
| burn threshold | 51% | `BURN_CONSENSUS_PERCENT` / `APPROVAL_PERCENT` |
| collateral epoch | 28,800 blocks | `COLLATERAL_EPOCH_BLOCKS`, `src/economics/stable-pool.ts` |
| $TR per-epoch mint ceiling | 10,000,000 $TR | `COLLATERAL_EPOCH_MINT_CEILING_MINOR` |

The enumeration is deliberate and defensible — a governance system that can set any key to any
value is a governance system that can be used to steal. What is not defensible is describing
these numbers as governance parameters when no governance action can reach them. Whether any of
them should be governable is a real decision, and taking it means adding a row to
`PARAMETER_REGISTRY` with bounds, not editing a document.

## 4. ARSS — the emission rule, and how it is paid

ARSS is compute fuel, so it is earned by the nodes that do the compute.

> **The rule from the activation of consensus rule version 8, Sessrúmnir (owner, 2026-12-01).** 1,098 seats
> (99 Supernova, 999 Quasar) are admitted through one list signed by SourceLess, on top of the
> 1,313 genesis seats, with no genesis change. From the activation height only those admitted seats
> earn ARSS: an admitted Supernova 10 and an admitted Quasar 1 for every 28 blocks it seals — its
> class rate ÷ 28 per sealed block, 3,571,428,571,428 and 357,142,857,142 minor units — paid to the
> STR wallet the list records for it. The genesis seats keep sealing and earn no ARSS from then on.
> The 28,800 divisor was a mistake and is history: every block sealed below the activation paid,
> and on replay still pays, the genesis seat that sealed it its class rate ÷ 28,800, as the table
> below states. Version 8 is declared in `src/core/logretta.ts` with both halves built: the signed
> seat roll (`src/core/sessrumnir.ts`) and this payment. No realm schedules it and none names the
> seat-roll key yet; the release that activates it sets both, so no realm runs it today. A genesis seat sealing at or above the activation is refused as an `initial-seat` and paid 0. Truncation leaves an
> admitted Quasar 24 minor units short of 1 ARSS per 28 blocks and a Supernova 16 short of 10;
> `src/economics/arss-emission.ts` states why.

| Node class | ARSS per 28 blocks an admitted seat seals, from the activation | ARSS per 28,800 blocks a genesis seat sealed, before it | Validates contracts | Keeps ledger history |
|------------|-------------:|-------------:|:---:|:---:|
| **Pulsar** (mini, under 1 MB) | **0** | **0** | no | no |
| **Quasar** (STARW medium) | **1** | **1** | yes | yes |
| **Supernova** (STARW big) | **10** | **10** | yes | yes |
| genesis seat, any class, from the activation | **0** | — | | |

A Pulsar earns nothing, and that is the point: it runs no contracts and retains no ledger
history, so there is no compute to pay for. Emission follows the work.

Two rules keep it honest:

- **Time alone does not earn.** A period counts only if the node was *live and working* —
  validating and retaining. A node that was merely up earns nothing.
- **Whole periods only.** A partial day is carried forward, never rounded up, and the same
  interval cannot be counted twice.

> **Corrected 2026-09-18.** This paragraph said "No ARSS has ever been emitted, and none can be",
> and that stopped being true when per-block emission was built. `applyArssForSealedBlock`
> (`src/economics/arss-emission.ts`) mints on every non-genesis block, on all three of produce,
> accept and replay — `applyArssForSealedBlock` `src/core/blockchain.ts:9632`, `:10932`, `:16239`. That module's own header
> says this section describes the old meaning; nobody came back for it.
>
> What remains true is the narrow half: `ArssEmission.claim()` is **sealed** and throws, and the
> uptime entitlement calculator beside it (`recordUptime`, `pending()`) pays nothing. Emission
> did not go through that door; it went through a different one.
>
> **What is emitted, under each rule.** The rates are per BLOCK and only one seat is paid per
> block, so network-wide emission is bounded by one payment per block. Under the genesis rule, which
> every realm runs today, that is the class rate ÷ 28,800 per block: at the measured pace of about
> one block a minute (§1 of `MAINNET.md`), roughly 0.05 ARSS a day for a quasar roll and 0.5 for a
> supernova roll, network-wide. *This read "~1 a day on a roll that is 1,292 quasars" until
> 2026-11-28, which assumed a block every 3-second slot.* From the activation of rule version 8 the
> bound is the class rate ÷ 28 per block an admitted seat seals. At the pace measured on 2026-12-01,
> 68.5 s a block over blocks 52,238 to 54,238, about 1,261 blocks a day, that is about 45 class
> rates a day: at most about 45 ARSS a day if every block were sealed by an admitted Quasar and
> about 450 if every one were sealed by an admitted Supernova — 1,028.6 times what the genesis rule
> pays at the same pace, not 1,000 times, because 28,800 ÷ 28 is 1,028.57. Blocks the genesis seats
> seal pay nothing, so the real figure is the admitted seats' share of those bounds, and it is
> unmeasured until they seal. These are expectations from arithmetic, not a promise of any
> return. The ARSS ledger in XPlorer shows what has been paid. Whether either is a
> validator incentive is an open economic question and not a settled one.
>
> `claim()` minted the earned amount straight onto the ARSS ledger. ARSS is folded into the
> chain state root, so that mint changed the root of the node serving the call and of no other
> node — the first caller forked its own node away from the network, and `validateState()` then
> reported a state that does not follow from that node's own blocks. Underneath it, the accrual
> the mint rested on lives in one process's `Map`, in no snapshot and no state root, so a
> restart lost every recorded period. There was no production caller, which is why sealing it
> was a repair and not a regression.
>
> Paying ARSS needs a record a block carries and every node applies identically — the shape
> `CollateralRecord` already has for the bridge — with the accrual committed, so two nodes
> cannot disagree about how many periods a node is owed. **No such record exists.** Minting on
> a signature or a registry lookup would fix the authorization and leave the fork, which is the
> larger half.
>
> The table above is the emission rule the network has decided on. It runs per sealed block, through
> `applyArssForSealedBlock`, and not through the uptime calculator.

Emission reconciles against ARSS supply: if the two diverge, ARSS entered circulation by
some path other than doing the work. With `claim()` sealed, the uptime side is permanently zero,
so `reconcile()` compares supply with the sealed-block total alone — which makes it the statement
that **every unit of ARSS in supply was paid to the producer of a sealed block**. If it ever fails,
something is minting ARSS on a path this file does not know about, and that is the finding.

## 5. STR_USD / $TR — the Stable STR Pool

$TR is minted **only** by the Stable STR Pool, **live and 1:1**, against dollar-denominated
reserves held outside this chain, on an accepted network. One dollar of collateral in, one $TR out; redemption burns the $TR and
releases the collateral.

The peg is an invariant, not a promise: **$TR supply must always equal collateral held**,
and `reconcile()` checks exactly that. Collateral is tracked per (asset, network) because
the same dollar reserve on two networks is not fungible in a failure — if a bridge fails, the
reconciliation has to name which reserve is short. Deposit references are consumed once, so
replaying a bridge confirmation cannot mint unbacked $TR.

**What `reconcile()` can and cannot prove.** It compares $TR supply against a reserve figure
this chain was TOLD about by an attestation, because no node can observe another chain. A forged
mint credits the very reserve it is checked against, so supply and backing move together and
the peg reads intact while it is being counterfeited. That is a limit of the question, not of
the code, and it is why $TR carries four stacked controls where WSTR (§5a) needs none:

| Control | Where | What it bounds |
|---------|-------|----------------|
| k-of-n attestation | `applyCollateralRecord`, at APPLY | one compromised custodian key |
| deposit reference, consumed once chain-wide | `CollateralBook` | replay of a real confirmation |
| Nemesis rate limit, per (asset, network) | `StableStrPool`, at ADMISSION | what one node will accept |
| per-epoch mint ceiling | `CollateralBook`, at APPLY | everything above, when it has all failed |

The threshold is `requiredAttestations(n)` — a strict **majority** of the attestors the chain
declares, derived from n rather than declared, so no genesis can say 1-of-5. **The recommended
declared set is n = 5, giving k = 3**: five independent custodians is the smallest set that
tolerates two key compromises and two unreachable custodians at once.

The per-epoch ceiling is **10,000,000 $TR per 28,800 blocks** (one day at the 3s block target).
It is not sized against demand — demand is **unmeasured**, since no deployed chain in this tree
holds any collateral at all. It is the same $10M/day Nemesis already grants each (asset,
network) bucket, applied ONCE across all reserves and at the point records apply rather than at
admission. Nemesis is admission-only, and a producer that writes its own record and puts it in
its own block never passes admission.

**$TR now has an absolute cap of 1,000,000,000 $TR**, where `maxSupplyMinor` was `null`.
`null` was not "no opinion", it was "no cap": the ledger skips the check entirely, which is how
an auditor minted 10^25 minor units in a single record. The cap is a policy ceiling on loss,
not a forecast, and governance owes it a review before the bridge carries real volume.

## 5a. WSTR — a wrapper whose backing is proved, not attested

**Minted only by wrapping STR on this same chain, 1:1, inside one block's execution.** A holder
signs a wrap record; block execution moves their STR to the Echo vault address and mints them
exactly that much WSTR. An unwrap is the reverse and must be signed by the holder whose WSTR is
burned — the same rule the $TR redemption has.

The invariant is **`WSTR supply == the STR balance of the Echo vault address`**, to the minor
unit, and `EchoVault.reconcile()` checks exactly that. Unlike the $TR peg it is a *proof*: both
sides are in the chain's own state root and both are produced by this chain's own execution, so
there is no claim anywhere in it. A node that cannot reproduce the equality has diverged.

There is **no oracle, no external attestation and no attestor set**, because there is no
external question: the backing asset is STR, here. Anything resembling a bridge control on this
path would be a trust boundary that reads as one and is none.

The vault is an address rather than a `lock()`, and that is load-bearing twice over: the lock
counter is shared with the 1000 STR STR.domain lock, so wrapping through it would have satisfied
`reconcileDomains` with no domain lock ever placed; and STR can only reach the vault address
through a wrap record, because an ordinary transfer to it is refused — it holds no allocated
STR.domain and can hold none, since nothing signs for it. That is what makes the invariant exact
rather than approximate.

Replay protection is the **chain-wide nonce**, the same boundary a transfer uses. The cost is
stated rather than hidden: a wrap and a transfer from one account compete for one nonce.

## 6. eSTR — premined, decided 2026-09-07

**eSTR supply is exactly 50,000,000, issued once at genesis and never again.**

This section has said three things, and the middle one is why the third can be trusted. It first
read "50,000,000 eSTR, premined in full into the Energy STR Pool at genesis" — a sentence with no
mechanism behind it. It then said the premine had been **removed rather than built**, because
the decision behind it had never been taken and three sources disagreed:

| Source | What it says about eSTR | Status |
|--------|-------------------------|--------|
| `docs/CANONICAL_MODEL.md` §4 | eSTR is **absent** from the AMS `ledgers/types.ts` set — the set this chain adopted — and "the earlier 5-token list with ESTR is superseded" | **overruled** |
| `FINAL_TOKENOMICS_SPECS.md` | 50,000,000 | **adopted** |
| the source recorded at `docs/ECOSYSTEM_RECHECK_2026-08-29.md` §1 | **1,000,000,000** | **overruled** |

The owner answered on 2026-09-07 (`docs/BUILD_STATUS.md`, "The three governance decisions are
MADE"): eSTR exists, it is premined, and its maximum is 50,000,000. The two overruled sources are
overruled by name there, which is what makes this a resolution rather than a preference.

**What was built.** `GenesisAllocation` gained an optional `token`, both genesis seeding loops
honour it, and the development genesis carries a fifth allocation: the whole 50,000,000 to the
Energy STR Pool — the account `DEV_GENESIS_SEEDS.energyPool` names, a seed that had sat unused in
`src/core/genesis.ts` since before the token existed. On a real network that address is a key made
outside the source, exactly as the treasury is.

**Seeding is not minting.** `YggdrasilLedger.seed` writes the opening balance a chain is defined
as starting with, so the premine does not pass through `assertMintable` — and `assertMintable`
then refuses every later mint, because eSTR is `premined`. The seed also reaches the cap exactly,
so the ledger's own cap check refuses a further unit even on the direct `mint` the guard does not
cover. That is what "premined" means here: one issuance, at block zero, with two independent
controls against a second.

What the code says now (`src/core/tokens.ts`):

- `supplyPolicy: 'premined'` — on the strength of an allocation in the genesis hash.
- `maxSupplyMinor: 50M`, and the premine is the same number. A premine with headroom under its
  cap is a premine somebody can top up.
- `publicSupplyMinor: 0`, `treasurySupplyMinor: 50M` — the whole issuance is held by the pool at
  block zero and none of it is public. `0` rather than `null`, because it is measured rather
  than undecided.
- `mintAuthority: 'genesis-premine'` — a mechanism that exists now, and the one authority on the
  chain that cannot be exercised twice.
- `burnAuthority: 'undecided'` — **still owed.** The decision settled issuance and said nothing
  about burning, and no eSTR burn path exists in this tree.
- `mintRule: 'defined'`, and the rule is "at genesis, once, and never again".

**The genesis hash moved for this**, from `42fb6409…b778f` to `0ae2ca8d…d686`, along with two
other chain-identity changes taken in the same movement. See `docs/book/ECONOMICS.md` §1.7b.

## 6b. CCOS is premined too, and it was the same hole

The eSTR pass found the identical defect one token over and escalated it rather than inventing an
issuance: CCOS declared a 63,000,000 cap with 21,000,000 public and 42,000,000 treasury, four
shipped surfaces published those figures, and **nothing in `src/` minted or seeded a unit** — no
genesis allocation named the token, no record kind created it, so its supply was 0 on every chain
this code had produced. The owner decided it the same way: premine it, exactly as eSTR was
premined.

What the code says now:

- `supplyPolicy: 'premined'`, replacing `capped`. The old pairing — `capped` with
  `mintAuthority: 'governance'` — described an issuance nothing could perform: there is no mint
  among `GOVERNANCE_ACTION_KINDS`, so no proposal could ever have created a unit of CCOS.
- `maxSupplyMinor: 63M`, unchanged, and the premine is the same number.
- `publicSupplyMinor: 21M`, `treasurySupplyMinor: 42M`, unchanged in value and now **seeded**:
  one genesis allocation each, to `DEV_GENESIS_SEEDS.ccosTreasury` and `.ccosPublic`. Two accounts
  rather than eSTR's one, because CCOS declares both halves and one account would leave the
  declared split with no representation in state.
- `mintAuthority: 'genesis-premine'`, replacing an authority that did not exist.
- `burnAuthority: 'undecided'`, demoted from `treasury` — **owed, and deliberately not settled.**
  The decision covered issuance. No CCOS-specific burn path exists, and the one generic burn
  (`burn-pool`) is decided by the Althing rather than by the Treasury and can only reach a pool
  balance that is structurally zero for CCOS, since post-mining is denominated in STR. Burning
  also matters more than it did: premined at its cap, a burned unit is gone from a fixed supply
  no path can restore.
- `mintRule: 'defined'`, and the rule is "at genesis, once, and never again".

**The genesis hash moved again for this**, from `0ae2ca8d…d686` to `8ee28b94…76ea`, and for this
alone — removing the two CCOS allocations reproduces the previous hash exactly. See
`docs/book/ECONOMICS.md` §1.7c.

**Two things stay open and are recorded rather than resolved.** The 21M/42M split has a competing
source (§11 row 2: `TOKEN_ECONOMICS.md` says 20,790,000 / 42,210,000), which cost nothing while
nothing was issued and is now inside the genesis hash. And a premined CCOS with fixed parity and
no mint path raises a question about whether value can enter the financial ledger at all —
`docs/book/ECONOMICS.md` §10, question 13.

## 7. STARW is not a token

STARW is the **virtual machine**. Its ledger is the governed registry of virtual machines
and the record of what they executed — a smart-contract execution ledger, not a balance
sheet. There is no STARW token, no STARW supply, and no STARW transfer.

**What STARW work produces is ARSS.** A deployed machine that is live and validating earns
ARSS for its operator, and the machine record is what makes that claim checkable.

Two consequences that are easy to get wrong:

- **A machine is not a node.** A node hosts machines. Emission is per machine, so a node
  hosting several earns for each, and a node hosting none earns nothing whatever its class.
- **ARSS has no supply cap, and that is structural.** Emission scales with the machines that
  exist and do the work. Capping it would cap the network's ability to pay for compute,
  which is the only thing ARSS is for. Supply is bounded by deployed machines and their
  uptime — quantities that grow with the network, not a constant chosen in advance.

## 8. Genesis: the 1313 validator nodes

The network launches with its **full validator set already deployed**, owned and operated by
SourceLess: 21 special domains (STR.TREASURY … STR.MANDO, power 70–100) and 1292 sequential
validators (STR.GENESIS0022 … STR.GENESIS1313, power 50). Each hosts one STARW machine.

There is no bootstrap window in which a handful of early joiners could take the chain,
because the set is complete from block zero. That is the attack resistance this buys.

> **This is centralisation, chosen deliberately, and it should be stated rather than
> implied.** A network whose entire validator set is one organisation resists outside attack
> precisely because it is under inside control. At genesis the operator can censor, reorder
> or halt the chain, and no quorum arithmetic changes that while it holds every key. It is a
> real trade-off, not a free win.
>
> What makes it defensible is that it is measurable and meant to be temporary.
> `validationPowerCensus()` reports the share of power outside SourceLess — **0 at genesis**
> — and `survivesOperatorLoss()` reports whether the set could survive the operator
> withdrawing, which needs independent power above two thirds. Both are published from day
> one rather than discovered later. **A schedule to move that ratio is owed by governance;
> the code will not pretend the ratio is anything other than what it is.**

## 9. Tokens whose minting rule is still pending

**None.** WSTR was the last one, and this section previously said so while the same document
described it as "1:1 backed by STR" — a claim the code could not support, because nothing in
the tree minted or burned a unit of it. The backing was not approximate, it was unimplemented,
and therefore **unmeasured**. It is now `mintRule: 'defined'` with `mintAuthority: 'echo-vault'`
and the invariant in §5a.

`assertMintable` keeps the `pending-governance` branch with no member in it. The next token
added under a rule nobody has decided is the case it exists for, and an invented placeholder
rule would be indistinguishable from a real one six months from now.

**A defined rule is not a running one, and the three that are easiest to confuse differ.** $TR
mints on the block path, through `applyCollateralRecord`. ARSS mints on no path at all, because
`claim()` is sealed (§4). Both carry `mintRule: 'defined'`; only $TR ever mints. eSTR is the
third and is not in that group either: it carries `mintRule: 'defined'`, and its
rule is "at genesis, once", which already ran: its 50M is on the ledger from block zero and
`assertMintable` refuses every mint afterwards (§6). CCOS is a fourth of the same kind since
2026-09-07 — same rule, already run, 63M on the ledger from block zero (§6b).
Three tokens, three different relationships
between a defined rule and a running one.

## 10. The full ledger set

Seven token ledgers, plus the STARW machine ledger which holds no token at all.

| Ledger | Kind | Cap | Issuance |
|--------|------|-----|----------|
| STR | token, native | 63B | 21B public / 42B treasury |
| CCOS | token, financial only | 63M, and the premine is the same number | **premined.** 21M public / 42M treasury, seeded in two genesis allocations and never issued again (§6b); parity 1000 STR = 1 CCOS |
| ARSS | token, compute fuel | **none, by design** | Per-block emission to the sealing producer by class; `claim()` is sealed and pays nothing (§4) |
| STR_USD ($TR) | token, stablecoin | **1B**, plus 10M/epoch | Stable STR Pool, k-of-n attested, 1:1 against dollar-denominated reserves |
| ESTR | token, energy | 50M, and the premine is the same number | **premined.** The whole 50M is seeded into the Energy STR Pool at genesis and never issued again (§6) |
| WSTR | token, wrapper | 63B, the STR cap it is backed by | Echo vault, 1:1 against STR locked on this chain |
| WNFT | token, domain NFT | 1 per domain | on domain proof, non-transferable |
| **STARW** | **machines, not a token** | n/a | VM registry and execution record |

## 11. Recorded discrepancies

| # | This document | Repo source | Resolution |
|---|---------------|-------------|------------|
| 1 | STR public 21B / treasury 42B | `TOKEN_ECONOMICS.md`: 20,790,000,000 / 42,210,000,000 (33/67) | Exact thirds used. Both total 63B; the split differs by 210M. |
| 2 | CCOS public 21M / treasury 42M | same file: 20,790,000 / 42,210,000 | Exact thirds used — **and this is now in the genesis hash.** The premine (§6b) seeds these two figures, so the resolution stopped being free on 2026-09-07: it can no longer be revised without a new chain. Both readings total 63,000,000 and neither the cap nor the premine depends on which wins; only the line between the halves does. **If the 33/67 source is the authority, it must be said before a network launches on this genesis.** |
| 3 | CCOS hard cap 63M | same file: "no hard cap (dynamic supply)" for rewards | Cap enforced, and dynamic supply is now unexpressible for CCOS: it is premined to exactly the cap and `assertMintable` refuses every later mint. The claim that "reward minting still happens — it lands in the Feeless Pool" was already wrong for CCOS before that: the only production post-mining caller is denominated in STR, so no CCOS ever reached the pool. |
| 4 | Post-mining covers execution cost | same file: 2.5%–10% *reward* on financial transactions | Cost recovery, sharing the 10% ceiling. |
| 5 | No fees anywhere | same file: "Base fee 0.01 STR", "50% of fees burned" | Superseded; that is the pre-fee-free model. |
| 6 | ARSS cap unset | `FINAL_TOKENOMICS_SPECS.md`: 5B; AMS `types.ts`: 63B | Left unset pending governance. |
