// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * A JSON-RPC client for a SourceLess node, over `fetch` and nothing else.
 *
 * `fetch` is a global in every browser and in Node 18 and up, so the transport costs no
 * dependency and behaves the same in both. The node's door is `POST /` with a JSON-RPC 2.0 body.
 *
 * WHAT THIS CLIENT REFUSES TO DO
 * ------------------------------
 * It never sends a private key anywhere. Every write below signs locally and posts the finished
 * record; there is no method that takes a key and a destination and asks the node to do the rest,
 * because that method would be the whole of a custodial wallet. In a browser that is not a
 * preference - a hosted wallet that signs on the server is a custodial product whether or not
 * anybody intended one.
 *
 * It also refuses to sign for a node whose genesis it was not told to expect, when it was told to
 * expect one. A chain id is self-declared and separates nothing; the genesis hash is the network's
 * identity, and a hash learned from the node it is meant to protect you against is not a check. A
 * browser is the surface most likely to be pointed at the wrong node by accident, which makes this
 * the surface where the binding matters most.
 *
 * WHAT IT PUBLISHES, AND HOW THAT IS KEPT HONEST
 * ----------------------------------------------
 * {@link METHODS} names every verb on the node's catalogue, and {@link Client#unsupportedMethods}
 * asks a live node which of them it actually answers. **A node can be older than this SDK, and
 * that is the ordinary case rather than the exception**: the four block reads were added to the
 * chain in September 2026, and a node started before they landed publishes 53 verbs and answers
 * `-32601` to `blockRange`. So a verb the node does not have comes back as
 * {@link MethodNotFound}, carrying the list the node published.
 */

import * as crypto from './crypto.js';
import * as records from './records.js';
import {
  DEFAULT_MAX_RESPONSE_BYTES, MethodNotFound, NonceConflict, NotDelivered, OutcomeUnknown, RPC_ID,
  RpcError, answerOf, checkEndpoint, checkMaxResponseBytes, checkTimeoutMs, exchange, isStateWrite,
  redirectRefusal, refusalOfGet,
} from './transport.js';

export const DEFAULT_ENDPOINT = 'http://127.0.0.1:8083';

/**
 * The largest run of blocks `blockRange` will answer with, whatever a caller asks for.
 *
 * The node's bound and not this client's: it is an unauthenticated public endpoint, and "how many
 * blocks would you like" is an amplifier where one small request buys an arbitrarily large answer.
 */
export const MAX_BLOCK_RANGE = 50;

/** The ceiling `spaceList` clamps a `limit` to. Absent means the ceiling. */
export const MAX_SPACE_ROWS = 64;

/**
 * Every verb the node's catalogue publishes, in the catalogue's own order.
 *
 * One vocabulary and no mapping table, which is the rule `src/network/iris.ts` states about its own
 * names. `test/transport.test.mjs` reads that file and fails if this list and the chain disagree in
 * either direction - a verb invented here is a promise to an integrator who cannot see this tree,
 * and they discover it as a `-32601` in production.
 */
export const METHODS = Object.freeze([
  'getStatus', 'submissionReach', 'parameters', 'consensusSchedule', 'genesis',
  'blockByHeight', 'blockByHash', 'blockRecordsPreimage', 'blockRange', 'transactionProof',
  'succinctCheckpoint', 'addressHistory', 'attestationRetention',
  'refusedRecords', 'finalityConflicts',
  'balances', 'nonce', 'delegations', 'transaction', 'domainHolder', 'domainOf', 'findDomain',
  'wnft', 'wnftSequence', 'wnftAttribute',
  'contractNonce', 'contractCatalog', 'contractEvents', 'contractStorage',
  'governanceState', 'governanceProposal', 'validatorRoll', 'organisation', 'collateralReserves', 'bridgeAttestors',
  'validatorBonds', 'seating', 'committee', 'seatStatus', 'seatRoll',
  'accountAuthority', 'zk13RingMembers', 'zk13Standing',
  'simulateCall',
  'submitTransaction', 'allocateDomain', 'submitRegistration', 'submitWnft', 'submitGovernance',
  'submitCollateral', 'submitCollateralVeto', 'submitAttestorSuspension',
  'submitDomainBurn', 'submitDomainRelinquish', 'submitDomainLapseBurn',
  'submitWnftTransfer', 'submitGefjon', 'submitWrapRecord', 'submitKeyRotation',
  'submitFenrir', 'submitZk13Attestation',
  'deployContract', 'callContract',
  'domainTenure',
  'space', 'spaceList', 'spacesFor', 'spaceRecords', 'spaceHolders', 'submitOortRecord',
  'spaceAnnounce', 'spacePublish', 'spaceFetch', 'spaceManifest', 'spaceChunk',
  'spaceDeliverEnvelope', 'spaceEnvelope',
  'occultationInbox', 'occultationThread', 'occultationTranscript', 'occultationPost',
  'occultationMayRead', 'occultationNonce', 'submitOccultationRecord', 'occultationRekey',
  'courierStatus', 'courierDeposit', 'courierFetch', 'courierAck',
  'talkRoomsStatus', 'talkRoomList', 'talkRoomRead', 'talkRoomPost', 'talkRoomHide',
  'talkBoardPost', 'talkBoardRead',
  'inclusionLatency',
  'ghostFollowerStatus', 'ghostTransaction', 'ghostEvents',
]);

export {
  MethodNotFound, NonceConflict, NotDelivered, OutcomeUnknown, RpcError, isStateWrite,
} from './transport.js';

/**
 * A records-root preimage that does not hash to the root it was checked against.
 *
 * Thrown, never returned: the node sent a damaged preimage or a forged one, and a light client
 * that read records out of it would be reading this node's word under a root it did not earn.
 * `expectedRootHex` is the root it was held to - the caller's, when one was passed, otherwise the
 * one the node sent beside it - and `computedRootHex` is what the preimage actually hashes to.
 */
/** The endpoint without trailing slashes, in one linear pass (no backtracking regular expression). */
function trimTrailingSlashes(text) {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 47) end -= 1;
  return text.slice(0, end);
}

export class RecordsRootMismatch extends Error {
  constructor(height, expectedRootHex, computedRootHex, against) {
    super(
      `the records preimage for block ${height} hashes to ${computedRootHex}, and ${against} is `
      + `${expectedRootHex}. The node sent records that are not the ones the root commits to; `
      + 'nothing from this answer was returned.',
    );
    this.name = 'RecordsRootMismatch';
    this.height = height;
    this.expectedRootHex = expectedRootHex;
    this.computedRootHex = computedRootHex;
  }
}

const ROOT_HEX = /^[0-9a-f]{64}$/;
/** A governance proposal id: the first 32 hex characters of a sha256, as the node writes it. */
const PROPOSAL_ID = /^[0-9a-f]{32}$/;

/** A `blockRecordsPreimage` answer, typed and held to its root, or `null` where the node has no block. */
async function checkRecordsPreimage(asked, answer, expectRecordsRootHex) {
  if (answer === null || answer === undefined) return null;
  const { height, hashHex, recordsRootHex, preimage } = answer;
  if (typeof preimage !== 'string' || typeof recordsRootHex !== 'string' || typeof hashHex !== 'string'
    || typeof height !== 'string' || !/^\d+$/.test(height)) {
    throw new Error(
      `the node answered blockRecordsPreimage for ${asked} with something that is not a records `
      + `preimage: ${JSON.stringify(answer).slice(0, 200)}`,
    );
  }
  if (BigInt(height) !== asked) {
    throw new Error(`asked for the records preimage of block ${asked} and the node answered for block ${height}`);
  }
  const computed = await crypto.sha256Hex(preimage);
  const [expected, against] = expectRecordsRootHex === undefined
    ? [recordsRootHex, 'the records root the node sent beside it']
    : [expectRecordsRootHex, 'the records root this call was told to expect'];
  if (computed !== expected) throw new RecordsRootMismatch(asked, expected, computed, against);
  if (computed !== recordsRootHex) {
    throw new RecordsRootMismatch(asked, recordsRootHex, computed, 'the records root the node sent beside it');
  }
  return { height: asked, hashHex, recordsRootHex, preimage };
}

/** An `inclusionLatency` answer with its one height made a bigint, or a refusal to guess at it. */
function parseInclusionLatency(answer) {
  const latency = answer?.latency;
  if (latency === null || typeof latency !== 'object' || typeof answer.scope !== 'string') {
    throw new Error(
      'the node answered inclusionLatency with something that is not an inclusion report: '
      + `${JSON.stringify(answer).slice(0, 200)}`,
    );
  }
  const lastHeight = latency.lastHeight === null || latency.lastHeight === undefined
    ? null
    : BigInt(latency.lastHeight);
  return { scope: answer.scope, note: answer.note, latency: { ...latency, lastHeight } };
}

/**
 * The JSON-RPC body for one call, or a TypeError that says nothing was sent.
 *
 * A BigInt is the usual cause: the wire carries every chain integer as a decimal string, and
 * `JSON.stringify` cannot write a BigInt at all. The methods on {@link Client} convert their own
 * arguments; a value handed to `call` or to a `submit…` relay as a record is the caller's to
 * convert, and a signed record already carries strings where the chain wants them.
 */
function requestBody(method, params) {
  try {
    return JSON.stringify({ jsonrpc: '2.0', id: RPC_ID, method, params });
  } catch (error) {
    throw new TypeError(
      `the parameters of ${method} cannot be written as JSON: ${error?.message ?? error}. `
      + 'A chain integer goes on the wire as a decimal string, not a BigInt. Nothing was sent',
      { cause: error },
    );
  }
}

/** Whether two STR names are the same name, by the chain's own normal form. */
function sameName(held, wanted) {
  try {
    return records.normalizeStrDomain(held) === records.normalizeStrDomain(wanted);
  } catch {
    return String(held).toLowerCase() === String(wanted).toLowerCase();
  }
}

const sleep = (ms) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

/** Where a transfer stands, by the `transaction` read's phase. */
const LANDED = new Set(['queued', 'settled', 'final']);

/**
 * The longest wait a retry sleeps through. A node asking for longer is answered by stopping, with
 * the failure thrown for the caller to schedule, rather than by a call that hangs for an hour.
 */
const MAX_RETRY_WAIT_MS = 60_000;

/** The node says a transfer arrived and was dropped for good. An answer, and it carries the record. */
class DroppedForGood extends RpcError {
  constructor(record, status) {
    super(
      -1,
      `transfer ${record.id} was refused by this node after it arrived: ${status?.reason ?? 'no reason given'}. `
      + 'It was not re-posted',
      status,
    );
    this.record = record;
    this.txId = record.id;
  }
}

/** A non-negative chain count from an answer, as a decimal string or a safe integer; undefined otherwise. */
function countIn(answer, field) {
  const value = answer !== null && typeof answer === 'object' && !Array.isArray(answer) ? answer[field] : undefined;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === 'string' && /^[0-9]+$/.test(value)) return BigInt(value);
  return undefined;
}

/**
 * Milliseconds a refusal asked to be left alone, when it is one that asks for a wait; else undefined.
 * A 429, or any refusal carrying `retryAfterMs`: both say the call was not taken and when to come
 * back. Every other refusal is an answer about the record and is not retried.
 */
function askedWaitMs(error) {
  if (error?.retryAfterMs !== undefined && error?.retryAfterMs !== null) return Math.max(0, Number(error.retryAfterMs));
  if (error?.httpStatus === 429) return 0;
  return undefined;
}

export class Client {
  /**
   * @param {string} endpoint one node
   * @param {{
   *   expectGenesisHashHex?: string, expectChainBindingHex?: string,
   *   expectIdentityChainBindingHex?: string, allowInsecureHttp?: boolean,
   *   timeoutMs?: number, maxResponseBytes?: number, fetch?: typeof fetch,
   * }} options
   *
   * `expectGenesisHashHex` is the safety line worth setting in anything that moves value, and it
   * now covers both chain bindings too: each must equal the pinned genesis, which is how the chain
   * derives them, unless the caller pins it separately with `expectChainBindingHex` or
   * `expectIdentityChainBindingHex`. `allowInsecureHttp` admits plain http to a host that is not
   * this machine; see the note on `checkEndpoint` in `transport.js`.
   * `fetch` is injectable for the one honest reason: a test should not need a socket, and a page
   * inside an extension may have to route through its own. It is also the way to use a proxy:
   * this client configures none and Node's global `fetch` reads none from the environment.
   *
   * `timeoutMs` is how long ONE request may take in all, headers and body, GET routes included: a
   * positive number up to 2^31 - 1. `maxResponseBytes` is the largest answer read, 16 MiB unless
   * set. No redirect is followed; see `exchange` in `transport.js`.
   */
  constructor(endpoint = DEFAULT_ENDPOINT, options = {}) {
    this.endpoint = trimTrailingSlashes(String(endpoint));
    checkEndpoint(this.endpoint, options.allowInsecureHttp);
    this.timeoutMs = options.timeoutMs === undefined ? 15_000 : checkTimeoutMs(options.timeoutMs);
    this.maxResponseBytes = options.maxResponseBytes === undefined
      ? DEFAULT_MAX_RESPONSE_BYTES
      : checkMaxResponseBytes(options.maxResponseBytes);
    this._expect = options.expectGenesisHashHex;
    this._expectBinding = options.expectChainBindingHex;
    this._expectIdentityBinding = options.expectIdentityChainBindingHex;
    this._fetch = options.fetch ?? globalThis.fetch?.bind(globalThis);
    this._network = undefined;
    if (typeof this._fetch !== 'function') {
      throw new Error(
        'this environment has no global fetch. Node 18+ and every browser do; pass `{ fetch }` if '
        + 'you are somewhere older or behind a custom transport.',
      );
    }
  }

  // -- transport ---------------------------------------------------------

  /**
   * One JSON-RPC call. Named parameters only, because the door takes no others.
   *
   * A public API whose arguments are an array is one where inserting a parameter silently re-reads
   * every existing caller's third argument as its fourth, so the node publishes names and this
   * sends names.
   */
  async call(method, params = {}) {
    // Built BEFORE the request, outside the block that sorts transport failures. A value JSON
    // cannot write (a BigInt, a cycle) used to throw inside that block and come back as "the
    // connection failed ... may have reached the node. Do not sign it again" about a request that
    // never existed. It is the caller's value, and nothing left this process.
    const body = requestBody(method, params);
    // "Nothing was sent" used to be said about EVERY failure, including a timeout that fired after
    // the node had the transfer. It decides whether a caller may sign again, so it is now said only
    // when the failure proves it; see `transportFailure`.
    const http = await exchange(
      this._fetch,
      this.endpoint || '/',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body },
      { endpoint: this.endpoint, label: method, timeoutMs: this.timeoutMs, maxBytes: this.maxResponseBytes, params },
    );
    if (http.redirect) {
      const said = redirectRefusal(this.endpoint, method, http.status, http.headers);
      const httpStatus = http.status || undefined;
      if (isStateWrite(method)) throw new OutcomeUnknown(this.endpoint, method, said, { httpStatus, params });
      throw new RpcError(-1, said, undefined, { httpStatus });
    }
    const { raw } = http;

    let answer;
    try {
      answer = JSON.parse(raw);
    } catch {
      // A body that is not JSON is almost always a proxy, a captive portal or a wrong port, and
      // "Unexpected token < in JSON" tells a caller nothing about which. The first bytes do. It
      // is an UNKNOWN outcome rather than a refusal: a proxy's error page can arrive after the
      // node behind it accepted the write.
      throw new OutcomeUnknown(
        this.endpoint,
        method,
        `${this.endpoint} answered something that is not JSON-RPC. The first 120 bytes were: `
        + `${JSON.stringify(raw.slice(0, 120))}. This is usually a proxy or a wrong port, not the chain`,
        { params },
      );
    }

    const claimed = answer !== null && typeof answer === 'object' && !Array.isArray(answer) ? answer.id : undefined;
    if (claimed !== undefined && claimed !== null && claimed !== RPC_ID) {
      // A proxy or a pooled connection answering some other request. `null` is allowed: the
      // protocol answers with it when it could not read the request's id at all.
      throw new OutcomeUnknown(
        this.endpoint,
        method,
        `${this.endpoint} answered with JSON-RPC id ${String(JSON.stringify(claimed)).slice(0, 40)}, and this `
        + `request carried id ${RPC_ID}, so the answer is not about this request`,
        { httpStatus: http.status, params },
      );
    }

    return answerOf(this.endpoint, method, answer, http, params);
  }

  /**
   * A GET route. Two of them exist and neither takes a body. Held to the same deadline, size limit
   * and refusal of redirects as {@link Client#call}; it had no deadline at all before 2026-12-01.
   */
  async _get(path) {
    const label = `GET ${path}`;
    const http = await exchange(
      this._fetch,
      `${this.endpoint}${path}`,
      { method: 'GET', headers: { accept: 'application/json' } },
      { endpoint: this.endpoint, label, timeoutMs: this.timeoutMs, maxBytes: this.maxResponseBytes },
    );
    if (http.redirect) {
      throw new RpcError(-1, redirectRefusal(this.endpoint, label, http.status, http.headers), undefined, {
        httpStatus: http.status || undefined,
      });
    }
    if (!http.ok) throw refusalOfGet(path, http.status, http.raw, http.headers);
    try {
      return JSON.parse(http.raw);
    } catch {
      throw new OutcomeUnknown(this.endpoint, label, `${label} answered something that is not JSON`);
    }
  }

  /** Liveness. Asks the chain nothing at all, so a probe cannot drive it. */
  health() { return this._get('/health'); }

  /** The node's own method catalogue, with the cost class and parameters of each. */
  rpcIndex() { return this._get('/rpc'); }

  /** Which verbs this node says it answers, from `GET /rpc`. */
  async publishedMethods() {
    const index = await this.rpcIndex();
    if (!Array.isArray(index?.methods)) {
      throw new RpcError(-1, `${this.endpoint} did not publish a method catalogue at /rpc`);
    }
    return index.methods.map((entry) => String(entry?.name));
  }

  /**
   * Which of {@link METHODS} this node does NOT answer. Empty is the good answer.
   *
   * Worth calling once at start-up in anything that depends on a verb added recently. The four
   * block reads are the live example: an indexer built on them fails at the first poll with
   * `-32601` against an older node unless it asked first.
   */
  async unsupportedMethods() {
    const published = new Set(await this.publishedMethods());
    return METHODS.filter((name) => !published.has(name));
  }

  // -- the network -------------------------------------------------------

  /**
   * The genesis hash, chain id and chain bindings, fetched once and pinned.
   *
   * Checked against `expectGenesisHashHex` on the first call rather than on every one: a node
   * cannot change its genesis while running, and a client that re-asked would be trusting the
   * answer it is meant to be checking.
   *
   * **The pin covers the bindings, and it used to cover only the genesis.** A Gefjon grant, a key
   * rotation and a contract authorization are signed against `chainBinding`, which the same node
   * answered unchecked - so a node that reported the right genesis and a foreign binding was
   * handed signatures valid somewhere else. Both bindings must now equal their pin, and when only
   * a genesis is pinned, they must equal it: the chain derives them from the genesis hash
   * (`src/core/blockchain.ts` builds its ledgers with `this.genesisHashHex`).
   */
  async network() {
    if (this._network === undefined) {
      const answered = await this.call('genesis');
      const genesis = answered?.genesisHashHex;
      if (typeof genesis !== 'string' || genesis.length !== 64) {
        throw new RpcError(-1, `${this.endpoint} did not answer with a genesis hash`);
      }
      if (this._expect !== undefined && this._expect !== genesis) {
        throw new RpcError(
          -1,
          `refusing to sign for ${this.endpoint}: it says its genesis is ${genesis}, and this `
          + `client was told to expect ${this._expect}`,
        );
      }
      this._checkBinding('chainBinding', answered.chainBinding, this._expectBinding, 'expectChainBindingHex');
      this._checkBinding(
        'identityChainBinding',
        answered.identityChainBinding ?? answered.chainBinding,
        this._expectIdentityBinding,
        'expectIdentityChainBindingHex',
      );
      this._network = answered;
    }
    return this._network;
  }

  /** One binding against its own pin, or against the genesis pin when it has none of its own. */
  _checkBinding(name, value, pinned, option) {
    const expected = pinned ?? this._expect;
    if (expected === undefined || value === expected) return;
    const source = pinned === undefined
      ? `the pinned genesis ${expected}, which is what this chain derives it from. If a chain `
        + `really separates the two, pin it by name with { ${option} }`
      : `${expected}, the value pinned with ${option}`;
    throw new RpcError(
      -1,
      `refusing to sign for ${this.endpoint}: its ${name} is ${JSON.stringify(value ?? null)}, and `
      + `this client expected ${source}`,
    );
  }

  async genesisHashHex() { return String((await this.network()).genesisHashHex); }
  async chainId() { return Number((await this.network()).chainId); }

  /** The binding a transfer, a rotation and a delegation sign against. */
  async chainBinding() { return String((await this.network()).chainBinding); }

  /**
   * The binding an identity record signs against.
   *
   * A second field rather than a reuse of `chainBinding`, and both are read from the node rather
   * than assumed equal: they are the same hash on every chain built so far, and a client that
   * hard-coded that equality would sign for the wrong one the first time a chain separated them -
   * which is the entire reason the node publishes two names.
   */
  async identityChainBinding() {
    const net = await this.network();
    return String(net.identityChainBinding ?? net.chainBinding);
  }

  // -- reads: the chain --------------------------------------------------

  getStatus() { return this.call('getStatus'); }
  status() { return this.call('getStatus'); }

  /**
   * Whether a record submitted here leaves this node, and when it does not, why not.
   *
   * A `Measured` and not a boolean, because the answer a caller needs is not yes/no but "no, and
   * here is why". A client that read success from `submitTransaction` alone would report a
   * transfer as sent when it went no further than one process.
   */
  submissionReach() { return this.call('submissionReach'); }

  /** The consensus parameters actually in force, governed values included. */
  parameters() { return this.call('parameters'); }

  /**
   * The consensus rule schedule THIS node holds, as the node sent it: every activation with its
   * height and source (the realm's genesis, or a `schedule-rules` vote with the proposal and the
   * block that enacted it, or `unknown` with the node's reason), the version at the head, the next
   * activation or null, and the versions the node's build refuses to schedule as incomplete.
   * Heights are decimal strings. One node's view: ask more than one before relying on it.
   */
  consensusSchedule() { return this.call('consensusSchedule', {}); }

  /** The head height, as a bigint. The node answers it as a decimal string. */
  async height() { return BigInt((await this.getStatus()).chainHeight); }

  // -- reads: blocks -----------------------------------------------------

  /**
   * One block, whole. `null` past the head, because polling for the next is not an error.
   *
   * Whole rather than assembled from six other reads: a caller that reassembles a block will
   * reassemble it differently from the node and then disagree with it about a hash. The block is
   * the unit the chain commits to, so it is the unit this answers with.
   */
  blockByHeight(height) { return this.call('blockByHeight', { height: BigInt(height).toString() }); }

  /** One block, by hash. Linear on the node and deliberately not indexed - ask once. */
  blockByHash(hashHex) { return this.call('blockByHash', { hashHex }); }

  /**
   * The exact string a block's records root is the sha256 of, checked before it is returned.
   *
   * For a light client that verified a header itself and wants the records under it - Fenrir
   * bonds, presence, governance - without taking this node's word for them. Pass the root from
   * that header as `expectRecordsRootHex` and the preimage is believed only if it hashes to it.
   * Without one, the preimage is still checked against the root the node sent beside it, which
   * catches a damaged answer and not a consistent lie: the node wrote both.
   *
   * Resolves to `{ height: bigint, hashHex, recordsRootHex, preimage }`, or `null` when the node
   * holds no block there - past its head, or a height it pruned and cannot read back from an
   * archive; the node does not say which. The preimage is canonical JSON: `JSON.parse` it after
   * this returns, never before. A preimage that does not hash to the root rejects with
   * {@link RecordsRootMismatch}, and the answer is not returned.
   *
   * @param {bigint|number|string} height
   * @param {{ expectRecordsRootHex?: string }} [options]
   */
  async blockRecordsPreimage(height, { expectRecordsRootHex } = {}) {
    if (expectRecordsRootHex !== undefined && !ROOT_HEX.test(String(expectRecordsRootHex))) {
      throw new TypeError('expectRecordsRootHex, when given, must be 64 lowercase hex characters');
    }
    const asked = BigInt(height);
    const answer = await this.call('blockRecordsPreimage', { height: asked.toString() });
    return checkRecordsPreimage(asked, answer, expectRecordsRootHex);
  }

  /**
   * A bounded run of blocks, and where to ask from next.
   *
   * `nextHeight` is the node's answer and not arithmetic the caller should do: an indexer that
   * computes it itself computes it wrong at exactly one boundary, the head. `null` there means
   * caught up. `count` is clamped by the NODE at {@link MAX_BLOCK_RANGE}.
   */
  blockRange(fromHeight, count = 20) {
    return this.call('blockRange', { fromHeight: BigInt(fromHeight).toString(), count: Number(count) });
  }

  /**
   * A Merkle proof that a transaction is in a block, with the header root to check it against.
   *
   * The root comes with it deliberately: a verifier that had to fetch the block to get the root
   * would have saved nothing by asking for a proof.
   */
  transactionProof(txId) { return this.call('transactionProof', { txId }); }

  /**
   * This node's Urd checkpoint: the constant-size recursive proof folded over its whole chain.
   *
   * A light client that folded the chain for itself compares its own proof against this one at the
   * same height in a single 32-byte comparison - which is the whole point of a succinct checkpoint,
   * and why it is a diagnostic cross-check rather than a thing to trust on its own.
   */
  succinctCheckpoint() { return this.call('succinctCheckpoint', {}); }

  /**
   * Transfers touching an address, newest first - what an account RECEIVED, not only what it sent.
   *
   * Scans at most the recent-block window, so the answer carries `reachedGenesis`: false means
   * "not in the last N blocks", never "nothing ever arrived".
   */
  addressHistory(address, depth) {
    return this.call('addressHistory', depth === undefined ? { address } : { address, depth });
  }

  /**
   * What the attestation set for a height IS, not merely how long it is kept.
   *
   * The answer to "the array was empty and nothing told me whether nobody signed or this node
   * stopped holding them".
   */
  attestationRetention(height) {
    return this.call('attestationRetention', { height: BigInt(height).toString() });
  }

  /**
   * Records this node considered and did not seal, each with the reason.
   *
   * The answer to "it was accepted and nothing happened". A write is accepted at the door when
   * it is well formed and signed; whether it can be APPLIED is decided later against state the
   * door never looked at, and that reason used to go into a private array on the node.
   *
   * Scoped to the node you asked: another node may have sealed the same record.
   */
  async refusedRecords() {
    const answer = await this.call('refusedRecords', {});
    if (answer && typeof answer === 'object' && Array.isArray(answer.refused)) return answer.refused;
    return Array.isArray(answer) ? answer : [];
  }

  /**
   * Branches this node recorded crossing below its depth line, newest first, one bounded page.
   *
   * `wouldHaveWon: true` on an entry is a branch fork choice ranked above this node's chain: on a
   * chain whose finality is depth alone, payments in the blocks it rewrote may be undone. The page
   * carries `total` and `wouldHaveWon` over everything held, so a short page is not a short record.
   */
  finalityConflicts({ limit } = {}) {
    return this.call('finalityConflicts', limit === undefined ? {} : { limit: Number(limit) });
  }

  // -- reads: accounts ---------------------------------------------------

  /**
   * All seven ledgers for one address, with the rule each imposes, and both nonces.
   *
   * The rules are worth reading rather than skipping: CCOS answers
   * `requiresPurpose: 'financial'`, and a transfer on that ledger marked `transfer` is refused.
   * WNFT answers `transferable: false` and is not movable by a holder at all.
   */
  balances(address) { return this.call('balances', { address }); }

  /**
   * Three numbers: settled, the one the NEXT signature must carry, and how many are queued.
   *
   * Sign against `next`. Signing against `settled` produces a transaction the node refuses the
   * moment this account has anything else in flight.
   */
  nonce(address) { return this.call('nonce', { address }); }

  async nextNonce(address) { return BigInt((await this.nonce(address)).next); }

  /**
   * Where an account authority is now, and the rotation index the next rotation must carry.
   *
   * The one read that answers *is this address still the account*: after a key rotation the old
   * address is retired chain-wide, and a client that kept sending to it would be crediting
   * nothing to nobody.
   */
  accountAuthority(address) { return this.call('accountAuthority', { address }); }

  /**
   * A page of the proved holders a ZK13 ring may name, ascending by public key. `after` is the
   * `next` of the previous page. Holders whose key chain state does not hold are counted, not listed.
   */
  zk13RingMembers({ limit, after } = {}) {
    return this.call('zk13RingMembers', {
      ...(limit === undefined ? {} : { limit: Number(limit) }),
      ...(after === undefined ? {} : { after }),
    });
  }

  /** Whether a proposal is live, and given a key image, whether it is spent on that proposal. */
  zk13Standing(proposalId, keyImageHex) {
    return this.call('zk13Standing', keyImageHex === undefined ? { proposalId } : { proposalId, keyImageHex });
  }

  /** Where a transfer got to. `unknown` is an answer and is NOT `rejected`. */
  transaction(txId) { return this.call('transaction', { txId }); }

  /** Live Gefjon spending authorities, with how much of each cap this window has left. */
  delegations({ master, delegate } = {}) {
    const params = {};
    if (master !== undefined) params.master = master;
    if (delegate !== undefined) params.delegate = delegate;
    return this.call('delegations', params);
  }

  // -- reads: identity ---------------------------------------------------

  /**
   * Who holds an STR.domain, or `null` if nobody does.
   *
   * The node answers `{ domain, holder: string | null }` - it echoes the question back with the
   * answer, which is right for a public endpoint. **Unwrapped here rather than left to the
   * caller**, because the Python SDK shipped the wrapper while declaring `str | None` and every
   * answer was therefore truthy: a caller writing `if (holder === null) claim()` never claimed,
   * and one writing `if (holder)` read *held* for every free name on the chain. The same mistake
   * was available in this language and is closed the same way, with a transport test.
   *
   * `null` cannot tell *free* from *booked*, *in burn cooldown* or *barred to you* - use
   * {@link Client#findDomain} before spending a claim on a name.
   */
  async domainHolder(domain) {
    const answer = await this.call('domainHolder', { domain });
    if (answer && typeof answer === 'object') {
      return typeof answer.holder === 'string' ? answer.holder : null;
    }
    // A bare string would mean the node is older than the wrapper. Accept it rather than crash:
    // a client that refuses to talk to an older node is a worse failure than one that reads its
    // answer.
    return typeof answer === 'string' ? answer : null;
  }

  /**
   * The name an ADDRESS holds, or null. The inverse of `domainHolder`.
   *
   * A client used to know a name because it had claimed it. That stopped being enough when the
   * chain began deriving names on an account's first spend: a derived name was never claimed
   * through any wallet, so nothing local has it and only the chain can answer.
   *
   * Unreadable is not "no name", for the same reason `domainHolder` refuses to guess: a client
   * that reads a malformed answer as an absence tells a holder they are nameless and invites
   * them to buy a second name they cannot have.
   */
  async domainOf(address) {
    const answer = await this.call('domainOf', { address });
    if (answer && typeof answer === 'object') {
      return typeof answer.domain === 'string' ? answer.domain : null;
    }
    return typeof answer === 'string' ? answer : null;
  }

  /**
   * The whole standing of a name: available, booked, held, in cooldown, or barred to you.
   *
   * This is the read to make before claiming, because a `null` from {@link Client#domainHolder}
   * cannot tell those apart and three of the five mean *do not spend a claim here*. `suggest` is
   * off by default so the node's bounded scan is paid for only by a caller that asked for it.
   */
  findDomain(domain, { address, suggest = false } = {}) {
    const params = { domain };
    if (address !== undefined) params.address = address;
    if (suggest) params.suggest = true;
    return this.call('findDomain', params);
  }

  /** A wNFT as the chain holds it: entries, versions, slaves and the lock. */
  wnft(wnftId) { return this.call('wnft', { wnftId }); }

  /** The next sequence number an identity record must carry. */
  async wnftSequence(wnftId) {
    const answer = await this.call('wnftSequence', { wnftId });
    return Number(answer?.sequence ?? answer);
  }

  /** The active value of a PUBLIC attribute. A private entry is a commitment, never opened. */
  wnftAttribute(wnftId, key) { return this.call('wnftAttribute', { wnftId, key }); }

  /** An organisation and its departments. A department is NOT a signer. */
  organisation(domain) { return this.call('organisation', { domain }); }

  /**
   * Who holds a proved STR.domain now, the chain time they came to hold it, and whether it is
   * being given up - what a reader needs to tell an identity attribute written in this holder's
   * tenure from one a previous holder wrote.
   */
  domainTenure(domain) { return this.call('domainTenure', { domain }); }

  // -- reads: contracts --------------------------------------------------

  /**
   * The next call nonce a contract authorization must sign over, queued records included.
   *
   * A different counter from {@link Client#nextNonce}, and mixing them is the mistake this method
   * exists to prevent: a transfer nonce in a call authorization produces *nonce N is not the
   * expected M* with two numbers a caller has no way to tell apart by looking.
   */
  async contractNonce(caller) {
    const answer = await this.call('contractNonce', { caller });
    return BigInt(answer?.nonce ?? answer);
  }

  contractCatalog(address) { return this.call('contractCatalog', { address }); }
  /**
   * One page of a contract's retained event feed, oldest first, after the sequence cursor `after`.
   * Paged and clamped by the DOOR: at most 256 events and 1 MiB of rows. The answer says which cap
   * it hit (`clamped`), how many events the node retains and has dropped, and `next`, the cursor
   * to pass as `after` for the following page (null when nothing remains).
   */
  contractEvents(address, { after, limit } = {}) {
    const params = { address };
    if (after !== undefined) params.after = Number(after);
    if (limit !== undefined) params.limit = Number(limit);
    return this.call('contractEvents', params);
  }

  /**
   * One page of a contract's storage slots in key byte order, after the key cursor `after`.
   * Paged and clamped by the DOOR: at most 512 slots and 1 MiB of rows. Each entry is
   * `{ key, value }`; chain integers arrive as decimal strings. `next` is the key to pass as
   * `after` for the following page (null when nothing remains).
   */
  contractStorage(address, { after, limit } = {}) {
    const params = { address };
    if (after !== undefined) params.after = String(after);
    if (limit !== undefined) params.limit = Number(limit);
    return this.call('contractStorage', params);
  }

  /**
   * Runs a call against current state and commits nothing. Gas-bounded.
   *
   * **Not a promise.** State may move before a queued call is sealed, so a simulation that
   * succeeded is evidence and not a receipt.
   */
  simulateCall(address, functionName, caller, args = []) {
    return this.call('simulateCall', {
      address, functionName, caller, args: records.aresArgsToWire(args),
    });
  }

  // -- reads: governance and the bridge ----------------------------------

  governanceState() { return this.call('governanceState'); }

  /**
   * One governance proposal by its id, from chain state: its text (the title, held in full) and
   * typed action, its status, the tally of its stored ballots, and its timelock state at the head.
   * A proposal passed by turnout at the close of its window reads `cannot-execute-no-timelock-start`.
   * Resolves to null when no proposal has that id. An id that is not 32 lowercase hex characters is
   * refused here, before anything is sent, as the node would refuse it.
   *
   * @param {string} proposalId
   */
  async governanceProposal(proposalId) {
    if (typeof proposalId !== 'string' || !PROPOSAL_ID.test(proposalId)) {
      throw new TypeError('proposalId must be a governance proposal id: 32 lowercase hex characters');
    }
    return this.call('governanceProposal', { proposalId });
  }
  /** The Einherjar roll at the head. Not always the seated set: see {@link Client#seating}. */
  validatorRoll() { return this.call('validatorRoll'); }

  /** How much of the roll a slash can reach: bonded, unbonded (not slashable) and unbonding seats. */
  validatorBonds() { return this.call('validatorBonds'); }

  /**
   * The seated set at a height (the head when none is given), in rotation order, each seat marked
   * genesis and bonded. A page: pass the answer's `next` as `after` for the following one. An answer
   * with `known: false` is "this node does not know", never "nobody is seated".
   */
  seating({ height, after, limit } = {}) {
    return this.call('seating', {
      ...(height === undefined ? {} : { height: BigInt(height).toString() }),
      ...(after === undefined ? {} : { after }),
      ...(limit === undefined ? {} : { limit: Number(limit) }),
    });
  }

  /**
   * The Domr committee at a height (the head when none is given), with its threshold. `active:
   * false` and an empty member list while the bond-driven rule is not in force.
   */
  committee(height) {
    return this.call('committee', height === undefined ? {} : { height: BigInt(height).toString() });
  }

  /** One address against the seat questions at the head. A `null` field carries its reason beside it. */
  seatStatus(address) { return this.call('seatStatus', { address }); }

  /**
   * The seats the signed seat roll admits above the genesis seats (rule version 8), as the node sent
   * them: each seat's pool, earning class, payee, seal key fingerprint, state (pending, seated,
   * excluded or retired) and the epoch it holds from. One seat by `seat`, or a page from `after` (the
   * previous page's `next`), clamped by the DOOR. Below rule version 8 the roll is empty and `reason`
   * says why. One node's view.
   */
  seatRoll({ seat, after, limit } = {}) {
    return this.call('seatRoll', {
      ...(seat === undefined ? {} : { seat }),
      ...(after === undefined ? {} : { after }),
      ...(limit === undefined ? {} : { limit: Number(limit) }),
    });
  }
  collateralReserves() { return this.call('collateralReserves'); }

  /** The keys this chain's genesis authorises to mint $TR. An empty list is a real answer. */
  bridgeAttestors() { return this.call('bridgeAttestors'); }

  // -- reads: hostless spaces and Occultation ----------------------------

  space(spaceId) { return this.call('space', { spaceId }); }

  /**
   * One page of the spaces this chain holds, in chain order. `after` is the previous page's `next`.
   * Clamped by the DOOR at {@link MAX_SPACE_ROWS}.
   */
  spaceList(limit, after) {
    return this.call('spaceList', {
      ...(limit === undefined ? {} : { limit: Number(limit) }),
      ...(after === undefined ? {} : { after: String(after) }),
    });
  }

  /**
   * The spaces that name one reader - `{ kind: 'address' | 'domain', id }` - as creator or on a
   * grant, from the registry index rather than a scan, paged like {@link Client#spaceList}. Each
   * row says the role, any lapse height, and whether the grant has lapsed. Public chain state.
   */
  spacesFor(reader, { limit, after } = {}) {
    if (reader === null || typeof reader !== 'object' || Array.isArray(reader)) {
      return Promise.reject(new TypeError(
        'spacesFor takes a reader object, { kind: "address" | "domain", id }. Nothing was sent',
      ));
    }
    return this.call('spacesFor', {
      reader,
      ...(limit === undefined ? {} : { limit: Number(limit) }),
      ...(after === undefined ? {} : { after: String(after) }),
    });
  }
  spaceRecords(spaceId) { return this.call('spaceRecords', { spaceId }); }

  /**
   * Which nodes this node believes hold a space. With `chunks`, also whether a version of that many
   * chunks would be kept here now - the question a publisher asks before sending anything. With
   * `whoHolds` true, a node that runs `--who-holds` also asks its peers about a public space now and
   * says whether it did; that is priced as a write and limited per caller. An older node ignores it.
   */
  spaceHolders(spaceId, chunks, whoHolds) {
    if (whoHolds !== undefined && typeof whoHolds !== 'boolean') {
      return Promise.reject(new TypeError(`whoHolds is true or false, not ${JSON.stringify(whoHolds)}`));
    }
    return this.call('spaceHolders', {
      spaceId,
      ...(chunks === undefined ? {} : { chunks: Number(chunks) }),
      ...(whoHolds === undefined ? {} : { whoHolds }),
    });
  }

  spaceAnnounce(request, beacon) { return this.call('spaceAnnounce', { request, beacon }); }
  spacePublish(request, manifest, chunk) { return this.call('spacePublish', { request, manifest, chunk }); }
  spaceFetch(request) { return this.call('spaceFetch', { request }); }

  /**
   * What this node holds of a space and which chunks are missing. Priced as a write. With `chunks`,
   * the space's creator is also told whether a version of that many would be kept, and what they
   * use of their share. With `{ rootHex }`, the version under that content root, from every version
   * the node still holds, or null; the node echoes the root. With `{ proveNonceHex }`, a node of this
   * build also signs a proof of the pieces that nonce fixes (`proof`), or answers `proof: null` and
   * why (`busy` past its budget). An older node ignores both and answers its current version.
   */
  spaceManifest(request, epoch, chunks, { rootHex, proveNonceHex } = {}) {
    for (const [name, value] of [['rootHex', rootHex], ['proveNonceHex', proveNonceHex]]) {
      if (value !== undefined && (typeof value !== 'string' || !ROOT_HEX.test(value))) {
        return Promise.reject(new TypeError(`${name} is 64 lowercase hex characters, not ${JSON.stringify(value)}`));
      }
    }
    return this.call('spaceManifest', {
      request,
      ...(epoch === undefined ? {} : { epoch: Number(epoch) }),
      ...(chunks === undefined ? {} : { chunks: Number(chunks) }),
      ...(rootHex === undefined ? {} : { rootHex }),
      ...(proveNonceHex === undefined ? {} : { prove: { nonceHex: proveNonceHex } }),
    });
  }
  spaceChunk(request, epoch, index) {
    return this.call('spaceChunk', { request, epoch: Number(epoch), index: Number(index) });
  }

  /**
   * Leaves a Perihelion key envelope on this holder: the space key wrapped to ONE reader's KEM
   * public key and signed by the space's creator. The node cannot open it, and a validator seat
   * keeps none. Refused unless the signature is the creator's and the chain admits the reader.
   */
  spaceDeliverEnvelope(envelope) { return this.call('spaceDeliverEnvelope', { envelope }); }

  /**
   * The key envelope this holder keeps for the reader who signed `request`, or null and why.
   * Only the reader's own KEM secret opens it. Priced as a write: it costs a signature check.
   */
  spaceEnvelope(request) { return this.call('spaceEnvelope', { request }); }

  /** A participant's published inbox key - the hybrid KEM public key a sender seals to. */
  occultationInbox(domain) { return this.call('occultationInbox', { domain }); }

  /** A thread as the chain holds it: head, key epoch, opener and members. */
  occultationThread(threadId) { return this.call('occultationThread', { threadId }); }

  /**
   * A page of a thread's transcript index. **Commitments only.**
   *
   * The chain holds no message body, so neither does this. Paged and clamped by the DOOR and not
   * by the caller - a thread's post count is unbounded - and the answer says what it clamped to.
   */
  occultationTranscript(threadId, { from, limit } = {}) {
    const params = { threadId };
    if (from !== undefined) params.from = Number(from);
    if (limit !== undefined) params.limit = Number(limit);
    return this.call('occultationTranscript', params);
  }

  /**
   * One post as the chain holds it, and the readers who signed for it.
   *
   * A receipt says a reader who MAY read was willing to sign for the message. It is not proof of
   * delivery, which no chain can see.
   */
  occultationPost(threadId, commitmentHex) {
    return this.call('occultationPost', { threadId, commitmentHex });
  }

  /**
   * Whether a domain may read a thread AT A GIVEN KEY EPOCH, and the reason either way.
   *
   * Asked about an epoch and not about the present, because a message belongs to the epoch it was
   * written under.
   */
  occultationMayRead(threadId, reader, epoch) {
    return this.call('occultationMayRead', { threadId, reader, epoch: Number(epoch) });
  }

  /** The highest Occultation nonce a signer has SETTLED. Settled, not pending. */
  occultationNonce(address) { return this.call('occultationNonce', { address }); }

  /**
   * The wrap commitment per participant that a thread epoch's open (epoch 0) or rekey record
   * carried, with the height and block it landed in. From a NODE-LOCAL index and in no state root:
   * a miss says whether it is authoritative or only this node not knowing. Check a delivered wrap
   * against this before keeping its key.
   */
  occultationRekey(threadId, epoch) {
    return this.call('occultationRekey', { threadId, epoch: Number(epoch) });
  }

  // -- the Talaria courier (STR.talk) -------------------------------------

  /** Whether this node runs a courier, why not when it does not, and every bound it keeps. */
  courierStatus() { return this.call('courierStatus', {}); }

  /**
   * Leaves one parcel, sealed to the recipient's published Occultation inbox key, until it is
   * collected or expires. The courier holds no key and cannot read it.
   */
  courierDeposit(parcel) { return this.call('courierDeposit', { parcel }); }

  /** A page of the signer's parcels, oldest first, to a fetch request the domain's holder signed. */
  courierFetch(request) { return this.call('courierFetch', { request }); }

  /** Forgets parcels the recipient has stored, to an acknowledgement the domain's holder signed. */
  courierAck(request) { return this.call('courierAck', { request }); }

  // -- STR.talk rooms and boards, held by a courier ---------------------

  /** Whether this node holds STR.talk rooms, why not when it does not, its board id, and every bound. */
  talkRoomsStatus() { return this.call('talkRoomsStatus', {}); }

  /** The busiest open rooms this courier holds: name, room id, post count and the last post's time. */
  talkRoomList({ limit } = {}) {
    return this.call('talkRoomList', limit === undefined ? {} : { limit: Number(limit) });
  }

  /**
   * A page of posts after each cursor, for up to 16 open rooms, as `[{ roomId, afterSeq? }]`.
   * Open rooms are signed and readable by anyone; they are not encrypted.
   */
  talkRoomRead(rooms) { return this.call('talkRoomRead', { rooms }); }

  /** One signed open-room post, by the holder of the proved STR.domain it names. Never on chain. */
  talkRoomPost(post) { return this.call('talkRoomPost', { post }); }

  /** A hide list for an open room, signed by its creator. Hidden posts are kept out of every read. */
  talkRoomHide(request) { return this.call('talkRoomHide', { request }); }

  /** One private-room message: an envelope sealed under the thread's epoch key, which the node never holds. */
  talkBoardPost(post) { return this.call('talkBoardPost', { post }); }

  /** Pages of sealed private-room messages for up to 16 threads, to a request a reader signed. */
  talkBoardRead(request) { return this.call('talkBoardRead', { request }); }

  // -- Romer: this node's own inclusion meter ---------------------------

  /**
   * How long transactions THIS node held waited for the block that sealed them.
   *
   * p50, p90, p99 and max over the last 200 blocks and the last 24 hours, each window with its
   * sample count and whether it is covered in full. One node's reading, timed from its first sight
   * of each transaction to the producer's `producedAtMs`, so a transaction that reached it late
   * shows a shorter wait than its sender had. Aggregates only: no transaction id and no address.
   *
   * Resolves to `{ scope, note, latency }`, with `latency.lastHeight` a bigint or `null` before
   * the first block walked. Each window's `figures` is a `Measured`: `{ status: 'unknown', reason }`
   * when no held transaction was sealed in it, and never a zero standing in for no measurement.
   *
   * A node with no meter refuses with {@link RpcError} code -32001 and its own sentence - a door
   * not running inside a node, or a node that keeps no chain. That is a statement about the node,
   * not about latency, and it is not turned into an empty report here.
   */
  async inclusionLatency() {
    const answer = await this.call('inclusionLatency', {});
    return parseInclusionLatency(answer);
  }

  // -- Eggther: a follower's Ghost index, read only ---------------------

  /**
   * What ONE follower heard of a transaction: seen, a conflicting spend at the same (sender,
   * nonce), included in a block it holds, reorganised away. NOT finality and NOT a promise of
   * inclusion - `transaction` is where the chain says final. Refused by any node that seals.
   */
  ghostTransaction(txId) { return this.call('ghostTransaction', { txId }); }

  /** A page of the follower's reconciliation events after a cursor, oldest first. Not finality. */
  ghostEvents({ after, limit } = {}) {
    return this.call('ghostEvents', {
      ...(after === undefined ? {} : { after: Number(after) }),
      ...(limit === undefined ? {} : { limit: Number(limit) }),
    });
  }

  /** Whether this node serves the Ghost follower reads, and every bound it keeps. */
  ghostFollowerStatus() { return this.call('ghostFollowerStatus', {}); }

  // -- writes: records this SDK signs ------------------------------------

  /** Posts an ALREADY-SIGNED transfer. This client has no method that signs on the node. */
  submitTransaction(record) { return this._postSigned('submitTransaction', record); }

  /**
   * Signs a transfer locally and submits it. The key never leaves this context.
   *
   * The nonce is read from the node at call time, which is the only place it can come from - and
   * is why a caller batching transfers must sequence them rather than firing them at once.
   *
   * `purpose` is not decoration on every ledger: CCOS refuses a transfer that is not marked
   * `financial`, and {@link Client#balances} publishes that rule per ledger.
   *
   * **It signs once.** The record is posted through {@link Client#submitTransactionOnce}, so
   * `attempts` above 1 re-posts the SAME bytes and never signs a second transfer. With the default
   * of one attempt, a failure whose outcome is unknown arrives as {@link OutcomeUnknown} carrying
   * the signed `record`: hand that to `submitTransactionOnce` rather than calling `send` again,
   * because `send` reads a fresh nonce and the first transfer may already hold the old one.
   *
   * **The first spend of an unnamed account can name it.** An account with no proved STR.domain
   * and at least 1,000 STR available may spend: the block that carries the transfer locks 1,000
   * STR and gives the account a name the chain generates (Nafnfestr), and an account holds one
   * proved name, so that name stands where a chosen one would. `send` asks {@link Client#domainOf}
   * first and refuses to sign that transfer unless `acceptDerivedName: true` is passed. To choose
   * the name instead, {@link Client#claimDomain} and {@link Client#proveDomain} first, and send
   * once `domainOf` answers it.
   *
   * **The check is advisory.** It rests on one node's reads at one moment: a node can answer them
   * wrongly, and a credit that lands between the read and the seal can bring the account to the
   * lock, so a send that passed the check can still lock 1,000 STR and name the account. Only a
   * name proved before the spend rules that out. Only a name (`isValidStrDomain`) from `domainOf`
   * skips the check; any other answer is refused.
   */
  async send(keys, {
    to, amountMinor, token = 'STR', purpose = 'transfer', timestampMs, payloadHashHex,
    attempts = 1, backoffMs = 1_000, acceptDerivedName = false,
  }) {
    if (!(await crypto.isValidAddress(to))) {
      throw new Error(`${to} is not a valid address: the checksum does not hold. Nothing was sent.`);
    }
    if (acceptDerivedName !== true) await this._refuseDerivedName(keys.address);
    const unsigned = {
      from: keys.address,
      to,
      // NOT `BigInt(amountMinor)`. `requireBig` in crypto.js refuses a number and says why;
      // coercing here reached past it. `BigInt(90071992547409931)` is 90071992547409936n — a
      // different amount, signed, with nothing said. See the note above `requireBig`.
      amountMinor,
      tokenType: token,
      purpose,
      nonce: await this.nextNonce(keys.address),
      timestampMs: timestampMs ?? Date.now(),
      publicKeyHex: keys.publicKeyHex,
      ...(payloadHashHex === undefined ? {} : { payloadHashHex }),
    };
    const signed = await crypto.signTransaction(
      unsigned, keys.privateKeyHex, await this.chainId(), await this.genesisHashHex(),
    );
    return this.submitTransactionOnce(signed, { attempts, backoffMs });
  }

  /**
   * Refuses, in words, a transfer the chain would answer by naming its sender. Returns otherwise.
   *
   * The chain's admission test, asked from outside: no proved name, and at least the 1,000 STR
   * lock available. A booking waiting for its proof also stops the naming, and no read answers
   * that by address, so such an account is refused here too and the message says what to do.
   * An unnamed account below the lock is left to the node, which refuses the spend itself.
   */
  async _refuseDerivedName(address) {
    const named = await this._beforeSigning('send', 'domainOf', () => this.domainOf(address));
    if (named !== null) {
      // Only a NAME switches the check off. Any other string is a node saying something this
      // client cannot read, and it is quoted rather than repeated.
      if (records.isValidStrDomain(named)) return;
      throw new RpcError(
        -1,
        `the node answered domainOf for ${address} with ${JSON.stringify(named)}, which is not a name, so `
        + 'this client cannot tell whether the chain would name the account on this spend. Nothing was '
        + 'signed. Pass { acceptDerivedName: true } to send anyway',
      );
    }
    const answer = await this._beforeSigning('send', 'balances', () => this.balances(address));
    const row = Array.isArray(answer?.ledgers) ? answer.ledgers.find((ledger) => ledger?.token === 'STR') : undefined;
    const text = row?.availableMinor;
    if (!/^\d+$/.test(typeof text === 'bigint' || typeof text === 'number' ? String(text) : (text ?? ''))) {
      throw new RpcError(
        -1,
        `${address} holds no proved STR.domain and the node did not say how much STR it has available, `
        + 'so this client cannot tell whether the chain would name it on this spend. Nothing was signed. '
        + 'Pass { acceptDerivedName: true } to send anyway',
      );
    }
    const available = BigInt(text);
    if (available < records.DOMAIN_LOCK_MINOR) return;
    throw new RpcError(
      -1,
      `${address} holds no proved STR.domain and has ${available} minor STR available. If this transfer `
      + 'is signed, the block that carries it names the account: it locks 1,000 STR '
      + `(${records.DOMAIN_LOCK_MINOR} minor units) and gives it a generated name nobody chose, and an `
      + 'account holds one proved name, so that name stands where a chosen one would. Nothing was signed. '
      + 'To choose the name, claimDomain and proveDomain first and send once domainOf answers it (a name '
      + 'booked and not yet proved also stops the spend until the proof settles). To send anyway and '
      + 'accept the generated name, pass { acceptDerivedName: true }',
    );
  }

  /**
   * One read a write makes BEFORE it signs, with its failure said as what it is.
   *
   * A timeout or a reset on that read used to escape as {@link OutcomeUnknown} - "may have reached
   * the node, do not sign it again" - with no record on it, about a write that was never signed.
   * Nothing was, so the caller may simply try again. The node's own words, when it sent any, are
   * quoted rather than repeated as this client's.
   */
  async _beforeSigning(verb, method, read) {
    try {
      return await read();
    } catch (error) {
      const said = error instanceof RpcError ? error.rpcMessage ?? error.message : String(error?.message ?? error);
      const failure = new RpcError(
        -1,
        `${verb} asks the node ${method} before it signs, and that read failed: ${JSON.stringify(said)}. `
        + `Nothing was signed, so ${verb} is safe to retry`,
      );
      failure.cause = error;
      failure.retrySafe = true;
      throw failure;
    }
  }

  /**
   * Posts ONE signed transfer until the node has it, and never causes a second payment.
   *
   * Idempotent by nonce, and that is the whole design: it only ever re-posts the identical record,
   * whose nonce the chain admits once, so no sequence of retries can move value twice. Between
   * attempts it asks where the record got to:
   *
   *  - not delivered ({@link NotDelivered}): re-posted, there is nothing to ask about;
   *  - outcome unknown: `transaction(id)` first. Queued, settled or final means it landed, and the
   *    answer is that status with `alreadyKnown: true` - nothing is re-posted. Dropped for good
   *    (`diverged`) is a refusal and is raised. Otherwise `nonce(from)`: if the nonce is already
   *    taken, {@link NonceConflict} is raised instead of a re-post; if it is free, the same record
   *    goes again.
   *
   * If any attempt's outcome was unknown, the final failure is {@link OutcomeUnknown} even when a
   * later attempt was plainly refused at the socket - the first may still have arrived.
   *
   * @returns the node's receipt for the post that it answered, or the `transaction` status with
   *   `alreadyKnown: true` when the record turned out to be there already.
   */
  async submitTransactionOnce(record, { attempts = 3, backoffMs = 1_000 } = {}) {
    if (!record || typeof record.id !== 'string' || typeof record.from !== 'string'
      || record.nonce === undefined || typeof record.signatureHex !== 'string') {
      throw new TypeError(
        'submitTransactionOnce takes a signed transfer: a record with id, from, nonce and '
        + 'signatureHex, as signTransaction returns. Nothing was sent',
      );
    }
    let unknown;
    let lastFailure;
    let wait = 0;
    const total = Math.max(1, Number(attempts));
    for (let attempt = 1; attempt <= total; attempt += 1) {
      if (attempt > 1) await sleep(Math.max(Number(backoffMs) * (attempt - 1), wait));
      wait = 0;
      if (unknown !== undefined) {
        const { landed, askedMs } = await this._landed(record);
        if (landed !== undefined) return landed;
        if (askedMs > MAX_RETRY_WAIT_MS) throw unknown.about(record);
        await sleep(askedMs);
      }
      try {
        return await this.submitTransaction(record);
      } catch (error) {
        if (error instanceof OutcomeUnknown) {
          unknown = error;
        } else if (!(error instanceof NotDelivered)) {
          // A refusal of a RE-post may only mean the first copy is now there. Ask before passing
          // the refusal on, or a transfer that landed is reported to the caller as refused.
          if (unknown !== undefined) {
            const { landed, known } = await this._landed(record);
            if (landed !== undefined) return landed;
            if (!known) throw unknown.about(record);
          }
          const asked = askedWaitMs(error);
          if (asked === undefined || asked > MAX_RETRY_WAIT_MS || attempt === total) {
            if (unknown !== undefined) throw unknown.about(record);
            throw error;
          }
          wait = asked;
        }
        lastFailure = error;
      }
    }
    if (unknown !== undefined) throw unknown.about(record);
    if (lastFailure instanceof NotDelivered) throw lastFailure.about(record);
    throw new Error(
      `submitTransactionOnce ended without an answer or a failure for transfer ${record.id}; this is a `
      + 'defect in the client, and the record may be re-posted',
    );
  }

  /**
   * `{ landed, known, askedMs }`: the status if it landed, whether that was answered at all, and how
   * long the node asked to be left alone. A failure to ask is not an answer; only
   * {@link NonceConflict} and a transfer dropped for good are thrown, because they are answers.
   */
  async _landed(record) {
    try {
      return { landed: await this._whereIs(record), known: true, askedMs: 0 };
    } catch (error) {
      if (error instanceof NonceConflict || error instanceof DroppedForGood) throw error;
      if (error instanceof RpcError) return { landed: undefined, known: false, askedMs: error.retryAfterMs ?? 0 };
      throw error;
    }
  }

  /**
   * Where a signed transfer stands, for a retry: the status if it landed, `undefined` if its nonce
   * is still free, and a refusal if it was dropped for good or its nonce is taken. An answer of the
   * wrong shape is an {@link RpcError} saying so, never a `TypeError` or a `SyntaxError` from reading it.
   */
  async _whereIs(record) {
    const status = await this.transaction(record.id);
    const phase = status?.phase;
    if (LANDED.has(phase)) return { ...status, alreadyKnown: true };
    if (phase === 'diverged') throw new DroppedForGood(record, status);
    const observed = await this.nonce(record.from);
    const settled = countIn(observed, 'settled');
    const next = countIn(observed, 'next');
    if (settled === undefined || next === undefined) {
      throw new RpcError(
        -1,
        `the node answered nonce for ${record.from} with something that is not a nonce: `
        + `${String(JSON.stringify(observed)).slice(0, 200)}`,
        observed,
      );
    }
    const at = BigInt(record.nonce);
    if (settled > at) throw new NonceConflict(record, observed, 'settled');
    if (next > at) throw new NonceConflict(record, observed, 'queued');
    return undefined;
  }

  /**
   * Posts a signed record once, and a failure that is not a refusal carries the record.
   *
   * Six signing verbs posted through a bare `call`, so an {@link OutcomeUnknown} about a claim, a
   * proof, a rotation or a delegation carried no record: the caller had signed it here and could not
   * post the same bytes again. Every relay of a signed record comes through here.
   */
  async _postSigned(method, record) {
    try {
      return await this.call(method, { record });
    } catch (error) {
      if (error instanceof OutcomeUnknown || error instanceof NotDelivered) throw error.about(record);
      throw error;
    }
  }

  /** Posts an already-signed STR.domain claim. */
  allocateDomain(record) { return this._postSigned('allocateDomain', record); }

  /**
   * Signs a claim locally and submits it. Reserves the name; locks nothing.
   *
   * An allocated address may **receive** and no more. {@link Client#proveDomain} is what admits a
   * transaction, and the two are separate steps on the chain rather than one here.
   *
   * Claim BEFORE the account's first spend. An unnamed account holding 1,000 STR that spends is
   * named by the chain instead, with a name nobody chose; {@link Client#send} says so and refuses.
   *
   * Refused before signing, in words: a second name for an address that holds a proved one, and a
   * name another address holds. The chain drops both at the seal without a word.
   */
  async claimDomain(keys, domain, { allocatedAtMs } = {}) {
    const name = records.normalizeStrDomain(domain);
    await this._refuseNameItCannotHave(keys.address, name, 'claimDomain');
    return this.allocateDomain(await records.signDomainClaim(name, keys, { allocatedAtMs }));
  }

  /**
   * Refuses, in words, a claim or proof the chain would drop at the seal without a word.
   *
   * An address holds ONE proved name, and a node answered a second claim or proof `accepted`,
   * queued it, and dropped it when its turn came - with no refusal in any journal - so a caller
   * polled for a name that could never arrive. `refuseSecondName` in `src/cli/wallet.ts` closes the
   * same hole for the command-line wallet in the same words. A name another address holds is the
   * same silent drop.
   */
  async _refuseNameItCannotHave(address, name, verb) {
    const proved = await this._beforeSigning(verb, 'domainOf', () => this.domainOf(address));
    if (proved !== null && !records.isValidStrDomain(proved)) {
      throw new RpcError(
        -1,
        `the node answered domainOf for ${address} with ${JSON.stringify(proved)}, which is not a name, so `
        + `this client cannot tell whether ${name} would be a second one. Nothing was signed.`,
      );
    }
    if (proved !== null && sameName(proved, name) === false) {
      throw new RpcError(
        -1,
        `${address} already holds ${proved}, proved. An address holds one proved name, and the chain drops `
        + `a second booking from it without a word, so ${name} cannot be booked or proved beside it. `
        + `Nothing was signed. To move to another name, sell ${proved} or burn it first.`,
      );
    }
    const holder = await this._beforeSigning(verb, 'domainHolder', () => this.domainHolder(name));
    if (holder !== null && holder !== address) {
      const who = await crypto.isValidAddress(holder) ? holder : JSON.stringify(holder);
      throw new RpcError(
        -1,
        `${name} is held by ${who}, so a claim or proof of it from ${address} is dropped by the chain `
        + 'without a word. Nothing was signed. findDomain says when a name is free to claim.',
      );
    }
  }

  /** Posts an already-signed STR.domain proof. Takes a proof, never a key. */
  submitRegistration(record) { return this._postSigned('submitRegistration', record); }

  /**
   * Signs a proof locally and submits it. **This locks 1,000 STR** - 5,000 for a business name.
   *
   * The lock is not a fee and the distinction matters to whoever reads their balance afterwards:
   * it stays theirs, frozen, and comes back through Helgrind if the name is ever burned. A balance
   * that drops by a thousand with no explanation is read as money taken.
   *
   * Refused before signing, in words, as {@link Client#claimDomain} refuses: a second name for an
   * address that holds a proved one, and a name another address holds.
   */
  async proveDomain(keys, domain, { domainClass = 'personal', provedAtMs } = {}) {
    const name = records.normalizeStrDomain(domain);
    await this._refuseNameItCannotHave(keys.address, name, 'proveDomain');
    return this.submitRegistration(
      await records.signDomainProof(name, keys, { domainClass, provedAtMs }),
    );
  }

  /** Posts an already-signed rotation, which both keys must have signed over identical bytes. */
  submitKeyRotation(record) { return this._postSigned('submitKeyRotation', record); }

  /**
   * Signs both hands of a rotation and submits it. **The old address is then retired.**
   *
   * Permanently and chain-wide. `newKeys` must derive a VIRGIN address - no balance on any ledger,
   * no nonce, no allocation, no proved domain - because a rotation is not a merge. Both the
   * rotation index and the nonce are read from the node when not given, because both must match
   * the chain's own count exactly and neither is guessable from the key.
   */
  async rotateKey(oldKeys, newKeys, { rotationIndex, nonce } = {}) {
    const index = rotationIndex ?? Number((await this.accountAuthority(oldKeys.address)).rotationIndex);
    const at = nonce ?? await this.nextNonce(oldKeys.address);
    const terms = records.keyRotationTerms(oldKeys.address, newKeys.address, index, at);
    const record = await records.signKeyRotation(terms, await this.chainBinding(), oldKeys, newKeys);
    return this.submitKeyRotation(record);
  }

  /** Posts an already-signed delegation: a grant, a revocation or a spend. */
  submitGefjon(record) { return this._postSigned('submitGefjon', record); }

  /**
   * Opens a bounded spending authority on ONE ledger, signed by the master.
   *
   * `expiresAtHeight` is absolute rather than a duration, so an authority cannot be extended by
   * silence: there is no renewal, no rolling expiry and no default.
   */
  async grantDelegation(masterKeys, { delegate, token = 'STR', capMinor, windowBlocks, expiresAtHeight, nonce }) {
    // Checked before anything is asked: `Number(windowBlocks)` let 1.5 into the signed bytes, and a
    // fractional nonce reached the network before it was refused.
    if (typeof windowBlocks !== 'number' || !Number.isSafeInteger(windowBlocks) || windowBlocks < 1) {
      throw new Error(`windowBlocks is a whole positive number of blocks, not ${String(windowBlocks)}. Nothing was signed`);
    }
    records.chainCount(capMinor, 'capMinor');
    records.chainCount(expiresAtHeight, 'expiresAtHeight');
    if (nonce !== undefined) records.chainCount(nonce, 'nonce');
    const record = {
      kind: 'gefjon-grant',
      master: masterKeys.address,
      delegate,
      token,
      capMinor,
      windowBlocks,
      expiresAtHeight,
      nonce: nonce ?? await this.nextNonce(masterKeys.address),
    };
    return this.submitGefjon(
      await records.signGefjonRecord(record, await this.chainBinding(), masterKeys),
    );
  }

  /** Closes an authority the master opened. Immediate, and it does not reach what was spent. */
  async revokeDelegation(masterKeys, { delegate, token = 'STR', nonce }) {
    if (nonce !== undefined) records.chainCount(nonce, 'nonce');
    const record = {
      kind: 'gefjon-revoke',
      master: masterKeys.address,
      delegate,
      token,
      nonce: nonce ?? await this.nextNonce(masterKeys.address),
    };
    return this.submitGefjon(
      await records.signGefjonRecord(record, await this.chainBinding(), masterKeys),
    );
  }

  /**
   * Exercises an authority. Signed by the DELEGATE, and the nonce is the delegate's.
   *
   * Fifty delegated signers under one master therefore do not serialise against each other, which
   * is the case this record exists for.
   */
  async delegatedSpend(delegateKeys, { master, to, amountMinor, token = 'STR', nonce }) {
    records.chainCount(amountMinor, 'amountMinor');
    if (nonce !== undefined) records.chainCount(nonce, 'nonce');
    const record = {
      kind: 'gefjon-spend',
      master,
      delegate: delegateKeys.address,
      to,
      token,
      amountMinor,
      nonce: nonce ?? await this.nextNonce(delegateKeys.address),
    };
    return this.submitGefjon(
      await records.signGefjonRecord(record, await this.chainBinding(), delegateKeys),
    );
  }

  // -- writes: contracts -------------------------------------------------

  /**
   * Queues a deployment and returns the address it will have. Nothing executes here.
   *
   * **Pass an `authorization`.** A ledger in its default mode (`signed`, the mode a node runs)
   * refuses an unsigned deploy at the door, `-32001`, and sends no bytecode back. A deploy
   * authorization signs over COMPILED BYTECODE and there is no AresLang compiler here, so the bytes
   * come from the caller: a vector in `spec/conformance-vectors.json`, or
   * `strblk wallet deploy <file> --dry-run --json`, which compiles locally and carries
   * `bytecodeHex`. {@link Client#authorizedDeploy} signs them and calls this. See `sdk/README.md` 3.5.
   */
  deployContract({ name, source, deployer, salt, authorization }) {
    const params = { source: { name, source }, deployer };
    if (salt !== undefined) params.salt = salt;
    if (authorization !== undefined) params.authorization = authorization;
    return this.call('deployContract', params);
  }

  /**
   * Queues a call for the next block. Returns a RECEIPT, not a result.
   *
   * Use {@link Client#simulateCall} for a result. A caller that read the receipt as an answer
   * would be reading the queue slot, not the state change.
   */
  callContract({ address, functionName, caller, args = [], authorization }) {
    const params = { address, functionName, caller, args: records.aresArgsToWire(args) };
    if (authorization !== undefined) params.authorization = authorization;
    return this.call('callContract', params);
  }

  /**
   * Signs a deploy authorization locally, over bytecode the CALLER supplies, and queues the deploy.
   *
   * `bytecodeHex` must be what this chain's compiler makes of `source`, and `source` must be the
   * same text: the node compiles it again and checks the signature against ITS bytes, so a
   * different compiler or a different text is refused rather than deployed somewhere unexpected.
   * The nonce is {@link Client#contractNonce}, not {@link Client#nonce}. The key never leaves.
   */
  async authorizedDeploy(keys, { name, source, bytecodeHex, salt = '', nonce }) {
    if (!/^([0-9a-f]{2})+$/.test(bytecodeHex ?? '')) {
      throw new TypeError(
        'authorizedDeploy takes bytecodeHex, the compiled container in lowercase hex - from a '
        + 'published vector or `strblk wallet deploy <file> --dry-run --json`. Nothing was signed or sent',
      );
    }
    // CRLF made LF, exactly as `strblk wallet deploy --dry-run` does before it compiles, so the
    // node is sent the text whose bytes were signed whichever system saved the file.
    const text = String(source).split('\r\n').join('\n');
    const at = nonce ?? await this.contractNonce(keys.address);
    const authorization = await records.signDeployAuthorization(keys, {
      name, bytecodeHex, salt, nonce: at, chain: await this.chainBinding(),
    });
    return this.deployContract({ name, source: text, deployer: keys.address, salt, authorization });
  }

  /**
   * Signs a call authorization locally and queues the call. The key never leaves.
   *
   * The nonce comes from {@link Client#contractNonce} and not from {@link Client#nonce}: they are
   * two different counters, and using the wrong one produces a refusal reading *nonce 0 is not the
   * expected 0* - which is why nobody reads it as a type error.
   */
  async authorizedCall(keys, { address, functionName, args = [], nonce }) {
    const at = nonce ?? await this.contractNonce(keys.address);
    const authorization = await records.signCallAuthorization(keys, {
      contractAddress: address, functionName, args, nonce: at, chain: await this.chainBinding(),
    });
    return this.callContract({ address, functionName, caller: keys.address, args, authorization });
  }

  // -- writes: records posted as they are handed over ---------------------
  //
  // Each takes an ALREADY-SIGNED record and posts it, and each is here rather than left out for a
  // reason worth stating: without them a caller holding a record signed by something else - the
  // CLI, a hardware signer, another service - had no way to hand it to a node except by writing
  // the transport again.
  //
  // Six of them now have a signer in `records` (`signRecordKind`, `signWnftTransfer*`), pinned to
  // vectors the chain produced: a burn, a relinquish, a lapse burn, a domain sale, a wrap and a
  // validator bond. The other eight - a wNFT record, a governance record, a bridge mint, a bridge
  // veto, an attestor suspension, a ZK13 attestation, an Oort record and an Occultation record -
  // have no vector, and a signer written from the prose rather than from a vector is the exact
  // failure the conformance vectors exist to prevent. They are named in `sdk/README.md` as
  // unsigned-here, with what each needs.

  submitWnft(record) { return this.call('submitWnft', { record }); }
  submitGovernance(record) { return this.call('submitGovernance', { record }); }
  submitCollateral(record) { return this.call('submitCollateral', { record }); }

  /**
   * Holds a pending $TR mint that one declared attestor says is fraudulent.
   *
   * Unlike every other submit here, this one is ANNOUNCED to the network when the node has a
   * runtime, and the node checks it against committed state before accepting — so a refusal
   * arrives on this call rather than a block later. The challenge window is 600 blocks and a
   * veto waiting for one node's slot may arrive after the mint has credited.
   */
  submitCollateralVeto(record) { return this.call('submitCollateralVeto', { record }); }

  /**
   * Fetters a bridge attestor whose key a quorum believes is compromised.
   *
   * Needs a quorum of distinct declared attestors, counted against the DECLARED set, so a
   * suspension can only ever make minting harder. Announced, for the veto's reason.
   */
  submitAttestorSuspension(record) { return this.call('submitAttestorSuspension', { record }); }
  submitDomainBurn(record) { return this.call('submitDomainBurn', { record }); }
  submitDomainRelinquish(record) { return this.call('submitDomainRelinquish', { record }); }

  /**
   * Destroys a relinquished name after its 30 days.
   *
   * The refund goes to the FORMER HOLDER, never to the executor - so this is not a way to collect
   * a thousand STR by watching the clock.
   */
  submitDomainLapseBurn(record) { return this.call('submitDomainLapseBurn', { record }); }

  /** A domain sale, signed by BOTH parties over identical bytes. */
  submitWnftTransfer(record) { return this.call('submitWnftTransfer', { record }); }

  submitWrapRecord(record) { return this.call('submitWrapRecord', { record }); }
  submitOortRecord(record) { return this.call('submitOortRecord', { record }); }

  /**
   * A validator bond record - a bond posted, its unbonding begun, or its withdrawal taken.
   *
   * A Fenrir record is signed by the key that SEALS BLOCKS. That key lives in a producer's
   * keystore, not in a wallet, and a bond signed by any other key is refused at this door.
   * `records.signRecordKind` signs one with the key it is handed, and refuses a key whose
   * address is not the validator the record names.
   *
   * Queued on the node you hand it to and NOT gossiped from this verb, so it waits for THAT
   * node's own slot - up to one full rotation of the validator roll. {@link
   * Client#submissionReach} says so for every kind; a successful call here is not a sealed bond.
   */
  submitFenrir(record) { return this.call('submitFenrir', { record }); }

  /** An already ring-signed ZK13 attestation. The node checks it whole before announcing it. */
  submitZk13Attestation(record) { return this.call('submitZk13Attestation', { record }); }

  /** A signed Occultation record. The chain holds no plaintext: only the commitment. */
  submitOccultationRecord(record) { return this.call('submitOccultationRecord', { record }); }
}
