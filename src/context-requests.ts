import { createHash, randomUUID } from 'node:crypto';
import { Store } from './store.ts';
import type { ArtifactRef } from './router.ts';

export type ContextScope = { artifactRefs: ArtifactRef[]; baselineCommit?: string; sourceAvailability: string[] };
export type ContextResult = { id: string; taskId: string; query: string; scope: ContextScope;
  status: 'pending' | 'available' | 'unavailable'; result: string | null; attempts: number };
const now = () => new Date().toISOString();
function stableScope(scope: ContextScope) {
  return { artifactRefs: [...scope.artifactRefs].sort((a, b) => a.id.localeCompare(b.id) || a.version - b.version),
    baselineCommit: scope.baselineCommit ?? null, sourceAvailability: [...scope.sourceAvailability].sort() };
}

export class ContextRequests {
  readonly store: Store;
  constructor(store: Store) { this.store = store; }
  private row(row: any): ContextResult {
    return { id: row.id, taskId: row.task_id, query: row.query, scope: JSON.parse(row.scope_json),
      status: row.status, result: row.result_json === null ? null : JSON.parse(row.result_json), attempts: row.attempts };
  }
  request(taskId: string, query: string, scope: ContextScope): ContextResult {
    if (!query.trim() || query.length > 4000 || !Array.isArray(scope.artifactRefs) ||
      !Array.isArray(scope.sourceAvailability) || scope.sourceAvailability.some(x => typeof x !== 'string') ||
      scope.artifactRefs.some(ref => !this.store.validArtifact(this.store.run(this.store.task(taskId).runId).projectId, ref)))
      throw new Error('invalid context request');
    const normalized = stableScope(scope);
    const hash = createHash('sha256').update(JSON.stringify({ query: query.trim(), scope: normalized })).digest('hex');
    return this.store.transaction(() => {
      const old = this.store.db.prepare('SELECT * FROM context_results WHERE task_id=? AND request_hash=?')
        .get(taskId, hash) as any;
      if (old) return this.row(old);
      const id = randomUUID(), at = now();
      this.store.db.prepare('INSERT INTO context_results VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(id, taskId, hash, query.trim(), JSON.stringify(normalized), 'pending', null, 0, at, at);
      const task = this.store.task(taskId), run = this.store.run(task.runId);
      this.store.appendEvent(run.projectId, run.id, taskId, 'context.requested', 'engine', { id, hash });
      return this.row(this.store.db.prepare('SELECT * FROM context_results WHERE id=?').get(id));
    });
  }
  complete(id: string, status: 'available' | 'unavailable', result: string): ContextResult {
    if (status === 'available' && !result.trim()) throw new Error('available context result cannot be empty');
    return this.store.transaction(() => {
      const old = this.store.db.prepare('SELECT * FROM context_results WHERE id=?').get(id) as any;
      if (!old) throw new Error('unknown context request');
      if (old.status !== 'pending') {
        if (old.status === status && JSON.parse(old.result_json) === result) return this.row(old);
        throw new Error('context result already finalized');
      }
      this.store.db.prepare('UPDATE context_results SET status=?, result_json=?, attempts=attempts+1, updated_at=? WHERE id=?')
        .run(status, JSON.stringify(result), now(), id);
      const task = this.store.task(old.task_id), run = this.store.run(task.runId);
      this.store.appendEvent(run.projectId, run.id, task.id, 'context.resolved', 'engine', { id, status });
      return this.row(this.store.db.prepare('SELECT * FROM context_results WHERE id=?').get(id));
    });
  }
  get(id: string): ContextResult {
    const row = this.store.db.prepare('SELECT * FROM context_results WHERE id=?').get(id);
    if (!row) throw new Error('unknown context request');
    return this.row(row);
  }
}
