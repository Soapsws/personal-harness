import { Store } from './store.ts';

export type QuotaWindow = { id: string; usedPercent: number; resetsAt: string | null; durationMins: number | null };
export type QuotaSample = { observedAt: string; windows: QuotaWindow[]; source: string };
export type Admission = { allow: boolean; reason: string; maxConcurrency: number; telemetry: 'fresh' | 'stale' | 'missing' };
export class ResourceAdmissionError extends Error {}

export class ResourceService {
  readonly store: Store;
  constructor(store: Store) { this.store = store; }
  recordQuota(runId: string, sample: QuotaSample) {
    this.store.run(runId);
    if (!Number.isFinite(Date.parse(sample.observedAt)) || !sample.source.trim() || !Array.isArray(sample.windows) ||
      sample.windows.some(w => !w.id.trim() || !Number.isFinite(w.usedPercent) || w.usedPercent < 0 || w.usedPercent > 100 ||
        (w.resetsAt !== null && !Number.isFinite(Date.parse(w.resetsAt))) ||
        (w.durationMins !== null && (!Number.isFinite(w.durationMins) || w.durationMins <= 0))) ||
      new Set(sample.windows.map(w => w.id)).size !== sample.windows.length)
      throw new Error('invalid quota sample');
    this.store.recordResourceSample(runId, { kind: 'account_quota', ...sample });
  }
  latest(runId: string): QuotaSample | null {
    this.store.run(runId);
    const rows = this.store.db.prepare('SELECT sample_json FROM resource_samples ORDER BY rowid DESC LIMIT 100')
      .all() as Array<{ sample_json: string }>;
    for (const row of rows) {
      const sample = JSON.parse(row.sample_json);
      if (sample.kind === 'account_quota') return sample as QuotaSample;
    }
    return null;
  }
  usageChange(before: QuotaSample, after: QuotaSample): Record<string, number | null> {
    const prior = new Map(before.windows.map(w => [w.id, w]));
    return Object.fromEntries(after.windows.map(window => {
      const old = prior.get(window.id);
      return [window.id, old && old.resetsAt === window.resetsAt && window.usedPercent >= old.usedPercent ?
        window.usedPercent - old.usedPercent : null];
    }));
  }
  admit(runId: string): Admission {
    const run = this.store.run(runId);
    const elapsed = Date.now() - Date.parse(run.createdAt);
    if (elapsed >= this.store.config.maxRunWallMs)
      return { allow: false, reason: 'run wall-clock budget exhausted', maxConcurrency: 0, telemetry: 'missing' };
    const quota = this.latest(runId);
    if (!quota || !quota.windows.length) return { allow: true, reason: 'quota unknown; configured conservative cap',
      maxConcurrency: this.store.config.maxConcurrentTurns, telemetry: 'missing' };
    if (Date.now() - Date.parse(quota.observedAt) > this.store.config.quotaStaleMs)
      return { allow: true, reason: 'quota stale; conservative concurrency', maxConcurrency: 1, telemetry: 'stale' };
    if (quota.windows.some(w => w.usedPercent >= 100 - this.store.config.quotaReservePercent))
      return { allow: false, reason: 'quota reserve reached', maxConcurrency: 0, telemetry: 'fresh' };
    return { allow: true, reason: 'within quota and wall-clock budget',
      maxConcurrency: this.store.config.maxConcurrentTurns, telemetry: 'fresh' };
  }
  async admitTurn(runId: string, taskId: string, role: string,
    readQuota?: () => Promise<QuotaSample | null>) {
    const run = this.store.run(runId);
    if (readQuota) {
      try {
        const sample = await readQuota();
        if (sample) this.recordQuota(runId, sample);
      } catch (error) {
        this.store.appendEvent(run.projectId, runId, taskId, 'resource.sample_failed', 'engine',
          { role, error: String(error) });
      }
    }
    const admission = this.admit(runId);
    this.store.appendEvent(run.projectId, runId, taskId, 'resource.admission', 'engine', { role, ...admission });
    if (!admission.allow) throw new ResourceAdmissionError(admission.reason);
    return admission;
  }
}
