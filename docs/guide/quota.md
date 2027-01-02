# Usage and quota

[Guide contents](../guide.md) · [한국어](quota.ko.md) · Design and decisions: [Quota and the reserve floor](../spec/quota-reserve.en.md)

How to read remaining quota, how reserves work, why an AI was skipped and what to do when quota runs out.

## Models and usage

**Dashboard** shows the five-hour and weekly balances each tool reports and their reset times, in the browser's local time. If a tool gives no time, it is left out, and a time that has passed shows as waiting for an update until the next reading. Tools with a reserve show your setting and the [reserve in effect now](#quota-reserves), such as `Reserve 30% · now 2%`.

On the task screen, set the effort to automatic or to low, medium, high or xhigh. Tiers 0, 1 and 2 in the [Work depth](work-depth.md#work-depth) table are Terra, Sol and Astra for Codex, and Hydrogen, Neon and Neon for Gemini. Failure history and retries can raise the automatic model up to tier 2 and the automatic effort up to xhigh. If you choose Codex, Gemini or Claude yourself, you can set the model and effort separately. The model lists show the built-in models first and then what the installed CLI offers, so a new model appears once you update the CLI. Claude has no built-in models, only the ones found in Claude Code. Claude Code has no command that lists models, so Anthias uses the names in its help text and the models in this computer's recent Claude Code logs. Until they are found, the list shows only **CLI default**. A saved model stays selected and can still be requested when the CLI stops listing it. If the CLI no longer accepts it, the result shows why. A model your plan does not cover [shows as locked 🔒](#models-your-plan-does-not-cover). Automatic picks, and Claude work with no model chosen, use the CLI's default model. When it edits, Claude can run commands such as tests inside the macOS sandbox (writes only inside the work copy, local ports allowed, external network blocked). On macOS and Linux, a `node_modules` folder the repository ignores is cloned copy-on-write into each work copy, so tests that need packages run without touching the original. Grok uses its CLI's defaults for both, so choosing Grok in the request options or as the default LLM turns the two selects off and shows **Grok runs with its CLI defaults**. While Talk is on, the [Talk level](talk.md#models-and-reasoning-effort) takes their place and they are hidden. A model you picked also stays when the same AI goes on fixing after a follow-up instruction or an automatic repair. Model names and effort are the requested settings; a CLI may not report whether it applied them.

- The comparison shown before a run is an example of one call with 10,000 input and 1,000 output tokens. If there are records with the same model, role and effort, the average of up to five recent ones appears too.
- Usage after a run is what the CLI reports. Cache reads and writes are part of the input and reasoning tokens part of the output, so nothing is counted twice. Data that was not collected in the past is not restored.
- API-equivalent cost uses the standard text prices of [OpenAI](https://developers.openai.com/api/docs/pricing) and [Google](https://ai.google.dev/gemini-api/docs/pricing) checked on 2026-12-13. For Claude, it uses the USD amount from the CLI. Extra tool costs, subscriptions, discounts and taxes are not included. The price table is in public/planner.js. Anthias makes no estimate of its own above 200,000 input tokens in total or when the price is unknown.

### Models your plan does not cover

The model list of a CLI does not say which models your plan covers. When a CLI refuses a run that named its model because of your plan or missing credits, Anthias locks that model for 24 hours. The refused task still shows the CLI's own words as its result.

- Every model list shows it as `🔒 model · Not on your plan`, and it cannot be chosen. Hover over it to see the reason. Phones show it as locked too.
- Automatic routing skips a locked model. If the model saved for the default LLM or named by a queued task is locked, the task runs with the CLI's default model, and its steps in task details say so, for example **fable is not on your plan, so the CLI's default model ran instead**.
- A new request that names a locked model is refused with the reason.
- The lock ends by itself after 24 hours, and not earlier when you change your plan. Usage limits and network errors never lock a model.

## Reading the dashboard

**Dashboard** starts with one remaining-quota card per AI.

- **Claude, Codex and Gemini** — Show **5-hour** and **Weekly**, each with remaining %, a colored bar (Codex blue, Claude orange, Gemini purple, Grok charcoal; red at 20% or less for any AI) and refill times (`Refills at HH:MM`, or `Refills Mon D, HH:MM` on another day).
- **When a plan changes** — Limits are read again at every check (startup, every five minutes and around tasks), so the card follows a plan change. For Codex the window length decides the row: a single 30-day window, as on a free plan, shows as one **Plan limit** row, and five-hour and weekly windows show as those two rows.
- **Grok** — Shows one row (**Plan limit**) and notes **No 5-hour limit**.
- **Status chip** — Shows **Room to spare** when available, **Resting** when exhausted or held by its reserve, **Paused** when paused, or **Idle** when nothing has been measured.

Below the quota cards, the **Records on this PC** usage card (host computer and owner devices only; hidden when unavailable) reads this PC's CLI logs to draw **By model** horizontal stacked bars (grouped by AI; whole bar = Records on this PC, blue = Anthias, gray = Direct use, right label = total and Anthias share) and **By AI trend** (four small-multiple charts with independent axes per AI) over **7 days** or **4 weeks**. **Table view** and hover/focus tooltips show exact token numbers and cache reads separately. Cells where counts disagree are never clamped and show **Count mismatch**, alongside notes for unmeasured Anthias steps and missing or unreadable log sources. Only this PC's CLI logs are counted (input + output tokens, cache shown apart), excluding web, phone apps and other PCs, separately from subscription limits. [How it is counted](../spec/usage.en.md)

The rest is folded below, one line each: **Work and review** (when a task is running, waiting or left to check), **This week**, **Notifications**, **Cost and success rate by AI** (counting requests kept in Anthias by first request date; API-equivalent cost is not your subscription bill; choosing a project changes only statistics scope), **24-hour quota trend**, **Quota comparison experiment** and **Run record and logs**. **More** in a quota card shows when it was last measured, the estimated run-out and the reserve. A paused tool shows the reason and retry time. For a usage-limit pause with a known window, it shows the window and end time, such as `Weekly limit · until Dec 27, 07:01`, or `5-hour limit · recheck needed` while waiting for a recovery reading after the reset. Cards distinguish **Quota check unsupported**, for tools with no way to read quota, from **Quota check failed**, when this reading failed. The line `Learning: N records · Dev tier: …` is explained under [Routing with few records](routing.md#routing-with-few-records).

Claude's five-hour and weekly balances and reset times are read with Claude Code's valid sign-in token. Anthias does not refresh or store the token. It reads them when a Claude task finishes and after a known reset, and otherwise every 30 minutes. Failed checks are retried at growing intervals. [When Anthias checks](../spec/quota-reserve.en.md#reading-claudes-quota)

The dashboard shows the last successful reading and its time. Dark mode uses lighter tones of the same bar colors. Claude's estimated quota use (≈) appears only when a fresh reading succeeds right after the task.

Turn on **Low quota (10% or less) and limit reached** in the [chat app settings](remote.md#chat-app-alerts-and-sign-in) to get separate alerts for a balance of 10% or less and for a limit that is used up or hit during a task. Each alert goes out once per AI until every measured balance exceeds 10% or the reset time passes. Known reset times are shown in the server's local time.

Chat app alerts are sent in Korean or English. [How the language is chosen](remote.md#chat-app-alerts-and-sign-in)

To add project and session names to chat app job alerts, turn on **Show project and session names in Slack**. It is off by default because the names go to an outside service. See [Project and session names in alerts](remote.md#project-and-session-names-in-alerts).

### When a reset has passed but usage was not read

**Reset time passed · usage needs rechecking** on a quota card means the last reading was 0% and the reset time of that limit has passed, but Anthias has not been able to read the usage again. The old 0% is no longer relied on and counts as unknown. The same rule applies to the five-hour, weekly and plan limits of Codex, Claude, Gemini and Grok.

| Situation | Status |
|---|---|
| Read as 0%, before the reset | **Exhausted**. A connection test cannot lift it. |
| Every limit that was at 0% has passed its reset, with no new reading | **Check required**. A connection test can bring the AI back. |
| A new reading after the reset is also 0% | **Exhausted** again |
| A new reading after the reset is above 0% | Available. The message disappears too. |

If several limits are at 0%, the AI stays **Exhausted** until the last of their resets. A 0% with an unknown reset time also stays until a new reading. A reading is dated by when its check was sent, so a check sent before the reset does not count as new even if its answer arrives after it.

A successful new reading clears this by itself. To recover without waiting:

1. On the computer running the server, open **Settings → Connect an AI**. If the AI still says **Exhausted**, click **Refresh** under **More**. Otherwise the automatic status check, which runs every five minutes, updates it.
2. Click **Connect** for the AI marked **Check required**, then **Test connection**. It sends one short request, which may use quota. Codex does not support the connection test and it fails even if the button is shown, so click **Refresh** to read its usage again. Neither button is available while a task is running.
3. If the test passes, the AI is available again. If it fails, the AI stays at **Check required**. Check the CLI sign-in and your plan, then test again.

The connection test only confirms that the AI responds. It does not read the remaining quota, so the message stays after a passed test until a new reading succeeds. Until then, an AI with a [quota reserve](#quota-reserves) can be left out of automatic routing for an unknown balance if none of its other limits can be read. You can still use it by choosing it directly.

## Quota reserves

Under **Settings → How AI works**, **Keep quota in reserve** turns reserves on or off, and per-AI percentages can be adjusted under **Settings → Advanced → Routing & review details**. **Quota reserve** is the percentage automatic routing keeps back for an AI. Quota left at a reset is lost, so the reserve actually applied shrinks as the reset approaches.

`reserve now = quota reserve × clamp(time until reset / window length, 0, 1)`

| Limit | Window length | With a 30% reserve |
|---|---|---|
| Five-hour | 5 hours | 6% with 1 hour left |
| Weekly | 7 days | About 2% with 12 hours left, about 26% with 6 days left |
| Grok plan | 7 days (treated as weekly) | Same as weekly |

For example, with 24% of the weekly quota left and an estimated 1 percentage point for this call, the projected balance is 23%. That clears the weekly reserve 12 hours before the reset but falls short 6 days before it.

- **Each limit separately** — Anthias subtracts the [estimated use](#usage-and-quota-reservations) of other running and queued jobs, then deducts the estimate for the upcoming call once, just before the call. The projected balance must exceed the current reserve in every known window. Anthias skips the AI if any projected balance is at or below its reserve or if no balance is known.
- **Estimate for this call** — Based on what the same AI used per call in the past. With fewer than three records, it uses 2 percentage points for the five-hour window and 1 for weekly and plan windows. If actual use exceeds the estimate, the balance can fall below the reserve during the task. [How it is calculated](../spec/quota-reserve.en.md#estimate-for-the-next-call)
- **Unknown reset time** — If the reset time is missing or already past, the full setting applies.
- **Fallback** — **Fallback reserve on failure** is calculated the same way.
- **Per-task minimum** — The **Minimum quota (%)** you set for an autonomous task applies exactly as entered, whatever time is left. If the AI also has a reserve, both conditions must be met.
- **Display** — `Reserve 30% · now 2%` on the dashboard and `Codex 30%(now 2%)` in the task details notice for a task that could not switch AIs give the reserve for the limit with the smallest margin, rounded to a whole number.

Anthias skips the reserve check for an AI if its reserve is zero, you ignore its reserve or you choose it directly. The new-task form explains the exception for direct selection below the mode options.

### Skipped AIs and rerunning without the reserve

When a reserve keeps an AI out of automatic routing, Discuss or a fallback after a failure, a line for each AI appears below the answer and in task details.

> Codex was skipped for this task due to its quota reserve (30%, now 26%, 24% left).

| Shown | Meaning |
|---|---|
| Quota reserve 30% | The value in your settings |
| Now 26% | The reserve actually applied, reduced for the time left until the reset. It belongs to the limit with the smallest margin. |
| 24% left | The balance in that same window after subtracting the estimated use of other running and queued jobs |

The figures above are rounded to whole numbers at the time the AI was skipped. When the estimate for the upcoming call brings the balance to or below the reserve, the notice also shows the estimate.

> Codex · Quota reserve active (set to 30%, now 30%, 32% left, allowing for an estimated 2 pp for this task)

Here, 32% is the balance before the call. Subtracting 2 percentage points (pp) leaves 30%, exactly the current reserve, so Anthias skips Codex.

An AI held back by a reserve with an unknown balance appears as `Codex · Quota reserve active (quota unknown)`. AIs skipped for expired sign-in, exhausted quota, pauses, recent permission denials, being turned off or routing policy exclusions also appear in the same notice with one line per AI; see [Reasons an AI was skipped](#reasons-an-ai-was-skipped) below.

**Rerun ignoring reserve** sends the same request as a new task, in the same conversation and mode, and makes the reserve-skipped AIs candidates again.

- **Shown only for reserve exclusions** — The existing quota reserve notice and this button stay unchanged. When AIs were skipped only for other reasons (such as expired sign-in or exhausted quota), the button does not appear; when mixed, only the reserve-skipped AIs are passed to the rerun.
- **This task only** — Your reserve settings do not change, and reserves apply again from the next task. **Fallback reserve on failure** is ignored for this task too.
- **Other checks still apply** — Used-up quota, pauses, permissions, routing exclusions and any minimum quota set on the new task all stay in force. The AI only becomes a candidate again, so automatic routing may still pick another one.
- **Starts from the beginning** — Attachments, an earlier result the task was continuing from, and the deadline and round limit of an autonomous task are not carried over. Send a new request if you need them. Work depth follows your settings at the time of the rerun. A rerun from a remote device also drops the minimum quota.
- **AIs you cannot use now are left out** — An AI that has since been turned off or signed out is dropped from the request. If none are left, the same request is sent as a new task without ignoring any reserve.
- **Uncommitted changes are confirmed first** — If the original repository has uncommitted changes, the same [confirmation](terminal.md#uncommitted-changes-in-the-original-repository) opens as for any other request.
- **When the button is disabled** — The task is still running or waiting, or a new task cannot start right now.

The notice appears only with task results (below the chat answer and in task details) and in `node bridge.mjs status`, never in Slack or other chat app messages or in phone push notifications. See [Rerun without the reserve remotely](remote.md#rerun-without-the-reserve-remotely) for who can use the button remotely, and [Use it from a terminal](terminal.md#use-it-from-a-terminal) for the command.

### Reasons an AI was skipped

When an installed AI is left out of automatic routing, Multi-LLM Discuss, a Talk or a fallback, one line per AI shows the reason and next step below the chat answer, in task details and in `node bridge.mjs status`.

| Reason | Example | Meaning and what to do |
|---|---|---|
| **Quota reserve** | `Codex was skipped for this task due to its quota reserve (30%, now 26%, 24% left).` (or `Codex · Quota reserve active (quota unknown)` when the balance is unknown) | The current or projected balance is at or below the current reserve, or the balance is unknown. Use **Rerun ignoring reserve** or `ask --ignore-reserve` to ignore it for that task only. |
| **Sign-in expired** | `Claude · Sign-in expired · Test connection in Settings → Connect an AI` (on the web, includes `Resumes HH:MM` when paused after a sign-in failure) | Sign-in expired, connection needs verification or the AI is paused after a sign-in failure. Sign in to that CLI again on the host computer, then run **Test connection** in **Settings → Connect an AI**. Codex has no connection test, so click **Refresh**. [Details](#use-an-ai-again-after-signing-in) |
| **Exhausted** | `Codex · Exhausted · Weekly limit · until Dec 27, 07:01` or `Codex · Exhausted · Resets 09:05` (reset time omitted when unknown) | Five-hour, weekly or plan quota is 0%, or reaches 0% after subtracting estimated use of running tasks. It becomes eligible again once every exhausted window resets and a fresh reading confirms recovery. If usage could not be read after the reset, you may first need to [recover it with a connection test](#when-a-reset-has-passed-but-usage-was-not-read); until then this notice shows **Sign-in expired**. |
| **Paused** | `Codex · Paused · Weekly limit · until Dec 27, 07:01`, `Gemini · Paused · 5-hour limit · recheck needed` (or `Grok · Paused · Resumes 14:30` when the cause window is unknown) | Paused after a rate-limit response during a run. When an immediate recheck finds a window at 0%, the pause lasts until that window resets and lifts only when a fresh reading confirms recovery. Otherwise (check failed, unsupported, no reset time, or remaining quota above 0%), it stays at 15 minutes and ends automatically. Passing a connection test does not end it early. [Details](#when-an-ai-is-paused-after-a-usage-limit) |
| **Left out of the Talk** | `Codex · Left out of the Talk · An estimated 10 pp for this Talk would take it below its quota reserve` | The AI lacks the [quota needed](talk.md#quota-needed-to-take-part) for an open-discussion Talk. Ask again after its quota resets, or choose **Light** (`--talk-level light`) or an adversarial review. **Rerun ignoring reserve** does not appear for this reason. |
| **Permission denial** | `Grok · Deprioritized after recent permission denial` | A tool permission was recently denied for this role in the same project, so other candidates are favored for up to 15 minutes. Clears if no other AI is available or once it succeeds in that role. |
| **Off** | `Gemini · Off · Turn on in Settings` | The AI is turned off in **Settings → Connect an AI**. Turn it back on in Settings to include it again. |
| **Routing policy** | `Claude · Excluded by routing policy · Check routing policy in Settings` | Automatic routing is off, or the AI is excluded from Auto, remote or queued/scheduled work under **Settings → Advanced → Routing & review details**. Update your routing policy there if needed. |

- **One most decisive reason per AI** — When multiple reasons apply to the same AI, Anthias keeps only the most decisive one, in this order: **Off → Excluded by routing policy → Sign-in expired → Exhausted → Paused → Quota reserve → Left out of the Talk → Deprioritized after recent permission denial**. If an AI ends up running via fallback or recovery, it is removed from the list.
- **Not recorded when you choose an AI directly** — Tasks assigned to a specific AI by name do not record skipped AIs. In light chat, exclusions are recorded only when the default AI had to be replaced because it was paused or exhausted.
- **Existing reserve notice and compatibility preserved** — The reserve notice text and **Rerun ignoring reserve** button work as before, and older tasks that only saved `held` continue to display.

### When an AI is paused after a usage limit

When an AI call fails with a usage-limit error, Anthias starts a 15-minute pause and immediately re-measures that AI's usage without blocking fallback to another AI. Concurrent measurements for the same AI are merged into one.

| Result of the usage check | Pause length and release rule |
|---|---|
| One or more windows (five-hour, weekly or plan) read 0% with a future reset time | Extended until that window's reset time. When multiple windows are at 0%, each window's cap is applied first and the latest capped reset is used |
| Check failed, quota check unsupported, reset time missing or past, or all windows above 0% | Stays at 15 minutes and expires automatically. AIs whose usage cannot be measured keep retrying at 15-minute intervals |

- **Per-window caps** — To prevent an invalid or overly distant reset time from pausing an AI too long, each window has a cap: **5 hours for five-hour limits**, **7 days for weekly limits**, and **7 days for plan limits** (`plan`, such as Grok's, sharing the weekly cap).
- **Five-minute rechecks and recovery-based release** — A pause tied to exhausted windows is not assumed to be over just because its reset time passed. Anthias re-measures the AI at the reset time and every **five minutes** while it remains at 0%, lifting the pause once a fresh reading confirms every exhausted window is above 0% (or earlier if a periodic check observes recovery). If no reading arrives within 15 minutes after the reset time, the pause expires so a failing check does not keep the AI paused indefinitely.
- **Where and how it is shown** — When the cause window is known, the dashboard quota cards, **Settings → Connect an AI**, chat notices, task details and `bridge.mjs status` show the window and end time, such as **Weekly limit · until Dec 27, 07:01**, **5-hour limit · until 12:05**, **Plan limit · until Dec 27, 07:01**, or **5-hour and weekly limits · until Dec 27, 07:01**. While waiting for a recovery reading at or after the reset (or when still at 0% with no future reset), they show **5-hour limit · recheck needed** (or the corresponding window). A 15-minute pause without a known cause window keeps the existing wording (**Paused after a rate-limit response until 09:15.** / **Resumes 09:15**).
- **Sign-in pauses are unchanged** — Sign-in failure pauses (30 minutes) and their release rules stay as before.

### Use an AI again after signing in

An AI that fails to sign in during a run is left out of routing for 30 minutes. Once Anthias confirms that you have signed in again, the AI becomes a candidate right away.

1. On the computer running the server, sign in to that CLI again.
2. In **Settings → Connect an AI**, click **Connect** for that AI, then **Test connection**. It sends one short request, which may use quota. Codex has no connection test, so click **Refresh** instead. Neither button is available while a task is running.

You can also leave it to the automatic status check, which runs every five minutes. It sends no model request, and saved credentials alone are not enough to lift the pause.

| AI | Lifted automatically when |
|---|---|
| **Codex** | Its usage is read again, or it was seen signed out during the pause and is signed in again |
| **Gemini, Grok** | Its usage is read again |
| **Claude** | Its usage is read again, or it was seen signed out during the pause and is signed in again. Usage is read only at [certain times](#reading-the-dashboard), so **Test connection** can be faster. |

- **Usage-limit pauses stay** — Only the sign-in pause is lifted. If the AI also hit a usage limit, the dashboard and task notice keep showing the limit pause (cause window and end time or recheck state, or the 15-minute end time when the window is unknown), and the AI stays out of routing until recovery is confirmed or the pause expires.
- **A failed test changes nothing** — The pause and its end time stay the same. Check the CLI sign-in and your plan, then test again.
- **The notices disappear too** — The pause message on the dashboard and the sign-in pause notice on tasks are removed. The log of the step that failed to sign in records the release.

## When quota runs out

If the AI you chose has used up its quota, or every AI that could take the request is used up or held back by a [quota reserve](#quota-reserves), the request does not start and Anthias tells you why. The notice names the blocked AI, the limit (5-hour, weekly or plan), when it can be used again and which other AIs are available now. Your message and attachments stay where they are. Chat shows the same notice when the default AI is used up and no other AI can answer, or failover is off.

| Button | What it does |
|---|---|
| **Send to another AI** | Sends the same request right away to the AI you pick from the list. Because you chose it yourself, its reserve is ignored. |
| **Schedule after reset** | Puts the request in the queue and starts it after the quota resets. |

Set the default under **Settings → Advanced → Routing & review details → When quota runs out**. Like the other routing settings, it can be saved only while no task is running.

| Setting | Behavior |
|---|---|
| **Ask each time** (default) | Explains why and lets you choose with the buttons. |
| **Schedule automatically** | Schedules the request at once instead of refusing it, and tells you so. |
| **Do not schedule** | Shows only the reason and the other AIs, without the scheduling button. |

A scheduled request is handled in this order.

1. **First check** — At the reset time of the used-up limit: the 5-hour reset for a 5-hour limit, the weekly reset for a weekly limit, and the later of the two if both are used up. A request that does not name an AI, such as **Auto**, uses the AI that resets first. If the reset time is unknown, the first check is five minutes later. If you set a start time yourself and it is later, that time is used.
2. **Still not usable** — The task does not fail. Anthias checks again five minutes later and repeats until an AI can be used.
3. **Usable** — The task starts from the latest commit at that moment. As with any task, uncommitted changes in the original repository are not included; if there are any, task details record how many.

While it waits, the reason appears in the conversation, in task details, on phones and in `bridge.mjs status` (in Korean there).

> Waiting for quota reset · Codex 5-hour limit · checking every 5 min after 23:10

- **Cancel** — Press **Cancel queued** in the conversation or task details, or run `node bridge.mjs cancel <task ID>`. This works on the host computer and owner devices.
- **It does not hold up other work** — Later requests in the same conversation can start first. A [scheduled server restart](terminal.md#restart-the-server-safely) does not wait for it either, and the schedule continues after the restart.
- **Task record** — The times it was scheduled, checked again and started are saved with the task. Task details say that it started after waiting for a quota reset and how many times it was postponed.
- **When it cannot be scheduled** — An AI excluded from queued and scheduled work could not run even after a reset, so the request is refused with the reason only. The queue holds up to 20 tasks across the server.
- **The server must be running** — Checks missed while it was off are made when it starts again.

For remote devices, see [quota on remote devices](remote.md#when-quota-runs-out-on-remote-devices).

## Usage and quota reservations

**Dashboard → Task efficiency** shows tokens per completion, retries included, and successful failovers. Average tokens include only fully measured tasks. AI results by type of work are counted per call. Changes in a subscription balance can include use in other apps. When routing, Anthias reserves the estimated use of running tasks (counted as 1) and queued tasks (counted as 0.5) that already have an AI, even before their first step. It applies to five-hour and weekly limits and to plan-only limits such as Grok's, using weekly samples. A window with fewer than three valid samples reserves 2 percentage points per task for five hours and 1 for weekly and plan balances. When runs overlap, the actual change in balance is left out of per-task measurements.

After a denied permission, Auto favors other candidates for that role in the same project for up to 15 minutes, and stops as soon as the original model succeeds in the same role. If a task ends as **Needs review**, check the diff for the change you asked for and send further instructions. If the answer was cut off, check the [status banner](work.md#whether-a-request-was-received) and press **Send again** if it says **Not received**.

## Measuring subscription quota savings

Open Dashboard → **Measured quota** to see retained project history. Anthias records CLI balances before and after work by default. A drop from 80% to 79% uses one percentage point (pp). An unchanged display may hide small charges.

In **Compare**, choose the default score, Codex first or Gemini first, then select **Start comparison**. This optional experiment changes the first AI for eligible balanced Auto development requests with only Codex and Gemini available and known reset times. Manual selections, guests, chat and complex plans are excluded. Requests within seven days are paired by project, category, length band, effort and repair setting. The first request randomly gets Auto or the baseline, and the next gets the other. No request is duplicated for comparison. Normal fallback still applies.

Five-hour and weekly results are separate. Each strategy’s cost adds both subscriptions’ pp drops with equal weight, including failed attempts, then divides by verified completions. A baseline of 2 pp per completion and Auto at 1.5 pp means a 25% observed reduction. Resets, overlapping runs, missing readings or detectable usage of the idle provider invalidate the pair.

Display requires 20 valid pairs, 10 verified completions and 10 pp consumed per strategy, and at least one differing recommendation. These are minimum reporting thresholds. Difficulty, outside activity, rounding and delayed updates can still affect results. Check individual provider totals and completion rates alongside the estimate. It does not measure money saved.
