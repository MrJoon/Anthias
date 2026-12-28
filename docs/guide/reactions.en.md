# Reactions to results

[Guide contents](../guide-en.md) · [한국어](reactions.md) · Design and decisions: [Automatic routing and spreading work](../spec/routing.en.md)

How Anthias reads your reaction to an earlier result from your next message, and how to correct one it misread.

## Reading reactions from conversation

You do not need to press a rating button. Anthias reads your reaction to the earlier result from your next message.

- **Which task it applies to** — A request or chat message sent in the same project and conversation within six hours of a task finishing can count as a reaction. It is linked only to the most recent completed task with a finished development or fix step. A request that continues from an earlier result is linked to that result regardless of time, but only if that task finished a development or fix step. Records synced from a terminal and declined or cancelled tasks are excluded. A remote request is linked only to remote work with the [same owner](remote.en.md#who-owns-a-remote-task).
- **Who judges it** — The AI handling your next message judges it as satisfied, dissatisfied or unrelated while answering. This takes no extra AI call. A one-line summary of the earlier request, cut to 80 characters, is included in its instructions. The verdict is removed from the answer you see.
- **When there is no verdict** — If the verdict is missing or malformed, Anthias only checks whether your message reports a defect. Satisfaction counts only when the AI judged it. Feature additions, style changes and short unclear requests (such as "continue" or "try again") do not count against the earlier task. An unusual phrase can be missed.
- **When the AI call fails** — No reaction is recorded from a call that returned no answer because of a sign-in, quota or CLI error. Even if your message reports a defect, the earlier task is not marked down.

| Reaction read automatically | Effect on routing |
|---|---|
| Dissatisfied | -0.5, and the earlier task counts as rework |
| Satisfied | At most +0.5, never added on top of other evidence |
| Unrelated | None |

Reactions read automatically are the weakest evidence. A button rating on the last development or fix step, an outside check (`bridge.mjs grade`), undo, apply, commit or passing project tests takes priority. A complaint in your next message does not count against a result you already applied or one that passed its tests, so if that result was wrong, press **Needs work** on that step or record an outside check. Satisfaction does not erase a failed verification or an unmet review item. Each task gets one reaction at most, and if both kinds appear, dissatisfaction wins.

## Check and correct a reaction

A wrong verdict teaches routing the wrong thing. Task details show each verdict and let you correct it.

| Task details of | What you see |
|---|---|
| The task that gave the reaction (your next request) | **Reaction to previous task (request summary): Dissatisfied · AI verdict**, with **Satisfied**, **Dissatisfied** and **Unrelated** buttons |
| The task that received it (the earlier result) | **Later reaction to this result: Satisfied (AI verdict)**. If there are several reactions, only the one routing uses |

To correct a reaction, open the task that gave it and press the right button. Your choice replaces the AI's verdict, and you can change it again with another button. Nothing is shown if there is no verdict or the earlier task's record was deleted.

| Corrected to | Effect on routing |
|---|---|
| Satisfied | As strong as pressing **Helpful** on the last development or fix step |
| Dissatisfied | As strong as pressing **Needs work** on the last development or fix step |
| Unrelated | Not used. Only the reaction read from that request is dropped; reactions from other requests still count |

- **What a correction outranks** — Verdicts from the AI or the defect wording check, passing project tests and unmet review items. If you corrected several requests and they disagree, dissatisfaction wins. Correcting a result that failed verification to satisfied does not erase the failure.
- **What outranks a correction** — Outside checks (`bridge.mjs grade`), undo, apply and commit keep their priority. A rating button you pressed on the last development or fix step also comes first. If a result you already applied was wrong, a correction does not change its score, so press **Needs work** or record an outside check.
- **When you cannot correct** — The server refuses a correction while the task is being matched to the latest source. Try again when that finishes.
- **Remote devices** — They can correct only tasks they requested themselves. [Permissions by device](remote.en.md#correct-a-reaction-remotely)
