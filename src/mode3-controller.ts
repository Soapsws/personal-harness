import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { candidateFingerprint, validateWorkerReport } from './mode1.ts';
import { EnergyLedger } from './mode3-energy.ts';
import { blindProfile, checkBlindCanary, exportCommit, SandboxedTestRunner } from './mode3-isolation.ts';
import { validateCheckpointReview, validatePlan, validateQuestions, validateTests,
  type AdversarialTest, type CheckpointPlan, type CheckpointReview, type Mode3Backend,
  type Mode3Context, type Mode3Plan, type ExplorationResult, type TestOutcome, type TestRunner } from './mode3.ts';
import { chooseMode, validateDecision, type Mode } from './router.ts';
import { Store } from './store.ts';
import { WorkspaceManager } from './workspace.ts';
import { contextPackage } from './context-broker.ts';
import { PlaybookService } from './learning.ts';
import { HandoffService } from './handoff.ts';
import { ResourceAdmissionError, ResourceService } from './resources.ts';
import { ContextRequests } from './context-requests.ts';
import { UserInterruptionError } from './spike.ts';

const git = (path: string, ...args: string[]) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8' }).trim();
const now = () => new Date().toISOString();
class Mode3BudgetError extends Error {}
export type Mode3StagnationAdvice = (evidence: { taskId: string; loopKind: string; energy: number;
  openDefectIds: string[]; noProgressCount: number; remainingContinuations: number;
  recentOutcomes: TestOutcome[] }) => Promise<{ action: 'continue'; guidance: string } | { action: 'pause' }>;

export class Mode3Controller {
  readonly store: Store; readonly backend: Mode3Backend; readonly runner: TestRunner | null;
  private readonly workspaces: WorkspaceManager;
  private readonly isolationProbe: typeof checkBlindCanary;
  private baselinePath: string | null = null;
  constructor(store: Store, backend: Mode3Backend, runner: TestRunner | null = null,
    isolationProbe: typeof checkBlindCanary = checkBlindCanary) {
    this.store = store; this.backend = backend; this.runner = runner; this.isolationProbe = isolationProbe;
    this.workspaces = new WorkspaceManager(store.config.dataDir);
  }
  private telemetry(projectId: string, runId: string, taskId: string, invocationId: string, role: string, result: unknown) {
    const sample = this.backend.drainTelemetry?.(); if (!sample) return;
    const sessionId = this.backend.sessionForRole?.(role, result) ?? sample.sessionId;
    if (sessionId) this.store.setInvocationSession(invocationId, sessionId);
    const counts: Record<string, number> = {};
    for (const event of sample.events) {
      if (event.method === 'item/agentMessage/delta' || event.method === 'mcpServer/startupStatus/updated')
        counts[event.method] = (counts[event.method] ?? 0) + 1;
      else this.store.appendEvent(projectId, runId, taskId, 'backend.event', 'codex', event);
    }
    if (Object.keys(counts).length) this.store.appendEvent(projectId, runId, taskId, 'backend.event_counts', 'codex', counts);
    for (const tokens of sample.tokenSamples) this.store.recordResourceSample(runId, { kind: 'thread_token_usage', ...tokens });
  }
  private async invoke<T>(taskId: string, role: string, action: () => Promise<T>, projectId: string, runId: string): Promise<{ result: T; invocationId: string }> {
    await new ResourceService(this.store).admitTurn(runId, taskId, role,
      this.backend.readQuota?.bind(this.backend));
    const id = this.store.recordInvocation(taskId, role, 'mode3', 'running');
    let finished = false;
    try {
      const result = await action();
      this.telemetry(projectId, runId, taskId, id, role, result);
      const status = result && typeof result === 'object' && 'turnStatus' in result ?
        (result as { turnStatus: string }).turnStatus : 'completed';
      if (!['completed','failed','interrupted'].includes(status)) throw new Error('invalid Mode 3 turn status');
      this.store.finishInvocation(id, status); finished = true;
      if (status !== 'completed') throw new Error(`Mode 3 ${role} turn ${status}`);
      return { result, invocationId: id };
    } catch (error) {
      if (!finished) { this.telemetry(projectId, runId, taskId, id, role, null);
        this.store.finishInvocation(id,error instanceof UserInterruptionError?'interrupted':'failed'); }
      throw error;
    }
  }
  private commitCandidate(path: string, taskId: string, ordinal: number, round: number) {
    const fingerprint = candidateFingerprint(path);
    if (!fingerprint.hasChanges) {
      const commit = git(path, 'rev-parse', 'HEAD');
      this.store.setCandidateCommit(taskId, commit);
      this.store.checkpoint(taskId, 'mode3_candidate_unchanged', { ordinal, round, commit, fingerprint });
      return commit;
    }
    this.store.checkpoint(taskId, 'mode3_candidate_pending', { ordinal, round, fingerprint });
    git(path, 'add', '-A');
    git(path, '-c', 'user.name=Personal Harness', '-c', 'user.email=personal-harness@local.invalid',
      'commit', '-qm', `Mode 3 checkpoint ${ordinal} round ${round}`);
    const commit = git(path, 'rev-parse', 'HEAD');
    if (git(path, 'status', '--porcelain')) throw new Error('candidate worktree is not clean');
    this.store.setCandidateCommit(taskId, commit);
    this.store.checkpoint(taskId, 'mode3_candidate', { ordinal, round, commit, fingerprint });
    return commit;
  }
  private registerTests(taskId: string, tests: AdversarialTest[], artifactPath: string) {
    const existingCount = (this.store.db.prepare('SELECT COUNT(*) AS n FROM mode3_tests WHERE task_id=?').get(taskId) as any).n as number;
    const novelCount = tests.filter(test => !this.store.db.prepare('SELECT 1 FROM mode3_tests WHERE task_id=? AND test_id=?')
      .get(taskId, test.id)).length;
    if (existingCount + novelCount > this.store.config.mode3MaxTests) throw new Mode3BudgetError('Mode 3 test-count budget exhausted');
    for (const test of tests) {
      if (!/^[a-zA-Z0-9_-]+$/.test(test.id)) throw new Error('adversarial test ID must be filename-safe');
      const hash = createHash('sha256').update(test.source).digest('hex');
      const path = join(artifactPath, `${test.id}-${hash}.test.mjs`);
      const previous = this.store.db.prepare('SELECT source_hash FROM mode3_tests WHERE task_id=? AND test_id=?').get(taskId, test.id) as any;
      if (previous) { if (previous.source_hash !== hash) throw new Error('adversarial test ID changed source'); continue; }
      writeFileSync(path, test.source, { flag: 'wx' });
      this.store.db.prepare('INSERT INTO mode3_tests VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(taskId, test.id, test.kind, test.objectiveId, test.noveltyCategory, test.targetScope, hash, path, test.regressionDefectId);
      const task = this.store.task(taskId), run = this.store.run(task.runId);
      this.store.appendEvent(run.projectId, task.runId, taskId, 'adversarial.test_authored', 'engine',
        { testId: test.id, kind: test.kind, objectiveId: test.objectiveId, targetScope: test.targetScope, sourceHash: hash });
    }
  }
  private async portableTests(taskId: string, tests: AdversarialTest[]) {
    const accepted: AdversarialTest[] = [], rejected: Array<{ testId: string; reason: string }> = [];
    const task = this.store.task(taskId), run = this.store.run(task.runId);
    const forbidden = [this.baselinePath!, this.store.config.dataDir, this.store.projectPath(run.projectId)];
    const root = join(this.store.config.dataDir, 'mode3-test-preflight', taskId);
    mkdirSync(root, { recursive: true });
    for (const test of tests) {
      if (this.store.db.prepare('SELECT 1 FROM mode3_tests WHERE task_id=? AND test_id=?').get(taskId, test.id)) {
        accepted.push(test); continue;
      }
      let reason: string | null = forbidden.some(path => test.source.includes(path))
        ? 'test source embeds a private absolute path; use paths relative to __adversarial__' : null;
      const path = join(root, `${randomUUID()}.test.mjs`);
      try {
        if (!reason) {
          writeFileSync(path, test.source);
          const syntax = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8', timeout: 5000 });
          if (syntax.status !== 0) reason = 'test source does not parse as a Node module';
        }
        if (!reason && !this.runner) {
          const outcome = await new SandboxedTestRunner(
            [this.store.projectPath(run.projectId), this.store.config.dataDir], this.baselinePath)
            .run(this.baselinePath!, test, join(root, randomUUID()));
          if (outcome.outcome === 'error') reason = 'test cannot execute inside the candidate test sandbox';
        }
      } finally { rmSync(path, { force: true }); }
      if (reason) {
        rejected.push({ testId: test.id, reason });
        this.store.appendEvent(run.projectId, task.runId, taskId, 'adversarial.test_rejected', 'engine',
          { testId: test.id, reason });
      } else accepted.push(test);
    }
    return { accepted, rejected };
  }
  private allTests(taskId: string): AdversarialTest[] {
    return (this.store.db.prepare(`SELECT * FROM mode3_tests t WHERE task_id=? AND NOT EXISTS
      (SELECT 1 FROM mode3_invalid_tests i WHERE i.task_id=t.task_id AND i.test_id=t.test_id) ORDER BY rowid`).all(taskId) as any[])
      .map(row => {
        const source = requireText(row.source_path);
        if (createHash('sha256').update(source).digest('hex') !== row.source_hash)
          throw new Error('persisted adversarial test source hash mismatch');
        return { id: row.test_id, kind: row.kind, objectiveId: row.objective_id,
          noveltyCategory: row.novelty_category, targetScope: row.target_scope,
          source, regressionDefectId: row.regression_defect_id };
      });
  }
  private async runTests(taskId: string, workspace: string, commit: string, tests: AdversarialTest[],
    checkpoint: CheckpointPlan, final: boolean, runId: string, round: number | string): Promise<TestOutcome[]> {
    const root = join(this.store.config.dataDir, 'mode3-test-workspaces', runId, String(round)); mkdirSync(root, { recursive: true });
    const snapshot = join(root, 'candidate');
    exportCommit(workspace, commit, snapshot);
    const results: TestOutcome[] = [];
    const runner = this.runner ?? new SandboxedTestRunner(
      [this.store.projectPath(this.store.run(this.store.task(taskId).runId).projectId), this.store.config.dataDir], this.baselinePath);
    for (const test of tests) {
      const applicable = final || checkpoint.verificationScope.includes(test.targetScope);
      const runCount = (this.store.db.prepare("SELECT COUNT(*) AS n FROM mode3_test_runs WHERE task_id=? AND outcome!='deferred'")
        .get(taskId) as any).n as number;
      if (applicable && runCount >= this.store.config.mode3MaxTestRuns)
        throw new Mode3BudgetError('Mode 3 test-execution budget exhausted');
      const result = applicable ? await runner.run(snapshot, test, join(root, 'runs')) :
        { testId: test.id, kind: test.kind, outcome: 'deferred' as const, summary: 'target scope not ready' };
      results.push(result);
      this.store.db.prepare('INSERT INTO mode3_test_runs VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(randomUUID(), taskId, test.id, commit, result.outcome, JSON.stringify(result), now());
    }
    return results;
  }
  private recordReview(taskId: string, checkpoint: CheckpointPlan, commit: string, invocationId: string,
    review: CheckpointReview, outcomes: TestOutcome[], ledger: EnergyLedger) {
    const invalid = new Set<string>();
    for (const item of review.invalidTests ?? []) {
      const outcome = outcomes.find(o => o.testId === item.testId);
      if (outcome?.outcome === 'deferred') continue;
      if (invalid.has(item.testId) || !outcome || !['fail','error'].includes(outcome.outcome))
        throw new Error('invalid test adjudication must identify one failing current test');
      invalid.add(item.testId);
      this.store.db.prepare('INSERT OR IGNORE INTO mode3_invalid_tests VALUES (?, ?, ?, ?, ?)')
        .run(taskId, item.testId, invocationId, item.reason, now());
    }
    const priorOpen = this.store.db.prepare("SELECT evidence_json FROM review_findings WHERE task_id=? AND status='open'").all(taskId) as any[];
    const prior = priorOpen.map(row => JSON.parse(row.evidence_json) as CheckpointReview['findings'][number]);
    for (const id of review.resolvedFindingIds) {
      const priorFinding = prior.find(f => f.id === id);
      if (!priorFinding) throw new Error(`unknown open Mode 3 finding ${id}`);
      if (priorFinding.testId && !outcomes.some(o => o.testId === priorFinding.testId && o.outcome === 'pass'))
        throw new Error(`finding ${id} lacks a passing regression recheck`);
      const row = this.store.db.prepare("UPDATE review_findings SET status='resolved' WHERE task_id=? AND id=? AND status='open'")
        .run(taskId, `${taskId}:${id}`);
      if (row.changes !== 1) throw new Error(`unknown open Mode 3 finding ${id}`);
    }
    for (const finding of review.findings) this.store.db.prepare(`INSERT INTO review_findings VALUES (?, ?, 'open', ?)
      ON CONFLICT(id) DO UPDATE SET status='open', evidence_json=excluded.evidence_json`)
      .run(`${taskId}:${finding.id}`, taskId, JSON.stringify(finding));
    const passed = new Set(outcomes.filter(o => o.outcome === 'pass').map(o => o.testId));
    const failed = new Set(outcomes.filter(o => o.outcome === 'fail').map(o => o.testId));
    let progress = invalid.size > 0 || review.findings.some(f => !prior.some(p => p.id === f.id)) || review.resolvedFindingIds.length > 0;
    for (const finding of review.findings) {
      if (!finding.testId || !failed.has(finding.testId)) continue;
      if (invalid.has(finding.testId)) throw new Error('invalid test cannot confirm a product defect');
      const existing = this.store.db.prepare('SELECT status FROM mode3_defects WHERE task_id=? AND id=?').get(taskId, finding.id) as any;
      const delta = existing?.status === 'resolved'
        ? ledger.reopen({ id: finding.id, candidateCommit: commit, testId: finding.testId, reviewerInvocationId: invocationId })
        : ledger.confirmDefect({ id: finding.id, severity: finding.severity, evidence: finding.evidence,
          testId: finding.testId, candidateCommit: commit, reviewerInvocationId: invocationId });
      if (delta > 0) progress = true;
    }
    for (const id of review.resolvedFindingIds) {
      const priorFinding = prior.find(f => f.id === id);
      if (!priorFinding?.testId || !passed.has(priorFinding.testId)) continue;
      if (ledger.verifyResolution({ id, candidateCommit: commit, testId: priorFinding.testId, reviewerInvocationId: invocationId }) < 0) progress = true;
    }
    for (const outcome of outcomes) if (outcome.outcome === 'pass') {
      if (ledger.creditNovelPass({ testId: outcome.testId, candidateCommit: commit,
        reviewerInvocationId: invocationId }) < 0) progress = true;
    }
    const open = this.store.db.prepare("SELECT COUNT(*) AS n FROM review_findings WHERE task_id=? AND status='open'").get(taskId) as any;
    const effectiveApproved = review.approved && !open.n && review.findings.length === 0 &&
      review.checks.every(c => c.outcome === 'pass') &&
      outcomes.every(o => o.outcome === 'pass' || o.outcome === 'deferred' || invalid.has(o.testId));
      this.store.db.prepare('INSERT OR REPLACE INTO mode3_checkpoints VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(taskId, checkpoint.ordinal, commit, invocationId, effectiveApproved ? 1 : 0, JSON.stringify({ review, outcomes }), now());
    const task = this.store.task(taskId), run = this.store.run(task.runId);
    this.store.appendEvent(run.projectId, task.runId, taskId, 'mode3.review_completed', 'engine',
      { ordinal: checkpoint.ordinal, commit, approved: effectiveApproved, openFindings: open.n, energy: ledger.current() });
    return { approved: effectiveApproved, progress, open: open.n as number };
  }
  private finalCoverageSatisfied(taskId: string, commit: string) {
    const rows = this.store.db.prepare(`SELECT t.kind,r.outcome FROM mode3_test_runs r JOIN mode3_tests t
      ON t.task_id=r.task_id AND t.test_id=r.test_id WHERE r.task_id=? AND r.candidate_commit=?
      AND NOT EXISTS (SELECT 1 FROM mode3_invalid_tests i WHERE i.task_id=r.task_id AND i.test_id=r.test_id)`)
      .all(taskId, commit) as Array<{ kind: string; outcome: string }>;
    return rows.some(r => r.kind === 'unit' && r.outcome === 'pass') &&
      rows.some(r => r.kind === 'system' && r.outcome === 'pass') && !rows.some(r => r.outcome === 'fail' || r.outcome === 'error');
  }
  private exhaustedSearchSatisfied(taskId: string, commit: string, ledger: EnergyLedger) {
    if (ledger.openDefects().length || this.openReviewFindings(taskId).length) return false;
    const reviewed = this.store.db.prepare(`SELECT approved FROM mode3_checkpoints
      WHERE task_id=? AND candidate_commit=? ORDER BY ordinal DESC LIMIT 1`).get(taskId, commit) as
      { approved: number } | undefined;
    if (reviewed?.approved !== 1) return false;
    const rows = this.store.db.prepare(`SELECT r.outcome FROM mode3_test_runs r
      WHERE r.task_id=? AND r.candidate_commit=? AND NOT EXISTS
      (SELECT 1 FROM mode3_invalid_tests i WHERE i.task_id=r.task_id AND i.test_id=r.test_id)`)
      .all(taskId, commit) as Array<{ outcome: string }>;
    return rows.some(row => row.outcome === 'pass') &&
      !rows.some(row => row.outcome === 'fail' || row.outcome === 'error');
  }
  private openReviewFindings(taskId: string): CheckpointReview['findings'] {
    return (this.store.db.prepare("SELECT evidence_json FROM review_findings WHERE task_id=? AND status='open'").all(taskId) as any[])
      .map(row => JSON.parse(row.evidence_json));
  }
  private async revalidateEarlier(input: { taskId: string; projectId: string; runId: string; context: Mode3Context;
    checkpoints: CheckpointPlan[]; throughOrdinal: number; candidateCommit: string; snapshotPath: string;
    workspacePath: string; ledger: EnergyLedger; round: number; findings: CheckpointReview['findings'] }) {
    let findings = input.findings;
    for (const checkpoint of input.checkpoints.filter(c => c.ordinal < input.throughOrdinal)) {
      const already = this.store.db.prepare(`SELECT 1 FROM mode3_checkpoints WHERE task_id=? AND ordinal=?
        AND candidate_commit=? AND approved=1`).get(input.taskId, checkpoint.ordinal, input.candidateCommit);
      if (already) continue;
      const outcomes = await this.runTests(input.taskId, input.workspacePath, input.candidateCommit,
        this.allTests(input.taskId), checkpoint, false, input.runId, `${input.round}-recheck-${checkpoint.ordinal}`);
      const previous = this.store.db.prepare(`SELECT candidate_commit,review_invocation_id,checks_json
        FROM mode3_checkpoints WHERE task_id=? AND ordinal=? AND approved=1`)
        .get(input.taskId, checkpoint.ordinal) as any;
      if (previous && !findings.length) {
        const prior = JSON.parse(previous.checks_json) as { outcomes?: TestOutcome[] };
        const sameTree = git(input.workspacePath, 'rev-parse', `${previous.candidate_commit}^{tree}`) ===
          git(input.workspacePath, 'rev-parse', `${input.candidateCommit}^{tree}`);
        const oldOutcomes = new Map((prior.outcomes ?? []).map(o => [o.testId, o.outcome]));
        if (sameTree && oldOutcomes.size === outcomes.length &&
          outcomes.every(o => oldOutcomes.get(o.testId) === o.outcome)) {
          this.store.db.prepare('INSERT OR REPLACE INTO mode3_checkpoints VALUES (?, ?, ?, ?, 1, ?, ?)')
            .run(input.taskId, checkpoint.ordinal, input.candidateCommit, previous.review_invocation_id,
              JSON.stringify({ ...prior, reusedFromCommit: previous.candidate_commit, identicalTree: true }), now());
          this.store.appendEvent(input.projectId, input.runId, input.taskId, 'mode3.review_reused', 'engine',
            { ordinal: checkpoint.ordinal, candidateCommit: input.candidateCommit,
              reviewedCommit: previous.candidate_commit, reason: 'identical Git tree and test outcomes' });
          continue;
        }
      }
      await new HandoffService(this.store).recycleMode3RoleIfNeeded(input.taskId, 'reviewer',
        input.snapshotPath, this.backend);
      const result = await this.invoke(input.taskId, 'reviewer', () => this.backend.reviewCheckpoint({ ...input.context,
        snapshotPath: input.snapshotPath, candidateCommit: input.candidateCommit, checkpoint,
        tests: this.allTests(input.taskId), outcomes, previousFindings: findings, round: input.round }),
        input.projectId, input.runId);
      const review = validateCheckpointReview(result.result, input.candidateCommit);
      const verdict = this.recordReview(input.taskId, checkpoint, input.candidateCommit, result.invocationId,
        review, outcomes, input.ledger);
      findings = this.openReviewFindings(input.taskId);
      if (!verdict.approved) return { approved: false, findings, progress: verdict.progress };
    }
    return { approved: true, findings, progress: true };
  }
  private async stagnationGuidance(taskId: string, loopKind: string, ledger: EnergyLedger,
    outcomes: TestOutcome[], onStagnation?: Mode3StagnationAdvice) {
    const counter = this.store.counter(taskId, loopKind);
    const remaining = this.store.config.maxStagnationContinuations - counter.continuationCount;
    const advice = remaining > 0 ? await onStagnation?.({ taskId, loopKind, energy: ledger.current(),
      openDefectIds: ledger.openDefects().map(d => d.id as string), noProgressCount: counter.noProgressCount,
      remainingContinuations: remaining, recentOutcomes: outcomes }) : undefined;
    if (advice?.action !== 'continue' || !advice.guidance.trim()) return null;
    this.store.grantContinuation(taskId, loopKind);
    return advice.guidance;
  }
  async run(projectId: string, request: string, key: string, ownerOverride?: Mode,
    onStagnation?: Mode3StagnationAdvice, baseCommit?: string, minimumMode?: Mode) {
    const created = this.store.createRun(projectId, request, key, 'mode3');
    if (created.reused) return this.store.run(created.runId);
    const { runId, taskId } = created;
    try {
      this.store.transition(taskId, 'CREATED', 'ROUTING');
      const contextInvocation = await this.invoke(taskId, 'context', () => this.backend.classify({ taskId, request,
        projectPath: this.store.projectPath(projectId), ...contextPackage(this.store, projectId, taskId, request) }), projectId, runId);
      const decision = validateDecision(contextInvocation.result, taskId, ref => this.store.validArtifact(projectId, ref));
      if (decision.dependencies.length) throw new Error('root Mode 3 routing cannot declare dependencies');
      const selection = chooseMode(decision, { version: 'pilot-v1', margin: this.store.config.routingMargin }, ownerOverride, minimumMode);
      this.store.saveRouting(taskId, decision, selection, ownerOverride ?? null);
      this.store.transition(taskId, 'ROUTING', 'READY');
      if (selection.selectedMode !== 3) {
        this.store.requestUser(taskId, `Selected Mode ${selection.selectedMode}; Mode 3 entry point cannot transfer an active task.`);
        this.store.transition(taskId, 'READY', 'AWAITING_USER', 'mode_not_implemented');
        return this.store.run(runId);
      }
      const workspace = this.workspaces.create(this.store.projectPath(projectId), runId, baseCommit);
      this.store.setWorkspace(taskId, workspace.path);
      const blindRoot = join(this.store.config.dataDir, 'blind', runId);
      const baselinePath = join(blindRoot, 'baseline'), artifactPath = join(blindRoot, 'tests');
      mkdirSync(artifactPath, { recursive: true });
      exportCommit(this.store.projectPath(projectId), workspace.baseCommit, baselinePath);
      this.baselinePath = baselinePath;
      const profilePath = join(blindRoot, 'blind.sb');
      writeFileSync(profilePath, blindProfile(this.store.projectPath(projectId), this.store.config.dataDir, baselinePath, artifactPath));
      const candidateCanary = join(workspace.path, '.mode3-blind-canary');
      const allowedCanary = join(artifactPath, '.mode3-allowed-canary');
      writeFileSync(candidateCanary, randomUUID()); writeFileSync(allowedCanary, 'baseline-visible');
      try { this.isolationProbe(profilePath, candidateCanary, allowedCanary); }
      catch (error) {
        unlinkSync(candidateCanary);
        this.store.requestUser(taskId, `Mode 3 blind read isolation unavailable: ${String(error)}`);
        this.store.transition(taskId, 'READY', 'AWAITING_USER', 'isolation_unavailable');
        return this.store.run(runId);
      }
      unlinkSync(candidateCanary);
      this.store.checkpoint(taskId, 'mode3_baseline_sealed', { baselineCommit: workspace.baseCommit, baselinePath, isolation: 'sandbox-exec-canary-passed' });
      this.store.transition(taskId, 'READY', 'RUNNING', 'started');
      this.store.checkpoint(taskId, 'mode3_loop_policy', { version: 'pilot-v1',
        noProgressThreshold: this.store.config.noProgressThreshold,
        maxStagnationContinuations: this.store.config.maxStagnationContinuations,
        maxRounds: this.store.config.mode3MaxRounds, maxTests: this.store.config.mode3MaxTests,
        maxTestRuns: this.store.config.mode3MaxTestRuns });
      const context: Mode3Context = { taskId, request, acceptanceCriteria: decision.acceptanceCriteria, artifactRefs: decision.artifactRefs };
      const playbook = new PlaybookService(this.store).retrieve(projectId, request, 'development', 3);
      const ledger = new EnergyLedger(this.store, taskId); ledger.initialize(this.store.config.mode3Energy);
      let workerGuidance: string | null = null, adversaryGuidance: string | null = null;
      const author = (round: number, priorOutcomes: TestOutcome[], guidance: string | null) => this.invoke(taskId, 'adversary',
        () => this.backend.authorTests({ ...context, baselinePath, artifactPath, isolationProfilePath: profilePath,
          round, priorOutcomes, energy: ledger.current(), continuationGuidance: guidance, playbook }), projectId, runId);
      const initialTestsPromise = author(1, [], null).then(value => ({ value }), error => ({ error }));
      const questionsResult = await this.invoke(taskId, 'worker', () => this.backend.questions({ ...context, workspacePath: workspace.path }), projectId, runId);
      const questions = validateQuestions(questionsResult.result);
      const exploration = await Promise.all(questions.map(async question => {
        const contexts = new ContextRequests(this.store);
        const request = contexts.request(taskId, `${question.id}: ${question.question}`, { artifactRefs: decision.artifactRefs,
          baselineCommit: workspace.baseCommit, sourceAvailability: ['sealed-baseline'] });
        if (request.status === 'available' && request.result) {
          const saved = JSON.parse(request.result) as ExplorationResult;
          if (saved.id === question.id && saved.answer.trim() && saved.provenance.length) return saved;
        }
        if (request.status !== 'pending') throw new Error('Mode 3 context question is unavailable or mismatched');
        const result = await this.invoke(taskId, 'explorer', () => this.backend.explore({ ...context, question, baselinePath }), projectId, runId);
        if (result.result.id !== question.id || !result.result.answer.trim() || !result.result.provenance.length)
          throw new Error('explorer result lacks matching ID, answer or provenance');
        contexts.complete(request.id, 'available', JSON.stringify(result.result));
        return result.result;
      }));
      this.store.checkpoint(taskId, 'mode3_exploration', { questions, exploration });
      const planResult = await this.invoke(taskId, 'worker', () => this.backend.plan({ ...context, workspacePath: workspace.path, exploration }), projectId, runId);
      const plan = validatePlan(planResult.result);
      this.store.db.prepare('INSERT INTO mode3_plans VALUES (?, ?, ?, ?)')
        .run(taskId, workspace.baseCommit, JSON.stringify(plan), now());
      this.store.checkpoint(taskId, 'mode3_plan', { plan });
      const initialTestsResult = await initialTestsPromise;
      if ('error' in initialTestsResult) throw initialTestsResult.error;
      const initialTestCheck = await this.portableTests(taskId, validateTests(initialTestsResult.value.result));
      const initialTests = initialTestCheck.accepted;
      this.registerTests(taskId, initialTests, artifactPath);
      if (initialTestCheck.rejected.length) adversaryGuidance =
        `Rewrite rejected tests for the candidate sandbox: ${initialTestCheck.rejected.map(item =>
          `${item.testId}: ${item.reason}`).join('; ')}.`;
      let round = 0, priorOutcomes: TestOutcome[] = [], lastReviewFindings: CheckpointReview['findings'] = [];
      for (const checkpoint of plan.checkpoints) {
        let approved = false;
        while (!approved) {
          round++;
          if (round > this.store.config.mode3MaxRounds) return this.pause(taskId, runId, 'budget_exhausted', 'Mode 3 round budget exhausted');
          const workerResult = await this.invoke(taskId, 'worker', () => this.backend.implementCheckpoint({ ...context,
            workspacePath: workspace.path, checkpoint, exploration, findings: lastReviewFindings, round,
            continuationGuidance: workerGuidance }), projectId, runId);
          workerGuidance = null;
          const worker = validateWorkerReport(workerResult.result);
          if (worker.turnStatus !== 'completed' || !worker.complete || !worker.satisfactory || worker.blocker !== null || !worker.checks.length)
            return this.pause(taskId, runId, 'worker_blocked', 'Mode 3 worker could not complete checkpoint');
          const commit = this.commitCandidate(workspace.path, taskId, checkpoint.ordinal, round);
          this.store.transition(taskId, 'RUNNING', 'VERIFYING');
          const final = checkpoint === plan.checkpoints.at(-1);
          const outcomes = await this.runTests(taskId, workspace.path, commit, this.allTests(taskId), checkpoint, final, runId, round);
          priorOutcomes = outcomes;
          const snapshot = join(this.store.config.dataDir, 'mode3-review-snapshots', runId, String(round));
          mkdirSync(join(this.store.config.dataDir, 'mode3-review-snapshots', runId), { recursive: true });
          git(workspace.path, 'worktree', 'add', '--detach', snapshot, commit);
          await new HandoffService(this.store).recycleMode3RoleIfNeeded(taskId, 'reviewer', snapshot, this.backend);
          const reviewerResult = await this.invoke(taskId, 'reviewer', () => this.backend.reviewCheckpoint({ ...context,
            snapshotPath: snapshot, candidateCommit: commit, checkpoint, tests: this.allTests(taskId), outcomes,
            previousFindings: lastReviewFindings, round }), projectId, runId);
          const review = validateCheckpointReview(reviewerResult.result, commit);
          if (review.turnStatus !== 'completed') throw new Error('reviewer did not complete');
          const verdict = this.recordReview(taskId, checkpoint, commit, reviewerResult.invocationId, review, outcomes, ledger);
          const invalidIds = new Set((review.invalidTests ?? [])
            .filter(t => outcomes.some(o => o.testId === t.testId && ['fail','error'].includes(o.outcome))).map(t => t.testId));
          priorOutcomes = outcomes.map(o => invalidIds.has(o.testId) ?
            { ...o, outcome: 'invalid' as const, summary: 'independent reviewer invalidated the test expectation' } : o);
          lastReviewFindings = this.openReviewFindings(taskId);
          approved = verdict.approved;
          let progress = verdict.progress;
          if (approved && checkpoint.ordinal > 1) {
            const rechecked = await this.revalidateEarlier({ taskId, projectId, runId, context,
              checkpoints: plan.checkpoints, throughOrdinal: checkpoint.ordinal, candidateCommit: commit,
              snapshotPath: snapshot, workspacePath: workspace.path, ledger, round, findings: lastReviewFindings });
            approved = rechecked.approved; lastReviewFindings = rechecked.findings; progress ||= rechecked.progress;
          }
          if (!approved) {
            const counter = this.store.incrementCounter(taskId, `checkpoint-${checkpoint.ordinal}`, progress,
              progress ? null : 'no_progress');
            if (counter.noProgressCount >= this.store.config.noProgressThreshold)
              workerGuidance = await this.stagnationGuidance(taskId, `checkpoint-${checkpoint.ordinal}`, ledger, outcomes, onStagnation);
            if (counter.noProgressCount >= this.store.config.noProgressThreshold && !workerGuidance)
              return this.pause(taskId, runId, 'verification_stalled', 'Checkpoint review repeated without new evidence');
            this.store.transition(taskId, 'VERIFYING', 'RUNNING', 'review_rejected');
          }
        }
        this.store.checkpoint(taskId, 'mode3_checkpoint_accepted', { ordinal: checkpoint.ordinal, candidateCommit: this.store.task(taskId).candidateCommit });
        if (checkpoint !== plan.checkpoints.at(-1)) {
          await new HandoffService(this.store).recycleWorkerIfNeeded(taskId, workspace.path, this.backend);
          this.store.transition(taskId, 'VERIFYING', 'RUNNING');
        }
      }
      return await this.searchLoop({ taskId, runId, projectId, plan, ledger, round, priorOutcomes,
        adversaryGuidance, workerGuidance, author, artifactPath, workspacePath: workspace.path,
        context, lastReviewFindings, exploration, onStagnation });
    } catch (error) {
      if (error instanceof UserInterruptionError) {
        const state=this.store.task(taskId).state;
        this.store.transition(taskId,state,'INTERRUPTED','user_interrupted');
        return this.store.run(runId);
      }
      if (error instanceof Mode3BudgetError || error instanceof ResourceAdmissionError)
        return this.pause(taskId, runId, 'budget_exhausted', error.message);
      const state = this.store.task(taskId).state;
      if (['CREATED','ROUTING','READY','RUNNING','VERIFYING'].includes(state))
        this.store.transition(taskId, state, 'FAILED', 'invalid_result');
      this.store.appendEvent(projectId, runId, taskId, 'run.error', 'engine', { message: String(error) });
      throw error;
    }
  }
  async resume(runId: string, onStagnation?: Mode3StagnationAdvice) {
    const run = this.store.run(runId), projectId = run.projectId, request = run.originalRequest;
    const task = run.tasks[0], taskId = task.id;
    if (task.phase !== 'mode3' || task.state !== 'AWAITING_USER' || task.selectedMode !== 3 ||
      !task.workspacePath || !task.candidateCommit)
      throw new Error('Mode 3 resume requires a paused, routed task with a committed candidate');
    const response = this.store.db.prepare(`SELECT answer,resume_state,status FROM human_requests WHERE task_id=?
      ORDER BY rowid DESC LIMIT 1`).get(taskId) as any;
    if (!response || response.status !== 'answered' || response.resume_state !== 'VERIFYING')
      throw new Error('Mode 3 resume requires an answer to the current verification pause');
    if (this.store.db.prepare("SELECT 1 FROM invocations WHERE task_id=? AND status='running'").get(taskId))
      throw new Error('uncertain active invocation prevents resume');
    if (git(task.workspacePath, 'status', '--porcelain') || git(task.workspacePath, 'rev-parse', 'HEAD') !== task.candidateCommit)
      throw new Error('workspace candidate requires reconciliation before resume');
    const planRow = this.store.db.prepare('SELECT baseline_commit,plan_json FROM mode3_plans WHERE task_id=?').get(taskId) as any;
    if (!planRow) throw new Error('Mode 3 plan missing');
    const plan = validatePlan(JSON.parse(planRow.plan_json));
    const roundRows = this.store.db.prepare(`SELECT phase,metadata_json FROM checkpoints WHERE task_id=?
      AND phase IN ('mode3_search_round','mode3_candidate','mode3_candidate_unchanged')`).all(taskId) as any[];
    const searchRounds = roundRows.filter(row => row.phase === 'mode3_search_round');
    const searchStage = searchRounds.length > 0;
    const round = Math.max(0, ...roundRows.map(row => Number(JSON.parse(row.metadata_json).round) || 0));
    const acceptedRows = this.store.db.prepare(`SELECT metadata_json FROM checkpoints WHERE task_id=?
      AND phase='mode3_checkpoint_accepted' ORDER BY rowid`).all(taskId) as any[];
    const acceptedOrdinal = Math.max(0, ...acceptedRows.map(row => Number(JSON.parse(row.metadata_json).ordinal) || 0));
    if (searchStage) {
      for (const checkpoint of plan.checkpoints) {
        const approval = this.store.db.prepare(`SELECT 1 FROM mode3_checkpoints WHERE task_id=? AND ordinal=?
          AND candidate_commit=? AND approved=1`).get(taskId, checkpoint.ordinal, task.candidateCommit);
        if (!approval) throw new Error('Mode 3 search resume requires all checkpoints approved for this candidate');
      }
    } else {
      const pending = plan.checkpoints[acceptedOrdinal];
      const rejected = pending && this.store.db.prepare(`SELECT 1 FROM mode3_checkpoints WHERE task_id=?
        AND ordinal=? AND candidate_commit=? AND approved=0`).get(taskId, pending.ordinal, task.candidateCommit);
      if (!pending || !rejected) throw new Error('Mode 3 checkpoint repair lacks a durable rejected review');
    }
    const explorationRow = this.store.db.prepare(`SELECT metadata_json FROM checkpoints WHERE task_id=?
      AND phase='mode3_exploration' ORDER BY rowid DESC LIMIT 1`).get(taskId) as any;
    if (!explorationRow) throw new Error('Mode 3 exploration missing');
    const exploration = JSON.parse(explorationRow.metadata_json).exploration as ExplorationResult[];
    const decision = this.store.routing(taskId).decision;
    const context: Mode3Context = { taskId, request, acceptanceCriteria: decision.acceptanceCriteria,
      artifactRefs: decision.artifactRefs };
    const ledger = new EnergyLedger(this.store, taskId); ledger.policy();
    const blindRoot = join(this.store.config.dataDir, 'blind', runId);
    const baselinePath = join(blindRoot, 'baseline'), artifactPath = join(blindRoot, 'tests');
    const profilePath = join(blindRoot, 'blind.sb');
    const sealed = this.store.db.prepare(`SELECT metadata_json FROM checkpoints WHERE task_id=?
      AND phase='mode3_baseline_sealed' ORDER BY rowid DESC LIMIT 1`).get(taskId) as any;
    if (!sealed || JSON.parse(sealed.metadata_json).baselineCommit !== planRow.baseline_commit ||
      !existsSync(baselinePath) || !existsSync(artifactPath) || !existsSync(profilePath))
      throw new Error('Mode 3 sealed baseline is missing or inconsistent');
    this.allTests(taskId);
    const candidateCanary = join(task.workspacePath, '.mode3-blind-canary');
    const allowedCanary = join(artifactPath, '.mode3-allowed-canary');
    if (existsSync(candidateCanary)) throw new Error('Mode 3 candidate canary path already exists');
    writeFileSync(candidateCanary, randomUUID(), { flag: 'wx' });
    writeFileSync(allowedCanary, 'baseline-visible');
    try { this.isolationProbe(profilePath, candidateCanary, allowedCanary); }
    finally { unlinkSync(candidateCanary); }
    this.baselinePath = baselinePath;
    const runs = this.store.db.prepare(`SELECT test_id,evidence_json FROM mode3_test_runs WHERE task_id=?
      AND candidate_commit=? ORDER BY rowid DESC`).all(taskId, task.candidateCommit) as any[];
    const seen = new Set<string>(), valid = new Set(this.allTests(taskId).map(test => test.id));
    const priorOutcomes: TestOutcome[] = [];
    for (const row of runs) {
      if (seen.has(row.test_id) || !valid.has(row.test_id)) continue;
      seen.add(row.test_id);
      const outcome = JSON.parse(row.evidence_json) as TestOutcome;
      if (outcome.testId !== row.test_id) throw new Error('persisted Mode 3 outcome identity mismatch');
      priorOutcomes.push(outcome);
    }
    const author = (nextRound: number, outcomes: TestOutcome[], guidance: string | null) => this.invoke(taskId, 'adversary',
      () => this.backend.authorTests({ ...context, baselinePath, artifactPath, isolationProfilePath: profilePath,
        round: nextRound, priorOutcomes: outcomes, energy: ledger.current(), continuationGuidance: guidance,
        playbook: [] }), projectId, runId);
    this.store.checkpoint(taskId, 'mode3_resuming', { round, candidateCommit: task.candidateCommit,
      energy: ledger.current(), stage: searchStage ? 'search' : 'checkpoint' });
    this.store.transition(taskId, 'AWAITING_USER', searchStage ? 'VERIFYING' : 'RUNNING');
    try {
      if (!searchStage) return await this.resumeCheckpoints({ taskId, runId, projectId, plan, ledger, round,
        priorOutcomes, workerGuidance: response.answer, author, artifactPath, workspacePath: task.workspacePath,
        context, lastReviewFindings: this.openReviewFindings(taskId), exploration, onStagnation,
        startOrdinal: acceptedOrdinal + 1 });
      return await this.searchLoop({ taskId, runId, projectId, plan, ledger, round, priorOutcomes,
        adversaryGuidance: response.answer, workerGuidance: response.answer, author, artifactPath,
        workspacePath: task.workspacePath, context, lastReviewFindings: this.openReviewFindings(taskId),
        exploration, onStagnation });
    } catch (error) {
      if (error instanceof UserInterruptionError) {
        const state=this.store.task(taskId).state;
        this.store.transition(taskId,state,'INTERRUPTED','user_interrupted');
        return this.store.run(runId);
      }
      if (error instanceof Mode3BudgetError || error instanceof ResourceAdmissionError)
        return this.pause(taskId, runId, 'budget_exhausted', error.message);
      const state = this.store.task(taskId).state;
      if (state === 'RUNNING' || state === 'VERIFYING') this.store.transition(taskId, state, 'FAILED', 'invalid_result');
      this.store.appendEvent(projectId, runId, taskId, 'run.error', 'engine', { message: String(error) });
      throw error;
    }
  }
  private async resumeCheckpoints(input: { taskId: string; runId: string; projectId: string;
    plan: Mode3Plan; ledger: EnergyLedger; round: number; priorOutcomes: TestOutcome[];
    workerGuidance: string | null; author: (round: number, priorOutcomes: TestOutcome[], guidance: string | null) =>
      Promise<{ result: AdversarialTest[]; invocationId: string }>;
    artifactPath: string; workspacePath: string; context: Mode3Context;
    lastReviewFindings: CheckpointReview['findings']; exploration: ExplorationResult[];
    onStagnation?: Mode3StagnationAdvice; startOrdinal: number }) {
    const { taskId, runId, projectId, plan, ledger, author, artifactPath, context, exploration, onStagnation } = input;
    let { round, priorOutcomes, workerGuidance, lastReviewFindings } = input;
    for (const checkpoint of plan.checkpoints.filter(c => c.ordinal >= input.startOrdinal)) {
      let approved = false;
      while (!approved) {
        round++;
        if (round > this.store.config.mode3MaxRounds)
          return this.pause(taskId, runId, 'budget_exhausted', 'Mode 3 resumed checkpoint budget exhausted');
        this.store.checkpoint(taskId, 'mode3_checkpoint_repair_round', { ordinal: checkpoint.ordinal, round });
        const workerResult = await this.invoke(taskId, 'worker', () => this.backend.implementCheckpoint({ ...context,
          workspacePath: input.workspacePath, checkpoint, exploration, findings: lastReviewFindings, round,
          continuationGuidance: workerGuidance }), projectId, runId);
        workerGuidance = null;
        const worker = validateWorkerReport(workerResult.result);
        if (worker.turnStatus !== 'completed' || !worker.complete || !worker.satisfactory || worker.blocker !== null || !worker.checks.length)
          return this.pause(taskId, runId, 'worker_blocked', 'Mode 3 resumed worker could not complete checkpoint');
        const commit = this.commitCandidate(input.workspacePath, taskId, checkpoint.ordinal, round);
        this.store.transition(taskId, 'RUNNING', 'VERIFYING');
        const final = checkpoint === plan.checkpoints.at(-1);
        const outcomes = await this.runTests(taskId, input.workspacePath, commit, this.allTests(taskId), checkpoint,
          final, runId, round);
        priorOutcomes = outcomes;
        const snapshot = join(this.store.config.dataDir, 'mode3-review-snapshots', runId, String(round));
        mkdirSync(join(this.store.config.dataDir, 'mode3-review-snapshots', runId), { recursive: true });
        git(input.workspacePath, 'worktree', 'add', '--detach', snapshot, commit);
        await new HandoffService(this.store).recycleMode3RoleIfNeeded(taskId, 'reviewer', snapshot, this.backend);
        const reviewerResult = await this.invoke(taskId, 'reviewer', () => this.backend.reviewCheckpoint({ ...context,
          snapshotPath: snapshot, candidateCommit: commit, checkpoint, tests: this.allTests(taskId), outcomes,
          previousFindings: lastReviewFindings, round }), projectId, runId);
        const review = validateCheckpointReview(reviewerResult.result, commit);
        const verdict = this.recordReview(taskId, checkpoint, commit, reviewerResult.invocationId,
          review, outcomes, ledger);
        const invalidIds = new Set((review.invalidTests ?? [])
          .filter(t => outcomes.some(o => o.testId === t.testId && ['fail','error'].includes(o.outcome)))
          .map(t => t.testId));
        priorOutcomes = outcomes.map(o => invalidIds.has(o.testId) ?
          { ...o, outcome: 'invalid' as const, summary: 'independent reviewer invalidated the test expectation' } : o);
        lastReviewFindings = this.openReviewFindings(taskId);
        approved = verdict.approved;
        let progress = verdict.progress;
        if (approved && checkpoint.ordinal > 1) {
          const rechecked = await this.revalidateEarlier({ taskId, projectId, runId, context,
            checkpoints: plan.checkpoints, throughOrdinal: checkpoint.ordinal, candidateCommit: commit,
            snapshotPath: snapshot, workspacePath: input.workspacePath, ledger, round, findings: lastReviewFindings });
          approved = rechecked.approved; lastReviewFindings = rechecked.findings; progress ||= rechecked.progress;
        }
        if (!approved) {
          const counter = this.store.incrementCounter(taskId, `checkpoint-${checkpoint.ordinal}`, progress,
            progress ? null : 'no_progress');
          if (counter.noProgressCount >= this.store.config.noProgressThreshold)
            workerGuidance = await this.stagnationGuidance(taskId, `checkpoint-${checkpoint.ordinal}`,
              ledger, outcomes, onStagnation);
          if (counter.noProgressCount >= this.store.config.noProgressThreshold && !workerGuidance)
            return this.pause(taskId, runId, 'verification_stalled', 'Resumed checkpoint review stalled');
          this.store.transition(taskId, 'VERIFYING', 'RUNNING', 'review_rejected');
        }
      }
      this.store.checkpoint(taskId, 'mode3_checkpoint_accepted', { ordinal: checkpoint.ordinal,
        candidateCommit: this.store.task(taskId).candidateCommit });
      if (checkpoint !== plan.checkpoints.at(-1)) {
        await new HandoffService(this.store).recycleWorkerIfNeeded(taskId, input.workspacePath, this.backend);
        this.store.transition(taskId, 'VERIFYING', 'RUNNING');
      }
    }
    return await this.searchLoop({ taskId, runId, projectId, plan, ledger, round, priorOutcomes,
      adversaryGuidance: null, workerGuidance, author, artifactPath, workspacePath: input.workspacePath,
      context, lastReviewFindings, exploration, onStagnation });
  }
  private async searchLoop(input: { taskId: string; runId: string; projectId: string;
    plan: Mode3Plan; ledger: EnergyLedger; round: number; priorOutcomes: TestOutcome[];
    adversaryGuidance: string | null; workerGuidance: string | null;
    author: (round: number, priorOutcomes: TestOutcome[], guidance: string | null) =>
      Promise<{ result: AdversarialTest[]; invocationId: string }>;
    artifactPath: string; workspacePath: string; context: Mode3Context;
    lastReviewFindings: CheckpointReview['findings']; exploration: ExplorationResult[];
    onStagnation?: Mode3StagnationAdvice }) {
    const { taskId, runId, projectId, plan, ledger, author, artifactPath, context, exploration, onStagnation } = input;
    const workspace = { path: input.workspacePath };
    let { round, priorOutcomes, adversaryGuidance, workerGuidance, lastReviewFindings } = input;
    const finalCheckpoint = plan.checkpoints.at(-1)!;
    while (ledger.current() >= ledger.policy().exhaustedBelow || ledger.openDefects().length ||
      !this.finalCoverageSatisfied(taskId, this.store.task(taskId).candidateCommit!)) {
      round++;
      this.store.checkpoint(taskId, 'mode3_search_round', { round });
      if (round > this.store.config.mode3MaxRounds) return this.pause(taskId, runId, 'budget_exhausted', 'Mode 3 search budget exhausted');
      await new HandoffService(this.store).recycleMode3RoleIfNeeded(taskId, 'adversary', this.baselinePath!, this.backend);
      const authoredTests = validateTests((await author(round, priorOutcomes, adversaryGuidance)).result);
      const checked = await this.portableTests(taskId, authoredTests);
      const nextTests = checked.accepted;
      adversaryGuidance = checked.rejected.length ?
        `Rewrite rejected tests for the candidate sandbox: ${checked.rejected.map(item =>
          `${item.testId}: ${item.reason}`).join('; ')}.` : null;
      const priorCount = this.allTests(taskId).length;
      this.registerTests(taskId, nextTests, artifactPath);
      if (this.allTests(taskId).length === priorCount) {
        this.store.incrementCounter(taskId, 'adversarial', false, 'no_progress');
        if (authoredTests.length === 0 && onStagnation) {
          adversaryGuidance = await this.stagnationGuidance(taskId, 'adversarial', ledger, priorOutcomes, onStagnation);
          if (adversaryGuidance) continue;
        }
        const commit = this.store.task(taskId).candidateCommit!;
        if (authoredTests.length === 0 && this.exhaustedSearchSatisfied(taskId, commit, ledger)) {
          this.store.checkpoint(taskId, 'mode3_search_exhausted', { commit, energy: ledger.current(),
            reason: 'blind tester reported no further useful tests; final evidence passed' });
          this.store.transition(taskId, 'VERIFYING', 'SATISFIED', 'mode3_completed');
          return this.store.run(runId);
        }
        if (checked.rejected.length) {
          continue;
        }
        adversaryGuidance = authoredTests.length === 0 && onStagnation ? null :
          await this.stagnationGuidance(taskId, 'adversarial', ledger, priorOutcomes, onStagnation);
        if (!adversaryGuidance)
          return this.pause(taskId, runId, 'verification_stalled', 'Blind tester produced no new tests while energy remained');
        continue;
      }
      const commit = this.store.task(taskId).candidateCommit!;
      const outcomes = await this.runTests(taskId, workspace.path, commit, nextTests, finalCheckpoint, true, runId, round);
      priorOutcomes = outcomes;
      const snapshot = join(this.store.config.dataDir, 'mode3-review-snapshots', runId, String(round));
      git(workspace.path, 'worktree', 'add', '--detach', snapshot, commit);
      await new HandoffService(this.store).recycleMode3RoleIfNeeded(taskId, 'reviewer', snapshot, this.backend);
      const reviewerResult = await this.invoke(taskId, 'reviewer', () => this.backend.reviewCheckpoint({ ...context,
        snapshotPath: snapshot, candidateCommit: commit, checkpoint: finalCheckpoint, tests: nextTests, outcomes,
        previousFindings: lastReviewFindings, round }), projectId, runId);
      const review = validateCheckpointReview(reviewerResult.result, commit);
      const verdict = this.recordReview(taskId, finalCheckpoint, commit, reviewerResult.invocationId, review, outcomes, ledger);
      const invalidIds = new Set((review.invalidTests ?? [])
        .filter(t => outcomes.some(o => o.testId === t.testId && ['fail','error'].includes(o.outcome))).map(t => t.testId));
      priorOutcomes = outcomes.map(o => invalidIds.has(o.testId) ?
        { ...o, outcome: 'invalid' as const, summary: 'independent reviewer invalidated the test expectation' } : o);
      lastReviewFindings = this.openReviewFindings(taskId);
      const counter = this.store.incrementCounter(taskId, 'adversarial', verdict.progress, verdict.progress ? null : 'no_progress');
      if (!verdict.approved) {
        this.store.transition(taskId, 'VERIFYING', 'RUNNING', 'review_rejected');
        let repaired = false;
        while (!repaired) {
          round++;
          this.store.checkpoint(taskId, 'mode3_search_round', { round, phase: 'repair' });
          if (round > this.store.config.mode3MaxRounds) return this.pause(taskId, runId, 'budget_exhausted', 'Mode 3 repair budget exhausted');
          const workerResult = await this.invoke(taskId, 'worker', () => this.backend.implementCheckpoint({ ...context,
            workspacePath: workspace.path, checkpoint: finalCheckpoint, exploration, findings: lastReviewFindings, round,
            continuationGuidance: workerGuidance }), projectId, runId);
          workerGuidance = null;
          const worker = validateWorkerReport(workerResult.result);
          if (worker.turnStatus !== 'completed' || !worker.complete || !worker.satisfactory || worker.blocker !== null || !worker.checks.length)
            return this.pause(taskId, runId, 'worker_blocked', 'Mode 3 worker could not repair adversarial finding');
          const repairedCommit = this.commitCandidate(workspace.path, taskId, finalCheckpoint.ordinal, round);
          this.store.transition(taskId, 'RUNNING', 'VERIFYING');
          const repairedOutcomes = await this.runTests(taskId, workspace.path, repairedCommit, this.allTests(taskId), finalCheckpoint, true, runId, round);
          priorOutcomes = repairedOutcomes;
          const repairedSnapshot = join(this.store.config.dataDir, 'mode3-review-snapshots', runId, String(round));
          git(workspace.path, 'worktree', 'add', '--detach', repairedSnapshot, repairedCommit);
          await new HandoffService(this.store).recycleMode3RoleIfNeeded(taskId, 'reviewer', repairedSnapshot, this.backend);
          const repairedReviewResult = await this.invoke(taskId, 'reviewer', () => this.backend.reviewCheckpoint({ ...context,
            snapshotPath: repairedSnapshot, candidateCommit: repairedCommit, checkpoint: finalCheckpoint,
            tests: this.allTests(taskId), outcomes: repairedOutcomes, previousFindings: lastReviewFindings, round }), projectId, runId);
          const repairedReview = validateCheckpointReview(repairedReviewResult.result, repairedCommit);
          const repairedVerdict = this.recordReview(taskId, finalCheckpoint, repairedCommit,
            repairedReviewResult.invocationId, repairedReview, repairedOutcomes, ledger);
          lastReviewFindings = this.openReviewFindings(taskId);
          repaired = repairedVerdict.approved;
          let repairProgress = repairedVerdict.progress;
          if (repaired && finalCheckpoint.ordinal > 1) {
            const rechecked = await this.revalidateEarlier({ taskId, projectId, runId, context,
              checkpoints: plan.checkpoints, throughOrdinal: finalCheckpoint.ordinal,
              candidateCommit: repairedCommit, snapshotPath: repairedSnapshot, workspacePath: workspace.path,
              ledger, round, findings: lastReviewFindings });
            repaired = rechecked.approved; lastReviewFindings = rechecked.findings; repairProgress ||= rechecked.progress;
          }
          if (!repaired) {
            const repairCounter = this.store.incrementCounter(taskId, 'adversarial-repair', repairProgress,
              repairProgress ? null : 'no_progress');
            if (repairCounter.noProgressCount >= this.store.config.noProgressThreshold)
              workerGuidance = await this.stagnationGuidance(taskId, 'adversarial-repair', ledger, repairedOutcomes, onStagnation);
            if (repairCounter.noProgressCount >= this.store.config.noProgressThreshold && !workerGuidance)
              return this.pause(taskId, runId, 'verification_stalled', 'Adversarial repair repeated without new evidence');
            this.store.transition(taskId, 'VERIFYING', 'RUNNING', 'review_rejected');
          }
        }
      }
      if (counter.noProgressCount >= this.store.config.noProgressThreshold && ledger.current() >= ledger.policy().exhaustedBelow) {
        adversaryGuidance = await this.stagnationGuidance(taskId, 'adversarial', ledger, priorOutcomes, onStagnation);
        if (!adversaryGuidance)
          return this.pause(taskId, runId, 'verification_stalled', 'Repeated adversarial rounds yielded no useful evidence');
      }
    }
    this.store.transition(taskId, 'VERIFYING', 'SATISFIED', 'mode3_completed');
    return this.store.run(runId);
  }
  private pause(taskId: string, runId: string, reason: 'budget_exhausted' | 'verification_stalled' | 'worker_blocked', message: string) {
    this.store.requestUser(taskId, message);
    const state = this.store.task(taskId).state;
    this.store.transition(taskId, state, 'AWAITING_USER', reason);
    return this.store.run(runId);
  }
}

function requireText(path: string) { return readFileSync(path, 'utf8'); }
