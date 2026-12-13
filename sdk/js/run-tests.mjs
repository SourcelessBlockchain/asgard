// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * Runs the JavaScript SDK test suite with an EXPLICIT, resolved file list.
 *
 * Not `node --test "sdk/js/test/**\/*.test.mjs"`: `node --test` only expands a glob pattern on
 * Node 21 and later, and the `engines` field supported Node 20.11+ until 2026-11-24, so on the Node 20 CI leg that
 * form fails with "Could not find …" and the whole release (whose binary jobs `needs: build`) is
 * blocked. Not a bare directory argument either: Node's directory discovery did not run here and
 * treated the path as one failing test. And not an unquoted shell glob: npm runs scripts through
 * cmd.exe on Windows, which does not expand it. Resolving the files in Node and passing them one by
 * one is the one form that holds on Node 20 and 22, on Windows and Linux, under any shell.
 */

import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const testDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'test');
const files = readdirSync(testDir)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => path.join(testDir, name));

if (files.length === 0) {
  console.error(`no *.test.mjs files under ${testDir}`);
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
process.exit(result.status ?? 1);
