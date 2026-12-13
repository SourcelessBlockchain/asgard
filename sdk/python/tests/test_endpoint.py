# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""What a client checks about the node before it signs anything for it.

**Two holes this closes.** The genesis pin covered ``genesisHashHex`` and nothing else, while every
Gefjon grant, key rotation and contract authorization is signed against ``chainBinding`` - a value
the same pinned node answered unchecked. And ``http://`` was accepted for any host, so anybody on
the path could BE that node.

The rules now: when a genesis is pinned, both bindings must equal it unless the caller pins them
separately (the chain derives both from the genesis hash today). And plain ``http://`` is refused
for anything that is not this machine unless the caller says, by name, that they accept it.
"""

from __future__ import annotations

import unittest

from sourceless.client import Client, RpcError

from .ranged import ScriptedNode

GENESIS = "8ee28b94b15c1db6cfb7e052d2ade53b5e1a8be5d8698e17a679f4b567a576ea"
OTHER = "cd" * 32


def network(**overrides) -> dict:
    answer = {
        "genesisHashHex": GENESIS,
        "chainId": 31337,
        "chainBinding": GENESIS,
        "identityChainBinding": GENESIS,
    }
    answer.update(overrides)
    return {"genesis": [{k: v for k, v in answer.items() if v is not None}]}


class PlainHttpIsForThisMachineOnly(unittest.TestCase):
    def test_accepts_loopback(self):
        for endpoint in (
            "http://127.0.0.1:8083",
            "http://127.4.5.6:8083",
            "http://localhost:8083",
            "http://[::1]:8083",
            "http://node.localhost:8083",
        ):
            with self.subTest(endpoint=endpoint):
                Client(endpoint)

    def test_refuses_a_remote_http_node_and_names_the_way_out(self):
        for endpoint in ("http://rpc.xplstr.org", "http://192.168.1.20:8083", "http://10.0.0.1"):
            with self.subTest(endpoint=endpoint):
                with self.assertRaises(ValueError) as caught:
                    Client(endpoint)
                self.assertIn("https", str(caught.exception))
                self.assertIn("allow_insecure_http", str(caught.exception))

    def test_accepts_a_remote_http_node_when_the_caller_says_so_by_name(self):
        Client("http://192.168.1.20:8083", allow_insecure_http=True)

    def test_accepts_https_anywhere(self):
        Client("https://rpc.xplstr.org")

    def test_refuses_a_scheme_that_is_not_http_at_all(self):
        # urllib opens `file:` URLs, so a client pointed at one would read a local file and
        # hand it to the JSON parser.
        for endpoint in ("file:///etc/passwd", "ftp://node.test", "node.test:8083"):
            with self.subTest(endpoint=endpoint):
                with self.assertRaises(ValueError):
                    Client(endpoint)


class TheGenesisPinCoversBothBindings(unittest.TestCase):
    def test_refuses_a_chain_binding_that_is_not_the_pinned_genesis(self):
        with ScriptedNode(network(chainBinding=OTHER)) as node:
            with self.assertRaises(RpcError) as caught:
                Client(node.endpoint, expect_genesis_hash_hex=GENESIS).chain_binding()
        self.assertIn("refusing to sign", str(caught.exception))
        self.assertIn("chainBinding", str(caught.exception))

    def test_refuses_an_identity_binding_that_is_not_the_pinned_genesis(self):
        with ScriptedNode(network(identityChainBinding=OTHER)) as node:
            with self.assertRaises(RpcError) as caught:
                Client(node.endpoint, expect_genesis_hash_hex=GENESIS).identity_chain_binding()
        self.assertIn("identityChainBinding", str(caught.exception))

    def test_refuses_before_any_signing_read_not_only_the_binding_read(self):
        # `send` reads chain_id and genesis_hash_hex and never chain_binding; the pin must hold
        # there too, or a mismatched node is refused for a rotation and served for a transfer.
        with ScriptedNode(network(chainBinding=OTHER)) as node:
            with self.assertRaises(RpcError):
                Client(node.endpoint, expect_genesis_hash_hex=GENESIS).chain_id()

    def test_accepts_a_separated_binding_the_caller_pinned_by_name(self):
        with ScriptedNode(network(chainBinding=OTHER, identityChainBinding=OTHER)) as node:
            client = Client(
                node.endpoint,
                expect_genesis_hash_hex=GENESIS,
                expect_chain_binding_hex=OTHER,
                expect_identity_chain_binding_hex=OTHER,
            )
            self.assertEqual(client.chain_binding(), OTHER)
            self.assertEqual(client.identity_chain_binding(), OTHER)

    def test_refuses_a_separated_binding_that_does_not_match_its_pin(self):
        with ScriptedNode(network(chainBinding=OTHER)) as node:
            with self.assertRaises(RpcError):
                Client(
                    node.endpoint, expect_genesis_hash_hex=GENESIS, expect_chain_binding_hex="ef" * 32
                ).chain_binding()

    def test_refuses_a_node_that_answers_no_chain_binding_when_one_is_pinned(self):
        with ScriptedNode(network(chainBinding=None)) as node:
            with self.assertRaises(RpcError) as caught:
                Client(node.endpoint, expect_genesis_hash_hex=GENESIS).chain_binding()
        self.assertIn("chainBinding", str(caught.exception))

    def test_pins_a_binding_on_its_own_without_a_genesis_pin(self):
        with ScriptedNode(network()) as node:
            with self.assertRaises(RpcError):
                Client(node.endpoint, expect_chain_binding_hex=OTHER).chain_binding()


if __name__ == "__main__":
    unittest.main()
