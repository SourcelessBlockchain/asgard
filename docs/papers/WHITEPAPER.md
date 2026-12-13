<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# SourceLess Asgard — Technical White Paper

**Full technical edition · December 2026**<br>
[Alexandru Marius Stratulat](https://alexandrustratulat.io/) and the [SourceLess Team](https://sourceless.net)<br>
alex@sourceless.net

Written against the SourceLess Chain tree at commit `57a2b264` (12 December 2026) and the SourceLess
ecosystem as published on 13 December 2026. It replaces the edition of 7 October 2026 and its correction
registers, which remain in the repository history.

**How to read the figures.** The figures this paper relies on are of three kinds, and the dated ones say which.
*Measured* figures were taken from this repository on a named host and date, and name the command that
reproduces them. *Recorded live* figures were read from the public Asgard chain on a stated date; a reader
can check the chain but cannot reproduce that instant. *Unmeasured* means exactly that: where no
measurement exists, this paper says so instead of estimating. An overclaim is treated as worse than a gap.

---

## Contents

1. Abstract
2. The design position
3. System architecture
4. Network and node classes
5. Consensus, settlement and the ledger
6. Identity: STR.Domains and the wallet
7. Cryptography
8. Execution: AresLang, ARES and the STARW VM
9. Hostless storage
10. Messaging: Occultation and STR.talk
11. Governance, economics and the running mainnet
12. Clients, doors and the STR4TUS browser
13. IgniteHeX, HEX and the CCoin boundary
14. The SourceLess ecosystem
15. Security model and assurance
16. Results, comparison and what is new
17. What is not yet proven
18. Roadmap
Appendix A. Reproducing the figures
Appendix B. Names used in this paper

---

## 1. Abstract

SourceLess Asgard is a public blockchain and smart-contract platform built on three positions.
**There are no transaction fees.** A transfer moves exactly its amount; execution cost is recovered by
post-mining into a Feeless Pool instead of being billed to the sender. **Every account that spends is named.** A
holder may prove a human-readable STR.Domain, held on chain as a wNFT and backed by a 1,000 STR lock (5,000
for a business). An account that spends without one is given a derived name by the block that carries the
spend, under the same lock. Either way, the anti-spam cost is paid once at the identity layer instead of on
every transaction. And **value lives on
seven token ledgers behind one write path** (STR, CCOS, WSTR, ARSS, $TR, WNFT and eSTR), all committed to
by a single chain state root.

The stack is built and documented layer by layer. **SLNN** carries the network: `str://` addressing,
framed and rate-limited links, a hybrid ML-KEM-768 + X25519 handshake. Consensus separates who may seal
(**Gladsheim**), whose turn it is (**Tyr**, one leader per 3-second slot), what the producer did (**PoE**),
which branch wins (**Skuld** and **Norn**) and when a payment is settled (depth 12). Identity is
**STR.Domains** with two-party sales (**Handsal**), key rotation and lapse. Cryptography pairs ed25519
with the **Aegis** post-quantum suite (ML-DSA-65, ML-KEM-768) and a hybrid identity, in
which both halves must verify. Contracts are written in **AresLang** and run on the deterministic,
metered **STARW VM**. **Hostless** spaces keep who may read and what the content is on chain and the
content itself off chain, checked chunk by chunk. **STR.talk** messaging records that a conversation
exists and who may read it, never what was said.

**Asgard is live.** Chain id **1313** sealed its first block on **5 October 2026** and has not halted
since. Seats forked in its first week, and fork choice was corrected on 11 October; since that date an idle
chain has sealed an empty heartbeat block about once a minute. The public explorer showed height **69,049**
on 13 December 2026 *(recorded live)*.
It runs **1,313 validator seats** with a quorum threshold of **876**. That quorum **has never been
reached**, so settlement today is by depth alone: twelve confirmations. On 15 November 2026 that took a median of
1,077 s, about 18 minutes, with a p90 of 21.5 minutes *(recorded live)*. This paper explains
why, what is built to change it, and what remains to prove.

The node is **433,890 lines of TypeScript in 938 files across 28 modules**, with two direct runtime
dependencies. Its suite declares **20,082 tests**. The last full run, on 11 December 2026 against a branch merged
with main `838733fe`, passed 19,406 of 19,840, with 430 skipped, 1 todo and 3 failing *(measured)*. The client SDKs in JavaScript and Python each pass the
chain's 186 conformance vectors and agree with each other on all 212 shared values *(measured,
13 December 2026)*.

---

## 2. The design position

**A fee is a toll on every transaction; a name is a cost paid once.** The fee field does not exist: a
payload that carries one is rejected, not ignored. A wallet may *receive* without a name. The first time
it *spends*, it must hold a name: either an STR.Domain it has proved, or a name the chain derives for it in the
block that carries the spend (Nafnfestr, rule version 3). Either way, 1,000 STR is locked. The lock is the
chain's anti-spam price, and it travels with the name. One path, the WSTR wrap, still moves value from an
unnamed account, and this is an open finding.

**Execution still costs something, so the network pays.** Post-mining mints
`min(executionCost, 10% of the caller's declared gas budget)` in STR for each contract call and credits it
to the Feeless Pool. Cost above that ceiling is reported as uncovered, not hidden. Deployments are not yet
post-mined, because their execution cost is not measured.

**Identity is state, not a label.** An STR.Domain resolves to a wNFT that holds the lock, the ordered
attribute versions and the master/slave relation, folded into the state root. What the chain holds
about a private attribute is a salted hiding commitment and nothing more: nothing can be un-published
from a blockchain, so the design never publishes.

**Every verdict is a pure function of committed data.** A node that replays the chain years later must
reach the verdict the first node reached, so no consensus rule reads a wall clock, a local setting or
anything outside the block and the state before it. Where a node-local choice exists, the register that
declares it also states what happens when two nodes differ.

**Honesty is a build rule.** Unknown is reported as unknown. Trust boundaries, security controls,
constants and published claims are held in registers that the build reads back against the code, so a
claim that has drifted from the tree turns the build red.

---

## 3. System architecture


<figure>
<picture><source media="(max-width: 520px)" srcset="figures/layers-narrow.svg"><img src="figures/layers.svg" alt="SourceLess Chain: the layers"></picture>
<figcaption><b>Figure 1.</b> SourceLess Chain: the layers</figcaption>
</figure>


| Layer | Components |
|---|---|
| Surfaces | **STR4TUS** browser, **STRXplorer** explorer, **Gungnir** console, **Skidbladnir** wallet, the HEX exchange |
| Public API | **Iris**: JSON-RPC 2.0, **100 methods**, the only write-capable port a node exposes; REST read doors |
| Fast path | **Ghost Ledger**: sub-millisecond admission against projected state, never settled |
| Settlement | **Yggdrasil** ledger, **Charon** mempool, **Sindri** contract state, **Odin** governance, **Idunn** identity, **Mimir** snapshots |
| Consensus | **PoE**, **Valkyrie** attestations, **Gladsheim** seating, **Tyr** leader per slot, **Skuld** + **Norn** fork choice, **Urd** checkpoints |
| Runtime | **AresLang** → **ARES** container → **STARW VM**; **Daedalus** templates |
| Cryptography | ed25519, **Aegis** and its hybrid identity, **GodCypher**, **ZK13**, **Gaia** |
| Network | **SLNN**: `str://`, **Rune**, **Bifrost**, **Ratatoskr**, Gleipnir, **Praeco** |
| Hostless | **Oort**, **Accretion**, Stardust, Kuiper, Lagrange, **Styx** |
| Node and storage | **Hestia** node runtime, **Draupnir** append-only log |

Three structural facts the table cannot show.

**Logberg is the one register in which every chain-wide constant is declared**: 220 entries,
each with a mandatory field stating what happens when this node's value differs from a peer's. An
undeclared constant does not compile. Five entries are governed, and none of them is economic.
**Styx** draws the matching line per record kind: on chain where two nodes must agree, off chain where
one node only needs it.

**The chain state root** is a digest over the seven token ledgers, then contracts, governance, identity,
collateral and burned domains, in fixed order. Further registers (delegations, hostless spaces,
messaging threads, validator bonds, attestor rotations) join the root only once they are non-empty, so
that adding them never changed the root of an existing block.

**Yggdrasil has one write path.** A single posting function is the only code that changes an account or
a supply counter; the account map is read-only to everything else, so an in-place edit does not compile,
and the ledger's invariants are checked in that one place.


<figure>
<picture><source media="(max-width: 520px)" srcset="figures/record-path-narrow.svg"><img src="figures/record-path.svg" alt="A record&#x27;s path, and what refuses it"></picture>
<figcaption><b>Figure 2.</b> A record&#x27;s path, and what refuses it</figcaption>
</figure>


---

## 4. Network and node classes

**SLNN** is the SourceLess node network. It carries blocks, transactions, attestations, identity and hostless-content records between nodes, and it is written to one rule: a stranger may cost a node only what the node has agreed in advance to spend, and is charged before the work is done.

**Addressing.** A peer is named identity-first: `str://<nodeId>@<transport>/<host>:<port>`. The node id is derived from the node's key and is the address; host and port only say where it currently answers, so a node that moves keeps its name. Five transports are named — `tcp`, `ws`, `wss`, `mesh` and `memory` — and two are implemented: TCP for real deployment and an in-memory transport for tests. An address naming one of the other three parses and cannot be dialled.

**Rune framing.** Every message is a Rune: the magic `SLNN`, a wire version, a hop TTL clamped to at most 8, the protocol id, a 16-byte message id, a four-byte big-endian body length and a canonical-JSON body. The length precedes the body and is checked against a 524,288-byte ceiling and a per-protocol cap before any buffer is allocated, so an oversized frame is refused unallocated. The topic is readable from the header alone, which lets the rate limiter charge a frame before it is parsed. Fields a protocol does not declare are refused. Eighteen protocol ids exist; five of them are opt-in and not advertised by default.

**Bifrost handshake.** A session opens with a three-leg mutual handshake, version `slnn-handshake-3.0.0`. The dialler sends a challenge carrying a fresh nonce and its hybrid KEM public key. The responder signs a transcript that includes that nonce, encapsulates a secret to the dialler's key and returns its own nonce. The dialler then signs a transcript over the responder's nonce and proves possession of the derived session key. Each side therefore signs a nonce the other chose. Signatures are hybrid — Ed25519 and ML-DSA-65 — with the address bound to both keys. Chain id, genesis hash and the consensus-rule version the build implements must match, so two builds that would disagree on a state root never establish a session. The session secret comes from the hybrid combiner of ML-KEM-768 and X25519; recovering it means breaking both, and a peer offering the bare lattice suite is refused.

**Sealed frames.** After the handshake every application frame is sealed with AES-256-GCM. Each direction has its own key and nonce prefix, derived from the session key and the writer's node id, so the two directions can never reuse a nonce. The nonce is a strictly increasing 64-bit counter authenticated as associated data, so a replayed or reordered frame is refused. A cleartext frame after the handshake ends the session. Sealing adds 29 bytes per frame. **Forward secrecy is not provided between chain nodes**: the dialler's KEM key pair is long-lived and stored on disk, with no ephemeral half and no rekey. Adding it changes the signed transcript and is a handshake version change.

**Ratatoskr gossip and Gleipnir limits.** Gossip is flooded to a fanout of six under the frame's hop TTL. A seen-cache drops duplicates for 600 seconds or until its per-class count is exhausted. Payloads that fail validation are dropped before relay. Gleipnir meters three things separately, each against its own fixed budget: per-peer frames and bytes, handshakes per address, and raw bytes arriving before any session exists. Topic reservations stop one topic from spending the frame budget the others need. On 2026-12-11 the Quasar and Supernova seen-caches were sized to 16,384 and 32,768 ids. That covers the 13,130 attestation ids a 1,313-seat roll produces in one 600-second window at one block a minute. Before the change, ids were forgotten while the TTL still covered them and late copies flooded again.

**Praeco discovery.** Peers are found without a host. A peer record is accepted only if it is signed by the peer it describes; it expires after 30 minutes unless re-signed; and every relay re-verifies it, after cheaper checks have passed. Peer exchange carries at most eight records per frame. Each node announces rendezvous points derived from its chain's genesis hash, chain id and the hour, so nodes of one chain meet without anyone handing out a list and a fork's points never coincide with the original's. Dialling those points (Tessera, with a dial-back proof before an endpoint is passed on) and network lookup through the Sleipnir routing table are both live and opt-in. Eclipse defences reserve outbound sessions, evict inbound ones first and score peer faults.

**Node classes and Mnemosyne.** Every node declares a STARW class:

| | Pulsar | Quasar | Supernova |
|---|---|---|---|
| retention budget | 716,800 B | 256 MiB | 4 GiB |
| max peers | 24 | 128 | 512 |
| retained blocks | 0 | 4,096 | all |
| full state / produces / serves sync | no | yes | yes |
| max directory records | 16 | 256 | 1,024 |
| max seen messages | 512 | 16,384 | 32,768 |
| default validation power | 10 | 50 | 100 |

Mnemosyne keeps a byte-accurate account of what a node retains: sessions, directory, gossip cache, sync, checkpoint and, on full-state classes, the mempool and hostless stores. By default it reports and does not refuse. A refusal at its call sites would have to throw inside the transport's receive handler, where every honest node would stop at the same hostile frame. The structural caps above refuse first, before memory is taken. An opt-in enforcer sheds expired records and the oldest seen ids after the frame. A Pulsar's measured worst-case accounted retention is 649,861 bytes, 90.7% of its budget; it follows the chain on a constant-size checkpoint that grew from 387 to 389 bytes across 61 blocks. The budget describes the retention account, not the process, which measured about 94 MB resident. No directory can name a 1,313-seat roll, so a node's peer count is a sample, not the size of the network.

**Light peers.** The STR4TUS desktop browser runs a light SLNN dialler that performs the chain's own handshake checks, opens sealed sessions and reads the head, blocks and hostless content over them. Unlike chain nodes, it generates a fresh hybrid KEM seed for each link and discards it on close. Seats publish no pinnable keys, so it protects against observers, not against an attacker who controls the path.

**Not built.** WebSocket and mesh transports, NAT traversal and forward secrecy. No network throughput figure has been measured. SLNN Mesh is currently a product page and a read-only status view over the TCP network described here.


<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-01-a-bifrost-handshake-narrow.svg"><img src="figures/fig-01-a-bifrost-handshake.svg" alt="Bifrost handshake and sealed session"></picture>
<figcaption><b>Figure 3.</b> Bifrost handshake and sealed session</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-01-b-rune-frame-narrow.svg"><img src="figures/fig-01-b-rune-frame.svg" alt="Rune frame on the wire"></picture>
<figcaption><b>Figure 4.</b> Rune frame on the wire</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-01-c-node-budgets-narrow.svg"><img src="figures/fig-01-c-node-budgets.svg" alt="Node classes against their retention budgets"></picture>
<figcaption><b>Figure 5.</b> Node classes against their retention budgets</figcaption>
</figure>


---

## 5. Consensus, settlement and the ledger

SourceLess Chain separates five questions and answers each with a pure function of committed data, so that a node replaying the chain years later reaches the verdict the node that first accepted each block reached.

**Who may seal.** The seated set, Gladsheim, is derived at each epoch anchor (every 128 blocks) from the Einherjar roll, the validator set held as chain state. On the production realm, Asgard, that roll is the 1,313 genesis seats. Rule version 8 (Sessrúmnir), active on the Midgard III testnet from height 256, seats up to 1,131 further seats on top of the genesis seats: 99 Supernova and 999 Quasar seats admitted by one signed roll, and 33 team seats signed by a separate key.

**Whose turn.** Tyr assigns exactly one leader per 3,000 ms slot: `order[slot mod seats]`. Before Tyr, any seated validator could seal any height, and two honest nodes produced a permanent fork; single-leader slots are the remedy, not an omission. There is no backup leader at the active rule version, because two nodes disagreeing about elapsed time would seal at one height. The expected block interval is therefore N/k slots for N seats and k online producers, and adding seats never shortens it.

**What the producer did.** Each block carries a Proof of Execution (`poe-v3`) whose every field a verifier holding the block recomputes. Fields that could not be recomputed were removed rather than renamed. The proof's witness list is an annotation and no consensus rule reads it; witnessing is done by Valkyrie attestations — signatures over the block hash bound to a seat committed at that height.

**Which branch wins.** Skuld resolves forks with the Norn order: the branch filling more distinct slots after the fork point wins; then the longer suffix; then the earlier first slot; then head-hash bytes. Because a slot has one lawful author, a branch cannot be filled in another seat's slot without that seat's key, and signing twice in one slot is recorded as equivocation, which ejects the seat (Nidingr) and burns its bond where one exists (Fenrir). The order is a strict total order; this was proved over a bounded domain with a formal model (`spec/formal/norn.qnt`). Since December 2026 the comparison reads only the fork block and the two suffixes, which reduced a 100-branch comparison on a 65,000-block chain from 1.5 s to under 2 ms with identical verdicts.

**When it is settled.** A block is settled once `head − H + 1` reaches `requiredConfirmations`, 12 by default, governable between 4 and 127. The floor of 4 exists because a header commits the state root of height H − 3. A ratchet holds the deepest height ever reported settled. Settlement is depth. It is not a supermajority signature: attestations are carried outside the hashed block content, so two honest nodes can hold different sets, and no validity rule reads them. A second line, the irreversible line, rises only where a node has itself measured a 2/3 Valkyrie quorum, and a reorganisation below it is refused. On Asgard that quorum has not been reached (the best block ever observed, at height 29 or 31 on 7 October 2026, carried 751 to 772 of the 876 signatures required; a sample of 33 blocks on 16 November 2026 carried at most 191), so the irreversible line protects no height and a reorganisation is bounded by fork choice alone. Integrators should read `finalityBacking.backed` before treating a payment as irreversible. Payment status reports "settled at depth", never "final".

**Idle chains.** A leader holding no work seals an empty heartbeat block once the head is 60 s old. On Asgard, over 600 blocks measured on 16 November 2026, the gap between blocks had a mean of 80.2 s and a median of 63.9 s, so about 3.7% of 3-second slots carried a block. The 3-second slot is a schedule, not a confirmation latency. Twelve-block settlement measured a median of about 18 minutes on 15 November 2026 (§16).

**Succinct state.** Urd folds each block into a constant-size artifact over the previous proof, the block hash, the state root and the height. It gives O(1) incremental verification for a client that follows the chain. It is a hash fold, not a succinct validity proof, and does not verify history from the tip alone.

**Rule changes.** Logretta orders consensus rule versions linearly and selects the rules in force at each height, so history is always judged by the rules it was sealed under. A node meeting a version it does not implement stops rather than guess. Eight versions are declared. Asgard runs version 3 from genesis. Versions 4 to 6 (a USD-target identity lock; bond-driven seating with a 160-seat finality committee and a bounded standby leader; certificate-gated finality) are implemented and scheduled on no production realm. Version 7 (genesis-floor fork choice, a one-third cap on bonded share and a churn limit) is declared but incomplete, and a production node refuses it. Version 8 (the signed seat roll) is complete and scheduled only on the Midgard III testnet.

**Certificate finality (dormant).** Version 6 commits a committee certificate into a later block's records root, making finality hashed chain state without a header change. Formal modelling found that the first design produced two certificates at one height with every seat honest; it was redesigned before any activation as Eiðr: a vote is a link between two justified checkpoints, a member locks on its source and unlocks only on a higher certificate, and fork choice ranks the highest justified checkpoint before the Norn order. Two conflicting votes from one key are slashable evidence (Eiðrof). Safety and bounded liveness hold in simulation; the design awaits external review and is not claimed as proved.

### Ledger

Yggdrasil is the only path through which value moves. Eight entry points each check their own precondition and hand a posting to one write function, which re-checks account invariants, moves the supply counter and folds a movement digest. There are no transaction fees; spam resistance is at the identity layer. Account state is committed in Glasir, a sparse Merkle tree keyed by SHA-256 of the address with path compression and cached subtree hashes, so a write costs O(log N) and the root depends only on the set of leaves. `validateChain` re-derives every hash, link and balance from genesis. The Charon mempool orders deterministically, is bounded (8,192 entries, 64 per sender), holds out-of-order nonces rather than refusing them, and journals every drop; no validity rule reads it. Reorganisations are tried on a replay that starts from a checkpoint near the fork. Mimir writes checksummed snapshots by temporary file and rename. The Ghost Ledger admits a transaction against projected balance in well under a millisecond and reconciles against every sealed and reorganised block; it is an index, never the source of truth, it claims no privacy against the network, and it runs on followers only.

---


<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-02-a-five-questions-narrow.svg"><img src="figures/fig-02-a-five-questions.svg" alt="Five questions, five components"></picture>
<figcaption><b>Figure 6.</b> Five questions, five components</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-02-b-two-lines-narrow.svg"><img src="figures/fig-02-b-two-lines.svg" alt="Two lines on one chain"></picture>
<figcaption><b>Figure 7.</b> Two lines on one chain</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-02-c-rule-ladder-narrow.svg"><img src="figures/fig-02-c-rule-ladder.svg" alt="Rule-version ladder (Logretta)"></picture>
<figcaption><b>Figure 8.</b> Rule-version ladder (Logretta)</figcaption>
</figure>


---

## 6. Identity: STR.Domains and the wallet

**Names.**
- **Format.** An STR.domain is `STR.<identifier>`, matching `/^STR\.[a-zA-Z0-9\-_.]{1,64}$/i`. The prefix is read in any case and the identifier is folded to lower case, so `STR.Alice` and `str.alice` are one name with one wNFT.
- **Allocated** lets an address receive.
- **Proved** means the wallet has signed a binding of domain, wallet, wNFT and lock. An account that spends without a proved name is given a derived 52-character name by the block that carries the spend (Nafnfestr), with the same lock.
- **One name per wallet.** A wallet holds at most one proved name. A second name, or a name already held, is refused at both the claim and the proof door.
- **The address the name resolves to** has the form `zk13str_<40 hex>_<4 hex>`. A shorter v2 form is defined, but each chain declares its form once at genesis, and the chains described here use v1.

**The lock.**
- **The lock is the sybil cost.** SourceLess charges no transaction fee. Instead, joining requires a lock: 1,000 STR for a personal name and 5,000 STR for a business name, at 13 decimals.
- **The figure is derived, never supplied.** The class is part of the signed proof, and `requiredLockMinor` is the only place the figure exists, so no record can name its own price.
- **Genesis names** hold a zero lock.
- **USD-target lock (built, not active).** Rule version 4 (Gullveig) would derive the lock from a USD target. It is not scheduled on any realm.

**Where the lock can go.** The lock is never released to a holder who keeps the name. It moves in exactly four ways, each applied inside block execution:
- **Burn (Helgrind).**
  - The lock is refunded to the burner.
  - The name is barred to everyone for 30 days.
  - The burning address may never take that name again.
  - The bar is also checked at the sale door, so an accomplice cannot get round it.
- **Lapse.**
  - The holder signs a relinquish record. It refunds nothing, and it suspends any validator seat on the address from that block.
  - After 30 days, a lapse-burn returns the lock to the former holder, whoever executes it, and bars the former holder from the name permanently.
- **Sale (Handsal).**
  - Seller and buyer sign identical bytes, and the verifier derives each party's address from its own signature.
  - The seller's lock is released into the sale and the buyer posts their own. The lock figure is read from the wNFT, never from the record.
  - Each party consumes its own nonce. The seller's nonce is the revocation: signing anything else kills an outstanding offer.
- **Rotation (Hamskipti).** Covered below.

**The wNFT (Idunn).**
- **One per name.** A name has exactly one wNFT, whose id is a pure function of the name.
- **Records.** The wNFT holds the lock, versioned attributes and master/slave relations. It changes through seven record kinds, each signed by the controlling wallet and ordered by a per-wNFT sequence number.
- **Public attributes** have names and values of at most 1 KiB.
- **Private slots** have random 32-byte ids. For those the chain stores only a salted commitment produced by the holder's Lethe envelope. Plaintext, ciphertext and the slot's meaning stay with the holder, so burning a private entry is a real erasure. Burning a public one is not, and cannot be made one.
- **Per-wNFT bounds:** 512 entries including tombstones, 64 public keys, 64 private slots, and 64 versions per slot.
- **Masters and slaves.**
  - A master may hold up to 1,024 live slaves. A slave carries no lock, is controlled by its master's wallet, and gains no right to spend.
  - A slave inherits its master's public attributes, either all of them or up to 64 named keys. It cannot inherit private slots, because inheritance is by name and a private slot has none.
  - In governance, slaves never vote, and revoked or zero-lock masters never vote.
- **Pseudonymity.** A name is pseudonymous at best. Values can be private, but the name, the wNFT id, the slot count and the update cadence are public.

**Keys, recovery and rotation.**
- **Recovery.** The account key is ed25519. At creation the holder may derive it from a 24-word BIP-39 phrase: PBKDF2 with 2,048 iterations, then HKDF domain-separated to this chain. No BIP-32 path or coin type is claimed, so a phrase used elsewhere gives unrelated keys. A hardware wallet can store the phrase but cannot derive the key.
- **Two kinds of rotation:**
  - **Vault rotation** re-wraps the holder's document vault and reports that chain authority did not move.
  - **Authority rotation (Hamskipti)** moves the name, wNFT, lock and balances on all seven ledgers to a new address. The retiring key and the new key sign identical bytes, and the record must carry the next index in the account's rotation history, exactly. The old address is retired permanently, so a stolen key can no longer move value through it.
- **What rotation does not carry:** space ownership, inbox keys, delegations granted by the old address, and contract storage keyed by address. The wallet says so before it signs. Rotation is refused when the address holds a validator bond or a lock on another ledger.
- **Post-quantum hybrid accounts cannot yet rotate.**

**Wallets.**
- **Four surfaces:**
  - the command-line wallet;
  - Gna, a browser wallet that signs in the tab;
  - Agena, a keystore for hybrid post-quantum identities;
  - Skirnir, the transport to a node the holder does not run.
- **No surface sends a private key off the device.**
- **Syn**, the authority boundary, asks "are you the holder", a question a role table cannot answer.
- **Admin and superadmin desks (Vor, Forseti)** hold no key material and have no method that can create a signature on a holder's behalf.
- **The browser extension** is a read-only prototype that holds no key.

**Signing in with a name (Svipdag).**
- **The gate issues the challenge** and re-renders the signed statement from its own copy, so no signed field comes from the client.
- **What it checks.** The holder's key must derive the address that holds the name in chain state at that moment.
- **Limits.** A challenge lasts five minutes, is used once, and pending challenges are capped per client and per network.
- **No token is issued.** The result is a dated recognition. Any session is the application's own, and the application must treat it as stale once the name is sold, burned or rotated.
- **Linked external wallet.** A secp256k1 wallet linked through a two-signature Symbolon attribute may sign in for a view-only session. It is off by default, and operator surfaces refuse it.
- **What the proof does not prove.** It proves possession of a key at one instant. It does not prove a person, it authorises no transaction, and it does not make a browser-held key safe.


<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-03-a-domain-life-narrow.svg"><img src="figures/fig-03-a-domain-life.svg" alt="The life of an STR.domain and where its lock goes"></picture>
<figcaption><b>Figure 9.</b> The life of an STR.domain and where its lock goes</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-03-b-svipdag-sign-in-narrow.svg"><img src="figures/fig-03-b-svipdag-sign-in.svg" alt="Sign-in with an STR.domain (Svipdag)"></picture>
<figcaption><b>Figure 10.</b> Sign-in with an STR.domain (Svipdag)</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-03-c-key-rotation-narrow.svg"><img src="figures/fig-03-c-key-rotation.svg" alt="What a key rotation moves"></picture>
<figcaption><b>Figure 11.</b> What a key rotation moves</figcaption>
</figure>


---

## 7. Cryptography

**Accounts.** An account is an ed25519 key. Its address on every SourceLess network launched so far is `zk13str_` followed by the first 160 bits of SHA-256 over the raw public key in hex, an underscore, and a 16-bit checksum, 53 characters in all. A second, 20-character format (`zk13str` plus thirteen base58 characters, 68 bits of payload and 8 of checksum) exists for chains that declare it at genesis. The format is a property of the chain, fixed once, with no mode that accepts both: an address valid on one chain is a malformed string on the other. Read endpoints refuse an address whose checksum fails, rather than answering "no funds" for an address nobody holds. A holder may keep an optional recovery phrase (Ariadne): BIP-39 words, PBKDF2 to a seed, and HKDF-SHA256 under a SourceLess-specific salt to one or more ed25519 keys. No BIP-32 path or registered coin type is claimed.

**Aegis** is the post-quantum layer. It pins ML-DSA-65 (FIPS 204: 3,309-byte signature, 1,952-byte public key, 4,032-byte secret key) and ML-KEM-768 (FIPS 203: 1,184 / 1,088 / 2,400 bytes). The sizes are measured against the library, not copied from a specification revision. Every Aegis signature carries a FIPS 204 context naming its surface. Eight labels are defined, and none is a suffix of another: attestation, peer record, GodCypher, transaction, STR.domain, governance, hostless proof and generic. A signature made for one surface fails on every other. Transactions, STR.domain records, governance records and hostless holding proofs sign under their own label today. Peer records, handshakes and timestamp signatures still sign under the generic label. Because the context is an input to the signature, moving them is a coordinated network upgrade, not a local edit.

**The hybrid identity** pairs ed25519 and ML-DSA-65, both required. It signs one composite representative after `draft-ietf-lamps-pq-composite-sigs` (`MLDSA65-Ed25519-SHA512`), so neither half can be lifted out and replayed alone. Verification is a strict AND over an exactly matched suite string, and an unknown suite is refused, never downgraded. The hybrid address is the same `zk13str` format over SHA-256 of the suite name and both public keys. A substituted lattice key therefore produces a different address, and that is what makes the post-quantum half binding rather than decorative. Malformed post-quantum material is refused on its length before any signature work is done, so a forged half costs the verifier a comparison, not a 1.4–1.7 ms lattice verification.

**Where post-quantum is enforced.** One policy object states, per surface, whether hybrid material is required, optional or forbidden, and one function enforces it.
- Peer records must be hybrid, and are refused otherwise.
- Transactions and STR.domain records may be hybrid. When they are, both halves are verified, and a domain's wallet must derive from both keys.
- Governance accepts a hybrid signature against a roll entry that commits to both keys, but still admits a classical one.
- Validator attestations are ed25519 only. The policy declares them hybrid-required, and the requirement is unmet.

The reason is size. A hybrid signature adds exactly 10,592 bytes to anything it signs, which takes a block from 789 classical transactions to 34. Making a surface required on a running chain would refuse every classical record already in its history, so it is a fork, not a setting. Post-quantum protection is therefore a property of the account that opts in, not of the chain.

**Key establishment.** Node-to-node session keys come from a hybrid KEM, ML-KEM-768 combined with X25519, so recovering a key requires breaking both. A peer offering bare ML-KEM is refused. The hybrid key pair is long-lived. Forward secrecy is not provided, and a recorded handshake remains a harvest-now-decrypt-later target until the handshake gains an ephemeral half.

**GodCypher** is a three-party envelope. The AES-256-GCM content key requires secret material from all three parties; party identifiers are authenticated data, so a ciphertext cannot be re-attributed; any two parties learn nothing. The post-quantum variant encapsulates to each party with the hybrid KEM and derives the key with HKDF over all three shared secrets and a digest of the full transcript. It runs in one place: sealing the raw evidence of GodCypher timestamps to a printer, an archive and a witness. The classical variant has no caller, and no block carries a GodCypher payload.

**GodCypher timestamps** record one earthquake as two or more of five independent observatories published it. A timestamp carries:
- the host's clock offset against national time laboratories;
- a hybrid seal over the record digest;
- Roughtime stamps that bound the digest from above;
- the Urdarbrunn countersign;
- the sealed evidence.

The countersign is a hybrid signature over the digest and a seismic beacon built from U.S. Geological Survey (USGS) earthquake data. Because the beacon hashes earthquakes that had not yet occurred, the signature cannot predate the eighth-newest earthquake in its window. That is a lower bound only, and resting it on eight events means moving it requires predicting eight earthquakes at once. A timestamp gates nothing on chain and is not a legal instrument.

**ZK13.** The chain carries ZK13 ring attestations: MLSAG-shaped linkable ring signatures over ed25519, with 2 to 128 members drawn from proved STR.domain holders. The key image is bound to a context, so a holder acts once per purpose and stays unlinkable across purposes. Every image is spent in chain state, and a block with a ring attestation that does not verify is refused. A separate Schnorr/Chaum–Pedersen ZK13 provider over RFC 3526 group 14 is a reference implementation only. Its statement is chosen by the prover, it has no anonymity set, and nothing produces or accepts its proofs on any path; a production node holds a gate that refuses it in both directions.

**Gaia** is a public entropy beacon: SHA-256 over USGS events at fixed rounding. It credits 4 bits per earthquake, the weakest measured location field, against a 32-bit floor; below the floor a window says so and is not used as a seed. Any third party can recompute a beacon offline and check it against the permanent USGS catalogue at any age. Mixed with 256 bits of local randomness, a beacon cannot be steered by whoever controls the feed, but it can be ground by whoever holds the salt. Polling is opt-in per node. No block, record or consensus rule reads a beacon, by design: a third-party fetch inside block acceptance would fork the chain on network weather.

---


<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-04-a-hybrid-identity-narrow.svg"><img src="figures/fig-04-a-hybrid-identity.svg" alt="Hybrid signature and address"></picture>
<figcaption><b>Figure 12.</b> Hybrid signature and address</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-04-b-pq-enforcement-narrow.svg"><img src="figures/fig-04-b-pq-enforcement.svg" alt="Post-quantum enforcement by surface (2026-12-12)"></picture>
<figcaption><b>Figure 13.</b> Post-quantum enforcement by surface (2026-12-12)</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-04-c-godcypher-bounds-narrow.svg"><img src="figures/fig-04-c-godcypher-bounds.svg" alt="GodCypher timestamp layers and time bounds"></picture>
<figcaption><b>Figure 14.</b> GodCypher timestamp layers and time bounds</figcaption>
</figure>


---

## 8. Execution: AresLang, ARES and the STARW VM

Contracts on SourceLess Chain are written in **AresLang**, compiled to the **ARES** bytecode container and executed by the **STARW VM**. The compiler in force is `areslang-1.3.0`; it is named by every consensus rule version from 2 onward in the **Logretta** register, so a compiler change is a scheduled rule change rather than a silent fork.

**From source to address.** A deploy record carries *source*, not bytecode. Every node parses it (syntax errors carry source positions), compiles it, and derives the contract address as the first 40 hex digits of `SHA-256("ares-contract:" ‖ name ‖ ":" ‖ bytecode ‖ ":" ‖ deployer ‖ ":" ‖ salt)`, formatted as a `zk13str_` address. The deployer signs over the bytecode, the salt, a nonce and the chain's genesis hash, so two nodes that compiled the same text differently fail the signature and refuse the block: disagreement fails closed. The address binds code and deployer, so two deployers of one source receive two instances, no name is reserved chain-wide, and editing a constant produces a different contract at a different address. The ABI is derived from the same parse as the bytecode: every non-`internal` function, the `init` constructor (described, never callable), and every event. Leaving internal functions out of the ABI is itself the access control — the call path resolves only ABI functions, and rejects mistyped arguments before an instruction runs.

**The language.** AresLang has typed state (scalars and maps), events, user-defined and `internal` functions with declared return types, recursion, an `init(...)` constructor with parameters, `require`, `emit`, loops and conditionals, and six builtins: `len`, `concat`, `balance`, `transfer`, `sha256`, `is_address`. The constructor compiles to a reserved function at table index 0 that binds its parameters, writes every declared default and then runs the author's body, so no contract is observable mid-initialisation and the deployer — authenticated before anything executes — is `caller` inside it.

**The container.** An ARES module is: magic `ARES`, a one-byte version, a 16-bit function count, and per function its name, parameter count and instruction stream. Jump targets are instruction indices, so a module decodes back to exactly the instruction stream executed and re-encodes to the same bytes. Opcode bytes are grouped by family and never reassigned. The container version moves only by addition — v2 added maps, checked subtraction, strings and the host surface; v3 added `CALL`, `SHA256` and `ISADDR` — and the compiler stamps the lowest version that can carry a module, so code that uses no newer instruction remains deployable on an older node. A module may not carry an opcode newer than its declared version, and a node refuses, by name, a version it does not implement.

**The machine.** The STARW VM has 41 opcodes. `CALL` indexes the calling module's own function table; no instruction names another contract. There are therefore no cross-contract calls and no value on a call record, and reentrancy is impossible by construction. Gas is a fixed per-opcode table whose shape follows the work behind each instruction: stack operations cost 1, a storage read 50 and a write 200, a map write 220, a call frame 100, an event 100, a balance read 400 and a value transfer 2,100. Loops pay 20 per backward jump; string concatenation and hashing pay per 32 code units; integer arithmetic pays by operand width. Execution is bounded at 1,024 stack entries, 64 call frames, 4,096-bit integers and 65,535-unit strings; a record may declare up to 10,000,000 gas and a block carries at most 60,000,000. Gas used is a pure function of the instruction stream and its operands.

**Determinism.** The VM contains no clock, no randomness, no floating point and no locale-dependent comparison. Time and height reach a contract only as the sealed block's own fields; division by zero reverts; ordering is byte order; storage is a tree whose root is a function of its leaf set. Revert is total: execution runs against a write-set, and storage and value move together only on success — the value journal settles first and storage, which cannot fail, commits after it. A `view` function is refused at compile time if it writes, and again at execution if its write-set would change storage or it attempts a transfer.

**Contract state (Sindri).** Each contract account commits its address, name, bytecode, ABI, compiler, deployer, salt and storage root into the chain state root. A contract address has no key, so the only way value leaves it is the `TRANSFER` instruction of its own bytecode, executing inside a block that every node replays. A reverted initializer creates nothing and consumes no nonce. Events are a node-local index retained at 1,024 per contract and are not part of the state root.

**Templates and tokens.** The **Daedalus** catalogue ships 19 reference contracts — fungible, fixed-supply, allowlist, wrapped, vesting and staking tokens; NFT, NFT-collection, soulbound, multi-token and vault standards; escrow, vesting, multisig, DAO treasury, payment splitter, timelock, faucet and an exchange liquidity vault. Each is compiled by the node, pinned by bytecode digest in the published conformance vectors, covered by an adversarial suite, and published with gas measured on the VM (1,144 to 4,326 gas at the most expensive entry point). The **ZK13 token standard** defines the fungible interface these implement: a required set of views including `lifetimeIssued`, `minter` and `paused`; a single `Transfer` event for every balance movement; two-step ownership; a one-way close of minting; and no allowance mechanism while no contract can call another. The **Hephaestus** library supplies the access, pause, arithmetic, text, time and value building blocks contracts are composed from, and a token wizard composes a conforming token from an issuer's answers.

**Limits.** No contract has yet been deployed on Asgard. State growth and value size are not yet priced beyond the write, event payloads are unpriced, and one binary carries one compiler. Each is documented with its measurement and is a consensus-rule decision rather than a defect to be patched in place.


<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-05-a-source-to-address-narrow.svg"><img src="figures/fig-05-a-source-to-address.svg" alt="From source to contract address"></picture>
<figcaption><b>Figure 15.</b> From source to contract address</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-05-b-ares-container-narrow.svg"><img src="figures/fig-05-b-ares-container.svg" alt="ARES container layout"></picture>
<figcaption><b>Figure 16.</b> ARES container layout</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-05-c-gas-ladder-narrow.svg"><img src="figures/fig-05-c-gas-ladder.svg" alt="Gas ladder of the STARW VM"></picture>
<figcaption><b>Figure 17.</b> Gas ladder of the STARW VM</figcaption>
</figure>


---

## 9. Hostless storage

A hostless space is content that no party hosts and that every reader can check. SourceLess splits it along a line
the chain enforces: **who may read, and what the content is**, are chain state; **the content itself** is off chain,
held by whichever nodes and keepers choose to hold it. The register that draws this line is **Styx**: every record
kind declares whether it is on chain because two nodes must agree on it, or off chain because one node needs it, and
asking about an undeclared kind is an error rather than a default.

**Oort** is the record half. A space is created, granted, revoked and rotated by records the creator signs, bound to
the chain like every other record, applied during block execution and folded into the state root once the register
is non-empty. A space is public, dedicated (named readers) or private, and may carry a price. Reading is decided by
`mayRead` against a signed, chain-bound access request whose purpose must match the method called, so a read request
cannot be replayed as a publish. A refusal carries its reason.

**Accretion** is the content half. Content is sealed in 262,144-byte chunks under a per-space key; the chunks form a
Merkle tree whose root is anchored in the space's Oort record. A reader checks the manifest against the anchored root
before requesting any chunk, and checks each chunk against that root by its Merkle path *before* decrypting it. A
holder that serves bytes therefore cannot change what the reader accepts; it can only withhold. Rotation mints a new
key, re-seals the current content at a new epoch, and re-issues keys only to the remaining readers, so a revoked
reader's old key does not open new content. A revocation is not a deletion: what a reader already fetched, they keep.

**Key delivery** (**Perihelion**). A grant on chain is an authorisation, not a key: it names a reader and carries no
secret. The space key travels in an envelope the creator seals on their own machine to the reader's hybrid KEM key
(ML-KEM-768 + X25519, AES-256-GCM) and signs with the same account signature every Oort record carries. A reader
checks that signature against the creator the chain records before trusting the key, because an attacker can also
mint a well-formed wrap. A holder keeps envelopes only for readers the chain admits and serves each only to that
reader's signed request. No record shape changed to provide this.

**Carriage and persistence.** Chunks move between nodes over Roche, the SLNN chunk protocol; a node that holds a
public space announces it, and a reader can ask who holds it. Holders persist content across restart (**Aerogel**),
and validator seats hold no content. Admission is bounded at every door by **Hill**: hostless records are capped per
node, and a node refuses a space that names an STR.domain its signer has not proved.

**Business data** (**Kuiper**, **Stardust**). A business's existing data — CSV, SQL dumps, MongoDB, Supabase or
BigchainDB exports — is read as a *source*, never as an authority. Kuiper canonicalises records so that the same
table committed under two export conventions yields one record digest; Stardust seals those records into a space and
gathers them back, reporting separately whether the content matches the anchored root and whether the records match
the table that root commits to.

**Light reading** (**Lagrange**). A reader that does not want to trust the node serving bytes replays the creator-signed
Oort records itself and takes the anchored root from that replay, refusing chunks under any other root. Its residual
limit is stated: a single light reader cannot detect a node that withholds the newest rotation and serves an older,
still-valid root.

**Sites.** A website is packed into one frozen bundle (**Corona**): a fixed magic line, a canonical index of every
file's path, length, type and SHA-256, then the bytes — at most 512 files, 4 MiB per file, 16 MiB in total. The public
gateway (**Albedo**) serves only public, free spaces whose creator domain is proved; it asks every chain fact of two
nodes and refuses on any disagreement; it verifies, decrypts and unpacks before serving; and nothing it serves can run
(a sandboxed content policy with `script-src 'none'`, scripts served as text). The STR4TUS browser carries the same
discipline into the client: its resolver turns `str://<name>` into STR.<name>, requires the name to be held and
proved, requires the chain door and the holder door to agree on genesis, holder and every space field, and checks every
chunk against the anchored root and every file against its SHA-256 before a page is shown. The SourceLess ecosystem
itself is prepared as one such site under a single SourceLess-held name, with every part a section; it is built and checked against the
gateway's own code, and not yet published.

**Operators and businesses.** **Orrery** gives an operator a report of their own node from their own machine, including
a Styx audit of blocks already held. **Frigg** presents an organisation's departments (slave domains), signing roles and
settled-only statements.

**Limits.** At the last dated reading (2026-11-16) no space existed on the live chain, so every round trip cited here
is a local multi-node measurement. The proved-domain check and record caps are node-local admission rules, not block
rules; closing them is a rule-version change. Holding content is unpaid, priced spaces cannot yet be bought into, and
holder storage is held in memory with a raised ceiling whose fit is unmeasured.


<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-06-a-styx-line-narrow.svg"><img src="figures/fig-06-a-styx-line.svg" alt="The Styx line: what is on chain and what is not"></picture>
<figcaption><b>Figure 18.</b> The Styx line: what is on chain and what is not</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-06-b-reading-hostless-site-narrow.svg"><img src="figures/fig-06-b-reading-hostless-site.svg" alt="Reading a hostless site: STR.name to verified page"></picture>
<figcaption><b>Figure 19.</b> Reading a hostless site: STR.name to verified page</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-06-c-hostless-reach-narrow.svg"><img src="figures/fig-06-c-hostless-reach.svg" alt="The hostless layer&#x27;s reach, September to December 2026"></picture>
<figcaption><b>Figure 20.</b> The hostless layer&#x27;s reach, September to December 2026</figcaption>
</figure>


---

## 10. Messaging: Occultation and STR.talk

STR.talk is end-to-end encrypted messaging between STR.domains. Its design rests on one rule: **the chain records that a conversation exists and who may read it, and never what was said.** Neither plaintext nor ciphertext enters a block. Every node stores every block for ever, so a ciphertext in a block would be held by whoever eventually breaks its cipher. That is exactly the harvest-now-decrypt-later position the post-quantum suite is meant to avoid.

**Identity.** A participant is an STR.domain, an identity that someone proved and locked STR to hold. The thread registry cannot be constructed without the chain's own domain-to-key resolver, so messaging never forms a second opinion about who holds a name. Each participant publishes a hybrid inbox key (ML-KEM-768 and X25519 combined, a 1,216-byte public key, format enforced by every node) in an `occultation-inbox` record. The command-line client keeps the 32-byte seed in an operator-supplied variable or a mode-0600 file. The browser derives it from the wallet's recovery words.

**Threads and epochs (Occultation).** A thread is opened by an `occultation-open` record naming at most 64 participants. Membership changes only through an `occultation-rekey` record. A rekey carries the complete new participant set and one wrap commitment per member, and must name exactly the next epoch. Every node refuses a post that names any epoch other than the current one, so a removed member cannot be handed further traffic under the key they still hold, even by a willing sender. Each epoch key is 32 random bytes, wrapped separately to each member's inbox key (suite `occultation-mlkem768-x25519-aes256gcm-v1`) with the thread, epoch and member bound into the authenticated data.

**Sealing.** A message is encrypted with AES-256-GCM under a key derived per message from the epoch key and a binding of suite, thread, epoch, sender and the thread head the message extends. The same binding is the AEAD's additional data. Because the head is in the key derivation, a ciphertext cannot be replayed into another position, thread, epoch or sender, and the test suite checks each of these fields separately. When a message is recorded on chain (`occultation-post`), the record holds a salted commitment to the envelope. Without the 32-byte opening, which only participants receive, nobody can link a ciphertext they hold to the record. A recipient checks the commitment before decrypting, so a relay that substitutes an envelope is caught against a commitment the sender signed.

**Delivery.** Sealed bytes travel off chain. *Talaria* couriers, run by opt-in holder nodes and never by validator seats, hold sealed parcels for their recipients. A parcel is a one-reader Occultation thread that is never recorded: a fresh key wrapped to the recipient's inbox key, and a payload padded to 4,096-byte blocks (at most 64 KiB). The courier learns the recipient, a random parcel id, arrival time, the delivering address and the padded size. It does not learn the sender, who is authenticated inside the parcel against the chain. Mailbox limits refuse new parcels when full and never evict delivered ones. *Thingvellir* room boards hold open rooms, which are signed and explicitly not encrypted, and private rooms, whose envelopes are sealed under the current epoch key and admitted only from members of that epoch. Boards and mailboxes are node-local and appear in no state root. Before sealing to a name, the browser confirms the name's inbox key and holder with a second chain node independent of the courier.

**Private spaces.** Hostless spaces use the same key machinery. A space has one content key per epoch, bound with the space id and chunk count into every chunk and into the manifest's Merkle root. A grant delivers the key through a *Perihelion* envelope, wrapped with the same hybrid KEM (optionally to the reader's STR.talk inbox key) and signed by the creator the chain records. Revocation stops future reads, and only a rotation (`oort-rotate`) makes earlier content unreadable to a revoked reader.

**What the design does not provide.** These limits are stated as limits:
- *Rekey freshness is not enforceable.* The chain verifies that a rekey occurred, not that the key is new. A re-wrap of the old key cannot be distinguished from an honest rotation, so removal holds against an honest opener, and the shipped clients are honest openers. This is an open finding.
- *No forward secrecy.* Epoch keys are wrapped to long-lived inbox keys, so compromise of a member's seed exposes that member's past epochs. A ratchet is future work.
- *Removal is not deletion.* What was already read stays read.
- *The social graph is public.* Participants are on chain in clear, and couriers additionally see timing and size.
- *Thread state is unbounded in consensus.* Occultation records carry no fee and no consensus cap, and only node-local queue limits apply.
- *The browser relies on its courier for room membership*, mitigated but not eliminated by the second-node check.

**Products.** The STR.talk app is this stack: direct messages, open rooms and private rooms, in the browser and through `strblk talk`. The STR.talk protocol is the set of versioned formats above (Occultation v1, Talaria v1, Thingvellir boards, `talk-admin-v1`), which independent clients such as STR4TUS's asgard-vault reproduce byte for byte, checked against fixtures generated by the chain's own code. Voice, video and file transfer are not part of the current protocol.


<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-07-a-what-each-party-learns-narrow.svg"><img src="figures/fig-07-a-what-each-party-learns.svg" alt="What each party learns"></picture>
<figcaption><b>Figure 21.</b> What each party learns</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-07-b-epochs-and-removal-narrow.svg"><img src="figures/fig-07-b-epochs-and-removal.svg" alt="Epochs and removal"></picture>
<figcaption><b>Figure 22.</b> Epochs and removal</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-07-c-message-key-derivation-narrow.svg"><img src="figures/fig-07-c-message-key-derivation.svg" alt="Key derivation for one message"></picture>
<figcaption><b>Figure 23.</b> Key derivation for one message</figcaption>
</figure>


---

## 11. Governance, economics and the running mainnet

**Governance is chain state.** Odin keeps one sparse Merkle tree over the parameters in force, the voting rolls and every proposal, and every node folds it at the block's own timestamp with no wall clock, so two nodes reach byte-identical state. Odin decides and never moves a balance: a decision returns an effect, and block execution performs it, so every node books the same outcome. What a decision can do is closed: ten typed actions — set a parameter, admit or remove an assembly member, burn the Feeless Pool, halt the chain, rotate bridge attestors, admit, evict or rekey a validator, and schedule a consensus rule version — plus ejection on proof of equivocation. A compromised majority can do exactly these things and nothing else.

**Which constants a vote may move is declared, not implied.** Logberg registers every chain-wide constant with a disposition. Of 220 entries, five are governed — block target, confirmation depth, voting window and the two timelocks — and none is economic. Supply caps, the post-mining ceiling, the burn interval and threshold, the collateral epoch and the per-epoch $TR ceiling are compiled in and change only by shipping a build. Timelocks are read from the action: seven days ordinarily, thirty for anything that changes governance itself.

**Two rolls answer two questions.** Einherjar is the validator roll — who may seal at a given height — changed only by typed governance actions, by ejection, or by an identity's end. The Althing is who may vote. Until the franchise activates it is the validator roll (1,313 nodes, power 66,360, decision threshold 33,844, always of total power, never of turnout, with the electorate frozen at propose time). Once 25 eligible holders exist, the franchise decides: one active master wNFT, one vote, with genesis seats, revoked or zero-lock masters, slaves and chain-assigned names excluded.

**Penalties bite on proof only.** Two signed headers from one key at one slot are evidence any holder of the genesis hash can check. Nidingr takes the seat; Fenrir burns the whole posted bond, with no beneficiary. Bonds are ordinary ledger locks posted after genesis, withdrawable after 2,650 blocks and only when no seat is held. Gefjon delegations are spending authorities bounded by amount and expiry and carry no seating weight. Ragnarok is the halt: a governance halt at a future height that may only be narrowed, and a local stop for a single node. No mechanism lifts a network halt.

**Consensus changes are versioned.** A rule version is an integer with a payload of rules some code path reads; a chain carries an append-only schedule of activations folded into its state root. A `schedule-rules` decision must lead its activation by at least 1,325 blocks after a 30-day timelock. A node that reaches a version it does not implement stops by name rather than forking. Eight versions are declared. Asgard runs version 3 from height 0, and has run nothing else; versions 4 to 6 (USD-target domain lock, bond-driven seating with committee finality, certificate-gated finality) and 8 (the signed seat roll) are built, version 7 (genesis-floor fork choice) is incomplete, and none is scheduled there. The public testnet Midgard III schedules version 8. A change that cannot be expressed as a rule — one that alters the hashed header — is a new genesis and a new chain identity. A business fork is the same construction by choice: one command builds a sovereign genesis and its validator set, and nothing on Asgard governs it.

**The economy is seven ledgers at 13 decimals.** STR is capped at 63 billion (21 billion public, 42 billion treasury). CCOS is premined at 63 million (42 million treasury, 21 million public) at a declared ratio of 1,000 STR to 1 CCOS, which no transaction converts and which states no market value. eSTR is premined whole at 50 million into the Energy STR Pool. WSTR is issued by Echo one-for-one against STR locked on this chain. $TR is capped at one billion, minted at most ten million per 28,800-block epoch, and only against collateral attested by k of n declared attestors; its supply is zero and no reserves are held. WNFT is one per STR.domain, and a domain locks 1,000 STR (5,000 for a business); the lock is never released to a holder who keeps the name (§6). ARSS, the compute fuel, has no cap: a source conflict between 5 billion and 63 billion leaves it unset rather than guessed. It is minted per sealed block by node class — Pulsar 0, Quasar 1, Supernova 10 per period. Under Asgard's schedule a genesis seat that seals is credited its class rate divided by 28,800; from the activation of version 8 only admitted seats (up to 99 Supernova, 999 Quasar and 33 team seats, admitted by a signed roll) are credited, at the class rate divided by 28 per sealed block, and genesis seats are credited nothing.

Post-mining mints STR once per contract call, up to 10% of the declared gas budget, into the Feeless Pool. Deployments mint nothing. Two of the pool's three exits are sealed because they moved supply outside block execution on unauthenticated input; the third, a burn, runs only by Althing decision at 51% of a frozen roll. The published token model's six-month burn cycle therefore does not exist as a timer, and the conflict is carried as an open owner decision.

**Asgard, chain id 1313, sealed block 1 on 2026-10-05** from a genesis file created in a custody ceremony on 2026-09-24 and pinned by hash in every build. All 1,313 seats are SourceLess-owned; the share of power outside SourceLess is zero and is published as such. Since 2026-10-11 an idle chain seals an empty heartbeat block about once a minute; on 2026-11-24, at height 45,178, 495 seats ran on SourceLess-operated hosts and all of them attested, with 275 to 309 signatures reaching each block, below the 876-signature quorum, so settlement is twelve blocks of depth and no height is irreversible. Every upgrade since launch has been a build rollout, host by host, with the rule version unchanged. The chain stays up because a seat's empty slot passes to the next seat, so the loss of a machine slows sealing rather than stopping it, and the public read services run behind a health-checked failover across more than one origin. Governance has decided nothing on Asgard, because its electorate is one party; the schedule that changes that is owed by governance.

---


<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-09-a-governance-decision-narrow.svg"><img src="figures/fig-09-a-governance-decision.svg" alt="What a governance decision can do"></picture>
<figcaption><b>Figure 24.</b> What a governance decision can do</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-09-b-seven-ledgers-narrow.svg"><img src="figures/fig-09-b-seven-ledgers.svg" alt="Seven ledgers and where supply enters and leaves"></picture>
<figcaption><b>Figure 25.</b> Seven ledgers and where supply enters and leaves</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-09-c-asgard-timeline-topology-narrow.svg"><img src="figures/fig-09-c-asgard-timeline-topology.svg" alt="Asgard timeline and topology"></picture>
<figcaption><b>Figure 26.</b> Asgard timeline and topology</figcaption>
</figure>


---

## 12. Clients, doors and the STR4TUS browser

**The boundary.** Every program that speaks to a SourceLess node from outside is a client. None of them runs inside the state transition, the block path or the mempool, and none of them counts against the node's two-package runtime dependency budget. The reason is consensus: code inside the state transition must give byte-identical results on every node for the life of the network. Each extra language there would be another toolchain whose integers, ordering and encoding must agree forever. Languages therefore live outside, and they reach the node through two public doors:

- **Iris**, a JSON-RPC 2.0 door that publishes 100 verbs (63 reads, 2 compute-priced reads and 35 writes) from a single catalogue in the node's source;
- **Heidrun**, a keyless REST door for reads only, whose catalogue is published at `/v1/openapi.json`.

**Two SDKs.** The SourceLess Team maintains two client SDKs at the same version:

- a Python package with exactly one dependency (an audited Ed25519 implementation, floor-pinned to a release with a clean advisory record);
- a JavaScript package with no dependencies, for Node and browsers.

Both sign locally. A key never leaves the caller's process, and only a finished, signed record is sent to the node. No SDK method accepts a key and asks a node to finish the work, because that method would make the node a custodian.

Both SDKs name every Iris verb. A test in each suite holds the list against the node's catalogue in both directions, so a verb the node answers but the SDK lacks fails the build, and so does a verb the SDK offers but no node answers.

Both SDKs sign locally for ten write verbs, which cover thirteen record kinds:

- transfers;
- STR.domain claims and proofs;
- key rotations;
- Gefjon delegations;
- contract calls and deploys;
- domain burns, relinquishes and lapse burns;
- WSTR wraps;
- validator bond records;
- two-party domain sales.

The remaining eight write verbs relay records that the caller has already signed. They are not built by the SDKs, because no published vector pins their bytes yet. Post-quantum hybrid signing, v2 addresses and AresLang compilation are refused by name instead of being approximated.

**The conformance contract.** Client errors that matter are silent:

- an address derived one bit differently shows its holder an empty wallet;
- a payload canonicalised differently draws "invalid signature" for a transaction that was signed correctly.

A client's own tests cannot catch either error, because they agree with the client's own bug. The contract is therefore a file, `spec/conformance-vectors.json`, generated from the code the chain runs. It covers:

- address and seed derivation, BIP-39 and the HKDF path;
- canonical JSON;
- transaction and message signatures;
- Merkle proofs;
- eighteen signed record payloads that are not transfers;
- hostless reads;
- the compiled contract containers.

A bigint is written `{"$big":"…"}`, so a bigint and a number are distinct in the bytes that are signed. The chain's own test suite re-derives every section from live code on every run, so a derivation that moves fails in the chain's repository before it reaches an integrator.

On 2026-12-13, both SDKs passed 186 of 186 vector checks. The two clients produced 212 values that were byte-identical between them. The full suites passed 363 tests (Python) and 394 tests (JavaScript), with none skipped. The repository's `ci` command runs all three gates.

**Pinning the chain.** A client that signs against a node also takes that node's chain binding and nonce. Pointed at the wrong network, it would sign valid authorizations for that network. Both SDKs accept an expected genesis hash. When it is given, the SDK refuses a node with any other genesis before it signs anything. A node's refusal reaches the caller as an error that carries the node's own code and message.

**STR4TUS.** STR4TUS is the SourceLess browser for the Asgard mainnet (chain id 1313). It is built on a separate client, `asgard-client`, which pins the genesis by default. The client sends no read to a door until that door has answered `genesis` with the pinned hash, the expected chain id and matching chain bindings. Each door is pinned separately, and one mismatch permanently disables the client for that door. STR4TUS holds no wallet key. Signing, sign-in answers and site publishing happen in the Asgard wallet, which opens in its own window and is never framed.

The desktop browser is an Electron application:

- every tab is sandboxed with context isolation;
- permissions are denied by default;
- a privileged `str://` scheme maps `str://<name>/<path>` to the hostless site of STR.<name>.

Resolution goes through the chain only:

1. The name must be held and proved.
2. The site's space is read, and its manifest and chunks are fetched from a holder.
3. Every chunk is checked against the root the door reports before it is used.
4. The bundle is decrypted with the public-space key, and every file's SHA-256 is checked.

The pages are served inert: script is disabled by content-security policy, JavaScript is delivered as text, and any type the bundle table does not list is refused. A companion web application offers the same reads over https. A server-side gate implements sign-in with STR.domain. Its challenge is single-use, bound to the chain and the origin, and valid for at most 300 seconds. It is answered with an Ed25519 signature from the wallet and checked against the name's on-chain holder.

A second edition of the desktop adds SLNN, the chain's own encrypted transport: a hybrid ML-KEM-768 + X25519 handshake, Ed25519 + ML-DSA-65 identities and AES-256-GCM frames. Every 30 seconds this edition compares the block hash it read over SLNN with the hash read over https for the same height. Its local history is stored in the chain's own Accretion private-space format, under a key the operating system holds.

**Limits stated.** A STR4TUS page is "checked against the root the door reports", not proved against block headers. Asgard publishes no seat keys a client could pin, so the SLNN link hides traffic but does not authenticate the seat, and the browser shows it in a warning tone. Eighteen read-only ecosystem applications and eighteen hostless sites, to be published under one SourceLess-held name, have been built and run against the live read API in one browser engine. None of them is yet registered or hosted.

---


<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-08-a-client-boundary-narrow.svg"><img src="figures/fig-08-a-client-boundary.svg" alt="The client boundary and the two doors"></picture>
<figcaption><b>Figure 27.</b> The client boundary and the two doors</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-08-b-resolving-str-address-narrow.svg"><img src="figures/fig-08-b-resolving-str-address.svg" alt="Resolving str://name/path in STR4TUS"></picture>
<figcaption><b>Figure 28.</b> Resolving str://name/path in STR4TUS</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-08-c-conformance-contract-narrow.svg"><img src="figures/fig-08-c-conformance-contract.svg" alt="How the contract keeps clients honest"></picture>
<figcaption><b>Figure 29.</b> How the contract keeps clients honest</figcaption>
</figure>


---

## 13. IgniteHeX, HEX and the CCoin boundary

**Scope.** SourceLess runs three financial products next to the chain:
- **IgniteHeX**, an exchange and wallet application;
- **CCoin Finance**, for settlement and liquidity;
- **CCoin Bank**, a separately operated financial-services product.

Asgard does not absorb them as they are. It draws one boundary: **HEX = IgniteHeX functions minus banking.** HEX
is the Hybrid EXchange served by the node itself. It handles STR.domain sales, token creation and the display of exchange
liquidity. Anything that holds fiat, bank accounts, cards or fiat ramps, KYC tied to banking, loans or interest
stays with the bank and off the chain. The boundary is a published rule, so a function arriving from IgniteHeX
is sorted before it is built, not after.

**Identity without accounts.** Asgard keeps no user database.
- **The holder is the key, and the name is the identity.** A holder is a key generated in the browser, plus an
  STR.domain that the chain records as held by that key.
- **Sign-in (Svipdag, served by the Thrymgjoll door) asks the chain, not a roster.** The gate issues a one-time
  challenge bound to the surface, the origin, the chain and a nonce. It then renders, from its own copy, the
  plain-text statement the holder approves in the wallet, so the bytes signed are the sentence read. The gate
  reads the name's current holder from chain state and accepts the answer only if that key signed.
- **Nothing is issued on success.** The result is a recognition of one moment, not a bearer token. Any session
  is owned by the application that builds it.
- **The proof is deliberately narrow.** It does not prove a person, authorise any transaction, survive a sale or
  key rotation of the name, or grant any operator role.
- **External wallets are view-only.** An external wallet linked to the name on chain may answer instead, but only
  for a view-only session that no operator surface accepts.
- **Off-chain name sales are checked, and silence is not "free".** Before offering a name, HEX asks the
  str.domains shop whether it was already sold off chain. Only the shop's explicit "available" counts as free.

**Settlement.** Value reaches Asgard in two ways.
- **Through a cross-chain relay.** The relay reads qualifying events from contracts on external networks and
  acts only on logs that several independent endpoints agree on, at finalized depth. It transfers STR from a
  dedicated wallet, and each transfer is bound to one nonce and to a memo derived from the originating event.
  The signed transfer is journalled before it is sent and followed until it is deep enough. The relay keeps
  an index of its wallet's entire memo history: an event that any transfer has already answered is never
  answered again, and any sign of a second signer stops all transfers.
- **Through direct payment and proof.** The payer submits the transaction hash. The hash is recorded once per
  chain, and an unsigned submission records facts for review rather than moving anything.

On Asgard, every surface shows a payment's progress on the same four rungs: seen, included, 12 blocks deep, and
safe for value at 600 blocks. None of them is called final until blocks carry a signature quorum.

**Ledgers.** CCOS, the financial token, exists only as its genesis premine. Its declared ratio to STR, 1,000 to 1, is a token-model figure and not a price, and
no transaction converts between the two ledgers. STR_USD ($TR) can be minted only by the Stable STR Pool, 1:1 against
attested collateral, signed by k of n declared attestors, and its invariant is that supply equals collateral.
Today every attestor key is held by SourceLess under the custody described in §15, so the threshold is not yet
independent attestation. Its supply is zero.

On chain, "staking" means a validator's bond (Fenrir): a ledger lock posted after genesis and burned on proof of
equivocation. The coverage of bonds is reported, never assumed. Pooled deposits that pay a stated yield are not
a HEX function.

**Gated access.** Some HEX functions run behind an access gate with rate-limited, revocable sessions, and
their arithmetic uses integers only.

Orders are versioned by the terms they were signed under, and their arithmetic uses integers only. An amount
owed in STR_USD is recorded as an obligation and released only once its pool backing exists.

**Moving members across.** IgniteHeX members move by claims, not by import.
- A member makes a new key in their own browser. No key, recovery phrase or secret crosses over.
- The owner signs a Merkle root over a list built from signed registrations and an explicit policy. Each
  exclusion gives its reason.
- Members redeem against that root through ordinary transfers. Consensus and genesis are unchanged.

**Not yet.**
- CCoin Finance and CCoin Bank have no code path into Asgard.
- IgniteHeX figures are not yet reconciled with chain state.
- Relay administration and its operating limits are tracked as open items in the repository.


<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-12-a-hex-boundary-narrow.svg"><img src="figures/fig-12-a-hex-boundary.svg" alt="The HEX boundary"></picture>
<figcaption><b>Figure 30.</b> The HEX boundary</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-12-b-sign-in-narrow.svg"><img src="figures/fig-12-b-sign-in.svg" alt="Sign in with an STR.domain"></picture>
<figcaption><b>Figure 31.</b> Sign in with an STR.domain</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-12-c-event-to-settlement-narrow.svg"><img src="figures/fig-12-c-event-to-settlement.svg" alt="From external event to settlement"></picture>
<figcaption><b>Figure 32.</b> From external event to settlement</figcaption>
</figure>


---

## 14. The SourceLess ecosystem

The SourceLess ecosystem is a family of products that use Asgard for one or more of four things:
**identity** (STR.Domains), **settlement** (the token ledgers), **storage and state** (contracts and
hostless spaces) and the **network** (SLNN and the validator seats). This chapter describes each product
by the role it plays and by how far that link is built today. Where a product's own site makes a claim
that this paper cannot check against the code or the chain, it says so.


<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-13-a-ecosystem-map-narrow.svg"><img src="figures/fig-13-a-ecosystem-map.svg" alt="The SourceLess ecosystem around the Asgard core"></picture>
<figcaption><b>Figure 33.</b> The SourceLess ecosystem around the Asgard core</figcaption>
</figure>


### Identity and commerce

**STR.Domains** is the naming and identity layer. Each name mints one token on the WNFT ledger and serves
as a payment address, a sign-in and a carrier for credentials. The explorer showed **655** wNFTs on the WNFT
ledger on 13 December 2026, one per named account, including names the chain assigned to first-time
spenders *(recorded live)*. The marketplace trades names through Handsal
(§6). **The SourceLess Wallet** (wallet.sourceless.net, with mobile apps) is the ecosystem's non-custodial
wallet. It is a separate product from the chain-side wallet surfaces of §6, and this paper does not check
its claims against the code.

### Communication and access

**STR.talk** (app and protocol) is end-to-end encrypted messaging between STR.Domains, built on the
Occultation records of §10. Text messaging between names is built; voice, video and file transfer are
not part of the protocol described in this paper. **STR4TUS** is the SourceLess browser for desktop and
web: genesis-pinned, keyless, opening hostless sites at `str://` (§12). It is published as an alpha.
**SLNN Mesh** is the planned extension of SLNN over radio and local links. Today it is a product page and
a read-only status view over the TCP network of §4: the mesh transport is not built, and the published mesh
figures come from a simulated R&D pilot.

### Infrastructure and nodes

**STRXplorer** is a read-only explorer that runs its own Asgard node and shows every ledger, the
validator seats, peers and blocks. It is the reference for the live figures in this paper.
**SourceLessNet Nodes** is the portal for node and seat operators. **SourceLess OS** is an alpha operating
system with STR.Domain sign-in at system level. **The SourceLess Foundation**, **Tech Docs** and the
**Announcements** hub publish information and connect to the protocol only through what they describe.

### Applications

**AresLang** is the contract language of §8; its compiler, `areslang-1.3.0`, is part of the consensus
rules. **ARES AI** is the SourceLess application platform; ARSS, the compute token paid to block
sealers, is the ledger it is associated with. **AresMed** (health records) and **SourceLess Motorsport**
(the SL-MS1 diagnostic device, which seals vehicle records) use Asgard to anchor records. These three are
in beta or testing, and their chain integrations are not yet visible on the explorer.

### Finance

**IgniteHeX** and the node-served **HEX** exchange are described in §13. **CCoin Finance** and
**CCoin Bank** are separately operated fiat-facing services, described here only at their boundary with the
chain. Both stay off chain by design: HEX takes IgniteHeX's functions *minus banking*, so fiat, cards,
bank accounts and KYC tied to banking never enter a block. The **$TR (STR_USD)** ledger, designed for a
collateral-backed dollar unit, exists on Asgard with zero supply and no collateral.

### How the links stand

| Product | Asgard link | State on 13 Dec 2026 |
|---|---|---|
| STR.Domains | Identity | Live: 655 wNFTs on chain |
| SourceLess Wallet | Settlement, identity | Live (per product site; not checked here) |
| STR.talk | Identity, messaging records | Live for text between names |
| STR4TUS | Identity, hostless, network | Alpha |
| STRXplorer | Reads all four | Live |
| SLNN Mesh | Network, storage | R&D pilot; transport not built |
| SourceLess OS | Identity | Alpha |
| AresLang | Contracts | Compiler in consensus; no contract yet deployed on Asgard |
| ARES AI, AresMed, Motorsport | Settlement, records | Beta / testing; not yet visible on chain |
| HEX / IgniteHeX | Settlement, identity sign-in | Built in the node; go-live gates not yet passed |
| CCoin Finance, CCoin Bank | Off chain by design | On-ramp; no chain code path |

Figures published elsewhere, such as a banner block height, throughput or finality time, are not used here.
**This paper uses only figures that can be checked against the chain or reproduced from the code**, and each
one is dated.

---

## 15. Security model and assurance

**Assumptions.** SourceLess Chain assumes that SHA-256 is collision resistant; that ed25519 is unbroken, except on surfaces that carry a hybrid signature, where it assumes ed25519 *or* ML-DSA-65 is unbroken; and that ML-KEM-768 *or* X25519 is unbroken, for node-to-node sessions. It assumes no bridge, oracle or external network is honest. Settlement is at a depth of 12 blocks, and quorum does not gate it. As a result, the binding assumption is about seat keys, not a Byzantine third: an internal audit on 12 November 2026 reproduced a private branch, built from about 50 seat keys, that outranks the live idle chain under fork choice and reverses blocks already reported settled. Committing attestations to chain state (§18) is the fix.

**Trust boundaries are code, not prose.** Twenty-eight boundaries are declared in `src/ops/trust-boundaries.ts`. Each row states what crosses, who is trusted and for what, what an adversary controls, the defending function, the tests that build hostile input and assert a refusal, who wrote those attacks, and what remains unattacked. A gate fails the build if a cited test is missing. As of 2026-12-12, 15 boundaries were attacked by someone other than the defence's author, 13 only by that author, 8 are reached by the fuzzer, and 26 carry a stated gap. A companion register, `src/ops/control-register.ts`, declares each security control live, dormant or removed and is read back against a scan of the source, so a control that is built but never called, or wired without being recorded, turns the build red. Seventeen security claims are re-checked against the compiled tree on every CI run: fourteen by a predicate that calls the code, three printed by name as unverifiable.

**Keys at rest.** A node's keys are sealed by Fafnir: scrypt at N=2^17, r=8, p=1, with parameters stored and authenticated as associated data; AES-256-GCM; owner-only file mode; atomic writes under a cross-process lock. A plaintext keystore is refused whenever a passphrase is configured. The passphrase is read first from a protected file or a service-manager credential and only then from the environment, which is removed after reading. Horkos refuses to start any production node that claims a validator seat while either its seat or identity key is in the clear, and raises that refusal before the node opens a store, binds a port or dials a peer. A seal journal records each header before its signature exists and refuses a second header for a sealed slot; a per-machine lock refuses a second process holding the same seat key. One residue is deliberate: a production node that claims no seat may still run with its own self-minted identity key unsealed, and is warned on three channels.

**Custody.** Every mainnet key is derived from one 32-byte master seed, generated on an airgapped machine from the kernel CSPRNG mixed with physical dice entropy. That seed is the single root of every validator, treasury and attestor key. Keys are derived per custody slot with HMAC-SHA256, so a holder of one derived key learns nothing about the seed or any other key. The seed exists only as threshold shares under Shamir secret sharing; share commitments let a reconstruction be checked before anything is separated, and shares can be refreshed and re-split without changing the seed. Seat keys reach their hosts sealed to one machine with hybrid ML-KEM-768 + X25519, and a node that cannot prove it holds its seat key refuses to start. The treasury key signs only bounded operational grants, and the bridge attestor set can be rotated by governance. There is no escrow, by design, and no hardware security module, which is a gap. The production ceremony has not been independently audited.

**Audit record.** Internal audits run against a passing suite, because a defect that matters is one a green suite cannot see. Every fix carries a regression test that fails before it and passes after, and red-team tests are inverted rather than deleted. The record covers two full rounds on 2026-08-30, which found producer authorisation unenforced, a forged ledger accepted on restore, validator set and parameters outside chain identity, and remote denial of service; three independent red-team passes, which found eight defects, each verified by mutation; about 550,000 structure-aware fuzz cases over 25 decoders, which found eight defects, all fixed; a 2026-09-24 audit, which confirmed that 14 of 14 gates fire under a targeted break and extended citation checking from 31% to all references; and a 2026-10-07 audit of every public surface as a stranger reaches it. Later reviews pin each finding as a failing test before fixing it. Findings that are not yet fixed are tracked as open in the repository and disclosed to node operators; one that concerns every reader is epoch-key freshness in private spaces, which only an honest opener provides.

**Formal methods.** Six Quint models cover fork choice, the reorganisation bound, rule-version-6 finality, certify-as-work, the Eiðr vote redesign and a wallet-sortition design. Fork-choice safety is proved over its whole bounded domain, and the reorg bound and certify-as-work termination are proved to fixed depths with Apalache. The rest is seeded simulation, which is evidence rather than proof. The models found four defects in the version-6 signing rule. One was fixed in code. The other three shaped the Eiðr redesign, which was modelled before it was written and is not yet scheduled.

**What is not established.** No third-party audit has been performed or commissioned. Two of nine release gates are not met, and the chain launched over them by owner decision. Every repository measurement is from a single host. A green boundary register shows that it is consistent with the code, not that its attacks are good ones.


<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-11-a-trust-boundaries-narrow.svg"><img src="figures/fig-11-a-trust-boundaries.svg" alt="Trust boundaries and the two registers"></picture>
<figcaption><b>Figure 34.</b> Trust boundaries and the two registers</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-11-b-key-custody-narrow.svg"><img src="figures/fig-11-b-key-custody.svg" alt="Key custody chain"></picture>
<figcaption><b>Figure 35.</b> Key custody chain</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-11-c-assurance-ladder-narrow.svg"><img src="figures/fig-11-c-assurance-ladder.svg" alt="Assurance ladder"></picture>
<figcaption><b>Figure 36.</b> Assurance ladder</figcaption>
</figure>


---

## 16. Results, comparison and what is new

**How to read the figures.** The three kinds of figure are defined at the head of this paper; Appendix A
lists the command or source for each headline figure.

**Size and test coverage.** At the tree of 12 December 2026 the node is 433,890 lines of TypeScript in
938 files across 28 modules, with a further runtime, consensus, contract and SDK tree outside `src/`.
Two direct runtime dependencies are allowed and a CI gate holds the budget. The suite declares 20,082
tests in 1,231 files; its last full run, on 11 December 2026 on Linux arm64, passed 19,406 of 19,840
executed tests, with three failures traced to the test host and a document check. The module table is
generated from the tree and CI fails when it drifts, so these counts need no date of their own; the
run does.

**Single-node performance.** On one Windows host (Intel Core i9-14900KF, Node 22.14.0, 21 September
2026) a node seals 256 transactions at 4,862 tx/s, accepts 512-transaction blocks as a follower at
24,284 tx/s and replays the chain at 0.23 ms per block at height 200; signature verification is 82% of
the cost of accepting a block. A separate run on an Apple Silicon host (Node 22.22.3, 12 September 2026) was about 1.9× faster, which is a property of the host. These
are properties of one process on one machine with no propagation. **No multi-node throughput figure
exists for this chain and none is offered.**

**Consensus under real processes.** Thirteen and twenty-one OS processes over real TCP on one machine
sealed one block per 3.0 s slot, every seat producing in turn, with zero equivocation alarms and every
block attested by the full seated set. The full 1,313-seat roll is a published negative result: through
the real rate limiter the 876-of-1,313 quorum reached 143, 792, 789 and 816 in four consecutive slots
and never formed, because each link needs 219 attestation frames per slot against 192 refilled. On
Asgard the best block ever observed carried 751–772 attestations (heights 29 and 31, 7 October 2026). Finality on Asgard is therefore
depth-based: twelve confirmations took a median of 1,077 s (about 18 minutes) on 15 November 2026, over
a window whose mean block gap was 86.2 s. On 24 November the median gap was 63.3 s. A replay of every
Asgard block from 0 to 54,431 on two builds produced identical state roots and header commitments at
every height (2 December 2026).

**Position among established chains.** On finality this design is behind BFT-family chains that finalise
in one step and of the same probabilistic kind as the large proof-of-work chains.
On post-quantum readiness it is neither first nor alone: other public chains already
offer post-quantum account key types. What differs here is
construction: a hybrid identity is a composite of ML-DSA-65 and ed25519 whose address commits to both
public keys and whose verification requires both, and node links derive session keys from a hybrid
ML-KEM-768 + X25519 combiner. The long-lived attestation and governance keys still sign with ed25519,
and the transport has no forward secrecy. On identity, every large chain lets an account transact
without a name; here a proved STR.domain, backed by a 1,000 STR lock, is the entry requirement in
place of a per-transaction fee. On footprint, a Pulsar node's accounted retention is held within a
700 KiB budget by structural caps, but it holds no chain and verifies by fold, not replay. On privacy
there is no shielded transfer. On operational maturity this chain is behind every comparator: one
organisation runs every seat on its own hosts, there has been no external audit, and its public history
began on 5 October 2026.

**What is new, and what proves it.** Each mechanism is described by what differs from prior art, not as
a first. *Hybrid identity bound at the address* (Aegis) — proven by the hybrid-identity and
`pq-hardening` suites. *Identity as the anti-spam price* with two-party sale over identical bytes
(Handsal) and a state-rooted burn bar (Helgrind) — `domain-*`, `wnft-transfer`. *A per-record-kind
on/off-chain allow-list* (Styx) — 56 tests plus the fuzzer. *A hostless content plane whose access
records are chain state and whose content is checked chunk by chunk against an anchored root before decryption* (Oort/Accretion) — independent red-team suites. *A chain-wide
constant register* (Logberg, 220 entries, five governed, none economic) in which an undeclared constant
does not compile. *Registers that make "is this attacked" and "is this reached" fail the build*
(trust-boundary and control registers). *A fuzzer whose findings register invalidates itself* (Momus).
*A deterministic VM with no clock, randomness or float reachable* (STARW, 41 opcodes, no cross-contract
call, so no reentrancy). *A protocol-level coordinated halt* (Ragnarok), never exercised. Two components
are deliberately partial: ZK13's ring attestation is verified on chain but moves no value and binds no circuit, and GodCypher is
live on one evidence-sealing path only.

**What remains to prove.** Multi-host, multi-operator operation under adversarial conditions; a
header that commits attestations so a quorum can decide finality; a light client that follows the chain;
post-quantum signatures on the long-lived keys; and an external audit.


<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-10-a-architecture-narrow.svg"><img src="figures/fig-10-a-architecture.svg" alt="SourceLess Chain: system architecture as built"></picture>
<figcaption><b>Figure 37.</b> SourceLess Chain: system architecture as built</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-10-b-quorum-narrow.svg"><img src="figures/fig-10-b-quorum.svg" alt="The quorum that does not form"></picture>
<figcaption><b>Figure 38.</b> The quorum that does not form</figcaption>
</figure>

<figure>
<picture><source media="(max-width: 520px)" srcset="figures/fig-10-c-measured-unmeasured-narrow.svg"><img src="figures/fig-10-c-measured-unmeasured.svg" alt="Measured versus unmeasured"></picture>
<figcaption><b>Figure 39.</b> Measured versus unmeasured</figcaption>
</figure>


---

## 17. What is not yet proven

The chapters above state their own limits. This chapter gathers the ones that matter most to anyone
deciding whether to build on, transact on or operate Asgard.

**Consensus and finality**
- **Settlement is by depth, not by quorum.** The 876-of-1,313 quorum has never been reached on Asgard, and
  the attestation set is not yet committed in the block, so a block with no attestations is valid. The
  irreversible line, which would refuse a reorganisation below it, has never risen.
- **About 50 seat keys can reverse settled blocks.** An idle chain fills about one slot in 21 to 27, so a
  private branch from roughly 50 seat keys fills more and wins fork choice (internal audit, 12 November
  2026). Until quorum gates settlement, depth is not a safety bound against whoever holds that many keys.
- **The roll is near a byte ceiling.** Attestation bytes alone reach the 400,000-byte block limit at
  roughly 1,361 to 1,384 seats. Aggregate signatures are the planned answer and are not built.
- **Asgard runs consensus rule version 3 from genesis.** Versions 4 to 6 and 8 are built and dormant,
  version 7 is incomplete; none is scheduled on Asgard. Version 6 was redesigned after formal models found conflicting certificates and
  has not had an external review.
- **Urd is a hash fold, not a validity proof.** A light node trusts the fold; it does not verify the chain
  from its tip.

**Operations and decentralisation**
- **One organisation operates every seat**, on its own hosts. On 24 November 2026, 495 of the 1,313 seats
  were running *(recorded live)*. There is no multi-operator or adversarial multi-host measurement.
- **No external audit has been commissioned.** Two of nine release gates are not met (§15). The launch
  went ahead over them by owner decision.
- **There is no network throughput figure.** Single-node benchmarks exist and are dated; no figure for
  the network as a whole exists, and none should be quoted.

**Cryptography and keys**
- **Long-lived keys are classical.** Validator attestations and governance keys sign with ed25519; the
  post-quantum hybrid covers peer records (required) and transactions, names and governance (optional).
  Post-quantum accounts cannot yet rotate a key.
- **No forward secrecy** between chain nodes on SLNN, or in STR.talk: a stolen long-lived key exposes past sessions.
- **ZK13's Schnorr provider is a reference implementation**, and no block carries a proof from it. ZK13
  ring attestations are verified in blocks but move no balance, and there is no circuit or shielded
  transfer. GodCypher seals evidence on one path only. No consensus rule reads Gaia entropy.
- **No hardware security module** holds a validator key.

**Applications**
- **No contract has been deployed on Asgard**, and there are no cross-contract calls. State growth and
  event payloads are not yet priced.
- **No hostless space was found on the live chain** at the last dated reading. The ecosystem site is built
  and not yet published.
- **Messaging state is unbounded and free**, and the social graph (who talks to whom) is public.
- **STR4TUS checks hostless content against the root a door reports**, not against a block header.
- **HEX's go-live gates have not passed**, and its figures are not yet reconciled with chain state.
  CCoin Finance and CCoin Bank have no code path into Asgard.

---

## 18. Roadmap

The roadmap is the list of limits in §17, turned into work. Each item ships **dormant** behind a
consensus rule version where it affects consensus, and is activated on Asgard only by a governance
decision with a stated height.


**Finality you can prove**
1. Commit the attestation set into chain state, so a quorum can decide finality and a block short of it
   is refused.
2. Aggregate attestation signatures with proof of possession, lifting the byte ceiling on the roll.
3. Hybrid post-quantum attestations for validators, behind an activation height.
4. The first real rule activation on Asgard, with old builds stopping cleanly at the activation instead of
   forking. Because a schedule only ascends, activating version 8 first would rule out versions 4 to 7 on
   Asgard, so quorum finality (items 1–3) would then ship as a version above 8.

**Security of every link**
5. Forward secrecy on SLNN (handshake 4.0.0) and in-session rekey; a forward-secret ratchet for STR.talk.
6. Post-quantum key rotation for STR.Domains.
7. Formal models run in CI, and an external review of the finality design.
8. An independent attack on every trust boundary that only its author has attacked so far.

**A complete application platform**
9. Priced state growth for contracts, events and messaging.
10. The first dated contract deployments and the first published hostless site, the SourceLess ecosystem site, on
    Asgard.
11. Cross-contract calls with token allowances.
12. STR4TUS proving hostless roots against block headers, with the current SDK pinned in every client.

**Measured in public**
13. The inclusion probe run on Asgard and the single-node benchmark re-run on the current tree.
14. A multi-host, multi-operator harness with real latency and clock skew.
15. Dated live counters on the explorer for names, sales, rotations, messages and spaces.

---

## Appendix A. Reproducing the figures

Figures were produced from the SourceLess Chain repository at commit `57a2b264` unless a figure names another.
The repository is proprietary: cloning, building or running it requires the prior written consent of
Alexandru Marius Stratulat (alex@sourceless.net). The commands below let an authorised reviewer reproduce
each figure.

| Figure | Command or source | Kind |
|---|---|---|
| Code size, modules, files | `docs/SYSTEM_MAP.md` §2 (generated; CI fails on drift) | measured |
| Declared tests and last full run | `docs/SYSTEM_MAP.md` §3 | measured, 2026-12-11, on the tree named there |
| JSON-RPC methods (100) | `docs/JSON_RPC.md`, generated from `IRIS_METHODS`; `npm run rpc:doc:check` | measured |
| SDK conformance (186 vectors, 212 shared values) | `npm run sdk:js`, `npm run sdk:python`, `npm run sdk:conformance` | measured, 2026-12-13 |
| Contract templates (19 of 19 digests) | `npx vitest run tests/integration/template-catalogue.integration.test.ts` | measured, 2026-12-13 |
| Single-node throughput | `npm run bench`; `holocron/RESULTS.md` §6 | measured, 2026-09-21 |
| Asgard replay, heights 0–54,431, two builds | `docs/results/BRIAREUS_BENCH_2026-12.md` | measured, 2026-12-02 |
| 12-confirmation settlement (median 1,077 s) | `holocron/COMPARISON.md` §1; `scripts/ginnungagap.mjs` | recorded live, 2026-11-15 |
| Block gaps | `docs/RUNBOOK_HEARTBEAT.md`; `docs/SYSTEM_MAP.md` §5 | recorded live |
| Attestations per block | `holocron/RESULTS.md` §5 | recorded live |
| 1,313-seat quorum negative result | `node scripts/attest-measure.mjs` | measured |
| Logberg entries (220) | `disposition:` values in `src/core/logberg.ts` | measured |
| Formal models | `npm run formal:check` (`spec/formal/*.qnt`) | measured |
| Trust boundaries and controls | `npm run boundaries`, `npm run security:claims` | measured |
| Height, seats, quorum, names | the public explorer, read-only RPC `getStatus` / `seating` | recorded live, dated in text |

## Appendix B. Names used in this paper

SourceLess components carry house names, most from Norse myth, so that each can be cited exactly. The
ones used most often:

| Name | What it is |
|---|---|
| Asgard | The SourceLess mainnet, chain id 1313 |
| SLNN, Rune, Bifrost, Ratatoskr, Praeco | Network, framing, handshake, gossip, discovery |
| Gladsheim, Tyr, PoE, Valkyrie | Seating, leader per slot, proof of execution, attestations |
| Skuld, Norn, Urd | Reorganisation, fork choice, hash-fold checkpoints |
| Yggdrasil, Charon, Glasir, Mimir | Ledger write path, mempool, state tree, snapshots |
| Idunn, Handsal, Helgrind | Identity commitments, two-party name sale, burn |
| Aegis, GodCypher, ZK13, Gaia | Post-quantum suite and hybrid identity, timestamps, ring proofs, entropy |
| AresLang, ARES, STARW, Sindri, Daedalus | Contract language, bytecode container, VM, contract state, templates |
| Oort, Accretion, Styx | Hostless access, encrypted chunks, on/off-chain boundary |
| Occultation | STR.talk messaging records |
| Odin, Logberg, Logretta, Fenrir, Ragnarok | Governance, constant register, rule versions, bonds, coordinated halt |

---

© 2026 [Alexandru Marius Stratulat](https://alexandrustratulat.io/) and the [SourceLess Team](https://sourceless.net).
All rights reserved. SourceLess™, SourceLess Asgard™, STR4TUS™, STR.Domains™, STR.talk™, STRXplorer™, SourceLess
OS™, IgniteHeX™, AresLang™, ARES AI™, AresMed™ and GodCypher™ are trademarks of Alexandru Marius Stratulat and the
SourceLess Team, claimed through use and not registered. Other product, company and network names are the property
of their respective owners, are used only to identify those products, and imply no affiliation or endorsement.
This paper describes technology. It is not an offer or solicitation to buy or sell securities, tokens or any other
asset; it is not financial, legal or tax advice and not an invitation to invest; and nothing in it is a promise of
value, return or future performance. Contact: alex@sourceless.net.
