# Projects and tools

[Guide contents](../guide-en.md) · [한국어](projects.md)

Files, uploads, the task board and design drafts.

## Project workspace

A few controls in this section are still Korean only. Their meaning is shown in parentheses.

- **이 기기 로그인과 알림** (sign-in and notifications for this device) appears in Settings for an owner on HTTPS. Keep a stable hostname and preserve the original Host header. Register a passkey with the owner PIN. Passkey sessions last up to 12 hours and end on restart, expiry or revocation. Passkeys may sync across devices. For iPhone push, open the Home Screen app and enable **기기 푸시 켜기** (turn on push). Each owner key supports one push subscription. Push text follows the screen language saved when push was turned on. If none was saved, it uses the main language of your recent requests (about 20), or the server computer’s system language when those contain too little text to tell. Review approvals in the app.
- **Projects → Task board** records tasks, dependencies and completion checks. Select two to five new tasks to run together in one working copy. Separate runs start at the current Git commit. Commit any prerequisite edits first.
- **Roles and shared memory** stores routing preferences, project notes and the daily automatic development call cap for providers without reported quota. Zero disables that cap. Notes may be sent to the selected model.
- **Schedules** schedules a bounded recurring job. Missed runs are coalesced into one. Removing the schedule does not cancel queued jobs.
- **Screen review → 실시간 조작** (live control) opens a temporary Chrome session for a running trusted npm preview. Click, scroll or send text to a focused field. The view refreshes about once per second. Cross-origin content may be blocked. Stop the preview server after use.
- **GitHub · Environment** reads issues, PRs and failed CI steps using your authenticated GitHub CLI. Review imported text before sending it. Issue preparation fills in branch and PR fields. Creation, push and deployment are separate actions.
- **Workflow plugins** accepts JSON prompt templates. **Local models · MCP** lets the host enable Ollama drafts or text resources from a trusted local Streamable HTTP MCP server at /mcp. It does not run arbitrary plugin code or MCP tools.
- **Team activity** lists recent requests and decisions. **Settings → Advanced → Other computers → 독립 작업 자동 분담** (share independent tasks) assigns one independent request per connected tab, starting with the least busy. The receiving PC must accept each task. Repository changes are not merged across PCs.

## Attach files and photos to a message

Click **＋** in the message box, drop files on the chat, or paste copied files and screenshots. On a phone, **＋** offers the photo library and camera. Pasted text beyond the message limit becomes a file. The notice about it disappears after about three seconds, and sending the message clears any attachment notice.

On the PC running Anthias, pasting a file path (`/Users/...`, `~/...`, `C:\...`) keeps the path in the message and attaches that file. Browsers do not reveal the original path of a dropped file, so a drop attaches only its content.

You can attach 10 files of up to 10 MiB each, with any AI or automatic selection. Attachments go only into that task's workspace and stay out of Git changes. In a Talk, [text and the text extracted from documents can total up to 120,000 characters](talk.en.md#attaching-material-to-a-talk). Unsent files older than a day are removed the next time you attach something. Files starting with a dot, such as `.env`, are refused. The selected AI service may receive the content, so check sensitive material first. Ordinary request keys cannot attach files.

## Project uploads and login protection

Remote creation defaults to immediate creation under `~/Anthias-Projects/<name>` on the host. Explicit approval and disabled settings are preserved. Temporary request keys still need host approval to switch, but can upload to the latest project they created in the same session before switching.

Use **Projects → Upload files** on the host, as an owner, or with direct webhook access. Files go into the Git-ignored `anthias-uploads/` folder. Existing files are preserved. Limits are 10 MiB per file, 100 MiB and 100 files per project. Start a request with `@uploads` to copy all uploaded files into the selected project's AI workspace. Keep sensitive files out of this folder.

Five wrong entries for active webhook codes from one IP within 24 hours block code issuance and verification for that IP for 24 hours and trigger one alert in the private authentication channel. Successful authentication resets the count. Reissuing a code does not. The block survives restarts and project switches and applies to all clients sharing that IP.

## Choosing a design tool

Open **Settings → Design** on the PC or an owner device. Design defaults to off and applies across projects on this PC independently of chat and coding preferences.

- Install [Google Stitch CLI](https://www.npmjs.com/package/@google/stitch) with `npm install -g @google/stitch`. Use **Google sign-in** on the PC or run `stitch login`. Checking the connection reads the project list. Canvas may require an API key.
- Sign in to Claude Code with `claude auth login`. Checking the connection sends one short model request. Claude returns an HTML design, which Anthias strips of scripts and external resources and renders on this PC. Nothing is published to claude.ai.

Select a tool, click **Save default**, then use **Check connection** after each restart. Open **Projects → Design draft** to request a mobile or desktop design. Requests run in temporary directories and can consume quota. Stitch creates a new project. Designs are stored on this PC per project. Nothing reaches your code or another tool until you attach a design. Owner devices require a PIN for generation and Claude connection tests. Ordinary remote sessions cannot access design settings.
