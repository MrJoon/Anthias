# Security · 보안

Please use the repository Security tab to report vulnerabilities privately when enabled. If private reporting is unavailable, ask the maintainer for a private contact without describing the issue publicly. Never paste credentials, project files or reproduction details containing secrets into public issues.

- Keep the unauthenticated host listener on loopback. Only the authenticated listener (default 4318) belongs behind a trusted HTTPS tunnel. Stop all separately started tunnels when finished.
- Treat owner credentials as access to the computer. A Git clone isolates file changes, not the host. Review provider permissions, use trusted projects and restrict access to the authentication webhook channel.
- Keep local settings, tokens, transcripts and uploaded material private. Selected CLIs and design tools can transfer data to their providers. Review work before applying or publishing.
- Revoke lost devices, rotate exposed keys at their issuer, stop the tunnel and review activity before reconnecting.

취약점은 비공개로 제보하세요. 인증 없이 실행되는 4317 포트는 외부에 공개하지 마세요. 소유자 키와 인증 채널은 본인만 접근할 수 있도록 관리하고 노출 시 즉시 회수하세요. [외부 접속 안내](docs/remote.md)
