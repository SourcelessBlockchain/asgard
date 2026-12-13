<!-- SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
     GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE. -->

# The hostless site bundle, `sourceless-hostless-site-v1` (frozen 2026-11-18)

A whole website is ONE file that goes into a hostless space through the existing put path. The node side (Corona, pack and unpack in Node, in PR #247) and the wallet side (`src/wallet/gna-hostless.ts`, pack in the browser) must produce byte-identical bundles for the same input. Each side is tested against this page with its own fixture; once both are merged, a cross-test holds the two packers to each other.

## Bytes
```
MAGIC   = UTF-8 "sourceless-hostless-site-v1\n"           (28 bytes)
LEN     = 4-byte unsigned big-endian length of INDEX       (index ≤ 1 MiB)
INDEX   = UTF-8 canonical JSON (keys sorted, no spaces, as src/core/canonical.ts canonicalStringify):
          {"files":[{"length":<n>,"path":"<p>","sha256":"<hex>","type":"<mime>"}, ...]}
          files sorted by `path` (byte order of the UTF-8 string), no duplicates
BODY    = the files' bytes concatenated in INDEX order, no padding
```

## Rules (pack refuses, unpack refuses, both with a reason)
- **path:** UTF-8, 1–200 bytes, `/`-separated, matching `[A-Za-z0-9._~-]` per segment.
  - No empty segment, no `.` or `..` segment, no leading `/`, no backslash, no NUL. Case is significant.
  - A directory's index is the file `<dir>/index.html`. The site root's is `index.html`.
- **type:** taken from the extension, matched **case-insensitively** (`INDEX.HTML` is `text/html; charset=utf-8`, `LOGO.PNG` is `image/png`; clarified 2026-11-18), from this table only. The path itself stays case-sensitive and is stored exactly as given. An extension is looked up in the table's own entries only, so a name like `a.constructor` is `application/octet-stream`:
  | Extension | Type |
  |---|---|
  | html, htm | text/html; charset=utf-8 |
  | css | text/css; charset=utf-8 |
  | txt | text/plain; charset=utf-8 |
  | md | text/markdown; charset=utf-8 |
  | json | application/json |
  | xml | application/xml |
  | svg | image/svg+xml |
  | png | image/png |
  | jpg, jpeg | image/jpeg |
  | gif | image/gif |
  | webp | image/webp |
  | avif | image/avif |
  | ico | image/x-icon |
  | woff | font/woff |
  | woff2 | font/woff2 |
  | ttf | font/ttf |
  | otf | font/otf |
  | mp3 | audio/mpeg |
  | ogg | audio/ogg |
  | wav | audio/wav |
  | mp4 | video/mp4 |
  | webm | video/webm |
  | pdf | application/pdf |

  Anything else is `application/octet-stream`, and the gateway refuses to serve it (403). JavaScript (`.js`, `.mjs`) is ALLOWED in a bundle and its index type is `application/octet-stream`, like any other extension outside the table; the gateway serves it as `text/plain; charset=utf-8` under a CSP with `script-src 'none'`, so it is never executed.
- **sha256:** lowercase hex of the file's bytes. **length:** its byte length.
- **Limits:** at most 512 files, a file at most 4 MiB, a whole bundle at most 16 MiB.
- **Unpack checks:** the magic, the length, the canonical form of the index (re-serialise it and compare the bytes), the sort order, every path rule, every length, and every sha256. The bundle must end exactly at the last file.

## Where it lives
- **The space:** a site is the space `spaceIdFor(holderAddress, 'site', '')`. Public, price 0, so `publicSpaceKey(spaceId)` opens it.
- **Updating:** a new version of the site is a new epoch, via the existing `oort-rotate` plus publish.
- **The gateway serves:**
  - `/STR.<name>/<path>`, after `domainHolder` and `domainOf` agree and the space answer has `creatorDomainProved`, `visibility: public`, price 0 and `creatorDomain` equal to `STR.<name>`;
  - `/s/<spaceId>/<path>`, by raw id;
  - `/r/<manifestRoot>/<path>`, one version, whose bytes never change. The current one, or an earlier one while the gateway still has it in memory; `max-age=300`.

Credits: Alexandru Marius Stratulat and the SourceLess Team.
