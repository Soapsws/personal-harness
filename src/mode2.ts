import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateWorkerReport, type ContextInput, type ModeAgentBackend, type WorkerReport } from './mode1.ts';
import type { AcceptanceCriterion, ArtifactRef, RoutingDecision } from './router.ts';

export interface Finding { id: string; description: string; evidence: string }
export interface ReviewCheck { id: string; outcome: 'pass' | 'fail' }
export interface Mode2WorkerInput {
  taskId: string; request: string; workspacePath: string; acceptanceCriteria: AcceptanceCriterion[];
  artifactRefs: ArtifactRef[]; round: number; openFindings: Finding[]; continuationGuidance: string | null;
  retrievedArtifacts?: Array<{ ref: ArtifactRef; title: string; summary: string; content: string }>;
}
export interface Mode2WorkerReport extends WorkerReport { approach: string }
export interface ReviewInput {
  taskId: string; request: string; candidateCommit: string; snapshotPath: string;
  acceptanceCriteria: AcceptanceCriterion[]; artifactRefs: ArtifactRef[]; openFindings: Finding[]; round: number;
}
export interface ReviewReport {
  turnStatus: 'completed' | 'failed' | 'interrupted'; candidateCommit: string; approved: boolean;
  findings: Finding[]; resolvedFindingIds: string[]; checks: ReviewCheck[]; summary: string;
}
export interface Mode2Backend extends ModeAgentBackend {
  implementMode2(input: Mode2WorkerInput): Promise<unknown>;
  reviewMode2(input: ReviewInput): Promise<unknown>;
  resolveContext?(input: { taskId: string; query: string; projectPath: string; request: string;
    artifactRefs: ArtifactRef[] }): Promise<{ status: 'available' | 'unavailable'; answer: string; provenance: string[] }>;
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
export function validateMode2WorkerReport(raw: unknown): Mode2WorkerReport {
  validateWorkerReport(raw);
  if (!record(raw) || !nonempty(raw.approach) || !['completed', 'failed', 'interrupted'].includes(String(raw.turnStatus)) ||
      typeof raw.complete !== 'boolean' || typeof raw.satisfactory !== 'boolean' || !nonempty(raw.summary) ||
      !Array.isArray(raw.checks) || !raw.checks.every(nonempty) ||
      (raw.blocker !== null && !nonempty(raw.blocker))) throw new Error('malformed Mode 2 worker report');
  const sweep = raw.backupSweep;
  if (sweep !== undefined && sweep !== null &&
      (!record(sweep) || !['reason','uncertainty','request','scope'].every(k => nonempty(sweep[k]))))
    throw new Error('malformed backup sweep request');
  return raw as unknown as Mode2WorkerReport;
}
export function validateReviewReport(raw: unknown, candidateCommit: string): ReviewReport {
  if (!record(raw) || raw.candidateCommit !== candidateCommit ||
      !['completed', 'failed', 'interrupted'].includes(String(raw.turnStatus)) ||
      typeof raw.approved !== 'boolean' || !nonempty(raw.summary) ||
      !Array.isArray(raw.findings) || !raw.findings.every(f => record(f) && nonempty(f.id) && nonempty(f.description) && nonempty(f.evidence)) ||
      !Array.isArray(raw.resolvedFindingIds) || !raw.resolvedFindingIds.every(nonempty) ||
      !Array.isArray(raw.checks) || !raw.checks.every(c => record(c) && nonempty(c.id) && (c.outcome === 'pass' || c.outcome === 'fail')))
    throw new Error('malformed or stale Mode 2 review report');
  const report = raw as unknown as ReviewReport;
  if (new Set(report.findings.map(f => f.id)).size !== report.findings.length ||
      new Set(report.resolvedFindingIds).size !== report.resolvedFindingIds.length ||
      new Set(report.checks.map(c => c.id)).size !== report.checks.length) throw new Error('duplicate Mode 2 review IDs');
  return report;
}

export function defaultMode2Decision(taskId: string): RoutingDecision {
  return { taskId, scores: { 1: 0.08, 2: 0.86, 3: 0.05, 4: 0.01 }, proposedMode: 2,
    mode4Suitable: false, rationale: 'Fixture needs independent review', artifactRefs: [], uncertainties: [],
    acceptanceCriteria: [{ id: 'value', description: 'The requested value is correct', required: true }], dependencies: [] };
}

export class MockMode2Backend implements Mode2Backend {
  readonly roles: string[] = [];
  readonly reviewInputs: ReviewInput[] = [];
  private workerIndex = 0;
  private reviewerIndex = 0;
  private readonly workerSteps: Array<{ content: string; report?: Partial<Mode2WorkerReport> }>;
  private readonly reviewSteps: Array<(input: ReviewInput) => ReviewReport>;
  private readonly decision: (taskId: string) => unknown;
  constructor(workerSteps: Array<{ content: string; report?: Partial<Mode2WorkerReport> }>,
    reviewSteps: Array<(input: ReviewInput) => ReviewReport>,
    decision: (taskId: string) => unknown = defaultMode2Decision) {
    this.workerSteps = workerSteps; this.reviewSteps = reviewSteps; this.decision = decision;
  }
  async classify(input: ContextInput) { this.roles.push('context'); return this.decision(input.taskId); }
  async implementMode1() { throw new Error('Mode 1 worker unexpectedly invoked'); }
  async implementMode2(input: Mode2WorkerInput): Promise<Mode2WorkerReport> {
    this.roles.push('worker');
    const step = this.workerSteps[Math.min(this.workerIndex++, this.workerSteps.length - 1)];
    if (!step) throw new Error('no mock worker step');
    writeFileSync(join(input.workspacePath, 'value.txt'), step.content);
    return { turnStatus: 'completed', complete: true, satisfactory: true, summary: 'mock worker complete',
      checks: ['inspected value.txt'], blocker: null, approach: `approach-${this.workerIndex}`, ...step.report };
  }
  async reviewMode2(input: ReviewInput): Promise<ReviewReport> {
    this.roles.push('reviewer'); this.reviewInputs.push(input);
    const step = this.reviewSteps[Math.min(this.reviewerIndex++, this.reviewSteps.length - 1)];
    if (!step) throw new Error('no mock review step');
    return step(input);
  }
}
