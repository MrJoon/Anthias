# 모델별 토큰 사용량

[위키 목차](README.md) · [English](usage.en.md) · 사용 방법: [사용량과 한도](../guide/quota.ko.md)

## 목적

이 PC에서 모델마다 토큰을 얼마나 썼는지, 그중 Anthias가 쓴 양과 사용자가 CLI를 직접 쓴 양이 각각 얼마인지 **현황** 화면의 **이 PC 기록** 카드에 보여 줍니다.

## 현재 동작

### 계산

`직접 사용 = 이 PC 기록 − Anthias` (같은 모델, 같은 날)

| AI | 로그에 Anthias 작업이 있나 | 이 PC 기록 | 직접 사용 |
|---|---|---|---|
| Grok, Gemini | 있음 | 로그 합계 | 로그 합계 − Anthias |
| Claude, Codex | 없음 | 로그 합계 + Anthias | 로그 합계 |

Anthias는 Claude를 `--no-session-persistence`로, Codex를 `--ephemeral`로 실행해 세션 로그가 남지 않습니다. 로그에서 Anthias를 빼면 직접 사용이 실제보다 적어지므로 먼저 더합니다. 이 구분은 실행 인자에서 읽으므로 인자를 바꾸면 함께 바뀝니다.

- 토큰은 입력 + 출력이며 대시보드의 **사용 토큰**과 같습니다. 캐시 읽기는 `cached`로 따로 줍니다. 네 AI 모두 입력에 캐시 읽기가 들어갑니다. Gemini는 Anthias가 입력을 `total_tokens − output_tokens`로 기록해 캐시가 포함되므로, 캐시를 따로 적는 로그에서도 `input_tokens + cache_read_tokens`를 입력으로 셉니다.
- Claude 로그는 캐시 읽기·쓰기가 입력과 따로 있어 더합니다. Grok은 CLI 스트림에는 따로 있지만 `usage.json`의 `inputTokens`에는 캐시 읽기가 이미 들어 있어 다시 더하지 않습니다. `totalTokens`가 입력 + 출력보다 크고 그 차이가 캐시 읽기·쓰기 양 이내이면 빠진 캐시로 보고 `totalTokens`를 씁니다.
- Anthias 사용량은 모든 프로젝트의 작업 단계에 저장된 모델, 사용량, 끝난 시각에서 구합니다. 사용량이 측정되지 않은 단계는 `unmeasured`로 셉니다. Grok·Gemini라면 그 토큰이 직접 사용에 들어갑니다.
- Anthias가 이 PC 기록보다 크면 0으로 고치지 않고 음수 그대로 두며 `mismatch`를 붙입니다. 자정을 넘긴 작업은 로그와 끝난 날이 달라 이렇게 될 수 있습니다.
- 날짜는 이 PC의 현지 시각이고 주는 월요일에 시작합니다.

### 데이터 출처

| AI | 파일 | 읽는 값 |
|---|---|---|
| Claude | `~/.claude/projects/*/*.jsonl`과 그 아래 `subagents` 폴더. `CLAUDE_CONFIG_DIR`이 있으면 그곳도 | `assistant` 줄의 시각, 메시지 ID, 모델, `usage` |
| Codex | `~/.codex/sessions/**/rollout-*.jsonl`. `CODEX_HOME`이 있으면 그곳도 | `turn_context`의 모델, `token_count`의 시각과 `last_token_usage` |
| Grok | `~/.grok/agent-host/sessions/*/usage.json` | 턴의 끝난 시각, 모델별 토큰 |
| Gemini | `~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript.jsonl` | `PLANNER_RESPONSE` 줄의 시각, 모델, 토큰 |

- 같은 호출은 한 번만 셉니다. Claude는 메시지 ID로 구분하므로 이어서 연 세션에 복사된 메시지도 다시 세지 않습니다. Codex는 누적 합계(`total_token_usage`)가 그대로인 반복 측정을 건너뜁니다.
- 모델 ID는 작업 기록과 같게 맞춥니다. Gemini의 강도 접미사(`-high` 등)와 `[1m]` 같은 표시를 떼고, 알 수 없으면 `unknown`입니다.
- 서버를 켤 때와 10분마다 요청 처리와 별개로 읽습니다. 지난번 이후 늘어난 부분만 읽고, 한 번에 64MB까지 읽은 뒤 남으면 1초 뒤에 이어 읽습니다. 4주보다 오래된 파일은 열지 않습니다.
- 깨진 줄이나 모르는 형식은 건너뛰고 개수만 `skipped`에 남깁니다.

### API

이 PC와 소유자 기기의 `GET /state`에만 `localUsage`가 있습니다.

- `scannedAt`: 마지막으로 읽은 시각. Grok·Gemini의 Anthias 사용량도 이 시각까지만 셉니다.
- `days`(7일), `weeks`(4주의 월요일): 아래 배열의 순서
- `sources`: AI별 `status`(`ok`, `reading`, `missing`, `unreadable`)와, 있을 때만 `skipped`(건너뛴 기록), `failed`(읽지 못한 파일)
- `models`: `name`(AI), `model`, `daily`, `weekly`. 각 칸은 `{total, anthias, direct, cached}`이며 해당할 때만 `mismatch`, `unmeasured`가 붙습니다. 기록이 없으면 `null`이고, `status`가 `ok`가 아니면 `total`·`direct`·`cached`가 `null`입니다.

한도 카드가 쓰는 5시간·주간 잔여율과 초기화 시각(Codex, Claude, Gemini), Grok의 `planRemaining`과 `planResetAt`은 전부터 `/state`의 `quota`에 있어 새로 조회하지 않습니다.

### 현황 화면 표시

로컬 PC와 소유자 기기의 **현황** 화면(`#localUsage`)에 **이 PC 기록** 카드로 표시하며 `localUsage`가 없는 원격 기기에서는 숨깁니다. 자세한 화면 구성과 색 규칙은 [화면 디자인](ui.md#현황)을 따릅니다.

- **모델별** / **AI별 추이** 보기, **7일** / **4주** 기간, **표로 보기** 전환을 제공하며 외부 라이브러리 없이 순수 SVG와 CSS로 그립니다.
- **모델별**은 총합 내림차순 가로 누적 막대(전체 = 이 PC 기록, 파랑 = Anthias, 회색 = 직접 사용)로 모델명 옆에 AI 이름을 붙이고 오른쪽에 총합과 Anthias 비율을 적습니다.
- **AI별 추이**는 네 AI의 일별·주별 세로 누적 막대 소형 차트 4개이며 AI마다 독립된 Y축을 씁니다.
- 불일치 칸은 0으로 고치지 않고 **집계 불일치**로 표시하고, 미측정 Anthias 단계와 로그 폴더 없음·읽기 실패·읽는 중 출처 상태를 함께 알립니다.
- 마우스 올림·키보드 포커스 툴팁과 표에서 정확한 수치와 별도 캐시 읽기를 확인하며, 하단 각주에 이 PC의 CLI 로그만 집계(입력+출력 토큰, 캐시 별도)하고 웹·휴대폰 앱·다른 PC 사용과 구독 한도는 별개임을 밝힙니다.

### 포함하지 않는 것

- 웹과 휴대폰 앱, 다른 PC에서 쓴 양, 로그를 남기지 않은 실행
- 첫 읽기 전에 CLI가 이미 지운 로그
- 이 설치본의 작업 기록에 없는 Anthias 호출: 삭제한 대화, 다른 폴더에 설치한 Anthias, 연결 테스트. Grok·Gemini라면 직접 사용으로 보입니다.

### 개인정보

- 로그 줄에서 위 표의 값만 꺼내고 나머지는 바로 버립니다. 대화, 도구 출력과 파일 내용은 저장, 기록, 전송하지 않습니다.
- 인증, 토큰과 설정 파일은 열지 않습니다.
- 예외로, [모델 선택 목록](routing.md#모델과-추론-강도)은 Claude 로그에서 모델 ID만 따로 읽어 원격 기기에도 보냅니다(2026-12-30 요청). 사용량, 시각과 대화 내용은 포함하지 않습니다.
- Anthias 데이터 폴더의 `local-usage.json`에 날짜·모델별 합계, 읽은 위치, 파일 경로와 메시지 ID의 짧은 해시만 저장합니다. 권한은 소유자 전용이고 외부 서비스로 보내지 않습니다.

## 합의된 결정과 이유

| 날짜 | 결정 | 이유 | 근거 |
|---|---|---|---|
| 2026-12-29 | 직접 사용은 이 PC 기록에서 Anthias를 뺀 값으로 하고, Anthias가 더 크면 고치지 않고 불일치로 표시한다 | 맞지 않는 측정을 0으로 숨기지 않는다 | 이 기능을 만든 요청 |
| 2026-12-29 | 모델과 토큰 값만 읽고 이 PC와 소유자 기기에만 보여 준다 | 로그에 대화와 파일 내용이 함께 들어 있다 | 이 기능을 만든 요청 |
| 2026-12-29 | Claude와 Codex는 로그 합계에 Anthias를 더해 이 PC 기록으로 삼는다 | Anthias가 세션을 남기지 않고 실행해 로그에 없다. 실제 로그 파일 수로 확인했다 | 구현 중 확인. 사용자 검토 전 |

## 바꾸면 안 되는 것

- 대화, 도구 출력, 파일 내용과 인증 파일을 읽거나 저장하지 않는다는 것
- 협업자, 게스트와 임시 접속에는 `localUsage`를 주지 않는다는 것
- 불일치를 0으로 고치지 않는다는 것
- `/state` 요청 중에 로그를 읽지 않는다는 것

## 관련 코드 파일

- [local-usage.js](../../server/ai/local-usage.js) — 로그 읽기와 합계
- [server/routes/state.js](../../server/routes/state.js) — `/state`의 `localUsage`
- [dashboard.js](../../public/dashboard.js) — 현황 화면의 **이 PC 기록** 차트·표 렌더링(`renderLocalUsage`)
- [metrics.js](../../server/ai/metrics.js) — 대시보드의 사용 토큰
- [usage.js](../../server/ai/usage.js), [providers](../../providers/README.md) — 작업 단계의 사용량과 실행 인자

## 관련 테스트

- [local-usage.test.js](../../test/local-usage.test.js)
- [phase4-ui.test.js](../../test/phase4-ui.test.js) — 현황 화면 **이 PC 기록** 차트·표·툴팁·불일치·원격 숨김

## 확인하지 못한 것

- Windows의 로그 위치와 CLI 설정 폴더를 바꾼 환경
- CLI 업데이트로 로그 형식이 바뀐 경우
- 복제한 Codex 세션의 중복
- Grok 캐시 쓰기가 `usage.json`의 입력에 들어가는지(확인한 로그에서는 모두 0)
- Gemini 하루에서 Anthias가 로그보다 많았던 원인

자동 테스트는 가짜 로그와 가상 DOM만 씁니다. 실제 로그는 Mac 한 대에서 집계값으로 한 번 확인했고, 실제 브라우저와 실기기 화면의 차트·툴팁 표시는 아직 확인하지 못했습니다.
