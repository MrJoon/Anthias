# Anthias for Windows and Mac

[Guide contents](../guide-en.md) · [한국어](../start-ko.md)

Start with a practice document. You need one computer and an account for one supported AI tool. You can try the app without creating a GitHub account or opening your own project.

[Windows](#windows) · [Mac](#mac) · [Troubleshooting](#troubleshooting)

## Run from a source ZIP

### Windows

1. Install [Node.js 24 or newer](https://nodejs.org/en/download). Select **LTS → Windows Installer (.msi)**. This runs Anthias on your PC.
2. Install [Git for Windows](https://git-scm.com/download/win) with the default options. Git keeps track of file versions.
3. Open **Start**, search for **Command Prompt**, and open a new window. [Connect your AI tool](#connect-an-ai-tool).

### Mac

1. Install [Node.js 24 or newer](https://nodejs.org/en/download). Choose **LTS → macOS Installer (.pkg)**.
2. Press **Command + Space**, type **Terminal** and press Return. Run `git --version`. If an installation window appears, finish the installation and reopen Terminal.
3. [Connect your AI tool](#connect-an-ai-tool).

## Connect an AI tool

If you already signed in to a supported AI tool, skip to [Open Anthias](#open-anthias). Otherwise, paste the following commands **one line at a time**. Press Enter after each line and wait for the first command to finish.

```text
npm install -g @openai/codex
codex login
```

Finish signing in through your browser. Your account may have usage limits or charges. See the [official Codex guide](https://developers.openai.com/codex/cli/) for installation and sign-in help.

## Open Anthias

On the [Anthias repository page](https://github.com/MrJoon/Anthias), select **Code → Download ZIP**. Right-click the downloaded file and select **Extract All** on Windows. On a Mac, double-click the ZIP. Open the extracted folder.

| Computer | Double-click |
|---|---|
| Windows | **Start-Windows.cmd** |
| Mac | **Start-Mac.command** |

Keep the window open. Your browser opens already signed in. If it does not, double-click the same launcher again. A browser you have connected once can also open [the local address](http://127.0.0.1:4317) directly.

## Get your first reply

1. Select **English** in the welcome guide. At least one tool should say **Ready**. After signing in, click **Check again**.
2. Click **Choose a project**. Keep **Anthias-Practice** selected and leave the path blank. If a different project appears, check whether an older server is running before you continue.
3. Click **Preview first task** and read the question. **Run first task** sends your request and project information to the selected AI provider and uses tokens.
4. Click **View reply**. An explanation of the practice README means the app is working.

Try asking “Add a one-line greeting to the README.” Anthias uses a working copy. Review the changes before applying them to your original files.

## Troubleshooting

- **Stop** by pressing Ctrl+C in the launcher window. Next time, double-click the same launcher. It may reopen your last project.
- **Command not found** — finish installing the missing tool, close the app and command window, then reopen them. Use Command Prompt on Windows.
- **Launcher does not open** — verify the source of your download. On Windows, open the extracted folder, type `cmd` in the address bar and press Enter. On Mac, type `cd ` in Terminal, drag the extracted folder into the window and press Return. Run `node start.mjs` to see the error.
- **Asked for an access key on this computer** — the browser is new to Anthias. Double-click the launcher again or run `node bridge.mjs open` in the Anthias folder.
- **Already running** — the launcher opens the server that is already running. Stop it first if you want the practice project. The practice launcher and the developer command `npm start` keep separate histories because they use different starting folders.

Windows command handling has been tested with simulated paths. A full run on a Windows PC is still pending.
