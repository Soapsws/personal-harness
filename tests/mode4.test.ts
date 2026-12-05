import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/store.ts';
import { WorkspaceManager } from '../src/workspace.ts';
import { Mode4Controller, validateMode4Plan, type Mode4ContextBackend, type Mode4LeafExecutor,
  type Mode4Plan } from '../src/mode4.ts';
import type { RoutingDecision } from '../src/router.ts';
import { UserInterruptionError } from '../src/spike.ts';

function fixture(overrides: Record<string, unknown> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'harness-m6-'));
  const repo = join(root, 'repo'), dataDir = join(root, 'data'); mkdirSync(repo);
  const git = (path: string, ...args: string[]) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8' }).trim();
  git(repo, 'init', '-q'); git(repo, 'config', 'user.email', 'fixture@example.invalid');
  git(repo, 'config', 'user.name', 'Fixture');
  writeFileSync(join(repo, 'base.txt'), 'base\n'); git(repo, 'add', 'base.txt'); git(repo, 'commit', '-qm', 'base');
  return { repo, dataDir, git, config: loadConfig({ dataDir, maxConcurrentTurns: 2, ...overrides }),
    cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
function decision(taskId: string, mode: 1 | 2 | 3 | 4): RoutingDecision {
  return { taskId, scores: { 1: mode === 1 ? 1 : 0, 2: mode === 2 ? 1 : 0,
    3: mode === 3 ? 1 : 0, 4: mode === 4 ? 1 : 0 }, proposedMode: mode, mode4Suitable: mode === 4,
    rationale: 'fixture route', artifactRefs: [], uncertainties: [],
    acceptanceCriteria: [{ id: 'result', description: 'scoped result', required: true }], dependencies: [] };
}
const work = (key: string, request: string, dependencies: string[] = []) =>
  ({ key, request, scope: key, kind: 'work' as const, dependencies, required: true });
const integration = (...dependencies: string[]) =>
  ({ key: 'integration', request: 'Integrate outputs', scope: 'system', kind: 'integration' as const,
    dependencies, required: true });
class Context implements Mode4ContextBackend {
  plans = new Map<string, Mode4Plan>();
  classifyFailures = new Map<string, number>();
  async classify({ taskId, request }: { taskId: string; request: string }) {
    const failures = this.classifyFailures.get(request) ?? 0;
    if (failures > 0) { this.classifyFailures.set(request, failures - 1); throw new Error('transient context timeout'); }
    return decision(taskId, request.startsWith('Compose') ? 4 :
      request.startsWith('Integrate') || request.startsWith('Recheck integrated') || request.startsWith('Sweep') ? 2 : 1);
  }
  async decompose({ request }: { request: string }) { return this.plans.get(request); }
  async assessSweep({ request }: { request: { request: string; scope: string } }) {
    return { action: 'sweep' as const, request: request.request, scope: request.scope };
  }
  async assessRepair({ request }: { request: { request: string; scope: string } }) {
    return { action: 'repair' as const, request: request.request, scope: request.scope };
  }
}
class Leaves implements Mode4LeafExecutor {
  starts: string[] = []; completed: string[] = []; active = 0; peak = 0;
  fail = new Set<string>(); sweepOn = new Set<string>(); repairOn = new Set<string>();
  readonly store: Store;
  constructor(store: Store) { this.store = store; }
  async execute(input: Parameters<Mode4LeafExecutor['execute']>[0]) {
    this.starts.push(input.request); this.active++; this.peak = Math.max(this.peak, this.active);
    await new Promise(resolve => setTimeout(resolve, 3));
    const created = this.store.createRun(input.projectId, input.request, input.key, 'mock_leaf');
    const taskId = created.taskId;
    this.store.transition(taskId, 'CREATED', 'READY');
    if (this.fail.has(input.request)) {
      this.store.transition(taskId, 'READY', 'FAILED', 'mock_failed');
      this.active--; return { runId: created.runId, state: 'FAILED' as const, commit: null,
        repairRequest: this.repairOn.has(input.request) ?
          { reason: 'integration failed', request: 'Repair app', scope: 'app' } : undefined };
    }
    const path = new WorkspaceManager(this.store.config.dataDir).create(this.store.projectPath(input.projectId), created.runId, input.baseCommit).path;
    this.store.setWorkspace(taskId, path);
    this.store.transition(taskId, 'READY', 'RUNNING', 'started');
    if (input.request === 'Integrate outputs' || input.request.startsWith('Recheck integrated')) {
      assert.equal(readFileSync(join(path, 'A.txt'), 'utf8'), 'A\n');
      assert.equal(readFileSync(join(path, 'B.txt'), 'utf8'), 'B\n');
    }
    const file = input.request === 'Build A' ? 'A.txt' : input.request === 'Build B' ? 'B.txt' :
      input.request.startsWith('Sweep') ? 'sweep.txt' : `${input.request.replaceAll(' ', '_')}.txt`;
    writeFileSync(join(path, file), `${input.request === 'Build A' ? 'A' : input.request === 'Build B' ? 'B' : input.request}\n`);
    const git = (...args: string[]) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8' }).trim();
    git('add', '-A'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', input.request);
    const commit = git('rev-parse', 'HEAD');
    this.store.setCandidateCommit(taskId, commit);
    this.store.transition(taskId, 'RUNNING', 'VERIFYING');
    this.store.transition(taskId, 'VERIFYING', 'SATISFIED', 'mock_completed');
    this.completed.push(input.request); this.active--;
    return { runId: created.runId, state: 'SATISFIED' as const, commit,
      sweepRequest: this.sweepOn.has(input.request) ? {
        reason: 'uncertain', uncertainty: 'edge behavior', request: 'Sweep A', scope: 'A'
      } : undefined };
  }
}

test('Mode 4 rejects cycles, duplicate work, and missing integration dependency', () => {
  assert.throws(() => validateMode4Plan({ nodes: [work('a', 'A', ['b']), work('b', 'B', ['a']), integration('a', 'b')] }, 'parent', 5), /cyclic/);
  assert.throws(() => validateMode4Plan({ nodes: [work('a', 'A'), work('a', 'B')] }, 'parent', 5), /duplicate/);
  assert.throws(() => validateMode4Plan({ nodes: [work('a', 'A'), work('b', 'B'), integration('a')] }, 'parent', 5), /all work/);
  assert.throws(() => validateMode4Plan({ nodes: [work('a', 'parent')] }, 'parent', 5), /repeats parent/);
});

test('Mode 4 interruption waits for parallel children and retains their interrupted evidence', async () => {
  const f=fixture(),store=new Store(f.config),context=new Context();
  context.plans.set('Compose app',{nodes:[work('a','Build A'),work('b','Build B'),integration('a','b')]});
  let startedResolve:()=>void=()=>{};
  const started=new Promise<void>(resolve=>{startedResolve=resolve;});
  class StoppableLeaves implements Mode4LeafExecutor {
    count=0;releases:Array<()=>void>=[];
    async execute(input:Parameters<Mode4LeafExecutor['execute']>[0]) {
      const created=store.createRun(input.projectId,input.request,input.key,'mock_leaf');
      store.transition(created.taskId,'CREATED','READY');
      store.transition(created.taskId,'READY','RUNNING','started');
      this.count++;if(this.count===2)startedResolve();
      await new Promise<void>(resolve=>this.releases.push(resolve));
      store.transition(created.taskId,'RUNNING','INTERRUPTED','user_interrupted');
      return {runId:created.runId,state:'INTERRUPTED' as const,commit:null};
    }
    async interruptActiveTurns(){for(const release of this.releases)release();}
  }
  const leaves=new StoppableLeaves();
  const backend=Object.assign(context,{stopping:false,async readQuota(){
    if(this.stopping)throw new UserInterruptionError();
    return {observedAt:new Date().toISOString(),source:'fixture',windows:[{id:'short',usedPercent:0,
      resetsAt:null,durationMins:60}]};
  }});
  try{
    const projectId=store.registerProject(f.repo);
    const pending=new Mode4Controller(store,backend,leaves).run(projectId,'Compose app','interrupt-parallel');
    await started;
    backend.stopping=true;await leaves.interruptActiveTurns();
    const run=await pending;
    assert.equal(run.state,'INTERRUPTED');
    assert.equal(run.tasks[0].candidateCommit,null);
    const nodes=store.db.prepare('SELECT state,child_run_id AS childRunId FROM mode4_nodes WHERE parent_run_id=? AND kind=?')
      .all(run.id,'work') as Array<{state:string;childRunId:string}>;
    assert.equal(nodes.length,2);
    assert.ok(nodes.every(node=>node.state==='INTERRUPTED' && store.run(node.childRunId).state==='INTERRUPTED'));
  }finally{store.close();f.cleanup();}
});

test('parallel children, shared prerequisite, and integration use accepted snapshots', async () => {
  const f = fixture(), store = new Store(f.config), context = new Context(), leaves = new Leaves(store);
  try {
    context.plans.set('Compose app', { nodes: [work('a', 'Build A'), work('b', 'Build B'), integration('a', 'b')] });
    const projectId = store.registerProject(f.repo);
    const run = await new Mode4Controller(store, context, leaves).run(projectId, 'Compose app', 'app');
    assert.equal(run.state, 'SATISFIED', JSON.stringify(store.eventsAfter(projectId).filter(e => e.type === 'mode4.error')));
    assert.equal(leaves.peak, 2);
    assert.equal(leaves.completed.at(-1), 'Integrate outputs');
    assert.equal(readFileSync(join(run.tasks[0].workspacePath ?? f.repo, 'base.txt'), 'utf8'), 'base\n');
    const nodes = store.db.prepare('SELECT node_key, state, candidate_commit FROM mode4_nodes WHERE parent_run_id=?').all(run.id) as any[];
    assert.equal(nodes.length, 3); assert.ok(nodes.every(n => n.state === 'SATISFIED' && n.candidate_commit));
    assert.equal((store.db.prepare('SELECT revision FROM mode4_graphs WHERE run_id=?').get(run.id) as any).revision, 1);
    assert.equal(f.git(f.repo, 'status', '--porcelain'), '');
    const reused = await new Mode4Controller(store, context, leaves).run(projectId, 'Compose app', 'app');
    assert.equal(reused.id, run.id); assert.equal(leaves.starts.length, 3);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 4 context advice reduces ready-node concurrency without occupying waiting slots', async () => {
  const f = fixture(), store = new Store(f.config), leaves = new Leaves(store);
  class AdvisoryContext extends Context {
    async adviseResources(input: { readyKeys: string[]; hardConcurrencyCap: number }) {
      assert.ok(input.readyKeys.length >= 1);
      assert.equal(input.hardConcurrencyCap, 2);
      return { action: 'adjust_concurrency' as const, reason: 'pace independent children', maxConcurrency: 1 };
    }
  }
  const context = new AdvisoryContext();
  try {
    context.plans.set('Compose app', { nodes: [work('a', 'Build A'), work('b', 'Build B'), integration('a', 'b')] });
    const run = await new Mode4Controller(store, context, leaves)
      .run(store.registerProject(f.repo), 'Compose app', 'advised');
    assert.equal(run.state, 'SATISFIED');
    assert.equal(leaves.peak, 1);
    assert.ok(store.eventsAfter(run.projectId).some(event => event.type === 'resource.scale' &&
      event.payload.admittedConcurrency === 1));
  } finally { store.close(); f.cleanup(); }
});

test('Mode 4 context advice can request a durable pause before children start', async () => {
  const f = fixture(), store = new Store(f.config), leaves = new Leaves(store);
  class PausingContext extends Context {
    async adviseResources() { return { action: 'request_user' as const, reason: 'scope needs owner decision',
      maxConcurrency: null }; }
  }
  const context = new PausingContext();
  try {
    context.plans.set('Compose app', { nodes: [work('a', 'Build A')] });
    const run = await new Mode4Controller(store, context, leaves)
      .run(store.registerProject(f.repo), 'Compose app', 'advised-pause');
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(run.tasks[0].reasonCode, 'resource_deferred');
    assert.deepEqual(leaves.starts, []);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM human_requests WHERE task_id=?')
      .get(run.tasks[0].id) as any).n, 1);
    await assert.rejects(new Mode4Controller(store, context, leaves).retryFrom(run.id, 'premature'), /answered/);
    const request = store.db.prepare('SELECT id FROM human_requests WHERE task_id=?').get(run.tasks[0].id) as { id: string };
    store.answerUser(request.id, 'Continue with the same graph.');
    const recovered = await new Mode4Controller(store, context, leaves).retryFrom(run.id, 'after-answer');
    assert.equal(recovered.state, 'SATISFIED');
    assert.equal(store.run(run.id).tasks[0].state, 'AWAITING_USER');
  } finally { store.close(); f.cleanup(); }
});

test('Mode 4 checks account reserve before context classification', async () => {
  const f = fixture(), store = new Store(f.config), leaves = new Leaves(store);
  class QuotaContext extends Context {
    override async classify(): Promise<never> { throw new Error('classification should not start'); }
    async readQuota() { return { observedAt: new Date().toISOString(), source: 'fixture',
      windows: [{ id: 'primary', usedPercent: 100, resetsAt: null, durationMins: null }] }; }
  }
  try {
    const run = await new Mode4Controller(store, new QuotaContext(), leaves)
      .run(store.registerProject(f.repo), 'Compose app', 'quota-before-context');
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(run.tasks[0].reasonCode, 'budget_exhausted');
    assert.deepEqual(leaves.starts, []);
  } finally { store.close(); f.cleanup(); }
});

test('nested composition terminates and failed required child prevents parent success', async () => {
  const f = fixture(), store = new Store(f.config), context = new Context(), leaves = new Leaves(store);
  try {
    context.plans.set('Compose outer', { nodes: [work('nested', 'Compose inner')] });
    context.plans.set('Compose inner', { nodes: [work('leaf', 'Build A')] });
    const projectId = store.registerProject(f.repo);
    const good = await new Mode4Controller(store, context, leaves).run(projectId, 'Compose outer', 'nested');
    assert.equal(good.state, 'SATISFIED');
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM mode4_graphs').get() as any).n, 2);
    leaves.fail.add('Build A');
    const bad = await new Mode4Controller(store, context, leaves).run(projectId, 'Compose outer', 'nested-bad');
    assert.equal(bad.state, 'FAILED');
    assert.throws(() => store.transition(bad.tasks[0].id, 'FAILED', 'SATISFIED'), /invalid transition/);
  } finally { store.close(); f.cleanup(); }
});

test('optional sweep holds original leaf provisional and rewrites downstream barrier', async () => {
  const f = fixture({ mode4SweepEnabled: true }), store = new Store(f.config), context = new Context(), leaves = new Leaves(store);
  try {
    context.plans.set('Compose sweep', { nodes: [work('a', 'Build A'), work('b', 'Build B', ['a']), integration('a', 'b')] });
    leaves.sweepOn.add('Build A');
    const run = await new Mode4Controller(store, context, leaves).run(store.registerProject(f.repo), 'Compose sweep', 'sweep');
    assert.equal(run.state, 'SATISFIED');
    assert.deepEqual(leaves.starts, ['Build A', 'Sweep A', 'Build B', 'Integrate outputs']);
    const graph = store.db.prepare('SELECT revision FROM mode4_graphs WHERE run_id=?').get(run.id) as any;
    assert.equal(graph.revision, 2);
    const nodes = store.db.prepare('SELECT node_key, provisional, dependencies_json, selected_mode FROM mode4_nodes WHERE parent_run_id=?').all(run.id) as any[];
    assert.equal(nodes.find(n => n.node_key === 'a').provisional, 0);
    assert.equal(nodes.find(n => n.node_key === 'sweep_a').selected_mode, 2);
    assert.deepEqual(JSON.parse(nodes.find(n => n.node_key === 'b').dependencies_json), ['sweep_a']);
  } finally { store.close(); f.cleanup(); }
});

test('node and sweep budgets fail closed; disabled sweep preserves baseline graph', async () => {
  const f = fixture({ mode4MaxNodes: 3 }), store = new Store(f.config), context = new Context(), leaves = new Leaves(store);
  try {
    context.plans.set('Compose budget', { nodes: [work('a', 'Build A'), work('b', 'Build B'), integration('a', 'b')] });
    leaves.sweepOn.add('Build A');
    const projectId = store.registerProject(f.repo);
    const baseline = await new Mode4Controller(store, context, leaves).run(projectId, 'Compose budget', 'baseline');
    assert.equal(baseline.state, 'SATISFIED');
    assert.equal((store.db.prepare('SELECT revision FROM mode4_graphs WHERE run_id=?').get(baseline.id) as any).revision, 1);
  } finally { store.close(); f.cleanup(); }
  const g = fixture({ mode4MaxNodes: 3, mode4SweepEnabled: true }), s = new Store(g.config), c = new Context(), l = new Leaves(s);
  try {
    c.plans.set('Compose budget', { nodes: [work('a', 'Build A'), work('b', 'Build B'), integration('a', 'b')] });
    l.sweepOn.add('Build A');
    const run = await new Mode4Controller(s, c, l).run(s.registerProject(g.repo), 'Compose budget', 'exhausted');
    assert.equal(run.state, 'FAILED');
    assert.equal((s.db.prepare('SELECT COUNT(*) AS n FROM mode4_nodes WHERE parent_run_id=?').get(run.id) as any).n, 3);
  } finally { s.close(); g.cleanup(); }
});

test('integration failure creates scoped repair and required recheck without erasing failed child', async () => {
  const f = fixture(), store = new Store(f.config), context = new Context(), leaves = new Leaves(store);
  try {
    context.plans.set('Compose repair', { nodes: [work('a', 'Build A'), work('b', 'Build B'), integration('a', 'b')] });
    leaves.fail.add('Integrate outputs'); leaves.repairOn.add('Integrate outputs');
    const run = await new Mode4Controller(store, context, leaves).run(store.registerProject(f.repo), 'Compose repair', 'repair');
    assert.equal(run.state, 'SATISFIED');
    const nodes = store.db.prepare('SELECT node_key, state, required FROM mode4_nodes WHERE parent_run_id=?').all(run.id) as any[];
    assert.deepEqual(nodes.slice(-2).map(n => n.state), ['SATISFIED', 'SATISFIED']);
    assert.equal(nodes.find(n => n.node_key === 'integration').state, 'FAILED');
    assert.equal(nodes.find(n => n.node_key === 'integration').required, 0);
    assert.equal((store.db.prepare('SELECT revision FROM mode4_graphs WHERE run_id=?').get(run.id) as any).revision, 2);
    assert.equal(leaves.completed.at(-1)?.startsWith('Recheck integrated'), true);
  } finally { store.close(); f.cleanup(); }
});

test('new recovery attempt reuses accepted child commits and retries pending integration', async () => {
  const f = fixture(), store = new Store(f.config), context = new Context(), leaves = new Leaves(store);
  try {
    context.plans.set('Compose recover', { nodes: [work('a', 'Build A'), work('b', 'Build B'), integration('a', 'b')] });
    context.classifyFailures.set('Integrate outputs', 2);
    const project = store.registerProject(f.repo), controller = new Mode4Controller(store, context, leaves);
    const failed = await controller.run(project, 'Compose recover', 'failed');
    assert.equal(failed.state, 'FAILED');
    assert.deepEqual(leaves.starts, ['Build A', 'Build B']);
    const recovered = await controller.retryFrom(failed.id, 'retry');
    assert.equal(recovered.state, 'SATISFIED');
    assert.equal(store.run(failed.id).state, 'FAILED');
    assert.deepEqual(leaves.starts, ['Build A', 'Build B', 'Integrate outputs']);
    assert.notEqual(recovered.id, failed.id);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM mode4_graphs').get() as any).n, 2);
  } finally { store.close(); f.cleanup(); }
});
