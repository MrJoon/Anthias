# Multi-LLM Discuss

[Contents](README.en.md) · [한국어](discuss.md) · How to use it: [Running and applying work](../guide/work.md), [How it differs from Talk](../guide/talk.md)

## Purpose

Before a development decision, several AIs read the project code, give opinions, challenge each other and settle on a conclusion.

## Current behavior

1. **Opinions** — The AIs answer independently at the same time. They can read and search a copy of the project, cite `file:line` as evidence and change nothing.
2. **Rebuttal** — Each reads the other opinions, responds and rates them from 1 to 5.
3. **Conclusion** — One AI writes it up. If that fails, another participant takes over. The default chat AI uses its saved model and effort for this, unless the request picked an effort. An AI that takes over does not use them.

- Up to 4 AIs take part, or 2 in [Lean](work-depth.en.md).
- With only one opinion, the result is **Needs review** if other AIs dropped out and **Completed** if none did. With no opinion, it is **Stopped**.
- Peer ratings count slightly toward the [routing score](routing.en.md#skill-score). The discussion itself is not counted as finished development.

## Agreed decisions and reasons

| Date | Decision | Reason | Source |
|---|---|---|---|
| 2026-12-16 | Two rounds, opinions and rebuttal, before the conclusion | No reason on record | `35f27b5` |
| 2026-12-16 | Learn from peer ratings instead of counting discussions as finished work | No reason on record | `88527b9` |
| 2026-12-25 | Up to 4 AIs take part | Every supported AI can join | `88e7d7a` |
| 2026-12-25 | Participants read the project code | They used to argue from the request alone | `7fff241`, `a0db465` |
| 2026-12-25 | A single opinion ends as **Needs review** instead of **Completed** | It looked like a full discussion | `c65ec2f` |

## What must not change

- A discussion never edits the project.
- First opinions are written without seeing the others.
- AIs that dropped out, and why, are always shown.
- Taking part is not a development success record.

## Related code

- [discuss.js](../../server/talk/discuss.js) — opinions, rebuttal and conclusion
- [council-call.js](../../server/talk/council-call.js) — calls shared with Talk

## Related tests

- [orchestration-memory.test.js](../../test/orchestration-memory.test.js), [depth.test.js](../../test/depth.test.js), [picked-options.test.js](../../test/picked-options.test.js)

## Not yet verified

- What is shown when real AIs drop out because of a reserve, a sign-in problem or a timeout
