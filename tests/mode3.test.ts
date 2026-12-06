import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/store.ts';
import { Mode3Controller } from '../src/mode3-controller.ts';
import { defaultMode3Decision, type AdversarialTest, type Mode3Backend,
  type Mode3Plan, type TestOutcome, type TestRunner } from '../src/mode3.ts';
import { UserInterruptionError } from '../src/spike.ts';

function fixture(overrides: Record<string, unknown> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'harness-m5-'));
  const repo = join(root, 'repo'), dataDir = join(root, 'data'); mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q'); git('config', 'user.email', 'fixture@example.invalid'); git('config', 'user.name', 'Fixture');
  writeFileSync(join(repo, 'value.txt'), 'old\n'); git('add', 'value.txt'); git('commit', '-qm', 'initial');
  const base = loadConfig({ dataDir });
  return { repo, dataDir, config: loadConfig({ ...base, mode3Energy: { ...base.mode3Energy,
    initial: 1, exhaustedBelow: 1, highWarningAt: 3 }, ...overrides }),
    cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
const tests: AdversarialTest[] = [
  { id: 'unit-value', kind: 'unit', objectiveId: 'value', noveltyCategory: 'novel', targetScope: 'value', source: 'test("unit",()=>{})', regressionDefectId: null },
  { id: 'system-value', kind: 'system', objectiveId: 'system', noveltyCategory: 'novel', targetScope: 'value', source: 'test("system",()=>{})', regressionDefectId: null }
];
class MockBackend implements Mode3Backend {
  roles: string[] = []; blindSawOld = false; workerRounds = 0; authored = 0;
  readonly firstWrong: boolean; readonly extraTests: AdversarialTest[][];
  constructor(firstWrong = false, extraTests: AdversarialTest[][] = []) {
    this.firstWrong = firstWrong; this.extraTests = extraTests;
  }
  async classify({ taskId }: { taskId: string }) { this.roles.push('context'); return defaultMode3Decision(taskId); }
  async implementMode1() { throw new Error('wrong mode'); }
  async questions() { this.roles.push('questions'); return [{ id: 'q1', question: 'What is the baseline value?' }]; }
  async explore({ question, baselinePath }: { question: { id: string }; baselinePath: string }) {
    this.roles.push('explorer');
    return { id: question.id, answer: readFileSync(join(baselinePath, 'value.txt'), 'utf8'),
      provenance: ['value.txt@baseline'], uncertainty: [] };
  }
  async plan(): Promise<Mode3Plan> { this.roles.push('plan'); return { checkpoints: [{ ordinal: 1, deliverable: 'correct value', dependencies: [], verificationScope: ['value'] }] }; }
  async implementCheckpoint({ workspacePath }: { workspacePath: string }) {
    this.roles.push('worker'); this.workerRounds++;
    writeFileSync(join(workspacePath, 'value.txt'), this.firstWrong && this.workerRounds === 1 ? 'wrong\n' : 'correct\n');
    return { turnStatus: 'completed' as const, complete: true, satisfactory: true, summary: 'implemented', checks: ['read value'], blocker: null };
  }
  async reviewCheckpoint({ snapshotPath, candidateCommit, previousFindings }: {
    snapshotPath: string; candidateCommit: string; previousFindings: Array<{ id: string }> }) {
    this.roles.push('reviewer');
    const correct = readFileSync(join(snapshotPath, 'value.txt'), 'utf8') === 'correct\n';
    return { turnStatus: 'completed' as const, candidateCommit, approved: correct,
      findings: correct ? [] : [{ id: 'bug', description: 'wrong value', evidence: 'unit-value failed', severity: 'medium' as const, testId: 'unit-value' }],
      resolvedFindingIds: correct && previousFindings.some(f => f.id === 'bug') ? ['bug'] : [],
      checks: [{ id: 'value', outcome: correct ? 'pass' as const : 'fail' as const }], summary: correct ? 'correct' : 'wrong' };
  }
  async authorTests({ baselinePath, priorOutcomes }: { baselinePath: string; priorOutcomes: TestOutcome[] }) {
    this.roles.push('adversary'); this.authored++;
    this.blindSawOld = readFileSync(join(baselinePath, 'value.txt'), 'utf8') === 'old\n';
    assert.ok(priorOutcomes.every(o => !o.summary.includes('/workspaces/')));
    return this.authored === 1 ? tests : this.extraTests[this.authored - 2] ?? [tests[0]];
  }
}
const runner: TestRunner = { async run(snapshotPath, test) {
  const correct = readFileSync(join(snapshotPath, 'value.txt'), 'utf8') === 'correct\n';
  return { testId: test.id, kind: test.kind, outcome: correct ? 'pass' : 'fail', summary: correct ? 'black-box pass' : 'black-box fail' };
} };

test('Mode 3 marks an interrupted routing turn without accepting a candidate', async () => {
  const f=fixture(),store=new Store(f.config);
  try{
    class InterruptedBackend extends MockBackend {
      async classify():Promise<never>{throw new UserInterruptionError();}
    }
    const run=await new Mode3Controller(store,new InterruptedBackend(),runner,()=>{})
      .run(store.registerProject(f.repo),'Set value','interrupted-routing');
    assert.equal(run.state,'INTERRUPTED');
    assert.equal(run.tasks[0].reasonCode,'user_interrupted');
    assert.equal(run.tasks[0].candidateCommit,null);
  }finally{store.close();f.cleanup();}
});

test('Mode 3 interrupts an active role without accepting a candidate', async () => {
  const f=fixture(),store=new Store(f.config);
  try{
    class InterruptedBackend extends MockBackend {
      async questions():Promise<never>{throw new UserInterruptionError();}
    }
    const run=await new Mode3Controller(store,new InterruptedBackend(),runner,()=>{})
      .run(store.registerProject(f.repo),'Set value','interrupted-role');
    assert.equal(run.state,'INTERRUPTED');
    assert.ok(run.tasks[0].workspacePath);
    assert.equal(run.tasks[0].candidateCommit,null);
    assert.equal((store.db.prepare("SELECT status FROM invocations WHERE role='worker'").get() as any).status,'interrupted');
  }finally{store.close();f.cleanup();}
});

test('Mode 3 explores, plans, repairs a confirmed defect and accepts only final reviewed candidate', async () => {
  const f = fixture(); const store = new Store(f.config);
  try {
    const project = store.registerProject(f.repo), backend = new MockBackend(true);
    const run = await new Mode3Controller(store, backend, runner, () => {}).run(project, 'Set correct value', 'repair');
    assert.equal(run.state, 'SATISFIED');
    assert.equal(backend.blindSawOld, true);
    assert.equal(backend.workerRounds, 2);
    assert.ok(backend.roles.indexOf('adversary') < backend.roles.indexOf('worker'));
    assert.equal(readFileSync(join(f.repo, 'value.txt'), 'utf8'), 'old\n');
    assert.equal(readFileSync(join(run.tasks[0].workspacePath!, 'value.txt'), 'utf8'), 'correct\n');
    assert.equal((store.db.prepare("SELECT COUNT(*) AS n FROM mode3_defects WHERE status='open'").get() as any).n, 0);
    assert.equal((store.db.prepare('SELECT COALESCE(SUM(delta),0) AS n FROM energy_events').get() as any).n, 0);
    const events = store.eventsAfter(project);
    assert.ok(events.some(e => e.type === 'energy.high_warning'));
    assert.equal((store.db.prepare("SELECT COUNT(*) AS n FROM context_results WHERE task_id=? AND status='available'")
      .get(run.tasks[0].id) as any).n, 1);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM mode3_checkpoints WHERE approved=1').get() as any).n, 1);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 3 pauses when blind search has no new evidence, without claiming success', async () => {
  const f = fixture({ mode3Energy: { ...fixtureEnergy(), initial: 5 } }); const store = new Store(f.config);
  try {
    const project = store.registerProject(f.repo), backend = new MockBackend();
    const run = await new Mode3Controller(store, backend, runner, () => {}).run(project, 'Set correct value', 'stalled');
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(run.tasks[0].reasonCode, 'verification_stalled');
    assert.equal(backend.authored, 2);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 3 completes on explicit test exhaustion with one valid passing test and review', async () => {
  const f = fixture({ mode3Energy: { ...fixtureEnergy(), initial: 5 } }); const store = new Store(f.config);
  class ExhaustedBackend extends MockBackend {
    override async authorTests(input: Parameters<MockBackend['authorTests']>[0]) {
      this.roles.push('adversary'); this.authored++;
      this.blindSawOld = readFileSync(join(input.baselinePath, 'value.txt'), 'utf8') === 'old\n';
      return this.authored === 1 ? [tests[1]] : [];
    }
  }
  try {
    const project = store.registerProject(f.repo), backend = new ExhaustedBackend();
    const run = await new Mode3Controller(store, backend, runner, () => {})
      .run(project, 'Set correct value', 'exhausted-evidence');
    assert.equal(run.state, 'SATISFIED');
    assert.equal(backend.authored, 2);
    assert.equal((store.db.prepare('SELECT COALESCE(SUM(delta),0) AS n FROM energy_events').get() as any).n, 4);
    assert.ok(store.eventsAfter(project).some(event => event.type === 'task.transition' &&
      (event.payload as any).reasonCode === 'mode3_completed'));
  } finally { store.close(); f.cleanup(); }
});

test('Mode 3 rejects a sealed-baseline path in authored source and requests a portable test', async () => {
  const f = fixture({ mode3Energy: { ...fixtureEnergy(), initial: 5 } }); const store = new Store(f.config);
  class PathBackend extends MockBackend {
    override async authorTests(input: Parameters<MockBackend['authorTests']>[0] & { continuationGuidance?: string | null }) {
      this.roles.push('adversary'); this.authored++;
      if (this.authored === 1) return [{ ...tests[1], id: 'bad-path',
        source: `import { readFileSync } from 'node:fs'; readFileSync(${JSON.stringify(input.baselinePath)});` }];
      if (this.authored === 2) {
        assert.match(input.continuationGuidance ?? '', /private absolute path/);
        return [tests[1]];
      }
      return [];
    }
  }
  try {
    const project = store.registerProject(f.repo), backend = new PathBackend();
    const run = await new Mode3Controller(store, backend, runner, () => {})
      .run(project, 'Set correct value', 'reject-baseline-path');
    assert.equal(run.state, 'SATISFIED');
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM mode3_tests').get() as any).n, 1);
    assert.ok(store.eventsAfter(project).some(event => event.type === 'adversarial.test_rejected'));
  } finally { store.close(); f.cleanup(); }
});

test('Mode 3 pauses before context when quota reserve is reached', async () => {
  const f = fixture(); const store = new Store(f.config);
  try {
    class QuotaBackend extends MockBackend {
      async readQuota() { return { observedAt: new Date().toISOString(), source: 'fixture',
        windows: [{ id: 'primary', usedPercent: 100, resetsAt: null, durationMins: null }] }; }
    }
    const backend = new QuotaBackend();
    const run = await new Mode3Controller(store, backend, runner, () => {})
      .run(store.registerProject(f.repo), 'Set value', 'quota-stop');
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(run.tasks[0].reasonCode, 'budget_exhausted');
    assert.deepEqual(backend.roles, []);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 3 resumes answered blind search on the same task with preserved energy and a fresh isolation canary', async () => {
  const f = fixture({ mode3Energy: { ...fixtureEnergy(), initial: 5 } });
  let store = new Store(f.config), canaryChecks = 0;
  try {
    const project = store.registerProject(f.repo);
    const paused = await new Mode3Controller(store, new MockBackend(), runner, () => { canaryChecks++; })
      .run(project, 'Set correct value', 'resume-search');
    const taskId = paused.tasks[0].id;
    assert.equal(paused.tasks[0].state, 'AWAITING_USER');
    const beforeEnergy = (store.db.prepare('SELECT SUM(delta) AS n FROM energy_events WHERE task_id=?').get(taskId) as any).n;
    assert.equal(beforeEnergy, 3);
    const request = store.db.prepare('SELECT id FROM human_requests WHERE task_id=? ORDER BY rowid DESC LIMIT 1')
      .get(taskId) as { id: string };
    store.answerUser(request.id, 'Continue with fresh baseline-only cases.');
    store.close(); store = new Store(f.config);
    const extra = (id: string): AdversarialTest => ({ ...tests[0], id, objectiveId: id,
      source: `test(${JSON.stringify(id)},()=>{})` });
    class ResumedBackend extends MockBackend {
      override async authorTests({ baselinePath, priorOutcomes }: { baselinePath: string; priorOutcomes: TestOutcome[] }) {
        this.roles.push('adversary'); this.authored++;
        this.blindSawOld = readFileSync(join(baselinePath, 'value.txt'), 'utf8') === 'old\n';
        if (this.authored === 1) assert.ok(priorOutcomes.length >= 2, `restored ${priorOutcomes.length} prior outcomes`);
        return this.authored === 1 ? [extra('new-a'), extra('new-b')] : [extra('new-c')];
      }
    }
    const backend = new ResumedBackend();
    const resumed = await new Mode3Controller(store, backend, runner, () => { canaryChecks++; }).resume(paused.id);
    assert.equal(resumed.tasks[0].state, 'SATISFIED', JSON.stringify({ reason: resumed.tasks[0].reasonCode,
      energy: (store.db.prepare('SELECT SUM(delta) AS n FROM energy_events WHERE task_id=?').get(taskId) as any).n,
      authored: backend.authored }));
    assert.equal(resumed.tasks[0].id, taskId);
    assert.equal(canaryChecks, 2);
    assert.equal(backend.blindSawOld, true);
    assert.equal((store.db.prepare('SELECT SUM(delta) AS n FROM energy_events WHERE task_id=?').get(taskId) as any).n, 0);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM mode3_tests WHERE task_id=?').get(taskId) as any).n, 5);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 3 search resume requires the latest answer and passing isolation', async () => {
  const f = fixture({ mode3Energy: { ...fixtureEnergy(), initial: 5 } }); const store = new Store(f.config);
  try {
    const project = store.registerProject(f.repo);
    const paused = await new Mode3Controller(store, new MockBackend(), runner, () => {})
      .run(project, 'Set correct value', 'resume-gates');
    const request = store.db.prepare('SELECT id FROM human_requests WHERE task_id=? ORDER BY rowid DESC LIMIT 1')
      .get(paused.tasks[0].id) as { id: string };
    await assert.rejects(new Mode3Controller(store, new MockBackend(), runner, () => {}).resume(paused.id), /answer/);
    store.answerUser(request.id, 'Continue');
    await assert.rejects(new Mode3Controller(store, new MockBackend(), runner, () => {
      throw new Error('canary denied');
    }).resume(paused.id), /canary denied/);
    assert.equal(store.run(paused.id).tasks[0].state, 'AWAITING_USER');
  } finally { store.close(); f.cleanup(); }
});

test('Mode 3 resumes a rejected checkpoint with a new worker candidate and independent review', async () => {
  const f = fixture({ noProgressThreshold: 1 }); let store = new Store(f.config);
  try {
    class StalledBackend extends MockBackend {
      override async implementCheckpoint({ workspacePath }: { workspacePath: string }) {
        this.roles.push('worker'); this.workerRounds++;
        writeFileSync(join(workspacePath, 'value.txt'), 'wrong\n');
        return { turnStatus: 'completed' as const, complete: true, satisfactory: true,
          summary: 'still wrong', checks: ['read value'], blocker: null };
      }
    }
    const project = store.registerProject(f.repo);
    const paused = await new Mode3Controller(store, new StalledBackend(), runner, () => {})
      .run(project, 'Set correct value', 'resume-checkpoint');
    assert.equal(paused.tasks[0].state, 'AWAITING_USER');
    assert.equal(paused.tasks[0].reasonCode, 'verification_stalled');
    const request = store.db.prepare('SELECT id FROM human_requests WHERE task_id=? ORDER BY rowid DESC LIMIT 1')
      .get(paused.tasks[0].id) as { id: string };
    store.answerUser(request.id, 'Repair the failing value check.');
    store.close(); store = new Store(f.config);
    const backend = new MockBackend();
    const resumed = await new Mode3Controller(store, backend, runner, () => {}).resume(paused.id);
    assert.equal(resumed.tasks[0].state, 'SATISFIED');
    assert.equal(resumed.tasks[0].id, paused.tasks[0].id);
    assert.equal(backend.workerRounds, 1);
    assert.equal((store.db.prepare("SELECT COUNT(*) AS n FROM mode3_checkpoints WHERE approved=1").get() as any).n, 1);
    assert.equal((store.db.prepare('SELECT COALESCE(SUM(delta),0) AS n FROM energy_events').get() as any).n, 0);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 3 recycles blind and reviewer roles with separated handoff snapshots', async () => {
  const f = fixture({ mode3Energy: { ...fixtureEnergy(), initial: 5 },
    threadRecycleInputTokens: 1000, threadRecycleMinCheckpoints: 1 });
  const store = new Store(f.config);
  try {
    class RecyclingBackend extends MockBackend {
      sessions = { adversary: 'old-blind', reviewer: 'old-reviewer' };
      recycled: string[] = [];
      sessionForRole(role: string) { return role === 'adversary' || role === 'reviewer' ? this.sessions[role] : null; }
      drainTelemetry() { return { sessionId: null, events: [], tokenSamples:
        Object.values(this.sessions).map(threadId => ({ threadId, turnId: 'turn',
          total: { totalTokens: 2000 }, last: { inputTokens: 2000 } })) }; }
      canRecycleMode3Role() { return true; }
      async recycleMode3Role(role: 'adversary' | 'reviewer', path: string, handoff: string) {
        if (role === 'adversary') {
          assert.ok(path.endsWith('/baseline'));
          assert.ok(!handoff.includes('candidateCommit'));
          assert.ok(!handoff.includes('workspacePath'));
        } else {
          assert.ok(path.includes('mode3-review-snapshots'));
          assert.ok(handoff.includes('candidateCommit'));
        }
        this.recycled.push(role);
        this.sessions[role] = `new-${role}-${this.recycled.length}`;
        return this.sessions[role];
      }
    }
    const extra: AdversarialTest = { ...tests[0], id: 'fresh', objectiveId: 'fresh', source: 'test("fresh",()=>{})' };
    const backend = new RecyclingBackend(false, [[extra]]);
    const run = await new Mode3Controller(store, backend, runner, () => {})
      .run(store.registerProject(f.repo), 'Set correct value', 'role-handoff');
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.ok(backend.recycled.includes('adversary'));
    assert.ok(backend.recycled.includes('reviewer'));
    assert.equal((store.db.prepare("SELECT COUNT(*) AS n FROM thread_handoffs WHERE status='active'").get() as any).n,
      backend.recycled.length);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 3 round budget stops search even when review passed', async () => {
  const f = fixture({ mode3MaxRounds: 1, mode3Energy: { ...fixtureEnergy(), initial: 5 } }); const store = new Store(f.config);
  try {
    const project = store.registerProject(f.repo), backend = new MockBackend();
    const run = await new Mode3Controller(store, backend, runner, () => {}).run(project, 'Set correct value', 'budget');
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(run.tasks[0].reasonCode, 'budget_exhausted');
  } finally { store.close(); f.cleanup(); }
});

test('Mode 3 cannot start blind authoring when read isolation canary fails', async () => {
  const f = fixture(); const store = new Store(f.config);
  try {
    const project = store.registerProject(f.repo), backend = new MockBackend();
    const run = await new Mode3Controller(store, backend, runner, () => { throw new Error('canary access allowed'); })
      .run(project, 'Set correct value', 'isolation');
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(run.tasks[0].reasonCode, 'isolation_unavailable');
    assert.deepEqual(backend.roles, ['context']);
  } finally { store.close(); f.cleanup(); }
});

test('verification-only checkpoint reuses the candidate and deferred tests are not invalidated', async () => {
  const f = fixture(); const store = new Store(f.config);
  class VerificationBackend extends MockBackend {
    async plan() { this.roles.push('plan'); return { checkpoints: [
      { ordinal: 1, deliverable: 'change value', dependencies: [], verificationScope: ['other'] },
      { ordinal: 2, deliverable: 'verify bytes and diff', dependencies: [1], verificationScope: ['value'] }
    ] }; }
    async reviewCheckpoint(input: Parameters<MockBackend['reviewCheckpoint']>[0] & { outcomes?: TestOutcome[] }) {
      const result = await super.reviewCheckpoint(input);
      return { ...result, invalidTests: input.outcomes?.filter(o => o.outcome === 'deferred')
        .map(o => ({ testId: o.testId, reason: 'not run yet' })) ?? [] };
    }
  }
  try {
    const project = store.registerProject(f.repo), backend = new VerificationBackend();
    const run = await new Mode3Controller(store, backend, runner, () => {}).run(project, 'Set correct value', 'verify-only');
    assert.equal(run.state, 'SATISFIED');
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM mode3_checkpoints WHERE approved=1').get() as any).n, 2);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM mode3_invalid_tests').get() as any).n, 0);
    assert.equal((store.db.prepare("SELECT COUNT(*) AS n FROM checkpoints WHERE phase='mode3_candidate_unchanged'").get() as any).n, 1);
  } finally { store.close(); f.cleanup(); }
});

test('later code changes trigger independent recheck of earlier checkpoint on final commit', async () => {
  const f = fixture(); const store = new Store(f.config);
  class TwoCommitBackend extends MockBackend {
    async plan(): Promise<Mode3Plan> { this.roles.push('plan'); return { checkpoints: [
      { ordinal: 1, deliverable: 'change value', dependencies: [], verificationScope: ['value'] },
      { ordinal: 2, deliverable: 'add a note', dependencies: [1], verificationScope: ['note'] }
    ] }; }
    async implementCheckpoint({ workspacePath }: { workspacePath: string }) {
      this.roles.push('worker'); this.workerRounds++;
      if (this.workerRounds === 1) writeFileSync(join(workspacePath, 'value.txt'), 'correct\n');
      else writeFileSync(join(workspacePath, 'note.txt'), 'reviewed\n');
      return { turnStatus: 'completed' as const, complete: true, satisfactory: true,
        summary: 'worked', checks: ['read file'], blocker: null };
    }
  }
  try {
    const project = store.registerProject(f.repo), backend = new TwoCommitBackend();
    const run = await new Mode3Controller(store, backend, runner, () => {}).run(project, 'Set correct value and add note', 'recheck');
    assert.equal(run.state, 'SATISFIED');
    const current = run.tasks[0].candidateCommit!;
    const rows = store.db.prepare('SELECT ordinal,candidate_commit,approved FROM mode3_checkpoints ORDER BY ordinal,candidate_commit').all() as any[];
    assert.ok(rows.some(r => r.ordinal === 1 && r.candidate_commit !== current));
    assert.ok(rows.some(r => r.ordinal === 1 && r.candidate_commit === current && r.approved === 1));
    assert.ok(rows.some(r => r.ordinal === 2 && r.candidate_commit === current && r.approved === 1));
  } finally { store.close(); f.cleanup(); }
});

test('identical Git tree and outcomes reuse an earlier checkpoint review without new energy credit', async () => {
  const f = fixture(); const store = new Store(f.config);
  class IdenticalTreeBackend extends MockBackend {
    override async plan(): Promise<Mode3Plan> { this.roles.push('plan'); return { checkpoints: [
      { ordinal: 1, deliverable: 'change value', dependencies: [], verificationScope: ['value'] },
      { ordinal: 2, deliverable: 'confirm unchanged tree', dependencies: [1], verificationScope: ['value'] }
    ] }; }
    override async implementCheckpoint({ workspacePath }: { workspacePath: string }) {
      this.roles.push('worker'); this.workerRounds++;
      if (this.workerRounds === 1) writeFileSync(join(workspacePath, 'value.txt'), 'correct\n');
      else execFileSync('git', ['-C', workspacePath, 'commit', '--allow-empty', '-qm', 'verification marker']);
      return { turnStatus: 'completed' as const, complete: true, satisfactory: true,
        summary: 'checked', checks: ['read value'], blocker: null };
    }
  }
  try {
    const project = store.registerProject(f.repo), backend = new IdenticalTreeBackend();
    const run = await new Mode3Controller(store, backend, runner, () => {})
      .run(project, 'Set correct value', 'same-tree');
    assert.equal(run.tasks[0].state, 'SATISFIED');
    assert.equal(backend.roles.filter(role => role === 'reviewer').length, 2);
    assert.equal(store.eventsAfter(project).filter(event => event.type === 'mode3.review_reused').length, 1);
    assert.equal((store.db.prepare('SELECT COALESCE(SUM(delta),0) AS n FROM energy_events').get() as any).n, 0);
  } finally { store.close(); f.cleanup(); }
});

test('invalid test expectation is independently excluded and a new system test supplies coverage', async () => {
  const f = fixture(); const store = new Store(f.config);
  const badSystem: AdversarialTest = { ...tests[1], id: 'bad-system', objectiveId: 'bad-system' };
  const replacement: AdversarialTest = { ...tests[1], id: 'replacement-system', objectiveId: 'replacement-system' };
  class InvalidTestBackend extends MockBackend {
    async authorTests(input: Parameters<MockBackend['authorTests']>[0]) {
      this.roles.push('adversary'); this.authored++;
      this.blindSawOld = readFileSync(join(input.baselinePath, 'value.txt'), 'utf8') === 'old\n';
      return this.authored === 1 ? [tests[0], badSystem] : this.authored === 2 ? [replacement] : [];
    }
    async reviewCheckpoint(input: Parameters<MockBackend['reviewCheckpoint']>[0] & { outcomes?: TestOutcome[] }) {
      const result = await super.reviewCheckpoint(input);
      return { ...result, invalidTests: input.outcomes?.some(o => o.testId === 'bad-system' && o.outcome === 'fail')
        ? [{ testId: 'bad-system', reason: 'test expectation contradicts baseline' }] : [] };
    }
  }
  const invalidRunner: TestRunner = { async run(path, adversarialTest) {
    const correct = readFileSync(join(path, 'value.txt'), 'utf8') === 'correct\n';
    return { testId: adversarialTest.id, kind: adversarialTest.kind,
      outcome: adversarialTest.id === 'bad-system' ? 'fail' : correct ? 'pass' : 'fail', summary: 'sanitized black-box result' };
  } };
  try {
    const project = store.registerProject(f.repo), backend = new InvalidTestBackend();
    const run = await new Mode3Controller(store, backend, invalidRunner, () => {}).run(project, 'Set correct value', 'invalid-test');
    assert.equal(run.state, 'SATISFIED');
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM mode3_invalid_tests').get() as any).n, 1);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM mode3_defects').get() as any).n, 0);
    assert.equal(backend.authored, 2);
  } finally { store.close(); f.cleanup(); }
});

test('redundant passing tests do not drain energy and repeated rounds pause', async () => {
  const f = fixture({ mode3Energy: { ...fixtureEnergy(), initial: 5 } }); const store = new Store(f.config);
  const redundant = (id: string): AdversarialTest => ({ ...tests[0], id, objectiveId: id, noveltyCategory: 'redundant' });
  try {
    const project = store.registerProject(f.repo), backend = new MockBackend(false, [[redundant('r1')], [redundant('r2')]]);
    const run = await new Mode3Controller(store, backend, runner, () => {}).run(project, 'Set correct value', 'redundant');
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(run.tasks[0].reasonCode, 'verification_stalled');
    assert.equal(store.counter(run.tasks[0].id, 'adversarial').noProgressCount, 2);
    assert.equal((store.db.prepare('SELECT COALESCE(SUM(delta),0) AS n FROM energy_events').get() as any).n, 3);
  } finally { store.close(); f.cleanup(); }
});

test('new adversarial defect raises energy, verified repair lowers it, and search continues', async () => {
  const f = fixture({ mode3Energy: { ...fixtureEnergy(), initial: 3 } }); const store = new Store(f.config);
  const latent: AdversarialTest = { ...tests[0], id: 'latent', objectiveId: 'latent' };
  const finalTest: AdversarialTest = { ...tests[1], id: 'final-system', objectiveId: 'final-system' };
  class DefectBackend extends MockBackend {
    async implementCheckpoint({ workspacePath }: { workspacePath: string }) {
      this.roles.push('worker'); this.workerRounds++;
      writeFileSync(join(workspacePath, 'value.txt'), this.workerRounds === 1 ? 'correct\n' : 'fixed\n');
      return { turnStatus: 'completed' as const, complete: true, satisfactory: true,
        summary: 'worked', checks: ['read file'], blocker: null };
    }
    async authorTests(input: Parameters<MockBackend['authorTests']>[0]) {
      this.roles.push('adversary'); this.authored++;
      this.blindSawOld = readFileSync(join(input.baselinePath, 'value.txt'), 'utf8') === 'old\n';
      return this.authored === 1 ? tests : this.authored === 2 ? [latent] : this.authored === 3 ? [finalTest] : [];
    }
    async reviewCheckpoint(input: Parameters<MockBackend['reviewCheckpoint']>[0] & { outcomes?: TestOutcome[] }) {
      this.roles.push('reviewer');
      const failed = input.outcomes?.some(o => o.testId === 'latent' && o.outcome === 'fail') ?? false;
      return { turnStatus: 'completed' as const, candidateCommit: input.candidateCommit, approved: !failed,
        findings: failed ? [{ id: 'latent-bug', description: 'latent defect', evidence: 'latent test failed',
          severity: 'medium' as const, testId: 'latent' }] : [],
        resolvedFindingIds: !failed && input.previousFindings.some(f => f.id === 'latent-bug') ? ['latent-bug'] : [],
        checks: [{ id: 'behavior', outcome: failed ? 'fail' as const : 'pass' as const }], summary: failed ? 'defect' : 'approved' };
    }
  }
  const defectRunner: TestRunner = { async run(path, adversarialTest) {
    const value = readFileSync(join(path, 'value.txt'), 'utf8');
    const pass = adversarialTest.id === 'latent' || adversarialTest.id === 'final-system'
      ? value === 'fixed\n' : value === 'correct\n' || value === 'fixed\n';
    return { testId: adversarialTest.id, kind: adversarialTest.kind,
      outcome: pass ? 'pass' : 'fail', summary: pass ? 'black-box pass' : 'black-box fail' };
  } };
  try {
    const project = store.registerProject(f.repo), backend = new DefectBackend();
    const run = await new Mode3Controller(store, backend, defectRunner, () => {}).run(project, 'Fix value and latent behavior', 'extra-defect');
    assert.equal(run.state, 'SATISFIED');
    assert.equal(backend.workerRounds, 2);
    assert.equal(backend.authored, 3);
    assert.equal((store.db.prepare('SELECT COALESCE(SUM(delta),0) AS n FROM energy_events').get() as any).n, 0);
    const reasons = (store.db.prepare('SELECT evidence_json FROM energy_events ORDER BY rowid').all() as any[])
      .map(row => JSON.parse(row.evidence_json).reason);
    assert.ok(reasons.includes('defect_confirmed'));
    assert.ok(reasons.includes('defect_resolved'));
    assert.equal((store.db.prepare("SELECT COUNT(*) AS n FROM mode3_defects WHERE status='open'").get() as any).n, 0);
    assert.equal(store.counter(run.tasks[0].id, 'adversarial').noProgressCount, 0);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 3 caps total authored tests and pauses before excess execution', async () => {
  const f = fixture({ mode3MaxTests: 2, mode3MaxTestRuns: 2,
    mode3Energy: { ...fixtureEnergy(), initial: 5 } }); const store = new Store(f.config);
  const extra: AdversarialTest = { ...tests[0], id: 'extra', objectiveId: 'extra' };
  try {
    const project = store.registerProject(f.repo), backend = new MockBackend(false, [[extra]]);
    const run = await new Mode3Controller(store, backend, runner, () => {}).run(project, 'Set correct value', 'test-cap');
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(run.tasks[0].reasonCode, 'budget_exhausted');
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM mode3_tests').get() as any).n, 2);
  } finally { store.close(); f.cleanup(); }
});

test('one explicit stagnation continuation can yield new evidence and remains capped', async () => {
  const f = fixture({ mode3Energy: { ...fixtureEnergy(), initial: 3 }, maxStagnationContinuations: 1 });
  const store = new Store(f.config);
  const extra: AdversarialTest = { ...tests[1], id: 'guided-system', objectiveId: 'guided-system' };
  class GuidedBackend extends MockBackend {
    async authorTests(input: Parameters<MockBackend['authorTests']>[0] & { continuationGuidance?: string | null }) {
      this.roles.push('adversary'); this.authored++;
      if (this.authored === 1) return tests;
      if (this.authored === 2) return [];
      assert.match(input.continuationGuidance ?? '', /different behavior/);
      return [extra];
    }
  }
  try {
    const project = store.registerProject(f.repo), backend = new GuidedBackend();
    let calls = 0;
    const run = await new Mode3Controller(store, backend, runner, () => {}).run(project, 'Set correct value', 'guided', undefined,
      async () => { calls++; return { action: 'continue', guidance: 'Check a different behavior.' }; });
    assert.equal(run.state, 'SATISFIED'); assert.equal(calls, 1);
    assert.equal(store.counter(run.tasks[0].id, 'adversarial').continuationCount, 1);
    assert.equal(backend.authored, 3);
  } finally { store.close(); f.cleanup(); }
});

test('stagnation continuation cap pauses after another empty search', async () => {
  const f = fixture({ mode3Energy: { ...fixtureEnergy(), initial: 3 }, maxStagnationContinuations: 1 });
  const store = new Store(f.config);
  try {
    const project = store.registerProject(f.repo), backend = new MockBackend();
    let calls = 0;
    const run = await new Mode3Controller(store, backend, runner, () => {}).run(project, 'Set correct value', 'guided-cap', undefined,
      async () => { calls++; return { action: 'continue', guidance: 'Try another objective.' }; });
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(run.tasks[0].reasonCode, 'verification_stalled');
    assert.equal(calls, 1);
    assert.equal(store.counter(run.tasks[0].id, 'adversarial').continuationCount, 1);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 3 invocation session IDs use their role even when telemetry streams interleave', async () => {
  const f = fixture(); const store = new Store(f.config);
  class TelemetryBackend extends MockBackend {
    drainTelemetry() { return { sessionId: 'last-shared-thread', events: [], tokenSamples: [] }; }
    sessionForRole(role: string) { return `session-${role}`; }
  }
  try {
    const project = store.registerProject(f.repo), backend = new TelemetryBackend();
    const run = await new Mode3Controller(store, backend, runner, () => {}).run(project, 'Set correct value', 'sessions');
    assert.equal(run.state, 'SATISFIED');
    const rows = store.db.prepare('SELECT role,session_id FROM invocations WHERE task_id=?').all(run.tasks[0].id) as any[];
    assert.ok(rows.length >= 5);
    assert.ok(rows.every(row => row.session_id === `session-${row.role}`));
  } finally { store.close(); f.cleanup(); }
});

function fixtureEnergy() {
  return { version: 'pilot-v1', initial: 1, exhaustedBelow: 1, highWarningAt: 25,
    severityRewards: { low: 1, medium: 3, high: 5 }, novelPassDeduction: 1, maxNovelPassesPerRound: 4 };
}
