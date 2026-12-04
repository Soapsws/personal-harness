# Owner decisions and clarifications

## 2026-12-04 — Verified defect resolution lowers adversarial energy

The owner clarified after Milestone 3 that resolving an adversary/tester-marked issue must reduce the tester's current energy so a fixed defect does not leave the score historically pessimistic. The authoritative specification now defines a one-time deduction of that defect's outstanding reward after independent recheck, with reinstatement if the same defect reopens. Discovery and resolution remain separate immutable ledger events. An unverified repair earns no deduction, and the regression pass used to verify the fix does not also earn a novelty deduction unless it proves a distinct, uncredited coverage objective.

This is a requirement for Milestone 5's energy ledger and tests. No energy implementation exists in Milestones 1–3, so those checkpoints do not need code changes. The unresolved hard-read-isolation concern for the blind tester remains separate.
