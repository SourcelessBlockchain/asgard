// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * A node-shaped `fetch` and the response bodies a real node answers with.
 *
 * NOT a `*.test.mjs` file, and that matters: Node's test runner registers every `describe` in
 * every file it loads, so a test file importing another test file runs its suites twice and
 * reports a count nobody can reconcile. This was 40 tests in a 12-test file before the fixtures
 * moved here.
 *
 * The bodies below were captured from a live node - chain id 31337 - and are pasted rather than
 * invented, so what the tests assert is what a node actually says.
 */

/** Captured from the live node, 2026-09-17. */
export const LIVE_GENESIS = '8ee28b94b15c1db6cfb7e052d2ade53b5e1a8be5d8698e17a679f4b567a576ea';
export const LIVE_ADDRESS = 'zk13str_e052bc2e1ed3df39388848f2ded8e3fca981a046_a749';

export const CAPTURED = {
  genesis: {
    genesisHashHex: LIVE_GENESIS,
    chainId: 31337,
    chainBinding: LIVE_GENESIS,
    identityChainBinding: LIVE_GENESIS,
  },
  getStatus: {
    chainId: 31337,
    nativeSymbol: 'STR',
    // A decimal STRING. Every height and every amount on this wire is one, because JSON has no
    // arbitrary-precision integer, and a client that read it as a number would be wrong in the
    // last digits long before the chain was.
    chainHeight: '571',
    pendingTransactions: 0,
    latestBlockHashHex: '41909956b147263e2f0473092c48099b5aaa36458bf4402e0acf8dd18bbb2755',
    submissionReach: { status: 'known', value: 'network' },
  },
  nonce: { address: LIVE_ADDRESS, settled: '0', next: '0', queued: 0 },
  domainHolder: { domain: 'STR.alex', holder: null },
  // Not captured: shaped as `src/network/iris.ts` answers `domainOf` and `balances`. An unnamed
  // account with nothing available, so `send` asks both and the chain's naming does not apply.
  domainOf: { address: LIVE_ADDRESS, domain: null },
  balances: {
    address: LIVE_ADDRESS,
    ledgers: [{ token: 'STR', balanceMinor: '0', availableMinor: '0', lockedMinor: '0', transferable: true }],
    settledNonce: '0',
    nextNonce: '0',
  },
  contractNonce: { caller: LIVE_ADDRESS, nonce: '0' },
  wnftSequence: { wnftId: 'x', sequence: 0 },
  accountAuthority: {
    address: LIVE_ADDRESS, liveAddress: LIVE_ADDRESS, retired: false,
    successor: null, rotationIndex: 0, retiredAtHeight: null, lastRefusal: null,
  },
  submitTransaction: { txId: 'x', status: 'accepted' },
  allocateDomain: { claim: 'x', status: 'accepted' },
  submitRegistration: { domain: 'STR.x', status: 'accepted' },
  submitGefjon: { status: 'accepted' },
  submitKeyRotation: { status: 'accepted' },
  callContract: { status: 'accepted' },
};

/**
 * A node-shaped `fetch`, answering from the test's own table. No socket, no state, no clock.
 *
 * `sent` is the list of request bodies, which is what the assertions about what LEAVES a client
 * are made against - the only way to be sure a private key is not in them is to look.
 */
export function stubFetch(table, { routes = {}, status = 200, raw } = {}) {
  const sent = [];
  const fetch = async (url, init) => {
    if (!init || init.method !== 'POST') {
      const body = routes[new URL(url).pathname];
      if (body === undefined) return new Response('not found', { status: 404 });
      return new Response(JSON.stringify(body), { status: 200 });
    }
    const request = JSON.parse(init.body);
    sent.push(request);
    if (raw !== undefined) return new Response(raw, { status });
    const method = request.method;
    if (!(method in table)) {
      return new Response(JSON.stringify({
        jsonrpc: '2.0',
        id: request.id,
        error: {
          code: -32601,
          message: `there is no method '${method}' on this endpoint`,
          data: { methods: Object.keys(table).sort() },
        },
      }), { status });
    }
    const value = table[method];
    return new Response(JSON.stringify({
      jsonrpc: '2.0',
      id: request.id,
      result: typeof value === 'function' ? value(request) : value,
    }), { status });
  };
  return { fetch, sent };
}

