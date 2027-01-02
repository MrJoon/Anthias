<div align="center">
  <img src="public/icon.svg" width="72" alt="">
  <h1>Anthias</h1>
  <p><strong>An open-source workspace that splits coding work across AI tools<br>and lets you check the result before it touches your code</strong></p>
  <p>Use Codex, Claude Code, Gemini and Grok from one screen on your own computer.</p>
  <p>
    <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-4C8BF5">
    <img alt="Runtime: Node.js 24+" src="https://img.shields.io/badge/Node.js-24%2B-36864A?logo=nodedotjs&amp;logoColor=white">
    <img alt="CLI: Codex, Claude Code, Gemini, Grok" src="https://img.shields.io/badge/CLI-Codex%20%C2%B7%20Claude%20Code%20%C2%B7%20Gemini%20%C2%B7%20Grok-6655CD">
  </p>
  <p><a href="https://github.com/MrJoon/Anthias/releases/latest"><strong>Download for Mac or Windows</strong></a> · <a href="https://mrjoon.github.io/Anthias/?lang=en"><strong>Try the demo</strong></a> · <a href="#get-started">Get started</a></p>
  <p><strong>English</strong> · <a href="README.ko.md">한국어</a></p>
</div>

## Why Anthias

With two or more AI coding tools, you end up moving between terminals and explaining the same task again. Work stops when one tool runs out of quota. And when an AI says it is done, you still have to find out whether that is true.

Anthias connects the tools you are already signed in to.

1. **Ask** — Describe the task in a chat, from your computer or phone.
2. **Assign** — Anthias picks an AI from the type of work, past results and remaining quota.
3. **Work** — The AI edits a copy, not your files. If its quota runs out, another AI continues.
4. **Check** — Checks and tests run, and another AI can review the change.
5. **Apply** — You read the change and apply it. Committing and pushing stay your decision.

There is no Anthias account or hosted service. It uses each tool's own sign-in and subscription and keeps records on your computer. Requests and code go to the AI provider you use.

<a id="시작하기"></a>

## Get started

There are two ways to use Anthias day to day, and they work together.

| | Where | How |
| --- | --- | --- |
| **Desktop app** | The Mac or Windows computer that runs the AI tools | Open the Mac DMG or extract the Windows ZIP and run Anthias.exe. The app includes Node.js and helps you install and sign in to the tools. [Desktop app](docs/guide/desktop-app.md) |
| **Browser over HTTPS** | Your phone or another computer | Turn on remote access on the first computer, open its HTTPS address and sign in with an access key. [Remote access](docs/guide/remote.md) |

**Download:** [latest release](https://github.com/MrJoon/Anthias/releases/latest) — Mac (Apple Silicon or Intel) DMG, Windows x64 ZIP.

[Getting started](docs/guide/start.md) covers both paths up to your first reply.

### A first request

Add a Git repository under **Projects → Add existing folder**, then try:

> Find how to run and test this project, then add a "Quick start" section to README.md. Do not change other files.

Choose **Apply** below the answer, read the change in the window that opens, and choose **Apply** there to write it to your files.

### For developers and automation

Run the server from source, or hand work to it from scripts and other AI coding tools. You need [Node.js 24 or newer](https://nodejs.org/en/download), [Git](https://git-scm.com/downloads) and at least one AI coding tool you are signed in to.

```sh
git clone https://github.com/MrJoon/Anthias.git
cd Anthias
npm ci --omit=dev
npm start
```

In a second terminal, run `node bridge.mjs open` to connect your browser. [Run from source](docs/guide/source.md) · [Use it from a terminal](docs/guide/terminal.md)

## Features

- **Automatic assignment** — Picks an AI from its record and remaining quota, prefers idle ones, and hands work over when quota runs out.
- **Cross-review** — One AI builds, another checks each requirement. Findings are fixed and checked again automatically.
- **Parallel work** — Large tasks are split across AIs, and each part is reviewed by a different AI. Several conversations can run at once.
- **Talk** — Several AIs discuss a topic and summarize where they agree. It ends right away if first opinions match, and runs up to five rounds, plus an extension, if they don't.
- **Quota management** — See each tool's remaining quota and reset time and the tokens each model used, keep a reserve, and schedule work for after a reset.
- **Phone and notifications** — Ask, approve and check from your phone. The address stays the same when the server restarts. Get task completion and quota alerts on your phone through Discord (easiest) or other chat apps such as Slack.
- **Attachments** — Send images, PDFs, Office and HWPX documents to any AI.
- **Terminal** — Other AI coding tools can use the same tasks and history through `node bridge.mjs`.

## The screens

Four tabs switch screens. They are at the top on a computer and at the bottom on a phone. You can click through all of them in the [demo](https://mrjoon.github.io/Anthias/?lang=en), which uses sample data and connects no AI.

<p align="center"><img src="https://mrjoon.github.io/Anthias/shots/chat-en.png" width="820" alt="Chat screen with a finished result card: all tests passed, reviewed by another AI, and an Apply button"></p>

- **Chat** — Each conversation says in plain words where it stands, such as **AI at work**, **2 things left to fix** or **Your turn to check**. Anthias tells questions and tasks apart automatically; turn on **Debate mode** above the message box when you want several AIs to talk a topic over. The first time, three cards lead you to your first request.
- **Result card** — A finished task shows what the AIs did, what was checked and one main button: **Apply**, or **Fix it again** while something is left to fix. **Details** has the review, changed files, timeline and logs.
- **Dashboard** — How much quota each AI has left and when it refills. **Records on this PC** charts the tokens each model used, split into Anthias and direct use.
- **Projects** — Your current project as a large card, and the others one click away.
- **Settings** — Five groups: **Connect an AI**, **How AI works**, **Phone access & alerts**, **Display & language** and **Advanced**.

<p align="center"><img src="https://mrjoon.github.io/Anthias/shots/dashboard-en.png" width="820" alt="Dashboard with the remaining quota of four AIs and charts of the tokens each model used"></p>
<p align="center">
  <img src="https://mrjoon.github.io/Anthias/shots/projects-en.png" width="405" alt="Projects screen with the current project as a large card and another project below it">
  <img src="https://mrjoon.github.io/Anthias/shots/settings-en.png" width="405" alt="Settings screen with five groups, starting with Connect an AI">
</p>
<p align="center"><img src="https://mrjoon.github.io/Anthias/shots/phone-en.png" width="280" alt="The same result card on a phone, with the four tabs at the bottom"></p>

[Tour of the screens](docs/guide/screens.md)

## Before you rely on it

- **Only committed code is included.** Each work copy starts from your latest commit.
- **A copy is not a sandbox.** AI tools run with your account's permissions. Use repositories you trust.
- **Passing checks does not prove the change is right.** Default checks cover syntax and patch format. Project tests are optional.
- **Never expose port 4317.** Remote access uses the authenticated port 4318. See [Security](SECURITY.md).
- Features checked only by mock tests are listed in [Not confirmed yet](docs/verification.en.md).
- **Some text is still in Korean.** This includes terminal messages and the detailed text of checks and reviews.

## FAQ

**Can I use just one AI tool?**<br>
Yes. Only cross-review, Talk and fallback need two or more.

**Does it cost anything?**<br>
Anthias is free. Your AI tools' limits and prices still apply, and cross-review and Talk use more quota.

**A tool I connected does not appear.**<br>
Check that you are signed in to it on the computer running the server, then select **Refresh** under **Settings → Connect an AI → More**. `npm run doctor` also checks your setup.

## Documentation

| Document | Contents |
| --- | --- |
| [Guide](docs/guide.md) | Assignment, review and apply, Talk, quota, projects |
| [Remote access and chat app alerts](docs/guide/remote.md) | Phone access, alerts, passkeys |
| [Run from source](docs/guide/source.md) · [Terminal](docs/guide/terminal.md) | For developers and automation |
| [Feature specs](docs/spec/README.en.md) | The agreed decisions and reasons for each feature |
| [Architecture](docs/ARCHITECTURE.en.md) | Server folder layout, dependency rules and entrypoints |
| [Contributing](CONTRIBUTING.md) · [Add an AI tool](providers/README.md) | Development setup, tests and releases |
| [Changelog](CHANGELOG.md) · [Security](SECURITY.md) | Recent changes and reporting vulnerabilities |

## License

[MIT](LICENSE)
