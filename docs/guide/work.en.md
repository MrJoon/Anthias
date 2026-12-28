# Running and applying work

[Guide contents](../guide-en.md) · [한국어](work.md) · Design and decisions: [Cross-review](../spec/cross-review.en.md), [Multi-LLM Discuss](../spec/discuss.en.md)

From requesting a task and continuing it to checking the review and applying the result.

## Review, checks and pushing

Choose how a task runs from **Task options**, opened from the model label in the message box.

| Mode | What happens |
|---|---|
| Auto | Anthias picks an AI. When a second AI is available, [Work depth](work-depth.en.md#work-depth) and difficulty determine which tasks it reviews. |
| Develop + review | One AI builds and another judges each requirement as met, unmet or unconfirmed. Unmet items get automatic fixes and re-reviews by the same reviewer according to Work depth (risky-only 1 in Lean, 1 in Standard, up to 2 in Thorough). |
| Parallel | A plan splits the work into two to five tasks and combines the changes. |
| Multi-LLM Discuss | Up to four AIs (up to two in Lean) give opinions, respond to each other and settle on a conclusion. Participants may read and search a copy of the project to back their claims with file:line references. They do not edit files, install packages, use the network or run tests, builds or servers. Two or more first-round opinions continue to rebuttal and consensus as usual (and zero opinions end as **Stopped**). If only one opinion comes back because other AIs were missing, the task ends as **Needs review** instead of **Done** and notes the solo opinion with the missing AIs and their reasons (quota reserve, limit reached, sign-in required, permission denied, timeout or failure). If only one AI was eligible with none missing, it still ends as **Done** with the solo-opinion note. |

Automatic repair assignment depends on the failure type. When verification fails with syntax errors only (and project tests did not fail), the original AI tries the first fix without a handoff; if verification fails again, the next repair goes to the highest-ranked eligible alternative. When tests fail, the first repair goes directly to another eligible AI. Tests that ran out of time do not start a repair. When a cross-review finds unmet requirements, the original AI fixes them once and the second round goes to another AI. On handoff, Anthias passes the reason along with a handoff summary (up to 1,200 characters) containing the tail of the failing test output or verification summary, unmet review reasons and the tail of the previous AI's last report. The current AI handles the repair if switching is disabled or all alternatives are excluded, out of quota or paused. Automatic repairs can change assignees once per task. Any remaining passes go to the new assignee within the existing limits. The task details show the reason for the switch.

When you continue a result to ask for a correction and leave the AI assignment automatic, Anthias skips the previous result's last developer or fixer if another AI is available.

Anthias blocks a push while an item is unmet or when a risky task has no independent review. A review in which nothing could be confirmed does not count. Unmet items stay open when you continue the task, until a new review confirms each one. **Unverified** means no tests ran and some changes could not be syntax-checked: no supported file, code such as Python or TypeScript, or more than 100 files, so pushing asks you to confirm once more. Completed tasks with unmet review items appear as **Needs fixes** and unverified ones as **Unverified** across chat, recent status, task details and notifications. The approval inbox and task details explain that approval runs the AI in a separate working copy. Details also explain when approval has to wait and summarize up to three unconfirmed review items. Applying to your own files follows the rules in [Apply a result](#apply-a-result).

**Auto** also plans and splits a request when you ask for parallel work or the request is complex: 220 characters or more, two or more list items, several files, different areas such as backend and UI, or several actions in a stated order ("step by step", "after that"). If it names one target file and has no list or ordering words, the length limit is 400 characters. Test files and adding tests do not count as a separate file or area. A word that only describes the data, such as "동시에" in "items that can be placed at the same time", does not count as asking for parallel work.

When a task that gets a cross-review is split, **each lane is reviewed too**. As soon as a lane's development ends, an AI that did not develop it reviews it while the other lanes go on. Idle AIs are picked first, and the usual concurrency and reserve limits apply.

- Unmet findings are fixed inside the lane and re-checked by the same reviewer. [Work depth](work-depth.en.md#work-depth) sets how many fixes are allowed. Findings still open go to the review of the merged result, and pushing stays blocked until they are resolved.
- If no other AI is available, or limits or errors get in the way, the lane goes on unreviewed and records why. The task does not stop.
- Once every lane passes, the review of the merged result covers only conflicts, interface mismatches and missing connections between lanes. If a lane was skipped or still has unmet or unconfirmed items, it covers everything.
- **Lean** skips lane reviews to save calls and reviews only the merged result. At other depths, each lane adds at least one review call.
- Task details and `node bridge.mjs status` show each lane's reviewer and result; `status` prints them in Korean. For routing, a lane that needed a fix counts as rework for its developer, and a finding resolved by a fix counts as a good result for its reviewer.

Split tasks (lanes) may edit the same file as long as the edits are in different places. If two lanes change the same part differently, or a lane fails, the task stops as **Merge on hold** and every lane folder is kept. Task details list the conflicting files and each lane's changed files and folder.

Routing learns from how your tasks turn out. Rating a completed step **Helpful** or **Needs work** is optional, and a rating overrides the reaction read from your conversation. If a reaction was misread, you can [correct it in task details](reactions.en.md#check-and-correct-a-reaction). If you do not rate, routing uses whether you applied or undid the change, test results, unmet items and the reaction in your next message at half weight. Sign-in, permission, command option and network failures do not count against an AI. In discussions, participants rate each other and those scores have a small effect on similar work.

Automatic checks cannot tell whether you were happy with a result, so routing also learns from two more signals. Both apply to the AI and the model that did the last development or fix step.

- **Reactions in conversation** — Routing reads whether you were satisfied with a result from the request or chat message that follows it. See [Reading reactions from conversation](reactions.en.md#reading-reactions-from-conversation) for the rules.
- **Outside checks** — If you checked a result yourself or with another test suite, record it with `node bridge.mjs grade <task ID> --result pass|fail`. A fail counts as a failure and a pass as a strong success. A grade takes priority over reactions in conversation, undo and Anthias's own test results.

Routing statistics keep only counts and scores, never your requests or notes.

### How reviews use automatic checks

A reviewing AI cannot run tests itself. So right before a cross-review, a re-review or the review of combined parallel work, the server checks the current change and tells the reviewer whether `npm test` ran, whether it passed and a short summary. Lane reviews run before the merge, so no checks run for them. If the change is the same, the earlier result is reused; after a fix, the checks run again.

- **When `npm test` passed** — An item marked **Unmet** only because the tests were not run or not confirmed becomes **Unconfirmed** and does not block applying. The review step's log in task details records how many items changed and why.
- **What still blocks** — An item stays **Unmet** if it gives any other reason, such as failing tests, a missing feature or a check on a physical device. "New tests were not added", "tests were not provided" and "missing tests" describe a gap in the result, not tests that could not run, so they stay **Unmet** too.
- **When `npm test` ran out of time** — An unmet item that only points out the timeout stays, but it does not start an automatic fix. If the review also found other problems, only those are fixed.
- **When an automatic fix after the review makes the tests pass** — If the reviewer had judged the failing version and left unmet items, it judges again with the new result.

`npm test` runs only for local tasks with the test option on, either in **Task options** or with [`ask --repair`](terminal.en.md#automatic-checks-and-restart-recovery-from-a-terminal). Otherwise the reviewer is told that the tests did not run, and no verdict is changed.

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
- A remote device can continue only work requested from the same device or the same sign-in. The host computer and owner devices do not have this limit. [Who owns a remote task](remote.en.md#who-owns-a-remote-task)

## Apply a result

Each copy starts from the last commit. Uncommitted edits in the original repository are not included, and nothing is applied while they remain. See [Uncommitted changes in the original repository](terminal.en.md#uncommitted-changes-in-the-original-repository) for the confirmation shown before an editable task is sent.

Open **Details → Compare changes** to see each file’s added and deleted lines above the diff. Above **Apply**, review the original branch, file count and whether applying creates a commit.

| Button | Result |
|---|---|
| **Apply** | Changes your files only. You can undo it until you commit. |
| **Apply and commit** | Also creates a commit, without pushing. Works without a remote. Git commit hooks do not run. |
| **Push** | Commits to the current branch and pushes to `origin` when the push rules allow it. The commit stays if the push fails. |
| **Move to latest HEAD** | Appears when your source has new commits. Ports the change to a new copy and checks it again. Earlier reviews must be confirmed again. |

Nothing is applied while your source has uncommitted changes. A result with unmet items needs your confirmation on screen, and one that failed its checks cannot be applied. On a conflict, your source and the result stay untouched and the files are listed. **Ask AI to resolve conflicts** starts a task that combines both sides. It fails if conflict markers remain, and lists files that kept only one side.

## When a task stops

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
- **Tests that ran out of time** — When the checks failed because of a timeout, task details say so. The code may be fine, so Anthias does not try to fix it. [Time limit](terminal.en.md#automatic-checks-and-restart-recovery-from-a-terminal)
- For alerts and remote screens, see [Why a task stopped, on remote devices](remote.en.md#why-a-task-stopped-on-remote-devices).

## Whether a request was received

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
- **Who can check** — A remote device can check only the requests it sent. [Differences on remote devices](remote.en.md#after-a-connection-is-lost)
