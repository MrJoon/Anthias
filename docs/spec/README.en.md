# Feature specs

[한국어](README.md) · [Architecture](../ARCHITECTURE.en.md) · [Guide](../guide.md) · [Changelog](../../CHANGELOG.md)

These pages record why each feature works the way it does and what must not change. For how to use a feature, see the [guide](../guide.md).

## Contents

| Page | Covers |
|---|---|
| [Automatic routing and spreading work](routing.en.md) | Skill scores, development tiers, target shares, load, concurrency limits |
| [Quota and the reserve floor](quota-reserve.en.md) | Time-scaled floor, estimated use, pauses at a limit, scheduled runs |
| [Token use per model](usage.en.md) | Anthias and direct use, log sources, what is left out, privacy |
| [Work depth](work-depth.en.md) | Lean, Standard, Thorough and Custom, difficulty |
| [Cross-review](cross-review.en.md) | Develop + review, lane reviews, scope of the merged review, push blocking |
| [Talk](talk.en.md) | Agreement check, rounds, extensions, stepping in, attachments, estimated use |
| [Multi-LLM Discuss](discuss.en.md) | Opinions based on the code, rebuttal and conclusion |
| [Session memory and context](session-memory.en.md) | Follow-up or new topic, how much is sent |
| [Remote access and device rights](remote-access.en.md) | Owner, collaborator and guest devices, host-only features |
| [Notifications](notifications.en.md) | Webhooks, Slack, push, how the language is chosen |
| [Desktop app](desktop-app.en.md) | Setup, server and tunnel, updates |
| [Screen check](screen-check.en.md) | Preview patch before work, before and after screenshots |
| [Interface design](ui.en.md) | Shared colors, the concept C structure, what the five phases changed, names used |

## Page format

Every feature page follows this order and has a `.en.md` version with the same name. If the two differ, the Korean page is the reference.

1. **Purpose** — The problem the feature solves
2. **Current behavior** — What the code does now, with formulas and thresholds
3. **Agreed decisions and reasons** — Date, decision, reason and source commit
4. **What must not change** — Conditions that need the user's approval to change
5. **Related code**
6. **Related tests**
7. **Not yet verified** — What has not been seen on real devices or accounts

## Rules

- Before changing a feature, read **Agreed decisions and reasons** and **What must not change** on its page.
- Ask the user before changing an agreed decision. Afterwards, keep the old entry and add a line with the new date and reason.
- When a feature changes, update both the Korean and English pages.
- Write facts only. Mark a decision whose reason cannot be found as **No reason on record**.
- Separate what mock tests confirmed from what was seen on real devices. The full list is under [Not confirmed yet](../verification.en.md).
- Leave out credentials and personal settings such as real webhook addresses, email addresses and keys.

## Where the decisions come from

The first version, written on 2026-12-28, was taken from the code, changelog, commit messages, README and earlier guides. Dates are those of the source commits. The original conversations with the user are not in the repository, so “agreed” here means a decision recorded in it. The exceptions are the reserve floor formula and the principle that remote and owner devices have the same rights: the user stated both in the request that created these pages.
