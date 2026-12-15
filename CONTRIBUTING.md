# Contributing to Anthias

Korean and English contributions are welcome. 한국어와 영어로 제안할 수 있습니다.

1. Start from main. Use Node 24+ and Git. Run `npm ci`, `npm run doctor`, then `node --test --test-concurrency=3` on macOS or Linux. The Windows subset is listed in [Checks](docs/workflows/check.yml).
2. Use a temporary HOME, fake CLIs and private loopback ports in tests. Never require real credentials, webhooks, model calls or external tunnels in CI.
3. Submit one focused change. Include the operating system and distinguish real runs from simulation. Avoid screenshots of actual accounts and projects. Update [ROADMAP](ROADMAP.md) and the Korean and English guides.
4. Use the [provider guide](providers/README.md) for new CLIs. Add English labels in [language.js](public/language.js) for new controls. Keep user content and command values unchanged.

Report security issues privately using [SECURITY.md](SECURITY.md). Contributions are made under Apache-2.0.
