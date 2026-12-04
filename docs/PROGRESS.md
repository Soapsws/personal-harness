# Progress and handoff

- Specification: `ADAPTIVE_HARNESS_CONTEXT.md`, revision 2026-12-04, §§13 and 15 authoritative.
- Workspace/branch: `/Users/yichensun/Projects/personal-harness`, `codex/integration-spike`.
- Last validated milestone: **3, router and Mode 1**. Implementation checkpoint is this document's commit (see `git log -1`). Milestones 4–10 have not started.
- Current authorization: owner explicitly authorized Milestone 3. This checkpoint is ready for review; Milestone 4 has not been authorized in this turn.
- Tests: `pnpm test` passed 19/19; `pnpm typecheck` passed. See [M3_MODE1.md](M3_MODE1.md) for live and mock evidence, [M2_CORE.md](M2_CORE.md) for persistence, and [M1_INTEGRATION.md](M1_INTEGRATION.md) for integration capabilities. Live fixtures remain ignored under `.local/`.
- Decisions: versioned score-margin routing with Mode 4 suitability gate, persisted/frozen selected mode, explicit owner override, worker-only Mode 1 acceptance, distinct live context/worker threads, no automatic transfer. See [M3_MODE1.md](M3_MODE1.md).
- Open risks: routing scores and margin are uncalibrated; Mode 1 worker checks are self-reported. A live context decision once supplied an invalid root dependency and was safely rejected. Mode 3 hard read isolation remains unresolved: the canary deliberately proved access was possible, not frequent unwanted reading. Native subagent/context telemetry remains unverified. The PID lock can be affected by OS PID reuse; older Node compatibility is not established.
- Recovery: inspect `git status` and this commit; run `pnpm test` and `pnpm typecheck`. The CLI's default state directory is outside the repo; use `--data-dir` for a controlled fixture. Do not paste private auth files or account IDs into the repository.
- Next action: owner review of Milestone 3. If approved, implement Milestone 4 only: mandatory independent Mode 2 review, defect/repair loop, current-snapshot acceptance, repeated-unchanged-round detection and bounded continuation.
