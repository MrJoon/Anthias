# Work depth

[Guide contents](../guide.md) · [한국어](work-depth.ko.md) · Design and decisions: [Work depth](../spec/work-depth.en.md), [Cross-review](../spec/cross-review.en.md)

Under **Settings → How AI works**, choose a **Work depth** preset: **Fast** (Lean), **Medium** (Standard) or **Careful** (Thorough). The screen shows the first name; these guides also use the one in brackets. **Medium (Standard)** matches the default behavior, and each task records the depth it ran under (`job.depth`) in task history and task details. Right below it, **Keep quota in reserve** turns quota reserves on or off (per-AI percentages remain under **Settings → Advanced → Routing & review details**).

| Behavior | Lean | Standard | Thorough |
| --- | --- | --- | --- |
| Initial model tier (easy / normal / hard) | 0 / 0 / 1 | 0 / 1 / 2 | 2 / 2 / 2 |
| Initial automatic effort (same order) | low / low / medium | low / medium / high | low / medium / high |
| Automatic cross-review | Risky tasks only | Risky tasks and hard tasks spanning multiple files | Every development task except easy ones (risky tasks always) |
| Lane reviews of split tasks | None (merged result only) | Every lane, when the task gets a cross-review | Every lane, when the task gets a cross-review |
| Automatic fixes after unmet findings | Risky tasks only (1) | 1 | Up to 2 (same reviewer re-checks) |
| Automatic fix after failing tests (when requested) | Once | Once | Up to 2 |
| Multi-LLM Discuss participants | Up to 2 | Up to 4 | Up to 4 |
| Talk max rounds | 3 | 5 | 5 |
| Routing strategy | `economy` | `balanced` | `quality` |

The preview, dashboard and task details show **difficulty**. Short typo and wording fixes are easy. Development requests naming two or more distinct files are at least normal. Test files and duplicate paths do not count. Hard tasks include money and rounding, path normalization and traversal, query and CSV parsing, encoding, dates and time zones, concurrency and reentrancy, and event listener cleanup. For example, Standard reviews a rounding change in `price.js` and `cart.js`, but skips review for `price.js` and `price.test.js`. Risky tasks such as authentication, payments, security and migrations get reviewed at any file count.

Which model each tier uses is listed under [Models and usage](quota.md#models-and-usage).

- Per-request modes (**Chat · Auto · Develop + review · Multi-LLM Discuss**) and explicit model and effort selections always take precedence over the preset. Choosing **Develop + review** still runs a review in **Lean**.
- With one available AI, Anthias skips cross-review. Model tier and effort still change where supported, along with automatic fix limits.
- Detailed controls (cross-review toggle, routing strategy, default effort and failover) remain under **Settings → Advanced → Routing & review details**. Changing them away from the preset shows **Custom**.
- If your routing strategy is **Remaining quota** or **Custom**, selecting a Work depth preset keeps that routing strategy intact. Existing preferences files migrate to **Standard** (or **Custom** when values differ) without breaking compatibility.
