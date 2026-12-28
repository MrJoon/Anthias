# Desktop app

[Contents](README.en.md) · [한국어](desktop-app.md) · How to use it: [Desktop app](../guide/desktop-app.en.md)

## Purpose

Install and run Anthias without using a terminal.

## Current behavior

- **Server** — If an authenticated Anthias server is running on `4317`, the app connects to it and does not start another. If another program uses the port, it shows an error. A server the app started is restarted if it exits, up to 4 failures.
- **Setup and sign-in** — Checks Git and four AI tools. Codex and Claude Code are installed to `~/.anthias/tools` with the bundled npm; the others open their official instructions. Sign-in happens in a terminal.
- **External address** — The app manages the tunnel, so the address survives a restart of the server alone. Restarting the app or computer changes it.
- **Quitting** — Closing the window leaves the app in the menu bar or tray. **Quit** stops only the server and tunnel the app started.
- **Updates** — Checked at launch and every 6 hours. The Windows installer updates on quit; Mac and portable builds show a link.
- Releases are unsigned. Windows run with `contextIsolation` and the sandbox on.

## Agreed decisions and reasons

| Date | Decision | Reason | Source |
|---|---|---|---|
| 2026-12-28 | Offer a desktop app | Install without a terminal | `949bfea` |
| 2026-12-28 | Reuse a running server | No reason on record | `949bfea` |
| 2026-12-28 | The app manages the tunnel | The address survives a server restart | `949bfea` |
| 2026-12-28 | Release without signing | No reason on record | `949bfea` |

## What must not change

- The app never starts a second server next to a running one.
- Quitting the app does not stop a server it did not start.
- The app never receives or stores sign-in details for AI tools.

## Related code

- [desktop/main.mjs](../../desktop/main.mjs), [desktop/controller.mjs](../../desktop/controller.mjs) — window, menu and server
- [desktop/tools.mjs](../../desktop/tools.mjs), [desktop/setup.js](../../desktop/setup.js) — tool checks and installation
- [desktop/tunnel.mjs](../../desktop/tunnel.mjs) — external address
- [desktop/build.mjs](../../desktop/build.mjs), [release.yml](../../.github/workflows/release.yml) — builds and releases

## Related tests

- [desktop/controller.test.mjs](../../desktop/controller.test.mjs), [tunnel.test.js](../../tunnel.test.js), [release.test.js](../../release.test.js)

## Not yet verified

On 2026-12-28 an unsigned app was built on an Apple Silicon Mac. It connected to a running server and showed the tool checks. These have not been verified yet:

- The main window, the menu bar menu and the install and sign-in buttons
- The app starting the server itself, and the address surviving a server restart
- Updates, and builds and real devices for Intel Mac and Windows
- The macOS warning when a downloaded file is first opened
