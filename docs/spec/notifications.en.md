# Notifications

[Contents](README.en.md) · [한국어](notifications.md) · How to use it: [Remote access and chat app alerts](../guide/remote.md#chat-app-alerts-and-sign-in), [Talk alerts](../guide/talk.md#progress-alerts-in-your-chat-app)

## Purpose

Tell the user that a task is done or needs attention, even when the screen is not open.

## Current behavior

### Channels and events

Slack, Discord, Google Chat, Teams, Mattermost, Telegram and custom HTTPS webhooks, plus phone push. Job alerts can go to a different channel from sign-in codes.

- On the host PC local screen, **Get alerts on your phone** under **Dashboard → Notifications** and a one-time inline suggestion below the first completed reply (when no chat app is connected) jump directly to `#slackPanel`. Neither appears on remote or device sessions.
- Before connecting, the chat app picker defaults to `discord` (**Discord · Easiest**) while preserving the saved kind once connected. Numbered per-kind setup steps (including the Discord tip to set server notifications to **All Messages**), official links for Discord and Slack, and a short warning not to share the address appear near the address field. Remote sign-in alerts, permissions and code notes stay folded under **Remote sign-in settings**, expanded only when connected with a mode other than `off`. Connecting for the first time also turns on **Enable job channel alerts**; saving an already connected chat app leaves that switch as it was. Saving reports that a test alert was sent to the phone, failures advise copying the address again, and the URL is never shown again on screen or in logs.
- Task alerts (completion, failure, review, approval), Talk alerts (round summaries, completed, stopped) and connection save/test messages use a 3-part layout built for scanning on a phone: **bold title (status icon + plain sentence)**, **body (result summary, stop reason, approval hint — omitted when empty)** and **small metadata line (`Anthias` · project · session · duration · `#<id>`)**. Icons are ✅ for completed/failover completed, ⚠️ for needs review/needs fixes/unverified/incomplete review/partial failure/merge on hold, ⛔ for stopped/checks failed/timed out/budget reached, 🔐 for sign-in required, 🙋 for approval requested, 💬 for Talk and 🔔 for connection; failures never use ✅. Elapsed time in the metadata line uses the short form (`6분 15초` / `6m 15s`).
  - Per-service payload: **Slack** sends Block Kit `blocks` (title `section mrkdwn`, body `section plain_text`, metadata `context plain_text`) alongside fallback `text` (title + body) with `mrkdwn: false`, `unfurl_links: false` and `unfurl_media: false`, keeping external text strictly inside `plain_text`. **Discord** sends `username: 'Anthias'`, `allowed_mentions: {parse: []}`, `flags: 4` (suppress link previews) and `**icon title**\nbody\n-# metadata`, escaping markdown and line-start markers (`#`, `-`, `>`, `-#`) in external text. **Teams** sends up to three Adaptive Card `TextBlock` elements (title `Bolder`, body `wrap`, metadata `isSubtle` + `Small`) with markdown escaped in external text. **Google Chat** (`*icon title*`) and **Mattermost** (`**icon title**`) send multi-line `text` with formatting and mentions neutralized in external text. **Telegram** and custom HTTPS endpoints receive plain multi-line `text`. Slack limits (`section` 3,000 chars, `context` 2,000 chars) and Discord's 2,000-char limit are clipped at grapheme boundaries, and empty body or metadata never produce empty blocks.
  - **Test and save** sends a connected confirmation message while **Send test** sends a distinct test-only message. Sign-in codes, block and access alerts, server start/stop, and quota alerts keep their existing plain string format and timestamps.

| Alert | Default |
|---|---|
| Task completed, failed or needs review, remote approval requested | On |
| Summary of each Talk round, Talk completed or stopped | On |
| Quota warning and limit reached, server started or stopped | Off |

- The quota warning (10% or less) and the limit alert are each sent once per AI, and again only after a recovery or reset.
- Talk summaries are sent once per round and ending. A failed delivery never holds up the Talk.
- The request text is never sent. The alert for a completed Talk includes up to two lines of the consensus. Push messages carry only the status.
- **Include a short result in alerts** (`resultSummary`) is off by default, saved per project, and changeable only on the host PC (available as a checkbox under the address field when connecting for the first time, and as a switch directly under **Enable job channel alerts** once connected). When on, completed ordinary tasks (`status === '완료'`, including display labels such as **Some things still need fixing** or **Task finished without automatic checks**) append a newline and up to two sentences (at most 140 characters, with no prefix) extracted from the last completed development/answer step without extra AI calls. Secrets, absolute paths, home folders, file/web URLs, email addresses, code blocks, tables, headings, internal tags, and chat mention/formatting syntax are stripped, and relative paths keep only the file name; if no meaningful text remains, only the first line is sent. Failed, stopped, approval, Talk, server, quota, sign-in code, block alerts and phone push never include it.
- Webhook delivery does not follow redirects.

### How the language is chosen

1. The screen language saved from the web. For push, the language saved for each device.
2. The main language of about the last 20 requests, ignoring code blocks, paths and URLs.
3. The host computer's system language, also used when there is too little text to tell.

### Project and session names

Off by default. When on, an alias of up to 60 characters can replace the folder name.

## Agreed decisions and reasons

| Date | Decision | Reason | Source |
|---|---|---|---|
| 2026-12-22 | Send alerts in the user's language | They were always in Korean | `0e17bc4` |
| 2026-12-22 | Without a saved language, look at recent requests before the system language | Some people write in Korean on an English system | `8a240ea` |
| 2026-12-22 | Separate the quota warning from the limit alert, once per AI | No reason on record | `b2ba361` |
| 2026-12-25 | Names are off by default | They leave this computer for an outside service | `6c9aa89` |
| 2026-12-27 | Summarize Talk progress without extra AI calls | No reason on record | `3b0a184` |
| 2026-12-27 | Round 1 reports only the number of opinions, and only top-level disagreements are counted | Summaries of four real Talks were misleading, including one that showed 7 disagreements when the conclusion was unanimous | `0c5b48c` |
| 2027-01-03 | Keep request text private, and send a short result summary (up to 140 chars) in completion alerts only when opted in | Lets you tell which task finished from the alert alone; part of the answer leaves for an outside service, so it is off by default | User decision |

## What must not change

- The order in which the language is chosen
- Names are off by default
- Request text and full statements are never sent (a short result summary is at most 140 characters and sent only when turned on)
- Sign-in codes and block alerts go only to the sign-in channel
- A failed alert never stops a task or Talk
- Real webhook addresses are never written in documents or records

## Related code

- [server/notify/webhooks.js](../../server/notify/webhooks.js) — delivery for each channel
- [server/notify/slack-access.js](../../server/notify/slack-access.js) — webhook settings, sign-in codes and events
- [server/notify/result-summary.js](../../server/notify/result-summary.js) — completion result summary extraction and redaction
- [server/notify/notify-language.js](../../server/notify/notify-language.js) — language choice
- [server/notify/talk-notify.js](../../server/notify/talk-notify.js) — Talk summaries
- [server/notify/phone.js](../../server/notify/phone.js) — phone push

## Related tests

- [notifications.test.js](../../test/notifications.test.js), [webhook-events.test.js](../../test/webhook-events.test.js), [notify-language.test.js](../../test/notify-language.test.js), [result-summary.test.js](../../test/result-summary.test.js)
- [slack-access.test.js](../../test/slack-access.test.js), [slack-server.test.js](../../test/slack-server.test.js), [slack-project-names.test.js](../../test/slack-project-names.test.js)
- [talk-notify.test.js](../../test/talk-notify.test.js), [talk-webhook-server.test.js](../../test/talk-webhook-server.test.js)

## Not yet verified

- Confirmed the sample 3-part layout (bold title, body, small metadata line) in real Slack and Discord channels. How it renders in real Teams, Google Chat, Mattermost and Telegram channels, and whether phone push notifications buzz, are not yet verified
- Summary quality across multiple real AI replies and how completion alerts with a result summary look in live chat apps (Discord, Slack, etc.)
- Receiving Korean and English alerts, limit alerts and Talk summaries in a real webhook channel
- How alerts with names and aliases look in Slack
- The push language on physical devices
