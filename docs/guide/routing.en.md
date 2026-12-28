# Automatic routing

[Guide contents](../guide-en.md) · [한국어](routing.md) · Design and decisions: [Automatic routing and spreading work](../spec/routing.en.md)

Which AI takes a task, and how to read the rules and reasons behind the choice.

## Commute preset and model selection

In development mode open the model label **→ Autonomy, overnight work and routing → Commute · 1 hour**. This selects Auto and queues the job with a deadline one hour from now, including queue time. If both budgets are empty, it sets 50,000 tokens. In-flight calls can exceed the budget. Eligible single development jobs without attachments can resume once after server restart. The preset never triggers publishing.

| Routing strategy | Behavior |
|---|---|
| Balanced | Weighs past results, rework, load, remaining quota and recent assignments. Among similarly skilled AIs, it favors those with ample five-hour or weekly quota about to reset and penalizes those above their target share. Grok’s plan limit counts as weekly quota. |
| Quality | Prioritizes task fit and ratings. |
| Economy | Compares average tokens when every candidate has enough measurements, then API-equivalent cost when comparable, otherwise balanced ranking. Estimates are not subscription charges. |
| Remaining quota | Subtracts the [reserve in effect now](quota.en.md#quota-reserves) from each known five-hour and weekly balance, then compares the smaller margin. |
| Custom | Picks the AI with the highest configured weight (1–5) first, using scores only to break ties between equal weights. Use the **Use one AI at a time, in order** preset to fill weights 5, 4, 3 and 2 in your chosen order. |

Token comparisons leave out the cache reads included in the input. [Formula](../spec/routing.en.md#tokens-used-for-routing)

### Use one AI at a time, in order

Use this when you would rather spend one AI's quota first and then move to the next, instead of spreading work across AIs.

1. Open **Settings → Advanced → Routing & review details** and go to the routing strategy area.
2. Arrange the AIs with the up and down buttons. When no weights are saved yet, the default order is **Codex → Claude → Grok → Gemini**.
3. Select the **Use one AI at a time, in order** preset. The routing strategy switches to **Custom** (`custom`) and fills each AI's **Priority** (its weight) as **5, 4, 3 and 2** in that order (any unsaved AI weight defaults to 3, as before).
4. Click **Save routing** to save your changes.

- **Moves to the next AI on exhaustion or reserve** — When your #1 AI runs out of quota or hits its [quota reserve](quota.en.md#quota-reserves) (or is paused or turned off), Anthias moves on to #2, and then #3 and #4 if needed.
- **Returns to #1 when quota recovers** — Once your #1 AI's quota resets and recovers above its reserve (and any pause clears), Anthias automatically returns to #1 for new tasks without changing your settings.
- **Kept across Work depth presets** — Because the strategy is **Custom**, switching [Work depth](work-depth.en.md#work-depth) presets keeps your sequential order intact.
- **Assignment reason** — The request preview and task details show **Your order: #N**. The rank is counted across all registered AIs rather than only the remaining candidates, so when #1 is exhausted or held by its reserve, #2 still displays **Your order: #2**. Equal weights share a rank, and **· Not yet trained (N records)** is appended when the AI has fewer than five records in that category. On remote devices other than owner devices, task details show only **User priority**, without the rank.

### Remaining quota and target shares

The range of similar skill is wider for simple tasks and Economy, and narrower for risky or complex tasks and Quality. Within this group, each AI's target share is proportional to its remaining quota. An AI that handled more than its share of development and fix steps in the last 24 hours loses points in the ranking.

With 60% and 20% quota left, two AIs have targets of 75% and 25%. If the first AI handled 18 of the last 20 steps (90%), it loses points. Targets affect rank. Actual assignments can differ. A category preference you set yourself counts for more than this penalty.

The formulas and the reasons behind them are in [Target share](../spec/routing.en.md#target-share).

## Development history and review roles

Anthias sets a development tier for each AI from its records in every category except review and design. Recent records count for more. An AI with fewer than 8 records stays at `lead` and loses no points.

| Tier | Meaning | Normal or hard development | Simple development |
|---|---|---|---|
| `lead` | Development quality close to the best AI | No penalty | No penalty |
| `light` | Somewhat lower quality | Penalty | No penalty |
| `support` | Much lower quality, or frequent rework | Larger penalty | Small penalty |

- **Development and planning** — For normal or hard development, `lead` AIs are compared first. For simple tasks, or when no `lead` is available, all candidates are compared. Review and design assignments and chat replies carry no development penalty.
- **Reviews and rechecks** — When review skill is similar, `light` and `support` AIs review first. After an automatic fix, the same reviewer checks the result again.
- **Eligibility** — Tiers only affect rank. A `support` AI can still develop when the others run out of quota. Minimum quota and pause rules still apply.

The quality formula and tier thresholds are in [Development tiers](../spec/routing.en.md#development-tiers).

## Reading assignment reasons

Outside Balanced, score adjustments change the order only when the strategy's primary comparison is tied. Economy falls back to Balanced when it lacks comparable data. With the **Custom** strategy, the base assignment reason is **Your order: #N** ([Use one AI at a time, in order](#use-one-ai-at-a-time-in-order)). Anthias removes each adjustment in turn and attaches the reasons below only to candidates whose rank changed. Task details show the reason for the initial pick only. The request preview ranks AIs by [the same rules](#request-preview-and-the-actual-ai), development tiers included.

| Assignment reason | What changed for this AI |
|---|---|
| **Resets soon · quota to spare** | Moved up because of the reset bonus |
| **Recently busy · spreading work** | Moved up because another AI exceeded its target share |
| **Weak development record · simple work and reviews** | Moved down because of the development tier penalty |
| **Used for review** | Moved up because of the review bonus |

## Routing with few records

On a new install, or when a category has few records, automatic routing picks an AI mostly by a default fit. The default fit is the same starting value for every AI without a record. It is not a measurement of skill. Remaining quota, load and the preferences you set still count.

- **Not yet trained (N records)** — Added to the end of the assignment reason when the picked AI has fewer than five records in the task's category, for example `Task fit, remaining quota and load · Not yet trained (2 records)`. It appears with every routing strategy and does not change rankings or scores. A task where you chose the AI yourself has no assignment reason, so the note does not appear.
- **What counts as a record** — Finished steps such as development, fixes and reviews, up to the latest 30 per AI in each category. Failures count, but sign-in, permission and network problems, chat, planning and Discuss opinions do not. Applying or undoing a result does not add a record; it changes how that record is judged.
- **Dashboard** — Each AI's quota card shows a line in small print, such as `Learning: 12 records · Dev tier: Lead`. The number is the total across all categories, so an AI with more than five in total can still be **Not yet trained** in one category. The tiers **Lead**, **Light** and **Support** are `lead`, `light` and `support` in [Development history and review roles](#development-history-and-review-roles). An AI with fewer than eight development records is always **Lead**, so **Lead** on an AI with few records does not mean its skill has been confirmed.

## Request preview and the actual AI

The preview in the task options shows which AI, model and effort to expect before you send a request. On the host computer and owner devices, it ranks AIs with the same [development tiers](#development-history-and-review-roles), [reserve in effect now](quota.en.md#quota-reserves) and routing strategy as the server.

- **Requests that will be split** — The preview uses the server's own [splitting rules](work.en.md#review-checks-and-pushing). When it expects a split, it shows two developing AIs and **Tasks are reassigned after planning.** Nothing is split when only one AI can take work or when you choose an AI yourself. The number of subtasks and who handles them are settled only after planning, and a review of the combined result is not shown in the preview.
- **When it can differ** — The preview is an estimate for that moment. The actual AI can change if quota or an AI's status changes afterwards, or if a run fails. The preview also does not apply the rule that skips the previous AI when you [continue a result to ask for a correction](work.en.md#review-checks-and-pushing).
- **Other remote devices** — They show a simpler estimate that ignores the type of request. [What differs on remote screens](remote.en.md#request-preview-on-remote-devices)

When the actual AI or model of a task sent from the web differs from the preview, task details show one line. Nothing appears when they match.

> Expected Codex (gpt-6.2-sol) → Actual Gemini (gemini-4-neon) · Switched after usage limit

| Reason | Meaning |
|---|---|
| **Switched after usage limit**, **Switched due to sign-in required**, **Switched after failure** | The expected AI started but could not finish, and another AI took over |
| **Switched after re-review** | Items were still **Unmet** after a re-review, so another AI took over the fix |
| **Model changed after failure** | The same AI finished with another model after a failure |
| **Quota changed** | Estimated use or quota about to reset affected the assignment. If the AI was skipped, the line adds **Quota reserve active**, **Exhausted** or **Paused** |
| **Excluded due to expired sign-in**, **Deprioritized after permission denial**, **Turned off in Settings**, **Excluded by routing policy** | The expected AI was [skipped for that reason](quota.en.md#reasons-an-ai-was-skipped) |
| **Previous developer excluded** | A follow-up correction skipped the previous AI |
| **Quota comparison experiment** | A comparison experiment assigned another AI |
| **Reason not confirmed** | The task record holds no evidence, so no cause is guessed |

For split work, the line is left out if the expected AI finished at least one subtask. Chat, Multi-LLM Discuss, `ask` from a terminal, tasks created directly by a button such as **Retry**, and tasks from before this feature have no recorded expectation, so they never show it.
