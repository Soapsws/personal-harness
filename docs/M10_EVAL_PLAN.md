# Milestone 10 evaluation protocol and readiness

Date: 2026-12-05; verification revision 2026-12-06. **Single-attempt live smoke tests have run; no scored comparison has run.** See [FILE_ACCESS_TEST_RESULTS_2026-12-06.md](FILE_ACCESS_TEST_RESULTS_2026-12-06.md). The owner subsequently authorized automated tests. These attempts establish specific file and orchestration behavior, not comparative effectiveness against vanilla Codex. A scored evaluation still needs a pinned task set and independent ground truth.

## First gate: prove the installed application works

Do this **before** the 5–10 task pilot. Model-performance comparisons are meaningless if the launcher, App Server connection, candidate handoff, or apply path fails. Use the application installed in `~/Applications`, not a development CLI or direct supervisor call. A passing controller unit test and a run labeled `SATISFIED` are insufficient.

1. **Freeze a disposable fixture.** Create a clean Git repository with `value.txt` containing `old\n`, one baseline commit, and an external verifier outside every agent-readable workspace. Record the exact tree hash, app commit/build ID, macOS version, model, permissions, and time/quota cap. Calibrate the verifier first: it must reject an unchanged file and a deliberately wrong value.
2. **Run one complete Mode 1 task from the installed interface.** Request exactly `new\n` in `value.txt`. Do not let the agent see the external verifier. Save the run ID and event sequence. The verifier checks the candidate commit's tree and diff independently of the app's `SATISFIED` label: only the intended file changed, its bytes are exact, and the original checkout still contains `old\n` before apply.
3. **Exercise the user gate.** Inspect the app's review screen, confirm the candidate, and apply. The verifier checks that the original checkout fast-forwarded to the reviewed commit and now contains `new\n`. Restart the app and confirm the same run, evidence, and applied state remain accessible. A missing event, mismatched commit, changed primary checkout before apply, or silent replay is a failure.
4. **Run negative controls.** A dirty primary checkout, a moved original `HEAD`, and a declined outside-file request must fail visibly without modifying the fixture. Record any external effect separately because worktree apply cannot undo it. Do not use personal files or real repositories.
5. **Expand only after the vertical slice passes.** Mode 2 must verify review against the exact final candidate and a repair after rejection. Mode 3 must show its blind tester cannot read candidate-only material, with a canary and an independently checked defect/repair event. Mode 4 must show dependent children and final integration on a disposable multi-file task. Then test one selected model-driven Mac MCP action; direct helper CLI success does not count as harness integration.

Use [FILE_ACCESS_TEST_PLAN.md](FILE_ACCESS_TEST_PLAN.md) for ordinary-folder, multi-root and permission-boundary cases. Mark each gate **PASS**, **FAIL**, **BLOCKED**, or **NOT RUN** with an artifact path. Do not promote a later mode on the strength of an earlier mode's mock. The owner can inspect the fixture, verifier, diff, and run transcript before accepting a pass. No new live gate is authorized by this document.

### Operational reliability rules

- Count each attempted installed-app run in the denominator. A crash, timeout, lost approval, missing trace, or unusable candidate is an operational failure. Do not silently retry it, change its budget, or omit it from the run sheet. A later retry is a new linked attempt.
- Separate **task correctness** (independent verifier), **workflow integrity** (candidate/apply/permissions), and **availability** (the task could be launched and completed). Report all three. A `SATISFIED` run that fails the verifier is a false acceptance; a correct patch the UI cannot apply is an operational failure.
- Preserve logs and original artifacts for both passing and failing attempts. Rebuild the fixture from its pinned tree for each attempt. Do not let the model read verifier code, expected patch, previous solution, or another arm's results.
- Check that the verifier can fail on a known-bad patch before trusting its passes. Keep the public smoke tests separate from held-out acceptance tests.

These rules adapt [FrontierHarness Eval's](https://frontierharness.org/) pinned-task, repeated-attempt, verifier-only scoring and explicit infrastructure-failure accounting; [OpenHands' benchmark runner](https://github.com/OpenHands/benchmarks/blob/main/benchmarks/swebench/README.md) applies candidate patches in a separate evaluator and grades the resulting test log; [SWE-bench's evaluation guide](https://www.swebench.com/SWE-bench/guides/evaluation/) distinguishes resolved, unresolved, empty-patch, error, and likely infrastructure outcomes. Our first gate is deliberately smaller: it establishes that this specific installed application can complete its own workflow before making comparative quality claims.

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
| Installed path | App build/commit, launch method, permission status, UI run ID and event sequence |
| Outcome | Candidate commit, held-out result, manual criterion, unresolved defects |
| External verdict | Verifier version, calibration result, fixture tree hash, raw pass/fail output |
| Failure class | Task incorrect, workflow-integrity failure, availability failure, contaminated, or unknown |
| Usage | Reported tokens/quota windows, wall time, human interventions, recovery |
| Integrity | Memory/playbook snapshot, evaluator isolation, contamination notes |

Stop a pilot attempt at its agreed cap and preserve its state; do not silently raise the budget. Publish aggregate results only after the evaluator has checked manifests, held-out tests and contamination notes. The current local fixture is safe to share, but no model transcript, private path, token, account ID or unsanitized trace should be included in publication.

## Current evidence and next gate

The core suite passed 97/97; typecheck, web build, tool-host smoke, and the macOS isolation canary passed. A bundled-service Mode 1 file edit, reviewed candidate, and explicit apply passed on a disposable fixture. A second Mode 1 attempt was started and applied through the bundled browser UI, with independent Git and byte verification. The native launcher was launched separately; a single continuous native-launcher → UI Run → UI Apply attempt was not performed, so the first gate remains incomplete. Mode 2's basic review passed; Mode 3 authored a passing system test and an invalid sandbox-dependent test, then paused without further useful tests; Mode 4 failed at integration after its children succeeded. The ledger fixture's two public tests pass, its generated Git checkout is clean, and the reported tree hash matches `git rev-parse HEAD^{tree}`. A second generated checkout produced the same tree hash `31f651198f20d2e2da75cc78ed476ee0ad134ada` despite a different commit hash. Milestone 8 synthetic service and browser performance profiles are in [M8_WORKING.md](M8_WORKING.md). A future scored pilot still needs agreed tasks, a budget, and independent held-out evaluation.
