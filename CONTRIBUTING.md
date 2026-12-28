# Contributing to Anthias

Korean and English contributions are welcome. 한국어와 영어로 제안할 수 있습니다.

1. Start from main. Use Node 24+ and Git. Run `npm ci`, `npm run doctor`, then `node --test --test-concurrency=3` on macOS or Linux. The Windows subset is listed in [Checks](.github/workflows/check.yml).
2. Servers started by tests set `ANTHIAS_LOCAL_AUTH=off` so fixtures can call the local port. Never set it for normal use. Use a temporary HOME, fake CLIs and private loopback ports in tests. Never require real credentials, webhooks, model calls or external tunnels in CI.
3. Submit one focused change. Include the operating system and distinguish real runs from simulation. Avoid screenshots of actual accounts and projects. Update the [changelog](CHANGELOG.md) and the English and Korean guides together. State what you could not verify.
4. Use the [provider guide](providers/README.md) for new CLIs. Add English labels in [language.js](public/language.js) for new controls. Keep user content and command values unchanged.

## Documentation languages

- English is the default for the README and the user guide: `README.md`, `docs/guide.md` and `docs/guide/<page>.md`. The Korean version sits next to each file as `<name>.ko.md`.
- Keep both versions equal. Use the same headings in the same order and link to pages in the same language. `docs-links.test.js` checks this.
- [Feature specs](docs/spec/README.en.md) and [verification notes](docs/verification.en.md) keep their own rule: Korean in `<name>.md`, which is the reference, and English in `<name>.en.md`.
- Everyday use is described through the desktop app and a browser over HTTPS. Commands and running from source belong in [Run from source](docs/guide/source.md) and [Use it from a terminal](docs/guide/terminal.md).
- Do not describe installers as downloadable until a public release includes them.

Report security issues privately using [SECURITY.md](SECURITY.md). Contributions are made under the MIT License.

## Releases

Pushes and pull requests run [Checks](.github/workflows/check.yml) on Linux and Windows; run it manually to add macOS. Run **Release archive** manually on the candidate branch to check the build without creating a release. Review the Windows ZIP launch check and test the packaged app before tagging.

The first release tag is `v0.1.0`. The tag must match the version in `desktop/package.json`. A matching tag runs the build again and creates a draft with the source ZIP, Mac DMG and ZIP, Windows ZIP and SHA-256 checksums. Download the draft artifacts and verify the checksums. On a clean Windows machine, extract the ZIP and check launch and tool setup. On another device, check HTTPS sign-in through the installed app. Publish the draft after those checks and update both READMEs and desktop guides with the download links. Installed apps update from the Mac and Windows ZIPs and `SHA256SUMS`, so do not rename or remove them. [Release workflow](.github/workflows/release.yml)

후보 브랜치에서 **Release archive**를 수동 실행하면 릴리스 초안 없이 패키지와 Windows ZIP 실행을 검사합니다. 첫 태그는 `v0.1.0`이며 `desktop/package.json`의 버전과 일치해야 합니다. 태그는 검사와 빌드를 다시 실행한 뒤 Mac DMG·ZIP, Windows ZIP과 SHA-256 체크섬을 초안에 모읍니다. 깨끗한 Windows에서 압축 해제, 실행과 도구 설정을 확인하고, 다른 기기에서 앱을 통한 HTTPS 로그인도 확인한 뒤 초안을 공개하세요. 공개 이후 한영 README와 데스크톱 가이드의 다운로드 안내를 갱신합니다. 설치된 앱은 Mac·Windows ZIP과 `SHA256SUMS`로 업데이트하므로 이름을 바꾸거나 빼지 마세요.
