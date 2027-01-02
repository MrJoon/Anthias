# Remote access and device rights

[Contents](README.en.md) · [한국어](remote-access.md) · How to use it: [Remote access and chat app alerts](../guide/remote.md)

## Purpose

Request and check work from a phone or another computer, with each device limited to its own rights.

## Current behavior

### Ports

- `4317` is for the host computer only and needs a local key. It is never exposed.
- `4318` accepts authenticated devices only. External addresses connect to this port.
- To open Anthias in this computer's default browser for the first time, **Open in browser** in the desktop app menu (enabled only while the server is running) creates a 60-second one-time `localLink` and opens it directly without leaving the link or key on screen, in logs, or in the clipboard. The local sign-in screen (`#localLogin`) explains the one-time check in plain words and points to **Open in browser**, folding `node bridge.mjs open` and the local access key input under **For developers** while leaving the remote sign-in screen (access key, chat app code, passkey) unchanged.

### Installing cloudflared

- Without `cloudflared`, Mac (arm64, x64) and Windows (x64, arm64) show **Install and start**. It asks what to install, from where and to which folder, and sends `install` to `POST /tunnel` only after a yes. Turning remote access on (`start`) never downloads anything.
- The file for this OS and CPU comes from the latest release on Cloudflare's official GitHub. Only HTTPS addresses under that repository's `releases/download/`, and GitHub's file storage after a redirect, are allowed, up to 200 MB.
- The file is extracted or run only after it matches the SHA-256 in the release. Without a SHA-256, nothing is installed. The checked file moves to `~/.anthias/cloudflared` (`.exe` on Windows) in a single rename. After a failure the temporary files are deleted and an existing file stays as it was.
- Remote access turns on when the installation is done. Requests made at the same time share one installation. Turning remote access off, or stopping the server or app, stops the download and leaves the tunnel off.
- If it takes longer than 20 seconds, the server answers `202` and the screen shows the progress from `installing` in `/state`.
- Where automatic installation is not supported, and after a failure, the screen tells how to install it by hand on that system. On Windows, detection also checks `Program Files\cloudflared` and `Program Files (x86)\cloudflared` where `winget` installs it, and hides the console window (`windowsHide`) for both `where` and `cloudflared`. When `refresh` confirms installation, previous missing or install errors are cleared while actual runtime errors are kept.

### External address of a standalone server

This covers a server started by launchd or `node server.js`. In the desktop app, [the app manages the tunnel](desktop-app.en.md).

- `cloudflared` runs as a separate process and keeps running when the server restarts or stops. The address does not answer while the server is down.
- `tunnel.json` in the server's data folder holds only whether access is on, the pid, the external address, the local port and the start time. It never holds keys. `cloudflared` output goes to `tunnel.log` in the same folder.
- The server checks the record after it has opened both ports. It takes the process over only if the pid is alive, its command line is a `cloudflared` started by Anthias, it connects to the same local port, and the external address answers within 8 seconds.
- If any check fails, the server starts a new tunnel and the address changes. A leftover process is stopped only when it is confirmed to be a `cloudflared` started by Anthias. After the computer restarts, access that was on comes back with a new address.
- Remote access turns off when the owner turns it off or `cloudflared` exits by itself. If the server dies while turning it off, the next server finishes the job. If `cloudflared` exits while the server is running, an error is shown and it is not turned on again automatically.
- The command line is read with `ps` on Mac and Linux and with PowerShell on Windows. Where it cannot be read, the tunnel stops with the server as before.

### Device rights

Device keys last 1, 7 or 30 days and can be revoked at any time.

| Device | What it can do |
|---|---|
| Owner | The same as the host computer. Some actions ask for the confirmation password |
| Collaborator | Sends requests in the designated project, which run after approval |
| Guest | Views the designated project |

- The confirmation password has at least 8 characters, and 5 wrong attempts block it for a minute. It is required for actions that are hard to undo or that run code, such as applying, committing, pushing, undoing, deploying, restarting at once, changing routing, editing files and starting a preview.
- An owner device can view a different project from the host. Collaborators and guests see only the project designated for remote access.
- Remote tasks record the device or sign-in that created them as their owner. Names are never compared.
- Remote devices other than the owner's do not receive raw test logs or server paths.

### Host-only actions

Even an owner device cannot issue or revoke device keys, configure webhooks or the tunnel (the `/tunnel` route itself also rejects external requests with `403`), install `cloudflared`, record outside grades (`grade`) or test AI connections.

## Agreed decisions and reasons

| Date | Decision | Reason | Source |
|---|---|---|---|
| 2026-12-17 | Require authentication on the local port too | No reason on record | `ac92ecc` |
| 2026-12-22 | Each device and terminal views its own project | Switching on one does not affect the others | `227d0ff` |
| 2026-12-22 | Ask for the confirmation password when an owner device applies and commits | A final review found it missing | `c6791e5` |
| 2026-12-25 | After reconnecting, show whether a request was received | A new tab or sign-in could not tell whether an earlier request had arrived | `59e3dd1` |
| 2026-12-25 | A restart waits for running work | Restarting used to abort every running task | `2862972` |
| 2026-12-27 | **Remote and owner devices have the same rights** — owner devices do everything the host computer does | No reason on record | `3b0a184`, the request that created these pages |
| 2026-12-31 | Show the sent-request banner only for Not received or Unknown | Sent messages already show in the chat, yet the banner kept covering the screen and needed × every time | User request |
| 2026-12-29 | Keep the external address across server restarts | Phones had to sign in again after every restart | User request |
| 2027-01-02 | Without `cloudflared`, ask and then install it from the official GitHub | People who do not use a terminal can turn on remote access too | User request |

The host-only actions above are exceptions to this principle. There is **no reason on record** for them; the guide says only that they are managed on the host.

## What must not change

- Ask the user before giving owner devices fewer rights than the host in a new feature.
- `4317` is never opened to the outside.
- Work from collaborators does not run without approval, and guests cannot run anything.
- Device names are never used to decide who owns a task.
- `cloudflared` is not downloaded before the user confirms, and is not extracted or run before its SHA-256 matches.
- The tunnel record never holds keys, and a process not confirmed as a `cloudflared` started by Anthias is never taken over or stopped.

## Related code

- [devices.js](../../server/remote/devices.js) — device keys, rights and actions that need the password
- [server/app.js](../../server/app.js), [server/routes/remote.js](../../server/routes/remote.js), [local-auth.js](../../server/remote/local-auth.js) — telling connections apart, local authentication and remote control routes
- [server/notify/slack-access.js](../../server/notify/slack-access.js), [server/notify/phone.js](../../server/notify/phone.js) — webhook sign-in, passkeys and push
- [tunnel.js](../../server/remote/tunnel.js), [desktop/tunnel.mjs](../../desktop/tunnel.mjs) — external address
- [cloudflared.js](../../server/remote/cloudflared.js) — downloading, checking and installing `cloudflared`
- [restart.js](../../server/jobs/restart.js) — scheduled restarts

## Related tests

- [station.test.js](../../test/station.test.js), [server.test.js](../../test/server.test.js), [remote-owner.test.js](../../test/remote-owner.test.js), [local-auth.test.js](../../test/local-auth.test.js), [security-hardening.test.js](../../test/security-hardening.test.js)
- [request-status-server.test.js](../../test/request-status-server.test.js), [reconnect.test.js](../../test/reconnect.test.js), [restart-server.test.js](../../test/restart-server.test.js), [restart-safety.test.js](../../test/restart-safety.test.js)
- [tunnel.test.js](../../test/tunnel.test.js), [tunnel-restart.test.js](../../test/tunnel-restart.test.js), [cloudflared.test.js](../../test/cloudflared.test.js), [mobile.test.js](../../test/mobile.test.js)

## Not yet verified

- **The screen and the server disagree** — The first-run guide says an owner device can test connections with the confirmation password, but according to the code the server refuses its `/providers` requests. This was read in the code, not tried on a device. Which side should change is undecided.
- Whether the address and sign-in survive a server restart with the real `cloudflared` and a real phone, and taking over the tunnel on Windows
- Installing with the **Install and start** button on the real screen, and installing `cloudflared` and turning it on in Windows
- Push and passkeys on a physical iPhone, and restarting and resending from a real phone
