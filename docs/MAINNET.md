<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# Asgard — the mainnet, and what exists of it today

**Asgard launched on 2026-10-05 and is producing.** This page used to exist so that *"it has not
launched"* was easy to find; it now exists so that what did and did not come with the launch is
equally easy to find, because the second is where a reader can be hurt.

> **Rewritten 2026-10-07.** Every earlier version of this page opened **"Asgard has not launched"** and
> quoted a refusal the software no longer prints. The page itself said how to tell: *"if the first
> command prints a genesis rather than a refusal, Asgard has launched and this page should have been
> rewritten. Trust the command."* The command answers, so this is the rewrite.

| | |
|---|---|
| Chain id | **1313**, ratified |
| Genesis hash | **`1cf8655125cc1bbbc0ca06a491f53775499785c349b4d0f5748d5ea170e517bf`** |
| Genesis state root | **`92ebd48dde5b0c1618ef494d8fd7c5b86a0eab7512b10a34b037ba69aeeb8104`** |
| Genesis block hash | **`6e87ea2f91c44bb50594f59f138bf88d525bfae928faeabb99e017982cc3d5f8`** |
| Genesis | a **file**, dated **2026-09-24**. Not compiled into any build |
| Key provenance | **custody.** Asgard may never be key-transparent; a test enforces it |
| First block | **2026-10-05**, one transaction, attested by 19 of the 21 seats then running |
| Seats | **1,313** across four hosts, **1,290** running at the count of 2026-10-07; **495** running on six hosts and **818** not running at the census of 2026-11-24 (`BUILD_STATUS.md`) |
| Height | **124** on 2026-10-07 |
| Explorer | one public read-only explorer. The operating console is **not** exposed and must not be |
| State | **launched** |

**If you want a network to experiment on, this is not it.** Every seat and every key belongs to the
operator, so the chain can be censored, reordered or halted by one party, and the decentralisation
figure it publishes about itself is **0**. [Midgard](TESTNET.md) is the testnet — keys from a published
seed, worth exactly nothing by design — and it is not deployed anywhere either.

---

## 1. What launched, and the four things that did not

**What launched.** The genesis is a file rather than a compiled constant, and that is the whole
difference between this realm and the other two: no key in it can be derived from this repository. What
ships in the build is the **hash**, as a pin, so a node started with the wrong file is refused rather
than quietly joining a different network wearing the name.

```sh
strblk genesis --identity --genesis <the file you were given>
```

It prints the chain id and three digests; all three must match the table above. *Measured
2026-10-29 against the published `asgard-genesis.json` (its SHA-256 `fdb62e83…` matches the
`SHA256SUMS` row served beside it): chain id 1313, and exactly the three digests in the table. The
same two digests are what `blockByHeight` at height 0 on `rpc.xplstr.org` answers as `stateRootHex`
and `hashHex`.*

**What did not launch with it, stated here rather than left to be discovered.**

1. **The supermajority.** The quorum threshold is `floor(1313 × 2/3) + 1` = **876** and the chain has
   never reached it: the best count observed on any block by 2026-10-07 was **751 to 772**, at heights
   29 and 31, and heights 98 to 122 carried **none at all**. On 2026-11-17, five seats read for block
   35628 held **528** between them, with 531 seats running. ~~Nothing breaks, because finality is depth-based and reads no
   attestation.~~ *Corrected 2026-10-29: what this cost is now stated rather than waved past.* The
   `final` a node reports is **twelve confirmations of depth and nothing else**, and since 2026-10-10
   it does **not** mean irreversible (`finalityStatus` `src/core/blockchain.ts:16105`). A node refuses a
   reorganisation only below its **irreversible line**, which rises only at a height where it measured
   the 876-seat quorum (`irreversibleHeight` `src/core/blockchain.ts:14613`; fork choice reads it as `irreversible` `src/core/skuld.ts:1509`). That quorum has
   never been reached, so the line is **-1**: no height is protected, and a branch forking below the
   depth line is judged by fork choice rather than refused (`backed` `src/core/skuld.ts:1565`). Live
   `getStatus` on 2026-10-29 at height 17109 answered `finalityBacking: { depthLine: 17098,
   irreversibleLine: -1, backed: false }`, and recorded a fork at height 15882, 1181 blocks below its
   depth line, that was judged and lost. **Before treating a payment as irreversible, read
   `getStatus.finalityBacking.backed`; while it is `false`, `final` is a depth, not a promise.**
2. **A predictable block time.** The slot is 3 seconds. ~~This chain seals no empty block, so the gap
   between blocks is set by when work arrives.~~ *Corrected 2026-10-29: true when written, and false
   since the heartbeat shipped (commit `76a2c952`, 2026-10-11).* A node with nothing held seals an
   **empty heartbeat block** once the head is 60 s old and it leads the slot
   (`heartbeatDue` `src/node/hestia.ts:5136`), so an idle chain advances about once a minute. Measured
   on 2026-10-29 over heights 16609 to 17114 (506 blocks, `blockByHeight` on `rpc.xplstr.org`): 505
   carried no record of any kind; the gap between blocks had a median of **64 s**, a minimum of 26 s and
   a maximum of **1,390 s**, the long ones being runs of slots whose leader was unreachable. So a payment
   reaches the depth `final` means — its block and eleven more — about **14 minutes** after it is sealed
   (median; **11 to 36 minutes** over that window). **Do not read the slot length as a confirmation
   time**, and do not read a head that has not moved for a few minutes as a halt; one that stays put
   well past the 23 minutes measured above is worth asking about.
3. **Room on the roll.** Attestations count toward the 400,000-byte block limit every honest peer
   enforces as a refusal, so **attestation bytes alone reach it at roughly 1,361 to 1,384 seats** — and
   the roll is 1,313. Growing the attesting set is a change to the encoding, not a configuration.
4. **Two release gates.** Of nine, two are not met: a production node claiming no seat may hold its
   identity key unsealed, and 13 trust boundaries are attacked only by the author of their defence
   (`npm run boundaries` names them). **Launch was a decision taken over them, not a pass.** There is also **no HSM path** and **no
   third-party external audit.**

**There is no throughput figure for this chain and 124 blocks is not one.** If you meet a number like
`18,400 TPS` or `0.28s finality` on any page about this project, it has no benchmark behind it. The same
applies to the `131,300 TPS` figure that circulates: no measurement in either tree produced it.

### Why the keys could not simply be generated, and what was done instead

Every key this repository can derive comes from a seed that is public. That is fine for a testnet and it
is the whole problem for a mainnet: anyone who reads the source could derive the validator keys, seal
blocks and spend the treasury. A mainnet genesis has to be built from keys made outside the source, and
nobody can do that on your behalf by running a script.

**That is what happened on 2026-09-24.** Asgard's keys were produced outside this repository, and
nothing in it can derive them; treasury movements require several independent signers. How the keys are
produced and held is operational practice and is not described here. **There is no escrow** — deliberately; an escrow is a second copy of a
key held by somebody else, which is the property the design refuses. **There is no HSM**, which is not
deliberate and is the open half.

---

## 2. What is built, and what is running

Everything below exists and is tested. The right-hand column says what launch did to each, because
*built* and *running on mainnet* are not the same claim.

| | What it is | On mainnet |
|---|---|---|
| The node | One binary. Windows x64, Linux x64 and arm64, and macOS arm64 published as artifacts (DOWNLOADS.md); macOS on Intel is not built | **Running**, on the operator's own hosts. `BUILD_STATUS.md` carries the dated census: on 2026-11-24, 495 of the 1,313 seats ran, on six hosts |
| The client | **The same binary.** `wallet`, `explorer`, `space`, `talk`, `org` are subcommands, not separate downloads | Running. One public read-only explorer; the operating console is not exposed |
| Identity | STR.domains, the wNFT that proves one, recovery and key rotation | Available. Every seat holds a domain |
| Contracts | AresLang, the STARW VM, and 19 templates (`templates/*.ares`, counted 2026-10-29) — tokens, NFTs, vaults, multisig, vesting, escrow, timelock, DAO treasury | Deployable. **Contract records reach no peer by gossip** — a deploy is sealed when the node holding it leads a slot, which on 1,313 seats is once per about 66 minutes |
| The bridge | k-of-n attested mints, a per-epoch ceiling, a challenge window and a one-block fetter for a compromised key | **Unexercised.** A quorum that lies about an off-chain deposit is outside anything this side can check |
| Hostless storage | Oort spaces, with who may read them as chain state | Available |
| Messaging | STR.talk — threads no validator can read | Available |
| Governance | On-chain proposals, an assembly, a validator roll that can change without a new chain | **Nothing has been decided by it.** Every seat is the operator's, so the electorate is one party |
| The fast path | The Ghost Ledger — sub-millisecond admission, never settled | **Unreachable.** No JSON-RPC method, no wallet verb, and above 25 seats the witness round cannot succeed at all |

~~**Producing the keys is the gate, and it is the only one.** What stands between this list and a
running mainnet is not more code.~~ **The keys were produced on 2026-09-24 and the chain launched on
2026-10-05.** What stands between this list and a mainnet a stranger can rely on is now the four items
in §1 — and the first of them, the byte ceiling on the roll, *is* more code.

---

## 3. What you will need

### If you want to run a node

You will need the binary for your platform, the genesis **file** and its hash, and at least one seed
address. **The genesis is not in the build and never will be**, so somebody has to give it to you; the
hash is pinned in the build and refuses any other file.

**Verify the genesis before anything else.** A node that joins the wrong chain is not an
inconvenience; it is a node whose entire view of who owns what is fiction. The command answers
three digests:

```sh
strblk genesis --identity --genesis <the file you were given>
```

Check all three against the table at the top of this page — the genesis hash, the genesis state
root and the genesis block hash — and not just the first. *This block read
`strblk genesis --identity --network asgard` until 2026-10-29. That form refuses with "Asgard has no
genesis in this build … Pass `--genesis <file>`" and exits 1, because the genesis is not compiled in;
and the state root and block hash it told you to check were not published anywhere you could read.
Both are in the table now.* A change to the state transition
can move the state root while leaving the spec hash alone, which is exactly the failure that
sounds least alarming and matters most.

**Then verify the binary.** Downloads §3 states how weak the integrity story
currently is, in its own words rather than mine. Read it before you decide how much to trust a
checksum published on the same infrastructure as the file.

Hardware, uptime expectations and what a seat obliges you to are **still not published**, and launch did
not answer them: the hosts carrying this roll are the operator's own and nothing has been measured
against a stranger's machine. **A seat is also not something a stranger can currently take**, because
the attesting set is within about 5% of the byte ceiling in §1. Install a node,
Run it yourself and [Run a seat](RUNNING_A_SEAT.md) cover the mechanics.

### If you want to hold value

You will need a wallet and an STR.domain. The domain costs a **1,000 STR lock** that does not
release except by burning the name, with a thirty-day cooldown and a permanent bar on the address
that burned it. That is not a fee: it is what makes one wallet one identity, and it is the
property the whole anonymity and anti-sybil design rests on. One domain per wallet is enforced by
the chain.

Identity and wallet explains the mechanism. Read the recovery
section **before** you hold anything you would miss.

### If you want to build on it

Nothing here ever waited for mainnet. [Deploy a smart contract](DEPLOYING_CONTRACTS.md) works against a
local chain today, the [JSON-RPC reference](JSON_RPC.md) is generated from the catalogue a node actually
serves, and the [contract templates](CONTRACT_TEMPLATES.md) are the 19 above.

The sensible order is: build against [Polaris](POLARIS.md) locally, then against Midgard, then change one
endpoint. **Budget for the wait on mainnet**: a contract record reaches no peer by gossip, so it is
sealed when the node you submitted it to leads a slot. ~~The chain seals nothing while idle.~~ An idle
chain seals an empty heartbeat about once a minute (§1, item 2), which moves the height and carries
nothing of yours.

---

## 4. How to tell whether this page is out of date

This page is prose and nothing checks its claims for you. Four things you can run or read instead:

```sh
strblk genesis --network asgard                  # exit 1: what Asgard wants (the file), and why it is not compiled in
strblk genesis --identity --genesis <file>       # the chain id and three digests of the genesis you were given
strblk version                                   # the networks this build knows, and the dev chain's configuration
```

*Each line was run on 2026-10-29 against this tree and the published `asgard-genesis.json`. Until
then this block also listed `strblk genesis --network asgard --genesis <file>`, which refuses
("--network and --genesis both name a genesis … Pass one") and exits 1, and `strblk genesis
--identity`, which prints the **development** chain (31337, `8ee28b94…`) and not Asgard. The first line
says "the hash below is the pin" and prints no hash; the pin is the genesis hash in the table at the
top of this page, and `ASGARD` (`src/core/snotra.ts:661`) is the record where the build holds it.*

**The height, the seat count and the attestation counts on this page are live measurements and go stale
by the hour.** Ask the chain, through a node or the public explorer, and believe the answer over this
page. **The four items in §1 are not time-sensitive in the same way**: each is a property of the code,
and each stops being true only when somebody changes it and says so here.

*This section previously said "if the first command prints a genesis rather than a refusal, Asgard has
launched and this page should have been rewritten. Trust the command." The command stopped refusing on
2026-09-24 and this page was rewritten on 2026-10-07, which is two weeks of a published page saying a
network did not exist while it did. The instruction worked; nobody ran it.*

---

## 5. What is deliberately not here

**No date for anything still owed.** The remaining work in §1 is an encoding change that has not been
started and a governance decision; neither is a task with an estimate, and a date on this page becomes a commitment somebody plans around.

**No seed addresses and no key material.** The genesis hash is published above because it is a pin and
publishing it is how a reader refuses the wrong file; **nothing secret is in this repository and nothing
secret should ever be added to it.** Addresses of the hosts carrying the roll are not published here.

**No throughput figure, no settlement figure in milliseconds, and no uptime percentage.** Not because they
are embarrassing but because nobody has measured them. Every number on this page either names the command
that produces it or says it is a live measurement with a date.

**No claim that this is ready for a stranger's money.** It launched; that is a different sentence.
BUILD_STATUS.md carries the gates and the open defects; two of nine gates are not met,
and the chain is producing anyway because the owner decided to launch over them.

*This section read **"No seed addresses, no explorer URL, no genesis hash. They do not exist"** until
2026-10-07. The genesis hash exists and is published above, for the reason given: a pin a reader can
compare against is a refusal they can perform themselves.*

---

*Created by Alexandru Marius Stratulat and the SourceLess Team.*
