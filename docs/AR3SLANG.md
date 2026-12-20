<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# Ar3SLang: the Ar3S language on Asgard

*Created by Alexandru Marius Stratulat and the SourceLess Team.*

Ar3SLang is the Ar3S language. A value in it can be **true**, **false**, **unknown** or
**conflict**, and the compiler never lets unknown or conflict pass quietly as false. Programs run
on T3VM, a balanced-ternary virtual machine, and can also be compiled into an AresLang contract on
Asgard, read the Asgard chain through Iris, or be translated into five other languages.

Ar3SLang is its own codebase. This page describes the language as of version 0.2, the 0.3.0
toolchain the node carries as `strblk ar3s`, and what Ar3SLang uses on Asgard. Ar3SLang is a
different thing from Ar3S, the health platform, and from AresLang, the contract language its
programs are compiled into.

---

## 1. The language

| Type | What it holds |
|---|---|
| `int` | a 27-trit balanced-ternary word, about plus or minus 3.8 trillion; overflow stops the program |
| `bool` | true or false |
| `tri` | true, false or unknown (Kleene logic: and is the lower, or the higher, not the negation) |
| `belnap` | true, false, unknown or conflict (Belnap logic, with `consensus` and `meet` for evidence) |
| `belief` | a degree of belief from 0.000 to 1.000 |
| `str` | text |
| `[T]` | an array of any of the above |

`if` and `while` accept only `bool`. A `match` over a `tri` or `belnap` must handle every value it
can hold, so a program has to say what it does when the answer is unknown.

Version 0.2 added arrays, `for` loops over ranges and arrays, `break` and `continue`, joining
text, character functions, and `use` to bring in a library module.

```
use syllogos;

fn main() {
    let votes: [belnap] = [true, true, unknown];
    match syllogos.majority(votes) {
        true     => print("accepted"),
        false    => print("refused"),
        unknown  => print("wait for more votes"),
        conflict => print("the voters disagree: a person decides"),
    }
}
```

## 2. The Ar3S library

Version 0.2 has twelve library modules and 0.3.0 has forty-one, written in Ar3SLang wherever the
language allows. A function marked **host** is answered by whatever runs the program. Among them:

| Module | For |
|---|---|
| `arithmos` | whole-number mathematics |
| `grammata` | text |
| `plethos` | arrays of numbers and text |
| `tritos` | the balanced-ternary digits themselves |
| `vissa` | degrees of belief: combining them and turning them into evidence |
| `syllogos` | votes, quorums and agreement over true, false, unknown and conflict |
| `iris` | reading Asgard: height, chain id, balances, nonces and what became of a transaction (**host**) |
| `nafn` | STR.domains: checking a name's form, who it points to, and whether it is proved (**host**) |
| `oort` | hostless spaces: whether one exists, its visibility, who holds it, its gateway path (**host**) |
| `godcypher` | SHA-256 fingerprints and signature checks (**host**) |
| `praeco` | the peer network as the host sees it (**host**) |

`iris`, `oort`, `godcypher` and `praeco` keep the names of the Asgard parts they read.

## 3. Hosts: simulated, or connected to a node

A program that uses a **host** function runs in one of two ways.

- **Simulated.** Ar3S Studio, the tests and the translated programs answer every host function
  from a fixed rule, the same in all six languages, and label the answers as simulated. Nothing is
  read from a network.
- **Connected.** `ar3s run <file> --asgard <Iris URL>` answers `iris`, `nafn` and `oort`, and
  `praeco` where the host binds it, from an Asgard node. Only what is given is bound; a program that calls an unbound host function stops
  with a clear error rather than being handed an invented answer.

A connected host asks these Iris methods (see [JSON_RPC.md](JSON_RPC.md)) and reads these fields:

| Library function | Iris method | Field read |
|---|---|---|
| `iris.height`, `iris.chain_id` | `getStatus` | `chainHeight`, `chainId` |
| `iris.balance_str` | `balances` | the STR ledger's `balanceMinor` |
| `iris.nonce` | `nonce` | `settled` |
| `iris.tx_status` | `transaction` | `phase` |
| `nafn.resolve` | `domainHolder` | `holder` |
| `nafn.is_proved` | `domainTenure` | `proved` |
| `oort.exists`, `oort.visibility` | `space` | the space, or null; `visibility` |
| `oort.holders` | `spaceHolders` | `nodeIds` |
| `praeco.peer_count` | `peerCount` | `peers` |

Amounts on Asgard are whole numbers of minor units. STR is counted in 13 decimals, and every
ledger in a `balances` answer carries its own `decimals`, so a whole-STR figure is `balanceMinor`
divided by ten to that power.

`peerCount` answers `{ scope, note, peers,
knownPeers }`: the sessions the node holds now and the peer records it keeps, the two figures its
operator endpoint prints, and never an address, a node id or a class. Ar3SLang's connected host binds
it from its own side (`praeco.peer_count` reading `peers`); a host that does not bind it stops that
call with the unbound-host error.

Every one of these is a read: a connected host holds no key and signs nothing. A test in the node's
tree asks each method for the field in this table, so a change on the chain side that would break a
program fails there first.

### Selene on the operator page

`strblk node --ops-selene http://127.0.0.1:8740` points the node's operator page (Astrolabe, `GET /`
on the ops port) at a local `ar3s serve`, and the page then carries one more section: **Ar3SLang
status (Selene)**, with Selene's overall answer (`true`, `false` or `unknown`), when it was read, the
board's address and its notes. The page asks
`GET /v1/status` once per view, waits at most 3 s and reads at most 256 KiB.

- **Off by default.** Without the flag the page, its stylesheet, its routes and its content policy
  are byte for byte what they were.
- **Loopback only.** The URL must be `http` to `127.0.0.1`, `::1` or `localhost`; anything else stops
  the node at start with the reason. The mark and the panel's stylesheet are served by the node itself
  (`/ar3s-mark.svg`, `/astrolabe-selene.css`), so the page's policy gains `img-src 'self'` and no host.
- **Nothing invented.** A board that does not answer, refuses, answers with something that is not
  JSON or gives no overall answer is shown as `unknown` with the reason, never as `true` or `false`.

## 4. On Asgard: library code compiled into contracts

`ar3s emit-asgard <file> [Name]` lowers a program onto the AresLang contract language. The
contract language is not changed for it:

| Ar3SLang | On chain |
|---|---|
| `int`, `bool`, `str` | `int`, `bool`, `string` |
| `tri` | `int`: 1 true, -1 false, 0 unknown |
| `belnap` | `uint`: 0 unknown, 1 true, 2 false, 3 conflict |
| `belief` | `uint`, in thousandths |
| `print(x)` | an event: `PrintInt`, `PrintBool`, `PrintTri`, `PrintBelnap`, `PrintBelief` or `PrintStr` |

Library functions a program reaches are compiled into the contract as `internal fn`, and only
those: a function nothing calls is left out. The truth operations become small internal helpers
in the same way. The result is an ordinary AresLang contract: it is compiled by the chain's own
compiler, deployed by a holder of a proved STR.domain like any other, and its events are read
from `contractEvents`.

What has no on-chain form is refused with a message that starts `Asgard back end:` rather than
mistranslated: arrays, joining text, `trits()` (it needs the ternary machine) and every **host**
function.

Two contracts exactly as the back end emits them are kept as test fixtures in the node's tree. The
test compiles them, runs them, and checks that their events equal what T3VM prints for the
program. On a local development chain (2026-12-20) both were deployed by a holder of a proved
STR.domain, called in a sealed block, and their event feeds matched T3VM line for line.

## 5. Hermeneus: five more languages

`ar3s translate <file> <typescript|python|java|cpp|go>` writes the same program in another
language, with the four truth values carried over exactly and the simulated host built in. Each
translation is built with that language's own compiler and checked to print exactly what T3VM
prints.

## 6. Hardware

Ar3SLang keeps a hardware path for the ternary machine beside the software one:

- the T3 core in C over dual-rail words, checked against the reference implementation;
- the T3 arithmetic unit and a sequential multiplier described in Amaranth HDL, simulated against
  the reference and exported as Verilog (27 cycles per product);
- native balanced-ternary division, in TypeScript and in C, which truncates toward zero like
  integer division.

## 7. Tools

- **Ar3S Studio**, in the browser: an editor with diagnostics as you type, a truth inspector,
  the T3 assembly, the Asgard contract view, a trit lab, and the Translate and Library tabs.
- **The editor extension** for VS Code: syntax, diagnostics, run, assembly, inspector, the
  Asgard contract, hover and completion. It can run a program against a connected host.
- **The command line**: `ar3s run`, `check`, `asm`, `emit-asgard` and `translate`, and, from the
  node, `strblk ar3s` (section 9).

## 8. Names

The names Ar3SLang uses are listed in [NAMING.md](NAMING.md): Ar3SLang, T3VM, Ar3S Studio,
Hermeneus, and the library modules.

## 9. Ar3SLang 0.3.0 in the node: `strblk ar3s` and wallet deployment

The node's tree carries Ar3SLang 0.3.0 in `tools/ar3slang/`: the compiled command, its 41 library
modules and its 310 contracts. It adds no npm dependency to the node. A manifest lists every file's
SHA-256 digest, and the node checks each compiled file against it before every start; a file that
does not match is named and nothing runs.

```
strblk ar3s --help                 what it runs; runs nothing
strblk ar3s check <file.ar3s>
strblk ar3s testnet up             the local development network
```

`strblk ar3s` passes the `ar3s` commands, among them `check`, `run`, `contract`, `emit-asgard`,
`translate`, `deploy`, `node`, `testnet`, `status`, `serve` and `lines`, with every argument
unchanged, and exits with its exit code. A command `ar3s` does not have is refused, and a build
without the toolchain is refused with the path it looked for; neither runs anything. It looks only
in its own checkout's `tools/ar3slang/`, never in a folder above it. `--name=value` is refused,
because `ar3s` reads only `--name value` and would drop it. `strblk ar3s deploy` signs only for the
local development chain 31337; for any other chain `--plan` prints what a wallet would sign, and
nothing is signed. Ar3S Studio is not in the node's copy, so `strblk ar3s serve` answers its REST,
JSON-RPC and event stream but not the Studio page.

**Deploying an Ar3SLang contract with the wallet.** Asgard runs a contract's `init` with no
arguments, so `emit-asgard` binds the constructor values (`--arg`, in order) into the source:

```
strblk ar3s emit-asgard token.ar3s --arg "Harbor Credit" --arg HBC --arg 1000 > Token.ares
strblk wallet deploy Token.ares --dry-run --address <deployer>
```

`strblk wallet deploy` also takes the `.ar3s` file and lowers it on the same machine before
anything is digested, so the one-step form compiles, digests and would sign the same text as the
two-step form:

```
strblk wallet deploy token.ar3s --arg "Harbor Credit" --arg HBC --arg 1000 --dry-run --address <deployer>
```

Measured on 2026-12-20 with the token contract and those three values: compiler in force
`areslang-1.3.0`, 980 bytes of bytecode. The bytecode size follows the values bound in, so other
`--arg` values give another size and another address. A dry run signs and sends nothing; dropping
`--dry-run` signs with the wallet's own key, and that is the wallet holder's decision. `--arg` on an
AresLang `.ares` file is refused, because its values are already in its source.

## 10. Ergane: the contract catalogue on XPlorer

Ergane is Ar3SLang's catalogue of 310 contracts in 13 families. XPlorer lists it at
`/contracts/ergane`, with a page per contract at `/contracts/ergane/{name}`, in English and German,
and as JSON under `/api`. It is a catalogue of its own beside the Daedalus templates at
`/contracts/templates`, which link to it in one row and list none of its contracts
([Contract templates](CONTRACT_TEMPLATES.md)).

**Every figure was measured before it was published**, on a local test chain on 2026-12-20, with
compiler `areslang-1.3.0` and a gas limit of 1,000,000 per record. Each contract was lowered with
`ar3s emit-asgard` using the deploy arguments of its own scenario, compiled by the chain's compiler,
deployed, and then every step of its scenario was called; the measured table carries the compiler,
the date, the source commit and the command that reproduces it.

304 of the 310 lowered, deployed and ran their whole scenario: 2,636 scenario calls, 2,148 of them
calls and 488 views.

| Family | Contracts | Ran | Deploy gas | Call gas (successful calls) |
|---|---:|---:|---:|---:|
| tokens | 29 | 29 | 2,128 – 3,965 | 268 – 2,916 |
| escrow | 25 | 24 | 1,825 – 5,181 | 370 – 5,842 |
| vesting | 25 | 24 | 403 – 4,465 | 259 – 6,048 |
| voting | 28 | 27 | 609 – 5,370 | 285 – 3,461 |
| treasury | 22 | 22 | 908 – 3,453 | 283 – 6,231 |
| markets | 24 | 24 | 908 – 5,421 | 285 – 4,250 |
| registries | 26 | 26 | 1 – 2,739 | 283 – 3,519 |
| identity | 22 | 22 | 1 – 2,993 | 283 – 2,019 |
| payments | 24 | 24 | 805 – 4,561 | 260 – 7,717 |
| insurance | 21 | 19 | 1,219 – 7,629 | 285 – 5,931 |
| games | 17 | 16 | 403 – 7,520 | 285 – 23,664 |
| governance | 23 | 23 | 1 – 3,732 | 284 – 2,694 |
| sourceless | 24 | 24 | 1 – 4,228 | 260 – 3,542 |

A deploy figure of 1 is a contract whose `init` writes nothing.

**A refused contract is never presented as deployable.** Its page shows the stage and the reason,
and no gas figure and no deploy command. Six were refused:

| Contract | Stage | Reason |
|---|---|---|
| escrow/belief-gated-escrow | lowering | a `belief` init parameter cannot be bound into the source |
| voting/confidence-vote | lowering | the same |
| insurance/forecast | lowering | the same |
| insurance/expert-survey | lowering | the same |
| vesting/height-vesting | run | step 3, `release`: the scenario expects a revert and the chain succeeded, because on the test chain every funding and payment step seals its own block, so the height has moved by the time `release` is called |
| games/puzzle-bounty | run | step 8, `reveal`: the scenario's commitment is computed over the solver's address in the Ar3SLang simulator, which is not the solver's address on this chain, so the contract refuses the reveal as it should |

The catalogue text on these pages is Ar3SLang's own and is published as it is, marked as English
on the German pages.
