# Interface design

[Contents](README.en.md) · [한국어](ui.md)

## Purpose

Let a first-time user see how far a task has come and what they need to check. Every screen uses the same colors and reads equally well in light and dark mode.

The interface changes in five phases. Only phase 1 (color) is in the code so far.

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

## Agreed decisions and reasons

The source for every row is the request that created this page (2026-12-29), written by the user. Nothing outside phase 1 is built yet.

| Date | Decision | Reason | Phase |
|---|---|---|---|
| 2026-12-29 | Use the structure of concept C, “길잡이 카드” (guide cards) | Chosen by the user | All |
| 2026-12-29 | Use the ink-teal colors in the table above | Chosen by the user | 1 |
| 2026-12-29 | Navigate with tabs at the top on a computer and four tabs at the bottom on a phone | No reason on record | 2 |
| 2026-12-29 | Show each conversation's status in plain words in the list | No reason on record | 2 |
| 2026-12-29 | Show progress as **요청 → AI 작업·검토 → 내가 확인** (request → AI work and review → my check) | No reason on record | 3 |
| 2026-12-29 | Show the result in one card | No reason on record | 3 |
| 2026-12-29 | Put plain wording next to the existing status names **미검증** (Unverified) and **보완 필요** (Needs fixes) | No reason on record | 3 |
| 2026-12-29 | Choose the mode with chips | No reason on record | 4 |
| 2026-12-29 | Name the usage chart **이 PC 기록** (records on this PC) and split it into **Anthias** and **직접 사용** (direct use) | No reason on record | 5 |
| 2026-12-29 | Quota cards show the five-hour and weekly windows; Grok shows its plan only | No reason on record | 5 |

### The five phases

The user set the scope of phase 1. The order and grouping of phases 2–5 are a **proposal** that divides up the decisions above. Confirm each phase with the user before starting it.

| Phase | Scope | Status |
|---|---|---|
| 1 | Shared colors, with no change to layout, markup or JS behavior | Built |
| 2 | Top tabs, phone bottom tabs, conversation list | Planned |
| 3 | Step tracker and result card | Planned |
| 4 | Mode chips and the message area | Planned |
| 5 | Usage chart and quota cards | Planned |

## What must not change

- Element IDs and `data-*` attributes. The interface code and tests depend on them.
- At least 4.5:1 contrast between text and background, computed on the blended result for translucent backgrounds
- Touch targets of at least 44px on phones
- The status names **미검증** (Unverified) and **보완 필요** (Needs fixes). Plain wording is added next to them, not used instead.
- Each AI's quota bar color and the red at 20% or less
- Color values kept in one place, `public/conversation.css`

## Related code

- [conversation.css](../../public/conversation.css) — shared colors and the workspace
- [style.css](../../public/style.css) — base elements
- [extras.css](../../public/extras.css) — `--x-*` aliases, dark mode, focus
- [studio.css](../../public/studio.css) — `--st-*` aliases
- [browser.css](../../public/browser.css) — `--exp-*` aliases
- [conductor.css](../../public/conductor.css), [devui.css](../../public/devui.css) — default AI settings, developer tools
- [sw.js](../../public/sw.js) — stylesheet cache

## Related tests

- [mobile-style.test.js](../../test/mobile-style.test.js) — contrast, touch targets, AI bar colors, aliases, old colors

## Not yet verified

- How the new colors look in real browsers and on real devices. Contrast was computed from the CSS values.
- The box outlines in the task flow diagram (`public/studio.js`) and the theme color of the installed app (`public/manifest.webmanifest`) are set outside the CSS and still use the old colors.
