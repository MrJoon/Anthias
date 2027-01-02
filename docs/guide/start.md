# Getting started

[Guide contents](../guide.md) · [한국어](start.ko.md)

Install Anthias on one computer, then reach it from any browser. The first goal is a reply about a practice document, so your own files are not touched. You need one Mac or Windows computer and an account for one supported AI tool.

| Path | Use it for |
|---|---|
| [Desktop app](#on-your-computer-the-desktop-app) | The computer that holds your projects and runs the AI tools |
| [Browser over HTTPS](#on-your-phone-or-another-computer-a-browser) | A phone or another computer. Nothing to install there. |

## On your computer: the desktop app

1. Get the Mac DMG or Windows x64 ZIP from the [latest release](https://github.com/MrJoon/Anthias/releases/latest). Follow the steps in [Desktop app](desktop-app.md#install).
2. In the setup window, prepare Git and at least one AI tool, and sign in to it. **Install** adds what is missing [without a terminal](desktop-app.md#install-missing-programs).
3. Select **시작하기** (Start). Anthias opens in its own window, already signed in.

## Get your first reply

1. Select **Connect** on the first **Getting started** card, then **English** in the welcome window if needed. At least one tool should say **Ready**. After signing in, click **Check again**.
2. Click **Choose a project**. Keep **Anthias-Practice** selected and leave the path blank. If a different project appears, Anthias may have connected to a server that was already running. Check the project before you continue.
3. Click **Preview first task** and read the question. **Run first task** sends your request and project information to the selected AI provider and uses tokens.
4. Click **View reply**. An explanation of the practice README means the app is working.

Try asking “Add a one-line greeting to the README.” Anthias works in a copy. Review the changes before applying them to your original files. If you closed the guide, reopen it from **Settings → Display & language → Quick start**.

## On your phone or another computer: a browser

The computer running Anthias must stay on. Remote access uses `cloudflared`, Cloudflare's free connection program. If it is missing, Anthias [asks whether to install it](remote.md#install-cloudflared).

1. Turn on remote access from the app menu with **Turn on remote access**, or in **Settings → Phone access & alerts** with **Start remote access**. Copy the HTTPS address.
2. In **Settings → Advanced → Advanced · Device access and passkeys**, choose **Register device or issue key** and issue an **Owner** key for your own device.
3. Open the HTTPS address in the browser on your phone or other computer and enter the key.

Never expose port 4317. To get phone notifications when a task finishes, you can connect Discord in a few minutes ([Remote access and chat app alerts](remote.md#chat-app-alerts-and-sign-in)). [Remote access and chat app alerts](remote.md) also covers keys for other people, fixed addresses, alerts and passkeys.

## Next steps

- [Screens](screens.md) — What each part of the screen does
- [Running and applying work](work.md) — Reviews, follow-ups and applying a result
- [Run from source](source.md) and [Use it from a terminal](terminal.md) — For developers and automation
