<div align="center">
  <img src="public/icon.svg" width="72" alt="">
  <h1>Anthias</h1>
  <p><strong>여러 AI 코딩 도구에 일을 나눠 맡기고,<br>결과를 확인한 뒤 내 코드에 반영하는 오픈소스 작업실</strong></p>
  <p>Codex · Claude Code · Gemini · Grok을 내 컴퓨터의 한 화면에서 씁니다.</p>
  <p>
    <img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-4C8BF5">
    <img alt="Runtime: Node.js 24+" src="https://img.shields.io/badge/Node.js-24%2B-36864A?logo=nodedotjs&amp;logoColor=white">
    <img alt="CLI: Codex, Claude Code, Gemini, Grok" src="https://img.shields.io/badge/CLI-Codex%20%C2%B7%20Claude%20Code%20%C2%B7%20Gemini%20%C2%B7%20Grok-6655CD">
  </p>
  <p><a href="README.md">English</a> · <strong>한국어</strong></p>
</div>

![대화 화면. 왼쪽에 실행 중·대기·반영 대기인 대화들이, 가운데에 결과와 이어서 작업하는 입력창이 보입니다.](docs/chat.png)

## 왜 Anthias인가요

AI 코딩 도구를 두 개 이상 쓰면 터미널을 오가며 같은 설명을 반복하게 됩니다. 한 도구의 한도가 끝나면 작업이 끊기고, AI가 "완료했습니다"라고 해도 맞는지 직접 확인해야 합니다.

Anthias는 이미 로그인한 도구들을 하나로 묶습니다.

1. **요청** — 대화창에 할 일을 적습니다. PC와 휴대폰 어디서든 됩니다.
2. **배정** — 작업 유형, 지난 결과, 남은 한도를 보고 AI를 고릅니다.
3. **작업** — 원본이 아닌 복사본에서 고칩니다. 한도가 끝나면 다른 AI가 이어받습니다.
4. **확인** — 검사와 테스트를 돌리고, 필요하면 다른 AI가 검토합니다.
5. **반영** — 변경을 보고 직접 반영합니다. 커밋과 푸시도 직접 결정합니다.

별도의 Anthias 계정이나 서버는 없습니다. 각 도구의 로그인과 구독을 그대로 쓰고, 기록은 내 컴퓨터에 남습니다. 요청과 코드는 선택한 AI 제공자에게 전송됩니다.

## 주요 기능

- **자동 배정** — 기록과 남은 한도를 보고 AI를 고르고, 쉬는 AI를 먼저 씁니다. 한도가 끝나면 다른 AI로 넘깁니다.
- **교차 검토** — 한 AI가 만들고 다른 AI가 요구사항별로 판정합니다. 지적은 자동으로 고치고 다시 확인합니다.
- **병렬 작업** — 큰 작업을 나눠 여러 AI가 동시에 진행하고, 나눈 갈래마다 다른 AI가 검토합니다. 여러 대화도 동시에 돌립니다.
- **토의(Talk)** — 여러 AI가 한 주제로 의견을 나누고 합의를 정리합니다. 첫 의견이 같으면 바로 끝내고, 갈리면 최대 5라운드에 연장까지 갑니다.
- **한도 관리** — 도구별 남은 한도와 초기화 시각을 보고, 정해 둔 만큼은 남겨 둡니다. 소진되면 리셋 뒤로 예약할 수 있습니다.
- **휴대폰과 알림** — 휴대폰에서 요청·승인·확인하고, Slack 등 웹훅으로 완료와 한도 알림을 받습니다.
- **파일 첨부** — 이미지, PDF, Office·한글 문서를 어떤 AI에게나 넘깁니다.
- **터미널 연동** — 다른 AI 코딩 도구에서도 `node bridge.mjs`로 같은 작업과 기록을 씁니다.

![실행 상세 화면. 요청, Gemini의 답변, Claude의 검토 판정과 검증 결과가 차례로 보입니다.](docs/detail.png)

## 시작하기

평소에 쓰는 방법은 두 가지이고, 함께 쓸 수 있습니다.

| | 쓰는 곳 | 방법 |
| --- | --- | --- |
| **데스크톱 앱** | AI 도구를 실행할 Mac 또는 Windows 컴퓨터 | Mac은 DMG를 열고 Windows는 ZIP을 풀어 Anthias.exe를 실행합니다. 앱이 도구 연결과 로그인을 돕습니다. [데스크톱 앱](docs/guide/desktop-app.ko.md) |
| **HTTPS 브라우저** | 휴대폰이나 다른 컴퓨터 | 앱을 설치한 컴퓨터에서 외부 접속을 켜고, HTTPS 주소를 열어 접속 키로 로그인합니다. [외부 접속](docs/guide/remote.ko.md) |

> [!NOTE]
> **데스크톱 앱은 아직 공개 전입니다.** 첫 릴리스는 v0.1.0이며, 공개되면 [릴리스 페이지](https://github.com/MrJoon/Anthias/releases)에 Mac용 DMG와 Windows x64용 ZIP이 올라옵니다. 그 전에는 [소스에서 실행](docs/guide/source.ko.md)하세요. 브라우저 접속 방법은 같습니다.

[시작하기](docs/guide/start.ko.md)에서 두 방법 모두 첫 답변을 받는 데까지 안내합니다.

### 첫 요청

**프로젝트 → 기존 폴더 등록**에서 Git 저장소를 추가하고 이렇게 적어 보세요.

> 이 프로젝트의 실행 방법과 테스트 명령을 확인해서 README.md에 '빠른 시작' 섹션을 추가해 줘. 다른 파일은 수정하지 마.

답변 아래 **변경 비교**에서 내용을 보고 **반영**을 누르면 원본에 적용됩니다.

### 개발자와 자동화

서버를 소스에서 실행하거나, 스크립트와 다른 AI 코딩 도구에서 작업을 맡길 수 있습니다. [Node.js 24 이상](https://nodejs.org/en/download), [Git](https://git-scm.com/downloads), 로그인한 AI 코딩 도구가 하나 이상 필요합니다.

```sh
git clone https://github.com/MrJoon/Anthias.git
cd Anthias
npm ci --omit=dev
npm start
```

다른 터미널에서 `node bridge.mjs open`으로 브라우저를 연결하세요. [소스에서 실행하기](docs/guide/source.ko.md) · [터미널에서 함께 쓰기](docs/guide/terminal.ko.md)

## 알아둘 점

- **커밋한 코드만 전달됩니다.** 작업 복사본은 마지막 커밋에서 만들어집니다.
- **복사본은 보안 격리가 아닙니다.** AI 도구는 내 계정 권한으로 실행됩니다. 신뢰하는 저장소에만 쓰세요.
- **검사 통과가 정답을 보장하지는 않습니다.** 기본 검사는 구문과 패치 형식이고, 프로젝트 테스트는 켜야 돕니다.
- **포트 4317은 공개하지 마세요.** 외부 접속은 인증 전용 포트 4318을 씁니다. [보안 안내](SECURITY.md)
- 모의 테스트로만 확인한 기능은 [아직 확인하지 못한 것](docs/verification.md)에 모아 두었습니다.
- **영어 화면에는 아직 한국어가 남아 있습니다.** 데스크톱 앱의 설치 창과 메뉴, 터미널 메시지와 일부 문구가 한국어로 나옵니다.

## 자주 묻는 질문

**AI 도구가 하나뿐이어도 되나요?**<br>
됩니다. 교차 검토, 토의, 대체 실행에만 두 개 이상이 필요합니다.

**추가 요금이 있나요?**<br>
Anthias는 무료입니다. 쓰는 AI 도구의 한도와 요금은 그대로이고, 교차 검토와 토의는 한도를 더 씁니다.

**연결한 도구가 안 보여요.**<br>
서버를 실행한 컴퓨터에서 그 도구에 로그인했는지 확인하고 설정에서 **다시 확인**을 누르세요. `npm run doctor`로도 점검할 수 있습니다.

## 문서

| 문서 | 내용 |
| --- | --- |
| [사용 가이드](docs/guide.ko.md) | 배정, 검토와 반영, 토의, 한도, 프로젝트 |
| [외부 접속과 웹훅](docs/guide/remote.ko.md) | 휴대폰 연결, 알림, 패스키 |
| [소스에서 실행하기](docs/guide/source.ko.md) · [터미널](docs/guide/terminal.ko.md) | 개발자와 자동화용 |
| [기능별 기획 위키](docs/spec/README.md) | 기능마다 정한 기준과 이유 |
| [기여하기](CONTRIBUTING.md) · [AI 도구 추가](providers/README.md) | 개발 환경, 테스트, 릴리스 |
| [변경 내역](CHANGELOG.md) · [보안](SECURITY.md) | 최근 변경과 취약점 신고 |

## 라이선스

[Apache-2.0](LICENSE)
