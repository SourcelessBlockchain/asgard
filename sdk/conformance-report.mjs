#!/usr/bin/env node
// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * Both clients against every conformance vector, and against EACH OTHER.
 *
 * Two questions, and passing the first does not answer the second:
 *
 *   1. Does each client reproduce `spec/conformance-vectors.json`? A client that does not is wrong
 *      in a way its own tests cannot see - an address derived one bit differently shows its holder
 *      an empty wallet with no error that is true.
 *   2. Do the two clients agree on the values the vector file does not pin? Wordlist digest,
 *      `encodeAresValue` over each type, mnemonic whitespace normalisation, canonical nesting.
 *      These are inputs to signatures, so a divergence here is a signature divergence waiting for
 *      the caller who happens to pass that value.
 *
 * Each client reports per VECTOR rather than per test function, because a loop over three vectors
 * inside one test reports one failure and names none of the three.
 *
 * Run: `node sdk/conformance-report.mjs`.
 */

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The interpreter that can actually import the SDK, probed rather than assumed, and shared with
// `npm run sdk:python`. Two copies of that probe would be two chances to disagree about which
// interpreter on this host is the one that can import the client.
import { findPython } from './python/run-tests.mjs';

const SDK = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SDK, '..');

function runReport(command, args, label) {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw new Error(`${label}: ${result.error.message}`);
  if (!result.stdout.trim()) {
    throw new Error(`${label} produced no output.\n${result.stderr}`);
  }
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error(`${label} did not produce JSON:\n${result.stdout}\n${result.stderr}`);
  }
}

function summarise(report) {
  const vectors = report.rows.filter((row) => row.expected !== null);
  return { vectors, failed: vectors.filter((row) => !row.ok) };
}

const js = runReport(process.execPath, [path.join(SDK, 'js', 'test', 'report.mjs'), '--json'], 'the JavaScript client');
const { command: python, tried } = findPython();

let py = null;
if (python !== null) {
  py = runReport(python, [path.join(SDK, 'python', 'tests', 'report.py'), '--json'], 'the Python client');
}

const lines = [];
let failures = 0;

for (const [label, report] of [['javascript', js], ['python', py]]) {
  if (report === null) {
    lines.push(`${label}: NOT RUN - no interpreter here can import the SDK (${tried.join('; ')})`);
    failures += 1;
    continue;
  }
  const { vectors, failed } = summarise(report);
  lines.push(`${label}: ${vectors.length - failed.length}/${vectors.length} vector checks passed`);
  for (const row of failed) {
    failures += 1;
    lines.push(`  FAIL ${row.id}`);
    lines.push(`    expected: ${row.expected}`);
    lines.push(`    actual:   ${row.error === null ? row.actual : `ERROR ${row.error}`}`);
  }
}

if (py !== null) {
  const byId = new Map(py.rows.map((row) => [row.id, row]));
  const divergent = [];
  const missing = [];
  for (const row of js.rows) {
    const other = byId.get(row.id);
    if (other === undefined) {
      missing.push(row.id);
      continue;
    }
    if (row.actual !== other.actual) divergent.push([row.id, row.actual, other.actual]);
  }
  for (const row of py.rows) if (!js.rows.some((other) => other.id === row.id)) missing.push(row.id);

  lines.push(
    `agreement: ${js.rows.length - divergent.length - missing.length}/${js.rows.length} values`
    + ' byte-identical between the two clients',
  );
  for (const [id, a, b] of divergent) {
    failures += 1;
    lines.push(`  DIVERGES ${id}`);
    lines.push(`    javascript: ${a}`);
    lines.push(`    python:     ${b}`);
  }
  for (const id of missing) {
    failures += 1;
    lines.push(`  ONLY ONE CLIENT MEASURES ${id}`);
  }
}

process.stdout.write(`${lines.join('\n')}\n`);
process.exit(failures === 0 ? 0 : 1);
