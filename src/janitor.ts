import { createHash } from 'node:crypto';
import { Store } from './store.ts';
import { MemoryService } from './memory.ts';

type ArtifactRefresh = { kind: 'artifact'; action: 'refresh'; id: string; expectedVersion: number;
  content: string; summary: string };
type ExperienceSummary = { kind: 'experience'; action: 'summarize'; sourceTaskIds: string[];
  expectedVersion: number; summary: string };
type PlaybookAction = { kind: 'playbook'; action: 'archive' | 'refresh'; id: string;
  expectedVersion: number; strategy?: string; reason: string };
export type MaintenanceProposal = ArtifactRefresh | ExperienceSummary | PlaybookAction;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const now = () => new Date().toISOString();

export class JanitorService {
  readonly store: Store;
  constructor(store: Store) { this.store = store; }
  candidates(projectId: string, scope = 'development', limit = 5) {
    this.store.projectPath(projectId);
    if (!Number.isInteger(limit) || limit < 1 || limit > this.store.config.janitorMaxBatch)
      throw new Error('invalid janitor batch limit');
    const artifacts = this.store.db.prepare(`SELECT a.id,v.version,a.title,v.status,m.usage_count FROM artifacts a
      JOIN artifact_versions v ON v.artifact_id=a.id JOIN artifact_metadata m
      ON m.artifact_id=v.artifact_id AND m.version=v.version
      WHERE a.project_id=? AND m.origin_kind='agent' AND v.status IN ('current','stale')
      ORDER BY (CASE WHEN v.status='stale' THEN 100 ELSE 0 END)+m.usage_count DESC LIMIT ?`)
      .all(projectId, limit) as any[];
    const playbook = this.store.db.prepare(`SELECT id,version,title,status FROM playbook_entries p WHERE project_id=? AND namespace=?
      AND version=(SELECT MAX(version) FROM playbook_entries WHERE id=p.id)
      AND status IN ('candidate','stale') ORDER BY created_at LIMIT ?`).all(projectId, scope, limit) as any[];
    const experience = this.store.db.prepare(`SELECT task_id,outcome FROM experience_entries WHERE project_id=? AND namespace=?
      ORDER BY created_at DESC LIMIT ?`).all(projectId, scope, limit) as any[];
    return { artifacts, playbook, experience };
  }
  private apply(projectId: string, scope: string, proposal: MaintenanceProposal): { id: string; version: number } {
    if (proposal.kind === 'artifact') {
      const row = this.store.db.prepare(`SELECT m.origin_kind FROM artifact_metadata m JOIN artifacts a ON a.id=m.artifact_id
        WHERE a.project_id=? AND m.artifact_id=? AND m.version=?`)
        .get(projectId, proposal.id, proposal.expectedVersion) as any;
      if (!row || row.origin_kind !== 'agent') throw new Error('janitor may refresh only derived agent artifacts');
      const ref = new MemoryService(this.store).publishVersion(projectId,
        { id: proposal.id, version: proposal.expectedVersion }, proposal.expectedVersion,
        proposal.content, proposal.summary);
      return ref;
    }
    if (proposal.kind === 'experience') {
      if (!proposal.sourceTaskIds.length || proposal.sourceTaskIds.length > 20 || !proposal.summary.trim())
        throw new Error('invalid experience summary');
      const ids = [...new Set(proposal.sourceTaskIds)].sort();
      for (const id of ids) {
        const row = this.store.db.prepare('SELECT 1 FROM experience_entries WHERE task_id=? AND project_id=? AND namespace=?')
          .get(id, projectId, scope);
        if (!row) throw new Error('experience source outside maintenance scope');
      }
      const id = hash([projectId, scope, ids]);
      return this.store.transaction(() => {
        const old = this.store.db.prepare('SELECT MAX(version) AS version FROM experience_summaries WHERE id=?').get(id) as any;
        if ((old.version ?? 0) !== proposal.expectedVersion) throw new Error('experience summary version conflict');
        const version = proposal.expectedVersion + 1;
        if (version > 1) this.store.db.prepare("UPDATE experience_summaries SET status='superseded' WHERE id=? AND version=?")
          .run(id, proposal.expectedVersion);
        this.store.db.prepare('INSERT INTO experience_summaries VALUES (?,?,?,?,?,?,?,?)')
          .run(id, version, projectId, scope, proposal.summary, JSON.stringify(ids), 'current', now());
        return { id, version };
      });
    }
    const old = this.store.db.prepare('SELECT * FROM playbook_entries WHERE id=? ORDER BY version DESC LIMIT 1')
      .get(proposal.id) as any;
    if (!old || old.project_id !== projectId || old.namespace !== scope || old.version !== proposal.expectedVersion)
      throw new Error('playbook version conflict');
    if (!proposal.reason.trim() || (proposal.action === 'refresh' && (!proposal.strategy?.trim() ||
      /(?:\/[A-Za-z0-9_.-]+){2,}|workspaces\/|```/i.test(proposal.strategy))))
      throw new Error('invalid playbook maintenance proposal');
    return this.store.transaction(() => {
      const version = proposal.expectedVersion + 1;
      this.store.db.prepare('INSERT INTO playbook_entries VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(old.id, version, old.project_id, old.namespace, old.source_task_id, old.title,
          old.applicability, old.invariant, proposal.strategy ?? old.strategy, old.prerequisites,
          old.tags_json, old.evidence_json, proposal.action === 'archive' ? 'archived' : old.status,
          old.uses, now());
      return { id: old.id, version };
    });
  }
  private alreadyApplied(projectId: string, scope: string, proposal: MaintenanceProposal) {
    const version = proposal.expectedVersion + 1;
    if (proposal.kind === 'artifact') {
      const row = this.store.db.prepare(`SELECT v.content_hash,v.summary,m.origin_kind FROM artifact_versions v
        JOIN artifact_metadata m ON m.artifact_id=v.artifact_id AND m.version=v.version
        JOIN artifacts a ON a.id=v.artifact_id WHERE a.project_id=? AND v.artifact_id=? AND v.version=?`)
        .get(projectId, proposal.id, version) as any;
      return !!row && row.origin_kind === 'agent' && row.summary === proposal.summary &&
        row.content_hash === createHash('sha256').update(proposal.content).digest('hex');
    }
    if (proposal.kind === 'experience') {
      const id = hash([projectId, scope, [...new Set(proposal.sourceTaskIds)].sort()]);
      const row = this.store.db.prepare('SELECT summary,source_ids_json FROM experience_summaries WHERE id=? AND version=?')
        .get(id, version) as any;
      return !!row && row.summary === proposal.summary &&
        row.source_ids_json === JSON.stringify([...new Set(proposal.sourceTaskIds)].sort());
    }
    const row = this.store.db.prepare('SELECT status,strategy FROM playbook_entries WHERE id=? AND version=? AND project_id=? AND namespace=?')
      .get(proposal.id, version, projectId, scope) as any;
    return !!row && (proposal.action === 'archive' ? row.status === 'archived' :
      row.strategy === proposal.strategy);
  }
  runBatch(projectId: string, scope: string, proposals: MaintenanceProposal[]) {
    this.store.projectPath(projectId);
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(scope) || !Array.isArray(proposals) || !proposals.length ||
      proposals.length > this.store.config.janitorMaxBatch) throw new Error('invalid janitor batch');
    const id = hash([projectId, scope, proposals]);
    this.store.db.prepare('INSERT OR IGNORE INTO maintenance_batches VALUES (?,?,?,?,?,?,?)')
      .run(id, projectId, scope, JSON.stringify(proposals), 'running', now(), null);
    for (const [index, proposal] of proposals.entries()) {
      const actionId = hash([id, index]);
      this.store.db.prepare('INSERT OR IGNORE INTO maintenance_actions VALUES (?,?,?,?,?,?,?,?,?)')
        .run(actionId, id, proposal.kind, proposal.kind === 'experience' ? hash(proposal.sourceTaskIds) : proposal.id,
          proposal.expectedVersion, proposal.action, 'pending', null, '{}');
      const state = this.store.db.prepare('SELECT status FROM maintenance_actions WHERE id=?').get(actionId) as any;
      if (state.status === 'applied') continue;
      try {
        const ref = this.alreadyApplied(projectId, scope, proposal)
          ? { id: proposal.kind === 'experience' ? hash([projectId, scope,
            [...new Set(proposal.sourceTaskIds)].sort()]) : proposal.id,
            version: proposal.expectedVersion + 1 }
          : this.apply(projectId, scope, proposal);
        this.store.db.prepare("UPDATE maintenance_actions SET status='applied',result_version=?,evidence_json=? WHERE id=?")
          .run(ref.version, JSON.stringify({ ref }), actionId);
      } catch (error) {
        this.store.db.prepare("UPDATE maintenance_actions SET status='failed',evidence_json=? WHERE id=?")
          .run(JSON.stringify({ error: String(error) }), actionId);
      }
    }
    const failed = (this.store.db.prepare("SELECT COUNT(*) AS n FROM maintenance_actions WHERE batch_id=? AND status!='applied'")
      .get(id) as any).n;
    this.store.db.prepare('UPDATE maintenance_batches SET status=?,completed_at=? WHERE id=?')
      .run(failed ? 'failed' : 'completed', now(), id);
    return { id, status: failed ? 'failed' : 'completed', actions: this.store.db.prepare('SELECT * FROM maintenance_actions WHERE batch_id=? ORDER BY rowid').all(id) };
  }
  schedule(projectId: string, scope: string, intervalMs: number, maxBatch: number,
    firstAt = new Date().toISOString()) {
    this.store.projectPath(projectId);
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(scope) || !Number.isInteger(intervalMs) || intervalMs < 60_000 ||
      !Number.isInteger(maxBatch) || maxBatch < 1 || maxBatch > this.store.config.janitorMaxBatch ||
      !Number.isFinite(Date.parse(firstAt))) throw new Error('invalid janitor schedule');
    const id = hash([projectId, scope]);
    this.store.db.prepare(`INSERT INTO maintenance_schedules
      (id,project_id,namespace,interval_ms,max_batch,next_at,enabled,last_batch_id)
      VALUES (?,?,?,?,?,?,1,NULL)
      ON CONFLICT(id) DO UPDATE SET interval_ms=excluded.interval_ms,max_batch=excluded.max_batch,
      next_at=excluded.next_at,enabled=1`).run(id, projectId, scope, intervalMs, maxBatch, firstAt);
    return id;
  }
  disableSchedule(projectId: string, scope: string) {
    this.store.db.prepare('UPDATE maintenance_schedules SET enabled=0 WHERE project_id=? AND namespace=?')
      .run(projectId, scope);
  }
  async runDue(at: Date, propose: (input: { projectId: string; scope: string; maxBatch: number;
    candidates: ReturnType<JanitorService['candidates']> }) => Promise<MaintenanceProposal[]>) {
    if (!Number.isFinite(at.getTime())) throw new Error('invalid janitor clock');
    const due = this.store.db.prepare(`SELECT * FROM maintenance_schedules WHERE enabled=1 AND next_at<=?
      ORDER BY next_at,id`).all(at.toISOString()) as any[];
    const results: Array<{ scheduleId: string; batchId: string | null; status: string }> = [];
    for (const schedule of due) {
      const unfinished = this.store.db.prepare(`SELECT * FROM maintenance_batches WHERE project_id=? AND namespace=?
        AND status='running' ORDER BY created_at LIMIT 1`).get(schedule.project_id, schedule.namespace) as any;
      let proposals: MaintenanceProposal[];
      let inputHash: string | null = null;
      if (unfinished) proposals = JSON.parse(unfinished.input_json);
      else {
        const candidates = this.candidates(schedule.project_id, schedule.namespace, schedule.max_batch);
        inputHash = hash(candidates);
        if (inputHash === schedule.last_input_hash) {
          const next = new Date(Math.max(Date.parse(schedule.next_at), at.getTime()) + schedule.interval_ms).toISOString();
          this.store.db.prepare('UPDATE maintenance_schedules SET next_at=? WHERE id=?').run(next, schedule.id);
          results.push({ scheduleId: schedule.id, batchId: null, status: 'unchanged' });
          continue;
        }
        proposals = await propose({ projectId: schedule.project_id, scope: schedule.namespace,
          maxBatch: schedule.max_batch, candidates });
        if (Array.isArray(proposals)) for (const proposal of proposals) {
          if (proposal.kind === 'artifact' && !candidates.artifacts.some(row =>
            row.id === proposal.id && row.version === proposal.expectedVersion))
            throw new Error('janitor artifact proposal outside candidate batch');
          if (proposal.kind === 'playbook' && !candidates.playbook.some(row =>
            row.id === proposal.id && row.version === proposal.expectedVersion))
            throw new Error('janitor playbook proposal outside candidate batch');
          if (proposal.kind === 'experience' && !proposal.sourceTaskIds.every(id =>
            candidates.experience.some(row => row.task_id === id)))
            throw new Error('janitor experience proposal outside candidate batch');
        }
      }
      if (!Array.isArray(proposals) || proposals.length > schedule.max_batch)
        throw new Error('janitor agent exceeded scheduled batch limit');
      const batch = proposals.length ? this.runBatch(schedule.project_id, schedule.namespace, proposals) : null;
      const next = new Date(Math.max(Date.parse(schedule.next_at), at.getTime()) + schedule.interval_ms).toISOString();
      this.store.db.prepare('UPDATE maintenance_schedules SET next_at=?,last_batch_id=?,last_input_hash=COALESCE(?,last_input_hash) WHERE id=?')
        .run(next, batch?.id ?? schedule.last_batch_id, inputHash, schedule.id);
      results.push({ scheduleId: schedule.id, batchId: batch?.id ?? null, status: batch?.status ?? 'empty' });
    }
    return results;
  }
}
