<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# SourceLess Canonical Model — corrected from source

Date: 2026-08-29
Method: deep read of alexccoin/* and SourcelessBlockchain/* repositories.

This document supersedes earlier assumptions in this repo. Four things were wrong.

---

## 1. What I had wrong

| # | I built | The truth | Source |
|---|---------|-----------|--------|
| 1 | Single ledger | **Multi-ledger — one ledger per token** | `SourceLessNet-AMS/web/src/lib/ledgers/`: STRLedger, WSTRLedger, CCOSLedger, ARSSLedger, STARWLedger, STRUSDLedger, WNFTLedger, coordinated by LedgerManager |
| 2 | Per-transaction fees | **No fees** | `SOURCELESS_OFFICIAL_SPEC.md` "ZERO FEES"; `FINAL_TOKENOMICS_SPECS.md` "Gas-Free System"; confirmed as the design rule |
| 3 | Address alone is identity | **Every user must hold an allocated and proved STR.domain** | `STR_DOMAIN_PUBLIC_IDENTITY.md`, `STR_DOMAIN_FORMAT_SPEC.md`; confirmed as the only rule |
| 4 | `strzk13<40hex>` addresses | **`zk13str_<40hex>_<4hex>`** | `STR_DOMAIN_PUBLIC_IDENTITY.md`: `zk13str_fe9cc876f250756e8ba51a109ac4070811262af9_551d` |

A fifth, smaller: **13 decimals**, not 18 — `FINAL_TOKENOMICS_SPECS.md`, "13 decimal precision" across all tokens, which also matches the ZK13 / Layer-13 naming.

---

## 2. The economic model, restated

**No fees, because the domain is the entry requirement.**

This is coherent and worth stating plainly, because it is unusual: most chains use a
per-transaction fee as the anti-spam mechanism. SourceLess replaces that with a one-time
requirement — you cannot transact at all without a proved `STR.domain`, and a domain costs
**1000 STR locked** through a WNFT (`ledgers/types.ts`: *"WNFT — Domain NFT — 1 per
str.domain (1000 STR locked)"*).

So the spam deterrent is a refundable stake at the identity layer rather than a toll at the
transaction layer. Sybil cost is paid once, per identity, not per transaction.

Implications the code must honour:
- No `feeMinor` on a transaction. There is nothing to charge.
- No fee collector account.
- Admission is gated on **domain proof**, not on balance-for-fees.
- The 1000 STR lock is the scarce resource protecting the network.

---

## 3. STR.domain

**Format** (`STR_DOMAIN_FORMAT_SPEC.md`):

```
STR.<identifier>
regex: /^STR\.[a-zA-Z0-9\-_\.]{1,64}$/i
```

- Prefix `STR.` required, case-insensitive, **normalized to uppercase**.
- Identifier 1–64 chars from `a-zA-Z0-9-_.`; **case-preserving** — `STR.Alice` and
  `STR.alice` are explicitly *different* domains.
- Sub-identifiers allowed: `STR.alice.personal`.
- `alice.str` is the deprecated old format and is not accepted.

**Resolution:** domain → wallet, e.g. `STR.alice` →
`zk13str_fe9cc876f250756e8ba51a109ac4070811262af9_551d`.

**Proof of ownership:** the wallet signs a binding of (domain, wallet, WNFT, lock, time).
Allocation alone is not enough — the user's rule is "allocated **and proved**".

> **Open conflict.** `AMS/web/src/lib/strDomain.ts` lowercases the whole domain
> (`str.alex`), which would merge `STR.Alice` and `STR.alice` that the format spec says are
> distinct. This implementation follows the *format specification*, since it is the explicit
> normative document, and records the disagreement rather than silently picking.

---

## 4. Tokens — two "final" specs disagree

| Token | AMS `ledgers/types.ts` (Dec 2025) | `FINAL_TOKENOMICS_SPECS.md` |
|-------|-----------------------------------|------------------------------|
| STR | unlimited supply | 63,000,000,000 |
| CCOS | 63M (21M public / 42M treasury) | 63,000,000 |
| WSTR | unlimited, 1:1 backed | 63,000,000,000 |
| ARSS | 63B | 5,000,000,000 |
| STARW | 63B, governance | *absent* |
| STR_USD | node-minted, 1:1 USD | `$TR`, 50M initial |
| WNFT | 1 per domain, 1000 STR locked | *absent* |
| eSTR | *absent* | 50,000,000 energy token |

Also disagreeing: the treasury split (67/33 in FINAL vs 33/67 phrasing in AMS) and whether
ARSS is 5B or 63B.

**Resolution taken here:** the **AMS `types.ts` set of 7 tokens** is implemented, because it
is the newest (explicitly "NEW TOKENOMICS (December 2025)"), it names its own predecessors
("CCOS formerly CCOIN", "ARSS formerly TR"), and it is the only one that carries the WNFT
that the domain rule depends on. Supply figures are left as governance parameters rather
than hardcoded, since the two specs disagree on the numbers.

> **Two of those figures stopped being revisable on 2026-09-07.** eSTR's 50,000,000 and CCOS's
> 63,000,000 — the latter split 42,000,000 / 21,000,000 — are now seeded by genesis allocations,
> so they are inside the genesis hash: still governance parameters in the sense that governance
> chose them, no longer parameters in the sense that a running network could change them. The
> CCOS split in particular has a competing source (`docs/TOKENOMICS.md` §11 row 2 records
> 20,790,000 / 42,210,000 in `TOKEN_ECONOMICS.md`), and the exact-thirds reading is the one that
> shipped. Both readings total 63,000,000; only the line between the halves differs.

~~The earlier 5-token list with ESTR in `sourceless-blockchain/README.md` is superseded.~~

> **OVERRULED, 2026-09-07, by owner decision.** This sentence is the reason eSTR spent a cycle
> as `supplyPolicy: 'undefined'` with a supply of zero, and it is no longer the position. eSTR
> exists on this chain, is **premined**, and its maximum is **50,000,000** — the
> `FINAL_TOKENOMICS_SPECS.md` figure, not the 1,000,000,000 recorded at
> `docs/ECOSYSTEM_RECHECK_2026-08-29.md` §1, which is overruled with it. The decision is recorded
> in `docs/BUILD_STATUS.md` under "The three governance decisions are MADE"; what it changed in
> the code is `docs/TOKENOMICS.md` §6 and `docs/book/ECONOMICS.md` §1.7.
>
> The rest of this section stands: the AMS 7-token set is what is implemented, and eSTR is a
> member of it. This paragraph is struck rather than deleted because it was the authority two
> other documents cited, and a reader who follows one of those citations needs to land on the
> correction rather than on nothing.

---

## 5. Node components

From `sourcelessnet-v1.3/src/nodes/`: `PersonalNode`, `WorkerNode`, `Supernode`,
`PublicSTRDomainNode`, and `starw/SupernodeManager`. These map onto the STARW classes
already implemented here as Pulsar / Quasar / Supernova, with `PublicSTRDomainNode`
corresponding to a node that serves domain resolution and hosted domain sites.

## 6. P2P

`P2P_FEATURES_SPEC.md` specifies **Kademlia DHT** — SHA-1 node ids, XOR distance,
k-buckets with k=20, α=3 parallel queries, bootstrap nodes, plus PEX and trackers. Praeco
already implements self-signed records, PEX and rendezvous; Kademlia routing is the piece
to add, and the spec's k and α values are adopted.
