import { createHash } from 'node:crypto';
import { Store } from './store.ts';

const now = () => new Date().toISOString();
const terms = (text: string) => [...new Set((text.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []).slice(0, 60))];
const namespace = (value: string) => { if (!/^[a-zA-Z0-9_-]{1,80}$/.test(value)) throw new Error('invalid learning namespace'); return value; };
const plain = (value: string) => typeof value === 'string' && !!value.trim() && value.length <= 1000 &&
  !/(?:\/[A-Za-z0-9_.-]+){2,}|workspaces\/|candidate(?:\s+code|\s+diff)|```|\.git\//i.test(value);

export type ExperienceHit = { taskId: string; mode: number | null; outcome: string; reasonCode: string | null;
  overlap: number; candidateCommit: string | null };
export class ExperienceService {
  readonly store: Store;
  constructor(store: Store) { this.store = store; }
  ingest(taskId: string, scope = 'development', featureConfig: Record<string, unknown> = { status: 'unknown' }) {
    namespace(scope);
    const task = this.store.task(taskId), run = this.store.run(task.runId);
    if (!['SATISFIED','FAILED','CANCELLED','INTERRUPTED'].includes(task.state)) throw new Error('experience requires terminal task');
    const original = task.phase === 'mode4' ? run.originalRequest : run.originalRequest;
    this.store.db.prepare('INSERT OR IGNORE INTO experience_entries VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(taskId, run.projectId, scope, JSON.stringify(terms(original)), task.selectedMode,
        task.state, task.reasonCode, task.candidateCommit, JSON.stringify(featureConfig), now());
  }
  retrieve(projectId: string, query: string, scope = 'development', limit = 5, asOf?: string): ExperienceHit[] {
    namespace(scope);
    if (!this.store.config.experienceRetrievalEnabled) return [];
    if (!query.trim() || limit < 1 || limit > 10) throw new Error('invalid experience query');
    const queryTerms = terms(query);
    return (this.store.db.prepare(`SELECT * FROM experience_entries WHERE project_id=? AND namespace=?
      AND created_at<=? ORDER BY created_at DESC LIMIT 200`).all(projectId, scope, asOf ?? now()) as any[])
      .map(row => ({ taskId: row.task_id as string, mode: row.mode as number | null,
        outcome: row.outcome as string, reasonCode: row.reason_code as string | null,
        candidateCommit: row.candidate_commit as string | null,
        overlap: (JSON.parse(row.terms_json) as string[]).filter(term => queryTerms.includes(term)).length }))
      .filter(hit => hit.overlap > 0).sort((a, b) => b.overlap - a.overlap || a.taskId.localeCompare(b.taskId)).slice(0, limit);
  }
}

export type PlaybookProposal = { title: string; applicability: string; invariant: string;
  strategy: string; prerequisites: string; tags: string[]; evidenceIds: string[] };
export type PlaybookHit = { id: string; version: number; title: string; applicability: string;
  invariant: string; strategy: string; prerequisites: string; tags: string[]; status: string; score: number };
export class PlaybookService {
  readonly store: Store;
  constructor(store: Store) { this.store = store; }
  contribute(taskId: string, proposal: PlaybookProposal, scope = 'development') {
    namespace(scope);
    if (!this.store.config.playbookContributionEnabled) return null;
    const task = this.store.task(taskId), run = this.store.run(task.runId);
    if (task.phase !== 'mode3' || !['SATISFIED','FAILED','AWAITING_USER'].includes(task.state))
      throw new Error('playbook contribution requires a Mode 3 adversarial task');
    if (![proposal.title,proposal.applicability,proposal.invariant,proposal.strategy,proposal.prerequisites].every(plain) ||
      !Array.isArray(proposal.tags) || proposal.tags.length > 12 || proposal.tags.some(tag => !/^[a-zA-Z0-9_-]{2,40}$/.test(tag)) ||
      !Array.isArray(proposal.evidenceIds) || !proposal.evidenceIds.length || proposal.evidenceIds.length > 12)
      throw new Error('invalid or unsafe playbook proposal');
    const evidence = proposal.evidenceIds.map(id => {
      const test = this.store.db.prepare('SELECT 1 FROM mode3_tests WHERE task_id=? AND test_id=?').get(taskId, id);
      const defect = this.store.db.prepare('SELECT status FROM mode3_defects WHERE task_id=? AND id=?').get(taskId, id) as any;
      if (!test && !defect) throw new Error('playbook evidence not found in source task');
      return { id, confirmed: !!defect };
    });
    const status = evidence.some(e => e.confirmed) ? 'validated' : 'candidate';
    const id = createHash('sha256').update(JSON.stringify([run.projectId, scope,
      proposal.title.toLowerCase().trim(), proposal.invariant.toLowerCase().trim(),
      proposal.strategy.toLowerCase().trim()])).digest('hex');
    const existing = this.store.db.prepare('SELECT version FROM playbook_entries WHERE id=? ORDER BY version DESC LIMIT 1').get(id) as any;
    if (existing) return { id, version: existing.version as number, status };
    this.store.db.prepare('INSERT INTO playbook_entries VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, 1, run.projectId, scope, taskId, proposal.title, proposal.applicability,
        proposal.invariant, proposal.strategy, proposal.prerequisites, JSON.stringify(proposal.tags),
        JSON.stringify(evidence), status, 0, now());
    return { id, version: 1, status };
  }
  retrieve(projectId: string, query: string, scope = 'development', limit = 5, asOf?: string): PlaybookHit[] {
    namespace(scope);
    if (!this.store.config.playbookRetrievalEnabled) return [];
    if (!query.trim() || limit < 1 || limit > 10) throw new Error('invalid playbook query');
    const queryTerms = terms(query);
    return (this.store.db.prepare(`SELECT * FROM playbook_entries p WHERE project_id=? AND namespace=?
      AND status='validated' AND created_at<=? AND version=(SELECT MAX(version) FROM playbook_entries WHERE id=p.id)
      ORDER BY created_at DESC LIMIT 100`).all(projectId, scope, asOf ?? now()) as any[])
      .map(row => {
        const tags = JSON.parse(row.tags_json) as string[];
        const score = terms([row.title,row.applicability,row.invariant,tags.join(' ')].join(' '))
          .filter(term => queryTerms.includes(term)).length;
        return { id: row.id, version: row.version, title: row.title, applicability: row.applicability,
          invariant: row.invariant, strategy: row.strategy, prerequisites: row.prerequisites,
          tags, status: row.status, score } as PlaybookHit;
      }).filter(hit => hit.score > 0).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, limit);
  }
}
