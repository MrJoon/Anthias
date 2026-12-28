# Interface design

[Contents](README.en.md) · [한국어](ui.md)

## Purpose

Let a first-time user see how far a task has come and what they need to check. Every screen uses the same colors and reads equally well in light and dark mode.

The interface changes in five phases. The code currently has phase 1 (color) and phase 2 (navigation, conversation list, mode chips and first run).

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
| `--brand` | Accent text, selection, focus | `#0E5A6B` | `#7DCDD8` |
| `--bubble` | Primary button background (white text) | `#0E5A6B` | `#146878` |
| `--pill` | Soft accent background | `#E4F1F3` | `#1E3338` |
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
| Needs fixes | **N things left to fix**, where N is the number of **Unmet** verdicts; **Still needs fixing** if they cannot be counted |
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

## Agreed decisions and reasons

The source for every row is the request that created this page (2026-12-29), written by the user. Phases 3 to 5 are not built yet. The user set the scope and wording of phase 2 in the phase 2 request (2026-12-29).

| Date | Decision | Reason | Phase |
|---|---|---|---|
| 2026-12-29 | Use the structure of concept C, “길잡이 카드” (guide cards) | Chosen by the user | All |
| 2026-12-29 | Use the ink-teal colors in the table above | Chosen by the user | 1 |
| 2026-12-29 | Navigate with tabs at the top on a computer and four tabs at the bottom on a phone | No reason on record | 2 |
| 2026-12-29 | Show each conversation's status in plain words in the list | No reason on record | 2 |
| 2026-12-29 | Show progress as **요청 → AI 작업·검토 → 내가 확인** (request → AI work and review → my check) | No reason on record | 3 |
| 2026-12-29 | Show the result in one card | No reason on record | 3 |
| 2026-12-29 | Put plain wording next to the existing status names **미검증** (Unverified) and **보완 필요** (Needs fixes) | No reason on record | 2 (list), 3 |
| 2026-12-29 | Choose the mode with the chips **만들기·고치기** (Build or fix), **물어보기** (Ask) and **여럿이 의논하기** (Talk it over) | No reason on record | 2 |
| 2026-12-29 | Guide the first run with three cards and add no second guide | No reason on record | 2 |
| 2026-12-29 | Name the usage chart **이 PC 기록** (records on this PC) and split it into **Anthias** and **직접 사용** (direct use) | No reason on record | 5 |
| 2026-12-29 | Quota cards show the five-hour and weekly windows; Grok shows its plan only | No reason on record | 5 |

### The five phases

The user set the scope of phases 1 and 2. The order and grouping of phases 3–5 are a **proposal** that divides up the decisions above. Confirm each phase with the user before starting it.

| Phase | Scope | Status |
|---|---|---|
| 1 | Shared colors, with no change to layout, markup or JS behavior | Built |
| 2 | Top tabs, phone bottom tabs, conversation list, mode chips, first-run cards | Built |
| 3 | Step tracker and result card | Planned |
| 4 | The rest of the message area (the mode chips were built in phase 2) | Planned |
| 5 | Usage chart and quota cards | Planned |

## What must not change

- Element IDs and `data-*` attributes. The interface code and tests depend on them.
- At least 4.5:1 contrast between text and background, computed on the blended result for translucent backgrounds
- Touch targets of at least 44px on phones
- The status names **미검증** (Unverified) and **보완 필요** (Needs fixes). Plain wording is added next to them, not used instead.
- Each AI's quota bar color and the red at 20% or less
- Color values kept in one place, `public/conversation.css`

## Related code

- [index.html](../../public/index.html) — markup of the tabs, list and chips
- [conversation.js](../../public/conversation.js) — `threadState`, `paintChips`, `chooseAsk`, `renderFirstRunGuide`
- [language.js](../../public/language.js) — English wording
- [conversation.css](../../public/conversation.css) — shared colors and the workspace
- [style.css](../../public/style.css) — base elements
- [extras.css](../../public/extras.css) — `--x-*` aliases, dark mode, focus
- [studio.css](../../public/studio.css) — `--st-*` aliases
- [browser.css](../../public/browser.css) — `--exp-*` aliases
- [conductor.css](../../public/conductor.css), [devui.css](../../public/devui.css) — default AI settings, developer tools
- [sw.js](../../public/sw.js) — stylesheet cache

## Related tests

- [mobile-style.test.js](../../test/mobile-style.test.js) — contrast, touch targets, AI bar colors, aliases, old colors
- [redesign-ui.test.js](../../test/redesign-ui.test.js) — tabs, plain wording in the list, mode chips
- [first-run-guide-ui.test.js](../../test/first-run-guide-ui.test.js) — first-run cards
- [talk-chat-ui.test.js](../../test/talk-chat-ui.test.js) — how much height the content keeps on a phone

## Not yet verified

- How the new colors look in real browsers and on real devices. Contrast was computed from the CSS values.
- The layout of the tabs, chips, conversation list and first-run cards in real browsers and on real devices, and how the bottom bar behaves with the home indicator and the on-screen keyboard. These were checked only on a simulated DOM and from the CSS values.
- The box outlines in the task flow diagram (`public/studio.js`) and the theme color of the installed app (`public/manifest.webmanifest`) are set outside the CSS and still use the old colors.
