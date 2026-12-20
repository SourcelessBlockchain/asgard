<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# The desktop app on Windows — Argo, and what you can run today

**Every claim on this page is labelled.** `MEASURED` means it was observed by running the thing
named, on Windows 11 x64, on the date given. `REASONED` means it is an argument from the code.
`NOT PUBLISHED` means the thing exists in the source tree and no download of it is offered here.

---

## 1. What the desktop app is

**Argo** is one window over the SourceLess surfaces a machine runs for itself. It starts a node,
waits until the node answers, starts the wallet and the explorer on top of it, opens a home page
that shows the realm, the chain id, the height and the genesis, and takes every one of those
processes down again when the window closes.

It computes no state of its own, validates no block itself, holds no key and renders no surface of
its own. The node does the validating; the wallet makes and holds its key **in the page**, through
the browser engine's own cryptography, and no process ever receives it. Argo is the sequence and the
lifetime around them.

| part | what it does |
|---|---|
| the node | joins one chain, validates every block it receives, relays, and serves the wallet and explorer over loopback |
| the wallet | holds an identity and moves value. The key is made in the page and stays there |
| the explorer | reads the chain this machine follows. Read-only |
| the home page | one screen: realm, chain id, height, genesis, and a card per surface saying whether it answers |

Every surface binds `127.0.0.1` only, on a port the operating system hands out, so nothing Argo
starts is reachable from another machine and two copies never collide on a port. `REASONED`, from
the supervisor's port allocation and the loopback binds it passes.

## 2. Follower mode — what the app's node does and does not do

On Asgard the app's node runs as a **follower**: it is started with `--block-interval 0`, which
means it validates and relays every block and **seals none**. That is the default for every realm
except the development one, and an explicit `--block-interval` still wins. `REASONED`, from the
supervisor.

A follower is a full participant in checking the chain: every block it accepts has passed the same
acceptance rules a validator applies, and a block that fails them is refused here too. What it is
not is a block producer. Only the validator set named in Asgard's genesis can seal a block, and no
download makes a machine one of them. A production node told to seal
without one refuses to start rather than sitting at one height looking healthy, so the follower
default is what lets the app start at all.

The node checks the genesis before it opens a socket. Asgard's genesis is a file, not part of the
build, and its hash is pinned in every build:

```text
1cf8655125cc1bbbc0ca06a491f53775499785c349b4d0f5748d5ea170e517bf
```

A different file is refused and the node says why. That check does not depend on this page, its
certificate, or the host serving it.

## 3. What is published, and what is not

**The Argo installers for Windows and Linux are published, unsigned.** Since 2026-12-18 the
download page offers the Windows (NSIS) and Linux (`.deb`, `.AppImage`) installers under *Desktop
app*, with their sizes and SHA-256 digests. None carries a code signature: no Authenticode on
Windows, no signed package repository on Linux. The macOS image is still `NOT PUBLISHED`: without an
Apple Developer ID it cannot be notarized. See §6 for what a download can be checked against.

**What IS published for Windows** is the four standalone executables under `bin/windows-x64/`,
each carrying its own Node runtime, so nothing has to be installed first. Together they are exactly
the three processes Argo starts, and §4 runs them by hand.

| file | what it is |
|---|---|
| `strblk.exe` | the whole command line: node, wallet, explorer, genesis, keys |
| `sourceless-node.exe` | `strblk node`. `--network` is required |
| `sourceless-wallet.exe` | `strblk wallet serve`. Double-clicked, it opens the wallet in its own window |
| `sourceless-explorer.exe` | `strblk explorer`, read-only |

## 4. Running it on Windows with the published executables

Download into one folder, from the same page: the four `.exe` files and the `SHA256SUMS` under
`bin/windows-x64/`, plus `asgard-genesis.json` from the top of the page.

**Check the bytes first.** In PowerShell, in that folder:

```powershell
(Get-FileHash .\strblk.exe -Algorithm SHA256).Hash.ToLower()
Select-String -SimpleMatch strblk.exe .\SHA256SUMS
```

The two hex strings must be identical (`Get-FileHash` prints capitals, hence the `ToLower()`).
Repeat for each `.exe` you downloaded. Then check the genesis is Asgard's, with the executable you
just checked:

```powershell
.\strblk.exe genesis --identity --genesis .\asgard-genesis.json
```

It prints the genesis hash; it must begin `1cf8655125cc1bbb`.

**Start the follower node**, in its own PowerShell window. The data directory is yours to choose;
the one below keeps it in your profile, out of the download folder:

```powershell
.\sourceless-node.exe --network asgard --genesis .\asgard-genesis.json `
  --block-interval 0 --dir "$env:LOCALAPPDATA\SourceLess\asgard-follower"
```

With `--network asgard` and no `--peers`, the node dials Asgard's published seeds, which are built
into the executable and are the same seven as `asgard-seeds.txt`, and it says that it did.
`--peers` replaces them with a list of your own. The node's JSON-RPC answers on `127.0.0.1:8083`
and its read-only operator endpoint on `127.0.0.1:8081`.

**Its key at rest.** On first start the node makes its own network identity and, unless
`SOURCELESS_KEY_PASSPHRASE` is set in that window, stores it unencrypted and prints a banner saying
so. To have it sealed from the first start, set it before the command, and set the same one before
every later start:

```powershell
$env:SOURCELESS_KEY_PASSPHRASE = '<a passphrase you will not lose>'
```

There is no recovery for a lost passphrase; deleting the directory and starting again is the
remedy for a follower, since its identity is not a seat.

**Then the wallet and the explorer**, each in its own window:

```powershell
.\sourceless-wallet.exe --node http://127.0.0.1:8083
.\sourceless-explorer.exe --node http://127.0.0.1:8081 --network asgard --genesis .\asgard-genesis.json --port 8790
```

The wallet opens its own window; the explorer is at `http://127.0.0.1:8790`. Close each window, or
press Ctrl-C in it, to stop that process.

`MEASURED, 2026-10-26`, Windows 11 x64, with the executables built for this release and these
commands (and only `--dashboard-port` added, because the default one was taken on that machine): the
node reported Asgard, genesis `1cf8655125cc1bbb…`, and the seven built-in seeds, and reached height
4,694 about a minute after starting; the wallet and the explorer both answered `200`. With
`SOURCELESS_KEY_PASSPHRASE` set, the node reported its key custody as sealed.

**Windows SmartScreen** may warn on first run, because the executables carry no publisher
signature. The digest check above is what tells you the file is the one published here; the
warning is about the missing signature, which is real, and not about the file.

### With the source tree: Argo itself

Anyone holding a checkout of the source can run the whole app with one command, from the
repository root, after `npm ci` and `npm run build` under Node 22:

```powershell
node app/desktop/tiphys.mjs --network asgard --genesis launch/asgard-genesis.json
```

It opens the home page in a Microsoft Edge app window — no tab strip and no address bar — and
closing it stops all three processes. `--no-open` serves without a window; `--help` lists every
flag.

`MEASURED, 2026-10-26`, Windows 11 x64, Node 22: that command came up on Asgard with chain id
**1313** and genesis `1cf8655125cc1bbb…`, the wallet, the explorer and the home page all answering,
and the node running with `--block-interval 0` on the built-in seeds. It had synced 4,096 blocks
after two and a half minutes. `POST /quit` on the home page stopped the node, the wallet and the
explorer together. How long a first sync of the whole chain takes was **not** measured.

## 5. Where the data and the logs live

| what | where |
|---|---|
| the node's chain and identity | the `--dir` you give it. Argo's default is `.sourceless\argo` inside the source tree |
| the unpacked runtime of a standalone `.exe` | `%LOCALAPPDATA%\SourceLess\runtime\<payload hash>\`, written once on first run and reused. Deleting it is safe: the next start rebuilds it |
| logs | **the console.** The node, the wallet and the explorer print to the window they run in; nothing is written to a log file. Argo keeps the last lines of each process and prints them if one of them exits while the app is running |

`MEASURED, 2026-10-26`: after a run of two and a half minutes, the node's directory held
`chain\` (`blocks.ndjson`, `blocks.idx` and `snapshot.json`, about 13 MB for the 4,096 blocks it had
synced by then), `peer-book.json` (the peers it reached, kept across restarts), `identity.json` and
an `audit` directory. While the node runs there is also a `.cerberus.lock` lease file, removed when
it stops cleanly. **`identity.json` is the node's network identity, not a seat key**, and confers
no right to seal; deleting the directory resets the follower, and it syncs again from its peers.

Two copies of a node cannot share one directory: the lease file refuses the second. Give each
running node its own `--dir`.

## 6. What it does not do

- **It does not produce blocks**, and nothing on this page makes it. See §2.
- **It holds no key on your behalf.** Close the wallet tab and a key you did not export is gone.
- **It carries no code signature** on Windows or anywhere else: the operating system cannot name a
  publisher for it. What can be checked is the **release manifest**. `SHA256SUMS` at
  `https://asgard.xplstr.org/get/` is signed (`SHA256SUMS.sig`) by a key held off the download host,
  and the keys allowed to sign it are published in this repository, on a different host, in
  [`release/allowed_signers`](../release/allowed_signers), which also gives the `ssh-keygen -Y verify`
  command. The manifest covers the download page and the install scripts, and they carry the digest
  of every installer and binary they offer. A download that matches those digests is the file the
  release key's holder published; it is still not a publisher identity the operating system knows.
  The genesis pin remains the independent check on the chain itself.
- **It does not run on a phone.** A node needs a process the mobile platforms do not let an app
  start; a mobile app would be the wallet and the explorer against somebody else's node.

---

*SourceLess is the work of Alexandru Marius Stratulat and the SourceLess Team.*
