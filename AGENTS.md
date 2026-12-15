# Anthias 작업 기록

작업을 이어갈 때 ROADMAP.md와 최근 Git 기록을 먼저 확인한다. 원래 우선순위와 항목 번호를 유지한다. 기능을 변경하면 해당 행에 구현 범위, 검증 근거, 남은 일을 기록하고 다음 작업을 갱신한다. 실기기 확인과 모의 테스트를 구분한다. 인증 정보와 개인 설정값은 기록하지 않는다.

앱 변경 작업은 검증 후 별도 확인 없이 Anthias 서버를 재시작하고 응답을 확인한다. 외부 접속 세션은 재인증이 필요할 수 있다.

Orca와 Anthias 웹 UI는 로컬 브리지(`node bridge.mjs`)로 같은 세션 기억과 타임라인을 공유한다. Anthias 서버가 실행 중이면 작업 시작 시 `node bridge.mjs pull`로 웹 세션 맥락을 확인하고, 주요 결정·완료 시 `node bridge.mjs sync`로 동기화한다. 다중 LLM 논의나 교차 검토가 필요하면 `node bridge.mjs ask --mode Discuss|Review`를 활용할 수 있다.
