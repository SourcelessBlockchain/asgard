# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""What is refused before anything is signed, and what an error leaves out.

Found by an independent review on 2026-12-01, each confirmed:

* ``sign_transaction`` signed ``amountMinor=-5`` and ``nonce=-1`` and returned a record;
* ``Big`` handed strings to ``int()``, which reads ``"1_000"``, ``" 7 "``, ``"+5"`` and full-width
  digits, so a typo such as ``"1_0"`` was signed as 10 without a word;
* ``key_rotation_terms`` did ``int(nonce)``, so a nonce of 1.9 became 1 - the truncation ``Big``
  exists to refuse - on the one record that retires an address for good;
* ``sign_key_rotation`` did not check that the two keys are the ``from`` and ``to`` of the terms;
* ``MnemonicError`` quoted the word that was not in the list, and a mistyped recovery-phrase word
  is a fragment of the secret, written into whatever logs the exception.
"""

from __future__ import annotations

import unittest
from decimal import Decimal

from sourceless import crypto, records
from sourceless.client import Client, RpcError

GENESIS = "8ee28b94b15c1db6cfb7e052d2ade53b5e1a8be5d8698e17a679f4b567a576ea"


def transfer(**changes) -> dict:
    keys = crypto.derive_keypair_from_seed("py-validation-sender")
    tx = {
        "from": keys.address,
        "to": crypto.derive_keypair_from_seed("py-validation-payee").address,
        "amountMinor": 1_000,
        "tokenType": "STR",
        "purpose": "transfer",
        "nonce": 0,
        "timestampMs": 1_700_000_000_000,
        "publicKeyHex": keys.public_key_hex,
        **changes,
    }
    return crypto.sign_transaction(tx, keys.private_key_hex, 31337, GENESIS)


class ATransferIsNotSignedForANegativeAmountOrNonce(unittest.TestCase):
    def test_refuses_a_negative_amount(self):
        for amount in (-5, -1, "-5", crypto.Big(-1)):
            with self.subTest(amount=amount):
                with self.assertRaises(ValueError) as caught:
                    transfer(amountMinor=amount)
                self.assertIn("amountMinor", str(caught.exception))
                self.assertIn("Nothing was signed", str(caught.exception))

    def test_refuses_a_negative_nonce(self):
        with self.assertRaises(ValueError) as caught:
            transfer(nonce=-1)
        self.assertIn("nonce", str(caught.exception))

    def test_still_signs_zero_and_a_large_amount(self):
        self.assertEqual(transfer(amountMinor=0)["amountMinor"], "0")
        self.assertEqual(transfer(amountMinor=2 ** 70)["amountMinor"], str(2 ** 70))


class ABigStringIsPlainAsciiDigits(unittest.TestCase):
    def test_refuses_what_int_would_have_read(self):
        for text in ("1_000", " 7 ", "7 ", "\t7", "+5", "５", "٥", "", "0x10", "1.5", "1e3", "--1"):
            with self.subTest(text=text):
                with self.assertRaises(ValueError):
                    crypto.Big(text)

    def test_reads_plain_digits_with_an_optional_minus(self):
        self.assertEqual(crypto.Big("1000"), 1000)
        self.assertEqual(crypto.Big("007"), 7)
        self.assertEqual(crypto.Big("-5"), -5)
        self.assertEqual(crypto.Big(str(2 ** 80)), 2 ** 80)


class ARotationIsHeldToItsTermsAndItsKeys(unittest.TestCase):
    def setUp(self):
        self.old = crypto.derive_keypair_from_seed("py-validation-old")
        self.new = crypto.derive_keypair_from_seed("py-validation-new")
        self.other = crypto.derive_keypair_from_seed("py-validation-other")

    def test_a_nonce_is_a_whole_number_and_is_never_truncated(self):
        for bad in (1.9, Decimal("1.9"), "1_0", " 3", True, -1, None):
            with self.subTest(bad=bad):
                with self.assertRaises((TypeError, ValueError)):
                    records.key_rotation_terms(self.old.address, self.new.address, 0, bad)
        self.assertEqual(records.key_rotation_terms(self.old.address, self.new.address, 0, 3)["nonce"], 3)
        self.assertEqual(records.key_rotation_terms(self.old.address, self.new.address, 0, "3")["nonce"], 3)

    def test_the_retiring_key_must_be_the_from_address(self):
        terms = records.key_rotation_terms(self.old.address, self.new.address, 0, 0)
        with self.assertRaises(ValueError) as caught:
            records.sign_key_rotation(terms, GENESIS, self.other, self.new)
        self.assertIn("Nothing was signed", str(caught.exception))
        self.assertIn(self.old.address, str(caught.exception))

    def test_the_successor_key_must_be_the_to_address(self):
        terms = records.key_rotation_terms(self.old.address, self.new.address, 0, 0)
        with self.assertRaises(ValueError) as caught:
            records.sign_key_rotation(terms, GENESIS, self.old, self.other)
        self.assertIn("Nothing was signed", str(caught.exception))
        self.assertIn(self.new.address, str(caught.exception))

    def test_swapped_keys_are_refused(self):
        terms = records.key_rotation_terms(self.old.address, self.new.address, 0, 0)
        with self.assertRaises(ValueError):
            records.sign_key_rotation(terms, GENESIS, self.new, self.old)

    def test_the_right_keys_still_sign(self):
        terms = records.key_rotation_terms(self.old.address, self.new.address, 0, 0)
        record = records.sign_key_rotation(terms, GENESIS, self.old, self.new)
        self.assertEqual(record["nonce"], "0")
        self.assertEqual(record["toAuthorization"]["publicKeyHex"], self.new.public_key_hex)


class ADelegationIsRefusedBeforeAnythingIsAsked(unittest.TestCase):
    """The delegation verbs did ``int(nonce)`` and ``int(window_blocks)`` too, so 1.9 was 1."""

    def setUp(self):
        self.master = crypto.derive_keypair_from_seed("py-validation-master")
        self.delegate = crypto.derive_keypair_from_seed("py-validation-delegate")
        # Nothing listens on port 1: a refusal that comes from here was decided before a request.
        self.client = Client("http://127.0.0.1:1", timeout=2.0)

    def test_refuses_a_fractional_or_negative_nonce(self):
        for bad in (1.9, -1, "1_0"):
            with self.subTest(bad=bad):
                for act in (
                    lambda: self.client.grant_delegation(self.master, self.delegate.address, cap_minor=1,
                                                         window_blocks=1, expires_at_height=9, nonce=bad),
                    lambda: self.client.revoke_delegation(self.master, self.delegate.address, nonce=bad),
                    lambda: self.client.delegated_spend(self.delegate, self.master.address,
                                                        self.master.address, 1, nonce=bad),
                ):
                    with self.assertRaises(ValueError) as caught:
                        act()
                    self.assertNotIsInstance(caught.exception, RpcError)

    def test_refuses_a_window_that_is_not_a_whole_positive_number(self):
        for bad in (1.5, 0, -3, True, "7"):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError) as caught:
                    self.client.grant_delegation(self.master, self.delegate.address, cap_minor=1,
                                                 window_blocks=bad, expires_at_height=9, nonce=0)
                self.assertIn("window", str(caught.exception))

    def test_a_signed_delegation_refuses_a_negative_cap(self):
        record = {
            "kind": "gefjon-grant", "master": self.master.address, "delegate": self.delegate.address,
            "token": "STR", "capMinor": -1, "windowBlocks": 1, "expiresAtHeight": 9, "nonce": 0,
        }
        with self.assertRaises(ValueError) as caught:
            records.sign_gefjon_record(record, GENESIS, self.master)
        self.assertIn("capMinor", str(caught.exception))


class AMnemonicErrorDoesNotRepeatTheWord(unittest.TestCase):
    def test_names_the_position_and_not_the_word(self):
        words = ["abandon"] * 11 + ["about"]
        words[4] = "zqxjkvw"
        with self.assertRaises(crypto.MnemonicError) as caught:
            crypto.mnemonic_to_entropy(" ".join(words))
        message = str(caught.exception)
        self.assertNotIn("zqxjkvw", message)
        self.assertIn("word 5 of 12", message)


if __name__ == "__main__":
    unittest.main()
