<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# JSON-RPC reference

*Created by Alexandru Marius Stratulat and the SourceLess Team.*

**Iris** is the public JSON-RPC endpoint — the public path by which a record from outside
reaches the chain. The method tables below are GENERATED from the catalogue in `src/network/iris.ts` - the same
array a node returns from `GET /rpc` - by `scripts/generate-json-rpc.mjs`, and
`npm run rpc:doc:check` fails the build when they drift.

That sentence used to be here without the generator behind it, and the page drifted exactly as
it promised it could not: eleven rows described records as gossiped over Kvasir when the
door queues them locally and reaches no peer. A claim of being generated is worse than no
claim, because a reader who believes it stops checking the page against the node.

<!-- generated: methods. Do not edit by hand - run npm run rpc:doc -->

100 methods: 63 reads, 2 compute, 35 writes.

## Reads

| Method | Parameters | What it answers |
|---|---|---|
| `getStatus` | `{}` | chain id, height, head hash, pending count, whether a write submitted here reaches the network, and any recorded fork: finalityConflict for one that may still matter, staleBranchRejected for an old lost tie seen late or a one-block tie this node watched lose (lostTie; information only) |
| `submissionReach` | `{}` | whether a record submitted here leaves this node, and when it does not, why not |
| `parameters` | `{}` | the consensus parameters actually in force, governed values included, with the measured interval between blocks beside the configured slot |
| `consensusSchedule` | `{}` | the consensus rule schedule this node holds: each version and its activation height with its source (the realm's genesis, or a schedule-rules vote with the proposal and the block that enacted it, unknown with the reason when this node cannot trace it), the version at the head, the next activation if any, and the versions this build refuses to schedule as incomplete |
| `genesis` | `{}` | the genesis hash, the genesis chain id, and the two chain bindings a signature must carry |
| `blockByHeight` | `{ height }` | one block, whole, by its height. null past the head, because polling for the next block is not an error |
| `refusedRecords` | `{}` | records this node considered and did not seal, each with the reason - the answer to 'it was accepted and nothing happened' |
| `finalityConflicts` | `{ limit? }` | every branch this node recorded crossing below its depth line, newest first, at most 64 per answer: where it forked, the competing head, whether fork choice ranked it above this node's chain (wouldHaveWon) and whether a signature quorum backed the line it crossed, and whether it is a stale branch (staleBranch: an old lost tie seen late, information only). The answer carries the total held and how many of all of them would have won. Read-only |
| `attestationRetention` | `{ height }` | what the attestation set for a height IS, not merely how long it is - the answer to "the array was empty and nothing told me whether nobody signed or this node stopped holding them" |
| `blockByHash` | `{ hashHex }` | one block, whole, by its hash, or null when this node holds none. `hashHex` is 64 hex characters (upper case is read as lower); anything else is refused -32602 |
| `blockRecordsPreimage` | `{ height }` | the exact string the records root of a block is the sha256 of, so a light client that verified the header itself can hash it to that root and then read the bonds, presence and governance records under it rather than take the word of this node for them. null past the head |
| `blockRange` | `{ fromHeight, count? }` | a bounded run of blocks from a height, for an indexer catching up; `count` defaults to 20, at most 50 blocks come back whatever it asks for, a count of zero or below is refused -32602, and the answer carries `nextHeight`, which is where to ask from next |
| `addressHistory` | `{ address, depth? }` | transfers touching an address, newest first, so a wallet can show what it RECEIVED and not only what it sent; scans at most the recent-block window and the answer carries `reachedGenesis`, true when that window covered the whole chain |
| `transactionProof` | `{ txId }` | a merkle proof that a transaction is in a block, with the header root to check it against, or null when no block this node holds carries it. `txId` is 64 hex characters (upper case is read as lower); anything else is refused -32602 |
| `balances` | `{ address }` | all seven ledgers for one address, with the rule each imposes, plus the settled and next nonce |
| `nonce` | `{ address }` | the settled nonce, the nonce the next signature must carry, and how many are in flight |
| `delegations` | `{ master?, delegate? }` | live Gefjon spending authorities, with how much of each cap this window has left |
| `transaction` | `{ txId }` | queued, settled, final, diverged, abandoned or honestly unknown. `txId` is 64 hex characters (upper case is read as lower); anything else is refused -32602 and never searched for. `unknown` is not `rejected`, and its `lookup` says whether older blocks were searched. A sealed answer carries `finalityCertificate`: the committee certificate covering its block (signers, signatures, committee epoch) for a client to re-verify, or `absent` with the reason |
| `domainHolder` | `{ domain }` | who holds an STR.domain, allocated or proved, or nothing |
| `domainOf` | `{ address }` | the proved STR.domain an address holds, or nothing. The inverse of domainHolder, and the only way to learn a name the CHAIN derived rather than one a wallet claimed |
| `domainTenure` | `{ domain }` | who holds a proved STR.domain now, the chain time they came to hold it, and whether it is being given up - what a reader needs to tell an identity attribute written in this holder's tenure from one a previous holder wrote |
| `findDomain` | `{ domain, address?, suggest? }` | the whole standing of a name: available, booked, held, in burn cooldown, or barred to `address`. A `null` from domainHolder cannot tell those apart. A held name its holder has relinquished stays held and carries `relinquished` (by, atMs, height, lapseEligibleAtMs, lapseRemainingMs); `summary` names every way a held name leaves its holder: a Handsal sale, a key rotation, a burn, or a relinquish then a lapse burn |
| `wnft` | `{ wnftId }` | a wNFT as the chain holds it: entries, versions, slaves and the lock |
| `wnftSequence` | `{ wnftId }` | the next sequence number an identity record must carry |
| `wnftAttribute` | `{ wnftId, key }` | the active value of a PUBLIC attribute. A private entry is a commitment and is never opened here |
| `contractNonce` | `{ caller }` | the next call nonce a contract authorization must sign over, queued records included |
| `contractCatalog` | `{ address }` | the callable ABI of a deployed contract. An address that is not one is refused -32602; an address with no contract deployed is refused -32001 |
| `contractEvents` | `{ address, after?, limit? }` | a page of the event feed of a deployed contract, oldest first, after the sequence cursor `after`. Paged and clamped: at most 256 events and 1 MiB of rows, and the answer says which cap it hit (`clamped`), how many events this node retains and has dropped, whether more remain and the cursor to ask from next. An event too large to fit a page alone comes back with its args withheld and their size stated |
| `contractStorage` | `{ address, after?, limit? }` | a page of a contract's storage slots in key byte order, after the key cursor `after`. Paged and clamped: at most 512 slots and 1 MiB of rows, and the answer says which cap it hit (`clamped`), how many slots the contract holds, whether more remain and the cursor to ask from next. A value too large to fit a page alone comes back withheld with its size stated |
| `governanceState` | `{}` | the parameters in force and the assembly that decides them |
| `governanceProposal` | `{ proposalId }` | one governance proposal by its 32-hex id, from chain state: its text (the title, held in full in state) and typed action, status, the tally of its stored ballots with turnout and quorum, and its timelock state judged at the head block. A proposal passed by turnout at the close of its window has no timelock start and is reported `cannot-execute-no-timelock-start` (register G01). Null when no proposal has that id; an id that is not 32 lower-case hex is refused -32602 |
| `validatorRoll` | `{}` | the Einherjar roll: the validator roll at the height of the head, with every admission, eviction and suspension that got it there. Wherever the bond-driven rule (rule version 5) is not in force the seated set is derived from this roll and they are the same seats; under that rule the seated set also holds every bonded seat, which is on no Einherjar roll. See seating |
| `validatorBonds` | `{}` | how much of the assembly roll a slash can reach: seats, bonded seats, unbonded seats (ejectable and NOT slashable), seats unbonding, and the STR bonded and ever slashed, as decimal strings, with the sentence that says what the numbers mean. Counted from chain state on both sides |
| `seating` | `{ height?, after?, limit? }` | who is seated at a height (the head when none is given): the set that may seal there, in the rotation order Tyr follows, each seat marked genesis (the genesis declared its address) and bonded (a live Fenrir bond, read from the register at the head whatever height is asked). At most 256 rows per answer from the cursor `after` (a seat domain); `next` is the cursor for the next page, null on the last. Counts of seats, genesis seats and bonded seats cover the whole seating. known:false with the reason when this node holds no seating for the height or it is above the head |
| `committee` | `{ height? }` | the Domr committee a quorum is measured over at a height (the head when none is given), with its threshold and reserved places, each member marked genesis and bonded. While the bond-driven rule (rule version 5) is not in force there is no committee: the answer is active:false with an empty member list and the reason, and the quorum is the whole seated set (see seating). Bounded by the committee size |
| `seatRoll` | `{ seat?, after?, limit? }` | the seats the signed seat roll admits above the genesis seats (rule version 8, Sessrumnir), in seat-name order: each seat's pool (supernova, quasar or team), the class it earns ARSS at (a team seat earns as a supernova), its payee, its seal address and key fingerprint, and its state for the epoch of the next height (pending, seated, excluded when a validator roll seat holds its name or address, or retired) with the epoch it holds from, and any change already sealed that governs later (next). One seat by `seat`, or at most 256 rows from the cursor `after` (a seat name); `next` is the cursor for the next page, null on the last. Counts cover the whole roll, beside both key schedules and the last round folded. Below rule version 8 the roll is empty and reason says why |
| `seatStatus` | `{ address }` | one address against the seat questions at the head: seated or not and its place in the rotation, genesis seat or not, bonded or not and the bond, on the committee or not, present for this epoch or not, and the last height it sealed. An answer this node cannot give is null with the reason beside it. The last sealed height comes from a scan of the same recent window a transaction lookup reads, and reachedGenesis says whether that window was the whole chain. rule7 is its standing under rule 7: whether the rule is scheduled, in force at the head and complete in this build; its genesis standing (floor, moved or none, by STR.domain where rule 7 is in force, with the move cool-down, by declared address elsewhere), and whether fork choice counts its seals and from which height, given that fork choice reads the roll a fixed lag below each block; and the bonded share of the seating against its 1/3 cap and the churn limit per epoch |
| `organisation` | `{ domain }` | an organisation and its departments: who holds it, who may sign for it, and where each department is paid. A department is NOT a signer |
| `collateralReserves` | `{}` | reserves held against minted $TR, so a holder can check the peg themselves |
| `bridgeAttestors` | `{}` | the keys this chain's genesis authorises to mint $TR. An empty list is a real answer |
| `accountAuthority` | `{ address }` | where an account authority is now, and the rotation index the next rotation of it must carry |
| `zk13RingMembers` | `{ limit?, after? }` | a page of the proved STR.domain holders a ZK13 ring may name, ascending by public key - the order a ring must be in. A member is listed when chain state holds a key the membership rule of the chain accepts (deriveAddress of the key is a proved holder) and the point check of the verifier passes. Holders whose key state does not hold - genesis and chain-settled names, sold or rotated names, post-quantum accounts - are counted by reason in `unlisted` and never listed. At most 64 rows; `next` is the cursor to pass as `after`, null on the last page. Answered from an index rebuilt once per head |
| `zk13Standing` | `{ proposalId, keyImageHex? }` | whether a ZK13 attestation about a proposal could still land: whether the proposal is live, and, given a key image, whether it is already spent on that proposal. The two chain lookups besides ring membership, answered before submitting rather than learned from a refusal |
| `space` | `{ spaceId }` | one hostless space as this chain holds it: creator, visibility, price and the manifest root its content commits to. Public chain state, so no signature is asked for |
| `spaceList` | `{ limit?, after? }` | the hostless spaces this chain holds, in chain order, one page at a time: at most 64 rows, and `next` is the cursor to pass as `after` for the following page (null on the last). Says nothing about content: the chain never sees a chunk |
| `spacesFor` | `{ reader, limit?, after? }` | the spaces that name one reader — { kind: address\|domain, id } — as their creator or on a grant, from the registry index rather than a scan, paged like spaceList. Each row says the role, any lapse height and whether the grant has lapsed. Public chain state, so no signature is asked for. A reader is checked as what it names, and an address reader that is not an address on this chain is refused -32602 even though the chain stores an address grantee as written (src/hostless/oort.ts): a grant to a malformed address is one no wallet can ever read, so asking about it is answered as the typo it almost certainly is |
| `spaceRecords` | `{ spaceId }` | the creator-signed Oort records that built a space — create, grants, revokes and rotations. A light reader replays them itself to derive the anchored root from the creator's signature rather than this node's word. Public chain state, not a block body |
| `spaceHolders` | `{ spaceId, chunks?, whoHolds? }` | which nodes this node believes are holding a space, from its own Arecibo index, whether it is announcing the space itself, the own id of this node (what a key request names as its audience), whether it runs --who-holds, what it keeps for one creator, and, with chunks, whether a version of that many would be kept here now. With whoHolds true, which is priced as a write and limited per caller, a node that runs --who-holds also asks its who-holds peers about a public space now, says whether it did and how long their answers may take, and what they name joins its index for the next ask; an older node ignores it |
| `occultationInbox` | `{ domain }` | a participant's published inbox key — the hybrid KEM public key a sender seals to — as this chain holds it, or null. Public chain state |
| `occultationThread` | `{ threadId, reader? }` | a thread as this chain holds it: its head, its current key epoch, its opener, its current participants and every member it has ever had. The head is what a new post must name. With reader, also this chain's verdict on whether that domain may read the current epoch. Null for a thread this chain has never seen |
| `occultationTranscript` | `{ threadId, from?, limit? }` | a page of a thread's transcript index: each post's position, sender, epoch, commitment, the head it extended, the height it landed at, and every reader who has signed a receipt for it. Commitments only — the chain holds no message body, so neither does this. Paged and clamped; the answer says what it clamped to and whether more remain |
| `occultationPost` | `{ threadId, commitmentHex }` | one post as this chain holds it and the readers who signed for it — did the message land, where in the thread, at what height, and who acknowledged it. A receipt says a reader who MAY read was willing to sign for the message; it is not proof of delivery, which no chain can see |
| `occultationMayRead` | `{ threadId, reader, epoch }` | whether this chain says a domain may read a thread at a given key epoch, and the reason either way. Asked about an epoch and not about the present, because a message belongs to the epoch it was written under |
| `occultationNonce` | `{ address }` | the highest Occultation nonce a signer has SETTLED, or null for one that has never signed here. Settled, not pending: a client producing several records before the next block counts up locally from this |
| `occultationRekey` | `{ threadId, epoch }` | the wrap commitment per participant that the open (epoch 0) or rekey record of a thread epoch carried, and the height and block it landed in, from a NODE-LOCAL index of the blocks this node holds. Not chain state and in no state root: a miss says whether it is authoritative (complete) or only this node not knowing (pruned, catching up). A reader checks a delivered wrap against this before keeping its key |
| `courierStatus` | `{}` | whether this node runs a Talaria courier for STR.talk, the reason when it does not, how full it is in counts only, and every bound it holds itself to. Off by default; never on a validator seat |
| `talkRoomsStatus` | `{}` | whether this node holds STR.talk rooms, the reason when it does not, its board id (which every signed board request names), how full it is in counts only, and every bound. Off by default; never on a validator seat |
| `talkRoomList` | `{ limit? }` | the busiest open rooms this courier holds: name, room id, post count and the time of the last post. Open rooms are signed, readable by anyone |
| `talkRoomRead` | `{ rooms: [{ roomId, afterSeq? }] }` | a page of posts after each cursor, for up to 16 open rooms. Anonymous: an open room is signed and readable by anyone, and is not encrypted. Posts the room creator hid are not served |
| `inclusionLatency` | `{}` | how long transactions this node held waited for the block that sealed them, from its first sight of each to the producedAtMs of the including block: p50, p90, p99 and max over the last 200 blocks and the last 24 hours, with sample counts and whether each window is covered in full. Passive and aggregate: no transaction id and no address. One node's reading, and the producer's clock set against this node's |
| `ghostFollowerStatus` | `{}` | whether this node serves the Ghost follower reads, the reason when it does not, how full its index and event log are, and every bound it holds itself to. Not settlement. Off by default; never on a node that holds a seat key or seals |
| `ghostTransaction` | `{ txId }` | what ONE follower saw of one transaction: whether it heard it, whether it heard a different spend at the same (sender, nonce), whether a block it holds includes it, and whether such a block was reorganised away. Not settlement and not a promise of inclusion; the transaction method says whether a block is settled at depth. Never on a node that holds a seat key or seals |
| `ghostEvents` | `{ after?, limit? }` | a page of this follower's reconciliation events after the cursor `after`, oldest first: a transaction it saw that no block carried in the in-flight window, one whose block was reorganised away, and one displaced by a different spend at the same nonce. At most 256 per page; `next` is the cursor to pass back. Bounded, with what was forgotten counted. Not settlement. Never on a node that holds a seat key or seals |

## Compute

| Method | Parameters | What it answers |
|---|---|---|
| `succinctCheckpoint` | `{}` | this node's Urd checkpoint — the constant-size recursive proof folded over its whole chain, so a light client that folded the chain itself can compare its own proof against this node's at the same height in one 32-byte comparison. Priced as compute: the fold recomputes a hash per block, and a node still folding its history refuses with how far it has got |
| `simulateCall` | `{ address, functionName, caller, args?, trace? }` | runs a call against current state and commits nothing. Gas-bounded. Not a promise: state may move before a queued call is sealed. Set trace:true for a node-local developer-mode per-step VM trace |

## Writes

| Method | Parameters | What it does, and where the record goes |
|---|---|---|
| `submitTransaction` | `{ record }` | a signed transfer. Announced to the network when this node has a runtime |
| `allocateDomain` | `{ record }` | a signed STR.domain claim. Announced. An allocated domain may RECEIVE and nothing more; submitRegistration is what admits a transaction |
| `submitRegistration` | `{ record }` | a signed STR.domain proof, which locks 1000 STR. Announced. Takes a proof, never a key |
| `submitWnft` | `{ record }` | an identity record: a new version, a hide, a burn, a slave. Announced to the network when this node has a runtime: it is gossiped over Kvasir and sealed by whichever node leads next, rather than waiting for the slot of THIS node. Checked at this door for shape, size and signature before it is announced. See submissionReach |
| `submitGovernance` | `{ record }` | a proposal, a ballot or an execution. Announced to the network when this node has a runtime: it is gossiped over Kvasir and sealed by whichever node leads next, rather than waiting for the slot of THIS node. Checked at this door for shape, size and signature before it is announced. See submissionReach |
| `submitCollateral` | `{ record }` | a bridge mint or redemption, signed by a genesis attestor. Does NOT gossip |
| `submitCollateralVeto` | `{ record }` | holds a pending bridge mint that ONE declared attestor says is fraudulent, signed by that attestor. Announced to the network when this node has a runtime, unlike every other record submission here, because the challenge window is 600 blocks and a veto waiting for this node slot may arrive after the mint has credited. Holds indefinitely and does not reverse; governance is the only release |
| `submitAttestorSuspension` | `{ record }` | fetters a bridge attestor whose key a quorum believes is compromised. Announced, for the veto reason. From the next block the signature stops counting toward a mint quorum. The threshold is counted against the DECLARED set and never the active one, so a suspension can only make minting harder |
| `submitDomainBurn` | `{ record }` | a signed burn: the one path back out of the 1000 STR lock. Announced to the network when this node has a runtime: it is gossiped over Kvasir and sealed by whichever node leads next, rather than waiting for the slot of THIS node. Checked at this door for shape, size and signature before it is announced. See submissionReach |
| `submitDomainRelinquish` | `{ record }` | a signed relinquish: gives a name up and starts a 30-day lapse clock. Refunds nothing and frees nothing yet. Announced to the network when this node has a runtime: it is gossiped over Kvasir and sealed by whichever node leads next, rather than waiting for the slot of THIS node. Checked at this door for shape, size and signature before it is announced. See submissionReach |
| `submitDomainLapseBurn` | `{ record }` | a signed lapse burn: destroys a relinquished name after its 30 days. The refund goes to the FORMER HOLDER, never to the executor. Announced to the network when this node has a runtime: it is gossiped over Kvasir and sealed by whichever node leads next, rather than waiting for the slot of THIS node. Checked at this door for shape, size and signature before it is announced. See submissionReach |
| `submitWnftTransfer` | `{ record }` | a domain sale, signed by BOTH parties over identical bytes. Announced to the network when this node has a runtime: it is gossiped over Kvasir and sealed by whichever node leads next, rather than waiting for the slot of THIS node. Checked at this door for shape, size and signature before it is announced. See submissionReach |
| `submitGefjon` | `{ record }` | a spending delegation: a grant or revocation signed by the master, or a spend signed by the delegate. Announced to the network when this node has a runtime: it is gossiped over Kvasir and sealed by whichever node leads next, rather than waiting for the slot of THIS node. Checked at this door for shape, size and signature before it is announced. See submissionReach |
| `submitFenrir` | `{ record }` | a validator bond record - Fenrir: a bond posted, its unbonding begun, or its withdrawal taken. Signed by the key that SEALS BLOCKS, because that is the key an ejection names, and a bond signed by any other key is refused at this door. Announced to the network when this node has a runtime: it is gossiped over Kvasir and sealed by whichever node leads next, rather than waiting for the slot of THIS node. Checked at this door for shape, size and signature before it is announced. See submissionReach |
| `submitWrapRecord` | `{ record }` | a signed WSTR wrap or unwrap. Announced to the network when this node has a runtime: it is gossiped over Kvasir and sealed by whichever node leads next, rather than waiting for the slot of THIS node. Checked at this door for shape, size and the holder's signature before it is announced. A waiting wrap is counted in nonce and balances.nextNonce. See submissionReach |
| `submitKeyRotation` | `{ record }` | an account key rotation: signed by BOTH the retiring key and the new one over identical bytes. Moves the STR.domain, the lock and every balance to the new address and retires the old one. Announced to the network when this node has a runtime: it is gossiped over Kvasir and sealed by whichever node leads next, because a holder rotating off an exposed key is racing whoever holds it. Checked at this door for shape, size and both signatures before it is announced. See submissionReach |
| `submitZk13Attestation` | `{ record }` | an anonymous attestation about a live governance proposal, ring-signed by one of the proved holders it names without saying which. One per request: a second attestation in the same batch is refused unparsed. A record whose nullifier is already pending on this node is answered already pending before anything is charged. Then shape, size, the live proposal, ring membership and the nullifier; then the ring is charged to a per-caller (IPv4 address or IPv6 /64) budget and to the ONE node-wide ring budget this door shares with the relay gate, and only then is the ring signature verified, so a refused record costs no ring allowance. Announced to the network when this node has a runtime: flooded on Kvasir and sealed by whichever seat leads next. See submissionReach |
| `deployContract` | `{ source: { name, source, compilerVersion? }, deployer, salt?, authorization? }` | queues a deployment and returns the address it will have. Nothing executes here. `compilerVersion`, when given, is checked BY NAME against the compiler this node runs and the rule version in force, and a mismatch is refused rather than compiled - the address is derived from the bytecode THIS node builds, so a foreign compiler is a different address on every node that runs one. The answer carries a `reach`. A node that seals queues the record on itself and passes it to no peer, so it is sealed when THIS node next leads a block. A node that does not seal refuses it, in words, before compiling anything, unless it runs with --contracts-to-peers (a public RPC follower whose peers are seats): it then checks the record in full and passes it one hop to its own peers, and the next of them to lead a block seals it |
| `callContract` | `{ address, functionName, caller, args?, authorization? }` | queues a call for the next block. Returns a receipt, not a result — use simulateCall for that. Like a deploy: queued on a node that seals, refused by a node that does not, or passed one hop to its peers by a node run with --contracts-to-peers. The receipt carries that `reach` |
| `submitOortRecord` | `{ record }` | a signed Oort record — create, grant, revoke or rotate. Announced to the network when this node has a runtime: it is gossiped over Kvasir and sealed by whichever node leads next, so a space does not wait for the one seat a public endpoint happens to front. Checked at this door for shape, size, Styx and the creator signature against this chain before it is announced. See submissionReach |
| `spaceAnnounce` | `{ request, beacon }` | a creator-signed beacon, so this node announces it is holding the space. Refused unless the request is signed by the space's creator and the chain says the space is public |
| `spacePublish` | `{ request, manifest, chunk }` | one sealed 256 KiB chunk into this node's store, for it to serve. Refused unless the request is signed by the space's creator. No key crosses this door and this node cannot read what it serves |
| `spaceFetch` | `{ request }` | asks the holders Arecibo named for a whole space epoch, on behalf of a reader the chain says may read it. Returns a verdict, not the content |
| `spaceManifest` | `{ request, epoch?, chunks?, rootHex?, prove? }` | what this node holds of a space and which chunks are still missing. With rootHex, the version under that content root from every version this node still holds, or null, with the root asked echoed back (an older node ignores it and answers its current version). With prove { nonceHex }, also a proof that this node holds the 3 pieces of the version answered that the nonce fixes, each hashed under the nonce and the whole signed by this node's own keys, or null and why: busy, at once, past this node's proofs a second for everybody or for one caller. With chunks, the space's creator is also told whether a version of that many would be kept, and what they use of their share. Priced as a write: it costs a signature verification |
| `spaceChunk` | `{ request, epoch, index }` | one sealed chunk and its Merkle proof, to a reader the chain says may read it. Ciphertext only — the space key is never here, in either direction |
| `spaceDeliverEnvelope` | `{ envelope }` | a Perihelion key envelope: the space key wrapped to ONE reader's KEM public key and signed by the space's creator, kept on this holder for that reader to fetch. Refused unless the signature is the creator's on this chain and the chain admits the reader. This node cannot open it, and neither a validator seat nor a node set to hold no content (SOURCELESS_HOLD_CONTENT=off) keeps one |
| `spaceEnvelope` | `{ request }` | the key envelope this holder keeps for the reader who signed a KEY request naming this holder as its audience (its node id, from spaceHolders), or null and why. Refused on a validator seat and on a node set to hold no content, and to a reader the chain does not admit. Only the reader's own KEM secret opens it. Priced as a write: it costs a signature verification |
| `submitOccultationRecord` | `{ record }` | a signed Occultation record — an inbox key published, a thread opened, re-keyed, posted to or acknowledged — queued for a block. The chain holds no plaintext: only the commitment. Announced to the network when this node has a runtime: it is gossiped over Kvasir and sealed by whichever node leads next, rather than waiting for the slot of THIS node. Checked at this door for shape, size and signature before it is announced. See submissionReach |
| `courierDeposit` | `{ parcel }` | one parcel sealed to a recipient's published Occultation inbox key, held until collected or expired. Anonymous, judged on shape and bounds only - the courier holds no key and cannot read it - and metered per client. Refused for a domain whose inbox key on this chain is not the one the parcel was sealed to |
| `courierFetch` | `{ request }` | a page of the signer's parcels, oldest first, to a fetch request signed by the account this chain says holds the domain. Sealed bytes only. Priced as a write: it costs a signature verification |
| `courierAck` | `{ request }` | forgets parcels the recipient has safely stored, to an acknowledgement signed by the holder of the domain. Ids addressed to anybody else are ignored |
| `talkRoomPost` | `{ post }` | one open-room post: signed plaintext, at most 2 KiB, signed by the account this chain says holds the proved STR.domain it names. Metered per domain; the first domain to post in a room is its creator. Readable by anyone, never on chain |
| `talkRoomHide` | `{ request }` | a hide list for an open room, signed by its creator - the first domain to post in it on this courier. Hidden posts are kept out of every read |
| `talkBoardPost` | `{ post }` | one private-room message: an Occultation envelope sealed under the thread's epoch key, which this node never holds, signed by the sender. Refused unless the chain says the sender may read the thread's CURRENT epoch and the post names that epoch. Ciphertext only, never on chain |
| `talkBoardRead` | `{ request }` | pages of sealed private-room messages for up to 16 threads, to a request signed by a domain the chain says may read each thread's current epoch. A thread the signer may not read is answered with the reason and no posts. Priced as a write: it costs a signature verification |

<!-- /generated: methods -->


## Things worth knowing before you build on it

- **A write is queued, not executed.** `deployContract` and `callContract` return receipts. What
  a call does is decided when a block carries it. Use `simulateCall` to ask what would happen.
- **A contract deploy or call goes no further than the node you send it to.** No peer is handed one,
  because a relay would have to compile it to check it, so it is sealed when that node next leads a
  block. The receipt says so in its `reach`. A node that cannot seal (no seat, or no key it may seal
  with) refuses the record instead of answering `queued`. Until 2026-11-23 it answered `queued` with
  no `reach`, and the record waited there for ever with `refusedRecords` empty.
- **A record is exactly its declared fields.** A field its kind does not declare is refused by name
  with `-32602`, at any depth, including one named `__proto__` or `constructor`. A block is hashed
  over whole transactions, claims and proofs, and every other node reads back only the declared
  fields, so one extra field made the block that carried it a block no other node would take. That
  is what happened on a three-seat test network on 2026-11-22: one payment with a field called
  `junk`, sent to a sealing seat, left that seat alone on its own block.
- **Records do not all gossip.** A kind with no protocol carrying it is sealed when the node you
  sent it to next produces, which can be a full producer roll away.
- **An idle chain seals an empty heartbeat block about once a minute.** Once the head is 60 s old
  and nothing is held, the slot's leader seals a block that carries no record
  (`heartbeatDue` `src/node/hestia.ts:5136`); on Asgard on 2026-10-29 the median gap was 64 s and the longest 1,390 s.
  A rising height therefore says the chain is live, not that your record landed. *This bullet said a
  node "does not seal empty blocks" until 2026-10-29.*
- **`final` is a depth, not irreversibility.** A record's status reads `final` at 12 confirmations;
  a reorganisation is refused only below `getStatus.finalityBacking.irreversibleLine`, which on Asgard
  is -1. Read `finalityBacking.backed` before treating anything as settled for good.
- **`domainHolder` takes a domain and `domainOf` takes an address.** They are inverses. Use
  `findDomain` for a name's whole standing — available, booked, held, cooling or barred — because
  `domainHolder`'s `holder: null` conflates three different facts.
- **`contractNonce` counts settled AND queued records**, so two authorizations signed between
  blocks do not collide.
- **An address that fails its checksum is refused, not reported empty.** Every read that takes an
  address checks it first: `address` on `domainOf`, `balances`, `nonce`, `accountAuthority`,
  `addressHistory`, `seatStatus`, `contractCatalog`, `contractEvents`, `contractStorage` and
  `occultationNonce`; `caller` on `contractNonce`; `master` and `delegate` on `delegations`; the
  optional `address` on `findDomain`; and the contract `address` on the `simulateCall` compute
  method, whose `caller` is a label a simulation shows the contract and is not checked. One that
  fails its checksum answers `-32602` (invalid params) with a message that names
  the parameter and says at least one character is wrong. A string that is not an address at all
  answers `-32602` with the format. A valid address that holds nothing still answers, with empty
  ledgers and a `null` domain, because that is true of it. Until 2026-11-18 a typo was answered as
  an account with no name and no funds, and until 2026-11-28 on the second half of that list.
- **An id or a hash that is not one is refused, not searched for.** `txId` on `transaction`,
  `transactionProof` and `ghostTransaction`, and `hashHex` on `blockByHash`, are 64 hex characters.
  Upper case is accepted and read as lower, as `GET /v1/tx/{id}/status` reads it. Anything else
  answers `-32602`. Until 2026-11-28 `transaction` searched for `nothex` and answered
  "unknown, every block searched", and the upper-case id of a settled transfer read the same way.
  A thread id (`threadId` on every `occultation*` thread read) is 40 lowercase hex characters and
  `commitmentHex` is 64; `domainTenure` refuses a name that is not an STR.domain. All `-32602`.
- **Optional parameters say so when they are refused.** `limit`, `from`, `chunks`, and `after`
  where it is a sequence number (`contractEvents`, `ghostEvents`), are answered "is optional; when
  given it must be a whole number from zero up", not "is required". `contractStorage`'s `after` is
  a key cursor, a string, and is refused only when it is not a string.
- **A name that is not an STR.domain is refused, except where a person types a search.**
  `domainHolder`, `domainTenure`, `organisation` and `occultationInbox` answer `-32602` with the
  chain's own sentence (`STR domain must start with 'STR.'`) for a `domain` that is not one;
  `domainHolder`'s `holder: null` was true of the typo and said nothing about the name meant.
  `findDomain` stays lenient on purpose: it is what the wallet's search box sends for whatever was
  typed, and it answers a string that is not a name with `standing: "invalid"` and the reason.
  `spacesFor`'s `reader` is checked as what it names: `{ kind: "address", id }` an address,
  `{ kind: "domain", id }` an STR.domain. `talkRoomRead` checks each `roomId` (64 lowercase hex).
- **`blockRange` carries at most 50 blocks.** A larger `count` is answered with 50 blocks and a
  `nextHeight` to ask from; a `count` of zero or below is refused `-32602`. It used to be answered
  with one block.

See also: [Deploying a smart contract](DEPLOYING_CONTRACTS.md) for the worked flow, and
the network chapter for what sits underneath.
