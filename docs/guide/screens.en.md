# Screens

[Guide contents](../guide-en.md) · [한국어](screens.md)

What the main screens do, the guide shown on first run and features that are easy to miss.

## Find your way around

Select **EN** at the top of the screen to use English. Some messages from checks and reviews still appear in Korean.

| Label | What it does |
|---|---|
| New chat | Start a conversation. Enter sends a request. Shift+Enter adds a line. |
| Chat / Task | Chat with your selected AI or ask an agent to work on files. |
| Talk | Switch on **Talk** next to the message box and what you send, files included, becomes an open discussion between several AIs. You can also type `/토의 <topic>`, or `/검토` for an adversarial review. Works on any device that can request tasks, even without a default chat AI. [Details](talk.en.md#talk) |
| Details | See the outcome, final answer, review verdicts and checks first. Steps, logs and technical details are folded below. |
| Recent chats | Select a conversation. Use Ctrl+K or Command+K to search. |
| Projects → Create project | Create a project by name. On remote devices, the host controls whether creation is blocked, requires approval or runs immediately. Temporary request keys require host approval to switch. Owner keys can switch directly. |
| Projects → Add existing folder | Open an existing Git project with at least one commit. Each tab and owner phone can view a different project. Temporary keys and webhooks follow the project marked **Use for remote access**; changing that one expires current keys. |
| Dashboard | See recorded tokens, estimated API costs, last quota check time and pause notices (showing the cause window and end time or recheck state for usage-limit pauses, or retry times otherwise). Account quota can include other apps. AIs with a reserve show your setting and the [reserve in effect now](quota.en.md#quota-reserves), such as `Reserve 30% · now 2%`. Small print on each AI's card shows its [learning records and development tier](routing.en.md#routing-with-few-records). |
| Settings → Quick start | Reopen the welcome guide. |

## First-run guide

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
