# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""Key derivation, addresses and signing for SourceLess, in Python.

This is a PORT, not a second scheme. Every function here reproduces a value the chain itself
produces, and ``tests/test_conformance.py`` proves that against ``spec/conformance-vectors.json``
- which is generated from the implementation the chain runs. A client that agrees only with its
own tests agrees with its own bugs, and the two failures that causes are both silent:

* an address derived one bit differently shows its holder an empty wallet, with no error and no
  explanation that is true;
* a payload canonicalised differently produces a signature the node rejects, and the holder reads
  "invalid signature" about a transaction they signed correctly.

Neither is caught by testing this library against itself. So it is tested against the numbers.

DEPENDENCIES, and why there is exactly one
------------------------------------------
``cryptography`` (OpenSSL) for Ed25519, and the standard library for everything else: hashlib
gives SHA-256 and PBKDF2-HMAC-SHA512, hmac gives HKDF in ten lines, json gives the canonical
encoder, urllib gives the transport.

Ed25519 is not in the Python standard library and a pure-Python implementation is the wrong
answer for this particular job: it would be neither constant-time nor side-channel hardened, and
this code holds spending keys. OpenSSL is.

**This dependency is the SDK's and never the chain's.** The node's runtime budget is one direct
package, enforced by ``scripts/check-deps.mjs``, and nothing in this directory is inside the state
transition, the block validation path, or ``package.json``. A client library cannot make a
consensus rule wrong; it can only be wrong about what the consensus rule already decided, which is
what the conformance vectors exist to prevent.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import operator
import re
import unicodedata
from decimal import Decimal
from numbers import Rational
from typing import Any, Iterable, Mapping

from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from cryptography.exceptions import InvalidSignature

from .wordlist import WORDLIST

ADDRESS_PREFIX = "zk13str_"

# Ariadne's domain separators. Identical strings to `src/crypto/ariadne.ts`, or the keys differ.
_ACCOUNT_INFO = b"sourceless/ariadne/account/v1"
_VAULT_INFO = "sourceless/ariadne/vault/v1"
_HKDF_SALT = b"sourceless/ariadne/salt/v1"

# BIP-39 fixes both of these. Neither is a tunable, and 2048 iterations is not a modern KDF cost
# and is not treated as one: what protects a phrase at rest is the file it is sealed in.
_BIP39_ITERATIONS = 2048
_BIP39_SALT_PREFIX = "mnemonic"

_WORD_INDEX = {word: index for index, word in enumerate(WORDLIST)}
_SIZES = {12: 128, 15: 160, 18: 192, 21: 224, 24: 256}


class MnemonicError(ValueError):
    """A phrase that is not a valid BIP-39 phrase, with the reason named - never with a word of it."""


#: A chain integer as text: ASCII digits, optionally after one minus sign. `re.ASCII` because `\d`
#: would admit every Unicode decimal digit, which is the gap this exists to close.
_DECIMAL_TEXT = re.compile(r"-?[0-9]+", re.ASCII)


def chain_count(value: Any, field: str) -> "Big":
    """A chain integer that cannot be negative - an amount, a nonce, a height - or a refusal naming it.

    ``Big`` encodes any integer, and a negative one is a valid signature over a record the chain
    refuses: ``sign_transaction`` signed ``amountMinor=-5`` and ``nonce=-1`` until 2026-12-01.
    """
    try:
        number = Big(value)
    except (TypeError, ValueError) as error:
        raise ValueError(f"{field} is a whole number of the chain's units: {error}. Nothing was signed") from None
    if number < 0:
        raise ValueError(f"{field} cannot be negative, and {number} is. Nothing was signed")
    return number


class Big(int):
    """An integer the chain holds as a ``bigint`` and the wire carries as a decimal STRING.

    **This class exists because Python has one integer type and JavaScript has two, and the
    difference is visible in the bytes that get signed.** ``canonicalStringify`` renders a
    ``bigint`` as ``"1234"`` and a ``number`` as ``1234``; a port that stringified every integer
    would encode ``chainId`` as ``"1313"`` and produce a payload no node accepts, and one that
    stringified none would encode an amount as a JSON number and lose its last digits above 2^53.
    Neither failure is visible without comparing against the chain, which is what the conformance
    vectors are for - and both were caught there rather than in review.

    It subclasses ``int``, so it arithmetics, compares and formats exactly like one. The only
    thing it changes is how :func:`canonical_stringify` renders it.

        >>> canonical_stringify({"chainId": 1313, "amountMinor": Big(5)})
        '{"amountMinor":"5","chainId":1313}'
    """

    __slots__ = ()

    def __new__(cls, value):
        return super().__new__(cls, _exact_integer(value))


def _exact_integer(value: Any) -> int:
    """``value`` as an int, exactly, or a refusal that names what would have been lost.

    **``int()`` truncates, and every number type but ``int`` reached it.** A float was refused
    here first - ``Big(0.5)`` had been ``0`` before the encoder ever saw a float - and nothing else
    was: ``Big(Decimal("1000.9"))`` was ``1000``, so a transfer of 1000.9 minor units was signed
    and submitted as 1000 with no error anywhere. ``Decimal`` is the type a careful caller picks
    BECAUSE they care about exactness, which made it the worst one to lose a fraction of.

    So: an ``int`` passes, a decimal ``str`` is parsed by ``int()`` (which refuses ``"1.5"`` on its
    own), a ``Decimal`` or ``Fraction`` passes only when it is a whole number, and a ``bool``, a
    ``float``, ``NaN``, an infinity and anything else are refused by name.
    """
    if isinstance(value, bool):
        raise TypeError(
            f"refusing to encode a bool as a chain integer: {value} would be signed as {int(value)}"
        )
    if isinstance(value, int):
        return int(value)
    if isinstance(value, float):
        raise ValueError(
            f"refusing to encode a float as a chain integer: {value}. Amounts and nonces are "
            "exact; passing a float would sign a silently truncated value."
        )
    if isinstance(value, str):
        # Plain ASCII digits, with a minus for a negative, and nothing `int()` would also read:
        # "1_000", " 7 ", "+5" and full-width or Arabic-Indic digits all parsed, so a typo such as
        # "1_0" was signed as 10 without a word. Found by an independent review on 2026-12-01.
        if not _DECIMAL_TEXT.fullmatch(value):
            raise ValueError(
                f"refusing to encode {value!r} as a chain integer: write it as plain ASCII digits, "
                "with no spaces, underscores, sign other than a leading minus, or other numerals"
            )
        return int(value)
    if isinstance(value, Decimal):
        if not value.is_finite():
            raise ValueError(f"refusing to encode {value} as a chain integer: it is not a number")
        if value != value.to_integral_value():
            raise ValueError(
                f"refusing to encode {value} as a chain integer: it is not a whole number of minor "
                f"units, and int() would have signed {int(value)}. Convert to minor units first."
            )
        return int(value)
    if isinstance(value, Rational):
        if value.denominator != 1:
            raise ValueError(
                f"refusing to encode {value} as a chain integer: it is not a whole number of minor "
                "units."
            )
        return int(value.numerator)
    if hasattr(type(value), "__index__"):
        # An exact integer type that is not `int` - numpy's, for one. `__index__` is the protocol
        # that promises no truncation.
        return operator.index(value)
    raise TypeError(f"refusing to encode a {type(value).__name__} as a chain integer")


#: What a keypair prints instead of its private key.
REDACTED = "<redacted: read keys.private_key_hex by name>"


class Keypair:
    """An address, its public key and its private key - and no way out for the last but its name.

    **``print(keys)`` used to print the spending key**, and redacting ``repr`` was not enough.
    ``Keypair`` was a ``NamedTuple``, so ``json.dumps(keys)`` wrote the key as the third list
    element and ``_asdict()``, ``list(keys)``, ``tuple(keys)``, ``keys[2]`` and ``pickle`` all
    carried it - into a JSON log line, a web response, a queued job. Found by an independent review
    on 2026-12-01.

    It is now a plain immutable object. The private key leaves through ONE door,
    ``keys.private_key_hex``, read by name, which is what signing needs. ``repr``, ``str`` and a
    ``json.dumps(..., default=str)`` fallback show it redacted; ``json.dumps(keys)`` refuses, as it
    refuses any object it does not know; pickling refuses; it is not a sequence, has no
    ``__dict__`` for ``vars`` and no ``_asdict``. ``copy.copy`` and ``copy.deepcopy`` return the
    same object, which is safe because nothing about it can change. The JavaScript keypair's
    ``toJSON`` has always redacted the key the same way.

    **Breaking, and on purpose:** unpacking (``address, pub, priv = keys``) and indexing no longer
    work. Read the three fields by name.
    """

    __slots__ = ("_address", "_public_key_hex", "_private_key_hex")

    def __init__(self, address: str, public_key_hex: str, private_key_hex: str):
        for name, value in (
            ("address", address), ("public_key_hex", public_key_hex), ("private_key_hex", private_key_hex)
        ):
            if not isinstance(value, str):
                raise TypeError(f"a Keypair's {name} is a string, not a {type(value).__name__}")
        object.__setattr__(self, "_address", address)
        object.__setattr__(self, "_public_key_hex", public_key_hex)
        object.__setattr__(self, "_private_key_hex", private_key_hex)

    @property
    def address(self) -> str:
        return self._address

    @property
    def public_key_hex(self) -> str:
        return self._public_key_hex

    @property
    def private_key_hex(self) -> str:
        """The spending key. The one way to read it, and it has to be asked for by name."""
        return self._private_key_hex

    def __setattr__(self, name: str, value: Any) -> None:
        raise AttributeError("a Keypair cannot be changed; derive another")

    def __delattr__(self, name: str) -> None:
        raise AttributeError("a Keypair cannot be changed; derive another")

    def __repr__(self) -> str:
        return (
            f"Keypair(address={self.address!r}, public_key_hex={self.public_key_hex!r}, "
            f"private_key_hex={REDACTED})"
        )

    def __str__(self) -> str:
        return self.__repr__()

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, Keypair):
            return NotImplemented
        return (
            self.address == other.address
            and self.public_key_hex == other.public_key_hex
            and hmac.compare_digest(self.private_key_hex.encode(), other.private_key_hex.encode())
        )

    def __hash__(self) -> int:
        return hash((self.address, self.public_key_hex))

    def __reduce_ex__(self, protocol: Any) -> Any:
        raise TypeError(
            "a Keypair is not serialisable: pickling it would write the private key. Store the "
            "recovery phrase or the key where your secrets live, and derive the keypair again"
        )

    def __reduce__(self) -> Any:
        return self.__reduce_ex__(None)

    def __getstate__(self) -> Any:
        return self.__reduce_ex__(None)

    def __copy__(self) -> "Keypair":
        return self

    def __deepcopy__(self, memo: Any) -> "Keypair":
        return self


# ---------------------------------------------------------------------------
# Hashing and addresses
# ---------------------------------------------------------------------------

def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def derive_address(public_key_hex: str) -> str:
    """The address rules from ``src/crypto/signing.ts``, unchanged.

    sha256 of the raw 32-byte public key, the first 40 hex as the body, then a checksum that is
    the first 4 hex of ``sha256("zk13str-checksum:" + body)`` - so a typo in a pasted address is
    caught before value moves.
    """
    body = sha256_hex(bytes.fromhex(public_key_hex))[:40]
    checksum = sha256_hex(f"zk13str-checksum:{body}".encode())[:4]
    return f"{ADDRESS_PREFIX}{body}_{checksum}"


def is_valid_address(address: str) -> bool:
    if not isinstance(address, str) or not address.startswith(ADDRESS_PREFIX):
        return False
    rest = address[len(ADDRESS_PREFIX):]
    if len(rest) != 45 or rest[40] != "_":
        return False
    body, checksum = rest[:40], rest[41:]
    if any(character not in "0123456789abcdef" for character in body + checksum):
        return False
    return sha256_hex(f"zk13str-checksum:{body}".encode())[:4] == checksum


def public_key_hex_from_private(private_key_hex: str) -> str:
    """The public half of an ed25519 private key, as hex.

    Uses ``public_bytes(Encoding.Raw, PublicFormat.Raw)`` and not the shorter
    ``public_bytes_raw()``, which reads better and was added in ``cryptography`` 42.0.

    MEASURED 2026-09-23: the Midgard host runs 38.0.4, so every call raised
    ``'_Ed25519PublicKey' object has no attribute 'public_bytes_raw'`` and the traffic driver
    logged a transfer error every four seconds against a chain sitting at height 0. The SDK
    conformance suite did not catch it and could not have: it runs against whatever
    ``cryptography`` the developer's machine happens to carry, and mine was new enough.

    The long form has been available since 2.x, produces identical bytes, and costs nothing.
    Prefer it anywhere this SDK touches the library, because the machines that run it are not
    the machines that build it.
    """
    key = Ed25519PrivateKey.from_private_bytes(bytes.fromhex(private_key_hex))
    return key.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw).hex()


def keypair_from_private(private_key_hex: str) -> Keypair:
    public_key_hex = public_key_hex_from_private(private_key_hex)
    return Keypair(derive_address(public_key_hex), public_key_hex, private_key_hex)


def derive_keypair_from_seed(seed: str) -> Keypair:
    """The genesis-style derivation: ``sha256("strzk13-seed:" + seed)`` is the private key.

    Reproducible by anyone holding the seed string, which is the point of it and also its whole
    limitation - the chain refuses a production genesis built from these.
    """
    return keypair_from_private(sha256_hex(f"strzk13-seed:{seed}".encode()))


# ---------------------------------------------------------------------------
# BIP-39
# ---------------------------------------------------------------------------

def normalize_mnemonic(phrase: str) -> str:
    """NFKD, collapsed whitespace, folded case - Ariadne's normalisation, character for character.

    NFKD first because the specification computes the seed over the NFKD form, and two visually
    identical phrases in different normalisations are two different seeds, which reaches a holder
    as a correct phrase that opens an empty wallet.
    """
    stripped = _PHRASE_INVISIBLE.sub("", unicodedata.normalize("NFKD", phrase))
    return " ".join(part for part in _PHRASE_SEPARATOR.split(stripped.lower()) if part)


# Named explicitly rather than left to each language's idea of whitespace. JavaScript strips
# U+FEFF with trim() and Python's str.split() does not, so the same pasted phrase was accepted by
# the CLI and refused here. Python splits on U+001C-U+001F and U+0085 where JavaScript's \s does
# not. The union of both is taken, in all three implementations, so one input has one answer.
_PHRASE_INVISIBLE = re.compile("[​-‍﻿⁠]")
_PHRASE_SEPARATOR = re.compile(r"[\s-]+")

_PHRASE_SHAPE = re.compile(r"^[a-z]+( [a-z]+)*$")


def is_normalised_phrase_shape(normalised: str) -> bool:
    r"""Whether a normalised phrase is in the language every implementation accepts.

    JavaScript ``\s`` and Python ``str.split()`` are different whitespace classes, and NFKD
    tables move with the Unicode version - 83 codepoints were measured normalising differently
    between Node 22 and CPython 3.13. Asserting the RESULT is ASCII words separated by single
    spaces makes the accepted language provably identical in every language, and costs nothing:
    every BIP-39 English word is ASCII by construction.
    """
    return bool(_PHRASE_SHAPE.match(normalised))


def mnemonic_to_entropy(phrase: str) -> bytes:
    normalised = normalize_mnemonic(phrase)
    if normalised and not is_normalised_phrase_shape(normalised):
        raise MnemonicError(
            "a recovery phrase is lowercase English words separated by single spaces. After "
            "stripping formatting this one still holds something else - most often a zero-width "
            "or non-breaking character pasted in from a document. Retype it rather than pasting it."
        )
    words = normalised.split(" ") if normalised else []
    if len(words) not in _SIZES:
        raise MnemonicError(
            f"a recovery phrase is 12, 15, 18, 21 or 24 words; this one is {len(words)}. "
            "Count them again before assuming any word is wrong: a missing or duplicated word is "
            "the common cause and it is not the word that looks unfamiliar."
        )

    bits = ""
    for position, word in enumerate(words, start=1):
        index = _WORD_INDEX.get(word)
        if index is None:
            # The position and never the word: a mistyped word of a recovery phrase is a fragment
            # of the secret, and this message is the text that reaches a log. It was quoted until
            # 2026-12-01.
            raise MnemonicError(
                f"word {position} of {len(words)} is not in the BIP-39 English wordlist. Every word "
                "in a valid phrase is one of 2048, and each is decided by its first four letters - "
                "so a word close to a real one is still not that word."
            )
        bits += format(index, "011b")

    entropy_bits = _SIZES[len(words)]
    entropy = bytes(int(bits[i:i + 8], 2) for i in range(0, entropy_bits, 8))
    expected = "".join(format(byte, "08b") for byte in hashlib.sha256(entropy).digest())
    if not hmac.compare_digest(bits[entropy_bits:], expected[: entropy_bits // 32]):
        raise MnemonicError(
            "the checksum does not match, so at least one word is wrong or two are swapped. Every "
            "word is spelled correctly and in the list, which means the fault is in WHICH words "
            "or in what order - check for a transposed pair before re-reading the whole phrase."
        )
    return entropy


def entropy_to_mnemonic(entropy: bytes) -> str:
    if len(entropy) * 8 not in _SIZES.values():
        raise MnemonicError(
            f"entropy must be 16, 20, 24, 28 or 32 bytes; received {len(entropy)}. BIP-39 admits "
            "five sizes and no others, and a sixth would not be readable by any other wallet."
        )
    bits = "".join(format(byte, "08b") for byte in entropy)
    checksum = "".join(format(byte, "08b") for byte in hashlib.sha256(entropy).digest())
    bits += checksum[: len(entropy) * 8 // 32]
    return " ".join(WORDLIST[int(bits[i:i + 11], 2)] for i in range(0, len(bits), 11))


def is_valid_mnemonic(phrase: str) -> bool:
    try:
        mnemonic_to_entropy(phrase)
        return True
    except (MnemonicError, TypeError, AttributeError):
        # Widened to match the TypeScript version, which catches everything and answers False. A
        # non-string argument raised out of `unicodedata.normalize` where the TS port returned
        # false, so the same call answered differently in the two languages.
        return False


def generate_mnemonic(entropy_bits: int = 256) -> str:
    """A fresh phrase from the OS CSPRNG. 24 words by default.

    Not because 128 bits is breakable - it is not - but because this phrase is the only thing
    that reaches a wallet made from one, and there is no escrow behind it. The cost of the larger
    size is twelve more words on a piece of paper.
    """
    import secrets

    if entropy_bits not in _SIZES.values():
        raise MnemonicError("entropy must be one of 128, 160, 192, 224 or 256 bits")
    return entropy_to_mnemonic(secrets.token_bytes(entropy_bits // 8))


def mnemonic_to_seed(phrase: str, passphrase: str = "") -> bytes:
    """BIP-39: PBKDF2-HMAC-SHA512, 2048 iterations, salt ``"mnemonic" + passphrase``.

    The passphrase is not a password on the phrase: there is no wrong one. Every passphrase
    produces a valid seed and therefore a different wallet, so a typo does not fail - it silently
    opens an empty one. That property is BIP-39's, and it is why this is not offered casually.
    """
    normalized = normalize_mnemonic(phrase)
    mnemonic_to_entropy(normalized)
    salt = unicodedata.normalize("NFKD", _BIP39_SALT_PREFIX + passphrase)
    return hashlib.pbkdf2_hmac(
        "sha512", normalized.encode("utf-8"), salt.encode("utf-8"), _BIP39_ITERATIONS, 64
    )


def _hkdf_sha256(ikm: bytes, salt: bytes, info: bytes, length: int) -> bytes:
    """RFC 5869 extract-and-expand. Ten lines, so the SDK needs no KDF dependency."""
    prk = hmac.new(salt, ikm, hashlib.sha256).digest()
    out, block, counter = b"", b"", 1
    while len(out) < length:
        block = hmac.new(prk, block + info + bytes([counter]), hashlib.sha256).digest()
        out += block
        counter += 1
    return out[:length]


MAX_ACCOUNT_INDEX = 4_294_967_295


def account_info_for(account: int) -> bytes:
    """The HKDF ``info`` for account ``account`` of a phrase.

    Account 0 is the bare label every phrase has always used, so it reaches the key it always
    reached. Accounts 1 and up append ``/<index>`` in plain decimal; ``/0`` is never produced. The
    32-bit ceiling mirrors the TypeScript bound, for the cross-language rendering reason
    ``MAX_VAULT_ROTATION`` gives.
    """
    if not isinstance(account, int) or isinstance(account, bool):
        raise ValueError(f"an account index is a whole number; received {account!r}")
    if account < 0 or account > MAX_ACCOUNT_INDEX:
        raise ValueError(
            f"an account index is a whole number from 0 to {MAX_ACCOUNT_INDEX}; received {account}"
        )
    return _ACCOUNT_INFO if account == 0 else _ACCOUNT_INFO + f"/{account}".encode()


def account_keypair_from_mnemonic(phrase: str, passphrase: str = "", account: int = 0) -> Keypair:
    """The account key a phrase reaches. This is the identity: lose it and everything is gone.

    HKDF rather than BIP-32, and not under a SLIP-0044 coin type, because this chain has no
    registration and deriving under one belonging to somebody else is the exact failure a standard
    exists to prevent. The consequence is stated rather than hidden: a BIP-32 hardware wallet
    cannot derive these keys, though it can hold the phrase.

    ``account`` selects one of many independent accounts the same words reach; omitted it is 0,
    the derivation unchanged. See ``account_info_for``.
    """
    info = account_info_for(account)
    seed = mnemonic_to_seed(phrase, passphrase)
    return keypair_from_private(_hkdf_sha256(seed, _HKDF_SALT, info, 32).hex())


MAX_VAULT_ROTATION = 4_294_967_295


def vault_keypair_from_mnemonic(phrase: str, rotation: int, passphrase: str = "") -> Keypair:
    """The vault key for rotation ``n``, from the same phrase. Numbered from ONE.

    Zero is refused because it already means *never rotated* in the wallet file, where the vault
    opens under the account key. Accepting it produced a second, different key recorded under the
    same index, which a restore could not tell apart.

    The ceiling mirrors the TypeScript bound and exists for a cross-language reason: the index is
    stringified into the HKDF ``info``, and JavaScript renders 1e21 as ``"1e+21"`` where Python
    renders it in full. Bounding it to 32 bits makes the decimal rendering identical everywhere.
    """
    if not isinstance(rotation, int) or isinstance(rotation, bool):
        raise ValueError(f"a rotation index is a whole number; received {rotation!r}")
    if rotation < 1 or rotation > MAX_VAULT_ROTATION:
        raise ValueError(
            f"a rotation index is a whole number from 1 to {MAX_VAULT_ROTATION}; received {rotation}"
        )
    seed = mnemonic_to_seed(phrase, passphrase)
    info = f"{_VAULT_INFO}/{rotation}".encode()
    return keypair_from_private(_hkdf_sha256(seed, _HKDF_SALT, info, 32).hex())


# ---------------------------------------------------------------------------
# Canonical encoding and signing
# ---------------------------------------------------------------------------

def canonical_stringify(value: Any) -> str:
    """``src/core/canonical.ts``'s encoder, ported.

    Three properties, all load-bearing because this string is what gets signed: keys sorted by
    BYTE order (never a locale-aware compare, whose answer depends on the runtime's collation),
    integers too large for a float carried as decimal STRINGS, and no whitespace.

    Python's ``sorted()`` on ``str`` is already codepoint order, which for the ASCII key names
    this protocol uses is byte order. ``json.dumps`` is given the tightest separators so the
    output has no spaces, matching ``JSON.stringify``.
    """
    return json.dumps(_normalize(value), sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _normalize(value: Any) -> Any:
    if isinstance(value, bool):
        return value
    if isinstance(value, Big):
        # A chain bigint: a decimal string, because JSON has no arbitrary-precision integer and a
        # value above 2^53 emitted as a JSON number is wrong in its last digits.
        return str(int(value))
    if isinstance(value, int):
        # A plain integer stays a JSON number, matching a JavaScript `number`. `chainId` and
        # `timestampMs` are the two this protocol actually signs over.
        return value
    if isinstance(value, float):
        raise ValueError(f"refusing to encode a float: {value}")
    if value is None or isinstance(value, str):
        return value
    if isinstance(value, (list, tuple)):
        return [_normalize(item) for item in value]
    if isinstance(value, Mapping):
        # `None` is KEPT and becomes JSON null. It is not dropped, and the distinction is not
        # cosmetic: the TypeScript encoder drops `undefined` and keeps `null`, and a transaction
        # payload carries `"payloadHashHex":null` for every transfer that has no payload. A port
        # that dropped it produced a payload one field short of the one the chain signs, which no
        # node accepts - caught by the conformance vectors rather than in review.
        #
        # The mapping between the two languages is therefore: an ABSENT KEY is JavaScript's
        # `undefined`, and `None` is its `null`. There is nothing to express `undefined` with,
        # and nothing needs to be.
        return {key: _normalize(item) for key, item in value.items()}
    raise ValueError(f"refusing to encode a {type(value).__name__}")


def sign_message(message: str, private_key_hex: str) -> str:
    key = Ed25519PrivateKey.from_private_bytes(bytes.fromhex(private_key_hex))
    return key.sign(message.encode("utf-8")).hex()


def verify_message(message: str, signature_hex: str, public_key_hex: str) -> bool:
    try:
        Ed25519PublicKey.from_public_bytes(bytes.fromhex(public_key_hex)).verify(
            bytes.fromhex(signature_hex), message.encode("utf-8")
        )
        return True
    except (InvalidSignature, ValueError):
        return False


# ---------------------------------------------------------------------------
# Inclusion proofs (proof of existence)
# ---------------------------------------------------------------------------

# ``src/core/blockchain.ts``'s tree separators, or a leaf hashes to a node and the root moves.
_TX_MERKLE_LEAF = "str-tx-leaf-v1|"
_TX_MERKLE_NODE = "str-tx-node-v1|"


def verify_tx_merkle_proof(
    tx_id: str, steps: Iterable[Mapping[str, Any]], root_hex: str
) -> bool:
    """Whether ``tx_id`` is in the block whose transaction root is ``root_hex``.

    The verifier ``src/core/rpc.ts`` says belongs in a client: the node serves
    ``transactionProof`` but a ``verify`` call back to that same node proves nothing, because an
    inclusion proof is only worth anything checked against a root the holder ALREADY TRUSTS. So
    ``root_hex`` must be the ``txRootHex`` of a header this client reached by following the chain
    (and whose producer it verified), never the one the same ``transactionProof`` call returned.

    Takes the id, not the transaction, for the reason the chain's own ``verifyTxMerkleProof`` does:
    a caller that has bound the id to a transaction's contents has done the harder half. For proof
    of existence that binding is one line the caller runs first - ``sha256_hex(document_bytes)``
    must equal the transaction's ``payloadHashHex``, which is folded into the id the chain signs -
    and then this confirms that id is in a block, with ``producedAtMs`` as the timestamp.
    """
    digest = sha256_hex(f"{_TX_MERKLE_LEAF}{tx_id}".encode("utf-8"))
    for step in steps:
        sibling = step["siblingHex"]
        if step["siblingIsRight"]:
            digest = sha256_hex(f"{_TX_MERKLE_NODE}{digest}{sibling}".encode("utf-8"))
        else:
            digest = sha256_hex(f"{_TX_MERKLE_NODE}{sibling}{digest}".encode("utf-8"))
    return digest == root_hex


def compute_block_hash(block: Mapping[str, Any]) -> str:
    """A block's hash, computed HERE from what arrived rather than read off the node's ``hashHex``.

    ``src/core/blockchain.ts`` ``computeBlockHash``, ported: sha256 of the canonical
    ``{header, txs, allocations, registrations}``, an absent record array being an empty one. The
    door serialises every bigint as a decimal string and the canonical encoder renders a bigint as
    exactly that string, so the wire JSON reproduces the chain's bytes with no promotion step.
    MEASURED 2026-11-15 against rpc.xplstr.org: 250 of 250 blocks reproduced, 99 of them carrying
    transfers or domain records.

    Proof of existence rests on this: :func:`verify_tx_merkle_proof` is only worth anything against
    a root from a header the caller trusts, and a header is only the one the chain linked if its
    hash is recomputed rather than taken from the node being checked.
    """
    return sha256_hex(
        canonical_stringify(
            {
                "header": block.get("header"),
                "txs": block.get("transactions") or [],
                "allocations": block.get("allocations") or [],
                "registrations": block.get("registrations") or [],
            }
        ).encode("utf-8")
    )


def transaction_signing_payload(
    tx: Mapping[str, Any], chain_id: int, genesis_hash_hex: str
) -> str:
    """The bytes a transfer signs over - ``src/core/transaction.ts``'s payload, field for field.

    The genesis hash is in it and that is the point: a chain id is self-declared and separates
    nothing on its own, so a transaction signed for one network must not carry to another.
    """
    if len(genesis_hash_hex) != 64 or any(c not in "0123456789abcdef" for c in genesis_hash_hex):
        raise ValueError(
            "a transaction is signed against a 64-hex genesis hash; refusing to sign without one"
        )
    # Ed25519 only. A Gemini transaction's payload carries ``pqSuite`` and ``pqPublicKeyHex``
    # and its classical half signs a composite representative rather than this payload, so
    # producing it here would need ML-DSA-65 and a different signing step. Silently dropping
    # the fields would yield an id that binds a different transaction and a signature the chain
    # rejects while blaming the signature. Refused by name instead.
    if any(tx.get(field) is not None for field in ("pqSuite", "pqPublicKeyHex", "pqSignatureHex")):
        raise ValueError(
            "this SDK cannot build a Gemini (ed25519+ml-dsa-65) transaction payload: it has no "
            "ML-DSA-65. Sign it with `signGeminiTransaction` in src/core/transaction.ts."
        )
    return canonical_stringify(
        {
            "chainId": int(chain_id),
            "genesisHashHex": genesis_hash_hex,
            "from": tx["from"],
            "to": tx["to"],
            "amountMinor": chain_count(tx["amountMinor"], "amountMinor"),
            "tokenType": tx.get("tokenType") or "STR",
            "purpose": tx.get("purpose") or "transfer",
            "nonce": chain_count(tx["nonce"], "nonce"),
            "timestampMs": tx["timestampMs"],
            "payloadHashHex": tx.get("payloadHashHex"),
            "publicKeyHex": tx["publicKeyHex"],
        }
    )


def sign_transaction(
    tx: Mapping[str, Any], private_key_hex: str, chain_id: int, genesis_hash_hex: str
) -> dict:
    """Signs a transfer, returning the object this chain's RPC door accepts.

    Amounts and nonces leave as decimal strings, because JSON carries no arbitrary-precision
    integer and a client posting ``1e21`` for an amount is a rounding error with a currency
    attached.

    **``payloadHashHex`` is carried onto the record when it is set, and that was a defect.** This
    function used to enumerate nine fields and drop it, while :func:`transaction_signing_payload`
    folded it - so a transfer carrying a payload commitment was signed over eleven fields and
    submitted with ten, the node recomputed the payload without the commitment, and the refusal
    read *invalid signature* about a transaction signed correctly. Nothing caught it because the
    only transaction vector in ``spec/conformance-vectors.json`` had ``payloadHashHex: null``,
    where present-and-dropped and absent-and-dropped are the same bytes. There is a vector for
    the non-null case now.

    The two key checks are the TypeScript signer's own, and they exist because the failure they
    catch is silent in the worst direction: a record signed with a key that does not match the
    declared public key verifies as Ed25519 against nothing, and a record whose declared key does
    not derive ``from`` is a valid signature over somebody else's transfer.
    """
    declared = tx["publicKeyHex"]
    if derive_address(declared) != tx["from"]:
        raise ValueError(
            "declared public key does not derive the sender address. Nothing was signed: a "
            f"signature over this payload would be valid and would not be about {tx['from']}."
        )
    if public_key_hex_from_private(private_key_hex) != declared:
        raise ValueError(
            "signing key does not match the declared public key. Nothing was signed, because the "
            "node would answer 'invalid signature' and the signature is not the thing that is "
            "wrong."
        )
    payload = transaction_signing_payload(tx, chain_id, genesis_hash_hex)
    record = {
        "id": sha256_hex(payload.encode("utf-8")),
        "from": tx["from"],
        "to": tx["to"],
        "amountMinor": str(chain_count(tx["amountMinor"], "amountMinor")),
        "tokenType": tx.get("tokenType") or "STR",
        "purpose": tx.get("purpose") or "transfer",
        "nonce": str(chain_count(tx["nonce"], "nonce")),
        "timestampMs": tx["timestampMs"],
        "publicKeyHex": declared,
        "signatureHex": sign_message(payload, private_key_hex),
    }
    # Present only when it is set, which is the mapping this SDK keeps between the two languages:
    # an ABSENT key is JavaScript's `undefined` and `None` is its `null`. The payload folds
    # `null` either way; the RECORD must not carry the key at all when there is no commitment,
    # because the node re-derives the payload from the record.
    if tx.get("payloadHashHex") is not None:
        record["payloadHashHex"] = tx["payloadHashHex"]
    return record


def transaction_id(tx: Mapping[str, Any], chain_id: int, genesis_hash_hex: str) -> str:
    """The id a node computes for the same transaction, so ``transaction(txId)`` is answerable."""
    return sha256_hex(transaction_signing_payload(tx, chain_id, genesis_hash_hex).encode("utf-8"))


__all__: Iterable[str] = (
    "ADDRESS_PREFIX",
    "MAX_VAULT_ROTATION",
    "Big",
    "Keypair",
    "MnemonicError",
    "account_info_for",
    "account_keypair_from_mnemonic",
    "MAX_ACCOUNT_INDEX",
    "canonical_stringify",
    "compute_block_hash",
    "derive_address",
    "derive_keypair_from_seed",
    "entropy_to_mnemonic",
    "generate_mnemonic",
    "is_valid_address",
    "is_normalised_phrase_shape",
    "is_valid_mnemonic",
    "keypair_from_private",
    "mnemonic_to_entropy",
    "mnemonic_to_seed",
    "normalize_mnemonic",
    "public_key_hex_from_private",
    "sign_message",
    "sign_transaction",
    "transaction_id",
    "transaction_signing_payload",
    "vault_keypair_from_mnemonic",
    "verify_message",
    "verify_tx_merkle_proof",
)
