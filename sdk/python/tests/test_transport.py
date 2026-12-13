# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""The wire, tested. There were zero of these until 2026-09-17, which is why a bug shipped.

**The bug this file exists because of.** ``Client.domain_holder`` returned the node's
``{"domain": ..., "holder": ... | null}`` wrapper while annotating ``str | None``, so every answer
was truthy: a caller writing ``if client.domain_holder(name) is None: claim(name)`` never claimed,
and one writing ``if client.domain_holder(name):`` read *held* for every free name on the chain.
Nothing caught it, because no test in this SDK had ever looked at a response body. The conformance
vectors pin what gets SIGNED and say nothing about what the door answers, so the half of this SDK
they cover was checked to the byte and the other half was not checked at all.

**Why a stub and not the live node.** A test that needs a running chain is a test that does not
run, and a client's job is to be right about shapes rather than about balances. The response
bodies below were captured from a live node - a 3-node chain at ``127.0.0.1:51581``, chain id
31337 - and are pasted rather than invented, so what is asserted is what a node actually says.
:class:`AgainstTheCatalogue` is the other half: it reads the node's own method catalogue out of
the repository and fails if this client and the chain have drifted apart in either direction.

Run: ``python -m unittest discover -s sdk/python/tests -t sdk/python``
"""

from __future__ import annotations

import json
import re
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from sourceless import crypto
from sourceless.client import METHODS, Client, MethodNotFound, RpcError

from .monorepo import beside

# Captured from the live node, 2026-09-17. Chain id 31337, a three-node chain.
LIVE_GENESIS = "8ee28b94b15c1db6cfb7e052d2ade53b5e1a8be5d8698e17a679f4b567a576ea"
LIVE_ADDRESS = "zk13str_e052bc2e1ed3df39388848f2ded8e3fca981a046_a749"

CAPTURED = {
    "genesis": {
        "genesisHashHex": LIVE_GENESIS,
        "chainId": 31337,
        "chainBinding": LIVE_GENESIS,
        "identityChainBinding": LIVE_GENESIS,
    },
    "getStatus": {
        "chainId": 31337,
        "nativeSymbol": "STR",
        # A decimal STRING. Every height and every amount on this wire is one, because JSON has
        # no arbitrary-precision integer, and a client that read it as a number would be wrong
        # in the last digits long before the chain was.
        "chainHeight": "571",
        "pendingTransactions": 0,
        "activeValidators": 0,
        "latestBlockHashHex": "41909956b147263e2f0473092c48099b5aaa36458bf4402e0acf8dd18bbb2755",
        "submissionReach": {"status": "known", "value": "network"},
    },
    "nonce": {"address": LIVE_ADDRESS, "settled": "0", "next": "0", "queued": 0},
    "domainHolder": {"domain": "STR.alex", "holder": None},
    # Not captured: shaped as `src/network/iris.ts` answers `domainOf` and `balances`. An unnamed
    # account with nothing available, so `send` asks both and the chain's naming does not apply.
    "domainOf": {"address": LIVE_ADDRESS, "domain": None},
    "balances": {
        "address": LIVE_ADDRESS,
        "ledgers": [
            {"token": "STR", "balanceMinor": "0", "availableMinor": "0", "lockedMinor": "0",
             "transferable": True},
        ],
        "settledNonce": "0",
        "nextNonce": "0",
    },
    "contractNonce": {"caller": LIVE_ADDRESS, "nonce": "0"},
    "wnftSequence": {"wnftId": "x", "sequence": 0},
    "accountAuthority": {
        "address": LIVE_ADDRESS,
        "liveAddress": LIVE_ADDRESS,
        "retired": False,
        "successor": None,
        "rotationIndex": 0,
        "retiredAtHeight": None,
        "lastRefusal": None,
    },
}


class _Handler(BaseHTTPRequestHandler):
    """One request, answered from the test's own table. No chain, no state, no clock."""

    protocol_version = "HTTP/1.1"

    def log_message(self, *args):  # noqa: D102 - silence, so a test run reads as a test run
        return

    def do_GET(self):  # noqa: N802
        body = self.server.routes.get(self.path)
        if body is None:
            self.send_response(404)
            self.end_headers()
            return
        self._respond(200, body)

    def do_POST(self):  # noqa: N802
        length = int(self.headers.get("content-length") or 0)
        request = json.loads(self.rfile.read(length).decode("utf-8"))
        self.server.received.append(request)
        answer = self.server.answer(request)
        if isinstance(answer, tuple):  # (status, body) - a refusal still carries an envelope
            status, body = answer
        else:
            status, body = 200, answer
        self._respond(status, body)

    def _respond(self, status: int, body):
        raw = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class StubNode:
    """A node-shaped socket on a loopback port, for the duration of one test."""

    def __init__(self, answer, routes=None):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        self.server.answer = answer
        self.server.received = []
        self.server.routes = routes or {}
        # `poll_interval` and not the default half second: `shutdown()` waits one interval,
        # and a suite that opens thirty of these would spend fifteen seconds closing sockets.
        self.thread = threading.Thread(
            target=self.server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True
        )

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *_):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)

    @property
    def endpoint(self) -> str:
        host, port = self.server.server_address[:2]
        return f"http://{host}:{port}"

    @property
    def received(self) -> list:
        return self.server.received


def result_for(table, *, envelope_id=1):
    """An answerer that looks each method up in ``table`` and wraps it as JSON-RPC 2.0."""

    def answer(request):
        method = request.get("method")
        if method not in table:
            return (
                200,
                {
                    "jsonrpc": "2.0",
                    "id": request.get("id"),
                    "error": {
                        "code": -32601,
                        "message": f"there is no method '{method}' on this endpoint",
                        "data": {"methods": sorted(table)},
                    },
                },
            )
        value = table[method]
        return {"jsonrpc": "2.0", "id": request.get("id"), "result": value(request) if callable(value) else value}

    return answer


class TheEnvelope(unittest.TestCase):
    def test_sends_jsonrpc_two_point_zero_with_an_id_and_named_params(self):
        with StubNode(result_for(CAPTURED)) as node:
            Client(node.endpoint).status()
        request = node.received[0]
        self.assertEqual(request["jsonrpc"], "2.0")
        self.assertIn("id", request)
        self.assertEqual(request["method"], "getStatus")
        # Named, never positional. A public API whose arguments are an array is one where
        # inserting a parameter silently re-reads every existing caller's third argument as its
        # fourth, so the door takes an object and this sends one - even when it is empty.
        self.assertIsInstance(request["params"], dict)

    def test_names_every_parameter_the_catalogue_names(self):
        calls = {}

        def answer(request):
            calls[request["method"]] = request["params"]
            return {"jsonrpc": "2.0", "id": 1, "result": None}

        with StubNode(answer) as node:
            client = Client(node.endpoint)
            client.balances("addr")
            client.block_by_height(7)
            client.block_by_hash("abc")
            client.block_range(3, 10)
            client.transaction_proof("tx")
            client.find_domain("STR.a", address="addr", suggest=True)
            client.wnft_attribute("w", "k")
            client.occultation_may_read("t", "STR.a", 2)

        self.assertEqual(calls["balances"], {"address": "addr"})
        # A height crosses the wire as a decimal STRING. The door accepts a JSON number too, but
        # only up to 2^53 - and a chain is not required to stop there.
        self.assertEqual(calls["blockByHeight"], {"height": "7"})
        self.assertEqual(calls["blockByHash"], {"hashHex": "abc"})
        self.assertEqual(calls["blockRange"], {"fromHeight": "3", "count": 10})
        self.assertEqual(calls["transactionProof"], {"txId": "tx"})
        self.assertEqual(calls["findDomain"], {"domain": "STR.a", "address": "addr", "suggest": True})
        self.assertEqual(calls["wnftAttribute"], {"wnftId": "w", "key": "k"})
        self.assertEqual(calls["occultationMayRead"], {"threadId": "t", "reader": "STR.a", "epoch": 2})

    def test_an_optional_parameter_is_absent_rather_than_null(self):
        # Absent and null are different things to this door: `optionalText` treats null as absent
        # but `suggest: null` would be a flag the caller did not set. Sending nothing is the one
        # spelling that means nothing on every method.
        calls = {}

        def answer(request):
            calls[request["method"]] = request["params"]
            return {"jsonrpc": "2.0", "id": 1, "result": []}

        with StubNode(answer) as node:
            client = Client(node.endpoint)
            client.delegations()
            client.find_domain("STR.a")
            client.space_list()

        self.assertEqual(calls["delegations"], {})
        self.assertEqual(calls["findDomain"], {"domain": "STR.a"})
        self.assertEqual(calls["spaceList"], {})


class Refusals(unittest.TestCase):
    def test_carries_the_code_and_message_the_node_actually_sent(self):
        def answer(_request):
            return (
                200,
                {
                    "jsonrpc": "2.0",
                    "id": 1,
                    "error": {
                        "code": -32001,
                        "message": "STR.alex holds no wNFT on this chain",
                        "data": {"domain": "STR.alex"},
                    },
                },
            )

        with StubNode(answer) as node:
            with self.assertRaises(RpcError) as caught:
                Client(node.endpoint).organisation("STR.alex")
        # Never paraphrased. The chain's words about its own rules are better than any this SDK
        # could invent, and a rewritten message sends a caller looking for a rule by a name that
        # does not exist.
        self.assertEqual(caught.exception.code, -32001)
        self.assertEqual(caught.exception.message, "STR.alex holds no wNFT on this chain")
        self.assertEqual(caught.exception.data, {"domain": "STR.alex"})

    def test_reads_a_refusal_out_of_an_http_error_body(self):
        # `-32602` arrives with a 400 on some deployments. The envelope is still there, and a
        # client that let urllib raise would turn "address is required" into "HTTP Error 400".
        def answer(_request):
            return (
                400,
                {
                    "jsonrpc": "2.0",
                    "id": 1,
                    "error": {"code": -32602, "message": "address is required and must be a non-empty string"},
                },
            )

        with StubNode(answer) as node:
            with self.assertRaises(RpcError) as caught:
                Client(node.endpoint).balances("x")
        self.assertEqual(caught.exception.code, -32602)
        self.assertIn("address is required", caught.exception.message)

    def test_a_verb_the_node_does_not_have_names_what_it_does_have(self):
        # The live case. The four block reads were added to the chain in September 2026 and the
        # node tested against was started before they landed: it publishes 53 verbs and answers
        # -32601 to blockRange. An indexer that read that as "the chain is empty" would be
        # silently wrong; one that reads `available` knows the node is older than it is.
        with StubNode(result_for(CAPTURED)) as node:
            with self.assertRaises(MethodNotFound) as caught:
                Client(node.endpoint).block_range(0, 10)
        self.assertEqual(caught.exception.code, -32601)
        self.assertEqual(caught.exception.method, "blockRange")
        self.assertIn("genesis", caught.exception.available)
        self.assertNotIn("blockRange", caught.exception.available)

    def test_says_what_arrived_when_it_is_not_jsonrpc_at_all(self):
        # A proxy, a captive portal or a wrong port. "Expecting value: line 1 column 1" tells a
        # caller nothing about which; the first line of what actually arrived does.
        def answer(_request):
            return (200, b"<html><body>502 Bad Gateway</body></html>")

        with StubNode(answer) as node:
            with self.assertRaises(RpcError) as caught:
                Client(node.endpoint).status()
        self.assertIn("502 Bad Gateway", caught.exception.message)
        self.assertIn("not JSON-RPC", caught.exception.message)

    def test_says_nothing_was_sent_when_nothing_could_be(self):
        # A connection refused is not a chain refusal, and the difference decides whether a
        # caller may retry a transfer. "Nothing was sent" is the part that matters.
        with self.assertRaises(RpcError) as caught:
            # Port 1 on loopback: nothing listens there, on any machine this runs on.
            Client("http://127.0.0.1:1", timeout=2.0).status()
        self.assertIn("Nothing was sent", str(caught.exception))


class WhatTheAnswersMean(unittest.TestCase):
    def test_unwraps_the_domain_holder_wrapper_that_made_every_answer_truthy(self):
        # THE shipped bug. The node echoes the question back with the answer, which is right for
        # a public endpoint, and this method used to hand that dict back while annotating
        # `str | None`. Both readings a caller would write were wrong, and in the direction that
        # has a wallet cheerfully re-claim a name somebody else owns.
        table = {**CAPTURED, "domainHolder": {"domain": "STR.alex", "holder": None}}
        with StubNode(result_for(table)) as node:
            self.assertIsNone(Client(node.endpoint).domain_holder("STR.alex"))

        table["domainHolder"] = {"domain": "STR.alex", "holder": LIVE_ADDRESS}
        with StubNode(result_for(table)) as node:
            self.assertEqual(Client(node.endpoint).domain_holder("STR.alex"), LIVE_ADDRESS)

    def test_reads_a_bare_string_from_a_node_older_than_the_wrapper(self):
        # Accepted rather than crashed on: a client that refuses to talk to an older node is a
        # worse failure than one that reads its answer.
        with StubNode(result_for({**CAPTURED, "domainHolder": LIVE_ADDRESS})) as node:
            self.assertEqual(Client(node.endpoint).domain_holder("STR.x"), LIVE_ADDRESS)
        with StubNode(result_for({**CAPTURED, "domainHolder": None})) as node:
            self.assertIsNone(Client(node.endpoint).domain_holder("STR.x"))

    def test_turns_the_decimal_strings_into_integers(self):
        with StubNode(result_for(CAPTURED)) as node:
            client = Client(node.endpoint)
            self.assertEqual(client.next_nonce(LIVE_ADDRESS), 0)
            self.assertEqual(client.height(), 571)
            self.assertEqual(client.contract_nonce(LIVE_ADDRESS), 0)
            self.assertEqual(client.wnft_sequence("x"), 0)

    def test_the_transfer_nonce_and_the_contract_nonce_are_two_counters(self):
        # Mixing them produces "nonce N is not the expected M" with two numbers a caller cannot
        # tell apart by looking, so the two reads are separate methods and neither defaults to
        # the other.
        table = {
            **CAPTURED,
            "nonce": {"address": LIVE_ADDRESS, "settled": "4", "next": "5", "queued": 1},
            "contractNonce": {"caller": LIVE_ADDRESS, "nonce": "2"},
        }
        with StubNode(result_for(table)) as node:
            client = Client(node.endpoint)
            self.assertEqual(client.next_nonce(LIVE_ADDRESS), 5)
            self.assertEqual(client.contract_nonce(LIVE_ADDRESS), 2)


class TheGenesisBinding(unittest.TestCase):
    def test_refuses_to_sign_for_a_node_whose_genesis_does_not_match(self):
        with StubNode(result_for(CAPTURED)) as node:
            client = Client(node.endpoint, expect_genesis_hash_hex="ab" * 32)
            with self.assertRaises(RpcError) as caught:
                client.chain_id()
        self.assertIn("refusing to sign", str(caught.exception))
        self.assertIn(LIVE_GENESIS, str(caught.exception))

    def test_asks_the_node_for_its_genesis_once_and_not_again(self):
        # A node cannot change its genesis while running, and a client that re-asked would be
        # trusting the answer it is meant to be checking.
        with StubNode(result_for(CAPTURED)) as node:
            client = Client(node.endpoint, expect_genesis_hash_hex=LIVE_GENESIS)
            client.chain_id()
            client.genesis_hash_hex()
            client.chain_binding()
            client.identity_chain_binding()
        self.assertEqual([r["method"] for r in node.received].count("genesis"), 1)

    def test_reads_both_bindings_from_the_node_rather_than_assuming_them_equal(self):
        # They are the same hash on every chain built so far. A client that hard-coded that
        # equality would sign identity records for the wrong binding the first time a chain
        # separated them, which is the entire reason the node publishes two names.
        table = {**CAPTURED, "genesis": {**CAPTURED["genesis"], "identityChainBinding": "cd" * 32}}
        with StubNode(result_for(table)) as node:
            client = Client(node.endpoint)
            self.assertEqual(client.chain_binding(), LIVE_GENESIS)
            self.assertEqual(client.identity_chain_binding(), "cd" * 32)


class SigningHappensHere(unittest.TestCase):
    """The property that makes this a self-custody SDK, asserted on the bytes that leave."""

    def setUp(self):
        self.keys = crypto.derive_keypair_from_seed("transport-test")
        self.to = crypto.derive_keypair_from_seed("transport-test-payee").address

    def _submit(self, table=None):
        answered = {
            **CAPTURED,
            **(table or {}),
            "submitTransaction": {"txId": "x", "status": "accepted"},
            "allocateDomain": {"claim": "x", "status": "accepted"},
            "submitRegistration": {"domain": "STR.x", "status": "accepted"},
            "submitGefjon": {"status": "accepted"},
            "submitKeyRotation": {"status": "accepted"},
            "callContract": {"status": "accepted"},
        }
        return StubNode(result_for(answered))

    def test_no_private_key_is_anywhere_in_anything_it_sends(self):
        # The one assertion that cannot be made by reading the code and staying sure of it: the
        # test looks at the bytes. There is no method here that takes a key and a destination and
        # asks the node to do the rest, because that method would be the whole of a custodial
        # wallet - and this is what proves the refusal rather than stating it.
        with self._submit() as node:
            client = Client(node.endpoint)
            client.send(self.keys, self.to, 1_000)
            client.claim_domain(self.keys, "STR.transport-test")
            client.prove_domain(self.keys, "STR.transport-test")
            client.grant_delegation(
                self.keys, self.to, cap_minor=1, window_blocks=10, expires_at_height=99
            )
            client.authorized_call(self.keys, "zk13str_" + "c0" * 20 + "_c0de", "bump", args=[1])

        sent = json.dumps(node.received)
        self.assertNotIn(self.keys.private_key_hex, sent)
        # Nor any 64-hex string that is the key, however it might have been re-cased.
        self.assertNotIn(self.keys.private_key_hex.upper(), sent.upper())

    def test_the_signature_it_sends_verifies_over_the_payload_it_signed(self):
        with self._submit() as node:
            Client(node.endpoint).send(self.keys, self.to, 1_234, timestamp_ms=1_700_000_000_000)
        record = next(r for r in node.received if r["method"] == "submitTransaction")["params"]["record"]
        payload = crypto.transaction_signing_payload(
            {
                "from": record["from"],
                "to": record["to"],
                "amountMinor": crypto.Big(int(record["amountMinor"])),
                "tokenType": record["tokenType"],
                "purpose": record["purpose"],
                "nonce": crypto.Big(int(record["nonce"])),
                "timestampMs": record["timestampMs"],
                "publicKeyHex": record["publicKeyHex"],
            },
            31337,
            LIVE_GENESIS,
        )
        self.assertTrue(
            crypto.verify_message(payload, record["signatureHex"], record["publicKeyHex"])
        )
        # The id is the hash of the same payload the signature covers, so an id computed here and
        # one computed by a node are the same id - which is what makes `transaction(txId)`
        # answerable about a transfer this client sent.
        self.assertEqual(record["id"], crypto.sha256_hex(payload.encode("utf-8")))

    def test_carries_a_payload_commitment_onto_the_record_when_there_is_one(self):
        # The defect this closes: the payload folded `payloadHashHex` and the record dropped it,
        # so a transfer with a commitment was signed over eleven fields and submitted with ten.
        # The node recomputed the payload without it and answered "invalid signature" about a
        # transaction signed correctly.
        with self._submit() as node:
            Client(node.endpoint).send(
                self.keys, self.to, 1, payload_hash_hex="4f" * 32, timestamp_ms=1
            )
        record = next(r for r in node.received if r["method"] == "submitTransaction")["params"]["record"]
        self.assertEqual(record["payloadHashHex"], "4f" * 32)

    def test_leaves_the_key_absent_when_there_is_no_commitment(self):
        # An ABSENT key is JavaScript's `undefined` and `None` is its `null`. The payload folds
        # null either way, so the record must not carry the key when there is nothing to commit.
        with self._submit() as node:
            Client(node.endpoint).send(self.keys, self.to, 1, timestamp_ms=1)
        record = next(r for r in node.received if r["method"] == "submitTransaction")["params"]["record"]
        self.assertNotIn("payloadHashHex", record)

    def test_checks_the_destination_checksum_before_it_sends_anything(self):
        with self._submit() as node:
            client = Client(node.endpoint)
            broken = self.to[:-1] + ("0" if self.to[-1] != "0" else "1")
            with self.assertRaises(ValueError) as caught:
                client.send(self.keys, broken, 1)
        self.assertIn("Nothing was sent", str(caught.exception))
        self.assertEqual(node.received, [])

    def test_refuses_a_float_amount_rather_than_truncating_it_to_zero(self):
        # **`Client.send` coerced the money field before the signer could refuse it.** `Big` in
        # crypto.py exists to refuse a float and its own comment says why: "Big(0.5) was 0 before
        # the encoder ever saw a float, so a caller passing a float amount signed and submitted a
        # silently truncated one." `send` reached past it with `int(amount_minor)`, which is
        # exactly that defect one layer up -- `int(0.5)` is 0, so a transfer of half a minor unit
        # was signed and submitted as a transfer of nothing, with no error anywhere.
        #
        # An `int` stays accepted: a Python int is exact at any size, so there is nothing to lose.
        # It is the float that cannot be represented and must be refused.
        with self._submit() as node:
            client = Client(node.endpoint)
            with self.assertRaises(ValueError) as caught:
                client.send(self.keys, self.to, 0.5)
            self.assertIn("float", str(caught.exception))
            # `send` reads the nonce and the genesis before it signs, so those two reads do
            # reach the node and should. What must never reach it is the submission.
            methods = [r["method"] for r in node.received]
            self.assertNotIn("submitTransaction", methods)

        with self._submit() as node:
            # And the exact call still works, so this is a refusal and not a wall.
            Client(node.endpoint).send(self.keys, self.to, 90071992547409931)
        submitted = next(r for r in node.received if r["method"] == "submitTransaction")
        self.assertEqual(submitted["params"]["record"]["amountMinor"], "90071992547409931")

    def test_encodes_contract_arguments_by_the_door_s_rule(self):
        with self._submit() as node:
            Client(node.endpoint).call_contract(
                "zk13str_" + "c0" * 20 + "_c0de", "register", LIVE_ADDRESS, args=[5, True, "5"]
            )
        params = next(r for r in node.received if r["method"] == "callContract")["params"]
        # A contract integer is a decimal string; text is `{"string": ...}`. Sent bare, every
        # all-digit argument would silently become an integer - so a contract taking a postcode
        # would receive a different value than the caller typed, under a signature that covers
        # the value they meant.
        self.assertEqual(params["args"], ["5", True, {"string": "5"}])

    def test_reads_the_rotation_index_and_nonce_from_the_node(self):
        table = {
            **CAPTURED,
            "accountAuthority": {**CAPTURED["accountAuthority"], "rotationIndex": 3},
            "nonce": {"address": LIVE_ADDRESS, "settled": "7", "next": "8", "queued": 0},
        }
        successor = crypto.derive_keypair_from_seed("transport-test-successor")
        with self._submit(table) as node:
            Client(node.endpoint).rotate_key(self.keys, successor)
        record = next(r for r in node.received if r["method"] == "submitKeyRotation")["params"]["record"]
        # Both must match the chain's own count exactly and neither is guessable from the key.
        self.assertEqual(record["rotationIndex"], 3)
        self.assertEqual(record["nonce"], "8")
        self.assertEqual(record["from"], self.keys.address)
        self.assertEqual(record["to"], successor.address)
        self.assertIn("fromAuthorization", record)
        self.assertIn("toAuthorization", record)


class AgainstTheCatalogue(unittest.TestCase):
    """This client's vocabulary against the node's, read out of the node's own source.

    The same shape as ``tests/integration/skirnir.integration.test.ts``, which asserts every
    method the wallet's client calls against ``IRIS_METHODS`` itself, and for the reason that test
    gives: two agents disagreed about the name ``allocateDomain`` in parallel, and a contract test
    caught them rather than a user. It should stay exactly this strict.

    Skipped when the repository is not beside the package - an installed wheel has no
    ``src/network/iris.ts``, and a test that failed there would be failing about the wrong thing.
    """

    def setUp(self):
        source = beside(self, "src", "network", "iris.ts").read_text(encoding="utf-8")
        start = source.index("IRIS_METHODS")
        self.published = tuple(
            re.findall(r"name: '([a-zA-Z][a-zA-Z0-9]*)'", source[start: source.index("]);", start)])
        )

    def test_publishes_every_verb_the_node_publishes(self):
        missing = [name for name in self.published if name not in METHODS]
        self.assertEqual(
            missing, [], f"the node answers these and this SDK does not name them: {missing}"
        )

    def test_publishes_nothing_the_node_does_not(self):
        # The rule that matters more than the one above: a verb this SDK publishes and the node
        # does not is a promise to an integrator who cannot see this tree, and they discover it as
        # a -32601 in production.
        invented = [name for name in METHODS if name not in self.published]
        self.assertEqual(
            invented, [], f"this SDK names these and the node does not answer them: {invented}"
        )

    def test_every_verb_is_reachable_from_a_method_on_the_client(self):
        # Coverage, asserted rather than counted by hand. `call` reaches any verb, so this asks
        # the stronger question: is there a named method for each, so an integrator does not have
        # to know the wire?
        reachable = {
            *(
                re.sub(r"(?<!^)(?=[A-Z])", "_", name)
                .lower()
                .replace("get_status", "status")
                for name in METHODS
            ),
        }
        named = {name for name in dir(Client) if not name.startswith("_")}
        # Two verbs answer through a differently-named method, and each is deliberate:
        # `submissionReach` is `submission_reach`, and `genesis` is read through `network()`.
        aliases = {
            "genesis": "network",
            "submit_transaction": "submit_transaction",
            "occultation_transcript": "occultation_transcript",
        }
        for verb in METHODS:
            snake = re.sub(r"(?<!^)(?=[A-Z])", "_", verb).lower()
            snake = "status" if snake == "get_status" else snake
            snake = aliases.get(snake, snake)
            with self.subTest(verb=verb):
                self.assertIn(snake, named, f"no named method on Client for '{verb}'")
        self.assertTrue(reachable)


class ThePublishedIndex(unittest.TestCase):
    def test_reports_which_verbs_a_live_node_is_missing(self):
        # Worth calling once at start-up in anything that depends on a verb added recently: a
        # node started before the block reads landed has no way to serve an indexer, and reading
        # the head height in a loop is not a substitute because it cannot give you the block.
        old = [name for name in METHODS if not name.startswith("block") and name != "transactionProof"]
        index = {"methods": [{"name": name, "cost": "read"} for name in old]}
        with StubNode(result_for(CAPTURED), routes={"/rpc": index}) as node:
            self.assertEqual(
                Client(node.endpoint).unsupported_methods(),
                # `blockRecordsPreimage` is a block read too, and came later still.
                ("blockByHeight", "blockByHash", "blockRecordsPreimage", "blockRange", "transactionProof"),
            )

    def test_answers_empty_for_a_node_that_publishes_everything(self):
        index = {"methods": [{"name": name, "cost": "read"} for name in METHODS]}
        with StubNode(result_for(CAPTURED), routes={"/rpc": index}) as node:
            self.assertEqual(Client(node.endpoint).unsupported_methods(), ())

    def test_reads_health_without_asking_the_chain_anything(self):
        health = {"status": "ok", "surface": "iris"}
        with StubNode(result_for(CAPTURED), routes={"/health": health}) as node:
            self.assertEqual(Client(node.endpoint).health(), health)
        self.assertEqual(node.received, [])


if __name__ == "__main__":
    unittest.main()
