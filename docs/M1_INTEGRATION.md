# Milestone 1: installed App Server capability matrix

Date: 2026-12-04. Machine: macOS arm64, reported by App Server as `macos` / `unix`. Installed `codex-cli 0.173.0`, Node `v24.21.0`, pnpm `12.26.0`, Apple Git `2.50.1`. CLI login status: ChatGPT. `account/read` reported `chatgpt` auth mode and a plan type; account identifiers and email are intentionally omitted here. The documented [App Server protocol](https://learn.chatgpt.com/docs/app-server) was checked against generated TypeScript and JSON schemas from this installed binary.

| Capability | Observed result | Limit |
|---|---|---|
| STDIO initialize and account/model queries | Passed; server reported platform, account, 8 models, and rate-limit data | Local sandbox initially blocked `~/.codex` SQLite; ordinary local permissions were needed |
| Subscription-backed execution | Two concurrent read-only turns completed with separate IDs and correct answers | ChatGPT auth and plan were reported; no separate API key was used; exact billing attribution is not exposed |
| Streaming | `turn/started`, message deltas, item lifecycle, command execution items, token usage, rate-limit updates, and `turn/completed` observed | No claim of every possible event |
| Quota | Primary window present: 11% used, 10,080-minute duration, reset timestamp; before/after remained 11% | Secondary window was null; account percentage is not per-turn consumption |
| Token telemetry | Per-thread `total` and `last` usage observed; two trivial turns each initially consumed about 19k input tokens, largely cached | Cumulative updates must not be summed; native subagent attribution not tested |
| Restart/resume | Saved thread ID loaded after App Server process restart; a later turn completed | Saved session file is a spike fixture, not production persistence |
| Fresh-thread handoff | New thread accepted an explicit short handoff, read fixture, and confirmed the heading | Long/context-saturated handoff and compaction not tested |
| Interruption | `turn/interrupt` issued after `turn/started`; final status `interrupted` | Interrupting only after awaiting `turn/start` response raced with completion; use event IDs promptly |
| Approval | Read-only thread requested `item/fileChange/requestApproval`; client declined; no file created | A completed turn can still report failed work; workflow must inspect content/evidence |
| Error propagation | Invalid thread resume returned a protocol error | Crash/restart reconciliation beyond resume not tested |
| Workspace write | Workspace-write thread created `spike-write.txt` only in disposable fixture | No `turn/diff/updated` observed for shell-created file; inspect Git/files directly |
| Restricted read isolation | Read-only thread read an innocent canary in a sibling directory | **Hard read isolation failed** under this policy. Git worktrees/read-only mode cannot establish Mode 3 adversary blindness. Investigate an OS/container restriction before claiming that guarantee. |
| Native subagents/context compaction | Schema contains related item/notification types | Live lifecycle, parent IDs, occupancy and compaction signals not tested; treat as unknown |
| Desktop attachment | Not tested | Not a primary product gate |

## Reproduction

`pnpm test` passed 2 fake-server tests (concurrent response attribution and declined approval). The live probes were run with ordinary local permissions because the restricted shell could not open the Codex state database:

```sh
node src/spike.ts probe
node src/spike.ts smoke
node src/spike.ts resume
node src/spike.ts interrupt
node src/spike.ts approval
node src/spike.ts isolation
node src/spike.ts write
node src/spike.ts handoff
node src/spike.ts failure
```

The CLI fixture and session pointer live in ignored `.local/spike/`. It is disposable and contains no private repository data. The probe explicitly declines server approval requests by default. `smoke` starts two threads concurrently; `resume` consumes the saved thread ID. The `write` probe should run only against this disposable fixture. There were no remote pushes, credit purchases, or separately billed API calls.

## Decisions and open risks

- Use official App Server STDIO and generated version-specific schemas as the starting adapter surface. No Desktop scraping or private endpoint.
- Keep account/quota samples distinct from per-thread token samples and record missing fields as unknown.
- Preserve a mock backend for routine tests; the real spike already shows that tiny tasks can carry large prompt context, so avoid live model calls in test suites.
- Treat hard read isolation as an unresolved Mode 3 design gate. Current `SandboxPolicy` has read-only and workspace-write variants, but no read-root allowlist in the generated type. A restricted OS sandbox may be necessary; do not substitute prompt instructions or separate worktrees for enforcement.
- File-diff notifications and native subagent/compaction visibility are partial or unverified. Build from feature detection, filesystem/Git evidence, and honest UI labels.
- The small probe uses Node's TypeScript stripping and passes syntax and runtime tests. Full strict TypeScript checking is deferred until the core workspace and compiler are bootstrapped in Milestone 2.

## Technical review

App Server STDIO was chosen over the simpler `codex exec` path because the planned harness needs explicit thread IDs, event correlation, approvals, interruption and resume. The generated v2 schema is the installed binary's contract, while the probe keeps a small internal transport wrapper. It does not yet provide production persistence or a full agent backend.

The key invariant learned from the spike is that turn status and task success differ: the approval-denied turn ended with protocol status `completed` while the requested file was absent. The engine must validate work evidence before acceptance. Another operational risk is large input context for tiny turns; role/session setup and enabled plugin context should be measured before setting concurrency defaults. At larger scale, event buffering, transport reconnection and quota attribution need durable handling rather than the probe's in-memory arrays. The hardest decision to reverse would be treating App Server read-only mode as a true confidentiality boundary; the canary disproved that assumption here.

The next authorized step is owner review of this matrix, then Milestone 2 if approved. Milestone 2 should establish durable state and a mock backend before additional live-workflow complexity.
