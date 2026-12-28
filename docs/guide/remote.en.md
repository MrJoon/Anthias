# Remote access and webhooks

[Guide contents](../guide-en.md) · [한국어](../remote.md) · Design and decisions: [Remote access and device rights](../spec/remote-access.en.md), [Notifications](../spec/notifications.en.md)

Use Anthias from your phone or another computer, and get alerts through a webhook.

## Work from your own phone

On the host PC open **Settings → Advanced · Device access and passkeys → Register device or issue key**. Choose **Owner**, set an expiry and a confirmation password of at least eight characters. Paste the one-time displayed key into the access key field on your private HTTPS endpoint for port 4318. Never expose port 4317. The owner can run code on the host across projects. This reusable key survives restarts and works on any device. Revoke it with **Revoke** on the host. Use **Collaborator** for requests requiring approval and **Guest** for read-only access to the selected project.

Use the model label **→ Autonomy, overnight work and routing** to set a deadline, budget and round limit. In-flight calls can exceed the budget. Use **Check workspace screen** to inspect a trusted npm dev server with Chrome on the host. Stop the preview when finished. **작업 연결** (connect for work) lets another registered HTTPS host accept a task in a second tab. Keep both tabs open. Files are not synchronized.

## Mobile access and notifications

In **Settings → Phone access & alerts**, start the Cloudflare tunnel and copy its HTTPS address. Open it on your phone and authenticate using a private webhook code, a key or a registered device. Keep the local control port private. A stopped temporary tunnel loses its address. See [channel types](#webhook-addresses).

Use the host to choose the authentication channel. **Test** sends a harmless message without changing your settings. **Test and save** verifies both channels and revokes existing webhook sessions. Choose a separate job channel before sharing notifications. Enable completion, failure or review, approval, quota alerts, server start and shutdown, Talk round summaries, or Talk completed or stopped independently. The two [Talk alerts](talk.en.md#progress-alerts-by-webhook) are on by default. Authentication codes and block alerts always go to the private channel.

Webhook notifications are sent in Korean or English. The language is chosen in this order: the language saved from the web screen, the main language of your recent requests (about 20), then the server computer’s system language. Saving a webhook, or opening the web screen on this computer once one is registered, saves the screen language for the project. Changing the screen language applies right away. If no language is saved, mostly Korean requests get Korean notifications even when the system is in English. Code blocks, file paths and URLs in requests are not counted, and the system language is used when there is too little text to tell. Phone push notifications follow the same order, using the screen language stored for each device when push was turned on as the saved language.

**Low quota (10% or less) and limit reached** sends separate alerts for low quota and for a zero balance or a limit hit during a task. Claude checks follow the schedule above. Other providers’ balances are checked during scans and around tasks. Each alert goes out once per AI until all measured balances exceed 10% or the reset time passes. Known reset times use the server’s local time.

### Webhook addresses

Slack, Discord, Google Chat, Teams, Mattermost, Telegram and custom HTTPS endpoints are supported. Custom endpoints receive a JSON POST with a `text` field. Telegram uses `https://api.telegram.org/bot<TOKEN>/sendMessage?chat_id=<ID>`. Redirects are rejected. Treat these addresses as passwords and keep them out of issues and screenshots.

### Project and session names in alerts

With several projects, a job number alone may not tell you which work an approval request is for. In the webhook job alert settings on the host, turn on **Show project and session names in Slack** to add names to completion, failure or review, approval and Talk alerts. It applies to every webhook type, not only Slack.

| Setting | Start of an approval alert |
|---|---|
| Off (default) | `Remote approval requested · Job #1a2b3c4d` |
| On | `Remote approval requested · my-shop · Checkout fixes · Job #1a2b3c4d` |
| On, with the alias `Store` | `Remote approval requested · Store · Checkout fixes · Job #1a2b3c4d` |

- **Off by default** — Turning it on sends project and session names to an outside service such as Slack, where everyone in the channel can see them. If a name contains a client name or anything confidential, change it first.
- **Alias (optional)** — Sent instead of the folder name. It can be up to 60 characters and cannot contain an `http://` or `https://` address. If it is empty, only the project folder's name is sent, never the full path. An alias does not change the session name.
- **Session name** — A conversation you have not named appears as `새 대화 · <number>`, even in English alerts. Its sidebar title comes from your request, so that title is not sent. Rename the conversation to make it easy to recognize. The default session appears as `Default` or `기본`, depending on the alert language, and names you choose are not translated.
- **Saved for each project** — Each project keeps its own setting and alias. You edit those of the project marked **Use for remote access**. Removing the webhook turns names off and clears the alias.
- **What stays the same** — Request text, code and file paths are still not sent. Approval alerts get no added link to the remote approval screen, so approve from the job details screen in Anthias. Quota, server and sign-in alerts and phone push notifications do not include names.

## After a connection is lost

Opening the page again or reconnecting reads the state again, and a [banner](work.en.md#whether-a-request-was-received) shows whether the requests sent from this device were received. This also works in a new tab or after signing in again. If a request is **Not received**, choose **Send again**; it goes out with the same request ID, so no duplicate task is created.

- **Only your own requests** — A remote device can check requests sent from the same browser or with the same registered device key. For another device's request it always gets **Not received**, whether or not that request exists. The host computer can check every request in the project.
- **Changing keys** — Signing in on the same browser with another key, a webhook code or a passkey keeps the status of earlier requests. The server sets a cookie for up to 30 days to recognize the browser. It cannot be used to sign in and only identifies the browser.
- **When a received request can look like Not received** — If cookies are blocked or have been deleted, and you used a temporary key or webhook sign-in, the server cannot recognize the browser after you sign in again. Check recent tasks before choosing **Send again** in that case. Registered device keys work without the cookie.
- **When the address changes** — Browsers keep storage and cookies per address, so a temporary tunnel with a new address does not show requests sent from the old one. Check recent tasks.

Resubmitting the same request unchanged within ten minutes in the same tab and sign-in also reuses its request ID. After a reload, this requires browser session storage and Web Crypto.

## Who owns a remote task

Each task requested remotely is saved with an ID that tells requesters apart. Device names can repeat or be missing, so they are not compared. Continuing from an earlier result and [reactions read from conversation](reactions.en.md#reading-reactions-from-conversation) only connect tasks with the same ID.

| Access | Counts as the same owner |
|---|---|
| Registered device (collaborator) | The same device key, also after a server restart. Another device with the same name is a different owner. |
| Temporary request key | The same key. People who share it are not told apart, and a new key is a new owner. |
| Webhook sign-in | That one sign-in. After signing in again, you cannot continue the tasks you requested before. |

- **When you cannot continue** — The server refuses a request that continues someone else's task. Choose **Start fresh** above the message box, then send it.
- **Remote tasks from before the update** — A task without an owner ID cannot be continued remotely, even by the person who requested it. Its record stays, so continue it on the host computer or an owner device. A follow-up that was already waiting for approval stops after you approve it if the earlier task has no owner ID.
- **Host computer and owner devices** — They can continue anyone's task, as before.

Access keys are never saved with a task, and owner IDs are not sent to remote screens. This does not hide other people's tasks from the remote task list.

## Correct a reaction remotely

A remote device sees a [reaction](reactions.en.md#check-and-correct-a-reaction) and its correction buttons only when it requested both the task that gave the reaction and the task that received it.

| Access | Reactions it can correct |
|---|---|
| Host computer and owner devices | Every task in the project |
| Collaborator devices, request and pre-approved keys, webhook sign-ins allowed to request tasks | Only between tasks they requested themselves |
| View-only keys, guests, view-only webhook sign-ins | None |

- **Someone else's tasks** — Reactions are not sent to other devices, and the server refuses a correction sent directly.
- **Shared temporary keys** — Reactions belong to the browser that sent the request, so another person using the same key cannot correct them.
- **When remote requests are off** — If the project does not allow remote requests, only the host computer and owner devices can correct reactions.
- **Ratings stay restricted** — **Helpful** and **Needs work** are still available only on the host computer and owner devices, and outside checks only on the host computer.

## Talk on remote devices

A [Talk](talk.en.md#talk) follows the same device permissions as any other task. They apply equally to open discussions and adversarial reviews, and there is no separate project setting for Talk.

| Access | Start and pre-start preview | Add to a running Talk | Stop | Read what was said |
|---|---|---|---|---|
| Host computer, owner devices | Yes | Any open discussion | Yes | Yes |
| Collaborator devices, request keys, webhook sign-ins that need approval for each request | After approval | Only their own, once approved and running | No | Yes |
| Pre-approved keys with runs left, webhook sign-ins that run right away | Right away | Only their own, while running | No | Yes |
| Guests, view-only keys, view-only webhook sign-ins | No | No | No | Yes |

- **Starting** — Devices that can request tasks see the **Talk** button and can use `/토의`, `/검토` and `ask --mode Talk` in a terminal. If approval is needed, the start button reads **Send approval request**, and who can take part is checked again after the approval. As with other tasks, only devices whose requests run right away can attach files. AIs excluded from remote work stay out of remote Talks too. View-only devices have no button, and a direct request is refused with a 403.
- **Extend Talk** — Devices that can start a Talk can request an extension under the same approval rules. Read-only devices receive 403.
- **Adding to a Talk** — Collaborators and other requesters can [add only to open discussions](talk.en.md#adding-to-a-running-talk-and-stopping-it) requested by the [same owner](#who-owns-a-remote-task). With a shared temporary key, it must also be the browser that sent the request. A message is refused with a 409 before approval and with a 403 for someone else's Talk.
- **Stopping** — As with other tasks, only the host computer and owner devices can stop a Talk. Other devices have no **Stop the Talk** button, and a direct request is refused with a 403.
- **Reading** — Any device that can see task results also sees the speech bubbles, **Agrees** / **Disagrees** badges, messages added by users and the consensus summary. This includes Talks started on the host computer and Talks from before the update, as long as they are in the recent task list. Do not hold a Talk on a topic outsiders must not see in a project for which you have handed out view-only or guest keys. Which task an adversarial review looked at (`talkTarget`) is not sent.
- **Projects closed to remote requests** — If the project does not allow remote requests, remote devices other than an owner's cannot start a Talk or add to one either.
- **When quota is short** — If fewer than two AIs have the [quota needed to take part](talk.en.md#quota-needed-to-take-part), an open discussion that would start right away is refused with a 409 and the reason. A request that needs approval is accepted and checked when it starts. Every device that can see the task sees which AIs were left out and why.
- **Separate memory** — The rules for remote memory are unchanged. A Talk started on a remote device other than an owner's runs in a temporary folder away from the project, receives only the files attached to it and session memory built up from remote requests, and leaves its result only there. Session memory on the host computer is not passed to it, and an adversarial review picks only answers to remotely requested tasks.

## Check results and test logs on remote devices

Test output can contain code, file paths or secrets, so remote screens do not receive the text. Task details show only whether the checks passed, a short reason such as failed tests or a timeout, and the number of files checked. The failure summary passed along when another AI takes over an automatic fix is left out too. Read the full output on the host computer or an owner device.

Answers from completed steps are still sent, so test output that an AI quoted in its answer is visible remotely.

## Context length on remote devices

On remote screens, including owner devices, task details show [the context that was sent](memory.en.md#automatic-context) as **a number only**, such as **Context sent: 1,840 characters**. The context itself is never saved with the task. The decision (Continued, New topic or Standard) is not sent either, because it can hint at what was asked. Check it on the host computer.

The session memory screen is separate from this. Owner devices see the same memory as the host computer, and other remote devices see only memory built up from remote requests.

## Uncommitted changes on remote devices

Remote screens can send the same editable tasks as the host computer. When the original repository has uncommitted changes, the confirmation still appears, but it shows only the count. File paths from the host computer are not sent to remote devices. Task details still show **Started with N uncommitted changes in the original repository.**

## Request preview on remote devices

An owner device shows the same [request preview](routing.en.md#request-preview-and-the-actual-ai) as the host computer. Other remote devices do not receive development tiers, reserve settings or past-result statistics. They show the first AI in the server's current order, which already reflects tiers and reserves but not the type of request, with the note **Estimated · Host policy applies at runtime**. The actual AI differs from the preview more often there.

For the same reason, the dashboard's [learning records and development tier](routing.en.md#routing-with-few-records) and the [first-run guide](screens.en.md#first-run-guide) appear only on the host computer and owner devices. On an owner device, the guide tells you to test connections on the host computer. **Not yet trained (N records)** in a task's assignment reason is visible on other remote devices too. With the **Custom** strategy, those devices show **User priority** instead of **Your order: #N**.

The **Expected → Actual** line in task details also appears on view-only devices. Except on owner devices, some evidence stays on the host computer, so the reason can read **Reason not confirmed** where the host shows a specific one. For requests that wait for approval, the expectation dates from when you sent the request, not from the approval.

## Send tasks remotely from a terminal

When `node bridge.mjs ask` connects to a remote address, `--repair` (run npm test and fix failures) and `--recover` (resume after a server restart) do not apply. It shows a warning for each option and sends the request without it. If you need project tests, send the task from the host computer or test the result yourself. [About these options](terminal.en.md#automatic-checks-and-restart-recovery-from-a-terminal)

If the original repository has uncommitted changes, `ask` still warns on stderr with the count only and sends the request. `--quiet-dirty` turns that warning off. Remote `/state` does not include file paths. [Uncommitted-change warning](terminal.en.md#uncommitted-changes-in-the-original-repository)

## Server restarts and remote devices

The [scheduled restart](terminal.en.md#restart-the-server-safely) banner also appears on remote screens, but permissions differ by device.

| Device | Schedule or cancel | Restart right away | New tasks while a restart is scheduled |
|---|---|---|---|
| Host computer | Yes | Yes | Queued, then started after the restart |
| Owner device | Yes | Needs the owner confirmation password | Queued, then started after the restart |
| Other remote sessions (collaborators, guests, temporary keys, webhook sign-in) | No. The server answers 403, and the banner has no cancel button | No | Refused with 503 and the reason. Send them again after the restart |

Restarting right away stops running tasks, so a remote owner device has to confirm it with the password set when the device was registered. Without the right password, the server does not restart. Remote screens have no button for it and `bridge.mjs` cannot send the password, so run `restart --now` on the host computer. From a remote device, use `restart`, which waits for the tasks to finish.

To use `restart` from another computer, set `ANTHIAS_URL` to the HTTPS address and `ANTHIAS_KEY` to an owner key. A standalone server closes its Settings tunnel and gets a new address, so the command cannot see the server come back and ends with exit code 3. In that case, run it on the host computer. Temporary keys and webhook sign-ins expire on restart, while registered device keys keep working.

If you turned on the server start and shutdown alert, the shutdown message for a scheduled restart reads **Server stopped · Scheduled restart**.

## Rerun without the reserve remotely

The [notice about skipped AIs](quota.en.md#quota-reserves) — both quota reserves and other exclusion reasons such as expired sign-in, exhausted quota, pauses, permission denials, being turned off or routing policy exclusions — also appears on remote screens. **Rerun ignoring reserve** is shown only when an AI was skipped because of a reserve and the device can request tasks, and the server applies the same permission check as for any new task.

- **Can use it** — Owners, collaborators, request and pre-approved keys, and webhook sessions allowed to request tasks. Requests that normally need approval still wait for it, and pre-approved runs still count toward the limit.
- **Notice only** — View-only keys, guests, view-only webhook sessions, and every device except an owner's while remote requests are turned off for the project. The server also refuses requests sent directly.

It applies to that one task and changes no settings, so permission to change settings is not needed. AIs excluded from remote work stay excluded. With uncommitted changes in the original repository, this button also opens the [confirmation](#uncommitted-changes-on-remote-devices) first.

A sign-in pause notice also disappears from remote screens once the [sign-in is confirmed](quota.en.md#use-an-ai-again-after-signing-in). For [usage-limit pauses](quota.en.md#when-an-ai-is-paused-after-a-usage-limit), remote dashboards and task details also show the cause window and end time (or **recheck needed**) and clear automatically once recovery is measured on the host. **Test connection** and **Check again** work only on the host computer.

## When quota runs out, on remote devices

Remote screens show the same [quota notice](quota.en.md#when-quota-runs-out). Scheduling uses the queue, so the existing queue rules for remote requests apply unchanged.

| Connection | Quota notice | Schedule after reset and cancel |
|---|---|---|
| Host computer, owner device | Shown | Yes |
| Other devices that can request tasks | Shown | No. The **Schedule automatically** setting and `--reserve-on-limit` do not schedule their requests either. |

- **Send to another AI** works on devices that can request tasks. AIs excluded from remote work are not suggested, and a request that needs approval still waits for it.
- The reason a task scheduled on the host computer or an owner device is waiting appears on every device that can see the task.

## Why a task stopped, on remote devices

Remote screens also show the [reason a task stopped](work.en.md#when-a-task-stops), but the buttons depend on the device.

- **Host computer, owner device** — Every action possible at that moment.
- **Devices that can request tasks** — Only **Retry** and **Try another AI**. A request that needs approval waits for it as usual.
- **View-only devices** — The reason only.

With the completion and failure alerts on, webhook alerts for a stopped task add the reason, such as `Reason: Codex usage limit reached`. It is left out when the status already says everything, as with a reached budget. Free text from task notes, file paths and secrets are not sent. Phone push notifications do not include the reason.
