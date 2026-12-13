#!/usr/bin/env node
// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * Generates the BIP-39 wordlist into every client SDK in this directory, from the one source.
 *
 * **This script exists because a file said it existed and it did not.**
 * `sdk/python/sourceless/wordlist.py` carried the line *"GENERATED from
 * `src/crypto/bip39-wordlist.ts` by `scripts/build-python-sdk.mjs`. Do not edit"*, and
 * `scripts/build-python-sdk.mjs` was never in the tree. So the list was hand-maintained under a
 * notice telling the next person not to maintain it, which is the worst of both: nobody edits it
 * and nothing regenerates it. Adding a second SDK made that a three-way problem rather than a
 * two-way one.
 *
 * THE ORDER IS THE ENCODING. A word's index is the eleven bits it carries, so a list that is
 * sorted, deduplicated or re-cased stops being BIP-39 and becomes a private scheme that looks
 * exactly like one - and the failure reaches a holder as a correct phrase, typed into another
 * wallet, that opens an empty account. Each generated file therefore carries the sha256 of the
 * upstream `bip-0039/english.txt`, and each SDK's test suite recomputes it from the list it
 * actually shipped rather than trusting this script to have run.
 *
 *   node sdk/build-wordlists.mjs            writes both lists
 *   node sdk/build-wordlists.mjs --check    fails if either is stale, and writes nothing
 *
 * `--check` is what belongs in CI. Regenerating in CI would make a drift invisible by fixing it.
 */

import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const check = process.argv.slice(2).includes('--check');

if (process.argv.slice(2).some((flag) => flag === '--help' || flag === '-h')) {
  console.log(`usage: node sdk/build-wordlists.mjs [--check]

  Writes the BIP-39 English wordlist into sdk/python and sdk/js from
  src/crypto/bip39-wordlist.ts, which is the one copy in this repository.
  --check compares instead of writing and exits non-zero on a difference.`);
  process.exit(0);
}

/**
 * Read as TEXT, not imported.
 *
 * Importing would mean `npm run build` had to have run first, and this script's whole job is to
 * keep two published artifacts in step with one source file - a dependency on a build step is a
 * reason for it not to be run. The parse below is deliberately narrow: quoted lowercase words,
 * in order, inside the one array in that file.
 */
const source = await readFile(path.join(root, 'src', 'crypto', 'bip39-wordlist.ts'), 'utf8');
const words = [...source.matchAll(/'([a-z]+)'/g)].map((match) => match[1]);

if (words.length !== 2048) {
  console.error(
    `refusing to generate: read ${words.length} words from src/crypto/bip39-wordlist.ts and BIP-39 `
    + 'has exactly 2048. Writing a short list would produce phrases that decode to different '
    + 'entropy in every other wallet.',
  );
  process.exit(1);
}
if (new Set(words).size !== 2048) {
  console.error('refusing to generate: the source list has a duplicate, so two indices share a word');
  process.exit(1);
}

/** The digest every SDK's test recomputes: one word per line, trailing newline, as upstream. */
const digest = createHash('sha256').update(`${words.join('\n')}\n`).digest('hex');
const EXPECTED_DIGEST = '2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda';
if (digest !== EXPECTED_DIGEST) {
  console.error(
    `refusing to generate: the source list hashes to ${digest} and the published BIP-39 English `
    + `list hashes to ${EXPECTED_DIGEST}. One of the 2048 words has changed, which silently `
    + 'changes what every existing phrase decodes to.',
  );
  process.exit(1);
}

const HEADER_PY = `# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.
`;
const HEADER_JS = `// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.
`;

const PROSE = `The BIP-39 English wordlist, verbatim.

2048 words, in the order the specification fixes, because THE ORDER IS THE ENCODING: a word's
index is the eleven bits it carries. Sorted, deduplicated or re-cased, this stops being BIP-39
and becomes a private scheme that looks exactly like one - and the failure reaches a holder as a
correct phrase typed into another wallet that reports their money is not there.

GENERATED from src/crypto/bip39-wordlist.ts by sdk/build-wordlists.mjs. Do not edit: one
wordlist, one source of truth, and each SDK's tests recompute the digest below from the list they
actually shipped.

SHA-256 of the upstream bip-0039/english.txt, one word per line with a trailing newline:

    ${digest}`;

function wrap(list, perLine, indent, quote) {
  const lines = [];
  for (let index = 0; index < list.length; index += perLine) {
    lines.push(indent + list.slice(index, index + perLine).map((w) => `${quote}${w}${quote}`).join(', ') + ',');
  }
  return lines.join('\n');
}

const python = `${HEADER_PY}
"""${PROSE}
"""

WORDLIST: tuple = (
${wrap(words, 6, '    ', '"')}
)
`;

const javascript = `${HEADER_JS}
/**
 * ${PROSE.split('\n').join('\n * ')}
 */

/** Frozen, because a client that could reorder this list could silently change every key. */
export const WORDLIST = Object.freeze([
${wrap(words, 8, '  ', "'")}
]);

/** word -> index, built once. The lookup every phrase read does 12 to 24 times. */
export const WORD_INDEX = new Map(WORDLIST.map((word, index) => [word, index]));
`;

const targets = [
  { file: path.join(root, 'sdk', 'python', 'sourceless', 'wordlist.py'), body: python },
  { file: path.join(root, 'sdk', 'js', 'src', 'wordlist.js'), body: javascript },
];

let stale = 0;
for (const { file, body } of targets) {
  const relative = path.relative(root, file);
  const existing = await readFile(file, 'utf8').catch(() => null);
  if (existing === body) {
    console.log(`up to date  ${relative}`);
    continue;
  }
  if (check) {
    console.error(`STALE       ${relative} - run \`node sdk/build-wordlists.mjs\``);
    stale += 1;
    continue;
  }
  await writeFile(file, body, 'utf8');
  console.log(`wrote       ${relative}  (${words.length} words, ${digest.slice(0, 12)}…)`);
}

process.exit(stale === 0 ? 0 : 1);
