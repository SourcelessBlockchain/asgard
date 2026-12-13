// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The verbs the catalogue gained after this client last caught up with it, on the wire.
 *
 * `transport.test.mjs` proves every verb has a NAMED method. This file proves each of the newer
 * ones sends the parameter names `src/network/iris.ts` actually reads - a method that exists and
 * sends `{ thread }` where the door reads `threadId` is a `-32602` an integrator meets in
 * production, and a name check alone cannot see it.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import { Client, METHODS, RecordsRootMismatch, RpcError, isStateWrite } from '../src/client.js';
import { stubFetch } from './stub.mjs';
import { ROOT } from './vectors.mjs';

const anyAnswer = () => new Proxy({}, { has: () => true, get: () => null });

const wire = async (drive) => {
  const { fetch, sent } = stubFetch(anyAnswer());
  await drive(new Client('https://node.test', { fetch }));
  return Object.fromEntries(sent.map((request) => [request.method, request.params]));
};

describe('the verbs added since the last catch-up', () => {
  it('reads a domain tenure by name', async () => {
    const byMethod = await wire((node) => node.domainTenure('STR.alex'));
    assert.deepEqual(byMethod.domainTenure, { domain: 'STR.alex' });
  });

  it('asks which spaces name a reader, paged like spaceList', async () => {
    const reader = { kind: 'domain', id: 'STR.alex' };
    const paged = await wire((node) => node.spacesFor(reader, { limit: 10, after: 'sp-1' }));
    assert.deepEqual(paged.spacesFor, { reader, limit: 10, after: 'sp-1' });
    // Absent rather than null when unset, the rule `transport.test.mjs` states for every verb.
    const bare = await wire((node) => node.spacesFor(reader));
    assert.deepEqual(bare.spacesFor, { reader });
  });

  it('reads the seated set, paged and at a height, as decimal-string heights', async () => {
    const paged = await wire((node) => node.seating({ height: 128n, after: 'STR.genesis0001', limit: 64 }));
    assert.deepEqual(paged.seating, { height: '128', after: 'STR.genesis0001', limit: 64 });
    // Absent rather than null when unset: the head, and the first page.
    assert.deepEqual((await wire((node) => node.seating())).seating, {});
  });

  it('reads the committee at a height or at the head, a seat status, and the bond coverage', async () => {
    assert.deepEqual((await wire((node) => node.committee(256))).committee, { height: '256' });
    assert.deepEqual((await wire((node) => node.committee())).committee, {});
    assert.deepEqual((await wire((node) => node.seatStatus('zk13str_a'))).seatStatus, { address: 'zk13str_a' });
    assert.deepEqual((await wire((node) => node.validatorBonds())).validatorBonds, {});
    assert.deepEqual((await wire((node) => node.seatRoll())).seatRoll, {});
    assert.deepEqual((await wire((node) => node.seatRoll({ after: 'STR.SEAT-Q001', limit: 64 }))).seatRoll, { after: 'STR.SEAT-Q001', limit: 64 });
  });

  it('refuses a reader that is not an object before anything is sent', async () => {
    const { fetch, sent } = stubFetch(anyAnswer());
    const node = new Client('https://node.test', { fetch });
    await assert.rejects(() => node.spacesFor('STR.alex'), /reader/);
    assert.deepEqual(sent, []);
  });

  it('pages spaceList with the cursor the door now reads', async () => {
    const byMethod = await wire((node) => node.spaceList(5, 'sp-9'));
    assert.deepEqual(byMethod.spaceList, { limit: 5, after: 'sp-9' });
  });

  it('asks a holder whether a version of N chunks would be kept, with the chunks the door reads', async () => {
    const request = { spaceId: 's', signatureHex: 'cd' };
    const asked = await wire(async (node) => {
      await node.spaceHolders('s', 4);
      await node.spaceManifest(request, 1, 4);
    });
    assert.deepEqual(asked.spaceHolders, { spaceId: 's', chunks: 4 });
    assert.deepEqual(asked.spaceManifest, { request, epoch: 1, chunks: 4 });
    const noEpoch = await wire((node) => node.spaceManifest(request, undefined, 4));
    assert.deepEqual(noEpoch.spaceManifest, { request, chunks: 4 });
    // Absent rather than null when unset, as before.
    const bare = await wire(async (node) => {
      await node.spaceHolders('s');
      await node.spaceManifest(request);
    });
    assert.deepEqual(bare.spaceHolders, { spaceId: 's' });
    assert.deepEqual(bare.spaceManifest, { request });
  });

  it('asks by content root, for a signed proof, and who holds, under the door\'s names, and refuses a malformed one before sending', async () => {
    const request = { spaceId: 's', signatureHex: 'cd' };
    const asked = await wire(async (node) => {
      await node.spaceManifest(request, undefined, undefined, { rootHex: 'a'.repeat(64), proveNonceHex: 'b'.repeat(64) });
      await node.spaceHolders('s', undefined, false);
    });
    assert.deepEqual(asked.spaceManifest, { request, rootHex: 'a'.repeat(64), prove: { nonceHex: 'b'.repeat(64) } });
    assert.deepEqual(asked.spaceHolders, { spaceId: 's', whoHolds: false });
    const { fetch, sent } = stubFetch(anyAnswer());
    const node = new Client('https://node.test', { fetch });
    for (const bad of ['A'.repeat(64), 'a'.repeat(63), 'g'.repeat(64), 7]) {
      await assert.rejects(() => node.spaceManifest(request, undefined, undefined, { rootHex: bad }), /rootHex/);
      await assert.rejects(() => node.spaceManifest(request, undefined, undefined, { proveNonceHex: bad }), /proveNonceHex/);
    }
    for (const bad of ['true', 1, 0]) await assert.rejects(() => node.spaceHolders('s', undefined, bad), /whoHolds/);
    assert.deepEqual(sent, []);
  });

  it('relays a key envelope and asks for one', async () => {
    const envelope = { spaceId: 's', reader: 'r', sealed: 'ab' };
    const request = { spaceId: 's', audience: 'n1', signatureHex: 'cd' };
    const byMethod = await wire(async (node) => {
      await node.spaceDeliverEnvelope(envelope);
      await node.spaceEnvelope(request);
    });
    assert.deepEqual(byMethod.spaceDeliverEnvelope, { envelope });
    assert.deepEqual(byMethod.spaceEnvelope, { request });
  });

  it('reads an Occultation rekey commitment by thread and epoch', async () => {
    const byMethod = await wire((node) => node.occultationRekey('thread-1', 3));
    // A whole number, not a string: `wholeIndex` refuses a decimal string for an epoch.
    assert.deepEqual(byMethod.occultationRekey, { threadId: 'thread-1', epoch: 3 });
  });

  it('speaks to a Talaria courier', async () => {
    const parcel = { domain: 'STR.alex', sealed: 'ee' };
    const request = { domain: 'STR.alex', signatureHex: 'ff' };
    const byMethod = await wire(async (node) => {
      await node.courierStatus();
      await node.courierDeposit(parcel);
      await node.courierFetch(request);
      await node.courierAck({ ...request, ids: ['p1'] });
    });
    assert.deepEqual(byMethod.courierStatus, {});
    assert.deepEqual(byMethod.courierDeposit, { parcel });
    assert.deepEqual(byMethod.courierFetch, { request });
    assert.deepEqual(byMethod.courierAck, { request: { ...request, ids: ['p1'] } });
  });
});

/**
 * Answers from the node's own door - `handleIrisRequestSync` over a one-block chain carrying one
 * domain claim, and a Romer meter fed ten transactions - captured 2026-11-17 and pasted, so what
 * these assert is what the node says rather than what this file guessed it says.
 */
const PREIMAGE_AT_1 = {
  height: '1',
  hashHex: 'cbd22b0820aeaf4394ccc7b63665296657936d45851f835b348e74ee30de9670',
  recordsRootHex: '5b11619eb812afb6c05f12471922ca2481d0b111f9637a3ec098cf987d5479f2',
  preimage: '{"allocations":[{"allocatedAtMs":1700000000000,"domain":"STR.preimage","publicKeyHex":"ab76bdbfd77473f992c6eaef497bc3ea5ce518327d5b722691ae3b5d2ff1e9e3","signatureHex":"949c21e08b2862770402c8e4690b1bd25575dd4fc0fe432e27482df8d99e6c82d44f0da9444bc159ebbe80e3804be171317b6f0f575184632641b2faf8ec6503","walletAddress":"zk13str_2c8c7b5814d214b7cb7103b8a1f82032bfa5b748_7462"}],"collateral":[],"contracts":[],"domain":"str-block-records-v1","domainBurns":[],"governance":[],"registrations":[],"wnft":[],"wnftTransfers":[],"wrap":[]}',
};

/** The records root of a block that carries no records: a real root, and not block 1's. */
const EMPTY_RECORDS_ROOT = 'c8527b9d055f0da0a883dfbd3318e21700dbe27de17dba1c6bd48084b924f085';

const LATENCY_NOTE = "One node's reading: from this node's first sight of each transaction to the producedAtMs "
  + 'of the block that sealed it. A transaction that reached this node late shows a shorter wait than '
  + "its sender had, and the producer's clock is set against this node's.";
const FIGURES = { status: 'known', value: { p50Ms: 11000, p90Ms: 21000, p99Ms: 23500, maxMs: 23500 } };
const LATENCY = {
  scope: 'one-node',
  note: LATENCY_NOTE,
  latency: {
    lastHeight: '10', awaitingInclusion: 0, seenTotal: 10, measuredTotal: 10,
    sealedUnseen: 0, sealedBeforeSeen: 0, forgotten: 0,
    lastBlocks: { blocks: 200, samples: 10, complete: true, figures: FIGURES },
    lastDay: { spanMs: 86400000, samples: 10, complete: true, figures: FIGURES },
  },
};
const NO_METER = 'this door keeps no inclusion meter: it is not running inside a node that times its own '
  + 'mempool. Ask a node started with strblk node, ideally an archive follower, which holds every '
  + 'gossiped transaction and seals nothing.';

const answering = (table) => {
  const { fetch, sent } = stubFetch(table);
  return { node: new Client('https://node.test', { fetch }), sent };
};

/** A node that refuses every call with the code and sentence given, as the door's refusal reaches the wire. */
const refusing = (code, message) => new Client('https://node.test', {
  fetch: async (_url, init) => {
    const { id } = JSON.parse(init.body);
    return new Response(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }), { status: 200 });
  },
});

describe('blockRecordsPreimage: the records under a header, held to its root', () => {
  it('asks by height as a decimal string, the way every height crosses this wire', async () => {
    const byMethod = await wire((node) => node.blockRecordsPreimage(7n));
    assert.deepEqual(byMethod.blockRecordsPreimage, { height: '7' });
  });

  it('returns the preimage typed, once it hashes to the root it came with', async () => {
    const { node } = answering({ blockRecordsPreimage: PREIMAGE_AT_1 });
    const answer = await node.blockRecordsPreimage(1);
    assert.deepEqual(answer, { ...PREIMAGE_AT_1, height: 1n });
    assert.equal(JSON.parse(answer.preimage).allocations[0].domain, 'STR.preimage');
  });

  it('holds it to the root the caller verified, when the caller passes one', async () => {
    const { node } = answering({ blockRecordsPreimage: PREIMAGE_AT_1 });
    const held = await node.blockRecordsPreimage(1, { expectRecordsRootHex: PREIMAGE_AT_1.recordsRootHex });
    assert.equal(held.recordsRootHex, PREIMAGE_AT_1.recordsRootHex);
    await assert.rejects(
      () => node.blockRecordsPreimage(1, { expectRecordsRootHex: EMPTY_RECORDS_ROOT }),
      (error) => error instanceof RecordsRootMismatch && error.expectedRootHex === EMPTY_RECORDS_ROOT
        && error.computedRootHex === PREIMAGE_AT_1.recordsRootHex,
    );
  });

  it('refuses a preimage edited under an unchanged root, and returns nothing from it', async () => {
    const edited = { ...PREIMAGE_AT_1, preimage: PREIMAGE_AT_1.preimage.replace('STR.preimage', 'STR.preimagf') };
    const { node } = answering({ blockRecordsPreimage: edited });
    await assert.rejects(() => node.blockRecordsPreimage(1), RecordsRootMismatch);
  });

  it('refuses an answer about a different block than the one asked for', async () => {
    const { node } = answering({ blockRecordsPreimage: PREIMAGE_AT_1 });
    await assert.rejects(() => node.blockRecordsPreimage(2), /answered for block 1/);
  });

  it('answers null where the node holds no block, because polling past the head is not an error', async () => {
    const { node } = answering({ blockRecordsPreimage: null });
    assert.equal(await node.blockRecordsPreimage(99), null);
  });

  it('refuses an expected root that is not one before anything is sent', async () => {
    const { node, sent } = answering({ blockRecordsPreimage: PREIMAGE_AT_1 });
    await assert.rejects(() => node.blockRecordsPreimage(1, { expectRecordsRootHex: 'ABC' }), TypeError);
    assert.deepEqual(sent, []);
  });
});

describe('governanceProposal: one proposal by id, from chain state', () => {
  const PROPOSAL_ID = '0123456789abcdef0123456789abcdef';

  it('asks by the proposal id, the one parameter the door reads', async () => {
    const sent = await wire((node) => node.governanceProposal(PROPOSAL_ID));
    assert.deepEqual(sent.governanceProposal, { proposalId: PROPOSAL_ID });
  });

  it('refuses an id that is not 32 lowercase hex characters before anything is sent', async () => {
    for (const bad of [PROPOSAL_ID.toUpperCase(), `${PROPOSAL_ID}0`, PROPOSAL_ID.slice(1), 'nope', '', 7, undefined]) {
      const { fetch, sent } = stubFetch(anyAnswer());
      await assert.rejects(() => new Client('https://node.test', { fetch }).governanceProposal(bad), TypeError, String(bad));
      assert.deepEqual(sent, []);
    }
  });
});

describe("inclusionLatency: one node's reading of how long its transactions waited", () => {
  it('takes no parameters', async () => {
    const { node, sent } = answering({ inclusionLatency: LATENCY });
    await node.inclusionLatency();
    assert.deepEqual(sent.map((request) => [request.method, request.params]), [['inclusionLatency', {}]]);
  });

  it('returns the report with its height as a bigint and every other figure as the node sent it', async () => {
    const { node } = answering({ inclusionLatency: LATENCY });
    const answer = await node.inclusionLatency();
    assert.equal(answer.scope, 'one-node');
    assert.equal(answer.note, LATENCY_NOTE);
    assert.equal(answer.latency.lastHeight, 10n);
    assert.deepEqual(answer.latency.lastBlocks, LATENCY.latency.lastBlocks);
    assert.deepEqual(answer.latency.lastDay.figures, FIGURES);
  });

  it('keeps an unmeasured window unmeasured, and a meter that walked no block at null', async () => {
    const unmeasured = { status: 'unknown', reason: 'no transaction this node held was sealed in this window' };
    const empty = {
      ...LATENCY,
      latency: { ...LATENCY.latency, lastHeight: null, lastBlocks: { blocks: 200, samples: 0, complete: true, figures: unmeasured } },
    };
    const { node } = answering({ inclusionLatency: empty });
    const answer = await node.inclusionLatency();
    assert.equal(answer.latency.lastHeight, null);
    assert.deepEqual(answer.latency.lastBlocks.figures, unmeasured);
  });

  it("surfaces a node without a meter as the node's own refusal, not as an empty report", async () => {
    await assert.rejects(
      () => refusing(-32001, NO_METER).inclusionLatency(),
      (error) => error instanceof RpcError && error.code === -32001 && error.rpcMessage === NO_METER,
    );
  });

  it('refuses an answer that is not an inclusion report rather than inventing one', async () => {
    const { node } = answering({ inclusionLatency: { scope: 'one-node' } });
    await assert.rejects(() => node.inclusionLatency(), /not an inclusion report/);
  });
});

describe('which verbs a retry must not repeat blindly', () => {
  // `OutcomeUnknown.retrySafe` is decided by this split, so a write named wrongly here is a write
  // the error would call safe to repeat.
  const writes = [
    'allocateDomain', 'deployContract', 'callContract', 'spaceAnnounce', 'spacePublish',
    'spaceDeliverEnvelope', 'courierDeposit', 'courierAck', 'talkRoomPost', 'talkRoomHide',
    'talkBoardPost',
  ];

  it('names only verbs the catalogue publishes', () => {
    for (const name of writes) assert.ok(METHODS.includes(name), name);
    for (const name of METHODS.filter((verb) => verb.startsWith('submit'))) assert.ok(isStateWrite(name), name);
  });

  it('counts every state-changing verb as a write and every read as a read', () => {
    assert.deepEqual(METHODS.filter(isStateWrite).filter((verb) => !verb.startsWith('submit')).sort(), [...writes].sort());
    for (const read of [
      'getStatus', 'transaction', 'nonce', 'courierFetch', 'spaceEnvelope', 'domainTenure',
      'blockRecordsPreimage', 'inclusionLatency', 'talkRoomRead', 'talkBoardRead',
    ]) {
      assert.equal(isStateWrite(read), false, read);
    }
  });
});

describe('parameter names against the catalogue', () => {
  /**
   * Verb names alone let a parameter the door gained go unnoticed: `chunks` reached `spaceHolders`
   * and `spaceManifest` on the node, and both SDKs went on sending without it while every test here
   * stayed green. So for each verb below, the names this client sends with every option given are
   * held to the `params` the catalogue publishes for it.
   */
  const catalogue = (() => {
    try {
      return readFileSync(path.join(ROOT, 'src', 'network', 'iris.ts'), 'utf8');
    } catch {
      return null;
    }
  })();
  const paramsOf = (verb) => {
    const row = catalogue.match(new RegExp(`name: '${verb}',[^\n]*?params: '\\{([^}]*)\\}'`));
    assert.ok(row, `the catalogue has no params for ${verb}`);
    return row[1].split(',').map((name) => name.trim().replace(/\?$/, '')).filter(Boolean).sort();
  };
  const everyOption = {
    spaceHolders: (node) => node.spaceHolders('s', 1, true),
    spaceManifest: (node) => node.spaceManifest({}, 1, 1, { rootHex: 'a'.repeat(64), proveNonceHex: 'b'.repeat(64) }),
    spaceList: (node) => node.spaceList(1, 'a'),
    spacesFor: (node) => node.spacesFor({ kind: 'domain', id: 'STR.a' }, { limit: 1, after: 'a' }),
    spaceChunk: (node) => node.spaceChunk({}, 1, 1),
    validatorBonds: (node) => node.validatorBonds(),
    seating: (node) => node.seating({ height: 5, after: 'STR.a', limit: 2 }),
    committee: (node) => node.committee(5),
    seatStatus: (node) => node.seatStatus('zk13str_a'),
    seatRoll: (node) => node.seatRoll({ seat: 'STR.SEAT-T001', after: 'STR.SEAT-S001', limit: 2 }),
    governanceProposal: (node) => node.governanceProposal('0123456789abcdef0123456789abcdef'),
  };

  for (const [verb, drive] of Object.entries(everyOption)) {
    it(`sends every parameter the catalogue publishes for ${verb}`, { skip: catalogue === null }, async () => {
      const sent = await wire(drive);
      assert.deepEqual(Object.keys(sent[verb]).sort(), paramsOf(verb));
    });
  }
});

/**
 * A `consensusSchedule` answer from the node's own door - `handleIrisRequestSync` over a one-block
 * development chain born on rule version 3 - captured 2026-11-30 and pasted. The same bytes as
 * `sdk/python/tests/test_verbs.py`.
 */
const REALM_ENTRY = {
  version: 3, name: 'nafnfestr', activationHeight: '0', inForce: true, thisBuild: 'implemented',
  source: { kind: 'realm', note: "the schedule this chain was born with, from its realm's genesis spec" },
};
const SCHEDULE = {
  headHeight: '1',
  schedule: [REALM_ENTRY],
  appendedByVote: 0,
  versionAtHead: REALM_ENTRY,
  nextActivation: null,
  build: {
    implemented: [2, 3, 4, 5, 6, 7],
    schedulable: [2, 3, 4, 5, 6],
    incomplete: [{
      version: 7,
      reason: 'rule version 7 (permissionless-admission-guarded) is only partly built in this release: '
        + 'parts A to C of the fork-choice record run, the rest of the package (seeded rotation, the '
        + 'rest rule, genesis status by domain, the bonded share and churn limits) does not. This node '
        + 'will not propose, relay or seal a vote to schedule it; docs/design/RULE7_ORDINAL_ADR.md.',
    }],
  },
  render: 'rule version 3 (nafnfestr) is in force at height 1, since height 0; no vote has appended an '
    + 'activation; nothing further is scheduled.',
};

describe('consensusSchedule: the rule schedule one node holds (register R05)', () => {
  it('takes no parameters', async () => {
    const { node, sent } = answering({ consensusSchedule: SCHEDULE });
    await node.consensusSchedule();
    assert.deepEqual(sent.map((request) => [request.method, request.params]), [['consensusSchedule', {}]]);
  });

  it('returns the answer as the node sent it', async () => {
    const { node } = answering({ consensusSchedule: SCHEDULE });
    assert.deepEqual(await node.consensusSchedule(), SCHEDULE);
  });

  it('is a read', () => {
    assert.ok(METHODS.includes('consensusSchedule'));
    assert.equal(isStateWrite('consensusSchedule'), false);
  });
});
