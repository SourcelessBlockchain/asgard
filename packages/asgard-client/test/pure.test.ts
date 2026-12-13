// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isValidAddress } from '@sourceless/sdk/crypto';
import { formatMinor, isAddress, isAddressAsync, normaliseStrName, strAddress, strAddressProblem, strIdentifierOf, strIdentifierProblem } from '../src/index.js';
import { sha256AsciiHex } from '../src/sha256.js';

const vectors = JSON.parse(
  readFileSync(new URL('../../../spec/conformance-vectors.json', import.meta.url), 'utf8'),
) as { addresses: { publicKeyHex: string; address: string }[] };

describe('formatMinor', () => {
  it.each<[string | bigint, number | undefined, string]>([
    ['0', undefined, '0'],
    [0n, undefined, '0'],
    ['-0', undefined, '0'],
    ['1', undefined, '0.0000000000001'],
    ['10000000000000', undefined, '1'],
    ['10020000000000000', undefined, '1002'],
    ['20000000000000', undefined, '2'],
    ['12345678901234567', undefined, '1234.5678901234567'],
    ['1500000000000', undefined, '0.15'],
    ['-1500000000000', undefined, '-0.15'],
    [-10000000000000n, undefined, '-1'],
    ['123456789012345678901234567890', undefined, '12345678901234567.890123456789'],
    ['1', 0, '1'],
    ['-7', 0, '-7'],
    ['1050', 2, '10.5'],
    ['5', 2, '0.05'],
    ['007', 1, '0.7'],
    [' 42 ', 1, '4.2'],
  ])('formatMinor(%s, %s) is %s', (minor, decimals, expected) => {
    expect(formatMinor(minor, decimals)).toBe(expected);
  });

  it.each(['', '1.5', '1e3', 'abc', '0x10', '--1'])('refuses %j', (bad) => {
    expect(() => formatMinor(bad)).toThrow(TypeError);
  });

  it('refuses a number, and a bad decimals', () => {
    expect(() => formatMinor(5 as unknown as string)).toThrow(TypeError);
    expect(() => formatMinor('5', -1)).toThrow(RangeError);
    expect(() => formatMinor('5', 1.5)).toThrow(RangeError);
  });
});

describe('isAddress', () => {
  it('has conformance vectors to check against', () => {
    expect(vectors.addresses.length).toBeGreaterThan(0);
  });

  it.each(vectors.addresses.map((v) => [v.address]))('accepts the conformance vector %s', async (address) => {
    expect(isAddress(address)).toBe(true);
    expect(await isAddressAsync(address)).toBe(true);
    expect(await isValidAddress(address)).toBe(true);
  });

  it('accepts the live STR.liam holder', () => {
    expect(isAddress('zk13str_c4fbb229f29f9c2e8bfaf59e526bcc869dc9df4d_e222')).toBe(true);
  });

  const good = vectors.addresses[0]!.address;
  it.each([
    ['a wrong checksum', `${good.slice(0, -1)}${good.endsWith('0') ? '1' : '0'}`],
    ['a flipped body character', `zk13str_${good[8] === '0' ? '1' : '0'}${good.slice(9)}`],
    ['upper case', good.toUpperCase()],
    ['upper-case hex', `zk13str_${good.slice(8).toUpperCase()}`],
    ['a short body', good.replace(/_[0-9a-f]{40}_/, '_abc_')],
    ['no prefix', good.slice('zk13str_'.length)],
    ['whitespace', ` ${good}`],
    ['empty', ''],
  ])('refuses %s', async (_name, bad) => {
    expect(isAddress(bad)).toBe(false);
    expect(await isValidAddress(bad)).toBe(false);
  });

  it('refuses a non-string without throwing', () => {
    expect(isAddress(undefined as unknown as string)).toBe(false);
    expect(isAddress(42 as unknown as string)).toBe(false);
  });

  it('agrees with the SDK on 300 random bodies', async () => {
    for (let i = 0; i < 300; i += 1) {
      const body = createHash('sha256').update(String(i)).digest('hex').slice(0, 40);
      const checksum = createHash('sha256').update(`zk13str-checksum:${body}`).digest('hex').slice(0, 4);
      const real = `zk13str_${body}_${checksum}`;
      const wrong = `zk13str_${body}_${checksum === '0000' ? '0001' : '0000'}`;
      expect(isAddress(real)).toBe(await isValidAddress(real));
      expect(isAddress(wrong)).toBe(await isValidAddress(wrong));
      expect(isAddress(real)).toBe(true);
    }
  });
});

describe('sha256AsciiHex', () => {
  it.each(['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'a'.repeat(1000), 'zk13str-checksum:'])(
    'equals node:crypto for %#',
    (input) => {
      expect(sha256AsciiHex(input)).toBe(createHash('sha256').update(input).digest('hex'));
    },
  );

  it('refuses non-ASCII', () => {
    expect(() => sha256AsciiHex('é')).toThrow(RangeError);
  });
});

describe('normaliseStrName', () => {
  it.each<[string, string | null]>([
    ['STR.liam', 'STR.liam'],
    ['str.liam', 'STR.liam'],
    ['Str.Liam', 'STR.Liam'],
    ['  STR.liam  ', 'STR.liam'],
    // The address names the identifier: str://liam is STR.liam.
    ['str://liam', 'STR.liam'],
    ['str://liam/', 'STR.liam'],
    ['STR://Liam/a/b.html?x=1#y', 'STR.Liam'],
    ['str://wallet.xplstr.org/docs', 'STR.wallet.xplstr.org'],
    ['str://liam.str/', 'STR.liam.str'],
    // Rule 3: str://STR.liam is taken literally, as the identifier "STR.liam".
    ['str://STR.liam', 'STR.STR.liam'],
    ['str://str.liam/', 'STR.str.liam'],
    ['STR.liam/a/b', 'STR.liam'],
    ['STR.acme.sales', 'STR.acme.sales'],
    ['STR.a-b_c.9', 'STR.a-b_c.9'],
    [`STR.${'a'.repeat(64)}`, `STR.${'a'.repeat(64)}`],
    [`STR.${'a'.repeat(65)}`, null],
    ['liam.str', null],
    ['liam', null],
    ['str://', null],
    [`str://${'a'.repeat(65)}/`, null],
    ['str://li am/', null],
    ['STR.', null],
    ['STR', null],
    ['', null],
    ['   ', null],
    ['STR.li am', null],
    ['STR.liam!', null],
    ['STR.liäm', null],
    ['STR.liam:8080', null],
    ['str://user@STR.liam/', null],
    ['str://user@liam/', null],
    ['str://liam:8080/', null],
    ['str://%6Ciam/', null],
    ['STR.%6Ciam', null],
    ['https://STR.liam/', null],
    ['str:/STR.liam', null],
  ])('normaliseStrName(%j) is %j', (input, expected) => {
    expect(normaliseStrName(input)).toBe(expected);
  });

  it('strAddress writes a domain as its address, and back', () => {
    expect(strAddress('STR.liam')).toBe('str://liam/');
    expect(strAddress('str.wallet.xplstr.org', 'docs')).toBe('str://wallet.xplstr.org/docs');
    expect(strAddress('STR.liam', '/a/b')).toBe('str://liam/a/b');
    expect(strAddress('liam')).toBeNull();
    for (const name of ['STR.liam', 'STR.wallet.xplstr.org', 'STR.str.liam']) expect(normaliseStrName(strAddress(name) ?? '')).toBe(name);
  });

  // Security review HIGH (2026-11-19): a browser rewrites a numeric host before anything sees it.
  const NUMERIC = ['1337', '2024', '0xdeadbeef', '07', '0x', 'liam.1', 'v1.2', '1.2.3.4.5', 'a-b_c.9', 'x.0x1', '0.0.5.57', '127.0.0.1'];

  it.each(NUMERIC)('STR.%s keeps its name but has no str:// address', (id) => {
    expect(normaliseStrName(`STR.${id}`)).toBe(`STR.${id}`);
    expect(strAddress(`STR.${id}`)).toBeNull();
    expect(strAddressProblem(`STR.${id}`)).toBe(
      `STR.${id} has no str:// address: browsers read a name that is all numbers, or that ends in a number part, as a network address. It cannot be opened in STR4TUS yet.`,
    );
  });

  it.each(NUMERIC)('the address str://%s names no site: fail closed', (id) => {
    expect(normaliseStrName(`str://${id}/`)).toBeNull();
    expect(strAddressProblem(`str://${id}/x`)).not.toBeNull();
  });

  it.each(['liam', 'wallet.xplstr.org', 'My-Site', 'v1', '1e5', '12a', 'liam_', 'a1.b2c', 'liam.', '..liam'])('STR.%s has an address', (id) => {
    expect(strAddressProblem(`STR.${id}`)).toBeNull();
    expect(strAddress(`STR.${id}`)).toBe(`str://${id}/`);
  });

  it('the identifier of an address is its host exactly; only a typed domain drops STR.', () => {
    expect(strIdentifierOf('str://str./')).toBe('str.');
    expect(strIdentifierOf('str://STR.1337/x')).toBe('STR.1337');
    expect(strIdentifierOf('str://str.liam')).toBe('str.liam');
    expect(strIdentifierOf('STR.liam/x')).toBe('liam');
    expect(strIdentifierOf('str.liam?q')).toBe('liam');
    expect(strAddressProblem('str://str.')).toBeNull();
    expect(normaliseStrName('str://str.')).toBe('STR.str.');
    expect(strAddressProblem('STR.liam/x')).toBeNull();
    expect(strAddressProblem('str://STR.1337')).toMatch(/^STR\.STR\.1337 has no str:\/\/ address/);
    expect(strIdentifierProblem('li am')).toBe('STR.li am is not an STR.name: an identifier is 1 to 64 of A-Z a-z 0-9 . _ -');
    expect(strIdentifierProblem('')).toBe('STR. is not an STR.name: an identifier is 1 to 64 of A-Z a-z 0-9 . _ -');
  });

  it('answers null, never throws, for a non-string', () => {
    expect(normaliseStrName(undefined as unknown as string)).toBeNull();
    expect(normaliseStrName(7 as unknown as string)).toBeNull();
  });
});
