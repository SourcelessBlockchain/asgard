// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The shapes shared across the resolver.
 *
 * Status codes, one meaning each:
 *  - 400 the URL, name or path is malformed, or a path tries to leave the site;
 *  - 404 nobody holds the name, the site space does not exist, or the site holds no such file;
 *  - 409 the chain's answers do not make this name an openable site: held but not proved, a space
 *        whose creator or creator domain is not this name's proved holder, a space that is not
 *        public or not free;
 *  - 451 reserved for an operator withholding (Albedo's use, albedo.ts:375); this package never
 *        withholds on its own;
 *  - 502 a door answered something that fails verification: another chain, a manifest or chunk
 *        that is not what the chain anchored, a bundle that breaks the format;
 *  - 503 a door could not answer, two doors disagree, the holder does not hold the content yet, or
 *        the load timed out or was cancelled.
 */
export type StrRefusal = { ok: false; status: 400 | 404 | 409 | 451 | 502 | 503; reason: string };

export const refusal = (status: StrRefusal['status'], reason: string): StrRefusal => ({ ok: false, status, reason });

/** Thrown internally and turned into a returned StrRefusal at the public boundary. */
export class Refused extends Error {
  constructor(readonly refusal: StrRefusal) {
    super(refusal.reason);
  }
}

export function refuseWith(status: StrRefusal['status'], reason: string): never {
  throw new Refused(refusal(status, reason));
}

/**
 * Per-call options a door wrapper may understand. A plain door ignores them, which is why the
 * resolver only hands `prepare` to a door whose `preparesParams` is true and runs it itself
 * otherwise.
 */
export interface DoorCallOptions {
  /** The load's signal: a call whose load has aborted is not sent, and rejects with its reason. */
  signal?: AbortSignal;
  /**
   * Parameters made just before each send and merged over `params`: a signed access request,
   * whose freshness window must not be spent waiting in a queue. Run again on a retry.
   */
  prepare?: () => Promise<Record<string, unknown>>;
}

/**
 * What the resolver needs from a door: the two methods of `@str4tus/asgard-client`'s
 * `AsgardClient` it calls. An `AsgardClient` satisfies this as it stands (PLAN.md section A).
 */
export interface ResolverClient {
  verifyGenesis(): Promise<{ chainId: number; genesisHashHex: string; chainBinding: string }>;
  rpc<T = unknown>(method: string, params?: Record<string, unknown>, options?: DoorCallOptions): Promise<T>;
  /** True when `rpc` honours `DoorCallOptions.prepare` itself (serialDoor does). */
  readonly preparesParams?: boolean;
}

/** One file of a verified site, as the bundle index records it. */
export interface SiteFile {
  readonly path: string;
  readonly type: string;
  readonly length: number;
  readonly sha256: string;
}

/**
 * One version of one hostless site, every byte verified: the manifest and each chunk against the
 * root the chain anchors, the bundle against its own format, each file against its sha256.
 */
export interface VerifiedSite {
  readonly domain: string;
  /** The proved holder of the name, which is also the space's creator. */
  readonly holder: string;
  readonly proved: true;
  readonly spaceId: string;
  /** The root both doors say the chain anchors for this space; every chunk folded to it. */
  readonly manifestRootHex: string;
  readonly epoch: number;
  readonly genesisHashHex: string;
  readonly chainBinding: string;
  /** Byte length of the unpacked bundle, and its sha256. */
  readonly bundleBytes: number;
  readonly bundleSha256: string;
  readonly files: readonly SiteFile[];
  readonly verifiedAtMs: number;
  entry(path: string): SiteFile | undefined;
  bytes(path: string): Uint8Array | undefined;
}
