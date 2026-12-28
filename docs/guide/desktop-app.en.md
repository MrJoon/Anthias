# Desktop app

[Guide contents](../guide-en.md) · [한국어](desktop-app.md) · Design and decisions: [Desktop app](../spec/desktop-app.en.md)

Install Anthias from a release file and control it from the menu bar or tray. To run it from a source ZIP, see [First-time setup](start.en.md).

## Download the installer

Get the file for your computer from the [latest release](https://github.com/MrJoon/Anthias/releases/latest). The desktop app includes Node.js and npm.

1. **Mac** — Open the `arm64` DMG for Apple Silicon or `x64` for Intel. Drag Anthias into Applications. If you downloaded a ZIP, extract it first. If macOS blocks the unsigned app, right-click it and choose **Open**, or select **System Settings → Privacy & Security → Open Anyway**.
2. **Windows** — Run the `win` EXE to install or the `portable` EXE to launch directly. If SmartScreen warns about the unsigned app, choose **More info → Run anyway**.
3. In **설치와 로그인** (Setup and sign-in), set up Git and at least one AI tool. **설치** installs Codex or Claude Code. **설치 안내** opens the official instructions for Gemini CLI (`agy`) and Grok CLI. **로그인** runs the sign-in command in a new terminal. Finish signing in, then select **다시 확인 → 시작하기** (Check again → Start).

Closing the window leaves Anthias in the menu bar or system tray. **종료** (Quit) stops the server and tunnel the app started. Restarting the app-managed server keeps the remote address. Restarting the app or computer gives you a new address. A fixed address requires a Cloudflare account.

The tray menu lets you reopen the window, repeat setup, start or stop remote access, copy the address, schedule a restart and launch at login. Setup uses the existing server on port 4317 if it finds one. Otherwise it starts a server in Anthias-Practice. To install a CLI, Codex and Claude Code use npm under `~/.anthias/tools`. A connection test can use tokens.

Updates are checked at launch and every six hours. Toggle **업데이트 확인** in the tray. The Windows installer downloads updates and installs them on quit. Mac and portable builds show a download link.
