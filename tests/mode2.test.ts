import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/store.ts';
import { Mode2Controller } from '../src/mode2-controller.ts';
import { MockMode2Backend, validateReviewReport, type ReviewInput, type ReviewReport } from '../src/mode2.ts';
import { UserInterruptionError } from '../src/spike.ts';

function fixture(options: Record<string, unknown> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'harness-m4-'));
  const repo = join(root, 'repo'), dataDir = join(root, 'data');
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q'); git('config', 'user.email', 'fixture@example.invalid'); git('config', 'user.name', 'Fixture');
  writeFileSync(join(repo, 'value.txt'), 'old\n'); git('add', 'value.txt'); git('commit', '-qm', 'initial');
  return { repo, dataDir, config: loadConfig({ dataDir, ...options }), git,
    cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
const finding = { id: 'value', description: 'value is incorrect', evidence: 'value.txt contains wrong value' };
function review(input: ReviewInput, approved: boolean, findings = approved ? [] : [finding], resolvedFindingIds: string[] = []): ReviewReport {
  return { turnStatus: 'completed', candidateCommit: input.candidateCommit, approved, findings, resolvedFindingIds,
    checks: [{ id: 'value', outcome: approved ? 'pass' : 'fail' }], summary: approved ? 'correct' : 'incorrect' };
}

test('Mode 2 marks an interrupted routing turn without accepting a candidate', async () => {
  const f=fixture(),store=new Store(f.config);
  try{
    class InterruptedBackend extends MockMode2Backend {
      async classify():Promise<never>{throw new UserInterruptionError();}
    }
    const run=await new Mode2Controller(store,new InterruptedBackend([],[]))
      .run(store.registerProject(f.repo),'Set value','interrupted-routing');
    assert.equal(run.state,'INTERRUPTED');
    assert.equal(run.tasks[0].reasonCode,'user_interrupted');
    assert.equal(run.tasks[0].candidateCommit,null);
  }finally{store.close();f.cleanup();}
});

test('Mode 2 preserves an isolated workspace after worker interruption', async () => {
  const f=fixture(),store=new Store(f.config);
  try{
    class InterruptedBackend extends MockMode2Backend {
      async implementMode2():Promise<never>{throw new UserInterruptionError();}
    }
    const run=await new Mode2Controller(store,new InterruptedBackend([],[]))
      .run(store.registerProject(f.repo),'Set value','interrupted-worker');
    assert.equal(run.state,'INTERRUPTED');
    assert.ok(run.tasks[0].workspacePath);
    assert.equal(run.tasks[0].candidateCommit,null);
    assert.equal((store.db.prepare("SELECT status FROM invocations WHERE role='worker'").get() as any).status,'interrupted');
  }finally{store.close();f.cleanup();}
});

test('independent reviewer rejects first candidate and approves a repaired snapshot', async () => {
  const f = fixture(); const store = new Store(f.config);
  try {
    const project = store.registerProject(f.repo);
    const backend = new MockMode2Backend([{ content: 'wrong\n' }, { content: 'correct\n' }],
      [input => { assert.equal(readFileSync(join(input.snapshotPath, 'value.txt'), 'utf8'), 'wrong\n'); return review(input, false); },
        input => { assert.equal(readFileSync(join(input.snapshotPath, 'value.txt'), 'utf8'), 'correct\n'); return review(input, true, [], ['value']); }]);
    const run = await new Mode2Controller(store, backend).run(project, 'Set the value to correct', 'repair');
    assert.equal(run.state, 'SATISFIED');
    assert.deepEqual(backend.roles, ['context', 'worker', 'reviewer', 'worker', 'reviewer']);
    assert.equal(backend.reviewInputs.length, 2);
    assert.notEqual(backend.reviewInputs[0].candidateCommit, backend.reviewInputs[1].candidateCommit);
    assert.equal(readFileSync(join(f.repo, 'value.txt'), 'utf8'), 'old\n');
    assert.equal(readFileSync(join(run.tasks[0].workspacePath!, 'value.txt'), 'utf8'), 'correct\n');
    assert.equal(run.tasks[0].candidateCommit, backend.reviewInputs[1].candidateCommit);
    assert.equal(store.openFindings(run.tasks[0].id).length, 0);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM review_rounds WHERE effective_approved=1').get() as any).n, 1);
    assert.equal((store.db.prepare("SELECT status FROM acceptance_criteria WHERE task_id=?").get(run.tasks[0].id) as any).status, 'independent_approved');
    assert.equal((await new Mode2Controller(store, backend).run(project, 'Set the value to correct', 'repair')).id, run.id);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 2 integration can review an unchanged accepted dependency snapshot', async () => {
  const f = fixture(); const store = new Store(f.config);
  class VerifyOnlyBackend extends MockMode2Backend {
    override async implementMode2() {
      this.roles.push('worker');
      return { turnStatus: 'completed' as const, complete: true, satisfactory: true,
        summary: 'verified upstream candidate', checks: ['checked exact value and repository diff'],
        blocker: null, approach: 'verify without edits' };
    }
  }
  try {
    const base = f.git('rev-parse', 'HEAD');
    const backend = new VerifyOnlyBackend([], [input => review(input, true)]);
    const run = await new Mode2Controller(store, backend).run(store.registerProject(f.repo),
      'Verify integrated requirements', 'verify-only', undefined, undefined, base, 2, true);
    assert.equal(run.state, 'SATISFIED');
    assert.equal(run.tasks[0].candidateCommit, base);
    assert.deepEqual(backend.roles, ['context', 'worker', 'reviewer']);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 2 pauses before context when quota reserve is reached', async () => {
  const f = fixture(); const store = new Store(f.config);
  try {
    class QuotaBackend extends MockMode2Backend {
      async readQuota() { return { observedAt: new Date().toISOString(), source: 'fixture',
        windows: [{ id: 'primary', usedPercent: 100, resetsAt: null, durationMins: null }] }; }
    }
    const backend = new QuotaBackend([], []);
    const run = await new Mode2Controller(store, backend).run(store.registerProject(f.repo), 'Set value', 'quota-stop');
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(run.tasks[0].reasonCode, 'budget_exhausted');
    assert.deepEqual(backend.roles, []);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 2 resolves a worker context request once and resumes before committing', async () => {
  const f = fixture(); const store = new Store(f.config);
  try {
    class ContextBackend extends MockMode2Backend {
      asked = false; resolved = 0;
      override async implementMode2(input: Parameters<MockMode2Backend['implementMode2']>[0]) {
        if (!this.asked) {
          this.asked = true; this.roles.push('worker');
          return { turnStatus: 'completed' as const, complete: false, satisfactory: false,
            summary: 'need baseline contract', checks: [], blocker: 'missing context', approach: 'ask context',
            contextRequests: ['What value is required?'] };
        }
        assert.ok(input.continuationGuidance?.includes('new value'));
        return super.implementMode2(input);
      }
      async resolveContext() {
        this.roles.push('context-answer'); this.resolved++;
        return { status: 'available' as const, answer: 'Use new value', provenance: ['README.md'] };
      }
    }
    const backend = new ContextBackend([{ content: 'new\n' }], [input => review(input, true)]);
    const run = await new Mode2Controller(store, backend).run(store.registerProject(f.repo), 'Set value to new', 'context');
    assert.equal(run.tasks[0].state, 'SATISFIED');
    assert.equal(backend.resolved, 1);
    assert.deepEqual(backend.roles, ['context', 'worker', 'context-answer', 'worker', 'reviewer']);
    assert.equal((store.db.prepare("SELECT COUNT(*) AS n FROM context_results WHERE task_id=? AND status='available'")
      .get(run.tasks[0].id) as any).n, 1);
  } finally { store.close(); f.cleanup(); }
});

test('Mode 2 repeated identical context requests reuse the result and pause without an unbounded loop', async () => {
  const f = fixture(); const store = new Store(f.config);
  try {
    class RepeatingBackend extends MockMode2Backend {
      resolved = 0;
      override async implementMode2() {
        this.roles.push('worker');
        return { turnStatus: 'completed' as const, complete: false, satisfactory: false,
          summary: 'still asking', checks: [], blocker: 'missing context', approach: 'ask again',
          contextRequests: ['What value is required?'] };
      }
      async resolveContext() {
        this.resolved++;
        return { status: 'available' as const, answer: 'Use new value', provenance: ['README.md'] };
      }
    }
    const backend = new RepeatingBackend([], []);
    const run = await new Mode2Controller(store, backend).run(store.registerProject(f.repo), 'Set value to new', 'repeat-context');
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(run.tasks[0].reasonCode, 'no_progress');
    assert.equal(backend.resolved, 1);
    assert.equal(backend.roles.filter(role => role === 'worker').length, 3);
  } finally { store.close(); f.cleanup(); }
});

test('worker thread recycles at a safe rejected-review checkpoint without resetting findings', async () => {
  const f = fixture({ threadRecycleInputTokens: 1000, threadRecycleMinCheckpoints: 2 });
  const store = new Store(f.config);
  try {
    class RecyclingBackend extends MockMode2Backend {
      recycled = 0;
      async recycleRole(role: 'worker', _path: string, handoff: string) {
        assert.equal(role, 'worker');
        assert.ok(handoff.includes('value is incorrect'));
        this.recycled++;
        return 'new-worker';
      }
      drainTelemetry() {
        const worker = this.roles.at(-1) === 'worker';
        const threadId = worker ? (this.recycled ? 'new-worker' : 'old-worker') : 'reviewer';
        return { sessionId: threadId, events: [], tokenSamples: worker ? [{ threadId,
          turnId: 'turn', total: { totalTokens: 2000 }, last: { inputTokens: this.recycled ? 100 : 2000 } }] : [] };
      }
    }
    const backend = new RecyclingBackend([{ content: 'wrong\n' }, { content: 'correct\n' }],
      [input => review(input, false), input => review(input, true, [], ['value'])]);
    const run = await new Mode2Controller(store, backend).run(store.registerProject(f.repo), 'Set correct value', 'recycle');
    assert.equal(run.state, 'SATISFIED');
    assert.equal(backend.recycled, 1);
    assert.equal((store.db.prepare("SELECT COUNT(*) AS n FROM thread_handoffs WHERE status='active'").get() as any).n, 1);
    assert.equal(store.openFindings(run.tasks[0].id).length, 0);
  } finally { store.close(); f.cleanup(); }
});

test('answered Mode 2 pause resumes on the same task and preserves reviewer findings across restart', async () => {
  const f = fixture({ maxRetries: 1 });
  let store = new Store(f.config);
  try {
    const project = store.registerProject(f.repo);
    const first = new MockMode2Backend([{ content: 'wrong-1\n' }, { content: 'wrong-2\n' }],
      [input => review(input, false), input => review(input, false)]);
    const paused = await new Mode2Controller(store, first).run(project, 'Set correct value', 'resume');
    assert.equal(paused.tasks[0].state, 'AWAITING_USER');
    const request = store.db.prepare("SELECT id FROM human_requests WHERE task_id=? AND status='pending'")
      .get(paused.tasks[0].id) as { id: string };
    store.answerUser(request.id, 'Use the exact value correct.');
    store.close();
    store = new Store(loadConfig({ dataDir: f.dataDir, maxRetries: 3 }));
    const second = new MockMode2Backend([{ content: 'correct\n' }],
      [input => review(input, true, [], ['value'])]);
    const resumed = await new Mode2Controller(store, second).resume(paused.id);
    assert.equal(resumed.state, 'SATISFIED');
    assert.equal(resumed.tasks[0].id, paused.tasks[0].id);
    assert.equal(second.reviewInputs[0].round, 3);
    assert.equal(store.openFindings(resumed.tasks[0].id).length, 0);
    assert.equal((store.db.prepare('SELECT COUNT(*) AS n FROM review_rounds WHERE task_id=?').get(resumed.tasks[0].id) as any).n, 3);
  } finally { store.close(); f.cleanup(); }
});

test('reported approval cannot hide an unresolved finding or a failed check', async () => {
  const f = fixture({ maxRetries: 1 }); const store = new Store(f.config);
  try {
    const project = store.registerProject(f.repo);
    const backend = new MockMode2Backend([{ content: 'wrong\n' }, { content: 'still-wrong\n' }],
      [input => review(input, false), input => ({ ...review(input, true), resolvedFindingIds: [], checks: [{ id: 'value', outcome: 'fail' }] })]);
    const run = await new Mode2Controller(store, backend).run(project, 'Set value to correct', 'open');
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(store.openFindings(run.tasks[0].id).length, 1);
    assert.equal((store.db.prepare('SELECT effective_approved FROM review_rounds ORDER BY round DESC LIMIT 1').get() as any).effective_approved, 0);
    assert.throws(() => store.transition(run.tasks[0].id, 'AWAITING_USER', 'SATISFIED'), /Invalid|transition/i);
  } finally { store.close(); f.cleanup(); }
});

test('worker evidence alone cannot satisfy Mode 2 and stale review is rejected', async () => {
  const f = fixture(); const store = new Store(f.config);
  try {
    const project = store.registerProject(f.repo);
    const backend = new MockMode2Backend([{ content: 'correct\n' }], [input => {
      assert.throws(() => store.transition(input.taskId, 'VERIFYING', 'SATISFIED'), /independent approval/);
      assert.throws(() => validateReviewReport({ ...review(input, true), candidateCommit: 'old' }, input.candidateCommit), /stale/);
      return review(input, true);
    }]);
    const run = await new Mode2Controller(store, backend).run(project, 'Set value to correct', 'gate');
    assert.equal(run.state, 'SATISFIED');
  } finally { store.close(); f.cleanup(); }
});

test('repeated unchanged reviews pause without continuation', async () => {
  const f = fixture({ noProgressThreshold: 2, maxRetries: 8 }); const store = new Store(f.config);
  try {
    const project = store.registerProject(f.repo);
    const backend = new MockMode2Backend([{ content: 'wrong-1\n' }, { content: 'wrong-2\n' }, { content: 'wrong-3\n' }],
      [input => review(input, false)]);
    const run = await new Mode2Controller(store, backend).run(project, 'Set correct value', 'stalled');
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(run.tasks[0].reasonCode, 'no_progress');
    assert.equal(store.counter(run.tasks[0].id, 'repair').noProgressCount, 2);
    assert.equal(backend.reviewInputs.length, 3);
  } finally { store.close(); f.cleanup(); }
});

test('one explicit continuation is bounded and progress after repair resets stagnation', async () => {
  const f = fixture({ noProgressThreshold: 1, maxRetries: 8, maxStagnationContinuations: 1 }); const store = new Store(f.config);
  try {
    const project = store.registerProject(f.repo);
    const backend = new MockMode2Backend([{ content: 'wrong-1\n' }, { content: 'wrong-2\n' }, { content: 'correct\n' }],
      [input => review(input, false), input => review(input, false), input => review(input, true, [], ['value'])]);
    let adviceCalls = 0;
    const run = await new Mode2Controller(store, backend).run(project, 'Set correct value', 'continuation', undefined,
      async () => { adviceCalls++; return { action: 'continue', guidance: 'Inspect the exact desired value and replace it.' }; });
    assert.equal(run.state, 'SATISFIED');
    assert.equal(adviceCalls, 1);
    assert.equal(store.counter(run.tasks[0].id, 'repair').continuationCount, 1);
    assert.equal(store.counter(run.tasks[0].id, 'repair').noProgressCount, 0);
  } finally { store.close(); f.cleanup(); }
});

test('continuation cap pauses after another unchanged review', async () => {
  const f = fixture({ noProgressThreshold: 1, maxRetries: 8, maxStagnationContinuations: 1 }); const store = new Store(f.config);
  try {
    const project = store.registerProject(f.repo);
    const backend = new MockMode2Backend(Array.from({ length: 4 }, (_, i) => ({ content: `wrong-${i}\n` })), [input => review(input, false)]);
    let adviceCalls = 0;
    const run = await new Mode2Controller(store, backend).run(project, 'Set correct value', 'bounded', undefined,
      async () => { adviceCalls++; return { action: 'continue', guidance: 'Try the exact target value.' }; });
    assert.equal(run.tasks[0].state, 'AWAITING_USER');
    assert.equal(run.tasks[0].reasonCode, 'no_progress');
    assert.equal(adviceCalls, 1);
    assert.equal(store.counter(run.tasks[0].id, 'repair').continuationCount, 1);
    assert.equal(backend.reviewInputs.length, 3);
  } finally { store.close(); f.cleanup(); }
});
