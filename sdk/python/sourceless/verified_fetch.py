# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""``verified_fetch``: a public free hostless space, returned only when every byte checked against a root the keeper
had no say in. The twin of ``sdk/js/src/verified-fetch.js``; the order of the checks and the names in ``check``
are the same.

1. **The root** is the caller's, or two chain doors' (RPC URLs on different hosts) that agree on the chain, the
   space, its root, and that it is public and free. **Never the keeper's.** With neither, nothing is asked.
2. **The manifest**, ``GET <holder>/v1/space/<space>/<root>``: at most 256 KiB, of this space, for this root, no
   more chunks than ``max_bytes`` can be, and its digests fold to the root.
3. **Each chunk**, ``GET <holder>/v1/space/<space>/<root>/<i>``: exactly one record, verified by its Merkle path
   against the root, and only then opened under the public key.
4. **The length** in the first sealed frame; never the manifest's ``totalBytes``, which no root covers. For a
   public space the key is public, so GCM proves nothing about who sealed a frame: what makes the length the
   publisher's is that chunk 0 was verified against the root before it was opened.

``check`` on a :class:`VerifiedFetchError` is one of ``input``, ``root``, ``transport``, ``oversized``,
``truncated``, ``space``, ``manifest``, ``chunk``, ``open``, ``length``, ``site``. Anything else that goes wrong
while a stage runs (a parser out of depth, text that is not text) is turned into one, with that stage's check.
A message names the check, the URLs the caller gave and lengths; it never repeats what a keeper or a door wrote.

**Which holder and which doors are the caller's choice**, and so is whether two doors are independent: two
different hosts may be one operator. Do not take these URLs from a user unfiltered. ``refuse_private_hosts``
refuses private, loopback and link-local addresses as written (:mod:`sourceless.hosts`), and plain http to
another machine needs ``allow_insecure_http``, for the holder as for the doors.

The GETs go through :class:`sourceless.transport.Wire`: no redirect followed, no proxy read from the environment,
no more read than the cap, and each request given no more time than ``timeout`` or what is left of ``deadline``.
"""

from __future__ import annotations

import json
import math
import re
import time
import urllib.parse
from typing import Any, Callable, Sequence

from . import hostless
from .client import Client
from .hosts import is_private_host, normal_host
from .transport import OutcomeUnknown, RpcError, Wire, _check_endpoint

MANIFEST_MAX_BYTES = 256 * 1024
#: The whole read, doors and keeper together, in seconds: 65 chunks at a slow 256 KiB a second, with room to spare.
DEFAULT_DEADLINE = 120.0
DEFAULT_TIMEOUT = 20.0
_SPACE_ID = re.compile(r"[0-9a-f]{40}")
_ROOT = re.compile(r"[0-9a-f]{64}")
_DOOR_FIELDS = ("manifestRootHex", "creator", "visibility", "priceMinor")

HttpGet = Callable[[str, int, float], "tuple[int, bytes]"]
RpcCall = Callable[[str, str, dict], Any]


class VerifiedFetchError(Exception):
    """A read refused, and ``check`` says which check refused it; ``index`` names the chunk where one did."""

    def __init__(self, check: str, message: str, index: int | None = None):
        super().__init__(message)
        self.check = check
        self.index = index


def _past_deadline() -> VerifiedFetchError:
    return VerifiedFetchError("transport", "the whole read passed its deadline (deadline), and was stopped")


class _Deadline:
    """One deadline for a whole read, on the monotonic clock, and what each request may take of it."""

    def __init__(self, seconds: Any):
        if isinstance(seconds, bool) or not isinstance(seconds, (int, float)) or not math.isfinite(seconds) or seconds <= 0:
            raise VerifiedFetchError("input", "deadline is a positive, finite number of seconds")
        self.at = time.monotonic() + seconds

    def left(self) -> float:
        return self.at - time.monotonic()

    def budget(self, timeout: float) -> float:
        """The seconds a request may take: its own timeout, or what is left of the read, whichever is less."""
        left = self.left()
        if left <= 0:
            raise _past_deadline()
        return min(timeout, left)


def _guarded(stage: list[str], run: Callable[[], Any]) -> Any:
    """Runs a read and turns anything it raises that is not a :class:`VerifiedFetchError` into one, with the check of
    the stage it was raised in: a contract that holds for faults nobody has thought of yet."""
    try:
        return run()
    except VerifiedFetchError:
        raise
    except Exception as error:  # noqa: BLE001 - the boundary: every fault leaves as a refusal
        raise VerifiedFetchError(stage[0], f"this read could not be examined without {type(error).__name__}, so it is refused") from error


def _assert_ids(space_id: Any, root_hex: Any = None) -> None:
    if not isinstance(space_id, str) or not _SPACE_ID.fullmatch(space_id):
        raise VerifiedFetchError("input", "a space id is 40 lower-case hex characters")
    if root_hex is not None and (not isinstance(root_hex, str) or not _ROOT.fullmatch(root_hex)):
        raise VerifiedFetchError("input", "a root is 64 lower-case hex characters")


def _positive(value: Any, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0:
        raise VerifiedFetchError("input", f"{name} is a positive, finite number of seconds")
    return value


def _guard_host(raw: str, refuse_private_hosts: bool, what: str) -> None:
    if refuse_private_hosts and is_private_host(normal_host(raw)):
        raise VerifiedFetchError("input", f"{what} is a private, loopback or link-local address, and this read was told to refuse those")


def _holder_base(raw: Any, allow_insecure_http: bool, refuse_private_hosts: bool) -> str:
    """A keeper's origin, with any path a proxy put it under, and nothing else."""
    # A bare `?` or `#` leaves the query and fragment empty, and would still end up in every path built on it.
    if not isinstance(raw, str) or "?" in raw or "#" in raw:
        raise VerifiedFetchError("input", "a keeper's address is an http(s) origin, with no credentials, query or fragment")
    try:
        parts = urllib.parse.urlsplit(raw)
        parts.port  # noqa: B018 - read for the ValueError a port that is not one raises
    except ValueError:
        raise VerifiedFetchError("input", "the keeper's address is not a URL") from None
    if parts.scheme not in ("https", "http") or not parts.hostname or parts.username or parts.password:
        raise VerifiedFetchError("input", "a keeper's address is an http(s) origin, with no credentials, query or fragment")
    try:
        _check_endpoint(raw, allow_insecure_http)
    except ValueError:
        raise VerifiedFetchError("input", "plain http to a keeper on another machine is refused unless allow_insecure_http is set") from None
    _guard_host(raw, refuse_private_hosts, "the keeper")
    return raw.rstrip("/")


def _door_hosts(urls: list, refuse_private_hosts: bool) -> None:
    """``input`` for an address that is not a URL, ``root`` for fewer than two different hosts."""
    hosts = set()
    for url in urls:
        try:
            hosts.add(normal_host(url))
        except (TypeError, ValueError, AttributeError):
            raise VerifiedFetchError("input", "a chain door's address is not a URL") from None
        _guard_host(url, refuse_private_hosts, "a chain door")
    if len(urls) < 2 or len(hosts) != len(urls):
        raise VerifiedFetchError("root", "a root is taken from two chain doors on different hosts that agree, and fewer were named")


def _door_answers(space_id: str, urls: list, call: RpcCall | None, timeout: float, allow_insecure_http: bool, deadline: _Deadline) -> list:
    answers = []
    for url in urls:
        try:
            ask = call or (lambda door, method, params: Client(door, allow_insecure_http=allow_insecure_http, timeout=deadline.budget(timeout)).call(method, params))
            deadline.budget(timeout)
            genesis = ask(url, "genesis", {})
            deadline.budget(timeout)
            space = ask(url, "space", {"spaceId": space_id})
        except VerifiedFetchError:
            raise
        except Exception as error:  # noqa: BLE001 - whatever a door does, it is a door that could not say
            raise VerifiedFetchError("root", f"the chain door {url} could not say what space {space_id} anchors ({type(error).__name__})") from None
        answers.append((url, genesis.get("chainBinding") if isinstance(genesis, dict) else None, space))
    return answers


def _root_from_doors(space_id: Any, rpc_urls: Any, call: RpcCall | None, timeout: float, allow_insecure_http: bool,
                     refuse_private_hosts: bool, expect_chain_binding_hex: Any, deadline: _Deadline) -> str:
    _assert_ids(space_id)
    if expect_chain_binding_hex is not None and (not isinstance(expect_chain_binding_hex, str) or not _ROOT.fullmatch(expect_chain_binding_hex)):
        raise VerifiedFetchError("input", "expect_chain_binding_hex is 64 lower-case hex characters")
    urls = list(rpc_urls) if isinstance(rpc_urls, (list, tuple)) else []
    _door_hosts(urls, refuse_private_hosts)
    answers = _door_answers(space_id, urls, call, timeout, allow_insecure_http, deadline)
    first_url, first_binding, first_space = answers[0]
    for url, binding, space in answers:
        if not isinstance(binding, str) or binding != first_binding:
            raise VerifiedFetchError("root", f"{url} and {first_url} are not on one chain")
        if expect_chain_binding_hex is not None and binding != expect_chain_binding_hex:
            raise VerifiedFetchError("root", f"{url} is not on the chain expect_chain_binding_hex names")
        if not isinstance(space, dict):
            raise VerifiedFetchError("root", f"{url} knows no space {space_id}")
        if any(not isinstance(space.get(field), str) for field in _DOOR_FIELDS):
            raise VerifiedFetchError("root", f"{url} answered space {space_id} without its fields as text")
        if not _ROOT.fullmatch(space["manifestRootHex"]):
            raise VerifiedFetchError("root", f"{url} says space {space_id} anchors no root this client can read")
        for field in _DOOR_FIELDS:
            if space[field] != first_space[field]:
                raise VerifiedFetchError("root", f"{url} and {first_url} do not agree on the {field} of space {space_id}")
        if space["visibility"] != "public" or space["priceMinor"] != "0":
            raise VerifiedFetchError("root", f"space {space_id} is not public and free at {url}: only a public free space is read here")
    return first_space["manifestRootHex"]


def anchored_root(
    space_id: str,
    rpc_urls: Sequence[str],
    *,
    rpc_call: RpcCall | None = None,
    timeout: float = DEFAULT_TIMEOUT,
    deadline: float = DEFAULT_DEADLINE,
    allow_insecure_http: bool = False,
    refuse_private_hosts: bool = False,
    expect_chain_binding_hex: str | None = None,
) -> str:
    """The root a space anchors, as two chain doors on different hosts both say, with the space public and free on
    both. ``root`` when there are not two hosts, when they are not on one chain (or not on the chain
    ``expect_chain_binding_hex`` names), or when they disagree."""
    stage = ["root"]

    def run() -> str:
        _positive(timeout, "timeout")
        return _root_from_doors(space_id, rpc_urls, rpc_call, timeout, allow_insecure_http, refuse_private_hosts,
                                expect_chain_binding_hex, _Deadline(deadline))
    return _guarded(stage, run)


def _wire_get(url: str, cap: int, timeout: float) -> "tuple[int, bytes]":
    """One GET through :class:`Wire`, at most ``cap`` bytes. Refusals name the URL and the cap, never the answer."""
    parts = urllib.parse.urlsplit(url)
    origin = f"{parts.scheme}://{parts.netloc}"
    try:
        status, _headers, body = Wire(origin, timeout, cap).send("GET", parts.path, None, f"GET {parts.path}")
    except OutcomeUnknown as error:
        if "max_response_bytes" in str(error):
            raise VerifiedFetchError("oversized", f"{url} answered more than {cap} bytes, and was not read further") from None
        if "cut off" in str(error):
            raise VerifiedFetchError("truncated", f"{url} began to answer and broke off") from None
        raise VerifiedFetchError("transport", f"{url} gave no complete answer") from None
    except RpcError:
        raise VerifiedFetchError("transport", f"{url} could not be fetched") from None
    return status, body


def _get(http_get: HttpGet, url: str, cap: int, timeout: float, what: str, deadline: _Deadline) -> bytes:
    try:
        status, body = http_get(url, cap, deadline.budget(timeout))
    except VerifiedFetchError as error:
        if error.check == "transport" and deadline.left() <= 0:
            raise _past_deadline() from None
        raise
    except OSError as error:
        if deadline.left() <= 0:
            raise _past_deadline() from None
        raise VerifiedFetchError("transport", f"{what} could not be fetched from {url} ({type(error).__name__})") from None
    if deadline.left() <= 0:
        raise _past_deadline()
    if status != 200:
        raise VerifiedFetchError("transport", f"{url} answered {what} with HTTP {status}")
    if len(body) > cap:
        raise VerifiedFetchError("oversized", f"{what} from {url} ran past {cap} bytes")
    return body


def _checked_manifest(read: Callable[[str, int, str], bytes], space_id: str, root_hex: str, max_bytes: int) -> dict:
    body = read(f"/v1/space/{space_id}/{root_hex}", MANIFEST_MAX_BYTES, "the manifest")
    try:
        parsed = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, ValueError, RecursionError):
        raise VerifiedFetchError("manifest", "the keeper answered the manifest with something that is not JSON") from None
    manifest = parsed.get("manifest") if isinstance(parsed, dict) else None
    if not isinstance(manifest, dict):
        raise VerifiedFetchError("manifest", "the keeper's answer holds no manifest")
    if manifest.get("spaceId") != space_id:
        raise VerifiedFetchError("space", f"the keeper served a manifest of another space than {space_id}")
    count = hostless.safe_int(manifest.get("chunkCount"))
    if count is not None and count > hostless.chunk_count_for(max_bytes):
        raise VerifiedFetchError("oversized", f"the manifest claims {count} chunks, more than the {max_bytes} bytes this read takes can be")
    verdict = hostless.verify_manifest(manifest, root_hex)
    if not verdict["accepted"]:
        raise VerifiedFetchError("manifest", f"the manifest is not what space {space_id} anchors: {verdict['reason']}")
    shaped = {**manifest}
    for field in ("epoch", "chunkCount", "totalBytes"):
        shaped[field] = hostless.safe_int(manifest[field])
    return shaped


def _opened_chunk(read: Callable[[str, int, str], bytes], manifest: dict, space_id: str, root_hex: str, key: str, index: int) -> bytes:
    record = read(f"/v1/space/{space_id}/{root_hex}/{index}", hostless.RECORD_BYTES, f"chunk {index}")
    if len(record) != hostless.RECORD_BYTES:
        raise VerifiedFetchError("truncated", f"chunk {index} is {len(record)} bytes and a record is {hostless.RECORD_BYTES}", index)
    chunk = hostless.decode_record(record, manifest, index)
    proof = hostless.proof_for(manifest["chunkDigestsHex"], index)
    belongs = hostless.verify_chunk_against_root(chunk, proof, index, root_hex, manifest)
    if not belongs["accepted"]:
        raise VerifiedFetchError("chunk", f"chunk {index} of space {space_id} was refused: {belongs['reason']}", index)
    try:
        return hostless.open_chunk(chunk, key)
    except ValueError:
        raise VerifiedFetchError("open", f"chunk {index} of space {space_id} does not open under the public key, so it is not public content", index) from None


def verified_fetch(
    space_id: str,
    holder: str,
    *,
    root_hex: str | None = None,
    rpc_urls: Sequence[str] | None = None,
    max_bytes: int = hostless.CORONA_MAX_BUNDLE_BYTES,
    timeout: float = DEFAULT_TIMEOUT,
    deadline: float = DEFAULT_DEADLINE,
    allow_insecure_http: bool = False,
    refuse_private_hosts: bool = False,
    expect_chain_binding_hex: str | None = None,
    http_get: HttpGet | None = None,
    rpc_call: RpcCall | None = None,
) -> bytes:
    """The content of a public free space at a root, verified end to end, or a :class:`VerifiedFetchError`.

    ``timeout`` (20 s) bounds each request and ``deadline`` (120 s) the whole read, doors and keeper together."""
    stage = ["input"]

    def run() -> bytes:
        _assert_ids(space_id, root_hex)
        base = _holder_base(holder, allow_insecure_http, refuse_private_hosts)
        if hostless.safe_int(max_bytes) is None or max_bytes < 0:
            raise VerifiedFetchError("input", "max_bytes is a whole number of bytes")
        _positive(timeout, "timeout")
        if root_hex is None and rpc_urls is None:
            raise VerifiedFetchError("input", "a root is the caller's, or two chain doors'; it is never the keeper's, and neither was given")
        clock = _Deadline(deadline)
        root = root_hex
        if rpc_urls is not None:
            stage[0] = "root"
            anchored = _root_from_doors(space_id, rpc_urls, rpc_call, timeout, allow_insecure_http, refuse_private_hosts,
                                        expect_chain_binding_hex, clock)
            if root is not None and root != anchored:
                raise VerifiedFetchError("root", f"the chain doors say space {space_id} anchors another root than the one given")
            root = anchored
        return _read_within(stage, space_id, base, root, max_bytes, timeout, http_get or _wire_get, clock)
    return _guarded(stage, run)


def _read_within(stage: list[str], space_id: str, base: str, root_hex: str, max_bytes: int, timeout: float,
                 getter: HttpGet, clock: _Deadline) -> bytes:
    def read(path: str, cap: int, what: str) -> bytes:
        return _get(getter, f"{base}{path}", cap, timeout, what, clock)

    stage[0] = "manifest"
    manifest = _checked_manifest(read, space_id, root_hex, max_bytes)
    key = hostless.public_space_key(space_id)
    stage[0] = "chunk"
    frames = [_opened_chunk(read, manifest, space_id, root_hex, key, index) for index in range(manifest["chunkCount"])]
    stage[0] = "length"
    try:
        length = hostless.sealed_length(frames[0], manifest["chunkCount"])
    except ValueError:
        raise VerifiedFetchError("length", f"the sealed length of space {space_id} does not fit its chunks") from None
    if length > max_bytes:
        raise VerifiedFetchError("oversized", f"space {space_id} holds {length} bytes, more than the {max_bytes} this read takes")
    try:
        return hostless.reassemble(frames, {**manifest, "totalBytes": length})
    except ValueError:
        raise VerifiedFetchError("length", f"space {space_id} did not reassemble") from None


def verified_fetch_site(space_id: str, holder: str, **options: Any) -> "tuple[bytes, hostless.CoronaSite]":
    """:func:`verified_fetch` of a hostless site: the verified bundle and its unpacking. ``site`` when it is not one."""
    data = verified_fetch(space_id, holder, **options)
    try:
        return data, hostless.unpack_corona(data)
    except hostless.CoronaRefusal as error:
        raise VerifiedFetchError("site", f"space {space_id} holds content that is not a hostless site: {error}") from None


__all__: Sequence[str] = (
    "DEFAULT_DEADLINE", "MANIFEST_MAX_BYTES", "VerifiedFetchError", "anchored_root", "verified_fetch", "verified_fetch_site",
)
