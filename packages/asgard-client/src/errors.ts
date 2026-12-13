// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * Why a call to Asgard did not produce a value.
 *
 *  - `genesis-mismatch` the endpoint is not Asgard (or not the chain this client was pinned to).
 *    Sticky: every later call on the same client refuses with it too.
 *  - `rpc`        the node answered with a JSON-RPC error. `detail` is {@link RpcErrorDetail}.
 *  - `http`       the endpoint answered a status outside 2xx. `detail` is {@link HttpErrorDetail}.
 *  - `timeout`    no whole answer inside the client's `timeoutMs`.
 *  - `shape`      the answer was not JSON, not JSON-RPC, carried the wrong id, or lacked a field
 *    this client checks before handing a value on.
 *  - `unavailable` the request could not be made at all (network down, DNS, CORS, redirect
 *    refused). Nothing was learned from the chain.
 */
export type AsgardErrorCode = 'genesis-mismatch' | 'rpc' | 'http' | 'timeout' | 'shape' | 'unavailable';

/** `detail` of an `rpc` error: the node's own code, message and data, passed through untouched. */
export interface RpcErrorDetail {
  code: number;
  message: string;
  data?: unknown;
  method: string;
}

/** `detail` of an `http` error. `body` is at most the first 500 characters. */
export interface HttpErrorDetail {
  status: number;
  url: string;
  body: string;
  /** The JSON-RPC error inside the body, when the body carried one (Iris answers 429 that way). */
  rpcError?: { code: number; message: string; data?: unknown };
  /** The `retry-after` header, verbatim, when the endpoint sent one. */
  retryAfter?: string;
  /**
   * The wait the door wrote in its body, in milliseconds: Iris in `error.data.retryAfterMs`, Heidrun
   * in `retryAfterMs`. A browser on another origin cannot read the `retry-after` header of either.
   */
  retryAfterMs?: number;
}

export class AsgardError extends Error {
  readonly code: AsgardErrorCode;
  readonly detail?: unknown;

  constructor(code: AsgardErrorCode, message: string, detail?: unknown) {
    super(message);
    this.name = 'AsgardError';
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}

/** The node's JSON-RPC error code, when `error` is an `rpc` AsgardError; otherwise undefined. */
export function rpcErrorCode(error: unknown): number | undefined {
  if (!(error instanceof AsgardError) || error.code !== 'rpc') return undefined;
  const code = (error.detail as Partial<RpcErrorDetail> | undefined)?.code;
  return typeof code === 'number' ? code : undefined;
}

/** The HTTP status, when `error` is an `http` AsgardError; otherwise undefined. */
export function httpStatus(error: unknown): number | undefined {
  if (!(error instanceof AsgardError) || error.code !== 'http') return undefined;
  const status = (error.detail as Partial<HttpErrorDetail> | undefined)?.status;
  return typeof status === 'number' ? status : undefined;
}

/** Iris's JSON-RPC codes (src/network/iris.ts `IRIS_ERROR`). */
export const RPC_ERROR = Object.freeze({
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  /** Rate limited. `data.retryAfterMs` says when. A wait, never a ban. */
  rateLimited: -32000,
  /** The chain or runtime refused a record, and said why. */
  refused: -32001,
  /** The record fits no block at all; retrying will not help. */
  tooLarge: -32002,
} as const);
