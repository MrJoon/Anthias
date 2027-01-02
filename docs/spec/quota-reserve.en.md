# Quota and the reserve floor

[Contents](README.en.md) · [한국어](quota-reserve.md) · How to use it: [Usage and quota](../guide/quota.md)

## Purpose

Keep part of each AI's quota out of automatic routing, while still using quota that would be lost at a reset.

## Current behavior

### Effective floor

`effective floor = R × clamp(time until reset / window length, 0, 1)`

`R` is the reserve (%) the user sets. The fallback reserve uses the same formula.

| Window | Length | With R at 30% |
|---|---|---|
| Five-hour | 5 hours | 6% with 1 hour left |
| Weekly | 7 days | About 2% with 12 hours left, about 26% with 6 days left |
| Grok plan | 7 days | Weekly only. There is no five-hour window |

- An AI is called only if its projected balance is **above** the floor in every known window. An exact match excludes it.
- If the reset time is unknown or past, all of R applies. With no known window, the AI is excluded.
- The check is skipped when R is 0, the reserve is ignored or the AI is chosen directly.
- The minimum quota of an autonomous task applies as entered, whatever time is left.

### Estimate for the next call

- For each past record of the same AI and window, the drop in quota is divided by the number of calls. The estimate is the 75th percentile (P75).
- With fewer than 3 records it is 2 percentage points for the five-hour window and 1 for weekly and plan windows.
- Another running task is charged one estimate in advance, and a queued task half of one.
- Readings mixed up by a reset or another task are not recorded.

Talk has its own [condition for taking part](talk.en.md#estimated-use), where an exact match with the floor is enough.

### Limits and pauses

1. After a limit error, the AI pauses for 15 minutes and its usage is read again at once.
2. If a window is at 0%, the pause lasts until that window resets, capped at 5 hours for the five-hour window and 7 days for weekly and plan windows. With several windows, the latest reset applies.
3. After the reset, usage is checked every 5 minutes and the pause ends once it is above 0%. If nothing can be read for 15 minutes, the pause ends anyway.

A sign-in problem pauses the AI for 30 minutes and ends as soon as the sign-in is confirmed. A 0% reading whose reset has passed counts as **needs checking**, not as used up.

### AI connection checks and transient timeouts

- A non-zero exit or `ENOENT` from `which` or a sign-in status command counts as a definitive not-installed or signed-out result.
- When a check gets no answer because of a timeout (9 seconds) or transient resource error (`EAGAIN`, `EMFILE`, etc.), the AI keeps its last confirmed row (installed state, status, and readiness). Without a prior confirmed row it becomes **needs checking**, and a disabled AI always stays **disabled**.
- If the previous row was **used up**, `quotaState` is re-evaluated against the current time so an expired exhaustion is not held, and the kept usage reading retains its original measurement timestamp.
- An inconclusive check is never used as proof of being signed in or signed out by `checkSignIns` or routing.
- If any AI is inconclusive, Anthias retries after 30s, 60s, 120s, up to 5 minutes (single unreffed timer, cleared on shutdown and reset on success). After 10 consecutive minutes without an answer, the AI switches from its previous row to **needs checking**.

### Scheduled runs and the 5-minute retry

When every AI is used up, the **When quota runs out** setting asks (default), schedules the request or only refuses it. A scheduled request is checked at the reset and then every 5 minutes until an AI can run it.

### Reading Claude's quota

- Readings happen at server startup, when a Claude task ends, after a limit error and at a known reset, and otherwise every 30 minutes.
- During a task, one reading happens after 200,000 input, output and cache-write tokens (cache reads excluded) since the last one. `ANTHIAS_CLAUDE_QUOTA_TOKENS` changes this.
- Readings are at least 2 minutes apart. After a failure, retries wait 5, 10 and then 30 minutes.
- Claude Code's sign-in token is only read, never stored or refreshed.

## Agreed decisions and reasons

| Date | Decision | Reason | Source |
|---|---|---|---|
| 2026-12-25 | Lower the floor in proportion to the time left | A fixed 30% meant the same with 12 hours or 6 days left, so quota about to expire sat unused | `8db43b5` |
| 2026-12-25 | Show AIs held back by a reserve and why, and allow a rerun that ignores it for that task | They used to be dropped without a word | `9dc63c5`, `6340477` |
| 2026-12-25 | Schedule used-up requests and check every 5 minutes | Requests used to fail without saying which AI was blocked or when it would be back | `42488d6` |
| 2026-12-26 | Subtract the next call's estimate in the check. The floor formula stays the same | A task that started just above the floor could end well below it | `74643dd` |
| 2026-12-26 | Pause until the used-up window resets | Retrying every 15 minutes kept hitting the same weekly limit | `d96c623` |
| 2026-12-28 | The floor formula, the five-hour and weekly windows, weekly only for Grok, and scheduling with a 5-minute retry are confirmed as the agreed baseline | Agreed rules should not change without grounds | The request that created these pages |

There is **no reason on record** for P75, the defaults (2 and 1 points), the reading intervals (2, 5, 10 and 30 minutes) or 200,000 tokens.

## What must not change

- The effective floor formula and the window lengths (5 hours, 7 days)
- Only the weekly window applies to Grok
- Every known window must pass
- All of R applies when the reset time is unknown
- Scheduled runs are checked again every 5 minutes
- The sign-in token is never stored or refreshed

## Related code

- [public/routing.js](../../public/routing.js) — floor and exclusions
- [usage-estimate.js](../../server/ai/usage-estimate.js) — estimated use
- [exhaustion.js](../../server/ai/exhaustion.js), [queue.js](../../server/jobs/queue.js) — used-up quota and scheduling
- [quota.js](../../server/ai/quota.js), [providers.js](../../server/ai/providers.js) — quota readings and connection checks
- [runner.js](../../server/jobs/runner.js) — pauses and rechecks
- [autonomy.js](../../server/jobs/autonomy.js) — minimum quota per task

## Related tests

- [reserve-window.test.js](../../test/reserve-window.test.js), [reserve-server.test.js](../../test/reserve-server.test.js), [reserve-ui.test.js](../../test/reserve-ui.test.js), [reserve-bridge.test.js](../../test/reserve-bridge.test.js)
- [usage-estimate.test.js](../../test/usage-estimate.test.js), [quota.test.js](../../test/quota.test.js), [grok-plan-sample.test.js](../../test/grok-plan-sample.test.js)
- [exhaustion.test.js](../../test/exhaustion.test.js), [exhaustion-server.test.js](../../test/exhaustion-server.test.js)
- [limit-pause.test.js](../../test/limit-pause.test.js), [limit-pause-server.test.js](../../test/limit-pause-server.test.js), [auth-release.test.js](../../test/auth-release.test.js), [provider-scan.test.js](../../test/provider-scan.test.js)

## Not yet verified

- Whether the floor moves correctly with real balances and reset times, and whether less quota is wasted
- Whether the balance stays above the floor while a task runs
- Scheduled runs and the end of a pause after quota really runs out

Claude quota readings were confirmed with a real sign-in. Everything else was confirmed only with mock tests.
