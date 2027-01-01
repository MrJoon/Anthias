# Screen check

[Wiki contents](README.en.md) · [한국어](screen-check.md)

## Purpose

Let people check work that changes a screen by looking at it instead of reading code. Before work, show the expected screen for few tokens; after work, show before and after side by side. This must also work on a phone.

## Current behavior

Not built yet. Below is the agreed design.

### Shared: taking screenshots

- Chrome on this PC (else Chromium or Edge) starts without a window and with an empty temporary profile, takes the picture and quits. It never touches the user's own browser tabs, sign-ins or history. Without a browser, nothing is taken and "No screen check" is recorded with the reason.
- The page is the project's `npm run dev` server, as in the existing preview. Paths come from the project's **Pages to check** (up to 3, default `/`).
- Two sizes, desktop (1280×800) and mobile (390×844), saved as JPEG next to the task record and deleted with it.
- No AI is called, so no tokens are used.
- Pages that need a sign-in cannot be taken.

### After work: before and after

- **When** — Taken automatically only when the task finished, its change includes screen files (`.html .css .scss .less .js .jsx .ts .tsx .vue .svelte` in UI folders or components), automatic checks (`npm test`) were on for the task, and a `dev` script exists. Turning on automatic checks counts as allowing project code to run.
- Otherwise the result card offers only a **Take screenshots** button, which asks before running code like the existing preview.
- **Before** is the task's starting commit; **after** is the work folder.
- The result card shows them side by side (stacked on narrow screens); tap to enlarge.
- **Settings → Screen check → Before and after** turns it off (on by default).

### Before work: preview patch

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

## Must not change

- Taking screenshots never calls an AI.
- The preview patch calls an AI only when the user presses or turns it on.
- The preview patch never changes files.
- Never touch the user's browser profile, tabs or sign-ins; never open a window.
- Never run project code without asking on a task whose automatic checks are off.
- Never ignore quota reserves.

## Related code

- `server/projects/delivery.js` — Chrome capture (existing)
- `server/projects/devtools.js` — dev server preview (existing)

## Related tests

Added with the implementation.

## Not yet verified

- Before/after screenshots with a real project's dev server
- Real token use of the preview patch and how close the expected screen is to the result
- Finding Chrome or Edge on Windows
