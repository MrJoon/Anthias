# Remote access and device rights

[Contents](README.en.md) · [한국어](remote-access.md) · How to use it: [Remote access and webhooks](../guide/remote.md)

## Purpose

Request and check work from a phone or another computer, with each device limited to its own rights.

## Current behavior

### Ports

- `4317` is for the host computer only and needs a local key. It is never exposed.
- `4318` accepts authenticated devices only. External addresses connect to this port.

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

Even an owner device cannot issue or revoke device keys, configure webhooks or the tunnel, record outside grades (`grade`) or test AI connections.

## Agreed decisions and reasons

| Date | Decision | Reason | Source |
|---|---|---|---|
| 2026-12-17 | Require authentication on the local port too | No reason on record | `ac92ecc` |
| 2026-12-22 | Each device and terminal views its own project | Switching on one does not affect the others | `227d0ff` |
| 2026-12-22 | Ask for the confirmation password when an owner device applies and commits | A final review found it missing | `c6791e5` |
| 2026-12-25 | After reconnecting, show whether a request was received | A new tab or sign-in could not tell whether an earlier request had arrived | `59e3dd1` |
| 2026-12-25 | A restart waits for running work | Restarting used to abort every running task | `2862972` |
| 2026-12-27 | **Remote and owner devices have the same rights** — owner devices do everything the host computer does | No reason on record | `3b0a184`, the request that created these pages |

The host-only actions above are exceptions to this principle. There is **no reason on record** for them; the guide says only that they are managed on the host.

## What must not change

- Ask the user before giving owner devices fewer rights than the host in a new feature.
- `4317` is never opened to the outside.
- Work from collaborators does not run without approval, and guests cannot run anything.
- Device names are never used to decide who owns a task.

## Related code

- [devices.js](../../server/remote/devices.js) — device keys, rights and actions that need the password
- [server/app.js](../../server/app.js), [server/routes/remote.js](../../server/routes/remote.js), [local-auth.js](../../server/remote/local-auth.js) — telling connections apart, local authentication and remote control routes
- [server/notify/slack-access.js](../../server/notify/slack-access.js), [server/notify/phone.js](../../server/notify/phone.js) — webhook sign-in, passkeys and push
- [tunnel.js](../../server/remote/tunnel.js), [desktop/tunnel.mjs](../../desktop/tunnel.mjs) — external address
- [restart.js](../../server/jobs/restart.js) — scheduled restarts

## Related tests

- [station.test.js](../../test/station.test.js), [server.test.js](../../test/server.test.js), [remote-owner.test.js](../../test/remote-owner.test.js), [local-auth.test.js](../../test/local-auth.test.js), [security-hardening.test.js](../../test/security-hardening.test.js)
- [request-status-server.test.js](../../test/request-status-server.test.js), [reconnect.test.js](../../test/reconnect.test.js), [restart-server.test.js](../../test/restart-server.test.js), [restart-safety.test.js](../../test/restart-safety.test.js)
- [tunnel.test.js](../../test/tunnel.test.js), [mobile.test.js](../../test/mobile.test.js)

## Not yet verified

- **The screen and the server disagree** — The first-run guide says an owner device can test connections with the confirmation password, but according to the code the server refuses its `/providers` requests. This was read in the code, not tried on a device. Which side should change is undecided.
- Push and passkeys on a physical iPhone, and restarting and resending from a real phone
