# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

""""Nothing was sent" is a claim about the past, and it may only be made when it is true.

**The defect this file exists because of.** A transport failure used to read
``could not reach ...: Nothing was sent`` whenever ``urllib`` raised ``URLError``, and a failure
AFTER the request was written - a timeout waiting for the answer, a connection dropped while it
was on its way back - escaped as a bare ``TimeoutError`` or ``RemoteDisconnected`` that said
nothing at all. A caller who retried ``send`` read a nonce the first transfer had already moved,
signed a second transfer at the next one, and paid twice.

Two classes now, and the line between them is the line ``urllib`` itself draws: it wraps a failure
while connecting and WRITING the request in ``URLError``, and lets everything after that through.

* :class:`NotDelivered` - the request was never completely written. Retrying is safe.
* :class:`OutcomeUnknown` - it may have arrived. A retry must not sign anything new;
  :meth:`Client.submit_transaction_once` asks where the SAME record got to and re-posts only that
  record, so the chain's own nonce rule makes a second payment impossible.

Every socket here is on 61750-61799.
"""

from __future__ import annotations

import re
import socket
import unittest

from sourceless import crypto
from sourceless.client import (
    Client,
    NonceConflict,
    NotDelivered,
    OutcomeUnknown,
    RpcError,
)
from sourceless.transport import is_state_write, retry_cost_of

from .ranged import ScriptedNode, cut, drop, free_port_in_range, hang
from .monorepo import beside

GENESIS = "8ee28b94b15c1db6cfb7e052d2ade53b5e1a8be5d8698e17a679f4b567a576ea"
DEFAULT = {
    "genesis": {
        "genesisHashHex": GENESIS,
        "chainId": 31337,
        "chainBinding": GENESIS,
        "identityChainBinding": GENESIS,
    },
    "getStatus": {"chainId": 31337, "chainHeight": "1"},
    # A named sender, so `send` signs without asking what the chain would name it.
    "domainOf": {"address": "x", "domain": "STR.delivery"},
}


def signed_transfer(nonce: int = 4) -> dict:
    keys = crypto.derive_keypair_from_seed("py-delivery-test")
    to = crypto.derive_keypair_from_seed("py-delivery-payee").address
    return crypto.sign_transaction(
        {
            "from": keys.address,
            "to": to,
            "amountMinor": 1_000,
            "tokenType": "STR",
            "purpose": "transfer",
            "nonce": nonce,
            "timestampMs": 1_700_000_000_000,
            "publicKeyHex": keys.public_key_hex,
        },
        keys.private_key_hex,
        31337,
        GENESIS,
    )


class ATransportFailureSaysWhetherTheRequestLeft(unittest.TestCase):
    def test_says_nothing_was_sent_when_the_connection_was_refused(self):
        port = free_port_in_range()
        with self.assertRaises(NotDelivered) as caught:
            Client(f"http://127.0.0.1:{port}", timeout=2.0).status()
        self.assertIsInstance(caught.exception, RpcError, "still an RpcError, for existing handlers")
        self.assertTrue(caught.exception.retry_safe)
        self.assertIn("Nothing was sent", str(caught.exception))

    def test_a_connection_dropped_after_the_request_arrived_is_unknown(self):
        record = signed_transfer()
        with ScriptedNode({"submitTransaction": [drop]}, DEFAULT) as node:
            with self.assertRaises(OutcomeUnknown) as caught:
                Client(node.endpoint, timeout=5.0).submit_transaction(record)
        # The request DID arrive, which is exactly what "Nothing was sent" would have denied.
        self.assertEqual(len(node.posts("submitTransaction")), 1)
        self.assertFalse(caught.exception.retry_safe)
        self.assertNotIn("Nothing was sent", str(caught.exception))
        self.assertIn("Do not sign it again", str(caught.exception))

    def test_a_timeout_waiting_for_the_answer_is_unknown(self):
        # MEASURED 2026-09-19 against a live node: `nonce` answered in 0.05 s, 21 s and 39 s on
        # consecutive calls. A submit that times out has very often ARRIVED.
        with ScriptedNode({"getStatus": [hang(1.0)]}, DEFAULT) as node:
            with self.assertRaises(OutcomeUnknown) as caught:
                Client(node.endpoint, timeout=0.3).status()
        # A read: unknown, and still safe to ask again.
        self.assertTrue(caught.exception.retry_safe)

    def test_an_answer_cut_off_after_its_headers_is_unknown(self):
        with ScriptedNode({"getStatus": [cut]}, DEFAULT) as node:
            with self.assertRaises(OutcomeUnknown):
                Client(node.endpoint, timeout=5.0).status()

    def test_a_parameter_that_cannot_be_written_says_nothing_was_sent(self):
        # The JavaScript client used to report this as a connection that "may have reached" the
        # node. Both clients now say the same true thing: the request was never built.
        with ScriptedNode({}, DEFAULT) as node:
            with self.assertRaises(TypeError) as caught:
                Client(node.endpoint, timeout=5.0).submit_transaction({"id": "x", "amountMinor": object()})
        self.assertNotIsInstance(caught.exception, OutcomeUnknown)
        self.assertIn("submitTransaction", str(caught.exception))
        self.assertIn("Nothing was sent", str(caught.exception))
        self.assertEqual(node.posts("submitTransaction"), [])


def cut_at_28(handler) -> None:
    """The reviewer's reproduction: 200, content-length 500, 28 bytes of body, then closed."""
    handler.send_response(200)
    handler.send_header("content-type", "application/json")
    handler.send_header("content-length", "500")
    handler.end_headers()
    handler.wfile.write(b'{"jsonrpc":"2.0","id":1,"result":{}}'[:28])
    handler.wfile.flush()
    handler.close_connection = True
    handler.connection.shutdown(socket.SHUT_RDWR)


class AReadTheNodePricesAsAWriteIsNotCalledSafeToRepeat(unittest.TestCase):
    """Found by an independent review: retry safety was decided by the method name alone.

    A cut-off answer to ``spaceHolders {whoHolds: true}`` said "It is a read, so asking again is
    safe" while the node prices that call as a write and asks its peers over the wire
    (``src/network/iris.ts``).
    """

    SPACE = "a" * 64
    NONCE = "b" * 64

    def cut_off(self, method: str, ask) -> OutcomeUnknown:
        with ScriptedNode({method: [cut_at_28]}, DEFAULT) as node:
            with self.assertRaises(OutcomeUnknown) as caught:
                ask(Client(node.endpoint, timeout=5.0))
        return caught.exception

    def test_a_plain_space_holders_stays_safe_to_ask_again(self):
        error = self.cut_off("spaceHolders", lambda c: c.space_holders(self.SPACE))
        self.assertTrue(error.retry_safe)
        self.assertIn("It is a read, so asking again is safe", str(error))

    def test_space_holders_with_who_holds_may_have_asked_the_nodes_peers(self):
        error = self.cut_off("spaceHolders", lambda c: c.space_holders(self.SPACE, who_holds=True))
        self.assertFalse(error.retry_safe)
        self.assertNotIn("It is a read", str(error))
        self.assertIn("may have asked this node's peers", str(error))
        self.assertIn("spends another write from this caller's limit", str(error))

    def test_space_manifest_with_prove_may_have_spent_one_of_the_nodes_proofs(self):
        error = self.cut_off(
            "spaceManifest",
            lambda c: c.space_manifest({"spaceId": self.SPACE}, 0, prove_nonce_hex=self.NONCE),
        )
        self.assertFalse(error.retry_safe)
        self.assertNotIn("It is a read", str(error))
        self.assertIn("may have spent one of this node's signed proofs", str(error))
        self.assertIn("spends another write from this caller's limit", str(error))

    def test_the_error_it_is_reattached_to_is_just_as_unsafe(self):
        error = self.cut_off("spaceHolders", lambda c: c.space_holders(self.SPACE, who_holds=True))
        self.assertFalse(error.about({"id": "x", "from": "y", "nonce": 1}).retry_safe)


class EveryReadTheNodePricesAsAWriteIsNotSafeToRepeat(unittest.TestCase):
    """Found by an independent review: six verbs the node prices as writes still said "It is a read,
    so asking again is safe". ``spaceFetch``, ``spaceManifest``, ``spaceChunk``, ``spaceEnvelope``,
    ``courierFetch`` and ``talkBoardRead`` are ``cost: 'write'`` in ``src/network/iris.ts``: each is
    charged against the caller's write limit whatever its params, so a retry loop built on
    ``retry_safe`` spent it."""

    SPACE = "a" * 64
    PRICED = {
        "spaceFetch": lambda c: c.space_fetch({"spaceId": "a" * 64}),
        "spaceManifest": lambda c: c.space_manifest({"spaceId": "a" * 64}, 0),
        "spaceChunk": lambda c: c.space_chunk({"spaceId": "a" * 64}, 0, 0),
        "spaceEnvelope": lambda c: c.space_envelope({"spaceId": "a" * 64}),
        "courierFetch": lambda c: c.courier_fetch({"domain": "STR.x"}),
        "talkBoardRead": lambda c: c.talk_board_read({"boardId": "b"}),
    }

    def test_each_has_a_retry_cost_whatever_its_params(self):
        for method in self.PRICED:
            with self.subTest(method=method):
                self.assertIsNotNone(retry_cost_of(method, {}))
                self.assertIsNotNone(retry_cost_of(method, None))

    def test_a_cut_off_answer_to_each_is_not_retry_safe(self):
        for method, ask in self.PRICED.items():
            with self.subTest(method=method):
                with ScriptedNode({method: [cut_at_28]}, DEFAULT) as node:
                    with self.assertRaises(OutcomeUnknown) as caught:
                        ask(Client(node.endpoint, timeout=5.0))
                error = caught.exception
                self.assertFalse(error.retry_safe)
                self.assertNotIn("It is a read", str(error))
                self.assertIn("spends another write from this caller's limit", str(error))
                self.assertFalse(error.about({"id": "x"}).retry_safe)

    def test_a_manifest_with_a_proof_keeps_its_own_cost(self):
        self.assertIn(
            "may have spent one of this node's signed proofs",
            retry_cost_of("spaceManifest", {"prove": "b" * 64}),
        )

    def test_the_catalogue_prices_nothing_else_as_a_write_that_this_client_calls_safe(self):
        catalogue = beside(self, "src", "network", "iris.ts")
        priced =re.findall(r"name: '(\w+)', cost: 'write'", catalogue.read_text(encoding="utf-8"))
        self.assertGreater(len(priced), 20)
        unsafe = [m for m in priced if not is_state_write(m) and retry_cost_of(m, {}) is None]
        self.assertEqual(unsafe, [], "priced as a write by the node and called safe to repeat here")


class AnErrorWhoseOutcomeIsUnknownDoesNotCarryTheRequest(unittest.TestCase):
    """Found by an independent review of #359: the error kept the whole params object.

    It kept them to decide ``retry_safe`` and to decide it again in ``about()``, so a logged
    ``spaceManifest`` failure carried the signed reader ``request`` and the ``prove`` nonce. It now
    keeps only what asking again costs. The markers are fixtures, placed in params so that any copy
    of them is visible.
    """

    SPACE = "a" * 64
    HOLDERS_MARKER = "fee1dead" * 8
    READER_MARKER = "fixture-reader-signature-marker"
    NONCE_MARKER = "facade00" * 8
    RECORD = {"id": "x", "from": "y", "nonce": 1}

    def cut_off(self, method: str, ask) -> OutcomeUnknown:
        with ScriptedNode({method: [cut_at_28]}, DEFAULT) as node:
            with self.assertRaises(OutcomeUnknown) as caught:
                ask(Client(node.endpoint, timeout=5.0))
        return caught.exception

    def assert_carries_none(self, error: OutcomeUnknown, *markers: str) -> None:
        self.assertNotIn("params", vars(error))
        for marker in markers:
            self.assertNotIn(marker, repr(vars(error)))
            self.assertNotIn(marker, repr(error))

    def test_keeps_no_part_of_a_space_holders_who_holds_request(self):
        error = self.cut_off("spaceHolders", lambda c: c.space_holders(self.HOLDERS_MARKER, who_holds=True))
        reattached = error.about(self.RECORD)
        for each in (error, reattached):
            self.assert_carries_none(each, self.HOLDERS_MARKER)
            self.assertFalse(each.retry_safe)
            self.assertIn("may have asked this node's peers", str(each))
        self.assertEqual(str(reattached), str(error))

    def test_keeps_neither_the_signed_reader_request_nor_the_prove_nonce(self):
        request = {"spaceId": self.SPACE, "signatureHex": self.READER_MARKER}
        error = self.cut_off(
            "spaceManifest",
            lambda c: c.space_manifest(request, 0, prove_nonce_hex=self.NONCE_MARKER),
        )
        reattached = error.about(self.RECORD)
        for each in (error, reattached):
            self.assert_carries_none(each, self.READER_MARKER, self.NONCE_MARKER)
            self.assertFalse(each.retry_safe)
            self.assertIn("may have spent one of this node's signed proofs", str(each))
        self.assertEqual(str(reattached), str(error))

    def test_a_plain_read_stays_safe_to_ask_again(self):
        error = self.cut_off("spaceHolders", lambda c: c.space_holders(self.HOLDERS_MARKER))
        reattached = error.about(self.RECORD)
        for each in (error, reattached):
            self.assert_carries_none(each, self.HOLDERS_MARKER)
            self.assertTrue(each.retry_safe)
            self.assertIn("It is a read, so asking again is safe", str(each))

    def test_takes_a_cost_already_derived_and_decides_from_it_alone(self):
        cost = retry_cost_of("spaceHolders", {"spaceId": self.HOLDERS_MARKER, "whoHolds": True})
        error = OutcomeUnknown("http://node.test", "spaceHolders", "cut off", retry_cost=cost)
        self.assertEqual(error.retry_cost, cost)
        self.assertFalse(error.retry_safe)
        self.assertIn(cost, str(error))
        self.assert_carries_none(error, self.HOLDERS_MARKER)


class SendNeverPaysTwice(unittest.TestCase):
    def setUp(self):
        self.keys = crypto.derive_keypair_from_seed("py-delivery-test")
        self.to = crypto.derive_keypair_from_seed("py-delivery-payee").address
        self.nonce = {"address": self.keys.address, "settled": "0", "next": "0", "queued": 0}

    def test_hands_back_the_signed_record_when_the_outcome_is_unknown(self):
        script = {"submitTransaction": [drop], "nonce": [self.nonce]}
        with ScriptedNode(script, DEFAULT) as node:
            with self.assertRaises(OutcomeUnknown) as caught:
                Client(node.endpoint, timeout=5.0).send(self.keys, self.to, 5)
        error = caught.exception
        # Everything a caller needs to ask where it got to, or to re-post the SAME bytes.
        self.assertEqual(error.record["from"], self.keys.address)
        self.assertEqual(error.tx_id, error.record["id"])
        self.assertEqual(error.nonce, "0")
        self.assertEqual(len(node.posts("submitTransaction")), 1)

    def test_retries_an_undelivered_transfer_with_the_identical_record(self):
        # Delivery that fails before the request is written cannot be scripted on a live socket,
        # so the first post is made against a port nothing listens on and the retry against the
        # node: the property under test is that the SECOND post carries the same bytes.
        record = signed_transfer(0)
        port = free_port_in_range()
        with self.assertRaises(NotDelivered) as caught:
            Client(f"http://127.0.0.1:{port}", timeout=2.0).submit_transaction_once(
                record, attempts=2, backoff_seconds=0
            )
        self.assertIs(caught.exception.record, record)
        with ScriptedNode({"submitTransaction": [{"txId": record["id"], "status": "accepted"}]}, DEFAULT) as node:
            Client(node.endpoint).submit_transaction_once(caught.exception.record)
        self.assertEqual(node.posts("submitTransaction")[0]["params"]["record"], record)


class SubmitTransactionOnce(unittest.TestCase):
    def test_does_not_re_post_a_record_that_landed(self):
        record = signed_transfer()
        script = {
            "submitTransaction": [drop],
            "transaction": [{"txId": record["id"], "phase": "queued", "settledForGood": False}],
        }
        with ScriptedNode(script, DEFAULT) as node:
            answer = Client(node.endpoint, timeout=5.0).submit_transaction_once(
                record, attempts=3, backoff_seconds=0
            )
        self.assertTrue(answer["alreadyKnown"])
        self.assertEqual(answer["phase"], "queued")
        self.assertEqual(len(node.posts("submitTransaction")), 1)

    def test_re_posts_the_same_record_when_its_nonce_is_still_free(self):
        record = signed_transfer(4)
        script = {
            "submitTransaction": [drop, {"txId": record["id"], "status": "accepted"}],
            "transaction": [{"txId": record["id"], "phase": "unknown"}],
            "nonce": [{"address": record["from"], "settled": "4", "next": "4", "queued": 0}],
        }
        with ScriptedNode(script, DEFAULT) as node:
            Client(node.endpoint, timeout=5.0).submit_transaction_once(
                record, attempts=2, backoff_seconds=0
            )
        posted = [r["params"]["record"] for r in node.posts("submitTransaction")]
        self.assertEqual(len(posted), 2)
        self.assertEqual(posted[1], record)

    def test_refuses_to_re_post_when_the_nonce_is_taken(self):
        record = signed_transfer(4)
        script = {
            "submitTransaction": [drop],
            "transaction": [{"txId": record["id"], "phase": "unknown"}],
            "nonce": [{"address": record["from"], "settled": "5", "next": "5", "queued": 0}],
        }
        with ScriptedNode(script, DEFAULT) as node:
            with self.assertRaises(NonceConflict) as caught:
                Client(node.endpoint, timeout=5.0).submit_transaction_once(
                    record, attempts=3, backoff_seconds=0
                )
        self.assertEqual(caught.exception.nonce, "4")
        self.assertIn("settled", str(caught.exception))
        self.assertEqual(len(node.posts("submitTransaction")), 1)

    def test_does_not_re_post_a_record_the_node_dropped_for_good(self):
        record = signed_transfer()
        script = {
            "submitTransaction": [drop],
            "transaction": [{"txId": record["id"], "phase": "diverged", "reason": "dropped: insufficient balance"}],
        }
        with ScriptedNode(script, DEFAULT) as node:
            with self.assertRaises(RpcError) as caught:
                Client(node.endpoint, timeout=5.0).submit_transaction_once(
                    record, attempts=3, backoff_seconds=0
                )
        self.assertIn("insufficient balance", str(caught.exception))
        self.assertEqual(len(node.posts("submitTransaction")), 1)

    def test_reads_a_refused_re_post_as_landed_when_the_first_copy_arrived(self):
        record = signed_transfer(4)
        script = {
            "submitTransaction": [drop, {"error": {"code": -32000, "message": "duplicate transaction"}}],
            "transaction": [{"txId": record["id"], "phase": "unknown"}, {"txId": record["id"], "phase": "queued"}],
            "nonce": [{"address": record["from"], "settled": "4", "next": "4", "queued": 0}],
        }
        with ScriptedNode(script, DEFAULT) as node:
            answer = Client(node.endpoint, timeout=5.0).submit_transaction_once(
                record, attempts=2, backoff_seconds=0
            )
        self.assertTrue(answer["alreadyKnown"])

    def test_stays_unknown_to_the_end_if_any_attempt_might_have_arrived(self):
        # A later refusal at the socket proves only that the LATER attempt did not leave.
        record = signed_transfer()
        script = {"submitTransaction": [drop, hang(1.0)], "transaction": [hang(1.0)]}
        with ScriptedNode(script, DEFAULT) as node:
            with self.assertRaises(OutcomeUnknown) as caught:
                Client(node.endpoint, timeout=0.3).submit_transaction_once(
                    record, attempts=2, backoff_seconds=0
                )
        self.assertIs(caught.exception.record, record)

    def test_refuses_a_record_that_is_not_a_signed_transfer(self):
        with self.assertRaises(TypeError) as caught:
            Client("http://127.0.0.1:1").submit_transaction_once({"from": "x"})
        self.assertIn("signed transfer", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
