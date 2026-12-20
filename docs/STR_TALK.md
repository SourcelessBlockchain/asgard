<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# STR.talk: messages between STR.domains

**STR.talk is messaging between STR.domains.** You speak as your name, not as a phone number or a
username, and the person you write to is a name the chain resolves. Direct messages and private rooms
are **end-to-end encrypted**: they are sealed in your browser tab to keys only the recipients hold, and
nothing in between can read them. Open rooms are **signed, readable by anyone**: they are public by
design, and every post in them is provably by the name it carries.

This page is for somebody who holds an STR.domain and wants to use STR.talk. [Using it](USING_IT.md)
covers getting a wallet and a name first.

**What is live today, said before anything else.** Since 2026-11-18 the page is open at
https://wallet.xplstr.org/talk/ (German: /de/talk/), and the network's courier keeps open rooms and
private-room boards. The chain records STR.talk uses, and the `strblk talk` commands, are part of the
shipped build. Read §8 and §9 before you rely on any of it: there is no forward secrecy yet, and that
is the most important limit on this page.

---

## 1. Where it is

STR.talk is a page on the wallet's own site:

**`https://wallet.xplstr.org/talk/`**, in English, and **`https://wallet.xplstr.org/de/talk/`** in
German.

The chain browser's STR.talk directory at `asgard.xplstr.org/talk` links to it with **Open STR.talk**.
That directory shows which names have published an inbox key and which private rooms exist. It reads
no message, because no message is on chain.

The page is laid out like a chat client. Your conversations are listed on the left, under **Open
rooms**, **Private rooms** and **Direct messages**. The conversation you are in fills the middle, with
its label at the top. The right column shows who is in it. On a phone the two side columns open as
drawers. The bottom bar says who you are speaking as and whether your inbox key is published.

---

## 2. Unlocking

STR.talk speaks as the STR.domain of your wallet's first account, or of the account you name on the
opening step (§9). It derives every key it needs **in
the tab**, from the same 24 words as your wallet, and sends none of them anywhere.

The page opens on the step this browser can take. It looks for one thing first: is a wallet kept in
this browser? Looking tries no password and shows no address.

- **Welcome back.** A wallet is kept here. There is one field, *"Wallet password"*: the password you
  chose when you kept your wallet in this browser.
- **No wallet is kept in this browser.** The page says so and links to the wallet, with **Create or
  open a wallet** and **I have 24 words**. Keep the wallet in this browser there, with a password, then
  come back. If the browser cleared its copy, your 24 words still open the wallet.
- **Unknown.** The browser's store could not be read, so the page does not guess and shows both routes.

**STR.talk never asks for your 24 words.** Enter them in the wallet only. A browser that can keep
nothing, as some private windows cannot, can therefore not open STR.talk.

**On a shared computer, use Forget.** STR.talk opens with a wallet the browser remembers, and it stays
remembered, sealed under your password, until you choose **Forget it in this browser** in the wallet.
Locking STR.talk does not do that.

Looking for a remembered wallet changes nothing, with one exception that is the wallet's own rule: a copy
that ten wrong passwords had already closed is removed when anything asks for it.

**One tab at a time.** A message is handed over once, so two tabs open under one name would take each
other's messages. A second tab of the same browser is therefore told to wait until the first is locked
or closed.

From the kept wallet the tab derives two keys: your account key, which signs, and your **inbox key**, which
opens what is sealed to you. The words themselves are not kept once both are derived. **Lock**, at the
top right, drops every key from the tab. If the tab holds messages, private-room keys or unsent text
that nothing can fetch again, Lock first says how many, with **Stay** chosen and **Lock now** beside it.
Leaving the page asks in the same case, in the browser's own words. With nothing to lose, neither asks.
Changing the language does not reload the page and loses nothing.

---

## 3. Publishing your inbox key, and the mismatch step

**Nobody can send you a direct message until your inbox key is on chain.** The first time you unlock,
the page offers **Publish the inbox key**. The key is derived from your 24 words, so nothing new is
stored, and publishing it is one record signed by your STR.domain. **Not now** is allowed: you can read
and post in open rooms without it.

The inbox key is a hybrid of **ML-KEM-768 and X25519**. A message sealed to it stays closed unless
*both* are broken: ML-KEM-768 is the post-quantum half, and X25519 is the long-tested classical
half.

**The mismatch step.** If the chain already holds a different inbox key for your name, the page says
*"A different inbox key is published"*. The usual reason is that the key was made with the command-line
tool, `strblk talk`, which keeps a key of its own rather than deriving one from your words. **Keep
the published key** is the main choice: open rooms work here as before, and direct messages stay readable
where that key is. You can **Replace the published key** to read new direct messages in the browser, after
ticking that it cannot be undone. Read the warning first: *"Messages already sealed to the old key cannot
be opened in this browser after you replace it."* Private rooms opened on this page need the page's own
key: a name with a command-line key can be in one and cannot read it. The page also says how much waits at the courier under
the published key. Counting it only reads: the courier is not told that anything was received. If it
cannot be counted, the page says it is not known.

---

## 4. Three kinds of conversation

Each conversation shows its label at the top of the pane, and the message box says it again before you
type.

### Open rooms: "signed, readable by anyone"

An open room is a public channel, like `#general`. **Its posts are not encrypted, and the page never
says they are.** Anybody may join a room anybody may join, so there is nobody to hide its posts from.
Encrypting it would look like privacy and give none.

What an open room gives you instead is **authenticity**. Every post is signed by the account that holds
its STR.domain, and the page checks each one against the chain. A post that fails the check is marked
*"unverified"* with the reason, so a forged name cannot pass as the real one.

- The courier keeps an open room's posts for up to **7 days**, at most **500 posts or 1 MiB** per room,
  oldest first out. A post is at most **2,048 bytes**.
- An open room has no member list. The right column shows who has been **seen posting here**.
- The first name to post in a room is its creator, and may hide posts in it with a signed hide list
  that the courier enforces. A room whose last post expires is forgotten, creator and hide list too.
  The courier records the creator as the name **and the address that held it**,
  `creatorAddressOf` (`src/messaging/thingvellir.ts:755`), and honours the hide right only while that
  name is held by that address, or by an address it rotated its key to, so it does not pass to
  whoever buys or re-proves the name next.
  A room kept from before this was recorded has no hide right until it is forgotten.

### Direct messages: "end-to-end encrypted"

A direct message goes to one STR.domain. It is sealed in your tab to the **hybrid ML-KEM-768 + X25519
inbox key the recipient published on chain**, and signed by you inside the seal, so the recipient can
check it came from you. The courier holds the sealed parcel until the recipient collects it, then
forgets it. Before sealing, the tab checks that inbox key, and who holds the name, against a second
chain node besides the courier, and sends nothing when the two disagree (§9).

The recipient must have published an inbox key, and the topic line says which key the message is
sealed to. **Where it can be read depends on that key.** If it is the key this page derives, it is read on
this page. If it is one made with the command-line tool, it is read there: `strblk talk fetch` checks it
as the page does, and `strblk talk inbox` shows it.

**From the command line to the page.** What somebody sends you with `strblk talk send` is shown here, in
your direct conversation with its sender, once the chain carries it and its thread's key has come. A line
says that it came that way, and that a reply from here goes to the sender alone.

**Nothing is thrown away unsaid.** When the page cannot show a thing that came for you, it says so in
**Status**, and who can read it and where. It waits at the courier, for at most 7 days, when its key has not
come, when it was made for an inbox key you published earlier, or when it is of a kind the page does not
know. A real thread key or message that the node cannot vouch for yet waits too, with no clock on it. Past
64 thread keys from the command line, the next one is kept in this tab only, and the page says so. Two things are let go, and the page says that too: a message whose sender the chain did not confirm
for an hour, or that the chain did not carry for an hour, and
parcels of unknown kinds past the first sixteen, because anybody can make those and all of them at once
would keep real messages out. What is proved false, or is sealed to your key and opens with no key, goes
without a word. A post in a room whose sender could not be checked in ten tries is passed over, and the
room says so.

### Admin notices: "SourceLess admin"

On Asgard, one key may write a notice to any name that has published an inbox key: the STR.talk admin.
A notice is sealed to your published inbox key exactly as a direct message is, so **the admin cannot read
anything of yours**: no message is ever sealed to the admin's key. The page shows a notice only when its
key is the one the page has pinned for this chain and its signature holds over this chain and your name.
Anything else is refused and never shown, as a bad direct message is.

A notice is pinned at the top of the list and carries a **SourceLess admin** badge. The admin is not a
name, so there is no reply: the message box is not offered under it. Like a direct message, it is kept in
this tab only once collected. On the command line, `strblk talk fetch` checks it the same way and
`strblk talk inbox` shows it first, checked again for the name in your keyring and drawn under its own
`║` margin, which no message text can produce.

**A notice expires.** Its expiry is signed with it: 30 days unless the sender chose less, and never more
than 90. A notice past its expiry, dated more than 10 minutes ahead of your clock, or valid for longer
than 90 days is refused, so one captured today cannot be shown again for ever.

**If the admin key ever changes**, the new pin must ship beside the old one for an overlap window: a
page built before the change knows only the old key and drops a notice from the new one as junk. Every other chain has no admin. The address is pinned in
`src/messaging/talk-admin.ts`; how a notice is sent is in `docs/RUNBOOK_VPS.md`, "STR.talk admin notices".

### Private rooms: "end-to-end encrypted"

A private room is a group conversation of **at most 64 members**. Every message is sealed once in the
sender's tab under the room's current key, and signed by the sender. The courier holds sealed messages
it cannot read, and hands them only to a current member.

**The key changes on every membership change.** When the room is opened, and each time somebody is
added or removed, the room's creator makes a fresh key and seals it to exactly the new member list,
each copy to that member's published inbox key. The record of each change is on chain, so every node
agrees who is in the room.

A removed member cannot read what is written after their removal. **They keep everything they already
read**, and nothing anywhere can take that back. While a membership change is waiting for a block, the
page refuses to post in the room, because a message sent then would still be under the key the removed
member holds.

### Drafts, and a send that fails

Text you have not sent stays with the conversation you wrote it for. That conversation is marked
**Draft** in the list. Drafts are kept in this tab's memory only, and **Lock** erases them. A text is sent
only where it was begun: if you go on writing while a room you asked for opens, you stay where you are.

If a send fails, your text stays and the page says what is known. *"Not sent. Your text is still
here."* means nothing went out. *"Delivery unknown"* means it may have arrived, for example when the
answer never came back. The page never sends anything again by itself.

Where the wallet is kept in this browser, direct messages and private
rooms say at the top that their messages are kept in this browser, sealed under your account, until
you choose **Forget this device** (`keptNote` (`src/talk-web/ui/render.ts:142`)); a private room adds
that its room key is kept in this tab only, and a reload or **Lock** loses it. After an unlock with the
words alone, or once the browser refuses a write, they still say *"kept in this tab only"*
(`KeptHistory.keepsInBrowser` (`src/talk-web/history-store.ts:305`)). The **Lock** sheet no longer
counts a message the browser keeps (`lossOf` (`src/talk-web/ui/loss.ts:30`)).

### What is new

A conversation shows how many messages came since you looked, and each invitation counts once. The tab's
title and the **Rooms** button on a phone show the total. What arrives while the tab is hidden counts too,
in the conversation you left open as well, and a line reading *"New since 14:32"* marks where you stopped.
All of this is counted in the tab. Nobody is told what you have read.

### The mark beside a name

The first line of each run by one sender, and each name in the members column, carries a small mark: the
name's **Pennant**. It is drawn in the tab from the name and the address the message was checked against,
so it needs no upload and no lookup, and two holders of one name over time get two different marks. It
never replaces the name, which is always written beside it. A line the tab could not check against an
address has no mark. A key rotation draws a new mark for now, because nothing the tab reads says which
address began the holder's tenure.

---

## 5. The commands

Type in the message box. Enter sends. Up and Down recall what you typed before in this
conversation, and Escape closes a panel. `/help` lists everything below.

| Command | What it does |
|---|---|
| `/join #room` | Join an open room. Posts there are signed and anyone can read them. A room name is `#` and 1 to 32 of `a-z`, `0-9` and `-` |
| `/msg STR.name text` | Send an end-to-end encrypted direct message |
| `/query STR.name` | Open a direct conversation without sending anything |
| `/part` | Leave the conversation you are in |
| `/mute STR.name` | Hide a name **in this browser, for this account only**, sealed with its kept messages. Nobody else is affected and nobody is told |
| `/unmute STR.name` | Show a muted name again. `/unmute` alone lists who is muted |
| `/private label STR.a STR.b` | Create an end-to-end encrypted private room of up to 64 members. **New private room** in the side bar does the same |
| `/invite STR.name`, `/kick STR.name` | Change who is in the private room you are in |
| `/me action` | Post an action, drawn as `* name action`. It is sent as an ordinary post whose text begins `/me `, so a page that does not draw actions shows the line as written. In an open room anyone can read it |
| `/whois STR.name` | Show the name card from the chain: who holds the name, whether an inbox key is published by that holder, and whether its own public site is anchored. Three public chain reads, nothing else; it never says where a name has been seen |
| `/list` | List the open rooms this courier holds, busiest first, and add them to the side bar |
| `/names` | List who is in the conversation, as the member column shows it. An open room has no member list: it names who was seen posting there in this tab |
| `/ignore STR.name`, `/unignore STR.name` | The same as `/mute` and `/unmute`. Alone, either lists who is muted |
| `/clear` | Empty the window on screen, in this tab only. Nothing is removed from the courier or from what this browser keeps |
| `/topic` | Show the conversation's line. Setting a topic needs room settings on the courier, so `/topic text` sends nothing |
| `/hide STR.name` | **For the name that opened an open room on this courier only.** Hide that name's posts shown here, up to 64 at a time, on the courier: they are left out of every read from now on. **Hide post** on a line hides one. A tab that already showed a post keeps it until it reloads. Everybody else is told who opened the room and why they cannot. The right belongs to the first name to post in the room on this courier, and only while the address that opened the room still holds that name: a buyer of the name is refused, and so is the seller once the name is sold. To stop seeing a name in your own browser, use `/ignore` |
| `/help` | List the commands |

---

## 6. What is on chain, and what is not

| On chain, readable by anyone, kept for good | Never on chain |
|---|---|
| **Your inbox key**, once: your STR.domain and the public half of the key | **Any message.** Not direct messages, not private-room messages, not open-room posts |
| **A private room's opening**: its id, its creator, its members as STR.domains, and a commitment to each member's sealed key | **Any key that opens a message.** The room key travels to each member sealed, through the courier |
| **Each membership change**: the room, the new key number, the new member list, and a commitment to each sealed key | Who read what, and when |
| | The name of a private room. Only its members see it |

**A private room's member list is public.** The chain must be able to say who may read a room, and
every node has to give the same answer, so the members of every private room, and each change to them,
can be read by anyone. What they say to each other cannot.

---

## 7. What the courier sees

The courier is the node that carries messages between tabs. It never holds a key, and no validator
seat is ever a courier. What it can see depends on the conversation:

| Conversation | The courier sees | The courier cannot see |
|---|---|---|
| Open room | Everything: the post, its author, the room, the time. It is public | Nothing is hidden here, by design |
| Direct message | The recipient, a padded size and a time, and the network address the parcel came from | The sender's name, which is sealed inside the parcel, and the text |
| Private room | The room, the key number, the sender, a time and a padded size | The text |

The page asks the courier for news every few seconds, and the courier sees each of those requests, and
which name signed it. Messages are padded to fixed sizes, so a short message and a slightly longer one
look the same, but a very long one is still larger than a short one.

### The courier and the rooms by name, for whoever runs one

The courier is two parts of an ordinary node, both **off unless the operator turns them on**, and both
refused on any node that holds a seat key, checked at start and again on every call:

- **Talaria** carries direct messages and room keys as sealed parcels (`src/messaging/talaria.ts`,
  `src/network/talaria-door.ts`). `SOURCELESS_TALK_COURIER=on` keeps parcels in the node's data
  directory across a restart, `memory` keeps nothing on disk, and any other value stops the node at
  start. A parcel is taken only if it is addressed to the recipient's current published inbox key, and
  collected only on a request the name's holder signed. Its mailbox **refuses when full rather than
  dropping anything**, because a parcel is somebody's only copy: 7 days, 256 parcels or 4 MiB per
  recipient, 64 MiB in all.
- **Thingvellir** holds the room boards (`src/messaging/thingvellir.ts`,
  `src/network/thingvellir-door.ts`). `SOURCELESS_TALK_ROOMS=on` keeps them on disk, `memory` does not,
  and any other value stops the node at start. A room or a private board is a **ring**: the oldest
  posts go first. Open-room posts are at most 2 KiB; a private-room post at most 8 KiB, padded. Each
  pool holds at most 64 MiB and 1,024 rooms, and a name may write 30 times a minute. A private board
  admits only a name the chain says may read the room's current key.

**No post of either kind ever reaches a block.** A board lives on the node that holds it and in no
state root, so two couriers may hold different posts; the chain holds only what §6 lists. The second
chain door that checks an inbox key is described in §9.

---

## 8. No forward secrecy yet

The page carries this note under the message box, and it is the first limit to understand:

> *No forward secrecy yet: anyone who later learns your 24 words can open the direct and private
> messages sealed to you.*

Your inbox key is long-lived and is derived from your 24 words. A message sealed to it today stays
sealed to that same key. If somebody records the sealed traffic now and learns your words later, they
can open every direct message and every private-room key that was sealed to you, and with those keys
every message of those rooms.

**What to do about it now.** Guard the 24 words as you guard the wallet, because they now protect your
conversations as well as your money. Do not use STR.talk for anything that must stay secret even if
your words leak.

**What comes next.** A ratchet, which derives a new key for each step of a conversation and forgets
the old one, is the next phase of STR.talk.

---

## 9. Honest limits

- **No forward secrecy yet.** §8. The ratchet is not built.
- **Removal holds for an honest room creator.** A new key is made and sealed by the room's creator.
  The chain cannot tell a fresh key from the old one sealed again, so a creator who chose to reuse the
  old key could let a removed member keep reading. This page's own code always makes a fresh key.
  Removal is a property of an honest creator, not something the chain enforces.
- **A private room's membership is held by name, and the name can change hands.** Members are
  STR.domains on chain, so whoever holds a member's name next is that member to the courier: they may
  fetch the room's sealed posts and post at the current epoch, as
  `mayRead` (`src/messaging/occultation.ts:1813`) answers by name. They cannot open what was sealed before, because each epoch
  key was sealed to the inbox key the previous holder published. But the next membership change seals
  a fresh key to the inbox key the name holds THEN, which is the new holder's, and from that epoch on
  they read the room. Ending a membership when its name changes hands needs a chain rule, not a
  courier check, so a room's creator who learns that a member's name has changed hands removes that
  member before making any other change.
- **Messages are kept in this browser, sealed, and on no other device.** The courier forgets a message
  once your tab has taken it, and the tab keeps the direct messages, private-room posts and notices it
  opened in this browser, so a reload shows them again: `KeptHistory` (`src/talk-web/history-store.ts:198`).
  They are sealed with AES-256-GCM under a key derived from your account's own key, in a slot whose
  name is derived the same way, so the browser's files hold ciphertext only. At most 200 messages per
  conversation and 1,000 in all are kept, the oldest going first. Open-room posts are not kept: the
  courier holds those for every reader. *Forget this device*, at the top of the chat, removes every
  account's kept messages and the mute list from this browser (two clicks, because it cannot be
  undone): `forgetKeptHistory` (`src/talk-web/history-store.ts:141`). An unlock with the 24 words alone
  keeps nothing here, as it promised. Anyone who opens your wallet in this browser can read what is
  kept, exactly as they could use the wallet. One read in the last seconds before the courier forgets
  may come once more. **There is no history across devices, and no second device:** that needs
  delivery to each device, which is a change of format.
  The mute list is kept the same way, sealed inside each account's slot, so one account's mutes say
  nothing to another and an unlock with the 24 words alone writes none; the list an earlier version
  kept in the clear is moved into the first sealed unlock and then removed:
  `WebTalkSession.openKept` (`src/talk-web/session.ts:448`). *Forget this device* also unregisters the
  notification worker, `TalkNotifier.disable` (`src/talk-web/ui/notify.ts:88`), and another tab open on
  the same account stops writing once the slot is gone, so it cannot put back what was forgotten:
  `KeptHistory.forgottenElsewhere` (`src/talk-web/history-store.ts:318`). It is removal from the
  browser's storage, not a secure erasure: the browser's own files may hold the old bytes until the
  browser reuses them. A slot that is there and does not open is never written over; the page says so,
  and keeps that visit in the tab only: `KeptHistory.unopened` (`src/talk-web/history-store.ts:245`).
  Two limits stay. **The slot is one sealed whole**, so whoever can write this browser's storage can
  put back an older copy of it, an older history or an older mute list, and the page cannot tell it
  from the newest. **What is on disk says something**: that STR.talk is used in this browser, how many
  accounts keep a slot, roughly how much each holds, from its size, and when it was last written;
  never who, or what.
- **One tab per browser, not per person.** The page keeps two tabs of one browser from taking each
  other's messages. It cannot see another browser, another profile or another device. Open under one
  name in two of those, each message reaches only one of them.
- **The courier is trusted for most chain facts, but not alone for an inbox key.** Before the tab seals
  a direct message, or a private room's key, to a name's inbox key, it asks a second chain node the
  same two questions it asked the courier: which inbox key the name has published, and who holds the
  name. On Asgard that second node is the public JSON-RPC door, `rpc.xplstr.org`; on the Midgard
  testnet it is `midgard.xplstr.org/rpc`. The tab seals only when both name the same key and the same
  holder. When they differ, or the second node does not answer within 8 seconds, nothing is sealed
  and nothing is sent, and the page says which name it was and why. An answer both agree on is
  remembered for that name and key until the tab locks, so a conversation does not ask twice for every
  message. What is still the courier's word alone: who held a name
  when a message you receive was written, and the parcels and posts themselves (each of those is
  checked against its signature, as above, but not against a second node). Who is in a private room
  and its epoch are asked of the second node too, every time before a
  message is sealed to the room and before its members are changed, and nothing is sealed when the
  two differ: `SecondDoor.confirmRoom` (`src/talk-web/second-door.ts:196`). A room's answer is never
  remembered, because an epoch moves at every change of members. And the two nodes are run
  by the same operator today: this stops one node that lies, not an operator who makes both lie.
  The page the wallet serves always names its second node, the public door unless it is told another: `talkPageHtml` (`src/talk-web/ui/page.ts:30`). A session made without one checks
  nothing beyond the courier, and the page then says *not cross-checked* beside a direct message or
  a private room: `WebTalkSession.crossChecked` (`src/talk-web/session.ts:343`).
- **The code has not been externally audited.** It is tested in this repository, including tests that
  open with the page's code what the node's code sealed, and the other way round. Neither it nor the post-quantum
  library it uses has had an independent review.
- **JavaScript is served by the site.** The page's code is fetched from wallet.xplstr.org on every
  visit. Whoever controls what that site serves could serve different code, and a browser has no way
  to pin it. That is true of any messenger served as a web page, and it is one reason the
  command-line `strblk talk` exists beside the page.
- **The social graph of private rooms is public.** §6.
- **Any account of your 24 words, one at a time.** The opening step has an *Account* field, 0 by default, the
  first account as before. Any other number opens the account the wallet derives at that number, with
  its own name, its own inbox key and its own kept messages, none shared with another account:
  `WebTalkSession.unlock` (`src/talk-web/session.ts:237`). Each account needs its own proved STR.domain.
- **Not a scale system yet.** There is no push service, of any vendor, and the page polls every few
  seconds. There is a local notification: once you click *Notify me* and your browser
  allows it, a poll that brings a message while the tab is out of sight shows one notification, which
  names nobody and quotes nothing, through a service worker that has no network handler at all:
  `TalkNotifier` (`src/talk-web/ui/notify.ts:56`) and `TALK_SW_SOURCE` (`src/talk-web/ui/talk-sw.ts:17`).
  Nothing is asked or registered before that click, and nothing reaches you while the tab is closed.
  And the courier's rate limits are set per address and per name rather than tuned by measurement.

---

## 10. Where to go next

| | |
|---|---|
| [Using it](USING_IT.md) | A wallet, an STR.domain, and what the lock is for |
| [Hostless](HOSTLESS.md) | Your own hosting space, and a website on your STR.domain |
| Cryptography, in depth | The hybrid key, and how a message is sealed |
| Identity and wallet, in depth | Names, and the key behind them |
| [The command line](CLI.md) | `strblk talk` and every other command |

---

*Created by Alexandru Marius Stratulat and the SourceLess Team.*
