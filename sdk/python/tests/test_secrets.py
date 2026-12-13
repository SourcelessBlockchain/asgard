# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""A keypair does not print its private key unless somebody asks for the private key by name.

``print(keys)`` is the first line anybody writes after deriving one, and ``Keypair`` was a bare
``NamedTuple`` whose generated ``repr`` put the spending key on the terminal, into the shell's
scrollback, into a CI log and into any traceback or log line a keypair was formatted into. Reading
``keys.private_key_hex`` still works - signing needs it - but it now has to be written out.
"""

from __future__ import annotations

import copy
import json
import logging
import pickle
import unittest

from sourceless import crypto

PHRASE = " ".join(["abandon"] * 23 + ["art"])


class AKeypairKeepsItsPrivateKeyOutOfWhatItPrints(unittest.TestCase):
    def every(self):
        return [
            crypto.derive_keypair_from_seed("py-secrets-test"),
            crypto.keypair_from_private("11" * 32),
            crypto.account_keypair_from_mnemonic(PHRASE),
            crypto.vault_keypair_from_mnemonic(PHRASE, 1),
        ]

    def test_does_not_print_it_through_repr_str_or_format(self):
        for keys in self.every():
            secret = keys.private_key_hex
            self.assertEqual(len(secret), 64, "the key is still there to sign with")
            for rendered in (repr(keys), str(keys), f"{keys}", f"{keys!r}", "%s" % (keys,), repr([keys])):
                with self.subTest(rendered=rendered[:40]):
                    self.assertNotIn(secret, rendered)
                    self.assertIn("redacted", rendered)
            # What is safe to show still shows, or a redacted keypair would be useless to log.
            self.assertIn(keys.address, repr(keys))

    def test_does_not_reach_a_log_line(self):
        keys = crypto.derive_keypair_from_seed("py-secrets-test")
        with self.assertLogs("sourceless-test", level="INFO") as captured:
            logging.getLogger("sourceless-test").info("derived %s", keys)
        self.assertNotIn(keys.private_key_hex, "\n".join(captured.output))

    def test_signs_with_the_key_read_by_name(self):
        keys = crypto.derive_keypair_from_seed("py-secrets-test")
        signature = crypto.sign_message("m", keys.private_key_hex)
        self.assertTrue(crypto.verify_message("m", signature, keys.public_key_hex))
        self.assertEqual(crypto.derive_address(keys.public_key_hex), keys.address)


class AKeypairDoesNotSerialiseItsPrivateKey(unittest.TestCase):
    """Found by an independent review: ``Keypair`` was a ``NamedTuple``, so redacting ``repr`` left
    every other way out open. ``json.dumps(keys)`` wrote the key as the third list element, and
    ``_asdict``, ``list``, ``tuple`` and ``pickle`` all carried it - into a JSON log line, a web
    response or a queued job. The JavaScript keypair's ``toJSON`` has always redacted it.
    """

    def setUp(self):
        self.keys = crypto.derive_keypair_from_seed("py-secrets-serialise")
        self.secret = self.keys.private_key_hex

    def test_json_refuses_it_and_a_string_fallback_redacts_it(self):
        with self.assertRaises(TypeError):
            json.dumps(self.keys)
        with self.assertRaises(TypeError):
            json.dumps({"account": self.keys})
        rendered = json.dumps({"account": self.keys}, default=str)
        self.assertNotIn(self.secret, rendered)
        self.assertIn("redacted", rendered)
        self.assertIn(self.keys.address, rendered)

    def test_pickle_and_copy_protocols_do_not_carry_it(self):
        for protocol in range(pickle.HIGHEST_PROTOCOL + 1):
            with self.subTest(protocol=protocol):
                with self.assertRaises(TypeError):
                    pickle.dumps(self.keys, protocol=protocol)
        # A copy is the same immutable object, so nothing is serialised to make one.
        self.assertIs(copy.copy(self.keys), self.keys)
        self.assertIs(copy.deepcopy({"k": self.keys})["k"], self.keys)

    def test_it_is_not_a_sequence_or_a_record_of_fields(self):
        with self.assertRaises(TypeError):
            list(self.keys)
        with self.assertRaises(TypeError):
            tuple(self.keys)
        with self.assertRaises(TypeError):
            self.keys[2]
        with self.assertRaises(TypeError):
            vars(self.keys)
        self.assertFalse(hasattr(self.keys, "_asdict"))
        self.assertFalse(hasattr(self.keys, "__dict__"))
        self.assertNotIsInstance(self.keys, tuple)

    def test_its_fields_cannot_be_replaced(self):
        with self.assertRaises(AttributeError):
            self.keys.private_key_hex = "00" * 32
        with self.assertRaises(AttributeError):
            self.keys.address = "zk13str_x"

    def test_two_keypairs_from_one_key_are_equal(self):
        again = crypto.keypair_from_private(self.secret)
        self.assertEqual(again, self.keys)
        self.assertEqual(hash(again), hash(self.keys))
        self.assertNotEqual(crypto.derive_keypair_from_seed("another"), self.keys)

    def test_keeps_the_three_fields_by_name(self):
        rebuilt = crypto.Keypair(self.keys.address, self.keys.public_key_hex, self.secret)
        self.assertEqual(rebuilt, self.keys)
        self.assertEqual(rebuilt.private_key_hex, self.secret)


if __name__ == "__main__":
    unittest.main()
