// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The answers, typed from the chain's own declarations (strblkv1 `src/core/rpc.ts`,
 * `src/identity/fjolsvith.ts`) and checked against live Asgard answers on 2026-11-19.
 *
 * Every amount, height and nonce is a decimal STRING, because a figure past 2^53 is wrong as a
 * JSON number. A field marked required is checked by this client before the value is handed on;
 * a field marked optional may be absent from a node's answer and must be shown as "not available"
 * when it is, never filled in.
 */

/** A value the node measured, or the reason it could not. */
export type Measured<T> = { status: 'known'; value: T } | { status: 'unknown'; reason: string };

/** `getStatus`. */
export interface ChainStatus {
  chainId: number;
  /** Decimal string. */
  chainHeight: string;
  latestBlockHashHex: string;
  /** The head block's own stamp (chain time). */
  headProducedAtMs: number;
  /** Against the answering node's clock, so a local reading. */
  secondsSinceHead: number;
  /** Seats on the validator roll at the head: the answer to "how many validators". */
  seatsOnRoll: number;
  nativeSymbol?: string;
  pendingTransactions?: number;
  /** A process-local note, not the roll. `null` is "this process keeps none", not zero. */
  activeValidators?: number | null;
  tokenCount?: number;
  rpcEndpoints?: number | null;
  /** Why each `null` above is null, keyed by field. */
  unknownReasons?: Record<string, string>;
  submissionReach?: Measured<'network'>;
  finalityConflict?: unknown | null;
  finalityConflictHistory?: unknown | null;
  finalityBacking?: FinalityBacking;
  competingBranchWon?: unknown | null;
}

export interface FinalityBacking {
  depthLine: string;
  irreversibleLine: string;
  backed: boolean;
  quorumCount?: number | null;
  quorumThreshold?: number;
  seats?: number;
  retention?: string;
  detail?: string;
}

/** One ledger of `balances`. All amounts are minor units, as decimal strings. */
export interface LedgerBalance {
  /** `STR`, `CCOS`, `WSTR`, `ARSS`, `STR_USD`, `WNFT`, `ESTR` on Asgard today. */
  token: string;
  /** Everything credited, locked included. */
  balanceMinor: string;
  /** What may be spent now. */
  availableMinor: string;
  /** Locked; on STR this is the domain lock. */
  lockedMinor: string;
  /** Whether a holder may move it at all (WNFT: false). */
  transferable: boolean;
  restriction?: string;
  requiresPurpose?: 'financial';
}

/** `balances`. All seven ledgers, always; a ledger holding nothing is `"0"`, not absent. */
export interface Balances {
  address: string;
  ledgers: LedgerBalance[];
  /** Decimal strings. */
  settledNonce: string;
  nextNonce: string;
}

/** `nonce`. `queued` is a count the node answers as a number; it is given here as a string. */
export interface Nonce {
  address: string;
  settled: string;
  next: string;
  queued: string;
}

/** `transaction` phases. `unknown` is NOT `rejected`: it says nothing about whether it happened. */
export type TxPhase = 'queued' | 'settled' | 'final' | 'diverged' | 'abandoned' | 'unknown';

export const TX_PHASES: readonly TxPhase[] = Object.freeze(
  ['queued', 'settled', 'final', 'diverged', 'abandoned', 'unknown'] as const,
);

export interface TxLookup {
  scope: 'out-of-window' | 'whole-chain';
  scannedBlocks: number;
  fromHeight: string;
  toHeight: string;
  hint: string;
  index?: unknown;
}

/** `transaction`. */
export interface TxStatus {
  txId: string;
  /** One of TX_PHASES, or a later chain phase passed through; it is never a reason to act on value. */
  phase: TxPhase | (string & {});
  /** Deprecated by the chain for value decisions; read `safeForValue`. */
  settledForGood: boolean;
  /** The exact words for a UI. */
  render: string;
  /** The boolean a payee shipping goods acts on. Absent means not safe. */
  safeForValue?: boolean;
  finalityBasis?: 'depth' | 'signatures' | string;
  valueDepth?: number;
  /** Anything but an explicit `true` reads as false. */
  contested?: boolean;
  foundIn?: 'scan-window' | 'transaction-index' | string;
  /** Only on `unknown`: how much the lookup searched. */
  lookup?: TxLookup;
  confirmations?: Measured<number>;
  finalityCertificate?: unknown;
  blockHashHex?: string;
  /** Decimal string. */
  height?: string;
  reason?: string;
}

/** The `standing` field of `findDomain`. */
export type DomainStandingKind = 'invalid' | 'available' | 'booked' | 'held' | 'cooldown' | 'barred';

export const DOMAIN_STANDINGS: readonly DomainStandingKind[] = Object.freeze(
  ['invalid', 'available', 'booked', 'held', 'cooldown', 'barred'] as const,
);

/**
 * `findDomain`: the whole standing of a name. A site or a sign-in may trust a name only when
 * `standing === 'held' && proved === true` and `holder` is an address.
 */
export interface DomainStanding {
  /** Exactly as asked. */
  asked?: string;
  /** Folded, as the chain holds it (`STR.` plus the lower-cased label). */
  domain: string;
  /** One of DOMAIN_STANDINGS, or a later chain standing passed through; only `'held'` is held. */
  standing: DomainStandingKind | (string & {});
  /** One sentence a client may print. */
  summary: string;
  /** `null` for a name nobody holds. */
  holder: string | null;
  /** True only for a proved name. */
  proved: boolean;
  takeable?: boolean | null;
  helgrindRefusal?: string | null;
  genesis?: boolean;
  wnftId?: string | null;
  /** Decimal string of minor STR, or null when there is no wNFT. */
  lockedMinor?: string | null;
  role?: 'master' | 'slave' | null;
  burn?: unknown | null;
  relinquished?: {
    by: string; atMs: number; height: string; lapseEligibleAtMs: number; lapseRemainingMs: number;
  } | null;
  /** The chain clock the verdict was decided against. */
  asOfMs?: number;
  suggestions?: { domain: string; reason: string; takeable: boolean }[];
}

/** `domainOf`: the proved STR.domain an address holds, or `null`. */
export interface DomainOf {
  address: string;
  domain: string | null;
}

/** `blockRange`. `nextHeight` is where to ask from next, or `null` at the head. */
export interface BlockRange {
  blocks: unknown[];
  nextHeight: string | null;
}

/** `genesis`, after it has been checked against the pin. */
export interface GenesisInfo {
  chainId: number;
  genesisHashHex: string;
  chainBinding: string;
}
