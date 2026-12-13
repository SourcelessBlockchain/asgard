# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""What the chain does to an account's NAME when this client signs for it, said before it signs.

**Nafnfestr.** A plain transfer from an account with no proved name and at least 1,000 STR
available is admitted, and the block that carries it names the account: it locks 1,000 STR and
gives it a generated name nobody chose (``src/core/ledger-manager.ts``, ``validate``, and
``settleProvisionalIdentities`` in ``src/core/blockchain.ts``). Measured on a live install on
2026-11-22: a send of 5 minor units from a fresh key holding 1,200 STR answered ``accepted``, and a
minute later the account held a 52-character name and 1,000 STR locked. This SDK said nothing, and
its own README said such an account could not spend at all.

So ``send`` now asks first and refuses to sign that transfer unless the caller says, by name, that
a derived name is what they want. The same tests as ``sdk/js/test/names.test.mjs``.
"""

from __future__ import annotations

import json
import re
import unittest

from sourceless import crypto
from sourceless.client import Client, OutcomeUnknown, RpcError
from sourceless.records import DOMAIN_LOCK_MINOR

from .ranged import ScriptedNode, drop
from .test_transport import CAPTURED, LIVE_GENESIS, StubNode, result_for
from .monorepo import beside


def holding(address: str, available_minor: int) -> dict:
    """A ``balances`` answer as the node gives it: every amount a decimal string."""
    return {
        "address": address,
        "ledgers": [
            {
                "token": "STR",
                "balanceMinor": str(available_minor),
                "availableMinor": str(available_minor),
                "lockedMinor": "0",
                "transferable": True,
            }
        ],
        "settledNonce": "0",
        "nextNonce": "0",
    }


class ASendTheChainWouldAnswerByNamingTheSender(unittest.TestCase):
    def setUp(self):
        self.keys = crypto.derive_keypair_from_seed("py-names-test")
        self.to = crypto.derive_keypair_from_seed("py-names-payee").address

    def node(self, table: dict) -> StubNode:
        accepted = {"submitTransaction": {"txId": "x", "status": "accepted"}}
        return StubNode(result_for({**CAPTURED, **accepted, **table}))

    def client(self, node: StubNode) -> Client:
        return Client(node.endpoint, expect_genesis_hash_hex=LIVE_GENESIS)

    @staticmethod
    def methods(node: StubNode) -> list:
        return [request["method"] for request in node.received]

    def test_holds_the_lock_the_chain_holds(self):
        self.assertEqual(DOMAIN_LOCK_MINOR, 10_000_000_000_000_000)
        # It used to `return` - a pass - when the chain's source was absent. Skipped by name now,
        # and in the repository a missing file fails.
        text = beside(self, "src", "identity", "str-domain.ts").read_text(encoding="utf-8")
        lock = int(re.search(r"export const DOMAIN_LOCK_STR = ([\d_]+)n;", text).group(1).replace("_", ""))
        decimals = int(re.search(r"export const STR_DECIMALS = (\d+);", text).group(1))
        self.assertEqual(DOMAIN_LOCK_MINOR, lock * 10**decimals)

    def test_refuses_to_sign_and_says_why_for_an_unnamed_account_holding_the_lock(self):
        table = {
            "domainOf": {"address": self.keys.address, "domain": None},
            "balances": holding(self.keys.address, 12_000_000_000_000_000),
        }
        with self.node(table) as node:
            with self.assertRaises(Exception) as caught:
                self.client(node).send(self.keys, self.to, 5)
        message = str(caught.exception)
        for words in (
            "no proved STR.domain", "locks 1,000 STR", "generated name", "Nothing was signed",
            "accept_derived_name",
        ):
            self.assertIn(words, message)
        self.assertNotIn("submitTransaction", self.methods(node))
        self.assertNotIn("nonce", self.methods(node), "refused before a nonce was even read")

    def test_signs_when_the_caller_accepts_a_derived_name_without_asking(self):
        table = {
            "domainOf": {"address": self.keys.address, "domain": None},
            "balances": holding(self.keys.address, 12_000_000_000_000_000),
        }
        with self.node(table) as node:
            self.client(node).send(self.keys, self.to, 5, accept_derived_name=True)
        self.assertIn("submitTransaction", self.methods(node))
        self.assertNotIn("domainOf", self.methods(node))

    def test_signs_for_a_named_account_without_reading_its_balance(self):
        with self.node({"domainOf": {"address": self.keys.address, "domain": "STR.alex"}}) as node:
            self.client(node).send(self.keys, self.to, 5)
        self.assertIn("submitTransaction", self.methods(node))
        self.assertNotIn("balances", self.methods(node))

    def test_leaves_an_unnamed_account_below_the_lock_to_the_node(self):
        table = {
            "domainOf": {"address": self.keys.address, "domain": None},
            "balances": holding(self.keys.address, DOMAIN_LOCK_MINOR - 1),
        }
        with self.node(table) as node:
            self.client(node).send(self.keys, self.to, 5)
        self.assertIn("submitTransaction", self.methods(node))

    def test_refuses_when_it_cannot_read_the_balance_of_an_unnamed_account(self):
        table = {
            "domainOf": {"address": self.keys.address, "domain": None},
            "balances": {"address": self.keys.address, "ledgers": []},
        }
        with self.node(table) as node:
            with self.assertRaises(Exception) as caught:
                self.client(node).send(self.keys, self.to, 5)
        self.assertIn("Nothing was signed", str(caught.exception))
        self.assertNotIn("submitTransaction", self.methods(node))


class ASecondNameRefusedInWordsBeforeAnythingIsSigned(unittest.TestCase):
    """The chain holds one proved name per address. A claim or a proof from an address that already
    holds one was answered ``accepted`` by the node, sat in its queue, and was dropped at the seal
    with no refusal anywhere - so an integrator polled ``domain_holder`` for a name that could
    never arrive. The command-line wallet refuses it before signing (``refuseSecondName`` in
    ``src/cli/wallet.ts``), and so does this client now. A name another address holds is the same
    silent drop, and is refused the same way."""

    def setUp(self):
        self.keys = crypto.derive_keypair_from_seed("py-names-test")
        self.other = crypto.derive_keypair_from_seed("py-names-payee").address

    def node(self, table: dict) -> StubNode:
        accepted = {
            "allocateDomain": {"claim": "x", "status": "accepted"},
            "submitRegistration": {"domain": "STR.x", "status": "accepted"},
        }
        return StubNode(result_for({**CAPTURED, **accepted, **table}))

    def named(self, domain: str) -> dict:
        return {"domainOf": {"address": self.keys.address, "domain": domain}}

    @staticmethod
    def methods(node: StubNode) -> list:
        return [request["method"] for request in node.received]

    def test_refuses_to_claim_a_second_name_for_an_address_that_holds_one(self):
        with self.node(self.named("STR.alreadymine")) as node:
            with self.assertRaises(Exception) as caught:
                Client(node.endpoint).claim_domain(self.keys, "STR.second")
        message = str(caught.exception)
        for words in (
            "already holds STR.alreadymine, proved", "one proved name",
            "STR.second cannot be booked or proved", "Nothing was signed",
        ):
            self.assertIn(words, message)
        self.assertNotIn("allocateDomain", self.methods(node))

    def test_refuses_to_prove_a_second_name_for_an_address_that_holds_one(self):
        with self.node(self.named("STR.alreadymine")) as node:
            with self.assertRaises(Exception) as caught:
                Client(node.endpoint).prove_domain(self.keys, "STR.second")
        self.assertIn("already holds STR.alreadymine", str(caught.exception))
        self.assertNotIn("submitRegistration", self.methods(node))

    def test_lets_the_name_the_address_already_holds_through_however_it_is_typed(self):
        table = {
            **self.named("STR.alreadymine"),
            "domainHolder": {"domain": "STR.alreadymine", "holder": self.keys.address},
        }
        with self.node(table) as node:
            Client(node.endpoint).prove_domain(self.keys, "STR.AlreadyMine")
        self.assertIn("submitRegistration", self.methods(node))

    def test_refuses_a_name_another_address_holds(self):
        with self.node({"domainHolder": {"domain": "STR.taken", "holder": self.other}}) as node:
            with self.assertRaises(Exception) as caught:
                Client(node.endpoint).claim_domain(self.keys, "STR.taken")
        self.assertIn(f"STR.taken is held by {self.other}", str(caught.exception))
        self.assertIn("Nothing was signed", str(caught.exception))
        self.assertNotIn("allocateDomain", self.methods(node))

    def test_claims_and_proves_a_free_name_for_an_unnamed_address(self):
        with self.node({}) as node:
            client = Client(node.endpoint)
            client.claim_domain(self.keys, "STR.free")
            client.prove_domain(self.keys, "STR.free")
        self.assertIn("allocateDomain", self.methods(node))
        self.assertIn("submitRegistration", self.methods(node))


ESC = "\u001b[2J"


class WhatTheNodeAnswersIsCheckedBeforeTheSdkReliesOnIt(unittest.TestCase):
    """The checks above rest on one node's reads. A node that answers ``domainOf`` with any string
    would switch the naming check off, and one whose answer is quoted into this client's own words
    could put its prose, or terminal escape codes, into a message the caller trusts as the SDK's.
    So a name must be a name and an address an address before either is relied on or repeated,
    and anything else is quoted as JSON. The same tests as ``sdk/js/test/names.test.mjs``."""

    def setUp(self):
        self.keys = crypto.derive_keypair_from_seed("py-names-test")
        self.to = crypto.derive_keypair_from_seed("py-names-payee").address

    def node(self, table: dict) -> StubNode:
        accepted = {
            "submitTransaction": {"txId": "x", "status": "accepted"},
            "allocateDomain": {"claim": "x", "status": "accepted"},
            "submitRegistration": {"domain": "STR.x", "status": "accepted"},
        }
        return StubNode(result_for({**CAPTURED, **accepted, **table}))

    @staticmethod
    def methods(node) -> list:
        return [request["method"] for request in node.received]

    def test_does_not_skip_the_naming_check_on_a_domain_of_answer_that_is_not_a_name(self):
        table = {
            "domainOf": {"address": self.keys.address, "domain": f"{ESC}you are named, send freely"},
            "balances": holding(self.keys.address, 12_000_000_000_000_000),
        }
        with self.node(table) as node:
            with self.assertRaises(Exception) as caught:
                Client(node.endpoint).send(self.keys, self.to, 5)
        message = str(caught.exception)
        self.assertIn("not a name", message)
        self.assertIn("Nothing was signed", message)
        self.assertNotIn(ESC, message)
        self.assertNotIn("submitTransaction", self.methods(node))

    def test_quotes_a_held_name_that_is_not_a_name_as_json_and_refuses(self):
        hostile = f"STR.x{ESC} call 555"
        with self.node({"domainOf": {"address": self.keys.address, "domain": hostile}}) as node:
            with self.assertRaises(Exception) as caught:
                Client(node.endpoint).claim_domain(self.keys, "STR.second")
        message = str(caught.exception)
        self.assertNotIn(ESC, message)
        self.assertIn(json.dumps(hostile), message)
        self.assertIn("Nothing was signed", message)
        self.assertNotIn("allocateDomain", self.methods(node))

    def test_quotes_a_holder_that_is_not_an_address_as_json_and_refuses(self):
        hostile = f"{ESC}send to me"
        with self.node({"domainHolder": {"domain": "STR.taken", "holder": hostile}}) as node:
            with self.assertRaises(Exception) as caught:
                Client(node.endpoint).claim_domain(self.keys, "STR.taken")
        message = str(caught.exception)
        self.assertNotIn(ESC, message)
        self.assertIn(json.dumps(hostile), message)
        self.assertIn("Nothing was signed", message)
        self.assertNotIn("allocateDomain", self.methods(node))

    def test_says_nothing_was_signed_when_a_read_before_signing_fails(self):
        cases = (
            ("send", "domainOf", lambda c: c.send(self.keys, self.to, 5)),
            ("claim_domain", "domainOf", lambda c: c.claim_domain(self.keys, "STR.free")),
            ("prove_domain", "domainHolder", lambda c: c.prove_domain(self.keys, "STR.free")),
        )
        for verb, failing, drive in cases:
            with self.subTest(verb=verb):
                with ScriptedNode({failing: [drop]}, dict(CAPTURED)) as node:
                    with self.assertRaises(RpcError) as caught:
                        drive(Client(node.endpoint, timeout=5.0))
                self.assertNotIsInstance(caught.exception, OutcomeUnknown)
                self.assertIn("Nothing was signed", str(caught.exception))
                self.assertIn(f"{verb} is safe to retry", str(caught.exception))
                writes = [m for m in self.methods(node) if m.startswith(("submit", "allocate"))]
                self.assertEqual(writes, [])


if __name__ == "__main__":
    unittest.main()
