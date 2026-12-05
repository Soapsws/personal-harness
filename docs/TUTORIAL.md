# Personal Harness: user tutorial

## What this application is

Personal Harness is a local supervisor for Codex coding runs. You give it a Git repository and a task. It starts Codex roles, records what they do, and checks the result according to the mode you chose. Its own app launches a local service and opens the control screen in your browser. The browser is the interface; closing its tab does not stop a run.

It is **not currently connected to Codex Desktop**. It cannot read this Desktop chat, use Desktop's connected apps, or add controls to Desktop. An optional MCP bridge has been built and tested locally, but it has not been installed in Desktop. The application works independently through the local Codex App Server and your signed-in Codex account.

### Information it can use

| Source | What the harness uses |
| --- | --- |
| Registered Git repository | Files and Git history needed for the task. Coding happens in a separate harness-owned worktree. |
| Your task request | Instructions and acceptance criteria for the selected run. |
| Codex account | Live model turns through the local App Server, plus quota samples when the account reports them. Missing quota data appears as unknown. |
| Harness records | Past runs, events, reviews, tests, findings, artifacts, experience summaries, and adversarial playbook entries stored by this local supervisor. Some memory retrieval features are optional and off by default. |

It does not automatically import your Codex Desktop chats, arbitrary files outside the registered work context, or external app data. It does not push code to GitHub.

## Start with a mock run

This walkthrough uses no model and makes no code changes.

1. Open **Personal Harness.app** from your personal Applications folder. Its small native window starts the local service and opens the terminal in your default browser. If needed, click **Open Terminal** in that window.
2. Wait for **Connected** at the top of the browser page. This means the browser receives the service's event stream; it does not mean a task is running or that Codex Desktop is connected.
3. In **Projects**, enter the absolute path to the top level of a Git repository and click **Add**. Select the project in the list. The repository must be clean before a coding run; a mock run is useful for learning the screen.
4. Under **Conversations**, click **New**, or select an existing conversation. A conversation groups requests and replies. Selecting one also selects its latest linked run when present.
5. In **Conversation**, type a short request, leave the mode selector on **Mock**, and click **Run task**. The request is recorded as a run. Mock mode simulates completion; it does not implement your request.
6. Select the new entry under **Runs**. Look at **Graph**, **Events**, and **Inspector**. A mock run may say `SATISFIED` and show a task, agent, and events; that is proof that the local workflow completed, not proof that coding was done. **Diff** should have no candidate code change.

The owner has deferred further live model runs. The remaining live controls are documented below for when live use resumes; **Ask (live)** also consumes model usage even when the mode selector says Mock.

## Run a coding task when live use resumes

1. Select a clean registered repository and write a concrete request in **Conversation**. State the desired change and how it should be checked.
2. Choose a mode before clicking **Run task**. The selector is explicit: the interface does not automatically choose a mode for you.
3. Watch **Runs** for the current state. **Events** shows the detailed record. **Graph**, **Agents**, **Tests**, **Resources**, and **Inspector** show different views of the same run.
4. If the run pauses, open **Controls**, read the question, enter an answer, and click **Answer**. **Resume run** appears only at a supported safe resume point. A Mode 4 run may offer **Start Mode 4 recovery attempt** instead; this creates a linked new attempt.
5. When a run is `SATISFIED`, inspect **Diff** and any findings or test results. In **Controls**, **Review and apply** previews the candidate and asks for confirmation before fast-forwarding the original checkout. It works only when the checkout is clean, the candidate is available, and its commit descends from the checkout's current commit. Applying does not push to a remote.

### Modes

| Selector | Workflow | Use it for |
| --- | --- | --- |
| **Mock** | Records a simulated run without a model or code edit. | Learning the controls and checking the local service. |
| **Mode 1 · direct** | One worker implements and checks its own work. | Small, straightforward changes. |
| **Mode 2 · review** | A worker implements; a separate reviewer checks the exact candidate and can require repair. | Changes that benefit from independent review. |
| **Mode 3 · adversarial** | Adds exploration, checkpoints, code-aware reviews, and tests authored against a sealed baseline by an isolated tester. | Risky changes that warrant adversarial tests. Currently requires macOS isolation support. |
| **Mode 4 · composition** | Breaks a larger request into a dependency graph of separately routed child runs, then checks integration independently. | Broad work with distinct dependent parts. |

The mode changes the workflow and model use, not just the color of the run. Live runs consume account quota. A `SATISFIED` result means the selected workflow's acceptance gates passed; it is not a guarantee that the software is correct.

## Screen controls

The top row shows the selected project, **Connected** or **Offline**, **Maximize**, **Compact** or **Grid**, and **Reset**. **Maximize** expands the focused panel; **Restore** returns to the grid. **Compact** switches to a tabbed layout. **Reset** restores the default panel arrangement for the current screen width. The app saves panel placement on this device.

The second row opens, focuses, or closes panels. Click a panel name to focus it; clicking the focused name closes it. You can drag panel tabs and dividers to rearrange the workspace. Closing a panel does not cancel a task.

| Panel | What you can do there |
| --- | --- |
| **Projects** | Register a repository path; select a project, conversation, or run; start a new conversation. |
| **Conversation** | Read stored messages, write a request, select a mode, start a task, or use **Ask (live)** for a read-only Codex discussion. A paused discussion can show its question and **Resume discussion** control. |
| **Graph** | See a run's tasks and dependencies. Click a node for its scope, state, mode, dependencies, and candidate commit. Mode 4 nodes can open child runs; a child can return to its parent. Use the graph's zoom and fit controls. |
| **Events** | Read the event log for the selected run. Search event type, source, and payload text; filter by task, source, or type; click an event for its recorded payload. **Older** loads another page. Filters apply to the records currently loaded in the browser. |
| **Inspector** | Read the selected run's state, mode, counts, latest event, tasks, checkpoints, handoffs, and recorded agent evidence. Select an agent in **Agents** to show its details here. |
| **Agents** | Select a recorded role invocation to inspect its task, session, status, timing, checkpoints, and handoffs. This is an evidence view, not a full public model transcript. |
| **Resources** | Read reported quota samples and their trend, plus Mode 3 energy changes. `unknown` means the supervisor has no usable sample. |
| **Memory** | Search local artifacts, experience summaries, playbook entries, and maintenance batches. Click an artifact, then a version, to read its stored content and hash. Empty lists are normal before that kind of record exists. |
| **Tests** | Read recorded test outcomes and review findings for the selected run. A zero count means none were recorded; Mock and Mode 1 do not require the Mode 3 test suite. |
| **Controls** | Answer pending questions, resume or recover where supported, interrupt active work, cancel idle or paused work, record a proposed scope change, draft a linked follow-up, and review/apply an accepted candidate. Buttons appear only when valid for the selected run. |
| **Diff** | Read the candidate commit and its recorded patch when a candidate exists. A missing diff is expected for Mock or a run without a candidate. |

## Common states and decisions

- **Connected / Offline:** browser event-stream connection. If Offline persists, use **Open Terminal** from the launcher or restart the app.
- **RUNNING / VERIFYING:** the selected run is still working or checking its result. You may close the browser and return later.
- **AWAITING_USER:** open **Controls** and read the pending question. Answering alone may not resume a run; use the offered resume or recovery button.
- **SATISFIED:** the selected workflow accepted its candidate. Inspect **Diff** before applying. In Mock, this only means the demonstration finished.
- **FAILED / INTERRUPTED / CANCELLED:** the run did not produce an accepted result. Its record remains available for inspection. Some interrupted work requires a new attempt or reconciliation.

**Interrupt active run** requests a stop and retains the isolated worktree for inspection. **Cancel paused run** applies only to an idle or paused run. A scope change recorded in **Controls** does not rewrite a running request: **Draft new task from change** copies it into the Conversation composer as a linked follow-up for you to review and launch.

## Close the application

Use **Stop and Quit** in the native Personal Harness window to stop the local supervisor. Closing only the browser tab or the native window leaves the service running. Run history is stored locally and survives a restart; unfinished work may need recovery after a restart.

## Current limits

The installed app's mock path has been checked. Individual live Mode 1–4 controller paths have been exercised in development, but a full coding task launched from the installed app has not been verified. The optional Desktop MCP bridge is not installed or verified in Desktop. There has been no scored comparison against ordinary Codex, so claims of better quality or efficiency would be premature. Live model runs remain deferred by the owner's current instruction.

For implementation evidence and technical limits, see [Progress](PROGRESS.md), [terminal validation](M8_WORKING.md), [Desktop adapter status](M9_WORKING.md), and [evaluation readiness](M10_EVAL_PLAN.md).
