// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * Read-only smoke test against the live Asgard mainnet. Runs only with STR4TUS_LIVE=1.
 * Six reads; nothing is submitted.
 */

import { describe, expect, it } from 'vitest';
import { ASGARD, AsgardClient, formatMinor, isAddress } from '../src/index.js';

const live = process.env.STR4TUS_LIVE === '1';

describe.skipIf(!live)('live Asgard (read-only)', () => {
  const client = new AsgardClient({ timeoutMs: 20_000 });

  it('pins the genesis', async () => {
    const genesis = await client.verifyGenesis();
    expect(genesis).toEqual({ chainId: 1313, genesisHashHex: ASGARD.genesisHashHex, chainBinding: ASGARD.genesisHashHex });
  });

  it('reads the status', async () => {
    const status = await client.status();
    expect(status.chainId).toBe(1313);
    expect(BigInt(status.chainHeight)).toBeGreaterThan(0n);
    console.info(`live: height ${status.chainHeight}, head ${status.secondsSinceHead}s old, ${status.seatsOnRoll} seats on the roll`);
  });

  it('finds STR.liam held and proved, and reads its holder', async () => {
    const finding = await client.findDomain('str.liam');
    expect(finding.standing).toBe('held');
    expect(finding.proved).toBe(true);
    expect(isAddress(finding.holder ?? '')).toBe(true);
    const balances = await client.balances(finding.holder!);
    const str = balances.ledgers.find((l) => l.token === 'STR');
    expect(str).toBeDefined();
    expect(typeof str!.balanceMinor).toBe('string');
    console.info(`live: STR.liam holds ${formatMinor(str!.balanceMinor)} STR (${formatMinor(str!.lockedMinor)} locked)`);
    await expect(client.domainOf(finding.holder!)).resolves.toMatchObject({ domain: 'STR.liam' });
  });

  it('reads the REST door after pinning it', async () => {
    const status = await client.rest<{ chainId?: number }>('/v1/status');
    expect(status.chainId).toBe(1313);
  });
});
