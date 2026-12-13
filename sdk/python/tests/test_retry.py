# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""A signed record is never lost to a failure, and the advice on the failure fits the record.

Found by an independent review on 2026-12-01:

* in ``submit_transaction_once``, a failure of the read made before a re-post - a 429, a
  ``-32603``, a node without the verb, or an answer of the wrong shape - escaped with no ``record``
  and no ``tx_id``, so the caller held a signed transfer that may have landed and could not name it;
* ``claim_domain``, ``prove_domain``, ``rotate_key``, ``grant_delegation``, ``revoke_delegation`` and
  ``delegated_spend`` sign locally and post once, and their ``OutcomeUnknown`` carried no record -
  while its message told the caller to re-post the record with ``submit_transaction_once``, which
  takes transfers only;
* a retry waited ``backoff_seconds`` whatever the node asked for, and a 429 on the post itself was
  never retried;
* the final fallthrough was an ``assert``, which ``python -O`` removes.

Every socket here is on 61750-61799.
"""

from __future__ import annotations

import inspect
import time
import unittest

from sourceless import crypto, records
from sourceless.client import Client, NonceConflict, NotDelivered, OutcomeUnknown, RpcError

from .ranged import ScriptedNode, drop
from .test_delivery import DEFAULT, GENESIS, signed_transfer

BUSY = {"error": {"code": -32000, "message": "this address is calling faster than its budget allows",
                  "data": {"retryAfterMs": 300}}}
INTERNAL = {"error": {"code": -32603, "message": "internal error"}}
NOT_HERE = {"error": {"code": -32601, "message": "there is no method 'transaction' on this endpoint"}}
ACCEPTED = {"status": "accepted"}


class TheReadBeforeARepostCannotLoseTheRecord(unittest.TestCase):
    def assert_unknown_with_record(self, script: dict, record: dict) -> OutcomeUnknown:
        with ScriptedNode(script, DEFAULT) as node:
            with self.assertRaises(OutcomeUnknown) as caught:
                Client(node.endpoint, timeout=5.0).submit_transaction_once(
                    record, attempts=2, backoff_seconds=0
                )
        self.assertIs(caught.exception.record, record)
        self.assertEqual(caught.exception.tx_id, record["id"])
        return caught.exception

    def test_a_refused_status_read_keeps_the_record(self):
        record = signed_transfer(4)
        for refusal in (INTERNAL, NOT_HERE):
            with self.subTest(refusal=refusal["error"]["code"]):
                self.assert_unknown_with_record(
                    {"submitTransaction": [drop], "transaction": [refusal]}, record
                )

    def test_a_status_read_that_asks_for_a_wait_is_waited_for_and_the_same_record_goes_again(self):
        record = signed_transfer(4)
        script = {
            "submitTransaction": [drop, {"txId": record["id"], "status": "accepted"}],
            "transaction": [BUSY],
        }
        with ScriptedNode(script, DEFAULT) as node:
            started = time.monotonic()
            answer = Client(node.endpoint, timeout=5.0).submit_transaction_once(
                record, attempts=2, backoff_seconds=0
            )
            waited = time.monotonic() - started
            posted = [r["params"]["record"] for r in node.posts("submitTransaction")]
        self.assertEqual(answer["status"], "accepted")
        self.assertEqual(posted, [record, record])
        # 250 and not 300: the Windows clock ticks in about 16 ms, so a 300 ms sleep can read 297.
        self.assertGreaterEqual(waited, 0.25, "the node asked for 300 ms")

    def test_a_nonce_answer_of_the_wrong_shape_keeps_the_record(self):
        record = signed_transfer(4)
        for bad in ("garbage", {"settled": "x", "next": "4"}, {"next": "4"}, [1, 2]):
            with self.subTest(bad=bad):
                self.assert_unknown_with_record(
                    {
                        "submitTransaction": [drop],
                        "transaction": [{"txId": record["id"], "phase": "unknown"}],
                        "nonce": [bad],
                    },
                    record,
                )

    def test_a_definite_answer_is_still_definite(self):
        record = signed_transfer(4)
        script = {
            "submitTransaction": [drop],
            "transaction": [{"txId": record["id"], "phase": "unknown"}],
            "nonce": [{"address": record["from"], "settled": "5", "next": "5", "queued": 0}],
        }
        with ScriptedNode(script, DEFAULT) as node:
            with self.assertRaises(NonceConflict):
                Client(node.endpoint, timeout=5.0).submit_transaction_once(record, attempts=2, backoff_seconds=0)

    def test_a_transfer_dropped_for_good_carries_its_record(self):
        record = signed_transfer(4)
        script = {
            "submitTransaction": [drop],
            "transaction": [{"txId": record["id"], "phase": "diverged", "reason": "insufficient balance"}],
        }
        with ScriptedNode(script, DEFAULT) as node:
            with self.assertRaises(RpcError) as caught:
                Client(node.endpoint, timeout=5.0).submit_transaction_once(record, attempts=2, backoff_seconds=0)
        self.assertNotIsInstance(caught.exception, OutcomeUnknown)
        self.assertIs(caught.exception.record, record)


class ARetryHonoursTheWaitAsked(unittest.TestCase):
    def test_a_refusal_asking_for_a_wait_is_retried_after_it(self):
        # A 429-style refusal means the call was NOT taken, so the same bytes may go again; the
        # node said when.
        record = signed_transfer(4)
        script = {"submitTransaction": [BUSY, {"txId": record["id"], "status": "accepted"}]}
        with ScriptedNode(script, DEFAULT) as node:
            started = time.monotonic()
            answer = Client(node.endpoint, timeout=5.0).submit_transaction_once(
                record, attempts=2, backoff_seconds=0
            )
            waited = time.monotonic() - started
            self.assertEqual(len(node.posts("submitTransaction")), 2)
        self.assertEqual(answer["status"], "accepted")
        self.assertGreaterEqual(waited, 0.25)

    def test_a_refusal_asking_for_a_wait_with_no_attempt_left_is_raised(self):
        record = signed_transfer(4)
        with ScriptedNode({"submitTransaction": [BUSY]}, DEFAULT) as node:
            with self.assertRaises(RpcError) as caught:
                Client(node.endpoint, timeout=5.0).submit_transaction_once(record, attempts=1, backoff_seconds=0)
        self.assertEqual(caught.exception.retry_after_ms, 300)

    def test_a_wait_longer_than_a_minute_is_not_slept_through(self):
        record = signed_transfer(4)
        long_wait = {"error": {**BUSY["error"], "data": {"retryAfterMs": 3_600_000}}}
        with ScriptedNode({"submitTransaction": [long_wait, ACCEPTED]}, DEFAULT) as node:
            started = time.monotonic()
            with self.assertRaises(RpcError) as caught:
                Client(node.endpoint, timeout=5.0).submit_transaction_once(record, attempts=3, backoff_seconds=0)
            self.assertLess(time.monotonic() - started, 5)
            self.assertEqual(len(node.posts("submitTransaction")), 1)
        self.assertEqual(caught.exception.retry_after_ms, 3_600_000)

    def test_the_fallthrough_is_not_an_assert(self):
        source = inspect.getsource(Client.submit_transaction_once)
        self.assertNotIn("assert ", source)


def keys(seed: str) -> crypto.Keypair:
    return crypto.derive_keypair_from_seed(seed)


class EverySigningVerbHandsBackItsRecord(unittest.TestCase):
    """Each verb signs once and posts once; an unknown outcome carries the bytes to post again."""

    def cut_off(self, method: str, script: dict, act) -> OutcomeUnknown:
        with ScriptedNode({method: [drop], **script}, DEFAULT) as node:
            with self.assertRaises(OutcomeUnknown) as caught:
                act(Client(node.endpoint, timeout=5.0))
            self.assertEqual(len(node.posts(method)), 1)
            posted = node.posts(method)[0]["params"]["record"]
        error = caught.exception
        self.assertIsNotNone(error.record)
        self.assertEqual(dict(error.record), posted, "the record on the error is the one that was posted")
        self.assertNotIn("submit_transaction_once", str(error))
        self.assertIn("Do not sign it again", str(error))
        return error

    def test_claim_domain(self):
        owner = keys("py-retry-claim")
        error = self.cut_off(
            "allocateDomain",
            {"domainOf": [{"address": owner.address, "domain": None}],
             "domainHolder": [{"domain": "STR.retryclaim", "holder": None}]},
            lambda c: c.claim_domain(owner, "STR.retryclaim", allocated_at_ms=1_700_000_000_000),
        )
        self.assertIn("allocate_domain", str(error))
        self.assertIn("domain_holder", str(error))

    def test_prove_domain(self):
        owner = keys("py-retry-prove")
        error = self.cut_off(
            "submitRegistration",
            {"domainOf": [{"address": owner.address, "domain": None}],
             "domainHolder": [{"domain": "STR.retryprove", "holder": owner.address}]},
            lambda c: c.prove_domain(owner, "STR.retryprove", proved_at_ms=1_700_000_000_000),
        )
        self.assertIn("submit_registration", str(error))
        self.assertIn("domain_of", str(error))

    def test_rotate_key(self):
        old, new = keys("py-retry-old"), keys("py-retry-new")
        error = self.cut_off(
            "submitKeyRotation", {}, lambda c: c.rotate_key(old, new, rotation_index=0, nonce=0)
        )
        self.assertIn("submit_key_rotation", str(error))
        self.assertIn("account_authority", str(error))
        self.assertEqual(error.nonce, "0")

    def test_grant_revoke_and_spend(self):
        master, delegate = keys("py-retry-master"), keys("py-retry-delegate")
        payee = keys("py-retry-payee").address
        for act in (
            lambda c: c.grant_delegation(master, delegate.address, cap_minor=10, window_blocks=10,
                                         expires_at_height=100, nonce=0),
            lambda c: c.revoke_delegation(master, delegate.address, nonce=1),
            lambda c: c.delegated_spend(delegate, master.address, payee, 5, nonce=0),
        ):
            with self.subTest(act=act):
                error = self.cut_off("submitGefjon", {}, act)
                self.assertIn("submit_gefjon", str(error))
                self.assertIn("delegations", str(error))

    def test_a_transfer_keeps_its_own_advice(self):
        record = signed_transfer(4)
        with ScriptedNode({"submitTransaction": [drop]}, DEFAULT) as node:
            with self.assertRaises(OutcomeUnknown) as caught:
                Client(node.endpoint, timeout=5.0).submit_transaction_once(record, attempts=1)
        self.assertIn("submit_transaction_once", str(caught.exception))

    def test_a_record_without_a_nonce_reports_none_rather_than_the_word(self):
        error = OutcomeUnknown("http://node.test", "allocateDomain", "cut off").about({"domain": "STR.x"})
        self.assertIsNone(error.nonce)
        self.assertIsNone(error.tx_id)

    def test_an_undelivered_verb_also_carries_its_record(self):
        owner = keys("py-retry-undelivered")
        with ScriptedNode({"domainOf": [{"address": owner.address, "domain": None}],
                           "domainHolder": [{"domain": "STR.retryund", "holder": None}]}, DEFAULT) as node:
            client = Client(node.endpoint, timeout=5.0)
            # The reads before signing reach the node; the post itself is sent nowhere.
            client._wire._port = 1
            client._wire._host = "127.0.0.1"
            client.domain_of = lambda address: None
            client.domain_holder = lambda name: None
            with self.assertRaises(NotDelivered) as caught:
                client.claim_domain(owner, "STR.retryund", allocated_at_ms=1_700_000_000_000)
        self.assertEqual(caught.exception.record["walletAddress"], owner.address)
        self.assertEqual(
            caught.exception.record,
            records.sign_domain_claim("STR.retryund", owner, allocated_at_ms=1_700_000_000_000),
        )


if __name__ == "__main__":
    unittest.main()
