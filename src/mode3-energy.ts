import { randomUUID } from 'node:crypto';
import type { HarnessConfig } from './config.ts';
import { Store } from './store.ts';

export type Severity = 'low' | 'medium' | 'high';
export type EnergyPolicy = HarnessConfig['mode3Energy'];
const at = () => new Date().toISOString();

export class EnergyLedger {
  readonly store: Store;
  readonly taskId: string;
  constructor(store: Store, taskId: string) { this.store = store; this.taskId = taskId; }
  private taskRun() { const task = this.store.task(this.taskId); return { task, run: this.store.run(task.runId) }; }
  policy(): EnergyPolicy {
    const row = this.store.db.prepare('SELECT policy_json FROM mode3_energy_policies WHERE task_id=?').get(this.taskId) as any;
    if (!row) throw new Error('Mode 3 energy policy not initialized');
    return JSON.parse(row.policy_json);
  }
  initialize(policy: EnergyPolicy) {
    this.store.transaction(() => {
      if (this.store.db.prepare('SELECT 1 FROM mode3_energy_policies WHERE task_id=?').get(this.taskId)) return;
      this.store.db.prepare('INSERT INTO mode3_energy_policies VALUES (?, ?, ?)').run(this.taskId, JSON.stringify(policy), at());
      this.add(policy.initial, 'initial', null, { initial: policy.initial });
    });
  }
  current() {
    const row = this.store.db.prepare('SELECT COALESCE(SUM(delta),0) AS value FROM energy_events WHERE task_id=?').get(this.taskId) as any;
    return Math.max(0, row.value as number);
  }
  openDefects() { return this.store.db.prepare("SELECT * FROM mode3_defects WHERE task_id=? AND status='open' ORDER BY id").all(this.taskId) as any[]; }
  private add(requested: number, reason: string, candidateCommit: string | null, evidence: Record<string, unknown>) {
    const policy = this.policy();
    const before = this.current();
    const delta = Math.max(-before, requested);
    this.store.db.prepare('INSERT INTO energy_events VALUES (?, ?, ?, ?, ?)')
      .run(randomUUID(), this.taskId, delta, policy.version, JSON.stringify({ reason, candidateCommit, before, after: before + delta, ...evidence }));
    const { task, run } = this.taskRun();
    this.store.appendEvent(run.projectId, task.runId, this.taskId, 'energy.changed', 'engine',
      { reason, candidateCommit, delta, energy: before + delta, policyVersion: policy.version, ...evidence });
    if (before < policy.highWarningAt && before + delta >= policy.highWarningAt)
      this.store.appendEvent(run.projectId, task.runId, this.taskId, 'energy.high_warning', 'engine',
        { energy: before + delta, threshold: policy.highWarningAt });
    return delta;
  }
  private completedReviewer(invocationId: string) {
    const row = this.store.db.prepare('SELECT role,status FROM invocations WHERE id=? AND task_id=?').get(invocationId, this.taskId) as any;
    if (!row || row.role !== 'reviewer' || row.status !== 'completed') throw new Error('independent completed reviewer required');
  }
  private failedRegression(testId: string, candidateCommit: string) {
    const test = this.store.db.prepare('SELECT regression_defect_id FROM mode3_tests WHERE task_id=? AND test_id=?')
      .get(this.taskId, testId) as any;
    if (!test) throw new Error('unknown adversarial test');
    const run = this.store.db.prepare(`SELECT 1 FROM mode3_test_runs WHERE task_id=? AND test_id=?
      AND candidate_commit=? AND outcome='fail'`).get(this.taskId, testId, candidateCommit);
    if (!run) throw new Error('confirmed defect needs a failed test on the candidate');
    return test;
  }
  confirmDefect(input: { id: string; severity: Severity; evidence: string; testId: string;
    candidateCommit: string; reviewerInvocationId: string }) {
    return this.store.transaction(() => {
      this.completedReviewer(input.reviewerInvocationId);
      const test = this.failedRegression(input.testId, input.candidateCommit);
      if (!input.id.trim() || !input.evidence.trim()) throw new Error('defect ID and evidence required');
      if (test.regression_defect_id && test.regression_defect_id !== input.id) throw new Error('regression test belongs to another defect');
      const prior = this.store.db.prepare('SELECT status FROM mode3_defects WHERE task_id=? AND id=?').get(this.taskId, input.id) as any;
      if (prior) return 0;
      const reward = this.policy().severityRewards[input.severity];
      if (reward === undefined) throw new Error('invalid severity');
      this.store.db.prepare('INSERT INTO mode3_defects VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(input.id, this.taskId, input.severity, reward, 'open', input.candidateCommit, input.candidateCommit,
          JSON.stringify({ evidence: input.evidence, testId: input.testId, reviewerInvocationId: input.reviewerInvocationId }));
      this.store.db.prepare('UPDATE mode3_tests SET regression_defect_id=? WHERE task_id=? AND test_id=?')
        .run(input.id, this.taskId, input.testId);
      return this.add(reward, 'defect_confirmed', input.candidateCommit, { defectId: input.id, testId: input.testId });
    });
  }
  verifyResolution(input: { id: string; candidateCommit: string; testId: string; reviewerInvocationId: string }) {
    return this.store.transaction(() => {
      this.completedReviewer(input.reviewerInvocationId);
      const defect = this.store.db.prepare('SELECT * FROM mode3_defects WHERE task_id=? AND id=?').get(this.taskId, input.id) as any;
      if (!defect || defect.status !== 'open') return 0;
      const test = this.store.db.prepare('SELECT regression_defect_id FROM mode3_tests WHERE task_id=? AND test_id=?').get(this.taskId, input.testId) as any;
      const pass = this.store.db.prepare(`SELECT 1 FROM mode3_test_runs WHERE task_id=? AND test_id=?
        AND candidate_commit=? AND outcome='pass'`).get(this.taskId, input.testId, input.candidateCommit);
      if (!test || test.regression_defect_id !== input.id || !pass) throw new Error('verified resolution needs passing linked regression test');
      this.store.db.prepare("UPDATE mode3_defects SET status='resolved', last_candidate_commit=? WHERE task_id=? AND id=?")
        .run(input.candidateCommit, this.taskId, input.id);
      return this.add(-defect.reward, 'defect_resolved', input.candidateCommit,
        { defectId: input.id, testId: input.testId, reviewerInvocationId: input.reviewerInvocationId });
    });
  }
  reopen(input: { id: string; candidateCommit: string; testId: string; reviewerInvocationId: string }) {
    return this.store.transaction(() => {
      this.completedReviewer(input.reviewerInvocationId);
      const defect = this.store.db.prepare('SELECT * FROM mode3_defects WHERE task_id=? AND id=?').get(this.taskId, input.id) as any;
      if (!defect || defect.status !== 'resolved') return 0;
      const test = this.failedRegression(input.testId, input.candidateCommit);
      if (test.regression_defect_id !== input.id) throw new Error('reopening requires linked regression test');
      this.store.db.prepare("UPDATE mode3_defects SET status='open', last_candidate_commit=? WHERE task_id=? AND id=?")
        .run(input.candidateCommit, this.taskId, input.id);
      return this.add(defect.reward, 'defect_reopened', input.candidateCommit,
        { defectId: input.id, testId: input.testId, reviewerInvocationId: input.reviewerInvocationId });
    });
  }
  creditNovelPass(input: { testId: string; candidateCommit: string; reviewerInvocationId?: string }) {
    return this.store.transaction(() => {
      const test = this.store.db.prepare('SELECT * FROM mode3_tests WHERE task_id=? AND test_id=?').get(this.taskId, input.testId) as any;
      if (!test) throw new Error('unknown adversarial test');
      if (test.regression_defect_id || test.novelty_category === 'redundant' || test.novelty_category === 'trivial') return 0;
      const pass = this.store.db.prepare(`SELECT 1 FROM mode3_test_runs WHERE task_id=? AND test_id=?
        AND candidate_commit=? AND outcome='pass'`).get(this.taskId, input.testId, input.candidateCommit);
      if (!pass) throw new Error('novel pass credit needs a passing test');
      const creditBatch = input.reviewerInvocationId ?? input.candidateCommit;
      const used = this.store.db.prepare(`SELECT COUNT(*) AS n FROM energy_events WHERE task_id=?
        AND json_extract(evidence_json,'$.reason')='novel_pass'
        AND COALESCE(json_extract(evidence_json,'$.creditBatch'), json_extract(evidence_json,'$.candidateCommit'))=?`)
        .get(this.taskId, creditBatch) as any;
      if (used.n >= this.policy().maxNovelPassesPerRound) return 0;
      const insert = this.store.db.prepare('INSERT OR IGNORE INTO mode3_coverage VALUES (?, ?, ?, ?, ?)')
        .run(this.taskId, test.objective_id, input.testId, input.candidateCommit, at());
      if (insert.changes === 0) return 0;
      return this.add(-this.policy().novelPassDeduction, 'novel_pass', input.candidateCommit,
        { objectiveId: test.objective_id, testId: input.testId, noveltyCategory: test.novelty_category,
          creditBatch, reviewerInvocationId: input.reviewerInvocationId ?? null });
    });
  }
}
