# Desktop app

[Guide contents](../guide.md) · [한국어](desktop-app.ko.md) · Design and decisions: [Desktop app](../spec/desktop-app.en.md)

Install Anthias on a Mac or Windows computer and control it from the menu bar or tray. To use it from a phone or another computer, open it [in a browser over HTTPS](remote.md). Developers can also [run it from source](source.md).

## Install

> [!IMPORTANT]
> **Desktop downloads have not been published yet.** The first public release will be v0.1.0, so the steps below cannot be followed yet. They describe what to do once the files appear on the [Releases page](https://github.com/MrJoon/Anthias/releases). Until then, use [Run from source](source.md).

The app includes Node.js and npm. The setup window and menu are in Korean, so the English meaning is shown in parentheses.

1. **Mac** — Open the `arm64` DMG for Apple Silicon or `x64` for Intel. Drag Anthias into Applications. If you downloaded a ZIP, extract it first. If macOS blocks the unsigned app, right-click it and choose **Open**, or select **System Settings → Privacy & Security → Open Anyway**.
2. **Windows x64** — Extract the full ZIP, then run **Anthias.exe** from the extracted folder. Keep the executable beside its DLLs and resources.
3. **설치와 로그인** (Setup and sign-in) — Set up Git and at least one AI tool. **설치** (Install) installs Codex or Claude Code under `~/.anthias/tools`. **설치 안내** (Installation guide) opens the official instructions for Gemini CLI (`agy`) and Grok CLI. **로그인** (Sign in) runs the sign-in command in a new terminal. Finish signing in, then select **다시 확인** (Check again) and **시작하기** (Start). **연결 검사** (Test connection) can use tokens.

If an Anthias server is already running on port 4317, the app connects to it. Otherwise it starts one in Anthias-Practice. Continue with [Get your first reply](start.md#get-your-first-reply).

## Menu and quitting

| Menu item | What it does |
|---|---|
| **창 열기** | Open the window |
| **설치와 로그인 다시 점검** | Repeat setup and sign-in checks |
| **외부 접속 켜기** · **외부 접속 끄기** | Turn remote access on or off |
| **주소 복사** | Copy the HTTPS address |
| **서버 재시작** | Restart the server once running tasks finish |
| **로그인 시 자동 실행** | Start the app when you sign in to the computer |
| **업데이트 확인** | Turn update checks on or off |
| **종료** | Quit, and stop the server and tunnel the app started |

Closing the window leaves Anthias in the menu bar or tray. Restarting only the server the app manages keeps the remote address. Restarting the app or computer gives you a new one. A fixed address requires a Cloudflare account.

## Updates

The app checks GitHub for a published stable release at launch and every six hours. Use **업데이트 확인** (Check for updates) in the tray to turn it off. When a newer download is available for your computer, choose **Download**. On Windows, quit the app, extract the new ZIP into a separate folder, and run the new Anthias.exe. On Mac, copy the app from the new DMG to Applications.

Once the files are public, use the release’s `SHA256SUMS` to verify your download. Windows release checks cover ZIP extraction, app launch and authentication responses.
