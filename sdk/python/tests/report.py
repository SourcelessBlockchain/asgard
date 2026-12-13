# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""Every conformance vector, one line each, pass or fail - and the value this SDK produced.

The test suite next door asserts the same facts, but it reports a count of test METHODS: one
failing assertion inside a loop over three vectors hides the other two and names neither. This
walks the vector file itself, so the number it prints is a number of vectors, and a failure names
the vector, the expectation and what this SDK produced instead.

It exists for a second reason: ``--json`` emits every produced value keyed by a vector id that
``sdk/js/test/report.mjs`` emits under the SAME ids, so the two clients can be compared to each
other rather than only to the file. Two clients that each match the vectors agree; two clients
that agree with each other may still both be wrong; this repository needs both checks, and
``node sdk/conformance-report.mjs`` runs them together.

Run: ``python sdk/python/tests/report.py`` or ``python sdk/python/tests/report.py --json``.
"""

from __future__ import annotations

import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from sourceless import crypto, records  # noqa: E402
from sourceless.wordlist import WORDLIST  # noqa: E402
from tests.vectors import VECTORS, decode  # noqa: E402
from sourceless import hostless  # noqa: E402
from tests.hostless_fixtures import plaintext_of, resealed, sha256  # noqa: E402

RESULTS: list[dict] = []


def check(vector_id: str, expected, produce) -> None:
    """One measured value: what was asked for, what the vector says, what this SDK produced."""
    error = None
    value = None
    try:
        value = str(produce())
    except Exception as exc:  # noqa: BLE001 - a refusal is a result, not a crash
        error = f"{type(exc).__name__}: {exc}"
    RESULTS.append(
        {
            "id": vector_id,
            "expected": None if expected is None else str(expected),
            "actual": value,
            "ok": error is None and (expected is None or value == str(expected)),
            "error": error,
        }
    )


def observe(vector_id: str, produce) -> None:
    """A value with no vector behind it: recorded for the cross-language comparison only."""
    check(vector_id, None, produce)


def _lower(value: bool) -> str:
    """JavaScript prints its booleans lowercase and these ids are compared across both."""
    return "true" if value else "false"


def _frame_or_none(chunk: dict, key_hex: str):
    try:
        return hostless.open_chunk(chunk, key_hex)
    except ValueError:
        return None


def _hostless_rows() -> None:
    """``hostlessRead``: reading a public free space, every value from the vectors' own inputs."""
    h = VECTORS["hostlessRead"]
    for i, v in enumerate(h["publicKeys"]):
        check(f"hostlessRead.publicKeys[{i}].keyHex", v["keyHex"], lambda v=v: hostless.public_space_key(v["spaceId"]))
    for i, v in enumerate(h["contents"]):
        at = f"hostlessRead.contents[{i}]"
        manifest = v["manifest"]
        chunks = resealed(v)
        digests = [hostless.chunk_digest(chunk) for chunk in chunks]
        for j, chunk in enumerate(chunks):
            pinned = v["chunks"][j]
            check(f"{at}.chunks[{j}].authTagHex", pinned["authTagHex"], lambda chunk=chunk: chunk["authTagHex"])
            check(f"{at}.chunks[{j}].digestHex", pinned["digestHex"], lambda j=j: digests[j])
            check(f"{at}.chunks[{j}].proof", ",".join(pinned["proof"]),
                  lambda j=j: ",".join(hostless.proof_for(manifest["chunkDigestsHex"], j)))
            check(f"{at}.chunks[{j}].verifies", "true", lambda j=j, chunk=chunk, pinned=pinned: _lower(
                hostless.verify_chunk_against_root(chunk, pinned["proof"], j, manifest["rootHex"], manifest)["accepted"]))
        frames = [_frame_or_none(chunk, v["publicSpaceKeyHex"]) for chunk in chunks]
        check(f"{at}.publicSpaceKeyHex", v["publicSpaceKeyHex"], lambda v=v: hostless.public_space_key(v["spaceId"]))
        check(f"{at}.rootHex", manifest["rootHex"], lambda: hostless.merkle_root_of(digests, manifest))
        check(f"{at}.verifyManifest", "true", lambda: _lower(hostless.verify_manifest(manifest, manifest["rootHex"])["accepted"]))
        check(f"{at}.plaintextSha256", v["plaintextSha256"], lambda: sha256(hostless.reassemble(frames, manifest)))
        check(f"{at}.plaintextBytes", v["plaintextBytes"], lambda v=v: len(plaintext_of(v)))
        if v["site"] is not None:
            check(f"{at}.site", crypto.canonical_stringify(v["site"]["entries"]), lambda: crypto.canonical_stringify(
                [dict(row) for row in hostless.unpack_corona(hostless.reassemble(frames, manifest)).entries]))
    for i, v in enumerate(h["merkle"]):
        check(f"hostlessRead.merkle[{i}].rootHex", v["rootHex"], lambda v=v: hostless.merkle_root_of(v["digests"], v))
        for j, proof in enumerate(v["proofs"]):
            check(f"hostlessRead.merkle[{i}].proofs[{j}]", ",".join(proof), lambda v=v, j=j: ",".join(hostless.proof_for(v["digests"], j)))
    for i, v in enumerate(h["refusedManifests"]):
        check(f"hostlessRead.refusedManifests[{i}].accepted", "false",
              lambda v=v: _lower(hostless.verify_manifest(v["manifest"], v["anchoredRootHex"])["accepted"]))


def run() -> list[dict]:
    # --- addresses ---------------------------------------------------------
    for i, v in enumerate(VECTORS["addresses"]):
        check(f"addresses[{i}].publicKeyHex", v["publicKeyHex"],
              lambda v=v: crypto.public_key_hex_from_private(v["privateKeyHex"]))
        check(f"addresses[{i}].address", v["address"],
              lambda v=v: crypto.derive_address(v["publicKeyHex"]))
        check(f"addresses[{i}].isValidAddress", "true",
              lambda v=v: _lower(crypto.is_valid_address(v["address"])))
        broken = v["address"][:-1] + ("1" if v["address"][-1] == "0" else "0")
        check(f"addresses[{i}].rejectsBrokenChecksum", "false",
              lambda broken=broken: _lower(crypto.is_valid_address(broken)))

    # --- seed derivation ---------------------------------------------------
    for i, v in enumerate(VECTORS["seedDerived"]):
        check(f"seedDerived[{i}].privateKeyHex", v["privateKeyHex"],
              lambda v=v: crypto.derive_keypair_from_seed(v["seed"]).private_key_hex)
        check(f"seedDerived[{i}].publicKeyHex", v["publicKeyHex"],
              lambda v=v: crypto.derive_keypair_from_seed(v["seed"]).public_key_hex)
        check(f"seedDerived[{i}].address", v["address"],
              lambda v=v: crypto.derive_keypair_from_seed(v["seed"]).address)

    # --- BIP-39 and the Ariadne derivation ---------------------------------
    for i, v in enumerate(VECTORS["mnemonics"]):
        check(f"mnemonics[{i}].entropyHex", v["entropyHex"],
              lambda v=v: crypto.mnemonic_to_entropy(v["mnemonic"]).hex())
        check(f"mnemonics[{i}].mnemonic", v["mnemonic"],
              lambda v=v: crypto.entropy_to_mnemonic(bytes.fromhex(v["entropyHex"])))
        check(f"mnemonics[{i}].seedHex", v["seedHex"],
              lambda v=v: crypto.mnemonic_to_seed(v["mnemonic"]).hex())
        check(f"mnemonics[{i}].seedWithPassphraseHex", v["seedWithPassphraseHex"],
              lambda v=v: crypto.mnemonic_to_seed(v["mnemonic"], "TREZOR").hex())
        check(f"mnemonics[{i}].account.privateKeyHex", v["account"]["privateKeyHex"],
              lambda v=v: crypto.account_keypair_from_mnemonic(v["mnemonic"]).private_key_hex)
        check(f"mnemonics[{i}].account.publicKeyHex", v["account"]["publicKeyHex"],
              lambda v=v: crypto.account_keypair_from_mnemonic(v["mnemonic"]).public_key_hex)
        check(f"mnemonics[{i}].account.address", v["account"]["address"],
              lambda v=v: crypto.account_keypair_from_mnemonic(v["mnemonic"]).address)
        check(f"mnemonics[{i}].vaultRotation1.address", v["vaultRotation1"]["address"],
              lambda v=v: crypto.vault_keypair_from_mnemonic(v["mnemonic"], 1).address)
        for a in v["accounts"]:
            check(f"mnemonics[{i}].accounts[{a['index']}].address", a["address"],
                  lambda v=v, a=a: crypto.account_keypair_from_mnemonic(
                      v["mnemonic"], "", a["index"]).address)

    # --- canonical encoding ------------------------------------------------
    for i, v in enumerate(VECTORS["canonical"]):
        check(f"canonical[{i}]", v["encoded"],
              lambda v=v: crypto.canonical_stringify(decode(v["value"])))

    # --- message signatures ------------------------------------------------
    for i, v in enumerate(VECTORS["signatures"]):
        check(f"signatures[{i}].signatureHex", v["signatureHex"],
              lambda v=v: crypto.sign_message(v["message"], v["privateKeyHex"]))
        check(f"signatures[{i}].verifies", "true",
              lambda v=v: _lower(
                  crypto.verify_message(v["message"], v["signatureHex"], v["publicKeyHex"])))

    # --- transfers ---------------------------------------------------------
    for i, v in enumerate(VECTORS["transactions"]):
        unsigned = decode(v["unsigned"])
        check(f"transactions[{i}].signingPayload", v["signingPayload"],
              lambda v=v, u=unsigned: crypto.transaction_signing_payload(
                  u, v["chainId"], v["genesisHashHex"]))
        check(f"transactions[{i}].transactionId", v["transactionId"],
              lambda v=v, u=unsigned: crypto.transaction_id(u, v["chainId"], v["genesisHashHex"]))
        check(f"transactions[{i}].signatureHex", v["signatureHex"],
              lambda v=v, u=unsigned: crypto.sign_transaction(
                  u, v["privateKeyHex"], v["chainId"], v["genesisHashHex"])["signatureHex"])
        check(f"transactions[{i}].signedRecord.id", v["transactionId"],
              lambda v=v, u=unsigned: crypto.sign_transaction(
                  u, v["privateKeyHex"], v["chainId"], v["genesisHashHex"])["id"])

    # --- records -----------------------------------------------------------
    R = VECTORS["records"]
    binding = R["chainBinding"]
    holder = crypto.keypair_from_private(R["holder"]["privateKeyHex"])
    successor = crypto.keypair_from_private(R["successor"]["privateKeyHex"])
    delegate = crypto.keypair_from_private(R["delegate"]["privateKeyHex"])

    check("records.holder.address", R["holder"]["address"], lambda: holder.address)
    check("records.successor.address", R["successor"]["address"], lambda: successor.address)
    check("records.delegate.address", R["delegate"]["address"], lambda: delegate.address)

    claim = R["domainClaim"]
    check("records.domainClaim.signingPayload", claim["signingPayload"],
          lambda: records.domain_claim_payload(decode(claim["terms"])))
    check("records.domainClaim.signatureHex", claim["signatureHex"],
          lambda: records.sign_domain_claim(
              claim["terms"]["domain"], holder,
              allocated_at_ms=claim["terms"]["allocatedAtMs"])["signatureHex"])

    for i, proof in enumerate(R["domainProofs"]):
        check(f"records.domainProofs[{i}].signingPayload", proof["signingPayload"],
              lambda proof=proof: records.domain_proof_payload(decode(proof["terms"])))
        check(f"records.domainProofs[{i}].signatureHex", proof["signatureHex"],
              lambda proof=proof: records.sign_domain_proof(
                  proof["terms"]["domain"], holder,
                  domain_class=proof["domainClass"],
                  proved_at_ms=proof["terms"]["provedAtMs"])["signatureHex"])
        check(f"records.domainProofs[{i}].wnftId", proof["terms"]["wnftId"],
              lambda proof=proof: records.wnft_id_for_domain(proof["terms"]["domain"]))
        check(f"records.domainProofs[{i}].lockedMinor", proof["terms"]["lockedMinor"]["$big"],
              lambda proof=proof: str(records.required_lock_minor(proof["domainClass"])))

    rotation = R["keyRotation"]
    terms = decode(rotation["terms"])
    check("records.keyRotation.signingPayload", rotation["signingPayload"],
          lambda: records.key_rotation_payload(terms, binding))
    check("records.keyRotation.fromAuthorization.signatureHex",
          rotation["fromAuthorization"]["signatureHex"],
          lambda: records.sign_key_rotation(
              terms, binding, holder, successor)["fromAuthorization"]["signatureHex"])
    check("records.keyRotation.toAuthorization.signatureHex",
          rotation["toAuthorization"]["signatureHex"],
          lambda: records.sign_key_rotation(
              terms, binding, holder, successor)["toAuthorization"]["signatureHex"])

    for i, g in enumerate(R["gefjon"]):
        record = decode(g["record"])
        keys = delegate if g["signer"] == "delegate" else holder
        check(f"records.gefjon[{i}].signingPayload", g["signingPayload"],
              lambda record=record: records.gefjon_payload(record, binding))
        check(f"records.gefjon[{i}].signatureHex", g["signatureHex"],
              lambda record=record, keys=keys: records.sign_gefjon_record(
                  record, binding, keys)["authorization"]["signatureHex"])
        check(f"records.gefjon[{i}].signer",
              delegate.address if g["signer"] == "delegate" else holder.address,
              lambda record=record: records.gefjon_signer_of(record))

    call = R["callAuthorization"]
    call_input = decode(call["input"])
    check("records.callAuthorization.signingPayload", call["signingPayload"],
          lambda: records.call_authorization_payload(
              contract_address=call_input["contractAddress"],
              function_name=call_input["functionName"],
              args=call_input["args"],
              caller=call_input["caller"],
              nonce=call_input["nonce"],
              chain=call_input["chain"]))
    check("records.callAuthorization.signatureHex", call["signatureHex"],
          lambda: records.sign_call_authorization(
              holder,
              contract_address=call_input["contractAddress"],
              function_name=call_input["functionName"],
              args=call_input["args"],
              nonce=call_input["nonce"],
              chain=call_input["chain"])["signatureHex"])

    deploy = R["deployAuthorization"]
    deploy_input = decode(deploy["input"])
    check("records.deployAuthorization.signingPayload", deploy["signingPayload"],
          lambda: records.deploy_authorization_payload(
              name=deploy_input["name"],
              bytecode_hex=deploy_input["bytecodeHex"],
              deployer=deploy_input["deployer"],
              salt=deploy_input["salt"],
              nonce=deploy_input["nonce"],
              chain=deploy_input["chain"]))
    check("records.deployAuthorization.signatureHex", deploy["signatureHex"],
          lambda: records.sign_deploy_authorization(
              holder,
              name=deploy_input["name"],
              bytecode_hex=deploy_input["bytecodeHex"],
              salt=deploy_input["salt"],
              nonce=deploy_input["nonce"],
              chain=deploy_input["chain"])["signatureHex"])

    # A burn, a relinquish, a lapse burn, a wrap, an unwrap and the three validator bond records.
    signer_of = {"domainBurn": holder, "domainRelinquish": holder, "domainLapseBurn": delegate}
    kinds = [(f"records.{name}", R[name], signer_of[name]) for name in signer_of]
    kinds += [(f"records.wrap[{i}]", v, holder) for i, v in enumerate(R["wrap"])]
    kinds += [(f"records.fenrir[{i}]", v, delegate) for i, v in enumerate(R["fenrir"])]
    for kind_id, v, keys in kinds:
        record = decode(v["record"])
        check(f"{kind_id}.signingPayload", v["signingPayload"],
              lambda record=record: records.record_kind_payload(record, binding))
        check(f"{kind_id}.signatureHex", v["signatureHex"],
              lambda record=record, keys=keys:
              records.sign_record_kind(record, binding, keys)["authorization"]["signatureHex"])

    sale = R["wnftTransfer"]
    check("records.wnftTransfer.signingPayload", sale["signingPayload"],
          lambda: records.wnft_transfer_payload(decode(sale["terms"]), binding))
    check("records.wnftTransfer.sellerAuthorization.signatureHex", sale["sellerAuthorization"]["signatureHex"],
          lambda: records.sign_wnft_transfer(decode(sale["terms"]), binding, holder, successor)
          ["sellerAuthorization"]["signatureHex"])
    check("records.wnftTransfer.buyerAuthorization.signatureHex", sale["buyerAuthorization"]["signatureHex"],
          lambda: records.sign_wnft_transfer(decode(sale["terms"]), binding, holder, successor)
          ["buyerAuthorization"]["signatureHex"])

    _hostless_rows()

    # --- values with no vector, recorded so the two clients can be compared -
    observe("x.wordlist.length", lambda: len(WORDLIST))
    observe("x.wordlist.sha256",
            lambda: crypto.sha256_hex(("\n".join(WORDLIST) + "\n").encode("utf-8")))
    for value in ["STR.Alice", "alice", "  STR.BOB  ", "STR.a-b_c"]:
        observe(f"x.normalizeStrDomain({json.dumps(value)})",
                lambda value=value: records.normalize_str_domain(value))
    ares_values = [
        ("0n", 0), ("42n", 42), ("-7n", -7), (f"{2 ** 70}n", 2 ** 70),
        ("true", True), ("false", False),
        ('""', ""), ('"plain"', "plain"), ('"é🔑"', "é🔑"), ('"a:b"', "a:b"),
    ]
    for label, value in ares_values:
        observe(f"x.encodeAresValue({label})",
                lambda value=value: records.encode_ares_value(value))
    observe("x.canonical.nullKept",
            lambda: crypto.canonical_stringify({"a": None, "c": 1}))
    observe("x.canonical.nested",
            lambda: crypto.canonical_stringify(
                {"b": [1, {"z": crypto.Big(1), "a": "x"}], "a": {"": 0}}))
    phrase = VECTORS["mnemonics"][0]["mnemonic"]
    for label, typed in [
        ("bom", "﻿" + phrase),
        ("fileSeparator", phrase.replace(" ", "\x1f")),
        ("zeroWidth", phrase + "​"),
        ("upper", phrase.upper()),
        ("doubleSpaced", phrase.replace(" ", "  ")),
    ]:
        observe(f"x.normalizeMnemonic.{label}",
                lambda typed=typed: crypto.normalize_mnemonic(typed))
    observe("x.sha256Hex.empty", lambda: crypto.sha256_hex(b""))
    observe("x.requiredLockMinor.personal", lambda: str(records.required_lock_minor("personal")))
    observe("x.requiredLockMinor.business", lambda: str(records.required_lock_minor("business")))

    return RESULTS


def main() -> int:
    rows = run()
    vector_rows = [row for row in rows if row["expected"] is not None]
    failed = [row for row in vector_rows if not row["ok"]]

    if "--json" in sys.argv:
        sys.stdout.write(json.dumps({"language": "python", "rows": rows}, indent=2) + "\n")
    else:
        for row in vector_rows:
            sys.stdout.write(("PASS  " if row["ok"] else "FAIL  ") + row["id"] + "\n")
            if not row["ok"]:
                sys.stdout.write(f"      expected: {row['expected']}\n")
                actual = row["actual"] if row["error"] is None else "ERROR " + row["error"]
                sys.stdout.write(f"      actual:   {actual}\n")
        sys.stdout.write(
            f"\n{len(vector_rows) - len(failed)}/{len(vector_rows)} vector checks passed"
            f" ({len(rows) - len(vector_rows)} further values recorded for cross-client"
            " comparison)\n"
        )
    return 0 if not failed else 1


if __name__ == "__main__":
    raise SystemExit(main())
