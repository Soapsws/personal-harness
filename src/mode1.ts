import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ArtifactRef, RoutingDecision } from './router.ts';
import type { QuotaSample } from './resources.ts';

export interface ContextInput {
  taskId: string;
  request: string;
  projectPath: string;
  artifactCatalog: Array<ArtifactRef & { title: string; kind: string }>;
  retrievedArtifacts?: Array<{ ref: ArtifactRef; title: string; summary: string; content: string }>;
  similarExperience?: Array<{ taskId: string; mode: number | null; outcome: string; reasonCode: string | null; overlap: number }>;
}
export interface WorkerInput {
  taskId: string;
  request: string;
  workspacePath: string;
  acceptanceCriteria: RoutingDecision['acceptanceCriteria'];
  artifactRefs: ArtifactRef[];
  retrievedArtifacts?: Array<{ ref: ArtifactRef; title: string; summary: string; content: string }>;
}
export interface WorkerReport {
  turnStatus: 'completed' | 'failed' | 'interrupted';
  complete: boolean;
  satisfactory: boolean;
  summary: string;
  checks: string[];
  blocker: string | null;
  artifactFeedback?: Array<{ ref: ArtifactRef; rating: -1 | 0 | 1 | 2; reason: string }>;
  contextRequests?: string[];
  backupSweep?: { reason: string; uncertainty: string; request: string; scope: string } | null;
}
export interface ModeAgentBackend {
  classify(input: ContextInput): Promise<unknown>;
  implementMode1(input: WorkerInput): Promise<unknown>;
  readQuota?(): Promise<QuotaSample | null>;
  recycleRole?(role: 'worker', workspacePath: string, handoff: string): Promise<string>;
  drainTelemetry?(): { sessionId: string | null; events: Array<{ method: string; threadId?: string; turnId?: string }>;
    tokenSamples: Array<{ threadId: string; turnId: string; total: unknown; last: unknown }> };
}

export function validateWorkerReport(raw: unknown): WorkerReport {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('malformed worker report');
  const r = raw as Record<string, unknown>;
  if (!['completed', 'failed', 'interrupted'].includes(String(r.turnStatus)) ||
      typeof r.complete !== 'boolean' || typeof r.satisfactory !== 'boolean' ||
      typeof r.summary !== 'string' || !r.summary.trim() ||
      !Array.isArray(r.checks) || !r.checks.every(x => typeof x === 'string' && !!x.trim()) ||
      (r.blocker !== null && (typeof r.blocker !== 'string' || !r.blocker.trim()))) throw new Error('malformed worker report');
  if (r.backupSweep !== undefined && r.backupSweep !== null &&
      (typeof r.backupSweep !== 'object' || Array.isArray(r.backupSweep) ||
       !['reason','uncertainty','request','scope'].every(k =>
         typeof (r.backupSweep as Record<string, unknown>)[k] === 'string' &&
         !!((r.backupSweep as Record<string, string>)[k]).trim())))
    throw new Error('malformed backup sweep request');
  if (r.artifactFeedback !== undefined && (!Array.isArray(r.artifactFeedback) || r.artifactFeedback.length > 3 ||
    r.artifactFeedback.some((item: any) => !item || typeof item !== 'object' ||
      typeof item.ref?.id !== 'string' || !Number.isInteger(item.ref.version) ||
      ![-1,0,1,2].includes(item.rating) || typeof item.reason !== 'string' || item.reason.length > 500)))
    throw new Error('malformed artifact feedback');
  if (r.contextRequests !== undefined && (!Array.isArray(r.contextRequests) || r.contextRequests.length > 2 ||
    r.contextRequests.some((query: unknown) => typeof query !== 'string' || !query.trim() || query.length > 500)))
    throw new Error('malformed context requests');
  return r as unknown as WorkerReport;
}

export class MockModeBackend implements ModeAgentBackend {
  readonly roles: string[] = [];
  private readonly decision: (taskId: string) => unknown;
  private readonly edit: { file: string; content: string; report?: Partial<WorkerReport> };
  constructor(decision: (taskId: string) => unknown,
    edit: { file: string; content: string; report?: Partial<WorkerReport> } = { file: 'mode1.txt', content: 'MODE1_OK\n' }) {
    this.decision = decision; this.edit = edit;
  }
  async classify(input: ContextInput): Promise<unknown> {
    this.roles.push('context');
    return this.decision(input.taskId);
  }
  async implementMode1(input: WorkerInput): Promise<WorkerReport> {
    this.roles.push('worker');
    if (this.edit.file.includes('/') || this.edit.file === '.' || this.edit.file === '..') throw new Error('unsafe mock filename');
    writeFileSync(join(input.workspacePath, this.edit.file), this.edit.content);
    return { turnStatus: 'completed', complete: true, satisfactory: true, summary: 'Mock implementation complete',
      checks: ['mock file created'], blocker: null, ...this.edit.report };
  }
}

export function defaultMode1Decision(taskId: string): RoutingDecision {
  return { taskId, scores: { 1: 0.9, 2: 0.07, 3: 0.02, 4: 0.01 }, proposedMode: 1,
    mode4Suitable: false, rationale: 'Fixture is a low-risk single-file edit', artifactRefs: [], uncertainties: [],
    acceptanceCriteria: [{ id: 'file', description: 'Requested file is updated', required: true }], dependencies: [] };
}

export function candidateFingerprint(workspacePath: string) {
  const status = execFileSync('git', ['-C', workspacePath, 'status', '--porcelain=v1', '-z', '--untracked-files=all'],
    { encoding: 'utf8' });
  const diff = execFileSync('git', ['-C', workspacePath, 'diff', '--binary', 'HEAD'], { encoding: 'utf8' });
  const entries = status.split('\0').filter(Boolean);
  const files: string[] = [];
  const hash = createHash('sha256').update(status).update(diff);
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i], file = entry.slice(3);
    files.push(file);
    if (entry.startsWith('?? ')) {
      const path = join(workspacePath, file);
      hash.update(file);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) hash.update('symlink').update(readlinkSync(path));
      else if (stat.isFile()) hash.update(readFileSync(path));
      else hash.update('unsupported-file-type');
    }
    if (/[RC]/.test(entry.slice(0, 2))) i++; // porcelain -z adds the original path after a rename/copy.
  }
  return { files, digest: hash.digest('hex'), hasChanges: !!status.trim() };
}
