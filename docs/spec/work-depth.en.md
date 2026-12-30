# Work depth

[Contents](README.en.md) · [한국어](work-depth.md) · How to use it: [Work depth](../guide/work-depth.md)

Tasks record the setting as `job.depth`. The screen calls the depths **Fast** (Lean), **Medium** (Standard) and **Careful** (Thorough). The docs use the names in brackets.

## Purpose

Set the model, reasoning effort, cross-review and automatic fixes with one choice instead of one by one.

## Current behavior

| Item | Lean `lean` | Standard `standard` | Thorough `thorough` |
|---|---|---|---|
| First model tier (easy/normal/hard) | 0/0/1 | 0/1/2 | 2/2/2 |
| Reasoning effort | One step below the difficulty | Matches the difficulty | Matches the difficulty |
| Automatic cross-review | Risky work only | Risky work and hard work across several files | All development except easy work |
| Automatic fixes after findings | Once, risky work only | Once | Up to twice |
| AIs in Discuss | Up to 2 | Up to 4 | Up to 4 |
| Most Talk rounds | 3 | 5 | 5 |
| Routing strategy | `economy` | `balanced` | `quality` |

- Saving a detail that differs from the preset makes it **Custom** `custom`; the rest behaves like Standard.
- If the strategy is Remaining quota or Custom, choosing a preset does not overwrite it.
- The mode, model and effort chosen for a request take precedence over the preset.
- Risky work (sign-in, payments, security, migrations and the like) is reviewed at every depth. With only one usable AI, reviews are skipped.

The [Work depth guide](../guide/work-depth.md) explains how difficulty is judged.

## Agreed decisions and reasons

| Date | Decision | Reason | Source |
|---|---|---|---|
| 2026-12-22 | Offer three depths, with **Standard** keeping the earlier behavior | Existing behavior stays the same | `ab64067` |
| 2026-12-22 | Review risky work at every depth, and let per-request choices win | No reason on record | `ab64067` |
| 2026-12-22 | Describe Lean by what it does, not by savings | The pilot showed no drop in tokens | `c82e235` |
| 2026-12-22 | Easy work is not reviewed even in Thorough | Reviews of easy work found nothing to fix in the pilots | `474d307` |
| 2026-12-25 | Standard and Thorough allow 4 AIs in Discuss instead of 3 | All four AIs can take part | `88e7d7a` |
| 2026-12-28 | Talk rounds go from 2, 3 and 4 to 3, 5 and 5 | No reason on record | `b04863b`, `68c0bf6` |

## What must not change

- Lean still reviews risky work.
- A preset never overwrites a per-request choice.
- Do not claim that Lean saves quota or tokens without measurements.
- Existing settings carry over to Standard or Custom without any action.

## Related code

- [public/depth.js](../../public/depth.js) — preset values
- [public/planner.js](../../public/planner.js) — difficulty, model tier and whether to review

## Related tests

- [depth.test.js](../../test/depth.test.js), [plan-rules.test.js](../../test/plan-rules.test.js), [quality.test.js](../../test/quality.test.js)

## Not yet verified

- Real savings at each depth. In the 2026-12-22 pilot (8 small tasks), both depths passed all 16 runs. Lean used 11% more tokens and 17% less API-equivalent cost, and the difference depended mostly on which AI was assigned.
