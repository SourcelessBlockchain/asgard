# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""A scripted node on a loopback port in 61750-61799, for the tests that need a real socket.

NOT a ``test_*.py`` module, so the loader does not collect it. It exists because the delivery
tests are about what a SOCKET does - a connection dropped after the request arrived, an answer
cut off after its headers, a node that never answers - and an injected transport cannot show
which of those ``urllib`` reports in which way. The port range is fixed rather than ephemeral so a
run never lands on a port another job on the same host was promised.
"""

from __future__ import annotations

import json
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable

PORTS = range(61750, 61800)


def free_port_in_range() -> int:
    """A port in the range that nothing is listening on right now, for a refused-connection test."""
    for port in PORTS:
        probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            probe.bind(("127.0.0.1", port))
        except OSError:
            continue
        finally:
            probe.close()
        return port
    raise RuntimeError("no free port in 61750-61799")


# Raw behaviours a step may take instead of answering. Each receives the handler.
def drop(handler) -> None:
    """Read the whole request, then close the connection without a byte of answer."""
    handler.close_connection = True
    handler.connection.shutdown(socket.SHUT_RDWR)


def hang(seconds: float) -> Callable:
    def behaviour(handler) -> None:
        time.sleep(seconds)
        handler.close_connection = True

    return behaviour


def cut(handler) -> None:
    """Headers promising a body, half of it, then the connection closed."""
    handler.send_response(200)
    handler.send_header("content-type", "application/json")
    handler.send_header("content-length", "400")
    handler.end_headers()
    handler.wfile.write(b'{"jsonrpc":"2.0",')
    handler.wfile.flush()
    handler.close_connection = True
    handler.connection.shutdown(socket.SHUT_RDWR)


class _Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):  # noqa: D102 - silence, so a test run reads as a test run
        return

    def do_POST(self):  # noqa: N802
        length = int(self.headers.get("content-length") or 0)
        request = json.loads(self.rfile.read(length).decode("utf-8"))
        self.server.received.append(request)
        step = self.server.next_step(request.get("method"))
        if callable(step):
            step(self)
            return
        if isinstance(step, dict) and "error" in step:
            body: Any = {"jsonrpc": "2.0", "id": request.get("id"), "error": step["error"]}
        else:
            body = {"jsonrpc": "2.0", "id": request.get("id"), "result": step}
        raw = json.dumps(body).encode("utf-8")
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class _Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, script, default):
        super().__init__(address, _Handler)
        self.script = script
        self.default = default
        self.received: list = []
        self.used: dict = {}
        self.lock = threading.Lock()

    def next_step(self, method):
        with self.lock:
            steps = self.script.get(method)
            if steps is None:
                return self.default.get(method)
            index = min(self.used.get(method, 0), len(steps) - 1)
            self.used[method] = self.used.get(method, 0) + 1
            return steps[index]


class ScriptedNode:
    """One behaviour per call for each method, the last one repeating; ``default`` for the rest."""

    def __init__(self, script: dict, default: dict | None = None):
        self.server = None
        for port in PORTS:
            try:
                self.server = _Server(("127.0.0.1", port), script, default or {})
                break
            except OSError:
                continue
        if self.server is None:
            raise RuntimeError("no free port in 61750-61799")
        self.thread = threading.Thread(
            target=self.server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True
        )

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *_):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)

    @property
    def endpoint(self) -> str:
        host, port = self.server.server_address[:2]
        return f"http://{host}:{port}"

    @property
    def received(self) -> list:
        return self.server.received

    def posts(self, method: str) -> list:
        return [request for request in self.received if request.get("method") == method]
