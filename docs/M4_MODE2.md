# Milestone 4: Mode 2 independent review

Date: 2026-12-04. Built on the validated Milestone 3 checkpoint. SQLite schema version 3 adds review rounds and a persisted continuation count; version 2 state migrates without losing runs.

## Delivered

- Mode 2 routes through the same validated context decision and frozen selection as Mode 1. Its worker implements and checks in an isolated Git worktree, and the harness commits each candidate.
- A separate reviewer invocation inspects a detached worktree at the exact candidate commit. The initial reviewer thread receives the original request, criteria, relevant artifact references and snapshot location, without the worker's private reasoning or self-assessment. That reviewer can retain its own history across correction rounds.
- The reviewer reports structured findings, checks, verified resolutions and a verdict. Findings remain open until the reviewer explicitly resolves them. A reported approval with any open finding, new finding, failed check or no check is ineffective. The task can enter `SATISFIED` only with worker evidence, effective independent approval for its current candidate commit and zero open findings.
- A rejection sends findings to the worker for repair. Review signatures track unresolved finding IDs and check outcomes. Repeated signatures increment durable no-progress counts. At the threshold, a supplied owner/context callback can grant a bounded continuation with specific guidance; otherwise the task pauses for a human. The retry limit also pauses.
- `mode2-demo` exercises a scripted reject/repair/approve cycle. `mode2-run --live` uses the signed-in Codex App Server account. Both accept the same repository, prompt, key and data directory options as Mode 1; `--mode 2` is an explicit pre-execution override.

## Verification

`pnpm test`: 26/26 passing. `pnpm typecheck`: passed. Mode 2 tests cover the rejected first snapshot and approved repair, candidate commit pinning, open finding and failed-check gates, worker-only bypass rejection, stale report rejection, repeated review signatures, explicit bounded continuation, resolution after repair and version 2 migration.

Live fixture: the ignored disposable repository began with `value.txt` containing `old\n`. One initial context turn timed out after 90 seconds, before worker or reviewer invocation; that run was marked `FAILED`. A fresh-key retry completed: independent context, worker and reviewer invocations had distinct session IDs; the worker committed `df550eb7207ba534163b27b6b06ad472e973350d`; the reviewer reported two passing checks and approved that same commit; the persisted review round was effectively approved and the run entered `SATISFIED`. The candidate worktree contains `new\n`; the primary checkout still contains `old\n`. The live review approved the first candidate. The reject/repair path is validated by mocks, not by this live run.

## Technical review and limits

The reviewer is independent at the thread and prompt level. The local supervisor and database remain trusted; direct database modification is outside the trust model. A reviewer verdict is still model judgment, so an approval can miss defects. Snapshot commit pinning and an explicit findings ledger make that judgment auditable, but do not provide sealed tests or adversarial read isolation.

The current controller does not resume an interrupted Mode 2 run automatically. It preserves the failed/interrupted state and worktree for inspection. The first live context timeout shows that per-turn deadlines can stop valid work before review starts; retry with a fresh key succeeded. Retry and stagnation defaults are provisional and require evaluation. The continuation callback is an integration point for future owner/context decisions; the CLI does not supply one and therefore pauses on repeated unchanged evidence. Mode 3 energy accounting remains for Milestone 5, including the owner's rule that independently verified defect resolution lowers current energy.
