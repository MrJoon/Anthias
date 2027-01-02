# 서버 구조

[English](ARCHITECTURE.en.md) · [README](../README.ko.md) · [기능별 기획 위키](spec/README.md) · [변경 내역](../CHANGELOG.md)

Anthias 서버 모듈의 폴더 구조, 이름·의존성 규칙과 루트 진입점을 정리합니다.

## 폴더 구조

서버 HTTP 계층과 도메인 코드는 모두 `server/` 아래에 둡니다. `desktop/package.json`의 패키징 필터가 `docs`, `test`, `tests` 폴더를 제외하므로 `server/` 아래 하위 폴더에는 이 이름을 쓰지 않습니다.

| 영역 | 파일 | 역할 |
|---|---|---|
| `server/` 진입·공유 상태 | [app.js](../server/app.js), [state.js](../server/state.js) | HTTP 서버 설정·인증·정적 파일·라우트 분기, 서버 공유 상태와 작업 실행 조율 |
| `server/routes/` | [state.js](../server/routes/state.js), [jobs.js](../server/routes/jobs.js), [talk.js](../server/routes/talk.js), [projects.js](../server/routes/projects.js), [settings.js](../server/routes/settings.js), [remote.js](../server/routes/remote.js), [uploads.js](../server/routes/uploads.js), [design.js](../server/routes/design.js) | 영역별 HTTP API 라우트 핸들러 |
| `server/platform/` | [platform.js](../server/platform/platform.js) | Windows 실행 경로 해석(`command`), CLI 환경 변수(`cliEnv`), 실행 중인 프로세스의 명령줄 확인(`processCommand`) |
| `server/files/` | [uploads.js](../server/files/uploads.js), [attachments.js](../server/files/attachments.js), [office-text.js](../server/files/office-text.js), [pdf-text.js](../server/files/pdf-text.js), [pdf-text-worker.js](../server/files/pdf-text-worker.js) | 업로드 폴더, 메시지·토의 첨부, Office·PDF 본문 추출 |
| `server/design/` | [design.js](../server/design/design.js), [design-board.js](../server/design/design-board.js), [design-render.js](../server/design/design-render.js) | 디자인 도구 연동(Stitch·Claude), 시안 보드, 정적 미리보기 렌더링 |
| `server/notify/` | [webhooks.js](../server/notify/webhooks.js), [slack-access.js](../server/notify/slack-access.js), [notify-language.js](../server/notify/notify-language.js), [talk-notify.js](../server/notify/talk-notify.js), [phone.js](../server/notify/phone.js) | 웹훅 전송·인증, 알림 언어, 토의 진행 요약, 패스키·휴대폰 푸시 |
| `server/ai/` | [provider-slots.js](../server/ai/provider-slots.js), [providers.js](../server/ai/providers.js), [quota.js](../server/ai/quota.js), [usage.js](../server/ai/usage.js), [usage-estimate.js](../server/ai/usage-estimate.js), [local-usage.js](../server/ai/local-usage.js), [catalog.js](../server/ai/catalog.js), [model-locks.js](../server/ai/model-locks.js), [cli-updates.js](../server/ai/cli-updates.js), [cli-logs.js](../server/ai/cli-logs.js), [metrics.js](../server/ai/metrics.js), [savings.js](../server/ai/savings.js), [exhaustion.js](../server/ai/exhaustion.js) | AI별 동시 호출 슬롯, 도구 점검, 한도·토큰 집계, 모델 카탈로그, 요금제에서 쓸 수 없는 모델 잠금, CLI 업데이트, CLI 로그 찾기, 소진·절감 계측 |
| `server/memory/` | [memory.js](../server/memory/memory.js), [session-memory.js](../server/memory/session-memory.js) | 저장소 색인, 프로젝트 공통 기억, 세션 기억과 맥락 전달 |
| `server/talk/` | [talk.js](../server/talk/talk.js), [discuss.js](../server/talk/discuss.js), [council-call.js](../server/talk/council-call.js) | 자유 토의(Talk), 다중 논의(Discuss), 공통 다중 AI 호출 |
| `server/remote/` | [devices.js](../server/remote/devices.js), [local-auth.js](../server/remote/local-auth.js), [tunnel.js](../server/remote/tunnel.js), [cloudflared.js](../server/remote/cloudflared.js) | 기기 키·권한, 로컬 인증 키, Cloudflare 터널과 `cloudflared` 설치 |
| `server/projects/` | [workspace.js](../server/projects/workspace.js), [management.js](../server/projects/management.js), [history.js](../server/projects/history.js), [earlier-history.js](../server/projects/earlier-history.js), [linked-chats.js](../server/projects/linked-chats.js), [orca-tabs.js](../server/projects/orca-tabs.js), [commands.js](../server/projects/commands.js), [explorer.js](../server/projects/explorer.js), [delivery.js](../server/projects/delivery.js), [screens.js](../server/projects/screens.js), [preview-patch.js](../server/projects/preview-patch.js), [devtools.js](../server/projects/devtools.js), [hub.js](../server/projects/hub.js) | 작업 복사본·Git, 프로젝트 관리, 대화 기록 내보내기·가져오기, 같은 컴퓨터의 이전 대화와 Claude Code·Codex 대화, CLI 명령과 스킬 목록, 파일 탐색기, 미리보기·배포·작업 전후 화면·작업 전 미리보기 패치·허브 |
| `server/review/` | [verify.js](../server/review/verify.js), [review-fix.js](../server/review/review-fix.js), [review-input.js](../server/review/review-input.js), [review-validation.js](../server/review/review-validation.js) | 자동 검증, 교차 검토 자료, 지적 수정·재검토 |
| `server/jobs/` | [workflow.js](../server/jobs/workflow.js), [runner.js](../server/jobs/runner.js), [queue.js](../server/jobs/queue.js), [slots.js](../server/jobs/slots.js), [autonomy.js](../server/jobs/autonomy.js), [failure-guidance.js](../server/jobs/failure-guidance.js), [restart.js](../server/jobs/restart.js) | 작업 실행·분할 워크플로, 대기열, 동시 실행 상한, 자율 실행, 실패 안내, 예약 재시작 |

## 이름과 import 규칙

- 폴더와 파일 이름은 모두 `kebab-case`를 씁니다.
- 내부 모듈은 확장자(`.js`, `.mjs`)를 붙인 상대 경로로 import합니다.
- 도메인 간에는 재수출(re-export)을 거치지 않고 정의된 모듈에서 직접 import합니다.

## 의존성 방향과 예외

기본 의존성 방향은 단방향입니다.

`app · routes → domain → platform`

- `server/platform/`은 다른 서버 도메인에 의존하지 않습니다.
- HTTP 계층([server/app.js](../server/app.js), [server/state.js](../server/state.js), `server/routes/`)이 도메인 모듈을 조합합니다.
- 아래 두 순환 의존은 기존 구조에서 남아 있는 허용 예외이며, 이후 별도 정리 전까지 확장하지 않습니다.
  1. `jobs ↔ review`: [server/jobs/workflow.js](../server/jobs/workflow.js)·[server/jobs/runner.js](../server/jobs/runner.js)가 [server/review/verify.js](../server/review/verify.js)·[server/review/review-fix.js](../server/review/review-fix.js)·[server/review/review-input.js](../server/review/review-input.js)·[server/review/review-validation.js](../server/review/review-validation.js)를 참조하고, [server/review/review-fix.js](../server/review/review-fix.js)가 [server/jobs/runner.js](../server/jobs/runner.js)를 참조합니다.
  2. `design ↔ projects`: [server/design/design-render.js](../server/design/design-render.js)가 [server/projects/delivery.js](../server/projects/delivery.js)를 참조하고, [server/projects/management.js](../server/projects/management.js)가 [server/design/design.js](../server/design/design.js)와 [server/design/design-board.js](../server/design/design-board.js)를 참조합니다.

## 공유 브라우저 코드와 주변 폴더

- `public/` — 브라우저 화면 자산과 서버·브라우저가 함께 쓰는 순수 JS 모듈(`routing.js`, `allocation.js`, `planner.js`, `plan-rules.js`, `depth.js`, `commands.js`, `language.js` 등)이 있습니다. 정적 파일 제공 경로는 `public/`에 고정됩니다.
- `demo/` — 공개 데모입니다. 서버를 대신하는 예시 데이터, `public/`을 GitHub Pages용으로 복사하는 빌드([demo/build.mjs](../demo/build.mjs)), README 화면 캡처([demo/shots.mjs](../demo/shots.mjs))가 있습니다. 앱은 이 폴더를 쓰지 않습니다.
- `providers/` — AI CLI별 어댑터([providers/index.js](../providers/index.js), `codex.js`, `claude.js`, `grok.js`, `gemini.js`)를 둡니다. 새 AI 도구 추가 규칙은 [AI 도구 추가](../providers/README.md)에 있습니다.
- `desktop/` — Electron 데스크톱 앱, 터널 호스트, 자동 업데이트, 패키징 스크립트([desktop/build.mjs](../desktop/build.mjs), [desktop/verify-package.cjs](../desktop/verify-package.cjs))를 둡니다.

## 루트에 남는 파일과 이유

아래 진입점 파일은 저장소 루트에 그대로 둡니다. 루트에 남는 `.js` 파일은 [server.js](../server.js)뿐입니다.

| 파일 | 남기는 이유 |
|---|---|
| [server.js](../server.js) | `package.json`, `start.mjs`, `setup.mjs`, `install-login.py`, `desktop/main.mjs`와 기존 설치 앱이 이 경로로 서버를 실행합니다. [server/app.js](../server/app.js)만 import하는 영구 shim입니다. |
| [start.mjs](../start.mjs), [setup.mjs](../setup.mjs), [bootstrap.mjs](../bootstrap.mjs) | 소스 ZIP 실행기(`Start-Mac.command`, `Start-Windows.cmd`), 로컬 실행기 설치, 런타임 의존성 자동 설치의 진입점입니다. |
| [bridge.mjs](../bridge.mjs) | 터미널과 외부 에이전트에서 `node bridge.mjs`로 호출하는 브리지 CLI입니다. |
| [doctor.mjs](../doctor.mjs) | `npm run doctor`가 실행하는 환경 점검 스크립트입니다. |
| [install-login.py](../install-login.py) | macOS launchd 자동 시작 등록 스크립트입니다. |
