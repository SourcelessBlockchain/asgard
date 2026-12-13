// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { beforeAll, describe, expect, it } from 'vitest';

import { loadSiteWith } from '../src/load.js';
import { SITE_CSP, UNTYPED_REFUSAL, siteResponse } from '../src/response.js';
import type { VerifiedSite } from '../src/types.js';
import { siteDoors } from './helpers.js';

let site: VerifiedSite;

beforeAll(async () => {
  const { chain, holder } = siteDoors();
  const loaded = await loadSiteWith(chain, 'STR.fixture', { holder });
  if (!loaded.ok) throw new Error(loaded.reason);
  site = loaded.site;
});

const text = (body: Uint8Array): string => new TextDecoder().decode(body);

describe('SITE_CSP', () => {
  it('is PLAN.md rule 5 exactly', () => {
    expect(SITE_CSP).toBe("sandbox; default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; media-src 'self'; script-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
  });
});

describe('siteResponse', () => {
  it('serves index.html for the root, under the inert headers', () => {
    for (const path of ['', '/', '/index.html', 'index.html', '/?x=1']) {
      const answer = siteResponse(site, path);
      expect(answer.status, path).toBe(200);
      expect(answer.headers).toMatchObject({
        'Content-Security-Policy': SITE_CSP,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Type': 'text/html; charset=utf-8',
      });
      expect(answer.headers['Content-Length']).toBe(String(answer.body.length));
      expect(text(answer.body)).toContain('<h1>Fixture</h1>');
    }
  });

  it('maps a directory path to its index.html, and redirects a bare directory to its slash', () => {
    const answer = siteResponse(site, '/about/');
    expect(answer.status).toBe(200);
    expect(text(answer.body)).toContain('About');
    const bare = siteResponse(site, '/about');
    expect(bare.status).toBe(308);
    expect(bare.headers.Location).toBe('about/');
    expect(bare.headers['Content-Security-Policy']).toBe(SITE_CSP);
  });

  const types: Array<[string, string, boolean]> = [
    ['/style.css', 'text/css; charset=utf-8', false],
    ['/data.json', 'application/json', false],
    ['/docs/guide.md', 'text/markdown; charset=utf-8', false],
    ['/img/LOGO.PNG', 'image/png', false],
    ['/img/big.png', 'image/png', false],
    // JavaScript is never run: it goes out as text.
    ['/app.js', 'text/plain; charset=utf-8', false],
    ['/lib.mjs', 'text/plain; charset=utf-8', false],
    // A PDF reader runs its own scripts outside the CSP, so a PDF is a download.
    ['/docs/paper.pdf', 'application/pdf', true],
  ];

  // Anything the table does not type is not served at all (corona.ts:179-187, albedo-answer.ts:47):
  // a download is still a file a visitor can save and run, and an extension list always misses one.
  it.each(['/setup.exe', '/a.constructor', '/README'])('%s is refused with 403', (path) => {
    const answer = siteResponse(site, path);
    expect(answer.status).toBe(403);
    expect(text(answer.body)).toBe(`${UNTYPED_REFUSAL}\n`);
    expect(answer.headers['Content-Type']).toBe('text/plain; charset=utf-8');
    expect(answer.headers['Content-Disposition']).toBeUndefined();
    expect(answer.headers['Content-Security-Policy']).toBe(SITE_CSP);
  });
  it.each(types)('%s is %s (attachment %s)', (path, type, attachment) => {
    const answer = siteResponse(site, path);
    expect(answer.status).toBe(200);
    expect(answer.headers['Content-Type']).toBe(type);
    expect(answer.headers['Content-Security-Policy']).toBe(SITE_CSP);
    expect(answer.headers['X-Content-Type-Options']).toBe('nosniff');
    const name = path.slice(path.lastIndexOf('/') + 1);
    expect(answer.headers['Content-Disposition']).toBe(attachment ? `attachment; filename="${name}"` : undefined);
    expect(answer.headers.ETag).toBe(`"${site.entry(path.slice(1))!.sha256}"`);
  });

  it('serves the verified bytes, as a copy the caller may keep', () => {
    const answer = siteResponse(site, '/app.js');
    expect(text(answer.body)).toBe('document.title = "ran";\n');
    answer.body.fill(0);
    expect(text(siteResponse(site, '/app.js').body)).toBe('document.title = "ran";\n');
  });

  it('refuses traversal and malformed paths with 400, under the same headers', () => {
    for (const path of ['/../index.html', '/a/../../x', '/./index.html', '//index.html', '/%2e%2e/x', '/a%2Fb', '/a\\b', '/a%00', '/a b']) {
      const answer = siteResponse(site, path);
      expect(answer.status, path).toBe(400);
      expect(answer.headers['Content-Security-Policy']).toBe(SITE_CSP);
      expect(answer.headers['Content-Type']).toBe('text/plain; charset=utf-8');
    }
  });

  it('answers 404 for a file the site does not hold', () => {
    const answer = siteResponse(site, '/nope.html');
    expect(answer.status).toBe(404);
    expect(answer.headers['Content-Security-Policy']).toBe(SITE_CSP);
    expect(siteResponse(site, '/constructor').status).toBe(404);
    expect(siteResponse(site, '/__proto__').status).toBe(404);
  });
});

describe('response.ts header', () => {
  it('says untyped files are refused with 403, not sent as downloads', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../src/response.ts', import.meta.url), 'utf8');
    const header = source.slice(source.indexOf('/**'), source.indexOf('*/') + 2);
    expect(header).not.toMatch(/goes out as a download/);
    expect(header).toMatch(/refused with 403/);
  });
});
