# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""The record signers, checked against the bytes the chain itself folds.

Every assertion here compares a **signing payload byte for byte** before it compares a signature,
and the order is deliberate: a signature that differs tells you only that something is wrong,
while a payload that differs tells you which field. Ed25519 as specified is deterministic, so a
matching payload and a differing signature would mean a differing Ed25519 - which is a much
larger problem than a field order.

Run: ``python -m unittest discover -s sdk/python/tests -t sdk/python``
"""

from __future__ import annotations

import unittest

from sourceless import crypto, records

from sourceless.client import Client

from .ranged import ScriptedNode
from .vectors import VECTORS, decode, keypair

_RECORDS = VECTORS["records"]
_BINDING = _RECORDS["chainBinding"]


class _AttrKeys:
    """A keypair-shaped object carrying post-quantum material, which `Keypair` cannot.

    `Keypair` is a `NamedTuple` with three fields, so a Gemini keypair cannot be expressed as one
    - which is exactly why the refusal has to read the object it was handed rather than assume its
    shape. This stands in for the `GeminiKeypair` a caller on a lattice-capable runtime holds.
    """

    def __init__(self, fields):
        for key, value in fields.items():
            setattr(self, key, value)


class DomainClaim(unittest.TestCase):
    def setUp(self):
        self.vector = _RECORDS["domainClaim"]
        self.keys = keypair(_RECORDS["holder"])

    def test_folds_the_payload_the_chain_folds(self):
        terms = self.vector["terms"]
        self.assertEqual(records.domain_claim_payload(terms), self.vector["signingPayload"])

    def test_signs_a_claim_the_chain_would_accept(self):
        terms = self.vector["terms"]
        claim = records.sign_domain_claim(
            terms["domain"], self.keys, allocated_at_ms=terms["allocatedAtMs"]
        )
        self.assertEqual(claim["signatureHex"], self.vector["signatureHex"])
        # Allocated to the SIGNER and to nobody else. A claim used to be a bare (domain, address)
        # pair, which let a stranger reserve names pointing at somebody else's wallet.
        self.assertEqual(claim["walletAddress"], self.keys.address)
        self.assertEqual(claim["publicKeyHex"], self.keys.public_key_hex)

    def test_folds_exactly_five_keys_for_a_classical_claim(self):
        # The count is load-bearing: this payload names its fields, so a sixth key would move the
        # digest of every claim ever signed and therefore the records root of every block that
        # carried one. An unconditional `pqSuite: None` is exactly that sixth key.
        import json

        self.assertEqual(len(json.loads(self.vector["signingPayload"])), 5)

    def test_refuses_to_sign_for_a_gemini_identity_by_name(self):
        # Checked against the KEYPAIR, because that is where a caller's post-quantum material
        # actually arrives: a Gemini keypair's address commits to BOTH keys, so a claim built from
        # one here would name a walletAddress the classical public key does not derive - and the
        # chain would refuse it while pointing at the key rather than at the missing lattice half.
        gemini = {
            "address": self.keys.address,
            "public_key_hex": self.keys.public_key_hex,
            "private_key_hex": self.keys.private_key_hex,
            "pqPublicKeyHex": "ab" * 1952,
        }
        with self.assertRaises(ValueError) as caught:
            records.sign_domain_claim("STR.gemini", _AttrKeys(gemini))
        self.assertIn("ML-DSA-65", str(caught.exception))
        with self.assertRaises(ValueError) as caught:
            records.sign_domain_proof("STR.gemini", _AttrKeys(gemini))
        self.assertIn("ML-DSA-65", str(caught.exception))

    def test_a_declared_gemini_claim_still_folds_both_fields(self):
        # Presence, not validity. A malformed declaration must produce stable bytes so the
        # verifier refuses it by name rather than by "signature does not verify".
        import json

        folded = json.loads(
            records.domain_claim_payload({**self.vector["terms"], "pqSuite": "whatever"})
        )
        self.assertEqual(folded["pqSuite"], "whatever")
        self.assertIsNone(folded["pqPublicKeyHex"])


class DomainProof(unittest.TestCase):
    def test_matches_every_proof_vector(self):
        keys = keypair(_RECORDS["holder"])
        for vector in _RECORDS["domainProofs"]:
            with self.subTest(domain_class=vector["domainClass"]):
                terms = decode(vector["terms"])
                self.assertEqual(records.domain_proof_payload(terms), vector["signingPayload"])

                proof = records.sign_domain_proof(
                    terms["domain"],
                    keys,
                    domain_class=vector["domainClass"],
                    proved_at_ms=terms["provedAtMs"],
                )
                self.assertEqual(proof["signatureHex"], vector["signatureHex"])
                self.assertEqual(proof["wnftId"], terms["wnftId"])
                # The lock leaves as a decimal string, like every chain integer on this wire.
                self.assertEqual(proof["lockedMinor"], str(int(terms["lockedMinor"])))
                self.assertIsInstance(proof["lockedMinor"], str)

    def test_the_class_rides_on_the_record_and_is_not_in_the_payload(self):
        # The trap. The chain derives the required LOCK from the class and refuses a proof whose
        # lock does not meet it, so the payload commits to the AMOUNT. A port that helpfully
        # folded the class in produces a digest no node computes.
        import json

        business = next(v for v in _RECORDS["domainProofs"] if v["domainClass"] == "business")
        folded = json.loads(business["signingPayload"])
        self.assertNotIn("domainClass", folded)
        self.assertEqual(len(folded), 7)
        self.assertEqual(business["terms"]["domainClass"], "business")

    def test_the_two_classes_cost_different_amounts(self):
        self.assertEqual(records.required_lock_minor("personal"), 1_000 * 10 ** 13)
        self.assertEqual(records.required_lock_minor("business"), 5_000 * 10 ** 13)
        # An unrecognised class is refused rather than quietly treated as the cheap one, which
        # would be a 4,000 STR discount available by typo.
        with self.assertRaises(ValueError):
            records.required_lock_minor("charity")


class DomainNames(unittest.TestCase):
    def test_folds_case_the_way_the_chain_does(self):
        for typed in ("STR.Alice", "str.ALICE", "  STR.alice  "):
            self.assertEqual(records.normalize_str_domain(typed), "STR.alice")

    def test_refuses_the_retired_form_by_naming_the_replacement(self):
        with self.assertRaises(ValueError) as caught:
            records.normalize_str_domain("alice.str")
        self.assertIn("STR.alice", str(caught.exception))

    def test_agrees_with_javascript_about_what_whitespace_is(self):
        # U+FEFF is stripped by `String.prototype.trim()` and NOT by Python's `str.strip()`, so a
        # name pasted out of a document was accepted by the chain and refused here. U+0085 and
        # U+001C-U+001F are the reverse: Python strips them, JavaScript does not, so this port
        # would have ACCEPTED a name the chain refuses - and a claim accepted here and refused
        # there fails after the holder has been told it was made.
        self.assertEqual(records.normalize_str_domain("﻿STR.alice"), "STR.alice")
        for refused in ("STR.alice", "STR.alice"):
            with self.assertRaises(ValueError):
                records.normalize_str_domain(refused)

    def test_derives_the_wnft_id_both_sides_derive(self):
        self.assertEqual(
            records.wnft_id_for_domain("STR.conformance"),
            _RECORDS["domainProofs"][0]["terms"]["wnftId"],
        )
        # Case-folded first, so one name is one wNFT however it was typed.
        self.assertEqual(
            records.wnft_id_for_domain("STR.CONFORMANCE"),
            records.wnft_id_for_domain("STR.conformance"),
        )


class KeyRotation(unittest.TestCase):
    def setUp(self):
        self.vector = _RECORDS["keyRotation"]
        self.old = keypair(_RECORDS["holder"])
        self.new = keypair(_RECORDS["successor"])
        self.terms = decode(self.vector["terms"])

    def test_folds_the_payload_both_hands_sign(self):
        self.assertEqual(
            records.key_rotation_payload(self.terms, _BINDING), self.vector["signingPayload"]
        )

    def test_both_hands_sign_the_identical_bytes(self):
        record = records.sign_key_rotation(self.terms, _BINDING, self.old, self.new)
        self.assertEqual(record["fromAuthorization"], self.vector["fromAuthorization"])
        self.assertEqual(record["toAuthorization"], self.vector["toAuthorization"])
        # Neither authorization is inside what the other signed, which is what makes a swapped
        # pair fail on the address binding rather than on a label a forger could edit.
        self.assertNotEqual(
            record["fromAuthorization"]["signatureHex"], record["toAuthorization"]["signatureHex"]
        )

    def test_the_index_stays_a_number_and_the_nonce_becomes_a_string(self):
        import json

        folded = json.loads(self.vector["signingPayload"])
        self.assertIsInstance(folded["rotationIndex"], int)
        # Promoting the index would make the record re-encode differently from the bytes both keys
        # signed, and the node would refuse a rotation both holders authorised correctly.
        self.assertIsInstance(folded["nonce"], str)
        record = records.sign_key_rotation(self.terms, _BINDING, self.old, self.new)
        self.assertIsInstance(record["nonce"], str)
        self.assertIsInstance(record["rotationIndex"], int)

    def test_derives_each_hand_from_its_public_key(self):
        # Claims the retiring address; the key is the successor's.
        liar = _AttrKeys({"address": self.old.address, "public_key_hex": self.new.public_key_hex,
                          "private_key_hex": self.new.private_key_hex})
        with self.assertRaisesRegex(ValueError, "derives"):
            records.sign_key_rotation_as_holder(self.terms, _BINDING, liar)
        # The right public key over somebody else's private key.
        mixed = _AttrKeys({"address": self.old.address, "public_key_hex": self.old.public_key_hex,
                           "private_key_hex": self.new.private_key_hex})
        with self.assertRaisesRegex(ValueError, "private key"):
            records.sign_key_rotation_as_holder(self.terms, _BINDING, mixed)

    def test_will_not_close_a_rotation_nobody_opened(self):
        with self.assertRaises(ValueError) as caught:
            records.sign_key_rotation_as_successor(self.terms, _BINDING, self.new)
        self.assertIn("retiring key signs first", str(caught.exception))

    def test_refuses_a_negative_rotation_index(self):
        with self.assertRaises(ValueError):
            records.key_rotation_terms(self.old.address, self.new.address, -1, 0)


class GefjonDelegation(unittest.TestCase):
    def _keys_for(self, signer: str) -> crypto.Keypair:
        return keypair(_RECORDS["delegate" if signer == "delegate" else "holder"])

    def test_matches_every_delegation_vector(self):
        for vector in _RECORDS["gefjon"]:
            with self.subTest(kind=vector["record"]["kind"]):
                record = decode(vector["record"])
                self.assertEqual(
                    records.gefjon_payload(record, _BINDING), vector["signingPayload"]
                )
                signed = records.sign_gefjon_record(
                    record, _BINDING, self._keys_for(vector["signer"])
                )
                self.assertEqual(
                    signed["authorization"]["signatureHex"], vector["signatureHex"]
                )
                self.assertEqual(signed["authorization"]["publicKeyHex"], vector["publicKeyHex"])

    def test_every_chain_integer_leaves_as_a_decimal_string(self):
        for vector in _RECORDS["gefjon"]:
            record = decode(vector["record"])
            signed = records.sign_gefjon_record(record, _BINDING, self._keys_for(vector["signer"]))
            for field in ("capMinor", "expiresAtHeight", "amountMinor", "nonce"):
                if field in signed:
                    with self.subTest(kind=record["kind"], field=field):
                        self.assertIsInstance(signed[field], str)
            # `windowBlocks` is a count and stays a JSON number, for `rotationIndex`'s reason.
            if "windowBlocks" in signed:
                self.assertIsInstance(signed["windowBlocks"], int)

    def test_the_spend_is_signed_by_the_delegate_and_the_rest_by_the_master(self):
        spend = decode(next(v["record"] for v in _RECORDS["gefjon"] if v["record"]["kind"] == "gefjon-spend"))
        grant = decode(next(v["record"] for v in _RECORDS["gefjon"] if v["record"]["kind"] == "gefjon-grant"))
        self.assertEqual(records.gefjon_signer_of(spend), spend["delegate"])
        self.assertEqual(records.gefjon_signer_of(grant), grant["master"])

        # Signed with the wrong hand it is refused HERE, with both addresses named, rather than by
        # the chain with a reason a client cannot read off the signature.
        with self.assertRaises(ValueError) as caught:
            records.sign_gefjon_record(spend, _BINDING, keypair(_RECORDS["holder"]))
        self.assertIn("the delegate", str(caught.exception))
        with self.assertRaises(ValueError):
            records.sign_gefjon_record(grant, _BINDING, keypair(_RECORDS["delegate"]))

    def test_refuses_a_kind_it_has_no_payload_for(self):
        with self.assertRaises(ValueError) as caught:
            records.gefjon_payload({"kind": "gefjon-borrow"}, _BINDING)
        self.assertIn("gefjon-grant", str(caught.exception))


class AresValues(unittest.TestCase):
    def test_encodes_every_shape_the_chain_has_a_branch_for(self):
        self.assertEqual(records.encode_ares_value(42), "i:42")
        self.assertEqual(records.encode_ares_value(crypto.Big(42)), "i:42")
        self.assertEqual(records.encode_ares_value(True), "b:1")
        self.assertEqual(records.encode_ares_value(False), "b:0")
        self.assertEqual(records.encode_ares_value("plain-ascii"), "s:11:plain-ascii")

    def test_counts_utf16_code_units_and_not_characters(self):
        # THE trap. `String.prototype.length` counts UTF-16 code units, so one emoji is TWO, and
        # the hex is four digits per code unit. Python counts code points, so the obvious port
        # produces `u:7:...` for a string JavaScript calls eight long - an authorization digest no
        # node computes, for exactly the arguments a person is most likely to paste.
        encoded = records.encode_ares_value("key \U0001f511 é")
        self.assertEqual(encoded, "u:8:006b006500790020d83ddd11002000e9")
        self.assertEqual(len("key \U0001f511 é"), 7)  # what Python would have said

    def test_a_boolean_is_not_an_integer_even_though_python_thinks_so(self):
        # `isinstance(True, int)` is True in Python, so an untested branch order encodes `True` as
        # `i:1` - a different value under a tag the chain reads as an integer.
        self.assertNotEqual(records.encode_ares_value(True), records.encode_ares_value(1))

    def test_refuses_a_float_rather_than_rounding_it(self):
        with self.assertRaises(ValueError):
            records.encode_ares_value(1.5)

    def test_the_wire_encoding_is_not_the_signed_encoding(self):
        # Two encodings for one list and both are right: the signature covers
        # `encode_ares_value`, and the door parses this. A client that sent text bare would have
        # every all-digit argument silently become an integer.
        self.assertEqual(
            records.ares_args_to_wire([5, True, "5"]),
            ["5", True, {"string": "5"}],
        )
        with self.assertRaises(ValueError):
            records.ares_args_to_wire([1.5])


class ContractAuthorizations(unittest.TestCase):
    def test_matches_the_call_authorization_vector(self):
        vector = _RECORDS["callAuthorization"]
        payload_input = decode(vector["input"])
        keys = keypair(_RECORDS["holder"])
        self.assertEqual(
            records.call_authorization_payload(
                contract_address=payload_input["contractAddress"],
                function_name=payload_input["functionName"],
                args=payload_input["args"],
                caller=payload_input["caller"],
                nonce=payload_input["nonce"],
                chain=payload_input["chain"],
            ),
            vector["signingPayload"],
        )
        authorization = records.sign_call_authorization(
            keys,
            contract_address=payload_input["contractAddress"],
            function_name=payload_input["functionName"],
            nonce=payload_input["nonce"],
            chain=payload_input["chain"],
            args=payload_input["args"],
        )
        self.assertEqual(authorization["signatureHex"], vector["signatureHex"])
        # A decimal string on the wire. `'0' !== 0n` refused every contract call submitted over
        # JSON-RPC on every realm until the node learned to promote it back.
        self.assertIsInstance(authorization["nonce"], str)

    def test_matches_the_deploy_authorization_vector(self):
        vector = _RECORDS["deployAuthorization"]
        payload_input = decode(vector["input"])
        keys = keypair(_RECORDS["holder"])
        self.assertEqual(
            records.deploy_authorization_payload(
                name=payload_input["name"],
                bytecode_hex=payload_input["bytecodeHex"],
                deployer=payload_input["deployer"],
                salt=payload_input["salt"],
                nonce=payload_input["nonce"],
                chain=payload_input["chain"],
            ),
            vector["signingPayload"],
        )
        authorization = records.sign_deploy_authorization(
            keys,
            name=payload_input["name"],
            bytecode_hex=payload_input["bytecodeHex"],
            nonce=payload_input["nonce"],
            chain=payload_input["chain"],
            salt=payload_input["salt"],
        )
        self.assertEqual(authorization["signatureHex"], vector["signatureHex"])

    def test_signs_over_bytecode_and_refuses_anything_that_is_not(self):
        # A deploy authorization is a statement about the exact bytes that will run. There is no
        # AresLang compiler in Python, so the bytecode has to come from the caller - and a caller
        # who passed the SOURCE by mistake would be authorising something unrunnable under a
        # signature that looks correct.
        keys = keypair(_RECORDS["holder"])
        with self.assertRaises(ValueError) as caught:
            records.sign_deploy_authorization(
                keys, name="Counter", bytecode_hex="contract Counter {}", nonce=0, chain=_BINDING
            )
        self.assertIn("compiled container", str(caught.exception))

    def test_the_chain_binding_is_required_and_not_defaulted(self):
        # A contract's address derives from its name, bytecode, deployer and salt, so the same
        # deployment sits at the same address on mainnet, a testnet and a fork. Without the
        # binding an authorization captured on one executes on another wherever the nonce lines
        # up. `UNBOUND_CHAIN` is published so a caller can see what "unbound" looks like, and it
        # is a value no chain accepts.
        self.assertEqual(records.UNBOUND_CHAIN, "sourceless:unbound-chain")
        bound = records.call_authorization_payload(
            contract_address="a", function_name="f", args=[], caller="c", nonce=0, chain=_BINDING
        )
        unbound = records.call_authorization_payload(
            contract_address="a", function_name="f", args=[], caller="c", nonce=0,
            chain=records.UNBOUND_CHAIN,
        )
        self.assertNotEqual(bound, unbound)


class ADeploymentSignedHereAndSubmittedWhole(unittest.TestCase):
    """``sdk/README.md`` 3.5 told a caller to submit ``deployContract`` unsigned and take
    ``bytecodeHex`` off the receipt. The node refuses an unsigned deploy at the door and sends no
    bytecode, so that step could not be followed. The bytes now come from the caller - a published
    vector, or ``strblk wallet deploy <file> --dry-run --json`` - and this is the call that signs
    them."""

    def test_signs_the_bytes_it_is_given_with_the_contract_nonce_and_the_chain_binding(self):
        vector = _RECORDS["deployAuthorization"]
        given = decode(vector["input"])
        keys = keypair(_RECORDS["holder"])
        chain = given["chain"]
        table = {
            "genesis": {
                "genesisHashHex": chain, "chainId": 1, "chainBinding": chain,
                "identityChainBinding": chain,
            },
            "contractNonce": {"caller": keys.address, "nonce": str(given["nonce"])},
            "deployContract": {"status": "queued"},
        }
        with ScriptedNode({}, table) as node:
            Client(node.endpoint).authorized_deploy(
                keys, given["name"], "contract Counter {}", given["bytecodeHex"], salt=given["salt"]
            )
        deploy = node.posts("deployContract")[0]["params"]
        self.assertEqual(deploy["source"], {"name": given["name"], "source": "contract Counter {}"})
        self.assertEqual(deploy["deployer"], keys.address)
        self.assertEqual(deploy["salt"], given["salt"])
        self.assertEqual(deploy["authorization"]["signatureHex"], vector["signatureHex"])
        self.assertEqual(deploy["authorization"]["nonce"], str(given["nonce"]))

    def test_sends_the_source_with_lf_line_endings_the_text_the_dry_run_compiled(self):
        # `strblk wallet deploy --dry-run` compiles the source with CRLF made LF. A file saved on
        # Windows and sent as it is would ask the node to compile a different text from the one
        # whose bytes were signed, so this sends the same normalised text the dry run reports.
        vector = _RECORDS["deployAuthorization"]
        given = decode(vector["input"])
        keys = keypair(_RECORDS["holder"])
        chain = given["chain"]
        table = {
            "genesis": {
                "genesisHashHex": chain, "chainId": 1, "chainBinding": chain,
                "identityChainBinding": chain,
            },
            "contractNonce": {"caller": keys.address, "nonce": str(given["nonce"])},
            "deployContract": {"status": "queued"},
        }
        with ScriptedNode({}, table) as node:
            Client(node.endpoint).authorized_deploy(
                keys, given["name"], "contract Counter {\r\n}\r\n", given["bytecodeHex"], salt=given["salt"]
            )
        self.assertEqual(node.posts("deployContract")[0]["params"]["source"]["source"], "contract Counter {\n}\n")

    def test_refuses_source_in_place_of_bytecode_before_anything_is_sent(self):
        keys = keypair(_RECORDS["holder"])
        with ScriptedNode({}, {}) as node:
            with self.assertRaises(ValueError) as caught:
                Client(node.endpoint).authorized_deploy(
                    keys, "Counter", "contract Counter {}", "contract Counter {}"
                )
        self.assertIn("bytecode_hex", str(caught.exception))
        self.assertEqual(node.received, [])


if __name__ == "__main__":
    unittest.main()
