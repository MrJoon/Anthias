# 알림

[위키 목차](README.md) · [English](notifications.en.md) · 사용 방법: [외부 접속과 메신저 알림](../guide/remote.ko.md#메신저-접속-알림과-인증), [토의 알림](../guide/talk.ko.md#메신저로-진행-요약-받기)

## 목적

화면을 보고 있지 않아도 작업이 끝났는지, 확인이 필요한지 알게 합니다.

## 현재 동작

### 채널과 종류

Slack, Discord, Google Chat, Teams, Mattermost, Telegram, 사용자 지정 HTTPS 웹훅과 휴대폰 푸시를 지원합니다. 작업 알림은 인증번호와 다른 채널로 보낼 수 있습니다.

| 알림 | 기본값 |
|---|---|
| 작업 완료, 실패·검토 필요, 원격 승인 요청 | 켜짐 |
| 토의 라운드별 요약, 토의 완료·중단 | 켜짐 |
| 한도 경고·도달, 서버 시작·종료 | 꺼짐 |

- 한도 경고(10% 이하)와 도달은 AI마다 한 번씩 보내고, 회복하거나 초기화되면 다시 보냅니다.
- 토의 요약은 라운드와 종료마다 한 번만 보냅니다. 전송이 실패해도 토의는 기다리지 않습니다.
- 요청 본문은 보내지 않습니다. 토의 완료 알림에는 합의 문구가 최대 두 줄 들어갑니다. 푸시에는 상태만 담습니다.
- 웹훅 전송은 다른 주소로의 이동(리디렉션)을 따라가지 않습니다.

### 언어 결정 순서

1. 웹에서 저장한 화면 언어. 푸시는 기기마다 저장한 언어를 씁니다.
2. 최근 요청 약 20개에서 주로 쓴 언어. 코드 블록, 경로, URL은 세지 않습니다.
3. 서버 PC의 시스템 언어. 글자가 부족해 판단할 수 없을 때도 씁니다.

### 프로젝트와 세션 이름

기본은 꺼짐입니다. 켜면 폴더명 대신 60자 이하의 별칭을 쓸 수 있습니다.

## 합의된 결정과 이유

| 날짜 | 결정 | 이유 | 근거 |
|---|---|---|---|
| 2026-12-22 | 사용자의 언어로 알린다 | 전에는 항상 한국어로 보냈다 | `0e17bc4` |
| 2026-12-22 | 저장된 언어가 없으면 시스템 언어보다 최근 요청의 언어를 먼저 본다 | 시스템이 영어여도 한국어로 요청하는 경우가 있다 | `8a240ea` |
| 2026-12-22 | 한도 경고와 도달을 나눠 AI마다 한 번 보낸다 | 근거 기록 없음 | `b2ba361` |
| 2026-12-25 | 이름 표시는 기본으로 끈다 | 이름이 외부 서비스로 나간다 | `6c9aa89` |
| 2026-12-27 | 토의 진행을 추가 AI 호출 없이 요약해 보낸다 | 근거 기록 없음 | `3b0a184` |
| 2026-12-27 | 1라운드는 의견 수만 알리고, 이견은 맨 위 항목만 센다 | 실제 토의 4건에서 요약이 오해를 줬다. 결론이 만장일치인데도 이견 7개로 표시한 일이 있었다 | `0c5b48c` |

## 바꾸면 안 되는 것

- 언어 결정 순서
- 이름 표시의 기본값은 꺼짐
- 요청 본문과 발언 전문을 보내지 않는 것
- 인증번호와 차단 경보는 인증 채널에만 보내는 것
- 알림 실패가 작업이나 토의를 멈추지 않는 것
- 문서와 기록에 실제 웹훅 주소를 적지 않는 것

## 관련 코드 파일

- [server/notify/webhooks.js](../../server/notify/webhooks.js) — 채널별 전송
- [server/notify/slack-access.js](../../server/notify/slack-access.js) — 웹훅 설정, 인증번호, 알림 종류
- [server/notify/notify-language.js](../../server/notify/notify-language.js) — 언어 결정
- [server/notify/talk-notify.js](../../server/notify/talk-notify.js) — 토의 요약
- [server/notify/phone.js](../../server/notify/phone.js) — 휴대폰 푸시

## 관련 테스트

- [notifications.test.js](../../test/notifications.test.js), [webhook-events.test.js](../../test/webhook-events.test.js), [notify-language.test.js](../../test/notify-language.test.js)
- [slack-access.test.js](../../test/slack-access.test.js), [slack-server.test.js](../../test/slack-server.test.js), [slack-project-names.test.js](../../test/slack-project-names.test.js)
- [talk-notify.test.js](../../test/talk-notify.test.js), [talk-webhook-server.test.js](../../test/talk-webhook-server.test.js)

## 확인하지 못한 것

- 실제 웹훅 채널에서 한국어·영어 알림, 한도 도달 알림, 토의 요약을 받는 과정
- 이름과 별칭이 붙은 알림이 실제 Slack에서 보이는 모습
- 물리 기기의 푸시 언어
