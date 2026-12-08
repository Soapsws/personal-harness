# personal-harness

A local supervisor for Codex coding runs. It registers a folder or Git repository, runs work in isolated Git worktrees, records decisions and evidence, and leaves accepted code separate until you review and apply it. Two registered repositories can be combined into one candidate workspace. Its macOS launcher starts a local service and opens the control screen in your browser.

Live runs use your signed-in Codex account through a local App Server process. The harness reads available models, account usage and installed callable apps from that process. Its projects, folders, and conversations are local records; they do not import Codex Desktop chats or sidebar organization. The optional stdio MCP adapter has not been installed or invoked in Desktop.

For a walkthrough of the installed app and every control, read the [user tutorial](docs/TUTORIAL.md). The later-stage [performance telemetry plan](docs/PERFORMANCE_TELEMETRY_PLAN.md) covers benchmark measurements and notification summaries. The design and acceptance criteria are in [ADAPTIVE_HARNESS_CONTEXT.md](ADAPTIVE_HARNESS_CONTEXT.md); implementation status and open limits are in [docs/PROGRESS.md](docs/PROGRESS.md).

## What works now

- **Mock:** a no-model run that demonstrates project selection, events, graph, inspection, and persistence. It does not implement the request.
- **Mode 1 · direct:** one Codex worker implements and checks a candidate.
- **Mode 2 · review:** a separate reviewer checks the worker's candidate and can require repair.
- **Mode 3 · adversarial:** baseline exploration, checkpoints, independent reviews, and tests from an isolated blind tester. The blind tester requires macOS `sandbox-exec` and a passing isolation canary.
- **Mode 4 · composition:** a dependency graph of separately routed child runs and an independently checked integration result.
- **Terminal controls:** conversations, local project and conversation folders, a directory browser, project instructions, model and reasoning selectors, image and text attachments, approval requests, installed app selection, account quota, live read-only Ask, a read-only task proposal with mode choice and feedback revisions, explicit task confirmation, run graph, event history, agents, memory, task-linked tests and findings, interruption, safe resume or recovery where supported, candidate diff, and a separately confirmed apply action.
- **Optional external tools:** the Settings panel can attach a pinned isolated Playwright browser, Roblox Studio's built-in MCP server, or a pinned Open Computer Use Mac helper to the next Ask or implementation worker. Each has a no-model **Check** action. Routing, review, and blind-test roles receive no selected MCP tools.

The individual live Mode 1–4 controller paths have been exercised in development; fresh disposable Mode 3 and Mode 4 runs also reached `SATISFIED`. A model-driven browser turn navigated, clicked, and verified a disposable page; another turn listed open Roblox Studio instances. Selected external MCP calls can request approval in Conversation. The Mac helper reports Accessibility and Screen Recording granted and has completed direct and model-driven actions on disposable targets. Each local conversation now resumes one App Server thread for Ask; coding roles remain in separate threads and do not inherit earlier chat messages automatically. Interactive connector prompts other than MCP tool approval, arbitrary binary file attachments, and general Desktop browser or computer-use parity are not supported. Coding-run command escalations outside the candidate worktree are declined because they bypass review and Apply. External MCP actions can affect apps outside the Git worktree. A continuous native-launcher → UI Run → UI Apply trial remains untested. No scored comparison against ordinary Codex has run.

## Install and check

Building from source requires Node.js 24 or later, pnpm, and Git. Live runs require a signed-in Codex account. Opening the installed macOS app does not require pnpm. Mock checks do not call a model.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm web:build
```

The suite uses temporary folders, Git repositories, and mock backends. A live run consumes account quota. Candidate files are applied to an original checkout only after a separate confirmed Apply action.

`pnpm tools:check` connects the configured external MCP servers without a model turn. It verifies that an unselected role has no MCP tools, checks each installed server, and makes only read-only browser/Studio discovery calls. It does not grant macOS permissions or perform a Mac GUI action; those were verified separately with the standalone helper.

## Standalone terminal

On this Mac, open `Personal Harness.app` from your personal Applications folder. It starts the local supervisor and opens the terminal in your browser. [Launcher details](docs/APP_LAUNCHER.md) describe data storage, shutdown and the local build.

For development from a checkout, the equivalent command is:

```sh
pnpm start
```

If starting from source, open the one-time loopback URL printed by the service. In the installed app, the launcher opens it for you. Register the absolute path to a folder or Git repository, create or choose a conversation, and enter a request. For live work, click **Plan task**; the read-only context agent inspects the selected directory and proposes a mode and steps. Challenge it through **Revise**, then click **Confirm task and run** to authorize coding. The API requires that current proposal and confirmation for a live run. **Mock demo** is a no-model first check. The **Files** panel shows the selected directory and lets you open or download files, including generated images, without attaching them to chat. A plain folder receives local Git history and a `.git` pointer. To edit two repositories in one candidate, register both and use **Project setup → Combine**. Source checkouts must be clean for a coding run. The service binds `127.0.0.1`, requires a per-process token, and keeps working if the browser tab closes. A restart preserves durable data but interrupts unfinished work for recovery. Source runs default to `~/.local/share/personal-harness`; the installed app stores state in `~/Library/Application Support/Personal Harness`.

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
