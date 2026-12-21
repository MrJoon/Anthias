# Changelog

## Unreleased

### Added

- Attach files and photos from the message box with ＋, drag and drop or paste, for every AI. Pasting a local file path attaches that file.
- Multi-LLM Discuss mode with independent opinions, rebuttals, peer ratings and a conclusion.
- Session memory that carries goals, decisions and open issues between tasks and tools.
- `bridge.mjs` commands to open a signed-in browser, hand over tasks, inspect and apply changes, and record work from other terminals.
- One automatic fix and a second review when a reviewer reports an unmet requirement.
- Separate design defaults, Google Stitch Canvas requests, and Claude HTML designs rendered locally without publishing.
- Mobile project creation and uploads, device access, approval and recovery, and private webhook destinations.
- English interface labels, setup diagnostics, contributor guide, CI checks and tagged release drafts.

### Changed

- **The local port now requires a key.** Run `node bridge.mjs open` once for each browser on the host computer.
- Risky requests are reviewed by default. Pushes are blocked while an item is unmet or an independent review is missing.
- Changes with no syntax checks or tests are shown as unverified and need confirmation before pushing.
- Task details show the outcome first, then evidence, then technical data.
- Routing ignores sign-in, permission, command option and network failures, and learns from applied or undone changes and test results.
- Reviewers receive the whole change, including new files, up to a size limit.
- Notes synced from other terminals no longer count as AI usage.

### Security

- Project tests on macOS cannot reach the local key or the control port.
