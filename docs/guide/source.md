# Run from source

[Guide contents](../guide.md) · [한국어](source.ko.md)

For developers and automation, and for anyone who wants to try Anthias before [an installer is published](desktop-app.md#install). Everyday use is described in [Getting started](start.md).

[Windows](#windows) · [Mac](#mac) · [Clone with Git](#clone-with-git) · [Troubleshooting](#troubleshooting)

## Prepare your computer

### Windows

1. Install [Node.js 24 or newer](https://nodejs.org/en/download). Select **LTS → Windows Installer (.msi)**. This runs Anthias on your PC.
2. Install [Git for Windows](https://git-scm.com/download/win) with the default options. Git keeps track of file versions.
3. Open **Start**, search for **Command Prompt**, and open a new window. [Connect your AI tool](#connect-an-ai-tool).

### Mac

1. Install [Node.js 24 or newer](https://nodejs.org/en/download). Choose **LTS → macOS Installer (.pkg)**.
2. Press **Command + Space**, type **Terminal** and press Return. Run `git --version`. If an installation window appears, finish the installation and reopen Terminal.
3. [Connect your AI tool](#connect-an-ai-tool).

## Connect an AI tool

If you already signed in to a supported AI tool, skip to [Run from a source ZIP](#run-from-a-source-zip). Otherwise, paste the following commands **one line at a time**. Press Enter after each line and wait for the first command to finish.

```text
npm install -g @openai/codex
codex login
```

Finish signing in through your browser. Your account may have usage limits or charges. See the [official Codex guide](https://developers.openai.com/codex/cli/) for installation and sign-in help.

## Run from a source ZIP

On the [Anthias repository page](https://github.com/MrJoon/Anthias), select **Code → Download ZIP**. This is the source code, not the app installer. Right-click the downloaded file and select **Extract All** on Windows. On a Mac, double-click the ZIP. Open the extracted folder.

| Computer | Double-click |
|---|---|
| Windows | **Start-Windows.cmd** |
| Mac | **Start-Mac.command** |

Keep the window open. Your browser opens already signed in. If it does not, double-click the same launcher again. A browser you have connected once can also open [the local address](http://127.0.0.1:4317) directly.

Continue with [Get your first reply](start.md#get-your-first-reply).

## Clone with Git

```sh
git clone https://github.com/MrJoon/Anthias.git
cd Anthias
npm ci --omit=dev
npm start
```

In a second terminal, run `node bridge.mjs open` to open this computer's browser already signed in. `npm run doctor` checks Node.js, Git and the AI tools.

- **Start at login (macOS)** — `python3 install-login.py` has launchd start the server and keep it running. [Stopping and automatic resume](work.md#stopping-and-automatic-resume)
- **Automation** — Scripts and other AI coding tools can hand over tasks, read results and restart the server with `node bridge.mjs`. [Use it from a terminal](terminal.md)
- **Development** — [Contributing](../../CONTRIBUTING.md) lists the test commands and rules.

## Troubleshooting

- **Stop and reopen** — Press Ctrl+C in the launcher window. Next time, double-click the same launcher. It may reopen your last project.
- **node, npm, git or codex not found** — Finish installing the missing tool, close the app and command window, then reopen them. Use Command Prompt rather than PowerShell on Windows.
- **The launcher does not open** — Check that you trust the source of your download. On Windows, open the extracted folder, type `cmd` in the address bar and press Enter. On Mac, type `cd ` in Terminal, drag the extracted folder into the window and press Return. On either system, run `node start.mjs` to see the error.
- **Asked for an access key on this computer** — The browser is new to Anthias. Double-click the launcher again or run `node bridge.mjs open` in the Anthias folder.
- **Already running** — The launcher opens the server that is already running. Stop it first if you want the practice project. The practice launcher and the developer command `npm start` keep separate histories because they use different starting folders.

Windows command handling has been tested with simulated paths. A full run on a Windows PC is still pending.
