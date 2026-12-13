// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { spaceIdFor } from './oort.js';
import { Refused, refuseWith, type DoorCallOptions, type ResolverClient, type StrRefusal } from './types.js';
import { normaliseDomain } from './url.js';

/**
 * STR.name -> its proved holder and the id of its site space, read only from the chain.
 *
 * PLAN.md rule 3 asks `findDomain` for `held` and `proved`. Albedo (strblkv1
 * `src/hostless/albedo.ts:460-477`, `resolveDomain`) asks `domainHolder` and then `domainOf` of
 * that holder, and serves only when the proved domain IS the name. Both are asked here, and every
 * answer must agree; a disagreement is a refusal that names it, never a pick between answers.
 */

/** A door's failure as a refusal: another chain is a 502, anything else a 503. */
export function doorFailure(what: string, error: unknown): StrRefusal {
  if (error instanceof Refused) return error.refusal;
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  if (code === 'genesis-mismatch') return { ok: false, status: 502, reason: `${what}: the door follows a different chain (${message})` };
  if (code === 'shape') return { ok: false, status: 502, reason: `${what}: the door answered in a shape this reader does not accept (${message})` };
  return { ok: false, status: 503, reason: `${what} could not be answered right now: ${message}` };
}

export async function ask<T>(door: ResolverClient, method: string, params: Record<string, unknown>, label: string, options?: DoorCallOptions): Promise<T> {
  try {
    return await (options === undefined ? door.rpc<T>(method, params) : door.rpc<T>(method, params, options));
  } catch (error) {
    throw new Refused(doorFailure(`${method} at ${label}`, error));
  }
}

const holderIn = (answer: unknown): unknown => (answer as { holder?: unknown } | null)?.holder ?? null;
const domainIn = (answer: unknown): unknown => (answer as { domain?: unknown } | null)?.domain ?? null;

/** The holder a door gives for a name, and the proved domain it gives for that holder. albedo.ts:461-470 */
export async function holderAndProof(door: ResolverClient, domain: string, label: string): Promise<{ holder: unknown; proved: unknown }> {
  const holder = holderIn(await ask(door, 'domainHolder', { domain }, label));
  if (typeof holder !== 'string') return { holder, proved: null };
  const proved = domainIn(await ask(door, 'domainOf', { address: holder }, label));
  return { holder, proved: typeof proved === 'string' ? normaliseDomain(proved) : proved };
}

async function resolveOrThrow(client: ResolverClient, input: string): Promise<{ ok: true; domain: string; holder: string; spaceId: string }> {
  const domain = typeof input === 'string' ? normaliseDomain(input) : null;
  if (domain === null) return refuseWith(400, `${JSON.stringify(String(input).slice(0, 80))} is not an STR.name`);

  // PLAN.md rule 3.
  const found = await ask<Record<string, unknown> | null>(client, 'findDomain', { domain }, 'the chain door');
  const foundHolder = found?.holder ?? null;
  if (typeof foundHolder !== 'string') return refuseWith(404, `nobody holds ${domain} on this chain, so it has no site`);
  if (found?.proved !== true) {
    return refuseWith(409, `${domain} is held by ${foundHolder} and not proved as theirs on this chain, so it names no site`);
  }
  if (found?.standing !== 'held') {
    return refuseWith(409, `${domain} stands as ${JSON.stringify(found?.standing)}, not held, so it names no site`);
  }

  // albedo.ts:461-470.
  const { holder, proved } = await holderAndProof(client, domain, 'the chain door');
  if (holder !== foundHolder) {
    return refuseWith(503, `the chain door names two holders for ${domain} (findDomain and domainHolder disagree), so neither is used`);
  }
  if (proved !== domain) {
    return refuseWith(409, `${domain} is allocated to ${foundHolder} and not proved as theirs on this chain, so it names no site`);
  }
  // A site is the space spaceIdFor(holder, 'site', ''): docs/HOSTLESS_SITE_BUNDLE.md "Where it lives", albedo.ts:471.
  return { ok: true, domain, holder: foundHolder, spaceId: await spaceIdFor(foundHolder, 'site', '') };
}

export async function resolveName(
  client: ResolverClient,
  domain: string,
): Promise<{ ok: true; domain: string; holder: string; spaceId: string } | StrRefusal> {
  try {
    return await resolveOrThrow(client, domain);
  } catch (error) {
    return doorFailure('resolving the name', error);
  }
}
