# Implementation sequence

The authoritative requirements and ten gates are in [the specification](../ADAPTIVE_HARNESS_CONTEXT.md), especially §§13 and 15. Build only the next authorized milestone. Each gate requires executable evidence, a recoverable commit, and an updated [progress record](PROGRESS.md).

1. App Server integration spike and capability matrix; stop for owner review.
2. Durable mock-backed runtime, state machine, storage, CLI, and events.
3. Mode 1 and pre-execution router.
4. Mode 2 independent review and repair loop.
5. Mode 3 exploration, checkpoints, blind adversary, energy, and evidence gates, including verified-resolution deductions and regression reopening under the owner's [clarification](DECISIONS.md).
6. Mode 4 recursive DAG and optional sweeps.
7. Memory, resource policies, experience/playbook, and janitor.
8. Standalone terminal and local API.
9. Optional Desktop MCP/notifications.
10. Evaluation and publication readiness.

Experimental policies remain independently switchable. Do not substitute a prompt for scheduler enforcement. The initial spike client is a disposable probe, not the production backend.
