# 소스에서 실행하기

[가이드 목차](../guide.ko.md) · [English](source.md)

개발자와 자동화용 안내입니다. [설치 파일이 공개되기](desktop-app.ko.md#설치하기) 전에 Anthias를 써 보려는 분도 이 방법을 쓰세요. 평소 사용법은 [시작하기](start.ko.md)에 있습니다.

[Windows](#windows) · [Mac](#mac) · [Git으로 받기](#git으로-받기) · [문제 해결](#문제-해결)

## 컴퓨터 준비하기

### Windows

1. [Node.js 다운로드](https://nodejs.org/en/download)에서 **24 이상 LTS → Windows Installer(.msi)**를 받아 설치하세요. Anthias를 실행하는 프로그램입니다.
2. [Git for Windows](https://git-scm.com/download/win)를 기본 옵션으로 설치하세요. Git은 파일 변경 이력을 저장합니다.
3. 시작 메뉴에서 **명령 프롬프트**를 검색해 새 창을 열고 [AI 도구 연결](#ai-도구-연결)로 이동하세요.

### Mac

1. [Node.js 다운로드](https://nodejs.org/en/download)에서 **24 이상 LTS → macOS Installer(.pkg)**를 받아 설치하세요.
2. **⌘ + 스페이스**를 누르고 **터미널**을 검색해 엽니다. `git --version`을 입력하고 Return을 누르세요. 설치 창이 뜨면 설치를 마치고 터미널을 다시 여세요.
3. [AI 도구 연결](#ai-도구-연결)로 이동하세요.

## AI 도구 연결

이미 Codex 등 지원 도구에 로그인했다면 [소스 ZIP으로 실행하기](#소스-zip으로-실행하기)로 넘어가세요. 처음이라면 아래 명령을 **한 줄씩** 복사해 붙여넣고 Enter를 누릅니다. 첫 줄이 끝난 뒤 다음 줄을 실행하세요.

```text
npm install -g @openai/codex
codex login
```

브라우저에서 로그인하고 명령 창으로 돌아옵니다. [Codex 공식 안내](https://developers.openai.com/codex/cli/)에서 계정과 설치 방법을 확인할 수 있습니다. 사용하는 계정에 따라 이용 한도나 요금이 적용됩니다.

## 소스 ZIP으로 실행하기

[Anthias 저장소](https://github.com/MrJoon/Anthias)에서 **Code → Download ZIP**을 선택하세요. 앱 설치 파일이 아니라 소스 코드입니다. Windows에서는 내려받은 파일을 마우스 오른쪽 버튼으로 클릭한 뒤 **모두 압축 풀기**를 선택하세요. Mac에서는 ZIP을 두 번 클릭합니다. 압축을 푼 폴더에서 아래 파일을 실행합니다.

| 컴퓨터 | 두 번 클릭할 파일 |
|---|---|
| Windows | **Start-Windows.cmd** |
| Mac | **Start-Mac.command** |

실행 창을 열어 두세요. 브라우저는 로그인된 상태로 자동으로 열립니다. 열리지 않으면 같은 실행 파일을 한 번 더 두 번 클릭하세요. 한 번 연결한 브라우저는 다음부터 [Anthias](http://127.0.0.1:4317) 주소로 바로 열 수 있습니다.

이제 [첫 답변 받기](start.ko.md#첫-답변-받기)로 이어 가세요.

## Git으로 받기

```sh
git clone https://github.com/MrJoon/Anthias.git
cd Anthias
npm ci --omit=dev
npm start
```

다른 터미널에서 `node bridge.mjs open`을 실행하면 이 컴퓨터의 브라우저가 로그인된 상태로 열립니다. `npm run doctor`는 Node.js, Git과 AI 도구를 점검합니다.

- **로그인할 때 자동 시작(macOS)** — `python3 install-login.py`를 실행하면 launchd가 서버를 시작하고 계속 켜 둡니다. [중지와 자동 재개](work.ko.md#중지와-자동-재개)
- **자동화** — 스크립트와 다른 AI 코딩 도구에서 `node bridge.mjs`로 작업을 맡기고, 결과를 읽고, 서버를 재시작할 수 있습니다. [터미널에서 함께 쓰기](terminal.ko.md)
- **개발** — 테스트 명령과 규칙은 [기여하기](../../CONTRIBUTING.md)에 있습니다.

## 문제 해결

- **종료와 재실행** — 실행 창에서 Ctrl+C를 누릅니다. 다음에는 같은 실행 파일만 두 번 클릭하세요. 마지막 프로젝트가 다시 열릴 수 있습니다.
- **node, npm, git 또는 codex를 찾지 못한다면** — 해당 설치를 마친 뒤 실행 창과 앱을 닫고 다시 여세요. Windows에서는 PowerShell 대신 명령 프롬프트를 사용하세요.
- **실행 파일이 열리지 않는다면** — 신뢰하는 배포본인지 확인하세요. Windows는 압축을 푼 폴더의 주소 표시줄에 `cmd`를 입력해 Enter를 누르세요. Mac은 터미널에서 `cd ` 뒤에 폴더를 끌어 놓고 Enter를 누르세요. 두 환경 모두 `node start.mjs`를 실행하면 오류를 확인할 수 있습니다.
- **접속 키를 입력하라고 나온다면** — 처음 쓰는 브라우저입니다. 실행 파일을 다시 두 번 클릭하거나 Anthias 폴더에서 `node bridge.mjs open`을 실행하세요.
- **이미 실행 중이라면** — 실행기가 켜져 있는 Anthias를 브라우저로 엽니다. 연습 프로젝트를 쓰려면 기존 서버를 먼저 종료하세요. 개발용 `npm start`와 연습 실행기는 시작 폴더가 달라 작업 기록도 분리됩니다.

Windows 실행 경로는 모의 테스트를 거쳤으며 실제 Windows PC 확인은 남아 있습니다.
