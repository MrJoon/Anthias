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
- On a computer they are 44px pill tabs. The selected tab has the `--pill` background and `--brand` text. Between 761px and 1100px wide the icons are hidden.
- At 760px or less they are a 56px bar fixed to the bottom. Its height is `--tabs` (56px plus the home indicator), and the page and the open list both end above it. The options sheet covers the bar, and the bar hides while the on-screen keyboard is up.
- The Korean tab and page title are **현황**; English keeps **Dashboard**. The internal name is still `dash`.

### Conversation list

- The primary button **Start something new** (`#fresh`) is at the top.
- Each item has a title, a time and one status line. `threadState` returns the status name (`label`) together with the plain wording (`plain`).

| Status | Plain wording |
|---|---|
| Running | **AI at work**; for Talk and Multi-LLM Discuss, **AIs are talking it over** |
| Awaiting approval | **Approve to start**; on remote devices that sent the request, **Waiting for approval** |
| Needs fixes | **N things left to fix**, where N is the number of **Unmet** verdicts; **Some things left to fix** if they cannot be counted |
| Ready to apply | **Your turn to check** |
| Failed, Checks failed | **Could not finish** |
| Unverified | The actual reason from the check record; only the status name if there is none |

**Queued** and **Needs review** show only the status name. With no status, the start of the latest answer is shown.

### Mode chips

`#modeChips` is above the message box, outside `#compose`. It adds no state of its own and changes the existing settings.

| Chip | Setting it changes |
|---|---|
| **Build or fix** | Talk off, task (same as `#workIntent`) |
| **Ask** | Talk off, chat (same as `#talkIntent`). Without a default LLM it only says why; it is hidden on remote devices. |
| **Talk it over** | Talk on (same as `#talkStart`) |

- While a Talk runs, **Talk it over** stays on and messages go to that Talk. Choosing another chip applies once the Talk ends.
- The chips are hidden on devices that cannot send requests. The approval rules are unchanged.

### First run

- With no task history, `#firstRunGuide` shows three cards: **Connect an AI → Choose a folder → Send your first request**. The first two open the matching step of the existing welcome window (`#intro`). Owner devices cannot use that window, so their buttons open **Settings** and **Projects**.
- The welcome window does not open by itself while the cards are showing.
- The note that applying or undoing a result trains routing is under the cards.

### Result card

The answer of a finished development task, and of a task awaiting approval, is shown as a card: step tracker, title, the AI's answer, checklist, buttons. `resultView` decides the state and `resultActions` the buttons.

| State | Title | Primary button | Others |
|---|---|---|---|
| Done with changes | **All done. Check it and apply** | Apply | What changed?, Fix it again |
| Needs fixes | **N things left to fix** | Fix it again | Apply, What changed? |
| Needs review (risky task) | **Another AI still needs to review this. Check it yourself** | Apply | Same as Done |
| Failed, stopped, limit reached, merge on hold and similar | **Could not finish** | The buttons under What you can do; Continue task when there is no guidance | What changed? if files changed |
| Awaiting approval | **Approve to start** | Review request (goes to the approve button in details) | None |
| Applied / undone | **Applied to your files** / **The change was undone** | None | What changed?; after an undo also Fix it again |

- A card has at most one primary button.
- **Apply** and **What changed?** open the existing comparison window (`#review`). Applying, its confirmation and the checkbox for **Unmet** items stay in that window.
- **Fix it again** does the same as the existing **Continue task**.
- On remote devices the buttons are hidden and the title says where the change can be applied.
- The names of the AIs that did the work and reviewed it stay above the answer after the task ends, together with the existing status name.
- Tasks without changes, chats, Talks, Multi-LLM Discuss and results included in a later task have no card.

The checklist (`resultChecks`) states only what is on record.

- **All N tests passed** is used only when the server really ran the tests and they passed. N is read from the summary line of the test output. If it cannot be read as one value, or there is no output (remote), the line is **All tests passed**; for zero it is **No tests were run**.
- **Another AI reviewed it and found no problem** (or **N other AIs …**) is used only when every verdict is **Met** and an AI that did not do the work reviewed it after the last edit.
- Missing tests or a missing review by another AI are listed as items for the owner to check (?). Each **Unmet** item has a ! and each unconfirmed (**미확인**) item a ?.

### Task page

- `#goBack` (**‹ Back to the chat**), the title and a one-line summary come first, with the main buttons at the top right. The approve buttons stand there with what approving changes, and the next steps of a failed task stand there with the reason. Without next steps, such as on remote devices, only the reason appears, in the page body. On narrow screens this moves below the title.
- **Review by another AI** puts plain words and a mark next to each verdict: **Met** is No problem ✓, **Unmet** is To fix ! and **미확인** (Unconfirmed) is Check it yourself ?. The verdicts come from the latest review of the whole result, so that reviewer is named. If the AI that did the work reviewed it, the title is **Review verdicts**.
- **N changed files** is read from `/diff/<task ID>` when the page opens. Remote devices do not have it.
- **Timeline** lists the work, automatic tests, review and the owner's check with their durations. The start time of the tests is not recorded, so they stand after the last edit. The owner's check runs from the end of the task to applying it.
- Step logs, tokens, technical information and the execution graph are inside `#jobTrace` (**Detailed run record and logs**). It is open for running tasks, Talks and Multi-LLM Discuss. The log of the open task is moved from its card in `#jobs` to `#jobLog`.

### Dashboard

- Opens with a heading (**Dashboard**), a one-line summary (`#dashLead`) and one quota card per AI (`#meters`).
  - Claude, Codex and Gemini show two rows (**5-hour** and **Weekly**), each with remaining %, a per-AI colored bar (red at 20% or less) and refill times (`Refills at HH:MM`, or `Refills Mon D, HH:MM` on another day) from `/state` `quota` (`five`/`fiveResetAt`, `week`/`weekResetAt`).
  - Grok shows one row (**Plan limit**, `planRemaining`/`planResetAt`) and notes that it has no 5-hour limit.
  - Each card shows a status chip: **Room to spare** when available, **Resting** when exhausted or held by its reserve, **Paused** when paused, **Idle** when nothing has been measured, and existing offline states for uninstalled, sign-in required or disabled AIs.
- The **Records on this PC** usage card (`#localUsage`, from `/state` `localUsage`) appears only on the host computer and owner devices and hides when `localUsage` is absent.
  - Offers a view switch (**By model** / **By AI trend**), period (**7 days** / **4 weeks**) and **Table view** toggle, built with plain SVG and CSS and no charting library.
  - **By model** draws horizontal stacked bars sorted descending by total, naming the AI next to each model. The full bar is **Records on this PC**, blue (`--lu-anthias`) is **Anthias**, gray (`--lu-direct`) is **Direct use**, and the right label shows total tokens and Anthias share.
  - **By AI trend** draws four small-multiple daily (or weekly) vertical stacked bar charts, each AI with its own Y-axis.
  - Mismatch cells (negative `direct` or `mismatch`) are never clamped and are marked **Count mismatch**. Unmeasured Anthias steps and missing, unreadable or still-reading log sources are shown as notes.
  - Hover/focus tooltips (they float over the bars without moving the layout, and close on leaving or with Esc) and the table view show exact token counts with cache reads listed separately. Chart text uses text colors (`--ink`, `--quiet`), never series colors.
  - A footnote states that only this PC's CLI logs are counted (input + output tokens, cache shown apart), excluding web, phone apps and other PCs, separately from subscription limits.
- **This week** (`#weekSummary`) and **Notifications** (`#dashAlerts`) remain visible as cards; statistics (`#dashStatsDetails`), 24-hour quota trends (`#quotaChart`), quota comparison experiments (`#savingsDetails`) and run history/logs (`#dashHistory`) are folded behind **Details** disclosures.

### Projects

- Starts with **Add existing folder** (primary button, `#addRepo`) and **Create project** (`#newProjectTop`) at the top.
- Shows the active project as a large card (`.project-current-card`) with name, path, branch, clean or N unsaved changes, running jobs count, and upload / project settings buttons. The branch is read from `/files` each time this screen opens; other screens never request it.
- Lists other projects as cards with **Switch to this project**.
- Folds temporary work copies cleanup (keeping the warning that cleaned tasks cannot be resumed), registered project rename/favorite/remove controls, GitHub import, remote access default, remote creation policy and environment check behind **Details · Temporary work copies and project management** (`#projectAdvanced`), and folds task management/preview/deploy behind **Details · Work management and deployment tools** (`#projectToolsDetails`).

### Settings

- Five groups navigated from a side list on desktop and a stacked list on phones (`#prefsNav`):
  1. **Connect an AI** — status dot (ready/warn/off), login state, use toggle and **Connect** guidance when sign-in or installation is needed.
  2. **How AI works** — **Fast** / **Medium** / **Careful** shown alongside **Lean** / **Standard** / **Thorough**, and **Keep quota in reserve** shown as an on/off switch (`#reserveToggle`) while keeping the agreed time-scaled reserve formula in `public/routing.js` untouched. Per-AI reserve `%` selectors sit under **Advanced → Routing & review details**.
  3. **Phone access & alerts** — Cloudflare HTTPS remote access and webhook sign-in/notifications.
  4. **Display & language** — theme, language picker and access permissions.
  5. **Advanced** — access keys (`#access`), device permissions and passkeys (`#advancedDevices`), routing & review details (`#routingAdvanced`, `#reserveAdvanced`), other PCs (`#pcPanel`), remote creation and backup.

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

- This also covers the windows under **Work management and deployment tools** on Projects, developer tool messages, remote blocked-request notices, unavailable step costs (**Cost unavailable**), and dashboard failover step statuses (**Failed** / **Stopped**). Sentences that rarely appear, such as errors, are read from the interface code and checked for an English version.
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

- [index.html](../../public/index.html) — markup of the tabs, list, chips, dashboard, projects and settings
- [conversation.js](../../public/conversation.js) — `threadState`, `paintChips`, `chooseAsk`, `renderFirstRunGuide`, layout of the result card
- [detail.js](../../public/detail.js) — `resultView`, `resultActions`, `resultChecks`, `renderTop`, `renderVerdicts`, `renderFiles`, `renderTimeline`
- [dashboard.js](../../public/dashboard.js) — `renderMeters`, `aggregateLocalModels`, `aggregateLocalTrend`, `renderLocalUsage`, `renderWeekSummary`
- [manage.js](../../public/manage.js) — current and other project cards, top registration/creation actions, `Details` work-copy cleanup and list management
- [station.js](../../public/station.js) — five-group settings navigation, AI connection cards, reserve on/off switch, folded 24-hour trend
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

- [mobile-style.test.js](../../test/mobile-style.test.js) — contrast, touch targets, reduced motion, AI bar colors, aliases, old colors
- [redesign-ui.test.js](../../test/redesign-ui.test.js) — tabs, plain wording in the list, mode chips
- [result-card-ui.test.js](../../test/result-card-ui.test.js) — result card and task page
- [first-run-guide-ui.test.js](../../test/first-run-guide-ui.test.js) — first-run cards
- [talk-chat-ui.test.js](../../test/talk-chat-ui.test.js) — how much height the content keeps on a phone
- [phase4-ui.test.js](../../test/phase4-ui.test.js) — dashboard quota cards, `localUsage` charts/table, folded Details, project cards and cleanup warning, five-group settings and reserve toggle (Korean and English)
- [dashboard-usage.test.js](../../test/dashboard-usage.test.js) — dashboard quota cards, Grok plan limit, project settings
- [design-regression.test.js](../../test/design-regression.test.js) — regression checks for 1-, 2- and 4-AI setups
- [depth.test.js](../../test/depth.test.js) — Work depth and advanced settings structure
- [i18n.test.js](../../test/i18n.test.js) — static and dynamic English translations
- [screen-language.test.js](../../test/screen-language.test.js) — no Korean left on the English screens and no English left on the Korean ones: four tabs, every conversation status, task details (including unavailable step cost), dashboard failover rows (Failed / Stopped), first run, windows and questions, work management and deployment tools, remote screens (including blocked-request notices), owner devices (including the Screen review preview path), and device role labels in the device list and permission summary. Also that every Korean sentence in the interface code has an English version

## Not yet verified

- How the new colors look in real browsers and on real devices. Contrast was computed from the CSS values.
- The layout of the tabs, chips, conversation list and first-run cards in real browsers and on real devices, and how the bottom bar behaves with the home indicator and the on-screen keyboard. These were checked only on a simulated DOM and from the CSS values.
- Layout, line breaks and focus movement of the result card and task page in real browsers and on real devices. These were checked only on a simulated DOM and from the CSS values.
- Layout, contrast, hover/focus tooltips and phone views of phase 4 (dashboard quota cards, **Records on this PC** SVG charts and table, project cards, five-group settings) in real browsers and on real devices.
- How the English wording fits in real browsers and on real devices (line breaks, cut-off text). Phase 5 was checked only on a simulated DOM.
- The README screenshots, which GitHub Actions takes from the public demo. They have not been seen on the real site.
- The box outlines in the task flow diagram (`public/studio.js`) and the theme color of the installed app (`public/manifest.webmanifest`) are set outside the CSS and still use the old colors.
