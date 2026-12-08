# Personal Harness: a hands-on guide

This guide is for **using the application**, from a first mock run to reading a complex run and deciding whether to apply its code. You do not need a terminal to follow the exercises. **Mock** makes no model call and does not edit source files. Registering an ordinary folder is a separate action: it creates local Git history and a `.git` pointer in that folder. Live Codex runs use your signed-in account; follow the controls below before starting one.

**Evidence labels in this guide:** **Verified** means observed on the installed app, a named helper, or a disposable live run when stated. **Development-tested** means an automated or development controller test passed, but the full installed-app route has not been shown. **Untested** means the path is implemented or offered but no end-to-end result has been observed. **Unknown** means even the effective result or boundary needs investigation. A visible control is not evidence that its entire workflow succeeds. The [file access test plan](FILE_ACCESS_TEST_PLAN.md) and [results](FILE_ACCESS_TEST_RESULTS_2026-12-06.md) separate completed from outstanding checks.

## 1. The system in one picture

Personal Harness runs a local supervisor around Codex:

```text
Your request + selected folder or repository
                 │
                 ▼
       Personal Harness supervisor
       ├─ selects and records a workflow
       ├─ gives Codex roles isolated work
       ├─ records events and evidence
       └─ decides whether its gates passed
                 │
                 ▼
       Candidate commit in a separate worktree
                 │
         Your review and apply decision
                 │
                 ▼
       Original repository, if you confirm
```

The macOS app starts the supervisor on your computer and opens its control screen in a browser. The browser does not *do* the coding; the local supervisor continues to run when the browser tab closes. **Stop and Quit** in the small native app window stops the supervisor.

This is a working local application that uses the signed-in Codex account through its own local Codex App Server process for live work. It can list models, account usage, and installed callable apps from that process. Its projects and conversations are separate from this Desktop chat and Desktop's sidebar. An optional MCP bridge exists in the codebase, but it has not been installed or invoked from Desktop.

**Computer access is still narrower than Codex Desktop's.** An implementation worker runs Codex command and file tools in an isolated candidate worktree. Coding-run command escalations outside that worktree are declined, even with **Ask me** selected, because those writes would bypass candidate review and Apply. To edit a plain folder, register it as a project; to edit two repositories in one candidate, create a combined project. Ask turns can read outside files in the tested local setup. The application does not reproduce Desktop's full set of permission and interactive tool prompts. A bounded live test of Desktop's own computer-use tool from the separate App Server failed with `native pipe closed before response`. Personal Harness offers separate, opt-in MCP tools for an isolated browser, Roblox Studio, and Mac apps. Model-driven browser and Mac observation/action turns and read-only Studio discovery succeeded; full Desktop tool parity is **not established**.

### What it can access

| Source | How it is used | Evidence and boundary |
| --- | --- | --- |
| Your registered folder or Git repository | Supplies files and history for a task; the supervisor creates a separate Git worktree for each run. Plain folders receive local Git history in the supervisor data directory plus a `.git` pointer in the folder. | Mock and live candidate paths verified on disposable projects. One continuous native-launcher → UI Run → UI Apply trial remains untested. |
| Your request and conversation | Supplies the instructions for a run or an Ask turn. Ask's file sandbox is read-only, but an explicitly selected external tool can act on its target. | **Development-tested** for role routing; a conversation does not import this Codex Desktop chat. External-tool actions need their own evidence. |
| Your signed-in Codex account | Supplies live model turns, model choices, installed app inventory, and quota or usage samples when reported. | Catalog and usage display **verified** in the installed app. Mock needs no model. Missing telemetry is shown as `unknown`. |
| The harness's local records | Supplies prior run events, candidate evidence, artifacts, and optional memory for permitted roles. | Mock persistence and controller paths **verified/development-tested**; memory is scoped and filtered, with several retrieval features off by default. |

Installed apps exposed by App Server can be selected for a new Ask or task; selection is verified, while invocation of an installed app through that specific path remains untested. The separate selected Mac MCP tool completed model-driven actions. This does not import Desktop's chat history or project layout. The harness also does not push an accepted candidate to GitHub.

### File access compared with Desktop

**Verified current path:** register a clean repository or plain folder, run a task in an isolated worktree, inspect its candidate, and Apply it. An approved direct command write outside a coding worktree was observed in an older build; it changed an outside file while the run failed. The current build declines that class of coding-run escalation before execution. Outside reads succeeded in disposable live tests. Selected external MCP tools can act directly on their targets; those actions are separate from Git candidate review.

To work in an ordinary folder, click **Projects → Browse…**, select it in macOS's folder picker, then click **Add**. You can still enter or edit the absolute path in **Folder path**. Browse fills the field; it does not register or modify the folder until you click Add. Registration initializes local Git history, adds a `.git` pointer in that folder, and makes an initial local snapshot of its files. Review this effect before adding a folder with files you do not want in local Git history. To work across two repositories, register each, select the first, open **Project setup**, choose the second under **Combine with…**, and press **Combine**. The new combined project has one candidate workspace with a named subfolder for each source. Each source stays unchanged until Apply; Apply checks that both source checkouts are clean and still at their recorded commits. A disposable two-repository Run/Apply test passed. If either source advances independently, create a fresh combined project from the current sources. Nested combined projects, symlinked sources, and edits outside the linked subfolders are rejected. The [test plan](FILE_ACCESS_TEST_PLAN.md) lists the remaining acceptance cases.

Desktop's local projects can attach multiple folders, set a primary folder, and make project instructions available across chats. The primary folder also sets defaults for Git and discovery of `AGENTS.md`, skills, and `config.toml`; Desktop local environments can run worktree setup scripts and expose common actions. These are product features around the agent, not proof of a stronger file-editing model. Personal Harness has its own project instructions and folders but does not currently reproduce the whole Desktop project workflow. See the [official project documentation](https://learn.chatgpt.com/docs/projects) and [local environment documentation](https://learn.chatgpt.com/docs/environments/local-environment).

### The five objects you will encounter

| Object | Meaning | Where you see it |
| --- | --- | --- |
| **Project** | A registered folder, repository, or combined set of repositories. It determines the source files available for a run. | Projects list and top bar |
| **Conversation** | A group of requests and discussion messages for a project. | Conversations list and Conversation panel |
| **Run** | One attempt to carry out a request. It has a state, mode, events, and possibly a candidate. | Runs list, Graph, Inspector |
| **Task** | A unit of work inside a run. Mode 4 can create several dependent tasks and child runs. | Graph, Inspector, Events |
| **Candidate** | A Git commit produced in an isolated worktree. It is separate from your original checkout until you apply it. | Inspector, Graph, Diff |

An **agent** in the interface is a recorded Codex role invocation, such as a worker or reviewer. An **event** is a timestamped fact the supervisor recorded. **Evidence** means tests, reviews, findings, checkpoints, and other records used to support a decision. None of these terms implies that a mock run wrote code.

### Plain terms and stored labels

| What to call it | Technical label you may see | Literal meaning |
| --- | --- | --- |
| **Supervisor** | `engine` event source | The Personal Harness process that records run state and coordinates roles. It is not the model or Codex App Server. |
| **Codex backend** | `codex` event source, App Server | The separate Codex process that runs model turns and reports their activity. |
| **Your action** | `human` event source | A request, answer, or decision recorded from the interface. |
| **Demo simulator** | `mock` event source | No-model backend used for a demonstration run. |
| **Attempt** | run | One execution of a request, with its own ID and evidence. |
| **Work unit** | task | A stage or node inside a run. |
| **Proposed code** | candidate / worktree | An isolated copy and commit; your original directory changes only after Apply. |
| **Original directory** | primary checkout / source root | The folder you registered as a project. |
| **Role invocation** | agent / session | One worker, reviewer, or other role call; it is not another user account. |

The UI displays **supervisor** for events stored with source `engine`. The stored label still appears in event detail for matching logs and API data.

## 2. Learn the interface with one mock run

### Before you begin

Open **Personal Harness.app** from your personal Applications folder. It starts a service bound to `127.0.0.1` and opens the terminal screen in your default browser. The native window has **Open Terminal** if you need to reopen that screen, and **Stop and Quit** for ending the service.

At the top of the browser page, look for **Connected**. This means the browser has a live event-stream connection to the local service. It says nothing about Codex Desktop, account quota, or whether a task is running. **Offline** means the browser has lost that connection.

The screen may initially look sparse. Panels show facts from the **selected project and run**. An empty Graph or Inspector usually means no run is selected, not that the feature is missing.

### Exercise A: create a run

1. Open **Projects** from the second row if it is closed. If your project is already listed, click it. Otherwise, click **Browse…**, select the folder or Git repository top level, then click **Add**. You can also type its absolute path in **Folder path**. An ordinary folder receives a local Git snapshot and a `.git` pointer at registration. **Both Mock and live runs require a clean original checkout** because they create a separate Git worktree.
2. Under **Conversations**, click **New**. The new conversation becomes selected. Existing conversations can be selected instead; selecting one also selects its latest linked run when it has one.
3. Open **Conversation**. In **Request**, type: `Demonstrate the run controls with a mock task.`
4. Click **Mock demo**. Do **not** click **Ask (live)** or **Plan task** for this exercise: those use the model.
5. Under **Runs** in Projects, click the new run if it is not already selected. Its ID is shown in abbreviated form. The run should reach `SATISFIED` after the mock backend finishes.

**What happened:** the supervisor created a separate Git worktree, a durable run, task, events, and a mock agent record. It did **not** edit the repository's source files or implement the sentence you typed. A mock `SATISFIED` state means the demonstration completed.

### Exercise B: trace what happened

Keep that run selected and visit these panels:

1. **Inspector:** find State, Protocol, Tasks, Agents, Tests, and Findings. Protocol should be `MOCK`. A zero Tests count is expected; the mock did not run a test suite.
2. **Events:** scan the ordered rows. Click one event to reveal its recorded payload. Search for `mock`, or choose `mock` under **All sources**, to narrow the loaded rows. Clear the filter afterward.
3. **Graph:** click the task node. Its detail card shows the task state and available run details. Use the `+`, `−`, and fit controls to navigate. A single-node mock graph is normal.
4. **Agents:** select the mock worker record. Return to **Inspector** to see the selected invocation's evidence. It is an invocation record, not a transcript of a human-like conversation.
5. **Diff:** expect **No candidate diff**. There is no patch to apply.

You have now followed a run from request → event history → task → agent → result. This is the same reading pattern for live runs; live modes add real candidate commits and more evidence.

### Exercise C: learn selection and layout

1. Click a different conversation or start another Mock run. Notice that Graph and Inspector follow the **selected run**, not whichever event you last clicked.
2. Click a panel name in the second row. It opens a closed panel, focuses an open panel, or closes the currently focused panel. Closing a panel does **not** cancel a run.
3. Drag a panel tab or divider. The layout is saved on this device. **Maximize** enlarges the focused panel; **Restore** returns to the layout. **Compact** puts panels in a tabbed arrangement; **Grid** returns to the desktop arrangement. **Reset** restores the default arrangement for the current screen width.

## 3. Two actions that look similar but are different

The **Conversation** panel has one request field and three initial actions:

| Action | What it does | Model use | Code changes |
| --- | --- | --- | --- |
| **Ask (live)** | Starts a Codex discussion about the selected project. Its file sandbox is read-only; selected external tools can still change their target. Its answer appears in the conversation. | Yes | No repository implementation workflow |
| **Plan task** | A read-only context agent inspects the selected directory, proposes a mode and steps, and lists uncertainties or questions. It creates no coding run. | Yes | No repository implementation workflow |
| **Mock demo** | Creates a simulated run directly. | No | No source edit |

After **Plan task**, read the proposal. Enter feedback and click **Revise** to challenge its mode, scope, steps, or assumptions; this resumes the planning thread and returns a new revision. Repeat as needed. **Confirm task and run** starts the selected live mode only for the exact request and current proposal revision. Changing the request or Settings requires a new proposal. The service checks the proposal and confirmation before it opens an implementation backend; the run uses that saved routing decision instead of making a second root classification. A conversation can contain several requests and runs.

A Personal Harness conversation keeps one Codex App Server thread for **Ask (live)**. Later Ask turns resume that thread, including after the supervisor restarts, so the App Server carries its conversation history. Model, reasoning effort, permissions, and selected external tools are set for the new turn; they do not require a fresh chat. An Ask already in progress or paused for quota must finish or resume before another Ask can start in that conversation. Chats created before this change continue from their latest completed Ask thread, but older messages omitted by the previous eight-message shortcut cannot be restored to that thread. Planning uses its own read-only thread, retained through proposal revisions. The coding roles use separate threads for the confirmed request; earlier Ask messages are not automatically passed to them. Put any decision they need in the task request or project instructions.

When a live Ask turn pauses for a resource decision, its message shows a question, a field for your answer, and **Resume discussion**. An active Ask turn may show **Interrupt discussion**. Those controls concern the discussion, not a separate coding run.

### Settings for the next request

Open **Settings** from the panel row. These choices are saved for the selected project and restored after reopening the app or switching back to that project. Change or clear any choice there; it applies to the next Ask or proposal. An active turn keeps its launch snapshot. A live run must use the settings saved with its proposal, so changing settings after planning requires a new proposal.

| Control | Effect |
| --- | --- |
| **Model** | Selects one model returned by the signed-in Codex App Server. **Account default** leaves model choice to Codex. |
| **Reasoning** | Selects an effort supported by that model. **Model default** leaves effort to Codex. Changing model clears the effort selector. |
| **Approvals** | **Decline requests** declines tool permission requests. **Ask me** can show supported file or permission requests in Conversation; **Allow once** or **Decline** resolves each request. A pending request times out after two minutes and is declined. Coding-run `commandExecution` escalation requests are automatically declined before reaching Conversation. Read-only roles cannot receive an accepted file or command permission through this control. Selected external tools can still request their own per-action MCP approval in Ask or worker turns. |
| **App** | Selects one installed app that App Server reports as callable. **None** adds no app mention. The app mention is offered to Ask and implementation workers, not independent reviewers or the blind tester. Some app workflows request interactive input or MCP elicitation that this client does not yet handle. Tool invocation has not been tested in a live turn. |
| **External tools** | Saves which tools the next Ask or implementation worker may use: isolated browser, Roblox Studio, or Mac app MCP server. **Check** tests the MCP handshake without a model turn or GUI action. Routing, review, and blind-test roles receive no selected tools. |
| **Account quota** | At the top, shows account-wide quota as **percent left**. Historical lifetime and peak daily token counts are in a disclosure below. None of these is precise cost for the selected run. **Unknown** means no usable value was returned. **Refresh** reads the catalog again without making a model turn. |

The composer shows a compact summary of these settings. A request records its chosen model, effort, approval policy, app, attachment IDs, and a snapshot of project instructions. Resuming a supported paused request restores those settings. The blind tester in Mode 3 remains separately isolated and does not receive the app selection, attachments, or project instructions. The project defaults are stored by the local supervisor, so another browser window using the same supervisor reads the same defaults; a window already open may need a refresh to pick up a change made elsewhere.

**Ask me** is an approval response mode for supported implementation-worker requests. Reviewers and the blind tester remain read-only. The server now declines coding-run command execution escalations before they become pending approvals. Other permission or file-change request types can still appear; inspect their target, scope, and reason before allowing them. Their effect outside the candidate worktree has not been fully probed in a fresh live run, and Apply cannot undo an external effect. Pending approvals are marked by a count next to Conversation in the panel row and recorded in Events after resolution.

### External tool choices

In **Settings**, select only the tools needed for the next request. The choices are independent of **App** mentions and do not change Desktop's MCP configuration:

They begin **off** so external access is an explicit project choice. Selecting a tool exposes it to the next Ask or worker, and its MCP process may start for that turn. An unchecked idle tool is not running merely because its checkbox exists; conserving resources is secondary to limiting tool reach. Your selections persist for the project until you clear them. This is separate from the one-time macOS permissions granted to Open Computer Use.

| Tool | Current setup | What **Check** proves | What remains unproven |
| --- | --- | --- | --- |
| **Isolated browser** | Pinned Playwright MCP opens a separate headless Chrome profile. It does not inherit your signed-in tabs. | The server connected and listed its tools; a model-driven local fixture turn navigated, clicked, and verified `clicked: verified`. | Existing-tab extension workflow and general reliability beyond the local fixture. |
| **Roblox Studio** | Uses the Studio MCP executable already installed with Roblox Studio. In Studio, enable its MCP server. | The server connected and listed its tools; a model-driven read-only turn listed three open Studio instances. | A model-driven Studio edit and verification. |
| **Mac apps** | Pinned Open Computer Use MCP helper, installed as a separate app in `~/Applications`. macOS Accessibility and Screen Recording consent are needed for real control. | The server connected and listed its tools; the standalone helper reported both permissions true, observed Finder, and sent a reversible Calculator key. A model-driven Personal Harness turn also used Mac tool calls on a disposable target. | Reliability across more applications and longer sessions. |

The **Check** result is a connection check, not permission approval or proof that an action succeeded. For Mac apps, Check also reports the helper's current Accessibility and Screen Recording status. Selecting a tool makes its actions available to that Ask or worker turn. App Server may request approval for a specific MCP action in **Conversation**, where the server, tool, and arguments are shown. Some read-only tools do not prompt. An external app or browser action may change data outside the Git worktree even if the Codex file sandbox is read-only; Git candidate review and apply cannot undo it. Use a disposable target for an initial action.

If macOS says **ChatGPT was prevented from modifying apps**, leave **App Management** unchanged. That setting governs app installation or modification by ChatGPT, not whether the Mac tool can observe and operate apps. Actual Mac control uses **Accessibility** and **Screen Recording** permissions for the separate **Open Computer Use.app** in `~/Applications`. The helper retains its vendor Developer ID signature. The earlier nested copy caused macOS to attribute Screen Recording to Personal Harness even when the helper's switch appeared enabled; the standalone installation fixed that attribution. The helper has since reported both permissions true and completed a reversible Calculator input. Grant access to **Open Computer Use**, not ChatGPT or Personal Harness, only when you intend to use Mac control.

The selected tools are recorded with the request. They are enabled only in the selected Ask or workspace-write worker thread. The App Server starts with inherited MCP entries and built-in app/plugin tools disabled by default; read-only routing/review roles and the separate blind process do not receive the selected tool catalog. A no-model inventory check showed zero exposed MCP tools for an unselected role before and after selected tool threads. This is tool-catalog isolation evidence; a model-driven blind-role check remains outstanding.

### Attach an image or text file

In **Conversation**, click **Attach image or text file** under the request field. You can attach up to four files to one request. Supported images are PNG, JPEG, and WebP, up to 3 MB each. UTF-8 text files, including Markdown, code, CSV, JSON, and common configuration files, are accepted up to 256 KB each. The file names appear in the composer; click a name with **×** to omit it from the next request. A file is sent to each relevant Codex role once per role thread, then that thread retains it in context.

The selected model must advertise image input for an image attachment; the service rejects an incompatible model before starting the live turn. General binary documents such as PDF are not accepted as direct attachments. Extract their text or convert relevant pages to a supported image before attaching them.

Uploads are copied into the harness's private local data directory and kept so a paused run can resume with the same input. They are scoped to the registered project and are not copied into the Git repository. Mock records the chosen attachment IDs but does not send their contents to a model. Video and audio upload are not implemented.

### Organize local projects and conversations

Open **Projects**. **Project setup** lets you create a project folder, set a display name, move the selected project into a folder, and save project instructions. Those instructions are included with future live turns for that project; write them as standing guidance, not as the immediate request. Existing runs keep the instruction snapshot from launch.

**Conversation folders** lets you create a folder for chats in the selected project and rename the selected chat. To move a chat, select it, then use the folder selector shown below its row. A project or chat can be moved back to **No folder**. These folders organize Personal Harness records; they do not move Git files or change Codex Desktop's sidebar. The database supports nested folder parents, while the current screen creates and displays one visible level.

To remove a chat from Personal Harness, click **Delete** on its row under **Conversations**, then confirm. The control is visible even when that chat is not selected. This deletes the local transcript, its folder assignment, saved Ask launch options, and the link to its Ask thread. Linked runs and their audit evidence remain under **Runs**; Codex App Server threads are not deleted. Deletion is refused while a linked run is active or paused, so finish or cancel that run first. This is a local history cleanup control, not a full erasure of every record associated with a request.

## 4. Choose the right workflow

The context agent proposes one of four live modes after reading the task and selected directory. It shows its reasoning before coding. You can challenge the choice through **Revise** and must click **Confirm task and run** to start it. **Mock demo** remains a separate, model-free exercise. The proposal/revision/confirmation gate has automated API tests; a continuous native-launcher → Plan → Confirm → Run → Apply trial remains untested.

| Mode | Work and acceptance gate | Good starting use |
| --- | --- | --- |
| **Mock** | Simulates a completed task and records events. No Codex model or code edit. | Learn and check the application. |
| **Mode 1 · direct** | One worker implements, checks its own work, and reports completion. The supervisor validates the report and candidate snapshot. | Small, low-risk changes. |
| **Mode 2 · review** | A worker makes a candidate. A separate reviewer inspects that exact commit, records checks and findings, and can send it back for repair. | Changes where an independent second look matters. |
| **Mode 3 · adversarial** | Adds baseline exploration, a checkpoint plan, code-aware reviews, and tests authored by an implementation-blind tester. The tester is isolated from the new implementation. | Risky behavior changes with useful unit and system test targets. |
| **Mode 4 · composition** | Decomposes broad work into dependent child runs, routes each child, and requires an independently checked integration result. | Multi-part work with real dependencies. |

**More checks mean more model work and time.** Mode 1 has no required independent reviewer. Mode 3 does not mean “maximum correctness”; it means the supervisor enforces more evidence gates. Its blind-test boundary currently depends on macOS `sandbox-exec` and a passing canary. If that isolation cannot be established, it pauses rather than proceeding blindly. Mode 4 can run independent children in parallel, but its integration and recovery paths have limits.

Mode 3 checks each generated test's syntax and runs it against the sealed baseline under the same file-access rules used for candidate tests. A test may fail its assertion on the baseline; that is still a runnable test. A test that embeds a private absolute path or hits a sandbox execution error is rejected, and the tester receives a reason to rewrite it. The normal completion route requires passing unit and system tests plus depleted concern energy. If the blind tester explicitly returns no further useful tests, Mode 3 can finish with energy remaining when the final candidate has at least one valid passing test, an approved review, and no open defects or failing valid tests. Duplicate tests do not count as explicit exhaustion. A fresh live disposable Mode 3 run reached `SATISFIED` with a passing system test and an unchanged original checkout. The earlier failed attempt remains in the test report.

For a live task, write the request as you would for a careful programmer: name the desired behavior, the relevant project area if you know it, and an observable check. For example: `In this repository, make the CSV importer reject duplicate column names. Add a focused test for that case and run the relevant test command.`

### Directory and generated files

The selected **Project** is the working directory. Open **Files** to see its absolute root path, browse folders, filter the current folder, and refresh after a run creates files. Click a file name to select it and preview text or an image inside Files. **Open** opens the file from the local service in a new browser tab; **Download** saves a copy. **Copy path** gives the absolute path for another local tool. File listing and reading are confined to the selected project root, including symlink targets. Large files over 20 MB are not served by this view; inline text previews stop at 1 MB. Choose **Selected run workspace** in Files to inspect generated files before Apply. Choose **Project** to inspect the original directory. The workspace option requires a run with a workspace. A direct browser file preview is a convenience, not an image annotation or editing tool.

**File pointers in Conversation:** `[[file:reports/plot.png]]` points to a file relative to the selected project's root. `[[candidate:src/main.ts]]` points to a file relative to the selected run's workspace. These are visibly marked links: clicking one focuses or opens **Files**, navigates to its containing directory, and selects the file for preview. The candidate pointer needs a selected run with a workspace. Paths must be relative; ordinary paths and web links stay plain text. A pointer cannot bypass Files' project-root and symlink checks. If a file was removed or the wrong run is selected, Files reports it unavailable. Ask has been instructed to use this notation when citing local files; you can also type it yourself.

## 5. Read a run correctly

### Runs, tasks, and agents are not interchangeable

The **Runs** list tells you whether an *attempt* is active, paused, or finished. **Graph** shows its task structure. **Agents** shows role invocations associated with the selected run. In Mode 4, a graph node may open a **child run**; use **← Parent** to return. Selecting a node reveals its request, scope, dependencies, selected mode, state, and candidate commit when recorded. **Collapse dependents** hides downstream nodes for inspection; it does not cancel them.

### The state labels

| State | What it tells you | Your next move |
| --- | --- | --- |
| `CREATED`, `ROUTING`, `READY` | The run or task exists and is preparing work. | Wait or inspect Events. |
| `RUNNING` | A role or task is active. | Watch Events; leave the browser open or return later. |
| `VERIFYING` | The supervisor is checking the result. | Wait for the final state. |
| `AWAITING_USER` | Work paused for a recorded question or resource decision. | Read the question in Conversation and answer it. |
| `SATISFIED` | This mode's required gates passed. | Review Diff and evidence before applying any code. |
| `FAILED` | The run did not meet its gate or encountered an error. | Inspect Events, task checks in Inspector, and the run actions in Conversation. |
| `INTERRUPTED` | Active work was stopped. | Inspect the retained evidence; supported recovery varies by phase. |
| `CANCELLED` | An idle or paused run was cancelled. | Start a new run if needed. |

`SATISFIED` is a workflow result, **not a guarantee of correctness**. In Mock it only means the simulation finished. In a live mode it means that mode's checks accepted the current candidate; you still decide whether to use it.

### What each evidence panel answers

| Panel | Question it helps answer | Important limitation |
| --- | --- | --- |
| **Events** | “What happened, in what order?” Search type, source, and payload; filter by task/source/type; click a row for details. **Older** loads earlier pages. | Search and filters cover the records currently loaded in the browser. |
| **Inspector** | “What is the selected run's current summary and recorded evidence?” It shows state, mode, counts, latest event, tasks, and selected-agent details. | Counts reflect recorded data; zero does not mean a hidden test passed. |
| **Agents** | “Which roles ran, when, and with what status?” Selecting a row sends its details to Inspector. | It does not expose a complete public Codex transcript. |
| **Inspector → Tasks and checks** | “Which test outcomes and review findings were recorded?” | Each result is grouped under its task for the selected run, not every test in the repository. |
| **Settings** | “How much account quota remains, and what will the next request use?” | Quota is account-level; it is not the selected run's token consumption. |
| **Diff** | “What patch belongs to the candidate commit?” | Mock and failed runs may have no candidate diff. Very large diffs can be truncated. |

Events are particularly useful when the screen appears to stop: find the latest event, then compare it with the run state and any pending question. An event's color encodes its category; it is not a success verdict by itself.

### Three examples of more complex evidence

These are **reading examples**, not live exercises:

- **Mode 2 repair:** a reviewer rejects candidate A with an open finding. The worker changes the code and creates candidate B. A later reviewer approval must refer to B and resolve the finding before the run can satisfy its gate. In Events, look for the candidate and review sequence; in Inspector, check the finding and the final candidate. Approval of A would not validate B.
- **Mode 3 defect:** a blind test exposes a defect on a candidate. An independent code-aware reviewer confirms it, so the energy ledger records a reward for the distinct defect. After a repair, a linked regression test passes and the reviewer verifies resolution; the outstanding energy contribution falls, while the original discovery event remains in history. A mere claim of repair is insufficient. Read the test result, review, and energy events together.
- **Mode 4 composition:** several child nodes can be ready at once; a dependent node waits for their accepted outputs. The integration node checks the combined result. Click each node to read its scope and dependencies, then **Open child run →** for that child's own evidence. The parent is satisfied only after its required graph, including integration, passes. A failed original attempt remains recorded even if a later recovery attempt succeeds.

## 6. Understand quota, energy, and Memory

**Settings** starts with account quota windows. A ring showing **67% left** means the account source reported 33% used. This is a rate-limit measure for the account, **not token consumption for the selected run**. It does not establish exact cost. Historical lifetime and peak daily token counts are under a disclosure in the same section.

Mode 3's **energy** is an internal concern ledger, not physical energy or model tokens. It is now in **Inspector → Adversarial energy · debug**, shown only when the run has records. Expand it for up to 200 recent signed changes, task IDs, policy versions, and saved evidence JSON. A verified repair may reduce outstanding concern without erasing the original defect event. This debug view is not a quality score.

**Memory** is the supervisor's local, project-scoped record store. Its tabs are:

- **artifacts:** versioned content with provenance, visibility, summary, use count, and dependencies. Click an artifact and then a version to read its stored text and hash.
- **experience:** summaries derived from past task records.
- **playbook:** generalized adversarial strategies with recorded use.
- **maintenance:** records of bounded cleanup or summary batches.

Search narrows the selected project's memory view. Empty tabs are normal; the app does not fabricate experience or playbook entries. Several learning and retrieval features are optional and **off by default**. Seeing a record in Memory does not mean it was supplied to the latest worker. The blind tester's memory access is separately restricted to material allowed for its sealed baseline.

The current Memory panel is a **bounded window**, not a complete archive browser: each category returns at most 50 latest matches, and artifact content is fetched only when you open a version. Search matches artifact titles/summaries and selected summary fields, not every byte of stored content. This keeps the screen feasible as records grow, but an old item can be hard to find. Before relying on a large long-lived project, add indexed search, pagination, and counts so the window is explicit. Storage growth and the usefulness of retrieval need separate measurements; a compact screen alone does not prove memory remains small or relevant.

## 7. Handle pauses, changes, and recovery

Select the run in Projects. Its actions and questions appear in **Conversation**, beside the request and transcript. Only actions valid for its current state appear.

1. **Pending question:** read the full question and enter an answer. Click **Answer**. If **Resume run** appears, click it to continue from a supported safe checkpoint. Answering a question does not always restart work by itself.
2. **Mode 4 recovery:** **Start Mode 4 recovery attempt** may appear after a failed or interrupted Mode 4 run, or after an answered pause. It creates a **new linked attempt**; it does not erase the old run. Recovery is limited to supported graph states and accepted child reuse. A button's presence does not promise that all recovery preconditions will pass.
3. **Active run:** **Interrupt run** asks for confirmation, requests a stop, and retains the isolated worktree and record for inspection. This is not a general pause-and-resume control: some interrupted work cannot resume from the same checkpoint.
4. **Idle or paused run:** **Cancel run** asks for confirmation. It does not cancel an active role invocation.
5. **Change the request:** expand **Follow-up scope changes**, enter the new requirement, then click **Record proposed change**. The existing run keeps its original request. After the source run finishes, **Draft new task from change** copies a linked follow-up into the composer; inspect and launch it yourself. **Remove link** detaches that draft from the recorded change.

External tool and permission approval requests also appear in Conversation. Read the exact tool, target, and reason before choosing **Allow once** or **Decline**. Settings configures defaults; it no longer holds the approval queue.

Some interruption and pause points cannot be resumed automatically. When that happens, use the saved run record to understand what completed, then start a new attempt or reconcile the isolated worktree. The app does not silently replay uncertain external work.

## 8. Review and apply code

Live coding work stays in a harness-owned Git worktree. A candidate commit does **not** modify your original checkout. Follow this sequence when a run reports `SATISFIED`:

1. In **Inspector**, confirm the selected run ID, state, protocol, task outcomes, and any open findings.
2. In **Inspector → Tasks and checks** and **Events**, read the checks that actually ran. A reviewer approval is evidence, not a replacement for your judgment.
3. In **Diff**, read the candidate patch. If it is missing, do not infer what changed from the task title.
4. In **Diff**, read **Apply to project checkout**. If it says Apply is blocked, resolve the stated condition first. Common conditions are a dirty original checkout, a moved original `HEAD`, or an unavailable candidate commit.
5. When **Apply candidate** is available in Diff, click it and read the confirmation, including the expected before/after commits and file summary. Confirm only if the patch is the one you want.

For one repository, Apply uses a Git **fast-forward** with expected commit checks. For a combined project, it checks each source HEAD and clean state, prepares source commits, then fast-forwards each source and the combined project. Those source updates are sequential, not one atomic Git operation. A disposable injected failure at the second source merge verified rollback of the first source and a successful retry. If rollback itself fails, the app records `candidate.apply_partial_failure` for manual recovery; that branch remains untested. A source that changed after the preview blocks Apply. Apply does not push to GitHub. Mock runs have no candidate to apply.

## 9. Diagnose common situations

| What you see | Likely explanation | Check |
| --- | --- | --- |
| Graph, Agents, or Inspector is empty | No run is selected, or the selected run has no records of that kind. | Select a run in Projects; check its mode. |
| `Connected` with no activity | Connection is healthy but no run is active. | Check the selected run state and Events. |
| `Offline` | The browser lost its local event stream. | Use **Open Terminal** in the launcher; if needed, restart the app. |
| **Plan task** is disabled | No project is selected, the request is blank, or a submission is in progress. | Check Projects and the Request field. |
| **Confirm task and run** is unavailable | The request changed, the proposal was already used, or another submission is in progress. | Revise or create a proposal for the current task and settings. |
| A coding run fails before editing | The repository may be dirty, authentication may be unavailable, or a required boundary may have failed. | Read the error banner and latest Events. |
| `AWAITING_USER` | The supervisor recorded a question or resource pause. | Open Conversation; answer, then use an offered resume/recovery action. |
| Settings shows quota `unknown` | The account endpoint supplied no usable quota window. | Do not treat it as unlimited or zero; refresh when signed in. |
| Inspector shows `0` tests | No test evidence was recorded for this run. | Check the selected mode; Mock and Mode 1 do not require Mode 3's test workflow. |
| Apply is unavailable | No accepted candidate, or an apply precondition is unmet. | Read the exact reason in Diff and inspect Git state. |
| The browser was closed during work | The supervisor continued locally. | Reopen with **Open Terminal**; select the run. |

If the native app itself cannot start the service, its window reports the process exit information. The service keeps run history locally across restarts, but an unfinished in-memory turn can be interrupted and may require recovery.

## 10. A mastery path that costs no model usage

Work through these in order with **Mock** runs:

1. **Trace one run:** create a Mock run, locate its abbreviated ID in Projects and Inspector, find the matching creation and completion events, and explain why its Diff is empty.
2. **Compare two runs:** start a second Mock request in the same conversation. Switch between the two Runs entries and watch Graph, Inspector, Agents, and Events follow the selection.
3. **Filter evidence:** use Events search, source, and type filters. Click a row and identify its sequence number, timestamp, source, run ID, task ID, and payload. Clear the filters before leaving.
4. **Inspect a role:** select the mock worker in Agents and find its task and status in Inspector. Distinguish that agent invocation from the run and task records.
5. **Rearrange safely:** move and maximize panels, switch Compact/Grid, refresh the browser, and then Reset. Notice that layout and run selection persist independently of the underlying run.
6. **Draft a follow-up:** on a completed mock run, record a proposed scope change in Conversation and draft a linked new task. Read the draft there. Use **Mock demo** if you choose to simulate it.

After these exercises, you should be able to answer: **Which project am I in? Which run is selected? What mode did it use? What happened? What evidence supports the result? Is there a candidate? What action, if any, is waiting for me?**

## 11. Literal guide to the dense panels

### Projects: what belongs to what

The top row registers a **directory path**. **Add** makes it a project; for an ordinary folder, registration also creates local Git history as described above. The **Projects** list can contain several registered roots. Clicking one sets the current project, which is named with its absolute path in the header. The indented **Inside selected project** section then contains the setup, conversations, conversation folders, and runs for **that one selected project**. The conversations in your screenshot belong to `eval-ledger-check`; they are not separate projects. They are local chat records, not filesystem folders. **Runs** below them are all attempts for that project, including runs linked to a conversation; the Runs list is not nested under a particular conversation.

**Project setup** holds the display name, optional organizational folder, project instructions, and **Combine with…** for two source roots. The project folder selector changes sidebar organization, not disk location. **Conversation folders** similarly groups chats in the interface. A bare **New conversation** is an automatically titled, empty chat; rename it in Conversation folders or delete it from its row if you do not need it. **New** creates a chat immediately. A run row shows its state, shortened ID, mode, task count, and request; clicking it only selects its evidence. The full project path in the header and **Files** panel tells you where the actual source files live.

### Events: the audit trail

An event is one recorded occurrence. Its **sequence number** orders events within the project; the clock time can be identical for several events. **Type** says what happened, such as `run.created`, `task.transition`, or `mock.completed`. **Source** says who emitted that record, not which repository file caused it:

| Source | Literal meaning | Example |
| --- | --- | --- |
| `engine` | The harness supervisor recorded its own state change or decision. | A task transition or routing choice. |
| `codex` | A live Codex role or its backend supplied an event. | Model/backend activity. |
| `human` | A user answer, request, or override was recorded. | Answering a pause. |
| `mock` | The no-model demonstration backend emitted it. | `mock.started`. |

The **Types** menu is not a complete catalog. It contains distinct types **seen in the events currently loaded for the selected run**; with no run selected, it covers the loaded project events. A mock run exercises only a handful of types. A long live run can have many more. The popup groups them by prefix and scrolls; the menu label states how many types have been seen. **Older** loads earlier pages, which can introduce more types. Search matches type, source, and the stored fields. The task, source, and type controls combine as filters; clearing them restores the loaded rows.

Click an event to see its run ID, task ID, source, and **recorded fields (JSON)**. JSON is the exact structured payload saved at the time. It matters when you need a reason code, before/after state, commit, tool details, or an evidence ID. For routine progress, the type and selected run state are usually enough. Do not interpret an absent JSON field as a zero value or a completed check.

### Agents: role invocations, not people

Each row is **one invocation of a role**. The same role can appear several times when work is revised or resumed. **Context** routes/plans, **worker** edits or proposes work, **reviewer** checks a candidate, **adversary** writes blind tests, **explorer** investigates a baseline, and **communicative** handles Ask. A Mock run records a simulated worker. These labels describe responsibilities within a run, not separate human accounts.

The status is the invocation outcome, not necessarily the whole run outcome. **Task** is the work unit it served; **Session** is the backend thread ID if one was reported; the time is when it started. A dash for Session means none was recorded. Clicking a row selects that invocation in **Inspector**, where you can see related checkpoints, thread handoffs, and recent events. This separation helps explain a run with multiple workers or review rounds without flattening them into one chat transcript.

### Settings quota and Inspector debug evidence

**Settings → Account quota** is at the top of the panel. It shows account-wide rate-limit windows returned by Codex App Server. A ring reading **67% left** means the source reported 33% used; it is not a per-run token budget or a measurement of this run's consumption. **Refresh** asks for current account data. Historical lifetime and peak daily token counts are in **Historical token totals** below the rings.

The run can still record account quota snapshots for audit and resource admission, but the interface does not present those snapshots as a run cost. **Inspector → Adversarial energy · debug** appears only for runs with Mode 3 energy records. It includes every loaded record's task ID, signed change, policy version, and evidence JSON. A new confirmed defect can add to outstanding concern; a verified resolution can subtract it. Mock and simple Mode 1 runs usually have no such records.

### Conversation: actions on the selected run

**Conversation** holds the selected run's questions, approvals, interrupt/cancel/resume actions, and linked follow-up drafts. **Answer** records a response to a pending question. **Resume run** continues only from supported safe pauses. **Interrupt run** requests a stop; **Cancel run** cancels an inactive attempt. **Start Mode 4 recovery attempt** makes a new linked attempt after a supported failure or pause. **Record proposed change** preserves a new requirement without rewriting the original request; **Draft new task from change** copies a linked follow-up into the composer. **Diff** holds the separate **Apply candidate** action that changes the original checkout after a checked preview and your confirmation. None of these actions pushes to GitHub.

### Inspector: tests in context

Inspector now lists tests and findings directly beneath the task they concern. A test row names its outcome and candidate commit when recorded. Expand it to read the saved evidence. A finding row shows whether it remains open; expand it for the review evidence. The summary counters still show total tests and open findings. There is no separate Tests tab, because a test result needs its task and candidate to be interpretable.

### Exact label and control reference

Use this section when a word on screen is unclear. A **selected project** supplies the directory and project settings. A **selected conversation** supplies its transcript. A **selected run** supplies Graph, Events, Inspector, Agents, Diff, and the candidate workspace in Files. These selections are related but not identical. Selecting a run does not start, resume, or apply it. Short IDs are the first eight characters of stored IDs; use the full ID in event details when distinguishing records.

#### Header, panel row, and layout

| Label | Literal meaning or action |
| --- | --- |
| **PROJECT · name · path** | The currently selected registered project and its absolute source path. **NO PROJECT SELECTED** means choose one in Projects. This label does not identify the selected run. |
| **● Connected / ○ Offline** | Whether the browser's event stream is connected to the local supervisor. Connected does not mean a model is running, authenticated, or within quota. |
| **Projects / Conversation / Settings / Graph / Events / Inspector / Agents / Memory / Diff / Files** | Buttons that open, focus, or close those panels. The button's current action is also in its tooltip. A number beside Conversation counts pending approval requests. |
| **×** on a panel tab | Closes that view. It does not stop a run or delete its records. The same symbol inside a detail card clears that card's selection. |
| **Maximize / Restore** | Expands the focused panel group or restores its previous layout. |
| **Compact / Grid** | Switches between a tabbed arrangement and a multi-panel arrangement. |
| **Reset** | Restores the default layout for the current screen size. It does not reset projects, settings, runs, or data. |
| **Dismiss** | Hides the current error banner; it does not retry the failed action. |

#### Projects

| Label | Literal meaning or action |
| --- | --- |
| **Directory path** | Absolute filesystem path to register. You can paste or edit it. |
| **Browse… / Choosing…** | Opens the macOS folder picker; Choosing means the picker is still open. Selection only fills Directory path. |
| **Add** beside Directory path | Registers that directory and selects the resulting project. Registering an ordinary folder creates local Git history and a `.git` pointer there. |
| **Projects** | All registered roots. A named organizational folder may group several project rows; it is not a disk directory. |
| **Project row: name / path** | Click to select that project. A combined project shows its source-folder count instead of one path. The selected row controls all indented content below. |
| **Inside selected project** | Everything below this heading—setup, conversations, folders, runs—belongs to the named project. |
| **Project setup** | Disclosure for source combination, organizational folder, display name, and standing instructions. Opening it changes nothing. |
| **Combine with… / Combine** | Select another registered single-root project, then create a combined project from both. It is a new project record, not a merge of the original checkouts. |
| **New folder / Add** inside Project setup | Creates an organizational project folder in this app. It does not make a filesystem folder. |
| **Display name / Project folder / No folder / Save project** | Set the selected project's visible name, its organizational grouping, or neither; Save project stores the typed name and instructions. The folder selector saves its change immediately. |
| **Project instructions** | Standing guidance included in future live turns for this project. It is not the current task request. |
| **Conversations / New** | Lists this project's chats; New creates and selects an empty one immediately. These are not Codex Desktop chats. |
| **Conversation row: title / time** | Click to select its transcript; the time is its last update. If it has linked runs, selection can also select the latest linked run. |
| **Delete** beside a chat | Deletes its local transcript and organization after confirmation. Its linked runs and audit records remain. An active or paused linked run blocks deletion. |
| **Conversation folder / No folder** | Moves the selected chat into a named group in this app, or back to the ungrouped list. It does not move repository files. |
| **Conversation folders / New folder / Add / Conversation title / Rename** | Open chat organization, create a group, or rename the selected chat. The New folder here is distinct from the project-folder field above. |
| **Runs N** | All recorded attempts for the selected project; N is the list count. This list is under the project, not under one chat. |
| **Run row: state / short ID / mode / task count / request** | Click to select an attempt and load its evidence. The mode is `MOCK`, `DIRECT`, `REVIEW`, `ADVERSARIAL`, or `COMPOSITION`. |

#### Conversation and actions

| Label | Literal meaning or action |
| --- | --- |
| **USER / assistant · time · run ID** | Speaker, local timestamp, and linked run when present. **Request** marks a run request shown when the selected chat has no matching user message. |
| **Request** | Composer text for the next action. Typing does not send it. |
| **Attach image or text file / filename ×** | Upload a supported attachment for the next request; × removes it from that request's attachment list. It does not delete the original file. |
| **Default model / default effort / approval summary** | Current project settings that will be sent with the next action. They are a summary, not controls; edit them in Settings. |
| **Ask (live)** | Sends a live, read-only Codex discussion turn in this chat. Selected external tools may act on their own targets. No implementation run is created. |
| **Plan task** | Has a read-only context agent inspect the request and directory and propose a live mode. It does not begin coding. **Working…** means a submission is in progress. |
| **Mock demo** | Starts a model-free simulated run directly. It does not implement the request. |
| **Proposal · Mode N · revision N** | The context agent's current plan and selected live mode. Revision increments after feedback. **Summary**, **rationale**, **steps**, **Questions**, and **Uncertainties** are parts of that proposal, not completed actions. |
| **Challenge or revise the proposal / Revise** | Enter an objection or correction and ask the planning agent for a new revision. You can repeat this before confirming. |
| **Confirm task and run** | Starts the exact proposed request and selected mode. It is disabled if the request has changed; create a new proposal in that case. |
| **Interrupt discussion / Resume discussion** | Stops an active Ask turn, or answers and resumes a paused Ask. The answer field applies to that discussion pause. |
| **Run ID · state / Answer / Resume run** | The selected implementation run, a question it asked, and a supported continuation after the answer. Recording an answer does not necessarily resume it. |
| **Interrupt run / Cancel run** | Interrupts active implementation work or cancels an idle/paused attempt, after confirmation. Interrupt is not a promise of same-checkpoint resume. |
| **Start Mode 4 recovery attempt** | Creates a linked new attempt when that recovery route is available. The original run remains in history. |
| **Follow-up scope changes / Record proposed change / Draft new task from change / Remove link** | Record a later requirement without rewriting the active request; copy it into a new composer draft; or detach that draft's link. Recording alone does not start work. |
| **Approval requests / External tool / File change / Additional access / Command** | A pending tool-access request and its category. Read the shown server, tool, arguments, path, and reason. **Allow once** grants that single request; **Decline** refuses it. |
| **▣ file pointer** | A `[[file:...]]` or `[[candidate:...]]` link. Click to open the target in Files. Candidate pointers require the matching run workspace. |

#### Settings

| Label | Literal meaning or action |
| --- | --- |
| **Account quota / N% left / Resets… / Refresh** | Account-wide rate-limit window and its reported reset time; Refresh asks App Server for current data. It is not the selected run's token count or cost. **Unknown** means no usable sample was returned. |
| **Historical token totals / Lifetime tokens / Peak daily tokens** | Expand for account history reported by App Server. These are not per-project or per-run totals. |
| **Project settings · saved for this project** | The controls below persist for the selected project. Changes affect new turns and tasks; an active turn keeps its launch snapshot. |
| **Model / Account default** | Choose an available model, or let Codex select its account default. |
| **Reasoning / Model default** | Choose a supported reasoning effort, or use the model default. Changing model clears an incompatible prior effort choice. |
| **Worker approvals / Decline requests / Ask me** | Default response to supported permission requests. Ask me can show an individual request in Conversation; it does not permit direct coding-run command writes outside the candidate worktree. |
| **App / None** | Select one callable App Server app for future Ask or worker turns, or none. A listed app is not proof that its invocation path works end to end. |
| **External tools · saved for this project** | Opt-in isolated browser, Roblox Studio, and Mac-app MCP tools for new Ask or worker turns. Unchecked tools are not exposed to those turns. |
| **Not installed / Check / Checking… / N tools** | Installation status and an MCP connection check. A successful check means the server exposed N tools; it does not mean a model used them or an action succeeded. |
| **Accessibility on/missing / Screen Recording on/missing** | Permissions reported by the Mac helper during Check. Mac action reliability still depends on the particular application and task. |

#### Graph, Events, Inspector, and Agents

| Label | Literal meaning or action |
| --- | --- |
| **Graph node / State / Mode / Scope / Dependencies / required / optional** | One work unit, its current state, selected mode, permitted focus, upstream work it waits for, and whether the parent graph requires it. Clicking a node opens its details; it does not execute it. |
| **Candidate / Open child run → / ← Parent** | Candidate commit associated with a node; select its child run for detail or return to the parent run. |
| **Collapse dependents / Expand dependents** | Hide or restore nodes downstream of the selected graph node. This only changes the drawing; it does not cancel work. |
| **+ / − / fit / lock** | Graph zoom in, zoom out, fit nodes in view, and lock or unlock graph movement. |
| **Search events / All tasks / Sources · N seen / Types · N seen** | Filter loaded events by payload text, task, source, or exact type. N counts distinct values observed in the loaded selected-run events, not all types the program can ever emit. |
| **Older / N shown** | Load an earlier project-event page; N is the number of rows after current filters. Older is bounded and can become disabled at the end or after the browser load cap. |
| **Event row: number / time / type / source** | Sequence within the project, timestamp, event name, and emitter. Click for the stored fields. Same-time events can still have different sequence numbers. |
| **Recorded fields · JSON** | Exact structured event payload. Read it for reason codes, state changes, commits, and evidence IDs; an absent field is not an implicit pass or zero. |
| **Inspector: State / Protocol / Tasks / Agents / Tests / Findings** | Selected run's state and mode; final tasks over all tasks; invocation count; recorded test count; open finding count. Mock's `0` tests means none ran. |
| **N events / N waiting / Latest** | Loaded events for this run, pending human requests, and newest loaded event type. Latest is not automatically the run's final verdict. |
| **Tasks and checks / Test / Finding / Commit** | Work units and their recorded checks, review findings, and candidate commit IDs. Expand Test or Finding to see saved evidence. |
| **Recent agents / Task checkpoints / Thread handoffs / Recent task events** | Last role calls; saved task milestones; backend-thread transitions; and recent records for a selected invocation's task. Empty subsections mean no such record was returned. |
| **Adversarial energy · debug / signed delta / Policy / JSON** | Mode 3's internal concern ledger, policy version, and supporting record. It is not electricity, quota, run cost, or a quality score. A verified repair can reduce outstanding concern. |
| **Agents: role / status / Task / Session / time** | One role invocation, its outcome, linked work unit, reported backend thread ID, and start time. A dash for Session means no ID was recorded. Click a row to focus its evidence in Inspector. |

#### Memory, Diff, and Files

| Label | Literal meaning or action |
| --- | --- |
| **Search memory** | Narrows the selected project's returned memory entries. It does not search every byte of every old artifact. |
| **artifacts / experience / playbook / maintenance** | Stored content versions; past-task summaries; reusable strategies; and cleanup/summary batch records. These are local harness records, not four agent conversations. |
| **vN / status / kind / origin / visibility / N uses** | Artifact version, lifecycle state, category, source, permitted audience, and recorded use count. They do not prove the latest run received that artifact. |
| **versions / Dependencies / vN content / SHA-256** | Earlier artifact revisions, linked records, selected revision text, and its content hash. **Content truncated** means the view did not show the whole stored text. |
| **Diff: Commit / textual diff** | Candidate commit ID and recorded patch. **No candidate diff** means no diff is available for the selected run, commonly for Mock. **Diff truncated** means inspect the candidate through another route before relying on the preview. |
| **Apply to project checkout / HEAD → candidate** | Preview of the original checkout's expected current commit and proposed candidate. **Apply candidate** asks for confirmation, then updates the original checkout if its safety checks still pass. This does not push to GitHub. |
| **Directory / Project / Selected run workspace** | Files source: original registered root or the selected run's isolated candidate workspace. Switching this control does not apply candidate code. |
| **Up / Refresh / Copy root path / Filter files** | Move to parent folder, reload the current listing, copy the source root's absolute path, or filter names in the current listing. |
| **▸ folder / filename / N B** | Enter a subfolder, select a file for preview, or read its size in bytes. |
| **Open / Download / Copy path / Close** | Open file in a browser tab, save a copy, copy its absolute path, or close its preview. Open and Download do not modify the repository. |
| **File unavailable / Too large for inline preview / No inline preview** | The selected path is absent from the current listing, exceeds the preview limit, or has an unsupported preview type. Open or Download may still work subject to the file-serving limit. |

#### Empty states and status words

| Text | What it does and does not establish |
| --- | --- |
| **Select a project** | No project is selected. Choose one in Projects before using project-scoped controls. |
| **Select a run / No run selected** | No run is selected for this panel. Pick a row under Runs; merely selecting a conversation may not select the run you intended. |
| **No agents recorded / No checkpoints / No handoffs / No recent events** | No matching record was returned for the selected run or role. It does not imply a hidden action took place. |
| **No matching artifacts / experience summaries / playbook entries / maintenance batches** | The current project's bounded Memory result has no entry in that category, or the search excludes it. |
| **No candidate diff / No accepted candidate** | Diff or Apply has no candidate available for this run. A successful Mock run normally has none. |
| **CREATED / ROUTING / READY / RUNNING / VERIFYING / AWAITING_USER / SATISFIED / FAILED / INTERRUPTED / CANCELLED** | Run and task states. Use the state table in Section 5 for the exact next action. `SATISFIED` means the selected mode's gate passed, not that every possible test passed. |
| **pending / answered / completed / open** | Status of a question, role invocation, or finding according to the adjacent label. `open` on a finding means its issue is unresolved; `completed` on an agent means that invocation ended, not necessarily that its run succeeded. |

## 12. What is still unproven

| Capability or claim | Evidence status |
| --- | --- |
| Installed app starts, runs Mock, records evidence, and stops | **Verified.** |
| Mode 1–4 controller paths and role isolation | **Development-tested.** Fresh live Mode 3 and Mode 4 disposable runs reached `SATISFIED`; one continuous native-launcher → UI Run → UI Apply trial remains untested. |
| Model-driven isolated browser action and read-only Studio discovery | **Verified** through the separate Personal Harness App Server on disposable/read-only targets. A Studio edit is **untested**. |
| Standalone Mac helper permissions, Finder observation, and Calculator input | **Verified directly.** Model-driven Mac observation and reversible action also passed on a disposable target. |
| Read or direct command write outside a registered repository | Outside reads succeeded in live tests. Coding-run command escalation is now declined; the earlier approved outside-write attempt is retained as a historical failure. Selected external tools have separate direct-action boundaries. |
| Ordinary non-Git folder as a Personal Harness project root | **Verified** in a disposable Run/Apply test; registration creates local Git history. |
| Two repositories in one candidate | **Verified** in disposable combined-project Run/Apply tests, including file ↔ directory replacement and rollback after an injected second-source merge failure. Live model-driven combined work and rollback failure remain untested. |
| Optional Desktop MCP bridge invoked by Desktop | **Untested**; the adapter is built but not installed there. |
| Better quality or lower model use than ordinary Codex | **Unknown**; no scored comparison has run. |

The immediate acceptance check is one complete **native launcher → its browser UI → plain-folder Mode 1 Plan → Confirm → Run → reviewed Apply → restart** on a disposable fixture. After that come a live combined-project task, live approval-boundary probe, and blind-role canary. The ordinary mid-Apply rollback path passed a disposable fault-injection check; rollback failure still needs a controlled test. The [current test plan](FILE_ACCESS_TEST_PLAN.md) defines their pass conditions and separates later reliability tests from Desktop comparisons. The [evaluation plan](M10_EVAL_PLAN.md) starts with an independently checked installed-app task before any comparative benchmark. The underlying design and evidence are in [Progress](PROGRESS.md), [terminal validation](M8_WORKING.md), and [Desktop adapter status](M9_WORKING.md). You can use this guide without reading those engineering reports.

For a later performance and notification design, see the [telemetry plan](PERFORMANCE_TELEMETRY_PLAN.md).
