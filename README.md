# personal-harness

A local supervisor for Codex coding runs. It reads a registered Git repository, runs work in isolated Git worktrees, records the decisions and evidence, and leaves accepted code separate until you review and apply it. Its macOS launcher starts a local service and opens the control screen in your browser.

Live runs use your signed-in Codex account through a local App Server process. The harness reads available models, account usage and installed callable apps from that process. Its projects, folders, and conversations are local records; they do not import Codex Desktop chats or sidebar organization. The optional stdio MCP adapter has not been installed or invoked in Desktop.

For a walkthrough of the installed app and every control, read the [user tutorial](docs/TUTORIAL.md). The design and acceptance criteria are in [ADAPTIVE_HARNESS_CONTEXT.md](ADAPTIVE_HARNESS_CONTEXT.md); implementation status and open limits are in [docs/PROGRESS.md](docs/PROGRESS.md).

## What works now

- **Mock:** a no-model run that demonstrates project selection, events, graph, inspection, and persistence. It does not implement the request.
- **Mode 1 · direct:** one Codex worker implements and checks a candidate.
- **Mode 2 · review:** a separate reviewer checks the worker's candidate and can require repair.
- **Mode 3 · adversarial:** baseline exploration, checkpoints, independent reviews, and tests from an isolated blind tester. The blind tester requires macOS `sandbox-exec` and a passing isolation canary.
- **Mode 4 · composition:** a dependency graph of separately routed child runs and an independently checked integration result.
- **Terminal controls:** conversations, local project and conversation folders, project instructions, model and reasoning selectors, image and text attachments, approval requests, installed app selection, account usage, live read-only Ask, run graph, event history, agents, resources, memory, tests, findings, interruption, safe resume or recovery where supported, candidate diff, and a separately confirmed apply action.
- **Optional external tools:** the Runtime panel can attach a pinned isolated Playwright browser, Roblox Studio's built-in MCP server, or a pinned Open Computer Use Mac helper to the next Ask or implementation worker. Each has a no-model **Check** action. Routing, review, and blind-test roles receive no selected MCP tools.

The individual live Mode 1–4 controller paths have been exercised in development. A model-driven browser turn navigated, clicked, and verified a disposable page; another turn listed open Roblox Studio instances. Selected external MCP calls can request approval in the Runtime panel. The standalone Mac helper now reports Accessibility and Screen Recording granted; its direct CLI observed Finder and sent a reversible Calculator key. A model-driven Mac turn from Personal Harness remains unverified. The local conversation groups requests; coding roles do not inherit earlier chat messages automatically. Interactive connector prompts other than MCP tool approval, arbitrary binary file attachments, and general Desktop browser or computer-use parity are not supported. The default worker sandbox is its Git worktree; optional user approvals can expand file or network access. External tool actions can affect apps outside the Git worktree. A complete coding task launched from the installed app has not been verified. No scored comparison against ordinary Codex has run.

## Install and check

Building from source requires Node.js 24 or later, pnpm, and Git. Live runs require a signed-in Codex account. Opening the installed macOS app does not require pnpm. Mock checks do not call a model.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm web:build
```

The suite uses temporary Git repositories and mock backends. A live run consumes account quota. No code is applied to a primary checkout without a separate confirmed apply action.

`pnpm tools:check` connects the configured external MCP servers without a model turn. It verifies that an unselected role has no MCP tools, checks each installed server, and makes only read-only browser/Studio discovery calls. It does not grant macOS permissions or perform a Mac GUI action; those were verified separately with the standalone helper.

## Standalone terminal

On this Mac, open `Personal Harness.app` from your personal Applications folder. It starts the local supervisor and opens the terminal in your browser. [Launcher details](docs/APP_LAUNCHER.md) describe data storage, shutdown and the local build.

For development from a checkout, the equivalent command is:

```sh
pnpm start
```

If starting from source, open the one-time loopback URL printed by the service. In the installed app, the launcher opens it for you. Register the absolute path to a Git repository's top level, create or choose a conversation, and select an explicit mode before **Run task**. The primary checkout must be clean for a coding run. For a no-model first check, leave **Mock** selected. **Ask (live)** and Modes 1–4 use the signed-in Codex account, so leave them unused while live runs are deferred. The service binds `127.0.0.1`, requires a per-process token, and keeps working if the browser tab closes. A restart preserves durable data but interrupts unfinished work for recovery. Source runs default to `~/.local/share/personal-harness`; the installed app stores state in `~/Library/Application Support/Personal Harness`.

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

`pnpm eval:fixture --out .local/eval-ledger` creates a clean Git example from [examples/ledger](examples/ledger) and prints the commit and tree hash. Its public tests are infrastructure checks, not held-out task scoring. The [evaluation protocol](docs/M10_EVAL_PLAN.md) now starts with an installed-app, independently verified Mode 1 vertical slice before matched baselines, held-out scoring, and feature ablations. That slice and the scored live comparisons have not run.

See [Milestone 8 evidence](docs/M8_WORKING.md) for terminal/browser validation and measured synthetic throughput. A combined terminal-to-live-implementation smoke, browser process CPU/total memory, actual Desktop MCP invocation, and live quality comparisons remain unverified. No external notification channel is configured.
