# Contributing to Anthias

Korean and English contributions are welcome. 한국어와 영어로 제안할 수 있습니다.

1. Start from main. Use Node 24+ and Git. Run `npm ci`, `npm run doctor`, then `node --test --test-concurrency=3` on macOS or Linux. The Windows subset is listed in [Checks](.github/workflows/check.yml).
2. Servers started by tests set `ANTHIAS_LOCAL_AUTH=off` so fixtures can call the local port. Never set it for normal use. Use a temporary HOME, fake CLIs and private loopback ports in tests. Never require real credentials, webhooks, model calls or external tunnels in CI.
3. Submit one focused change. Include the operating system and distinguish real runs from simulation. Avoid screenshots of actual accounts and projects. Update the [changelog](CHANGELOG.md) and the Korean and English guides. State what you could not verify.
4. Use the [provider guide](providers/README.md) for new CLIs. Add English labels in [language.js](public/language.js) for new controls. Keep user content and command values unchanged.

Report security issues privately using [SECURITY.md](SECURITY.md). Contributions are made under Apache-2.0.

## Releases

Pushes and pull requests run [Checks](.github/workflows/check.yml) on Linux, macOS and Windows. A tag matching `v*` runs the tests and creates a [draft release](.github/workflows/release.yml) with a ZIP and SHA-256 checksums. Review the draft before publishing.
