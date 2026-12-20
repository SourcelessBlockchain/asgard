// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { AsgardError } from './errors.js';
import {
  type Balances, type BlockRange, type ChainStatus, type DomainOf,
  type DomainStanding, type Nonce, type TxStatus,
} from './types.js';

/**
 * The checks an answer passes before it is typed as one. Each checks the fields its type marks
 * required and leaves the rest as the node sent them; a failure is an `AsgardError('shape')`
 * naming the method and the field, never a value with a hole in it.
 */

type Rec = Record<string, unknown>;

const DECIMAL = /^\d+$/;
const SIGNED_DECIMAL = /^-?\d+$/;

function fail(method: string, field: string, value: unknown): never {
  const shown = JSON.stringify(value === undefined ? null : value) ?? String(value);
  throw new AsgardError('shape', `${method}: the answer's ${field} is not what the chain sends (${shown.slice(0, 120)})`, {
    method, field,
  });
}

export function record(method: string, value: unknown, field = 'result'): Rec {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(method, field, value);
  return value as Rec;
}

function str(method: string, o: Rec, field: string): string {
  const v = o[field];
  if (typeof v !== 'string') fail(method, field, v);
  return v;
}

function decimal(method: string, o: Rec, field: string, pattern = DECIMAL): string {
  const v = o[field];
  if (typeof v !== 'string' || !pattern.test(v)) fail(method, field, v);
  return v;
}

function num(method: string, o: Rec, field: string): number {
  const v = o[field];
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(method, field, v);
  return v;
}

function bool(method: string, o: Rec, field: string): boolean {
  const v = o[field];
  if (typeof v !== 'boolean') fail(method, field, v);
  return v;
}

function count(method: string, o: Rec, field: string): number {
  const v = o[field];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) fail(method, field, v);
  return v;
}

function optional(method: string, o: Rec, field: string, check: (m: string, o: Rec, f: string) => unknown): void {
  if (o[field] !== undefined) check(method, o, field);
}

/**
 * `getStatus.finalityBacking`: the two lines are decimal strings and `-1` means "no line", `backed`
 * is a boolean. A reorganisation is refused only below `irreversibleLine`; depth alone backs nothing.
 */
function checkFinalityBacking(method: string, b: Rec): void {
  const m = `${method}.finalityBacking`;
  decimal(m, b, 'depthLine', SIGNED_DECIMAL);
  decimal(m, b, 'irreversibleLine', SIGNED_DECIMAL);
  const backed = bool(m, b, 'backed');
  // The node calls a line backed only when the irreversible line covers the depth line.
  if (backed && (BigInt(b.depthLine as string) < 0n || BigInt(b.irreversibleLine as string) < BigInt(b.depthLine as string))) {
    fail(m, 'backed', backed);
  }
  if (b.quorumCount !== undefined && b.quorumCount !== null) count(m, b, 'quorumCount');
  optional(m, b, 'quorumThreshold', count);
  optional(m, b, 'seats', count);
  optional(m, b, 'retention', str);
  optional(m, b, 'detail', str);
}

function strOrNull(method: string, o: Rec, field: string): string | null {
  const v = o[field];
  if (v !== null && typeof v !== 'string') fail(method, field, v);
  return v;
}

export function checkStatus(value: unknown): ChainStatus {
  const m = 'getStatus';
  const o = record(m, value);
  num(m, o, 'chainId');
  decimal(m, o, 'chainHeight');
  str(m, o, 'latestBlockHashHex');
  num(m, o, 'headProducedAtMs');
  num(m, o, 'secondsSinceHead');
  num(m, o, 'seatsOnRoll');
  if (o.finalityBacking !== undefined) checkFinalityBacking(m, record(m, o.finalityBacking, 'finalityBacking'));
  return o as unknown as ChainStatus;
}

export function checkBalances(value: unknown): Balances {
  const m = 'balances';
  const o = record(m, value);
  str(m, o, 'address');
  const ledgers = o.ledgers;
  if (!Array.isArray(ledgers)) fail(m, 'ledgers', ledgers);
  ledgers.forEach((entry, i) => {
    const l = record(m, entry, `ledgers[${i}]`);
    str(m, l, 'token');
    decimal(m, l, 'balanceMinor', SIGNED_DECIMAL);
    decimal(m, l, 'availableMinor', SIGNED_DECIMAL);
    decimal(m, l, 'lockedMinor', SIGNED_DECIMAL);
    bool(m, l, 'transferable');
  });
  decimal(m, o, 'settledNonce');
  decimal(m, o, 'nextNonce');
  return o as unknown as Balances;
}

export function checkNonce(value: unknown): Nonce {
  const m = 'nonce';
  const o = record(m, value);
  const queued = o.queued;
  if (!((typeof queued === 'number' && Number.isSafeInteger(queued) && queued >= 0)
    || (typeof queued === 'string' && DECIMAL.test(queued)))) {
    fail(m, 'queued', queued);
  }
  return {
    address: str(m, o, 'address'),
    settled: decimal(m, o, 'settled'),
    next: decimal(m, o, 'next'),
    queued: String(queued),
  };
}

/** A field from an open list (TX_PHASES, DOMAIN_STANDINGS): any non-empty string, at most 64 characters. */
function openString(m: string, o: Record<string, unknown>, key: string): string {
  const v = o[key];
  if (typeof v !== 'string' || v === '' || v.length > 64) fail(m, key, v);
  return v as string;
}

export function checkTransaction(value: unknown): TxStatus {
  const m = 'transaction';
  const o = record(m, value);
  str(m, o, 'txId');
  // A phase outside TX_PHASES passes through as a string: a new chain phase must not hide the
  // whole answer. Only a known phase means what TX_PHASES documents; `safeForValue` decides value.
  openString(m, o, 'phase');
  bool(m, o, 'settledForGood');
  str(m, o, 'render');
  if (o.height !== undefined) decimal(m, o, 'height');
  // The fields a value decision reads are held to their types when present: a `"false"` string
  // must not pass a truthiness test as true, and a depth must be a count.
  if (o.safeForValue !== undefined) bool(m, o, 'safeForValue');
  // The node sets safeForValue only on an answer that is also settledForGood.
  if (o.safeForValue === true && o.settledForGood !== true) fail(m, 'safeForValue', o.safeForValue);
  if (o.contested !== undefined) bool(m, o, 'contested');
  if (o.valueDepth !== undefined) count(m, o, 'valueDepth');
  if (o.finalityBasis !== undefined) str(m, o, 'finalityBasis');
  if (o.blockHashHex !== undefined) str(m, o, 'blockHashHex');
  return o as unknown as TxStatus;
}

export function checkDomain(value: unknown): DomainStanding {
  const m = 'findDomain';
  const o = record(m, value);
  str(m, o, 'domain');
  // A standing outside DOMAIN_STANDINGS passes through as a string. It is never 'held', and a name
  // is trusted only on `standing === 'held' && proved`, so an unknown standing trusts nothing.
  openString(m, o, 'standing');
  str(m, o, 'summary');
  strOrNull(m, o, 'holder');
  bool(m, o, 'proved');
  return o as unknown as DomainStanding;
}

export function checkDomainOf(value: unknown): DomainOf {
  const m = 'domainOf';
  const o = record(m, value);
  str(m, o, 'address');
  strOrNull(m, o, 'domain');
  return o as unknown as DomainOf;
}

export function checkBlockRange(value: unknown): BlockRange {
  const m = 'blockRange';
  const o = record(m, value);
  if (!Array.isArray(o.blocks)) fail(m, 'blocks', o.blocks);
  const next = o.nextHeight;
  if (next !== null && !(typeof next === 'string' && DECIMAL.test(next))) fail(m, 'nextHeight', next);
  return o as unknown as BlockRange;
}
