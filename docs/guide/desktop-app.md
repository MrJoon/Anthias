# Desktop app

[Guide contents](../guide.md) · [한국어](desktop-app.ko.md) · Design and decisions: [Desktop app](../spec/desktop-app.en.md)

Install Anthias on a Mac or Windows computer and control it from the menu bar or tray. To use it from a phone or another computer, open it [in a browser over HTTPS](remote.md). Developers can also [run it from source](source.md).

## Install

> [!IMPORTANT]
> **Desktop downloads have not been published yet.** The first public release will be v0.1.0, so the steps below cannot be followed yet. They describe what to do once the files appear on the [Releases page](https://github.com/MrJoon/Anthias/releases). Until then, use [Run from source](source.md).

The app includes Node.js and npm. It opens in Korean if that is your computer's first language, and in English otherwise. You can [change the language](#language) at the top of the setup window.

1. **Mac** — Open the `arm64` DMG for Apple Silicon or `x64` for Intel. Drag Anthias into Applications. If you downloaded a ZIP, extract it first. If macOS blocks the unsigned app, right-click it and choose **Open**, or select **System Settings → Privacy & Security → Open Anyway**.
2. **Windows x64** — Extract the full ZIP, then run **Anthias.exe** from the extracted folder. Keep the executable beside its DLLs and resources.
3. **Setup and sign-in** — Set up Git and at least one AI tool. **Install** installs Codex or Claude Code under `~/.anthias/tools`. **Installation guide** opens the official instructions for Gemini CLI (`agy`) and Grok CLI. **Sign in** runs the sign-in command in a new terminal. Finish signing in, then select **Check again** and **Start**. **Test connection** can use tokens.

If an Anthias server is already running on port 4317, the app connects to it. Otherwise it starts one in Anthias-Practice. Continue with [Get your first reply](start.md#get-your-first-reply).

## Menu and quitting

| Menu item | What it does |
|---|---|
| **Open window** | Open the window |
| **Check setup and sign-in again** | Repeat setup and sign-in checks |
| **Turn on remote access** · **Turn off remote access** | Turn remote access on or off now |
| **Turn on remote web access when Anthias starts** | [Turn remote access on at every start](#remote-access-at-every-start) |
| **Copy address** | Copy the HTTPS address |
| **Restart server** | Restart the server once running tasks finish |
| **Language** | Choose [English or 한국어](#language) |
| **Start at login** | Start the app when you sign in to the computer |
| **Check for updates** | Turn update checks on or off |
| **Quit** | Quit, and stop the server and tunnel the app started |

Closing the window leaves Anthias in the menu bar or tray. Restarting only the server the app manages keeps the remote address. Restarting the app or computer gives you a new one. A fixed address requires a Cloudflare account.

## Language

Choose **English** or **한국어** at the top of the setup window or under **Language** in the menu. The setup window, the menu and the Anthias window all switch, and the Anthias window reloads.

It also works the other way: **EN / KO** or **Settings → Display and installation → Language** in the Anthias window changes the app's language. Choosing **Automatic** there makes the app follow the computer's language again.

## Remote access at every start

**Turn on remote web access when Anthias starts** is off by default. Select it in the setup window or the menu to turn on remote access each time the app starts, beginning with the next start. It needs [`cloudflared`](remote.md#turn-on-remote-access), like turning it on by hand.

The address changes each time the app starts. Use **Copy address** in the menu, open the address on the other device and [sign in](remote.md#turn-on-remote-access) with an access key or webhook code.

If you turn remote access off while the app is running, it stays off until the next start, even if the server restarts.

## Updates

The app checks GitHub for a published stable release at launch and every six hours. Use **Check for updates** in the tray to turn it off. When a newer download is available for your computer, choose **Download**. On Windows, quit the app, extract the new ZIP into a separate folder, and run the new Anthias.exe. On Mac, copy the app from the new DMG to Applications.

Once the files are public, use the release’s `SHA256SUMS` to verify your download. Windows release checks cover ZIP extraction, app launch and authentication responses.
