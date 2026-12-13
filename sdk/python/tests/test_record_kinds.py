# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""The six record kinds that were relay-only, checked against the bytes the chain itself signs.

A burn, a relinquish, a lapse burn, a domain sale, a WSTR wrap or unwrap, and a validator bond.
Every vector here was produced by the chain's own payload function
(``scripts/lib/conformance-record-kinds.mjs``), so a payload that matches is a payload a node
computes, and one that does not is a refusal reading *invalid signature* about a record signed
correctly.

Run: ``python -m unittest discover -s sdk/python/tests -t sdk/python``
"""

from __future__ import annotations

import json
import unittest

from sourceless import crypto, records

from .vectors import VECTORS, decode, keypair

_R = VECTORS["records"]
_BINDING = _R["chainBinding"]


def _record(vector):
    return decode(vector["record"])


class _AttrKeys:
    """A keypair-shaped object carrying post-quantum material, which ``Keypair`` cannot."""

    def __init__(self, fields):
        for key, value in fields.items():
            setattr(self, key, value)


class NameRecords(unittest.TestCase):
    """A domain burn, a relinquish and a lapse burn."""

    CASES = (("domainBurn", "holder"), ("domainRelinquish", "holder"), ("domainLapseBurn", "delegate"))

    def test_folds_and_signs_each_with_the_key_it_names(self):
        for name, who in self.CASES:
            with self.subTest(name):
                vector = _R[name]
                self.assertEqual(records.record_kind_payload(_record(vector), _BINDING), vector["signingPayload"])
                keys = keypair(_R[who])
                signed = records.sign_record_kind(_record(vector), _BINDING, keys)
                self.assertEqual(signed["authorization"]["signatureHex"], vector["signatureHex"])
                self.assertEqual(signed["authorization"]["publicKeyHex"], keys.public_key_hex)
                # The nonce leaves as a decimal string, like every chain integer on this wire.
                self.assertEqual(signed["nonce"], vector["record"]["nonce"]["$big"])

    def test_puts_the_name_where_the_separator_would_be(self):
        # `{ domain: separator, chainBinding, ...record }`: the record's own `domain` comes last
        # and wins. A port that kept the separator signs bytes no node computes.
        for name, _ in self.CASES:
            folded = json.loads(_R[name]["signingPayload"])
            self.assertEqual(folded["domain"], "STR.conformance")
            self.assertNotIn("-v1", _R[name]["signingPayload"])

    def test_refuses_a_key_that_is_not_the_burner(self):
        with self.assertRaisesRegex(ValueError, "signed by its burner.*Nothing was signed"):
            records.sign_record_kind(_record(_R["domainBurn"]), _BINDING, keypair(_R["successor"]))

    def test_signs_the_normalized_name(self):
        typed = {**_record(_R["domainBurn"]), "domain": "  STR.Conformance "}
        signed = records.sign_record_kind(typed, _BINDING, keypair(_R["holder"]))
        self.assertEqual(signed["domain"], "STR.conformance")
        self.assertEqual(signed["authorization"]["signatureHex"], _R["domainBurn"]["signatureHex"])

    def test_refuses_a_field_the_kind_does_not_carry_and_one_it_lacks(self):
        with self.assertRaisesRegex(ValueError, "refundMinor"):
            records.record_kind_payload({**_record(_R["domainBurn"]), "refundMinor": 1}, _BINDING)
        missing = {k: v for k, v in _record(_R["domainBurn"]).items() if k != "burner"}
        with self.assertRaisesRegex(ValueError, "burner"):
            records.record_kind_payload(missing, _BINDING)

    def test_refuses_a_count_that_is_not_a_whole_number(self):
        with self.assertRaisesRegex(ValueError, "nonce"):
            records.sign_record_kind({**_record(_R["domainBurn"]), "nonce": " 21 "}, _BINDING, keypair(_R["holder"]))


class Wrap(unittest.TestCase):
    def test_folds_and_signs_both_directions(self):
        keys = keypair(_R["holder"])
        self.assertEqual([v["record"]["kind"] for v in _R["wrap"]], ["wstr-wrap", "wstr-unwrap"])
        for vector in _R["wrap"]:
            self.assertEqual(records.record_kind_payload(_record(vector), _BINDING), vector["signingPayload"])
            signed = records.sign_record_kind(_record(vector), _BINDING, keys)
            self.assertEqual(signed["authorization"]["signatureHex"], vector["signatureHex"])
            self.assertEqual(signed["amountMinor"], vector["record"]["amountMinor"]["$big"])


class Fenrir(unittest.TestCase):
    def test_folds_bond_unbond_and_withdraw_and_signs_each(self):
        keys = keypair(_R["delegate"])
        self.assertEqual(
            [v["record"]["kind"] for v in _R["fenrir"]], ["fenrir-bond", "fenrir-unbond", "fenrir-withdraw"]
        )
        for vector in _R["fenrir"]:
            self.assertEqual(records.record_kind_payload(_record(vector), _BINDING), vector["signingPayload"])
            signed = records.sign_record_kind(_record(vector), _BINDING, keys)
            self.assertEqual(signed["authorization"]["signatureHex"], vector["signatureHex"])

    def test_keeps_kind_out_of_a_bond_payload(self):
        for vector in _R["fenrir"]:
            self.assertNotIn("kind", json.loads(vector["signingPayload"]))

    def test_refuses_a_key_that_is_not_the_validator(self):
        with self.assertRaisesRegex(ValueError, "validator"):
            records.sign_record_kind(_record(_R["fenrir"][0]), _BINDING, keypair(_R["holder"]))


class DomainSale(unittest.TestCase):
    def terms(self):
        return decode(_R["wnftTransfer"]["terms"])

    def test_folds_the_terms_both_hands_sign(self):
        self.assertEqual(records.wnft_transfer_payload(self.terms(), _BINDING), _R["wnftTransfer"]["signingPayload"])

    def test_seller_then_buyer_over_identical_bytes(self):
        seller, buyer = keypair(_R["holder"]), keypair(_R["successor"])
        vector = _R["wnftTransfer"]
        offer = records.sign_wnft_transfer_as_seller(self.terms(), _BINDING, seller)
        self.assertEqual(offer["sellerAuthorization"]["signatureHex"], vector["sellerAuthorization"]["signatureHex"])
        self.assertNotIn("buyerAuthorization", offer)
        sale = records.sign_wnft_transfer_as_buyer(offer, _BINDING, buyer)
        self.assertEqual(sale["buyerAuthorization"]["signatureHex"], vector["buyerAuthorization"]["signatureHex"])
        self.assertEqual(sale["sellerAuthorization"]["signatureHex"], vector["sellerAuthorization"]["signatureHex"])
        self.assertEqual(sale["priceMinor"], vector["terms"]["priceMinor"]["$big"])
        self.assertEqual(records.sign_wnft_transfer(self.terms(), _BINDING, seller, buyer), sale)

    def test_refuses_the_wrong_hand_an_unsigned_offer_and_a_sale_to_oneself(self):
        seller, buyer = keypair(_R["holder"]), keypair(_R["successor"])
        with self.assertRaisesRegex(ValueError, "seller"):
            records.sign_wnft_transfer_as_seller(self.terms(), _BINDING, buyer)
        offer = records.sign_wnft_transfer_as_seller(self.terms(), _BINDING, seller)
        with self.assertRaisesRegex(ValueError, "buyer"):
            records.sign_wnft_transfer_as_buyer(offer, _BINDING, seller)
        with self.assertRaisesRegex(ValueError, "seller signs first"):
            records.sign_wnft_transfer_as_buyer(self.terms(), _BINDING, buyer)
        with self.assertRaisesRegex(ValueError, "two parties"):
            records.sign_wnft_transfer_as_seller({**self.terms(), "buyer": seller.address}, _BINDING, seller)


class NotSignedHere(unittest.TestCase):
    def test_names_a_kind_it_does_not_know(self):
        with self.assertRaisesRegex(ValueError, "wnft-set-public"):
            records.record_kind_payload({"kind": "wnft-set-public", "nonce": 1}, _BINDING)

    def test_refuses_a_gemini_key(self):
        keys = keypair(_R["holder"])
        gemini = _AttrKeys({
            "address": keys.address, "public_key_hex": keys.public_key_hex,
            "private_key_hex": keys.private_key_hex, "pqPublicKeyHex": "ab",
        })
        with self.assertRaisesRegex(ValueError, "ML-DSA-65"):
            records.sign_record_kind(_record(_R["domainBurn"]), _BINDING, gemini)


def _forged(claimed, actual, **override):
    """A key object claiming ``claimed``'s address over ``actual``'s key material."""
    keys = keypair(actual)
    fields = {"address": claimed["address"], "public_key_hex": keys.public_key_hex,
              "private_key_hex": keys.private_key_hex}
    fields.update(override)
    return _AttrKeys(fields)


class ReviewFixes(unittest.TestCase):
    """What a field and a key must be; the twin of the JavaScript suite's review-fix block."""

    def test_refuses_none_a_mapping_an_empty_string_or_a_number_where_text_belongs(self):
        base = _record(_R["domainLapseBurn"])
        keys = keypair(_R["delegate"])
        for bad in (None, {"a": 1}, "", 7):
            with self.subTest(bad=bad):
                with self.assertRaisesRegex(ValueError, "formerHolder"):
                    records.record_kind_payload({**base, "formerHolder": bad}, _BINDING)
                with self.assertRaisesRegex(ValueError, "formerHolder"):
                    records.sign_record_kind({**base, "formerHolder": bad}, _BINDING, keys)
        with self.assertRaisesRegex(ValueError, "nonce"):
            records.record_kind_payload({**base, "nonce": None}, _BINDING)
        with self.assertRaisesRegex(ValueError, "buyer"):
            records.wnft_transfer_payload({**decode(_R["wnftTransfer"]["terms"]), "buyer": {"a": 1}}, _BINDING)

    def test_derives_the_signer_from_the_public_key(self):
        liar = _forged(_R["holder"], _R["successor"])
        with self.assertRaisesRegex(ValueError, "derives"):
            records.sign_record_kind(_record(_R["domainBurn"]), _BINDING, liar)
        with self.assertRaisesRegex(ValueError, "derives"):
            records.sign_wnft_transfer_as_seller(decode(_R["wnftTransfer"]["terms"]), _BINDING, liar)

    def test_refuses_a_public_key_that_is_not_the_private_key(self):
        wrong = _forged(_R["holder"], _R["holder"], private_key_hex=keypair(_R["successor"]).private_key_hex)
        with self.assertRaisesRegex(ValueError, "private key"):
            records.sign_record_kind(_record(_R["domainBurn"]), _BINDING, wrong)

    def test_a_buyer_will_not_close_an_offer_the_seller_did_not_sign(self):
        seller, buyer, stranger = keypair(_R["holder"]), keypair(_R["successor"]), keypair(_R["delegate"])
        offer = records.sign_wnft_transfer_as_seller(decode(_R["wnftTransfer"]["terms"]), _BINDING, seller)
        with self.assertRaisesRegex(ValueError, "seller.*does not verify"):
            records.sign_wnft_transfer_as_buyer({**offer, "priceMinor": "1"}, _BINDING, buyer)
        by_stranger = {**offer, "sellerAuthorization": {
            "publicKeyHex": stranger.public_key_hex,
            "signatureHex": crypto.sign_message(_R["wnftTransfer"]["signingPayload"], stranger.private_key_hex),
        }}
        with self.assertRaisesRegex(ValueError, "derives"):
            records.sign_wnft_transfer_as_buyer(by_stranger, _BINDING, buyer)
        with self.assertRaisesRegex(ValueError, "sellerAuthorization"):
            records.sign_wnft_transfer_as_buyer({**offer, "sellerAuthorization": {"publicKeyHex": "zz"}}, _BINDING, buyer)

    def test_a_kind_named_after_an_object_attribute_gets_the_same_refusal(self):
        for kind in ("constructor", "__class__", "keys"):
            with self.assertRaisesRegex(ValueError, "no generic one"):
                records.record_kind_payload({"kind": kind, "nonce": 1}, _BINDING)

    def test_refuses_a_gemini_key_given_as_a_mapping(self):
        keys = keypair(_R["holder"])
        with self.assertRaisesRegex(ValueError, "ML-DSA-65"):
            records.sign_record_kind(_record(_R["domainBurn"]), _BINDING, {
                "address": keys.address, "public_key_hex": keys.public_key_hex, "pqPublicKeyHex": "ab",
            })


if __name__ == "__main__":
    unittest.main()
