# 원격 접속과 기기 권한

[위키 목차](README.md) · [English](remote-access.en.md) · 사용 방법: [외부 접속과 메신저 알림](../guide/remote.ko.md)

## 목적

휴대폰이나 다른 PC에서도 작업을 맡기고 확인하되, 기기마다 맡은 권한만 쓰게 합니다.

## 현재 동작

### 포트

- `4317`은 이 PC 전용이며 로컬 키가 필요합니다. 외부에 공개하지 않습니다.
- `4318`은 인증한 기기만 씁니다. 외부 주소는 이 포트에만 연결합니다.
- 이 PC의 기본 브라우저로 처음 들어갈 때는 데스크톱 앱 메뉴의 **브라우저에서 열기**(서버가 켜져 있을 때만 활성)로 기존 `localLink`의 60초짜리 1회용 링크를 바로 열 수 있습니다. 링크나 키는 화면·로그·클립보드에 남기지 않습니다. 웹의 로컬 로그인 화면(`#localLogin`)은 한 번만 확인하는 이유와 **브라우저에서 열기** 방법을 안내하고, `node bridge.mjs open` 명령어와 로컬 접속 키 입력칸은 접힌 **개발자용** 안에 둡니다. 원격 접속 로그인 화면(접속 키, 메신저 인증번호, 패스키)은 그대로 유지합니다.

### cloudflared 설치

- `cloudflared`가 없으면 Mac(arm64·x64)과 Windows(x64·arm64)에서는 **설치하고 켜기**를 보여 줍니다. 무엇을, 어디서, 어디에 설치하는지 묻고 동의할 때만 `POST /tunnel`에 `install`을 보냅니다. 켜기(`start`)만으로는 내려받지 않습니다.
- Cloudflare 공식 GitHub의 최신 릴리스에서 이 OS와 CPU용 파일을 고릅니다. 저장소의 `releases/download/` 아래 HTTPS 주소와 리디렉션된 GitHub 파일 저장소만 허용하고, 크기는 200MB까지입니다.
- 릴리스에 적힌 SHA-256과 맞아야 압축을 풀거나 실행합니다. SHA-256이 없으면 설치하지 않습니다. 검사를 마친 파일을 이름 바꾸기 한 번으로 `~/.anthias/cloudflared`(Windows는 `.exe`)에 둡니다. 실패하면 임시 파일을 지우고 기존 파일은 그대로 둡니다.
- 설치가 끝나면 외부 접속을 켭니다. 동시에 요청해도 한 번만 설치합니다. 외부 접속을 끄거나 서버·앱을 종료하면 내려받기를 멈추고 터널을 켜지 않습니다.
- 20초 안에 끝나지 않으면 서버가 `202`로 먼저 답하고, 화면은 `/state`의 `installing`으로 진행을 표시합니다.
- 자동 설치가 안 되는 곳과 실패했을 때는 운영체제에 맞는 직접 설치 방법을 알립니다. Windows에서는 `winget`이 설치하는 `Program Files\cloudflared`와 `Program Files (x86)\cloudflared` 폴더도 찾으며, `where`와 `cloudflared` 실행 시 콘솔 창을 숨깁니다(`windowsHide`). 다시 확인(`refresh`)에서 설치가 확인되면 이전 미설치·설치 오류를 지우고 실제 실행 오류는 유지합니다.

### 독립 실행 서버의 외부 주소

launchd나 `node server.js`로 실행한 서버에 적용합니다. 데스크톱 앱은 [앱이 터널을 관리](desktop-app.md)합니다.

- 서버를 재시작하거나 종료해도 `cloudflared`는 별도 프로세스로 계속 실행됩니다. 서버가 꺼진 동안에는 주소가 응답하지 않습니다.
- 서버 데이터 폴더의 `tunnel.json`에 켜짐 여부, pid, 외부 주소, 로컬 포트, 시작 시각만 적습니다. 키는 적지 않습니다. `cloudflared` 출력은 같은 폴더의 `tunnel.log`에 남습니다.
- 서버는 두 포트를 연 뒤에 기록을 확인합니다. pid가 살아 있고, 명령줄이 Anthias가 시작한 `cloudflared`이며, 같은 로컬 포트에 연결되어 있고, 외부 주소가 8초 안에 응답할 때만 이어받습니다.
- 하나라도 맞지 않으면 새 터널을 시작하고 주소가 바뀝니다. 남은 프로세스는 Anthias가 시작한 `cloudflared`로 확인될 때만 종료합니다. PC를 다시 시작한 뒤에도 외부 접속이 켜져 있었다면 새 주소로 켭니다.
- 외부 접속은 소유자가 끄거나 `cloudflared`가 스스로 끝날 때 꺼집니다. 끄는 도중 서버가 죽으면 다음 서버가 마저 끕니다. 서버 실행 중에 `cloudflared`가 스스로 끝나면 오류를 표시하고 자동으로 다시 켜지 않습니다.
- 명령줄은 Mac과 Linux에서 `ps`, Windows에서 PowerShell로 읽습니다. 읽을 수 없는 환경에서는 이전처럼 서버와 함께 터널을 끕니다.

### 기기 권한

기기 키는 1·7·30일 동안 유효하고 언제든 회수할 수 있습니다.

| 기기 | 할 수 있는 일 |
|---|---|
| 소유자 | 서버 PC와 같습니다. 일부 작업은 확인 암호를 요구합니다 |
| 협업자 | 지정된 프로젝트에서 요청하고, 승인을 받으면 실행합니다 |
| 게스트 | 지정된 프로젝트를 조회합니다 |

- 확인 암호는 8자 이상이고, 5번 틀리면 1분 동안 막습니다. 반영·커밋·푸시·되돌리기, 배포, 즉시 재시작, 배정 설정, 파일 편집, 미리보기 시작처럼 되돌리기 어렵거나 코드를 실행하는 일에 요구합니다.
- 소유자 기기는 PC와 다른 프로젝트를 볼 수 있습니다. 협업자와 게스트는 외부 접속에 쓰도록 지정한 프로젝트만 봅니다.
- 원격 작업은 만든 기기나 로그인을 소유자로 기록합니다. 이름은 비교에 쓰지 않습니다.
- 소유자가 아닌 원격 기기에는 테스트 로그 원문과 서버 경로를 보내지 않습니다.

### 서버 PC에서만 하는 일

소유자 기기도 기기 키 발급·회수, 웹훅 설정, 터널 설정과 `cloudflared` 설치(`/tunnel` 라우트에서도 외부 접속을 `403`으로 거절), 외부 채점(`grade`), AI 연결 검사는 할 수 없습니다.

## 합의된 결정과 이유

| 날짜 | 결정 | 이유 | 근거 |
|---|---|---|---|
| 2026-12-17 | 로컬 포트에도 인증을 요구한다 | 근거 기록 없음 | `ac92ecc` |
| 2026-12-22 | 기기와 터미널이 각자 프로젝트를 본다 | 한쪽에서 바꿔도 다른 쪽에 영향을 주지 않는다 | `227d0ff` |
| 2026-12-22 | 소유자 기기의 반영하고 커밋에 확인 암호를 요구한다 | 최종 검토에서 빠진 것이 결함으로 확인됐다 | `c6791e5` |
| 2026-12-25 | 다시 접속하면 보낸 요청이 접수됐는지 알려 준다 | 새 탭이나 다시 로그인한 뒤에는 앞 요청이 도착했는지 알 수 없었다 | `59e3dd1` |
| 2026-12-25 | 재시작은 진행 중인 작업을 기다린다 | 재시작하면 실행 중인 작업이 모두 중단됐다 | `2862972` |
| 2026-12-27 | **원격과 소유자 기기 동일 권한 원칙** — 소유자 기기는 이 PC가 하는 일을 모두 한다 | 근거 기록 없음 | `3b0a184`, 이 위키를 만든 요청 |
| 2026-12-31 | 보낸 요청 배너는 미접수·확인할 수 없음일 때만 띄운다 | 보낸 메시지가 대화에 보이는데 배너가 계속 화면을 가리고 매번 ×를 눌러야 했다 | 사용자 요청 |
| 2026-12-29 | 서버를 재시작해도 외부 주소를 유지한다 | 재시작할 때마다 휴대폰에서 다시 로그인해야 했다 | 사용자 요청 |
| 2027-01-02 | `cloudflared`가 없으면 확인받고 공식 GitHub에서 설치한다 | 터미널을 쓰지 않는 사람도 외부 접속을 켤 수 있게 한다 | 사용자 요청 |

위의 서버 PC 전용 기능은 이 원칙의 예외입니다. 예외로 둔 이유는 **근거 기록 없음**이며, 사용 안내에는 PC에서 관리한다고만 적혀 있습니다.

## 바꾸면 안 되는 것

- 새 기능의 소유자 기기 권한을 서버 PC보다 좁게 만들려면 먼저 사용자에게 확인합니다.
- `4317`을 외부에 열지 않습니다.
- 협업자의 작업은 승인 없이 실행하지 않습니다. 게스트는 실행하지 못합니다.
- 소유자 판단에 기기 이름을 쓰지 않습니다.
- 사용자가 확인하기 전에는 `cloudflared`를 내려받지 않고, SHA-256이 맞기 전에는 압축을 풀거나 실행하지 않습니다.
- 터널 기록에 키를 적지 않고, Anthias가 시작한 `cloudflared`로 확인되지 않은 프로세스는 이어받거나 종료하지 않습니다.

## 관련 코드 파일

- [devices.js](../../server/remote/devices.js) — 기기 키, 권한, 확인 암호 대상
- [server/app.js](../../server/app.js), [server/routes/remote.js](../../server/routes/remote.js), [local-auth.js](../../server/remote/local-auth.js) — 접속 구분, 로컬 인증과 원격 제어 라우트
- [server/notify/slack-access.js](../../server/notify/slack-access.js), [server/notify/phone.js](../../server/notify/phone.js) — 웹훅 로그인, 패스키와 푸시
- [tunnel.js](../../server/remote/tunnel.js), [desktop/tunnel.mjs](../../desktop/tunnel.mjs) — 외부 주소
- [cloudflared.js](../../server/remote/cloudflared.js) — `cloudflared` 다운로드, 검사와 설치
- [restart.js](../../server/jobs/restart.js) — 재시작 예약

## 관련 테스트

- [station.test.js](../../test/station.test.js), [server.test.js](../../test/server.test.js), [remote-owner.test.js](../../test/remote-owner.test.js), [local-auth.test.js](../../test/local-auth.test.js), [security-hardening.test.js](../../test/security-hardening.test.js)
- [request-status-server.test.js](../../test/request-status-server.test.js), [reconnect.test.js](../../test/reconnect.test.js), [restart-server.test.js](../../test/restart-server.test.js), [restart-safety.test.js](../../test/restart-safety.test.js)
- [tunnel.test.js](../../test/tunnel.test.js), [tunnel-restart.test.js](../../test/tunnel-restart.test.js), [cloudflared.test.js](../../test/cloudflared.test.js), [mobile.test.js](../../test/mobile.test.js)

## 확인하지 못한 것

- **화면 안내와 서버의 차이** — 첫 실행 안내는 소유자 기기가 확인 암호로 연결 검사를 할 수 있다고 하지만, 코드를 읽어 보면 서버가 `/providers` 요청을 거절합니다. 실제로 눌러 확인하지는 않았습니다. 어느 쪽에 맞출지는 정하지 않았습니다.
- 실제 `cloudflared`와 실제 휴대폰으로 서버 재시작 뒤에도 주소와 로그인이 유지되는지, Windows에서 터널을 이어받는지
- 실제 화면의 **설치하고 켜기** 버튼으로 설치하는 것과 Windows에서 `cloudflared`를 설치하고 켜는 것
- 물리 iPhone의 푸시와 패스키, 실제 휴대폰에서의 재시작과 재전송
