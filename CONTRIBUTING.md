# Contributing

SourceLess Asgard is published **source-visible**: anyone can read it, and the SourceLess Team develops it. We welcome:

- **Questions and discussion** — open a [Discussion](https://github.com/SourcelessBlockchain/asgard/discussions) or an issue.
- **Bug reports** — in the SDKs, the resolver or the documentation, using the issue templates.
- **Documentation fixes** — typos, unclear passages, broken links.
- **Security reports** — privately, as described in [SECURITY.md](SECURITY.md).

## Pull requests

1. Open an issue first for anything larger than a documentation fix.
2. Keep changes small and focused; include a test for any SDK change.
3. Run `npm ci --legacy-peer-deps && npm run build && npm run typecheck && npm test` and `npm run test:python`.
4. By submitting a pull request you agree to the contribution terms in section 5 of [LICENSE](LICENSE).

## Developer licenses

Building an application on SourceLess Asgard with these SDKs? Write to **alex@sourceless.net** for a developer license.

All participation is covered by our [Code of Conduct](CODE_OF_CONDUCT.md).
