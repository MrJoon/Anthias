# Session memory and context

[Contents](README.en.md) · [한국어](session-memory.md) · How to use it: [Session memory](../guide/memory.md)

## Purpose

Pass on goals and decisions in brief so that any AI can continue a conversation, without spending tokens on unrelated history.

## Current behavior

| Decision | When | Chat and Discuss | Development | Related older turns |
|---|---|---:|---:|---:|
| Continue | The request refers back, or at least 60% of its keywords overlap | 3,500 characters | 2,200 characters | Up to 4 |
| Normal | Everything else, including a first request or fewer than 2 keywords | 2,200 characters | 1,400 characters | Up to 2 |
| New topic | Nothing refers back and at most 10% overlaps | Goal and marker | Goal and marker | None |

- Overlap is measured against the goal, the last 3 turns and open issues. A request right after a Talk is never treated as a new topic.
- When the topic changes, the earlier one is kept as a summary, up to 8 per conversation. If a later request matches, the closest summary is sent.
- Up to 12 decisions, 8 issues and 24 recent turns are stored. Repository information is limited to 3,500 characters.
- Strings that look like keys and home folder paths are masked.
- Turns from `ask` and `sync` through the bridge on this computer store the names of the calling app and agent (`client`), up to 32 characters each. Values sent by remote requests or devices are dropped.
- **Export chat history** includes only local memory. On import, if a conversation has the same name, its memory stays and the import is added as `name (가져옴)`.
- Local and remote requests have separate memories. Remote devices see only how many characters were sent.

## Agreed decisions and reasons

| Date | Decision | Reason | Source |
|---|---|---|---|
| 2026-12-16 | Pass session memory on as a short summary | No reason on record | `35f27b5` |
| 2026-12-26 | Send more for follow-ups and less for new topics | Earlier context was sent even after a topic change, and never grew for a follow-up | `53c1245` |

There is **no reason on record** for the overlap thresholds (60%, 10%) or the character limits.

## What must not change

- What is sent always has a limit.
- Strings that look like credentials are not stored.
- Local memory is never mixed into remote requests.
- Existing session memory files stay readable without conversion.

## Related code

- [session-memory.js](../../server/memory/session-memory.js) — decision, limits and summaries
- [memory.js](../../server/memory/memory.js) — shared project memory and repository information
- [server/state.js](../../server/state.js), [server/routes/state.js](../../server/routes/state.js) — adds context to requests and serves the memory endpoints

## Related tests

- [session-memory.test.js](../../test/session-memory.test.js), [context-delivery.test.js](../../test/context-delivery.test.js), [context-info-ui.test.js](../../test/context-info-ui.test.js)
- [memory.test.js](../../test/memory.test.js), [memory-advanced.test.js](../../test/memory-advanced.test.js), [talk-critique-memory.test.js](../../test/talk-critique-memory.test.js)

## Not yet verified

- How accurately follow-ups and new topics are told apart in real conversations. Only mock tests have confirmed this.
