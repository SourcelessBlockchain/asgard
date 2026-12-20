<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# Using it — a wallet, a name, and what the lock is for

For somebody who has the program and wants to use it. Not a developer guide: there is no `git
clone` here and nothing to compile. Run it yourself is the one that starts at a
clone, and [How it works](HOW_IT_WORKS.md) is the one that explains the system.

**Which network this applies to.** Everything below was written and measured on a local chain and on
the [Midgard testnet](TESTNET.md). **[Asgard](MAINNET.md), the mainnet, launched on 2026-10-05**, and
what came with that launch and what did not is on that page; read it before you hold value there.
Nothing you do on a testnet is worth anything, and that is the right place to make your first
mistakes. *Corrected 2026-10-29: this paragraph said "there is not one — Asgard has not launched".*

---

## 1. Two shapes of wallet, and which one you want

```sh
strblk wallet serve
```

That opens a **browser wallet in a window of its own**, and the important part is in the help
text: *"This process never sees a key: the window makes it, holds it and signs with it."* The key
lives in the tab. The program serving the page cannot read it.

The other shape is the command line — `strblk wallet create`, `send`, `balance` — which holds a
key in a file sealed with a passphrase. Use it when you are scripting, or on a machine with no
browser.

Most people want the first one. The rest of this page uses the command line because it is what can
be written down.

The browser wallet is also hosted at `https://wallet.xplstr.org`, with nothing to run. It is the same
page, and it opens more than one way: in a tab, in the side panel of **Hnoss**, the browser extension,
and installed as an app from the browser's install control or the wallet's Install button. Each way is
the same code and the same key. Hnoss is a read-only prototype: it holds no key, signs nothing, and is
installed by hand from the download page's *Browser extension* section.
Identity and the wallet §6.6 says
what may frame the wallet and what the extension can ask of it.

Once the wallet is open, its home screen is a dashboard: **Wallet Light** (balance and activity at a
glance) or **Wallet Pro** (the full board). Three controls in the top bar each do one thing: *Light /
Pro* switches the dashboard, *Widgets* arranges what it shows, and the swatch button changes the look
of every SourceLess page. None of them closes the wallet or asks for the password again.

---

## 2. Make a wallet, and decide about the recovery phrase now

```sh
strblk wallet create --words
```

`--words` derives the key from a **24-word recovery phrase, shown once and never again**. It is
opt-in at creation and cannot be added afterwards — a wallet made without it can be backed up as a
file and cannot be rebuilt from words.

Write the phrase down on paper. Not a screenshot, not a password manager you have not tested
restoring from, not a photo. Anyone who reads it holds everything the wallet holds.

To rebuild later:

```sh
strblk wallet create --from-words
```

One phrase opens many accounts, numbered from 0. Account 0 is the one a phrase has always opened
and the one you get by default. `--account N` (with `--words` or `--from-words`) opens account N
instead. The number is part of what you keep: restoring account 3 takes the words **and**
`--account 3`, because without the number the words open account 0, which is a different address.

There is also `strblk wallet backup <file>` and `restore <file>`, which move the sealed vault
itself. That is a different thing from the phrase: a backup is a file you must keep safe, and a
phrase is something you can memorise or split. Have at least one of the two before you hold
anything.

---

## 3. Get a name, and understand what it costs

An address is a long hex string. An **STR.domain** is a name that resolves to it, and on this
chain it is also your identity — one domain per wallet, enforced.

```sh
strblk wallet find STR.yourname     # available, booked, held, cooling, or barred?
strblk wallet book STR.yourname     # reserve it. A booked wallet may RECEIVE and nothing else
strblk wallet mint                  # lock the STR and mint the wNFT
```

**The lock is 1,000 STR and it does not release.** Not a fee, not a deposit you get back by
waiting. The only ways out are:

| | |
|---|---|
| `burn` | Destroys the name, returns the lock, **30-day cooldown** and the burning address is **permanently barred** from registering that name again. It may hold another name. *Corrected 2026-11-26: this read "from holding a name again".* |
| `sell`, closed by the buyer's `buy` | Moves the name to the buyer. The chain releases the seller's lock to the seller, and the buyer posts a lock of the same size, on top of the price |
| `relinquish` | Starts a 30-day lapse. Refunds nothing and frees nothing yet — the lock and the name stay with you until a `lapse-burn` settles it |

That cost is deliberate and it is what the rest of the system is built on. A ring signature hides
you among other holders only if being a holder is expensive; one wallet is one person only if a
second identity costs another 1,000 STR. Identity and wallet is the
full argument.

`--business` locks 5,000 STR instead and carries a business's identity; a paid hostless space is
meant to be owned by one. Any proved name, personal or business, may publish a free public hostless
site (see `docs/HOSTLESS.md`).

---

## 4. Move value

```sh
strblk wallet balance               # every ledger, locked and available kept apart
strblk wallet send STR.someone 10
strblk wallet status <txid>         # 'unknown' is an answer, not a failure
strblk wallet history
```

`status` names one of four payment states, each with what it promises and what it does not:
**Seen** (a node holds it in its queue; no block yet), **Included** (a block carries it; a competing
branch can still replace that block), **12 blocks deep** (the depth this chain treats as settled; a
count of blocks, not a signature quorum) and **Safe for value** (600 blocks deep: what to wait for
before shipping goods against a payment).

`balance` separates **locked** from **available** on purpose: your 1,000 STR domain lock is yours
and is not spendable, and a wallet that showed one number would be telling you that you have money
you cannot move.

---

## 5. Before you need it: rotation and recovery

**Read this section before you hold anything you would miss.**

If you believe your key is exposed:

```sh
strblk wallet rotate
```

This moves the account's authority to a new key. **The domain, the wNFT, the lock and every balance
follow it**, and the old address is retired permanently — it can never be credited again on any
ledger and can never hold a name. Your name does not change; the address behind it does.

Run it on a device you trust. If your wallet is in a browser, open it there first with
`strblk wallet create --from-words` (§2), and add `--account N` for any account but account 0.

**What it costs: your old 24 words no longer open the account, and there are no new words.** The new
key is fresh and no phrase produces it. Make a backup of the new wallet file with
`strblk wallet backup`, and keep the backup and its passphrase.

**What it refuses.** The chain refuses a rotation while STR is locked for anything but the domain (a
validator bond). Withdraw that first.

**What stays behind** at the retired address: hostless spaces you own, an STR.talk inbox key,
delegations you gave, and anything a contract holds against the old address. The command prints all
of this before it asks for `yes`.

That is the design worth understanding: a compromised key does not cost you your identity. It
costs you the address, and the name a counterparty knows still resolves — to the new one.

What rotation cannot do is help you if you have lost the key and have no phrase and no backup.
There is no administrator to write to.

---

## 6. The rest of what the same program does

No extra downloads. The binary that holds your wallet is also the node and every surface:

| | |
|---|---|
| `strblk explorer` | XPlorer — follow the chain as your own read-only node |
| `strblk space` | Hostless — put a file in a hostless space, control who may read it |
| `strblk talk` | STR.talk — messages no validator can read |
| `strblk contract template` | The contract templates in this build: list them, print one to edit |
| `strblk wallet deploy` | Compile and deploy a contract; prints its address. `--dry-run` signs nothing and shows the digest and the address |
| `strblk wallet vote` | Cast a governance ballot as your STR.domain |
| `strblk wallet delegate` | Let another address spend from yours, capped and time-boxed |
| `strblk node` | Run a full node |

[Contract templates](CONTRACT_TEMPLATES.md) covers the 16 that ship — tokens, NFTs, vaults,
multisig, vesting, escrow, timelock, a DAO treasury.

**Host a website.** A proved STR.domain, personal or business, may publish a free public website in a
hostless space, from the browser wallet's Hostless tab or with `strblk hostless site`.
[Hostless](HOSTLESS.md) is the step-by-step guide, with what a hosted site can and cannot do and the
limits.

**Talk to someone.** STR.talk sends end-to-end encrypted direct messages and private-room messages
between STR.domains, and has open rooms that are signed, readable by anyone.
[STR.talk](STR_TALK.md) covers unlocking, the inbox key, the commands and the honest limits, starting
with the fact that there is no forward secrecy yet.

---

## 7. What can go wrong, said plainly

**Losing the phrase and the backup loses everything.** There is no recovery path that does not go
through one of them.

**A booked name is not a held name.** `book` reserves it and lets you receive; until `mint`
succeeds you have no wNFT and no identity, and the reservation is not forever.

**`relinquish` refunds nothing immediately** and is easy to mistake for `burn`. Read what each
prints before confirming.

**Verify what you downloaded.** Downloads §3 states how weak the integrity story
currently is, in its own words. On macOS the binary is unsigned and your operating system will say
so; §2 covers that.

**A testnet is worth nothing.** Midgard's keys come from a published seed. Anyone can derive them.
Use it to learn, and do not put anything on it you would mind losing.

---

## 8. Where to go next

| | |
|---|---|
| [Is there a mainnet yet](MAINNET.md) | The honest answer, and what launch will need |
| Identity and wallet | Why the lock, the wNFT and rotation work the way they do |
| [The testnet harness](TESTNET.md) | A network to practise on |
| [Hostless](HOSTLESS.md) | If you want to host a website on your STR.domain |
| [STR.talk](STR_TALK.md) | If you want to talk to someone by their STR.domain |
| [Deploy a smart contract](DEPLOYING_CONTRACTS.md) | If you want to build |
| Install a node | If you want to run one |

---

*Created by Alexandru Marius Stratulat and the SourceLess Team.*
