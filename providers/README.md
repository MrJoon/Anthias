# Add a coding CLI

Adapters are source modules. The server loads only modules imported by [index.js](index.js). Design tools use [server/design/design.js](../server/design/design.js) separately.

1. Create a module such as [grok.js](grok.js) and register it in `adapters` in [index.js](index.js). Export a default object with the following fields.
2. Add Windows executable resolution in [server/platform/platform.js](../server/platform/platform.js) and a simulated path test. Keep the existing environment allowlist and pass argv arrays without shell interpolation.
3. Add model choices in [planner.js](../public/planner.js) and [catalog.js](../server/ai/catalog.js). Parse final responses, errors, tool refusals, and optional usage inside the adapter. [usage.js](../server/ai/usage.js) handles line framing and normalization. Only emit labels in progress logs. Do not log thought content, tool arguments, paths, generated text, or account identifiers there.
4. Add verified provider quota readings in [quota.js](../server/ai/quota.js). Keep plan-specific units separate from 5-hour and weekly windows. Missing usage stays unknown.
5. Run `node --test test/provider-policy.test.js test/providers.test.js test/usage.test.js test/release.test.js test/server.test.js`. Add mock output fixtures and a temporary project. If an authorized account is available, use a minimal request with synthetic data. Document the scope and known limitations.

| Field | Contract |
| --- | --- |
| `cmd` | Fixed executable name |
| `args(readOnly)` | Fresh argv array for chat, planning, review, or development. Disable edit tools when readOnly is true. |
| `flags(selection)` | Per-request argv array from validated model and effort |
| `flagIndex` | Optional insertion point in args, defaults to 0 |
| `prompt(text, cwd, options)` | Optional CLI-specific prompt preamble |
| `statusArgs`, `status(raw, quota, tested)` | Optional non-generative login detection. Return a label only. |
| `consume(state, event, log)` | Called for each parsed JSON event. Set `state.final` and `state.text` on completion. Report `failed`, `denied`, `model`, `cost` and `usage` on state when known. Use the normalized token fields in [usage.js](../server/ai/usage.js). |
| `cacheSeparate` | True if cached reads and writes are additional to reported input tokens. |
| `testArgs` | Optional explicit connection check. Only invoked after the user requests a model call. |

## Routing permissions · 배정 권한

- Auto uses the enabled, available pool minus automatic exclusions. Manual choice may use an agent excluded from automatic routing. Disable a CLI under Connections to prevent it from running entirely.
- Remote and queue restrictions apply to manual selections too. Owner devices have local permissions. Queued and recurring work is rechecked before launch.
- Custom priorities range from 1 to 5. Higher numbers win and balanced routing breaks ties. Auto review needs two available providers. The explicit Review mode requests a reviewer even when the default review option is off.
- 자동 배정 대상에서 제외해도 직접 지정할 수 있습니다. 실행 자체를 막으려면 해당 CLI 연결을 끄세요. 원격·대기열 제외는 직접 지정에도 적용합니다. 소유자 기기는 로컬 권한을 사용합니다.
- 사용자 정의 우선순위는 1~5이며 숫자가 클수록 먼저 배정합니다. 동점일 때 균형 배정을 적용합니다. 자동 교차 검토에는 두 도구가 필요합니다. 직접 선택한 개발 + 검토 모드는 기본 검토 옵션과 별개입니다.
