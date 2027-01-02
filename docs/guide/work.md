# Running and applying work

[Guide contents](../guide.md) · [한국어](work.ko.md) · Design and decisions: [Cross-review](../spec/cross-review.en.md), [Multi-LLM Discuss](../spec/discuss.en.md)

From requesting a task and continuing it to checking the review and applying the result.

## Projects and sessions

In **Projects**, choose **Add existing folder** and register the top folder of a Git repository that has a commit. Records are kept per project. Changing the project you are viewing does not affect other tabs, devices or remote access keys. For each new task, Anthias picks what is relevant to the request from summaries of finished tasks in the same session, key decisions and an index of the file paths Git tracks, and passes it on as a short context. Sensitive paths and secret patterns are left out, and whole conversations are not stored as they are.

## Review, checks and pushing

Choose how a task runs from **Task options**, opened with **⋯** in the message box.

- **Auto** combines the five-hour and weekly balances of the AIs, the recent success rate of up to 30 similar requests and average cost. If you set a [quota reserve](quota.md#quota-reserves), a CLI at or below the reserve in effect now is left out. The reserve shrinks as the reset approaches. Balances of different services cannot be compared as absolute token counts. Limits other than Claude's are read at startup, every five minutes and around tasks; for Claude, see [Reading the dashboard](quota.md#reading-the-dashboard). Unknown and exhausted are treated differently.
- **Develop + review**, or an automatic review added by [Work depth](work-depth.md#work-depth), passes a summary of the change and the developer's result to another AI, which judges each requirement as met, unmet or unconfirmed. The review is requested as read-only but has no separate security boundary. **Unmet** findings are fixed automatically and re-checked by the same AI according to Work depth (risky tasks only and once in Lean, once in Standard, up to twice in Thorough).
- **Automatic fixes** go to an AI chosen by the type of failure.
  - If only syntax errors failed and tests did not run or passed, the original AI tries first without a handoff. If it fails again, the next fix goes to the highest-ranked other AI.
  - If tests failed, the first fix already goes to another AI.
  - An unmet review finding is specific, so the original AI fixes it once. If it is still unmet after the re-review, another AI takes over.
  - A handoff includes its reason and a **handoff summary** of up to 1,200 characters: the end of the failing test output or a summary of the checks, the unmet reasons and the end of the previous AI's last report.
  - The current AI keeps the fix if switching is off or no other AI has permission and quota and is not paused. The assignee changes at most once per task, and later fixes stay within the same limits. Task details show the reason for a handoff.
- **Follow-up corrections** skip the AI that did the last development or fix step of the earlier result, unless you choose an AI yourself. If it is the only one available, it gets the task.
- **Pushing** has three conditions: no unresolved **Unmet** verdict, a review of a risky task by an AI other than its developer, and one more confirmation for an **Unverified** change. A review of a risky task does not count if everything is **Unconfirmed** or its verdict cannot be read. Earlier **Unmet** items stay open when you continue a task, until a new review confirms each one. Applying to your own files follows [Apply a result](#apply-a-result) instead.
- **Multi-LLM Discuss** has up to four AIs (two in Lean) give opinions and respond to each other, and one AI writes the conclusion.
  - Participants may read and search a copy of the project and cite code as file:line. They do not edit files, install packages, use the network or run tests, builds or servers. They rate each other's opinions from 1 to 5, which has a small effect on routing similar work. Taking part does not count as a success in itself.
  - With two or more opinions in round 1, the discussion goes on to rebuttal and consensus and ends as **Done**. With none, it ends as **Stopped**. If other AIs dropped out and only one opinion is left, it ends as **Needs review**, and the task note says so with the missing AIs and their reasons (quota reserve, limit reached, sign-in required, permission denied, timeout or failure). If only one AI took part from the start, it ends as **Done** with the same note.
- **Splitting and parallel work** starts in **Parallel** mode, when an Auto request asks for it ("in parallel", ‘병렬’, ‘동시에 진행’) or when an Auto request is complex. A word that only describes the data, such as ‘동시에’ in "items that can be placed at the same time", does not count.
  - A request is complex if it has 220 characters or more, two or more list items, several files, different areas such as backend and UI, or several actions in a stated order. With one target file and no list or ordering words, the length limit is 400 characters. Test files and adding tests do not count as a separate file or area.
  - With two or more CLIs available, a planning model splits the work into two to five tasks with their dependencies. A Git checkpoint is made after each prerequisite, and independent tasks at the same stage run in separate worktrees before their patches are combined. Work that cannot be split or has circular dependencies runs in order.
  - Split tasks (lanes) may edit the same file in different places. If two lanes change the same part differently, or a lane fails, the task stops as **Merge on hold** and every lane folder is kept. Task details list the conflicting files and each lane's changed files and folder.
- **Lane reviews** run when a task that gets a cross-review is split. As soon as a lane's development ends, an AI that did not develop it reviews it while the other lanes go on. Idle AIs are picked first, within the usual concurrency and reserve limits.
  - **Unmet** findings are fixed inside the lane and re-checked by the same reviewer. [Work depth](work-depth.md#work-depth) sets how many fixes are allowed. Findings still open go to the review of the merged result, and pushing stays blocked until they are resolved.
  - If no other AI is available, or limits or errors get in the way, the lane goes on unreviewed and records why. The task does not stop.
  - Once every lane passes, the review of the merged result covers only conflicts, interface mismatches and missing connections between lanes. If a lane was skipped or still has unmet or unconfirmed items, it covers everything.
  - **Lean** skips lane reviews to save calls and reviews only the merged result. At other depths, each lane adds at least one review call.
  - Task details and `node bridge.mjs status` show each lane's reviewer and result; `status` prints them in Korean. For routing, a lane that needed a fix counts as rework for its developer, and a finding resolved by a fix counts as a good result for its reviewer.
- **Choosing an AI yourself** gives the first step to that CLI, ahead of its [quota reserve](quota.md#quota-reserves).
  - If an automatic run hits an expired sign-in or a usage limit, the next possible CLI takes over. An ordinary failure is reassigned once when another tool is available. Tools below the reserve in effect now stay out of retries too. Only if you set a lower **Fallback reserve on failure** are they used, after their limits are read again. That reserve also shrinks with the time left.
  - A denied tool permission does not count as poor model performance. In Standard and Lean, short greetings, questions about features and simple explanations use low effort by default.
  - A sign-in failure pauses automatic selection of that AI for 30 minutes. A usage limit pauses it until the reset of the window measured at 0%, or for 15 minutes when that cannot be measured. [When an AI is paused after a usage limit](quota.md#when-an-ai-is-paused-after-a-usage-limit)

### CLI commands and skills

Type `/` at the start of the message box to see the commands and skills your AI tools can run, right under the box. Phones show the same list.

- With **Auto**, the list has the commands of every AI. If you chose an AI, it has only that AI's. A command runs as a task on its AI, except a clear question starting with a command of the default LLM (with its default model and effort) answers as read-only chat. **Develop + review**, **Parallel**, **Discuss** and Talk offer no AI commands.
- Keep typing to filter. Pick with the arrow keys and Enter or Tab, by mouse or by touch, and close the list with Esc. Add what you want after the command, then send.
- With **Auto**, a request that starts with a command goes to the AI that has it. The same happens when you type the command yourself, and a line such as **This command runs on Claude.** appears under the box. This counts as choosing the AI yourself: it comes before the [quota reserve](quota.md#quota-reserves), and no other AI takes over.
- The command is put at the very start of the prompt, unchanged. Work rules and session memory follow it.

| AI | How to write it | Where the list comes from |
|---|---|---|
| Claude | `/name` | The commands and skills named by the last Claude run in this project, and the `skills` and `commands` folders in `~/.claude` and the project's `.claude` |
| Codex | `$name` | `~/.codex/skills`, and `.agents/skills` and `.codex/skills` in the project |
| Grok | `/name` | No list. With Grok chosen, what you type is passed on as it is. |
| Gemini | — | None |

- Plugin skills appear after Claude has run once in the project. Skills in the project folder appear only once they are committed, because a task's copy holds committed files only.
- Only the name and one `description` line (up to 120 characters) are taken from the folders. Settings and sign-in files are never opened.
- `/model` opens the model choice and `/clear` starts a new conversation. Neither is sent to an AI. Commands that need the terminal screen, such as `/compact` and `/config`, are not listed.
- Text that starts with a path such as `/src/app.js`, or with a word that is not in the list, is sent as an ordinary request.

### Specs and long changes in reviews

If the request gives the absolute path of a spec outside the repository, such as `/Users/me/docs/spec.md`, every AI that develops, reviews or fixes gets its content.

- Up to five text files of 64 KB or less are passed on. Files that may hold secrets, such as `.env`, SSH keys and `~/.anthias`, are not.
- Paths in requests that other people send remotely are not read.
- The content is sent to the AI services working on the task. Do not name documents that must not be sent.

For a long change, the reviewer reads the whole change from a temporary file and opens other files as needed. The temporary file is not part of the result.

### How reviews use automatic checks

A reviewing AI cannot run tests itself. So right before a cross-review, a re-review or the review of combined parallel work, the server checks the current change and tells the reviewer whether `npm test` ran, whether it passed and a short summary. Lane reviews run before the merge, so no checks run for them. If the change is the same, the earlier result is reused; after a fix, the checks run again.

- **When `npm test` passed** — An item marked **Unmet** only because the tests were not run or not confirmed becomes **Unconfirmed** and does not block applying. The review step's log in task details records how many items changed and why.
- **What still blocks** — An item stays **Unmet** if it gives any other reason, such as failing tests, a missing feature or a check on a physical device. "New tests were not added", "tests were not provided" and "missing tests" describe a gap in the result, not tests that could not run, so they stay **Unmet** too.
- **When `npm test` ran out of time** — An unmet item that only points out the timeout stays, but it does not start an automatic fix. If the review also found other problems, only those are fixed.
- **When an automatic fix after the review makes the tests pass** — If the reviewer had judged the failing version and left unmet items, it judges again with the new result.

`npm test` runs only for local tasks with the test option on, either in **Task options** or with [`ask --repair`](terminal.md#automatic-checks-and-restart-recovery-from-a-terminal). Otherwise the reviewer is told that the tests did not run, and no verdict is changed.

## Running several conversations at once

Give each conversation its own job and they run together: **one per conversation**, **three per project** and **four across the server**. Extra requests queue and start in order. Each AI handles up to **two calls** at a time across all projects. Light chat does not count toward the project limit.

- The conversation list shows what is running, queued and why, waiting for approval, needing fixes or ready to apply. **Needs attention**, behind the magnifier, shows only conversations that need you, and phones show the count on the list button.
- **Cancel queued** removes a waiting request. The server holds up to 20. A scheduled request holds up later requests in the same conversation.
- You can compare, apply, push or undo finished work while other tasks run.
- Drafts and attachments stay with their conversation.
- Ordinary remote requests, approvals and resumes do not queue when full; they explain which limit was reached. A request that needs approval can always be filed.
- After a restart, each conversation can resume its interrupted task once if automatic resume was on. Manually stopped tasks, attachments, chat, split parallel work and ordinary remote requests are excluded.

## Continue from the last result

A follow-up development request in the same conversation starts from the earlier unapplied change, in a new copy. The earlier result and its review stay as they were, so you can still apply it if the follow-up fails. The new result contains both changes, so you only apply the last one.

- Open **⋯** in the message box and choose **Start fresh** to begin from your source instead.
- Unmet items and the risky flag carry over, and the AI that wrote the earlier change does not count as an independent reviewer.
- If your source has new commits, the follow-up starts from them. If they conflict, it starts from the original commit and tells you to move it later.
- Committed or undone tasks cannot be continued. New requests then start from the current commit.
- A remote device can continue only work requested from the same device or the same sign-in. The host computer and owner devices do not have this limit. [Who owns a remote task](remote.md#who-owns-a-remote-task)

## Apply a result

Each task gets a clone of the last commit under `~/.anthias`, with its remotes removed. Uncommitted edits in the original repository are not included, and nothing is applied while they remain. See [Uncommitted changes in the original repository](terminal.md#uncommitted-changes-in-the-original-repository) for the confirmation shown before an editable task is sent.

Open **What changed?** on the result card or **Details → See the changed code** to see each file’s added and deleted lines above the diff. Above **Apply**, review the original branch, file count and whether applying creates a commit.

| Button | Result |
|---|---|
| **Apply** | Changes your files only. You can undo it until you commit. |
| **Apply and commit** | Also creates a commit, without pushing. Works without a remote. Git commit hooks do not run. |
| **Push** | Commits to the current branch and pushes to `origin` when the push rules allow it. The commit stays if the push fails. |
| **Move to latest HEAD** | Appears when your source has new commits. Ports the change to a new copy and checks it again. Earlier reviews must be confirmed again. |

Nothing is applied while your source has uncommitted changes. A result with unmet items needs your confirmation on screen, and one that failed its checks cannot be applied. On a conflict, your source and the result stay untouched and the files are listed. **Ask AI to resolve conflicts** starts a task that combines both sides. It fails if conflict markers remain, and lists files that kept only one side. A patch over 8 MiB has to be checked in the work folder.

When a task finishes normally, the changed files go through git diff --check and a syntax check for JS and JSON (.js, .mjs, .cjs, .json). Symbolic links, sensitive files and large files are skipped. Without a test run, the result is **Unverified** rather than passed if there is no file to check, code such as Python or TypeScript cannot be syntax-checked, or more than 100 files changed. With the check option on for a local task, npm test runs too, and a failure is fixed once and checked again. Tests that go over the time limit (three minutes) are not fixed automatically. Tests can fail because dependencies are not installed in the copy. On macOS, these tests are isolated from Anthias's local key and control port. The quality score measures runs and checks. Passing the default checks does not guarantee that all tests pass or that the code is good.

### See how the screen changed

Before starting a screen edit, you can preview the expected look without modifying any project files:

- **Preview first** — Turn on **Preview first** in message options (**⋯**, off by default) to build a preview instead of starting the task right away. Even while it is off, if your request looks like a screen change (checked locally by code rules only — zero tokens used before you click), a single **Preview first?** button appears above the message box. Both stay hidden when the project has no `dev` script, in chat projects, and on non-owner remote sessions.
- **How it works** — Anthias asks once before running `npm run dev` and sending text visible on the current screen plus your request to an AI once (owner devices enter their confirmation PIN). It captures the first configured page (default `/`, PC and mobile), caps and trims the HTML starting in the browser, sends it once to a lightweight model at low effort with no tools or file access, sanitizes the returned CSS/HTML snippets with an allowlist (allowing `img[src]` and CSS `url()` only for static assets already loaded by the current page and blocking new relative GET requests), and overlays them in the same headless browser. Existing quota reserves, limits and usage tracking apply.
- **Proceed, retry or cancel** — The preview card shows **Now / Expected** side by side (stacked on phones), tap to enlarge, a one-line plan, tokens used, an **Expected view only — the actual result may differ** disclaimer, and **Proceed as shown · Try again · Cancel**. If the model reports that snippets cannot represent the change, only the plan and buttons appear. Proceeding starts the task once with your original request, attachments, mode and options plus the sanitized snippet as a visual reference. Cancelling or a failure keeps your original request intact and offers **Proceed anyway** on failure. Reloading or losing sign-in drops the card while restoring your request text to the message box, and if the page disappears before the AI is called the server cancels automatically without calling the AI. Preview images are deleted on proceed, cancel, chat deletion, after 24 hours and on server restart.

After a task finishes and changes screen files, **Screen check** on the result card shows the page before and after the task, side by side. On a narrow screen they are one above the other. Switch the size with **PC / Mobile**, and tap a picture to see it in full size. This uses no AI quota.

- **When it is automatic** — For a task sent on this computer with automatic checks on, if `package.json` has a `dev` script. Results that need review or failed their checks are included. Otherwise, or if the task was stopped on the way, there is a **Take screenshots** button, which first asks whether it may run `npm run dev`.
- **Pages to check** — Enter up to 3, separated by spaces, under **Projects → Advanced → Project settings**. If it is empty, `/` is used.
- **Turn it off** — Switch off **Settings → How AI works → Before and after screenshots**. Only this computer can change it.
- **Browser** — Chrome, Chromium or Edge is needed. It runs briefly without a window and with an empty profile, so the browser you use is not touched.
- **What cannot be taken** — Pages that need a sign-in, and fonts and images from other sites. Nothing can be taken either when the dev server does not start because dependencies are not installed. The card gives the reason in one line, and the result of the task is not affected.

## When a task stops

When a task fails, stops, runs out of time, reaches its budget or a usage limit, fails its checks or needs sign-in, the answer and task details show the **Reason** and **What you can do**. Only buttons the server would accept right now appear.

| Button | What it does |
|---|---|
| **Retry** | Starts a new task with the same request and settings. |
| **Continue** | Carries on in the same work folder. You can add instructions. |
| **Continue with new budget** | Allocates the task's budget again and carries on in the same folder. It replaces **Continue** when the budget is used up. |
| **Try another AI** | Fills in the original request and selects another AI. Check it, then send it yourself. |
| **Test connection** | Sends a short request to the AI that had the problem. Passing it lifts that AI's sign-in pause at once. It asks first because this may use quota. If Anthias cannot tell which AI to test, it opens **Settings → Connect an AI**. |

- **A missing button** means the action is not possible now. For example, **Test connection** is hidden while another task runs, and **Continue** is hidden once the result is applied.
- **Reasons are short sentences.** When an error occurs during a task, the stack trace, file paths, addresses and secrets are removed before it is saved. Unfamiliar system errors become a general message, so check the terminal or log of the server for details.
- **Tests that ran out of time** — When the checks failed because of a timeout, task details say so. The code may be fine, so Anthias does not try to fix it. [Time limit](terminal.md#automatic-checks-and-restart-recovery-from-a-terminal)
- For alerts and remote screens, see [Why a task stopped, on remote devices](remote.md#why-a-task-stopped-on-remote-devices).

## Whether a request was received

A banner appears at the top of the screen when a request sent from this browser may not have reached the server. You can tell whether an earlier request was received even if the connection dropped before the answer, you opened a new tab or you had to sign in again.

Sent messages and their progress already show in the chat, so the banner appears only for **Not received** or **Unknown**. Routine states such as sending, received, running, done, failed and cancelled stay out of it. The table below lists every state the server reports.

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
- **Who can check** — A remote device can check only the requests it sent. [Differences on remote devices](remote.md#after-a-connection-is-lost)

## Stopping and automatic resume

**Stop** ends the running CLI. **Continue** in Details (**Fix it again** or **Continue task** for a finished task) carries on in the same folder. A task that was already applied, or a parallel or DAG task with a conflict, cannot be resumed. Tokens and cost are checked between finished calls, so a call in progress and parallel requests can go over the budget. If usage is missing, later steps of a task with a budget are held. Resuming after a stop or a reached budget starts with a new budget.

While the browser is open and allowed to notify you, **Enable notifications** tells you about status changes. Open the history to see the time of each step and the events the CLI reports.

To start the local server automatically when you log in to macOS, stop the server you started with npm start and run:

```sh
python3 install-login.py
```

The remote access tunnel [keeps running](remote.md#turn-on-remote-access) across server restarts. When the server starts again, local tasks with automatic resume on continue once per conversation in their existing folder. Tasks over the limit start as places free up, and the queue is kept. Tasks you stopped yourself, tasks with attachments, light chat, parallel and DAG worktree tasks and ordinary remote requests do not resume. Turn automatic resume off for work that would be risky to run twice.

Copies for new tasks use a short path under `~/.anthias/work/`. Existing copies continue where they are. A Git clone does not guarantee security isolation, so use it only for requests and repositories you trust. Requests and code can be sent to the provider of the selected model. Task history and copies stay on this computer.
