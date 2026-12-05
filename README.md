# personal-harness

A local adaptive Codex supervisor with four execution modes, durable evidence, a standalone terminal, and an optional stdio MCP adapter. The design and acceptance criteria are in [ADAPTIVE_HARNESS_CONTEXT.md](ADAPTIVE_HARNESS_CONTEXT.md); implementation status and open limits are in [docs/PROGRESS.md](docs/PROGRESS.md).

For a walkthrough of the installed app and every control, read the [user tutorial](docs/TUTORIAL.md).

## Install and check

Use Node.js 24 or later, pnpm, Git, and a signed-in Codex CLI account for live runs. Mock checks do not call a model. Mode 3's blind adversary currently requires macOS `sandbox-exec`; its canary fails closed if isolation cannot be established.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm web:build
```

The suite uses temporary Git repositories and mock backends. A live run consumes account quota. No code is applied to a primary checkout without a separate confirmed apply action.

## Standalone terminal

On this Mac, open `Personal Harness.app` from your personal Applications folder. It starts the local supervisor and opens the terminal in your browser. [Launcher details](docs/APP_LAUNCHER.md) describe data storage, shutdown and the local build.

For development from a checkout, the equivalent command is:

```sh
pnpm start
```

Open the one-time loopback URL printed by the service. Register a clean Git repository path, create or choose a conversation, and select an explicit mode before `Run task`. For a no-model first check, leave **Mock demonstration** selected. The mock records a completed run and evidence, but does not perform the requested coding work. `Ask (live)` and Modes 1–4 use the signed-in Codex account, so leave them unused while live runs are deferred. The service binds `127.0.0.1`, requires a per-process token, and keeps work running if a browser panel closes. A restart preserves durable data but interrupts unfinished work for recovery. The default data directory is `~/.local/share/personal-harness`.

For a separate local data directory or port, use `pnpm serve --data-dir PATH --port PORT` after `pnpm web:build`.

Accepted candidate commits stay in isolated worktrees. The terminal's apply preview checks the primary checkout and asks for a separate confirmation before fast-forwarding it. A proposed scope change creates a linked follow-up draft; it does not rewrite an active request.

## CLI and optional MCP

The headless CLI remains available. For a controlled mock run:

```sh
pnpm harness init --repo /absolute/path/to/clean-repo --data-dir .local/cli
pnpm harness mock-run --repo /absolute/path/to/clean-repo --prompt-file /absolute/path/to/task.txt --key unique-key --data-dir .local/cli
pnpm harness status --run RUN_ID --data-dir .local/cli
pnpm harness events --project PROJECT_ID --data-dir .local/cli
```

CLI live commands include `mode1-run`, `mode2-run`, `mode3-run` and `mode4-run` with `--live`; use `pnpm harness` for exact options. One supervisor owns a data directory at a time. The optional [MCP adapter](docs/M9_WORKING.md) connects to the already running terminal service; it never starts another scheduler. It is not yet installed or verified in Desktop.

## Evaluation fixture and limits

`pnpm eval:fixture --out .local/eval-ledger` creates a clean Git example from [examples/ledger](examples/ledger) and prints the commit and tree hash. Its public tests are infrastructure checks, not held-out task scoring. The [evaluation protocol](docs/M10_EVAL_PLAN.md) specifies matched baselines, independent ground truth, feature isolation and contamination reporting. Scored live comparisons have not run.

See [Milestone 8 evidence](docs/M8_WORKING.md) for terminal/browser validation and measured synthetic throughput. A combined terminal-to-live-implementation smoke, browser process CPU/total memory, actual Desktop MCP invocation, and live quality comparisons remain unverified. No external notification channel is configured.
