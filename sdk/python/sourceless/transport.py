# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""What a failure on the wire means, and which endpoints a client may talk to at all.

Split out of ``client.py`` because the two questions are the transport's and not any verb's:
whether a request that failed ever LEFT this process - which decides whether a retry may sign
again - and whether an endpoint is one a node should be reached at. Every class here is
re-exported from :mod:`sourceless.client`, so ``from sourceless.client import RpcError`` keeps
working and an ``except`` clause catches the same class whichever path imported it.
"""

from __future__ import annotations

import datetime
import email.utils
import http.client
import ipaddress
import json
import math
import re
import socket
import ssl
import threading
import time
import urllib.parse
from typing import Any, Iterable, Mapping, NamedTuple

#: The verbs that change something on the node when they arrive, beyond the ``submit...`` family.
#:
#: Used for one decision only: whether an :class:`OutcomeUnknown` is safe to repeat. A read asked
#: twice costs a second answer; a write delivered twice may be a second payment, and the way to
#: repeat one safely is to re-post the SAME signed record, never to sign it again.
_OTHER_WRITES = frozenset(
    (
        "allocateDomain", "deployContract", "callContract",
        "spaceAnnounce", "spacePublish", "spaceDeliverEnvelope", "courierDeposit", "courierAck",
        "talkRoomPost", "talkRoomHide", "talkBoardPost",
    )
)


def is_state_write(method: str) -> bool:
    """Whether a verb changes something on the node. Every ``submit...`` verb does."""
    return method.startswith("submit") or method in _OTHER_WRITES


#: The reads the node prices as writes whatever their params: ``cost: 'write'`` in
#: ``src/network/iris.ts``, so each is charged against the caller's write limit. They change no
#: chain state, which is why they are not in :data:`_OTHER_WRITES`; they were called safe to repeat
#: until 2026-12-01, and a retry loop built on ``retry_safe`` spent the caller's limit on them.
_PRICED_AS_WRITES = frozenset(
    ("spaceFetch", "spaceManifest", "spaceChunk", "spaceEnvelope", "courierFetch", "talkBoardRead")
)


def retry_cost_of(method: str, params: Mapping[str, Any] | None) -> str | None:
    """What asking again costs when a read makes the node spend more than an answer.

    None when asking again is free. Read with :func:`is_state_write`, which knows only the name.
    Two forms depend on the PARAMS, both priced as writes by the node (``src/network/iris.ts``):
    ``spaceHolders {whoHolds: true}`` makes the node ask its peers over the wire, and
    ``spaceManifest {prove}`` makes it sign a proof out of its own small budget. A ``prove`` of
    null is absent, as the node reads it. The six verbs of :data:`_PRICED_AS_WRITES` are priced as
    writes whatever their params. The JavaScript client's ``retryCostOf`` is the same rule.
    """
    asked = params if isinstance(params, Mapping) else {}
    if method == "spaceHolders" and asked.get("whoHolds") is True:
        return (
            "It asked with whoHolds, so it may have asked this node's peers: asking again spends "
            "another write from this caller's limit and may ask them again"
        )
    if method == "spaceManifest" and asked.get("prove") is not None:
        return (
            "It asked for a proof, so it may have spent one of this node's signed proofs: asking again "
            "spends another write from this caller's limit and another proof from the node's budget"
        )
    if method in _PRICED_AS_WRITES:
        return (
            f"The node prices {method} as a write, so asking again spends another write from this "
            "caller's limit"
        )
    return None


class RpcError(RuntimeError):
    """A refusal from the node, carrying the code and message it actually sent.

    Never paraphrased. The chain's words about its own rules are better than any this file could
    invent, and a client that rewrote them would send a caller looking for a rule that does not
    exist under that name.
    """

    def __init__(
        self,
        code: int,
        message: str,
        data: Any = None,
        *,
        http_status: int | None = None,
        retry_after_ms: float | None = None,
    ):
        super().__init__(f"{message} (code {code})")
        self.code = code
        self.message = message
        self.data = data
        #: The HTTP status the answer came with, when there was an HTTP answer at all.
        self.http_status = http_status
        #: How long the answerer asked to be left alone, in milliseconds, when it said.
        self.retry_after_ms = retry_after_ms


class MethodNotFound(RpcError):
    """The node does not answer that verb, and here is what it does answer.

    A distinct class because the remedy is distinct: every other refusal is about the call, and
    this one is about the pair. Either the node is older than this SDK - which is the ordinary
    case for the four block reads, added to the chain in September 2026 - or it is a different
    surface altogether. ``available`` is the node's own published list, straight out of the error
    data, so the answer is the node's rather than this file's guess about which release it is.
    """

    def __init__(
        self,
        method: str,
        message: str,
        data: Any = None,
        *,
        http_status: int | None = None,
        retry_after_ms: float | None = None,
    ):
        super().__init__(-32601, message, data, http_status=http_status, retry_after_ms=retry_after_ms)
        self.method = method
        available = ()
        if isinstance(data, Mapping) and isinstance(data.get("methods"), list):
            available = tuple(str(name) for name in data["methods"])
        self.available: tuple = available


class NotDelivered(RpcError):
    """The request was never completely written, so nothing reached the node. Retrying is safe.

    Raised only when that is PROVABLE, and ``urllib`` draws the line: it wraps a failure while
    connecting and writing the request - refused, unresolvable, unroutable, a certificate refused
    in the handshake - in ``URLError``, and lets everything after the request was written through
    as something else. Those later failures are :class:`OutcomeUnknown`, because "Nothing was sent"
    said after delivery is how a retry pays twice.
    """

    def __init__(
        self,
        endpoint: str,
        method: str,
        reason: str,
        *,
        record: Mapping | None = None,
        http_status: int | None = None,
    ):
        super().__init__(
            -1,
            f"could not reach {endpoint}: {reason}. Nothing was sent, so {method} is safe to retry",
            http_status=http_status,
        )
        self.endpoint = endpoint
        self.method = method
        self.reason = reason
        self.delivered = False
        self.retry_safe = True
        self.record = record

    def about(self, record: Mapping) -> "NotDelivered":
        """The same failure, now carrying the record it was about. A new error."""
        return NotDelivered(self.endpoint, self.method, self.reason, record=record, http_status=self.http_status)


#: What to do about a write whose outcome is unknown, by the verb that carried it.
#:
#: One sentence for every write used to tell the caller to re-post with ``submit_transaction_once``,
#: which takes transfers only - wrong advice for a domain claim, a proof, a rotation or a
#: delegation, each of which has its own relay and its own read that says whether it landed.
_WRITE_ADVICE = {
    "submitTransaction": (
        "Do not sign it again: ask transaction(tx_id) or nonce(address) where it got to, or "
        "re-post the SAME signed record with submit_transaction_once, which cannot pay twice"
    ),
    "allocateDomain": (
        "Do not sign it again: ask domain_holder(name) whether the claim landed, or re-post the "
        "SAME signed record (on this error as record) with allocate_domain"
    ),
    "submitRegistration": (
        "Do not sign it again: ask domain_of(address) whether the proof landed, or re-post the "
        "SAME signed record (on this error as record) with submit_registration; the lock is taken "
        "once per name"
    ),
    "submitKeyRotation": (
        "Do not sign it again: ask account_authority(old address) whether the rotation applied, or "
        "re-post the SAME signed record (on this error as record) with submit_key_rotation; its "
        "nonce is admitted once"
    ),
    "submitGefjon": (
        "Do not sign it again: ask delegations(master, delegate) or nonce(signer) where it got to, "
        "or re-post the SAME signed record (on this error as record) with submit_gefjon; its nonce "
        "is admitted once"
    ),
}

#: Every other write: the record is the caller's, and only identical bytes may go again.
_ANY_WRITE_ADVICE = (
    "Do not sign it again: ask the node whether it landed before sending anything new, and repeat "
    "it only by re-posting the SAME signed record"
)


class OutcomeUnknown(RpcError):
    """The request may have reached the node, and no answer came back that says what it did.

    A timeout waiting for the answer, a connection dropped while it was on its way back, an answer
    cut off after its headers, a proxy's error page. For a read that is only an inconvenience and
    ``retry_safe`` is true. For a write it is the case that pays twice: the node may hold the
    transfer already, its nonce has moved, and a fresh :meth:`Client.send` would sign a second
    transfer at the next nonce. Do not sign again. Ask :meth:`Client.transaction` or
    :meth:`Client.nonce` where it got to, or hand the SAME record to
    :meth:`Client.submit_transaction_once`, which does both and re-posts only identical bytes.

    When the failure came from a verb that signs - ``send``, ``submit_transaction_once``,
    ``claim_domain``, ``prove_domain``, ``rotate_key``, ``grant_delegation``, ``revoke_delegation``,
    ``delegated_spend`` - ``record`` is the signed record, and ``tx_id``, ``sender`` and ``nonce`` are
    copied off it where it has them. The advice in the message is the verb's own.

    A read the node prices as a write for its params (see :func:`retry_cost_of`) is not
    ``retry_safe`` either, and the message says what asking again costs. ``retry_cost`` is that
    cost, already derived, or None when asking again is free; without it the constructor derives it
    from the call's ``params``. Only the cost is kept: the params themselves are not, because they
    can hold a signed reader request and a proof nonce, and an error is the thing that gets logged.
    """

    def __init__(
        self,
        endpoint: str,
        method: str,
        what: str,
        *,
        record: Mapping | None = None,
        http_status: int | None = None,
        retry_cost: str | None = None,
        params: Mapping[str, Any] | None = None,
    ):
        write = is_state_write(method)
        if write:
            cost = None
        elif retry_cost is not None:
            cost = retry_cost
        else:
            cost = retry_cost_of(method, params)
        advice = (
            _WRITE_ADVICE.get(method, _ANY_WRITE_ADVICE)
            if write
            else cost or "It is a read, so asking again is safe"
        )
        super().__init__(
            -1,
            f"{what}. {method} may have reached {endpoint} and its outcome is unknown. {advice}",
            http_status=http_status,
        )
        self.endpoint = endpoint
        self.method = method
        self.what = what
        self.delivered = None
        self.retry_cost = cost
        self.retry_safe = not write and cost is None
        self.record = record
        self.tx_id = record.get("id") if record is not None else None
        self.sender = record.get("from") if record is not None else None
        # None when the record carries no nonce (a domain claim), not the string "None".
        self.nonce = str(record["nonce"]) if record is not None and record.get("nonce") is not None else None

    def about(self, record: Mapping) -> "OutcomeUnknown":
        """The same failure, now carrying the record it was about. A new error."""
        return OutcomeUnknown(
            self.endpoint,
            self.method,
            self.what,
            record=record,
            http_status=self.http_status,
            retry_cost=self.retry_cost,
        )


class NonceConflict(RpcError):
    """A transfer's nonce is already taken on the node, by this transfer out of sight or another.

    Raised by :meth:`Client.submit_transaction_once` INSTEAD of re-posting. ``where`` is
    ``settled`` (the account's settled nonce is past it) or ``queued`` (something is in flight at
    it). The chain would refuse the re-post either way; what a caller must not do is read this as
    a failed payment and sign a new one, because the first may be the thing holding the nonce.
    """

    def __init__(self, record: Mapping, observed: Mapping, where: str):
        super().__init__(
            -1,
            f"nonce {record.get('nonce')} of {record.get('from')} is already {where} on this node "
            f"(settled {observed.get('settled')}, next {observed.get('next')}), and transfer "
            f"{record.get('id')} is not in the recent blocks or the queue it searched. It may have "
            "settled earlier than that search reaches, or another record used the nonce. Nothing "
            "was re-posted; check the account history before signing anything new",
            dict(observed),
        )
        self.record = record
        self.tx_id = record.get("id")
        self.nonce = str(record.get("nonce"))
        self.where = where


#: Failures after the request was written. `http.client` raises these from `getresponse()` and
#: from reading the body, which `urllib` does not wrap.
_AFTER_WRITE = (OSError, http.client.HTTPException, ValueError)


#: ``Retry-After`` as an IMF-fixdate (RFC 9110 5.6.7), the one date form a server may send.
_IMF_FIXDATE = re.compile(
    r"(Mon|Tue|Wed|Thu|Fri|Sat|Sun), [0-9]{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) "
    r"[0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2} GMT"
)

#: The HTTP statuses a server answers INSTEAD of taking a call, never one that can follow a taken
#: call: the wallet's own list (``FATE_REFUSED_STATUS``, ``src/wallet/gna-fate.ts``). A refusal that
#: is not a JSON-RPC envelope is read as "not taken" only on one of these, because a 502 or a 500
#: can come from a proxy after the node took the write.
REFUSED_STATUS = frozenset((400, 401, 403, 404, 405, 411, 413, 414, 415, 429, 431))

#: The JSON-RPC codes a node answers a call it did NOT take with: Iris's own refusals, less
#: ``-32603``, an internal error that can follow a taken call. The wallet's ``FATE_REFUSED_CODE``.
REFUSED_CODE = frozenset((-32700, -32600, -32601, -32602, -32000, -32001, -32002))


def retry_after_of(fields: Any, headers: Any, now: float | None = None) -> float | None:
    """The wait an answer asked for, in milliseconds, or None when it asked for none.

    A refusal's own ``retryAfterMs`` first, because it is exact and a header is rounded up to whole
    seconds; then ``Retry-After`` as whole ASCII seconds or as an IMF-fixdate in GMT. Nothing else is
    read, so a wait is never guessed from a form a server may not send. The JavaScript client's
    ``retryAfterOf`` is the same rule.
    """
    if isinstance(fields, Mapping):
        said = fields.get("retryAfterMs")
        data = fields.get("data")
        if said is None and isinstance(data, Mapping):
            said = data.get("retryAfterMs")
        if isinstance(said, (int, float)) and not isinstance(said, bool) and math.isfinite(said) and said >= 0:
            return said
    header = headers.get("retry-after") if headers is not None else None
    if not isinstance(header, str):
        return None
    value = header.strip()
    if re.fullmatch(r"[0-9]+", value):
        return int(value) * 1000
    if not _IMF_FIXDATE.fullmatch(value):
        return None
    try:
        at = email.utils.parsedate_to_datetime(value)
    except (TypeError, ValueError):
        return None
    if at is None:
        return None
    if at.tzinfo is None:
        # `-0000` parses as a naive datetime, and `.timestamp()` would read it in local time. The
        # fixdate above is GMT by construction; this keeps it so if that ever changes.
        at = at.replace(tzinfo=datetime.timezone.utc)
    return max(0.0, (at.timestamp() - (time.time() if now is None else now)) * 1000)


def _says_no_error(value: Any) -> bool:
    """Whether an ``error`` field says "no error": absent, null, false, 0 or the empty string."""
    if value is None or value is False or value == "":
        return True
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value == 0


def _envelope_refused(method: str, code: int, status: int | None) -> bool:
    """Whether an envelope refusal means the call was NOT taken: the wallet's rule for a write.

    One of :data:`REFUSED_STATUS`, or a 200 carrying one of :data:`REFUSED_CODE`. Anything else about
    a state write - ``-32603``, a missing code, an envelope on a 5xx - is an unknown outcome. A read
    is never at stake, so its envelope stays an :class:`RpcError` with the node's code.
    """
    if not is_state_write(method):
        return True
    if status is not None and status in REFUSED_STATUS:
        return True
    return status == 200 and code in REFUSED_CODE


def _envelope_code(code: Any) -> int:
    """An envelope's code: an integer or a decimal string; 0 when absent; -1 for anything else."""
    if code is None:
        return 0
    if isinstance(code, int) and not isinstance(code, bool):
        return code
    if isinstance(code, str) and re.fullmatch(r"-?[0-9]+", code.strip()):
        return int(code.strip())
    return -1


def answer_of(
    endpoint: str,
    method: str,
    answer: Any,
    status: int | None,
    headers: Any,
    params: Mapping[str, Any] | None = None,
) -> Any:
    """A parsed JSON-RPC answer, read as the result it carries or the refusal it is.

    Before 2026-11-28 only the first of these shapes was read right:

    - an envelope refusal, ``error: {code?, message?, data?}`` with a code or a message: an
      :class:`RpcError` carrying the node's own code and words, the status and any wait asked for.
      For a state write only when the wallet would call it refused (see ``_envelope_refused``);
      otherwise :class:`OutcomeUnknown`;
    - any other refusal, ``error: "..."`` above all - how the wallet proxy and a gateway in front of
      a node answer - and also ``error: {}``, a list or a number. ``.get`` was called on the string,
      and an ``AttributeError`` escaped every ``except RpcError``. Read by the HTTP status, because
      the status is the only thing that says whether the call was taken:

      - one of :data:`REFUSED_STATUS`: not taken, ``RpcError(-1, <the sentence>)``;
      - a 502 with ``delivered: "never"`` beside it, and no other status: :class:`NotDelivered`;
      - any other status: :class:`OutcomeUnknown`. The wallet's 502 "Whether it arrived is not
        known" is a write that may have landed, and reading it as a refusal is how a retry pays twice;

    - neither a result nor an error on a status that is not 2xx, such as a 500 answering ``{}``:
      :class:`OutcomeUnknown`. That returned None, a success with no value.

    ``error: 0``, ``false``, ``""`` and ``null`` mean no error. The JavaScript client's ``answerOf``
    is the same function, and both test files hold the two to the same cases. ``params`` are the
    call's, for :func:`retry_cost_of`.
    """
    failure = answer.get("error") if isinstance(answer, Mapping) else None
    if not _says_no_error(failure):
        if isinstance(failure, Mapping) and ("code" in failure or "message" in failure):
            code = _envelope_code(failure.get("code"))
            message = "refused" if failure.get("message") is None else str(failure.get("message"))
            if not _envelope_refused(method, code, status):
                shown = "(no status)" if status is None else status
                raise OutcomeUnknown(
                    endpoint,
                    method,
                    f"{endpoint} answered HTTP {shown} with code {code}: {message}",
                    http_status=status,
                    params=params,
                )
            data = failure.get("data")
            extra = {"http_status": status, "retry_after_ms": retry_after_of(failure, headers)}
            if code == -32601:
                raise MethodNotFound(method, message, data, **extra)
            raise RpcError(code, message, data, **extra)
        text = failure if isinstance(failure, str) else json.dumps(failure, separators=(",", ":"))
        if status is not None and status in REFUSED_STATUS:
            raise RpcError(-1, text, answer, http_status=status, retry_after_ms=retry_after_of(answer, headers))
        if status == 502 and answer.get("delivered") == "never":
            raise NotDelivered(endpoint, method, text, http_status=status)
        shown = "(no status)" if status is None else status
        raise OutcomeUnknown(
            endpoint, method, f"{endpoint} answered HTTP {shown}: {text}", http_status=status, params=params
        )
    carries_result = isinstance(answer, Mapping) and "result" in answer
    if status is not None and not 200 <= status < 300 and not carries_result:
        raise OutcomeUnknown(
            endpoint,
            method,
            f"{endpoint} answered HTTP {status} with neither a result nor an error",
            http_status=status,
            params=params,
        )
    return answer.get("result") if isinstance(answer, Mapping) else answer


def get_refusal(path: str, status: int, raw: str, headers: Any) -> RpcError:
    """A refused GET as an :class:`RpcError` that keeps what the answerer said.

    It used to drop the body, so ``/ready``'s 503 read "refused with HTTP 503" and the reason the
    node gave was lost. The sentence it sent (an ``error`` or a ``reason``, else the first 200
    characters of the body) is now in the message, and the parsed body is the error's ``data``.
    """
    try:
        body = json.loads(raw) if raw else None
    except ValueError:
        body = None
    said = raw[:200]
    if isinstance(body, Mapping):
        if isinstance(body.get("error"), str):
            said = body["error"]
        elif isinstance(body.get("reason"), str):
            said = body["reason"]
    sentence = f": {said}" if said.strip() else ""
    return RpcError(
        -1,
        f"GET {path} was refused with HTTP {status}{sentence}",
        body if body is not None else (raw or None),
        http_status=status,
        retry_after_ms=retry_after_of(body, headers),
    )


def _is_loopback(host: str) -> bool:
    """Plain http is for this machine. Everything else is somebody else's network."""
    name = host.strip("[]").lower()
    if name == "localhost" or name.endswith(".localhost"):
        return True
    try:
        return ipaddress.ip_address(name).is_loopback
    except ValueError:
        return False


def _check_endpoint(endpoint: str, allow_insecure_http: bool) -> None:
    """Refuses an endpoint a node should not be reached at, before any request is made.

    **Plain http to another machine is refused unless the caller says, by name, that they accept
    it.** Over http anybody on the path can BE the node: answer the genesis, the bindings, the
    nonce and the balance, and still rewrite everything after the genesis pin was satisfied.
    ``allow_insecure_http`` exists for a node on a private network the caller controls; the name
    is the warning. Any scheme but http and https is refused outright - ``urllib`` opens ``file:``
    URLs, so a client pointed at one would read a local file and parse it as the chain's answer.

    **Credentials in the URL are refused, and not repeated.** ``https://user:pass@host`` was
    accepted, kept as ``Client.endpoint`` and written into every error message, which is the text
    that gets logged. A node is not reached with a password; the refusal names the host only.
    """
    parts = urllib.parse.urlsplit(endpoint)
    if "@" in parts.netloc:
        host = parts.netloc.rpartition("@")[2]
        raise ValueError(
            f"refusing an endpoint that carries credentials before its host ({parts.scheme}://{host}): "
            "they would be kept in Client.endpoint and written into every error. A node is reached "
            "without them"
        )
    if parts.scheme == "https" and parts.hostname:
        return
    if parts.scheme != "http" or not parts.hostname:
        raise ValueError(
            f"refusing endpoint {endpoint!r}: a node is reached at https://host, or on this machine "
            "at http://127.0.0.1:port"
        )
    if _is_loopback(parts.hostname) or allow_insecure_http:
        return
    raise ValueError(
        f"refusing plain http to {parts.netloc}: anybody on the path could answer as this node and "
        "change what you sign. Use https://, or pass allow_insecure_http=True if this is a network "
        "you control and you accept that"
    )


#: The largest answer a client reads unless it is told otherwise, in bytes.
#:
#: Sixteen mebibytes: a ``blockRange`` of fifty full blocks is the largest answer a node sends, and
#: this is several times that. It exists because there was no limit at all - a 200 MB answer from a
#: node, a proxy or a captive portal was read whole, as bytes and then again as text, before
#: anything looked at it.
DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024 * 1024

#: One read off the socket. Small enough that the deadline is checked often.
_CHUNK = 64 * 1024

#: The id every request carries. One request per connection, so one id is enough to tell an answer
#: to this request from an answer to some other one.
RPC_ID = 1


def check_timeout(timeout: Any) -> float:
    """A timeout in seconds: a positive, finite number. ``None``, zero and a negative are refused.

    ``None`` meant "wait forever" to ``urllib`` and ``0`` failed later with an error about a
    non-blocking socket, so neither was the caller's intent.
    """
    if (
        not isinstance(timeout, (int, float))
        or isinstance(timeout, bool)
        or not math.isfinite(timeout)
        or timeout <= 0
    ):
        raise ValueError(
            f"timeout is how long one request may take in all, in seconds: a positive number, not "
            f"{timeout!r}"
        )
    return float(timeout)


def check_max_response_bytes(limit: Any) -> int:
    """A response size limit: a positive whole number of bytes."""
    if not isinstance(limit, int) or isinstance(limit, bool) or limit <= 0:
        raise ValueError(
            f"max_response_bytes is the largest answer this client reads, in bytes: a positive "
            f"whole number, not {limit!r}"
        )
    return limit


class _TooLarge(Exception):
    """Internal: the answer passed the limit."""


class Answer(NamedTuple):
    """One HTTP answer: its status, its headers and its body as bytes (empty for a redirect)."""

    status: int
    headers: Any
    body: bytes


class Wire:
    """One HTTP request at a time to one endpoint, with every limit this client keeps.

    ``urllib`` used to be the transport, and four of its defaults were wrong for a signing client:

    * it **followed redirects** - a POST answered ``302`` was re-issued as a GET to wherever the
      answer pointed, to any host and from https to plain http, past :func:`_check_endpoint`;
    * it **read proxies from the environment** - ``HTTP_PROXY`` routed every signed record through
      a party that can answer as the node, without the caller having said so;
    * its **timeout was per socket read** - a server sending a byte every half second never timed
      out;
    * it **read any amount** - there was no limit on an answer.

    ``http.client`` does none of the first two. The timeout is one deadline for the whole request,
    enforced by a watchdog that shuts the socket when it passes, so a slow drip of headers or body
    fails at ``timeout`` and not at the end of the drip; and the body is read in chunks against
    ``max_bytes``, after a declared ``content-length`` is checked against it. A redirect is never
    followed: its status is returned with an empty body, and the caller refuses it by name.

    **A proxy is not used, on purpose.** Nothing in this client reads ``HTTP_PROXY``,
    ``HTTPS_PROXY`` or ``NO_PROXY``. A deployment that must leave through a proxy runs a forwarder
    it controls on loopback and points the client at it; that choice is then visible in the
    endpoint rather than in the environment.

    Whether a failure happened before the request was written - which decides whether a retry may
    sign again - is the same line ``urllib`` drew: connecting, the TLS handshake and writing the
    request are :class:`NotDelivered`; anything after is :class:`OutcomeUnknown`.
    """

    def __init__(self, endpoint: str, timeout: float, max_bytes: int):
        self.endpoint = endpoint
        self.timeout = check_timeout(timeout)
        self.max_bytes = check_max_response_bytes(max_bytes)
        parts = urllib.parse.urlsplit(endpoint)
        self._https = parts.scheme == "https"
        self._host = parts.hostname or ""
        self._port = parts.port or (443 if self._https else 80)
        self._base_path = parts.path.rstrip("/")
        self._tls = ssl.create_default_context() if self._https else None

    def _connection(self) -> http.client.HTTPConnection:
        if self._https:
            return http.client.HTTPSConnection(self._host, self._port, timeout=self.timeout, context=self._tls)
        return http.client.HTTPConnection(self._host, self._port, timeout=self.timeout)

    def send(
        self,
        verb: str,
        path: str,
        body: bytes | None,
        label: str,
        params: Mapping[str, Any] | None = None,
    ) -> Answer:
        """One request. ``label`` names it in an error (the RPC method, or ``GET /path``)."""
        connection = self._connection()
        fired = threading.Event()

        def watchdog() -> None:
            fired.set()
            sock = connection.sock
            if sock is not None:
                try:
                    sock.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass

        deadline = time.monotonic() + self.timeout
        timer = threading.Timer(self.timeout, watchdog)
        timer.daemon = True
        timer.start()
        try:
            headers = {"accept": "application/json", "connection": "close"}
            if body is not None:
                headers["content-type"] = "application/json"
            try:
                connection.connect()
                connection.request(verb, (self._base_path + path) or "/", body=body, headers=headers)
            except (OSError, http.client.HTTPException) as error:
                reason = (
                    f"the request could not be written within {self.timeout} s"
                    if fired.is_set()
                    else str(getattr(error, "reason", None) or error) or type(error).__name__
                )
                raise NotDelivered(self.endpoint, label, reason) from None
            try:
                return self._answer(connection, deadline)
            except _TooLarge:
                raise OutcomeUnknown(
                    self.endpoint,
                    label,
                    f"{self.endpoint} answered more than {self.max_bytes} bytes, the max_response_bytes "
                    "this client reads; the rest was not read",
                    params=params,
                ) from None
            except (OSError, http.client.HTTPException, ValueError) as error:
                if fired.is_set() or isinstance(error, (TimeoutError, socket.timeout)) or time.monotonic() >= deadline:
                    what = f"no complete answer from {self.endpoint} within {self.timeout} s"
                else:
                    what = f"{self.endpoint} began to answer and was cut off: {error!r}"
                raise OutcomeUnknown(self.endpoint, label, what, params=params) from None
        finally:
            timer.cancel()
            connection.close()

    def _answer(self, connection: http.client.HTTPConnection, deadline: float) -> Answer:
        response = connection.getresponse()
        if 300 <= response.status < 400:
            return Answer(response.status, response.headers, b"")
        declared = response.getheader("content-length")
        if declared is not None and declared.strip().isdigit() and int(declared) > self.max_bytes:
            raise _TooLarge()
        chunks: list = []
        total = 0
        while True:
            if time.monotonic() >= deadline:
                raise TimeoutError("the deadline passed while the answer was arriving")
            chunk = response.read1(_CHUNK)
            if not chunk:
                break
            total += len(chunk)
            if total > self.max_bytes:
                raise _TooLarge()
            chunks.append(chunk)
        if response.length:
            # `read1` ends quietly at a close that left part of a declared length unsent.
            raise http.client.IncompleteRead(b"".join(chunks), response.length)
        return Answer(response.status, response.headers, b"".join(chunks))


def redirect_refusal(endpoint: str, label: str, status: int, headers: Any) -> str:
    """The sentence a refused redirect is reported in: the status, and where it pointed."""
    where = headers.get("location") if headers is not None else None
    pointed = f" to {where[:200]!r}" if isinstance(where, str) and where else ""
    return (
        f"{endpoint} answered {label} with HTTP {status}, a redirect{pointed}, and this client follows "
        "no redirect: one can move a signed record to another host, or from https to plain http. "
        "Point the client at the node itself"
    )


__all__: Iterable[str] = (
    "DEFAULT_MAX_RESPONSE_BYTES",
    "MethodNotFound",
    "NonceConflict",
    "NotDelivered",
    "OutcomeUnknown",
    "RpcError",
    "is_state_write",
    "retry_cost_of",
)
