# Talk

[Guide contents](../guide.md) · [한국어](talk.ko.md) · Design and decisions: [Talk](../spec/talk.en.md), [Multi-LLM Discuss](../spec/discuss.en.md)

Talk is a mode for holding an open discussion between several AIs on a conversation topic rather than on development work, or for having another AI challenge a recent answer. Start one from the conversation screen by choosing **Talk it over** above the message box and sending a message as usual, or with the `/토의` and `/검토` commands, or from a terminal with `ask --mode Talk` or `POST /jobs`. Existing **Multi-LLM Discuss** and **Chat** behavior stays unchanged.

| | Multi-LLM Discuss | Talk |
|---|---|---|
| Purpose | Development discussion backed by code | Open discussion on a conversation topic, or adversarial review of a recent answer |
| Rounds | Opinions, rebuttals, consensus | An open discussion ends with a consensus summary after round 1 if the AIs agree. Further rounds run only as needed. An adversarial review takes one critique and one revised answer. |
| Where it runs | A copy of the project, which the AIs read and search | A temporary folder away from the project, removed when the Talk ends or stops |
| Sent with your request | Session memory, project rules, shared project memory and repository information | Session memory and [attached material](#attaching-material-to-a-talk). An adversarial review also gets the original question and answer |
| Conversation view | Task card | Group chat (per-AI speech bubbles, round dividers, Agrees/Disagrees badges, consensus summary) |
| Routing records | Ratings between participants have a small effect | None |

There are two styles.

- **Open discussion (`opinions`, the default)** — One AI compares the independent first opinions. If the conclusions are essentially the same, it summarizes them immediately. If there is a material disagreement or the answer is unclear, the AIs take turns responding to each other. As in Discuss, up to two AIs join in Lean and up to four in Standard and Thorough.
- **Adversarial review (`critique`)** — One AI points out gaps, counterexamples and missing considerations in a recent answer in this conversation, and the author answers again with those points in mind.

## Turning Talk on and off in a conversation

The **Talk it over** chip above the message box or the **Talk** button in the options (**⋯**) switches Talk on. Choosing another chip or pressing **Talk** again switches it off. While it is on, the text and files you send in this conversation go straight into an open discussion as its topic and material, with no dialog. Switch it off and your next message is a normal chat or task again. The consensus of a finished Talk carries over through [session memory](#rules-and-session-memory).

- **Level** — Pick **Auto** (default), **Light**, **Balanced** or **Deep** in the **Level · Auto** picker. It is at the start of the participants line above the message box, and is hidden while a Talk runs.
- **Message box** — **＋**, the text, **⋯** (options) and **Send** share one line. The model name and the **Talk** button are behind **⋯**. A Talk sets the model and effort from its level, so the model and effort selects behind **⋯** are hidden while it is on. They come back with your picks when you turn it off.
- **What is remembered** — On/off and level are saved in that browser for each project and conversation. Other conversations and other devices are not affected.
- **Participants line** — When you switch Talk on, and again right before sending, Anthias checks who can take part without calling any AI (`POST /talk/preview`). One line above the message box shows the participants, the AIs left out this time and why.
- **When a message is not sent** — If fewer than two AIs can take part, or this could not be checked, nothing is sent and you see why. If the server refuses the Talk, its reason is shown too. Your text and files stay in the box. A request that goes to the queue or waits for approval can be sent with fewer than two, because participants are checked again when it starts.
- **`/토의 <topic>`** — The same as switching Talk on and sending the topic. Talk stays on afterwards. Sending `/토의` without a topic sends nothing and reminds you to add one.
- **`/검토 [focus]`** — An adversarial review starts from a pre-start dialog, not from the toggle. Pick a level and check the answer to review (**Chat answer**, **Talk consensus** or **Task answer**), who writes the **Critique** and the **Revised answer**, and which AIs are left out. Leaving the focus blank uses a default review prompt. Without an answer to review it cannot start, even in the queue.

## Attaching material to a Talk

[Files attached](projects.md#attach-files-and-photos-to-a-message) in the message box go to the Talk. Long pasted text becomes a file, so you can paste content from elsewhere and type only a short topic. Adversarial reviews work the same way.

- **Text** — The content of UTF-8 text files reaches every participating AI in full in every round. The AI checking agreement or writing the summary also receives the full text. The limit is 10 files and **120,000 characters** in total. Anything over the limit is refused with the reason, not cut short.
- **Other files** — Images, PDFs, Word, Excel, PowerPoint, Hangul documents and other non-text attachments are copied into each participant's own temporary folder, and it is told to open only those files with its file tools. Codex also receives PNG and JPEG images as an image option. For Word (docx), PowerPoint (pptx), Excel (xlsx, cell text only), OpenDocument and Hangul (hwpx) files, Anthias extracts the text and sends it to every AI like a text attachment; it counts toward the 120,000-character total. Whether an AI can read a format passed only as a file differs by AI, and one that cannot open a file says so. The copies are deleted when the Talk ends.
- **PDF** — The server extracts the text and includes it in every round, the agreement check and the consensus summary, along with a copy of the PDF. The text counts toward the **120,000-character** attachment limit. Anthias refuses requests over that limit. It reads the first **200 pages** of each PDF and adds a note at the end if more pages remain. All attached PDFs share a **20-second** extraction budget when you send the request and another when the Talk starts. Participants receive only the file for scans without text, encrypted PDFs and PDFs that time out or fail to extract. In a file-only test, Claude, Gemini and Grok could read the PDF and Codex could not. In that case, paste the text so all participants can read it.
- **Not accepted** — Empty files, topics starting with `@uploads` and designs cannot be sent.
- **Instructions inside the material** — The AIs are told not to follow them.
- **What is kept** — Task records, session memory and the screens of other devices show only file names, and the original content is not saved. If an AI repeats a whole line of an attachment word for word, it is replaced with `[첨부 자료]` (attached material). Partial quotes and what an AI says in its own words stay in its statement, and other devices that can see task results see them too. The stored copies are deleted once the Talk starts, so attach the files again for another Talk.
- **Usage** — Every AI call sends all of the material again, so longer material uses more of your quota. The [quota needed to take part](#quota-needed-to-take-part) does not account for the length of attachments.
- **Windows and Linux** — Requests are passed to the AI CLIs as a command argument, so the operating system's length limit applies (about 32,000 characters for the whole command on Windows, 128 KiB per argument on Linux). There, an AI call can fail with material well under 120,000 characters.

## Group-chat conversation view

Talks appear in the conversation timeline as a group chat rather than a task card.

- **Per-AI speech bubbles** — Each bubble shows the AI's name and its actual model and effort in small text.
- **Round dividers** — Lines mark each round (`Round 1 · Independent opinions`, `Round 2`, …).
- **Agrees / Disagrees badges** — From round 2 on, the `[동의]` or `[이견]` tag at the end of a statement is hidden from the body and shown as an **Agrees** or **Disagrees** badge.
- **Dropouts and consensus summary** — An AI that drops out mid-Talk is noted inline with the reason, and the closing **Consensus summary** appears in its own card at the end. While running, statements appear as each turn finishes.

## Multi-round flow, early stop and consensus summary

An open discussion (`opinions`) can finish after the first round.

1. **Round 1 (parallel, independent opinions)** — Participating AIs answer at the same time without seeing each other's statements, so early speakers do not sway the rest.
2. **Consensus check** — Unless you added a message during round 1, the AI responsible for the summary compares the first opinions once. The default chat AI does this if still participating. Otherwise the first remaining AI takes over.
   - **If the conclusions agree**, the AI writes `[합의됨]` on the first line and the summary below it. That response becomes the **Consensus summary**. The Talk ends as **Done** without round 2 or a separate summary call.
   - **If a material disagreement remains or the AI is unsure**, it replies `[논의 필요]` with a short note on what differs. The conversation and task details retain a **Consensus check** step and round 2 begins. Without a note, the conversation shows “The opinions differ, so the Talk goes on.” Round 2 also begins if the `[합의됨]` marker is missing, or if `## 합의` is empty or says `없음` (none). The check does not count as a round or as anyone’s opinion in session memory or notifications.
   - **If you add a message during the check**, Anthias discards the verdict and includes your message in round 2.
   - **If the check hits a usage limit**, the AI running it drops out. The discussion continues with at least two remaining AIs. With fewer, it ends as **Needs review** without a summary. If the check fails for any other reason, nobody drops out and round 2 begins.
3. **Round 2 and later (sequential replies)** — Participants speak one by one after reading every earlier statement (long transcripts are shortened with mid-text excerpts so the prompt stays bounded). Each turn ends with `[동의]` (agrees) or `[이견]` (disagrees), displayed as a badge. Only an objection that could change the conclusion warrants `[이견]`. An AI that accepts the conclusion so far marks `[동의]` even if wording or details differ or it has something to add. Missing or conflicting tags never count as agreement.
4. **Early stop and max rounds by Work depth** — From round 2 on, if every speaker in a round marks `[동의]` (and you [added nothing](#adding-to-a-running-talk-and-stopping-it) in that round), the discussion stops early and moves straight to the summary. Otherwise it runs up to the [Work depth](work-depth.md#work-depth) cap: **Lean 3 rounds**, **Standard 5 rounds**, **Thorough 5 rounds** (**Custom 5 rounds**). This cap is separate from Multi-LLM Discuss's participant limit.
5. **Consensus summary** — Only a Talk that reaches round 2 needs a separate summary call after the debate. In either case, the summary has three sections, `## 합의` (consensus), `## 남은 이견` (remaining disagreements) and `## 각자 최종 입장` (each AI's final position). If the separate summary call fails, the Talk ends as **Needs review** with the statements kept. Anthias does not retry with another AI.

## Extending a Talk

When an open discussion reaches its limit and at least one speaker in the last round did not mark `[동의]`, choose **Extend Talk** in the conversation or task details. The completion alert also mentions the option.

The new task keeps the conversation, final-round participants, level and individual model and effort choices. Anthias masks recognized credentials and home paths in the earlier statements, including yours, before passing them to the AIs. The discussion continues from the next round. A Talk ending in round 5 can continue through rounds 6–8. Unanimous agreement ends the debate early, followed by a summary. An extension lasts at most three rounds, even if you add messages. If Anthias has already removed the attachments, it continues without them and adds a note to the task.

Each result can be extended once. A new result with unresolved disagreement can be extended again. Remote requests follow the same permissions and approval process as starting a Talk.

Run `node bridge.mjs talk-extend <jobId>` or send `{"jobId":"<jobId>"}` to `POST /talk/extend`. An ineligible or already extended task returns 409. Send the same body to `POST /talk/preview` to check participants and quota. An extension skips the agreement check, so the estimate allows four calls per AI for three rounds and a summary.

## Adding to a running Talk and stopping it

While an open discussion runs, the message box of that conversation reads **Add to the Talk**. What you send then joins the discussion as your statement instead of starting a new task. This is the same whether **Talk** is on or off, and `/토의 <text>` also joins the running Talk. If you switch Talk off while it runs, messages go to the normal chat once it ends. `/검토` still opens the pre-start dialog.

- **When it is read** — An AI that is already speaking does not see it. AIs read it **from the next turn on**. A message during round 1 skips the agreement check. A message during the check overrides its verdict. In either case the AIs read your message at the start of round 2. Several messages are all added in the order you sent them.
- **How AIs read it** — Unlike the statements of other AIs, it is passed on as your words following the request, and the AIs are told to follow the later message when it differs from the request or an earlier one. Long messages are shortened in the middle, like the AIs' statements.
- **Extra round** — A round that took in your message does not end early even if everyone marks `[동의]`; one more round follows. If you speak in the last round of the initial Talk, one round is added. This happens once per Talk, so the total number of rounds can reach **4 in Lean, 6 in Standard, 6 in Thorough or 6 in Custom**. A message sent during the added round or the final round of an extension goes to the remaining speakers and the consensus summary without adding another round.
- **Calls** — An added round also adds one call per AI. The number of calls returned by `POST /talk/preview` and the [quota needed to take part](#quota-needed-to-take-part) include no separate allowance for a possible extra round. Quota reserves and budgets still apply to calls in the added round.
- **On screen** — Your message appears exactly as typed in a **You** bubble on the right. It is marked **Added at the next turn** while it waits, and **Not added to the Talk** if the Talk ends before it is read.
- **When you cannot add** — A message can have up to 1,500 characters. A queued Talk, one whose consensus summary has started, one that has ended or been stopped, and an adversarial review take none. If sending fails, your text stays in the box with the reason. Files cannot be added to a running Talk: with files attached, nothing is sent, you see why, and the text and files stay. Remove the files, or send them after the Talk ends.

**Stop the Talk** below the bubbles stops the running AI calls at once and ends the Talk as **Stopped**. It also works for an adversarial review. Finished statements and the messages already added stay on screen and in the task record; the unfinished answer of an AI that was speaking does not. No consensus summary is called and nothing is saved to session memory.

To send a request directly, post `{"action": "steer", "id": "<task ID>", "text": "…"}` to `POST /control`. It returns 202 when accepted, 409 with the reason when the Talk cannot take a message now, and 400 with the reason when the text is empty or longer than 1,500 characters. To stop, send `{"action": "stop", "id": "<task ID>"}`. `bridge.mjs` has no command for either; `status` and the results of `ask` and `wait` show your messages as `사용자` (you).

## Progress alerts by webhook

With [job alerts](remote.md#webhook-alerts-and-sign-in) on, Slack and other webhooks get short updates on a Talk. They need no extra AI calls.

| When | Example |
|---|---|
| Round 1 ends | `Round 1 · 4 independent opinions` |
| Each later round ends | `Round 2 · Agree 1/Disagree 1 · User input included · Changed positions: Gemini(hiking→reading), Grok` |
| Completed | `Talk completed · Remaining disagreements: 1`<br>`Read a book this weekend.` |
| Completed, conclusion settled | `Talk completed · No disagreement on the conclusion · 2 detail differences` |
| Stopped | `Talk stopped · Stopped by the user.` |
| Needs review | `Talk needs review · Fewer than two AIs could participate.` |

A changed position is either a short first-sentence pick that changed (shown in parentheses) or an AI that says it withdraws or revises its earlier view. Remaining disagreements count only the top-level items under `## 남은 이견` in the summary; points raised by only some AIs and nested items are not counted. When the summary says the conclusion itself is settled, the count is shown as detail differences.

- **Round summary** — The first alert counts independent opinions only. If the check confirms agreement, the completion alert follows the round 1 alert. The agreement check has no round alert of its own. **User input included** means that a [message you added](#adding-to-a-running-talk-and-stopping-it) went into that round. A round cut short by a stop sends nothing.
- **Changed positions are a rough guide** — Fixed rules compare the first sentence each AI wrote in this round with the one it wrote in the round before. A change appears only when both state a clear choice, such as “I recommend reading”, so changes can be missed or wrong. Read the conversation for what was actually said.
- **Final summary** — Sends up to two lines from the `## 합의` section and the number of remaining disagreements, or “No consensus recorded” if there is none. An adversarial review has no rounds, so it sends only its status, once, when it ends.
- **What leaves your computer** — Full statements, your request and the text of messages you added are not sent. The two consensus lines and the changed choices are taken from what the AIs wrote, so turn these alerts off if people in the channel should not see them.
- **Turning them off** — **Summary of each Talk round** (`talk-round`) and **Talk completed or stopped (with a short consensus summary)** (`talk-done`) have separate switches in the webhook job alert settings. Both are on by default, also if you already used job alerts. When a Talk ends, this alert replaces the ordinary completion or failure alert.
- **Language and names** — They follow the [notification language](remote.md#webhook-alerts-and-sign-in); the consensus lines are not translated. Names are added to the first line only if you turned on [project and session names](remote.md#project-and-session-names-in-alerts).
- **Failed delivery** — Each round and each ending is sent once. The Talk does not wait for a slow or failing webhook, and a failed alert is not sent again.

## Mid-Talk quota dropouts and Needs review

- **Hitting a limit mid-Talk** — If an AI hits a usage limit or fails the per-call reserve or Talk quota check mid-discussion, Anthias records the reason in `job.excluded` and drops it from later rounds. An AI paused by a limit in another task is also dropped before its next turn. An AI that fails for another error is likewise not called again.
- **Continuing with two or more** — As long as at least two participants remain, the rest finish the discussion and consensus summary. Statements already given by an AI that dropped out remain in the transcript.
- **One participant left → Needs review, no summary** — If only one participant (or none) remains mid-Talk, Anthias skips the consensus summary call and ends the Talk as **Needs review** with the statements so far and a note naming the missing AIs and reasons. The same **Needs review** outcome applies if only one opinion comes back in round 1 because other AIs were missing.

## Adversarial review

It picks the most recent completed result in the same project and conversation (excluding terminal `sync` records) in this priority order:

1. **Chat answer** (`chat`)
2. **Talk consensus** (the completed `합의 정리` closing summary of an open-discussion Talk)
3. **Completed task final answer** (excluding plan, review and re-review steps; for Discuss, preferring the consensus step)

An adversarial review works **even on installs with no default chat AI configured**, as long as a Talk consensus or completed task answer exists in that conversation. Requests from the host computer and owner devices review only results started there, and other remote requests review only results requested remotely. Tasks in other conversations, unfinished, stopped, failed or Needs-review tasks, and Talks without a closing summary (including earlier adversarial reviews) are skipped. The target is fixed when you send the request, so a newer answer arriving while it waits in the queue does not replace it. Without an eligible target, the pre-start dialog blocks submission and a direct request is refused with a 409.

It makes at most two AI calls.

1. **Critique** — The critic is chosen in this order.
   1. An AI other than the one that wrote the answer
   2. If only the author is available, another of its models. If the chosen level already gives a different model from the one that answered, that model is used; otherwise the next step up, or a step down if there is none.
   3. If there is no other model to choose, the same model in the critic's role. This applies to Claude and Grok, which have no model list, and to an AI whose model you set in `talkPicks`.
2. **Revised answer** — The author writes it. If the author is unavailable, another AI that did not write the critique does, and if there is none, the critic does.

When one AI makes both calls, the result is marked **Single-AI review (split roles)**. It means that one AI looked again in two roles, not that different AIs checked each other.

A failed call is not retried with another AI. If the critique fails, the Talk ends as **Stopped**. If the critique arrives but the revised answer fails, it ends as **Needs review** and keeps only the critique.

## Quota needed to take part

Only AIs with enough quota join an open-discussion Talk (`opinions`). Anthias checks this condition in each known five-hour, weekly and plan window, and an AI must meet it in all of them. An exact match is enough.

`quota left ≥ time-scaled reserve + estimated use of this Talk`

- **Quota left** — The balance after subtracting the [estimated use](quota.md#usage-and-quota-reservations) of other running and queued jobs.
- **Time-scaled reserve** — The same value as “reserve now” under [Quota reserves](quota.md#quota-reserves). If the reserve is set to 0 or ignored with `--ignore-reserve`, this part is 0, but the estimated use is still checked.
- **Estimated use of this Talk** — The estimate per call × the expected number of calls × a level factor. The level factor is 1.5 for `deep`, 0.7 for `light` and 1 for the others.
- **Estimated calls per AI** — Based on recently completed open discussions in the same project. With fewer than five records, it uses the maximum of **5 in Lean** or **7 in Standard, Thorough and Custom**. Extensions always use 4 calls. [Calculation and reasons](../spec/talk.en.md#estimated-use)
- **Unknown balance** — If no window is known, an AI with a reserve is left out and an AI whose reserve is 0 takes part.

With a current reserve of 10%, fewer than five completed open discussions and fewer than three usage records for the window, a **Standard** open discussion (up to 7 calls) needs 24% left in the five-hour window (14 pp estimated). At `deep` it needs 31% (21 pp) and at `light` it needs 19.8% (9.8 pp). **Lean** (up to 5 calls) needs 20% (10 pp) at the default level.

The participants line above the message box, the `/검토` pre-start dialog, task details and `bridge.mjs status` show who was left out and why. `status` prints the line in Korean.

> Codex · Left out of the Talk · An estimated 10 pp for this Talk would take it below its quota reserve

With a reserve of 0, the reason reads “Less quota left than the estimated 10 pp for this Talk”.

If fewer than two AIs remain once those short of quota are left out, the open discussion does not start. The request is refused with a 409 that says who was left out and why and suggests an adversarial review. A queued Talk is checked when it starts; with fewer than two AIs, it ends as **Stopped** with the same reason and calls no AI.

An adversarial review (at most 2 calls) skips this condition and follows only the usual quota reserve rules.

## With only one AI

If only one AI can take part, you can only run an adversarial review. A request for an open discussion is refused with a 409 and the reason. The count covers AIs that are signed in, turned on in Settings and allowed by the routing policy. An AI that has used up its limit still counts, because the subscription exists, but it does not take part in that Talk. If that leaves fewer than two AIs, the request is refused for [lack of quota](#quota-needed-to-take-part).

## Models and reasoning effort

`talkLevel` sets the level for every AI in the Talk.

| Value | Model | Reasoning effort |
|---|---|---|
| `auto` (default) | The usual automatic choice, based on [Work depth](work-depth.md#work-depth) and the difficulty of the request | Automatic |
| `light` | Lower model | low |
| `balanced` | Middle model | medium |
| `deep` | Upper model | high |

The model steps are Terra, Sol and Astra for Codex, and Hydrogen, Neon and Neon for Gemini. Gemini's middle and upper steps are the same model, so only the effort differs. Claude has no model steps, so a level sets only its effort and its CLI picks the model. Picking for Claude by hand offers the models found in Claude Code. If the model of a level is [locked because your plan does not cover it](quota.md#models-your-plan-does-not-cover), the AI speaks with the model of another step. Grok's CLI takes neither setting, so both are ignored and it runs with its **CLI default**.

To set each AI separately, add `talkPicks` to `POST /jobs`. A pick comes before `talkLevel`, and anything you leave out follows `talkLevel`. The screen dialog and `ask` in a terminal have no option for it.

When the default chat AI does the consensus check and the consensus summary, it uses the model and effort saved in the [default LLM setting](routing.md#chat-model-and-automatic-routing), also when you chose a **Level**. A Talk started on a phone uses the values saved on the PC too. A `talkPicks` entry for that AI comes first, and a value saved as **Auto** follows the level. The opinions of that AI always follow the level. The conclusion of a **Discuss** task uses the saved values too, unless you picked an effort in the request.

```json
{
  "mode": "Talk",
  "prompt": "How should we name variables?",
  "talkStyle": "opinions",
  "talkLevel": "balanced",
  "talkPicks": {
    "Codex": {"model": "gpt-6.3-astra", "effort": "high"},
    "Claude": {"effort": "low"}
  }
}
```

- `model` must be in that AI's model list. Leaving it out or sending an empty string means no pick. [Models the installed CLI offers](quota.md) count too; `GET /state` lists them in `catalogModels`.
- `effort` is `auto`, `low`, `medium`, `high` or `xhigh`. Leaving it out or sending `auto` means no pick.
- A pick of a [locked model](quota.md#models-your-plan-does-not-cover) is refused with a 409 and the reason.
- An unknown AI name, a value that is not in the list, or any key other than `model` and `effort` is refused with a 400 and the reason. Only a pick for Grok is dropped without being checked.
- `talkStyle`, `talkLevel` and `talkPicks` are also refused with a 400 on a request that is not a Talk.

Each speech bubble in the conversation view, each turn title in task details and `bridge.mjs status` show in small text the model and effort each turn ran with. The model is the one its CLI reported, or the one requested if the CLI does not report it. Older tasks without these values show nothing, except that Grok always shows **CLI default**.

## Start one from a terminal

```bash
# Start an open discussion
node bridge.mjs ask --mode Talk "How should we name variables?"

# Challenge the previous answer (chat, Talk consensus or task) with the upper models
node bridge.mjs ask --mode Talk --talk-style critique --talk-level deep --session "Naming" "Did it miss a counterexample?"

# See the model and effort of each turn
node bridge.mjs status <task ID>
```

`--talk-style` accepts `opinions` (default) and `critique`, and `--talk-level` accepts `auto` (default), `light`, `balanced` and `deep`. Both work only with `--mode Talk`; otherwise the command ends with exit code `2` without sending a request. Without `--session`, the default conversation (`기본`) is used, so name the conversation whose answer you want reviewed. `ask` prints only the last turn (consensus summary or revised answer) in full and the start of earlier ones. Use `--json` or the web screen to read every turn in full.

`status` lists the turns like this, in Korean. `비판` is the critique, `수정 답변` the revised answer and `CLI 기본값` the CLI default:

```text
- Grok · 토의 의견 · 비판 · 완료 (CLI 기본값)
- Codex · 토의 의견 · 수정 답변 · 완료 (gpt-6.3-astra · high)
```

## Rules and session memory

- **Quota reserves** — An AI held back by its [quota reserve](quota.md#quota-reserves) is left out, as in any other task. Open discussions also need [enough quota to take part](#quota-needed-to-take-part).
- **Session memory** — When an open-discussion Talk finishes as **Done** with real content under `## 합의`, Anthias records 1–2 lines from that section (`합의: …`) into session memory and decisions (remaining disagreements and individual positions are never saved as decisions, and secret-like patterns are masked). When `## 합의` is empty or `없음`, or for an adversarial review, only a single non-decision summary line starting with “토의 의견(합의 아님)” or “적대적 검토(합의 아님)” is saved. Talks that end as **Stopped**, **Needs review**, **Budget reached** or **Failed** record nothing.
- **Where it is left out** — Routing records, [reaction reading](reactions.md#reading-reactions-from-conversation) and shared project memory. Webhooks get [Talk progress alerts](#progress-alerts-by-webhook) instead of the ordinary completion alert. Phone push, which carries only the status, remote approval requests and alerts that an AI reached its limit work as for other tasks.
- **What it cannot be combined with** — It takes no uploaded files (`@uploads`) or designs. It does take [attached files](#attaching-material-to-a-talk). You cannot continue from an earlier result or apply anything from it. You can [add to a running open discussion](#adding-to-a-running-talk-and-stopping-it), but not switch its AIs or effort as with a follow-up to a development task.
- **Remote permissions** — The same as for other tasks. Owner devices work like the host computer, collaborators can add to their own Talk once it is approved and running, and guests and view-only keys can only read. See [Talk on remote devices](remote.md#talk-on-remote-devices).
