<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# SourceLess Chain — Full Architecture

Date: 2026-08-30, status line re-measured 2026-09-24
Status: 5,978 tests across 326 files on Windows/Node 22.14.0, 2026-10-07 — every test passing in that run — the downloads-suite test that failed under full-suite parallelism on this host in an earlier run did NOT recur, which leaves it undiagnosed rather than fixed — and on aarch64 <!-- suite-figure: historical -->
(`spark-d606`, Ubuntu 24.04/Node 22.23.2) on 2026-09-24; the container has not been re-run since
3,844. Build and typecheck clean; soak green, scenario green, all six end-to-end scenarios green
on both platforms; `verify-ecosystem` 51/51 on each host. The prose below is the architecture as of
its own date; only this line is current.
SYSTEM_MAP.md is the live map.
Naming: every internal component follows [NAMING.md](NAMING.md).
Diagrams: ARCHITECTURE_SCHEMATICS.md draws the state root, the
identity model, the block plane, the holder/chain split, the entry lifecycle and the layers.
Identity in depth: [WNFT_IDENTITY.md](WNFT_IDENTITY.md).

---

## 1. The system in one picture

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ IgniteHeX — operations surface                                               │
│   Themis (roles) · Argus (audit journal) · Huginn (telemetry)                │
│   client · operator · auditor · governance                                   │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │ every action role-checked and audited
┌───────────────────────────────▼──────────────────────────────────────────────┐
│ JsonRpcSurface — chain API                                                   │
│   ChainRegistry · TokenRegistry · ParameterRegistry (single authority)       │
└──────┬──────────────────────────────────────────┬────────────────────────────┘
       │                                          │
┌──────▼───────────────────────┐   ┌──────────────▼───────────────────────────┐
│ Ghost Ledger  (fast path)    │   │ BlockchainCore  (settlement path)        │
│  admit → preconfirm → settle │   │  Charon mempool → block → Urd fold       │
│  projected state, sub-ms     │──▶│  Yggdrasil ledger: the ONLY value path   │
│  commitments, not amounts    │   │  Sindri contracts · Odin governance      │
│  never final until settled   │   │  Idunn identity · validateChain() replay │
└──────────────────────────────┘   └──────┬───────────────────────────────────┘
                                          │
       ┌──────────────────────────────────┼───────────────────────────────┐
       │                                  │                               │
┌──────▼────────────────┐   ┌─────────────▼──────────┐   ┌────────────────▼───┐
│ Consensus             │   │ Runtime                │   │ Cryptography       │
│  PoE proofs           │   │  AresLang compiler     │   │ ed25519 + zk13str_ │
│  Valkyrie attestation │   │  ARES bytecode         │   │  Aegis: ML-DSA,    │
│  Valhalla / Einherjar │   │  STARW VM (gas,        │   │   ML-KEM, Gemini   │
│  Urd recursive proof  │   │   reverts, events)     │   │  GodCypher (2 mode)│
│  Heimdall light client│   │  Contract executor     │   │  ZK13 Schnorr NIZK │
│  Norn fork choice     │   │                        │   │  Gaia beacon       │
└───────────────────────┘   └────────────────────────┘   └────────────────────┘
                                          │
┌─────────────────────────────────────────▼────────────────────────────────────┐
│ SLNN network                                                                 │
│   str:// addressing · Rune framing · Bifrost handshake · Ratatoskr gossip    │
│   Praeco discovery · Mnemosyne budgets · Transport (Aether | tcp | mesh)     │
│   STARW classes: Pulsar (retention) · Quasar (worker) · Supernova (super)   │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Layers

### 2.1 Network — SLNN

The transport-agnostic node-to-node layer. Full spec in [SLNN_PROTOCOL.md](SLNN_PROTOCOL.md).

| Component | Responsibility |
|-----------|----------------|
| `str://` addressing | Identity-first URIs. A node that moves keeps its name. |
| **Rune** | Binary frame: magic, version, TTL, protocol id, message id, length-prefixed body. The id commits to the payload. |
| **Bifrost** | Three-leg mutual handshake. Each side signs a nonce the other chose; chain id and genesis must match; ML-KEM session key per link. |
| **Ratatoskr** | Gossip with bounded seen-cache, per-peer **Gleipnir** token buckets, TTL hop limits, and no relay back to a peer known to hold the message. |
| **Praeco** | Hostless discovery: self-signed peer records, peer exchange re-verified at every hop, rendezvous points per chain (bound to the genesis hash and chain id, `gaiaChainRendezvousAt`), announced by every node and read-only: nothing dials from them yet. |
| **Mnemosyne** | Byte-accurate retention accounting per STARW class; refuses the write that would breach the budget. |
| **Transport** | Three-method interface. `AetherNetwork` (in-memory) implemented; TCP/WS/mesh pending. |

**STARW classes**

| | Pulsar | Quasar | Supernova |
|---|---|---|---|
| role | compact node, edge/IoT | worker | super |
| retention budget | 700 KB | 256 MB | 4 GB |
| max peers | 24 | 128 | 512 |
| retained blocks | 0 | 4,096 | all |
| full state / produces blocks / serves sync | no / no / no | yes / yes / yes | yes / yes / yes |
| default power | 10 | 50 | 100 |

A Pulsar follows the chain on the Urd checkpoint alone, which is constant size, so its
footprint does not grow with height — measured, not asserted.

### 2.2 Consensus

**PoE** — proofs carry *measured evidence*, meaning every field is one a verifier holding the
block recomputes: `transactionCount`, `signatureVerifiedCount`, `merkleRootHex`, `txHashHex`
and `createdAtMs` are each bound to the block by `verifyPoEProofForBlock`. `zk13VerifiedCount`
and `godCypherVerifiedCount` **were removed in `poe-v3`** along with `zk13Valid`,
`godCypherValid`, `threatScore` and `threatLevel`: no production caller ever set them, and a
block carries neither a `ZK13Proof` nor a `GodCypherPayload`, so there was nothing for a
verifier to recount them from. A number a verifier cannot recompute is a number it cannot
refuse. `witnessSet` is the one remaining field bound to nothing, and it is advisory by
declaration — it holds **seat ids (STR domains)**, the ids `GladsheimSeating.quorumMembers()`
hands out and `valkyriePayload` signs, so `attestedWitnesses` can measure a claim against
real signatures.

**Valkyrie** attestations are ed25519 signatures over a block hash, bound to the attesting
seat and to a context (`block` or `ghost-preconfirm`) so one signature is never valid in both
roles. **Gladsheim** — not the `ValhallaRegistry` — is what consensus reads: it derives the
seated set per epoch from the **Einherjar roll** (`src/core/einherjar.ts`), which is chain state
answerable at a height — it was the Althing roll until 2026-09-14, when owner decision 5 split who
may seal from who may vote; see `docs/design/VALIDATOR_ROLL.md` — and
`GladsheimSeating.quorumThreshold()` is the 2/3+1 threshold, counted over the **whole**
seating rather than over the part of it that answered. `ValhallaRegistry` remains a
per-process operator note and is explicitly excluded from consensus. Quorum counts only
verified signatures from seated members; unknown nodes, key mismatches, duplicates and
cross-block replays are ignored rather than counted, and one bad signature never fails the
set — otherwise any participant could halt finality by appending a worthless one.

**Urd** folds each block into a constant-size recursive proof: `H(version | previousProof |
blockHash | stateRoot | height)`. **Heimdall** advances one block at a time in O(1) with no
history. **Norn** resolves forks by how many distinct slots each branch filled after the fork
point (the slot-coverage density measure, with the shared denominator cancelled), so a branch built by
fewer leaders fills fewer slots and loses, and stacking blocks into one slot earns nothing; ties
fall back to suffix length, then to the EARLIEST SLOT taken, and only then to a deterministic
head-hash tiebreak. Until 2026-10-11 the first step was the minimum density over a ten-slot sliding
window, which on a chain that seals once a minute when idle scored the live suffix 0 and any single
stale block 1/10 — the cause of the Asgard fork, recorded in `launch/FORK_RECOVERY.md` §14. The
earliest-slot step was missing from this sentence until 2026-09-18; it is not cosmetic, because it
is the step that decides most real ties.

### 2.3 Ledger

**Yggdrasil** is the canonical ledger and the only path value moves through. `apply()`
validates before it mutates; there is no other balance-mutating call in the tree.

**Ghost Ledger** is the fast path, and deliberately not the truth. It validates against
*projected* state — canonical balance minus everything in flight — so admission is
sub-millisecond, and a witness quorum can pre-confirm in one round trip. Four rules keep it
honest, each enforced in code and covered by tests:

1. Never the financial source of truth.
2. Pre-confirmation is never finality. `isFinal` stays false until a sealed block settles.
3. Nothing disappears silently: unsettled entries become `diverged`; block transactions the
   index never saw raise `unindexed-settlement`.
4. The index stores commitments and a blinded sender index, never amounts or addresses.

**Charon** is the mempool. **Mimir** persists snapshots.

**The state root** is a SHA-256 over a fixed-order array of ten `{ token, rootHex }` pairs:
the seven token ledgers, then `CONTRACTS` (Sindri), `GOVERNANCE` (Odin) and `IDENTITY`
(Idunn). Each element is that subsystem's own incremental root, so a block costs ten hashes
over ten cached roots rather than a walk of every account. `IDENTITY` rather than `WNFT`,
because `WNFT` is already a token-ledger key in `ALL_TOKENS` and the two would collide in the
array. The bridge's `CollateralBook` is **not** in the root — it is snapshotted and replayed,
and its value effects reach the root through the `STR_USD` ledger, but the reserve balances
and the consumed-reference set are not committed to. See
ARCHITECTURE_SCHEMATICS.md §1.

### 2.3b Governance — Odin

**Odin** is governance held as chain state rather than as one process's memory. It is
deliberately the same shape as the two ledgers beside it: `Glasir` commits to accounts,
`SindriLedger` to contract code and storage, `Odin` to the parameters in force, the voting
rolls and every proposal — all three as leaves of a sparse Merkle tree, all three exposing
`stateRootHex / snapshot / loadSnapshot / replay`.

A block carries `governanceRecords` (`propose` / `vote` / `execute`), which every node folds
for itself at the block's own `producedAtMs`. There is no wall clock in the fold, the
proposal id is computable by the submitter before inclusion, and everything is folded in byte
order — so two nodes that have never spoken reach byte-identical state and the same root.

`GovernanceOrchestrator` decides *whether* something passes; Odin *enacts* it. The split is
what keeps the vote arithmetic a pure function of the roll and the ballots, and keeps the one
place that writes governance state in one file.

Which pool decides what is routing, not decoration. A ledger is decided by its steward's own
pool; the `CHAIN` row — chain-wide protocol parameters — is decided by the **Althing**, the
assembly whose roll is every node the genesis declares at its declared validation power. It
was routed to the steward's single-member pool, which made one key enough to change the
confirmation depth of the whole chain.

What Odin can change is a closed set: five enumerated, bounded parameters and the roll of the
proposing pool. It cannot move a balance, mint a token, or write arbitrary state. See
`docs/GOVERNANCE.md` for the parameter registry and the delay classes.

**Where the five come from, and where everything else is declared.** That closed set is not
written out in `src/governance/parameters.ts` any more. Every chain-wide constant — the block
plane, fork choice, the validator set, chain identity and endpoints, the mempool, the RPC
bounds, the token caps, and governance's own delays — is declared once in **Logberg**
(`src/core/logberg.ts`) with a **disposition**: `governed`, `compiled-in`, `local` or `derived`.
`GovernableParameter` is the subset marked `governed`, and `PARAMETER_REGISTRY` is a projection
of those entries, so the governable set is stated once and read twice rather than written twice.

The boundary this draws is the one the layer diagram could not: **`governed` and `local` are
not two ends of a spectrum, they are opposite claims about agreement.** A governed parameter is
read from chain state at the height being judged, so two honest nodes cannot differ at a height.
A `local` one may differ freely and both nodes are on the same chain — and its entry has to say
why that costs agreement nothing. A `compiled-in` one may not differ at all, and its entry has
to say why voting on it would be worse than not being able to. Every entry answers the same
question: *what happens when this node's value differs from a peer's.*

The dependency edge runs **down**: `src/core/logberg.ts` imports one type and nothing else, and
is imported by the block plane, fork choice, the token set and governance alike. It is
deliberately not in `src/governance/`, because a block-size limit declared inside governance
reads as a thing governance decides. Nothing imports the block plane to reach a constant, which
is the property `governance/parameters.ts` used to buy by writing `DEFERRED_DEPTH` out a second
time; the duplicate is gone and `verifyLogberg` checks the inequality between the two entries
directly.

**Adding a constant is a boundary decision, and it is enforced as one.** The register is
`satisfies Record<LogbergKey, LogbergEntry>` and each constant is *defined* by its entry, so a
missing entry fails to compile at the register and again at the declaration site; and a new
numeric literal in any of the sixteen files Logberg covers fails
`tests/integration/logberg.integration.test.ts`. What that test cannot see is a constant in a
file outside the remit — the transport and operator dials in `src/network/`, `src/messaging/`,
`src/hostless/`, `src/ops/` and `src/cli/` are not in Logberg yet, and `docs/BUILD_STATUS.md`
counts them rather than letting the register imply a coverage it does not have.

### 2.3c Identity — Idunn and Lethe

Identity is a plane of chain state, not a name with a lock behind it. A wNFT used to be a
deterministic label that held nothing; it is now the **state object an STR.domain points at**,
holding the 1000 STR lock, the ordered attribute versions and the master/slave relation.

**Idunn** (`src/identity/wnft.ts`) is the chain half, and deliberately the same shape as the
ledgers beside it: Glasir commits to accounts, Sindri to contracts, Odin to governance, Idunn
to identities — one leaf per wNFT keyed on `sha256("idunn:wnft|" + wnftId)`, with
`stateRootHex / snapshot / loadSnapshot / replay`. It is folded into `LedgerManager.stateRoot()`
under the key `IDENTITY`, beside `CONTRACTS` and `GOVERNANCE`. One leaf per wNFT rather than
one per entry, because entries are bounded at 512 and a bounded leaf recompute needs no second
tree; Sindri splits into a per-contract storage tree because contract storage is unbounded.

The vault is owned by `StrDomainRegistry`, not by `LedgerManager`. Applying a peer's block
mutates identity and rejecting it halfway has to restore all of it, so the vault is restored by
`domains.absorb` along with the domain records. A vault held anywhere else would be restored by
a different rollback, and two rollbacks can disagree.

A block carries `wnftRecords` — seven kinds: `wnft-set-public`, `wnft-set-private`,
`wnft-hide`, `wnft-unhide`, `wnft-burn`, `wnft-slave-create`, `wnft-slave-revoke`. Each is
signed by the wallet that controls the wNFT, bound to the chain and to a per-wNFT `sequence`,
and applied at the producing block's `producedAtMs`. Identity folds after governance and
before transfers, so a domain proved in a block can be paid in that block.

**Lethe** (`src/crypto/wnft-envelope.ts`) is the holder half, and the reason the design works
at all. The division of labour is the whole of it:

```
the chain holds   a salted, hiding commitment — five fields, and nothing else
the holder holds  the payload, the envelope, and the opening that ties them together
```

Three properties follow, and all three are stated as limits rather than as features in
[WNFT_IDENTITY.md](WNFT_IDENTITY.md) and SECURITY.md §2b:

1. **A private payload never touches the chain — only a commitment does.** Not the plaintext,
   not the ciphertext, not the entry's name. You cannot un-publish from a blockchain, so
   burning a *private* entry is a real erasure of everything the chain ever had, and burning a
   *public* one is not and cannot be made to be.
2. **An STR.domain is pseudonymous at best.** `wnftIdForDomain` is a pure function of the
   domain name and the registry publishes the mapping anyway. Values are private; the slot
   count and the update cadence are not.
3. **A private slot cannot be inherited by a slave.** Inheritance is by name and a private slot
   has none on chain — because "slot 4 renews every five years" says nothing while "passport
   renews every five years" says a great deal. A real trade-off, not an oversight.

Masters mint slaves that inherit public keys **by reference**, so one master update reaches
every slave with no second write. A slave holds no lock and confers no spend authority: slaves
are kept out of the registry's `byDomain` and `byWallet` maps entirely, so `isProved` cannot be
reached through one. One lock, however many names hang off it.

### 2.4 Runtime

AresLang source → tokenizer → parser (source-positioned errors) → compiler → **ARES**
bytecode module → **STARW VM**. The bytecode decodes back into the exact instruction stream
executed, and the ABI is derived from source so the two cannot drift. The VM meters gas,
bounds the stack, implements revert semantics, records events, and gates `view` functions at
both compile time and execution time. Contract storage commits only on success.

Contract addresses live in the ordinary `zk13str_` account space — the same one keyed accounts use,
which is what makes a contract account keyless by construction rather than by a separate namespace —
and bind name, bytecode, deployer and
salt, so two deployers of the same source get distinct instances.

### 2.5 Cryptography

| Layer | Primitive | Where |
|-------|-----------|-------|
| Account identity | ed25519 → `zk13str_<40 hex>_<4 hex>` — prefix, body and checksum, per `src/crypto/signing.ts`. This table read `strzk13` + 40 hex until 2026-09-13: the letters were transposed and the checksum was missing | transactions, attestations |
| **Gemini** identity | ed25519 **+** ML-DSA-65, both required | peer records, handshakes |
| **Aegis** KEM | ML-KEM-768 | Bifrost session keys, GodCypher PQ |
| **GodCypher** | AES-256-GCM, three-party key | classical (PBKDF2) and PQ (ML-KEM + HKDF) |
| **ZK13** | Schnorr NIZK over RFC 3526 group 14 | proofs, deterministic nullifiers |
| **Gaia** | USGS seismic beacon, mixed with CSPRNG | public verifiable entropy |

Transactions bind the chain id into the signing payload, so a signature cannot be replayed
onto another SourceLess network.

### 2.6 Operations

**Themis** maps every action to the roles permitted to perform it, decided server-side.
**Argus** is a hash-chained append-only journal recording allowed, denied and failed
attempts alike; `verify()` locates any tampering. **Huginn** reports telemetry honestly:
anything unmeasurable is `unknown` with a reason, never zero-filled.

---

## 3. Data flow — a transaction, end to end

```
1. sign          ed25519 over canonical payload with chainId bound in
2. admit         Ghost Ledger: stateless checks + projected balance/nonce   [sub-ms]
                 → receipt, isFinal: false
3. broadcast     Rune frame on /sourceless/tx/1.0.0 via Ratatoskr
4. validate      every hop re-validates before relaying; invalid never forwarded
5. mempool       Charon admission on a Quasar/Supernova
6. preconfirm    Valkyrie quorum signs the ghost commitment (not the tx)     [1 RTT]
                 → still isFinal: false
7. produce       block sealed; signatures re-verified at inclusion time
8. apply         Yggdrasil: the only balance mutation
9. fold          Urd checkpoint advances; Pulsars follow on this alone
10. settle       Ghost entry → settled, or diverged with a finding
11. finality     max(head - requiredConfirmations + 1, finalizedFloor) → final
                 the ratchet is consulted FIRST: a block at or below the deepest height this
                 chain has ever called final stays final whatever the depth says now, so a
                 governed depth increase cannot withdraw a settlement already made
```

Steps 2 and 6 are what "near-instant" means. Step 11 is what "final" means. The two are
never conflated in any surface.

### 3b. An identity update, end to end

```
1. commit        holder: Lethe commitEntry(path, payload, opening) — off chain
                 the payload and the opening never leave the holder
2. sign          holder's wallet key over wnftRecordPayload: chain binding, sequence,
                 and every field including each nested commitment
3. queue         BlockchainCore.submitWnft — nothing is applied here
4. produce       folded after governance, before transfers, at the block's producedAtMs
                 a refused record is rolled back alone; the block still seals
5. seal          recordsRootHex covers wnftRecords, inside the producer's signature
6. accept        a follower applies exactly what was sealed, or rejects the whole block
7. commit root   IDENTITY moves the chain state root; the header at H+3 commits to it
8. replay        rebuildDomains replays wnftRecords, so a restart keeps every supersede,
                 every burn and every slave
9. disclose      holder → verifier, hand delivered. Never submitted, so the chain does not
                 learn that a disclosure happened
```

Step 9 is not on the chain at all, and that is the design rather than a gap.

---

## 4. Trust boundaries

| Boundary | Control | Failure mode if absent |
|----------|---------|------------------------|
| Client → chain | ed25519 signature, chain-id binding, nonce | forged or replayed transactions |
| Peer → node | Bifrost mutual handshake, genesis match | unauthenticated peers issuing frames |
| Peer → gossip | per-protocol validation before relay | network amplifies invalid data |
| Relay → record | Praeco records re-verified every hop | injected or edited peer entries |
| Validator → block | Valkyrie signature against Valhalla roll | forged quorum |
| Holder → wNFT record | ed25519 by the key deriving `holderAddress`, over a chain- and sequence-bound payload | a stranger writes to your passport slot |
| Master → slave | the same check: a slave's holder **is** the master's wallet | anyone mints or edits names under your domain |
| Holder → verifier | the opening opens exactly one slot at one version | one disclosure discloses the whole identity |
| Chain → private payload | commitment only; `isWnftCommitment` refuses a sixth field | plaintext on a public ledger, forever, unrecallable |
| Witness → ghost entry | quorum over the commitment | pre-confirmation of a transaction that cannot settle |
| Operator → action | Themis role table, server-side | privilege escalation through the UI |
| Node → memory | Mnemosyne budget, bounded gossip | resource exhaustion of small nodes |
| Feed → entropy | CSPRNG mixing | third party steers randomness |

---

## 5. What is not built

| Gap | Consequence |
|-----|-------------|
| ~~No submission interface for records~~ — **closed 2026-09-08** | This row said `submitWnft`, `submitContractRecord`, `submitGovernanceRecord` and `submitCollateralRecord` were in-process methods no RPC or CLI reached. It is false in both halves, and one name was never real — the method is `submitGovernance`; `submitGovernanceRecord` is in no file in `src/`. **Iris** (`src/network/iris.ts`) is the public JSON-RPC endpoint every node opens by default, `IRIS_METHODS` publishes **eleven write methods** including `submitWnft`, `submitGovernance`, `submitCollateral`, `submitDomainBurn`, `submitWnftTransfer` and `submitWrapRecord`, and **`strblk wallet`** is the CLI. The row is kept struck because what replaced it is not "nothing": the two rows below it are what a network-reachable submission door now runs into. |
| ~~No gossip for eight of the eleven record kinds~~ — **closed 2026-09-20 by Kvasir** | **Kvasir** (`src/network/kvasir.ts`) is the SLNN topic carrying every record kind Bragi does not, and `RHEA_CARRIERS` (`src/sync/rhea.ts`) now declares **twenty carriers, eighteen of them flooded** (recounted 2026-10-07 from the compiled module; this read "seventeen and fifteen" while the code had grown to twenty). **What replaced this row is two kinds, and both are deliberate refusals rather than gaps:** `contract`, whose signature is over bytecode a relay would have to compile, and `collateral`, whose quorum is chain state — `rheaReach(kind) === 'direct'` returns `HELD_NOT_RELAYED`, so the node keeps one and does not forward it. Kept struck rather than deleted, because the row outlived the commit that closed it, which is the failure this table exists for. The struck text read: `RheaKind` is `tx \| allocation \| registration`. Contract, governance, wNFT, wNFT-transfer, domain-burn, **delegation**, wrap and collateral records have no SLNN protocol, so a record accepted by Iris is queued on **that node only** and sealed when that node's own slot comes round — 63 s on a 21-seat roll, up to 66 minutes on 1313 seats. `GUNGNIR_RECORD_KINDS` (`src/gungnir/records.ts`) is the table and its own header states the count; Iris's `submissionReach` answers it per call. This row read "seven of the ten" until 2026-09-10, which was the count before **Gefjon** added `delegation`. ~~Two further kinds now reach a block and are in no Gungnir entry at all — Oort spaces and Occultation threads — so only an in-process caller submits one.~~ *Corrected 2026-11-30:* both kinds have a Gungnir entry — `hostless` (`src/gungnir/records.ts:356`) for Oort and `message` (`src/gungnir/records.ts:369`) for Occultation — both are flooded Rhea carriers, `oortRecords` (`src/sync/rhea.ts:302`) and `occultationRecords` (`src/sync/rhea.ts:310`), and Iris lists `submitOortRecord` and `submitOccultationRecord` among the write methods in `IRIS_METHODS` (`src/network/iris.ts:1137`), so a record reaches a node from outside its process and travels on over Kvasir. |
| No BARE domain lock release — the lock is recovered by burning the domain | `IdunnVault.releaseLock` still refuses, and still has no production caller: keeping a domain while taking its lock back is an identity with no sybil cost behind it. Giving up a domain IS a feature since 2026-09-07, and it is a destructive one — `DomainBurnRecord` (`src/identity/helgrind.ts`), applied by `applyDomainBurn` on all three execution paths, refunds what the wNFT's lock holds, erases the identity, and leaves a 30-day cooldown on the name plus a permanent bar on the burner. The cooldown and the bar are in the state root under `BURNED-DOMAINS`. |
| No **per-kind** cap on records per block — but the block and the queues are bounded | Transactions are capped at 100 per block by default and no record kind has a count ceiling of its own, which is what this row used to say. What it also said — *"and their pending queues have no bound"* — stopped being true on 2026-08-30: `MAX_PENDING_RECORDS` is 1,024 and every `submit*` refuses past it (`src/core/blockchain.ts`), `MAX_BLOCK_BYTES` is 400,000 and is enforced at **seal** rather than at send (`src/core/blockchain.ts`, refused inside `produceBlock` before the header is signed) with the record loops drawing their byte budget from it, and `MAX_BLOCK_GAS` is 60,000,000 across a block's contract records on the produce, accept and replay paths (`src/core/blockchain.ts`). A producer can no longer seal a block no peer can receive. |
| ~~`COLLATERAL` is not in the state root~~ — **closed 2026-08-30** | This row said the reserve balances and the consumed-reference set were replayed but not committed to, so a divergence in the book alone was invisible to a root comparison. `CollateralBook.stateRootHex()` exists (`src/economics/stable-pool.ts:515`) and `LedgerManager.stateRoot` folds it in under `COLLATERAL` (`src/core/ledger-manager.ts:675`), beside `CONTRACTS`, `GOVERNANCE` and `IDENTITY`. The comment at that line states the reason in the past tense. Kept struck rather than deleted, because the row outlived the commit that closed it by eleven days and that is the failure this table is for. |
| Urd is a hash fold, not a SNARK | No verify-from-tip-alone; `verifyChainSummary` walks blocks. |
| ZK13 production prover unbound | `mode: 'production'` refuses to prove. Gates mainnet. |
| ~~Production genesis unbound~~ — **closed 2026-09-24 by the Fulla custody ceremony** | The row read *"Production mode refuses to boot on development keys. Gates mainnet."* The refusal is real and still runs: the `BlockchainCore` constructor refuses, in production mode, the development genesis (`isDevGenesisSpec` (`src/core/genesis.ts:200`)) and any genesis that holds an address whose key can be derived from a public seed (`reproducibleKeyAddresses` (`src/core/genesis.ts:273`)), with one carve-out matched by hash for Midgard, whose keys are published on purpose. What changed is that a production genesis now exists. Asgard's realm record, `ASGARD` (`src/core/snotra.ts:661`), is `mode: 'production'`, takes its genesis from the operator with `--genesis`, and pins its hash in `genesisHashHex` (`src/core/snotra.ts:703`), `1cf86551…`, so any other file is refused. That file is the output of the 2026-09-24 ceremony, and no key in it can be derived from this repository. Asgard runs on it. Corrected 2026-11-30. |
| ~~No *economic* slashing~~ **PARTLY CLOSED 2026-09-10, and the remainder is a real one** | Equivocation is detected, proven and **punished by ejection**: Nidingr carries the two signed headers into a block and `Odin.applyEject` takes the offender's seat on the Althing roll, which is the set Gladsheim seats producers from. **Fenrir** (`src/governance/fenrir.ts`) now adds the penalty in property, on that same record and that same evidence: a `slash-bond` effect burns the offender's bond, which is a real ledger lock posted by a `fenrirRecords` transaction after genesis — not `Einherjar.stake`, which still has no ledger behind it and is still read by nothing. **What remains open is coverage, and it is stated rather than implied: a validator that posted no bond is ejectable and is not slashable.** The bond is optional by construction, because a genesis-declared one would have hard-forked a live network whose genesis digests are pinned. `fenrirCoverage` measures bonded and unbonded seats from chain state and every surface reports both. The ejection still binds at the next epoch boundary, so an equivocator keeps its seat for at most 128 blocks. |
| No Kademlia DHT **on a node** — ~~**BUILT 2026-09-09**~~, corrected 2026-09-13; **opt-in on a node 2026-11-18** | **Update 2026-11-18:** the table runs in shadow under `--peer-shadow` (since 2026-09-15) and the lookup runs on the dial path under `strblk node --peer-lookup`, over the opt-in `PROTOCOLS.sleipnir` topic (`src/network/sleipnir-wire.ts`); both rows in `src/ops/control-register.ts` are live. It is off by default and unmeasured on a real network. The text that follows is the 2026-09-13 record. **This row was struck through as closed and it is not closed.** It read *"~~No Kademlia DHT~~ **BUILT 2026-09-09**"*, and it was wrong in the one way this table exists to catch: **nothing in the tree imports `src/network/sleipnir.ts`**. Not `src/`, not `scripts/`, not `consensus/`, `runtime/` or `sdk/`; `src/index.ts` does not export it, so it is not even a library an embedder can hold; its only importer is `tests/integration/sleipnir.integration.test.ts`. A shipped node's peer-finding is `PraecoDirectory`, imported and held as a field by `src/network/starw-node.ts` — the O(n) directory this row said Sleipnir replaced — so the gap the row claimed to close is exactly as open on a node as it was on 2026-09-08. The code and the measurement below are real and are kept, because what was wrong is the disposition and not the work; the row is now carried in `src/ops/control-register.ts` as two dormant entries (`SleipnirTable`, `sleipnirLookup`) where the build re-checks it against the tree every run, which is what a struck-through line in a document could not do. **Sleipnir** (`src/network/sleipnir.ts`) is the routing table and the iterative lookup, built and unreached. Praeco remains the directory — everything it knows, somebody told it — and that is `O(n)` messages per lookup and `O(n)` memory per node, which is fine at thirteen nodes and is not a network at thirteen hundred. `MEASURED` over simulated networks, 20 lookups each: **100 nodes → 27.4 peers asked; 1,000 → 51.4; 5,000 → 73.0**, target found 20/20 at every size. Fifty times the network for 2.7 times the cost; a flood at 5,000 is 5,000 messages. It stores no VALUES — Kademlia's `STORE` half is a key-value store and this chain already has one that is committed and replayed, and a second uncommitted one reachable over gossip would be a place to put things nobody agreed to. |
| Keys unsealed by default | `SOURCELESS_KEY_PASSPHRASE` is unset in every default path; the warning is loud and no release gate consumes it. |
| ~~Token registry unseeded~~ — **closed 2026-09-07** | The row read *"Blocked by conflict 1 in the recheck: 7 tokens vs 5."* Conflict 1 was decided on 2026-09-07 (`docs/ECOSYSTEM_RECHECK_2026-08-29.md`, conflict table row 1): seven tokens, eSTR included. `ALL_TOKENS` (`src/core/tokens.ts:36`) lists the seven, `TOKEN_DEFINITIONS` (`src/core/tokens.ts:144`) gives each one a supply policy and a defined mint rule, and the eSTR premine of 50,000,000 is a genesis allocation in the genesis template, `devGenesisSpec` (`src/core/genesis.ts:105`), so it is in that genesis hash. RPC `tokenCount` reads `ALL_TOKENS.length`. Kept struck, dated 2026-11-30, because the row outlived the decision by twelve weeks. |
| ~~No canary~~ — **closed 2026-09-07** — ~~no red-team suite~~ **built, and the gate it serves is NOT MET** — three independent red-team passes are recorded in `holocron/AUDITS.md` §5, Momus fuzzes 25 targets, and the trust-boundary register (`src/ops/trust-boundaries.ts`, `npm run boundaries`) cites an adversarial test for every boundary it declares. *Corrected 2026-11-30: this cell read "also closed" while the cell beside it read "does not exist", and neither was right; the 2026-09-13 strike in `docs/SECURITY.md` §7b.8 stands.* | **Vidar** (`scripts/canary.mjs`, `npm run canary`) runs a real rolling upgrade across a mixed-version cohort on one machine and gates on eight named checks, with `unevaluated` as a third outcome that holds the rollout exactly as a failure does. Three runs are recorded — control PROCEED, a moved genesis hash held at preflight, and a state-root divergence held and rolled back to a rejoined head (`docs/BUILD_STATUS.md`, `docs/RUNBOOK_CANARY.md`). It runs in no CI job and nothing in production consults it, because there is nothing in production. ~~**The red-team suite does not exist**: `docs/HARDENING_AND_PERFORMANCE.md` S9 still owes one adversarial test per trust boundary and fuzzing on every decoder.~~ *Corrected 2026-11-30.* The suite exists. `node scripts/check-boundaries.mjs` reports **28 trust boundaries, 83 cited test files all present, 0 with no adversarial test at all, 8 reached by the fuzz harness**, and Momus (`npm run fuzz`, `tests/fuzz/momus-targets.ts`) carries 25 targets. What keeps it from closed is independence, not existence: **13 boundaries are attacked only by the author of the defence** and 26 carry a stated gap, so the release gate *no trust boundary reaches a release without an adversarial test against it* has stood at **NOT MET** since 2026-09-13 (`holocron/AUDITS.md` §5). The formal threat model `docs/HARDENING_AND_PERFORMANCE.md` S9 asks for is still owed. |
| ~~Throughput unmeasured~~ — a **single-node** benchmark exists; a network figure does not | `npm run bench` (`scripts/bench.mjs`) measures one process on one machine — sealing, follower acceptance by block size, `validateChain` per block — as a median of repeated samples after warm-up, and says in its own header that a number from it belongs in a sentence starting *"on this machine, one node"*. The figures are not restated here, because a dated measurement copied into a third place is how this repository ended up with three disagreeing test counts: README *Performance* and `docs/BUILD_STATUS.md` carry them. What a TPS claim usually means — many nodes, real propagation, the slowest validator in a quorum — is still unmeasured, so **the 131,300 TPS figure still has no benchmark behind it in either tree and should not be repeated.** |

**Corrected on 2026-08-30.** Six rows stood here that the code contradicts, and the code
wins: **socket transport** exists and the six e2e scenarios run over real TCP between real
processes; **frames are sealed** with AES-256-GCM under per-direction session keys
(`sealFrame` in `bifrost.ts`); **block sync** exists (Verdandi, bounded at every step);
**reorg execution** exists (Skuld, adopted through `resolveForks`); **Mimir is
crash-consistent** — temp file, flush, rename, checksum, the way Draupnir does it; and **CI
exists**.

---

## 6. Module map

```
spec/interfaces.ts          canonical shared types
consensus/poe.ts            PoE proofs, Valkyrie attestations, quorum
consensus/urd.ts            recursive proofs, Heimdall, Norn fork choice
runtime/parser.ts           AresLang tokenizer and parser
runtime/compiler.ts         AST → ARES bytecode + ABI
runtime/bytecode.ts         ARES container codec
runtime/vm.ts               STARW VM
runtime/areslang.ts         public facade
contracts/registry.ts       compilation registry, address derivation
contracts/executor.ts       VM-backed deploy and call
src/core/logberg.ts         every chain-wide constant, with its disposition: governed, compiled-in, local, derived
src/core/config.ts          CHAIN_CONFIG, read from Logberg
src/core/canonical.ts       canonical serialization and hashing
src/core/genesis.ts         genesis spec and production guard
src/core/transaction.ts     signing payload and stateless validation
src/core/yggdrasil.ts       canonical ledger
src/core/charon.ts          mempool
src/core/valhalla.ts        validator registry
src/core/registries.ts      chain / token / parameter registries
src/core/blockchain.ts      block production, replay validation, finality
src/core/ledger-manager.ts  the multi-ledger and the chain state root
src/core/contract-state.ts  Sindri contract state and the Nidavellir host
src/core/glasir.ts          incremental sparse Merkle tree
src/core/skuld.ts           fork resolution and reorg adoption
src/core/rpc.ts             chain API surface
src/identity/str-domain.ts  STR.domain format, proof of ownership, the registry
src/identity/wnft.ts        Idunn — the wNFT vault: records, lifecycle, master/slave, bounds
src/crypto/signing.ts       ed25519 and strzk13 addresses
src/crypto/aegis.ts         ML-DSA, ML-KEM, Gemini identities
src/crypto/wnft-envelope.ts Lethe — commitments, disclosure, envelopes, holder vault, burn
src/crypto/godcypher.*.ts   three-way encryption, classical and PQ
src/crypto/zk13.providers.ts Schnorr NIZK, nullifier registry
src/economics/parity.ts     STR/CCOS parity and the medium price
src/economics/post-mining.ts execution cost, capped at 10%
src/economics/feeless-pool.ts the Feeless Pool
src/economics/stable-pool.ts $TR, the collateral book and its records
src/economics/arss-emission.ts per-machine ARSS emission
src/entropy/gaia.ts         seismic beacon, mixing, rendezvous
src/ledger/ghost.ts         Ghost Ledger and Ghost Protocol
src/network/protocol.ts     str:// addressing, Rune framing
src/network/bifrost.ts      mutual handshake and frame sealing
src/network/ratatoskr.ts    gossip and rate limiting
src/network/praeco.ts       hostless discovery
src/network/verdandi.ts     continuous chain sync, bounded at every step
src/network/mnemosyne.ts    STARW classes and retention budgets
src/network/tcp.ts          the TCP transport
src/network/starw-node.ts   node assembly and Transport
src/network/heidrun.ts      Heidrun — the read-only REST door, and Sirius's /v1/live
src/network/heidrun-remote.ts  Heidrun served from the followers (api.xplstr.org)
src/network/heidrun-upstream.ts  its upstreams: Iris on loopback, the explorer index, the start-up pin
src/network/heidrun-index.ts  its index, token and "not published" routes
src/network/bilskirnir.ts   Bilskirnir — the default-port registry (data only)
src/surface/ivaldi.ts       Ivaldi — design tokens every rendered surface imports
src/surface/sirius.ts       Sirius — the embeddable live-status widget (published static files)
src/surface/suite.ts        the product strip: names, addresses, icons, sheet, script; imports nothing. STR.talk's page imports it, the one file outside src/talk-web, src/wallet and src/crypto it may
src/wallet/name-link.ts     the rule a #pay= or #to= link is read by; imports nothing. The explorer imports it (explorer → wallet, the one edge) to draw only links the receivers accept
src/wallet/pay-request.ts   the rule a #request= payment request link is read and written by: payee, amount, ledger, note (docs/design/NAME_LINKS.md)
src/core/held-nonces.ts     which nonces held outside the pool the next-nonce read may count: transfers, wraps, delegations, in one walk
src/surface/ecosystem.ts    the one ecosystem list, and the probe's types
src/surface/ecosystem-probe.ts   generated by Mariner: the last dated measurement of each host
src/surface/ecosystem-document.ts the list joined to its measurement; /ecosystem.json
src/governance/parameters.ts the enumerated governable parameters and their bounds
src/governance/actions.ts   typed proposal actions, parsed and routed
src/governance/voting-pool.ts pools, proposals, 51% tally, timelock
src/governance/ownership.ts ledger ownership and pool routing
src/governance/odin.ts      governance state fold, executor, state root
src/node/hestia.ts          the local node runtime
src/node/keystore.ts        Fafnir — node keys sealed at rest
src/sync/rhea.ts            continuous outward sync
src/ops/themis.ts           role model
src/ops/argus.ts            audit journal
src/ops/nemesis.ts          outflow rate limits
src/ops/eir.ts              automatic remediation, and where it stops
src/ops/dashboard.ts        IgniteHeX operations surface
src/storage/mimir.ts        snapshot persistence, crash-consistent
src/storage/draupnir.ts     durable append-only block store
stdlib/                     Hephaestus — the AresLang standard library
templates/                  Daedalus — the contract template catalogue
```

### 6a. Decision record — the ecosystem surfaces (2026-10-25)

**Context.** Other SourceLess sites described the chain by hand: typed hero figures, links to hosts
that do not resolve, labels nobody measured. The chain needed to publish facts other sites can read.

**Decision.** Five boundaries, each one-way:

1. `surface/ecosystem.ts` (the list and the probe's types) ← `surface/ecosystem-probe.ts` (generated,
   imports types only) ← `surface/ecosystem-document.ts` (joins them) ← the explorer (`render.ts`,
   `saga.ts`) and the download generator. The join is its own module because putting it in
   `ecosystem.ts` would make the list import the probe that imports the list.
2. `network/heidrun.ts` gains `/v1/live` (**Sirius**), computed from `JsonRpcSurface` read methods
   alone, like every other Heidrun route. It is additive within `/v1`; the OpenAPI document moves from
   1.0.0 to 1.1.0 and no client needs to change, so no migration plan is required.
3. `surface/sirius.ts` depends on `surface/ivaldi.ts` and nothing else; its output is two static
   files published by `scripts/ivaldi-kit.mjs`, never served by a node process.
4. `network/bilskirnir.ts` is data with no imports, so any module may read it without a cycle. The
   surfaces keep their own exported constants; the registry's test holds both to each other.
5. `spec/interfaces.ts` is unchanged. No published interface is reached around: the explorer reads the
   ecosystem through `ecosystem-document.ts`, and Heidrun reads the chain through `JsonRpcSurface`.

**Consequences.** A product added to the list without a re-probe fails `ecosystem.integration.test.ts`.
A changed Heidrun route fails `npm run downloads:check` until the published OpenAPI copy is regenerated.
A changed Ivaldi token fails `npm run design:kit:check` until the kit is regenerated.

### 6b. Decision record — the public read API at api.xplstr.org (2026-11-10)

**Context.** Outside platforms (the first is IgniteHeX, ignitehex.io) need a stable public API on
SourceLess's own hosts. Heidrun was already the versioned, read-only `/v1` REST contract, with a
published OpenAPI document. But it served only a chain held in its own process (`--dir`, `--demo`),
and the host's chain lives in the archive followers.

**Decision.**

1. **No second contract.** The public API *is* Heidrun's `/v1`. A parallel REST API with its own shapes
   on the same paths would be two published interfaces for one question. The planned name Holonet is
   reserved in `docs/NAMING.md` for the keyed layer that does not exist yet.
2. **A remote mode, with no second copy of the routing.** `heidrun-remote.ts` runs Heidrun's own
   `resolveRestRoute` against a replay surface. The replay surface answers from Iris reads it has
   already fetched, and records the ones it still needs. The two doors share one gate
   (`admitRestRequest`) and one socket (`serveRest`). A test holds them to byte-identical answers.
3. **Dependencies, one way:** `heidrun-remote` → `heidrun`, `heidrun-index`, `heidrun-upstream`.
   `heidrun` → `heidrun-index`. `heidrun-upstream` → `core/rpc` (`CheckpointUnavailable`), `core/snotra`,
   `network/iris`, `network/talaria-door`. Nothing imports the remote modules except
   `cli/rest-remote.ts`. There are no cycles.
4. **No module reaches around a published interface.** The remote door reads the node through Iris,
   a fixed list of read methods. It reads the whole-chain index through XPlorer's JSON mirror, on
   loopback, and narrows each answer to named fields, so a page change cannot leak into the contract.
5. **It serves no upstream it has not verified.** A follower enters rotation only once it answers the
   Snotra pin (Asgard: chain 1313, genesis `1cf86551…`) and does not seal blocks. The explorer is
   used only while it is following that genesis. Each is re-verified every 5 minutes, and a follower
   that is down at boot is asked again on a backoff. The door answers `/v1/ready` 503 until one is
   verified. *Revised 2026-11-10 after the independent review:* the first version refused to start
   unless every follower was up, which kept the API down behind one healthy follower.
6. **It cannot spend the node for everyone** (`heidrun-budget.ts`). Each node read is charged to the
   caller that caused it (per IPv4 address or IPv6 /64), and to the door as a whole at 24/s, below
   Iris's own 32/s. The caller is forwarded to Iris in `X-Real-IP`. The process runs as a systemd
   dynamic user that can see neither the seats' data nor their keystore passphrases, from its own
   read-only copy of the build.
7. **Additive within `/v1`.** The new routes are network, tokens, supply and its two plain-text
   figures, an address's whole history, a transfer by id, price (answered: not published), and
   ready. The OpenAPI document moves from 1.1.0 to 1.2.0. No route changed shape, so no client needs
   to change and no migration plan is required. `spec/interfaces.ts` is unchanged.

**Consequences.** A Heidrun route that answers differently in the two modes fails
`heidrun-remote.integration.test.ts`. A route added without regenerating the reference fails
`npm run api:doc:check`. No consensus rule, genesis, seat or validator port is touched.

## 7. Test coverage by area

Counted from the runner on 2026-08-30, not from an earlier document.

| Area | Files | Tests |
|------|------:|------:|
| AresLang, contracts and the template catalogue | 16 | 305 |
| Chain core, block plane, storage and genesis | 21 | 205 |
| SLNN network and sync | 9 | 171 |
| Security regressions, post-quantum, keys | 6 | 139 |
| **Identity — Idunn and Lethe** | **3** | **122** |
| Economics, tokenomics and the bridge | 6 | 108 |
| Ops, node runtime, CLI and automation | 7 | 91 |
| Governance — Odin and the Althing | 4 | 69 |
| Consensus — PoE and Urd | 2 | 33 |
| Ghost Ledger | 1 | 29 |
| Gaia | 1 | 10 |
| **Total** | **76** | **1265** |

The Ghost Ledger row was recounted from the runner on 2026-09-12 and is 29, not the 12 this
table carried: 22 tests were already there and it had simply never been recounted, and seven
more were added with the fixes of that date — the demo's pre-confirmation path, the keyed
nullifier, and the two claims this table and `ARCHITECTURE_NOTES.md` make about that index.
`tests/integration/ghost.integration.test.ts` now asserts this number against its own test
count, so the row fails the suite rather than drifting again. Every other row is the
2026-08-30 count and the column no longer sums; they are recounted when they are next touched.

The identity files: `lethe-wnft.integration.test.ts` (69), `wnft.integration.test.ts` (46),
`wnft-onchain.integration.test.ts` (7). Beyond these, six end-to-end scenarios spawn real OS
processes over the real TCP transport; soak and scenario are green.
