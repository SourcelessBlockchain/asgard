# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""Six record kinds this SDK could only relay until 2026-12-04, and now signs.

* **a domain burn** (``submitDomainBurn``): destroys the burner's name and refunds its lock;
* **a relinquish** (``submitDomainRelinquish``): gives a name up and starts its 30-day lapse;
* **a lapse burn** (``submitDomainLapseBurn``): ends a relinquished name after the window. The
  refund goes to the FORMER HOLDER, never to the executor;
* **a domain sale** (``submitWnftTransfer``): both parties sign identical bytes;
* **a WSTR wrap or unwrap** (``submitWrapRecord``);
* **a validator bond** (``submitFenrir``): a bond, an unbond or a withdrawal, signed by the key that
  SEALS BLOCKS. That key lives in a producer's keystore; this signs with whatever key the caller
  hands it, and refuses one whose address is not the validator the record names.

Each is pinned byte for byte against a vector the chain's own payload function produced
(``scripts/lib/conformance-record-kinds.mjs``), in ``tests/test_record_kinds.py``. The
JavaScript twin is ``sdk/js/src/record-kinds.js``.

TWO WAYS THE CHAIN FOLDS, AND WHY BOTH ARE COPIED EXACTLY
---------------------------------------------------------
The burn, relinquish, lapse-burn, sale and wrap payloads are a SPREAD:
``{ domain: <separator>, chainBinding, ...record }`` minus the authorization. The Fenrir payloads
name their fields and carry no ``kind``. This module names the fields of every kind - a record with
a field the kind does not carry is refused, not signed - and then folds them the way the chain
does, including its one surprise:

**In the burn, relinquish, lapse-burn and sale payloads the separator is not there.** Each of those
records has its own ``domain`` field (the STR.domain name), the spread comes last, and the name
replaces ``str-domain-burn-v1`` in the signed bytes. ``kind`` is what tells a burn from a
relinquish. A port that "fixed" this signs bytes no node computes; changing it is the chain's
decision about every record already signed, and not this module's.
"""

from __future__ import annotations

import re
from typing import Any, Callable, Mapping, Sequence

from .crypto import (
    Keypair,
    canonical_stringify,
    chain_count,
    derive_address,
    public_key_hex_from_private,
    sign_message,
    verify_message,
)

_PUBLIC_KEY_HEX = re.compile(r"[0-9a-f]{64}", re.ASCII)

DOMAIN_BURN_RECORD_DOMAIN = "str-domain-burn-v1"
DOMAIN_RELINQUISH_RECORD_DOMAIN = "str-domain-relinquish-v1"
DOMAIN_LAPSE_BURN_RECORD_DOMAIN = "str-domain-lapse-burn-v1"
WNFT_TRANSFER_RECORD_DOMAIN = "str-wnft-transfer-v1"
ECHO_RECORD_DOMAIN = "str-wstr-wrap-record-v1"
FENRIR_BOND_DOMAIN = "str-fenrir-bond-v1"
FENRIR_UNBOND_DOMAIN = "str-fenrir-unbond-v1"
FENRIR_WITHDRAW_DOMAIN = "str-fenrir-withdraw-v1"

_Fold = Callable[[Mapping[str, Any], str], str]


def _spread(separator: str) -> _Fold:
    """``{ domain: separator, chainBinding, ...unsigned }``, exactly as the chain spreads it."""

    def fold(unsigned: Mapping[str, Any], chain_binding: str) -> str:
        return canonical_stringify({"domain": separator, "chainBinding": chain_binding, **unsigned})

    return fold


def _fenrir(separator: str, with_amount: bool) -> _Fold:
    """A Fenrir fold: named fields, no ``kind``, as ``src/governance/fenrir.ts`` writes it."""

    def fold(unsigned: Mapping[str, Any], chain_binding: str) -> str:
        body = {"domain": separator, "chainBinding": chain_binding, "validator": unsigned["validator"]}
        if with_amount:
            body["amountMinor"] = unsigned["amountMinor"]
        body["nonce"] = unsigned["nonce"]
        return canonical_stringify(body)

    return fold


class _Kind:
    __slots__ = ("fields", "counts", "signer", "names", "fold")

    def __init__(self, fields: Sequence[str], counts: Sequence[str], signer: str, fold: _Fold, names: bool = False):
        self.fields = tuple(fields)
        self.counts = tuple(counts)
        self.signer = signer
        self.fold = fold
        self.names = names


#: Every kind this module signs. The count lists are the ones ``src/gungnir/records.ts`` promotes
#: at the node's door, so a field sent here as a decimal string is the field the node turns back
#: into a bigint.
_KINDS = {
    "domain-burn": _Kind(("kind", "domain", "burner", "nonce"), ("nonce",), "burner",
                         _spread(DOMAIN_BURN_RECORD_DOMAIN), names=True),
    "domain-relinquish": _Kind(("kind", "domain", "holder", "nonce"), ("nonce",), "holder",
                               _spread(DOMAIN_RELINQUISH_RECORD_DOMAIN), names=True),
    "domain-lapse-burn": _Kind(("kind", "domain", "executor", "formerHolder", "nonce"), ("nonce",), "executor",
                               _spread(DOMAIN_LAPSE_BURN_RECORD_DOMAIN), names=True),
    "wstr-wrap": _Kind(("kind", "holder", "amountMinor", "nonce"), ("amountMinor", "nonce"), "holder",
                       _spread(ECHO_RECORD_DOMAIN)),
    "wstr-unwrap": _Kind(("kind", "holder", "amountMinor", "nonce"), ("amountMinor", "nonce"), "holder",
                         _spread(ECHO_RECORD_DOMAIN)),
    "fenrir-bond": _Kind(("kind", "validator", "amountMinor", "nonce"), ("amountMinor", "nonce"), "validator",
                         _fenrir(FENRIR_BOND_DOMAIN, True)),
    "fenrir-unbond": _Kind(("kind", "validator", "nonce"), ("nonce",), "validator",
                           _fenrir(FENRIR_UNBOND_DOMAIN, False)),
    "fenrir-withdraw": _Kind(("kind", "validator", "nonce"), ("nonce",), "validator",
                             _fenrir(FENRIR_WITHDRAW_DOMAIN, False)),
}

_SALE_FIELDS = ("kind", "domain", "seller", "buyer", "priceMinor", "sellerNonce", "buyerNonce")
_SALE_COUNTS = ("priceMinor", "sellerNonce", "buyerNonce")
_SALE_HANDS = ("sellerAuthorization", "buyerAuthorization")

#: The record kinds :func:`sign_record_kind` signs, for a caller that wants to ask first.
SIGNED_RECORD_KINDS = tuple(_KINDS)


def _unsigned_of(record: Any, fields: Sequence[str], counts: Sequence[str], omit: Sequence[str], what: str) -> dict:
    """Exactly the named fields, each count a ``Big``, or a refusal naming the field.

    ``omit`` are the authorization fields, which are never inside what is signed. Anything else the
    kind does not carry is refused: the node's shape check refuses it anyway, and a signature that
    covered it would be a signature over a record no node accepts.
    """
    if not isinstance(record, Mapping):
        raise ValueError(f"a {what} record is a mapping; received {type(record).__name__}. Nothing was signed")
    extra = [key for key in record if key not in fields and key not in omit]
    if extra:
        raise ValueError(
            f"a {what} carries {', '.join(fields)} and its authorization; this one also carries "
            f"{', '.join(map(str, extra))}, which no node accepts. Nothing was signed"
        )
    out = {}
    for field in fields:
        value = record.get(field)
        if value is None:
            raise ValueError(f"a {what} needs {field}, and this one has none. Nothing was signed")
        if field in counts:
            out[field] = chain_count(value, field)
        elif not isinstance(value, str) or value == "":
            # Every other field of these kinds is text: an address, a name, a kind. A mapping or a
            # number here would be folded into the signed bytes and refused by the node's shape check.
            raise ValueError(f"a {what}'s {field} is a non-empty string, not {value!r}. Nothing was signed")
        else:
            out[field] = value
    return out


def _shape_of(record: Any) -> _Kind:
    kind = record.get("kind") if isinstance(record, Mapping) else None
    shape = _KINDS.get(kind) if isinstance(kind, str) else None
    if shape is None:
        raise ValueError(
            f"this SDK signs {', '.join(SIGNED_RECORD_KINDS)} and wnft-transfer here; received {kind!r}. "
            "Each kind folds its own payload, so there is no generic one to fall back on. Nothing was signed"
        )
    return shape


def record_kind_payload(record: Mapping[str, Any], chain_binding: str) -> str:
    """The bytes the chain verifies for one of :data:`SIGNED_RECORD_KINDS`."""
    shape = _shape_of(record)
    kind = str(record["kind"])
    return shape.fold(_unsigned_of(record, shape.fields, shape.counts, ("authorization",), kind), chain_binding)


def _assert_classical_keys(keys: Any, what: str) -> None:
    """These records carry one classical authorization, so a Gemini account cannot produce one.

    Its address commits to both keys and the classical key alone does not derive it. Refused by
    name rather than signed and refused a block later.
    """
    fields = ("pqSuite", "pqPublicKeyHex", "pq_suite", "pq_public_key_hex")
    if isinstance(keys, Mapping):
        present = any(keys.get(field) is not None for field in fields)
    else:
        present = any(getattr(keys, field, None) is not None for field in fields)
    if present:
        raise ValueError(
            f"this SDK cannot sign a {what} for a Gemini (ed25519+ml-dsa-65) key: the record carries one "
            "classical authorization, and this SDK has no ML-DSA-65. Nothing was signed"
        )


def signing_address_of(keys: Any) -> str:
    """The address a signing key really derives, after checking its public key is its private key's.

    Read from the KEY and never from the ``address`` the key object carries: an object claiming one
    address over another key's material passed every signer check until 2026-12-04, and signed a
    record the chain then refused on the address binding. The private key is never named in the
    refusal. ``records`` uses it for the rotation hands too.
    """
    public_key_hex = getattr(keys, "public_key_hex", None)
    try:
        derived = public_key_hex_from_private(getattr(keys, "private_key_hex", None))
    except Exception:  # noqa: BLE001 - any malformed key is the same refusal
        derived = None
    if not isinstance(public_key_hex, str) or derived != public_key_hex:
        raise ValueError(
            f"the public key offered ({public_key_hex}) is not the one this private key derives. "
            "Nothing was signed"
        )
    return derive_address(public_key_hex)


def _held_by(keys: Keypair, address: Any, role: str, what: str) -> None:
    """Derived from the key itself, never from the ``address`` the key object claims."""
    derived = signing_address_of(keys)
    if derived != address:
        raise ValueError(
            f"a {what} is signed by its {role}, which this record names as {address}; the key offered "
            f"derives {derived}. Nothing was signed"
        )


def _wire(unsigned: Mapping[str, Any], counts: Sequence[str]) -> dict:
    """Counts out as decimal strings, as every chain integer travels on this wire."""
    return {key: (str(int(value)) if key in counts else value) for key, value in unsigned.items()}


def _authorization(payload: str, keys: Keypair) -> dict:
    return {"publicKeyHex": keys.public_key_hex, "signatureHex": sign_message(payload, keys.private_key_hex)}


def sign_record_kind(record: Mapping[str, Any], chain_binding: str, keys: Keypair) -> dict:
    """Signs a burn, a relinquish, a lapse burn, a wrap, an unwrap or a Fenrir record.

    Refuses the wrong key. Returns the record ready for its ``submit…`` verb, counts as decimal
    strings and a domain name normalized: the chain checks a NORMALIZED name and never folds one,
    so the record and the bytes signed must already agree on it.
    """
    from .records import normalize_str_domain

    shape = _shape_of(record)
    kind = str(record["kind"])
    _assert_classical_keys(keys, kind)
    named = {**record, "domain": normalize_str_domain(record.get("domain"))} if shape.names else record
    unsigned = _unsigned_of(named, shape.fields, shape.counts, ("authorization",), kind)
    _held_by(keys, unsigned[shape.signer], shape.signer, kind)
    return {**_wire(unsigned, shape.counts), "authorization": _authorization(shape.fold(unsigned, chain_binding), keys)}


# ---------------------------------------------------------------------------
# A domain sale: the handsal, two hands over identical bytes
# ---------------------------------------------------------------------------

def _sale_terms(record: Any) -> dict:
    from .records import normalize_str_domain

    named = record
    if isinstance(record, Mapping) and record.get("domain") is not None:
        named = {**record, "domain": normalize_str_domain(record["domain"])}
    terms = _unsigned_of(named, _SALE_FIELDS, _SALE_COUNTS, _SALE_HANDS, "wnft-transfer")
    if terms["kind"] != "wnft-transfer":
        raise ValueError(f"a domain sale is kind 'wnft-transfer', not {terms['kind']!r}. Nothing was signed")
    if terms["seller"] == terms["buyer"]:
        raise ValueError(
            "a sale needs two parties: these terms name one address as both seller and buyer, which "
            "the chain refuses. Nothing was signed"
        )
    return terms


def wnft_transfer_payload(terms: Mapping[str, Any], chain_binding: str) -> str:
    """The bytes both parties sign, with neither signature in them."""
    return _spread(WNFT_TRANSFER_RECORD_DOMAIN)(_sale_terms(terms), chain_binding)


def sign_wnft_transfer_as_seller(terms: Mapping[str, Any], chain_binding: str, keys: Keypair) -> dict:
    """The seller's hand. The result is a half-signed OFFER and binds nobody until the buyer closes it.

    ``priceMinor`` is what the buyer pays the seller, and it is not the lock: the lock moves with
    the name and is read off the wNFT by the chain, never from this record.
    """
    unsigned = _sale_terms(terms)
    _assert_classical_keys(keys, "wnft-transfer")
    _held_by(keys, unsigned["seller"], "seller", "wnft-transfer")
    payload = _spread(WNFT_TRANSFER_RECORD_DOMAIN)(unsigned, chain_binding)
    return {**_wire(unsigned, _SALE_COUNTS), "sellerAuthorization": _authorization(payload, keys)}


def sign_wnft_transfer_as_buyer(offer: Mapping[str, Any], chain_binding: str, keys: Keypair) -> dict:
    """The buyer's hand, closing an offer the seller has already signed."""
    if not isinstance(offer, Mapping) or offer.get("sellerAuthorization") is None:
        raise ValueError(
            "a sale is closed in the order it happens: the seller signs first. This record carries no "
            "sellerAuthorization, so there is nothing to close. Nothing was signed"
        )
    unsigned = _sale_terms(offer)
    _assert_classical_keys(keys, "wnft-transfer")
    _held_by(keys, unsigned["buyer"], "buyer", "wnft-transfer")
    payload = _spread(WNFT_TRANSFER_RECORD_DOMAIN)(unsigned, chain_binding)
    _assert_seller_signed(offer["sellerAuthorization"], payload, unsigned["seller"])
    return {
        **_wire(unsigned, _SALE_COUNTS),
        "sellerAuthorization": offer["sellerAuthorization"],
        "buyerAuthorization": _authorization(payload, keys),
    }


def _assert_seller_signed(hand: Any, payload: str, seller: str) -> None:
    """The buyer commits to the offer the SELLER signed, so that hand is checked first.

    Over these exact terms on this chain, by a key that derives ``seller``. A buyer who signed a
    price edited after the seller's signature, or an offer from someone posing as the seller, would
    hand the node a sale it refuses - after the buyer had signed it.
    """
    public_key_hex = hand.get("publicKeyHex") if isinstance(hand, Mapping) else None
    signature_hex = hand.get("signatureHex") if isinstance(hand, Mapping) else None
    if not isinstance(public_key_hex, str) or not _PUBLIC_KEY_HEX.fullmatch(public_key_hex) \
            or not isinstance(signature_hex, str):
        raise ValueError(
            "this offer's sellerAuthorization needs a 32-byte lowercase-hex publicKeyHex and a "
            "signatureHex. Nothing was signed"
        )
    if not verify_message(payload, signature_hex, public_key_hex):
        raise ValueError(
            "the seller's signature on this offer does not verify over these terms on this chain: the "
            "terms changed after the seller signed, or it was signed for another chain. Nothing was signed"
        )
    signer = derive_address(public_key_hex)
    if signer != seller:
        raise ValueError(
            f"this offer names {seller} as the seller, but its sellerAuthorization key derives {signer}. "
            "Nothing was signed"
        )


def sign_wnft_transfer(
    terms: Mapping[str, Any], chain_binding: str, seller_keys: Keypair, buyer_keys: Keypair
) -> dict:
    """Both hands at once, for a caller that legitimately holds both keys."""
    offer = sign_wnft_transfer_as_seller(terms, chain_binding, seller_keys)
    return sign_wnft_transfer_as_buyer(offer, chain_binding, buyer_keys)


__all__ = (
    "DOMAIN_BURN_RECORD_DOMAIN",
    "DOMAIN_LAPSE_BURN_RECORD_DOMAIN",
    "DOMAIN_RELINQUISH_RECORD_DOMAIN",
    "ECHO_RECORD_DOMAIN",
    "FENRIR_BOND_DOMAIN",
    "FENRIR_UNBOND_DOMAIN",
    "FENRIR_WITHDRAW_DOMAIN",
    "SIGNED_RECORD_KINDS",
    "WNFT_TRANSFER_RECORD_DOMAIN",
    "record_kind_payload",
    "signing_address_of",
    "sign_record_kind",
    "sign_wnft_transfer",
    "sign_wnft_transfer_as_buyer",
    "sign_wnft_transfer_as_seller",
    "wnft_transfer_payload",
)
