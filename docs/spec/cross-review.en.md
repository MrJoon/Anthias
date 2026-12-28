# Cross-review

[Contents](README.en.md) · [한국어](cross-review.md) · How to use it: [Running and applying work](../guide/work.en.md)

## Purpose

Have an AI other than the author judge the result against each requirement, so that unconfirmed changes are not pushed.

## Current behavior

### When a review runs

**Develop + review** (Review) always runs one. Auto decides from the [work depth](work-depth.en.md) and difficulty.

### Verdicts and rechecks

- The reviewer only reads, and answers **met, unmet or unconfirmed** for each item.
- Unmet items are fixed automatically within the depth's limit, and the same reviewer checks them again by item number. An item that is missing or watered down in the recheck does not count as resolved.
- The server passes its own check results to the reviewer. If `npm test` passed, an unmet item that only says tests were not run is lowered to unconfirmed. Findings that tests are missing stay.

### Lane reviews

When a task that gets a review is split, another AI reviews each lane as soon as its development ends.

- Idle AIs are chosen first, and the reviewer is changed once after a failure. Without a reviewer, the lane goes on with the reason recorded and does not fail.
- Unmet items are fixed inside the lane. Any left over go to the merged review.
- **Lean** has no lane reviews.

### Scope of the merged review

If every lane passed, the review looks only for conflicts, mismatched interfaces and missing connections. If any lane failed or was skipped, it covers everything.

### Push blocking

Pushing is blocked while an item is unmet, or when risky work has no independent review. A review with only unconfirmed items and lane reviews do not count as independent. The user must confirm results that could not be checked.

## Agreed decisions and reasons

| Date | Decision | Reason | Source |
|---|---|---|---|
| 2026-12-16 | An unmet item blocks pushing until the same item is confirmed with evidence | No reason on record | `35f27b5` |
| 2026-12-17 | Require evidence before pushing | No reason on record | `ac92ecc` |
| 2026-12-22 | Merge lanes three ways and treat only the same spot as a conflict | Edits to different parts of one file can be combined | `4a60533` |
| 2026-12-23 | Choose the fix by the type of failure | No reason on record | `63d249f` |
| 2026-12-25 | Pass the server's test result to the reviewer | The reviewing AI cannot run tests itself | `26f8e7c`, `bbf04cc` |
| 2026-12-28 | Another AI reviews each lane as soon as it is done | No reason on record | `d12afef` |
| 2026-12-28 | Lane reviews do not count as the independent review for pushing | They never saw the merged result | `d12afef` |

## What must not change

- The author is never the independent reviewer of its own result.
- An unmet item the recheck does not mention is not released.
- Risky work is not pushed without an independent review.
- A change that could not be checked is shown as **unverified**, not as passed.
- Findings about missing tests are not lowered because tests passed.

## Related code

- [workflow.js](../../workflow.js) — reviews, lane reviews and the merged review
- [review-fix.js](../../review-fix.js) — fixes and rechecks
- [review-validation.js](../../review-validation.js), [verify.js](../../verify.js) — automatic checks in reviews
- [public/planner.js](../../public/planner.js) — whether to review and push blocking
- [providers/index.js](../../providers/index.js) — who fixes

## Related tests

- [lane-review.test.js](../../lane-review.test.js), [review-gate.test.js](../../review-gate.test.js), [review-validation.test.js](../../review-validation.test.js)
- [final-review.test.js](../../final-review.test.js), [quality.test.js](../../quality.test.js), [dag.test.js](../../dag.test.js), [verify.test.js](../../verify.test.js)

## Not yet verified

- Whether real AIs judge only their lane, and whether the narrower merged review misses problems between lanes
- What the extra review calls cost in quota and time
- Whether items that only say tests were not confirmed are recognized in real reviews
