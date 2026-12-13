// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { describe, expect, it } from 'vitest';

import { resolveName } from '../src/resolve.js';
import { fakeDoor, siteDoors, siteFixture } from './helpers.js';

const site = siteFixture();

describe('resolveName', () => {
  it('resolves a held, proved name to its holder and its site space', async () => {
    const { chain } = siteDoors();
    expect(await resolveName(chain, 'str.FIXTURE')).toEqual({ ok: true, domain: 'STR.fixture', holder: site.holder, spaceId: site.spaceId });
    expect(chain.calls).toEqual(['findDomain', 'domainHolder', 'domainOf']);
  });

  it('derives the site space as spaceIdFor(holder, "site", "") does in the reference', async () => {
    const { chain } = siteDoors();
    const resolved = await resolveName(chain, 'STR.fixture');
    expect(resolved.ok && resolved.spaceId).toBe(site.spaceId);
  });

  it('refuses a name nobody holds with 404', async () => {
    const { chain } = siteDoors();
    expect(await resolveName(chain, 'STR.nobody')).toMatchObject({ ok: false, status: 404 });
  });

  it('refuses a held name that is not proved with 409', async () => {
    const { chain } = siteDoors({ findDomain: { domain: 'STR.fixture', standing: 'held', holder: site.holder, proved: false } });
    expect(await resolveName(chain, 'STR.fixture')).toMatchObject({ ok: false, status: 409 });
  });

  it('refuses when domainOf gives the holder no proved domain, or another one, with 409', async () => {
    for (const provedOf of [null, 'STR.other']) {
      const { chain } = siteDoors({ provedOf });
      expect(await resolveName(chain, 'STR.fixture')).toMatchObject({ ok: false, status: 409 });
    }
  });

  it('refuses when findDomain and domainHolder disagree on the holder with 503', async () => {
    const { chain } = siteDoors({ holderOfName: 'zk13str_0000000000000000000000000000000000000000_0000' });
    const result = await resolveName(chain, 'STR.fixture');
    expect(result).toMatchObject({ ok: false, status: 503 });
    expect(!result.ok && result.reason).toMatch(/disagree/);
  });

  it('refuses a standing other than held with 409', async () => {
    const { chain } = siteDoors({ findDomain: { domain: 'STR.fixture', standing: 'relinquished', holder: site.holder, proved: true } });
    expect(await resolveName(chain, 'STR.fixture')).toMatchObject({ ok: false, status: 409 });
  });

  it('refuses a malformed name with 400 without asking the chain', async () => {
    const door = fakeDoor({});
    expect(await resolveName(door, 'fixture')).toMatchObject({ ok: false, status: 400 });
    expect(door.calls).toEqual([]);
  });

  it('turns a door failure into 503, and a genesis mismatch into 502', async () => {
    const down = fakeDoor({ findDomain: () => { throw Object.assign(new Error('timed out'), { code: 'timeout' }); } });
    expect(await resolveName(down, 'STR.fixture')).toMatchObject({ ok: false, status: 503 });
    const other = fakeDoor({ findDomain: () => { throw Object.assign(new Error('genesis differs'), { code: 'genesis-mismatch' }); } });
    expect(await resolveName(other, 'STR.fixture')).toMatchObject({ ok: false, status: 502 });
  });
});
