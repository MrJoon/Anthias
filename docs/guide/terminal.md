# Use it from a terminal

[Guide contents](../guide.md) · [한국어](terminal.ko.md)

For developers and automation. Other AI coding tools such as Claude Code or Codex can hand work to Anthias while its server is running. Run `node <Anthias folder>/bridge.mjs …` inside a registered project to use that project. Elsewhere, add `--project <name or path>`; without it, the remote access project is used.

| Command | Purpose |
|---|---|
| `node bridge.mjs open` | Open this computer's browser already signed in. |
| `node bridge.mjs ask --mode Auto "request"` | Run a task in the current folder's project and wait for the result. Also accepts `Review`, `Discuss`, `Chat` and `Talk`. It waits 180 seconds by default; add `--timeout 1800` for long tasks. |
| `node bridge.mjs ask --mode Talk [--talk-style opinions\|critique] [--talk-level auto\|light\|balanced\|deep] "topic"` | Start an open discussion, or challenge a recent answer (chat, Talk consensus or task). [Details](talk.md#start-one-from-a-terminal) |
| `node bridge.mjs ask --continue "request"` | Continue from the last result in the same conversation. |
| `node bridge.mjs ask --ignore-reserve [name,...] "request"` | Ignore the [quota reserves](quota.md#quota-reserves) of the named AIs for this task only. Without names, it covers every available AI. |
| `node bridge.mjs ask --reserve-on-limit "request"` | If quota keeps the request from starting, schedule this one request after the reset instead of refusing it. It applies whatever **When quota runs out** is set to. [Details](quota.md#when-quota-runs-out) |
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
| `node bridge.mjs ask --client "Cursor/Cursor Agent" "request"` | Label which tool sent the request. See [Which tool sent it](#which-tool-sent-it). |
| `node bridge.mjs restart [--wait minutes] [--now] [--cancel]` | Restart the server once the tasks in progress finish, and wait until it is back. [Details](#restart-the-server-safely) |

Separate AI names with commas, as in `--ignore-reserve Codex,Grok "request"`. Upper and lower case are treated the same. The next argument is read as names only if it is a list made up entirely of AI names; otherwise it is taken as the request. If the request itself is just an AI name, attach the names with `=`, as in `--ignore-reserve=Codex "request"`, or put `--` before the request. If a name is not available, no task is created and the available names are listed.

## Which tool sent it

`ask` and `sync` record two short labels: the app (`Orca`, `Cursor`, `VS Code`, `JetBrains`, `Warp` or `Terminal`) and the agent (`Claude Code`, `Codex`, `Cursor Agent`, `Gemini CLI`, or empty). The bridge reads only those labels from the environment. It never sends tokens, paths or IDs.

The conversation badge and task details show `Orca · Claude Code`, `Cursor · Cursor Agent` or `Terminal · Codex`. Older tasks without a client label still show **Orca sync**. `node bridge.mjs sessions` and `status` print the same label.

To set the labels yourself, add `--client "<app>[/<agent>]"` or set `ANTHIAS_CLIENT`. The flag wins over the environment variable, and both win over automatic detection.

`grade` finds a task in any project by its ID and works only on the host computer. The task must be finished and have a completed development step. Grading again replaces the earlier grade, and continuing the same task with new work clears it. AI tools started by Anthias cannot grade tasks through the bridge.

`apply` needs a clean working tree at the commit where the task started and no unmet items. It tells you why when it refuses. AI tools started by Anthias cannot use the bridge to start more tasks. `sync --work <type> --result pass|fail` records the result of work you did yourself for routing, at half weight because it is self-reported. Synced records are not counted as usage. `node bridge.mjs --help` lists every option.

If quota keeps a request from starting, `ask` prints the reason, when the AI can be used again and the other AIs on stderr, and ends with exit code `1`. If the request is scheduled, by `--reserve-on-limit` or the **Schedule automatically** setting, it prints the task ID, the scheduled time and the `wait` and `cancel` commands, then ends with `0` without waiting for the result.

## When the wait times out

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
- **When AIs were skipped** — For each AI skipped due to a quota reserve, expired sign-in, exhausted quota, pause, too little quota for a Talk, recent permission denial, being turned off or a routing policy exclusion, `status` prints one line (`빠진 AI · …`) with the reason and next step. When a usage-limit pause has a known cause window, it shows the window and end time (or `재확인 필요` while rechecking); when a reset or resume time falls on another day, it includes the date. [Reasons and next steps](quota.md#reasons-an-ai-was-skipped)

With `--json`, the reason is in `guidance.reason`, the next command in `command`, the web actions in `webActions`, and skipped AIs in `excluded` (with quota reserve numbers in `held`).

## Automatic checks and restart recovery from a terminal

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

## Uncommitted changes in the original repository

Each work copy starts from the last commit, so uncommitted edits in the original repository are not passed to the AI. You also cannot apply a result while those edits remain. Anthias tells you before an editable task is sent, so you do not find out only after the work has run.

- **Web** — When you send a request that can edit files, such as **Auto**, **Develop + review** or **Parallel**, and the original repository has uncommitted changes, a confirmation dialog opens. The message is **The original repository has N uncommitted changes. AI works from the last commit, and you will need to clean up before applying.** **Continue** sends the request; **Cancel** does not. On the host computer the dialog lists up to five changed paths and how many more there are. If you turn on **Don't ask again in this session** and continue, that browser tab session does not ask again. **Chat**, **Multi-LLM Discuss** and read-only requests do not ask. **Retry** and **Rerun ignoring reserve** on a finished task ask in the same way.
- **Task details** — If the original repository had uncommitted changes when the task started, one line appears: **Started with N uncommitted changes in the original repository.** File paths are not included.
- **Terminal** — Under the same conditions, `ask` writes **경고: 원본에 커밋하지 않은 변경 N개가 있습니다. AI는 마지막 커밋 기준으로 작업하고, 반영 전에 정리해야 합니다.** to stderr and still sends the request. `--quiet-dirty` turns only that warning off. Chat, Discuss and read-only requests do not warn.
- **Remote** — Remote screens and remote connections receive the change count only, without file paths. The confirmation and the warning use that count. [What remote devices see](remote.md#uncommitted-changes-on-remote-devices)

The uncommitted-change summary is cached for five seconds. Right after you commit or discard edits, the confirmation may still show the earlier count for a short time.

## Restart the server safely

Simply stopping the server cuts off every running task. `restart` schedules the restart instead, and waits for the tasks already running or queued in any project to finish first. It does not wait for tasks scheduled to start after the deadline.

> [!IMPORTANT]
> The desktop app starts its own server again. A standalone server needs a supervisor such as launchd. On macOS, stop any server started with `npm start`, then run `python3 install-login.py` in the Anthias folder to have launchd start the server at login and keep it running. A server started with `npm start` or the launcher stays off until you start it yourself.

| Command | What it does |
|---|---|
| `node bridge.mjs restart` | Waits up to 30 minutes, then restarts. |
| `node bridge.mjs restart --wait 60` | Sets how long to wait, from 1 to 120 minutes. |
| `node bridge.mjs restart --now` | Restarts right away. Running tasks are stopped. Run it on the host computer: a remote owner device needs a [confirmation password](remote.md#server-restarts-and-remote-devices), which this command cannot send. |
| `node bridge.mjs restart --cancel` | Cancels the scheduled restart. Tasks held back for it can start right away. |

- **When the time runs out, tasks still running are stopped** and the server restarts. Tasks with automatic resume (`--recover`) continue once if they [qualify](#automatic-checks-and-restart-recovery-from-a-terminal), and queued tasks stay in the queue.
- **Tasks and chat messages you send in the meantime start after the restart.** They wait in the queue until then. Approve, resume or move a task to the latest source after the restart. You can still review, apply and commit changes while a restart is scheduled.
- **Tasks set to start later count only if they start before the deadline.** A task scheduled for after the deadline is not waited for or included in the number of tasks left. It stays in the queue and starts at its set time after the restart. Changing the deadline decides this again. Requests waiting for approval are not waited for either and stay as they are.
- **Tasks waiting for a quota reset are not waited for.** They stay in the queue and [keep checking](quota.md#when-quota-runs-out) after the restart.
- **Work that is not in the task list is not waited for.** Preview servers and design drafts stop on restart. The desktop app keeps its tunnel running. A standalone server stops its tunnel.
- **The last task's usage is saved before the server stops.** If the reading does not finish, the server waits about 6.5 seconds at most.
- **Scheduling again only changes the deadline.** Tasks sent after you first scheduled the restart still start after it, even with a later deadline.
- **A banner appears on the web and remote screens.** It shows how many tasks are left and the latest time of the restart, with a **Cancel restart** button on the host computer and owner devices. You can schedule a restart only from a terminal. [Remote permissions](remote.md#server-restarts-and-remote-devices)

The command waits until the server answers again. Interrupting it does not cancel the restart; use `--cancel` for that. Exit codes are 0 when done, 1 if the restart was cancelled elsewhere or refused, 2 for incorrect usage, and 3 if the server is not back two minutes after the deadline. AI tools started by Anthias cannot use this command. If you updated from a version without this feature, restart the server yourself the first time.
