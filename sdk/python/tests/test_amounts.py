# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""A chain integer is exact or it is refused. It is never truncated.

**The defect this file exists because of.** :class:`sourceless.crypto.Big` refused a ``float`` and
nothing else, and ``int()`` truncates every other number Python has: ``Big(Decimal("1000.9"))``
was ``1000``, so a transfer of 1000.9 minor units was signed and submitted as a transfer of 1000,
with no error anywhere. ``Decimal`` is the type a careful caller reaches for precisely BECAUSE they
care about exactness, which made it the worst type to lose a fraction of.

Every number type now either converts exactly or is refused by name: an integral ``Decimal`` or
``Fraction`` is accepted, a fractional one is refused, and so is ``NaN``, an infinity and a ``bool``.
"""

from __future__ import annotations

import unittest
from decimal import Decimal
from fractions import Fraction

from sourceless import crypto, records
from sourceless.crypto import Big, canonical_stringify

GENESIS = "a" * 64


class ABigIsExactOrRefused(unittest.TestCase):
    def test_refuses_a_fractional_decimal_rather_than_truncating_it(self):
        for value in (Decimal("1000.9"), Decimal("0.5"), Decimal("-1.1"), Decimal("1E-1")):
            with self.subTest(value=value):
                with self.assertRaises(ValueError) as caught:
                    Big(value)
                self.assertIn("whole number", str(caught.exception))

    def test_accepts_an_integral_decimal_exactly(self):
        self.assertEqual(Big(Decimal("1000")), 1000)
        self.assertEqual(Big(Decimal("1000.000")), 1000)
        self.assertEqual(Big(Decimal("1E+3")), 1000)
        # Above 2^53, where a float would already have rounded.
        self.assertEqual(Big(Decimal("90071992547409931")), 90071992547409931)

    def test_refuses_nan_and_infinity_by_name(self):
        for value in (Decimal("NaN"), Decimal("sNaN"), Decimal("Infinity"), Decimal("-Infinity")):
            with self.subTest(value=value):
                with self.assertRaises(ValueError):
                    Big(value)

    def test_treats_a_fraction_the_same_way(self):
        self.assertEqual(Big(Fraction(10, 2)), 5)
        with self.assertRaises(ValueError):
            Big(Fraction(1, 2))

    def test_refuses_a_bool(self):
        # `True` is an int in Python and would be signed as an amount of 1.
        with self.assertRaises(TypeError):
            Big(True)

    def test_still_refuses_a_float(self):
        with self.assertRaises(ValueError) as caught:
            Big(0.5)
        self.assertIn("float", str(caught.exception))

    def test_still_reads_the_wire_s_decimal_strings_and_ints(self):
        self.assertEqual(Big("18446744073709551617"), 18446744073709551617)
        self.assertEqual(Big(5), 5)
        with self.assertRaises(ValueError):
            Big("1000.9")


class NoSignerTruncatesAnAmount(unittest.TestCase):
    def setUp(self):
        self.keys = crypto.derive_keypair_from_seed("py-amounts-test")
        self.to = crypto.derive_keypair_from_seed("py-amounts-payee").address

    def _transfer(self, amount):
        return {
            "from": self.keys.address,
            "to": self.to,
            "amountMinor": amount,
            "nonce": 0,
            "timestampMs": 1,
            "publicKeyHex": self.keys.public_key_hex,
        }

    def test_a_transfer_of_a_fractional_decimal_is_refused_before_it_is_signed(self):
        with self.assertRaises(ValueError):
            crypto.sign_transaction(
                self._transfer(Decimal("1000.9")), self.keys.private_key_hex, 1313, GENESIS
            )

    def test_an_integral_decimal_signs_exactly_what_the_integer_signs(self):
        from_decimal = crypto.sign_transaction(
            self._transfer(Decimal("1000")), self.keys.private_key_hex, 1313, GENESIS
        )
        from_int = crypto.sign_transaction(
            self._transfer(1000), self.keys.private_key_hex, 1313, GENESIS
        )
        self.assertEqual(from_decimal, from_int)
        self.assertEqual(from_decimal["amountMinor"], "1000")

    def test_a_delegation_cap_and_a_spend_refuse_a_fraction_too(self):
        grant = {
            "kind": "gefjon-grant",
            "master": self.keys.address,
            "delegate": self.to,
            "token": "STR",
            "capMinor": Decimal("10.5"),
            "windowBlocks": 10,
            "expiresAtHeight": 99,
            "nonce": 0,
        }
        with self.assertRaises(ValueError):
            records.sign_gefjon_record(grant, GENESIS, self.keys)
        spend = {
            "kind": "gefjon-spend",
            "master": self.to,
            "delegate": self.keys.address,
            "to": self.to,
            "token": "STR",
            "amountMinor": Decimal("0.1"),
            "nonce": 0,
        }
        with self.assertRaises(ValueError):
            records.sign_gefjon_record(spend, GENESIS, self.keys)

    def test_the_encoder_renders_an_exact_big_as_its_decimal_string(self):
        self.assertEqual(canonical_stringify({"n": Big(Decimal("7"))}), '{"n":"7"}')


if __name__ == "__main__":
    unittest.main()
