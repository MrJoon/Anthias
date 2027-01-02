# Architecture

[한국어](ARCHITECTURE.md) · [README](../README.md) · [Feature specs](spec/README.en.md) · [Changelog](../CHANGELOG.md)

This page describes the folder layout for the Anthias server, naming and dependency rules, and root entrypoints.

## Folder map

The HTTP layer and all server domain modules live under `server/`. Never name a subfolder under `server/` `docs`, `test` or `tests`, because `desktop/package.json` excludes those directory names when packaging the desktop app.

| Area | Files | Responsibility |
|---|---|---|
| `server/` entry & shared state | [app.js](../server/app.js), [state.js](../server/state.js) | HTTP server setup, authentication, static files and route dispatch; shared runtime state and job execution coordination |
| `server/routes/` | [state.js](../server/routes/state.js), [jobs.js](../server/routes/jobs.js), [talk.js](../server/routes/talk.js), [projects.js](../server/routes/projects.js), [settings.js](../server/routes/settings.js), [remote.js](../server/routes/remote.js), [uploads.js](../server/routes/uploads.js), [design.js](../server/routes/design.js) | HTTP API route handlers grouped by area |
| `server/platform/` | [platform.js](../server/platform/platform.js) | Windows executable resolution (`command`) and CLI environment allowlist (`cliEnv`), command line of a running process (`processCommand`) |
| `server/files/` | [uploads.js](../server/files/uploads.js), [attachments.js](../server/files/attachments.js), [office-text.js](../server/files/office-text.js), [pdf-text.js](../server/files/pdf-text.js), [pdf-text-worker.js](../server/files/pdf-text-worker.js) | Project uploads, message and Talk attachments, Office and PDF text extraction |
| `server/design/` | [design.js](../server/design/design.js), [design-board.js](../server/design/design-board.js), [design-render.js](../server/design/design-render.js) | Stitch and Claude design tool integration, design board storage, static preview rendering |
| `server/notify/` | [webhooks.js](../server/notify/webhooks.js), [slack-access.js](../server/notify/slack-access.js), [notify-language.js](../server/notify/notify-language.js), [talk-notify.js](../server/notify/talk-notify.js), [phone.js](../server/notify/phone.js) | Webhook delivery and sign-in, notification language selection, Talk progress summaries, passkeys and phone push |
| `server/ai/` | [provider-slots.js](../server/ai/provider-slots.js), [providers.js](../server/ai/providers.js), [quota.js](../server/ai/quota.js), [usage.js](../server/ai/usage.js), [usage-estimate.js](../server/ai/usage-estimate.js), [local-usage.js](../server/ai/local-usage.js), [catalog.js](../server/ai/catalog.js), [model-locks.js](../server/ai/model-locks.js), [cli-updates.js](../server/ai/cli-updates.js), [cli-logs.js](../server/ai/cli-logs.js), [metrics.js](../server/ai/metrics.js), [savings.js](../server/ai/savings.js), [exhaustion.js](../server/ai/exhaustion.js) | Per-provider concurrency slots, tool discovery, quota and local token usage, model catalog, locks on models the plan does not cover, CLI updates, finding CLI logs, exhaustion and savings tracking |
| `server/memory/` | [memory.js](../server/memory/memory.js), [session-memory.js](../server/memory/session-memory.js) | Repository index, shared project memory, rolling session memory and context delivery |
| `server/talk/` | [talk.js](../server/talk/talk.js), [discuss.js](../server/talk/discuss.js), [council-call.js](../server/talk/council-call.js) | Talk discussions, Multi-LLM Discuss, shared multi-AI call helper |
| `server/remote/` | [devices.js](../server/remote/devices.js), [local-auth.js](../server/remote/local-auth.js), [tunnel.js](../server/remote/tunnel.js), [cloudflared.js](../server/remote/cloudflared.js) | Device keys and permissions, local auth key, Cloudflare tunnel and installing `cloudflared` |
| `server/projects/` | [workspace.js](../server/projects/workspace.js), [management.js](../server/projects/management.js), [history.js](../server/projects/history.js), [earlier-history.js](../server/projects/earlier-history.js), [linked-chats.js](../server/projects/linked-chats.js), [orca-tabs.js](../server/projects/orca-tabs.js), [commands.js](../server/projects/commands.js), [explorer.js](../server/projects/explorer.js), [delivery.js](../server/projects/delivery.js), [screens.js](../server/projects/screens.js), [preview-patch.js](../server/projects/preview-patch.js), [devtools.js](../server/projects/devtools.js), [hub.js](../server/projects/hub.js) | Disposable Git workspaces, project management, chat history export/import, earlier chats on the same computer, Claude Code and Codex chats, lists of CLI commands and skills, file explorer, preview/delivery, before and after screenshots, before-work preview patches and workspace hub |
| `server/review/` | [verify.js](../server/review/verify.js), [review-fix.js](../server/review/review-fix.js), [review-input.js](../server/review/review-input.js), [review-validation.js](../server/review/review-validation.js) | Automatic verification, cross-review materials, fix passes and re-reviews |
| `server/jobs/` | [workflow.js](../server/jobs/workflow.js), [runner.js](../server/jobs/runner.js), [queue.js](../server/jobs/queue.js), [slots.js](../server/jobs/slots.js), [autonomy.js](../server/jobs/autonomy.js), [failure-guidance.js](../server/jobs/failure-guidance.js), [restart.js](../server/jobs/restart.js) | Task runner and DAG workflow, queue, concurrency limits, autonomy, failure guidance and scheduled restarts |

## Naming and import rules

- Use `kebab-case` for all folders and file names.
- Use relative imports with explicit file extensions (`.js`, `.mjs`).
- Import directly from the owning module instead of relying on cross-domain re-exports.

## Dependency direction and cycle exceptions

Dependencies point in one direction:

`app · routes → domain → platform`

- `server/platform/` does not depend on any other server domain.
- The HTTP layer ([server/app.js](../server/app.js), [server/state.js](../server/state.js) and `server/routes/`) wires domain modules together.
- Two pre-existing cycles remain documented exceptions and should not be expanded:
  1. `jobs ↔ review`: [server/jobs/workflow.js](../server/jobs/workflow.js) and [server/jobs/runner.js](../server/jobs/runner.js) depend on [server/review/verify.js](../server/review/verify.js), [server/review/review-fix.js](../server/review/review-fix.js), [server/review/review-input.js](../server/review/review-input.js) and [server/review/review-validation.js](../server/review/review-validation.js), while [server/review/review-fix.js](../server/review/review-fix.js) depends on [server/jobs/runner.js](../server/jobs/runner.js).
  2. `design ↔ projects`: [server/design/design-render.js](../server/design/design-render.js) depends on [server/projects/delivery.js](../server/projects/delivery.js), while [server/projects/management.js](../server/projects/management.js) depends on [server/design/design.js](../server/design/design.js) and [server/design/design-board.js](../server/design/design-board.js).

## Shared browser code and companion folders

- `public/` — Browser UI assets and pure JavaScript modules shared by the browser and server (`routing.js`, `allocation.js`, `planner.js`, `plan-rules.js`, `depth.js`, `commands.js`, `language.js`, etc.). Static asset serving stays anchored to `public/`.
- `demo/` — The public demo: sample data that stands in for the server, the build that copies `public/` for GitHub Pages ([demo/build.mjs](../demo/build.mjs)) and the README screenshots ([demo/shots.mjs](../demo/shots.mjs)). The app does not use it.
- `providers/` — CLI adapters ([providers/index.js](../providers/index.js), `codex.js`, `claude.js`, `grok.js`, `gemini.js`). See [Add an AI tool](../providers/README.md).
- `desktop/` — Electron desktop shell, tunnel host, updater and packaging scripts ([desktop/build.mjs](../desktop/build.mjs), [desktop/verify-package.cjs](../desktop/verify-package.cjs)).

## What stays at the root and why

These entrypoints stay at the repository root. [server.js](../server.js) is the only `.js` file left at the root.

| File | Why it stays at the root |
|---|---|
| [server.js](../server.js) | Launched directly by `package.json`, `start.mjs`, `setup.mjs`, `install-login.py`, `desktop/main.mjs` and installed desktop apps. Remains as a permanent shim that only imports [server/app.js](../server/app.js). |
| [start.mjs](../start.mjs), [setup.mjs](../setup.mjs), [bootstrap.mjs](../bootstrap.mjs) | Entrypoints for source ZIP launchers (`Start-Mac.command`, `Start-Windows.cmd`), local launcher install and runtime dependency checks. |
| [bridge.mjs](../bridge.mjs) | Terminal and external-agent CLI invoked as `node bridge.mjs`. |
| [doctor.mjs](../doctor.mjs) | Environment check run by `npm run doctor`. |
| [install-login.py](../install-login.py) | macOS launchd login-item installer. |
