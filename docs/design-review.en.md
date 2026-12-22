# UI Regression Criteria

These criteria help contributors and maintainers catch UI regressions before merging a PR. Visual taste and personal preference are out of scope.

## Rules

- **No scorecards**: The 100-point total, 60-point mock table, and task success-rate ratios are retired.
- **Pass / Block / Unconfirmed**: Record every check as **Pass** or **Block**, and list any untested environment separately as **Unconfirmed**.
- **Same bar for 1, 2, or 4 AIs**: All four core tasks apply whether a user has 1, 2, or 4 AI tools connected.
- **Hard block**: Any change that misleads users about verification status or approval/apply scope blocks merge.

## Core Tasks (1, 2, and 4 AIs)

| Task | Pass criteria | How to check | Block criteria |
| --- | --- | --- | --- |
| **1. Request & progress** | Users can send a request and see both running status and assigned AI(s) in chat, thread list, and details. | Connect 1, 2, or 4 AIs, submit a prompt, and inspect chat, sidebar list, and details. | Cannot submit, missing progress state or assigned AI, or untranslated text hiding status. |
| **2. Result & verification** | **Done / Needs fixes / Unverified / Failed** are distinct in label and tone, showing check evidence and unconfirmed items. | Open one task of each state and check badges, alerts, and unconfirmed summaries across chat, recent status, and details. | Unverified, failed, or unmet work shown as passed/done; missing failure/unmet reasons or unconfirmed items. |
| **3. Approval & apply** | Approval shows target, impact, and Approve/Reject together; applied files match the reviewed diff. | Check a pending approval in inbox and details; open **Compare changes** on a finished task, verify files and diff, then apply. | Missing target/impact or buttons; applying changes outside the reviewed diff. |
| **4. Quota status** | Each AI shows remaining quota, reset time, and check timestamp, or clearly distinguishes **Unsupported / Check failed / Not connected** without confusing single-AI users. | Open the dashboard quota cards across measured, unmeasured, disconnected, and paused states. | Disconnected or unmeasured shown as 0% or ready; missing timestamps/reset times; unsupported and check failure indistinguishable. |

## Three-Stage Process

| Stage | When | Method | Scope | Block rule | Reporting |
| --- | --- | --- | --- | --- | --- |
| **1. Automated per PR** | Every PR (CI) | jsdom + synthetic data (`npm test`) | Core task DOM, KO/EN labels, state branches, static 4.5:1 CSS contrast & 44px rules | Any test failure blocks merge | CI pass/fail |
| **2. Manual browser check** | PRs changing UI flow | Human runs affected task(s) in a real browser | Affected core tasks + 4.5:1 contrast, 44px touch targets, horizontal overflow, clipping, navigation | Misleading verification/approval state, broken flow, or blocking overflow/clipping | List Pass / Block / Unconfirmed in PR |
| **3. Pre-release matrix** | Before release | KO/EN × Phone (390px) / Desktop (1440px) × Light / Dark (8 combos) | All 4 core tasks + layout, contrast, touch | Any core task failure or misleading state | Separate **synthetic / browser / real device** results and **unconfirmed combos** |

## Automated Test Mapping

Only existing tests are listed. `todo` items mark criteria not yet enforced by the current UI.

### Covered today

- **Task 1 (Request & progress)**: `design-regression.test.js` (1/2/4 AIs × KO/EN submit, progress, assigned AIs), `conversation.test.js` (navigation, thread switch during submit), `concurrency-ui.test.js` (thread priority, queueing/cancel, drafts & attachments).
- **Task 2 (Result & verification)**: `design-regression.test.js` (1/2/4 AIs × KO/EN four-state distinction, evidence, unconfirmed items), `detail.test.js` (verdicts, unverified/risky warnings, up to 3 unconfirmed items), `conversation.test.js` (cross-view status consistency), `judgment.test.js` & `review-gate.test.js` (verdict parsing/merging, risky & unverified push blocks).
- **Task 3 (Approval & apply)**: `design-regression.test.js` (1/2/4 AIs × KO/EN approval details target/impact/actions, inbox prompt/buttons, diff review, apply confirmation & hash-matched apply), `conversation.test.js` & `concurrency-ui.test.js` (approval details impact note and disabled reasons under concurrency limits).
- **Task 4 (Quota status)**: `design-regression.test.js` (1/2/4 AIs × KO/EN measured/unmeasured/disconnected labels & timestamps), `dashboard-usage.test.js` (plan vs 5h/weekly, pause messages in KO/EN), `tide.test.js` (4 CLIs, inactive vs unmeasured, per-card Claude timestamp).
- **Language & mobile static rules**: `i18n.test.js` (EN static/dynamic labels, user content preserved), `mobile-style.test.js` (44px mobile targets, static 4.5:1 light/dark contrast), `mobile-layout.test.js` (remote iPhone dark mode hints/guide/usage).

### Not yet covered (`design-regression.test.js` `todo`)

- **Task 1**: English chat progress text still contains Korean (`timeline()` in `public/conversation.js` does not translate roles or `"진행 중…"`).
- **Task 3**: Approval inbox does not explain what approving changes (`public/station.js` omits the impact note shown in details).
- **Task 3**: Compare changes dialog has no separate target file list outside `#patch`.
- **Task 3**: Compare changes dialog only shows impact on original files in the confirmation prompt after clicking Apply.
- **Task 4**: Quota cards do not distinguish unsupported providers from failed checks (`readQuota()` in `quota.js` drops the reason, so both show "No quota reading").
