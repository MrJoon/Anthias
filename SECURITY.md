# Security · 보안

Please use the repository Security tab to report vulnerabilities privately when enabled. If private reporting is unavailable, ask the maintainer for a private contact without describing the issue publicly. Never paste credentials, project files or reproduction details containing secrets into public issues.

- The host listener (default 4317) requires the private key in `~/.anthias/local-key` and grants full control, so keep it on loopback. Project tests cannot reach that key or port on macOS. Windows and Linux do not have this isolation, and it does not stop malicious software already running as your user. Only the authenticated listener (default 4318) belongs behind a trusted HTTPS tunnel. Stop all separately started tunnels when finished.
- Treat owner credentials as access to the computer. A Git clone isolates file changes, not the host. Review provider permissions, use trusted projects and restrict access to the authentication webhook channel.
- Keep local settings, tokens, transcripts and uploaded material private. Selected CLIs and design tools can transfer data to their providers. Review work before applying or publishing.
- Revoke lost devices, rotate exposed keys at their issuer, stop the tunnel and review activity before reconnecting. See [Remote access](docs/guide/remote.md).

취약점은 비공개로 제보하세요. PC용 4317 포트는 `~/.anthias/local-key`로 인증하지만 모든 권한을 가지므로 외부에 공개하지 마세요. macOS에서는 프로젝트 테스트가 이 키와 포트에 접근하지 못하게 격리합니다. Windows와 Linux에는 이 격리가 없으며, 같은 사용자 권한으로 실행된 악성 프로그램이 키 파일을 읽는 것까지는 막지 못합니다. 소유자 키와 인증 채널은 본인만 접근할 수 있도록 관리하고 노출 시 즉시 회수하세요. [외부 접속 안내](docs/guide/remote.ko.md)
