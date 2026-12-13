# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""The ``hostlessRead`` vectors made into chunks again, and a keeper and two chain doors that serve them.

The twin of ``sdk/js/test/hostless-fixtures.mjs``. The seal is written from the vectors' note, not from the SDK,
so the tag and the ciphertext digest are held to the vector before the SDK is asked anything.
"""

from __future__ import annotations

import hashlib
import hmac
import json

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .vectors import VECTORS

HOSTLESS = VECTORS["hostlessRead"]
CHUNK_BYTES = HOSTLESS["chunkBytes"]
KEEPER = "https://keeper.example"
DOOR_A = "https://door-a.example"
DOOR_B = "https://door-b.example"
BINDING = "aa" * 32


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def plaintext_of(vector: dict) -> bytes:
    given = vector["plaintext"]
    if given["kind"] == "rule":
        return bytes((index * 31 + 7) & 0xFF for index in range(given["length"]))
    return bytes.fromhex(given["hex"])


def resealed(vector: dict, key_hex: str | None = None) -> list[dict]:
    """A content sealed as the vector seals it, under ``key_hex`` (the public key unless another is given)."""
    key_hex = key_hex or vector["publicSpaceKeyHex"]
    plaintext = plaintext_of(vector)
    count = vector["manifest"]["chunkCount"]
    framed = bytearray(count * CHUNK_BYTES)
    framed[0:8] = len(plaintext).to_bytes(8, "big")
    framed[8:8 + len(plaintext)] = plaintext
    out = []
    for pinned in vector["chunks"]:
        index = pinned["index"]
        binding = f"{HOSTLESS['suite']}|{vector['spaceId']}|{vector['epoch']}|{index}|{count}".encode("utf-8")
        key = hmac.new(bytes.fromhex(key_hex), binding, hashlib.sha256).digest()
        sealed = AESGCM(key).encrypt(bytes.fromhex(pinned["ivHex"]), bytes(framed[index * CHUNK_BYTES:(index + 1) * CHUNK_BYTES]), binding)
        out.append({
            "suite": HOSTLESS["suite"], "spaceId": vector["spaceId"], "epoch": vector["epoch"], "index": index,
            "chunkCount": count, "ivHex": pinned["ivHex"], "cipherTextHex": sealed[:-16].hex(), "authTagHex": sealed[-16:].hex(),
        })
    return out


def record_of(chunk: dict) -> bytes:
    return bytes.fromhex(chunk["ivHex"]) + bytes.fromhex(chunk["authTagHex"]) + bytes.fromhex(chunk["cipherTextHex"])


def space_row(vector: dict, **change) -> dict:
    row = {
        "spaceId": vector["spaceId"], "creator": "zk13str_creator", "creatorDomain": "STR.conformance",
        "visibility": "public", "priceMinor": "0", "token": "STR", "manifestRootHex": vector["manifest"]["rootHex"],
        "createdAtMs": 1,
    }
    row.update(change)
    return row


class World:
    """A keeper and two chain doors over one vector. ``change(url, (status, body))`` may replace any keeper answer."""

    def __init__(self, vector, manifest=None, records=None, spaces=None, change=None):
        self.vector = vector
        self.manifest = manifest or vector["manifest"]
        self.records = records if records is not None else [record_of(chunk) for chunk in resealed(vector)]
        self.spaces = spaces or {}
        self.change = change
        self.asked: list[str] = []

    def http_get(self, url: str, cap: int, timeout: float):
        """Answers as the injected ``http_get`` is to: ``(status, body)``, the body already capped by the caller's rule."""
        self.asked.append(url)
        prefix = f"{KEEPER}/v1/space/{self.vector['spaceId']}/{self.manifest['rootHex']}"
        answer = (404, b'{"error":"not-here"}')
        if url == prefix:
            answer = (200, json.dumps({"manifest": self.manifest}).encode("utf-8"))
        elif url.startswith(prefix + "/"):
            index = int(url[len(prefix) + 1:])
            if index < len(self.records):
                answer = (200, self.records[index])
        if self.change is not None:
            answer = self.change(url, answer) or answer
        return answer

    def rpc_call(self, door: str, method: str, params: dict):
        self.asked.append(f"{door}#{method}")
        if method == "genesis":
            return {"genesisHashHex": BINDING, "chainId": 1313, "chainBinding": BINDING}
        if method == "space":
            return self.spaces.get(door, space_row(self.vector))
        raise AssertionError(f"no method {method}")
