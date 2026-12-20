<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# `strblk` — what the command line promises

`strblk --help` is the list of commands and flags, and it is generated from the same file that
dispatches them. This page is the part a help text cannot carry: **what happens when a command
does not go through**, and which commands are safe to point at something by mistake.

It exists because on **2026-09-11** the built CLI was run through its own documented surface —
every command, every refusal path, a real node over TCP — and six defects came out of it. Not one
was a crash. Every one was a command that *appeared to work*, or a refusal whose wording sent a
person somewhere unhelpful. A test suite over the same functions produces neither.

---

## 1. Exit codes

| Code | Means | Example |
|---|---|---|
| `0` | It did the thing. | `strblk genesis --identity` |
| `1` | **A refusal.** You asked for something this build will not do, and the message is the whole answer. | `strblk genesis --network asgard` — *Asgard has no genesis in this build … Pass* `--genesis <file>` (measured 2026-10-29; until then this cell quoted "Asgard has not launched", a message the build no longer prints) |
| `2` | **You typed something wrong.** Usage, an unknown command, an unknown flag, a bad argument. | `strblk postmining --amount abc` |
| `3+` | Reserved for the node's own fault exits; see `EXIT_INTERNAL_FAULT` in `src/cli/strblk.ts`. | |

The line between `1` and `2` is worth keeping: `2` means the command never ran, so nothing
happened and retyping is the whole fix. `1` means the command ran and declined.

---

## 2. A refusal is a sentence. A fault is a stack.

Every refusal used to print a Node stack trace under it. `strblk genesis --network midguard`
answered with the sentence that helps —

```text
unknown network "midguard": expected one of dev, midgard, asgard
```

— and then seven lines of `ModuleJob.run` and `asyncRunEntryPointWithESMLoader`. The sentence was
the whole answer and it was buried, which teaches an operator that the output of a failed `strblk`
is noise to scroll past. The next time it is not noise, they scroll past that too.

The split is **who the message is for**:

- A plain `Error` in this tree is a refusal somebody sat down and wrote for the person running the
  command. Its message *is* the answer; a stack adds nothing, because the fault is not in the code.
  **Printed as its message alone.**
- A built-in error type — `TypeError`, `RangeError`, `SyntaxError`, `ReferenceError` — is a bug
  reaching the surface. Nobody wrote that message for anybody, and the trace is the only useful
  part of it. **Printed with a line saying it is an internal error, then the stack**, because *an
  internal error* and *you typed the wrong flag* send a person to different places.

`SOURCELESS_STACK=1` prints the trace either way, for when a refusal is arriving from somewhere
unexpected and the question is where.

---

## 3. An unknown flag is refused, not ignored

```console
$ strblk node --no-dashbord --network dev
unknown option for "node": --no-dashbord

  Did you mean --no-dashboard?

  An unknown flag is refused rather than ignored. Ignoring one is how
  `--no-dashbord` starts a node with the operating surface open while the operator
  who typed it believes it is closed.
```

**This is a security control and not a convenience.** Until 2026-09-11 an unrecognised flag was
silently dropped. For three of them that fails *open*:

| Typed | Was ignored, so | 
|---|---|
| `--no-dashbord` | Gungnir listened on 8082. The operator had evidence they had closed it. |
| `--no-op` | Astrolabe listened on 8081. |
| `--no-rcp` | Iris listened on 8083. |

The rest are quieter and still wrong: `--ops-prot 9000` binds 8081, `--advertize` leaves a node
unreachable, a misspelt `--halt-at` is a Ragnarok that never happens.

This is the same rule the help text already states about `--network`: *omitting a flag used to
start the open-set dev chain silently, which is the one failure an operator cannot see and cannot
undo once their node has gossiped.* A flag nobody reads is an omitted flag that **looks present**,
which is worse — the operator has evidence they did the right thing.

Two details:

- A value is never read as a flag. `--halt-reason "--governance-is-compromised"` is a reason, not
  an unknown option — a checker that got this wrong would refuse a Ragnarok at the moment it was
  most wanted.
- The suggestion is omitted when nothing is close. A wrong suggestion is worse than none, because
  it gets typed.

**`wallet` has its own two checks**, because its verbs carry their own arguments and `cmdWallet`
parses them itself. Both run before any wallet is opened:
`unknownWalletFlagRefusal` (`src/cli/wallet.ts:1084`) refuses a flag no wallet verb reads, with the near matches, and
`walletVerbFlagRefusal` (`src/cli/wallet-verb-flags.ts:158`) refuses a flag that another verb reads
and this one would ignore, naming the verbs that read it — see the wallet section at the end of this
page. The verbs also refuse an unknown one before opening a keystore — see §5.

---

## 4. `status` reads. It does not create.

```console
$ strblk status --dir /srv/nodee          # one typo
there is no node at /srv/nodee: that directory does not exist.

  `status` reads a node; it does not create one. If the path is wrong, this is the typo.
```

**It used to create.** With no lock holder it fell through to `acquireDataDirectoryLock`, which
makes the directory, and then to `HestiaNode.start()`, which **mints a node identity into it**. So
one typo created `/srv/nodee`, wrote a fresh secret key there **in the clear**, took a lease, built
a chain store, and then printed a confident report of a node at height 0 — together with the
SECRET KEYS ARE NOT ENCRYPTED AT REST banner about the key it had just made. The operator checking
on a validator is told the validator is empty.

The check is for `identity.json` and not only for the path, because an empty directory that
happens to exist — `/tmp`, a home directory, a mount point that failed to mount — is not a node
either, and opening one mints a key into it exactly as before.

**Order matters here and was got wrong once.** A directory a live node has leased outranks every
question about what is in it: *another process is using this* sends an operator somewhere
completely different from *this is not a node*, and it is the lock refusal that names the holding
process. So the shape check runs only when no lock file is present — and again after the lease is
taken, because Cerberus may legitimately reclaim a stale lock from a process that died.

What `status` does when the node **is** running is unchanged and is the normal path: it reads the
node's own operator endpoint and says so.

```text
  read from                    http://127.0.0.1:8081 — pid 42856, untouched
```

---

## 5. `wallet` says a verb is unknown before it asks for anything

```console
$ strblk wallet blance
unknown wallet command: blance
…
```

It used to answer *this is not a terminal, so there is nowhere to ask for a passphrase*, over a
stack through `promptPassphrase`, because the unknown-verb arm was the `default:` of a switch that
runs **after** the wallet is opened. A person who mistyped a verb was told their environment was
wrong — and the fix they would reach for, setting a passphrase variable, does not help and is a bad
habit besides. On a machine that *does* have a terminal it was worse: it prompted for the
passphrase to a wallet it was never going to use, and only then said the verb was unknown.

---

## 6. A node that says it seals, seals

```text
  block interval               1000ms, but this node holds NO SEAT on this genesis, so it will never seal
    note                       zk13str_e6b6…33cb is not in this genesis's producer set. The node
                               will follow, validate and serve exactly as it does now; the timer
                               will fire and find no slot of its own.
```

This line read `1000ms — this node seals`. Running `strblk node --network dev --block-interval
1000` and waiting thirty-five seconds gave a height of 0, and it stayed there. **Nothing was
broken** — the node holds no seat on the dev genesis, so its slot never comes round and it
correctly seals nothing. The sentence was the defect, and it is the worst kind: an operator who
reads *this node seals* beside a flat height goes looking for a fault in consensus, in the network,
in the disk — anywhere except the one fact that explains it.

A seated node now reads **"seals when its slot comes round"**, not "seals". A seat is a turn and
not a licence: on a set of 1,313, an operator expecting a block per interval from their own node
would report the chain as broken.

The seat is read from the chain's own genesis rather than from a flag, so this line agrees with
what `verifyProducerAuthorisedAt` will decide.

---

## 7. What is not covered

Stated so it is not mistaken for covered:

- **`wallet` flags** are checked by the wallet itself, not by §3: each wallet verb has its own accepted set in `WALLET_VERB_FLAGS` (`src/cli/wallet-verb-flags.ts:30`),
  and `wallet balance --business` or `wallet send --wallet-port 9` is refused with exit code `2`,
  naming the verbs that read the flag. `--file`, `--node`, `--genesis`, `--json` and `--network` are
  accepted by every verb.
- **Positional arguments.** `strblk domain`, `strblk verify` and the wallet's positionals are
  validated by each command, not centrally.
- **A command with no entry in the flag map is not flag-checked at all** — the safe direction for
  one added later, since it behaves exactly as it did before the check existed. A test scans the
  source for every flag literal the CLI reads and fails when one is registered nowhere, so "no
  entry" cannot survive a test run.
- **The sweep was one pass on one host.** `tests/integration/strblk-cli-surface.integration.test.ts`
  is what keeps these six closed; it is not evidence that a seventh is not there.

---

## 8. See also

| | |
|---|---|
| RUNNING.md | from a clone to a network, by hand |
| INSTALL.md | installing a node with Brokkr |
| [GUNGNIR.md](GUNGNIR.md) | the operating surface, and what you may not do with it |
| PROCEDURES.md | fixing something that is broken right now |

---

## `strblk check`: why a site cannot be read

`strblk check STR.sourceless --node http://host:port` reads one public, free hostless space the way a reader
does and names the step that fails with what to do: the node answers, the name is held, it is proved,
the space is anchored, it is public and free, somebody announces it, this node holds every chunk, the
manifest is the one the chain anchors, and up to three chunks verify and open. `--cross-check URL` also
asks a second node whether it anchors the same root. `strblk check host:port` asks whether a port
answers from this machine, which proves no identity. `--json` prints the report as data.

It probes from the machine it runs on, reads and never writes, and signs its read requests with a key
made for the run. Exit code `1` means a step failed. A space nobody announces is a note and not a
failure: an announcement lives at most 30 minutes after its creator last signed one.

---

## `strblk wallet`: verbs and flags

**Each verb takes its own flags.** A flag some other wallet verb reads is refused with exit code `2`
and the names of the verbs that read it, before a wallet is opened or a passphrase asked for. For
example, `strblk wallet balance --business` is refused, and the refusal names the verbs that read
`--business`.

`--file`, `--node`, `--genesis`, `--json` and `--network` are accepted everywhere, so a script can
pass `--network … --genesis …` to every verb.

**Watch-only.** `strblk wallet watch <address | STR.name | 64-hex public key> --genesis HASH --file
watch.json` writes a file holding the address, the public key when one was given, the name and the
genesis, and no secret. It never writes over an existing file. `--genesis` is required, because every
later read is held to the genesis the file records; the one exception is a node whose chain id and
genesis are a realm this build registers, and then the realm and the node the genesis was taken from
are printed. A file whose public key does not derive its address, or whose name is not a well-formed
STR.domain, is refused, and nothing a watch read prints carries a control or escape character. With `--file` pointing at it, `show`, `balance`, `history`,
`domains`, `locks` and `find` answer with no passphrase, against a node holding the recorded genesis;
every other verb exits `1` with *watch-only wallet: no key*.

**`domains` and `locks`.** Two read verbs, for a sealed wallet and a watch-only file alike: the
STR.domain the address holds with its wNFT and lock, and what is locked on each ledger with how much a
held domain explains. A booked name is not listed, because no node read answers bookings by address.

**Rotation to a key held elsewhere, in three steps.**

| Step | Run by | What it does |
|---|---|---|
| `rotate offer --to-key K [--out F]` (or `rotate --to-key K`) | the current holder | Signs the holder's half of the rotation to the address `K` derives, at the account's lineage index and nonce. Asks first unless `--yes`. Binding on nobody yet; a transfer from the account withdraws it |
| `rotate countersign <offer> [--out F]` | the successor, with its own wallet file | Refuses an offer that names another key, one whose holder signature does not verify on this chain, one at a nonce other than the account's next, one the chain can no longer apply, and a successor address that already has a history; then shows from, to, nonce and chain binding and asks first unless `--yes` |
| `rotate submit <record> [--wait S]` | either side | Checks both hands and submits. Opens no wallet. `--wait` defaults to 0 |

Each step takes only its own flags: `countersign` refuses `--to-key` and `--wait`, `submit` refuses
`--yes` and `--to-key`. An offer or record file is read to at most 64 KiB, must be a JSON object, and
must carry two addresses and a nonce that fits 64 bits.

`wallet show` now prints the wallet's public key (and `--json` carries `publicKeyHex`), which is what the
holder names with `--to-key`. Bare `rotate` is unchanged: the one-step rotation to a key it mints.

**`deploy --dry-run` prints the ABI.** Under the digest and the address, a row per function (parameter
types, return type, mutability) and per event, from the compiler's own ABI; `--json` carries it as `abi`.

## `strblk keys`: the keystore passphrase at rest

Every path here is opt-in: a node started without these flags reads its passphrase
from the same places in the same order as before (`--key-passphrase-file`, then the systemd credential
`sourceless-key-passphrase`, then `$SOURCELESS_KEY_PASSPHRASE`) and asks nobody anything.

| | |
|---|---|
| `strblk node --key-passphrase-prompt` | Type the passphrase at start, echo off, on standard error. Refused at once when standard input is not a terminal, so a service never hangs on it. |
| `strblk node --key-passphrase-keychain SERVICE` | macOS: read it with `/usr/bin/security find-generic-password -w -s SERVICE`, no shell, a minimal child environment, 15 s limit. Custody `os-protected`, not hardware. |
| `strblk keys keychain-store --service SERVICE` | Store it for the flag above. `security` asks for it on your terminal, so it is in no argument. An item already stored under `SERVICE` is overwritten (`-U`). |
| `strblk keys reseal --dir DIR` | Change the passphrase every Fafnir keystore directly inside `DIR` is sealed under. `--file FILE` for one file. |

`reseal` takes the old passphrase from `--old-passphrase-file F`, `--old-passphrase-keychain SERVICE`
or `--old-passphrase-prompt`, and the new one from `--new-passphrase-file F` or
`--new-passphrase-prompt` (asked twice). A passphrase is never an argument and never printed. It
refuses a new passphrase that is empty, or the same as the old when there is no plaintext keystore
to seal. It refuses a directory a running node holds (with `--file`, the directory the file is in),
a symbolic link, and on Linux and macOS a file whose owner and group it could not keep; each
resealed file keeps its owner and group. It opens every file before it writes any: one that opens
with neither passphrase stops the run with nothing written, and a file that changes during the run
stops it before that file is replaced. Interrupted, run it again with the same two passphrases; at
every moment each file opens with the old passphrase or the new one. A plaintext keystore is listed
and left alone unless `--seal-plaintext` is given; the plaintext copy made on the way is overwritten
with zeros and removed as soon as its file is proven, and one that cannot be removed is named in a
`WARNING:` line. Naming two sources for one passphrase is refused.

On Linux a TPM2-sealed systemd credential needs no flag: systemd decrypts it and the node reads it
as the credential it already knew.

## `strblk hostless serve --index-holders`: the holders the index names

Off unless named. Where `--node`, every `--holder` and every `--keeper` do not serve a
version, the gateway asks both of its nodes who announces the space (`GET /v1/holders/<space>`) and reads the
version from at most four of the `https:` doors they name. A door is asked only at an `https:` origin on port
443 or 8443 at a public name or a routed address, never at one the operator already names, and a name that
resolves to an address that is not routed is refused before a connection opens. Each door is given three
seconds an answer, the lookup three seconds, and the lookup is remembered for thirty seconds. Every manifest
and piece is checked against the root both nodes agree on; a door that fails or serves something false is not
asked again, for any space, for ten minutes, and when no door serves a piece truly the visitor is told the site
cannot be read right now (503), never that the version is bad. Every request is held to limits: each door is
sent at most four manifest requests at once and twelve a minute after that, at most eight requests are open at
once and at most 600 a minute in all, and visitors asking for one space at once share one lookup. A request a
limit refuses is not the door's failure. Every door asked sees the gateway's address. The start-up lines say
`index holders` and whether it asks them. It is off by default because each lookup sends requests to
addresses strangers named.

## `strblk space announce --keep`: a site kept findable while the command runs

On by default. After the
announcement `space announce` makes, it stays running and announces the space again about every 25 minutes,
each wait drawn afresh within 2 minutes either side so that renewers started together do not renew in
lockstep, under the thirty-minute life of a beacon. Before each one it asks the node: the space must still be
this keyring's and public, the account must still hold its STR.domain, proved, and the holder must still hold
something of the space; otherwise it stops and says why. The holder must say it holds the version the chain
anchors now, whole; otherwise that round signs nothing and the next is tried. No standing is signed after the
first announcement. Ctrl-C stops it. Each announcement says publicly that this account is online at that
moment. **`--no-keep`** announces once and exits: pass it from a script or a scheduled job, which would
otherwise never return. `--keep` is still read and means the default; naming both is refused.

## `strblk wallet reconcile`: a read-only check of names, wNFTs and locks

Asks the node for its two whole-ledger sweeps at its head (the `reconcile` read:
`reconcileDomains`, every proved name against its WNFT token, its wNFT id and the lock its class requires;
`reconcileLocks`, every name's wNFT against its name, its holder and its lock, and every wNFT id against its
name), then compares this address's own name, its wNFT and the STR locked on it. It prints the height and head
it read at, each sweep's verdict or first disagreement in the chain's words, and what differs about this
address. **It changes nothing, signs nothing and sends nothing:** every call is a read, it answers from a
watch-only file with no key, and it writes no file. The exit code is 1 when anything differs. A node that lies
about its own state can lie here too; ask a second one with `--node`. The wallet server answers the same read
at `GET /api/reconcile`.

## `strblk ar3s`: the Ar3SLang toolchain

`strblk ar3s <command> …` runs the Ar3SLang 0.3.0 command shipped beside the node in `tools/ar3slang/`, with every argument
unchanged, and exits with its exit code. A command `ar3s` does not have is refused, and so is a
build without the toolchain; neither runs anything. Each compiled file is checked against the
toolchain's SHA-256 manifest before every start. `strblk wallet deploy <file.ar3s> --arg … --dry-run`
lowers an Ar3SLang contract and digests it exactly as the two-step `ar3s emit-asgard` then
`wallet deploy` would. [Ar3SLang](AR3SLANG.md) §9 has the commands and what each refuses.
