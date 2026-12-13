# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""The conformance vectors, loaded once, and the one convention needed to read them.

Shared rather than copied into each test module, because the `{"$big": "..."}` decoder is the
thing every test here depends on being right and two copies of it would be one copy and one bug.

The vectors live in ``spec/``, outside this package. Outside the repository a module that imports
them is skipped whole, with the file named; inside it (``SOURCELESS_SDK_IN_REPOSITORY=1``) their
absence fails the run. See ``tests/monorepo.py``.
"""

from __future__ import annotations

import json
import unittest

from sourceless import crypto

from .monorepo import IN_REPOSITORY, ROOT, why_absent

_PATH = ROOT / "spec" / "conformance-vectors.json"
if not _PATH.exists() and not IN_REPOSITORY:
    raise unittest.SkipTest(why_absent("spec", "conformance-vectors.json"))
VECTORS = json.loads(_PATH.read_text(encoding="utf-8"))


def decode(value):
    """Turns the vectors' ``{"$big": "..."}`` marker into :class:`crypto.Big`.

    The marker exists because JavaScript has two integer types and Python has one, and the
    difference is visible in the signed bytes: a bigint canonicalises to a decimal STRING and a
    number to a number. A vector that wrote a bigint as a bare JSON number would be ambiguous
    exactly where being wrong is silent - which is how these tests caught the port stringifying
    ``chainId`` and producing payloads no node would accept.
    """
    if isinstance(value, dict):
        if set(value) == {"$big"}:
            return crypto.Big(int(value["$big"]))
        return {key: decode(item) for key, item in value.items()}
    if isinstance(value, list):
        return [decode(item) for item in value]
    return value


def keypair(entry) -> crypto.Keypair:
    """A vector's keypair, rebuilt from its private key rather than read out of the file.

    Deliberately re-derived: if the address in the vector and the address this SDK derives from
    the same private key ever differ, that is the silent failure the whole file exists to catch,
    and it should be caught HERE rather than in the one test that happens to compare addresses.
    """
    keys = crypto.keypair_from_private(entry["privateKeyHex"])
    assert keys.public_key_hex == entry["publicKeyHex"], "public key derivation moved"
    assert keys.address == entry["address"], "address derivation moved"
    return keys
