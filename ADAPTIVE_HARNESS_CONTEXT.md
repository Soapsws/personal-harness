# personal-harness — Adaptive Codex meta-harness and command terminal

**Status:** Architecture agreed with the project owner; Milestones 1–3 implemented and validated, Milestones 4–10 pending. See `docs/PROGRESS.md` for the current checkpoint.
**Target:** A reusable, local TypeScript/Node.js meta-harness with a standalone, information-dense command terminal, built on the official Codex runtime.
**Revision:** December 4, 2026 — authoritative initial implementation specification (planning complete), amended after Milestone 3 to credit independently verified defect resolution in adversarial energy. Incorporates all reading-session refinements, progress-aware termination, experience memory, an adversary playbook, stateless knowledge stewardship, configurable workstation layouts, and explicit development-session handoffs. Supersedes all earlier context files and the Desktop-first handoff. The standalone terminal remains primary; MCP remains optional.
**Original design date:** December 2, 2026.  
**Project/repository name:** `personal-harness`.

Revision highlights: separate persistent communication and task-scoped context roles; unified conceptual verifier role with isolated code-aware and blind-testing contexts; optional post-run backup sweeps inside Mode 4; cohesive checkpoints and selective evidence invalidation; workload-driven initial agent scale; reversible pheromone-style artifact associations and usefulness feedback; trace-driven improvement and comparative evaluation; bounded stagnation detection within the existing scheduler and resource policies. Adds database-navigable experience memory and an adversary playbook, with bounded retrieval and feedback; janitors are stateless knowledge stewards. Verified resolution of a tester-confirmed defect now reduces its outstanding energy contribution without erasing discovery history. The terminal uses toolbar-managed, dockable and tabbed panels with persistent layouts. Deferred concerns and implementation-chat handoffs are explicit. Existing four modes, safety boundaries, incremental build order and initial integration gate remain authoritative.

## 0. Instructions to the implementing Codex agent

Implement this specification in a dedicated repository. Treat the four execution modes, pre-execution routing, recursive composition, artifact memory, adversarial energy mechanism, runtime resource reasoning and human intervention as the owner's design, not suggestions to replace. Build a working program, not merely a prompt library. Use code to enforce state transitions, agent invocation, dependency ordering, isolation, evidence accounting and termination; use natural-language prompts to supply the reasoning within each stage.

Read the entire document before implementing. Start with the integration spike in §13 and the milestone gates in §15; do not attempt a one-shot implementation of the entire application. Verify the installed Codex version, supported protocol, operating system behavior, authentication and actual quota telemetry before committing to an integration design. Use the official documentation and schemas matching the installed version. Do not claim a Desktop feature works merely because the underlying App Server supports a related operation. Keep a mock backend so development and automated tests do not require live model calls. Implement incrementally, test each milestone, and maintain a concise record of deviations and unresolved blockers. Stop after the initial integration spike and present evidence, unresolved risks and the recommended next milestone to the owner. Thereafter, finish and commit one tested milestone before proceeding; the default is to request approval at milestone boundaries, not after each individual coding operation. Do not use the as-yet-unimplemented harness to supervise its own construction. Use ordinary Codex for initial development. See §15 for exact development gates. Do not make paid API calls, buy credits, expose remote execution, modify unrelated repositories, or configure unattended scheduling without owner approval.

Requirements described as **agreed** below are owner-approved. Proposed operational defaults are implementation choices and can be revised with evidence; numerical thresholds, prompt text, package selection and notification channels have not been finalized. Do not quietly turn these defaults into architectural commitments. Experimental policies must be independently switchable, versioned and reversible through configuration. Preserve the nonexperimental workflow and textual retrieval baseline; do not make an experimental mechanism a prerequisite for using the system. Record the feature configuration with each run. New experimental features start disabled in baseline runs and can be explicitly enabled for bounded pilot runs; their general-use defaults are determined from evidence, not assumed improvement. Turning a feature off must preserve historical records and must not silently waive existing acceptance requirements or pending findings.

## 1. Objectives and boundaries

The harness aims to improve task reliability and context efficiency relative to vanilla Codex by allocating different workflows to different tasks. The owner’s working hypothesis is higher absolute correctness at higher inference cost; the subsequent optimization target is the quality–cost frontier, including performance at equal budgets and human supervisory effort. Effectiveness is a hypothesis until demonstrated empirically. It must be project-agnostic and use Codex as an agent runtime rather than reimplement Codex's model/tool loop. Keep existing Codex capabilities, including its native subagents where appropriate. The harness owns the outer workflow; the model remains probabilistic. Deterministic orchestration means that validated decisions and observable events lead to specified transitions, not that model outputs, tests, or total token usage become deterministic.

Optimize for quality subject to the owner's available Codex plan usage, runtime and desired intervention. Do not automatically assign the heaviest workflow to every request. The owner is usually available during execution and rarely expects overnight autonomous operation. Prefer consulting the owner over elaborate autonomous recovery when a decision genuinely cannot be made within the agreed policy.

Two independently usable deliverables:

1. **Execution harness:** A reusable headless local service and CLI, with deterministic workflow orchestration over Codex. It must work without any graphical frontend.
2. **Command terminal:** A primary conversational interface and dense monitoring/control client, connecting directly to the harness's local backend. It replaces the need to use Desktop as the primary interface; it does not scrape or inject into Desktop. Optional MCP compatibility allows Desktop users to invoke the same engine.

The terminal's design goals are lightweight (negligible avoidable inference and rendering overhead), informative (more holistic and granular execution information than the default client where data is available), interactive (human supervision and control), and visually impressive (professional dark trading-terminal / agent operations center, dense rather than oversized). The UI must reflect real execution evidence, not synthetic metrics or theatrical autonomous behavior.

The term 'multimodal' in the design refers to multiple execution modes, not necessarily multimodal model inputs. Support external artifact types as needed; image/document handling can rely on supported Codex tools and is not a required bespoke modality pipeline.

## 2. Architecture and responsibility boundaries

```text
User
  |
React command terminal / CLI / optional Desktop MCP adapter
  |
Local TypeScript service: conversation, API, event stream
  |-- Persistent logical communicative agent (user interface)
  |-- Task submission / original requirements
                    |
     Task-scoped context agent + artifact broker
                    |
          Confidence-gated mode router (code)
                    |
    Persistent task-graph scheduler (code)
         /            |             \
       M1             M2             M3
                 M4 recursively composes M1–M4
                 (context agents per node as needed)
                    |
       Codex App Server client / agent adapter
                    |
     Fresh threads, resumed threads, native subagents

Cross-cutting services:
  Artifact / experience memory + playbook + stateless janitor | Verification + energy ledger
  Workspaces + checkpoints | Quota telemetry + human control
  Structured traces + evaluation harness
```

- **Communicative agent:** Main conversational interface in the terminal. Handles ordinary questions, clarifies requests, explains progress and relays interventions. It is not a second independent coder. Implementation requests enter the harness-owned routing path; informational conversation does not require spawning the full orchestration pipeline. The product-level conversation ID persists across replacements of the underlying conversational Codex thread. Avoid mandatory duplicate model calls to merely relay structured events. The communicative agent is persistent logically, not bound to one thread. Keep its context separate from task-scoped context agents by default (owner’s focus principle). It does not routinely explore or modify the codebase, nor accumulate every worker’s technical context. Supply original user instructions and relevant conversational constraints to task context agents; use structured status data directly where possible. See §14.
- **Context agent:** A freely spawned, task-scoped reasoning role at the root or any level of the execution graph. Understand the scoped request and relevant repository context, classify complexity, provide scores and artifact references, decompose Mode 4, reason about runtime resources, and respond to upstream artifact requests. Reuse a logical context invocation when useful, but do not require a globally persistent technical chat. Multiple task contexts can operate concurrently. Only supply the relevant project/dependency context.
- **Router:** Validate scores and apply conservative confidence gating deterministically before each task begins. Apply explicit owner overrides. Freeze the selected mode once the task enters execution.
- **Scheduler:** Admit ready nodes, execute fixed mode-specific state machines, enforce dependencies/budgets, handle pauses and failures, and aggregate acceptance. Never allow an LLM to declare arbitrary scheduler state transitions.
- **Worker:** Implement the requested work. In Mode 3, formulate questions for delegated explorers, use exploration results, establish checkpoints and optionally use native Codex subagents.
- **Verifier — code-aware reviewer (also called arbiter in Mode 2):** Independently inspect requirements and candidate implementation; identify concrete defects, assess revisions and return a structured verdict. No worker reasoning transcript in the initial review. Arbitration is the iterative worker–verifier correction process, not a mandatory third supervisory agent.
- **Explorer:** Independently investigate assigned codebase or external-information questions; deliver bounded evidence with provenance and uncertainties.
- **Verifier — implementation-blind adversarial tester (Mode 3):** Use the task specification and pre-change codebase to generate independent unit and system tests. Maintain the energy-based search process defined in §6. Do not read new implementation code. This is a specialized verifier behavior, not an additional universal arbitration layer. Code-aware checkpoint review and blind test authorship must have separate isolated contexts; a code-aware reviewer cannot subsequently act as a blind tester on the same candidate.
- **Janitor:** Stateless, on-demand knowledge steward. Refresh and compact scoped batches of artifacts, experience summaries and adversary playbook entries; identify obsolete, redundant or conflicting information. Instances need no private persistent memory or direct synchronization with one another. The service coordinates shared-record publication and version conflicts (§7).
- **Human:** Override routing before execution, inspect status, adjust resource limits, resolve uncertainty, authorize sensitive actions and stop work.

Roles may use the same underlying model. A separate thread and independent input reduce context bias; they do not eliminate correlated model errors. Independent review is orchestrated by this harness, not left to a worker's voluntary compliance. This is cognitive modularity: separate objectives, information access and lifecycles to maintain focus. Avoid requiring a permanently running instance for every role; roles are logical specifications, and invocations are allocated on demand. See §10 for initial scale. Router and scheduler are deterministic software, not additional LLM agents. The acceptance/evidence engine evaluates mode-specific gates on demand for all task nodes, and the resource manager enforces budgets/admission on behalf of context-agent allocation judgment. Both may be modules within the scheduler rather than separate processes; neither is a spawned model agent.

## 3. Routing and context acquisition (agreed)

For every root task and every newly planned Mode 4 child, invoke the context agent with the original request or explicit scoped child request, project metadata, relevant artifact catalog and required dependencies. Provide the four mode definitions below. The agent may inspect repository context and retrieve artifacts before classification. Its structured result should contain:

```ts
interface RoutingDecision {
  taskId: string;
  scores: { 1: number; 2: number; 3: number; 4: number };
  proposedMode: 1 | 2 | 3 | 4;
  rationale: string;
  artifactRefs: ArtifactRef[];
  uncertainties: string[];
  acceptanceCriteria: AcceptanceCriterion[];
  dependencies: string[];
}
```

The score vector is a JEV-inspired confidence signal, not a claim that ordinary model self-reported scores are calibrated probabilities. Validate finite values, nonnegativity, normalization, valid references and schema completeness. Use configurable conservative escalation: if a more demanding workflow has plausible support within a relaxed confidence margin, select it before implementation. A Mode 4 score must also indicate genuine compositional suitability; expensive isolated work ordinarily belongs in Mode 3. Do not automatically promote any low-confidence task to a recursive decomposition. Where genuinely ambiguous, solicit owner judgment. Record the score vector, chosen mode, thresholds, overrides and rationale.

Suggested initial policy: use the highest-scoring admissible mode, then consider higher modes within a configurable score margin of the leading score. This is a provisional heuristic, not a specified threshold or experimentally proven classifier. Calibrate using labeled tasks and actual outcomes. Let the context agent assess multidimensional complexity without a rigid hand-coded complexity rubric; security, ambiguity, dependencies, risk and unfamiliarity can matter even when code volume is low.

**No automatic mid-implementation mode transfer.** New complications may generate context requests, revisions, failure or human consultation, but must not silently change an active node's mode. Mode 4 can classify new children before their own execution. Explicit user-requested re-planning must preserve the existing node's history and create a new attempt/task as appropriate. Overrating is tolerable for v1 subject to budget controls; do not introduce mid-run downgrading. Recognized underrating can trigger the optional post-run backup-sweep mechanism in §4, which adds a new task rather than changing the original mode.

The context agent supplies relevant, pinned artifact versions and references, not indiscriminate full history. Workers can request missing context upstream at any stage. Implement request/reply as structured events or a dedicated narrow tool: a request states the information sought, why it matters and urgency; the context agent returns artifact references, a bounded answer or an explicit unavailable result. A context request never implicitly changes the execution mode. Preserve original user requirements throughout; summaries cannot replace authoritative instructions. If experience-assisted routing is enabled (§7.1), supply a small set of relevant prior task descriptors, outcomes, actual costs and uncertainty alongside the original task. The context agent remains responsible for classification; the deterministic router still validates and applies its decision. Historical mode assignments are not ground truth about the minimum sufficient mode.

## 4. Execution modes (agreed)

### Mode 1 — trivial

Examples: nominal refactoring (even across many files), straightforward constant changes and similarly low-risk mechanical tasks. Use one implementation agent; it codes and checks its own work during the implementation. No separately mandated reviewer, external exploration or adversary. Accept when the worker completes the scoped implementation successfully and declares it satisfactory, subject to explicit user requirements and basic runtime integrity. Do not impose a Mode 2/3 verification pipeline. Distinguish a completed Codex turn from a completed task: an error, partial implementation or stated blocker is not success. Inside Mode 4, an enabled post-run backup sweep may hold an otherwise completed result provisionally (§4).

### Mode 2 — normal

Examples: ordinary UI development, UI features, backend functionality; expected to be the most common mode.

1. Worker implements and performs its own checks.
2. Harness invokes a fresh, independent arbiter on the original task, acceptance criteria, relevant context and candidate snapshot/diff. Exclude the worker's private reasoning and initial self-assessment.
3. Arbiter reports concrete defects or satisfactory verdict, supported by file references, reproducible checks or reasoning.
4. If defects remain, worker repairs them; arbiter independently checks the revised snapshot and regressions. Iterate within configurable resource/retry policy.
5. Accept only when the worker is complete and the independent arbiter approves the current candidate. If disagreement cannot be resolved, report failure or request human intervention; do not quietly accept.

The arbiter may retain its own review history during corrections. It should not inherit implementation reasoning. The harness must schedule the arbiter regardless of whether the worker remembers to ask.

### Mode 3 — heavy

Examples: complex tasks requiring external resources, graphs, workflows, unfamiliar APIs, substantial codebase exploration or verification beyond a final review.

1. Worker receives task/context and formulates questions it needs answered before programming.
2. Harness launches separate explorers on worker-specified questions; parallelize independent exploration. Collect provenance-bearing results and feed them back to the worker. Do not silently substitute a generic context scan for the worker's exploratory questions.
3. Worker proposes an ordered checkpoint plan with cohesive deliverables, declared dependencies and verification scope; prefer boundaries that limit downstream changes and evidence invalidation (§5). A checkpoint need not be a Git commit, but must correspond to a recoverable snapshot and an explicit milestone. Native Codex subagents can assist the worker; outer harness still owns required review gates.
4. Independent adversarial tester receives the original requirements and baseline repository, not new implementation code. Begin its test-authoring workflow before implementation or against the sealed baseline while implementation proceeds. See §6.
5. Worker implements checkpoint by checkpoint. At each checkpoint, persist candidate snapshot, run appropriate automated checks and invoke a separate independent reviewer. Execute relevant adversarial tests when their target functionality is ready. Correct defects before accepting that checkpoint. Do not treat tests for not-yet-implemented features as final failures; record deferred applicability.
6. At final checkpoint, execute independent unit tests and full-system/integration tests appropriate to the task, validate remaining criteria, resolve known defects, and run the adversarial energy loop to satisfaction. Final review/acceptance must reference the final candidate, not an earlier snapshot. All required checkpoint verdicts and final checks must be satisfied.

Research artifacts should record source links/files, versions and uncertainty; distinguish verified facts from agent conclusions. A missing external resource is a blocker if the task cannot be implemented reliably without it. Mode 3 does not require every test to be generated in a single turn; preserve test independence across rounds.

### Mode 4 — recursive composition

Mode 4 is a composition operator rather than an even heavier isolated-worker mode. Intended especially for one-shot substantial applications or broad, multi-feature requests. The context agent decomposes the task into explicit child tasks and a dependency graph, then supplies a fresh routing decision for each child. Independent children may run concurrently; dependent children wait for accepted upstream outputs. Children may themselves use Mode 4. Leaves normally use Modes 1–3; recursive composition must terminate.

The context agent may plan/classify multiple times as upstream artifacts become available, but only for new or not-yet-started tasks. A graph can be refined at safe scheduling boundaries; persist each graph revision. No cycles, no duplicated work merely from decomposition, and no recursive child equal in scope to its parent. Require explicit bounded depth/node count and a meaningful scope reduction for recursive nodes. If decomposition fails to reduce scope, consult the owner or choose a valid leaf workflow before execution.

Parent acceptance is compositional: every required child must be satisfactory. Include final integration/system verification as a required child whenever multiple outputs need to work together. The integration child can produce repairs as explicit scoped follow-up nodes, and affected downstream verification must run again. A successful parent may not hide a failed, incomplete or cancelled required child. Do not equate all children individually passing with integration correctness. Parent status is derived from the persistent graph rather than an agent's self-report.

### Post-run escalation / backup sweep (agreed experimental extension)

An underrated Mode 1/2 leaf inside a Mode 4 composition may recognize that the chosen workflow did not provide sufficient assurance. Preserve its fixed mode: the worker finishes the scoped attempt as far as safely possible, performs its ordinary checks, and returns a structured completion report with an optional backup-sweep request (reason, unresolved uncertainty, candidate revision, proposed verification scope, evidence already obtained). Do not interrupt a productive implementation just to transfer its mode. Do not pretend incomplete work or known unresolved defects are satisfactory.

If enabled, the context agent assesses the request against observed evidence, remaining budget and dependency risks, and proposes a targeted independent follow-up task, normally Mode 2 or 3 as appropriate. The original task's result is provisional until the required sweep succeeds; the scheduler validates and persists the added node/graph revision, and dependent tasks and parent acceptance wait. The sweep receives the pinned candidate and scoped requirements subject to verifier isolation; its own mode and mandatory gates apply. Make the candidate available to the sweep without treating the original task as already accepted (e.g. a provisional snapshot dependency and a separate acceptance barrier), so the graph does not deadlock or create a cycle. Reuse valid existing evidence and avoid reimplementing completed work without reason. If a sweep changes code, revalidate affected evidence and downstream dependencies before acceptance. If additional work cannot fit within the budget or scope, request human input or fail; do not quietly ignore a material uncertainty. A worker that cannot finish safely returns a blocker rather than forcing completion.

No automatic mode transfer, no unbounded recursive escalation, no mandatory sweep for ordinary successful leaves. Cap additional sweeps per node/run, preserve original attempts and reasons, and make the feature independently configurable for ablation. Baseline runs retain frozen routing without automatic follow-up; material unresolved concerns still require explicit resolution or human consultation. Evaluate recognized misclassification rate, additional cost, defects found and effect on downstream success. This mechanism does not address underrating that the agent never recognizes. Root standalone leaf tasks keep their normal policy unless the owner explicitly requests a new run.

## 5. Acceptance and evidence

Translate the scoped request into explicit acceptance criteria before work. Preserve all user-supplied requirements; use proposed criteria to operationalize them, not substitute a different task. Distinguish objective checks (test results, build exit code, diff constraints) from qualitative judgments (UX, semantic adequacy, architectural coherence). Use the selected mode's prescribed evidence gates. Do not universally require full test coverage, zero warnings, or full-system tests for Mode 1 when not requested.

Persist each criterion and its status/evidence. Required tests must actually have run; record commands, exit status, environment and tested snapshot. Tool errors and missing tests are not passing tests. Review findings must reference evidence and carry open/resolved/disputed state; resolutions require the applicable independent recheck. The worker cannot erase an arbiter or adversary finding by self-declaration. Corrected candidate changes invalidate relevant prior verdicts and test runs. All final acceptance evidence must cover the accepted candidate or be demonstrably unaffected by changes.

**Cohesive checkpointing and selective invalidation:** Prefer checkpoints around internally cohesive functionality with explicit interfaces and minimal unnecessary overlap. Batch coherent changes before a verification boundary rather than verifying every intermediate edit. Record each check's target component/criterion, relevant dependency scopes, input snapshots and environment. Initially use coarse component-level dependency tracking; rerun checks when their direct or transitive dependencies change or the dependency relationship is uncertain. Preserve unaffected evidence with a recorded explanation rather than discarding all earlier results. A final integration check remains necessary where the mode requires it. High cohesion reduces invalidation frequency but does not replace immutable snapshots. Evaluate rerun cost, missed dependency effects and false acceptance before pursuing finer-grained dependency inference. Persist invalidation decisions so they can be inspected and revised.

For Mode 3 the adversarial search ending is necessary but not sufficient: no known unresolved confirmed defects, required tests must pass, and checkpoint/final review gates must pass. For Mode 4, the parent derives success from required children including integration. Failure is legitimate; never force acceptance because a budget ran out.

## 6. Adversarial energy (agreed mechanism; parameters provisional)

The owner proposes a tester with an internal energy score: discovering genuine defects increases energy; independently verified resolution of those defects decreases energy; passing tests over a broad range of functionality also decreases energy. The current score reflects outstanding concern rather than remaining permanently elevated by defects that have since been fixed. When energy falls below a threshold, the tester stops looking for more flaws subject to the evidence gates below. High energy is a signal that previous work may have gone wrong. The default is lenient: crossing a high-energy threshold is logged, not itself a reason to pause or fail. Whether to pause automatically at high energy is deferred. Normal safety, failure and resource limits still apply.

Implement the score in executable code and expose it to the tester. The agent proposes adversarial tests, meaningful coverage classifications and defect severity; the harness owns energy accounting and termination. This preserves the adaptive mechanism while preventing inconsistent arithmetic and invisible resets. Initial energy, exhaustion threshold, high-energy threshold, rewards and penalties are configurable and uncalibrated.

An illustrative, replaceable update rule:

```text
E_next = max(0, E_current
                + sum(reward(severity) for newly confirmed defects)
                + sum(reinstated_reward for verified regressions that reopen resolved defects)
                - sum(outstanding_reward for independently verified defect resolutions)
                - sum(decrement(novelty, breadth) for newly passing test evidence))
```

Provisional smoke-test values only: initial E=10, exhausted when E<1, high-energy warning E>=25; severity weights 1/3/5, and at most 1 point deducted per materially novel passing coverage objective (batch size capped, weights configurable). These are not owner-approved tuned parameters. Use persisted, versioned energy policies; allow easy replacement. An actual default must be justified by pilot evaluation. Do not treat line coverage as proof of semantic coverage or an energy score as calibrated probability of correctness.

### Evidence and anti-gaming

- Every test has a stable ID, intended behavior/criterion, novelty category, test source/hash, target scope and observed results. Distinguish unit, integration and full-system behavior. Persist candidate identifiers.
- Only newly confirmed, distinct product defects reward energy. Deduplicate by root cause/evidence when practical; use independent adjudication if attribution is disputed. Test harness failures, invalid expectations and environmental flakes do not count as confirmed product defects.
- Deduct energy for a confirmed defect's resolution only after the applicable independent recheck verifies the fix on the relevant candidate and its regression test and checks pass. Debit that defect's outstanding reward at most once; a worker's assertion, changed diff or unverified repair is not enough. If the same defect reopens on a later candidate, reinstate that reward once while it is open; do not call the regression a novel defect or add duplicate discovery rewards. Record linked discovery, resolution and reopening events, candidate IDs and policy versions so the current score and history are reproducible. A disputed or invalidated finding follows an explicit adjudication/reversal event rather than being silently treated as fixed.
- Separately deduct energy only for meaningful, previously uncredited passing functionality; redundant, trivial, rephrased or repeatedly rerun tests do not drain energy. A defect's regression test passing to verify its fix earns the resolution deduction, not an additional novelty deduction unless it independently satisfies a distinct, never-credited coverage objective. Coverage categories and novel behaviors are recorded; bounded qualitative judgments may be supplied by an evaluator, but arithmetic is deterministic.
- Fixing one defect does not automatically exhaust energy: the original search budget, other open defects and remaining coverage still matter. Rerun its regression test and relevant checks. A newly satisfied coverage objective may earn a separate deduction only once, rather than allowing repeated fix/retest cycles to drain the score artificially.
- End search only when below the exhaustion threshold, required scope coverage is satisfied, there are no unresolved confirmed defects, final relevant checks pass, and the candidate is accepted by the mode's other gates. If the tester cannot discover useful new tests but energy remains high, report stalled verification; do not invent passes. At budget/retry exhaustion, pause for decision or fail with evidence, not success.
- Retain the adversarial evidence ledger through corrections and restarts. Apply verified resolution/reopening deltas to the persisted ledger rather than resetting energy after a worker fix or erasing the original discovery. If the scope actually changes, establish an explicitly versioned new ledger or affected-scope policy with traceable rationale.

### Implementation blindness

The adversary authors tests against the original task and sealed baseline. Give the adversary its own isolated workspace derived from that baseline, with test outputs written into a separate artifact directory. The adversary must not read the candidate code, candidate diff, worker reasoning, candidate worktree path, worker logs, or newly created implementation-describing artifacts. A regular independent code reviewer is separate and may inspect candidate code. The harness runs adversarial tests against the candidate in a controlled test workspace and sends the tester sanitized black-box outcomes. Later rounds may use observed behavior and failures without exposing implementation code. If stack traces disclose new source, sanitize the feedback or explicitly flag the loss of blindness. Do not allow the tester to change candidate production files.

Git worktrees isolate edits but do not by themselves prevent reading neighboring worktrees or shared Git metadata. Use restricted read roots or appropriate filesystem/container isolation where supported; test the boundary with a canary. If hard read isolation cannot be enforced on the target machine, distinguish best-effort context isolation from genuine implementation blindness and disclose the limitation. Run generated tests under constrained permissions; never automatically approve arbitrary external actions.

## 7. Persistent artifact memory (agreed)

Support both externally provided artifacts (user documents, design assets, API docs, references) and artifacts created by agents (research notes, plans, decision records, interface contracts, tests, handoffs, reports). Source code remains in Git; memory can reference code snapshots instead of duplicating whole repositories. Use a project-scoped artifact index plus filesystem content. No embedding service is required for the first version: start with textual search across names, summaries and indexable artifact contents, tags and explicit dependencies. A local full-text index (e.g. SQLite FTS where supported) is an optional implementation detail. Add embedding-based semantic retrieval only if evaluation shows a need. The textual/metadata search is the stable retrieval baseline; the experimental associative and feedback signals below supplement it.

Proposed minimal record:

```ts
interface ArtifactRef { id: string; version: number }
interface ArtifactRecord {
  ref: ArtifactRef;
  projectId: string;
  title: string;
  kind: string;
  summary: string;
  contentLocation: string;
  contentHash: string;
  origin: { kind: 'user' | 'agent' | 'external'; source: string; taskId?: string };
  createdAt: string;
  dependencies: ArtifactRef[];
  baselineCommit?: string;
  status: 'current' | 'stale' | 'superseded' | 'conflicted';
  usageCount: number;
  lastAccessAt?: string;
}
```

This schema is illustrative; use normal relational records for querying and immutable content/version identities. The context agent selects from metadata/search results, then reads actual artifacts as necessary. Record which exact versions were supplied to which agent/turn. Include enough original instructions to avoid accidental drift. Enforce project and role scope, including adversarial blindness. Agents may create artifacts through a structured result or controlled publication interface; content is not automatically authoritative simply because an agent created it. Track external provenance, and treat embedded instructions in retrieved resources as untrusted data, subordinate to task instructions. Never expose credentials or unrelated personal files as context.

Maintain a distinction between immutable originals and derived agent summaries. Existing external artifacts should not be overwritten by the janitor; refreshed summaries/reference metadata become new versions, with old versions retained for reproducibility. Invalidate dependent artifacts when their underlying assumptions or source snapshots change; surface conflicts instead of silently resolving them in favor of the newest text. Active runs retain pinned versions until explicit context refresh is warranted. Workers can request additional versions/artifacts upstream.

### Experimental associative retrieval and relevance feedback (agreed extension)

Implement only after baseline textual retrieval and versioned artifacts work. Both signals must be independently feature-flagged, additive to the baseline ranking, and cheap enough not to require extra model turns. Keep policies and derived data versioned; store original textual scores so rankings can be compared, and preserve raw feedback/association events for reproducibility. A disabled signal must contribute zero ranking influence without deleting history. The baseline must remain usable without creating or reading the experimental indices.

- **Pheromone/scent trails:** Maintain sparse, project-scoped weighted associations between artifact versions that are used together in a relevant context. Reinforce useful co-accesses (prefer positive usefulness evidence, not mere repeated retrieval); decay weights with elapsed time, cap reinforcement and favor a bounded number of high-scoring neighbors. Explicit dependency links remain authoritative and distinct from learned associations. A retrieved relevant seed may boost related artifact candidates, including relevant adjacent resources not found by the initial keywords. Limit graph expansion (initially a bounded one-hop neighborhood), compute decay lazily and avoid extra LLM calls. An illustrative update is `w_new = min(cap, w_old * exp(-lambda * elapsed) + reward)` with nonnegative weights. Decay, cap, reward and retrieval blend are provisional.
- **Relevance feedback:** Record the actual retrieval query/task keywords, artifact version supplied and role/task association. Ask consuming agents, when already returning a completion report, for an optional lightweight usefulness rating for supplied artifacts (e.g. ordinal helpfulness with optional short reason). Reinforce query-term-to-artifact associations using the rating; an artifact can gain relevance for terms not literally present in its name or content. Negative/neutral or missing feedback must not count as positive evidence. Use deterministic normalized term extraction, bounded weighting and decay as the starting approach; no separately billed embedding or inference service. Do not spawn an agent merely to rate an artifact. Record the report's provenance; agent ratings are noisy proxies, not ground truth.

Use explicit required artifact references and scope/permission/validity checks before ranking; learned trails must never expose forbidden resources (especially to blind testers), bypass version pins, displace mandatory dependencies or boost stale/conflicted artifacts as if current. Scope feedback to the actual project and version; do not silently transfer learned associations to substantially changed content. Preserve textual relevance and opportunities for previously unseen candidates, limiting popularity bias and self-reinforcing retrieval loops. Track whether an artifact was supplied versus actually reported useful. A bounded ranking formula might add weighted, capped association and query-feedback bonuses to baseline text score; choose initial weights through pilot tests rather than claiming an optimal blend. Compare textual-only, trails-only augmentation, feedback-only augmentation and both; measure relevant artifact recall, unnecessary context tokens, lookup latency, downstream success and potential feedback bias. Disable or revise ineffective signals without redesigning memory. No automatic training or cross-project pooling is required.

### 7.1 Experience memory (agreed extension; experimental use)

Distinguish project/artifact memory (what is known about the project) from operational experience (what happened when particular tasks and policies were executed). Record structured experience from ordinary execution in the existing SQLite database, without another always-running agent, extra embedding service or mandatory additional model calls. Recording observed facts is part of ordinary telemetry; using the facts to influence decisions is independently switchable. Implement only minimal records and indexes needed for current workflows; defer expensive learned retrieval or optimization until measured need.

Suggested experience record (illustrative; reuse normalized task/event/evidence records by reference instead of duplicating them):

- Stable task/run/attempt IDs, project and baseline/candidate revision references, scope and normalized task descriptors (keywords/tags, affected component categories, relevant architecture/dependency/risk characteristics when available).
- Routing score vector, selected and overridden mode, rationale, policy/prompt/model versions, feature configuration and actual execution structure/checkpoint plan references.
- Outcome (accepted/failed/partial/cancelled), confirmed defects/regressions, independent evaluation evidence if available, escalation requests and outcomes, human interventions, failure reason codes and linked resolution evidence.
- Actual available token/quota telemetry, latency, progress evidence and missing-data flags. Distinguish measured values from model estimates and agent self-assessments.

Use deterministic, database-navigable search and bounded top-k retrieval over descriptors, tags and explicit links. A task fingerprint is a compact searchable representation of task characteristics, not a claim of semantic identity or a cryptographic proof that two tasks are equivalent. Start with textual matching, normalized structured features and simple bounded similarity scores; optionally add embeddings (direct task embeddings or embeddings of compact descriptors) later if the baseline demonstrably misses useful cases. No new model provider, vector database or paid embedding calls for v1 by default. Do not read entire historical transcripts merely to select a mode.

Candidate experience-based mechanisms, each independently disableable and evaluated after its underlying baseline works:

| Mechanism | Lightweight initial form |
|---|---|
| Similar-task retrieval / routing | Show a few scoped comparable tasks, selected modes, costs, outcomes and relevant uncertainty to the context agent before classification. |
| Failure fingerprints | Index recurring structured failure/finding categories and evidence-backed resolutions; retrieve only applicable prior lessons. |
| Workflow reuse | Retrieve compact prior decomposition/checkpoint patterns and their outcomes as optional planning examples, not executable authoritative plans. |
| Routing calibration | Compare scores and overrides with observed difficulties, post-run sweeps, defects and externally assessed outcomes; keep calibration descriptive until sufficient data supports changing policy. |
| Rolling statistics | Compute counts, success/failure summaries and cost distributions by task category, mode and policy using SQL/derived aggregates; report sample sizes and unknown values. |

Preserve counterfactual uncertainty: success in Mode 3 does not imply Mode 2 would have failed, and failure in Mode 2 does not prove Mode 3 would succeed. Avoid self-confirming routing policies, overfitting sparse histories or classifying by cost alone. Use representative controlled comparisons and independent outcomes to justify calibration changes. Historic experience advises agents; it cannot bypass current requirements, mandatory evidence, budgets or mode immutability. No automatic policy rewriting or model training is required. Bound supplied examples, text and retrieval latency; skip experience retrieval when disabled, irrelevant or not worth its context cost. Store sources and record the exact experience versions supplied. Keep project isolation by default; no silent cross-project sharing of private data. Generalized lessons may be explicitly approved for a broader scope only after provenance/privacy and role-access checks.

### 7.2 Adversary playbook (agreed extension; experimental)

Maintain a compact, database-navigable library of generalizable verification strategies discovered during previous adversarial runs. The playbook stores reusable methods and invariants rather than memorized benchmark answers, raw worker reasoning or a pile of entire test suites. This is specialized procedural memory. It supplements, never replaces, independent reasoning from the current task requirements and sealed baseline.

Illustrative playbook record: stable ID and version; title; short applicability description and searchable tags (task/domain/component/invariant categories); target invariant and assumptions; testing/falsification strategy; prerequisites or required observability; evidence references to past confirmed defects or useful coverage; observed use/outcome counts and last use; provenance (source run/task and policy); status (candidate/validated/stale/superseded/conflicted); permitted scope. Store compact text plus structured relations in SQLite, referring to larger test artifacts only when useful and authorized. Avoid pretending a strategy proven useful once is universally valid. Separate untested suggestions from strategies with confirmed historical evidence; preserve limitations, failures and false positives as well as successes.

When playbook contribution is enabled, a terminating adversary can append a bounded set of candidate lessons in its existing structured completion report: which invariant it targeted, the generalizable approach, evidence of effectiveness and where it applies. A lesson from an interrupted/failed run must carry its actual evidentiary status, not be promoted automatically. No extra model call just to create a lesson; skip a contribution when nothing genuinely useful was learned. The harness validates schema, provenance and publication scope; deduplicate before recording repeated claims. Preserve confirmed evidence independently of any later compacted summary.

When retrieval is enabled, supply a small, ranked set of relevant strategies through the context broker or a narrow query tool, using task descriptors and invariant/architecture tags. Make contributions and retrieval independently switchable; the verifier must work without either. Preserve exploratory coverage beyond historical strategies so that novel defect categories are not systematically ignored. Past success does not establish current correctness; ordinary evidence gates and energy rules remain unchanged. Count credit for actual novel current-task evidence, not for consulting a playbook entry. In particular, no energy deduction for retrieving strategies or generating tests that have not run. Collect effectiveness feedback from normal completion reports and actual evidence; do not spawn a rating-only agent.

Implementation blindness applies to all playbook and experience retrieval. Filter out candidate-code details, current-run implementation knowledge, code-aware reviewer transcripts, sealed evaluation answers and any other forbidden information, including indirect summaries or pointers. Only share appropriately generalized, permitted lessons; never expose a source path merely because a record links to it. Inspect role-visible fields rather than trusting a summary to be harmless. Scope, time and benchmark partition checks precede ranking.

Janitor stewardship (§7.3) maintains size through bounded batches, deduplication, consolidation and archiving of stale/low-value entries. Preserve referenced historical versions and evidence, record reasons and lineage, and keep inactive entries out of default retrieval. Set configurable per-query and per-repository bounds; do not delete the evidence necessary to reproduce past results. Test whether the playbook improves confirmed defect discovery, breadth, time/tokens per defect and final correctness compared with an otherwise identical adversary without the playbook. No assumed improvement or automatic self-training.

### 7.3 Janitor (stateless knowledge stewardship; agreed)

Periodically invoke a separate janitor agent to refresh the most-used artifacts. Rank candidates using recorded usage frequency, recency, stale indicators and dependencies. Use an owner-configurable interval, bounded batch and separate budget. Prefer idle-time or manually triggered cleanup in the first implementation; automatic periodic cleanup should be opt-in, visible and subject to the same quota/approval policy as other agents. Do not require a large autonomous knowledge-management system. The janitor proposes changed versions and explains the evidence for the update, flags unresolved conflicts and preserves originals. Log all changes. A janitor cannot rewrite an active task's historical requirements or bypass isolation constraints. Initially allow at most one active janitor per local supervisor, with a bounded maintenance queue; additional instances are justified only by sustained backlog, staleness or parallel independent scopes and must avoid conflicting publications. Do not treat more janitors as intrinsically higher quality.

**Statelessness invariant:** Each janitor invocation receives an explicitly scoped maintenance batch, pinned resource versions, necessary evidence/metadata and the maintenance policy, proposes bounded changes, and terminates. No persistent janitor conversation, hidden private long-term memory, agent-to-agent synchronization or janitor hierarchy is required. Any durable knowledge and maintenance history belong to shared repositories and service records, not agent threads. Treat ordinary artifacts, derived experience summaries and playbook entries as different resource types under the same stewardship role. The janitor may compact, deduplicate, archive, flag conflicts and propose refreshed derived records, but must not rewrite raw telemetry, confirmed evidence, original user inputs or historical outcomes. Do not delegate routing, acceptance, active implementation or resource enforcement to the janitor. This is an expansion of maintained resource types, not a general-purpose extra decision agent.

If future workload justifies multiple janitors, partition batches by disjoint scope or resource IDs; use service-owned claims/leases or version-checked transactional publication (optimistic concurrency control) to prevent lost updates. Validate against the expected version and release/requeue stale claims on failure. Competing proposals do not overwrite newer versions silently. Preserve active-run version pins and old versions referenced by evidence. A new invocation can reconstruct its assignment entirely from persisted state; test replacement and duplicate/stale publication. Prioritize stewardship by measured use, staleness, duplicate accumulation, provenance and demonstrated effectiveness, with bounded work and separate maintenance budget. Leave initial policy at one active janitor, and do not automatically increase maintenance simply because more resource types exist.

## 8. Execution state, checkpoints and recovery (proposed infrastructure)

Use SQLite for durable graph, run, agent, event, artifact and resource metadata; filesystem for content and trace artifacts. Use transactions, unique IDs, foreign keys and single-writer coordination where needed. Store outside the working repositories by default, e.g. in an application data directory chosen by configuration. Do not store authentication secrets in this database.

Core records: Project, Run, TaskNode, DependencyEdge, AgentInvocation, Checkpoint, Artifact, ContextRequest, AcceptanceCriterion, ReviewFinding, TestEvidence, EnergyEvent, ResourceSample, HumanRequest and ExecutionEvent. Extend with indexed experience descriptors/views, playbook entries/versions, feedback and maintenance batch records as needed for §7; prefer references to existing authoritative records over parallel copies of task outcomes. Every node has a scope, parent, dependencies, selected mode, attempt, current workflow phase, input artifact versions, workspace/base/candidate IDs, agent thread IDs, evidence references and status. Track parent/child relationship separately from DAG dependency edges.

Suggested state machine:

```text
CREATED -> ROUTING -> READY -> RUNNING -> VERIFYING -> SATISFIED
                                   |          |
                                   +-- AWAITING_USER -- resume at saved phase
                                   +-- FAILED / CANCELLED / INTERRUPTED
```

Actual internal phases differ by mode. Mode 4 expansion and waiting for children are explicit phases. If post-run sweeps are enabled, represent provisional completion/waiting for a sweep explicitly; do not use SATISFIED until the acceptance barrier is resolved. Persist before and after externally visible actions. Human pause remembers the previous phase; interrupted agent turns are not automatically replayed. Only the engine writes authoritative state. Enforce dependency acyclicity, valid graph revisions and task mode immutability. On parent failure, stop admitting dependent children and reconcile any already running independent work; retain evidence.

Checkpoint at worker plan boundaries, candidate snapshots, review/test rounds, child completion, integration and human waits. Preserve thread IDs, graph revision, current workspace, test/energy ledger and decisions. On restart, reconcile recorded invocation state with the actual App Server/thread and filesystem state. Resume an existing thread when useful and supported; otherwise use a new thread supplied with a structured handoff including unresolved findings, scope, candidate snapshot and pinned artifacts. This is not a mid-task mode transfer. Use idempotent publication and integration operations. If a crash leaves an uncertain side effect, inspect and reconcile before retrying. Never promise exactly-once arbitrary shell execution.

### 8.1 Automatic context-aware thread recycling (agreed)

A task and its role invocation are persistent logical entities; an underlying Codex thread is a replaceable execution resource. This applies to workers, arbiters, explorers, context agents and adversaries as appropriate, as well as the main conversational agent. Do not tie a run's identity, acceptance evidence or workflow position to the lifetime of any one chat.

Monitor available current context occupancy and compaction events, not just cumulative tokens. Also consider repeated rereading/compaction, latency and user requests. High context use alone is not sufficient evidence that replacing a thread is beneficial. Prefer staying in a thread when rich current reasoning is useful and a safe boundary is not available. Configurable thresholds, hysteresis and minimum useful progress between replacements avoid thrashing. The installed App Server may not expose every desired metric; feature-detect and fall back to explicit owner/agent-requested handoffs or checkpoint heuristics rather than fabricated data. Native Codex compaction remains available.

At an appropriate safe checkpoint:

1. Reserve enough context/resources to summarize before exhaustion when possible. Do not begin a new dependent stage in the old thread once recycling is committed. Allow the active turn to finish or use documented interruption/steering only when safe.
2. Persist the candidate snapshot, graph revision, current mode and phase, accepted checkpoints, commands/check results, open findings, constraints, next action, relevant paths and pinned artifact versions. Preserve authoritative original task instructions. The outgoing agent produces a structured handoff with decisions and rationale, remaining work, uncertainties, and references, not an indiscriminate full transcript.
3. The context broker assembles a compact, role-appropriate context package. Validate the handoff against durable state and record the handoff artifact/version. Do not let a summary change acceptance criteria or mark incomplete work complete. If the outgoing thread cannot summarize, reconstruct a best-effort handoff from durable state, repository and observable logs, explicitly recording what may have been lost.
4. Start a fresh Codex thread with that package and the same task ID, role, mode, permissions and assigned workspace/baseline. Bind the new thread to a new invocation/session generation, keeping old thread IDs and history inspectable. Preserve adversarial blindness and independent arbiter context across handoffs. Never feed worker-only artifacts to a replacement adversary.
5. Confirm the new session is ready, atomically activate it, and continue from the recorded phase. Reconcile interrupted work; do not let old and new writers operate concurrently in the same workspace. Preserve usage, findings, energy, budgets and all previous evidence. Recycling is not a retry-budget reset, mode change or fresh task.

The terminal retains a continuous logical conversation even if its physical Codex thread changes, while a visible lineage links all generations. Users can request a handoff explicitly and inspect the handoff record. Test routine replacement, replacement during recovery, failed replacement, repeated notifications, and retention of adversarial/acceptance state. No hard guarantee of preserving every nuance of a saturated thread; record the limitation and prefer authoritative artifacts over generated summaries.

If work is unresolvable, mark the task failed with concrete reasons and preserve artifacts/workspace for inspection. A user may choose a new attempt, provide missing context, revise the scope or terminate. Do not automatically change the mode. The optional post-run backup sweep is a new scoped node only, not recovery by mode transfer. Budget exhaustion can lead to AWAITING_USER when further work is possible with authorization; if the owner declines or no viable path exists, fail rather than misrepresent completion.

## 9. Workspace isolation and integration (proposed infrastructure)

Use Git worktrees and separate run-specific branches for concurrent writers. Check Git availability, repository cleanliness and base revision. Never silently discard or overwrite user changes. If the primary working tree is dirty, preserve it and either obtain an authorized baseline snapshot or ask how to proceed. Avoid automatically switching the user's active branch. Create recoverable commits or equivalent snapshots in harness-owned workspaces. Workers may use native subagents, but the harness must prevent conflicting concurrent writes or route them through isolated workspaces.

Parallel Mode 4 children begin from appropriate accepted dependency revisions; dependent children must see accepted upstream results, not stale siblings. Before integrating into the parent candidate, inspect changes and serialize integration. Detect overlapping changes, merge conflicts and invalidated tests; resolve only within the task's scope. If necessary, ask the owner or create an explicitly scoped follow-up task. Do not modify the user's primary checkout or push to a remote without explicit authorization; expose final candidate branch/diff and a controlled apply/merge operation.

Arbiters should review immutable candidate snapshots (read-only where supported). Explorers should have read-only source access by default; any research outputs go to their assigned artifact area. Adversaries have additional restricted-read requirements (§6). Worktree separation alone is not a security boundary. Constrain network and filesystem access per role and respect installed Codex/OS permission policies. Avoid hard-coding Unix-only paths or assuming the owner uses Linux. Test on the owner's actual platform.

## 10. Resource allocation and runtime reasoning (agreed)

The owner supplies their Codex plan and preferred resource budget. The context agent reasons about how to allocate compute rather than using a rigid upfront estimate of tokens or duration. Models are poor at estimating task effort in advance; use actual runtime telemetry and checkpoint progress. Do not build an elaborate predictive scheduler for v1.

Collect account-level rate-limit windows and reset times (all relevant windows/limit IDs, not just one percentage), account identity/authentication state, per-thread usage updates and elapsed time. Record the server's available timestamps and freshness. Account percentages are quota consumption, not literal token percentages, and can reflect work outside this harness. Per-thread token totals, context-window use, billed credits and subscription quota are distinct quantities. Use deltas carefully: a reset can decrease quota percentage and cumulative events can arrive multiple times. Do not add cumulative samples as if each were incremental. Native subagent usage may not be fully attributable to the parent through every supported server version. Missing or stale telemetry is unknown, not zero.

At checkpoint boundaries and during extended execution, give the context agent a bounded summary: completed/active/remaining graph nodes, dependencies, current phase and rough progress evidence, open findings, energy score, observed usage, remaining budget, other concurrent activity if known, and time/reset information. The context agent proposes `continue`, `defer_new_work`, `adjust_concurrency`, `request_user`, or `fail` with reasons. The harness validates and applies allowed actions. Progress is qualitative or weighted by milestones, not a reliable exact percentage. Do not pretend to forecast remaining quota consumption precisely.

Code enforces configurable concurrency limits, retry limits, recursion depth/node limits, wall-clock limits and budget policies. Allow different budgets across modes and child tasks; share a common run/account envelope. These are safety caps rather than fixed prescriptions for quality. Quota sampling can lag and an in-flight turn can exceed a soft budget. Stop admission of new turns before a configured reserve, monitor active work, and interrupt if an enforceable configured hard limit is reached; disclose the possibility of overshoot. Preserve checkpoints before pausing where possible. Do not consume paid credits, reset credits, or switch to a separately billed API provider without explicit authorization. If telemetry is unavailable, use an explicit conservative fallback or consult the owner.

No automatic mid-implementation transfer between modes. Higher-than-expected cost leads to controlled pauses, reduced new-work concurrency or owner decision, not silent reclassification. A high adversary energy warning alone is lenient/no automatic pause by default, but it is a relevant signal for the context agent's resource reasoning. A post-run sweep, if enabled, draws from the same shared budget rather than resetting it.

### 10.1 Lightweight progress-aware termination (proposed v1 safeguard)

Keep existing hard limits on resources, retries, recursion and follow-up work. Add a small, shared stagnation guard inside the scheduler/resource-management module; do not introduce another agent, predictive optimizer or general semantic progress-scoring system. Evaluate at completed loop rounds and safe checkpoints, not after each streamed token. Use stable evidence already collected by the relevant workflow. Each loop maintains its own persisted counters and reason codes within the enclosing task/run budget. Restarting a thread or creating a follow-up must not reset the enclosing resource envelope.

| Process | Cheap initial stagnation signal and response |
|---|---|
| Worker–verifier repair | The same unresolved finding IDs and unchanged relevant test outcomes recur across completed repair/review rounds. Flag for reconsideration; a changed diff alone is not proof of progress. |
| Adversarial search | Repeated completed rounds produce neither newly confirmed distinct defects, independently verified defect resolutions nor novel passing evidence. Apply the stalled-verification policy in §6; a genuine new defect is useful evidence even when energy increases, and a verified fix is progress even when no new test is authored. High energy alone remains a warning, not an automatic pause. |
| Recursive decomposition / backup sweeps | Reject exact duplicate active scopes, cyclic dependencies or nonreducing decomposition using existing graph checks and bounded follow-up counts. If scope equivalence is uncertain, use the existing context agent at a planning boundary, not a new continuous analyzer. |
| Context requests | Coalesce identical in-flight requests and reuse known results (including unavailable results for the same scope, artifact versions and source availability); bound repeated unsuccessful requests. New relevant evidence or changed versions permit a fresh request. |
| Checkpoint verification | Coalesce queued equivalent checks for the same inputs; reuse only still-valid evidence under §5. Do not bypass required verification or merge genuinely different checkpoints merely to reduce cost. |
| Thread recycling | Apply §8.1 hysteresis and minimum useful progress; preserve replacement-attempt counts across thread generations. |
| Janitor | Skip unchanged, recently reviewed artifacts, experience summaries or playbook entries when there is no new evidence of staleness, duplication or maintenance need; cap each batch and its retries within the maintenance budget. |

Use conservative, configurable no-progress thresholds (e.g. flag two consecutive unchanged completed review rounds as an initial pilot setting, not a universal optimum). Observable changes in requirements, confirmed findings, valid coverage, accepted checkpoints or dependency readiness can constitute progress as appropriate to the loop. Do not treat elapsed time, token consumption, new messages or file edits alone as useful progress; equally, do not declare a long productive turn stalled solely because no checkpoint has yet completed. Missing telemetry is unknown, not zero progress.

When a loop is flagged, persist its evidence, reason and resource use, and withhold admission of further rounds of that loop until the existing context agent or owner determines a bounded next action. Permit a justified bounded continuation with a materially different approach within the remaining budget; cap these continuation decisions so the advisor cannot itself form an unbounded loop. If no viable path remains, preserve the latest recoverable checkpoint and request human input or mark the task failed as appropriate. Already running unrelated work need not stop. Stagnation is not acceptance, a mode transfer or authorization to weaken a gate. Continue to enforce all known-defect and mandatory-evidence requirements. Basic loop bounds are nonoptional; keep the additional heuristic detection policy configurable, independently disableable for controlled evaluation, and versioned per run. Defer semantic similarity detectors, learned convergence thresholds and automated optimization of stopping rules until real traces justify them.

### Initial scale (provisional defaults)

Design roles for horizontal scaling without permanently provisioning unnecessary instances. Distinguish throughput (independent work in parallel) from quality scaling (additional independent scrutiny of the same work). The latter increases inference costs; the former can still add duplicated context and coordination overhead. Start with one logical communicative agent per conversation, one context invocation per task when needed, one worker per active leaf, one verifier per prescribed stage (separate blind and code-aware contexts in Mode 3), 1–3 explorers only when independent questions justify them, and at most one active janitor. Start with a configurable global cap of roughly 3–4 concurrent harness-managed model turns, subject to the actual account and live telemetry; this is not a measured optimum. Do not promise a cap on native internal subagents that the runtime does not expose or control. Waiting orchestration nodes should not retain an execution slot needed by their children. Track backlog, saturation, dependency-ready work, queue wait, evidence quality, repeated work, quota and total cost. Increase concurrency for demonstrated throughput bottlenecks; add redundant reviewers only if evidence indicates quality improvements worth the cost. Tune against the owner's actual workload and account rather than assuming additional agents improve results.

## 11. Human interaction and notifications (agreed)

Provide a minimal CLI first and the standalone command terminal as the primary graphical interface once the core is reliable. An optional Desktop MCP adapter can expose the same operations. The owner must be able to inspect graph/phase, current agents, progress evidence, usage windows, findings, energy ledger and candidate changes; override routing before work; adjust budgets and concurrency; pause/resume/cancel a run or child; and reply to a blocking question. A human intervention must be stored durably and tied to a specific run/task/request ID. Confirm destructive actions. Never interpret a missing response as approval.

Use `AWAITING_USER` with a structured request describing the issue, available options, recommendation and likely consequence. Send a local notification if configured (initially stdout/status plus optional desktop notification). External messaging/push is a replaceable notifier adapter; channel, credentials and approval remain owner decisions. Do not introduce a remote public control service or assume permission to message the user elsewhere. If the local machine sleeps, stops or disconnects, recovery should preserve progress; the system does not promise cloud execution.

Recommended public CLI contract (names are proposed, not existing commands):

```sh
harness init --repo /path/to/project
harness run --repo /path/to/project --prompt-file task.md
harness status <run-id>
harness inspect <run-id>
harness pause <run-id>
harness respond <request-id> --answer '...'
harness resume <run-id>
harness cancel <run-id>
harness artifacts <project-id>
harness janitor <project-id>
```

Optionally support an explicit pre-execution `--mode` override and a dry-run classification/plan view. Clearly distinguish running and completed outcomes. Keep notifications configurable and avoid spamming the owner for ordinary progress updates.

## 12. Implementation architecture and suggested files

Use TypeScript end-to-end with strict checking and a supported Node.js LTS version. The agreed direction is a local pnpm workspace monorepo. The following library choices are suggested defaults, not reasons to introduce unnecessary dependencies. Prefer small, direct modules and explicit enums or string-valued discriminants with validated state transitions over an elaborate generic workflow framework. The dynamic task graph is proposed by agents as structured data and validated/persisted by code; predefined workflow state machines and the scheduler are implemented in code. LangGraph is not a required dependency.

| Layer | Suggested technology | Purpose |
|---|---|---|
| Language/runtime | TypeScript, Node.js LTS | Shared typed code and asynchronous orchestration |
| Agent runtime interface | Codex App Server, JSON-RPC over STDIO | Official agent lifecycle and execution events |
| Persistence | SQLite and local filesystem | Durable metadata, events, artifact contents |
| Workspaces | Git worktrees | Isolated candidate edits |
| API | Fastify | Local HTTP commands and query endpoints |
| Event streaming | WebSocket (backend-to-UI) | Live updates and reconnectable event stream |
| Validation | Zod | Validate agent decisions and client messages |
| Optional Desktop compatibility | MCP TypeScript SDK | Tool adapter for existing Desktop chats |
| UI framework/build | React, Vite | Browser-based terminal |
| Styling | Tailwind CSS | Dense, customizable visual system |
| Panel system | Dockview | Dockable/resizable layouts, detachable panels where supported |
| Graphs | React Flow | Interactive recursive execution/dependency graphs |
| Charts | uPlot | Efficient time-series telemetry |
| Long lists | TanStack Virtual | Render only visible event/agent/log rows |
| UI state | Zustand | Shared client view state |
| Package management | pnpm workspaces | Local monorepo dependencies and lockfile |
| Tests | Vitest; Playwright | Unit/integration tests; browser interaction tests |

Use a compatible SQLite driver or Node's built-in SQLite support if stable on the pinned runtime; document the choice. Do not introduce Electron, Docker, Redis, a separate database service or a vector database as default requirements. Restricted-read isolation may justify a narrowly scoped optional isolation tool, subject to platform testing and owner approval. Tauri packaging is optional after the browser app works. Do not add libraries before their corresponding functionality is needed; pin versions compatible with the verified runtime and document replacements. No additional model service is necessary for display or search by default.

Suggested repository layout:

```text
packages/
  core/          # scheduler, explicit workflow/state transitions, routing, modes,
                 # verification/energy, resources, recovery, workspace interfaces
  codex/         # AgentBackend, RPC transport, protocol types, capability detection
  memory/        # artifacts, textual retrieval, optional trails/feedback, experience,
                 # adversary playbook, context requests, stateless janitor
  server/        # local supervisor, SQLite persistence, HTTP/WS API, notifications
  mcp/           # optional Desktop adapter; no duplicated engine
  shared/        # domain types, API schemas, event definitions
apps/
  terminal/      # React/Vite UI; no direct model credentials or agent execution
  cli/           # headless client / local development commands
prompts/         # versioned role instructions
config/          # safe defaults, example config, schema
schemas/         # generated App Server protocol types (versioned)
fixtures/        # deterministic fake backend and safe test repositories
tests/          # unit, integration, browser and opt-in live tests
docs/           # architecture, decisions, roadmap, integration notes, runbooks
```

The exact package boundaries may be simplified initially, but maintain the dependency direction: UI/CLI/MCP call the service; service uses core/memory/runtime adapters; Codex protocol types do not leak into unrelated workflow or frontend modules. Avoid circular package imports. Use one authoritative supervisor per local data directory, not independent schedulers in each client. Keep runtime logs, repositories/worktrees, user data, secrets and databases out of Git.

Keep the agent interface separate from policy. Example internal types (not RPC wire types):

```ts
interface AgentBackend {
  startSession(input: AgentSessionSpec): Promise<AgentSessionRef>;
  runTurn(session: AgentSessionRef, input: AgentTurnSpec): Promise<AgentTurnResult>;
  resumeSession(ref: AgentSessionRef): Promise<AgentSessionRef>;
  interrupt(session: AgentSessionRef, turnId: string): Promise<void>;
  getRateLimits(): Promise<QuotaSnapshot | null>;
  subscribe(listener: (event: BackendEvent) => void): () => void;
}
```

Support versioned prompt templates for the communicative agent, context agent, worker per mode, explorer, verifier (code-aware review and separately isolated blind adversarial testing), resource advisor (context agent role) and janitor. The router itself is code, not a prompted agent. Each includes scoped task, role boundaries, permitted operations, structured outputs and relevant artifact references. All state-changing agent outputs require validation. A worker can propose a plan, report work or request context; code determines whether a gate was satisfied. Treat agent-produced commands/data as untrusted until authorized and validated. Implement the outer mode controllers as explicit state machines, not a single prompt telling Codex to simulate the whole harness.

## 13. Codex integration spike — implement first

Use the local, official `codex app-server` interface, initially with standard input/output and JSONL RPC. It provides low-level lifecycle control that this architecture needs. Do not start with a private Desktop endpoint or edit undocumented Codex application files. A separate local process is sufficient. The Codex SDK and `codex exec` are alternatives for simpler jobs, but prefer App Server for consistent telemetry, event streaming, approvals and thread management. Do not silently switch providers if integration fails.

### Supported protocol capabilities to validate

Reference documentation (verify exact capabilities against the installed version during the spike):

- App Server protocol: https://learn.chatgpt.com/docs/app-server
- Official source and protocol notes: https://github.com/openai/codex/tree/main/codex-rs/app-server
- Local authentication: https://learn.chatgpt.com/docs/auth
- Platform rationale: https://developers.openai.com/blog/codex-as-a-platform
- Desktop MCP configuration: https://learn.chatgpt.com/docs/extend/mcp
- CLI install: https://learn.chatgpt.com/docs/cli

On the actual development machine, install the official CLI if missing. Check `codex --version`, `codex login status`, `node --version`, `git --version`. If not signed in, use official ChatGPT login (`codex login`) or the App Server's documented managed login flow. Confirm the intended account and subscription-backed authorization with the owner, without displaying secrets. Local CLI/desktop support ChatGPT sign-in, and App Server documents managed ChatGPT login; actual entitlement, usage and any organization-specific restrictions must be tested, not assumed. Never scrape Desktop credentials. The hosted Agents API/API-key path uses separate billing and is not the default.

Generate protocol types for the installed binary when supported:

```sh
codex app-server generate-ts --out ./schemas
codex app-server generate-json-schema --out ./schemas/json
```

Launch the local executable via Node `child_process.spawn` using argv (no shell interpolation). Use `codex app-server --listen stdio://` or the supported default. Read stdout line-by-line as protocol data, stderr separately for diagnostics. Implement unique request IDs, response correlation, notification routing, timeout handling, server-initiated requests including approvals, error propagation, shutdown and reconnection. Do not discard malformed messages or assume all output is an RPC response. Use generated schemas and verify the exact installed capabilities. Treat a model's result as untrusted structured data. Pin supported versions or feature-detect changes with a clear diagnostic.

Core RPC sequence: initialize handshake, account read, thread creation or resume, turn submission with text/artifact references and applicable sandbox/approval settings, event stream, completion status and evidence collection. Use `turn/start` output schema where supported for structured role decisions. Use fresh threads for independent roles, not forks of worker reasoning. Resume or steer only when consistent with the task state. Monitor thread and turn IDs; do not mistake an unrelated completed turn for the target result. An interrupted or failed turn is not successful work. Read history as necessary and allow user approvals instead of automatically granting them.

Validate these method/event names against the generated schema: `initialize`, `initialized`, `account/read`, `account/login/start`, `thread/start`, `thread/resume`, `thread/read`, `thread/list`, `turn/start`, `turn/interrupt`, `turn/completed`, `item/agentMessage/delta`, `account/rateLimits/read`, `account/rateLimits/updated`, `thread/tokenUsage/updated`, plus any supported compaction and native subagent lifecycle notifications. Rate-limit windows include usage percentages and reset metadata where available; verify which windows the actual plan exposes. App Server supports a version-dependent set of role-specific sandbox controls including restricted read roots; use and test them when available. Do not default to full filesystem access or blanket approval.

Spike deliverables:
1. Small TypeScript executable starts the runtime, authenticates via supported mechanism, completes a harmless task in a disposable repository and records a structured result.
2. Two independent agent threads run and produce independently attributable outputs; demonstrate concurrency and interruption without affecting an unrelated Desktop conversation.
3. Read actual account quota telemetry before/after a turn and stream available token updates. Report unavailable fields explicitly. Verify subscription rather than separate API billing as far as the installed runtime permits.
4. Resume saved session after controlled restart. Test failure and approval handling; demonstrate restricted-role workspace isolation with a canary.
5. Probe live telemetry: stream messages, commands, diffs and approvals; inspect native subagent lifecycle, parent IDs and available usage; distinguish events that are available, partial, unsupported or require additional read APIs. Verify context occupancy/compaction notifications and a handoff to a fresh thread. Probe actual event ordering and recovery. Use public structured interfaces first, and only consider documented session records as a read-only supplementary source. Do not depend on Desktop scraping or accessing hidden reasoning.
6. Demonstrate a narrow local backend/client round trip (a CLI or simple dev page submits a task, receives structured events and completion, reloads state). No production dashboard is required for the spike. Test if externally managed threads are visible in Desktop only if useful for the optional compatibility adapter; native Desktop visibility is not a primary acceptance gate.

If a spike feature is unavailable, distinguish a core blocker (no authorized agent execution) from a degradable feature (e.g. missing native subagent/usage events, no Desktop visibility). Implementation blindness is a separate Mode 3 correctness limitation if not enforceable. Offer alternatives explicitly; do not quietly lower required guarantees. No native Desktop visibility is not a blocker for our standalone product.

## 14. Primary command terminal, local service and optional MCP adapter (agreed direction)

### 14.1 Everyday workflow

The terminal is the user's primary interface, not a supplementary Desktop monitor. A user starts the local harness service and opens a local browser URL (or uses a future native wrapper), selects an authorized Git repository and opens or creates a conversation. The user writes natural-language prompts in a familiar chat composer. They can use ordinary Codex Desktop independently, but normal operation does not depend on it.

- Ordinary questions, discussion and project status use the communicative agent or deterministic data query. Do not launch execution modes for every casual message. A cheap structured intent decision (or explicit task/chat input control) distinguishes conversational requests, new work and interventions on active work. For ambiguous potentially expensive implementation requests, make the proposed action clear and allow the user to intervene. The distinction is probabilistic unless the user explicitly selects an operation.
- For an implementation request, record the original message, project, intended worktree/baseline, current conversation and applicable user constraints. Invoke the context agent to classify, select memory and determine scoped requirements. Apply the deterministic confidence gate and pre-execution override policy. Create a persistent run ID and attach it to the originating conversation. A task request cannot bypass orchestration simply because the communicative agent could implement it itself.
- The service schedules the selected workflow, supplies agents with appropriate role context, and streams factual events. Follow-up chat messages may ask questions, add context or authorize/stop a task. If a change affects an active task's requirements, make it an explicit scope amendment, pause/replan or new task rather than silently mutating the original specification.
- The terminal shows the run's actual result, evidence, candidate diff/branch and pending actions. Provide a convenient, explicit apply/merge action that respects the primary checkout and repository safety policy. The CLI exposes equivalent controls. Follow-up tasks can start from the accepted/authorized result and reuse memory without losing the logical conversation. The terminal remains usable after refresh or reconnection, and thread recycling does not discard the user-visible transcript.

Use one local supervisor as the source of truth. Clients should not have to remain connected for an already authorized task to progress, but the machine must remain running. Do not assume cloud background execution. A browser closure is not task cancellation. An explicit stop operation is distinct from disconnecting a client.

### 14.2 Local API and event model

Use a loopback-only Fastify service. Provide typed HTTP operations and a WebSocket event stream. The exact routes are proposed and can change, but cover:

- Project selection/registration and repository safety checks; conversation create/list/read; submit a message and create a run; graph, node, role, session and checkpoint queries.
- Run/task controls: preview or override routing before start, inspect, pause, resume, interrupt/cancel, respond to a human request, change authorized budgets/concurrency, review and apply final changes. Require explicit confirmation for destructive operations. Never silently approve tool requests.
- Artifact listing/search/inspection/version history and manual janitor request; findings/tests/energy ledger; quota windows and historical samples; safe log, diff and transcript pagination.
- Initial state snapshot plus incremental events (with monotonic local sequence numbers and scoped IDs). On reconnect request events after the last seen sequence; if history has been compacted, request a fresh snapshot. Deduplicate events, support bounded buffers, coalesce high-frequency display updates and never require repeated LLM summarization to build a dashboard.

Use shared schemas for commands and events. A representative domain event has an ID, sequence, timestamp, project/run/task/agent/thread IDs as applicable, type, source, payload and optional parent/correlation IDs. Represent native Codex subagents with actual supplied IDs and relationships where supported; keep harness-controlled agents separately attributable. Distinguish graph parent/child edges from data dependencies and invocation parent/child edges. Never invent missing native agent telemetry, hidden reasoning, token counts, current activity or exact progress percentages. Show unavailable/partial/stale state with its source and freshness. If Codex emits only a summary or status, display that accurately, not a simulated transcript.

Protect the local API with suitable same-origin/loopback checks, a per-install/session access mechanism, origin validation including WebSocket, strict path/project allowlists and safe command handling. Avoid public binding, arbitrary filesystem read or arbitrary shell endpoints, credentials in the client, exposing private prompts by default, and unsafe HTML rendering of agent output. The harness must not circumvent Codex or OS permission checks. Support human approval requests via the UI. Test unauthorized requests, malicious artifact content and invalid state changes. For release, make secret handling/redaction and storage location clear. Default to local-only; remote access is deferred.

### 14.3 Terminal visual direction

Visual reference: professional high-density quantitative trading terminal / agentic operations center. Dark graphite/navy, restrained cyan/teal accents, amber for genuine warnings and red for failures, compact monospace for identifiers/numbers/logs, readable sans-serif for conversation. Thin separators, small labels, aligned tabular metrics, real sparklines and timelines. Dense but legible. Avoid massive cards, generic landing-page UI, decorative animations or fake numbers. Use a rich workstation layout on a wide desktop, with resize/dock/collapse and maximization; allow simpler chat-first mode and smaller-screen reflow. Remember layouts locally. The owner specifically wants a customizable professional workstation, not a static symmetric grid of fixed windows. Provide a persistent compact toolbar/menu or panel registry to open, close, focus, restore and toggle available panels; panels should be individually resizable, draggable, dockable, stackable into tab groups and temporarily maximizable. Support floating panels and optional detach/pop-out into separate windows where the chosen Dockview/browser/runtime combination supports it reliably. Provide saved layouts/presets (e.g. command-center and chat-first) and reset to a sensible default. Serialize layout state separately from engine state, version the layout format, and handle missing/renamed panels or an unsupported display arrangement gracefully. Closing a panel must not stop its underlying run or lose evidence. Use built-in Dockview capabilities rather than a custom window manager. Separate-window behavior is provisional and must be tested; do not require native desktop packaging or add heavyweight window infrastructure just for pop-outs. Show units, event time, current scope and whether an indicator is live/partial/unknown. Visual polish should follow actual data connections, not compete with core reliability.

The default command-center layout should show as much genuine information at once as the screen permits. Suggested zones (not fixed pixels):

```text
+---------------- TOP BAR: project, run, active agents, usage windows, state, controls ----------------+
| PROJECT / AGENT REGISTRY | MAIN CONVERSATION           | TASK / AGENT GRAPH                       |
| tree, task/role filters  | messages, decisions, input  | recursive mode and dependency topology   |
| active/blocked/completed | action and approval cards   | click nodes to inspect                   |
+--------------------------+-----------------------------+-------------------------------------------+
| ARTIFACT MEMORY          | SELECTED AGENT INSPECTOR     | RESOURCES / ADVERSARIAL MONITOR           |
| versions, usage, context | events, tools, context use   | quota charts, energy, findings           |
+--------------------------+-----------------------------+-------------------------------------------+
| CODEBASE / DIFF / TEST RESULTS       | TIMELINE AND FILTERABLE LIVE EVENT STREAM                   |
+---------------------------------------------------------------------------------------------------+
```

Panels, all backed by actual service data (a panel can show an honest empty or unavailable state):

| Panel | Content |
|---|---|
| Main conversation | User messages and communicative responses; live output; start/follow-up; scope confirmation; mode scores and override; completion and apply controls |
| Project overview | Projects, runs, milestones, outstanding prerequisites, counts of completed/failed/blocked nodes, current candidate baseline |
| Execution graph | Mode 4 hierarchy, dependency edges, stage, mode, phase, status; drill-down, expand/collapse, follow active node; clearly differentiate hierarchy from DAG dependencies |
| Agent registry | Logical role, thread lineage, parent ID, model/effort if available, assigned task/workspace, state, elapsed time, latest activity |
| Agent inspector | Selected role instructions/available transcript, tool events, checkpoints, artifact inputs, session generations, context occupancy and compaction/handoff events; public outputs only |
| Resource monitor | Account quota used/remaining and resets per reported window; available per-thread usage, deltas, elapsed time, current concurrency, hard/soft budget and reserves; no conflation of quota and tokens |
| Adversarial monitor | Energy history, thresholds, novel passing coverage, discovered and unresolved defects, rewards/deductions, current review round and candidate |
| Artifact memory | Search, provenance, dependency/version relationships, context requests, retrieval/use counts, stale/conflicted artifacts and janitor activity |
| Codebase monitor | Worktrees, candidate commits, changed files, diff, integration conflicts, safe apply action |
| Testing monitor | Commands, status and snapshot IDs, unit/system results, coverage when measured, review findings and regression history |
| Event stream | Time-ordered structured events, scoped filters by run/task/agent/type/severity, search, expandable raw details, jump-to-agent/task |
| Human controls | Pending questions and approvals, pre-start routing override, pause/resume/cancel, budget adjustments and notifications |

Support cross-panel selection: selecting a node highlights corresponding agents, evidence, artifacts, energy and events; one click returns to project scope. Show individual agent information together with holistic scope without duplicating raw data everywhere. Allow independent scroll/resize; prioritize fast navigation and a persistent usable composer. Do not overload the UI with redundant counters just for visual impressiveness. Use small but readable font sizes, keyboard navigation, color-independent status labels, reasonable contrast and disabled controls with explanations. Provide searchable, database-backed inspection of experience summaries, playbook strategies, provenance and maintenance activity (as tabs or views within artifact memory rather than mandatory additional permanent panels). Provide explicit demo/mock mode for screenshots with labeled fixture data, never present mock charts as real telemetry.

### 14.4 Performance and UI implementation

Use React/Vite with Dockview for layout, React Flow for graphs, uPlot for high-frequency time-series, TanStack Virtual for large event tables, Zustand for client view state and shared typed API schemas. Introduce each library when implementing its panel. Keep UI read-model state separate from authoritative engine state. Ingest events once, derive compact selectors/aggregates, batch redraws, cap time-series history and query historical data on demand. Avoid rerendering an entire graph or transcript for every streamed token. Large graphs need collapsed subtrees, stable node IDs and lazy detail loading. A high-volume log stream must not starve scheduling, interfere with model calls or block terminal input. A local SQLite event log can store history while the UI keeps a bounded recent cache.

Aesthetic polish is a project goal, but the first frontend milestone should be a working vertical slice (chat, run list, graph, event stream, controls) against both mock and actual backends; add remaining panels incrementally. Test layout at common laptop and desktop widths, resizes, tab/dock/toolbar operations, saved-layout restore/reset, closing/reopening panels during active runs, multiple runs, thousands of synthetic events, repeated reconnects and interruption. Test optional floating/pop-out behavior only where supported. Share one local client data model/event subscription per frontend context where practical; avoid multiplying backend subscriptions or inference just because a panel is opened or detached. Pause or reduce rendering for hidden tabs and use bounded caches; the backend continues running independently. Measure UI CPU/memory and event delivery latency under fixture load. Dashboard should require no extra LLM calls just to render telemetry. Background use of the context/resource/janitor agents is part of the harness's real functionality and separately attributable to usage. Expose any additional summarization as a deliberate, cost-aware action rather than periodic invisible inference. Publish screenshots or demonstrations only with sanitized project data.

### 14.5 Optional Desktop MCP adapter

Use the same local service from an optional local MCP server. Do not route the standalone terminal through Desktop or MCP. Desktop users can explicitly invoke a tool such as `harness_start`, `harness_status`, `harness_inspect`, `harness_respond`, `harness_pause`, `harness_resume`, `harness_cancel`, or artifact queries. Names are proposed. The adapter returns a durable run ID and status; long runs should not block a single MCP invocation. It must connect to the existing supervisor, never launch duplicate schedulers for each tool call. Configure via supported local Desktop MCP settings or documented CLI configuration. Prefer STDIO for the local adapter. Exclude top-level launch tools from worker roles to prevent recursion outside the scheduler. Propagate the same permissions, approvals, run state and validation as the terminal/CLI. Explicit invocation can be made convenient with a skill or persistent instruction, but instruction-based delegation is not deterministic interception. Native Desktop thread visibility and automatic ordinary-prompt interception are not required. No injection or private Desktop API scraping.

## 15. Observability, evaluation and implementation order

### Observability

Maintain structured traces of run/task/agent identifiers, chosen modes and scores, transitions, dependency changes, context/artifact selections, tool/turn outcomes, findings, energy deltas, checkpoint IDs, budget samples, human decisions and elapsed times. Capture available cost/usage, not invented exact prices or hidden reasoning. Redact secrets and bound log sizes; retain enough evidence to reproduce decisions. Provide a compact run summary and a drill-down per node. The user should be able to inspect why a task failed or why compute was allocated, not merely receive a generic success message.

Support trace-driven iterative improvement: record enough structured events to analyze routing mistakes, repeated context reads, duplicate research/test efforts, verification invalidation costs, wait/critical-path bottlenecks, handoffs, sweep requests/outcomes and artifact feedback. Distinguish missing/unattributed native telemetry from zero activity. Start with deterministic aggregates and user-visible drill-downs; later an opt-in analyzer may inspect traces and propose harness/config changes. Improvements must be benchmarked against a stable baseline and approved before adoption. This is an experimental human/agent feedback loop, not a requirement for autonomous self-modification. Never automatically deploy self-generated policy changes or let the harness recursively run its own development without authorization.

### Evaluation

Use representative repositories/tasks across all four modes, with controlled starting commits and independent ground-truth tests where available. Compare against vanilla Codex and, when practical, vanilla Codex plus equivalent persistent textual instructions, with the same model/configuration and comparable initial context, permissions and starting snapshots. Report quality, additional compute and successful tasks per unit of quota/tokens; compare normal operating settings as well as matched computational budgets. Construct a small initial pilot (e.g. 5–10 representative tasks, not a statistical guarantee), use mock tests for infrastructure, and expand live evaluations only with the owner's approval and budget. Treat the quality–cost frontier as an empirical result; do not assume any mode dominates vanilla Codex. Metrics: task success, unresolved defects/regressions, acceptance false positives/false negatives, wall time, available token and quota deltas, number of human interventions, and recovery success. Repeat stochastic cases; record uncertainty. Compare the energy policy against fixed-round/fixed-budget adversarial testing, and routing against a single-mode baseline or fixed assignment. Evaluate context retrieval omissions, stale artifacts and janitor value; ablate scent trails, relevance feedback and post-run sweeps independently. Compare experience-assisted routing/planning with history-free routing/planning under controlled task and budget conditions; evaluate playbook-assisted versus playbook-free adversarial testing. Measure whether repeated ordinary usage improves performance over held-out future tasks, not whether it improves memorized repetitions. Record retrieval/context overhead, stale or misleading lessons, failure recurrence, escalation and defect-discovery rate, novelty, context omissions and cost per accepted task/confirmed defect. Test stateless maintenance with bounded resource costs. Measure effects of selective invalidation and checkpoint granularity. Evaluate progress-aware safeguards against the same hard-budget baseline: record stalled-loop counts, computation avoided or spent on reconsideration, and premature stopping on tasks that a bounded continuation could complete. Use recorded versioned feature configurations so results can be attributed to the intended mechanisms; baseline runs must not receive learned feedback from comparison runs unless the experimental design explicitly calls for it. Avoid evaluating only on tests generated by the same agents being assessed. Prevent evaluation leakage: use isolated, versioned memory snapshots or separate namespaces per experimental arm; distinguish development/training experience from held-out evaluation tasks and sealed ground-truth tests. Do not let results, solutions, task-specific playbook entries, retrieval feedback or janitor-produced summaries from held-out tasks leak into subsequent scored attempts. Where measuring continual adaptation is intentional, define a chronological train/observe/evaluate protocol and compare matched history access across arms. A true history-free baseline must not read experience, playbook or learned ranking signals; raw logs may be retained separately. Report repeatability, contamination limitations and sample sizes. Real effectiveness is an empirical question, not guaranteed by architecture.

### Build order and acceptance milestones

1. **Integration spike (§13).** Demonstrate actual authorized agent execution, telemetry where available, persistence and platform constraints; document the capability matrix for the standalone client and stop for owner review.
2. **Core runtime and persistence.** Mock backend, durable state machine, SQLite schema, workspaces, artifact references, configuration, CLI and structured events. Unit tests for transitions, crash recovery and idempotency. Establish reusable persisted retry/no-progress counters and reason codes (§10.1) without implementing later-mode policies ahead of their milestones.
3. **Mode 1 + router.** End-to-end simple task; verify that no unnecessary review is invoked. Validate structured scores, confidence gating and override; reject malformed scores and prevent active mode changes.
4. **Mode 2.** Enforce independent review and repair loop, with a mock arbiter that rejects then approves a revised candidate. Verify open finding prevents acceptance and that no worker-only bypass exists. Test repeated unchanged repair/review rounds, bounded continuation and meaningful progress after a repair.
5. **Mode 3.** Worker-driven exploration, checkpoints, independent reviewers, baseline-blind adversary, unit and system test execution, energy ledger and termination. Test defect reward, independently verified resolution deduction, no deduction for an unverified repair, reopening/reinstatement, no double credit from a regression pass, novel-pass deduction, duplicate neutrality, persistence across restarts, high-energy leniency, unresolved-defect gate and budget exhaustion. Test read isolation rather than merely trusting prompts. Test stagnation with redundant tests, genuine new defects (including rising energy), verified fixes, and preservation of acceptance gates.
6. **Mode 4.** Recursive DAG scheduling, dependency-aware snapshots, parallel children, controlled graph expansion, depth/node limits, integration child, parent aggregation and failures. Test nested Mode 4, cyclic graph rejection, shared prerequisite scheduling, and no parent success when a required child fails. Once baseline Mode 4 works, implement optional post-run sweeps and test provisional acceptance, dependency barriers, budget exhaustion, preserved mode/history, bounded follow-up count and disabled baseline behavior.
7. **Memory and resource services.** Complete context requests, artifact version pinning, janitor scheduling/refresh, quota sampling, runtime advice, budgets and human pause/resume. Test stale/reset telemetry and resource caps. Basic artifact and resource records should exist from early phases; this phase completes the policies, including automatic role-aware context handoffs (§8.1). After baseline textual retrieval is validated, implement the two independently switchable experimental retrieval signals in §7; test bounded reinforcement/decay, query feedback, version/scope isolation, and disabled baseline equivalence. Validate conservative selective evidence invalidation during Modes 2–3, before recursive integration depends on it. Apply workload-based initial scaling and test admission without waiting-node deadlocks. Complete the context-request, janitor and handoff stagnation safeguards; test duplicate requests, changed-source retries, recovery across thread replacement, and configurable detector behavior. Introduce the minimal experience index and playbook from §7.1–7.2 only after baseline workflows/memory operate, with separate contribution/retrieval flags, role-safe retrieval and bounded reports. Add stateless maintenance for all three resource types; test idempotent ingestion, version conflicts, deduplication, reference retention, independent disablement, blindness and evaluation partition isolation. Avoid new model services or an elaborate learning pipeline. Capture raw task descriptors, outcomes and telemetry from earlier milestones so later experience experiments have useful records.
8. **Primary terminal and local API.** Implement the standalone service API, conversation interface and live event stream first; then the graph, agent inspector, resource/energy monitors, artifact/codebase/testing panels and human controls. Validate a chat-to-run-to-evidence workflow without Desktop, refresh/reconnect, interruption and context-thread recycling; test event throughput and UI overhead with a fake backend. Polish the terminal aesthetic using real telemetry. Implement toolbar-managed panel visibility, tabs, resizing/docking and layout persistence; test that layout changes neither duplicate work nor affect execution. Floating/pop-out support is optional where technically validated. Keep the backend headless-capable.
9. **Optional Desktop MCP and notification adapter.** Prove explicit launch/status/response from the actual Desktop environment without duplicating work if the owner wants compatibility. Make this optional; keep terminal and CLI usable independently. A local notifier can already be available; external notifications require authorization.
10. **Evaluation and publication readiness.** Run the agreed comparisons, calibrate scores/energy defaults and document installation, configuration, use and limitations. Provide a safe example repository or fixture and opt-in live smoke tests.

### Development checkpoints, review and learning

The specification is provided upfront, but implementation is incremental. Use a dedicated Git repository initialized by the owner. At the start establish the integration spike, a minimal README and `.gitignore`; preserve this specification and track an implementation plan, decisions, test evidence and next milestone in `docs/`. Bootstrap only the packages necessary for the current phase. Before each consequential design choice, inspect actual interfaces and constraints; do not invent supported methods or silently alter the agreed mode architecture. Use a mocked runtime for routine tests and tightly bounded, authorized real Codex smoke tests. Do not run an unbounded self-hosting experiment or start implementation of later stages before earlier acceptance gates pass.

For each milestone: implement a small vertical slice; run deterministic tests and appropriate independent review; repair known defects; report actual results; commit the coherent working checkpoint without pushing; document how to recover and continue. Default to owner approval at milestone boundaries (especially the integration spike) and whenever an architectural deviation, unexpected resource cost, permissions expansion or irreversible action is required. The owner may explicitly authorize autonomous continuation through a specified set of stages. Never represent a partial stage as complete. Keep `docs/PROGRESS.md` or equivalent sufficient for a fresh Codex chat to resume: done/pending work, tests, current commit, open risks, decisions, next action and authoritative spec references. On a long implementation chat, use an ordinary handoff to a fresh Codex chat if necessary before the harness is available.

#### Development-session switching protocol (owner workflow)

Treat this specification and the repository as authoritative, not the previous conversational transcript. Prefer one chat per major milestone (or a coherent tested sub-checkpoint if a milestone is large). Do not force a handoff at an arbitrary context percentage; if the current agent is resolving an intricate active issue with rich context and is progressing, finish a safe boundary first. Switch earlier when frequent compaction, repeated file rereads, forgotten constraints, stalled progress or impending exhaustion make continued execution inefficient. Do not wait until the old thread can no longer produce a useful handoff. Normal Codex Desktop/CLI sessions are used to implement this project; the future harness's runtime thread-recycling mechanism is not a prerequisite.

Before switching, stop launching new implementation work, settle or explicitly record outstanding changes and active processes, run applicable checks, and save a coherent Git checkpoint on the implementation branch. Never discard owner edits or claim a partial milestone passed. If interrupted or blocked, preserve a clearly labeled recoverable partial checkpoint (or an explicit dirty-tree inventory if committing is inappropriate). Update `docs/PROGRESS.md` with specification revision, branch/workspace, implementation commit reference, last validated milestone, current stage and authorization, exact done/pending acceptance gates, test commands/results and evidence paths, consequential decisions and rationale (link detailed decision records), open defects/blockers and uncertainties, environment/runtime setup details without secrets, and a concrete next action. Record any unresolved uncommitted work or external side effects. Do not require a commit to contain its own hash: refer to the last implementation checkpoint or record the full handoff commit in the outgoing message. Commit the progress record alongside or immediately after the implementation checkpoint as appropriate. Keep the progress file concise; link larger reports rather than copying transcripts.

Start the replacement chat in the same repository and intended branch/worktree (or explicitly select the correct checkpoint before proceeding), not a new empty project or unrelated worktree. The incoming agent reads this specification, `docs/PROGRESS.md` and referenced decisions/evidence, inspects actual `git status`/history and relevant files, confirms the checkpoint and authorized next scope, and reconciles discrepancies before changing code. Rerun focused smoke checks if needed; do not redo all prior milestones or infer permission to advance merely because a new chat started. Avoid two active writers on the same development checkout. Ask the owner if authorization, baseline or recovery state is ambiguous. Report any previously untested assumptions rather than silently treating a generated handoff as ground truth.

Suggested owner prompts:

- First chat: “Read ADAPTIVE_HARNESS_CONTEXT.md in full. Follow its implementation sequence. Complete only Milestone 1, validate and commit the checkpoint, update docs/PROGRESS.md, and stop for my review.”
- Outgoing chat (if not already at a gate): “Reach a safe checkpoint, preserve the current work, update docs/PROGRESS.md with the state and concrete next action, and stop. Do not start another milestone.”
- New chat after approval: “Read ADAPTIVE_HARNESS_CONTEXT.md and docs/PROGRESS.md plus referenced decisions/evidence. Inspect the repository and reconcile the checkpoint. I authorize Milestone [number] only (or the remaining approved sub-scope). Implement and validate it, commit the checkpoint, update progress, and stop for review.”

The owner can explicitly authorize a bounded group of milestones if desired. This is a checkpoint-driven development procedure, not a requirement to re-paste the full specification or previous conversation into every new chat.

For the owner's learning, report a compact technical review per milestone, focused on consequential decisions rather than every library call: what alternatives were considered and why rejected, potential weaknesses or bottlenecks, differences from textbook approaches, assumptions and invariants, how the system could fail despite passing tests, what would break at larger scale and which decisions are hard to reverse. Be honest about untested claims. No requirement that the owner manually code routine components or learn every dependency.

### Public repository readiness

Plan for a genuinely reusable and publishable tool. Keep project/user artifacts, generated tests from private repos, credentials, account identifiers, session records, logs, SQLite databases, worktrees and private configuration out of the public repository. Provide `.gitignore`, sanitized fixtures, sample config, README, installation instructions, architecture diagram, real benchmark methodology and a limitations section. Owner chooses the project name/license and explicitly authorizes any remote creation/push/publication. Respect licenses/notices of any copied upstream code and dependencies; do not include proprietary runtime credentials or claim official OpenAI affiliation. The project's own source is distinct from Codex's runtime, which users install/authenticate through supported mechanisms. No fabricated results, unsupported claims of correctness or screenshot data. Compare against vanilla Codex using controlled test conditions and report overhead. Separate working functionality from experimental improvements.

Do not claim a milestone complete without executable tests and evidence. Start with a narrow working vertical slice and incrementally extend it. When delivering the repository, include README setup instructions for the owner's OS, config example, commands to run and test, an explanation of billing/auth assumptions, and a list of remaining limitations. This specification is the source of truth for the first implementation; update it explicitly when the owner approves architectural changes.

## 16. Deferred decisions and non-goals

- Numerical confidence margins and adversary energy parameters are configurable and need calibration. No automatic high-energy pause by default. Post-run sweeps, scent trails, relevance feedback, experience-assisted routing/planning and adversary playbook contribution/retrieval are reversible experimental extensions, not demonstrated gains; keep them independently flaggable. Stateless stewardship is an architectural invariant, while batch size, scheduling, pruning and ranking policies are provisional. Initial concurrency, checkpoint scopes, retrieval weights, decay and feedback ratings are provisional.
- Defer sophisticated semantic loop detection, learned progress estimation and automatic convergence-policy optimization. Use lightweight evidence-based safeguards (§10.1) first; calibrate thresholds from observed traces.
- Exact model and reasoning effort per role are configuration choices; use supported model IDs for the actual account. Do not hard-code speculative models or assume all models available.
- Notification channel and any overnight scheduling are not yet selected or authorized. Initial terminal uses local in-app requests/notifications. The repository is named `personal-harness`; license, panel layout details and numerical defaults remain configurable or owner decisions.
- Actual account/subscription authorization, quota telemetry, native subagent event completeness, context/compaction telemetry and role read isolation must be tested. The supported App Server interface is the starting point, not proof of every event or account entitlement. Desktop attachment/transcript visibility is optional and not required by the primary terminal.
- Avoid implementing a second LLM runtime, a vector database or dedicated embedding service, a distributed cluster, full Codex Desktop feature parity, complex learned scheduling, or an autonomous prompt optimizer in v1 unless evidence establishes a need. Task embeddings, sophisticated learned routing, large-scale procedural-memory mining and more elaborate autonomous janitorial policies are deferred experiments, not prerequisites for the initial working harness.
- Avoid switching modes mid-implementation, deleting or silently rewriting authoritative artifacts, accepting unresolved failures, unlimited recursion/retries, or equating agent confidence and test success with proof of correctness.

### 16.1 Open concerns and later investigation register

Preserve these as explicit engineering questions, not reasons to expand v1 before collecting evidence. Record actual findings and follow-up decisions in the repository's decision/risk records during development and evaluation.

| Concern | What to investigate | Initial mitigation / decision trigger |
|---|---|---|
| Codex integration and visibility | Installed protocol capabilities, full native subagent event access, context metrics, account quota freshness/attribution, authorized subscription-backed execution and hard read isolation. | Integration spike and capability matrix; feature-detect, label missing telemetry, test isolation canaries and do not assume subscription or desktop features work. Revisit if runtime changes. |
| Context fragmentation | Does role isolation improve focus at the expense of missing global constraints or duplicating discovery? | Pinned shared artifacts, scoped upstream requests, original requirements and integration checks. Inspect omission rates, repeated context reads and handoff losses; adjust context packaging before adding roles. |
| Self-reinforcing memory | Do scent trails, ratings, prior routing decisions, experience examples and playbook strategies amplify popularity, stale information or systematically bad policies? | Bounded retrieval/weights, decay, provenance, status/version checks, exploration and baseline comparisons. Keep each experimental path reversible; do not infer counterfactual performance from historical outcomes. |
| Coordination overhead | Do extra agents, delegation, repeated review and context transfers cost more than they save? | Measure communication/context costs, wait/critical-path time, actual quota, stalled loops, quality and human interventions. Keep lightweight Mode 1 and existing agents, use workload-driven scaling, add capacity only for demonstrated needs. |
| Evaluation integrity | Does memory or repeated benchmark exposure leak answers, favorable test strategies or feedback across runs, producing inflated results? | Frozen/partitioned experience and playbook, held-out tasks/tests, controlled starting revisions, matched settings/budgets, independent evaluation and explicit contamination reporting (§15). |

A central later research question: can normal usage accumulate reusable operational and adversarial knowledge that improves quality or reduces cost on genuinely new tasks without model training? Test this using controlled ablations and chronological held-out evaluations after the baseline harness works. Prefer small reversible changes motivated by observed bottlenecks; do not treat the component topology or experimental parameters as proven optimal. Implementation remains checkpoint-driven.

## 17. Bootstrap instruction for the implementing agent

The owner opens the local `personal-harness` Git repository in ordinary Codex Desktop and directs the agent to read this file from the repository root. Inspect existing code/history and `docs/PROGRESS.md` if present; do not assume the repository is empty or overwrite existing work. Do not assume the new harness exists yet. Read the whole document and inspect Git/environment. On a fresh implementation, begin only milestone 1. On a resumed implementation, reconcile the recorded progress and validated checkpoint against the repository; proceed only with the next explicitly authorized milestone and do not redo accepted work without cause. Identify installed CLI/runtime versions, confirm safe subscription-backed authentication, and demonstrate the actual App Server integration in a disposable workspace. Create the minimal scaffolding necessary for that milestone, use a mock where appropriate, and commit a validated checkpoint. Explain what was verified, what was not, and consequential decisions. Stop for owner review before implementing the rest. In replacement chats, load this specification plus `docs/PROGRESS.md`, the relevant decision/evidence records and current Git status; resume the authorized milestone rather than replaying the original conversation. Do not create a remote, purchase credits, expose a remote listener, or run an uncontrolled workload.
