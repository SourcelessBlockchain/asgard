// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

// Writes the cross-check fixtures with the REFERENCE implementation's own compiled code (strblkv1,
// build a3288e7f, dist/). Run once:  node scripts/make-fixtures.mjs [path-to-strblkv1]
// It reads only from the reference tree and writes only into this package's test/fixtures/.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const reference = resolve(process.argv[2] ?? 'C:/tmp/wt-integrate-m');
const out = join(here, '..', 'test', 'fixtures');
mkdirSync(out, { recursive: true });

const load = (path) => import(pathToFileURL(join(reference, 'dist', 'src', path)).href);
const corona = await load('hostless/corona.js');
const accretion = await load('hostless/accretion.js');
const oort = await load('hostless/oort.js');
const roche = await load('network/roche.js');
const signing = await load('crypto/signing.js');

const utf8 = (text) => new TextEncoder().encode(text);
/** Deterministic bytes, so the fixture's files can be re-made and compared. */
function filler(length, seed) {
  const outBytes = new Uint8Array(length);
  let block = createHash('sha256').update(seed).digest();
  for (let at = 0; at < length; at += 32) {
    outBytes.set(block.subarray(0, Math.min(32, length - at)), at);
    block = createHash('sha256').update(block).digest();
  }
  return outBytes;
}

const files = [
  { path: 'index.html', bytes: utf8('<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><h1>Fixture</h1><script src="app.js"></script></body></html>\n') },
  { path: 'style.css', bytes: utf8('body{font-family:sans-serif}\n') },
  { path: 'app.js', bytes: utf8('document.title = "ran";\n') },
  { path: 'lib.mjs', bytes: utf8('export const x = 1;\n') },
  { path: 'about/index.html', bytes: utf8('<!doctype html><p>About</p>\n') },
  { path: 'docs/guide.md', bytes: utf8('# Guide\n') },
  { path: 'docs/paper.pdf', bytes: utf8('%PDF-1.4\n%fixture\n') },
  { path: 'img/LOGO.PNG', bytes: filler(1_000, 'logo') },
  { path: 'img/big.png', bytes: filler(600_000, 'big') },
  { path: 'setup.exe', bytes: filler(64, 'exe') },
  { path: 'a.constructor', bytes: utf8('proto\n') },
  { path: 'data.json', bytes: utf8('{"a":1}\n') },
  { path: 'README', bytes: utf8('no extension\n') },
];

const bundle = corona.packCorona(files);
writeFileSync(join(out, 'reference-site.bundle'), bundle);
const unpacked = corona.unpackCorona(bundle);

const holderKeys = signing.deriveAccountKeypairFromSeed('str4tus-resolver-fixture');
const holder = holderKeys.address;
const domain = 'STR.fixture';
const spaceId = oort.spaceIdFor(holder, 'site', '');
const spaceKeyHex = accretion.publicSpaceKey(spaceId);
const sealed = accretion.sealContent(bundle, { spaceId, epoch: 0, spaceKeyHex });
const chunks = sealed.chunks.map((chunk, index) => ({
  chunk: roche.encodeWireChunk(chunk),
  proof: accretion.proofFor(sealed.manifest.chunkDigestsHex, index),
}));

const chainBinding = '1cf8655125cc1bbbc0ca06a491f53775499785c349b4d0f5748d5ea170e517bf';
const draft = {
  spaceId,
  purpose: 'read',
  reader: { kind: 'address', id: holder },
  issuedAtMs: 1_795_000_000_000,
  nonceHex: '00112233445566778899aabbccddeeff',
};

// Bundles the reference refuses, with its reasons, so the port is held to the same refusals.
const refusals = [];
const tryCase = (name, bytes) => {
  try {
    corona.unpackCorona(bytes);
    refusals.push({ name, refused: false, bytesB64: Buffer.from(bytes).toString('base64') });
  } catch (error) {
    refusals.push({ name, refused: true, reason: error.message, bytesB64: Buffer.from(bytes).toString('base64') });
  }
};
const small = corona.packCorona([{ path: 'index.html', bytes: utf8('<p>hi</p>') }, { path: 'a.css', bytes: utf8('p{}') }]);
tryCase('good-small', small);
tryCase('bad-magic', (() => { const b = Buffer.from(small); b[0] = 0x53; return b; })());
tryCase('truncated', small.subarray(0, small.length - 1));
tryCase('trailing-byte', Buffer.concat([small, Buffer.from([0])]));
tryCase('flipped-body-byte', (() => { const b = Buffer.from(small); b[b.length - 1] ^= 1; return b; })());
tryCase('index-too-long', (() => { const b = Buffer.from(small); b.writeUInt32BE(0x00100001, 28); return b; })());
tryCase('index-past-end', (() => { const b = Buffer.from(small); b.writeUInt32BE(small.length, 28); return b; })());
const withIndex = (indexText, body) => {
  const index = Buffer.from(indexText, 'utf8');
  const header = Buffer.alloc(32);
  Buffer.from(corona.CORONA_MAGIC, 'utf8').copy(header, 0);
  header.writeUInt32BE(index.length, 28);
  return Buffer.concat([header, index, body]);
};
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hi = Buffer.from('<p>hi</p>');
tryCase('index-with-spaces', withIndex(`{"files": [{"length":${hi.length},"path":"index.html","sha256":"${sha(hi)}","type":"text/html; charset=utf-8"}]}`, hi));
tryCase('index-not-json', withIndex('{"files":[', hi));
tryCase('index-extra-key', withIndex(`{"extra":1,"files":[{"length":${hi.length},"path":"index.html","sha256":"${sha(hi)}","type":"text/html; charset=utf-8"}]}`, hi));
tryCase('row-extra-key', withIndex(`{"files":[{"length":${hi.length},"path":"index.html","sha256":"${sha(hi)}","type":"text/html; charset=utf-8","x":1}]}`, hi));
tryCase('wrong-type', withIndex(`{"files":[{"length":${hi.length},"path":"index.html","sha256":"${sha(hi)}","type":"text/plain; charset=utf-8"}]}`, hi));
tryCase('uppercase-sha', withIndex(`{"files":[{"length":${hi.length},"path":"index.html","sha256":"${sha(hi).toUpperCase()}","type":"text/html; charset=utf-8"}]}`, hi));
const row = (path, bytes) => `{"length":${bytes.length},"path":"${path}","sha256":"${sha(bytes)}","type":"${corona.coronaTypeFor(path)}"}`;
tryCase('dotdot-path', withIndex(`{"files":[${row('../x.html', hi)}]}`, hi));
tryCase('dot-path', withIndex(`{"files":[${row('./x.html', hi)}]}`, hi));
tryCase('leading-slash', withIndex(`{"files":[${row('/x.html', hi)}]}`, hi));
tryCase('empty-segment', withIndex(`{"files":[${row('a//x.html', hi)}]}`, hi));
tryCase('backslash', withIndex(`{"files":[${row('a\\\\x.html', hi)}]}`, hi));
tryCase('bad-char', withIndex(`{"files":[${row('a x.html', hi)}]}`, hi));
tryCase('long-path', withIndex(`{"files":[${row(`${'a'.repeat(196)}.html`, hi)}]}`, hi));
tryCase('unsorted', withIndex(`{"files":[${row('b.html', hi)},${row('a.html', hi)}]}`, Buffer.concat([hi, hi])));
tryCase('duplicate', withIndex(`{"files":[${row('a.html', hi)},${row('a.html', hi)}]}`, Buffer.concat([hi, hi])));
const many = Array.from({ length: 513 }, (_, n) => `f${String(n).padStart(4, '0')}.txt`);
const empty = Buffer.alloc(0);
tryCase('too-many-files', withIndex(`{"files":[${many.map((p) => row(p, empty)).join(',')}]}`, empty));
const fat = Buffer.alloc(4 * 1024 * 1024 + 1);
tryCase('file-too-big', withIndex(`{"files":[${row('fat.bin', fat)}]}`, fat));

writeFileSync(join(out, 'reference-site.json'), `${JSON.stringify({
  generatedBy: 'scripts/make-fixtures.mjs against strblkv1 dist (build a3288e7f)',
  domain,
  holder,
  spaceId,
  publicSpaceKey: spaceKeyHex,
  rootHex: sealed.manifest.rootHex,
  bundleSha256: sha(bundle),
  entries: unpacked.entries,
  manifest: sealed.manifest,
  chunks,
  access: { chainBinding, draft, payload: oort.oortAccessPayload(draft, chainBinding) },
  sources: files.map((file) => ({ path: file.path, sha256: sha(file.bytes), length: file.bytes.length })),
}, null, 1)}\n`);
// The 4 MiB case is kept out of git-sized JSON: its bytes are re-made by the test from its rule.
writeFileSync(join(out, 'reference-refusals.json'), `${JSON.stringify(refusals.map((r) => (
  r.name === 'file-too-big' ? { ...r, bytesB64: undefined, remake: 'file-too-big' } : r
)), null, 1)}\n`);
console.log(`bundle ${bundle.length} bytes, ${sealed.manifest.chunkCount} chunks, root ${sealed.manifest.rootHex}`);
console.log(refusals.map((r) => `${r.name}: ${r.refused ? `refused (${r.reason.slice(0, 70)})` : 'accepted'}`).join('\n'));
