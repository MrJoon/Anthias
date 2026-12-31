# Automatic routing and spreading work

[Contents](README.en.md) · [한국어](routing.md) · How to use it: [Automatic routing](../guide/routing.md), [Reactions to results](../guide/reactions.md)

## Purpose

Pick an AI likely to do each task well, and spread quota and work among similarly skilled AIs so that one does not take everything.

## Current behavior

AIs that [cannot be used](quota-reserve.en.md) because of a reserve, a pause or being turned off are removed first. The rest are ranked.

### Skill score

Recent records count for more: each step back multiplies the weight by 0.94, up to the last 30 steps in a category.

- Task fit `fit = (pass + 2.1) / (weightSum + 3)`
- Feedback `feedback = signal / (votes + 2)`
- Rework rate `reworkRate = rework / (weightSum + 2)`
- Quality `quality = fit × 0.42 + feedback × 0.34 - reworkRate × 0.25`. A category preference set by the user adds 0.19, and peer ratings from Discuss also count.

`weightSum` is the weighted total of all records, `pass` of successes, `rework` of rework, and `signal` and `votes` of feedback scores and their number.

A reaction read from the conversation is worth ±0.5 and is the weakest evidence. Rating buttons, outside grades, undo, apply, commit and passing tests take precedence. A reaction the user corrected counts as much as a rating button.

### Range of similar skill

AIs count as similar when their quality is within 0.04 of the best for hard work, 0.1 for normal work and 0.15 for easy work. Quality halves the range, Economy multiplies it by 1.5, and the maximum is 0.18.

Within the range, an AI with plenty of quota about to reset gains up to 0.3 points. Leftover five-hour quota counts only as far as the weekly quota has room.

### Target share

- In `room = max(5, remaining ?? 45)`, `remaining` is the percentage of quota left. An unknown balance counts as 45.
- In `target = room / Σroom`, the denominator covers only the similar AIs. The actual `share` comes from the latest 20 development and fix steps within 24 hours, excluding sign-in, permission and network errors.
- The penalty is `clamp((share - target) / (1 - target), 0, 1) × 0.15`. AIs outside the group or alone in it pay nothing.

With 60% and 20% left, the targets are 75% and 25%. An AI that handled 18 of the last 20 steps (90%) against a 75% target loses 0.09 points.

### Development tiers

Development quality uses records from every category except review (`review`) and design (`architecture`). An AI with fewer than 8 records stays at `lead`, with no penalty and no review bonus. `gap` is the distance from the best development quality among AIs with at least 8 records.

| Tier | Condition with at least 8 records | Normal or hard development penalty | Easy development penalty |
|---|---|---:|---:|
| `lead` | `gap ≤ 0.1` and rework rate ≤ 0.3 | 0 | 0 |
| `light` | `0.1 < gap ≤ 0.2` and rework rate ≤ 0.3 | 0.20 | 0 |
| `support` | `gap > 0.2` or rework rate > 0.3 | 0.35 | 0.15 |

- For normal and hard development, only `lead` AIs set the skill range and target shares. For easy work, or when no `lead` is available, all candidates are compared.
- `light` and `support` gain 0.06 points on reviews when their review quality is similar.
- Review and design assignments and chat replies carry no development penalty. The AI that plans a split is chosen by the original task's category.

### Load and concurrency limits

- The load penalty is `min(0.44, running × 0.22 + recent × 0.04)`. The default chat AI gains 0.09.
- One task runs per conversation, 3 per project and 4 across the server. Each AI takes up to 2 calls at once, and the queue holds 20 tasks.

### Tokens used for routing

`max(0, input - cached) + max(0, output)`. Input already includes cache reads, so they are subtracted once. Missing or invalid cache counts are treated as 0, and output still counts when cache reads exceed the input.

### Strategies

Balanced, Quality, Economy, Remaining quota and Custom. **Use one AI at a time, in order** fills the Custom weights with 5, 4, 3 and 2. With fewer than 5 records in a category, the assignment reason says the AI is not yet trained.

### Model and effort

- The models to pick from are the fixed list (`choices`) followed by the models found in the installed CLI (`pickable`). Claude's fixed list is empty, so until its models are found only **CLI default** is shown. Every picker shows this list through `modelEntries`. Gemini's effort suffixes (`-low`, `-high` and so on) are dropped, so each model is listed once.
  - The server checks with `validModel`. Besides the models to pick from, it still takes the Claude aliases of the earlier fixed list (`fable`, `opus`, `sonnet`, `haiku`), for saved settings and tasks. The pickers do not show them unless they are found.
  - They are looked up with each status check (every 5 minutes): Codex through `model/list` of `app-server`, Gemini through `agy models`. For Claude they are the aliases quoted in the `--model` text of `claude --help`, and the `message.model` ids starting with `claude-` in the 50 newest logs (the last 256 KB of each). Credential files are never opened. A failure or timeout gives an empty list.
  - `/state` sends the last list of each AI as `catalogModels`, both locally and remotely. An AI whose lookup fails or whose quota is used up keeps the list found before.
  - A model found once is kept as `seenModels` in the settings, so saved choices and requests are not refused when the CLI stops listing it or the server restarts. A task with a picked model outside the fixed list notes it in `pickedModels` and runs with it.
  - Restoring a settings backup that names a model this computer does not know keeps the AI and leaves its model automatic.
- A value picked in the request comes first, then the one saved for the default LLM, then the automatic one from the difficulty. Model and effort are decided separately.
- A remote device sends its default LLM with the saved model and effort (`defaultLlm`, `defaultModel`, `defaultEffort`). The server refuses values that AI does not offer and never offered with a 400, and applies them only to steps that AI takes. Reruns and split tasks keep them.
- A picked model also stays in the rounds where the same AI goes on fixing (follow-up instructions, automatic repair). If another AI takes over, the model is chosen automatically.
- Only automatically chosen models are moved to a newer version (`adapt`). The found lists do not affect the steps and prices of automatic assignment.
- Grok takes neither value (`takesOptions`).

### CLI updates

- When the server starts, every 6 hours and when **Refresh** is pressed, Anthias reads `--version` of the installed CLIs (10-second limit) and the newest versions. Claude and Codex use `latest` of the npm registry, Grok uses `grok update --check --json`, and Gemini has no way to check. A failed lookup is not an error: the newest version is unknown. Only the numbers are compared.
- `cliUpdates` in `/state` goes to every device. The reason for a failure (`lastError`) and why updates are not possible now (`cliUpdatesBlocked`) go to this computer only.
- `POST /cli-updates` is accepted from this computer only. Remote and owner devices get 403. It answers 409 while a task is running or queued in any project.
- The `update` command of each CLI runs one at a time with a 5-minute limit. Afterwards the versions, the AI status and the model lists are read again. Until then new tasks get 409, the queue starts nothing, and a scheduled restart waits for the update.
- If the real path of the program is under `orca/agent-runtimes/`, Orca manages it and Anthias does not update it. This is checked again right before the update.
- After a failure only the last 600 characters of the output stay in memory, with the home path and secrets masked. They are not logged.

### Models the plan does not cover

- When a run that named its model fails and its output has the wording of a refusal over plan, credits or access (`modelRefusal`), that model of that AI is locked for 24 hours. Quota, rate limits, sign-in, permissions, network errors, timeouts and stops do not count, also when a limit message mentions the plan. An answer over 2,000 characters is taken as the text of a model that did run and is not read. The result and status of the refused run do not change.
- `model-locks.json` in the data folder keeps only `{agent, model, reason, until}`. The reason is the first line with such wording, with secrets masked and then cut to 160 characters. Expired locks are dropped when the list is read.
- `/state` sends `lockedModels`, both locally and remotely. Every model list shows a locked model as `🔒 model · Not on your plan`, cannot be set to it, and has the reason in its `title`.
- If the model of an automatic step is locked, the next step down is used, else a step up. If all are locked, no model is named. Moving to a newer version (`adapt`) and the model that questions its own answer in a Talk (`rivalModel`) skip locked models too.
- If the saved default model or the model of an accepted task is locked, the run names no model and its step log says so. That line stays however long the log gets. A model locked while the run waits for its AI is caught by a last check before the run.
- A new request that names a locked model in `model` or `talkPicks` gets 409 and `{error: 'model_locked', agent, model, reason, until}`. **Run again** leaves a locked model out.

### CLI commands and skills

- An **Auto** request that starts with a command in the list of one AI is handled as if that AI had been chosen (`commandMode`). This covers the screen, the bridge, board and repeating tasks, and resumed tasks. Other modes stay as they are. If the AI with the command cannot be chosen, the command counts as not listed and the request is routed as usual.
- The AI that runs the command gets the request text unchanged at the very start of the prompt, followed by the work rules, session memory and attachment notes (`job.command`), because a CLI expands only a command at the start. Without an argument, one space follows the name. Reviewers and automatic fixes get the usual plain text.
- In a chat the command also comes first, but read-only. No other AI answers in its place when the quota runs out.
- Claude's list is `skills` and `slash_commands` of the first `init` event of a run, minus `terminal_slash_commands` and the interactive built-ins (`INTERACTIVE` in `providers/claude.js` and names starting with `__`). Talk calls, which run outside the repository, do not count. `skills/*/SKILL.md` and `commands/*.md` in `~/.claude`, `CLAUDE_CONFIG_DIR` and the project's `.claude` are added.
- Codex's list is the folder names in `~/.codex/skills`, `CODEX_HOME`, and the project's `.agents/skills` and `.codex/skills`, written `$name`. Gemini and Grok have no list. With Grok chosen, every `/name` counts as a command.
- Only the first 4 KB of each file is read, and only its `description` (120 characters) is used. Links to files of another name and links out of the project are not followed. From the project folder only committed entries are offered. A result is reused for 30 seconds.
- Names must match `/^[a-z0-9][a-z0-9:_.-]{0,80}$/i`, and descriptions have the home path and secrets masked. The list from `init` is kept in `commands.json` in the data folder, with names and descriptions per project only.
- `commands` in `/state` holds the lists of the AIs that can be chosen in the viewed project. Remote devices that cannot send requests do not get it.

## Agreed decisions and reasons

| Date | Decision | Reason | Source |
|---|---|---|---|
| 2026-12-22 | Among similar AIs, use quota about to reset first. Reserves and pauses come before that | Quota left at a reset is lost | `7071574` |
| 2026-12-22 | The reset bonus follows an S-shaped curve | A capped bonus gave every AI the same maximum and stopped telling them apart | `bc3f203` |
| 2026-12-22 | Five-hour quota counts only as far as the weekly quota has room | Spending five-hour quota also spends the week | `474d307` |
| 2026-12-23 | Only follow-ups that report a defect lower the score | No reason on record | `919b9d2` |
| 2026-12-24 | Target shares follow remaining quota, and the penalty cap rises from 0.06 to 0.15 | The default AI bonus (0.09) no longer keeps one AI first, while the cap stays below the user's preference (0.19) | `d8d43f5` |
| 2026-12-24 | AIs with weaker development records take reviews first | No reason on record | `d8d43f5` |
| 2026-12-24 | Tiers start at 8 records | About twice the starting estimate (worth 3 records) is needed before real records outweigh it | `d8d43f5` |
| 2026-12-25 | Offer a preset for using AIs in order | Custom could already do this, but nothing on screen said so | `c8f8d60` |
| 2026-12-25 | Mark assignments made with few records as not yet trained | A pick from default scores looks like a skill-based choice | `f026527` |
| 2026-12-25 | The preview and the server use the same rules | The preview ignored tiers and the time-scaled floor, so it differed from the actual assignment | `43c28bd` |
| 2026-12-28 | The penalty per running task rises from 0.14 to 0.22, and its cap from 0.32 to 0.44 | Two tasks both went to Codex while Claude was idle | `160fb8a` |
| 2026-12-28 | The project limit rises from 2 to 3 and the server limit from 3 to 4 | Four AIs can work side by side | `d567c5a` |
| 2026-12-31 | CLIs can be updated from Anthias. CLIs managed by Orca are left to Orca | The user asked for an update list like in other desktop apps. Changing Orca's CLIs would fight Orca | User request (2026-12-31) |
| 2026-12-31 | Claude has no fixed model list any more, only the models found in Claude Code. The earlier aliases are accepted only as saved values | Claude Code's aliases are already read from `claude --help`, so a fixed list is not needed | User request (2026-12-31) |
| 2026-12-31 | Models the plan does not cover are learned from refused runs and locked for 24 hours. A locked saved model gives way to the CLI's default, and a new request for one is refused | fable could be picked, and only the run showed that it needs usage credits | User request (2026-12-31) |
| 2026-12-31 | CLI commands and skills can be used from Anthias, and an automatic request that starts with one goes to its AI. Interactive built-ins are left out | The user asked for CLI slash commands. Interactive commands do nothing useful in a one-shot call, or Anthias already has the same function | User request (2026-12-31) |

There is **no reason on record** for the score weights (0.42, 0.34, 0.25) or the tier boundaries (0.1, 0.2, 0.3).

## What must not change

- The user's preference bonus stays larger than the target share penalty.
- An AI or model the user picks directly takes precedence over automatic routing.
- No run uses a locked model. Used-up quota and network errors never lock one.
- Tiers only affect rank. A `support` AI still develops when no other AI can.
- Steps that failed because of sign-in, permission or network problems are not skill records.
- The preview and the server use the same functions.
- A CLI is updated only when the user presses the button on this computer, and only while there is no task.
- The command text is not changed and stays at the start of the prompt. Nothing but names and descriptions is used from skill folders.

## Related code

- [public/routing.js](../../public/routing.js) — scores, tiers, target shares and ranking
- [public/allocation.js](../../public/allocation.js) — candidates and assignment reasons
- [public/planner.js](../../public/planner.js) — difficulty and task planning, model and effort (`plan`, `defaultPicks`, `pickable`, `validModel`, `modelEntries`)
- [providers.js](../../server/ai/providers.js), [workflow.js](../../server/jobs/workflow.js) — actual assignment and handoffs
- [catalog.js](../../server/ai/catalog.js) — models of the installed CLIs, newer versions for automatic models
- [model-locks.js](../../server/ai/model-locks.js) — telling a refusal over the plan apart, and the 24-hour locks
- [cli-updates.js](../../server/ai/cli-updates.js) — version checks and updates of the CLIs
- [commands.js](../../server/projects/commands.js), [public/commands.js](../../public/commands.js) — the lists of CLI commands and skills, and the AI a command chooses
- [runner.js](../../server/jobs/runner.js) — the prompt with the command first
- [slots.js](../../server/jobs/slots.js), [server/ai/provider-slots.js](../../server/ai/provider-slots.js), [queue.js](../../server/jobs/queue.js) — concurrency limits and the queue

## Related tests

- [routing.test.js](../../test/routing.test.js), [allocation.test.js](../../test/allocation.test.js), [allocation-untrained.test.js](../../test/allocation-untrained.test.js)
- [providers.test.js](../../test/providers.test.js), [provider-policy.test.js](../../test/provider-policy.test.js), [sequential-order.test.js](../../test/sequential-order.test.js)
- [preview-parity.test.js](../../test/preview-parity.test.js), [slots.test.js](../../test/slots.test.js), [concurrency.test.js](../../test/concurrency.test.js)
- [picked-options.test.js](../../test/picked-options.test.js), [claude-model.test.js](../../test/claude-model.test.js), [catalog.test.js](../../test/catalog.test.js), [model-catalog.test.js](../../test/model-catalog.test.js) — models to pick from, picked model and effort
- [model-locks.test.js](../../test/model-locks.test.js) — wording of refusals, storing and ending locks, skipping locked models and the note
- [cli-updates.test.js](../../test/cli-updates.test.js) — reading and comparing CLI versions, telling Orca's apart, 403 and 409, one at a time, masked failure reasons
- [commands.test.js](../../test/commands.test.js), [commands-server.test.js](../../test/commands-server.test.js) — reading and storing the lists, `/state`, the AI a command chooses, the order of the prompt
- [judgment.test.js](../../test/judgment.test.js), [reaction-server.test.js](../../test/reaction-server.test.js)

## Not yet verified

- Whether work spreads more evenly in real use, and whether the tier thresholds fit
- Whether less quota is wasted, and whether the range of similar skill fits
- Four real AIs running together
- Whether a refusal by a real CLI leads to a lock in a task run through Anthias ([Not confirmed yet](../verification.en.md))
- Updates of the real CLIs, and the update commands on Windows
- How accurately reactions are read in real conversations
- Whether the real CLIs expand and run commands and skills sent through Anthias ([Not confirmed yet](../verification.en.md))
