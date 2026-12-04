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

See [docs/PROGRESS.md](docs/PROGRESS.md) for the validated checkpoint and next action.
