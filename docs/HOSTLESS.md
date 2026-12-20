<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# Hostless: your own hosting space, and a website on your STR.domain

**Hostless is your own dedicated hosting space, encrypted by the chain and distributed by the
network.** In plain terms, your content is encrypted on your own device, before it leaves it. The
chain records who may read it. The holder nodes that keep it get only the encrypted pieces. Today one
machine holds public content; more keepers are being added.

This page is for somebody who holds an STR.domain and wants to put something in a hostless space,
usually a website. It is not a developer guide. [Using it](USING_IT.md) covers getting a wallet and a
name, and [How it works](HOW_IT_WORKS.md) §10 explains how the mechanism fits the rest of the system.

**What is live today, said before anything else.** Hostless spaces, the records that govern them and
the `strblk space` / `strblk hostless` commands are part of the shipped build. Since 2026-11-18:

- **The wallet's Hosting card is on** at [wallet.xplstr.org](https://wallet.xplstr.org), connected to the network's holder
  node. Publishing a site there works now.
- **The public gateway runs**, sandboxed, behind the address `https://hostless.xplstr.org/STR.<name>/`.
  That address answers once its DNS record exists, which is the owner's step; until then the card
  says so, and the site is already held and anchored on the chain, waiting for its address.

---

## 1. What a hostless space is

A **hostless space** is one place on the network that holds your content. It has an id of 40 hex
characters, derived from the address that created it and a name you chose, and it belongs to that
address.

| What | Where it is |
|---|---|
| Who owns the space, which STR.domain it is published under, who may read it, its price | **On chain**, in signed records anybody can read |
| One digest of the content, the *content root* | **On chain**, so a reader can check every piece against something no peer can restate |
| The content itself | **Off chain**, encrypted, in fixed 256 KiB pieces on the holder nodes that keep it |
| The key that opens it | **Of a private or dedicated space: on your machine.** It never reaches a holder. Of a public, free space: anyone can derive it from the space id, by design (§2) |

A holder is a node that has agreed to keep content. A validator seat never holds content: the seats
that seal blocks refuse it. A holder that stores your pieces cannot read them unless
the space is public, and §2 explains that exception.

Each change you make to a space is one signed record. Each new version of its content is a new
*epoch*: a fresh content root on chain, and a fresh set of encrypted pieces on the holder.

---

## 2. Public and private spaces

A space has one of three visibilities, chosen when it is created:

| Visibility | Who can read it |
|---|---|
| `private` (the default) | You alone. It is never announced and has no readers to name |
| `dedicated` | The readers you name, each by STR.domain or by address. Nobody else |
| `public` | Anybody, or anybody who pays its price if you set one |

**Private and dedicated spaces are where the encryption does its work.** Their key is made on your
machine. For a dedicated space it is sealed separately to each reader's own published key. The holder
keeps pieces it cannot open, and the chain records only *who* may read, never *what*. Removing a
reader stops their next read. It cannot reach what they already fetched, which is why
`strblk space rotate` exists: it mints a new key and re-seals the content for the readers who remain.

**A public, free space is readable by anyone, by design.** Its key is derived from its space id, so
anybody who knows the id can open it. The content is still sealed into pieces and checked against
the root on chain, so nobody can alter it in transit. But nothing in a public space is secret, and
the wallet makes you confirm that before it publishes one.

**A website is a public, free space.** The rest of this page is about that case.

---

## 3. What you need before you start

- **A proved STR.domain**, personal or business. Any proved name may publish a free public site.
  Getting one is [Using it](USING_IT.md) §3.
- **Your site as a folder of files**, with an `index.html` at the top. That page is the front page.
  A folder's own `index.html` is what its address shows.
- **The limits in §8.** At most 512 files, 4 MiB per file and 16 MiB for the whole site. A holder on
  default settings keeps about 4 MiB per account.

---

## 4. Host a website from the browser wallet

This is the way most people will want. The whole site is packed and sealed **in your browser tab**,
and you sign one record. The program serving the page never sees your key.

1. **Open the wallet and unlock it.** The Hosting card stays disabled while the wallet is locked.
2. **Open the Hostless tab** in the side bar, and find the card headed **Hosting**. It reads:
   *"A public website for your STR.domain, from a folder you choose. This tab packs and seals it,
   you sign one record, and it is uploaded to the holder this wallet is connected to. Free, and
   readable by anyone."*
3. **Check the line under it.** When everything is in place it names your site and its address:
   *"A public website for STR.yourname, readable by anyone at"* and then
   `https://hostless.xplstr.org/STR.yourname/`. Two other answers are possible, and each says what
   is missing:
   - *"This wallet is not connected to a hostless holder, so it cannot publish a site here. Its
     operator connects one with --hostless-node."* The wallet you are using has no holder to upload
     to.
   - *"A public website is published under your STR.domain, and this account holds no proved name
     yet. The Identity tab registers one."*
4. **Choose your files** with **A folder** (the usual choice) or **Or single files**. The card counts
   what you picked: *"{count} files, {bytes} bytes."*
   - Files and folders whose names start with a dot are left out, and the card says how many.
   - If there is no `index.html` at the top, it warns you that the site's address will show no page
     until a visitor names a file.
   - A pick over 512 files or 16 MiB is refused before anything is read.
5. **Press Review this site.** The tab packs the files into one site bundle and seals it. Nothing
   has been signed yet. The review is headed *"You are publishing a public website for
   STR.yourname"* and lists what your signature will cover:

   | Row | What it shows |
   |---|---|
   | hostless space | the space id your site lives in |
   | name | your STR.domain |
   | who may read it | public, readable by anyone |
   | price | free |
   | record | `oort-create, record 0` the first time |
   | content root | the root your signature commits to |
   | what the root commits to | the number of files and bytes, and how many 256 KiB pieces they seal into |
   | public address | where the site will be read |

   Below the rows it states what publishing gives away and what it costs. Read them: every file
   becomes readable by anyone, and the record puts your name, the space and its root in a block. A
   public, free space stays public and free for its whole life, and no record can make it private
   or priced later.
6. **Tick the box** *"I understand that everything in this site is public, readable by anyone, and
   that what was read cannot be recalled."*, then press **Sign and publish**.
7. **Keep the tab open while it works.** The progress line walks through each step:
   - *"Handing the signed record to the holder…"*
   - *"Waiting for a block to carry the record: {seconds} s of at most {limit} s."* The upload starts
     only once a block carries the record. That is usually within a minute or two.
   - *"Uploading sealed chunk {done} of {total}…"*
   - *"Asking the holder to announce the site to its peers…"*, then *"Asking the holder what it now
     holds…"*
8. **Done.** The card says *"Published. The holder holds every one of the {chunks} sealed chunks
   under root {root}."* and gives the site's address. If it says instead that the holder does not
   yet hold the whole site, publish again to fill what is missing.

If no block carries the record in time, or the upload stops, the card says so and keeps the record and
the sealed pieces in its window. **Continue the upload** finishes it without signing another record.

**Where your site lives.** The wallet publishes into the space named `site`, created by your address.
Every account has exactly one such space, so it is always the same space, and the gateway finds it
from your STR.domain alone.

---

## 5. The same thing from the command line

The command line does the same work with a keyring file on your machine instead of a browser tab.
`strblk hostless` takes every `strblk space` verb unchanged, flag for flag, and adds `site`, `sites`
and `keep-site`.

**Make a keyring from the same 24 words as your wallet**, so the space belongs to the address that
holds your STR.domain:

```sh
strblk hostless init --from-words          # add --account N if your name is on account N
```

The words are asked for, never typed on the command line. The keyring is sealed under
`SOURCELESS_KEY_PASSPHRASE` when you set one, and `init` refuses to write it in the clear unless you
pass `--insecure-plaintext`. It holds every hostless space key you make, so keep it like a wallet
backup.

**Create the site space once**, public and free, under your name:

```sh
strblk hostless create --name site --domain STR.yourname --visibility public --node <holder URL>
```

It prints the space id. `--name site` with no `--salt` is the space the gateway serves for your
domain, the same one the browser wallet uses.

**Publish a folder into it:**

```sh
strblk hostless site --space <space id> --dir ./my-site --node <holder URL>
```

| Flag | What it does |
|---|---|
| `--space ID` | The public, free space the site goes into. Required |
| `--dir DIR` | The folder the site is in. Its `index.html` is the front page. Required |
| `--node URL` | The holder to upload to. Default `$SOURCELESS_RPC`, then a node on this machine |
| `--keyring FILE` | Default `.sourceless/spaces.json`, or `$SOURCELESS_SPACE_KEYRING` |
| `--timeout MS` | How long to wait for a block. Default 600000, ten minutes, as the wallet |
| `--replace` | Publish although an earlier version of this space is unfinished |
| `--no-announce` | Do not ask the holder to announce the site to its peers |
| `--standing-life L` | Also sign a standing for the site, good for `L` (`90m`, `12h`, `7d`; at most 14 days), for a holder that renews its own announcement. None is signed unless you name `L` |
| `--as-domain` | Sign the publish request as your STR.domain rather than your address |
| `--json` | The answer as JSON, including the paths the site is served at |

Before anything is sealed, `site` asks the node about the space and refuses one that is not public
and free, because the gateway would serve none of it. It then packs the folder into one bundle,
which goes through the unchanged `space put`. It prints the number of files, the bundle's size and
the gateway paths: `/STR.yourname/` for your domain's site space, `/s/<space id>/` always, and
`/r/<content root>/` with `--json`.

Three differences from the wallet are worth knowing:

- **The command line packs every regular file, hidden ones included.** The wallet leaves out names
  that start with a dot. Symbolic links are refused.
- **The node you upload to must be the holder the gateway reads from.** A site uploaded to a holder
  the gateway does not read from is published and anchored on chain, but the gateway does not find
  it there. The address of the holder behind hostless.xplstr.org is not published on this page. Until
  it is, publish from the browser wallet, or run your own gateway beside your own holder (below).
- **Keep to one tool per site.** The command line can update only a space whose key is in its own
  keyring, which means one it created. A site first published from the browser is updated from the
  browser.

**Running a gateway of your own.** `strblk hostless serve --node <holder> --cross-check <second
node>` runs the same read-only gateway beside a node you operate, on 127.0.0.1:8630 by default.
`strblk hostless help` lists its options. It is never a validator seat, and it holds nothing on
disk.

**Staying findable.** Other nodes learn who holds a public site from an announcement that you sign
and the holder passes on. One announcement lasts thirty minutes. `site`, `put`, `resume`, `import`
and `rotate` each send one. After that, `strblk hostless announce --space <space id> --node <holder>`
signs a fresh one for the version the chain names now, and signs no chain record. It then stays running and signs another about every 25 minutes, until you stop it, the name lapses or the
holder no longer holds the site; `--no-keep` signs one and exits, for a script or a scheduled job
(*Honest limits*, below). With `--standing-life L` it also signs a longer
standing, which a holder whose operator turned on `--standing-announce send` keeps renewing by
itself for as long as `L`, at most 14 days. No standing is signed unless you name `L`. A holder that
does not take standings says so, and the thirty-minute announcement is sent all the same.

**My sites.** `strblk hostless sites --node <holder> --cross-check <second node>` lists every space
your keyring created: the content root the chain names now, how many addresses answered for it just
now, and until when it is announced. The command chooses three pieces at random. A node must serve
each one with its path to the root the chain names. A keeper named with `--keeper <URL>` (as often as
you like) must hash each one under a number made for this request. Each address that does so counts
once, however many names or URLs it answers under, because the id a node or keeper gives is its own
word. The address is the one the connection actually reached when the answer came back, not what a
name looked up to beforehand. Every IPv4 address counts on its own, an IPv6 address counts by its
/64, and every address of your own machine (127.0.0.0/8, `::1` and their IPv4-mapped forms) counts as
one. A holder whose answers came back from no known address, or from more than one, is listed and not
counted. A node that only says it holds the site, a node that is only announced, and a keeper that
repeats an earlier answer are listed and not counted. When the two nodes name different roots for a
space, nothing is counted for it. `--announce` first signs a fresh thirty-minute announcement for
each of your public sites, as `announce` does.

What an answer shows is that the pieces could be produced at that address when it was asked. It
does not show that the address keeps a copy. A holder that fetches the pieces from somewhere else as
it is asked answers the same way. A holder that keeps only a fraction f of the pieces answers for
three of them with a chance of about f³. Two addresses that answer are not proved to be two copies.

**Who answered, where it signs.** A keeper of this build signs its answer with the key its id names,
and a node of this build signs a proof of the three pieces with its own node keys, under a number
`sites` made for this request (the number also chooses which three pieces, so asking for the proof
costs the node no extra request). Where the signature holds, the holder's id is proved, and `sites`
reports how many proved ids answered (`verifiedIds`) beside how many addresses did. It is a second
count, never a replacement: one machine can hold several ids, and can pass on another holder's
signed answer from its own address. A keeper or node of an earlier build answers without a
signature; it is still counted by its address, listed as answered with its id unverified. A
signature that does not hold under the id it names is not counted at all. A node's proof is signed
on an Aegis surface of its own (`hostlessProof`), so it can stand for no other kind of signature.

Proving costs a node a hybrid signature and about 768 KiB of hashing (about 5 ms, measured), so a
node makes at most 4 a second for everybody together and 1 a second for one address (a burst of 8
and 3). Past either it answers `proof: null` and `busy` at once, and `sites` then lists that node as
answered with its id unverified; run it again a few seconds later to have it proved.

**Who holds it, asked of the network.** The holders asked to answer are the two nodes you name and
the keepers you name. Where a node you name runs `--who-holds`, `sites` first asks it to ask its
peers who holds each of your public sites (at most 16 in one run), waits once, at most 5 seconds,
and lists the holder ids that turned up (`whoHolds.found`, and among *announced by*). They are not
counted: an id says nothing about an address an answer could come back from. A private site is never
asked about, because the question tells peers who is interested. A node that does not run
`--who-holds`, or is of an earlier build, is listed with why it was not asked. Asking makes the node
send to its peers, so `spaceHolders { whoHolds: true }` is priced as a write, and `sites` sends it only
to a node whose plain `spaceHolders` answer says `runsWhoHolds: true`; one address may have a
node ask 16 times at once and then once every two seconds (`busy` past that); and such asks never fill
the last 4 of Goldstone's 16 asks in flight, which stay for the node's own fetches.

**Keeping a site at a keeper.** `strblk hostless keep-site --space <space id> --keeper <URL> --node
<holder> --cross-check <second node>` first asks both nodes about the space. They must name the same
chain, creator, root, visibility and price, or nothing is staged or signed. It refuses when
`--cross-check` is missing, when it names the same origin as `--node`, and when the two answer over
the same address and port, whatever their URLs. A node is named by its origin; a URL with a path is
refused. Two nodes on one machine are one witness, counted the way `sites` counts them, so they are
refused too. If you run both nodes on your own computer and accept that they are one witness, add
`--one-machine`. It is accepted only when both nodes are on this machine, and the output then says
the cross-check was one witness. It also refuses a space your keyring did not create, before it
contacts the keeper. It then reads the version from the holder and checks
every piece against the root. Next it opens a session at the keeper as the space's creator, sends the
pieces the keeper does not have, and signs a keep-list for that version.

Of what the keeper says it holds for the space, only lists your keyring signed, for this chain and
this space, are believed. Anything else is ignored, and the output says how many such statements
there were. A signature never expires, so a keeper could hand back an older list your keyring really
signed, one that named a part or a version you have since dropped. For that reason your keyring
keeps a mark for each space: the serial and digest of the last list `keep-site` signed, written after
the keeper took it. The parts and kept versions of the keeper's newest list are named again only
when that list is the one at your mark, and only when no withdrawal you signed is newer. Otherwise
nothing is carried, and the output says why and gives that list's serial and issued date. The first
`keep-site` for a space carries nothing, because there is no mark yet.

**This means keep-site can drop parts you signed elsewhere.** It carries only from the list at this
keyring's mark. Parts and kept versions you signed in the browser, or signed at another keeper since
your last `keep-site` here, are not named in the list it signs. The keeper then lets them go after its
release window. When that happens, the command prints a WARNING line before anything else, naming
how many parts and kept versions are affected. If you want them kept, sign them again from the tool
that made them.

A higher serial the keeper says it has held is answered with one above it, at most three times in
all. Each time it must not be below the one sent, and not more than 10,000 above any serial your
keyring knows. The new serial is always above your mark. Otherwise the command stops, says which
limit stopped it, and signs nothing more. The output says when the version the keeper had in force
is let go after its release window, and when a withdrawal you signed is overridden by the new serial,
even if the keeper still shows the withdrawn list as in force. It says when the length sealed in a
private space could not be checked because your keyring holds no key for it.

The command signs no chain record and no standing. How long a standing should live by default has
not been decided, so this command does not choose. Run it again after you publish a new version; if
the keeper already keeps the current version, nothing is signed or sent.

**Every address is https.** `sites` and `keep-site` accept plain `http://` only for a node or keeper
on your own machine: `localhost` (reached as 127.0.0.1), an address in 127.0.0.0/8, `::1`, or one of
these written as IPv4-mapped IPv6. Any
other host must be `https://`. That covers `--node`, `--cross-check` and `--keeper`. A plain http
address for another host is refused before any request is made, because it would send your session
and your sealed pieces unencrypted. Every answer from a node or keeper is read up to 2 MiB and no
further. A request may take 10 seconds in all for a node and 30 seconds for a keeper, connecting and
reading together, so an answer that trickles in slowly is cut off. Your keyring is locked only while
`keep-site` reads it at the start and while it writes the mark at the end, never while it waits on a
node or a keeper. Control characters are removed from anything a node or keeper wrote before it is printed.

---

## 6. The public addresses

The public gateway is at **`https://hostless.xplstr.org`**. As the start of this page says, its DNS
record does not exist yet, so these are the addresses sites will have:

| Address | What it serves |
|---|---|
| `https://hostless.xplstr.org/STR.yourname/` | The current version of STR.yourname's site. `/STR.yourname/about/` serves `about/index.html` |
| `https://hostless.xplstr.org/s/<space id>/` | Any public, free space by its id, including one that is not a domain's site space |
| `https://hostless.xplstr.org/r/<content root>/` | One exact version, by its content root. A current version, or an earlier one: one the gateway still has in memory, or one its creator's signed records anchored and a keeper or a node holder of this build still keeps (§9). Browsers may keep an answer for five minutes |

**What the gateway checks before it sends a byte:**

- **It asks two nodes, not one.** Every chain fact is asked of the holder it reads content from and of
  a second node: who holds the domain, that they proved it, and the space's visibility, price,
  published domain and content root. If the two disagree on any of them, it answers 503 and names the
  field. It never picks between them.
- **It serves a domain's site only** when the domain's proved holder is the space's creator, the space
  is public and free, and the space names that same domain.
- **It verifies before it opens.** Each piece is checked against the content root on chain before it
  is decrypted, and each file in the bundle is checked against its own digest before it is served.

The gateway is a client of the nodes and nothing more. It adds no record, no rule and no RPC method,
and it runs beside a node rather than inside one. It runs as its own sandboxed system user, reaches
only the two nodes on its own machine, and its only key is a reader key made in memory when it
starts. That key is never written to disk.

---

## 7. What a hosted site can and cannot do

**A hosted site is a document to look at. It is not an application.** The gateway enforces that on
every answer, whatever the page says about itself:

| A site can | A site cannot |
|---|---|
| Show HTML pages, styled by its own CSS | **Run a script.** No JavaScript runs, ever. `.js` files are served as plain text |
| Show its own images, fonts, audio and video | **Submit a form.** Forms are switched off |
| Link to other pages, on the site or elsewhere, in the same tab or a new one | **Connect anywhere.** No fetch, no WebSocket, nothing that phones home |
| Offer a PDF, which is served as a download. Link it with `target="_blank"`: a browser drops a download a sandboxed page starts in its own tab | Load an image, font or stylesheet from another site |
| | Open a popup by itself, be framed by another page, keep cookies or local storage |
| | Use the camera, microphone, location, payments or any other browser permission |

Every answer carries a Content-Security-Policy that sandboxes the page, with one exception (a link a
visitor clicks may open a new tab, and that tab gets no hold on the page), and `script-src 'none'`, plus `nosniff`, `no-referrer`, a cross-origin opener policy and a policy that
denies framing. A page's own styles, images, fonts and media are marked readable across origins,
because a sandboxed page has no origin of its own and a browser would otherwise refuse it its own
parts. That was measured in a real browser on 2026-11-22, and a browser test now holds it.

That has a price, stated. Another site may show your images or your stylesheet, and a page open in
somebody's browser elsewhere can spend that person's own budget at the gateway and see that it was
spent. It learns that they have been reading something here, never what, and it reaches nobody else.
What anybody can draw is bounded in bytes: by default 2 MiB a second to one address with 64 MiB at
once, and 16 MiB a second to everybody together with 256 MiB at once. A gateway's operator sets both
(`--client-kib-s`, `--client-burst-mib`, `--total-kib-s`, `--total-burst-mib`).

**Only the file types in the site table are served.** Pages, styles and text (`html`, `htm`, `css`,
`txt`, `md`, `json`, `xml`, `svg`), images (`png`, `jpg`, `jpeg`, `gif`, `webp`, `avif`, `ico`), fonts
(`woff`, `woff2`, `ttf`, `otf`), audio and video (`mp3`, `ogg`, `wav`, `mp4`, `webm`) are shown; a PDF
is handed over as a download; `.js` and `.mjs` are shown as plain text and never run. **Every other
file is refused with 403** and is never handed out, whatever its name: programs, installers and
archives (`.exe`, `.msi`, `.zip`, a trailing-dot `setup.exe.` and the rest) and files with no
extension at all, such as `LICENSE`. A folder without a dot in its name still opens its
`index.html`.

**A video can be sought, and a download resumed.** The gateway answers one byte range of a file
(`Range: bytes=0-99`, `bytes=100-`, `bytes=-100`) with 206 and the part asked for, cut from the copy it
already verified, and charges the visitor's byte budget only what it sends. A range past the end is 416.
Several ranges in one request, or a range for a copy that is not this version (`If-Range`), get the
whole file.

**Your own "not found" page and redirects.** Put a `404.html` at the top of the site and it is shown,
with status 404 and under the same sandbox, for any address the site does not have. Put a file called
`_redirects` there too, one rule a line, `FROM TO [STATUS]`, `#` starting a comment:

```text
/old/page.html   /new/page.html      301
/blog/:year/:slug /posts/:year/:slug 302
/docs/*          /manual/:splat      308
/app/*           /index.html         200
/withdrawn       /gone.html          410
```

`301`, `302` and `308` redirect (301 when no status is given), with an address relative to where the
visitor is, so it works at `/STR.yourname/`, `/s/<space id>/` and `/r/<content root>/` alike. `200`
shows the file TO at the address FROM; `404` and `410` show the page TO with that status. A rule is read
only where the site has no file at the address, so it never hides a file you published. The limits are
strict: at most 100 rules in 64 KiB; a FROM holds plain path segments, `:name` segments and one `*` at the
end, and nothing else; a TO is a path on the same site, never another address. A redirect that would
land on another redirect is not followed, so two rules cannot send a browser round in a loop. A
`_redirects` that breaks any of this is ignored whole, and the answer then carries
`x-hostless-redirects: refused`. The `_redirects` file itself is never served, and a site with neither
file is answered exactly as before. Both the wallet and `strblk hostless site` keep both files.

**Why so strict.** Every site is served from one shared address, and any proved STR.domain may
publish one. If a page could run code, one site could act on another's pages, read what a visitor
typed, or turn the gateway into a place to hand out malware under a trustworthy name. A page that
runs nothing can do none of that. The cost is real, and §11 says so: an interactive web application
cannot be hosted this way.

---

## 8. Limits

| Limit | Value | Who sets it |
|---|---|---|
| Files in one site | at most 512 | the site bundle format |
| One file | at most 4 MiB | the site bundle format |
| A whole site | at most 16 MiB | the site bundle format |
| The bundle's own file index | at most 1 MiB | the site bundle format |
| A file's path | 1 to 200 bytes. Between the slashes: only `A`-`Z`, `a`-`z`, `0`-`9` and `. _ ~ -`. No empty, `.` or `..` part, no leading `/`. Case counts | the site bundle format |
| What a holder keeps for one account | **16 pieces of 256 KiB, about 4 MiB**, and two versions, on default settings | each holder's operator |
| What a holder keeps in all | 64 pieces in at most 32 versions, on default settings | each holder's operator |

**Bytes and pieces are not the same count.** A space's content carries an 8-byte length before it is cut
into 256 KiB pieces, so 16 pieces hold at most 4,194,296 bytes, and a holder with room for 64 pieces holds
at most 16,777,208 bytes: a bundle of exactly 16 MiB is 65 pieces and does not fit there.

**The holder's share is the limit you will meet first.** The bundle format allows a 16 MiB site, but
a holder on default settings keeps about 4 MiB for each account, counted in whole 256 KiB pieces
after sealing. A holder's operator can raise its limits.

**You are told about room before you sign.** The wallet and the command line ask the holder whether a
version of this many pieces would be kept, and stop there if it would not, with the holder's reason and
nothing signed. A holder on a build from before 2026-11-22 does not say, and then you are told that. It
is an answer and not a promise: somebody else may take the room first.

**How room is made.** A holder makes room for your new version by releasing your own superseded one. When
it is full, it also releases versions of anybody's that the chain has not named for ten minutes or more
and whose later version it holds whole, oldest first. It never releases a version the chain names now,
except that accounts holding no proved STR.domain share a quarter of it between them, oldest first out.

Two rules of that, said plainly. The ten minutes are written beside the held pieces and taken back at the next start
(`loadAerogelClock` (`src/hostless/aerogel-clock.ts:60`),
`RocheStore.restoreClock` (`src/network/roche.ts:1008`)), so a holder restarted every five minutes still releases one after ten minutes in all. Only watched time counts: the time
the holder was down is not added, an age is never taken back larger than the time since the moment written
beside it, a moment that is missing or later than now starts the clock again, and on a node that sees its
chain the age is also cut to the time since the block it marked was produced
(`restoredCredit` (`src/network/roche-clock.ts:127`)). The age is also cut to the time from the moment written
to the file's last modification, a file modified after now is not believed, and a holder that cannot see its
chain takes back at most nine of the ten minutes, so it watches the version go unnamed itself before it
releases it. The file's trust boundary is the data directory: whoever can write there can delete the held
pieces outright, so these rules keep a stale or careless file from releasing a version early, not the
directory's own writer. And another account's version is released only once the head the holder saw when the later version was first anchored is
at or below the chain's settled line and still on its chain
(`replacementSettled` (`src/network/roche.ts:974`)); a later version on a branch that loses leaves the earlier one held. The
settled line is a depth line, the head less the confirmations the node waits for. It is not a promise, and it
inherits that line's known limit: a branch fork choice ranks higher can still replace blocks below it, which
a node reports as the `competing-branch-won` fault. A version released after such a
branch is gone from that holder. What is left:
your own next version still releases your earlier one at once, settled or not, so after a lost branch publish
again.

---

## 9. Updating a site

**A new version of a site is a new epoch.** Publish again from the same place, and the space's
content root moves forward:

- **In the wallet,** pick the new files and press **Review this site** as before. The review is now
  headed *"You are replacing the public website of STR.yourname"*, the record row reads
  `oort-rotate, record N`, and the button is **Sign and publish this version**.
- **On the command line,** run `strblk hostless site` again with the same `--space` and the new
  `--dir`.

The gateway re-reads a space at most every 15 seconds, so the new version appears at
`/STR.yourname/` shortly after the record is in a block and the pieces are uploaded.

**An update is not dark.** The record goes into a block before the pieces are uploaded, because a
holder takes only what the chain names. Until the holder has every piece, the gateway goes on serving
the last version it verified, and says so with the header `x-hostless-serving: previous`. It does that
for at most one hour after both nodes last said that the version was the one the chain names, so a site
nobody read in the last hour is dark while it is updated. It never does that past a takedown, a change of who holds the name, or
a space that is no longer public and free, and the exact-version address `/r/<content root>/` is never
answered with another version. A gateway that has just started has no earlier version to show, and
answers 503 until the pieces are there.

**An upload that stops is continued, not started again.** In the wallet, the card keeps the signed record
and the sealed pieces in its window and offers **Continue the upload**, which signs no new record. On an
https page it keeps them on the device too, in its own browser database, so a closed tab
or a reload loses nothing: open the same account in that browser again and the card offers to continue. Your
key is not in that copy, **but nothing in it is secret**: the pieces are sealed under the public key of the
space, whose id is kept beside them, so anyone who can read this browser's storage can open every file name and
every byte, as anyone can read the published site, and the copy names your address and STR.domain. A private
window keeps it in memory only until the window is closed. It checks what it kept first, the record's signature
against your account and every piece against the content root, and drops what does not match; a dropped piece
is never sent. Where the browser keeps nothing (a full quota, a page on plain http) the card says so, and
closing the tab loses the pieces, and then you publish again. The copy goes when the upload is finished or
dropped, when you press Close, when you forget the wallet remembered in this browser, when you press **Forget
uploads kept on this device** on the gate, or the first time the wallet page is opened after 7 days, whichever
comes first. The 7 days are measured on this device's clock, from when the copy was saved: a copy is deleted
when the page is next opened, not at the moment the days run out, and a clock set more than 7 days away from
the saving time, either way, deletes it too. On the command line the pieces are written beside
your keyring, under its own protection, before the record is handed over, so
`strblk hostless resume --space <space id>` finishes the upload at any later time. `--discard` drops it.
They are dropped by themselves only after the holder has shown every piece: each one is read back and checked
against the content root. One limit, for a private or dedicated space: somebody who captured one of your upload
requests can, within its two minutes, finish the upload before you with a wrong length written beside the
pieces. The holder cannot open them to check, so that copy does not open until you publish a new version. It
does not pass in silence: your own upload is refused, with the reason. A version kept under a passphrase is at most 700 pieces, about 175 MiB.

An old version answers at its own `/r/<content root>/` address while the gateway still has it in
memory, and **after a restart too**, on two conditions. The gateway must have served the site since it
started: it learns which space an old root belongs to only for sites it has served, from the space's own
records, signed by its creator, asked of both nodes, and refused unless they make the space that same
creator's and end at the version the chain names now. And a source must still hold that version:

- **A node holder of this build** answers for a version by its content root (`spaceManifest { rootHex }`),
  from every version it still holds, and says which root it was asked. The gateway learns that from its
  ordinary fetches, and only then asks its holder for an earlier version, even with no keeper named. A
  holder releases superseded versions to make room, and has no signed withdraw. The gateway keeps one such
  belief for its `--node`, so point `--node` at nodes of one build: behind a load balancer part-way through
  a roll, an older node answers an earlier root with its current version, which is "not kept" (503).
- **A node holder of an earlier build** answers only for its current version. The gateway asks it nothing
  about an earlier one and answers 503 at once; if such a holder answers another version's manifest, that
  is "not kept here" (503), never a bad version.
- **A keeper your keep-list names it to** (its `retain`, at most 10 older versions), on a gateway started
  with `strblk hostless serve --keeper <keeper id>@<URL>` (as often as eight times; https, or plain http to
  the gateway's own machine). A keeper is read from only while its `/v1/caps` names the id its operator
  gave and, where it signs, once it has signed an answer to `/v1/prove`, under a number the gateway made,
  with the key that id names, for the chain the gateway follows; checked before its first read and again
  every 10 minutes. A keeper of an earlier build signs nothing, and anything at its address can copy its
  caps and answer unsigned, so an unsigned keeper is not read from unless the gateway also names it with
  `--allow-unsigned-keeper <keeper id>`; then its id is only compared with its caps, which is a
  consistency check and not authentication, and the gateway's log says so. One seen signing and then
  answering unsigned is not read from either way. Remove a version from `retain` and the keepers
  release it.

A gateway that can ask a source again, a holder of this build or a keeper, does so for any copy it keeps
of a version that is not current, at most once per 15-second re-read, and stops serving it once no source
holds it. That includes a copy it cached while that version was still the current one. If the source
cannot be asked three times in a row, the copy stops too. A gateway whose holder is of an earlier build
and that names no keeper goes on serving a copy it already has in memory, as before. A root no record of
the creator anchored answers 404 and asks nobody anything. The deny list still withholds an old version by
its root, and a space that is no longer public and free is refused by every root it ever had.
On the command line, `strblk hostless get --space <space id> --epoch N --out <file>` reads an earlier
version while the holder still has it. With `--light` or `--creator <address>`, or for a space your own
keyring created, the earlier version is bound to that creator's signed records, and those records must end at the
current root you trust. Otherwise it is only as trustworthy as the node's own answer about the space, and the
command says so. A version sealed before a key rotation of a space
that is not open is refused: the key that sealed it is the one the rotation retired. `--light`, which
checks the current version against your records rather than the node's answer, needs to know who created
the space: one in your own keyring, or `--creator <address>` as the creator gave it to you.

A new version replaces what the gateway serves. **It cannot recall a copy anybody already fetched.**
There is also no delete. The space and its records stay on chain for good. To take a site down
yourself, publish a version with a single page in it. **It takes effect when the holder has it**: the
gateway serves it at its next re-read and does not go back to the one before at the site's own address.
**The version before stays readable at its own `/r/<content root>/`** on a gateway given keepers, while a
keeper retains it; on a gateway whose holder is of this build, while that holder still holds it; and on
any gateway that still has it in memory. Drop it from your keep-list's `retain` as well, and ask the
gateway's operator to deny its root if it must go at once. One that nobody has visited
yet is unknown to the gateway, so an update left unfinished within the same hour may still show the version
before both. Until its upload is complete
the version before it may still be served, within the hour above, so finish the upload. **There is no signed
"withdraw now" yet**: the operator of a gateway can end it at once for the old version alone, by putting its
content root (the header `x-hostless-root`) in the deny list.

**Carrying a copy to another holder.** `strblk hostless carry --space <space id> --out <file>` writes the
current version, a site or any other content, to one file: its manifest, its sealed pieces and their paths,
each checked against the chain. No key is written to it. The space's creator puts it on another holder
with `strblk hostless import --file <file> --node <holder>`, which checks all of it against the chain again,
its length against what is sealed inside it, and sends only the pieces that holder is missing. Once that
holder has every piece of a public space, `import` asks it to announce the space too, so readers can find
the second holder; `--no-announce` leaves that out. **Only the
creator can**, for a public space too: a holder takes uploaded content from nobody else. Older versions are
not carried, and a copy stops importing once the chain names a newer one.

---

## 10. Takedown and abuse

**The operator of a gateway can withhold a site from that gateway.** The operator keeps a deny list
that names a space id, a content root or an STR.domain. The gateway re-reads it every few seconds,
and answers **451** for anything it names, with no restart. The answer says the content is withheld
by this gateway's operator.

What a takedown does **not** do, said plainly:

- **It does not delete anything.** The records stay on chain, and the encrypted pieces stay on any
  holder that keeps them. Withholding is a decision about what one gateway serves.
- **It does not reach other gateways.** Anybody can run one, and theirs keeps its own list.
- **It does not recall copies** that visitors already fetched.

There is no dedicated abuse address yet. Until one exists, report a site to the SourceLess Team at
the contact on every published SourceLess file, alex@sourceless.net. Include the site's address and what
is wrong with it.

A publisher should also know what they reveal. The record that creates a site names its creator's
address and STR.domain in a block, readable by anyone. A holder that announces a public site tells its
peers that it holds it, so a holder's operator is identifiable as a host of that content.

---

## 11. What is on chain, and what is not

| On chain, readable by anyone, kept for good | Not on chain |
|---|---|
| The `oort-create` record: the space id, the creator's address, the STR.domain it is published under, its visibility, its price | **The files.** Not their names, not their bytes |
| Each `oort-rotate` record: the new content root and the record's number | **The encrypted pieces.** They are on holders, and a holder may release them |
| For a dedicated space: who was granted and removed, by STR.domain or address | **Any key.** A private or dedicated space's key stays on its creator's machine and is sealed to each reader separately; a public, free space's is derived from its id by anyone |
| The signature on every one of those records | Who visited a site. The gateway keeps no visitor record on chain |

---

## 12. Honest limits

- **The public address does not answer yet.** The gateway's DNS record is the owner's step, and it is not
  made at the time of writing. Publishing in the wallet works: a site is held and anchored, and waits for
  its address.
- **A public site is not private, and the encryption does not make it so.** Its key follows from its
  id. Publish nothing in a public space that you would not put on a poster.
- **An announcement lasts thirty minutes.** A public site is findable by other nodes for thirty minutes
  after it was last announced, unless a holder that renews standings keeps it up (§5, *Staying
  findable*). In the browser wallet, the Hosting card offers **Keep my site findable while this wallet is
  open**, off by default and asked again after every lock. Turned on, it announces the sites this browser
  published or kept (at most 8) once at once and again every 25 minutes while the wallet stays unlocked,
  each time only where the holder says it holds that version whole and the account still holds its name;
  each announcement lasts thirty minutes, says publicly that the wallet of this account is open at that
  moment, and is not a standing. The wallet locks itself after 15 minutes without use by default, which
  stops it, so the first announcement is usually the only one. At a command line, `space announce` renews
  by default (`keepRound` (`src/cli/space-keep.ts:105`), `keepFindable` (`src/cli/space-keep.ts:150`)). After its first
  announcement it stays running and announces again about every 25 minutes, each wait drawn afresh up to
  2 minutes either side so renewers started together do not renew in lockstep, and the latest still well
  inside the thirty-minute life (`keepDelayMs` (`src/cli/space-keep.ts:47`)). It stops when the name
  lapses, when the holder answers that it holds nothing of the space any more, or on Ctrl-C. `--no-keep`
  announces once and exits, which is what a script or a scheduled job should pass; `--keep` is still read
  and means the default (`announceKeeps` (`src/cli/space-keep.ts:57`)). Each renewal still says publicly
  that the account is online at that moment. **It runs where the creator's key is, not in the holder:** a
  beacon is the creator's signature, and a holder node cannot mint one, so a holder still renews nothing
  for you unless its operator turned on standings (§5). Otherwise name a standing life.
- **The gateway reads content from its holder, and from keepers only where its operator names them.**
  Pieces can be announced to other holders, but the gateway asks the holder it is configured with first
  (and the holders named with `--holder`). A gateway given keepers (`--keeper <keeper id>@<URL>`) asks each
  of them in turn, by the version's content root, where the holders do not hold that version or are down,
  and checks what a keeper sends exactly as it checks a holder. A
  gateway started with `--index-holders` also asks, last, the holders the index names: it asks both its
  nodes who announces the space (`GET /v1/holders`) and reads the version from at most four of the
  `https:` doors they name, at routed addresses only, checking each answer as a holder's
  (`albedoIndexSource` (`src/hostless/albedo-index-source.ts:111`)). Off unless named, because those are
  requests to doors strangers named. Every such request is held to limits, so a door named for somebody
  else's origin cannot turn the gateway on it: a door that fails or answers falsely is not asked again for
  ten minutes, each door is sent at most four manifest requests at once and twelve a minute after that, at
  most eight requests are open at once and at most 600 a minute in all, and visitors asking for one space
  at once share one lookup and one ask of each door (`AlbedoIndexGuard` (`src/hostless/albedo-index-guard.ts:84`)).
  With it on, every door asked sees the gateway's own address, and so learns that this gateway reads that
  space. A gateway with neither keepers nor `--index-holders` still cannot serve
  a site while its holder is down, and serves an earlier
  version only from a holder of this build that still holds it, or from memory.
- **Old versions are durable where keepers retain them, and where a node holder still holds them.** That
  weakens what publishing a one-page version does to take a site down: the site's address shows the new
  page, and the version before still answers at its own `/r/<content root>/` while a keeper retains it or
  a node holder of this build still holds it. Keepers release it when your keep-list stops retaining it. A
  node holder has no signed withdraw: a version one still holds cannot be pulled back from it until it
  releases that version to make room; the gateway's operator can deny the root.
- **A proved id is not a proved copy.** `sites` counts the holders that signed their answer by their id,
  but a signature shows who answered, not that the pieces live on that holder's own disk or that two ids
  are two machines.
- **The two nodes the gateway cross-checks are run by the same operator today.** Asking two nodes
  catches a node that is wrong. It does not protect against an operator who controls both.
- **Holder space is small by default.** About 4 MiB per account on default settings, far below the
  16 MiB the format allows.
- **No scripts means no applications.** Search boxes, contact forms, comment sections and anything
  that saves state will not work. That is the price of the sandbox in §7, and it is deliberate.
- **The chain does not check which domain a space names.** A record names a domain that no block rule
  checks. The gateway serves a domain's site only after both nodes confirm that the domain's proved
  holder created the space, so a space claiming somebody else's name is not served under it.
- **Removing content is not possible.** A new version replaces what the gateway serves, a takedown
  withholds it from one gateway, and neither reaches a copy that was already fetched.
- **The code has not been externally audited.** It is tested in this repository, including a test
  that publishes a site through two nodes and reads it back through the gateway byte for byte.

---

## 13. My Hostless — your own files, kept under your name

Read off `src/kibisis-web/` and `src/hostless/kibisis.ts` on 2026-12-10. **Built, and not open yet.**
The page carries the words *"The web address is not open yet."* and it is not served on the public
wallet today. This section says what it does when it opens.

My Hostless is a page on the wallet's own site (`/hostless/`, and `/de/hostless/` in German) for
folders, pictures, video and websites under your STR.name. Where the Hosting card (§4) publishes one
website, My Hostless keeps a whole tree of your own things, and you choose for each item: **only you**
or **everyone**.

- **Your keys are made and used in the tab.** You open it with the copy of the wallet this browser
  remembers (Eski) or with your 24 words, which the page uses and neither sends nor stores. Every key
  it uses is derived from those words; locking the page drops them.
- **Try it without a name.** You can choose files and see them, and nothing you chose leaves the
  device. To keep anything you need a proved STR.name; a personal name locks 1,000 STR.
- **Add, rename, delete, make public or private.** Making something public cannot be called back,
  and the page says so before it does it. A deleted item leaves your list at the next save, and the
  keepers let the version before go after 7 days, or after 24 hours when most of them say the room is
  nearly used.
- **What it trusts.** Every chain fact the page uses must come back the same from two chain doors,
  and the keepers it may use are a pinned list of at most eight. The page says how many keepers
  answer and how many operators run them.
- **Limits today.** 16 MB private and 16 MB public, and each save sends the tree again. In the code
  behind it a tree is at most 10,000 entries, a name at most 255 bytes and 32 folders deep.
- **Not yet.** Sharing one item with names you choose is built (Xenia), and its parcels are not sent
  from My Hostless yet.

The tree is **Kibisis** (`src/hostless/kibisis.ts`); a keeper is **Pithos**, and one part of one file
as a keeper stores it is **Regolith** (`src/hostless/regolith.ts`).

---

## 14. Opening a site by its name: `str://name`

The address of a site is the **bare name**: `str://liam` is the site of `STR.liam`. Nothing else goes
after `str://`, and **`str://STR.liam` is refused rather than read**, because `STR.STR.liam` is a
different name that may be held by somebody else (`strDomainFromTyped`, `src/identity/str-domain.ts`).
The wallet, STR.talk and the explorer read a typed `str://` address by that one rule. It is a way of
typing a name; nothing on the chain stores that spelling.

On an STR.domain's page the explorer offers **Open str://name** only when the chain holds a public,
free site space for that name — created by the name's holder, published under the same name, with its
root on the chain (`src/explorer/name-ways.ts`). Whether the files answer at that moment is not
something the explorer can know, and it does not claim to. Where the explorer's operator points it at
STR4TUS, the SourceLess web browser at `str4tus.world`, the site opens there, and STR4TUS checks it
against Asgard first. STR4TUS is its own product, with its own code; this repository links to it.

---

## 15. Reading a public space from your own code: `verifiedFetch`

The JavaScript SDK (`@sourceless/sdk`, `sdk/js/src/verified-fetch.js`) reads a **public, free** space
and returns its bytes only when every byte checked:

```js
import { verifiedFetch, verifiedFetchSite } from '@sourceless/sdk';

const bytes = await verifiedFetch({
  spaceId: '…40 hex…',
  holder: 'https://keeper.example',                            // a keeper's origin
  rpcUrls: ['https://rpc.xplstr.org', 'https://other-door.example'], // or rootHex: '…64 hex…'
});
const { site } = await verifiedFetchSite({ spaceId, holder, rootHex }); // a site, unpacked
```

1. **The root** comes from you (`rootHex`) or from two chain doors on different hosts that agree on
   the chain, the root, the creator, and that the space is public and free. It is never taken from
   the keeper; with neither a root nor two doors, nothing is asked of anybody.
2. **The manifest** (at most 256 KiB) must name this space and fold to that root.
3. **Every chunk** is held to the root by its Merkle path before it is opened.
4. **The length** is the one sealed inside the first chunk, not the one the manifest states.

Anything that fails is a `VerifiedFetchError` whose `check` names the step, and nothing partial is
returned. The defaults are 16 MiB, 20 s a request and 120 s for the whole read. **What it does not
do:** read a private space, or check anything beyond the root the doors agree on — two doors run by
one operator are one witness. See [the JavaScript SDK](../sdk/js/README.md).

---

## 16. Where to go next

| | |
|---|---|
| [Using it](USING_IT.md) | A wallet, an STR.domain, and what the lock is for |
| [How it works](HOW_IT_WORKS.md) §10 | How hostless spaces fit the rest of the system |
| Networking, in depth | How holders find each other and announce what they hold |
| Cryptography, in depth | How content is sealed, and how a key reaches a reader |
| [The command line](CLI.md) | Every `strblk` command |

---

*Created by Alexandru Marius Stratulat and the SourceLess Team.*
