# Screens

[Guide contents](../guide.md) · [한국어](screens.ko.md)

What the conversation screen does, the guide shown on first run and features that are easy to miss.

## Conversation screen

The tabs at the top, **Chat · Dashboard · Projects · Settings**, switch screens. On a phone the same tabs are at the bottom. On a computer the top right shows how many AIs are connected and the project name; select the name to open **Projects**. The conversation list is only on **Chat**.

Start right away with **Start something new** at the top of the conversation list, or pick a conversation in the list below it. The first request becomes its title. Remaining quota and **Records on this PC** are under **Dashboard**, project cards and Git tools under **Projects**, and five grouped sections (**Connect an AI · How AI works · Phone access & alerts · Display & language · Advanced**) under **Settings**. Select **EN / KO** at the top (on a computer) to change the language, or choose **Automatic**, **English** or **한국어** under **Settings → Display & language → Language**. The detailed text of checks and reviews can still appear in Korean.

- **Send** — On a computer, Enter sends and Shift+Enter adds a line. **＋** attaches files or photos.
- **Find and manage chats** — The magnifier next to **Start something new** opens the project picker, search, chat management and **Needs attention**. Command+K or Ctrl+K goes straight to the search. It covers conversation titles and requests. **Show more** unfolds a long request.
- **Automatic routing and Debate mode** — When **Debate mode** above the message box is off, Anthias decides for each message whether it is a question for your default LLM (read-only chat, no file changes) or a task to create, edit or run things. When unsure it prefers chat; a follow-up such as "do it" after a chat answer becomes a task. Without a default LLM, or over remote access, every message runs as a task. Picking an AI in options (**⋯**) or starting with a `/` command runs as a task on that AI, except a clear question for the default LLM with its default model and effort. The **Send** button's tooltip and screen-reader label (**Send question**, **Start task**, and so on) show what will happen before you send.
- **Task options** — Select **⋯** in the message box to open them. Choose whether to continue from the last result or start fresh, how a task runs, templates, schedules, budgets and model choices.
- **Debate mode (Talk)** — Turn on the **Debate mode** switch above the message box, and what you send, files included, becomes a [Talk](talk.md#talk) between several AIs. While a Talk runs the switch stays on and your messages join it; turning it off applies once the Talk ends. You can also type `/토의 <topic>` or `/검토`. It works on any device that can request tasks, even without a default chat AI.
- **On a phone** — The arrow at the top left opens the conversation list. The tabs at the bottom keep working while the list is open, and hide while the on-screen keyboard is up. Swipe the top of the options window down to close it.

If the original repository has uncommitted changes, a confirmation opens before a task that can edit files is sent. See [Uncommitted changes in the original repository](terminal.md#uncommitted-changes-in-the-original-repository).

### Dashboard, Projects and Settings

These screens show what you look at most first and fold the rest into one line each. Select a line with **Details** to open it in place.

- **Dashboard** — Starts with four quota cards, one per AI, and **Records on this PC**. Running tasks, this week, notifications, cost and success statistics, the 24-hour quota trend and logs are in the rows below. [Reading the dashboard](quota.md#reading-the-dashboard)
- **Projects** — Shows the project in use and cards for the others. **Work copies for AIs** and **Advanced** are in the rows below; the file explorer and developer tools are inside **Advanced**. [Projects](projects.md)
- **Settings** — Choose a group on the left. Under **Connect an AI**, turn each AI on or off; an AI that needs a sign-in shows **Connect**. **Refresh**, connection tests, the default LLM and the preferred AI by task are under **More**. **AI tools** shows the versions of the installed CLIs and [updates them](routing.md#update-the-ai-tools).

### Status in the conversation list

Under each title, one plain line says what is happening. **Needs fixes** and **Unverified** also show their name. A conversation with nothing left to do says **Applied** or **Answered** and when.

| What the list says | Status | Meaning |
|---|---|---|
| **AI at work** | Running | The AI doing it is named next to it. |
| **AIs are talking it over** | Running | A Talk or Multi-LLM Discuss is in progress. |
| **Approve to start** | Awaiting approval | It starts once you approve it. Devices that can only send requests see **Waiting for approval**. |
| **N things left to fix** | Needs fixes | The review found N **Unmet** items. |
| **Your turn to check** | Ready to apply | You can review the changes and apply them. |
| **Could not finish** | Failed, Checks failed | Open the details to see why. |
| A reason such as **Tests not run** | Unverified | The actual reason it could not be checked. |

**Queued** and **Needs review** show only the status. A conversation with nothing to report shows the start of its latest answer.

### Result card

When a task that edits files ends, its answer appears as a result card. The steps **Request → AI work and review → Your check** stand above it. The card has the request, one line about the result, the AI's answer, what was checked, and the buttons. **AIs that took part**, next to the card, says what each AI did; on narrow screens it is below the card.

| Result line | Main button | Other buttons |
|---|---|---|
| **All done. Check it and apply** | **Apply** | **What changed?**, **Fix it again** |
| **N things left to fix** | **Fix it again** | **Apply**, **What changed?** |
| **Could not finish** | The buttons under **What you can do**, or **Continue task** when there are none | **What changed?** if files changed |
| **Approve to start** | **Review request** | None |

- **Apply** — Opens the comparison window instead of applying right away. Your files change only after you choose **Apply** there and confirm. If something is left to fix, tick the box in that window first.
- **Fix it again** — Continues in the same task folder. You can add instructions.
- **What was checked** — ✓ is confirmed, ! is something to fix and ? is for you to check. **All N tests passed** appears only when the server really ran `npm test` and it passed. The number is left out when it cannot be read and on remote screens. If there were no tests or no review by another AI, the card says so.
- Remote screens show the result without buttons. Owner devices work like the host computer. Tasks that changed no files, chats and Talks show only the answer.

### Below an answer and in Details

- **Usage** — A result card has no token count or copy button; both are in **Details**. On other answers, 32k means about 32,000 tokens; **Details** shows the exact number. A ≈ value is the difference in five-hour quota measured before and after the run. It can include other activity on the same account or reporting delays. For parallel runs, resumed tasks, quota resets or missing readings, only the confirmed tokens or the name appear.
- **Details** — Starts with the title, one line about the result and the main buttons at the top right. The approve buttons, and the **Reason** and **What you can do** of a stopped task, are there too. Below, open problems, the review, the changed files and the answer are on the left and the timeline is on the right. **‹ Back to the chat** returns to the conversation.
  - **Review by another AI** — Each item says **No problem ✓** (Met), **To fix !** (Unmet) or **Check it yourself ?** (Unconfirmed), with the reviewer's name.
  - **N changed files** — Lines added (+) and deleted (−) per file. **See the changed code** opens the diff. Remote screens do not show it.
  - **Request and answer** — The request, the final answer with a copy button, and the remaining task buttons. It is folded when there is a review or a list of changed files.
  - **Timeline** — What happened in the work, automatic tests, review and your check, and how long each took. A time that was not recorded is left out.
  - **Detailed run record and logs** — Opens from the link under the timeline: step logs, rating buttons, tokens, technical information and the execution graph. It is open for running tasks and Talks and folded otherwise.
- **Unconfirmed summary** — Up to three **Unconfirmed** verdicts are summarized without unfolding.
- **Needs fixes and Unverified** — A finished task with an **Unmet** verdict shows **Needs fixes** in the conversation, recent tasks, details and alerts. One with nothing that could be checked shows **Unverified**.
- **Approvals** — The approval inbox and details explain that an approved task runs in a separate work copy, and why something cannot be approved right now.

## First-run guide

When there is no task or chat history at all, three **Getting started** cards appear near the top of the screen.

1. **Connect an AI** — Shows which AIs are ready. **Connect** opens the connection step of the welcome window.
2. **Choose a folder** — Shows the current folder. **Choose folder** opens the project step of the welcome window.
3. **Send your first request** — **Write a request** takes you to the message box.

A note under the cards reminds you to review the changes when a task finishes. Routing learns from applying or undoing them.

On owner devices the buttons open **Settings** and **Projects** instead of the welcome window. The first card points you to Settings on the host computer and notes that owner devices can run the test themselves with the confirmation password.

**Close** is remembered in that browser, so the guide does not come back. Other browsers and devices remember it separately, and clearing the browser's site data can bring it back. It also goes away once there is any history, even if you do not close it. It appears only on the host computer and owner devices. The welcome window does not open by itself while the cards are showing. Open it with the buttons on the cards or from **Settings → Display & language → Quick start**.

## Easy-to-miss features

These already exist but are easy to overlook.

- **Rerun ignoring reserve** — When a saved reserve leaves an AI out, the reason and this button appear under the reply. It reruns that one task without the reserve. From a terminal: `node bridge.mjs ask --ignore-reserve <name>`.
- **Move to latest HEAD** — Appears in task details when the source commit moved during a task and the result can no longer be applied. It moves the change to a fresh copy and checks it again.
- **Other projects' status** — In the project list, **N running** and **N need attention** next to a name show work in progress and results to check in other projects.
- **Rating buttons are optional** — Writing "that didn't work" or "great" in your next request in the same conversation counts as a reaction to the previous result. Applying, committing or undoing it counts more.
- **Terminal commands** — `node bridge.mjs wait <task ID>` resumes waiting after a dropped connection, and `ask --continue` keeps fixing the same result. `grade <task ID> --result pass|fail` records a result you checked yourself, `apply <task ID> --accept-unmet` applies once you have checked the open items, and `restart` waits for running work before restarting the server.

## Phone screens

When the screen is 760px wide or less, buttons, menus, foldable headings and button-style links in the workspace have a touch area of at least 44×44 CSS pixels. Unconfirmed items in task details look lighter than unmet warnings.
