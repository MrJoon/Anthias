<div align="center">
  <img src="public/icon.svg" width="72" alt="">
  <h1>Anthias</h1>
  <p>Use your local AI coding tools from one browser window.</p>
  <p><a href="README.md">한국어</a> · <strong>English</strong></p>
</div>

[Routing · Design · Webhooks](docs/public-release.md) · [Apache-2.0](LICENSE) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## Start here

Try Anthias with a practice document before opening your own files. You need one AI account. No coding experience is required.

| Your computer | Step-by-step guide | File to open |
| --- | --- | --- |
| Windows | [Set up Windows](docs/guide-en.md#windows) | `Start-Windows.cmd` |
| Mac | [Set up macOS](docs/guide-en.md#mac) | `Start-Mac.command` |

1. Install [Node.js 24 or newer](https://nodejs.org/en/download) and [Git](https://git-scm.com/downloads). [Connect an AI tool](docs/guide-en.md#connect-an-ai-tool).
2. From the [repository home page](https://github.com/MrJoon/Anthias), select **Code → Download ZIP** and extract the folder. If you cloned the repository, use your existing copy.
3. Double-click the file for your computer. Keep the window open and select **English** in the welcome guide.
4. Choose **Anthias-Practice → Preview first task**. Read the question, then select **Run first task**. Your AI will explain the sample document.

> [!NOTE]
> The welcome guide is bilingual. The [menu reference](docs/guide-en.md#find-your-way-around) translates the main Korean controls. Windows command handling has been tested with simulated paths. A full run on a Windows PC is still pending.

[First reply](docs/guide-en.md#get-your-first-reply) · [Troubleshooting](docs/guide-en.md#troubleshooting) · [Roadmap in Korean](ROADMAP.md)

![Anthias chat with usage and task details](docs/chat.png)

[Task board, live preview and integrations](docs/guide-en.md#project-workspace) · [Mobile sign-in](docs/guide-en.md#work-from-your-own-phone)

## What you can do

- Connect Codex, Gemini, Claude Code or Grok. One connected tool is enough.
- Ask a question, assign a coding task or have a second agent review changes.
- Compare proposed edits with the original files before applying them.
- Check available quota and recorded token usage. Estimated API costs can differ from subscription charges.

> [!IMPORTANT]
> Tasks start from the latest Git commit. Uncommitted edits are omitted. A working copy does not isolate your computer. Only open trusted projects. Requests and project data may be sent to the selected AI provider. Keep local port 4317 private.

## Run from a Git checkout

With Node.js 24+, Git and one signed-in CLI, run these commands in the repository folder.

```sh
node setup.mjs
npm ci --omit=dev
npm start
```

Run `node bridge.mjs open` to open Anthias signed in. After that, the same browser can use [the local address](http://127.0.0.1:4317). This starts in your checkout. The practice launcher uses a separate folder and history. Press Ctrl+C to stop.

For development, install the test dependencies and run the suite.

```sh
npm ci
npm test
```
