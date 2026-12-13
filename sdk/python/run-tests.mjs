#!/usr/bin/env node
// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * The Python client's test suite, run under an interpreter that can actually import it.
 *
 * `npm run sdk:python` used to name `python3` outright. That is the first command an integrator
 * runs from `sdk/README.md`, and on a default Windows install `python3` is either absent or a
 * Store shim that resolves to a different interpreter than `python` - one without the single
 * dependency this client has. The failure that produced, `ModuleNotFoundError: No module named
 * 'cryptography'`, has nothing to do with the caller's code and everything to do with which name
 * we happened to spell, so we probe instead of assuming.
 *
 * `findPython` is exported because `sdk/conformance-report.mjs` needs the same answer, and two
 * copies of this probe would be two chances to disagree about which interpreter is the real one.
 *
 * Run: `node sdk/python/run-tests.mjs` (or `npm run sdk:python`).
 */

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * The interpreter that can import the SDK, named rather than assumed.
 *
 * Returns `{ command, tried }`. `command` is null when no candidate worked, and `tried` then says
 * of each what went wrong - absent from PATH is a different fault from present without the
 * dependency, and an integrator needs to be told which one they have.
 */
export function findPython() {
  const tried = [];
  for (const candidate of ['python3', 'python', 'py']) {
    const probe = spawnSync(candidate, ['-c', 'import cryptography'], { encoding: 'utf8' });
    if (probe.error) {
      tried.push(`${candidate}: not on PATH`);
      continue;
    }
    if (probe.status === 0) return { command: candidate, tried };
    tried.push(`${candidate}: ${(probe.stderr || '').trim().split('\n').pop()}`);
  }
  return { command: null, tried };
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const { command, tried } = findPython();
  if (command === null) {
    process.stderr.write(
      'No Python interpreter here can import the SourceLess client.\n'
      + `${tried.map((line) => `  ${line}`).join('\n')}\n`
      + 'The client needs Python 3.11 or newer and one dependency:\n'
      + '  python -m pip install "cryptography>=50"\n',
    );
    process.exit(1);
  }
  // In the repository the files the contract tests read (`spec/`, `src/`) are always there, so
  // one going missing must FAIL rather than skip; see `sdk/python/tests/monorepo.py`.
  const result = spawnSync(
    command,
    ['-m', 'unittest', 'discover', '-s', path.join(HERE, 'tests'), '-t', HERE, ...process.argv.slice(2)],
    { stdio: 'inherit' },
  );
  process.exit(result.status === null ? 1 : result.status);
}
