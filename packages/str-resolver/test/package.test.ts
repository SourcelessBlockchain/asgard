// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const manifest = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')) as {
  files?: unknown;
};

describe('package.json', () => {
  it('packs only dist, so sources, fixtures and scripts stay out of the package', () => {
    expect(manifest.files).toEqual(['dist']);
  });
});
