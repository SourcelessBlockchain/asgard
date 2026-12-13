# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""A JSON-RPC client for a SourceLess node, over the standard library alone.

``http.client`` rather than ``requests``: this SDK already asks for one dependency it genuinely
cannot do without (OpenSSL, for Ed25519), and a second one for an HTTP POST would be a second
supply chain in exchange for nothing. The node's own door is ``POST /`` with a JSON-RPC 2.0 body.
It was ``urllib`` until 2026-12-01, whose defaults followed redirects, read proxies from the
environment and timed out per socket read; :class:`sourceless.transport.Wire` says what replaced
each.

WHAT THIS CLIENT REFUSES TO DO
------------------------------
It never sends a private key anywhere. Every write below signs locally and posts the finished
record; there is no method that takes a key and a destination and asks the node to do the rest,
because that method would be the whole of a custodial wallet.

It also refuses to sign for a node whose genesis it was not told to expect, when it was told to
expect one. A chain id is self-declared and separates nothing; the genesis hash is the network's
identity, and a hash learned from the node it is meant to protect you against is not a check.

WHAT IT PUBLISHES, AND HOW THAT IS KEPT HONEST
----------------------------------------------
:data:`METHODS` names every verb on the node's catalogue, and :meth:`Client.unsupported_methods`
asks a live node which of them it actually answers. That is not decoration. This SDK covered
**eight** of the catalogue until 2026-09-17 and covers all of it now, and the catalogue itself grew
by three while that was being written - so a count in prose goes stale and the tuple below does
not: ``tests/test_transport.py`` reads ``src/network/iris.ts`` and fails if the two disagree in
either direction.

**A node can be older than this SDK, and that is the ordinary case rather than the exception.**
Measured on two live nodes on 2026-09-17: one started before the four block reads landed published
**53** verbs and answered ``-32601`` to ``blockRange``; one restarted after them published **60**
and answered all four. Same chain id, same genesis, different surface - so a verb the node does not
have comes back as :class:`MethodNotFound` carrying the list the node published, rather than as a
generic refusal a caller has to guess at, and :meth:`Client.unsupported_methods` exists so a
start-up check costs one GET.
"""

from __future__ import annotations

import json
import time
import re
from typing import Any, Callable, Iterable, Mapping, NamedTuple, Sequence

from . import crypto, records
from .transport import (  # noqa: F401 - re-exported: these were always importable from here
    _AFTER_WRITE,
    DEFAULT_MAX_RESPONSE_BYTES,
    RPC_ID,
    MethodNotFound,
    NonceConflict,
    NotDelivered,
    OutcomeUnknown,
    RpcError,
    Wire,
    _check_endpoint,
    answer_of,
    get_refusal,
    is_state_write,
    redirect_refusal,
)

DEFAULT_ENDPOINT = "http://127.0.0.1:8083"

_ROOT_HEX = re.compile(r"[0-9a-f]{64}")
#: A governance proposal id: the first 32 hex characters of a sha256, as the node writes it.
_PROPOSAL_ID = re.compile(r"[0-9a-f]{32}")


class RecordsRootMismatch(Exception):
    """A records-root preimage that does not hash to the root it was checked against.

    Raised, never returned: the node sent a damaged preimage or a forged one, and a light client
    that read records out of it would be reading this node's word under a root it did not earn.
    ``expected_root_hex`` is the root it was held to - the caller's, when one was passed, otherwise
    the one the node sent beside it - and ``computed_root_hex`` is what the preimage hashes to.
    """

    def __init__(self, height: int, expected_root_hex: str, computed_root_hex: str, against: str):
        super().__init__(
            f"the records preimage for block {height} hashes to {computed_root_hex}, and {against} "
            f"is {expected_root_hex}. The node sent records that are not the ones the root commits "
            "to; nothing from this answer was returned."
        )
        self.height = height
        self.expected_root_hex = expected_root_hex
        self.computed_root_hex = computed_root_hex


class RecordsPreimage(NamedTuple):
    """A block's records-root preimage, already hashed to its root. ``preimage`` is canonical JSON."""

    height: int
    hash_hex: str
    records_root_hex: str
    preimage: str


class InclusionLatency(NamedTuple):
    """One node's inclusion-latency report: ``scope`` is ``"one-node"`` and ``note`` says why.

    ``latency`` is the node's report as it sent it, with ``lastHeight`` an ``int`` or ``None``.
    Each window's ``figures`` is a Measured: ``{"status": "unknown", "reason": ...}`` when no
    transaction this node held was sealed in it, never a zero standing in for no measurement.
    """

    scope: str
    note: str
    latency: dict


_PREIMAGE_FIELDS = ("height", "hashHex", "recordsRootHex", "preimage")


def _check_records_preimage(asked: int, answer: Any, expect_root_hex: str | None) -> RecordsPreimage | None:
    """A ``blockRecordsPreimage`` answer, typed and held to its root, or ``None`` where there is no block."""
    if answer is None:
        return None
    well_formed = isinstance(answer, Mapping) and all(isinstance(answer.get(name), str) for name in _PREIMAGE_FIELDS)
    if not well_formed or not answer["height"].isdigit():
        raise ValueError(
            f"the node answered blockRecordsPreimage for {asked} with something that is not a "
            f"records preimage: {json.dumps(answer)[:200]}"
        )
    if int(answer["height"]) != asked:
        raise ValueError(
            f"asked for the records preimage of block {asked} and the node answered for block "
            f"{answer['height']}"
        )
    computed = crypto.sha256_hex(answer["preimage"].encode("utf-8"))
    sent = answer["recordsRootHex"]
    if expect_root_hex is not None and computed != expect_root_hex:
        raise RecordsRootMismatch(asked, expect_root_hex, computed, "the records root this call was told to expect")
    if computed != sent:
        raise RecordsRootMismatch(asked, sent, computed, "the records root the node sent beside it")
    return RecordsPreimage(asked, answer["hashHex"], sent, answer["preimage"])


def _parse_inclusion_latency(answer: Any) -> InclusionLatency:
    """An ``inclusionLatency`` answer with its one height made an ``int``, or a refusal to guess at it."""
    latency = answer.get("latency") if isinstance(answer, Mapping) else None
    if not isinstance(latency, Mapping) or not isinstance(answer.get("scope"), str):
        raise ValueError(
            "the node answered inclusionLatency with something that is not an inclusion report: "
            f"{json.dumps(answer)[:200]}"
        )
    last = latency.get("lastHeight")
    return InclusionLatency(
        answer["scope"],
        answer.get("note", ""),
        {**latency, "lastHeight": None if last is None else int(last)},
    )

#: The largest run of blocks ``blockRange`` will answer with, whatever a caller asks for.
#:
#: The node's bound and not this client's: it is an unauthenticated public endpoint, and "how many
#: blocks would you like" is an amplifier where one small request buys an arbitrarily large answer.
#: Mirrored here so :class:`sourceless.follower.BlockFollower` can size its own loop without
#: discovering the ceiling by being clipped.
MAX_BLOCK_RANGE = 50

#: The ceiling ``spaceList`` clamps a ``limit`` to. Absent means the ceiling.
MAX_SPACE_ROWS = 64

#: Every verb the node's catalogue publishes, in the catalogue's own order.
#:
#: One vocabulary and no mapping table, which is the rule ``src/network/iris.ts`` states about its
#: own names. ``tests/test_transport.py`` asserts that each one has a method here and that this
#: client publishes nothing the catalogue does not - so a verb invented in this file, or a verb
#: renamed on the node, fails a test rather than a caller.
METHODS: tuple = (
    # reads
    "getStatus", "submissionReach", "parameters", "consensusSchedule", "genesis",
    "blockByHeight", "blockByHash", "blockRecordsPreimage", "blockRange", "transactionProof",
    "succinctCheckpoint", "addressHistory", "attestationRetention",
    "refusedRecords", "finalityConflicts",
    "balances", "nonce", "delegations", "transaction", "domainHolder", "domainOf", "findDomain",
    "wnft", "wnftSequence", "wnftAttribute",
    "contractNonce", "contractCatalog", "contractEvents", "contractStorage",
    "governanceState", "governanceProposal", "validatorRoll", "organisation", "collateralReserves", "bridgeAttestors",
    "validatorBonds", "seating", "committee", "seatStatus", "seatRoll",
    "accountAuthority", "zk13RingMembers", "zk13Standing",
    # compute
    "simulateCall",
    # writes
    "submitTransaction", "allocateDomain", "submitRegistration", "submitWnft", "submitGovernance",
    "submitCollateral", "submitCollateralVeto", "submitAttestorSuspension",
    "submitDomainBurn", "submitDomainRelinquish", "submitDomainLapseBurn",
    "submitWnftTransfer", "submitGefjon", "submitWrapRecord", "submitKeyRotation",
    "submitFenrir", "submitZk13Attestation",
    "deployContract", "callContract",
    # identity tenure
    "domainTenure",
    # hostless spaces: Oort, Arecibo, Roche and Perihelion
    "space", "spaceList", "spacesFor", "spaceRecords", "spaceHolders", "submitOortRecord",
    "spaceAnnounce", "spacePublish", "spaceFetch", "spaceManifest", "spaceChunk",
    "spaceDeliverEnvelope", "spaceEnvelope",
    # Occultation (STR.talk)
    "occultationInbox", "occultationThread", "occultationTranscript", "occultationPost",
    "occultationMayRead", "occultationNonce", "submitOccultationRecord", "occultationRekey",
    # Talaria, the STR.talk courier
    "courierStatus", "courierDeposit", "courierFetch", "courierAck",
    # STR.talk rooms and boards, held by a courier
    "talkRoomsStatus", "talkRoomList", "talkRoomRead", "talkRoomPost", "talkRoomHide",
    "talkBoardPost", "talkBoardRead",
    # Romer, this node's own inclusion meter
    "inclusionLatency",
    # Eggther, a follower's Ghost index, read only
    "ghostFollowerStatus", "ghostTransaction", "ghostEvents",
)

#: Where a transfer stands, by the ``transaction`` read's phase, when it has landed.
_LANDED = frozenset(("queued", "settled", "final"))

#: The longest wait a retry sleeps through. A node asking for longer is answered by stopping, with
#: the failure raised for the caller to schedule, rather than by a call that hangs for an hour.
_MAX_RETRY_WAIT_SECONDS = 60.0


class _DroppedForGood(RpcError):
    """The node says a transfer arrived and was dropped for good. An answer, and it carries the record."""

    def __init__(self, record: Mapping[str, Any], status: Mapping[str, Any]):
        super().__init__(
            -1,
            f"transfer {record['id']} was refused by this node after it arrived: "
            f"{status.get('reason') or 'no reason given'}. It was not re-posted",
            status,
        )
        self.record = record
        self.tx_id = record.get("id")


def _count_in(answer: Any, field: str) -> int | None:
    """A non-negative chain count from an answer, as a decimal string or an int; None otherwise."""
    value = answer.get(field) if isinstance(answer, Mapping) else None
    if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
        return value
    if isinstance(value, str) and re.fullmatch(r"[0-9]+", value):
        return int(value)
    return None


def _asked_wait(error: RpcError) -> float | None:
    """Seconds a refusal asked to be left alone, when it is one that asks for a wait; else None.

    A 429, or any refusal carrying ``retry_after_ms``: both say the call was not taken and when to
    come back. Every other refusal is an answer about the record and is not retried.
    """
    if error.retry_after_ms is not None:
        return max(0.0, float(error.retry_after_ms) / 1000)
    if error.http_status == 429:
        return 0.0
    return None


def _same_name(held: str, wanted: str) -> bool:
    """Whether two STR names are the same name, by the chain's own normal form."""
    try:
        return records.normalize_str_domain(held) == records.normalize_str_domain(wanted)
    except ValueError:
        return str(held).lower() == str(wanted).lower()


class Client:
    """One node, one endpoint.

    ``expect_genesis_hash_hex`` is the safety line worth setting in anything that moves value: the
    client refuses to sign for a node whose genesis does not match, so pointing a script at the
    wrong network fails loudly instead of producing signatures on a chain nobody meant to touch.
    It covers both chain bindings too: each must equal the pinned genesis, which is how the chain
    derives them, unless it is pinned separately with ``expect_chain_binding_hex`` or
    ``expect_identity_chain_binding_hex``.

    ``allow_insecure_http`` admits plain http to a host that is not this machine; see
    :func:`_check_endpoint` for why that is refused by default.

    ``timeout`` is how long ONE request may take in all, in seconds, from connecting to the last
    byte of the answer: a positive number. ``max_response_bytes`` is the largest answer read, 16 MiB
    unless set. No redirect is followed and no proxy is read from the environment; see
    :class:`sourceless.transport.Wire`.
    """

    def __init__(
        self,
        endpoint: str = DEFAULT_ENDPOINT,
        *,
        expect_genesis_hash_hex: str | None = None,
        expect_chain_binding_hex: str | None = None,
        expect_identity_chain_binding_hex: str | None = None,
        allow_insecure_http: bool = False,
        timeout: float = 15.0,
        max_response_bytes: int = DEFAULT_MAX_RESPONSE_BYTES,
    ):
        self.endpoint = endpoint.rstrip("/")
        _check_endpoint(self.endpoint, allow_insecure_http)
        self._wire = Wire(self.endpoint, timeout, max_response_bytes)
        self.timeout = self._wire.timeout
        self.max_response_bytes = self._wire.max_bytes
        self._expect = expect_genesis_hash_hex
        self._expect_binding = expect_chain_binding_hex
        self._expect_identity_binding = expect_identity_chain_binding_hex
        self._network: dict | None = None

    # -- transport ---------------------------------------------------------

    def call(self, method: str, params: Mapping[str, Any] | None = None) -> Any:
        """One JSON-RPC call. Named parameters only, because the door takes no others.

        A public API whose arguments are an array is one where inserting a parameter silently
        re-reads every existing caller's third argument as its fourth, so the node publishes names
        and this sends names.
        """
        # Built before anything is opened, and said plainly when it cannot be: a value JSON cannot
        # write is the caller's, and no request exists yet for a transport error to be about.
        try:
            body = json.dumps(
                {"jsonrpc": "2.0", "id": RPC_ID, "method": method, "params": dict(params or {})}
            ).encode("utf-8")
        except (TypeError, ValueError) as error:
            raise TypeError(
                f"the parameters of {method} cannot be written as JSON: {error}. A chain integer "
                "goes on the wire as a decimal string. Nothing was sent"
            ) from error
        status, headers, raw_bytes = self._wire.send("POST", "", body, method, params)
        if 300 <= status < 400:
            said = redirect_refusal(self.endpoint, method, status, headers)
            if is_state_write(method):
                raise OutcomeUnknown(self.endpoint, method, said, http_status=status, params=params)
            raise RpcError(-1, said, http_status=status)

        try:
            raw = raw_bytes.decode("utf-8")
            answer = json.loads(raw)
        except UnicodeDecodeError:
            raise OutcomeUnknown(
                self.endpoint,
                method,
                f"{self.endpoint} answered bytes that are not UTF-8 text, so not JSON-RPC",
                http_status=status,
                params=params,
            ) from None
        except ValueError:
            # A body that is not JSON is almost always a proxy, a captive portal or an HTML error
            # page, and "Expecting value: line 1 column 1" tells a caller nothing about which.
            # The first line of what actually arrived does. It is an UNKNOWN outcome rather than a
            # refusal: a proxy's error page can arrive after the node behind it accepted the write.
            raise OutcomeUnknown(
                self.endpoint,
                method,
                f"{self.endpoint} answered something that is not JSON-RPC. The first 120 bytes "
                f"were: {raw[:120]!r}. This is usually a proxy or a wrong port, not the chain",
                params=params,
            ) from None

        claimed = answer.get("id") if isinstance(answer, Mapping) else None
        if claimed is not None and not (type(claimed) is int and claimed == RPC_ID):
            # A proxy or a pooled connection answering some other request. `null` is allowed: the
            # protocol answers with it when it could not read the request's id at all.
            raise OutcomeUnknown(
                self.endpoint,
                method,
                f"{self.endpoint} answered with JSON-RPC id {json.dumps(claimed)[:40]}, and this request "
                f"carried id {RPC_ID}, so the answer is not about this request",
                http_status=status,
                params=params,
            )

        return answer_of(self.endpoint, method, answer, status, headers, params)

    def _get(self, path: str) -> Any:
        """A GET route. Two of them exist and neither takes a body.

        Held to the same deadline, size limit and refusal of redirects as :meth:`call`.
        """
        label = f"GET {path}"
        status, headers, raw_bytes = self._wire.send("GET", path, None, label)
        if 300 <= status < 400:
            raise RpcError(-1, redirect_refusal(self.endpoint, label, status, headers), http_status=status)
        if not 200 <= status < 300:
            # The body is kept: `/ready`'s 503 says why the node is not ready, and that sentence is
            # the part a caller can act on.
            raise get_refusal(path, status, raw_bytes.decode("utf-8", errors="replace"), headers)
        try:
            return json.loads(raw_bytes.decode("utf-8"))
        except ValueError as error:
            raise OutcomeUnknown(self.endpoint, label, f"{label} answered something that is not JSON: {error!r}") from None

    def health(self) -> dict:
        """Liveness. Asks the chain nothing at all, so a probe cannot drive it."""
        return self._get("/health")

    def rpc_index(self) -> dict:
        """The node's own method catalogue, with the cost class and parameters of each."""
        return self._get("/rpc")

    def published_methods(self) -> tuple:
        """Which verbs this node says it answers, from ``GET /rpc``."""
        index = self.rpc_index()
        listed = index.get("methods") if isinstance(index, Mapping) else None
        if not isinstance(listed, list):
            raise RpcError(-1, f"{self.endpoint} did not publish a method catalogue at /rpc")
        return tuple(str(entry.get("name")) for entry in listed if isinstance(entry, Mapping))

    def unsupported_methods(self) -> tuple:
        """Which of :data:`METHODS` this node does NOT answer. Empty is the good answer.

        Worth calling once at start-up in anything that depends on a verb added recently. The four
        block reads are the live example: they exist in the chain's source and a node started
        before they landed does not have them, so an indexer built on them fails at the first poll
        with ``-32601`` unless it asked first.
        """
        published = set(self.published_methods())
        return tuple(name for name in METHODS if name not in published)

    # -- the network -------------------------------------------------------

    def network(self) -> dict:
        """The genesis hash, chain id and chain bindings, fetched once and pinned.

        Checked against ``expect_genesis_hash_hex`` on the first call rather than on every one:
        a node cannot change its genesis while running, and a client that re-asked would be
        trusting the answer it is meant to be checking.

        **The pin covers the bindings, and it used to cover only the genesis.** A Gefjon grant, a
        key rotation and a contract authorization are signed against ``chainBinding``, which the
        same node answered unchecked - so a node reporting the right genesis and a foreign binding
        was handed signatures valid somewhere else. Both bindings must now equal their pin, and
        when only a genesis is pinned they must equal it: the chain derives them from the genesis
        hash (``src/core/blockchain.ts`` builds its ledgers with ``this.genesisHashHex``).
        """
        if self._network is None:
            answered = self.call("genesis")
            genesis = answered.get("genesisHashHex") if isinstance(answered, Mapping) else None
            if not isinstance(genesis, str) or len(genesis) != 64:
                raise RpcError(-1, f"{self.endpoint} did not answer with a genesis hash")
            if self._expect is not None and self._expect != genesis:
                raise RpcError(
                    -1,
                    f"refusing to sign for {self.endpoint}: it says its genesis is {genesis}, and "
                    f"this client was told to expect {self._expect}",
                )
            self._check_binding(
                "chainBinding", answered.get("chainBinding"), self._expect_binding,
                "expect_chain_binding_hex",
            )
            self._check_binding(
                "identityChainBinding",
                answered.get("identityChainBinding") or answered.get("chainBinding"),
                self._expect_identity_binding,
                "expect_identity_chain_binding_hex",
            )
            self._network = dict(answered)
        return self._network

    def _check_binding(self, name: str, value: Any, pinned: str | None, option: str) -> None:
        """One binding against its own pin, or against the genesis pin when it has none of its own."""
        expected = pinned if pinned is not None else self._expect
        if expected is None or value == expected:
            return
        source = (
            f"the pinned genesis {expected}, which is what this chain derives it from. If a chain "
            f"really separates the two, pin it by name with {option}="
            if pinned is None
            else f"{expected}, the value pinned with {option}"
        )
        raise RpcError(
            -1,
            f"refusing to sign for {self.endpoint}: its {name} is {value!r}, and this client "
            f"expected {source}",
        )

    def genesis_hash_hex(self) -> str:
        return str(self.network()["genesisHashHex"])

    def chain_id(self) -> int:
        return int(self.network()["chainId"])

    def chain_binding(self) -> str:
        """The binding a transfer, a rotation and a delegation sign against."""
        return str(self.network()["chainBinding"])

    def identity_chain_binding(self) -> str:
        """The binding an identity record signs against.

        A second field rather than a reuse of ``chainBinding``, and both are read from the node
        rather than assumed equal: they are the same hash on every chain built so far, and a
        client that hard-coded that equality would sign for the wrong one the first time a chain
        separated them - which is the entire reason the node publishes two names.
        """
        return str(self.network().get("identityChainBinding") or self.network()["chainBinding"])

    # -- reads: the chain --------------------------------------------------

    def status(self) -> dict:
        """Chain id, height, head hash, pending count, and whether a write here reaches anybody."""
        return self.call("getStatus")

    def submission_reach(self) -> dict:
        """Whether a record submitted here leaves this node, and when it does not, why not.

        A ``Measured`` and not a boolean, because the answer a caller needs is not yes/no but "no,
        and here is why". A client that read success from ``submitTransaction`` alone would report
        a transfer as sent when it went no further than one process.
        """
        return self.call("submissionReach")

    def parameters(self) -> dict:
        """The consensus parameters actually in force, governed values included."""
        return self.call("parameters")

    def consensus_schedule(self) -> dict:
        """The consensus rule schedule THIS node holds, as the node sent it.

        Every activation with its height and source (the realm's genesis, or a ``schedule-rules``
        vote with the proposal and the block that enacted it, or ``unknown`` with the node's reason
        when it cannot trace one), the version at the head, the next activation or ``None``, and the
        versions the node's build refuses to schedule as incomplete. Heights are decimal strings.
        One node's view: ask more than one before relying on it.
        """
        return self.call("consensusSchedule", {})

    def height(self) -> int:
        """The head height, as an integer. The node answers it as a decimal string."""
        return int(self.status()["chainHeight"])

    # -- reads: blocks -----------------------------------------------------

    def block_by_height(self, height: int) -> dict | None:
        """One block, whole. ``None`` past the head, because polling for the next is not an error.

        Whole rather than assembled from six other reads: a caller that reassembles a block will
        reassemble it differently from the node and then disagree with it about a hash. The block
        is the unit the chain commits to, so it is the unit this answers with.
        """
        return self.call("blockByHeight", {"height": str(int(height))})

    def block_by_hash(self, hash_hex: str) -> dict | None:
        """One block, by hash. Linear on the node and deliberately not indexed - ask once."""
        return self.call("blockByHash", {"hashHex": hash_hex})

    def block_records_preimage(
        self, height: int, *, expect_records_root_hex: str | None = None
    ) -> RecordsPreimage | None:
        """The exact string a block's records root is the sha256 of, checked before it is returned.

        For a light client that verified a header itself and wants the records under it - Fenrir
        bonds, presence, governance - without taking this node's word for them. Pass the root from
        that header as ``expect_records_root_hex`` and the preimage is believed only if it hashes
        to it. Without one, the preimage is still checked against the root the node sent beside
        it, which catches a damaged answer and not a consistent lie: the node wrote both.

        ``None`` when the node holds no block there - past its head, or a height it pruned and
        cannot read back from an archive; the node does not say which. The preimage is canonical
        JSON: ``json.loads`` it after this returns, never before. A preimage that does not hash to
        the root raises :class:`RecordsRootMismatch`, and nothing from the answer is returned.
        """
        if expect_records_root_hex is not None and not _ROOT_HEX.fullmatch(str(expect_records_root_hex)):
            raise TypeError("expect_records_root_hex, when given, must be 64 lowercase hex characters")
        asked = int(height)
        answer = self.call("blockRecordsPreimage", {"height": str(asked)})
        return _check_records_preimage(asked, answer, expect_records_root_hex)

    def block_range(self, from_height: int, count: int = 20) -> dict:
        """A bounded run of blocks, and where to ask from next.

        ``nextHeight`` is the node's answer and not arithmetic the caller should do: an indexer
        that computes it itself computes it wrong at exactly one boundary, the head. ``None``
        there means caught up.

        ``count`` is clamped by the NODE at :data:`MAX_BLOCK_RANGE`; asking for more is not an
        error and is not a promise.
        """
        return self.call("blockRange", {"fromHeight": str(int(from_height)), "count": int(count)})

    def transaction_proof(self, tx_id: str) -> dict | None:
        """A Merkle proof that a transaction is in a block, with the header root to check it.

        The root comes with it deliberately: a verifier that had to fetch the block to get the
        root would have saved nothing by asking for a proof.
        """
        return self.call("transactionProof", {"txId": tx_id})

    def succinct_checkpoint(self) -> dict:
        """This node's Urd checkpoint: the constant-size recursive proof over its whole chain.

        A light client that folded the chain for itself compares its own proof against this one at
        the same height in a single 32-byte comparison - a diagnostic cross-check, not a thing to
        trust on its own.
        """
        return self.call("succinctCheckpoint", {})

    def address_history(self, address: str, depth: int | None = None) -> dict:
        """Transfers touching an address, newest first - what it RECEIVED, not only what it sent.

        Scans at most the recent-block window, so the answer carries ``reachedGenesis``: false
        means "not in the last N blocks", never "nothing ever arrived".
        """
        params = {"address": address} if depth is None else {"address": address, "depth": int(depth)}
        return self.call("addressHistory", params)

    def attestation_retention(self, height: int) -> dict:
        """What the attestation set for a height IS, not merely how long it is kept.

        The answer to "the array was empty and nothing told me whether nobody signed or this node
        stopped holding them".
        """
        return self.call("attestationRetention", {"height": str(int(height))})

    def refused_records(self) -> list:
        """Records this node considered and did not seal, each with the reason.

        The answer to "it was accepted and nothing happened". A write is accepted at the door
        when it is well formed and signed; whether it can be APPLIED is decided later against
        state the door never looked at, and until this verb existed that reason went into a
        private array on the node and stayed there.

        Scoped to the node you asked. A refusal here is what THIS node decided, and another
        node may have sealed the same record perfectly well.
        """
        answer = self.call("refusedRecords", {})
        if isinstance(answer, dict):
            return answer.get("refused") or []
        return answer if isinstance(answer, list) else []

    def finality_conflicts(self, limit: int | None = None) -> dict:
        """Branches this node recorded crossing below its depth line, newest first, one bounded page.

        ``wouldHaveWon`` on an entry is a branch fork choice ranked above this node's chain: on a
        chain whose finality is depth alone, payments in the blocks it rewrote may be undone. The
        page carries ``total`` and ``wouldHaveWon`` over everything held, so a short page is not a
        short record.
        """
        return self.call("finalityConflicts", {} if limit is None else {"limit": int(limit)})

    # -- reads: accounts ---------------------------------------------------

    def balances(self, address: str) -> dict:
        """All seven ledgers for one address, with the rule each imposes, and both nonces.

        The rules are worth reading rather than skipping: CCOS answers
        ``requiresPurpose: 'financial'``, and a transfer on that ledger marked ``transfer`` is
        refused. WNFT answers ``transferable: false`` and is not movable by a holder at all.
        """
        return self.call("balances", {"address": address})

    def nonce(self, address: str) -> dict:
        """Three numbers: settled, the one the NEXT signature must carry, and how many are queued.

        Sign against ``next``. Signing against ``settled`` produces a transaction the node refuses
        the moment this account has anything else in flight.
        """
        return self.call("nonce", {"address": address})

    def next_nonce(self, address: str) -> int:
        return int(self.nonce(address)["next"])

    def account_authority(self, address: str) -> dict:
        """Where an account authority is now, and the rotation index the next rotation must carry.

        The one read that answers *is this address still the account*: after a key rotation the old
        address is retired chain-wide, and a client that kept sending to it would be crediting
        nothing to nobody.
        """
        return self.call("accountAuthority", {"address": address})

    def zk13_ring_members(self, limit: int | None = None, after: str | None = None) -> dict:
        """A page of the proved holders a ZK13 ring may name, ascending by public key.

        ``after`` is the ``next`` of the previous page. Holders whose key chain state does not hold
        are counted by reason in ``unlisted`` and never listed.
        """
        params: dict = {}
        if limit is not None:
            params["limit"] = int(limit)
        if after is not None:
            params["after"] = after
        return self.call("zk13RingMembers", params)

    def zk13_standing(self, proposal_id: str, key_image_hex: str | None = None) -> dict:
        """Whether a proposal is live, and given a key image, whether it is spent on that proposal."""
        params = {"proposalId": proposal_id}
        if key_image_hex is not None:
            params["keyImageHex"] = key_image_hex
        return self.call("zk13Standing", params)

    def transaction(self, tx_id: str) -> dict:
        """Where a transfer got to. ``unknown`` is an answer and is NOT ``rejected``."""
        return self.call("transaction", {"txId": tx_id})

    def delegations(self, master: str | None = None, delegate: str | None = None) -> list:
        """Live Gefjon spending authorities, with how much of each cap this window has left."""
        params: dict[str, Any] = {}
        if master is not None:
            params["master"] = master
        if delegate is not None:
            params["delegate"] = delegate
        return self.call("delegations", params)

    # -- reads: identity ---------------------------------------------------

    def domain_holder(self, domain: str) -> str | None:
        """Who holds an STR.domain, or ``None`` if nobody does.

        The node answers ``{"domain": ..., "holder": ... | null}`` -- it echoes the question
        back with the answer, which is right for a public endpoint. This method used to return
        that dict while annotating it ``str | None``, so every answer was truthy: a caller
        writing ``if client.domain_holder(name) is None: claim(name)`` never claimed, and one
        writing ``if client.domain_holder(name):`` read "held" for every free name on the chain.

        Unwrapped here rather than left to the caller, because the failure was silent and in the
        direction that has a wallet cheerfully re-claim a name somebody else owns. It is now
        pinned by ``tests/test_transport.py``, which is the check that was missing when the bug
        shipped: the SDK had no transport test at all, so no wire shape in it was verified.

        ``None`` cannot tell *free* from *booked*, *in burn cooldown* or *barred to you* - use
        :meth:`find_domain` before spending a claim on a name.
        """
        answer = self.call("domainHolder", {"domain": domain})
        if isinstance(answer, Mapping):
            holder = answer.get("holder")
            return holder if isinstance(holder, str) else None
        # A bare string would mean the node is older than the wrapper. Accept it rather than
        # crash, because a client that refuses to talk to an older node is a worse failure than
        # one that reads its answer.
        return answer if isinstance(answer, str) else None

    def domain_of(self, address: str) -> str | None:
        """The name an ADDRESS holds, or ``None``. The inverse of :meth:`domain_holder`.

        A client used to know a name because it had claimed it. That stopped being enough when
        the chain began deriving names on an account's first spend: a derived name is claimed
        through no wallet, so nothing local holds it and only the chain can answer.

        Unreadable is not "no name". A client that reads a malformed answer as an absence tells
        a holder they are nameless and invites them to buy a second name they cannot have.
        """
        answer = self.call("domainOf", {"address": address})
        if isinstance(answer, Mapping):
            domain = answer.get("domain")
            return domain if isinstance(domain, str) else None
        return answer if isinstance(answer, str) else None


    def find_domain(self, domain: str, address: str | None = None, suggest: bool = False) -> dict:
        """The whole standing of a name: available, booked, held, in cooldown, or barred to you.

        This is the read to make before claiming, because a ``None`` from :meth:`domain_holder`
        cannot tell those apart, and three of the five mean *do not spend a claim here*.
        ``suggest`` is off by default so the node's bounded scan is paid for only by a caller that
        asked for it.
        """
        params: dict[str, Any] = {"domain": domain}
        if address is not None:
            params["address"] = address
        if suggest:
            params["suggest"] = True
        return self.call("findDomain", params)

    def wnft(self, wnft_id: str) -> dict | None:
        """A wNFT as the chain holds it: entries, versions, slaves and the lock."""
        return self.call("wnft", {"wnftId": wnft_id})

    def wnft_sequence(self, wnft_id: str) -> int:
        """The next sequence number an identity record must carry."""
        answer = self.call("wnftSequence", {"wnftId": wnft_id})
        return int(answer["sequence"]) if isinstance(answer, Mapping) else int(answer)

    def wnft_attribute(self, wnft_id: str, key: str) -> dict | None:
        """The active value of a PUBLIC attribute. A private entry is a commitment, never opened."""
        return self.call("wnftAttribute", {"wnftId": wnft_id, "key": key})

    def organisation(self, domain: str) -> dict:
        """An organisation and its departments. A department is NOT a signer."""
        return self.call("organisation", {"domain": domain})

    def domain_tenure(self, domain: str) -> Any:
        """Who holds a proved STR.domain now, since when, and whether it is being given up.

        What a reader needs to tell an identity attribute written in this holder's tenure from
        one a previous holder wrote.
        """
        return self.call("domainTenure", {"domain": domain})

    # -- reads: contracts --------------------------------------------------

    def contract_nonce(self, caller: str) -> int:
        """The next call nonce a contract authorization must sign over, queued records included.

        A different counter from :meth:`next_nonce`, and mixing them is the mistake this method
        exists to prevent: a transfer nonce in a call authorization produces *nonce N is not the
        expected M* with two numbers a caller has no way to tell apart by looking.
        """
        answer = self.call("contractNonce", {"caller": caller})
        return int(answer["nonce"]) if isinstance(answer, Mapping) else int(answer)

    def contract_catalog(self, address: str) -> Any:
        """The callable ABI of a deployed contract."""
        return self.call("contractCatalog", {"address": address})

    def contract_events(
        self, address: str, after: int | None = None, limit: int | None = None
    ) -> dict:
        """One page of a contract's retained event feed, oldest first, after the sequence cursor.

        Paged and clamped by the DOOR: at most 256 events and 1 MiB of rows. The answer says which
        cap it hit (``clamped``), how many events the node retains and has dropped, and ``next``,
        the cursor to pass as ``after`` for the following page (None when nothing remains).
        """
        params: dict[str, Any] = {"address": address}
        if after is not None:
            params["after"] = int(after)
        if limit is not None:
            params["limit"] = int(limit)
        return self.call("contractEvents", params)

    def contract_storage(
        self, address: str, after: str | None = None, limit: int | None = None
    ) -> dict:
        """One page of a contract's storage slots in key byte order, after the key cursor.

        Paged and clamped by the DOOR: at most 512 slots and 1 MiB of rows. Each entry is
        ``{key, value}``; chain integers arrive as decimal strings. ``next`` is the key to pass as
        ``after`` for the following page (None when nothing remains).
        """
        params: dict[str, Any] = {"address": address}
        if after is not None:
            params["after"] = str(after)
        if limit is not None:
            params["limit"] = int(limit)
        return self.call("contractStorage", params)

    def simulate_call(
        self, address: str, function_name: str, caller: str, args: Sequence[Any] = ()
    ) -> Any:
        """Runs a call against current state and commits nothing. Gas-bounded.

        **Not a promise.** State may move before a queued call is sealed, so a simulation that
        succeeded is evidence and not a receipt.
        """
        return self.call(
            "simulateCall",
            {
                "address": address,
                "functionName": function_name,
                "caller": caller,
                "args": records.ares_args_to_wire(args),
            },
        )

    # -- reads: governance and the bridge ----------------------------------

    def governance_state(self) -> dict:
        """The parameters in force and the assembly that decides them."""
        return self.call("governanceState")

    def governance_proposal(self, proposal_id: str) -> dict | None:
        """One governance proposal by its id, from chain state.

        Its text (the title, held in full) and typed action, its status, the tally of its stored
        ballots, and its timelock state at the head. A proposal passed by turnout at the close of its
        window reads ``cannot-execute-no-timelock-start``. ``None`` when no proposal has that id. An
        id that is not 32 lowercase hex characters is refused here, before anything is sent, as the
        node would refuse it.
        """
        if not isinstance(proposal_id, str) or not _PROPOSAL_ID.fullmatch(proposal_id):
            raise TypeError("proposal_id must be a governance proposal id: 32 lowercase hex characters")
        return self.call("governanceProposal", {"proposalId": proposal_id})

    def validator_roll(self) -> dict:
        """The Einherjar roll at the head, with every admission, eviction and suspension.

        Not always the seated set: under the bond-driven rule a bonded seat is seated and is on no
        roll. See :meth:`seating`.
        """
        return self.call("validatorRoll")

    def validator_bonds(self) -> dict:
        """How much of the roll a slash can reach: bonded, unbonded (not slashable), unbonding."""
        return self.call("validatorBonds")

    def seating(
        self, height: int | None = None, after: str | None = None, limit: int | None = None
    ) -> dict:
        """The seated set at a height (the head when none is given), in rotation order.

        Each seat is marked genesis and bonded. A page: pass the answer's ``next`` as ``after`` for
        the following one. ``known: False`` means "this node does not know", never "nobody".
        """
        params: dict = {}
        if height is not None:
            params["height"] = str(int(height))
        if after is not None:
            params["after"] = after
        if limit is not None:
            params["limit"] = int(limit)
        return self.call("seating", params)

    def committee(self, height: int | None = None) -> dict:
        """The Domr committee at a height (the head when none is given), with its threshold.

        ``active: False`` and an empty member list while the bond-driven rule is not in force.
        """
        return self.call("committee", {} if height is None else {"height": str(int(height))})

    def seat_status(self, address: str) -> dict:
        """One address against the seat questions at the head. A null field carries its reason."""
        return self.call("seatStatus", {"address": address})

    def seat_roll(self, seat: str | None = None, after: str | None = None, limit: int | None = None) -> dict:
        """The seats the signed seat roll admits above the genesis seats (rule version 8), as sent.

        Each seat's pool, earning class, payee, seal key fingerprint, state (pending, seated,
        excluded or retired) and the epoch it holds from. One seat by ``seat``, or a page from
        ``after`` (the previous page's ``next``), clamped by the door. Below rule version 8 the roll
        is empty and ``reason`` says why. One node's view.
        """
        params: dict = {}
        if seat is not None:
            params["seat"] = seat
        if after is not None:
            params["after"] = after
        if limit is not None:
            params["limit"] = int(limit)
        return self.call("seatRoll", params)

    def collateral_reserves(self) -> Any:
        """Reserves held against minted $TR, so a holder can check the peg themselves."""
        return self.call("collateralReserves")

    def bridge_attestors(self) -> list:
        """The keys this chain's genesis authorises to mint $TR. An empty list is a real answer."""
        return self.call("bridgeAttestors")

    # -- reads: hostless spaces and Occultation ----------------------------

    def space(self, space_id: str) -> dict | None:
        """One hostless space as the chain holds it. Public chain state; no signature is asked."""
        return self.call("space", {"spaceId": space_id})

    def space_list(self, limit: int | None = None, after: str | None = None) -> Any:
        """One page of the hostless spaces this chain holds, in chain order.

        ``after`` is the previous page's ``next``. Clamped by the DOOR at :data:`MAX_SPACE_ROWS`.
        Says nothing about content: the chain never sees a chunk.
        """
        params: dict[str, Any] = {}
        if limit is not None:
            params["limit"] = int(limit)
        if after is not None:
            params["after"] = str(after)
        return self.call("spaceList", params)

    def spaces_for(
        self, reader: Mapping[str, Any], limit: int | None = None, after: str | None = None
    ) -> Any:
        """The spaces that name one reader - ``{"kind": "address"|"domain", "id": ...}``.

        As creator or on a grant, from the registry index rather than a scan, paged like
        :meth:`space_list`. Each row says the role, any lapse height and whether the grant has
        lapsed. Public chain state, so no signature is asked for.
        """
        if not isinstance(reader, Mapping):
            raise TypeError(
                'spaces_for takes a reader mapping, {"kind": "address" | "domain", "id": ...}. '
                "Nothing was sent"
            )
        params: dict[str, Any] = {"reader": dict(reader)}
        if limit is not None:
            params["limit"] = int(limit)
        if after is not None:
            params["after"] = str(after)
        return self.call("spacesFor", params)

    def space_records(self, space_id: str) -> Any:
        """The creator-signed Oort records that built a space, so a reader can replay them itself."""
        return self.call("spaceRecords", {"spaceId": space_id})

    def space_holders(self, space_id: str, chunks: int | None = None, who_holds: bool | None = None) -> Any:
        """Which nodes this node believes hold a space, from its own Arecibo index.

        With ``chunks``, also whether a version of that many chunks would be kept here now - the
        question a publisher asks before sending anything. With ``who_holds=True``, a node that runs
        ``--who-holds`` also asks its peers about a public space now and says whether it did; that
        is priced as a write and limited per caller. An older node ignores it.
        """
        params: dict[str, Any] = {"spaceId": space_id}
        if chunks is not None:
            params["chunks"] = int(chunks)
        if who_holds is not None:
            if not isinstance(who_holds, bool):
                raise ValueError(f"who_holds is True or False, not {who_holds!r}")
            params["whoHolds"] = who_holds
        return self.call("spaceHolders", params)

    def space_announce(self, request: Mapping[str, Any], beacon: Mapping[str, Any]) -> Any:
        """A creator-signed beacon. Refused unless the creator signed it and the space is public."""
        return self.call("spaceAnnounce", {"request": dict(request), "beacon": dict(beacon)})

    def space_publish(
        self, request: Mapping[str, Any], manifest: Mapping[str, Any], chunk: Mapping[str, Any]
    ) -> Any:
        """One sealed chunk into this node's store. No key crosses this door, in either direction."""
        return self.call(
            "spacePublish",
            {"request": dict(request), "manifest": dict(manifest), "chunk": dict(chunk)},
        )

    def space_fetch(self, request: Mapping[str, Any]) -> Any:
        """Asks the holders Arecibo named for a whole epoch. Returns a verdict, not the content."""
        return self.call("spaceFetch", {"request": dict(request)})

    def space_manifest(
        self,
        request: Mapping[str, Any],
        epoch: int | None = None,
        chunks: int | None = None,
        root_hex: str | None = None,
        prove_nonce_hex: str | None = None,
    ) -> Any:
        """What this node holds of a space and which chunks are missing. Priced as a write.

        With ``chunks``, the space's creator is also told whether a version of that many would be
        kept, and what they use of their share. With ``root_hex``, the version under that content
        root, from every version the node still holds, or null; the node echoes the root. With
        ``prove_nonce_hex``, a node of this build also signs a proof of the pieces that nonce fixes
        (``proof``), or answers ``proof: null`` and why (``busy`` past its budget). An older node
        ignores both and answers its current version.
        """
        params: dict[str, Any] = {"request": dict(request)}
        if epoch is not None:
            params["epoch"] = int(epoch)
        if chunks is not None:
            params["chunks"] = int(chunks)
        if root_hex is not None:
            if not isinstance(root_hex, str) or not _ROOT_HEX.fullmatch(root_hex):
                raise ValueError(f"root_hex is a content root, 64 lowercase hex characters, not {root_hex!r}")
            params["rootHex"] = root_hex
        if prove_nonce_hex is not None:
            if not isinstance(prove_nonce_hex, str) or not _ROOT_HEX.fullmatch(prove_nonce_hex):
                raise ValueError(f"prove_nonce_hex is a 32-byte nonce, 64 lowercase hex characters, not {prove_nonce_hex!r}")
            params["prove"] = {"nonceHex": prove_nonce_hex}
        return self.call("spaceManifest", params)

    def space_chunk(self, request: Mapping[str, Any], epoch: int, index: int) -> Any:
        """One sealed chunk and its Merkle proof. Ciphertext only; the space key is never here."""
        return self.call(
            "spaceChunk", {"request": dict(request), "epoch": int(epoch), "index": int(index)}
        )

    def space_deliver_envelope(self, envelope: Mapping[str, Any]) -> Any:
        """Leaves a Perihelion key envelope on this holder, for ONE reader to fetch.

        The space key wrapped to that reader's KEM public key and signed by the space's creator.
        The node cannot open it, and a validator seat keeps none. Refused unless the signature is
        the creator's and the chain admits the reader.
        """
        return self.call("spaceDeliverEnvelope", {"envelope": dict(envelope)})

    def space_envelope(self, request: Mapping[str, Any]) -> Any:
        """The key envelope this holder keeps for the reader who signed ``request``, or None and why.

        Only the reader's own KEM secret opens it. Priced as a write: it costs a signature check.
        """
        return self.call("spaceEnvelope", {"request": dict(request)})

    def occultation_inbox(self, domain: str) -> dict | None:
        """A participant's published inbox key - the hybrid KEM public key a sender seals to."""
        return self.call("occultationInbox", {"domain": domain})

    def occultation_thread(self, thread_id: str) -> dict | None:
        """A thread as the chain holds it: head, key epoch, opener and members."""
        return self.call("occultationThread", {"threadId": thread_id})

    def occultation_transcript(
        self, thread_id: str, from_index: int | None = None, limit: int | None = None
    ) -> dict | None:
        """A page of a thread's transcript index. **Commitments only.**

        The chain holds no message body, so neither does this: each row is a position, a sender,
        an epoch, a commitment, the head it extended, the height it landed at, and the readers who
        signed a receipt for it. Paged and clamped by the DOOR and not by the caller - a thread's
        post count is unbounded - and the answer says what it clamped to and whether more remain.
        """
        params: dict[str, Any] = {"threadId": thread_id}
        if from_index is not None:
            params["from"] = int(from_index)
        if limit is not None:
            params["limit"] = int(limit)
        return self.call("occultationTranscript", params)

    def occultation_post(self, thread_id: str, commitment_hex: str) -> dict | None:
        """One post as the chain holds it, and the readers who signed for it.

        A receipt says a reader who MAY read was willing to sign for the message. It is not proof
        of delivery, which no chain can see, and a client that presented it as one would be
        telling a sender something nobody knows.
        """
        return self.call(
            "occultationPost", {"threadId": thread_id, "commitmentHex": commitment_hex}
        )

    def occultation_may_read(self, thread_id: str, reader: str, epoch: int) -> dict | None:
        """Whether a domain may read a thread AT A GIVEN KEY EPOCH, and the reason either way.

        Asked about an epoch and not about the present, because a message belongs to the epoch it
        was written under: a reader admitted today cannot read what was sealed before they were,
        and one revoked today could read what came before.
        """
        return self.call(
            "occultationMayRead",
            {"threadId": thread_id, "reader": reader, "epoch": int(epoch)},
        )

    def occultation_nonce(self, address: str) -> Any:
        """The highest Occultation nonce a signer has SETTLED, or ``None`` for a new signer.

        Settled and not pending: a client producing several records before the next block counts
        up locally from this.
        """
        return self.call("occultationNonce", {"address": address})

    def occultation_rekey(self, thread_id: str, epoch: int) -> Any:
        """The wrap commitment per participant a thread epoch's open or rekey record carried.

        With the height and block it landed in, from a NODE-LOCAL index and in no state root: a
        miss says whether it is authoritative or only this node not knowing. Check a delivered
        wrap against this before keeping its key.
        """
        return self.call("occultationRekey", {"threadId": thread_id, "epoch": int(epoch)})

    # -- the Talaria courier (STR.talk) -------------------------------------

    def courier_status(self) -> dict:
        """Whether this node runs a courier, why not when it does not, and every bound it keeps."""
        return self.call("courierStatus", {})

    def courier_deposit(self, parcel: Mapping[str, Any]) -> Any:
        """Leaves one parcel sealed to the recipient's published Occultation inbox key.

        Held until collected or expired. The courier holds no key and cannot read it.
        """
        return self.call("courierDeposit", {"parcel": dict(parcel)})

    def courier_fetch(self, request: Mapping[str, Any]) -> Any:
        """A page of the signer's parcels, oldest first, to a request the domain's holder signed."""
        return self.call("courierFetch", {"request": dict(request)})

    def courier_ack(self, request: Mapping[str, Any]) -> Any:
        """Forgets parcels the recipient has stored, to an acknowledgement the holder signed."""
        return self.call("courierAck", {"request": dict(request)})

    # -- STR.talk rooms and boards, held by a courier ---------------------

    def talk_rooms_status(self) -> dict:
        """Whether this node holds STR.talk rooms, why not when it does not, its board id, and every bound."""
        return self.call("talkRoomsStatus", {})

    def talk_room_list(self, limit: int | None = None) -> Any:
        """The busiest open rooms this courier holds: name, room id, post count and the last post's time."""
        return self.call("talkRoomList", {} if limit is None else {"limit": int(limit)})

    def talk_room_read(self, rooms: Iterable[Mapping[str, Any]]) -> Any:
        """A page of posts after each cursor, for up to 16 open rooms, as ``[{roomId, afterSeq?}]``.

        Open rooms are signed and readable by anyone; they are not encrypted.
        """
        return self.call("talkRoomRead", {"rooms": [dict(room) for room in rooms]})

    def talk_room_post(self, post: Mapping[str, Any]) -> Any:
        """One signed open-room post, by the holder of the proved STR.domain it names. Never on chain."""
        return self.call("talkRoomPost", {"post": dict(post)})

    def talk_room_hide(self, request: Mapping[str, Any]) -> Any:
        """A hide list for an open room, signed by its creator. Hidden posts are kept out of every read."""
        return self.call("talkRoomHide", {"request": dict(request)})

    def talk_board_post(self, post: Mapping[str, Any]) -> Any:
        """One private-room message: an envelope sealed under the thread's epoch key, which the node never holds."""
        return self.call("talkBoardPost", {"post": dict(post)})

    def talk_board_read(self, request: Mapping[str, Any]) -> Any:
        """Pages of sealed private-room messages for up to 16 threads, to a request a reader signed."""
        return self.call("talkBoardRead", {"request": dict(request)})

    # -- Romer: this node's own inclusion meter ---------------------------

    def inclusion_latency(self) -> InclusionLatency:
        """How long transactions THIS node held waited for the block that sealed them.

        p50, p90, p99 and max over the last 200 blocks and the last 24 hours, each window with its
        sample count and whether it is covered in full. One node's reading, timed from its first
        sight of each transaction to the producer's ``producedAtMs``, so a transaction that
        reached it late shows a shorter wait than its sender had. Aggregates only: no transaction
        id and no address.

        A node with no meter refuses with :class:`RpcError` code -32001 and its own sentence - a
        door not running inside a node, or a node that keeps no chain. That is a statement about
        the node, not about latency, and it is not turned into an empty report here.
        """
        return _parse_inclusion_latency(self.call("inclusionLatency", {}))

    # -- Eggther: a follower's Ghost index, read only ---------------------

    def ghost_transaction(self, tx_id: str) -> dict:
        """What ONE follower heard of a transaction. NOT finality and NOT a promise of inclusion.

        Seen, a conflicting spend at the same (sender, nonce), included in a block it holds,
        reorganised away. ``transaction`` is where the chain says final. Refused by any node
        that seals.
        """
        return self.call("ghostTransaction", {"txId": tx_id})

    def ghost_events(self, after: int | None = None, limit: int | None = None) -> dict:
        """A page of the follower's reconciliation events after a cursor, oldest first."""
        params: dict[str, Any] = {}
        if after is not None:
            params["after"] = int(after)
        if limit is not None:
            params["limit"] = int(limit)
        return self.call("ghostEvents", params)

    def ghost_follower_status(self) -> dict:
        """Whether this node serves the Ghost follower reads, and every bound it keeps."""
        return self.call("ghostFollowerStatus", {})

    # -- writes: records this SDK can sign ---------------------------------

    def _post_signed(self, method: str, record: Mapping[str, Any]) -> Any:
        """Posts a signed record once, and a failure that is not a refusal carries the record.

        Six signing verbs posted through a bare :meth:`call`, so an :class:`OutcomeUnknown` about a
        claim, a proof, a rotation or a delegation carried no record: the caller had signed it here
        and could not post the same bytes again. Every relay of a signed record comes through here.
        """
        try:
            return self.call(method, {"record": dict(record)})
        except (OutcomeUnknown, NotDelivered) as error:
            raise error.about(record) from None

    def submit_transaction(self, signed: Mapping[str, Any]) -> dict:
        """Posts an ALREADY-SIGNED transfer. This client has no method that signs on the node."""
        return self._post_signed("submitTransaction", signed)

    def send(
        self,
        keys: crypto.Keypair,
        to: str,
        amount_minor: int,
        *,
        token: str = "STR",
        purpose: str = "transfer",
        timestamp_ms: int | None = None,
        payload_hash_hex: str | None = None,
        attempts: int = 1,
        backoff_seconds: float = 1.0,
        accept_derived_name: bool = False,
    ) -> dict:
        """Signs a transfer locally and submits it. The key never leaves this process.

        The nonce is read from the node at call time, which is the only place it can come from -
        and is why a caller batching transfers must sequence them rather than firing them at once.

        ``purpose`` is not decoration on every ledger: CCOS refuses a transfer that is not marked
        ``financial``, and :meth:`balances` publishes that rule per ledger under
        ``requiresPurpose``.

        **It signs once.** The record is posted through :meth:`submit_transaction_once`, so
        ``attempts`` above 1 re-posts the SAME bytes and never signs a second transfer. With the
        default of one attempt, a failure whose outcome is unknown arrives as
        :class:`OutcomeUnknown` carrying the signed ``record``: hand that to
        ``submit_transaction_once`` rather than calling ``send`` again, because ``send`` reads a
        fresh nonce and the first transfer may already hold the old one.

        **The first spend of an unnamed account can name it.** An account with no proved
        STR.domain and at least 1,000 STR available may spend: the block that carries the transfer
        locks 1,000 STR and gives the account a name the chain generates (Nafnfestr), and an
        account holds one proved name, so that name stands where a chosen one would. ``send`` asks
        :meth:`domain_of` first and refuses to sign that transfer unless
        ``accept_derived_name=True`` is passed. To choose the name instead, :meth:`claim_domain`
        and :meth:`prove_domain` first, and send once ``domain_of`` answers it.

        **The check is advisory.** It rests on one node's reads at one moment: a node can answer
        them wrongly, and a credit that lands between the read and the seal can bring the account
        to the lock, so a send that passed the check can still lock 1,000 STR and name the account.
        Only a name proved before the spend rules that out. Only a name (``is_valid_str_domain``)
        from ``domain_of`` skips the check; any other answer is refused.
        """
        if not crypto.is_valid_address(to):
            raise ValueError(
                f"{to} is not a valid address: the checksum does not hold. Nothing was sent."
            )
        if accept_derived_name is not True:
            self._refuse_derived_name(keys.address)
        unsigned = {
            "from": keys.address,
            "to": to,
            # NOT `int(amount_minor)`. `Big` in crypto.py refuses a float and says why;
            # coercing here reached past it, and `int(0.5)` is 0 — a transfer of nothing,
            # signed and submitted, with no error anywhere.
            "amountMinor": amount_minor,
            "tokenType": token,
            "purpose": purpose,
            "nonce": self.next_nonce(keys.address),
            "timestampMs": timestamp_ms if timestamp_ms is not None else int(time.time() * 1000),
            "publicKeyHex": keys.public_key_hex,
            "payloadHashHex": payload_hash_hex,
        }
        signed = crypto.sign_transaction(
            unsigned, keys.private_key_hex, self.chain_id(), self.genesis_hash_hex()
        )
        return self.submit_transaction_once(
            signed, attempts=attempts, backoff_seconds=backoff_seconds
        )

    def _refuse_derived_name(self, address: str) -> None:
        """Refuses, in words, a transfer the chain would answer by naming its sender.

        The chain's admission test, asked from outside: no proved name, and at least the 1,000 STR
        lock available. A booking waiting for its proof also stops the naming, and no read answers
        that by address, so such an account is refused here too and the message says what to do.
        An unnamed account below the lock is left to the node, which refuses the spend itself.
        """
        named = self._before_signing("send", "domainOf", lambda: self.domain_of(address))
        if named is not None:
            # Only a NAME switches the check off. Any other string is a node saying something this
            # client cannot read, and it is quoted rather than repeated.
            if records.is_valid_str_domain(named):
                return
            raise RpcError(
                -1,
                f"the node answered domainOf for {address} with {json.dumps(named)}, which is not "
                "a name, so this client cannot tell whether the chain would name the account on "
                "this spend. Nothing was signed. Pass accept_derived_name=True to send anyway",
            )
        answer = self._before_signing("send", "balances", lambda: self.balances(address))
        ledgers = answer.get("ledgers") if isinstance(answer, Mapping) else None
        row = next(
            (ledger for ledger in ledgers or () if isinstance(ledger, Mapping) and ledger.get("token") == "STR"),
            None,
        )
        text = row.get("availableMinor") if row is not None else None
        if isinstance(text, bool) or not re.fullmatch(r"\d+", str(text) if isinstance(text, (str, int)) else ""):
            raise RpcError(
                -1,
                f"{address} holds no proved STR.domain and the node did not say how much STR it has "
                "available, so this client cannot tell whether the chain would name it on this "
                "spend. Nothing was signed. Pass accept_derived_name=True to send anyway",
            )
        available = int(text)
        if available < records.DOMAIN_LOCK_MINOR:
            return
        raise RpcError(
            -1,
            f"{address} holds no proved STR.domain and has {available} minor STR available. If "
            "this transfer is signed, the block that carries it names the account: it locks 1,000 "
            f"STR ({records.DOMAIN_LOCK_MINOR} minor units) and gives it a generated name nobody "
            "chose, and an account holds one proved name, so that name stands where a chosen one "
            "would. Nothing was signed. To choose the name, claim_domain and prove_domain first "
            "and send once domain_of answers it (a name booked and not yet proved also stops the "
            "spend until the proof settles). To send anyway and accept the generated name, pass "
            "accept_derived_name=True",
        )

    def _before_signing(self, verb: str, method: str, read: Callable[[], Any]) -> Any:
        """One read a write makes BEFORE it signs, with its failure said as what it is.

        A timeout or a reset on that read used to escape as :class:`OutcomeUnknown` - "may have
        reached the node, do not sign it again" - with no record on it, about a write that was
        never signed. Nothing was, so the caller may simply try again. The node's own words, when
        it sent any, are quoted rather than repeated as this client's.
        """
        try:
            return read()
        except Exception as error:  # noqa: BLE001 - every failure of the read is the same answer
            said = error.message if isinstance(error, RpcError) and error.message else str(error)
            failure = RpcError(
                -1,
                f"{verb} asks the node {method} before it signs, and that read failed: "
                f"{json.dumps(said)}. Nothing was signed, so {verb} is safe to retry",
            )
            failure.retry_safe = True
            raise failure from error

    def submit_transaction_once(
        self, record: Mapping[str, Any], *, attempts: int = 3, backoff_seconds: float = 1.0
    ) -> dict:
        """Posts ONE signed transfer until the node has it, and never causes a second payment.

        Idempotent by nonce, and that is the whole design: it only ever re-posts the identical
        record, whose nonce the chain admits once, so no sequence of retries can move value twice.
        Between attempts it asks where the record got to:

        * not delivered (:class:`NotDelivered`): re-posted; there is nothing to ask about;
        * outcome unknown: ``transaction(id)`` first. Queued, settled or final means it landed, and
          the answer is that status with ``alreadyKnown: True`` - nothing is re-posted. Dropped for
          good (``diverged``) is a refusal and is raised. Otherwise ``nonce(from)``: if the nonce
          is taken, :class:`NonceConflict` is raised instead of a re-post; if it is free, the same
          record goes again.

        If any attempt's outcome was unknown, the final failure is :class:`OutcomeUnknown` even
        when a later attempt was plainly refused at the socket - the first may still have arrived.

        **The record is never lost to the asking.** If ``transaction`` or ``nonce`` fails - a 429, a
        ``-32603``, a node without the verb, an answer of the wrong shape - where the record stands
        is simply not known, and the loop goes on as if it had asked nothing: the same bytes may go
        again, and the final failure is :class:`OutcomeUnknown` carrying ``record``. Only the two
        definite answers, :class:`NonceConflict` and a transfer dropped for good, end it early, and
        both carry the record too.

        **Waits.** Between attempts it sleeps ``backoff_seconds`` times the attempt number, or as
        long as the node asked (``retry_after_ms``, from a refusal or a ``Retry-After``) if that is
        longer. A refusal of the post that asks for a wait - a 429 - means the call was NOT taken,
        so it is retried after the wait while attempts remain; every other refusal is raised at
        once. A wait longer than a minute is not slept through: the failure is raised for the caller
        to schedule.
        """
        if not (
            isinstance(record, Mapping)
            and isinstance(record.get("id"), str)
            and isinstance(record.get("from"), str)
            and record.get("nonce") is not None
            and isinstance(record.get("signatureHex"), str)
        ):
            raise TypeError(
                "submit_transaction_once takes a signed transfer: a record with id, from, nonce "
                "and signatureHex, as sign_transaction returns. Nothing was sent"
            )
        unknown: OutcomeUnknown | None = None
        last: RpcError | None = None
        wait = 0.0
        total = max(1, int(attempts))
        for attempt in range(1, total + 1):
            if attempt > 1:
                delay = max(backoff_seconds * (attempt - 1), wait)
                if delay > 0:
                    time.sleep(delay)
            wait = 0.0
            if unknown is not None:
                landed, _, asked = self._landed(record)
                if landed is not None:
                    return landed
                if asked > _MAX_RETRY_WAIT_SECONDS:
                    raise unknown.about(record)
                if asked > 0:
                    time.sleep(asked)
            try:
                return self.submit_transaction(record)
            except OutcomeUnknown as error:
                unknown = error
                last = error
            except NotDelivered as error:
                last = error
            except RpcError as error:
                # A refusal of a RE-post may only mean the first copy is now there. Ask before
                # passing the refusal on, or a transfer that landed is reported as refused.
                if unknown is not None:
                    landed, known, _ = self._landed(record)
                    if landed is not None:
                        return landed
                    if not known:
                        raise unknown.about(record) from error
                asked = _asked_wait(error)
                if asked is None or asked > _MAX_RETRY_WAIT_SECONDS or attempt == total:
                    if unknown is not None:
                        raise unknown.about(record) from error
                    raise
                wait = asked
                last = error
        if unknown is not None:
            raise unknown.about(record)
        if isinstance(last, NotDelivered):
            raise last.about(record)
        # Not reachable: every attempt returned, raised, or recorded an undelivered post. Said as a
        # defect rather than left to an `assert`, which `python -O` removes.
        raise RuntimeError(
            f"submit_transaction_once ended without an answer or a failure for transfer "
            f"{record.get('id')}; this is a defect in the client, and the record may be re-posted"
        )

    def _landed(self, record: Mapping[str, Any]) -> tuple:
        """``(status if landed, whether that was answered at all, seconds the node asked to wait)``.

        A failure to ask is not an answer: the record's standing is unknown and the caller carries on
        with the record it holds. Only :class:`NonceConflict` and a transfer dropped for good are
        raised, because they are answers.
        """
        try:
            return self._where_is(record), True, 0.0
        except (NonceConflict, _DroppedForGood):
            raise
        except RpcError as error:
            return None, False, (error.retry_after_ms or 0) / 1000

    def _where_is(self, record: Mapping[str, Any]) -> dict | None:
        """Where a signed transfer stands, for a retry.

        The status if it landed, ``None`` if its nonce is still free, and a refusal if it was
        dropped for good or its nonce is taken. An answer of the wrong shape is an :class:`RpcError`
        saying so, never a ``KeyError`` or a ``TypeError`` from reading it.
        """
        status = self.transaction(str(record["id"]))
        phase = status.get("phase") if isinstance(status, Mapping) else None
        if phase in _LANDED:
            return {**status, "alreadyKnown": True}
        if phase == "diverged":
            raise _DroppedForGood(record, status)
        observed = self.nonce(str(record["from"]))
        settled = _count_in(observed, "settled")
        following = _count_in(observed, "next")
        if settled is None or following is None:
            raise RpcError(
                -1,
                f"the node answered nonce for {record['from']} with something that is not a nonce: "
                f"{json.dumps(observed, default=repr)[:200]}",
                observed,
            )
        at = int(record["nonce"])
        if settled > at:
            raise NonceConflict(record, observed, "settled")
        if following > at:
            raise NonceConflict(record, observed, "queued")
        return None

    def allocate_domain(self, record: Mapping[str, Any]) -> dict:
        """Posts an already-signed STR.domain claim."""
        return self._post_signed("allocateDomain", record)

    def claim_domain(self, keys: crypto.Keypair, domain: str, *, allocated_at_ms: int | None = None) -> dict:
        """Signs a claim locally and submits it. Reserves the name; locks nothing.

        An allocated address may **receive** and no more. :meth:`prove_domain` is what admits a
        transaction, and the two are separate steps on the chain rather than one here.

        Claim BEFORE the account's first spend. An unnamed account holding 1,000 STR that spends is
        named by the chain instead, with a name nobody chose; :meth:`send` says so and refuses.

        Refused before signing, in words: a second name for an address that holds a proved one,
        and a name another address holds. The chain drops both at the seal without a word.
        """
        name = records.normalize_str_domain(domain)
        self._refuse_name_it_cannot_have(keys.address, name, "claim_domain")
        claim = records.sign_domain_claim(name, keys, allocated_at_ms=allocated_at_ms)
        return self.allocate_domain(claim)

    def _refuse_name_it_cannot_have(self, address: str, name: str, verb: str) -> None:
        """Refuses, in words, a claim or proof the chain would drop at the seal without a word.

        An address holds ONE proved name, and a node answered a second claim or proof
        ``accepted``, queued it, and dropped it when its turn came - with no refusal in any journal
        - so a caller polled for a name that could never arrive. ``refuseSecondName`` in
        ``src/cli/wallet.ts`` closes the same hole for the command-line wallet in the same words.
        A name another address holds is the same silent drop.
        """
        proved = self._before_signing(verb, "domainOf", lambda: self.domain_of(address))
        if proved is not None and not records.is_valid_str_domain(proved):
            raise RpcError(
                -1,
                f"the node answered domainOf for {address} with {json.dumps(proved)}, which is not "
                f"a name, so this client cannot tell whether {name} would be a second one. Nothing "
                "was signed.",
            )
        if proved is not None and not _same_name(proved, name):
            raise RpcError(
                -1,
                f"{address} already holds {proved}, proved. An address holds one proved name, and "
                f"the chain drops a second booking from it without a word, so {name} cannot be "
                f"booked or proved beside it. Nothing was signed. To move to another name, sell "
                f"{proved} or burn it first.",
            )
        holder = self._before_signing(verb, "domainHolder", lambda: self.domain_holder(name))
        if holder is not None and holder != address:
            who = holder if crypto.is_valid_address(holder) else json.dumps(holder)
            raise RpcError(
                -1,
                f"{name} is held by {who}, so a claim or proof of it from {address} is dropped "
                "by the chain without a word. Nothing was signed. find_domain says when a name is "
                "free to claim.",
            )

    def submit_registration(self, record: Mapping[str, Any]) -> dict:
        """Posts an already-signed STR.domain proof. Takes a proof, never a key."""
        return self._post_signed("submitRegistration", record)

    def prove_domain(
        self,
        keys: crypto.Keypair,
        domain: str,
        *,
        domain_class: str = "personal",
        proved_at_ms: int | None = None,
    ) -> dict:
        """Signs a proof locally and submits it. **This locks 1,000 STR** - 5,000 for a business.

        The lock is not a fee and the distinction matters to whoever reads their balance
        afterwards: it stays theirs, frozen, and comes back through Helgrind if the name is ever
        burned. A balance that drops by a thousand with no explanation is read as money taken.

        Refused before signing, in words, as :meth:`claim_domain` refuses: a second name for an
        address that holds a proved one, and a name another address holds.
        """
        name = records.normalize_str_domain(domain)
        self._refuse_name_it_cannot_have(keys.address, name, "prove_domain")
        proof = records.sign_domain_proof(
            name, keys, domain_class=domain_class, proved_at_ms=proved_at_ms
        )
        return self.submit_registration(proof)

    def submit_key_rotation(self, record: Mapping[str, Any]) -> dict:
        """Posts an already-signed rotation, which both keys must have signed over identical bytes."""
        return self._post_signed("submitKeyRotation", record)

    def rotate_key(
        self,
        old_keys: crypto.Keypair,
        new_keys: crypto.Keypair,
        *,
        rotation_index: int | None = None,
        nonce: int | None = None,
    ) -> dict:
        """Signs both hands of a rotation and submits it. **The old address is then retired.**

        Permanently and chain-wide: after it applies nothing may be credited to it, it holds no
        domain, and it may never claim one. ``new_keys`` must derive a VIRGIN address - no balance
        on any ledger, no nonce, no allocation, no proved domain - because a rotation is not a
        merge, and "whose domain survives" has no answer the holder could have meant.

        ``rotation_index`` and ``nonce`` are read from the node when not given, from
        :meth:`account_authority` and :meth:`nonce` respectively, because both must match the
        chain's own count exactly and neither is guessable from the key.
        """
        if rotation_index is None:
            rotation_index = int(self.account_authority(old_keys.address)["rotationIndex"])
        if nonce is None:
            nonce = self.next_nonce(old_keys.address)
        terms = records.key_rotation_terms(old_keys.address, new_keys.address, rotation_index, nonce)
        record = records.sign_key_rotation(terms, self.chain_binding(), old_keys, new_keys)
        return self.submit_key_rotation(record)

    def submit_gefjon(self, record: Mapping[str, Any]) -> dict:
        """Posts an already-signed delegation: a grant, a revocation or a spend."""
        return self._post_signed("submitGefjon", record)

    def grant_delegation(
        self,
        master_keys: crypto.Keypair,
        delegate: str,
        *,
        token: str = "STR",
        cap_minor: int,
        window_blocks: int,
        expires_at_height: int,
        nonce: int | None = None,
    ) -> dict:
        """Opens a bounded spending authority on ONE ledger, signed by the master.

        ``expires_at_height`` is absolute rather than a duration, so an authority cannot be
        extended by silence: there is no renewal, no rolling expiry and no default. A master who
        wants a longer one signs a new grant.
        """
        if not isinstance(window_blocks, int) or isinstance(window_blocks, bool) or window_blocks < 1:
            raise ValueError(
                f"window_blocks is a whole positive number of blocks, not {window_blocks!r}. Nothing was signed"
            )
        given = None if nonce is None else crypto.chain_count(nonce, "nonce")
        crypto.chain_count(cap_minor, "capMinor")
        crypto.chain_count(expires_at_height, "expiresAtHeight")
        record = {
            "kind": "gefjon-grant",
            "master": master_keys.address,
            "delegate": delegate,
            "token": token,
            "capMinor": cap_minor,
            "windowBlocks": window_blocks,
            "expiresAtHeight": expires_at_height,
            "nonce": self.next_nonce(master_keys.address) if given is None else int(given),
        }
        return self.submit_gefjon(
            records.sign_gefjon_record(record, self.chain_binding(), master_keys)
        )

    def revoke_delegation(
        self,
        master_keys: crypto.Keypair,
        delegate: str,
        *,
        token: str = "STR",
        nonce: int | None = None,
    ) -> dict:
        """Closes an authority the master opened. Immediate, and it does not reach what was spent."""
        given = None if nonce is None else crypto.chain_count(nonce, "nonce")
        record = {
            "kind": "gefjon-revoke",
            "master": master_keys.address,
            "delegate": delegate,
            "token": token,
            "nonce": self.next_nonce(master_keys.address) if given is None else int(given),
        }
        return self.submit_gefjon(
            records.sign_gefjon_record(record, self.chain_binding(), master_keys)
        )

    def delegated_spend(
        self,
        delegate_keys: crypto.Keypair,
        master: str,
        to: str,
        amount_minor: int,
        *,
        token: str = "STR",
        nonce: int | None = None,
    ) -> dict:
        """Exercises an authority. Signed by the DELEGATE, and the nonce is the delegate's.

        Fifty delegated signers under one master therefore do not serialise against each other,
        which is the case this record exists for.
        """
        given = None if nonce is None else crypto.chain_count(nonce, "nonce")
        crypto.chain_count(amount_minor, "amountMinor")
        record = {
            "kind": "gefjon-spend",
            "master": master,
            "delegate": delegate_keys.address,
            "to": to,
            "token": token,
            "amountMinor": amount_minor,
            "nonce": self.next_nonce(delegate_keys.address) if given is None else int(given),
        }
        return self.submit_gefjon(
            records.sign_gefjon_record(record, self.chain_binding(), delegate_keys)
        )

    # -- writes: contracts -------------------------------------------------

    def deploy_contract(
        self,
        source_name: str,
        source: str,
        deployer: str,
        *,
        salt: str | None = None,
        authorization: Mapping[str, Any] | None = None,
    ) -> Any:
        """Queues a deployment and returns the address it will have. Nothing executes here.

        **Pass an ``authorization``.** A ledger in its default mode (``signed``, the mode a node
        runs) refuses an unsigned deploy at the door, ``-32001``, and sends no bytecode back. A
        deploy authorization signs over COMPILED BYTECODE and there is no AresLang compiler in
        Python, so the bytes come from the caller: a vector in
        ``spec/conformance-vectors.json``, or ``strblk wallet deploy <file> --dry-run --json``,
        which compiles locally and carries ``bytecodeHex``. :meth:`authorized_deploy` signs them
        and calls this. See ``sdk/README.md`` 3.5.
        """
        params: dict[str, Any] = {
            "source": {"name": source_name, "source": source},
            "deployer": deployer,
        }
        if salt is not None:
            params["salt"] = salt
        if authorization is not None:
            params["authorization"] = dict(authorization)
        return self.call("deployContract", params)

    def call_contract(
        self,
        address: str,
        function_name: str,
        caller: str,
        *,
        args: Sequence[Any] = (),
        authorization: Mapping[str, Any] | None = None,
    ) -> Any:
        """Queues a call for the next block. Returns a RECEIPT, not a result.

        Use :meth:`simulate_call` for a result. A caller that read the receipt as an answer would
        be reading the queue slot, not the state change.
        """
        params: dict[str, Any] = {
            "address": address,
            "functionName": function_name,
            "caller": caller,
            "args": records.ares_args_to_wire(args),
        }
        if authorization is not None:
            params["authorization"] = dict(authorization)
        return self.call("callContract", params)

    def authorized_deploy(
        self,
        keys: crypto.Keypair,
        name: str,
        source: str,
        bytecode_hex: str,
        *,
        salt: str = "",
        nonce: int | None = None,
    ) -> Any:
        """Signs a deploy authorization locally, over bytecode the CALLER supplies, and queues it.

        ``bytecode_hex`` must be what this chain's compiler makes of ``source``, and ``source`` must
        be the same text: the node compiles it again and checks the signature against ITS bytes, so
        a different compiler or a different text is refused rather than deployed somewhere
        unexpected. The nonce is :meth:`contract_nonce`, not :meth:`nonce`. The key never leaves.
        """
        if not re.fullmatch(r"(?:[0-9a-f]{2})+", bytecode_hex or ""):
            raise ValueError(
                "authorized_deploy takes bytecode_hex, the compiled container in lowercase hex - "
                "from a published vector or `strblk wallet deploy <file> --dry-run --json`. "
                "Nothing was signed or sent"
            )
        if nonce is None:
            nonce = self.contract_nonce(keys.address)
        authorization = records.sign_deploy_authorization(
            keys,
            name=name,
            bytecode_hex=bytecode_hex,
            nonce=nonce,
            chain=self.chain_binding(),
            salt=salt,
        )
        # CRLF made LF, exactly as `strblk wallet deploy --dry-run` does before it compiles, so
        # the node is sent the text whose bytes were signed whichever system saved the file.
        text = str(source).replace("\r\n", "\n")
        return self.deploy_contract(
            name, text, keys.address, salt=salt, authorization=authorization
        )

    def authorized_call(
        self,
        keys: crypto.Keypair,
        address: str,
        function_name: str,
        *,
        args: Sequence[Any] = (),
        nonce: int | None = None,
    ) -> Any:
        """Signs a call authorization locally and queues the call. The key never leaves.

        The nonce comes from :meth:`contract_nonce` and not from :meth:`nonce`: they are two
        different counters, and using the wrong one produces a refusal reading *nonce 0 is not the
        expected 0* - which is why nobody reads it as a type error.
        """
        if nonce is None:
            nonce = self.contract_nonce(keys.address)
        authorization = records.sign_call_authorization(
            keys,
            contract_address=address,
            function_name=function_name,
            nonce=nonce,
            chain=self.chain_binding(),
            args=args,
        )
        return self.call_contract(
            address, function_name, keys.address, args=args, authorization=authorization
        )

    # -- writes: records posted as they are handed over ---------------------
    #
    # Each takes an ALREADY-SIGNED record and posts it, and each is here rather than left out for
    # a reason worth stating: without them a caller holding a record signed by something else -
    # the CLI, a hardware signer, another service - had no way to hand it to a node from Python
    # except by writing the transport again.
    #
    # Six of them now have a signer in `records` (`sign_record_kind`, `sign_wnft_transfer_*`),
    # pinned to vectors the chain produced: a burn, a relinquish, a lapse burn, a domain sale, a
    # wrap and a validator bond. The other eight - a wNFT record, a governance record, a bridge
    # mint, a bridge veto, an attestor suspension, a ZK13 attestation, an Oort record and an
    # Occultation record - have no vector, and a signer written from the prose rather than from a
    # vector is the exact failure `spec/conformance-vectors.json` exists to prevent. They are named
    # in `sdk/README.md` as unsigned-here, with what each would need.

    def submit_wnft(self, record: Mapping[str, Any]) -> dict:
        """An identity record: a new version, a hide, a burn, a slave. Does NOT gossip."""
        return self.call("submitWnft", {"record": dict(record)})

    def submit_governance(self, record: Mapping[str, Any]) -> dict:
        """A proposal, a ballot or an execution. Does NOT gossip."""
        return self.call("submitGovernance", {"record": dict(record)})

    def submit_collateral(self, record: Mapping[str, Any]) -> dict:
        """A bridge mint or redemption, signed by a genesis attestor. Does NOT gossip."""
        return self.call("submitCollateral", {"record": dict(record)})

    def submit_collateral_veto(self, record: Mapping[str, Any]) -> dict:
        """Holds a pending $TR mint one declared attestor says is fraudulent.

        Announced to the network when the node has a runtime, unlike the submits around it,
        and checked against committed state before it is accepted -- so a refusal arrives on
        this call rather than a block later. The challenge window is 600 blocks.
        """
        return self.call("submitCollateralVeto", {"record": dict(record)})

    def submit_attestor_suspension(self, record: Mapping[str, Any]) -> dict:
        """Fetters a bridge attestor whose key a quorum believes is compromised.

        Needs a quorum of distinct declared attestors. The threshold is counted against the
        DECLARED set and never the active one, so a suspension can only make minting harder.
        """
        return self.call("submitAttestorSuspension", {"record": dict(record)})

    def submit_domain_burn(self, record: Mapping[str, Any]) -> dict:
        """The one path back out of the 1,000 STR lock. Does NOT gossip."""
        return self.call("submitDomainBurn", {"record": dict(record)})

    def submit_domain_relinquish(self, record: Mapping[str, Any]) -> dict:
        """Gives a name up and starts a 30-day lapse clock. Refunds nothing and frees nothing yet."""
        return self.call("submitDomainRelinquish", {"record": dict(record)})

    def submit_domain_lapse_burn(self, record: Mapping[str, Any]) -> dict:
        """Destroys a relinquished name after its 30 days.

        The refund goes to the FORMER HOLDER, never to the executor - so this is not a way to
        collect a thousand STR by watching the clock.
        """
        return self.call("submitDomainLapseBurn", {"record": dict(record)})

    def submit_wnft_transfer(self, record: Mapping[str, Any]) -> dict:
        """A domain sale, signed by BOTH parties over identical bytes. Does NOT gossip."""
        return self.call("submitWnftTransfer", {"record": dict(record)})

    def submit_wrap_record(self, record: Mapping[str, Any]) -> dict:
        """A signed WSTR wrap or unwrap. Gossiped over Kvasir when the node has a runtime
        (since 2026-11-30), and counted in ``nonce`` while it waits."""
        return self.call("submitWrapRecord", {"record": dict(record)})

    def submit_oort_record(self, record: Mapping[str, Any]) -> Any:
        """A signed Oort record - create, grant, revoke or rotate - queued for a block."""
        return self.call("submitOortRecord", {"record": dict(record)})

    def submit_zk13_attestation(self, record: Mapping[str, Any]) -> Any:
        """An already ring-signed ZK13 attestation. The node checks it whole before announcing it."""
        return self.call("submitZk13Attestation", {"record": dict(record)})

    def submit_fenrir(self, record: Mapping[str, Any]) -> Any:
        """A validator bond record - a bond posted, its unbonding begun, or its withdrawal taken.

        Signed by the key that SEALS BLOCKS: that key belongs to a producer's keystore and not to a
        wallet, and a bond signed by any other key is refused at this door.
        ``records.sign_record_kind`` signs one with the key it is handed, and refuses a key whose
        address is not the validator the record names.

        Queued on the node you hand it to and NOT gossiped from this verb, so it waits for THAT
        node's own slot - up to one full rotation of the validator roll. ``submission_reach`` says
        so for every kind; do not read a successful call as a sealed bond.
        """
        return self.call("submitFenrir", {"record": dict(record)})

    def submit_occultation_record(self, record: Mapping[str, Any]) -> Any:
        """A signed Occultation record. The chain holds no plaintext: only the commitment."""
        return self.call("submitOccultationRecord", {"record": dict(record)})


__all__: Iterable[str] = (
    "Client",
    "DEFAULT_ENDPOINT",
    "MAX_BLOCK_RANGE",
    "MAX_SPACE_ROWS",
    "METHODS",
    "MethodNotFound",
    "NonceConflict",
    "NotDelivered",
    "OutcomeUnknown",
    "RpcError",
    "is_state_write",
)
