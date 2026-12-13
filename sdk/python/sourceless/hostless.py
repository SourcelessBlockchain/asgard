# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""Accretion and Corona, the reading half, in Python: the twin of ``sdk/js/src/hostless.js`` and ``corona.js``.

A port of ``src/hostless/accretion.ts`` (``publicSpaceKey``, ``chunkDigest``, ``merkleRootOf``, ``proofFor``,
``verifyChunkAgainstRoot``, ``verifyManifest``, ``openChunk``, ``reassemble``), of ``decodeRecord`` and
``sealedLength`` in ``src/hostless/regolith.ts``, and of ``unpackCorona`` in ``src/hostless/corona.ts``. Every
preimage, label and fold is the chain's, and ``spec/conformance-vectors.json`` (``hostlessRead``) proves it:
``tests/test_hostless.py`` holds this module to the numbers the chain's own functions produced.

**Integers as JavaScript reads them.** The chain parses a manifest with ``JSON.parse``, where ``1.0`` is the
integer 1 and ``true`` is not a number. So a field is a whole number here when it is an ``int`` that is not a
``bool``, or an integral ``float``, inside the safe-integer range, and it is rendered as the integer in every
preimage. Anything else is refused, as the chain refuses it.

AES-256-GCM is the ``cryptography`` package's, the one dependency this SDK already has. Nothing here seals.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import re
from typing import Any, Mapping, Sequence

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .crypto import canonical_stringify, sha256_hex

ACCRETION_SUITE = "accretion-aes256gcm-sha256-v2"
ACCRETION_LENGTH_HEADER_BYTES = 8
ACCRETION_CHUNK_BYTES = 262_144
ACCRETION_MAX_CHUNKS = 65_536
ACCRETION_PUBLIC_KEY_LABEL = "sourceless-accretion-public-space-key-v1"
RECORD_BYTES = 12 + 16 + ACCRETION_CHUNK_BYTES

_KEY_BYTES = 32
_IV_BYTES = 12
_TAG_BYTES = 16
_SAFE = 2**53 - 1
_LEAF = re.compile(r"[0-9a-f]{64}")
_SPACE_ID = re.compile(r"[0-9a-f]{40}")
_HEX = re.compile(r"[0-9a-f]+")


def safe_int(value: Any) -> int | None:
    """The whole number JavaScript's ``Number.isSafeInteger`` would accept, or None."""
    if isinstance(value, bool):
        return None
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    if isinstance(value, int) and -_SAFE <= value <= _SAFE:
        return value
    return None


def _shown(value: Any) -> str:
    """An index as a refusal may name it: a whole number, or ``?``. A refusal never repeats a string field: a
    manifest, a chunk or a bundle is a stranger's, and its strings are the stranger's words."""
    at = safe_int(value)
    return str(at) if at is not None else "?"


def _sha(text: str) -> str:
    return sha256_hex(text.encode("utf-8"))


def public_space_key(space_id: str) -> str:
    """The key of a public free space, which anybody derives from its id."""
    if not isinstance(space_id, str) or not _SPACE_ID.fullmatch(space_id):
        raise ValueError("a space id is 40 lowercase hex characters")
    return _sha(f"{ACCRETION_PUBLIC_KEY_LABEL}|{space_id}")


def _shaped(value: Any, strings: Sequence[str], numbers: Sequence[str]) -> dict | None:
    """The fields named, with the numbers made ints, or None when one is not the primitive it must be."""
    if not isinstance(value, Mapping):
        return None
    out = dict(value)
    for name in strings:
        if not isinstance(value.get(name), str):
            return None
    for name in numbers:
        number = safe_int(value.get(name))
        if number is None:
            return None
        out[name] = number
    return out


def _chunk_shape(chunk: Any) -> dict | None:
    return _shaped(chunk, ("spaceId", "ivHex", "cipherTextHex", "authTagHex"), ("epoch", "index", "chunkCount"))


def _manifest_shape(manifest: Any) -> dict | None:
    return _shaped(manifest, ("spaceId", "rootHex"), ("epoch", "chunkCount", "totalBytes"))


def chunk_digest(chunk: Mapping[str, Any]) -> str:
    """A sealed chunk's Merkle leaf: over the whole chunk, so no field of it is unpinned."""
    c = chunk
    return _sha(
        f"accretion-leaf-v1|{c['suite']}|{c['spaceId']}|{c['epoch']}|{c['index']}"
        f"|{c['chunkCount']}|{c['ivHex']}|{c['authTagHex']}|{c['cipherTextHex']}"
    )


def _node(left: str, right: str) -> str:
    return _sha(f"accretion-node-v1|{left}|{right}")


def _next_level(level: list[str]) -> list[str]:
    return [level[i] if i + 1 >= len(level) else _node(level[i], level[i + 1]) for i in range(0, len(level), 2)]


def merkle_root_of(digests: Sequence[str], bound: Mapping[str, Any]) -> str:
    """The root over chunk digests: an odd node is promoted, never doubled, and the root is bound to its place."""
    if len(digests) == 0:
        return _sha(f"accretion-root-v1|{bound['spaceId']}|{bound['epoch']}|0|")
    level = list(digests)
    while len(level) > 1:
        level = _next_level(level)
    return _sha(f"accretion-root-v1|{bound['spaceId']}|{bound['epoch']}|{len(digests)}|{level[0]}")


def proof_for(digests: Sequence[str], index: int) -> list[str]:
    """The sibling path that proves one chunk belongs. A promoted node contributes no sibling."""
    if safe_int(index) is None or not 0 <= index < len(digests):
        raise ValueError(f"invalid chunk index: expected a whole number below {len(digests)}")
    path: list[str] = []
    level = list(digests)
    at = int(index)
    while len(level) > 1:
        sibling_at = at + 1 if at % 2 == 0 else at - 1
        if sibling_at < len(level):
            path.append(level[sibling_at])
        level = _next_level(level)
        at //= 2
    return path


def _refuse(reason: str) -> dict:
    return {"accepted": False, "reason": reason}


def verify_chunk_against_root(chunk: Any, proof: Any, index: Any, root_hex: Any, bound: Any) -> dict:
    """Does this chunk belong to the content the root commits to? Takes no key. Never raises."""
    try:
        return _chunk_verdict(chunk, proof, index, root_hex, bound)
    except Exception as error:  # noqa: BLE001 - a verdict, never a raise, whatever the input was
        return _refuse(f"this input could not be examined without {type(error).__name__}, so it is refused")


def _chunk_verdict(chunk: Any, proof: Any, index: Any, root_hex: Any, bound: Any) -> dict:
    if not isinstance(chunk, Mapping) or chunk.get("suite") != ACCRETION_SUITE:
        return _refuse(f"this chunk is not of the suite {ACCRETION_SUITE}")
    if not isinstance(bound, Mapping) or bound.get("chunkCount") is None:
        return _refuse("a chunk is verified against a stated space, epoch and count, and none were given")
    if not isinstance(proof, list):
        return _refuse(f"chunk {_shown(index)} was offered with no proof to check it against")
    shaped = _chunk_shape(chunk)
    if shaped is None:
        return _refuse(f"chunk {_shown(index)} does not carry the fields a sealed chunk carries")
    if not isinstance(root_hex, str) or not _LEAF.fullmatch(root_hex):
        return _refuse(f"chunk {_shown(index)} was offered against something that is not a 64-character lower-case hex root")
    at = safe_int(index)
    if at is None:
        return _refuse("a chunk is verified at a whole index, and none was given")
    space, epoch, count = bound.get("spaceId"), safe_int(bound.get("epoch")), safe_int(bound.get("chunkCount"))
    if not isinstance(space, str) or epoch is None or count is None:
        return _refuse(f"chunk {at} was offered against a space, epoch and count that are not a name and two whole numbers")
    if count > ACCRETION_MAX_CHUNKS:
        return _refuse(f"this manifest claims {count} chunks, above the {ACCRETION_MAX_CHUNKS} ceiling")
    if (shaped["spaceId"], shaped["epoch"], shaped["index"], shaped["chunkCount"]) != (space, epoch, at, count):
        return _refuse(f"this chunk's space, epoch, index or count is not the place it was offered at, chunk {at} of {count}")
    if at >= count:
        return _refuse(f"chunk {at} is past the {count} this epoch has")
    running = chunk_digest(shaped)
    position, width, step = at, count, 0
    while width > 1:
        has_sibling = position + 1 < width if position % 2 == 0 else True
        if has_sibling:
            sibling = proof[step] if step < len(proof) else None
            if not isinstance(sibling, str):
                return _refuse(f"the proof for chunk {at} is short at level {step}")
            running = _node(running, sibling) if position % 2 == 0 else _node(sibling, running)
            step += 1
        position //= 2
        width = (width + 1) // 2
    if step != len(proof):
        return _refuse(f"the proof for chunk {at} carries {len(proof) - step} elements the tree has no place for")
    expected = _sha(f"accretion-root-v1|{space}|{epoch}|{count}|{running}")
    if expected != root_hex:
        return _refuse(f"chunk {at} does not belong to the content committed to: it folds to {expected} and the root is {root_hex}")
    return {"accepted": True}


def chunk_count_for(total_bytes: int) -> int:
    """How many chunks content of this length becomes, header included."""
    return -(-(total_bytes + ACCRETION_LENGTH_HEADER_BYTES) // ACCRETION_CHUNK_BYTES)


def verify_manifest(manifest: Any, anchored_root_hex: Any) -> dict:
    """Is this the manifest the root commits to, and does it hold together? Never raises."""
    try:
        return _manifest_verdict(manifest, anchored_root_hex)
    except Exception as error:  # noqa: BLE001 - a verdict, never a raise, whatever the input was
        return _refuse(f"this input could not be examined without {type(error).__name__}, so it is refused")


def _manifest_verdict(manifest: Any, anchored_root_hex: Any) -> dict:
    if not isinstance(manifest, Mapping) or manifest.get("suite") != ACCRETION_SUITE:
        return _refuse(f"this manifest is not of the suite {ACCRETION_SUITE}")
    m = _manifest_shape(manifest)
    if m is None:
        return _refuse("this manifest does not carry the fields a manifest carries: a space, an epoch, a chunk count, a byte count and a root")
    if m["chunkCount"] < 0 or m["chunkCount"] > ACCRETION_MAX_CHUNKS:
        return _refuse(f"a manifest holds between 0 and {ACCRETION_MAX_CHUNKS} chunks and this one claims {m['chunkCount']}")
    digests = m.get("chunkDigestsHex")
    if not isinstance(digests, list) or len(digests) != m["chunkCount"]:
        listed = len(digests) if isinstance(digests, list) else "no"
        return _refuse(f"this manifest says {m['chunkCount']} chunks and lists {listed} digests")
    for position, digest in enumerate(digests):
        if not isinstance(digest, str) or not _LEAF.fullmatch(digest):
            return _refuse(f"chunk digest {position} of {m['chunkCount']} is not a 64-character lower-case hex digest")
    if m["totalBytes"] < 0:
        return _refuse(f"a manifest states a whole, non-negative byte length and this one says {m['totalBytes']}")
    if chunk_count_for(m["totalBytes"]) != m["chunkCount"]:
        return _refuse(f"{m['totalBytes']} bytes is {chunk_count_for(m['totalBytes'])} chunks and this manifest claims {m['chunkCount']}")
    recomputed = merkle_root_of(digests, m)
    if recomputed != m["rootHex"]:
        return _refuse("this manifest lists digests that do not fold to the root it names")
    if m["rootHex"] != anchored_root_hex:
        return _refuse("this manifest is of another root than the one anchored: these are different contents")
    return {"accepted": True}


def _assert_hex(value: Any, size: int, what: str) -> None:
    if not isinstance(value, str) or len(value) != size * 2 or not _HEX.fullmatch(value):
        raise ValueError(f"invalid {what}: expected {size} bytes of lower-case hex")


def open_chunk(chunk: Any, space_key_hex: str) -> bytes:
    """Decrypts one chunk to its padded frame. Raises when it does not open: a wrong key, or any field altered."""
    if not isinstance(chunk, Mapping) or chunk.get("suite") != ACCRETION_SUITE:
        raise ValueError("unsupported chunk suite")
    c = _chunk_shape(chunk)
    if c is None:
        raise ValueError("that is not a sealed chunk: its fields are not the primitives a chunk carries")
    _assert_hex(space_key_hex, _KEY_BYTES, "space key")
    _assert_hex(c["ivHex"], _IV_BYTES, "iv")
    _assert_hex(c["authTagHex"], _TAG_BYTES, "auth tag")
    _assert_hex(c["cipherTextHex"], ACCRETION_CHUNK_BYTES, "chunk ciphertext")
    if not 0 <= c["chunkCount"] <= ACCRETION_MAX_CHUNKS or not 0 <= c["index"] < c["chunkCount"]:
        raise ValueError("invalid chunk index or count")
    binding = f"{ACCRETION_SUITE}|{c['spaceId']}|{c['epoch']}|{c['index']}|{c['chunkCount']}".encode("utf-8")
    key = hmac.new(bytes.fromhex(space_key_hex), binding, hashlib.sha256).digest()
    try:
        return AESGCM(key).decrypt(bytes.fromhex(c["ivHex"]), bytes.fromhex(c["cipherTextHex"] + c["authTagHex"]), binding)
    except Exception:  # noqa: BLE001 - InvalidTag, said plainly
        raise ValueError(f"chunk {c['index']} does not open under that key: the key is another, or the chunk was altered") from None


def sealed_length(frame: Any, chunk_count: int) -> int:
    """The content length in the first opened frame of an object of ``chunk_count`` chunks.

    For a public space the key is public, so the seal says nothing about who wrote this length: it is the
    publisher's only when chunk 0 was verified against the anchored root before it was opened."""
    if not isinstance(frame, (bytes, bytearray)) or len(frame) < ACCRETION_LENGTH_HEADER_BYTES:
        raise ValueError("that frame has no length header")
    length = int.from_bytes(frame[:ACCRETION_LENGTH_HEADER_BYTES], "big")
    full = chunk_count * ACCRETION_CHUNK_BYTES - ACCRETION_LENGTH_HEADER_BYTES
    if length > full or chunk_count_for(length) != chunk_count:
        raise ValueError("the sealed length does not fit the number of chunks")
    return length


def reassemble(frames: Sequence[Any], manifest: Mapping[str, Any]) -> bytes:
    """Opened frames put back together. A missing chunk is an error, never a shorter document."""
    m = _manifest_shape(manifest)
    if not isinstance(frames, (list, tuple)) or m is None:
        raise ValueError("that is not a manifest and a set of frames: nothing here can be reassembled")
    if len(frames) != m["chunkCount"]:
        raise ValueError(f"this epoch has {m['chunkCount']} chunks and {len(frames)} were offered")
    for position, frame in enumerate(frames):
        if not isinstance(frame, (bytes, bytearray)):
            raise ValueError(f"chunk {position} of {m['chunkCount']} is missing; ask another keeper for it")
    whole = b"".join(bytes(frame) for frame in frames)
    if len(whole) < ACCRETION_LENGTH_HEADER_BYTES:
        raise ValueError("these chunks are too short to carry a length header")
    length = int.from_bytes(whole[:ACCRETION_LENGTH_HEADER_BYTES], "big")
    if length > len(whole) - ACCRETION_LENGTH_HEADER_BYTES:
        raise ValueError(f"the sealed length header says {length} bytes and the chunks hold {len(whole) - ACCRETION_LENGTH_HEADER_BYTES}")
    if m["totalBytes"] < 0:
        raise ValueError(f"this manifest states a length of {m['totalBytes']}, which is not a whole number of bytes")
    if length != m["totalBytes"]:
        raise ValueError(f"this manifest says {m['totalBytes']} bytes and the sealed content says {length}")
    return whole[ACCRETION_LENGTH_HEADER_BYTES:ACCRETION_LENGTH_HEADER_BYTES + length]


def decode_record(record: bytes, bound: Mapping[str, Any], index: int) -> dict:
    """A keeper's record, ``iv | tag | ciphertext``, as a sealed chunk at the place it was asked for."""
    if not isinstance(record, (bytes, bytearray)) or len(record) != RECORD_BYTES:
        size = len(record) if isinstance(record, (bytes, bytearray)) else "not bytes"
        raise ValueError(f"a record is {RECORD_BYTES} bytes and this is {size}")
    return {
        "suite": ACCRETION_SUITE, "spaceId": bound["spaceId"], "epoch": bound["epoch"], "index": index,
        "chunkCount": bound["chunkCount"], "ivHex": record[:_IV_BYTES].hex(),
        "cipherTextHex": record[_IV_BYTES + _TAG_BYTES:].hex(), "authTagHex": record[_IV_BYTES:_IV_BYTES + _TAG_BYTES].hex(),
    }


# ---------------------------------------------------------------------------------------------------------------
# Corona: a whole site as one file, `sourceless-hostless-site-v1`.
# ---------------------------------------------------------------------------------------------------------------

CORONA_FORMAT = "sourceless-hostless-site-v1"
_MAGIC = f"{CORONA_FORMAT}\n".encode("utf-8")
_CORONA_HEADER = len(_MAGIC) + 4
CORONA_MAX_FILES = 512
CORONA_MAX_FILE_BYTES = 4 * 1024 * 1024
CORONA_MAX_BUNDLE_BYTES = 16 * 1024 * 1024
CORONA_MAX_INDEX_BYTES = 1024 * 1024
CORONA_MAX_PATH_BYTES = 200
_SEGMENT = re.compile(r"[A-Za-z0-9._~-]+")
_TYPES = {
    "html": "text/html; charset=utf-8", "htm": "text/html; charset=utf-8", "css": "text/css; charset=utf-8",
    "txt": "text/plain; charset=utf-8", "md": "text/markdown; charset=utf-8", "json": "application/json",
    "xml": "application/xml", "svg": "image/svg+xml", "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg",
    "gif": "image/gif", "webp": "image/webp", "avif": "image/avif", "ico": "image/x-icon", "woff": "font/woff",
    "woff2": "font/woff2", "ttf": "font/ttf", "otf": "font/otf", "mp3": "audio/mpeg", "ogg": "audio/ogg",
    "wav": "audio/wav", "mp4": "video/mp4", "webm": "video/webm", "pdf": "application/pdf",
}


class CoronaRefusal(ValueError):
    """A bundle that breaks a rule of the format, with the rule."""


class CoronaSite:
    """A bundle that unpacked: its index rows, and each file's bytes by path."""

    def __init__(self, bundle: bytes, entries: list[dict], offsets: dict[str, int], body_bytes: int):
        self._bundle = bundle
        self.entries = tuple(dict(entry) for entry in entries)
        self._rows = {entry["path"]: entry for entry in entries}
        self._offsets = offsets
        self.body_bytes = body_bytes

    def entry(self, path: str) -> dict | None:
        row = self._rows.get(path)
        return None if row is None else dict(row)

    def bytes(self, path: str) -> bytes | None:
        row = self._rows.get(path)
        if row is None:
            return None
        start = self._offsets[path]
        return self._bundle[start:start + row["length"]]


def corona_path_refusal(path: Any) -> str | None:
    """Why a path may not be in a bundle, or None when it may. The reason never repeats the path: a bundle is a
    stranger's, and its paths are the stranger's words."""
    if not isinstance(path, str):
        return "a path is a string"
    size = len(path.encode("utf-8", "surrogatepass"))
    if size < 1 or size > CORONA_MAX_PATH_BYTES:
        return f"a path is 1 to {CORONA_MAX_PATH_BYTES} bytes of UTF-8 and this one is {size}"
    if "\u0000" in path:
        return "the path holds a NUL"
    if "\\" in path:
        return "the path holds a backslash; segments are separated by \"/\""
    for segment in path.split("/"):
        if segment == "":
            return "the path has an empty segment"
        if segment in (".", ".."):
            return "the path has a \".\" or \"..\" segment"
        if not _SEGMENT.fullmatch(segment):
            return "the path has a segment outside [A-Za-z0-9._~-]"
    return None


def corona_type_for(path: str) -> str:
    """The type the index records for a path: the table's, or octet-stream."""
    last = path[path.rfind("/") + 1:]
    dot = last.rfind(".")
    return _TYPES.get("" if dot < 0 else last[dot + 1:].lower(), "application/octet-stream")


def _corona_refuse(reason: str) -> None:
    raise CoronaRefusal(reason)


def _index_rows(text: str) -> list[dict]:
    try:
        parsed = json.loads(text)
    except ValueError:
        raise CoronaRefusal("the bundle index is not JSON") from None
    if not isinstance(parsed, dict) or list(parsed) != ["files"] or not isinstance(parsed["files"], list):
        raise CoronaRefusal('the bundle index is an object holding only "files", an array')
    rows: list[dict] = []
    for position, row in enumerate(parsed["files"]):
        if not isinstance(row, dict) or sorted(row) != ["length", "path", "sha256", "type"]:
            _corona_refuse(f"index row {position} holds exactly length, path, sha256 and type")
        path, length = row["path"], safe_int(row["length"])
        if not isinstance(path, str):
            _corona_refuse(f"index row {position} has no path")
        if length is None or length < 0:
            _corona_refuse(f"index row {position}: its length is not a whole number of bytes")
        if not isinstance(row["sha256"], str) or not _LEAF.fullmatch(row["sha256"]):
            _corona_refuse(f"index row {position}: its sha256 is not 64 lowercase hex")
        if not isinstance(row["type"], str):
            _corona_refuse(f"index row {position}: it has no type")
        rows.append({"length": length, "path": path, "sha256": row["sha256"], "type": row["type"]})
    return rows


def _check_rows(rows: list[dict]) -> None:
    if len(rows) > CORONA_MAX_FILES:
        _corona_refuse(f"a bundle holds at most {CORONA_MAX_FILES} files and this one has {len(rows)}")
    for position, row in enumerate(rows):
        refusal = corona_path_refusal(row["path"])
        if refusal is not None:
            _corona_refuse(f"index row {position}: {refusal}")
        if row["length"] > CORONA_MAX_FILE_BYTES:
            _corona_refuse(f"index row {position} is larger than 4 MiB, the most a file in a bundle is")
    for position, (before, after) in enumerate(zip(rows, rows[1:]), start=1):
        if before["path"].encode("utf-8") >= after["path"].encode("utf-8"):
            _corona_refuse(f"the index is sorted by path, with no path twice, and row {position} does not follow row {position - 1}")
    for position, row in enumerate(rows):
        if row["type"] != corona_type_for(row["path"]):
            _corona_refuse(f"index row {position}: its type is not the one the table gives its extension")


def unpack_corona(bundle: bytes) -> CoronaSite:
    """Unpacks a bundle and checks every rule of the spec, or raises :class:`CoronaRefusal` with the first it breaks.

    An index nested past the parser's depth, or a path that is not text (a lone surrogate), is a refusal too."""
    try:
        return _unpack_corona(bundle)
    except RecursionError:
        raise CoronaRefusal("the bundle index is nested deeper than this reader parses") from None
    except UnicodeError:
        raise CoronaRefusal("the bundle index holds text that is not UTF-8 (a lone surrogate)") from None


def _unpack_corona(bundle: bytes) -> CoronaSite:
    if not isinstance(bundle, (bytes, bytearray)):
        _corona_refuse("a bundle is bytes")
    bundle = bytes(bundle)
    if len(bundle) > CORONA_MAX_BUNDLE_BYTES:
        _corona_refuse("the bundle is larger than 16 MiB, the most a bundle is")
    if len(bundle) < _CORONA_HEADER or bundle[:len(_MAGIC)] != _MAGIC:
        _corona_refuse(f"this is not a {CORONA_FORMAT} bundle: it does not begin with the magic line")
    index_length = int.from_bytes(bundle[len(_MAGIC):_CORONA_HEADER], "big")
    if index_length > CORONA_MAX_INDEX_BYTES:
        _corona_refuse("the index says it is larger than 1 MiB, the most it is")
    if _CORONA_HEADER + index_length > len(bundle):
        _corona_refuse("the index runs past the end of the bundle")
    index_bytes = bundle[_CORONA_HEADER:_CORONA_HEADER + index_length]
    try:
        text = index_bytes.decode("utf-8")
    except UnicodeDecodeError:
        raise CoronaRefusal("the bundle index is not UTF-8") from None
    rows = _index_rows(text)
    if canonical_stringify({"files": rows}).encode("utf-8") != index_bytes:
        _corona_refuse("the bundle index is not in canonical form (keys sorted, no spaces): a packer would not have written it")
    _check_rows(rows)
    body_bytes = sum(row["length"] for row in rows)
    end = _CORONA_HEADER + index_length + body_bytes
    if end > len(bundle):
        _corona_refuse("the bundle is shorter than its index says")
    if end < len(bundle):
        _corona_refuse(f"a bundle ends exactly at the last file, and this one has {len(bundle) - end} byte(s) after it")
    offsets: dict[str, int] = {}
    cursor = _CORONA_HEADER + index_length
    for position, row in enumerate(rows):
        if sha256_hex(bundle[cursor:cursor + row["length"]]) != row["sha256"]:
            _corona_refuse(f"index row {position}: its bytes do not hash to the sha256 the index records")
        offsets[row["path"]] = cursor
        cursor += row["length"]
    return CoronaSite(bundle, rows, offsets, body_bytes)


__all__: Sequence[str] = (
    "ACCRETION_CHUNK_BYTES", "ACCRETION_LENGTH_HEADER_BYTES", "ACCRETION_MAX_CHUNKS", "ACCRETION_PUBLIC_KEY_LABEL",
    "ACCRETION_SUITE", "CORONA_MAX_BUNDLE_BYTES", "CoronaRefusal", "CoronaSite", "RECORD_BYTES", "chunk_count_for",
    "chunk_digest", "decode_record", "merkle_root_of", "open_chunk", "proof_for", "public_space_key", "reassemble",
    "safe_int", "sealed_length", "unpack_corona", "verify_chunk_against_root", "verify_manifest",
)
