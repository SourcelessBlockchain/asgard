<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# Running a seat — what it obliges you to, and what is still unknown

For somebody deciding whether to run a validating node. Install a node is the
mechanics; this is the commitment.

**[Asgard](MAINNET.md) launched on 2026-10-05, and a stranger cannot currently take a seat on it.**
All 1,313 seats are the operator's, and the attesting set is within about 5% of the block byte
ceiling ([MAINNET.md](MAINNET.md) §1 and §3). So everything here describes the rules the code
enforces and the figures that have been measured — on testnets, mostly on one machine. Where a
number would have to come from the launched network and nobody has measured it there, this says so
instead of estimating one.

*Corrected 2026-10-29. This paragraph opened "There is no mainnet to take a seat on. Asgard has not
launched" for three weeks after the launch.*

---

## 1. Three classes, and only two of them seal

`strblk classes` prints this and it is the first decision:

| | Pulsar | Quasar | Supernova |
|---|---|---|---|
| Keeps full state | no | **yes** | **yes** |
| Produces blocks | no | **yes** | **yes** |
| Serves sync to peers | no | **yes** | **yes** |
| Retained blocks | 0 | 4,096 | all |
| Retention budget | 700 KB | 256 MB | 4 GB |
| Max peers | 24 | 128 | 512 |
| Default power | 10 | 50 | 100 |

A **pulsar** keeps no chain. It is a light client with a constant-size checkpoint, and passing
`--block-interval` to one does nothing: there is no state to seal from, so a timer could only fire
and find nothing.

A **quasar** is the ordinary validating node. A **supernova** keeps everything and serves it.

**Retention budget is not disk sizing.** `retainedBlocks` is declared per class in
`src/network/mnemosyne.ts`, and since 2026-09-24 it is *applied*: a node drops resident blocks
below its window and answers for them out of an on-disk archive (`src/storage/hoard.ts`). It had
been described here as "the ceiling the class holds itself to" while nothing enforced it, which
was false for as long as it stood.

Two refusals are part of the promise and you should know them. A node **never prunes inside the
reorganisation depth**, and it **never prunes at all** when it has no archive to prune into —
dropping a block that exists nowhere else is losing it.

**Pruning does not stop a seat serving history.** A quasar that has dropped a height answers for it
out of the on-disk archive, so a network of quasars can still bring a new node up from genesis. The
window is a bound on MEMORY, not on what a node will hand a peer. (It was briefly both: when the
window first landed, block serving read the resident array alone, which would have left every
height below head − 4,096 unreachable from a quasar. Nothing would have failed — the blocks were on
disk and the node was healthy — a peer simply could not have got past that depth.)

**MEASURED 2026-09-24**, a node on Windows syncing Midgard II from the Debian host over the public
internet: 310 MB resident at height 1,248, 3,377 MB at height 2,208, then
`FATAL ERROR: Reached heap limit — JavaScript heap out of memory` against Node's 4 GB default.
Reproduced twice, dying at the same height. Midgard I reached 73,091 blocks.

**The window was not what fixed that, and the distinction is the operationally useful part.** The
resident chain is cheap — 2,000 blocks of this chain cost 88 MB whether a node keeps all of them or
thirty-two. Three other things were the cost, and all three are fixed:

| What | Cost before | Now |
|---|---|---|
| A snapshot still being written left `needsSnapshot()` armed, so a node **catching up** queued a whole copy of the chain per block | 882 snapshots where 4 were due; 572 MB at 1,200 blocks | 4 snapshots, 87 MB |
| The validator roll was memoised **by height**, one copy of every seated validator per block | 10.5 KB per block, forever — ~770 MB at 73,091 blocks | one entry per seat change |
| `Hoard` rewrote its whole index file on every block | 784 KB written per block at 20,000; O(n²) | flat, ~3.7 s per 5,000 |

**A node sealing in its slot was nearly unharmed by the first of those; a node catching up was
not.** Sync applies 32 blocks per response in one pass and asks for the next range immediately, so
the queue outran the writer. Recovery replaying its log is the same shape. That is what the
two-host node was doing when it died.

**Where a seat stands now.** 10,000 blocks: heap **83 MB**, RSS **216 MB**, resident blocks capped
at 4,097, restarting at the height it stopped at. Memory is flat in chain length rather than
growing with it.

**Do not pass `--advertise` an address this node is not reachable on.** It is the one flag that
turns a healthy node into a stopped one, and it does it quietly. Peers take the advertised address
and dial back; five consecutive failures quarantine the record (`PRAECO_DIAL_FAILURES_BEFORE_QUARANTINE`),
the sessions go with it, and the node is left with nobody to ask. **MEASURED 2026-09-24**: a joiner
given `--advertise <lan-ip>` while bound to a wildcard address stopped at 2,590 blocks on one run
and 4,382 on another, reporting `behind: false` and no faults — which is also what it reports when
it is finished. Without that flag, same build and same peers, it ran to the head. If a node cannot
be reached at a fixed address, give it no `--advertise` at all: it will reach out and catch up
perfectly well, it simply will not be dialled back.

A node that has escalated `sync-stalled` does **not** resume on its own, even once peers return —
that escalation is deliberate and waits for a person. Restart it.

If you see a seat's memory climbing steadily with height while its resident block count is pinned
at the class window, that is one of these shapes and not a large chain — say so rather than adding
RAM.

---

## 2. What a seat obliges you to

### You seal in your slot, and only in it

Tyr assigns slots. Your node proposes when its slot comes round, and a block from a producer
outside the authorised set is refused by every node that sees it. Missing your slot costs the
network one slot of latency. **No bond is slashed for being offline**: the only thing a slash
answers to is equivocation evidence, so there is no downtime penalty to price in. Being
persistently absent is a governance matter rather than an automatic one.

### Signing two blocks at one height is the offence that costs

Nidingr indexes equivocation. Two signed headers at one height, from one seat, is evidence any
node can check and it is grounds for ejection by governance. `DEFAULT_SLASHING_WINDOW_BLOCKS` is
**1,325** — raised from 144 on 2026-09-11, and `src/core/logberg.ts` carries the arithmetic that
sets it. Conflicting headers are remembered that far back, and it is also the base of the Fenrir
unbonding period.

This is the reason a seat key must live on exactly one machine. Two nodes sharing a key and both
sealing is not a redundancy arrangement, it is an equivocation — the protocol cannot tell your
failover from an attack, and it is not supposed to try.

### A bond, if the chain requires one

`FENRIR_MIN_BOND_MINOR` equals the domain lock — **1,000 STR**. A bond is what makes an
equivocation cost money: a slash burns it. Unbonding separates the withdrawal from the request,
so the money cannot leave while an offence is still inside its window.

**A bond is optional, and the consequence is stated in the code rather than hidden.** An unbonded
validator is not slashable — a bond nobody posted is a bond nobody can take — so Fenrir adds a
penalty to the subset of seats whose holders chose to post one. An unbonded validator is still
EJECTABLE: Nidingr takes the seat on the same evidence either way, and the bond is a penalty
added beside that rather than a replacement for it.

There is deliberately **no separate slash record**. The same governance `eject` record decides
both, verified by the same evidence check on the same two headers, because two verifiers for one
offence is two verifiers that can disagree — and the unmaintained one is the one that gets
attacked.

### You hold a proved STR.domain

A seat is held by an identity, not by an address. That is the 1,000 STR domain lock on top of any
bond. The lock cannot be unlocked on its own, but it does come back, and the seat's identity goes
with it either way: burning the domain refunds the lock to the burner (the name then cools for 30
days, and that address may never register that name again), and selling the name releases the lock
to the seller. See [Using it](USING_IT.md) §3 for what the lock is.

*Corrected 2026-11-26. This said the lock "does not come back". It does, by a burn or a sale.*

---

## 3. What has been measured, and on what

Every figure here is from Measured results, which carries the command
and conditions for each. They are testnet figures and most come from one machine.

| | |
|---|---|
| Attestation | **every block attested, the best at 21 of 21 seats**, on the Midgard runs of 2026-09-08 (39 blocks) and 2026-09-12 (37 blocks) |
| At thirteen seats | mean **12.54 of 13 attesting (96.4%)**, 0 rate-limited |
| At forty seats | **95.8%** |
| Attestation size | 272–285 bytes each |
| Settlement | **12 confirmations**, reported and not irreversible. On Asgard on 2026-10-29 the median wait from the block carrying a payment to `final` was about **14 minutes** (11 to 36), because an idle chain seals a heartbeat about once a minute rather than a block every 3 s slot. *Read "about 36 s" until 2026-10-29* |

**The 230-seat ceiling is an estimate and the checklist says so.** D3 is open: the canary runs six
nodes sharing one kernel, one disk and one clock, and it says so itself. Blast radius and host
diversity are untested, and a bigger box does not fix it — the measurement needs separate
machines.

**At 1,313 seats an attestation flood is refused by the rate limiter before it arrives.** The
limiter was not raised to make a number work, which is the kind of thing worth knowing about a
published figure.

---

## 4. What is not published, and why

~~Asking these questions of a network that has not launched produces numbers somebody would plan
around.~~ Asgard has launched, but on the operator's own hosts (`BUILD_STATUS.md` carries the dated census: on 2026-11-24, 495 of the 1,313 seats ran, on six hosts), and nothing has been measured
against a stranger's machine ([MAINNET.md](MAINNET.md) §3). A figure taken from those hosts would be
a number somebody plans around without it being about them. *Corrected 2026-10-29.*

| | |
|---|---|
| CPU, RAM and disk for a mainnet seat | Functions of mainnet's parameters and its traffic. Asgard's parameters are fixed by its pinned genesis and its realm record, `ASGARD` (`src/core/snotra.ts:663`), and it carries traffic. No CPU, RAM or disk figure has been measured on an outside operator's machine, so none is published |
| Bandwidth | Same. The per-peer frame budget is in [SLNN](SLNN_PROTOCOL.md); the load is not knowable yet |
| Expected uptime | There is no liveness penalty in force, so this is an operational norm rather than a protocol rule. Rule version 11 (`missed-turn-suspension`) skips a seat that leaves ten due turns in a row unsealed from the producer rotation until it seals again; it is not slashed, loses no balance and stays seated. Asgard takes it inside rule version 12 from height 80,000, with the bounded standby leader ([Hard forks and upgrades](HARD_FORKS_AND_UPGRADES.md)): every seat and every follower must run a build carrying that schedule before the height. An older build does not stop there; it forks off at the first standby block |
| Rewards | [Tokenomics](TOKENOMICS.md) carries post-mining and emission. On Asgard a genesis seat that seals a block is paid ARSS by its class, the class's daily rate divided by 28,800 (`ARSS_PER_BLOCK_MINOR` (`src/economics/arss-emission.ts:355`)). Rule version 8 pays an admitted seat its class rate for every 28 blocks it seals (`ARSS_PER_BLOCK_MINOR_EVERY_28_BLOCKS` (`src/economics/arss-emission.ts:380`)); it is scheduled on Midgard, and Asgard's schedule does not name it |
| How many seats | **1,313** on Asgard's roll, written into its genesis on 2026-09-24 (`strblk genesis --genesis <the Asgard file>` prints `validators 1313`) |

If you need these to decide, the honest answer is that the decision is not available yet.

---

## 5. Before you run one anywhere

**The seat key lives on one machine and nowhere else.** See §2. Back up the keystore; do not run
a second node from the backup.

**Verify the genesis before you join anything.** `strblk genesis --identity` prints three digests
and all three matter — a state-transition change moves the state root while leaving the spec hash
alone, which is the failure that sounds least alarming.

**Loopback is the default and it is the whole perimeter.** The operator console, the explorer and
the dashboard all refuse a non-loopback bind without TLS or an explicit assertion that a
terminator stands in front. Putting a proxy in front of a loopback bind exposes it with no notion
of locality left behind — [Gungnir](GUNGNIR.md) states that plainly, including that
`--dashboard-secret` is optional and that the bind is the perimeter without it.

**Practise on a network that is worth nothing.** [Polaris](POLARIS.md) is a local network that
stays up; [the testnet harness](TESTNET.md) is thirteen processes. Both are free to get wrong.

---

## 6. Where to go next

| | |
|---|---|
| Install a node | The mechanics |
| Run it yourself | From a clone to a running network |
| [The operator console](GUNGNIR.md) | What you watch it with |
| Consensus | Slots, attestation, settlement, and why it is depth |
| Governance and operations | Ejection, the roll, and who decides |
| [Is there a mainnet yet](MAINNET.md) | The honest answer |

---

*Created by Alexandru Marius Stratulat and the SourceLess Team.*
