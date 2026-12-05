# personal-harness

An adaptive local Codex harness under construction. The authoritative design is [ADAPTIVE_HARNESS_CONTEXT.md](ADAPTIVE_HARNESS_CONTEXT.md).

Milestone 1 is an App Server integration spike. Run `pnpm spike probe` to inspect the local protocol and `pnpm spike smoke` for a bounded live exercise. Live execution uses the signed-in Codex CLI account and may consume plan quota. Results and disposable workspaces stay in `.local/`.

Milestone 2 adds a headless, mock-backed runtime. It does not execute user work with Codex yet. For a clean Git repository:

```sh
pnpm harness init --repo /absolute/path/to/repo --data-dir /absolute/path/to/data
pnpm harness mock-run --repo /absolute/path/to/repo --prompt-file /absolute/path/to/task.txt --key unique-request-key --data-dir /absolute/path/to/data
pnpm harness status --run RUN_ID --data-dir /absolute/path/to/data
pnpm harness events --project PROJECT_ID --data-dir /absolute/path/to/data
pnpm test
pnpm typecheck
```

The default data directory is `~/.local/share/personal-harness`, outside the project repository. The mock run creates a Git worktree there and leaves the primary checkout alone. Use a new `--key` for a new request; repeating a key returns the recorded run without replaying it. The `artifact` CLI command can publish immutable reference content, and `status`/`events` read persisted state.

Milestone 3 adds routing and Mode 1. `pnpm harness mode1-demo` runs a fixed mock edit; `pnpm harness mode1-run --live` uses the signed-in Codex App Server account for a real implementation request. Both take `--repo`, `--prompt-file`, `--key` and optional `--data-dir`; `--mode 1` is an explicit pre-execution owner override. A real run can consume Codex plan quota. The live path declines approval requests, makes a candidate commit in its isolated worktree and leaves the primary checkout unchanged.

Milestone 4 adds Mode 2. `pnpm harness mode2-demo` runs a fixed reject/repair/approve mock cycle; `pnpm harness mode2-run --live` invokes a separate independent reviewer on a committed candidate snapshot. The same options apply, with optional `--mode 2` override. The task is accepted only when the current candidate has worker checks, reviewer approval and no open findings.

Milestone 5 adds Mode 3. `pnpm harness mode3-run --live` starts worker-led exploration, checkpoint implementation and independent review, plus a baseline-blind adversarial tester. It requires macOS `sandbox-exec` read isolation and pauses if the canary fails. The same repo/prompt/key/data options apply, with optional `--mode 3`; `--energy-initial` and `--max-rounds` are experimental fixture controls. The final candidate needs current unit and system passes, no open defects and an exhausted energy ledger. See [docs/M5_MODE3.md](docs/M5_MODE3.md). Mode 4 remains future work.

See [docs/PROGRESS.md](docs/PROGRESS.md) for the validated checkpoint and next action.
