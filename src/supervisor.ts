import type { AgentBackend } from './core.ts';
import { Store } from './store.ts';
import { WorkspaceManager } from './workspace.ts';

export class Supervisor {
  private workspaces: WorkspaceManager;
  readonly store: Store;
  readonly backend: AgentBackend;
  constructor(store: Store, backend: AgentBackend) {
    this.store = store;
    this.backend = backend;
    this.workspaces = new WorkspaceManager(store.config.dataDir);
  }

  async runMock(projectId: string, request: string, idempotencyKey: string) {
    const created = this.store.createRun(projectId, request, idempotencyKey);
    if (created.reused) return this.store.run(created.runId);
    const { runId, taskId } = created;
    let invocationId: string | null = null;
    try {
      this.store.transition(taskId, 'CREATED', 'READY');
      const workspace = this.workspaces.create(this.store.projectPath(projectId), runId);
      this.store.setWorkspace(taskId, workspace.path);
      this.store.checkpoint(taskId, 'workspace_ready', { baseCommit: workspace.baseCommit, branch: workspace.branch });
      this.store.transition(taskId, 'READY', 'RUNNING', 'started');
      invocationId = this.store.recordInvocation(taskId, 'worker', 'mock', 'running');
      const result = await this.backend.run(request, (type, payload) =>
        this.store.appendEvent(projectId, runId, taskId, type, 'mock', payload));
      this.store.finishInvocation(invocationId, result.status);
      invocationId = null;
      if (result.status !== 'completed') {
        this.store.transition(taskId, 'RUNNING', result.status === 'interrupted' ? 'INTERRUPTED' : 'FAILED', 'mock_failed');
        return this.store.run(runId);
      }
      this.store.transition(taskId, 'RUNNING', 'VERIFYING');
      this.store.checkpoint(taskId, 'mock_result', { status: result.status, text: result.text });
      this.store.transition(taskId, 'VERIFYING', result.text.trim() ? 'SATISFIED' : 'FAILED', result.text.trim() ? 'mock_completed' : 'invalid_result');
      return this.store.run(runId);
    } catch (error) {
      if (invocationId) this.store.finishInvocation(invocationId, 'failed');
      const state = this.store.task(taskId).state;
      if (state === 'CREATED' || state === 'READY' || state === 'RUNNING' || state === 'VERIFYING')
        this.store.transition(taskId, state, 'FAILED', 'mock_failed');
      this.store.appendEvent(projectId, runId, taskId, 'run.error', 'engine', { message: String(error) });
      throw error;
    }
  }
}
