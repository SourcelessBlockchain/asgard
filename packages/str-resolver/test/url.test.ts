// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { describe, expect, it } from 'vitest';

import { parseStrUrl } from '../src/url.js';

describe('parseStrUrl', () => {
  const accepted: Array<[string, string, string]> = [
    // The address names the identifier: str://liam is STR.liam.
    ['str://liam/', 'STR.liam', '/'],
    ['str://liam', 'STR.liam', '/'],
    ['STR://Liam/a/b/', 'STR.liam', '/a/b/'],
    ['str://liam/index.html', 'STR.liam', '/index.html'],
    ['str://liam/docs/guide.md?x=1#top', 'STR.liam', '/docs/guide.md'],
    ['str://liam?q', 'STR.liam', '/'],
    ['str://liam#frag', 'STR.liam', '/'],
    ['str://liam/a%2Eb.css', 'STR.liam', '/a.b.css'],
    ['str://my-site_1.x/~x/', 'STR.my-site_1.x', '/~x/'],
    // The identifier keeps its own dots.
    ['str://wallet.xplstr.org/', 'STR.wallet.xplstr.org', '/'],
    // Rule 3: str://STR.liam is the identifier "STR.liam", the domain STR.STR.liam (folded by the chain).
    ['str://STR.liam/', 'STR.str.liam', '/'],
    ['str://str.liam/index.html', 'STR.str.liam', '/index.html'],
    // The domain as written, without a scheme.
    ['STR.liam', 'STR.liam', '/'],
    ['STR.liam/', 'STR.liam', '/'],
    ['str.LIAM/a/b', 'STR.liam', '/a/b'],
    ['  STR.liam/x  ', 'STR.liam', '/x'],
  ];
  it.each(accepted)('%s -> %s %s', (input, domain, path) => {
    expect(parseStrUrl(input)).toEqual({ ok: true, domain, path });
  });

  const refused: Array<[string, number]> = [
    ['', 400],
    ['liam', 400],
    ['liam.str', 400],
    ['https://STR.liam/', 400],
    ['str://', 400],
    ['str:///', 400],
    ['str://li am/', 400],
    ['str://user@liam/', 400],
    ['str://liam:8080/', 400],
    [`str://${'a'.repeat(65)}/`, 400],
    ['str://liam/../etc/passwd', 400],
    ['str://liam/a/../../b', 400],
    ['str://liam/./a', 400],
    ['str://liam/a//b', 400],
    ['str://liam/%2e%2e/x', 400],
    ['str://liam/a%2Fb', 400],
    ['str://liam/a%5Cb', 400],
    ['str://liam/a%00b', 400],
    ['str://liam/a%zz', 400],
    ['str://liam/a b', 400],
    ['str://liam/a\b', 400],
    [`str://liam/${'a'.repeat(2100)}`, 400],
  ];
  // Security review HIGH (2026-11-19): a numeric host is rewritten to IPv4 by the browser, so no
  // address that reads as a number, or is a dotted quad, ever names a site.
  it.each(['1337', '2024', '0xdeadbeef', '07', 'liam.1', 'v1.2', '1.2.3.4.5', '0.0.5.57', '222.173.190.239', '0.0.0.7'])(
    'refuses str://%s/ with the reason a reader understands',
    (id) => {
      const parsed = parseStrUrl(`str://${id}/`);
      expect(parsed).toMatchObject({ ok: false, status: 400 });
      if (!parsed.ok) expect(parsed.reason).toContain('has no str:// address: browsers read a name that is all numbers');
    },
  );

  it('the identifier is the host exactly: nothing is stripped from it', () => {
    expect(parseStrUrl('str://str./')).toEqual({ ok: true, domain: 'STR.str.', path: '/' });
    const literal = parseStrUrl('str://STR.1337/');
    expect(literal).toMatchObject({ ok: false, status: 400 });
    if (!literal.ok) expect(literal.reason).toMatch(/^STR\.STR\.1337 has no str:\/\/ address/);
  });

  it('the domain spelled out is still a name (the chain may hold it)', () => {
    expect(parseStrUrl('STR.1337/x')).toEqual({ ok: true, domain: 'STR.1337', path: '/x' });
  });

  it.each(refused)('refuses %s with %i', (input, status) => {
    const parsed = parseStrUrl(input);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.status).toBe(status);
      expect(parsed.reason.length).toBeGreaterThan(0);
    }
  });
});
