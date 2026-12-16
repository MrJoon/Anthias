<div align="center">
  <img src="public/icon.svg" width="72" alt="">
  <h1>Anthias</h1>
  <p>내 컴퓨터에 설치된 AI 코딩 도구를 한 대화창에서 사용하세요.</p>
  <p>
    <img alt="Language: JavaScript" src="https://img.shields.io/badge/language-JavaScript-F7DF1E?logo=javascript&amp;style=flat">
    <img alt="Runtime: Node.js 24+" src="https://img.shields.io/badge/Node.js-24%2B-36864A?logo=nodedotjs&amp;logoColor=white">
    <img alt="Workflow: Git" src="https://img.shields.io/badge/workflow-Git-E65331?logo=git&amp;logoColor=white">
    <br>
    <img alt="CLI: Codex, Gemini, Claude Code, Grok" src="https://img.shields.io/badge/CLI-Codex%20%C2%B7%20Gemini%20%C2%B7%20Claude%20Code%20%C2%B7%20Grok-6655CD">
  </p>
  <p><strong>한국어</strong> · <a href="README.en.md">English</a></p>
</div>

[자동 배정 · 디자인 · 웹훅](docs/public-release.md) · [Apache-2.0](LICENSE) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## 처음 시작하기

코딩을 몰라도 연습 프로젝트로 첫 답변을 받아볼 수 있습니다. **사용하는 컴퓨터를 선택하세요.**

| 환경 | 설치부터 첫 답변까지 | English |
| --- | --- | --- |
| Windows | [Windows 시작 가이드](docs/start-ko.md#windows) | [Windows setup](docs/guide-en.md#windows) |
| Mac | [Mac 시작 가이드](docs/start-ko.md#mac) | [Mac setup](docs/guide-en.md#mac) |

1. [Node.js 24 이상](https://nodejs.org/en/download)과 [Git](https://git-scm.com/downloads)을 설치하고 AI 도구 하나에 로그인하세요. 위 가이드에 복사해서 쓸 수 있는 명령이 있습니다.
2. 이 저장소 상단의 **Code → Download ZIP**을 누르고 압축을 풉니다. 이미 저장소를 복제했다면 그 폴더를 사용하세요.
3. Windows는 `Start-Windows.cmd`, Mac은 `Start-Mac.command`를 두 번 클릭합니다.
4. 브라우저에서 **프로젝트 선택 → Anthias-Practice → 첫 작업 준비**를 누르세요. 내용을 확인한 뒤 **첫 작업 실행**을 누르면 AI가 연습 문서를 설명합니다.

> [!NOTE]
> Windows는 명령 실행 경로를 모의 테스트했습니다. 실제 Windows PC에서 처음부터 끝까지 실행하는 검증은 남아 있습니다.

[사용 가이드](docs/guide.md) · [자주 묻는 질문](#자주-묻는-질문) · [모바일 접속과 Slack](docs/remote.md) · [개발 로드맵](ROADMAP.md)

![Anthias 대화 화면 예시. 답변 아래에 모델별 사용량과 상세 보기 버튼이 표시됩니다.](docs/chat.png)

## 원격 개발 도구

[출퇴근 설정과 AI 배정](docs/guide.md#이동-중-작업과-ai-배정) · [작업 보드와 자동화](docs/guide.md#작업-관리) · [패스키와 알림](docs/remote.md#패스키와-기기-푸시) · [12개 우선순위 진행 상황](ROADMAP.md#원격-개발-12개-우선순위)

## 주요 기능

| 하고 싶은 일 | 사용 방법 |
| --- | --- |
| 한 모델과 대화하면서 개발 맡기기 | 대화 모델을 고정하고 개발 작업은 자동 선택에 맡기세요. 작업 유형, 최근 결과, 확인 가능한 잔여 한도를 고려해 도구를 고릅니다. |
| 여러 도구로 협업하기 | **병렬 개발**로 독립적인 작업을 나누거나 **개발 + 검토**로 다른 에이전트에게 검토를 맡기세요. |
| 변경 사항 확인하기 | 작업별 복사본에서 만든 변경과 검증 결과를 살펴보고 원본에 반영하세요. |
| 사용량 파악하기 | 답변 아래에서 모델별 사용량을 확인하고 **대시보드**에서 토큰 수와 API 요금 기준 예상 비용을 비교하세요. |
| 외부에서 진행 상황 보기 | [모바일 접속](docs/remote.md)을 설정하면 휴대폰에서 작업을 확인하고 Slack으로 승인 요청과 완료 알림을 받을 수 있습니다. |

## 기존 개발 환경에서 실행

**준비물**은 Node.js 24 이상, Git, 로그인한 코딩 CLI 한 개 이상입니다. 작업할 Git 저장소에는 커밋이 하나 이상 있어야 합니다.

Anthias 소스 폴더에서 처음 한 번 패키지를 설치하세요. 패스키, 웹 푸시, MCP 연결에는 이 설치가 필요합니다.

```sh
npm ci --omit=dev
npm start
```

처음 접속하면 설정 마법사에서 연결할 도구와 프로젝트를 선택할 수 있습니다. **첫 작업 실행**을 누르면 프로젝트 구조를 설명하는 실제 요청이 전송됩니다. 가이드는 **설정 → 시작 가이드 다시 보기**에서 다시 열 수 있습니다. 직접 설정하려면 아래 순서를 따르세요.

1. 서버를 실행한 컴퓨터에서 `node bridge.mjs open`을 실행합니다. 한 번 연결한 브라우저는 다음부터 [Anthias](http://127.0.0.1:4317)로 바로 엽니다.
2. **설정 → 에이전트 연결 및 자동 선택**에서 사용할 도구를 켜고 연결 상태를 확인합니다.
3. **프로젝트 → 기존 폴더 등록**에서 작업할 Git 저장소의 최상위 폴더를 등록합니다.
4. **새 대화 → ＋ → 작업**을 선택하고 첫 요청을 보냅니다.

### 첫 작업 예시

> 이 프로젝트의 실행 방법과 테스트 명령을 확인해서 README.md에 ‘빠른 시작’ 섹션을 추가해 줘. 다른 파일은 수정하지 마.

답변 아래 **상세 보기**에서 실행 과정을 열고 **변경 비교**로 수정 내용을 확인하세요. 마음에 들면 **검토한 변경 반영**을 선택합니다. 커밋과 푸시는 별도로 진행할 수 있습니다.

> [!IMPORTANT]
> 작업 복사본은 마지막 커밋을 기준으로 만들어집니다. 진행 중인 수정도 포함하려면 먼저 커밋하세요.
> 복사본은 보안 격리 환경이 아니며, 요청과 코드가 선택한 모델 제공자에게 전달될 수 있습니다. 신뢰하는 저장소와 요청만 사용하세요.

## 실행기 설치와 자동 업데이트

`node setup.mjs`로 필수 도구와 CLI 설치 상태를 확인하세요. 매번 소스 폴더로 이동하지 않고 실행하려면 아래 두 명령 중 하나를 선택하세요.

| 용도 | 명령 |
| --- | --- |
| 개인용 실행기 설치 | `node setup.mjs --install` |
| 실행기 설치 및 시작 시 업데이트 켜기 | `node setup.mjs --install --auto-update` |

설치 후 출력된 명령으로 시작하세요. 실행기는 이 소스 폴더를 사용합니다. 자동 업데이트는 신뢰하는 `origin/main`을 추적하는 깨끗한 `main`에서만 새 커밋을 가져와 적용합니다. 로컬 작업을 덮어쓰거나 분기된 이력을 병합하지 않습니다. 첫 번째 명령으로 다시 설치하면 자동 업데이트가 꺼집니다. `npm start`와 기존 로그인 자동 실행에는 적용되지 않습니다.

## 자주 묻는 질문

**연결한 도구가 목록에 안 보여요.**<br>
서버를 실행한 터미널에서 해당 CLI를 실행하고 로그인 상태를 확인하세요. 설치나 로그인 후 설정에서 **다시 확인**을 누르세요. 수동 **연결 검사**는 소량의 토큰을 사용할 수 있습니다.

**사용량의 `≈0.3%`와 `32k`는 무슨 뜻인가요?**<br>
`≈0.3%`는 실행 전후 5시간 한도의 잔여율 차이입니다. 같은 계정의 다른 활동도 포함될 수 있습니다. `32k`는 약 32,000토큰입니다. 도구가 제공하는 수치만 표시하며 예상 비용은 실제 청구액과 다를 수 있습니다.

**휴대폰에서도 사용할 수 있나요?**<br>
본인 휴대폰에서 프로젝트 생성부터 작업 승인과 푸시까지 하려면 [소유자 키 등록](docs/remote.md#개인-휴대폰으로-개발하기)을 확인하세요. 서버를 켜 두고 [외부 접속 가이드](docs/remote.md)를 따라 설정하세요. PC 전용 로컬 포트 `4317`은 외부에 공개하지 마세요.

## 개발 및 테스트

테스트에 필요한 패키지를 설치한 뒤 전체 테스트를 실행합니다.

```sh
npm ci
npm test
```

[사용 가이드](docs/guide.md) · [외부 접속과 Slack](docs/remote.md) · [개발 로드맵](ROADMAP.md)
