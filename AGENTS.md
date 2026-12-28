# Anthias 작업 기록

작업을 이어갈 때 CHANGELOG.md와 최근 Git 기록을 먼저 확인한다. 기능을 변경하면 CHANGELOG.md에 사용자에게 보이는 변화를 적고 관련 한국어·영어 문서를 함께 고친다. 확인하지 못한 내용은 `docs/verification.md`(영어판 `docs/verification.en.md`)에 남기고, 확인되면 고치거나 지운다. 실기기 확인과 모의 테스트를 구분한다. 인증 정보와 개인 설정값은 기록하지 않는다.

기존 동작을 바꾸기 전에 `docs/spec`의 해당 문서와 '합의된 결정'을 먼저 확인한다. 합의를 바꾸는 변경은 사용자 확인 없이 하지 않으며, 기능을 바꾸면 해당 spec 문서도 함께 고친다.

앱 변경 작업은 검증 후 별도 확인 없이 Anthias 서버를 재시작하고 응답을 확인한다. 외부 접속 세션은 재인증이 필요할 수 있다.

Orca와 Anthias 웹 UI는 로컬 브리지(`node bridge.mjs`)로 같은 세션 기억과 타임라인을 공유한다. Anthias 서버가 실행 중이면 작업 시작 시 `node bridge.mjs pull`로 웹 세션 맥락을 확인하고, 주요 결정·완료 시 `node bridge.mjs sync`로 동기화한다. 다중 LLM 논의나 교차 검토가 필요하면 `node bridge.mjs ask --mode Discuss|Review`를 활용할 수 있다.

## 터미널 작업도 Anthias로 실행

터미널에서 받은 개발 작업은 기본적으로 Anthias에 맡겨 모델별 실제 결과가 배정 학습에 쌓이게 한다. 환경 변수 `ANTHIAS_WORKER`가 있으면 이미 Anthias가 실행한 작업이므로 이 절을 적용하지 않고 직접 처리한다.

1. `git status`가 깨끗하면 `node bridge.mjs ask --mode Auto --repair --timeout 1800 "<요청, 대상 파일, 완료 조건>"`로 맡긴다. 특정 AI를 지정하지 않는다. 위험한 변경은 `--mode Review`를 쓴다.
   `--repair`가 없으면 서버가 `npm test` 자동 검증을 실행하지 않는다. 테스트 제한 시간은 3분이며, 넘으면 코드와 관계없이 검증 실패가 되므로 실패 요약에서 시간 초과인지 먼저 확인한다.
   연결이 끊기면 `node bridge.mjs sessions`로 작업 ID를 찾고 `wait <ID>`로 이어서 기다린다. 같은 결과를 더 고칠 때는 `ask --continue`를 쓴다.
2. 출력된 작업 ID로 `node bridge.mjs diff <ID>`를 실행해 변경을 직접 읽고, 문제가 없을 때만 `node bridge.mjs apply <ID>`로 반영한 뒤 테스트한다. 커밋은 사용자가 요청할 때만 한다.
3. 다음은 직접 처리한다: 미커밋 변경이 있어 격리 작업이 최신 코드를 볼 수 없을 때, 한두 줄 수정, 서버 운영·조사, Anthias 자체가 고장 났을 때, 맡긴 작업이 실패했을 때.
4. 직접 처리한 개발 작업은 검증 뒤 `node bridge.mjs sync --agent <Claude|Codex|Gemini|Grok> --model <모델 ID> --work <ui|architecture|debug|test|review|docs|refactor|general> --result <pass|fail> --prompt "<요청>" --reply "<결과>"`로 기록한다. `pass`는 테스트나 실제 확인을 통과했을 때만 쓰고, 실패도 기록한다.
