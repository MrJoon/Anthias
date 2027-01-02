# Projects and tools

[Guide contents](../guide.md) · [한국어](projects.ko.md)

Managing projects and conversations, attaching and uploading files, the task board, local tools and design drafts.

## Managing projects and conversations

At the top of **Projects**, **Add existing folder** (primary) and **Create project** stand first. The card marked **In use now** shows the name, path, branch, number of unsaved changes and running tasks. Other projects appear as cards with **Switch to this project**. You can also switch with the project picker behind the magnifier in the conversation list while tasks run. Two folded rows follow: **Work copies for AIs** cleans up temporary work copies; **Advanced** has file upload, project settings, renaming or removing projects, GitHub import, remote access default, remote creation policy and environment check. The file explorer and developer tools are inside **Advanced**, under **Work management and deployment tools**. People who connect with a temporary key or a chat app see the project marked **Use for remote access**. Changing that one expires all current remote access keys.

- **Projects → Add existing folder** takes the absolute path of a repository with at least one commit. **Create project** needs only a name and creates main with an empty commit in the default folder. You can also choose the parent folder.
- **Import from GitHub** (under **Advanced**) uses the local gh sign-in. List up to 100 of your own repositories or enter an owner/repository name you can access. The clone target must not overlap an existing folder.
- **Removing a project** — press **Remove** on its card under **Other projects**. It only leaves the list in Anthias: the folder, the chat history and the originals in Orca and Cursor stay. Adding the same folder again brings the history back. The current project, the one used for remote access and projects with waiting or running tasks cannot be removed.
- **Move the folder to the Trash too** — for a project you created or cloned in Anthias, the same window can also move its folder to the Trash. Check the uncommitted changes, the commits that are on no remote and the folder size, then type the project name exactly. **Delete the chat history too** also deletes the chats and session memory of this project; those do not go to the Trash.
  - The folder is never deleted for good. If it cannot go to the Trash, nothing changes and Anthias tells you. This happens with folders on another disk, and on Windows when the Recycle Bin is off or smaller than the folder.
  - Folders you added yourself, and projects made before this feature, can only be removed from Anthias. A folder that holds another project is not moved either. This works only on the PC screen.
- **Registered projects** (under **Advanced**) lets you rename, favorite or remove projects from the list. **Remove from list** opens the same window as **Remove** on the card.
- **Project settings** (under **Advanced**) sets the preferred AI for automatic routing, instructions, token and USD limits per task, and whether remote requests are allowed. The smaller positive limit of the request and the project applies. A call in progress can exceed it. Keep credentials out of the instructions.
- **Show project name to remote users** lets remote users who can request tasks ask to switch to that project. After a local administrator approves it at the top of the screen, they reconnect with a key for the new project.
- **The magnifier in the conversation list → Manage** searches, pins, renames, archives, restores and deletes conversations. Deleting one also deletes its usage records. To remove its temporary folders too, clean them up under Storage before you delete the conversation.
- **Environment check** (under **Advanced**) looks at the Node version and npm files. Install packages only in projects you trust. Install scripts are skipped, so a separate build may be needed.
- **Temporary work copies · Storage** (under **Work copies for AIs**) cleans up step logs of finished tasks, or the work copies of single tasks without changes. Only unchanged temporary work copies are cleaned up, and a task whose copy is deleted cannot be resumed.
- **Settings → Advanced → Back up AI settings** moves only the shared AI choices, on/off states, preferences and limits. Project paths, instructions, keys, accounts and conversations are not included. To move conversations, see [Move chat history to another computer](#move-chat-history-to-another-computer).

## See chats that are already on this computer

When you register a folder with **Projects → Add existing folder**, you can also see the chats for that folder that are already on the same computer. This works only on the computer itself.

- **Earlier Anthias chats** — If an Anthias started in another folder, for example one run from source, has chats for the same folder, they are brought in automatically and you are told how many. Only finished tasks and local session memory are copied, and the original records are not changed. Registering the same folder again adds only what has finished since. If no project was ever added or changed in that Anthias, it has no project list file and is not found. [Move the chats with a file](#move-chat-history-to-another-computer) then.
- **Claude Code and Codex chats** — If you talked to them about this folder in a terminal or in a tab of Orca or Cursor, Anthias shows how many chats each tool has and asks whether to show them. Registration reads only the first line of each log to check its folder. If there are many logs or the first line lacks a folder, the prompt says the search was partial. After that, all chats you have are brought in, latest first, and new messages keep appearing while Anthias runs. Messages from while it was closed are added at the next start. The [Records on this PC](quota.md) card also counts tokens by model only for tools and folders you link.
- **With Orca** — While Orca has Claude Code or Codex tabs of this project, the conversation list shows only the chats in those tabs. The others are hidden, not deleted. Select **Show N chats closed in Orca** at the end of the list to see them. Opening or closing a tab usually reaches the list on this computer and on owner devices within a minute. Chats in which you sent a request from Anthias are never hidden. Without Orca, or without tabs of this project, all chats are shown.
- **What you see** — The text between you and the AI, the model and the name of the tool. Tool runs and their output, thinking, subagents and attachments are left out. Text that looks like an access key or webhook address and the home folder path are masked, and very long text is cut.
- **Read only** — Tasks in these chats cannot be resumed or applied, and they do not count toward usage. Nothing is written to the files of Claude Code or Codex. A new request in such a chat becomes a new Anthias task, and text from the chat may be passed to the chosen AI as context. Requests in other chats may get [a short summary](memory.md#using-other-chats) of it too, which you can turn off. People with remote access do not see these chats. Devices registered as owner do.
- **Turning it on and off** — Use the switches for each tool under **Projects → Advanced → Registered projects** or **Settings → Advanced → Detailed settings → Chats from other tools**. Turning one off stops it at once and asks whether to remove the chats already brought in. A chat you delete in Anthias does not come back when it gets new messages. A request already imported from a history file appears once and stays when you remove linked chats. Turning the switch back on reads the linked chats from the start.
- If a folder or some logs cannot be read, for example on a managed computer, Anthias says so and skips them.

## Move chat history to another computer

Chats are stored only on the computer that runs Anthias, separately for each folder it was started in. On the same computer they are [brought in when you register the folder](#see-chats-that-are-already-on-this-computer). To read them on another computer, export and import one file per project. This works only on the computer itself, not over remote access.

1. On the old computer, open the project and select **Settings → Advanced → Detailed settings → Export chat history**. It saves `anthias-history-<project name>-<date>.json`.
2. On the new computer, get the project folder ready, register it with **Projects → Add existing folder** and switch to it. The file contains no code, so move that separately, for example with Git.
3. When no task is running, choose the file under **Settings → Advanced → Detailed settings → Import chat history**. It goes into the project you are viewing.

- **What moves** — Requests, answers, review results and step logs of finished tasks, and local session memory. Attachments keep only their names. Running and waiting tasks are left out.
- **What stays behind** — Settings, access keys, devices, chat app settings, work folders and code changes. The home folder is replaced by `~`, and text that looks like an access key or webhook address is masked. The rest of the chat text is included as it is, so keep the file private.
- **Imported chats** — They appear in the chat list as finished chats. You cannot continue their tasks or apply their changes. If a chat with the same name exists, it stays and the import is added as **name (가져옴)**. Tasks that were already imported are skipped, so you can import a newer export later.
- **Size** — Up to 20 MB and 5,000 tasks. A larger export first leaves out step logs, then the oldest tasks, and tells you how many.

## Creating a project remotely

On your own phone, you can create and switch projects directly after [registering an owner key](remote.md#work-from-your-own-phone). The steps below are for ordinary request keys.

1. On the host, **Settings → Advanced → Remote project creation → Edit** sets whether people connected to the current project can create projects. **Projects → Advanced → Remote creation** opens the same setting.
2. **Approve each time on the host** shows the request for up to 10 minutes. **Instant**, the default, creates the folder without approval, and **Blocked** prevents creation. View-only connections cannot create projects.
3. On the phone, open **Projects → Create project** from the menu and enter a name. The folder path can be set only on the host. Existing folders are never overwritten.
4. When the host approves the creation, a request to switch appears. **Instant** also needs a separate approval to switch. Switching expires the earlier access key, so reconnect with a key for the new project.

## Attach files and photos to a message

Click **＋** in the message box, drop files on the conversation, or paste copied files and screenshots. On a phone, **＋** offers the photo library and camera. Pasted text beyond the message limit becomes a file. The notice about it disappears after about three seconds, and sending the message clears any attachment notice.

On the PC running Anthias, pasting a file path (`/Users/...`, `~/...`, `C:\...`) keeps the path in the message and attaches that file. In Finder, **Copy as Pathname** is Option+Command+C. Browsers do not reveal the original path of a dropped file, so a drop attaches only its content.

You can attach 10 files of up to 10 MiB each, with any AI or automatic selection. Attachments go only into that task's work copy and stay out of Git changes. In a Talk, [text and the text extracted from documents can total up to 120,000 characters](talk.md#attaching-material-to-a-talk). Unsent files older than a day are removed the next time you attach something. Files starting with a dot, such as `.env`, are refused. The selected AI service may receive the content, so check sensitive material first. Ordinary request keys cannot attach files.

## Uploading files to a project

Upload material to the project if you will use it in several requests.

New projects are created under `~/Anthias-Projects/<name>` on the host by default. In **Projects → Advanced → Upload files**, choose the files and press **Upload**. The host, owners and chat app sessions that run right away can upload to the current project. If you created a project with an ordinary request key, the button that uploads to that project works from the same connection even before the switch, for the last project you created.

Files are kept in the project's `anthias-uploads/` folder, which is left out of Git changes. Limits are 10 MiB per file, and 100 MiB and 100 files per project. Existing files are never overwritten, and files can be deleted on the host. From the host, an owner device or a session that runs right away, a request such as `@uploads Create an intro page from the attached material` copies every file in that folder into the AI's work folder. Do not upload sensitive material.

## Local tools

- **The read-only file explorer and Git status** are available only on the local screen. Search and read the text files Git tracks in the current project, and put a path straight into the message box. Hidden, sensitive, large and binary files and symbolic links are left out. The Git status tab shows the current branch, the branch list and working tree changes, read-only.
- **Theme and templates** adjust how you work. Switch between light and dark, which is saved in the browser, and load templates for bug fixes, features, code review, tests, performance analysis and documentation.

## Managing work

**Projects → Advanced → Work management and deployment tools → Manage work** appears on the host and on remote owner devices. With an ordinary request key, see [how to register as an owner](remote.md#work-from-your-own-phone).

| Menu | How to use it |
| --- | --- |
| Task board | Add a title and completion conditions. If you pick a prerequisite, the next task cannot run until it is confirmed done. A separate run starts at the current commit, so apply and commit the changes it needs first. |
| Running selected tasks together | Pick two to five tasks that have not run. With a limit of one hour and 100,000 tokens, later tasks build on earlier changes, independent ones are split up, and everything is combined in one work copy. Each request can be up to 2,000 characters. The board also shows progress of the latest AI plan. |
| Roles and shared memory | Saves AI preferences by type of work, the daily number of automatic development calls for AIs without a measured quota, and project decisions. 0 means no limit on calls. Shared memory is used for tasks from owners and the host and may be sent to the selected AI. |
| Schedules | Set the interval, number of runs and tokens per run. The host must be on. Missed runs are submitted only once. Later runs stop when the rights of the registered remote device expire. Cancel requests that are already queued separately. |
| GitHub · Environment | Reads issue and PR text and failed CI steps through the signed-in GitHub CLI. Read the draft before you send it. Preparing a branch and PR from an issue only fills in the form; creating, pushing and deploying are up to you. The tool check looks at project files and versions. |
| Workflow plugins | Registers task templates in JSON and fills in values to make a draft. It does not run arbitrary code. |
| Local models · MCP | Allow the connection on the host first. You can make a separate draft with a model listed by Ollama. MCP reads text resources from a server that offers the /mcp path on a chosen port of 127.0.0.1. Running MCP tools is not supported. |
| Team activity | Shows the latest 200 project activities and the approval history. Entries linked to a request can open it. |

### Trying out the screen

Start the development server of a project you trust in **Projects → Preview**. In **Screen review → Live control**, choose phone, tablet or PC and test clicks and scrolling. To type, press the field first and then send the text. A temporary browser in Chrome on the host refreshes the view about once per second. Content from other origins may be blocked. Before a change is applied to the source, use **Task details → Check workspace screen**. Do not enter sensitive information. After closing the view, stop the preview server too.

[Passkeys and push](remote.md#passkeys-and-device-push) · [Share work across computers](remote.md#share-work-across-computers)

## Choosing a design tool

Open **Settings → How AI works → Design** on the host or an owner device. The default is **Off**. It applies to every project on this computer and does not change chat or development settings.

1. Install [Google Stitch CLI](https://www.npmjs.com/package/@google/stitch) on the host with `npm install -g @google/stitch`. Sign in with the **Google sign-in** button on the host or `stitch login`. Depending on Canvas permissions, a separate API key may be needed. **Check connection** only tries to read the project list.
2. Claude can be used once you sign in on the host with `claude auth login`. **Check connection** sends one short model request. Anthias strips scripts and external resources from the HTML draft Claude makes and renders it as an image on this computer. Nothing is published to claude.ai.
3. Choose a tool and press **Save default**. Check the connection again after a server restart.
4. In **Projects → Advanced → Design draft**, enter the screen size and request. Drafts run in a separate temporary folder and can use quota of the selected service. Stitch creates a new project. Drafts are saved on this computer per project. Nothing changes your code or goes to another tool until you pick a draft and attach it.

Ordinary request keys and chat app sessions do not see design settings. On an owner device, requesting a draft and testing the Claude connection need the confirmation password.
