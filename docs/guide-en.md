# Anthias for Windows and Mac

[한국어](start-ko.md) · [English README](../README.en.md)

Start with a practice document. You need one computer and an account for one supported AI tool. You can try the app without creating a GitHub account or opening your own project.

[Windows](#windows) · [Mac](#mac) · [Troubleshooting](#troubleshooting)

## Download the installer

Get the file for your computer from the [latest release](https://github.com/MrJoon/Anthias/releases/latest). The desktop app includes Node.js and npm.

1. **Mac** — Open the `arm64` DMG for Apple Silicon or `x64` for Intel. Drag Anthias into Applications. If you downloaded a ZIP, extract it first. If macOS blocks the unsigned app, right-click it and choose **Open**, or select **System Settings → Privacy & Security → Open Anyway**.
2. **Windows** — Run the `win` EXE to install or the `portable` EXE to launch directly. If SmartScreen warns about the unsigned app, choose **More info → Run anyway**.
3. In **설치와 로그인** (Setup and sign-in), set up Git and at least one AI tool. **설치** installs Codex or Claude Code. **설치 안내** opens the official instructions for Gemini CLI (`agy`) and Grok CLI. **로그인** runs the sign-in command in a new terminal. Finish signing in, then select **다시 확인 → 시작하기** (Check again → Start).

Closing the window leaves Anthias in the menu bar or system tray. **종료** (Quit) stops the server and tunnel the app started. Restarting the app-managed server keeps the remote address. Restarting the app or computer gives you a new address. A fixed address requires a Cloudflare account.

The tray menu lets you reopen the window, repeat setup, start or stop remote access, copy the address, schedule a restart and launch at login. Setup uses the existing server on port 4317 if it finds one. Otherwise it starts a server in Anthias-Practice. To install a CLI, Codex and Claude Code use npm under `~/.anthias/tools`. A connection test can use tokens.

Updates are checked at launch and every six hours. Toggle **업데이트 확인** in the tray. The Windows installer downloads updates and installs them on quit. Mac and portable builds show a download link.

## Run from a source ZIP

## Windows

1. Install [Node.js 24 or newer](https://nodejs.org/en/download). Select **LTS → Windows Installer (.msi)**. This runs Anthias on your PC.
2. Install [Git for Windows](https://git-scm.com/download/win) with the default options. Git keeps track of file versions.
3. Open **Start**, search for **Command Prompt**, and open a new window. [Connect your AI tool](#connect-an-ai-tool).

## Mac

1. Install [Node.js 24 or newer](https://nodejs.org/en/download). Choose **LTS → macOS Installer (.pkg)**.
2. Press **Command + Space**, type **Terminal** and press Return. Run `git --version`. If an installation window appears, finish the installation and reopen Terminal.
3. [Connect your AI tool](#connect-an-ai-tool).

## Connect an AI tool

If you already signed in to a supported AI tool, skip to [Open Anthias](#open-anthias). Otherwise, paste the following commands **one line at a time**. Press Enter after each line and wait for the first command to finish.

```text
npm install -g @openai/codex
codex login
```

Finish signing in through your browser. Your account may have usage limits or charges. See the [official Codex guide](https://developers.openai.com/codex/cli/) for installation and sign-in help.

## Open Anthias

On the [Anthias repository page](https://github.com/MrJoon/Anthias), select **Code → Download ZIP**. Right-click the downloaded file and select **Extract All** on Windows. On a Mac, double-click the ZIP. Open the extracted folder.

| Computer | Double-click |
|---|---|
| Windows | **Start-Windows.cmd** |
| Mac | **Start-Mac.command** |

Keep the window open. Your browser opens already signed in. If it does not, double-click the same launcher again. A browser you have connected once can also open [the local address](http://127.0.0.1:4317) directly.

## Get your first reply

1. Select **English** in the welcome guide. At least one tool should say **Ready**. After signing in, click **Check again**.
2. Click **Choose a project**. Keep **Anthias-Practice** selected and leave the path blank. If a different project appears, check whether an older server is running before you continue.
3. Click **Preview first task** and read the question. **Run first task** sends your request and project information to the selected AI provider and uses tokens.
4. Click **View reply**. An explanation of the practice README means the app is working.

Try asking “Add a one-line greeting to the README.” Anthias uses a working copy. Review the changes before applying them to your original files.

## Find your way around

Select **EN** at the top of the screen to use English. Some messages from checks and reviews still appear in Korean.

| Label | What it does |
|---|---|
| New chat | Start a conversation. Enter sends a request. Shift+Enter adds a line. |
| Chat / Task | Chat with your selected AI or ask an agent to work on files. |
| Talk | Switch on **Talk** next to the message box and what you send, files included, becomes an open discussion between several AIs. You can also type `/토의 <topic>`, or `/검토` for an adversarial review. Works on any device that can request tasks, even without a default chat AI. [Details](#talk) |
| Details | See the outcome, final answer, review verdicts and checks first. Steps, logs and technical details are folded below. |
| Recent chats | Select a conversation. Use Ctrl+K or Command+K to search. |
| Projects → Create project | Create a project by name. On remote devices, the host controls whether creation is blocked, requires approval or runs immediately. Temporary request keys require host approval to switch. Owner keys can switch directly. |
| Projects → Add existing folder | Open an existing Git project with at least one commit. Each tab and owner phone can view a different project. Temporary keys and webhooks follow the project marked **Use for remote access**; changing that one expires current keys. |
| Dashboard | See recorded tokens, estimated API costs, last quota check time and pause notices (showing the cause window and end time or recheck state for usage-limit pauses, or retry times otherwise). Account quota can include other apps. AIs with a reserve show your setting and the [reserve in effect now](#quota-reserves), such as `Reserve 30% · now 2%`. Small print on each AI's card shows its [learning records and development tier](#routing-with-few-records). |
| Settings → Quick start | Reopen the welcome guide. |

The dashboard and automatic routing use Claude’s five-hour and weekly balances and reset times. Anthias reads Claude Code’s valid sign-in token without storing or refreshing it. Anthias checks at server startup, when a chat, development or review task that used Claude finishes, when a Claude stage hits a limit, and after a known five-hour or weekly reset. Otherwise it checks every 30 minutes. During a task, it checks once when reported input, output and cache-write tokens (cache reads excluded) since the last check reaches 200,000 tokens. Set the server environment variable `ANTHIAS_CLAUDE_QUOTA_TOKENS` to change that threshold.

Checks are at least two minutes apart, including after a CLI limit error. Triggers within that interval share the next check. After authentication, rate limit or other request failures, retries wait 5, 10 and then 30 minutes. Quota cards distinguish **Quota check unsupported** from **Quota check failed**. For Claude, the dashboard keeps the last successful reading and its measurement time when a check fails. Quota bars use each AI's color (Codex blue, Claude orange, Gemini purple, Grok charcoal) and turn red at 20% or less for any AI. Dark mode uses lighter tones of the same colors. Claude’s estimated quota use (≈) appears only when a fresh reading succeeds immediately after the task finishes.

### When a reset has passed but usage was not read

**Reset time passed · usage needs rechecking** on a quota card means the last reading was 0% and the reset time of that limit has passed, but Anthias has not been able to read the usage again. The old 0% is no longer relied on and counts as unknown. The same rule applies to the five-hour, weekly and plan limits of Codex, Claude, Gemini and Grok.

| Situation | Status |
|---|---|
| Read as 0%, before the reset | **Exhausted**. A connection test cannot lift it. |
| Every limit that was at 0% has passed its reset, with no new reading | **Check required**. A connection test can bring the AI back. |
| A new reading after the reset is also 0% | **Exhausted** again |
| A new reading after the reset is above 0% | Available. The message disappears too. |

If several limits are at 0%, the AI stays **Exhausted** until the last of their resets. A 0% with an unknown reset time also stays until a new reading. A reading is dated by when its check was sent, so a check sent before the reset does not count as new even if its answer arrives after it.

A successful new reading clears this by itself. To recover without waiting:

1. On the computer running the server, open **Settings → AI tools**. If the AI still says **Exhausted**, click **Refresh**. Otherwise the automatic status check, which runs every five minutes, updates it.
2. Click **Test connection** for the AI marked **Check required**. It sends one short request, which may use quota. Codex does not support the connection test and it fails even if the button is shown, so click **Refresh** to read its usage again. Neither button is available while a task is running.
3. If the test passes, the AI is available again. If it fails, the AI stays at **Check required**. Check the CLI sign-in and your plan, then test again.

The connection test only confirms that the AI responds. It does not read the remaining quota, so the message stays after a passed test until a new reading succeeds. Until then, an AI with a [quota reserve](#quota-reserves) can be left out of automatic routing for an unknown balance if none of its other limits can be read. You can still use it by choosing it directly.

### First-run guide

When there is no task or chat history at all, **Getting started** appears near the top of the screen.

1. **Test connection** — Check the AI tools you want to use in Settings. On remote devices the guide points you to Settings on the host computer and notes that owner devices can run the test themselves with the confirmation password.
2. **First request** — Type a task in the chat box and send it.
3. **Apply or undo results** — Review the change, then apply or undo it. Routing learns from either outcome.

**Close** is remembered in that browser, so the guide does not come back. Other browsers and devices remember it separately, and clearing the browser's site data can bring it back. It also goes away once there is any history, even if you do not close it. It appears only on the host computer and owner devices. The step-by-step welcome window that takes you from setup to a first task is separate; open it from **Settings → Quick start**.

## Easy-to-miss features

These already exist but are easy to overlook.

- **Run again ignoring the reserve** — When a saved reserve leaves an AI out, the reason and this button appear under the reply. It reruns that one task without the reserve. From a terminal: `node bridge.mjs ask --ignore-reserve <name>`.
- **Match the latest source** — Appears in task details when the source commit moved during a task and the result can no longer be applied. It moves the change to a fresh copy and checks it again.
- **Other projects' status** — In the project list, **N running** and **N need attention** next to a name show work in other projects.
- **Rating buttons are optional** — Writing "that didn't work" or "great" in your next request in the same conversation counts as a reaction to the previous result. Applying, committing or undoing it counts more.
- **Terminal commands** — `node bridge.mjs wait <task ID>` resumes waiting after a dropped connection, and `ask --continue` keeps fixing the same result. `grade <task ID> --result pass|fail` records a result you checked yourself, `apply <task ID> --accept-unmet` applies once you have checked the open items, and `restart` waits for running work before restarting the server.

## Troubleshooting

- **Stop** by pressing Ctrl+C in the launcher window. Next time, double-click the same launcher. It may reopen your last project.
- **Command not found** — finish installing the missing tool, close the app and command window, then reopen them. Use Command Prompt on Windows.
- **Launcher does not open** — verify the source of your download. On Windows, open the extracted folder, type `cmd` in the address bar and press Enter. On Mac, type `cd ` in Terminal, drag the extracted folder into the window and press Return. Run `node start.mjs` to see the error.
- **Asked for an access key on this computer** — the browser is new to Anthias. Double-click the launcher again or run `node bridge.mjs open` in the Anthias folder.
- **Already running** — the launcher opens the server that is already running. Stop it first if you want the practice project. The practice launcher and the developer command `npm start` keep separate histories because they use different starting folders.

Windows command handling has been tested with simulated paths. A full run on a Windows PC is still pending.

## Work depth

At the top of **Settings → AI tools**, choose a **Work depth** preset. **Standard** matches the default behavior, and each task records the depth it ran under (`job.depth`) in task history and task details.

| Behavior | Lean | Standard | Thorough |
| --- | --- | --- | --- |
| Initial model tier (easy / normal / hard) | 0 / 0 / 1 | 0 / 1 / 2 | 2 / 2 / 2 |
| Initial automatic effort (same order) | low / low / medium | low / medium / high | low / medium / high |
| Automatic cross-review | Risky tasks only | Risky tasks and hard tasks spanning multiple files | Every development task except easy ones (risky tasks always) |
| Lane reviews of split tasks | None (merged result only) | Every lane, when the task gets a cross-review | Every lane, when the task gets a cross-review |
| Automatic fixes after unmet findings | Risky tasks only (1) | 1 | Up to 2 (same reviewer re-checks) |
| Automatic fix after failing tests (when requested) | Once | Once | Up to 2 |
| Multi-LLM Discuss participants | Up to 2 | Up to 4 | Up to 4 |
| Talk max rounds | 3 | 5 | 5 |
| Routing strategy | `economy` | `balanced` | `quality` |

The preview, dashboard and task details show **difficulty**. Short typo and wording fixes are easy. Development requests naming two or more distinct files are at least normal. Test files and duplicate paths do not count. Hard tasks include money and rounding, path normalization and traversal, query and CSV parsing, encoding, dates and time zones, concurrency and reentrancy, and event listener cleanup. For example, Standard reviews a rounding change in `price.js` and `cart.js`, but skips review for `price.js` and `price.test.js`. Risky tasks such as authentication, payments, security and migrations get reviewed at any file count.

Tiers 0, 1 and 2 use Terra, Sol and Astra for Codex, and Hydrogen, Neon and Neon for Gemini. Claude keeps its CLI model and uses the selected effort. When editing, Claude can run commands such as tests inside the macOS sandbox (writes only inside the work copy, local ports allowed, network blocked). On macOS and Linux, each work copy gets a copy-on-write clone of an ignored `node_modules`, so tests that need packages run without touching the original. Grok keeps both CLI defaults. Failure history and retries can raise the automatic model tier up to 2 and effort up to `xhigh`.

- Per-request modes (**Chat · Auto · Develop + review · Multi-LLM Discuss**) and explicit model and effort selections always take precedence over the preset. Choosing **Develop + review** still runs a review in **Lean**.
- With one available AI, Anthias skips cross-review. Model tier and effort still change where supported, along with automatic fix limits.
- Detailed controls (cross-review toggle, routing strategy, default effort and failover) remain under **Settings → Advanced → Routing & review details**. Changing them away from the preset shows **Custom**.
- If your routing strategy is **Remaining quota** or **Custom**, selecting a Work depth preset keeps that routing strategy intact. Existing preferences files migrate to **Standard** (or **Custom** when values differ) without breaking compatibility.

## Review, checks and pushing

Choose how a task runs from **Task options**, opened from the model label in the message box.

| Mode | What happens |
|---|---|
| Auto | Anthias picks an AI. When a second AI is available, [Work depth](#work-depth) and difficulty determine which tasks it reviews. |
| Develop + review | One AI builds and another judges each requirement as met, unmet or unconfirmed. Unmet items get automatic fixes and re-reviews by the same reviewer according to Work depth (risky-only 1 in Lean, 1 in Standard, up to 2 in Thorough). |
| Parallel | A plan splits the work into two to five tasks and combines the changes. |
| Multi-LLM Discuss | Up to four AIs (up to two in Lean) give opinions, respond to each other and settle on a conclusion. Participants may read and search a copy of the project to back their claims with file:line references. They do not edit files, install packages, use the network or run tests, builds or servers. Two or more first-round opinions continue to rebuttal and consensus as usual (and zero opinions end as **Stopped**). If only one opinion comes back because other AIs were missing, the task ends as **Needs review** instead of **Done** and notes the solo opinion with the missing AIs and their reasons (quota reserve, limit reached, sign-in required, permission denied, timeout or failure). If only one AI was eligible with none missing, it still ends as **Done** with the solo-opinion note. |

Automatic repair assignment depends on the failure type. When verification fails with syntax errors only (and project tests did not fail), the original AI tries the first fix without a handoff; if verification fails again, the next repair goes to the highest-ranked eligible alternative. When tests fail, the first repair goes directly to another eligible AI. Tests that ran out of time do not start a repair. When a cross-review finds unmet requirements, the original AI fixes them once and the second round goes to another AI. On handoff, Anthias passes the reason along with a handoff summary (up to 1,200 characters) containing the tail of the failing test output or verification summary, unmet review reasons and the tail of the previous AI's last report. The current AI handles the repair if switching is disabled or all alternatives are excluded, out of quota or paused. Automatic repairs can change assignees once per task. Any remaining passes go to the new assignee within the existing limits. The task details show the reason for the switch.

When you continue a result to ask for a correction and leave the AI assignment automatic, Anthias skips the previous result's last developer or fixer if another AI is available.

Anthias blocks a push while an item is unmet or when a risky task has no independent review. A review in which nothing could be confirmed does not count. Unmet items stay open when you continue the task, until a new review confirms each one. **Unverified** means no tests ran and some changes could not be syntax-checked: no supported file, code such as Python or TypeScript, or more than 100 files, so pushing asks you to confirm once more. Completed tasks with unmet review items appear as **Needs fixes** and unverified ones as **Unverified** across chat, recent status, task details and notifications. The approval inbox and task details explain that approval runs the AI in a separate working copy. Details also explain when approval has to wait and summarize up to three unconfirmed review items. Applying to your own files follows the rules in [Apply a result](#apply-a-result).

**Auto** also plans and splits a request when you ask for parallel work or the request is complex: 220 characters or more, two or more list items, several files, different areas such as backend and UI, or several actions in a stated order ("step by step", "after that"). If it names one target file and has no list or ordering words, the length limit is 400 characters. Test files and adding tests do not count as a separate file or area. A word that only describes the data, such as "동시에" in "items that can be placed at the same time", does not count as asking for parallel work.

When a task that gets a cross-review is split, **each lane is reviewed too**. As soon as a lane's development ends, an AI that did not develop it reviews it while the other lanes go on. Idle AIs are picked first, and the usual concurrency and reserve limits apply.

- Unmet findings are fixed inside the lane and re-checked by the same reviewer. [Work depth](#work-depth) sets how many fixes are allowed. Findings still open go to the review of the merged result, and pushing stays blocked until they are resolved.
- If no other AI is available, or limits or errors get in the way, the lane goes on unreviewed and records why. The task does not stop.
- Once every lane passes, the review of the merged result covers only conflicts, interface mismatches and missing connections between lanes. If a lane was skipped or still has unmet or unconfirmed items, it covers everything.
- **Lean** skips lane reviews to save calls and reviews only the merged result. At other depths, each lane adds at least one review call.
- Task details and `node bridge.mjs status` show each lane's reviewer and result; `status` prints them in Korean. For routing, a lane that needed a fix counts as rework for its developer, and a finding resolved by a fix counts as a good result for its reviewer.

Split tasks (lanes) may edit the same file as long as the edits are in different places. If two lanes change the same part differently, or a lane fails, the task stops as **Merge on hold** and every lane folder is kept. Task details list the conflicting files and each lane's changed files and folder.

Routing learns from how your tasks turn out. Rating a completed step **Helpful** or **Needs work** is optional, and a rating overrides the reaction read from your conversation. If a reaction was misread, you can [correct it in task details](#check-and-correct-a-reaction). If you do not rate, routing uses whether you applied or undid the change, test results, unmet items and the reaction in your next message at half weight. Sign-in, permission, command option and network failures do not count against an AI. In discussions, participants rate each other and those scores have a small effect on similar work.

Automatic checks cannot tell whether you were happy with a result, so routing also learns from two more signals. Both apply to the AI and the model that did the last development or fix step.

- **Reactions in conversation** — Routing reads whether you were satisfied with a result from the request or chat message that follows it. See [Reading reactions from conversation](#reading-reactions-from-conversation) for the rules.
- **Outside checks** — If you checked a result yourself or with another test suite, record it with `node bridge.mjs grade <task ID> --result pass|fail`. A fail counts as a failure and a pass as a strong success. A grade takes priority over reactions in conversation, undo and Anthias's own test results.

Routing statistics keep only counts and scores, never your requests or notes.

### How reviews use automatic checks

A reviewing AI cannot run tests itself. So right before a cross-review, a re-review or the review of combined parallel work, the server checks the current change and tells the reviewer whether `npm test` ran, whether it passed and a short summary. Lane reviews run before the merge, so no checks run for them. If the change is the same, the earlier result is reused; after a fix, the checks run again.

- **When `npm test` passed** — An item marked **Unmet** only because the tests were not run or not confirmed becomes **Unconfirmed** and does not block applying. The review step's log in task details records how many items changed and why.
- **What still blocks** — An item stays **Unmet** if it gives any other reason, such as failing tests, a missing feature or a check on a physical device. "New tests were not added", "tests were not provided" and "missing tests" describe a gap in the result, not tests that could not run, so they stay **Unmet** too.
- **When `npm test` ran out of time** — An unmet item that only points out the timeout stays, but it does not start an automatic fix. If the review also found other problems, only those are fixed.
- **When an automatic fix after the review makes the tests pass** — If the reviewer had judged the failing version and left unmet items, it judges again with the new result.

`npm test` runs only for local tasks with the test option on, either in **Task options** or with [`ask --repair`](#automatic-checks-and-restart-recovery-from-a-terminal). Otherwise the reviewer is told that the tests did not run, and no verdict is changed.

### When a task stops

When a task fails, stops, runs out of time, reaches its budget or a usage limit, fails its checks or needs sign-in, the answer and task details show the **Reason** and **What you can do**. Only buttons the server would accept right now appear.

| Button | What it does |
|---|---|
| **Retry** | Starts a new task with the same request and settings. |
| **Continue** | Carries on in the same work folder. You can add instructions. |
| **Continue with new budget** | Allocates the task's budget again and carries on in the same folder. It replaces **Continue** when the budget is used up. |
| **Try another AI** | Fills in the original request and selects another AI. Check it, then send it yourself. |
| **Test connection** | Sends a short request to the AI that had the problem. Passing it lifts that AI's sign-in pause at once. It asks first because this may use quota. If Anthias cannot tell which AI to test, it opens the AI connections in Settings. |

- **A missing button** means the action is not possible now. For example, **Test connection** is hidden while another task runs, and **Continue** is hidden once the result is applied.
- **Reasons are short sentences.** When an error occurs during a task, the stack trace, file paths, addresses and secrets are removed before it is saved. Unfamiliar system errors become a general message, so check the terminal or log of the server for details.
- **Tests that ran out of time** — When the checks failed because of a timeout, task details say so. The code may be fine, so Anthias does not try to fix it. [Time limit](#automatic-checks-and-restart-recovery-from-a-terminal)
- For alerts and remote screens, see [Why a task stopped, on remote devices](#why-a-task-stopped-on-remote-devices).

### Whether a request was received

A banner at the top of the screen shows what became of the requests sent from this browser. You can tell whether an earlier request was received even if the connection dropped before the answer, you opened a new tab or you had to sign in again.

| Status | Meaning |
|---|---|
| **Sending** · **Checking** | Still waiting for the server's answer. |
| **Received** | The server has the request. It soon changes to one of the states below. |
| **Awaiting approval** | Received, and starts once approved. |
| **Waiting** · **Running** | In the queue, or in progress. |
| **Done** | The task ended. This includes tasks that ended as **Needs review**, so check the result in Details. |
| **Failed** | Stopped by an error, a failed check, a time, budget or usage limit, an expired sign-in, a merge on hold and similar. |
| **Cancelled** | The approval was rejected, or you cancelled it in the queue or stopped it. |
| **Not received** | The server has no such request from this device. |
| **Unable to check** | No answer because of a connection problem, or the task was deleted after it was received. It does not mean the request was not received. |

- **When it checks** — When the page opens, after you sign in again and when the network returns. Unfinished requests keep updating while the page is open.
- **One line on a phone** — On narrow screens the banner takes a single line. It shows only requests that are in progress or need attention; swipe sideways if there are several. Finished requests fold into an **N done** chip that opens and closes the list. The chip reads **N ended** when it includes cancelled requests, and **Failed** requests are never folded. The banner grows only to show the note on a request that cannot be restored. Times read `16:43` for today and `12/26` for other days.
- **Send again** — Appears when a request is **Not received**, its original is still available and you can request tasks. It asks the server once more and, only if the request is still missing, sends it with its original request ID. Only one task is created even if the first one arrives late or several tabs send it. Typing the same text again after signing in again makes a separate request, so use this button instead.
- **What is kept** — Each browser keeps its latest 10 requests and shows those of the project you are viewing. **×** and **Dismiss all finished** remove them from the list without affecting the tasks. **Disconnect** in Settings clears the whole list.
- **What stays in the browser** — Until receipt is confirmed, the original text and options are kept in this browser's storage (localStorage) so the request can be sent again. Once confirmed, the original is deleted and only a summary of up to 60 characters, the time, and the project and task IDs remain. Access keys are not stored with it. A password or key you type into a request stays in the original until it is received, so leave them out.
- **When it cannot be restored** — The original of a request with attachments is not kept, and an autonomous request whose end time has passed cannot be sent again. Follow the note: enter the request again and re-attach the files. If browser storage is blocked, the list is lost when you close or reload the tab.
- **Who can check** — A remote device can check only the requests it sent. [Differences on remote devices](#after-a-connection-is-lost)

### Reading reactions from conversation

You do not need to press a rating button. Anthias reads your reaction to the earlier result from your next message.

- **Which task it applies to** — A request or chat message sent in the same project and conversation within six hours of a task finishing can count as a reaction. It is linked only to the most recent completed task with a finished development or fix step. A request that continues from an earlier result is linked to that result regardless of time, but only if that task finished a development or fix step. Records synced from a terminal and declined or cancelled tasks are excluded. A remote request is linked only to remote work with the [same owner](#who-owns-a-remote-task).
- **Who judges it** — The AI handling your next message judges it as satisfied, dissatisfied or unrelated while answering. This takes no extra AI call. A one-line summary of the earlier request, cut to 80 characters, is included in its instructions. The verdict is removed from the answer you see.
- **When there is no verdict** — If the verdict is missing or malformed, Anthias only checks whether your message reports a defect. Satisfaction counts only when the AI judged it. Feature additions, style changes and short unclear requests (such as "continue" or "try again") do not count against the earlier task. An unusual phrase can be missed.
- **When the AI call fails** — No reaction is recorded from a call that returned no answer because of a sign-in, quota or CLI error. Even if your message reports a defect, the earlier task is not marked down.

| Reaction read automatically | Effect on routing |
|---|---|
| Dissatisfied | -0.5, and the earlier task counts as rework |
| Satisfied | At most +0.5, never added on top of other evidence |
| Unrelated | None |

Reactions read automatically are the weakest evidence. A button rating on the last development or fix step, an outside check (`bridge.mjs grade`), undo, apply, commit or passing project tests takes priority. A complaint in your next message does not count against a result you already applied or one that passed its tests, so if that result was wrong, press **Needs work** on that step or record an outside check. Satisfaction does not erase a failed verification or an unmet review item. Each task gets one reaction at most, and if both kinds appear, dissatisfaction wins.

### Check and correct a reaction

A wrong verdict teaches routing the wrong thing. Task details show each verdict and let you correct it.

| Task details of | What you see |
|---|---|
| The task that gave the reaction (your next request) | **Reaction to previous task (request summary): Dissatisfied · AI verdict**, with **Satisfied**, **Dissatisfied** and **Unrelated** buttons |
| The task that received it (the earlier result) | **Later reaction to this result: Satisfied (AI verdict)**. If there are several reactions, only the one routing uses |

To correct a reaction, open the task that gave it and press the right button. Your choice replaces the AI's verdict, and you can change it again with another button. Nothing is shown if there is no verdict or the earlier task's record was deleted.

| Corrected to | Effect on routing |
|---|---|
| Satisfied | As strong as pressing **Helpful** on the last development or fix step |
| Dissatisfied | As strong as pressing **Needs work** on the last development or fix step |
| Unrelated | Not used. Only the reaction read from that request is dropped; reactions from other requests still count |

- **What a correction outranks** — Verdicts from the AI or the defect wording check, passing project tests and unmet review items. If you corrected several requests and they disagree, dissatisfaction wins. Correcting a result that failed verification to satisfied does not erase the failure.
- **What outranks a correction** — Outside checks (`bridge.mjs grade`), undo, apply and commit keep their priority. A rating button you pressed on the last development or fix step also comes first. If a result you already applied was wrong, a correction does not change its score, so press **Needs work** or record an outside check.
- **When you cannot correct** — The server refuses a correction while the task is being matched to the latest source. Try again when that finishes.
- **Remote devices** — They can correct only tasks they requested themselves. [Permissions by device](#correct-a-reaction-remotely)

### Session memory

Each chat keeps a short **Session memory** of its goal, decisions and open issues and passes it to the next task. You can edit or clear it under **Task options**.

#### Automatic context

For each request, Anthias works out whether it follows on from the conversation and adjusts the context it sends to the AI. There is nothing to choose.

| Decision | When | Limit in chat and Discuss | Limit in development |
|---|---|---|---|
| Continued | The request has a word such as “that”, “previous”, “earlier” or “continue”, is a bare follow-up such as “what next”, or shares at least 60% of its topic words with what came before | 3,500 characters | 2,200 characters |
| Standard | Everything else, including the first request in a conversation and requests with fewer than two topic words | 2,200 characters | 1,400 characters |
| New topic | No such wording, and at most 10% of its topic words are shared | Goal and marker only | Goal and marker only |

Topic words are compared with the conversation goal, the last three turns and open issues. Korean words that differ only in the particle at the end count as the same word.

- **Continued** — On top of the last three turns, up to four related earlier turns are included instead of two.
- **New topic** — Only the one-line goal and a topic-change marker are sent. The progress summary, decisions, open issues, recent messages and this conversation's recent task summaries are left out. Project rules, shared project memory and repository information are still sent.
- **Returning to an old topic** — When the topic changes, the one you leave is kept as a short summary (the latest eight per conversation). If a later request shares topic words with those summaries, the closest match is sent along.
- **When the decision is wrong** — If the answer to a follow-up seems unaware of what came before, ask again with a word such as “previous” or “continue”. These words count as continuing even when you mean something else by them.
- **Existing session memory** — It is read as it is, without conversion. Topic summaries start to build up the first time the topic changes after the update.

Task details show the characters actually sent and the decision, such as **Context sent: 1,840 characters · Continued**. The count covers session memory and the recent messages sent with it, not your request, project rules or repository information. For a task that calls an AI several times, it is the largest amount sent in one call. Greetings are sent without context and show 0, and tasks from before the update show nothing. Remote devices see [only the number](#context-length-on-remote-devices).

### Talk

Talk is a mode for holding an open discussion between several AIs on a conversation topic rather than on development work, or for having another AI challenge a recent answer. Start one from the conversation screen by switching on **Talk** next to the message box and sending a message as usual, or with the `/토의` and `/검토` commands, or from a terminal with `ask --mode Talk` or `POST /jobs`. Existing **Multi-LLM Discuss** and **Chat** behavior stays unchanged.

| | Multi-LLM Discuss | Talk |
|---|---|---|
| Purpose | Development discussion backed by code | Open discussion on a conversation topic, or adversarial review of a recent answer |
| Rounds | Opinions, rebuttals, consensus | An open discussion ends with a consensus summary after round 1 if the AIs agree. Further rounds run only as needed. An adversarial review takes one critique and one revised answer. |
| Where it runs | A copy of the project, which the AIs read and search | A temporary folder away from the project, removed when the Talk ends or stops |
| Sent with your request | Session memory, project rules, shared project memory and repository information | Session memory and [attached material](#attaching-material-to-a-talk). An adversarial review also gets the original question and answer |
| Conversation view | Task card | Group chat (per-AI speech bubbles, round dividers, Agrees/Disagrees badges, consensus summary) |
| Routing records | Ratings between participants have a small effect | None |

There are two styles.

- **Open discussion (`opinions`, the default)** — One AI compares the independent first opinions. If the conclusions are essentially the same, it summarizes them immediately. If there is a material disagreement or the answer is unclear, the AIs take turns responding to each other. As in Discuss, up to two AIs join in Lean and up to four in Standard and Thorough.
- **Adversarial review (`critique`)** — One AI points out gaps, counterexamples and missing considerations in a recent answer in this conversation, and the author answers again with those points in mind.

#### Turning Talk on and off in a conversation

The **Talk** button next to the message box switches Talk on, and pressing it again switches it off. While it is on, the text and files you send in this conversation go straight into an open discussion as its topic and material, with no dialog. Switch it off and your next message is a normal chat or task again. The consensus of a finished Talk carries over through [session memory](#rules-and-session-memory).

- **Level** — Pick **Auto** (default), **Light**, **Balanced** or **Deep** in the **Level · Auto** picker. It is next to the button on a PC and at the start of the participants line on a phone, and is hidden while a Talk runs.
- **Message box on a phone** — **＋**, **Talk** and the message box share one line. The model name shows while the box is empty; once you type or switch Talk on, a **⋯** button takes its place. Both open the options. Very narrow screens always show **⋯**.
- **What is remembered** — On/off and level are saved in that browser for each project and conversation. Other conversations and other devices are not affected.
- **Participants line** — When you switch Talk on, and again right before sending, Anthias checks who can take part without calling any AI (`POST /talk/preview`). One line above the message box shows the participants, the AIs left out this time and why.
- **When a message is not sent** — If fewer than two AIs can take part, or this could not be checked, nothing is sent and you see why. If the server refuses the Talk, its reason is shown too. Your text and files stay in the box. A request that goes to the queue or waits for approval can be sent with fewer than two, because participants are checked again when it starts.
- **`/토의 <topic>`** — The same as switching Talk on and sending the topic. Talk stays on afterwards. Sending `/토의` without a topic sends nothing and reminds you to add one.
- **`/검토 [focus]`** — An adversarial review starts from a pre-start dialog, not from the toggle. Pick a level and check the answer to review (**Chat answer**, **Talk consensus** or **Task answer**), who writes the **Critique** and the **Revised answer**, and which AIs are left out. Leaving the focus blank uses a default review prompt. Without an answer to review it cannot start, even in the queue.

#### Attaching material to a Talk

[Files attached](#attach-files-and-photos-to-a-message) in the message box go to the Talk. Long pasted text becomes a file, so you can paste content from elsewhere and type only a short topic. Adversarial reviews work the same way.

- **Text** — The content of UTF-8 text files reaches every participating AI in full in every round. The AI checking agreement or writing the summary also receives the full text. The limit is 10 files and **120,000 characters** in total. Anything over the limit is refused with the reason, not cut short.
- **Other files** — Images, PDFs, Word, Excel, PowerPoint, Hangul documents and other non-text attachments are copied into each participant's own temporary folder, and it is told to open only those files with its file tools. Codex also receives PNG and JPEG images as an image option. For Word (docx), PowerPoint (pptx), Excel (xlsx, cell text only), OpenDocument and Hangul (hwpx) files, Anthias extracts the text and sends it to every AI like a text attachment; it counts toward the 120,000-character total. Whether an AI can read a format passed only as a file differs by AI, and one that cannot open a file says so. The copies are deleted when the Talk ends.
- **PDF** — The server extracts the text and includes it in every round, the agreement check and the consensus summary, along with a copy of the PDF. The text counts toward the **120,000-character** attachment limit. Anthias refuses requests over that limit. It reads the first **200 pages** of each PDF and adds a note at the end if more pages remain. All attached PDFs share a **20-second** extraction budget when you send the request and another when the Talk starts. Participants receive only the file for scans without text, encrypted PDFs and PDFs that time out or fail to extract. In a file-only test, Claude, Gemini and Grok could read the PDF and Codex could not. In that case, paste the text so all participants can read it.
- **Not accepted** — Empty files, topics starting with `@uploads` and designs cannot be sent.
- **Instructions inside the material** — The AIs are told not to follow them.
- **What is kept** — Task records, session memory and the screens of other devices show only file names, and the original content is not saved. If an AI repeats a whole line of an attachment word for word, it is replaced with `[첨부 자료]` (attached material). Partial quotes and what an AI says in its own words stay in its statement, and other devices that can see task results see them too. The stored copies are deleted once the Talk starts, so attach the files again for another Talk.
- **Usage** — Every AI call sends all of the material again, so longer material uses more of your quota. The [quota needed to take part](#quota-needed-to-take-part) does not account for the length of attachments.
- **Windows and Linux** — Requests are passed to the AI CLIs as a command argument, so the operating system's length limit applies (about 32,000 characters for the whole command on Windows, 128 KiB per argument on Linux). There, an AI call can fail with material well under 120,000 characters.

#### Group-chat conversation view

Talks appear in the conversation timeline as a group chat rather than a task card.

- **Per-AI speech bubbles** — Each bubble shows the AI's name and its actual model and effort in small text.
- **Round dividers** — Lines mark each round (`Round 1 · Independent opinions`, `Round 2`, …).
- **Agrees / Disagrees badges** — From round 2 on, the `[동의]` or `[이견]` tag at the end of a statement is hidden from the body and shown as an **Agrees** or **Disagrees** badge.
- **Dropouts and consensus summary** — An AI that drops out mid-Talk is noted inline with the reason, and the closing **Consensus summary** appears in its own card at the end. While running, statements appear as each turn finishes.

#### Multi-round flow, early stop and consensus summary

An open discussion (`opinions`) can finish after the first round.

1. **Round 1 (parallel, independent opinions)** — Participating AIs answer at the same time without seeing each other's statements, so early speakers do not sway the rest.
2. **Consensus check** — Unless you added a message during round 1, the AI responsible for the summary compares the first opinions once. The default chat AI does this if still participating. Otherwise the first remaining AI takes over.
   - **If the conclusions agree**, the AI writes `[합의됨]` on the first line and the summary below it. That response becomes the **Consensus summary**. The Talk ends as **Done** without round 2 or a separate summary call.
   - **If a material disagreement remains or the AI is unsure**, it replies `[논의 필요]` with a short note on what differs. The conversation and task details retain a **Consensus check** step and round 2 begins. Without a note, the conversation shows “The opinions differ, so the Talk goes on.” Round 2 also begins if the `[합의됨]` marker is missing, or if `## 합의` is empty or says `없음` (none). The check does not count as a round or as anyone’s opinion in session memory or notifications.
   - **If you add a message during the check**, Anthias discards the verdict and includes your message in round 2.
   - **If the check hits a usage limit**, the AI running it drops out. The discussion continues with at least two remaining AIs. With fewer, it ends as **Needs review** without a summary. If the check fails for any other reason, nobody drops out and round 2 begins.
3. **Round 2 and later (sequential replies)** — Participants speak one by one after reading every earlier statement (long transcripts are shortened with mid-text excerpts so the prompt stays bounded). Each turn ends with `[동의]` (agrees) or `[이견]` (disagrees), displayed as a badge. Only an objection that could change the conclusion warrants `[이견]`. An AI that accepts the conclusion so far marks `[동의]` even if wording or details differ or it has something to add. Missing or conflicting tags never count as agreement.
4. **Early stop and max rounds by Work depth** — From round 2 on, if every speaker in a round marks `[동의]` (and you [added nothing](#adding-to-a-running-talk-and-stopping-it) in that round), the discussion stops early and moves straight to the summary. Otherwise it runs up to the [Work depth](#work-depth) cap: **Lean 3 rounds**, **Standard 5 rounds**, **Thorough 5 rounds** (**Custom 5 rounds**). This cap is separate from Multi-LLM Discuss's participant limit.
5. **Consensus summary** — Only a Talk that reaches round 2 needs a separate summary call after the debate. In either case, the summary has three sections, `## 합의` (consensus), `## 남은 이견` (remaining disagreements) and `## 각자 최종 입장` (each AI's final position). If the separate summary call fails, the Talk ends as **Needs review** with the statements kept. Anthias does not retry with another AI.

#### Extending a Talk

When an open discussion reaches its limit and at least one speaker in the last round did not mark `[동의]`, choose **Extend Talk** in the conversation or task details. The completion alert also mentions the option.

The new task keeps the conversation, final-round participants, level and individual model and effort choices. Anthias masks recognized credentials and home paths in the earlier statements, including yours, before passing them to the AIs. The discussion continues from the next round. A Talk ending in round 5 can continue through rounds 6–8. Unanimous agreement ends the debate early, followed by a summary. An extension lasts at most three rounds, even if you add messages. If Anthias has already removed the attachments, it continues without them and adds a note to the task.

Each result can be extended once. A new result with unresolved disagreement can be extended again. Remote requests follow the same permissions and approval process as starting a Talk.

Run `node bridge.mjs talk-extend <jobId>` or send `{"jobId":"<jobId>"}` to `POST /talk/extend`. An ineligible or already extended task returns 409. Send the same body to `POST /talk/preview` to check participants and quota. An extension skips the agreement check, so the estimate allows four calls per AI for three rounds and a summary.

#### Adding to a running Talk and stopping it

While an open discussion runs, the message box of that conversation reads **Add to the Talk**. What you send then joins the discussion as your statement instead of starting a new task. This is the same whether **Talk** is on or off, and `/토의 <text>` also joins the running Talk. If you switch Talk off while it runs, messages go to the normal chat once it ends. `/검토` still opens the pre-start dialog.

- **When it is read** — An AI that is already speaking does not see it. AIs read it **from the next turn on**. A message during round 1 skips the agreement check. A message during the check overrides its verdict. In either case the AIs read your message at the start of round 2. Several messages are all added in the order you sent them.
- **How AIs read it** — Unlike the statements of other AIs, it is passed on as your words following the request, and the AIs are told to follow the later message when it differs from the request or an earlier one. Long messages are shortened in the middle, like the AIs' statements.
- **Extra round** — A round that took in your message does not end early even if everyone marks `[동의]`; one more round follows. If you speak in the last round of the initial Talk, one round is added. This happens once per Talk, so the total number of rounds can reach **4 in Lean, 6 in Standard, 6 in Thorough or 6 in Custom**. A message sent during the added round or the final round of an extension goes to the remaining speakers and the consensus summary without adding another round.
- **Calls** — An added round also adds one call per AI. The number of calls returned by `POST /talk/preview` and the [quota needed to take part](#quota-needed-to-take-part) include no separate allowance for a possible extra round. Quota reserves and budgets still apply to calls in the added round.
- **On screen** — Your message appears exactly as typed in a **You** bubble on the right. It is marked **Added at the next turn** while it waits, and **Not added to the Talk** if the Talk ends before it is read.
- **When you cannot add** — A message can have up to 1,500 characters. A queued Talk, one whose consensus summary has started, one that has ended or been stopped, and an adversarial review take none. If sending fails, your text stays in the box with the reason. Files cannot be added to a running Talk: with files attached, nothing is sent, you see why, and the text and files stay. Remove the files, or send them after the Talk ends.

**Stop the Talk** below the bubbles stops the running AI calls at once and ends the Talk as **Stopped**. It also works for an adversarial review. Finished statements and the messages already added stay on screen and in the task record; the unfinished answer of an AI that was speaking does not. No consensus summary is called and nothing is saved to session memory.

To send a request directly, post `{"action": "steer", "id": "<task ID>", "text": "…"}` to `POST /control`. It returns 202 when accepted, 409 with the reason when the Talk cannot take a message now, and 400 with the reason when the text is empty or longer than 1,500 characters. To stop, send `{"action": "stop", "id": "<task ID>"}`. `bridge.mjs` has no command for either; `status` and the results of `ask` and `wait` show your messages as `사용자` (you).

#### Progress alerts by webhook

With [job alerts](#mobile-access-and-notifications) on, Slack and other webhooks get short updates on a Talk. They need no extra AI calls.

| When | Example |
|---|---|
| Round 1 ends | `Round 1 · 4 independent opinions` |
| Each later round ends | `Round 2 · Agree 1/Disagree 1 · User input included · Changed positions: Gemini(hiking→reading), Grok` |
| Completed | `Talk completed · Remaining disagreements: 1`<br>`Read a book this weekend.` |
| Completed, conclusion settled | `Talk completed · No disagreement on the conclusion · 2 detail differences` |

A changed position is either a short first-sentence pick that changed (shown in parentheses) or an AI that says it withdraws or revises its earlier view. Remaining disagreements count only the top-level items under `## 남은 이견` in the summary; points raised by only some AIs and nested items are not counted. When the summary says the conclusion itself is settled, the count is shown as detail differences.
| Stopped | `Talk stopped · Stopped by the user.` |
| Needs review | `Talk needs review · Fewer than two AIs could participate.` |

- **Round summary** — The first alert counts independent opinions only. If the check confirms agreement, the completion alert follows the round 1 alert. The agreement check has no round alert of its own. **User input included** means that a [message you added](#adding-to-a-running-talk-and-stopping-it) went into that round. A round cut short by a stop sends nothing.
- **Changed positions are a rough guide** — Fixed rules compare the first sentence each AI wrote in this round with the one it wrote in the round before. A change appears only when both state a clear choice, such as “I recommend reading”, so changes can be missed or wrong. Read the conversation for what was actually said.
- **Final summary** — Sends up to two lines from the `## 합의` section and the number of remaining disagreements, or “No consensus recorded” if there is none. An adversarial review has no rounds, so it sends only its status, once, when it ends.
- **What leaves your computer** — Full statements, your request and the text of messages you added are not sent. The two consensus lines and the changed choices are taken from what the AIs wrote, so turn these alerts off if people in the channel should not see them.
- **Turning them off** — **Summary of each Talk round** (`talk-round`) and **Talk completed or stopped (with a short consensus summary)** (`talk-done`) have separate switches in the webhook job alert settings. Both are on by default, also if you already used job alerts. When a Talk ends, this alert replaces the ordinary completion or failure alert.
- **Language and names** — They follow the [notification language](#mobile-access-and-notifications); the consensus lines are not translated. Names are added to the first line only if you turned on [project and session names](#project-and-session-names-in-alerts).
- **Failed delivery** — Each round and each ending is sent once. The Talk does not wait for a slow or failing webhook, and a failed alert is not sent again.

#### Mid-Talk quota dropouts and Needs review

- **Hitting a limit mid-Talk** — If an AI hits a usage limit or fails the per-call reserve or Talk quota check mid-discussion, Anthias records the reason in `job.excluded` and drops it from later rounds. An AI paused by a limit in another task is also dropped before its next turn. An AI that fails for another error is likewise not called again.
- **Continuing with two or more** — As long as at least two participants remain, the rest finish the discussion and consensus summary. Statements already given by an AI that dropped out remain in the transcript.
- **One participant left → Needs review, no summary** — If only one participant (or none) remains mid-Talk, Anthias skips the consensus summary call and ends the Talk as **Needs review** with the statements so far and a note naming the missing AIs and reasons. The same **Needs review** outcome applies if only one opinion comes back in round 1 because other AIs were missing.

#### Adversarial review

It picks the most recent completed result in the same project and conversation (excluding terminal `sync` records) in this priority order:

1. **Chat answer** (`chat`)
2. **Talk consensus** (the completed `합의 정리` closing summary of an open-discussion Talk)
3. **Completed task final answer** (excluding plan, review and re-review steps; for Discuss, preferring the consensus step)

An adversarial review works **even on installs with no default chat AI configured**, as long as a Talk consensus or completed task answer exists in that conversation. Requests from the host computer and owner devices review only results started there, and other remote requests review only results requested remotely. Tasks in other conversations, unfinished, stopped, failed or Needs-review tasks, and Talks without a closing summary (including earlier adversarial reviews) are skipped. The target is fixed when you send the request, so a newer answer arriving while it waits in the queue does not replace it. Without an eligible target, the pre-start dialog blocks submission and a direct request is refused with a 409.

It makes at most two AI calls.

1. **Critique** — The critic is chosen in this order.
   1. An AI other than the one that wrote the answer
   2. If only the author is available, another of its models. If the chosen level already gives a different model from the one that answered, that model is used; otherwise the next step up, or a step down if there is none.
   3. If there is no other model to choose, the same model in the critic's role. This applies to Claude and Grok, which have no model list, and to an AI whose model you set in `talkPicks`.
2. **Revised answer** — The author writes it. If the author is unavailable, another AI that did not write the critique does, and if there is none, the critic does.

When one AI makes both calls, the result is marked **Single-AI review (split roles)**. It means that one AI looked again in two roles, not that different AIs checked each other.

A failed call is not retried with another AI. If the critique fails, the Talk ends as **Stopped**. If the critique arrives but the revised answer fails, it ends as **Needs review** and keeps only the critique.

#### Quota needed to take part

Only AIs with enough quota join an open-discussion Talk (`opinions`). Anthias checks this condition in each known five-hour, weekly and plan window, and an AI must meet it in all of them. An exact match is enough.

`quota left ≥ time-scaled reserve + estimated use of this Talk`

- **Quota left** — The balance after subtracting the [estimated use](#running-several-conversations-at-once) of other running and queued jobs.
- **Time-scaled reserve** — The same value as “reserve now” under [Quota reserves](#quota-reserves). If the reserve is set to 0 or ignored with `--ignore-reserve`, this part is 0, but the estimated use is still checked.
- **Estimated use of this Talk** — The per-call P75 × the expected number of calls × a level factor. With fewer than three records for a window, a call counts as 2 percentage points (pp) for five hours and 1 for weekly and plan. The level factor is 1.5 for `deep`, 0.7 for `light` and 1 for the others.
- **Estimated calls per AI** — Preview and startup use up to the last 20 completed open discussions in this project, excluding extensions. For each Talk, Anthias counts each AI’s statements, agreement checks and summaries, then takes the highest count. A check that also writes the summary counts once. Anthias averages those maxima, rounds up and limits the result to 2 through `rounds + 2` calls. With fewer than five records, it uses the maximum of **5 in Lean** or **7 in Standard, Thorough and Custom**. Extensions always use 4 calls.
- **Unknown balance** — If no window is known, an AI with a reserve is left out and an AI whose reserve is 0 takes part.

For example, if the highest counts are 2, 2, 2, 3 and 4, the average of 2.6 rounds up to 3 calls per AI.

With a current reserve of 10%, fewer than five completed open discussions and fewer than three usage records for the window, a **Standard** open discussion (up to 7 calls) needs 24% left in the five-hour window (14 pp estimated). At `deep` it needs 31% (21 pp) and at `light` it needs 19.8% (9.8 pp). **Lean** (up to 5 calls) needs 20% (10 pp) at the default level.

The participants line above the message box, the `/검토` pre-start dialog, task details and `bridge.mjs status` show who was left out and why. `status` prints the line in Korean.

> Codex · Left out of the Talk · An estimated 10 pp for this Talk would take it below its quota reserve

With a reserve of 0, the reason reads “Less quota left than the estimated 10 pp for this Talk”.

If fewer than two AIs remain once those short of quota are left out, the open discussion does not start. The request is refused with a 409 that says who was left out and why and suggests an adversarial review. A queued Talk is checked when it starts; with fewer than two AIs, it ends as **Stopped** with the same reason and calls no AI.

An adversarial review (at most 2 calls) skips this condition and follows only the usual quota reserve rules.

#### With only one AI

If only one AI can take part, you can only run an adversarial review. A request for an open discussion is refused with a 409 and the reason. The count covers AIs that are signed in, turned on in Settings and allowed by the routing policy. An AI that has used up its limit still counts, because the subscription exists, but it does not take part in that Talk. If that leaves fewer than two AIs, the request is refused for [lack of quota](#quota-needed-to-take-part).

#### Models and reasoning effort

`talkLevel` sets the level for every AI in the Talk.

| Value | Model | Reasoning effort |
|---|---|---|
| `auto` (default) | The usual automatic choice, based on [Work depth](#work-depth) and the difficulty of the request | Automatic |
| `light` | Lower model | low |
| `balanced` | Middle model | medium |
| `deep` | Upper model | high |

The model steps are Terra, Sol and Astra for Codex, and Hydrogen, Neon and Neon for Gemini. Gemini's middle and upper steps are the same model, so only the effort differs. Claude has no model list, so only the effort applies and its CLI picks the model. Grok's CLI takes neither setting, so both are ignored and it runs with its **CLI default**.

To set each AI separately, add `talkPicks` to `POST /jobs`. A pick comes before `talkLevel`, and anything you leave out follows `talkLevel`. The screen dialog and `ask` in a terminal have no option for it.

```json
{
  "mode": "Talk",
  "prompt": "How should we name variables?",
  "talkStyle": "opinions",
  "talkLevel": "balanced",
  "talkPicks": {
    "Codex": {"model": "gpt-6.3-astra", "effort": "high"},
    "Claude": {"effort": "low"}
  }
}
```

- `model` must be in that AI's model list. Leaving it out or sending an empty string means no pick. You cannot pick a model for Claude.
- `effort` is `auto`, `low`, `medium`, `high` or `xhigh`. Leaving it out or sending `auto` means no pick.
- An unknown AI name, a value that is not in the list, or any key other than `model` and `effort` is refused with a 400 and the reason. Only a pick for Grok is dropped without being checked.
- `talkStyle`, `talkLevel` and `talkPicks` are also refused with a 400 on a request that is not a Talk.

Each speech bubble in the conversation view, each turn title in task details and `bridge.mjs status` show in small text the model and effort each turn ran with. The model is the one its CLI reported, or the one requested if the CLI does not report it. Older tasks without these values show nothing, except that Grok always shows **CLI default**.

#### Start one from a terminal

```bash
# Start an open discussion
node bridge.mjs ask --mode Talk "How should we name variables?"

# Challenge the previous answer (chat, Talk consensus or task) with the upper models
node bridge.mjs ask --mode Talk --talk-style critique --talk-level deep --session "Naming" "Did it miss a counterexample?"

# See the model and effort of each turn
node bridge.mjs status <task ID>
```

`--talk-style` accepts `opinions` (default) and `critique`, and `--talk-level` accepts `auto` (default), `light`, `balanced` and `deep`. Both work only with `--mode Talk`; otherwise the command ends with exit code `2` without sending a request. Without `--session`, the default conversation (`기본`) is used, so name the conversation whose answer you want reviewed. `ask` prints only the last turn (consensus summary or revised answer) in full and the start of earlier ones. Use `--json` or the web screen to read every turn in full.

`status` lists the turns like this, in Korean. `비판` is the critique, `수정 답변` the revised answer and `CLI 기본값` the CLI default:

```text
- Grok · 토의 의견 · 비판 · 완료 (CLI 기본값)
- Codex · 토의 의견 · 수정 답변 · 완료 (gpt-6.3-astra · high)
```

#### Rules and session memory

- **Quota reserves** — An AI held back by its [quota reserve](#quota-reserves) is left out, as in any other task. Open discussions also need [enough quota to take part](#quota-needed-to-take-part).
- **Session memory** — When an open-discussion Talk finishes as **Done** with real content under `## 합의`, Anthias records 1–2 lines from that section (`합의: …`) into session memory and decisions (remaining disagreements and individual positions are never saved as decisions, and secret-like patterns are masked). When `## 합의` is empty or `없음`, or for an adversarial review, only a single non-decision summary line starting with “토의 의견(합의 아님)” or “적대적 검토(합의 아님)” is saved. Talks that end as **Stopped**, **Needs review**, **Budget reached** or **Failed** record nothing.
- **Where it is left out** — Routing records, [reaction reading](#reading-reactions-from-conversation) and shared project memory. Webhooks get [Talk progress alerts](#progress-alerts-by-webhook) instead of the ordinary completion alert. Phone push, which carries only the status, remote approval requests and alerts that an AI reached its limit work as for other tasks.
- **What it cannot be combined with** — It takes no uploaded files (`@uploads`) or designs. It does take [attached files](#attaching-material-to-a-talk). You cannot continue from an earlier result or apply anything from it. You can [add to a running open discussion](#adding-to-a-running-talk-and-stopping-it), but not switch its AIs or effort as with a follow-up to a development task.
- **Remote permissions** — The same as for other tasks. Owner devices work like the host computer, collaborators can add to their own Talk once it is approved and running, and guests and view-only keys can only read. See [Talk on remote devices](#talk-on-remote-devices).

## Running several conversations at once

Give each conversation its own job and they run together: **one per conversation**, **three per project** and **four across the server**. Extra requests queue and start in order. Each AI handles up to **two calls** at a time across all projects. Light chat does not count toward the project limit.

- The conversation list shows what is running, queued and why, waiting for approval, needing fixes or ready to apply. **Needs attention** shows only conversations that need you, and phones show the count on the list button.
- **Cancel queued** removes a waiting request. The server holds up to 20. A scheduled request holds up later requests in the same conversation.
- You can compare, apply, push or undo finished work while other tasks run.
- Drafts and attachments stay with their conversation.
- Ordinary remote requests, approvals and resumes do not queue when full; they explain which limit was reached. A request that needs approval can always be filed.
- After a restart, each conversation can resume its interrupted task once if automatic resume was on. Manually stopped tasks, attachments, chat, split parallel work and ordinary remote requests are excluded.

Routing reserves quota as soon as a running job (counted as 1) or a queued job (counted as 0.5) has a known AI. Reservation applies to five-hour and weekly limits as well as plan-balance-only limits such as Grok's (using weekly usage samples). With fewer than three samples for a window, the estimate per job is 2 percentage points for five hours or 1 for weekly and plan balances. Overlapping runs are excluded from measured quota changes.

## Continue from the last result

A follow-up development request in the same conversation starts from the earlier unapplied change, in a new copy. The earlier result and its review stay as they were, so you can still apply it if the follow-up fails. The new result contains both changes, so you only apply the last one.

- Choose **Start fresh** above the message box to begin from your source instead.
- Unmet items and the risky flag carry over, and the AI that wrote the earlier change does not count as an independent reviewer.
- If your source has new commits, the follow-up starts from them. If they conflict, it starts from the original commit and tells you to move it later.
- Committed or undone tasks cannot be continued. New requests then start from the current commit.
- A remote device can continue only work requested from the same device or the same sign-in. The host computer and owner devices do not have this limit. [Who owns a remote task](#who-owns-a-remote-task)

## Apply a result

Each copy starts from the last commit. Uncommitted edits in the original repository are not included, and nothing is applied while they remain. See [Uncommitted changes in the original repository](#uncommitted-changes-in-the-original-repository) for the confirmation shown before an editable task is sent.

Open **Details → Compare changes** to see each file’s added and deleted lines above the diff. Above **Apply**, review the original branch, file count and whether applying creates a commit.

| Button | Result |
|---|---|
| **Apply** | Changes your files only. You can undo it until you commit. |
| **Apply and commit** | Also creates a commit, without pushing. Works without a remote. Git commit hooks do not run. |
| **Push** | Commits to the current branch and pushes to `origin` when the push rules allow it. The commit stays if the push fails. |
| **Move to latest HEAD** | Appears when your source has new commits. Ports the change to a new copy and checks it again. Earlier reviews must be confirmed again. |

Nothing is applied while your source has uncommitted changes. A result with unmet items needs your confirmation on screen, and one that failed its checks cannot be applied. On a conflict, your source and the result stay untouched and the files are listed. **Ask AI to resolve conflicts** starts a task that combines both sides. It fails if conflict markers remain, and lists files that kept only one side.

## Use it from a terminal

Other AI coding tools can hand work to a running Anthias server. Run `node <Anthias folder>/bridge.mjs …` inside a registered project to use that project. Elsewhere, add `--project <name or path>`; without it, the remote access project is used.

| Command | Purpose |
|---|---|
| `node bridge.mjs open` | Open this computer's browser already signed in. |
| `node bridge.mjs ask --mode Auto "request"` | Run a task in the current folder's project and wait for the result. Also accepts `Review`, `Discuss`, `Chat` and `Talk`. It waits 180 seconds by default; add `--timeout 1800` for long tasks. |
| `node bridge.mjs ask --mode Talk [--talk-style opinions\|critique] [--talk-level auto\|light\|balanced\|deep] "topic"` | Start an open discussion, or challenge a recent answer (chat, Talk consensus or task). [Details](#start-one-from-a-terminal) |
| `node bridge.mjs ask --continue "request"` | Continue from the last result in the same conversation. |
| `node bridge.mjs ask --ignore-reserve [name,...] "request"` | Ignore the [quota reserves](#quota-reserves) of the named AIs for this task only. Without names, it covers every available AI. |
| `node bridge.mjs ask --reserve-on-limit "request"` | If quota keeps the request from starting, schedule this one request after the reset instead of refusing it. It applies whatever **When quota runs out** is set to. [Details](#when-quota-runs-out) |
| `node bridge.mjs ask --mode Auto --repair "request"` | Run `npm test` when the task finishes. If it fails, fix it automatically and check again. A timeout is not fixed. [Details](#automatic-checks-and-restart-recovery-from-a-terminal) |
| `node bridge.mjs ask --mode Auto --recover "request"` | Resume the interrupted task once if the server restarts. [Details](#automatic-checks-and-restart-recovery-from-a-terminal) |
| `node bridge.mjs ask --mode Auto --quiet-dirty "request"` | Send the request without the uncommitted-change warning. [Details](#uncommitted-changes-in-the-original-repository) |
| `node bridge.mjs sessions` | List conversations with their state and latest task ID. |
| `node bridge.mjs status <task ID>` · `wait <task ID>` | Check progress, lane review results, skipped AIs with next steps, and why a task stopped, or wait for the end, also after a disconnect. [Details](#when-the-wait-times-out) |
| `node bridge.mjs cancel <task ID>` | Cancel a queued task or one scheduled after a quota reset. It does not stop a running task. |
| `node bridge.mjs diff <task ID>` | Show the change and its checks. For a task with its merge on hold, show the reason and each lane's changed files and folder. |
| `node bridge.mjs diff <task ID> --lane <number>` | Print the patch of one lane of a split task. |
| `node bridge.mjs apply <task ID> [--accept-unmet]` | Apply a change you have read. It does not commit. Add `--accept-unmet` when you have checked the open review items yourself. |
| `node bridge.mjs grade <task ID> --result pass\|fail` | Record a result you checked outside Anthias, so routing learns from it. Add `--note "text"` for a reason. |
| `node bridge.mjs pull` · `sync` | Read session memory, or record work done in another tool. |
| `node bridge.mjs restart [--wait minutes] [--now] [--cancel]` | Restart the server once the tasks in progress finish, and wait until it is back. [Details](#restart-the-server-safely) |

Separate AI names with commas, as in `--ignore-reserve Codex,Grok "request"`. Upper and lower case are treated the same. The next argument is read as names only if it is a list made up entirely of AI names; otherwise it is taken as the request. If the request itself is just an AI name, attach the names with `=`, as in `--ignore-reserve=Codex "request"`, or put `--` before the request. If a name is not available, no task is created and the available names are listed.

`grade` finds a task in any project by its ID and works only on the host computer. The task must be finished and have a completed development step. Grading again replaces the earlier grade, and continuing the same task with new work clears it. AI tools started by Anthias cannot grade tasks through the bridge.

`apply` needs a clean working tree at the commit where the task started and no unmet items. It tells you why when it refuses. AI tools started by Anthias cannot use the bridge to start more tasks. Synced notes are not counted as AI usage.

If quota keeps a request from starting, `ask` prints the reason, when the AI can be used again and the other AIs on stderr, and ends with exit code `1`. If the request is scheduled, by `--reserve-on-limit` or the **Schedule automatically** setting, it prints the task ID, the scheduled time and the `wait` and `cancel` commands, then ends with `0` without waiting for the result.

### When the wait times out

`--timeout` is how long the terminal waits. When it runs out, the task is not cancelled and keeps running on the server. `ask` and `wait` print a command with the task ID on stderr, and running it continues the wait. Bridge messages are in Korean; this one says the wait timed out, the task is still running on the server, and how to keep waiting:

```text
브리지 대기 시간 초과 · 작업은 서버에서 계속 실행 중입니다. 이어서 기다리기: node bridge.mjs wait <task ID>
```

| `ask` and `wait` exit code | Meaning |
|---|---|
| `0` | The task completed. For `ask`, also when the request was scheduled after a quota reset. |
| `1` | The task ended without completing, or the server could not be reached. This includes a task that passed its scheduled end time. |
| `2` | The command or an option is wrong. |
| `3` | Only the wait timed out. The task is still running. |

`status <task ID>` also tells you what to do next and which AIs were skipped.

- **Running or queued** — It shows the `wait` command.
- **Failed or stopped** — It shows the reason. If the terminal can send the same request again, it shows a sample `ask` command where you replace `<기존 요청 내용>` with your request. Actions the terminal cannot do, such as continuing or testing a connection, and retries of tasks with attachments or a budget are listed as things to do on the web.
- **When AIs were skipped** — For each AI skipped due to a quota reserve, expired sign-in, exhausted quota, pause, too little quota for a Talk, recent permission denial, being turned off or a routing policy exclusion, `status` prints one line (`빠진 AI · …`) with the reason and next step. When a usage-limit pause has a known cause window, it shows the window and end time (or `재확인 필요` while rechecking); when a reset or resume time falls on another day, it includes the date. [Reasons and next steps](#reasons-an-ai-was-skipped)

With `--json`, the reason is in `guidance.reason`, the next command in `command`, the web actions in `webActions`, and skipped AIs in `excluded` (with quota reserve numbers in `held`).

### Automatic checks and restart recovery from a terminal

These two options do the same as the task options on the web and are off by default. Automatic fixes and resumed work can use more tokens, so add them only to requests that need them.

| Option | Same option on the web | What it does |
|---|---|---|
| `--repair` | **Run npm test in trusted repo · auto-fix once on failure** | Runs `npm test` on top of the default checks. If the checks fail, it fixes the result once and checks again, or up to twice when Work depth is Thorough. A test timeout is not fixed. |
| `--recover` | **Resume once after restart** | If the server restarts while the task is running, the task is marked **Waiting to recover** and then resumes once in the same folder. |

- **Use `--repair` only in projects you trust.** Test scripts run with your account's permissions, and Anthias does not judge whether a project is safe.
- **Without `--repair`, project tests do not run.** Only syntax and patch format are checked. If `package.json` has no `test` script, tests are skipped even with the option on.
- **`npm test` has a three-minute limit.** Going over it counts as a failed check even if the code is fine, but it does not start an automatic fix; task details only say that the tests ran out of time. The same applies when a recheck after another fix runs out of time. If a project's full suite takes longer, leave out `--repair` and run the tests yourself.
- **They apply to development tasks only.** `ask` starts a discussion by default, so add `--mode Auto` or `--mode Review` to a new task. `Discuss` does not run tests, and `Chat` ignores both options.
- **They also work with `--continue`.** Settings from the earlier task are not carried over, so add the options each time, as in `node bridge.mjs ask --continue --repair "request"`.
- **`--recover` has exclusions.** Tasks you stopped yourself and split parallel work, among others, do not resume, and only one task resumes per conversation. When the server goes down, a waiting `ask` ends with a connection error. Once the server is back, keep waiting with `wait <task ID>`.
- **Neither option applies on a remote connection.** The terminal shows a warning, and the request goes ahead without the option.

### Uncommitted changes in the original repository

Each work copy starts from the last commit, so uncommitted edits in the original repository are not passed to the AI. You also cannot apply a result while those edits remain. Anthias tells you before an editable task is sent, so you do not find out only after the work has run.

- **Web** — When you send a request that can edit files, such as **Auto**, **Develop + review** or **Parallel**, and the original repository has uncommitted changes, a confirmation dialog opens. The message is **The original repository has N uncommitted changes. AI works from the last commit, and you will need to clean up before applying.** **Continue** sends the request; **Cancel** does not. On the host computer the dialog lists up to five changed paths and how many more there are. If you turn on **Don't ask again in this session** and continue, that browser tab session does not ask again. **Chat**, **Multi-LLM Discuss** and read-only requests do not ask. **Retry** and **Rerun ignoring reserve** on a finished task ask in the same way.
- **Task details** — If the original repository had uncommitted changes when the task started, one line appears: **Started with N uncommitted changes in the original repository.** File paths are not included.
- **Terminal** — Under the same conditions, `ask` writes **경고: 원본에 커밋하지 않은 변경 N개가 있습니다. AI는 마지막 커밋 기준으로 작업하고, 반영 전에 정리해야 합니다.** to stderr and still sends the request. `--quiet-dirty` turns only that warning off. Chat, Discuss and read-only requests do not warn.
- **Remote** — Remote screens and remote connections receive the change count only, without file paths. The confirmation and the warning use that count. [What remote devices see](#uncommitted-changes-on-remote-devices)

The uncommitted-change summary is cached for five seconds. Right after you commit or discard edits, the confirmation may still show the earlier count for a short time.

### Restart the server safely

Simply stopping the server cuts off every running task. `restart` schedules the restart instead, and waits for the tasks already running or queued in any project to finish first. It does not wait for tasks scheduled to start after the deadline.

> [!IMPORTANT]
> The desktop app starts its own server again. A standalone server needs a supervisor such as launchd. On macOS, stop any server started with `npm start`, then run `python3 install-login.py` in the Anthias folder to have launchd start the server at login and keep it running. A server started with `npm start` or the launcher stays off until you start it yourself.

| Command | What it does |
|---|---|
| `node bridge.mjs restart` | Waits up to 30 minutes, then restarts. |
| `node bridge.mjs restart --wait 60` | Sets how long to wait, from 1 to 120 minutes. |
| `node bridge.mjs restart --now` | Restarts right away. Running tasks are stopped. Run it on the host computer: a remote owner device needs a [confirmation password](#server-restarts-and-remote-devices), which this command cannot send. |
| `node bridge.mjs restart --cancel` | Cancels the scheduled restart. Tasks held back for it can start right away. |

- **When the time runs out, tasks still running are stopped** and the server restarts. Tasks with automatic resume (`--recover`) continue once if they [qualify](#automatic-checks-and-restart-recovery-from-a-terminal), and queued tasks stay in the queue.
- **Tasks and chat messages you send in the meantime start after the restart.** They wait in the queue until then. Approve, resume or move a task to the latest source after the restart. You can still review, apply and commit changes while a restart is scheduled.
- **Tasks set to start later count only if they start before the deadline.** A task scheduled for after the deadline is not waited for or included in the number of tasks left. It stays in the queue and starts at its set time after the restart. Changing the deadline decides this again. Requests waiting for approval are not waited for either and stay as they are.
- **Tasks waiting for a quota reset are not waited for.** They stay in the queue and [keep checking](#when-quota-runs-out) after the restart.
- **Work that is not in the task list is not waited for.** Preview servers and design drafts stop on restart. The desktop app keeps its tunnel running. A standalone server stops its tunnel.
- **The last task's usage is saved before the server stops.** If the reading does not finish, the server waits about 6.5 seconds at most.
- **Scheduling again only changes the deadline.** Tasks sent after you first scheduled the restart still start after it, even with a later deadline.
- **A banner appears on the web and remote screens.** It shows how many tasks are left and the latest time of the restart, with a **Cancel restart** button on the host computer and owner devices. You can schedule a restart only from a terminal. [Remote permissions](#server-restarts-and-remote-devices)

The command waits until the server answers again. Interrupting it does not cancel the restart; use `--cancel` for that. Exit codes are 0 when done, 1 if the restart was cancelled elsewhere or refused, 2 for incorrect usage, and 3 if the server is not back two minutes after the deadline. AI tools started by Anthias cannot use this command. If you updated from a version without this feature, restart the server yourself the first time.

## Work from your own phone

On the host PC open **Settings → Advanced · Device access and passkeys → Register device or issue key**. Choose **Owner**, set an expiry and a confirmation password of at least eight characters. Paste the one-time displayed key into the access key field on your private HTTPS endpoint for port 4318. Never expose port 4317. The owner can run code on the host across projects. This reusable key survives restarts and works on any device. Revoke it with **Revoke** on the host. Use **Collaborator** for requests requiring approval and **Guest** for read-only access to the selected project.

Use the model label **→ Autonomy, overnight work and routing** to set a deadline, budget and round limit. In-flight calls can exceed the budget. Use **Check workspace screen** to inspect a trusted npm dev server with Chrome on the host. Stop the preview when finished. **작업 연결** (connect for work) lets another registered HTTPS host accept a task in a second tab. Keep both tabs open. Files are not synchronized.

## Commute preset and model selection

In development mode open the model label **→ Autonomy, overnight work and routing → Commute · 1 hour**. This selects Auto and queues the job with a deadline one hour from now, including queue time. If both budgets are empty, it sets 50,000 tokens. In-flight calls can exceed the budget. Eligible single development jobs without attachments can resume once after server restart. The preset never triggers publishing.

| Routing strategy | Behavior |
|---|---|
| Balanced | Weighs past results, rework, load, remaining quota and recent assignments. Among similarly skilled AIs, it favors those with ample five-hour or weekly quota about to reset and penalizes those above their target share. Grok’s plan limit counts as weekly quota. |
| Quality | Prioritizes task fit and ratings. |
| Economy | Compares average tokens when every candidate has enough measurements, then API-equivalent cost when comparable, otherwise balanced ranking. Estimates are not subscription charges. |
| Remaining quota | Subtracts the [reserve in effect now](#quota-reserves) from each known five-hour and weekly balance, then compares the smaller margin. |
| Custom | Picks the AI with the highest configured weight (1–5) first, using scores only to break ties between equal weights. Use the **Use one AI at a time, in order** preset to fill weights 5, 4, 3 and 2 in your chosen order. |

Routing counts tokens as `max(0, input - cached) + max(0, output)`. Input already includes cache reads, so Anthias subtracts them once. Missing or invalid cache counts default to zero. Even if cache reads exceed the input count, all output tokens still count.

### Use one AI at a time, in order

Use this when you would rather spend one AI's quota first and then move to the next, instead of spreading work across AIs.

1. Open **Settings → Advanced → Routing & review details** and go to the routing strategy area.
2. Arrange the AIs with the up and down buttons. When no weights are saved yet, the default order is **Codex → Claude → Grok → Gemini**.
3. Select the **Use one AI at a time, in order** preset. The routing strategy switches to **Custom** (`custom`) and fills each AI's **Priority** (its weight) as **5, 4, 3 and 2** in that order (any unsaved AI weight defaults to 3, as before).
4. Click **Save routing** to save your changes.

- **Moves to the next AI on exhaustion or reserve** — When your #1 AI runs out of quota or hits its [quota reserve](#quota-reserves) (or is paused or turned off), Anthias moves on to #2, and then #3 and #4 if needed.
- **Returns to #1 when quota recovers** — Once your #1 AI's quota resets and recovers above its reserve (and any pause clears), Anthias automatically returns to #1 for new tasks without changing your settings.
- **Kept across Work depth presets** — Because the strategy is **Custom**, switching [Work depth](#work-depth) presets keeps your sequential order intact.
- **Assignment reason** — The request preview and task details show **Your order: #N**. The rank is counted across all registered AIs rather than only the remaining candidates, so when #1 is exhausted or held by its reserve, #2 still displays **Your order: #2**. Equal weights share a rank, and **· Not yet trained (N records)** is appended when the AI has fewer than five records in that category. On remote devices other than owner devices, task details show only **User priority**, without the rank.

### Remaining quota and target shares

The range of similar skill is wider for simple tasks and Economy, and narrower for risky or complex tasks and Quality. Within this group, each AI's target share is proportional to its remaining quota.

- In `room = max(5, remaining ?? 45)`, `remaining` is the percentage of quota left. Use 45 for an unknown balance and a minimum of 5 for the calculation. AIs with exhausted quota are ineligible.
- In `target = room / Σroom`, the denominator covers only the similar-skill group. The observed `share` is the AI's fraction of the latest 20 development and fix steps across all AIs within 24 hours. This excludes environment failures such as sign-in, permission and network errors.
- The penalty is `clamp((share - target) / (1 - target), 0, 1) × 0.15`. AIs outside the group or alone in it pay no penalty. The 0.15 cap lets the penalty outweigh the default AI bonus (0.09) while keeping it below the user's category preference bonus (0.19).

With 60% and 20% quota left, two AIs have targets of 75% and 25%. If the first AI handled 18 of the last 20 steps (90%), it loses 0.09 points. Targets affect rank. Actual assignments can differ.

### Quota reserves

**Quota reserve** is the percentage automatic routing keeps back for an AI. Quota left at a reset is lost, so the reserve actually applied shrinks as the reset approaches.

`reserve now = quota reserve × clamp(time until reset / window length, 0, 1)`

| Limit | Window length | With a 30% reserve |
|---|---|---|
| Five-hour | 5 hours | 6% with 1 hour left |
| Weekly | 7 days | About 2% with 12 hours left, about 26% with 6 days left |
| Grok plan | 7 days (treated as weekly) | Same as weekly |

For example, with 24% of the weekly quota left and an estimated 1 percentage point for this call, the projected balance is 23%. That clears the weekly reserve 12 hours before the reset but falls short 6 days before it.

- **Each limit separately** — Anthias subtracts the [estimated use](#running-several-conversations-at-once) of other running and queued jobs, then deducts the estimate for the upcoming call once, just before the call. The projected balance must exceed the current reserve in every known window. Anthias skips the AI if any projected balance is at or below its reserve or if no balance is known.
- **Estimate for this call** — For each past record for the same AI and quota window, Anthias divides the drop in remaining quota by the number of calls to that AI. It uses the 75th percentile (P75) of those per-call drops. With fewer than three valid records for a window, it uses 2 percentage points for the five-hour window and 1 for weekly and plan windows. For Grok, the change in its plan balance before and after a task is the record for the plan window. Readings mixed up by a reset during the task or by another task running at the same time are not recorded. If actual use exceeds the estimate, the balance can fall below the reserve during the task.
- **Unknown reset time** — If the reset time is missing or already past, the full setting applies.
- **Fallback** — **Fallback reserve on failure** is calculated the same way.
- **Per-task minimum** — The **Minimum quota (%)** you set for an autonomous task applies exactly as entered, whatever time is left. If the AI also has a reserve, both conditions must be met.
- **Display** — `Reserve 30% · now 2%` on the dashboard and `Codex 30%(now 2%)` in the task details notice for a task that could not switch AIs give the reserve for the limit with the smallest margin, rounded to a whole number.

Anthias skips the reserve check for an AI if its reserve is zero, you ignore its reserve or you choose it directly. The new-task form explains the exception for direct selection below the mode options.

#### Skipped AIs and rerunning without the reserve

When a reserve keeps an AI out of automatic routing, Discuss or a fallback after a failure, a line for each AI appears below the answer and in task details.

> Codex was skipped for this task due to its quota reserve (30%, now 26%, 24% left).

| Shown | Meaning |
|---|---|
| Quota reserve 30% | The value in your settings |
| Now 26% | The reserve actually applied, reduced for the time left until the reset. It belongs to the limit with the smallest margin. |
| 24% left | The balance in that same window after subtracting the estimated use of other running and queued jobs |

The figures above are rounded to whole numbers at the time the AI was skipped. When the estimate for the upcoming call brings the balance to or below the reserve, the notice also shows the estimate.

> Codex · Quota reserve active (set to 30%, now 30%, 32% left, allowing for an estimated 2 pp for this task)

Here, 32% is the balance before the call. Subtracting 2 percentage points (pp) leaves 30%, exactly the current reserve, so Anthias skips Codex.

An AI held back by a reserve with an unknown balance appears as `Codex · Quota reserve active (quota unknown)`. AIs skipped for expired sign-in, exhausted quota, pauses, recent permission denials, being turned off or routing policy exclusions also appear in the same notice with one line per AI; see [Reasons an AI was skipped](#reasons-an-ai-was-skipped) below.

**Rerun ignoring reserve** sends the same request as a new task, in the same conversation and mode, and makes the reserve-skipped AIs candidates again.

- **Shown only for reserve exclusions** — The existing quota reserve notice and this button stay unchanged. When AIs were skipped only for other reasons (such as expired sign-in or exhausted quota), the button does not appear; when mixed, only the reserve-skipped AIs are passed to the rerun.
- **This task only** — Your reserve settings do not change, and reserves apply again from the next task. **Fallback reserve on failure** is ignored for this task too.
- **Other checks still apply** — Used-up quota, pauses, permissions, routing exclusions and any minimum quota set on the new task all stay in force. The AI only becomes a candidate again, so automatic routing may still pick another one.
- **Starts from the beginning** — Attachments, an earlier result the task was continuing from, and the deadline and round limit of an autonomous task are not carried over. Send a new request if you need them. Work depth follows your settings at the time of the rerun. A rerun from a remote device also drops the minimum quota.
- **AIs you cannot use now are left out** — An AI that has since been turned off or signed out is dropped from the request. If none are left, the same request is sent as a new task without ignoring any reserve.
- **Uncommitted changes are confirmed first** — If the original repository has uncommitted changes, the same [confirmation](#uncommitted-changes-in-the-original-repository) opens as for any other request.
- **When the button is disabled** — The task is still running or waiting, or a new task cannot start right now.

The notice appears only with task results (below the chat answer and in task details) and in `node bridge.mjs status`, never in Slack or other webhook messages or in phone push notifications. See [Mobile access](#mobile-access-and-notifications) for who can use the button remotely, and [Use it from a terminal](#use-it-from-a-terminal) for the command.

#### Reasons an AI was skipped

When an installed AI is left out of automatic routing, Multi-LLM Discuss, a Talk or a fallback, one line per AI shows the reason and next step below the chat answer, in task details and in `node bridge.mjs status`.

| Reason | Example | Meaning and what to do |
|---|---|---|
| **Quota reserve** | `Codex was skipped for this task due to its quota reserve (30%, now 26%, 24% left).` (or `Codex · Quota reserve active (quota unknown)` when the balance is unknown) | The current or projected balance is at or below the current reserve, or the balance is unknown. Use **Rerun ignoring reserve** or `ask --ignore-reserve` to ignore it for that task only. |
| **Sign-in expired** | `Claude · Sign-in expired · Test connection in Settings → AI tools` (on the web, includes `Resumes HH:MM` when paused after a sign-in failure) | Sign-in expired, connection needs verification or the AI is paused after a sign-in failure. Sign in to that CLI again on the host computer, then run **Test connection** in **Settings → AI tools**. Codex has no connection test, so click **Check again**. [Details](#use-an-ai-again-after-signing-in) |
| **Exhausted** | `Codex · Exhausted · Weekly limit · until Dec 27, 07:01` or `Codex · Exhausted · Resets 09:05` (reset time omitted when unknown) | Five-hour, weekly or plan quota is 0%, or reaches 0% after subtracting estimated use of running tasks. It becomes eligible again once every exhausted window resets and a fresh reading confirms recovery. If usage could not be read after the reset, you may first need to [recover it with a connection test](#when-a-reset-has-passed-but-usage-was-not-read); until then this notice shows **Sign-in expired**. |
| **Paused** | `Codex · Paused · Weekly limit · until Dec 27, 07:01`, `Gemini · Paused · 5-hour limit · recheck needed` (or `Grok · Paused · Resumes 14:30` when the cause window is unknown) | Paused after a rate-limit response during a run. When an immediate recheck finds a window at 0%, the pause lasts until that window resets and lifts only when a fresh reading confirms recovery. Otherwise (check failed, unsupported, no reset time, or remaining quota above 0%), it stays at 15 minutes and ends automatically. Passing a connection test does not end it early. [Details](#when-an-ai-is-paused-after-a-usage-limit) |
| **Left out of the Talk** | `Codex · Left out of the Talk · An estimated 10 pp for this Talk would take it below its quota reserve` | The AI lacks the [quota needed](#quota-needed-to-take-part) for an open-discussion Talk. Ask again after its quota resets, or choose **Light** (`--talk-level light`) or an adversarial review. **Rerun ignoring reserve** does not appear for this reason. |
| **Permission denial** | `Grok · Deprioritized after recent permission denial` | A tool permission was recently denied for this role in the same project, so other candidates are favored for up to 15 minutes. Clears if no other AI is available or once it succeeds in that role. |
| **Off** | `Gemini · Off · Turn on in Settings` | The AI is turned off in **Settings → AI tools**. Turn it back on in Settings to include it again. |
| **Routing policy** | `Claude · Excluded by routing policy · Check routing policy in Settings` | Automatic routing is off, or the AI is excluded from Auto, remote or queued/scheduled work under **Settings → Advanced → Routing & review details**. Update your routing policy there if needed. |

- **One most decisive reason per AI** — When multiple reasons apply to the same AI, Anthias keeps only the most decisive one, in this order: **Off → Excluded by routing policy → Sign-in expired → Exhausted → Paused → Quota reserve → Left out of the Talk → Deprioritized after recent permission denial**. If an AI ends up running via fallback or recovery, it is removed from the list.
- **Not recorded when you choose an AI directly** — Tasks assigned to a specific AI by name do not record skipped AIs. In light chat, exclusions are recorded only when the default AI had to be replaced because it was paused or exhausted.
- **Existing reserve notice and compatibility preserved** — The reserve notice text and **Rerun ignoring reserve** button work as before, and older tasks that only saved `held` continue to display.

#### When an AI is paused after a usage limit

When an AI call fails with a usage-limit error, Anthias starts a 15-minute pause and immediately re-measures that AI's usage without blocking fallback to another AI. Concurrent measurements for the same AI are merged into one.

| Result of the usage check | Pause length and release rule |
|---|---|
| One or more windows (five-hour, weekly or plan) read 0% with a future reset time | Extended until that window's reset time. When multiple windows are at 0%, each window's cap is applied first and the latest capped reset is used |
| Check failed, quota check unsupported, reset time missing or past, or all windows above 0% | Stays at 15 minutes and expires automatically. AIs whose usage cannot be measured keep retrying at 15-minute intervals |

- **Per-window caps** — To prevent an invalid or overly distant reset time from pausing an AI too long, each window has a cap: **5 hours for five-hour limits**, **7 days for weekly limits**, and **7 days for plan limits** (`plan`, such as Grok's, sharing the weekly cap).
- **Five-minute rechecks and recovery-based release** — A pause tied to exhausted windows is not assumed to be over just because its reset time passed. Anthias re-measures the AI at the reset time and every **five minutes** while it remains at 0%, lifting the pause once a fresh reading confirms every exhausted window is above 0% (or earlier if a periodic check observes recovery). If no reading arrives within 15 minutes after the reset time, the pause expires so a failing check does not keep the AI paused indefinitely.
- **Where and how it is shown** — When the cause window is known, the dashboard quota cards, **Settings → AI tools**, chat notices, task details and `bridge.mjs status` show the window and end time, such as **Weekly limit · until Dec 27, 07:01**, **5-hour limit · until 12:05**, **Plan limit · until Dec 27, 07:01**, or **5-hour and weekly limits · until Dec 27, 07:01**. While waiting for a recovery reading at or after the reset (or when still at 0% with no future reset), they show **5-hour limit · recheck needed** (or the corresponding window). A 15-minute pause without a known cause window keeps the existing wording (**Paused after a rate-limit response until 09:15.** / **Resumes 09:15**).
- **Sign-in pauses are unchanged** — Sign-in failure pauses (30 minutes) and their release rules stay as before.

#### Use an AI again after signing in

An AI that fails to sign in during a run is left out of routing for 30 minutes. Once Anthias confirms that you have signed in again, the AI becomes a candidate right away.

1. On the computer running the server, sign in to that CLI again.
2. In **Settings → AI tools**, click **Test connection** for that AI. It sends one short request, which may use quota. Codex has no connection test, so click **Check again** instead. Neither button is available while a task is running.

You can also leave it to the automatic status check, which runs every five minutes. It sends no model request, and saved credentials alone are not enough to lift the pause.

| AI | Lifted automatically when |
|---|---|
| **Codex** | Its usage is read again, or it was seen signed out during the pause and is signed in again |
| **Gemini, Grok** | Its usage is read again |
| **Claude** | Its usage is read again, or it was seen signed out during the pause and is signed in again. Usage is read only at [certain times](#find-your-way-around), so **Test connection** can be faster. |

- **Usage-limit pauses stay** — Only the sign-in pause is lifted. If the AI also hit a usage limit, the dashboard and task notice keep showing the limit pause (cause window and end time or recheck state, or the 15-minute end time when the window is unknown), and the AI stays out of routing until recovery is confirmed or the pause expires.
- **A failed test changes nothing** — The pause and its end time stay the same. Check the CLI sign-in and your plan, then test again.
- **The notices disappear too** — The pause message on the dashboard and the sign-in pause notice on tasks are removed. The log of the step that failed to sign in records the release.

### Development history and review roles

For each AI, Anthias combines records across all categories except review (`review`) and design (`architecture`) before calculating development quality. The count `n` is the number of observations. The totals for all observations (`weightSum`), successes (`pass`), rework (`rework`), feedback scores (`signal`) and votes (`votes`) give more weight to recent results.

- Task fit `fit = (pass + 2.1) / (weightSum + 3)`
- Feedback `feedback = signal / (votes + 2)`
- Rework rate `reworkRate = rework / (weightSum + 2)`
- Development quality `quality = fit × 0.42 + feedback × 0.34 - reworkRate × 0.25`

An AI with fewer than 8 observations stays at `lead` and receives neither a tier penalty nor a review bonus. Among AIs with at least 8 observations, `gap` is the highest development quality minus the AI's own development quality. A rework rate **above** 0.3 puts the AI in `support` regardless of the gap. At exactly 0.3, the gap decides.

| Tier | Condition with at least 8 observations | Normal or hard development penalty | Simple development penalty (`simple`) |
|---|---|---:|---:|
| `lead` | `gap ≤ 0.1` and rework rate ≤ 0.3 | 0 | 0 |
| `light` | `0.1 < gap ≤ 0.2` and rework rate ≤ 0.3 | 0.20 | 0 |
| `support` | `gap > 0.2` or rework rate > 0.3 | 0.35 | 0.15 |

- **Development and planning** — Skill comparisons use quality before tier penalties. For normal or hard development, only `lead` candidates set the skill threshold and participate in target sharing. For simple tasks or when no `lead` is available, Anthias compares all eligible candidates. Review and architecture assignments and chat replies carry no development penalty. Anthias uses the original task category to select the AI that plans the split, so development requests retain their tier rules.
- **Reviews and rechecks** — When ranking reviewers, a `light` or `support` AI gains 0.06 points if its review quality is at least `best review quality - skillMargin(job)`. The margin is the quality gap allowed for similar skill on that task. After an automatic fix, the same reviewer checks the result again.
- **Eligibility** — Tiers only affect rank. A `support` AI can still develop when the others run out of quota. Minimum quota and pause rules still apply.

### Reading assignment reasons

Outside Balanced, score adjustments change the order only when the strategy's primary comparison is tied. Economy falls back to Balanced when it lacks comparable data. With the **Custom** strategy, the base assignment reason is **Your order: #N** ([Use one AI at a time, in order](#use-one-ai-at-a-time-in-order)). Anthias removes each adjustment in turn and attaches the reasons below only to candidates whose rank changed. Task details show the reason for the initial pick only. The request preview ranks AIs by [the same rules](#request-preview-and-the-actual-ai), development tiers included.

| Assignment reason | What changed for this AI |
|---|---|
| **Resets soon · quota to spare** | Moved up because of the reset bonus |
| **Recently busy · spreading work** | Moved up because another AI exceeded its target share |
| **Weak development record · simple work and reviews** | Moved down because of the development tier penalty |
| **Used for review** | Moved up because of the review bonus |

### Routing with few records

On a new install, or when a category has few records, automatic routing picks an AI mostly by a default fit. The default fit is the same starting value for every AI without a record. It is not a measurement of skill. Remaining quota, load and the preferences you set still count.

- **Not yet trained (N records)** — Added to the end of the assignment reason when the picked AI has fewer than five records in the task's category, for example `Task fit, remaining quota and load · Not yet trained (2 records)`. It appears with every routing strategy and does not change rankings or scores. A task where you chose the AI yourself has no assignment reason, so the note does not appear.
- **What counts as a record** — Finished steps such as development, fixes and reviews, up to the latest 30 per AI in each category. Failures count, but sign-in, permission and network problems, chat, planning and Discuss opinions do not. Applying or undoing a result does not add a record; it changes how that record is judged.
- **Dashboard** — Each AI's quota card shows a line in small print, such as `Learning: 12 records · Dev tier: Lead`. The number is the total across all categories, so an AI with more than five in total can still be **Not yet trained** in one category. The tiers **Lead**, **Light** and **Support** are `lead`, `light` and `support` in [Development history and review roles](#development-history-and-review-roles). An AI with fewer than eight development records is always **Lead**, so **Lead** on an AI with few records does not mean its skill has been confirmed.

### Request preview and the actual AI

The preview in the task options shows which AI, model and effort to expect before you send a request. On the host computer and owner devices, it ranks AIs with the same [development tiers](#development-history-and-review-roles), [reserve in effect now](#quota-reserves) and routing strategy as the server.

- **Requests that will be split** — The preview uses the server's own [splitting rules](#review-checks-and-pushing). When it expects a split, it shows two developing AIs and **Tasks are reassigned after planning.** Nothing is split when only one AI can take work or when you choose an AI yourself. The number of subtasks and who handles them are settled only after planning, and a review of the combined result is not shown in the preview.
- **When it can differ** — The preview is an estimate for that moment. The actual AI can change if quota or an AI's status changes afterwards, or if a run fails. The preview also does not apply the rule that skips the previous AI when you [continue a result to ask for a correction](#review-checks-and-pushing).
- **Other remote devices** — They show a simpler estimate that ignores the type of request. [What differs on remote screens](#request-preview-on-remote-devices)

When the actual AI or model of a task sent from the web differs from the preview, task details show one line. Nothing appears when they match.

> Expected Codex (gpt-6.2-sol) → Actual Gemini (gemini-4-neon) · Switched after usage limit

| Reason | Meaning |
|---|---|
| **Switched after usage limit**, **Switched due to sign-in required**, **Switched after failure** | The expected AI started but could not finish, and another AI took over |
| **Switched after re-review** | Items were still **Unmet** after a re-review, so another AI took over the fix |
| **Model changed after failure** | The same AI finished with another model after a failure |
| **Quota changed** | Estimated use or quota about to reset affected the assignment. If the AI was skipped, the line adds **Quota reserve active**, **Exhausted** or **Paused** |
| **Excluded due to expired sign-in**, **Deprioritized after permission denial**, **Turned off in Settings**, **Excluded by routing policy** | The expected AI was [skipped for that reason](#reasons-an-ai-was-skipped) |
| **Previous developer excluded** | A follow-up correction skipped the previous AI |
| **Quota comparison experiment** | A comparison experiment assigned another AI |
| **Reason not confirmed** | The task record holds no evidence, so no cause is guessed |

For split work, the line is left out if the expected AI finished at least one subtask. Chat, Multi-LLM Discuss, `ask` from a terminal, tasks created directly by a button such as **Retry**, and tasks from before this feature have no recorded expectation, so they never show it.

### When quota runs out

If the AI you chose has used up its quota, or every AI that could take the request is used up or held back by a [quota reserve](#quota-reserves), the request does not start and Anthias tells you why. The notice names the blocked AI, the limit (5-hour, weekly or plan), when it can be used again and which other AIs are available now. Your message and attachments stay where they are. Chat shows the same notice when the default AI is used up and no other AI can answer, or failover is off.

| Button | What it does |
|---|---|
| **Send to another AI** | Sends the same request right away to the AI you pick from the list. Because you chose it yourself, its reserve is ignored. |
| **Schedule after reset** | Puts the request in the queue and starts it after the quota resets. |

Set the default under **Settings → Advanced → Routing & review details → When quota runs out**. Like the other routing settings, it can be saved only while no task is running.

| Setting | Behavior |
|---|---|
| **Ask each time** (default) | Explains why and lets you choose with the buttons. |
| **Schedule automatically** | Schedules the request at once instead of refusing it, and tells you so. |
| **Do not schedule** | Shows only the reason and the other AIs, without the scheduling button. |

A scheduled request is handled in this order.

1. **First check** — At the reset time of the used-up limit: the 5-hour reset for a 5-hour limit, the weekly reset for a weekly limit, and the later of the two if both are used up. A request that does not name an AI, such as **Auto**, uses the AI that resets first. If the reset time is unknown, the first check is five minutes later. If you set a start time yourself and it is later, that time is used.
2. **Still not usable** — The task does not fail. Anthias checks again five minutes later and repeats until an AI can be used.
3. **Usable** — The task starts from the latest commit at that moment. As with any task, uncommitted changes in the original repository are not included; if there are any, task details record how many.

While it waits, the reason appears in the conversation, in task details, on phones and in `bridge.mjs status` (in Korean there).

> Waiting for quota reset · Codex 5-hour limit · checking every 5 min after 23:10

- **Cancel** — Press **Cancel queued** in the conversation or task details, or run `node bridge.mjs cancel <task ID>`. This works on the host computer and owner devices.
- **It does not hold up other work** — Later requests in the same conversation can start first. A [scheduled server restart](#restart-the-server-safely) does not wait for it either, and the schedule continues after the restart.
- **Task record** — The times it was scheduled, checked again and started are saved with the task. Task details say that it started after waiting for a quota reset and how many times it was postponed.
- **When it cannot be scheduled** — An AI excluded from queued and scheduled work could not run even after a reset, so the request is refused with the reason only. The queue holds up to 20 tasks across the server.
- **The server must be running** — Checks missed while it was off are made when it starts again.

For remote devices, see [quota on remote devices](#when-quota-runs-out-on-remote-devices).

### Usage and failover

Under **Dashboard → Task efficiency**, average tokens per completion include only fully measured jobs. **Successful failovers** means a fallback succeeded. **Needs review** asks you to inspect the result, for example when a requested edit produced no Git changes. After a tool denial, Auto favors alternatives for that role in the same project for up to 15 minutes. After an interrupted request, check the [status banner](#whether-a-request-was-received) and choose **Send again** if it says **Not received**.

## Project workspace

A few controls in this section are still Korean only. Their meaning is shown in parentheses.

- **이 기기 로그인과 알림** (sign-in and notifications for this device) appears in Settings for an owner on HTTPS. Keep a stable hostname and preserve the original Host header. Register a passkey with the owner PIN. Passkey sessions last up to 12 hours and end on restart, expiry or revocation. Passkeys may sync across devices. For iPhone push, open the Home Screen app and enable **기기 푸시 켜기** (turn on push). Each owner key supports one push subscription. Push text follows the screen language saved when push was turned on. If none was saved, it uses the main language of your recent requests (about 20), or the server computer’s system language when those contain too little text to tell. Review approvals in the app.
- **Projects → Task board** records tasks, dependencies and completion checks. Select two to five new tasks to run together in one working copy. Separate runs start at the current Git commit. Commit any prerequisite edits first.
- **Roles and shared memory** stores routing preferences, project notes and the daily automatic development call cap for providers without reported quota. Zero disables that cap. Notes may be sent to the selected model.
- **Schedules** schedules a bounded recurring job. Missed runs are coalesced into one. Removing the schedule does not cancel queued jobs.
- **Screen review → 실시간 조작** (live control) opens a temporary Chrome session for a running trusted npm preview. Click, scroll or send text to a focused field. The view refreshes about once per second. Cross-origin content may be blocked. Stop the preview server after use.
- **GitHub · Environment** reads issues, PRs and failed CI steps using your authenticated GitHub CLI. Review imported text before sending it. Issue preparation fills in branch and PR fields. Creation, push and deployment are separate actions.
- **Workflow plugins** accepts JSON prompt templates. **Local models · MCP** lets the host enable Ollama drafts or text resources from a trusted local Streamable HTTP MCP server at /mcp. It does not run arbitrary plugin code or MCP tools.
- **Team activity** lists recent requests and decisions. **Settings → Advanced → Other computers → 독립 작업 자동 분담** (share independent tasks) assigns one independent request per connected tab, starting with the least busy. The receiving PC must accept each task. Repository changes are not merged across PCs.

## Measuring subscription quota savings

Open Dashboard → **Measured quota** to see retained project history. Anthias records CLI balances before and after work by default. A drop from 80% to 79% uses one percentage point (pp). An unchanged display may hide small charges.

In **Compare**, choose the default score, Codex first or Gemini first, then select **Start comparison**. This optional experiment changes the first AI for eligible balanced Auto development requests with only Codex and Gemini available and known reset times. Manual selections, guests, chat and complex plans are excluded. Requests within seven days are paired by project, category, length band, effort and repair setting. The first request randomly gets Auto or the baseline, and the next gets the other. No request is duplicated for comparison. Normal fallback still applies.

Five-hour and weekly results are separate. Each strategy’s cost adds both subscriptions’ pp drops with equal weight, including failed attempts, then divides by verified completions. A baseline of 2 pp per completion and Auto at 1.5 pp means a 25% observed reduction. Resets, overlapping runs, missing readings or detectable usage of the idle provider invalidate the pair.

Display requires 20 valid pairs, 10 verified completions and 10 pp consumed per strategy, and at least one differing recommendation. These are minimum reporting thresholds. Difficulty, outside activity, rounding and delayed updates can still affect results. Check individual provider totals and completion rates alongside the estimate. It does not measure money saved.

## Attach files and photos to a message

Click **＋** in the message box, drop files on the chat, or paste copied files and screenshots. On a phone, **＋** offers the photo library and camera. Pasted text beyond the message limit becomes a file. The notice about it disappears after about three seconds, and sending the message clears any attachment notice.

On the PC running Anthias, pasting a file path (`/Users/...`, `~/...`, `C:\...`) keeps the path in the message and attaches that file. Browsers do not reveal the original path of a dropped file, so a drop attaches only its content.

You can attach 10 files of up to 10 MiB each, with any AI or automatic selection. Attachments go only into that task's workspace and stay out of Git changes. In a Talk, [text and the text extracted from documents can total up to 120,000 characters](#attaching-material-to-a-talk). Unsent files older than a day are removed the next time you attach something. Files starting with a dot, such as `.env`, are refused. The selected AI service may receive the content, so check sensitive material first. Ordinary request keys cannot attach files.

## Project uploads and login protection

Remote creation defaults to immediate creation under `~/Anthias-Projects/<name>` on the host. Explicit approval and disabled settings are preserved. Temporary request keys still need host approval to switch, but can upload to the latest project they created in the same session before switching.

Use **Projects → Upload files** on the host, as an owner, or with direct webhook access. Files go into the Git-ignored `anthias-uploads/` folder. Existing files are preserved. Limits are 10 MiB per file, 100 MiB and 100 files per project. Start a request with `@uploads` to copy all uploaded files into the selected project's AI workspace. Keep sensitive files out of this folder.

Five wrong entries for active webhook codes from one IP within 24 hours block code issuance and verification for that IP for 24 hours and trigger one alert in the private authentication channel. Successful authentication resets the count. Reissuing a code does not. The block survives restarts and project switches and applies to all clients sharing that IP.

## Choosing a design tool

Open **Settings → Design** on the PC or an owner device. Design defaults to off and applies across projects on this PC independently of chat and coding preferences.

- Install [Google Stitch CLI](https://www.npmjs.com/package/@google/stitch) with `npm install -g @google/stitch`. Use **Google sign-in** on the PC or run `stitch login`. Checking the connection reads the project list. Canvas may require an API key.
- Sign in to Claude Code with `claude auth login`. Checking the connection sends one short model request. Claude returns an HTML design, which Anthias strips of scripts and external resources and renders on this PC. Nothing is published to claude.ai.

Select a tool, click **Save default**, then use **Check connection** after each restart. Open **Projects → Design draft** to request a mobile or desktop design. Requests run in temporary directories and can consume quota. Stitch creates a new project. Designs are stored on this PC per project. Nothing reaches your code or another tool until you attach a design. Owner devices require a PIN for generation and Claude connection tests. Ordinary remote sessions cannot access design settings.

## Mobile access and notifications

In **Settings → Phone access & alerts**, start the Cloudflare tunnel and copy its HTTPS address. Open it on your phone and authenticate using a private webhook code, a key or a registered device. Keep the local control port private. A stopped temporary tunnel loses its address. See [channel types](#webhook-addresses).

Use the host to choose the authentication channel. **Test** sends a harmless message without changing your settings. **Test and save** verifies both channels and revokes existing webhook sessions. Choose a separate job channel before sharing notifications. Enable completion, failure or review, approval, quota alerts, server start and shutdown, Talk round summaries, or Talk completed or stopped independently. The two [Talk alerts](#progress-alerts-by-webhook) are on by default. Authentication codes and block alerts always go to the private channel.

Webhook notifications are sent in Korean or English. The language is chosen in this order: the language saved from the web screen, the main language of your recent requests (about 20), then the server computer’s system language. Saving a webhook, or opening the web screen on this computer once one is registered, saves the screen language for the project. Changing the screen language applies right away. If no language is saved, mostly Korean requests get Korean notifications even when the system is in English. Code blocks, file paths and URLs in requests are not counted, and the system language is used when there is too little text to tell. Phone push notifications follow the same order, using the screen language stored for each device when push was turned on as the saved language.

**Low quota (10% or less) and limit reached** sends separate alerts for low quota and for a zero balance or a limit hit during a task. Claude checks follow the schedule above. Other providers’ balances are checked during scans and around tasks. Each alert goes out once per AI until all measured balances exceed 10% or the reset time passes. Known reset times use the server’s local time.

### After a connection is lost

Opening the page again or reconnecting reads the state again, and a [banner](#whether-a-request-was-received) shows whether the requests sent from this device were received. This also works in a new tab or after signing in again. If a request is **Not received**, choose **Send again**; it goes out with the same request ID, so no duplicate task is created.

- **Only your own requests** — A remote device can check requests sent from the same browser or with the same registered device key. For another device's request it always gets **Not received**, whether or not that request exists. The host computer can check every request in the project.
- **Changing keys** — Signing in on the same browser with another key, a webhook code or a passkey keeps the status of earlier requests. The server sets a cookie for up to 30 days to recognize the browser. It cannot be used to sign in and only identifies the browser.
- **When a received request can look like Not received** — If cookies are blocked or have been deleted, and you used a temporary key or webhook sign-in, the server cannot recognize the browser after you sign in again. Check recent tasks before choosing **Send again** in that case. Registered device keys work without the cookie.
- **When the address changes** — Browsers keep storage and cookies per address, so a temporary tunnel with a new address does not show requests sent from the old one. Check recent tasks.

Resubmitting the same request unchanged within ten minutes in the same tab and sign-in also reuses its request ID. After a reload, this requires browser session storage and Web Crypto.

### Who owns a remote task

Each task requested remotely is saved with an ID that tells requesters apart. Device names can repeat or be missing, so they are not compared. Continuing from an earlier result and [reactions read from conversation](#reading-reactions-from-conversation) only connect tasks with the same ID.

| Access | Counts as the same owner |
|---|---|
| Registered device (collaborator) | The same device key, also after a server restart. Another device with the same name is a different owner. |
| Temporary request key | The same key. People who share it are not told apart, and a new key is a new owner. |
| Webhook sign-in | That one sign-in. After signing in again, you cannot continue the tasks you requested before. |

- **When you cannot continue** — The server refuses a request that continues someone else's task. Choose **Start fresh** above the message box, then send it.
- **Remote tasks from before the update** — A task without an owner ID cannot be continued remotely, even by the person who requested it. Its record stays, so continue it on the host computer or an owner device. A follow-up that was already waiting for approval stops after you approve it if the earlier task has no owner ID.
- **Host computer and owner devices** — They can continue anyone's task, as before.

Access keys are never saved with a task, and owner IDs are not sent to remote screens. This does not hide other people's tasks from the remote task list.

### Correct a reaction remotely

A remote device sees a [reaction](#check-and-correct-a-reaction) and its correction buttons only when it requested both the task that gave the reaction and the task that received it.

| Access | Reactions it can correct |
|---|---|
| Host computer and owner devices | Every task in the project |
| Collaborator devices, request and pre-approved keys, webhook sign-ins allowed to request tasks | Only between tasks they requested themselves |
| View-only keys, guests, view-only webhook sign-ins | None |

- **Someone else's tasks** — Reactions are not sent to other devices, and the server refuses a correction sent directly.
- **Shared temporary keys** — Reactions belong to the browser that sent the request, so another person using the same key cannot correct them.
- **When remote requests are off** — If the project does not allow remote requests, only the host computer and owner devices can correct reactions.
- **Ratings stay restricted** — **Helpful** and **Needs work** are still available only on the host computer and owner devices, and outside checks only on the host computer.

### Talk on remote devices

A [Talk](#talk) follows the same device permissions as any other task. They apply equally to open discussions and adversarial reviews, and there is no separate project setting for Talk.

| Access | Start and pre-start preview | Add to a running Talk | Stop | Read what was said |
|---|---|---|---|---|
| Host computer, owner devices | Yes | Any open discussion | Yes | Yes |
| Collaborator devices, request keys, webhook sign-ins that need approval for each request | After approval | Only their own, once approved and running | No | Yes |
| Pre-approved keys with runs left, webhook sign-ins that run right away | Right away | Only their own, while running | No | Yes |
| Guests, view-only keys, view-only webhook sign-ins | No | No | No | Yes |

- **Starting** — Devices that can request tasks see the **Talk** button and can use `/토의`, `/검토` and `ask --mode Talk` in a terminal. If approval is needed, the start button reads **Send approval request**, and who can take part is checked again after the approval. As with other tasks, only devices whose requests run right away can attach files. AIs excluded from remote work stay out of remote Talks too. View-only devices have no button, and a direct request is refused with a 403.
- **Extend Talk** — Devices that can start a Talk can request an extension under the same approval rules. Read-only devices receive 403.
- **Adding to a Talk** — Collaborators and other requesters can [add only to open discussions](#adding-to-a-running-talk-and-stopping-it) requested by the [same owner](#who-owns-a-remote-task). With a shared temporary key, it must also be the browser that sent the request. A message is refused with a 409 before approval and with a 403 for someone else's Talk.
- **Stopping** — As with other tasks, only the host computer and owner devices can stop a Talk. Other devices have no **Stop the Talk** button, and a direct request is refused with a 403.
- **Reading** — Any device that can see task results also sees the speech bubbles, **Agrees** / **Disagrees** badges, messages added by users and the consensus summary. This includes Talks started on the host computer and Talks from before the update, as long as they are in the recent task list. Do not hold a Talk on a topic outsiders must not see in a project for which you have handed out view-only or guest keys. Which task an adversarial review looked at (`talkTarget`) is not sent.
- **Projects closed to remote requests** — If the project does not allow remote requests, remote devices other than an owner's cannot start a Talk or add to one either.
- **When quota is short** — If fewer than two AIs have the [quota needed to take part](#quota-needed-to-take-part), an open discussion that would start right away is refused with a 409 and the reason. A request that needs approval is accepted and checked when it starts. Every device that can see the task sees which AIs were left out and why.
- **Separate memory** — The rules for remote memory are unchanged. A Talk started on a remote device other than an owner's runs in a temporary folder away from the project, receives only the files attached to it and session memory built up from remote requests, and leaves its result only there. Session memory on the host computer is not passed to it, and an adversarial review picks only answers to remotely requested tasks.

### Check results and test logs on remote devices

Test output can contain code, file paths or secrets, so remote screens do not receive the text. Task details show only whether the checks passed, a short reason such as failed tests or a timeout, and the number of files checked. The failure summary passed along when another AI takes over an automatic fix is left out too. Read the full output on the host computer or an owner device.

Answers from completed steps are still sent, so test output that an AI quoted in its answer is visible remotely.

### Context length on remote devices

On remote screens, including owner devices, task details show [the context that was sent](#automatic-context) as **a number only**, such as **Context sent: 1,840 characters**. The context itself is never saved with the task. The decision (Continued, New topic or Standard) is not sent either, because it can hint at what was asked. Check it on the host computer.

The session memory screen is separate from this. Owner devices see the same memory as the host computer, and other remote devices see only memory built up from remote requests.

### Uncommitted changes on remote devices

Remote screens can send the same editable tasks as the host computer. When the original repository has uncommitted changes, the confirmation still appears, but it shows only the count. File paths from the host computer are not sent to remote devices. Task details still show **Started with N uncommitted changes in the original repository.**

### Request preview on remote devices

An owner device shows the same [request preview](#request-preview-and-the-actual-ai) as the host computer. Other remote devices do not receive development tiers, reserve settings or past-result statistics. They show the first AI in the server's current order, which already reflects tiers and reserves but not the type of request, with the note **Estimated · Host policy applies at runtime**. The actual AI differs from the preview more often there.

For the same reason, the dashboard's [learning records and development tier](#routing-with-few-records) and the [first-run guide](#first-run-guide) appear only on the host computer and owner devices. On an owner device, the guide tells you to test connections on the host computer. **Not yet trained (N records)** in a task's assignment reason is visible on other remote devices too. With the **Custom** strategy, those devices show **User priority** instead of **Your order: #N**.

The **Expected → Actual** line in task details also appears on view-only devices. Except on owner devices, some evidence stays on the host computer, so the reason can read **Reason not confirmed** where the host shows a specific one. For requests that wait for approval, the expectation dates from when you sent the request, not from the approval.

### Send tasks remotely from a terminal

When `node bridge.mjs ask` connects to a remote address, `--repair` (run npm test and fix failures) and `--recover` (resume after a server restart) do not apply. It shows a warning for each option and sends the request without it. If you need project tests, send the task from the host computer or test the result yourself. [About these options](#automatic-checks-and-restart-recovery-from-a-terminal)

If the original repository has uncommitted changes, `ask` still warns on stderr with the count only and sends the request. `--quiet-dirty` turns that warning off. Remote `/state` does not include file paths. [Uncommitted-change warning](#uncommitted-changes-in-the-original-repository)

### Server restarts and remote devices

The [scheduled restart](#restart-the-server-safely) banner also appears on remote screens, but permissions differ by device.

| Device | Schedule or cancel | Restart right away | New tasks while a restart is scheduled |
|---|---|---|---|
| Host computer | Yes | Yes | Queued, then started after the restart |
| Owner device | Yes | Needs the owner confirmation password | Queued, then started after the restart |
| Other remote sessions (collaborators, guests, temporary keys, webhook sign-in) | No. The server answers 403, and the banner has no cancel button | No | Refused with 503 and the reason. Send them again after the restart |

Restarting right away stops running tasks, so a remote owner device has to confirm it with the password set when the device was registered. Without the right password, the server does not restart. Remote screens have no button for it and `bridge.mjs` cannot send the password, so run `restart --now` on the host computer. From a remote device, use `restart`, which waits for the tasks to finish.

To use `restart` from another computer, set `ANTHIAS_URL` to the HTTPS address and `ANTHIAS_KEY` to an owner key. A standalone server closes its Settings tunnel and gets a new address, so the command cannot see the server come back and ends with exit code 3. In that case, run it on the host computer. Temporary keys and webhook sign-ins expire on restart, while registered device keys keep working.

If you turned on the server start and shutdown alert, the shutdown message for a scheduled restart reads **Server stopped · Scheduled restart**.

### Rerun without the reserve remotely

The [notice about skipped AIs](#quota-reserves) — both quota reserves and other exclusion reasons such as expired sign-in, exhausted quota, pauses, permission denials, being turned off or routing policy exclusions — also appears on remote screens. **Rerun ignoring reserve** is shown only when an AI was skipped because of a reserve and the device can request tasks, and the server applies the same permission check as for any new task.

- **Can use it** — Owners, collaborators, request and pre-approved keys, and webhook sessions allowed to request tasks. Requests that normally need approval still wait for it, and pre-approved runs still count toward the limit.
- **Notice only** — View-only keys, guests, view-only webhook sessions, and every device except an owner's while remote requests are turned off for the project. The server also refuses requests sent directly.

It applies to that one task and changes no settings, so permission to change settings is not needed. AIs excluded from remote work stay excluded. With uncommitted changes in the original repository, this button also opens the [confirmation](#uncommitted-changes-on-remote-devices) first.

A sign-in pause notice also disappears from remote screens once the [sign-in is confirmed](#use-an-ai-again-after-signing-in). For [usage-limit pauses](#when-an-ai-is-paused-after-a-usage-limit), remote dashboards and task details also show the cause window and end time (or **recheck needed**) and clear automatically once recovery is measured on the host. **Test connection** and **Check again** work only on the host computer.

### When quota runs out, on remote devices

Remote screens show the same [quota notice](#when-quota-runs-out). Scheduling uses the queue, so the existing queue rules for remote requests apply unchanged.

| Connection | Quota notice | Schedule after reset and cancel |
|---|---|---|
| Host computer, owner device | Shown | Yes |
| Other devices that can request tasks | Shown | No. The **Schedule automatically** setting and `--reserve-on-limit` do not schedule their requests either. |

- **Send to another AI** works on devices that can request tasks. AIs excluded from remote work are not suggested, and a request that needs approval still waits for it.
- The reason a task scheduled on the host computer or an owner device is waiting appears on every device that can see the task.

### Why a task stopped, on remote devices

Remote screens also show the [reason a task stopped](#when-a-task-stops), but the buttons depend on the device.

- **Host computer, owner device** — Every action possible at that moment.
- **Devices that can request tasks** — Only **Retry** and **Try another AI**. A request that needs approval waits for it as usual.
- **View-only devices** — The reason only.

With the completion and failure alerts on, webhook alerts for a stopped task add the reason, such as `Reason: Codex usage limit reached`. It is left out when the status already says everything, as with a reached budget. Free text from task notes, file paths and secrets are not sent. Phone push notifications do not include the reason.

### Project and session names in alerts

With several projects, a job number alone may not tell you which work an approval request is for. In the webhook job alert settings on the host, turn on **Show project and session names in Slack** to add names to completion, failure or review, approval and Talk alerts. It applies to every webhook type, not only Slack.

| Setting | Start of an approval alert |
|---|---|
| Off (default) | `Remote approval requested · Job #1a2b3c4d` |
| On | `Remote approval requested · my-shop · Checkout fixes · Job #1a2b3c4d` |
| On, with the alias `Store` | `Remote approval requested · Store · Checkout fixes · Job #1a2b3c4d` |

- **Off by default** — Turning it on sends project and session names to an outside service such as Slack, where everyone in the channel can see them. If a name contains a client name or anything confidential, change it first.
- **Alias (optional)** — Sent instead of the folder name. It can be up to 60 characters and cannot contain an `http://` or `https://` address. If it is empty, only the project folder's name is sent, never the full path. An alias does not change the session name.
- **Session name** — A conversation you have not named appears as `새 대화 · <number>`, even in English alerts. Its sidebar title comes from your request, so that title is not sent. Rename the conversation to make it easy to recognize. The default session appears as `Default` or `기본`, depending on the alert language, and names you choose are not translated.
- **Saved for each project** — Each project keeps its own setting and alias. You edit those of the project marked **Use for remote access**. Removing the webhook turns names off and clears the alias.
- **What stays the same** — Request text, code and file paths are still not sent. Approval alerts get no added link to the remote approval screen, so approve from the job details screen in Anthias. Quota, server and sign-in alerts and phone push notifications do not include names.

### Webhook addresses

Slack, Discord, Google Chat, Teams, Mattermost, Telegram and custom HTTPS endpoints are supported. Custom endpoints receive a JSON POST with a `text` field. Telegram uses `https://api.telegram.org/bot<TOKEN>/sendMessage?chat_id=<ID>`. Redirects are rejected. Treat these addresses as passwords and keep them out of issues and screenshots.
