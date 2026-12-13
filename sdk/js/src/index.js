// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The SourceLess client SDK for JavaScript. One entry point, zero dependencies.
 *
 *  - `crypto` derives keys and signs. **It has no network call in it** and must never gain one: a
 *    crypto module that also talked to a node would be one refactor away from being a crypto
 *    module that sends a key to a node.
 *  - `records` folds the payloads for the record kinds that are not a transfer - a domain claim,
 *    a domain proof, a key rotation, a delegation, a contract authorization.
 *  - `Client` is the JSON-RPC door, and every write on it signs locally.
 *  - `BlockFollower` is the block-following loop an indexer would otherwise write itself, wrongly,
 *    six ways.
 *  - `verifiedFetch` reads a public free hostless space and returns it only when every chunk verified
 *    against a root from the caller or two chain doors, never from the keeper that served it. `hostless`
 *    and `corona` are the ports it is made of.
 *
 * Nothing here is inside the state transition, the block validation path or the mempool. A client
 * library cannot make a consensus rule wrong; it can only be wrong about what the consensus rule
 * already decided, which is what `spec/conformance-vectors.json` exists to prevent.
 *
 *     import { Client } from '@sourceless/sdk';
 *
 *     const node = new Client('https://rpc.xplstr.org', {
 *       expectGenesisHashHex: '1cf8655125cc1bbbc0ca06a491f53775499785c349b4d0f5748d5ea170e517bf',
 *     });
 *     await node.network();   // stops here unless the node is on that chain
 *     console.log(await node.height(), await node.domainHolder('STR.liam'));
 *
 * Reading needs no key. Signing does, and it happens on this machine: see the README.
 *
 * Every derivation is asynchronous because WebCrypto is. That is the shape of having no
 * dependencies rather than a choice - see the note at the top of `crypto.js`.
 */

export * as crypto from './crypto.js';
export * as records from './records.js';
export * as hostless from './hostless.js';
export * as corona from './corona.js';

export {
  Client, MethodNotFound, RpcError, NotDelivered, OutcomeUnknown, NonceConflict,
  RecordsRootMismatch, METHODS, DEFAULT_ENDPOINT, MAX_BLOCK_RANGE, MAX_SPACE_ROWS,
} from './client.js';
export {
  BlockFollower, BlockHashMismatch, BlockOutOfSequence, ReorganisationDetected,
} from './follower.js';
export { MnemonicError } from './crypto.js';
export {
  VerifiedFetchError, VERIFIED_FETCH_CHECKS, anchoredRoot, verifiedFetch, verifiedFetchSite,
} from './verified-fetch.js';
export { WORDLIST } from './wordlist.js';
