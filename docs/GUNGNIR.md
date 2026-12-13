<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# Gungnir — the operating surface

**Gungnir is the console an owner drives a node from.** It is the half of the pair that *acts*:
the explorer's read model is called Hlidskjalf, Odin's high seat, and this is the spear. The
oath half of the name is not decoration — every act on this surface is signed by a named
principal, decided by **Themis**, and written into **Argus** whether it is allowed, denied or
fails.

It runs **inside a node**, on its own port, and it is not a route on the operator endpoint:
`src/ops/astrolabe.ts` answers GET and HEAD and refuses every other method before routing, by
design, and that is not weakened here. An operating surface needs a POST, so it gets its own
socket.

**Every claim on this page is labelled.** `MEASURED` means it was observed by running the thing
named, on 2026-09-07, against a live node joined to a running Polaris network. `REASONED` means
it is an argument from code that was read.

**Read RUNNING.md first** if you have not started a node yet. This page assumes
one is running.

---

## 1. Starting it

Gungnir is on by default whenever `strblk node` runs. These flags decide what it is:

| Flag | Default | What it decides |
|---|---|---|
| `--dashboard-port P` | `8082` | the port it listens on |
| `--dashboard-host H` | `127.0.0.1` | what it binds. Loopback unless you say otherwise, and a non-loopback host is **refused** without one of the two below |
| `--dashboard-tls-cert FILE` | none | terminate TLS in this process, with |
| `--dashboard-tls-key FILE` | none | this private key |
| `--dashboard-behind-tls-proxy` | — | assert that a TLS terminator stands in front of this port |
| `--dashboard-name NAME[,NAME]` | none | names it is opened under, beside `127.0.0.1` and `localhost`. Any other `Host` is refused; see §3.3 |
| `--dashboard-key FILE` | none | the identity it acts as. Without it, it reads and writes nothing |
| `--no-dashboard` | — | do not open the surface at all |

**`--dashboard-key` and `--dashboard-tls-key` are two different secrets and that is why they are
two flags.** The first is the ed25519 account key this surface **acts as**; the second is the
private key that **encrypts the socket**. One flag for both would have been the shorter list and
the wrong one: an operator who pointed it at their operator key would have published that key to
every client that connected.

`MEASURED`, from `strblk --help` and from `planDashboard`. There is no `--dashboard-roles`: the
roster is `--roles`, shared with the operator endpoint, because there is exactly one role table
per node.

A full start, joined to a running network:

```bash
SOURCELESS_KEY_PASSPHRASE="a-passphrase-long-enough" \
node dist/src/cli/strblk.js node \
  --dir .local/gnode --dev \
  --peers 127.0.0.1:60003,127.0.0.1:60006,127.0.0.1:60010 \
  --block-interval 0 \
  --port 7500 --ops-port 8118 \
  --dashboard-port 8120 --dashboard-host 127.0.0.1 \
  --dashboard-key .local/gungnir-key.json \
  --roles .local/roles.json
```

```text
  operator endpoint            http://127.0.0.1:8118 — read-only, GET and HEAD only
  operations roster            1 address(es) may authenticate
  audit trail                  durable, signed, 0 entr(ies)
  dashboard                    http://127.0.0.1:8120 — Gungnir, the operating surface
  dashboard acts as            zk13str_aebead169184041ffc65b8c78d6468411be5bf2f_d6d4 as operator
  dashboard session            e5dc221b2d29… (carried in every form this surface serves)
```

`MEASURED`.

### 1.1 The key file

```json
{
  "role": "operator",
  "privateKeyHex": "<your-64-hex-private-key>"
}
```

Two required fields. `role` is one of **`client`**, **`operator`**, **`auditor`**,
**`governance`**. `privateKeyHex` is 64 hex characters — an ed25519 account key, from
`strblk keygen`.

Two optional fields, and both are *checked* rather than believed: `publicKeyHex` must derive
from the private key, and `address` must derive from the public key. `REASONED`, from
`loadGungnirSigner`: a file whose stated address does not derive from its private key is not a
file with a typo in one field, it is a file that would have this dashboard signing as one
address while telling you it was another, so it is refused rather than corrected.

**The role in this file is a claim, not a grant.** `MEASURED`: the role that decides anything is
the one the node's roster assigns to that address, and Themis never takes a role from the
caller. Writing `"role": "governance"` in your own key file and putting nothing in the roles file
gets you a dashboard that draws every governance control as available and has every one of them
refused server-side. Section 3.2 shows exactly that, live.

The private key is loaded once, from a file you already protect, and never appears on any
interface: whoever loads it hands downstream code two closures, so nothing below can copy it,
log it, or put it in an audit entry. `REASONED`, from the `GungnirSigner` interface.

### 1.2 The roles file

```json
[
  { "address": "zk13str_aebead169184041ffc65b8c78d6468411be5bf2f_d6d4", "role": "operator" }
]
```

`--roles` is the roster of who may act on this node. Without it the roster is **empty** and
every privileged request is refused and recorded as denied. `MEASURED` — the node says so at
start:

```text
    note                       no --roles file was supplied, so the roster is EMPTY and every
                               privileged request to the operations surface is refused and
                               recorded as denied. The surface authenticates against the roster
                               and never against the role a caller declares.
```

That default is deliberate. `REASONED`: a surface with no authentication accepts whatever role a
caller declares about itself, and the audit trail then names an address nobody checked.

### 1.3 The four roles, and what each may do

`MEASURED`, from `ROLE_ACTIONS` and confirmed against the `permitted` list a live board
publishes:

| Role | May |
|---|---|
| **client** | `status:read`, `account:read-own`, `tx:submit`, `ghost:submit`, `ghost:read`, `contract:read`, `contract:call`, `domain:allocate`, `domain:register`, `domain:burn`, `wnft:submit`, `wnft:transfer`, `wrap:submit` |
| **operator** | `status:read`, `account:read-own`, `account:read-any`, `tx:submit`, `block:produce`, `ghost:submit`, `ghost:read`, `ghost:reconcile`, `contract:deploy`, `contract:call`, `contract:read`, `domain:allocate`, `domain:register`, `domain:burn`, `wnft:submit`, `wnft:transfer`, `wrap:submit`, `chain:verify` |
| **auditor** | `status:read`, `account:read-any`, `contract:read`, `audit:read`, `ghost:read`, `chain:verify` |
| **governance** | `status:read`, `account:read-any`, `contract:read`, `audit:read`, `ghost:read`, `ghost:reconcile`, `validator:register`, `validator:deactivate`, `token:register`, `params:update`, `endpoints:update`, `governance:propose`, `governance:vote`, `governance:execute`, `chain:verify` |

Three things to notice, because each one surprises somebody:

- **No role holds everything.** An operator cannot read the audit trail; a governance role
  cannot submit a transfer or seal a block. `REASONED`: the split is the point — an
  administrator who can both act and edit the record of acting is not audited.
- **`client` acts on its own account and no other.** `account:read-own` is enforced by an
  ownership check, not by convention, and a violation is refused as `OwnershipError`.
- **A role decides who may SUBMIT, not who authorised.** Every record on this surface except a
  contract call is signed by the holder of the account, over the record's own fields plus the
  chain's genesis hash. The role gates the front door.

### 1.4 Binding it anywhere but loopback

```bash
node dist/src/cli/strblk.js node … --dashboard-host 0.0.0.0 --dashboard-port 8142 …
```

```text
  dashboard                    http://0.0.0.0:8142 — Gungnir, the operating surface
  dashboard acts as            zk13str_aebead169184041ffc65b8c78d6468411be5bf2f_d6d4 as operator
    note                       the operating surface is bound to 0.0.0.0, not loopback. Anyone who
                               can reach that address and obtain a session token acts as the key above.
```

`MEASURED`. That sentence is the whole security model in one line: **anyone who can reach this
port and get a session token acts as the address in the key file.** The process holds a signing
key, so a new listening socket on it is a new way to be that operator. This node was stopped
immediately after the measurement above was taken.


### 1.5 The session token is not a credential, and since 2026-09-11 there is one

`MEASURED`, by an independent red team and then by reproducing it. A node bound `127.0.0.1` with
no flags is correct — `gungnirExposureRefusal` returns null and should. Put eleven lines of
reverse proxy in front of it and:

```console
$ curl -s http://console.example/ | grep -o 'value="[0-9a-f]\{64\}"'
value="82ee9e0212d2…"                       # an unauthenticated GET hands out the token

$ curl -X POST -d "token=82ee9e02…&action=block.produce" http://console.example/action
# 303. Argus: block:produce / allowed / actorAuthenticated: true / the dashboard key
```

No Origin, no Referer, a stranger's `Host`, and it seals as the operator.

**The token is not weak and that is not the finding.** It is a perfectly good CSRF token: a
cross-origin page cannot read the response it would have to scrape it from, which is exactly the
attack it was built for. The finding is that it was doing a **credential's** job, and against
anything that can open a socket it does not do that one at all.

On a loopback bind with nothing in front, this is fine and always was — reaching the socket means
being on the host. §1.2 below is the rule, and the rule was enforced by nothing.

#### The credential

```bash
export SOURCELESS_DASHBOARD_SECRET='<a long random string>'
node dist/src/cli/strblk.js node … --dashboard-port 8142
```

```text
  dashboard auth               a shared secret is required on every route but /health
                               (Authorization: Bearer …, or ?secret=… for a browser)
```

Send it as `Authorization: Bearer <secret>`, or as `?secret=<secret>` for a browser that cannot
set a header. The header is checked first, deliberately: a query parameter lands in proxy access
logs, browser history and any `Referer` the page emits. The query form exists anyway because this
surface is a *page*, and a console nobody can open in a browser is a console nobody uses.

It gates **every route but `/health`** — the page, `/api/board`, `/api/actions`, `/api/reach` and
`/action` alike. Gating only the write would stop the writes and hand a stranger the whole
operating board as JSON. `/health` stays open because a supervisor hits it every second, holds no
secret, and it asks the node nothing.

##### Opening it in a browser: the secret once, then a cookie

A page is not one request. `?secret=…` authenticates the request that carries it, and the
browser's next three requests carry nothing — so until 2026-09-21 a console started with a
secret came up **unstyled, unscripted and unable to perform a single action**.

MEASURED against a node started with `--dashboard-secret`:

```text
GET /?secret=…      200   the page renders
GET /gungnir.css    401   <link> in the page it just served
GET /gungnir.js     401   <script> in the page it just served
POST /action        401   the form in the page it just served
```

A request that authenticates by header or query now gets a `Set-Cookie` back, and the browser
carries it from there:

```text
sourceless_gungnir_secret=…; Path=/; HttpOnly; SameSite=Strict[; Secure]
```

So an operator opens `http://127.0.0.1:8142/?secret=…` once and the console works. A script
sending `Authorization: Bearer …` is unaffected and never needs the cookie; the header is still
checked first, and a caller that states its credential is never overruled by one a browser
happens to be carrying.

**`SameSite=Strict` is the attribute that matters**, and it is why a cookie here does not undo
§1.5. A cookie is ambient authority — the browser attaches it to requests the page did not
make, which is what CSRF is. Under `Strict` a cross-origin `POST /action` carries no cookie at
all, and the session token still gates every write regardless: a write without one is refused
even from a caller holding the secret and the cookie together. The two are belt and braces now
rather than one thing doing two jobs. `HttpOnly` keeps it out of reach of anything injected
into the page, and `Secure` is set whenever the exposure is not a plaintext loopback bind.

**`--dashboard-behind-tls-proxy` on a loopback bind counts as a terminator, so the cookie is
`Secure` there too** (since 2026-11-17, the order #207 gave the public doors). That is right for
the browser speaking https to the terminator. It has one cost: a browser that reaches the same
port over a plain-http SSH tunnel (`http://127.0.0.1:…`) is handed a `Secure` cookie it will not
send back over http, so the page's assets and `POST /action` arrive with nothing. On that path,
carry the secret on each request, as a header or `?secret=`, or run a second console without the
flag for the tunnel. The statement grants nothing: the bind is still the host you gave, and a
console that can act still needs `--dashboard-secret` because you made the statement.

It is a **session** cookie — no `Max-Age`, gone when the browser closes. The secret is yours
and belongs in whatever you keep it in, not on disk in a browser profile for however long a
default would have picked.

What this does **not** do: the secret still appears once in the address bar and the history of
the browser used to open the console, because that is the URL you typed. Stripping it with a
redirect would break every script that fetches `/?secret=…` without following redirects, and
that is not a trade worth making quietly. Use the header where you can.

Read from the environment **before** the flag, which is the opposite of the usual precedence and
is on purpose: a secret on a command line is in `ps`, in a shell history and in a unit file.
`--dashboard-secret` stays for a one-off run.

#### It is OPTIONAL, and that is the part to argue with

Requiring it would break every local `strblk node` and every test, for a surface whose default
bind already makes it unreachable — and **a control that stops the ordinary case is a control an
operator removes, taking the protection with it.** So the residual risk is unchanged for anybody
who does not set one.

What changed is that they are told. Every start prints `dashboard auth`, and with no secret it
reads:

```text
  dashboard auth               NONE — the bind is the whole perimeter. The Host and Origin checks
                               and the session token stop a web page; they stop nothing that can
                               open a socket: GET / serves the token to anyone who can reach this
                               port. Put NOTHING in front of this without --dashboard-secret.
```

That sentence is the one an operator who never read this page could not get from anywhere.

**Set one whenever anything at all stands in front of this port.** A reverse proxy, an SSH
forward shared with somebody else, a container publishing the port, a service mesh sidecar — each
is a path where "reaching the socket means being on the host" stops being true.

---

### 1.2 It will not be operated over a public address in the clear

`REASONED`, from `gungnirExposureRefusal`. Until 2026-09-08 this surface had **no exposure policy
at all**: `--dashboard-host 0.0.0.0` bound a wildcard, in plaintext, with no statement of any
kind. `Iris` refuses a public plaintext RPC and `Astrolabe` refuses a public plaintext operator
endpoint, and the asymmetry was backwards in every respect that matters.

- **This is the only one of the three that answers a POST.** Astrolabe answers GET and HEAD and
  refuses every other method before routing — that is why this surface exists separately. So the
  endpoint that *cannot* be written to had a transport policy and the endpoint that seals blocks
  did not.
- **Reaching this socket is acting as the operator** unless a secret is set — see §1.5. The
  session token that gates every write is minted at start and carried in this origin's own HTML,
  so in the clear it crosses the wire on every page load. A token observed once is every write
  this surface can make.
- **Themis does not help here.** The role table stops privilege *escalation*. It does nothing
  about anyone reading the socket: whatever the roster grants this key is exactly what an
  observer of this socket obtains.

Loopback is exempt and needs no statement. Anything else needs `--dashboard-tls-cert` with
`--dashboard-tls-key`, or `--dashboard-behind-tls-proxy`, and neither has a default — on
`Snotra`'s precedent, the wrong answer must not be the one you get by forgetting a flag.

**The shape almost every operator actually wants is neither**, and the refusal says so: an SSH
tunnel or a VPN to the loopback default reaches this console from another machine, needs no flag
here, and puts no certificate renewal on the critical path of a process that seals blocks.

Two refusals, and they are different mistakes. A half-supplied certificate pair is a typo and is
refused as one — a console that came up plaintext because `--dashboard-tls-key` was misspelled
would be this same defect reached through a different door. A non-loopback host with no statement
at all is the refusal above. Both are raised **before `node.start()`**, for the reason the RPC
door already carries: a throw after the node starts is reported and does not stop the process,
so the console would announce it would not serve in the clear and then go on serving.

The exposure is asserted a second time in `createGungnirServer`, so a caller building this surface
without going through the CLI cannot obtain a public plaintext bind by supplying an exposure
nobody checked.
---

## 2. The fourteen panels

`MEASURED`, by counting `<h2>` elements on a live page. In page order:

| # | Panel | What it is for |
|---|---|---|
| 1 | ~~**Where a record goes — 7 of 10 kinds never leave this node**~~ **— corrected 2026-09-15: 2 of 17, and both deliberate** | First on the page on purpose. It is the one thing about this chain that makes a working system look broken. Each of the ten record kinds, its reach (`flooded` / `this node only`), how many are waiting here, and the reason — naming the queue, so the claim is checkable. |
| 2 | **Who this dashboard acts as** | The acting address and role, whether the surface behind it verifies a signature per request, how many addresses hold any role on this node, the chain binding, and the exact list of actions this role may perform. On the board rather than a footnote because it changes the meaning of every control on the page. |
| 3 | **Chain** | Realm, chain id, genesis hash, height, head, producer, state root, block target, required confirmations, submission reach, whose slot it is, and the recent blocks. |
| 4 | **Settlement — what is safe to rewind past** | Carried through from the settlement console unchanged, not summarised into one number. It keeps the line the chain **holds** separate from the line its confirmation depth **implies**, and says whether the ratchet is holding the first above the second. `REASONED`: collapsing those is how a rollback runbook comes to say it is safe to rewind past a height that is settled. |
| 5 | **Node and network** | Node id, address, STARW class, validation power, listening port, advertised endpoint, whether it keeps full state, blocks produced and followed, peers, sync state. |
| 6 | **The seven ledgers** | Every token: supply policy, total supply, cap (a null cap is a fact — the chain declares none — not a gap), holders, state root. With an address looked up, that address's balance, available, locked, locked-for-life and nonce on each. |
| 7 | **Treasury — who holds it, and who can sign for it** | **Andvari** (`src/ops/andvari.ts`). The custody column comes before the balance, and that ordering is the argument the panel is making: on every genesis this build can produce, the key for `treasury`, `ecosystem`, `validatorRewards`, `domainRegistry`, the Energy STR Pool and both CCOS halves derives from a string compiled into `core/genesis.ts` or `core/midgard.ts`, so the panel draws **KEY IS IN THIS REPOSITORY** above the number. Three sections: the accounts, with all seven ledgers and what each one will let a holder move; the twelve `LEDGER_OWNERSHIP` rows with whether any account on this chain actually holds each; and post-mining, where the Feeless Pool has no key that can ever exist, two of its three exits are sealed in code, and the third is a `burn-pool` record the assembly decides. The treasury controls are drawn here rather than under Reads. |
| 8 | **Validators and seating** | The Valhalla roll and the seated set for the current height. `MEASURED`: on a node started by `strblk node` the roll reads **unknown with a reason**, because the genesis names its producers by address and Valhalla admission needs a public key the genesis does not carry. It is not 0, because 0 would say the chain has no validators. |
| 9 | **Governance** | Governance root, the parameters in force, assembly members and power, and every proposal with its status, power for and against, threshold, close time and timelock. |
| 10 | **Health** | The node's own fault ledger: what it is repairing, what it has escalated and will not retry. |
| 11 | **Refusals and unsettled records** | Three sources kept apart because they answer different questions: attempts Themis or the work itself refused (from Argus); requests refused by a rate limit; and writes accepted locally that are diverged, abandoned or still flowing. The last one is where a write submitted here actually sits between acceptance and a block — see §5. |
| 12 | **Audit trail (Argus)** | The journal itself: entries, whether it is signed and durable, the head hash, write failures, and the notes the node wants an operator to read. |
| 13 | **Reads** | The ten controls that change nothing, less the four drawn in the treasury panel. |
| 14 | **Writes** | The nineteen that do. |

Two rules hold across all fourteen. `REASONED`, from the render layer and the board type:
**every value the node cannot measure is rendered as `unknown` with its reason beside it** —
never a dash, never a zero, never an omission; and **the page and `/api/board` are the same
value**, computed once per request and rendered two ways, so the JSON cannot keep a field the
page quietly stopped showing.

### 2.1 The routes

`MEASURED`, from `GET /api`:

| Path | Method | What |
|---|---|---|
| `/` | GET | the surface, rendered for a person |
| `/action` | POST | runs one action. Needs the session token; redirects to the result |
| `/health` | GET | liveness. Asks the node nothing at all |
| `/api` | GET | this index |
| `/api/board` | GET | the whole board as JSON, from the value the page renders |
| `/api/reach` | GET | which of the ten record kinds leave this node, and why |
| `/api/actions` | GET | every action, with whether it can be run and why not |

`MEASURED`: `PUT /` answers **405**; `POST /api/board` answers **404** — `/action` is the only
path that takes a POST.

---

## 3. What an admin can and cannot do

This is the section to read before touching a control.

`MEASURED`: there are **29 actions** — 10 reads, 19 writes. Here is a live catalogue, from
`/api/actions` on a dashboard holding an `operator` key that the node's roster names as an
operator. The four treasury entries were added after this capture and are listed in §3a; an
`operator` holds `treasury:read` and `custody:plan` and not `treasury:prepare`:

```text
READY     account.read           account:read-any
READY     tx.status              status:read
READY     account.balances       account:read-any
DISABLED  audit.read             audit:read              the role 'operator' … may not perform 'audit:read'
READY     chain.verify           chain:verify
READY     contract.simulate      contract:read
READY     block.produce          block:produce
DISABLED  ghost.reconcile        ghost:reconcile         this node runs no Ghost Ledger: HestiaNode does not construct one
DISABLED  validator.register     validator:register      the role 'operator' … may not perform 'validator:register'
DISABLED  validator.deactivate   validator:deactivate    …
DISABLED  params.update          params:update           …
DISABLED  endpoints.update       endpoints:update        …
DISABLED  token.register         token:register          …
READY     contract.deploy        contract:deploy
READY     contract.call          contract:call
READY     tx.submit              tx:submit
READY     domain.allocate        domain:allocate
READY     domain.register        domain:register
READY     domain.burn            domain:burn
READY     wnft.transfer          wnft:transfer
READY     wnft.submit            wnft:submit
READY     wrap.submit            wrap:submit
DISABLED  governance.propose     governance:propose      …
DISABLED  governance.vote        governance:vote         …
DISABLED  governance.execute     governance:execute      …
```

`MEASURED`. Nine disabled, and every one of them says why on the page beside the control.

### 3.1 Disabling is a courtesy, never a control

A disabled button is drawn disabled so that you are told *why* rather than shown a control that
fails or shown nothing at all — but the button is not what decides anything. `REASONED`, from
the action state type: *"Posting to a disabled action's id reaches exactly the same checks it
would have reached had the button been drawn."*

`MEASURED`, posting to a control the page draws disabled, with a valid session token:

```bash
curl -X POST http://127.0.0.1:8120/action -d "token=$TOKEN&action=params.update&blockTargetSeconds=1"
```

```text
params.update — denied
REFUSED — authorization. This is a role decision, answered by an administrator, not by signing.
role 'operator' is not permitted to perform 'params:update'

audit entry #1  denied  params:update  by zk13str_aebead169184041ffc65b8c78d6468411be5bf2f_d6d4
                actor verified   0122dfdcb028549b6618d955df0bcc819100f4fe2d1a5e97d46cea15dbaf9238
```

`MEASURED`, and the journal went from 1 entry to 2. Refused server-side, and recorded as
refused. The refusal names its *class* — authentication, authorization, ownership, rate limit —
because those are answered by different people.

### 3.2 A key with no role is refused exactly like a stranger's

`MEASURED`, on a dashboard started with `--dashboard-key` and **no** `--roles`. It holds a real
key, claims `governance`, and draws fifteen controls as ready:

```text
"actor": { "address": "zk13str_3cbfc7358932d4cd2ae60cf1a2e168644c8b0e4c_6572", "role": "governance" },
"authentication": "signature-verified",
"rosterSize": 0,
"permitted": [ "status:read", "account:read-any", … "governance:execute", "chain:verify" ]
```

Post the cheapest read on that list:

```text
audit.read — denied
REFUSED — authentication. The request was not proved to come from this principal.
principal zk13str_3cbfc7358932d4cd2ae60cf1a2e168644c8b0e4c_6572 is not authenticated for
'audit:read': this address holds no role on this node

audit entry #5  denied  audit:read  by zk13str_3cbfc7358932d4cd2ae60cf1a2e168644c8b0e4c_6572
                ACTOR NOT VERIFIED   a1e60cac475605d67c680c7be7a734ffa6d404156336f7b4f2600b395df32510
```

`MEASURED`. Note **ACTOR NOT VERIFIED** on the audit entry: the journal does not merely record
the refusal, it records that the actor it names was not one this node could vouch for.

The `permitted` list on the authority panel is what the *role in the key file* may do. It is not
a promise that this node will let you. Read `rosterSize` beside it: **0 means every privileged
request is refused.**

### 3.3 A forged POST is 403 and writes nothing

Every form Gungnir serves carries a session token minted when the surface started. `REASONED`:
a browser on the operator's machine will happily POST to `localhost` on behalf of any page the
operator has open, so "loopback only" without a token means "any web page the operator visits".

`MEASURED`, on a live surface:

```bash
# audit entries before
curl -s http://127.0.0.1:8120/api/board | … .audit.entries      # -> 2

curl -i -X POST http://127.0.0.1:8120/action -d "action=block.produce"
```

```text
HTTP/1.1 403 Forbidden
content-security-policy: default-src 'none'; style-src 'self'; script-src 'self'; form-action 'self'; …
x-content-type-options: nosniff
referrer-policy: same-origin
x-frame-options: DENY
cache-control: no-store

{
  "error": "this request carries no valid session token",
  "remedy": "Session tokens are minted when this surface starts and appear only in the pages it
             serves. A form posted from another origin, or from a page served before a restart,
             will not have one. Reload the dashboard and try again."
}
```

```bash
# a 64-character wrong token
curl -o /dev/null -w "%{http_code}" -X POST http://127.0.0.1:8120/action \
  -d "action=block.produce&token=0000000000000000000000000000000000000000000000000000000000000000"
```

```text
403
```

```bash
# audit entries after both attempts
curl -s http://127.0.0.1:8120/api/board | … .audit.entries      # -> 2
```

`MEASURED`: 403 both times, and the journal did not move — 2 entries before, 2 after. `block.produce`
would have sealed a block; nothing ran.

**No audit entry is written, and that is deliberate rather than an oversight.** `REASONED`: an
Argus entry names an actor, and a forged cross-origin post names none. Writing one and
attributing it to the operator whose key this process holds would put a false actor in the
journal, which is the one thing an audit trail must never carry.

**A page with the token is refused too, since 2026-11-23.** A name whose DNS is repointed at
127.0.0.1 is same-origin with this surface, so its page could read the token and post it; that ran
in a real browser on 2026-11-22 and was journaled as the operator. The socket now answers only to
`127.0.0.1`, `localhost` and what `--dashboard-name` names (`421` otherwise), and a write whose
`Origin` or `Sec-Fetch-Site` says it came from elsewhere is `403` whatever token it carries. Neither
is journaled, for the reason above. A program that is not a browser chooses its own headers: what
stops that is the bind, and the secret of §1.5.

Three other refusals produce no audit entry, for the same reason — there was no principal:

| Situation | Outcome |
|---|---|
| the dashboard holds no signing key | `denied` — *"an Argus entry names an actor, and no actor was established"* |
| the node has nothing to act on (a pulsar keeps no chain) | `denied` — *"nothing was attempted, so nothing was recorded"* |
| the input could not be parsed | `failed` — *"the request was refused before any principal acted"* |

`MEASURED`, the last one, on a real mistyped field:

```text
tx.status — failed
the input could not be read
txId is required

audit entry  unknown  the request was refused before any principal acted, so nothing was recorded
```

### 3.4 `params:update` changes a local console and not the chain

**Say this plainly, because the control reports success.** `params.update` writes this node's
local `ParameterRegistry`. Two of its three fields — `blockTargetSeconds` and
`requiredConfirmations` — are **governance parameters**, read through the chain. Setting them
here changes a console and changes nothing the chain does. The third, `gasLimit`, is neither
governed nor enforced: nothing in this tree reads it. A fourth, `slashingWindowBlocks`, was
offered until 2026-11-30 and is now refused: the chain uses the compiled 1,325 and `parameters`
reports that, so a write of it would be reported done and contradicted by every read.

`MEASURED`, on a dashboard holding a `governance` key that the node's roster names as
governance, so the action genuinely runs:

```text
chain params BEFORE:  blockTargetSeconds 3   requiredConfirmations 12

POST params.update blockTargetSeconds=9

params.update — allowed
local console updated: blockTargetSeconds
The chain's own blockTargetSeconds and requiredConfirmations are unchanged by this: they are
governance parameters and are read through the chain.

audit entry #2  allowed  params:update  actor verified

chain params AFTER:   blockTargetSeconds 3   requiredConfirmations 12
```

`MEASURED`. Allowed, audited, and the chain's block target is still 3. To change what the chain
does, raise a `set-parameter` proposal.

Two neighbouring controls carry the same shape of caveat, and both state it on the page:

- **`token.register`** adds a token to this node's local token registry. The seven ledgers come
  from a compiled-in set; this does not create an eighth.
- **`endpoints.update`** publishes RPC and explorer URLs into this node's chain registry entry.

`MEASURED`, two other refusals from the same control, which are the node refusing the *work*
rather than the role — outcome `failed`, still audited:

```text
chain.blockTargetSeconds must be at most 60 seconds, got 99
chain.requiredConfirmations must be at least 4 blocks, got 1
```

### 3.5 What an admin cannot do at all

`REASONED`, from the catalogue and the code behind it:

- **Take a private key from anyone.** Every record except a contract call is pasted as signed
  JSON, produced on the holder's own machine. `REASONED`: a form that built one would need the
  holder's private key, and a dashboard that takes a private key has not helped an operator move
  a domain, it has taken the domain.
- **Change a role.** Roles come from the roles file, on disk, read at start. Nothing on this
  surface edits it. A refusal that says *authorization* is answered by an administrator changing
  that file, not by signing anything differently.
- **Make a submitted record settled.** The receipt carries `settled: false` as a *type-level*
  constant, and there is no branch in the renderer that draws it any other way. A submission
  renders as `PRE-CONFIRMED — NOT SETTLED`.
- **Verify the chain for free.** `chain.verify` replays every block. It is its own Themis action
  and its own rate-limit bucket, precisely so it is not folded into the cheapest page on the
  node.
- **Reconcile a Ghost Ledger.** `MEASURED`: disabled on every node `strblk node` starts —
  *"this node runs no Ghost Ledger: HestiaNode does not construct one"*. That is a fact about
  the node, not the role.
- **Escape the audit.** Every attempt that reaches a principal writes exactly one entry, and the
  page shows you the entry it just wrote. `REASONED`: if the journal moves by anything other than
  one while an action runs, the result reports the audit entry as `unknown` with the reason,
  rather than attributing somebody else's act to you.

---

---

## 3a. The treasury, and what a treasury IS on this chain

Read this before using a treasury control. The question a treasury surface exists to answer is
not *how much is in it* — it is **whose signature moves it**, and on this chain that answer sorts
the ledgers into three kinds that lead to three completely different actions.

**1. Accounts with a key — and on every genesis this build can produce, the key is in this
repository.** The seven genesis allocations (`treasury`, `ecosystem`, `validatorRewards`,
`domainRegistry`, the Energy STR Pool, and the two CCOS halves) all derive from strings compiled
into `core/genesis.ts` or `core/midgard.ts`. Both files say so in their own headers,
`reproducibleKeyAddresses` counts them, and `mode: 'production'` refuses a genesis that still
carries them. Andvari classifies them `repository-derivable` and says so above the balance. It is
correct on a development or Midgard chain and disqualifying anywhere else: a treasury whose key
is printed in the source is a number, not a treasury. A real network replaces these with keys made
outside the source (**Fulla**).

**2. An account with no key at all, by construction.** The Feeless Pool's address is
`sha256("sourceless-feeless-pool-v1:<genesis hash>")`, truncated to an address body. It is a hash
rather than a public key, so signing as it would mean inverting SHA-256, and no key can ever
exist for it. `treasury.prepare` refuses it by name. Supply leaves it through the pool's own exits:
`consumeForDomain` and `consumeForExecution` are **sealed in this build** and throw, and the
third is a `burn-pool` governance record decided by the **Althing** at 51% of validation power
against a frozen roll. It is governed, not operated — the Treasury domain is its steward and does
not decide it — and `LEDGER_OWNERSHIP` marks the row `networkWide` for exactly that reason. The
182-day interval is a **divisor that numbers epochs, not a timer**: nothing fires a burn when one
elapses.

**3. Ledgers the network governs that no account holds.** `STABLE_STR_POOL` is a governed row
with no genesis allocation and no address anywhere in `src/` — the collateral behind `$TR` is
a dollar-denominated reserve held outside this chain, and what is on chain is a mint attested by the declared bridge
attestors. `CHAIN` holds no balance. `STARW` holds machines. The panel's "held on this chain"
column is what keeps a reader from concluding the Stable STR Pool is an account.

**And one fossil.** `DEV_GENESIS_SEEDS.feelessPool` exists, no allocation uses it, and none can:
the pool's address is derived *from* the genesis hash, so an account for it inside the genesis
would have to be named before the thing that names it exists. Andvari lists it as
`unallocated`, because a key in custody for an account the chain has never heard of is exactly
the thing an operator needs told.

### 3a.1 Two allocations with no spending path

`MEASURED` by searching the tree: **nothing in this build moves value out of the ecosystem
allocation or the validator-rewards allocation.** There is no grant path, no distribution record
and no production caller for either, and post-mining credits the Feeless Pool rather than any
validator — so sealing a block earns nothing on this chain today. They are balances with
intentions attached. The panel says so rather than letting 15,000,000,000 and 5,000,000,000 read
as programmes that are running.

### 3a.2 Wallet and key generation: the dashboard tells you what to run and never sees the key

There is no third key path and this surface adds none. `custody.plan` names which of the two
existing ones an operator wants and what it costs:

| purpose | what it is | lands at | sealed by |
|---|---|---|---|
| `wallet` | `strblk wallet create` — one identity a person holds | the wallet file you name, on the machine that ran the command | **Fafnir**: scrypt N=2^17, AES-256-GCM, passphrase from `$SOURCELESS_KEY_PASSPHRASE` or a terminal |
| `dashboard` | the key `--dashboard-key` loads | a JSON file on the operator machine | **NONE.** `loadGungnirSigner` reads plain JSON with `privateKeyHex` in the clear |
| `node-seat` | a validator seat key | one host, and only that host | **Fafnir** on that host; **Horkos** refuses to start a seat whose keystore is in the clear, and **Hofvarpnir** refuses one that cannot prove it holds the key |
| `treasury` | a treasury account key on a network carrying value | held privately, outside this repository; movements require several independent signers | **Fulla** |

Two things are stated rather than implied. **A browser surface never holds or transmits a private
key here**: nothing on this page generates one, no field accepts one, and `treasury.prepare`
returns an unsigned transaction with `signature: null` on it — sign where the key is, then bring
the signed JSON back to "Submit a transfer", which is a separate action under a separate role
with its own audit entry. And **`keysEncryptedAtRest` is a measurement, not a control**: the node
deliberately starts either way and announces the fact on three channels, and *nothing in this
tree refuses to run because of it*. Every custody plan that reports it says so, and a wiring that
did not supply it reports `unknown` with the reason rather than defaulting to `false` — because a
`false` read as a measurement is a claim that the keys are in the clear, made by something that
did not look.

### 3a.3 The treasury role

`treasury:prepare` is held by **`treasurer`** and by no other role. Before it, the only ways to
reach a treasury payment were `operator`, which also seals blocks and deploys contracts, or
`governance`, which also rewrites chain parameters and admits validators — both bundle spending
the treasury with authority that has nothing to do with it. A `treasurer` reads the position,
composes a payment, broadcasts the signed result, and raises proposals (the Treasury is the
Feeless Pool's steward, and raising the `burn-pool` proposal is the steward's job). It cannot
seal a block, change a parameter, admit a validator, deploy a contract, vote, or execute.

`treasury:read` is held by every role that already holds `account:read-any` and by no role that
does not: withholding a composed view of reads a principal may already make one at a time would
be theatre, and hiding is never the control here.

> **Known gap, and it blocks granting the role.** `readRoleDirectory` in `src/cli/strblk.ts` and
> `ROLES` in `src/ops/astrolabe.ts` still write the role list out by hand, so `strblk node
> --roles` **refuses** a `treasurer` entry with *"which is not one of client, operator, auditor,
> governance"*. `THEMIS_ROLES` (`src/ops/themis.ts`) is the union's own enumeration and exists so
> those two sites can read it instead of restating it; until they do, the role can only be
> granted by an embedder building a `StaticRoleDirectory` directly. The refusal is fail-closed —
> nothing is weakened by it — but the control cannot be used from the shipped CLI.


## 4. The reach panel, and why it is first

`MEASURED` 2026-09-15, from `/api/reach` and from the live board: **2 of the 17 record kinds never
leave the node they are submitted to**, and both are refusals rather than gaps — a contract record
is signed over bytecode a relay would have to compile, and a collateral record's quorum is chain
state, so neither can be authenticated by a node asked to amplify it.

~~This read **7 of the 10 record kinds never leave the node they are submitted to** until
2026-09-15.~~ It was measured, it was true, and **Kvasir** closed it: every one of the seventeen
carriers has a Rhea kind and fifteen are flooded. A `MEASURED` line is a reading of a tree at an
instant, and this one went on being quoted after the tree moved — which is the failure the panel
below exists to make visible for records, arriving in the page that describes it.

| Kind | Reach | Where it waits |
|---|---|---|
| transfer | **flooded** | `RheaEngine`, then the mempool |
| STR.domain allocation | **flooded** | `RheaEngine`, then `pendingAllocations` |
| STR.domain registration | **flooded** | `RheaEngine`, then `pendingRegistrations` |
| contract deploy or call | this node only | `pendingContracts` |
| governance proposal, ballot, execution | this node only | `pendingGovernance` |
| wNFT identity record | this node only | `pendingWnft` |
| wNFT transfer (sells the domain) | this node only | `pendingWnftTransfers` |
| domain burn | this node only | `pendingDomainBurns` |
| WSTR wrap or unwrap | this node only | `pendingWrap` |
| $TR bridge mint or redemption | this node only | `pendingCollateral` |

`REASONED`, and the reasoning is checkable: a kind is flooded if and only if a network protocol
carries it **and** a submission path reaches that protocol. The transaction protocol carries
transfers; the identity protocol carries allocations and registrations; there is no third
flooded record protocol. The seven marked `this node only` are marked that way because nothing
anywhere carries them to a peer.

The consequence an operator meets: a governance ballot goes into `pendingGovernance` and is
drained by exactly one thing — **this node's own** block production. On a three-seat roster at a
three-second slot that is up to 9 seconds. On the Midgard roll of 21 it is 63 seconds. On the
1313-seat genesis roll it is 65.65 minutes.

`MEASURED`, the worst case as a live node computes it, from its own roster and block target
rather than a constant:

```text
"worstCaseSealDelayMs": { "status": "known", "value": 63000 }
```

and, on a node whose chain enforces no leader rotation at that height:

```text
"worstCaseSealDelayMs": { "status": "unknown",
  "reason": "this chain enforces no leader rotation at this height, so every node may seal and
             there is no rotation to wait out. There is no worst case to state." }
```

`MEASURED`. Unknown, not zero: an open producer set has no rotation and therefore no worst case.

A submission receipt names the node that took the record, the reach, whose slot it is at that
moment, and the wait:

```text
PRE-CONFIRMED — NOT SETTLED  This record is accepted, not sealed. It is in a block when it is in
a block, and nothing before that is payment.
Submitted to STR.DD050BC8A983 (zk13str_dd050bc8a983…) as a record of kind transaction.
Accepted by STR.DD050BC8A983. A 'transaction' record is flooded to peers on the next sync turn,
so whichever node holds the current slot can seal it — it does not wait for this one.
```

`MEASURED`.

---

## 5. `transaction()` says `unknown` about this node's own accepted write

**A known defect, and Gungnir works around it rather than hiding it.**

`REASONED`, from the two code paths: `JsonRpcSurface.transaction()` answers from the last N
sealed blocks and from `BlockchainCore.mempool`. On an announcing node — which is what
`strblk node` builds and what a real network runs — a submitted transfer goes into the sync
engine and into **neither** of those. So for the whole announcement window the RPC reports
`unknown` about a write the node accepted seconds ago and is actively broadcasting. `unknown` is
documented as *"says nothing about whether it happened"*, which is true, and is not what an
operator needs to read about their own node's own write.

`MEASURED`, submitting a transfer through this surface and immediately asking:

```text
tx.status — allowed
unknown to this node — that is not a statement that it failed

Not lost. STR.DD050BC8A983 accepted this 0s ago and is still carrying it (syncing, 1
announcement(s)). It is in this node's sync queue and not in the mempool, which is the one place
JsonRpcSurface.transaction() looks besides sealed blocks — so the RPC reports `unknown` about a
write this node certainly has.
```

with the raw answer carrying both halves:

```json
{
  "phase": "unknown",
  "reason": "not found in the mempool or in the last 10 block(s)",
  "heldLocally": {
    "key": "tx:f728b4a971213035682b023766d063dbea79e7544179f7b465c7cc420e1f4cbf",
    "kind": "tx", "state": "syncing", "attempts": 1
  }
}
```

`MEASURED`. `heldLocally` is Gungnir's cross-check, read from the node's own unsettled set
rather than from the RPC. **Anything reading the RPC directly still gets the bare `unknown`.**
The same query moments later:

```text
in block 9 with 1 of 12 confirmations — in a block, not yet settled at depth 12
```

`MEASURED` before 2026-11-28, when the words changed from `settled, not yet final` to the line
above. Only a payment settled at depth 12 is money (the `phase` value `final`); the `phase` value
`settled` means a block carries it and that block is still above the confirmation depth.

---

## 6. Bounds

`REASONED`, from the server, and each one is there for a stated reason:

| Bound | Value | Why |
|---|---|---|
| bind | `127.0.0.1` by default | the process holds a signing key |
| `Host` | a loopback name, or one given with `--dashboard-name`; `421` otherwise, and only `GET /health` is exempt | a page whose name is repointed here is same-origin with this surface |
| `Origin` on a write | this origin, or absent; `403` otherwise. `Sec-Fetch-Site` too | a write from another origin does not run, whatever token it carries |
| cross-origin reads | none granted: no `access-control-*` header, and `cross-origin-resource-policy: same-origin` | no other page reads an answer |
| session token | 32 random bytes, minted at start, compared in constant time | a `===` on a secret leaks its prefix to anyone who can time the response |
| POST → 303 → GET | result stashed under a random id | otherwise a browser refresh re-submits, and one action seals a block |
| request body | 512 KiB, enforced as bytes arrive; the rest is discarded (8 MiB and 2 s at most) and the answer is `413` | buffering first and judging after is not a bound, and a reset tells nobody the limit |
| request URL | 2048 characters, refused not truncated | — |
| CSP | `default-src 'none'`, `script-src 'self'`, `form-action 'self'`, `frame-ancestors 'none'` | no `unsafe-inline` anywhere: the CSS and JS are separate routes on this origin, so an escaping mistake is contained |
| assets | served by this process, nothing fetched from anywhere | an operator console has to work on a machine that reaches nothing else |
| cache | `no-store` on everything | an operating surface answers about right now; a cached one is a lie with a timestamp |
| timeouts | headers 10 s, request 30 s, keep-alive 5 s | the `node:http` defaults are set for a trusted intranet |

The session token is generated with `randomBytes`. `REASONED`: the standing rule against random
values on a production path is about reporting numbers nobody measured; a secret that must be
unguessable is the one place a random value is the correct answer.

---

## See also

- **RUNNING.md** — getting a node and this surface up in the first place
- **[POLARIS.md](POLARIS.md)** — the network the measurements on this page were taken against
- **XPLORER.md** — the read surface, which holds no key on purpose
- **[GOVERNANCE.md](GOVERNANCE.md)** — what a `set-parameter` proposal is, for §3.4
- `docs/NAMING.md` — why this component is called Gungnir and what it is not
