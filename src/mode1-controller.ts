import { execFileSync } from 'node:child_process';
import { chooseMode, validateDecision, type Mode, type RoutingPolicy } from './router.ts';
import { candidateFingerprint, validateWorkerReport, type ModeAgentBackend } from './mode1.ts';
import { Store } from './store.ts';
import { WorkspaceManager } from './workspace.ts';
import { contextPackage, recordWorkerFeedback, workerArtifactPackage } from './context-broker.ts';
import { ResourceAdmissionError, ResourceService } from './resources.ts';
import { UserInterruptionError } from './spike.ts';

function git(path: string, ...args: string[]) {
  return execFileSync('git', ['-C', path, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export class Mode1Controller {
  private readonly workspaces: WorkspaceManager;
  readonly store: Store;
  readonly backend: ModeAgentBackend;
  constructor(store: Store, backend: ModeAgentBackend) {
    this.store = store;
    this.backend = backend;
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

  async run(projectId: string, request: string, key: string, ownerOverride?: Mode, baseCommit?: string,
    minimumMode?: Mode) {
    const created = this.store.createRun(projectId, request, key, 'mode1');
    if (created.reused) return this.store.run(created.runId);
    const { runId, taskId } = created;
    let invocationId: string | null = null;
    try {
      this.store.transition(taskId, 'CREATED', 'ROUTING');
      await new ResourceService(this.store).admitTurn(runId, taskId, 'context', this.backend.readQuota?.bind(this.backend));
      invocationId = this.store.recordInvocation(taskId, 'context', 'mode', 'running');
      const raw = await this.backend.classify({ taskId, request, projectPath: this.store.projectPath(projectId),
        ...contextPackage(this.store, projectId, taskId, request) });
      this.captureTelemetry(projectId, runId, taskId, invocationId);
      this.store.finishInvocation(invocationId, 'completed'); invocationId = null;
      const decision = validateDecision(raw, taskId, ref => this.store.validArtifact(projectId, ref));
      this.store.appendEvent(projectId, runId, taskId, 'routing.proposed', 'engine', { decision });
      if (decision.dependencies.length) throw new Error('root Mode 1 routing cannot declare dependencies');
      const policy: RoutingPolicy = { version: 'pilot-v1', margin: this.store.config.routingMargin };
      const selection = chooseMode(decision, policy, ownerOverride, minimumMode);
      this.store.saveRouting(taskId, decision, selection, ownerOverride ?? null);
      this.store.transition(taskId, 'ROUTING', 'READY');
      if (selection.selectedMode !== 1) {
        this.store.requestUser(taskId, `Selected Mode ${selection.selectedMode}, which is not implemented in this milestone. Keep this run pending or start a new attempt after that mode is available.`);
        this.store.transition(taskId, 'READY', 'AWAITING_USER', 'mode_not_implemented');
        return this.store.run(runId);
      }
      const workspace = this.workspaces.create(this.store.projectPath(projectId), runId, baseCommit);
      this.store.setWorkspace(taskId, workspace.path);
      this.store.checkpoint(taskId, 'workspace_ready', { baseCommit: workspace.baseCommit, branch: workspace.branch });
      this.store.transition(taskId, 'READY', 'RUNNING', 'started');
      await new ResourceService(this.store).admitTurn(runId, taskId, 'worker', this.backend.readQuota?.bind(this.backend));
      const workerArtifacts = workerArtifactPackage(this.store, projectId, taskId, request);
      invocationId = this.store.recordInvocation(taskId, 'worker', 'mode', 'running');
      const rawReport = await this.backend.implementMode1({ taskId, request, workspacePath: workspace.path,
        acceptanceCriteria: decision.acceptanceCriteria, artifactRefs: decision.artifactRefs,
        retrievedArtifacts: workerArtifacts.retrievedArtifacts });
      this.captureTelemetry(projectId, runId, taskId, invocationId);
      const report = validateWorkerReport(rawReport);
      recordWorkerFeedback(this.store, projectId, taskId, workerArtifacts.query, report.artifactFeedback);
      this.store.finishInvocation(invocationId, report.turnStatus); invocationId = null;
      if (report.turnStatus !== 'completed' || !report.complete || !report.satisfactory || report.blocker !== null || !report.checks.length) {
        this.store.checkpoint(taskId, 'worker_blocked', { report });
        this.store.transition(taskId, 'RUNNING', 'FAILED', 'worker_blocked');
        return this.store.run(runId);
      }
      const fingerprint = candidateFingerprint(workspace.path);
      if (!fingerprint.hasChanges) {
        this.store.checkpoint(taskId, 'no_candidate_changes', { report });
        this.store.transition(taskId, 'RUNNING', 'FAILED', 'invalid_result');
        return this.store.run(runId);
      }
      this.store.checkpoint(taskId, 'candidate_pending', { fingerprint, report });
      git(workspace.path, 'add', '-A');
      git(workspace.path, '-c', 'user.name=Personal Harness', '-c', 'user.email=personal-harness@local.invalid',
        'commit', '-qm', `Mode 1 candidate ${runId}`);
      const commit = git(workspace.path, 'rev-parse', 'HEAD');
      if (git(workspace.path, 'status', '--porcelain')) throw new Error('candidate worktree is not clean after commit');
      this.store.setCandidateCommit(taskId, commit);
      this.store.transition(taskId, 'RUNNING', 'VERIFYING');
      this.store.recordMode1Evidence(taskId, commit, { report, fingerprint });
      this.store.checkpoint(taskId, 'mode1_accepted', { commit, fingerprint });
      this.store.transition(taskId, 'VERIFYING', 'SATISFIED', 'mode1_completed');
      return this.store.run(runId);
    } catch (error) {
      if (invocationId) this.store.finishInvocation(invocationId, error instanceof UserInterruptionError?'interrupted':'failed');
      const state = this.store.task(taskId).state;
      if (error instanceof UserInterruptionError) {
        this.store.transition(taskId,state,'INTERRUPTED','user_interrupted');
        return this.store.run(runId);
      }
      if (error instanceof ResourceAdmissionError) {
        this.store.requestUser(taskId, `Mode 1 resource admission paused: ${error.message}`);
        this.store.transition(taskId, state, 'AWAITING_USER', 'budget_exhausted');
        return this.store.run(runId);
      }
      if (state === 'CREATED' || state === 'ROUTING' || state === 'READY' || state === 'RUNNING' || state === 'VERIFYING')
        this.store.transition(taskId, state, 'FAILED', 'invalid_result');
      this.store.appendEvent(projectId, runId, taskId, 'run.error', 'engine', { message: String(error) });
      throw error;
    }
  }
  async resume(runId: string) {
    const run = this.store.run(runId), task = run.tasks[0], taskId = task.id;
    if (task.phase !== 'mode1' || task.state !== 'AWAITING_USER' || task.selectedMode !== 1 ||
      task.reasonCode !== 'budget_exhausted' || !task.workspacePath || task.candidateCommit)
      throw new Error('Mode 1 resume requires a quota-paused routed worker task');
    const answer = this.store.db.prepare(`SELECT status,resume_state FROM human_requests WHERE task_id=?
      ORDER BY rowid DESC LIMIT 1`).get(taskId) as any;
    if (!answer || answer.status !== 'answered' || answer.resume_state !== 'RUNNING')
      throw new Error('Mode 1 resume requires an answer to the current worker pause');
    if (this.store.db.prepare("SELECT 1 FROM invocations WHERE task_id=? AND status='running'").get(taskId))
      throw new Error('uncertain active invocation prevents Mode 1 resume');
    if (git(task.workspacePath, 'status', '--porcelain'))
      throw new Error('dirty Mode 1 workspace requires reconciliation before resume');
    const decision = this.store.routing(taskId).decision;
    this.store.checkpoint(taskId, 'mode1_resuming', { workspacePath: task.workspacePath });
    this.store.transition(taskId, 'AWAITING_USER', 'RUNNING');
    let invocationId: string | null = null;
    try {
      await new ResourceService(this.store).admitTurn(runId, taskId, 'worker', this.backend.readQuota?.bind(this.backend));
      const workerArtifacts = workerArtifactPackage(this.store, run.projectId, taskId, run.originalRequest);
      invocationId = this.store.recordInvocation(taskId, 'worker', 'mode', 'running');
      const rawReport = await this.backend.implementMode1({ taskId, request: run.originalRequest,
        workspacePath: task.workspacePath, acceptanceCriteria: decision.acceptanceCriteria,
        artifactRefs: decision.artifactRefs, retrievedArtifacts: workerArtifacts.retrievedArtifacts });
      this.captureTelemetry(run.projectId, runId, taskId, invocationId);
      const report = validateWorkerReport(rawReport);
      recordWorkerFeedback(this.store, run.projectId, taskId, workerArtifacts.query, report.artifactFeedback);
      this.store.finishInvocation(invocationId, report.turnStatus); invocationId = null;
      if (report.turnStatus !== 'completed' || !report.complete || !report.satisfactory || report.blocker !== null || !report.checks.length) {
        this.store.checkpoint(taskId, 'worker_blocked', { report });
        this.store.transition(taskId, 'RUNNING', 'FAILED', 'worker_blocked');
        return this.store.run(runId);
      }
      const fingerprint = candidateFingerprint(task.workspacePath);
      if (!fingerprint.hasChanges) throw new Error('resumed Mode 1 worker produced no candidate changes');
      this.store.checkpoint(taskId, 'candidate_pending', { fingerprint, report });
      git(task.workspacePath, 'add', '-A');
      git(task.workspacePath, '-c', 'user.name=Personal Harness', '-c', 'user.email=personal-harness@local.invalid',
        'commit', '-qm', `Mode 1 candidate ${runId}`);
      const commit = git(task.workspacePath, 'rev-parse', 'HEAD');
      if (git(task.workspacePath, 'status', '--porcelain')) throw new Error('candidate worktree is not clean after commit');
      this.store.setCandidateCommit(taskId, commit);
      this.store.transition(taskId, 'RUNNING', 'VERIFYING');
      this.store.recordMode1Evidence(taskId, commit, { report, fingerprint });
      this.store.checkpoint(taskId, 'mode1_accepted', { commit, fingerprint });
      this.store.transition(taskId, 'VERIFYING', 'SATISFIED', 'mode1_completed');
      return this.store.run(runId);
    } catch (error) {
      if (invocationId) this.store.finishInvocation(invocationId, error instanceof UserInterruptionError?'interrupted':'failed');
      const state = this.store.task(taskId).state;
      if (error instanceof UserInterruptionError) {
        this.store.transition(taskId,state,'INTERRUPTED','user_interrupted');
        return this.store.run(runId);
      }
      if (error instanceof ResourceAdmissionError) {
        this.store.requestUser(taskId, `Mode 1 resource admission paused: ${error.message}`);
        this.store.transition(taskId, state, 'AWAITING_USER', 'budget_exhausted');
        return this.store.run(runId);
      }
      if (state === 'RUNNING' || state === 'VERIFYING') this.store.transition(taskId, state, 'FAILED', 'invalid_result');
      this.store.appendEvent(run.projectId, runId, taskId, 'run.error', 'engine', { message: String(error) });
      throw error;
    }
  }
}
