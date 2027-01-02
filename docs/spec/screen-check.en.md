# Screen check

[Wiki contents](README.en.md) · [한국어](screen-check.md)

## Purpose

Let people check work that changes a screen by looking at it instead of reading code. Before work, show the expected screen for few tokens; after work, show before and after side by side. This must also work on a phone.

## Current behavior

Both **After work: before and after** and **Before work: preview patch** are built.

### Shared: taking screenshots (built)

- Chrome on this PC (else Chromium or Edge) starts without a window and with an empty temporary profile, takes the picture and quits. It never touches the user's own browser tabs, sign-ins or history. Without a browser, nothing is taken and "No screen check" is recorded with the reason.
- The page is the project's `npm run dev` server, as in the existing preview. Paths come from the project's **Pages to check** (up to 3, default `/`).
- Two sizes, desktop (1280×800) and mobile (390×844), saved as JPEG next to the task record and deleted with it.
- No AI is called, so no tokens are used.
- Pages that need a sign-in cannot be taken. The browser reaches only the address of the dev server, so fonts, images and scripts from other sites are missing. A page that leads to another site is not taken.
- Pictures are taken in the background after the task ends, one task at a time. Before and after may each take up to 60 seconds, and all pictures of a task share 4 MB. A large picture is saved at lower quality, and left out if it is still too large.
- A dev server that is already running is used as it is and stays on. Only one started for the pictures is stopped.
- **Pages to check** is under **Projects → Advanced → Project settings** (`settings.screenPages`). Each must start with `/`.
- The environment variable `ANTHIAS_BROWSER` sets the path of the browser program, or `off` to take no pictures at all. `ANTHIAS_SCREENS=off` turns off only the automatic ones.

### After work: before and after (built)

- **When** — Taken automatically only when the task finished, its change includes screen files (`.html .css .scss .less .js .jsx .ts .tsx .vue .svelte` in UI folders or components), automatic checks (`npm test`) were on for the task, and a `dev` script exists. Turning on automatic checks counts as allowing project code to run.
- The same applies when the result is not **Done** (**Needs review**, **Checks failed** and so on), as long as screen files changed. A task cut off on the way, **Stopped** or **Timed out**, is not taken automatically and only gets the button.
- Otherwise the result card offers only a **Take screenshots** button, which asks before running code like the existing preview. Only this PC and owner devices can press it, and an owner device enters its PIN. Tasks requested remotely are never taken automatically.
- **Before** is the task's starting commit; **after** is the work folder. Before is taken in a separate temporary worktree, which is removed right away. After starts the dev server in the work folder, so files it writes that Git does not ignore can become part of the task's change, as with the existing preview.
- The result card shows them side by side (stacked on narrow screens); tap to enlarge.
- The state is in `job.screens.state`: `taking` shows **Taking screenshots**, `done` shows **Screen check**, `skipped` shows **No screen check** with the reason, and `offer` shows **Take screenshots**. Reasons are fixed phrases, and the dev server's output is not kept. A failure never changes the state of the task.
- Resuming the task deletes the earlier pictures. If the server stops while taking them, the next start goes back to the **Take screenshots** button.
- `GET /jobs/:id/screens/:name` accepts only names that the task kept, and answers only screens that can see the task in their list.
- **Settings → How AI works → Before and after screenshots** (`settings.screenCheck`) turns it off (on by default). Only the **Take screenshots** button is left then. Only this PC changes the setting.

### Before work: preview patch (built)

- **When** — Turning on **Preview first** in message options (⋯, off by default) creates a preview instead of starting the task right away. While it is off, if a request looks like a screen change (decided strictly by pure code rules, with no AI calls), a single **Preview first?** button appears above the message box; no tokens are used until it is pressed. Both are hidden when the project has no `dev` script, in chat projects, and on non-owner remote sessions.
- **Confirmation and access** — Confirms once before running `npm run dev`, noting that text visible on the current screen and the request are sent to an AI once and may use AI quota. Only this PC and owner devices can create previews, and owner devices use the same confirmation PIN as **Take screenshots**.
- **How** — Captures the first configured page (default `/`, PC and mobile) via `openBrowser`, strips scripts, styles, `meta`, `hidden`/`aria-hidden="true"`, computed `display:none`/`visibility:hidden` elements, input values, `contenteditable` text, `data-*` attributes and long attributes inside the browser (keeping `id`, `class`, `role`, `type` and `name`) while capping raw HTML at 120,000 chars, then trims linearly on the server (14,000-char cap) before sending it with the request once to a lightweight model at low effort. Claude, Codex and Grok disable tools via `noTools` CLI flags; Gemini has no option to disable tools and runs in plan mode, where reads outside the folder are automatically rejected. Accepts only the fixed JSON shape (`{css, edits, plan, possible}`) within size/count limits; invalid output fails immediately without retrying.
- **Sanitization and overlay** — Snippets are cleaned with an allowlist using existing `sanitize-html` and `postcss` (stripping scripts, event attributes, `javascript:` and external URLs, `iframe`/`object`/`embed`/`form` submission/`meta`/`base`, `hidden`/`aria-hidden` elements together with their contents, CSS `@import` and external `url()`, while allowing CSS child combinators `>` and blocking `<`, `@`, `\`, braces and semicolons, and excluding `document.head` and its descendants), then applied in the same headless browser with scripts disabled to capture the expected screenshots. If `Emulation.setScriptExecutionDisabled(true)` fails, the patch is not applied and that device's expected screenshot fails. `img[src]` and CSS `url()` are restricted strictly to same-origin static asset URLs already loaded by the current page (any new relative URL is stripped), and the browser network interceptor is frozen to those already-loaded asset GETs while applying the patch so stateful GET endpoints cannot be triggered. Anthias never modifies project files, though running `npm run dev` in the project folder can still create files generated by the dev server itself (such as `next-env.d.ts`).
- **Limits and usage** — Reuses existing model selection, quota reserve baselines, limits and usage tracking, and displays the tokens used on the preview card. If the chosen AI becomes paused or runs out of quota while waiting in the queue (even when its reserve is 0), it is not called and the reason is returned; calls blocked by policy without invoking the AI are not recorded in usage history. If the AI response exceeds `aiMs`, the preview fails with **Timed out**.
- **Result** — Shows **Now / Expected** side by side (stacked on narrow screens), tap to enlarge, a one-line plan, tokens used, an **Expected view only — the actual result may differ** disclaimer, and **Proceed as shown · Try again · Cancel**. When `possible=false`, the expected screen is omitted and only the plan and same buttons appear. Proceeding starts the task once with the original request, attachments, mode and options intact, attaching the sanitized snippet as an "aim for this look" reference. Running previews can be cancelled, and failures show the reason and **Proceed anyway**.
- **Reload, sign-out and tab close** — Preview cards live in the current tab, so reloading or losing sign-in (`requireKey`) clears the card (attachments and options are not restored across a reload, matching other unsent requests), while the original request text is saved in tab storage (`sessionStorage`) and restored into the message box. On page close or reload (`pagehide`), the browser sends a `keepalive` cancel request to stop the server immediately. Even if that cancel never arrives (network drop, expired sign-in, etc.), the server checks the client's polling heartbeat (`GET /preview-patch/:id`) when starting from the queue and right before calling the AI; if no poll arrived for 75 seconds, it cancels without calling the AI and cleans up temporary files. An AI call already in flight when a cancel fails to arrive cannot be undone, and any leftover images are cleaned up on the next sweep (or after 24 hours / restart).
- **Storage, cleanup and serialization** — Preview images enforce the same permissions as before/after screenshots (`GET /preview-patch/:id/screens/:name`), share the single-file queue with before/after capture so dev servers never overlap, and are deleted on proceed, cancel, record/thread deletion, after 24 hours and on server restart. Starting a new preview while another is still running for the same project and thread cancels the earlier one and runs only the new one (finished previews are left alone). If the user tries to start the dev server via `/dev preview.start` while a preview is using a server it started, the preview leaves that dev server running when it finishes. On server shutdown, Anthias waits for browser, dev server and preview cleanup (up to the 6.5-second cap) before exiting.

## Agreed decisions and reasons

| Date | Decision | Reason | Source |
|---|---|---|---|
| 2027-01-01 | Before/after screenshots only for tasks that changed screen files | Pointless for backend or docs work | User request |
| 2027-01-01 | Taking screenshots uses no AI | It must not cost extra tokens | User request |
| 2027-01-01 | The expected screen lays snippets over the current page instead of drawing a new design | The request was an expected view before work at minimal tokens; cheaper than a new design and closer to the result | User request |
| 2027-01-01 | The browser runs without a window and with a temporary profile | It must not show on the user's screen or touch their browser | User question |

## What must not change

- Taking screenshots never calls an AI.
- The preview patch calls an AI only when the user presses or turns it on.
- The preview patch never changes files.
- Never touch the user's browser profile, tabs or sign-ins; never open a window.
- Never run project code without asking on a task whose automatic checks are off.
- Never ignore quota reserves.

## Related code

- [screens.js](../../server/projects/screens.js) — what counts as a screen change, taking pictures, serialized queue, states and storage
- [preview-patch.js](../../server/projects/preview-patch.js) — before-work preview patch HTML trimming, prompt, JSON validation, allowlist sanitization, browser overlay and lifecycle/cleanup
- [delivery.js](../../server/projects/delivery.js) — finding the browser and running it without a window
- [devtools.js](../../server/projects/devtools.js) — dev server preview
- [workspace.js](../../server/projects/workspace.js) — temporary worktree of the starting commit (`baseCopy`)
- [jobs.js](../../server/routes/jobs.js), [settings.js](../../server/routes/settings.js), [state.js](../../server/routes/state.js) — pictures, screenshot and preview-patch routes, proceed wiring, settings
- [screens.js](../../public/screens.js), [preview-patch.js](../../public/preview-patch.js) — result card screenshots and before-work preview UI

## Related tests

- [screens.test.js](../../test/screens.test.js), [screens-server.test.js](../../test/screens-server.test.js), [screens-ui.test.js](../../test/screens-ui.test.js) — with a fake browser and dev server, so no real Chrome starts
- [preview-patch.test.js](../../test/preview-patch.test.js), [preview-patch-server.test.js](../../test/preview-patch-server.test.js), [preview-patch-ui.test.js](../../test/preview-patch-ui.test.js) — fake browser, dev server and AI covering the full preview-patch flow

## Not yet verified

- Before/after screenshots with a real project's dev server
- Real token use of the preview patch and how close the expected screen is to the result
- Finding Chrome or Edge and starting the dev server on Windows
- The layout of the result card in real browsers and on phones
