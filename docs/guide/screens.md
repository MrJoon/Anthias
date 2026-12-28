# Screens

[Guide contents](../guide.md) · [한국어](screens.ko.md)

What the conversation screen does, the guide shown on first run and features that are easy to miss.

## Conversation screen

Pick a conversation under **Recent chats**, or start right away with **New chat**. The first request becomes its title. Overall usage is under **Dashboard**, files and Git under **Projects**, and models and webhooks under **Settings**. Select **EN / KO** at the top to change the language, or choose **Automatic**, **English** or **한국어** under **Settings → Display and installation → Language**. Some messages from checks and reviews still appear in Korean.

- **Send** — On a computer, Enter sends and Shift+Enter adds a line. **＋** attaches files or photos.
- **Search** — Command+K or Ctrl+K searches conversation titles and requests. **Show more** unfolds a long request.
- **Chat / Task** — The current model label switches between chatting with an AI and asking an agent to work on files, and lets you choose how a task runs. Without a default chat AI, or in remote request mode, only tasks are available. **Task options** holds templates, schedules, budgets and model choices.
- **Talk** — Switch on **Talk** next to the message box and what you send, files included, becomes a [Talk](talk.md#talk) between several AIs. You can also type `/토의 <topic>` or `/검토`. It works on any device that can request tasks, even without a default chat AI.
- **On a phone** — The arrow at the top left opens the conversation list, and the tabs at the bottom switch screens. Swipe the top of the options window down to close it.

If the original repository has uncommitted changes, a confirmation opens before a task that can edit files is sent. See [Uncommitted changes in the original repository](terminal.md#uncommitted-changes-in-the-original-repository).

### Below an answer and in Details

- **Usage** — 32k means about 32,000 tokens; **Details** shows the exact number. A ≈ value is the difference in five-hour quota measured before and after the run. It can include other activity on the same account or reporting delays. For parallel runs, resumed tasks, quota resets or missing readings, only the confirmed tokens or the name appear.
- **Details** — Starts with the conclusion: status and open problems, the final answer, review verdicts and checks. Step logs and technical information are folded. Up to three **Unconfirmed** verdicts are summarized without unfolding.
- **Needs fixes and Unverified** — A finished task with an **Unmet** verdict shows **Needs fixes** in the conversation, recent tasks, details and alerts. One with nothing that could be checked shows **Unverified**.
- **Approvals** — The approval inbox and details explain that an approved task runs in a separate work copy, and why something cannot be approved right now.

## First-run guide

When there is no task or chat history at all, **Getting started** appears near the top of the screen.

1. **Test connection** — Check the AI tools you want to use in Settings. On remote devices the guide points you to Settings on the host computer and notes that owner devices can run the test themselves with the confirmation password.
2. **First request** — Type a task in the chat box and send it.
3. **Apply or undo results** — Review the change, then apply or undo it. Routing learns from either outcome.

**Close** is remembered in that browser, so the guide does not come back. Other browsers and devices remember it separately, and clearing the browser's site data can bring it back. It also goes away once there is any history, even if you do not close it. It appears only on the host computer and owner devices. The step-by-step welcome window that takes you from setup to a first task is separate; open it from **Settings → Quick start**.

## Easy-to-miss features

These already exist but are easy to overlook.

- **Rerun ignoring reserve** — When a saved reserve leaves an AI out, the reason and this button appear under the reply. It reruns that one task without the reserve. From a terminal: `node bridge.mjs ask --ignore-reserve <name>`.
- **Move to latest HEAD** — Appears in task details when the source commit moved during a task and the result can no longer be applied. It moves the change to a fresh copy and checks it again.
- **Other projects' status** — In the project list, **N running** and **N need attention** next to a name show work in progress and results to check in other projects.
- **Rating buttons are optional** — Writing "that didn't work" or "great" in your next request in the same conversation counts as a reaction to the previous result. Applying, committing or undoing it counts more.
- **Terminal commands** — `node bridge.mjs wait <task ID>` resumes waiting after a dropped connection, and `ask --continue` keeps fixing the same result. `grade <task ID> --result pass|fail` records a result you checked yourself, `apply <task ID> --accept-unmet` applies once you have checked the open items, and `restart` waits for running work before restarting the server.

## Phone screens

When the screen is 760px wide or less, buttons, menus, foldable headings and button-style links in the workspace have a touch area of at least 44×44 CSS pixels. Unconfirmed items in task details look lighter than unmet warnings.
