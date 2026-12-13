// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { CORONA_MAGIC, CoronaRefusal, coronaTypeFor, unpackCorona } from '../src/corona.js';
import { referenceBundle, refusalCases, siteFixture } from './helpers.js';

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

describe('unpackCorona against the reference packer', () => {
  it('unpacks the bundle the reference packed into exactly the reference index', async () => {
    const site = siteFixture();
    const bundle = referenceBundle();
    expect(sha(bundle)).toBe(site.bundleSha256);
    const unpacked = await unpackCorona(bundle);
    expect(unpacked.entries.map((entry) => ({ ...entry }))).toEqual(site.entries);
    expect(unpacked.bodyBytes).toBe(site.sources.reduce((sum, source) => sum + source.length, 0));
  });

  it('gives back every file byte for byte as it went in', async () => {
    const site = siteFixture();
    const unpacked = await unpackCorona(referenceBundle());
    for (const source of site.sources) {
      const bytes = unpacked.bytes(source.path);
      expect(bytes, source.path).toBeDefined();
      expect(bytes!.length).toBe(source.length);
      expect(sha(bytes!)).toBe(source.sha256);
    }
    expect(unpacked.bytes('missing.html')).toBeUndefined();
    expect(unpacked.entry('constructor')).toBeUndefined();
  });

  it('types extensions case-insensitively from the table only, as the reference does', async () => {
    const site = siteFixture();
    for (const entry of site.entries) expect(coronaTypeFor(entry.path)).toBe(entry.type);
    expect(coronaTypeFor('img/LOGO.PNG')).toBe('image/png');
    expect(coronaTypeFor('a.constructor')).toBe('application/octet-stream');
    expect(coronaTypeFor('a.__proto__')).toBe('application/octet-stream');
    expect(coronaTypeFor('app.js')).toBe('application/octet-stream');
  });
});

describe('unpackCorona refuses what the reference refuses', () => {
  const cases = refusalCases();
  it.each(cases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    let bytes: Uint8Array;
    if (c.remake === 'file-too-big') {
      const fat = new Uint8Array(4 * 1024 * 1024 + 1);
      const index = new TextEncoder().encode(`{"files":[{"length":${fat.length},"path":"fat.bin","sha256":"${sha(fat)}","type":"application/octet-stream"}]}`);
      const header = new Uint8Array(32);
      header.set(new TextEncoder().encode(CORONA_MAGIC), 0);
      new DataView(header.buffer).setUint32(28, index.length, false);
      bytes = new Uint8Array([...header, ...index, ...fat]);
    } else {
      bytes = new Uint8Array(Buffer.from(c.bytesB64!, 'base64'));
    }
    if (!c.refused) {
      await expect(unpackCorona(bytes)).resolves.toBeDefined();
      return;
    }
    const refused = await unpackCorona(bytes).then(() => null, (error: unknown) => error);
    expect(refused).toBeInstanceOf(CoronaRefusal);
    // The same rule refuses it: the reasons are ported word for word.
    expect((refused as Error).message).toBe(c.reason);
  });

  it('refuses a bundle over the ceiling it is given', async () => {
    const bundle = referenceBundle();
    await expect(unpackCorona(bundle, bundle.length - 1)).rejects.toBeInstanceOf(CoronaRefusal);
    await expect(unpackCorona(bundle, bundle.length)).resolves.toBeDefined();
  });

  it('refuses an index that is not UTF-8', async () => {
    const index = new Uint8Array([0xff, 0xfe]);
    const header = new Uint8Array(32);
    header.set(new TextEncoder().encode(CORONA_MAGIC), 0);
    new DataView(header.buffer).setUint32(28, index.length, false);
    await expect(unpackCorona(new Uint8Array([...header, ...index]))).rejects.toThrow('not UTF-8');
  });

  it('refuses anything shorter than the header', async () => {
    await expect(unpackCorona(new Uint8Array(10))).rejects.toThrow('magic line');
  });
});
