import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chooseMode, validateDecision, type Mode, type RoutingDecision } from './router.ts';
import type { ContextInput } from './mode1.ts';
import { Store } from './store.ts';
import { ResourceAdmissionError, ResourceService, validateResourceAdvice,
  type QuotaSample, type ResourceAdvice } from './resources.ts';
import { contextPackage } from './context-broker.ts';
import { UserInterruptionError } from './spike.ts';

export type Mode4Node = { key: string; request: string; scope: string; kind: 'work' | 'integration' | 'sweep';
  dependencies: string[]; required: boolean; sweepFor?: string };
export type Mode4Plan = { nodes: Mode4Node[] };
export type SweepRequest = { reason: string; uncertainty: string; request: string; scope: string };
export type RepairRequest = { reason: string; request: string; scope: string };
export type LeafResult = { runId: string; state: 'SATISFIED' | 'FAILED' | 'AWAITING_USER' | 'INTERRUPTED';
  commit: string | null; sweepRequest?: SweepRequest; repairRequest?: RepairRequest; reused?: boolean };
export interface Mode4ContextBackend {
  classify(input: ContextInput): Promise<unknown>;
  decompose(input: { request: string; projectPath: string; baseCommit: string; depth: number; maxNodes: number;
    retrievedArtifacts?: Array<{ title: string; summary: string; content: string }>; similarExperience?: unknown[] }): Promise<unknown>;
  readQuota?(): Promise<QuotaSample | null>;
  adviseResources?(input: { request: string; projectPath: string; runId: string; depth: number;
    readyKeys: string[]; pendingCount: number; completedCount: number; remainingNodeBudget: number;
    elapsedMs: number; hardConcurrencyCap: number; quota: QuotaSample | null }): Promise<ResourceAdvice>;
  assessSweep?(input: { node: Mode4Node; request: SweepRequest; remainingNodes: number; projectPath: string }): Promise<
    { action: 'sweep'; request: string; scope: string } | { action: 'pause'; reason: string }>;
  assessRepair?(input: { node: Mode4Node; request: RepairRequest; remainingNodes: number; projectPath: string }): Promise<
    { action: 'repair'; request: string; scope: string } | { action: 'pause'; reason: string }>;
}
export interface Mode4LeafExecutor {
  execute(input: { projectId: string; request: string; key: string; mode: 1 | 2 | 3;
    baseCommit: string; decision: RoutingDecision; minimumMode?: Mode; verificationOnly?: boolean;
    integrationRequirement?: string }): Promise<LeafResult>;
  interruptActiveTurns?(): Promise<void>;
}

function git(path: string, ...args: string[]) {
  return execFileSync('git', ['-C', path, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function nonempty(value: unknown): value is string { return typeof value === 'string' && !!value.trim(); }

export function validateMode4Plan(raw: unknown, parentRequest: string, maxNodes: number): Mode4Plan {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as any).nodes)) throw new Error('malformed Mode 4 graph');
  const nodes = (raw as Mode4Plan).nodes;
  if (!nodes.length || nodes.length > maxNodes) throw new Error('Mode 4 node budget exhausted');
  const keys = new Set<string>(), scopes = new Set<string>();
  for (const node of nodes) {
    if (!node || !/^[a-zA-Z0-9_-]+$/.test(node.key) || keys.has(node.key) ||
      !nonempty(node.request) || !nonempty(node.scope) || !['work', 'integration'].includes(node.kind) ||
      typeof node.required !== 'boolean' || !Array.isArray(node.dependencies) ||
      !node.dependencies.every(nonempty) || new Set(node.dependencies).size !== node.dependencies.length)
      throw new Error('invalid or duplicate Mode 4 node');
    if (node.request.trim().toLowerCase() === parentRequest.trim().toLowerCase())
      throw new Error('Mode 4 child repeats parent request');
    if (node.scope.trim().toLowerCase() === parentRequest.trim().toLowerCase())
      throw new Error('Mode 4 child has no scope reduction');
    const signature = `${node.request.trim().toLowerCase()}\u0000${node.scope.trim().toLowerCase()}`;
    if (scopes.has(signature)) throw new Error('duplicated Mode 4 work scope');
    scopes.add(signature);
    keys.add(node.key);
  }
  for (const node of nodes) for (const dep of node.dependencies)
    if (!keys.has(dep) || dep === node.key) throw new Error('unknown or self dependency');
  const visiting = new Set<string>(), visited = new Set<string>();
  const byKey = new Map(nodes.map(n => [n.key, n]));
  function visit(key: string) {
    if (visiting.has(key)) throw new Error('cyclic Mode 4 graph');
    if (visited.has(key)) return;
    visiting.add(key);
    for (const dep of byKey.get(key)!.dependencies) visit(dep);
    visiting.delete(key); visited.add(key);
  }
  for (const node of nodes) visit(node.key);
  const work = nodes.filter(n => n.kind === 'work');
  const integration = nodes.filter(n => n.kind === 'integration');
  if (!work.length || integration.length > 1) throw new Error('Mode 4 requires work and at most one integration child');
  if (work.length > 1) {
    if (integration.length !== 1 || !integration[0].required) throw new Error('multiple outputs require integration child');
    const ancestors = new Set<string>();
    function collect(key: string) { for (const dep of byKey.get(key)!.dependencies) if (!ancestors.has(dep)) { ancestors.add(dep); collect(dep); } }
    collect(integration[0].key);
    if (work.some(n => !ancestors.has(n.key))) throw new Error('integration must depend on all work outputs');
  }
  if (integration.length && nodes.some(n => n.key !== integration[0].key && n.dependencies.includes(integration[0].key)))
    throw new Error('integration child must be terminal');
  return { nodes };
}

type Budget = { used: number; max: number };
type StoredNode = Mode4Node & { state: string; selectedMode: Mode | null; childRunId: string | null;
  commit: string | null; provisional: boolean };

export class Mode4Controller {
  readonly store: Store; readonly backend: Mode4ContextBackend; readonly leaves: Mode4LeafExecutor;
  constructor(store: Store, backend: Mode4ContextBackend, leaves: Mode4LeafExecutor) {
    this.store = store; this.backend = backend; this.leaves = leaves;
  }
  private async classify(input: ContextInput, admissionTaskId: string) {
    const task = this.store.task(admissionTaskId);
    await new ResourceService(this.store).admitTurn(task.runId, task.id, 'context',
      this.backend.readQuota?.bind(this.backend));
    try { return await this.backend.classify(input); }
    catch (error) {
      if (error instanceof UserInterruptionError) throw error;
      // Classification has read-only side effects. A single fresh attempt is safe
      // when a transient App Server turn stalls before any task mode is frozen.
      this.store.appendEvent(this.store.registerProject(input.projectPath), null, null,
        'mode4.context_retry', 'engine', { taskId: input.taskId, error: String(error) });
      await new ResourceService(this.store).admitTurn(task.runId, task.id, 'context_retry',
        this.backend.readQuota?.bind(this.backend));
      return this.backend.classify(input);
    }
  }

  private nodes(runId: string): StoredNode[] {
    const rows = this.store.db.prepare('SELECT * FROM mode4_nodes WHERE parent_run_id=? ORDER BY rowid').all(runId) as any[];
    return rows.map(r => ({ key: r.node_key, request: r.request, scope: r.scope, kind: r.kind,
      required: !!r.required, dependencies: JSON.parse(r.dependencies_json), sweepFor: r.sweep_for ?? undefined,
      state: r.state, selectedMode: r.selected_mode, childRunId: r.child_run_id,
      commit: r.candidate_commit, provisional: !!r.provisional }));
  }
  private persistGraph(runId: string, plan: Mode4Plan, depth: number, baseCommit: string) {
    const at = new Date().toISOString();
    this.store.transaction(() => {
      this.store.db.prepare('INSERT INTO mode4_graphs VALUES (?, 1, ?, ?, ?, ?, ?, ?)')
        .run(runId, depth, baseCommit, 'active', JSON.stringify(plan), at, at);
      this.store.db.prepare('INSERT INTO mode4_graph_revisions VALUES (?, 1, ?, ?, ?)')
        .run(runId, JSON.stringify(plan), 'initial_decomposition', at);
      const insert = this.store.db.prepare(`INSERT INTO mode4_nodes
        (parent_run_id,node_key,request,scope,kind,required,dependencies_json,state,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,'PENDING',?,?)`);
      for (const node of plan.nodes) insert.run(runId, node.key, node.request, node.scope, node.kind,
        Number(node.required), JSON.stringify(node.dependencies), at, at);
    });
  }
  private addSweep(runId: string, source: StoredNode, request: string, scope: string) {
    const nodes = this.nodes(runId);
    const key = `sweep_${source.key}`;
    if (nodes.some(n => n.key === key)) throw new Error('duplicate sweep');
    const revised: Mode4Plan = { nodes: nodes.map(({ state, selectedMode, childRunId, commit, provisional, ...node }) => ({
      ...node, dependencies: node.key === source.key ? node.dependencies : node.dependencies.map(d => d === source.key ? key : d)
    })).concat([{ key, request, scope, kind: 'sweep', dependencies: [source.key], required: true, sweepFor: source.key }]) };
    const at = new Date().toISOString();
    this.store.transaction(() => {
      const graph = this.store.db.prepare('SELECT revision FROM mode4_graphs WHERE run_id=?').get(runId) as any;
      const revision = graph.revision + 1;
      this.store.db.prepare('UPDATE mode4_graphs SET revision=?, plan_json=?, updated_at=? WHERE run_id=?')
        .run(revision, JSON.stringify(revised), at, runId);
      this.store.db.prepare('INSERT INTO mode4_graph_revisions VALUES (?,?,?,?,?)')
        .run(runId, revision, JSON.stringify(revised), 'post_run_sweep', at);
      for (const node of revised.nodes) {
        if (node.key === key) this.store.db.prepare(`INSERT INTO mode4_nodes
          (parent_run_id,node_key,request,scope,kind,required,dependencies_json,state,sweep_for,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,'PENDING',?,?,?)`)
          .run(runId, key, request, scope, 'sweep', 1, JSON.stringify([source.key]), source.key, at, at);
        else this.store.db.prepare('UPDATE mode4_nodes SET dependencies_json=?, updated_at=? WHERE parent_run_id=? AND node_key=?')
          .run(JSON.stringify(node.dependencies), at, runId, node.key);
      }
      this.store.db.prepare('UPDATE mode4_nodes SET provisional=1 WHERE parent_run_id=? AND node_key=?').run(runId, source.key);
    });
  }
  private addRepair(runId: string, failed: StoredNode, request: string, scope: string) {
    const nodes = this.nodes(runId), ordinal = nodes.filter(n => n.kind === 'integration').length;
    const repairKey = `repair_${ordinal}`, retryKey = `integration_retry_${ordinal}`;
    const repair: Mode4Node = { key: repairKey, request, scope, kind: 'work',
      dependencies: [...failed.dependencies], required: true };
    const retry: Mode4Node = { key: retryKey, request: `Recheck integrated result after ${repairKey}: ${failed.request}`,
      scope: 'system integration', kind: 'integration', dependencies: [...failed.dependencies, repairKey], required: true };
    const revised: Mode4Plan = { nodes: nodes.map(({ state, selectedMode, childRunId, commit, provisional, ...node }) =>
      ({ ...node, required: node.key === failed.key ? false : node.required })).concat([repair, retry]) };
    const at = new Date().toISOString();
    this.store.transaction(() => {
      const graph = this.store.db.prepare('SELECT revision FROM mode4_graphs WHERE run_id=?').get(runId) as any;
      const revision = graph.revision + 1;
      this.store.db.prepare('UPDATE mode4_graphs SET revision=?, plan_json=?, updated_at=? WHERE run_id=?')
        .run(revision, JSON.stringify(revised), at, runId);
      this.store.db.prepare('INSERT INTO mode4_graph_revisions VALUES (?,?,?,?,?)')
        .run(runId, revision, JSON.stringify(revised), 'integration_repair', at);
      this.store.db.prepare('UPDATE mode4_nodes SET required=0, updated_at=? WHERE parent_run_id=? AND node_key=?')
        .run(at, runId, failed.key);
      const insert = this.store.db.prepare(`INSERT INTO mode4_nodes
        (parent_run_id,node_key,request,scope,kind,required,dependencies_json,state,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,'PENDING',?,?)`);
      for (const node of [repair, retry]) insert.run(runId, node.key, node.request, node.scope, node.kind,
        Number(node.required), JSON.stringify(node.dependencies), at, at);
    });
  }
  private baseFor(projectPath: string, runId: string, node: StoredNode, parentBase: string, nodes: StoredNode[]) {
    const deps = node.dependencies.map(key => nodes.find(n => n.key === key)!);
    if (!deps.length) return parentBase;
    if (deps.some(d => !d.commit)) throw new Error('dependency has no candidate commit');
    if (deps.length === 1) return deps[0].commit!;
    const staging = join(this.store.config.dataDir, 'mode4-staging', `${runId}-${node.key}`);
    mkdirSync(join(this.store.config.dataDir, 'mode4-staging'), { recursive: true });
    git(projectPath, 'worktree', 'add', '--detach', staging, parentBase);
    try {
      for (const dep of deps) git(staging, '-c', 'user.name=Personal Harness', '-c',
        'user.email=personal-harness@local.invalid', 'merge', '--no-ff', '--no-edit', dep.commit!);
      return git(staging, 'rev-parse', 'HEAD');
    } catch (error) {
      try { git(staging, 'merge', '--abort'); } catch {}
      throw new Error(`dependency merge failed for ${node.key}: ${String(error)}`);
    }
  }
  private updateNode(runId: string, key: string, state: string, values: { mode?: Mode; decision?: RoutingDecision;
    childRunId?: string; commit?: string | null } = {}) {
    const old = this.nodes(runId).find(n => n.key === key);
    if (!old) throw new Error('unknown Mode 4 node');
    if (values.mode && old.selectedMode && values.mode !== old.selectedMode) throw new Error('Mode 4 child mode is immutable');
    this.store.db.prepare(`UPDATE mode4_nodes SET state=?, selected_mode=COALESCE(?,selected_mode),
      decision_json=COALESCE(?,decision_json), child_run_id=COALESCE(?,child_run_id),
      candidate_commit=COALESCE(?,candidate_commit), updated_at=? WHERE parent_run_id=? AND node_key=?`)
      .run(state, values.mode ?? null, values.decision ? JSON.stringify(values.decision) : null,
        values.childRunId ?? null, values.commit ?? null, new Date().toISOString(), runId, key);
  }
  private linkChild(parentTaskId: string, runId: string, node: StoredNode, childRunId: string) {
    const childTaskId = this.store.run(childRunId).tasks[0].id;
    this.store.transaction(() => {
      this.store.db.prepare('UPDATE tasks SET parent_id=? WHERE id=? AND parent_id IS NULL').run(parentTaskId, childTaskId);
      const parent = this.store.db.prepare('SELECT parent_id FROM tasks WHERE id=?').get(childTaskId) as any;
      if (parent.parent_id !== parentTaskId && this.store.task(childTaskId).state !== 'SATISFIED')
        throw new Error('unfinished child task already belongs to another parent');
      for (const key of node.dependencies) {
        const dep = this.nodes(runId).find(n => n.key === key);
        if (!dep?.childRunId) throw new Error('dependency task missing');
        this.store.db.prepare('INSERT OR IGNORE INTO dependencies VALUES (?,?)')
          .run(childTaskId, this.store.run(dep.childRunId).tasks[0].id);
      }
    });
  }
  private async executeNode(projectId: string, parentRunId: string, parentTaskId: string,
    node: StoredNode, parentBase: string, depth: number, budget: Budget) {
    const projectPath = this.store.projectPath(projectId);
    const snapshot = this.baseFor(projectPath, parentRunId, node, parentBase, this.nodes(parentRunId));
    const syntheticId = `${parentTaskId}:${node.key}`;
    const raw = await this.classify({ taskId: syntheticId, request: node.request, projectPath,
      ...contextPackage(this.store, projectId, parentTaskId, node.request) }, parentTaskId);
    const decision = validateDecision(raw, syntheticId, ref => this.store.validArtifact(projectId, ref));
    if (decision.dependencies.length) throw new Error('child route must not redefine graph dependencies');
    const minimumMode = node.kind === 'sweep' || node.kind === 'integration' ? 2 : undefined;
    const selected = chooseMode(decision, { version: 'pilot-v1', margin: this.store.config.routingMargin },
      undefined, minimumMode).selectedMode;
    if (node.kind === 'integration' && selected === 4) throw new Error('integration child must use a leaf verification workflow');
    if (selected === 4 && depth >= this.store.config.mode4MaxDepth) throw new Error('Mode 4 depth budget exhausted');
    this.updateNode(parentRunId, node.key, 'RUNNING', { mode: selected, decision });
    const key = `mode4:${parentRunId}:${node.key}`;
    const result = selected === 4
      ? await this.runGraph(projectId, node.request, key, snapshot, depth + 1, budget, undefined)
      : await this.leaves.execute({ projectId, request: node.request, key, mode: selected, baseCommit: snapshot,
        decision, minimumMode, verificationOnly: node.kind === 'integration',
        integrationRequirement: node.kind === 'integration' ? this.store.run(parentRunId).originalRequest : undefined });
    const child = this.store.run(result.runId);
    if (child.tasks[0].state !== result.state || child.tasks[0].candidateCommit !== result.commit ||
      (child.tasks[0].selectedMode !== null && child.tasks[0].selectedMode !== selected))
      throw new Error('Mode 4 leaf result disagrees with persisted child evidence');
    this.linkChild(parentTaskId, parentRunId, node, result.runId);
    if (result.state !== 'SATISFIED' || !result.commit) {
      this.updateNode(parentRunId, node.key, result.state, { childRunId: result.runId });
      if (node.kind === 'integration' && result.repairRequest) {
        if (budget.used + 2 > budget.max || this.nodes(parentRunId).filter(n => n.kind === 'integration').length - 1 >=
          this.store.config.mode4MaxRepairs) throw new Error('Mode 4 integration repair budget exhausted');
        if (this.backend.assessRepair) await new ResourceService(this.store).admitTurn(parentRunId, parentTaskId,
          'context_repair', this.backend.readQuota?.bind(this.backend));
        const advice = await this.backend.assessRepair?.({ node, request: result.repairRequest,
          remainingNodes: budget.max - budget.used, projectPath });
        if (!advice || advice.action === 'pause') throw new Error(`unresolved integration failure: ${advice?.reason ?? result.repairRequest.reason}`);
        budget.used += 2;
        this.addRepair(parentRunId, node, advice.request, advice.scope);
      }
      return;
    }
    // A recovered child can have a different but equivalent merge commit from
    // reconstructing its snapshot. Its candidate must still contain each pinned
    // accepted dependency and the original parent baseline in its ancestry.
    if (result.reused) {
      git(projectPath, 'merge-base', '--is-ancestor', parentBase, result.commit);
      for (const key of node.dependencies) {
        const dependency = this.nodes(parentRunId).find(n => n.key === key)!;
        git(projectPath, 'merge-base', '--is-ancestor', dependency.commit!, result.commit);
      }
    } else git(projectPath, 'merge-base', '--is-ancestor', snapshot, result.commit);
    this.updateNode(parentRunId, node.key, 'SATISFIED', { childRunId: result.runId, commit: result.commit });
    if (node.kind === 'sweep') this.store.db.prepare('UPDATE mode4_nodes SET provisional=0 WHERE parent_run_id=? AND node_key=?')
      .run(parentRunId, node.sweepFor!);
    if (result.sweepRequest && node.kind === 'work' && selected < 3 && this.store.config.mode4SweepEnabled) {
      if (budget.used >= budget.max || this.nodes(parentRunId).filter(n => n.kind === 'sweep').length >= this.store.config.mode4MaxSweeps)
        throw new Error('Mode 4 sweep budget exhausted');
      budget.used++;
      if (this.backend.assessSweep) await new ResourceService(this.store).admitTurn(parentRunId, parentTaskId,
        'context_sweep', this.backend.readQuota?.bind(this.backend));
      const advice = await this.backend.assessSweep?.({ node, request: result.sweepRequest,
        remainingNodes: budget.max - budget.used + 1, projectPath });
      if (!advice || advice.action === 'pause') throw new Error(`unresolved sweep request: ${advice?.reason ?? result.sweepRequest.reason}`);
      if (this.nodes(parentRunId).filter(n => n.kind === 'sweep').length >= this.store.config.mode4MaxSweeps)
        throw new Error('Mode 4 sweep count exhausted');
      this.addSweep(parentRunId, node, advice.request, advice.scope);
    }
  }
  private async runGraph(projectId: string, request: string, key: string, baseCommit: string,
    depth: number, budget: Budget, ownerOverride?: Mode): Promise<LeafResult> {
    const created = this.store.createRun(projectId, request, key, 'mode4');
    if (created.reused) {
      const run = this.store.run(created.runId), task = run.tasks[0];
      return { runId: run.id, state: run.state as LeafResult['state'], commit: task.candidateCommit };
    }
    const { runId, taskId } = created;
    try {
      this.store.transition(taskId, 'CREATED', 'ROUTING');
      const packageForContext = contextPackage(this.store, projectId, taskId, request);
      const raw = await this.classify({ taskId, request, projectPath: this.store.projectPath(projectId),
        ...packageForContext }, taskId);
      const decision = validateDecision(raw, taskId, ref => this.store.validArtifact(projectId, ref));
      const selection = chooseMode(decision, { version: 'pilot-v1', margin: this.store.config.routingMargin }, ownerOverride);
      this.store.saveRouting(taskId, decision, selection, ownerOverride ?? null);
      if (selection.selectedMode !== 4) throw new Error('Mode 4 entry requires a Mode 4 route');
      this.store.transition(taskId, 'ROUTING', 'READY');
      await new ResourceService(this.store).admitTurn(runId, taskId, 'context_plan',
        this.backend.readQuota?.bind(this.backend));
      const rawPlan = await this.backend.decompose({ request, projectPath: this.store.projectPath(projectId),
        baseCommit, depth, maxNodes: budget.max - budget.used,
        retrievedArtifacts: packageForContext.retrievedArtifacts, similarExperience: packageForContext.similarExperience });
      const plan = validateMode4Plan(rawPlan, request, budget.max - budget.used);
      budget.used += plan.nodes.length;
      this.persistGraph(runId, plan, depth, baseCommit);
      this.store.transition(taskId, 'READY', 'RUNNING', 'started');
      while (true) {
        const admission = await new ResourceService(this.store).admitTurn(runId, taskId, 'scheduler',
          this.backend.readQuota?.bind(this.backend));
        const nodes = this.nodes(runId);
        if (nodes.some(n => n.required && ['FAILED', 'AWAITING_USER'].includes(n.state)))
          throw new Error('required Mode 4 child failed or paused');
        const pending = nodes.filter(n => n.state === 'PENDING');
        if (!pending.length) break;
        const ready = pending.filter(n => n.dependencies.every(key => {
          const dep = nodes.find(n => n.key === key)!;
          return dep.state === 'SATISFIED' && (!dep.provisional || n.sweepFor === dep.key);
        }));
        if (!ready.length) throw new Error('Mode 4 graph has blocked dependencies');
        let concurrency = Math.min(ready.length, admission.maxConcurrency);
        if (this.backend.adviseResources) {
          await new ResourceService(this.store).admitTurn(runId, taskId, 'context_resource',
            this.backend.readQuota?.bind(this.backend));
          const rawAdvice = await this.backend.adviseResources({ request, projectPath: this.store.projectPath(projectId),
            runId, depth, readyKeys: ready.map(n => n.key), pendingCount: pending.length,
            completedCount: nodes.filter(n => n.state === 'SATISFIED').length,
            remainingNodeBudget: budget.max - budget.used,
            elapsedMs: Date.now() - Date.parse(this.store.run(runId).createdAt),
            hardConcurrencyCap: admission.maxConcurrency, quota: new ResourceService(this.store).latest(runId) });
          const advice = validateResourceAdvice(rawAdvice, admission.maxConcurrency);
          this.store.appendEvent(projectId, runId, taskId, 'resource.advice', 'engine', advice);
          if (advice.action === 'fail') throw new Error(`context resource advice failed run: ${advice.reason}`);
          if (advice.action === 'defer_new_work' || advice.action === 'request_user') {
            this.store.requestUser(taskId, `Mode 4 resource advice: ${advice.reason}`);
            this.store.transition(taskId, 'RUNNING', 'AWAITING_USER', 'resource_deferred');
            return { runId, state: 'AWAITING_USER', commit: null };
          }
          if (advice.action === 'adjust_concurrency') concurrency = Math.min(concurrency, advice.maxConcurrency!);
        }
        this.store.appendEvent(projectId, runId, taskId, 'resource.scale', 'engine',
          { ready: ready.length, pending: pending.length, admittedConcurrency: concurrency,
            hardCap: admission.maxConcurrency });
        const batch = ready.slice(0, concurrency);
        const outcomes = await Promise.allSettled(batch.map(n => this.executeNode(projectId, runId, taskId, n, baseCommit, depth, budget)));
        const failure = outcomes.find(o => o.status === 'rejected');
        if (failure?.status === 'rejected') throw failure.reason;
        this.store.checkpoint(taskId, 'mode4_children_batch', { keys: batch.map(n => n.key), revision:
          (this.store.db.prepare('SELECT revision FROM mode4_graphs WHERE run_id=?').get(runId) as any).revision });
      }
      const nodes = this.nodes(runId);
      if (nodes.some(n => n.required && (n.state !== 'SATISFIED' || n.provisional))) throw new Error('required child incomplete');
      const final = [...nodes].reverse().find(n => n.kind === 'integration' && n.required) ??
        nodes.find(n => n.required && n.kind === 'work');
      if (!final?.commit) throw new Error('Mode 4 final candidate missing');
      if (final.childRunId) {
        const workspace = this.store.run(final.childRunId).tasks[0].workspacePath;
        if (workspace) this.store.setWorkspace(taskId, workspace);
      }
      this.store.setCandidateCommit(taskId, final.commit);
      this.store.db.prepare("UPDATE mode4_graphs SET status='verified', updated_at=? WHERE run_id=?").run(new Date().toISOString(), runId);
      this.store.transition(taskId, 'RUNNING', 'VERIFYING');
      this.store.transition(taskId, 'VERIFYING', 'SATISFIED', 'mode4_completed');
      return { runId, state: 'SATISFIED', commit: final.commit };
    } catch (error) {
      const state = this.store.task(taskId).state;
      if (error instanceof UserInterruptionError) {
        if (['CREATED','ROUTING','READY','RUNNING','VERIFYING'].includes(state))
          this.store.transition(taskId,state,'INTERRUPTED','user_interrupted');
        return {runId,state:'INTERRUPTED',commit:null};
      }
      if (error instanceof ResourceAdmissionError && ['ROUTING','READY','RUNNING','VERIFYING'].includes(state)) {
        this.store.requestUser(taskId, `Mode 4 resource admission paused: ${error.message}`);
        this.store.transition(taskId, state, 'AWAITING_USER', 'budget_exhausted');
        return { runId, state: 'AWAITING_USER', commit: null };
      }
      if (['CREATED', 'ROUTING', 'READY', 'RUNNING', 'VERIFYING'].includes(state))
        this.store.transition(taskId, state, 'FAILED', 'invalid_result');
      this.store.appendEvent(projectId, runId, taskId, 'mode4.error', 'engine', { message: String(error) });
      return { runId, state: 'FAILED', commit: null };
    }
  }
  async run(projectId: string, request: string, key: string, ownerOverride?: Mode) {
    const baseCommit = git(this.store.projectPath(projectId), 'rev-parse', 'HEAD');
    const result = await this.runGraph(projectId, request, key, baseCommit, 0,
      { used: 0, max: this.store.config.mode4MaxNodes }, ownerOverride);
    return this.store.run(result.runId);
  }
  async retryFrom(oldRunId: string, newKey: string) {
    const old = this.store.run(oldRunId), root = old.tasks[0];
    const answeredPause = root.state === 'AWAITING_USER' && root.reasonCode === 'resource_deferred' &&
      (this.store.db.prepare(`SELECT status FROM human_requests WHERE task_id=? ORDER BY rowid DESC LIMIT 1`)
        .get(root.id) as any)?.status === 'answered';
    if (!(['FAILED','INTERRUPTED'].includes(root.state) || answeredPause) || root.selectedMode !== 4)
      throw new Error('Mode 4 recovery requires failure, interruption or an answered resource pause');
    const graph = this.store.db.prepare('SELECT * FROM mode4_graphs WHERE run_id=?').get(oldRunId) as any;
    if (!graph || graph.revision !== 1) throw new Error('recovery of revised Mode 4 graphs requires manual replanning');
    const plan = JSON.parse(graph.plan_json) as Mode4Plan;
    const rows = this.nodes(oldRunId);
    if (rows.some(n => n.state === 'RUNNING' || (n.state === 'SATISFIED' &&
      (n.selectedMode === 4 || !n.childRunId || !n.commit))))
      throw new Error('uncertain child side effect requires reconciliation before recovery');
    const oldDecision = this.store.routing(root.id).decision;
    const backend: Mode4ContextBackend = {
      classify: async input => {
        if (input.request === old.originalRequest) return { ...oldDecision, taskId: input.taskId };
        const reused = rows.find(n => n.request === input.request && n.state === 'SATISFIED');
        return reused ? { ...JSON.parse((this.store.db.prepare(`SELECT decision_json FROM mode4_nodes
          WHERE parent_run_id=? AND node_key=?`).get(oldRunId, reused.key) as any).decision_json), taskId: input.taskId } :
          this.backend.classify(input);
      },
      decompose: async () => plan,
      readQuota: this.backend.readQuota?.bind(this.backend),
      assessSweep: this.backend.assessSweep?.bind(this.backend),
      assessRepair: this.backend.assessRepair?.bind(this.backend)
    };
    const leaves: Mode4LeafExecutor = { execute: async input => {
      const reused = rows.find(n => n.key === input.key.split(':').at(-1) && n.state === 'SATISFIED');
      if (reused && reused.childRunId && reused.commit) {
        git(this.store.projectPath(old.projectId), 'cat-file', '-e', `${reused.commit}^{commit}`);
        return { runId: reused.childRunId, state: 'SATISFIED', commit: reused.commit, reused: true };
      }
      return this.leaves.execute(input);
    } };
    const resumed = new Mode4Controller(this.store, backend, leaves);
    const result = await resumed.runGraph(old.projectId, old.originalRequest, newKey, graph.base_commit, graph.depth,
      { used: 0, max: this.store.config.mode4MaxNodes }, 4);
    const run = this.store.run(result.runId);
    this.store.appendEvent(old.projectId, run.id, run.tasks[0].id, 'mode4.recovery_attempt', 'engine',
      { previousRunId: oldRunId, reusedChildKeys: rows.filter(n => n.state === 'SATISFIED').map(n => n.key) });
    return run;
  }
}
