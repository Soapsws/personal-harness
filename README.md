# personal-harness

An adaptive local Codex harness under construction. The authoritative design is [ADAPTIVE_HARNESS_CONTEXT.md](ADAPTIVE_HARNESS_CONTEXT.md).

Milestone 1 is an App Server integration spike. Run `pnpm spike probe` to inspect the local protocol and `pnpm spike smoke` for a bounded live exercise. Live execution uses the signed-in Codex CLI account and may consume plan quota. Results and disposable workspaces stay in `.local/`. Run `pnpm test` for the fake-server protocol checks.

See [docs/PROGRESS.md](docs/PROGRESS.md) for the validated checkpoint and next action.
