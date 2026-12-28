# Architecture

[한국어](ARCHITECTURE.md) · [README](../README.md) · [Feature specs](spec/README.en.md) · [Changelog](../CHANGELOG.md)

This page describes the target folder layout for the Anthias server, naming and dependency rules, and what has moved so far. The restructure runs in steps without changing runtime behavior.

## Folder map and migration status

Server domain modules live under `server/`. Never name a subfolder under `server/` `docs`, `test` or `tests`, because `desktop/package.json` excludes those directory names when packaging the desktop app.

| Area | Status | Files | Responsibility |
|---|---|---|---|
| `server/platform/` | **Moved** | [platform.js](../server/platform/platform.js) | Windows executable resolution (`command`) and CLI environment allowlist (`cliEnv`) |
| `server/files/` | **Moved** | [uploads.js](../server/files/uploads.js), [attachments.js](../server/files/attachments.js), [office-text.js](../server/files/office-text.js), [pdf-text.js](../server/files/pdf-text.js), [pdf-text-worker.js](../server/files/pdf-text-worker.js) | Project uploads, message and Talk attachments, Office and PDF text extraction |
| `server/design/` | **Moved** | [design.js](../server/design/design.js), [design-board.js](../server/design/design-board.js), [design-render.js](../server/design/design-render.js) | Stitch and Claude design tool integration, design board storage, static preview rendering |
| `server/notify/` | **Moved** | [webhooks.js](../server/notify/webhooks.js), [slack-access.js](../server/notify/slack-access.js), [notify-language.js](../server/notify/notify-language.js), [talk-notify.js](../server/notify/talk-notify.js), [phone.js](../server/notify/phone.js) | Webhook delivery and sign-in, notification language selection, Talk progress summaries, passkeys and phone push |
| `server/ai/` | **Moved** | [provider-slots.js](../server/ai/provider-slots.js), [providers.js](../server/ai/providers.js), [quota.js](../server/ai/quota.js), [usage.js](../server/ai/usage.js), [usage-estimate.js](../server/ai/usage-estimate.js), [local-usage.js](../server/ai/local-usage.js), [catalog.js](../server/ai/catalog.js), [metrics.js](../server/ai/metrics.js), [savings.js](../server/ai/savings.js), [exhaustion.js](../server/ai/exhaustion.js) | Per-provider concurrency slots, tool discovery, quota and local token usage, catalog, exhaustion and savings tracking |
| `server/memory/` | **Moved** | [memory.js](../server/memory/memory.js), [session-memory.js](../server/memory/session-memory.js) | Repository index, shared project memory, rolling session memory and context delivery |
| `server/talk/` | **Moved** | [talk.js](../server/talk/talk.js), [discuss.js](../server/talk/discuss.js), [council-call.js](../server/talk/council-call.js) | Talk discussions, Multi-LLM Discuss, shared multi-AI call helper |
| `server/remote/` | **Moved** | [devices.js](../server/remote/devices.js), [local-auth.js](../server/remote/local-auth.js), [tunnel.js](../server/remote/tunnel.js) | Device keys and permissions, local auth key, Cloudflare tunnel |
| `server/projects/` | Planned | `workspace.js`, `management.js`, `explorer.js`, `delivery.js`, `devtools.js`, `hub.js` | Disposable Git workspaces, project management, file explorer, preview/delivery and workspace hub |
| `server/review/` | Planned | `verify.js`, `review-fix.js`, `review-input.js`, `review-validation.js` | Automatic verification, cross-review materials, fix passes and re-reviews |
| `server/jobs/` | Planned | `workflow.js`, `runner.js`, `queue.js`, `slots.js`, `autonomy.js`, `failure-guidance.js`, `restart.js` | Task runner and DAG workflow, queue, concurrency limits, autonomy, failure guidance and scheduled restarts |
| `server/app.js`, `server/routes/` | Planned | Currently root [server.js](../server.js) | HTTP entrypoint and route modules (split after domain moves complete) |

## Naming and import rules

- Use `kebab-case` for all folders and file names.
- Use relative imports with explicit file extensions (`.js`, `.mjs`).
- Import directly from the owning module instead of relying on cross-domain re-exports.

## Dependency direction and cycle exceptions

Dependencies point in one direction:

`app · routes → domain → platform`

- `server/platform/` does not depend on any other server domain.
- The HTTP layer (`server.js`, and later `server/app.js` and `server/routes/`) wires domain modules together.
- Two pre-existing cycles remain documented exceptions and should not be expanded:
  1. `jobs ↔ review`: `workflow.js` and `runner.js` depend on `verify.js`, `review-fix.js`, `review-input.js` and `review-validation.js`, while `review-fix.js` depends on `runner.js`.
  2. `design ↔ projects`: [server/design/design-render.js](../server/design/design-render.js) depends on `delivery.js`, while `management.js` depends on [server/design/design.js](../server/design/design.js) and [server/design/design-board.js](../server/design/design-board.js).

## Shared browser code and companion folders

- `public/` — Browser UI assets and pure JavaScript modules shared by the browser and server (`routing.js`, `allocation.js`, `planner.js`, `plan-rules.js`, `depth.js`, `language.js`, etc.). Static asset serving stays anchored to `public/`.
- `providers/` — CLI adapters ([providers/index.js](../providers/index.js), `codex.js`, `claude.js`, `grok.js`, `gemini.js`). See [Add an AI tool](../providers/README.md).
- `desktop/` — Electron desktop shell, tunnel host, updater and packaging scripts ([desktop/build.mjs](../desktop/build.mjs), [desktop/verify-package.cjs](../desktop/verify-package.cjs)).

## What stays at the root and why

Even after all server domains move under `server/`, these entrypoints stay at the repository root:

| File | Why it stays at the root |
|---|---|
| [server.js](../server.js) | Launched directly by `package.json`, `start.mjs`, `setup.mjs`, `install-login.py` and `desktop/main.mjs`. Remains as a permanent root shim once the body moves to `server/app.js`. |
| [start.mjs](../start.mjs), [setup.mjs](../setup.mjs), [bootstrap.mjs](../bootstrap.mjs) | Entrypoints for source ZIP launchers (`Start-Mac.command`, `Start-Windows.cmd`), local launcher install and runtime dependency checks. |
| [bridge.mjs](../bridge.mjs) | Terminal and external-agent CLI invoked as `node bridge.mjs`. |
| [doctor.mjs](../doctor.mjs) | Environment check run by `npm run doctor`. |
| [install-login.py](../install-login.py) | macOS launchd login-item installer. |
