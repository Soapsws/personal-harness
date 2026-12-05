# Milestone 7 working checkpoint: memory and resource services

Date: 2026-12-04/05. This is a tested sub-checkpoint, **not completion of Milestone 7**. SQLite schema version 11 migrates earlier state in place.

## Implemented and tested

- Immutable artifact versions with provenance, tags, explicit dependencies, project and role visibility, task pins and bounded text retrieval. An adversary sees only explicitly marked sealed-baseline user/external artifacts for the matching baseline commit. Search filters permissions before reading content and verifies stored hashes.
- Independent feature flags for decaying one-hop artifact trails and query usefulness feedback. Positive feedback requires an artifact actually pinned to the task and a recorded query. Trails require positive evidence for both co-supplied versions. Current/stale and version filters apply before ranking. Both flags default off.
- Context requests deduplicate by task, query, pinned artifact versions, baseline and source availability. In-flight and unavailable results are reused for the same evidence; changed source versions create a fresh request. A resolved request cannot be overwritten with a contradictory result.
- Minimal experience index from terminal task records and bounded, flag-controlled retrieval. A separate playbook accepts evidence-linked Mode 3 candidate or confirmed-defect strategies, returns only generalized role-visible fields, and uses independent contribution/retrieval flags. Both services enforce project and evaluation namespace isolation and time cutoffs. These are initial textual mechanisms, not calibrated learning.
- Stateless, bounded janitor batch API for derived artifact versions, experience summaries linked to immutable task records, and playbook archival/refresh. It retains old versions, rejects stale expected versions and records each action. No periodic janitor has been enabled.
- Quota samples with all observed windows, reset-aware deltas, stale/missing status, configured reserve and wall-clock admission. Mode 4 checks admission before each batch; the live App Server adapter samples available account rate-limit windows. Missing telemetry remains unknown and uses the configured concurrency cap. Human questions now store resume phase, choices and recommendation; answers are durable and idempotent. Only a paused READY task has a generic state transition back to READY.

`pnpm test`: 56/56 passing at this checkpoint. `pnpm typecheck` and `git diff --check`: passed. Tests include artifact version conflicts and blind filtering, context coalescing, independent ranking flags, playbook/evaluation partition isolation, stateless maintenance and stale publication, quota reset/staleness/reserve, and durable human answers.

## Still required for Milestone 7

- Workflow-specific resume for interrupted Mode 1–4 tasks and human answers from RUNNING/VERIFYING phases; safe reconciliation of uncertain external turns and worktrees.
- Automatic role-aware context-thread recycling with real App Server handoff generation, hysteresis and preservation of adversarial blindness.
- Context/resource advice at checkpoints, hard turn admission across all modes, account-level shared envelope, and workload-based initial scaling. Quota sampling currently gates Mode 4 only.
- Integration of artifact/context request, experience and playbook retrieval into role prompts and completion reports. The services exist but are not yet used automatically by all controllers. Calibrated feature weights and comparative ablations remain Milestone 10 work.
- Conservative selective invalidation evidence in Mode 2/3 and recursive integration. Current Mode 3 rechecks all earlier checkpoints, which is safe but costly.
- Janitor scheduling/refresh agent invocation, recovery after interrupted maintenance, and bounded repeat/duplicate request safeguards across thread generations.

Do not treat this checkpoint as a completed Milestone 7. Keep the working tree/revision recoverable and continue with these items before moving to Milestone 8.
