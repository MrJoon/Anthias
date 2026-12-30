# 토의(Talk)

[위키 목차](README.md) · [English](talk.en.md) · 사용 방법: [토의(Talk)](../guide/talk.ko.md)

## 목적

개발이 아닌 주제에 여러 AI가 자유롭게 의견을 나누고 합의를 정리합니다. 직전 답변을 다른 AI가 따져 묻는 적대적 검토도 있습니다. 코드에 근거한 논의는 [다중 논의](discuss.md)가 맡습니다.

## 현재 동작

### 1라운드와 합의 확인

- 1라운드는 참여 AI(최대 4개)가 동시에, 서로의 의견을 보지 않고 답합니다.
- 정리 담당은 기본 채팅 AI이며, 참여하지 않으면 첫 참여자입니다. 결론이 같으면 바로 합의를 정리하고 끝냅니다.
- 기본 채팅 AI가 합의 확인과 정리를 맡으면 저장된 모델과 추론 강도를 쓰고, 그 AI의 `talkPicks`가 있으면 토의에서 정한 값을 씁니다. 화면에서 시작한 토의는 휴대폰에서 보내도 PC의 기본 LLM이 정리합니다. 요청에 `defaultLlm`이 들어 있으면 그 AI와 함께 보낸 값을 씁니다. 의견 발언은 항상 토의에서 정한 값을 씁니다.
- `[합의됨]` 표시와 내용 있는 `## 합의` 섹션이 모두 있어야 합의로 봅니다. 아니면 **합의 확인** 단계를 남기고 2라운드로 갑니다.

### 라운드와 종료

- 2라운드부터 차례로 발언하며 `[동의]` 또는 `[이견]`을 붙입니다. 전원이 동의하면 일찍 끝냅니다.
- 최대 라운드는 [작업 깊이](work-depth.md)에 따라 절약 3, 표준·꼼꼼·사용자 정의 5입니다.
- 참여자가 2명 미만이 되거나 합의 정리에 실패하면 **검토 필요**로 끝냅니다.

### 연장 논의

최대 라운드까지 전원 동의가 없으면 결과마다 한 번, 최대 3라운드를 더 진행합니다. 같은 참여자가 앞 발언을 읽고 이어가며 합의 확인은 생략합니다.

### 개입

- 사용자가 보탠 의견(최대 1,500자)은 다음 차례부터 전달합니다. 1라운드나 합의 확인 중에 보태면 반드시 2라운드로 갑니다.
- 의견이 들어간 라운드는 일찍 끝내지 않습니다. 마지막 라운드에 보태면 한 라운드를 한 번만 추가합니다.

### 첨부와 파일 전달

- 파일은 최대 10개이고, 텍스트와 PDF·Office·한글(hwpx)에서 뽑은 글은 합계 120,000자까지 전달합니다. PDF는 200쪽과 20초가 상한입니다.
- 원본은 AI마다 따로 만든 임시 폴더에 복사합니다. 이미지는 Codex에 실행 인자로도 넘깁니다.
- 요청이 명령 인자 한도(Linux 128KiB, Windows 약 32,000자)를 넘으면 파일로 넘깁니다.

### 예상 사용량

`남은 양 ≥ 유효 기준선 + 호출당 예상 사용량 × 예상 호출 수 × 수준 배수`

- 확인된 모든 창에서 만족해야 하며, 같아도 참여합니다. [유효 기준선과 호출당 예상 사용량](quota-reserve.md#유효-기준선)은 다른 작업과 같습니다.
- 예상 호출 수는 같은 프로젝트에서 최근 완료한 자유 토의 최대 20건으로 정합니다. 토의마다 발언, 합의 확인, 합의 정리를 더해 가장 많이 호출된 AI의 수를 고르고 평균을 올림합니다. 확인과 정리를 한 답변으로 받았으면 한 번만 셉니다. 예를 들어 2·2·2·3·4회면 평균 2.6회라 3회입니다.
- 범위는 2회부터 `최대 라운드 + 2`회입니다. 표본이 5건 미만이면 상한(절약 5회, 나머지 7회)을 씁니다. 연장은 표본에서 빼고 항상 4회로 봅니다.
- 수준 배수는 `deep` 1.5, `light` 0.7, 나머지 1입니다.
- 적대적 검토(최대 2회 호출)에는 적용하지 않습니다.

### 기억과 학습

완료된 자유 토의의 `## 합의`에서 1~2줄만 세션 기억에 남깁니다. 배정 학습, 반응 판정, 프로젝트 공통 기억에서는 뺍니다.

## 합의된 결정과 이유

| 날짜 | 결정 | 이유 | 근거 |
|---|---|---|---|
| 2026-12-26 | 한도가 충분한 AI만 자유 토의에 참여한다 | 근거 기록 없음 | `6d40313` |
| 2026-12-27 | 여러 라운드로 진행하고 단체 채팅으로 보여 준다 | 근거 기록 없음 | `b04863b` |
| 2026-12-27 | 찬반 역할을 지정하지 않는다 | AI가 자유롭게 의견을 내고 생각을 바꿀 수 있어야 한다 | `3b0a184` |
| 2026-12-27 | 토의의 원격 권한은 다른 요청과 같다 | 근거 기록 없음 | `3b0a184` |
| 2026-12-27 | Office 문서의 글을 Anthias가 뽑아 전달한다 | 실제로 `.docx`를 연 AI는 Gemini뿐이었다 | `9aa5401` |
| 2026-12-27 | PDF의 글도 뽑아 전달한다 | Codex가 PDF를 열지 못했다 | `b9af61e` |
| 2026-12-28 | 최대 라운드를 3·5·5로 늘리고 연장 논의를 둔다 | 의견이 계속 다를 때 이어서 논의할 수 있게 한다 | `68c0bf6` |
| 2026-12-28 | 예상 호출 수를 실제 기록으로 정한다 | 일찍 끝나는 토의까지 최대 라운드로 계산하지 않는다 | `68c0bf6` |

## 바꾸면 안 되는 것

- 1라운드 의견은 서로 보지 않고 냅니다.
- 합의 내용이 비어 있으면 합의로 처리하지 않습니다.
- 사용자가 보탠 의견을 반영하기 전에 토의를 끝내지 않습니다.
- 참여자에게 찬성이나 반대 역할을 강제하지 않습니다.
- 토의는 프로젝트와 분리된 임시 폴더에서 실행하고, 끝나면 폴더를 지웁니다.
- 토의 결과를 개발 실력 기록으로 쓰지 않습니다.

## 관련 코드 파일

- [talk.js](../../server/talk/talk.js) — 라운드, 합의, 연장, 개입, 예상 호출 수
- [council-call.js](../../server/talk/council-call.js) — 다중 논의와 함께 쓰는 호출
- [server/files/attachments.js](../../server/files/attachments.js), [server/files/office-text.js](../../server/files/office-text.js), [server/files/pdf-text.js](../../server/files/pdf-text.js), [server/files/pdf-text-worker.js](../../server/files/pdf-text-worker.js) — 첨부
- [server/notify/talk-notify.js](../../server/notify/talk-notify.js) — 진행 요약 알림

## 관련 테스트

- [talk.test.js](../../test/talk.test.js), [talk-server.test.js](../../test/talk-server.test.js), [talk-ui.test.js](../../test/talk-ui.test.js), [talk-chat-ui.test.js](../../test/talk-chat-ui.test.js), [talk-bridge.test.js](../../test/talk-bridge.test.js)
- [talk-quota.test.js](../../test/talk-quota.test.js), [talk-quota-server.test.js](../../test/talk-quota-server.test.js)
- [talk-steer.test.js](../../test/talk-steer.test.js), [talk-steer-server.test.js](../../test/talk-steer-server.test.js), [talk-steer-ui.test.js](../../test/talk-steer-ui.test.js)
- [talk-attachment-flow.test.js](../../test/talk-attachment-flow.test.js), [office-text.test.js](../../test/office-text.test.js), [pdf-text.test.js](../../test/pdf-text.test.js), [talk-critique-memory.test.js](../../test/talk-critique-memory.test.js)
- [picked-options.test.js](../../test/picked-options.test.js) — 정리할 때 쓰는 모델과 추론 강도

## 확인하지 못한 것

- 실제 AI가 결론의 차이와 표현의 차이를 구분해 합의를 확인하는지
- 연장 논의에서 실제 AI가 앞 발언을 반영하는지, 예상 호출 수가 얼마나 정확한지
- 실제 Linux·Windows에서 파일로 넘긴 요청을 읽는지
- 실제 브라우저와 원격 기기에서의 화면과 버튼

이미지 첨부는 2026-12-27에 실제 AI 4개로 확인했습니다.
