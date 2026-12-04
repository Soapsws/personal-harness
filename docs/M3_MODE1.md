# Milestone 3: router and Mode 1

Date: 2026-12-04. Built on the tested Milestone 2 checkpoint. SQLite schema version 2 adds a durable routing record; version 1 databases migrate without losing runs.

## Delivered

- A task-scoped context invocation returns a structured decision with four scores, proposed mode, Mode 4 suitability, rationale, artifact refs, uncertainties, acceptance criteria and dependencies. Code rejects malformed, nonfinite, negative, out-of-range or unnormalized scores, wrong task IDs, invalid artifact refs and invalid criteria.
- The deterministic router chooses the most demanding admissible mode within the configured score margin of the leading score. The initial `pilot-v1` margin is 0.08 and is not calibrated. Mode 4 is excluded without compositional suitability. An explicit owner override can be supplied before execution; the decision, policy, override and selection are persisted.
- A route freezes when Mode 1 enters `RUNNING`. Attempts to override it during or after execution fail. Modes 2–4 currently create a pending human request and enter `AWAITING_USER` rather than falling back to Mode 1.
- Mode 1 invokes one worker, requires a completed turn **and** an explicit satisfactory/completed report with checks and no blocker, inspects candidate changes, commits a snapshot in the isolated worktree, records worker-level evidence and accepts. It schedules no reviewer, explorer or adversary. A completed turn with partial work fails.
- A live App Server adapter uses separate context and worker threads. It requires ChatGPT authentication, uses read-only and workspace-write policies respectively, and declines approvals. Thread IDs, significant event summaries and available token samples are persisted. High-frequency message deltas are coalesced in the durable log.

## Verification

`pnpm test`: 19/19 passing. `pnpm typecheck`: passed. Tests cover score validation, confidence gating, Mode 4 suitability, explicit override, active-route immutability, malformed output before worker invocation, Mode 1 candidate and evidence, no reviewer, incomplete report failure, non-Mode-1 hold, token/session persistence, schema migration, plus prior persistence/protocol gates.

Live fixture: an ignored disposable Git repository with `value.txt` initially containing `old\n`. The context agent selected Mode 1 with scores `0.98/0.02/0/0` in the first successful run. The worker changed `old\n` to `new\n`, checked file bytes and diff, and the harness committed the isolated candidate while the original checkout remained `old\n`. A later successful run persisted distinct context/worker session IDs, six token-usage samples and candidate commit `9674fa3c64dbe89e4ccb432d4b2b7ed2bcd3c19b`. No reviewer invocation was present. The live patch run emitted `turn/diff/updated`; the earlier Milestone 1 shell-created file had not.

One intermediate live run failed before any worker edit because the context agent returned a root-task dependency. The controller rejected it. The context prompt now explicitly defines root task dependencies as empty, and a fresh-key retry succeeded. The failed run remains in the ignored local database; the raw proposed routing decision is now recorded before root dependency validation for future diagnosis. This is evidence that structured output validation can stop work safely, not proof that context decisions are always correct.

## Technical review and limits

The router is code rather than a prompted supervisor: model scores supply a signal, while a versioned policy decides admission. A score vector is not a calibrated probability estimate. The confidence margin is a provisional, reversible configuration and should be evaluated on labeled tasks. The separate routing record makes mode immutability explicit; bypassing that record through direct database edits remains outside this local service's trust model.

Mode 1 intentionally uses the worker's own checks. It can still miss semantic defects or falsely report a check, so the controller requires observable candidate changes and a clean committed snapshot but does not claim independent correctness. Automatic `git add -A` is limited to a fresh harness worktree; production hardening should inspect untracked sensitive files and apply permissions before accepting arbitrary repositories. Candidate commit and SQLite state are separate systems, so a crash between them can leave an uncertain commit; the existing interrupted-state recovery preserves the worktree for reconciliation. No automatic mode transfer occurs.

The adapter records token samples as cumulative/last values, not summed usage. Per-turn attribution and context overhead need later measurement. A basic artifact catalog is supplied, but content requests, ranking, version pinning policy and role-aware retrieval belong to Milestone 7. Mode 3's hard read-isolation concern remains unresolved: the canary showed possible access, not spontaneous misbehavior.
