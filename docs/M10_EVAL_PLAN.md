# Milestone 10 evaluation protocol and readiness

Date: 2026-12-05. **Preparation only; no scored live comparison has run.** The owner requested no further live model runs yet. The mock tests establish infrastructure behavior, not the harness's effectiveness against vanilla Codex. Live evaluation requires a task set, independent ground truth and a later owner-approved model-use budget.

## Pilot design

Start with 5–10 tasks across multiple small repositories and all four modes. Before any run, freeze each task's prompt, initial Git tree, public setup instructions, ground-truth test bundle, model/configuration, permissions, wall-time and quota/token budgets, and feature flags. Assign a task ID and a versioned manifest. Build independent copies from the same tree for each arm. `pnpm eval:fixture --out PATH` creates a clean safe ledger example and prints its commit and tree hash; it is a demonstration baseline, not the full pilot.

Compare the harness with vanilla Codex and, where feasible, vanilla Codex plus equivalent persistent textual instructions. Record both normal operating behavior and matched compute budgets. Use the same starting tree and comparable initial context, environment and permissions. In every arm retain a run trace with task/agent IDs, chosen mode and scores, turns, quota/token samples when reported, wall time, human interventions, candidate commit and ground-truth result. Report missing usage as unknown, not zero. Do not infer exact monetary cost from quota percentages.

Score task success with tests held by an independent evaluator, plus manual acceptance criteria where tests cannot capture the request. Record unresolved defects, regressions, acceptance false positives/negatives, recovery success and compute per accepted task. Repeat stochastic tasks and report each attempt, aggregate counts and uncertainty. A 5–10 task pilot is exploratory and cannot establish general superiority.

## Isolation and contamination controls

Keep ground-truth tests outside agent-readable workspaces, ideally in an evaluator process or environment the agent cannot read. The fixture's public tests are smoke checks only. Freeze or partition experience and playbook snapshots by arm and task cutoff. A history-free baseline must have experience, playbook and learned ranking reads disabled. Never reuse solutions, scored test failures, task-specific feedback or janitor summaries from held-out work in a later scored attempt. Preserve the initial tree and manifest hash in each result. If any arm can read another arm's trace, test or learned artifact, mark the attempt contaminated and exclude it from primary quality claims; retain it in a disclosed appendix.

Use feature version records to ablate routing, energy policy, experience, playbook, scent trails, relevance feedback and optional sweeps one at a time. Compare fixed adversarial rounds/budget to energy accounting, and fixed mode assignment to routing. Capture retrieval omissions, stale artifacts, repeated defects, no-progress loops, reconsideration overhead and premature stops. Only run these extensions after the small pilot confirms the measurement path.

## Run sheet

For each attempt, record:

| Field | Required value |
|---|---|
| Identity | Task ID, arm, repetition, manifest version, feature configuration |
| Baseline | Repository URL or fixture ID, exact commit and tree hash |
| Limits | Model/configuration, sandbox/approval policy, time and compute budget |
| Outcome | Candidate commit, held-out result, manual criterion, unresolved defects |
| Usage | Reported tokens/quota windows, wall time, human interventions, recovery |
| Integrity | Memory/playbook snapshot, evaluator isolation, contamination notes |

Stop a pilot attempt at its agreed cap and preserve its state; do not silently raise the budget. Publish aggregate results only after the evaluator has checked manifests, held-out tests and contamination notes. The current local fixture is safe to share, but no model transcript, private path, token, account ID or unsanitized trace should be included in publication.

## Current evidence and next gate

The core suite passed 89/89 after the optional MCP adapter; typecheck and web build passed. The ledger fixture's two public tests pass, its generated Git checkout is clean, and the reported tree hash matches `git rev-parse HEAD^{tree}`. A second generated checkout produced the same tree hash `31f651198f20d2e2da75cc78ed476ee0ad134ada` despite a different commit hash. Milestone 8 synthetic service and browser performance profiles are in [M8_WORKING.md](M8_WORKING.md). The live comparison and combined terminal-to-live-implementation smoke are deferred under the owner's no-further-live-runs decision. A future pilot still needs agreed tasks, budget and independent held-out evaluation.
