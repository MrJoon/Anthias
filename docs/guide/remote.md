# Remote access and chat app alerts

[Guide contents](../guide.md) · [한국어](remote.ko.md) · Design and decisions: [Remote access and device rights](../spec/remote-access.en.md), [Notifications](../spec/notifications.en.md)

Use Anthias over HTTPS in a browser on your phone or another computer, and get alerts through a chat app. There is nothing to install on the device you connect from. The computer running Anthias must stay on.

> [!WARNING]
> The default port `4317` is for this computer only and has full rights. Connect only `4318`, which requires a key, to the outside. To open Anthias in a browser on this PC for the first time, choose **Open in browser** from the Anthias app menu (developers can also run `node bridge.mjs open` in a terminal). Once confirmed, you will not be asked again.

## Turn on remote access

Remote access is off by default. The desktop app can [turn it on at every start](desktop-app.md#remote-access-at-every-start). It uses `cloudflared`, Cloudflare's free connection program. If it is missing, Anthias [asks whether to install it](#install-cloudflared).

1. Choose **Turn on remote access** in the desktop app menu. Or open **Settings → Phone access & alerts → Remote access** on the host and press **Start remote access**. If `cloudflared` is missing, the button says **Install and start**. This connects the sign-in-only port (`4318`) to a temporary HTTPS address.
2. Copy the address with **Copy address** in the app menu or from Settings, and open it in the browser of the other device.
3. Sign in with an [owner key for your own device](#work-from-your-own-phone), a [key for someone else](#temporary-access-keys) or a [chat app code](#chat-app-alerts-and-sign-in).

The address stays the same when the server restarts. Restarting the computer, or turning the tunnel off and on, gives you a new address. So does restarting the desktop app. A fixed address requires a Cloudflare account.

A server run without the desktop app works like this:

- Stopping the server leaves `cloudflared` running and remote access on. The address does not answer until the server is back. To close it completely, turn remote access off in Settings before you stop the server. Do the same before moving to the desktop app, which does not manage this tunnel.
- If the restarted server cannot confirm the existing tunnel, or the address does not answer, it gets a new address. If your phone cannot connect, check the current address in Settings.
- If you restart the computer with remote access on, it comes back with a new address when the server starts.
- On a computer where Anthias cannot check running processes, the tunnel stops with the server.

If you run the server from source, you can also connect it from a terminal. If you changed `PORT`, use the next number for remote access.

```sh
cloudflared tunnel --url http://127.0.0.1:4318
```

### Install cloudflared

**Install and start**, or turning it on from the desktop app menu, first shows what will be installed, from where and to which folder. If you agree, Anthias downloads the file for this computer from Cloudflare's official GitHub, checks its checksum, puts it in `~/.anthias` and turns remote access on. If the check fails, nothing is installed. Turning remote access off or quitting Anthias stops the download. Only the computer running Anthias can install it.

If you installed it yourself, press **Check installation**.

| System | How to install it yourself |
|---|---|
| Mac | `brew install cloudflared` |
| Windows | `winget install --id Cloudflare.cloudflared` |
| Linux | [Cloudflare's official instructions](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/). Automatic installation is not supported |

## Work from your own phone

1. On the computer running the server, choose **Settings → Advanced → Advanced · Device access and passkeys → Register device or issue key**.
2. For your own phone, choose **Owner**, a period (1, 7 or 30 days) and a confirmation password of at least eight characters. The key cannot be shown again once you close the window.
3. Open the [HTTPS address](#turn-on-remote-access) and paste the key into the access key field. Existing temporary keys keep their rights.
4. Create or switch projects under **Projects**. The project you pick on the phone applies only to the phone and does not change the screen on the PC. Conversations and memory are shared with the PC.
5. Under **⋯** in the message box **→ Autonomy, overnight work and routing**, set an end time, a budget and the number of rounds. Instructions you add during a run apply from the next round. A call in progress can exceed the budget.
6. Open **Check workspace screen** in task details and start the preview only if you trust the code. The PC needs Chrome, the project's dependencies and an npm dev script. Press the screen to mark what to fix, and stop the preview when you are done. Before a commit, a change can be undone only while the applied files are unchanged.
7. To use another PC, prepare access to it in the same way and register its HTTPS address in Settings. Check the connection and the task request in the tab opened by **Connect for work**. Keep both tabs open. Only the request text is passed on, so sync files yourself.

The [push conditions](work.md#review-checks-and-pushing) are the same when you push from a phone.

An owner key can run AI tools with the rights of the PC in every project. Some edits, applying, pushing and deploying also ask for the confirmation password. The key is not tied to the device's hardware and survives restarts. If it leaks, press **Revoke** in Settings on the PC at once. Stop tasks that have already started separately.

For teammates, issue **Collaborator** (runs after approval) or **Guest** (view only). Both can connect only while the project they were issued for is marked **Use for remote access**. Issuing and revoking device keys, the tunnel and chat app sign-in are managed on the PC.

## Temporary access keys

Open **Settings → Advanced → Remote access keys** on the device running the server and choose the key you need. Press **Copy read-only key** or **Copy request key**, open the HTTPS address on the other device and enter the 32-character key. **Change key** on that device switches its rights. A browser with storage blocked has to enter the key again after a reload.

| Key | What it allows |
| --- | --- |
| Read-only | See the latest 30 requests and the results of finished steps. [Test logs are not sent](#check-results-and-test-logs-on-remote-devices). |
| Request | Submit requests for 1, 8 or 24 hours. On the device running the server, open **Review request** on the message to approve or reject it. |
| Preapproved | Within 1, 8 or 24 hours, run up to the set number of requests (at most 3, 10 or 20) right away. After that, requests are treated as ordinary ones until the key expires. |

A request key includes viewing. Up to five requests can wait for approval, and only one task at a time can run right away. The number of runs includes failed tasks, and one task may run several CLIs. The repository is used at the commit it has when the request runs.

Whoever holds a key has its rights. A preapproved key can run code on the server, so use it only on your own devices. Issuing or revoking a request key stops new requests with the earlier one; existing tasks remain. **Disconnect** in the browser clears the key in that tab and the [list of sent requests](work.md#whether-a-request-was-received) kept in this browser. Temporary keys expire when the server restarts. Revoke registered device keys separately in Settings on the PC. A temporary tunnel gets a new address when it starts again.

## Chat app alerts and sign-in

The easiest way to get phone notifications when a task finishes is **Discord**. Each service issues a chat app address under the name "webhook URL".

1. On the PC, open **Settings → Phone access & alerts → Chat app · sign-in and jobs** (or jump there from **Dashboard → Notifications → Get alerts on your phone**).
2. Before connecting, **Discord · Easiest** is selected by default. To connect Discord, follow these steps (menu names may vary slightly by Discord version; see the [Discord official guide](https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks)):
   1. Create a private Discord server for yourself (the `+` button on the left).
   2. Go to **Server Settings → Integrations → Webhooks** and choose **New Webhook**.
   3. Choose **Copy Webhook URL** and paste it into the address field in Anthias.
   4. Install the Discord app on your phone, sign in with the same account, and allow notifications. If your phone does not buzz, change that server's notification setting to **All Messages**.
3. Slack, Google Chat, Teams, Mattermost, Telegram and [custom HTTPS](#chat-app-addresses) are also supported. Slack takes more steps because you have to create an app and turn on Incoming Webhooks ([Slack official guide](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/)), and Telegram requires building the address yourself with a bot token and chat ID.
4. Press **Test and save** to send a test alert to your phone and save the settings. **Send test** sends only a check message without changing settings or sessions. Anyone with this address can post to the channel, so do not share it, and use a channel only you can see if you also receive sign-in codes. Addresses are kept in a file per project on the server; after deleting one, revoke it at its issuer too.
5. If the channel is shared, choose **Separate job notifications** and enter another address. Sign-in codes and block alerts go only to the sign-in channel. Without a separate channel, both kinds arrive in the same place.
6. Connecting for the first time also turns on **Enable job channel alerts**. While it is on, you can choose each alert: completion, failure or review needed, remote approval requests, low quota (10% or less) and limit reached, server start and shutdown, a summary of each Talk round, and Talk completed or stopped. The two [Talk alerts](talk.md#progress-alerts-in-your-chat-app) are on by default. Quota and server alerts are off by default. For each AI, Claude included, the low-quota and limit-reached alerts (quota used up, or a limit error during a run) are sent once each until recovery or reset. If the server does not shut down normally, the shutdown alert may not be sent. Alert choices are saved right away and do not affect sign-ins.
   - **Include a short result in alerts** (off by default) — You can check it under the address field when connecting for the first time, or toggle the switch right below **Enable job channel alerts** afterward. When on, completion alerts for ordinary tasks add a line or two (up to 140 characters) below the status line showing what was done. Request text, code blocks, absolute paths, home folders, URLs, email addresses and secrets are omitted. Everyone who can see the channel can read it, so turn it on only for a channel just for you. Failed, stopped, approval, Talk, server, quota, sign-in code, block alerts and phone push never include it.
7. If you only want notifications, leave **Remote sign-in settings** folded. Expand it only if you also want to sign in remotely with chat app codes (saving authentication settings ends existing chat app sessions).

Chat app alerts are sent in Korean or English. The language is chosen in this order: the language saved from the web screen, the main language of your recent requests (about 20), then the server computer's system language. Connecting a chat app, or opening the web screen on this computer once one is connected, saves the screen language for the project, and changing the screen language applies right away. If no language is saved, mostly Korean requests get Korean alerts even when the system is in English. Code blocks, file paths and URLs in requests are not counted, and the system language is used when there is too little text to tell. Phone push follows the same order, using the screen language stored for each device when push was turned on as the saved language.

- You can be told about visits to the remote sign-in screen and about successful and failed sign-ins. Alerts of the same kind are sent at most once a minute. Visits can include automatic previews and reloads.
- With codes turned on, press **Get a code in your chat app** on the device you connect from. In the same tab, enter the eight-digit number from the message whose request number matches. Codes can be issued once a minute and 10 times an hour, and expire after five minutes or five failures.
- If one IP enters a valid code wrong five times within 24 hours, code issuance and verification are blocked for that IP for 24 hours. The IP and the block are reported once to the sign-in channel even if ordinary alerts are off. Reissuing a code keeps the count, and a successful sign-in resets it. Devices sharing the same public IP are affected too. A hash of the IP, the failure times and the end of the block are stored on the PC, so the block survives server restarts and project switches. The default Cloudflare tunnel uses CF-Connecting-IP. Any other proxy must overwrite this header with the real client IP.
- Anyone who can read the channel can sign in. Choose one of these rights in Settings.
  - **Read only** shows results.
  - **Run immediately for 24 hours** runs new tasks without approval or a limit on their number for 24 hours after sign-in. Anyone who reads the channel can get this right, so use a channel that only has people you allow to run code. Requests already waiting are not run automatically.
  - **Approve each request** has you approve each request in the local task details. **Run and trust session** lets that one chat app session run right away for the rest of its sign-in time.
  - **Share existing allowance** only draws on the runs left on the current preapproved key and is not renewed by signing in. Without an allowance, requests wait for approval.
- A session lasts up to 24 hours. Saving or deleting the settings, changing the project used for remote access, restarting the server or pressing **Revoke sessions** ends chat app sessions and unused codes. Ordinary and preapproved keys are managed separately.

### Project and session names in alerts

With several projects, a job number alone may not tell you which work an approval request is for. In the chat app job alert settings on the host, turn on **Show project and session names in Slack** to add names to completion, failure or review, approval and Talk alerts. It applies to every chat app type, not only Slack.

| Setting | Example approval alert |
|---|---|
| Off (default) | **🙋 A task from your phone is waiting for approval**<br>Approve or reject this job on the job details screen.<br>`Anthias · #1a2b3c4d` |
| On | **🙋 A task from your phone is waiting for approval**<br>Approve or reject this job on the job details screen.<br>`Anthias · my-shop · Checkout fixes · #1a2b3c4d` |
| On, with the alias `Store` | **🙋 A task from your phone is waiting for approval**<br>Approve or reject this job on the job details screen.<br>`Anthias · Store · Checkout fixes · #1a2b3c4d` |

- **Off by default** — Turning it on sends project and session names to an outside service such as Slack, where everyone in the channel can see them. If a name contains a client name or anything confidential, change it first.
- **Alias (optional)** — Sent instead of the folder name. It can be up to 60 characters and cannot contain an `http://` or `https://` address. If it is empty, only the project folder's name is sent, never the full path. An alias does not change the session name.
- **Session name** — A conversation you have not named appears as `새 대화 · <number>`, even in English alerts. Its sidebar title comes from your request, so that title is not sent. Rename the conversation to make it easy to recognize. The default session appears as `Default` or `기본`, depending on the alert language, and names you choose are not translated.
- **Saved for each project** — Each project keeps its own setting and alias. You edit those of the project marked **Use for remote access**. Disconnecting the chat app turns names off and clears the alias.
- **What stays the same** — Request text, code and file paths are still not sent (a short result summary up to 140 characters is added to completion alerts only when you separately turn on **Include a short result in alerts**). Approval alerts get no added link to the remote approval screen, so approve from **Task details** in Anthias. Quota, server and sign-in alerts and phone push notifications do not include names.

### Chat app addresses

Slack, Discord, Google Chat, Teams, Mattermost, Telegram and custom HTTPS endpoints are supported. Custom endpoints receive a JSON POST with a `text` field. Telegram uses `https://api.telegram.org/bot<TOKEN>/sendMessage?chat_id=<ID>`. Redirects are rejected. Treat these addresses as passwords and keep them out of issues and screenshots.

## Who owns a remote task

Each task requested remotely is saved with an ID that tells requesters apart. Device names can repeat or be missing, so they are not compared. Continuing from an earlier result and [reactions read from conversation](reactions.md#reading-reactions-from-conversation) only connect tasks with the same ID.

| Access | Counts as the same owner |
|---|---|
| Registered device (collaborator) | The same device key, also after a server restart. Another device with the same name is a different owner. |
| Temporary request key | The same key. People who share it are not told apart, and a new key is a new owner. |
| Chat app sign-in | That one sign-in. After signing in again, you cannot continue the tasks you requested before. |

- **When you cannot continue** — The server refuses a request that continues someone else's task. Choose **Start fresh** above the message box, then send it.
- **Remote tasks from before the update** — A task without an owner ID cannot be continued remotely, even by the person who requested it. Its record stays, so continue it on the host computer or an owner device. A follow-up that was already waiting for approval stops after you approve it if the earlier task has no owner ID.
- **Host computer and owner devices** — They can continue anyone's task, as before.

Access keys are never saved with a task, and owner IDs are not sent to remote screens. This does not hide other people's tasks from the remote task list.

## Correct a reaction remotely

A remote device sees a [reaction](reactions.md#check-and-correct-a-reaction) and its correction buttons only when it requested both the task that gave the reaction and the task that received it.

| Access | Reactions it can correct |
|---|---|
| Host computer and owner devices | Every task in the project |
| Collaborator devices, request and pre-approved keys, chat app sign-ins allowed to request tasks | Only between tasks they requested themselves |
| View-only keys, guests, view-only chat app sign-ins | None |

- **Someone else's tasks** — Reactions are not sent to other devices, and the server refuses a correction sent directly.
- **Shared temporary keys** — Reactions belong to the browser that sent the request, so another person using the same key cannot correct them.
- **When remote requests are off** — If the project does not allow remote requests, only the host computer and owner devices can correct reactions.
- **Ratings stay restricted** — **Helpful** and **Needs work** are still available only on the host computer and owner devices, and outside checks only on the host computer.

## Talk on remote devices

A [Talk](talk.md#talk) follows the same device permissions as any other task. They apply equally to open discussions and adversarial reviews, and there is no separate project setting for Talk.

| Access | Start and pre-start preview | Add to a running Talk | Stop | Read what was said |
|---|---|---|---|---|
| Host computer, owner devices | Yes | Any open discussion | Yes | Yes |
| Collaborator devices, request keys, chat app sign-ins that need approval for each request | After approval | Only their own, once approved and running | No | Yes |
| Pre-approved keys with runs left, chat app sign-ins that run right away | Right away | Only their own, while running | No | Yes |
| Guests, view-only keys, view-only chat app sign-ins | No | No | No | Yes |

- **Starting** — Devices that can request tasks see the **Debate mode** switch and can use `/토의`, `/검토` and `ask --mode Talk` in a terminal. If approval is needed, the start button reads **Send approval request**, and who can take part is checked again after the approval. As with other tasks, only devices whose requests run right away can attach files. AIs excluded from remote work stay out of remote Talks too. View-only devices have no switch, and a direct request is refused with a 403.
- **Extend Talk** — Devices that can start a Talk can request an extension under the same approval rules. Read-only devices receive 403.
- **Adding to a Talk** — Collaborators and other requesters can [add only to open discussions](talk.md#adding-to-a-running-talk-and-stopping-it) requested by the [same owner](#who-owns-a-remote-task). With a shared temporary key, it must also be the browser that sent the request. A message is refused with a 409 before approval and with a 403 for someone else's Talk.
- **Stopping** — As with other tasks, only the host computer and owner devices can stop a Talk. Other devices have no **Stop the Talk** button, and a direct request is refused with a 403.
- **Reading** — Any device that can see task results also sees the speech bubbles, **Agrees** / **Disagrees** badges, messages added by users and the consensus summary. This includes Talks started on the host computer and Talks from before the update, as long as they are in the recent task list. Do not hold a Talk on a topic outsiders must not see in a project for which you have handed out view-only or guest keys. Which task an adversarial review looked at (`talkTarget`) is not sent.
- **Projects closed to remote requests** — If the project does not allow remote requests, remote devices other than an owner's cannot start a Talk or add to one either.
- **When quota is short** — If fewer than two AIs have the [quota needed to take part](talk.md#quota-needed-to-take-part), an open discussion that would start right away is refused with a 409 and the reason. A request that needs approval is accepted and checked when it starts. Every device that can see the task sees which AIs were left out and why.
- **Separate memory** — The rules for remote memory are unchanged. A Talk started on a remote device other than an owner's runs in a temporary folder away from the project, receives only the files attached to it and session memory built up from remote requests, and leaves its result only there. Session memory on the host computer is not passed to it, and an adversarial review picks only answers to remotely requested tasks.

## Check results and test logs on remote devices

Test output can contain code, file paths or secrets, so remote screens do not receive the text. Task details show only whether the checks passed, a short reason such as failed tests or a timeout, and the number of files checked. The failure summary passed along when another AI takes over an automatic fix is left out too. Read the full output on the host computer or an owner device.

Answers from completed steps are still sent, so test output that an AI quoted in its answer is visible remotely.

## Context length on remote devices

On remote screens, including owner devices, task details show [the context that was sent](memory.md#automatic-context) as **a number only**, such as **Context sent: 1,840 characters**. The context itself is never saved with the task. The decision (Continued, New topic or Standard) is not sent either, because it can hint at what was asked, and neither are the titles of [other chats that were used](memory.md#using-other-chats). Check them on the host computer.

The session memory screen is separate from this. Owner devices see the same memory as the host computer, and other remote devices see only memory built up from remote requests.

## Rerun without the reserve remotely

The [notice about skipped AIs](quota.md#quota-reserves) — both quota reserves and other exclusion reasons such as expired sign-in, exhausted quota, pauses, permission denials, being turned off or routing policy exclusions — also appears on remote screens. **Rerun ignoring reserve** is shown only when an AI was skipped because of a reserve and the device can request tasks, and the server applies the same permission check as for any new task.

- **Can use it** — Owners, collaborators, request and pre-approved keys, and chat app sessions allowed to request tasks. Requests that normally need approval still wait for it, and pre-approved runs still count toward the limit.
- **Notice only** — View-only keys, guests, view-only chat app sessions, and every device except an owner's while remote requests are turned off for the project. The server also refuses requests sent directly.

It applies to that one task and changes no settings, so permission to change settings is not needed. AIs excluded from remote work stay excluded. With uncommitted changes in the original repository, this button also opens the [confirmation](#uncommitted-changes-on-remote-devices) first.

A sign-in pause notice also disappears from remote screens once the [sign-in is confirmed](quota.md#use-an-ai-again-after-signing-in). For [usage-limit pauses](quota.md#when-an-ai-is-paused-after-a-usage-limit), remote dashboards and task details also show the cause window and end time (or **recheck needed**) and clear automatically once recovery is measured on the host. If a remote dashboard shows [Reset time passed · usage needs rechecking](quota.md#when-a-reset-has-passed-but-usage-was-not-read), recover it on the host. **Test connection** and **Refresh** work only on the host computer.

## When quota runs out, on remote devices

Remote screens show the same [quota notice](quota.md#when-quota-runs-out). Scheduling uses the queue, so the existing queue rules for remote requests apply unchanged.

| Connection | Quota notice | Schedule after reset and cancel |
|---|---|---|
| Host computer, owner device | Shown | Yes |
| Other devices that can request tasks | Shown | No. The **Schedule automatically** setting and `--reserve-on-limit` do not schedule their requests either. |

- **Send to another AI** works on devices that can request tasks. AIs excluded from remote work are not suggested, and a request that needs approval still waits for it.
- The reason a task scheduled on the host computer or an owner device is waiting appears on every device that can see the task.

## Why a task stopped, on remote devices

Remote screens also show the [reason a task stopped](work.md#when-a-task-stops), but the buttons depend on the device.

- **Host computer, owner device** — Every action possible at that moment.
- **Devices that can request tasks** — Only **Retry** and **Try another AI**. A request that needs approval waits for it as usual.
- **View-only devices** — The reason only.

With the completion and failure alerts on, chat app alerts for a stopped task add the reason, such as `Reason: Codex usage limit reached`. It is left out when the status already says everything, as with a reached budget. Free text from task notes, file paths and secrets are not sent. Phone push notifications do not include the reason.

## Uncommitted changes on remote devices

Remote screens can send the same editable tasks as the host computer. When the original repository has uncommitted changes, the confirmation still appears, but it shows only the count. File paths from the host computer are not sent to remote devices. Task details still show **Started with N uncommitted changes in the original repository.**

## Request preview on remote devices

An owner device shows the same [request preview](routing.md#request-preview-and-the-actual-ai) as the host computer. Other remote devices do not receive development tiers, reserve settings or past-result statistics. They show the first AI in the server's current order, which already reflects tiers and reserves but not the type of request, with the note **Estimated · Host policy applies at runtime**. The actual AI differs from the preview more often there.

For the same reason, the dashboard's [learning records and development tier](routing.md#routing-with-few-records) and the [first-run guide](screens.md#first-run-guide) appear only on the host computer and owner devices. On an owner device, the guide tells you to test connections on the host computer. **Not yet trained (N records)** in a task's assignment reason is visible on other remote devices too. With the **Custom** strategy, those devices show **User priority** instead of **Your order: #N**.

The **Expected → Actual** line in task details also appears on view-only devices. Except on owner devices, some evidence stays on the host computer, so the reason can read **Reason not confirmed** where the host shows a specific one. For requests that wait for approval, the expectation dates from when you sent the request, not from the approval.

## Send tasks remotely from a terminal

When `node bridge.mjs ask` connects to a remote address, `--repair` (run npm test and fix failures) and `--recover` (resume after a server restart) do not apply. It shows a warning for each option and sends the request without it. If you need project tests, send the task from the host computer or test the result yourself. [About these options](terminal.md#automatic-checks-and-restart-recovery-from-a-terminal)

If the original repository has uncommitted changes, `ask` still warns on stderr with the count only and sends the request. `--quiet-dirty` turns that warning off. Remote `/state` does not include file paths. [Uncommitted-change warning](terminal.md#uncommitted-changes-in-the-original-repository)

## Server restarts and remote devices

The [scheduled restart](terminal.md#restart-the-server-safely) banner also appears on remote screens, but permissions differ by device.

| Device | Schedule or cancel | Restart right away | New tasks while a restart is scheduled |
|---|---|---|---|
| Host computer | Yes | Yes | Queued, then started after the restart |
| Owner device | Yes | Needs the owner confirmation password | Queued, then started after the restart |
| Other remote sessions (collaborators, guests, temporary keys, chat app sign-in) | No. The server answers 403, and the banner has no cancel button | No | Refused with 503 and the reason. Send them again after the restart |

Restarting right away stops running tasks, so a remote owner device has to confirm it with the password set when the device was registered. Without the right password, the server does not restart. Remote screens have no button for it and `bridge.mjs` cannot send the password, so run `restart --now` on the host computer. From a remote device, use `restart`, which waits for the tasks to finish.

To use `restart` from another computer, set `ANTHIAS_URL` to the HTTPS address and `ANTHIAS_KEY` to an owner key. The address stays the same after the restart, so the command waits until the server is back. If the address does change, the command cannot see the server come back and ends with exit code 3. In that case, check on the host computer. Temporary keys and chat app sign-ins expire on restart, while registered device keys keep working.

If you turned on the server start and shutdown alert, the shutdown message for a scheduled restart reads **Server stopped · Scheduled restart**.

## After a connection is lost

Opening the page again or reconnecting reads the state again, and a [banner](work.md#whether-a-request-was-received) shows whether the requests sent from this device were received. This also works in a new tab or after signing in again. If a request is **Not received**, choose **Send again**; it goes out with the same request ID, so no duplicate task is created.

- **Only your own requests** — A remote device can check requests sent from the same browser or with the same registered device key. For another device's request it always gets **Not received**, whether or not that request exists. The host computer can check every request in the project.
- **Changing keys** — Signing in on the same browser with another key, a chat app code or a passkey keeps the status of earlier requests. The server sets a cookie for up to 30 days to recognize the browser. It cannot be used to sign in and only identifies the browser.
- **When a received request can look like Not received** — If cookies are blocked or have been deleted, and you used a temporary key or chat app sign-in, the server cannot recognize the browser after you sign in again. Check recent tasks before choosing **Send again** in that case. Registered device keys work without the cookie.
- **When the address changes** — Browsers keep storage and cookies per address, so a temporary tunnel with a new address does not show requests sent from the old one. Check recent tasks.

Resubmitting the same request unchanged within ten minutes in the same tab and sign-in also reuses its request ID. After a reload, this requires browser session storage and Web Crypto.

## Passkeys and device push

1. Connect a fixed HTTPS address you manage to the sign-in port and keep the original Host in the proxy. If the address changes, existing passkeys stop working. If you run from source, run `npm ci --omit=dev` once in the Anthias folder on the host first.
2. Sign in on the phone with an owner key and choose **Settings → Advanced → Advanced · Device access and passkeys → Sign-in and alerts on this device → Register a passkey**. After the confirmation password and device verification, you can choose **Use passkey** from the next visit. Passkeys can sync across devices and are not a hardware identifier.
3. A passkey session lasts up to 12 hours. Sign in again after a server restart. Once the owner key expires or is revoked on the PC, its passkeys stop working too.
4. On an iPhone, choose **Turn on push on this device** in the app added to the home screen. It needs notification permission and the confirmation password. Each owner key has one push subscription, the latest one registered, so issue a key per device. The status and task ID of approvals and results go to the push service. Push text follows the screen language saved at registration. If none was saved, it uses the main language of your recent requests (about 20), or the server computer's system language when those contain too little text to tell. Return to the app from the alert to check the content.
5. **Turn off push on this device** stops only the alerts. For a shared device, revoke its key on the PC. Background alerts still need to be verified on a physical iPhone and a live push service.

## Share work across computers

Prepare the project on each PC and register its HTTPS address first. Press **Settings → Advanced → Other computers → Connect for work**, then sign in and approve the connection in the window that opens. In **Share independent tasks**, write a different request on each line and check the assignment preview. The PC with the fewest running and waiting tasks is picked first. You can send as many at once as there are connected PCs. Only requests approved in the receiving tab run. The tabs exchange project names, running and waiting counts, request text and status. Repositories and changed files are not transferred or merged automatically.
