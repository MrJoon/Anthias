# Session memory and context

[Contents](README.en.md) · [한국어](session-memory.md) · How to use it: [Session memory](../guide/memory.md)

## Purpose

Pass on goals and decisions in brief so that any AI can continue a conversation, without spending tokens on unrelated history.

## Current behavior

| Decision | When | Chat and Discuss | Development | Related older turns |
|---|---|---:|---:|---:|
| Continue | The request refers back, or at least 60% of its keywords overlap | 3,500 characters | 2,200 characters | Up to 4 |
| Normal | Everything else, including a first request or fewer than 2 keywords | 2,200 characters | 1,400 characters | Up to 2 |
| New topic | Nothing refers back and at most 10% overlaps | Goal and marker | Goal and marker | None |

- Overlap is measured against the goal, the last 3 turns and open issues. A request right after a Talk is never treated as a new topic.
- When the topic changes, the earlier one is kept as a summary, up to 8 per conversation. If a later request matches, the closest summary is sent.
- Up to 12 decisions, 8 issues and 24 recent turns are stored. Repository information is limited to 3,500 characters.
- Strings that look like keys and home folder paths are masked.
- Turns from `ask` and `sync` through the bridge on this computer store the names of the calling app and agent (`client`), up to 32 characters each. Values sent by remote requests or devices are dropped.
- **Export chat history** includes only local memory. On import, if a conversation has the same name, its memory stays and the import is added as `name (가져옴)`.
- Registering a folder brings in finished tasks and local memory from other Anthias data folders on the same computer (`~/.anthias/<base64url of the start folder>/`) by the same rules, for projects with the same real path. Only `projects.json`, `jobs.json` and `session-memory.json` are read, and nothing is written. Only data folders whose `projects.json` can be read count. If the name of one points to the registered folder, its default project is included. A damaged `jobs.json` does not keep the session memory from coming in, and the limit of 5,000 for imported files does not apply.
- Claude Code and Codex chats (`linked`) of a project whose user agreed appear in the task list only, not in session memory. A new request in such a chat may receive its recent text as context, like in any other chat.
  - One session of the tool is one chat. Claude Code sessions are told apart by `sessionId` and Codex sessions by `session_meta.payload.id`, so a session in several files is not split, and copied lines appear once.
  - They are stored in `linked-chats/` in the data folder, one file per chat, and not in `jobs.json`. Saving a task then does not write these chats again.
  - The folder, the session and the position read in each file are stored in `linked-chats.json`. Only what was added is read, also after a restart. The model is saved per session and carries over to answers in later files.
  - Registration detection and each round of following logs handle up to 200 files and folders and 4 MiB across both tools. Registration reports a partial search when it reaches a limit. Following continues in the next round. List scans and offset writes run in batches.
  - macOS and Windows watch the folders. Elsewhere, or if watching fails, they are checked every 10 seconds. While watching, files changed within a day are also checked every 10 seconds, and all files every minute.
  - All existing chats are read, latest first, and none are removed because of their number. A request keeps 4,000 characters and an answer its last 12,000. The same limits apply to lines over 4 MiB. An attachment alone creates no request. Its answer goes to the preceding request if there is one. The first user text starts the chat. A sidechain line can identify the folder, but its text is skipped.
  - History files keep the tool, session ID and zero-based turn number. A project shows a matching turn only once. Removing linked chats deletes only jobs marked as linked.
  - If Orca has at least one Claude Code or Codex tab of the project, the list shows only the chats open as tabs in Orca. The others are hidden, not deleted, and **Show N chats closed in Orca** at the end of the list brings them up. Without Orca, or without tabs of the project, all are shown. A chat with a task sent from Anthias and the chat on screen are never hidden.
    - `orca agent list` and `orca agent read` run without a shell, for up to 10 seconds each. If `orca` is not on PATH, macOS uses the one inside the app. Orca's private databases are not read. Only projects with linked chats are checked, every minute and, at least 10 seconds apart, when chats change.
    - The path in a tab's `worktreeId` must be the project folder or inside it. A `folder:` ID has no path and is ignored.
    - Orca's session IDs differ from those of the tools. The first 200 characters of each message among a tab's 20 newest entries are therefore compared with the 40 newest requests of each chat of the same tool. A tab gets one chat: the one with the most matches, then the newest. The compared text is never stored or logged.
    - If a command fails or Orca returns only part of the list (`truncated`), the previous result stays, and without one all chats are shown. `/state` carries the result as `orcaTabs` (`{orca:true,open:[chat IDs]}`), for the owner's screens only.
  - Files that cannot be read are skipped, and `linkedProblems` in `/state` gives their number.
- Local and remote requests have separate memories. Remote devices see only how many characters were sent.

## Agreed decisions and reasons

| Date | Decision | Reason | Source |
|---|---|---|---|
| 2026-12-16 | Pass session memory on as a short summary | No reason on record | `35f27b5` |
| 2026-12-26 | Send more for follow-ups and less for new topics | Earlier context was sent even after a topic change, and never grew for a follow-up | `53c1245` |
| 2026-12-31 | For a project open in Orca, list only the Claude Code and Codex chats open as tabs there, instead of all existing chats | Past and `/clear`'d sessions flooded the list | Approved by the user |

There is **no reason on record** for the overlap thresholds (60%, 10%) or the character limits.

## What must not change

- What is sent always has a limit.
- Strings that look like credentials are not stored.
- Local memory is never mixed into remote requests.
- The token usage reader in docs/spec/usage.md is separate and unchanged: it reads only model ids, token counts and times, never message text.
- Claude Code and Codex chats are not brought in before the user agrees (registration reads through the first newline of each log to check the folder), nothing is written to their folders, and people with remote access never see them.
- Existing session memory files stay readable without conversion.

## Related code

- [session-memory.js](../../server/memory/session-memory.js) — decision, limits and summaries
- [history.js](../../server/projects/history.js), [earlier-history.js](../../server/projects/earlier-history.js), [linked-chats.js](../../server/projects/linked-chats.js), [orca-tabs.js](../../server/projects/orca-tabs.js) — chat history files, earlier chats on the same computer, chats from other tools, tabs open in Orca
- [memory.js](../../server/memory/memory.js) — shared project memory and repository information
- [server/state.js](../../server/state.js), [server/routes/state.js](../../server/routes/state.js) — adds context to requests and serves the memory endpoints

## Related tests

- [session-memory.test.js](../../test/session-memory.test.js), [context-delivery.test.js](../../test/context-delivery.test.js), [context-info-ui.test.js](../../test/context-info-ui.test.js)
- [history.test.js](../../test/history.test.js), [linked-chats.test.js](../../test/linked-chats.test.js), [orca-tabs.test.js](../../test/orca-tabs.test.js)
- [memory.test.js](../../test/memory.test.js), [memory-advanced.test.js](../../test/memory-advanced.test.js), [talk-critique-memory.test.js](../../test/talk-critique-memory.test.js)

## Not yet verified

- How accurately follow-ups and new topics are told apart in real conversations. Only mock tests have confirmed this.
