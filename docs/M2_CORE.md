# Milestone 2: mock-backed core runtime

Date: 2026-12-04. This checkpoint implements infrastructure only. A mock result marked `SATISFIED` means the infrastructure probe completed with a nonempty response; it is **not** Mode 1 task acceptance. Routing, mode controllers, independent review and live Codex execution remain future milestones.

## Delivered

- Strict TypeScript checking with pinned TypeScript 7.0.2 and Node types 24.19.2; Node 24 runs source with type stripping.
- Explicit task transition table and compare-against-current-state updates. Invalid or stale transitions fail. Terminal states cannot transition further.
- SQLite database with foreign keys, schema version 1, runs/tasks, dependencies, invocations, checkpoints, artifact versions, evidence placeholders, events, idempotency operations, and persisted loop counters/reason codes. A future schema version is rejected.
- One supervisor per data directory via a PID lock. On restart, unfinished `RUNNING`/`VERIFYING` tasks and active invocations become `INTERRUPTED` with `process_restart`; workspaces and evidence remain for inspection. The engine does not automatically replay an uncertain external action.
- Mock backend, supervisor and headless CLI. Separate CLI processes can create a run, inspect it and read sequenced events. Reusing an idempotency key returns the original run; using it with different request content fails.
- Git worktrees under the data directory for mock runs. A dirty primary checkout is refused, preserving owner edits. The primary branch is not switched. Artifact references include a SHA-256 hash; reading tampered content fails.

## Verification

`pnpm test`: 9/9 passing. Tests cover state transitions and conflicts, event order, duplicate submission, worktree creation, clean primary checkout, dirty-checkout refusal, artifact integrity, single-writer ownership, an actual child-process exit and stale-lock recovery, persisted counters, and CLI reads across processes. `pnpm typecheck`: passed. No live model call was needed for this milestone.

## Design review

The first slice uses Node's built-in SQLite module instead of adding a native database dependency. This keeps installation small on the verified Node 24 runtime. It trades away support for older Node versions until a compatibility decision is made. State and events are written in the same SQLite transaction for each transition. Filesystem operations, Git worktree creation and model calls cannot share that transaction, so the engine records checkpoints and marks uncertain work interrupted after a crash. It does not claim exactly-once arbitrary side effects.

The PID lock is suitable for one local supervisor but can be falsely held if an OS reuses a dead process ID; a manual inspection/removal would then be needed. It is not a distributed lock. Event reads are currently unbounded and intended for the CLI/test slice; pagination and streaming belong to Milestone 8. The simple artifact publisher creates version 1 only; version pinning, invalidation and janitor policy belong to Milestone 7. Loop counters are persisted without applying later-mode stagnation policy yet. The mock backend's completion gate must never be reused as Mode 1/2 acceptance without their prescribed evidence checks.

The Milestone 1 isolation concern remains open. The canary deliberately requested a sibling file and proved that access was possible; it did not measure how often a properly instructed adversary would seek it. Prompt instructions can discourage accidental reads but cannot enforce blindness. Before Milestone 5 claims an implementation-blind adversary, test an actual read boundary or report the weaker guarantee explicitly.
