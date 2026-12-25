<div align="center">
  <img src="public/icon.svg" width="72" alt="">
  <h1>Anthias</h1>
  <p><strong>An open-source workspace that splits coding work across AI tools<br>and lets you check the result before it touches your code</strong></p>
  <p>Use Codex, Claude Code, Gemini and Grok from one screen on your own computer.</p>
  <p>
    <img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-4C8BF5">
    <img alt="Runtime: Node.js 24+" src="https://img.shields.io/badge/Node.js-24%2B-36864A?logo=nodedotjs&amp;logoColor=white">
    <img alt="CLI: Codex, Claude Code, Gemini, Grok" src="https://img.shields.io/badge/CLI-Codex%20%C2%B7%20Claude%20Code%20%C2%B7%20Gemini%20%C2%B7%20Grok-6655CD">
  </p>
  <p><a href="README.md">한국어</a> · <strong>English</strong></p>
</div>

![Chat screen. Conversations that are running, queued or ready to apply are on the left, with a result and a message box to continue from it](docs/chat-en.png)

## The problem it solves

With two or more AI coding tools, you end up moving between terminals and explaining the same task again. Work stops when one tool runs out of quota. And when an AI says it is done, you still have to find out whether that is true.

Anthias connects the tools you are already signed in to and handles those steps.

1. **Ask** — Describe the task in a chat, from your computer or phone.
2. **Assign** — Anthias picks an AI based on the type of work, past results and remaining quota. You can also choose one yourself, and give work to several conversations at once.
3. **Work** — The AI edits a copy, not your original files. If its quota runs out, another AI continues.
4. **Check** — Syntax checks and tests run, and a second AI can review the change.
5. **Apply** — You read the change and apply it. Committing and pushing stay your decision. To refine it, keep asking from that result.

| | Separate terminals | Anthias |
| --- | --- | --- |
| Choosing an AI | You decide every time | Assigned by task type, results and quota |
| Out of quota | Explain it again elsewhere | The request and changes are handed over |
| Checking results | Compare the AI's claims with the diff | See checks and another AI's verdicts together |
| Your files | Edited directly | Only changes you apply |
| Several jobs | Track each terminal yourself | Run conversations side by side and see what needs you |
| Away from your desk | Not possible | Ask, approve and check from your phone |

There is no Anthias account or hosted service. It uses each tool's own sign-in and subscription, and keeps task records on your computer. Requests and code are sent to the AI provider you use.

## Features

**Assign work**
- **Automatic routing and fallback** — Among similarly skilled AIs, target shares follow remaining quota. Token comparisons exclude cache reads. AIs with weaker development records get more consideration for simple work and for reviews when their review scores are competitive. Anthias picks a planner using the task's own category and switches AIs when quota runs out. On a new install or with few records, the pick rests on a default fit, not on measured skill, and the assignment reason says **Not yet trained (N records)**. It reads how a result went from your next request or chat message, so the rating buttons are optional and override that reaction when pressed. [Routing with few records](docs/guide-en.md#routing-with-few-records) · [How routing works](docs/guide-en.md#commute-preset-and-model-selection)
- **Automatic routing and fallback** — Among similarly skilled AIs, target shares follow remaining quota. Token comparisons exclude cache reads. AIs with weaker development records get more consideration for simple work and for reviews when their review scores are competitive. Anthias picks a planner using the task's own category and switches AIs when quota runs out. It reads how a result went from your next request or chat message, so the rating buttons are optional and override that reaction when pressed. If it misreads a reaction, you can [correct it in task details](docs/guide-en.md#check-and-correct-a-reaction). [How routing works](docs/guide-en.md#commute-preset-and-model-selection)
- **Use one AI at a time, in order** — Use this when you would rather spend one AI's quota first and then move to the next instead of spreading work across AIs. Under **Settings → Advanced → Routing & review details**, arrange the AI order with the up and down buttons, select the **Use one AI at a time, in order** preset, and click **Save routing**. This sets the strategy to **Custom** with weights 5, 4, 3 and 2 in that order. When your #1 AI runs out of quota or hits its quota reserve, Anthias moves to the next AI, and returns to #1 once its quota recovers. The assignment reason shows **Your order: #N**. [Use one AI at a time, in order](docs/guide-en.md#use-one-ai-at-a-time-in-order)
- **Several conversations at once** — Up to two tasks per project and three in total run together. The rest start in order.
- **Continue from the last result** — A follow-up starts from the earlier unapplied change, which stays intact. A remote device can continue only work requested from the same device or sign-in. [Who owns a remote task](docs/guide-en.md#who-owns-a-remote-task)
- **Files and photos** — Attach them with ＋, drag and drop or paste, for any AI.
- **Parallel development** — Splits larger tasks between AIs and combines the changes.
- **Multi-LLM Discuss** — Up to four AIs read the project's code, give opinions, challenge each other and settle on a conclusion. When two or more opinions come back, the discussion runs its rebuttal and consensus rounds as usual; if only one comes back because other AIs were missing, it ends as **Needs review** instead of **Done** and lists the missing AIs and their reasons.

**Trust results**
- **Work depth (Lean · Standard · Thorough)** — Standard matches the model and effort to difficulty and reviews risky tasks and hard tasks spanning multiple files. Lean lowers the model tier and effort by one step and reviews only risky tasks. Thorough starts with the top tier, keeps effort matched to difficulty, and reviews everything except easy work. Per-request mode, model and effort choices take priority.
- **Develop + review** — One AI builds, another judges each requirement. Unmet items get one automatic fix in Standard (risky-only in Lean) and up to two in Thorough, with the same reviewer checking each fix.
- **Blocked pushes** — Stops a push while a review item is unmet, or when risky work such as authentication or payments has no independent review.
- **Unverified changes** — Changes that could not be checked are never shown as passed.
- **Move to latest HEAD** — When your source has moved on, the result is ported and checked again. Conflicts can be given to an AI.

![Task details showing the request, Gemini's answer, Claude's review verdicts and check results](docs/detail-en.png)

**Keep going**
- **Quota and usage** — See remaining quota, reset times, tokens and estimated costs. Automatic routing also uses Claude’s five-hour and weekly balances. Quota reserves shrink as a reset approaches, so quota about to expire still gets used, and the dashboard shows the reserve in effect now. When an AI is skipped due to its quota reserve, expired sign-in, exhausted quota, pause, recent permission denial, being turned off or a routing policy exclusion, the reason and next step appear below the answer, in task details and in `bridge.mjs status`. For AIs skipped because of a reserve, you can rerun just that task without the reserve. [How reserves and skipped-AI notices work](docs/guide-en.md#quota-reserves)
- **Pause until reset after a usage limit** — When an AI hits a usage limit during a run, Anthias re-measures its usage right away and pauses it until the reset time of any window at 0% (five-hour, weekly or plan; capped at 5 hours for five-hour limits and 7 days for weekly and plan limits, using the latest reset when multiple windows are at 0%). If the check fails, is unsupported, has no future reset time or still shows remaining quota, the 15-minute pause stays as before. At the reset time, Anthias checks again every five minutes instead of assuming the AI is ready and lifts the pause once a fresh reading rises above 0%. The dashboard, task details and `bridge.mjs status` show the cause window and end time or recheck state (such as **Weekly limit · until Dec 27, 07:01** or **5-hour limit · recheck needed**). Sign-in pauses (30 minutes) are unchanged. [Usage-limit pauses](docs/guide-en.md#when-an-ai-is-paused-after-a-usage-limit)
- **Schedule work for the quota reset** — When a request cannot start because quota is used up, Anthias names the blocked AI, the limit and when it can be used again. Send the request to another AI or schedule it after the reset. Anthias checks at the reset time and then every five minutes until an AI can be used, and you can cancel while it waits. The **When quota runs out** setting chooses between asking each time, scheduling automatically and not scheduling; from a terminal, `ask --reserve-on-limit` schedules just that request. [When quota runs out](docs/guide-en.md#when-quota-runs-out)
- **Quota alerts** — Opt in to separate webhook alerts for each AI when 10% or less remains and when it reaches a limit.
- **Alerts that say which work they are about** — Add project and session names to Slack and other webhook alerts. This is off by default because the names go to an outside service, and an alias can stand in for the folder name. [Names in alerts](docs/guide-en.md#project-and-session-names-in-alerts)
- **Why a task stopped, and what to do next** — When a task fails or stops, the answer and task details show the reason, with buttons only for what you can do right now, such as retry or continue. [When a task stops](docs/guide-en.md#when-a-task-stops)
- **Session memory** — Passes a short summary of goals and decisions to the next task and the next AI.
- **Phone access** — Send tasks, approve them and get notified without installing an app. Your phone and computer can view different projects. After you open a new tab or sign in again, a banner shows whether the requests sent from this device were received, and one that was not can be sent again without creating a duplicate. [Whether a request was received](docs/guide-en.md#whether-a-request-was-received)
- **Terminal bridge** — Hand work to the current folder's project from another AI coding tool, and pick up a task after a disconnect. If the wait times out, the task keeps running on the server and the terminal shows the command to keep waiting. `ask --repair` turns on project tests with automatic fixes, and `ask --recover` lets a task resume after a server restart. Both are off by default. Tests that run out of time are reported, not fixed automatically. If the original repository has uncommitted changes, `ask` warns and still sends the request; `--quiet-dirty` turns that warning off. [Automatic checks and restart recovery](docs/guide-en.md#automatic-checks-and-restart-recovery-from-a-terminal) · [Uncommitted-change warning](docs/guide-en.md#uncommitted-changes-in-the-original-repository)
- **Safe restart** — `node bridge.mjs restart [--wait minutes] [--now] [--cancel]` restarts the server once the tasks in progress finish. It waits 30 minutes by default (1 to 120); after that, tasks still running are stopped and the server restarts anyway. It does not wait for tasks scheduled to start after that time. Tasks you send in the meantime are queued and start after the restart. Restarting right away from a remote owner device needs the confirmation password. The server relies on launchd to start it again, so [register automatic start](docs/guide-en.md#restart-the-server-safely) first.

![Dashboard showing remaining quota and reset times for Codex, Grok and Gemini](docs/dashboard-en.png)

## Get started

**You need** [Node.js 24 or newer](https://nodejs.org/en/download), [Git](https://git-scm.com/downloads) and at least one AI coding tool you are signed in to.

### New to this

Try it with a practice project first. The [Windows](docs/guide-en.md#windows) and [Mac](docs/guide-en.md#mac) guides cover every step.

1. Select **Code → Download ZIP** at the top of this repository and extract it.
2. Double-click `Start-Windows.cmd` on Windows or `Start-Mac.command` on a Mac.
3. Select **English**, then **Choose a project → Anthias-Practice → Preview first task → Run first task**.

### Comfortable with a terminal

```sh
git clone https://github.com/MrJoon/Anthias.git
cd Anthias
npm ci --omit=dev
npm start
```

In a second terminal in the same folder, connect your browser.

```sh
node bridge.mjs open
```

After that, the same browser opens [127.0.0.1:4317](http://127.0.0.1:4317) directly. Check your tools under **Settings → Agent connections and routing**, then add a Git repository with **Projects → Add existing folder**. It needs at least one commit.

### A first request

> Find how to run and test this project, then add a "Quick start" section to README.md. Do not change other files.

Open **Details** under the answer to see the steps and checks. Read the change under **Compare changes**, then choose **Apply** or **Apply and commit**. Ask for further edits in the same conversation.

## Before you rely on it

- **Only committed code is included.** Each copy starts from your latest commit. Commit work in progress first if the task needs it. If the original repository has uncommitted changes, an editable task asks you to confirm before it is sent, and task details note that it started in that state. Chat, Discuss and read-only requests do not ask. [Uncommitted changes](docs/guide-en.md#uncommitted-changes-in-the-original-repository)
- **A copy is not a sandbox.** AI tools run with your account's permissions. Only Claude's commands run inside the macOS sandbox, so they cannot write outside the work copy or reach the network. Use repositories and requests you trust.
- **Passing checks does not prove the change is right.** The default checks cover JS and JSON syntax and patch format. Project tests are optional.
- **Never expose port 4317.** Remote access uses the authenticated port 4318. See [Security](SECURITY.md).

**Not confirmed yet**
- The per-AI dashboard quota bar colors and the red bar at 20% or less were checked only through CSS rules and contrast math (at least 3:1 against the dark-mode track). They have not been viewed in real Safari or Firefox. In light mode, Claude orange (#ea710c) is about 2.5:1 against the track, though the percentage is shown next to it.
- Mock tests confirmed that routing excludes cache reads, target shares and tiers can change rankings, and planner selection uses the original task category. We have yet to verify whether quota-based targets reduce the concentration of work on one AI in everyday use or whether the development tier thresholds are appropriate (at least 8 observations, quality gaps of 0.1 and 0.2, and a rework rate of 0.3).
- Unit tests and mock CLIs covered difficulty-based assignment and automatic review. Twelve new tasks not used to design the keywords (2026-12-23, Standard, one run) all passed the hidden checks, but only 5 difficulty labels matched the intent: two easy tasks containing keywords were labeled hard, two of four hard tasks without keywords were labeled normal, and all four easy tasks were labeled normal. The wrong labels did not affect accuracy this time. In the same run, three one-file tasks were split into lanes because of words describing the data ("동시에", "먼저", "이후", `a.b.c`) and used 740k of the 1.37M tokens; that misjudgment is fixed. First assignments went to Claude 8 times, Grok twice, and Codex and Gemini once each. The sample is too small to generalize.
- A full run on a physical Windows PC, and push or passkeys on a physical iPhone
- Whether automatic routing saves quota compared with using one tool. You can [measure it yourself](docs/guide-en.md#measuring-subscription-quota-savings).
- Real savings by Work depth. In a pilot on 2026-12-22 (8 small tasks, Lean and Standard twice each), both passed all 16 runs. Lean used 11% more tokens and cost 17% less in API-equivalent terms; the difference came from which AI was assigned rather than the depth. After the small-task split fix the same day, Standard and Thorough ran once each: both passed all 8. Thorough used 37% more tokens, about 2.2 times the API-equivalent cost and 68% more time, and its reviews found nothing to fix. Standard used 17% fewer tokens per task after the fix (about 60% fewer on the cache task). A follow-up with six tasks hiding commonly missed cases, run twice each, passed the hidden checks 10/12 in Standard and 12/12 in Thorough. Both Standard failures were built by Grok, which Thorough picked less often under quality-first routing. A second AI's review found and fixed a real problem only in the two-file money task. Thorough used 25% more tokens, 2.2 times the time and about 5 times the API-equivalent cost (Standard is undercounted because Grok cost is not recorded). The sample is too small to generalize.
- Claude quota reading was confirmed with a live Claude Code sign-in. Limit alerts on a real webhook channel have been tested with simulated responses only.
- UI regression tests use synthetic data. Browser and physical device checks are still pending across Korean and English, phone and desktop layouts, and light and dark themes.
- Automatic repair handoffs and follow-up correction routing were checked with mock CLIs. Retries with live models and their effect on token use remain unverified.
- Receiving Korean or English webhook alerts on a live channel, and push language on a physical device, remain unverified. Following the language of recent requests when none is saved has not been confirmed on a live channel or device either. Language selection and message text are covered by mock tests only.
- Merging overlapping lane edits was checked with tests and with the lane folders of a task that had really stopped: edits to different parts of one file merge, and only edits to the same lines are reported as conflicts. A merge during a live AI task and the on-hold view in the browser remain unconfirmed.
- Reading satisfaction or dissatisfaction from your next request or chat message was verified only by mock tests. How accurate the AI's verdicts are in real conversations, and how accurate the defect wording rules used without a verdict are, remain unconfirmed. So do whether the six-hour window and the ±0.5 weights are right, and whether routing gives better results with reactions and outside grades.
- Saving a corrected reaction, its priority in routing and the permissions of each remote device were checked only with synthetic history and a test server using mock AI CLIs. Still unconfirmed on a physical phone: how the reaction lines look in task details, and correcting one by tapping **Satisfied**, **Dissatisfied** or **Unrelated**. A real browser on desktop or mobile, in light or dark mode, in Korean or English, is also unconfirmed.
- Claude's sandboxed commands were checked on this Mac: writes inside the work copy and local ports are allowed; writes to the home folder and network access are blocked. Work copies on macOS get a copy-on-write clone of the installed packages, and this repository's tests all pass inside the sandbox (2026-12-23: 506 passed, 1 skipped). Linux reflink copies and Windows are unverified.
- Quota reserves that shrink as a reset approaches, and the current values shown on the dashboard and in hold notices, were verified only by mock tests with made-up balances and reset times. They have not been confirmed against a real account's limits and reset times, nor has any reduction in expired quota.
- The notice for AIs skipped because of a reserve, **Rerun ignoring reserve** and `ask --ignore-reserve` were checked only by tests with mock CLIs, synthetic data and a simulated DOM. The notice and button have not been seen or tapped on the remote screen of a physical phone, nor viewed in a real browser on desktop or mobile, in light or dark mode. Rerunning while a real AI account is held back by its reserve is also unconfirmed.
- Recording and displaying AIs skipped for expired sign-in, exhausted quota, pauses, recent permission denials, being turned off or routing policy exclusions were checked only by mock tests using mock CLIs, a fake server, synthetic data and a simulated DOM (all seven reasons, keeping one most decisive reason per AI, omitting exclusions when an AI is chosen directly, legacy `held` compatibility, chat/detail/`bridge.mjs status` output, and Korean and English text). Still unconfirmed: live AI accounts hitting expired sign-in, exhausted quota, rate-limit pauses or permission denials; real browsers on desktop or mobile in light or dark mode and Korean or English; the remote screen of a physical phone; and `bridge.mjs status` against a live server.
- `ask --repair` and `ask --recover` were checked only by mock tests with a fake server, covering how the options are read, what is sent, use with `--continue` and the remote warning. Still unconfirmed: `--repair` fixing and rechecking a failure in a live AI task, a `--recover` task waiting and resuming after a real server restart, and the warning on a real remote connection. The test limit was 20 seconds while this repository's full suite takes about 30 seconds, so it was raised to three minutes (at most ten). A live task with `--repair` on this repository has not been run yet.
- Scheduled restarts were checked only by mock tests. A test server with mock CLIs covered waiting for tasks, the deadline (with a shortened timer), cancelling, permissions, starting queued tasks after the restart and `bridge.mjs restart`. The banner was checked in a simulated DOM and the alert text with a fake webhook. In these tests, the test code started the stopped server again. Still unconfirmed: launchd actually starting the server again, a scheduled restart while live AI tasks run, the remote banner and cancel button on a physical phone, the banner in a real browser on desktop or mobile in light or dark mode, and a scheduled restart alert arriving in a real Slack channel.
- Routing that uses soon-to-reset quota first passes tests with synthetic data. Whether it reduces expired quota in practice, and whether the similar-skill range is right, remain unconfirmed. Replaying 123 real requests against the quota on 2026-12-23 and assumed situations: with current quota the bonus changed no first pick. Assuming one AI resets in 30 minutes with 80% left changed the first pick in 59 requests for Codex, 17 for Gemini and 5 to 6 for Claude and Grok; for Codex, 29 of them went to an AI with a 0.08 lower skill score (Claude 0.55 → Codex 0.47). This is within the designed range, but whether that gap affects results is unconfirmed.
- The uncommitted-change confirmation, **Don't ask again in this session**, the start-state line in task details, the `ask` warning and `--quiet-dirty`, and the remote count-only display have not been checked in a real browser on desktop or mobile, in light or dark mode, in Korean or English, on a physical phone's remote UI, or over a live remote terminal connection.
- The reason a task stopped and **What you can do** were checked only by mock tests. A test server with mock CLIs covered saving the reason, removing sensitive details and the actions allowed for each kind of access. A simulated DOM covered the buttons and English text, and a fake webhook covered the alert text. Still unconfirmed: a real browser on desktop or mobile in light or dark mode, the remote screen of a physical phone, a reason arriving in a real Slack channel, and tasks stopped by a real AI account's usage limit or expired sign-in.
- **Show project and session names in Slack** and the project alias have not been checked in a real Slack workspace or any other live webhook channel. Still unconfirmed: how Korean and English alerts with names or an alias look on arrival, how long names or names with special characters are displayed, whether the project and session stay readable without being cut off in Slack notifications on a physical phone, and the settings in a real browser on desktop or mobile in light or dark mode. The alert text was checked only with a fake sender.
- The timeout message and exit code 3 of `ask` and `wait`, and the reason and next command in `status`, were checked only against fake server responses, not by connecting to a live server.
- Passing automatic check results to the reviewer was checked only with mock CLIs. Whether live AIs follow the instruction, and how accurately items that only say "tests not confirmed" are picked out of real review wording, remain unconfirmed. Wording outside the known phrases stays **Unmet**.
- Lifting a sign-in pause as soon as you sign in again was checked only with mock CLIs and a test server. Still unconfirmed: a real AI account whose sign-in expired being released by **Test connection** or the automatic status check after signing in again, a real account keeping only its usage-limit pause, and the notices disappearing in a real browser on desktop or mobile or on the remote screen of a physical phone.
- The change from **Exhausted** to **Check required** once a reset has passed was checked only by mock tests with made-up times and balances and mock AI CLIs. Still unconfirmed: a real account that uses up its quota and passes the reset while usage checks keep failing, and recovering it with **Test connection**. **Reset time passed · usage needs rechecking** has no automated test yet and has not been seen in a real browser or on a physical device. A Claude usage check sent just before the reset that answers 0% just after it was also checked only with a mock clock.
- The request status banner and **Send again** were checked only by mock tests. A page in a simulated DOM was connected to the real server code without opening a port, with mock AI CLIs, covering a new tab, signing in again, changing keys, moving from awaiting approval to running and done, a resend whose answer was lost, and keeping other devices out. Still unconfirmed on a physical phone: opening a new tab, signing in again, and switching between Wi-Fi and mobile data. Also unconfirmed: whether the cookie that identifies the browser is kept over a real HTTPS tunnel, an app added to the home screen, and a real browser on desktop or mobile, in light or dark mode, in Korean or English.
- The match between the request preview and server routing, the split forecast, and the **Expected → Actual** line in task details were checked only by mock tests. Rankings with development tiers, time-scaled reserves and ignored reserves were compared using synthetic history and quota. A simulated DOM covered the display and English text, and a test server with mock AI CLIs covered saving the expected AI and recording a switch after a usage limit. The ranking comparison used a function that reproduces the server's routing from the same modules rather than calling it directly. Still unconfirmed: how often the preview is right with a real AI account's quota, a real browser on desktop or mobile, in light or dark mode, in Korean or English, and the remote screen of a physical phone.
- Telling remote requesters apart and leaving test logs out of remote screens were checked only by mock tests. A test server with mock AI CLIs covered refusing to continue work between devices with the same or no name, temporary keys and webhook sign-ins, keeping the owner after a server restart, older tasks without an owner ID, and remote responses containing no logs. A simulated DOM covered task details without logs and the English text. Still unconfirmed: two physical phones, a real Slack sign-in, a real HTTPS tunnel, and remote task details in a real browser.
- The confirmation password for an immediate remote restart, waiting for the usage reading before a restart, and tasks scheduled after the deadline were checked only with a test server, mock AI CLIs and a simulated DOM. Still unconfirmed: the password prompt on a physical phone, stopping only after a real AI account's usage has been read, and a scheduled task starting at its set time after launchd starts the server again.
- Not repairing a test timeout, keeping missing or unprovided tests **Unmet**, not recording a failed AI call as dissatisfaction, and the uncommitted-change confirmation for **Rerun ignoring reserve** were checked only with synthetic data, mock AI CLIs and a simulated DOM. Still unconfirmed: review wording from live AIs, sign-in and quota errors on real accounts, a real project with a long test suite, and a real browser.
- **Not yet trained (N records)** in assignment reasons, each AI's learning records and development tier on the dashboard, and the **Getting started** guide were checked only by mock tests. Synthetic history covered when the note appears and its English text. A simulated DOM covered the dashboard line and the guide staying closed once dismissed. Responses from a test server covered the guide appearing for an owner device but not for other remote devices, and narrow screens were checked only through CSS rules. Still unconfirmed: how they look in a real browser on desktop or mobile, in light or dark mode, in Korean or English; and showing, closing and remembering the guide on a physical phone (owner device). Whether five records is the right threshold has not been checked against real use either.
- Ending a single-opinion Multi-LLM Discuss as **Needs review** with the missing AIs and reasons was checked only with mock CLI tests. Still unconfirmed: how the notice looks when live AI accounts drop out of a discussion (for a quota reserve, reached limit, expired sign-in, timeout or failure), and how it appears in a real browser (desktop or mobile, light or dark mode, Korean or English) or on physical devices such as a phone.
- The **Use one AI at a time, in order** preset and the **Your order: #N** assignment reason were checked only by mock tests. Synthetic data covered the preset's strategy (`custom`) and weights (`5, 4, 3, 2`), moving to the next AI when #1 is exhausted or held by its reserve, returning to #1 after recovery, and the reason text. A simulated DOM with fake server responses covered the order buttons, saving and the English text. Still unconfirmed: switching to the next AI and returning to #1 as real AI accounts' limits run out and reset, how the preset and reason appear in a real browser on desktop or mobile in light or dark mode and Korean or English, and using the up and down order buttons and saving on a physical phone.
- The quota notice, **Send to another AI**, **Schedule after reset**, the **When quota runs out** setting and `ask --reserve-on-limit` were checked only by mock tests. A test server with mock AI CLIs reporting made-up balances and a shortened check interval covered refusing, scheduling, repeated checks, starting and cancelling, and a simulated DOM covered the screens and their English text. Still unconfirmed: a real account using up its 5-hour or weekly limit and a scheduled task starting after the reset, how soon real AIs report the new balance after a reset, and whether five minutes is the right interval. How the notice, buttons and waiting reason look in a real browser and on a physical phone is also unconfirmed.
- Re-measuring usage right after a usage-limit failure, pausing until the reset of exhausted five-hour, weekly or plan windows, rechecking every five minutes and lifting the pause on recovery, along with the cause-window notices on the dashboard, in task details and in `bridge.mjs status`, were checked only by mock tests. Unit tests, a test server with mock AI CLIs and virtual clocks/timers, and a simulated DOM covered weekly 0%, 5-hour 0%, plan 0%, failed or unsupported checks, per-window caps, lifting after reset recovery, unchanged sign-in pauses, and Korean and English wording. Still unconfirmed: a live AI account hitting a real weekly or 5-hour limit, staying paused until reset and resuming after recovery; real browsers (desktop or mobile, light or dark mode, Korean or English) and physical devices; and `bridge.mjs status` against a live server.
- Some messages in the English interface are still in Korean.

## Documentation

| Document | Contents |
| --- | --- |
| [English guide](docs/guide-en.md) | Setup, everyday use, phone access and troubleshooting |
| [Contributing](CONTRIBUTING.md) · [Add an AI tool](providers/README.md) | Development setup, tests and releases |
| [UI regression criteria](docs/design-review.en.md) | When to pass or block a PR for each core task and how to record unverified environments |
| [Changelog](CHANGELOG.md) · [Security](SECURITY.md) | Recent changes and reporting vulnerabilities |

## License

[Apache-2.0](LICENSE)
