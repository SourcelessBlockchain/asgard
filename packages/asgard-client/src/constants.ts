// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The fixed facts about the Asgard mainnet, as PLAN.md's table states them (checked live
 * 2026-11-19).
 *
 * URLs carry no trailing slash except `talkUrl`, which is a page and is written as the page is.
 * `apiUrl` is the origin of the read REST door: every route on it starts with `/v1/`, which is
 * what {@link AsgardClient.rest} takes. `hostlessGatewayUrl` is a base: a site is
 * `${hostlessGatewayUrl}/STR.<name>/<path>`, and its DNS record is still pending.
 *
 * `courierUrl` is the STR.talk courier, which is also the hostless holder door (`spaceManifest`,
 * `spaceChunk`). It is the courier's JSON-RPC endpoint on port 443, a path on the wallet host: the
 * same courier also answers on `https://rpc.xplstr.org:8443`, but many networks (VPNs, offices,
 * hotels) block or slow port 8443, so 443 is the default (checked live 2026-11-30: the same
 * genesis and the same `spaceManifest` answer on both, CORS `*`).
 */
export interface AsgardFacts {
  readonly chainId: 1313;
  readonly genesisHashHex: string;
  readonly rpcUrl: string;
  readonly courierUrl: string;
  readonly apiUrl: string;
  readonly walletUrl: string;
  readonly explorerUrl: string;
  readonly talkUrl: string;
  readonly hostlessGatewayUrl: string;
}

export const ASGARD: AsgardFacts = Object.freeze({
  chainId: 1313,
  genesisHashHex: '1cf8655125cc1bbbc0ca06a491f53775499785c349b4d0f5748d5ea170e517bf',
  rpcUrl: 'https://rpc.xplstr.org',
  courierUrl: 'https://wallet.xplstr.org/talk/rpc',
  apiUrl: 'https://api.xplstr.org',
  walletUrl: 'https://wallet.xplstr.org',
  explorerUrl: 'https://xplorer.xplstr.org',
  talkUrl: 'https://wallet.xplstr.org/talk/',
  hostlessGatewayUrl: 'https://hostless.xplstr.org',
} as const);

/** The decimals of every Asgard token except WNFT, which has none. */
export const DEFAULT_DECIMALS = 13;

/** The largest run `blockRange` answers with, whatever is asked (the node's bound). */
export const MAX_BLOCK_RANGE = 50;

/**
 * The most calls one JSON-RPC batch may carry (Iris's `IRIS_MAX_BATCH`). Iris charges every call
 * in a batch its own read, so a batch saves requests and round trips, not budget.
 */
export const MAX_RPC_BATCH = 20;

/** How long one request may take before it is abandoned, unless a client says otherwise. */
export const DEFAULT_TIMEOUT_MS = 15_000;
