# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""This SDK against a running node. Opt-in, and deliberately NOT part of the test suite.

    python sdk/python/live_check.py [endpoint] [--read-only]

**Why it is separate.** A test that needs a running chain is a test that does not run: it fails on
a laptop with the node down and in CI without a testnet, and a suite that is red for an
environmental reason stops being read. Everything assertable without a socket is in
``tests/`` and runs everywhere. Named ``live_check.py`` rather than ``test_live.py`` so
``unittest discover`` does not collect it.

**What only a live node can tell you.** Whether the verbs this SDK names are the verbs THAT node
answers, and whether a record it signs is one the chain's own validators accept. Both are questions
about the pair rather than about this code, and neither is answerable from a fixture.

It prints, and exits non-zero only if the node refuses something on its SIGNATURE - which would be
this SDK's bug rather than a chain rule.

**``--read-only`` stops before the first write.** The writes at the end submit records, which is
what they are for against a development node and is wrong against a public one: with the flag,
every read here can be pointed at a live realm without touching it.
"""

from __future__ import annotations

import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

from sourceless import crypto, records  # noqa: E402
from sourceless.client import METHODS, Client, MethodNotFound, RpcError  # noqa: E402
from sourceless.follower import BlockFollower  # noqa: E402

READ_ONLY = "--read-only" in sys.argv[1:]
ENDPOINT = next((arg for arg in sys.argv[1:] if not arg.startswith("--")), "http://127.0.0.1:8083")
node = Client(ENDPOINT)


def line(label: str, value) -> None:
    print(f"{label:<18}{value}")


network = node.network()
line("endpoint", ENDPOINT)
line("genesis", network["genesisHashHex"])
line("chainId", network["chainId"])
line("bindings equal", node.chain_binding() == node.identity_chain_binding())
line("height", node.height())
line("reach", json.dumps(node.submission_reach()))
line("parameters", json.dumps(node.parameters()))

published = node.published_methods()
unnamed = [name for name in published if name not in METHODS]
missing = node.unsupported_methods()
line("node publishes", f"{len(published)} verbs")
# Both directions. A verb the node answers and this SDK does not name is a gap; a verb this SDK
# names and the node does not answer is a promise an integrator meets as a -32601 in production.
line("this SDK lacks", ", ".join(unnamed) or "nothing")
line("node lacks", ", ".join(missing) or "nothing")

roll = node.validator_roll()
line("validators", f"{len(roll['seats'])} seats, total power {roll['totalPower']}")
address = roll["seats"][0]["address"]
line("balances", " ".join(ledger["token"] for ledger in node.balances(address)["ledgers"]))
line("nonce", json.dumps(node.nonce(address)))
line("contractNonce", node.contract_nonce(address))
line("domainHolder", repr(node.domain_holder("STR.alex")))
line("findDomain", node.find_domain("STR.alex")["standing"])

# The four block reads, which are what make an indexer possible - and the verbs most likely to be
# missing, because they are the newest.
_probes = [
    ("blockByHeight", lambda: node.block_by_height(0)),
    ("blockByHash", lambda: node.block_by_hash(node.block_by_height(0)["hashHex"])),
    ("blockRange", lambda: node.block_range(0, 1000)),
    ("transactionProof", lambda: node.transaction_proof("nope")),
]
for label, probe in _probes:
    try:
        answer = probe()
        if label == "blockRange":
            shown = f"{len(answer['blocks'])} blocks (clamped), nextHeight {answer['nextHeight']}"
        else:
            shown = json.dumps(answer)[:60]
        line(label, f"ok -> {shown}")
    except MethodNotFound as error:
        line(label, f"-32601: this node publishes {len(error.available)} verbs and not this one")

# Two reads newer still. The records under a header, held to the root IN that header rather than
# only to the one the node sent beside the preimage; and this node's own inclusion-latency
# reading, which a node with no meter refuses with -32001 and its own sentence.
_genesis_header = node.block_by_height(0)["header"]


def _records_preimage() -> str:
    held = node.block_records_preimage(0, expect_records_root_hex=_genesis_header["recordsRootHex"])
    if held is None:
        return "null: this node holds no block 0"
    return (f"block {held.height}, {len(held.preimage)} chars, hashes to the header's "
            f"{held.records_root_hex[:16]}...")


def _inclusion_latency() -> str:
    report = node.inclusion_latency()
    latency = report.latency
    recent = latency["lastBlocks"]
    if recent["figures"]["status"] == "unknown":
        figures = f"unknown ({recent['figures']['reason']})"
    else:
        value = recent["figures"]["value"]
        figures = f"p50 {value['p50Ms']} ms, p99 {value['p99Ms']} ms over {recent['samples']}"
    at = latency["lastHeight"] if latency["lastHeight"] is not None else "no block yet"
    return f"{report.scope} at {at}, last {recent['blocks']} blocks: {figures}"


for label, probe in [("recordsPreimage", _records_preimage), ("inclusionLatency", _inclusion_latency)]:
    try:
        line(label, f"ok -> {probe()}")
    except MethodNotFound as error:
        line(label, f"-32601: this node publishes {len(error.available)} verbs and not this one")
    except RpcError as error:
        if error.code != -32001:
            raise
        line(label, f"-32001: {error.message[:90]}")

try:
    follower = BlockFollower(node)
    blocks = transactions = 0
    for block in follower.blocks():
        blocks += 1
        transactions += len(block.get("transactions") or [])
    line("follower", f"walked {blocks} blocks, {transactions} transactions, cursor {follower.next_height}")
except MethodNotFound as error:
    line("follower", error.message[:100])

if READ_ONLY:
    line("writes", "skipped: --read-only")
    raise SystemExit(0)

# A write, signed locally, against a live node. Whatever the chain says about it, this SDK's part
# of the job is done before the request leaves - and a refusal that names a chain RULE is the
# answer this script is looking for. A refusal that names a signature would be this SDK's bug.
keys = crypto.derive_keypair_from_seed("py-sdk-live-check")
line("local keypair", keys.address)
_writes = [
    ("claim_domain", lambda: node.claim_domain(keys, "STR.py-sdk-live-check")),
    ("prove_domain", lambda: node.prove_domain(keys, "STR.py-sdk-live-check")),
    ("send", lambda: node.send(keys, keys.address, 1)),
    (
        "authorized_call",
        lambda: node.authorized_call(keys, "zk13str_" + "c0" * 20 + "_c0de", "bump", args=[1]),
    ),
]
for what, write in _writes:
    try:
        line(what, f"accepted -> {json.dumps(write())[:80]}")
    except RpcError as error:
        if "signature" in error.message.lower():
            print(
                f"\nFAILED: the node refused a {what} on its SIGNATURE, which is this SDK's bug "
                f"rather than a chain rule:\n  {error.message}",
                file=sys.stderr,
            )
            raise SystemExit(1)
        line(what, f"{error.code}: {error.message[:90]}")

print(f"\nrecords this SDK can sign: {len(records.__all__)} exported helpers, covering a domain "
      "claim, a domain proof, a key rotation, three delegation shapes and two contract "
      "authorizations")
