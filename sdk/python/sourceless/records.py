# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""The records a client signs that are not a transfer.

**Why this module had to exist before the SDK was an SDK.** ``crypto.py`` could sign one thing: a
transfer. This chain spends only under a proved STR.domain - *sender has no proved STR.domain;
SourceLess requires one to spend* - and the SDK's own answer to that was to send the holder to a
CLI they do not have. A key can receive forever; its first spend is refused unless the claim and
the proof below have settled, or the account holds 1,000 STR available and no booked name, in
which case the block that carries the spend locks 1,000 STR and gives the account a name the chain
generates (Nafnfestr). ``Client.send`` refuses to sign that spend unless it is told a derived name
is wanted. This said *spend never* until 2026-11-23.

Five kinds are here, and between them they are the difference between reading the chain and using
it:

* **the claim** (:func:`sign_domain_claim`, posted to ``allocateDomain``) reserves a name. It
  costs nothing and locks nothing, and an allocated address may RECEIVE and no more;
* **the proof** (:func:`sign_domain_proof`, posted to ``submitRegistration``) locks 1,000 STR -
  5,000 for a business name - and mints the wNFT. Only once a block carries it does the account
  transact. The lock is not a fee: it stays the holder's, frozen, and comes back through Helgrind
  if the name is ever burned;
* **the rotation** (:func:`sign_key_rotation`) moves an account's whole standing - its name, its
  lock and every balance - to a new key, and retires the old address permanently;
* **the delegation** (:func:`sign_gefjon_record`) opens a bounded authority for somebody else to
  spend from your account, closes one, or exercises one;
* **the authorization** (:func:`sign_call_authorization`) authorises one contract call.

Six more live in :mod:`sourceless.record_kinds` and are re-exported from here: a domain burn, a
relinquish, a lapse burn, a domain sale, a WSTR wrap or unwrap, and a validator bond.

WHAT MAKES THIS DELICATE
------------------------
Every payload below is a **named field fold**: the chain lists the fields it signs rather than
spreading whatever the caller attached. That is what makes each one reproducible, and also what
makes getting one wrong silent. One extra key, one missing key, one chain integer written as a
JSON number, and the digest moves - the node then refuses a correctly-signed record and the
holder reads *invalid signature*, which blames their key for a bug in this file.

So nothing here is written from the prose. Every payload is pinned byte for byte against
``spec/conformance-vectors.json`` in ``tests/test_records.py``, and three traps are pinned
deliberately because each was a real mistake available to make:

* ``domainClass`` is **not** in the proof payload. The class rides on the record and the chain
  derives the required LOCK from it; a port that helpfully folded the class in produces a digest
  no node computes.
* The Gemini fields are **absent when absent**. A classical claim folds exactly five keys and a
  classical proof exactly seven; a port that emitted ``pqSuite: None`` unconditionally would move
  the digest of every claim ever signed.
* A contract argument is counted in **UTF-16 code units**. See :func:`encode_ares_value`.
"""

from __future__ import annotations

import re
import time
from typing import Any, Iterable, Mapping, Sequence

from .crypto import Big, Keypair, canonical_stringify, chain_count, sha256_hex, sign_message

# ---------------------------------------------------------------------------
# STR.domain
# ---------------------------------------------------------------------------

STR_DOMAIN_PREFIX = "STR."
MAX_IDENTIFIER_LENGTH = 64
STR_DECIMALS = 13
DOMAIN_LOCK_MINOR = 1_000 * 10 ** STR_DECIMALS
BUSINESS_DOMAIN_LOCK_MINOR = 5_000 * 10 ** STR_DECIMALS

DOMAIN_CLAIM_DOMAIN = "str-domain-claim-v1"
DOMAIN_PROOF_DOMAIN = "str-domain-proof-v1"

# JavaScript's `\s`, written out, plus the zero-width and byte-order marks.
#
# Named rather than left to `str.strip()`, for the reason `crypto.normalize_mnemonic` names the
# same set: the two languages do not agree about what whitespace is. `String.prototype.trim()`
# strips U+FEFF and Python's `strip()` does not, so `normalizeStrDomain` accepted a name pasted
# out of a document that this port would have refused; Python strips U+001C-U+001F and U+0085
# where JavaScript's `\s` does not, so this port would have ACCEPTED a name the chain refuses -
# and a name accepted here and refused there is a claim that fails after the holder has been told
# it was made.
#
# Taking the union in one direction only would move the boundary. The set below is exactly
# JavaScript's, so one input has one answer.
_JS_WHITESPACE = (
    "\t\n\v\f\r             "
    "     　﻿"
)
_IDENTIFIER_SHAPE = re.compile(r"^[a-zA-Z0-9\-_.]+$")


def _utf16_length(text: str) -> int:
    """The length JavaScript would report: UTF-16 code units, not code points.

    One astral character - an emoji, which is an ordinary thing for a person to type into a name
    field - is two code units in JavaScript and one character in Python. Both implementations
    refuse such a name, but they would refuse it with different messages and at different
    thresholds, and a bound that means two different things in two languages is not a bound.
    """
    return len(text.encode("utf-16-be", "surrogatepass")) // 2


def normalize_str_domain(name: str) -> str:
    """``normalizeStrDomain`` from ``src/identity/str-domain.ts``, character for character.

    Case-folded with :meth:`str.lower` on an identifier already restricted to ASCII, which is
    what makes the fold locale-independent rather than merely usually-correct: a locale-aware
    lower-case maps ``I`` to a dotless ``i`` under a Turkish locale, so a wallet in Istanbul would
    claim a DIFFERENT name than the same text claimed anywhere else.
    """
    trimmed = (name or "").strip(_JS_WHITESPACE)
    if not trimmed:
        raise ValueError("STR domain is required")
    if any(character in _JS_WHITESPACE for character in trimmed):
        raise ValueError(f"STR domain may not contain spaces: {name}")
    lowered = trimmed.lower()
    if lowered.endswith(".str") and not lowered.startswith("str."):
        raise ValueError(
            f"'{trimmed}' uses the deprecated <name>.str format; use "
            f"STR.{trimmed[: -len('.str')]}"
        )
    if not lowered.startswith("str."):
        raise ValueError(f"STR domain must start with 'STR.': {name}")
    identifier = trimmed[len(STR_DOMAIN_PREFIX):]
    if not identifier:
        raise ValueError("STR domain needs an identifier after the prefix")
    if _utf16_length(identifier) > MAX_IDENTIFIER_LENGTH:
        raise ValueError(f"STR domain identifier exceeds {MAX_IDENTIFIER_LENGTH} characters")
    if not _IDENTIFIER_SHAPE.match(identifier):
        raise ValueError(f"STR domain identifier has invalid characters: {identifier}")
    return f"{STR_DOMAIN_PREFIX}{identifier.lower()}"


def is_valid_str_domain(name: str) -> bool:
    try:
        normalize_str_domain(name)
        return True
    except (ValueError, TypeError, AttributeError):
        return False


def wnft_id_for_domain(domain: str) -> str:
    """One wNFT per domain, forever, at an id both sides derive rather than exchange."""
    return sha256_hex(f"wnft:str-domain:v1:{normalize_str_domain(domain)}".encode("utf-8"))


def required_lock_minor(domain_class: str = "personal") -> int:
    """What a class costs to hold. The chain derives this and never reads it off a record.

    Which is why a proof that names a lock the class does not require is refused: the amount in
    the payload is checked against this, not trusted from it.
    """
    if domain_class not in ("personal", "business"):
        raise ValueError(
            f"a domain class is 'personal' or 'business'; received {domain_class!r}. There is no "
            "third class, and an unrecognised one is refused rather than treated as personal."
        )
    return BUSINESS_DOMAIN_LOCK_MINOR if domain_class == "business" else DOMAIN_LOCK_MINOR


def _assert_classical(source: Any, what: str) -> None:
    """Refuses to sign for a Gemini identity by name, rather than signing half of one.

    Given the KEYPAIR as well as the record, because that is where a caller's post-quantum
    material actually arrives: a Gemini keypair carries ``pqPublicKeyHex`` and its address commits
    to both keys - so a claim built from one here would name a ``walletAddress`` that the classical
    public key does not derive, and the chain would refuse it while pointing at the key rather than
    at the missing lattice half.

    This SDK has no ML-DSA-65, so it cannot produce the post-quantum half of a composite
    signature. Dropping the fields silently would yield a digest no node computes and a refusal
    that names the SIGNATURE - the worst error a client can cause, because it blames the key.
    """
    fields = ("pqSuite", "pqPublicKeyHex", "pqSignatureHex")
    if isinstance(source, Mapping):
        present = any(source.get(field) is not None for field in fields)
    else:
        present = any(getattr(source, field, None) is not None for field in fields)
    if present:
        raise ValueError(
            f"this SDK cannot sign a Gemini (ed25519+ml-dsa-65) {what}: it has no ML-DSA-65. The "
            "classical half of the payload is produced correctly here, so a Gemini record can be "
            "VERIFIED against it, but the lattice half has to be signed by a runtime that has one."
        )


def _pq_tail(record: Mapping[str, Any]) -> dict:
    """The Gemini pair, present only when the record declares post-quantum material at all.

    **Presence, not validity**, exactly as the chain does it: a malformed declaration must still
    produce stable bytes so the verifier refuses it by name rather than by "signature does not
    verify", which would blame the wrong thing.

    Unpinned by the conformance vectors, which carry classical records only. It is implemented
    because leaving the branch out would make a Gemini record's classical half unverifiable here,
    and it is named as unpinned because saying it is checked would not be true.
    """
    declares = record.get("pqSuite") is not None or record.get("pqPublicKeyHex") is not None
    if not declares:
        return {}
    return {"pqSuite": record.get("pqSuite"), "pqPublicKeyHex": record.get("pqPublicKeyHex")}


def domain_claim_payload(claim: Mapping[str, Any]) -> str:
    """``domainClaimPayload``. Five keys for a classical claim, and the count is load-bearing."""
    return canonical_stringify(
        {
            "domain": DOMAIN_CLAIM_DOMAIN,
            "strDomain": claim["domain"],
            "walletAddress": claim["walletAddress"],
            "publicKeyHex": claim["publicKeyHex"],
            "allocatedAtMs": claim["allocatedAtMs"],
            **_pq_tail(claim),
        }
    )


def sign_domain_claim(
    domain: str, keys: Keypair, *, allocated_at_ms: int | None = None
) -> dict:
    """The signed claim to a name, ready for ``allocateDomain``.

    It allocates to the signer and there is no argument for anything else. A claim used to be a
    bare (domain, address) pair, which let a stranger reserve every desirable name for free AND
    allocate names pointing at somebody else's wallet; the signature is what makes *you can only
    ever allocate to yourself* true rather than merely intended.
    """
    unsigned = {
        "domain": normalize_str_domain(domain),
        "walletAddress": keys.address,
        "allocatedAtMs": int(allocated_at_ms if allocated_at_ms is not None else time.time() * 1000),
        "publicKeyHex": keys.public_key_hex,
    }
    _assert_classical(keys, "domain claim")
    _assert_classical(unsigned, "domain claim")
    return {**unsigned, "signatureHex": sign_message(domain_claim_payload(unsigned), keys.private_key_hex)}


def domain_proof_payload(proof: Mapping[str, Any]) -> str:
    """``domainProofPayload``, and ``domainClass`` is deliberately NOT in it.

    The class rides on the record; the AMOUNT is what the payload commits to, because the chain
    derives the amount from the class and refuses a proof whose lock does not meet it.
    """
    return canonical_stringify(
        {
            "domain": DOMAIN_PROOF_DOMAIN,
            "strDomain": proof["domain"],
            "walletAddress": proof["walletAddress"],
            "publicKeyHex": proof["publicKeyHex"],
            "wnftId": proof["wnftId"],
            "lockedMinor": Big(proof["lockedMinor"]),
            "provedAtMs": proof["provedAtMs"],
            **_pq_tail(proof),
        }
    )


def sign_domain_proof(
    domain: str,
    keys: Keypair,
    *,
    domain_class: str = "personal",
    proved_at_ms: int | None = None,
) -> dict:
    """The signed proof that locks the STR and mints the wNFT, ready for ``submitRegistration``.

    ``lockedMinor`` leaves as a DECIMAL STRING, like every chain integer on this wire, and the
    node promotes it back. A JSON number here would be 10^16 through a double: exact today, and
    one governance vote away from not being.
    """
    normalized = normalize_str_domain(domain)
    unsigned = {
        "domain": normalized,
        "walletAddress": keys.address,
        "publicKeyHex": keys.public_key_hex,
        "wnftId": wnft_id_for_domain(normalized),
        "lockedMinor": required_lock_minor(domain_class),
        "provedAtMs": int(proved_at_ms if proved_at_ms is not None else time.time() * 1000),
    }
    if domain_class == "business":
        unsigned["domainClass"] = domain_class
    _assert_classical(keys, "domain proof")
    _assert_classical(unsigned, "domain proof")
    signature = sign_message(domain_proof_payload(unsigned), keys.private_key_hex)
    return {**unsigned, "lockedMinor": str(unsigned["lockedMinor"]), "signatureHex": signature}


# ---------------------------------------------------------------------------
# Hamskipti: the account key rotation
# ---------------------------------------------------------------------------

KEY_ROTATION_RECORD_DOMAIN = "str-key-rotation-v1"


def key_rotation_payload(terms: Mapping[str, Any], chain_binding: str) -> str:
    """The bytes BOTH hands sign, with neither signature in them.

    Bound to the chain, so a rotation signed for a testnet does not carry to mainnet; bound to the
    nonce, so it cannot be replayed and CAN be withdrawn by spending that nonce on anything else;
    bound to ``rotationIndex``, so a rotation signed for one position in the lineage cannot settle
    at another.

    ``rotationIndex`` stays a JSON number and ``nonce`` becomes a decimal string. That asymmetry
    is the chain's and is not a detail: promoting the index would make the record re-encode
    differently from the bytes both keys signed, and the node would then refuse a rotation both
    holders authorised correctly.
    """
    folded = {key: value for key, value in terms.items() if key not in ("fromAuthorization", "toAuthorization")}
    folded["nonce"] = Big(folded["nonce"])
    return canonical_stringify({"domain": KEY_ROTATION_RECORD_DOMAIN, "chainBinding": chain_binding, **folded})


def key_rotation_terms(
    from_address: str, to_address: str, rotation_index: int, nonce: int
) -> dict:
    """The four terms of a rotation, each a fact the chain checks against its own state.

    The nonce is a whole number or a refusal: ``int(nonce)`` turned 1.9 into 1 here until
    2026-12-01, the truncation :class:`Big` exists to refuse, on the record that retires an address.
    """
    if not isinstance(rotation_index, int) or isinstance(rotation_index, bool) or rotation_index < 0:
        raise ValueError("rotationIndex is a count of earlier rotations and cannot be negative")
    if nonce is None:
        raise ValueError("a rotation's nonce is the old address's next nonce, and none was given")
    return {
        "kind": "key-rotation",
        "from": from_address,
        "to": to_address,
        "rotationIndex": rotation_index,
        "nonce": int(chain_count(nonce, "nonce")),
    }


def _held_by(keys: Keypair, address: Any, hand: str, field: str) -> None:
    """Refuses a rotation hand whose KEY does not derive the address the terms name."""
    derived = _record_kinds.signing_address_of(keys)  # the address claimed on `keys` is not trusted
    if derived != address:
        raise ValueError(
            f"the {hand} hand of a rotation is signed by its {field} address, which these terms name "
            f"as {address}; the key offered derives {derived}. Nothing was signed."
        )


def sign_key_rotation_as_holder(terms: Mapping[str, Any], chain_binding: str, keys: Keypair) -> dict:
    """The old key's hand. The result is deliberately NOT a submittable record.

    It is a half-signed OFFER, and it binds nobody: the far side is not proved to exist yet. A
    caller cannot submit one by forgetting a step, because ``submit_key_rotation`` asks for both
    authorizations.

    The key must be the one ``terms['from']`` names, or nothing is signed: a rotation is
    irreversible, and one signed by another key is a refusal the chain gives a block later.
    """
    _held_by(keys, terms.get("from"), "retiring", "from")
    payload = key_rotation_payload(terms, chain_binding)
    return {
        **{key: value for key, value in terms.items()},
        "fromAuthorization": {
            "publicKeyHex": keys.public_key_hex,
            "signatureHex": sign_message(payload, keys.private_key_hex),
        },
    }


def sign_key_rotation_as_successor(offer: Mapping[str, Any], chain_binding: str, keys: Keypair) -> dict:
    """The new key's hand, closing a rotation the old key already authorised.

    The new key signs the same payload, which excludes both authorizations, so neither hand is
    inside what the other signed - which is what makes a swapped pair fail on the address binding
    rather than on a label a forger could edit.
    """
    if "fromAuthorization" not in offer:
        raise ValueError(
            "a rotation is closed in the order it happens: the retiring key signs first. This "
            "record carries no fromAuthorization, so there is nothing to close."
        )
    _held_by(keys, offer.get("to"), "successor", "to")
    terms = {key: value for key, value in offer.items() if key != "fromAuthorization"}
    payload = key_rotation_payload(terms, chain_binding)
    record = {**terms, "fromAuthorization": dict(offer["fromAuthorization"])}
    record["toAuthorization"] = {
        "publicKeyHex": keys.public_key_hex,
        "signatureHex": sign_message(payload, keys.private_key_hex),
    }
    record["nonce"] = str(Big(record["nonce"]))
    return record


def sign_key_rotation(
    terms: Mapping[str, Any], chain_binding: str, old_keys: Keypair, new_keys: Keypair
) -> dict:
    """Both hands at once, which is the ordinary case: one holder, two of their own keys.

    **This retires ``terms['from']`` permanently and chain-wide.** After it applies nothing may be
    credited to that address, it holds no domain, and it may never claim one. The destination must
    be virgin - no balance on any ledger, no nonce, no allocation, no proved domain - because a
    rotation is not a merge and neither "whose domain survives" nor "whose nonce continues" has an
    answer the holder could have meant.
    """
    offer = sign_key_rotation_as_holder(terms, chain_binding, old_keys)
    return sign_key_rotation_as_successor(offer, chain_binding, new_keys)


# ---------------------------------------------------------------------------
# Gefjon: bounded spending delegation
# ---------------------------------------------------------------------------

GEFJON_GRANT_DOMAIN = "str-gefjon-grant-v1"
GEFJON_REVOKE_DOMAIN = "str-gefjon-revoke-v1"
GEFJON_SPEND_DOMAIN = "str-gefjon-spend-v1"


def gefjon_grant_payload(record: Mapping[str, Any], chain_binding: str) -> str:
    """A master opening a bounded authority for one address on ONE ledger.

    Never a set: a delegation over "everything" is the shared key it replaces. ``windowBlocks``
    stays a JSON number for ``rotationIndex``'s reason.
    """
    return canonical_stringify(
        {
            "domain": GEFJON_GRANT_DOMAIN,
            "chainBinding": chain_binding,
            "master": record["master"],
            "delegate": record["delegate"],
            "token": record["token"],
            "capMinor": Big(record["capMinor"]),
            "windowBlocks": record["windowBlocks"],
            "expiresAtHeight": Big(record["expiresAtHeight"]),
            "nonce": Big(record["nonce"]),
        }
    )


def gefjon_revoke_payload(record: Mapping[str, Any], chain_binding: str) -> str:
    """A master closing an authority it opened. Immediate, and it does not reach what was spent."""
    return canonical_stringify(
        {
            "domain": GEFJON_REVOKE_DOMAIN,
            "chainBinding": chain_binding,
            "master": record["master"],
            "delegate": record["delegate"],
            "token": record["token"],
            "nonce": Big(record["nonce"]),
        }
    )


def gefjon_spend_payload(record: Mapping[str, Any], chain_binding: str) -> str:
    """A delegate moving value out of the master's account, within the authority it holds.

    ``nonce`` is the **delegate's** chain-wide nonce and never the master's. The replay boundary
    belongs to whoever signs: if a spend consumed the master's nonce, one delegate spending would
    invalidate whatever every other delegate had already signed, and an organisation with fifty
    delegated signers - the exact case this record exists for - would have a lock convoy at the
    till.
    """
    return canonical_stringify(
        {
            "domain": GEFJON_SPEND_DOMAIN,
            "chainBinding": chain_binding,
            "master": record["master"],
            "delegate": record["delegate"],
            "to": record["to"],
            "token": record["token"],
            "amountMinor": Big(record["amountMinor"]),
            "nonce": Big(record["nonce"]),
        }
    )


_GEFJON_PAYLOADS = {
    "gefjon-grant": gefjon_grant_payload,
    "gefjon-revoke": gefjon_revoke_payload,
    "gefjon-spend": gefjon_spend_payload,
}

#: Which chain integers each Gefjon shape carries. Three shapes share one record kind and none
#: carries all four, exactly as ``src/gungnir/records.ts`` names the union rather than keeping
#: three tables in step with one signature check.
_GEFJON_BIGINTS = {
    "gefjon-grant": ("capMinor", "expiresAtHeight", "nonce"),
    "gefjon-revoke": ("nonce",),
    "gefjon-spend": ("amountMinor", "nonce"),
}


def gefjon_signer_of(record: Mapping[str, Any]) -> str:
    """Who must have signed: the master opens and closes, the DELEGATE spends."""
    return record["delegate"] if record.get("kind") == "gefjon-spend" else record["master"]


def gefjon_payload(record: Mapping[str, Any], chain_binding: str) -> str:
    kind = record.get("kind")
    builder = _GEFJON_PAYLOADS.get(str(kind))
    if builder is None:
        raise ValueError(
            f"a delegation record is one of {', '.join(sorted(_GEFJON_PAYLOADS))}; received "
            f"{kind!r}. The three sign different bytes, so there is no generic one."
        )
    return builder(record, chain_binding)


def sign_gefjon_record(record: Mapping[str, Any], chain_binding: str, keys: Keypair) -> dict:
    """Signs a grant, a revocation or a spend, and refuses to sign it with the wrong key.

    The refusal is the point. A grant signed by the delegate and a spend signed by the master both
    verify as Ed25519 and both are refused by the chain for a reason a client cannot read off the
    signature; checking it here costs one comparison and turns a rejected block record into an
    error at the call site, with the two addresses named.
    """
    expected = gefjon_signer_of(record)
    if expected != keys.address:
        who = "the delegate" if record.get("kind") == "gefjon-spend" else "the master"
        raise ValueError(
            f"a {record.get('kind')} is signed by {who}, which this record names as {expected}; "
            f"the key offered derives {keys.address}. Nothing was signed."
        )
    payload = gefjon_payload(record, chain_binding)
    out = {key: value for key, value in record.items() if key != "authorization"}
    for field in _GEFJON_BIGINTS[str(record["kind"])]:
        # Counts, all of them: a negative cap, height, amount or nonce is refused before signing,
        # as the JavaScript builder refuses it.
        out[field] = str(chain_count(record[field], field))
    out["authorization"] = {
        "publicKeyHex": keys.public_key_hex,
        "signatureHex": sign_message(payload, keys.private_key_hex),
    }
    return out


# ---------------------------------------------------------------------------
# Contracts
# ---------------------------------------------------------------------------

ARES_CALL_AUTH_DOMAIN = "ares-call-authorization:v1"
ARES_DEPLOY_AUTH_DOMAIN = "ares-deploy-authorization:v1"

#: A binding no chain accepts, so a caller who forgets to bind gets a refusal rather than an
#: authorization that verifies on every chain at once. The chain's own default, by the same name.
UNBOUND_CHAIN = "sourceless:unbound-chain"


def encode_ares_value(value: Any) -> str:
    """``encodeAresValue`` from ``src/core/contract-state.ts``, including the hex branch.

    Type-tagged, so the integer 1, the string ``"1"`` and ``True`` are three different values
    rather than three spellings of one. Length-prefixed, so ``s:1:a`` and ``s:2:ab`` cannot be
    confused by concatenation.

    **The lengths are UTF-16 code units, and that is the one thing a port gets wrong.** The
    original counts ``String.prototype.length`` and hashes its output as UTF-8, and Node's encoder
    maps every unpaired surrogate to U+FFFD - which made a contract storing ``"\\ud800"`` and one
    storing ``"\\ufffd"`` produce the identical slot commitment. The hex branch exists to close
    that, and it counts code units because JavaScript does. Python counts code POINTS, so
    ``len("key \U0001f511")`` is 5 here and 6 there: one emoji is a surrogate PAIR. Doing the
    obvious thing produces an authorization digest no node computes, for exactly the arguments a
    person is most likely to paste.

    ``bool`` is tested before ``int`` because in Python ``True`` IS an ``int``, and an untested
    order would encode ``True`` as ``i:1`` - a different value under a tag the chain reads as an
    integer.
    """
    if isinstance(value, bool):
        return f"b:{'1' if value else '0'}"
    if isinstance(value, int):
        return f"i:{int(value)}"
    if isinstance(value, float):
        raise ValueError(
            f"refusing to encode a float as a contract integer: {value}. An Ares integer is exact "
            "and a float would sign a silently rounded argument."
        )
    if not isinstance(value, str):
        raise ValueError(
            f"a contract argument is an integer, a boolean or a string; received "
            f"{type(value).__name__}"
        )
    if all(0x20 <= ord(character) <= 0x7e for character in value):
        return f"s:{len(value)}:{value}"
    units = value.encode("utf-16-be", "surrogatepass")
    return f"u:{len(units) // 2}:{units.hex()}"


def ares_args_to_wire(args: Sequence[Any]) -> list:
    """The argument list as the JSON-RPC door reads it, which is NOT how it is signed.

    Two encodings for one list, and both are right. :func:`encode_ares_value` produces the bytes
    inside the signature; this produces the JSON the node parses. They differ because JSON has no
    integer type that can carry a contract integer and no way to distinguish the string ``"5"``
    from the number five, and the door resolves that by rule rather than by guess:

    * a **boolean** is a JSON boolean;
    * a **contract integer** is a decimal STRING - ``"5"``, never ``5``. The door refuses a JSON
      number outright and says why: *a contract integer is a bigint and a JSON number past 2^53 is
      already wrong here*;
    * **text** is ``{"string": "..."}``, so that a string of digits is never read as a number by
      accident. ``"5"`` means five and ``{"string": "5"}`` means the two characters.

    A client that sent text bare would have every all-digit argument silently become an integer,
    and a contract taking a postcode or an account number would receive a different value than the
    caller typed - under a signature that covers the value they meant.
    """
    out: list = []
    for index, value in enumerate(args):
        if isinstance(value, bool):
            out.append(value)
        elif isinstance(value, int):
            out.append(str(int(value)))
        elif isinstance(value, str):
            out.append({"string": value})
        else:
            raise ValueError(
                f"args[{index}] is a {type(value).__name__}: a contract argument is an integer, a "
                "boolean or a string, and nothing else has an Ares type to become."
            )
    return out


def call_authorization_payload(
    *,
    contract_address: str,
    function_name: str,
    args: Sequence[Any],
    caller: str,
    nonce: int,
    chain: str,
) -> str:
    """The exact bytes a caller signs to authorise ONE call.

    ``chain`` is the binding that stops an authorization crossing chains, and leaving it out is
    not a smaller mistake than getting it wrong: a contract's address derives from its name,
    bytecode, deployer and salt, so the same deployment sits at the same address on mainnet, on a
    testnet and on a fork. Without the binding an authorization captured on one executes on
    another wherever the caller's nonce lines up.
    """
    return canonical_stringify(
        {
            "domain": ARES_CALL_AUTH_DOMAIN,
            "chain": chain,
            "contractAddress": contract_address,
            "functionName": function_name,
            "args": [encode_ares_value(item) for item in args],
            "caller": caller,
            "nonce": str(Big(nonce)),
        }
    )


def sign_call_authorization(
    keys: Keypair,
    *,
    contract_address: str,
    function_name: str,
    nonce: int,
    chain: str,
    args: Sequence[Any] = (),
) -> dict:
    """Signs one contract call. ``nonce`` leaves as a decimal string and the node promotes it.

    That promotion is not cosmetic: every contract deploy and call submitted over JSON-RPC was
    refused on every realm until the node learned to promote this field, because
    ``'0' !== 0n``, and the refusal it produced read *nonce 0 is not the expected 0* - which is
    why nobody read it as a type error. Read the nonce from ``contractNonce``, never from
    ``nonce``: they are two different counters.
    """
    payload = call_authorization_payload(
        contract_address=contract_address,
        function_name=function_name,
        args=args,
        caller=keys.address,
        nonce=nonce,
        chain=chain,
    )
    return {
        "callerAddress": keys.address,
        "publicKeyHex": keys.public_key_hex,
        "nonce": str(Big(nonce)),
        "signatureHex": sign_message(payload, keys.private_key_hex),
    }


def deploy_authorization_payload(
    *,
    name: str,
    bytecode_hex: str,
    deployer: str,
    salt: str,
    nonce: int,
    chain: str,
) -> str:
    """The exact bytes a deployer signs: over COMPILED BYTECODE, not over the source text.

    Which is why this SDK can build the payload and cannot build the input. There is no AresLang
    compiler in Python, so the bytecode has to come from somewhere the caller trusts - and a
    client that asked a node to compile for it would be signing over bytes it never saw, which is
    the one thing a deploy authorization exists to prevent. See ``sdk/README.md``.
    """
    return canonical_stringify(
        {
            "domain": ARES_DEPLOY_AUTH_DOMAIN,
            "chain": chain,
            "name": name,
            "bytecodeHex": bytecode_hex,
            "deployer": deployer,
            "salt": salt,
            "nonce": str(Big(nonce)),
        }
    )


def sign_deploy_authorization(
    keys: Keypair,
    *,
    name: str,
    bytecode_hex: str,
    nonce: int,
    chain: str,
    salt: str = "",
) -> dict:
    """Signs one deployment, over bytecode the CALLER compiled. Never over source.

    ``bytecode_hex`` must be the container this chain's compiler produces for the source being
    deployed - ``spec/conformance-vectors.json`` publishes three of them byte for byte, and
    ``strblk wallet deploy <file> --dry-run --json`` compiles any source locally and prints it as
    ``bytecodeHex``, opening no key. A node refuses an unsigned deploy at the door and returns no
    bytecode, so there is no way to deploy without these bytes, and no way to claim to have
    authorised bytes this caller has not seen.
    """
    if not re.fullmatch(r"(?:[0-9a-f]{2})+", bytecode_hex or ""):
        raise ValueError(
            "bytecodeHex is the compiled container in lowercase hex. Refusing to sign over "
            "something that is not bytecode: a deploy authorization is a statement about the "
            "exact bytes that will run."
        )
    payload = deploy_authorization_payload(
        name=name,
        bytecode_hex=bytecode_hex,
        deployer=keys.address,
        salt=salt,
        nonce=nonce,
        chain=chain,
    )
    return {
        "callerAddress": keys.address,
        "publicKeyHex": keys.public_key_hex,
        "nonce": str(Big(nonce)),
        "signatureHex": sign_message(payload, keys.private_key_hex),
    }


# A burn, a relinquish, a lapse burn, a domain sale, a wrap and a validator bond. Kept in their own
# module for size and re-exported here, so ``records`` stays the one place a caller looks. Imported
# last because ``record_kinds`` reads ``normalize_str_domain`` from this module when it signs.
from . import record_kinds as _record_kinds  # noqa: E402
from .record_kinds import *  # noqa: E402,F401,F403

__all__: Iterable[str] = tuple(_record_kinds.__all__) + (
    "ARES_CALL_AUTH_DOMAIN",
    "ARES_DEPLOY_AUTH_DOMAIN",
    "BUSINESS_DOMAIN_LOCK_MINOR",
    "DOMAIN_CLAIM_DOMAIN",
    "DOMAIN_LOCK_MINOR",
    "DOMAIN_PROOF_DOMAIN",
    "GEFJON_GRANT_DOMAIN",
    "GEFJON_REVOKE_DOMAIN",
    "GEFJON_SPEND_DOMAIN",
    "KEY_ROTATION_RECORD_DOMAIN",
    "MAX_IDENTIFIER_LENGTH",
    "STR_DECIMALS",
    "STR_DOMAIN_PREFIX",
    "UNBOUND_CHAIN",
    "ares_args_to_wire",
    "call_authorization_payload",
    "deploy_authorization_payload",
    "domain_claim_payload",
    "domain_proof_payload",
    "encode_ares_value",
    "gefjon_grant_payload",
    "gefjon_payload",
    "gefjon_revoke_payload",
    "gefjon_signer_of",
    "gefjon_spend_payload",
    "is_valid_str_domain",
    "key_rotation_payload",
    "key_rotation_terms",
    "normalize_str_domain",
    "required_lock_minor",
    "sign_call_authorization",
    "sign_deploy_authorization",
    "sign_domain_claim",
    "sign_domain_proof",
    "sign_gefjon_record",
    "sign_key_rotation",
    "sign_key_rotation_as_holder",
    "sign_key_rotation_as_successor",
    "wnft_id_for_domain",
)
