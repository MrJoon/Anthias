# Anthias for Windows and Mac

[한국어](start-ko.md) · [English README](../README.en.md)

Start with a practice document. You need one computer and an account for one supported AI tool. You can try the app without creating a GitHub account or opening your own project.

[Windows](#windows) · [Mac](#mac) · [Troubleshooting](#troubleshooting)

## Windows

1. Install [Node.js 24 or newer](https://nodejs.org/en/download). Select **LTS → Windows Installer (.msi)**. This runs Anthias on your PC.
2. Install [Git for Windows](https://git-scm.com/download/win) with the default options. Git keeps track of file versions.
3. Open **Start**, search for **Command Prompt**, and open a new window. [Connect your AI tool](#connect-an-ai-tool).

## Mac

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

Keep the window open. If your browser does not open, go to [Anthias on this computer](http://127.0.0.1:4317).

## Get your first reply

1. Select **English** in the welcome guide. At least one tool should say **Ready**. After signing in, click **Check again**.
2. Click **Choose a project**. Keep **Anthias-Practice** selected and leave the path blank. If a different project appears, check whether an older server is running before you continue.
3. Click **Preview first task** and read the question. **Run first task** sends your request and project information to the selected AI provider and uses tokens.
4. Click **View reply**. An explanation of the practice README means the app is working.

Try asking “Add a one-line greeting to the README.” Anthias uses a working copy. Review the changes before applying them to your original files.

## Find your way around

The welcome guide supports English and Korean. The main interface uses Korean labels.

| Label | What it does |
|---|---|
| 새 대화 | Start a conversation. Enter sends a request. Shift+Enter adds a line. |
| 대화 / 작업 | Chat with your selected AI or ask an agent to work on files. |
| 상세 보기 | Inspect steps, errors and proposed changes. |
| 최근 대화 | Select a conversation. Use Ctrl+K or Command+K to search. |
| 프로젝트 → 새 프로젝트 만들기 | Create a project by name. On remote devices, the host controls whether creation is blocked, requires approval or runs immediately. Temporary request keys require host approval to switch. Owner keys can switch directly. |
| 프로젝트 → 기존 폴더 등록 | Open an existing Git project with at least one commit. Switching projects ends temporary remote sessions. |
| 대시보드 | See recorded tokens and estimated API costs. Account quota can include other apps. |
| 설정 → 시작 가이드 다시 보기 | Reopen the welcome guide and select English. |

## Troubleshooting

- **Stop** by pressing Ctrl+C in the launcher window. Next time, double-click the same launcher. It may reopen your last project.
- **Command not found** — finish installing the missing tool, close the app and command window, then reopen them. Use Command Prompt on Windows.
- **Launcher does not open** — verify the source of your download. On Windows, open the extracted folder, type `cmd` in the address bar and press Enter. On Mac, type `cd ` in Terminal, drag the extracted folder into the window and press Return. Run `node start.mjs` to see the error.
- **Already running** — use [the existing window](http://127.0.0.1:4317) or stop the previous server first. The practice launcher and the developer command `npm start` keep separate histories because they use different starting folders.

Windows command handling has been tested with simulated paths. A full run on a Windows PC is still pending.

## Work from your own phone

On the host PC open **설정 → 기기와 팀 권한 → 기기 등록 · 접속 키 발급**. Choose **소유자** (owner), set an expiry and a confirmation password of at least eight characters. Paste the one-time displayed key into the access key field on your private HTTPS endpoint for port 4318. Never expose port 4317. The owner can run code on the host across projects. This reusable key survives restarts and works on any device. Revoke it with **회수** on the host. Use **협업자** for requests requiring approval and **게스트** for read-only access to the selected project.

Use **+ → 자율 실행 · 야간 작업 · AI 배정** to set a deadline, budget and round limit. In-flight calls can exceed the budget. Use **작업 폴더 화면 검토** to inspect a trusted npm dev server with Chrome on the host. Stop the preview when finished. **작업 연결** lets another registered HTTPS host accept a task in a second tab. Keep both tabs open. Files are not synchronized.

## Commute preset and model selection

In development mode open **+ → 자율 실행 · 야간 작업 · AI 배정 → 출퇴근 설정 · 1시간**. This selects Auto and queues the job with a deadline one hour from now, including queue time. If both budgets are empty, it sets 50,000 tokens. In-flight calls can exceed the budget. Eligible single development jobs without attachments can resume once after server restart. The preset never triggers publishing.

Balanced routing considers past performance, load and quota resets. Quality mode prioritizes task fit. Economy compares average tokens when every candidate has enough measurements, then API-equivalent cost when comparable, otherwise balanced ranking. Quota mode prioritizes available headroom after reserves. Estimates are not subscription charges.

Under **대시보드 → 작업 효율**, average tokens per completion include only fully measured jobs. **대체 성공** means a fallback succeeded. **검토 필요** asks you to inspect the result, for example when a requested edit produced no Git changes. After a tool denial, Auto favors alternatives for that role in the same project for up to 15 minutes. Check recent jobs before resending an interrupted request from the same tab.

## Project workspace

Run `npm ci --omit=dev` once in the Anthias source folder to enable passkeys, Web Push and MCP. In Windows Explorer, type `cmd` in the folder address bar. On Mac, type `cd ` in Terminal and drag the folder into the window before pressing Return.

- **설정 → 이 기기 로그인과 알림** appears for an owner on HTTPS. Keep a stable hostname and preserve the original Host header. Register a passkey with the owner PIN. Passkey sessions last up to 12 hours and end on restart, expiry or revocation. Passkeys may sync across devices. For iPhone push, open the Home Screen app and enable **기기 푸시 켜기**. Each owner key supports one push subscription. Review approvals in the app.
- **프로젝트 → 작업 보드** records tasks, dependencies and completion checks. Select two to five new tasks to run together in one working copy. Separate runs start at the current Git commit. Commit any prerequisite edits first.
- **역할과 공통 기억** stores routing preferences, project notes and the daily automatic development call cap for providers without reported quota. Zero disables that cap. Notes may be sent to the selected model.
- **반복 예약** schedules a bounded recurring job. Missed runs are coalesced into one. Removing the schedule does not cancel queued jobs.
- **화면 검토 → 실시간 조작** opens a temporary Chrome session for a running trusted npm preview. Click, scroll or send text to a focused field. The view refreshes about once per second. Cross-origin content may be blocked. Stop the preview server after use.
- **GitHub · 실행 환경** reads issues, PRs and failed CI steps using your authenticated GitHub CLI. Review imported text before sending it. Issue preparation fills in branch and PR fields. Creation, push and deployment are separate actions.
- **워크플로 플러그인** accepts JSON prompt templates. **로컬 모델 · MCP** lets the host enable Ollama drafts or text resources from a trusted local Streamable HTTP MCP server at /mcp. It does not run arbitrary plugin code or MCP tools.
- **팀 활동** lists recent requests and decisions. **설정 → 다른 PC → 독립 작업 자동 분담** assigns one independent request per connected tab, starting with the least busy. The receiving PC must accept each task. Repository changes are not merged across PCs.

## Measuring subscription quota savings

Open Dashboard → **구독 한도 실측** to see retained project history. Anthias records CLI balances before and after work by default. A drop from 80% to 79% uses one percentage point (pp). An unchanged display may hide small charges.

In **비교 설정**, choose the default score, Codex first or Gemini first, then select **비교 시작**. This optional experiment changes the first AI for eligible balanced Auto development requests with only Codex and Gemini available and known reset times. Manual selections, guests, chat and complex plans are excluded. Requests within seven days are paired by project, category, length band, effort and repair setting. The first request randomly gets Auto or the baseline, and the next gets the other. No request is duplicated for comparison. Normal fallback still applies.

Five-hour and weekly results are separate. Each strategy’s cost adds both subscriptions’ pp drops with equal weight, including failed attempts, then divides by verified completions. A baseline of 2 pp per completion and Auto at 1.5 pp means a 25% observed reduction. Resets, overlapping runs, missing readings or detectable usage of the idle provider invalidate the pair.

Display requires 20 valid pairs, 10 verified completions and 10 pp consumed per strategy, and at least one differing recommendation. These are minimum reporting thresholds. Difficulty, outside activity, rounding and delayed updates can still affect results. Check individual provider totals and completion rates alongside the estimate. It does not measure money saved.

## Project uploads and login protection

Remote creation defaults to immediate creation under `~/Anthias-Projects/<name>` on the host. Explicit approval and disabled settings are preserved. Temporary request keys still need host approval to switch, but can upload to the latest project they created in the same session before switching.

Use **프로젝트 → 파일 업로드** on the host, as an owner, or with direct webhook access. Files go into the Git-ignored `anthias-uploads/` folder. Existing files are preserved. Limits are 10 MiB per file, 100 MiB and 100 files per project. Start a request with `@uploads` to copy all uploaded files into the selected project's AI workspace. Keep sensitive files out of this folder.

Five wrong entries for active webhook codes from one IP within 24 hours block code issuance and verification for that IP for 24 hours and trigger one alert in the private authentication channel. Successful authentication resets the count. Reissuing a code does not. The block survives restarts and project switches and applies to all clients sharing that IP.

## Choosing a design tool

Open **설정 → 디자인** on the PC or an owner device. Design defaults to off and applies across projects on this PC independently of chat and coding preferences.

- Install [Google Stitch CLI](https://www.npmjs.com/package/@google/stitch) with `npm install -g @google/stitch`. Use **Google 로그인** on the PC or run `stitch login`. Checking the connection reads the project list. Canvas may require an API key.
- Sign in to Claude Code with `claude auth login`. Checking [Claude Design](https://code.claude.com/docs/en/commands) uses a short model request to verify the response and /design command. Artifacts may still be restricted by organization policy or noninteractive mode.

Select a tool, click **기본값 저장**, then use **연결 확인** after each restart. Open **프로젝트 → 디자인 시안** to request a mobile or desktop design. Requests run in temporary directories and can consume quota. Stitch creates a new project. Open the returned link before refreshing the page. No automatic fallback or code changes occur. Owner devices require a PIN for generation and Claude connection tests. Ordinary remote sessions cannot access design settings.

## Mobile access and notifications

In **Settings → Remote access**, start the Cloudflare tunnel and copy its HTTPS address. Open it on your phone and authenticate using a private webhook code, a key or a registered device. Keep the local control port private. A stopped temporary tunnel loses its address. See [channel types](public-release.md#webhooks).

Use the host to choose the authentication channel. **Test** sends a harmless message without changing your settings. **Test and save** verifies both channels and revokes existing webhook sessions. Choose a separate job channel before sharing notifications. Enable completion, failure or review, approval, low quota (10% or less), or server start and shutdown independently. Authentication codes and block alerts always go to the private channel.

After a network interruption, check recent jobs first. If a submission did not receive a response, resubmit it unchanged within ten minutes in the same tab and session. The browser uses a one-time request ID to avoid duplicates. It keeps only a digest, timestamp and ID for that retry. Reload recovery requires browser session storage and Web Crypto.
