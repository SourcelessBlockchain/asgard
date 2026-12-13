# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""The verbs the catalogue gained after this client last caught up with it, on the wire.

``test_transport.py`` proves every verb has a NAMED method. This file proves each of the newer
ones sends the parameter names ``src/network/iris.ts`` actually reads: a method that exists and
sends ``{"thread": ...}`` where the door reads ``threadId`` is a ``-32602`` an integrator meets in
production, and a name check alone cannot see it.
"""

from __future__ import annotations

import unittest

import json
import re

from sourceless.client import (
    METHODS,
    Client,
    InclusionLatency,
    RecordsPreimage,
    RecordsRootMismatch,
    RpcError,
    is_state_write,
)

from .ranged import ScriptedNode
from .monorepo import beside

# Answers from the node's own door - `handleIrisRequestSync` over a one-block chain carrying one
# domain claim, and a Romer meter fed ten transactions - captured 2026-11-17 and pasted, so what
# these assert is what the node says rather than what this file guessed it says. The same bytes
# as `sdk/js/test/verbs.test.mjs`.
PREIMAGE_AT_1 = {
    "height": "1",
    "hashHex": "cbd22b0820aeaf4394ccc7b63665296657936d45851f835b348e74ee30de9670",
    "recordsRootHex": "5b11619eb812afb6c05f12471922ca2481d0b111f9637a3ec098cf987d5479f2",
    "preimage": (
        '{"allocations":[{"allocatedAtMs":1700000000000,"domain":"STR.preimage",'
        '"publicKeyHex":"ab76bdbfd77473f992c6eaef497bc3ea5ce518327d5b722691ae3b5d2ff1e9e3",'
        '"signatureHex":"949c21e08b2862770402c8e4690b1bd25575dd4fc0fe432e27482df8d99e6c82'
        'd44f0da9444bc159ebbe80e3804be171317b6f0f575184632641b2faf8ec6503",'
        '"walletAddress":"zk13str_2c8c7b5814d214b7cb7103b8a1f82032bfa5b748_7462"}],'
        '"collateral":[],"contracts":[],"domain":"str-block-records-v1","domainBurns":[],'
        '"governance":[],"registrations":[],"wnft":[],"wnftTransfers":[],"wrap":[]}'
    ),
}

#: The records root of a block that carries no records: a real root, and not block 1's.
EMPTY_RECORDS_ROOT = "c8527b9d055f0da0a883dfbd3318e21700dbe27de17dba1c6bd48084b924f085"

LATENCY_NOTE = (
    "One node's reading: from this node's first sight of each transaction to the producedAtMs of "
    "the block that sealed it. A transaction that reached this node late shows a shorter wait than "
    "its sender had, and the producer's clock is set against this node's."
)
FIGURES = {"status": "known", "value": {"p50Ms": 11000, "p90Ms": 21000, "p99Ms": 23500, "maxMs": 23500}}
LATENCY = {
    "scope": "one-node",
    "note": LATENCY_NOTE,
    "latency": {
        "lastHeight": "10", "awaitingInclusion": 0, "seenTotal": 10, "measuredTotal": 10,
        "sealedUnseen": 0, "sealedBeforeSeen": 0, "forgotten": 0,
        "lastBlocks": {"blocks": 200, "samples": 10, "complete": True, "figures": FIGURES},
        "lastDay": {"spanMs": 86400000, "samples": 10, "complete": True, "figures": FIGURES},
    },
}
NO_METER = (
    "this door keeps no inclusion meter: it is not running inside a node that times its own "
    "mempool. Ask a node started with strblk node, ideally an archive follower, which holds every "
    "gossiped transaction and seals nothing."
)


class _Anything(dict):
    """Answers ``None`` for every method, so each call returns and only the request is examined."""

    def get(self, key, default=None):  # noqa: D102
        return None


def wire(drive) -> dict:
    with ScriptedNode({}, _Anything()) as node:
        drive(Client(node.endpoint))
    return {request["method"]: request["params"] for request in node.received}


class TheVerbsAddedSinceTheLastCatchUp(unittest.TestCase):
    def test_reads_the_seated_set_paged_and_at_a_height(self):
        paged = wire(lambda c: c.seating(height=128, after="STR.genesis0001", limit=64))["seating"]
        self.assertEqual(paged, {"height": "128", "after": "STR.genesis0001", "limit": 64})
        # Absent rather than None when unset: the head, and the first page.
        self.assertEqual(wire(lambda c: c.seating())["seating"], {})

    def test_reads_the_committee_a_seat_status_and_the_bond_coverage(self):
        self.assertEqual(wire(lambda c: c.committee(256))["committee"], {"height": "256"})
        self.assertEqual(wire(lambda c: c.committee())["committee"], {})
        self.assertEqual(wire(lambda c: c.seat_status("zk13str_a"))["seatStatus"], {"address": "zk13str_a"})
        self.assertEqual(wire(lambda c: c.validator_bonds())["validatorBonds"], {})
        self.assertEqual(wire(lambda c: c.seat_roll())["seatRoll"], {})
        self.assertEqual(wire(lambda c: c.seat_roll(after="STR.SEAT-Q001", limit=64))["seatRoll"], {"after": "STR.SEAT-Q001", "limit": 64})

    def test_reads_a_domain_tenure_by_name(self):
        self.assertEqual(wire(lambda c: c.domain_tenure("STR.alex"))["domainTenure"], {"domain": "STR.alex"})

    def test_asks_which_spaces_name_a_reader_paged_like_space_list(self):
        reader = {"kind": "domain", "id": "STR.alex"}
        paged = wire(lambda c: c.spaces_for(reader, limit=10, after="sp-1"))
        self.assertEqual(paged["spacesFor"], {"reader": reader, "limit": 10, "after": "sp-1"})
        # Absent rather than None when unset, the rule test_transport.py states for every verb.
        self.assertEqual(wire(lambda c: c.spaces_for(reader))["spacesFor"], {"reader": reader})

    def test_refuses_a_reader_that_is_not_a_mapping_before_anything_is_sent(self):
        with ScriptedNode({}, _Anything()) as node:
            with self.assertRaises(TypeError) as caught:
                Client(node.endpoint).spaces_for("STR.alex")
        self.assertIn("reader", str(caught.exception))
        self.assertEqual(node.received, [])

    def test_pages_space_list_with_the_cursor_the_door_now_reads(self):
        self.assertEqual(wire(lambda c: c.space_list(5, after="sp-9"))["spaceList"], {"limit": 5, "after": "sp-9"})

    def test_asks_a_holder_whether_n_chunks_would_be_kept_with_the_chunks_the_door_reads(self):
        request = {"spaceId": "s", "signatureHex": "cd"}

        def drive(client):
            client.space_holders("s", chunks=4)
            client.space_manifest(request, 1, chunks=4)

        asked = wire(drive)
        self.assertEqual(asked["spaceHolders"], {"spaceId": "s", "chunks": 4})
        self.assertEqual(asked["spaceManifest"], {"request": request, "epoch": 1, "chunks": 4})
        no_epoch = wire(lambda c: c.space_manifest(request, chunks=4))
        self.assertEqual(no_epoch["spaceManifest"], {"request": request, "chunks": 4})

        def bare(client):
            client.space_holders("s")
            client.space_manifest(request)

        unset = wire(bare)
        self.assertEqual(unset["spaceHolders"], {"spaceId": "s"})
        self.assertEqual(unset["spaceManifest"], {"request": request})

    def test_relays_a_key_envelope_and_asks_for_one(self):
        envelope = {"spaceId": "s", "reader": "r", "sealed": "ab"}
        request = {"spaceId": "s", "audience": "n1", "signatureHex": "cd"}

        def drive(client):
            client.space_deliver_envelope(envelope)
            client.space_envelope(request)

        sent = wire(drive)
        self.assertEqual(sent["spaceDeliverEnvelope"], {"envelope": envelope})
        self.assertEqual(sent["spaceEnvelope"], {"request": request})

    def test_reads_an_occultation_rekey_commitment_by_thread_and_epoch(self):
        sent = wire(lambda c: c.occultation_rekey("thread-1", 3))
        # A whole number, not a string: `wholeIndex` refuses a decimal string for an epoch.
        self.assertEqual(sent["occultationRekey"], {"threadId": "thread-1", "epoch": 3})

    def test_speaks_to_a_talaria_courier(self):
        parcel = {"domain": "STR.alex", "sealed": "ee"}
        request = {"domain": "STR.alex", "signatureHex": "ff"}

        def drive(client):
            client.courier_status()
            client.courier_deposit(parcel)
            client.courier_fetch(request)
            client.courier_ack({**request, "ids": ["p1"]})

        sent = wire(drive)
        self.assertEqual(sent["courierStatus"], {})
        self.assertEqual(sent["courierDeposit"], {"parcel": parcel})
        self.assertEqual(sent["courierFetch"], {"request": request})
        self.assertEqual(sent["courierAck"], {"request": {**request, "ids": ["p1"]}})


def answered(method: str, answer, drive):
    """Runs ``drive`` against a node answering ``method`` with ``answer``; returns what it returned."""
    with ScriptedNode({method: [answer]}) as node:
        return drive(Client(node.endpoint)), node.received


class BlockRecordsPreimageIsHeldToItsRoot(unittest.TestCase):
    def test_asks_by_height_as_a_decimal_string(self):
        self.assertEqual(wire(lambda c: c.block_records_preimage(7))["blockRecordsPreimage"], {"height": "7"})

    def test_returns_the_preimage_typed_once_it_hashes_to_the_root_it_came_with(self):
        answer, _ = answered("blockRecordsPreimage", PREIMAGE_AT_1, lambda c: c.block_records_preimage(1))
        self.assertIsInstance(answer, RecordsPreimage)
        self.assertEqual(
            answer,
            RecordsPreimage(1, PREIMAGE_AT_1["hashHex"], PREIMAGE_AT_1["recordsRootHex"], PREIMAGE_AT_1["preimage"]),
        )
        self.assertEqual(json.loads(answer.preimage)["allocations"][0]["domain"], "STR.preimage")

    def test_holds_it_to_the_root_the_caller_verified_when_one_is_passed(self):
        root = PREIMAGE_AT_1["recordsRootHex"]
        held, _ = answered(
            "blockRecordsPreimage", PREIMAGE_AT_1,
            lambda c: c.block_records_preimage(1, expect_records_root_hex=root),
        )
        self.assertEqual(held.records_root_hex, root)
        with self.assertRaises(RecordsRootMismatch) as caught:
            answered(
                "blockRecordsPreimage", PREIMAGE_AT_1,
                lambda c: c.block_records_preimage(1, expect_records_root_hex=EMPTY_RECORDS_ROOT),
            )
        self.assertEqual(caught.exception.expected_root_hex, EMPTY_RECORDS_ROOT)
        self.assertEqual(caught.exception.computed_root_hex, root)

    def test_refuses_a_preimage_edited_under_an_unchanged_root(self):
        edited = {**PREIMAGE_AT_1, "preimage": PREIMAGE_AT_1["preimage"].replace("STR.preimage", "STR.preimagf")}
        with self.assertRaises(RecordsRootMismatch):
            answered("blockRecordsPreimage", edited, lambda c: c.block_records_preimage(1))

    def test_refuses_an_answer_about_a_different_block_than_the_one_asked_for(self):
        with self.assertRaises(ValueError) as caught:
            answered("blockRecordsPreimage", PREIMAGE_AT_1, lambda c: c.block_records_preimage(2))
        self.assertIn("answered for block 1", str(caught.exception))

    def test_answers_none_where_the_node_holds_no_block(self):
        answer, _ = answered("blockRecordsPreimage", None, lambda c: c.block_records_preimage(99))
        self.assertIsNone(answer)

    def test_refuses_an_expected_root_that_is_not_one_before_anything_is_sent(self):
        with ScriptedNode({}, _Anything()) as node:
            with self.assertRaises(TypeError):
                Client(node.endpoint).block_records_preimage(1, expect_records_root_hex="ABC")
        self.assertEqual(node.received, [])


class GovernanceProposalIsReadById(unittest.TestCase):
    PROPOSAL_ID = "0123456789abcdef0123456789abcdef"

    def test_asks_by_the_proposal_id_the_one_parameter_the_door_reads(self):
        sent = wire(lambda c: c.governance_proposal(self.PROPOSAL_ID))["governanceProposal"]
        self.assertEqual(sent, {"proposalId": self.PROPOSAL_ID})

    def test_refuses_an_id_that_is_not_32_lowercase_hex_before_anything_is_sent(self):
        for bad in (self.PROPOSAL_ID.upper(), self.PROPOSAL_ID + "0", self.PROPOSAL_ID[1:], "nope", "", 7, None):
            with self.subTest(bad=bad):
                with ScriptedNode({}, _Anything()) as node:
                    with self.assertRaises(TypeError):
                        Client(node.endpoint).governance_proposal(bad)
                self.assertEqual(node.received, [])


class InclusionLatencyIsOneNodesReading(unittest.TestCase):
    def test_takes_no_parameters(self):
        _, received = answered("inclusionLatency", LATENCY, lambda c: c.inclusion_latency())
        self.assertEqual([(r["method"], r["params"]) for r in received], [("inclusionLatency", {})])

    def test_returns_the_report_with_its_height_an_int_and_every_other_figure_as_sent(self):
        answer, _ = answered("inclusionLatency", LATENCY, lambda c: c.inclusion_latency())
        self.assertIsInstance(answer, InclusionLatency)
        self.assertEqual(answer.scope, "one-node")
        self.assertEqual(answer.note, LATENCY_NOTE)
        self.assertEqual(answer.latency["lastHeight"], 10)
        self.assertEqual(answer.latency["lastBlocks"], LATENCY["latency"]["lastBlocks"])
        self.assertEqual(answer.latency["lastDay"]["figures"], FIGURES)

    def test_keeps_an_unmeasured_window_unmeasured_and_no_block_walked_at_none(self):
        unmeasured = {"status": "unknown", "reason": "no transaction this node held was sealed in this window"}
        empty = {
            **LATENCY,
            "latency": {
                **LATENCY["latency"], "lastHeight": None,
                "lastBlocks": {"blocks": 200, "samples": 0, "complete": True, "figures": unmeasured},
            },
        }
        answer, _ = answered("inclusionLatency", empty, lambda c: c.inclusion_latency())
        self.assertIsNone(answer.latency["lastHeight"])
        self.assertEqual(answer.latency["lastBlocks"]["figures"], unmeasured)

    def test_surfaces_a_node_without_a_meter_as_the_nodes_own_refusal(self):
        refusal = {"error": {"code": -32001, "message": NO_METER}}
        with self.assertRaises(RpcError) as caught:
            answered("inclusionLatency", refusal, lambda c: c.inclusion_latency())
        self.assertEqual(caught.exception.code, -32001)
        self.assertIn(NO_METER, str(caught.exception))

    def test_refuses_an_answer_that_is_not_an_inclusion_report(self):
        with self.assertRaises(ValueError) as caught:
            answered("inclusionLatency", {"scope": "one-node"}, lambda c: c.inclusion_latency())
        self.assertIn("not an inclusion report", str(caught.exception))


class ParameterNamesAgainstTheCatalogue(unittest.TestCase):
    """Verb names alone let a parameter the door gained go unnoticed: ``chunks`` reached
    ``spaceHolders`` and ``spaceManifest`` on the node and both SDKs went on sending without it
    while every test stayed green. So the names this client sends with every option given are
    held to the ``params`` the catalogue publishes for each verb below."""

    EVERY_OPTION = {
        "spaceHolders": lambda c: c.space_holders("s", chunks=1, who_holds=True),
        "spaceManifest": lambda c: c.space_manifest({}, 1, chunks=1, root_hex="a" * 64, prove_nonce_hex="b" * 64),
        "spaceList": lambda c: c.space_list(1, after="a"),
        "spacesFor": lambda c: c.spaces_for({"kind": "domain", "id": "STR.a"}, limit=1, after="a"),
        "spaceChunk": lambda c: c.space_chunk({}, 1, 1),
        "validatorBonds": lambda c: c.validator_bonds(),
        "seating": lambda c: c.seating(height=5, after="STR.a", limit=2),
        "committee": lambda c: c.committee(5),
        "seatStatus": lambda c: c.seat_status("zk13str_a"),
        "seatRoll": lambda c: c.seat_roll(seat="STR.SEAT-T001", after="STR.SEAT-S001", limit=2),
        "governanceProposal": lambda c: c.governance_proposal("0123456789abcdef0123456789abcdef"),
    }

    def setUp(self):
        self.source = beside(self, "src", "network", "iris.ts").read_text(encoding="utf-8")

    def params_of(self, verb: str) -> list:
        row = re.search(rf"name: '{verb}',[^\n]*?params: '\{{([^}}]*)\}}'", self.source)
        self.assertIsNotNone(row, f"the catalogue has no params for {verb}")
        return sorted(name.strip().rstrip("?") for name in row.group(1).split(",") if name.strip())

    def test_sends_every_parameter_the_catalogue_publishes(self):
        for verb, drive in self.EVERY_OPTION.items():
            with self.subTest(verb=verb):
                self.assertEqual(sorted(wire(drive)[verb]), self.params_of(verb))


class ByRootProofAndWhoHoldsOnTheWire(unittest.TestCase):
    """``spaceManifest { rootHex, prove }`` and ``spaceHolders { whoHolds }`` (Hostless follow-ups,
    2026-11-30): sent under the names the door reads, absent when unset, and refused here, before
    anything is sent, when they are not the shape the door takes."""

    def test_sends_them_under_the_door_s_names_and_leaves_them_out_when_unset(self):
        sent = wire(lambda c: (c.space_manifest({}, root_hex="a" * 64, prove_nonce_hex="b" * 64), c.space_holders("s", who_holds=False)))
        self.assertEqual(sent["spaceManifest"], {"request": {}, "rootHex": "a" * 64, "prove": {"nonceHex": "b" * 64}})
        self.assertEqual(sent["spaceHolders"], {"spaceId": "s", "whoHolds": False})
        bare = wire(lambda c: (c.space_manifest({}), c.space_holders("s")))
        self.assertEqual(bare["spaceManifest"], {"request": {}})
        self.assertEqual(bare["spaceHolders"], {"spaceId": "s"})

    def test_refuses_a_malformed_root_nonce_or_flag_before_sending(self):
        for bad in ("A" * 64, "a" * 63, "a" * 65, "g" * 64, 7):
            with self.subTest(root_hex=bad):
                with self.assertRaises(ValueError):
                    wire(lambda c: c.space_manifest({}, root_hex=bad))
            with self.subTest(prove_nonce_hex=bad):
                with self.assertRaises(ValueError):
                    wire(lambda c: c.space_manifest({}, prove_nonce_hex=bad))
        for bad in ("true", 1, 0):
            with self.subTest(who_holds=bad):
                with self.assertRaises(ValueError):
                    wire(lambda c: c.space_holders("s", who_holds=bad))


class WhichVerbsARetryMustNotRepeatBlindly(unittest.TestCase):
    """``OutcomeUnknown.retry_safe`` is decided by this split, so a write named wrongly here is a
    write the error would call safe to repeat."""

    WRITES = (
        "allocateDomain", "deployContract", "callContract", "spaceAnnounce", "spacePublish",
        "spaceDeliverEnvelope", "courierDeposit", "courierAck", "talkRoomPost", "talkRoomHide",
        "talkBoardPost",
    )

    def test_names_only_verbs_the_catalogue_publishes(self):
        for name in self.WRITES:
            self.assertIn(name, METHODS)
        for name in (verb for verb in METHODS if verb.startswith("submit")):
            self.assertTrue(is_state_write(name), name)

    def test_counts_every_state_changing_verb_as_a_write_and_every_read_as_a_read(self):
        self.assertEqual(
            sorted(v for v in METHODS if is_state_write(v) and not v.startswith("submit")),
            sorted(self.WRITES),
        )
        for read in (
            "getStatus", "transaction", "nonce", "courierFetch", "spaceEnvelope", "domainTenure",
            "blockRecordsPreimage", "inclusionLatency", "talkRoomRead", "talkBoardRead",
        ):
            self.assertFalse(is_state_write(read), read)


#: A ``consensusSchedule`` answer from the node's own door - ``handleIrisRequestSync`` over a
#: one-block development chain born on rule version 3 - captured 2026-11-30 and pasted. The same
#: bytes as ``sdk/js/test/verbs.test.mjs``.
REALM_ENTRY = {
    "version": 3, "name": "nafnfestr", "activationHeight": "0", "inForce": True, "thisBuild": "implemented",
    "source": {"kind": "realm", "note": "the schedule this chain was born with, from its realm's genesis spec"},
}
SCHEDULE = {
    "headHeight": "1",
    "schedule": [REALM_ENTRY],
    "appendedByVote": 0,
    "versionAtHead": REALM_ENTRY,
    "nextActivation": None,
    "build": {
        "implemented": [2, 3, 4, 5, 6, 7],
        "schedulable": [2, 3, 4, 5, 6],
        "incomplete": [{
            "version": 7,
            "reason": (
                "rule version 7 (permissionless-admission-guarded) is only partly built in this release: "
                "parts A to C of the fork-choice record run, the rest of the package (seeded rotation, the "
                "rest rule, genesis status by domain, the bonded share and churn limits) does not. This node "
                "will not propose, relay or seal a vote to schedule it; docs/design/RULE7_ORDINAL_ADR.md."
            ),
        }],
    },
    "render": (
        "rule version 3 (nafnfestr) is in force at height 1, since height 0; no vote has appended an "
        "activation; nothing further is scheduled."
    ),
}


class ConsensusScheduleIsARead(unittest.TestCase):
    """``consensusSchedule`` (register R05, 2026-11-30): the rule schedule one node holds."""

    def test_takes_no_parameters(self):
        _, received = answered("consensusSchedule", SCHEDULE, lambda c: c.consensus_schedule())
        self.assertEqual([(r["method"], r["params"]) for r in received], [("consensusSchedule", {})])

    def test_returns_the_answer_as_the_node_sent_it(self):
        answer, _ = answered("consensusSchedule", SCHEDULE, lambda c: c.consensus_schedule())
        self.assertEqual(answer, SCHEDULE)

    def test_is_a_read(self):
        self.assertIn("consensusSchedule", METHODS)
        self.assertFalse(is_state_write("consensusSchedule"))


if __name__ == "__main__":
    unittest.main()
