# 데스크톱 앱

[위키 목차](README.md) · [English](desktop-app.en.md) · 사용 방법: [데스크톱 앱](../guide/desktop-app.ko.md)

## 목적

터미널을 쓰지 않고도 Anthias를 설치하고 실행하게 합니다.

## 현재 동작

- **서버** — `4317`에서 인증된 Anthias가 실행 중이면 그 서버에 연결하고 새로 띄우지 않습니다. 다른 프로그램이 포트를 쓰면 오류를 보여 줍니다. 직접 띄운 서버가 꺼지면 다시 시작하되 4번 실패하면 멈춥니다.
- **설치와 로그인** — Git과 AI 도구 4개를 점검합니다. Codex와 Claude Code는 앱에 든 npm으로 `~/.anthias/tools`에 설치하고, 나머지는 공식 안내를 엽니다. 로그인은 터미널에서 합니다.
- **외부 주소** — 앱이 터널을 관리하므로 서버만 재시작하면 주소가 유지됩니다. 앱이나 PC를 다시 시작하면 바뀝니다.
- **종료** — 창을 닫아도 메뉴 막대나 트레이에 남습니다. **종료**는 앱이 시작한 서버와 터널만 끕니다.
- **업데이트** — 앱을 열 때와 6시간마다 확인합니다. GitHub 정식 릴리스에 맞는 DMG 또는 ZIP이 올라오면 다운로드를 안내합니다.
- 배포 파일에는 서명이 없습니다. 화면은 `contextIsolation`과 샌드박스를 켜고 실행합니다.
- **설정 IPC** — 현재 설정 창의 메인 프레임이 앱에 포함된 `setup.html`의 정확한 URL을 열었을 때만 설정 명령을 받습니다. 같은 파일을 연 하위 프레임도 거부합니다.
- **알림** — 본 창의 메인 프레임과 요청 문서가 모두 `http://127.0.0.1:4317` 출처일 때만 알림 권한을 허용합니다. 권한 조회 시에는 요청 출처도 확인합니다. 설정 창과 하위 프레임에는 권한을 주지 않습니다.
- **릴리스 검증** — 초안을 만들기 전에 Windows ZIP 압축 해제와 실행, 앱 창, 내장 Node.js와 두 포트의 인증 응답을 검사합니다.

## 합의된 결정과 이유

| 날짜 | 결정 | 이유 | 근거 |
|---|---|---|---|
| 2026-12-28 | 데스크톱 앱을 제공한다 | 터미널 없이 설치하게 한다 | `949bfea` |
| 2026-12-28 | 실행 중인 서버가 있으면 다시 쓴다 | 근거 기록 없음 | `949bfea` |
| 2026-12-28 | 앱이 터널을 관리한다 | 서버를 재시작해도 주소가 유지된다 | `949bfea` |
| 2026-12-28 | Windows는 ZIP으로 배포하고 v0.1.0부터 시작한다 | 압축을 풀고 Anthias.exe로 실행할 수 있다 | 사용자 요청 |
| 2026-12-28 | 서명 없이 배포한다 | 근거 기록 없음 | `949bfea` |

## 바꾸면 안 되는 것

- 실행 중인 서버 옆에 두 번째 서버를 띄우지 않습니다.
- 앱을 종료해도 앱이 시작하지 않은 서버는 끄지 않습니다.
- AI 도구의 로그인 정보를 앱이 대신 받거나 저장하지 않습니다.

## 관련 코드 파일

- [desktop/main.mjs](../../desktop/main.mjs), [desktop/controller.mjs](../../desktop/controller.mjs) — 창, 메뉴, 서버 관리
- [desktop/tools.mjs](../../desktop/tools.mjs), [desktop/setup.js](../../desktop/setup.js) — 도구 점검과 설치
- [desktop/tunnel.mjs](../../desktop/tunnel.mjs) — 외부 주소
- [desktop/build.mjs](../../desktop/build.mjs), [release.yml](../../.github/workflows/release.yml) — 빌드와 배포

## 관련 테스트

- [desktop/controller.test.mjs](../../desktop/controller.test.mjs), [tunnel.test.js](../../tunnel.test.js), [release.test.js](../../release.test.js)

## 확인하지 못한 것

Apple Silicon Mac에서 DMG를 설치하고 도구 점검 화면과 **시작하기**를 거쳐 앱 창이 기존 서버에 연결되는 것을 확인했습니다. [검증 기록](../verification.md)에는 실제 HTTPS 검사와 남은 항목을 정리했습니다.

- 메뉴 막대 메뉴, 개별 도구 설치·로그인 버튼, 실제 알림
- 앱이 서버를 직접 띄우는 경우와 서버 재시작 뒤 주소 유지
- 업데이트, Intel Mac과 Windows 빌드·실기기
- 내려받은 파일을 처음 열 때의 macOS 경고
