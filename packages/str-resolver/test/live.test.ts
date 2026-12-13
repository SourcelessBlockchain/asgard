// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

// Live, read-only smoke test against Asgard. Runs only with STR4TUS_LIVE=1. Writes nothing to the
// chain: every call is a read (`spaceManifest` is priced as a write by the door only because it
// verifies a signature; it changes no state).

import { ASGARD, AsgardClient } from '@str4tus/asgard-client';
import { describe, expect, it } from 'vitest';

import { loadSite, parseStrUrl, resolveName } from '../src/index.js';
import { nonceHex, ephemeralReader } from '../src/oort.js';

const live = process.env.STR4TUS_LIVE === '1';
const KNOWN = 'STR.liam';

describe.skipIf(!live)('live Asgard (STR4TUS_LIVE=1)', () => {
  const chain = new AsgardClient();
  const courier = new AsgardClient({ rpcUrl: ASGARD.courierUrl });

  it('resolves a held, proved name through the chain', async () => {
    const parsed = parseStrUrl(`str://${KNOWN.slice(4)}/`);
    expect(parsed).toEqual({ ok: true, domain: KNOWN, path: '/' });
    const resolved = await resolveName(chain, KNOWN);
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.holder).toMatch(/^zk13str_[0-9a-f]{40}_[0-9a-f]{4}$/);
      expect(resolved.spaceId).toMatch(/^[0-9a-f]{40}$/);
    }
  }, 60_000);

  it('loads the name\'s site, or says plainly that it has published none', async () => {
    const loaded = await loadSite(chain, KNOWN, { timeoutMs: 60_000 });
    if (loaded.ok) {
      expect(loaded.site.files.length).toBeGreaterThan(0);
    } else {
      expect(loaded.status).toBe(404);
      expect(loaded.reason).toMatch(/published no site/);
    }
    process.stdout.write(`live loadSite(${KNOWN}): ${JSON.stringify(loaded.ok ? { ok: true, files: loaded.site.files.length, root: loaded.site.manifestRootHex } : loaded)}\n`);
  }, 90_000);

  it('signs a read the courier accepts: its refusal is about the space, not the signature', async () => {
    const resolved = await resolveName(chain, KNOWN);
    if (!resolved.ok) throw new Error(resolved.reason);
    const { chainBinding } = await courier.verifyGenesis();
    const reader = await ephemeralReader();
    const ask = async (request: unknown): Promise<string> => {
      try {
        return JSON.stringify(await courier.rpc('spaceManifest', { request }));
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    };
    const good = await reader.sign({ spaceId: resolved.spaceId, purpose: 'read', issuedAtMs: Date.now(), nonceHex: nonceHex() }, chainBinding);
    const signed = await ask(good);
    const forged = await ask({ ...good, nonceHex: nonceHex() });
    process.stdout.write(`live spaceManifest, signed: ${signed}\nlive spaceManifest, forged: ${forged}\n`);
    expect(signed).not.toMatch(/signature/);
    expect(forged).toMatch(/signature/);
  }, 60_000);

  it('reports how many spaces the chain holds', async () => {
    const list = await chain.rpc<{ count: number }>('spaceList', { limit: 64 });
    process.stdout.write(`live spaceList count: ${list.count}\n`);
    expect(typeof list.count).toBe('number');
  }, 30_000);
});
