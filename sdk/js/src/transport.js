// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * What a failure on the wire means, and which endpoints a client may talk to at all.
 *
 * Split out of `client.js` because the two questions are the transport's and not any verb's:
 * whether a request that failed ever LEFT this process - which decides whether a retry may sign
 * again - and whether an endpoint is one a node should be reached at. Every class here is
 * re-exported from `client.js`, so `import { RpcError } from './client.js'` keeps working and an
 * `instanceof` check sees the same class whichever path imported it.
 */

/**
 * The verbs that change something on the node when they arrive, beyond the `submit…` family.
 *
 * Used for one decision only: whether an {@link OutcomeUnknown} is safe to repeat. A read asked
 * twice costs a second answer; a write delivered twice may be a second payment, and the way to
 * repeat one safely is to re-post the SAME signed record, never to sign it again.
 */
const OTHER_WRITES = new Set([
  'allocateDomain', 'deployContract', 'callContract',
  'spaceAnnounce', 'spacePublish', 'spaceDeliverEnvelope', 'courierDeposit', 'courierAck',
  'talkRoomPost', 'talkRoomHide', 'talkBoardPost',
]);

/** Whether a verb changes something on the node. Every `submit…` verb does. */
export function isStateWrite(method) {
  return method.startsWith('submit') || OTHER_WRITES.has(method);
}

/**
 * The reads the node prices as writes whatever their params: `cost: 'write'` in
 * `src/network/iris.ts`, so each is charged against the caller's write limit. They change no chain
 * state, which is why they are not in {@link OTHER_WRITES}; they were called safe to repeat until
 * 2026-12-01, and a retry loop built on `retrySafe` spent the caller's limit on them.
 */
const PRICED_AS_WRITES = new Set([
  'spaceFetch', 'spaceManifest', 'spaceChunk', 'spaceEnvelope', 'courierFetch', 'talkBoardRead',
]);

/**
 * What asking again costs when a read makes the node spend more than an answer, or undefined when
 * asking again is free. Read with {@link isStateWrite}, which knows only the name.
 *
 * Two forms depend on the PARAMS, both priced as writes by the node (`src/network/iris.ts`):
 * `spaceHolders { whoHolds: true }` makes the node ask its peers over the wire, and
 * `spaceManifest { prove }` makes it sign a proof out of its own small budget. A `prove` of null is
 * absent, as the node reads it. The six verbs of {@link PRICED_AS_WRITES} are priced as writes
 * whatever their params. `sourceless.transport.retry_cost_of` is the same rule.
 */
export function retryCostOf(method, params) {
  if (method === 'spaceHolders' && params?.whoHolds === true) {
    return 'It asked with whoHolds, so it may have asked this node\'s peers: asking again spends '
      + 'another write from this caller\'s limit and may ask them again';
  }
  if (method === 'spaceManifest' && params?.prove !== undefined && params?.prove !== null) {
    return 'It asked for a proof, so it may have spent one of this node\'s signed proofs: asking again '
      + 'spends another write from this caller\'s limit and another proof from the node\'s budget';
  }
  if (PRICED_AS_WRITES.has(method)) {
    return `The node prices ${method} as a write, so asking again spends another write from this caller's limit`;
  }
  return undefined;
}

/**
 * A refusal from the node, carrying the code and message it actually sent.
 *
 * Never paraphrased. The chain's words about its own rules are better than any this file could
 * invent, and a client that rewrote them would send a caller looking for a rule that does not
 * exist under that name.
 */
export class RpcError extends Error {
  /**
   * `httpStatus` is the status the answer came with, when there was an HTTP answer at all.
   * `retryAfterMs` is how long the answerer asked to be left alone, when it said: from the
   * refusal's own `retryAfterMs`, else from a `Retry-After` header. Both are undefined otherwise.
   */
  constructor(code, message, data, { httpStatus, retryAfterMs } = {}) {
    super(`${message} (code ${code})`);
    this.name = 'RpcError';
    this.code = code;
    this.rpcMessage = message;
    this.data = data;
    this.httpStatus = httpStatus;
    this.retryAfterMs = retryAfterMs;
  }
}

/** `Retry-After` as an IMF-fixdate (RFC 9110 5.6.7), the one date form a server may send. */
const IMF_FIXDATE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), [0-9]{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2} GMT$/;

/**
 * The wait an answer asked for, in milliseconds, or undefined when it asked for none.
 *
 * A refusal's own `retryAfterMs` first, because it is exact and a header is rounded up to whole
 * seconds; then `Retry-After` as whole seconds or as an IMF-fixdate in GMT. Nothing else is read:
 * `Date.parse` takes forms a server may not send and reads some of them in local time, and a wait
 * guessed from one is a wait nobody asked for. `sourceless.transport.retry_after_of` is the same rule.
 */
export function retryAfterOf(fields, headers, nowMs = Date.now()) {
  const said = fields?.retryAfterMs ?? fields?.data?.retryAfterMs;
  if (typeof said === 'number' && Number.isFinite(said) && said >= 0) return said;
  const header = typeof headers?.get === 'function' ? headers.get('retry-after') : undefined;
  if (typeof header !== 'string') return undefined;
  const value = header.trim();
  if (/^[0-9]+$/.test(value)) return Number(value) * 1000;
  if (!IMF_FIXDATE.test(value)) return undefined;
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - nowMs);
}

/**
 * The HTTP statuses a server answers INSTEAD of taking a call, never one that can follow a taken
 * call. The wallet's own list (`FATE_REFUSED_STATUS`, `src/wallet/gna-fate.ts`), held to it by
 * `test/http-refusals.test.mjs`. A refusal that is not a JSON-RPC envelope is read as "not taken"
 * only on one of these: a 502 or a 500 can come from a proxy after the node took the write.
 */
export const REFUSED_STATUS = Object.freeze(new Set([400, 401, 403, 404, 405, 411, 413, 414, 415, 429, 431]));

/**
 * The JSON-RPC codes a node answers a call it did NOT take with: Iris's own refusals, less
 * `-32603`, which is an internal error and can follow a call that was taken. The wallet's list
 * (`FATE_REFUSED_CODE`, `src/wallet/gna-fate.ts`), held to it by `test/http-refusals.test.mjs`.
 */
export const REFUSED_CODE = Object.freeze(new Set([-32700, -32600, -32601, -32602, -32000, -32001, -32002]));

/**
 * The node does not answer that verb, and here is what it does answer.
 *
 * A distinct class because the remedy is distinct: every other refusal is about the call, and this
 * one is about the pair. `available` is the node's own published list, straight out of the error
 * data, so the answer is the node's rather than this file's guess about which release it is.
 */
export class MethodNotFound extends RpcError {
  constructor(method, message, data, http = {}) {
    super(-32601, message, data, http);
    this.name = 'MethodNotFound';
    this.method = method;
    this.available = Array.isArray(data?.methods) ? data.methods.map(String) : [];
  }
}

/**
 * The request never left this process, so nothing reached the node. Retrying is safe.
 *
 * Raised only when that is PROVABLE from the failure: a connection refused, a name that does not
 * resolve, a host that cannot be routed to, a certificate refused before a byte of the request was
 * written. Anything that could have happened after the request was written is
 * {@link OutcomeUnknown} instead, because "Nothing was sent" said after delivery is how a retry
 * pays twice.
 */
export class NotDelivered extends RpcError {
  constructor(endpoint, method, reason, { record, httpStatus } = {}) {
    super(-1, `could not reach ${endpoint}: ${reason}. Nothing was sent, so ${method} is safe to retry`, undefined, { httpStatus });
    this.name = 'NotDelivered';
    this.endpoint = endpoint;
    this.method = method;
    this.reason = reason;
    this.delivered = false;
    this.retrySafe = true;
    if (record !== undefined) this.record = record;
  }

  /** The same failure, now carrying the record it was about. A new error; this one is unchanged. */
  about(record) {
    return new NotDelivered(this.endpoint, this.method, this.reason, { record, httpStatus: this.httpStatus });
  }
}

/**
 * What to do about a write whose outcome is unknown, by the verb that carried it.
 *
 * One sentence for every write used to tell the caller to re-post with `submitTransactionOnce`,
 * which takes transfers only - wrong advice for a domain claim, a proof, a rotation or a
 * delegation, each of which has its own relay and its own read that says whether it landed.
 * `sourceless.transport._WRITE_ADVICE` is the same table in Python's names.
 */
const WRITE_ADVICE = Object.freeze({
  submitTransaction: 'Do not sign it again: ask transaction(txId) or nonce(address) where it got to, or re-post '
    + 'the SAME signed record with submitTransactionOnce, which cannot pay twice',
  allocateDomain: 'Do not sign it again: ask domainHolder(name) whether the claim landed, or re-post the SAME '
    + 'signed record (on this error as record) with allocateDomain',
  submitRegistration: 'Do not sign it again: ask domainOf(address) whether the proof landed, or re-post the SAME '
    + 'signed record (on this error as record) with submitRegistration; the lock is taken once per name',
  submitKeyRotation: 'Do not sign it again: ask accountAuthority(old address) whether the rotation applied, or '
    + 're-post the SAME signed record (on this error as record) with submitKeyRotation; its nonce is admitted once',
  submitGefjon: 'Do not sign it again: ask delegations(master, delegate) or nonce(signer) where it got to, or '
    + 're-post the SAME signed record (on this error as record) with submitGefjon; its nonce is admitted once',
});

/** Every other write: the record is the caller's, and only identical bytes may go again. */
const ANY_WRITE_ADVICE = 'Do not sign it again: ask the node whether it landed before sending anything new, '
  + 'and repeat it only by re-posting the SAME signed record';

/**
 * The request may have reached the node, and no answer came back that says what it did.
 *
 * A timeout, a connection reset, an answer cut off after its headers, a proxy's error page. For a
 * read that is only an inconvenience and `retrySafe` is true. For a write it is the case that pays
 * twice: the node may hold the transfer already, its nonce has moved, and a fresh `send` would sign
 * a second transfer at the next nonce. Do not sign again. Ask {@link Client#transaction} or
 * {@link Client#nonce} where it got to, or hand the SAME record to
 * {@link Client#submitTransactionOnce}, which does both and re-posts only identical bytes.
 *
 * When the failure came from a verb that signs - `send`, `submitTransactionOnce`, `claimDomain`,
 * `proveDomain`, `rotateKey`, `grantDelegation`, `revokeDelegation`, `delegatedSpend` - `record` is
 * the signed record, and `txId`, `from` and `nonce` are copied off it where it has them. The advice
 * in the message is the verb's own.
 *
 * A read the node prices as a write for its params (see {@link retryCostOf}) is not `retrySafe`
 * either, and the message says what asking again costs. `retryCost` is that cost, already derived,
 * or undefined when asking again is free; without it the constructor derives it from the call's
 * `params`. Only the cost is kept: the params themselves are not, because they can hold a signed
 * reader request and a proof nonce, and an error is the thing that gets logged.
 */
export class OutcomeUnknown extends RpcError {
  constructor(endpoint, method, what, { record, httpStatus, retryCost, params } = {}) {
    const write = isStateWrite(method);
    const cost = write ? undefined : (retryCost ?? retryCostOf(method, params));
    super(
      -1,
      `${what}. ${method} may have reached ${endpoint} and its outcome is unknown. `
      + (write ? (WRITE_ADVICE[method] ?? ANY_WRITE_ADVICE) : cost ?? 'It is a read, so asking again is safe'),
      undefined,
      { httpStatus },
    );
    this.name = 'OutcomeUnknown';
    this.endpoint = endpoint;
    this.method = method;
    this.what = what;
    this.delivered = null;
    this.retryCost = cost;
    this.retrySafe = !write && cost === undefined;
    if (record !== undefined) {
      this.record = record;
      this.txId = record.id;
      this.from = record.from;
      // Undefined when the record carries no nonce (a domain claim), not the string "undefined".
      this.nonce = record.nonce === undefined || record.nonce === null ? undefined : String(record.nonce);
    }
  }

  /** The same failure, now carrying the record it was about. A new error; this one is unchanged. */
  about(record) {
    return new OutcomeUnknown(this.endpoint, this.method, this.what, { record, httpStatus: this.httpStatus, retryCost: this.retryCost });
  }
}

/**
 * A transfer's nonce is already taken on the node, by this transfer out of sight or by another.
 *
 * Raised by {@link Client#submitTransactionOnce} INSTEAD of re-posting. `where` is `settled` (the
 * account's settled nonce is past it) or `queued` (something is in flight at it). Either way the
 * chain would refuse the re-post; what the caller must not do is read this as a failed payment and
 * sign a new one, because the first may be the thing that holds the nonce.
 */
export class NonceConflict extends RpcError {
  constructor(record, observed, where) {
    super(
      -1,
      `nonce ${record.nonce} of ${record.from} is already ${where} on this node `
      + `(settled ${observed.settled}, next ${observed.next}), and transfer ${record.id} is not `
      + 'in the recent blocks or the queue it searched. It may have settled earlier than that '
      + 'search reaches, or another record used the nonce. Nothing was re-posted; check the '
      + 'account history before signing anything new',
      observed,
    );
    this.name = 'NonceConflict';
    this.record = record;
    this.txId = record.id;
    this.nonce = String(record.nonce);
    this.where = where;
  }
}

/** Transport failure codes that prove the request was never written. */
const NOT_SENT_CODES = new Set([
  'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME', 'EAI_FAIL', 'EHOSTUNREACH',
  'ENETUNREACH', 'EADDRNOTAVAIL', 'ERR_INVALID_URL', 'UND_ERR_CONNECT_TIMEOUT',
]);

function failureCodes(error) {
  const cause = error?.cause ?? error;
  const nested = Array.isArray(cause?.errors) ? cause.errors : [];
  return [cause?.code, ...nested.map((inner) => inner?.code)].filter((code) => typeof code === 'string');
}

/**
 * True only when the failure proves nothing was written. A certificate refusal counts: TLS refuses
 * before the first byte of the HTTP request. A failure with no code at all - which is all a
 * browser ever gives - does not, because "Failed to fetch" is also what a dropped answer reads as.
 */
function provablyNotSent(error) {
  const codes = failureCodes(error);
  return codes.length > 0 && codes.every((code) => NOT_SENT_CODES.has(code) || /CERT/.test(code));
}

function reasonOf(error) {
  const detail = error?.cause?.code ?? error?.cause?.message;
  const message = String(error?.message ?? error);
  return detail ? `${message} (${detail})` : message;
}

/**
 * One transport failure, sorted into the two classes that decide whether a retry may sign again.
 *
 * `answering` is true once response headers arrived: the node certainly had the request then.
 * `params` are the call's, for {@link retryCostOf}.
 */
export function transportFailure(endpoint, method, error, { timedOut, timeoutMs, answering, params }) {
  if (!answering && !timedOut && provablyNotSent(error)) {
    return new NotDelivered(endpoint, method, reasonOf(error));
  }
  let what;
  if (timedOut) what = `no answer from ${endpoint} within ${timeoutMs} ms`;
  else if (answering) what = `${endpoint} began to answer and the answer was cut off: ${reasonOf(error)}`;
  else what = `the connection to ${endpoint} failed: ${reasonOf(error)}`;
  return new OutcomeUnknown(endpoint, method, what, { params });
}

/**
 * Whether an envelope refusal means the call was NOT taken, which is the wallet's rule
 * (`fateOfAnswer`, `src/wallet/gna-fate.ts`) applied to a state write: one of
 * {@link REFUSED_STATUS}, or a 200 carrying one of {@link REFUSED_CODE}. Anything else about a
 * write - `-32603`, a missing code, an envelope on a 5xx, which a proxy or a failing node can
 * send after the write landed - is an unknown outcome, because reading it as a refusal is how a
 * retry signs twice. A read is never at stake, so its envelope stays an `RpcError` with the
 * node's code whatever the status.
 */
function envelopeRefused(method, code, httpStatus) {
  if (!isStateWrite(method)) return true;
  if (httpStatus !== undefined && REFUSED_STATUS.has(httpStatus)) return true;
  return httpStatus === 200 && REFUSED_CODE.has(code);
}

/** Whether an `error` field says "no error": absent, null, false, 0 or the empty string. */
function saysNoError(value) {
  return value === undefined || value === null || value === false || value === 0 || value === '';
}

/**
 * An envelope's `code`: an integer as a number or a decimal string; 0 when absent or null, which is
 * what a code-less envelope has always read as; -1 for anything else, never `NaN`.
 */
function envelopeCode(code) {
  if (code === undefined || code === null) return 0;
  if (typeof code === 'number' && Number.isSafeInteger(code)) return code;
  if (typeof code === 'string' && /^-?[0-9]+$/.test(code.trim())) return Number(code.trim());
  return -1;
}

/**
 * A parsed JSON-RPC answer, read as the result it carries or the refusal it is.
 *
 * Before 2026-11-28 only the first of these shapes was read right:
 *
 *  - **an envelope refusal**, `error: { code?, message?, data? }` with a code or a message: an
 *    {@link RpcError} carrying the node's own code and words, the HTTP status and any wait asked
 *    for. For a state write only when the wallet would call it refused (see `envelopeRefused`);
 *    otherwise {@link OutcomeUnknown};
 *  - **any other refusal**, `error: "…"` above all, which is how the wallet proxy and a gateway in
 *    front of a node answer, and also `error: {}`, a list or a number. Read by the HTTP status,
 *    because the status is the only thing that says whether the call was taken:
 *      - one of {@link REFUSED_STATUS} (400, 401, 403, 404, 405, 411, 413, 414, 415, 429, 431): not taken, an
 *        `RpcError(-1, <the sentence>)` with the status and the `Retry-After` kept;
 *      - a 502 with `delivered: "never"` beside it (the wallet's own answer for a node it never
 *        reached), and on no other status: {@link NotDelivered};
 *      - any other status: {@link OutcomeUnknown}. The wallet's 502 "Whether it arrived is not
 *        known" is a write that may have landed, and reading it as a refusal is how a retry pays
 *        twice;
 *  - **neither a result nor an error on a status that is not 2xx**, such as a 500 answering `{}`:
 *    {@link OutcomeUnknown}. It resolved as `undefined`, a success with no value.
 *
 * `error: 0`, `false`, `""` and `null` mean no error. `sourceless.transport.answer_of` is the same
 * function in Python, and both test files hold the two to the same cases.
 *
 * `http` is `{ status, ok, headers }`, or undefined for a transport that gave no status. `params`
 * are the call's, for {@link retryCostOf}.
 */
export function answerOf(endpoint, method, answer, http, params) {
  const httpStatus = http?.status;
  const refusal = answer !== null && typeof answer === 'object' && !Array.isArray(answer) ? answer.error : undefined;
  if (!saysNoError(refusal)) {
    const envelope = typeof refusal === 'object' && !Array.isArray(refusal) && ('code' in refusal || 'message' in refusal);
    if (envelope) {
      const code = envelopeCode(refusal.code);
      const message = refusal.message === undefined || refusal.message === null ? 'refused' : String(refusal.message);
      if (!envelopeRefused(method, code, httpStatus)) {
        throw new OutcomeUnknown(
          endpoint,
          method,
          `${endpoint} answered HTTP ${httpStatus ?? '(no status)'} with code ${code}: ${message}`,
          { httpStatus, params },
        );
      }
      const extra = { httpStatus, retryAfterMs: retryAfterOf(refusal, http?.headers) };
      if (code === -32601) throw new MethodNotFound(method, message, refusal.data, extra);
      throw new RpcError(code, message, refusal.data, extra);
    }
    const text = typeof refusal === 'string' ? refusal : JSON.stringify(refusal);
    if (httpStatus !== undefined && REFUSED_STATUS.has(httpStatus)) {
      throw new RpcError(-1, text, answer, { httpStatus, retryAfterMs: retryAfterOf(answer, http?.headers) });
    }
    if (httpStatus === 502 && answer.delivered === 'never') throw new NotDelivered(endpoint, method, text, { httpStatus });
    throw new OutcomeUnknown(
      endpoint,
      method,
      `${endpoint} answered HTTP ${httpStatus ?? '(no status)'}: ${text}`,
      { httpStatus, params },
    );
  }
  const carriesResult = answer !== null && typeof answer === 'object' && 'result' in answer;
  if (http !== undefined && http.ok === false && !carriesResult) {
    throw new OutcomeUnknown(
      endpoint,
      method,
      `${endpoint} answered HTTP ${httpStatus} with neither a result nor an error`,
      { httpStatus, params },
    );
  }
  return answer?.result;
}

/**
 * A GET route that was refused, as an {@link RpcError} that keeps what the answerer said.
 *
 * It used to drop the body, so `/ready`'s 503 read "refused with HTTP 503" and the reason the node
 * gave for not being ready was lost. The sentence it sent (an `error` or a `reason`, else the first
 * 200 characters of the body) is now in the message, and the parsed body is the error's `data`.
 */
export async function getRefusal(path, response) {
  let raw = '';
  try {
    raw = await response.text();
  } catch {
    raw = '';
  }
  return refusalOfGet(path, response.status, raw, response.headers);
}

/** {@link getRefusal} for an answer already read, as {@link exchange} returns it. */
export function refusalOfGet(path, status, raw, headers) {
  let body;
  try {
    body = raw === '' ? undefined : JSON.parse(raw);
  } catch {
    body = undefined;
  }
  const said = typeof body?.error === 'string' ? body.error
    : typeof body?.reason === 'string' ? body.reason
      : raw.slice(0, 200);
  const sentence = said.trim() === '' ? '' : `: ${said}`;
  return new RpcError(
    -1,
    `GET ${path} was refused with HTTP ${status}${sentence}`,
    body ?? (raw === '' ? undefined : raw),
    { httpStatus: status, retryAfterMs: retryAfterOf(body, headers) },
  );
}

/**
 * The largest answer a client reads unless it is told otherwise, in bytes.
 *
 * Sixteen mebibytes: a `blockRange` of fifty full blocks is the largest answer a node sends, and
 * this is several times that. It exists because there was no limit at all - `response.text()` read
 * whatever a node, a proxy or a captive portal sent before anything looked at it.
 * `sourceless.transport.DEFAULT_MAX_RESPONSE_BYTES` is the same figure.
 */
export const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

/** The id every request carries. One request per exchange, so one id is enough. */
export const RPC_ID = 1;

/** The longest delay `setTimeout` holds; a larger one fires at once. */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * A timeout in milliseconds: a positive, finite number `setTimeout` can hold. Zero, a negative, NaN,
 * Infinity and anything past 2^31 - 1 ms are refused: the last fires IMMEDIATELY, so a caller asking
 * for "a very long time" got no time at all.
 */
export function checkTimeoutMs(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > MAX_TIMER_MS) {
    throw new Error(
      `timeoutMs is how long one request may take in all, in milliseconds: a positive number up to `
      + `${MAX_TIMER_MS}, not ${String(value)}`,
    );
  }
  return value;
}

/** A response size limit: a positive whole number of bytes. */
export function checkMaxResponseBytes(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(
      `maxResponseBytes is the largest answer this client reads, in bytes: a positive whole number, not ${String(value)}`,
    );
  }
  return value;
}

/** Internal: the answer passed the limit. */
class TooLarge extends Error {}

/** The body of an answer, read in chunks against `maxBytes` after a declared length is checked. */
async function readCapped(response, maxBytes) {
  const declared = typeof response.headers?.get === 'function' ? response.headers.get('content-length') : null;
  if (typeof declared === 'string' && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
    response.body?.cancel?.().catch(() => {});
    throw new TooLarge();
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    // A `fetch` with no streams. It has already read the body; the limit can only be applied after.
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) throw new TooLarge();
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      reader.cancel().catch(() => {});
      throw new TooLarge();
    }
    chunks.push(value);
  }
  const whole = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    whole.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(whole);
}

/**
 * One HTTP request with every limit this client keeps, resolving `{ status, ok, headers, raw }`.
 *
 * - **One deadline for the whole request.** The abort covers the body as well as the headers; a GET
 *   route had no deadline at all before 2026-12-01.
 * - **A size limit.** A declared `content-length` past `maxBytes` is refused unread, and the body
 *   is read in chunks and abandoned the moment it passes the limit.
 * - **No redirect is followed.** `redirect: 'manual'`, so Node answers the 3xx itself and a browser
 *   answers an opaque redirect; either resolves with `redirect: true` and an empty `raw`, and the
 *   caller refuses it by name. Following one moved a POST to wherever the answer pointed, to any
 *   host and from https to plain http, past {@link checkEndpoint}.
 * - **No proxy is configured here.** Node's global `fetch` does not read `HTTP_PROXY` by default,
 *   and this client never asks it to; a deployment that needs a proxy injects a `fetch` that uses
 *   one, which makes the choice visible in the code.
 *
 * Failures are sorted by {@link transportFailure}; an answer past the limit is
 * {@link OutcomeUnknown}, because the request was taken and answered.
 */
export async function exchange(fetchFn, url, init, { endpoint, label, timeoutMs, maxBytes, params }) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const phase = { timeoutMs, answering: false };
  try {
    let response;
    try {
      response = await fetchFn(url, { ...init, redirect: 'manual', signal: controller.signal });
    } catch (error) {
      throw transportFailure(endpoint, label, error, { ...phase, timedOut, params });
    }
    // Headers arrived: from here on the node certainly had the request.
    phase.answering = true;
    const http = { status: response.status, ok: response.ok, headers: response.headers };
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      response.body?.cancel?.().catch(() => {});
      return { ...http, redirect: true, raw: '' };
    }
    try {
      return { ...http, redirect: false, raw: await readCapped(response, maxBytes) };
    } catch (error) {
      if (error instanceof TooLarge) {
        throw new OutcomeUnknown(
          endpoint,
          label,
          `${endpoint} answered more than ${maxBytes} bytes, the maxResponseBytes this client reads; the rest was not read`,
          { httpStatus: http.status, params },
        );
      }
      throw transportFailure(endpoint, label, error, { ...phase, timedOut, params });
    }
  } finally {
    clearTimeout(timer);
  }
}

/** The sentence a refused redirect is reported in: the status, and where it pointed. */
export function redirectRefusal(endpoint, label, status, headers) {
  const where = typeof headers?.get === 'function' ? headers.get('location') : null;
  const pointed = typeof where === 'string' && where !== '' ? ` to ${JSON.stringify(where.slice(0, 200))}` : '';
  const shown = status >= 300 && status < 400 ? `HTTP ${status}, a redirect` : 'a redirect whose status this runtime hides';
  return `${endpoint} answered ${label} with ${shown}${pointed}, and this client follows no redirect: one can `
    + 'move a signed record to another host, or from https to plain http. Point the client at the node itself';
}

/** Plain http is for this machine. Everything else is somebody else's network. */
function isLoopbackHost(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return host === 'localhost' || host.endsWith('.localhost') || host === '::1'
    || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) || /^::ffff:7f[0-9a-f]{2}:/.test(host);
}

/**
 * Refuses an endpoint a node should not be reached at, before any request is made.
 *
 * **Plain http to another machine is refused unless the caller says, by name, that they accept
 * it.** Over http anybody on the path can BE the node: answer the genesis, the bindings, the nonce
 * and the balance. The genesis pin does not help against that on its own, because a party on the
 * path answers whatever the pin expects and still rewrites everything after it.
 * `allowInsecureHttp` exists for a node on a private network the caller controls; the name is
 * the warning.
 *
 * A path with no host (`''`, `'/x'`) is same-origin in a browser and inherits the page's scheme.
 *
 * **Credentials in the URL are refused, and not repeated.** `https://user:pass@host` was accepted,
 * kept as `client.endpoint` and written into every error message, which is the text that gets
 * logged. A node is not reached with a password; the refusal names the host only.
 */
export function checkEndpoint(endpoint, allowInsecureHttp) {
  if (endpoint === '' || (endpoint.startsWith('/') && !endpoint.startsWith('//'))) return;
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    const shown = endpoint.includes('@') ? '(an endpoint with an @ in it)' : JSON.stringify(endpoint);
    throw new Error(
      `${shown} is not a URL. A node is reached at https://host, or on this `
      + 'machine at http://127.0.0.1:port',
    );
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error(
      `refusing an endpoint that carries credentials before its host (${url.protocol}//${url.host}): they `
      + 'would be kept in client.endpoint and written into every error. A node is reached without them',
    );
  }
  if (url.protocol === 'https:') return;
  if (url.protocol !== 'http:') {
    throw new Error(`refusing a ${url.protocol} endpoint: a node is reached over https, or over http on this machine only`);
  }
  if (isLoopbackHost(url.hostname) || allowInsecureHttp === true) return;
  throw new Error(
    `refusing plain http to ${url.host}: anybody on the path could answer as this node and change `
    + 'what you sign. Use https://, or pass { allowInsecureHttp: true } if this is a network you '
    + 'control and you accept that',
  );
}
