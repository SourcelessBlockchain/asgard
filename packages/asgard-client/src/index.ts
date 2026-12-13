// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * `@str4tus/asgard-client`: a typed, genesis-pinned, read-only client for the Asgard mainnet's
 * JSON-RPC door (Iris) and read REST door (Heidrun). WebCrypto and `fetch` only; the one
 * dependency is the workspace SDK, for the address checksum.
 */

export { ASGARD, DEFAULT_DECIMALS, DEFAULT_TIMEOUT_MS, MAX_BLOCK_RANGE, MAX_RPC_BATCH, type AsgardFacts } from './constants.js';
export { DEFAULT_MAX_RESPONSE_BYTES } from './transport.js';
export {
  AsgardError, RPC_ERROR, httpStatus, rpcErrorCode,
  type AsgardErrorCode, type HttpErrorDetail, type RpcErrorDetail,
} from './errors.js';
export { AsgardClient, type AsgardClientOptions, type ReadOutcome, type RpcCall, type RpcOutcome } from './client.js';
export { formatMinor } from './format.js';
export { isAddress, isAddressAsync } from './address.js';
export { normaliseStrName, strAddress, strAddressProblem, strIdentifierOf, strIdentifierProblem } from './names.js';
export {
  DOMAIN_STANDINGS, TX_PHASES,
  type Balances, type BlockRange, type ChainStatus, type DomainOf, type DomainStanding,
  type DomainStandingKind, type FinalityBacking, type GenesisInfo, type LedgerBalance, type Measured,
  type Nonce, type TxLookup, type TxPhase, type TxStatus,
} from './types.js';
