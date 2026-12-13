<!-- SourceLess Asgard — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

<p align="center">
  <img src="assets/brand/icon.png" width="96" alt="SourceLess">
</p>

<h1 align="center">SourceLess Asgard</h1>

<p align="center">
  <b>A public blockchain with no transaction fees, where every account holds a proved name.</b><br>
  Mainnet since 5 October 2026 · chain id 1313
</p>

<p align="center">
  <a href="https://github.com/SourcelessBlockchain/asgard/actions/workflows/ci.yml"><img src="https://github.com/SourcelessBlockchain/asgard/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-proprietary%2C%20source--visible-5848E6" alt="License: proprietary, source-visible"></a>
  <a href="https://sourcelessblockchain.github.io/asgard/"><img src="https://img.shields.io/badge/website-asgard-A8F54A" alt="Website"></a>
</p>

---

This repository is the public home of **SourceLess Asgard**: its papers, protocol documents, specifications and client SDKs. It is published so that developers, partners, auditors and the press can read exactly how the network works.

## What Asgard is

- **No fees.** Transactions carry no fee. Execution cost is recovered by post-mining, inside the transaction amount.
- **A name for every account.** Each account registers an **STR.Domain** (`alice.str`) and locks 1,000 STR behind it. The name is a wNFT held in chain state and proved in the state root.
- **Seven token ledgers, one write path.** STR, CCOS, WSTR, ARSS, $TR, WNFT and eSTR all move through a single ledger path, at 13 decimals.
- **Post-quantum ready.** Ed25519 accounts, with hybrid identities that add ML-DSA-65 and ML-KEM-768 (FIPS 204 and 203).
- **One leader per slot.** 1,313 seats take turns sealing, one seat in each 3-second slot.
- **Hostless.** Sites and files are served from the network itself and checked against the chain, opened in the STR4TUS browser at `str://`.

## The stack

| Layer | Components | What it does |
|---|---|---|
| Network | **SLNN**: Rune, Bifrost, Ratatoskr, Praeco | Framing, encrypted handshake, gossip, discovery |
| Consensus | Valkyrie, Gladsheim, Urd, Norn, Tyr | Attestations, seating, recursive checkpoints, leader per slot |
| Ledger | Yggdrasil, Charon, Glasir, Skuld, Mimir | Value path, mempool, state tree, reorganisation, snapshots |
| Identity | STR.Domains, Idunn, Handsal, Helgrind | Names as wNFTs, two-party sales, burn |
| Cryptography | Aegis (with hybrid identity), GodCypher, ZK13 | Post-quantum suites, hybrid identities, timestamps, proofs |
| Contracts | AresLang, STARW VM | Contract language and metered deterministic VM |
| Surfaces | STR4TUS, Hostless, STR.talk | Browser, host-free sites, encrypted messaging |

## What is in this repository

```
docs/papers/     White paper, litepaper, innovations, comparison, schematics
docs/            Protocol documents and developer guides
spec/            Conformance vectors and formal models (Quint)
sdk/js/          JavaScript SDK  (@sourceless/sdk)
sdk/python/      Python SDK      (sourceless)
packages/        asgard-client (genesis-pinned client) and str-resolver (STR.Domain → hostless site)
site/            The public website for this repository
assets/brand/    SourceLess and STR4TUS logos
```

**Start here:** [Technical white paper (Dec 2026)](docs/papers/WHITEPAPER.md) ([PDF](docs/papers/SourceLess-Asgard-Technical-Whitepaper-2026-12.pdf)) · [Litepaper](docs/papers/LITEPAPER.md) · [How it works](docs/HOW_IT_WORKS.md) · [Architecture](docs/ARCHITECTURE.md) · [JSON-RPC](docs/JSON_RPC.md) · [Using it](docs/USING_IT.md)

The node, consensus and operations code are developed privately by the SourceLess Team. Some documents refer to source paths (`src/…`) in that codebase; those paths are kept as references.

## Running the SDK tests

```bash
npm ci --legacy-peer-deps
npm run build && npm run typecheck && npm test   # JavaScript and TypeScript
npm run test:python                              # Python, needs Python 3.11+
```

Both SDKs are held to the same conformance vectors in `spec/conformance-vectors.json`. Checks that compare the SDKs against the private node source are skipped here.

## License

**Proprietary, source-visible. All rights reserved.** You may read and evaluate this repository. Any other use, including running, modifying, redistributing or building products on it, needs the written consent of the owner. Developer licenses for building on SourceLess Asgard are available on request. See [LICENSE](LICENSE), [NOTICE](NOTICE) and [TRADEMARKS](TRADEMARKS.md).

## Security

Report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md). Please do not open public issues for security problems.

## Authors

**[Alexandru Marius Stratulat](https://alexandrustratulat.io/)** (Alexandru Stratulat, A.M. Stratulat) and the **[SourceLess Team](https://sourceless.net)**.

- Web: [alexandrustratulat.io](https://alexandrustratulat.io/) · [sourceless.net](https://sourceless.net)
- Email: [alex@sourceless.net](mailto:alex@sourceless.net)
- GitHub: [@alexccoin](https://github.com/alexccoin) · [SourcelessBlockchain](https://github.com/SourcelessBlockchain)

---

<sub>© 2026 Alexandru Marius Stratulat and the SourceLess Team. SourceLess™, SourceLess Asgard™, STR4TUS™, STR.Domains™, STR.talk™, IgniteHeX™, AresLang™ and GodCypher™ are marks of Alexandru Marius Stratulat and the SourceLess Team. Nothing in this repository is an offer of securities or investment advice.</sub>
