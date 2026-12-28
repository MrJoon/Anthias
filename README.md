<div align="center">
  <img src="public/icon.svg" width="72" alt="">
  <h1>Anthias</h1>
  <p><strong>An open-source workspace that splits coding work across AI tools<br>and lets you check the result before it touches your code</strong></p>
  <p>Use Codex, Claude Code, Gemini and Grok from one screen on your own computer.</p>
  <p>
    <img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-4C8BF5">
    <img alt="Runtime: Node.js 24+" src="https://img.shields.io/badge/Node.js-24%2B-36864A?logo=nodedotjs&amp;logoColor=white">
    <img alt="CLI: Codex, Claude Code, Gemini, Grok" src="https://img.shields.io/badge/CLI-Codex%20%C2%B7%20Claude%20Code%20%C2%B7%20Gemini%20%C2%B7%20Grok-6655CD">
  </p>
  <p><strong>English</strong> · <a href="README.ko.md">한국어</a></p>
</div>

![Chat screen. Conversations that are running, queued or ready to apply are on the left, with a result and a message box to continue from it](docs/chat-en.png)

## Why Anthias

With two or more AI coding tools, you end up moving between terminals and explaining the same task again. Work stops when one tool runs out of quota. And when an AI says it is done, you still have to find out whether that is true.

Anthias connects the tools you are already signed in to.

1. **Ask** — Describe the task in a chat, from your computer or phone.
2. **Assign** — Anthias picks an AI from the type of work, past results and remaining quota.
3. **Work** — The AI edits a copy, not your files. If its quota runs out, another AI continues.
4. **Check** — Checks and tests run, and another AI can review the change.
5. **Apply** — You read the change and apply it. Committing and pushing stay your decision.

There is no Anthias account or hosted service. It uses each tool's own sign-in and subscription and keeps records on your computer. Requests and code go to the AI provider you use.

## Features

- **Automatic assignment** — Picks an AI from its record and remaining quota, prefers idle ones, and hands work over when quota runs out.
- **Cross-review** — One AI builds, another checks each requirement. Findings are fixed and checked again automatically.
- **Parallel work** — Large tasks are split across AIs, and each part is reviewed by a different AI. Several conversations can run at once.
- **Talk** — Several AIs discuss a topic and summarize where they agree. It ends right away if first opinions match, and runs up to five rounds, plus an extension, if they don't.
- **Quota management** — See each tool's remaining quota and reset time, keep a reserve, and schedule work for after a reset.
- **Phone and notifications** — Ask, approve and check from your phone, and get completion and quota alerts in Slack or other webhooks.
- **Attachments** — Send images, PDFs, Office and HWPX documents to any AI.
- **Terminal** — Other AI coding tools can use the same tasks and history through `node bridge.mjs`.

![Task details. The request, Gemini's answer, Claude's review verdicts and the check results in order](docs/detail-en.png)

<a id="시작하기"></a>

## Get started

There are two ways to use Anthias day to day, and they work together.

| | Where | How |
| --- | --- | --- |
| **Desktop app** | The Mac or Windows computer that runs the AI tools | Open the Mac DMG or extract the Windows ZIP and run Anthias.exe. The app includes Node.js and helps you install and sign in to the tools. [Desktop app](docs/guide/desktop-app.md) |
| **Browser over HTTPS** | Your phone or another computer | Turn on remote access on the first computer, open its HTTPS address and sign in with an access key. [Remote access](docs/guide/remote.md) |

> [!NOTE]
> **The desktop downloads are pending.** The first release is planned as v0.1.0, with a Mac DMG and a Windows x64 ZIP on the [Releases page](https://github.com/MrJoon/Anthias/releases). Until then, [run Anthias from source](docs/guide/source.md); the browser path works the same way.

[Getting started](docs/guide/start.md) covers both paths up to your first reply.

### A first request

Add a Git repository under **Projects → Add existing folder**, then try:

> Find how to run and test this project, then add a "Quick start" section to README.md. Do not change other files.

Read the change under **Compare changes** below the answer and choose **Apply** to write it to your files.

### For developers and automation

Run the server from source, or hand work to it from scripts and other AI coding tools. You need [Node.js 24 or newer](https://nodejs.org/en/download), [Git](https://git-scm.com/downloads) and at least one AI coding tool you are signed in to.

```sh
git clone https://github.com/MrJoon/Anthias.git
cd Anthias
npm ci --omit=dev
npm start
```

In a second terminal, run `node bridge.mjs open` to connect your browser. [Run from source](docs/guide/source.md) · [Use it from a terminal](docs/guide/terminal.md)

## Before you rely on it

- **Only committed code is included.** Each work copy starts from your latest commit.
- **A copy is not a sandbox.** AI tools run with your account's permissions. Use repositories you trust.
- **Passing checks does not prove the change is right.** Default checks cover syntax and patch format. Project tests are optional.
- **Never expose port 4317.** Remote access uses the authenticated port 4318. See [Security](SECURITY.md).
- Features checked only by mock tests are listed in [Not confirmed yet](docs/verification.en.md).
- **Parts of the interface are still in Korean.** This includes the desktop app's setup window and menu, terminal messages and some messages in the English interface.

## FAQ

**Can I use just one AI tool?**<br>
Yes. Only cross-review, Talk and fallback need two or more.

**Does it cost anything?**<br>
Anthias is free. Your AI tools' limits and prices still apply, and cross-review and Talk use more quota.

**A tool I connected does not appear.**<br>
Check that you are signed in to it on the computer running the server, then select **Refresh** in Settings. `npm run doctor` also checks your setup.

## Documentation

| Document | Contents |
| --- | --- |
| [Guide](docs/guide.md) | Assignment, review and apply, Talk, quota, projects |
| [Remote access and webhooks](docs/guide/remote.md) | Phone access, alerts, passkeys |
| [Run from source](docs/guide/source.md) · [Terminal](docs/guide/terminal.md) | For developers and automation |
| [Feature specs](docs/spec/README.en.md) | The agreed decisions and reasons for each feature |
| [Contributing](CONTRIBUTING.md) · [Add an AI tool](providers/README.md) | Development setup, tests and releases |
| [Changelog](CHANGELOG.md) · [Security](SECURITY.md) | Recent changes and reporting vulnerabilities |

## License

[Apache-2.0](LICENSE)
