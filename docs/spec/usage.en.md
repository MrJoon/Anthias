# Token use per model

[Contents](README.en.md) · [한국어](usage.md) · How to use it: [Usage and quota](../guide/quota.md)

## Purpose

Show how many tokens each model used on this PC, and how much of that was Anthias and how much was direct use of the CLIs, in the **Records on this PC** card on the **Dashboard**.

## Current behavior

### Calculation

`direct use = records on this PC − Anthias` (same model, same day)

| AI | Are Anthias tasks in the log? | Records on this PC | Direct use |
|---|---|---|---|
| Grok, Gemini | Yes | Log total | Log total − Anthias |
| Claude, Codex | No | Log total + Anthias | Log total |

Anthias runs Claude with `--no-session-persistence` and Codex with `--ephemeral`, so those runs leave no session log. Subtracting Anthias from the log would understate direct use, so it is added first. This is read from the launch arguments and follows them if they change.

- Tokens are input + output, like **Tokens used** on the dashboard. Cache reads are given separately as `cached`. Input includes cache reads for all four AIs. Anthias records Gemini input as `total_tokens − output_tokens`, which includes cache reads, so the log, which lists them apart, counts `input_tokens + cache_read_tokens` as input.
- Claude logs list cache reads and writes apart from the input, so they are added. Grok's CLI stream also lists them apart, but `inputTokens` in `usage.json` already includes cache reads, so they are not added again. If `totalTokens` is larger than input + output by no more than the cache reads and writes, the difference is taken as cache left out of the input and `totalTokens` is used.
- Anthias use comes from the model, usage and finish time stored in the task steps of every project. Steps without a usage reading are counted in `unmeasured`. For Grok and Gemini, their tokens end up in direct use.
- If Anthias exceeds the records on this PC, the negative value is kept and marked `mismatch`, not raised to 0. A task that runs past midnight can cause this, because its log entries and its finish fall on different days.
- Days use this PC's local time, and weeks start on Monday.

### Data sources

| AI | Files | Values read |
|---|---|---|
| Claude | `~/.claude/projects/*/*.jsonl` and the `subagents` folders below it, also under `CLAUDE_CONFIG_DIR` if set | Time, message ID, model and `usage` of `assistant` lines |
| Codex | `~/.codex/sessions/**/rollout-*.jsonl`, also under `CODEX_HOME` if set | Model from `turn_context`, time and `last_token_usage` from `token_count` |
| Grok | `~/.grok/agent-host/sessions/*/usage.json` | End time of each turn and tokens per model |
| Gemini | `~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript.jsonl` | Time, model and tokens of `PLANNER_RESPONSE` lines |

- Each call is counted once. Claude calls are identified by message ID, so messages copied into a resumed session are not counted again. For Codex, a repeated reading whose running total (`total_token_usage`) has not changed is skipped.
- Model IDs are matched to the task records: Gemini's effort suffix (such as `-high`) and tags such as `[1m]` are removed. An unrecognized ID becomes `unknown`.
- Logs are read when the server starts and every ten minutes, apart from request handling. Only what was added since the last read is read, up to 64 MB at a time. If more is left, reading continues a second later. Files older than four weeks are not opened.
- Malformed lines and unknown formats are skipped, and only their number is kept in `skipped`.

### API

Only `GET /state` on this PC and on owner devices has `localUsage`.

- `scannedAt`: when the logs were last read. Anthias use of Grok and Gemini is also counted only up to this time.
- `days` (seven days) and `weeks` (the Mondays of four weeks): the order of the arrays below
- `sources`: per AI, `status` (`ok`, `reading`, `missing` or `unreadable`) and, only when there are any, `skipped` (records) and `failed` (files that could not be read)
- `models`: `name` (the AI), `model`, `daily` and `weekly`. Each cell is `{total, anthias, direct, cached}`, with `mismatch` and `unmeasured` only when they apply. A cell without records is `null`. Unless `status` is `ok`, `total`, `direct` and `cached` are `null`.

The five-hour and weekly balances and reset times for the quota cards (Codex, Claude, Gemini) and Grok's `planRemaining` and `planResetAt` were already in `quota` in `/state`, so nothing new is requested.

### Dashboard display

On the host computer and owner devices, the **Dashboard** shows this data in the **Records on this PC** card (`#localUsage`), and hides it when `localUsage` is absent. Layout and color rules follow [Interface design](ui.en.md#dashboard).

- Provides a **By model** / **By AI trend** switch, **7 days** / **4 weeks** period tabs and a **Table view** toggle, drawn in plain SVG and CSS with no charting library.
- **By model** shows horizontal stacked bars sorted descending by total (whole bar = Records on this PC, blue = Anthias, gray = Direct use), naming the AI next to each model and listing the total and Anthias share on the right.
- **By AI trend** shows four small-multiple daily or weekly stacked vertical bar charts, each AI with its own Y-axis.
- Mismatch cells are never clamped to 0 and are labeled **Count mismatch**, alongside notes for unmeasured Anthias steps and missing, unreadable or still-reading log sources.
- Hover/focus tooltips and the table view show exact numbers and separate cache reads, and the footnote states that only this PC's CLI logs are counted (input + output tokens, cache shown apart), excluding web, phone apps and other PCs, separately from subscription limits.

### What is left out

- Use on the web, in phone apps and on other PCs, and runs that leave no log
- Logs a CLI deleted before the first read
- Anthias calls that are not in this installation's task records: deleted conversations, Anthias installed in another folder, and connection tests. For Grok and Gemini they appear as direct use.

### Privacy

- Only the values in the table above are taken from a log line, and the rest is discarded at once. Conversations, tool output and file contents are never stored, logged or sent.
- Credential, token and settings files are not opened.
- One exception: the [model lists](routing.en.md#model-and-effort) read only the model ids from Claude's logs and also send them to remote devices (requested 2026-12-30). They carry no usage, times or conversation.
- `local-usage.json` in the Anthias data folder holds only totals per day and model, read positions, and short hashes of file paths and message IDs. Only the owner of the account can read it, and it is not sent to any outside service.

## Agreed decisions and reasons

| Date | Decision | Reason | Source |
|---|---|---|---|
| 2026-12-29 | Direct use is the records on this PC minus Anthias. If Anthias is larger, it is marked as a mismatch, not corrected | Do not hide readings that disagree behind a 0 | The request for this feature |
| 2026-12-29 | Read only model and token values, and show them only on this PC and owner devices | The logs also contain conversations and file contents | The request for this feature |
| 2026-12-29 | For Claude and Codex, the records on this PC are the log total plus Anthias | Anthias runs them without saving a session, so the logs do not contain it. The number of real log files confirmed this | Found while building it, not yet reviewed by the user |

## What must not change

- Conversations, tool output, file contents and credential files are never read out or stored
- Collaborators, guests and temporary access never receive `localUsage`
- A mismatch is not corrected to 0
- Logs are not read while a `/state` request is handled

## Related code

- [local-usage.js](../../server/ai/local-usage.js) — Reading the logs and adding them up
- [server/routes/state.js](../../server/routes/state.js) — `localUsage` in `/state`
- [dashboard.js](../../public/dashboard.js) — **Records on this PC** charts and table on the dashboard (`renderLocalUsage`)
- [metrics.js](../../server/ai/metrics.js) — Tokens used on the dashboard
- [usage.js](../../server/ai/usage.js), [providers](../../providers/README.md) — Usage of task steps and launch arguments

## Related tests

- [local-usage.test.js](../../test/local-usage.test.js)
- [phase4-ui.test.js](../../test/phase4-ui.test.js) — Dashboard **Records on this PC** charts, table, tooltips, mismatch and remote hiding

## Not yet verified

- Log locations on Windows and changed CLI settings folders
- A log format changed by a CLI update
- Duplicates in forked Codex sessions
- Whether `usage.json` includes Grok cache writes in the input (they were 0 in every log checked)
- Why Anthias recorded more Gemini tokens than the log on one day

Automated tests use fixture logs and a simulated DOM only. The real logs of one Mac were checked once, looking at totals only, and the charts and tooltips have not yet been viewed in a real browser or on a physical device.
