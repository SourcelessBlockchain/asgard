# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""Refusals that arrive as something other than a JSON-RPC envelope, against a stub node.

Every case here was reproduced on 2026-11-28 against the shipped client: the wallet proxy's 403 and
429 bodies carry ``error`` as a SENTENCE, and ``.get`` was called on that string, so an
``AttributeError`` escaped every ``except RpcError`` a caller wrote; an HTTP 500 answering ``{}``
returned None, a success with no value; and a refused GET dropped the body, so ``/ready`` said
"HTTP 503" and not why.

The stub is a loopback socket answering one fixed status, body and header set, so the client's own
``urllib`` path is what is tested and nothing about it is mocked.

Run: ``python -m unittest discover -s sdk/python/tests -t sdk/python``
"""

from __future__ import annotations

import json
import re
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from sourceless.client import Client, MethodNotFound, NotDelivered, OutcomeUnknown, RpcError
from sourceless.transport import REFUSED_CODE, REFUSED_STATUS, retry_after_of

from .monorepo import beside

WALLET_403 = {"error": "this wallet forwards only the methods its page calls, and deployContract is not one of them"}
WALLET_429 = {
    "error": "this wallet is answering too many calls from your address. Try again in 7 s. "
    "That call was not sent to the node."
}


class _Fixed(BaseHTTPRequestHandler):
    """Every request, GET or POST, answered with the server's one status, body and headers."""

    protocol_version = "HTTP/1.1"

    def log_message(self, *args):  # noqa: D102 - silence, so a test run reads as a test run
        return

    def do_GET(self):  # noqa: N802
        self._answer()

    def do_POST(self):  # noqa: N802
        length = int(self.headers.get("content-length") or 0)
        self.rfile.read(length)
        self._answer()

    def _answer(self):
        status, body, headers = self.server.fixed
        raw = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json")
        for name, value in headers.items():
            self.send_header(name, value)
        self.send_header("content-length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class Answering:
    """A loopback node that answers ``status``, ``body`` and ``headers`` to everything."""

    def __init__(self, status: int, body, headers=None):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), _Fixed)
        self.server.fixed = (status, body, dict(headers or {}))
        self.thread = threading.Thread(
            target=self.server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True
        )

    def __enter__(self) -> Client:
        self.thread.start()
        host, port = self.server.server_address[:2]
        return Client(f"http://{host}:{port}", timeout=5.0)

    def __exit__(self, *_):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)


class ARefusalWrittenAsASentence(unittest.TestCase):
    def test_is_an_rpc_error_with_the_sentence_and_the_status(self):
        with Answering(403, WALLET_403) as client:
            with self.assertRaises(RpcError) as caught:
                client.call("deployContract", {})
        error = caught.exception
        self.assertNotIsInstance(error, (OutcomeUnknown, NotDelivered))
        self.assertEqual(error.code, -1)
        self.assertEqual(error.message, WALLET_403["error"])
        self.assertEqual(error.http_status, 403)
        self.assertIsNone(error.retry_after_ms)

    def test_keeps_the_wait_a_429_asked_for(self):
        with Answering(429, WALLET_429, {"retry-after": "7"}) as client:
            with self.assertRaises(RpcError) as caught:
                client.status()
        self.assertEqual(caught.exception.http_status, 429)
        self.assertEqual(caught.exception.retry_after_ms, 7000)
        self.assertIn("Try again in 7 s", caught.exception.message)


class AnEnvelopeRefusal(unittest.TestCase):
    def test_prefers_the_nodes_exact_wait_to_the_rounded_header(self):
        body = {
            "jsonrpc": "2.0",
            "id": None,
            "error": {
                "code": -32000,
                "message": "this address is calling faster than its budget allows",
                "data": {"retryAfterMs": 1500},
            },
        }
        with Answering(429, body, {"retry-after": "2"}) as client:
            with self.assertRaises(RpcError) as caught:
                client.status()
        self.assertEqual(caught.exception.code, -32000)
        self.assertEqual(caught.exception.http_status, 429)
        self.assertEqual(caught.exception.retry_after_ms, 1500)

    def test_a_missing_verb_still_names_what_the_node_answers(self):
        body = {
            "jsonrpc": "2.0",
            "id": 1,
            "error": {"code": -32601, "message": "there is no method 'blockRange'", "data": {"methods": ["getStatus"]}},
        }
        with Answering(200, body) as client:
            with self.assertRaises(MethodNotFound) as caught:
                client.call("blockRange", {})
        self.assertEqual(caught.exception.available, ("getStatus",))
        self.assertEqual(caught.exception.http_status, 200)


class NeitherAResultNorAnError(unittest.TestCase):
    def test_on_a_status_that_is_not_2xx_is_an_unknown_outcome(self):
        with Answering(500, {}) as client:
            with self.assertRaises(OutcomeUnknown) as caught:
                client.status()
        self.assertTrue(caught.exception.retry_safe)
        self.assertIn("HTTP 500 with neither a result nor an error", str(caught.exception))

    def test_for_a_write_says_do_not_sign_it_again(self):
        with Answering(502, {}) as client:
            with self.assertRaises(OutcomeUnknown) as caught:
                client.call("submitTransaction", {"record": {}})
        self.assertFalse(caught.exception.retry_safe)
        self.assertIn("Do not sign it again", str(caught.exception))

    def test_a_null_result_is_still_a_null_result(self):
        with Answering(200, {"jsonrpc": "2.0", "id": 1, "result": None}) as client:
            self.assertIsNone(client.call("blockByHeight", {"height": 9}))


class ARefusedGet(unittest.TestCase):
    def test_carries_the_reason_and_the_status(self):
        body = {"ready": False, "reason": "this node is 412 blocks behind its peers"}
        with Answering(503, body) as client:
            with self.assertRaises(RpcError) as caught:
                client.health()
        self.assertEqual(caught.exception.http_status, 503)
        self.assertIn("refused with HTTP 503: this node is 412 blocks behind", caught.exception.message)
        self.assertEqual(caught.exception.data, body)

    def test_carries_a_body_that_is_not_json_and_the_wait(self):
        with Answering(429, b"slow down", {"retry-after": "3"}) as client:
            with self.assertRaises(RpcError) as caught:
                client.health()
        self.assertIn("HTTP 429: slow down", caught.exception.message)
        self.assertEqual(caught.exception.data, "slow down")
        self.assertEqual(caught.exception.retry_after_ms, 3000)


class RetryAfter(unittest.TestCase):
    def test_reads_seconds_and_a_date_and_invents_nothing(self):
        now = 1795867200.0  # 2026-11-28T12:00:00Z
        self.assertEqual(retry_after_of(None, {"retry-after": "5"}, now), 5000)
        self.assertEqual(retry_after_of(None, {"retry-after": "Sat, 28 Nov 2026 12:00:04 GMT"}, now), 4000)
        self.assertIsNone(retry_after_of(None, {"retry-after": "soon"}, now))
        self.assertIsNone(retry_after_of(None, {}, now))
        self.assertEqual(retry_after_of({"retryAfterMs": 250}, {"retry-after": "9"}, now), 250)


#: The wallet's 502 when the node behind it gave no answer: ``unansweredBody``, ``src/wallet/gna-fate.ts``.
WALLET_502_UNKNOWN = {
    "error": "this wallet could not reach the node behind it: socket hang up. Whether it arrived is "
    "not known: check before sending it again.",
    "delivered": "unknown",
}
WALLET_502_NEVER = {
    "error": "this wallet could not reach the node behind it: connect ECONNREFUSED 127.0.0.1:8083. "
    "That request was not sent.",
    "delivered": "never",
}


class ANonEnvelopeRefusalIsReadByItsStatus(unittest.TestCase):
    def test_is_held_to_the_wallets_own_list(self):
        fate = beside(self, "src", "wallet", "gna-fate.ts").read_text(encoding="utf-8")
        listed = re.search(r"FATE_REFUSED_STATUS = new Set\(\[([0-9, ]+)\]\)", fate)
        self.assertIsNotNone(listed, "FATE_REFUSED_STATUS was not found in src/wallet/gna-fate.ts")
        wallet = sorted(int(part) for part in listed.group(1).split(","))
        self.assertEqual(sorted(REFUSED_STATUS), wallet)

    def test_is_held_to_the_wallets_own_list_of_codes(self):
        fate = beside(self, "src", "wallet", "gna-fate.ts").read_text(encoding="utf-8")
        listed = re.search(r"FATE_REFUSED_CODE = new Set\(\[([-0-9, ]+)\]\)", fate)
        self.assertIsNotNone(listed, "FATE_REFUSED_CODE was not found in src/wallet/gna-fate.ts")
        wallet = sorted(int(part) for part in listed.group(1).split(","))
        self.assertEqual(sorted(REFUSED_CODE), wallet)

    def test_believes_delivered_never_only_on_a_502(self):
        with Answering(500, WALLET_502_NEVER) as client:
            with self.assertRaises(OutcomeUnknown) as caught:
                client.call("submitTransaction", {"record": {}})
        self.assertFalse(caught.exception.retry_safe)

    def test_the_wallets_502_on_a_transfer_is_unknown_never_refused(self):
        with Answering(502, WALLET_502_UNKNOWN) as client:
            with self.assertRaises(OutcomeUnknown) as caught:
                client.call("submitTransaction", {"record": {}})
        self.assertFalse(caught.exception.retry_safe)
        self.assertEqual(caught.exception.http_status, 502)
        self.assertIn("Whether it arrived is not known", str(caught.exception))
        self.assertIn("Do not sign it again", str(caught.exception))

    def test_the_wallets_502_for_a_node_never_reached_is_not_delivered(self):
        with Answering(502, WALLET_502_NEVER) as client:
            with self.assertRaises(NotDelivered) as caught:
                client.call("submitTransaction", {"record": {}})
        self.assertTrue(caught.exception.retry_safe)
        self.assertEqual(caught.exception.http_status, 502)

    def test_a_sentence_outside_the_list_is_unknown_a_read_included(self):
        for status in (200, 408, 409, 500, 503):
            with Answering(status, {"error": "something went wrong"}) as client:
                with self.assertRaises(OutcomeUnknown, msg=f"HTTP {status}") as caught:
                    client.status()
            self.assertTrue(caught.exception.retry_safe)
            self.assertEqual(caught.exception.http_status, status)


#: The cases the two clients are held to agree on; the same table is in ``js/test/http-refusals.test.mjs``.
AGREEMENT = [
    (200, {"jsonrpc": "2.0", "id": 1, "error": {}}, "OutcomeUnknown", None),
    (400, {"jsonrpc": "2.0", "id": 1, "error": {}}, "RpcError", -1),
    (200, {"jsonrpc": "2.0", "id": 1, "error": 0, "result": "r"}, "result", "r"),
    (200, {"jsonrpc": "2.0", "id": 1, "error": None, "result": "r"}, "result", "r"),
    (500, {"jsonrpc": "2.0", "id": 1, "error": 0}, "OutcomeUnknown", None),
    (200, {"jsonrpc": "2.0", "id": 1, "error": {"code": "abc", "message": "m"}}, "RpcError", -1),
    (200, {"jsonrpc": "2.0", "id": 1, "error": {"code": "-32602", "message": "m"}}, "RpcError", -32602),
    (200, {"jsonrpc": "2.0", "id": 1, "error": {"code": 1.5, "message": "m"}}, "RpcError", -1),
    (200, {"jsonrpc": "2.0", "id": 1, "error": {"message": "m"}}, "RpcError", 0),
    (502, {"jsonrpc": "2.0", "id": 1, "error": {"code": -32001, "message": "m"}}, "RpcError", -32001),
]

#: A state write's envelope, held to the wallet's rule; the same rows are in the JavaScript table.
#: (status, body, class, code, retry_safe, http_status)
WRITE_AGREEMENT = [
    (200, {"error": {"code": -32602, "message": "m"}}, "RpcError", -32602, None, None),
    (200, {"error": {"code": -32001, "message": "m"}}, "RpcError", -32001, None, None),
    (200, {"error": {"code": -32603, "message": "m"}}, "OutcomeUnknown", None, False, 200),
    (200, {"error": {"message": "m"}}, "OutcomeUnknown", None, False, None),
    (500, {"error": {"code": -32001, "message": "m"}}, "OutcomeUnknown", None, False, 500),
    (429, {"error": {"code": -32603, "message": "m"}}, "RpcError", -32603, None, None),
    (200, {"error": {"code": -32601, "message": "m"}}, "MethodNotFound", -32601, None, None),
    (431, {"error": "request header fields too large"}, "RpcError", -1, None, None),
]


class TheCasesBothClientsAgreeOn(unittest.TestCase):
    def test_every_case(self):
        for index, (status, body, then, expected) in enumerate(AGREEMENT):
            with self.subTest(case=index, status=status, error=body.get("error")):
                with Answering(status, body) as client:
                    if then == "result":
                        self.assertEqual(client.call("getStatus", {}), expected)
                        continue
                    with self.assertRaises(RpcError) as caught:
                        client.call("getStatus", {})
                self.assertEqual(type(caught.exception).__name__, then)
                if expected is not None:
                    self.assertEqual(caught.exception.code, expected)

    def test_every_write_case(self):
        for index, (status, body, then, code, retry_safe, http_status) in enumerate(WRITE_AGREEMENT):
            with self.subTest(case=index, status=status, error=body.get("error")):
                with Answering(status, {"jsonrpc": "2.0", "id": 1, **body}) as client:
                    with self.assertRaises(RpcError) as caught:
                        client.call("submitTransaction", {"record": {}})
                self.assertEqual(type(caught.exception).__name__, then)
                if code is not None:
                    self.assertEqual(caught.exception.code, code)
                if retry_safe is not None:
                    self.assertEqual(caught.exception.retry_safe, retry_safe)
                if http_status is not None:
                    self.assertEqual(caught.exception.http_status, http_status)

    def test_reads_retry_after_only_as_ascii_seconds_or_a_gmt_fixdate(self):
        now = 1795867200.0  # 2026-11-28T12:00:00Z
        self.assertEqual(retry_after_of(None, {"retry-after": " 5 "}, now), 5000)
        for value in (
            "Saturday, 28-Nov-26 12:00:04 GMT",
            "Sat, 28 Nov 2026 12:00:04 +0000",
            "Sat, 28 Nov 2026 12:00:04 -0000",
            "2026-11-28T12:00:04Z",
            "٣",
            "-1",
        ):
            self.assertIsNone(retry_after_of(None, {"retry-after": value}, now), value)


if __name__ == "__main__":
    unittest.main()
