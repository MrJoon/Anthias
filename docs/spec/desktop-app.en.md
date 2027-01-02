# Desktop app

[Contents](README.en.md) · [한국어](desktop-app.md) · How to use it: [Desktop app](../guide/desktop-app.md)

## Purpose

Install and run Anthias without using a terminal.

## Current behavior

- **Server** — If an authenticated Anthias server is running on `4317`, the app connects to it and does not start another. If another program uses the port, it shows an error. A server the app started is restarted if it exits, up to 4 failures.
- **Setup and sign-in** — Checks Git and four AI tools. Every missing item has an **Install** button. Sign-in happens in a terminal; on Windows paths are passed in environment variables rather than interpolated into the shell command so paths with `&`, parentheses, spaces and non-ASCII characters work. Connection tests also run before Git is installed.
  - **Question** — A native dialog names the program, its source and where it goes. Nothing is downloaded or run without a yes, and canceling leaves everything as it is. One installation runs at a time. Closing the setup window does not stop an active installation; reopening shows its progress and log and lets the user cancel it. Canceling or quitting stops the installer and confirms child and grandchild processes have exited, sending `SIGKILL` on Mac if any remain.
  - **Codex, Claude Code, Grok** — The bundled npm installs the official package to `~/.anthias/tools`.
  - **Gemini (`agy`)** — `install.sh` (Mac) or `install.ps1` (Windows, with PowerShell `-NonInteractive`) from `https://antigravity.google/cli/` is saved to a temporary file, run and deleted. Only addresses under `/cli/` on the same HTTPS host are allowed, up to 1 MB. No checksum is published for the script itself, so it is not checked; the script checks the SHA-512 of the program.
  - **Git** — Windows uses `winget`, and the official page opens if it is missing or fails. On Mac, Homebrew Git and `xcode-select -p` are checked first so `/usr/bin/git` does not open Apple's prompt when developer tools are missing. If `xcode-select --install` reports already installed, the window shows the re-check result; an unaccepted Xcode license shows license instructions.
  - **Failure** — The window shows the reason and an **Installation guide** button. The install folders are in `PATH` from the start, so a new tool is found without opening the app again. If a task is running (`409`) when an installation finishes, the window tells the user to check again after the task ends instead of restarting.
- **External address** — The app manages the tunnel, so the address survives a restart of the server alone. Restarting the app or computer changes it. When no server is running yet, remote access menu items tell the user to finish setup first. If `cloudflared` is already being installed, the app waits on status instead of sending `install` again; if the server restarts during the download, it waits to reconnect without showing raw connection errors and aligns the notice with the actual outcome. A tunnel on an external server is tracked for quit cleanup only when its state is actually `installing`, `starting` or `running`.
- **Remote access on start** — With `remoteOnStart` on, the app turns on remote access once, when the server first becomes ready after the app starts. It is off by default. Without `cloudflared` it [asks whether to install it](remote-access.en.md#installing-cloudflared), and canceling leaves remote access off. A tunnel that is already up is left alone, and remote access turned off during a run is not turned on again after a server restart.
- **Language** — Korean and English. Without a saved choice, the app follows the computer's first language, using English for anything but Korean. Changing it in the setup window or menu also changes the main window's web language (`anthias.language`, `anthias.guide.language`) and reloads it. If there is no main window, this happens the next time one opens. A language changed on the web is saved in the app when the main window loads, and choosing **Automatic** there clears the app's saved choice too.
- **Quitting** — Closing the window leaves the app in the menu bar or tray. **Quit** stops only the server and tunnel the app started.
- **Updates** — Checked at launch and every 6 hours. When a published stable GitHub release has the ZIP for this platform and CPU, the app downloads it to `updates/<version>/` in its data folder. The DMG is for the first install only.
  - **Checks** — Only HTTPS addresses under this repository's `releases/download/`, and GitHub's file storage after a redirect, are allowed. The limit is 600 MB. The ZIP is extracted only after its SHA-256 matches `SHA256SUMS`, and the extracted app must have the release's version.
  - **Installing** — **Restart now** installs at once and **Later** installs on the next quit. A separate helper waits for the app to exit, replaces it and opens it again. If a step fails, it puts the old app back and does not try that version again. **Later** does not install while a Mac is shutting down.
  - **When it cannot install** — The app offers the release page if a check fails or the app cannot be replaced safely. That includes a Windows folder that also holds other files, because the whole folder is replaced and the old one deleted. A lost connection is tried again at the next check.
  - **Turning it off** — Clearing **Check for updates** stops checks, downloads and installing on quit. **Install update now** still works for an update that is ready.
- Releases are unsigned. Windows run with `contextIsolation` and the sandbox on.
- **Setup IPC** — Only the current setup window's main frame at the exact URL of the bundled `setup.html` can invoke setup commands. This excludes subframes even if they load the same file.
- **Notifications** — The main window's main frame and the requesting document must both use the `http://127.0.0.1:4317` origin. Permission checks also verify the requesting origin. The setup window and subframes receive no permissions.
- **Windows setup check** — Running `windows-setup.yml` presses the buttons of the built app to install Git and the AI tools, and checks that the official sign-in page opens. No account is used. It is run separately when needed and does not block a release.
- **Release check** — Before drafting, the Windows job checks ZIP extraction, launch, the app window, the bundled Node.js runtime and authentication on both listeners. If the Apple Silicon runner hangs before its first step, only that job fails and the build runs again on another macOS image; the draft is made only when all five installers are present.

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
| 2026-12-28 | Install updates from the release ZIP with our own installer and a SHA-256 check | The app is unsigned and Windows ships as a ZIP, so electron-updater cannot install updates | User request |
| 2026-12-28 | Keep the bundled npm at 11.21.3 and do not move to 12 | The latest 12.2.3 has the same 29 advisories and blocks install scripts, which leaves Claude Code unable to run. [Impact of each advisory](../verification.en.md) | User request |
| 2027-01-02 | Install missing tools and `cloudflared` from the app after asking | People who are not developers, especially on Windows, can finish setup without a terminal | User request |

## What must not change

- No program is downloaded or installed before the user clicks and confirms. Installers run with a list of arguments, never a shell command string.
- The app never starts a second server next to a running one.
- Quitting the app does not stop a server it did not start.
- Nothing from a downloaded update runs before its SHA-256 matches, and paths are never put into a shell command.
- The app never receives or stores sign-in details for AI tools.

## Related code

- [desktop/main.mjs](../../desktop/main.mjs), [desktop/controller.mjs](../../desktop/controller.mjs) — window, menu and server
- [desktop/tools.mjs](../../desktop/tools.mjs), [desktop/setup.js](../../desktop/setup.js) — tool checks and installation
- [desktop/i18n.mjs](../../desktop/i18n.mjs) — text and language choice
- [desktop/updates.mjs](../../desktop/updates.mjs), [desktop/installer.mjs](../../desktop/installer.mjs) — update checks, downloads and installation
- [desktop/tunnel.mjs](../../desktop/tunnel.mjs) — external address
- [desktop/build.mjs](../../desktop/build.mjs), [release.yml](../../.github/workflows/release.yml) — builds and releases

## Related tests

- [desktop/controller.test.mjs](../../desktop/controller.test.mjs), [desktop/i18n.test.mjs](../../desktop/i18n.test.mjs), [desktop/updates.test.mjs](../../desktop/updates.test.mjs), [desktop/installer.test.mjs](../../desktop/installer.test.mjs), [i18n.test.js](../../test/i18n.test.js), [tunnel.test.js](../../test/tunnel.test.js), [release.test.js](../../test/release.test.js)

## Not yet verified

On Apple Silicon, we installed the DMG, checked tool setup, and used **Start** to open the app window against the running server. See the [verification notes](../verification.en.md) for the live HTTPS check and remaining items.

- The menu bar menu, individual tool install and sign-in buttons with their dialogs in the Mac app, and live notifications
- Installing with `xcode-select` and the Mac Gemini script and finding the tool right away, a missing `winget`, and the state after finishing sign-in on Windows
- The app starting the server itself, and the address surviving a server restart
- Switching the language and syncing it with the web screen in the real app window, and turning on remote access at start
- A real update on Mac and Windows, and builds and real devices for Intel Mac and Windows
- The macOS warning when a downloaded file is first opened
