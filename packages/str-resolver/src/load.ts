// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import {
  chunkCountFor, openChunk, publicSpaceKey, reassemble, verifyChunkAgainstRoot, verifyManifest,
} from './accretion.js';
import { sha256Hex } from './bytes.js';
import { CORONA_MAX_BUNDLE_BYTES, CoronaRefusal, unpackCorona } from './corona.js';
import { ephemeralReader, nonceHex, type EphemeralReader } from './oort.js';
import { ask, doorFailure, holderAndProof, resolveName } from './resolve.js';
import {
  Refused, refuseWith, type DoorCallOptions, type ResolverClient, type SiteFile, type StrRefusal, type VerifiedSite,
} from './types.js';
import { normaliseDomain } from './url.js';
import { decodeWireChunk, decodeWireManifest, decodeWireProof } from './wire.js';

/**
 * STR.name -> a verified site. The content half follows Albedo's `fetchCoronaSite` (strblkv1
 * `src/hostless/albedo-fetch.ts:63-118`) step for step; the chain half follows Albedo's
 * `resolveDomain` / `resolveSpace` (`src/hostless/albedo.ts:460-503`), asking the chain door and the
 * holder door the same questions and refusing on any disagreement.
 *
 * Order matters and is kept: the manifest is checked against the anchored root before any chunk is
 * asked for; each chunk is checked against that root by its Merkle path BEFORE it is decrypted
 * (albedo-fetch.ts:93-96); the bundle is unpacked only after every chunk opened; every file's
 * sha256 is checked by the unpack.
 */

export interface LoadSiteOptions {
  /** Lower the 16 MiB bundle ceiling. Never raises it. */
  maxBytes?: number;
  signal?: AbortSignal;
  /** The whole load's deadline. Default 60 s. */
  timeoutMs?: number;
  /** The holder door (`spaceManifest`/`spaceChunk`); the courier, `ASGARD.courierUrl`, by default. */
  holder?: ResolverClient;
  /** Chunks asked for at once. Default 4, at most 8. */
  concurrency?: number;
}

const ROOT_HEX = /^[0-9a-f]{64}$/; // albedo.ts:189
const SPACE_FIELDS = ['creator', 'creatorDomain', 'visibility', 'priceMinor', 'manifestRootHex', 'creatorDomainProved'] as const; // albedo.ts:186
const DEFAULT_TIMEOUT_MS = 60_000;

type WireSpace = Record<string, unknown>;

/**
 * A door whose every call gives up when the load is cancelled or out of time. The signal goes on
 * to the door, so a queue (serialDoor) drops a cancelled load's waiting requests instead of
 * sending them. `prepare` goes on to a door that runs it just before sending; for any other door
 * it is run here, at the last moment this wrapper can see.
 */
function guarded(door: ResolverClient, signal: AbortSignal): ResolverClient {
  const forward = async <T>(method: string, params: Record<string, unknown> | undefined, options: DoorCallOptions | undefined): Promise<T> => {
    const prepare = options?.prepare;
    if (prepare === undefined || door.preparesParams === true) return door.rpc<T>(method, params, { ...options, signal });
    return door.rpc<T>(method, { ...params, ...(await prepare()) }, { signal });
  };
  const race = <T>(work: () => Promise<T>): Promise<T> => {
    if (signal.aborted) return Promise.reject(new Refused(stopped(signal)));
    return new Promise<T>((resolve, reject) => {
      const onAbort = (): void => reject(new Refused(stopped(signal)));
      signal.addEventListener('abort', onAbort, { once: true });
      work().then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
  };
  return {
    preparesParams: true,
    verifyGenesis: () => race(() => door.verifyGenesis()),
    rpc: <T>(method: string, params?: Record<string, unknown>, options?: DoorCallOptions) => race(() => forward<T>(method, params, options)),
  };
}

function stopped(signal: AbortSignal): StrRefusal {
  const timedOut = (signal.reason as { name?: unknown } | undefined)?.name === 'TimeoutError';
  return { ok: false, status: 503, reason: timedOut ? 'the site did not load in time; ask again shortly' : 'the load was cancelled' };
}

/** Whether the holder says it holds the anchored version whole. albedo.ts:203-210 */
function heldOf(answer: WireSpace, rootHex: string): 'held' | 'not-held' | 'unknown' {
  if (!Object.hasOwn(answer, 'held')) return 'unknown';
  const held = answer.held as { rootHex?: unknown; missing?: unknown; anchored?: unknown; withheld?: unknown } | null;
  if (held === null) return 'not-held';
  if (typeof held !== 'object' || held.withheld !== undefined) return 'unknown';
  const whole = held.rootHex === rootHex && held.anchored === true && Array.isArray(held.missing) && held.missing.length === 0;
  return whole ? 'held' : 'not-held';
}

/** The space both doors agree on, checked as Albedo checks it. albedo.ts:479-503 */
async function agreedSpace(chain: ResolverClient, holderDoor: ResolverClient, spaceId: string, domain: string, holder: string): Promise<{ rootHex: string; held: ReturnType<typeof heldOf> }> {
  const label = `the site of ${domain}, space ${spaceId}`;
  const [a, b] = await Promise.all([
    ask<WireSpace | null>(holderDoor, 'space', { spaceId }, 'the holder door'),
    ask<WireSpace | null>(chain, 'space', { spaceId }, 'the chain door'),
  ]);
  if (a === null && b === null) return refuseWith(404, `${domain} has published no site: ${label} does not exist on this chain`);
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return refuseWith(503, `the holder door and the chain door disagree about whether ${label} exists, so neither answer is used`);
  }
  for (const field of SPACE_FIELDS) {
    if (String(a[field]) !== String(b[field])) refuseWith(503, `the holder door and the chain door disagree about ${field} of ${label}, so neither answer is used`);
  }
  if (a.visibility !== 'public') refuseWith(409, `${label} is ${String(a.visibility)}, and only a public space is a site`);
  if (a.priceMinor !== '0') refuseWith(409, `${label} costs ${String(a.priceMinor)} minor ${String(a.token)} to read, and only a free space is a site`);
  if (a.creatorDomainProved !== true) refuseWith(409, `the creator of ${label} names ${String(a.creatorDomain)}, which is not proved as theirs on this chain`);
  if (typeof a.manifestRootHex !== 'string' || !ROOT_HEX.test(a.manifestRootHex)) {
    refuseWith(502, `the doors answered ${label} with no anchored root this reader can use`);
  }
  const creatorDomain = typeof a.creatorDomain === 'string' ? normaliseDomain(a.creatorDomain) : null;
  if (creatorDomain === null) refuseWith(409, `the creator domain of ${label} is not an STR.domain`);
  if (creatorDomain !== domain) refuseWith(409, `space ${spaceId} names ${String(creatorDomain)} as its creator domain and not ${domain}`); // albedo.ts:473-475
  // Not in Albedo, and implied by the two checks above on an honest door; asked anyway because it is free.
  if (a.creator !== holder) refuseWith(409, `space ${spaceId} was created by ${String(a.creator)} and not by ${domain}'s holder ${holder}`);
  return { rootHex: a.manifestRootHex as string, held: heldOf(a, a.manifestRootHex as string) };
}

interface Fetched { bundle: Uint8Array; epoch: number }

/** albedo-fetch.ts:63-118, with the Merkle check before every decryption. */
async function fetchBundle(
  holderDoor: ResolverClient, spaceId: string, rootHex: string, chainBinding: string,
  reader: EphemeralReader, maxBytes: number, concurrency: number,
): Promise<Fetched> {
  const bad = (reason: string): never => refuseWith(502, reason);
  // Signed when the door is about to send it, so no time waiting in a queue counts against the
  // access window (OORT_ACCESS_WINDOW_MS, strblkv1 src/hostless/oort.ts); signed afresh on a retry.
  const signed: DoorCallOptions = {
    prepare: async () => ({ request: await reader.sign({ spaceId, purpose: 'read', issuedAtMs: Date.now(), nonceHex: nonceHex() }, chainBinding) }),
  };

  const held = await ask<{ manifest?: unknown; missing?: unknown } | null>(holderDoor, 'spaceManifest', {}, 'the holder door', signed);
  if (held?.manifest === null || held?.manifest === undefined) refuseWith(503, `the holder holds no content for space ${spaceId} yet`); // :74
  if (Array.isArray(held!.missing) && held!.missing.length > 0) { // :75-77
    refuseWith(503, `the holder does not hold every chunk of space ${spaceId} yet (${held!.missing.length} missing)`);
  }
  const manifest = decodeWireManifest(held!.manifest); // :78
  if (manifest === null || manifest.spaceId !== spaceId) return bad(`the holder served something that is not a manifest of space ${spaceId}`); // :79
  if (manifest.chunkCount > chunkCountFor(maxBytes) || manifest.totalBytes > maxBytes) { // :80-82
    bad(`space ${spaceId} holds ${manifest.totalBytes} bytes in ${manifest.chunkCount} chunks, more than the ${maxBytes}-byte site limit`);
  }
  const verdict = await verifyManifest(manifest, rootHex); // :83-84
  if (!verdict.accepted) bad(`the holder served a manifest that is not what space ${spaceId} anchors: ${verdict.reason}`);

  const key = await publicSpaceKey(spaceId); // :86
  const frames: Uint8Array[] = new Array<Uint8Array>(manifest.chunkCount);
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    try {
      await lane();
    } catch (error) {
      failed = true; // the other lanes stop asking once one chunk is refused
      throw error;
    }
  };
  const lane = async (): Promise<void> => {
    while (!failed && next < manifest.chunkCount) {
      const index = next;
      next += 1;
      const served = await ask<{ chunk?: unknown; proof?: unknown } | null>(
        holderDoor, 'spaceChunk', { epoch: manifest.epoch, index }, 'the holder door', signed,
      ); // :89
      const chunk = decodeWireChunk(served?.chunk); // :90
      if (chunk === null) bad(`chunk ${index} of space ${spaceId} was refused: it is not a sealed chunk`);
      const proof = decodeWireProof(served?.proof); // roche.ts:987, stricter than albedo-fetch.ts:92 (any array, mapped with String)
      if (proof === null) bad(`chunk ${index} of space ${spaceId} was refused: its Merkle path is not a list of digests`);
      // Checked against the root the chain anchors, and only then opened. albedo-fetch.ts:93-94
      const belongs = await verifyChunkAgainstRoot(chunk!, proof!, index, rootHex, manifest); // :95-96
      if (!belongs.accepted) bad(`chunk ${index} of space ${spaceId} was refused: ${belongs.reason}`);
      try {
        frames[index] = await openChunk(chunk!, key); // :97-101
      } catch {
        bad(`chunk ${index} of space ${spaceId} was refused: it does not open under the public key, so the space is not public content`);
      }
    }
  };
  const lanes = Math.max(1, Math.min(concurrency, 8, manifest.chunkCount));
  await Promise.all(Array.from({ length: lanes }, () => worker()));

  let bundle: Uint8Array;
  try {
    bundle = reassemble(frames, manifest); // :104-108
  } catch (error) {
    return bad(`space ${spaceId} did not reassemble: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { bundle: new Uint8Array(bundle), epoch: manifest.epoch }; // :111 right-sized copy
}

async function loadOrThrow(client: ResolverClient, holderDoor: ResolverClient, input: string, maxBytes: number, concurrency: number): Promise<VerifiedSite> {
  // PLAN.md rule 2: both doors pinned to Asgard's genesis (each client checks its own pin), and to each other.
  const [chainGenesis, holderGenesis] = await Promise.all([
    client.verifyGenesis().catch((error: unknown) => { throw new Refused(doorFailure('genesis at the chain door', error)); }),
    holderDoor.verifyGenesis().catch((error: unknown) => { throw new Refused(doorFailure('genesis at the holder door', error)); }),
  ]);
  if (chainGenesis.genesisHashHex !== holderGenesis.genesisHashHex || chainGenesis.chainBinding !== holderGenesis.chainBinding) {
    refuseWith(502, 'the holder door and the chain door follow different chains');
  }

  const name = await resolveName(client, input);
  if (!name.ok) throw new Refused(name);
  // albedo.ts:427-437 (`both`) asks every question of both nodes; the holder door must agree on the name too.
  const seen = await holderAndProof(holderDoor, name.domain, 'the holder door');
  if (seen.holder !== name.holder || seen.proved !== name.domain) {
    refuseWith(503, `the holder door and the chain door disagree about who holds ${name.domain}, so neither answer is used`);
  }

  const space = await agreedSpace(client, holderDoor, name.spaceId, name.domain, name.holder);
  if (space.held === 'not-held') refuseWith(503, `the holder does not hold every chunk of the site of ${name.domain} yet`); // albedo.ts:607-611

  const reader = await ephemeralReader();
  const { bundle, epoch } = await fetchBundle(holderDoor, name.spaceId, space.rootHex, holderGenesis.chainBinding, reader, maxBytes, concurrency);
  let site;
  try {
    site = await unpackCorona(bundle, maxBytes); // albedo-fetch.ts:112-116
  } catch (error) {
    if (error instanceof CoronaRefusal) refuseWith(502, `space ${name.spaceId} holds content that is not a hostless site bundle: ${error.message}`);
    throw error;
  }
  const files: SiteFile[] = site.entries.map((entry) => Object.freeze({ path: entry.path, type: entry.type, length: entry.length, sha256: entry.sha256 }));
  const byPath = new Map(files.map((file) => [file.path, file] as const));
  return Object.freeze({
    domain: name.domain,
    holder: name.holder,
    proved: true as const,
    spaceId: name.spaceId,
    manifestRootHex: space.rootHex,
    epoch,
    genesisHashHex: holderGenesis.genesisHashHex,
    chainBinding: holderGenesis.chainBinding,
    bundleBytes: bundle.length,
    bundleSha256: await sha256Hex(bundle),
    files: Object.freeze(files),
    verifiedAtMs: Date.now(),
    entry: (path: string) => byPath.get(path),
    bytes: (path: string) => (byPath.has(path) ? site.bytes(path) : undefined),
  });
}

/** loadSite with the holder door given. The package entry supplies the courier by default. */
export async function loadSiteWith(
  client: ResolverClient,
  domain: string,
  opts: LoadSiteOptions & { holder: ResolverClient },
): Promise<{ ok: true; site: VerifiedSite } | StrRefusal> {
  const maxBytes = Math.min(
    typeof opts.maxBytes === 'number' && Number.isSafeInteger(opts.maxBytes) && opts.maxBytes > 0 ? opts.maxBytes : CORONA_MAX_BUNDLE_BYTES,
    CORONA_MAX_BUNDLE_BYTES,
  );
  const timeoutMs = typeof opts.timeoutMs === 'number' && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;
  const signals = [AbortSignal.timeout(timeoutMs), ...(opts.signal === undefined ? [] : [opts.signal])];
  const signal = AbortSignal.any(signals);
  const concurrency = typeof opts.concurrency === 'number' && opts.concurrency > 0 ? Math.floor(opts.concurrency) : 4;
  try {
    const site = await loadOrThrow(guarded(client, signal), guarded(opts.holder, signal), domain, maxBytes, concurrency);
    return { ok: true, site };
  } catch (error) {
    if (signal.aborted && !(error instanceof Refused)) return stopped(signal);
    return doorFailure('loading the site', error);
  }
}
