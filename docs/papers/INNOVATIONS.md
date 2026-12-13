<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# SourceLess Chain — Novel Developments

Read against the tree at 2026-09-12.

Each entry names a mechanism, the problem it exists for, why the obvious alternative is worse, the
test that proves it, and what is still open. Where something resembles prior art the prior art is
named and the difference stated; nothing is claimed as a first or an only, because this repository
cannot substantiate that.

Two dispositions first, since a novelty document that hides a dormant component is worthless.
**GodCypher is live on one path and no further**: its post-quantum provider seals the raw evidence of a
GodCypher timestamp, from the explorer's poller, and only on a host whose parties file names three valid
keys. No block or record carries a payload, the classical provider has no caller, and the mentions in
`aegis.ts` are policy-table keys rather than calls. *This paragraph said GodCypher was called by nothing
until 2026-11-23; the register has read `live` since 2026-10-30.* **ZK13's production gate is
live and no circuit is bound to it**: `talosZK13Provider` is constructed on every node and refuses
every proof in production mode, but no `Block` carries a `ZK13Proof`. Both are declared in
`src/ops/control-register.ts` and asserted against the tree by
`control-register.integration.test.ts`.

---

## 1. Aegis — hybrid post-quantum identity bound at the address

`src/crypto/aegis.ts` implements ML-DSA-65 and ML-KEM-768 beside ed25519; a **Gemini** signature is
a composite modelled on the IETF draft's MLDSA65-Ed25519-SHA512 (a draft, and not byte-compatible with it), and `verifyGemini` requires
both halves with no downgrade path. The obvious design — an optional post-quantum signature field —
is not a defence, because an adversary holding the broken ed25519 key attaches a lattice keypair of
their own and both halves verify. So the binding moved to the **account**: `deriveGeminiAddress` is
`sha256` over both public keys, and a classical address carrying the fields is refused, since an
adversary who broke ed25519 could delete them and re-sign. Mandatory hybrid was measured and
rejected at **10,592 bytes per transaction**, which cuts block capacity from 789 transactions to 34.

*Proven by* `aegis`, `gemini-identity`, `gemini-transactions`, `pq-hardening`; `aegisAdmits` is a
`live` register entry whose callers are asserted.

*Open:* two of seven surfaces are enforced, and Valkyrie attestations and governance ballots still
sign plain ed25519 — the long-lived keys. Five FIPS 204 contexts are declared and unused.

## 2. Gaia — entropy from a public physical process

`src/entropy/gaia.ts` derives a beacon from the USGS earthquake feeds, recording the source URL, the
window and the exact event ids so anyone can re-fetch and recompute. Using the feed alone would hand
whoever can spoof it the output, so `gaiaMix` folds the beacon with local CSPRNG bytes and records
the salt: the result is unpredictable without the salt and auditable once it is revealed. The
converse is enforced too: the key custody code **refuses** Gaia as an input to key material, because
a publicly recomputable input to a secret is an input the adversary has.

*Proven by* `gaia`, `godcypher-timestamps` and `praeco`; `verifyGaiaBeacon` recomputes a beacon from an independently
fetched observation, and `gaiaRendezvous` is consumed by `PraecoDirectory.seedSet`.

*Open:* not a consensus input. `src/core/tyr.ts` records that slot leadership needs an epoch
randomness beacon and Gaia is not wired as one.

## 3. Ghost Ledger — fast admission that cannot lie about settlement

`src/ledger/ghost.ts` admits against *projected* state — canonical balance minus everything in
flight — over an index holding a commitment, a blinded sender index and a nullifier rather than
amounts or addresses. The hazard in any shadow ledger is reporting a pre-confirmation as a settlement, so the separation
is structural: `GhostChainView` is two questions, not a `BlockchainCore` import. `isSettled()` is confirmation depth **zero** and `isFinal()` asks the chain
how deep, answering `false` when it cannot ask — the two used to be one method, so the most quotable
name on the class returned true for a block one reorg from disappearing.

*Proven by* `ghost.integration.test.ts` — twenty named behaviours including *never claims settlement
on a node that cannot measure confirmation depth*.

*Open:* no client can submit to it: `HestiaNode` constructs a `GhostLedger` in `openGhostIndex`
(`src/node/hestia.ts`), so a node can hold an index, and `submitInstant` has no method on Iris. *Until
2026-11-23 this paragraph said both that a node constructs one and that a running validator holds none.*

## 4. Urd, Heimdall, Norn — constant-size history and a density measure

`consensus/urd.ts` folds each block into a running proof over the previous proof, the **recomputed**
block hash, the state root and the height — constant size for any chain length, with
`HeimdallClient` keeping one checkpoint. Both this and Norn's density rule follow a recursive
proof-composition design and a slot-coverage density fork-choice rule, and the file says so. **Fork choice
has ranked branches on the number of slots filled since 2026-10-11**; the minimum density is measured and
reported, not ranked (`compareBranches`). The difference is stated rather than blurred,
because **this is hash-based recursive composition, not a zk-SNARK** — it gives O(1) incremental
verification to a following client, not verification of the whole history from the tip. Density is
over **distinct slots** as exact integers, because counting blocks was measured exploitable: eleven
blocks stamped at one millisecond scored 1.0, against 0.8 for an honest chain with two missed slots.

*Proven by* `urd`, `skuld-fork`, `determinism` — *compares densities as exact integers* — and, for the
distinct slots, `block-timestamp`.

*Open:* a real proof system is owed, and on a chain with no leader schedule the last tiebreak is
grindable, which the file states.

## 5. STR domains as identity — the lock, Handsal, Helgrind

An account cannot transact without a proved STR.domain, and a domain costs STR locked through a
wNFT. **One correction:** the lock is `YggdrasilLedger.lock`, not `lockForLife`, and it *is*
released — refunded to the burner on a burn, moved to the buyer on a sale; `lockForLife` is **called
by nothing in `src/`**. It is not individually unlockable: the only way back to the STR is to
destroy the identity.

**Handsal** takes two hands, both signing the identical bytes, with no role tag, because the
seller's signature must derive `seller` and the buyer's `buyer`. Seller-only would push a name and
its lock obligation onto an unwilling buyer; buyer-only would take a company's name for a price
nobody agreed to. Both nonces are consumed, and **that is the withdrawal mechanism** — without
`sellerNonce` a buyer could counter-sign a year later at a price that stopped being the price. The
lock moves with the wNFT, because a refund to an address the lock was never charged to is theft from
the address it was.

**Helgrind** refunds the lock, sets a 30-day cooldown and bars the burner permanently, folded into
the state root under `BURNED-DOMAINS`, because a cooldown one node remembers is a fork. It is timed
from the header's `producedAtMs` rather than in heights, since blocks-per-day is governed and a
height cooldown would let a vote about cadence retroactively re-time every cooldown outstanding.

*Proven by* `domain-burn`, `wnft-transfer`, `domain-lifecycle`, `helgrind-refund-sweep`,
`lethe-wnft`.

*Open:* `reconcileLocks()` is the whole-ledger invariant and nothing in `src/` calls it.

## 6. Styx — an explicit on/off-chain screen, per record kind

`src/hostless/styx.ts` is a register in which every piece of state declares its side of the chain
boundary, plus **twenty** `styxAdmit*` gates screening the record kinds; `styxSide` on an
undeclared name **throws** rather than defaulting, because a rule with a default drifts. The hole it
closed was measured: `computeRecordsRoot` folded wNFT, governance and collateral records as whole
objects, so an extra field was signed by its author, committed under the producer's signature,
accepted by every follower and kept in block history forever, while the code applying the record
never looked — and you cannot un-publish from a blockchain. A deny-list that hunts for things which
*look* secret can be walked around by anyone who reads it, so the boundary is an **allow-list of
shapes**, where **exceeding a bound is a refusal, never a pass**. `COLLATERAL_SHAPES` *requires*
`attestations`, and being required is what closed the worst defect in the tree: a collateral record
carried no signer at all, and the fix could not be written until the shape admitted the field.

*Proven by* `styx` (56 tests), `styx-replay-screen`, `contract-screen`, `record-carriers`, and
Momus.

*Open:* Styx checks shape and side, never meaning, because a second copy of a rule is a second place
for it to be wrong.

## 7. Oort and Accretion — a torrent whose commitment lives on a chain

Oort puts on chain who may read a space, the price and one digest committing to the content, never a
byte of content; Accretion is the content, in 256 KiB chunks with a Merkle commitment each. It
differs from a torrent twice: a torrent's pieces are plaintext, so seeding *is* publishing, while
here the key is never in the swarm and reaches a reader through a per-grantee ML-KEM-768 + X25519
wrap; and a torrent's info hash is trustworthy because of where you got it, where a space's root is
folded into the state root.

**The replay cursor is the sharpest change here.** An Oort record references no chain state, so a
grant valid once would be valid forever, and the cursor was per signer and merely increasing. An
independent red team showed that left the record a bearer instrument two ways. *Order*: a grant at
nonce 20 and a revoke at nonce 12 are both valid forever, so applying the revoke and then the
pre-signed grant readmits a revoked reader — through the real mempool, into a sealed block, on a
chain that still validates. *Scope*: per signer, one record at a high nonce burned past every
lower-numbered record the creator had signed, **for every space they own**. It is now **per space
and contiguous**, and the objection that contiguity wedges a creator is answered structurally,
because `apply` throws before writing anything.

*Proven by* `oort`, `oort-access-adversarial`, `accretion`, `accretion-wrap-adversarial`, `roche`,
`stardust`, `lagrange`.

*Open:* revocation is not deletion — what a reader already decrypted stays theirs — and what a fetch
leaks to the serving peer is written into the module rather than hidden.

## 8. Occultation — the chain records that a message passed, never what it said

`src/messaging/occultation.ts` puts on chain the thread, participants as STR.domains, the key epoch,
each message's position and commitment, and each reader's signed receipt; off chain go **the
plaintext and the ciphertext both**. Committing ciphertext is the obvious saving and the worse
answer, because every node keeps every block forever, so ciphertext in a block is held by whoever
breaks that cipher in twenty years. Addressing people by username, which the prior art this replaces
did while defaulting messages to unencrypted "for transparency", is refused too: the registry cannot
be built without the chain's own domain-to-address binding, because a messaging layer resolving
names itself would be a second, disagreeing answer to *who is STR.sourceless*. **Membership is a rekey
and cannot be anything else**: admit, remove and rotate are one record carrying the whole new
participant set and a fresh wrap per member, because separating them makes the wrong order possible
and the wrong order fails silently.

*Proven by* `occultation`, `occultation-chain`, `occultation-block`,
`occultation-epoch-adversarial`; the epoch limit is proven by a test rather than promised by a
sentence.

*Open:* the social graph is not hidden, and the module says so. *Until 2026-11-23 this paragraph said a
queued record is lost at a restart; `PendingRecords` (`src/storage/mimir.ts`) carries them.*

## 9. Horkos — a start gate that reads the keystore, not the report about it

`src/ops/horkos.ts`, called from `HestiaNode.start`: a production node claiming a validator seat
does not start while either keystore is in the clear. `keysEncryptedAtRest` was read by five
surfaces and obeyed by none, and `src/ops/andvari.ts` printed that on every custody plan as *a
MEASUREMENT and not a control* — so a validator holding a plaintext seat key sealed blocks and said
so on a page nobody had to read. Horkos reads the sealing of each keystore **file** as
`readKeystore` reported it at load, never the status field, because **a control that consumes a
report can be satisfied by fixing the report.** The rule is graded deliberately: refusing every
production node with an unsealed *identity* key would refuse every follower over a key the node
mints for itself, which is the shape of gate an operator disables. Its position is the other half of the
control: between `loadSeatKey` and `openLocalStore`, the last line at which nothing outside the
process has heard from this node.

*Proven by* `horkos.integration.test.ts`; `assertHorkosAdmitsStart` is a `live` register entry whose
single caller is asserted.

*Open:* a production node claiming *no* seat may still hold its identity key in the clear, and this
is **one of the two release gates of nine not met**.

## 10. Snotra — you cannot start on the wrong network by forgetting a flag

`src/core/snotra.ts` is the register of realms — DEV (31337), MIDGARD (131313), ASGARD (1313) — and
`assertNetworkSelected` is the refusal beside it. The three networks used to exist in three places
and as three kinds of thing: a constant in `config.ts`, two constants inside a harness no operator
runs, and prose. The selection rule also made the wrong answer the **default** — `strblk node` with
no `--genesis` silently chose the development chain, in development mode, where any well-signed
producer is accepted. A default network is the bug rather than a convenience, so one of three ways to name a
realm is required, and `--network asgard` without its pinned genesis file exits non-zero before a
data directory is opened.

*Proven by* `snotra`, `genesis-key-provenance`, `midgard-genesis`, and `npm run testnet -- --mode
production`, which provokes Midgard's published-key exception and asserts it.

*Closed 2026-10-05:* Asgard launched from a genesis file whose keys nothing in this repository can
derive. Ratifying the chain id had not ratified the genesis, and the two were settled separately.

## 11. The two registers — "is this reached" as code rather than prose

`src/ops/trust-boundaries.ts` answers *is this boundary attacked*: **28 trust boundaries**, each naming
the test files that build hostile input and assert a refusal, plus a `fuzzed` flag, an `authorship`
field and a `gap`. `src/ops/control-register.ts` answers *is this control reached*, declaring each
entry `live`, `dormant` or `removed` and reading it back against a scan of `src/`.

**That this is itself an engineering control is a measurement, not a preference.** *Controls built
and never called* is the failure mode three independent audits named, and on **2026-09-11 the list
of them in `docs/BUILD_STATUS.md` named four dormant controls and three of the four were wrong**:
the ZK13 gate is constructed on every node and has a test saying so — in the same document, two
sections up; the Aegis policy objects are reached on every transaction through four call sites; and
`NullifierRegistry` had been **deleted months earlier**. The cause is not carelessness: a control is
wired in one commit and the prose calling it dormant sits in another file, so the prose is correct
the day it is written and silently wrong a month later, and **nothing fails**. Wiring a dormant
control turns the build red until somebody records it, as does a **live control going dead** — the
direction a prose list has no defence against. `authorship` is the uncomfortable field: almost every
adversarial test here was written by the author of the module it attacks, which shows only that a
control refuses *the input its author thought of*.

*Proven by* `node scripts/check-boundaries.mjs`: **28 boundaries, 83 cited test files
all present, 8 reached by the fuzz harness, 0 with no adversarial test at all, 13 attacked only by
the author of the defence, and 26 carrying a stated gap.** *This row claimed **0 attacked only by the
author** against a 2026-09-13 re-run that reported **one**, and 13 / 28 / 1 / 11 from 2026-09-20 until
2026-11-23. The self-attacked count is the reason the adversarial-test release gate reads NOT MET.*

*Open:* a green register says the register agrees with the tree, not that any attack in it was good.

## 12. Momus — a per-target contract, and a findings register that invalidates itself

`tests/fuzz/` and `scripts/momus.mjs`, twenty-five decoder targets. Every seed is a **valid record
signed with a real key**, a chunk sealed by a real cipher, or a frame built by the real encoder; one
case in twenty is unstructured on purpose, so the report can say what random input finds, which is
close to nothing.

**The per-target contract** is the unusual part, because the tree has two genuinely different
contracts and one global rule would misreport one. `total` — the signature promises a verdict — so
**any** throw is a failure, since a caller reading a return type that cannot fail does not write a
`try`. `refuse-or-return` throws on refusal by design, so an `Error` with a message is a pass, while
`TypeError` and `SyntaxError` are **counted separately and are not failures**: `BigInt('abc')`
raising `SyntaxError` does refuse the record, and calling that a defect would be overclaiming.

**The findings register** is the third option between a harness that fails on everything it ever
found, which is deleted from CI within a week, and a silent allowlist, which is theatre. Each entry carries a
reachability analysis and a date, matches narrowly on one target and one message shape, and **an
entry that stops being reached fails the build** — so a fix turns CI red first, and deleting the
entry is what turns it green again. `RECORDED_FINDINGS` is now **empty**:
all five are closed.

About 550,000 cases found **eight defects, all fixed**. `openChunk` did not check `cipherTextHex`,
so the twenty-byte JSON `{"length": 1000000000}` made `Buffer.from` treat it as array-like and
**allocate a gigabyte** — 24.6, 28.2 and 29.3 seconds against a 2-second budget. And `styxAdmit*`
looked a stranger's record kind up with a bare index, so a signed record with `kind: '__proto__'`
returned `Object.prototype` — truthy, so the guard passed. It cost a throw rather than a bypass, but
it is one field name away from being one, and **every record kind on this chain crosses that line**.

**The depth-bound work is the clearest methodological result.** Six rounds of shape guards were
written first; the rate fell every time and never reached zero, because each round covered the
parameters somebody thought of — exactly the evidence that misses the one nobody did. What ended it
was one renderer for every refusal, because the class was never a bug in one function but any
`String(x)` on a stranger-nested value, plus `verdictOrRefusal`, the total-by-signature contract
made structural. Measured: three fresh-seed runs at 25,000 cases per target reach it **zero** times,
against 22 per 25,000 before.

*Proven by* `npm run fuzz`, `momus.fuzz.test.ts` under a fixed seed, and
`canonical-depth.integration.test.ts`; every case is a pure function of `(target, seed, index)`, so a
failure prints the command that replays it.

*Open:* no in-process OOM oracle, and nothing synchronous can interrupt a true infinite loop; both
are handled from outside by a wall clock and a cursor file every 256 cases.

## 13. Gleipnir and Mnemosyne — charging before allocating, budgets per node class

Gleipnir is a per-peer limiter in **three cost classes** rather than one, and each class exists
because of a measurement. `charge` meters ordinary frames against a peer bucket and an address
envelope that **grows** with the connections an address holds, which is right for twelve honest
peers behind one NAT. `allowHandshake` meters the one operation costing three orders of magnitude
more, **fixed per address and surviving the socket closing**, because scaling it by live connections
let an attacker buy handshake budget with TCP connects: **126.7 expensive answers a second from one
address**. `allowPresession` meters the **raw wire bytes** of anything arriving before a session
exists, charged **before `decodeRune`**, because the other two were only reached by an
already-decoded frame: a plaintext frame naming any protocol but `handshake` was parsed, hashed and
dedup-keyed for free, at **2.758 GB in 10.0 s from one address**. The public JSON-RPC door carries
the rule into HTTP, charging **from `Content-Length` before the body is allocated**.

*Proven by* `network`, `network-amplification`, `iris`, `tcp`, `peer-to-node-block-socket`; eight
clients offering **8,820 calls a second** put **71 records** into the queue against **88,082
unbudgeted**.

*Open:* the residue of the HTTP measurement is Node's own accept-and-parse-headers loop, which a
kernel or proxy must bound, and behind a proxy every client shares one bucket.

## 14. STARW node classes — a Pulsar following the chain under a megabyte

Three classes — `pulsar`, `quasar`, `supernova` — each a policy object carrying a retention budget,
peer and directory caps, and what it may do. A Pulsar retains **zero blocks**, keeps no full state,
produces nothing, serves no sync, indexes **no** space announcements, and has a 700 KiB budget
reserving a third of its megabyte for runtime overhead, because the claim is about the whole
footprint. `MnemosyneAccount` refuses the write that would breach it, sized from the canonical
serialization rather than estimated. Zero space records is a decision rather than an unset field,
because a Pulsar holds no chain and could not re-derive whether an announced space is public.

*Proven by* `network.integration.test.ts`, *lets a mini node follow the chain without keeping
state*: it advances 25 blocks, `checkpointHeight` equals the chain's, `retention.usedBytes` is
**under `ONE_MEGABYTE`**, and `retention.breakdown.blocks` is **undefined**.

*Open:* a Pulsar validates by fold, which is weaker than full replay — linkage, contents-match-hash
and authorship, not the state transition.

## 15. AresLang, ARES and the STARW VM — determinism as a toolchain property

`runtime/vm.ts` contains **no clock, no random source, no floating point, and no iteration over an
unordered collection whose order could reach a result**. Non-determinism here is not a bug class, it
is a fork, because every node re-executes every contract record in every block. The usual
arrangement — a VM able to reach a host global plus a style rule asking authors not to — is refused
structurally: every input arrives through `ExecuteOptions` or the `AresHost` interface the caller
passes in, so **the VM cannot accidentally read a clock or a live balance, because it has no way to
reach one except through the object it was handed**. The standard library is deliberately not
consensus code: Hephaestus (`stdlib/`) is AresLang source composed into a contract *before* the
compiler sees it, because a routine in `runtime/` would make an access-control policy a consensus
rule.

*Proven by* `areslang`, `areslang-hardening`, `areslang-depth`, `hephaestus` (68 tests),
`contract-on-chain`, `determinism`, the seven `template-*` suites, and
`spec/conformance-vectors.json`.

*Open:* `Vostok` isolates address space, caller nonces and the gas window per business domain, but
it meters gas and not seconds, and **that ratio is unmeasured in this tree**.

## 16. Valkyrie, Valhalla, Gladsheim — the seated set as chain state

`Valhalla` is explicitly a **local operator note** and nothing in consensus may read it;
`GladsheimSeating` is the chain's answer to *who may seal*, and the seats are **derived, never
stored twice** — from the **Einherjar roll** since 2026-09-14, and from the Althing's roll before
that. Either way the source is already chain state, folded into the state root and replayed
identically by every node.

**Why the source moved, and it is the interesting part.** Deriving seats from the assembly meant one
roll answered two questions — who may seal, and who may vote — under the argument *one weight, one
meaning: a node's validation power IS its voting power*. That is sound for a chain whose validators
are its electorate. Owner decision 5 says they are not: the 1313 genesis nodes are **starting
validators that do not vote**, and the franchise is one active master wNFT one vote. Two questions
about two different sets cannot share one roll, so the argument was withdrawn in the files rather
than left standing, and `EinherjarRoll` is the second register it had refused.

**What is worth copying from how it was built** is that it added **no consensus record kind**.
`record-carriers.ts` names twelve lists that must move together for one, and that pass had been paid
twice. It was not paid a third time, because every mutation the roll needs already had an
authenticated path into block execution: two governance actions returning a fourth
`GovernanceEffect`, the Nidingr ejection — which now takes the seat as well as the assembly place —
and four identity records, because **ceasing a domain ceases the validator** (a relinquish suspends,
a lapse burn, a burn or a sale evicts). The roll is answerable **at a height**, so a block sealed at
H is judged against the seating in force at H by a follower and by the `validateChain` replay alike;
and its change list folds into the state root **only when non-empty**, so a chain that has admitted
and evicted nobody folds byte-identically to what it folded before the register existed — which is
what let a live testnet and the pinned development digests survive the change. It closed a real defect: `validatorSetCommittedAt` was `void height;
return this.authorisedProducers`, so the validator set was immutable for the life of the chain and a
compromised key could never be revoked. Changes bind at an **epoch boundary** because Tyr is
`roster[slot mod n]`: under immediate effect one roll change renumbers every future assignment, and
the lawful leader when a block was assembled is not the leader when it is judged. Collection is
incremental because re-running the batch rule per arrival is O(n²) — **129 s of CPU per block at
1,313 seats against 0.197 s**.

*Proven by* `valkyrie-collection`, `valkyrie-wiring`, `gladsheim-wiring`, `consensus` (65 tests),
and on real TCP by `scripts/attest-measure.mjs`: at 13 seats **96.4%** of the seating attests and
all 13 nodes reach quorum on every block, and the production Midgard runs attested every block, the best
at **21/21 seats** (37/37 on 2026-09-12, 39/39 on 2026-09-08; *this read 48/48 until 2026-11-23, a run
nothing dates*).

*Open, and settled negatively rather than left open.* At the full 1,313-seat roll it **does not
fit**: through the real limiter the count reached 143, 792, 789, 816 against a threshold of 876 —
**never a quorum**. *This paragraph gave a ceiling of about 230 attesting seats until 2026-11-23. It was an
estimate, withdrawn in [WHITEPAPER.md](WHITEPAPER.md) §4 on 2026-10-07 after the live chain carried 751 to
772 signatures on a block; the per-slot figure on real hardware is unmeasured.* `Block.attestations` sits
outside the hashed content, so what `final` reports stays depth-based; since 2026-10-10 a quorum raises a
second, irreversible line, and Asgard has never reached one.

## 17. Three mechanisms that belong here and are easy to miss

**Logberg** (`src/core/logberg.ts`) is the one place every chain-wide dial is *declared* — **220 entries:
80 compiled-in, 131 local, 5 governed, 4 derived** — each with
a disposition — `governed`, `compiled-in`, `local`, `derived` — and a mandatory answer to one
question no entry may leave blank: *what happens when this node's value differs from a peer's*.
Omission and invention both fail to compile, and each constant is **defined by its entry**, so there
is no second copy of the number to bypass the register with. Crucially it is **not** a proposal to
make these votable: **not one constant moved from compiled-in to governed**, and the cost was
measured rather than argued — marking `DEFERRED_DEPTH` governable moves the genesis state root from
`a6bf0085…` to `894dff9a…`.

**`Measured<T>`** (`src/ops/measured.ts`) encodes "unmeasured" in the type system with the reason
**required**, because "unknown" alone is only marginally better than a fabricated number.
`src/ops/cepheid.ts` carries the rule to Prometheus, where it is harder: Prometheus has no null and
a gauge is a float, so the tempting encoding of *cannot answer* is `0`, and on `best_peer_height` a
zero reads as *every peer is at genesis*. The series is **omitted** instead, which is better than a
sentinel rather than merely more honest: the absence becomes answerable by the **same primitive**
the dead-process case needs, `absent(sourceless_up)`.

**Hnitbjorg** (`src/core/hnitbjorg.ts`) names the reserved accounts no ordinary transfer may credit,
each reachable by exactly one path: the Echo vault, which STR enters only through a wrap record, and
the Feeless Pool, for which no key exists or can. Both reconcile their own books against the ledger, so **one minor
STR from anywhere else makes the comparison false forever**.

---

## What this document does not claim

Every mechanism above was read in the source before it was described, and the tests named exist
under `tests/`. CI runs the suite; every performance result taken from this repository is
local, with no hostile peers, no partitions, one host, one clock and one disk. **Mainnet launched on
2026-10-05 with two of nine release gates still not met**, and the two independent auditors who refused
the gate twice each refused it on grounds that launch did not answer. Of 28 trust boundaries, 26 carry a stated gap and 13 are
attacked only by the author of the defence, and two red-team findings are open. *This paragraph read
**Mainnet is NO-GO** and thirteen / eleven until 2026-10-07, and fourteen / twelve / one until 2026-11-23.* Those facts
are part of what is novel here: the registers that say so are themselves the mechanism.

*Created by Alexandru Marius Stratulat and the SourceLess Team.*
