# Screen check

[Wiki contents](README.en.md) · [한국어](screen-check.md)

## Purpose

Let people check work that changes a screen by looking at it instead of reading code. Before work, show the expected screen for few tokens; after work, show before and after side by side. This must also work on a phone.

## Current behavior

**After work: before and after** is built. **Before work: preview patch** is not built yet, and its section below is the agreed design.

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

### Before work: preview patch (not built)

- **When** — Only when **Preview first** is on in the message options (⋯). For a request that looks like a screen change, a single **See a preview first?** button appears above the message box; no tokens are used until it is pressed.
- **How** — Take the current page, send a trimmed copy of its HTML and the request to a light model at low effort, and get back only CSS and HTML snippets to lay over the page, in a fixed JSON shape, with an output cap. No files change. Scripts and event attributes are stripped before the snippets are applied and the page is taken again.
- Quota reserves and limits apply as for any task. The tokens used are shown on the preview card.
- **Result** — **Now / Expected** side by side with **Go ahead · Again · Cancel**. Go ahead starts the task with the snippets attached as "aim for this look".
- If the model says it cannot make snippets (new features, behavior changes), show a one-line plan instead of an expected screen, with the same buttons.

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

- [screens.js](../../server/projects/screens.js) — what counts as a screen change, taking pictures, states and storage
- [delivery.js](../../server/projects/delivery.js) — finding the browser and running it without a window
- [devtools.js](../../server/projects/devtools.js) — dev server preview
- [workspace.js](../../server/projects/workspace.js) — temporary worktree of the starting commit (`baseCopy`)
- [jobs.js](../../server/routes/jobs.js), [settings.js](../../server/routes/settings.js) — pictures, the request to take them, settings
- [screens.js](../../public/screens.js) — the result card

## Related tests

- [screens.test.js](../../test/screens.test.js), [screens-server.test.js](../../test/screens-server.test.js), [screens-ui.test.js](../../test/screens-ui.test.js) — with a fake browser and dev server, so no real Chrome starts

## Not yet verified

- Before/after screenshots with a real project's dev server
- Real token use of the preview patch and how close the expected screen is to the result
- Finding Chrome or Edge and starting the dev server on Windows
- The layout of the result card in real browsers and on phones
