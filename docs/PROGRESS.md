# Progress and handoff

- Specification: `ADAPTIVE_HARNESS_CONTEXT.md`, revision 2026-12-04, §§13 and 15 authoritative.
- Workspace/branch: `/Users/yichensun/Projects/personal-harness`, `codex/integration-spike`.
- Last validated milestone: **1, integration spike**. Implementation checkpoint is this document's commit (see `git log -1`). Milestones 2–10 have not started.
- Current authorization: owner said begin in this repository; specification requires stopping after the initial spike for review. Next milestone awaits that review.
- Tests: `pnpm test` passed 2/2 mock protocol tests. Live commands and outcomes are in [M1_INTEGRATION.md](M1_INTEGRATION.md). The disposable workspace is `.local/spike/` and is ignored by Git.
- Decisions: official versioned App Server schemas, STDIO, mockable spike transport, no automatic approval; see [M1_INTEGRATION.md](M1_INTEGRATION.md).
- Open risks: hard read isolation failed sibling canary; native subagent/context telemetry unverified; diff event absent for shell write; restricted command shell cannot access Codex's local state DB, while ordinary local execution can. These do not block Milestone 2, but Mode 3 blindness requires a solution before acceptance.
- Recovery: inspect `git status` and this commit; run `pnpm test`; run `node src/spike.ts probe` only from an environment permitted to access the signed-in Codex state. Do not paste private auth files or account IDs into the repository.
- Next action: review Milestone 1 evidence with owner. On approval, implement Milestone 2 only: mock-backed durable state machine, SQLite, workspaces, artifact references, config, CLI, structured events, crash recovery and idempotency tests.
