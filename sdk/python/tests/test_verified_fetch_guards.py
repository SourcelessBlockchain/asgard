# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""``verified_fetch`` against the inputs a security review named.

The twin of ``sdk/js/test/verified-fetch-guards.test.mjs``: answers nested past any parser's comfort, paths that
are not text, one door under two spellings, a chain the caller did not expect, a read that never ends, holders
and doors on private addresses, and upstream words that must not reach an error message.
"""

from __future__ import annotations

import json
import socket
import threading
import time
import unittest

from sourceless import hostless
from sourceless.hosts import is_private_host, normal_host
from sourceless.transport import RpcError
from sourceless.verified_fetch import VerifiedFetchError, anchored_root, verified_fetch

from .hostless_fixtures import BINDING, DOOR_A, DOOR_B, HOSTLESS, KEEPER, World, plaintext_of, space_row

SITE, THREE, _EMPTY = HOSTLESS["contents"]
DEEP = 100_000
DEEP_TEXT = "[" * DEEP + "]" * DEEP
MARK = "UPSTREAM-WORDS-7e1"


def _bundle_with_index(text: str) -> bytes:
    index = text.encode("utf-8", "surrogatepass")
    return b"sourceless-hostless-site-v1\n" + len(index).to_bytes(4, "big") + index


class Refusals(unittest.TestCase):
    def refusal(self, call) -> VerifiedFetchError:
        with self.assertRaises(VerifiedFetchError) as caught:
            call()
        return caught.exception

    def read(self, world: World, vector: dict, holder: str = KEEPER, **options) -> VerifiedFetchError:
        options.setdefault("root_hex", vector["manifest"]["rootHex"])
        return self.refusal(lambda: verified_fetch(vector["spaceId"], holder, http_get=world.http_get, rpc_call=world.rpc_call, **options))


class NestingAndTextNoParserShouldBeTrustedWith(Refusals):
    def test_refuses_a_manifest_nested_100000_deep_as_a_manifest(self):
        root = SITE["manifest"]["rootHex"]
        body = ('{"manifest":' + DEEP_TEXT + "}").encode("utf-8")
        world = World(SITE, change=lambda url, answer: (200, body) if url.endswith(root) else answer)
        self.assertEqual(self.read(world, SITE).check, "manifest")

    def test_refuses_a_door_whose_answer_is_nested_100000_deep_with_root(self):
        def deep_door(_door, _method, _params):
            return json.loads(DEEP_TEXT)
        error = self.refusal(lambda: verified_fetch(SITE["spaceId"], KEEPER, rpc_urls=[DOOR_A, DOOR_B], rpc_call=deep_door))
        self.assertEqual(error.check, "root")
        error = self.refusal(lambda: anchored_root(SITE["spaceId"], [DOOR_A, DOOR_B], rpc_call=deep_door))
        self.assertEqual(error.check, "root")

    def test_refuses_a_bundle_index_nested_deep_and_a_lone_surrogate_path(self):
        with self.assertRaises(hostless.CoronaRefusal):
            hostless.unpack_corona(_bundle_with_index('{"files":' + DEEP_TEXT + "}"))
        row = '{"length":0,"path":"\\ud800","sha256":"' + "0" * 64 + '","type":"application/octet-stream"}'
        with self.assertRaises(hostless.CoronaRefusal):
            hostless.unpack_corona(_bundle_with_index('{"files":[' + row + "]}"))

    def test_refuses_a_holder_with_a_port_that_is_not_one_or_an_empty_query_or_fragment(self):
        world = World(SITE)
        for holder in ("https://keeper.example:99999", "https://keeper.example/?", "https://keeper.example/#", "https://keeper.example?", "https://[::1"):
            self.assertEqual(self.read(world, SITE, holder=holder).check, "input", holder)
        for doors in (["https://door-a.example:99999", DOOR_B], ["https://[::1", DOOR_B]):
            self.assertEqual(self.read(world, SITE, rpc_urls=doors).check, "input", doors)
        self.assertEqual(world.asked, [])

    def test_turns_any_other_fault_into_a_refusal_with_the_stage_it_was_in(self):
        def broken_get(_url, _cap, _timeout):
            raise KeyError("a fault nobody has thought of")
        error = self.refusal(lambda: verified_fetch(SITE["spaceId"], KEEPER, root_hex=SITE["manifest"]["rootHex"], http_get=broken_get))
        self.assertEqual(error.check, "manifest")


class TwoDoorsAreTwoHostsOnTheChainTheCallerExpected(Refusals):
    def test_normalises_a_host(self):
        self.assertEqual(normal_host("https://Door-A.Example.:8443/rpc"), normal_host("http://door-a.example"))
        self.assertEqual(normal_host("https://[::1]:9/"), "[::1]")
        self.assertEqual(normal_host("https://[0:0::1]/"), "[::1]")
        self.assertEqual(normal_host("https://0x7f.1/"), "127.0.0.1")
        self.assertNotEqual(normal_host("https://10.0.0.1"), normal_host("https://10.0.0.2"))

    def test_refuses_one_host_named_twice_under_two_spellings_or_two_ports(self):
        world = World(SITE)
        for doors in ([DOOR_A, "http://DOOR-A.example.:8443"], ["https://10.0.0.1", "https://10.0.0.1:444"]):
            error = self.refusal(lambda doors=doors: anchored_root(SITE["spaceId"], doors, rpc_call=world.rpc_call, allow_insecure_http=True))
            self.assertEqual(error.check, "root", doors)
        self.assertEqual(world.asked, [])

    def test_takes_an_expected_chain_binding_and_refuses_doors_on_another_chain(self):
        world = World(SITE)
        root = anchored_root(SITE["spaceId"], [DOOR_A, DOOR_B], rpc_call=world.rpc_call, expect_chain_binding_hex=BINDING)
        self.assertEqual(root, SITE["manifest"]["rootHex"])
        other = "bb" * 32
        error = self.refusal(lambda: verified_fetch(SITE["spaceId"], KEEPER, rpc_urls=[DOOR_A, DOOR_B], rpc_call=world.rpc_call, expect_chain_binding_hex=other))
        self.assertEqual(error.check, "root")
        error = self.refusal(lambda: anchored_root(SITE["spaceId"], [DOOR_A, DOOR_B], rpc_call=world.rpc_call, expect_chain_binding_hex="xyz"))
        self.assertEqual(error.check, "input")

    def test_compares_door_fields_strictly(self):
        for change in ({"priceMinor": 0}, {"priceMinor": "00"}, {"visibility": ["public"]}, {"creator": 7}):
            row = space_row(SITE, **change)
            world = World(SITE, spaces={DOOR_A: row, DOOR_B: row})
            error = self.refusal(lambda world=world: anchored_root(SITE["spaceId"], [DOOR_A, DOOR_B], rpc_call=world.rpc_call))
            self.assertEqual(error.check, "root", change)


class _NeverAnswers:
    """A loopback server that takes a connection and says nothing until the test is over."""

    def __init__(self, test: unittest.TestCase):
        self.over = threading.Event()
        self.listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.listener.bind(("127.0.0.1", 0))
        self.listener.listen(8)
        self.held: list[socket.socket] = []
        threading.Thread(target=self._take, daemon=True).start()
        test.addCleanup(self.close)

    def _take(self):
        while not self.over.is_set():
            try:
                connection, _ = self.listener.accept()
            except OSError:
                return
            self.held.append(connection)

    def close(self):
        self.over.set()
        for connection in [self.listener, *self.held]:
            connection.close()

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.listener.getsockname()[1]}"


class OneDeadlineForTheWholeRead(Refusals):
    def test_stops_a_read_whose_requests_are_each_quick_enough_and_together_are_not(self):
        world = World(THREE)

        def slow(url, cap, timeout):
            time.sleep(0.04)
            return world.http_get(url, cap, timeout)
        started = time.monotonic()
        error = self.refusal(lambda: verified_fetch(THREE["spaceId"], KEEPER, root_hex=THREE["manifest"]["rootHex"], http_get=slow, timeout=10, deadline=0.1))
        self.assertEqual(error.check, "transport")
        self.assertIn("deadline", str(error))
        self.assertLess(time.monotonic() - started, 2)

    def test_gives_each_request_no_more_than_what_is_left(self):
        world = World(THREE)
        given: list[float] = []

        def watched(url, cap, timeout):
            given.append(timeout)
            return world.http_get(url, cap, timeout)
        verified_fetch(THREE["spaceId"], KEEPER, root_hex=THREE["manifest"]["rootHex"], http_get=watched, timeout=60, deadline=5)
        self.assertTrue(given and all(0 < timeout <= 5 for timeout in given), given)

    def test_stops_a_keeper_that_never_answers_at_the_deadline_not_at_the_per_request_timeout(self):
        server = _NeverAnswers(self)
        started = time.monotonic()
        error = self.refusal(lambda: verified_fetch(SITE["spaceId"], server.url, root_hex=SITE["manifest"]["rootHex"], timeout=60, deadline=0.3))
        self.assertEqual(error.check, "transport")
        self.assertLess(time.monotonic() - started, 5)

    def test_reads_everything_when_the_deadline_is_long_enough(self):
        world = World(THREE)
        self.assertEqual(verified_fetch(THREE["spaceId"], KEEPER, root_hex=THREE["manifest"]["rootHex"], http_get=world.http_get, deadline=30), plaintext_of(THREE))
        for bad in (-1, 0, float("nan"), "5", True):
            self.assertEqual(self.read(World(THREE), THREE, deadline=bad).check, "input", bad)


class HoldersAndDoorsACallerDidNotMeanToReach(Refusals):
    def test_names_private_loopback_and_link_local_hosts_and_leaves_public_ones_alone(self):
        for host in ("localhost", "a.localhost", "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.0.1",
                     "169.254.1.1", "100.64.0.1", "0.0.0.0", "[::1]", "[::]", "[fd00::1]", "[fc00::1]", "[fe80::1]",
                     "[::ffff:c0a8:1]", "[::ffff:7f00:1]"):
            self.assertTrue(is_private_host(host), host)
        for host in ("keeper.example", "8.8.8.8", "172.32.0.1", "100.128.0.1", "[2001:db8::1]", "[::ffff:808:808]"):
            self.assertFalse(is_private_host(host), host)

    def test_refuses_them_only_when_asked_to_holder_and_door_alike_before_asking_anything(self):
        world = World(SITE)
        for holder in ("https://127.0.0.1", "https://10.1.2.3", "https://[::1]", "https://169.254.1.1", "https://localhost.",
                       "https://0x7f.1", "https://[::ffff:192.168.0.1]"):
            self.assertEqual(self.read(world, SITE, holder=holder, refuse_private_hosts=True).check, "input", holder)
        error = self.read(world, SITE, rpc_urls=["https://192.168.1.1", DOOR_B], refuse_private_hosts=True)
        self.assertEqual(error.check, "input")
        self.assertEqual(world.asked, [])
        self.assertNotEqual(self.read(World(SITE, change=lambda url, answer: (404, b"")), SITE, holder="https://10.1.2.3").check, "input")

    def test_reaches_a_holder_over_plain_http_on_another_machine_only_when_allow_insecure_http_says_so(self):
        self.assertEqual(self.read(World(SITE), SITE, holder="http://keeper.example").check, "input")
        error = self.read(World(SITE, change=lambda url, answer: (404, b"")), SITE, holder="http://keeper.example", allow_insecure_http=True)
        self.assertNotEqual(error.check, "input")


class WhatAStrangerWroteDoesNotReachAnErrorMessage(Refusals):
    def test_names_the_check_not_the_manifests_own_fields(self):
        root = SITE["manifest"]["rootHex"]
        for change in ({"suite": MARK}, {"rootHex": MARK}, {"chunkDigestsHex": [MARK]}):
            body = json.dumps({"manifest": {**SITE["manifest"], **change}}).encode("utf-8")
            world = World(SITE, change=lambda url, answer, body=body: (200, body) if url.endswith(root) else answer)
            error = self.read(world, SITE)
            self.assertEqual(error.check, "manifest")
            self.assertNotIn(MARK, str(error))

    def test_does_not_repeat_a_doors_visibility_price_or_error_text(self):
        row = space_row(SITE, visibility=MARK)
        world = World(SITE, spaces={DOOR_A: row, DOOR_B: row})
        error = self.refusal(lambda: anchored_root(SITE["spaceId"], [DOOR_A, DOOR_B], rpc_call=world.rpc_call))
        self.assertNotIn(MARK, str(error))

        def garbled(_door, _method, _params):
            raise RpcError(f"<html>{MARK}</html>")
        error = self.refusal(lambda: anchored_root(SITE["spaceId"], [DOOR_A, DOOR_B], rpc_call=garbled))
        self.assertEqual(error.check, "root")
        self.assertNotIn(MARK, str(error))

    def test_does_not_repeat_a_chunks_own_place(self):
        record = World(SITE).records[0]
        error = self.read(World(SITE, change=lambda url, answer: (200, record[:-1] + b"\x00") if url.endswith("/0") else answer), SITE)
        self.assertEqual(error.check, "chunk")
        chunk = {"suite": MARK, "spaceId": MARK, "epoch": 0, "index": 0, "chunkCount": 1, "ivHex": "", "authTagHex": "", "cipherTextHex": ""}
        verdict = hostless.verify_chunk_against_root(chunk, [], 0, SITE["manifest"]["rootHex"], SITE["manifest"])
        self.assertFalse(verdict["accepted"])
        self.assertNotIn(MARK, verdict["reason"])

    def test_does_not_repeat_a_bundles_paths(self):
        row = '{"length":0,"path":"' + MARK + '/../x","sha256":"' + "0" * 64 + '","type":"application/octet-stream"}'
        with self.assertRaises(hostless.CoronaRefusal) as caught:
            hostless.unpack_corona(_bundle_with_index('{"files":[' + row + "]}"))
        self.assertNotIn(MARK, str(caught.exception))


if __name__ == "__main__":
    unittest.main()
