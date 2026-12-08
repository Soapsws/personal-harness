# Personal Harness: stable guide and change boundary

**Reading copy of [the full tutorial](TUTORIAL.md), 2026-12-05.** Read this now to learn the harness while external tool integration is being validated. This document separates the current application's established controls and workflow rules from capabilities and instructions that may change. It does not claim that every live path has been tested from the installed app.

## What “stable” means here

The **stable core** below describes the current implementation and the workflow we intend to preserve while validating tools. A stable rule is a useful operating contract, not a promise that a live model will succeed, that a third-party tool will work, or that the interface will keep the same button positions. **Mock and local protocol checks support the current controls. A model-driven browser fixture action and read-only Studio discovery passed; a full live coding task from the installed app and a Mac GUI action remain unverified.** When an operation can affect the original checkout or another app, inspect its actual confirmation and evidence before acting.

The **change boundary** at the end identifies tutorial areas likely to need more instructions or revised claims after real browser, Roblox Studio, and macOS actions are tested. Office tools remain research candidates. It also names changes that would require an explicit product decision rather than being implied by tool installation.

## Stable core: learn and use this now

### 1. Application and data model

Personal Harness is the owner's chat and control interface. Its local supervisor starts its own Codex App Server process for live turns, records events and evidence, and applies workflow gates. Its projects and conversations are **local Personal Harness records**, separate from Codex Desktop's sidebar and chats. The optional reverse MCP adapter does not make Desktop the harness's execution host. The application does not automatically gain Desktop's tool host or computer-use permissions.

The macOS launcher starts a loopback service and opens its browser control screen. **Connected** reports the screen's event-stream connection to that service; it does not report model availability, quota, or a running task. Closing the browser tab leaves the supervisor running. The native launcher's **Stop and Quit** ends it.

Keep these five objects distinct:

| Object | Stable meaning |
| --- | --- |
| **Project** | A registered Git repository or ordinary directory, used as the source for a run. Ordinary directories receive local Git history. A project folder and display name organize its harness record; they do not move Git files. |
| **Conversation** | A local group of requests and discussion messages for a project. Its Ask turns resume a persistent App Server thread; implementation roles use separate threads. |
| **Run** | One attempt to fulfill a request under a selected mode, with state and recorded evidence. A follow-up or recovery can create another attempt. |
| **Task** | A unit of work in a run. Mode 4 can create dependent tasks and linked child runs. |
| **Candidate** | A commit produced in an isolated worktree. It does not change the original checkout until an accepted apply operation. |

An **agent** is a recorded role invocation, such as worker or reviewer. An **event** is a timestamped record. **Evidence** includes checkpoints, tests, findings, reviews, and artifacts. An agent record is not a complete Desktop transcript. A Mock run records these objects without implementing the typed request.

**Supervisor** is the local Personal Harness coordinator; its stored event source is `engine`. **Codex backend** means the separate App Server/model side, represented by `codex` events. `human` records your action and `mock` records the demo simulator. A **run** is an attempt, a **task** is a work unit, a **candidate/worktree** is proposed code in an isolated copy, and the **primary checkout/source root** is your original registered directory. The [full mapping](TUTORIAL.md#plain-terms-and-stored-labels) is in the tutorial.

### 2. Safe first exercise: one Mock run

1. In **Projects**, select a registered repository, or use **Browse…** to choose a folder and then **Add**. You can still type its absolute path. The current run path requires a clean original checkout because it creates a separate worktree.
2. Create or select a **Conversation**. Type a harmless demonstration request in **Request**.
3. Click **Mock demo**. **Ask (live)** and **Plan task** use a model; they are not part of this exercise.
4. Select the resulting run under **Runs**. A completed mock should read `SATISFIED`. This means the simulation finished; it says nothing about code correctness.
5. In **Inspector**, check state, protocol, tasks, agents, tests, and findings. In **Events**, follow the ordered records and inspect a row's payload. In **Graph**, select the task. In **Agents**, select its invocation and return to Inspector for detail. In **Diff**, expect no candidate patch.

This request → event → task → agent → result reading sequence remains useful for live runs. A single-node graph and zero test count are normal for Mock.

### 3. Selection and layout

Graph, Inspector, Agents, and Diff describe the **selected project and run**. An empty panel can simply mean no run is selected. Selecting a conversation selects its latest linked run when one exists; selecting an individual run sets the evidence context. Clicking an event reveals that event but does not change which run is selected.

The panel row opens, focuses, or closes panels. Closing a panel does **not** cancel a run. Panel tabs and dividers can be rearranged; the layout is stored on the device. **Maximize/Restore**, **Compact/Grid**, and **Reset** change the view, not the run record. The exact panel arrangement and labels may evolve; use the meanings above.

### 4. Requests, discussion, and runtime choices

**Ask (live)** starts a read-only discussion. **Plan task** asks a read-only context agent to inspect the directory, select a live mode, and propose steps before coding. You can send feedback through **Revise** repeatedly. **Confirm task and run** starts the proposed mode for the exact request and current revision. **Mock demo** starts a no-model simulation directly. A conversation can hold multiple requests and runs.

Ask turns in one Personal Harness conversation share a persistent App Server thread, including across supervisor restarts. Each turn can use its selected model, reasoning effort, permissions, and external tools. A chat created before this change resumes its latest completed Ask thread; messages older than the previous eight-message shortcut may be absent from that thread. A coding run starts new role threads for its current request; it does **not** automatically inherit earlier chat messages. Put requirements needed by a new run in that request or in project instructions. An active discussion can be interrupted. A paused discussion can display a question and **Resume discussion**.

**Settings** choices are saved per selected project and apply to the *next* Ask or proposal, not to one already active. A live run uses the settings saved with its proposal. Model and reasoning selectors reflect what the signed-in App Server currently reports; **Account default** and **Model default** defer those choices to Codex. Account quota is shown as percent left, and quota/usage remain account-level data rather than exact per-run cost; `unknown` is not zero. The request stores launch choices and the project-instruction snapshot for later inspection and supported resume. Tool-specific choices and permission prompts are in the change boundary below.

**Attachments** currently accept up to four PNG/JPEG/WebP images (3 MB each) or UTF-8 text files (256 KB each), scoped to the project and stored in private harness data. The selected model must support image input. Mock stores attachment IDs without sending contents to a model. Arbitrary binary documents, video, and audio are not direct attachments in the current UI. Tool integration may add ways to work with those files without making them composer attachments.

**Project setup** can name a project, assign it to a local folder, and save project instructions for future turns. Conversation folders organize harness chats and can be changed without moving Git files or Desktop chats. Existing runs retain their launch snapshot. Current UI presents one visible folder level even though the database supports nested parents.

### 5. Modes and evidence gates

Select a mode before launching a run. The current UI requires explicit choice:

| Mode | Current workflow rule |
| --- | --- |
| **Mock** | Simulates a completed task and records a run; no model or source edit. |
| **Mode 1 · direct** | One worker implements and checks its own candidate; the supervisor validates its report and snapshot. |
| **Mode 2 · review** | A separate reviewer checks the exact worker candidate and can require a repair. |
| **Mode 3 · adversarial** | Adds baseline exploration, checkpoints, code-aware review, and an implementation-blind tester. The tester must remain isolated from the new implementation. |
| **Mode 4 · composition** | Decomposes work into dependent child runs and checks a combined integration result. |

The modes describe **gates**, not guaranteed correctness or a measured performance ranking. More gates generally use more model work. If the blind-test boundary cannot be established, the run must pause rather than treat a prompt instruction as isolation. Existing canary evidence is limited; attaching broad external tools requires a new isolation test. Mode 4 recovery and automated repair cover only supported states.

Run and task state names to recognize are `CREATED`, `ROUTING`, `READY`, `RUNNING`, `VERIFYING`, `AWAITING_USER`, `SATISFIED`, `FAILED`, `INTERRUPTED`, and `CANCELLED`. `SATISFIED` means that mode's recorded gates passed; it is not a guarantee of correctness. Mock `SATISFIED` means only that the simulation finished.

### 6. Read the evidence, then decide

| Panel | Stable question | Reading limit |
| --- | --- | --- |
| **Events** | What happened, in what order? | Search and filters act on records currently loaded in the browser; **Older** loads earlier pages. |
| **Inspector** | What is the selected run's summary and recorded evidence? | Zero counts mean no corresponding record, not a hidden success. |
| **Graph** | Which tasks and dependencies belong to this run? | A node may open a linked child run; hiding dependents changes the view only. |
| **Agents** | Which role invocations ran and with what status? | It is not a complete Codex transcript. |
| **Inspector → Tasks and checks** | Which test outcomes and review findings were recorded? | Each result sits beneath its task; tests show candidate commits when recorded. |
| **Settings** | What account quota remains, and which project defaults will the next request use? | Account quota is not run token consumption. |
| **Memory** | Which project-scoped artifacts, experience, playbooks, and maintenance records exist? | A stored record was not necessarily supplied to the current worker. |
| **Diff** | What patch belongs to the candidate commit? | Mock or failed runs may have none; very large diffs can be truncated. |

For a Mode 2 repair, verify that approval refers to the **final candidate**. For a Mode 3 defect, read the test and review evidence together: verified resolution reduces its outstanding energy contribution while the discovery event remains in history. For Mode 4, inspect children and the integration node, not only the parent's summary. Memory retrieval and learning features can be off by default; the blind tester's baseline access remains restricted.

### 7. Pauses, recovery, and applying code

**Conversation** shows actions valid for the selected run. Answer a recorded question, then use **Resume run** when offered. A Mode 4 recovery button starts a **new linked attempt** and keeps the failed or interrupted original. **Interrupt run** requests a stop and retains evidence; **Cancel run** applies to idle or paused work. A proposed scope change records a follow-up; it does not rewrite the original request. Some pause points cannot safely resume automatically.

For a live `SATISFIED` run, inspect **Inspector** task checks, **Events**, and **Diff** before applying. A candidate remains in its worktree until **Apply candidate** in Diff succeeds. The confirmation should identify the expected before/after commits and files. Apply uses a checked Git fast-forward; dirty or moved source state can block it. Apply does **not** push to GitHub. Mock has no candidate to apply. A user-approved external action may have effects outside the worktree that Git apply cannot undo; inspect the action before allowing it.

### 8. Troubleshooting rules that remain useful

- **Connected** with no activity means the browser/service link is healthy; inspect run state and Events.
- **Offline** means the browser lost that link; reopen the screen or restart the launcher if needed.
- A disabled **Plan task** may mean no project, an empty request, or a pending submission. A live run also requires an unconsumed proposal for the current request.
- An empty Graph/Inspector/Agents view may mean no run is selected or that the selected run has no records of that kind.
- `AWAITING_USER` means a recorded question or resource pause; inspect Conversation.
- `unknown` resource data and `0` recorded tests are literal evidence limits, not success claims.
- An unavailable apply action requires reading its stated precondition and checking the candidate and Git state.
- Closing the browser during work does not end the local supervisor; an interrupted in-memory turn after service shutdown may need recovery.

## Control reference: what each part of the screen does

This is a reference for the **current** interface. A control's exact wording or location may change during tool integration; the object or action it represents is the part to learn.

### Launcher and top bar

| Control or indicator | Current meaning | What it does not mean |
| --- | --- | --- |
| **Open Terminal** in the native launcher | Opens the local control screen in your default browser. | Does not launch a new Codex task. |
| **Stop and Quit** | Stops the supervisor process and closes the launcher. | Does not delete past runs or undo a candidate. Active work may need recovery after an abrupt stop. |
| **Connected / Offline** | Whether the browser has its live event connection to the local supervisor. | Does not certify that Codex, any MCP tool, or an external app is usable. |
| **Maximize / Restore** | Enlarges or restores the focused panel. | Does not change task state. |
| **Compact / Grid** | Switches between a tab-oriented compact layout and a multi-pane arrangement. | Does not change which workflow mode a run used. |
| **Reset** | Restores the default panel layout for the current screen width. | Does not erase records or reset a failed run. |

### Projects panel and conversation composer

| Control | Current effect | Important detail |
| --- | --- | --- |
| **Repository path → Add** | Registers a Git repository by absolute top-level path. | Registration is local metadata; it is not a Git clone or a Desktop sidebar import. |
| **Project row** | Selects that project and its related conversations/runs. | A selected project is the source context for new requests. |
| **New** under Conversations | Creates a conversation in the selected project. | Later Ask turns share its persistent App Server thread. |
| **Conversation row** | Selects that conversation and its latest linked run, when present. | You can override run selection by clicking another run. |
| **Run row** | Selects that attempt for Graph, Events, Inspector, and other evidence views. | Clicking a run does not resume or rerun it. |
| **Request** | Holds the next Ask prompt or task request. | A blank request cannot be submitted. Earlier chat context is limited as explained above. |
| **Ask (live)** | Starts a read-only discussion turn. | It uses a model. |
| **Plan task** | Produces a read-only proposal with a selected mode, steps, and uncertainties. | It does not create a coding run. |
| **Revise** | Sends feedback to the planning thread and increments the proposal revision. | It does not start a coding run. |
| **Confirm task and run** | Starts a run for the exact request and current proposal revision. | The launch response can precede completion; inspect run state afterward. |
| **Mock demo** | Starts a no-model simulated run. | It does not edit source files. |
| **Attach image or text file** | Adds a supported file to the next submission. | It does not add that file to the Git repository. |

The current **Projects** organization controls can create project folders, set a project display name, move a project, save project instructions, create conversation folders, rename a chat, and move a chat. **No folder** removes a local grouping. A folder is a UI/data organization object; it does not become a Git directory or a Codex Desktop project. Current screen controls show one visible folder level.

**Files** shows the selected project's absolute root and its files. Browse folders, refresh after changes, open a local file in the browser, download a copy, or copy an absolute path. PNG/JPEG/WebP/GIF can open inline without passing through the conversation. The browser file endpoint stays inside the selected root, including for symlinks, and limits served files to 20 MB. Switch Files to **Selected run workspace** to inspect generated candidate files before Apply; **Project** shows the original directory. The directory browser is read-only.

### Settings panel, setting by setting

| Setting | What is currently stored or applied | What you should check |
| --- | --- | --- |
| **Model** | A model reported by the signed-in Codex App Server, or **Account default**. | Available models can change; confirm the next request's summary. |
| **Reasoning** | An effort supported by the selected model, or **Model default**. Changing model clears an incompatible effort choice. | Do not infer effort from the name of a previous run; read its launch snapshot. |
| **Approvals: Decline requests** | Automatically declines eligible worker command/file/additional-permission requests. | A declined action can prevent task completion; read the resulting event and state. |
| **Approvals: Ask me** | Shows eligible implementation-worker requests in Conversation. **Allow once** or **Decline** resolves the specific request. A pending request times out after two minutes and is declined. | Inspect command, working directory, requested access, and stated reason. Read-only roles cannot receive an accepted permission through this control. |
| **App** | Offers a selected installed callable-app mention to Ask and implementation workers. **None** adds no mention. | Inventory and mention delivery have been checked; model-driven app use has not been established. Reviewers and blind tester do not receive the selection. |
| **External tools** | Saves the browser, Studio, or Mac MCP tool choice for this project. Only selected Ask/worker turns receive those tools. | Tool checkboxes begin off to make external access explicit. A selected MCP process may start for a turn; an unchecked idle tool is not running. |
| **Account quota / Refresh** | At the top, reads account rate-limit windows as percent left without a model turn. Historical token totals are in a disclosure. | Quota is not the selected run's consumption; `unknown` is missing data. |

Settings choices are recorded when a request launches. A supported resume uses the stored choices rather than silently adopting whatever you selected later. The project instruction snapshot is likewise fixed for that request. **Ask me** can let a worker act beyond its default worktree sandbox; if such an action changes something outside Git, the later candidate apply gate cannot undo it. Existing approval controls are narrower than a complete general MCP permission host. Their future expansion is in the change boundary.

### Attachments, precisely

- **Images:** PNG, JPEG, or WebP, at most 3 MB each. The selected model must advertise image input; an incompatible choice is rejected before a live turn.
- **Text:** UTF-8 text up to 256 KB each, including Markdown, source code, CSV, JSON, and ordinary configuration text.
- **Count:** at most four files on one request. Remove a listed file with its **×** if it should not be sent on that request.
- **Scope and storage:** uploads are copied into private local harness data and scoped to the registered project, including for supported pause/resume. Relevant role threads receive a file once and then retain it as thread context.
- **Mock:** records selected attachment IDs, but sends no contents to a model.
- **Current exclusions:** PDF and other arbitrary binary documents are not composer attachments; video and audio upload are not implemented. A future Office tool may open a saved document through a different path, which is a separate capability.

### Evidence and control panels, precisely

| Panel | What to use it for | Selection or action rule |
| --- | --- | --- |
| **Graph** | See task nodes, dependencies, status, and child-run hierarchy. | Select a node for its detail card. Zoom/fit and collapse change the view, not execution. |
| **Events** | Follow sequence, type, source, task, timestamp, and payload. | Click a row for exact detail; search/filter loaded rows; **Older** pages backward. |
| **Inspector** | Read selected run summary and selected-agent detail. | Confirm run ID before interpreting counters or latest-event text. |
| **Agents** | Find role invocations and their recorded status/session. | Selecting an agent changes Inspector detail, not the global run. |
| **Settings** | Read account quota at the top and edit saved project defaults. | Quota is account-level and `unknown` is missing telemetry. |
| **Inspector → energy debug** | Inspect Mode 3 energy changes and their saved evidence. | Appears only when the selected run has records; it is not a quality score. |
| **Memory** | Inspect artifacts, experience, playbook, and maintenance records. | Search is project-scoped; version selection reads stored artifact text. |
| **Inspector → Tasks and checks** | Inspect test outcomes and findings beneath their tasks. | Check candidate identity and whether a finding remains open. |
| **Diff** | Review a bounded patch from the candidate commit. | No candidate means there may be no diff; truncation means inspect the underlying candidate before applying. |
| **Conversation** | Answer, resume, recover, interrupt, cancel, or record a follow-up. | It presents actions valid for the selected run. |
| **Diff → Apply** | Review and apply an accepted candidate to the original checkout. | Read the preview and confirmation before changing source files. |

The panel row can show a count next to Conversation when an approval waits. A pending **discussion** question and a pending **run** question are different: use the question shown with the active Ask message and **Resume discussion** for the former; use Conversation and possibly **Resume run** for the latter.

### Conversation actions by run state

| Situation | Typical available action | Resulting record or limit |
| --- | --- | --- |
| Run is active | **Interrupt run**, with confirmation. | Requests a stop; retains run evidence and worktree. It is not a general pause-and-resume action. |
| Run is waiting on a question | **Answer**, then **Resume run** if offered. | Stores the answer. Some pause points need a new attempt rather than automatic continuation. |
| Mode 4 failed/interrupted at a supported graph state | **Start Mode 4 recovery attempt**. | Creates a linked attempt; old attempt remains. Reuse is limited to accepted evidence that still matches. |
| Run is idle or paused | **Cancel run**. | Cancels that run; active invocation cancellation uses Interrupt instead. |
| Finished run needs a changed requirement | **Record proposed change**, then **Draft new task from change**. | Keeps the old request immutable and creates a linked draft to inspect and explicitly launch. |
| Accepted candidate is eligible | **Apply candidate** in Diff. | Previews expected commits/files and requires confirmation; checked fast-forward changes the original checkout, not GitHub. |

Do not use the presence of a button as a substitute for checking the run state and its confirmation. For example, a recovery control can be offered while a deeper graph precondition later blocks the attempt; an apply preview can become stale if the checkout moves.

## Deeper model: what happens to one request

This chapter expands the stable core into a sequence you can trace in the UI. Use it as a mental checklist; exact event names and timing depend on the mode and backend.

### Before a run exists

The selected **project** supplies a working directory and saved project instructions. The selected **conversation** supplies a place to record the request. You choose next-turn settings; the context agent proposes a mode. The composer can include supported attachments. Changing a setting or request after planning requires a new proposal. A proposal does not modify an earlier run or one already in progress.

The original checkout must be clean for the current worktree-based run path. That condition matters even for a Mock run because Mock exercises the supervisor's run and workspace setup, not merely a browser animation. If a run is refused for a dirty checkout, the safe response is to inspect the checkout and resolve it deliberately; the app should not silently commit, discard, or hide your files.

### The durable run record

**Confirm task and run** (or **Mock demo**) creates a new attempt with an ID. The supervisor records the request, selected protocol, task structure, state transitions, and events in its local store. A run can have several role invocations. An invocation can have a backend session ID and usage samples when supplied; those do not replace the harness run ID. The abbreviated ID in the sidebar is a display convenience—use Inspector and Events when distinguishing similar attempts.

The browser receives an HTTP launch response and a live event stream. A launch response may arrive before the work finishes. The service owns ongoing work, so closing a panel or browser tab is not a cancellation command. On return, reselect the run and read its durable state and event history. The browser keeps a bounded recent event cache; use **Older** for earlier pages rather than treating an absent row as proof no event occurred.

### The candidate path

For live coding, the supervisor creates an isolated Git worktree and eventually records a candidate commit if the mode produces one. The original checkout stays at its prior commit until a separate apply operation. A reviewer, when required, should assess the candidate snapshot that the supervisor records, not a moving working directory. After a correction, a **new candidate commit** needs its own applicable review. The candidate's presence is not an acceptance verdict; inspect the run state, findings, checks, and diff.

The candidate worktree, the SQLite run record, and the browser view are distinct pieces of state. A crash can interrupt one after another has changed. That is why an interrupted run retains evidence and worktrees for reconciliation instead of pretending the operation never happened. This distinction becomes even more important when a future tool can change a browser or another application outside Git.

### The human decision

The supervisor can decide that a mode's evidence gate is satisfied. You decide whether its candidate should enter the original repository. **Apply candidate** in Diff is a checked operation with a preview and confirmation, not an automatic consequence of `SATISFIED`. The app does not push the result to a remote Git host. If you make a new request after an accepted result, it creates another attempt; it does not rewrite the earlier run.

## Detailed mode guide

The table in §5 gives the short version. The following explains the evidence you should expect and the limits of each mode. The examples are interpretive exercises, not a request to spend model usage now.

### Mock: practice the instrumentation

Mock exercises project selection, conversation linking, worktree setup, run/task creation, events, a mock agent record, state display, and selection behavior. It is useful for checking that the launcher, service, and browser are connected. It does **not** exercise Codex reasoning, model choice, app tool use, code editing, test execution, independent review, or the quality of a candidate. Its `SATISFIED` state means its simulated workflow completed.

Try two Mock requests in one conversation. Each should have its own run ID and event sequence. Switching between them should change Graph and Inspector. This is a good way to learn that a **conversation** can contain several **runs**, while a run's evidence belongs to that specific attempt.

### Mode 1: direct implementation

A context role proposes the mode before execution and you confirm the exact task and proposal. One implementation worker edits its isolated worktree, performs checks it reports, and supplies a structured completion report. The supervisor requires a completed turn, an explicit satisfactory report with checks and no blocker, observable candidate state, and a committed snapshot. It does not schedule an independent reviewer. A completed model turn with partial work does not satisfy the gate.

**Read it this way:** identify the worker invocation in Agents; look for its checks and final report in evidence; inspect the candidate commit and Diff; confirm no independent review is being implied. A passing Mode 1 gate says the worker and supervisor met this direct workflow's conditions. The worker may still miss a semantic error or misjudge its own check.

**Development evidence:** a live disposable fixture changed `value.txt` from `old` to `new` in its worktree, committed a candidate, and left the original checkout at `old`. This proves that bounded path worked in that fixture; it does not establish installed-app end-to-end reliability on arbitrary repositories.

### Mode 2: independent review and possible repair

Mode 2 first creates a worker candidate. A separate reviewer invocation inspects a snapshot pinned to that candidate commit. The reviewer reports checks, findings, verified resolutions, and a verdict. A verbal approval is ineffective when a finding remains open, a check failed or is missing, or the report refers to a stale candidate. Rejection can send findings back for a bounded repair round. Repeated unchanged review evidence or retry exhaustion can pause for a human.

**Read it this way:** write down the final candidate ID. In Inspector and Events, verify that the last effective approval refers to that ID and that open findings are zero. If the worker repaired candidate A into candidate B, an approval of A cannot justify B. A finding can remain in history after resolution; distinguish its historical discovery from its current open/closed status.

**Development evidence:** one live fixture reached `SATISFIED` after a first-candidate independent approval and left the original checkout unchanged. A reject/repair/approve sequence passed deterministic tests but was not exercised in that live fixture. A separate live attempt timed out before worker/reviewer invocation and failed safely.

### Mode 3: exploration, checkpoints, and adversarial tests

Mode 3 adds baseline exploration before coding. The worker asks questions, explorers answer against the pre-change baseline, and the worker proposes an ordered checkpoint plan. Candidate checkpoints receive commits or unchanged snapshots, automated checks, and separate code-aware reviews. Later changes trigger conservative rechecks of earlier checkpoints on the new candidate.

An implementation-blind tester authors tests against a sealed baseline **before** implementation. On macOS, a separate process and sandbox profile deny access to configured candidate and runtime paths while allowing its sealed baseline and test artifacts. A canary must demonstrate the configured denial before that tester runs. Test execution uses a disposable candidate overlay and reports reduced outcomes to the other roles. A code-aware reviewer may invalidate a faulty test with a recorded reason. Prompt wording alone is never the blind boundary.

The Mode 3 energy ledger is a record of outstanding adversarial pressure, not a score for a person's effort. An independently confirmed distinct defect can add energy. A reviewer-verified passing linked regression test after repair subtracts that defect's outstanding contribution; discovery remains in the event history. If the defect reopens, the contribution can return. Mere claims of repair do not lower it. Novel passing coverage can earn bounded credit; duplicates and regression passes for an existing defect do not count as new coverage. High energy warns; acceptance still depends on all required gates, current passing unit and system tests, no open defects/findings, and an acceptable energy state.

**Read it this way:** check the baseline/isolation result, ordered checkpoints, final candidate ID, current unit and system test outcomes, current code-aware approvals, open findings, and energy events. Do not interpret a single green test or a low energy number in isolation. A test may have been invalidated, superseded by a later candidate, or excluded from required coverage.

**Development evidence:** one bounded live fixture completed with one unit and one system test passing against the final candidate, two independent checkpoint approvals, a passed isolation canary, and the original checkout unchanged. A real defect-discovery/repair cycle is mock-tested rather than live-tested. The canary proves only its configured path restrictions; it does not prove that all possible copies of implementation text everywhere are inaccessible. Adding general computer-use tools will require a new isolation design and test.

### Mode 4: composed work with dependencies

Mode 4 creates a persisted dependency graph. Each child has its own request, route, run, mode, evidence, and candidate. Independent ready children may run concurrently; a dependent child waits for accepted prerequisite commits. The supervisor validates graph shape and budgets, stages multiple prerequisite branches in an isolated worktree, and requires a final integration result. When there are multiple work outputs, integration must receive independent Mode 2 or 3 verification. A merge conflict or failed required child blocks parent acceptance without modifying the original checkout.

**Read it this way:** start with the parent Graph. For each node, check its scope, dependencies, selected mode, state, and linked child run. Follow **Open child run →** to inspect its own agents, tests, and candidate; return with **← Parent**. Check whether all required children and the integration node passed. Parallel completion order is not dependency order. A failed original integration attempt can remain visible even when a later recovery attempt succeeds.

Recovery can start a new linked attempt from supported graph states, reuse accepted children whose evidence matches the expected tree, and run only pending work. It does not erase the failed attempt. Optional post-run sweeps are disabled by default. Graph generation, repair revisions, and recovery have node and retry limits; an offered recovery control is not a guarantee of success.

**Development evidence:** a generated five-node live graph accepted four implementation children, then failed when the integration context turn timed out. A separate three-node live graph reached `SATISFIED` with independently reviewed Mode 2 integration. A later bounded recovery reused accepted children from the failed generated graph. These demonstrate important paths, not arbitrary-project reliability.

## Read evidence like an operator

### Questions to ask in order

1. **Which project and run are selected?** Confirm the project, run ID, original request, mode, and source/follow-up link. An old selected run can make current work appear missing.
2. **Is the run active, waiting, or terminal?** Use the state in Runs/Inspector. `Connected` answers only whether the page sees the local service.
3. **What was the last meaningful event?** Search Events and open the payload. An event type is a fact about an occurrence, not proof that a later gate succeeded.
4. **Which task or child is involved?** In Graph, identify node ID, dependencies, and child link. Use the task filter in Events when available.
5. **Which role produced the evidence?** Select its Agent record. Distinguish a worker report, reviewer verdict, blind test outcome, and supervisor state transition.
6. **Which candidate was checked?** Compare commit IDs across worker, review, tests, and Diff. A later candidate can invalidate earlier evidence.
7. **What remains open?** Check findings, failed/error tests, pending questions, and Conversation. A zero count is a recorded zero, not proof that an unrun check passed.
8. **What can I safely do next?** Wait, answer, start a linked attempt, inspect more evidence, apply the candidate, or write a new request. Each is a different action.

### How to interpret common patterns

| Pattern | Interpretation | Follow-up |
| --- | --- | --- |
| `Connected`, empty Graph | Service link works; graph may lack a selected run. | Select a run and verify its mode/state. |
| Run `SATISFIED`, Diff empty | Mock may have finished, or a live run may have no candidate shown. | Check protocol and candidate record; do not infer a patch. |
| Run `FAILED` before an agent row | Failure may have happened during routing, validation, or workspace setup. | Read earliest and latest run events; inspect the error. |
| New worker candidate after review | The earlier review might be stale. | Match the final approval and checks to the new commit. |
| Energy increased, then decreased | A defect may have been confirmed and later independently resolved. | Read both immutable ledger events and linked regression evidence. |
| Parent Mode 4 still active after several children pass | A dependency or integration node may remain. | Inspect graph edges and required integration. |
| Settings quota says `unknown` | The account endpoint supplied no usable value. | Avoid treating it as unlimited or zero quota. |
| Apply blocked | Candidate, ancestry, original `HEAD`, or checkout cleanliness may not meet the gate. | Read Diff and inspect Git state before retrying. |

### Events are a ledger, not a narrative summary

The event stream records ordered facts with sequence, timestamp, source, type, IDs, and structured payload. Different sources can emit close together, and concurrent roles can interleave. Read by **run ID and task ID**, not merely by vertical proximity. Search and filters operate on currently loaded browser records; page older history if an expected earlier event is absent. The page's recent cache is bounded, while durable history is held by the service. A selected event's detail pane is the place to inspect exact payload rather than guessing from a shortened row.

An event stating that a test started is not a passing result. A reviewer report is not necessarily an effective approval. A candidate-created event is not an apply event. A tool action in the future will likewise need a separate returned observation or verified effect before being called successful.

### Memory, account quota, and energy debug

Artifacts have versions, provenance, visibility, summaries, use counts, and dependencies. Select an artifact and a version to inspect stored text and its hash. Experience stores summaries derived from prior tasks; playbooks store generalized adversarial strategies; maintenance records bounded cleanup/summary work. Search applies to the selected project. Empty tabs are normal. The existence of a memory record does not imply a later role read it. The blind tester is limited to its sealed baseline and allowed context; memory visibility and process access must agree.

Settings shows account quota at the top as percent left; a percentage is neither run token consumption nor dollar cost, and a missing sample is not zero. Mode 3 energy is exposed only under the selected run in **Inspector → Adversarial energy · debug**, with the signed changes, task IDs, policy versions, and evidence JSON. To understand a negative change, inspect the linked defect, test, reviewer verification, and event sequence.

## Practical mastery exercises

These first exercises are designed for Mock and should cost **no model usage**. They teach navigation and evidence interpretation; they cannot validate live tool capability.

### Exercise 1: make an identity card for a run

Create a Mock run with a distinctive request. Write down the project name/path, conversation title, abbreviated run ID, full ID if shown in detail, mode, request, and terminal state. Then find the same run in Events and Inspector. If an ID appears in several places, decide whether it identifies the run, task, agent invocation, or event. This prevents most later confusion when a complex run has multiple children.

### Exercise 2: distinguish selection from history

Create a second Mock run in the same conversation. Select the first run, then the second, and note which panels change. Select an event in the first run, then reselect the second run. Confirm that event selection does not silently transfer the global run context. Refresh the browser and check which project, run, and layout return. The service's record and the browser's selection/layout are different layers.

### Exercise 3: prove what Mock did not do

Inspect Inspector task checks, Diff, and the original repository after a Mock run. Expect no candidate patch and no source edit. Explain in one sentence why Mock `SATISFIED` is compatible with zero tests and an empty Diff. This is a useful calibration before reading live evidence.

### Exercise 4: reconstruct an event sequence

In Events, find run creation, task transitions, mock start/completion, and final state. Open each relevant row's payload. Apply a source or type filter, then clear it. Use **Older** if an event is outside the loaded page. Build a short timeline from sequence numbers rather than timestamps alone; several events can share nearly the same clock time.

### Exercise 5: use a follow-up without rewriting history

On a finished Mock run, record a scope change in Conversation. Draft a linked new task. Inspect the draft request and origin before launching it, and use **Mock demo** if you choose to simulate it. Confirm that the original request and run remain intact and that the follow-up has its own ID. This models how to preserve provenance for real work.

### Exercise 6: navigate without affecting execution

Close Graph, open it again, move a panel divider, maximize and restore, enter Compact, return to Grid, and Reset. Explain which actions changed only the view. If a Mock run is active during part of this exercise, closing its Conversation panel should not cancel it. Use the run state and Events to establish completion.

### Exercise 7: inspect an existing live run, read-only

If an earlier live run is already in your local history, select it without launching a new one. Identify its final candidate, role invocations, tests/checks, findings, and source link. Compare the final candidate ID in Inspector task checks/reviews and Diff. If an item is absent, record it as **not recorded**, not as passed. Do not apply or restart the run merely to complete this exercise.

## Operator glossary and non-equivalences

| Term | Precise use in this application | Do not confuse it with |
| --- | --- | --- |
| **App Server** | The Codex runtime process started separately by Personal Harness for live turns. | The Desktop app's running host and its extra tool permissions. |
| **Supervisor** | Harness code coordinating roles, state, gates, records, and candidate handling. | One omniscient model conversation. |
| **Project** | A registered Git repository plus harness metadata. | A Codex Desktop sidebar project or a folder of chats. |
| **Conversation** | A local grouping of messages and runs with one persistent App Server thread for Ask. | A shared worker, reviewer, and blind tester thread; those roles remain separate. |
| **Mode** | The selected verification workflow for a run. | A model, a permission policy, or a success grade. |
| **Run** | A particular attempt with an ID and state. | A task node, an agent invocation, or a whole conversation. |
| **Task** | A unit of work within a run. | The user's entire project; Mode 4 has many tasks. |
| **Agent invocation** | A recorded role execution with backend/session and timing when available. | A full public transcript. |
| **Candidate** | A commit in an isolated worktree. | An applied change in the original checkout. |
| **Finding** | A recorded review issue with status. | A proven defect in every case; reviewer adjudication matters. |
| **Blind tester** | Mode 3 role with a sealed baseline and enforced read restrictions. | A role merely told by prompt not to peek. |
| **Energy** | Versioned Mode 3 ledger of outstanding adversarial evidence. | Token quota, compute budget, or accumulated permanent punishment. |
| **Connected** | Browser-to-local-service event connection. | Desktop connection, app-tool availability, or active model turn. |
| **SATISFIED** | Required gates for that run's chosen mode passed. | Ground-truth correctness, applied code, or a GitHub push. |
| **Apply** | Checked fast-forward of an accepted candidate to the original checkout. | Acceptance of external app effects or a remote push. |

## Boundaries you should deliberately remember

1. **The interface and backend are separate layers.** A visible app selection is a request setting, not proof the model called that app. A registered MCP server is discovery, not proof of a successful action.
2. **A sandbox is an execution boundary, not a style preference.** A worker may request extra access; the blind tester needs an actual separate process and denied paths. Selected broad MCP tools are withheld from the blind process by configuration; a live blind-role tool probe remains unrun.
3. **Git isolation covers Git-managed candidate work.** A browser click, Studio edit, or live Office edit may affect state outside the candidate worktree. Its success, approval, and reversibility need their own evidence and controls.
4. **Recorded evidence has provenance and scope.** A test result is about the candidate it ran against. A quota sample is account-wide unless explicitly attributed. A memory entry can exist without being retrieved. A review verdict can become stale after a new commit.
5. **The system stops at its known limits.** Invalid routing, failed isolation, missing evidence, exhausted budgets, conflicts, or uncertain resume states can yield failure or a pause. A pause is often the correct outcome, not an invitation to reinterpret the gate.
6. **No current benchmark establishes superiority.** Mock checks, individual live fixtures, and synthetic UI/service profiles validate parts of the implementation. The scored evaluation against ordinary Codex remains outstanding.

## Change boundary: revisit these parts after live tool validation

The table maps back to [the full tutorial](TUTORIAL.md). “May change” means the final behavior depends on implementation and testing; it is **not a promised feature**.

| Tutorial area | What may change | What stays separate or requires proof |
| --- | --- | --- |
| §1 system picture and **What it can access** | Browser, Roblox, and Mac MCP choices are now available in Settings. Revise the current warning about whole-computer automation only after a candidate passes an end-to-end test. Office remains a possible later integration. | A separate App Server does not inherit Desktop's tool host, chats, apps, or OS permissions. Tool discovery alone is not actuation. |
| §2 setup and first exercise | Add tool installation, helper-process health, macOS Accessibility/Screen Recording, or browser-extension steps. | The Mock exercise should remain model-free and tool-free. Do not make external permissions a prerequisite for learning Mock. |
| §3 actions and **Settings** | Browser, Studio, and Mac server selection and per-tool checks are implemented. Selected MCP tool calls can request approval; other interactive connector prompts remain subject to change. App names, inventory, and model availability can change. | Command/file/additional-permission and selected MCP tool approvals do not cover every third-party interactive flow. Mac OS permission checks and GUI actuation still need validation. |
| §3 attachments and organization | Add file-import or app-open workflows if a tool provides them; supported formats, size limits, and folder UI could change. | Access to Word/Excel through a tool does not automatically make `.docx`/`.xlsx` direct chat attachments or merge Desktop's project organization. |
| §4 modes and role distribution | Define which roles can see which external tools and what an external side effect means for review and recovery. | Blind tester isolation must be enforced by actual process/tool access boundaries, not by a “do not use” instruction. Existing mode gates remain the conceptual model unless deliberately redesigned. |
| §5 Graph, Events, Agents, Inspector | Show tool calls, observations, permission decisions, failures, and possibly screenshots/artifacts; add filters or counters if useful. | A tool call should be recorded as evidence. An agent row or `SATISFIED` state must not imply the external action succeeded without observation. |
| §6 Settings quota, Inspector energy debug, and Memory | Tool latency, token use, and external action metadata may be added; memory rules may need new provenance and visibility labels. | Account quota is still not per-run cost; blind memory restrictions must remain enforced. |
| §7 pauses and recovery | Add behavior for an app permission prompt, a tool timeout, or an uncertain external side effect. | A Git worktree cannot roll back a change made in another app. Resume must not blindly repeat uncertain actions. |
| §8 review and apply | Distinguish Git candidate changes from external app changes and explain how to review each. | Git fast-forward only applies the candidate commit; it cannot serve as approval or rollback for other apps. |
| §9 diagnosis | Add server-not-running, denied OS permission, browser tab not attached, inaccessible app/window, stale target, and connector prompt errors. | `Connected` remains only a browser/service connection indicator unless its meaning is deliberately changed. |
| §10 no-model mastery path | Settings now has per-tool **Check** actions; add a troubleshooting exercise after OS permissions are tested. | The existing Mock mastery exercises should remain safe and free of model turns. |
| §11 unproven work | Replace each tool limitation only after a real action and verified result from the Personal Harness process; record measured reliability and scope. | The previous Desktop computer-use pipe failure, lack of a full installed-app coding smoke, and lack of scored evaluation remain facts until new evidence supersedes them. |

## What would count as a completed tool chapter

For each tool, the future tutorial should state **where it is installed, which role can use it, what macOS/browser permission it needs, what the user sees before an action, what evidence appears afterward, and how to recover from failure**. We should call a capability available only after a Personal Harness worker performs a bounded action on a disposable target and independently verifies the result. The blind adversary/tester must be unable to discover or invoke broad tools in its execution environment. See [external tooling research](EXTERNAL_TOOLING_RESEARCH.md) for candidate servers and the proposed test sequence.
