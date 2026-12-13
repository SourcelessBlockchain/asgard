<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# Sharing folders from your own computer

**Alexandru Marius Stratulat and the SourceLess Team**

`strblk files` takes a folder on your computer, seals it there, gives sealed copies to the keepers you named, and
writes one record under your STR.name. **Only you** can open it, with your 24 words, or **everyone** can. It is the same
tree of folders as the My Hostless page: what one makes, the other opens.

**Where this stands, 2026-11-22.** Built and tested against keepers and nodes on one machine. No keeper is
installed anywhere yet, so there is nothing to use it with until the owner starts some
(the keeper's runbook). Nothing here was audited by an outside party.

## 1. What you need

- A build of `strblk` that has the command.
- Your 24 words, and a name those words have proved.
- Two nodes that belong to different people, as far as that can be had. Nothing is believed that both do not say.
- One to eight keepers, more are refused. For each: who runs it, its **id** (64 characters; whoever runs it reads it from
  `strblk hostless keep id`), and its address. The id is what is believed. What answers at the address and is another
  keeper is not used.

```bash
strblk files setup --node https://rpc.xplstr.org --cross-check https://a-second-node.example \
  --keeper "<id>@https://keeper-one.example=SourceLess" --keeper "<id>@https://keeper-two.example=Anna"
```

## 2. Share

```bash
strblk files share ./Photos               # only you
strblk files share ./Recipes --public     # everyone; it shows what that tells and asks first
strblk files update                       # bring what changed
strblk files list
strblk files status                       # who keeps it, asked now
```

Your words are asked for and not shown. They are **never** taken from the command line, where they would stay in your
shell's history; a program may write them to standard input. They are not stored.

After a share you read a line like this one, and it is a measurement:

```
Kept by 3 machines, one operator. Each proved it just now.
```

A public folder is read before you are asked: how many files, what is left out, and what may say where it was made. Nothing
is sent before you said yes.

A machine counts when it answered, a moment ago, a question that takes the sealed bytes of three random pieces. The
operators are who runs them **as they say**. Three machines of one operator are one operator: if that person goes away,
all three may. A proof does not show that two keepers hold two copies.

Exit codes: 0 everything is done and proved everywhere; 3 done as far as it goes now (a keeper was away, a block has not
come): `strblk files resume`; 2 something was refused, and you were asked for something else; 1 it failed, and the line
says why. `update` goes on with the other folders when one of them is refused.

**A share that was cut off** goes on when you ask for the same again, or with `resume`, and sends nothing twice. Until
a record of it is signed, no other command goes on with it: if the folder is another one by then, what was sealed is let
go. A public share that was cut off is not brought about by `update`.

## 3. What is taken, and what is left out

| | |
|---|---|
| Limits, for now | 15 MiB a file and 16 MiB in all for each of the two trees, 10,000 things. A folder over it is refused whole, before anything is sent |
| Left out, always | links; what is not a file or folder; names that cannot be used on every computer |
| Left out unless you say `--include "path"` | hidden things, and whatever looks like a key, a wallet, a password or a setting, by its name or by its first 4 KiB, recovery words included. On Windows, what is hidden only by an attribute is not seen as hidden |
| Asked about | a folder that is hidden, or in a hidden one |
| Refused | your home folder, a folder it is in, a whole disk, the place this command keeps its own things |
| Photos made public | where they were taken is removed from the copy. Your file is as it was. What may still say it is named |

This is a net, and it has holes: look at what you share. Everything left out is printed, and what is left out now and
was not before is said to be **still there from before**. An `--include` is remembered; `--exclude PATH` (or
`--include -PATH`) takes it back, and takes the thing out. When a public share was cut off and is shared again, what it
would publish because of an earlier `--include` is named and asked about, even with `--yes`. Your folder is read and never changed, except by `get`, which writes into an
**empty** folder you name.

Two devices: `update` looks at what was there the last time both agreed. What changed only elsewhere is left as it is
there; what changed in both places is kept twice; nothing is removed because one of them has not seen it. **What was
taken down elsewhere does not come back** by an update, a file or the whole folder: `update` says that the folder was
stopped elsewhere, and that all of it was withdrawn elsewhere. Sharing it again is your word that it shall be back.
A version another device of yours made is gone on from without asking: only the shared folder is changed in it.

## 4. Get it back

```bash
strblk files get --into ./back                         # with the words, on a computer that has nothing
strblk files get Recipes --from STR.anna --into ./r     # somebody's public folder; asks for no words
```

Each piece is checked against the root in the chain's record, as two nodes tell it. A keeper cannot change a byte
unseen. It can hide its copy; another is asked then.

## 5. Stop

| Command | What happens |
|---|---|
| `strblk files stop Photos` | The next version is without it. The version before it cannot be opened from that moment; the keepers delete it a day later. It says "Stopped" when a block carries that, and "Not stopped yet" before: `resume` ends it, and no `update` undoes it |
| `strblk files withdraw --private` | Every keeper that answers stops serving the whole tree to anybody, you included, and deletes it a day later. Until then sharing again brings it back |

The day is for the case that it was not you. A keeper that did not answer may still have it: run it again. Pieces that
were sent and never became part of a version go after a day as well. **A copy that somebody made cannot be taken back**,
and the records (your name, when you saved, the size in pieces) stay on the chain.

## 6. What others can see

| Who | Sees | Does not see |
|---|---|---|
| A keeper | your address, when you save, how many pieces and how large, your network address, which of your trees it is | names, contents, your words; who you are beyond the address |
| The chain, so everybody | that your name has a tree, when each version was made | contents of a private tree, and how many files |
| Whoever has this computer's state directory | sizes, times and which address | names, paths and contents: the list of what is shared is sealed as well |
| Whoever has your 24 words | everything, as you | |

Where it is: `~/.sourceless/files`, or `SOURCELESS_FILES_DIR`, or `--state`. It holds sealed copies, so a stopped share
goes on where it was and a save survives the loss of every keeper. It is readable by you alone, as far as the
system knows users. One command works in it at a time; the lock of one that was killed is taken over as soon as its process is known to be gone, and
after five minutes when that cannot be known (another computer or container). What cannot be read any more is named, with the file to move away.
Deleting it loses nothing that is kept elsewhere; the next share of the same folder then needs `--join`, or it is put beside the old one under another name.

## 7. Where it really is

```bash
node scripts/hostless-places.mjs --node URL --cross-check URL --keeper ID@URL=OWNER ... --name STR.anna
```

It asks every keeper for pieces, checks each against the root two nodes agree on, and prints how many machines, network
addresses and owners **delivered**. It writes nothing. Two addresses may be one machine, and a keeper may fetch a piece
from another while it is asked: what is measured is who delivers.

## 8. The drill: can any one keeper go?

`scripts/hostless-drill.mjs` starts three keepers (or takes three that run), shares a private and a public folder,
switches the keepers off in turn and, each time, brings both folders back from nothing and compares every byte. It kills a
share in the middle, and an update after its record is signed and before a node has it, and goes on with both: the chain must name exactly one
version more. It makes a version while the first keeper is away, restores a keeper from a copy of its directory, which
must answer nothing while it is alone, and damages one, which alone must not give a wrong piece and must be whole on its
own disk afterwards. These are checked by asking that keeper alone, every piece. It prints what failed and exits 1 when
anything did. It takes away what it made and nothing else, and withdraws nothing unless `--begin-again` says so. Use an
account made for drills.

MEASURED 2026-11-23, on the private test chain of the home test machine, against **two different nodes** of it, three
keepers on loopback, one operator, an account made for drills: 23 steps, none failed, 457 s. Each kill (one while sending,
one after the record was signed and before a node had it) left the chain one version further and no more. Every folder
came back byte for byte without each keeper in turn. The VPS delivered every piece of the new version as soon as it was
back. The restored keeper answered 503 five times while it was alone and delivered every piece 50 s after the others were
back. The damaged one, alone, gave 8 right pieces, refused 2 and gave no wrong one, and was whole on its own disk 63 s
after the others were back. Run again without `--begin-again` on that account once its
keepers were gone, it stopped at the second step and the chain named the same versions before and after. **UNMEASURED:**
three machines, two operators, the public internet.

## 9. Not here yet

Files for a few people you choose; trees over 16 MiB; a program that watches a folder; two different people's keepers.
The public tree is in a space called `tree`. A website is another thing: the wallet's Hosting card makes it, in `site`.
