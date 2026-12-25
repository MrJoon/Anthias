# Changelog

## Unreleased

### Added

- Three **Work depth** presets (**Lean**, **Standard**, **Thorough**) at the top of **Settings → AI tools** to control cross-review, automatic fix passes (risky-only 1 / 1 / up to 2 with the same reviewer re-checking), Multi-LLM Discuss participant cap (2 / 4 / 4), initial model tier and reasoning effort, and routing strategy (`economy` / `balanced` / `quality`, while preserving `quota` and `custom` strategies).
- Each task records the Work depth it ran under (`job.depth`) in task history and task details. Existing settings migrate to **Standard** or **Custom** without breaking the preferences file format, and single-AI setups explain which settings still apply.

- The dashboard and automatic routing use Claude’s five-hour and weekly balances and reset times when Claude Code has a valid sign-in.
- Quota webhooks now report a reached limit during a task or a quota check, separately from the 10% warning. Each alert is sent once per AI until recovery or reset.
- Webhook and phone push notifications are sent in Korean or English. The language saved from the web screen comes first, then the main language of your recent requests (about 20), then the server computer’s system language. If you ask in Korean on a computer set to English, notifications arrive in Korean unless a screen language is already saved. The system language is used when recent requests have too little text to tell. Changing the screen language applies to webhooks right away, and turning on push stores the screen language for that device.
- Each browser tab and owner phone can view a different project. The project used for remote access is chosen separately, so switching no longer expires access keys.
- The terminal bridge finds the project from the current folder and adds `sessions`, `status`, `wait`, `--project` and `ask --continue`.
- A follow-up request continues from the previous unapplied result by default, in a new copy that leaves the earlier result intact. **Start fresh** begins from the source instead.
- When a result conflicts with newer source, an AI can resolve it and Anthias checks that nothing was left unmerged.
- **Apply and commit** saves a reviewed change without pushing, and **Match latest source** moves a result onto newer commits, checks it again and asks for a fresh review.
- Run two tasks in different conversations in one project, with up to three jobs across the server. Local and owner requests queue automatically at capacity. Each AI handles two calls at a time, and stopping a job also cancels its waiting calls.
- Eligible tasks recover once per conversation after restart, within the same limits. You can review, apply, publish or undo a finished task while another runs. Existing push checks still apply.
- Local `/state` reports concurrency limits and why queued requests are waiting. Quota estimates now reserve 2 percentage points of five-hour quota and 1 of weekly quota per running task until each window has three samples.
- Attach files and photos from the message box with ＋, drag and drop or paste, for every AI. Pasting a local file path attaches that file.
- Multi-LLM Discuss mode with independent opinions, rebuttals, peer ratings and a conclusion.
- Session memory that carries goals, decisions and open issues between tasks and tools.
- `bridge.mjs` commands to open a signed-in browser, hand over tasks, inspect and apply changes, and record work from other terminals.
- `node bridge.mjs grade <task ID> --result pass|fail [--note text]` records a result you checked outside Anthias, for a task in any project. Automatic routing counts a fail against the AI and model that finished the work, and a pass as a strong success. Only the host computer can record grades. Continuing the task with new work clears its grade.
- Automatic routing now learns from what you say next, so you no longer need to press a rating button. A request or chat message sent in the same project and conversation within six hours of a task finishing can count as your reaction to it, even when you do not continue from its result. Only the most recent completed task with a development or fix step is considered.
- The AI that handles your next message also judges whether you were satisfied, dissatisfied or neither, with no extra AI call. Its verdict is removed from the answer you see. If the verdict is missing or malformed, Anthias only checks the wording for a defect report, so praise is never guessed from keywords.
- When a quota reserve keeps an AI out of automatic routing, Discuss or a fallback, the answer and task details now say so, with your setting, the reserve in effect and the quota left: **Codex was skipped for this task due to its quota reserve (30%, now 26%, 24% left).** The new-task form also notes that choosing a specific AI ignores its reserve.
- **Rerun ignoring reserve**, next to that notice, starts the same request as a new task that ignores the reserves of the skipped AIs. Your settings stay as they are, and used-up quota, pauses and permission checks still apply. Remote devices that can request tasks can use it too.
- `node bridge.mjs ask --ignore-reserve [name,...]` does the same from a terminal. Without names it covers every available AI.
- `node bridge.mjs ask --repair` runs `npm test` on the result, fixes a failure automatically and checks again, like the **Run npm test in trusted repo** option on the web. `--recover` lets the task resume once after a server restart, like **Resume once after restart**. Both are off by default, work with `--continue`, and are left out with a warning on a remote connection. Until now, tasks sent from a terminal never ran project tests or resumed after a restart.
- `node bridge.mjs restart [--wait minutes] [--now] [--cancel]` restarts the server without cutting off running work. It waits for the tasks already running or queued, for 30 minutes by default (1 to 120), then stops the server and waits until it answers again. When the time runs out, the server restarts anyway and tasks still running are stopped. `--now` skips the wait and `--cancel` calls the restart off. Only the host computer and owner devices can use it, and something like launchd must start the server again.
- While a restart is scheduled, new tasks from the host computer and owner devices are queued and start after it. Other remote sessions are told to try again after the restart.
- A banner on the web and remote screens shows the scheduled restart, how many tasks it is waiting for and the latest time it will happen. **Cancel restart** appears on the host computer and owner devices.
- The webhook alert for a server stop now says when it is a scheduled restart. The server also waits a few seconds for task alerts still being sent, so the last task's completion alert is not lost.
- Before an editable request (Auto, Review, Parallel and similar development work) is sent, the web screen asks for confirmation when the original repository has uncommitted changes: **The original repository has N uncommitted changes. AI works from the last commit, and you will need to clean up before applying.** Choose **Continue** or **Cancel**. Chat, Discuss and read-only requests do not ask. **Don't ask again in this session** skips the prompt for the rest of that browser tab session. On the host computer the dialog lists up to five changed paths and how many more there are.
- Task details show one line when a task started while the original repository had uncommitted changes, with the count only: **Started with N uncommitted changes in the original repository.**
- `node bridge.mjs ask` prints the same warning on stderr for those editable requests and still sends the task. `--quiet-dirty` turns only that warning off.
- Local `/state` reports a summary of uncommitted changes in the current project's original repository: the file count and up to five paths. The summary is cached for five seconds so Git is not queried on every refresh. Remote `/state` includes the count only, without file paths.
- When a task fails, stops, runs out of time or reaches its budget or a usage limit, the answer and task details now show the **Reason** and **What you can do**. Only actions the server would accept at that moment appear: **Retry**, **Continue**, **Continue with new budget**, **Try another AI** and **Test connection**. They use the existing features, and devices that can only view see just the reason.
- An unexpected error while a task runs is now saved with the task as a short reason instead of appearing only in the server console. Stack traces, file paths, addresses and secrets are left out, and unfamiliar system errors become a general message that points to the server log.
- Slack and other webhook alerts for a stopped task add the reason when it says more than the status, such as `Reason: Codex usage limit reached`.
- `node bridge.mjs status` shows why a task stopped and what to do next: a `wait` command for a running task, a sample command to retry when the terminal can send the same request, and a list of actions to use on the web for the rest.
- When an AI is skipped because of an expired sign-in, exhausted quota, pause, recent permission denial, being turned off in Settings or a routing policy exclusion, one line per AI now shows the reason and next step below the chat answer, in task details and in `node bridge.mjs status` (and under `excluded` in `--json`). When multiple reasons apply to the same AI, only the most decisive one is shown; tasks that choose a specific AI directly do not record exclusions. The existing quota reserve notice, `held` compatibility and **Rerun ignoring reserve** button remain unchanged.
- A banner now shows what became of the requests sent from this device: **Received**, **Awaiting approval**, **Waiting**, **Running**, **Done**, **Failed**, **Cancelled**, **Not received** or **Unable to check**. It is checked when the page loads, after you sign in again and when the network returns, so a phone that lost the answer, opened a new tab or had to sign in again no longer has to guess.
- **Send again** appears on a request the server has not received. It asks the server once more, then sends the original with the same request ID, so a request that arrives twice still creates one task. Requests with attachments and requests whose end time has passed cannot be restored and have to be entered again.
- Each browser keeps its latest 10 requests. The original text and options stay in that browser only until the server confirms the request; after that a short summary, the time and the task ID remain. Access keys are never stored with them, and **Disconnect** clears the list.
- A remote device can check only its own requests. For any other request the answer is the same as for one that does not exist. Signing in on the same phone with another key keeps its earlier requests, using a cookie that identifies the browser and cannot be used to sign in.
- One automatic fix and a second review when a reviewer reports an unmet requirement.
- Separate design defaults, Google Stitch Canvas requests, and Claude HTML designs rendered locally without publishing.
- Mobile project creation and uploads, device access, approval and recovery, and private webhook destinations.
- English interface labels, setup diagnostics, contributor guide, CI checks and tagged release drafts.

### Changed

- Automatic checks now run before a cross-review, a re-review and the review of combined parallel work, and the reviewer is told whether `npm test` ran, whether it passed and a short summary. A result is reused while the change stays the same, so tests do not run twice for it. If an automatic repair fixes a failure the reviewer had seen, the reviewer judges the result again.
- When `npm test` passed on the server, a review item marked unmet only because the tests were not run or not confirmed becomes **Unconfirmed** and no longer blocks applying. The step log records why. Failing or missing tests, missing features and any other reason still block.
- `bridge.mjs ask` and `wait` now say that the task is still running on the server when their own `--timeout` runs out, and print the `wait` command with the task ID. They end with exit code 3. A failed task, a task that reached its scheduled end time and a connection error end with exit code 1.
- `bridge apply --accept-unmet` applies a result whose open review items you have checked yourself, like **Apply anyway** on the web.

- The `npm test` limit for automatic checks rises from 20 seconds to three minutes (at most ten), since real suites, this repository's included, take longer than 20 seconds.

- A dissatisfied reaction counts as rework with a signal of -0.5, and a satisfied one adds at most +0.5. Each task gets one reaction at most. Rating buttons, `bridge.mjs grade`, undo, apply, commit and test results take priority, so a complaint no longer counts against a result that was applied, committed or passed its project tests. The **Helpful** and **Needs work** buttons are optional and override the reaction when pressed.
- Multi-LLM Discuss now lets all four supported AIs take part in Standard and Thorough (it was three). Lean stays at two.
- Discuss participants can now read and search the project copy to back their claims with file:line references, instead of arguing from the request alone. Edits, installs, network use and running tests stay off.

- Quota reserves now scale with the time left before each reset, because quota left at a reset is lost. With a 30% reserve, a weekly limit 12 hours from its reset holds back about 2%, and one 6 days away about 26%. Five-hour, weekly and Grok plan limits are checked separately and every known one must pass. The full percentage still applies when the reset time is unknown or past. The fallback reserve follows the same rule, while a task's own **Minimum quota (%)** stays fixed.
- Dashboard quota cards show the reserve in effect now next to your setting (**Reserve 30% · now 2%**), and the notice for a task that cannot switch AIs because of reserves shows it too.
- Dashboard quota bars use each AI's color (Codex blue, Claude orange, Gemini purple, Grok charcoal) and turn red for any AI at 20% or less. Dark mode uses lighter tones of the same colors so the bars stay visible against the track.
- One-file requests are no longer split into lanes because of words that describe the data: "동시에" without a work verb, "먼저" describing order (such as "먼저 와야 하는 노드"), a bare "이후", or dotted keys such as `a.b.c` read as file names.
- Work copies on macOS and Linux now get a copy-on-write clone of the project's ignored `node_modules`, so tests that need installed packages can run there without touching the original or using extra disk space. File systems without clone support (and Windows) skip it as before.
- A Claude step is no longer marked failed when the only refused action was a request to run a command outside the sandbox; Claude is told to report sandbox limits instead of working around them.
- Automatic repairs now match the assignee to the failure type. When validation fails with syntax errors only (and project tests did not fail), the original AI tries the first fix without a handoff and switches to another AI only if validation fails again. Failing tests switch to another eligible AI on the first repair. After a cross-review, the original AI still fixes the unmet findings once, and a second round goes to another AI. When a repair is handed off, Anthias passes a summary (up to 1,200 characters) with the tail of the failing test output or verification summary, unmet review reasons and the tail of the previous AI's last report.
- Quota reservation now also applies to plan-balance-only limits such as Grok's (`planRemaining`), using weekly usage samples (defaulting to 1 per task until three samples exist), and counts each queued job as half a running job (0.5) across five-hour, weekly and plan limits.
- Follow-up requests are now classified into defect reports, additions or style changes, and unclear prompts. Automatic routing counts the earlier task as rework only when a follow-up points out a defect or error; short or vague follow-ups (such as "continue" or "try again") and feature or style additions no longer count against the previous AI.
- Automatic routing excludes cached input reads when comparing token use and preserves the output count even if cache reads exceed the input count. Among similarly skilled AIs, each AI's target share of recent development and fix steps is proportional to its remaining quota. Exceeding that share can cost up to 0.15 points. Meeting the target exactly carries no penalty, even when the displayed share rounds up. A change in rank can show **Recently busy · spreading work**.
- Routing uses development history to favor simpler tasks and competitive review assignments for AIs with weaker development results. They remain eligible for development. When a role adjustment changes an AI's rank, its assignment reason shows **Weak development record · simple work and reviews** or **Used for review**.
- Anthias chooses the AI that plans how to split a task using the task's own category and development record. Previously, every plan used the architecture category.
- Claude can now run commands such as tests while editing, inside the macOS sandbox: it writes only to the work copy, cannot reach the network and may open local ports. Read-only Claude steps still have no command access.
- **Thorough** keeps the top model tier but now matches reasoning effort to difficulty (easy work runs at low effort) and no longer reviews easy work; risky work is always reviewed. Five-hour quota that is about to reset counts as expiring only as far as the weekly quota has room for it.
- Automatic assignment now matches the first model tier and reasoning effort to task difficulty. Lean lowers both by one step, Standard uses the estimated difficulty, and Thorough starts at the highest tier with high effort. Explicit model and effort choices take priority. Failed attempts can still raise automatic settings.
- Standard adds a second AI review for hard development tasks that name at least two distinct files, excluding tests. Risky tasks still get reviewed at every depth. The preview, dashboard and task details show the difficulty used for assignment.

- Balanced routing now favors quota that is about to expire. Among AIs of similar skill, the one with plenty left shortly before a five-hour or weekly reset goes first. What counts as similar is wider for simple tasks and Economy, and narrower for risky or complex tasks and Quality. Grok’s plan limit now counts as a weekly window. Quota reserves, pauses, exhausted limits and running load still take precedence. When this changes the order, the request preview, dashboard and task details show **Resets soon · quota to spare**.

- Automatic repairs can switch AIs once per task. The first repair after failed validation goes to the highest-ranked eligible alternative. After an unmet review, the developer handles the first fix and an alternative can take the second in Thorough. Task details show why the assignment changed. An automatically assigned correction that continues an earlier result avoids that result's last developer or fixer when another AI is available.

- English chat translates AI roles and work-in-progress messages. The approval inbox explains where approved tasks run.
- Compare changes lists each file and its added and deleted lines above the diff. Before Apply, it shows the original branch, file count and whether Apply creates a commit.
- Quota cards distinguish unsupported checks from failed lookups. Claude still shows the last successful balance and its timestamp after a failed check.
- Replaced the design scorecard with pass/block criteria for pre-merge UI reviews and added regression tests for setups with one, two or four AIs.
- Claude quota is checked at server startup, at the end of tasks that use Claude, after a reported token threshold during a task, on CLI limit errors, after known resets and every 30 minutes otherwise. Checks are at least two minutes apart and failures retry after 5, 10 and then 30 minutes. The dashboard keeps the last successful balance and its timestamp. Task details show estimated Claude quota use only when a fresh reading is taken right after completion.
- The conversation list shows what each conversation is doing, and **Needs attention** gathers approvals, open findings and results waiting to be applied.
- You can send from any conversation while others run. Queued requests explain the wait and can be cancelled, and drafts and attachments stay with their conversation.
- Settings start with AI tools, phone and screen; detailed routing, cross-review, default effort and fallback options moved under **Settings → Advanced** and switch the Work depth indicator to **Custom** when changed away from a preset.
- Applying a change with unmet review items now needs an explicit confirmation in the browser, and every refusal explains why.
- A single AI call can run for up to 30 minutes instead of 10.
- Review findings are recognized in more formats, survive a resumed task and can no longer be cut off by a long review. A review without a readable verdict counts as unconfirmed.
- Risk detection covers sign-in, password and permission changes, including instructions added while a task runs.
- Changes with code files that have no syntax check, or more than 100 files, show as unverified unless project tests ran.
- A failed commit during publishing restores the original folder.
- **The local port now requires a key.** Run `node bridge.mjs open` once for each browser on the host computer.
- Risky requests are reviewed by default. Pushes are blocked while an item is unmet or an independent review is missing.
- Changes with no syntax checks or tests are shown as unverified and need confirmation before pushing.
- Task details show the outcome first, then evidence, then technical data.
- Completed tasks with unmet review items or unverified checks now display as needing fixes or unverified across chats, recent status, task details and notifications; details also explain approval actions, show why approval is disabled while another task runs, and summarize up to three unconfirmed items.
- Dashboard quota cards show when limits were last checked and explain paused providers with retry times.
- Mobile workspace controls have larger touch targets. Workspace links, quota status chips and task warnings have clearer contrast in both themes.
- Routing ignores sign-in, permission, command option and network failures, and learns from applied or undone changes and test results.
- Reviewers receive the whole change, including new files, up to a size limit.
- Notes synced from other terminals no longer count as AI usage.

### Fixed

- An AI paused after a sign-in failure is available again as soon as its sign-in is confirmed, instead of staying out of routing for up to 30 minutes. Passing **Test connection** lifts the pause, and so does an automatic status check that confirms the sign-in. A failed test keeps the pause, and a usage-limit pause always stays until its own end time.
- When the pause is lifted, it disappears from the dashboard and from the skipped-AI notice of tasks that showed it, and the log of the step that failed to sign in records it. **Test connection** is now offered while an AI is paused for sign-in, even if the AI otherwise looks ready.
- Automatic routing now takes correction requests into account. When you continue from a result and ask for a correction, in Korean or English, the earlier task counts as rework for its last development AI and model, unless stronger evidence such as applying it or passing project tests says otherwise. Adding a feature or resolving a source conflict does not count against it.
- Split tasks no longer stop just because two lanes edited the same file. Edits in different places are merged. Only a real conflict puts the merge on hold, and the combined folder then stays as it was.
- A split task whose merge is on hold no longer looks empty. The task note names the conflicting files and lanes, and task details, `bridge.mjs status` and `bridge.mjs diff` list each lane's changed files and folder. `diff <task ID> --lane N` prints one lane's patch.
- Verification no longer passes a broken `.js` file that uses `import` or `export` in a project without `"type": "module"`. Node 24 accepted such files in its syntax check.
- Small automatic requests that change one file and its tests are no longer split into a plan and several steps. Words such as "capacity" no longer count as a deployment keyword.

### Security

- Anthias refuses to stage or merge a task copy whose Git config defines a merge driver, because a driver can run commands.
- Project tests on macOS cannot reach the local key or the control port.
