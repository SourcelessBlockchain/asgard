// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * **verifiedFetch**: a public free hostless space read by the reader's own engine, a browser tab included, and
 * returned only when every byte was checked against a root the keeper had no say in.
 *
 * Without it a visitor's browser takes the bytes a keeper or a gateway serves and trusts them: the checks lived
 * only in node-side code (`src/hostless/albedo-fetch.ts`). This is those checks, in the same order:
 *
 *  1. **The root** comes from the caller, or from two chain doors (RPC URLs on different origins) that agree on
 *     the chain, the space, its root, and that it is public and free. **Never from the keeper.** With no root
 *     and no doors, nothing is asked of anybody.
 *  2. **The manifest**, `GET <holder>/v1/space/<space>/<root>`: at most 256 KiB, for this space, for this root,
 *     no more chunks than `maxBytes` can be, and its digests fold to the root (`verifyManifest`).
 *  3. **Each chunk**, `GET <holder>/v1/space/<space>/<root>/<i>`: exactly one record, verified by its Merkle
 *     path against the root (`verifyChunkAgainstRoot`) and only then opened under the public key.
 *  4. **The length** inside the first sealed frame; never the manifest's `totalBytes`, which no root covers.
 *     For a public space the key is public, so GCM proves nothing about who sealed a frame: what makes the length
 *     the publisher's is that chunk 0 was verified against the root before it was opened. Then reassembly.
 *
 * Those two GETs are a keeper's open reads (`docs/design/HOSTLESS_KEEPER.md` §4.2), which a keeper answers without
 * a session for a space the chain says is public and free. From a page, a keeper answers only the origins its
 * operator named (`--page-origin`, §4.4); from Node or any other non-browser engine, there is no such limit.
 *
 * Any failure throws a {@link VerifiedFetchError} whose `check` names what failed, and nothing partial is
 * returned. An error message names the check, the URL the caller gave and lengths; it never repeats what a keeper
 * or a door wrote.
 *
 * **Which holder and which doors are the caller's choice**, and so is whether two doors are independent: two
 * different hosts may be one operator. Do not take these URLs from a user unfiltered; `refusePrivateHosts`
 * refuses private, loopback and link-local addresses as written (`hosts.js`), and plain http to another machine
 * needs `allowInsecureHttp`, for the holder as for the doors.
 */

import { Client } from './client.js';
import { isPrivateHost, normalHost } from './hosts.js';
import { checkEndpoint } from './transport.js';
import { CORONA_MAX_BUNDLE_BYTES, CoronaRefusal, unpackCorona } from './corona.js';
import {
  RECORD_BYTES, chunkCountFor, decodeRecord, openChunk, proofFor, publicSpaceKey, reassemble, sealedLength,
  verifyChunkAgainstRoot, verifyManifest,
} from './hostless.js';

/** A manifest is 65 digests and a few fields for a 16 MiB object. */
export const MANIFEST_MAX_BYTES = 256 * 1024;
const DEFAULT_TIMEOUT_MS = 20_000;
/** The whole read, doors and keeper together: 65 chunks at a slow 256 KiB a second, with room to spare. */
export const DEFAULT_DEADLINE_MS = 120_000;
const SPACE_ID = /^[0-9a-f]{40}$/;
const ROOT_HEX = /^[0-9a-f]{64}$/;

/**
 * What `check` may say: `input` (the call itself), `root` (no root two doors agree on), `transport` (no 200),
 * `oversized` / `truncated` (a body longer or shorter than it may be), `space` (a manifest of another space),
 * `manifest`, `chunk` (with `index`), `open` (with `index`), `length`, and `site` (a bundle that did not unpack).
 */
export const VERIFIED_FETCH_CHECKS = Object.freeze([
  'input', 'root', 'transport', 'oversized', 'truncated', 'space', 'manifest', 'chunk', 'open', 'length', 'site',
]);

export class VerifiedFetchError extends Error {
  constructor(check, message, { index, cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'VerifiedFetchError';
    this.check = check;
    if (index !== undefined) this.index = index;
  }
}

const fail = (check, message, extra) => new VerifiedFetchError(check, message, extra);

function assertIds(spaceId, rootHex) {
  if (typeof spaceId !== 'string' || !SPACE_ID.test(spaceId)) throw fail('input', 'a space id is 40 lower-case hex characters');
  if (rootHex !== undefined && (typeof rootHex !== 'string' || !ROOT_HEX.test(rootHex))) {
    throw fail('input', 'a root is 64 lower-case hex characters');
  }
}

/** Refuses a private, loopback or link-local host when the caller asked for that. */
function guardHost(url, { refusePrivateHosts }, what) {
  if (refusePrivateHosts === true && isPrivateHost(url.hostname)) {
    throw fail('input', `${what} is a private, loopback or link-local address, and this read was told to refuse those`);
  }
}

/** A keeper's origin, with any path a proxy put it under, and nothing else. */
function holderBase(raw, options) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw fail('input', 'the keeper\'s address is not a URL');
  }
  // `?` and `#` alone leave `search` and `hash` empty, and would still end up in every path built on the address.
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username !== '' || url.password !== ''
    || String(raw).includes('?') || String(raw).includes('#')) {
    throw fail('input', 'a keeper\'s address is an http(s) origin, with no credentials, query or fragment');
  }
  try {
    checkEndpoint(url.href, options.allowInsecureHttp);
  } catch {
    throw fail('input', 'plain http to a keeper on another machine is refused unless allowInsecureHttp is set');
  }
  guardHost(url, options, 'the keeper');
  return url.href.replace(/\/+$/, '');
}

/**
 * The overall deadline of one read: a signal, the milliseconds left, and `stop()` for when the read is over. Its
 * timer is an ordinary one, so a request that never answers is still stopped while nothing else is pending.
 */
function deadlineOf(ms) {
  if (!Number.isSafeInteger(ms) || ms <= 0) throw fail('input', 'deadlineMs is a whole, positive number of milliseconds');
  const at = Date.now() + ms;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(pastDeadline()), ms);
  return { signal: controller.signal, left: () => at - Date.now(), stop: () => clearTimeout(timer) };
}

/** Runs `work(deadline)` under a deadline of `ms`, and stops the deadline's timer however the work ends. */
async function withDeadline(ms, work) {
  const deadline = deadlineOf(ms);
  try {
    return await work(deadline);
  } finally {
    deadline.stop();
  }
}

/** Aborts when any of `signals` does: `AbortSignal.any` where the engine has it. */
function anySignal(signals) {
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(signals);
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
}

const pastDeadline = () => fail('transport', 'the whole read passed its deadline (deadlineMs), and was stopped');

/** The milliseconds a request may take: its own timeout, or what is left of the read, whichever is less. */
function budget(timeoutMs, deadline) {
  const left = deadline.left();
  if (left <= 0) throw pastDeadline();
  return Math.max(1, Math.min(timeoutMs, Math.floor(left)));
}

/**
 * The root a space anchors, as two chain doors on different hosts both say, with the space public and free on
 * both. Throws `root` when there are not two hosts, when they are not on one chain (or not on the chain
 * `expectChainBindingHex` names), or when they disagree.
 */
export async function anchoredRoot(options = {}) {
  return guarded('root', () => withDeadline(options.deadlineMs ?? DEFAULT_DEADLINE_MS, (deadline) => rootFromDoors(options, deadline)));
}

/** Each door's host, as one witness; `input` for an address that is not one, `root` for fewer than two hosts. */
function doorHosts(urls, options) {
  const hosts = new Set(urls.map((raw) => {
    let url;
    try {
      url = new URL(raw);
    } catch {
      throw fail('input', 'a chain door\'s address is not a URL');
    }
    guardHost(url, options, 'a chain door');
    return normalHost(raw);
  }));
  if (urls.length < 2 || hosts.size !== urls.length) {
    throw fail('root', 'a root is taken from two chain doors on different hosts that agree, and fewer were named');
  }
}

const DOOR_FIELDS = ['manifestRootHex', 'creator', 'visibility', 'priceMinor'];

async function rootFromDoors(options, deadline) {
  const { spaceId, rpcUrls, fetch, allowInsecureHttp = false, timeoutMs = DEFAULT_TIMEOUT_MS, expectChainBindingHex } = options;
  assertIds(spaceId);
  if (expectChainBindingHex !== undefined && (typeof expectChainBindingHex !== 'string' || !ROOT_HEX.test(expectChainBindingHex))) {
    throw fail('input', 'expectChainBindingHex is 64 lower-case hex characters');
  }
  const urls = Array.isArray(rpcUrls) ? rpcUrls : [];
  doorHosts(urls, options);
  const answers = await Promise.all(urls.map(async (url) => {
    try {
      const client = new Client(url, { fetch, allowInsecureHttp, timeoutMs: budget(timeoutMs, deadline) });
      const genesis = await client.call('genesis', {});
      const space = await new Client(url, { fetch, allowInsecureHttp, timeoutMs: budget(timeoutMs, deadline) }).space(spaceId);
      return { url, binding: genesis?.chainBinding, space };
    } catch (error) {
      if (error instanceof VerifiedFetchError) throw error;
      throw fail('root', `the chain door ${url} could not say what space ${spaceId} anchors (${error?.name ?? typeof error})`, { cause: error });
    }
  }));
  const [first] = answers;
  for (const { url, binding, space } of answers) {
    if (typeof binding !== 'string' || binding !== first.binding) throw fail('root', `${url} and ${first.url} are not on one chain`);
    if (expectChainBindingHex !== undefined && binding !== expectChainBindingHex) {
      throw fail('root', `${url} is not on the chain expectChainBindingHex names`);
    }
    if (space === null || typeof space !== 'object' || Array.isArray(space)) throw fail('root', `${url} knows no space ${spaceId}`);
    if (DOOR_FIELDS.some((field) => typeof space[field] !== 'string')) throw fail('root', `${url} answered space ${spaceId} without its fields as text`);
    if (!ROOT_HEX.test(space.manifestRootHex)) throw fail('root', `${url} says space ${spaceId} anchors no root this client can read`);
    for (const field of DOOR_FIELDS) {
      if (space[field] !== first.space[field]) throw fail('root', `${url} and ${first.url} do not agree on the ${field} of space ${spaceId}`);
    }
    if (space.visibility !== 'public' || space.priceMinor !== '0') {
      throw fail('root', `space ${spaceId} is not public and free at ${url}: only a public free space is read here`);
    }
  }
  return first.space.manifestRootHex;
}

/** At most `cap` bytes of a 200 answer, or a refusal naming why not. */
async function getCapped(fetchFn, url, cap, timeoutMs, what, deadline) {
  let response;
  const signal = anySignal([AbortSignal.timeout(budget(timeoutMs, deadline)), deadline.signal]);
  try {
    response = await fetchFn(url, { method: 'GET', redirect: 'error', credentials: 'omit', signal });
  } catch (error) {
    if (deadline.signal.aborted) throw pastDeadline();
    throw fail('transport', `${what} could not be fetched from ${url} (${error?.name ?? typeof error})`, { cause: error });
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    throw fail('transport', `${url} answered ${what} with HTTP ${response.status}`);
  }
  const declared = Number(response.headers.get('content-length') ?? 'NaN');
  if (Number.isFinite(declared) && declared > cap) {
    await response.body?.cancel().catch(() => {});
    throw fail('oversized', `${url} declared ${declared} bytes for ${what}, and ${what} is at most ${cap}`);
  }
  const reader = response.body?.getReader();
  const pieces = [];
  let length = 0;
  for (;;) {
    let step;
    try {
      step = reader === undefined ? { done: true } : await reader.read();
    } catch (error) {
      if (deadline.signal.aborted) throw pastDeadline();
      throw fail('truncated', `${what} from ${url} broke off after ${length} bytes`, { cause: error });
    }
    if (step.done) break;
    length += step.value.byteLength;
    if (length > cap) {
      await reader.cancel().catch(() => {});
      throw fail('oversized', `${what} from ${url} ran past ${cap} bytes, and was not read further`);
    }
    pieces.push(step.value);
  }
  const out = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    out.set(piece, at);
    at += piece.byteLength;
  }
  return out;
}

/** The manifest a keeper serves for this space and root, checked down to the root before it is used. */
async function checkedManifest(read, { spaceId, rootHex, maxBytes }) {
  const body = await read(`/v1/space/${spaceId}/${rootHex}`, MANIFEST_MAX_BYTES, 'the manifest');
  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))?.manifest;
  } catch {
    throw fail('manifest', 'the keeper answered the manifest with something that is not JSON');
  }
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) throw fail('manifest', 'the keeper\'s answer holds no manifest');
  if (manifest.spaceId !== spaceId) throw fail('space', `the keeper served a manifest of another space than ${spaceId}`);
  const ceiling = chunkCountFor(maxBytes);
  if (Number.isSafeInteger(manifest.chunkCount) && manifest.chunkCount > ceiling) {
    throw fail('oversized', `the manifest claims ${manifest.chunkCount} chunks, more than the ${maxBytes} bytes this read takes can be`);
  }
  const verdict = await verifyManifest(manifest, rootHex);
  if (!verdict.accepted) throw fail('manifest', `the manifest is not what space ${spaceId} anchors: ${verdict.reason}`);
  return manifest;
}

/** One chunk: fetched, held to the root by its Merkle path, and only then opened. */
async function openedChunk(read, manifest, { spaceId, rootHex, key }, index) {
  const record = await read(`/v1/space/${spaceId}/${rootHex}/${index}`, RECORD_BYTES, `chunk ${index}`);
  if (record.length !== RECORD_BYTES) {
    throw fail('truncated', `chunk ${index} is ${record.length} bytes and a record is ${RECORD_BYTES}`, { index });
  }
  const chunk = decodeRecord(record, manifest, index);
  const belongs = await verifyChunkAgainstRoot(chunk, await proofFor(manifest.chunkDigestsHex, index), index, rootHex, manifest);
  if (!belongs.accepted) throw fail('chunk', `chunk ${index} of space ${spaceId} was refused: ${belongs.reason}`, { index });
  try {
    return await openChunk(chunk, key);
  } catch (error) {
    throw fail('open', `chunk ${index} of space ${spaceId} does not open under the public key, so it is not public content`, { index, cause: error });
  }
}

/**
 * Runs one stage of a read and turns anything it throws that is not a {@link VerifiedFetchError} into one, with
 * the check of the stage it was thrown in: a contract that holds for faults nobody has thought of yet.
 */
async function guarded(check, run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof VerifiedFetchError) throw error;
    throw fail(check, `this read could not be examined without ${error?.name ?? typeof error}, so it is refused`, { cause: error });
  }
}

/**
 * The content of a public free space at a root, verified end to end, or a {@link VerifiedFetchError}.
 *
 * @param {{
 *   spaceId: string, holder: string, rootHex?: string, rpcUrls?: string[], fetch?: typeof fetch,
 *   maxBytes?: number, timeoutMs?: number, deadlineMs?: number, allowInsecureHttp?: boolean,
 *   refusePrivateHosts?: boolean, expectChainBindingHex?: string,
 * }} options `rootHex` or `rpcUrls`, or both (then they must agree). `maxBytes` defaults to 16 MiB, a site's most;
 * `timeoutMs` (20 s) bounds each request and `deadlineMs` (120 s) the whole read.
 * @returns {Promise<Uint8Array>}
 */
export async function verifiedFetch(options = {}) {
  const stage = { check: 'input' };
  try {
    return await readVerified(options, stage);
  } catch (error) {
    if (error instanceof VerifiedFetchError) throw error;
    throw fail(stage.check, `this read could not be examined without ${error?.name ?? typeof error}, so it is refused`, { cause: error });
  }
}

async function readVerified(options, stage) {
  const { spaceId, holder, rpcUrls, maxBytes = CORONA_MAX_BUNDLE_BYTES, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const fetchFn = options.fetch ?? globalThis.fetch?.bind(globalThis);
  assertIds(spaceId, options.rootHex);
  const base = holderBase(holder, options);
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw fail('input', 'maxBytes is a whole number of bytes');
  if (typeof timeoutMs !== 'number' || !(timeoutMs > 0)) throw fail('input', 'timeoutMs is a positive number of milliseconds');
  if (typeof fetchFn !== 'function') throw fail('input', 'this environment has no fetch; pass { fetch }');
  if (options.rootHex === undefined && rpcUrls === undefined) {
    throw fail('input', 'a root is the caller\'s, or two chain doors\'; it is never the keeper\'s, and neither was given');
  }
  return withDeadline(options.deadlineMs ?? DEFAULT_DEADLINE_MS, (deadline) => readWithin(options, stage, { fetchFn, base, maxBytes, timeoutMs }, deadline));
}

async function readWithin(options, stage, { fetchFn, base, maxBytes, timeoutMs }, deadline) {
  const { spaceId, rpcUrls } = options;
  let rootHex = options.rootHex;
  if (rpcUrls !== undefined) {
    stage.check = 'root';
    const anchored = await rootFromDoors({ ...options, fetch: fetchFn, timeoutMs }, deadline);
    if (rootHex !== undefined && rootHex !== anchored) throw fail('root', `the chain doors say space ${spaceId} anchors another root than the one given`);
    rootHex = anchored;
  }
  const read = (path, cap, what) => getCapped(fetchFn, `${base}${path}`, cap, timeoutMs, what, deadline);
  stage.check = 'manifest';
  const manifest = await checkedManifest(read, { spaceId, rootHex, maxBytes });
  const key = await publicSpaceKey(spaceId);
  const frames = [];
  stage.check = 'chunk';
  for (let index = 0; index < manifest.chunkCount; index += 1) {
    frames.push(await openedChunk(read, manifest, { spaceId, rootHex, key }, index));
  }
  stage.check = 'length';
  let length;
  try {
    length = sealedLength(frames[0], manifest.chunkCount);
  } catch (error) {
    throw fail('length', `the sealed length of space ${spaceId} does not fit its chunks`, { cause: error });
  }
  if (length > maxBytes) throw fail('oversized', `space ${spaceId} holds ${length} bytes, more than the ${maxBytes} this read takes`);
  try {
    return new Uint8Array(reassemble(frames, { ...manifest, totalBytes: length }));
  } catch (error) {
    throw fail('length', `space ${spaceId} did not reassemble`, { cause: error });
  }
}

/**
 * {@link verifiedFetch} of a hostless site: the verified bundle, unpacked. `check` is `site` when the content
 * verified and is not a Corona bundle.
 *
 * @returns {Promise<{ bytes: Uint8Array, site: Awaited<ReturnType<typeof unpackCorona>> }>}
 */
export async function verifiedFetchSite(options = {}) {
  const bytes = await verifiedFetch({ maxBytes: CORONA_MAX_BUNDLE_BYTES, ...options });
  try {
    return { bytes, site: await unpackCorona(bytes) };
  } catch (error) {
    if (error instanceof CoronaRefusal) throw fail('site', `space ${options.spaceId} holds content that is not a hostless site: ${error.message}`, { cause: error });
    throw error;
  }
}
