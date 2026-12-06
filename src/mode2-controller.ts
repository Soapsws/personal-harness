import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { candidateFingerprint } from './mode1.ts';
import { validateMode2WorkerReport, validateReviewReport, type Finding, type Mode2Backend } from './mode2.ts';
import { chooseMode, validateDecision, type Mode, type RoutingPolicy } from './router.ts';
import { Store } from './store.ts';
import { WorkspaceManager } from './workspace.ts';
import { contextPackage, recordWorkerFeedback, workerArtifactPackage } from './context-broker.ts';
import { ResourceAdmissionError, ResourceService } from './resources.ts';
import type { TaskState } from './core.ts';
import { ContextRequests } from './context-requests.ts';
import { HandoffService } from './handoff.ts';
import { UserInterruptionError } from './spike.ts';

function git(path: string, ...args: string[]) {
  return execFileSync('git', ['-C', path, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
export type StagnationAdvice = (evidence: {
  taskId: string; openFindings: Finding[]; retryCount: number; noProgressCount: number;
  remainingContinuations: number;
}) => Promise<{ action: 'continue'; guidance: string } | { action: 'pause' }>;

export class Mode2Controller {
  readonly store: Store;
  readonly backend: Mode2Backend;
  private readonly workspaces: WorkspaceManager;
  constructor(store: Store, backend: Mode2Backend) {
    this.store = store; this.backend = backend;
    this.workspaces = new WorkspaceManager(store.config.dataDir);
  }
  private captureTelemetry(projectId: string, runId: string, taskId: string, invocationId: string) {
    const sample = this.backend.drainTelemetry?.();
    if (!sample) return;
    if (sample.sessionId) this.store.setInvocationSession(invocationId, sample.sessionId);
    const coalesced: Record<string, number> = {};
    for (const event of sample.events) {
      if (event.method === 'item/agentMessage/delta' || event.method === 'mcpServer/startupStatus/updated')
        coalesced[event.method] = (coalesced[event.method] ?? 0) + 1;
      else this.store.appendEvent(projectId, runId, taskId, 'backend.event', 'codex', event);
    }
    if (Object.keys(coalesced).length) this.store.appendEvent(projectId, runId, taskId, 'backend.event_counts', 'codex', coalesced);
    for (const tokens of sample.tokenSamples) this.store.recordResourceSample(runId, { kind: 'thread_token_usage', ...tokens });
  }
  private snapshot(workspace: string, runId: string, round: number, commit: string) {
    const root = join(this.store.config.dataDir, 'review-snapshots', runId);
    mkdirSync(root, { recursive: true });
    const path = join(root, String(round));
    git(workspace, 'worktree', 'add', '--detach', path, commit);
    if (git(path, 'rev-parse', 'HEAD') !== commit) throw new Error('review snapshot commit mismatch');
    return path;
  }
  private commitCandidate(workspace: string, runId: string, round: number, report: Record<string, unknown>,
    verificationOnly = false) {
    const fingerprint = candidateFingerprint(workspace);
    if (!fingerprint.hasChanges) {
      if (!verificationOnly) throw new Error('worker produced no candidate changes');
      const commit = git(workspace, 'rev-parse', 'HEAD');
      this.store.checkpoint(report.taskId as string, 'candidate_pending',
        { round, fingerprint, report, verificationOnly: true });
      return { commit, fingerprint };
    }
    this.store.checkpoint(report.taskId as string, 'candidate_pending', { round, fingerprint, report });
    git(workspace, 'add', '-A');
    git(workspace, '-c', 'user.name=Personal Harness', '-c', 'user.email=personal-harness@local.invalid',
      'commit', '-qm', `Mode 2 candidate ${runId} round ${round}`);
    const commit = git(workspace, 'rev-parse', 'HEAD');
    if (git(workspace, 'status', '--porcelain')) throw new Error('candidate worktree is not clean');
    return { commit, fingerprint };
  }

  async run(projectId: string, request: string, key: string, ownerOverride?: Mode, onStagnation?: StagnationAdvice,
    baseCommit?: string, minimumMode?: Mode, verificationOnly = false) {
    const created = this.store.createRun(projectId, request, key, 'mode2');
    if (created.reused) return this.store.run(created.runId);
    const { runId, taskId } = created;
    let invocationId: string | null = null;
    try {
      this.store.transition(taskId, 'CREATED', 'ROUTING');
      await this.admitTurn(runId, taskId, 'context');
      invocationId = this.store.recordInvocation(taskId, 'context', 'mode2', 'running');
      const rawDecision = await this.backend.classify({ taskId, request, projectPath: this.store.projectPath(projectId),
        ...contextPackage(this.store, projectId, taskId, request) });
      this.captureTelemetry(projectId, runId, taskId, invocationId);
      this.store.finishInvocation(invocationId, 'completed'); invocationId = null;
      const decision = validateDecision(rawDecision, taskId, ref => this.store.validArtifact(projectId, ref));
      this.store.appendEvent(projectId, runId, taskId, 'routing.proposed', 'engine', { decision });
      if (decision.dependencies.length) throw new Error('root Mode 2 routing cannot declare dependencies');
      const policy: RoutingPolicy = { version: 'pilot-v1', margin: this.store.config.routingMargin };
      const selection = chooseMode(decision, policy, ownerOverride, minimumMode);
      this.store.saveRouting(taskId, decision, selection, ownerOverride ?? null);
      this.store.transition(taskId, 'ROUTING', 'READY');
      if (selection.selectedMode !== 2) {
        this.store.requestUser(taskId, `Selected Mode ${selection.selectedMode}; this Mode 2 entry point will not transfer an active task.`);
        this.store.transition(taskId, 'READY', 'AWAITING_USER', 'mode_not_implemented');
        return this.store.run(runId);
      }
      const workspace = this.workspaces.create(this.store.projectPath(projectId), runId, baseCommit);
      this.store.setWorkspace(taskId, workspace.path);
      this.store.checkpoint(taskId, 'workspace_ready', { baseCommit: workspace.baseCommit, branch: workspace.branch });
      this.store.transition(taskId, 'READY', 'RUNNING', 'started');
      let round = 1, previousSignature: string | null = null, guidance: string | null = null;
      while (true) {
        const openBefore = this.store.openFindings(taskId);
        await this.admitTurn(runId, taskId, 'worker');
        const workerArtifacts = workerArtifactPackage(this.store, projectId, taskId, request);
        invocationId = this.store.recordInvocation(taskId, 'worker', 'mode2', 'running');
        const rawWorker = await this.backend.implementMode2({ taskId, request, workspacePath: workspace.path,
          acceptanceCriteria: decision.acceptanceCriteria, artifactRefs: decision.artifactRefs,
          round, openFindings: openBefore, continuationGuidance: guidance,
          retrievedArtifacts: workerArtifacts.retrievedArtifacts });
        this.captureTelemetry(projectId, runId, taskId, invocationId);
        const worker = validateMode2WorkerReport(rawWorker);
        recordWorkerFeedback(this.store, projectId, taskId, workerArtifacts.query, worker.artifactFeedback);
        this.store.finishInvocation(invocationId, worker.turnStatus); invocationId = null;
        if (worker.turnStatus === 'completed' && worker.contextRequests?.length) {
          if (worker.complete || candidateFingerprint(workspace.path).hasChanges)
            throw new Error('Mode 2 context request must precede worker edits and completion');
          const resolved = await this.resolveWorkerContext(taskId, projectId, runId, request,
            decision.artifactRefs, worker.contextRequests);
          const counter = this.store.incrementCounter(taskId, 'context', resolved.newEvidence,
            resolved.newEvidence ? null : 'no_progress');
          if (counter.retryCount >= this.store.config.maxRetries ||
            counter.noProgressCount >= this.store.config.noProgressThreshold) {
            this.store.requestUser(taskId, 'Mode 2 worker repeated a context request without new usable evidence.');
            this.store.transition(taskId, 'RUNNING', 'AWAITING_USER', 'no_progress');
            return this.store.run(runId);
          }
          guidance = resolved.guidance; round++;
          continue;
        }
        if (worker.turnStatus !== 'completed' || !worker.complete || !worker.satisfactory || worker.blocker !== null || !worker.checks.length) {
          this.store.checkpoint(taskId, 'worker_blocked', { round, worker });
          this.store.transition(taskId, 'RUNNING', 'FAILED', 'worker_blocked');
          return this.store.run(runId);
        }
        const { commit, fingerprint } = this.commitCandidate(workspace.path, runId, round, { ...worker, taskId }, verificationOnly);
        this.store.setCandidateCommit(taskId, commit);
        this.store.recordMode2WorkerEvidence(taskId, commit, { worker, fingerprint });
        this.store.transition(taskId, 'RUNNING', 'VERIFYING');
        const snapshot = this.snapshot(workspace.path, runId, round, commit);
        await this.admitTurn(runId, taskId, 'reviewer');
        invocationId = this.store.recordInvocation(taskId, 'reviewer', 'mode2', 'running');
        const rawReview = await this.backend.reviewMode2({ taskId, request, candidateCommit: commit,
          snapshotPath: snapshot, acceptanceCriteria: decision.acceptanceCriteria,
          artifactRefs: decision.artifactRefs, openFindings: openBefore, round });
        this.captureTelemetry(projectId, runId, taskId, invocationId);
        const review = validateReviewReport(rawReview, commit);
        const reviewerInvocationId = invocationId;
        this.store.finishInvocation(invocationId, review.turnStatus); invocationId = null;
        if (review.turnStatus !== 'completed') {
          this.store.transition(taskId, 'VERIFYING', 'FAILED', 'invalid_result');
          return this.store.run(runId);
        }
        const verdict = this.store.recordReview(taskId, commit, reviewerInvocationId, review);
        this.store.checkpoint(taskId, 'review_round', { round, candidateCommit: commit, effectiveApproved: verdict.effectiveApproved,
          openFindingIds: verdict.open.map(f => f.id), signature: verdict.signature });
        if (verdict.effectiveApproved) {
          this.store.transition(taskId, 'VERIFYING', 'SATISFIED', 'mode2_completed');
          return this.store.run(runId);
        }
        if (previousSignature !== null) {
          const counter = this.store.incrementCounter(taskId, 'repair', previousSignature !== verdict.signature,
            previousSignature === verdict.signature ? 'no_progress' : null);
          if (counter.retryCount >= this.store.config.maxRetries) {
            this.store.requestUser(taskId, `Mode 2 repair limit reached with ${verdict.open.length} open findings.`);
            this.store.transition(taskId, 'VERIFYING', 'AWAITING_USER', 'retry_limit');
            return this.store.run(runId);
          }
          if (counter.noProgressCount >= this.store.config.noProgressThreshold) {
            const remaining = this.store.config.maxStagnationContinuations - counter.continuationCount;
            const advice = remaining > 0 ? await onStagnation?.({ taskId, openFindings: verdict.open,
              retryCount: counter.retryCount, noProgressCount: counter.noProgressCount, remainingContinuations: remaining }) : undefined;
            if (advice?.action !== 'continue' || !advice.guidance.trim()) {
              this.store.requestUser(taskId, 'Mode 2 repair rounds repeated the same unresolved findings and check outcomes; a different approach or owner decision is needed.');
              this.store.transition(taskId, 'VERIFYING', 'AWAITING_USER', 'no_progress');
              return this.store.run(runId);
            }
            this.store.grantContinuation(taskId, 'repair');
            guidance = advice.guidance;
          } else guidance = null;
        }
        previousSignature = verdict.signature;
        await new HandoffService(this.store).recycleWorkerIfNeeded(taskId, workspace.path, this.backend);
        this.store.transition(taskId, 'VERIFYING', 'RUNNING', 'review_rejected');
        round++;
      }
    } catch (error) {
      if (invocationId) this.store.finishInvocation(invocationId,error instanceof UserInterruptionError?'interrupted':'failed');
      const state = this.store.task(taskId).state;
      if (error instanceof UserInterruptionError) {
        this.store.transition(taskId,state,'INTERRUPTED','user_interrupted');
        return this.store.run(runId);
      }
      if (error instanceof ResourceAdmissionError) return this.resourcePause(taskId, runId, state, error);
      if (state === 'CREATED' || state === 'ROUTING' || state === 'READY' || state === 'RUNNING' || state === 'VERIFYING')
        this.store.transition(taskId, state, 'FAILED', 'invalid_result');
      this.store.appendEvent(projectId, runId, taskId, 'run.error', 'engine', { message: String(error) });
      throw error;
    }
  }

  async resume(runId: string, onStagnation?: StagnationAdvice) {
    const run = this.store.run(runId), projectId = run.projectId, request = run.originalRequest;
    const task = run.tasks[0], taskId = task.id;
    if (task.phase !== 'mode2' || task.state !== 'AWAITING_USER' || task.selectedMode !== 2 || !task.workspacePath)
      throw new Error('Mode 2 resume requires a paused, routed task with a workspace');
    const response = this.store.db.prepare(`SELECT answer,resume_state,status FROM human_requests WHERE task_id=?
      ORDER BY rowid DESC LIMIT 1`).get(taskId) as any;
    if (!response || response.status !== 'answered' || !['RUNNING','VERIFYING'].includes(response.resume_state))
      throw new Error('Mode 2 resume requires an answer to the current pause');
    if (this.store.db.prepare("SELECT 1 FROM invocations WHERE task_id=? AND status='running'").get(taskId))
      throw new Error('uncertain active invocation prevents resume');
    if (git(task.workspacePath, 'status', '--porcelain')) throw new Error('dirty workspace requires reconciliation before resume');
    if (task.candidateCommit && git(task.workspacePath, 'rev-parse', 'HEAD') !== task.candidateCommit)
      throw new Error('workspace candidate differs from persisted commit');
    const decision = this.store.routing(taskId).decision;
    const lastRound = this.store.db.prepare(`SELECT round,signature FROM review_rounds WHERE task_id=?
      ORDER BY round DESC LIMIT 1`).get(taskId) as { round: number; signature: string } | undefined;
    const blockedRound = this.store.db.prepare(`SELECT metadata_json FROM checkpoints WHERE task_id=?
      AND phase='worker_blocked' ORDER BY rowid DESC LIMIT 1`).get(taskId) as { metadata_json: string } | undefined;
    let round = Math.max(lastRound?.round ?? 0, blockedRound ? JSON.parse(blockedRound.metadata_json).round : 0) + 1;
    let previousSignature: string | null = lastRound?.signature ?? null;
    let guidance: string | null = response.answer;
    this.store.checkpoint(taskId, 'mode2_resuming', { round, priorCandidate: task.candidateCommit });
    this.store.transition(taskId, 'AWAITING_USER', 'RUNNING');
    let invocationId: string | null = null;
    try {
      while (true) {
        const openBefore = this.store.openFindings(taskId);
        await this.admitTurn(runId, taskId, 'worker');
        const workerArtifacts = workerArtifactPackage(this.store, projectId, taskId, request);
        invocationId = this.store.recordInvocation(taskId, 'worker', 'mode2', 'running');
        const rawWorker = await this.backend.implementMode2({ taskId, request, workspacePath: task.workspacePath,
          acceptanceCriteria: decision.acceptanceCriteria, artifactRefs: decision.artifactRefs,
          round, openFindings: openBefore, continuationGuidance: guidance,
          retrievedArtifacts: workerArtifacts.retrievedArtifacts });
        this.captureTelemetry(projectId, runId, taskId, invocationId);
        const worker = validateMode2WorkerReport(rawWorker);
        recordWorkerFeedback(this.store, projectId, taskId, workerArtifacts.query, worker.artifactFeedback);
        this.store.finishInvocation(invocationId, worker.turnStatus); invocationId = null;
        if (worker.turnStatus === 'completed' && worker.contextRequests?.length) {
          if (worker.complete || candidateFingerprint(task.workspacePath).hasChanges)
            throw new Error('Mode 2 context request must precede worker edits and completion');
          const resolved = await this.resolveWorkerContext(taskId, projectId, runId, request,
            decision.artifactRefs, worker.contextRequests);
          const counter = this.store.incrementCounter(taskId, 'context', resolved.newEvidence,
            resolved.newEvidence ? null : 'no_progress');
          if (counter.retryCount >= this.store.config.maxRetries ||
            counter.noProgressCount >= this.store.config.noProgressThreshold) {
            this.store.requestUser(taskId, 'Mode 2 worker repeated a context request without new usable evidence.');
            this.store.transition(taskId, 'RUNNING', 'AWAITING_USER', 'no_progress');
            return this.store.run(runId);
          }
          guidance = resolved.guidance; round++;
          continue;
        }
        if (worker.turnStatus !== 'completed' || !worker.complete || !worker.satisfactory || worker.blocker !== null || !worker.checks.length) {
          this.store.checkpoint(taskId, 'worker_blocked', { round, worker });
          this.store.transition(taskId, 'RUNNING', 'FAILED', 'worker_blocked');
          return this.store.run(runId);
        }
        const { commit, fingerprint } = this.commitCandidate(task.workspacePath, runId, round, { ...worker, taskId });
        this.store.setCandidateCommit(taskId, commit);
        this.store.recordMode2WorkerEvidence(taskId, commit, { worker, fingerprint });
        this.store.transition(taskId, 'RUNNING', 'VERIFYING');
        const snapshot = this.snapshot(task.workspacePath, runId, round, commit);
        await this.admitTurn(runId, taskId, 'reviewer');
        invocationId = this.store.recordInvocation(taskId, 'reviewer', 'mode2', 'running');
        const rawReview = await this.backend.reviewMode2({ taskId, request, candidateCommit: commit,
          snapshotPath: snapshot, acceptanceCriteria: decision.acceptanceCriteria,
          artifactRefs: decision.artifactRefs, openFindings: openBefore, round });
        this.captureTelemetry(projectId, runId, taskId, invocationId);
        const review = validateReviewReport(rawReview, commit), reviewerInvocationId = invocationId;
        this.store.finishInvocation(invocationId, review.turnStatus); invocationId = null;
        if (review.turnStatus !== 'completed') throw new Error('Mode 2 resumed reviewer did not complete');
        const verdict = this.store.recordReview(taskId, commit, reviewerInvocationId, review);
        this.store.checkpoint(taskId, 'review_round', { round, candidateCommit: commit,
          effectiveApproved: verdict.effectiveApproved, openFindingIds: verdict.open.map(f => f.id), signature: verdict.signature });
        if (verdict.effectiveApproved) {
          this.store.transition(taskId, 'VERIFYING', 'SATISFIED', 'mode2_completed');
          return this.store.run(runId);
        }
        const counter = this.store.incrementCounter(taskId, 'repair', previousSignature !== verdict.signature,
          previousSignature === verdict.signature ? 'no_progress' : null);
        if (counter.retryCount >= this.store.config.maxRetries || counter.noProgressCount >= this.store.config.noProgressThreshold) {
          const advice = counter.noProgressCount >= this.store.config.noProgressThreshold ?
            await onStagnation?.({ taskId, openFindings: verdict.open, retryCount: counter.retryCount,
              noProgressCount: counter.noProgressCount,
              remainingContinuations: this.store.config.maxStagnationContinuations - counter.continuationCount }) : undefined;
          if (!advice || advice.action !== 'continue' || !advice.guidance.trim() ||
            counter.retryCount >= this.store.config.maxRetries) {
            this.store.requestUser(taskId, 'Mode 2 resumed repair still has unresolved findings or exhausted budget.');
            this.store.transition(taskId, 'VERIFYING', 'AWAITING_USER',
              counter.retryCount >= this.store.config.maxRetries ? 'retry_limit' : 'no_progress');
            return this.store.run(runId);
          }
          this.store.grantContinuation(taskId, 'repair'); guidance = advice.guidance;
        } else guidance = null;
        previousSignature = verdict.signature;
        await new HandoffService(this.store).recycleWorkerIfNeeded(taskId, task.workspacePath, this.backend);
        this.store.transition(taskId, 'VERIFYING', 'RUNNING', 'review_rejected');
        round++;
      }
    } catch (error) {
      if (invocationId) this.store.finishInvocation(invocationId,error instanceof UserInterruptionError?'interrupted':'failed');
      const state = this.store.task(taskId).state;
      if (error instanceof UserInterruptionError) {
        this.store.transition(taskId,state,'INTERRUPTED','user_interrupted');
        return this.store.run(runId);
      }
      if (error instanceof ResourceAdmissionError) return this.resourcePause(taskId, runId, state, error);
      if (state === 'RUNNING' || state === 'VERIFYING') this.store.transition(taskId, state, 'FAILED', 'invalid_result');
      this.store.appendEvent(projectId, runId, taskId, 'mode2.resume_error', 'engine', { message: String(error) });
      throw error;
    }
  }
  private admitTurn(runId: string, taskId: string, role: string) {
    return new ResourceService(this.store).admitTurn(runId, taskId, role, this.backend.readQuota?.bind(this.backend));
  }
  private async resolveWorkerContext(taskId: string, projectId: string, runId: string, request: string,
    artifactRefs: Array<{ id: string; version: number }>, queries: string[]) {
    const contexts = new ContextRequests(this.store), results: Array<{ query: string; status: string; result: string | null }> = [];
    let newEvidence = false;
    for (const query of queries) {
      let item = contexts.request(taskId, query, { artifactRefs, sourceAvailability: ['project-local'] });
      if (item.status === 'pending') {
        await this.admitTurn(runId, taskId, 'context');
        const invocationId = this.store.recordInvocation(taskId, 'context', 'mode2', 'running');
        try {
          const response = this.backend.resolveContext ? await this.backend.resolveContext({ taskId, query,
            projectPath: this.store.projectPath(projectId), request, artifactRefs }) :
            { status: 'unavailable' as const, answer: 'context resolver unavailable', provenance: [] };
          this.captureTelemetry(projectId, runId, taskId, invocationId);
          if (!['available','unavailable'].includes(response.status) || typeof response.answer !== 'string' ||
            !response.answer.trim() || !Array.isArray(response.provenance) ||
            response.provenance.some(p => typeof p !== 'string' || !p.trim()) ||
            (response.status === 'available' && !response.provenance.length))
            throw new Error('malformed context answer');
          item = contexts.complete(item.id, response.status,
            JSON.stringify({ answer: response.answer, provenance: response.provenance }));
          this.store.finishInvocation(invocationId, 'completed');
          if (response.status === 'available') newEvidence = true;
        } catch (error) { this.store.finishInvocation(invocationId,error instanceof UserInterruptionError?'interrupted':'failed'); throw error; }
      }
      results.push({ query, status: item.status, result: item.result });
    }
    return { newEvidence, guidance: `Context answers (verified scope): ${JSON.stringify(results).slice(0, 3000)}` };
  }
  private resourcePause(taskId: string, runId: string, state: TaskState,
    error: ResourceAdmissionError) {
    this.store.requestUser(taskId, `Mode 2 resource admission paused: ${error.message}`);
    this.store.transition(taskId, state, 'AWAITING_USER', 'budget_exhausted');
    return this.store.run(runId);
  }
}
