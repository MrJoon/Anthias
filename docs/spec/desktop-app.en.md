# Desktop app

[Contents](README.en.md) · [한국어](desktop-app.md) · How to use it: [Desktop app](../guide/desktop-app.md)

## Purpose

Install and run Anthias without using a terminal.

## Current behavior

- **Server** — If an authenticated Anthias server is running on `4317`, the app connects to it and does not start another. If another program uses the port, it shows an error. A server the app started is restarted if it exits, up to 4 failures.
- **Setup and sign-in** — Checks Git and four AI tools. Codex and Claude Code are installed to `~/.anthias/tools` with the bundled npm; the others open their official instructions. Sign-in happens in a terminal.
- **External address** — The app manages the tunnel, so the address survives a restart of the server alone. Restarting the app or computer changes it.
- **Remote access on start** — With `remoteOnStart` on, the app turns on remote access once, when the server first becomes ready after the app starts. It is off by default. A tunnel that is already up is left alone, and remote access turned off during a run is not turned on again after a server restart.
- **Language** — Korean and English. Without a saved choice, the app follows the computer's first language, using English for anything but Korean. Changing it in the setup window or menu also changes the main window's web language (`anthias.language`, `anthias.guide.language`) and reloads it. If there is no main window, this happens the next time one opens. A language changed on the web is saved in the app when the main window loads, and choosing **Automatic** there clears the app's saved choice too.
- **Quitting** — Closing the window leaves the app in the menu bar or tray. **Quit** stops only the server and tunnel the app started.
- **Updates** — Checked at launch and every 6 hours. A published stable GitHub release with the matching DMG or ZIP offers a download.
- Releases are unsigned. Windows run with `contextIsolation` and the sandbox on.
- **Setup IPC** — Only the current setup window's main frame at the exact URL of the bundled `setup.html` can invoke setup commands. This excludes subframes even if they load the same file.
- **Notifications** — The main window's main frame and the requesting document must both use the `http://127.0.0.1:4317` origin. Permission checks also verify the requesting origin. The setup window and subframes receive no permissions.
- **Release check** — Before drafting, the Windows job checks ZIP extraction, launch, the app window, the bundled Node.js runtime and authentication on both listeners.

## Agreed decisions and reasons

| Date | Decision | Reason | Source |
|---|---|---|---|
| 2026-12-28 | Offer a desktop app | Install without a terminal | `949bfea` |
| 2026-12-28 | Reuse a running server | No reason on record | `949bfea` |
| 2026-12-28 | The app manages the tunnel | The address survives a server restart | `949bfea` |
| 2026-12-28 | Use a Windows ZIP starting with v0.1.0 | Users can extract and run Anthias.exe | User request |
| 2026-12-28 | Follow the PC language by default and let users change it | The app was in Korean only | User request |
| 2026-12-28 | Turning on remote access at start is off by default | For safety, users turn it on themselves | User request |
| 2026-12-28 | Release without signing | No reason on record | `949bfea` |

## What must not change

- The app never starts a second server next to a running one.
- Quitting the app does not stop a server it did not start.
- The app never receives or stores sign-in details for AI tools.

## Related code

- [desktop/main.mjs](../../desktop/main.mjs), [desktop/controller.mjs](../../desktop/controller.mjs) — window, menu and server
- [desktop/tools.mjs](../../desktop/tools.mjs), [desktop/setup.js](../../desktop/setup.js) — tool checks and installation
- [desktop/i18n.mjs](../../desktop/i18n.mjs) — text and language choice
- [desktop/tunnel.mjs](../../desktop/tunnel.mjs) — external address
- [desktop/build.mjs](../../desktop/build.mjs), [release.yml](../../.github/workflows/release.yml) — builds and releases

## Related tests

- [desktop/controller.test.mjs](../../desktop/controller.test.mjs), [desktop/i18n.test.mjs](../../desktop/i18n.test.mjs), [i18n.test.js](../../i18n.test.js), [tunnel.test.js](../../tunnel.test.js), [release.test.js](../../release.test.js)

## Not yet verified

On Apple Silicon, we installed the DMG, checked tool setup, and used **Start** to open the app window against the running server. See the [verification notes](../verification.en.md) for the live HTTPS check and remaining items.

- The menu bar menu, individual tool install and sign-in buttons, and live notifications
- The app starting the server itself, and the address surviving a server restart
- Switching the language and syncing it with the web screen in the real app window, and turning on remote access at start
- Updates, and builds and real devices for Intel Mac and Windows
- The macOS warning when a downloaded file is first opened
