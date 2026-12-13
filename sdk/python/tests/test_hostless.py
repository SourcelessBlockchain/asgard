# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""Reading a public free hostless space in Python, held to ``spec/conformance-vectors.json`` (``hostlessRead``).

The twin of ``sdk/js/test/hostless.test.mjs``: the port against the chain's numbers, then ``verified_fetch``
against a keeper that lies in each way a keeper can and two chain doors that disagree.
"""

from __future__ import annotations

import http.server
import json
import threading
import unittest

from sourceless import hostless
from sourceless.verified_fetch import VerifiedFetchError, anchored_root, verified_fetch, verified_fetch_site

from .hostless_fixtures import (
    DOOR_A, DOOR_B, HOSTLESS, KEEPER, World, plaintext_of, record_of, resealed, sha256, space_row,
)

SITE, THREE, EMPTY = HOSTLESS["contents"]


class ThePortAgainstTheVectors(unittest.TestCase):
    def test_names_the_suite_sizes_and_label(self):
        self.assertEqual(hostless.ACCRETION_SUITE, HOSTLESS["suite"])
        self.assertEqual(hostless.ACCRETION_CHUNK_BYTES, HOSTLESS["chunkBytes"])
        self.assertEqual(hostless.ACCRETION_LENGTH_HEADER_BYTES, HOSTLESS["lengthHeaderBytes"])
        self.assertEqual(hostless.ACCRETION_MAX_CHUNKS, HOSTLESS["maxChunks"])
        self.assertEqual(hostless.RECORD_BYTES, HOSTLESS["recordBytes"])
        self.assertEqual(hostless.ACCRETION_PUBLIC_KEY_LABEL, HOSTLESS["publicKeyLabel"])

    def test_derives_every_public_key(self):
        for row in HOSTLESS["publicKeys"]:
            self.assertEqual(hostless.public_space_key(row["spaceId"]), row["keyHex"])
        with self.assertRaises(ValueError):
            hostless.public_space_key("AB" * 20)

    def test_digests_folds_proves_verifies_and_opens_every_content(self):
        for vector in HOSTLESS["contents"]:
            with self.subTest(vector["label"]):
                manifest = vector["manifest"]
                plaintext = plaintext_of(vector)
                self.assertEqual(sha256(plaintext), vector["plaintextSha256"])
                self.assertEqual(hostless.chunk_count_for(len(plaintext)), manifest["chunkCount"])
                digests, frames = [], []
                for index, chunk in enumerate(resealed(vector)):
                    pinned = vector["chunks"][index]
                    self.assertEqual(chunk["authTagHex"], pinned["authTagHex"])
                    self.assertEqual(sha256(bytes.fromhex(chunk["cipherTextHex"])), pinned["cipherTextSha256"])
                    digests.append(hostless.chunk_digest(chunk))
                    self.assertEqual(digests[index], pinned["digestHex"])
                    self.assertEqual(hostless.proof_for(manifest["chunkDigestsHex"], index), pinned["proof"])
                    verdict = hostless.verify_chunk_against_root(chunk, pinned["proof"], index, manifest["rootHex"], manifest)
                    self.assertEqual(verdict, {"accepted": True})
                    self.assertEqual(hostless.decode_record(record_of(chunk), manifest, index), chunk)
                    frames.append(hostless.open_chunk(chunk, vector["publicSpaceKeyHex"]))
                self.assertEqual(hostless.merkle_root_of(digests, manifest), manifest["rootHex"])
                self.assertEqual(hostless.verify_manifest(manifest, manifest["rootHex"]), {"accepted": True})
                self.assertEqual(hostless.sealed_length(frames[0], manifest["chunkCount"]), vector["plaintextBytes"])
                opened = hostless.reassemble(frames, manifest)
                self.assertEqual(opened, plaintext)
                if vector["site"] is not None:
                    self.assertEqual([dict(row) for row in hostless.unpack_corona(opened).entries], vector["site"]["entries"])

    def test_folds_every_merkle_width(self):
        for case in HOSTLESS["merkle"]:
            self.assertEqual(hostless.merkle_root_of(case["digests"], case), case["rootHex"])
            for index, proof in enumerate(case["proofs"]):
                self.assertEqual(hostless.proof_for(case["digests"], index), proof)

    def test_refuses_every_manifest_the_chain_refuses(self):
        for case in HOSTLESS["refusedManifests"]:
            verdict = hostless.verify_manifest(case["manifest"], case["anchoredRootHex"])
            self.assertFalse(verdict["accepted"], case["label"])
            self.assertIsInstance(verdict["reason"], str)

    def test_reads_numbers_as_javascript_does(self):
        floated = {**THREE["manifest"], "epoch": float(THREE["manifest"]["epoch"])}
        self.assertEqual(hostless.verify_manifest(floated, floated["rootHex"]), {"accepted": True})
        self.assertFalse(hostless.verify_manifest({**THREE["manifest"], "epoch": True}, THREE["manifest"]["rootHex"])["accepted"])

    def test_refuses_tampered_misplaced_and_misproved_chunks(self):
        chunks, manifest = resealed(THREE), THREE["manifest"]
        proof = THREE["chunks"][1]["proof"]
        text = chunks[1]["cipherTextHex"]
        flipped = {**chunks[1], "cipherTextHex": text[:-2] + ("01" if text.endswith("00") else "00")}
        verify = hostless.verify_chunk_against_root
        self.assertFalse(verify(flipped, proof, 1, manifest["rootHex"], manifest)["accepted"])
        self.assertFalse(verify(chunks[1], proof, 0, manifest["rootHex"], manifest)["accepted"])
        self.assertFalse(verify(chunks[1], proof + [proof[0]], 1, manifest["rootHex"], manifest)["accepted"])
        self.assertFalse(verify(chunks[1], proof[1:], 1, manifest["rootHex"], manifest)["accepted"])
        self.assertFalse(verify(chunks[1], proof, 1, SITE["manifest"]["rootHex"], manifest)["accepted"])
        self.assertFalse(verify(chunks[1], None, 1, manifest["rootHex"], manifest)["accepted"])
        self.assertFalse(verify(chunks[1], proof, 1, manifest["rootHex"], None)["accepted"])

    def test_opens_nothing_under_another_key_or_of_another_size(self):
        chunk = resealed(SITE)[0]
        with self.assertRaises(ValueError):
            hostless.open_chunk(chunk, THREE["publicSpaceKeyHex"])
        with self.assertRaisesRegex(ValueError, "chunk ciphertext"):
            hostless.open_chunk({**chunk, "cipherTextHex": chunk["cipherTextHex"][2:]}, SITE["publicSpaceKeyHex"])

    def test_reassembles_nothing_with_a_gap_or_a_length_that_does_not_fit(self):
        frames = [hostless.open_chunk(chunk, THREE["publicSpaceKeyHex"]) for chunk in resealed(THREE)]
        with self.assertRaisesRegex(ValueError, "chunk 1 of 3 is missing"):
            hostless.reassemble([frames[0], None, frames[2]], THREE["manifest"])
        with self.assertRaisesRegex(ValueError, "says 5 bytes"):
            hostless.reassemble(frames, {**THREE["manifest"], "totalBytes": 5})
        with self.assertRaisesRegex(ValueError, "does not fit"):
            hostless.sealed_length(frames[0], 1)
        with self.assertRaisesRegex(ValueError, "a record is"):
            hostless.decode_record(b"\x00" * 10, THREE["manifest"], 0)


class CoronaUnpacked(unittest.TestCase):
    def test_refuses_a_broken_bundle(self):
        good = bytes.fromhex(SITE["plaintext"]["hex"])
        for broken, reason in (
            (b"x" + good[1:], "magic"), (good + b"\x00", "ends exactly"), (good[:-1], "shorter than its index"),
            (good[:-1] + bytes([good[-1] ^ 1]), "do not hash"),
        ):
            with self.subTest(reason), self.assertRaisesRegex(hostless.CoronaRefusal, reason):
                hostless.unpack_corona(broken)

    def test_serves_each_file_by_path(self):
        site = hostless.unpack_corona(bytes.fromhex(SITE["plaintext"]["hex"]))
        self.assertEqual(site.bytes("style.css"), b"p{color:#123456}\n")
        self.assertIsNone(site.bytes("missing.html"))
        self.assertEqual(site.entry("index.html")["type"], "text/html; charset=utf-8")


def _read(world: World, vector: dict, **options):
    options.setdefault("root_hex", vector["manifest"]["rootHex"])
    return verified_fetch(vector["spaceId"], KEEPER, http_get=world.http_get, rpc_call=world.rpc_call, **options)


class VerifiedFetchTakesTheRootFromTheCallerOrTwoDoors(unittest.TestCase):
    def check_of(self, call) -> VerifiedFetchError:
        with self.assertRaises(VerifiedFetchError) as caught:
            call()
        return caught.exception

    def test_returns_the_content_when_everything_verifies(self):
        for vector in (SITE, THREE, EMPTY):
            with self.subTest(vector["label"]):
                self.assertEqual(_read(World(vector), vector), plaintext_of(vector))

    def test_takes_the_root_from_two_doors_and_unpacks_a_site(self):
        world = World(SITE)
        data, site = verified_fetch_site(SITE["spaceId"], KEEPER, rpc_urls=[DOOR_A, DOOR_B], http_get=world.http_get, rpc_call=world.rpc_call)
        self.assertEqual(data, plaintext_of(SITE))
        self.assertTrue(site.bytes("index.html").startswith(b"<!doctype html>"))
        self.assertEqual(anchored_root(SITE["spaceId"], [DOOR_A, DOOR_B], rpc_call=world.rpc_call), SITE["manifest"]["rootHex"])

    def test_asks_the_keeper_nothing_without_a_root(self):
        world = World(SITE)
        error = self.check_of(lambda: verified_fetch(SITE["spaceId"], KEEPER, http_get=world.http_get, rpc_call=world.rpc_call))
        self.assertEqual(error.check, "input")
        self.assertEqual(world.asked, [])

    def test_refuses_doors_that_disagree_one_door_and_a_space_not_public_and_free(self):
        other = THREE["manifest"]["rootHex"]
        cases = [
            (World(SITE, spaces={DOOR_B: space_row(SITE, manifestRootHex=other)}), [DOOR_A, DOOR_B]),
            (World(SITE), [DOOR_A]),
            (World(SITE), [DOOR_A, DOOR_A + "/"]),
            (World(SITE, spaces={DOOR_A: space_row(SITE, visibility="dedicated"), DOOR_B: space_row(SITE, visibility="dedicated")}), [DOOR_A, DOOR_B]),
            (World(SITE, spaces={DOOR_A: space_row(SITE, priceMinor="5"), DOOR_B: space_row(SITE, priceMinor="5")}), [DOOR_A, DOOR_B]),
            (World(SITE, spaces={DOOR_A: None}), [DOOR_A, DOOR_B]),
        ]
        for world, doors in cases:
            error = self.check_of(lambda: verified_fetch(SITE["spaceId"], KEEPER, rpc_urls=doors, http_get=world.http_get, rpc_call=world.rpc_call))
            self.assertEqual(error.check, "root")
            self.assertFalse(any(url.startswith(KEEPER) for url in world.asked))
        world = World(SITE)
        error = self.check_of(lambda: _read(world, SITE, root_hex=other, rpc_urls=[DOOR_A, DOOR_B]))
        self.assertEqual(error.check, "root")


class VerifiedFetchRefusesWhatDoesNotVerify(unittest.TestCase):
    def check_of(self, world: World, vector: dict, **options) -> VerifiedFetchError:
        with self.assertRaises(VerifiedFetchError) as caught:
            _read(world, vector, **options)
        return caught.exception

    def test_refuses_a_tampered_chunk_naming_its_index(self):
        records = [record_of(chunk) for chunk in resealed(THREE)]
        records[2] = records[2][:-1] + bytes([records[2][-1] ^ 0x40])
        error = self.check_of(World(THREE, records=records), THREE)
        self.assertEqual((error.check, error.index), ("chunk", 2))

    def test_refuses_a_manifest_for_another_root(self):
        def every_root(url, answer):
            if url.startswith(f"{KEEPER}/v1/space/") and url.count("/") == 6:
                return (200, json.dumps({"manifest": THREE["manifest"]}).encode("utf-8"))
            return answer
        self.assertEqual(self.check_of(World(THREE, change=every_root), THREE, root_hex="ee" * 32).check, "manifest")

    def test_refuses_a_manifest_of_another_space_and_one_that_does_not_fold(self):
        root = THREE["manifest"]["rootHex"]
        for change, check in (
            ({"spaceId": SITE["spaceId"]}, "space"),
            ({"chunkDigestsHex": list(reversed(THREE["manifest"]["chunkDigestsHex"]))}, "manifest"),
        ):
            body = json.dumps({"manifest": {**THREE["manifest"], **change}}).encode("utf-8")
            world = World(THREE, change=lambda url, answer, body=body: (200, body) if url.endswith(root) else answer)
            self.assertEqual(self.check_of(world, THREE).check, check)

    def test_refuses_truncated_and_oversized_bodies(self):
        record = record_of(resealed(SITE)[0])
        root = SITE["manifest"]["rootHex"]
        swap = lambda data: (lambda url, answer: (200, data) if url.endswith("/0") else answer)  # noqa: E731
        self.assertEqual(self.check_of(World(SITE, change=swap(record[:-1])), SITE).check, "truncated")
        self.assertEqual(self.check_of(World(SITE, change=swap(record + b"\x00")), SITE).check, "oversized")
        cut = json.dumps({"manifest": SITE["manifest"]}).encode("utf-8")[:80]
        self.assertEqual(self.check_of(World(SITE, change=lambda url, answer: (200, cut) if url.endswith(root) else answer), SITE).check, "manifest")
        padded = json.dumps({"manifest": SITE["manifest"], "pad": "x" * (300 * 1024)}).encode("utf-8")
        self.assertEqual(self.check_of(World(SITE, change=lambda url, answer: (200, padded) if url.endswith(root) else answer), SITE).check, "oversized")
        world = World(THREE)
        self.assertEqual(self.check_of(world, THREE, max_bytes=HOSTLESS["chunkBytes"]).check, "oversized")
        self.assertFalse(any(url.rsplit("/", 1)[-1].isdigit() for url in world.asked))
        self.assertEqual(self.check_of(World(SITE), SITE, max_bytes=100).check, "oversized")

    def test_refuses_content_that_does_not_open_under_the_public_key(self):
        other = THREE["publicSpaceKeyHex"]
        chunks = resealed(SITE, other)
        digests = [hostless.chunk_digest(chunk) for chunk in chunks]
        manifest = {**SITE["manifest"], "chunkDigestsHex": digests, "rootHex": hostless.merkle_root_of(digests, SITE["manifest"])}
        world = World(SITE, manifest=manifest, records=[record_of(chunk) for chunk in chunks])
        self.assertEqual(self.check_of(world, SITE, root_hex=manifest["rootHex"]).check, "open")

    def test_refuses_no_200_a_bad_holder_and_bad_ids_before_asking(self):
        self.assertEqual(self.check_of(World(SITE, change=lambda url, answer: (404, b"")), SITE).check, "transport")
        world = World(SITE)
        for holder in ("ftp://keeper.example", "https://user:pw@keeper.example", "https://keeper.example/?x=1", "not a url"):
            with self.assertRaises(VerifiedFetchError) as caught:
                verified_fetch(SITE["spaceId"], holder, root_hex=SITE["manifest"]["rootHex"], http_get=world.http_get)
            self.assertEqual(caught.exception.check, "input", holder)
        for space, root in (("nope", SITE["manifest"]["rootHex"]), (SITE["spaceId"], "AB" * 32)):
            with self.assertRaises(VerifiedFetchError) as caught:
                verified_fetch(space, KEEPER, root_hex=root, http_get=world.http_get)
            self.assertEqual(caught.exception.check, "input")
        self.assertEqual(world.asked, [])

    def test_refuses_a_bundle_that_does_not_unpack_after_it_verified(self):
        world = World(THREE)
        with self.assertRaises(VerifiedFetchError) as caught:
            verified_fetch_site(THREE["spaceId"], KEEPER, root_hex=THREE["manifest"]["rootHex"], http_get=world.http_get)
        self.assertEqual(caught.exception.check, "site")


class VerifiedFetchOverTheWire(unittest.TestCase):
    """The default GET, through the client's own transport, against a keeper on loopback."""

    def serve(self, vector: dict, oversized_declared: bool = False) -> str:
        world = World(vector)

        class Keeper(http.server.BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802 - the name http.server calls
                status, body = world.http_get(KEEPER + self.path, 0, 0)
                self.send_response(status)
                declared = len(body) + (1_000_000 if oversized_declared and self.path.endswith("/0") else 0)
                self.send_header("content-length", str(declared))
                self.end_headers()
                if not (oversized_declared and self.path.endswith("/0")):
                    self.wfile.write(body)

            def log_message(self, *args):  # quiet
                pass

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Keeper)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return f"http://127.0.0.1:{server.server_address[1]}"

    def test_reads_and_verifies_over_http(self):
        base = self.serve(THREE)
        self.assertEqual(verified_fetch(THREE["spaceId"], base, root_hex=THREE["manifest"]["rootHex"], timeout=10), plaintext_of(THREE))

    def test_refuses_a_declared_length_past_the_cap_before_reading_it(self):
        base = self.serve(SITE, oversized_declared=True)
        with self.assertRaises(VerifiedFetchError) as caught:
            verified_fetch(SITE["spaceId"], base, root_hex=SITE["manifest"]["rootHex"], timeout=10)
        self.assertEqual(caught.exception.check, "oversized")


if __name__ == "__main__":
    unittest.main()
