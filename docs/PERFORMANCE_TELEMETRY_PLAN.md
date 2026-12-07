# Performance telemetry and benchmark notifications

Status: design proposal. No end-to-end benchmark or notification delivery is implemented by this document.

## Goal

Show how long a run took, which resources it used, and what evidence supports those numbers. A completion or failure notification should point to the run and include a compact measurement summary. The detailed trace belongs in the app, where it can be compared with other runs.

## Measurements to collect

| Measure | Scope | Required provenance |
| --- | --- | --- |
| Wall time | Run and each phase: planning, routing, worker, review, tests, Apply | Monotonic start/end clock; mark interrupted or incomplete spans. |
| Model tokens | Each App Server turn, role, and run total where available | Backend usage report and model ID; distinguish reported, estimated, and missing. |
| Quota left | Account windows sampled around the run | Source window ID, sample time, reset time; never present it as exact run cost. |
| CPU time and peak memory | Supervisor, App Server child, worker/test subprocesses | Process ID and parentage, sample interval, platform, peak vs final value. |
| Disk and file activity | Candidate workspace and subprocesses | Bytes read/written where measurable; count source files and candidate diff separately. |
| Test and review time | Individual checks and review rounds | Test command/check ID, result, duration, candidate commit. |
| External tool time | Browser, Studio, and Mac helper calls | Tool name, invocation ID, elapsed time; state when the external service does not report usage. |

Do not add child process totals to parent totals without checking for overlap. Record a measurement as `unknown` when the platform or backend does not expose it. A zero is a measured zero.

## Notification shape

One notification per meaningful run transition: waiting for user, completed, failed, or interrupted. Include run ID, project name, result, wall time, reported model tokens if available, peak measured memory, and the most relevant next action. The notification opens the run's Inspector/Resources view. Show a small provenance marker so sampled, backend-reported, and unavailable figures are distinguishable. Do not put raw JSON or a full event log in the notification.

## Benchmark sequence

1. **Instrument without scoring.** Add monotonic spans and sampled process metrics. Check the overhead against an uninstrumented fixture.
2. **Verify attribution.** Run controlled Mock, Mode 1, and multi-role fixtures. Reconcile per-turn token totals, subprocess trees, and interruptions. Preserve raw measurements for audit.
3. **Microbenchmarks.** Measure routing, database operations, event streaming, UI rendering, workspace creation, and Apply with stable fixtures. Report median, spread, machine, and sample count.
4. **End-to-end benchmarks.** Use a task corpus with independent correctness checks and matched baseline runs. Report quality alongside time and resource use; faster failed tasks are not wins.
5. **Notifications and comparisons.** Only after attribution is trusted, add compact notification summaries and per-run comparison views.

This is a later-stage feature. The current quota display and event timestamps are useful evidence, but they are not a profiler or a reliable per-run cost measurement.
