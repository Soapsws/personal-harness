import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/store.ts';
import { Mode1Controller } from '../src/mode1-controller.ts';
import { MockModeBackend, defaultMode1Decision } from '../src/mode1.ts';
import { chooseMode, validateDecision, type RoutingDecision } from '../src/router.ts';
import { MemoryService } from '../src/memory.ts';
import { UserInterruptionError } from '../src/spike.ts';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'harness-m3-'));
  const repo = join(root, 'repo'), dataDir = join(root, 'data');
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q'); git('config', 'user.email', 'fixture@example.invalid'); git('config', 'user.name', 'Fixture');
  writeFileSync(join(repo, 'value.txt'), 'old\n'); git('add', 'value.txt'); git('commit', '-qm', 'initial');
  return { root, repo, dataDir, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('score validation rejects malformed, unnormalized, mismatched, and foreign artifact decisions', () => {
  const good = defaultMode1Decision('task');
  assert.equal(validateDecision(good, 'task', () => true).proposedMode, 1);
  assert.throws(() => validateDecision(good, 'other', () => true), /malformed/);
  assert.throws(() => validateDecision({ ...good, scores: { ...good.scores, 1: NaN } }, 'task', () => true), /finite/);
  assert.throws(() => validateDecision({ ...good, scores: { ...good.scores, 1: -0.1 } }, 'task', () => true), /finite/);
  assert.throws(() => validateDecision({ ...good, scores: { ...good.scores, 1: 0.8 } }, 'task', () => true), /sum to 1/);
  assert.throws(() => validateDecision({ ...good, artifactRefs: [{ id: 'x', version: 1 }] }, 'task', () => false), /artifact/);
  assert.throws(() => validateDecision({ ...good, proposedMode: 4 }, 'task', () => true), /proposed mode/);
});

test('confidence gate escalates plausible modes, excludes unsuitable Mode 4, and honors override', () => {
  const decision: RoutingDecision = { ...defaultMode1Decision('t'), scores: { 1: 0.4, 2: 0.38, 3: 0.12, 4: 0.1 } };
  const policy = { version: 'test', margin: 0.03 };
  assert.equal(chooseMode(decision, policy).selectedMode, 2);
  assert.equal(chooseMode(decision, policy, 1).selectedMode, 1);
  const four = { ...decision, scores: { 1: 0.1, 2: 0.2, 3: 0.25, 4: 0.45 }, mode4Suitable: false };
  assert.equal(chooseMode(four, policy).selectedMode, 3);
  const simple = defaultMode1Decision('t');
  const composition = chooseMode(simple, policy, undefined, 2);
  assert.equal(composition.selectedMode, 2);
  assert.equal(composition.source, 'composition_policy');
  assert.throws(() => chooseMode(simple, policy, 1, 2), /below required/);
});

test('Mode 1 edits a worktree, records worker evidence, freezes mode, and invokes no reviewer', async () => {
  const f = fixture(); const store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    const projectId = store.registerProject(f.repo);
    const backend = new MockModeBackend(defaultMode1Decision, { file: 'value.txt', content: 'new\n' });
    const controller = new Mode1Controller(store, backend);
    const run = await controller.run(projectId, 'Change value to new', 'mode1-key');
    assert.equal(run.state, 'SATISFIED');
    const task = run.tasks[0];
    assert.equal(task.selectedMode, 1); assert.equal(task.routingFrozen, true);
    assert.deepEqual(backend.roles, ['context', 'worker']);
    assert.equal(readFileSync(join(f.repo, 'value.txt'), 'utf8'), 'old\n');
    assert.equal(readFileSync(join(task.workspacePath!, 'value.txt'), 'utf8'), 'new\n');
    assert.ok(task.candidateCommit);
    assert.throws(() => store.overrideRouting(task.id, 2), /before execution/);
    assert.throws(() => store.saveRouting(task.id, defaultMode1Decision(task.id), chooseMode(defaultMode1Decision(task.id), { version: 'x', margin: 0.1 })), /before readiness/);
    assert.equal((store.db.prepare("SELECT COUNT(*) AS n FROM invocations WHERE role = 'reviewer'").get() as any).n, 0);
    assert.equal((store.db.prepare("SELECT status FROM acceptance_criteria WHERE task_id = ?").get(task.id) as any).status, 'worker_satisfied');
    const repeated = await controller.run(projectId, 'Change value to new', 'mode1-key');
    assert.equal(repeated.id, run.id); assert.deepEqual(backend.roles, ['context', 'worker']);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 1 marks an interrupted routing turn without accepting a candidate', async () => {
  const f=fixture(),store=new Store(loadConfig({dataDir:f.dataDir}));
  try{
    class InterruptedBackend extends MockModeBackend {
      async classify():Promise<never>{throw new UserInterruptionError();}
    }
    const run=await new Mode1Controller(store,new InterruptedBackend(defaultMode1Decision))
      .run(store.registerProject(f.repo),'Change value','interrupted-routing');
    assert.equal(run.state,'INTERRUPTED');
    assert.equal(run.tasks[0].reasonCode,'user_interrupted');
    assert.equal(run.tasks[0].candidateCommit,null);
  }finally{store.close();f.cleanup();}
});

test('Mode 1 preserves an isolated workspace after worker interruption', async () => {
  const f=fixture(),store=new Store(loadConfig({dataDir:f.dataDir}));
  try{
    class InterruptedBackend extends MockModeBackend {
      async implementMode1():Promise<never>{throw new UserInterruptionError();}
    }
    const run=await new Mode1Controller(store,new InterruptedBackend(defaultMode1Decision))
      .run(store.registerProject(f.repo),'Change value','interrupted-worker');
    assert.equal(run.state,'INTERRUPTED');
    assert.ok(run.tasks[0].workspacePath);
    assert.equal(run.tasks[0].candidateCommit,null);
    assert.equal((store.db.prepare("SELECT status FROM invocations WHERE role='worker'").get() as any).status,'interrupted');
  }finally{store.close();f.cleanup();}
});

test('Mode 1 pauses before an agent turn when shared quota reserve is reached', async () => {
  const f = fixture(); const store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    class QuotaBackend extends MockModeBackend {
      async readQuota() { return { observedAt: new Date().toISOString(), source: 'fixture',
        windows: [{ id: 'primary', usedPercent: 99, resetsAt: null, durationMins: null }] }; }
    }
    const backend = new QuotaBackend(defaultMode1Decision);
    const run = await new Mode1Controller(store, backend).run(store.registerProject(f.repo), 'Change value', 'quota-stop');
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(run.tasks[0].reasonCode, 'budget_exhausted');
    assert.deepEqual(backend.roles, []);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 1 resumes an answered quota pause before its worker turn across restart', async () => {
  const f = fixture(); let store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    class PausingBackend extends MockModeBackend {
      samples = 0;
      async readQuota() { this.samples++; return { observedAt: new Date().toISOString(), source: 'fixture',
        windows: [{ id: 'primary', usedPercent: this.samples === 1 ? 0 : 100,
          resetsAt: null, durationMins: null }] }; }
    }
    const project = store.registerProject(f.repo), backend = new PausingBackend(defaultMode1Decision);
    const paused = await new Mode1Controller(store, backend).run(project, 'Change value to new', 'resume-quota');
    assert.equal(paused.tasks[0].state, 'AWAITING_USER');
    assert.deepEqual(backend.roles, ['context']);
    const request = store.db.prepare('SELECT id FROM human_requests WHERE task_id=? ORDER BY rowid DESC LIMIT 1')
      .get(paused.tasks[0].id) as { id: string };
    store.answerUser(request.id, 'Quota has reset; continue.');
    store.close(); store = new Store(loadConfig({ dataDir: f.dataDir }));
    const resumedBackend = new PausingBackend(defaultMode1Decision, { file: 'value.txt', content: 'new\n' });
    const resumed = await new Mode1Controller(store, resumedBackend).resume(paused.id);
    assert.equal(resumed.tasks[0].state, 'SATISFIED');
    assert.equal(resumed.tasks[0].id, paused.tasks[0].id);
    assert.deepEqual(resumedBackend.roles, ['worker']);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 1 worker feedback is accepted only for a supplied, queried artifact', async () => {
  const f = fixture(); const store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    const project = store.registerProject(f.repo);
    const ref = new MemoryService(store).publish(project, { title: 'Value contract', kind: 'reference',
      content: 'The new value must be new.', summary: 'value change guidance',
      origin: { kind: 'user', source: 'fixture' } });
    const backend = new MockModeBackend(defaultMode1Decision, { file: 'value.txt', content: 'new\n',
      report: { artifactFeedback: [{ ref, rating: 2, reason: 'confirmed required value' }] } });
    const run = await new Mode1Controller(store, backend).run(project, 'Change value to new', 'feedback');
    assert.equal(run.tasks[0].state, 'SATISFIED');
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM artifact_feedback WHERE task_id=?')
      .get(run.tasks[0].id) as any).n, 1);
    assert.deepEqual(new MemoryService(store).pinned(run.tasks[0].id, 'worker'), [ref]);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 1 cannot accept a merely completed but incomplete worker report', async () => {
  const f = fixture(); const store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    const projectId = store.registerProject(f.repo);
    const backend = new MockModeBackend(defaultMode1Decision, { file: 'value.txt', content: 'new\n', report: { complete: false } });
    const run = await new Mode1Controller(store, backend).run(projectId, 'Change value', 'incomplete');
    assert.equal(run.state, 'FAILED');
    assert.equal(run.tasks[0].reasonCode, 'worker_blocked');
    assert.equal(run.tasks[0].candidateCommit, null);
  } finally { store.close(); f.cleanup(); }
});

test('escalated route does not run an unimplemented mode or a Mode 1 worker', async () => {
  const f = fixture(); const store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    const projectId = store.registerProject(f.repo);
    const backend = new MockModeBackend(id => ({ ...defaultMode1Decision(id), scores: { 1: 0.49, 2: 0.48, 3: 0.02, 4: 0.01 } }));
    const run = await new Mode1Controller(store, backend).run(projectId, 'Change value', 'escalated');
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(run.tasks[0].selectedMode, 2);
    assert.deepEqual(backend.roles, ['context']);
    assert.equal((store.db.prepare("SELECT COUNT(*) AS n FROM human_requests WHERE status='pending'").get() as any).n, 1);
  } finally { store.close(); f.cleanup(); }
});

test('explicit owner override is persisted before execution', async () => {
  const f = fixture(); const store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    const projectId = store.registerProject(f.repo);
    const backend = new MockModeBackend(id => ({ ...defaultMode1Decision(id), scores: { 1: 0.1, 2: 0.8, 3: 0.09, 4: 0.01 }, proposedMode: 2 }),
      { file: 'value.txt', content: 'new\n' });
    const run = await new Mode1Controller(store, backend).run(projectId, 'Change value', 'override', 1);
    assert.equal(run.state, 'SATISFIED');
    assert.equal(store.routing(run.tasks[0].id).selection.source, 'owner_override');
    assert.equal(store.routing(run.tasks[0].id).selection.selectedMode, 1);
  } finally { store.close(); f.cleanup(); }
});

test('active Mode 1 execution rejects a route change', async () => {
  const f = fixture(); const store = new Store(loadConfig({ dataDir: f.dataDir }));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const startedGate = new Promise<void>(resolve => { started = resolve; });
  const backend = {
    classify: async ({ taskId }: { taskId: string }) => defaultMode1Decision(taskId),
    implementMode1: async ({ workspacePath }: { workspacePath: string }) => {
      started(); await gate;
      writeFileSync(join(workspacePath, 'value.txt'), 'new\n');
      return { turnStatus: 'completed', complete: true, satisfactory: true, summary: 'done', checks: ['file read'], blocker: null };
    }
  };
  try {
    const projectId = store.registerProject(f.repo);
    const running = new Mode1Controller(store, backend).run(projectId, 'Change value', 'active');
    await startedGate;
    const taskId = (store.db.prepare('SELECT id FROM tasks').get() as any).id;
    assert.equal(store.task(taskId).state, 'RUNNING');
    assert.equal(store.routing(taskId).frozen, true);
    assert.throws(() => store.overrideRouting(taskId, 2), /before execution/);
    release();
    assert.equal((await running).state, 'SATISFIED');
  } finally { release(); store.close(); f.cleanup(); }
});

test('malformed context scores fail before worker invocation', async () => {
  const f = fixture(); const store = new Store(loadConfig({ dataDir: f.dataDir }));
  try {
    const projectId = store.registerProject(f.repo);
    const backend = new MockModeBackend(id => ({ ...defaultMode1Decision(id), scores: { 1: 0.9, 2: 0.9, 3: 0, 4: 0 } }));
    await assert.rejects(new Mode1Controller(store, backend).run(projectId, 'Change value', 'bad-scores'), /sum to 1/);
    assert.deepEqual(backend.roles, ['context']);
    const task = store.task((store.db.prepare('SELECT id FROM tasks').get() as any).id);
    assert.equal(task.state, 'FAILED');
    assert.equal(task.selectedMode, null);
  } finally { store.close(); f.cleanup(); }
});

test('backend telemetry keeps session IDs and coalesces streamed deltas', async () => {
  const f = fixture(); const store = new Store(loadConfig({ dataDir: f.dataDir }));
  const mock = new MockModeBackend(defaultMode1Decision, { file: 'value.txt', content: 'new\n' });
  let invocation = 0;
  const backend = {
    classify: (input: Parameters<typeof mock.classify>[0]) => mock.classify(input),
    implementMode1: (input: Parameters<typeof mock.implementMode1>[0]) => mock.implementMode1(input),
    drainTelemetry: () => ({ sessionId: `session-${++invocation}`, events: [
      { method: 'item/agentMessage/delta' }, { method: 'item/agentMessage/delta' }, { method: 'turn/completed' }
    ], tokenSamples: [{ threadId: `session-${invocation}`, turnId: `turn-${invocation}`, total: { totalTokens: 10 }, last: { totalTokens: 10 } }] })
  };
  try {
    const projectId = store.registerProject(f.repo);
    const run = await new Mode1Controller(store, backend).run(projectId, 'Change value', 'telemetry');
    assert.equal(run.state, 'SATISFIED');
    const sessions = store.db.prepare('SELECT session_id FROM invocations ORDER BY started_at, rowid').all() as any[];
    assert.deepEqual(sessions.map(s => s.session_id), ['session-1', 'session-2']);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM resource_samples').get() as any).n, 2);
    const counts = store.eventsAfter(projectId).filter(e => e.type === 'backend.event_counts');
    assert.equal(counts.length, 2);
    assert.equal(counts[0].payload['item/agentMessage/delta'], 2);
  } finally { store.close(); f.cleanup(); }
});
