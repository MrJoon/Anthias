# Talk

[Contents](README.en.md) · [한국어](talk.md) · How to use it: [Talk](../guide/talk.md)

## Purpose

Several AIs discuss a topic other than development and write up what they agree on. An adversarial review has another AI challenge the previous answer. Discussions grounded in code belong to [Discuss](discuss.en.md).

## Current behavior

### Round 1 and the agreement check

- In round 1, the AIs (up to 4) answer at the same time without seeing each other's opinions.
- The organizer is the default chat AI, or the first participant if that AI is not taking part. If the conclusions match, it writes the consensus and the Talk ends.
- When the default chat AI does the check and the summary, it uses its saved model and effort, or the values of the Talk if `talkPicks` names that AI. A Talk started on a screen, including a phone, is summed up by the PC's default LLM. If the request contains `defaultLlm`, that AI and the values sent with it are used. Opinions always use the values of the Talk.
- Agreement needs both the `[합의됨]` marker and a `## 합의` section with content. Otherwise an **agreement check** step is recorded and round 2 starts.

### Rounds and endings

- From round 2 the AIs speak in turn and end with `[동의]` (agree) or `[이견]` (disagree). The Talk ends early when all agree.
- The [work depth](work-depth.en.md) sets the most rounds: 3 in Lean, 5 in Standard, Thorough and Custom.
- With fewer than 2 participants left, or if the summary fails, the Talk ends as **Needs review**.

### Extensions

If the last round ends without full agreement, each result can be extended once by up to 3 rounds. The same participants read the earlier statements and continue, without another agreement check.

### Stepping in

- A message the user adds (up to 1,500 characters) reaches the AIs from the next turn. During round 1 or the agreement check, it forces round 2.
- A round that took in a message never ends the Talk early. A message in the last round adds one round, once.

### Attachments and files

- Up to 10 files. Plain text and text extracted from PDF, Office and hwpx files is sent up to 120,000 characters in total. PDFs are limited to 200 pages and 20 seconds.
- The originals are copied to a separate temporary folder for each AI. Codex also receives images as arguments.
- A request too long for a command argument (128 KiB on Linux, about 32,000 characters on Windows) is passed as a file.

### Estimated use

`quota left ≥ effective floor + estimate per call × expected calls × level factor`

- Every known window must meet this, and an exact match is enough. The [floor and the estimate per call](quota-reserve.en.md#effective-floor) are the same as for other tasks.
- Expected calls come from up to 20 recently completed open discussions in the same project. For each one, statements, agreement checks and summaries are added up per AI, the highest count is taken, and the average is rounded up. A check that also wrote the summary counts once. For example, 2, 2, 2, 3 and 4 average 2.6, which gives 3.
- The range is 2 to `most rounds + 2`. With fewer than 5 discussions, the maximum applies (5 in Lean, 7 otherwise). Extensions are left out of the sample and always count as 4 calls.
- The level factor is 1.5 for `deep`, 0.7 for `light` and 1 otherwise.
- Adversarial reviews (at most 2 calls) are exempt.

### Memory and learning

Only 1 or 2 lines from the `## 합의` section of a completed open discussion go into the session memory. Talks are left out of routing records, reactions and the project's shared memory.

## Agreed decisions and reasons

| Date | Decision | Reason | Source |
|---|---|---|---|
| 2026-12-26 | Only AIs with enough quota join an open discussion | No reason on record | `6d40313` |
| 2026-12-27 | Run several rounds and show them as a group chat | No reason on record | `b04863b` |
| 2026-12-27 | Do not assign sides for and against | AIs should give free opinions and be able to change their minds | `3b0a184` |
| 2026-12-27 | Remote rights are the same as for any other request | No reason on record | `3b0a184` |
| 2026-12-27 | Anthias extracts the text of Office files | Only Gemini could open a `.docx` in a real Talk | `9aa5401` |
| 2026-12-27 | Extract the text of PDFs too | Codex could not open PDFs | `b9af61e` |
| 2026-12-28 | Raise the most rounds to 3, 5 and 5 and allow extensions | A discussion can go on when opinions still differ | `68c0bf6` |
| 2026-12-28 | Take expected calls from real records | Talks that end early should not be charged for every round | `68c0bf6` |

## What must not change

- Round 1 opinions are written without seeing the others.
- An empty consensus is not treated as agreement.
- A Talk does not end before a message from the user has been taken in.
- No participant is made to argue for or against.
- A Talk runs in a temporary folder separate from the project, which is deleted afterwards.
- Talk results are not development skill records.

## Related code

- [talk.js](../../server/talk/talk.js) — rounds, agreement, extensions, added messages and expected calls
- [council-call.js](../../server/talk/council-call.js) — calls shared with Discuss
- [server/files/attachments.js](../../server/files/attachments.js), [server/files/office-text.js](../../server/files/office-text.js), [server/files/pdf-text.js](../../server/files/pdf-text.js), [server/files/pdf-text-worker.js](../../server/files/pdf-text-worker.js) — attachments
- [server/notify/talk-notify.js](../../server/notify/talk-notify.js) — progress alerts

## Related tests

- [talk.test.js](../../test/talk.test.js), [talk-server.test.js](../../test/talk-server.test.js), [talk-ui.test.js](../../test/talk-ui.test.js), [talk-chat-ui.test.js](../../test/talk-chat-ui.test.js), [talk-bridge.test.js](../../test/talk-bridge.test.js)
- [talk-quota.test.js](../../test/talk-quota.test.js), [talk-quota-server.test.js](../../test/talk-quota-server.test.js)
- [talk-steer.test.js](../../test/talk-steer.test.js), [talk-steer-server.test.js](../../test/talk-steer-server.test.js), [talk-steer-ui.test.js](../../test/talk-steer-ui.test.js)
- [talk-attachment-flow.test.js](../../test/talk-attachment-flow.test.js), [office-text.test.js](../../test/office-text.test.js), [pdf-text.test.js](../../test/pdf-text.test.js), [talk-critique-memory.test.js](../../test/talk-critique-memory.test.js)
- [picked-options.test.js](../../test/picked-options.test.js) — model and effort of the summary

## Not yet verified

- Whether real AIs tell a different conclusion from different wording when checking for agreement
- Whether real AIs build on earlier statements in an extension, and how accurate the expected calls are
- Whether requests passed as files are read on real Linux and Windows machines
- The screens and buttons in real browsers and on remote devices

Image attachments were confirmed with four real AIs on 2026-12-27.
