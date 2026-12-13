# @sourceless/sdk — the SourceLess client SDK for JavaScript

Key derivation, addresses, canonical encoding, record signing and the JSON-RPC transport for a
SourceLess node. **Zero runtime dependencies. Runs in Node 18+ and in the browser.**
**Self-custody by construction: no method here sends a private key anywhere.**

> Proprietary. Copyright (c) 2026 **Alexandru Marius Stratulat and the SourceLess Team**.
> All rights reserved — see [`LICENSE`](LICENSE), which travels inside this package.

## Ten lines

Read first. This needs no key and no account. `expectGenesisHashHex` is Asgard's whole genesis hash, the one its
realm record pins (`src/core/snotra.ts`), and `network()`, `chainId()` and signing refuse a node on any other chain. A read does not
check, so a program that only reads must call `network()` first, as this one does. A shortened hash matches
nothing, so copy all 64 characters.

```js
import { Client } from '@sourceless/sdk';

const node = new Client('https://rpc.xplstr.org', {
  expectGenesisHashHex: '1cf8655125cc1bbbc0ca06a491f53775499785c349b4d0f5748d5ea170e517bf',
});

await node.network();   // stops here unless the node is on that chain
console.log(await node.chainId());
console.log(await node.height());
console.log(await node.domainHolder('STR.sourceless'));   // an address, or null
```

Then sign. `phrase` is the account's recovery words, taken from wherever your program keeps its secrets.
Never write them into the source. These lines sign on this machine and post finished records.

```js
import { crypto } from '@sourceless/sdk';

const keys = await crypto.accountKeypairFromMnemonic(phrase);
// More accounts from the same words: accountKeypairFromMnemonic(phrase, '', n). Account 0 is the default.
console.log(keys.address, await node.balances(keys.address));

await node.claimDomain(keys, 'STR.yourname');   // reserves the name; costs and locks nothing
await node.proveDomain(keys, 'STR.yourname');   // locks 1,000 STR and mints the wNFT
// Send once node.domainOf(keys.address) answers STR.yourname: a block has carried the proof.
// send() refuses an unnamed sender holding 1,000 STR, which the chain would name. The check is
// advisory (one node's read; a credit landing before the seal can still lock the 1,000 STR).
await node.send(keys, { to: 'zk13str_…', amountMinor: 1_000n });
```

`send`, `claimDomain`, `proveDomain`, `rotateKey`, `grantDelegation`, `delegatedSpend`,
`authorizedCall` and `authorizedDeploy` all sign **locally** and post the finished record. There is no method that takes a
key and asks the node to do the rest, because in a browser that method is not a convenience — it
is a custodial product wearing a self-custody label.

`records.signRecordKind` signs a domain burn, a relinquish, a lapse burn, a WSTR wrap or unwrap and
a validator bond (Fenrir), and `records.signWnftTransferAsSeller` / `signWnftTransferAsBuyer` the two
hands of a domain sale, each pinned to a vector the chain produced. They return the signed record;
post it with the verb's relay (`submitDomainBurn`, `submitDomainRelinquish`, `submitDomainLapseBurn`,
`submitWrapRecord`, `submitFenrir`, `submitWnftTransfer`). The nonce is the signer's, from `nextNonce`,
and the binding is `chainBinding()`. See `../README.md` §3 for what each refuses.

`expectGenesisHashHex` covers `chainBinding` and `identityChainBinding` too, and plain `http://` is
refused for anything but this machine unless `allowInsecureHttp: true` is passed. A failed write
whose outcome is unknown rejects with `OutcomeUnknown` carrying the signed `record`, from every verb
that signs: re-post a transfer with `submitTransactionOnce`, never by calling `send` again, and any
other record with its own relay (`allocateDomain`, `submitRegistration`, `submitKeyRotation`,
`submitGefjon`), which the error's message names. `submitTransactionOnce` keeps the record through
a refused or malformed read between attempts, waits as long as a 429 or `retryAfterMs` asks (up to
a minute), and retries a refusal that asked for a wait. See `sdk/README.md` §3.5 and §3.6.

**The first spend of an unnamed account can name it.** An account with no proved STR.domain and at
least 1,000 STR available may spend, and the block that carries the transfer locks 1,000 STR and
gives the account a name the chain generates. An account holds one proved name, so that name stands
where a chosen one would. `send` asks `domainOf` first and refuses to sign such a transfer, saying
so, unless `acceptDerivedName: true` is passed; claim and prove the name you want first, and send
once `domainOf` answers it. The check is advisory: it rests on one node's reads, and a credit that
lands between the read and the seal can still lock 1,000 STR and name the account. Only a name
proved before the spend rules that out.

## Zero dependencies, and that was not luck

Everything this needs is in **WebCrypto**: Ed25519, PBKDF2-HMAC-SHA512, HKDF-SHA256 and SHA-256.
The transport is `fetch`. The usual answer — a curve library — would have been a dependency in a
tree whose whole point is that it has none, and it turned out not to be needed.

Three consequences, all stated here rather than discovered later:

- **Every derivation is asynchronous**, including `deriveAddress`. `crypto.subtle` returns
  promises; that is the shape of having no dependencies.
- **Ed25519 in WebCrypto needs Chrome 137+, Safari 17+, Firefox 129+ or Node 18+.** Call
  `await crypto.assertCryptoAvailable()` at start-up and anything older refuses **by name**,
  up front — rather than letting a holder write down a phrase, fund it, and then discover the page
  cannot sign.
- **Supporting Ed25519 is not the same as exporting a private key as JWK**, which is how the
  public key is read. Playwright Firefox 141 refuses that export (measured 2026-11-17), so
  `publicKeyHexFromPrivate` computes the public key from the seed when the export is refused
  (`ed25519PublicKeyFromSeed`, RFC 8032 §5.1.5). Either way the key must verify a signature the
  engine made with the private key before it is returned: one sign and one verify per keypair.

## What the transport will not do

Changed 2026-12-01, after an independent review of the Python client found these and this client
was checked for the same; each is a behaviour a caller can notice.

- **No redirect is followed**, on any method: every request is sent with `redirect: 'manual'`. A
  `3xx` (or a browser's opaque redirect) is an `RpcError` naming the status and where it pointed; on
  a write it is `OutcomeUnknown`, because a redirect is not a status that proves the call was not
  taken.
- **No proxy is configured.** Node's global `fetch` reads no `HTTP_PROXY`, and this client never
  asks it to. A deployment that must use a proxy passes a `fetch` that does, which keeps the
  choice in the code rather than in the environment.
- **`timeoutMs` covers the whole request, GET routes included**, and must be a positive number up
  to 2^31 - 1 (`setTimeout` fires at once past that). `health()` and `rpcIndex()` had no deadline.
- **An answer is at most `maxResponseBytes`**, 16 MiB unless set, read in chunks. A larger one is
  `OutcomeUnknown`, and the rest is not read.
- **An endpoint with credentials in it** (`https://user:pass@host`) is refused, without repeating
  them.
- **An answer carrying a JSON-RPC id other than the request's** is `OutcomeUnknown`.

## An amount is a `bigint`, and a number is refused

```js
await node.send(keys, { to, amountMinor: 1_000n });   // correct
await node.send(keys, { to, amountMinor: 1000 });     // throws: amountMinor must be a bigint
```

Not pedantry. `canonicalStringify` renders a `bigint` as the decimal string `"1000"` and a
`number` as `1000`, and that string is what gets signed — so accepting a number would produce a
payload that differs from the chain's in the one field that carries money. Coercing silently would
also let `1e21` through as a rounded amount.

## Following the chain

```js
const follower = new BlockFollower(node, { fromHeight: 0 });
for await (const block of follower.blocks({ follow: true })) {
  console.log(block.header.height, block.transactions.length);
}
```

`follower.nextHeight` (a `bigint`) and `follower.lastHashHex` are values a caller can store and
hand back (`new BlockFollower(node, { fromHeight, lastHashHex })`): an indexer that crashes must
resume from what it **committed**, not from whatever this object happened to hold. The cursor moves
past a block only when the loop asks for the next one, so a handler that throws or breaks leaves it
ON that block and a resume delivers it again (at least once, never skipped);
`await follower.advance(block)` commits one by hand. Every block is held to the height asked for
(`BlockOutOfSequence`) and to its parent, across calls and against the stored anchor, so a chain
that reorganises under the cursor throws `ReorganisationDetected` instead of quietly writing a
ledger from two histories. With `onReorg`, the walk stops on that block rather than continuing.

**Changed 2026-12-01:** `poll()` no longer moves the cursor. A loop that calls `poll()` itself must
`await follower.advance(block)` for each block it handled, or it reads the same run again.

Needs `blockRange`, which is one of the four block reads added to the chain in September 2026. A
node started before they landed throws `MethodNotFound` carrying the list of verbs it **does**
publish, rather than reporting the chain as empty.

## Reading a hostless space, verified

```js
import { verifiedFetch, verifiedFetchSite, VerifiedFetchError } from '@sourceless/sdk';

const bytes = await verifiedFetch({
  spaceId: '…40 hex…',
  holder: 'https://keeper.example',                            // a keeper's origin
  rpcUrls: ['https://rpc.xplstr.org', 'https://other-door.example'], // or rootHex: '…64 hex…'
});
const { site } = await verifiedFetchSite({ spaceId, holder, rootHex }); // a site, unpacked
site.bytes('index.html');
```

A public free hostless space, read by this engine and returned only when every byte checked. The
**root** is the caller's, or two chain doors' on different hosts that agree on the chain, the
root, and that the space is public and free; it is never taken from the keeper, and with neither
nothing is asked of anybody. The **manifest** (`GET <holder>/v1/space/<space>/<root>`, at most
256 KiB) must name this space and fold to that root. Each **chunk** (`…/<root>/<i>`, exactly one
262,172-byte record) is held to the root by its Merkle path and only then opened under the public
key. The **length** is the one sealed inside the first chunk, not the manifest's. The key of a
public space is public, so the seal proves nothing about who wrote that length: chunk 0 being
verified against the root before it is opened is what makes it the publisher's. `maxBytes`
(16 MiB unless set) bounds the whole read before a chunk is asked for.

| Option | Default | What it does |
|---|---|---|
| `timeoutMs` | 20,000 | the most one request may take |
| `deadlineMs` | 120,000 | the most the whole read may take, doors and keeper together |
| `expectChainBindingHex` | none | refuse (`root`) doors whose `genesis.chainBinding` is another |
| `refusePrivateHosts` | false | refuse (`input`) a holder or door at a private, loopback or link-local address as written |
| `allowInsecureHttp` | false | allow plain http to a holder or door on another machine; loopback needs no flag |

**Which holder and which doors to ask is the caller's choice, and so is whether the doors are
independent**: two doors count as two when their hosts differ (case, a trailing dot, scheme and
port aside), and two hosts can still be one operator. **Do not take holder or door URLs from a user
unfiltered.** `refusePrivateHosts` judges the address as written, not what a name resolves to.
A holder URL with a query or fragment is refused, and an error message never repeats what a keeper
or a door wrote.

Anything else throws a `VerifiedFetchError` whose `check` names what failed — `input`, `root`,
`transport`, `oversized`, `truncated`, `space`, `manifest`, `chunk` (with `index`), `open`,
`length`, `site` — and nothing partial is returned. `hostless` and `corona` are the ports it is
made of, held to `hostlessRead` in `spec/conformance-vectors.json`.

Those two GETs are a keeper's open reads, answered without a session for a space the chain says is
public and free. **From a page, a keeper answers only the origins its operator named**
(`--page-origin`); from Node, or anything else that sends no `Origin`, there is no such limit. Two
doors on one machine are one witness, and this function can see only that their hosts differ.

## In a bundler, and in a browser

`"type": "module"`, `"sideEffects": false`, subpath exports for `crypto`, `records`, `client`,
`follower`, `hostless`, `corona` and `verified-fetch` — so a page that only derives an address does not ship the transport. No Node built-in
is imported anywhere in `src/`; `fetch`, `crypto`, `TextEncoder` and `atob` are the whole platform
surface, and `Buffer` is reached for only as a named fallback where `atob` is absent.

`Client` takes `{ fetch }` for two honest reasons: a test should not need a socket, and a page
inside an extension may have to route through its own.

## Correctness

Every derivation, encoding and payload here is checked against `spec/conformance-vectors.json`,
generated from the implementation the chain itself runs — never against this library's own output,
because a client tested only against itself agrees with its own bugs and both failures that causes
are silent: an address derived one bit differently shows an empty wallet, and a payload
canonicalised differently produces *"invalid signature"* about a transaction signed correctly.

```sh
node --test "test/**/*.test.mjs"                # every test, no network; the run prints the count
node test/report.mjs                            # 186 conformance vectors, one line each
node ../conformance-report.mjs                  # both clients, per vector AND against each other
node test/live.mjs http://127.0.0.1:8083        # opt-in, needs a node
```

`test/report.mjs` walks the vector file itself rather than counting test functions, so a failure
names the vector, the expectation and the value this client produced. `../conformance-report.mjs`
runs the Python client over the same ids and compares the two byte for byte: agreeing with the
vectors and agreeing with each other are two different questions, and the second is what catches a
value no vector pins.

`../README.md` states what this SDK cannot do and why — a Gemini (post-quantum) record, an
AresLang compilation, eight record kinds that have no vector yet, and a v2 address.

## Versioning

**The two SDKs carry the SAME version number on purpose.** `@sourceless/sdk` and `sourceless`
implement one protocol surface — the same addresses, the same canonical encoding, the same record
signatures, checked against the same `spec/conformance-vectors.json` — so a reader holding one of
each has to be able to tell at a glance whether they agree. They were 0.1.0 and 0.3.0, which
answers that question with a number that means nothing.

The version tracks the protocol surface, not the repository: `package.json` at the root is a
different artifact with a different life, and a match between them would be a coincidence rather
than a promise.

A client that reproduces every vector in `spec/conformance-vectors.json` is compatible. One that
does not is wrong in a way its own tests cannot see, which is why the vectors are generated by the
implementation the chain actually runs and not written by hand.
