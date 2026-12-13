// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { ASGARD, AsgardClient } from '@str4tus/asgard-client';

import { loadSiteWith, type LoadSiteOptions } from './load.js';
import { serialDoor } from './serial-door.js';
import type { ResolverClient, StrRefusal, VerifiedSite } from './types.js';

/**
 * @str4tus/str-resolver — STR.name -> a verified hostless site, served inert (PLAN.md section B).
 *
 * Nothing a door says is trusted: the root comes from the chain's `space` answer, agreed by two
 * doors; every chunk is checked against it before it is decrypted; every file is checked against
 * its sha256 before it is served; and every page goes out under SITE_CSP.
 */

export { parseStrUrl } from './url.js';
export { resolveName } from './resolve.js';
export { siteResponse, SITE_CSP } from './response.js';
export type { DoorCallOptions, ResolverClient, SiteFile, StrRefusal, VerifiedSite } from './types.js';
export type { LoadSiteOptions } from './load.js';
export { SERIAL_DOOR_MAX_WAITING, serialDoor } from './serial-door.js';

let courier: ResolverClient | undefined;

/**
 * The holder door: the courier at ASGARD.courierUrl, one genesis-pinned client for the process,
 * asked one question at a time (see serial-door.ts for why).
 */
function defaultHolder(): ResolverClient {
  courier ??= serialDoor(new AsgardClient({ rpcUrl: ASGARD.courierUrl }));
  return courier;
}

/**
 * Reads the site of `domain` from the chain, fetches it from the holder door, verifies it and
 * unpacks it. Never throws: every failure is a StrRefusal with a status and a reason.
 */
export async function loadSite(
  client: AsgardClient | ResolverClient,
  domain: string,
  opts: LoadSiteOptions = {},
): Promise<{ ok: true; site: VerifiedSite } | StrRefusal> {
  return loadSiteWith(client, domain, { ...opts, holder: opts.holder ?? defaultHolder() });
}
