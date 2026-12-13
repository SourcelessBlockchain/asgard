# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""What the transport refuses to do for a node, a proxy or a captive portal, tested on a socket.

Found by an independent review on 2026-12-01, each confirmed against a loopback stub:

* **no size cap**: a 200 MB answer was read whole into memory, twice (bytes, then text);
* **a timeout per socket read, not per request**: a server sending one byte every half second
  held a call with ``timeout=2`` for as long as it liked, and ``timeout=None`` meant forever;
* **redirects followed**: a POST answered ``302`` was re-issued as a GET to wherever the answer
  pointed, and the redirect target's body came back as the RPC result - past the check that
  refuses plain http to another machine;
* **proxies from the environment**: ``HTTP_PROXY`` routed every signed record through a proxy that
  can answer as the node;
* **userinfo in the endpoint**: accepted, and printed in every error;
* **the answer's JSON-RPC id**: never compared with the request's.

Every server here is a raw socket on a loopback port, because each behaviour is about the bytes.
"""

from __future__ import annotations

import json
import math
import os
import pathlib
import socket
import subprocess
import sys
import threading
import time
import unittest
from typing import Callable

from sourceless.client import Client, OutcomeUnknown, RpcError

MIB = 1024 * 1024
#: ``sdk/python``, where ``import sourceless`` resolves for a child interpreter.
SDK_ROOT = pathlib.Path(__file__).resolve().parents[1]


class RawNode:
    """A loopback socket that hands each request to ``behaviour(connection, head, body)``."""

    def __init__(self, behaviour: Callable):
        self.behaviour = behaviour
        self.requests: list = []
        self.listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.listener.bind(("127.0.0.1", 0))
        self.listener.listen(16)
        self.listener.settimeout(0.05)
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self._serve, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *_):
        self.stop.set()
        self.thread.join(timeout=5)
        self.listener.close()

    @property
    def endpoint(self) -> str:
        return f"http://127.0.0.1:{self.listener.getsockname()[1]}"

    def _serve(self):
        while not self.stop.is_set():
            try:
                connection, _ = self.listener.accept()
            except OSError:
                continue
            threading.Thread(target=self._one, args=(connection,), daemon=True).start()

    def _one(self, connection):
        try:
            connection.settimeout(10)
            raw = b""
            while b"\r\n\r\n" not in raw:
                chunk = connection.recv(65536)
                if not chunk:
                    return
                raw += chunk
            head, _, body = raw.partition(b"\r\n\r\n")
            lines = head.decode("latin-1").split("\r\n")
            length = 0
            for line in lines[1:]:
                name, _, value = line.partition(":")
                if name.strip().lower() == "content-length":
                    length = int(value.strip())
            while len(body) < length:
                chunk = connection.recv(65536)
                if not chunk:
                    break
                body += chunk
            self.requests.append(lines[0])
            self.behaviour(connection, lines[0], body)
        except OSError:
            pass
        finally:
            try:
                connection.close()
            except OSError:
                pass


def answer(status: int, body: bytes, headers: dict | None = None) -> Callable:
    def behaviour(connection, _head, _body):
        lines = [f"HTTP/1.1 {status} X", "content-type: application/json", f"content-length: {len(body)}"]
        lines += [f"{name}: {value}" for name, value in (headers or {}).items()]
        lines += ["connection: close", "", ""]
        connection.sendall("\r\n".join(lines).encode("latin-1") + body)

    return behaviour


def rpc(result, *, id_=1) -> bytes:
    return json.dumps({"jsonrpc": "2.0", "id": id_, "result": result}).encode("utf-8")


STATUS = {"chainId": 31337, "chainHeight": "1"}


class AnAnswerHasASizeLimit(unittest.TestCase):
    def test_the_default_is_sixteen_mebibytes(self):
        self.assertEqual(Client("http://127.0.0.1:1").max_response_bytes, 16 * MIB)

    def test_refuses_an_answer_that_declares_more_than_the_limit(self):
        padding = "x" * (64 * 1024)
        body = rpc({**STATUS, "padding": padding})
        with RawNode(answer(200, body)) as node:
            with self.assertRaises(OutcomeUnknown) as caught:
                Client(node.endpoint, timeout=5.0, max_response_bytes=16 * 1024).status()
        self.assertIn("16384", str(caught.exception))
        self.assertIn("max_response_bytes", str(caught.exception))

    def test_refuses_an_answer_with_no_length_once_it_passes_the_limit(self):
        # No content-length: the answer ends when the connection closes, so only counting the bytes
        # as they arrive can stop it. Four mebibytes against a one-mebibyte limit.
        def endless(connection, _head, _body):
            connection.sendall(b"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\nconnection: close\r\n\r\n")
            connection.sendall(b'{"jsonrpc":"2.0","id":1,"result":"')
            for _ in range(64):
                connection.sendall(b"y" * 65536)
            connection.sendall(b'"}')

        with RawNode(endless) as node:
            with self.assertRaises(OutcomeUnknown) as caught:
                Client(node.endpoint, timeout=10.0, max_response_bytes=MIB).status()
        self.assertIn("max_response_bytes", str(caught.exception))

    def test_an_answer_inside_the_limit_is_read(self):
        with RawNode(answer(200, rpc(STATUS))) as node:
            self.assertEqual(Client(node.endpoint, max_response_bytes=1024).status(), STATUS)

    def test_a_get_route_is_held_to_the_limit_too(self):
        body = json.dumps({"ok": True, "padding": "z" * 4096}).encode("utf-8")
        with RawNode(answer(200, body)) as node:
            with self.assertRaises(OutcomeUnknown):
                Client(node.endpoint, timeout=5.0, max_response_bytes=1024).health()

    def test_refuses_a_limit_that_means_nothing(self):
        for bad in (0, -1, 1.5, True, None, "16"):
            with self.subTest(bad=bad):
                with self.assertRaises((TypeError, ValueError)):
                    Client("http://127.0.0.1:1", max_response_bytes=bad)


class TheTimeoutCoversTheWholeRequest(unittest.TestCase):
    def test_a_body_sent_one_byte_at_a_time_fails_at_the_timeout(self):
        body = rpc(STATUS)

        def drip(connection, _head, _body):
            connection.sendall(
                b"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n"
                + f"content-length: {len(body)}\r\n\r\n".encode("latin-1")
            )
            for byte in body:
                connection.sendall(bytes([byte]))
                time.sleep(0.2)

        with RawNode(drip) as node:
            started = time.monotonic()
            with self.assertRaises(OutcomeUnknown) as caught:
                Client(node.endpoint, timeout=1.0).status()
            took = time.monotonic() - started
        self.assertLess(took, 3.0, f"a 1 s timeout took {took:.1f} s")
        self.assertIn("1.0 s", str(caught.exception))

    def test_headers_sent_one_byte_at_a_time_fail_at_the_timeout(self):
        def drip(connection, _head, _body):
            for byte in b"HTTP/1.1 200 OK\r\nx-slow: " + b"a" * 400:
                connection.sendall(bytes([byte]))
                time.sleep(0.05)

        with RawNode(drip) as node:
            started = time.monotonic()
            with self.assertRaises(OutcomeUnknown):
                Client(node.endpoint, timeout=1.0).status()
            took = time.monotonic() - started
        self.assertLess(took, 3.0, f"a 1 s timeout took {took:.1f} s")

    def test_a_get_route_has_the_same_deadline(self):
        def drip(connection, _head, _body):
            connection.sendall(b"HTTP/1.1 200 OK\r\ncontent-length: 400\r\n\r\n")
            for _ in range(400):
                connection.sendall(b" ")
                time.sleep(0.05)

        with RawNode(drip) as node:
            started = time.monotonic()
            with self.assertRaises(OutcomeUnknown):
                Client(node.endpoint, timeout=1.0).health()
            took = time.monotonic() - started
        self.assertLess(took, 3.0, f"a 1 s timeout took {took:.1f} s")

    def test_refuses_a_timeout_that_is_not_a_positive_number(self):
        for bad in (None, 0, 0.0, -1, math.nan, math.inf, True, "15"):
            with self.subTest(bad=bad):
                with self.assertRaises((TypeError, ValueError)):
                    Client("http://127.0.0.1:1", timeout=bad)


class ARedirectIsNotFollowed(unittest.TestCase):
    def test_a_read_answered_with_a_redirect_is_refused_naming_the_status(self):
        for status in (301, 302, 303, 307, 308):
            with self.subTest(status=status):
                with RawNode(answer(status, b"", {"location": "/landed"})) as node:
                    with self.assertRaises(RpcError) as caught:
                        Client(node.endpoint, timeout=5.0).status()
                    self.assertEqual(len(node.requests), 1, node.requests)
                self.assertNotIsInstance(caught.exception, OutcomeUnknown)
                self.assertEqual(caught.exception.http_status, status)
                self.assertIn(str(status), str(caught.exception))
                self.assertIn("redirect", str(caught.exception))

    def test_a_write_answered_with_a_redirect_is_an_unknown_outcome(self):
        # A redirect is not on the wallet's list of statuses that prove a call was not taken, so a
        # write that met one is reported as possibly taken, with the status named.
        with RawNode(answer(302, b"", {"location": "/landed"})) as node:
            with self.assertRaises(OutcomeUnknown) as caught:
                Client(node.endpoint, timeout=5.0).submit_transaction({"id": "x"})
            self.assertEqual(node.requests, ["POST / HTTP/1.1"])
        self.assertEqual(caught.exception.http_status, 302)
        self.assertIn("302", str(caught.exception))

    def test_a_get_route_is_not_redirected_either(self):
        with RawNode(answer(301, b"", {"location": "http://192.0.2.1/health"})) as node:
            with self.assertRaises(RpcError) as caught:
                Client(node.endpoint, timeout=5.0).health()
            self.assertEqual(len(node.requests), 1)
        self.assertEqual(caught.exception.http_status, 301)
        self.assertIn("redirect", str(caught.exception))


class TheEnvironmentsProxyIsNotUsed(unittest.TestCase):
    """In a fresh interpreter, because ``urllib`` reads the environment once and caches its opener."""

    def test_http_proxy_in_the_environment_does_not_see_the_request(self):
        with RawNode(answer(200, rpc({"proxied": True}))) as proxy, RawNode(answer(200, rpc(STATUS))) as node:
            environment = {
                key: value for key, value in os.environ.items() if not key.lower().endswith("_proxy")
            }
            environment.update(
                HTTP_PROXY=proxy.endpoint, http_proxy=proxy.endpoint,
                HTTPS_PROXY=proxy.endpoint, https_proxy=proxy.endpoint,
            )
            script = (
                "import json, sys\n"
                "from sourceless.client import Client\n"
                "print(json.dumps(Client(sys.argv[1], timeout=5.0).status()))\n"
            )
            ran = subprocess.run(
                [sys.executable, "-c", script, node.endpoint],
                cwd=str(SDK_ROOT), env=environment, capture_output=True, text=True, timeout=60,
            )
            self.assertEqual(ran.returncode, 0, ran.stderr)
            self.assertEqual(json.loads(ran.stdout), STATUS)
            self.assertEqual(proxy.requests, [])
            self.assertEqual(len(node.requests), 1)


class AnEndpointCarriesNoCredentials(unittest.TestCase):
    def test_refuses_userinfo_without_repeating_it(self):
        for endpoint in (
            "https://someone:hunter2-secret@node.example",
            "http://someone:hunter2-secret@127.0.0.1:8083",
            "https://hunter2-secret@node.example",
        ):
            with self.subTest(endpoint=endpoint.split("@")[1]):
                with self.assertRaises(ValueError) as caught:
                    Client(endpoint)
                self.assertNotIn("hunter2-secret", str(caught.exception))
                self.assertIn("credentials", str(caught.exception))


class TheAnswerIsForThisRequest(unittest.TestCase):
    def test_an_answer_carrying_another_id_is_refused(self):
        for other in (2, "1", True, 1.5):
            with self.subTest(other=other):
                with RawNode(answer(200, rpc(STATUS, id_=other))) as node:
                    with self.assertRaises(OutcomeUnknown) as caught:
                        Client(node.endpoint, timeout=5.0).status()
                self.assertIn("id", str(caught.exception))

    def test_an_answer_with_the_same_id_or_none_is_read(self):
        for same in (1, None):
            with self.subTest(same=same):
                with RawNode(answer(200, rpc(STATUS, id_=same))) as node:
                    self.assertEqual(Client(node.endpoint, timeout=5.0).status(), STATUS)


if __name__ == "__main__":
    unittest.main()
