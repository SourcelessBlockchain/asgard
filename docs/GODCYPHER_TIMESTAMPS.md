<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# GodCypher timestamps

Written 2026-10-30, when the product formerly published as "real-world digital prints" took this
name and gained its two GodCypher layers. Where a figure is measured it says where; where it is
not, it says **unmeasured**.

A GodCypher timestamp fixes one earthquake in time from several independent directions: the
observatories that located it, the national time laboratories, Roughtime signatures, GodCypher's
Urdarbrunn counter-validator over a USGS earthquake window, and a three-party envelope that keeps
the raw evidence. It is a timestamp anyone can re-check. It is not a legal instrument, it is issued
by no accredited authority, and it claims no legal standing.

The explorer publishes them at `/timestamps` and `/timestamps/{id}`, explains the logic at
`/timestamps/godcypher`, and mirrors each as JSON under `/api/timestamps`. Every address from before
the rename (`/prints`, `/prints/{id}`, `/api/prints`, `/api/prints/{id}`, `/prints.js`) answers a
`308` to its new place, so no live link breaks.

## 1. The layers

| # | Layer | Code | What a pass means |
|---|---|---|---|
| 1 | Digest | `src/entropy/jord.ts` | the record is exactly these bytes |
| 2 | Observatories | `src/entropy/lynceus.ts` | two or more independent location solutions of the same earthquake are public at their publishers |
| 3 | Atomic watch | `src/entropy/horologium.ts` | the printer's clock, which stamped `madeAtMs`, was within tolerance of national laboratories. Unsigned |
| 4 | Seal | `src/entropy/jord.ts` | the printer key (Ed25519 + ML-DSA-65) signed exactly this digest |
| 5 | Signed time | `src/entropy/horologium.roughtime.ts` | Roughtime servers signed a nonce derived from the digest: it existed **no later** than their signed time |
| 6 | GodCypher countersign | `src/crypto/godcypher.countersign.timestamp.ts`, `src/entropy/jord.godcypher.ts` | the countersigned timestamp did **not exist before** the eighth-newest earthquake in a USGS window. A lower bound only |
| 7 | GodCypher sealed evidence | `src/entropy/jord.evidence.ts` | the raw evidence is sealed so that the printer, the archive and the witness together, and no fewer, can open it |
| 8 | Anchor | `src/entropy/jord.anchor.ts` | the digest is in a block whose header the verifier trusts. Not submitted yet: every anchor is pending |

Layers 5 to 8 sit outside the digest, because each is over it. A record made before layers 6 and 7
existed has no `godcypher` field; its digest is unchanged and the verifier reports both layers as
absent, never as passed.

## 2. The three-party envelope

The raw evidence of a timestamp is the material its conclusions were read from: every
observatory's whole answer, every national laboratory's SNTP packet as it came off the wire, every
Roughtime response, and the countersign's mix salt. It is sealed with `GodCypherPQProvider`:

- **The parties.** The **printer** (the host that made the timestamp) in the envelope's sender
  slot, the **archive** in the receiver slot, the **witness** in the witness slot. The archive and
  witness keys are held privately.
- **A hybrid encapsulation to each.** ML-KEM-768 combined with X25519, once per party, so each
  share needs both the lattice scheme and the curve broken.
- **One key from all three.** HKDF-SHA-256 over the three shared secrets. Its info input is a
  SHA-256 commitment over the version, the suite, every party id, every public key and all three
  ciphertexts. Binding the ciphertexts means a substituted encapsulation cannot derive the same
  key; binding the public keys means the key belongs to these three key holders and not to anyone
  who presents their ids.
- **AES-256-GCM**, with the version and the three ids as additional data, so an envelope cannot be
  re-attributed to other parties.
- **All three or nothing.** Any one key, or any two, recover nothing.
- **Why post-quantum here.** Ciphertext can be recorded now and decrypted once a large quantum
  computer exists. A signature only has to hold until it is checked; a sealed secret has to hold
  as long as it is kept.

The envelope is kept beside the store as `sealed/{id}.json` with the three public keys it was
sealed to; the record carries a commitment to it (`envelopeDigestHex`), each party's id and a
digest of its key, and the printer signs the record digest together with both GodCypher layers,
so no layer can be swapped for another one and evidence cannot be re-sealed to the public keys.
A record made under `jord-v2` commits to carrying the layers; one without them is reported as having
lost them. **Bound:** the provider refuses a ciphertext over 256 KiB, and a bundle is held
to 192 KiB of plaintext; over that, the largest observatory bodies are dropped first and named,
since each one's sha256 is already in the public record. **Measured 2026-10-30 on the recorded
fixture hour:** 6,713 bytes with no signed time (6,729 bytes of ciphertext), and 10,043 bytes with
the three recorded Roughtime responses. A six-hour window at M4.5+ is **unmeasured**.

**Unconfigured is reported, never faked.** With no parties configured every timestamp carries
`not sealed: GodCypher parties not configured` and the verifier says exactly that.

## 3. The Urdarbrunn counter-validator over a timestamp

The design is `docs/design/GODCYPHER_COUNTERSIGN.md` and its claim carries over unchanged.

- **What is countersigned.** The timestamp's record digest, together with the digest of one USGS
  feed window, signed by the printer's Gemini key (Ed25519 + ML-DSA-65). Over a block, the same
  validator signs a fold of the block's cryptographic commitments.
- **The beacon.** A SHA-256 over the window's address, the time USGS says it published it, and
  every earthquake in it by id, origin time, magnitude, latitude, longitude and depth at a fixed
  rounding.
- **Which window.** The window that holds this earthquake: the `hour` feed when it carries the
  earthquake's USGS event and clears the 32-bit entropy floor, otherwise the `day` feed. An
  earthquake USGS did not report is in neither; the record says so, and the bound still holds.
- **The eight-newest rule.** Both routes use the same rule: the bound is the oldest of the eight newest earthquakes in the window (on the catalogue route, of the eight newest matched, less the five-second tolerance), so it never rests on one earthquake and moving it later would take eight guessed at once. That makes an honest bound looser by design than the newest earthquake, typically by tens of minutes in a busy day window.
- **What it proves: no earlier than the earthquakes in the window.** A digest that commits
  to an earthquake cannot be computed before it happens, so the countersign cannot predate the
  newest one. **Not the window's publication.** The feeds roll: almost every earthquake in a window
  was public in the window before it, and what is new is a few events and the millisecond USGS
  stamps the window with, about sixteen bits. A printer could precompute countersigns for upcoming
  windows, so the publication is reported as "published by" and never as a proven bound. Corrected
  2026-10-30 after review: this line first claimed the publication as the bound.
- **Why it is not an upper bound.** Nothing in it says how late it was made. The upper bound is
  layer 5 (Roughtime), the national laboratories' judgement of the printer clock (layer 3), and the
  chain anchor once one is submitted (layer 8).
- **The independent re-fetch.** The verifier fetches the window itself. The live feed keeps no
  archive and moves on about once a minute; after that the verifier reads every earthquake of the
  window from the permanent USGS catalogue (`src/entropy/stele.ts`). A live re-fetch confirms the
  eighth-newest earthquake's origin as the feed reports it. On the catalogue route every earthquake the
  catalogue holds must match the hashed values inside its revision tolerance, or nothing is
  confirmed; a withdrawn one is not counted; a repeated event id is refused; at least eight must
  match; and the bound is the CATALOGUE's origin of the oldest of the newest eight matched, less the
  five-second tolerance, never a time the proof supplied. Moving it later would take eight
  earthquakes guessed before they happened. Corrected again on 2026-10-30: the first catalogue rule dropped out-of-tolerance earthquakes and took the newest match, so many guesses at the next earthquake cost nothing and one hit set the bound. Nothing in a proof may be
  later than the verifier's clock, and a window may not claim publication before its own newest
  earthquake. A verifier that reaches neither the feed nor the catalogue says so and does not pass.

| Outcome | When |
|---|---|
| confirmed | the signature verifies over this digest and window, and the verifier's own re-fetch reproduces the window: live, or enough of its earthquakes matching the catalogue within tolerance |
| refuted: signature | it does not verify under the key it names, or names a key other than the printer's |
| refuted: subject | it is over another digest: a countersign cannot be moved onto another timestamp |
| refuted: window | the window digest does not recompute from its own earthquakes, a re-fetch of the same window disagrees, or the catalogue positively holds no such earthquake |
| refuted: self-contradicting date | its own dates cannot all be true, or one is later than the verifier's clock. This catches only a proof that contradicts itself; a late countersign by an honest clock only weakens its own bound |
| not confirmed: not re-fetched | the offline checks pass and nobody re-fetched the window |
| not confirmed: unreachable | neither the feed nor the catalogue could be read |
| not confirmed: thin window | too few earthquakes, or too few matching the catalogue, to be unpredictable |
| flagged: stale window | its newest earthquake predates the timestamp's own, or it is hours older than the record: a real, weaker bound |
| not countersigned | no window could be read when the timestamp was made; the reason is in the record |

## 4. What runs today, and what is a library

| Part | Today |
|---|---|
| The countersign on each timestamp | runs on every timestamp the poller makes, whenever a USGS window can be read |
| Sealed evidence | runs on the printing host once the three party keys are configured there |
| Opening sealed evidence | a command, `node scripts/jord.mjs open-evidence`; needs all three secret keys |
| Re-fetching a countersign window | runs when a verifier asks: `node scripts/jord.mjs verify FILE --refetch` |
| Urdarbrunn over a block | a command (`strblk countersign`); no block carries a proof. The explorer checks a seal offered for a block on its block page (§6); none is offered today |
| The classical three-secret GodCypher provider | a library; nothing calls it |
| The chain anchor | built, not submitted: every anchor is pending |
| Consensus | nothing reads a timestamp, a countersign or a sealed bundle |

## 5. Operating it

The poller runs inside the explorer process, opt-in. Every variable keeps its original name and
gains an alias; the original wins when both are set.

| Variable | Alias | Meaning |
|---|---|---|
| `SOURCELESS_SEISMIC_PRINTS=true` | `GODCYPHER_TIMESTAMPS=true` | start the poller |
| `SOURCELESS_SEISMIC_PRINTS_DIR` | `GODCYPHER_TIMESTAMPS_DIR` | the store directory (default `.sourceless/prints`) |
| `SOURCELESS_SEISMIC_PRINTS_MIN_MAGNITUDE` | `GODCYPHER_TIMESTAMPS_MIN_MAGNITUDE` | the threshold (default 5) |
| `SOURCELESS_SEISMIC_PRINTS_KEY_PASSPHRASE` | `GODCYPHER_TIMESTAMPS_KEY_PASSPHRASE` | seals the printer keys |
| `GODCYPHER_TIMESTAMPS_PARTIES` | — | the parties file; default `godcypher-parties.json` in the store directory |

```
node scripts/jord.mjs godcypher-keys --role archive --out DIR   # one party, on its own host
node scripts/jord.mjs godcypher-parties --printer P --archive A --witness W --out FILE
node scripts/jord.mjs verify timestamp.json --refetch [--sealed sealed.json]
node scripts/jord.mjs open-evidence sealed.json --timestamp timestamp.json --printer KS --archive KS --witness KS [--out FILE]
```

**A depth an observatory does not publish is never a measured 0 km (2026-11-23).** An empty depth
cell used to be read as 0, hashed into the timestamp and confirmed as exact on `--refetch`. A window
read now drops such a row with the reason, so a new timestamp never carries an invented depth. A
timestamp already made from such a row keeps its digest and its 0 km; a re-read finds the row,
says the observatory publishes no depth for it, and reports the `observatories` check as
`unverifiable`: the 0 is neither confirmed nor called a contradiction. The same answer is given for
any report an observatory now holds with values beyond `GAIA_REVISION_TOLERANCE` (Stele's rule):
a revision inside it passes, one beyond it does not corroborate the timestamp and does not refute it.

Each party keystore is written only under its own passphrase, never in the clear. Only
`godcypher-parties.json`, which holds public keys alone, is needed by the poller. `open-evidence`
also checks the opened bundle against the record: every body against its digest, every SNTP
exchange against its reading, the Roughtime responses, and the salt against the countersign.

The countersign needs outbound HTTPS to `earthquake.usgs.gov` (the summary feeds), which the
observatory reads already use. Nothing here needs a new inbound port, and the explorer stays GET
and HEAD only.

## 6. A block's time, confirmed by GodCypher (added 2026-11-09)

The block page, the transaction page (through its block) and `/api/block/{height}` carry a
`godcypher` state for every block, computed on the request by Dagr (`src/explorer/dagr.ts`):

| State | When |
|---|---|
| `confirmed` | a seal exists and every check passed here: the Urdarbrunn signature, a published GodCypher key valid at the time the seal states, this genesis, this height and a non-empty hash equal to this block's, this block's fold, an earthquake window whose digest recomputes over at least eight distinct earthquakes (a repeated id is refused), dates that agree with each other and are not later than the explorer's clock, and a stated time no earlier than the block and within 15 minutes after it |
| `late` | every check passed but the seal states it was made more than 15 minutes after the block: it states the block existed by then, and does not confirm the block's own time |
| `skewed` | every check passed (the key valid at the block's time as well as at the stated one) but the seal states it was made up to 2 minutes BEFORE the block: within what the producer's clock and the sealer's are ASSUMED to differ by (unmeasured), so neither a confirmation of the block's time nor a failure. `facts.lagMs` is the negative number it is, never clamped. A seal stating a time more than 2 minutes before the block is `failed` (`before-block`) |
| `failed` | a seal filed for this block exists and a check failed; the failing check is named. A refused seal's statements are published as no fact: `facts` is null, the reason is a fixed sentence, and only the seal itself, rebuilt from its signed fields, rides along |
| `awaiting` | this explorer holds no seal for the block. **Every Asgard block today.** Also a block whose height has a seal filed for another block at that height (a fork), or an unreadable one: `note` says which |
| `no-block` | a pending transaction: there is no block time yet |

**What it does not check: the earthquake window against USGS.** That needs a network fetch, and the
page says so beside every seal. Anyone can check it without the explorer: take the seal from
`/api/block/{height}` (`godcypher.seal`), the block from `blockByHeight`, and run
`strblk countersign --verify seal.json --block block.json --network asgard` and `strblk beacon --verify seal.json`.
`--network asgard` compares the seal's genesis with the one this build pins for Asgard; without a
chain flag the verb prints the chain as not checked.

**Where seals and keys come from, kept apart.** `GODCYPHER_BLOCK_SEALS_DIR` names a directory of
`blocks/<hash or height>.json`, each a seal exactly as `strblk countersign --block FILE --key FILE
--out FILE` writes it (hour feed; a file over 128 KiB is refused unread; the hash name is read first,
and a broken one does not hide a good height file). `GODCYPHER_BLOCK_SEAL_KEYS` names the published
key file, `{ "keys": [ { "publicKeyHex", "validFromMs", "validToMs"? } ] }`, public keys only. It is
never read from inside the seals directory, compared by real path so no symbolic link or junction on
either side gets round it; it is opened by that real path, refusing a link in its last part on POSIX
only (`O_NOFOLLOW`; Windows defines no such flag, so a link swapped in after resolution is followed
there), and on a POSIX host only when the OPENED file (`fstat` on its descriptor, not a separate `stat`) is owned by the
explorer's user and writable by nobody else. On Windows the ACL is not checked: Node reads none, and an
`icacls` check would block the request path or cache a verdict an ACL change outlives, parse localised
output, and only approximate effective access; the explorer is served from Linux, and on Windows the
key file's place is the whole rule. All of this separates the key file from whoever writes the
SEALS: on a host where one user both writes seals and runs the explorer, that user can write the key
file too and the place rule is all there is, so the sealer gets its own user. A skewed seal's key
must be valid at the block's own time as well as at the time the seal states, so a withdrawn key
cannot reach a later block by stating an earlier time. A key that is not a canonical, prime-order ed25519 point voids the
list. Every seal and key file is opened non-blocking and must be a regular file by its own descriptor,
so a named pipe in the seals directory is refused at once rather than holding the explorer.
Each key counts between its two dates, judged against the time a seal STATES, which is only as strong
as that statement: a holder of a withdrawn key can state an earlier time over an old public window, so
a leaked key is withdrawn AND its seals re-examined. The explainer (`/timestamps/godcypher#block-seals`)
publishes the keys with their dates and lists what the CLI commands do not check. Neither set, no key
is published and every block is awaiting. A judgement is cached per block hash, seal file identity and
key list, where a file's identity is the SHA-256 of the bytes read, so a file rewritten in place with
its size and times put back is judged again; only the clock comparison is redone per request, and a
search never evaluates a seal. No command reports a block's seal state; the explorer's
`/api/block/{height}` is the one place it is read, so there is no CLI wait for a seal to add. **Nothing produces seals continuously yet**: a
sealer that countersigns each new block as it lands, and the published key it signs with, are
owner and operations work, not code in this tree.

**One limit of the design, stated.** A countersign proves the signature was not made before the
earthquakes in its window, and the signature covers the block hash, so the block existed by the
seal's time. It does not prove the block did not exist *earlier*: a lower bound on the block's own
time would need the block to commit to something unpredictable, which is a consensus change. That
is why "confirmed" is held to a seal stating a time within minutes after the block, and a later one is "late".

---

*Created by Alexandru Marius Stratulat and the SourceLess Team.*
