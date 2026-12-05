import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from './store.ts';
import type { ArtifactRef } from './router.ts';

export type MemoryRole = 'context' | 'worker' | 'reviewer' | 'adversary' | 'janitor';
export type MemoryVisibility = 'project' | 'blind_baseline';
export type ArtifactOrigin = { kind: 'user' | 'agent' | 'external'; source: string; taskId?: string };
export type ArtifactInput = { title: string; kind: string; content: string; summary: string;
  tags?: string[]; dependencies?: ArtifactRef[]; origin: ArtifactOrigin;
  visibility?: MemoryVisibility; baselineCommit?: string };
export type MemoryHit = { ref: ArtifactRef; title: string; kind: string; summary: string;
  score: number; textScore: number; trailBonus: number; feedbackBonus: number;
  status: string; origin: ArtifactOrigin; tags: string[] };
const now = () => new Date().toISOString();
const words = (value: string) => [...new Set((value.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []).slice(0, 40))];
const validRef = (ref: ArtifactRef) => !!ref && typeof ref.id === 'string' && Number.isSafeInteger(ref.version) && ref.version > 0;

export class MemoryService {
  readonly store: Store;
  constructor(store: Store) { this.store = store; }
  private content(content: string) {
    const hash = createHash('sha256').update(content).digest('hex');
    const dir = join(this.store.config.dataDir, 'artifacts'); mkdirSync(dir, { recursive: true });
    const path = join(dir, hash);
    if (!existsSync(path)) { const temporary = `${path}.${randomUUID()}.tmp`; writeFileSync(temporary, content); renameSync(temporary, path); }
    return { hash, path };
  }
  private validate(projectId: string, input: ArtifactInput) {
    if (!input.title.trim() || !input.kind.trim() || !input.summary.trim() || !input.content.trim() ||
      !['user','agent','external'].includes(input.origin.kind) || !input.origin.source.trim() ||
      (input.origin.taskId && this.store.run(this.store.task(input.origin.taskId).runId).projectId !== projectId) ||
      (input.visibility === 'blind_baseline' && (!input.baselineCommit || input.origin.kind === 'agent')) ||
      (input.tags ?? []).some(tag => !tag.trim() || tag.length > 80) ||
      (input.dependencies ?? []).some(ref => !validRef(ref) || !this.store.validArtifact(projectId, ref)))
      throw new Error('invalid artifact metadata or visibility');
  }
  publish(projectId: string, input: ArtifactInput): ArtifactRef {
    this.validate(projectId, input);
    const id = randomUUID(), { hash, path } = this.content(input.content), at = now();
    this.store.transaction(() => {
      this.store.db.prepare('INSERT INTO artifacts VALUES (?,?,?,?,?)').run(id, projectId, input.title, input.kind, at);
      this.store.db.prepare('INSERT INTO artifact_versions VALUES (?,?,?,?,?,?,?)')
        .run(id, 1, hash, path, input.summary, 'current', at);
      this.store.db.prepare('INSERT INTO artifact_metadata VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, 1, input.origin.kind, input.origin.source, input.origin.taskId ?? null,
          JSON.stringify(input.tags ?? []), JSON.stringify(input.dependencies ?? []), input.baselineCommit ?? null,
          input.visibility ?? 'project', 0, null, at);
      this.store.appendEvent(projectId, null, null, 'artifact.published', 'engine', { id, version: 1, hash });
    });
    return { id, version: 1 };
  }
  publishVersion(projectId: string, ref: ArtifactRef, expectedVersion: number,
    content: string, summary: string, status: 'current' | 'stale' | 'conflicted' = 'current'): ArtifactRef {
    if (!content.trim() || !summary.trim()) throw new Error('artifact version content and summary required');
    const { hash, path } = this.content(content), at = now();
    return this.store.transaction(() => {
      const row = this.store.db.prepare(`SELECT a.project_id, v.version, m.* FROM artifacts a
        JOIN artifact_versions v ON v.artifact_id=a.id LEFT JOIN artifact_metadata m
        ON m.artifact_id=v.artifact_id AND m.version=v.version WHERE a.id=? ORDER BY v.version DESC LIMIT 1`)
        .get(ref.id) as any;
      if (!row || row.project_id !== projectId || row.version !== expectedVersion || ref.version !== expectedVersion)
        throw new Error('artifact version conflict');
      const next = expectedVersion + 1;
      this.store.db.prepare("UPDATE artifact_versions SET status='superseded' WHERE artifact_id=? AND version=?")
        .run(ref.id, expectedVersion);
      this.store.db.prepare('INSERT INTO artifact_versions VALUES (?,?,?,?,?,?,?)')
        .run(ref.id, next, hash, path, summary, status, at);
      this.store.db.prepare('INSERT INTO artifact_metadata VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(ref.id, next, row.origin_kind ?? 'user', row.origin_source ?? 'legacy', row.origin_task_id ?? null,
          row.tags_json ?? '[]', row.dependencies_json ?? '[]', row.baseline_commit ?? null,
          row.visibility ?? 'project', 0, null, at);
      this.store.appendEvent(projectId, null, null, 'artifact.version_published', 'engine',
        { id: ref.id, version: next, supersedes: expectedVersion, hash, status });
      return { id: ref.id, version: next };
    });
  }
  private visible(row: any, role: MemoryRole, baselineCommit?: string) {
    if (role !== 'adversary') return row.visibility !== 'blind_baseline' || row.baseline_commit === baselineCommit;
    return row.visibility === 'blind_baseline' && row.baseline_commit === baselineCommit &&
      row.origin_kind !== 'agent';
  }
  search(projectId: string, taskId: string, role: MemoryRole, query: string,
    options: { limit?: number; baselineCommit?: string } = {}): MemoryHit[] {
    if (!query.trim() || query.length > 400 || !['context','worker','reviewer','adversary','janitor'].includes(role))
      throw new Error('invalid artifact search');
    if (this.store.run(this.store.task(taskId).runId).projectId !== projectId) throw new Error('cross-project artifact search');
    const limit = options.limit ?? 5;
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new Error('artifact search limit must be 1-10');
    const candidates = this.store.db.prepare(`SELECT a.id,a.title,a.kind,v.version,v.summary,v.status,v.content_path,v.content_hash,
      m.origin_kind,m.origin_source,m.origin_task_id,m.tags_json,m.visibility,m.baseline_commit
      FROM artifacts a JOIN artifact_versions v ON v.artifact_id=a.id
      LEFT JOIN artifact_metadata m ON m.artifact_id=a.id AND m.version=v.version
      WHERE a.project_id=? AND v.status='current' ORDER BY a.created_at DESC LIMIT 200`).all(projectId) as any[];
    const terms = words(query);
    const scored = candidates.filter(row => this.visible(row, role, options.baselineCommit)).map(row => {
      const title = words(row.title), summary = words(row.summary), tags = JSON.parse(row.tags_json ?? '[]') as string[];
      const tagTerms = words(tags.join(' '));
      // Read only role-visible candidates. Bound content indexing to avoid huge context scans.
      const content = readFileSync(row.content_path, 'utf8');
      if (createHash('sha256').update(content).digest('hex') !== row.content_hash)
        throw new Error('artifact content hash mismatch');
      const body = words(content.slice(0, 16000));
      const score = terms.reduce((n, term) => n + (title.includes(term) ? 4 : 0) +
        (tagTerms.includes(term) ? 3 : 0) + (summary.includes(term) ? 2 : 0) + (body.includes(term) ? 1 : 0), 0);
      return { ref: { id: row.id, version: row.version }, title: row.title, kind: row.kind,
        summary: row.summary, score, textScore: score, trailBonus: 0, feedbackBonus: 0, status: row.status,
        origin: { kind: row.origin_kind ?? 'user', source: row.origin_source ?? 'legacy',
          taskId: row.origin_task_id ?? undefined }, tags } as MemoryHit;
    });
    if (this.store.config.memoryFeedbackEnabled) {
      const feedback = this.store.db.prepare('SELECT * FROM artifact_feedback WHERE project_id=? ORDER BY created_at DESC LIMIT 500')
        .all(projectId) as any[];
      for (const hit of scored) {
        let bonus = 0;
        for (const row of feedback) if (row.artifact_id === hit.ref.id && row.version === hit.ref.version && row.rating > 0) {
          const overlap = (JSON.parse(row.query_terms_json) as string[]).filter(term => terms.includes(term)).length;
          bonus += Math.min(0.5, overlap * 0.25) * Math.min(row.rating, 2);
        }
        hit.feedbackBonus = Math.min(2, bonus);
        hit.score += hit.feedbackBonus;
      }
    }
    if (this.store.config.memoryTrailsEnabled) {
      const seeds = scored.filter(hit => hit.textScore > 0).sort((a, b) => b.textScore - a.textScore).slice(0, 3);
      const trails = this.store.db.prepare('SELECT * FROM artifact_trails WHERE project_id=? ORDER BY updated_at DESC LIMIT 500')
        .all(projectId) as any[];
      for (const hit of scored) {
        let bonus = 0;
        for (const seed of seeds) for (const row of trails)
          if (row.from_id === seed.ref.id && row.from_version === seed.ref.version &&
              row.to_id === hit.ref.id && row.to_version === hit.ref.version) {
            const days = Math.max(0, (Date.now() - Date.parse(row.updated_at)) / 86400000);
            bonus += Math.min(2, row.weight * Math.exp(-0.01 * days));
          }
        hit.trailBonus = Math.min(2, bonus);
        hit.score += hit.trailBonus;
      }
    }
    const results = scored.filter(hit => hit.score > 0)
      .sort((a, b) => b.score - a.score || a.ref.id.localeCompare(b.ref.id)).slice(0, limit);
    this.store.db.prepare('INSERT INTO artifact_queries VALUES (?,?,?,?,?,?,?)')
      .run(randomUUID(), taskId, role, query, JSON.stringify({ version: 'text-plus-v1', options,
        trails: this.store.config.memoryTrailsEnabled, feedback: this.store.config.memoryFeedbackEnabled }),
        JSON.stringify(results), now());
    return results;
  }
  pin(projectId: string, taskId: string, role: MemoryRole, ref: ArtifactRef, baselineCommit?: string) {
    if (this.store.run(this.store.task(taskId).runId).projectId !== projectId) throw new Error('cross-project artifact pin');
    const row = this.store.db.prepare(`SELECT a.project_id,v.status,m.visibility,m.baseline_commit,m.origin_kind
      FROM artifact_versions v JOIN artifacts a ON a.id=v.artifact_id LEFT JOIN artifact_metadata m
      ON m.artifact_id=v.artifact_id AND m.version=v.version WHERE v.artifact_id=? AND v.version=?`)
      .get(ref.id, ref.version) as any;
    if (!row || row.project_id !== projectId || row.status !== 'current' || !this.visible(row, role, baselineCommit))
      throw new Error('artifact version not available to role');
    this.store.transaction(() => {
      const inserted = this.store.db.prepare('INSERT OR IGNORE INTO artifact_pins VALUES (?,?,?,?,?,?)')
        .run(taskId, role, ref.id, ref.version, null, now());
      if (inserted.changes) this.store.db.prepare(`UPDATE artifact_metadata SET usage_count=usage_count+1,
        last_access_at=? WHERE artifact_id=? AND version=?`).run(now(), ref.id, ref.version);
    });
    return this.store.artifact(ref);
  }
  pinned(taskId: string, role: MemoryRole) {
    return (this.store.db.prepare('SELECT artifact_id,version FROM artifact_pins WHERE task_id=? AND role=? ORDER BY pinned_at')
      .all(taskId, role) as any[]).map(row => ({ id: row.artifact_id as string, version: row.version as number }));
  }
  recordFeedback(projectId: string, taskId: string, role: MemoryRole, query: string,
    ref: ArtifactRef, rating: -1 | 0 | 1 | 2, reason = '') {
    if (!this.pinned(taskId, role).some(pin => pin.id === ref.id && pin.version === ref.version) ||
      this.store.run(this.store.task(taskId).runId).projectId !== projectId)
      throw new Error('feedback requires a supplied project artifact');
    if (!this.store.db.prepare('SELECT 1 FROM artifact_queries WHERE task_id=? AND role=? AND query=?')
      .get(taskId, role, query)) throw new Error('feedback query was not recorded');
    const terms = words(query);
    if (!terms.length || reason.length > 500) throw new Error('invalid feedback');
    this.store.db.prepare('INSERT OR IGNORE INTO artifact_feedback VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(randomUUID(), projectId, taskId, role, JSON.stringify(terms), ref.id, ref.version, rating, reason, now());
  }
  reinforceTrail(projectId: string, taskId: string, role: MemoryRole, from: ArtifactRef, to: ArtifactRef) {
    const pins = this.pinned(taskId, role);
    if (from.id === to.id && from.version === to.version) throw new Error('self trail');
    if (this.store.run(this.store.task(taskId).runId).projectId !== projectId ||
      ![from, to].every(ref => pins.some(pin => pin.id === ref.id && pin.version === ref.version)))
      throw new Error('trail requires co-supplied project artifacts');
    const positive = this.store.db.prepare(`SELECT 1 FROM artifact_feedback WHERE task_id=? AND role=?
      AND artifact_id=? AND version=? AND rating>0 LIMIT 1`);
    if (!positive.get(taskId, role, from.id, from.version) || !positive.get(taskId, role, to.id, to.version))
      throw new Error('trail requires positive usefulness feedback');
    this.store.transaction(() => {
      for (const [a, b] of [[from, to], [to, from]]) {
        const event = this.store.db.prepare('INSERT OR IGNORE INTO artifact_trail_events VALUES (?,?,?,?,?,?,?,?,?)')
          .run(randomUUID(), projectId, taskId, a.id, a.version, b.id, b.version, 1, now());
        if (!event.changes) continue;
        const old = this.store.db.prepare(`SELECT weight,updated_at FROM artifact_trails WHERE project_id=?
          AND from_id=? AND from_version=? AND to_id=? AND to_version=?`)
          .get(projectId, a.id, a.version, b.id, b.version) as any;
        const days = old ? Math.max(0, (Date.now() - Date.parse(old.updated_at)) / 86400000) : 0;
        const weight = Math.min(4, (old?.weight ?? 0) * Math.exp(-0.01 * days) + 1);
        this.store.db.prepare(`INSERT INTO artifact_trails VALUES (?,?,?,?,?,?,?) ON CONFLICT
          (project_id,from_id,from_version,to_id,to_version) DO UPDATE SET weight=excluded.weight,updated_at=excluded.updated_at`)
          .run(projectId, a.id, a.version, b.id, b.version, weight, now());
      }
    });
  }
}
