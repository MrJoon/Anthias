<div align="center">
  <img src="public/icon.svg" width="72" alt="">
  <h1>Anthias</h1>
  <p><strong>여러 AI 코딩 도구에 일을 나눠 맡기고,<br>결과를 확인한 뒤 내 코드에 반영하는 오픈소스 작업실</strong></p>
  <p>Codex · Claude Code · Gemini · Grok을 내 컴퓨터의 한 화면에서 씁니다.</p>
  <p>
    <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-4C8BF5">
    <img alt="Runtime: Node.js 24+" src="https://img.shields.io/badge/Node.js-24%2B-36864A?logo=nodedotjs&amp;logoColor=white">
    <img alt="CLI: Codex, Claude Code, Gemini, Grok" src="https://img.shields.io/badge/CLI-Codex%20%C2%B7%20Claude%20Code%20%C2%B7%20Gemini%20%C2%B7%20Grok-6655CD">
  </p>
  <p><a href="https://github.com/MrJoon/Anthias/releases/latest"><strong>Mac·Windows용 내려받기</strong></a> · <a href="https://mrjoon.github.io/Anthias/?lang=ko"><strong>데모 써보기</strong></a> · <a href="#시작하기">시작하기</a></p>
  <p><a href="README.md">English</a> · <strong>한국어</strong></p>
</div>

## 왜 Anthias인가요

AI 코딩 도구를 두 개 이상 쓰면 터미널을 오가며 같은 설명을 반복하게 됩니다. 한 도구의 한도가 끝나면 작업이 끊기고, AI가 "완료했습니다"라고 해도 맞는지 직접 확인해야 합니다.

Anthias는 이미 로그인한 도구들을 하나로 묶습니다.

1. **요청** — 대화창에 할 일을 적습니다. PC와 휴대폰 어디서든 됩니다.
2. **배정** — 작업 유형, 지난 결과, 남은 한도를 보고 AI를 고릅니다.
3. **작업** — 원본이 아닌 복사본에서 고칩니다. 한도가 끝나면 다른 AI가 이어받습니다.
4. **확인** — 검사와 테스트를 돌리고, 필요하면 다른 AI가 검토합니다.
5. **반영** — 변경을 보고 직접 반영합니다. 커밋과 푸시도 직접 결정합니다.

별도의 Anthias 계정이나 서버는 없습니다. 각 도구의 로그인과 구독을 그대로 쓰고, 기록은 내 컴퓨터에 남습니다. 요청과 코드는 선택한 AI 제공자에게 전송됩니다.

## 시작하기

평소에 쓰는 방법은 두 가지이고, 함께 쓸 수 있습니다.

| | 쓰는 곳 | 방법 |
| --- | --- | --- |
| **데스크톱 앱** | AI 도구를 실행할 Mac 또는 Windows 컴퓨터 | Mac은 DMG를 열고 Windows는 ZIP을 풀어 Anthias.exe를 실행합니다. 앱이 도구 연결과 로그인을 돕습니다. [데스크톱 앱](docs/guide/desktop-app.ko.md) |
| **HTTPS 브라우저** | 휴대폰이나 다른 컴퓨터 | 앱을 설치한 컴퓨터에서 외부 접속을 켜고, HTTPS 주소를 열어 접속 키로 로그인합니다. [외부 접속](docs/guide/remote.ko.md) |

**내려받기:** [최신 릴리스](https://github.com/MrJoon/Anthias/releases/latest) — Mac(Apple Silicon·Intel) DMG, Windows x64 ZIP

[시작하기](docs/guide/start.ko.md)에서 두 방법 모두 첫 답변을 받는 데까지 안내합니다.

### 첫 요청

**프로젝트 → 기존 폴더 등록**에서 Git 저장소를 추가하고 이렇게 적어 보세요.

> 이 프로젝트의 실행 방법과 테스트 명령을 확인해서 README.md에 '빠른 시작' 섹션을 추가해 줘. 다른 파일은 수정하지 마.

답변 아래 **반영하기**를 눌러 변경 내용을 보고 **반영**을 누르면 원본에 적용됩니다.

### 개발자와 자동화

서버를 소스에서 실행하거나, 스크립트와 다른 AI 코딩 도구에서 작업을 맡길 수 있습니다. [Node.js 24 이상](https://nodejs.org/en/download), [Git](https://git-scm.com/downloads), 로그인한 AI 코딩 도구가 하나 이상 필요합니다.

```sh
git clone https://github.com/MrJoon/Anthias.git
cd Anthias
npm ci --omit=dev
npm start
```

다른 터미널에서 `node bridge.mjs open`으로 브라우저를 연결하세요. [소스에서 실행하기](docs/guide/source.ko.md) · [터미널에서 함께 쓰기](docs/guide/terminal.ko.md)

## 주요 기능

- **자동 배정** — 기록과 남은 한도를 보고 AI를 고르고, 쉬는 AI를 먼저 씁니다. 한도가 끝나면 다른 AI로 넘깁니다.
- **교차 검토** — 한 AI가 만들고 다른 AI가 요구사항별로 판정합니다. 지적은 자동으로 고치고 다시 확인합니다.
- **병렬 작업** — 큰 작업을 나눠 여러 AI가 동시에 진행하고, 나눈 갈래마다 다른 AI가 검토합니다. 여러 대화도 동시에 돌립니다.
- **토의(Talk)** — 여러 AI가 한 주제로 의견을 나누고 합의를 정리합니다. 첫 의견이 같으면 바로 끝내고, 갈리면 최대 5라운드에 연장까지 갑니다.
- **한도 관리** — 도구별 남은 한도와 초기화 시각, 모델별로 쓴 토큰을 보고, 정해 둔 만큼은 남겨 둡니다. 소진되면 리셋 뒤로 예약할 수 있습니다.
- **휴대폰과 알림** — 휴대폰에서 요청·승인·확인합니다. 서버를 다시 시작해도 주소가 그대로입니다. Discord(가장 쉬움)·Slack 같은 메신저로 작업 완료와 한도 알림을 휴대폰에서 받습니다.
- **파일 첨부** — 이미지, PDF, Office·한글 문서를 어떤 AI에게나 넘깁니다.
- **터미널 연동** — 다른 AI 코딩 도구에서도 `node bridge.mjs`로 같은 작업과 기록을 씁니다.

## 화면

탭 네 개로 화면을 옮깁니다. PC에서는 위쪽에, 휴대폰에서는 아래쪽에 있습니다. [데모](https://mrjoon.github.io/Anthias/?lang=ko)에서 모두 눌러 볼 수 있습니다. 데모는 예시 데이터를 쓰며 AI에 연결하지 않습니다.

<p align="center"><img src="https://mrjoon.github.io/Anthias/shots/chat-ko.png" width="820" alt="대화 화면의 완료된 결과 카드. 테스트 통과, 다른 AI의 검토와 반영하기 버튼이 보임"></p>

- **대화** — 대화마다 **AI가 작업 중**, **고칠 곳이 2개 남았어요**, **확인할 차례예요**처럼 지금 상태를 쉬운 말로 적습니다. 질문과 작업은 Anthias가 자동으로 구분하며, 여러 AI와 의논할 때만 입력창 위의 **토론 모드**를 켭니다. 처음에는 카드 세 장이 첫 요청까지 안내합니다.
- **결과 카드** — 작업이 끝나면 AI가 한 일과 확인한 내용, 주요 버튼 하나를 보여 줍니다. 버튼은 **반영하기**이고, 고칠 곳이 남았으면 **다시 고쳐 줘**입니다. **상세**에는 검토, 바뀐 파일, 진행 기록과 로그가 있습니다.
- **현황** — AI별로 남은 한도와 다시 채워지는 시각을 봅니다. **이 PC 기록**은 모델별로 쓴 토큰을 Anthias와 직접 사용으로 나눠 그래프로 보여 줍니다.
- **프로젝트** — 현재 프로젝트를 큰 카드로 보여 주고, 다른 프로젝트로 바로 바꿀 수 있습니다.
- **설정** — **AI 연결**, **작업 방식**, **휴대폰 연결 · 알림**, **화면 · 언어**, **고급**의 5개 분류입니다.

<p align="center"><img src="https://mrjoon.github.io/Anthias/shots/dashboard-ko.png" width="820" alt="현황 화면. AI 네 개의 남은 한도와 모델별 토큰 사용량 그래프"></p>
<p align="center">
  <img src="https://mrjoon.github.io/Anthias/shots/projects-ko.png" width="405" alt="프로젝트 화면. 현재 프로젝트의 큰 카드와 그 아래 다른 프로젝트">
  <img src="https://mrjoon.github.io/Anthias/shots/settings-ko.png" width="405" alt="설정 화면. AI 연결부터 시작하는 5개 분류">
</p>
<p align="center"><img src="https://mrjoon.github.io/Anthias/shots/phone-ko.png" width="280" alt="휴대폰에서 본 같은 결과 카드. 아래쪽에 탭 네 개"></p>

[화면 둘러보기](docs/guide/screens.ko.md)

## 알아둘 점

- **커밋한 코드만 전달됩니다.** 작업 복사본은 마지막 커밋에서 만들어집니다.
- **복사본은 보안 격리가 아닙니다.** AI 도구는 내 계정 권한으로 실행됩니다. 신뢰하는 저장소에만 쓰세요.
- **검사 통과가 정답을 보장하지는 않습니다.** 기본 검사는 구문과 패치 형식이고, 프로젝트 테스트는 켜야 돕니다.
- **포트 4317은 공개하지 마세요.** 외부 접속은 인증 전용 포트 4318을 씁니다. [보안 안내](SECURITY.md)
- 모의 테스트로만 확인한 기능은 [아직 확인하지 못한 것](docs/verification.md)에 모아 두었습니다.
- **영어로 써도 한국어가 일부 남아 있습니다.** 터미널 메시지와 검증·검토의 자세한 내용이 한국어로 나옵니다.

## 자주 묻는 질문

**AI 도구가 하나뿐이어도 되나요?**<br>
됩니다. 교차 검토, 토의, 대체 실행에만 두 개 이상이 필요합니다.

**추가 요금이 있나요?**<br>
Anthias는 무료입니다. 쓰는 AI 도구의 한도와 요금은 그대로이고, 교차 검토와 토의는 한도를 더 씁니다.

**연결한 도구가 안 보여요.**<br>
서버를 실행한 컴퓨터에서 그 도구에 로그인했는지 확인하고 **설정 → AI 연결 → 더 보기**에서 **다시 확인**을 누르세요. `npm run doctor`로도 점검할 수 있습니다.

## 문서

| 문서 | 내용 |
| --- | --- |
| [사용 가이드](docs/guide.ko.md) | 배정, 검토와 반영, 토의, 한도, 프로젝트 |
| [외부 접속과 메신저 알림](docs/guide/remote.ko.md) | 휴대폰 연결, 알림, 패스키 |
| [소스에서 실행하기](docs/guide/source.ko.md) · [터미널](docs/guide/terminal.ko.md) | 개발자와 자동화용 |
| [기능별 기획 위키](docs/spec/README.md) | 기능마다 정한 기준과 이유 |
| [서버 구조](docs/ARCHITECTURE.md) | 서버 폴더 배치, 의존성 규칙과 진입점 |
| [기여하기](CONTRIBUTING.md) · [AI 도구 추가](providers/README.md) | 개발 환경, 테스트, 릴리스 |
| [변경 내역](CHANGELOG.md) · [보안](SECURITY.md) | 최근 변경과 취약점 신고 |

## 라이선스

[MIT](LICENSE)
