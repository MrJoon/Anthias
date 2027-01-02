# Interface design

[Contents](README.en.md) · [한국어](ui.md)

## Purpose

Let a first-time user see how far a task has come and what they need to check. Every screen uses the same colors and reads equally well in light and dark mode.

The interface was changed in five phases, and all five are built. [The five phases](#the-five-phases) lists what each one changed.

## Current behavior

### Shared colors

Color values appear only at the top of `public/conversation.css`. The other stylesheets refer to these names.

| Name | Used for | Light | Dark |
|---|---|---|---|
| `--canvas` | Page background | `#F3F5F7` | `#101418` |
| `--paper` | Cards and content background | `#FFFFFF` | `#1A2027` |
| `--ink` | Main text | `#1B2430` | `#E7EDF2` |
| `--quiet` | Secondary text | `#4B5563` | `#B0BAC4` |
| `--line` | Dividers and borders | `#C9D1D9` | `#3A4550` |
| `--brand` | Accent text, selection, focus | `#0F5CC8` | `#7FB2F5` |
| `--bubble` | Primary button background (white text) | `#1060D0` | `#1A6AD8` |
| `--pill` | Soft accent background | `#E7F0FD` | `#1B2D47` |
| `--ok-text` / `--ok-bg` | Completed, met | `#0C6B3C` / `#E5F3EA` | `#6FDB9A` / `#1B3829` |
| `--warn-text` / `--warn-bg` | Caution, Unverified, Needs fixes | `#8A4B00` / `#FBEFD9` | `#F0C36A` / `#3A2F18` |
| `--bad-text` / `--bad-bg` | Failed, not met | `#9B1C1C` / `#FBE9E7` | `#F0A0A0` / `#442522` |

A few helper names sit in the same place: `--mist` for light gray areas, `--on-brand` for text on a `--brand` background, `--code-*` for log and diff boxes, and `--scrim` for the shade behind dialogs.

- `--x-*`, `--st-*` and `--exp-*` are aliases of the shared colors. The dashboard uses only aliases, so it follows the theme.
- The keyboard focus ring is 2px in `--brand` in both themes.
- The exceptions are the colors that tell AIs apart (quota and usage bars, Talk speakers, badges) and the red at 20% or less.
- `public/sw.js` caches the stylesheets, so raise its cache version when the CSS changes.

### Navigation

- `#destinations` sits in the `header` and holds **Chat · Dashboard · Projects · Settings**. It is separate from the conversation list (`#rail`), so it works even while the list is `inert`.
- From left to right the header has the `Anthias` wordmark, the four tabs and one status line at the far right. The status line (`#headInfo`) reads **N AIs connected · project name**; the project name (`#headProject`) opens **Projects**. N counts the AIs that are installed, signed in and switched on. On remote devices it counts the AIs that can take work.
- While the server is reachable, `#connection` is a single dot. A problem is written out. The language button is plain text without a border. Phones hide the status line and the language button; the language is under **Settings → Display & language**.
- On a computer the header has the logo and **Anthias** at the left with the tabs right beside them. The tabs are 44px pills without icons; the selected tab has `--brand` text on a `--pill` background.
- At 760px or less they are a 56px bar fixed to the bottom. Its height is `--tabs` (56px plus the home indicator), and the page and the open list both end above it. The options sheet covers the bar, and the bar hides while the on-screen keyboard is up.
- The conversation list (`#rail`) is only on **Chat**. Dashboard, Projects, Settings and the task page use the full width, with a centered column of at most 1120px. `data-page` on `#room` and `body` names the current screen.
- The Korean tab and page title are **현황**; English keeps **Dashboard**. The internal name is still `dash`.

### Conversation list

- The primary button **Start something new** (`#fresh`) is at the top, next to a magnifier button (`#listMore`, **Find and manage chats**).
- The magnifier opens `#listTools` with the project picker, search, chat management and **Needs attention N**. Closing it clears the search and the **Needs attention** filter. ⌘K / Ctrl+K opens the search on the chat screen from any screen.
- Each item has a title and one status line. The selected one is a white card. `threadState` returns the status name (`label`) together with the plain wording (`plain`). The screen shows only the plain wording; the name stays in the tooltip and for screen readers. **Needs fixes** and **Unverified** also show their name.

| Status | Plain wording |
|---|---|
| Running | **AI at work**; for Talk and Multi-LLM Discuss, **AIs are talking it over** |
| Awaiting approval | **Approve to start**; on remote devices that sent the request, **Waiting for approval** |
| Needs fixes | **N things left to fix**, where N is the number of **Unmet** verdicts; **Some things left to fix** if they cannot be counted |
| Ready to apply | **Your turn to check** |
| Failed, Checks failed | **Could not finish** |
| Unverified | The actual reason from the check record; only the status name if there is none |

**Queued** and **Needs review** show only the status name. A conversation with nothing left to do says **Applied**, **Answered**, **Undone** or similar, with the time.

### Debate mode switch and automatic routing

`#talkStart` (`role="switch"`, `aria-checked`, label **Debate mode**) stands above `#compose` inside `#talkReady`, next to the Talk level picker (`#talkLevelPick`) and the participants line (`#talkInfo`). The former mode chips (`#modeChips`) and separate Chat / Task toggle (`#intentSwitch`, `#workIntent`, `#talkIntent`) have been removed from the interface.

- **On** — Sends the text and attachments straight into an open discussion (`opinions`). Adversarial review (`/검토`) remains available as before. While a Talk runs, the switch stays on (`aria-checked="true"`) and messages go to that Talk; toggling the switch while it runs applies once the Talk ends.
- **Off (automatic)** — `requestKind` in `public/planner.js` and `goesToChat` in `public/conversation.js` decide for each message whether it goes to chat with the default LLM (`asChat=true`, no work copy, no file edits) or becomes a routed task.
  - Questions, explanations, small talk and read-only requests go to chat; requests to create, change, fix, add, remove or run things go to work.
  - When unsure, chat is preferred so no files are changed. Follow-ups such as "그렇게 고쳐 줘", "그렇게 해 줘" or "do it" after a chat answer become work.
  - Without a usable default LLM, everything goes to work. Remote devices keep their existing behavior (always work).
  - Picking an AI in options (**⋯**) or using a `/` command runs as work on that AI, unless the classifier reads the message as a question (`'ask'`) and that AI is the default LLM with its default model and effort. Scheduled requests, attached designs and drafts opened as tasks from other screens (`anthias:task-draft`) always go to work.
  - The send button's spoken label (`aria-label`) and `title` (**Send question**, **Start task**, **Add to queue**, **Send approval request**, **Start a Talk**, **Send to the Talk**) are computed from the same decision before sending.
- The switch is hidden on devices that cannot send requests. The approval rules are unchanged.

### Message box

- `#compose` is one white box with attach (＋), the text, options (⋯, `#activeModel`) and **Send** only. Screen readers hear what **Send** will really do, such as **Send question**, **Start task** or **Add to queue**. At 374px or less it shows ↑ instead of **Send**.
- The model name is in the label and tooltip of the options button and in the options window.
- The choice between continuing from the last result and starting fresh (`#continueChoice`) is at the top of the options window (`#quickOptions`).
- Talk does not use the model and effort selects (`#modelLabel`, `#effortLabel`), so they are hidden while it is on and come back with the picked values. Choosing Grok sets the effort back to **Auto**, turns it off and shows **Grok runs with its CLI defaults** (`#cliDefaultHint`). The model select is hidden.
- While the text starts with `/` (or `$` for Codex), a list of commands (`#commandMenu`) appears under it. Each row has the command, its description and the AI's name. Whose commands are offered and where they go is described in [Automatic routing](routing.en.md#cli-commands-and-skills).
  - It is a `listbox`, and the focus stays in the message box, which names the marked row with `aria-activedescendant`. It takes the arrow keys, Enter and Tab (pick), Esc (close), mouse and touch. Keys are left alone while Korean text is being composed.
  - Enter after a name typed in full sends at once. On touch devices, where Enter starts a new line, it only completes the name.
  - When a command decides the AI of an automatic request, `#commandNote` names that AI.
  - `/model` opens the options window and `/clear` starts a new conversation, also when sent with the button.

### First run

- With no task history, `#firstRunGuide` shows three cards: **Connect an AI → Choose a folder → Send your first request**. The first two open the matching step of the existing welcome window (`#intro`). Owner devices cannot use that window, so their buttons open **Settings** and **Projects**.
- The welcome window does not open by itself while the cards are showing.
- The note that applying or undoing a result trains routing is under the cards.

### Result card

The answer of a finished development task, and of a task awaiting approval, is shown as a card. The steps stand above the card. Inside, the order is one **Request:** line, title, the AI's answer, checklist, buttons. `resultView` decides the state and `resultActions` the buttons.

| State | Title | Primary button | Others |
|---|---|---|---|
| Done with changes | **All done. Check it and apply** | Apply | What changed?, Fix it again |
| Needs fixes | **N things left to fix** | Fix it again | Apply, What changed? |
| Needs review (risky task) | **Another AI still needs to review this. Check it yourself** | Apply | Same as Done |
| Failed, stopped, limit reached, merge on hold and similar | **Could not finish** | The buttons under What you can do; Continue task when there is no guidance | What changed? if files changed |
| Awaiting approval | **Approve to start** | Review request (goes to the approve button in details) | None |
| Applied / undone | **Applied to your files** / **The change was undone** | None | What changed?; after an undo also Fix it again |

- A card has at most one primary button.
- A task that changed a screen shows its before and after pictures, or their state, between the checklist and the buttons. [Screen check](screen-check.en.md)
- **Apply** and **What changed?** open the existing comparison window (`#review`). Applying, its confirmation and the checkbox for **Unmet** items stay in that window.
- **Fix it again** does the same as the existing **Continue task**.
- On remote devices the buttons are hidden and the title says where the change can be applied.
- **AIs that took part** (`renderPeople`) stands to the right of the card, with a small card per AI saying what it did, such as **Changed the code · 4m** or **Reviewed it · No problem**. At 1100px or less it moves below the card. A time that was not recorded is left out, and a review without recorded verdicts says only **Reviewed it**.
- The name of any status other than done stays above the card title.
- The card has no token count or copy button. Both are on the task page. Answers without a card keep them.
- Tasks without changes, chats, Talks, Multi-LLM Discuss and results included in a later task have no card.

The checklist (`resultChecks`) states only what is on record.

- **All N tests passed** is used only when the server really ran the tests and they passed. N is read from the summary line of the test output. If it cannot be read as one value, or there is no output (remote), the line is **All tests passed**; for zero it is **No tests were run**.
- **Another AI reviewed it and found no problem** (or **N other AIs …**) is used only when every verdict is **Met** and an AI that did not do the work reviewed it after the last edit.
- Missing tests or a missing review by another AI are listed as items for the owner to check (?). Each **Unmet** item has a ! and each unconfirmed (**미확인**) item a ?.

### Task page

- `#goBack` (**‹ Back to the chat**), the title and a one-line summary come first, with the main buttons at the top right. The approve buttons stand there with what approving changes, and the next steps of a failed task stand there with the reason. Without next steps, such as on remote devices, only the reason appears, in the page body. On narrow screens this moves below the title.
- The page has two columns: open problems, **Review by another AI**, the changed files and **Request and answer** on the left, the **Timeline** on the right. At 900px or less there is one column.
- **Review by another AI** gives the text of each verdict, then the plain words, the verdict name and the reviewer below it: **Met** is No problem ✓, **Unmet** is To fix ! and **미확인** (Unconfirmed) is Check it yourself ?. The verdicts come from the latest review of the whole result, so that reviewer is named. If the AI that did the work reviewed it, the title is **Review verdicts**.
- **N changed files** is read from `/diff/<task ID>` when the page opens. **See the changed code** opens the comparison window. Remote devices do not have it.
- **Request and answer** (`.detail-record`) holds the request, the final answer with its copy button, reaction corrections and the remaining task buttons. It is folded when there is a review or a list of changed files, and open when there is neither or the task is running, queued or awaiting approval.
- **Timeline** lists the work, automatic tests, review (one line per reviewer) and the owner's check with their durations and a short sentence. The start time of the tests is not recorded, so they stand after the last edit. The owner's check runs from the end of the task to applying it.
- Step logs, tokens, technical information and the execution graph are inside `#jobTrace` (**Detailed run record and logs**). The link **Detailed run record and logs ›** under the timeline opens it. It is open for running tasks, Talks and Multi-LLM Discuss. The log of the open task is moved from its card in `#jobs` to `#jobLog`.

### Folded rows

On Dashboard, Projects and Settings, features that are not used often are folded into one line each (`details.more-row`). The line has a name, a short description and **Details**; selecting anywhere on it opens it in place. A row you opened stays open when the screen redraws.

### Dashboard

- Below the heading (**Dashboard**) and a one-line summary (`#dashLead`) stands one quota card per AI (`#meters`): four in one row on a computer, two per row at 1100px or less and one per row at 650px or less.
  - Claude, Codex and Gemini show **5-hour** and **Weekly**, each with remaining %, a per-AI colored bar (red at 20% or less) and the refill time below the bar (`Refills at HH:MM`, or `Refills Mon D, HH:MM` on another day). The values come from `/state` `quota` (`five`/`fiveResetAt`, `week`/`weekResetAt`).
  - Grok shows only its **Plan limit** (`planRemaining`/`planResetAt`) and notes that it has no 5-hour limit.
  - Each card shows a status chip: **Room to spare** when available, **Resting** when exhausted or held by its reserve, **Paused** when paused, **Idle** when nothing has been measured, and existing offline states for uninstalled, sign-in required or disabled AIs. A card held by its reserve also says so.
  - When it was measured, the estimated run-out, the reserve and the learning records are behind **More** in the card.
- Next comes the **Records on this PC** usage card (`#localUsage`, from `/state` `localUsage`). It appears only on the host computer and owner devices and hides when `localUsage` is absent. The log status for Claude Code and Codex can show **Chat linking off** or **Linked folders only**.
  - Offers a view switch (**By model** / **By AI trend**), period (**7 days** / **4 weeks**) and **Table view** toggle, built with plain SVG and CSS and no charting library.
  - **By model** draws horizontal stacked bars grouped by AI, and each group heading says what is counted. The full bar is **Records on this PC**, blue (`--lu-anthias`) is **Anthias**, gray (`--lu-direct`) is **Direct use**, and the right label shows total tokens and Anthias share.
  - **By AI trend** draws four small-multiple daily (or weekly) vertical stacked bar charts, each AI with its own Y-axis. They stand four to a row on a computer, two when the window is 1100px or narrower, and one on phones (760px or narrower). On phones each day is at least 44px wide and the chart scrolls sideways.
  - Mismatch cells (negative `direct` or `mismatch`) are never clamped and are marked **Count mismatch**. Unmeasured Anthias steps and missing, unreadable or still-reading log sources are shown as notes.
  - Hover/focus tooltips (they float over the bars without moving the layout, and close on leaving or with Esc) and the table view show exact token counts with cache reads listed separately. Chart text uses text colors (`--ink`, `--quiet`), never series colors.
  - A footnote states that only this PC's CLI logs are counted (input + output tokens, cache shown apart), excluding web, phone apps and other PCs, separately from subscription limits.
- Everything else is a folded row in `#dashMore`, in this order: **Work and review** (`#dashWork`: running, queued and to-check tasks and the live status), **This week** (`#dashWeek`), **Notifications** (`#dashNotify`), **Cost and success rate by AI** (`#dashStatsDetails`), **24-hour quota trend** (`#quotaChart`), **Quota comparison experiment** (`#savingsDetails`) and **Run record and logs** (`#dashHistory`).
- The rows **Work and review** and **This week** show counts, such as **1 running** or **1 requested · 0 applied**. **Work and review** is hidden when nothing is running, waiting or left to check.
- Inside **Notifications** (`#dashNotify`), the host PC local screen shows **Get alerts on your phone** (`#openPhoneNotify`), which opens `#slackPanel` under **Settings → Phone access & alerts** and moves focus to its heading. Once connected, it shows **You’re getting alerts in your chat app** (or **A chat app is connected, but job alerts are off**) and **Go to settings** instead. It is hidden on remote and device sessions.
- On the host PC local Chat screen, when no chat app is connected and a task finishes for the first time, a one-line notice (`#phoneNotifyNudge`: "Want a notification on your phone next time a task finishes?" with **Turn on alerts** and **No thanks**) appears once below the completed reply. Clicking either button saves the dismissal in `localStorage` (`anthias.phoneNotifyNudge.v1`) so it does not appear again, without dialogs or automatic focus changes. It does not appear for running or failed tasks, after connecting, or before state loads.

### Projects

- The heading and a one-line summary are on the left. **Add existing folder** (primary button, `#addRepo`) and **Create project** (`#newProjectTop`) are on the same line at the right.
- The card of the active project (`.project-current-card`) has a folder icon, the name with **In use now**, the path and branch, one status line (**N unsaved changes**, or ✓ **No uncommitted changes**) and the number of running tasks at the right. It has no buttons. The branch is read from `/files` each time this screen opens; other screens never request it.
- **Other projects** stand three to a row. Each card has the name, the path, one status line, **Switch to this project** and, next to it, a quiet **Remove** button (`.project-remove-btn`). **Remove** is disabled for the project used for remote access. Collaborators and guests do not see it.
- **Remove**, and **Remove from list** under **Advanced**, open the same window (`dialog[data-remove-project]`).
  - Registered folders — a note that the project leaves Anthias only and the folder and records stay, with **Remove** and **Cancel**.
  - Projects Anthias created or cloned (`origin` is `created` or `cloned`) — also **Move the folder to the Trash too** (`.project-trash`). It shows uncommitted changes, commits that are on no remote (stashes included) and the size, with **Delete the chat history too** (off by default) and a field for the name. **Move folder to Trash** works only once those facts are shown and the name matches exactly.
  - Existing projects without the mark count as registered folders. Owner devices can only remove a project from Anthias.
  - If the folder cannot go to the Trash, the folder and the project stay and the window says so. Permanent deletion is never used instead.
- Below are two folded rows.
  - **Work copies for AIs** (`#projectCopies`) — cleaning up temporary work copies and storage. The warning that cleaned tasks cannot be resumed stays.
  - **Advanced** (`#projectAdvanced`) — file upload, project settings, rename/favorite/remove, remote access default, GitHub import, remote creation policy and environment check. Two more folded parts are inside it.
    - **Design draft** (`#designRequest`) — shown only when a design tool is turned on.
    - **Work management and deployment tools** (`#projectToolsDetails`) — file explorer, work management, screen review, deployment and local developer tools.

### Settings

- The heading and a plain text list of the groups (`#prefsNav`) are on the left, and one white card with the chosen group is on the right. On phones the list is at the top.
  1. **Connect an AI** — One row per AI: status dot (ready/warn/off), name, a state such as **Claude Code · Signed in**, and the use toggle. An AI that is not connected shows its state, such as **Sign-in needed**, and **Connect** instead of the toggle; **Connect** opens the terminal command, the connection test and the toggle. **Refresh**, the connection tests of connected AIs, the preferred AI by task and the default LLM are under **More** (`#aiMore`). With Grok as the default LLM, the model and effort selects are turned off with the same note, on the PC and on remote screens. Values saved before stay valid.
     - **AI tools** (`#cliTools`) has one row per installed CLI with its name, version (`current → newest` when there is a newer one) and **Update**, with **Check versions** and **Update all** above. A tool that is already up to date has no **Update**. A tool managed by Orca shows **Managed by Orca** instead of the button, and one being updated shows **Updating…**. The reason for a failure appears below its row. While tasks are running or queued, the buttons are off and a note says why.
     - On owner devices and remote screens **AI tools** has the versions only, without buttons or failure reasons.
     - The **new version notice** (`#cliToast`) appears only on this computer's screen. When a tool that Orca does not manage has a newer version, it names up to three tools at the bottom right, above the message box and the bottom tabs, and shortens the rest to **and N more**. In a narrow window it fills the width.
       - **Update** goes to **AI tools** in Settings and focuses it, without starting an update. Only **×** (**Close notification**) closes the notice.
       - Closed versions stay in the browser under `anthias.cliUpdateDismissed` as a list of `tool@version`. A version or tool that is not on the list brings the notice back.
       - It is hidden while an update runs, on the sign-in screen, during the start guide and while the first-run cards are shown. It never takes the focus, and unchanged words are left alone so that a screen reader does not repeat them.
       - The public demo keeps it closed so that it does not cover the README screenshots. `?toast=1` in the address shows it.
  2. **How AI works** — **How careful should the AIs be?** has **Fast** / **Medium** / **Careful** as buttons. The same name and the description of the chosen one stand on one line below. **Work depth** in the task details uses these names too. **Keep quota in reserve** is only on or off (`#reserveToggle`). The time-scaled reserve formula in `public/routing.js` is unchanged, and the per-AI `%` is under **Advanced → Routing & review details**. **Use other chats** (`#otherChatsToggle`) is on or off as well, and read-only on owner devices. **Before and after screenshots** (`#screenCheckToggle`) works the same way. The design tools are a folded row.
  3. **Phone access & alerts** — **Remote access** (with Cloudflare HTTPS in small text) and chat app sign-in/notifications (`#slackPanel`). **Check installation** is next to the status line. Before connecting, `#slackPanel` defaults to `discord` (**Discord · Easiest**) while keeping the saved kind after connecting, shows numbered per-kind setup steps (`#hookGuide`) with official help links for Discord and Slack plus a short privacy warning near the address field, and folds sign-in attempt alerts, session permissions and code notes into **Remote sign-in settings** (`#slackLoginSettings`), which stays open only when already connected with a mode other than `off`.
  4. **Display & language** — theme, language picker, access permissions and **Quick start**.
  5. **Advanced** — the row **Detailed settings** holds access keys (`#access`), device permissions and passkeys (`#advancedDevices`), routing & review details (`#routingAdvanced`, `#reserveAdvanced`), other PCs (`#pcPanel`), remote creation and backup. The backup area (`#settingsBackup`) has the two buttons of **Back up AI settings** and, below them under **Move chat history**, **Export chat history** and **Import chat history**, and the two switches of **Chats from other tools**. Owner devices and remote screens do not show this area.
     - Both buttons handle only finished chats of the project being viewed. The AI settings backup contains no chats.
     - An imported task (`imported`) is only a record. Its result card says **Imported from another Anthias**, and it has no apply, continue or rerun button, no **Needs attention** mark and no share in the token counts of Records on this PC.
     - **Chats from other tools** has **Show Claude Code chats** and **Show Codex chats** for the project being viewed. The same switches are in each row of **Projects → Advanced → Registered projects**. Turning one off stops it first, and then asks whether to remove its chats if any were brought in. If a tool that is on has logs that cannot be read, their number appears below the switch.
- Registering a folder with **Add existing folder** or in the first-run guide says once how many earlier Anthias chats were brought in. If Claude Code or Codex chats were found, a window asks with a checkbox per tool and **Show them** / **No thanks**. Either answer is saved with the project and that tool is not asked about again. Closing the window without an answer saves nothing. A folder or logs that cannot be read are mentioned even if other chats were found.
- A chat from another tool has one task per request and is named after the first user text, cut to 40 characters. If the first requests have the same timestamp and title, session ID determines the order of the names. Registration reports a partial search and **Show them** checks the rest. The task page shows **Claude Code** or **Codex** as where it was requested. The chat does not add this under the reply, because the AI's name above it already says so. Until an answer arrives, it says **No reply yet.**

### Wording and languages

- Every text on the four tabs, the task page, the first-run cards and the windows they open exists in Korean and English. This includes remote screens, owner devices and confirmation questions. A text without a translation fails [screen-language.test.js](../../test/screen-language.test.js).
- One thing has one name on every screen and in the guides and specs.

| Korean | English | Meaning |
|---|---|---|
| **이 PC 기록** | **Records on this PC** | Tokens counted from this PC's CLI logs |
| **Anthias** / **직접 사용** | **Anthias** / **Direct use** | The two parts of those records |
| **확인할 차례예요** | **Your turn to check** | Ready to look at and apply |
| **고칠 곳** | **To fix** | A finding with an **Unmet** verdict |
| **미확인** | **Unconfirmed** | An item the reviewer could not check |
| **미검증** | **Unverified** | A result nothing could be checked for |
| **일시정지** | **Paused** | An AI that is not used for now |
| **작업 상세** | **Task details** | The page of one task |
| **임시 작업본** | **Temporary work copies** | Folders of finished tasks that can be cleaned up |
| **화면 검토** | **Screen review** | Preview review screen for the project or task workspace |
| **소유자** / **협업자** / **게스트** | **Owner** / **Collaborator** / **Guest** | Device role labels in the device list and permission summary |

- This also covers the windows under **Advanced → Work management and deployment tools** on Projects, developer tool messages, remote blocked-request notices, unavailable step costs (**Cost unavailable**), and dashboard failover step statuses (**Failed** / **Stopped**). Sentences that rarely appear, such as errors, are read from the interface code and checked for an English version.
- User-facing text uses **메신저** / **chat app** instead of webhook, keeping webhook only in parentheses on address fields (for example, **메신저 연결 주소 (웹훅 URL)** / **Chat app address (webhook URL)**).
- Raw output from a check or an AI and terminal messages are outside this rule.

## Agreed decisions and reasons

The source for every row is the request that created this page (2026-12-29), written by the user. The user set the scope of phases 2 to 5, and the wording of phases 2 to 4, in the request for each phase (2026-12-29).

| Date | Decision | Reason | Phase |
|---|---|---|---|
| 2026-12-29 | Use the structure of concept C, “길잡이 카드” (guide cards) | Chosen by the user | All |
| 2026-12-29 | Use the ink-teal colors in the table above | Chosen by the user | 1 |
| 2026-12-29 | Change the main color from ink teal to logo blue (the values in the table above) | The user chose it from eight primary color options on the design canvas | later |
| 2026-12-29 | Navigate with tabs at the top on a computer and four tabs at the bottom on a phone | No reason on record | 2 |
| 2026-12-29 | Show each conversation's status in plain words in the list | No reason on record | 2 |
| 2026-12-29 | Show progress as **요청 → AI 작업·검토 → 내가 확인** (request → AI work and review → my check) | No reason on record | 3 |
| 2026-12-29 | Show the result in one card | No reason on record | 3 |
| 2026-12-29 | One primary button per card; while something is left to fix it is **다시 고쳐 줘** (Fix it again). Applying keeps the existing comparison and confirmation | No reason on record | 3 |
| 2026-12-29 | Say that tests passed only when they really ran and passed | No reason on record | 3 |
| 2026-12-29 | Keep logs, tokens and the execution graph in a folded area of the task page | No reason on record | 3 |
| 2026-12-29 | Put plain wording next to the existing status names **미검증** (Unverified) and **보완 필요** (Needs fixes) | No reason on record | 2 (list), 3 |
| 2026-12-29 | Choose the mode with the chips **만들기·고치기** (Build or fix), **물어보기** (Ask) and **여럿이 의논하기** (Talk it over) | No reason on record | 2 |
| 2026-12-29 | Guide the first run with three cards and add no second guide | No reason on record | 2 |
| 2026-12-29 | Name the usage chart **이 PC 기록** (records on this PC) and split it into **Anthias** and **직접 사용** (direct use) | No reason on record | 4 |
| 2026-12-29 | Quota cards show the five-hour and weekly windows; Grok shows its plan only | No reason on record | 4 |
| 2026-12-29 | Every screen follows the layout of the concept C mockups. Features the mockups do not show are kept in folded rows, one or two clicks away | User request (2026-12-29) | After 5 |
| 2026-12-29 | A project Anthias made may be deleted with its folder (to the Trash only); a registered existing folder is only removed from Anthias | User decision (2026-12-29) | After 5 |
| 2026-12-31 | Update the CLIs under **Settings → Connect an AI**. CLIs managed by Orca are left to Orca. Phones show the versions only | User request (2026-12-31) | After 5 |
| 2026-12-31 | Pick CLI commands and skills with `/` in the message box, on phones too. Anthias handles `/model` and `/clear` itself | User request (2026-12-31) | After 5 |
| 2026-12-31 | When a newer CLI version is found, show a notice in a corner of this computer's screen that only **×** closes | User request (2026-12-31) | After 5 |
| 2026-12-31 | Replace the three mode chips (2026-12-29 decision) with one **Debate mode** switch. Off handles questions and tasks automatically; on starts a Talk | User decision (2026-12-31): other tools do not split these, so Anthias should not either | After 5 |

### The five phases

The user set the scope of every phase.

| Phase | What it changed | Status |
|---|---|---|
| 1 | One set of shared colors for light and dark on every screen, and the same focus ring. Layout, markup and JS behavior stayed the same | Done |
| 2 | Tabs at the top on a computer and at the bottom on a phone, plain wording in the conversation list, three mode chips, three first-run cards | Done |
| 3 | Steps from request to your check, one result card with one main button, a task page that starts with the result and folds the logs | Done |
| 4 | Dashboard (quota cards, **Records on this PC** charts and table, This week, Notifications, Details), project cards, five-group Settings | Done |
| 5 | English for everything added in phases 1 to 4, one name for each thing across screens, guides and specs in both languages, README and guides for the new screens. No new features | Done |

## What must not change

- Element IDs and `data-*` attributes. The interface code and tests depend on them.
- At least 4.5:1 contrast between text and background, computed on the blended result for translucent backgrounds
- Touch targets of at least 44px on phones
- The status names **미검증** (Unverified) and **보완 필요** (Needs fixes). Plain wording is added next to them, not used instead.
- Each AI's quota bar color and the red at 20% or less
- Color values kept in one place, `public/conversation.css`

## Related code

- [index.html](../../public/index.html) — markup of the tabs, list, Debate mode switch, dashboard, projects and settings
- [conversation.js](../../public/conversation.js) — `threadState`, `goesToChat`, `paintTalk`, `renderFirstRunGuide`, layout of the result card
- [planner.js](../../public/planner.js) — `requestKind` (automatic chat-vs-task classification)
- [detail.js](../../public/detail.js) — `resultView`, `resultActions`, `resultChecks`, `renderTop`, `renderVerdicts`, `renderFiles`, `renderTimeline`, `renderPeople`
- [dashboard.js](../../public/dashboard.js) — `renderMeters`, `aggregateLocalModels`, `aggregateLocalTrend`, `renderLocalUsage`, `renderWeekSummary`
- [manage.js](../../public/manage.js) — current and other project cards, top registration/creation actions, the rows **Work copies for AIs** and **Advanced**
- [remove-folder.js](../../server/projects/remove-folder.js) — checks whether a folder may be moved, preview, moving to the Trash
- [station.js](../../public/station.js) — five-group settings navigation, AI connection cards, reserve on/off switch, the head of folded rows (`moreHead`), 24-hour trend
- [cli-updates.js](../../public/cli-updates.js) — the **AI tools** list and the new version notice
- [commands.js](../../public/commands.js) — the command list, `/model` and `/clear`
- [hub-ui.js](../../public/hub-ui.js) — hides the project tools disclosure on remote screens
- [app.js](../../public/app.js) — `compareChanges`, `resumeJob`, `loadFiles`
- [language.js](../../public/language.js) — English wording
- [conversation.css](../../public/conversation.css) — shared colors, workspace, dashboard/projects/settings layout and reduced motion
- [style.css](../../public/style.css) — base elements
- [extras.css](../../public/extras.css) — `--x-*` aliases, dark mode, focus
- [studio.css](../../public/studio.css) — `--st-*` aliases
- [browser.css](../../public/browser.css) — `--exp-*` aliases
- [conductor.css](../../public/conductor.css), [devui.css](../../public/devui.css) — default AI settings, developer tools
- [sw.js](../../public/sw.js) — stylesheet cache

## Related tests

- [mobile-style.test.js](../../test/mobile-style.test.js) — contrast, touch targets, number of columns of the quota and project cards, reduced motion, AI bar colors, aliases, old colors
- [redesign-ui.test.js](../../test/redesign-ui.test.js) — header and tabs, the list only on Chat, finding and managing chats, plain wording in the list, Debate mode switch and automatic chat-vs-task routing, the buttons left in the message box
- [judgment.test.js](../../test/judgment.test.js) — unit checks for `requestKind` classification of questions, tasks and follow-ups
- [result-card-ui.test.js](../../test/result-card-ui.test.js) — result card, the AIs that took part and the two columns of the task page
- [first-run-guide-ui.test.js](../../test/first-run-guide-ui.test.js) — first-run cards
- [talk-chat-ui.test.js](../../test/talk-chat-ui.test.js) — how much height the content keeps on a phone
- [phase4-ui.test.js](../../test/phase4-ui.test.js) — order and folded rows of the dashboard, **More** in the quota cards, `localUsage` charts/table, project cards and folded rows, AI rows, **Connect**, **More** and reserve toggle in Settings (Korean and English)
- [cli-updates.test.js](../../test/cli-updates.test.js) — rows and buttons of **AI tools** (Korean and English), phone screens without buttons, when the new version notice appears and closes
- [commands-ui.test.js](../../test/commands-ui.test.js) — filtering the command list, keyboard and mouse, choosing the AI, `/model` and `/clear`, phones (English)
- [dashboard-usage.test.js](../../test/dashboard-usage.test.js) — dashboard quota cards, Grok plan limit, project settings
- [design-regression.test.js](../../test/design-regression.test.js) — regression checks for 1-, 2- and 4-AI setups
- [depth.test.js](../../test/depth.test.js) — Work depth and advanced settings structure
- [remove-project.test.js](../../test/remove-project.test.js) — the window for removing a project, folder checks, preview, moving to the Trash and deleting records
- [i18n.test.js](../../test/i18n.test.js) — static and dynamic English translations
- [screen-language.test.js](../../test/screen-language.test.js), [screen-language-states.test.js](../../test/screen-language-states.test.js), [screen-language-ko.test.js](../../test/screen-language-ko.test.js) — no Korean left on the English screens and no English left on the Korean ones: four tabs, every conversation status, task details (including unavailable step cost), dashboard failover rows (Failed / Stopped), first run, windows and questions, work management and deployment tools, remote screens (including blocked-request notices), owner devices (including the Screen review preview path), and device role labels in the device list and permission summary. Also that every Korean sentence in the interface code has an English version

## Not yet verified

- How the new colors look in real browsers and on real devices. Contrast was computed from the CSS values.
- The layout of the tabs, Debate mode switch, conversation list and first-run cards in real browsers and on real devices, and how the bottom bar behaves with the home indicator and the on-screen keyboard. These were checked only on a simulated DOM and from the CSS values.
- How accurately automatic chat-vs-task classification (`requestKind`) handles real user prompts and follow-ups. This was checked only with unit tests and on a simulated DOM.
- Layout, line breaks and focus movement of the result card and task page in real browsers and on real devices. These were checked only on a simulated DOM and from the CSS values.
- Whether the header, conversation list, message box, chat, two-column task page, Dashboard, Projects and Settings look like the concept C mockups in a real browser. The work environment could not start a browser, so no screenshots were compared.
- Layout, contrast, hover/focus tooltips and phone views of phase 4 (dashboard quota cards, **Records on this PC** SVG charts and table, project cards, five-group settings) in real browsers and on real devices.
- How the English wording fits in real browsers and on real devices (line breaks, cut-off text). Phase 5 was checked only on a simulated DOM.
- The README screenshots, which GitHub Actions takes from the public demo. They have not been seen on the real site.
- The box outlines in the task flow diagram (`public/studio.js`) and the theme color of the installed app (`public/manifest.webmanifest`) are set outside the CSS and still use the old colors.
