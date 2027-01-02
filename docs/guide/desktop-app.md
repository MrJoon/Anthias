# Desktop app

[Guide contents](../guide.md) · [한국어](desktop-app.ko.md) · Design and decisions: [Desktop app](../spec/desktop-app.en.md)

Install Anthias on a Mac or Windows computer and control it from the menu bar or tray. To use it from a phone or another computer, open it [in a browser over HTTPS](remote.md). Developers can also [run it from source](source.md).

## Install

Download from the [latest release](https://github.com/MrJoon/Anthias/releases/latest).

The app includes Node.js and npm. It opens in Korean if that is your computer's first language, and in English otherwise. You can [change the language](#language) at the top of the setup window.

1. **Mac** — Open the `arm64` DMG for Apple Silicon or `x64` for Intel. Drag Anthias into Applications. If you downloaded a ZIP, extract it first. If macOS says it cannot verify the app the first time, choose **Done**, then **System Settings → Privacy & Security → Open Anyway**. If v0.1.0 says **"Anthias is damaged and can't be opened"**, that was a signing problem; download v0.1.1 or later.
2. **Windows x64** — Extract the full ZIP, then run **Anthias.exe** from the extracted folder. Keep the executable beside its DLLs and resources.
3. **Setup and sign-in** — Set up Git and at least one AI tool. [**Install**](#install-missing-programs) adds whatever is missing. Even if you have the ChatGPT or Claude desktop app, you need to install a tool here separately. One AI tool is enough. **Sign in** runs the sign-in command in a new terminal. Finish signing in, then select **Check again** and **Start**. **Test connection** can use tokens.

If an Anthias server is already running on port 4317, the app connects to it. Otherwise it starts one in Anthias-Practice. If you used Anthias from source on this computer, or Claude Code or Codex in a terminal, register the same folder with **Projects → Add existing folder** to [see those chats too](projects.md#see-chats-that-are-already-on-this-computer). Requests you already imported from a file appear once when you enable linked chats. Chats from another computer [move with a file](projects.md#move-chat-history-to-another-computer). Continue with [Get your first reply](start.md#get-your-first-reply).

## Install missing programs

**Install** first shows the name, the source and where it goes. Nothing is downloaded until you agree, and **Cancel** changes nothing. One installation runs at a time, and quitting the app stops it.

| Item | What it is | How it is installed |
|---|---|---|
| Git | A free program that keeps a record of file changes | `winget` on Windows, Apple's command line tools window on Mac |
| Codex | Use with a ChatGPT account | The official npm package, in `~/.anthias/tools` |
| Claude Code | Use with a Claude account | The official npm package, in `~/.anthias/tools` |
| Gemini CLI (`agy`) | Use with a Google account | Google's official installation script |
| Grok CLI | Use with a Grok account | The official npm package, in `~/.anthias/tools` |

- **Git on Mac** — Apple's installer opens in its own window. Finish there, then select **Check again**.
- **Git on Windows** — Windows may ask for permission during the installation. If `winget` is missing or the installation fails, the official download page opens.
- **If it fails** — The window says why and shows **Installation guide**, which opens the tool's official instructions.

## Menu and quitting

| Menu item | What it does |
|---|---|
| **Open window** | Open the window |
| **Open in browser** | Open Anthias signed in in this computer's default browser. Available only while the server is running |
| **Check setup and sign-in again** | Repeat setup and sign-in checks |
| **Turn on remote access** · **Turn off remote access** | Turn remote access on or off now |
| **Turn on remote web access when Anthias starts** | [Turn remote access on at every start](#remote-access-at-every-start) |
| **Copy address** | Copy the HTTPS address |
| **Restart server** | Restart the server once running tasks finish |
| **Language** | Choose [English or 한국어](#language) |
| **Start at login** | Start the app when you sign in to the computer |
| **Check for updates** | Turn [automatic updates](#updates) on or off |
| **Install update now** | Install a downloaded update. Shown only when one is ready |
| **Quit** | Quit, and stop the server and tunnel the app started |

Closing the window leaves Anthias in the menu bar or tray. Restarting only the server the app manages keeps the remote address. Restarting the app or computer gives you a new one. A fixed address requires a Cloudflare account.

## Language

Choose **English** or **한국어** at the top of the setup window or under **Language** in the menu. The setup window, the menu and the Anthias window all switch, and the Anthias window reloads.

It also works the other way: **EN / KO** or **Settings → Display & language → Language** in the Anthias window changes the app's language. Choosing **Automatic** there makes the app follow the computer's language again.

## Remote access at every start

**Turn on remote web access when Anthias starts** is off by default. Select it in the setup window or the menu to turn on remote access each time the app starts, beginning with the next start. If [`cloudflared`](remote.md#turn-on-remote-access) is missing, the app asks at start whether to install it. If you cancel, remote access stays off.

The address changes each time the app starts. Use **Copy address** in the menu, open the address on the other device and [sign in](remote.md#turn-on-remote-access) with an access key or a chat app code.

If you turn remote access off while the app is running, it stays off until the next start, even if the server restarts.

## Updates

The app checks GitHub for a published stable release at launch and every six hours. It downloads a newer version in the background, shows the progress when you point at the menu bar or tray icon, and checks the file against the release’s `SHA256SUMS`. Then it asks when to install:

- **Restart now** — Quits, installs the update and opens the app again. The server the app started and any running tasks stop, so wait for important tasks to finish.
- **Later** — Installs the update the next time you quit, then opens the app again. To install it sooner, choose **Install update now** in the menu.

If the new version does not open, the app puts the old one back.

To turn automatic updates off, clear **Check for updates** in the menu. An update that is already downloaded is then installed only if you choose **Install update now**.

### When the app cannot update itself

**Download** opens the release page instead if the file does not match its checksum, the last installation failed, or the app cannot be replaced where it is:

- **Mac** — The app is running from the DMG or from a folder you cannot change, or is on a different disk from your home folder. Move Anthias into Applications and open it from there.
- **Windows** — The folder with Anthias.exe also has other files in it, you cannot change its parent folder, or a folder with the same name ending in `.old` is next to it. Keep Anthias in a folder of its own. If a `.old` folder was left behind, check what is in it before you delete it.

To install by hand on Windows, quit the app, extract the new ZIP into a separate folder, and run the new Anthias.exe. On Mac, copy the app from the new DMG to Applications. On Windows the folder keeps its name after an automatic update, even if the name includes an older version number.
