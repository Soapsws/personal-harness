import { randomUUID } from 'node:crypto';
import { Store } from './store.ts';
import { MemoryService, type MemoryRole } from './memory.ts';

const now = () => new Date().toISOString();
export type HandoffRole = MemoryRole | 'explorer';

export class HandoffService {
  readonly store: Store;
  constructor(store: Store) { this.store = store; }
  private latestSession(taskId: string, role: HandoffRole) {
    return (this.store.db.prepare(`SELECT session_id FROM invocations WHERE task_id=? AND role=?
      AND session_id IS NOT NULL ORDER BY rowid DESC LIMIT 1`).get(taskId, role) as any)?.session_id as string | undefined;
  }
  shouldRecycle(taskId: string, role: HandoffRole) {
    if (!this.store.config.threadRecycleEnabled) return false;
    const session = this.latestSession(taskId, role);
    if (!session) return false;
    const handoff = this.store.db.prepare(`SELECT created_at,status FROM thread_handoffs WHERE task_id=? AND role=?
      ORDER BY rowid DESC LIMIT 1`).get(taskId, role) as any;
    if (handoff?.status === 'prepared') return false;
    const priorCount = (this.store.db.prepare('SELECT COUNT(*) AS n FROM thread_handoffs WHERE task_id=? AND role=?')
      .get(taskId, role) as any).n as number;
    if (priorCount >= this.store.config.threadRecycleMaxPerRole) return false;
    if (handoff && Date.now() - Date.parse(handoff.created_at) < this.store.config.threadRecycleCooldownMs)
      return false;
    const since = handoff?.created_at ?? '0000-01-01T00:00:00.000Z';
    const checkpoints = (this.store.db.prepare(`SELECT COUNT(*) AS n FROM checkpoints
      WHERE task_id=? AND created_at>?`).get(taskId, since) as any).n as number;
    if (checkpoints < this.store.config.threadRecycleMinCheckpoints) return false;
    const samples = this.store.db.prepare(`SELECT sample_json FROM resource_samples WHERE run_id=?
      ORDER BY rowid DESC LIMIT 200`).all(this.store.task(taskId).runId) as Array<{ sample_json: string }>;
    for (const row of samples) {
      const sample = JSON.parse(row.sample_json);
      if (sample.kind === 'thread_token_usage' && sample.threadId === session) {
        const input = sample.last?.inputTokens;
        return typeof input === 'number' && input >= this.store.config.threadRecycleInputTokens;
      }
    }
    return false;
  }
  prepare(taskId: string, role: HandoffRole, trigger: 'threshold' | 'owner') {
    const task = this.store.task(taskId), run = this.store.run(task.runId);
    if (!['READY','RUNNING','VERIFYING','AWAITING_USER'].includes(task.state))
      throw new Error('handoff requires an active logical task');
    if (trigger === 'threshold' && !this.shouldRecycle(taskId, role)) throw new Error('recycle threshold not reached');
    const existing = this.store.db.prepare(`SELECT id FROM thread_handoffs WHERE task_id=? AND role=? AND status='prepared'
      ORDER BY rowid DESC LIMIT 1`).get(taskId, role) as any;
    if (existing) throw new Error('handoff already prepared');
    const criteria = (this.store.db.prepare('SELECT description,status FROM acceptance_criteria WHERE task_id=?')
      .all(taskId) as any[]).map(r => ({ description: r.description, status: r.status }));
    const base = { taskId, role, originalRequest: run.originalRequest, mode: task.selectedMode,
      phase: task.phase, state: task.state, criteria, limits: { maxRetries: this.store.config.maxRetries } };
    const snapshot = role === 'adversary' ? {
      ...base,
      baselineCommit: (this.store.db.prepare('SELECT baseline_commit FROM mode3_plans WHERE task_id=?')
        .get(taskId) as any)?.baseline_commit ?? null,
      pinnedArtifacts: new MemoryService(this.store).pinned(taskId, 'adversary'),
      reconstruction: 'Baseline-only handoff; no candidate, worker, reviewer or implementation references'
    } : {
      ...base, candidateCommit: task.candidateCommit, workspacePath: task.workspacePath,
      openFindings: this.store.openFindings(taskId),
      recentCheckpoints: (this.store.db.prepare(`SELECT phase,candidate_commit,created_at FROM checkpoints WHERE task_id=?
        ORDER BY rowid DESC LIMIT 5`).all(taskId) as any[]),
      graphRevision: (this.store.db.prepare('SELECT revision FROM mode4_graphs WHERE run_id=?')
        .get(task.runId) as any)?.revision ?? null,
      pinnedArtifacts: role === 'explorer' ? [] : new MemoryService(this.store).pinned(taskId, role)
    };
    const id = randomUUID(), fromSession = this.latestSession(taskId, role) ?? null;
    this.store.db.prepare('INSERT INTO thread_handoffs VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(id, taskId, role, fromSession, null, JSON.stringify(snapshot), 'prepared', trigger, now(), null);
    this.store.appendEvent(run.projectId, run.id, taskId, 'thread.handoff_prepared', 'engine',
      { id, role, trigger, fromSession });
    return { id, fromSession, snapshot };
  }
  activate(id: string, newSessionId: string) {
    if (!newSessionId.trim()) throw new Error('new session ID required');
    return this.store.transaction(() => {
      const row = this.store.db.prepare('SELECT * FROM thread_handoffs WHERE id=?').get(id) as any;
      if (!row || row.status !== 'prepared' || row.from_session_id === newSessionId)
        throw new Error('invalid handoff activation');
      this.store.db.prepare("UPDATE thread_handoffs SET status='active',to_session_id=?,activated_at=? WHERE id=?")
        .run(newSessionId, now(), id);
      const task = this.store.task(row.task_id), run = this.store.run(task.runId);
      this.store.appendEvent(run.projectId, run.id, task.id, 'thread.handoff_activated', 'engine',
        { id, role: row.role, fromSession: row.from_session_id, toSession: newSessionId });
    });
  }
  fail(id: string, reason: string) {
    const row = this.store.db.prepare('SELECT * FROM thread_handoffs WHERE id=?').get(id) as any;
    if (!row || row.status !== 'prepared') throw new Error('invalid handoff failure');
    this.store.db.prepare("UPDATE thread_handoffs SET status='failed',snapshot_json=? WHERE id=?")
      .run(JSON.stringify({ ...JSON.parse(row.snapshot_json), failure: reason }), id);
  }
  async recycleWorkerIfNeeded(taskId: string, workspacePath: string,
    backend: { recycleRole?: (role: 'worker', workspacePath: string, handoff: string) => Promise<string> }) {
    if (!backend.recycleRole || !this.shouldRecycle(taskId, 'worker')) return false;
    const prepared = this.prepare(taskId, 'worker', 'threshold');
    try {
      const sessionId = await backend.recycleRole('worker', workspacePath, JSON.stringify(prepared.snapshot));
      this.activate(prepared.id, sessionId);
      return true;
    } catch (error) {
      this.fail(prepared.id, String(error));
      throw error;
    }
  }
  async recycleMode3RoleIfNeeded(taskId: string, role: 'adversary' | 'reviewer', path: string,
    backend: { canRecycleMode3Role?: (role: 'adversary' | 'reviewer') => boolean;
      recycleMode3Role?: (role: 'adversary' | 'reviewer', path: string, handoff: string) => Promise<string> }) {
    if (!backend.recycleMode3Role || !backend.canRecycleMode3Role?.(role) || !this.shouldRecycle(taskId, role))
      return false;
    const prepared = this.prepare(taskId, role, 'threshold');
    try {
      const sessionId = await backend.recycleMode3Role(role, path, JSON.stringify(prepared.snapshot));
      this.activate(prepared.id, sessionId);
      return true;
    } catch (error) {
      this.fail(prepared.id, String(error));
      throw error;
    }
  }
}
