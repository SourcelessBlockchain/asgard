// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { ASGARD, DEFAULT_TIMEOUT_MS, MAX_BLOCK_RANGE, MAX_RPC_BATCH } from './constants.js';
import { AsgardError } from './errors.js';
import { normaliseStrName, strAddressProblem } from './names.js';
import {
  checkBalances, checkBlockRange, checkDomain, checkDomainOf, checkNonce, checkStatus,
  checkTransaction, record,
} from './shape.js';
import { checkUrl, DEFAULT_MAX_RESPONSE_BYTES, httpError, parseJson, send, type FetchLike } from './transport.js';
import type {
  Balances, BlockRange, ChainStatus, DomainOf, DomainStanding, GenesisInfo, Nonce, TxStatus,
} from './types.js';

export interface AsgardClientOptions {
  /** Iris JSON-RPC door. Default {@link ASGARD.rpcUrl}. */
  rpcUrl?: string;
  /** Heidrun read REST origin; paths start with `/v1/`. Default {@link ASGARD.apiUrl}. */
  apiUrl?: string;
  /** The genesis to pin. Default {@link ASGARD.genesisHashHex}. */
  genesisHashHex?: string;
  /** The chain id to pin beside it. Default {@link ASGARD.chainId}. */
  chainId?: number;
  /** For a test, or a page that must route through its own transport. Default global `fetch`. */
  fetch?: typeof fetch;
  /** Per request, headers and body together. Default 15 000 ms. */
  timeoutMs?: number;
  /** Admit plain http to a host that is not this machine. Off; never needed for Asgard. */
  allowInsecureHttp?: boolean;
  /** The most one answer may be, in bytes. Default {@link DEFAULT_MAX_RESPONSE_BYTES} (16 MiB). */
  maxResponseBytes?: number;
  /**
   * How long a malformed genesis answer stands before any read asks for it again. Default 0: it is
   * forgotten at once, as a network failure is. A page that reads on a period sets it, so its other
   * reads do not ask again by themselves; {@link AsgardClient.recheckGenesis} is the person's way to.
   */
  holdMalformedGenesisMs?: number;
}

/** One call of a JSON-RPC batch: a method and its named params. */
export interface RpcCall {
  readonly method: string;
  readonly params?: Record<string, unknown>;
}

/**
 * What one call of a batch came to. A batch is answered call by call, so one call refused (a
 * rate-limited read answers -32000 with `data.retryAfterMs`) or answered malformed does not fail
 * the others.
 */
export type RpcOutcome<T = unknown, E extends Error = AsgardError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

/**
 * An outcome of the typed batch reads: an AsgardError for what the door answered, or the TypeError
 * or RangeError the single read would have thrown for that input, which is then never sent.
 */
export type ReadOutcome<T> = RpcOutcome<T, AsgardError | TypeError | RangeError>;

const HEX64 = /^[0-9a-f]{64}$/;
const METHOD = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

/**
 * Genesis checks shared by every client that uses the same fetch, endpoint and pin, so a page
 * that builds ten clients asks `genesis` once. Keyed by the fetch function first so a test's fake
 * transport never sees another test's verdict. A success is kept; a mismatch is kept (it is the
 * endpoint's identity, which does not change while it runs); a malformed answer is kept for as long
 * as the client that asked says; any other failure is forgotten, so a network blip is retried by the
 * next call.
 */
const pins = new WeakMap<object, Map<string, Pin>>();

interface Pin {
  readonly check: Promise<GenesisInfo>;
  /** When a malformed answer may be asked for again; absent for a check that is not one. */
  askAgainAtMs?: number;
}

/**
 * A typed, genesis-pinned reader of Asgard over Iris (JSON-RPC) and Heidrun (REST).
 *
 * Read-only by construction: no method here submits anything, and no key is ever taken.
 * Every call is refused until the endpoint has answered `genesis` with the pinned hash AND chain
 * id (and both chain bindings equal to that hash, which is how the chain derives them — the SDK's
 * rule). After a mismatch, the client refuses every further call with the same error.
 */
export class AsgardClient {
  readonly rpcUrl: string;
  readonly apiUrl: string;
  readonly genesisHashHex: string;
  readonly chainId: number;
  readonly timeoutMs: number;
  readonly maxResponseBytes: number;
  readonly holdMalformedGenesisMs: number;

  readonly #fetch: FetchLike;
  readonly #fetchKey: object;
  #nextId = 1;
  #refusal: AsgardError | undefined;

  constructor(opts: AsgardClientOptions = {}) {
    const insecure = opts.allowInsecureHttp === true;
    this.rpcUrl = checkUrl(opts.rpcUrl ?? ASGARD.rpcUrl, 'rpcUrl', insecure);
    this.apiUrl = checkUrl(opts.apiUrl ?? ASGARD.apiUrl, 'apiUrl', insecure);
    const genesis = (opts.genesisHashHex ?? ASGARD.genesisHashHex).toLowerCase();
    if (!HEX64.test(genesis)) throw new TypeError('genesisHashHex must be 64 hex characters');
    this.genesisHashHex = genesis;
    const chainId = opts.chainId ?? ASGARD.chainId;
    if (!Number.isSafeInteger(chainId) || chainId < 0) throw new TypeError('chainId must be a whole number');
    this.chainId = chainId;
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) {
      throw new TypeError('timeoutMs must be a whole number of milliseconds above zero');
    }
    this.timeoutMs = timeoutMs;
    const maxResponseBytes = opts.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes <= 0) {
      throw new TypeError('maxResponseBytes must be a whole number of bytes above zero');
    }
    this.maxResponseBytes = maxResponseBytes;
    const hold = opts.holdMalformedGenesisMs ?? 0;
    if (!Number.isSafeInteger(hold) || hold < 0) {
      throw new TypeError('holdMalformedGenesisMs must be a whole number of milliseconds, zero or above');
    }
    this.holdMalformedGenesisMs = hold;
    const given = opts.fetch ?? (globalThis.fetch as FetchLike | undefined);
    if (typeof given !== 'function') {
      throw new TypeError('this environment has no global fetch; pass { fetch }');
    }
    this.#fetchKey = given;
    // Called unbound on purpose: a browser's fetch refuses any `this` but the window or none.
    this.#fetch = (input, init) => given(input, init);
  }

  // -- the pin -------------------------------------------------------------

  /** Asks the RPC door for its genesis once, and refuses everything if it is not Asgard's. */
  async verifyGenesis(): Promise<GenesisInfo> {
    return this.#pin('rpc', this.rpcUrl, () => this.#rawRpc('genesis', {}));
  }

  /** The same check against the REST door (`/v1/genesis`). {@link rest} calls it first. */
  async verifyApiGenesis(): Promise<GenesisInfo> {
    return this.#pin('rest', this.apiUrl, () => this.#rawGet('/v1/genesis'));
  }

  /**
   * A person asked: the next read asks for a genesis that was answered malformed again, instead of
   * waiting out {@link AsgardClientOptions.holdMalformedGenesisMs}. A mismatch stands.
   */
  recheckGenesis(): void {
    const byFetch = pins.get(this.#fetchKey);
    if (byFetch === undefined) return;
    for (const key of [this.#pinKey('rpc', this.rpcUrl), this.#pinKey('rest', this.apiUrl)]) {
      if (byFetch.get(key)?.askAgainAtMs !== undefined) byFetch.delete(key);
    }
  }

  #pinKey(kind: string, url: string): string {
    return `${kind}|${url}|${this.genesisHashHex}|${this.chainId}`;
  }

  async #pin(kind: string, url: string, read: () => Promise<unknown>): Promise<GenesisInfo> {
    if (this.#refusal !== undefined) throw this.#refusal;
    let byFetch = pins.get(this.#fetchKey);
    if (byFetch === undefined) {
      byFetch = new Map();
      pins.set(this.#fetchKey, byFetch);
    }
    const key = this.#pinKey(kind, url);
    let pin = byFetch.get(key);
    if (pin?.askAgainAtMs !== undefined && Date.now() >= pin.askAgainAtMs) pin = undefined;
    if (pin === undefined) {
      const map = byFetch;
      const started: Pin = { check: read().then((answer) => this.#checkGenesis(answer, url)) };
      pin = started;
      map.set(key, started);
      started.check.catch((error: unknown) => {
        const code = error instanceof AsgardError ? error.code : undefined;
        if (code === 'genesis-mismatch') return;
        if (code === 'shape' && this.holdMalformedGenesisMs > 0) started.askAgainAtMs = Date.now() + this.holdMalformedGenesisMs;
        else if (map.get(key) === started) map.delete(key);
      });
    }
    try {
      return await pin.check;
    } catch (error) {
      if (error instanceof AsgardError && error.code === 'genesis-mismatch') this.#refusal = error;
      throw error;
    }
  }

  #checkGenesis(answer: unknown, url: string): GenesisInfo {
    const o = record('genesis', answer);
    const { genesisHashHex, chainId, chainBinding } = o;
    if (typeof genesisHashHex !== 'string' || !HEX64.test(genesisHashHex)) {
      throw new AsgardError('shape', `${url} did not answer genesis with a genesis hash`, { url, answer: o });
    }
    if (typeof chainId !== 'number') {
      throw new AsgardError('shape', `${url} did not answer genesis with a chain id`, { url, answer: o });
    }
    const identityBinding = o.identityChainBinding ?? chainBinding;
    const received = { genesisHashHex, chainId, chainBinding, identityChainBinding: identityBinding };
    const expected = { genesisHashHex: this.genesisHashHex, chainId: this.chainId };
    const wrong: string[] = [];
    if (genesisHashHex !== this.genesisHashHex) wrong.push(`its genesis is ${genesisHashHex}`);
    if (chainId !== this.chainId) wrong.push(`its chain id is ${chainId}`);
    if (chainBinding !== this.genesisHashHex) wrong.push(`its chainBinding is ${JSON.stringify(chainBinding ?? null)}`);
    if (identityBinding !== this.genesisHashHex) {
      wrong.push(`its identityChainBinding is ${JSON.stringify(identityBinding ?? null)}`);
    }
    if (wrong.length > 0) {
      throw new AsgardError(
        'genesis-mismatch',
        `refusing ${url}: ${wrong.join(', ')}; this client is pinned to genesis ${this.genesisHashHex} `
        + `on chain ${this.chainId}. It is not the chain this app reads, and nothing from it is used.`,
        { url, expected, received },
      );
    }
    return { chainId, genesisHashHex, chainBinding: genesisHashHex };
  }

  // -- the two doors -------------------------------------------------------

  /** One JSON-RPC 2.0 call, after the genesis pin. Named params only, as the door takes. */
  async rpc<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (typeof method !== 'string' || !METHOD.test(method)) throw new TypeError(`not a method name: ${JSON.stringify(method)}`);
    if (params === null || typeof params !== 'object' || Array.isArray(params)) {
      throw new TypeError('params must be an object of named parameters');
    }
    await this.verifyGenesis();
    return (await this.#rawRpc(method, params)) as T;
  }

  /**
   * One JSON-RPC batch, after the genesis pin: one POST carrying 1 to {@link MAX_RPC_BATCH} calls,
   * answered in the order asked, each call on its own (answers are matched by id). The promise
   * rejects only when the whole request fails: no answer, an HTTP error (a 429 carries the wait),
   * or a single error in place of the batch. Iris charges every call its own read, so a batch
   * saves round trips and requests, not budget.
   */
  async rpcBatch(calls: readonly RpcCall[]): Promise<RpcOutcome[]> {
    if (!Array.isArray(calls) || calls.length === 0 || calls.length > MAX_RPC_BATCH) {
      throw new RangeError(`a batch carries 1 to ${MAX_RPC_BATCH} calls`);
    }
    for (const call of calls) {
      if (typeof call?.method !== 'string' || !METHOD.test(call.method)) {
        throw new TypeError(`not a method name: ${JSON.stringify(call?.method)}`);
      }
      const params = call.params ?? {};
      if (params === null || typeof params !== 'object' || Array.isArray(params)) {
        throw new TypeError('params must be an object of named parameters');
      }
    }
    await this.verifyGenesis();
    return this.#rawBatch(calls);
  }

  /** One GET on the REST door, after its genesis pin. `path` starts with `/v1/`. */
  async rest<T = unknown>(path: string): Promise<T> {
    checkRestPath(path);
    await this.verifyApiGenesis();
    return (await this.#rawGet(path)) as T;
  }

  async #rawRpc(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (this.#refusal !== undefined) throw this.#refusal;
    const id = this.#nextId;
    this.#nextId += 1;
    const what = `rpc ${method}`;
    const body = JSON.stringify(
      { jsonrpc: '2.0', id, method, params },
      (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value),
    );
    const answer = await send(
      this.#fetch, this.rpcUrl,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body },
      this.timeoutMs, what, this.maxResponseBytes,
    );
    if (!answer.ok) throw httpError(answer, what);
    const parsed = parseJson(answer, what);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new AsgardError('shape', `${what}: the answer is not a JSON-RPC response`, { url: this.rpcUrl });
    }
    const reply = parsed as { jsonrpc?: unknown; id?: unknown; result?: unknown; error?: unknown };
    if (reply.jsonrpc !== '2.0') {
      throw new AsgardError('shape', `${what}: the answer is not JSON-RPC 2.0`, { url: this.rpcUrl });
    }
    const error = reply.error;
    if (error !== undefined && error !== null) {
      // A refusal the node could not tie to a request (a parse error) carries id null.
      if (reply.id !== id && reply.id !== null) {
        throw new AsgardError('shape', `${what}: the error answered id ${JSON.stringify(reply.id)}, not ${id}`, { url: this.rpcUrl });
      }
      if (typeof error !== 'object' || typeof (error as { code?: unknown }).code !== 'number') {
        throw new AsgardError('shape', `${what}: the error carries no numeric code`, { url: this.rpcUrl, error });
      }
      const { code, message, data } = error as { code: number; message?: unknown; data?: unknown };
      const text = typeof message === 'string' ? message : 'refused';
      throw new AsgardError('rpc', `${method}: ${text} (${code})`, {
        code, message: text, method, ...(data === undefined ? {} : { data }),
      });
    }
    if (reply.id !== id) {
      throw new AsgardError('shape', `${what}: the answer carried id ${JSON.stringify(reply.id)}, not ${id}`, { url: this.rpcUrl });
    }
    if (!('result' in reply)) {
      throw new AsgardError('shape', `${what}: the answer has neither a result nor an error`, { url: this.rpcUrl });
    }
    return reply.result;
  }

  async #rawBatch(calls: readonly RpcCall[]): Promise<RpcOutcome[]> {
    if (this.#refusal !== undefined) throw this.#refusal;
    const ids = calls.map(() => {
      const id = this.#nextId;
      this.#nextId += 1;
      return id;
    });
    const what = `rpc batch of ${calls.length}`;
    const body = JSON.stringify(
      calls.map((call, i) => ({ jsonrpc: '2.0', id: ids[i], method: call.method, params: call.params ?? {} })),
      (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value),
    );
    const answer = await send(
      this.#fetch, this.rpcUrl,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body },
      this.timeoutMs, what, this.maxResponseBytes,
    );
    if (!answer.ok) throw httpError(answer, what);
    const parsed = parseJson(answer, what);
    if (!Array.isArray(parsed)) {
      // Iris refuses a whole batch (too long, unparsable) with one error and id null.
      const error = parsed !== null && typeof parsed === 'object' ? (parsed as { error?: unknown }).error : undefined;
      if (error !== undefined && error !== null) throw rpcFailure('batch', error, this.rpcUrl);
      throw new AsgardError('shape', `${what}: the answer is not a list of JSON-RPC responses`, { url: this.rpcUrl });
    }
    const byId = new Map<unknown, unknown>();
    for (const reply of parsed) {
      if (reply !== null && typeof reply === 'object' && !byId.has((reply as { id?: unknown }).id)) {
        byId.set((reply as { id?: unknown }).id, reply);
      }
    }
    return calls.map((call, i): RpcOutcome => {
      const reply = byId.get(ids[i]) as { jsonrpc?: unknown; result?: unknown; error?: unknown } | undefined;
      const said = `rpc ${call.method}`;
      if (reply === undefined) {
        return { ok: false, error: new AsgardError('shape', `${said}: the batch carried no answer for it`, { url: this.rpcUrl }) };
      }
      if (reply.jsonrpc !== '2.0') {
        return { ok: false, error: new AsgardError('shape', `${said}: the answer is not JSON-RPC 2.0`, { url: this.rpcUrl }) };
      }
      if (reply.error !== undefined && reply.error !== null) {
        return { ok: false, error: rpcFailure(call.method, reply.error, this.rpcUrl) };
      }
      if (!('result' in reply)) {
        return { ok: false, error: new AsgardError('shape', `${said}: the answer has neither a result nor an error`, { url: this.rpcUrl }) };
      }
      return { ok: true, value: reply.result };
    });
  }

  async #rawGet(path: string): Promise<unknown> {
    if (this.#refusal !== undefined) throw this.#refusal;
    const url = `${this.apiUrl}${path}`;
    const what = `GET ${path}`;
    const answer = await send(this.#fetch, url, { method: 'GET' }, this.timeoutMs, what, this.maxResponseBytes);
    if (!answer.ok) throw httpError(answer, what);
    return parseJson(answer, what);
  }

  // -- typed reads ---------------------------------------------------------

  /** `getStatus`: height, head age, seats on the roll. */
  async status(): Promise<ChainStatus> {
    return checkStatus(await this.rpc('getStatus'));
  }

  /** `balances`: all seven ledgers and both nonces. The node refuses a bad checksum (-32602). */
  async balances(address: string): Promise<Balances> {
    return checkBalances(await this.rpc('balances', { address: text(address, 'address') }));
  }

  /** `nonce`: settled, next, and how many are queued (as a string). */
  async nonce(address: string): Promise<Nonce> {
    return checkNonce(await this.rpc('nonce', { address: text(address, 'address') }));
  }

  /** `transaction`: its phase. `unknown` is not `rejected`. */
  async transaction(txId: string): Promise<TxStatus> {
    return checkTransaction(await this.rpc('transaction', { txId: text(txId, 'txId') }));
  }

  /** `blockByHeight`: one block whole, or `null` past the head (or a height this node pruned). */
  async block(height: bigint | number): Promise<unknown> {
    return this.rpc('blockByHeight', { height: heightString(height, 'height') });
  }

  /** `blockRange`: up to `count` blocks from `from`. The node answers at most 50. */
  async blocks(from: bigint | number, count: number): Promise<unknown[]> {
    return (await this.blockRange(from, count)).blocks;
  }

  /** `blockRange`, whole: the blocks and `nextHeight` to page from (`null` at the head). */
  async blockRange(from: bigint | number, count: number): Promise<BlockRange> {
    if (!Number.isSafeInteger(count) || count < 1 || count > MAX_BLOCK_RANGE) {
      throw new RangeError(`count must be a whole number from 1 to ${MAX_BLOCK_RANGE}`);
    }
    return checkBlockRange(await this.rpc('blockRange', { fromHeight: heightString(from, 'from'), count }));
  }

  /**
   * `findDomain`: the whole standing of a name. An address `str://x/...` is asked as `STR.x`
   * (the identifier exactly as the host stands), and the domain spellings `STR.x` and `str.x` as
   * `STR.x`. An address that names no site (`str://1337`, which a browser reads as a network
   * address, or a malformed one) is refused here with a RangeError and never sent: the chain is
   * never asked with an address-form string. Any other text is passed as given, so the chain
   * answers `invalid` with its own reason. Trust a name only when `standing === 'held' && proved`.
   */
  async findDomain(name: string): Promise<DomainStanding> {
    return checkDomain(await this.rpc('findDomain', { domain: domainParam(name) }));
  }

  /** `domainOf`: the proved STR.domain an address holds, or `domain: null`. */
  async domainOf(address: string): Promise<DomainOf> {
    return checkDomainOf(await this.rpc('domainOf', { address: text(address, 'address') }));
  }

  /**
   * `domainOf` for up to {@link MAX_RPC_BATCH} addresses in one batch, each answer checked as
   * {@link AsgardClient.domainOf} checks it. One outcome per address, in order; an address the
   * single read would refuse is that outcome's error and is not sent, so it fails no other.
   */
  async domainsOf(addresses: readonly string[]): Promise<ReadOutcome<DomainOf>[]> {
    return this.#batchEach(addresses, (address) => ({ method: 'domainOf', params: { address: text(address, 'address') } }), checkDomainOf);
  }

  /**
   * `findDomain` for up to {@link MAX_RPC_BATCH} names in one batch. Each name is spelled as
   * {@link AsgardClient.findDomain} spells it (`str.x` is asked as `STR.x`) and each answer checked
   * as it checks it. A name the single read would refuse (a `str://` address that names no site)
   * is that outcome's RangeError and is not sent.
   */
  async findDomains(names: readonly string[]): Promise<ReadOutcome<DomainStanding>[]> {
    return this.#batchEach(names, (name) => ({ method: 'findDomain', params: { domain: domainParam(name) } }), checkDomain);
  }

  /** One batch for the inputs that make a call; an input refused before sending is its own outcome. */
  async #batchEach<T>(
    inputs: readonly string[], toCall: (input: string) => RpcCall, check: (value: unknown) => T,
  ): Promise<ReadOutcome<T>[]> {
    if (inputs.length > MAX_RPC_BATCH) throw new RangeError(`a batch carries 1 to ${MAX_RPC_BATCH} calls`);
    const out: (ReadOutcome<T> | undefined)[] = inputs.map(() => undefined);
    const calls: RpcCall[] = [];
    const at: number[] = [];
    inputs.forEach((input, i) => {
      try {
        calls.push(toCall(input));
        at.push(i);
      } catch (error) {
        if (!(error instanceof TypeError || error instanceof RangeError)) throw error;
        out[i] = { ok: false, error };
      }
    });
    if (calls.length > 0) {
      checkEach(await this.rpcBatch(calls), check).forEach((outcome, j) => {
        out[at[j] as number] = outcome;
      });
    }
    return out.map((outcome) => outcome ?? { ok: false, error: new AsgardError('shape', 'the batch carried no answer for this input') });
  }

  /** `space`: one hostless space as the chain holds it (creator, visibility, manifest root). */
  async space(spaceId: string): Promise<unknown> {
    return this.rpc('space', { spaceId: text(spaceId, 'spaceId') });
  }
}

/**
 * The `domain` param `findDomain` sends for a name: `str://x/...` as `STR.x`, `str.x` and `STR.x` as
 * `STR.x`, any other text as given (the chain answers `invalid` with its reason). A `str://`
 * address that names no site is refused with a RangeError and never sent.
 */
function domainParam(name: string): string {
  const given = text(name, 'name').trim();
  if (/^str:\/\//i.test(given)) {
    const addressed = normaliseStrName(given);
    if (addressed === null) throw new RangeError(strAddressProblem(given) ?? 'that str:// address names no STR.name');
    return addressed;
  }
  return normaliseStrName(given) ?? given;
}

/** A JSON-RPC error object as an `rpc` AsgardError, worded as a single call's is. */
function rpcFailure(method: string, error: unknown, url: string): AsgardError {
  if (error === null || typeof error !== 'object' || typeof (error as { code?: unknown }).code !== 'number') {
    return new AsgardError('shape', `rpc ${method}: the error carries no numeric code`, { url, error });
  }
  const { code, message, data } = error as { code: number; message?: unknown; data?: unknown };
  const said = typeof message === 'string' ? message : 'refused';
  return new AsgardError('rpc', `${method}: ${said} (${code})`, {
    code, message: said, method, ...(data === undefined ? {} : { data }),
  });
}

/** Each successful outcome passed through its shape check; a check that throws becomes that outcome's error. */
function checkEach<T>(outcomes: readonly RpcOutcome[], check: (value: unknown) => T): RpcOutcome<T>[] {
  return outcomes.map((outcome): RpcOutcome<T> => {
    if (!outcome.ok) return outcome;
    try {
      return { ok: true, value: check(outcome.value) };
    } catch (error) {
      if (error instanceof AsgardError) return { ok: false, error };
      throw error;
    }
  });
}

function text(value: unknown, name: string): string {
  if (typeof value !== 'string' || value === '' || value.length > 1024) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  return value;
}

function heightString(value: bigint | number, name: string): string {
  if (typeof value === 'bigint') {
    if (value < 0n) throw new RangeError(`${name} must not be negative`);
    return value.toString();
  }
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  throw new RangeError(`${name} must be a whole number at or above zero, as a bigint or a safe integer`);
}

/**
 * `/v1/` and then printable ASCII with no `.` or `..` segment, backslash or fragment, written plain
 * or percent-encoded: a URL parser and a server both read `%2e` as a dot in a dot segment, and a
 * server may read `%2f` / `%5c` as a separator. The query is not a path and is left alone.
 */
function checkRestPath(path: unknown): asserts path is string {
  if (typeof path !== 'string' || !path.startsWith('/v1/')) {
    throw new TypeError(`a REST path starts with '/v1/'; got ${JSON.stringify(path)}`);
  }
  if (path.length > 2048 || !/^[\x21-\x7e]+$/.test(path) || path.includes('\\') || path.includes('#')) {
    throw new TypeError('a REST path is printable ASCII, at most 2048 characters, without \\ or #');
  }
  const pathname = path.split('?')[0]!;
  if (/%(2f|5c)/i.test(pathname)) {
    throw new TypeError('a REST path may not contain an encoded / or \\ (%2f, %5c)');
  }
  const dotted = (segment: string): boolean => {
    const plain = segment.replace(/%2e/gi, '.');
    return plain === '.' || plain === '..';
  };
  if (pathname.split('/').some(dotted) || pathname.includes('//')) {
    throw new TypeError('a REST path may not contain . or .. segments (plain or as %2e) or an empty segment');
  }
}
