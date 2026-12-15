# Anthias 사용 설정 · Workspace settings

## 한국어

1. Node.js 24 이상에서 저장소 폴더를 열고 `npm run doctor`로 설치를 진단합니다. AI 도구 하나만 있어도 시작할 수 있습니다. 로그인 여부는 설정 → 모델과 도구에서 연결 확인을 누르세요.
2. 자동 선택에서 참여할 AI를 고릅니다. 직접 선택만 쓰려면 자동 선택을 끄세요. 실패 시 다른 AI에 요청을 넘기지 않으려면 대체 실행도 끄세요. 민감한 작업은 전송 전에 선택한 계정과 프로젝트를 확인하세요.
3. 디자인 영역에서 Stitch 또는 Claude를 선택합니다. Stitch 요청이 접수되면 프로젝트 링크에서 진행 상황을 확인하세요. Claude Code의 정적 SVG와 Claude Design의 Artifact 링크는 별개입니다. 로그인해도 비대화형 실행 권한에 따라 링크가 생성되지 않을 수 있습니다.
4. 대시보드에서 잔여 한도와 비교 표본을 확인합니다. 원격 즉시 실행과 로컬 작업은 구분합니다. 반영 지연, 표시 단위, 다른 앱의 사용 때문에 잔여 한도 변화만으로 절감률을 확정할 수 없습니다.
5. [원격 설정](remote.md)을 먼저 읽으세요. 인증 웹훅은 본인만 읽을 수 있는 채널을 사용합니다. 작업 알림은 별도 채널로 보낼 수 있습니다. URL은 비밀번호처럼 관리하세요.

## English

1. Run `npm run doctor` with Node.js 24 or newer. Install one AI CLI and verify sign-in under Settings → Models and tools.
2. Select eligible providers for automatic routing. Turn off automatic routing for manual selection. Disable fallback separately to prevent retries with another provider. Check the account and project before submitting sensitive work.
3. Choose Stitch or Claude in the design panel. Open the Stitch project to check progress after submission. Claude Code can produce a static SVG. Claude Design links require Artifact access in the non-interactive session.
4. Check remaining quota and comparison samples on the dashboard. Direct remote requests and local runs are measured separately. Rounding, refresh delays and unrelated usage limit the accuracy of savings estimates.
5. Keep the authentication webhook private. Route job notifications separately if sharing with a team. Treat webhook URLs as credentials. Five failed attempts against active codes from one IP within 24 hours trigger a 24-hour block. Successful verification resets the counter.

## Webhooks

Slack, Discord, Google Chat, Teams, Mattermost, Telegram and custom HTTPS endpoints are supported. Custom endpoints receive a JSON POST with a `text` field. Telegram uses `https://api.telegram.org/bot<TOKEN>/sendMessage?chat_id=<ID>`. Redirects are rejected. Never paste live URLs into issues or screenshots.

## Releases

The [workflow templates](workflows/) are inactive. A maintainer with workflow permissions can copy both YAML files into `.github/workflows/` and push them to enable checks and releases.

현재 자동화는 비활성 상태입니다. 워크플로 권한이 있는 관리자가 두 YAML 파일을 `.github/workflows/`로 복사해 푸시하면 활성화됩니다.

Once enabled, version tags matching `v*` trigger tests and a draft release with a ZIP and SHA-256 checksums. Review the draft before publishing. See [contributing](../CONTRIBUTING.md) and [security](../SECURITY.md).
