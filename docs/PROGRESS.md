# Progress and handoff

- Specification: `ADAPTIVE_HARNESS_CONTEXT.md`, revision 2026-12-04, §§13 and 15 authoritative.
- Workspace/branch: `/Users/yichensun/Projects/personal-harness`, `codex/integration-spike`.
- Last validated milestone: **2, core runtime and persistence**. Implementation checkpoint is this document's commit (see `git log -1`). Milestones 3–10 have not started.
- Current authorization: owner explicitly authorized Milestone 2. Its checkpoint is ready for review; Milestone 3 has not been authorized in this turn.
- Tests: `pnpm test` passed 9/9; `pnpm typecheck` passed. See [M2_CORE.md](M2_CORE.md) for scope and limitations and [M1_INTEGRATION.md](M1_INTEGRATION.md) for live integration evidence. The disposable live-spike workspace remains ignored in `.local/spike/`.
- Decisions: Node 24 built-in SQLite, transactional state/event transitions, PID-locked local supervisor, mock-only infrastructure probe, no automatic replay after uncertain side effects. See [M2_CORE.md](M2_CORE.md).
- Open risks: Mode 3 hard read isolation remains unresolved. The canary deliberately proved access was possible, not frequent unwanted reading. Native subagent/context telemetry remains unverified; diff event was absent for shell write. Restricted command shell cannot access Codex's state DB, while ordinary local execution can. The PID lock can be affected by OS PID reuse; older Node compatibility is not established.
- Recovery: inspect `git status` and this commit; run `pnpm test` and `pnpm typecheck`. The CLI's default state directory is outside the repo; use `--data-dir` for a controlled fixture. Do not paste private auth files or account IDs into the repository.
- Next action: owner review of Milestone 2. If approved, implement Milestone 3 only: validated routing scores, confidence gating and override, frozen active mode, and an end-to-end Mode 1 task without an unnecessary reviewer.
