# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""The headline claim of the README, proved against the bytes rather than against the intent.

*The key never leaves your process.* That sentence is the whole difference between this and a
custodial wallet, and it is exactly the kind of sentence that stays in a README after the code
stops making it true. Nobody notices, because a client that posted a seed to a node would work
perfectly - the transfer would land, the balance would move, and the loss would be discovered by
somebody else, later, with the money already gone.

So this does two things a reader cannot do by reading:

1. Calls EVERY method that accepts a keypair, against a node-shaped socket that keeps the raw
   request bytes, and looks for the private key, the seed and the mnemonic in what was sent.
   ``test_transport`` does this for five methods; there are nine, and the four it did not cover
   are the delegation, rotation and deploy paths, which are where a key would be most plausibly
   handed over "to be checked".
2. Pins the SET of methods that take a key. A new custodial method - ``send_from_seed``, say -
   would pass check 1 simply by not being called, so the audit fails on an unlisted signer
   instead. Adding one is then a deliberate act with this file's comment attached to it.

Run: ``python -m unittest discover -s sdk/python/tests -t sdk/python``
"""

from __future__ import annotations

import inspect
import unittest

from sourceless import crypto
from sourceless.client import Client

from .test_transport import CAPTURED, LIVE_GENESIS, StubNode, result_for

#: Every method that takes a keypair, and the only ones permitted to. Alphabetical, so a diff
#: adding one lands on its own line and is read.
SIGNERS = (
    "authorized_call",
    "authorized_deploy",
    "claim_domain",
    "delegated_spend",
    "grant_delegation",
    "prove_domain",
    "revoke_delegation",
    "rotate_key",
    "send",
)

#: A phrase and a key used nowhere else, so a hit in the request bytes cannot be a coincidence.
MNEMONIC = (
    "legal winner thank year wave sausage worth useful legal winner thank yellow"
)


def _accepts_a_keypair(function) -> bool:
    """Whether a parameter is annotated ``crypto.Keypair`` - or merely named like one."""
    signature = inspect.signature(function)
    for name, parameter in signature.parameters.items():
        annotation = str(parameter.annotation)
        if "Keypair" in annotation or name.endswith("keys"):
            return True
    return False


class TheKeyNeverLeaves(unittest.TestCase):
    def setUp(self):
        self.keys = crypto.account_keypair_from_mnemonic(MNEMONIC)
        self.seed_hex = crypto.mnemonic_to_seed(MNEMONIC).hex()
        self.other = crypto.derive_keypair_from_seed("custody-audit-destination")
        self.successor = crypto.derive_keypair_from_seed("custody-audit-successor")

    def _node(self) -> StubNode:
        answered = {
            **CAPTURED,
            "submitTransaction": {"txId": "x", "status": "accepted"},
            "allocateDomain": {"claim": "x", "status": "accepted"},
            "submitRegistration": {"domain": "STR.x", "status": "accepted"},
            "submitGefjon": {"status": "accepted"},
            "submitKeyRotation": {"status": "accepted"},
            "callContract": {"status": "accepted"},
            "deployContract": {"status": "queued"},
        }
        return StubNode(result_for(answered))

    def _call_every_signer(self, client: Client) -> set[str]:
        """Drives all nine, and returns the names of the signers that actually ran to completion.

        Recorded as each one returns, not copied from ``SIGNERS``: a set built from the tuple it is
        compared with is equal to it whatever this method drove, and the audit would pass with a
        signer never called. Each method is wrapped on this one instance, so the record is of the
        call the client received.
        """
        driven: set[str] = set()

        def recording(name: str):
            original = getattr(client, name)

            def wrapper(*args, **kwargs):
                answer = original(*args, **kwargs)
                driven.add(name)
                return answer

            return wrapper

        for name in SIGNERS:
            setattr(client, name, recording(name))
        contract = "zk13str_" + "c0" * 20 + "_c0de"
        client.send(self.keys, self.other.address, 1_000)
        client.claim_domain(self.keys, "STR.custody-audit")
        client.prove_domain(self.keys, "STR.custody-audit")
        client.rotate_key(self.keys, self.successor, rotation_index=0, nonce=1)
        client.grant_delegation(
            self.keys, self.other.address, cap_minor=5, window_blocks=10, expires_at_height=99
        )
        client.revoke_delegation(self.keys, self.other.address, nonce=2)
        client.delegated_spend(self.keys, self.other.address, self.other.address, 1, nonce=3)
        client.authorized_call(self.keys, contract, "bump", args=[1])
        client.authorized_deploy(self.keys, "Counter", "contract Counter {}", "41524553" + "00" * 4)
        return driven

    def test_no_secret_is_in_anything_any_signing_method_sends(self):
        with self._node() as node:
            client = Client(node.endpoint)
            driven = self._call_every_signer(client)
        self.assertEqual(driven, set(SIGNERS), "a signer was added and this audit did not drive it")

        sent = "\n".join(str(request) for request in node.received)
        self.assertNotEqual(sent, "")
        # The private key, the seed it came from and the phrase that generates both. A client
        # that leaked any one of the three has given away every key the holder will ever have,
        # not only the one in use.
        for secret, what in (
            (self.keys.private_key_hex, "the private key"),
            (self.seed_hex, "the BIP-39 seed"),
            (MNEMONIC, "the mnemonic"),
            (self.successor.private_key_hex, "the successor's private key"),
        ):
            self.assertNotIn(secret.lower(), sent.lower(), f"{what} was sent to the node")
        # And the public half IS there, because that is what a node needs to check a signature.
        # Asserted so the test cannot pass by sending nothing at all.
        self.assertIn(self.keys.public_key_hex, sent)

    def test_only_the_named_methods_take_a_key_at_all(self):
        found = sorted(
            name
            for name, function in inspect.getmembers(Client, inspect.isfunction)
            if not name.startswith("_") and _accepts_a_keypair(function)
        )
        self.assertEqual(
            found,
            sorted(SIGNERS),
            "a method that accepts a keypair is not in SIGNERS. Add it there AND to "
            "_call_every_signer, or it goes unaudited - which is how a custodial method ships.",
        )

    def test_no_parameter_anywhere_asks_for_a_secret(self):
        # A named parameter is the shape a custodial API takes: `private_key_hex=`, `seed=`,
        # `mnemonic=`. None exists, and this is what keeps it that way.
        forbidden = ("private_key", "privatekey", "mnemonic", "seed", "passphrase", "secret")
        offenders = []
        for name, function in inspect.getmembers(Client, inspect.isfunction):
            if name.startswith("_"):
                continue
            for parameter in inspect.signature(function).parameters:
                if any(word in parameter.lower() for word in forbidden):
                    offenders.append(f"{name}({parameter})")
        self.assertEqual(offenders, [])

    def test_the_genesis_binding_is_what_it_signed_against(self):
        # Not custody, but the same class of silent failure: a signature made for the wrong chain
        # is refused as "invalid signature" about a record signed correctly.
        with self._node() as node:
            Client(node.endpoint, expect_genesis_hash_hex=LIVE_GENESIS).send(
                self.keys, self.other.address, 1
            )
        methods = [request["method"] for request in node.received]
        self.assertIn("genesis", methods)
        self.assertIn("submitTransaction", methods)


if __name__ == "__main__":
    unittest.main()
